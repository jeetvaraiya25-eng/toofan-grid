"""SMS Gateway webhook, Gemini failure categories, and duplicate similarity."""

import hashlib
import hmac
import json
import time

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.intelligence.duplicates import should_suggest
from app.intelligence.featherless import ProviderError
from app.intelligence.gemini import classify_gemini_error, complete
from tests.conftest import AUTH


def _signed(body: dict, secret: str, timestamp: str | None = None) -> tuple[bytes, dict]:
    raw = json.dumps(body).encode()
    stamp = str(int(time.time())) if timestamp is None else timestamp
    digest = hmac.new(secret.encode(), raw + stamp.encode(), hashlib.sha256).hexdigest()
    return raw, {"X-Timestamp": stamp, "X-Signature": digest, "Content-Type": "application/json"}


def _received(text: str = "Synthetic Danpur needs 4 relief kits", envelope: str = "evt-1") -> dict:
    return {
        "deviceId": "device-1",
        "event": "sms:received",
        "id": envelope,
        "webhookId": "wh-1",
        "payload": {
            "messageId": "m1",
            "message": text,
            "sender": "+910000000001",
            "recipient": "+910000000002",
            "simNumber": 1,
            "receivedAt": "2026-12-12T10:00:00+00:00",
        },
    }


def test_android_webhook_requires_a_signature_and_discards_phone_numbers(seeded, monkeypatch):
    closed = seeded.post("/api/v1/webhooks/android-sms/sms", json=_received())
    assert closed.status_code == 501
    secret = "gateway-test-secret"
    monkeypatch.setenv("SMS_GATEWAY_SIGNING_KEY", secret)
    get_settings.cache_clear()
    raw, headers = _signed(_received(), secret)
    bad = seeded.post("/api/v1/webhooks/android-sms/sms", content=raw, headers={**headers, "X-Signature": "0" * 64})
    assert bad.status_code == 401
    stale, stale_headers = _signed(_received(), secret, timestamp="100")
    assert seeded.post("/api/v1/webhooks/android-sms/sms", content=stale, headers=stale_headers).status_code == 401
    accepted = seeded.post("/api/v1/webhooks/android-sms/sms", content=raw, headers=headers)
    assert accepted.status_code == 200, accepted.text
    body = accepted.json()
    assert body["status"] == "accepted"
    assert "+910000000001" not in accepted.text
    replay = seeded.post("/api/v1/webhooks/android-sms/sms", content=raw, headers=headers)
    assert replay.json()["status"] == "replayed"
    messages = seeded.get("/api/v1/messages?source=android_sms", headers=AUTH).json()
    assert messages["page"]["total"] == 1
    report = seeded.get(f"/api/v1/extracted-reports/{messages['data'][0]['extracted_report_id']}", headers=AUTH).json()
    assert report["status"] == "needs_review"
    assert report["reported_kit_quantity"] == 4
    assert "not a language model" in report["evidence_summary"]
    assert seeded.get("/api/v1/demand/verified", headers=AUTH).json()["total_verified_kits"] == 90
    audit = seeded.get("/api/v1/audit-events", headers=AUTH).text
    assert "+910000000001" not in audit
    assert "+910000000002" not in audit
    other, other_headers = _signed(_received("Synthetic Danpur needs 9 relief kits"), secret)
    conflict = seeded.post("/api/v1/webhooks/android-sms/sms", content=other, headers=other_headers)
    assert conflict.status_code == 409
    ignored_body = {"deviceId": "device-1", "event": "sms:sent", "id": "evt-2", "payload": {"messageId": "out"}}
    ignored_raw, ignored_headers = _signed(ignored_body, secret)
    ignored = seeded.post("/api/v1/webhooks/android-sms/sms", content=ignored_raw, headers=ignored_headers)
    assert ignored.json()["status"] == "ignored"
    assert seeded.get("/api/v1/messages?source=android_sms", headers=AUTH).json()["page"]["total"] == 1
    monkeypatch.setenv("SMS_GATEWAY_DEVICE_ID", "other-device")
    get_settings.cache_clear()
    fresh, fresh_headers = _signed(_received(envelope="evt-3"), secret)
    assert seeded.post("/api/v1/webhooks/android-sms/sms", content=fresh, headers=fresh_headers).status_code == 401


