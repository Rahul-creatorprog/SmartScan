"""
SmartScan WebSocket Endpoint Routes
Handles bi-directional connection handshakes and message routing.
"""

import json
import logging
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from backend.websocket.connection_manager import connection_manager

logger = logging.getLogger("smartscan.ws_routes")
router = APIRouter(prefix="/ws", tags=["Real-time Communication"])


@router.websocket("/desktop/{session_id}")
async def websocket_desktop_endpoint(websocket: WebSocket, session_id: str):
    """
    WebSocket endpoint for the SmartScan Desktop Floating Review Panel.
    Listens for session events, status updates, and commands from the desktop.
    """
    await connection_manager.register_desktop(session_id, websocket)
    try:
        # Acknowledge connection
        await websocket.send_json({
            "type": "DESKTOP_CONNECTED",
            "session_id": session_id,
            "message": "Desktop session active and listening."
        })

        while True:
            # Keep socket alive and process incoming desktop actions (e.g. ping, approvals)
            data_text = await websocket.receive_text()
            try:
                payload = json.loads(data_text)
                msg_type = payload.get("type", "UNKNOWN")

                if msg_type == "PING":
                    await websocket.send_json({"type": "PONG", "session_id": session_id})
                elif msg_type == "ECHO":
                    await websocket.send_json({"type": "ECHO_REPLY", "payload": payload})
                else:
                    logger.info(f"Desktop [{session_id}] received message: {msg_type}")
            except json.JSONDecodeError:
                await websocket.send_json({"type": "ERROR", "message": "Invalid JSON payload."})

    except WebSocketDisconnect:
        connection_manager.disconnect_desktop(session_id)
    except Exception as e:
        logger.error(f"Unexpected error in desktop websocket [{session_id}]: {e}")
        connection_manager.disconnect_desktop(session_id)


@router.websocket("/mobile/{session_id}")
async def websocket_mobile_endpoint(websocket: WebSocket, session_id: str):
    """
    WebSocket endpoint for the Mobile Scanning Web Client.
    Relays capture progress, scan status, and telemetry to the paired desktop panel.
    """
    paired = await connection_manager.register_mobile(session_id, websocket)
    if not paired:
        return

    try:
        while True:
            data_text = await websocket.receive_text()
            try:
                payload = json.loads(data_text)
                msg_type = payload.get("type", "UNKNOWN")

                if msg_type == "PING":
                    await websocket.send_json({"type": "PONG", "session_id": session_id})
                elif msg_type == "SCAN_PROGRESS":
                    # Forward scan status directly to the desktop review panel
                    await connection_manager.send_to_desktop(session_id, {
                        "type": "SCAN_PROGRESS_UPDATE",
                        "status": payload.get("status", "scanning"),
                        "details": payload.get("details", {})
                    })
                else:
                    logger.info(f"Mobile [{session_id}] message: {msg_type}")
            except json.JSONDecodeError:
                await websocket.send_json({"type": "ERROR", "message": "Invalid JSON payload."})

    except WebSocketDisconnect:
        connection_manager.disconnect_mobile(session_id)
        # Inform desktop that mobile scanner disconnected
        await connection_manager.send_to_desktop(session_id, {
            "type": "MOBILE_DISCONNECTED",
            "session_id": session_id,
            "message": "Mobile camera disconnected."
        })
    except Exception as e:
        logger.error(f"Unexpected error in mobile websocket [{session_id}]: {e}")
        connection_manager.disconnect_mobile(session_id)
