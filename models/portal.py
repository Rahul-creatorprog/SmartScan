"""
Portal Configuration Document Model (MongoDB)
Stores learned/verified DOM mapping schemas for different examination portals.
"""

from datetime import datetime, timezone
from typing import Dict, List, Optional
from pydantic import BaseModel, Field


class FieldLocator(BaseModel):
    """Playwright locator specification for a target input field."""
    selector_type: str  # role, label, text, placeholder, css, xpath
    selector_value: str
    attribute_filters: Optional[Dict[str, str]] = None


class PortalConfigDoc(BaseModel):
    """
    Stored in MongoDB collection 'portal_configs'.
    Maps semantic exam concepts to portal-specific DOM locators.
    """
    portal_id: str = Field(..., description="Unique portal identifier (e.g. 'netkampuss_v1', 'test_portal_a')")
    portal_name: str
    base_url: str
    url_pattern: str

    # Layout Strategy
    layout_type: str = Field(..., description="horizontal_table, individual_form, vertical_table, dynamic_spa")

    # Mapping Locators
    student_row_selector: Optional[str] = None
    reg_no_locator: Optional[FieldLocator] = None
    question_field_locators: Dict[str, FieldLocator] = Field(default_factory=dict)
    save_button_locator: Optional[FieldLocator] = None
    confirmation_indicator_locator: Optional[FieldLocator] = None

    # Status
    is_verified: bool = False
    verified_by: Optional[str] = None
    verified_at: Optional[datetime] = None

    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