def test_webhook_rejects_a_missing_signature_bad_json_and_an_oversized_body(seeded, monkeypatch):
    secret = "gateway-test-secret"
    monkeypatch.setenv("SMS_GATEWAY_SIGNING_KEY", secret)
    get_settings.cache_clear()
    raw = b'{"event":"sms:received"}'
    stamp = str(int(time.time()))
    missing = seeded.post(
        "/api/v1/webhooks/android-sms/sms",
        content=raw,
        headers={"X-Timestamp": stamp, "Content-Type": "application/json"},
    )
    assert missing.status_code == 401
    bad = b"not-json"
    digest = hmac.new(secret.encode(), bad + stamp.encode(), hashlib.sha256).hexdigest()
    invalid = seeded.post(
        "/api/v1/webhooks/android-sms/sms",
        content=bad,
        headers={"X-Timestamp": stamp, "X-Signature": digest, "Content-Type": "application/json"},
    )
    assert invalid.status_code == 422
    oversized = seeded.post(
        "/api/v1/webhooks/android-sms/sms",
        content=b"x" * 100_001,
        headers={"X-Timestamp": stamp, "X-Signature": "0" * 64, "Content-Type": "application/json"},
    )
    assert oversized.status_code == 413
    assert seeded.get("/api/v1/messages?source=android_sms", headers=AUTH).json()["page"]["total"] == 0


def test_webhook_listener_does_not_mount_operator_routes(database_path):
    from app.main import create_app

    with TestClient(create_app(webhook_only=True)) as client:
        assert client.get("/health").json()["listener"] == "android-sms-webhook"
        assert client.get("/api/v1/dashboard/summary").status_code == 404
        assert client.get("/api/v1/messages").status_code == 404


def test_gemini_categories_do_not_retry_quota(monkeypatch):
    from app.intelligence import gemini as gemini_client

    class Quota(Exception):
        code = 429

        def __str__(self):
            return "You exceeded your current quota"

    class Rate(Exception):
        code = 429

        def __str__(self):
            return "Please retry in 2s"

    assert classify_gemini_error(Quota()) == ("quota", 429)
    assert classify_gemini_error(Rate()) == ("rate_limit", 429)
    assert classify_gemini_error(TimeoutError("timed out"))[0] == "timeout"
    gemini_client.QUOTA_EXHAUSTED = True
    settings = Settings(gemini_api_key="test-key", gemini_model="gemini-3.5-flash-lite", gemini_max_retries=1)
    try:
        with pytest.raises(ProviderError) as caught:
            complete(settings, "Synthetic Danpur needs 4 relief kits", ["Synthetic Danpur"])
        assert caught.value.code == "quota"
    finally:
        gemini_client.QUOTA_EXHAUSTED = False


def test_gemini_rate_limit_retries_then_stops(monkeypatch):
    from app.intelligence import gemini as gemini_client

    calls = {"n": 0}

    class Rate(Exception):
        code = 429

        def __str__(self):
            return "Please retry in 1s"

    class FakeModels:
        def generate_content(self, **_kwargs):
            calls["n"] += 1
            raise Rate()

    class FakeClient:
        def __init__(self, **_kwargs):
            self.models = FakeModels()

    monkeypatch.setattr("google.genai.Client", FakeClient)
    monkeypatch.setattr(gemini_client.time, "sleep", lambda _seconds: None)
    gemini_client.QUOTA_EXHAUSTED = False
    settings = Settings(gemini_api_key="test-key", gemini_model="gemini-3.5-flash-lite", gemini_max_retries=1)
    with pytest.raises(ProviderError) as caught:
        complete(settings, "Synthetic Danpur needs 4 relief kits", ["Synthetic Danpur"])
    assert caught.value.code == "rate_limit"
    assert calls["n"] == 2
    assert gemini_client.QUOTA_EXHAUSTED is False


