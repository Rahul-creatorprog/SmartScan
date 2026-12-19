# SmartScan Optional Browser Extension (Chrome / Edge)

If your institution wants the SmartScan Floating Scanner & QR Panel to pop up **directly over an external portal like NetKampuss** (from college or home) without using the Managed Browser tab:

1. Open Chrome or Edge and visit `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this `browser_extension/` folder.
4. Open your college portal (e.g., NetKampuss) and navigate to any Marks Entry page — SmartScan automatically detects the page and displays the floating QR + Review Panel.

*(Default server URL is `http://localhost:3000`. In production, update `SMARTSCAN_SERVER` in `content.js` to your college's central HTTPS server URL, e.g. `https://smartscan.kprcas.ac.in`.)*
