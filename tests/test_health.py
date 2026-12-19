"""
Unit and Integration Tests for SmartScan System Endpoints (Phase 1)
"""

from fastapi.testclient import TestClient
from backend.main import app

client = TestClient(app)


def test_root_endpoint():
    response = client.get("/")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "online"
    assert data["database"] == "MongoDB"
    assert "interfaces" in data or "mobile_scanner_url" in data


def test_health_check():
    response = client.get("/api/v1/system/health")
    assert response.status_code == 200
    data = response.json()
    # status can be 'healthy' or 'degraded' depending on whether local mongod is currently running
    assert data["status"] in ("healthy", "degraded")
    assert data["database"]["engine"] == "MongoDB"
    assert "runtime" in data
    assert "python_version" in data["runtime"]


def test_config_check():
    response = client.get("/api/v1/system/config-check")
    assert response.status_code == 200
    data = response.json()
    assert data["database_engine"] == "MongoDB"
    assert "mongodb_database" in data
    assert "storage_paths" in data
    assert "cors_origins_configured" in data
