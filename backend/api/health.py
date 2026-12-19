"""
SmartScan System Health & Diagnostic Endpoints
Provides runtime verification, system status, and environment diagnostics.
"""

import os
import sys
import platform
from datetime import datetime, timezone
from fastapi import APIRouter
from backend.config import settings
from database.mongo import ping_database

router = APIRouter(prefix="/api/v1/system", tags=["System Diagnostics"])


@router.get("/health")
async def health_check():
    """
    Returns the operational status of the SmartScan backend engine and database.
    Used by reverse proxies, container healthchecks, and frontend pairing verification.
    """
    db_status = await ping_database()
    return {
        "status": "healthy" if db_status.get("connected") else "degraded",
        "service": settings.PROJECT_NAME,
        "environment": settings.ENVIRONMENT,
        "database": {
            "engine": "MongoDB",
            "url": settings.MONGODB_URL,
            **db_status
        },
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "runtime": {
            "python_version": sys.version.split()[0],
            "os_platform": platform.platform(),
            "pid": os.getpid()
        }
    }


@router.get("/config-check")
async def config_check():
    """
    Safe diagnostic inspection of runtime configuration without leaking sensitive keys.
    """
    return {
        "debug_mode": settings.DEBUG,
        "pairing_token_expiry_minutes": settings.SESSION_PAIRING_EXPIRY_MINUTES,
        "database_engine": "MongoDB",
        "mongodb_database": settings.MONGODB_DB_NAME,
        "storage_paths": {
            "upload_dir": settings.UPLOAD_DIR,
            "processed_dir": settings.PROCESSED_DIR,
            "log_dir": settings.LOG_DIR
        },
        "cors_origins_configured": settings.cors_origins
    }
