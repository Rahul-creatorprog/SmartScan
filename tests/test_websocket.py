"""
WebSocket Integration Tests (Phase 1)
Validates bi-directional communication, desktop registration, and mobile pairing handshake.
"""

import pytest
from fastapi.testclient import TestClient
from backend.main import app

client = TestClient(app)


def test_desktop_websocket_lifecycle():
    """Verify that a desktop review panel can connect and exchange ping/pong messages."""
    session_id = "test-session-faculty-101"

    with client.websocket_connect(f"/ws/desktop/{session_id}") as ws_desktop:
        init_data = ws_desktop.receive_json()
        assert init_data["type"] == "DESKTOP_CONNECTED"
        assert init_data["session_id"] == session_id

        # Send Ping
        ws_desktop.send_json({"type": "PING"})
        pong_data = ws_desktop.receive_json()
        assert pong_data["type"] == "PONG"
        assert pong_data["session_id"] == session_id


def test_mobile_pairing_handshake():
    """
    Verify complete mobile-to-desktop pairing workflow:
    1. Desktop connects with session_id.
    2. Mobile connects with same session_id.
    3. Desktop receives MOBILE_PAIRED notification.
    4. Mobile receives PAIRING_SUCCESSFUL notification.
    """
    session_id = "test-session-faculty-202"

    with client.websocket_connect(f"/ws/desktop/{session_id}") as ws_desktop:
        ws_desktop.receive_json()  # Consume DESKTOP_CONNECTED

        # Connect mobile with the matching session_id
        with client.websocket_connect(f"/ws/mobile/{session_id}") as ws_mobile:
            # Desktop should immediately receive notification that mobile paired
            desktop_alert = ws_desktop.receive_json()
            assert desktop_alert["type"] == "MOBILE_PAIRED"
            assert desktop_alert["session_id"] == session_id

            # Mobile receives pairing confirmation
            mobile_ack = ws_mobile.receive_json()
            assert mobile_ack["type"] == "PAIRING_SUCCESSFUL"
            assert mobile_ack["session_id"] == session_id


def test_unregistered_mobile_pairing_rejected():
    """Ensure that mobile cannot connect if no desktop session exists."""
    unregistered_session = "non-existent-session-999"

    with client.websocket_connect(f"/ws/mobile/{unregistered_session}") as ws_mobile:
        error_msg = ws_mobile.receive_json()
        assert error_msg["type"] == "ERROR"
        assert "not found or expired" in error_msg["message"]
