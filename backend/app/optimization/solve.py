"""CP-SAT relief-kit allocation. One direct trip per vehicle. Not multi-stop routing."""

import time

from ortools.sat.python import cp_model

from app.optimization.scaling import coefficients, fairness_target, scaled_objective
from app.optimization.types import (
    MAX_DEMAND,
    MAX_TRAVEL_MIN,
    MAX_VILLAGES,
    MAX_WAREHOUSES,
    URGENCIES,
    InputRejected,
    Shipment,
    SolveInput,
    SolveResult,
)
from app.optimization.validate import validate_solution


def _objective_matches(reported: float, exact: int) -> bool:
    """Compare the solver float with the integer objective rebuilt from decisions.

    Every integer above 2^53 is not representable in binary64. A one-ulp gap is
    still the same mathematical objective. A larger gap is a mismatch.
    """
    if reported is None or exact < 0:
        return False
    if exact <= 2**53:
        return int(round(reported)) == exact
    ulp = 2 ** max(0, exact.bit_length() - 53)
    return abs(reported - exact) <= ulp


def validate_input(problem: SolveInput) -> None:
    details: list[dict] = []
    if len(problem.villages) > MAX_VILLAGES:
        details.append({"field": "villages", "issue": "More than 30 villages with verified demand."})
    if len(problem.warehouses) > MAX_WAREHOUSES:
        details.append({"field": "warehouses", "issue": "More than 6 warehouses."})
    if problem.fairness_k < 0 or problem.fairness_k > 20:
        details.append({"field": "fairness_target_ratio", "issue": "Fairness target must be k/20 for k from 0 to 20."})
    weights = problem.weights
    for name in URGENCIES:
        value = weights.get(name)
        if not isinstance(value, int) or value < 1 or value > 20:
            details.append({"field": f"urgency_weights.{name}", "issue": "Weight must be an integer from 1 to 20."})
    if not details and not (
        weights["critical"] >= weights["high"] >= weights["medium"] >= weights["low"] >= 1
        and weights["unknown"] <= weights["low"]
    ):
        details.append(
            {
                "field": "urgency_weights",
                "issue": "Order must be critical >= high >= medium >= low >= 1 and unknown <= low.",
            }
        )
    village_ids: set[str] = set()
    for village in problem.villages:
        if village.village_id in village_ids:
            details.append({"field": "villages", "issue": "Duplicate village in the snapshot."})
        village_ids.add(village.village_id)
        if village.demand <= 0 or village.demand > MAX_DEMAND:
            details.append({"field": "verified_kits", "issue": "Verified demand must be from 1 to 10000."})
        if village.urgency not in URGENCIES:
            details.append({"field": "urgency", "issue": "Urgency is not a known value."})
    warehouse_ids: set[str] = set()
    for warehouse in problem.warehouses:
        if warehouse.warehouse_id in warehouse_ids:
            details.append({"field": "warehouses", "issue": "Duplicate warehouse in the snapshot."})
        warehouse_ids.add(warehouse.warehouse_id)
        if warehouse.inventory < 0 or warehouse.vehicles < 0 or warehouse.capacity < 0:
            details.append({"field": "warehouses", "issue": "Inventory, vehicles, and capacity must be non-negative."})
    for arc in problem.arcs:
        if arc.warehouse_id not in warehouse_ids or arc.village_id not in village_ids:
            details.append({"field": "arcs", "issue": "A route names a warehouse or village outside the snapshot."})
        if arc.travel_time_min < 1 or arc.travel_time_min > MAX_TRAVEL_MIN:
            details.append({"field": "travel_time_min", "issue": "Travel time must be from 1 to 10000 minutes."})
        if arc.distance_km <= 0:
            details.append({"field": "distance_km", "issue": "Distance must be greater than 0."})
    if details:
        raise InputRejected("The allocation snapshot is not valid.", details)


def classify_status(status: int, has_incumbent: bool, hit_limit: bool) -> str:
    if status == cp_model.OPTIMAL:
        return "optimal"
    if status == cp_model.FEASIBLE:
        return "feasible"
    if status == cp_model.INFEASIBLE:
        return "infeasible"
    if status == cp_model.MODEL_INVALID:
        return "error"
    if has_incumbent:
        return "feasible"
    if hit_limit or status == cp_model.UNKNOWN:
        return "timeout"
    return "error"


def _empty(status: str, runtime_ms: int, violations: tuple[tuple[str, str], ...] = (), coefficients_used=None) -> SolveResult:
    return SolveResult(
        status=status,
        shipments=(),
        unmet={},
        shortfall={},
        objective_value=None,
        runtime_ms=runtime_ms,
        violations=violations,
        coefficients=coefficients_used,
        proven_optimal=False,
    )


