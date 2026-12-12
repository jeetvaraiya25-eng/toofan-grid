"""Run synthetic allocation, extraction, and duplicate benchmarks.

Results are written only after the code executes. This script does not invent scores.
"""

from __future__ import annotations

import json
import random
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.config import get_settings  # noqa: E402
from app.intelligence.duplicates import should_suggest  # noqa: E402
from app.intelligence.extract import extract_message  # noqa: E402
from app.optimization.baselines import first_come, proportional, urgency_greedy  # noqa: E402
from app.optimization.scaling import fairness_target  # noqa: E402
from app.optimization.solve import solve  # noqa: E402
from app.optimization.types import ServiceArc, SolveInput, VillageDemand, WarehouseSupply  # noqa: E402
from app.services.planning import coverage_ratio  # noqa: E402

RESULTS = ROOT / "benchmark" / "results"
URGENCIES = ("low", "medium", "high", "critical")


def _git_revision() -> str:
    try:
        return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def _problem(villages, warehouses, arcs, fairness_k) -> SolveInput:
    return SolveInput(
        villages=tuple(villages),
        warehouses=tuple(warehouses),
        arcs=tuple(arcs),
        fairness_k=fairness_k,
        time_limit_seconds=2,
    )


def _metrics(problem: SolveInput, result, replanning_ms):
    shipped: dict[str, int] = {}
    for shipment in result.shipments:
        shipped[shipment.village_id] = shipped.get(shipment.village_id, 0) + shipment.kits
    reachable = {arc.village_id for arc in problem.arcs}
    critical_demand = sum(village.demand for village in problem.villages if village.urgency == "critical")
    critical_allocated = sum(
        shipped.get(village.village_id, 0) for village in problem.villages if village.urgency == "critical"
    )
    demand = sum(village.demand for village in problem.villages)
    allocated = sum(shipped.values())
    ratios = [
        shipped.get(village.village_id, 0) / village.demand
        for village in problem.villages
        if village.village_id in reachable and village.demand
    ]
    unreachable_demand = sum(village.demand for village in problem.villages if village.village_id not in reachable)
    return {
        "critical_demand_coverage_ratio": coverage_ratio(critical_allocated, critical_demand),
        "total_demand_coverage_ratio": coverage_ratio(allocated, demand),
        "worst_served_village_coverage_ratio": coverage_ratio(0, 1) and (round(min(ratios), 4) if ratios else None),
        "fairness_shortfall_kits": sum(result.shortfall.values()),
        "estimated_travel_time_min": sum(item.travel_time_min * item.trips for item in result.shipments),
        "constraint_violation_count": len(result.violations),
        "replanning_runtime_ms": replanning_ms,
        "solver_status": result.status,
        "allocated_kits": allocated,
        "unmet_kits": demand - allocated,
        "total_verified_demand": demand,
        "unreachable_demand": unreachable_demand,
        "solver_runtime_ms": result.runtime_ms,
    }


def _fix_worst(metrics: dict, problem: SolveInput, result) -> None:
    shipped: dict[str, int] = {}
    for shipment in result.shipments:
        shipped[shipment.village_id] = shipped.get(shipment.village_id, 0) + shipment.kits
    reachable = {arc.village_id for arc in problem.arcs}
    ratios = []
    for village in problem.villages:
        if village.village_id in reachable and village.demand:
            ratios.append(coverage_ratio(shipped.get(village.village_id, 0), village.demand))
    metrics["worst_served_village_coverage_ratio"] = min(ratios) if ratios else None


def _named_balanced():
    warehouses = [
        WarehouseSupply("b1-w1", "b1-w1", 20, 2, 10),
        WarehouseSupply("b1-w2", "b1-w2", 20, 2, 10),
    ]
    villages = [
        VillageDemand("b1-v1", "b1-v1", 5, "high"),
        VillageDemand("b1-v2", "b1-v2", 5, "high"),
        VillageDemand("b1-v3", "b1-v3", 5, "critical"),
    ]
    arcs = []
    for warehouse in warehouses:
        for village in villages:
            arcs.append(ServiceArc(warehouse.warehouse_id, village.village_id, 10, 5.0, (f"{warehouse.warehouse_id}-{village.village_id}",)))
    order = ["b1-v1", "b1-v2", "b1-v3"]
    return _problem(villages, warehouses, arcs, 10), order


