"""Build an immutable snapshot, solve it, and store the run. The solver does not hold a write transaction."""

from copy import deepcopy
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.models import (
    AllocationItem,
    AllocationRun,
    AuditEvent,
    DemandRecord,
    DisasterEvent,
    Incident,
    RoadDisruption,
    RoadEdge,
    Village,
    Warehouse,
)
from app.errors import ApiError
from app.optimization.explain import explain
from app.optimization.scaling import fairness_target
from app.optimization.solve import solve
from app.optimization.types import (
    DEFAULT_WEIGHTS,
    SOLVER_TIME_LIMIT_SECONDS,
    InputRejected,
    ServiceArc,
    SolveInput,
    SolveResult,
    VillageDemand,
    WarehouseSupply,
)
from app.routing.paths import RoadArc, routes_from_warehouses
from app.schemas.allocation import (
    AllocationParameterInfo,
    AllocationRunPage,
    AllocationRunResponse,
    FairnessBounds,
    UrgencyWeightBounds,
    UrgencyWeights,
)
from app.schemas.responses import PageMeta
from app.database.locking import lock_active_event
from app.services.limits import solve_slot
from app.services.reads import active_event

URGENCY_RANK = {"unknown": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}


def require_active(db: Session) -> DisasterEvent:
    event = active_event(db)
    if event is None:
        raise ApiError(409, "no_active_event", "No disaster event is active.")
    return event


def parameter_info() -> AllocationParameterInfo:
    return AllocationParameterInfo(
        fairness_target_ratio=FairnessBounds(),
        urgency_weights=UrgencyWeights(**DEFAULT_WEIGHTS),
        urgency_weight_bounds=UrgencyWeightBounds(
            order="critical >= high >= medium >= low >= 1 and unknown <= low"
        ),
    )


def fairness_k(ratio: float) -> int:
    for k in range(21):
        if abs(ratio - (k / 20)) <= 1e-9:
            return k
    raise ApiError(
        422,
        "validation_error",
        "Fairness target must be k/20 for an integer k from 0 to 20.",
        [{"field": "fairness_target_ratio", "issue": "not a multiple of 0.05"}],
    )


def weight_map(weights: UrgencyWeights | None) -> dict[str, int]:
    if weights is None:
        return dict(DEFAULT_WEIGHTS)
    return weights.model_dump()


def coverage_ratio(allocated: int, demand: int) -> float | None:
    if demand <= 0:
        return None
    quantized = (Decimal(allocated) / Decimal(demand)).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
    return float(quantized)


def _audit(
    db: Session,
    event_id: UUID,
    event_type: str,
    entity_type: str,
    entity_id: UUID,
    summary: str,
    actor: str,
    payload: dict,
    allocation_run_id: UUID | None = None,
) -> None:
    db.add(
        AuditEvent(
            id=uuid4(),
            disaster_event_id=event_id,
            event_type=event_type,
            allocation_run_id=allocation_run_id,
            entity_type=entity_type,
            entity_id=entity_id,
            summary=summary,
            actor_label=actor,
            payload=payload,
            created_at=datetime.now(timezone.utc),
        )
    )


