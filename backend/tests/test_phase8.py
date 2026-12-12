"""Closure checks: objective bounds, concurrency, request size, and migration shape."""

import asyncio
import threading
import time
from uuid import uuid4

import pytest
from ortools.sat.python import cp_model
from sqlalchemy import create_engine, inspect

from app.errors import ApiError
from app.main import create_app
from app.optimization.scaling import OBJECTIVE_LIMIT, coefficients, expression_upper_bound, priority_holds
from app.optimization.solve import classify_status, solve
from app.optimization.types import (
    MAX_DEMAND,
    MAX_TRAVEL_MIN,
    MAX_VILLAGES,
    ServiceArc,
    SolveInput,
    VillageDemand,
    WarehouseSupply,
    InputRejected,
)
from app.seed import BRIDGE_EDGE_ID, EVENT_ID, PURI_WAREHOUSE_ID
from tests.conftest import AUTH


def _problem(**overrides) -> SolveInput:
    base = dict(
        villages=(
            VillageDemand("a", "A", 3, "critical"),
            VillageDemand("b", "B", 4, "low"),
        ),
        warehouses=(WarehouseSupply("w", "W", 5, 1, 5),),
        arcs=(
            ServiceArc("w", "a", 10, 1.0),
            ServiceArc("w", "b", 10, 1.0),
        ),
        fairness_k=0,
    )
    base.update(overrides)
    return SolveInput(**base)


def test_small_instance_matches_enumeration():
    problem = _problem()
    result = solve(problem)
    best = None
    # One vehicle can visit one village. Kits cannot exceed demand, capacity, or inventory.
    for village, demand in (("a", 3), ("b", 4)):
        for kits in range(0, min(demand, 5) + 1):
            unmet = {"a": 3, "b": 4}
            unmet[village] = demand - kits
            critical = unmet["a"]
            weighted = 1 * unmet["b"]
            travel = 0 if kits == 0 else 10
            score = (critical, weighted, travel)
            if best is None or score < best:
                best = score
    assert result.proven_optimal is True
    assert result.status == "optimal"
    assert (result.unmet["a"], result.unmet["b"]) == (0, 4)
    assert best == (0, 1 * 4, 10)


def test_two_warehouses_match_enumeration():
    """Critical unmet is reduced before a shorter trip to a lower-urgency village."""
    problem = SolveInput(
        villages=(
            VillageDemand("a", "A", 4, "critical"),
            VillageDemand("b", "B", 2, "low"),
        ),
        warehouses=(
            WarehouseSupply("w1", "Near", 3, 1, 3),
            WarehouseSupply("w2", "Far", 3, 1, 3),
        ),
        arcs=(
            ServiceArc("w1", "a", 10, 1.0),
            ServiceArc("w2", "a", 30, 3.0),
            ServiceArc("w2", "b", 5, 1.0),
        ),
        fairness_k=0,
    )
    best = None
    best_unmet = None
    choices = []
    for destination, demand, travel in (("a", 4, 10), ("nowhere", 0, 0)):
        for kits in ([0] if destination == "nowhere" else range(0, min(3, demand) + 1)):
            choices.append(("w1", destination, kits, travel if kits else 0))
    second = []
    for destination, demand, travel in (("a", 4, 30), ("b", 2, 5), ("nowhere", 0, 0)):
        for kits in ([0] if destination == "nowhere" else range(0, min(3, demand) + 1)):
            second.append((destination, kits, travel if kits else 0))
    for _w, dest1, kits1, travel1 in choices:
        for dest2, kits2, travel2 in second:
            sent = {"a": 0, "b": 0}
            if dest1 in sent:
                sent[dest1] += kits1
            if dest2 in sent:
                sent[dest2] += kits2
            if sent["a"] > 4 or sent["b"] > 2 or kits1 + kits2 > 6:
                continue
            unmet = {"a": 4 - sent["a"], "b": 2 - sent["b"]}
            score = (unmet["a"], unmet["b"], travel1 + travel2)
            if best is None or score < best:
                best = score
                best_unmet = unmet
    result = solve(problem)
    assert result.proven_optimal is True
    assert best_unmet is not None and best is not None
    assert (result.unmet["a"], result.unmet["b"]) == (best_unmet["a"], best_unmet["b"])
    travel = sum(shipment.travel_time_min for shipment in result.shipments)
    assert (result.unmet["a"], result.unmet["b"], travel) == best


