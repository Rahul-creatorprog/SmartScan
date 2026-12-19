"""
SmartScan Browser Automation Session Manager
Maintains stateful isolated browser contexts and active page tracking for each faculty member.
"""

import logging
from typing import Dict, Optional, Any
from datetime import datetime, timezone
from dataclasses import dataclass, field

logger = logging.getLogger("smartscan.browser_session")


@dataclass
class FacultyBrowserSession:
    session_id: str
    faculty_id: str
    current_url: str = "about:blank"
    page_type: str = "UNKNOWN"          # LOGIN_PAGE, DASHBOARD, MARKS_ENTRY_PAGE, UNKNOWN
    is_marks_entry_page: bool = False
    connected_mobile_paired: bool = False
    active_scan_id: Optional[str] = None
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    last_activity_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


class BrowserSessionManager:
    """Manages active faculty browser sessions in memory with persistence sync."""
    def __init__(self):
        self._sessions: Dict[str, FacultyBrowserSession] = {}

    def get_or_create_session(self, session_id: str, faculty_id: str = "anonymous_faculty") -> FacultyBrowserSession:
        if session_id not in self._sessions:
            self._sessions[session_id] = FacultyBrowserSession(
                session_id=session_id,
                faculty_id=faculty_id
            )
            logger.info(f"Created browser session: {session_id}")
        return self._sessions[session_id]

    def get_session(self, session_id: str) -> Optional[FacultyBrowserSession]:
        return self._sessions.get(session_id)

    def update_page_state(self, session_id: str, url: str, page_type: str, is_marks_entry: bool):
        session = self.get_or_create_session(session_id)
        session.current_url = url
        session.page_type = page_type
        session.is_marks_entry_page = is_marks_entry
        session.last_activity_at = datetime.now(timezone.utc)
        logger.info(f"Session [{session_id}] navigated to {url} (Type: {page_type})")

    def terminate_session(self, session_id: str):
        if session_id in self._sessions:
            del self._sessions[session_id]
            logger.info(f"Terminated browser session: {session_id}")


session_manager = BrowserSessionManager()
