"""
Standardized Answer Booklet Front-Page Coordinate Schema
Defines physical pixel regions of interest (ROIs) on a normalized A4 canvas (1654 x 2339).
Configurable to support various institutional examination formats.
"""

from dataclasses import dataclass, field
from typing import Dict, List, Tuple


@dataclass
class BoundingBox:
    x: int
    y: int
    width: int
    height: int

    @property
    def x2(self) -> int:
        return self.x + self.width

    @property
    def y2(self) -> int:
        return self.y + self.height

    def to_slice(self) -> Tuple[slice, slice]:
        return slice(self.y, self.y2), slice(self.x, self.x2)


@dataclass
class OMRGridSpec:
    """Specification for a vertical column or grid of OMR bubbles."""
    name: str
    num_digits: int                     # Number of columns (e.g. 10 for Register Number)
    rows_per_col: int = 10              # Digits 0 to 9
    start_x: int = 120
    start_y: int = 380
    col_spacing: int = 38               # Horizontal distance between column centers
    row_spacing: int = 34               # Vertical distance between bubble centers
    bubble_radius: int = 12             # Radius of each bubble in pixels


@dataclass
class QuestionBoxSpec:
    """Specification for a handwritten marks entry box."""
    question_no: str
    section: str                        # 'A', 'B', 'C'
    max_marks: float
    course_outcome: str                 # 'CO1', 'CO2', etc.
    box: BoundingBox                    # ROI coordinates for handwritten mark


class BookletTemplate:
    """
    Standardized Front Page Layout Configuration.
    Supports Section A (Q1-Q6, 1 mk), Section B (Q7-Q9, 5 mks), Section C (Q10-Q12, 8 mks).
    """
    CANVAS_WIDTH = 1654
    CANVAS_HEIGHT = 2339

    # Student Register Number (10 columns, digits 0-9)
    REGISTER_NO_OMR = OMRGridSpec(
        name="student_reg_no",
        num_digits=10,
        rows_per_col=10,
        start_x=220,
        start_y=380,
        col_spacing=46,
        row_spacing=38,
        bubble_radius=13
    )

    # Subject Code (6 columns, alphanumeric/numeric)
    SUBJECT_CODE_OMR = OMRGridSpec(
        name="subject_code",
        num_digits=6,
        rows_per_col=10,
        start_x=860,
        start_y=380,
        col_spacing=46,
        row_spacing=38,
        bubble_radius=13
    )

    # Handwritten Question Mark Boxes
    QUESTION_BOXES: List[QuestionBoxSpec] = [
        # Section A: Questions 1 to 6 (Max: 1 mark each)
        QuestionBoxSpec("Q1", "A", 1.0, "CO1", BoundingBox(380, 960, 110, 65)),
        QuestionBoxSpec("Q2", "A", 1.0, "CO1", BoundingBox(380, 1035, 110, 65)),
        QuestionBoxSpec("Q3", "A", 1.0, "CO2", BoundingBox(380, 1110, 110, 65)),
        QuestionBoxSpec("Q4", "A", 1.0, "CO2", BoundingBox(380, 1185, 110, 65)),
        QuestionBoxSpec("Q5", "A", 1.0, "CO3", BoundingBox(380, 1260, 110, 65)),
        QuestionBoxSpec("Q6", "A", 1.0, "CO3", BoundingBox(380, 1335, 110, 65)),

        # Section B: Questions 7 to 9 (Subdivisions a & b, Max: 5 marks each)
        QuestionBoxSpec("Q7a", "B", 5.0, "CO2", BoundingBox(820, 960, 110, 65)),
        QuestionBoxSpec("Q7b", "B", 5.0, "CO2", BoundingBox(945, 960, 110, 65)),
        QuestionBoxSpec("Q8a", "B", 5.0, "CO3", BoundingBox(820, 1055, 110, 65)),
        QuestionBoxSpec("Q8b", "B", 5.0, "CO3", BoundingBox(945, 1055, 110, 65)),
        QuestionBoxSpec("Q9a", "B", 5.0, "CO4", BoundingBox(820, 1150, 110, 65)),
        QuestionBoxSpec("Q9b", "B", 5.0, "CO4", BoundingBox(945, 1150, 110, 65)),

        # Section C: Questions 10 to 12 (Subdivisions a & b, Max: 8 marks each)
        QuestionBoxSpec("Q10a", "C", 8.0, "CO4", BoundingBox(1260, 960, 110, 65)),
        QuestionBoxSpec("Q10b", "C", 8.0, "CO4", BoundingBox(1385, 960, 110, 65)),
        QuestionBoxSpec("Q11a", "C", 8.0, "CO5", BoundingBox(1260, 1055, 110, 65)),
        QuestionBoxSpec("Q11b", "C", 8.0, "CO5", BoundingBox(1385, 1055, 110, 65)),
        QuestionBoxSpec("Q12a", "C", 8.0, "CO5", BoundingBox(1260, 1150, 110, 65)),
        QuestionBoxSpec("Q12b", "C", 8.0, "CO5", BoundingBox(1385, 1150, 110, 65)),
    ]
