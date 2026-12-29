import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  apiUrl,
  getBackendBase,
  getOrCreateSessionId,
  setBackendBase,
  wsUrl
} from '../utils/backendConfig';

const PAGE_LABELS = {
  LOGIN_PAGE: '🔐 Login Page (Manual Login)',
  SELECTION_PAGE: '📋 Exam / Subject Selection',
  CONFIRMATION_PAGE: '✅ Confirmation Page',
  PORTAL_PAGE: '🌐 Portal Page'
};

export default function DesktopHub() {
  const sessionId = useMemo(() => getOrCreateSessionId('ss_'), []);
  const backendBase = useMemo(() => getBackendBase(), []);
  const isEmbeddedInExtension = window.self !== window.top;

  const [phoneState, setPhoneState] = useState('waiting'); // waiting | paired | offline
  const [backendReady, setBackendReady] = useState(false);
  const [needsBackendSetup, setNeedsBackendSetup] = useState(false);
  const [inlineBackendInput, setInlineBackendInput] = useState(backendBase);
  const [pairingUrl, setPairingUrl] = useState('Loading link...');
  const [qrSrc, setQrSrc] = useState('');
  const [extDownloadUrl, setExtDownloadUrl] = useState(apiUrl('/api/v1/extension/download'));
  const [extOrigin, setExtOrigin] = useState(backendBase || window.location.origin);
  const [stageSubtitle, setStageSubtitle] = useState(
    'Scan the QR code below with your phone camera to connect and capture front sheets.'
  );
  const [copied, setCopied] = useState(false);

  const [portalUrlInput, setPortalUrlInput] = useState('');
  const [browserActive, setBrowserActive] = useState(false);
  const [browserFrameSrc, setBrowserFrameSrc] = useState('');
  const [browserLoadingText, setBrowserLoadingText] = useState('Connecting to Managed Chromium...');
  const [browserOverlayVisible, setBrowserOverlayVisible] = useState(false);
  const [activeBrowserUrl, setActiveBrowserUrl] = useState('');
  const [pageCategory, setPageCategory] = useState('UNKNOWN');
  const [hasVerifiedConfig, setHasVerifiedConfig] = useState(false);

  const [learningOpen, setLearningOpen] = useState(false);
  const [learningAnalysis, setLearningAnalysis] = useState(null);
  const [learningError, setLearningError] = useState('');

  const [sheetPreviewSrc, setSheetPreviewSrc] = useState('');
  const [showQrInstead, setShowQrInstead] = useState(true);
  const [sheetZoomed, setSheetZoomed] = useState(false);
  const [detectedFormat, setDetectedFormat] = useState('KPR Sheet');
  const [headerCropSrc, setHeaderCropSrc] = useState('');
  const [cropBust, setCropBust] = useState('');

  const [reviewOpen, setReviewOpen] = useState(false);
  const [regNo, setRegNo] = useState('');
  const [regConfPct, setRegConfPct] = useState(90);
  const [subjectCode, setSubjectCode] = useState('');
  const [marks, setMarks] = useState([]);
  const [validationMsg, setValidationMsg] = useState({ text: '', kind: '' });
  const [sheetTotals, setSheetTotals] = useState(null);

  const [approving, setApproving] = useState(false);
  const [statusBanner, setStatusBanner] = useState({ text: '', kind: '' });
  const [pwAudit, setPwAudit] = useState({ logs: '', screenshotUrl: '' });
  const [approvedQueue, setApprovedQueue] = useState([]);
  const [extModalOpen, setExtModalOpen] = useState(false);

  const wsRef = useRef(null);
  const fileInputRef = useRef(null);
  const remoteImgRef = useRef(null);
  const viewportRef = useRef(null);
  const browserActiveRef = useRef(false);

  useEffect(() => {
    browserActiveRef.current = browserActive;
  }, [browserActive]);

  const totals = useMemo(() => {
    let a = 0;
    let b = 0;
    let c = 0;
    for (const m of marks) {
      const v = parseFloat(m.mark) || 0;
      if (m.section === 'A') a += v;
      else if (m.section === 'B') b += v;
      else if (m.section === 'C') c += v;
    }
    return { a, b, c, grand: a + b + c };
  }, [marks]);

  const refreshApprovedQueue = async () => {
    try {
      const res = await fetch(apiUrl(`/api/v1/approved-queue?session=${encodeURIComponent(sessionId)}`));
      if (!res.ok) return;
      const data = await res.json();
      setApprovedQueue(data.entries || []);
    } catch (e) {}
  };

  const applyScannedBooklet = (data) => {
    const bust = `?t=${Date.now()}`;
    setCropBust(bust);
    if (!browserActiveRef.current && data.image_url) {
      setShowQrInstead(false);
      setStageSubtitle('Review recognized handwriting crops against the original front sheet.');
    }
    if (data.image_url) {
      setSheetPreviewSrc(apiUrl(data.image_url) + bust);
    }
    if (data.booklet_format) {
      setDetectedFormat(`Format: ${data.booklet_format}`);
    }
    setHeaderCropSrc(data.header_crop_url ? apiUrl(data.header_crop_url) + bust : '');

    setReviewOpen(true);
    setStatusBanner({ text: '', kind: '' });
    setPwAudit({ logs: '', screenshotUrl: '' });

    setRegNo(data.student_reg_no || '');
    setSubjectCode(data.subject_code || '');
    setRegConfPct(Math.round((data.reg_no_confidence || 0.9) * 100));

    const warnings = data.validation_warnings || [];
    if (warnings.length) {
      setValidationMsg({ text: `⚠ ${warnings.join(' ')}`, kind: 'warn' });
    } else {
      setValidationMsg({
        text: `✓ ${data.recognition_notice || 'Booklet recognized cleanly.'}`,
        kind: 'ok'
      });
    }

    setSheetTotals(data.sheet_totals || null);
    setMarks((data.marks || []).map((m) => ({ ...m })));
  };

  useEffect(() => {
    fetch(apiUrl('/api/v1/network-info'))
      .then((r) => {
        const ct = r.headers.get('content-type') || '';
        if (!r.ok || !ct.includes('application/json')) throw new Error('Backend unreachable');
        return r.json();
      })
      .then((info) => {
        const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
        const frontendOrigin = backendBase
          ? window.location.origin
          : isLocal
            ? `http://${info.local_ip}:${info.port}`
            : window.location.origin;
        const mUrl = backendBase
          ? `${frontendOrigin}/mobile/?session=${encodeURIComponent(sessionId)}&backend=${encodeURIComponent(backendBase)}`
          : `${frontendOrigin}/mobile/?session=${encodeURIComponent(sessionId)}`;
        const resolvedExtOrigin = backendBase || frontendOrigin;

        setPairingUrl(mUrl);
        setQrSrc(
          apiUrl(
            `/api/v1/qr-image?session=${encodeURIComponent(sessionId)}&origin=${encodeURIComponent(frontendOrigin)}&mobile_url=${encodeURIComponent(mUrl)}&t=${Date.now()}`
          )
        );
        setExtDownloadUrl(
          apiUrl(`/api/v1/extension/download?origin=${encodeURIComponent(resolvedExtOrigin)}`)
        );
        setExtOrigin(resolvedExtOrigin);
        setNeedsBackendSetup(false);
        setBackendReady(true);
        refreshApprovedQueue();
      })
      .catch(() => {
        if (!backendBase) {
          setNeedsBackendSetup(true);
          setBackendReady(false);
          setPairingUrl('Paste your Render server URL above/below to generate QR & activate scanning');
          setStageSubtitle(
            'Enter your Render Node backend URL once below (e.g. https://smartscan-api.onrender.com) to activate QR & OCR.'
          );
        } else {
          setBackendReady(true);
          setPairingUrl(`${window.location.origin}/mobile/?session=${sessionId}&backend=${encodeURIComponent(backendBase)}`);
        }
      });
  }, [sessionId, backendBase]);

  useEffect(() => {
    if (!backendReady) return;

    let disposed = false;
    let timerId = null;

    const connect = () => {
      if (disposed) return;
      const socket = new WebSocket(wsUrl(`/ws/desktop/${encodeURIComponent(sessionId)}`));
      wsRef.current = socket;

      socket.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          switch (msg.type) {
            case 'MOBILE_PAIRED':
              setPhoneState('paired');
              break;
            case 'MOBILE_DISCONNECTED':
              setPhoneState('offline');
              break;
            case 'SCAN_UPLOADED':
            case 'RECOGNITION_COMPLETE':
              applyScannedBooklet(msg);
              break;
            case 'BROWSER_FRAME':
              if (msg.image_b64) {
                setBrowserFrameSrc(`data:image/jpeg;base64,${msg.image_b64}`);
                setBrowserOverlayVisible(false);
              }
              break;
            case 'PAGE_DETECTED':
              setPageCategory(msg.category || 'PORTAL_PAGE');
              setHasVerifiedConfig(Boolean(msg.has_verified_config));
              setActiveBrowserUrl(msg.url || '');
              break;
            case 'ENTRY_COMPLETED':
              refreshApprovedQueue();
              break;
            default:
              break;
          }
        } catch (e) {}
      };

      socket.onclose = () => {
        if (!disposed) {
          timerId = setTimeout(connect, 2500);
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      if (timerId) clearTimeout(timerId);
      if (wsRef.current) wsRef.current.close();
    };
  }, [sessionId, backendReady]);

  useEffect(() => {
    const onMsg = (evt) => {
      if (evt.data && evt.data.type === 'SMARTSCAN_DOM_RESULT') {
        const d = evt.data;
        if (d.filled > 0) {
          setStatusBanner({
            text: `✓ Entered & Verified (${d.verified}/${d.filled} fields) for ${d.regNo} directly on portal page! Review & Save on portal.`,
            kind: 'success'
          });
        } else {
          setStatusBanner({
            text: `⚠ Could not find matching row/fields for ${d.regNo} on current portal page.`,
            kind: 'error'
          });
        }
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  const sendWs = (obj) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(obj));
    }
  };

  const handleConfigureBackend = () => {
    const next = window.prompt(
      'Enter your Render Backend URL (e.g. https://smartscan-automation.onrender.com)\nLeave blank to use same server host:',
      backendBase
    );
    if (next !== null) {
      setBackendBase(next);
      window.location.reload();
    }
  };

  const handleDesktopUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file, file.name);
    fd.append('session_id', sessionId);
    try {
      const res = await fetch(apiUrl('/api/v1/scan/upload'), { method: 'POST', body: fd });
      if (res.ok) {
        const data = await res.json();
        applyScannedBooklet(data);
      }
    } finally {
      e.target.value = '';
    }
  };

  const enterMarksIntoOpenBrowser = async (confirmSave) => {
    const cleanReg = regNo.trim();
    if (!cleanReg || cleanReg === 'VERIFY_REG_NO') {
      setStatusBanner({ text: '⚠ Enter a valid Register Number first.', kind: 'error' });
      return;
    }
    setStatusBanner({
      text: confirmSave
        ? '💾 Saving verified marks in portal...'
        : '🤖 Filling & read-back verifying in open browser...',
      kind: 'success'
    });
    try {
      const res = await fetch(apiUrl('/api/v1/browser/enter-marks'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sessionId,
          student_reg_no: cleanReg,
          marks,
          confirm_save: confirmSave
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Entry mismatch — verify portal page & Learning Mode.');
      }
      setStatusBanner({
        text: `✓ ${confirmSave ? 'Saved & ' : ''}Read-Back Verified (${data.read_back_verified}/${data.fields_filled} fields) in ${data.detected_layout}!`,
        kind: 'success'
      });
      if (data.screenshot_url) {
        setPwAudit({
          logs: (data.logs || []).join('\n'),
          screenshotUrl: apiUrl(data.screenshot_url)
        });
      }
    } catch (err) {
      setStatusBanner({ text: `⚠ ${err.message}`, kind: 'error' });
    }
  };

  const handleApprove = async () => {
    const cleanReg = regNo.trim();
    const cleanSub = subjectCode.trim();
    if (!cleanReg || cleanReg === 'VERIFY_REG_NO' || cleanReg.includes('?')) {
      setStatusBanner({
        text: '⚠ Verify and enter a valid Register Number before approving.',
        kind: 'error'
      });
      return;
    }
    if (approving) return;
    setApproving(true);
    try {
      const res = await fetch(apiUrl('/api/v1/portal/approve'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sessionId,
          student_reg_no: cleanReg,
          subject_code: cleanSub,
          marks
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to approve marks.');
      await refreshApprovedQueue();

      if (isEmbeddedInExtension) {
        window.parent.postMessage(
          {
            type: 'SMARTSCAN_APPLY_APPROVED',
            entry: {
              student_reg_no: cleanReg,
              subject_code: cleanSub,
              marks,
              timestamp: data.timestamp
            }
          },
          '*'
        );
        setStatusBanner({
          text: `✓ Approved ${cleanReg} (${data.total_marks} marks) — entering into active portal page...`,
          kind: 'success'
        });
        return;
      }

      if (browserActive && pageCategory === 'MARKS_ENTRY_PAGE') {
        await enterMarksIntoOpenBrowser(false);
        return;
      }

      setStatusBanner({
        text: browserActive
          ? `✓ Approved ${cleanReg} (${data.total_marks} marks). Navigate to a Marks-Entry page in the browser, then marks can be entered automatically.`
          : `✓ Approved ${cleanReg} (${data.total_marks} marks) in queue! Open NetKampuss Browser (top bar) when ready to enter into portal, or download CSV.`,
        kind: 'success'
      });
    } catch (err) {
      setStatusBanner({ text: `⚠ ${err.message}`, kind: 'error' });
    } finally {
      setApproving(false);
    }
  };

  const enterAllApproved = async () => {
    if (!approvedQueue.length) return;
    let okCount = 0;
    const failList = [];
    for (const item of approvedQueue) {
      try {
        const res = await fetch(apiUrl('/api/v1/browser/enter-marks'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: sessionId,
            student_reg_no: item.student_reg_no,
            marks: item.marks || [],
            confirm_save: false
          })
        });
        const d = await res.json();
        if (res.ok && d.success) okCount++;
        else failList.push(`${item.student_reg_no} (${d.error || 'mismatch'})`);
      } catch (err) {
        failList.push(`${item.student_reg_no} (${err.message})`);
      }
    }
    if (!failList.length) {
      setStatusBanner({
        text: `✓ Entered & Read-Back Verified all ${okCount}/${approvedQueue.length} students on portal! Review & click Save Portal.`,
        kind: 'success'
      });
    } else {
      setStatusBanner({
        text: `⚠ Entered ${okCount}/${approvedQueue.length}. Check: ${failList.join('; ')}`,
        kind: 'error'
      });
    }
  };

  const openManagedBrowser = async () => {
    const rawUrl = portalUrlInput.trim();
    if (!rawUrl) {
      window.alert('Enter the NetKampuss or examination portal URL first (e.g. https://...)');
      return;
    }
    setBrowserActive(true);
    setBrowserLoadingText('Connecting to Managed Chromium...');
    setBrowserOverlayVisible(true);
    try {
      const res = await fetch(apiUrl('/api/v1/browser/open'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, url: rawUrl })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Could not open portal URL.');
      setActiveBrowserUrl(data.url || rawUrl);
      setPageCategory(data.category || 'PORTAL_PAGE');
      setHasVerifiedConfig(Boolean(data.has_verified_config));
    } catch (err) {
      setBrowserLoadingText(`⚠ Error: ${err.message}`);
      setBrowserOverlayVisible(true);
    }
  };

  const navigateBrowser = async (action) => {
    await fetch(apiUrl('/api/v1/browser/navigate'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: sessionId, action })
    });
  };

  const closeManagedBrowser = async () => {
    setBrowserActive(false);
    setLearningOpen(false);
    await navigateBrowser('close');
  };

  const openLearningMode = async () => {
    setLearningOpen(true);
    setLearningError('');
    setLearningAnalysis(null);
    try {
      const res = await fetch(
        apiUrl(`/api/v1/browser/learning-mode?session=${encodeURIComponent(sessionId)}`)
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message);
      setLearningAnalysis(data);
    } catch (err) {
      setLearningError(`⚠ ${err.message}`);
    }
  };

  const saveLearningConfig = async () => {
    if (!learningAnalysis?.proposed_mapping) return;
    const res = await fetch(apiUrl('/api/v1/browser/save-config'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        url: learningAnalysis.url,
        mapping: learningAnalysis.proposed_mapping
      })
    });
    if (res.ok) {
      setLearningOpen(false);
      setStatusBanner({
        text: '✓ Portal field mapping verified and saved for automatic mode!',
        kind: 'success'
      });
    }
  };

  const pageBadgeText =
    pageCategory === 'MARKS_ENTRY_PAGE'
      ? hasVerifiedConfig
        ? '✓ Verified Marks-Entry Page'
        : '⚡ Marks-Entry Detected (Run Learning Mode)'
      : PAGE_LABELS[pageCategory] || pageCategory;

  const pillLabel =
    phoneState === 'paired'
      ? 'Phone Paired'
      : phoneState === 'offline'
        ? 'Phone Offline'
        : 'Waiting for Phone';

  return (
    <>
      <header className="topbar">
        <div className="brand-group">
          <span className="brand-logo">⚡</span>
          <div>
            <div className="brand-title">SmartScan</div>
            <div className="brand-sub">Intelligent Marks Scanner &amp; Portal Automation</div>
          </div>
          <span id="session-badge" className="session-pill">
            Session: {sessionId}
          </span>
          <div
            id="panel-status-pill"
            className={`status-pill ${phoneState === 'paired' ? 'connected' : 'disconnected'}`}
          >
            <span className="dot" />
            <span id="pill-text">{pillLabel}</span>
          </div>
        </div>

        <div className="portal-launch-group">
          <input
            type="text"
            id="portal-url-input"
            className="url-input"
            placeholder="Enter NetKampuss / Portal URL when ready (e.g. https://...)"
            value={portalUrlInput}
            onChange={(e) => setPortalUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') openManagedBrowser();
            }}
          />
          <button
            id="launch-browser-btn"
            className="btn-primary-sm"
            type="button"
            onClick={openManagedBrowser}
          >
            🌐 Open NetKampuss Browser
          </button>
          <button
            id="ext-help-btn"
            className="btn-ghost-sm"
            type="button"
            title="Download & install SmartScan Chrome/Edge Extension"
            onClick={() => setExtModalOpen(true)}
          >
            🧩 Download Extension
          </button>
          <button
            id="backend-cfg-btn"
            className="btn-ghost-sm"
            type="button"
            title={backendBase ? `Connected Backend: ${backendBase}` : 'Set Render Backend Server URL'}
            onClick={handleConfigureBackend}
          >
            {backendBase ? '🔌 Render Connected' : '🔌 Backend'}
          </button>
        </div>
      </header>

      <main id="main-workspace" className="workspace-grid">
        <section className="left-stage">
          <div id="scanner-stage" className={`card scanner-card ${browserActive ? 'hidden' : ''}`}>
            <div className="card-header">
              <div>
                <h3>📱 Mobile Scanner &amp; Booklet Preview</h3>
                <small id="scanner-stage-sub">{stageSubtitle}</small>
              </div>
              <button
                id="show-qr-btn"
                className={`btn-ghost-sm ${showQrInstead ? 'hidden' : ''}`}
                type="button"
                onClick={() => {
                  setShowQrInstead(true);
                  setStageSubtitle(
                    'Scan the QR code below with your phone camera to connect and capture front sheets.'
                  );
                }}
              >
                Show QR Link
              </button>
            </div>

            <div id="pairing-section" className={`pairing-stage ${showQrInstead ? '' : 'hidden'}`}>
              <div className="qr-card">
                {qrSrc ? (
                  <img id="qr-image" className="qr-code-img" src={qrSrc} alt="Scan QR Code to Pair Phone" />
                ) : (
                  <div id="qr-placeholder" className="qr-placeholder">
                    <span style={{ fontSize: '2rem' }}>{needsBackendSetup ? '🔌' : '⏳'}</span>
                    <strong>{needsBackendSetup ? 'Render Backend Needed' : 'Loading QR Code...'}</strong>
                    <span>
                      {needsBackendSetup
                        ? 'Connect your Render URL on the right to generate your live phone pairing QR.'
                        : 'Connecting to SmartScan backend...'}
                    </span>
                  </div>
                )}
                <div className="qr-hint">Point your mobile phone camera at this QR code</div>
              </div>

              <div className="pairing-info">
                {needsBackendSetup ? (
                  <div className="inline-backend-box">
                    <label style={{ margin: 0 }}>Connect Render Backend URL</label>
                    <div className="inline-backend-row">
                      <input
                        id="inline-backend-input"
                        type="text"
                        className="url-input"
                        style={{ maxWidth: 'none' }}
                        placeholder="https://your-app.onrender.com"
                        value={inlineBackendInput}
                        onChange={(e) => setInlineBackendInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && inlineBackendInput.trim()) {
                            setBackendBase(inlineBackendInput.trim());
                            window.location.reload();
                          }
                        }}
                      />
                      <button
                        id="inline-backend-btn"
                        className="btn-primary-sm"
                        type="button"
                        onClick={() => {
                          if (!inlineBackendInput.trim()) return;
                          setBackendBase(inlineBackendInput.trim());
                          window.location.reload();
                        }}
                      >
                        Connect
                      </button>
                    </div>
                  </div>
                ) : null}

                <label>Direct Mobile Scanner Link</label>
                <div className="copy-row">
                  <code id="pairing-url-display">{pairingUrl}</code>
                  <button
                    id="copy-link-btn"
                    className="btn-ghost-sm"
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(pairingUrl).catch(() => {});
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    {copied ? 'Copied!' : 'Copy'}
                  </button>
                </div>

                <div className="upload-fallback-box">
                  <input
                    ref={fileInputRef}
                    type="file"
                    id="desktop-file-input"
                    accept="image/*"
                    className="hidden"
                    onChange={handleDesktopUpload}
                  />
                  <button
                    id="desktop-upload-btn"
                    className="btn-outline"
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    📁 Or Upload Booklet Image from This PC
                  </button>
                </div>

                <div className="how-it-works-mini">
                  <div>
                    <b>1.</b> Scan QR on phone &rarr; mobile camera/upload opens automatically.
                  </div>
                  <div>
                    <b>2.</b> Capture or upload front sheet &rarr; marks appear here live.
                  </div>
                  <div>
                    <b>3.</b> When ready for NetKampuss, paste URL above or{' '}
                    <a
                      id="quick-ext-download"
                      href={extDownloadUrl}
                      download="SmartScan-Extension.zip"
                      style={{ color: '#60a5fa', textDecoration: 'underline' }}
                    >
                      download Chrome/Edge Extension (.zip)
                    </a>
                    .
                  </div>
                </div>
              </div>
            </div>

            <div
              id="desktop-sheet-preview-box"
              className={`sheet-preview-stage ${showQrInstead || !sheetPreviewSrc ? 'hidden' : ''}`}
            >
              <div className="preview-meta-bar">
                <span id="detected-format-badge" className="format-pill">
                  {detectedFormat}
                </span>
                <button
                  id="toggle-sheet-zoom"
                  className="btn-ghost-sm"
                  type="button"
                  onClick={() => setSheetZoomed((z) => !z)}
                >
                  {sheetZoomed ? '✕ Close Zoom' : '🔍 Enlarge Full Screen'}
                </button>
              </div>
              <img
                id="desktop-sheet-preview"
                className={sheetZoomed ? 'expanded' : ''}
                src={sheetPreviewSrc}
                alt="Scanned Answer Sheet Preview"
              />
              <div id="header-crop-bar" className={`header-crop-bar ${headerCropSrc ? '' : 'hidden'}`}>
                <span>Reg / Subject Crop:</span>
                <img id="header-crop-img" src={headerCropSrc} alt="Header OMR Crop" />
              </div>
            </div>
          </div>

          <div id="browser-stage" className={`card browser-card ${browserActive ? '' : 'hidden'}`}>
            <div className="browser-nav-bar">
              <button
                id="nav-back-btn"
                className="icon-btn"
                type="button"
                title="Back"
                onClick={() => navigateBrowser('back')}
              >
                ←
              </button>
              <button
                id="nav-reload-btn"
                className="icon-btn"
                type="button"
                title="Reload"
                onClick={() => navigateBrowser('reload')}
              >
                ↻
              </button>
              <input
                type="text"
                id="active-browser-url"
                className="active-url-display"
                value={activeBrowserUrl}
                readOnly
              />
              <span id="page-detect-badge" className="detect-badge">
                {pageBadgeText}
              </span>
              <button
                id="learning-mode-btn"
                className="btn-purple-sm"
                type="button"
                onClick={openLearningMode}
              >
                🧠 Learning Mode
              </button>
              <button
                id="close-browser-btn"
                className="btn-ghost-sm"
                type="button"
                onClick={closeManagedBrowser}
              >
                ✕ Back to Scanner
              </button>
            </div>

            <div
              className="browser-viewport-wrap"
              tabIndex={0}
              id="browser-viewport-wrap"
              ref={viewportRef}
              onWheel={(e) => {
                e.preventDefault();
                sendWs({ type: 'BROWSER_INPUT', event: 'wheel', deltaX: e.deltaX, deltaY: e.deltaY });
              }}
              onKeyDown={(e) => {
                if (!browserActive) return;
                if (
                  [
                    'Tab',
                    'Backspace',
                    'Enter',
                    'ArrowUp',
                    'ArrowDown',
                    'ArrowLeft',
                    'ArrowRight',
                    'Escape'
                  ].includes(e.key)
                ) {
                  e.preventDefault();
                }
                sendWs({
                  type: 'BROWSER_INPUT',
                  event: 'keydown',
                  key: e.key,
                  ctrlKey: e.ctrlKey,
                  metaKey: e.metaKey
                });
              }}
            >
              <img
                ref={remoteImgRef}
                id="remote-browser-screen"
                src={browserFrameSrc}
                alt="SmartScan Managed Browser Live Viewport"
                onClick={(e) => {
                  viewportRef.current?.focus();
                  const rect = remoteImgRef.current.getBoundingClientRect();
                  const x = ((e.clientX - rect.left) / rect.width) * 1280;
                  const y = ((e.clientY - rect.top) / rect.height) * 800;
                  sendWs({ type: 'BROWSER_INPUT', event: 'click', x, y });
                }}
              />
              <div
                id="browser-loading-overlay"
                className={`browser-overlay ${browserOverlayVisible ? '' : 'hidden'}`}
              >
                {browserLoadingText}
              </div>
            </div>

            <div id="learning-mode-drawer" className={`learning-drawer ${learningOpen ? '' : 'hidden'}`}>
              <div className="drawer-header">
                <strong>🧠 Adaptive Learning Mode — Verify Portal Field Mappings</strong>
                <button
                  id="close-learning-btn"
                  className="btn-ghost-sm"
                  type="button"
                  onClick={() => setLearningOpen(false)}
                >
                  ✕ Close
                </button>
              </div>
              <div id="learning-mode-body" className="drawer-body">
                {learningError ? (
                  learningError
                ) : learningAnalysis ? (
                  (() => {
                    const pm = learningAnalysis.proposed_mapping || {};
                    const qList = pm.question_columns
                      ? Object.keys(pm.question_columns).join(', ')
                      : (pm.field_mappings || []).map((f) => f.smartscan_field).join(', ') ||
                        'None detected yet';
                    return (
                      <>
                        <div>
                          <b>Page Title:</b> {learningAnalysis.title || '-'} ({learningAnalysis.category})
                        </div>
                        <div>
                          <b>Detected Structure:</b> {pm.layout_type || 'UNMAPPED'} (Confidence:{' '}
                          {Math.round((pm.confidence || 0.4) * 100)}%)
                        </div>
                        <div>
                          <b>Mapped Fields:</b> {qList}
                        </div>
                        {pm.save_buttons?.length ? (
                          <div>
                            <b>Save Controls:</b> {pm.save_buttons.join(', ')}
                          </div>
                        ) : null}
                        <div style={{ marginTop: 6, color: '#93c5fd' }}>
                          {learningAnalysis.verified_config
                            ? '✓ Verified profile already saved for this host.'
                            : 'Confirm these detected fields before clicking Save Verified Portal Configuration.'}
                        </div>
                      </>
                    );
                  })()
                ) : (
                  'Inspecting portal DOM structure, headings, accessible labels, and Save buttons...'
                )}
              </div>
              <div className="drawer-footer">
                <button
                  id="save-portal-config-btn"
                  className="btn-success-sm"
                  type="button"
                  onClick={saveLearningConfig}
                >
                  ✓ Save Verified Portal Configuration
                </button>
              </div>
            </div>
          </div>
        </section>

        <aside className="right-stage card review-card">
          <div className="card-header">
            <h3>📝 Marks Review &amp; Approval</h3>
            <span id="queue-count-badge" className="queue-pill">
              {approvedQueue.length} Approved
            </span>
          </div>

          <div id="waiting-review-state" className={`waiting-state ${reviewOpen ? 'hidden' : ''}`}>
            <div className="waiting-icon">📄</div>
            <h4>Ready for Answer Booklet</h4>
            <p>
              Pair your phone via QR or upload a booklet photo. Extracted student ID, subject code,
              and question marks will appear here for review.
            </p>
          </div>

          <div id="review-section" className={`review-box ${reviewOpen ? '' : 'hidden'}`}>
            <div
              id="validation-banner"
              className={`validation-banner ${validationMsg.kind} ${validationMsg.text ? '' : 'hidden'}`}
            >
              {validationMsg.text}
            </div>

            <div className="student-meta-card">
              <div className="meta-field">
                <label>Register Number</label>
                <input
                  type="text"
                  id="reg-no-input"
                  className="meta-input"
                  placeholder="e.g. 2426J1540"
                  value={regNo}
                  onChange={(e) => setRegNo(e.target.value)}
                />
                <span id="reg-conf-badge" className={`conf-badge ${regConfPct < 85 ? 'low' : 'high'}`}>
                  {regConfPct}% OMR
                </span>
              </div>
              <div className="meta-field">
                <label>Subject Code</label>
                <input
                  type="text"
                  id="subject-input"
                  className="meta-input"
                  placeholder="e.g. 31T"
                  value={subjectCode}
                  onChange={(e) => setSubjectCode(e.target.value)}
                />
              </div>
            </div>

            <div className="marks-table-wrapper">
              <table className="marks-grid">
                <thead>
                  <tr>
                    <th>Q.No</th>
                    <th>Handwriting</th>
                    <th>Mark</th>
                    <th>Max</th>
                  </tr>
                </thead>
                <tbody id="marks-rows-container">
                  {marks.map((item, idx) => {
                    const isLow = (item.confidence ?? 1.0) < 0.85;
                    const confPct = Math.round((item.confidence ?? 0.95) * 100);
                    return (
                      <tr key={`${item.question_no}-${idx}`}>
                        <td>
                          <strong>{item.question_no}</strong>
                          <div style={{ fontSize: '0.65rem', color: '#64748b' }}>
                            {item.course_outcome || ''}
                          </div>
                        </td>
                        <td>
                          {item.crop_url ? (
                            <img
                              src={apiUrl(item.crop_url) + cropBust}
                              alt={item.question_no}
                              style={{
                                height: 28,
                                maxWidth: 58,
                                objectFit: 'contain',
                                background: '#fff',
                                borderRadius: 4
                              }}
                            />
                          ) : (
                            <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
                              {item.course_outcome || 'CO'} ({confPct}%)
                            </span>
                          )}
                        </td>
                        <td>
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            max={item.max_mark}
                            className={`mark-cell-input ${isLow ? 'low-conf' : ''}`}
                            value={item.mark !== '' && item.mark !== null && item.mark !== undefined ? item.mark : ''}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              setMarks((prev) =>
                                prev.map((m, i) => (i === idx ? { ...m, mark: isNaN(v) ? '' : v } : m))
                              );
                            }}
                          />
                        </td>
                        <td>
                          <small style={{ color: '#94a3b8' }}>/{item.max_mark}</small>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="totals-summary-card">
              <div>
                Sec A: <b id="sec-a-total">{totals.a}</b>/6
              </div>
              <div>
                Sec B: <b id="sec-b-total">{totals.b}</b>/15
              </div>
              <div>
                Sec C: <b id="sec-c-total">{totals.c}</b>/24
              </div>
              <div className="grand-total">
                Total: <span id="grand-total-val">{totals.grand}</span>/50
              </div>
            </div>

            <div
              id="sheet-totals-compare"
              className={`sheet-totals-compare ${
                sheetTotals && (sheetTotals.grand !== null || sheetTotals.secA !== null) ? '' : 'hidden'
              }`}
            >
              {sheetTotals
                ? `Handwritten Sheet Totals — Sec A: ${sheetTotals.secA ?? '-'}, Sec B: ${sheetTotals.secB ?? '-'}, Sec C: ${sheetTotals.secC ?? '-'}, Grand: ${sheetTotals.grand ?? '-'}`
                : ''}
            </div>

            <div className="action-footer">
              <button
                id="reject-btn"
                className="btn btn-danger"
                type="button"
                onClick={() => {
                  setReviewOpen(false);
                  if (!browserActive) setShowQrInstead(true);
                }}
              >
                ✕ Reject
              </button>
              <button
                id="approve-btn"
                className="btn btn-success"
                type="button"
                disabled={approving}
                onClick={handleApprove}
              >
                ✓ Approve &amp; Enter
              </button>
            </div>

            <div id="portal-entry-controls" className={`portal-actions ${browserActive ? '' : 'hidden'}`}>
              <button
                id="browser-enter-btn"
                className="btn btn-purple"
                type="button"
                onClick={() => enterMarksIntoOpenBrowser(false)}
              >
                🤖 Enter Current Student
              </button>
              <button
                id="browser-enter-all-btn"
                className={`btn btn-purple ${
                  browserActive && pageCategory === 'MARKS_ENTRY_PAGE' && approvedQueue.length > 1
                    ? ''
                    : 'hidden'
                }`}
                type="button"
                style={{ background: '#4f46e5' }}
                onClick={enterAllApproved}
              >
                ⚡ Enter All ({approvedQueue.length})
              </button>
              <button
                id="browser-save-btn"
                className="btn btn-blue"
                type="button"
                onClick={() => enterMarksIntoOpenBrowser(true)}
              >
                💾 Save Portal
              </button>
            </div>

            <div
              id="submission-status-banner"
              className={`status-banner ${statusBanner.kind} ${statusBanner.text ? '' : 'hidden'}`}
            >
              {statusBanner.text}
            </div>

            <div id="playwright-audit-box" className={`audit-box ${pwAudit.screenshotUrl ? '' : 'hidden'}`}>
              <div className="audit-head">
                <strong>Playwright Automation Audit</strong>
                <a id="pw-screenshot-link" href={pwAudit.screenshotUrl || '#'} target="_blank" rel="noreferrer">
                  View Screenshot &rarr;
                </a>
              </div>
              <pre id="pw-log-output">{pwAudit.logs}</pre>
            </div>
          </div>

          <div className="queue-footer">
            <div id="approved-queue-list" className="queue-chips">
              {approvedQueue.map((item, idx) => (
                <button
                  key={`${item.student_reg_no}-${idx}`}
                  className="queue-chip"
                  type="button"
                  onClick={() => {
                    setReviewOpen(true);
                    setRegNo(item.student_reg_no || '');
                    setSubjectCode(item.subject_code || '');
                    setMarks((item.marks || []).map((m) => ({ ...m })));
                  }}
                >
                  {item.student_reg_no} ({item.total_marks})
                </button>
              ))}
            </div>
            <button
              id="export-csv-btn"
              className="btn-outline"
              type="button"
              disabled={!approvedQueue.length}
              onClick={() => {
                window.open(
                  apiUrl(`/api/v1/export/csv?session=${encodeURIComponent(sessionId)}`),
                  '_blank'
                );
              }}
            >
              📥 Download Approved Marks (CSV)
            </button>
          </div>
        </aside>
      </main>

      <div id="ext-modal" className={`modal-backdrop ${extModalOpen ? '' : 'hidden'}`}>
        <div className="modal-card">
          <div className="modal-head">
            <h3>🧩 SmartScan Chrome / Edge Extension (College &amp; Home Use)</h3>
            <button
              id="close-ext-modal"
              className="btn-ghost-sm"
              type="button"
              onClick={() => setExtModalOpen(false)}
            >
              ✕
            </button>
          </div>
          <div className="modal-body">
            <a
              id="ext-zip-download-link"
              href={extDownloadUrl}
              download="SmartScan-Extension.zip"
              className="btn btn-success"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                textDecoration: 'none',
                marginBottom: 14,
                width: '100%'
              }}
            >
              ⬇️ Download SmartScan-Extension.zip (Chrome &amp; Edge)
            </a>
            <p style={{ marginTop: 0 }}>
              This ZIP is automatically pre-configured to connect to your central SmartScan server (
              <code id="ext-configured-origin">{extOrigin}</code>).
            </p>
            <ol>
              <li>
                <b>Download &amp; Extract ZIP:</b> Click the green button above, then right-click{' '}
                <code>SmartScan-Extension.zip</code> &rarr; <b>Extract All</b> into a folder.
              </li>
              <li>
                <b>Open Extensions Page:</b> Open <code>chrome://extensions</code> (or{' '}
                <code>edge://extensions</code> in Microsoft Edge) and enable <b>Developer mode</b>.
              </li>
              <li>
                <b>Load Unpacked:</b> Click <b>Load unpacked</b> and choose the extracted folder containing{' '}
                <code>manifest.json</code>.
              </li>
              <li>
                <b>Open NetKampuss Normally:</b> Whenever you reach any marks-entry page in your regular
                Chrome/Edge browser, SmartScan pops up automatically — zero extra installs per faculty
                computer required!
              </li>
            </ol>
          </div>
        </div>
      </div>
    </>
  );
}
