"""CP-SAT allocation. The textbook objective is recomputed, not copied in as a fake result."""

import pytest

from app.optimization.scaling import coefficients, priority_holds, scaled_objective
from app.optimization.solve import classify_status, solve, validate_input
from app.optimization.types import InputRejected, ServiceArc, SolveInput, SolveResult, VillageDemand, WarehouseSupply
from app.optimization.validate import validate_solution
from app.scenarios.shortage import shortage_problem
from ortools.sat.python import cp_model


def _problem(villages, warehouses, arcs, fairness_k=10, weights=None) -> SolveInput:
    return SolveInput(
        villages=tuple(villages),
        warehouses=tuple(warehouses),
        arcs=tuple(arcs),
        fairness_k=fairness_k,
        weights=weights
        or {"low": 1, "medium": 2, "high": 4, "critical": 8, "unknown": 1},
    )


def textbook() -> SolveInput:
    return _problem(
        [
            VillageDemand("v1", "Ratna", 8, "critical"),
            VillageDemand("v2", "Kharod", 6, "medium"),
            VillageDemand("v3", "Belpada", 4, "low"),
        ],
        [
            WarehouseSupply("w1", "Depot W1", 10, 1, 8),
            WarehouseSupply("w2", "Depot W2", 6, 1, 6),
        ],
        [
            ServiceArc("w1", "v1", 20, 12),
            ServiceArc("w2", "v1", 50, 30),
            ServiceArc("w1", "v2", 30, 18),
            ServiceArc("w2", "v2", 15, 9),
        ],
    )


def test_textbook_arithmetic_matches_the_documented_objective():
    problem = textbook()
    coeffs = coefficients(problem)
    assert coeffs is not None
    assert (coeffs.w_max, coeffs.f_max, coeffs.t_max) == (16, 7, 100)
    assert (coeffs.p3, coeffs.p2, coeffs.p1) == (101, 808, 13736)
    unmet = {"v1": 0, "v2": 0, "v3": 4}
    shortfall = {"v1": 0, "v2": 0}
    objective = scaled_objective(problem, coeffs, unmet, shortfall, 35)
    assert objective == 808 * 4 + 35
    assert objective == 3267
    assert priority_holds(coeffs)


def test_textbook_solver_finds_the_hand_solution():
    problem = textbook()
    result = solve(problem)
    assert result.status == "optimal"
    assert result.proven_optimal is True
    assert result.objective_value == 3267
    assert result.runtime_ms >= 1
    sent = {(item.warehouse_id, item.village_id): (item.kits, item.trips) for item in result.shipments}
    assert sent == {("w1", "v1"): (8, 1), ("w2", "v2"): (6, 1)}
    assert result.unmet == {"v1": 0, "v2": 0, "v3": 4}
    assert result.shortfall == {"v1": 0, "v2": 0}
    assert "v3" not in result.shortfall
    assert validate_solution(problem, result) == []


def test_priority_serves_critical_before_a_closer_village():
    problem = _problem(
        [VillageDemand("crit", "Critical", 3, "critical"), VillageDemand("near", "Near", 3, "low")],
        [WarehouseSupply("w", "Depot", 4, 1, 3)],
        [ServiceArc("w", "crit", 10, 5), ServiceArc("w", "near", 1, 1)],
        fairness_k=0,
    )
    result = solve(problem)
    assert result.status == "optimal"
    assert {(item.village_id, item.kits) for item in result.shipments} == {("crit", 3)}
    assert result.unmet["crit"] == 0
    assert result.unmet["near"] == 3
    assert result.objective_value == _brute_force_objective(problem)


def test_insufficient_inventory_and_vehicles_and_capacity():
    short_stock = solve(
        _problem(
            [VillageDemand("v", "Village", 5, "critical")],
            [WarehouseSupply("w", "Depot", 2, 1, 10)],
            [ServiceArc("w", "v", 10, 4)],
            fairness_k=0,
        )
    )
    assert short_stock.status == "optimal"
    assert sum(item.kits for item in short_stock.shipments) == 2
    assert short_stock.unmet["v"] == 3

    short_fleet = solve(
        _problem(
            [VillageDemand("v", "Village", 10, "high")],
            [WarehouseSupply("w", "Depot", 100, 1, 4)],
            [ServiceArc("w", "v", 10, 4)],
            fairness_k=0,
        )
    )
    assert sum(item.kits for item in short_fleet.shipments) == 4
    assert short_fleet.unmet["v"] == 6

    zero_fleet = solve(
        _problem(
            [VillageDemand("v", "Village", 4, "critical")],
            [WarehouseSupply("w", "Depot", 10, 0, 5)],
            [ServiceArc("w", "v", 10, 4)],
        )
    )
    assert zero_fleet.shipments == ()
    assert zero_fleet.unmet["v"] == 4


def test_fairness_shortfall_is_soft_and_unreachable_is_separate():
    problem = _problem(
        [
            VillageDemand("crit", "Critical", 10, "critical"),
            VillageDemand("low", "Low", 10, "low"),
            VillageDemand("cut", "Cutoff", 4, "medium"),
        ],
        [WarehouseSupply("w", "Depot", 10, 1, 10)],
        [ServiceArc("w", "crit", 10, 4), ServiceArc("w", "low", 12, 5)],
        fairness_k=20,
    )
    result = solve(problem)
    assert result.unmet["crit"] == 0
    assert result.unmet["low"] == 10
    assert result.unmet["cut"] == 4
    assert result.shortfall["low"] == 10
    assert "cut" not in result.shortfall
    assert validate_solution(problem, result) == []