def test_zero_resources_and_unreachable_stay_unmet():
    empty = solve(SolveInput(villages=(), warehouses=(), arcs=()))
    assert empty.status == "optimal" and empty.proven_optimal and empty.objective_value == 0
    for warehouses in (
        (WarehouseSupply("w", "W", 0, 2, 5),),
        (WarehouseSupply("w", "W", 20, 0, 5),),
    ):
        result = solve(_problem(warehouses=warehouses))
        assert result.unmet == {"a": 3, "b": 4}
        assert result.proven_optimal is True
    unreachable = solve(_problem(arcs=()))
    assert unreachable.unmet == {"a": 3, "b": 4}
    assert unreachable.shipments == ()


def test_invalid_inputs_are_rejected_and_status_labels_stay_distinct():
    with pytest.raises(InputRejected):
        solve(_problem(villages=(VillageDemand("a", "A", 0, "critical"),)))
    with pytest.raises(InputRejected):
        solve(_problem(villages=tuple(VillageDemand(str(i), "V", 1, "low") for i in range(MAX_VILLAGES + 1))))
    assert classify_status(cp_model.FEASIBLE, True, True) == "feasible"
    assert classify_status(cp_model.UNKNOWN, False, True) == "timeout"
    assert classify_status(cp_model.OPTIMAL, True, False) == "optimal"
    limited = _problem()
    limited = SolveInput(limited.villages, limited.warehouses, limited.arcs, fairness_k=0, time_limit_seconds=0)
    timed = solve(limited)
    assert timed.proven_optimal is (timed.status == "optimal")
    assert timed.status in {"optimal", "feasible", "timeout"}


def test_full_objective_expression_fits_below_the_solver_domain():
    villages = tuple(VillageDemand(str(i), "V", MAX_DEMAND, "critical") for i in range(MAX_VILLAGES))
    warehouses = (WarehouseSupply("w", "W", MAX_DEMAND, 2, 20),)
    arcs = tuple(ServiceArc("w", str(i), MAX_TRAVEL_MIN, 1.0) for i in range(MAX_VILLAGES))
    problem = SolveInput(villages, warehouses, arcs, fairness_k=20)
    coeffs = coefficients(problem)
    assert coeffs is not None
    assert priority_holds(coeffs)
    bound = expression_upper_bound(problem, coeffs)
    assert bound <= OBJECTIVE_LIMIT
    assert bound >= coeffs.p1


def test_request_body_limit_uses_bytes_received(database_path, monkeypatch):
    del database_path
    from starlette.testclient import TestClient

    app = create_app()
    with TestClient(app) as client:
        declared = client.post("/api/v1/messages/simulations", content=b"x" * 100_001, headers=AUTH)
    assert declared.status_code == 413

    sent = {"n": 0}

    async def receive():
        sent["n"] += 1
        if sent["n"] == 1:
            return {"type": "http.request", "body": b"y" * 60_000, "more_body": True}
        if sent["n"] == 2:
            return {"type": "http.request", "body": b"y" * 60_000, "more_body": False}
        return {"type": "http.disconnect"}

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/api/v1/messages/simulations",
        "raw_path": b"/api/v1/messages/simulations",
        "query_string": b"",
        "headers": [(b"authorization", AUTH["Authorization"].encode())],
        "client": ("127.0.0.1", 123),
        "server": ("test", 80),
    }
    status = {}

    async def send(message):
        if message["type"] == "http.response.start":
            status["code"] = message["status"]

    asyncio.run(app(scope, receive, send))
    assert status["code"] == 413
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://toofan@/unused")
    monkeypatch.setenv("OPERATOR_API_TOKEN", "local-dev-token")
    from app.config import Settings

    with pytest.raises(RuntimeError, match="published local"):
        Settings().validate_runtime()


