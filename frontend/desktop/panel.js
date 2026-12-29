/**
 * SmartScan Clean Scanner-First Desktop Controller + Interactive Managed Browser + Learning Mode
 */
class SmartScanWorkspace {
    constructor() {
        this.sessionId = this.getOrCreateSessionId();
        this.ws = null;
        this.currentMarks = [];
        this.approvedQueue = [];
        this.browserActive = false;
        this.lastPageCategory = "UNKNOWN";
        this.isEmbeddedInExtension = window.self !== window.top;
        this.lastLearningAnalysis = null;

        // Top Bar
        this.sessionBadge = document.getElementById("session-badge");
        this.statusPill = document.getElementById("panel-status-pill");
        this.pillText = document.getElementById("pill-text");
        this.portalUrlInput = document.getElementById("portal-url-input");
        this.launchBrowserBtn = document.getElementById("launch-browser-btn");
        this.extHelpBtn = document.getElementById("ext-help-btn");
        this.backendCfgBtn = document.getElementById("backend-cfg-btn");
        this.extModal = document.getElementById("ext-modal");
        this.closeExtModal = document.getElementById("close-ext-modal");

        // Left Stage: Scanner vs Browser
        this.scannerStage = document.getElementById("scanner-stage");
        this.scannerStageSub = document.getElementById("scanner-stage-sub");
        this.pairingSection = document.getElementById("pairing-section");
        this.pairingUrlDisplay = document.getElementById("pairing-url-display");
        this.copyLinkBtn = document.getElementById("copy-link-btn");
        this.showQrBtn = document.getElementById("show-qr-btn");
        this.desktopUploadBtn = document.getElementById("desktop-upload-btn");
        this.desktopFileInput = document.getElementById("desktop-file-input");

        this.sheetPreviewBox = document.getElementById("desktop-sheet-preview-box");
        this.sheetPreviewImg = document.getElementById("desktop-sheet-preview");
        this.toggleSheetZoom = document.getElementById("toggle-sheet-zoom");
        this.formatBadge = document.getElementById("detected-format-badge");
        this.headerCropBar = document.getElementById("header-crop-bar");
        this.headerCropImg = document.getElementById("header-crop-img");

        // Browser Stage
        this.browserStage = document.getElementById("browser-stage");
        this.navBackBtn = document.getElementById("nav-back-btn");
        this.navReloadBtn = document.getElementById("nav-reload-btn");
        this.activeBrowserUrl = document.getElementById("active-browser-url");
        this.pageDetectBadge = document.getElementById("page-detect-badge");
        this.learningModeBtn = document.getElementById("learning-mode-btn");
        this.closeBrowserBtn = document.getElementById("close-browser-btn");
        this.remoteScreen = document.getElementById("remote-browser-screen");
        this.viewportWrap = document.getElementById("browser-viewport-wrap");
        this.browserOverlay = document.getElementById("browser-loading-overlay");
        this.learningDrawer = document.getElementById("learning-mode-drawer");
        this.learningBody = document.getElementById("learning-mode-body");
        this.closeLearningBtn = document.getElementById("close-learning-btn");
        this.saveConfigBtn = document.getElementById("save-portal-config-btn");

        // Right Stage: Marks Review & Queue
        this.waitingState = document.getElementById("waiting-review-state");
        this.reviewSection = document.getElementById("review-section");
        this.validationBanner = document.getElementById("validation-banner");
        this.regNoInput = document.getElementById("reg-no-input");
        this.regConfBadge = document.getElementById("reg-conf-badge");
        this.subjectInput = document.getElementById("subject-input");
        this.marksContainer = document.getElementById("marks-rows-container");
        this.secATotal = document.getElementById("sec-a-total");
        this.secBTotal = document.getElementById("sec-b-total");
        this.secCTotal = document.getElementById("sec-c-total");
        this.grandTotalVal = document.getElementById("grand-total-val");
        this.sheetTotalsCompare = document.getElementById("sheet-totals-compare");
        this.approveBtn = document.getElementById("approve-btn");
        this.rejectBtn = document.getElementById("reject-btn");
        this.portalEntryControls = document.getElementById("portal-entry-controls");
        this.browserEnterBtn = document.getElementById("browser-enter-btn");
        this.browserEnterAllBtn = document.getElementById("browser-enter-all-btn");
        this.browserSaveBtn = document.getElementById("browser-save-btn");
        this.statusBanner = document.getElementById("submission-status-banner");
        this.pwAuditBox = document.getElementById("playwright-audit-box");
        this.pwLogOutput = document.getElementById("pw-log-output");
        this.pwScreenshotLink = document.getElementById("pw-screenshot-link");

        this.queueCountBadge = document.getElementById("queue-count-badge");
        this.queueListEl = document.getElementById("approved-queue-list");
        this.exportCsvBtn = document.getElementById("export-csv-btn");

        this.init();
    }

