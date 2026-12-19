"""
SmartScan WebSocket Connection Manager
Handles real-time bi-directional messaging between Desktop Review Panels and Mobile Scanners.
Enforces strict session isolation to prevent cross-faculty data leaks.
"""

import logging
from typing import Dict, Optional, Set
from fastapi import WebSocket

logger = logging.getLogger("smartscan.websocket")


class ConnectionManager:
    def __init__(self):
        # Maps session_id -> WebSocket (Desktop Review Panel)
        self.desktop_connections: Dict[str, WebSocket] = {}

        # Maps session_id -> WebSocket (Paired Mobile Scanner)
        self.mobile_connections: Dict[str, WebSocket] = {}

        # Validated active pairing sessions: session_id -> pairing_metadata
        self.active_sessions: Dict[str, dict] = {}

    async def register_desktop(self, session_id: str, websocket: WebSocket) -> bool:
        """Register a desktop review panel for a specific session."""
        await websocket.accept()
        self.desktop_connections[session_id] = websocket
        self.active_sessions[session_id] = {
            "desktop_connected": True,
            "mobile_paired": session_id in self.mobile_connections
        }
        logger.info(f"Desktop registered for session: {session_id}")
        return True

    async def register_mobile(self, session_id: str, websocket: WebSocket) -> bool:
        """Pair a mobile scanner to an existing desktop session."""
        # Ensure desktop exists before permitting mobile pairing
        if session_id not in self.desktop_connections:
            await websocket.accept()
            await websocket.send_json({
                "type": "ERROR",
                "message": "Desktop session not found or expired. Refresh QR code."
            })
            await websocket.close(code=4004)
            return False

        await websocket.accept()
        self.mobile_connections[session_id] = websocket
        if session_id in self.active_sessions:
            self.active_sessions[session_id]["mobile_paired"] = True

        logger.info(f"Mobile scanner successfully paired with session: {session_id}")

        # Notify desktop panel that mobile scanner has paired
        await self.send_to_desktop(session_id, {
            "type": "MOBILE_PAIRED",
            "session_id": session_id,
            "message": "Mobile camera connected successfully."
        })

        # Confirm pairing to mobile
        await websocket.send_json({
            "type": "PAIRING_SUCCESSFUL",
            "session_id": session_id,
            "message": "Connected to Desktop Review Panel."
        })
        return True

    def disconnect_desktop(self, session_id: str):
        """Clean up disconnected desktop."""
        if session_id in self.desktop_connections:
            del self.desktop_connections[session_id]
        if session_id in self.active_sessions:
            self.active_sessions[session_id]["desktop_connected"] = False
        logger.info(f"Desktop disconnected from session: {session_id}")

    def disconnect_mobile(self, session_id: str):
        """Clean up disconnected mobile."""
        if session_id in self.mobile_connections:
            del self.mobile_connections[session_id]
        if session_id in self.active_sessions:
            self.active_sessions[session_id]["mobile_paired"] = False
        logger.info(f"Mobile disconnected from session: {session_id}")

    async def send_to_desktop(self, session_id: str, data: dict):
        """Relay message/event strictly to the desktop assigned to session_id."""
        websocket = self.desktop_connections.get(session_id)
        if websocket:
            try:
                await websocket.send_json(data)
            except Exception as e:
                logger.error(f"Failed to send message to desktop [{session_id}]: {e}")
                self.disconnect_desktop(session_id)

    async def send_to_mobile(self, session_id: str, data: dict):
        """Relay message/event strictly to the mobile scanner assigned to session_id."""
        websocket = self.mobile_connections.get(session_id)
        if websocket:
            try:
                await websocket.send_json(data)
            except Exception as e:
                logger.error(f"Failed to send message to mobile [{session_id}]: {e}")
                self.disconnect_mobile(session_id)


# Global singleton manager instance
connection_manager = ConnectionManager()