def live_snapshot(db: Session, event: DisasterEvent, ratio: float, weights: dict[str, int]) -> dict:
    incidents = list(db.scalars(select(Incident).where(Incident.disaster_event_id == event.id)).all())
    records = list(db.scalars(select(DemandRecord).where(DemandRecord.disaster_event_id == event.id)).all())
    villages = list(db.scalars(select(Village).where(Village.disaster_event_id == event.id)).all())
    warehouses = list(db.scalars(select(Warehouse).where(Warehouse.disaster_event_id == event.id)).all())
    edges = list(db.scalars(select(RoadEdge).where(RoadEdge.disaster_event_id == event.id)).all())
    kits_by_village: dict[UUID, int] = {}
    for incident in incidents:
        kits_by_village[incident.village_id] = kits_by_village.get(incident.village_id, 0) + incident.verified_kit_quantity
    urgency_by_village: dict[UUID, str] = {}
    for record in records:
        current = urgency_by_village.get(record.village_id)
        if current is None or URGENCY_RANK[record.urgency] > URGENCY_RANK[current]:
            urgency_by_village[record.village_id] = record.urgency
    snapshot_villages = []
    for village in villages:
        kits = kits_by_village.get(village.id, 0)
        if kits <= 0:
            continue
        snapshot_villages.append(
            {
                "village_id": str(village.id),
                "village_name": village.name,
                "road_node_id": str(village.road_node_id),
                "verified_kits": kits,
                "urgency": urgency_by_village.get(village.id, "unknown"),
            }
        )
    snapshot_villages.sort(key=lambda item: item["village_name"])
    snapshot_warehouses = [
        {
            "warehouse_id": str(warehouse.id),
            "warehouse_name": warehouse.name,
            "road_node_id": str(warehouse.road_node_id),
            "inventory_kits": warehouse.inventory_kits,
            "vehicle_count": warehouse.vehicle_count,
            "vehicle_capacity_kits": warehouse.vehicle_capacity_kits,
        }
        for warehouse in sorted(warehouses, key=lambda item: item.name)
    ]
    snapshot_edges = [
        {
            "edge_id": str(edge.id),
            "from_node_id": str(edge.from_node_id),
            "to_node_id": str(edge.to_node_id),
            "status": edge.status,
            "travel_time_min": edge.travel_time_min,
            "distance_km": edge.distance_km,
            "bidirectional": edge.bidirectional,
        }
        for edge in sorted(edges, key=lambda item: str(item.id))
    ]
    return {
        "version": 1,
        "data_origin": event.data_origin,
        "villages": snapshot_villages,
        "warehouses": snapshot_warehouses,
        "edges": snapshot_edges,
        "disruption_ids": [],
        "parameters": {
            "fairness_target_ratio": ratio,
            "urgency_weights": weights,
            "solver_time_limit_seconds": SOLVER_TIME_LIMIT_SECONDS,
        },
    }


def _signature(snapshot: dict) -> tuple:
    villages = tuple(
        (item["village_id"], item["road_node_id"], item["verified_kits"], item["urgency"])
        for item in sorted(snapshot["villages"], key=lambda row: row["village_id"])
    )
    warehouses = tuple(
        (
            item["warehouse_id"],
            item["road_node_id"],
            item["inventory_kits"],
            item["vehicle_count"],
            item["vehicle_capacity_kits"],
        )
        for item in sorted(snapshot["warehouses"], key=lambda row: row["warehouse_id"])
    )
    edges = tuple(
        (
            item["edge_id"],
            item["from_node_id"],
            item["to_node_id"],
            item["status"],
            item["travel_time_min"],
            round(float(item["distance_km"]), 6),
            bool(item["bidirectional"]),
        )
        for item in sorted(snapshot["edges"], key=lambda row: row["edge_id"])
    )
    return villages, warehouses, edges


def live_inputs_changed(db: Session, run: AllocationRun) -> bool:
    event = db.get(DisasterEvent, run.disaster_event_id)
    if event is None or not isinstance(run.input_snapshot, dict):
        return True
    ratio = float(run.parameters["fairness_target_ratio"])
    weights = dict(run.parameters["urgency_weights"])
    current = live_snapshot(db, event, ratio, weights)
    stored = deepcopy(run.input_snapshot)
    stored["parameters"] = current["parameters"]
    stored["disruption_ids"] = []
    current["disruption_ids"] = []
    return _signature(stored) != _signature(current)


