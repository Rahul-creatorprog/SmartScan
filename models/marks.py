"""
Marks, Examination Schemes, and Scan Record Document Models (MongoDB)
Designed to represent answer booklet structures, OMR values, and HTR predictions natively in BSON.
"""

from datetime import datetime, timezone
from enum import Enum
from typing import Dict, List, Optional
from pydantic import BaseModel, Field


class SubmissionStatus(str, Enum):
    CAPTURED = "CAPTURED"
    PROCESSING = "PROCESSING"
    REVIEW_REQUIRED = "REVIEW_REQUIRED"
    APPROVED = "APPROVED"
    QUEUED = "QUEUED"
    ENTERING = "ENTERING"
    ENTERED = "ENTERED"
    SAVE_PENDING = "SAVE_PENDING"
    SAVED_AND_VERIFIED = "SAVED_AND_VERIFIED"
    SUBMISSION_UNCERTAIN = "SUBMISSION_UNCERTAIN"
    FAILED = "FAILED"
    REJECTED = "REJECTED"


class QuestionMark(BaseModel):
    """Represents a single question or subdivision mark."""
    question_no: str  # e.g., 'Q1', 'Q7a', 'Q10b'
    section: str      # 'A', 'B', 'C'
    max_mark: float
    recognized_mark: Optional[float] = None
    approved_mark: Optional[float] = None
    is_blank: bool = False
    is_zero: bool = False
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    crop_image_path: Optional[str] = None
    course_outcome: Optional[str] = None  # e.g., 'CO1', 'CO2'


class ScanRecordDoc(BaseModel):
    """
    Stored in MongoDB collection 'scan_records'.
    Holds the full lifecycle of a single scanned booklet.
    """
    scan_id: str = Field(..., description="Unique scan identifier")
    session_id: str = Field(..., description="Desktop session ID")
    faculty_id: Optional[str] = None

    # Student & Exam Identification
    student_reg_no: Optional[str] = None
    reg_no_confidence: float = 0.0
    subject_code: Optional[str] = None
    subject_confidence: float = 0.0

    # Question-Wise Marks
    marks: List[QuestionMark] = []
    section_totals: Dict[str, float] = {}
    total_marks: Optional[float] = None

    # Image Artifacts
    raw_image_path: str
    preprocessed_image_path: Optional[str] = None

    # State & Audit
    status: SubmissionStatus = SubmissionStatus.CAPTURED
    faculty_edited: bool = False
    approved_by: Optional[str] = None
    approved_at: Optional[datetime] = None
    entered_at: Optional[datetime] = None
    verified_at: Optional[datetime] = None
    error_message: Optional[str] = None

    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
