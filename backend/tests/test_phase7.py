"""Phase 7 checks. Live Gemini calls are not made in this file."""

from uuid import UUID

from app.intelligence.duplicates import should_suggest
from app.intelligence.extract import extract_message
from app.intelligence.structured_sms import parse_structured
from app.optimization.baselines import proportional, urgency_greedy
from app.optimization.types import ServiceArc, SolveInput, VillageDemand, WarehouseSupply


def _problem():
    villages = (
        VillageDemand("c", "critical", 6, "critical"),
        VillageDemand("m", "medium", 6, "medium"),
        VillageDemand("l", "low", 6, "low"),
    )
    warehouses = (WarehouseSupply("w", "warehouse", 20, 2, 8),)
    arcs = tuple(ServiceArc("w", village.village_id, 20, 4.0, ("edge",)) for village in villages)
    return SolveInput(villages, warehouses, arcs, fairness_k=10)


def test_structured_sms_keeps_people_out_of_kit_demand():
    result = parse_structured(
        "MEDICAL | VILLAGE=Synthetic Danpur | PEOPLE=3",
        [(UUID("22222222-2222-4222-8222-222222222204"), "Synthetic Danpur")],
    )
    assert result["extractor"] == "structured_sms"
    assert result["reported_kit_quantity"] == 0
    assert result["status"] == "needs_review"
    assert any(item["category"] == "medical" and not item["becomes_kit_demand"] for item in result["needs"])


def test_malformed_structured_sms_does_not_guess():
    result = parse_structured("HELP | KITS=many", [])
    assert result["status"] == "extraction_failed"
    assert result["reported_kit_quantity"] == 0


def test_null_model_fields_stay_reviewable_and_do_not_invent_kits(monkeypatch):
    def provider(_settings, _text, _names):
        return {"village_name": None, "safety_status": None, "needs": None, "reported_kit_quantity": None}

    monkeypatch.setattr("app.intelligence.extract.gemini_complete", provider)
    from app.config import Settings

    settings = Settings(ai_provider="gemini", gemini_api_key="test-key", gemini_model="mock-model")
    result = extract_message("30 people are trapped", [], settings=settings)
    assert result["status"] == "extraction_failed"
    assert result["reported_kit_quantity"] == 0
    assert result["extractor"] == "gemini"


def test_urgency_greedy_serves_critical_village_first():
    result = urgency_greedy(_problem(), ["l", "m", "c"])
    assert result.status == "feasible"
    assert result.violations == ()
    shipped = {}
    for item in result.shipments:
        shipped[item.village_id] = shipped.get(item.village_id, 0) + item.kits
    assert shipped.get("c") == 6


def test_capacity_aware_proportional_uses_more_than_one_kit_per_vehicle():
    result = proportional(_problem(), ["l", "m", "c"])
    assert result.violations == ()
    assert sum(item.kits for item in result.shipments) > 1


def test_equal_quantities_do_not_suggest_a_duplicate():
    suggest, score, _overlap = should_suggest(20, 20, "household north 1 needs 20 relief kits", "household south 1 needs 20 relief kits")
    assert suggest is False
    assert score == 1.0
