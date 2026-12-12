"""Deterministic synthetic cyclone scenario. It does not overwrite an existing event."""

import sys
from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.models import (
    DemandRecord,
    DisasterEvent,
    ExtractedReport,
    Incident,
    IncomingMessage,
    RoadEdge,
    RoadNode,
    Village,
    Warehouse,
)
from app.database.session import get_sessionmaker

EVENT_ID = UUID("11111111-1111-4111-8111-111111111111")
JUNCTION_NODE_ID = UUID("44444444-4444-4444-8444-444444444001")
BRIDGE_EDGE_ID = UUID("55555555-5555-4555-8555-555555555514")

DISTRICT = "Synthetic coastal district"
STARTED = datetime(2026, 6, 1, tzinfo=timezone.utc)
EVIDENCE = "Seeded demonstration record. No SMS was received and no language model ran."
SUMMARY = (
    "Fictional cyclone exercise inspired by coastal Odisha. "
    "Village names, roads, inventories, and reports are synthetic. "
    "This is not a survey of real infrastructure and not a live cyclone."
)


class SeedRefused(RuntimeError):
    """The database already holds an event the seed must not replace."""


def _village_id(number: int) -> UUID:
    return UUID(f"22222222-2222-4222-8222-2222222222{number:02d}")


def _village_node_id(number: int) -> UUID:
    return UUID(f"44444444-4444-4444-8444-4444444442{number:02d}")


def _warehouse_id(number: int) -> UUID:
    return UUID(f"33333333-3333-4333-8333-3333333333{number:02d}")


def _warehouse_node_id(number: int) -> UUID:
    return UUID(f"44444444-4444-4444-8444-4444444443{number:02d}")


def _message_id(number: int) -> UUID:
    return UUID(f"66666666-6666-4666-8666-6666666666{number:02d}")


def _report_id(number: int) -> UUID:
    return UUID(f"77777777-7777-4777-8777-7777777777{number:02d}")


def _incident_id(number: int) -> UUID:
    return UUID(f"88888888-8888-4888-8888-8888888888{number:02d}")


def _demand_id(number: int) -> UUID:
    return UUID(f"99999999-9999-4999-8999-9999999999{number:02d}")


def _edge_id(number: int) -> UUID:
    return UUID(f"55555555-5555-4555-8555-5555555555{number:02d}")


# number, name, latitude, longitude, population, block, contact_status
VILLAGES = [
    (1, "Synthetic Ratnapur", 19.81, 85.84, 4100, "Synthetic block A", "verified"),
    (2, "Synthetic Kharodpur", 19.86, 85.90, 2800, "Synthetic block A", "verified"),
    (3, "Synthetic Belpadia", 20.02, 86.08, 1900, "Synthetic block B", "verified"),
    (4, "Synthetic Danpur", 19.90, 85.96, 2200, "Synthetic block A", "verification_required"),
    (5, "Synthetic Nilgiri Halt", 19.94, 86.02, 1500, "Synthetic block B", "verification_required"),
    (6, "Synthetic Chandpur Camp", 20.22, 85.86, 2600, "Synthetic block C", "report_received"),
    (7, "Synthetic Alandpur", 19.88, 85.80, 1700, "Synthetic block A", "verified"),
    (8, "Synthetic Balipara", 19.75, 85.90, 3300, "Synthetic block A", "verified"),
    (9, "Synthetic Gopalpur Camp", 19.70, 86.20, 1800, "Synthetic block D", "verification_required"),
    (10, "Synthetic Marshaghai Camp", 20.30, 86.20, 2100, "Synthetic block C", "report_received"),
]

WAREHOUSES = [
    (1, "Synthetic Puri Store", 19.80, 85.82, 120, 3, 20),
    (2, "Synthetic Cuttack Store", 20.27, 85.84, 60, 2, 15),
    (3, "Synthetic Paradeep Store", 20.32, 86.61, 25, 1, 10),
]

# edge number, from node, to node, distance_km, travel_time_min
# Edge 14 is the only connection to Belpadia.
EDGES = [
    (1, _warehouse_node_id(1), JUNCTION_NODE_ID, 18.0, 25),
    (2, _warehouse_node_id(1), _warehouse_node_id(3), 22.0, 30),
    (3, _warehouse_node_id(3), JUNCTION_NODE_ID, 14.0, 20),
    (4, _warehouse_node_id(2), JUNCTION_NODE_ID, 20.0, 28),
    (5, JUNCTION_NODE_ID, _village_node_id(1), 9.0, 15),
    (6, JUNCTION_NODE_ID, _village_node_id(2), 11.0, 18),
    (7, _village_node_id(2), _village_node_id(4), 7.0, 12),
    (8, _village_node_id(4), _village_node_id(5), 10.0, 16),
    (9, JUNCTION_NODE_ID, _village_node_id(8), 13.0, 22),
    (10, JUNCTION_NODE_ID, _village_node_id(7), 8.0, 14),
    (11, _warehouse_node_id(2), _village_node_id(6), 6.0, 10),
    (12, _warehouse_node_id(2), _village_node_id(10), 12.0, 18),
    (13, _warehouse_node_id(3), _village_node_id(9), 8.0, 12),
    (14, JUNCTION_NODE_ID, _village_node_id(3), 11.0, 20),
    (15, _village_node_id(1), _village_node_id(2), 6.0, 10),
]