def _named_shortage():
    warehouses = [WarehouseSupply("s1-w1", "s1-w1", 8, 1, 8)]
    villages = [
        VillageDemand("s1-v1", "s1-v1", 6, "critical"),
        VillageDemand("s1-v2", "s1-v2", 6, "low"),
        VillageDemand("s1-v3", "s1-v3", 6, "medium"),
    ]
    arcs = [ServiceArc("s1-w1", village.village_id, 20, 8.0, ("s1-edge",)) for village in villages]
    return _problem(villages, warehouses, arcs, 10), ["s1-v1", "s1-v2", "s1-v3"]


def _suite_case(index: int):
    rng = random.Random(4000 + index)
    village_count = 4 + (index % 27)
    warehouse_count = 1 + (index % 5)
    fairness_k = (0, 5, 10, 15, 20)[index % 5]
    mode = index % 3
    villages = []
    demands = []
    for number in range(village_count):
        demand = 1 + rng.randrange(12)
        demands.append(demand)
        villages.append(
            VillageDemand(f"u{index}-v{number}", f"u{index}-v{number}", demand, URGENCIES[number % 4])
        )
    total = sum(demands)
    if mode == 0:
        stock_total = total + warehouse_count
    elif mode == 1:
        stock_total = max(warehouse_count, int(total * 0.6))
    else:
        stock_total = max(1, int(total * 0.3))
    warehouses = []
    remaining = stock_total
    for number in range(warehouse_count):
        share = remaining // (warehouse_count - number)
        remaining -= share
        vehicles = 1 if index % 5 == 0 else 2
        warehouses.append(WarehouseSupply(f"u{index}-w{number}", f"u{index}-w{number}", share, vehicles, 10))
    arcs = []
    for village_number, village in enumerate(villages):
        if index % 11 == 0 and village_number == village_count - 1:
            continue
        for warehouse in warehouses:
            minutes = 10 + (village_number + warehouses.index(warehouse)) % 25
            arcs.append(ServiceArc(warehouse.warehouse_id, village.village_id, minutes, float(minutes) / 2, (f"e-{index}-{village_number}",)))
    order = [village.village_id for village in villages]
    return _problem(villages, warehouses, arcs, fairness_k), order


def _run_strategy(problem, order, strategy: str, replanning_ms):
    started = time.perf_counter()
    if strategy == "first_come_first_served":
        result = first_come(problem, order)
    elif strategy == "proportional":
        result = proportional(problem, order)
    elif strategy == "urgency_greedy":
        result = urgency_greedy(problem, order)
    else:
        result = solve(problem)
    elapsed = int((time.perf_counter() - started) * 1000)
    metrics = _metrics(problem, result, replanning_ms)
    _fix_worst(metrics, problem, result)
    metrics["execution_runtime_ms"] = max(elapsed, 1)
    if strategy == "optimisation":
        metrics["solver_runtime_ms"] = result.runtime_ms
    return metrics


def _allocation_record(scenario_id, seed, strategy, git_revision, metrics):
    return {
        "record_type": "allocation",
        "scenario_id": scenario_id,
        "seed": seed,
        "strategy": strategy,
        "data_origin": "synthetic",
        "git_revision": git_revision,
        "solver_status": metrics["solver_status"],
        "critical_demand_coverage_ratio": metrics["critical_demand_coverage_ratio"],
        "total_demand_coverage_ratio": metrics["total_demand_coverage_ratio"],
        "worst_served_village_coverage_ratio": metrics["worst_served_village_coverage_ratio"],
        "fairness_shortfall_kits": metrics["fairness_shortfall_kits"],
        "estimated_travel_time_min": metrics["estimated_travel_time_min"],
        "constraint_violation_count": metrics["constraint_violation_count"],
        "replanning_runtime_ms": metrics["replanning_runtime_ms"],
    }


