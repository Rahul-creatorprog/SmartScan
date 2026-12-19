"""
SmartScan Central Backend Server
Main FastAPI application entry point.
"""

import os
import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from backend.config import settings
from backend.api.health import router as health_router
from backend.api.scan import router as scan_router
from backend.websocket.routes import router as ws_router
from database.mongo import connect_to_mongo, close_mongo_connection
from browser_automation.browser_manager import managed_browser

logging.basicConfig(
    level=logging.DEBUG if settings.DEBUG else logging.INFO,
    format="%(asctime)s [%(levelname)s] [%(name)s]: %(message)s",
    handlers=[logging.StreamHandler()]
)
logger = logging.getLogger("smartscan.server")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Lifecycle startup and shutdown management."""
    logger.info("Initializing SmartScan System Server...")
    os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
    os.makedirs(settings.PROCESSED_DIR, exist_ok=True)
    os.makedirs(settings.LOG_DIR, exist_ok=True)

    await connect_to_mongo()
    yield
    await close_mongo_connection()
    await managed_browser.shutdown()
    logger.info("SmartScan shutdown complete.")


app = FastAPI(
    title=settings.PROJECT_NAME,
    description="Intelligent Examination Marks Entry Automation System - Unified Production Suite",
    version="1.0.0-complete",
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health_router)
app.include_router(scan_router)
app.include_router(ws_router)

# Mount Static Frontends & Testing Portals
base_dir = os.path.dirname(os.path.dirname(__file__))

# 1. User Frontends
mobile_dir = os.path.join(base_dir, "frontend", "mobile")
if os.path.exists(mobile_dir):
    app.mount("/mobile", StaticFiles(directory=mobile_dir, html=True), name="mobile")

desktop_dir = os.path.join(base_dir, "frontend", "desktop")
if os.path.exists(desktop_dir):
    app.mount("/desktop", StaticFiles(directory=desktop_dir, html=True), name="desktop")

# 2. Synthetic Testing Portals (A through E)
for portal_key in ["portal_a", "portal_b", "portal_c", "portal_d", "portal_e"]:
    portal_dir = os.path.join(base_dir, "testing_portals", portal_key)
    route_name = f"/test-{portal_key.replace('_', '-')}"
    if os.path.exists(portal_dir):
        app.mount(route_name, StaticFiles(directory=portal_dir, html=True), name=portal_key)


@app.get("/")
async def root():
    return {
        "system": settings.PROJECT_NAME,
        "status": "online",
        "database": "MongoDB",
        "interfaces": {
            "mobile_scanner": "/mobile/?session=faculty-101",
            "desktop_review_panel": "/desktop/?session=faculty-101",
            "test_portal_a_horizontal": "/test-portal-a/",
            "test_portal_b_individual": "/test-portal-b/",
            "test_portal_c_vertical": "/test-portal-c/",
            "test_portal_d_spa": "/test-portal-d/",
            "test_portal_e_paginated": "/test-portal-e/",
            "api_documentation": "/docs",
            "health_check": "/api/v1/system/health"
        }
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host=settings.HOST, port=settings.PORT, reload=settings.DEBUG)
