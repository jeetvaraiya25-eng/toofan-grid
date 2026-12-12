"""Explanations, certificates, bottlenecks, and counterfactuals from a stored snapshot.

Reasons are observations or the result of another solver run. They are not language-model text.
A feasible solver status is not described as proven optimal.
"""

import hashlib
import json
from copy import deepcopy
from dataclasses import replace
from uuid import UUID

from sqlalchemy.orm import Session

from app.optimization.solve import solve
from app.optimization.types import SolveInput, WarehouseSupply
from app.optimization.validate import validate_solution
from app.services.limits import solve_slot
from app.services.planning import _problem_from_snapshot, _run_in_active_event


def _canonical(snapshot: dict) -> str:
    return json.dumps(snapshot, sort_keys=True, separators=(",", ":"), default=str)


def _allocated(run) -> int:
    return int(run.total_allocated_kits)


def explain_run(db: Session, run_id: UUID) -> dict:
    run = _run_in_active_event(db, run_id)
    villages = []
    trips = run.warehouse_allocations or []
    used_vehicles = sum(int(row.get("vehicles_used") or 0) for row in trips)
    available_vehicles = sum(int(row.get("vehicles_available") or 0) for row in trips)
    for row in run.village_coverage or []:
        codes = []
        if not row.get("reachable", True):
            codes.append("unreachable")
        elif row.get("unmet_kits", 0) == 0:
            codes.append("demand_covered")
        elif used_vehicles >= available_vehicles and available_vehicles > 0:
            codes.append("vehicles_fully_used")
        else:
            codes.append("partial_allocation")
        if row.get("fairness_shortfall_kits", 0) > 0:
            codes.append("fairness_shortfall")
        villages.append(
            {
                "village_id": row["village_id"],
                "village_name": row["village_name"],
                "verified_demand_kits": row["verified_demand_kits"],
                "allocated_kits": row["allocated_kits"],
                "unmet_kits": row["unmet_kits"],
                "urgency": row["urgency"],
                "coverage_ratio": row["coverage_ratio"],
                "fairness_target_kits": row["fairness_target_kits"],
                "fairness_shortfall_kits": row["fairness_shortfall_kits"],
                "reachable": row["reachable"],
                "reason_codes": codes,
                "claim_type": "observation",
                "description": (
                    f"{row['village_name']} has verified demand {row['verified_demand_kits']} and "
                    f"allocated {row['allocated_kits']}. These codes describe the stored plan. "
                    "They are not a separate causal proof."
                ),
            }
        )
    return {
        "allocation_run_id": str(run.id),
        "solver_status": run.solver_status,
        "proven_optimal": run.solver_status == "optimal",
        "villages": villages,
        "limitations": "Village reasons are observations from the stored snapshot and shipments.",
    }


def certificate(db: Session, run_id: UUID) -> dict:
    run = _run_in_active_event(db, run_id)
    problem = _problem_from_snapshot(run.input_snapshot)
    from app.optimization.types import Shipment, SolveResult

    shipments = []
    for item in run.items:
        shipments.append(
            Shipment(
                str(item.warehouse_id),
                str(item.village_id),
                item.kits,
                item.trips,
                item.travel_time_min,
                item.distance_km,
            )
        )
    unmet = {row["village_id"]: row["unmet_kits"] for row in run.village_coverage}
    shortfall = {
        row["village_id"]: row["fairness_shortfall_kits"]
        for row in run.village_coverage
        if row.get("reachable")
    }
    result = SolveResult(
        status=run.solver_status,
        shipments=tuple(shipments),
        unmet=unmet,
        shortfall=shortfall,
        objective_value=run.objective_value,
        runtime_ms=run.solver_runtime_ms,
        proven_optimal=run.solver_status == "optimal",
    )
    violations = validate_solution(problem, result) if run.solver_status in {"optimal", "feasible"} else []
    return {
        "allocation_run_id": str(run.id),
        "snapshot_sha256": hashlib.sha256(_canonical(run.input_snapshot).encode()).hexdigest(),
        "model_version": "cp-sat-direct-trip-v1",
        "solver_name": "ortools-cp-sat",
        "solver_status": run.solver_status,
        "proven_optimal": run.solver_status == "optimal",
        "objective_value": run.objective_value,
        "solver_runtime_ms": run.solver_runtime_ms,
        "violation_count": len(violations),
        "violations": [{"code": code, "message": message} for code, message in violations],
        "valid": len(violations) == 0 and run.solver_status in {"optimal", "feasible"},
        "certificate_kind": "independent_constraint_check",
        "limitations": (
            "This checks stored shipments against the snapshot, including distance and travel time. "
            "It is not a formal proof of global optimality."
        ),
    }