def solve(problem: SolveInput) -> SolveResult:
    validate_input(problem)
    if not problem.villages:
        return SolveResult(
            status="optimal",
            shipments=(),
            unmet={},
            shortfall={},
            objective_value=0,
            runtime_ms=0,
            coefficients=coefficients(problem),
            proven_optimal=True,
        )
    coeffs = coefficients(problem)
    if coeffs is None:
        return _empty(
            "error",
            0,
            (("coefficient_guard", "Objective coefficients would exceed 10^12. No quantities were produced."),),
        )

    model = cp_model.CpModel()
    villages = list(problem.villages)
    warehouses = {item.warehouse_id: item for item in problem.warehouses}
    arcs = {(arc.warehouse_id, arc.village_id): arc for arc in problem.arcs}
    x_vars = {}
    y_vars = {}
    for arc in problem.arcs:
        warehouse = warehouses[arc.warehouse_id]
        village = next(item for item in villages if item.village_id == arc.village_id)
        upper_kits = min(village.demand, warehouse.inventory, warehouse.capacity * warehouse.vehicles)
        x_vars[(arc.warehouse_id, arc.village_id)] = model.new_int_var(0, upper_kits, f"x_{arc.warehouse_id}_{arc.village_id}")
        y_vars[(arc.warehouse_id, arc.village_id)] = model.new_int_var(0, warehouse.vehicles, f"y_{arc.warehouse_id}_{arc.village_id}")
        model.add(y_vars[(arc.warehouse_id, arc.village_id)] <= x_vars[(arc.warehouse_id, arc.village_id)])
        model.add(x_vars[(arc.warehouse_id, arc.village_id)] <= warehouse.capacity * y_vars[(arc.warehouse_id, arc.village_id)])

    for warehouse in problem.warehouses:
        outgoing = [x_vars[key] for key in x_vars if key[0] == warehouse.warehouse_id]
        trips = [y_vars[key] for key in y_vars if key[0] == warehouse.warehouse_id]
        if outgoing:
            model.add(sum(outgoing) <= warehouse.inventory)
        if trips:
            model.add(sum(trips) <= warehouse.vehicles)

    unmet = {}
    shortfall_vars = {}
    for village in villages:
        incoming = [x_vars[key] for key in x_vars if key[1] == village.village_id]
        unmet[village.village_id] = model.new_int_var(0, village.demand, f"z_{village.village_id}")
        if incoming:
            model.add(sum(incoming) + unmet[village.village_id] == village.demand)
        else:
            model.add(unmet[village.village_id] == village.demand)
        if any(key[1] == village.village_id for key in x_vars):
            target = fairness_target(problem.fairness_k, village.demand)
            shortfall_vars[village.village_id] = model.new_int_var(0, target, f"f_{village.village_id}")
            model.add(sum(incoming) + shortfall_vars[village.village_id] >= target)

    critical_unmet = [unmet[village.village_id] for village in villages if village.urgency == "critical"]
    weighted_terms = [
        problem.weights[village.urgency] * unmet[village.village_id]
        for village in villages
        if village.urgency != "critical"
    ]
    travel_terms = [
        arcs[key].travel_time_min * y_vars[key]
        for key in y_vars
    ]
    objective_terms = []
    if critical_unmet:
        objective_terms.append(coeffs.p1 * sum(critical_unmet))
    if weighted_terms:
        objective_terms.append(coeffs.p2 * sum(weighted_terms))
    if shortfall_vars:
        objective_terms.append(coeffs.p3 * sum(shortfall_vars.values()))
    if travel_terms:
        objective_terms.append(sum(travel_terms))
    if objective_terms:
        model.minimize(sum(objective_terms))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = problem.time_limit_seconds
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 1
    started = time.perf_counter()
    status_code = solver.solve(model)
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    if elapsed_ms == 0:
        elapsed_ms = 1
    has_incumbent = status_code in (cp_model.OPTIMAL, cp_model.FEASIBLE)
    hit_limit = elapsed_ms >= int(problem.time_limit_seconds * 1000)
    status = classify_status(status_code, has_incumbent, hit_limit)
    if status not in {"optimal", "feasible"}:
        return _empty(status, elapsed_ms, coefficients_used=coeffs)

    shipments: list[Shipment] = []
    unmet_values: dict[str, int] = {}
    shortfall_values: dict[str, int] = {}
    for village in villages:
        unmet_values[village.village_id] = int(solver.value(unmet[village.village_id]))
        if village.village_id in shortfall_vars:
            shortfall_values[village.village_id] = int(solver.value(shortfall_vars[village.village_id]))
    for key, variable in y_vars.items():
        trips = int(solver.value(variable))
        kits = int(solver.value(x_vars[key]))
        if trips <= 0 and kits <= 0:
            continue
        arc = arcs[key]
        shipments.append(
            Shipment(
                warehouse_id=key[0],
                village_id=key[1],
                kits=kits,
                trips=trips,
                travel_time_min=arc.travel_time_min,
                distance_km=arc.distance_km,
                edge_ids=arc.edge_ids,
            )
        )
    travel = sum(item.travel_time_min * item.trips for item in shipments)
    objective = scaled_objective(problem, coeffs, unmet_values, shortfall_values, travel)
    result = SolveResult(
        status=status,
        shipments=tuple(shipments),
        unmet=unmet_values,
        shortfall=shortfall_values,
        objective_value=objective,
        runtime_ms=elapsed_ms,
        coefficients=coeffs,
        proven_optimal=status == "optimal",
    )
    violations = tuple(validate_solution(problem, result))
    if violations:
        return _empty("error", elapsed_ms, violations, coeffs)
    if not _objective_matches(solver.objective_value, objective):
        return _empty(
            "error",
            elapsed_ms,
            (("objective_mismatch", "The extracted allocation does not reproduce the solver objective."),),
            coeffs,
        )
    return result
