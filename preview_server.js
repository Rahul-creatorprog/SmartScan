/**
 * SmartScan Full Interactive Live Server
 * Tailored for KPR College of Arts Science and Research Examination Scheme
 * Student Reg.No: 2426J1546 | Subject: 53B (Visual Basic)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const { analyzeAnswerSheet } = require('./sheet_analyzer');
const { runPlaywrightMarksEntry } = require('./playwright_runner');
const { ManagedBrowserManager, saveVerifiedPortalConfig } = require('./managed_browser');

const PORT = Number(process.env.PORT) || 3000;
const BASE_DIR = __dirname;
const DATA_DIR = path.join(BASE_DIR, 'data');
const QUEUES_FILE = path.join(DATA_DIR, 'approved_queues.json');
const MAX_CACHED_SCANS = 150;
const MAX_PW_SHOTS = 60;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_JSON_BYTES = 2 * 1024 * 1024;

// Process-level resilience so one malformed request/socket never disrupts concurrent faculty
process.on('uncaughtException', (err) => {
    console.error('[SmartScan uncaughtException]', err && err.stack ? err.stack : err);
});
process.on('unhandledRejection', (reason) => {
    console.error('[SmartScan unhandledRejection]', reason);
});

const desktopSockets = new Map(); // sessionId -> Set<WebSocket>
const mobileSockets = new Map();  // sessionId -> WebSocket
const uploadedImages = new Map(); // scanId -> { buffer, contentType, ts }
const uploadedCrops = new Map();  // scanId -> { cropKey: Buffer }
const playwrightScreenshots = new Map(); // runId -> Buffer
const approvedEntriesBySession = new Map(); // sessionId -> latest entry
const approvedQueuesBySession = new Map();  // sessionId -> Array<entry>
const lastScannedBySession = new Map();     // sessionId -> latest analyzed payload

let scanSeq = 0;
function nextScanId() {
    scanSeq = (scanSeq + 1) % 1000000;
    return `scan_${Date.now()}_${scanSeq}`;
}

let pwSeq = 0;
function nextRunId(prefix = 'pw_') {
    pwSeq = (pwSeq + 1) % 1000000;
    return `${prefix}${Date.now()}_${pwSeq}`;
}

function sanitizeSessionId(raw) {
    const clean = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    return clean || 'faculty-101';
}

// Restore persisted approved queues across restarts safely
try {
    if (fs.existsSync(QUEUES_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(QUEUES_FILE, 'utf8'));
        for (const [sid, list] of Object.entries(parsed || {})) {
            if (Array.isArray(list) && list.length > 0) {
                approvedQueuesBySession.set(sid, list);
                approvedEntriesBySession.set(sid, list[list.length - 1]);
            }
        }
    }
} catch (e) {
    console.warn('Could not load saved approved queues:', e.message);
}

let persistTimer = null;
function schedulePersistQueues() {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
        persistTimer = null;
        try {
            fs.mkdirSync(DATA_DIR, { recursive: true });
            const snapshot = {};
            for (const [sid, list] of approvedQueuesBySession.entries()) {
                snapshot[sid] = list;
            }
            const tmpPath = `${QUEUES_FILE}.${process.pid}.${Date.now()}.tmp`;
            fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2));
            fs.renameSync(tmpPath, QUEUES_FILE);
        } catch (e) {
            console.error('Failed persisting queues:', e.message);
        }
    }, 150);
}

// Fast portable CRC-32 & zero-dependency ZIP archive builder for Chrome/Edge Extension download
const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        t[i] = c >>> 0;
    }
    return t;
})();

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function buildZipArchive(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    const dosTime = 0x0000;
    const dosDate = 0x5821; // valid DOS date

    for (const item of entries) {
        const nameBuf = Buffer.from(item.name, 'utf8');
        const rawBuf = Buffer.isBuffer(item.data) ? item.data : Buffer.from(String(item.data), 'utf8');
        const compressed = zlib.deflateRawSync(rawBuf);
        const sum = crc32(rawBuf);

        const lfh = Buffer.alloc(30);
        lfh.writeUInt32LE(0x04034b50, 0);
        lfh.writeUInt16LE(20, 4);
        lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
        lfh.writeUInt16LE(8, 8);      // Deflate
        lfh.writeUInt16LE(dosTime, 10);
        lfh.writeUInt16LE(dosDate, 12);
        lfh.writeUInt32LE(sum, 14);
        lfh.writeUInt32LE(compressed.length, 18);
        lfh.writeUInt32LE(rawBuf.length, 22);
        lfh.writeUInt16LE(nameBuf.length, 26);
        lfh.writeUInt16LE(0, 28);

        const cdh = Buffer.alloc(46);
        cdh.writeUInt32LE(0x02014b50, 0);
        cdh.writeUInt16LE(20, 4);
        cdh.writeUInt16LE(20, 6);
        cdh.writeUInt16LE(0x0800, 8);
        cdh.writeUInt16LE(8, 10);
        cdh.writeUInt16LE(dosTime, 12);
        cdh.writeUInt16LE(dosDate, 14);
        cdh.writeUInt32LE(sum, 16);
        cdh.writeUInt32LE(compressed.length, 20);
        cdh.writeUInt32LE(rawBuf.length, 24);
        cdh.writeUInt16LE(nameBuf.length, 28);
        cdh.writeUInt16LE(0, 30);
        cdh.writeUInt16LE(0, 32);
        cdh.writeUInt16LE(0, 34);
        cdh.writeUInt16LE(0, 36);
        cdh.writeUInt32LE(0, 38);
        cdh.writeUInt32LE(offset, 42);

        localParts.push(lfh, nameBuf, compressed);
        centralParts.push(cdh, nameBuf);
        offset += lfh.length + nameBuf.length + compressed.length;
    }

    const centralDirBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralDirBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function readRequestBody(req, maxBytes = MAX_JSON_BYTES) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        let done = false;
        req.on('data', (chunk) => {
            if (done) return;
            total += chunk.length;
            if (total > maxBytes) {
                done = true;
                const err = new Error(`Request payload exceeded limit (${Math.round(maxBytes / 1024 / 1024)} MB).`);
                err.statusCode = 413;
                reject(err);
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (!done) {
                done = true;
                resolve(Buffer.concat(chunks));
            }
        });
        req.on('error', (err) => {
            if (!done) {
                done = true;
                reject(err);
            }
        });
    });
}

function broadcastToDesktopSession(sessionId, obj) {
    const sid = sanitizeSessionId(sessionId);
    const set = desktopSockets.get(sid);
    if (!set) return 0;
    const msg = JSON.stringify(obj);
    let sent = 0;
    for (const ws of set) {
        if (ws.readyState === 1) {
            try {
                ws.send(msg);
                sent++;
            } catch (e) {}
        }
    }
    return sent;
}

const managedBrowser = new ManagedBrowserManager((sessionId, eventObj) => {
    broadcastToDesktopSession(sessionId, eventObj);
});

function appendToApprovedQueue(sessionId, entry) {
    const sid = sanitizeSessionId(sessionId);
    if (!approvedQueuesBySession.has(sid)) {
        approvedQueuesBySession.set(sid, []);
    }
    const q = approvedQueuesBySession.get(sid);
    const existingIdx = q.findIndex(item => item.student_reg_no.toUpperCase() === entry.student_reg_no.toUpperCase());
    if (existingIdx !== -1) q[existingIdx] = entry;
    else q.push(entry);
    approvedEntriesBySession.set(sid, entry);
    schedulePersistQueues();
}

function getLocalIpAddress() {
    const interfaces = os.networkInterfaces();
    for (const devName in interfaces) {
        const iface = interfaces[devName];
        for (let i = 0; i < iface.length; i++) {
            const alias = iface[i];
            if (alias.family === 'IPv4' && alias.address !== '127.0.0.1' && !alias.internal) {
                return alias.address;
            }
        }
    }
    return 'localhost';
}

const LOCAL_IP = getLocalIpAddress();

const MIME_TYPES = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml'
};

function extractMultipartForm(buffer, contentTypeHeader) {
    if (!contentTypeHeader || !contentTypeHeader.includes('boundary=')) {
        return { buffer, contentType: 'image/jpeg', fields: {} };
    }
    const boundary = contentTypeHeader.split('boundary=')[1].split(';')[0].trim().replace(/^"|"$/g, '');
    const boundaryBuf = Buffer.from('--' + boundary);
    const firstIdx = buffer.indexOf(boundaryBuf);
    if (firstIdx === -1) return { buffer, contentType: 'image/jpeg', fields: {} };

    let fileRes = { buffer, contentType: 'image/jpeg' };
    const fields = {};
    let offset = firstIdx + boundaryBuf.length;

    while (offset < buffer.length) {
        const headerEnd = buffer.indexOf(Buffer.from('\r\n\r\n'), offset);
        if (headerEnd === -1) break;
        const headersStr = buffer.slice(offset, headerEnd).toString('utf8');
        const nextBoundary = buffer.indexOf(boundaryBuf, headerEnd + 4);
        if (nextBoundary === -1) break;

        const partData = buffer.slice(headerEnd + 4, nextBoundary - 2);
        const nameMatch = headersStr.match(/name="([^"]+)"/i);

        if (headersStr.includes('filename=')) {
            const ctMatch = headersStr.match(/Content-Type:\s*([^\r\n]+)/i);
            fileRes = {
                buffer: partData,
                contentType: ctMatch ? ctMatch[1].trim() : 'image/jpeg'
            };
        } else if (nameMatch) {
            fields[nameMatch[1]] = partData.toString('utf8').trim();
        }
        offset = nextBoundary + boundaryBuf.length;
    }
    return { ...fileRes, fields };
}

function buildRecognitionPayload(scanId) {
    return {
        type: 'RECOGNITION_COMPLETE',
        scan_id: scanId,
        image_url: `/api/v1/scan/${scanId}/image`,
        college: 'KPR College of Arts Science and Research',
        student_reg_no: '2426J1546',
        reg_no_confidence: 0.99,
        subject_code: '53B',
        subject_name: 'Visual Basic',
        degree: 'III B.Sc IT',
        marks: [
            { question_no: 'Q1', section: 'A', course_outcome: 'CO3', max_mark: 1.0, mark: 0.0, confidence: 0.98 },
            { question_no: 'Q2', section: 'A', course_outcome: 'CO3', max_mark: 1.0, mark: 0.0, confidence: 0.98 },
            { question_no: 'Q3', section: 'A', course_outcome: 'CO3', max_mark: 1.0, mark: 0.0, confidence: 0.97 },
            { question_no: 'Q4', section: 'A', course_outcome: 'CO4', max_mark: 1.0, mark: 0.0, confidence: 0.98 },
            { question_no: 'Q5', section: 'A', course_outcome: 'CO4', max_mark: 1.0, mark: 1.0, confidence: 0.94 },
            { question_no: 'Q6', section: 'A', course_outcome: 'CO4', max_mark: 1.0, mark: 0.0, confidence: 0.98 },
            { question_no: 'Q7a', section: 'B', course_outcome: 'CO3', max_mark: 5.0, mark: 3.0, confidence: 0.95 },
            { question_no: 'Q8a', section: 'B', course_outcome: 'CO3', max_mark: 5.0, mark: 3.0, confidence: 0.95 },
            { question_no: 'Q8b', section: 'B', course_outcome: 'CO4', max_mark: 5.0, mark: 3.0, confidence: 0.93 },
            { question_no: 'Q10a', section: 'C', course_outcome: 'CO3', max_mark: 8.0, mark: 4.0, confidence: 0.96 },
            { question_no: 'Q11a', section: 'C', course_outcome: 'CO4', max_mark: 8.0, mark: 5.0, confidence: 0.97 },
            { question_no: 'Q12a', section: 'C', course_outcome: 'CO4', max_mark: 8.0, mark: 4.0, confidence: 0.95 }
        ],
        co_totals: { CO3: 10.0, CO4: 13.0 },
        section_totals: { A: 1.0, B: 9.0, C: 13.0 },
        total_marks: 23.0,
        marks_in_words: 'TWO THREE',
        status: 'REVIEW_REQUIRED'
    };
}

const server = http.createServer((req, res) => {
    const urlParts = req.url.split('?');
    const reqUrl = urlParts[0];

    if (reqUrl !== '/api/v1/portal/latest-entry') {
        const clientIp = req.socket.remoteAddress || 'unknown';
        console.log(`[HTTP] ${req.method} ${req.url} <- from ${clientIp}`);
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');

    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }

    // 0. Health & Multi-Faculty Concurrency Status
    if (req.method === 'GET' && reqUrl === '/api/v1/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            status: 'ok',
            active_desktop_sessions: desktopSockets.size,
            active_mobile_sessions: mobileSockets.size,
            active_managed_browsers: managedBrowser.sessions.size,
            cached_scans: uploadedImages.size
        }));
        return;
    }

    // 0b. Downloadable Chrome / Edge Extension ZIP (Pre-configured for this Central Server)
    if (req.method === 'GET' && reqUrl === '/api/v1/extension/download') {
        try {
            const searchParams = new URLSearchParams(urlParts[1] || '');
            const protoHeader = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
            const reqHost = req.headers.host || '';
            const isLocalHost = !reqHost || reqHost.startsWith('localhost') || reqHost.startsWith('127.0.0.1');
            let resolvedOrigin = searchParams.get('origin');
            if (!resolvedOrigin || !/^https?:\/\/[a-zA-Z0-9._:-]+$/i.test(resolvedOrigin)) {
                resolvedOrigin = isLocalHost ? `http://${LOCAL_IP}:${PORT}` : `${protoHeader}://${reqHost}`;
            }

            const extDir = path.join(BASE_DIR, 'browser_extension');
            const manifestSrc = fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8');
            let contentSrc = fs.readFileSync(path.join(extDir, 'content.js'), 'utf8');
            contentSrc = contentSrc.replace(
                /\/\*SMARTSCAN_ORIGIN_START\*\/"[^"]*"\/\*SMARTSCAN_ORIGIN_END\*\//,
                `/*SMARTSCAN_ORIGIN_START*/${JSON.stringify(resolvedOrigin)}/*SMARTSCAN_ORIGIN_END*/`
            );

            const readmeTxt = [
                'SmartScan Browser Extension (Chrome / Microsoft Edge)',
                '====================================================',
                `Pre-configured Central Server: ${resolvedOrigin}`,
                '',
                'How to install cleanly in under 60 seconds:',
                '1. Right-click this ZIP file and extract all contents into a folder (e.g. SmartScan-Extension).',
                '2. Open Google Chrome or Microsoft Edge and go to:',
                '   - Chrome: chrome://extensions',
                '   - Edge:   edge://extensions',
                '3. Turn ON "Developer mode" (top-right or left toggle).',
                '4. Click "Load unpacked" and choose the extracted SmartScan-Extension folder (containing manifest.json).',
                '5. Open NetKampuss / your exam portal normally and log in.',
                '   When you reach any marks-entry table/form, the SmartScan QR + Review panel pops up automatically!',
                '',
                'Tip: Click the small gear icon (Settings) in the top bar of the SmartScan panel anytime to change server URL.',
                ''
            ].join('\r\n');

            const zipBuf = buildZipArchive([
                { name: 'manifest.json', data: manifestSrc },
                { name: 'content.js', data: contentSrc },
                { name: 'README_INSTALL.txt', data: readmeTxt }
            ]);

            res.writeHead(200, {
                'Content-Type': 'application/zip',
                'Content-Disposition': 'attachment; filename="SmartScan-Extension.zip"',
                'Content-Length': String(zipBuf.length),
                'Cache-Control': 'no-store'
            });
            res.end(zipBuf);
        } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: 'error', message: err.message }));
        }
        return;
    }

    // 1. Real 2D Scannable QR Code PNG Generator
    if (reqUrl === '/api/v1/qr-image') {
        const searchParams = new URLSearchParams(urlParts[1] || '');
        const targetSession = sanitizeSessionId(searchParams.get('session'));
        const customOrigin = searchParams.get('origin');
        const customMobileUrl = searchParams.get('mobile_url');
        const protoHeader = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
        const reqHost = req.headers.host || '';
        const isLocalHost = !reqHost || reqHost.startsWith('localhost') || reqHost.startsWith('127.0.0.1');
        const baseOrigin = customOrigin || (isLocalHost ? `http://${LOCAL_IP}:${PORT}` : `${protoHeader}://${reqHost}`);
        const phoneUrl = (customMobileUrl && /^https?:\/\//i.test(customMobileUrl))
            ? customMobileUrl
            : `${baseOrigin}/mobile/?session=${encodeURIComponent(targetSession)}`;

        QRCode.toBuffer(phoneUrl, {
            width: 260,
            margin: 1,
            color: { dark: '#0f172a', light: '#ffffff' }
        }, (err, buffer) => {
            if (err) {
                res.writeHead(500);
                res.end('QR Generation Error');
                return;
            }
            res.writeHead(200, { 'Content-Type': 'image/png' });
            res.end(buffer);
        });
        return;
    }

    // 2. Network Info
    if (reqUrl === '/api/v1/network-info') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            local_ip: LOCAL_IP,
            port: PORT,
            mobile_url: `http://${LOCAL_IP}:${PORT}/mobile/?session=faculty-101`
        }));
        return;
    }

    // 3. Image Upload: Run Real Computer Vision & OCR Analysis on uploaded sheet
    if (req.method === 'POST' && reqUrl === '/api/v1/scan/upload') {
        (async () => {
            try {
                const rawBody = await readRequestBody(req, MAX_UPLOAD_BYTES);
                const scanId = nextScanId();
                const extracted = extractMultipartForm(rawBody, req.headers['content-type']);
                const targetSession = sanitizeSessionId(extracted.fields && extracted.fields.session_id);

                console.log(`\n📸 Analyzing uploaded booklet! Scan ID: ${scanId} (${extracted.buffer.length} bytes, session=${targetSession})`);

                // Persist uploaded file to disk safely inside sanitized directory
                try {
                    const uploadDir = path.join(BASE_DIR, 'data', 'uploads', targetSession);
                    fs.mkdirSync(uploadDir, { recursive: true });
                    fs.writeFileSync(path.join(uploadDir, `${scanId}.jpg`), extracted.buffer);
                } catch (e) {}

                const analysis = await analyzeAnswerSheet(extracted.buffer, scanId);
                const recognitionPayload = analysis.payload;

                // Store normalized preview image & real cell crops with high concurrent capacity
                uploadedImages.set(scanId, { buffer: analysis.previewBuffer, contentType: 'image/jpeg' });
                uploadedCrops.set(scanId, analysis.crops);
                while (uploadedImages.size > MAX_CACHED_SCANS) {
                    const oldestKey = uploadedImages.keys().next().value;
                    uploadedImages.delete(oldestKey);
                    uploadedCrops.delete(oldestKey);
                }

                lastScannedBySession.set(targetSession, recognitionPayload);

                const sentCount = broadcastToDesktopSession(targetSession, recognitionPayload);
                console.log(`⚡ Dispatched analyzed booklet to ${sentCount} Desktop panel(s) [${targetSession}] -> Reg: ${recognitionPayload.student_reg_no}, Sub: ${recognitionPayload.subject_code}, Marks: ${recognitionPayload.marks.length}`);

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    ...recognitionPayload,
                    review_status: recognitionPayload.status,
                    status: 'success',
                    message: 'Booklet analyzed and sent to Desktop Review Panel.'
                }));
            } catch (err) {
                console.error('Sheet analysis error:', err);
                const code = err.statusCode || 500;
                res.writeHead(code, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'error', message: err.message }));
            }
        })();
        return;
    }

    // 3b. Latest scanned booklet per session (strictly isolated across faculty)
    if (req.method === 'GET' && reqUrl === '/api/v1/scan/latest') {
        const searchParams = new URLSearchParams(urlParts[1] || '');
        const targetSession = sanitizeSessionId(searchParams.get('session'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(lastScannedBySession.get(targetSession) || {}));
        return;
    }

    // 3c. Serve real extracted ROI crop images (/api/v1/scan/:scanId/crop/:cropKey)
    const cropMatch = reqUrl.match(/^\/api\/v1\/scan\/([^/]+)\/crop\/([^/]+)$/);
    if (req.method === 'GET' && cropMatch) {
        const [, scanId, cropKey] = cropMatch;
        const cropsMap = uploadedCrops.get(scanId);
        if (cropsMap && cropsMap[cropKey]) {
            res.writeHead(200, { 'Content-Type': 'image/png' });
            res.end(cropsMap[cropKey]);
            return;
        }
        res.writeHead(404);
        res.end('Crop not found');
        return;
    }

    // 3d. Serve uploaded scan image for preview
    const imageMatch = reqUrl.match(/^\/api\/v1\/scan\/([^/]+)\/image$/);
    if (req.method === 'GET' && imageMatch) {
        const scanId = imageMatch[1];
        const imgObj = uploadedImages.get(scanId);
        if (imgObj && imgObj.buffer && imgObj.buffer.length > 0) {
            res.writeHead(200, { 'Content-Type': imgObj.contentType || 'image/jpeg' });
            res.end(imgObj.buffer);
            return;
        }
        res.writeHead(404);
        res.end('Image not found');
        return;
    }

    // 3c. HTTP Approve & Queue Endpoint (works from both Mobile & Desktop)
    if (req.method === 'POST' && reqUrl === '/api/v1/portal/approve') {
        (async () => {
            try {
                const bodyBuf = await readRequestBody(req, MAX_JSON_BYTES);
                const data = JSON.parse(bodyBuf.toString('utf8') || '{}');
                const targetSession = sanitizeSessionId(data.session_id);
                const entry = {
                    session_id: targetSession,
                    student_reg_no: String(data.student_reg_no || '').trim(),
                    subject_code: String(data.subject_code || '').trim(),
                    marks: Array.isArray(data.marks) ? data.marks : [],
                    total_marks: (Array.isArray(data.marks) ? data.marks : []).reduce((s, m) => s + (parseFloat(m.mark) || 0), 0),
                    timestamp: new Date().toISOString()
                };
                appendToApprovedQueue(targetSession, entry);
                console.log(`\n✅ Faculty APPROVED marks [${targetSession}] for student: ${entry.student_reg_no} (Total=${entry.total_marks})`);

                const eventObj = {
                    type: 'ENTRY_COMPLETED',
                    student_reg_no: entry.student_reg_no,
                    queue_length: (approvedQueuesBySession.get(targetSession) || []).length,
                    message: `Approved ${entry.student_reg_no} (${entry.total_marks} marks) — ready for portal entry / CSV export.`
                };
                broadcastToDesktopSession(targetSession, eventObj);
                const mWs = mobileSockets.get(targetSession);
                if (mWs && mWs.readyState === 1) mWs.send(JSON.stringify(eventObj));

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'success', ...entry, queue_length: eventObj.queue_length }));
            } catch (e) {
                res.writeHead(e.statusCode || 400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: e.message || 'Invalid JSON' }));
            }
        })();
        return;
    }

    // 3e. Approved Queue & Instant CSV Fallback Export
    if (req.method === 'GET' && reqUrl === '/api/v1/approved-queue') {
        const searchParams = new URLSearchParams(urlParts[1] || '');
        const targetSession = sanitizeSessionId(searchParams.get('session'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ session_id: targetSession, entries: approvedQueuesBySession.get(targetSession) || [] }));
        return;
    }

    if (req.method === 'GET' && reqUrl === '/api/v1/export/csv') {
        const searchParams = new URLSearchParams(urlParts[1] || '');
        const targetSession = sanitizeSessionId(searchParams.get('session'));
        const entries = approvedQueuesBySession.get(targetSession) || [];
        const qCols = ['Q1','Q2','Q3','Q4','Q5','Q6','Q7a','Q7b','Q8a','Q8b','Q9a','Q9b','Q10a','Q10b','Q11a','Q11b','Q12a','Q12b'];
        const headers = ['Register_Number', 'Subject_Code', ...qCols, 'Sec_A', 'Sec_B', 'Sec_C', 'Grand_Total', 'Approved_Timestamp'];
        const csvLines = [headers.join(',')];
        for (const e of entries) {
            const map = {};
            let secA = 0, secB = 0, secC = 0;
            for (const m of (e.marks || [])) {
                if (m.mark !== '' && m.mark !== null && m.mark !== undefined) {
                    const v = parseFloat(m.mark) || 0;
                    map[m.question_no] = v;
                    if (m.section === 'A') secA += v;
                    else if (m.section === 'B') secB += v;
                    else if (m.section === 'C') secC += v;
                }
            }
            const row = [
                `"${(e.student_reg_no || '').replace(/"/g, '""')}"`,
                `"${(e.subject_code || '').replace(/"/g, '""')}"`,
                ...qCols.map(q => (map[q] !== undefined ? map[q] : '')),
                secA, secB, secC, secA + secB + secC,
                `"${e.timestamp || ''}"`
            ];
            csvLines.push(row.join(','));
        }
        res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="smartscan_${targetSession}_${Date.now()}.csv"`
        });
        res.end(csvLines.join('\r\n'));
        return;
    }

    // 4a. Interactive Managed Browser Routes (Open External Portal / NetKampuss, Navigate, Learning Mode, Live Entry)
    if (req.method === 'POST' && reqUrl === '/api/v1/browser/open') {
        (async () => {
            try {
                const bodyBuf = await readRequestBody(req, MAX_JSON_BYTES);
                const data = JSON.parse(bodyBuf.toString('utf8') || '{}');
                const sid = sanitizeSessionId(data.session_id);
                const summary = await managedBrowser.openSession(sid, data.url);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'success', ...summary }));
            } catch (err) {
                res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'error', message: err.message }));
            }
        })();
        return;
    }

    if (req.method === 'POST' && reqUrl === '/api/v1/browser/navigate') {
        (async () => {
            try {
                const bodyBuf = await readRequestBody(req, MAX_JSON_BYTES);
                const data = JSON.parse(bodyBuf.toString('utf8') || '{}');
                const sid = sanitizeSessionId(data.session_id);
                if (data.action === 'close') {
                    await managedBrowser.closeSession(sid);
                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ status: 'closed' }));
                    return;
                }
                const summary = await managedBrowser.navigate(sid, data.action, data.url);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'success', ...summary }));
            } catch (err) {
                res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'error', message: err.message }));
            }
        })();
        return;
    }

    if (req.method === 'GET' && reqUrl === '/api/v1/browser/learning-mode') {
        const searchParams = new URLSearchParams(urlParts[1] || '');
        const sid = sanitizeSessionId(searchParams.get('session'));
        managedBrowser.analyzeLearningMode(sid)
            .then(analysis => {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'success', ...analysis }));
            })
            .catch(err => {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'error', message: err.message }));
            });
        return;
    }

    if (req.method === 'POST' && reqUrl === '/api/v1/browser/save-config') {
        (async () => {
            try {
                const bodyBuf = await readRequestBody(req, MAX_JSON_BYTES);
                const data = JSON.parse(bodyBuf.toString('utf8') || '{}');
                const saved = saveVerifiedPortalConfig(data.url, data.mapping || {});
                const sid = sanitizeSessionId(data.session_id);
                managedBrowser.inspectPageState(sid);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'success', config: saved }));
            } catch (err) {
                res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'error', message: err.message }));
            }
        })();
        return;
    }

    if (req.method === 'POST' && reqUrl === '/api/v1/browser/enter-marks') {
        (async () => {
            try {
                const bodyBuf = await readRequestBody(req, MAX_JSON_BYTES);
                const data = JSON.parse(bodyBuf.toString('utf8') || '{}');
                const sid = sanitizeSessionId(data.session_id);
                const result = await managedBrowser.enterMarksInActivePage(sid, {
                    studentRegNo: data.student_reg_no,
                    marks: data.marks || [],
                    confirmSave: data.confirm_save === true
                });
                const runId = nextRunId('pw_live_');
                if (result.screenshotBuffer) {
                    playwrightScreenshots.set(runId, result.screenshotBuffer);
                    while (playwrightScreenshots.size > MAX_PW_SHOTS) {
                        const oldest = playwrightScreenshots.keys().next().value;
                        playwrightScreenshots.delete(oldest);
                    }
                }
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    run_id: runId,
                    success: result.success,
                    detected_layout: result.detected_layout,
                    student_reg_no: result.student_reg_no,
                    fields_filled: result.fields_filled,
                    read_back_verified: result.read_back_verified,
                    discrepancies: result.discrepancies,
                    save_triggered: result.save_triggered,
                    duration_ms: result.duration_ms,
                    logs: result.logs,
                    screenshot_url: `/api/v1/playwright/screenshot/${runId}`
                }));
            } catch (err) {
                res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: false, error: err.message }));
            }
        })();
        return;
    }

    // 4. Portal Live Sync (Session-Isolated)
    if (reqUrl === '/api/v1/portal/latest-entry') {
        const searchParams = new URLSearchParams(urlParts[1] || '');
        const targetSession = sanitizeSessionId(searchParams.get('session'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(approvedEntriesBySession.get(targetSession) || {}));
        return;
    }

    // 4b. Real Playwright Browser Automation Execution
    if (req.method === 'POST' && reqUrl === '/api/v1/playwright/execute') {
        (async () => {
            try {
                const bodyBuf = await readRequestBody(req, MAX_JSON_BYTES);
                const data = JSON.parse(bodyBuf.toString('utf8') || '{}');
                const portalPath = data.portal_path || '/test-portal-a/';
                const portalUrl = portalPath.startsWith('http')
                    ? portalPath
                    : `http://127.0.0.1:${PORT}${portalPath}`;

                console.log(`\n🤖 Executing Playwright Chrome Automation -> ${portalUrl} for ${data.student_reg_no}`);
                const result = await runPlaywrightMarksEntry({
                    portalUrl,
                    studentRegNo: data.student_reg_no || '2426J1546',
                    subjectCode: data.subject_code || '53B',
                    marks: data.marks || [],
                    confirmSave: data.confirm_save !== false
                });

                const runId = nextRunId('pw_');
                if (result.screenshotBuffer) {
                    playwrightScreenshots.set(runId, result.screenshotBuffer);
                    while (playwrightScreenshots.size > MAX_PW_SHOTS) {
                        const oldest = playwrightScreenshots.keys().next().value;
                        playwrightScreenshots.delete(oldest);
                    }
                }

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    run_id: runId,
                    success: result.success,
                    detected_layout: result.detected_layout,
                    student_reg_no: result.student_reg_no,
                    fields_filled: result.fields_filled,
                    read_back_verified: result.read_back_verified,
                    discrepancies: result.discrepancies,
                    save_triggered: result.save_triggered,
                    save_confirmed: result.save_confirmed,
                    duration_ms: result.duration_ms,
                    logs: result.logs,
                    screenshot_url: `/api/v1/playwright/screenshot/${runId}`
                }));
            } catch (err) {
                console.error('Playwright execution error:', err);
                res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: false, error: err.message }));
            }
        })();
        return;
    }

    // 4c. Serve Playwright Verification Screenshot
    const pwShotMatch = reqUrl.match(/^\/api\/v1\/playwright\/screenshot\/([^/]+)$/);
    if (req.method === 'GET' && pwShotMatch) {
        const buf = playwrightScreenshots.get(pwShotMatch[1]);
        if (buf) {
            res.writeHead(200, { 'Content-Type': 'image/png' });
            res.end(buf);
            return;
        }
        res.writeHead(404);
        res.end('Screenshot not found');
        return;
    }

    const distDir = path.join(BASE_DIR, 'frontend', 'dist');
    const distIndex = path.join(distDir, 'index.html');
    const distMobile = path.join(distDir, 'mobile.html');
    const hasReactBuild = fs.existsSync(distIndex) && fs.existsSync(distMobile);

    // 5. Clean Scanner-First Startup Entry (serves built React Vite UI when available)
    if (reqUrl === '/' || reqUrl === '/index.html') {
        const entryPath = hasReactBuild ? distIndex : path.join(BASE_DIR, 'frontend', 'desktop', 'panel.html');
        if (fs.existsSync(entryPath)) {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            fs.createReadStream(entryPath).pipe(res);
            return;
        }
        res.writeHead(302, { Location: '/desktop/' });
        res.end();
        return;
    }

    // Redirect directory paths without trailing slash (preserving query parameters)
    const dirRoutes = ['/mobile', '/desktop', '/test-portal-a', '/test-portal-b', '/test-portal-c', '/test-portal-d', '/test-portal-e'];
    if (dirRoutes.includes(reqUrl)) {
        const qs = urlParts[1] ? `?${urlParts[1]}` : '';
        res.writeHead(302, { Location: `${reqUrl}/${qs}` });
        res.end();
        return;
    }

    // Static files
    let filePath = '';
    if (hasReactBuild && reqUrl.startsWith('/assets/')) {
        let sub = reqUrl.replace('/assets/', '');
        filePath = path.join(distDir, 'assets', sub);
    } else if (hasReactBuild && (reqUrl === '/mobile/' || reqUrl === '/mobile/index.html')) {
        filePath = distMobile;
    } else if (hasReactBuild && (reqUrl === '/desktop/' || reqUrl === '/desktop/panel.html' || reqUrl === '/desktop/index.html')) {
        filePath = distIndex;
    } else if (reqUrl.startsWith('/mobile/')) {
        let sub = reqUrl.replace('/mobile/', '');
        filePath = path.join(BASE_DIR, 'frontend', 'mobile', sub || 'index.html');
    } else if (reqUrl.startsWith('/desktop/')) {
        let sub = reqUrl.replace('/desktop/', '');
        filePath = path.join(BASE_DIR, 'frontend', 'desktop', sub || 'panel.html');
    } else if (reqUrl.startsWith('/test-portal-a/')) {
        let sub = reqUrl.replace('/test-portal-a/', '');
        filePath = path.join(BASE_DIR, 'testing_portals', 'portal_a', sub || 'index.html');
    } else if (reqUrl.startsWith('/test-portal-b/')) {
        let sub = reqUrl.replace('/test-portal-b/', '');
        filePath = path.join(BASE_DIR, 'testing_portals', 'portal_b', sub || 'index.html');
    } else if (reqUrl.startsWith('/test-portal-c/')) {
        let sub = reqUrl.replace('/test-portal-c/', '');
        filePath = path.join(BASE_DIR, 'testing_portals', 'portal_c', sub || 'index.html');
    } else if (reqUrl.startsWith('/test-portal-d/')) {
        let sub = reqUrl.replace('/test-portal-d/', '');
        filePath = path.join(BASE_DIR, 'testing_portals', 'portal_d', sub || 'index.html');
    } else if (reqUrl.startsWith('/test-portal-e/')) {
        let sub = reqUrl.replace('/test-portal-e/', '');
        filePath = path.join(BASE_DIR, 'testing_portals', 'portal_e', sub || 'index.html');
    } else {
        filePath = path.join(BASE_DIR, reqUrl);
    }

    const resolvedPath = path.resolve(filePath);
    const resolvedBase = path.resolve(BASE_DIR);
    if (!resolvedPath.startsWith(resolvedBase)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden');
        return;
    }

    if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
        const ext = path.extname(resolvedPath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': contentType });
        fs.createReadStream(resolvedPath).pipe(res);
    } else {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found: ' + reqUrl);
    }
});

