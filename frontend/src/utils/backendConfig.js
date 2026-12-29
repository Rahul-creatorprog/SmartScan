/**
 * Shared SmartScan Backend URL & Session Helpers for React Desktop & Mobile apps.
 */
const STORAGE_KEY = 'smartscan_backend_url';
const SESSION_KEY = 'smartscan_session_id';

// Live Render backend URL for Vercel frontend deployments (same-origin on localhost / Render itself)
const LIVE_RENDER_URL = 'https://smartscan-1-48by.onrender.com';
const DEFAULT_BACKEND_URL =
    typeof window !== 'undefined' &&
    (['localhost', '127.0.0.1'].includes(window.location.hostname) ||
        window.location.origin === LIVE_RENDER_URL)
        ? ''
        : LIVE_RENDER_URL;

export function normalizeOrigin(raw) {
    const val = String(raw || '').trim().replace(/\/+$/, '');
    if (!val) return '';
    if (!/^https?:\/\/[a-zA-Z0-9._:-]+$/i.test(val)) return '';
    return val;
}

export function bootstrapBackendFromQuery() {
    try {
        const params = new URLSearchParams(window.location.search);
        const qBackend = normalizeOrigin(params.get('backend'));
        if (qBackend) {
            localStorage.setItem(STORAGE_KEY, qBackend);
        }
    } catch (e) {}
}

export function getBackendBase() {
    bootstrapBackendFromQuery();
    const saved = normalizeOrigin(localStorage.getItem(STORAGE_KEY));
    if (saved) return saved;
    return normalizeOrigin(DEFAULT_BACKEND_URL);
}

export function setBackendBase(rawUrl) {
    const clean = normalizeOrigin(rawUrl);
    if (!clean) {
        localStorage.removeItem(STORAGE_KEY);
        return '';
    }
    localStorage.setItem(STORAGE_KEY, clean);
    return clean;
}

export function apiUrl(pathOrUrl) {
    if (!pathOrUrl) return '';
    if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
    const base = getBackendBase();
    return base ? `${base}${pathOrUrl}` : pathOrUrl;
}

export function wsUrl(wsPath) {
    const base = getBackendBase();
    if (base) {
        const parsed = new URL(base);
        const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
        return `${wsProto}//${parsed.host}${wsPath}`;
    }
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProto}//${window.location.host}${wsPath}`;
}

export function getOrCreateSessionId(fallbackPrefix = 'ss_') {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('session');
    if (fromUrl) {
        sessionStorage.setItem(SESSION_KEY, fromUrl);
        return fromUrl;
    }
    if (fallbackPrefix === 'faculty-') return 'faculty-101';
    let stored = sessionStorage.getItem(SESSION_KEY);
    if (!stored) {
        const rand = (window.crypto && window.crypto.randomUUID)
            ? window.crypto.randomUUID().slice(0, 8)
            : Math.random().toString(36).substring(2, 10);
        stored = `${fallbackPrefix}${rand}`;
        sessionStorage.setItem(SESSION_KEY, stored);
    }
    return stored;
}
