"""Allocation, disruption, revision, approval, and audit behaviour on the synthetic seed."""

from app.optimization.types import Shipment, SolveResult
from app.optimization.validate import validate_solution
from app.seed import (
    BELPADIA_ID,
    BRIDGE_EDGE_ID,
    DANPUR_ID,
    EVENT_ID,
    PURI_WAREHOUSE_ID,
    RATNAPUR_ID,
    _edge_id,
    _warehouse_id,
)
from app.services.planning import _problem_from_snapshot
from tests.conftest import AUTH
from tests.test_contract import _assert_shape, CONTRACT
import yaml

SPEC = yaml.safe_load(CONTRACT.read_text())
EDGE_TO_RATNA = _edge_id(5)
ALTERNATE_EDGE = _edge_id(15)


def _post_run(seeded):
    response = seeded.post(
        "/api/v1/allocation-runs",
        headers=AUTH,
        json={
            "disaster_event_id": str(EVENT_ID),
            "fairness_target_ratio": 0.5,
            "actor_label": "Control room",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def _edge_status(seeded, edge_id):
    network = seeded.get("/api/v1/road-network", headers=AUTH).json()
    edge = next(item for item in network["edges"] if item["id"] == str(edge_id))
    return edge["status"]


def _warehouse_kits(seeded, warehouse_id):
    response = seeded.get(f"/api/v1/warehouses/{warehouse_id}", headers=AUTH)
    assert response.status_code == 200
    return response.json()["inventory_kits"]


def _check_solution(body):
    problem = _problem_from_snapshot(body["input_snapshot"])
    unmet = {row["village_id"]: row["unmet_kits"] for row in body["village_coverage"]}
    shortfall = {row["village_id"]: row["shortfall_kits"] for row in body["fairness_shortfalls"]}
    shipments = tuple(
        Shipment(
            trip["warehouse_id"],
            trip["village_id"],
            trip["kits"],
            trip["trips"],
            trip["travel_time_min"],
            trip["distance_km"],
        )
        for trip in body["vehicle_trips"]
    )
    result = SolveResult(
        status=body["solver_status"],
        shipments=shipments,
        unmet=unmet,
        shortfall=shortfall,
        objective_value=body["objective_value"],
        runtime_ms=body["solver_runtime_ms"],
        proven_optimal=body["solver_status"] == "optimal",
    )
    assert validate_solution(problem, result) == []
    assert body["total_allocated_kits"] + body["unmet_demand_kits"] == body["total_verified_demand_kits"]
    assert sum(trip["kits"] for trip in body["vehicle_trips"]) == body["total_allocated_kits"]


def test_allocation_requires_operator(seeded):
    response = seeded.post(
        "/api/v1/allocation-runs",
        json={"disaster_event_id": str(EVENT_ID), "actor_label": "Control room"},
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_invalid_fairness_is_rejected_without_a_run(seeded):
    response = seeded.post(
        "/api/v1/allocation-runs",
        headers=AUTH,
        json={
            "disaster_event_id": str(EVENT_ID),
            "fairness_target_ratio": 0.03,
            "actor_label": "Control room",
        },
    )
    assert response.status_code == 422
    assert seeded.get("/api/v1/allocation-runs", headers=AUTH).json()["page"]["total"] == 0


def test_seeded_allocation_replan_approval_and_audit(seeded):
    original = _post_run(seeded)
    _assert_shape(SPEC, {"$ref": "#/components/schemas/AllocationRun"}, original, "allocation")
    assert original["solver_status"] == "optimal"
    assert original["approval_means_delivery"] is False
    assert original["kind"] == "original"
    assert original["mode"] == "operational"
    assert original["parent_run_id"] is None
    assert original["live_inputs_changed"] is False
    assert original["total_verified_demand_kits"] == 90
    assert original["total_available_inventory_kits"] == 205
    assert original["total_allocated_kits"] == 90
    assert original["unmet_demand_kits"] == 0
    assert original["solver_runtime_ms"] >= 1
    assert original["objective_value"] is not None
    assert str(DANPUR_ID) not in original["explanation"]
    snapshot_ids = {row["village_id"] for row in original["input_snapshot"]["villages"]}
    assert str(DANPUR_ID) not in snapshot_ids
    assert str(RATNAPUR_ID) in snapshot_ids
    assert str(BELPADIA_ID) in snapshot_ids
    assert original["unreachable_villages"] == []
    _check_solution(original)
    assert "does not dispatch" in original["explanation"] or "not a delivery" in original["explanation"]

    stored = seeded.get(f"/api/v1/allocation-runs/{original['id']}", headers=AUTH).json()
    assert stored["total_allocated_kits"] == 90
    assert stored["input_snapshot"]["villages"] == original["input_snapshot"]["villages"]

    puri_before = _warehouse_kits(seeded, PURI_WAREHOUSE_ID)
    patched = seeded.patch(
        f"/api/v1/warehouses/{PURI_WAREHOUSE_ID}/inventory",
        headers=AUTH,
        json={"inventory_kits": puri_before - 1, "actor_label": "Control room"},
    )
    assert patched.status_code == 200
    assert patched.json()["inventory_kits"] == puri_before - 1
    fleet = seeded.patch(
        f"/api/v1/warehouses/{PURI_WAREHOUSE_ID}/fleet",
        headers=AUTH,
        json={"vehicle_count": 3, "vehicle_capacity_kits": 20, "actor_label": "Control room"},
    )
    assert fleet.status_code == 200
    assert fleet.json()["vehicle_count"] == 3

    edge = str(EDGE_TO_RATNA)
    simulated_close = seeded.post(
        "/api/v1/disruptions/road-closures",
        headers=AUTH,
        json={"mode": "simulation", "road_edge_id": edge, "actor_label": "Control room", "note": "Synthetic alternate-route case"},
    )
    assert simulated_close.status_code == 201, simulated_close.text
    assert _edge_status(seeded, EDGE_TO_RATNA) == "open"
    again = seeded.post(
        "/api/v1/disruptions/road-closures",
        headers=AUTH,
        json={"mode": "simulation", "road_edge_id": edge, "actor_label": "Control room"},
    )
    assert again.status_code == 201

    revised = seeded.post(
        f"/api/v1/allocation-runs/{original['id']}/revisions",
        headers=AUTH,
        json={"disruption_ids": [simulated_close.json()["id"]], "actor_label": "Control room"},
    )
    assert revised.status_code == 201, revised.text
    revised_body = revised.json()
    assert revised_body["parent_run_id"] == original["id"]
    assert revised_body["kind"] == "revision"
    assert revised_body["mode"] == "simulation"
    assert revised_body["trigger"] == "road_simulation"
    parent_stock = next(
        row["inventory_kits"]
        for row in original["input_snapshot"]["warehouses"]
        if row["warehouse_id"] == str(PURI_WAREHOUSE_ID)
    )
    child_stock = next(
        row["inventory_kits"]
        for row in revised_body["input_snapshot"]["warehouses"]
        if row["warehouse_id"] == str(PURI_WAREHOUSE_ID)
    )
    assert child_stock == parent_stock
    assert _warehouse_kits(seeded, PURI_WAREHOUSE_ID) == puri_before - 1
    child_edge = next(row for row in revised_body["input_snapshot"]["edges"] if row["edge_id"] == edge)
    assert child_edge["status"] == "closed"
    assert str(EDGE_TO_RATNA) not in revised_body["explanation"]
    assert str(ALTERNATE_EDGE) in revised_body["explanation"]
    ratna = next(row for row in revised_body["village_coverage"] if row["village_id"] == str(RATNAPUR_ID))
    assert ratna["reachable"] is True
    assert ratna["allocated_kits"] == 40
    _check_solution(revised_body)
    untouched = seeded.get(f"/api/v1/allocation-runs/{original['id']}", headers=AUTH).json()
    assert untouched["total_allocated_kits"] == original["total_allocated_kits"]
    assert untouched["input_snapshot"] == original["input_snapshot"]

    bridge = seeded.post(
        "/api/v1/disruptions/road-closures",
        headers=AUTH,
        json={
            "mode": "simulation",
            "road_edge_id": str(BRIDGE_EDGE_ID),
            "actor_label": "Control room",
            "note": "Synthetic Belpadia bridge case",
        },
    )
    assert bridge.status_code == 201
    isolated = seeded.post(
        f"/api/v1/allocation-runs/{original['id']}/revisions",
        headers=AUTH,
        json={"disruption_ids": [bridge.json()["id"]], "actor_label": "Control room"},
    )
    assert isolated.status_code == 201, isolated.text
    isolated_body = isolated.json()
    assert _edge_status(seeded, BRIDGE_EDGE_ID) == "open"
    unreachable = isolated_body["unreachable_villages"]
    assert [row["village_id"] for row in unreachable] == [str(BELPADIA_ID)]
    belpadia = next(row for row in isolated_body["village_coverage"] if row["village_id"] == str(BELPADIA_ID))
    assert belpadia["reachable"] is False
    assert belpadia["allocated_kits"] == 0
    assert belpadia["unmet_kits"] == 15
    assert belpadia["coverage_ratio"] is None
    assert isolated_body["unmet_demand_kits"] == 15
    _check_solution(isolated_body)

    shortage_ids = []
    for warehouse_id, resulting in (
        (PURI_WAREHOUSE_ID, 8),
        (_warehouse_id(2), 4),
        (_warehouse_id(3), 0),
    ):
        created = seeded.post(
            "/api/v1/disruptions/inventory-simulations",
            headers=AUTH,
            json={
                "warehouse_id": str(warehouse_id),
                "resulting_inventory_kits": resulting,
                "actor_label": "Control room",
                "note": "Synthetic shortage scenario",
            },
        )
        assert created.status_code == 201, created.text
        assert created.json()["status"] == "hypothetical"
        shortage_ids.append(created.json()["id"])
    assert _warehouse_kits(seeded, PURI_WAREHOUSE_ID) == puri_before - 1
    refused = seeded.post(
        "/api/v1/disruptions/inventory-simulations",
        headers=AUTH,
        json={
            "warehouse_id": str(PURI_WAREHOUSE_ID),
            "resulting_inventory_kits": puri_before - 1,
            "actor_label": "Control room",
        },
    )
    assert refused.status_code == 422

    shortage = seeded.post(
        f"/api/v1/allocation-runs/{original['id']}/revisions",
        headers=AUTH,
        json={"disruption_ids": shortage_ids, "actor_label": "Control room"},
    )
    assert shortage.status_code == 201, shortage.text
    shortage_body = shortage.json()
    assert shortage_body["mode"] == "simulation"
    assert shortage_body["trigger"] == "inventory_simulation"
    assert shortage_body["total_allocated_kits"] < shortage_body["total_verified_demand_kits"]
    assert shortage_body["unmet_demand_kits"] > 0
    critical = next(row for row in shortage_body["village_coverage"] if row["urgency"] == "critical")
    others = [row for row in shortage_body["village_coverage"] if row["urgency"] != "critical" and row["reachable"]]
    assert critical["allocated_kits"] == 12
    assert all(row["allocated_kits"] == 0 for row in others)
    assert shortage_body["fairness_shortfalls"]
    _check_solution(shortage_body)
    assert _warehouse_kits(seeded, PURI_WAREHOUSE_ID) == puri_before - 1

    comparison = seeded.get(
        "/api/v1/allocation-comparisons",
        headers=AUTH,
        params={"baseline_run_id": original["id"], "revised_run_id": shortage_body["id"]},
    )
    assert comparison.status_code == 200, comparison.text
    compared = comparison.json()
    _assert_shape(SPEC, {"$ref": "#/components/schemas/AllocationComparison"}, compared, "comparison")
    assert compared["approval_means_delivery"] is False
    assert compared["same_demand_snapshot"] is True
    assert compared["deltas"]["total_allocated_kits"] == (
        shortage_body["total_allocated_kits"] - original["total_allocated_kits"]
    )
    assert compared["deltas"]["unmet_demand_kits"] == (
        shortage_body["unmet_demand_kits"] - original["unmet_demand_kits"]
    )
    assert compared["deltas"]["estimated_travel_time_min"] == (
        shortage_body["estimated_travel_time_min"] - original["estimated_travel_time_min"]
    )
    assert "percent" not in comparison.text
    ratna_delta = next(row for row in compared["village_deltas"] if row["village_id"] == str(RATNAPUR_ID))
    assert ratna_delta["baseline_allocated_kits"] == 40
    assert ratna_delta["revised_allocated_kits"] == 12

    route_comparison = seeded.get(
        "/api/v1/allocation-comparisons",
        headers=AUTH,
        params={"baseline_run_id": original["id"], "revised_run_id": revised_body["id"]},
    ).json()
    assert route_comparison["same_demand_snapshot"] is True
    assert route_comparison["deltas"]["estimated_travel_time_min"] != 0

    restored = seeded.patch(
        f"/api/v1/warehouses/{PURI_WAREHOUSE_ID}/inventory",
        headers=AUTH,
        json={"inventory_kits": puri_before, "actor_label": "Control room"},
    )
    assert restored.status_code == 200
    approved = seeded.post(
        f"/api/v1/allocation-runs/{original['id']}/approval",
        headers=AUTH,
        json={"decision": "approve", "actor_label": "District official"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["approval_status"] == "approved"
    assert approved.json()["approval_means_delivery"] is False
    assert approved.json()["total_allocated_kits"] == 90
    assert _warehouse_kits(seeded, PURI_WAREHOUSE_ID) == puri_before
    duplicate = seeded.post(
        f"/api/v1/allocation-runs/{original['id']}/approval",
        headers=AUTH,
        json={"decision": "approve", "actor_label": "District official"},
    )
    assert duplicate.status_code == 409

    simulation_approval = seeded.post(
        f"/api/v1/allocation-runs/{shortage_body['id']}/approval",
        headers=AUTH,
        json={"decision": "approve", "actor_label": "District official"},
    )
    assert simulation_approval.status_code == 200
    assert simulation_approval.json()["approval_means_delivery"] is False
    assert _warehouse_kits(seeded, PURI_WAREHOUSE_ID) == puri_before

    operational = seeded.post(
        "/api/v1/disruptions/road-closures",
        headers=AUTH,
        json={"mode": "operational", "road_edge_id": str(BRIDGE_EDGE_ID), "actor_label": "Control room"},
    )
    assert operational.status_code == 201
    assert _edge_status(seeded, BRIDGE_EDGE_ID) == "closed"
    repeat = seeded.post(
        "/api/v1/disruptions/road-closures",
        headers=AUTH,
        json={"mode": "operational", "road_edge_id": str(BRIDGE_EDGE_ID), "actor_label": "Control room"},
    )
    assert repeat.status_code == 409
    current = _post_run(seeded)
    assert any(row["village_id"] == str(BELPADIA_ID) for row in current["unreachable_villages"])
    reopened = seeded.post(
        "/api/v1/disruptions/road-reopens",
        headers=AUTH,
        json={"mode": "operational", "road_edge_id": str(BRIDGE_EDGE_ID), "actor_label": "Control room"},
    )
    assert reopened.status_code == 201
    assert _edge_status(seeded, BRIDGE_EDGE_ID) == "open"
    reopen_again = seeded.post(
        "/api/v1/disruptions/road-reopens",
        headers=AUTH,
        json={"mode": "operational", "road_edge_id": str(BRIDGE_EDGE_ID), "actor_label": "Control room"},
    )
    assert reopen_again.status_code == 409
    stale = seeded.post(
        f"/api/v1/allocation-runs/{current['id']}/approval",
        headers=AUTH,
        json={"decision": "approve", "actor_label": "District official"},
    )
    assert stale.status_code == 409
    assert seeded.get(f"/api/v1/allocation-runs/{current['id']}", headers=AUTH).json()["approval_status"] == "proposed"
    rejected = seeded.post(
        f"/api/v1/allocation-runs/{current['id']}/approval",
        headers=AUTH,
        json={"decision": "reject", "actor_label": "District official"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["approval_status"] == "rejected"
    assert rejected.json()["total_allocated_kits"] == current["total_allocated_kits"]

    missing = seeded.post(
        "/api/v1/disruptions/road-closures",
        headers=AUTH,
        json={
            "mode": "simulation",
            "road_edge_id": "99999999-9999-4999-8999-999999999999",
            "actor_label": "Control room",
        },
    )
    assert missing.status_code == 404

    history = seeded.get("/api/v1/audit-events", headers=AUTH).json()
    types = {row["event_type"] for row in history["data"]}
    assert {
        "inventory_updated",
        "fleet_updated",
        "allocation_created",
        "road_closed",
        "road_reopened",
        "inventory_simulated",
        "allocation_revised",
        "allocation_approved",
        "allocation_rejected",
    } <= types
    for row in history["data"]:
        assert "raw_text" not in row["payload"]
        assert "phone" not in row["payload"]
        assert "SYNTHETIC SEED" not in row["summary"]
    approved_only = seeded.get(
        "/api/v1/audit-events",
        headers=AUTH,
        params={"event_type": "allocation_approved", "allocation_run_id": original["id"]},
    ).json()
    assert approved_only["page"]["total"] >= 1
    assert all(row["event_type"] == "allocation_approved" for row in approved_only["data"])
