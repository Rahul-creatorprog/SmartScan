/**
 * SmartScan Real-Time Computer Vision, OMR & CNN Sheet Analyzer
 * - Adaptive 2D local illumination normalization (works across shadows, desk lighting & camera tilt)
 * - Self-calibrating double-wall OMR box alignment + 36-row boundary detector (9-digit RegNo + 3-char SubCode)
 * - Automatic KPR booklet layout classification:
 *     * KPR_CO_GRID (Format 1: CO1..CO5 rows across Q1..Q12b)
 *     * KPR_QROW_SPLIT (Format 2: 1..10 question rows + Section Totals + Grand Total + Right CO table)
 * - Perspective-aware slanted-parallelogram cell extraction (supports Red, Blue & Black examiner ink)
 * - Local ONNX MNIST Convolutional Neural Network (models/mnist-12.onnx) + loop/stroke check
 * - Question Paper Code & handwritten totals cross-verification warnings
 */

const path = require('path');
const sharp = require('sharp');
const ort = require('onnxruntime-node');
const { createWorker } = require('tesseract.js');

const KPR_COLS = [
    { key: 'Q1',   section: 'A', max: 1.0 },
    { key: 'Q2',   section: 'A', max: 1.0 },
    { key: 'Q3',   section: 'A', max: 1.0 },
    { key: 'Q4',   section: 'A', max: 1.0 },
    { key: 'Q5',   section: 'A', max: 1.0 },
    { key: 'Q6',   section: 'A', max: 1.0 },
    { key: 'Q7a',  section: 'B', max: 5.0 },
    { key: 'Q7b',  section: 'B', max: 5.0 },
    { key: 'Q8a',  section: 'B', max: 5.0 },
    { key: 'Q8b',  section: 'B', max: 5.0 },
    { key: 'Q9a',  section: 'B', max: 5.0 },
    { key: 'Q9b',  section: 'B', max: 5.0 },
    { key: 'Q10a', section: 'C', max: 8.0 },
    { key: 'Q10b', section: 'C', max: 8.0 },
    { key: 'Q11a', section: 'C', max: 8.0 },
    { key: 'Q11b', section: 'C', max: 8.0 },
    { key: 'Q12a', section: 'C', max: 8.0 },
    { key: 'Q12b', section: 'C', max: 8.0 }
];

let sharedWorkerPromise = null;
let ocrMutex = Promise.resolve();

async function getOcrWorker() {
    if (!sharedWorkerPromise) {
        sharedWorkerPromise = createWorker('eng').catch(err => {
            sharedWorkerPromise = null;
            throw err;
        });
    }
    return sharedWorkerPromise;
}

/**
 * Serializes Tesseract worker calls across concurrent faculty uploads so parameters
 * and WASM state never interleave.
 */
function withOcrLock(task) {
    const run = ocrMutex.then(task, task);
    ocrMutex = run.catch(() => {});
    return run;
}

const MAX_CONCURRENT_SCANS = 2;
let activeScans = 0;
const scanWaitQueue = [];

/**
 * Bounded concurrency queue for heavy image preprocessing + CNN + OCR jobs.
 * Prevents CPU/RAM exhaustion when dozens of faculty scan at the exact same moment.
 */
function withAnalysisSlot(task) {
    return new Promise((resolve, reject) => {
        const exec = async () => {
            activeScans++;
            try {
                resolve(await task());
            } catch (err) {
                reject(err);
            } finally {
                activeScans--;
                if (scanWaitQueue.length > 0) {
                    const next = scanWaitQueue.shift();
                    next();
                }
            }
        };
        if (activeScans < MAX_CONCURRENT_SCANS) exec();
        else scanWaitQueue.push(exec);
    });
}

let sharedCnnPromise = null;
async function getMnistSession() {
    if (!sharedCnnPromise) {
        const modelPath = path.join(__dirname, 'models', 'mnist-12.onnx');
        sharedCnnPromise = ort.InferenceSession.create(modelPath).catch(err => {
            sharedCnnPromise = null;
            throw err;
        });
    }
    return sharedCnnPromise;
}

/**
 * Computes fast O(1) integral-image local darkness map (mean - pixel) so shadows & uneven desk lighting vanish.
 */
function computeLocalMaps(data, W, H, rad = 16) {
    const lum = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) {
        lum[i] = (data[i * 3] + data[i * 3 + 1] + data[i * 3 + 2]) / 3;
    }
    const integ = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) {
        let rowSum = 0;
        for (let x = 0; x < W; x++) {
            rowSum += lum[y * W + x];
            integ[(y + 1) * (W + 1) + (x + 1)] = integ[y * (W + 1) + (x + 1)] + rowSum;
        }
    }
    const localDark = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
        const y1 = Math.max(0, y - rad), y2 = Math.min(H - 1, y + rad);
        for (let x = 0; x < W; x++) {
            const x1 = Math.max(0, x - rad), x2 = Math.min(W - 1, x + rad);
            const area = (x2 - x1 + 1) * (y2 - y1 + 1);
            const mean = (
                integ[(y2 + 1) * (W + 1) + (x2 + 1)] -
                integ[y1 * (W + 1) + (x2 + 1)] -
                integ[(y2 + 1) * (W + 1) + x1] +
                integ[y1 * (W + 1) + x1]
            ) / area;
            localDark[y * W + x] = Math.max(0, mean - lum[y * W + x]);
        }
    }
    return { lum, localDark };
}

/**
 * Self-calibrating double-wall OMR decoder (handles tilted perspective, cropped top/right edges & multiple booklet scales).
 */
