"""
SmartScan Automatic Page Detection Engine
Continuously monitors the active page inside the managed browser using heuristic DOM signals,
URL patterns, input field types, and keyword dictionaries to identify Marks-Entry Pages.
"""

import logging
from dataclasses import dataclass
from typing import Dict, List, Tuple
from playwright.async_api import Page

logger = logging.getLogger("smartscan.page_detector")

# Keyword dictionaries for contextual categorization
MARKS_ENTRY_KEYWORDS = [
    "marks entry", "internal marks", "continuous assessment", "cie marks",
    "evaluation", "enter marks", "course outcome", "co attainment",
    "question wise", "maximum marks", "obtained marks", "test 1", "test 2"
]

LOGIN_KEYWORDS = [
    "login", "sign in", "faculty portal", "staff login", "password", "username"
]

DASHBOARD_KEYWORDS = [
    "dashboard", "welcome faculty", "my courses", "academic year", "select subject"
]


@dataclass
class PageDetectionResult:
    page_type: str                      # MARKS_ENTRY_PAGE, LOGIN_PAGE, DASHBOARD, UNKNOWN
    confidence: float
    is_marks_entry: bool
    matched_signals: List[str]
    title: str
    url: str


class PageDetector:
    """Heuristic DOM analyzer that classifies webpage purpose."""

    @staticmethod
    async def analyze_page(page: Page) -> PageDetectionResult:
        """
        Extracts multi-signal heuristics from the active Playwright page.
        """
        title = await page.title()
        url = page.url
        content_lower = ""
        matched_signals = []

        try:
            # Sample text from headings, table headers, and buttons
            headings = await page.locator("h1, h2, h3, h4, th, .page-title, .header").all_inner_texts()
            content_lower = " ".join(headings).lower()
        except Exception:
            pass

        # Count number of editable numeric inputs (marks entry tables have multiple numeric fields)
        num_inputs = await page.locator("input[type='number'], input[type='text'].mark-input, input.marks").count()

        # Check for Register Number / Student column in tables
        has_reg_no_col = False
        table_headers = await page.locator("th, td.header").all_inner_texts()
        header_text = " ".join(table_headers).lower()
        for kw in ["reg.no", "reg no", "register", "roll no", "student id", "usn"]:
            if kw in header_text:
                has_reg_no_col = True
                matched_signals.append(f"Student identifier column: '{kw}'")
                break

        # 1. Evaluate Marks Entry Page
        marks_score = 0
        for kw in MARKS_ENTRY_KEYWORDS:
            if kw in content_lower or kw in title.lower() or kw in url.lower():
                marks_score += 1
                matched_signals.append(f"Keyword matched: '{kw}'")

        if num_inputs >= 5 and (has_reg_no_col or marks_score >= 1):
            matched_signals.append(f"Detected {num_inputs} numeric input cells in student table.")
            confidence = min(0.98, 0.60 + (marks_score * 0.1) + (0.1 if has_reg_no_col else 0.0))
            return PageDetectionResult(
                page_type="MARKS_ENTRY_PAGE",
                confidence=round(confidence, 2),
                is_marks_entry=True,
                matched_signals=matched_signals,
                title=title,
                url=url
            )

        # 2. Evaluate Login Page
        password_inputs = await page.locator("input[type='password']").count()
        if password_inputs > 0:
            matched_signals.append("Password input detected.")
            return PageDetectionResult(
                page_type="LOGIN_PAGE",
                confidence=0.95,
                is_marks_entry=False,
                matched_signals=matched_signals,
                title=title,
                url=url
            )

        # 3. Evaluate Dashboard
        for kw in DASHBOARD_KEYWORDS:
            if kw in content_lower or kw in title.lower():
                return PageDetectionResult(
                    page_type="DASHBOARD",
                    confidence=0.85,
                    is_marks_entry=False,
                    matched_signals=[f"Dashboard keyword matched: '{kw}'"],
                    title=title,
                    url=url
                )

        return PageDetectionResult(
            page_type="UNKNOWN",
            confidence=0.5,
            is_marks_entry=False,
            matched_signals=["No distinct examination portal signatures detected."],
            title=title,
            url=url
        )
