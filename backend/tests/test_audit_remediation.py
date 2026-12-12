"""Regressions for the independent audit. Each test names the finding it locks."""

import time
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest

from app.intelligence.duplicates import should_suggest
from app.intelligence.extract import _clean_model, raw_schema_valid
from app.optimization.solve import solve
from app.optimization.types import ServiceArc, SolveInput, VillageDemand, WarehouseSupply
from app.seed import BELPADIA_ID, BRIDGE_EDGE_ID, DANPUR_ID, EVENT_ID, PURI_WAREHOUSE_ID
from app.services.contacts import classify_gap
from app.services.insight import _changed, _target_warehouse
from tests.conftest import AUTH


def _post(client, path, **body):
    return client.post(
        "/api/v1/" + path,
        headers={**AUTH, "Idempotency-Key": str(uuid4())},
        json=body,
    )


def test_f01_cross_village_confirmation_does_not_drop_demand(seeded):
    def message():
        response = _post(
            seeded,
            "messages/simulations",
            disaster_event_id=str(EVENT_ID),
            raw_text="HELP | VILLAGE=Synthetic Alandpur | KITS=6",
        )
        assert response.status_code == 201, response.text
        return response.json()["extracted_report"]["id"]

    reports = [message(), message(), message()]
    villages = [DANPUR_ID, BELPADIA_ID, DANPUR_ID]
    for report_id, village_id in zip(reports, villages):
        reviewed = _post(
            seeded,
            f"extracted-reports/{report_id}/reviews",
            decision="verify",
            village_id=str(village_id),
            safety_status="unknown",
            urgency="critical",
            verified_kit_quantity=6,
            reviewer_label="Audit",
        )
        assert reviewed.status_code == 200, reviewed.text
    before = seeded.get("/api/v1/demand/verified", headers=AUTH).json()["total_verified_kits"]
    assert before == 108
    pairs = [
        row
        for row in seeded.get("/api/v1/duplicate-candidates?status=suggested", headers=AUTH).json()["data"]
        if {row["report_a_id"], row["report_b_id"]} <= set(reports)
    ]
    assert len(pairs) == 3
    outcomes = []
    for row, decision in zip(pairs, ["confirm_same", "confirm_same", "reject_distinct"]):
        decided = _post(
            seeded,
            f"duplicate-candidates/{row['id']}/decisions",
            decision=decision,
            reviewer_label="Audit",
        )
        outcomes.append(decided.status_code)
    after = seeded.get("/api/v1/demand/verified", headers=AUTH).json()["total_verified_kits"]
    assert 409 in outcomes
    assert after >= 102
    reverse = []
    for row in seeded.get("/api/v1/duplicate-candidates?status=suggested", headers=AUTH).json()["data"]:
        if {row["report_a_id"], row["report_b_id"]} <= set(reports):
            decided = _post(
                seeded,
                f"duplicate-candidates/{row['id']}/decisions",
                decision="reject_distinct" if row["id"] == pairs[0]["id"] else "confirm_same",
                reviewer_label="Audit",
            )
            reverse.append(decided.status_code)
    assert seeded.get("/api/v1/demand/verified", headers=AUTH).json()["total_verified_kits"] >= 102
    assert all(code in {200, 409} for code in outcomes + reverse)


def test_f03_large_objective_is_not_rejected_for_float_rounding():
    for low in range(999, 1005):
        villages = tuple(VillageDemand(str(index), "V", 10000, "critical") for index in range(20)) + (
            VillageDemand("l", "L", low, "low"),
        )
        problem = SolveInput(
            villages,
            (WarehouseSupply("w", "W", 1, 1, 1),),
            tuple(ServiceArc("w", village.village_id, 1001, 1) for village in villages),
            fairness_k=10,
        )
        result = solve(problem)
        assert result.status == "optimal", result.violations
        assert result.objective_value is not None
        assert "objective_mismatch" not in {code for code, _message in result.violations}


