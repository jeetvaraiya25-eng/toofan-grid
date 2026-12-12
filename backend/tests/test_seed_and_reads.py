"""Seeded demonstration data and the read APIs that expose it."""

from uuid import uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.database.models import DemandRecord, DisasterEvent, IncomingMessage, RoadEdge, Village, Warehouse
from app.database.session import get_sessionmaker
from app.seed import (
    BELPADIA_ID,
    BRIDGE_EDGE_ID,
    CHANDPUR_ID,
    DANPUR_ID,
    EVENT_ID,
    PURI_WAREHOUSE_ID,
    RATNAPUR_ID,
    STARTED,
    SeedRefused,
    apply_seed,
)
from tests.conftest import AUTH


def _session():
    return get_sessionmaker()()


def test_seed_is_idempotent(migrated):
    session = _session()
    try:
        assert apply_seed(session) == "seeded"
        session.commit()
        assert apply_seed(session) == "already_seeded"
        session.commit()
        assert session.scalar(select(func.count()).select_from(Village)) == 10
    finally:
        session.close()


def test_seed_refuses_operational_data(migrated):
    session = _session()
    try:
        session.add(
            DisasterEvent(
                id=uuid4(),
                name="Operational exercise",
                status="active",
                data_origin="operational",
                summary="Must not be replaced.",
                started_at=STARTED,
                ended_at=None,
                created_at=STARTED,
                updated_at=STARTED,
            )
        )
        session.commit()
        with pytest.raises(SeedRefused):
            apply_seed(session)
        session.rollback()
        assert session.scalar(select(func.count()).select_from(Village)) == 0
        assert session.scalar(select(DisasterEvent.name)) == "Operational exercise"
    finally:
        session.close()


def test_dashboard_counts_match_the_seed(seeded):
    summary = seeded.get("/api/v1/dashboard/summary", headers=AUTH).json()
    stats = seeded.get("/api/v1/dashboard/village-statistics", headers=AUTH).json()
    resources = seeded.get("/api/v1/dashboard/resources", headers=AUTH).json()
    activity = seeded.get("/api/v1/dashboard/activity", headers=AUTH).json()
    event = seeded.get("/api/v1/disaster-events/active", headers=AUTH).json()

    assert summary["messages_received"] == 7
    assert summary["reports_needs_review"] == 2
    assert summary["duplicate_candidates_open"] == 0
    assert summary["verification_required_count"] == 3
    assert summary["verified_kit_demand"] == 90
    assert summary["available_kits"] == 205
    assert summary["available_vehicles"] == 6
    assert summary["latest_allocation_run_id"] is None
    assert summary["disaster_event"]["id"] == str(EVENT_ID)
    assert summary["disaster_event"]["data_origin"] == "demonstration"
    assert summary["generated_at"].endswith("Z")
    assert summary["disaster_event"]["started_at"].endswith("Z")

    assert stats == {
        "village_count": 10,
        "by_contact_status": {
            "verification_required": 3,
            "report_received": 2,
            "verified": 5,
        },
        "verified_need_village_count": 4,
        "verified_no_need_village_count": 1,
    }
    assert resources == {
        "warehouse_count": 3,
        "inventory_kits": 205,
        "vehicle_count": 6,
        "vehicle_capacity_kits_total": 100,
    }
    assert activity["data"] == []
    assert activity["page"] == {"limit": 20, "offset": 0, "total": 0}
    assert event["data"]["name"] == "Synthetic Cyclone Demo — Odisha Coast"


def test_village_warehouse_and_road_retrieval(seeded):
    villages = seeded.get("/api/v1/villages", headers=AUTH)
    assert villages.status_code == 200
    page = villages.json()
    assert page["page"]["total"] == 10
    names = [item["name"] for item in page["data"]]
    assert names == sorted(names)

    detail = seeded.get(f"/api/v1/villages/{RATNAPUR_ID}", headers=AUTH).json()
    assert detail["reported_kit_demand"] == 40
    assert detail["verified_kit_demand"] == 40
    assert detail["reachable"] is True
    assert detail["active_incident_count"] == 1

    kharod = next(item for item in page["data"] if item["name"] == "Synthetic Kharodpur")
    assert kharod["reported_kit_demand"] == 30
    assert kharod["verified_kit_demand"] == 25

    warehouses = seeded.get("/api/v1/warehouses", headers=AUTH).json()
    assert warehouses["page"]["total"] == 3
    puri = seeded.get(f"/api/v1/warehouses/{PURI_WAREHOUSE_ID}", headers=AUTH).json()
    assert puri["inventory_kits"] == 120
    assert puri["vehicle_count"] == 3
    assert puri["vehicle_capacity_kits"] == 20

    network = seeded.get("/api/v1/road-network", headers=AUTH).json()
    assert len(network["nodes"]) == 14
    assert len(network["edges"]) == 15
    assert "disaster_event_id" not in network["nodes"][0]
    assert "disaster_event_id" not in network["edges"][0]
    assert all(edge["status"] == "open" for edge in network["edges"])


