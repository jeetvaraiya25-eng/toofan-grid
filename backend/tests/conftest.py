"""Isolated SQLite databases for each test."""

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

OPERATOR_TOKEN = "test-operator-token"
AUTH = {"Authorization": f"Bearer {OPERATOR_TOKEN}"}


@pytest.fixture
def database_path(tmp_path, monkeypatch):
    path = tmp_path / "test.db"
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{path}")
    monkeypatch.setenv("OPERATOR_API_TOKEN", OPERATOR_TOKEN)
    monkeypatch.setenv("CORS_ALLOW_ORIGIN", "http://localhost:3000")
    monkeypatch.setenv("AI_PROVIDER", "")
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("GEMINI_MODEL", "")
    monkeypatch.setenv("FEATHERLESS_API_KEY", "")
    monkeypatch.setenv("FEATHERLESS_MODEL", "")
    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "")
    monkeypatch.setenv("SMS_GATEWAY_SIGNING_KEY", "")
    monkeypatch.setenv("SMS_GATEWAY_DEVICE_ID", "")
    from app.config import get_settings
    from app.database.session import reset_engine

    get_settings.cache_clear()
    reset_engine()
    return path


@pytest.fixture
def migrated(database_path):
    command.upgrade(Config("alembic.ini"), "head")
    return database_path


@pytest.fixture
def client(migrated):
    from app.main import create_app

    with TestClient(create_app()) as test_client:
        yield test_client


@pytest.fixture
def seeded(client):
    from app.database.session import get_sessionmaker
    from app.seed import apply_seed

    session = get_sessionmaker()()
    try:
        assert apply_seed(session) == "seeded"
        session.commit()
    finally:
        session.close()
    return client
