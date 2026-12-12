"""Phase 6 checks. Gemini replies in this file are mocks, not live model output."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from app.intelligence.duplicates import should_suggest
from app.intelligence.extract import extract_message
from app.intelligence.featherless import ProviderError
from app.optimization.baselines import first_come, proportional
from app.optimization.solve import solve
from app.optimization.types import ServiceArc, SolveInput, VillageDemand, WarehouseSupply
from app.services.contacts import classify_gap
from tests.conftest import AUTH


def _problem():
    villages = (
        VillageDemand("c", "critical", 6, "critical"),
        VillageDemand("m", "medium", 6, "medium"),
        VillageDemand("l", "low", 6, "low"),
    )
    warehouses = (WarehouseSupply("w", "warehouse", 8, 1, 8),)
    arcs = tuple(ServiceArc("w", village.village_id, 20, 4.0, ("edge",)) for village in villages)
    return SolveInput(villages, warehouses, arcs, fairness_k=10)


def test_moderate_shortage_serves_critical_before_fairness():
    result = solve(_problem())
    assert result.status == "optimal"
    assert result.violations == ()
    shipped = {}
    for item in result.shipments:
        shipped[item.village_id] = shipped.get(item.village_id, 0) + item.kits
    assert shipped.get("c") == 6
    assert sum(shipped.values()) == 6
    assert result.shortfall["c"] == 0
    assert sum(result.shortfall.values()) > 0


def test_baselines_respect_the_same_hard_constraints():
    problem = _problem()
    for strategy in (first_come(problem, ["c", "m", "l"]), proportional(problem, ["l", "m", "c"])):
        assert strategy.status == "feasible"
        assert strategy.violations == ()
        assert sum(item.kits for item in strategy.shipments) <= 8


def test_duplicate_suggestion_rejects_unrelated_text_and_keeps_households_unmerged():
    suggest, _score, overlap = should_suggest(0, 20, "doctor needed for injured people", "20 relief kits for the school")
    assert suggest is False
    assert overlap < 0.34
    same_quantity, score, _overlap = should_suggest(
        20,
        20,
        "household A needs 20 relief kits",
        "household B needs 20 relief kits",
    )
    assert same_quantity is False
    assert score == 1.0


def test_gemini_failure_does_not_call_featherless(monkeypatch):
    calls = []

    def gemini(_settings, _text, _names):
        calls.append("gemini")
        raise ProviderError("rate_limit", "Gemini rate limit was reached. No fields were inferred.")

    def featherless(_settings, _text, _names):
        calls.append("featherless")
        return {"reported_kit_quantity": 99}

    monkeypatch.setattr("app.intelligence.extract.gemini_complete", gemini)
    monkeypatch.setattr("app.intelligence.extract.featherless_complete", featherless)
    from app.config import Settings

    settings = Settings(
        ai_provider="gemini",
        gemini_api_key="test-key",
        gemini_model="mock-model",
        featherless_api_key="other-key",
        featherless_model="other-model",
    )
    result = extract_message("families need help", [], settings=settings)
    assert calls == ["gemini"]
    assert result["status"] == "extraction_failed"
    assert result["reported_kit_quantity"] == 0


def test_mocked_gemini_json_is_sanitized(monkeypatch):
    def gemini(_settings, _text, _names):
        return {
            "language": "english",
            "village_name": None,
            "safety_status": "unknown",
            "urgency": "unknown",
            "reported_kit_quantity": 30,
            "needs": [
                {
                    "category": "relief_kit",
                    "quantity": 30,
                    "urgency": "high",
                    "confidence": "high",
                    "evidence": "30 people",
                }
            ],
        }

    monkeypatch.setattr("app.intelligence.extract.gemini_complete", gemini)
    from app.config import Settings

    settings = Settings(ai_provider="gemini", gemini_api_key="test-key", gemini_model="mock-model")
    result = extract_message("30 people are trapped", [], settings=settings)
    assert result["extractor"] == "gemini"
    assert result["reported_kit_quantity"] == 0


def test_stale_contact_uses_a_fixed_clock():
    village = type("Village", (), {})()
    village.contact_status = "report_received"
    village.last_message_at = datetime(2026, 6, 1, tzinfo=timezone.utc)
    now = village.last_message_at + timedelta(hours=48)
    assert classify_gap(village, 0, now=now) == "stale_contact"
    assert classify_gap(village, 0, now=village.last_message_at + timedelta(hours=1)) == "report_received"


def test_extraction_failure_is_counted(seeded):
    body = {
        "disaster_event_id": "11111111-1111-4111-8111-111111111111",
        "raw_text": "हमारे गांव में बाढ़ आ गई है। 20 लोगों को मदद चाहिए।",
        "language_hint": "hindi",
    }
    created = seeded.post(
        "/api/v1/messages/simulations",
        headers={**AUTH, "Idempotency-Key": str(uuid4())},
        json=body,
    )
    assert created.status_code == 201
    assert created.json()["extracted_report"]["status"] == "extraction_failed"
    summary = seeded.get("/api/v1/dashboard/summary", headers=AUTH).json()
    assert summary["reports_extraction_failed"] == 1
    assert summary["verified_kit_demand"] == 90


def test_live_gemini_confirmation_is_visible_on_the_integration_row(client, monkeypatch):
    from app.config import get_settings
    from app.intelligence import gemini as gemini_client

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    get_settings.cache_clear()
    gemini_client.confirm_live()
    try:
        body = client.get("/api/v1/integrations", headers=AUTH).json()
        gemini = next(row for row in body["data"] if row["name"] == "gemini")
        assert gemini["state"] == "available"
    finally:
        gemini_client.LIVE_CONFIRMED = False
        get_settings.cache_clear()