def _detail(scenario_id, seed, strategy, metrics):
    return {
        "scenario_id": scenario_id,
        "seed": seed,
        "strategy": strategy,
        "data_origin": "synthetic",
        "total_verified_demand": metrics["total_verified_demand"],
        "allocated_kits": metrics["allocated_kits"],
        "unmet_kits": metrics["unmet_kits"],
        "unreachable_demand": metrics["unreachable_demand"],
        "solver_runtime_ms": metrics["solver_runtime_ms"],
        "execution_runtime_ms": metrics["execution_runtime_ms"],
        "solver_status": metrics["solver_status"],
        "constraint_violation_count": metrics["constraint_violation_count"],
        "fairness_shortfall_kits": metrics["fairness_shortfall_kits"],
        "critical_demand_coverage_ratio": metrics["critical_demand_coverage_ratio"],
        "total_demand_coverage_ratio": metrics["total_demand_coverage_ratio"],
        "estimated_travel_time_min": metrics["estimated_travel_time_min"],
        "replanning_runtime_ms": metrics["replanning_runtime_ms"],
    }


def _predict(same_village: bool, hours: float, left_qty: int, right_qty: int, left_text: str, right_text: str) -> bool:
    if not same_village or hours > 6:
        return False
    suggest, _score, _overlap = should_suggest(left_qty, right_qty, left_text, right_text)
    return suggest


def _duplicate_score(pairs: list[dict]) -> dict:
    true_positive = false_positive = true_negative = false_negative = 0
    for pair in pairs:
        predicted = _predict(
            pair["same_village"],
            pair["hours_apart"],
            pair["quantity_a"],
            pair["quantity_b"],
            pair["text_a"],
            pair["text_b"],
        )
        if predicted and pair["label"] == "same":
            true_positive += 1
        elif predicted and pair["label"] == "distinct":
            false_positive += 1
        elif not predicted and pair["label"] == "distinct":
            true_negative += 1
        else:
            false_negative += 1
    precision = coverage_ratio(true_positive, true_positive + false_positive)
    recall = coverage_ratio(true_positive, true_positive + false_negative)
    f1 = None
    if precision is not None and recall is not None and precision + recall > 0:
        f1 = round(2 * precision * recall / (precision + recall), 4)
    return {
        "true_positive": true_positive,
        "false_positive": false_positive,
        "true_negative": true_negative,
        "false_negative": false_negative,
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "sample_size": len(pairs),
    }


def _duplicate_pairs() -> list[dict]:
    same_text = "Synthetic Ratnapur needs 20 relief kits for the school"
    varied = "School at Synthetic Ratnapur needs 20 relief kits"
    return [
        {"label": "same", "same_village": True, "hours_apart": 1, "quantity_a": 20, "quantity_b": 20, "text_a": same_text, "text_b": varied},
        {"label": "same", "same_village": True, "hours_apart": 2, "quantity_a": 10, "quantity_b": 12, "text_a": "need 10 relief kits after flood", "text_b": "flood relief kits needed 12"},
        {"label": "same", "same_village": True, "hours_apart": 0.5, "quantity_a": 8, "quantity_b": 8, "text_a": "8 relief kits for ward 2", "text_b": "ward 2 needs 8 relief kits"},
        {"label": "same", "same_village": True, "hours_apart": 3, "quantity_a": 15, "quantity_b": 15, "text_a": "15 relief kits school shelter", "text_b": "school shelter 15 relief kits"},
        {"label": "same", "same_village": True, "hours_apart": 5, "quantity_a": 6, "quantity_b": 4, "text_a": "4 relief kits clinic road", "text_b": "clinic road needs 6 relief kits"},
        {"label": "distinct", "same_village": False, "hours_apart": 1, "quantity_a": 20, "quantity_b": 20, "text_a": same_text, "text_b": same_text},
        {"label": "distinct", "same_village": True, "hours_apart": 10, "quantity_a": 20, "quantity_b": 20, "text_a": same_text, "text_b": varied},
        {"label": "distinct", "same_village": True, "hours_apart": 1, "quantity_a": 20, "quantity_b": 20, "text_a": "household A needs 20 relief kits", "text_b": "household B needs 20 relief kits"},
        {"label": "distinct", "same_village": True, "hours_apart": 1, "quantity_a": 0, "quantity_b": 20, "text_a": "doctor needed for injured people", "text_b": "20 relief kits for the school"},
        {"label": "distinct", "same_village": True, "hours_apart": 1, "quantity_a": 5, "quantity_b": 30, "text_a": "temple roof collapsed", "text_b": "river bank needs 30 relief kits"},
    ]


