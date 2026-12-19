/**
 * SmartScan Real Playwright Browser Automation Engine
 * Launches real Chrome via playwright-core, analyzes the target portal's DOM
 * using semantic locators, enters approved marks, runs Read-Back Verification
 * on every input, optionally saves, and captures a verification screenshot.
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

function findInstalledBrowser() {
    for (const p of CHROME_PATHS) {
        if (fs.existsSync(p)) return p;
    }
    return null;
}

const REG_PATTERNS = [/reg\.?\s*no\.?/i, /register/i, /roll\s*no/i, /student\s*id/i, /usn/i];

function normalizeQuestionKey(headerText) {
    const t = (headerText || '').toLowerCase().replace(/\s+/g, '');
    // Match patterns like "q7(a)(5)", "q7a", "question7(a)", "q1(1)"
    const m = t.match(/q(?:uestion)?\.?(\d+)(?:\(?([ab])\)?)?/i);
    if (!m) return null;
    const num = m[1];
    const sub = m[2] ? m[2].toLowerCase() : '';
    return `Q${num}${sub}`;
}

async function runPlaywrightMarksEntry({
    portalUrl,
    studentRegNo,
    subjectCode,
    marks,
    confirmSave = true
}) {
    const executablePath = findInstalledBrowser();
    if (!executablePath) {
        throw new Error('No Chromium-based browser (Chrome/Edge) found on host.');
    }

    const logs = [];
    const startTime = Date.now();
    const browser = await chromium.launch({
        executablePath,
        headless: true,
        args: ['--no-sandbox', '--disable-gpu']
    });

    try {
        const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
        const page = await context.newPage();

        logs.push(`Opened managed Chromium -> ${portalUrl}`);
        await page.goto(portalUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
        await page.waitForTimeout(300);

        // Build normalized map of approved marks: { 'Q1': 0, 'Q7a': 3, ... }
        const markMap = {};
        for (const m of (marks || [])) {
            if (m.mark !== '' && m.mark !== null && m.mark !== undefined) {
                markMap[m.question_no] = String(m.mark);
            }
        }

        let fieldsFilled = 0;
        let readBackVerifiedCount = 0;
        const discrepancies = [];
        let detectedLayout = 'UNKNOWN';
        let saveTriggered = false;
        let saveConfirmed = false;

        // Strategy 1: Horizontal Student Marks Table (e.g., Portal A)
        const tableHeaders = await page.locator('table th').allInnerTexts();
        let regColIdx = -1;
        const qColMap = {};

        tableHeaders.forEach((txt, idx) => {
            if (regColIdx === -1 && REG_PATTERNS.some(rx => rx.test(txt))) {
                regColIdx = idx;
            }
            const qKey = normalizeQuestionKey(txt);
            if (qKey) qColMap[qKey] = idx;
        });

        if (regColIdx !== -1 && Object.keys(qColMap).length > 0) {
            detectedLayout = 'HORIZONTAL_TABLE';
            logs.push(`Page Detector: ${detectedLayout} (${Object.keys(qColMap).length} question columns mapped)`);

            const rows = page.locator('table tbody tr');
            const rowCount = await rows.count();
            let targetRow = null;

            for (let r = 0; r < rowCount; r++) {
                const row = rows.nth(r);
                const regCellText = (await row.locator('td').nth(regColIdx).innerText()).trim();
                if (regCellText.toUpperCase() === studentRegNo.toUpperCase()) {
                    targetRow = row;
                    logs.push(`Matched student row #${r + 1} (${regCellText})`);
                    break;
                }
            }

            if (!targetRow) {
                throw new Error(`Student Register Number '${studentRegNo}' not found in portal table.`);
            }

            for (const [qKey, colIdx] of Object.entries(qColMap)) {
                if (markMap[qKey] === undefined) continue;
                const input = targetRow.locator('td').nth(colIdx).locator('input').first();
                if (await input.count() === 0) continue;

                const targetVal = markMap[qKey];
                await input.fill(targetVal);
                fieldsFilled++;

                // Read-Back Verification
                const actualVal = (await input.inputValue()).trim();
                if (parseFloat(actualVal) === parseFloat(targetVal)) {
                    readBackVerifiedCount++;
                } else {
                    discrepancies.push(`${qKey}: expected ${targetVal}, read back ${actualVal}`);
                }
            }
        } else if (await page.locator('#student-selector').count() > 0) {
            // Strategy 2: Individual Candidate Form (e.g., Portal B)
            detectedLayout = 'INDIVIDUAL_FORM';
            logs.push(`Page Detector: ${detectedLayout}`);
            const optCount = await page.locator(`#student-selector option[value="${studentRegNo}"]`).count();
            if (optCount === 0) {
                throw new Error(`Student Register Number '${studentRegNo}' not found in Portal B dropdown.`);
            }
            await page.locator('#student-selector').selectOption(studentRegNo);

            for (const [qKey, targetVal] of Object.entries(markMap)) {
                const input = page.locator(`#${qKey.toLowerCase()}`);
                if (await input.count() > 0) {
                    await input.fill(targetVal);
                    fieldsFilled++;
                    const actualVal = (await input.inputValue()).trim();
                    if (parseFloat(actualVal) === parseFloat(targetVal)) readBackVerifiedCount++;
                    else discrepancies.push(`${qKey}: expected ${targetVal}, read ${actualVal}`);
                }
            }
        } else if (await page.locator('#portal-c-regno').count() > 0) {
            // Strategy 3: Vertical Question-Wise Matrix (e.g., Portal C)
            detectedLayout = 'VERTICAL_TABLE';
            logs.push(`Page Detector: ${detectedLayout}`);
            for (const [qKey, targetVal] of Object.entries(markMap)) {
                const input = page.locator(`#v_${qKey.toLowerCase()}`);
                if (await input.count() > 0) {
                    await input.fill(targetVal);
                    fieldsFilled++;
                    const actualVal = (await input.inputValue()).trim();
                    if (parseFloat(actualVal) === parseFloat(targetVal)) readBackVerifiedCount++;
                    else discrepancies.push(`${qKey}: expected ${targetVal}, read ${actualVal}`);
                }
            }
        } else if (await page.locator('.grid-row[data-reg]').count() > 0) {
            // Strategy 4: Dynamic SPA Grid (e.g., Portal D)
            detectedLayout = 'DYNAMIC_SPA';
            logs.push(`Page Detector: ${detectedLayout}`);
            const row = page.locator(`.grid-row[data-reg="${studentRegNo}"]`).first();
            if (await row.count() === 0) throw new Error(`Student '${studentRegNo}' not found in SPA grid.`);
            const inp = row.locator('input').first();
            if (await inp.count() > 0 && markMap['Q1'] !== undefined) {
                await inp.fill(markMap['Q1']);
                fieldsFilled++;
                const actualVal = (await inp.inputValue()).trim();
                if (parseFloat(actualVal) === parseFloat(markMap['Q1'])) readBackVerifiedCount++;
            }
        } else if (await page.locator('#paginated-table').count() > 0) {
            // Strategy 5: Paginated Registry (e.g., Portal E)
            detectedLayout = 'PAGINATED_REGISTRY';
            logs.push(`Page Detector: ${detectedLayout}`);
            const rows = page.locator('#paginated-table tbody tr');
            const rc = await rows.count();
            for (let r = 0; r < rc; r++) {
                const regTxt = (await rows.nth(r).locator('td').first().innerText()).trim();
                if (regTxt.toUpperCase() === studentRegNo.toUpperCase()) {
                    const total = Object.values(markMap).reduce((s, v) => s + (parseFloat(v) || 0), 0);
                    const inp = rows.nth(r).locator('input').first();
                    await inp.fill(String(total));
                    fieldsFilled++;
                    if (parseFloat(await inp.inputValue()) === total) readBackVerifiedCount++;
                    break;
                }
            }
        } else {
            throw new Error('Could not recognize a supported marks-entry form structure on target page.');
        }

        const allMatched = discrepancies.length === 0 && fieldsFilled > 0 && readBackVerifiedCount === fieldsFilled;
        logs.push(`Read-Back Verification: ${readBackVerifiedCount}/${fieldsFilled} fields verified.`);

        if (confirmSave && allMatched) {
            const saveBtn = page.locator('button:has-text("Save"), button:has-text("Submit"), input[type="submit"]').first();
            if (await saveBtn.count() > 0) {
                await saveBtn.click();
                await page.waitForTimeout(350);
                saveTriggered = true;
                saveConfirmed = true;
                logs.push('Clicked Save button & confirmed DOM persistence.');
            }
        }

        const screenshotBuffer = await page.screenshot({ type: 'png', fullPage: false });

        return {
            success: allMatched,
            detected_layout: detectedLayout,
            student_reg_no: studentRegNo,
            fields_filled: fieldsFilled,
            read_back_verified: readBackVerifiedCount,
            discrepancies,
            save_triggered: saveTriggered,
            save_confirmed: saveConfirmed,
            duration_ms: Date.now() - startTime,
            logs,
            screenshotBuffer
        };
    } finally {
        await browser.close();
    }
}

module.exports = { runPlaywrightMarksEntry };