def _problem_from_snapshot(snapshot: dict) -> SolveInput:
    weights = snapshot["parameters"]["urgency_weights"]
    k = fairness_k(float(snapshot["parameters"]["fairness_target_ratio"]))
    villages = tuple(
        VillageDemand(item["village_id"], item["village_name"], int(item["verified_kits"]), item["urgency"])
        for item in snapshot["villages"]
    )
    warehouses = tuple(
        WarehouseSupply(
            item["warehouse_id"],
            item["warehouse_name"],
            int(item["inventory_kits"]),
            int(item["vehicle_count"]),
            int(item["vehicle_capacity_kits"]),
        )
        for item in snapshot["warehouses"]
    )
    arcs = [
        RoadArc(
            edge["edge_id"],
            edge["from_node_id"],
            edge["to_node_id"],
            int(edge["travel_time_min"]),
            float(edge["distance_km"]),
            edge["status"],
            bool(edge["bidirectional"]),
        )
        for edge in snapshot["edges"]
    ]
    routes = routes_from_warehouses(
        arcs,
        {item["warehouse_id"]: item["road_node_id"] for item in snapshot["warehouses"]},
        {item["village_id"]: item["road_node_id"] for item in snapshot["villages"]},
    )
    service = []
    for (warehouse_id, village_id), route in routes.items():
        if not route.reachable or route.travel_time_min is None or route.distance_km is None:
            continue
        if route.travel_time_min < 1 or route.distance_km <= 0:
            continue
        service.append(
            ServiceArc(warehouse_id, village_id, route.travel_time_min, route.distance_km, route.edge_ids)
        )
    return SolveInput(
        villages=villages,
        warehouses=warehouses,
        arcs=tuple(service),
        fairness_k=k,
        weights=weights,
        time_limit_seconds=SOLVER_TIME_LIMIT_SECONDS,
    )


def _metrics(problem: SolveInput, result: SolveResult) -> dict:
    usable = result.status in {"optimal", "feasible"}
    shipments = result.shipments if usable else ()
    sent = {}
    trips = {}
    for shipment in shipments:
        sent[shipment.village_id] = sent.get(shipment.village_id, 0) + shipment.kits
        trips.setdefault(shipment.warehouse_id, {"kits": 0, "vehicles": 0})
        trips[shipment.warehouse_id]["kits"] += shipment.kits
        trips[shipment.warehouse_id]["vehicles"] += shipment.trips
    reachable = {arc.village_id for arc in problem.arcs}
    coverage = []
    shortfalls = []
    unreachable = []
    critical_demand = 0
    critical_allocated = 0
    ratios = []
    for village in sorted(problem.villages, key=lambda item: item.name):
        allocated = sent.get(village.village_id, 0) if usable else 0
        unmet = village.demand - allocated if usable else village.demand
        is_reachable = village.village_id in reachable
        target = fairness_target(problem.fairness_k, village.demand) if is_reachable else 0
        shortfall = result.shortfall.get(village.village_id, 0) if usable and is_reachable else 0
        ratio = coverage_ratio(allocated, village.demand) if is_reachable else None
        coverage.append(
            {
                "village_id": village.village_id,
                "village_name": village.name,
                "verified_demand_kits": village.demand,
                "allocated_kits": allocated,
                "unmet_kits": unmet,
                "coverage_ratio": ratio,
                "urgency": village.urgency,
                "reachable": is_reachable,
                "fairness_target_kits": target,
                "fairness_shortfall_kits": shortfall,
            }
        )
        if shortfall > 0:
            shortfalls.append(
                {
                    "village_id": village.village_id,
                    "village_name": village.name,
                    "target_kits": target,
                    "allocated_kits": allocated,
                    "shortfall_kits": shortfall,
                }
            )
        if not is_reachable:
            unreachable.append(
                {
                    "village_id": village.village_id,
                    "village_name": village.name,
                    "verified_demand_kits": village.demand,
                    "reason": "no_open_path",
                }
            )
        if village.urgency == "critical":
            critical_demand += village.demand
            critical_allocated += allocated
        if is_reachable and ratio is not None:
            ratios.append(ratio)
    demand = sum(village.demand for village in problem.villages)
    allocated_total = sum(item.kits for item in shipments)
    warehouse_rows = []
    for warehouse in sorted(problem.warehouses, key=lambda item: item.name):
        used = trips.get(warehouse.warehouse_id, {"kits": 0, "vehicles": 0})
        warehouse_rows.append(
            {
                "warehouse_id": warehouse.warehouse_id,
                "warehouse_name": warehouse.name,
                "kits_shipped": used["kits"],
                "inventory_kits": warehouse.inventory,
                "vehicles_used": used["vehicles"],
                "vehicles_available": warehouse.vehicles,
            }
        )
    trip_rows = [
        {
            "warehouse_id": item.warehouse_id,
            "village_id": item.village_id,
            "trips": item.trips,
            "kits": item.kits,
            "travel_time_min": item.travel_time_min,
            "distance_km": item.distance_km,
        }
        for item in sorted(shipments, key=lambda item: (item.warehouse_id, item.village_id))
    ]
    return {
        "total_verified_demand_kits": demand,
        "total_available_inventory_kits": sum(item.inventory for item in problem.warehouses),
        "total_allocated_kits": allocated_total,
        "unmet_demand_kits": demand - allocated_total,
        "total_demand_coverage_ratio": coverage_ratio(allocated_total, demand),
        "village_coverage": coverage,
        "critical_village_coverage_ratio": coverage_ratio(critical_allocated, critical_demand),
        "worst_served_village_coverage_ratio": min(ratios) if ratios else None,
        "fairness_shortfalls": shortfalls,
        "warehouse_allocations": warehouse_rows,
        "vehicle_trips": trip_rows,
        "estimated_travel_time_min": sum(item.travel_time_min * item.trips for item in shipments),
        "unreachable_villages": unreachable,
        "constraint_violations": [{"code": code, "message": message} for code, message in result.violations],
        "solver_runtime_ms": result.runtime_ms,
        "objective_value": result.objective_value if usable else None,
        "explanation": explain(problem, result),
        "shipments": shipments,
    }