function decodeOMRRobust(localDark, W, H) {
    const yMid = H * 0.32;
    const candWalls = [];
    for (let x = Math.floor(W * 0.50); x < Math.floor(W * 0.96); x++) {
        let bestC = 0, bestS = 0;
        for (let sl = -0.15; sl <= 0.15; sl += 0.01) {
            let cnt = 0, tot = 0;
            for (let y = Math.floor(H * 0.15); y < Math.floor(H * 0.48); y += 2) {
                const xx = Math.round(x + sl * (y - yMid));
                if (xx >= 1 && xx < W - 1) {
                    tot++;
                    if (localDark[y * W + xx] > 9 || localDark[y * W + (xx - 1)] > 9 || localDark[y * W + (xx + 1)] > 9) cnt++;
                }
            }
            const cov = cnt / Math.max(1, tot);
            if (cov > bestC) { bestC = cov; bestS = sl; }
        }
        if (bestC > 0.45) {
            if (!candWalls.length || x - candWalls[candWalls.length - 1].x > 5) candWalls.push({ x, cov: bestC, slope: bestS });
            else if (bestC > candWalls[candWalls.length - 1].cov) candWalls[candWalls.length - 1] = { x, cov: bestC, slope: bestS };
        }
    }

    let regR = null, subL = null, bestPairScore = 0;
    for (let i = 0; i < candWalls.length - 1; i++) {
        for (let j = i + 1; j < candWalls.length; j++) {
            const a = candWalls[i], b = candWalls[j];
            const gap = b.x - a.x;
            if (gap >= 5 && gap <= 18 && a.x >= W * 0.70 && a.x <= W * 0.91) {
                const sc = a.cov + b.cov;
                if (sc > bestPairScore) { bestPairScore = sc; regR = a; subL = b; }
            }
        }
    }

    let regL = null, bestLScore = 0;
    const leftCands = candWalls.filter(
        w => w.x >= W * 0.52 && w.x <= W * 0.69 && (!regR || ((regR.x - w.x) >= 140 && (regR.x - w.x) <= 310))
    );
    for (const w of leftCands) {
        const hasLeftPair = leftCands.some(p => (w.x - p.x) >= 5 && (w.x - p.x) <= 18);
        const sc = w.cov + (hasLeftPair ? 0.35 : 0);
        if (sc > bestLScore) { bestLScore = sc; regL = w; }
    }
    if (!regL || !regR || !subL) return null;

    const regW = regR.x - regL.x;
    const xM = (regL.x + regR.x) / 2;

    const perpH = -0.5 * (regL.slope + regR.slope);
    let omrHSl = perpH;
    let bestTopHS = 0;
    for (let sl = perpH - 0.09; sl <= perpH + 0.09; sl += 0.005) {
        let sum = 0;
        for (let y = Math.floor(H * 0.08); y < Math.floor(H * 0.25); y += 2) {
            let cnt = 0, tot = 0;
            for (let x = regL.x + 8; x < regR.x - 8; x += 2) {
                const yy = Math.round(y + sl * (x - xM));
                if (yy >= 1 && yy < H - 1) {
                    tot++;
                    if (localDark[yy * W + x] > 9 || localDark[(yy - 1) * W + x] > 9 || localDark[(yy + 1) * W + x] > 9) cnt++;
                }
            }
            const cov = cnt / Math.max(1, tot);
            if (cov > 0.58) sum += cov;
        }
        if (sum > bestTopHS) { bestTopHS = sum; omrHSl = sl; }
    }

    const colCenterX = (isSub, col, y) => {
        const xl = regL.x + regL.slope * (y - yMid);
        const xr = regR.x + regR.slope * (y - yMid);
        const bw = xr - xl;
        if (!isSub) return xl + bw * (0.10 + col * 0.10);
        const sl = subL.x + subL.slope * (y - yMid);
        return sl + bw * (0.115 + col * 0.108);
    };

    const rFill = Math.max(3, Math.round(regW * 0.025));
    function diskScore(cx, cy) {
        let darkPts = 0, tot = 0, sumDark = 0;
        for (let dy = -rFill; dy <= rFill; dy++) {
            for (let dx = -rFill; dx <= rFill; dx++) {
                if (dx * dx + dy * dy <= rFill * rFill) {
                    const px = Math.round(cx + dx), py = Math.round(cy + dy);
                    if (px >= 0 && px < W && py >= 0 && py < H) {
                        tot++;
                        const d = localDark[py * W + px];
                        sumDark += d;
                        if (d > 30) darkPts++;
                    }
                }
            }
        }
        return { fillRatio: darkPts / Math.max(1, tot), avgDark: sumDark / Math.max(1, tot) };
    }

    const hasCircleCol = new Float32Array(H);
    const hasOuterCol = new Float32Array(H);
    for (let y = Math.floor(H * 0.07); y < Math.floor(H * 0.63); y++) {
        let outRing = 0, inRing = 0;
        for (let c = 0; c < 9; c++) {
            const cx = colCenterX(false, c, y);
            const yy = Math.round(y + omrHSl * (cx - regL.x));
            let ringHits = 0;
            for (let dx = -rFill - 1; dx <= rFill + 1; dx++) {
                const px = Math.round(cx + dx);
                if (px >= 0 && px < W && yy >= 0 && yy < H && localDark[yy * W + px] > 3.5) ringHits++;
            }
            const hasInk = ringHits >= 2 ? 1 : 0;
            if (c >= 2 && c <= 5) inRing += hasInk;
            else outRing += hasInk;
        }
        hasOuterCol[y] = outRing / 5;
        hasCircleCol[y] = inRing / 4;
    }

    const smoothOut = new Float32Array(H);
    const smoothIn = new Float32Array(H);
    for (let y = 5; y < H - 5; y++) {
        let so = 0, si = 0;
        for (let k = -4; k <= 4; k++) { so += hasOuterCol[y + k]; si += hasCircleCol[y + k]; }
        smoothOut[y] = so / 9;
        smoothIn[y] = si / 9;
    }

    const pMin = Math.min(regW * 0.062, H * 0.0075), pMax = Math.max(regW * 0.108, H * 0.0108);
    let gridR0 = Math.floor(H * 0.16), gridP = regW * 0.0695, bestMatch = -1e9;

    for (let pTry = pMin; pTry <= pMax; pTry += 0.25) {
        const yMax0 = Math.floor(H * 0.63 - 36 * pTry);
        for (let y0Try = Math.floor(H * 0.10); y0Try <= yMax0; y0Try += 1.5) {
            let score = 0;
            const yAbove = Math.round(y0Try - 1.2 * pTry);
            score -= (smoothOut[yAbove] + smoothIn[yAbove]) * 2.5;
            for (let r = 0; r < 10; r++) {
                const yr = Math.round(y0Try + r * pTry);
                score += smoothOut[yr] * 1.4 + smoothIn[yr] * 0.8;
            }
            for (let r = 10; r < 36; r++) {
                const yr = Math.round(y0Try + r * pTry);
                score += (smoothIn[yr] * 0.9 - smoothOut[yr] * 1.8);
            }
            const yAfterZ = Math.min(H - 6, Math.round(y0Try + 36.8 * pTry));
            score -= smoothIn[yAfterZ] * 3.0;
            if (score > bestMatch) { bestMatch = score; gridR0 = y0Try; gridP = pTry; }
        }
    }

    const findColBubble = (isSub, col, allowAlpha) => {
        const minY = Math.max(Math.floor(H * 0.08), Math.floor(gridR0 - 0.65 * gridP));
        const maxY = Math.min(Math.floor(H * 0.58), Math.floor(gridR0 + (allowAlpha ? 36.2 : 9.8) * gridP));
        const hits = [];
        for (let y = minY; y <= maxY; y++) {
            const cx = colCenterX(isSub, col, y);
            const yy = Math.round(y + omrHSl * (cx - regL.x));
            const ds = diskScore(cx, yy);
            if (ds.fillRatio >= 0.78 && ds.avgDark >= 42) hits.push({ y, cx, yy, ...ds });
        }
        const peaks = [];
        for (const h of hits) {
            if (!peaks.length || h.y - peaks[peaks.length - 1].y > 7) {
                peaks.push({ y: h.y, cx: h.cx, yy: h.yy, maxFill: h.fillRatio, avgDark: h.avgDark, wSum: h.y * h.avgDark, wTot: h.avgDark });
            } else {
                const p = peaks[peaks.length - 1];
                p.wSum += h.y * h.avgDark; p.wTot += h.avgDark; p.y = p.wSum / p.wTot;
                p.yy = p.y + omrHSl * (p.cx - regL.x);
                if (h.fillRatio > p.maxFill) p.maxFill = h.fillRatio;
                if (h.avgDark > p.avgDark) p.avgDark = h.avgDark;
            }
        }
        if (!peaks.length) return { best: null, ambiguous: true };
        peaks.sort((a, b) => (b.maxFill * 100 + b.avgDark) - (a.maxFill * 100 + a.avgDark));
        const ambiguous = peaks.length > 1 && peaks[1].maxFill >= 0.78 && Math.abs(peaks[1].y - peaks[0].y) > gridP * 0.6;
        return { best: peaks[0], ambiguous };
    };

    const regRes = [];
    for (let c = 0; c < 9; c++) regRes.push(findColBubble(false, c, c >= 2 && c <= 5));
    const subRes = [];
    for (let c = 0; c < 3; c++) subRes.push(findColBubble(true, c, c >= 1));

    const regPeaks = regRes.map(r => r.best);
    const subPeaks = subRes.map(r => r.best);

    const yValuesDigit = [];
    regPeaks.forEach((p, c) => { if (p && c !== 4) yValuesDigit.push(p.y); });
    if (subPeaks[0]) yValuesDigit.push(subPeaks[0].y);
    if (subPeaks[1] && subPeaks[1].y < gridR0 + 9.8 * gridP) yValuesDigit.push(subPeaks[1].y);
    const col4Y = regPeaks[4] ? regPeaks[4].y : null;

    let bestR0 = gridR0, bestP = gridP, bestErr = 1e9;
    for (let pTry = gridP * 0.96; pTry <= gridP * 1.04; pTry += 0.08) {
        for (let r0Try = gridR0 - 1.25 * gridP; r0Try <= gridR0 + 1.25 * gridP; r0Try += 0.35) {
            let err = 0;
            for (const py of yValuesDigit) {
                const idx = Math.round((py - r0Try) / pTry);
                if (idx < 0 || idx > 9) { err += 60; continue; }
                err += Math.abs((py - r0Try) - idx * pTry);
            }
            if (col4Y && col4Y > r0Try + 9.5 * pTry) {
                const rawRow = (col4Y - r0Try) / pTry;
                err += Math.abs(rawRow - Math.round(rawRow)) * pTry;
            }
            const sR0 = smoothOut[Math.max(5, Math.min(H - 6, Math.round(r0Try)))] || 0;
            const sR9 = smoothOut[Math.max(5, Math.min(H - 6, Math.round(r0Try + 9 * gridP)))] || 0;
            const sRm1 = smoothOut[Math.max(5, Math.min(H - 6, Math.round(r0Try - 1.2 * gridP)))] || 0;
            const sR10 = smoothOut[Math.max(5, Math.min(H - 6, Math.round(r0Try + 10.6 * gridP)))] || 0;
            const boundBonus = (sR0 + sR9 - sRm1 - sR10) * 10.0;
            err += Math.abs(r0Try - gridR0) * 0.05 + Math.abs(pTry - gridP) * 0.8 - boundBonus;
            if (err < bestErr) { bestErr = err; bestR0 = r0Try; bestP = pTry; }
        }
    }

    const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const decodePeak = (p) => {
        if (!p) return null;
        const idx = Math.round((p.y - bestR0) / bestP);
        return chars[Math.max(0, Math.min(35, idx))];
    };

    let subChar2 = null;
    if (subPeaks[2]) {
        const s0 = subPeaks[0], s1 = subPeaks[1], s2 = subPeaks[2];
        let localR0 = bestR0;
        if (s1 && s1.y < bestR0 + 9.8 * bestP) {
            const idx1 = Math.round((s1.y - bestR0) / bestP);
            localR0 = s1.yy - idx1 * bestP;
        } else if (s0) {
            const idx0 = Math.round((s0.y - bestR0) / bestP);
            localR0 = s0.yy - idx0 * bestP;
        }
        const localTiltShift = (s1 && s2) ? omrHSl * (s2.cx - s1.cx) * 0.4 : 0;
        const idx2 = Math.round((s2.yy - (localR0 + localTiltShift)) / (bestP * 0.945));
        subChar2 = letters[Math.max(0, Math.min(25, idx2))];
    }

    const regDecoded = regPeaks.map(p => decodePeak(p));
    const missingReg = regDecoded.filter(c => c === null).length;
    const ambReg = regRes.filter(r => r.ambiguous).length;
    const regNo = missingReg <= 2 ? regDecoded.map(c => c || '?').join('') : null;

    const subChars = [decodePeak(subPeaks[0]), decodePeak(subPeaks[1]), subChar2];
    const subjectCode = subChars.every(c => c !== null) ? subChars.join('') : null;

    const headerBounds = {
        left: Math.max(0, Math.floor(regL.x - 16)),
        top: Math.max(0, Math.floor(bestR0 - bestP * 4.2)),
        width: Math.min(W - Math.max(0, Math.floor(regL.x - 16)), Math.round(regW * 1.55)),
        height: Math.round(bestP * 4.5)
    };

    const regConf = regNo
        ? (missingReg === 0 && ambReg === 0 ? 0.96 : 0.72)
        : 0.35;

    return {
        regNo,
        subjectCode,
        regConf,
        ambiguousCols: regRes.map((r, i) => r.ambiguous ? i + 1 : null).filter(Boolean),
        headerBounds
    };
}