    getOrCreateSessionId() {
        const params = new URLSearchParams(window.location.search);
        const fromUrl = params.get("session");
        if (fromUrl) {
            sessionStorage.setItem("smartscan_session_id", fromUrl);
            return fromUrl;
        }
        let stored = sessionStorage.getItem("smartscan_session_id");
        if (!stored) {
            const rand = (window.crypto && window.crypto.randomUUID)
                ? window.crypto.randomUUID().slice(0, 8)
                : Math.random().toString(36).substring(2, 10);
            stored = "ss_" + rand;
            sessionStorage.setItem("smartscan_session_id", stored);
        }
        return stored;
    }

    apiUrl(pathOrUrl) {
        return window.SmartScanConfig ? window.SmartScanConfig.apiUrl(pathOrUrl) : pathOrUrl;
    }

    init() {
        if (this.sessionBadge) this.sessionBadge.textContent = `Session: ${this.sessionId}`;

        const backendBase = window.SmartScanConfig ? window.SmartScanConfig.getBackendBase() : "";
        if (this.backendCfgBtn && backendBase) {
            this.backendCfgBtn.textContent = "🔌 Render Connected";
            this.backendCfgBtn.title = `Connected Backend: ${backendBase}`;
        }

        // Set crisp QR image, Mobile Link & pre-configured Extension ZIP download URL
        fetch(this.apiUrl("/api/v1/network-info"))
            .then(r => {
                if (!r.ok) throw new Error("Backend unreachable");
                return r.json();
            })
            .then(info => {
                const isLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);
                const frontendOrigin = backendBase
                    ? window.location.origin
                    : (isLocal ? `http://${info.local_ip}:${info.port}` : window.location.origin);
                const mobileUrl = backendBase
                    ? `${frontendOrigin}/mobile/?session=${encodeURIComponent(this.sessionId)}&backend=${encodeURIComponent(backendBase)}`
                    : `${frontendOrigin}/mobile/?session=${encodeURIComponent(this.sessionId)}`;
                const extOrigin = backendBase || frontendOrigin;

                this.pairingUrlDisplay.textContent = mobileUrl;
                const qrImg = document.getElementById("qr-image");
                if (qrImg) {
                    qrImg.src = this.apiUrl(`/api/v1/qr-image?session=${encodeURIComponent(this.sessionId)}&origin=${encodeURIComponent(frontendOrigin)}&mobile_url=${encodeURIComponent(mobileUrl)}&t=${Date.now()}`);
                }
                const extDownloadUrl = this.apiUrl(`/api/v1/extension/download?origin=${encodeURIComponent(extOrigin)}`);
                const extLink = document.getElementById("ext-zip-download-link");
                const quickExtLink = document.getElementById("quick-ext-download");
                const extOriginLabel = document.getElementById("ext-configured-origin");
                if (extLink) extLink.href = extDownloadUrl;
                if (quickExtLink) quickExtLink.href = extDownloadUrl;
                if (extOriginLabel) extOriginLabel.textContent = extOrigin;
            })
            .catch(() => {
                if (!backendBase && !["localhost", "127.0.0.1"].includes(window.location.hostname)) {
                    this.pairingUrlDisplay.textContent = "Click '🔌 Backend' in top bar & paste your Render server URL";
                    if (this.scannerStageSub) {
                        this.scannerStageSub.textContent = "Connect your Render backend URL using the 🔌 Backend button above to activate QR & OCR.";
                    }
                } else {
                    this.pairingUrlDisplay.textContent = `${window.location.origin}/mobile/?session=${this.sessionId}`;
                }
            });