def _persist(
    db: Session,
    event: DisasterEvent,
    snapshot: dict,
    metrics: dict,
    *,
    kind: str,
    trigger: str,
    mode: str,
    parent_run_id: UUID | None,
    actor: str,
    status: str,
    audit_type: str,
) -> AllocationRun:
    run_id = uuid4()
    now = datetime.now(timezone.utc)
    run = AllocationRun(
        id=run_id,
        disaster_event_id=event.id,
        parent_run_id=parent_run_id,
        kind=kind,
        trigger=trigger,
        mode=mode,
        solver_status=status,
        approval_status="proposed",
        approval_means_delivery=False,
        commodity="relief_kit",
        input_snapshot_version=int(snapshot["version"]),
        input_snapshot=snapshot,
        parameters=snapshot["parameters"],
        total_verified_demand_kits=metrics["total_verified_demand_kits"],
        total_available_inventory_kits=metrics["total_available_inventory_kits"],
        total_allocated_kits=metrics["total_allocated_kits"],
        unmet_demand_kits=metrics["unmet_demand_kits"],
        total_demand_coverage_ratio=metrics["total_demand_coverage_ratio"],
        village_coverage=metrics["village_coverage"],
        critical_village_coverage_ratio=metrics["critical_village_coverage_ratio"],
        worst_served_village_coverage_ratio=metrics["worst_served_village_coverage_ratio"],
        fairness_shortfalls=metrics["fairness_shortfalls"],
        warehouse_allocations=metrics["warehouse_allocations"],
        estimated_travel_time_min=metrics["estimated_travel_time_min"],
        unreachable_villages=metrics["unreachable_villages"],
        constraint_violations=metrics["constraint_violations"],
        solver_runtime_ms=metrics["solver_runtime_ms"],
        objective_value=metrics["objective_value"],
        explanation=metrics["explanation"],
        approved_at=None,
        rejected_at=None,
        actor_label=actor,
        created_at=now,
    )
    db.add(run)
    for trip in metrics["vehicle_trips"]:
        db.add(
            AllocationItem(
                id=uuid4(),
                allocation_run_id=run_id,
                warehouse_id=UUID(trip["warehouse_id"]),
                village_id=UUID(trip["village_id"]),
                kits=trip["kits"],
                trips=trip["trips"],
                travel_time_min=trip["travel_time_min"],
                distance_km=trip["distance_km"],
            )
        )
    _audit(
        db,
        event.id,
        audit_type,
        "allocation_run",
        run_id,
        f"Stored allocation run {run_id} with solver status {status}. Approval is not delivery.",
        actor,
        {"solver_status": status, "approval_means_delivery": False, "mode": mode},
        allocation_run_id=run_id,
    )
    db.commit()
    return run


