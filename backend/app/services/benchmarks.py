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


_UNREADABLE = "Stored benchmark evidence could not be read. This response is not a result."


def _read_json(path: Path) -> dict | None:
    try:
        payload = json.loads(path.read_text())
    except (OSError, UnicodeError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def _stored_results() -> tuple[dict | None, str]:
    """Load historical result rows. A bad file is unavailable, not an exception."""
    path = results_path()
    try:
        exists = path.exists()
    except OSError:
        return None, "unreadable"
    if not exists:
        return None, "missing"
    payload = _read_json(path)
    if payload is None:
        return None, "unreadable"
    records = payload.get("records")
    if not records:
        return None, "missing"
    if not isinstance(records, list) or not all(isinstance(row, dict) for row in records):
        return None, "unreadable"
    if any(_public_record(row) is None for row in records):
        return None, "unreadable"
    return payload, "available"


def _public_record(record: dict) -> dict | None:
    try:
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
    except (KeyError, TypeError):
        return None


def _note(payload: dict, fallback: str) -> str:
    note = payload.get("limitations") or fallback
    if not isinstance(note, str):
        note = fallback
    try:
        extra_exists = revised_results_path().exists()
    except OSError:
        extra_exists = False
    if extra_exists:
        note += (
            " A later 50-scenario file, benchmarks-2026-12-13-proportional-order.json, "
            "uses descending Hamilton order and does not replace these rows."
        )
    return note


def revised_results_path() -> Path:
    return results_path().parent / "benchmarks-2026-12-13-proportional-order.json"


def _allocation_quantity(value: object) -> int | None:
    """A stored kit count is a non-negative integer. Invalid evidence stays null."""
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        return None
    return value


def _proportional_allocated_kits(payload: dict | None) -> int | None:
    """Suite total from a stored file. Missing or invalid evidence stays null."""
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
            kits = _allocation_quantity(row.get("allocated_kits"))
            if kits is None:
                return None
            total += kits
            found = True
        return total if found else None
    strategies = payload.get("strategies")
    if isinstance(strategies, dict):
        row = strategies.get("proportional")
        if isinstance(row, list) and row:
            return _allocation_quantity(row[0])
    return None


def _kits_at(path: Path) -> int | None:
    try:
        exists = path.exists()
    except OSError:
        return None
    if not exists:
        return None
    return _proportional_allocated_kits(_read_json(path))


def _revised_suite() -> dict:
    revised = _kits_at(revised_results_path())
    return {
        "file": "benchmark/results/benchmarks-2026-12-13-proportional-order.json" if revised is not None else None,
        "proportional_allocated_kits": revised,
        "historical_proportional_allocated_kits": _kits_at(results_path()),
        "replaces_historical_rows": False,
    }


def _closed(status: str, note: str) -> dict:
    return {"status": status, "note": note}


def index() -> dict:
    payload, state = _stored_results()
    if payload is None:
        failed = state == "unreadable"
        return {
            "status": "failed" if failed else "not_run",
            "results_present": False,
            "git_revision": None,
            "strategies": list(STRATEGIES),
            "generated_at": None,
            "revised_suite": _revised_suite(),
            "note": _UNREADABLE if failed else "No benchmark has been executed. This response is not a result.",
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
    payload, state = _stored_results()
    if payload is None:
        failed = state == "unreadable"
        body = _closed("failed" if failed else "not_run", _UNREADABLE if failed else "No benchmark results are stored.")
        body["results"] = None
        return body
    published = []
    for record in payload["records"]:
        row = _public_record(record)
        if row is None:
            body = _closed("failed", _UNREADABLE)
            body["results"] = None
            return body
        published.append(row)
    return {
        "status": "available",
        "results": published,
        "note": _note(payload, "Stored synthetic benchmark results."),
    }


def comparisons() -> dict:
    payload, state = _stored_results()
    if payload is None:
        failed = state == "unreadable"
        body = _closed(
            "failed" if failed else "not_run",
            _UNREADABLE if failed else "No benchmark comparison has been stored.",
        )
        body["comparisons"] = None
        return body
    rows = []
    for record in payload["records"]:
        if record.get("record_type") != "allocation":
            continue
        row = _public_record(record)
        if row is None:
            body = _closed("failed", _UNREADABLE)
            body["comparisons"] = None
            return body
        rows.append(row)
    return {
        "status": "available",
        "comparisons": rows,
        "note": _note(
            payload,
            "Allocation strategy rows from the stored synthetic run. A missing metric is null, not zero.",
        ),
    }


def scenario(scenario_id: str) -> dict:
    payload, state = _stored_results()
    known = set(DOCUMENTED)
    if payload is not None:
        known.update(
            record["scenario_id"]
            for record in payload["records"]
            if isinstance(record.get("scenario_id"), str) and record["scenario_id"]
        )
    if scenario_id not in known:
        raise ApiError(404, "not_found", "Benchmark scenario was not found.")
    if payload is None:
        failed = state == "unreadable"
        return {
            "scenario_id": scenario_id,
            "status": "failed" if failed else "not_run",
            "metrics": None,
            "note": _UNREADABLE if failed else "This scenario has not been run.",
        }
    matches = [record for record in payload["records"] if record.get("scenario_id") == scenario_id]
    if not matches:
        error = payload.get("extraction_error") if scenario_id == "extraction-01" else None
        note = error if isinstance(error, str) and error else "This scenario has not been run."
        return {
            "scenario_id": scenario_id,
            "status": "failed" if isinstance(error, str) and error else "not_run",
            "metrics": None,
            "note": note,
        }
    chosen = next((record for record in matches if record.get("strategy") == "optimisation"), matches[0])
    metrics = _public_record(chosen)
    if metrics is None:
        return {"scenario_id": scenario_id, "status": "failed", "metrics": None, "note": _UNREADABLE}
    return {
        "scenario_id": scenario_id,
        "status": "available",
        "metrics": metrics,
        "note": "One stored synthetic record. Other strategies for this scenario are in the results list.",
    }