def _extended_duplicate_pairs() -> list[dict]:
    pairs = _duplicate_pairs()
    for index in range(20):
        pairs.append(
            {
                "label": "same",
                "same_village": True,
                "hours_apart": index % 5,
                "quantity_a": 10,
                "quantity_b": 10,
                "text_a": f"lane {index} needs 10 relief kits",
                "text_b": f"10 relief kits needed on lane {index}",
            }
        )
        pairs.append(
            {
                "label": "distinct",
                "same_village": True,
                "hours_apart": 1,
                "quantity_a": 10,
                "quantity_b": 10,
                "text_a": f"household north {index} needs 10 relief kits",
                "text_b": f"household south {index} needs 10 relief kits",
            }
        )
    return pairs


def _hundred_pairs() -> list[dict]:
    pairs = []
    for index, place in enumerate(("school", "clinic", "temple", "river", "market")):
        quantity = 10 + index
        pairs.append({"label": "same", "same_village": True, "hours_apart": 1, "quantity_a": quantity, "quantity_b": quantity, "text_a": f"{place} needs {quantity} relief kits", "text_b": f"{quantity} relief kits needed at the {place}"})
    for index in range(20):
        pairs.append({"label": "same", "same_village": True, "hours_apart": index % 5, "quantity_a": 10, "quantity_b": 10, "text_a": f"lane {index % 5} needs 10 relief kits", "text_b": f"10 relief kits needed on lane {index % 5}"})
    for index in range(15):
        pairs.append({"label": "same", "same_village": True, "hours_apart": 2, "quantity_a": 6, "quantity_b": 7, "text_a": f"ward {index % 4} needs 6 relief kits after the flood", "text_b": f"flood at ward {index % 4} needs 7 relief kits"})
    for index in range(15):
        pairs.append({"label": "distinct", "same_village": True, "hours_apart": 1, "quantity_a": 10, "quantity_b": 10, "text_a": f"household north {index} needs 10 relief kits", "text_b": f"household south {index} needs 10 relief kits"})
    for index in range(15):
        pairs.append({"label": "distinct", "same_village": True, "hours_apart": 1, "quantity_a": 12, "quantity_b": 12, "text_a": f"lane {index} needs 12 relief kits", "text_b": f"lane {index + 1} needs 12 relief kits"})
    for _index in range(10):
        pairs.append({"label": "distinct", "same_village": True, "hours_apart": 1, "quantity_a": 8, "quantity_b": 8, "text_a": "school needs 8 relief kits", "text_b": "clinic needs 8 relief kits"})
    for _index in range(10):
        pairs.append({"label": "distinct", "same_village": False, "hours_apart": 1, "quantity_a": 20, "quantity_b": 20, "text_a": "school needs 20 relief kits", "text_b": "school needs 20 relief kits"})
    for _index in range(10):
        pairs.append({"label": "distinct", "same_village": True, "hours_apart": 12, "quantity_a": 20, "quantity_b": 20, "text_a": "school needs 20 relief kits", "text_b": "20 relief kits needed at the school"})
    for _index in range(10):
        pairs.append({"label": "distinct", "same_village": True, "hours_apart": 1, "quantity_a": 10, "quantity_b": 10, "text_a": "school shelter needs 10 relief kits", "text_b": "school clinic needs 10 relief kits"})
    for _index in range(10):
        pairs.append({"label": "same", "same_village": True, "hours_apart": 1, "quantity_a": 10, "quantity_b": 10, "text_a": "please send 10 relief kits to the school", "text_b": "school is short by 10 relief kits"})
    return pairs