def _solve_and_store(
    db: Session,
    event: DisasterEvent,
    snapshot: dict,
    *,
    kind: str,
    trigger: str,
    mode: str,
    parent_run_id: UUID | None,
    actor: str,
    audit_type: str,
) -> AllocationRun:
    try:
        problem = _problem_from_snapshot(snapshot)
        with solve_slot():
            result = solve(problem)
    except InputRejected as exc:
        raise ApiError(422, "validation_error", str(exc), exc.details) from exc
    metrics = _metrics(problem, result)
    return _persist(
        db,
        event,
        snapshot,
        metrics,
        kind=kind,
        trigger=trigger,
        mode=mode,
        parent_run_id=parent_run_id,
        actor=actor,
        status=result.status,
        audit_type=audit_type,
    )


def create_original(db: Session, disaster_event_id: UUID, ratio: float, weights: dict[str, int], actor: str) -> AllocationRunResponse:
    event = lock_active_event(db)
    if event.id != disaster_event_id:
        raise ApiError(409, "no_active_event", "The request does not target the active disaster event.")
    fairness_k(ratio)
    snapshot = live_snapshot(db, event, ratio, weights)
    db.rollback()
    run = _solve_and_store(
        db,
        event,
        snapshot,
        kind="original",
        trigger="manual",
        mode="operational",
        parent_run_id=None,
        actor=actor,
        audit_type="allocation_created",
    )
    return to_response(db, run)


def list_runs(db: Session, approval_status: str | None, kind: str | None, limit: int, offset: int) -> AllocationRunPage:
    event = active_event(db)
    if event is None:
        return AllocationRunPage(data=[], page=PageMeta(limit=limit, offset=offset, total=0))
    stmt = select(AllocationRun).where(AllocationRun.disaster_event_id == event.id)
    if approval_status:
        stmt = stmt.where(AllocationRun.approval_status == approval_status)
    if kind:
        stmt = stmt.where(AllocationRun.kind == kind)
    rows = list(db.scalars(stmt.order_by(AllocationRun.created_at.desc())).all())
    page = rows[offset : offset + limit]
    return AllocationRunPage(
        data=[to_response(db, row) for row in page],
        page=PageMeta(limit=limit, offset=offset, total=len(rows)),
    )


def get_run(db: Session, run_id: UUID) -> AllocationRunResponse:
    run = _run_in_active_event(db, run_id)
    return to_response(db, run)


def _run_in_active_event(db: Session, run_id: UUID) -> AllocationRun:
    event = active_event(db)
    run = db.get(AllocationRun, run_id)
    if event is None or run is None or run.disaster_event_id != event.id:
        raise ApiError(404, "not_found", "Allocation run was not found.")
    return run