def bottlenecks(db: Session, run_id: UUID) -> dict:
    run = _run_in_active_event(db, run_id)
    resources = []
    for row in run.warehouse_allocations or []:
        inventory_used = int(row.get("kits_shipped") or 0) >= int(row.get("inventory_kits") or 0) > 0
        vehicles_used = int(row.get("vehicles_used") or 0) >= int(row.get("vehicles_available") or 0) > 0
        resources.append(
            {
                "warehouse_id": row["warehouse_id"],
                "warehouse_name": row["warehouse_name"],
                "inventory_kits": row["inventory_kits"],
                "kits_shipped": row["kits_shipped"],
                "vehicles_available": row["vehicles_available"],
                "vehicles_used": row["vehicles_used"],
                "inventory_exhausted": bool(inventory_used),
                "vehicles_exhausted": bool(vehicles_used),
                "claim_type": "observation",
            }
        )
    return {
        "allocation_run_id": str(run.id),
        "unmet_demand_kits": run.unmet_demand_kits,
        "unreachable_villages": run.unreachable_villages,
        "resources": resources,
        "limitations": (
            "A fully used resource is not by itself proof that it is the only bottleneck. "
            "Use counterfactuals for a measured change."
        ),
    }


def _reopened_snapshot(snapshot: dict) -> dict | None:
    """Copy the stored edges with closed roads marked open. The live graph is not written."""
    if not any(edge.get("status") == "closed" for edge in snapshot.get("edges", [])):
        return None
    copied = deepcopy(snapshot)
    for edge in copied["edges"]:
        if edge.get("status") == "closed":
            edge["status"] = "open"
    return copied


def _target_warehouse(problem: SolveInput):
    return max(problem.warehouses, key=lambda item: (item.inventory, item.warehouse_id))


def _changed(problem: SolveInput, **deltas: int) -> SolveInput:
    """Add each delta to the one warehouse selected by inventory, then id."""
    target = _target_warehouse(problem)
    warehouses = []
    for warehouse in problem.warehouses:
        if warehouse.warehouse_id != target.warehouse_id:
            warehouses.append(warehouse)
            continue
        warehouses.append(replace(warehouse, **{name: getattr(warehouse, name) + delta for name, delta in deltas.items()}))
    return replace(problem, warehouses=tuple(warehouses), time_limit_seconds=2)


def _delta_rank(delta: int | None) -> tuple[int, int]:
    """Positive, then zero, then negative. None means the solve produced no measured delta."""
    if delta is None:
        return (1, 0)
    return (0, -delta)


def counterfactuals(db: Session, run_id: UUID) -> dict:
    run = _run_in_active_event(db, run_id)
    problem = _problem_from_snapshot(run.input_snapshot)
    base_allocated = _allocated(run)
    scenarios = []
    if problem.warehouses:
        target = _target_warehouse(problem)
        variants = [
            ("add_one_vehicle", _changed(problem, vehicles=1), target.vehicles, target.vehicles + 1),
            ("add_ten_kits", _changed(problem, inventory=10), target.inventory, target.inventory + 10),
            ("add_five_capacity", _changed(problem, capacity=5), target.capacity, target.capacity + 5),
        ]
        reopened = _reopened_snapshot(run.input_snapshot)
        if reopened is not None:
            variants.append(("reopen_closed_roads", _problem_from_snapshot(reopened), None, None))
        for name, variant, before, after in variants:
            with solve_slot():
                solved = solve(variant)
            violations = validate_solution(variant, solved)
            allocated = sum(item.kits for item in solved.shipments) if solved.status in {"optimal", "feasible"} else None
            scenarios.append(
                {
                    "name": name,
                    "solver_status": solved.status,
                    "proven_optimal": solved.proven_optimal,
                    "allocated_kits": allocated,
                    "allocated_kits_delta": None if allocated is None else allocated - base_allocated,
                    "solver_runtime_ms": solved.runtime_ms,
                    "violation_count": len(violations),
                    "mutates_operations": False,
                    "target_warehouse_id": None if before is None else target.warehouse_id,
                    "target_before": before,
                    "target_after": after,
                }
            )
    scenarios.sort(key=lambda item: _delta_rank(item["allocated_kits_delta"]))
    return {
        "allocation_run_id": str(run.id),
        "baseline_allocated_kits": base_allocated,
        "scenarios": scenarios,
        "ranking": "Measured deltas rank positive, then zero, then negative. A null delta is unavailable and sorts last. Zero is a measured result.",
        "limitations": "Each scenario is a fresh solve on a copied snapshot. Operational stock and roads are unchanged.",
    }