def _extraction_messages() -> list[dict]:
    path = ROOT / "benchmark" / "datasets" / "extraction_heldout_v2.json"
    return json.loads(path.read_text())


def _category_set(result: dict) -> set[str]:
    return {need["category"] for need in result["needs"]}


def _score_extraction(messages, villages):
    settings = get_settings()
    hits = {"village": 0, "safety": 0, "kit_quantity": 0, "need_category": 0, "urgency": 0}
    rows = []
    failures = 0
    latencies = []
    for item in messages:
        started = time.perf_counter()
        result = extract_message(item["text"], villages, settings=settings)
        latencies.append(int((time.perf_counter() - started) * 1000))
        time.sleep(0.2)
        if result["status"] == "extraction_failed":
            failures += 1
            rows.append(
                {
                    "text": item["text"],
                    "status": result["status"],
                    "extractor": result["extractor"],
                    "reported_kits": result["reported_kit_quantity"],
                    "village": None,
                    "safety": result["safety_status"],
                    "categories": [],
                    "error": result["extraction_error"],
                    "latency_ms": latencies[-1],
                    "excluded": "rate_limit" if result["extraction_error"] and "rate limit" in result["extraction_error"].lower() else "parse_failure",
                }
            )
            continue
        village_name = None
        if result["village_id"] is not None:
            village_name = next(name for village_id, name in villages if village_id == result["village_id"])
        village_ok = village_name == item["village"]
        safety_ok = result["safety_status"] == item["safety"]
        kits_ok = result["reported_kit_quantity"] == item["kits"]
        category_ok = _category_set(result) == set(item["categories"])
        urgency_ok = result["urgency"] == item["urgency"]
        hits["village"] += int(village_ok)
        hits["safety"] += int(safety_ok)
        hits["kit_quantity"] += int(kits_ok)
        hits["need_category"] += int(category_ok)
        hits["urgency"] += int(urgency_ok)
        rows.append(
            {
                "text": item["text"],
                "status": result["status"],
                "extractor": result["extractor"],
                "reported_kits": result["reported_kit_quantity"],
                "village": village_name,
                "safety": result["safety_status"],
                "categories": sorted(_category_set(result)),
                "error": result["extraction_error"],
                "latency_ms": latencies[-1],
            }
        )
    scored = len(messages) - sum(1 for row in rows if row.get("excluded") == "rate_limit")
    accuracy = {field: coverage_ratio(count, scored) for field, count in hits.items()} if scored else None
    return accuracy, rows, failures, latencies, scored