def to_response(db: Session, run: AllocationRun) -> AllocationRunResponse:
    item_rows = db.scalars(select(AllocationItem).where(AllocationItem.allocation_run_id == run.id)).all()
    trips = [
        {
            "warehouse_id": str(item.warehouse_id),
            "village_id": str(item.village_id),
            "trips": item.trips,
            "kits": item.kits,
            "travel_time_min": item.travel_time_min,
            "distance_km": item.distance_km,
        }
        for item in sorted(item_rows, key=lambda item: (str(item.warehouse_id), str(item.village_id)))
    ]
    body = {
        "id": run.id,
        "disaster_event_id": run.disaster_event_id,
        "parent_run_id": run.parent_run_id,
        "kind": run.kind,
        "trigger": run.trigger,
        "mode": run.mode,
        "solver_status": run.solver_status,
        "approval_status": run.approval_status,
        "approval_means_delivery": False,
        "commodity": run.commodity,
        "input_snapshot_version": run.input_snapshot_version,
        "input_snapshot": run.input_snapshot,
        "parameters": run.parameters,
        "total_verified_demand_kits": run.total_verified_demand_kits,
        "total_available_inventory_kits": run.total_available_inventory_kits,
        "total_allocated_kits": run.total_allocated_kits,
        "unmet_demand_kits": run.unmet_demand_kits,
        "total_demand_coverage_ratio": run.total_demand_coverage_ratio,
        "village_coverage": run.village_coverage,
        "critical_village_coverage_ratio": run.critical_village_coverage_ratio,
        "worst_served_village_coverage_ratio": run.worst_served_village_coverage_ratio,
        "fairness_shortfalls": run.fairness_shortfalls,
        "warehouse_allocations": run.warehouse_allocations,
        "vehicle_trips": trips,
        "estimated_travel_time_min": run.estimated_travel_time_min,
        "unreachable_villages": run.unreachable_villages,
        "constraint_violations": run.constraint_violations,
        "solver_runtime_ms": run.solver_runtime_ms,
        "objective_value": run.objective_value,
        "objective_value_exact": None if run.objective_value is None else str(run.objective_value),
        "explanation": run.explanation,
        "live_inputs_changed": live_inputs_changed(db, run),
        "approved_at": run.approved_at,
        "rejected_at": run.rejected_at,
        "actor_label": run.actor_label,
        "created_at": run.created_at,
    }
    return AllocationRunResponse.model_validate(body)


def apply_overlays(snapshot: dict, disruptions: list[RoadDisruption]) -> dict:
    child = deepcopy(snapshot)
    original_stock = {item["warehouse_id"]: int(item["inventory_kits"]) for item in child["warehouses"]}
    edges = {item["edge_id"]: item for item in child["edges"]}
    warehouses = {item["warehouse_id"]: item for item in child["warehouses"]}
    for disruption in disruptions:
        if disruption.kind in {"road_closure", "road_reopen"}:
            edge_id = str(disruption.road_edge_id)
            if edge_id not in edges:
                raise ApiError(422, "validation_error", "A disruption road is not in the parent snapshot.")
            edges[edge_id]["status"] = "closed" if disruption.kind == "road_closure" else "open"
        elif disruption.kind == "inventory_reduction":
            warehouse_id = str(disruption.warehouse_id)
            if warehouse_id not in warehouses or disruption.resulting_inventory_kits is None:
                raise ApiError(422, "validation_error", "An inventory disruption does not match the parent snapshot.")
            if disruption.resulting_inventory_kits > original_stock[warehouse_id]:
                raise ApiError(
                    422,
                    "validation_error",
                    "An inventory simulation cannot raise the parent snapshot stock.",
                )
            warehouses[warehouse_id]["inventory_kits"] = disruption.resulting_inventory_kits
    child["disruption_ids"] = [str(item.id) for item in disruptions]
    return child


def revision_labels(disruptions: list[RoadDisruption], parent_mode: str = "operational") -> tuple[str, str]:
    operational_roads = all(
        item.mode == "operational" and item.status == "applied" and item.kind in {"road_closure", "road_reopen"}
        for item in disruptions
    )
    if any(item.kind in {"road_closure", "road_reopen"} for item in disruptions):
        trigger = "road_simulation" if not operational_roads else "operational_change"
    else:
        trigger = "inventory_simulation"
    hypothetical = parent_mode != "operational" or any(
        item.mode == "simulation" or item.status == "hypothetical" for item in disruptions
    )
    if operational_roads and not hypothetical:
        return "operational_change", "operational"
    return trigger, "simulation"


