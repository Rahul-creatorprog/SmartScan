/**
 * Cross-platform Chromium / Chrome / Edge binary locator for Managed Browser & Playwright.
 */
const fs = require('fs');

const CANDIDATE_PATHS = [
    process.env.CHROME_PATH,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium'
].filter(Boolean);

function findBrowserExecutable(chromiumApi) {
    for (const candidate of CANDIDATE_PATHS) {
        if (fs.existsSync(candidate)) return candidate;
    }
    if (chromiumApi && typeof chromiumApi.executablePath === 'function') {
        try {
            const pwPath = chromiumApi.executablePath();
            if (pwPath && fs.existsSync(pwPath)) return pwPath;
        } catch (e) {}
    }
    return null;
}

module.exports = { findBrowserExecutable };
