/**
 * SmartScan Managed Cloud Browser & Adaptive Learning Mode Engine
 * - Isolated Playwright Chromium session per faculty sessionId
 * - Live CDP JPEG screencast + remote mouse/keyboard interaction over WebSocket
 * - Automatic Marks-Entry Page Detection (LOGIN_PAGE, SELECTION_PAGE, MARKS_ENTRY_PAGE, etc.)
 * - Learning Mode: inspects unknown portal DOMs, proposes semantic field mappings, persists verified configs
 * - Read-Back Verified Marks Entry + Explicit Two-Stage Save workflow
 */

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const CHROME_PATHS = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];

const CONFIG_DIR = path.join(__dirname, 'browser_automation', 'portal_configs');
const VIEWPORT = { width: 1280, height: 800 };

function findBrowserExecutable() {
    for (const p of CHROME_PATHS) {
        if (fs.existsSync(p)) return p;
    }
    return null;
}

/**
 * Validates portal destination URLs (blocks SSRF metadata IPs & non-HTTP schemes).
 */
function validatePortalUrl(rawUrl) {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed) throw new Error('Portal URL cannot be empty.');
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Only HTTP/HTTPS portal URLs are supported.');
    }
    const host = parsed.hostname.toLowerCase();
    // Block cloud metadata SSRF endpoint
    if (host === '169.254.169.254' || host.startsWith('169.254.')) {
        throw new Error('Blocked unsafe internal metadata address.');
    }
    return parsed.toString();
}

function getConfigPathForHost(host) {
    const safeHost = (host || 'unknown').toLowerCase().replace(/[^a-z0-9._-]/g, '_');
    return path.join(CONFIG_DIR, `${safeHost}.json`);
}

function loadVerifiedPortalConfig(urlStr) {
    try {
        const u = new URL(urlStr);
        const cfgPath = getConfigPathForHost(u.host);
        if (fs.existsSync(cfgPath)) {
            return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        }
    } catch (e) {}
    return null;
}

function saveVerifiedPortalConfig(urlStr, mappingConfig) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    const u = new URL(urlStr);
    const cfgPath = getConfigPathForHost(u.host);
    const tmpPath = `${cfgPath}.${process.pid}.${Date.now()}.tmp`;
    const record = {
        ...mappingConfig,
        host: u.host,
        verified: true,
        updated_at: new Date().toISOString()
    };
    fs.writeFileSync(tmpPath, JSON.stringify(record, null, 2));
    fs.renameSync(tmpPath, cfgPath);
    return record;
}

const SESSION_IDLE_TTL_MS = 20 * 60 * 1000;
const MAX_ACTIVE_BROWSER_CONTEXTS = 40;

class ManagedBrowserManager {
    constructor(onEventCallback) {
        this.sessions = new Map(); // sessionId -> { context, page, cdp, url, title, category, lastFrameB64, inspectTimer, lastActivity }
        this.sessionLocks = new Map(); // sessionId -> Promise chain
        this.sharedBrowserPromise = null;
        this.onEvent = onEventCallback || (() => {});
        this.execPath = findBrowserExecutable();

        // Periodically close idle faculty contexts so RAM remains flat over hours
        this.reaperTimer = setInterval(() => {
            const now = Date.now();
            for (const [sid, sess] of this.sessions.entries()) {
                if (now - sess.lastActivity > SESSION_IDLE_TTL_MS) {
                    console.log(`🧹 Closing idle Managed Browser session: ${sid}`);
                    this.closeSession(sid).catch(() => {});
                }
            }
        }, 60 * 1000);
        if (this.reaperTimer.unref) this.reaperTimer.unref();
    }

    async _getSharedBrowser() {
        if (!this.execPath) {
            throw new Error('Chrome/Edge executable not found on server for Managed Browser.');
        }
        if (this.sharedBrowserPromise) {
            try {
                const existing = await this.sharedBrowserPromise;
                if (existing && existing.isConnected()) return existing;
            } catch (e) {}
            this.sharedBrowserPromise = null;
        }
        this.sharedBrowserPromise = chromium.launch({
            executablePath: this.execPath,
            headless: true,
            args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage']
        }).then(browser => {
            browser.on('disconnected', () => {
                this.sharedBrowserPromise = null;
                this.sessions.clear();
            });
            return browser;
        }).catch(err => {
            this.sharedBrowserPromise = null;
            throw err;
        });
        return this.sharedBrowserPromise;
    }

