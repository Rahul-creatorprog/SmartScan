/**
 * SmartScan Adaptive Portal DOM Analyzer & Automation Engine
 * Shared by both the Desktop Managed Workspace (/desktop/) and standalone portal widget.
 * Detects layout paradigms (Portals A-E), maps semantic question columns/labels,
 * fills approved marks, executes Read-Back Verification, and triggers Save.
 */
(function (global) {
    const REG_PATTERNS = [/reg\.?\s*no\.?/i, /register/i, /roll\s*no/i, /student\s*id/i, /usn/i];

    function normalizeQuestionKey(labelText) {
        const t = (labelText || "").toLowerCase().replace(/\s+/g, "");
        const m = t.match(/q(?:uestion)?\.?(\d+)(?:\(?([ab])\)?)?/i);
        if (!m) return null;
        return `Q${m[1]}${m[2] ? m[2].toLowerCase() : ""}`;
    }

    function detectPortalLayout(doc) {
        if (!doc) return { detected: false, layout: "UNKNOWN", label: "No Document" };
        if (doc.querySelector("#marks-table")) {
            return { detected: true, layout: "HORIZONTAL_TABLE", label: "Horizontal Marks Table (Portal A)" };
        }
        if (doc.querySelector("#student-selector")) {
            return { detected: true, layout: "INDIVIDUAL_FORM", label: "Individual Candidate Form (Portal B)" };
        }
        if (doc.querySelector("#portal-c-regno")) {
            return { detected: true, layout: "VERTICAL_TABLE", label: "Vertical Question Sheet (Portal C)" };
        }
        if (doc.querySelector(".grid-row[data-reg]")) {
            return { detected: true, layout: "DYNAMIC_SPA", label: "Dynamic SPA Grid (Portal D)" };
        }
        if (doc.querySelector("#paginated-table")) {
            return { detected: true, layout: "PAGINATED_REGISTRY", label: "Paginated Registry (Portal E)" };
        }
        const inputs = doc.querySelectorAll("input[type='number']").length;
        if (inputs >= 2) {
            return { detected: true, layout: "GENERIC_FORM", label: "Detected Marks Form" };
        }
        return { detected: false, layout: "UNKNOWN", label: "Unknown Page" };
    }

    function setNativeValueAndNotify(inputEl, valStr) {
        inputEl.focus();
        inputEl.value = valStr;
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        inputEl.dispatchEvent(new Event("change", { bubbles: true }));
        inputEl.dispatchEvent(new Event("blur", { bubbles: true }));
    }

    function automatePortalDocument(doc, regNo, marks, options = { clickSave: false }) {
        const detection = detectPortalLayout(doc);
        if (!detection.detected) {
            return { success: false, layout: "UNKNOWN", error: "Active page is not a recognized marks-entry page." };
        }

        const markMap = {};
        (marks || []).forEach(m => {
            if (m.mark !== "" && m.mark !== null && m.mark !== undefined) {
                markMap[m.question_no] = String(m.mark);
            }
        });

        let fieldsFilled = 0;
        let readBackVerified = 0;
        const discrepancies = [];

        if (detection.layout === "HORIZONTAL_TABLE") {
            const headers = Array.from(doc.querySelectorAll("#marks-table th"));
            let regColIdx = -1;
            const qColMap = {};

            headers.forEach((th, idx) => {
                const txt = th.innerText || th.textContent || "";
                if (regColIdx === -1 && REG_PATTERNS.some(rx => rx.test(txt))) regColIdx = idx;
                const qKey = normalizeQuestionKey(txt);
                if (qKey) qColMap[qKey] = idx;
            });

            if (regColIdx === -1) {
                return { success: false, layout: detection.layout, error: "Register Number column not found in table." };
            }

            const rows = Array.from(doc.querySelectorAll("#marks-table tbody tr"));
            const targetRow = rows.find(r => {
                const cells = r.querySelectorAll("td");
                if (!cells[regColIdx]) return false;
                return cells[regColIdx].textContent.trim().toUpperCase() === regNo.toUpperCase();
            });

            if (!targetRow) {
                return {
                    success: false,
                    layout: detection.layout,
                    error: `Student Register No '${regNo}' not found in portal table.`
                };
            }

            // Clear old marks in this row before writing
            targetRow.querySelectorAll("input").forEach(inp => setNativeValueAndNotify(inp, ""));

            const cells = targetRow.querySelectorAll("td");
            Object.entries(qColMap).forEach(([qKey, colIdx]) => {
                if (markMap[qKey] === undefined || !cells[colIdx]) return;
                const inp = cells[colIdx].querySelector("input");
                if (!inp) return;

                const expected = markMap[qKey];
                setNativeValueAndNotify(inp, expected);
                fieldsFilled++;

                // Read-Back Verification
                if (parseFloat(inp.value) === parseFloat(expected)) {
                    readBackVerified++;
                } else {
                    discrepancies.push(`${qKey}: expected ${expected}, read ${inp.value}`);
                }
            });

            targetRow.style.transition = "background-color 0.5s ease";
            targetRow.style.backgroundColor = "#dcfce7";
        } else if (detection.layout === "INDIVIDUAL_FORM") {
            const sel = doc.querySelector("#student-selector");
            const optExists = Array.from(sel.options).some(o => o.value.toUpperCase() === regNo.toUpperCase());
            if (!optExists) {
                return { success: false, layout: detection.layout, error: `Student '${regNo}' not found in dropdown.` };
            }
            sel.value = regNo;
            sel.dispatchEvent(new Event("change", { bubbles: true }));

            doc.querySelectorAll(".mark-input").forEach(inp => setNativeValueAndNotify(inp, ""));

            Object.entries(markMap).forEach(([qKey, expected]) => {
                const inp = doc.getElementById(qKey.toLowerCase());
                if (!inp) return;
                setNativeValueAndNotify(inp, expected);
                fieldsFilled++;
                if (parseFloat(inp.value) === parseFloat(expected)) readBackVerified++;
                else discrepancies.push(`${qKey}: expected ${expected}, read ${inp.value}`);
            });
        } else if (detection.layout === "VERTICAL_TABLE") {
            const regEl = doc.querySelector("#portal-c-regno");
            if (regEl) regEl.textContent = regNo;

            doc.querySelectorAll(".v-mark").forEach(inp => setNativeValueAndNotify(inp, ""));
            Object.entries(markMap).forEach(([qKey, expected]) => {
                const inp = doc.getElementById("v_" + qKey.toLowerCase());
                if (!inp) return;
                setNativeValueAndNotify(inp, expected);
                fieldsFilled++;
                if (parseFloat(inp.value) === parseFloat(expected)) readBackVerified++;
                else discrepancies.push(`${qKey}: expected ${expected}, read ${inp.value}`);
            });
        } else if (detection.layout === "DYNAMIC_SPA") {
            const rows = Array.from(doc.querySelectorAll(".grid-row[data-reg]"));
            const target = rows.find(r => r.getAttribute("data-reg").toUpperCase() === regNo.toUpperCase());
            if (!target) {
                return { success: false, layout: detection.layout, error: `Student '${regNo}' not found in SPA grid.` };
            }
            const inp = target.querySelector("input");
            if (inp && markMap["Q1"] !== undefined) {
                setNativeValueAndNotify(inp, markMap["Q1"]);
                fieldsFilled++;
                if (parseFloat(inp.value) === parseFloat(markMap["Q1"])) readBackVerified++;
            }
        } else if (detection.layout === "PAGINATED_REGISTRY") {
            const rows = Array.from(doc.querySelectorAll("#paginated-table tbody tr"));
            const target = rows.find(r => {
                const cell = r.querySelector("td");
                return cell && cell.textContent.trim().toUpperCase() === regNo.toUpperCase();
            });
            if (!target) {
                return { success: false, layout: detection.layout, error: `Student '${regNo}' not found on current page.` };
            }
            const total = Object.values(markMap).reduce((s, v) => s + (parseFloat(v) || 0), 0);
            const inp = target.querySelector("input");
            if (inp) {
                setNativeValueAndNotify(inp, String(total));
                fieldsFilled++;
                if (parseFloat(inp.value) === total) readBackVerified++;
            }
        }

        const verified = discrepancies.length === 0 && fieldsFilled > 0 && readBackVerified === fieldsFilled;

        let saved = false;
        if (options.clickSave && verified) {
            const saveBtn = doc.querySelector("#save-marks-btn, #submit-student-btn, #portal-c-save-btn, #spa-save-btn, button[type='submit']");
            if (saveBtn) {
                saveBtn.click();
                saved = true;
            }
        }

        return {
            success: verified,
            layout: detection.layout,
            layoutLabel: detection.label,
            fieldsFilled,
            readBackVerified,
            discrepancies,
            saved
        };
    }

    global.SmartScanPortalAutomator = {
        detectPortalLayout,
        automatePortalDocument
    };
})(window);