def main() -> None:
    RESULTS.mkdir(parents=True, exist_ok=True)
    git_revision = _git_revision()
    records = []
    details = []
    strategies = ("first_come_first_served", "proportional", "urgency_greedy", "optimisation")
    named = {
        "balanced-01": (1101, _named_balanced),
        "shortage-01": (1102, _named_shortage),
    }
    for scenario_id, (seed, builder) in named.items():
        problem, order = builder()
        for strategy in strategies:
            metrics = _run_strategy(problem, order, strategy, None)
            records.append(_allocation_record(scenario_id, seed, strategy, git_revision, metrics))
            details.append(_detail(scenario_id, seed, strategy, metrics))
    original, order = _named_balanced()
    closed_arcs = tuple(arc for arc in original.arcs if arc.village_id != "b1-v3")
    revised = SolveInput(original.villages, original.warehouses, closed_arcs, original.fairness_k, original.weights, 2)
    for strategy in strategies:
        before = _run_strategy(original, order, strategy, None)
        started = time.perf_counter()
        after = _run_strategy(revised, order, strategy, 0)
        replanning = max(int((time.perf_counter() - started) * 1000), 1)
        after["replanning_runtime_ms"] = replanning
        records.append(_allocation_record("closure-01-original", 1103, strategy, git_revision, before))
        records.append(_allocation_record("closure-01", 1103, strategy, git_revision, after))
        details.append(_detail("closure-01-original", 1103, strategy, before))
        details.append(_detail("closure-01", 1103, strategy, after))
    for index in range(1, 51):
        problem, order = _suite_case(index)
        for strategy in strategies:
            metrics = _run_strategy(problem, order, strategy, None)
            records.append(_allocation_record(f"suite-{index:02d}", 4000 + index, strategy, git_revision, metrics))
            details.append(_detail(f"suite-{index:02d}", 4000 + index, strategy, metrics))
    duplicate_core = _duplicate_score(_duplicate_pairs())
    duplicate_extended = _duplicate_score(_extended_duplicate_pairs())
    duplicate_heldout = _duplicate_score(_hundred_pairs())
    records.append(
        {
            "record_type": "duplicates",
            "scenario_id": "duplicates-01",
            "seed": 1105,
            "data_origin": "synthetic",
            "git_revision": git_revision,
            "precision": duplicate_heldout["precision"],
            "recall": duplicate_heldout["recall"],
            "f1": duplicate_heldout["f1"],
        }
    )
    villages = [
        (__import__("uuid").UUID(int=1), "Synthetic Ratnapur"),
        (__import__("uuid").UUID(int=2), "Synthetic Kharodpur"),
        (__import__("uuid").UUID(int=3), "Synthetic Belpadia"),
        (__import__("uuid").UUID(int=4), "Synthetic Danpur"),
    ]
    extraction_error = None
    extraction_payload = None
    try:
        accuracy, rows, failures, latencies, scored = _score_extraction(_extraction_messages(), villages)
        extraction_payload = None
        if accuracy is not None:
            extraction_payload = {
                "record_type": "extraction",
                "scenario_id": "extraction-01",
                "seed": 1104,
                "data_origin": "synthetic",
                "git_revision": git_revision,
                "field_accuracy": accuracy,
            }
            records.append(extraction_payload)
        extraction_detail = {
            "sample_size": scored,
            "attempted": len(rows),
            "failures": failures,
            "latency_ms": latencies,
            "rows": rows,
            "field_accuracy": accuracy,
            "provider": get_settings().ai_provider or "auto",
            "model": get_settings().gemini_model,
        }
    except Exception as exc:
        extraction_error = str(exc)[:500]
        extraction_detail = {"sample_size": 0, "error": extraction_error}
    payload = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "git_revision": git_revision,
        "data_origin": "synthetic",
        "ortools": __import__("ortools").__version__,
        "records": records,
        "details": details,
        "duplicate_counts": {"legacy_core": duplicate_core, "legacy_extended": duplicate_extended, "heldout_100": duplicate_heldout},
        "extraction": extraction_detail,
        "extraction_error": extraction_error,
        "limitations": (
            "Synthetic scenarios only. Baselines use solver_status feasible when hard constraints hold; "
            "they are not CP-SAT proofs. Fairness does not override critical unmet demand. "
            "Duplicate token overlap is lexical, not a multilingual embedding. "
            "Extraction accuracy is conditional on calls that were not rate-limited. "
            "Rate-limited messages are not scored as zeros and are not production accuracy."
        ),
    }
    (RESULTS / "benchmarks.json").write_text(json.dumps(payload, indent=2))
    print(f"records={len(records)} extraction_error={extraction_error}")
    if extraction_payload:
        print("field_accuracy", json.dumps(extraction_payload["field_accuracy"]))
    print("duplicates", json.dumps(duplicate_core))


if __name__ == "__main__":
    main()
