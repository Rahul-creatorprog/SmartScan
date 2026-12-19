"""
SmartScan DOM Structure Analyzer
Understands the table geometry and semantic layout of examination portal web pages.
Recognizes naming variations across different colleges and portals.
"""

import re
import logging
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple
from playwright.async_api import Page, Locator

logger = logging.getLogger("smartscan.dom_analyzer")

# Synonyms for student register numbers
REG_NO_VARIANTS = [
    r"reg\.?\s*no\.?", r"register\s*no\.?", r"registration\s*no\.?",
    r"roll\s*no\.?", r"student\s*id", r"usn", r"candidate\s*code"
]

# Synonyms for question numbers
QUESTION_VARIANTS = {
    "Q1": [r"\bq1\b", r"\bq\.?\s*1\b", r"\bquestion\s*1\b"],
    "Q2": [r"\bq2\b", r"\bq\.?\s*2\b", r"\bquestion\s*2\b"],
    "Q3": [r"\bq3\b", r"\bq\.?\s*3\b", r"\bquestion\s*3\b"],
    "Q4": [r"\bq4\b", r"\bq\.?\s*4\b", r"\bquestion\s*4\b"],
    "Q5": [r"\bq5\b", r"\bq\.?\s*5\b", r"\bquestion\s*5\b"],
    "Q6": [r"\bq6\b", r"\bq\.?\s*6\b", r"\bquestion\s*6\b"],
    "Q7a": [r"\bq7\s*\(?a\)?\b", r"\bq\.?\s*7\s*a\b", r"\bquestion\s*7\s*a\b"],
    "Q7b": [r"\bq7\s*\(?b\)?\b", r"\bq\.?\s*7\s*b\b", r"\bquestion\s*7\s*b\b"],
    "Q8a": [r"\bq8\s*\(?a\)?\b", r"\bq\.?\s*8\s*a\b", r"\bquestion\s*8\s*a\b"],
    "Q8b": [r"\bq8\s*\(?b\)?\b", r"\bq\.?\s*8\s*b\b", r"\bquestion\s*8\s*b\b"],
    "Q9a": [r"\bq9\s*\(?a\)?\b", r"\bq\.?\s*9\s*a\b", r"\bquestion\s*9\s*a\b"],
    "Q9b": [r"\bq9\s*\(?b\)?\b", r"\bq\.?\s*9\s*b\b", r"\bquestion\s*9\s*b\b"],
    "Q10a": [r"\bq10\s*\(?a\)?\b", r"\bq\.?\s*10\s*a\b", r"\bquestion\s*10\s*a\b"],
    "Q10b": [r"\bq10\s*\(?b\)?\b", r"\bq\.?\s*10\s*b\b", r"\bquestion\s*10\s*b\b"],
    "Q11a": [r"\bq11\s*\(?a\)?\b", r"\bq\.?\s*11\s*a\b", r"\bquestion\s*11\s*a\b"],
    "Q11b": [r"\bq11\s*\(?b\)?\b", r"\bq\.?\s*11\s*b\b", r"\bquestion\s*11\s*b\b"],
    "Q12a": [r"\bq12\s*\(?a\)?\b", r"\bq\.?\s*12\s*a\b", r"\bquestion\s*12\s*a\b"],
    "Q12b": [r"\bq12\s*\(?b\)?\b", r"\bq\.?\s*12\s*b\b", r"\bquestion\s*12\s*b\b"],
}


@dataclass
class TableLayoutSchema:
    table_locator: str
    reg_no_col_index: int
    question_col_indices: Dict[str, int]  # e.g. {'Q1': 3, 'Q2': 4, ...}
    save_button_locator: Optional[str] = None


class DOMAnalyzer:
    """Extracts column mappings and locators from marks-entry DOMs."""

    @staticmethod
    async def analyze_marks_table(page: Page) -> Optional[TableLayoutSchema]:
        """
        Inspects table headers to locate student identifier and question mark columns.
        """
        tables = page.locator("table")
        table_count = await tables.count()

        for t_idx in range(table_count):
            table = tables.nth(t_idx)
            headers = await table.locator("th").all_inner_texts()
            if not headers:
                # Sometimes headers are in the first tr > td
                headers = await table.locator("tr").first.locator("td").all_inner_texts()

            if not headers:
                continue

            # Identify Student Register Number column
            reg_col_idx = -1
            for col_idx, header_text in enumerate(headers):
                text_clean = header_text.strip().lower()
                for pattern in REG_NO_VARIANTS:
                    if re.search(pattern, text_clean):
                        reg_col_idx = col_idx
                        break
                if reg_col_idx != -1:
                    break

            if reg_col_idx == -1:
                continue

            # Map question numbers to column indices
            question_cols: Dict[str, int] = {}
            for col_idx, header_text in enumerate(headers):
                text_clean = header_text.strip().lower()
                for q_key, patterns in QUESTION_VARIANTS.items():
                    for pattern in patterns:
                        if re.search(pattern, text_clean):
                            question_cols[q_key] = col_idx
                            break

            if question_cols:
                logger.info(
                    f"Mapped marks table: RegNo at Col {reg_col_idx}, "
                    f"Questions mapped: {list(question_cols.keys())}"
                )
                return TableLayoutSchema(
                    table_locator=f"table >> nth={t_idx}",
                    reg_no_col_index=reg_col_idx,
                    question_col_indices=question_cols,
                    save_button_locator="button:has-text('Save'), input[type='submit'][value*='Save'], button:has-text('Submit')"
                )

        return None
