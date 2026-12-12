"""Check a returned allocation against the snapshot. Solver status alone is not enough."""

from app.optimization.scaling import fairness_target
from app.optimization.types import SolveInput, SolveResult


def _violation(code: str, message: str) -> tuple[str, str]:
    return (code, message)


def validate_solution(problem: SolveInput, result: SolveResult) -> list[tuple[str, str]]:
    if result.status not in {"optimal", "feasible"}:
        return []
    villages = {village.village_id: village for village in problem.villages}
    warehouses = {warehouse.warehouse_id: warehouse for warehouse in problem.warehouses}
    arcs = {(arc.warehouse_id, arc.village_id): arc for arc in problem.arcs}
    reachable = {arc.village_id for arc in problem.arcs}
    shipped = {village_id: 0 for village_id in villages}
    from_warehouse: dict[str, int] = {warehouse_id: 0 for warehouse_id in warehouses}
    trips_from: dict[str, int] = {warehouse_id: 0 for warehouse_id in warehouses}
    problems: list[tuple[str, str]] = []

    for shipment in result.shipments:
        key = (shipment.warehouse_id, shipment.village_id)
        if shipment.kits < 0 or shipment.trips < 0:
            problems.append(_violation("non_negative", "A shipment has a negative quantity."))
            continue
        if shipment.warehouse_id not in warehouses or shipment.village_id not in villages:
            problems.append(_violation("unknown_pair", "A shipment names a warehouse or village outside the snapshot."))
            continue
        if key not in arcs:
            problems.append(_violation("unreachable_route", "Kits were assigned on a pair with no open path."))
            continue
        warehouse = warehouses[shipment.warehouse_id]
        if shipment.trips == 0 or shipment.kits == 0:
            problems.append(_violation("empty_trip", "A stored trip must carry at least one kit."))
        if shipment.trips > shipment.kits:
            problems.append(_violation("trip_without_kit", "Trips exceed kits on a pair."))
        if warehouse.capacity * shipment.trips < shipment.kits:
            problems.append(_violation("vehicle_capacity", "A trip carries more kits than vehicle capacity allows."))
        arc = arcs[key]
        if shipment.travel_time_min != arc.travel_time_min:
            problems.append(_violation("travel_time", "Trip travel time does not match the snapshot path."))
        if abs(float(shipment.distance_km) - float(arc.distance_km)) > 0.001:
            problems.append(_violation("route_distance", "Trip distance does not match the snapshot path."))
        if shipment.edge_ids and tuple(shipment.edge_ids) != tuple(arc.edge_ids):
            problems.append(_violation("route_edges", "Trip edges do not match the snapshot path."))
        shipped[shipment.village_id] += shipment.kits
        from_warehouse[shipment.warehouse_id] += shipment.kits
        trips_from[shipment.warehouse_id] += shipment.trips

    for warehouse_id, warehouse in warehouses.items():
        if from_warehouse[warehouse_id] > warehouse.inventory:
            problems.append(_violation("inventory", f"Warehouse {warehouse.name} ships more kits than its snapshot stock."))
        if trips_from[warehouse_id] > warehouse.vehicles:
            problems.append(_violation("vehicle_count", f"Warehouse {warehouse.name} uses more vehicles than it has."))

    for village_id, village in villages.items():
        unmet = result.unmet.get(village_id)
        if unmet is None or unmet < 0:
            problems.append(_violation("demand_balance", f"Village {village.name} has no non-negative unmet quantity."))
            continue
        if shipped[village_id] + unmet != village.demand:
            problems.append(_violation("demand_balance", f"Village {village.name} does not balance allocated kits plus unmet demand."))
        if village_id not in reachable and shipped[village_id] != 0:
            problems.append(_violation("unreachable_route", f"Unreachable village {village.name} received kits."))
        target = fairness_target(problem.fairness_k, village.demand) if village_id in reachable else 0
        expected_shortfall = max(0, target - shipped[village_id]) if village_id in reachable else 0
        actual_shortfall = result.shortfall.get(village_id, 0)
        if actual_shortfall != expected_shortfall:
            problems.append(_violation("fairness_shortfall", f"Fairness shortfall for {village.name} does not match the allocation."))
        if village_id not in reachable and village_id in result.shortfall:
            problems.append(_violation("fairness_scope", f"Unreachable village {village.name} was given a fairness shortfall."))
    return problems