        this.connectWebSocket();
        this.refreshApprovedQueue();

        // Pairing / Scanner Actions
        this.copyLinkBtn?.addEventListener("click", () => {
            navigator.clipboard?.writeText(this.pairingUrlDisplay.textContent).catch(() => {});
            this.copyLinkBtn.textContent = "Copied!";
            setTimeout(() => { this.copyLinkBtn.textContent = "Copy"; }, 1500);
        });

        this.showQrBtn?.addEventListener("click", () => {
            this.sheetPreviewBox.classList.add("hidden");
            this.pairingSection.classList.remove("hidden");
            this.showQrBtn.classList.add("hidden");
            this.scannerStageSub.textContent = "Scan the QR code below with your phone camera to connect and capture front sheets.";
        });

        this.desktopUploadBtn?.addEventListener("click", () => this.desktopFileInput.click());
        this.desktopFileInput?.addEventListener("change", (e) => this.handleDesktopUpload(e));

        this.toggleSheetZoom?.addEventListener("click", () => {
            const expanded = this.sheetPreviewImg.classList.toggle("expanded");
            this.toggleSheetZoom.textContent = expanded ? "✕ Close Zoom" : "🔍 Enlarge Full Screen";
        });

        // Marks Actions
        this.approveBtn?.addEventListener("click", () => this.handleApprove());
        this.rejectBtn?.addEventListener("click", () => this.handleReject());
        this.exportCsvBtn?.addEventListener("click", () => {
            window.open(this.apiUrl(`/api/v1/export/csv?session=${encodeURIComponent(this.sessionId)}`), "_blank");
        });

        // Managed Browser Actions (Explicit user click only!)
        this.launchBrowserBtn?.addEventListener("click", () => this.openManagedBrowser());
        this.portalUrlInput?.addEventListener("keydown", (e) => {
            if (e.key === "Enter") this.openManagedBrowser();
        });
        this.navBackBtn?.addEventListener("click", () => this.navigateBrowser("back"));
        this.navReloadBtn?.addEventListener("click", () => this.navigateBrowser("reload"));
        this.closeBrowserBtn?.addEventListener("click", () => this.closeManagedBrowser());
        this.learningModeBtn?.addEventListener("click", () => this.openLearningMode());
        this.closeLearningBtn?.addEventListener("click", () => this.learningDrawer.classList.add("hidden"));
        this.saveConfigBtn?.addEventListener("click", () => this.saveCurrentLearningConfig());

        this.browserEnterBtn?.addEventListener("click", () => this.enterMarksIntoOpenBrowser(false));
        this.browserEnterAllBtn?.addEventListener("click", () => this.enterAllApprovedIntoOpenBrowser());
        this.browserSaveBtn?.addEventListener("click", () => this.enterMarksIntoOpenBrowser(true));

        // Receive DOM entry verification feedback when embedded inside Chrome Extension over NetKampuss
        window.addEventListener("message", (evt) => {
            if (evt.data && evt.data.type === "SMARTSCAN_DOM_RESULT") {
                const d = evt.data;
                if (d.filled > 0) {
                    this.showStatus(`✓ Entered & Verified (${d.verified}/${d.filled} fields) for ${d.regNo} directly on portal page! Review & Save on portal.`, "success");
                } else {
                    this.showStatus(`⚠ Could not find matching row/fields for ${d.regNo} on current portal page.`, "error");
                }
            }
        });

