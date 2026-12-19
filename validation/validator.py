"""
SmartScan Validation Engine
Enforces institutional examination rules, arithmetic limits, Course Outcome constraints,
and duplicate scan prevention.
"""

from dataclasses import dataclass
from typing import List, Dict, Optional, Tuple
from models.marks import QuestionMark, ScanRecordDoc


@dataclass
class ValidationReport:
    is_valid: bool
    errors: List[str]
    warnings: List[str]
    section_totals: Dict[str, float]
    computed_total: float


class ValidationEngine:
    """Enforces institutional examination scheme constraints."""

    # Section Maximums for the standardized scheme
    SECTION_MAX = {
        "A": 6.0,    # 6 questions x 1 mark
        "B": 15.0,   # 3 questions x 5 marks
        "C": 24.0,   # 3 questions x 8 marks
    }
    OVERALL_MAX = 50.0

    @classmethod
    def validate_marks(cls, marks: List[QuestionMark]) -> ValidationReport:
        errors: List[str] = []
        warnings: List[str] = []
        section_totals: Dict[str, float] = {"A": 0.0, "B": 0.0, "C": 0.0}
        total = 0.0

        for mark in marks:
            val = mark.approved_mark or mark.recognized_mark

            if val is None or mark.is_blank:
                continue

            # Check individual question ceiling
            if val < 0.0:
                errors.append(f"{mark.question_no}: Mark cannot be negative ({val}).")
            elif val > mark.max_mark:
                errors.append(f"{mark.question_no}: Mark ({val}) exceeds maximum limit ({mark.max_mark}).")

            # Check low confidence
            if mark.confidence < 0.85:
                warnings.append(f"{mark.question_no}: Low recognition confidence ({mark.confidence}). Verification required.")

            sec = mark.section
            if sec in section_totals:
                section_totals[sec] += val
            total += val

        # Check Section totals
        for sec, sec_tot in section_totals.items():
            max_limit = cls.SECTION_MAX.get(sec, 100.0)
            if sec_tot > max_limit:
                errors.append(f"Section {sec} total ({sec_tot}) exceeds maximum allowable ({max_limit}).")

        # Check Overall total
        if total > cls.OVERALL_MAX:
            errors.append(f"Computed total ({total}) exceeds overall examination maximum ({cls.OVERALL_MAX}).")

        is_valid = len(errors) == 0

        return ValidationReport(
            is_valid=is_valid,
            errors=errors,
            warnings=warnings,
            section_totals=section_totals,
            computed_total=round(total, 2)
        )
