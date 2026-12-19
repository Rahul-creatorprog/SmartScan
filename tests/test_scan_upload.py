"""
Integration Tests for SmartScan Booklet Upload & Mobile Ingestion (Phase 2)
"""

import io
import os
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from backend.main import app

client = TestClient(app)


def create_dummy_jpeg_bytes() -> bytes:
    """Generates a minimal valid in-memory JPEG image for testing."""
    file_bytes = io.BytesIO()
    img = Image.new("RGB", (320, 240), color=(255, 255, 255))
    img.save(file_bytes, format="JPEG")
    return file_bytes.getvalue()


def test_mobile_static_endpoint():
    """Verify that the mobile scanning web interface is served at /mobile/."""
    response = client.get("/mobile/")
    assert response.status_code == 200
    assert "SmartScan - Mobile Scanner" in response.text
    assert "camera-stream" in response.text


def test_upload_booklet_success():
    """Verify successful upload, disk persistence, and response structure."""
    jpeg_bytes = create_dummy_jpeg_bytes()
    session_id = "test-session-upload-001"

    files = {
        "file": ("test_booklet.jpg", jpeg_bytes, "image/jpeg")
    }
    data = {
        "session_id": session_id,
        "client_timestamp": "2026-11-27T00:00:00Z"
    }

    response = client.post("/api/v1/scan/upload", files=files, data=data)
    assert response.status_code == 200

    result = response.json()
    assert result["status"] == "success"
    assert "scan_id" in result
    assert result["session_id"] == session_id
    assert os.path.exists(result["file_path"])

    # Clean up the test files
    if os.path.exists(result.get("raw_file_path", "")):
        os.remove(result["raw_file_path"])
    if os.path.exists(result.get("processed_file_path", "")):
        os.remove(result["processed_file_path"])


def test_upload_booklet_invalid_mime():
    """Verify that uploading an unsupported file format (e.g. text/plain) is rejected."""
    fake_txt = io.BytesIO(b"this is not an image")
    files = {
        "file": ("malicious.txt", fake_txt, "text/plain")
    }
    data = {"session_id": "test-session-invalid"}

    response = client.post("/api/v1/scan/upload", files=files, data=data)
    assert response.status_code == 415
    assert "Unsupported image format" in response.json()["detail"]


def test_upload_broadcasts_to_desktop_websocket():
    """
    Verify real-time coordination:
    When a desktop review panel is connected, uploading an image via the mobile API
    must trigger an immediate SCAN_UPLOADED WebSocket message to that specific desktop.
    """
    session_id = "test-session-broadcast-99"
    jpeg_bytes = create_dummy_jpeg_bytes()

    with client.websocket_connect(f"/ws/desktop/{session_id}") as ws_desktop:
        init_event = ws_desktop.receive_json()
        assert init_event["type"] == "DESKTOP_CONNECTED"

        # Simulate mobile image upload
        files = {"file": ("sheet.jpg", jpeg_bytes, "image/jpeg")}
        data = {"session_id": session_id}
        upload_resp = client.post("/api/v1/scan/upload", files=files, data=data)
        assert upload_resp.status_code == 200
        scan_id = upload_resp.json()["scan_id"]

        # Desktop should receive real-time notification
        desktop_msg = ws_desktop.receive_json()
        assert desktop_msg["type"] in ("SCAN_UPLOADED", "RECOGNITION_COMPLETE")
        assert desktop_msg["scan_id"] == scan_id
        assert desktop_msg["session_id"] == session_id
        assert desktop_msg["status"] in ("CAPTURED", "PROCESSING", "REVIEW_REQUIRED")

        # Cleanup
        if os.path.exists(upload_resp.json().get("raw_file_path", "")):
            os.remove(upload_resp.json()["raw_file_path"])
        if os.path.exists(upload_resp.json().get("processed_file_path", "")):
            os.remove(upload_resp.json()["processed_file_path"])
