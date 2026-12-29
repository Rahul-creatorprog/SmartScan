/**
 * SmartScan Frontend Backend-URL Resolver (Supports Vercel Frontend + Render Backend split OR single-host deployment)
 */
(function () {
    const STORAGE_KEY = "smartscan_backend_url";
    // Optional: set your permanent Render URL here (e.g. "https://smartscan-automation.onrender.com")
    // or configure live in the UI via "🔌 Backend" / URL parameter ?backend=https://...
    const DEFAULT_BACKEND_URL = "";

    function normalizeOrigin(raw) {
        const val = String(raw || "").trim().replace(/\/+$/, "");
        if (!val) return "";
        if (!/^https?:\/\/[a-zA-Z0-9._:-]+$/i.test(val)) return "";
        return val;
    }

    try {
        const params = new URLSearchParams(window.location.search);
        const qBackend = normalizeOrigin(params.get("backend"));
        if (qBackend) {
            localStorage.setItem(STORAGE_KEY, qBackend);
        }
    } catch (e) {}

    function getBackendBase() {
        const saved = normalizeOrigin(localStorage.getItem(STORAGE_KEY));
        if (saved) return saved;
        return normalizeOrigin(DEFAULT_BACKEND_URL);
    }

    function setBackendBase(rawUrl) {
        const clean = normalizeOrigin(rawUrl);
        if (!clean) {
            localStorage.removeItem(STORAGE_KEY);
            return "";
        }
        localStorage.setItem(STORAGE_KEY, clean);
        return clean;
    }

    function apiUrl(pathOrUrl) {
        if (!pathOrUrl) return "";
        if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
        const base = getBackendBase();
        return base ? `${base}${pathOrUrl}` : pathOrUrl;
    }

    function wsUrl(wsPath) {
        const base = getBackendBase();
        if (base) {
            const parsed = new URL(base);
            const wsProto = parsed.protocol === "https:" ? "wss:" : "ws:";
            return `${wsProto}//${parsed.host}${wsPath}`;
        }
        const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
        return `${wsProto}//${window.location.host}${wsPath}`;
    }

    window.SmartScanConfig = {
        getBackendBase,
        setBackendBase,
        apiUrl,
        wsUrl
    };
})();
