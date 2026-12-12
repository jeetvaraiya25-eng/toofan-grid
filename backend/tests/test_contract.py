"""Compare the live read API with the shared OpenAPI contract.

Unimplemented operations are absent from the running schema. That absence is
not claimed as compliance.
"""

from pathlib import Path

import yaml
from openapi_spec_validator import validate

from app.seed import BELPADIA_ID, PURI_WAREHOUSE_ID, RATNAPUR_ID
from tests.conftest import AUTH

CONTRACT = Path(__file__).resolve().parents[2] / "docs" / "openapi.yaml"

IMPLEMENTED = {
    "/health": "Health",
    "/ready": "Ready",
    "/api/v1/public/overview": "PublicOverview",
    "/api/v1/integrations": "IntegrationList",
    "/api/v1/dashboard/summary": "DashboardSummary",
    "/api/v1/disaster-events/active": "DisasterEventEnvelope",
    "/api/v1/dashboard/village-statistics": "VillageStatistics",
    "/api/v1/dashboard/resources": "DashboardResources",
    "/api/v1/dashboard/activity": "AuditPage",
    "/api/v1/villages": "VillagePage",
    "/api/v1/villages/{village_id}": "VillageDetail",
    "/api/v1/villages/{village_id}/reports": "ExtractedReportPage",
    "/api/v1/villages/{village_id}/demand": "VillageDemand",
    "/api/v1/verification-queue": "VerificationQueue",
    "/api/v1/verification-priorities": "VerificationPriorities",
    "/api/v1/road-network": "RoadNetwork",
    "/api/v1/warehouses": "WarehousePage",
    "/api/v1/warehouses/{warehouse_id}": "Warehouse",
    "/api/v1/warehouses/{warehouse_id}/inventory": "Warehouse",
    "/api/v1/warehouses/{warehouse_id}/fleet": "Warehouse",
    "/api/v1/demand/verified": "VerifiedDemand",
    "/api/v1/allocation-parameters": "AllocationParameterInfo",
    "/api/v1/allocation-runs": "AllocationRunPage",
    "/api/v1/allocation-runs/{run_id}": "AllocationRun",
    "/api/v1/allocation-runs/{run_id}/explanation": "AllocationExplanation",
    "/api/v1/allocation-runs/{run_id}/bottlenecks": "AllocationBottlenecks",
    "/api/v1/allocation-runs/{run_id}/counterfactuals": "AllocationCounterfactuals",
    "/api/v1/allocation-runs/{run_id}/certificate": "AllocationCertificate",
    "/api/v1/allocation-runs/{run_id}/approval": "AllocationRun",
    "/api/v1/allocation-runs/{run_id}/revisions": "AllocationRun",
    "/api/v1/allocation-comparisons": "AllocationComparison",
    "/api/v1/disruptions/road-closures": "Disruption",
    "/api/v1/disruptions/road-reopens": "Disruption",
    "/api/v1/disruptions/inventory-simulations": "Disruption",
    "/api/v1/disruptions": "DisruptionPage",
    "/api/v1/audit-events": "AuditPage",
    "/api/v1/messages/simulations": "SimulationResponse",
    "/api/v1/webhooks/twilio/sms": "ErrorResponse",
    "/api/v1/webhooks/exotel/sms": "ErrorResponse",
    "/api/v1/webhooks/android-sms/sms": "AndroidSmsAck",
    "/api/v1/messages": "MessagePage",
    "/api/v1/messages/{message_id}": "IncomingMessage",
    "/api/v1/extracted-reports": "ExtractedReportPage",
    "/api/v1/extracted-reports/{report_id}": "ExtractedReport",
    "/api/v1/extracted-reports/{report_id}/reviews": "ReviewResponse",
    "/api/v1/duplicate-candidates": "DuplicatePage",
    "/api/v1/duplicate-candidates/{candidate_id}/decisions": "DuplicateCandidate",
    "/api/v1/benchmarks": "BenchmarkIndex",
    "/api/v1/benchmarks/results": "BenchmarkResults",
    "/api/v1/benchmarks/comparisons": "BenchmarkComparisons",
    "/api/v1/benchmarks/scenarios/{scenario_id}": "BenchmarkScenario",
}


def _resolve(spec, schema):
    if "$ref" in schema:
        name = schema["$ref"].rsplit("/", 1)[-1]
        return spec["components"]["schemas"][name]
    return schema