DANPUR_ID = _village_id(4)
BELPADIA_ID = _village_id(3)
CHANDPUR_ID = _village_id(6)
RATNAPUR_ID = _village_id(1)
PURI_WAREHOUSE_ID = _warehouse_id(1)


def _need(category: str, quantity: int, urgency: str, becomes_kit_demand: bool) -> dict:
    return {
        "category": category,
        "quantity": quantity,
        "urgency": urgency,
        "confidence": "unknown",
        "evidence": EVIDENCE,
        "becomes_kit_demand": becomes_kit_demand,
    }


def _at(minutes: int) -> datetime:
    return STARTED + timedelta(minutes=minutes)


# number, village number, status, urgency, safety, reported, verified or None, needs, minute
REPORTS = [
    (1, 1, "verified", "critical", "unsafe", 40, 40, [_need("relief_kit", 40, "critical", True)], 120),
    (2, 2, "verified", "high", "unsafe", 30, 25, [_need("relief_kit", 30, "high", True)], 130),
    (3, 3, "verified", "medium", "unsafe", 15, 15, [_need("relief_kit", 15, "medium", True)], 140),
    (4, 8, "verified", "low", "unknown", 10, 10, [_need("relief_kit", 10, "low", True)], 150),
    (
        5,
        7,
        "verified",
        "low",
        "unsafe",
        0,
        0,
        [_need("medical", 2, "low", False)],
        160,
    ),
    (6, 6, "needs_review", "high", "unknown", 12, None, [_need("relief_kit", 12, "high", True)], 180),
    (7, 10, "needs_review", "high", "unsafe", 0, None, [_need("rescue", 1, "high", False)], 190),
]


