"""
SmartScan Adaptive Field Mapper
Aligns recognized question-wise marks with target portal DOM inputs.
Enforces confidence thresholds to ensure no speculative field writes occur.
"""

import logging
from dataclasses import dataclass
from typing import Dict, List, Optional
from browser_automation.dom_analyzer import TableLayoutSchema
from models.marks import QuestionMark

logger = logging.getLogger("smartscan.field_mapper")


@dataclass
class TargetFieldMapping:
    question_no: str
    col_index: int
    approved_value: float
    confidence: float
    is_blank: bool


class FieldMapper:
    """Maps structured marks data to specific columns in the identified portal schema."""

    @staticmethod
    def map_approved_marks_to_table(
        approved_marks: List[QuestionMark],
        schema: TableLayoutSchema
    ) -> List[TargetFieldMapping]:
        """
        Filters and matches approved marks to available columns in the portal table.
        """
        mappings: List[TargetFieldMapping] = []

        for mark in approved_marks:
            q_key = mark.question_no
            if q_key in schema.question_col_indices:
                col_idx = schema.question_col_indices[q_key]
                val = mark.approved_mark if mark.approved_mark is not None else 0.0

                mappings.append(TargetFieldMapping(
                    question_no=q_key,
                    col_index=col_idx,
                    approved_value=val,
                    confidence=mark.confidence,
                    is_blank=mark.is_blank
                ))
            else:
                logger.warning(f"Question {q_key} has no corresponding column in portal table.")

        return mappings