/**
 * Dynamic Perspective-Aware Marks Table Extractor supporting both Format 1 (CO-GRID) & Format 2 (QROW-SPLIT).
 */
async function extractMarksTable(cnnSession, data, localDark, W, H, scanId) {
    const xProbeStart = Math.floor(W * 0.16), xProbeEnd = Math.floor(W * 0.56);
    const xProbeMid = (xProbeStart + xProbeEnd) / 2;
    let botHSlope = 0, bestParallel = 0;
    for (let sl = -0.18; sl <= 0.18; sl += 0.008) {
        const covs = [];
        for (let y = Math.floor(H * 0.50); y < Math.floor(H * 0.93); y += 3) {
            let cnt = 0, tot = 0;
            for (let x = xProbeStart; x < xProbeEnd; x += 2) {
                const yy = Math.round(y + sl * (x - xProbeMid));
                if (yy >= 1 && yy < H - 1) {
                    tot++;
                    if (localDark[yy * W + x] > 9 || localDark[(yy - 1) * W + x] > 9 || localDark[(yy + 1) * W + x] > 9) cnt++;
                }
            }
            covs.push(cnt / Math.max(1, tot));
        }
        covs.sort((a, b) => b - a);
        const sum = covs.slice(0, 12).reduce((a, b) => a + b, 0);
        if (sum > bestParallel) { bestParallel = sum; botHSlope = sl; }
    }

    const hRows = [];
    for (let y = Math.floor(H * 0.49); y < Math.floor(H * 0.94); y++) {
        let bestC = 0, bestSl = botHSlope;
        for (let sl = botHSlope - 0.045; sl <= botHSlope + 0.045; sl += 0.008) {
            let cnt = 0, tot = 0;
            for (let x = xProbeStart; x < xProbeEnd; x += 2) {
                const yy = Math.round(y + sl * (x - xProbeMid));
                if (yy >= 1 && yy < H - 1) {
                    tot++;
                    if (localDark[yy * W + x] > 9 || localDark[(yy - 1) * W + x] > 9 || localDark[(yy + 1) * W + x] > 9) cnt++;
                }
            }
            const cov = cnt / Math.max(1, tot);
            if (cov > bestC) { bestC = cov; bestSl = sl; }
        }
        if (bestC > 0.56) {
            if (!hRows.length || y - hRows[hRows.length - 1].y > 10) {
                hRows.push({ y, sl: bestSl, cov: bestC });
            } else if (bestC > hRows[hRows.length - 1].cov) {
                hRows[hRows.length - 1] = { y, sl: bestSl, cov: bestC };
            }
        }
    }

    const vCols = [];
    let yM_vCols = H * 0.72;
    if (hRows.length >= 4) {
        const yT = hRows[1].y;
        const yB = hRows[Math.max(2, hRows.length - 2)].y;
        yM_vCols = (yT + yB) / 2;
        for (let x = Math.floor(W * 0.02); x < Math.floor(W * 0.97); x++) {
            let bestCov = 0, bestVs = -botHSlope;
            for (let vs = -botHSlope - 0.11; vs <= -botHSlope + 0.11; vs += 0.01) {
                let cnt = 0, tot = 0;
                for (let y = yT; y < yB; y += 2) {
                    const xx = Math.round(x + vs * (y - yM_vCols));
                    if (xx >= 1 && xx < W - 1 && y >= 0 && y < H) {
                        tot++;
                        if (localDark[y * W + xx] > 9 || localDark[y * W + (xx - 1)] > 9 || localDark[y * W + (xx + 1)] > 9) cnt++;
                    }
                }
                const cov = cnt / Math.max(1, tot);
                if (cov > bestCov) { bestCov = cov; bestVs = vs; }
            }
            if (bestCov > 0.56) {
                if (!vCols.length || x - vCols[vCols.length - 1].x > 10) vCols.push({ x, vs: bestVs, cov: bestCov });
                else if (bestCov > vCols[vCols.length - 1].cov) vCols[vCols.length - 1] = { x, vs: bestVs, cov: bestCov };
            }
        }
    }

    let splitWallIdx = -1;
    let maxRowRun = 0, curRun = 0;
    for (let i = 1; i < hRows.length; i++) {
        const dy = hRows[i].y - hRows[i - 1].y;
        if (dy >= 27 && dy <= 48) { curRun++; if (curRun > maxRowRun) maxRowRun = curRun; }
        else curRun = 0;
    }
    for (let i = 4; i < vCols.length - 1; i++) {
        const gap = vCols[i + 1].x - vCols[i].x;
        const nextColW = (i + 2 < vCols.length) ? (vCols[i + 2].x - vCols[i + 1].x) : 0;
        if (gap >= 15 && gap <= 58 && vCols[i].x >= W * 0.48 && vCols[i].x <= W * 0.68 && nextColW >= 110) {
            splitWallIdx = i;
            break;
        }
    }
    const format = (splitWallIdx !== -1 && (maxRowRun >= 7 || vCols.length <= 15)) ? 'KPR_QROW_SPLIT' : 'KPR_CO_GRID';

    const crops = {};

    async function readCell(cellBox, maxVal, isMultiDigit = false, cropKey = null) {
        const { xL: xL0, xR: xR0, yT: yT0, yB: yB0, slT = 0, slB = 0, vsL = 0, vsR = 0 } = cellBox;
        const xM0 = (xL0 + xR0) / 2, yM0 = (yT0 + yB0) / 2;
        if (xR0 - xL0 < 12 || yB0 - yT0 < 12) return null;

        const snapSlantedH = (yEst, sl) => {
            let bestY = yEst, bestS = -1;
            for (let y = Math.max(1, Math.round(yEst) - 3); y <= Math.min(H - 2, Math.round(yEst) + 3); y++) {
                let s = 0, tot = 0;
                for (let x = Math.max(0, Math.round(xL0 + 6)); x <= Math.min(W - 1, Math.round(xR0 - 6)); x++) {
                    const yy = Math.round(y + sl * (x - xM0));
                    if (yy >= 0 && yy < H) { s += Math.min(40, localDark[yy * W + x]); tot++; }
                }
                if (tot > 0 && s > bestS) { bestS = s; bestY = y; }
            }
            return bestS > Math.max(1, (xR0 - xL0 - 12) * 8) ? bestY : yEst;
        };
        const snapSlantedV = (xEst, vs) => {
            let bestX = xEst, bestS = -1;
            for (let x = Math.max(1, Math.round(xEst) - 3); x <= Math.min(W - 2, Math.round(xEst) + 3); x++) {
                let s = 0, tot = 0;
                for (let y = Math.max(0, Math.round(yT0 + 5)); y <= Math.min(H - 1, Math.round(yB0 - 5)); y++) {
                    const xx = Math.round(x + vs * (y - yM0));
                    if (xx >= 0 && xx < W) { s += Math.min(40, localDark[y * W + xx]); tot++; }
                }
                if (tot > 0 && s > bestS) { bestS = s; bestX = x; }
            }
            return bestS > Math.max(1, (yB0 - yT0 - 10) * 8) ? bestX : xEst;
        };

        const snapV = (xR0 - xL0) >= 38;
        const yTs = snapSlantedH(yT0, slT);
        const yBs = snapSlantedH(yB0, slB);
        const xLs = snapV ? snapSlantedV(xL0, vsL) : xL0;
        const xRs = snapV ? snapSlantedV(xR0, vsR) : xR0;
        const xM = (xLs + xRs) / 2, yM = (yTs + yBs) / 2;

        const left = Math.max(0, Math.floor(Math.min(xLs + vsL * (yTs - yM), xLs + vsL * (yBs - yM))));
        const right = Math.min(W, Math.ceil(Math.max(xRs + vsR * (yTs - yM), xRs + vsR * (yBs - yM))));
        const top = Math.max(0, Math.floor(Math.min(yTs + slT * (left - xM), yTs + slT * (right - xM))));
        const bottom = Math.min(H, Math.ceil(Math.max(yBs + slB * (left - xM), yBs + slB * (right - xM))));
        const iw = right - left, ih = bottom - top;
        if (iw < 10 || ih < 10) return null;

        const boxW = xRs - xLs, boxH = yBs - yTs;
        const margX = boxW < 38 ? 2.0 : Math.max(4.5, boxW * 0.13);
        const margY = boxW < 38 ? 2.5 : Math.max(4.5, boxH * 0.13);
        const isStrictlyInside = (gx, gy) => {
            const bxL = xLs + vsL * (gy - yM) + margX;
            const bxR = xRs + vsR * (gy - yM) - margX;
            const byT = yTs + slT * (gx - xM) + margY;
            const byB = yBs + slB * (gx - xM) - margY;
            return gx >= bxL && gx <= bxR && gy >= byT && gy <= byB;
        };

        const rArr = [], gArr = [], bArr = [], lArr = [];
        for (let y = 0; y < ih; y++) {
            for (let x = 0; x < iw; x++) {
                const gx = left + x, gy = top + y;
                if (!isStrictlyInside(gx, gy)) continue;
                const idx3 = (gy * W + gx) * 3;
                const r = data[idx3], g = data[idx3 + 1], b = data[idx3 + 2];
                rArr.push(r); gArr.push(g); bArr.push(b); lArr.push((r + g + b) / 3);
            }
        }
        if (rArr.length < 16) return null;
        rArr.sort((a, b) => a - b); gArr.sort((a, b) => a - b); bArr.sort((a, b) => a - b); lArr.sort((a, b) => a - b);
        const pIdx = Math.floor(rArr.length * 0.80);
        const bgR = rArr[pIdx], bgG = gArr[pIdx], bgB = bArr[pIdx], bgLum = lArr[pIdx];
        const bgBR = bgB - bgR;

        const mask = Buffer.alloc(iw * ih, 0);
        for (let y = 0; y < ih; y++) {
            for (let x = 0; x < iw; x++) {
                const gx = left + x, gy = top + y;
                if (!isStrictlyInside(gx, gy)) continue;
                const idx3 = (gy * W + gx) * 3;
                const r = data[idx3], g = data[idx3 + 1], b = data[idx3 + 2];
                const lumDrop = bgLum - (r + g + b) / 3;
                const relRed = (r - Math.max(g, b)) - Math.max(0, bgR - Math.max(bgG, bgB));
                const relBlue = boxW < 38 ? 0 : ((b - r) - bgBR);
                const penChroma = Math.max(relRed, relBlue);
                const blackThresh = boxW < 38 ? 64 : 46;
                const chromaThresh = boxW < 38 ? 9 : 13;
                if ((penChroma > chromaThresh && lumDrop > 9) || lumDrop > blackThresh) {
                    const strength = Math.max(lumDrop, penChroma * 1.4);
                    mask[y * iw + x] = Math.min(255, Math.round(strength * 4.5));
                }
            }
        }

        const vis = new Uint8Array(iw * ih);
        const keptMask = Buffer.alloc(iw * ih, 0);
        let minX = iw, maxX = 0, minY = ih, maxY = 0, pts = 0;
        for (let y = 0; y < ih; y++) {
            for (let x = 0; x < iw; x++) {
                const i = y * iw + x;
                if (vis[i] || mask[i] === 0) continue;
                let q = [[x, y]], comp = [], cMinX = x, cMaxX = x, cMinY = y, cMaxY = y;
                vis[i] = 1;
                while (q.length) {
                    const [cx, cy] = q.pop();
                    comp.push([cx, cy]);
                    if (cx < cMinX) cMinX = cx; if (cx > cMaxX) cMaxX = cx;
                    if (cy < cMinY) cMinY = cy; if (cy > cMaxY) cMaxY = cy;
                    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]]) {
                        const nx = cx + dx, ny = cy + dy;
                        if (nx >= 0 && nx < iw && ny >= 0 && ny < ih) {
                            const ni = ny * iw + nx;
                            if (!vis[ni] && mask[ni] > 0) { vis[ni] = 1; q.push([nx, ny]); }
                        }
                    }
                }
                const cbw = cMaxX - cMinX + 1, cbh = cMaxY - cMinY + 1;
                if (comp.length < 6 && !(cbh >= 7 && comp.length >= 4)) continue;
                if ((cbw > iw * 0.72 && cbh <= 5) || (cbh > ih * 0.65 && cbw <= 4)) continue;
                if ((cMaxX < iw * 0.16 || cMinX > iw * 0.84) && cbh >= ih * 0.52 && cbw <= 4) continue;

                for (const [px, py] of comp) {
                    keptMask[py * iw + px] = mask[py * iw + px];
                    if (px < minX) minX = px; if (px > maxX) maxX = px;
                    if (py < minY) minY = py; if (py > maxY) maxY = py;
                    pts++;
                }
            }
        }

        if (pts < 5 || maxX < minX || maxY < minY) return null;
        const bw = maxX - minX + 1, bh = maxY - minY + 1;
        if (bw * bh < 7) return null;

        if (cropKey) {
            crops[cropKey] = await sharp(data, { raw: { width: W, height: H, channels: 3 } })
                .extract({ left, top, width: iw, height: ih })
                .resize(Math.max(40, iw * 2), Math.max(30, ih * 2))
                .png()
                .toBuffer();
        }

        async function runMnistBox(subMinX, subMaxX, subMinY, subMaxY) {
            const sbw = Math.max(1, subMaxX - subMinX + 1);
            const sbh = Math.max(1, subMaxY - subMinY + 1);
            const scale = 20 / Math.max(sbw, sbh);
            const nw = Math.max(1, Math.round(sbw * scale));
            const nh = Math.max(1, Math.round(sbh * scale));
            const pL = Math.floor((28 - nw) / 2);
            const pT = Math.floor((28 - nh) / 2);
            const box28 = await sharp(keptMask, { raw: { width: iw, height: ih, channels: 1 } })
                .extract({ left: subMinX, top: subMinY, width: sbw, height: sbh })
                .resize(nw, nh, { kernel: 'cubic' })
                .extend({ top: pT, bottom: 28 - nh - pT, left: pL, right: 28 - nw - pL, background: { r: 0, g: 0, b: 0 } })
                .grayscale().raw().toBuffer();
            const floatData = new Float32Array(784);
            for (let k = 0; k < 784; k++) floatData[k] = box28[k] / 255.0;
            const out = await cnnSession.run({ [cnnSession.inputNames[0]]: new ort.Tensor('float32', floatData, [1, 1, 28, 28]) });
            const logits = Array.from(out[cnnSession.outputNames[0]].data);
            const maxL = Math.max(...logits);
            const exps = logits.map(v => Math.exp(v - maxL));
            const sumE = exps.reduce((a, b) => a + b, 0);
            const probs = exps.map(e => e / sumE);
            let best = 0;
            for (let d = 1; d < 10; d++) if (probs[d] > probs[best]) best = d;
            return { digit: best, conf: probs[best], probs };
        }

        if (isMultiDigit && bw > bh * 0.90) {
            let splitX = -1, minCol = 1e9;
            for (let x = minX + Math.floor(bw * 0.28); x <= minX + Math.floor(bw * 0.72); x++) {
                let colInk = 0;
                for (let y = minY; y <= maxY; y++) if (keptMask[y * iw + x] > 40) colInk++;
                if (colInk < minCol) { minCol = colInk; splitX = x; }
            }
            if (splitX > minX + 2 && splitX < maxX - 2 && minCol <= 1) {
                const d1 = await runMnistBox(minX, splitX - 1, minY, maxY);
                const d2 = await runMnistBox(splitX + 1, maxX, minY, maxY);
                const val = d1.digit * 10 + d2.digit;
                if (val <= maxVal) {
                    return { value: val, confidence: Number(Math.min(d1.conf, d2.conf).toFixed(2)), pts };
                }
            }
        }

        const single = await runMnistBox(minX, maxX, minY, maxY);
        let val = single.digit;
        let conf = single.conf;

        if (maxVal <= 1) {
            let twoWallRows = 0;
            for (let y = minY + Math.floor(bh * 0.30); y <= minY + Math.floor(bh * 0.70); y++) {
                let segments = 0, inSeg = false;
                for (let x = minX; x <= maxX; x++) {
                    const has = keptMask[y * iw + x] > 35;
                    if (has && !inSeg) { segments++; inSeg = true; }
                    else if (!has && inSeg) { inSeg = false; }
                }
                if (segments >= 2) twoWallRows++;
            }
            const hasLoopHole = twoWallRows >= Math.max(2, Math.floor(bh * 0.22));
            const p0Cnn = single.probs[0] + single.probs[6] * 0.35 + single.probs[8] * 0.25;
            const p1Cnn = single.probs[1] + single.probs[7] * 0.45 + (bw / Math.max(1, bh) < 0.62 && !hasLoopHole ? 0.55 : 0);
            if (!hasLoopHole && bw / Math.max(1, bh) < 0.65) {
                val = 1;
                conf = Math.max(0.86, p1Cnn / Math.max(0.01, p0Cnn + p1Cnn));
            } else if (hasLoopHole && bw >= 5) {
                val = 0;
                conf = Math.max(0.88, p0Cnn / Math.max(0.01, p0Cnn + p1Cnn));
            } else {
                val = p1Cnn > p0Cnn ? 1 : 0;
                conf = Math.max(p0Cnn, p1Cnn) / Math.max(0.01, p0Cnn + p1Cnn);
            }
        } else if (val > maxVal) {
            let b = 0;
            for (let d = 1; d <= Math.floor(maxVal); d++) if (single.probs[d] > single.probs[b]) b = d;
            val = b;
            conf = Math.min(0.75, single.probs[b] + 0.12);
        }

        return { value: val, confidence: Number(Math.min(0.99, Math.max(0.35, conf)).toFixed(2)), pts };
    }

    const marks = [];
    const totalBoxes = { secA: null, secB: null, secC: null, grand: null };

    if (format === 'KPR_QROW_SPLIT') {
        const rightEdge = vCols[splitWallIdx];
        const colWalls = [rightEdge];
        for (let k = splitWallIdx - 1; k >= 0 && colWalls.length < 9; k--) colWalls.unshift(vCols[k]);

        const widths = [];
        for (let i = 1; i < colWalls.length; i++) {
            const dw = colWalls[i].x - colWalls[i - 1].x;
            if (dw >= 40 && dw <= 75) widths.push(dw);
        }
        widths.sort((a, b) => a - b);
        const avgColW = widths.length ? widths[Math.floor(widths.length / 2)] : Math.round(W * 0.058);

        const walls8 = [colWalls[colWalls.length - 1]];
        while (walls8.length < 9) {
            const targetX = walls8[0].x - avgColW;
            const match = vCols.find(v => Math.abs(v.x - targetX) < avgColW * 0.35);
            if (match) walls8.unshift(match);
            else walls8.unshift({ x: targetX, vs: walls8[0].vs - 0.01 });
        }

        let bestSeqStart = 0, bestSeqLen = 0, runStart = 0;
        for (let i = 1; i < hRows.length; i++) {
            const dy = hRows[i].y - hRows[i - 1].y;
            if (dy >= 27 && dy <= 48) {
                if (i - runStart > bestSeqLen) { bestSeqLen = i - runStart; bestSeqStart = runStart; }
            } else runStart = i;
        }
        const rowTopLines = hRows.slice(bestSeqStart, bestSeqStart + 11);
        const rowGaps = [];
        for (let i = 1; i < rowTopLines.length; i++) {
            const g = rowTopLines[i].y - rowTopLines[i - 1].y;
            if (g >= 27 && g <= 48) rowGaps.push(g);
        }
        rowGaps.sort((a, b) => a - b);
        const avgRowH = rowGaps.length ? rowGaps[Math.floor(rowGaps.length / 2)] : 36;
        while (rowTopLines.length < 11) {
            const prev = rowTopLines[rowTopLines.length - 1];
            rowTopLines.push({ y: prev.y + avgRowH, sl: prev.sl });
        }
        const rowTotalTop = rowTopLines[10];
        const rowTotalBot = hRows.find(h => h.y > rowTotalTop.y + avgRowH * 1.1 && h.y < rowTotalTop.y + avgRowH * 2.5)
                         || { y: rowTotalTop.y + avgRowH * 1.65, sl: rowTotalTop.sl };
        const rowGrandBot = hRows.find(h => h.y > rowTotalBot.y + avgRowH * 1.4 && h.y < rowTotalBot.y + avgRowH * 3.5)
                         || { y: rowTotalBot.y + avgRowH * 2.5, sl: rowTotalBot.sl };

        const yMTable = yM_vCols;
        const cellCoords = (rTop, rBot, wLeft, wRight) => {
            const yMidCell = (rTop.y + rBot.y) / 2;
            const xL0 = wLeft.x + wLeft.vs * (yMidCell - yMTable);
            const xR0 = wRight.x + wRight.vs * (yMidCell - yMTable);
            const xMidCell = (xL0 + xR0) / 2;
            const yT = rTop.y + rTop.sl * (xMidCell - xProbeMid);
            const yB = rBot.y + rBot.sl * (xMidCell - xProbeMid);
            const yActualMid = (yT + yB) / 2;
            const xL = wLeft.x + wLeft.vs * (yActualMid - yMTable);
            const xR = wRight.x + wRight.vs * (yActualMid - yMTable);
            return { xL, xR, yT, yB, slT: rTop.sl, slB: rBot.sl, vsL: wLeft.vs, vsR: wRight.vs };
        };

        for (let q = 0; q < 6; q++) {
            const qKey = `Q${q + 1}`;
            const c = cellCoords(rowTopLines[q], rowTopLines[q + 1], walls8[1], walls8[2]);
            const res = await readCell(c, 1.0, false, qKey);
            if (res) {
                const cCo = cellCoords(rowTopLines[q], rowTopLines[q + 1], walls8[0], walls8[1]);
                const rCo = await readCell(cCo, 7.0, false, null);
                marks.push({
                    question_no: qKey,
                    section: 'A',
                    course_outcome: rCo && rCo.value >= 1 && rCo.value <= 7 ? `CO${rCo.value}` : 'CO1',
                    max_mark: 1.0,
                    mark: res.value,
                    confidence: res.confidence,
                    crop_url: `/api/v1/scan/${scanId}/crop/${qKey}`
                });
            }
        }
        for (let q = 0; q < 3; q++) {
            const cCo = cellCoords(rowTopLines[q], rowTopLines[q + 1], walls8[2], walls8[3]);
            const rCo = await readCell(cCo, 7.0, false, null);
            const coLabel = rCo && rCo.value >= 1 && rCo.value <= 7 ? `CO${rCo.value}` : 'CO2';

            const kA = `Q${7 + q}a`;
            const cA = cellCoords(rowTopLines[q], rowTopLines[q + 1], walls8[3], walls8[4]);
            const rA = await readCell(cA, 5.0, false, kA);
            if (rA) marks.push({ question_no: kA, section: 'B', course_outcome: coLabel, max_mark: 5.0, mark: rA.value, confidence: rA.confidence, crop_url: `/api/v1/scan/${scanId}/crop/${kA}` });

            const kB = `Q${7 + q}b`;
            const cB = cellCoords(rowTopLines[q], rowTopLines[q + 1], walls8[4], walls8[5]);
            const rB = await readCell(cB, 5.0, false, kB);
            if (rB) marks.push({ question_no: kB, section: 'B', course_outcome: coLabel, max_mark: 5.0, mark: rB.value, confidence: rB.confidence, crop_url: `/api/v1/scan/${scanId}/crop/${kB}` });
        }
        for (let q = 0; q < 3; q++) {
            const cCo = cellCoords(rowTopLines[q], rowTopLines[q + 1], walls8[5], walls8[6]);
            const rCo = await readCell(cCo, 7.0, false, null);
            const coLabel = rCo && rCo.value >= 1 && rCo.value <= 7 ? `CO${rCo.value}` : 'CO3';

            const kA = `Q${10 + q}a`;
            const cA = cellCoords(rowTopLines[q], rowTopLines[q + 1], walls8[6], walls8[7]);
            const rA = await readCell(cA, 8.0, false, kA);
            if (rA) marks.push({ question_no: kA, section: 'C', course_outcome: coLabel, max_mark: 8.0, mark: rA.value, confidence: rA.confidence, crop_url: `/api/v1/scan/${scanId}/crop/${kA}` });

            const kB = `Q${10 + q}b`;
            const cB = cellCoords(rowTopLines[q], rowTopLines[q + 1], walls8[7], walls8[8]);
            const rB = await readCell(cB, 8.0, false, kB);
            if (rB) marks.push({ question_no: kB, section: 'C', course_outcome: coLabel, max_mark: 8.0, mark: rB.value, confidence: rB.confidence, crop_url: `/api/v1/scan/${scanId}/crop/${kB}` });
        }

        const tA = cellCoords(rowTotalTop, rowTotalBot, walls8[0], walls8[2]);
        const tB = cellCoords(rowTotalTop, rowTotalBot, walls8[2], walls8[5]);
        const tC = cellCoords(rowTotalTop, rowTotalBot, walls8[5], walls8[8]);
        const tG = cellCoords(rowTotalBot, rowGrandBot, walls8[0], walls8[2]);

        const rTA = await readCell(tA, 6, true, null);
        const rTB = await readCell(tB, 15, true, null);
        const rTC = await readCell(tC, 24, true, null);
        const rTG = await readCell(tG, 50, true, null);
        totalBoxes.secA = rTA ? rTA.value : null;
        totalBoxes.secB = rTB ? rTB.value : null;
        totalBoxes.secC = rTC ? rTC.value : null;
        totalBoxes.grand = rTG ? rTG.value : null;
    } else {
        const secStartWall = vCols.find(v => v.x > W * 0.16 && v.x < W * 0.24) || { x: Math.round(W * 0.184), vs: 0 };
        const secEndWall = vCols.find(v => v.x > W * 0.74 && v.x < W * 0.85 && (v.x - secStartWall.x) > W * 0.50) || { x: Math.round(W * 0.786), vs: 0.025 };
        const innerWalls = vCols.filter(v => v.x >= secStartWall.x - 5 && v.x <= secEndWall.x + 5);

        let coStartIdx = hRows.findIndex((h, idx) => idx > 0 && h.y > hRows[idx - 1].y + 52 && h.y > H * 0.56);
        const avgRowH = 37.6;
        let coFullSl = botHSlope;
        if (coStartIdx !== -1) {
            const refY = hRows[coStartIdx].y;
            let bestCov = 0;
            for (let sl = botHSlope - 0.05; sl <= botHSlope + 0.05; sl += 0.004) {
                let cnt = 0, tot = 0;
                for (let x = Math.floor(W * 0.20); x < Math.floor(W * 0.80); x += 2) {
                    const yy = Math.round(refY + sl * (x - xProbeMid));
                    if (yy >= 1 && yy < H - 1) { tot++; if (localDark[yy * W + x] > 8 || localDark[(yy - 1) * W + x] > 8 || localDark[(yy + 1) * W + x] > 8) cnt++; }
                }
                const c = cnt / Math.max(1, tot);
                if (c > bestCov) { bestCov = c; coFullSl = sl; }
            }
        }
        const co1Line = coStartIdx !== -1 ? { y: hRows[coStartIdx].y, sl: coFullSl } : { y: Math.round(H * 0.62), sl: coFullSl };
        const coLines = [co1Line];
        for (let k = 1; k <= 5; k++) {
            const tgt = co1Line.y + k * avgRowH;
            const m = hRows.find(h => Math.abs(h.y - tgt) < 12);
            coLines.push(m ? { y: m.y, sl: coFullSl } : { y: tgt, sl: coFullSl });
        }

        const spanW = secEndWall.x - secStartWall.x;
        const walls19 = [];
        const secAW = spanW * 0.412, secBW = spanW * 0.290, secCW = spanW * 0.298;
        for (let i = 0; i <= 6; i++) walls19.push(secStartWall.x + (i / 6) * secAW);
        for (let i = 1; i <= 6; i++) walls19.push(secStartWall.x + secAW + (i / 6) * secBW);
        for (let i = 1; i <= 6; i++) walls19.push(secStartWall.x + secAW + secBW + (i / 6) * secCW);
        const snappedWalls = walls19.map(wx => {
            const snap = innerWalls.find(v => Math.abs(v.x - wx) <= 8);
            return snap || { x: wx, vs: secStartWall.vs + (secEndWall.vs - secStartWall.vs) * ((wx - secStartWall.x) / spanW) };
        });

        const yMTable = yM_vCols;
        for (let c = 0; c < KPR_COLS.length; c++) {
            const colMeta = KPR_COLS[c];
            let bestRow = -1, bestVal = null, bestPts = 26, bestCellBox = null;
            for (let r = 0; r < 5; r++) {
                const xm0 = (snappedWalls[c].x + snappedWalls[c + 1].x) / 2;
                const yT = coLines[r].y + coLines[r].sl * (xm0 - xProbeMid);
                const yB = coLines[r + 1].y + coLines[r + 1].sl * (xm0 - xProbeMid);
                const yActual = (yT + yB) / 2;
                const xL = snappedWalls[c].x + snappedWalls[c].vs * (yActual - yMTable);
                const xR = snappedWalls[c + 1].x + snappedWalls[c + 1].vs * (yActual - yMTable);
                const cBox = { xL, xR, yT, yB, slT: coLines[r].sl, slB: coLines[r + 1].sl, vsL: snappedWalls[c].vs, vsR: snappedWalls[c + 1].vs };
                const res = await readCell(cBox, colMeta.max, false, null);
                if (res && (res.pts || 0) > bestPts) {
                    bestPts = res.pts || 0;
                    bestRow = r;
                    bestVal = res;
                    bestCellBox = cBox;
                }
            }
            if (bestVal !== null && bestCellBox) {
                await readCell(bestCellBox, colMeta.max, false, colMeta.key);
                marks.push({
                    question_no: colMeta.key,
                    section: colMeta.section,
                    course_outcome: `CO${bestRow + 1}`,
                    max_mark: colMeta.max,
                    mark: bestVal.value,
                    confidence: bestVal.confidence,
                    crop_url: `/api/v1/scan/${scanId}/crop/${colMeta.key}`
                });
            }
        }
    }

    return { format, marks, crops, totalBoxes };
}

