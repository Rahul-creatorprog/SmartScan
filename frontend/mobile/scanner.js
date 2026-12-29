/**
 * SmartScan Mobile Scanner Controller
 * Handles Camera API, Native Camera / File Upload Preview (both pre- & post-upload),
 * Mobile Marks Entry Page, and Real-Time Sync with Desktop & Portal.
 */

class SmartScanMobileController {
    constructor() {
        // UI Elements
        this.videoEl = document.getElementById("camera-stream");
        this.viewfinderEl = document.getElementById("viewfinder");
        this.qualityHudEl = document.getElementById("quality-hud");
        this.httpFallbackCard = document.getElementById("http-fallback-card");
        this.qualityCanvas = document.getElementById("quality-canvas");

        this.shutterBtn = document.getElementById("shutter-btn");
        this.switchCameraBtn = document.getElementById("switch-camera-btn");
        this.pickImageBtn = document.getElementById("pick-image-btn");
        this.cardCameraBtn = document.getElementById("card-camera-btn");
        this.cardUploadBtn = document.getElementById("card-upload-btn");
        this.cameraInput = document.getElementById("camera-input");
        this.fileInput = document.getElementById("file-input");

        // Tabs & Views
        this.tabScannerBtn = document.getElementById("tab-scanner-btn");
        this.tabMarksBtn = document.getElementById("tab-marks-btn");
        this.scannerView = document.getElementById("scanner-view");
        this.marksEntryView = document.getElementById("marks-entry-view");
        this.controlsFooter = document.getElementById("controls-footer");

        // Status & HUD
        this.connectionBadge = document.getElementById("connection-badge");
        this.connectionText = document.getElementById("connection-status-text");
        this.sessionDisplay = document.getElementById("session-display");
        this.lightingVal = document.getElementById("lighting-val");
        this.lightingIndicator = document.getElementById("lighting-indicator");
        this.focusVal = document.getElementById("focus-val");
        this.focusIndicator = document.getElementById("focus-indicator");
        this.toastEl = document.getElementById("toast-message");

        // Preview Overlay Elements
        this.previewContainer = document.getElementById("preview-container");
        this.previewTitle = document.getElementById("preview-title");
        this.previewStatusBadge = document.getElementById("preview-status-badge");
        this.capturedPreview = document.getElementById("captured-preview");
        this.postUploadSummary = document.getElementById("post-upload-summary");
        this.summaryReg = document.getElementById("summary-reg");
        this.summaryTotal = document.getElementById("summary-total");
        this.preUploadActions = document.getElementById("pre-upload-actions");
        this.postUploadActions = document.getElementById("post-upload-actions");
        this.retakeBtn = document.getElementById("retake-btn");
        this.uploadBtn = document.getElementById("upload-btn");
        this.scanNextBtn = document.getElementById("scan-next-btn");
        this.openMarksAfterUploadBtn = document.getElementById("open-marks-after-upload-btn");

        // Progress & History
        this.liveControls = document.getElementById("live-controls");
        this.uploadProgressWrapper = document.getElementById("upload-progress-wrapper");
        this.uploadProgressBar = document.getElementById("upload-progress-bar");
        this.uploadProgressText = document.getElementById("upload-progress-text");
        this.scanCountBadge = document.getElementById("scan-count-badge");
        this.historyDrawer = document.getElementById("history-drawer");
        this.historyToggleBtn = document.getElementById("history-toggle-btn");
        this.closeDrawerBtn = document.getElementById("close-drawer-btn");
        this.historyList = document.getElementById("history-list");

        // Mobile Marks Entry Form Elements
        this.mobileRegInput = document.getElementById("mobile-reg-no");
        this.mobileSubjectInput = document.getElementById("mobile-subject-code");
        this.mobileMarksTbody = document.getElementById("mobile-marks-tbody");
        this.marksTotalPill = document.getElementById("marks-total-pill");
        this.mobileBackScanBtn = document.getElementById("mobile-back-scan-btn");
        this.mobileApproveBtn = document.getElementById("mobile-approve-btn");
        this.mobileEntryStatus = document.getElementById("mobile-entry-status");

        // State
        this.currentStream = null;
        this.cameraAvailable = false;
        this.facingMode = "environment";
        this.sessionId = this.extractSessionId();
        this.ws = null;
        this.isWsConnected = false;
        this.currentBlob = null;
        this.currentPreviewUrl = null;
        this.isProcessing = false;
        this.scanHistory = [];
        this.qualityCheckInterval = null;

        this.currentMarks = [
            { question_no: "Q1", section: "A", course_outcome: "CO3", max_mark: 1.0, mark: 0.0 },
            { question_no: "Q2", section: "A", course_outcome: "CO3", max_mark: 1.0, mark: 0.0 },
            { question_no: "Q3", section: "A", course_outcome: "CO3", max_mark: 1.0, mark: 0.0 },
            { question_no: "Q4", section: "A", course_outcome: "CO4", max_mark: 1.0, mark: 0.0 },
            { question_no: "Q5", section: "A", course_outcome: "CO4", max_mark: 1.0, mark: 1.0 },
            { question_no: "Q6", section: "A", course_outcome: "CO4", max_mark: 1.0, mark: 0.0 },
            { question_no: "Q7a", section: "B", course_outcome: "CO3", max_mark: 5.0, mark: 3.0 },
            { question_no: "Q8a", section: "B", course_outcome: "CO3", max_mark: 5.0, mark: 3.0 },
            { question_no: "Q8b", section: "B", course_outcome: "CO4", max_mark: 5.0, mark: 3.0 },
            { question_no: "Q10a", section: "C", course_outcome: "CO3", max_mark: 8.0, mark: 4.0 },
            { question_no: "Q11a", section: "C", course_outcome: "CO4", max_mark: 8.0, mark: 5.0 },
            { question_no: "Q12a", section: "C", course_outcome: "CO4", max_mark: 8.0, mark: 4.0 }
        ];

        this.init();
    }