def test_sqlite_schema_matches_metadata_create_all(tmp_path):
    from alembic import command
    from alembic.config import Config

    migrated = tmp_path / "migrated.db"
    created = tmp_path / "created.db"
    monkey_url = f"sqlite:///{migrated}"
    # The fixture already pointed settings at database_path. Use a direct upgrade via env.
    import os

    previous = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = monkey_url
    from app.config import get_settings
    from app.database.session import reset_engine

    get_settings.cache_clear()
    reset_engine()
    try:
        command.upgrade(Config("alembic.ini"), "head")
    finally:
        if previous is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = previous
        get_settings.cache_clear()
        reset_engine()
    from app.database.base import Base
    import app.database.models  # noqa: F401

    create_engine(f"sqlite:///{created}").dispose()
    engine = create_engine(f"sqlite:///{created}")
    Base.metadata.create_all(engine)
    engine.dispose()
    left = _schema(f"sqlite:///{migrated}")
    right = _schema(f"sqlite:///{created}")
    assert left.keys() == right.keys()
    for name in left:
        assert left[name]["columns"] == right[name]["columns"]
        assert left[name]["foreign_keys"] == right[name]["foreign_keys"]
        assert left[name]["unique"] == right[name]["unique"]
        assert left[name]["indexes"] == right[name]["indexes"]


def _schema(url: str) -> dict:
    engine = create_engine(url)
    inspector = inspect(engine)
    tables = {}
    for name in inspector.get_table_names():
        if name == "alembic_version":
            continue
        columns = tuple(
            (column["name"], str(column["type"]).upper(), column["nullable"])
            for column in inspector.get_columns(name)
        )
        foreign_keys = tuple(
            sorted(
                (
                    tuple(item["constrained_columns"]),
                    item["referred_table"],
                    tuple(item["referred_columns"]),
                )
                for item in inspector.get_foreign_keys(name)
            )
        )
        unique = tuple(
            sorted(tuple(item["column_names"]) for item in inspector.get_unique_constraints(name))
        )
        indexes = tuple(
            sorted(
                (
                    tuple(item["column_names"]),
                    bool(item["unique"]),
                )
                for item in inspector.get_indexes(name)
            )
        )
        tables[name] = {
            "columns": columns,
            "foreign_keys": foreign_keys,
            "unique": unique,
            "indexes": indexes,
        }
    engine.dispose()
    return tables


def test_overlapping_approval_sees_an_inventory_change(seeded):
    created = seeded.post(
        "/api/v1/allocation-runs",
        headers=AUTH,
        json={"disaster_event_id": str(EVENT_ID), "fairness_target_ratio": 0.5, "actor_label": "Control room"},
    )
    assert created.status_code == 201, created.text
    run_id = created.json()["id"]
    from app.database.session import get_sessionmaker
    from app.services.planning import decide_run

    started = threading.Event()

    def change_stock_then_release():
        session = get_sessionmaker()()
        try:
            from app.database.locking import lock_active_event
            from app.database.models import Warehouse

            lock_active_event(session)
            warehouse = session.get(Warehouse, PURI_WAREHOUSE_ID)
            warehouse.inventory_kits = 1
            session.flush()
            started.set()
            time.sleep(0.3)
            session.commit()
        finally:
            session.close()

    def approve():
        assert started.wait(5)
        session = get_sessionmaker()()
        try:
            decide_run(session, run_id, "approve", "Control room")
            return "approved"
        except ApiError as exc:
            return exc.status_code
        finally:
            session.close()

    writer = threading.Thread(target=change_stock_then_release)
    writer.start()
    outcome = approve()
    writer.join(5)
    assert outcome == 409
    stored = seeded.get(f"/api/v1/allocation-runs/{run_id}", headers=AUTH)
    assert stored.json()["approval_status"] == "proposed"