def test_empty_demand_zero_inventory_and_invalid_input():
    empty = solve(_problem([], [WarehouseSupply("w", "Depot", 5, 1, 5)], []))
    assert empty.status == "optimal"
    assert empty.objective_value == 0
    assert empty.runtime_ms == 0
    assert empty.shipments == ()

    zero = solve(
        _problem(
            [VillageDemand("v", "Village", 3, "low")],
            [WarehouseSupply("w", "Depot", 0, 1, 5)],
            [ServiceArc("w", "v", 8, 3)],
            fairness_k=0,
        )
    )
    assert zero.status == "optimal"
    assert zero.shipments == ()
    assert zero.unmet["v"] == 3

    with pytest.raises(InputRejected):
        solve(
            _problem(
                [VillageDemand("v", "Village", -1, "low")],
                [WarehouseSupply("w", "Depot", 1, 1, 1)],
                [],
            )
        )
    with pytest.raises(InputRejected):
        validate_input(
            _problem(
                [VillageDemand("v", "Village", 1, "low")],
                [WarehouseSupply("w", "Depot", 1, 1, 1)],
                [],
                weights={"low": 5, "medium": 1, "high": 4, "critical": 8, "unknown": 1},
            )
        )


def test_multiple_warehouses_and_integer_shipments():
    result = solve(shortage_problem())
    assert result.status == "optimal"
    assert all(isinstance(item.kits, int) and isinstance(item.trips, int) for item in result.shipments)
    assert result.unmet["v-critical"] == 2
    assert sum(item.kits for item in result.shipments if item.village_id == "v-critical") == 10
    assert result.unmet["v-high"] == 8
    assert result.unmet["v-cutoff"] == 5
    assert "v-cutoff" not in result.shortfall
    assert validate_solution(shortage_problem(), result) == []
    coeffs = result.coefficients
    assert coeffs is not None
    expected = scaled_objective(
        shortage_problem(),
        coeffs,
        result.unmet,
        result.shortfall,
        sum(item.travel_time_min * item.trips for item in result.shipments),
    )
    assert result.objective_value == expected


def test_coefficient_guard_returns_error_without_quantities():
    villages = tuple(VillageDemand(f"v{i}", f"V{i}", 10000, "low") for i in range(30))
    warehouses = tuple(WarehouseSupply(f"w{i}", f"W{i}", 10000, 500, 20) for i in range(6))
    arcs = tuple(ServiceArc(f"w{i % 6}", f"v{i}", 10000, 1.0) for i in range(30))
    result = solve(_problem(villages, warehouses, arcs, weights={name: 20 for name in ("low", "medium", "high", "critical", "unknown")}))
    assert result.status == "error"
    assert result.shipments == ()
    assert result.objective_value is None
    assert result.violations[0][0] == "coefficient_guard"


def test_scaling_beats_every_lower_term_inside_the_guard():
    problem = textbook()
    coeffs = coefficients(problem)
    assert coeffs is not None and priority_holds(coeffs)
    assert coeffs.p1 <= 10**12


def test_validator_rejects_a_capacity_breach():
    problem = _problem(
        [VillageDemand("v", "Village", 5, "low")],
        [WarehouseSupply("w", "Depot", 10, 1, 2)],
        [ServiceArc("w", "v", 5, 2)],
        fairness_k=0,
    )
    bad = SolveResult(
        status="optimal",
        shipments=(),
        unmet={"v": 0},
        shortfall={"v": 0},
        objective_value=0,
        runtime_ms=1,
        proven_optimal=True,
    )
    # Unmet 0 with no shipment does not balance demand.
    assert any(code == "demand_balance" for code, _message in validate_solution(problem, bad))


def test_status_mapping():
    assert classify_status(cp_model.OPTIMAL, True, False) == "optimal"
    assert classify_status(cp_model.FEASIBLE, True, True) == "feasible"
    assert classify_status(cp_model.INFEASIBLE, False, False) == "infeasible"
    assert classify_status(cp_model.UNKNOWN, False, True) == "timeout"
    assert classify_status(cp_model.MODEL_INVALID, False, False) == "error"
    assert classify_status(cp_model.UNKNOWN, True, True) == "feasible"


def _brute_force_objective(problem: SolveInput) -> int:
    warehouse = problem.warehouses[0]
    coeffs = coefficients(problem)
    assert coeffs is not None
    best = None
    villages = problem.villages
    # One vehicle: it visits at most one village.
    options = [None]
    options.extend(villages)
    for choice in options:
        for kits in range(0, warehouse.capacity + 1):
            if kits > warehouse.inventory:
                continue
            if choice is None and kits != 0:
                continue
            if choice is not None and (kits == 0 or kits > choice.demand):
                continue
            unmet = {village.village_id: village.demand for village in villages}
            shortfall = {}
            travel = 0
            if choice is not None:
                unmet[choice.village_id] -= kits
                arc = next(item for item in problem.arcs if item.village_id == choice.village_id)
                travel = arc.travel_time_min
            for village in villages:
                if any(arc.village_id == village.village_id for arc in problem.arcs):
                    target = (problem.fairness_k * village.demand + 19) // 20
                    sent = village.demand - unmet[village.village_id]
                    shortfall[village.village_id] = max(0, target - sent)
            value = scaled_objective(problem, coeffs, unmet, shortfall, travel)
            if best is None or value < best:
                best = value
    assert best is not None
    return best