def create_revision(db: Session, run_id: UUID, disruption_ids: list[UUID], ratio: float | None, weights: dict[str, int] | None, actor: str) -> AllocationRunResponse:
    parent = _run_in_active_event(db, run_id)
    if not parent.input_snapshot:
        raise ApiError(409, "conflict", "The parent run has no input snapshot.")
    event = require_active(db)
    found = []
    for disruption_id in disruption_ids:
        disruption = db.get(RoadDisruption, disruption_id)
        if disruption is None or disruption.disaster_event_id != event.id:
            raise ApiError(404, "not_found", "Disruption was not found.")
        found.append(disruption)
    child = apply_overlays(parent.input_snapshot, found)
    if ratio is None:
        ratio = float(parent.parameters["fairness_target_ratio"])
    if weights is None:
        weights = dict(parent.parameters["urgency_weights"])
    fairness_k(ratio)
    child["parameters"] = {
        "fairness_target_ratio": ratio,
        "urgency_weights": weights,
        "solver_time_limit_seconds": SOLVER_TIME_LIMIT_SECONDS,
    }
    trigger, mode = revision_labels(found, parent.mode)
    db.rollback()
    run = _solve_and_store(
        db,
        event,
        child,
        kind="revision",
        trigger=trigger,
        mode=mode,
        parent_run_id=parent.id,
        actor=actor,
        audit_type="allocation_revised",
    )
    return to_response(db, run)


def decide_run(db: Session, run_id: UUID, decision: str, actor: str) -> AllocationRunResponse:
    run_id = UUID(str(run_id))
    event = lock_active_event(db)
    run = db.scalar(
        select(AllocationRun).where(AllocationRun.id == run_id, AllocationRun.disaster_event_id == event.id).with_for_update()
    )
    if run is None:
        raise ApiError(404, "not_found", "Allocation run was not found.")
    if run.approval_status != "proposed":
        raise ApiError(409, "conflict", "This run already has an approval decision.")
    now = datetime.now(timezone.utc)
    if decision == "approve":
        if run.mode != "operational":
            raise ApiError(409, "conflict", "A simulation cannot be approved as an operational plan.")
        if run.solver_status not in {"optimal", "feasible"}:
            raise ApiError(409, "conflict", "Only an optimal or feasible run can be approved.")
        if run.mode == "operational" and live_inputs_changed(db, run):
            raise ApiError(
                409,
                "conflict",
                "Live inputs changed after this operational run. Create a new run before approval.",
            )
        run.approval_status = "approved"
        run.approved_at = now
        event_type = "allocation_approved"
        summary = f"Official approved allocation run {run.id}. Approval does not record delivery."
    else:
        run.approval_status = "rejected"
        run.rejected_at = now
        event_type = "allocation_rejected"
        summary = f"Official rejected allocation run {run.id}. No stock was released."
    _audit(
        db,
        run.disaster_event_id,
        event_type,
        "allocation_run",
        run.id,
        summary,
        actor,
        {
            "solver_status": run.solver_status,
            "approval_means_delivery": False,
            "mode": run.mode,
            "actor_is_individual_operator": False,
            "prior_approved_operational_run_ids": [
                str(item)
                for item in db.scalars(
                    select(AllocationRun.id).where(
                        AllocationRun.disaster_event_id == run.disaster_event_id,
                        AllocationRun.approval_status == "approved",
                        AllocationRun.mode == "operational",
                        AllocationRun.id != run.id,
                    )
                ).all()
            ]
            if decision == "approve"
            else [],
        },
        allocation_run_id=run.id,
    )
    db.commit()
    return to_response(db, run)


