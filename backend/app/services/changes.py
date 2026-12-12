"""Warehouse edits and road or inventory disruptions. Operational writes change live rows. Simulations do not."""

from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.models import AuditEvent, RoadDisruption, RoadEdge, Warehouse
from app.errors import ApiError
from app.schemas.allocation import AuditPage, AuditEventResponse, DisruptionPage, DisruptionResponse
from app.schemas.responses import PageMeta, WarehouseResponse
from app.database.locking import lock_active_event
from app.services.planning import require_active


def _audit(db: Session, event_id: UUID, event_type: str, entity_type: str, entity_id: UUID, summary: str, actor: str, payload: dict) -> None:
    db.add(
        AuditEvent(
            id=uuid4(),
            disaster_event_id=event_id,
            event_type=event_type,
            entity_type=entity_type,
            entity_id=entity_id,
            summary=summary,
            actor_label=actor,
            payload=payload,
            created_at=datetime.now(timezone.utc),
        )
    )


def _warehouse(db: Session, warehouse_id: UUID, *, lock: bool = False) -> Warehouse:
    event = lock_active_event(db) if lock else require_active(db)
    stmt = select(Warehouse).where(Warehouse.id == warehouse_id, Warehouse.disaster_event_id == event.id)
    if lock:
        stmt = stmt.with_for_update()
    warehouse = db.scalar(stmt)
    if warehouse is None:
        raise ApiError(404, "not_found", "Warehouse was not found.")
    return warehouse


def set_inventory(db: Session, warehouse_id: UUID, kits: int, actor: str) -> WarehouseResponse:
    warehouse = _warehouse(db, warehouse_id, lock=True)
    warehouse.inventory_kits = kits
    warehouse.updated_at = datetime.now(timezone.utc)
    _audit(
        db,
        warehouse.disaster_event_id,
        "inventory_updated",
        "warehouse",
        warehouse.id,
        f"Set {warehouse.name} inventory to {kits} relief kits. No allocation was changed.",
        actor,
        {"inventory_kits": kits},
    )
    db.commit()
    return WarehouseResponse.model_validate(warehouse, from_attributes=True)


def set_fleet(db: Session, warehouse_id: UUID, vehicles: int, capacity: int, actor: str) -> WarehouseResponse:
    warehouse = _warehouse(db, warehouse_id, lock=True)
    warehouse.vehicle_count = vehicles
    warehouse.vehicle_capacity_kits = capacity
    warehouse.updated_at = datetime.now(timezone.utc)
    _audit(
        db,
        warehouse.disaster_event_id,
        "fleet_updated",
        "warehouse",
        warehouse.id,
        f"Set {warehouse.name} fleet to {vehicles} vehicles of capacity {capacity}.",
        actor,
        {"vehicle_count": vehicles, "vehicle_capacity_kits": capacity},
    )
    db.commit()
    return WarehouseResponse.model_validate(warehouse, from_attributes=True)


def _edge(db: Session, edge_id: UUID, *, lock: bool = False) -> RoadEdge:
    event = lock_active_event(db) if lock else require_active(db)
    stmt = select(RoadEdge).where(RoadEdge.id == edge_id, RoadEdge.disaster_event_id == event.id)
    if lock:
        stmt = stmt.with_for_update()
    edge = db.scalar(stmt)
    if edge is None:
        raise ApiError(404, "not_found", "Road edge was not found.")
    return edge


def _supersede(db: Session, edge_id: UUID) -> None:
    previous = db.scalars(
        select(RoadDisruption).where(
            RoadDisruption.road_edge_id == edge_id,
            RoadDisruption.status == "applied",
        )
    ).all()
    for row in previous:
        row.status = "superseded"


def close_road(db: Session, mode: str, edge_id: UUID, actor: str, note: str | None) -> DisruptionResponse:
    edge = _edge(db, edge_id, lock=mode == "operational")
    if mode == "operational" and edge.status == "closed":
        raise ApiError(409, "conflict", "The road is already closed.")
    status = "hypothetical"
    if mode == "operational":
        _supersede(db, edge.id)
        edge.status = "closed"
        status = "applied"
    row = RoadDisruption(
        id=uuid4(),
        disaster_event_id=edge.disaster_event_id,
        kind="road_closure",
        mode=mode,
        status=status,
        road_edge_id=edge.id,
        warehouse_id=None,
        resulting_inventory_kits=None,
        note=note,
        actor_label=actor,
        created_at=datetime.now(timezone.utc),
    )
    db.add(row)
    _audit(
        db,
        edge.disaster_event_id,
        "road_closed",
        "road_edge",
        edge.id,
        f"{'Operational' if mode == 'operational' else 'Hypothetical'} closure recorded for road {edge.id}.",
        actor,
        {"mode": mode, "status": status},
    )
    db.commit()
    return DisruptionResponse.model_validate(row, from_attributes=True)