def test_duplicate_similarity_keeps_conflicts_and_boilerplate_apart():
    paraphrase, _score, _overlap = should_suggest(
        8,
        8,
        "clinic lane needs 8 relief kits after the water rose",
        "water rose on clinic lane, 8 relief kits",
    )
    assert paraphrase is True
    boilerplate, _score, _overlap = should_suggest(10, 10, "10 kits", "10 kits")
    assert boilerplate is False
    courtesy, _score, _overlap = should_suggest(12, 12, "need 12 relief kits please", "need 12 relief kits thanks")
    assert courtesy is False
    households, _score, _overlap = should_suggest(
        20,
        20,
        "household A needs 20 relief kits",
        "household B needs 20 relief kits",
    )
    assert households is False
    places, _score, _overlap = should_suggest(6, 6, "north market needs 6 relief kits", "south market needs 6 relief kits")
    assert places is False
    cross_language, _score, _overlap = should_suggest(6, 6, "विद्यालय में 6 किट", "school needs 6 relief kits")
    assert cross_language is True


def test_quota_uses_the_deterministic_parser_without_calling_it_gemini(monkeypatch):
    from app.intelligence import gemini as gemini_client
    from app.intelligence.extract import extract_message

    gemini_client.QUOTA_EXHAUSTED = True
    monkeypatch.setenv("AI_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    get_settings.cache_clear()
    try:
        result = extract_message("Synthetic Danpur needs 4 relief kits", [])
    finally:
        gemini_client.QUOTA_EXHAUSTED = False
        get_settings.cache_clear()
    assert result["extractor"] == "deterministic"
    assert result["reported_kit_quantity"] == 4
    assert "not a language model" in result["evidence_summary"]


def test_duplicate_rules_cover_function_words_identity_and_place_conflicts():
    temple, _score, _overlap = should_suggest(2, 2, "मंदिर में 2 किट", "2 relief kits at the temple")
    assert temple is True
    family, _score, _overlap = should_suggest(
        4,
        4,
        "family ravi needs 4 relief kits",
        "family ravi needs 4 relief kits because water entered",
    )
    assert family is True
    same_place, _score, _overlap = should_suggest(
        3,
        3,
        "south market needs 3 relief kits",
        "south market is empty, 3 relief kits",
    )
    assert same_place is True
    landmarks, _score, _overlap = should_suggest(
        3,
        3,
        "clinic beside the river needs 3 relief kits",
        "clinic beside the temple needs 3 relief kits",
    )
    assert landmarks is False
    medical, _score, _overlap = should_suggest(
        9,
        9,
        "doctor needed at the school",
        "school needs 9 relief kits",
    )
    assert medical is False


def test_negation_spelling_and_contradictory_safety_do_not_invent_fields():
    from app.intelligence.extract import extract_message

    from uuid import uuid4

    village_id = uuid4()
    negated = extract_message("Synthetic Danpur does not need 5 relief kits", [(village_id, "Synthetic Danpur")])
    assert negated["reported_kit_quantity"] == 0
    spelled = extract_message("Danpur needs 6 relif kits", [(village_id, "Synthetic Danpur")])
    assert spelled["reported_kit_quantity"] == 6
    both = extract_message(
        "Synthetic Danpur is safe but also unsafe and needs 2 relief kits",
        [(village_id, "Synthetic Danpur")],
        provider=lambda _text, _names: {
            "village_name": "Synthetic Danpur",
            "safety_status": "safe",
            "urgency": "high",
            "reported_kit_quantity": 2,
            "needs": [],
            "confidence": "high",
        },
    )
    assert both["safety_status"] == "unknown"
    assert both["reported_kit_quantity"] == 2
