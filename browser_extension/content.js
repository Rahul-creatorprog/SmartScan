/**
 * SmartScan Browser Extension Content Script (College & Home Direct Browser Mode)
 * Automatically detects marks-entry portals (including SPAs like NetKampuss)
 * and renders the paired SmartScan QR + Review overlay + performs safe Read-Back DOM Entry.
 */
(function () {
    if (window.self !== window.top) return;
    const DEFAULT_SMARTSCAN_SERVER = /*SMARTSCAN_ORIGIN_START*/"https://smartscan-1-48by.onrender.com"/*SMARTSCAN_ORIGIN_END*/;
    let SMARTSCAN_SERVER = (localStorage.getItem("smartscan_server_url") || DEFAULT_SMARTSCAN_SERVER).replace(/\/$/, "");

    function isSmartScanSelfPage() {
        const path = window.location.pathname || "/";
        if (window.location.origin === SMARTSCAN_SERVER) return true;
        if (
            window.location.port === "3000" &&
            (path === "/" || path.startsWith("/desktop") || path.startsWith("/mobile") || path.startsWith("/test-portal-"))
        ) {
            return true;
        }
        if (/^SmartScan\b/i.test(document.title || "")) return true;
        if (
            document.getElementById("pairing-section") ||
            document.getElementById("panel-status-pill") ||
            document.getElementById("main-workspace") ||
            document.getElementById("scanner-view")
        ) {
            return true;
        }
        return false;
    }

    if (isSmartScanSelfPage()) return;

    let sessionId = sessionStorage.getItem("smartscan_session_id");
    if (!sessionId) {
        const rand = (window.crypto && crypto.randomUUID)
            ? crypto.randomUUID().slice(0, 8)
            : Math.random().toString(36).substring(2, 10);
        sessionId = "ext_" + rand;
        sessionStorage.setItem("smartscan_session_id", sessionId);
    }

    let lastAppliedKey = "";

    function isMarksEntryPage() {
        if (isSmartScanSelfPage()) return false;
        const passInputs = document.querySelectorAll("input[type='password']").length;
        if (passInputs > 0) return false;
        const text = (document.body?.innerText || "").toLowerCase();
        const url = window.location.href.toLowerCase();
        const numInputs = document.querySelectorAll("input[type='number'], input[type='text']:not([type='search']), input:not([type])").length;
        const marksKeywords = ["marks", "internal", "cia", "assessment", "register", "roll no", "netkampuss", "q1", "total", "obtained"];
        const hits = marksKeywords.filter(k => text.includes(k) || url.includes(k)).length;
        return numInputs >= 4 && hits >= 2;
    }

    function normalizeQKey(txt) {
        const m = (txt || "").toLowerCase().replace(/\s+/g, "").match(/q(?:uestion)?\.?(\d+)(?:\(?([ab])\)?)?/i);
        return m ? `Q${m[1]}${(m[2] || "").toLowerCase()}` : null;
    }

    function fillInputSafe(inp, val) {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
        if (nativeSetter) nativeSetter.call(inp, String(val));
        else inp.value = String(val);
        inp.dispatchEvent(new Event("input", { bubbles: true }));
        inp.dispatchEvent(new Event("change", { bubbles: true }));
        const ok = parseFloat(inp.value) === parseFloat(val);
        inp.style.outline = ok ? "2px solid #10b981" : "2px solid #f59e0b";
        return ok;
    }

    function applyEntryToHostDOM(entry) {
        if (!entry || !entry.student_reg_no || !Array.isArray(entry.marks)) return { filled: 0, verified: 0 };
        const reg = entry.student_reg_no.trim().toUpperCase();
        const markMap = {};
        let computedTotal = 0;
        entry.marks.forEach(m => {
            if (m.mark !== "" && m.mark !== null && m.mark !== undefined) {
                markMap[m.question_no] = String(m.mark);
                computedTotal += parseFloat(m.mark) || 0;
            }
        });

        let filled = 0, verified = 0;
        const REG_RX = /reg\.?\s*no|register|roll\s*no|student\s*id|usn/i;
        const tables = document.querySelectorAll("table");

        // 1. Horizontal Student Marks Table
        for (const tbl of tables) {
            const ths = Array.from(tbl.querySelectorAll("thead th, tr:first-child th, tr:first-child td")).map(e => e.innerText.trim());
            const regCol = ths.findIndex(t => REG_RX.test(t));
            const qCols = {};
            let totalCol = -1;
            ths.forEach((txt, idx) => {
                const qK = normalizeQKey(txt);
                if (qK) qCols[qK] = idx;
                else if (/\btotal\b|obtained/i.test(txt)) totalCol = idx;
            });

            if (regCol !== -1) {
                const rows = tbl.querySelectorAll("tbody tr");
                for (const row of rows) {
                    const cells = row.querySelectorAll("td");
                    const cellReg = (cells[regCol]?.innerText || "").trim().toUpperCase();
                    if (cellReg === reg) {
                        for (const [qK, colIdx] of Object.entries(qCols)) {
                            if (markMap[qK] === undefined) continue;
                            const inp = cells[colIdx]?.querySelector("input");
                            if (inp) {
                                filled++;
                                if (fillInputSafe(inp, markMap[qK])) verified++;
                            }
                        }
                        if (filled === 0 && totalCol !== -1) {
                            const totInp = cells[totalCol]?.querySelector("input");
                            if (totInp) {
                                filled++;
                                if (fillInputSafe(totInp, computedTotal)) verified++;
                            }
                        }
                        if (filled > 0) return { filled, verified };
                    }
                }
            }
        }

        // 2. Dynamic SPA grid rows (e.g. data-reg attribute or row containing Register Number)
        const spaRow = document.querySelector(`[data-reg="${CSS.escape(entry.student_reg_no.trim())}"]`);
        if (spaRow) {
            const inputs = spaRow.querySelectorAll("input");
            if (inputs.length === 1) {
                filled++;
                if (fillInputSafe(inputs[0], markMap["Q1"] ?? computedTotal)) verified++;
                return { filled, verified };
            }
        }

        // 3. Individual Student Form or Vertical Question Form (only if student selector/text matches reg!)
        const studentSel = document.querySelector("select");
        if (studentSel) {
            const opt = Array.from(studentSel.options).find(o => (o.value || o.text || "").toUpperCase().includes(reg));
            if (opt) {
                studentSel.value = opt.value;
                studentSel.dispatchEvent(new Event("change", { bubbles: true }));
            }
        }
        const pageHasReg = (document.body?.innerText || "").toUpperCase().includes(reg) || !!studentSel?.value?.toUpperCase().includes(reg);
        if (pageHasReg) {
            const allInputs = document.querySelectorAll("input:not([type='hidden']):not([type='password']):not([type='submit']):not([type='button'])");
            for (const inp of allInputs) {
                const labelEl = inp.id ? document.querySelector(`label[for="${CSS.escape(inp.id)}"]`) : inp.closest("label");
                const hint = [labelEl?.innerText, inp.placeholder, inp.name, inp.id, inp.closest("tr")?.innerText].filter(Boolean).join(" ");
                const qK = normalizeQKey(hint);
                if (qK && markMap[qK] !== undefined) {
                    filled++;
                    if (fillInputSafe(inp, markMap[qK])) verified++;
                }
            }
        }

        return { filled, verified };
    }

    let bridgeBound = false;
    let pollIntervalId = null;

    function mountSmartScanExtensionPanel() {
        const onMarksPage = isMarksEntryPage();
        const existing = document.getElementById("smartscan-ext-root");
        if (!onMarksPage) {
            if (existing) existing.style.display = "none";
            return;
        }
        if (existing) {
            existing.style.display = "flex";
            return;
        }

        const root = document.createElement("div");
        root.id = "smartscan-ext-root";
        root.style.cssText = "position:fixed;top:16px;right:16px;width:430px;height:600px;z-index:2147483647;border-radius:12px;overflow:hidden;box-shadow:0 16px 48px rgba(0,0,0,0.45);border:1px solid #3b82f6;background:#0b1120;display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,sans-serif;";

        const bar = document.createElement("div");
        bar.style.cssText = "height:38px;background:#070b14;color:#f8fafc;display:flex;align-items:center;justify-content:space-between;padding:0 12px;font-size:12px;border-bottom:1px solid rgba(255,255,255,0.12);gap:8px;cursor:move;";
        bar.innerHTML = `
            <strong>⚡ SmartScan Assistant</strong>
            <span id="ss-ext-msg" style="color:#34d399;font-size:11px;flex:1;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>
            <button id="ss-ext-srv" title="Configure Server URL" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:12px;">⚙️</button>
            <button id="ss-ext-toggle" title="Minimize / Expand" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:14px;">—</button>
        `;

        const frame = document.createElement("iframe");
        frame.src = `${SMARTSCAN_SERVER}/desktop/?session=${encodeURIComponent(sessionId)}`;
        frame.allow = "clipboard-write";
        frame.style.cssText = "flex:1;border:none;width:100%;height:100%;";

        root.appendChild(bar);
        root.appendChild(frame);
        document.body.appendChild(root);

        document.getElementById("ss-ext-toggle").addEventListener("click", () => {
            const collapsed = frame.style.display === "none";
            frame.style.display = collapsed ? "block" : "none";
            root.style.height = collapsed ? "600px" : "38px";
        });

        document.getElementById("ss-ext-srv").addEventListener("click", () => {
            const next = prompt("Enter SmartScan Central Server URL:", SMARTSCAN_SERVER);
            if (next && /^https?:\/\//i.test(next.trim())) {
                SMARTSCAN_SERVER = next.trim().replace(/\/$/, "");
                localStorage.setItem("smartscan_server_url", SMARTSCAN_SERVER);
                frame.src = `${SMARTSCAN_SERVER}/desktop/?session=${encodeURIComponent(sessionId)}`;
            }
        });

        if (!bridgeBound) {
            bridgeBound = true;
            // Instant postMessage bridge strictly validated against SMARTSCAN_SERVER origin
            window.addEventListener("message", (evt) => {
                let allowedOrigin = SMARTSCAN_SERVER;
                try { allowedOrigin = new URL(SMARTSCAN_SERVER).origin; } catch (e) {}
                if (evt.origin !== allowedOrigin) return;
                if (evt.data && evt.data.type === "SMARTSCAN_APPLY_APPROVED" && evt.data.entry) {
                    const entry = evt.data.entry;
                    const stats = applyEntryToHostDOM(entry);
                    lastAppliedKey = `${entry.student_reg_no}:${entry.timestamp}`;
                    const msgEl = document.getElementById("ss-ext-msg");
                    if (msgEl && stats.filled > 0) msgEl.textContent = `✓ Entered ${stats.verified}/${stats.filled} for ${entry.student_reg_no}`;
                    frame.contentWindow?.postMessage({
                        type: "SMARTSCAN_DOM_RESULT",
                        regNo: entry.student_reg_no,
                        filled: stats.filled,
                        verified: stats.verified
                    }, allowedOrigin);
                }
            });
        }

        if (!pollIntervalId) {
            pollIntervalId = setInterval(async () => {
                if (!isMarksEntryPage()) return;
                try {
                    const res = await fetch(`${SMARTSCAN_SERVER}/api/v1/portal/latest-entry?session=${encodeURIComponent(sessionId)}`);
                    if (!res.ok) return;
                    const entry = await res.json();
                    const stamp = `${entry.student_reg_no}:${entry.timestamp}`;
                    if (entry.student_reg_no && entry.timestamp && stamp !== lastAppliedKey) {
                        const stats = applyEntryToHostDOM(entry);
                        if (stats.filled > 0) {
                            lastAppliedKey = stamp;
                            const msgEl = document.getElementById("ss-ext-msg");
                            if (msgEl) msgEl.textContent = `✓ Entered ${stats.verified}/${stats.filled} for ${entry.student_reg_no}`;
                        }
                    }
                } catch (e) {}
            }, 1200);
        }
    }

    // Detect both initial load & client-side SPA route transitions
    setTimeout(mountSmartScanExtensionPanel, 900);
    let mutationTimer = null;
    const observer = new MutationObserver(() => {
        if (mutationTimer) return;
        mutationTimer = setTimeout(() => {
            mutationTimer = null;
            mountSmartScanExtensionPanel();
        }, 400);
    });
    if (document.body) observer.observe(document.body, { childList: true, subtree: true });
})();