def test_f05_simulation_cannot_be_approved_or_shown_as_operations(seeded):
    created = _post(seeded, "allocation-runs", disaster_event_id=str(EVENT_ID), fairness_target_ratio=0.5, actor_label="Audit")
    assert created.status_code == 201, created.text
    simulated = _post(
        seeded,
        "disruptions/inventory-simulations",
        warehouse_id=str(PURI_WAREHOUSE_ID),
        resulting_inventory_kits=0,
        actor_label="Audit",
    )
    assert simulated.status_code == 201, simulated.text
    revised = _post(
        seeded,
        f"allocation-runs/{created.json()['id']}/revisions",
        disruption_ids=[simulated.json()["id"]],
        actor_label="Audit",
    )
    assert revised.status_code == 201, revised.text
    assert revised.json()["mode"] == "simulation"
    approved = _post(
        seeded,
        f"allocation-runs/{revised.json()['id']}/approval",
        decision="approve",
        actor_label="Audit",
    )
    assert approved.status_code == 409
    overview = seeded.get("/api/v1/public/overview").json()["latest_allocation"]
    assert overview is None or overview["mode"] == "operational"
    closed = _post(
        seeded,
        "disruptions/road-closures",
        mode="operational",
        road_edge_id=str(BRIDGE_EDGE_ID),
        actor_label="Audit",
    )
    assert closed.status_code == 201, closed.text
    mixed = _post(
        seeded,
        f"allocation-runs/{revised.json()['id']}/revisions",
        disruption_ids=[closed.json()["id"]],
        actor_label="Audit",
    )
    assert mixed.status_code == 201, mixed.text
    assert mixed.json()["mode"] == "simulation"


def test_f06_oversized_and_aggregate_demand_are_refused(seeded):
    response = _post(
        seeded,
        "messages/simulations",
        disaster_event_id=str(EVENT_ID),
        raw_text="HELP | VILLAGE=Synthetic Danpur | KITS=4",
    )
    report_id = response.json()["extracted_report"]["id"]
    refused = _post(
        seeded,
        f"extracted-reports/{report_id}/reviews",
        decision="verify",
        village_id=str(DANPUR_ID),
        safety_status="unknown",
        urgency="critical",
        verified_kit_quantity=10001,
        reviewer_label="Audit",
    )
    assert refused.status_code == 422
    accepted = _post(
        seeded,
        f"extracted-reports/{report_id}/reviews",
        decision="verify",
        village_id=str(DANPUR_ID),
        safety_status="unknown",
        urgency="critical",
        verified_kit_quantity=10000,
        reviewer_label="Audit",
    )
    assert accepted.status_code == 200, accepted.text
    second = _post(
        seeded,
        "messages/simulations",
        disaster_event_id=str(EVENT_ID),
        raw_text="HELP | VILLAGE=Synthetic Danpur | KITS=1",
    )
    extra = _post(
        seeded,
        f"extracted-reports/{second.json()['extracted_report']['id']}/reviews",
        decision="verify",
        village_id=str(DANPUR_ID),
        safety_status="unknown",
        urgency="critical",
        verified_kit_quantity=1,
        reviewer_label="Audit",
    )
    assert extra.status_code == 422, extra.text
    assert "truncated" in extra.json()["error"]["message"]
    assert seeded.get("/api/v1/demand/verified", headers=AUTH).json()["total_verified_kits"] == 10090


def test_f07_negation_decimal_and_delivery_do_not_invent_fields():
    villages = [(DANPUR_ID, "Synthetic Danpur")]
    payload = {
        "language": "english",
        "village_name": "Synthetic Danpur",
        "safety_status": "safe",
        "urgency": "high",
        "reported_kit_quantity": 77,
        "needs": [],
        "evidence_summary": "model",
    }
    cases = {
        "not safe": (0, "unknown", "unknown"),
        "not urgent": (0, "unknown", "unknown"),
        "5 relief kits are not needed": (0, "unknown", "unknown"),
        "5 किट नहीं चाहिए": (0, "unknown", "unknown"),
        "1.5 relief kits": (0, "unknown", "unknown"),
        "4 relief kits already delivered": (0, "unknown", "unknown"),
    }
    for text, expected in cases.items():
        cleaned = _clean_model(text, payload, villages, "gemini")
        assert (
            cleaned["reported_kit_quantity"],
            cleaned["safety_status"],
            cleaned["urgency"],
        ) == expected
    assert raw_schema_valid({}) is False
    assert raw_schema_valid(payload) is True


