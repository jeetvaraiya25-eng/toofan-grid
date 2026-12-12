"""Read benchmark files written by benchmark/run_benchmarks.py. Missing files stay not_run."""

import json
from pathlib import Path

from app.errors import ApiError

DOCUMENTED = (
    "balanced-01",
    "shortage-01",
    "closure-01",
    "closure-01-original",
    "extraction-01",
    "duplicates-01",
)
STRATEGIES = ("first_come_first_served", "proportional", "urgency_greedy", "optimisation")


def results_path() -> Path:
    return Path(__file__).resolve().parents[3] / "benchmark" / "results" / "benchmarks.json"


def _load() -> dict | None:
    path = results_path()
    if not path.exists():
        return None
    payload = json.loads(path.read_text())
    if not payload.get("records"):
        return None
    return payload


def _public_record(record: dict) -> dict:
    if record["record_type"] == "allocation":
        keys = (
            "record_type",
            "scenario_id",
            "seed",
            "strategy",
            "data_origin",
            "git_revision",
            "solver_status",
            "critical_demand_coverage_ratio",
            "total_demand_coverage_ratio",
            "worst_served_village_coverage_ratio",
            "fairness_shortfall_kits",
            "estimated_travel_time_min",
            "constraint_violation_count",
            "replanning_runtime_ms",
        )
    elif record["record_type"] == "extraction":
        keys = ("record_type", "scenario_id", "seed", "data_origin", "git_revision", "field_accuracy")
    else:
        keys = ("record_type", "scenario_id", "seed", "data_origin", "git_revision", "precision", "recall", "f1")
    return {key: record[key] for key in keys}


def _note(payload: dict, fallback: str) -> str:
    note = payload.get("limitations") or fallback
    extra = results_path().parent / "benchmarks-2026-12-13-proportional-order.json"
    if extra.exists():
        note += (
            " A later 50-scenario file, benchmarks-2026-12-13-proportional-order.json, "
            "uses descending Hamilton order and does not replace these rows."
        )
    return note


def revised_results_path() -> Path:
    return results_path().parent / "benchmarks-2026-12-13-proportional-order.json"


def _read_json(path: Path) -> dict | None:
    try:
        payload = json.loads(path.read_text())
    except (OSError, UnicodeError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def _proportional_allocated_kits(payload: dict | None) -> int | None:
    """Suite total from a stored file. Missing or unreadable evidence stays null."""
    if payload is None:
        return None
    details = payload.get("details")
    if isinstance(details, list):
        total = 0
        found = False
        for row in details:
            if not isinstance(row, dict):
                return None
            if row.get("strategy") != "proportional" or not str(row.get("scenario_id", "")).startswith("suite-"):
                continue
            kits = row.get("allocated_kits")
            if isinstance(kits, bool) or not isinstance(kits, int):
                return None
            total += kits
            found = True
        return total if found else None
    strategies = payload.get("strategies")
    if isinstance(strategies, dict):
        row = strategies.get("proportional")
        if isinstance(row, list) and row and isinstance(row[0], int) and not isinstance(row[0], bool):
            return row[0]
    return None


def _revised_suite() -> dict:
    historical_path = results_path()
    revised_path = revised_results_path()
    historical = _proportional_allocated_kits(_read_json(historical_path)) if historical_path.exists() else None
    revised = _proportional_allocated_kits(_read_json(revised_path)) if revised_path.exists() else None
    return {
        "file": "benchmark/results/benchmarks-2026-12-13-proportional-order.json" if revised is not None else None,
        "proportional_allocated_kits": revised,
        "historical_proportional_allocated_kits": historical,
        "replaces_historical_rows": False,
    }


def index() -> dict:
    payload = _load()
    if payload is None:
        return {
            "status": "not_run",
            "results_present": False,
            "git_revision": None,
            "strategies": list(STRATEGIES),
            "generated_at": None,
            "revised_suite": _revised_suite(),
            "note": "No benchmark has been executed. This response is not a result.",
        }
    return {
        "status": "available",
        "results_present": True,
        "git_revision": payload.get("git_revision"),
        "strategies": list(STRATEGIES),
        "generated_at": payload.get("generated_at"),
        "revised_suite": _revised_suite(),
        "note": _note(payload, "Stored synthetic benchmark results."),
    }


def results() -> dict:
    payload = _load()
    if payload is None:
        return {"status": "not_run", "results": None, "note": "No benchmark results are stored."}
    return {
        "status": "available",
        "results": [_public_record(record) for record in payload["records"]],
        "note": _note(payload, "Stored synthetic benchmark results."),
    }


def comparisons() -> dict:
    payload = _load()
    if payload is None:
        return {"status": "not_run", "comparisons": None, "note": "No benchmark comparison has been stored."}
    rows = [_public_record(record) for record in payload["records"] if record["record_type"] == "allocation"]
    return {
        "status": "available",
        "comparisons": rows,
        "note": _note(
            payload,
            "Allocation strategy rows from the stored synthetic run. A missing metric is null, not zero.",
        ),
    }


def scenario(scenario_id: str) -> dict:
    known = set(DOCUMENTED)
    payload = _load()
    if payload is not None:
        known.update(record["scenario_id"] for record in payload["records"])
    if scenario_id not in known:
        raise ApiError(404, "not_found", "Benchmark scenario was not found.")
    if payload is None:
        return {"scenario_id": scenario_id, "status": "not_run", "metrics": None, "note": "This scenario has not been run."}
    matches = [record for record in payload["records"] if record["scenario_id"] == scenario_id]
    if not matches:
        error = payload.get("extraction_error") if scenario_id == "extraction-01" else None
        return {
            "scenario_id": scenario_id,
            "status": "failed" if error else "not_run",
            "metrics": None,
            "note": error or "This scenario has not been run.",
        }
    chosen = next((record for record in matches if record.get("strategy") == "optimisation"), matches[0])
    return {
        "scenario_id": scenario_id,
        "status": "available",
        "metrics": _public_record(chosen),
        "note": "One stored synthetic record. Other strategies for this scenario are in the results list.",
    }
