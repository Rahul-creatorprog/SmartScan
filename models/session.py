"""
Session and Mobile Pairing Document Models (MongoDB)
"""

from datetime import datetime, timezone
from typing import Optional
from pydantic import BaseModel, Field


class PairingTokenDoc(BaseModel):
    """
    Stored in MongoDB collection 'pairing_tokens'.
    Utilizes MongoDB TTL index on 'created_at' to self-purge after expiry.
    """
    token: str = Field(..., description="Unique ephemeral pairing token (UUIDv4)")
    session_id: str = Field(..., description="Desktop review panel session identifier")
    faculty_id: Optional[str] = Field(None, description="Authenticated faculty user identifier")
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    is_used: bool = Field(default=False)
    paired_at: Optional[datetime] = None


class BrowserSessionDoc(BaseModel):
    """
    Stored in MongoDB collection 'browser_sessions'.
    Tracks active managed browser instances and associated portal state.
    """
    session_id: str = Field(..., description="Unique browser session ID")
    faculty_id: str = Field(..., description="Faculty identifier")
    current_portal_url: Optional[str] = None
    portal_type: Optional[str] = None
    is_marks_entry_page: bool = False
    status: str = Field(default="ACTIVE")  # ACTIVE, IDLE, TERMINATED
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    last_activity_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
