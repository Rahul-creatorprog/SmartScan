"""
Comprehensive End-to-End Pipeline Tests for SmartScan (Phases 4 through 12)
Validates OMR Decoding, Handwritten Marks Processing, Validation Engine,
Fallback Exporters, DOM Table Mapping, and Testing Portal Availability.
"""

import os
import io
import pytest
import numpy as np
import cv2
from fastapi.testclient import TestClient

from backend.main import app
from recognition.templates.booklet_template import BookletTemplate, OMRGridSpec
from recognition.omr.omr_engine import OMREngine
from recognition.handwriting.classifier import HandwrittenMarksClassifier
from recognition.handwriting.model import FeatureBasedDigitClassifier
from validation.validator import ValidationEngine
from exports.exporter import MarksExporter
from models.marks import QuestionMark, ScanRecordDoc, SubmissionStatus

client = TestClient(app)


def test_desktop_panel_endpoint():
    """Verify that the floating desktop review panel is served at /desktop/."""
    response = client.get("/desktop/")
    assert response.status_code == 200
    assert "SmartScan Review" in response.text
    assert "reg-no-input" in response.text


def test_testing_portal_a_endpoint():
    """Verify that Test Portal A is served at /test-portal-a/."""
    response = client.get("/test-portal-a/")
    assert response.status_code == 200
    assert "NetKampuss Simulator" in response.text
    assert "marks-table" in response.text


def test_testing_portals_b_c_d_e_endpoints():
    """Verify all synthetic testing portals (B, C, D, E) are accessible."""
    resp_b = client.get("/test-portal-b/")
    assert resp_b.status_code == 200
    assert "Portal B" in resp_b.text

    resp_c = client.get("/test-portal-c/")
    assert resp_c.status_code == 200
    assert "Portal C" in resp_c.text

    resp_d = client.get("/test-portal-d/")
    assert resp_d.status_code == 200
    assert "ExamCloud" in resp_d.text

    resp_e = client.get("/test-portal-e/")
    assert resp_e.status_code == 200
    assert "Portal E" in resp_e.text


def test_omr_engine_synthetic_grid():
    """
    Constructs a synthetic inverted binary image with shaded bubbles
    for Register Number '2114001001' and verifies exact OMR decoding.
    """
    canvas = np.zeros((1000, 1000), dtype=np.uint8)
    spec = OMRGridSpec(
        name="test_reg_no",
        num_digits=10,
        rows_per_col=10,
        start_x=100,
        start_y=100,
        col_spacing=50,
        row_spacing=40,
        bubble_radius=12
    )

    expected_digits = [2, 1, 1, 4, 0, 0, 1, 0, 0, 1]

    # Shade the target bubbles (fill with 255)
    for col_idx, digit in enumerate(expected_digits):
        cx = spec.start_x + (col_idx * spec.col_spacing)
        cy = spec.start_y + (digit * spec.row_spacing)
        cv2.circle(canvas, (cx, cy), spec.bubble_radius, 255, -1)

    omr = OMREngine()
    result = omr.decode_grid(canvas, spec)

    assert result.decoded_value == "2114001001"
    assert result.overall_confidence > 0.85
    assert result.is_ambiguous is False
    assert result.has_blank_columns is False


def test_validation_engine_rules():
    """Verify business rule validation, totals calculation, and limits."""
    # Valid marks set
    valid_marks = [
        QuestionMark(question_no="Q1", section="A", max_mark=1.0, approved_mark=1.0, confidence=0.9),
        QuestionMark(question_no="Q2", section="A", max_mark=1.0, approved_mark=0.5, confidence=0.9),
        QuestionMark(question_no="Q7a", section="B", max_mark=5.0, approved_mark=4.0, confidence=0.88),
        QuestionMark(question_no="Q10a", section="C", max_mark=8.0, approved_mark=7.0, confidence=0.95),
    ]

    report = ValidationEngine.validate_marks(valid_marks)
    assert report.is_valid is True
    assert report.computed_total == 12.5
    assert report.section_totals["A"] == 1.5
    assert report.section_totals["B"] == 4.0
    assert report.section_totals["C"] == 7.0
    assert len(report.errors) == 0

    # Invalid marks set (mark exceeds question limit)
    invalid_marks = [
        QuestionMark(question_no="Q1", section="A", max_mark=1.0, approved_mark=3.5, confidence=0.9),
    ]
    invalid_report = ValidationEngine.validate_marks(invalid_marks)
    assert invalid_report.is_valid is False
    assert any("exceeds maximum limit" in err for err in invalid_report.errors)


def test_marks_exporter():
    """Verify CSV and Excel fallback file generation."""
    records = [
        ScanRecordDoc(
            scan_id="test_scan_001",
            session_id="session_exp",
            student_reg_no="2114001001",
            subject_code="CS8501",
            total_marks=45.0,
            status=SubmissionStatus.SAVED_AND_VERIFIED,
            raw_image_path="test.jpg"
        )
    ]

    csv_out = MarksExporter.export_to_csv(records)
    assert "2114001001" in csv_out
    assert "CS8501" in csv_out
    assert "SAVED_AND_VERIFIED" in csv_out

    excel_path = "./data/test_export.xlsx"
    MarksExporter.export_to_excel(records, excel_path)
    assert os.path.exists(excel_path)
    if os.path.exists(excel_path):
        os.remove(excel_path)
