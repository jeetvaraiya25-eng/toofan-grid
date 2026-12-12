"""Constraint-respecting baselines. They are not weakened to favour CP-SAT."""

import time

from app.optimization.scaling import fairness_target
from app.optimization.types import ServiceArc, Shipment, SolveInput, SolveResult
from app.optimization.validate import validate_solution


def _result(problem: SolveInput, shipments: list[Shipment], runtime_ms: int) -> SolveResult:
    shipped = {village.village_id: 0 for village in problem.villages}
    for shipment in shipments:
        shipped[shipment.village_id] += shipment.kits
    reachable = {arc.village_id for arc in problem.arcs}
    unmet = {village.village_id: village.demand - shipped[village.village_id] for village in problem.villages}
    shortfall = {}
    for village in problem.villages:
        if village.village_id not in reachable:
            continue
        target = fairness_target(problem.fairness_k, village.demand)
        shortfall[village.village_id] = max(0, target - shipped[village.village_id])
    status = "feasible"
    result = SolveResult(
        status=status,
        shipments=tuple(shipments),
        unmet=unmet,
        shortfall=shortfall,
        objective_value=None,
        runtime_ms=max(runtime_ms, 1),
        proven_optimal=False,
    )
    violations = tuple(validate_solution(problem, result))
    if violations:
        return SolveResult(
            status="error",
            shipments=tuple(shipments),
            unmet=unmet,
            shortfall=shortfall,
            objective_value=None,
            runtime_ms=max(runtime_ms, 1),
            violations=violations,
            proven_optimal=False,
        )
    return result


def _send(
    problem: SolveInput,
    village_id: str,
    limit: int,
    stock: dict[str, int],
    vehicles: dict[str, int],
    arcs: dict[tuple[str, str], ServiceArc],
    shipments: list[Shipment],
) -> int:
    remaining = limit
    for warehouse in sorted(problem.warehouses, key=lambda item: item.warehouse_id):
        while remaining > 0 and stock[warehouse.warehouse_id] > 0 and vehicles[warehouse.warehouse_id] > 0:
            arc = arcs.get((warehouse.warehouse_id, village_id))
            if arc is None or warehouse.capacity <= 0:
                break
            kits = min(remaining, stock[warehouse.warehouse_id], warehouse.capacity)
            if kits <= 0:
                break
            shipments.append(
                Shipment(
                    warehouse.warehouse_id,
                    village_id,
                    kits,
                    1,
                    arc.travel_time_min,
                    arc.distance_km,
                    arc.edge_ids,
                )
            )
            stock[warehouse.warehouse_id] -= kits
            vehicles[warehouse.warehouse_id] -= 1
            remaining -= kits
    return limit - remaining


def allocate(problem: SolveInput, village_order: list[str], caps: dict[str, int], leftover: bool) -> SolveResult:
    started = time.perf_counter()
    stock = {warehouse.warehouse_id: warehouse.inventory for warehouse in problem.warehouses}
    vehicles = {warehouse.warehouse_id: warehouse.vehicles for warehouse in problem.warehouses}
    arcs = {(arc.warehouse_id, arc.village_id): arc for arc in problem.arcs}
    shipments: list[Shipment] = []
    sent = {village_id: 0 for village_id in caps}
    for village_id in village_order:
        room = caps.get(village_id, 0) - sent[village_id]
        if room > 0:
            sent[village_id] += _send(problem, village_id, room, stock, vehicles, arcs, shipments)
    if leftover:
        demand = {village.village_id: village.demand for village in problem.villages}
        progress = True
        while progress:
            progress = False
            for village_id in sorted(demand):
                if sent[village_id] >= demand[village_id]:
                    continue
                moved = _send(problem, village_id, 1, stock, vehicles, arcs, shipments)
                if moved:
                    sent[village_id] += moved
                    progress = True
    runtime_ms = int((time.perf_counter() - started) * 1000)
    return _result(problem, shipments, runtime_ms)


def first_come(problem: SolveInput, village_order: list[str]) -> SolveResult:
    caps = {village.village_id: village.demand for village in problem.villages}
    return allocate(problem, village_order, caps, leftover=False)


def _proportional_caps(problem: SolveInput) -> dict[str, int]:
    """Hamilton apportionment. Each cap is a kit target, then one vehicle carries up to its capacity."""
    reachable = {arc.village_id for arc in problem.arcs}
    villages = [village for village in problem.villages if village.village_id in reachable and village.demand > 0]
    demand_total = sum(village.demand for village in villages)
    supply = min(
        sum(warehouse.inventory for warehouse in problem.warehouses),
        sum(warehouse.vehicles * warehouse.capacity for warehouse in problem.warehouses),
        demand_total,
    )
    caps = {village.village_id: 0 for village in problem.villages}
    if demand_total == 0 or supply <= 0:
        return caps
    floors = []
    for village in villages:
        quota = village.demand * supply / demand_total
        base = min(village.demand, int(quota))
        caps[village.village_id] = base
        floors.append((quota - base, village.demand, village.village_id))
    remaining = supply - sum(caps.values())
    for _fraction, _demand, village_id in sorted(floors, reverse=True):
        if remaining <= 0:
            break
        village = next(item for item in villages if item.village_id == village_id)
        if caps[village_id] >= village.demand:
            continue
        caps[village_id] += 1
        remaining -= 1
    return caps


def proportional(problem: SolveInput, village_order: list[str]) -> SolveResult:
    caps = _proportional_caps(problem)
    # Larger quotas go first so an early small village does not consume the only trip.
    ordered = sorted(village_order, key=lambda village_id: (caps.get(village_id, 0), village_id), reverse=True)
    return allocate(problem, ordered, caps, leftover=False)


def urgency_greedy(problem: SolveInput, village_order: list[str]) -> SolveResult:
    """Serve critical demand before lower urgencies. Ties follow the supplied village order."""
    rank = {"critical": 0, "high": 1, "medium": 2, "low": 3, "unknown": 4}
    position = {village_id: index for index, village_id in enumerate(village_order)}
    ordered = sorted(
        problem.villages,
        key=lambda village: (rank.get(village.urgency, 4), position.get(village.village_id, 10**6), village.village_id),
    )
    caps = {village.village_id: village.demand for village in problem.villages}
    return allocate(problem, [village.village_id for village in ordered], caps, leftover=False)