    withSessionLock(sessionId, task) {
        const prev = this.sessionLocks.get(sessionId) || Promise.resolve();
        const run = prev.then(task, task);
        const cleanup = run.catch(() => {});
        this.sessionLocks.set(sessionId, cleanup);
        cleanup.finally(() => {
            if (this.sessionLocks.get(sessionId) === cleanup) {
                this.sessionLocks.delete(sessionId);
            }
        });
        return run;
    }

    async openSession(sessionId, rawUrl) {
        const targetUrl = validatePortalUrl(rawUrl);
        return this.withSessionLock(sessionId, async () => {
            let sess = this.sessions.get(sessionId);
            if (sess && sess.page.isClosed()) {
                this.sessions.delete(sessionId);
                sess = null;
            }
            if (!sess) {
                if (this.sessions.size >= MAX_ACTIVE_BROWSER_CONTEXTS) {
                    throw new Error(`Server reached max simultaneous Managed Browser contexts (${MAX_ACTIVE_BROWSER_CONTEXTS}). Close unused tabs or use the downloadable Chrome Extension.`);
                }
                const browser = await this._getSharedBrowser();
                // Strict per-faculty BrowserContext isolates cookies, NetKampuss sessions & DOM cleanly
                const context = await browser.newContext({ viewport: VIEWPORT });
                const page = await context.newPage();
                const cdp = await context.newCDPSession(page);

                sess = {
                    sessionId,
                    context,
                    page,
                    cdp,
                    url: targetUrl,
                    title: 'Loading...',
                    category: 'UNKNOWN',
                    lastFrameB64: null,
                    inspectTimer: null,
                    lastActivity: Date.now()
                };
                this.sessions.set(sessionId, sess);

                // Stream screencast JPEG frames only to this faculty's desktop socket
                cdp.on('Page.screencastFrame', async ({ data, sessionId: frameAckId }) => {
                    try {
                        await cdp.send('Page.screencastFrameAck', { sessionId: frameAckId });
                    } catch (e) {}
                    sess.lastFrameB64 = data;
                    this.onEvent(sessionId, {
                        type: 'BROWSER_FRAME',
                        image_b64: data,
                        url: sess.url,
                        title: sess.title
                    });
                });

                await cdp.send('Page.startScreencast', {
                    format: 'jpeg',
                    quality: 74,
                    maxWidth: VIEWPORT.width,
                    maxHeight: VIEWPORT.height,
                    everyNthFrame: 1
                }).catch(() => {});

                const triggerInspect = () => {
                    if (sess.inspectTimer) clearTimeout(sess.inspectTimer);
                    sess.inspectTimer = setTimeout(() => this.inspectPageState(sessionId), 350);
                };
                page.on('framenavigated', triggerInspect);
                page.on('domcontentloaded', triggerInspect);
                page.on('load', triggerInspect);
            }

            sess.lastActivity = Date.now();
            await sess.page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(err => {
                this.onEvent(sessionId, { type: 'BROWSER_ERROR', message: err.message });
            });
            await this.inspectPageState(sessionId);
            return this.getSessionSummary(sessionId);
        });
    }

    getSessionSummary(sessionId) {
        const sess = this.sessions.get(sessionId);
        if (!sess) return null;
        return {
            active: true,
            url: sess.url,
            title: sess.title,
            category: sess.category,
            has_verified_config: !!loadVerifiedPortalConfig(sess.url),
            viewport: VIEWPORT
        };
    }