def test_overlapping_approval_sees_a_verified_demand_change(seeded):
    created = seeded.post(
        "/api/v1/allocation-runs",
        headers=AUTH,
        json={"disaster_event_id": str(EVENT_ID), "fairness_target_ratio": 0.5, "actor_label": "Control room"},
    )
    assert created.status_code == 201, created.text
    run_id = created.json()["id"]
    from sqlalchemy import select

    from app.database.models import Incident
    from app.database.session import get_sessionmaker
    from app.services.planning import decide_run

    started = threading.Event()

    def raise_verified_demand():
        session = get_sessionmaker()()
        try:
            from app.database.locking import lock_active_event

            lock_active_event(session)
            incident = session.scalar(select(Incident).where(Incident.verified_kit_quantity > 0).limit(1))
            incident.verified_kit_quantity += 5
            session.flush()
            started.set()
            time.sleep(0.3)
            session.commit()
        finally:
            session.close()

    writer = threading.Thread(target=raise_verified_demand)
    writer.start()
    assert started.wait(5)
    session = get_sessionmaker()()
    try:
        with pytest.raises(ApiError) as caught:
            decide_run(session, run_id, "approve", "Control room")
        assert caught.value.status_code == 409
    finally:
        session.close()
    writer.join(5)
    stored = seeded.get(f"/api/v1/allocation-runs/{run_id}", headers=AUTH)
    assert stored.json()["approval_status"] == "proposed"


