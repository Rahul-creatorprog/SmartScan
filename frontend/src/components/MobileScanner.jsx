import React, { useEffect, useMemo, useRef, useState } from 'react';
import { apiUrl, getOrCreateSessionId, wsUrl } from '../utils/backendConfig';

export default function MobileScanner() {
  const sessionId = useMemo(() => getOrCreateSessionId('faculty-'), []);

  const [activeTab, setActiveTab] = useState('scanner'); // scanner | marks
  const [wsState, setWsState] = useState('connecting'); // connecting | connected | disconnected
  const [cameraAvailable, setCameraAvailable] = useState(true);
  const [facingMode, setFacingMode] = useState('environment');

  const [lightDiag, setLightDiag] = useState({ label: 'Checking...', cls: 'normal' });
  const [blurDiag, setBlurDiag] = useState({ label: 'Checking...', cls: 'normal' });

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewTitle, setPreviewTitle] = useState('Answer Sheet Preview');
  const [previewBadge, setPreviewBadge] = useState({ text: 'Ready to Send', cls: 'pending' });
  const [previewSrc, setPreviewSrc] = useState('');
  const [uploadedDone, setUploadedDone] = useState(false);
  const [summaryReg, setSummaryReg] = useState('Reg No: 2426J1546');
  const [summaryTotal, setSummaryTotal] = useState('Total: 23 / 50 • Sent to Desktop');

  const [isProcessing, setIsProcessing] = useState(false);
  const [progressWidth, setProgressWidth] = useState(0);
  const [progressText, setProgressText] = useState('Uploading & recognizing...');

  const [mobileRegNo, setMobileRegNo] = useState('2426J1546');
  const [mobileSubjectCode, setMobileSubjectCode] = useState('53B');
  const [currentMarks, setCurrentMarks] = useState([]);
  const [mobileEntryStatus, setMobileEntryStatus] = useState('');

  const [historyOpen, setHistoryOpen] = useState(false);
  const [scanHistory, setScanHistory] = useState([]);
  const [toastMsg, setToastMsg] = useState('');

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const qualityCanvasRef = useRef(null);
  const cameraInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const currentBlobRef = useRef(null);
  const isProcessingRef = useRef(false);

  useEffect(() => {
    isProcessingRef.current = isProcessing;
  }, [isProcessing]);

  const showToast = (msg, duration = 3200) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? '' : cur));
    }, duration);
  };

  useEffect(() => {
    let active = true;
    const startCamera = async () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (active) setCameraAvailable(false);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        setCameraAvailable(true);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      } catch (e) {
        if (active) setCameraAvailable(false);
      }
    };
    startCamera();
    return () => {
      active = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [facingMode]);

  useEffect(() => {
    const id = setInterval(() => {
      if (!cameraAvailable || !videoRef.current || videoRef.current.readyState < 2 || isProcessingRef.current) {
        return;
      }
      const canvas = qualityCanvasRef.current;
      if (!canvas) return;
      const w = 240;
      const h = 180;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(videoRef.current, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;

      let totalLum = 0;
      const nPix = data.length / 4;
      const gray = new Float32Array(w * h);
      for (let i = 0, j = 0; i < data.length; i += 4, j++) {
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        gray[j] = lum;
        totalLum += lum;
      }
      const avg = totalLum / nPix;
      if (avg < 45) setLightDiag({ label: 'Too Dark', cls: 'bad' });
      else if (avg > 220) setLightDiag({ label: 'Glare', cls: 'warn' });
      else setLightDiag({ label: 'Optimal', cls: 'good' });

      let sum = 0;
      let sqSum = 0;
      let count = 0;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          const lap = gray[idx - w] + gray[idx + w] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
          sum += lap;
          sqSum += lap * lap;
          count++;
        }
      }
      const mean = sum / count;
      const variance = sqSum / count - mean * mean;
      if (variance > 100) setBlurDiag({ label: 'Sharp', cls: 'good' });
      else if (variance > 50) setBlurDiag({ label: 'Moderate', cls: 'warn' });
      else setBlurDiag({ label: 'Blurry', cls: 'bad' });
    }, 800);
    return () => clearInterval(id);
  }, [cameraAvailable]);

  useEffect(() => {
    let disposed = false;
    let timerId = null;
    let socket = null;

    const connect = () => {
      if (disposed) return;
      setWsState('connecting');
      socket = new WebSocket(wsUrl(`/ws/mobile/${encodeURIComponent(sessionId)}`));

      socket.onopen = () => {
        if (!disposed) setWsState('connected');
      };
      socket.onmessage = (evt) => {
        try {
          const data = JSON.parse(evt.data);
          if (data.type === 'ENTRY_COMPLETED') {
            setMobileEntryStatus(`✓ ${data.message}`);
          }
        } catch (e) {}
      };
      socket.onclose = () => {
        if (!disposed) {
          setWsState('disconnected');
          timerId = setTimeout(connect, 4000);
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      if (timerId) clearTimeout(timerId);
      if (socket) socket.close();
    };
  }, [sessionId]);

  const handleFileSelected = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    currentBlobRef.current = file;
    const reader = new FileReader();
    reader.onload = (evt) => {
      setPreviewSrc(evt.target.result);
      setPreviewTitle('Selected Photo Preview');
      setPreviewBadge({ text: 'Ready to Send', cls: 'pending' });
      setUploadedDone(false);
      setPreviewOpen(true);
    };
    reader.readAsDataURL(file);
  };

  const captureSnapshot = () => {
    if (isProcessing || !videoRef.current) return;
    if (navigator.vibrate) navigator.vibrate(40);
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 1920;
    canvas.height = videoRef.current.videoHeight || 1080;
    canvas.getContext('2d').drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        currentBlobRef.current = blob;
        setPreviewSrc(canvas.toDataURL('image/jpeg', 0.92));
        setPreviewTitle('Scanned Sheet Preview');
        setPreviewBadge({ text: 'Ready to Send', cls: 'pending' });
        setUploadedDone(false);
        setPreviewOpen(true);
      },
      'image/jpeg',
      0.92
    );
  };

  const resetToScanner = () => {
    currentBlobRef.current = null;
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (fileInputRef.current) fileInputRef.current.value = '';
    setPreviewOpen(false);
  };

  const uploadSnapshot = async () => {
    if (!currentBlobRef.current || isProcessing) return;
    setIsProcessing(true);
    setProgressWidth(35);
    setProgressText('Uploading & recognizing sheet...');

    const uploadAttempt = async () => {
      const fd = new FormData();
      fd.append('file', currentBlobRef.current, `scan_${Date.now()}.jpg`);
      fd.append('session_id', sessionId);

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 45000);
      try {
        const resp = await fetch(apiUrl('/api/v1/scan/upload'), {
          method: 'POST',
          body: fd,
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
      setProgressWidth(65);
      let result;
      try {
        result = await uploadAttempt();
      } catch (firstErr) {
        if (firstErr.name === 'AbortError' || firstErr.retryable !== false) {
          setProgressText('Server busy — retrying cleanly...');
          await new Promise((r) => setTimeout(r, 900));
          result = await uploadAttempt();
        } else {
          throw firstErr;
        }
      }

      setProgressWidth(100);
      showToast('✓ Booklet uploaded & recognized!', 3000);

      if (result.student_reg_no) setMobileRegNo(result.student_reg_no);
      if (result.subject_code) setMobileSubjectCode(result.subject_code);
      if (Array.isArray(result.marks)) setCurrentMarks(result.marks);

      const remoteImgUrl = result.image_url ? apiUrl(result.image_url) : '';
      if (!previewSrc && remoteImgUrl) setPreviewSrc(remoteImgUrl);
      setPreviewTitle('Uploaded Sheet Preview');
      setPreviewBadge({ text: '✓ Sent & Recognized', cls: 'uploaded' });
      setSummaryReg(`Reg No: ${result.student_reg_no || '2426J1546'}`);
      setSummaryTotal(`Total: ${result.total_marks ?? 23} / 50 • Synced`);
      setUploadedDone(true);

      setScanHistory((prev) => [
        {
          scanId: result.scan_id || 'scan',
          timestamp: new Date().toLocaleTimeString(),
          previewUrl: previewSrc || remoteImgUrl,
          status: `Recognized (${result.student_reg_no || '2426J1546'})`
        },
        ...prev
      ]);
      setProgressWidth(0);
      setIsProcessing(false);
    } catch (err) {
      showToast(`Upload failed: ${err.message}`, 4500);
      setIsProcessing(false);
      setProgressWidth(0);
    }
  };

  const approveFromMobile = async () => {
    try {
      const res = await fetch(apiUrl('/api/v1/portal/approve'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sessionId,
          student_reg_no: mobileRegNo.trim(),
          subject_code: mobileSubjectCode.trim(),
          marks: currentMarks
        })
      });
      if (!res.ok) throw new Error('Approval failed');
      setMobileEntryStatus(`✓ Marks entered for ${mobileRegNo.trim()}!`);
    } catch (err) {
      showToast(`Failed to enter marks: ${err.message}`, 3500);
    }
  };

  const mobileTotal = currentMarks.reduce((acc, m) => acc + (parseFloat(m.mark) || 0), 0);
  const connText =
    wsState === 'connected' ? 'Paired' : wsState === 'connecting' ? 'Connecting...' : 'Disconnected';

  return (
    <div className="scanner-container">
      <input
        ref={cameraInputRef}
        type="file"
        id="camera-input"
        accept="image/*"
        capture="environment"
        className="hidden-input"
        onChange={handleFileSelected}
      />
      <input
        ref={fileInputRef}
        type="file"
        id="file-input"
        accept="image/*"
        className="hidden-input"
        onChange={handleFileSelected}
      />

      <header className="app-header">
        <div className="brand">
          <span className="logo-icon">📸</span>
          <span className="brand-title">SmartScan</span>
        </div>
        <div
          id="connection-badge"
          className={`badge ${wsState === 'connected' ? 'connected' : 'disconnected'}`}
        >
          <span className="status-dot" />
          <span id="connection-status-text">{connText}</span>
        </div>
      </header>

      <div className="session-bar">
        <div className="session-info">
          <span>Session:</span>
          <strong id="session-display">{sessionId}</strong>
        </div>
        <div className="mode-tabs">
          <button
            id="tab-scanner-btn"
            className={`tab-btn ${activeTab === 'scanner' ? 'active' : ''}`}
            type="button"
            onClick={() => setActiveTab('scanner')}
          >
            📷 Scanner
          </button>
          <button
            id="tab-marks-btn"
            className={`tab-btn ${activeTab === 'marks' ? 'active' : ''}`}
            type="button"
            onClick={() => setActiveTab('marks')}
          >
            📝 Marks Entry
          </button>
        </div>
        <button
          id="switch-camera-btn"
          className="icon-btn"
          type="button"
          title="Switch Camera"
          aria-label="Switch Camera"
          onClick={() => setFacingMode((f) => (f === 'environment' ? 'user' : 'environment'))}
        >
          🔄
        </button>
      </div>

      <main id="scanner-view" className={`viewport-wrapper ${activeTab === 'scanner' ? '' : 'hidden'}`}>
        <video ref={videoRef} id="camera-stream" autoPlay playsInline muted />
        <canvas ref={qualityCanvasRef} id="quality-canvas" className="hidden-canvas" />

        <div className={`viewfinder-box ${cameraAvailable ? '' : 'hidden'}`} id="viewfinder">
          <div className="corner corner-tl" />
          <div className="corner corner-tr" />
          <div className="corner corner-bl" />
          <div className="corner corner-br" />
          <div className="guide-text">Align Booklet Front Page Within Frame</div>
        </div>

        <div id="http-fallback-card" className={`fallback-card ${cameraAvailable ? 'hidden' : ''}`}>
          <div className="fallback-icon">📄</div>
          <h3>Scan or Upload Answer Sheet</h3>
          <p>
            Live camera preview requires HTTPS on Wi-Fi. Use your phone camera or choose a photo
            below—preview will open immediately.
          </p>
          <div className="fallback-buttons">
            <button
              id="card-camera-btn"
              className="btn btn-primary"
              type="button"
              onClick={() => cameraInputRef.current?.click()}
            >
              📷 Open Camera
            </button>
            <button
              id="card-upload-btn"
              className="btn btn-secondary"
              type="button"
              onClick={() => fileInputRef.current?.click()}
            >
              📁 Upload Image
            </button>
          </div>
        </div>

        <div id="quality-hud" className={`quality-hud ${cameraAvailable ? '' : 'hidden'}`}>
          <div id="lighting-indicator" className={`hud-item ${lightDiag.cls}`}>
            <span className="hud-label">Light:</span>
            <span id="lighting-val">{lightDiag.label}</span>
          </div>
          <div id="focus-indicator" className={`hud-item ${blurDiag.cls}`}>
            <span className="hud-label">Clarity:</span>
            <span id="focus-val">{blurDiag.label}</span>
          </div>
        </div>

        <div id="toast-message" className={`toast ${toastMsg ? '' : 'hidden'}`}>
          {toastMsg}
        </div>
      </main>

      <section id="marks-entry-view" className={`marks-view ${activeTab === 'marks' ? '' : 'hidden'}`}>
        <div className="marks-card">
          <div className="marks-card-header">
            <div>
              <h3>Marks Entry Sheet</h3>
              <small id="marks-portal-subtitle">SmartScan Live Sync Ready</small>
            </div>
            <span id="marks-total-pill" className="total-pill">
              Total: {mobileTotal} / 50
            </span>
          </div>

          <div className="meta-row">
            <div className="meta-col">
              <label htmlFor="mobile-reg-no">Register Number</label>
              <input
                type="text"
                id="mobile-reg-no"
                value={mobileRegNo}
                onChange={(e) => setMobileRegNo(e.target.value)}
                placeholder="e.g. 2426J1546"
              />
            </div>
            <div className="meta-col">
              <label htmlFor="mobile-subject-code">Subject Code</label>
              <input
                type="text"
                id="mobile-subject-code"
                value={mobileSubjectCode}
                onChange={(e) => setMobileSubjectCode(e.target.value)}
                placeholder="e.g. 53B"
              />
            </div>
          </div>

          <div className="mobile-marks-table-wrap">
            <table className="mobile-marks-table">
              <thead>
                <tr>
                  <th>Q.No</th>
                  <th>Sec</th>
                  <th>CO</th>
                  <th>Mark</th>
                  <th>Max</th>
                </tr>
              </thead>
              <tbody id="mobile-marks-tbody">
                {currentMarks.map((item, idx) => (
                  <tr key={`${item.question_no}-${idx}`}>
                    <td>
                      <strong>{item.question_no}</strong>
                    </td>
                    <td>{item.section}</td>
                    <td>{item.course_outcome || '-'}</td>
                    <td>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        max={item.max_mark}
                        className="mobile-mark-input"
                        value={item.mark ?? 0}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          setCurrentMarks((prev) =>
                            prev.map((m, i) => (i === idx ? { ...m, mark: isNaN(v) ? 0 : v } : m))
                          );
                        }}
                      />
                    </td>
                    <td>/{item.max_mark}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="marks-actions">
            <button
              id="mobile-back-scan-btn"
              className="btn btn-secondary"
              type="button"
              onClick={() => setActiveTab('scanner')}
            >
              📷 Back to Scan
            </button>
            <button
              id="mobile-approve-btn"
              className="btn btn-success"
              type="button"
              onClick={approveFromMobile}
            >
              ✓ Approve &amp; Enter
            </button>
          </div>
          <div id="mobile-entry-status" className={`entry-status ${mobileEntryStatus ? '' : 'hidden'}`}>
            {mobileEntryStatus}
          </div>
        </div>
      </section>

      <div id="preview-container" className={`preview-overlay ${previewOpen ? '' : 'hidden'}`}>
        <div className="preview-header">
          <span id="preview-title">{previewTitle}</span>
          <span id="preview-status-badge" className={`preview-badge ${previewBadge.cls}`}>
            {previewBadge.text}
          </span>
        </div>
        <div className="preview-img-stage">
          <img id="captured-preview" src={previewSrc} alt="Booklet Snapshot Preview" />
        </div>

        <div id="post-upload-summary" className={`post-upload-summary ${uploadedDone ? '' : 'hidden'}`}>
          <div>
            <strong id="summary-reg">{summaryReg}</strong>
            <span id="summary-total">{summaryTotal}</span>
          </div>
        </div>

        <div id="pre-upload-actions" className={`preview-actions ${uploadedDone ? 'hidden' : ''}`}>
          <button id="retake-btn" className="btn btn-secondary" type="button" onClick={resetToScanner}>
            ✕ Retake / Change
          </button>
          <button id="upload-btn" className="btn btn-primary" type="button" onClick={uploadSnapshot}>
            ✓ Confirm &amp; Send
          </button>
        </div>

        <div id="post-upload-actions" className={`preview-actions ${uploadedDone ? '' : 'hidden'}`}>
          <button
            id="scan-next-btn"
            className="btn btn-secondary"
            type="button"
            onClick={resetToScanner}
          >
            📷 Scan / Upload Next
          </button>
          <button
            id="open-marks-after-upload-btn"
            className="btn btn-success"
            type="button"
            onClick={() => {
              resetToScanner();
              setActiveTab('marks');
            }}
          >
            📝 Open Marks Entry
          </button>
        </div>
      </div>

      <footer
        id="controls-footer"
        className={`controls-footer ${activeTab === 'scanner' ? '' : 'hidden'}`}
      >
        <div id="live-controls" className={`live-actions ${previewOpen ? 'hidden' : ''}`}>
          <button
            id="history-toggle-btn"
            className="btn-round-mini"
            type="button"
            title="Scan History"
            onClick={() => setHistoryOpen(true)}
          >
            📋
          </button>
          <button
            id="shutter-btn"
            className="shutter-button"
            type="button"
            aria-label="Take Photo"
            onClick={() => {
              if (cameraAvailable) captureSnapshot();
              else cameraInputRef.current?.click();
            }}
          >
            <div className="shutter-inner" />
          </button>
          <button
            id="pick-image-btn"
            className="btn-round-mini btn-upload"
            type="button"
            title="Upload Image"
            onClick={() => fileInputRef.current?.click()}
          >
            📁
          </button>
          <div id="scan-count-badge" className="count-badge" title="Scans completed">
            {scanHistory.length}
          </div>
        </div>

        <div
          id="upload-progress-wrapper"
          className={`progress-wrapper ${isProcessing ? '' : 'hidden'}`}
        >
          <div className="progress-bar-container">
            <div
              id="upload-progress-bar"
              className="progress-fill"
              style={{ width: `${progressWidth}%` }}
            />
          </div>
          <span id="upload-progress-text">{progressText}</span>
        </div>
      </footer>

      <aside id="history-drawer" className={`drawer ${historyOpen ? '' : 'hidden'}`}>
        <div className="drawer-header">
          <h3>Session Scan History</h3>
          <button
            id="close-drawer-btn"
            className="close-btn"
            type="button"
            onClick={() => setHistoryOpen(false)}
          >
            ✕
          </button>
        </div>
        <div id="history-list" className="history-list-content">
          {scanHistory.length === 0 ? (
            <p className="empty-state">No answer booklets scanned yet.</p>
          ) : (
            scanHistory.map((entry, idx) => (
              <div key={`${entry.scanId}-${idx}`} className="history-item">
                <img className="history-thumb" src={entry.previewUrl} alt="Thumbnail" />
                <div className="history-meta">
                  <strong>
                    Scan #{scanHistory.length - idx} ({String(entry.scanId).substring(0, 8)})
                  </strong>
                  <span>
                    {entry.timestamp} • {entry.status}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