    extractSessionId() {
        const urlParams = new URLSearchParams(window.location.search);
        return urlParams.get("session") || "faculty-101";
    }

    async init() {
        this.sessionDisplay.textContent = this.sessionId;
        this.bindEvents();
        this.renderMobileMarksTable();
        await this.startCamera();
        this.connectWebSocket();
        this.startQualityMonitor();
    }

    bindEvents() {
        // Mode Tabs
        this.tabScannerBtn.addEventListener("click", () => this.switchView("scanner"));
        this.tabMarksBtn.addEventListener("click", () => this.switchView("marks"));
        this.mobileBackScanBtn.addEventListener("click", () => this.switchView("scanner"));

        // Capture & Upload triggers
        this.shutterBtn.addEventListener("click", () => {
            if (this.cameraAvailable) {
                this.captureSnapshot();
            } else {
                this.cameraInput.click();
            }
        });
        this.cardCameraBtn.addEventListener("click", () => this.cameraInput.click());
        this.cardUploadBtn.addEventListener("click", () => this.fileInput.click());
        this.pickImageBtn.addEventListener("click", () => this.fileInput.click());

        this.cameraInput.addEventListener("change", (e) => this.handleFileSelected(e, "Captured Photo Preview"));
        this.fileInput.addEventListener("change", (e) => this.handleFileSelected(e, "Uploaded Image Preview"));

        // Preview controls
        this.retakeBtn.addEventListener("click", () => this.resetToScanner());
        this.scanNextBtn.addEventListener("click", () => this.resetToScanner());
        this.uploadBtn.addEventListener("click", () => this.uploadSnapshot());
        this.openMarksAfterUploadBtn.addEventListener("click", () => {
            this.previewContainer.classList.add("hidden");
            this.switchView("marks");
        });

        // Marks Entry approval
        this.mobileApproveBtn.addEventListener("click", () => this.approveFromMobile());

        // Camera & History
        this.switchCameraBtn.addEventListener("click", () => this.switchCamera());
        this.historyToggleBtn.addEventListener("click", () => this.toggleHistoryDrawer(true));
        this.closeDrawerBtn.addEventListener("click", () => this.toggleHistoryDrawer(false));
    }

    switchView(viewName) {
        if (viewName === "marks") {
            this.previewContainer.classList.add("hidden");
            this.scannerView.classList.add("hidden");
            this.controlsFooter.classList.add("hidden");
            this.marksEntryView.classList.remove("hidden");
            this.tabScannerBtn.classList.remove("active");
            this.tabMarksBtn.classList.add("active");
        } else {
            this.marksEntryView.classList.add("hidden");
            this.scannerView.classList.remove("hidden");
            this.controlsFooter.classList.remove("hidden");
            this.tabMarksBtn.classList.remove("active");
            this.tabScannerBtn.classList.add("active");
        }
    }

    // ==========================================
    // 1. FILE / PHOTO PREVIEW HANDLER
    // ==========================================

    handleFileSelected(event, label) {
        const file = event.target.files[0];
        if (!file) return;

        this.currentBlob = file;
        const reader = new FileReader();
        reader.onload = (e) => {
            this.showImagePreview(e.target.result, label);
        };
        reader.onerror = () => {
            const objUrl = URL.createObjectURL(file);
            this.showImagePreview(objUrl, label);
        };
        reader.readAsDataURL(file);
    }