    async inspectPageState(sessionId) {
        const sess = this.sessions.get(sessionId);
        if (!sess) return null;
        try {
            const url = sess.page.url();
            const title = await sess.page.title();
            const signals = await sess.page.evaluate(() => {
                const text = (document.body?.innerText || '').toLowerCase();
                const passInputs = document.querySelectorAll('input[type="password"]').length;
                const numOrTextInputs = document.querySelectorAll(
                    'input[type="number"], input[type="text"]:not([type="search"]), input:not([type])'
                ).length;
                const tables = document.querySelectorAll('table').length;
                const selects = document.querySelectorAll('select').length;
                const headers = Array.from(document.querySelectorAll('th, label')).map(el => el.innerText.trim()).filter(Boolean).slice(0, 40);

                const marksKeywords = ['marks', 'cia', 'internal', 'q1', 'question', 'obtained', 'maximum', 'register', 'roll no', 'total'];
                const loginKeywords = ['login', 'sign in', 'username', 'password', 'forgot password'];
                const selectKeywords = ['select subject', 'select exam', 'semester', 'branch', 'course', 'department'];
                const confirmKeywords = ['saved successfully', 'marks submitted', 'successfully saved', 'updated successfully'];

                const mHits = marksKeywords.filter(k => text.includes(k)).length;
                const lHits = loginKeywords.filter(k => text.includes(k)).length;
                const sHits = selectKeywords.filter(k => text.includes(k)).length;
                const cHits = confirmKeywords.filter(k => text.includes(k)).length;

                return { passInputs, numOrTextInputs, tables, selects, headers, mHits, lHits, sHits, cHits };
            });

            let category = 'PORTAL_PAGE';
            if (signals.passInputs > 0 && signals.lHits >= 1) {
                category = 'LOGIN_PAGE';
            } else if (signals.cHits >= 1 && signals.numOrTextInputs < 3) {
                category = 'CONFIRMATION_PAGE';
            } else if (signals.numOrTextInputs >= 4 && signals.mHits >= 2) {
                category = 'MARKS_ENTRY_PAGE';
            } else if (signals.selects >= 2 && signals.sHits >= 1) {
                category = 'SELECTION_PAGE';
            }

            sess.url = url;
            sess.title = title;
            sess.category = category;
            const verifiedCfg = loadVerifiedPortalConfig(url);

            const info = {
                type: 'PAGE_DETECTED',
                url,
                title,
                category,
                has_verified_config: !!verifiedCfg,
                config_host: verifiedCfg?.host || null,
                input_count: signals.numOrTextInputs,
                table_count: signals.tables
            };
            this.onEvent(sessionId, info);
            return info;
        } catch (e) {
            return null;
        }
    }

    async navigate(sessionId, action, url) {
        return this.withSessionLock(sessionId, async () => {
            const sess = this.sessions.get(sessionId);
            if (!sess || sess.page.isClosed()) throw new Error('No active managed browser session.');
            sess.lastActivity = Date.now();
            if (action === 'back') await sess.page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
            else if (action === 'forward') await sess.page.goForward({ waitUntil: 'domcontentloaded' }).catch(() => {});
            else if (action === 'reload') await sess.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
            else if (action === 'goto' && url) await sess.page.goto(validatePortalUrl(url), { waitUntil: 'domcontentloaded', timeout: 25000 });
            await this.inspectPageState(sessionId);
            return this.getSessionSummary(sessionId);
        });
    }

    async dispatchInput(sessionId, msg) {
        const sess = this.sessions.get(sessionId);
        if (!sess) return;
        sess.lastActivity = Date.now();
        const p = sess.page;
        try {
            if (msg.event === 'click') {
                await p.mouse.click(Number(msg.x) || 0, Number(msg.y) || 0);
                setTimeout(() => this.inspectPageState(sessionId), 250);
            } else if (msg.event === 'wheel') {
                await p.mouse.wheel(Number(msg.deltaX) || 0, Number(msg.deltaY) || 0);
            } else if (msg.event === 'keydown') {
                const key = msg.key;
                if (key && key.length === 1 && !msg.ctrlKey && !msg.metaKey) {
                    await p.keyboard.insertText(key);
                } else if (key) {
                    await p.keyboard.press(key).catch(() => {});
                }
            } else if (msg.event === 'type' && msg.text) {
                await p.keyboard.insertText(String(msg.text));
            }
        } catch (e) {}
    }