        // Remote Browser Mouse & Keyboard Forwarding
        this.remoteScreen?.addEventListener("click", (e) => {
            this.viewportWrap.focus();
            const rect = this.remoteScreen.getBoundingClientRect();
            const x = ((e.clientX - rect.left) / rect.width) * 1280;
            const y = ((e.clientY - rect.top) / rect.height) * 800;
            this.sendWs({ type: "BROWSER_INPUT", event: "click", x, y });
        });
        this.viewportWrap?.addEventListener("wheel", (e) => {
            e.preventDefault();
            this.sendWs({ type: "BROWSER_INPUT", event: "wheel", deltaX: e.deltaX, deltaY: e.deltaY });
        }, { passive: false });
        this.viewportWrap?.addEventListener("keydown", (e) => {
            if (!this.browserActive) return;
            if (["Tab", "Backspace", "Enter", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Escape"].includes(e.key)) {
                e.preventDefault();
            }
            this.sendWs({ type: "BROWSER_INPUT", event: "keydown", key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey });
        });

        // Extension Modal & Backend URL Configuration
        this.extHelpBtn?.addEventListener("click", () => this.extModal.classList.remove("hidden"));
        this.closeExtModal?.addEventListener("click", () => this.extModal.classList.add("hidden"));
        this.backendCfgBtn?.addEventListener("click", () => {
            const cur = window.SmartScanConfig ? window.SmartScanConfig.getBackendBase() : "";
            const next = prompt(
                "Enter your Render Backend URL (e.g. https://smartscan-automation.onrender.com)\nLeave blank to use same server host:",
                cur
            );
            if (next !== null) {
                window.SmartScanConfig?.setBackendBase(next);
                window.location.reload();
            }
        });
    }

