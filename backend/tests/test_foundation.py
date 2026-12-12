"""Health, readiness, authentication, migration, and production configuration."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import inspect

from tests.conftest import AUTH, OPERATOR_TOKEN


def test_health_does_not_require_auth_or_a_database(database_path):
    from app.main import create_app

    with TestClient(create_app()) as client:
        response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert not database_path.exists()


def test_ready_when_the_database_answers(client):
    response = client.get("/ready")
    assert response.status_code == 200
    assert response.json() == {"status": "ready", "checks": {"database": "ok"}}


def test_ready_reports_postgres_failure_without_sqlite(tmp_path, monkeypatch):
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://user:pass@127.0.0.1:1/none")
    monkeypatch.setenv("OPERATOR_API_TOKEN", OPERATOR_TOKEN)
    from app.config import get_settings
    from app.database.session import reset_engine
    from app.main import create_app

    get_settings.cache_clear()
    reset_engine()
    with TestClient(create_app()) as client:
        response = client.get("/ready")
    body = response.json()
    assert response.status_code == 503
    assert body == {"status": "not_ready", "checks": {"database": "unavailable"}}
    assert "password" not in response.text
    assert "127.0.0.1" not in response.text
    assert not (tmp_path / "toofan_dev.db").exists()
    get_settings.cache_clear()
    reset_engine()


def test_production_rejects_sqlite_and_an_empty_token(monkeypatch):
    from app.config import get_settings

    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DATABASE_URL", "sqlite:///./toofan_dev.db")
    monkeypatch.setenv("OPERATOR_API_TOKEN", "token")
    get_settings.cache_clear()
    with pytest.raises(RuntimeError, match="PostgreSQL"):
        get_settings()

    monkeypatch.setenv("DATABASE_URL", "postgresql://user:pass@localhost:5432/toofan")
    monkeypatch.setenv("OPERATOR_API_TOKEN", "")
    get_settings.cache_clear()
    with pytest.raises(RuntimeError, match="OPERATOR_API_TOKEN"):
        get_settings()
    get_settings.cache_clear()


def test_operator_auth_accepts_only_the_configured_token(client):
    missing = client.get("/api/v1/dashboard/summary")
    wrong = client.get("/api/v1/dashboard/summary", headers={"Authorization": "Bearer wrong-token"})
    valid = client.get("/api/v1/dashboard/summary", headers=AUTH)
    assert missing.status_code == 401
    assert wrong.status_code == 401
    assert missing.json() == wrong.json()
    assert missing.json()["error"]["code"] == "unauthorized"
    assert valid.status_code == 200


def test_migration_creates_the_documented_tables(migrated):
    from app.database.session import get_engine

    names = set(inspect(get_engine()).get_table_names())
    expected = {
        "disaster_events",
        "villages",
        "warehouses",
        "road_nodes",
        "road_edges",
        "incoming_messages",
        "extracted_reports",
        "incidents",
        "duplicate_candidates",
        "demand_records",
        "allocation_runs",
        "allocation_items",
        "road_disruptions",
        "audit_events",
    }
    assert expected <= names


def test_invalid_identifier_and_missing_resources(seeded):
    invalid = seeded.get("/api/v1/villages/not-a-uuid", headers=AUTH)
    missing = seeded.get(f"/api/v1/villages/{uuid4()}", headers=AUTH)
    missing_warehouse = seeded.get(f"/api/v1/warehouses/{uuid4()}", headers=AUTH)
    bad_limit = seeded.get("/api/v1/villages?limit=0", headers=AUTH)
    assert invalid.status_code == 422
    assert invalid.json()["error"]["code"] == "validation_error"
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "not_found"
    assert missing_warehouse.status_code == 404
    assert bad_limit.status_code == 422