def test_two_approval_attempts_leave_one_decision(seeded):
    created = seeded.post(
        "/api/v1/allocation-runs",
        headers=AUTH,
        json={"disaster_event_id": str(EVENT_ID), "fairness_target_ratio": 0.5, "actor_label": "Control room"},
    )
    run_id = created.json()["id"]
    from app.database.session import get_sessionmaker
    from app.services.planning import decide_run

    barrier = threading.Barrier(2)
    outcomes = []

    def attempt():
        session = get_sessionmaker()()
        barrier.wait(5)
        try:
            decide_run(session, run_id, "approve", "Control room")
            outcomes.append(200)
        except ApiError as exc:
            outcomes.append(exc.status_code)
        finally:
            session.close()

    threads = [threading.Thread(target=attempt) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(5)
    assert sorted(outcomes) == [200, 409]
    stored = seeded.get(f"/api/v1/allocation-runs/{run_id}", headers=AUTH).json()
    assert stored["approval_status"] == "approved"
    audit = seeded.get("/api/v1/audit-events?limit=200", headers=AUTH).json()
    approvals = [row for row in audit["data"] if row["event_type"] == "allocation_approved" and row["entity_id"] == run_id]
    assert len(approvals) == 1


def test_same_report_cannot_be_verified_twice_concurrently(seeded):
    created = seeded.post(
        "/api/v1/messages/simulations",
        headers={**AUTH, "Idempotency-Key": str(uuid4())},
        json={
            "disaster_event_id": str(EVENT_ID),
            "raw_text": "HELP | VILLAGE=Synthetic Danpur | KITS=4",
            "language_hint": "english",
        },
    )
    report_id = created.json()["extracted_report"]["id"]
    from app.database.session import get_sessionmaker
    from app.schemas.messages import ReviewRequest
    from app.seed import DANPUR_ID
    from app.services.reviews import review_report

    barrier = threading.Barrier(2)
    outcomes = []

    def attempt():
        session = get_sessionmaker()()
        barrier.wait(5)
        try:
            review_report(
                session,
                report_id,
                ReviewRequest(
                    decision="verify",
                    village_id=DANPUR_ID,
                    safety_status="unknown",
                    urgency="high",
                    verified_kit_quantity=4,
                    reviewer_label="Control room",
                ),
            )
            outcomes.append(200)
        except ApiError as exc:
            outcomes.append(exc.status_code)
        finally:
            session.close()

    threads = [threading.Thread(target=attempt) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(5)
    assert sorted(outcomes) == [200, 409]
    demand = seeded.get("/api/v1/demand/verified", headers=AUTH).json()
    assert demand["total_verified_kits"] == 94


def test_operational_road_change_blocks_stale_approval(seeded):
    created = seeded.post(
        "/api/v1/allocation-runs",
        headers=AUTH,
        json={"disaster_event_id": str(EVENT_ID), "fairness_target_ratio": 0.5, "actor_label": "Control room"},
    )
    run_id = created.json()["id"]
    from app.database.models import RoadEdge
    from app.database.session import get_sessionmaker
    from app.services.planning import decide_run

    started = threading.Event()

    def close_then_commit():
        session = get_sessionmaker()()
        try:
            from app.database.locking import lock_active_event

            lock_active_event(session)
            edge = session.get(RoadEdge, BRIDGE_EDGE_ID)
            edge.status = "closed"
            session.flush()
            started.set()
            time.sleep(0.3)
            session.commit()
        finally:
            session.close()

    writer = threading.Thread(target=close_then_commit)
    writer.start()
    assert started.wait(5)
    session = get_sessionmaker()()
    try:
        with pytest.raises(ApiError) as caught:
            decide_run(session, run_id, "approve", "Control room")
        assert caught.value.status_code == 409
    finally:
        session.close()
        writer.join(5)
    assert seeded.get(f"/api/v1/allocation-runs/{run_id}", headers=AUTH).json()["approval_status"] == "proposed"


def test_conflicting_duplicate_decisions_keep_one(seeded):
    first = seeded.post(
        "/api/v1/messages/simulations",
        headers={**AUTH, "Idempotency-Key": str(uuid4())},
        json={"disaster_event_id": str(EVENT_ID), "raw_text": "HELP | VILLAGE=Synthetic Alandpur | KITS=6", "language_hint": "english"},
    )
    second = seeded.post(
        "/api/v1/messages/simulations",
        headers={**AUTH, "Idempotency-Key": str(uuid4())},
        json={"disaster_event_id": str(EVENT_ID), "raw_text": "HELP | VILLAGE=Synthetic Alandpur | KITS=6", "language_hint": "english"},
    )
    assert first.status_code == 201 and second.status_code == 201
    candidate_id = seeded.get("/api/v1/duplicate-candidates?status=suggested", headers=AUTH).json()["data"][0]["id"]
    from app.database.session import get_sessionmaker
    from app.schemas.messages import DuplicateDecisionRequest
    from app.services.reviews import decide_duplicate

    barrier = threading.Barrier(2)
    outcomes = []

    def attempt(decision: str):
        session = get_sessionmaker()()
        barrier.wait(5)
        try:
            decide_duplicate(session, candidate_id, DuplicateDecisionRequest(decision=decision, reviewer_label="Control room"))
            outcomes.append(decision)
        except ApiError as exc:
            outcomes.append(exc.status_code)
        finally:
            session.close()

    threads = [
        threading.Thread(target=attempt, args=("confirm_same",)),
        threading.Thread(target=attempt, args=("reject_distinct",)),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(5)
    assert 409 in outcomes
    assert any(item in outcomes for item in ("confirm_same", "reject_distinct"))
    stored = seeded.get("/api/v1/duplicate-candidates?status=suggested", headers=AUTH).json()
    assert stored["page"]["total"] == 0


def test_repeated_webhook_delivery_stores_one_message(seeded):
    from app.database.session import get_sessionmaker
    from app.messaging.ingest import accept_message

    barrier = threading.Barrier(2)
    replays = []

    def attempt():
        session = get_sessionmaker()()
        barrier.wait(5)
        try:
            _message, _report, replay = accept_message(
                session,
                source="twilio",
                data_origin="provider",
                idempotency_key="SM-overlap",
                text="SAFE | VILLAGE=Synthetic Belpadia",
                language_hint="unknown",
                received_at=None,
                event_id=None,
                provider_message_ref="SM-overlap",
                actor="twilio",
            )
            replays.append(replay)
        finally:
            session.close()

    threads = [threading.Thread(target=attempt) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(5)
    assert sorted(replays) == [False, True]
    messages = seeded.get("/api/v1/messages?source=twilio", headers=AUTH).json()
    assert messages["page"]["total"] == 1