def test_f08_counterfactual_adds_one_vehicle_to_the_selected_warehouse():
    problem = SolveInput(
        (),
        (WarehouseSupply("a", "A", 10, 1, 1), WarehouseSupply("b", "B", 10, 7, 10)),
        (),
    )
    target = _target_warehouse(problem)
    changed = _changed(problem, vehicles=1)
    fleets = {warehouse.warehouse_id: warehouse.vehicles for warehouse in changed.warehouses}
    assert fleets[target.warehouse_id] == target.vehicles + 1
    other = "a" if target.warehouse_id == "b" else "b"
    original = {warehouse.warehouse_id: warehouse.vehicles for warehouse in problem.warehouses}
    assert fleets[other] == original[other]


def test_f10_old_verified_contact_is_stale_without_erasing_demand():
    from types import SimpleNamespace

    now = datetime.now(timezone.utc)
    village = SimpleNamespace(
        contact_status="verified",
        last_message_at=now - timedelta(days=10),
    )
    assert classify_gap(village, 5, now=now) == "stale_contact"
    village.last_message_at = now - timedelta(hours=1)
    assert classify_gap(village, 5, now=now) == "known_need"


def test_f11_altered_distance_fails_the_certificate(seeded):
    created = _post(seeded, "allocation-runs", disaster_event_id=str(EVENT_ID), fairness_target_ratio=0.5, actor_label="Audit")
    run_id = created.json()["id"]
    from uuid import UUID

    from sqlalchemy import select

    from app.database.models import AllocationItem
    from app.database.session import get_sessionmaker

    session = get_sessionmaker()()
    item = session.scalar(select(AllocationItem).where(AllocationItem.allocation_run_id == UUID(created.json()["id"])))
    item.distance_km = item.distance_km + 123
    session.commit()
    session.close()
    certificate = seeded.get(f"/api/v1/allocation-runs/{run_id}/certificate", headers=AUTH).json()
    assert certificate["valid"] is False
    assert any(row["code"] == "route_distance" for row in certificate["violations"])
    assert "not a formal proof" in certificate["limitations"]


def test_f14_lane_paraphrase_is_suggested_and_numbered_lanes_stay_apart():
    same, _score, _overlap = should_suggest(
        15,
        15,
        "water rose in the lane, 15 relief kits",
        "lane has rising water, 15 relief kits",
    )
    assert same is True
    distinct, _score, _overlap = should_suggest(6, 6, "lane 1 needs 6 relief kits", "lane 8 needs 6 relief kits")
    assert distinct is False
    households, _score, _overlap = should_suggest(
        9,
        9,
        "yellow roof household needs 9 relief kits",
        "blue roof household needs 9 relief kits",
    )
    assert households is False


def test_f15_same_message_with_a_new_envelope_is_one_row(seeded, monkeypatch):
    import hashlib
    import hmac
    import json

    from app.config import get_settings

    secret = "gateway-test-secret"
    monkeypatch.setenv("SMS_GATEWAY_SIGNING_KEY", secret)
    get_settings.cache_clear()

    def deliver(envelope: str):
        body = {
            "deviceId": "device-1",
            "event": "sms:received",
            "id": envelope,
            "payload": {
                "messageId": "same-message",
                "message": "Synthetic Danpur needs 4 relief kits",
                "receivedAt": "2026-12-12T10:00:00+00:00",
            },
        }
        raw = json.dumps(body).encode()
        stamp = str(int(time.time()))
        digest = hmac.new(secret.encode(), raw + stamp.encode(), hashlib.sha256).hexdigest()
        return seeded.post(
            "/api/v1/webhooks/android-sms/sms",
            content=raw,
            headers={"X-Timestamp": stamp, "X-Signature": digest, "Content-Type": "application/json"},
        )

    first = deliver("envelope-a")
    second = deliver("envelope-b")
    assert first.status_code == 200 and first.json()["status"] == "accepted"
    assert second.status_code == 200 and second.json()["status"] == "replayed"
    assert seeded.get("/api/v1/messages?source=android_sms", headers=AUTH).json()["page"]["total"] == 1