    connectWebSocket() {
        const wsEndpoint = window.SmartScanConfig
            ? window.SmartScanConfig.wsUrl(`/ws/desktop/${encodeURIComponent(this.sessionId)}`)
            : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws/desktop/${encodeURIComponent(this.sessionId)}`;
        this.ws = new WebSocket(wsEndpoint);

        this.ws.onmessage = (evt) => {
            try {
                const msg = JSON.parse(evt.data);
                this.handleServerMessage(msg);
            } catch (e) {}
        };
        this.ws.onclose = () => setTimeout(() => this.connectWebSocket(), 2500);
    }

    sendWs(obj) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(obj));
        }
    }

    handleServerMessage(data) {
        switch (data.type) {
            case "MOBILE_PAIRED":
                this.statusPill.className = "status-pill connected";
                this.pillText.textContent = "Phone Paired";
                break;

            case "MOBILE_DISCONNECTED":
                this.statusPill.className = "status-pill disconnected";
                this.pillText.textContent = "Phone Offline";
                break;

            case "SCAN_UPLOADED":
            case "RECOGNITION_COMPLETE":
                this.loadScannedBooklet(data);
                break;

            case "BROWSER_FRAME":
                if (this.remoteScreen && data.image_b64) {
                    this.remoteScreen.src = `data:image/jpeg;base64,${data.image_b64}`;
                    this.browserOverlay?.classList.add("hidden");
                }
                break;

            case "PAGE_DETECTED":
                this.lastPageCategory = data.category || "PORTAL_PAGE";
                this.activeBrowserUrl.value = data.url || "";
                const labelMap = {
                    LOGIN_PAGE: "🔐 Login Page (Manual Login)",
                    SELECTION_PAGE: "📋 Exam / Subject Selection",
                    MARKS_ENTRY_PAGE: data.has_verified_config ? "✓ Verified Marks-Entry Page" : "⚡ Marks-Entry Detected (Run Learning Mode)",
                    CONFIRMATION_PAGE: "✅ Confirmation Page",
                    PORTAL_PAGE: "🌐 Portal Page"
                };
                this.pageDetectBadge.textContent = labelMap[data.category] || data.category;
                if (data.category === "MARKS_ENTRY_PAGE") {
                    this.portalEntryControls?.classList.remove("hidden");
                    this.updateBatchEnterButton();
                }
                break;

            case "ENTRY_COMPLETED":
                this.refreshApprovedQueue();
                break;
        }
    }

    async handleDesktopUpload(e) {
        const file = e.target.files[0];
        if (!file) return;
        const fd = new FormData();
        fd.append("file", file, file.name);
        fd.append("session_id", this.sessionId);
        const res = await fetch(this.apiUrl("/api/v1/scan/upload"), { method: "POST", body: fd });
        if (res.ok) {
            const data = await res.json();
            this.loadScannedBooklet(data);
        }
        e.target.value = "";
    }

    loadScannedBooklet(data) {
        // Show sheet preview cleanly on left (unless Managed Browser is open!)
        const bust = `?t=${Date.now()}`;
        if (!this.browserActive && data.image_url) {
            this.pairingSection.classList.add("hidden");
            this.sheetPreviewBox.classList.remove("hidden");
            this.showQrBtn.classList.remove("hidden");
            this.scannerStageSub.textContent = "Review recognized handwriting crops against the original front sheet.";
        }
        if (data.image_url) {
            this.sheetPreviewImg.src = this.apiUrl(data.image_url) + bust;
        }
        if (this.formatBadge && data.booklet_format) {
            this.formatBadge.textContent = `Format: ${data.booklet_format}`;
        }
        if (data.header_crop_url && this.headerCropBar && this.headerCropImg) {
            this.headerCropImg.src = this.apiUrl(data.header_crop_url) + bust;
            this.headerCropBar.classList.remove("hidden");
        }

        // Show review panel on right
        this.waitingState.classList.add("hidden");
        this.reviewSection.classList.remove("hidden");
        this.statusBanner.classList.add("hidden");
        this.pwAuditBox.classList.add("hidden");

        this.regNoInput.value = data.student_reg_no || "";
        this.subjectInput.value = data.subject_code || "";
        const regConfPct = Math.round((data.reg_no_confidence || 0.9) * 100);
        this.regConfBadge.textContent = `${regConfPct}% OMR`;
        this.regConfBadge.className = `conf-badge ${regConfPct < 85 ? "low" : ""}`;

        // Cross-check warnings banner
        const warnings = data.validation_warnings || [];
        if (warnings.length) {
            this.validationBanner.textContent = `⚠ ${warnings.join(" ")}`;
            this.validationBanner.className = "validation-banner warn";
            this.validationBanner.classList.remove("hidden");
        } else {
            this.validationBanner.textContent = `✓ ${data.recognition_notice || "Booklet recognized cleanly."}`;
            this.validationBanner.className = "validation-banner ok";
            this.validationBanner.classList.remove("hidden");
        }

        if (data.sheet_totals && (data.sheet_totals.grand !== null || data.sheet_totals.secA !== null)) {
            const st = data.sheet_totals;
            this.sheetTotalsCompare.textContent = `Handwritten Sheet Totals — Sec A: ${st.secA ?? "-"}, Sec B: ${st.secB ?? "-"}, Sec C: ${st.secC ?? "-"}, Grand: ${st.grand ?? "-"}`;
            this.sheetTotalsCompare.classList.remove("hidden");
        } else {
            this.sheetTotalsCompare.classList.add("hidden");
        }

        this.currentMarks = (data.marks || []).map(m => ({ ...m }));
        this.renderMarksRows(bust);
        this.calculateTotals();
    }

    renderMarksRows(bust = "") {
        this.marksContainer.innerHTML = "";
        this.currentMarks.forEach((item, idx) => {
            const tr = document.createElement("tr");
            const isLow = (item.confidence ?? 1.0) < 0.85;
            const confPct = Math.round((item.confidence ?? 0.95) * 100);
            const cropHtml = item.crop_url
                ? `<img src="${this.apiUrl(item.crop_url) + bust}" alt="${item.question_no}" style="height:28px;max-width:58px;object-fit:contain;background:#fff;border-radius:4px;">`
                : `<span style="font-size:0.7rem;color:#94a3b8;">${item.course_outcome || "CO"} (${confPct}%)</span>`;

            tr.innerHTML = `
                <td><strong>${item.question_no}</strong><div style="font-size:0.65rem;color:#64748b;">${item.course_outcome || ""}</div></td>
                <td>${cropHtml}</td>
                <td><input type="number" step="0.5" min="0" max="${item.max_mark}" class="mark-cell-input ${isLow ? "low-conf" : ""}" value="${item.mark !== "" && item.mark !== null && item.mark !== undefined ? item.mark : ""}"></td>
                <td><small style="color:#94a3b8">/${item.max_mark}</small></td>
            `;
            tr.querySelector("input").addEventListener("input", (e) => {
                const v = parseFloat(e.target.value);
                this.currentMarks[idx].mark = isNaN(v) ? "" : v;
                this.calculateTotals();
            });
            this.marksContainer.appendChild(tr);
        });
    }

    calculateTotals() {
        let a = 0, b = 0, c = 0;
        for (const m of this.currentMarks) {
            const v = parseFloat(m.mark) || 0;
            if (m.section === "A") a += v;
            else if (m.section === "B") b += v;
            else if (m.section === "C") c += v;
        }
        this.secATotal.textContent = a;
        this.secBTotal.textContent = b;
        this.secCTotal.textContent = c;
        this.grandTotalVal.textContent = a + b + c;
    }

    async handleApprove() {
        const regNo = this.regNoInput.value.trim();
        const subjectCode = this.subjectInput.value.trim();
        if (!regNo || regNo === "VERIFY_REG_NO" || regNo.includes("?")) {
            this.showStatus("⚠ Verify and enter a valid Register Number before approving.", "error");
            return;
        }
        if (this.approveBtn?.disabled) return;
        if (this.approveBtn) this.approveBtn.disabled = true;

        try {
            const res = await fetch(this.apiUrl("/api/v1/portal/approve"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    session_id: this.sessionId,
                    student_reg_no: regNo,
                    subject_code: subjectCode,
                    marks: this.currentMarks
                })
            });
            const data = await res.json();
            if (res.ok) {
                await this.refreshApprovedQueue();

                // 1. If opened inside Chrome Extension over live NetKampuss/portal tab -> push directly to parent DOM!
                if (this.isEmbeddedInExtension) {
                    window.parent.postMessage({
                        type: "SMARTSCAN_APPLY_APPROVED",
                        entry: {
                            student_reg_no: regNo,
                            subject_code: subjectCode,
                            marks: this.currentMarks,
                            timestamp: data.timestamp
                        }
                    }, "*");
                    this.showStatus(`✓ Approved ${regNo} (${data.total_marks} marks) — entering into active portal page...`, "success");
                    return;
                }

                // 2. If Managed Cloud Browser is open on a detected Marks-Entry Page -> auto-enter via Playwright with Read-Back Verification!
                if (this.browserActive && this.lastPageCategory === "MARKS_ENTRY_PAGE") {
                    this.portalEntryControls.classList.remove("hidden");
                    await this.enterMarksIntoOpenBrowser(false);
                    return;
                }

                // 3. Otherwise save in queue cleanly until faculty opens a marks-entry page (never type into Login/wrong page!)
                if (this.browserActive) {
                    this.portalEntryControls.classList.remove("hidden");
                    this.showStatus(`✓ Approved ${regNo} (${data.total_marks} marks). Navigate to a Marks-Entry page in the browser, then marks can be entered automatically.`, "success");
                } else {
                    this.showStatus(`✓ Approved ${regNo} (${data.total_marks} marks) in queue! Open NetKampuss Browser (top bar) when ready to enter into portal, or download CSV.`, "success");
                }
            } else {
                throw new Error(data.error || "Failed to approve marks.");
            }
        } catch (err) {
            this.showStatus(`⚠ ${err.message}`, "error");
        } finally {
            if (this.approveBtn) this.approveBtn.disabled = false;
        }
    }

    updateBatchEnterButton() {
        if (!this.browserEnterAllBtn) return;
        if (this.browserActive && this.lastPageCategory === "MARKS_ENTRY_PAGE" && this.approvedQueue.length > 1) {
            this.browserEnterAllBtn.textContent = `⚡ Enter All (${this.approvedQueue.length})`;
            this.browserEnterAllBtn.classList.remove("hidden");
        } else {
            this.browserEnterAllBtn.classList.add("hidden");
        }
    }

    async enterAllApprovedIntoOpenBrowser() {
        if (!this.approvedQueue.length) return;
        let okCount = 0, failList = [];
        for (const item of this.approvedQueue) {
            try {
                const res = await fetch(this.apiUrl("/api/v1/browser/enter-marks"), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        session_id: this.sessionId,
                        student_reg_no: item.student_reg_no,
                        marks: item.marks || [],
                        confirm_save: false
                    })
                });
                const d = await res.json();
                if (res.ok && d.success) okCount++;
                else failList.push(`${item.student_reg_no} (${d.error || "mismatch"})`);
            } catch (err) {
                failList.push(`${item.student_reg_no} (${err.message})`);
            }
        }
        if (failList.length === 0) {
            this.showStatus(`✓ Entered & Read-Back Verified all ${okCount}/${this.approvedQueue.length} students on portal! Review & click Save Portal.`, "success");
        } else {
            this.showStatus(`⚠ Entered ${okCount}/${this.approvedQueue.length}. Check: ${failList.join("; ")}`, "error");
        }
    }

    handleReject() {
        this.reviewSection.classList.add("hidden");
        this.waitingState.classList.remove("hidden");
        if (!this.browserActive) {
            this.sheetPreviewBox.classList.add("hidden");
            this.pairingSection.classList.remove("hidden");
            this.showQrBtn.classList.add("hidden");
        }
    }

    async refreshApprovedQueue() {
        try {
            const res = await fetch(this.apiUrl(`/api/v1/approved-queue?session=${encodeURIComponent(this.sessionId)}`));
            const data = await res.json();
            this.approvedQueue = data.entries || [];
            this.queueCountBadge.textContent = `${this.approvedQueue.length} Approved`;
            this.exportCsvBtn.disabled = this.approvedQueue.length === 0;
            this.updateBatchEnterButton();
            this.queueListEl.innerHTML = "";
            for (const item of this.approvedQueue) {
                const chip = document.createElement("button");
                chip.className = "queue-chip";
                chip.type = "button";
                chip.textContent = `${item.student_reg_no} (${item.total_marks})`;
                chip.addEventListener("click", () => {
                    this.waitingState.classList.add("hidden");
                    this.reviewSection.classList.remove("hidden");
                    this.regNoInput.value = item.student_reg_no;
                    this.subjectInput.value = item.subject_code;
                    this.currentMarks = (item.marks || []).map(m => ({ ...m }));
                    this.renderMarksRows();
                    this.calculateTotals();
                });
                this.queueListEl.appendChild(chip);
            }
        } catch (e) {}
    }

    async openManagedBrowser() {
        const rawUrl = this.portalUrlInput.value.trim();
        if (!rawUrl) {
            alert("Enter the NetKampuss or examination portal URL first (e.g. https://...)");
            this.portalUrlInput.focus();
            return;
        }
        this.browserActive = true;
        this.scannerStage.classList.add("hidden");
        this.browserStage.classList.remove("hidden");
        this.browserOverlay.classList.remove("hidden");
        this.portalEntryControls.classList.remove("hidden");

        try {
            const res = await fetch(this.apiUrl("/api/v1/browser/open"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ session_id: this.sessionId, url: rawUrl })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Could not open portal URL.");
            this.activeBrowserUrl.value = data.url || rawUrl;
            this.lastPageCategory = data.category || "PORTAL_PAGE";
            this.updateBatchEnterButton();
        } catch (err) {
            this.browserOverlay.textContent = `⚠ Error: ${err.message}`;
        }
    }

    async navigateBrowser(action, url) {
        await fetch(this.apiUrl("/api/v1/browser/navigate"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ session_id: this.sessionId, action, url })
        });
    }

    async closeManagedBrowser() {
        this.browserActive = false;
        this.browserStage.classList.add("hidden");
        this.scannerStage.classList.remove("hidden");
        this.learningDrawer.classList.add("hidden");
        await this.navigateBrowser("close");
    }

    async openLearningMode() {
        this.learningDrawer.classList.remove("hidden");
        this.learningBody.textContent = "Inspecting portal DOM structure, headings, accessible labels, and Save buttons...";
        try {
            const res = await fetch(this.apiUrl(`/api/v1/browser/learning-mode?session=${encodeURIComponent(this.sessionId)}`));
            const data = await res.json();
            if (!res.ok) throw new Error(data.message);
            this.lastLearningAnalysis = data;
            const pm = data.proposed_mapping || {};
            const qList = pm.question_columns ? Object.keys(pm.question_columns).join(", ") : ((pm.field_mappings || []).map(f => f.smartscan_field).join(", ") || "None detected yet");
            this.learningBody.innerHTML = `
                <div><b>Page Title:</b> ${data.title || "-"} (${data.category})</div>
                <div><b>Detected Structure:</b> ${pm.layout_type || "UNMAPPED"} (Confidence: ${Math.round((pm.confidence || 0.4) * 100)}%)</div>
                <div><b>Mapped Fields:</b> ${qList}</div>
                ${pm.save_buttons?.length ? `<div><b>Save Controls:</b> ${pm.save_buttons.join(", ")}</div>` : ""}
                <div style="margin-top:6px;color:#93c5fd;">${data.verified_config ? "✓ Verified profile already saved for this host." : "Confirm these detected fields before clicking Save Verified Portal Configuration."}</div>
            `;
        } catch (err) {
            this.learningBody.textContent = `⚠ ${err.message}`;
        }
    }

    async saveCurrentLearningConfig() {
        if (!this.lastLearningAnalysis?.proposed_mapping) return;
        const res = await fetch(this.apiUrl("/api/v1/browser/save-config"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                session_id: this.sessionId,
                url: this.lastLearningAnalysis.url,
                mapping: this.lastLearningAnalysis.proposed_mapping
            })
        });
        if (res.ok) {
            this.learningDrawer.classList.add("hidden");
            this.showStatus("✓ Portal field mapping verified and saved for automatic mode!", "success");
        }
    }

    async enterMarksIntoOpenBrowser(confirmSave) {
        const regNo = this.regNoInput.value.trim();
        if (!regNo || regNo === "VERIFY_REG_NO") {
            this.showStatus("⚠ Enter a valid Register Number first.", "error");
            return;
        }
        this.showStatus(confirmSave ? "💾 Saving verified marks in portal..." : "🤖 Filling & read-back verifying in open browser...", "success");
        try {
            const res = await fetch(this.apiUrl("/api/v1/browser/enter-marks"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    session_id: this.sessionId,
                    student_reg_no: regNo,
                    marks: this.currentMarks,
                    confirm_save: confirmSave
                })
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || "Entry mismatch — verify portal page & Learning Mode.");
            this.showStatus(`✓ ${confirmSave ? "Saved & " : ""}Read-Back Verified (${data.read_back_verified}/${data.fields_filled} fields) in ${data.detected_layout}!`, "success");
            if (data.screenshot_url) {
                this.pwLogOutput.textContent = (data.logs || []).join("\n");
                this.pwScreenshotLink.href = this.apiUrl(data.screenshot_url);
                this.pwAuditBox.classList.remove("hidden");
            }
        } catch (err) {
            this.showStatus(`⚠ ${err.message}`, "error");
        }
    }

    showStatus(text, type) {
        this.statusBanner.textContent = text;
        this.statusBanner.className = `status-banner ${type}`;
        this.statusBanner.classList.remove("hidden");
    }
}

document.addEventListener("DOMContentLoaded", () => {
    window.smartScanWorkspace = new SmartScanWorkspace();
});
