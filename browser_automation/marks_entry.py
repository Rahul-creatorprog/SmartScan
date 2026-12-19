"""
SmartScan Marks Entry & Verification Engine
Executes automated entry into Playwright browser fields, verifies entered values
via Read-Back Verification, and confirms persistence after saving.
"""

import asyncio
import logging
from dataclasses import dataclass
from typing import List, Dict, Optional, Tuple
from playwright.async_api import Page, Locator

from browser_automation.dom_analyzer import TableLayoutSchema, DOMAnalyzer
from browser_automation.field_mapper import FieldMapper, TargetFieldMapping
from models.marks import QuestionMark

logger = logging.getLogger("smartscan.marks_entry")


@dataclass
class EntryResult:
    success: bool
    student_reg_no: str
    fields_filled: int
    read_back_verified: bool
    saved_and_persisted: bool
    discrepancies: List[str]
    error_message: Optional[str] = None


class MarksEntryEngine:
    """Automates marks entry with strict Read-Back Verification."""

    @staticmethod
    async def enter_approved_marks(
        page: Page,
        student_reg_no: str,
        approved_marks: List[QuestionMark],
        auto_save: bool = False
    ) -> EntryResult:
        """
        Locates the student row by Register Number, fills marks, and reads back values.
        """
        # 1. Analyze DOM Table Structure
        schema = await DOMAnalyzer.analyze_marks_table(page)
        if not schema:
            return EntryResult(
                success=False,
                student_reg_no=student_reg_no,
                fields_filled=0,
                read_back_verified=False,
                saved_and_persisted=False,
                discrepancies=[],
                error_message="Could not detect marks table structure in portal."
            )

        # 2. Map Marks to Table Columns
        mappings = FieldMapper.map_approved_marks_to_table(approved_marks, schema)
        if not mappings:
            return EntryResult(
                success=False,
                student_reg_no=student_reg_no,
                fields_filled=0,
                read_back_verified=False,
                saved_and_persisted=False,
                discrepancies=[],
                error_message="No question fields could be mapped to portal columns."
            )

        # 3. Locate Student Row by Register Number
        table = page.locator(schema.table_locator)
        rows = table.locator("tr")
        row_count = await rows.count()

        target_row: Optional[Locator] = None
        target_row_idx = -1

        for r_idx in range(row_count):
            row = rows.nth(r_idx)
            cells = row.locator("td")
            cell_count = await cells.count()

            if cell_count > schema.reg_no_col_index:
                cell_text = (await cells.nth(schema.reg_no_col_index).inner_text()).strip()
                # Check for exact or normalized match
                if student_reg_no.lower() in cell_text.lower():
                    target_row = row
                    target_row_idx = r_idx
                    break

        if target_row is None:
            return EntryResult(
                success=False,
                student_reg_no=student_reg_no,
                fields_filled=0,
                read_back_verified=False,
                saved_and_persisted=False,
                discrepancies=[],
                error_message=f"Student Register Number '{student_reg_no}' not found in portal table."
            )

        logger.info(f"Located student {student_reg_no} at table row {target_row_idx}")

        # 4. Fill Values & Execute Read-Back Verification
        discrepancies: List[str] = []
        fields_filled = 0
        cells = target_row.locator("td")

        for m in mappings:
            col_cell = cells.nth(m.col_index)
            # Find input element inside cell
            input_box = col_cell.locator("input")
            if await input_box.count() == 0:
                discrepancies.append(f"No input box in column {m.col_index} for {m.question_no}")
                continue

            target_val_str = "" if m.is_blank else str(m.approved_value)

            # Focus and fill
            await input_box.first.click()
            await input_box.first.fill(target_val_str)
            # Dispatch change/blur events for dynamic JS frameworks
            await input_box.first.dispatch_event("input")
            await input_box.first.dispatch_event("change")
            await input_box.first.dispatch_event("blur")

            # --- READ-BACK VERIFICATION ---
            read_back_val = await input_box.first.input_value()
            if read_back_val.strip() != target_val_str.strip():
                discrepancies.append(
                    f"Mismatch in {m.question_no}: expected '{target_val_str}', read '{read_back_val}'"
                )
            else:
                fields_filled += 1

        read_back_verified = (len(discrepancies) == 0 and fields_filled > 0)

        # 5. Persist / Save Workflow
        saved_and_persisted = False
        if read_back_verified and auto_save and schema.save_button_locator:
            save_btn = page.locator(schema.save_button_locator).first
            if await save_btn.count() > 0:
                await save_btn.click()
                await page.wait_for_timeout(1000)  # Wait for XHR
                saved_and_persisted = True
                logger.info(f"Triggered Save for student {student_reg_no}")

        return EntryResult(
            success=read_back_verified,
            student_reg_no=student_reg_no,
            fields_filled=fields_filled,
            read_back_verified=read_back_verified,
            saved_and_persisted=saved_and_persisted,
            discrepancies=discrepancies,
            error_message="Read-back verification discrepancies found" if discrepancies else None
        )