def apply_seed(session: Session) -> str:
    """Insert the demonstration once. Return 'seeded' or 'already_seeded'.

    A second call does not rewrite rows. An operational event, or any other
    active event, stops the command before it writes.
    """
    existing = session.get(DisasterEvent, EVENT_ID)
    if existing is not None:
        if existing.data_origin != "demonstration":
            raise SeedRefused("The demonstration event id already holds non-demonstration data.")
        return "already_seeded"
    other_active = session.scalar(select(DisasterEvent).where(DisasterEvent.status == "active"))
    if other_active is not None:
        raise SeedRefused("An active event already exists. The seed will not overwrite it.")
    operational = session.scalar(select(DisasterEvent).where(DisasterEvent.data_origin == "operational"))
    if operational is not None:
        raise SeedRefused("Operational events exist. The seed will not overwrite them.")

    session.add(
        DisasterEvent(
            id=EVENT_ID,
            name="Synthetic Cyclone Demo — Odisha Coast",
            status="active",
            data_origin="demonstration",
            summary=SUMMARY,
            started_at=STARTED,
            ended_at=None,
            created_at=STARTED,
            updated_at=STARTED,
        )
    )
    session.flush()

    for number, name, latitude, longitude, _population, _block, _status in VILLAGES:
        session.add(
            RoadNode(
                id=_village_node_id(number),
                disaster_event_id=EVENT_ID,
                kind="village",
                name=name,
                latitude=latitude,
                longitude=longitude,
                village_id=None,
                warehouse_id=None,
            )
        )
    for number, name, latitude, longitude, _kits, _vehicles, _capacity in WAREHOUSES:
        session.add(
            RoadNode(
                id=_warehouse_node_id(number),
                disaster_event_id=EVENT_ID,
                kind="warehouse",
                name=name,
                latitude=latitude,
                longitude=longitude,
                village_id=None,
                warehouse_id=None,
            )
        )
    session.add(
        RoadNode(
            id=JUNCTION_NODE_ID,
            disaster_event_id=EVENT_ID,
            kind="junction",
            name="Synthetic Delta Junction",
            latitude=19.98,
            longitude=86.00,
            village_id=None,
            warehouse_id=None,
        )
    )
    session.flush()

    message_minute = {item[1]: item[8] for item in REPORTS}
    for number, name, latitude, longitude, population, block, contact_status in VILLAGES:
        minute = message_minute.get(number)
        session.add(
            Village(
                id=_village_id(number),
                disaster_event_id=EVENT_ID,
                name=name,
                district=DISTRICT,
                block=block,
                latitude=latitude,
                longitude=longitude,
                population=population,
                road_node_id=_village_node_id(number),
                contact_status=contact_status,
                last_message_at=_at(minute) if minute is not None else None,
                created_at=STARTED,
                updated_at=STARTED,
            )
        )
    for number, name, latitude, longitude, kits, vehicles, capacity in WAREHOUSES:
        session.add(
            Warehouse(
                id=_warehouse_id(number),
                disaster_event_id=EVENT_ID,
                name=name,
                latitude=latitude,
                longitude=longitude,
                road_node_id=_warehouse_node_id(number),
                inventory_kits=kits,
                vehicle_count=vehicles,
                vehicle_capacity_kits=capacity,
                updated_at=STARTED,
            )
        )
    session.flush()

    for number, name, *_rest in VILLAGES:
        node = session.get(RoadNode, _village_node_id(number))
        node.village_id = _village_id(number)
    for number, name, *_rest in WAREHOUSES:
        node = session.get(RoadNode, _warehouse_node_id(number))
        node.warehouse_id = _warehouse_id(number)
    session.flush()

    for number, from_node, to_node, distance_km, travel_time_min in EDGES:
        session.add(
            RoadEdge(
                id=_edge_id(number),
                disaster_event_id=EVENT_ID,
                from_node_id=from_node,
                to_node_id=to_node,
                distance_km=distance_km,
                travel_time_min=travel_time_min,
                status="open",
                bidirectional=True,
            )
        )

    pending_reports = []
    for number, village_number, status, urgency, safety, reported, verified, needs, minute in REPORTS:
        received = _at(minute)
        slug = f"seed-village-{village_number:02d}"
        session.add(
            IncomingMessage(
                id=_message_id(number),
                disaster_event_id=EVENT_ID,
                source="simulator",
                data_origin="simulator",
                idempotency_key=slug,
                received_at=received,
                raw_text=(
                    "SYNTHETIC SEED, NOT A RECEIVED SMS: "
                    f"demonstration note for village {village_number}."
                ),
                language_hint="english",
                provider_message_ref=None,
                ingestion_status="accepted",
                created_at=received,
            )
        )
        if status == "verified":
            session.add(
                Incident(
                    id=_incident_id(number),
                    disaster_event_id=EVENT_ID,
                    village_id=_village_id(village_number),
                    status="open",
                    verified_kit_quantity=verified,
                    created_at=received,
                    updated_at=received,
                )
            )
        pending_reports.append(
            (number, village_number, status, urgency, safety, reported, verified, needs, received)
        )
    session.flush()
    pending_demands = []
    for number, village_number, status, urgency, safety, reported, verified, needs, received in pending_reports:
        session.add(
            ExtractedReport(
                id=_report_id(number),
                disaster_event_id=EVENT_ID,
                incoming_message_id=_message_id(number),
                village_id=_village_id(village_number),
                incident_id=_incident_id(number) if status == "verified" else None,
                status=status,
                confidence="unknown",
                safety_status=safety,
                urgency=urgency,
                reported_kit_quantity=reported,
                verified_kit_quantity=verified,
                needs=needs,
                evidence_summary=EVIDENCE,
                extraction_error=None,
                reviewed_at=received if status == "verified" else None,
                reviewer_label="Seed" if status == "verified" else None,
                created_at=received,
                updated_at=received,
            )
        )
        if status == "verified":
            pending_demands.append((number, village_number, reported, verified, urgency, received))
    session.flush()
    for number, village_number, reported, verified, urgency, received in pending_demands:
        session.add(
            DemandRecord(
                id=_demand_id(number),
                disaster_event_id=EVENT_ID,
                village_id=_village_id(village_number),
                incident_id=_incident_id(number),
                extracted_report_id=_report_id(number),
                commodity="relief_kit",
                reported_quantity=reported,
                verified_quantity=verified,
                urgency=urgency,
                verification_status="verified",
                created_at=received,
                updated_at=received,
            )
        )
    session.flush()
    return "seeded"


def main() -> None:
    session = get_sessionmaker()()
    try:
        result = apply_seed(session)
        session.commit()
    except SeedRefused as exc:
        session.rollback()
        print(str(exc), file=sys.stderr)
        raise SystemExit(2) from exc
    finally:
        session.close()
    print(result)


if __name__ == "__main__":
    main()