def test_verified_demand_excludes_silent_villages_and_unverified_reports(seeded):
    demand = seeded.get("/api/v1/demand/verified", headers=AUTH).json()
    assert demand["commodity"] == "relief_kit"
    assert demand["total_verified_kits"] == 90
    ids = {item["village_id"] for item in demand["by_village"]}
    assert str(DANPUR_ID) not in ids
    assert str(CHANDPUR_ID) not in ids
    assert len(demand["by_village"]) == 4
    belpadia = next(item for item in demand["by_village"] if item["village_id"] == str(BELPADIA_ID))
    assert belpadia["verified_kits"] == 15
    assert belpadia["reachable"] is True

    queue = seeded.get("/api/v1/verification-queue", headers=AUTH).json()
    assert queue["demand_implied"] is False
    assert queue["page"]["total"] == 10
    unverified = [item for item in queue["data"] if item["contact_status"] != "verified"]
    verified = [item for item in queue["data"] if item["contact_status"] == "verified"]
    assert all(item["verified_kit_demand"] == 0 for item in unverified)
    assert sum(item["verified_kit_demand"] for item in verified) == 90
    assert sum(item["contact_status"] == "verification_required" for item in queue["data"]) == 3
    assert sum(item["contact_status"] == "report_received" for item in queue["data"]) == 2

    silent = seeded.get(f"/api/v1/villages/{DANPUR_ID}/demand", headers=AUTH).json()
    assert silent["reported_kit_quantity"] == 0
    assert silent["verified_kit_quantity"] == 0
    assert silent["demand_records"] == []
    reports = seeded.get(f"/api/v1/villages/{DANPUR_ID}/reports", headers=AUTH).json()
    assert reports["data"] == []

    chandpur = seeded.get(f"/api/v1/villages/{CHANDPUR_ID}/demand", headers=AUTH).json()
    assert chandpur["reported_kit_quantity"] == 12
    assert chandpur["verified_kit_quantity"] == 0
    assert chandpur["demand_records"] == []


def test_closing_the_bridge_makes_only_belpadia_unreachable(seeded):
    session = _session()
    try:
        edge = session.get(RoadEdge, BRIDGE_EDGE_ID)
        edge.status = "closed"
        session.commit()
    finally:
        session.close()

    belpadia = seeded.get(f"/api/v1/villages/{BELPADIA_ID}", headers=AUTH).json()
    ratnapur = seeded.get(f"/api/v1/villages/{RATNAPUR_ID}", headers=AUTH).json()
    demand = seeded.get("/api/v1/demand/verified", headers=AUTH).json()
    belpadia_demand = next(item for item in demand["by_village"] if item["village_id"] == str(BELPADIA_ID))
    assert belpadia["reachable"] is False
    assert ratnapur["reachable"] is True
    assert belpadia_demand["reachable"] is False
    assert belpadia_demand["verified_kits"] == 15


def test_public_overview_has_no_private_fields(seeded):
    response = seeded.get("/api/v1/public/overview")
    assert response.status_code == 200
    body = response.json()
    assert body["data_origin"] == "demonstration"
    assert body["village_count"] == 10
    assert body["verification_required_count"] == 3
    assert body["verified_kit_demand"] == 90
    assert body["latest_allocation"] is None
    assert set(body["disaster_event"]) == {"id", "name", "status", "data_origin"}
    text = response.text.lower()
    assert "raw_text" not in text
    assert "phone" not in text
    assert "synthetic seed" not in text
    assert "latitude" not in text


def test_negative_quantities_and_idempotency_are_rejected(seeded):
    session = _session()
    try:
        warehouse = session.get(Warehouse, PURI_WAREHOUSE_ID)
        warehouse.inventory_kits = -1
        with pytest.raises(IntegrityError):
            session.flush()
        session.rollback()

        demand = session.scalars(select(DemandRecord)).first()
        demand.verified_quantity = -1
        with pytest.raises(IntegrityError):
            session.flush()
        session.rollback()

        original = session.scalars(select(IncomingMessage)).first()
        session.add(
            IncomingMessage(
                id=uuid4(),
                disaster_event_id=original.disaster_event_id,
                source=original.source,
                data_origin=original.data_origin,
                idempotency_key=original.idempotency_key,
                received_at=original.received_at,
                raw_text="SYNTHETIC SEED, NOT A RECEIVED SMS: duplicate key.",
                language_hint="english",
                provider_message_ref=None,
                ingestion_status="accepted",
                created_at=original.created_at,
            )
        )
        with pytest.raises(IntegrityError):
            session.flush()
        session.rollback()

        event = session.get(DisasterEvent, EVENT_ID)
        session.delete(event)
        with pytest.raises(IntegrityError):
            session.flush()
        session.rollback()
    finally:
        session.close()