    /**
     * Learning Mode DOM Analyzer:
     * Inspects live webpage DOM (tables, headers, labels, inputs, Save buttons) and proposes
     * verified portal mappings between SmartScan fields (RegNo, Q1..Q12b, Total) and portal inputs.
     */
    async analyzeLearningMode(sessionId) {
        const sess = this.sessions.get(sessionId);
        if (!sess) throw new Error('Open a portal inside the Managed Browser first.');

        const analysis = await sess.page.evaluate(() => {
            const REG_RX = /reg\.?\s*no|register|roll\s*no|student\s*id|usn/i;
            const Q_RX = /q(?:uestion)?\.?\s*(\d+)(?:\s*\(?([ab])\)?)?/i;
            const TOTAL_RX = /\btotal\b|obtained|grand/i;

            function normQ(txt) {
                const m = (txt || '').replace(/\s+/g, '').match(/q(?:uestion)?\.?(\d+)(?:\(?([ab])\)?)?/i);
                return m ? `Q${m[1]}${(m[2] || '').toLowerCase()}` : null;
            }

            // 1. Check horizontal student table
            const tables = Array.from(document.querySelectorAll('table'));
            for (let tIdx = 0; tIdx < tables.length; tIdx++) {
                const tbl = tables[tIdx];
                const ths = Array.from(tbl.querySelectorAll('thead th, tr:first-child th, tr:first-child td')).map(e => e.innerText.trim());
                const regCol = ths.findIndex(t => REG_RX.test(t));
                const qCols = {};
                let totalCol = -1;
                ths.forEach((txt, idx) => {
                    const q = normQ(txt);
                    if (q) qCols[q] = { colIndex: idx, header: txt };
                    else if (TOTAL_RX.test(txt)) totalCol = idx;
                });

                if (regCol !== -1 && (Object.keys(qCols).length > 0 || totalCol !== -1)) {
                    const sampleRows = Array.from(tbl.querySelectorAll('tbody tr')).slice(0, 5).map(r => {
                        const cells = Array.from(r.querySelectorAll('td'));
                        return cells[regCol] ? cells[regCol].innerText.trim() : '';
                    }).filter(Boolean);

                    return {
                        layout_type: 'HORIZONTAL_TABLE',
                        confidence: 0.94,
                        table_selector: tbl.id ? `#${tbl.id}` : `table:nth-of-type(${tIdx + 1})`,
                        reg_col_index: regCol,
                        reg_header: ths[regCol],
                        question_columns: qCols,
                        total_col_index: totalCol,
                        sample_students: sampleRows
                    };
                }
            }

            // 2. Check individual form / labeled inputs (Portal B / vertical forms / custom SPAs)
            const fieldMappings = [];
            const inputs = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="password"])'));
            for (const inp of inputs) {
                const labelEl = inp.id ? document.querySelector(`label[for="${CSS.escape(inp.id)}"]`) : inp.closest('label');
                const rowText = inp.closest('tr')?.innerText || inp.closest('.form-group, div')?.innerText || '';
                const hint = [labelEl?.innerText, inp.placeholder, inp.name, inp.id, inp.getAttribute('aria-label'), rowText].filter(Boolean).join(' ').slice(0, 120);
                const qKey = normQ(hint);
                const isReg = REG_RX.test(hint);
                const isTot = !qKey && TOTAL_RX.test(hint);
                const selector = inp.id ? `#${inp.id}` : (inp.name ? `input[name="${inp.name}"]` : null);
                if (selector && (qKey || isReg || isTot)) {
                    fieldMappings.push({
                        smartscan_field: qKey || (isReg ? 'student_reg_no' : 'total_marks'),
                        selector,
                        label: hint.trim().slice(0, 48)
                    });
                }
            }

            // Candidate student selector dropdown
            const selects = Array.from(document.querySelectorAll('select')).map(s => ({
                selector: s.id ? `#${s.id}` : `select[name="${s.name}"]`,
                options: Array.from(s.options).slice(0, 5).map(o => o.value || o.text)
            }));

            // Candidate Save/Submit button
            const saveBtns = Array.from(document.querySelectorAll('button, input[type="submit"], input[type="button"]'))
                .map(b => (b.innerText || b.value || '').trim())
                .filter(t => /save|submit|update|confirm|enter/i.test(t));

            return {
                layout_type: fieldMappings.length ? 'FORM_FIELD_MAP' : 'UNMAPPED_PAGE',
                confidence: fieldMappings.length ? 0.86 : 0.40,
                field_mappings: fieldMappings,
                student_selectors: selects,
                save_buttons: saveBtns,
                total_inputs_detected: inputs.length
            };
        });

        const existing = loadVerifiedPortalConfig(sess.url);
        return {
            url: sess.url,
            title: sess.title,
            category: sess.category,
            verified_config: existing,
            proposed_mapping: analysis
        };
    }

    /**
     * Enters approved marks directly into the faculty's active logged-in Managed Browser page,
     * runs Read-Back Verification on every input, and optionally triggers Save ONLY when explicitly authorized.
     */
    async enterMarksInActivePage(sessionId, { studentRegNo, marks, confirmSave = false }) {
        return this.withSessionLock(sessionId, async () => {
            const sess = this.sessions.get(sessionId);
            if (!sess || sess.page.isClosed()) throw new Error('No active Managed Browser session. Open NetKampuss / portal URL first.');
            return this._enterMarksInternal(sess, { studentRegNo, marks, confirmSave });
        });
    }

    async _enterMarksInternal(sess, { studentRegNo, marks, confirmSave = false }) {
        const page = sess.page;
        sess.lastActivity = Date.now();

        const logs = [];
        const startTime = Date.now();
        const url = page.url();
        const savedCfg = loadVerifiedPortalConfig(url);

        const markMap = {};
        for (const m of (marks || [])) {
            if (m.mark !== '' && m.mark !== null && m.mark !== undefined) {
                markMap[m.question_no] = String(m.mark);
            }
        }
        const computedTotal = Object.values(markMap).reduce((s, v) => s + (parseFloat(v) || 0), 0);

        let fieldsFilled = 0;
        let readBackVerified = 0;
        const discrepancies = [];
        let layoutUsed = 'ADAPTIVE_DOM';
        let saveTriggered = false;

        // 1. First check horizontal student table (using verified config OR live detection)
        const tableHeaders = await page.locator('table th').allInnerTexts().catch(() => []);
        const REG_RX = /reg\.?\s*no|register|roll\s*no|student\s*id|usn/i;
        let regColIdx = savedCfg?.reg_col_index ?? -1;
        const qColMap = {};

        if (savedCfg?.layout_type === 'HORIZONTAL_TABLE' && savedCfg.question_columns) {
            layoutUsed = 'VERIFIED_CONFIG_TABLE';
            for (const [qK, meta] of Object.entries(savedCfg.question_columns)) {
                qColMap[qK] = meta.colIndex;
            }
        } else {
            tableHeaders.forEach((txt, idx) => {
                if (regColIdx === -1 && REG_RX.test(txt)) regColIdx = idx;
                const m = (txt || '').toLowerCase().replace(/\s+/g, '').match(/q(?:uestion)?\.?(\d+)(?:\(?([ab])\)?)?/i);
                if (m) qColMap[`Q${m[1]}${(m[2] || '').toLowerCase()}`] = idx;
            });
        }

        if (regColIdx !== -1 && (Object.keys(qColMap).length > 0 || savedCfg?.total_col_index >= 0)) {
            if (layoutUsed === 'ADAPTIVE_DOM') layoutUsed = 'HORIZONTAL_TABLE';
            const rows = page.locator('table tbody tr');
            const rc = await rows.count();
            let targetRow = null;
            for (let r = 0; r < rc; r++) {
                const row = rows.nth(r);
                const cellTxt = (await row.locator('td').nth(regColIdx).innerText().catch(() => '')).trim();
                if (cellTxt.toUpperCase() === studentRegNo.toUpperCase()) {
                    targetRow = row;
                    logs.push(`Matched student row #${r + 1} (${cellTxt})`);
                    break;
                }
            }
            if (!targetRow) {
                throw new Error(`Student '${studentRegNo}' not found on the current portal page.`);
            }

            for (const [qKey, colIdx] of Object.entries(qColMap)) {
                if (markMap[qKey] === undefined) continue;
                const inp = targetRow.locator('td').nth(colIdx).locator('input').first();
                if (await inp.count() === 0) continue;
                await inp.fill(markMap[qKey]);
                fieldsFilled++;
                const back = (await inp.inputValue()).trim();
                if (parseFloat(back) === parseFloat(markMap[qKey])) readBackVerified++;
                else discrepancies.push(`${qKey}: expected ${markMap[qKey]}, read back '${back}'`);
            }

            if (fieldsFilled === 0 && savedCfg?.total_col_index >= 0) {
                const totInp = targetRow.locator('td').nth(savedCfg.total_col_index).locator('input').first();
                if (await totInp.count() > 0) {
                    await totInp.fill(String(computedTotal));
                    fieldsFilled++;
                    if (parseFloat(await totInp.inputValue()) === computedTotal) readBackVerified++;
                }
            }
        } else if (savedCfg?.layout_type === 'FORM_FIELD_MAP' && Array.isArray(savedCfg.field_mappings)) {
            layoutUsed = 'VERIFIED_FORM_MAP';
            if (savedCfg.student_selector) {
                await page.locator(savedCfg.student_selector).selectOption(studentRegNo).catch(() => {});
            }
            for (const fm of savedCfg.field_mappings) {
                const val = fm.smartscan_field === 'total_marks' ? String(computedTotal) : markMap[fm.smartscan_field];
                if (val === undefined) continue;
                const inp = page.locator(fm.selector).first();
                if (await inp.count() > 0) {
                    await inp.fill(val);
                    fieldsFilled++;
                    const back = (await inp.inputValue()).trim();
                    if (parseFloat(back) === parseFloat(val)) readBackVerified++;
                    else discrepancies.push(`${fm.smartscan_field}: expected ${val}, read '${back}'`);
                }
            }
        } else if (await page.locator('#student-selector').count() > 0) {
            layoutUsed = 'INDIVIDUAL_FORM';
            await page.locator('#student-selector').selectOption(studentRegNo);
            for (const [qKey, val] of Object.entries(markMap)) {
                const inp = page.locator(`#${qKey.toLowerCase()}`);
                if (await inp.count() > 0) {
                    await inp.fill(val);
                    fieldsFilled++;
                    const back = (await inp.inputValue()).trim();
                    if (parseFloat(back) === parseFloat(val)) readBackVerified++;
                    else discrepancies.push(`${qKey}: expected ${val}, read '${back}'`);
                }
            }
        } else if (await page.locator('#portal-c-regno').count() > 0) {
            layoutUsed = 'VERTICAL_TABLE';
            for (const [qKey, val] of Object.entries(markMap)) {
                const inp = page.locator(`#v_${qKey.toLowerCase()}`);
                if (await inp.count() > 0) {
                    await inp.fill(val);
                    fieldsFilled++;
                    if (parseFloat(await inp.inputValue()) === parseFloat(val)) readBackVerified++;
                }
            }
        } else if (await page.locator(`.grid-row[data-reg="${studentRegNo}"]`).count() > 0) {
            layoutUsed = 'DYNAMIC_SPA';
            const inp = page.locator(`.grid-row[data-reg="${studentRegNo}"] input`).first();
            if (await inp.count() > 0 && markMap['Q1'] !== undefined) {
                await inp.fill(markMap['Q1']);
                fieldsFilled++;
                if (parseFloat(await inp.inputValue()) === parseFloat(markMap['Q1'])) readBackVerified++;
            }
        } else if (await page.locator('#paginated-table').count() > 0) {
            layoutUsed = 'PAGINATED_REGISTRY';
            const rows = page.locator('#paginated-table tbody tr');
            const rc = await rows.count();
            for (let r = 0; r < rc; r++) {
                const regTxt = (await rows.nth(r).locator('td').first().innerText()).trim();
                if (regTxt.toUpperCase() === studentRegNo.toUpperCase()) {
                    const inp = rows.nth(r).locator('input').first();
                    await inp.fill(String(computedTotal));
                    fieldsFilled++;
                    if (parseFloat(await inp.inputValue()) === computedTotal) readBackVerified++;
                    break;
                }
            }
        } else {
            throw new Error('Unknown portal structure — open Learning Mode to verify and save field mappings first.');
        }

        const allVerified = discrepancies.length === 0 && fieldsFilled > 0 && readBackVerified === fieldsFilled;
        logs.push(`Layout: ${layoutUsed} | Read-Back Verification: ${readBackVerified}/${fieldsFilled} matched.`);

        if (confirmSave && allVerified) {
            const saveBtn = page.locator('button:has-text("Save"), button:has-text("Submit"), input[type="submit"]').first();
            if (await saveBtn.count() > 0) {
                await saveBtn.click();
                saveTriggered = true;
                logs.push('Authorized Save button clicked — verify confirmation on screen.');
            }
        }

        const screenshotBuffer = await page.screenshot({ type: 'png', fullPage: false }).catch(() => null);

        return {
            success: allVerified,
            detected_layout: layoutUsed,
            student_reg_no: studentRegNo,
            fields_filled: fieldsFilled,
            read_back_verified: readBackVerified,
            discrepancies,
            save_triggered: saveTriggered,
            duration_ms: Date.now() - startTime,
            logs,
            screenshotBuffer
        };
    }

    async closeSession(sessionId) {
        return this.withSessionLock(sessionId, async () => {
            const sess = this.sessions.get(sessionId);
            if (!sess) return;
            this.sessions.delete(sessionId);
            if (sess.inspectTimer) clearTimeout(sess.inspectTimer);
            await sess.context.close().catch(() => {});
        });
    }

    async closeAllSessions() {
        const ids = Array.from(this.sessions.keys());
        for (const sid of ids) {
            await this.closeSession(sid);
        }
        if (this.sharedBrowserPromise) {
            try {
                const browser = await this.sharedBrowserPromise;
                await browser.close().catch(() => {});
            } catch (e) {}
            this.sharedBrowserPromise = null;
        }
    }
}

module.exports = {
    ManagedBrowserManager,
    loadVerifiedPortalConfig,
    saveVerifiedPortalConfig,
    VIEWPORT
};
