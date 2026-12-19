"""
SmartScan Playwright Managed Browser Controller
Manages containerized / headless Chromium browser instances per faculty session.
Supports navigation, secure login, page inspection, and screenshot capture.
"""

import logging
from typing import Dict, Optional, Tuple
from playwright.async_api import async_playwright, Browser, BrowserContext, Page, Playwright

logger = logging.getLogger("smartscan.managed_browser")


class ManagedBrowserManager:
    """
    Central controller for Playwright Chromium instances.
    Enforces strict context isolation between faculty sessions.
    """
    def __init__(self):
        self._playwright: Optional[Playwright] = None
        self._browser: Optional[Browser] = None
        self._contexts: Dict[str, BrowserContext] = {}
        self._pages: Dict[str, Page] = {}

    async def initialize(self):
        """Initializes the shared Playwright Chromium server."""
        if self._playwright is None:
            self._playwright = await async_playwright().start()
            # Launch Chromium in headless mode (or connect to remote CDP)
            self._browser = await self._playwright.chromium.launch(
                headless=True,
                args=[
                    "--no-sandbox",
                    "--disable-setuid-sandbox",
                    "--disable-dev-shm-usage",
                    "--disable-accelerated-2d-canvas",
                    "--no-first-run",
                    "--no-zygote"
                ]
            )
            logger.info("Playwright Chromium browser server initialized.")

    async def get_or_create_page(self, session_id: str) -> Page:
        """Retrieves or creates an isolated page and context for a faculty session."""
        if session_id in self._pages:
            page = self._pages[session_id]
            if not page.is_closed():
                return page

        await self.initialize()

        # Create isolated browser context (isolated cookies, storage, cache)
        context = await self._browser.new_context(
            viewport={"width": 1440, "height": 900},
            user_agent="SmartScan-Managed-Browser/1.0 (Faculty Automation)"
        )
        page = await context.new_page()

        self._contexts[session_id] = context
        self._pages[session_id] = page
        logger.info(f"Created isolated browser context and page for session: {session_id}")
        return page

    async def navigate(self, session_id: str, url: str) -> Tuple[bool, str]:
        """Navigates the session's browser to a target URL."""
        page = await self.get_or_create_page(session_id)
        try:
            response = await page.goto(url, wait_until="domcontentloaded", timeout=30000)
            status_code = response.status if response else 200
            return True, f"Navigated to {url} (HTTP {status_code})"
        except Exception as e:
            logger.error(f"Navigation failed for session [{session_id}] to {url}: {e}")
            return False, str(e)

    async def capture_screenshot(self, session_id: str) -> Optional[bytes]:
        """Captures a PNG screenshot of the current page for remote viewing."""
        if session_id in self._pages:
            page = self._pages[session_id]
            if not page.is_closed():
                return await page.screenshot(type="png", full_page=False)
        return None

    async def close_session(self, session_id: str):
        """Cleans up browser context and page for a session."""
        if session_id in self._pages:
            page = self._pages[session_id]
            if not page.is_closed():
                await page.close()
            del self._pages[session_id]

        if session_id in self._contexts:
            context = self._contexts[session_id]
            await context.close()
            del self._contexts[session_id]
            logger.info(f"Closed browser context for session: {session_id}")

    async def shutdown(self):
        """Closes all browser contexts and terminates Playwright."""
        for session_id in list(self._contexts.keys()):
            await self.close_session(session_id)

        if self._browser:
            await self._browser.close()
            self._browser = None

        if self._playwright:
            await self._playwright.stop()
            self._playwright = None

        logger.info("Playwright browser server shutdown complete.")


managed_browser = ManagedBrowserManager()
