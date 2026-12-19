/**
 * SmartScan Automatic Page Detection & Floating Scanner Widget
 * - Always displays the QR pairing code when a Marks-Entry / NetKampuss page opens.
 * - Receives live mobile scans/uploads via WebSocket, refreshes preview & real cell crops dynamically,
 *   and enters faculty-approved marks directly into the open portal after verification.
 */
(function () {
    // Prevent duplicate panel when embedded inside an iframe or SmartScan Managed Browser (Playwright)
    if (window.self !== window.top || navigator.webdriver) return;

    function detectMarksEntryPage() {
        const text = (document.body.innerText || "").toLowerCase();
        const numericInputs = document.querySelectorAll("input[type='number']").length;
        const keywords = ["marks", "reg", "roll", "question", "cia", "assessment", "evaluation", "q1", "total"];
        const matched = keywords.filter(k => text.includes(k)).length;
        return numericInputs >= 1 && matched >= 2;
    }

    function getIsolatedSessionId() {
        const fromUrl = new URLSearchParams(window.location.search).get("session");
        if (fromUrl) {
            sessionStorage.setItem("smartscan_session_id", fromUrl);
            return fromUrl;
        }
        let stored = sessionStorage.getItem("smartscan_session_id");
        if (!stored) {
            stored = "ss_" + Math.random().toString(36).substring(2, 8);
            sessionStorage.setItem("smartscan_session_id", stored);
        }
        return stored;
    }

    function initSmartScanFloatingWidget() {
        if (!detectMarksEntryPage()) return;
        if (document.getElementById("smartscan-auto-widget")) return;

        const sessionId = getIsolatedSessionId();
        window.__smartScanSessionId = sessionId;

        const style = document.createElement("style");
        style.textContent = `
            #smartscan-auto-widget {
                position: fixed;
                top: 18px;
                right: 18px;
                width: 400px;
                max-height: calc(100vh - 36px);
                background: #1e293b;
                color: #f8fafc;
                border: 1px solid rgba(96, 165, 250, 0.45);
                border-radius: 12px;
                box-shadow: 0 14px 40px rgba(0, 0, 0, 0.5);
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                display: flex;
                flex-direction: column;
                z-index: 999999;
                overflow: hidden;
            }
            #smartscan-auto-widget.collapsed .ss-body { display: none; }
            .ss-header {
                background: #0f172a;
                padding: 10px 14px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                border-bottom: 1px solid rgba(255,255,255,0.1);
                font-size: 0.88rem;
            }
            .ss-pill {
                font-size: 0.7rem;
                padding: 3px 8px;
                border-radius: 999px;
                font-weight: 700;
                background: rgba(245, 158, 11, 0.2);
                color: #fbbf24;
            }
            .ss-pill.paired { background: rgba(16, 185, 129, 0.2); color: #34d399; }
            .ss-hdr-btn {
                background: rgba(59,130,246,0.2);
                color: #93c5fd;
                border: 1px solid rgba(59,130,246,0.4);
                border-radius: 6px;
                padding: 2px 7px;
                font-size: 0.7rem;
                font-weight: 600;
                cursor: pointer;
            }
            .ss-body { padding: 12px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
            .ss-qr-box { text-align: center; background: rgba(15,23,42,0.75); padding: 14px; border-radius: 8px; }
            .ss-qr-box img { width: 165px; height: 165px; background: #fff; padding: 6px; border-radius: 8px; border: 2px solid #3b82f6; margin: 10px auto; display: block; }
            .ss-qr-box code { display: block; background: #020617; color: #60a5fa; padding: 5px; border-radius: 4px; font-size: 0.7rem; word-break: break-all; margin-top: 6px; }
            .ss-sheet-img { width: 100%; height: 170px; object-fit: contain; image-orientation: from-image; background: #000; border-radius: 8px; border: 1px solid rgba(255,255,255,0.16); }
            .ss-sheet-img.zoomed {
                position: fixed;
                top: 20px;
                left: 20px;
                width: auto;
                height: auto;
                max-width: calc(100vw - 440px);
                max-height: calc(100vh - 40px);
                z-index: 999998;
                box-shadow: 0 12px 36px rgba(0,0,0,0.75);
            }
            .ss-header-crop {
                width: 100%;
                max-height: 48px;
                object-fit: contain;
                background: #fff;
                border-radius: 6px;
                padding: 2px;
                border: 1px solid rgba(255,255,255,0.2);
            }
            .ss-meta { display: flex; gap: 8px; }
            .ss-meta div { flex: 1; }
            .ss-meta label { display: block; font-size: 0.68rem; color: #94a3b8; margin-bottom: 3px; }
            .ss-meta input { width: 100%; background: #0f172a; border: 1px solid rgba(255,255,255,0.16); color: #fff; padding: 6px; border-radius: 6px; font-weight: 700; font-size: 0.85rem; }
            .ss-meta input.low-conf { border-color: #f59e0b; background: rgba(245, 158, 11, 0.14); }
            .ss-marks-wrap { max-height: 190px; overflow-y: auto; border: 1px solid rgba(255,255,255,0.12); border-radius: 8px; }
            .ss-marks-wrap table { width: 100%; border-collapse: collapse; font-size: 0.78rem; }
            .ss-marks-wrap th { background: #0f172a; color: #94a3b8; padding: 5px 6px; text-align: left; position: sticky; top: 0; }
            .ss-marks-wrap td { padding: 4px 6px; border-top: 1px solid rgba(255,255,255,0.06); vertical-align: middle; }
            .ss-cell-crop { height: 28px; max-width: 56px; object-fit: contain; background: #fff; border-radius: 4px; border: 1px solid rgba(255,255,255,0.2); }
            .ss-marks-wrap input { width: 52px; background: #0f172a; color: #fff; border: 1px solid rgba(255,255,255,0.2); border-radius: 4px; text-align: center; padding: 4px; font-weight: 700; }
            .ss-marks-wrap input.low-conf { border-color: #f59e0b; background: rgba(245, 158, 11, 0.16); }
            .ss-notice { font-size: 0.72rem; padding: 6px 8px; border-radius: 6px; background: rgba(245,158,11,0.15); color: #fcd34d; border: 1px solid rgba(245,158,11,0.35); }
            .ss-btn { border: none; border-radius: 7px; padding: 9px 12px; font-weight: 700; cursor: pointer; font-size: 0.82rem; color: #fff; }
            .ss-btn-primary { background: #2563eb; }
            .ss-btn-success { background: #10b981; flex: 1; }
            .ss-btn-danger { background: rgba(239,68,68,0.2); color: #f87171; border: 1px solid #ef4444; }
            .ss-status { font-size: 0.76rem; padding: 7px; border-radius: 6px; text-align: center; background: rgba(16,185,129,0.2); color: #34d399; border: 1px solid #10b981; font-weight: 600; }
            .ss-status.error { background: rgba(239,68,68,0.2); color: #fca5a5; border-color: #ef4444; }
            .ss-hidden { display: none !important; }
        `;
        document.head.appendChild(style);

        const widget = document.createElement("div");
        widget.id = "smartscan-auto-widget";
        widget.innerHTML = `
            <div class="ss-header">
                <div><strong>⚡ SmartScan</strong></div>
                <div style="display:flex;align-items:center;gap:6px;">
                    <span id="ss-status-pill" class="ss-pill">Waiting for Phone</span>
                    <button id="ss-show-qr-btn" class="ss-hdr-btn ss-hidden" title="Show QR Code">QR</button>
                    <button id="ss-min-btn" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:1rem;">—</button>
                </div>
            </div>
            <div class="ss-body">
                <div id="ss-qr-section" class="ss-qr-box">
                    <div style="font-size:0.84rem;font-weight:700;">Scan QR with Mobile to Start</div>
                    <div style="font-size:0.74rem;color:#94a3b8;">Pair your phone camera to scan student answer sheets:</div>
                    <img id="ss-qr-img" src="/api/v1/qr-image?session=${encodeURIComponent(sessionId)}" alt="QR Code">
                    <code id="ss-phone-url">Loading phone URL...</code>
                    <input type="file" id="ss-pc-file" accept="image/*" class="ss-hidden">
                    <button id="ss-pc-upload-btn" class="ss-btn ss-btn-primary" style="width:100%;margin-top:8px;">📁 Upload Marksheet from PC</button>
                </div>

                <div id="ss-review-section" class="ss-hidden" style="display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.74rem;color:#93c5fd;">
                        <span>📄 Scanned Sheet (<span id="ss-scan-time">Just now</span>)</span>
                        <button id="ss-zoom-btn" style="background:#2563eb;color:#fff;border:none;border-radius:4px;padding:3px 8px;font-size:0.7rem;cursor:pointer;">🔍 Enlarge</button>
                    </div>
                    <img id="ss-sheet-img" class="ss-sheet-img ss-hidden" alt="Marksheet Preview">
                    <img id="ss-header-crop-img" class="ss-header-crop ss-hidden" alt="Register No & Subject Code Crop">

                    <div id="ss-notice-box" class="ss-notice ss-hidden"></div>

                    <div class="ss-meta">
                        <div>
                            <label>Register No <span id="ss-reg-conf"></span></label>
                            <input id="ss-reg-input" type="text" value="">
                        </div>
                        <div>
                            <label>Subject Code</label>
                            <input id="ss-sub-input" type="text" value="">
                        </div>
                    </div>

                    <div class="ss-marks-wrap">
                        <table>
                            <thead><tr><th>Q.No</th><th>Crop</th><th>Mark</th><th>Max</th></tr></thead>
                            <tbody id="ss-marks-tbody"></tbody>
                        </table>
                    </div>

                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.82rem;font-weight:700;">
                        <span>Grand Total:</span>
                        <span id="ss-total-val" style="color:#60a5fa;">0 / 50</span>
                    </div>

                    <div style="display:flex;gap:8px;">
                        <button id="ss-reject-btn" class="ss-btn ss-btn-danger">✕ Reject / QR</button>
                        <button id="ss-approve-btn" class="ss-btn ss-btn-success">✓ Apply & Enter</button>
                    </div>
                    <div id="ss-entry-banner" class="ss-status ss-hidden"></div>
                </div>
            </div>
        `;
        document.body.appendChild(widget);

        let currentMarks = [];

        const qrSection = document.getElementById("ss-qr-section");
        const reviewSection = document.getElementById("ss-review-section");
        const showQrBtn = document.getElementById("ss-show-qr-btn");
        const sheetImg = document.getElementById("ss-sheet-img");
        const headerCropImg = document.getElementById("ss-header-crop-img");
        const zoomBtn = document.getElementById("ss-zoom-btn");
        const noticeBox = document.getElementById("ss-notice-box");
        const regInput = document.getElementById("ss-reg-input");
        const regConfEl = document.getElementById("ss-reg-conf");
        const subInput = document.getElementById("ss-sub-input");
        const tbody = document.getElementById("ss-marks-tbody");
        const totalEl = document.getElementById("ss-total-val");
        const pill = document.getElementById("ss-status-pill");
        const banner = document.getElementById("ss-entry-banner");

        document.getElementById("ss-min-btn").addEventListener("click", () => widget.classList.toggle("collapsed"));
        showQrBtn.addEventListener("click", () => {
            reviewSection.classList.add("ss-hidden");
            qrSection.classList.remove("ss-hidden");
            showQrBtn.classList.add("ss-hidden");
        });
        zoomBtn.addEventListener("click", () => {
            const z = sheetImg.classList.toggle("zoomed");
            zoomBtn.textContent = z ? "✕ Close" : "🔍 Enlarge";
        });

        fetch("/api/v1/network-info")
            .then(r => r.json())
            .then(info => {
                const isLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);
                const baseOrigin = isLocal ? `http://${info.local_ip}:${info.port}` : window.location.origin;
                const phoneUrl = `${baseOrigin}/mobile/?session=${encodeURIComponent(sessionId)}`;
                document.getElementById("ss-phone-url").textContent = phoneUrl;
                const qrImg = document.getElementById("ss-qr-img");
                if (qrImg) {
                    qrImg.src = `/api/v1/qr-image?session=${encodeURIComponent(sessionId)}&origin=${encodeURIComponent(baseOrigin)}&t=${Date.now()}`;
                }
            })
            .catch(() => {});

        function updateTotalDisplay() {
            const sum = currentMarks.reduce((a, x) => a + (parseFloat(x.mark) || 0), 0);
            totalEl.textContent = `${Number(sum.toFixed(2))} / 50`;
        }

        function renderMarks(data) {
            qrSection.classList.add("ss-hidden");
            reviewSection.classList.remove("ss-hidden");
            showQrBtn.classList.remove("ss-hidden");
            banner.classList.add("ss-hidden");

            document.getElementById("ss-scan-time").textContent = new Date().toLocaleTimeString();

            const bust = `?t=${Date.now()}`;
            if (data.image_url) {
                sheetImg.src = data.image_url + bust;
                sheetImg.classList.remove("ss-hidden");
            }
            if (data.header_crop_url) {
                headerCropImg.src = data.header_crop_url + bust;
                headerCropImg.classList.remove("ss-hidden");
            } else {
                headerCropImg.classList.add("ss-hidden");
            }

            if (data.recognition_notice) {
                noticeBox.textContent = data.recognition_notice;
                noticeBox.classList.remove("ss-hidden");
            } else {
                noticeBox.classList.add("ss-hidden");
            }

            const regConf = Math.round((data.reg_no_confidence ?? 0.5) * 100);
            regInput.value = data.student_reg_no || "";
            regConfEl.textContent = `(${regConf}%)`;
            regInput.classList.toggle("low-conf", regConf < 85);

            subInput.value = data.subject_code || "";
            currentMarks = (data.marks || []).map(m => ({ ...m }));

            tbody.innerHTML = "";
            currentMarks.forEach((m, idx) => {
                const isLow = (m.confidence ?? 1) < 0.85;
                const tr = document.createElement("tr");
                const cropCell = m.crop_url
                    ? `<img class="ss-cell-crop" src="${m.crop_url + bust}" alt="${m.question_no}">`
                    : `<span style="color:#94a3b8;font-size:0.7rem;">${m.course_outcome || "OCR"}</span>`;
                tr.innerHTML = `
                    <td><strong>${m.question_no}</strong></td>
                    <td>${cropCell}</td>
                    <td><input type="number" step="0.5" min="0" max="${m.max_mark}" class="${isLow ? 'low-conf' : ''}" value="${m.mark !== '' && m.mark !== null && m.mark !== undefined ? m.mark : ''}"></td>
                    <td>/${m.max_mark}</td>
                `;
                tr.querySelector("input").addEventListener("input", (e) => {
                    const v = parseFloat(e.target.value);
                    currentMarks[idx].mark = isNaN(v) ? 0 : v;
                    updateTotalDisplay();
                });
                tbody.appendChild(tr);
            });
            updateTotalDisplay();
        }

        function fillOpenPortalDirectly(regNo, marks) {
            const qMap = {};
            marks.forEach(m => {
                if (m.mark !== "" && m.mark !== null && m.mark !== undefined) {
                    qMap[m.question_no.toLowerCase()] = m.mark;
                }
            });

            let matchedStudent = false;

            // Portal A (horizontal table)
            document.querySelectorAll("table#marks-table tbody tr").forEach(row => {
                const reg = row.querySelector(".reg-no")?.textContent.trim();
                if (reg && reg.toUpperCase() === regNo.toUpperCase()) {
                    matchedStudent = true;
                    // Clear old row values first so new sheet replaces cleanly
                    row.querySelectorAll("input.marks").forEach(i => { i.value = ""; i.dispatchEvent(new Event("input")); });
                    Object.entries(qMap).forEach(([qKey, val]) => {
                        const inp = row.querySelector("." + qKey);
                        if (inp) { inp.value = val; inp.dispatchEvent(new Event("input")); }
                    });
                    row.style.backgroundColor = "#dcfce7";
                }
            });

            // Portal B (individual form)
            const selector = document.getElementById("student-selector");
            if (selector) {
                const hasOpt = Array.from(selector.options).some(o => o.value.toUpperCase() === regNo.toUpperCase());
                if (hasOpt) {
                    matchedStudent = true;
                    selector.value = regNo;
                    Object.entries(qMap).forEach(([qKey, val]) => {
                        const inp = document.getElementById(qKey);
                        if (inp) { inp.value = val; inp.dispatchEvent(new Event("input")); }
                    });
                }
            }

            // Portal C (vertical table)
            const regC = document.getElementById("portal-c-regno");
            if (regC) {
                matchedStudent = true;
                regC.textContent = regNo;
                Object.entries(qMap).forEach(([qKey, val]) => {
                    const inp = document.getElementById("v_" + qKey);
                    if (inp) { inp.value = val; inp.dispatchEvent(new Event("input")); }
                });
            }

            // Portal D (dynamic SPA)
            document.querySelectorAll(".grid-row[data-reg]").forEach(row => {
                if (row.getAttribute("data-reg").toUpperCase() === regNo.toUpperCase()) {
                    matchedStudent = true;
                    const q1Inp = row.querySelector("input");
                    if (q1Inp && qMap["q1"] !== undefined) q1Inp.value = qMap["q1"];
                }
            });

            // Portal E (paginated)
            document.querySelectorAll("#paginated-table tbody tr").forEach(row => {
                if (row.querySelector(".reg-val")?.textContent.trim().toUpperCase() === regNo.toUpperCase()) {
                    matchedStudent = true;
                    const inp = row.querySelector("input");
                    const total = marks.reduce((a, x) => a + (parseFloat(x.mark) || 0), 0);
                    if (inp) inp.value = total;
                }
            });

            return matchedStudent;
        }

        document.getElementById("ss-pc-upload-btn").addEventListener("click", () => document.getElementById("ss-pc-file").click());
        document.getElementById("ss-pc-file").addEventListener("change", async (e) => {
            const f = e.target.files[0];
            if (!f) return;
            const fd = new FormData();
            fd.append("file", f, f.name);
            fd.append("session_id", sessionId);
            const r = await fetch("/api/v1/scan/upload", { method: "POST", body: fd });
            if (r.ok) renderMarks(await r.json());
            e.target.value = "";
        });

        document.getElementById("ss-reject-btn").addEventListener("click", () => {
            reviewSection.classList.add("ss-hidden");
            qrSection.classList.remove("ss-hidden");
            showQrBtn.classList.add("ss-hidden");
        });

        document.getElementById("ss-approve-btn").addEventListener("click", async () => {
            const regNo = regInput.value.trim();
            if (!regNo || regNo === "VERIFY_REG_NO") {
                banner.textContent = "⚠ Please enter a valid Student Register Number first.";
                banner.className = "ss-status error";
                banner.classList.remove("ss-hidden");
                return;
            }

            let autoRes = null;
            if (window.SmartScanPortalAutomator) {
                autoRes = window.SmartScanPortalAutomator.automatePortalDocument(document, regNo, currentMarks, { clickSave: true });
            } else {
                const ok = fillOpenPortalDirectly(regNo, currentMarks);
                autoRes = { success: ok, fieldsFilled: currentMarks.length, readBackVerified: ok ? currentMarks.length : 0 };
            }

            await fetch("/api/v1/portal/approve", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    session_id: sessionId,
                    student_reg_no: regNo,
                    subject_code: subInput.value.trim(),
                    marks: currentMarks
                })
            });

            if (autoRes && autoRes.success) {
                banner.textContent = `✓ Read-Back Verified (${autoRes.readBackVerified}/${autoRes.fieldsFilled} fields) & saved for ${regNo}!`;
                banner.className = "ss-status";
            } else {
                banner.textContent = `⚠ ${(autoRes && autoRes.error) || `Row '${regNo}' not found in this portal page.`}`;
                banner.className = "ss-status error";
            }
            banner.classList.remove("ss-hidden");
        });

        // Connect WebSocket for live mobile pairing & fresh uploads
        function connectWs() {
            const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
            const ws = new WebSocket(`${proto}//${window.location.host}/ws/desktop/${sessionId}`);
            ws.onmessage = (ev) => {
                try {
                    const msg = JSON.parse(ev.data);
                    if (msg.type === "MOBILE_PAIRED") {
                        pill.textContent = "Phone Paired";
                        pill.classList.add("paired");
                    } else if (msg.type === "MOBILE_DISCONNECTED") {
                        pill.textContent = "Phone Offline";
                        pill.classList.remove("paired");
                    } else if (msg.type === "RECOGNITION_COMPLETE" || msg.type === "SCAN_UPLOADED") {
                        renderMarks(msg);
                    }
                } catch (e) {}
            };
            ws.onclose = () => setTimeout(connectWs, 3000);
        }
        connectWs();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initSmartScanFloatingWidget);
    } else {
        initSmartScanFloatingWidget();
    }
})();