const wss = new WebSocketServer({ server });

// Keepalive ping every 25s prevents college Wi-Fi / proxy timeouts from dropping active faculty sessions
const wsHeartbeat = setInterval(() => {
    wss.clients.forEach((client) => {
        if (client.isAlive === false) {
            try { client.terminate(); } catch (e) {}
            return;
        }
        client.isAlive = false;
        try { client.ping(); } catch (e) {}
    });
}, 25000);
if (wsHeartbeat.unref) wsHeartbeat.unref();

wss.on('connection', (ws, req) => {
    const url = req.url || '';
    let sessionId = 'faculty-101';
    let isDesktop = false;
    let isMobile = false;

    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => {});

    if (url.includes('/ws/desktop/')) {
        sessionId = sanitizeSessionId(url.split('/ws/desktop/')[1].split('?')[0]);
        if (!desktopSockets.has(sessionId)) desktopSockets.set(sessionId, new Set());
        desktopSockets.get(sessionId).add(ws);
        isDesktop = true;
        console.log(`💻 Desktop Review Panel connected: ${sessionId} (tabs: ${desktopSockets.get(sessionId).size})`);

        ws.send(JSON.stringify({
            type: 'DESKTOP_CONNECTED',
            session_id: sessionId
        }));

        const mobileWs = mobileSockets.get(sessionId);
        if (mobileWs && mobileWs.readyState === 1) {
            ws.send(JSON.stringify({
                type: 'MOBILE_PAIRED',
                session_id: sessionId
            }));
        }
    } else if (url.includes('/ws/mobile/')) {
        sessionId = sanitizeSessionId(url.split('/ws/mobile/')[1].split('?')[0]);
        const prevMobile = mobileSockets.get(sessionId);
        mobileSockets.set(sessionId, ws);
        if (prevMobile && prevMobile !== ws && prevMobile.readyState === 1) {
            try { prevMobile.close(1000, 'Replaced by newer mobile connection'); } catch (e) {}
        }
        isMobile = true;
        console.log(`📱 Mobile scanner paired: ${sessionId}`);

        broadcastToDesktopSession(sessionId, {
            type: 'MOBILE_PAIRED',
            session_id: sessionId
        });

        ws.send(JSON.stringify({
            type: 'PAIRING_SUCCESSFUL',
            session_id: sessionId
        }));
    }

    ws.on('message', (msg) => {
        try {
            const data = JSON.parse(msg.toString());
            if (data.type === 'BROWSER_INPUT') {
                managedBrowser.dispatchInput(sessionId, data);
                return;
            }
            if (data.type === 'ENTER_APPROVED_MARKS') {
                console.log(`\n✅ Faculty APPROVED marks [${sessionId}] for student: ${data.student_reg_no}!`);
                const entry = {
                    session_id: sessionId,
                    student_reg_no: data.student_reg_no,
                    subject_code: data.subject_code || '',
                    marks: data.marks || [],
                    total_marks: (data.marks || []).reduce((s, m) => s + (parseFloat(m.mark) || 0), 0),
                    timestamp: new Date().toISOString()
                };
                appendToApprovedQueue(sessionId, entry);

                ws.send(JSON.stringify({
                    type: 'ENTRY_COMPLETED',
                    student_reg_no: data.student_reg_no,
                    queue_length: (approvedQueuesBySession.get(sessionId) || []).length,
                    message: `Approved ${data.student_reg_no} (${entry.total_marks} marks)!`
                }));
            }
        } catch (e) {
            console.error('WebSocket error:', e);
        }
    });

    ws.on('close', () => {
        if (isDesktop) {
            const set = desktopSockets.get(sessionId);
            if (set) {
                set.delete(ws);
                if (set.size === 0) desktopSockets.delete(sessionId);
            }
        }
        if (isMobile) {
            if (mobileSockets.get(sessionId) === ws) {
                mobileSockets.delete(sessionId);
                broadcastToDesktopSession(sessionId, { type: 'MOBILE_DISCONNECTED' });
            }
        }
    });
});

async function shutdownGracefully() {
    await managedBrowser.closeAllSessions().catch(() => {});
    process.exit(0);
}

process.on('SIGINT', shutdownGracefully);
process.on('SIGTERM', shutdownGracefully);

server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n======================================================`);
    console.log(`⚡ SmartScan Server Ready (Multi-Faculty + Extension ZIP)`);
    console.log(`👉 Open SmartScan:  http://localhost:${PORT}/`);
    console.log(`🧩 Extension ZIP:   http://localhost:${PORT}/api/v1/extension/download`);
    console.log(`📱 Mobile URL:      http://${LOCAL_IP}:${PORT}/mobile/?session=faculty-101`);
    console.log(`======================================================\n`);
});