/**
 * Parse printed/OCR text when user uploads a typed/printed answer sheet or digital screenshot.
 */
function parseStructuredText(rawText) {
    const text = (rawText || '').replace(/\r/g, '');
    let regNo = null;
    let subjectCode = null;
    let qpCode = null;

    const regMatch = text.match(/\b(2\d{3}[A-Z]\d{4}|\d{8,12}|\d{2}[A-Z]{2,4}\d{3,4})\b/i);
    if (regMatch) regNo = regMatch[1].toUpperCase();

    const qpMatch = text.match(/\b(\d{2}[A-Z]|[A-Z]{2,3}\d{2,4})\s*[\/|]\s*(?:CIA|SET|SEM)/i);
    if (qpMatch) qpCode = qpMatch[1].toUpperCase();

    const subMatch = text.match(/(?:subject\s*code|paper\s*code|code)\s*[:\-]?\s*([A-Z0-9]{3,8})/i)
        || text.match(/\b([A-Z]{2,3}\d{3,4}|\d{2}[A-Z])\b/);
    if (subMatch) subjectCode = subMatch[1].toUpperCase();
    if (!subjectCode && qpCode) subjectCode = qpCode;

    const parsedMarks = [];
    for (const q of KPR_COLS) {
        const numPart = q.key.replace(/^Q/i, '');
        const qRegex = new RegExp(`(?:Q\\.?\\s*${numPart}|Q${numPart.charAt(0)}\\(?${numPart.slice(1)}\\)?)\\s*[:\\-=|\\s]+(\\d+(?:\\.\\d+)?)`, 'i');
        const m = text.match(qRegex);
        if (m) {
            const val = parseFloat(m[1]);
            if (!isNaN(val) && val >= 0 && val <= q.max) {
                parsedMarks.push({
                    question_no: q.key,
                    section: q.section,
                    course_outcome: 'CO1',
                    max_mark: q.max,
                    mark: val,
                    confidence: 0.92
                });
            }
        }
    }

    return { regNo, subjectCode, qpCode, parsedMarks };
}

