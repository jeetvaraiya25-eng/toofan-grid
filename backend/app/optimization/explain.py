"""Deterministic explanations. Every number is copied from the solve result."""

from app.optimization.scaling import fairness_target
from app.optimization.types import SolveInput, SolveResult


def explain(problem: SolveInput, result: SolveResult) -> str:
    demand = sum(village.demand for village in problem.villages)
    inventory = sum(warehouse.inventory for warehouse in problem.warehouses)
    if result.status not in {"optimal", "feasible"}:
        return (
            "This is a recommendation, not a delivery. Approval does not dispatch a vehicle or consume stock. "
            f"Solver status: {result.status}. No usable allocation was returned. "
            f"Verified demand is {demand} kits. Snapshot inventory is {inventory} kits."
        )
    allocated = sum(shipment.kits for shipment in result.shipments)
    unmet = sum(result.unmet.values()) if result.unmet else (demand if result.status != "optimal" or problem.villages else 0)
    if result.status == "optimal" and not problem.villages:
        unmet = 0
    critical_demand = sum(village.demand for village in problem.villages if village.urgency == "critical")
    critical_allocated = 0
    for village in problem.villages:
        if village.urgency != "critical":
            continue
        sent = sum(shipment.kits for shipment in result.shipments if shipment.village_id == village.village_id)
        critical_allocated += sent
    fairness_kits = sum(result.shortfall.values())
    reachable = {arc.village_id for arc in problem.arcs}
    unreachable = [village for village in problem.villages if village.village_id not in reachable]
    travel = sum(shipment.travel_time_min * shipment.trips for shipment in result.shipments)
    lines = [
        "This is a recommendation, not a delivery. Approval does not dispatch a vehicle or consume stock.",
        f"Solver status: {result.status}.",
    ]
    if result.status == "feasible":
        lines.append("A feasible allocation was found and is not proven optimal.")
    if result.status == "optimal" and not problem.villages:
        lines.append("There is no verified relief-kit demand. Silent villages are not listed as unmet demand.")
    lines.append(
        f"Verified demand is {demand} kits, including unreachable villages. "
        f"Snapshot inventory is {inventory} kits. Allocated {allocated} kits. Unmet demand is {unmet} kits."
    )
    if critical_demand:
        lines.append(f"Critical villages were allocated {critical_allocated} of {critical_demand} kits.")
    else:
        lines.append("No verified critical demand is in this snapshot.")
    lines.append(
        f"Fairness shortfall on reachable villages is {fairness_kits} kits. "
        "Fairness is a soft target and is not guaranteed when stock or vehicles are short. "
        "Unreachable villages are excluded from the fairness shortfall."
    )
    if unreachable:
        described = ", ".join(
            f"{village.name} ({village.demand} kits unmet, no open path)" for village in unreachable
        )
        lines.append(f"Unreachable verified demand, reported separately: {described}.")
    else:
        lines.append("No verified-demand village is unreachable on this snapshot.")
    tight = _tight_constraints(problem, result)
    if tight:
        lines.append("Limits that are fully used in this solution: " + "; ".join(tight) + ".")
    lines.append(f"Estimated direct-trip travel time is {travel} minutes. This is not a multi-stop route.")
    for shipment in result.shipments:
        edges = ", ".join(shipment.edge_ids) if shipment.edge_ids else "direct snapshot arc"
        lines.append(
            f"Trip {shipment.warehouse_id} to {shipment.village_id}: {shipment.kits} kits, "
            f"{shipment.trips} trip(s), {shipment.travel_time_min} minutes, edges {edges}."
        )
    if result.objective_value is None:
        lines.append("No objective value is available because no usable incumbent was returned.")
    else:
        lines.append(f"Objective value: {result.objective_value}.")
    if result.violations:
        lines.append("The solution was rejected by the independent constraint check.")
    return " ".join(lines)


def _tight_constraints(problem: SolveInput, result: SolveResult) -> list[str]:
    notes = []
    for warehouse in problem.warehouses:
        shipped = sum(item.kits for item in result.shipments if item.warehouse_id == warehouse.warehouse_id)
        used = sum(item.trips for item in result.shipments if item.warehouse_id == warehouse.warehouse_id)
        if warehouse.inventory > 0 and shipped == warehouse.inventory:
            notes.append(f"{warehouse.name} shipped all {warehouse.inventory} snapshot kits")
        if warehouse.vehicles > 0 and used == warehouse.vehicles:
            notes.append(f"{warehouse.name} used all {warehouse.vehicles} vehicles")
        for shipment in result.shipments:
            if shipment.warehouse_id == warehouse.warehouse_id and shipment.kits == warehouse.capacity * shipment.trips and warehouse.capacity > 0:
                notes.append(
                    f"the trip from {warehouse.name} to village {shipment.village_id} is at vehicle capacity"
                )
    reachable = {arc.village_id for arc in problem.arcs}
    for village in problem.villages:
        if village.village_id not in reachable:
            continue
        target = fairness_target(problem.fairness_k, village.demand)
        sent = sum(item.kits for item in result.shipments if item.village_id == village.village_id)
        if target > sent:
            notes.append(f"{village.name} is short of its fairness target by {target - sent} kits")
    return notes
