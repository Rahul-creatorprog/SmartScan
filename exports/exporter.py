"""
SmartScan Fallback Export Utility
Generates structured Excel (.xlsx) spreadsheets and CSV files from session marks
when automated portal entry is unavailable or institutional backup is required.
"""

import os
import csv
import io
from typing import List, Dict, Any
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side

from models.marks import ScanRecordDoc


class MarksExporter:
    """Exports marks to Excel and CSV formats."""

    @staticmethod
    def export_to_csv(records: List[ScanRecordDoc]) -> str:
        """Generates a CSV string representation of all scan records."""
        output = io.StringIO()
        writer = csv.writer(output)

        # Header Row
        headers = [
            "Scan ID", "Register Number", "Subject Code",
            "Q1", "Q2", "Q3", "Q4", "Q5", "Q6",
            "Q7a", "Q7b", "Q8a", "Q8b", "Q9a", "Q9b",
            "Q10a", "Q10b", "Q11a", "Q11b", "Q12a", "Q12b",
            "Total Marks", "Submission Status", "Timestamp"
        ]
        writer.writerow(headers)

        for rec in records:
            # Map question marks
            q_map = {m.question_no: (m.approved_mark if m.approved_mark is not None else "") for m in rec.marks}
            row = [
                rec.scan_id[:8],
                rec.student_reg_no or "UNKNOWN",
                rec.subject_code or "N/A",
                q_map.get("Q1", ""), q_map.get("Q2", ""), q_map.get("Q3", ""),
                q_map.get("Q4", ""), q_map.get("Q5", ""), q_map.get("Q6", ""),
                q_map.get("Q7a", ""), q_map.get("Q7b", ""), q_map.get("Q8a", ""),
                q_map.get("Q8b", ""), q_map.get("Q9a", ""), q_map.get("Q9b", ""),
                q_map.get("Q10a", ""), q_map.get("Q10b", ""), q_map.get("Q11a", ""),
                q_map.get("Q11b", ""), q_map.get("Q12a", ""), q_map.get("Q12b", ""),
                rec.total_marks if rec.total_marks is not None else "",
                rec.status.value,
                rec.created_at.strftime("%Y-%m-%d %H:%M:%S")
            ]
            writer.writerow(row)

        return output.getvalue()

    @staticmethod
    def export_to_excel(records: List[ScanRecordDoc], target_filepath: str):
        """Generates a professionally styled Excel workbook."""
        wb = Workbook()
        ws = wb.active
        ws.title = "Examination Marks"

        # Styles
        header_font = Font(name="Segoe UI", size=11, bold=True, color="FFFFFF")
        header_fill = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")
        border = Border(
            left=Side(style='thin', color='D9D9D9'),
            right=Side(style='thin', color='D9D9D9'),
            top=Side(style='thin', color='D9D9D9'),
            bottom=Side(style='thin', color='D9D9D9')
        )

        headers = [
            "Reg No", "Subject", "Q1", "Q2", "Q3", "Q4", "Q5", "Q6",
            "Q7a", "Q7b", "Q8a", "Q8b", "Q9a", "Q9b",
            "Q10a", "Q10b", "Q11a", "Q11b", "Q12a", "Q12b",
            "Total", "Status"
        ]

        ws.append(headers)
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = Alignment(horizontal="center", vertical="center")

        for row_idx, rec in enumerate(records, start=2):
            q_map = {m.question_no: (m.approved_mark if m.approved_mark is not None else "") for m in rec.marks}
            row = [
                rec.student_reg_no or "UNKNOWN",
                rec.subject_code or "",
                q_map.get("Q1", ""), q_map.get("Q2", ""), q_map.get("Q3", ""),
                q_map.get("Q4", ""), q_map.get("Q5", ""), q_map.get("Q6", ""),
                q_map.get("Q7a", ""), q_map.get("Q7b", ""), q_map.get("Q8a", ""),
                q_map.get("Q8b", ""), q_map.get("Q9a", ""), q_map.get("Q9b", ""),
                q_map.get("Q10a", ""), q_map.get("Q10b", ""), q_map.get("Q11a", ""),
                q_map.get("Q11b", ""), q_map.get("Q12a", ""), q_map.get("Q12b", ""),
                rec.total_marks or 0.0,
                rec.status.value
            ]
            ws.append(row)
            for c_idx in range(1, len(row) + 1):
                ws.cell(row=row_idx, column=c_idx).border = border

        os.makedirs(os.path.dirname(target_filepath), exist_ok=True)
        wb.save(target_filepath)