async function analyzeAnswerSheet(imageBuffer, scanId) {
    if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length < 128) {
        throw new Error('Invalid or empty booklet image uploaded.');
    }
    return withAnalysisSlot(() => _analyzeAnswerSheetInternal(imageBuffer, scanId));
}

async function _analyzeAnswerSheetInternal(imageBuffer, scanId) {
    const oriented = sharp(imageBuffer).rotate();
    const { data, info } = await oriented
        .resize({ width: 1000, withoutEnlargement: false })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

    const W = info.width, H = info.height;
    const { localDark } = computeLocalMaps(data, W, H, 16);

    const previewBuffer = await sharp(data, { raw: { width: W, height: H, channels: 3 } })
        .jpeg({ quality: 90 })
        .toBuffer();

    const crops = {};
    const cnnSession = await getMnistSession();

    // 1. Localized Question Paper Code OCR + Structured Digital Text Check (mutex-serialized for parallel safety)
    let structured = { regNo: null, subjectCode: null, qpCode: null, parsedMarks: [] };
    let qpCodeCrop = null;
    try {
        const grayPng = await sharp(data, { raw: { width: W, height: H, channels: 3 } })
            .grayscale().normalise().png().toBuffer();
        const qpBuf = await sharp(data, { raw: { width: W, height: H, channels: 3 } })
            .extract({ left: Math.floor(W * 0.08), top: Math.floor(H * 0.34), width: Math.floor(W * 0.44), height: Math.floor(H * 0.19) })
            .grayscale().normalise().sharpen().png().toBuffer();

        const ocrRes = await withOcrLock(async () => {
            try {
                const worker = await getOcrWorker();
                await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' });
                const fullOcr = await worker.recognize(grayPng);
                const qpOcr = await worker.recognize(qpBuf);
                return { fullText: fullOcr.data.text, qpText: qpOcr.data.text };
            } catch (err) {
                sharedWorkerPromise = null;
                throw err;
            }
        });

        structured = parseStructuredText(ocrRes.fullText);
        qpCodeCrop = structured.qpCode;
        const m = (ocrRes.qpText || '').match(/\b([0-9A-Z]{2,4})\s*[\/|]\s*(?:CIA|C1A|SET)/i);
        if (m) {
            qpCodeCrop = m[1].toUpperCase().replace(/^3IT$/, '31T');
        }
    } catch (e) {}

    // 2. Self-calibrating OMR decoding
    const omr = decodeOMRRobust(localDark, W, H);
    if (omr && omr.headerBounds && omr.headerBounds.width > 20 && omr.headerBounds.height > 20) {
        try {
            crops['header_reg'] = await sharp(data, { raw: { width: W, height: H, channels: 3 } })
                .extract(omr.headerBounds)
                .resize(omr.headerBounds.width * 2, omr.headerBounds.height * 2)
                .png()
                .toBuffer();
        } catch (e) {}
    }

    const finalRegNo = (omr && omr.regNo) || structured.regNo || 'VERIFY_REG_NO';
    let finalSubCode = (omr && omr.subjectCode) || qpCodeCrop || structured.subjectCode || 'VERIFY';
    if (omr && omr.subjectCode && qpCodeCrop && omr.subjectCode.slice(0, 2) === qpCodeCrop.slice(0, 2) && omr.subjectCode !== qpCodeCrop) {
        finalSubCode = qpCodeCrop;
    }
    const regConf = (omr && omr.regNo) ? omr.regConf : (structured.regNo ? 0.90 : 0.35);

    // 3. Marks extraction (structured digital sheet OR KPR Format 1/Format 2 table extractor)
    let extractedMarks = [];
    let detectedFormat = 'STRUCTURED_TEXT';
    let tableTotals = { secA: null, secB: null, secC: null, grand: null };

    if (structured.parsedMarks.length >= 2) {
        extractedMarks = structured.parsedMarks;
    } else {
        const tblRes = await extractMarksTable(cnnSession, data, localDark, W, H, scanId);
        detectedFormat = tblRes.format;
        extractedMarks = tblRes.marks;
        tableTotals = tblRes.totalBoxes;
        Object.assign(crops, tblRes.crops);
    }

    const sectionTotals = { A: 0, B: 0, C: 0 };
    const coTotals = {};
    let totalMarks = 0;

    for (const m of extractedMarks) {
        const val = parseFloat(m.mark) || 0;
        if (sectionTotals[m.section] !== undefined) sectionTotals[m.section] += val;
        coTotals[m.course_outcome] = (coTotals[m.course_outcome] || 0) + val;
        totalMarks += val;
    }

    // 4. Cross-Verification Warnings (never silently pass mismatched totals or low confidence)
    const warnings = [];
    if (regConf < 0.85 || finalRegNo.includes('?') || finalRegNo === 'VERIFY_REG_NO') {
        warnings.push('Verify Register Number against the top OMR crop.');
    }
    if (tableTotals.secA !== null && Math.abs(tableTotals.secA - sectionTotals.A) > 0.01) {
        warnings.push(`Section A sum (${sectionTotals.A}) differs from sheet Total (${tableTotals.secA}).`);
    }
    if (tableTotals.secB !== null && Math.abs(tableTotals.secB - sectionTotals.B) > 0.01) {
        warnings.push(`Section B sum (${sectionTotals.B}) differs from sheet Total (${tableTotals.secB}).`);
    }
    if (tableTotals.secC !== null && Math.abs(tableTotals.secC - sectionTotals.C) > 0.01) {
        warnings.push(`Section C sum (${sectionTotals.C}) differs from sheet Total (${tableTotals.secC}).`);
    }
    if (tableTotals.grand !== null && Math.abs(tableTotals.grand - totalMarks) > 0.01) {
        warnings.push(`Grand Total (${totalMarks}) differs from written Grand Total (${tableTotals.grand}).`);
    }
    const lowConfQs = extractedMarks.filter(m => m.confidence < 0.85).map(m => m.question_no);
    if (lowConfQs.length) {
        warnings.push(`Verify amber mark crop(s): ${lowConfQs.join(', ')}.`);
    }

    const recognitionNotice = extractedMarks.length === 0
        ? 'Could not locate booklet table automatically — keep full page flat & well-lit, or enter marks beside the preview.'
        : (warnings.length
            ? warnings.join(' ')
            : `Verified (${detectedFormat}): all extracted sections match sheet totals.`);

    if (extractedMarks.length === 0) {
        extractedMarks = KPR_COLS.slice(0, 6).map(q => ({
            question_no: q.key,
            section: q.section,
            course_outcome: 'CO1',
            max_mark: q.max,
            mark: '',
            confidence: 0.20
        }));
    }

    return {
        previewBuffer,
        crops,
        payload: {
            type: 'RECOGNITION_COMPLETE',
            scan_id: scanId,
            booklet_format: detectedFormat,
            image_url: `/api/v1/scan/${scanId}/image`,
            header_crop_url: crops['header_reg'] ? `/api/v1/scan/${scanId}/crop/header_reg` : null,
            student_reg_no: finalRegNo,
            reg_no_confidence: regConf,
            subject_code: finalSubCode,
            qp_code_ocr: qpCodeCrop || null,
            marks: extractedMarks,
            co_totals: coTotals,
            section_totals: sectionTotals,
            sheet_totals: tableTotals,
            total_marks: Number(totalMarks.toFixed(2)),
            validation_warnings: warnings,
            recognition_notice: recognitionNotice,
            status: 'REVIEW_REQUIRED'
        }
    };
}

module.exports = { analyzeAnswerSheet };