def _assert_shape(spec, schema, payload, path):
    schema = _resolve(spec, schema)
    if "const" in schema:
        assert payload == schema["const"], path
        return
    if "enum" in schema:
        assert payload in schema["enum"], path
        return
    if "oneOf" in schema:
        if payload is None and any(item.get("type") == "null" for item in schema["oneOf"]):
            return
        branches = [item for item in schema["oneOf"] if item.get("type") != "null"]
        if len(branches) == 1:
            _assert_shape(spec, branches[0], payload, path)
            return
        for branch in branches:
            resolved = _resolve(spec, branch)
            record_type = resolved.get("properties", {}).get("record_type", {}).get("const")
            if isinstance(payload, dict) and record_type == payload.get("record_type"):
                _assert_shape(spec, resolved, payload, path)
                return
        raise AssertionError(path)
    if schema.get("type") == "array":
        assert isinstance(payload, list), path
        for index, item in enumerate(payload):
            _assert_shape(spec, schema["items"], item, f"{path}[{index}]")
        return
    if schema.get("format") == "date-time":
        assert isinstance(payload, str) and payload.endswith("Z"), path
        return
    if schema.get("format") == "uuid":
        assert isinstance(payload, str), path
        return
    if schema.get("type") == "object" or "properties" in schema:
        assert isinstance(payload, dict), path
        properties = schema.get("properties", {})
        required = set(schema.get("required", []))
        assert required <= set(payload), path
        if schema.get("additionalProperties") is False:
            assert set(payload) <= set(properties), path
        for key, value in payload.items():
            if key in properties and value is not None:
                _assert_shape(spec, properties[key], value, f"{path}.{key}")
            elif key in properties and value is None:
                _assert_shape(spec, properties[key], value, f"{path}.{key}")
        return


def test_contract_file_is_valid_openapi():
    spec = yaml.safe_load(CONTRACT.read_text())
    validate(spec)
    missing = []

    def walk(node):
        if isinstance(node, dict):
            ref = node.get("$ref")
            if isinstance(ref, str) and ref.startswith("#/components/schemas/"):
                name = ref.rsplit("/", 1)[-1]
                if name not in spec["components"]["schemas"]:
                    missing.append(name)
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(spec)
    assert missing == []
    assert "/api/v1/allocation-runs" in spec["paths"]


def test_running_schema_lists_only_implemented_routes(seeded):
    live = seeded.get("/openapi.json").json()
    assert set(live["paths"]) == set(IMPLEMENTED)


def test_live_payloads_match_contract_required_fields(seeded):
    spec = yaml.safe_load(CONTRACT.read_text())
    calls = {
        "/health": seeded.get("/health"),
        "/ready": seeded.get("/ready"),
        "/api/v1/public/overview": seeded.get("/api/v1/public/overview"),
        "/api/v1/integrations": seeded.get("/api/v1/integrations", headers=AUTH),
        "/api/v1/dashboard/summary": seeded.get("/api/v1/dashboard/summary", headers=AUTH),
        "/api/v1/disaster-events/active": seeded.get("/api/v1/disaster-events/active", headers=AUTH),
        "/api/v1/dashboard/village-statistics": seeded.get(
            "/api/v1/dashboard/village-statistics", headers=AUTH
        ),
        "/api/v1/dashboard/resources": seeded.get("/api/v1/dashboard/resources", headers=AUTH),
        "/api/v1/dashboard/activity": seeded.get("/api/v1/dashboard/activity", headers=AUTH),
        "/api/v1/villages": seeded.get("/api/v1/villages", headers=AUTH),
        "/api/v1/villages/{village_id}": seeded.get(f"/api/v1/villages/{RATNAPUR_ID}", headers=AUTH),
        "/api/v1/villages/{village_id}/reports": seeded.get(
            f"/api/v1/villages/{RATNAPUR_ID}/reports", headers=AUTH
        ),
        "/api/v1/villages/{village_id}/demand": seeded.get(
            f"/api/v1/villages/{BELPADIA_ID}/demand", headers=AUTH
        ),
        "/api/v1/verification-queue": seeded.get("/api/v1/verification-queue", headers=AUTH),
        "/api/v1/road-network": seeded.get("/api/v1/road-network", headers=AUTH),
        "/api/v1/warehouses": seeded.get("/api/v1/warehouses", headers=AUTH),
        "/api/v1/warehouses/{warehouse_id}": seeded.get(
            f"/api/v1/warehouses/{PURI_WAREHOUSE_ID}", headers=AUTH
        ),
        "/api/v1/demand/verified": seeded.get("/api/v1/demand/verified", headers=AUTH),
        "/api/v1/allocation-parameters": seeded.get("/api/v1/allocation-parameters", headers=AUTH),
        "/api/v1/allocation-runs": seeded.get("/api/v1/allocation-runs", headers=AUTH),
        "/api/v1/disruptions": seeded.get("/api/v1/disruptions", headers=AUTH),
        "/api/v1/audit-events": seeded.get("/api/v1/audit-events", headers=AUTH),
        "/api/v1/messages": seeded.get("/api/v1/messages", headers=AUTH),
        "/api/v1/extracted-reports": seeded.get("/api/v1/extracted-reports", headers=AUTH),
        "/api/v1/duplicate-candidates": seeded.get("/api/v1/duplicate-candidates", headers=AUTH),
        "/api/v1/benchmarks": seeded.get("/api/v1/benchmarks", headers=AUTH),
        "/api/v1/benchmarks/results": seeded.get("/api/v1/benchmarks/results", headers=AUTH),
        "/api/v1/benchmarks/comparisons": seeded.get("/api/v1/benchmarks/comparisons", headers=AUTH),
        "/api/v1/benchmarks/scenarios/{scenario_id}": seeded.get(
            "/api/v1/benchmarks/scenarios/shortage-01", headers=AUTH
        ),
    }
    for path, response in calls.items():
        assert response.status_code == 200, path
        schema = spec["components"]["schemas"][IMPLEMENTED[path]]
        _assert_shape(spec, schema, response.json(), path)