def reopen_road(db: Session, mode: str, edge_id: UUID, actor: str, note: str | None) -> DisruptionResponse:
    edge = _edge(db, edge_id, lock=mode == "operational")
    if mode == "operational" and edge.status != "closed":
        raise ApiError(409, "conflict", "The road is not closed.")
    status = "hypothetical"
    if mode == "operational":
        _supersede(db, edge.id)
        edge.status = "open"
        status = "applied"
    row = RoadDisruption(
        id=uuid4(),
        disaster_event_id=edge.disaster_event_id,
        kind="road_reopen",
        mode=mode,
        status=status,
        road_edge_id=edge.id,
        warehouse_id=None,
        resulting_inventory_kits=None,
        note=note,
        actor_label=actor,
        created_at=datetime.now(timezone.utc),
    )
    db.add(row)
    _audit(
        db,
        edge.disaster_event_id,
        "road_reopened",
        "road_edge",
        edge.id,
        f"{'Operational' if mode == 'operational' else 'Hypothetical'} reopening recorded for road {edge.id}.",
        actor,
        {"mode": mode, "status": status},
    )
    db.commit()
    return DisruptionResponse.model_validate(row, from_attributes=True)


def simulate_inventory(db: Session, warehouse_id: UUID, resulting: int, actor: str, note: str | None) -> DisruptionResponse:
    warehouse = _warehouse(db, warehouse_id)
    if resulting >= warehouse.inventory_kits:
        raise ApiError(
            422,
            "validation_error",
            "An inventory simulation must reduce current stock.",
            [{"field": "resulting_inventory_kits", "issue": "must be below current inventory"}],
        )
    row = RoadDisruption(
        id=uuid4(),
        disaster_event_id=warehouse.disaster_event_id,
        kind="inventory_reduction",
        mode="simulation",
        status="hypothetical",
        road_edge_id=None,
        warehouse_id=warehouse.id,
        resulting_inventory_kits=resulting,
        note=note,
        actor_label=actor,
        created_at=datetime.now(timezone.utc),
    )
    db.add(row)
    _audit(
        db,
        warehouse.disaster_event_id,
        "inventory_simulated",
        "warehouse",
        warehouse.id,
        f"Hypothetical inventory of {resulting} kits recorded for {warehouse.name}. Live stock was not changed.",
        actor,
        {"resulting_inventory_kits": resulting, "live_inventory_unchanged": True},
    )
    db.commit()
    return DisruptionResponse.model_validate(row, from_attributes=True)


def list_disruptions(db: Session, kind: str | None, mode: str | None, limit: int, offset: int) -> DisruptionPage:
    from app.services.reads import active_event

    event = active_event(db)
    if event is None:
        return DisruptionPage(data=[], page=PageMeta(limit=limit, offset=offset, total=0))
    stmt = select(RoadDisruption).where(RoadDisruption.disaster_event_id == event.id)
    if kind:
        stmt = stmt.where(RoadDisruption.kind == kind)
    if mode:
        stmt = stmt.where(RoadDisruption.mode == mode)
    rows = list(db.scalars(stmt.order_by(RoadDisruption.created_at.desc())).all())
    page = rows[offset : offset + limit]
    return DisruptionPage(
        data=[DisruptionResponse.model_validate(row, from_attributes=True) for row in page],
        page=PageMeta(limit=limit, offset=offset, total=len(rows)),
    )


AUDIT_TYPES = {
    "message_accepted",
    "message_replayed",
    "extraction_completed",
    "extraction_failed",
    "report_verified",
    "report_rejected",
    "report_corrected",
    "duplicate_confirmed",
    "duplicate_rejected",
    "inventory_updated",
    "fleet_updated",
    "road_closed",
    "road_reopened",
    "inventory_simulated",
    "allocation_created",
    "allocation_approved",
    "allocation_rejected",
    "allocation_revised",
}


def _aware(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def list_audits(
    db: Session,
    event_type: str | None,
    allocation_run_id: UUID | None,
    occurred_from: datetime | None,
    occurred_to: datetime | None,
    limit: int,
    offset: int,
) -> AuditPage:
    from app.services.reads import active_event

    if event_type is not None and event_type not in AUDIT_TYPES:
        raise ApiError(422, "validation_error", "Unknown audit event type.")
    event = active_event(db)
    if event is None:
        return AuditPage(data=[], page=PageMeta(limit=limit, offset=offset, total=0))
    rows = list(
        db.scalars(
            select(AuditEvent)
            .where(AuditEvent.disaster_event_id == event.id)
            .order_by(AuditEvent.created_at.desc())
        ).all()
    )
    if event_type is not None:
        rows = [row for row in rows if row.event_type == event_type]
    if allocation_run_id is not None:
        rows = [row for row in rows if row.allocation_run_id == allocation_run_id]
    if occurred_from is not None:
        start = _aware(occurred_from)
        rows = [row for row in rows if _aware(row.created_at) >= start]
    if occurred_to is not None:
        end = _aware(occurred_to)
        rows = [row for row in rows if _aware(row.created_at) <= end]
    page = rows[offset : offset + limit]
    return AuditPage(
        data=[AuditEventResponse.model_validate(row, from_attributes=True) for row in page],
        page=PageMeta(limit=limit, offset=offset, total=len(rows)),
    )