    showImagePreview(srcUrl, titleText) {
        this.currentPreviewUrl = srcUrl;
        this.capturedPreview.src = srcUrl;
        this.previewTitle.textContent = titleText || "Answer Sheet Preview";
        this.previewStatusBadge.textContent = "Ready to Send";
        this.previewStatusBadge.className = "preview-badge pending";

        this.postUploadSummary.classList.add("hidden");
        this.postUploadActions.classList.add("hidden");
        this.preUploadActions.classList.remove("hidden");
        this.previewContainer.classList.remove("hidden");
        this.liveControls.classList.add("hidden");
    }

    // ==========================================
    // 2. CAMERA STREAM LIFECYCLE
    // ==========================================

    async startCamera() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            this.handleCameraUnavailable();
            return;
        }

        if (this.currentStream) {
            this.currentStream.getTracks().forEach(track => track.stop());
        }

        try {
            this.currentStream = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: { ideal: this.facingMode },
                    width: { ideal: 1920 },
                    height: { ideal: 1080 }
                },
                audio: false
            });
            this.videoEl.srcObject = this.currentStream;
            await this.videoEl.play();
            this.cameraAvailable = true;
            this.videoEl.classList.remove("hidden");
            this.viewfinderEl.classList.remove("hidden");
            this.qualityHudEl.classList.remove("hidden");
            this.httpFallbackCard.classList.add("hidden");
            this.showToast("Live camera active.", 2000);
        } catch (err) {
            console.warn("Camera access failed:", err);
            this.handleCameraUnavailable();
        }
    }

    handleCameraUnavailable() {
        this.cameraAvailable = false;
        this.videoEl.classList.add("hidden");
        this.viewfinderEl.classList.add("hidden");
        this.qualityHudEl.classList.add("hidden");
        this.httpFallbackCard.classList.remove("hidden");
    }

    async switchCamera() {
        this.facingMode = this.facingMode === "environment" ? "user" : "environment";
        await this.startCamera();
    }

    // ==========================================
    // 3. QUALITY MONITOR (When Live Video Active)
    // ==========================================

    startQualityMonitor() {
        const ctx = this.qualityCanvas.getContext("2d", { willReadFrequently: true });
        const checkWidth = 240;
        const checkHeight = 180;
        this.qualityCanvas.width = checkWidth;
        this.qualityCanvas.height = checkHeight;

        this.qualityCheckInterval = setInterval(() => {
            if (this.cameraAvailable && this.videoEl.readyState >= 2 && !this.isProcessing) {
                ctx.drawImage(this.videoEl, 0, 0, checkWidth, checkHeight);
                const frameData = ctx.getImageData(0, 0, checkWidth, checkHeight);
                this.evaluateLighting(frameData);
                this.evaluateBlurLaplacian(frameData);
            }
        }, 800);
    }

    evaluateLighting(frameData) {
        const data = frameData.data;
        let totalLuminance = 0;
        const totalPixels = data.length / 4;
        for (let i = 0; i < data.length; i += 4) {
            totalLuminance += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        }
        const avg = totalLuminance / totalPixels;
        if (avg < 45) {
            this.lightingVal.textContent = "Too Dark";
            this.lightingIndicator.className = "hud-item bad";
        } else if (avg > 220) {
            this.lightingVal.textContent = "Glare";
            this.lightingIndicator.className = "hud-item warn";
        } else {
            this.lightingVal.textContent = "Optimal";
            this.lightingIndicator.className = "hud-item good";
        }
    }

    evaluateBlurLaplacian(frameData) {
        const { width, height, data } = frameData;
        const gray = new Float32Array(width * height);
        for (let i = 0, j = 0; i < data.length; i += 4, j++) {
            gray[j] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        }
        let sum = 0, sqSum = 0, count = 0;
        for (let y = 1; y < height - 1; y++) {
            for (let x = 1; x < width - 1; x++) {
                const idx = y * width + x;
                const lap = gray[idx - width] + gray[idx + width] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
                sum += lap;
                sqSum += lap * lap;
                count++;
            }
        }
        const mean = sum / count;
        const variance = (sqSum / count) - (mean * mean);
        if (variance > 100) {
            this.focusVal.textContent = "Sharp";
            this.focusIndicator.className = "hud-item good";
        } else if (variance > 50) {
            this.focusVal.textContent = "Moderate";
            this.focusIndicator.className = "hud-item warn";
        } else {
            this.focusVal.textContent = "Blurry";
            this.focusIndicator.className = "hud-item bad";
        }
    }

    // ==========================================
    // 4. CAPTURE & RESET
    // ==========================================

    captureSnapshot() {
        if (this.isProcessing) return;
        if (navigator.vibrate) navigator.vibrate(40);

        const canvas = document.createElement("canvas");
        canvas.width = this.videoEl.videoWidth || 1920;
        canvas.height = this.videoEl.videoHeight || 1080;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(this.videoEl, 0, 0, canvas.width, canvas.height);

        canvas.toBlob((blob) => {
            if (!blob) return;
            this.currentBlob = blob;
            this.showImagePreview(canvas.toDataURL("image/jpeg", 0.92), "Scanned Sheet Preview");
        }, "image/jpeg", 0.92);
    }

    resetToScanner() {
        this.currentBlob = null;
        this.cameraInput.value = "";
        this.fileInput.value = "";
        this.previewContainer.classList.add("hidden");
        this.liveControls.classList.remove("hidden");
    }

    // ==========================================
    // 5. UPLOAD TO CENTRAL SERVER
    // ==========================================

    async uploadSnapshot() {
        if (!this.currentBlob || this.isProcessing) return;

        this.isProcessing = true;
        this.uploadProgressWrapper.classList.remove("hidden");
        this.uploadProgressBar.style.width = "35%";
        this.uploadProgressText.textContent = "Uploading & recognizing sheet...";

        const uploadAttempt = async () => {
            const formData = new FormData();
            const filename = `scan_${Date.now()}.jpg`;
            formData.append("file", this.currentBlob, filename);
            formData.append("session_id", this.sessionId);

            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 45000);
            try {
                const uploadUrl = window.SmartScanConfig ? window.SmartScanConfig.apiUrl("/api/v1/scan/upload") : "/api/v1/scan/upload";
                const resp = await fetch(uploadUrl, {
                    method: "POST",
                    body: formData,
                    signal: ctrl.signal
                });
                const payload = await resp.json().catch(() => ({}));
                if (!resp.ok) {
                    const err = new Error(payload.message || `Server error (${resp.status})`);
                    err.retryable = resp.status >= 500;
                    throw err;
                }
                return payload;
            } finally {
                clearTimeout(timer);
            }
        };

        try {
            this.uploadProgressBar.style.width = "65%";
            let result;
            try {
                result = await uploadAttempt();
            } catch (firstErr) {
                if (firstErr.name === "AbortError" || firstErr.retryable !== false) {
                    this.uploadProgressText.textContent = "Server busy — retrying cleanly...";
                    await new Promise(r => setTimeout(r, 900));
                    result = await uploadAttempt();
                } else {
                    throw firstErr;
                }
            }

            this.uploadProgressBar.style.width = "100%";
            this.showToast("✓ Booklet uploaded & recognized!", 3000);

            // Populate Mobile Marks Entry View with recognized data
            if (result.student_reg_no) this.mobileRegInput.value = result.student_reg_no;
            if (result.subject_code) this.mobileSubjectInput.value = result.subject_code;
            if (Array.isArray(result.marks)) {
                this.currentMarks = result.marks;
                this.renderMobileMarksTable();
            }

            // Keep local DataURL preview visible cleanly (fallback to server URL only if needed)
            const remoteImgUrl = (window.SmartScanConfig && result.image_url) ? window.SmartScanConfig.apiUrl(result.image_url) : result.image_url;
            if (!this.currentPreviewUrl && remoteImgUrl) {
                this.capturedPreview.src = remoteImgUrl;
            }
            this.previewTitle.textContent = "Uploaded Sheet Preview";
            this.previewStatusBadge.textContent = "✓ Sent & Recognized";
            this.previewStatusBadge.className = "preview-badge uploaded";
            this.summaryReg.textContent = `Reg No: ${result.student_reg_no || "2426J1546"}`;
            this.summaryTotal.textContent = `Total: ${result.total_marks ?? 23} / 50 • Synced`;

            this.preUploadActions.classList.add("hidden");
            this.postUploadSummary.classList.remove("hidden");
            this.postUploadActions.classList.remove("hidden");

            this.addScanHistoryEntry({
                scanId: result.scan_id,
                timestamp: new Date().toLocaleTimeString(),
                previewUrl: this.currentPreviewUrl || remoteImgUrl,
                status: `Recognized (${result.student_reg_no || "2426J1546"})`
            });

            this.uploadProgressWrapper.classList.add("hidden");
            this.uploadProgressBar.style.width = "0%";
            this.isProcessing = false;

        } catch (err) {
            console.error("Upload error:", err);
            this.showToast("Upload failed: " + err.message, 4500);
            this.uploadProgressWrapper.classList.add("hidden");
            this.isProcessing = false;
        }
    }

    // ==========================================
    // 6. MOBILE MARKS ENTRY TABLE & APPROVAL
    // ==========================================

    renderMobileMarksTable() {
        this.mobileMarksTbody.innerHTML = "";
        this.currentMarks.forEach((item, idx) => {
            const tr = document.createElement("tr");
            tr.innerHTML = `
                <td><strong>${item.question_no}</strong></td>
                <td>${item.section}</td>
                <td>${item.course_outcome || "-"}</td>
                <td>
                    <input type="number" step="0.5" min="0" max="${item.max_mark}"
                           class="mobile-mark-input" value="${item.mark ?? 0}" data-idx="${idx}">
                </td>
                <td>/${item.max_mark}</td>
            `;
            const inp = tr.querySelector("input");
            inp.addEventListener("input", (e) => {
                const v = parseFloat(e.target.value);
                this.currentMarks[idx].mark = isNaN(v) ? 0 : v;
                this.updateMobileTotal();
            });
            this.mobileMarksTbody.appendChild(tr);
        });
        this.updateMobileTotal();
    }

    updateMobileTotal() {
        const sum = this.currentMarks.reduce((acc, m) => acc + (parseFloat(m.mark) || 0), 0);
        this.marksTotalPill.textContent = `Total: ${sum} / 50`;
    }

    async approveFromMobile() {
        const regNo = this.mobileRegInput.value.trim();
        const subjectCode = this.mobileSubjectInput.value.trim();
        try {
            const approveUrl = window.SmartScanConfig ? window.SmartScanConfig.apiUrl("/api/v1/portal/approve") : "/api/v1/portal/approve";
            const res = await fetch(approveUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    session_id: this.sessionId,
                    student_reg_no: regNo,
                    subject_code: subjectCode,
                    marks: this.currentMarks
                })
            });
            if (!res.ok) throw new Error("Approval failed");
            this.mobileEntryStatus.textContent = `✓ Marks entered into Portal A for ${regNo}!`;
            this.mobileEntryStatus.classList.remove("hidden");
        } catch (err) {
            this.showToast("Failed to enter marks: " + err.message, 3500);
        }
    }

    addScanHistoryEntry(entry) {
        this.scanHistory.unshift(entry);
        this.scanCountBadge.textContent = this.scanHistory.length;
        const emptyState = this.historyList.querySelector(".empty-state");
        if (emptyState) emptyState.remove();

        const itemEl = document.createElement("div");
        itemEl.className = "history-item";
        itemEl.innerHTML = `
            <img class="history-thumb" src="${entry.previewUrl}" alt="Thumbnail">
            <div class="history-meta">
                <strong>Scan #${this.scanHistory.length} (${entry.scanId.substring(0, 8)})</strong>
                <span>${entry.timestamp} • ${entry.status}</span>
            </div>
        `;
        this.historyList.prepend(itemEl);
    }

    toggleHistoryDrawer(show) {
        if (show) this.historyDrawer.classList.remove("hidden");
        else this.historyDrawer.classList.add("hidden");
    }

    // ==========================================
    // 7. WEBSOCKET SYNC
    // ==========================================

    connectWebSocket() {
        const wsUrl = window.SmartScanConfig
            ? window.SmartScanConfig.wsUrl(`/ws/mobile/${encodeURIComponent(this.sessionId)}`)
            : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws/mobile/${encodeURIComponent(this.sessionId)}`;

        this.connectionText.textContent = "Connecting...";
        this.ws = new WebSocket(wsUrl);

        this.ws.onopen = () => {
            this.isWsConnected = true;
            this.connectionBadge.className = "badge connected";
            this.connectionText.textContent = "Paired";
        };

        this.ws.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                if (data.type === "ENTRY_COMPLETED") {
                    this.mobileEntryStatus.textContent = `✓ ${data.message}`;
                    this.mobileEntryStatus.classList.remove("hidden");
                }
            } catch (e) {}
        };

        this.ws.onclose = () => {
            this.isWsConnected = false;
            this.connectionBadge.className = "badge disconnected";
            this.connectionText.textContent = "Disconnected";
            setTimeout(() => this.connectWebSocket(), 4000);
        };
    }

    showToast(message, duration = 3000) {
        this.toastEl.textContent = message;
        this.toastEl.classList.remove("hidden");
        setTimeout(() => { this.toastEl.classList.add("hidden"); }, duration);
    }
}

document.addEventListener("DOMContentLoaded", () => {
    window.smartScanMobile = new SmartScanMobileController();
});