def compare_runs(db: Session, baseline_id: UUID, revised_id: UUID):
    from app.schemas.allocation import AllocationComparison, ComparisonDeltas, ComparisonSide, VillageDelta

    baseline = _run_in_active_event(db, baseline_id)
    revised = _run_in_active_event(db, revised_id)
    base_demand = {(item["village_id"], item["verified_kits"]) for item in baseline.input_snapshot["villages"]}
    revised_demand = {(item["village_id"], item["verified_kits"]) for item in revised.input_snapshot["villages"]}
    base_rows = {item["village_id"]: item for item in baseline.village_coverage}
    revised_rows = {item["village_id"]: item for item in revised.village_coverage}
    deltas = []
    for village_id in sorted(set(base_rows) | set(revised_rows)):
        left = base_rows.get(village_id)
        right = revised_rows.get(village_id)
        left_kits = 0 if left is None else left["allocated_kits"]
        right_kits = 0 if right is None else right["allocated_kits"]
        left_reach = False if left is None else left["reachable"]
        right_reach = False if right is None else right["reachable"]
        if left_kits == right_kits and left_reach == right_reach:
            continue
        name = (right or left)["village_name"]
        deltas.append(
            VillageDelta(
                village_id=village_id,
                village_name=name,
                baseline_allocated_kits=left_kits,
                revised_allocated_kits=right_kits,
                baseline_reachable=left_reach,
                revised_reachable=right_reach,
            )
        )
    def side(run: AllocationRun) -> ComparisonSide:
        return ComparisonSide(
            solver_status=run.solver_status,
            approval_status=run.approval_status,
            total_allocated_kits=run.total_allocated_kits,
            unmet_demand_kits=run.unmet_demand_kits,
            critical_village_coverage_ratio=run.critical_village_coverage_ratio,
            worst_served_village_coverage_ratio=run.worst_served_village_coverage_ratio,
            estimated_travel_time_min=run.estimated_travel_time_min,
            fairness_shortfall_kits_total=sum(item["shortfall_kits"] for item in run.fairness_shortfalls),
        )

    return AllocationComparison(
        baseline_run_id=baseline.id,
        revised_run_id=revised.id,
        approval_means_delivery=False,
        same_demand_snapshot=base_demand == revised_demand,
        baseline=side(baseline),
        revised=side(revised),
        deltas=ComparisonDeltas(
            total_allocated_kits=revised.total_allocated_kits - baseline.total_allocated_kits,
            unmet_demand_kits=revised.unmet_demand_kits - baseline.unmet_demand_kits,
            estimated_travel_time_min=revised.estimated_travel_time_min - baseline.estimated_travel_time_min,
        ),
        village_deltas=deltas,
        route_deltas=_route_deltas(db, baseline, revised),
    )


def _route_deltas(db: Session, baseline: AllocationRun, revised: AllocationRun) -> list:
    from app.schemas.allocation import RouteDelta

    names = {item["village_id"]: item["village_name"] for item in baseline.village_coverage}
    names.update({item["village_id"]: item["village_name"] for item in revised.village_coverage})

    def trips(run: AllocationRun) -> dict[tuple[UUID, UUID], tuple[int, int]]:
        return {
            (item.village_id, item.warehouse_id): (item.travel_time_min, item.kits)
            for item in run.items
        }

    left = trips(baseline)
    right = trips(revised)
    deltas = []
    for key in sorted(set(left) | set(right)):
        left_time, left_kits = left.get(key, (None, 0))
        right_time, right_kits = right.get(key, (None, 0))
        if left_time == right_time and left_kits == right_kits:
            continue
        village_id, warehouse_id = key
        deltas.append(
            RouteDelta(
                village_id=village_id,
                village_name=names.get(str(village_id), str(village_id)),
                warehouse_id=warehouse_id,
                baseline_travel_time_min=left_time,
                revised_travel_time_min=right_time,
                baseline_kits=left_kits,
                revised_kits=right_kits,
            )
        )
    return deltas