def test_f09_slow_extraction_does_not_block_another_writer(seeded, monkeypatch):
    import sqlite3
    import threading

    from app.config import get_settings
    from app.database.session import get_sessionmaker
    from app.intelligence.extract import extract_message as original
    from app.messaging.ingest import accept_message

    started = threading.Event()
    release = threading.Event()

    def slow(text, villages, settings=None, provider=None):
        started.set()
        assert release.wait(5)
        return original(text, villages, settings=settings, provider=provider)

    monkeypatch.setattr("app.messaging.ingest.extract_message", slow)
    outcome = {}

    def send():
        session = get_sessionmaker()()
        try:
            message, _report, replayed = accept_message(
                session,
                source="simulator",
                data_origin="simulator",
                idempotency_key=str(uuid4()),
                text="Synthetic Belpadia needs 2 relief kits",
                language_hint="english",
                received_at=None,
                event_id=EVENT_ID,
                provider_message_ref=None,
                actor="Audit",
            )
            outcome["message_id"] = str(message.id)
            outcome["replayed"] = replayed
        except Exception as exc:
            outcome["error"] = exc
        finally:
            session.close()

    worker = threading.Thread(target=send)
    worker.start()
    assert started.wait(5)
    path = get_settings().resolved_database_url.removeprefix("sqlite:///")
    probe = sqlite3.connect(path, timeout=0.5)
    try:
        probe.execute("BEGIN IMMEDIATE")
        probe.execute("ROLLBACK")
    except sqlite3.OperationalError:
        release.set()
        worker.join(5)
        raise AssertionError("The active-event lock was still held during extraction.")
    finally:
        probe.close()
    release.set()
    worker.join(5)
    assert "error" not in outcome
    assert outcome["replayed"] is False


def test_f17_otp_is_not_sent_to_the_provider(seeded, monkeypatch):
    def refuse(*_args, **_kwargs):
        raise AssertionError("An unrelated personal message was sent toward extraction.")

    monkeypatch.setattr("app.messaging.ingest.extract_message", refuse)
    response = _post(
        seeded,
        "messages/simulations",
        disaster_event_id=str(EVENT_ID),
        raw_text="Your bank OTP is 482193",
    )
    assert response.status_code == 201, response.text
    assert response.json()["extracted_report"]["reported_kit_quantity"] == 0
    assert "not sent to a language model" in response.json()["extracted_report"]["evidence_summary"].lower()


def test_f04_populated_sqlite_upgrade_keeps_rows_and_blocks_unsafe_downgrade(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import text

    from app.config import get_settings
    from app.database.session import get_sessionmaker, reset_engine
    from app.seed import apply_seed

    path = tmp_path / "populated.db"
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{path}")
    get_settings.cache_clear()
    reset_engine()
    command.upgrade(Config("alembic.ini"), "0002_required_columns")
    session = get_sessionmaker()()
    try:
        assert apply_seed(session) == "seeded"
        session.commit()
        before = session.execute(text("SELECT COUNT(*) FROM incoming_messages")).scalar()
    finally:
        session.close()
    assert before >= 1
    command.upgrade(Config("alembic.ini"), "head")
    session = get_sessionmaker()()
    try:
        after = session.execute(text("SELECT COUNT(*) FROM incoming_messages")).scalar()
        broken = session.execute(text("PRAGMA foreign_key_check")).all()
        session.execute(
            text(
                "UPDATE incoming_messages SET source = 'android_sms' "
                "WHERE id = (SELECT id FROM incoming_messages LIMIT 1)"
            )
        )
        session.commit()
    finally:
        session.close()
    assert after == before
    assert broken == []
    with pytest.raises(Exception, match="android_sms"):
        command.downgrade(Config("alembic.ini"), "0002_required_columns")
    session = get_sessionmaker()()
    try:
        session.execute(text("UPDATE incoming_messages SET source = 'simulator'"))
        session.commit()
    finally:
        session.close()
    command.downgrade(Config("alembic.ini"), "0001_initial")
    command.upgrade(Config("alembic.ini"), "head")
    session = get_sessionmaker()()
    try:
        restored = session.execute(text("SELECT COUNT(*) FROM incoming_messages")).scalar()
        version = session.execute(text("SELECT version_num FROM alembic_version")).scalar()
    finally:
        session.close()
    assert restored == before
    assert version == "0004_objective_bigint"
