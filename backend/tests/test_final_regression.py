"""Regressions for the seven findings that remained after 741aa2b."""

import hashlib
import hmac
import json
import threading
import time
from uuid import uuid4

from app.intelligence.deterministic import parse_explicit
from app.intelligence.extract import _clean_model
from app.seed import DANPUR_ID, EVENT_ID
from app.services.insight import _delta_rank
from tests.conftest import AUTH


def _post(client, path, **body):
    return client.post(
        "/api/v1/" + path,
        headers={**AUTH, "Idempotency-Key": str(uuid4())},
        json=body,
    )


def test_sensitive_messages_are_not_sent_to_a_model(seeded, monkeypatch):
    from app.intelligence.extract import extract_message as original

    seen = []

    def watch(text, villages, settings=None, provider=None):
        seen.append(text)
        return original(text, villages, settings=settings, provider=provider)

    monkeypatch.setattr("app.messaging.ingest.extract_message", watch)
    samples = [
        "Your OTP is 482193",
        "Your OTP is 482193. Contact help desk",
        "Your OTP is 482193. Synthetic Danpur needs 4 relief kits",
    ]
    for text in samples:
        response = _post(seeded, "messages/simulations", disaster_event_id=str(EVENT_ID), raw_text=text)
        assert response.status_code == 201, response.text
        report = response.json()["extracted_report"]
        assert report["reported_kit_quantity"] == 0
        assert report["status"] == "needs_review"
        assert "482193" not in report["evidence_summary"]
        assert text not in report["evidence_summary"]
    assert seen == []
    relief = _post(
        seeded,
        "messages/simulations",
        disaster_event_id=str(EVENT_ID),
        raw_text="Synthetic Danpur needs 4 relief kits",
    )
    assert relief.status_code == 201
    assert relief.json()["extracted_report"]["reported_kit_quantity"] == 4
    assert seen == ["Synthetic Danpur needs 4 relief kits"]
    audits = seeded.get("/api/v1/audit-events", headers=AUTH).json()
    assert "482193" not in json.dumps(audits)


def test_webhook_inference_does_not_block_health_or_approval(seeded, monkeypatch):
    from app.config import get_settings
    from app.intelligence.extract import extract_message as original

    secret = "gateway-test-secret"
    monkeypatch.setenv("SMS_GATEWAY_SIGNING_KEY", secret)
    get_settings.cache_clear()
    blocked = threading.Event()
    release = threading.Event()

    def slow(text, villages, settings=None, provider=None):
        blocked.set()
        assert release.wait(5)
        return original(text, villages, settings=settings, provider=provider)

    monkeypatch.setattr("app.messaging.ingest.extract_message", slow)
    created = _post(seeded, "allocation-runs", disaster_event_id=str(EVENT_ID), fairness_target_ratio=0.5, actor_label="Audit")
    assert created.status_code == 201, created.text
    body = {
        "deviceId": "device-1",
        "event": "sms:received",
        "id": "slow-envelope",
        "payload": {
            "messageId": "slow-message",
            "message": "Synthetic Danpur needs 4 relief kits",
            "receivedAt": "2026-12-12T10:00:00+00:00",
        },
    }
    raw = json.dumps(body).encode()
    stamp = str(int(time.time()))
    digest = hmac.new(secret.encode(), raw + stamp.encode(), hashlib.sha256).hexdigest()
    outcome = {}

    def deliver():
        outcome["webhook"] = seeded.post(
            "/api/v1/webhooks/android-sms/sms",
            content=raw,
            headers={"X-Timestamp": stamp, "X-Signature": digest, "Content-Type": "application/json"},
        )

    def health():
        outcome["health"] = seeded.get("/health").status_code
        outcome["health_while_blocked"] = not release.is_set()

    def approve():
        outcome["approval"] = _post(
            seeded,
            f"allocation-runs/{created.json()['id']}/approval",
            decision="approve",
            actor_label="Audit",
        ).status_code
        outcome["approval_while_blocked"] = not release.is_set()

    worker = threading.Thread(target=deliver)
    worker.start()
    assert blocked.wait(3)
    side = [threading.Thread(target=health), threading.Thread(target=approve)]
    for thread in side:
        thread.start()
    for thread in side:
        thread.join(3)
    assert outcome.get("health_while_blocked") is True
    assert outcome.get("approval_while_blocked") is True
    assert outcome["health"] == 200
    assert outcome["approval"] == 200
    release.set()
    worker.join(5)
    assert outcome["webhook"].status_code == 200


def test_same_android_message_is_stored_once_when_delivered_twice(seeded, monkeypatch):
    from app.config import get_settings

    secret = "gateway-test-secret"
    monkeypatch.setenv("SMS_GATEWAY_SIGNING_KEY", secret)
    get_settings.cache_clear()
    body = {
        "deviceId": "device-1",
        "event": "sms:received",
        "id": "one-envelope",
        "payload": {
            "messageId": "one-message",
            "message": "Synthetic Belpadia needs 2 relief kits",
            "receivedAt": "2026-12-12T10:00:00+00:00",
        },
    }
    raw = json.dumps(body).encode()
    stamp = str(int(time.time()))
    digest = hmac.new(secret.encode(), raw + stamp.encode(), hashlib.sha256).hexdigest()
    responses = []

    def deliver():
        responses.append(
            seeded.post(
                "/api/v1/webhooks/android-sms/sms",
                content=raw,
                headers={"X-Timestamp": stamp, "X-Signature": digest, "Content-Type": "application/json"},
            )
        )

    threads = [threading.Thread(target=deliver), threading.Thread(target=deliver)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(5)
    assert sorted(response.status_code for response in responses) == [200, 200]
    assert sorted(response.json()["status"] for response in responses) == ["accepted", "replayed"]
    listed = seeded.get("/api/v1/messages?source=android_sms", headers=AUTH).json()
    assert listed["page"]["total"] == 1


def test_latest_approved_operational_run_follows_approved_at(seeded):
    def create():
        response = _post(seeded, "allocation-runs", disaster_event_id=str(EVENT_ID), fairness_target_ratio=0.5, actor_label="Audit")
        assert response.status_code == 201, response.text
        body = response.json()
        assert body["objective_value_exact"] == (None if body["objective_value"] is None else str(body["objective_value"]))
        return body["id"]

    def approve(run_id):
        response = _post(seeded, f"allocation-runs/{run_id}/approval", decision="approve", actor_label="Audit")
        assert response.status_code == 200, response.text
        assert response.json()["approval_means_delivery"] is False

    def selected():
        public = seeded.get("/api/v1/public/overview").json()["latest_allocation"]["id"]
        dashboard = seeded.get("/api/v1/dashboard/summary", headers=AUTH).json()["latest_allocation_run_id"]
        assert public == dashboard
        return public

    first, second = create(), create()
    approve(first)
    approve(second)
    assert selected() == second
    third, fourth = create(), create()
    approve(fourth)
    approve(third)
    assert selected() == third


def test_report_corrected_audit_events_can_be_filtered(seeded):
    created = _post(
        seeded,
        "messages/simulations",
        disaster_event_id=str(EVENT_ID),
        raw_text="HELP | VILLAGE=Synthetic Danpur | KITS=4",
    )
    report_id = created.json()["extracted_report"]["id"]
    verified = _post(
        seeded,
        f"extracted-reports/{report_id}/reviews",
        decision="verify",
        village_id=str(DANPUR_ID),
        safety_status="unknown",
        urgency="low",
        verified_kit_quantity=4,
        reviewer_label="Audit",
    )
    assert verified.status_code == 200, verified.text
    corrected = _post(
        seeded,
        f"extracted-reports/{report_id}/reviews",
        decision="correct",
        verified_kit_quantity=3,
        reviewer_label="Audit",
    )
    assert corrected.status_code == 200, corrected.text
    filtered = seeded.get("/api/v1/audit-events?event_type=report_corrected", headers=AUTH)
    assert filtered.status_code == 200, filtered.text
    rows = filtered.json()["data"]
    assert rows
    assert all(row["event_type"] == "report_corrected" for row in rows)


def test_clause_aware_quantities_keep_requests_and_drop_negation():
    villages = [(DANPUR_ID, "Synthetic Danpur")]
    payload = {
        "language": "english",
        "village_name": "Synthetic Danpur",
        "safety_status": "safe",
        "urgency": "high",
        "reported_kit_quantity": 77,
        "needs": [],
        "evidence_summary": "model",
    }
    cases = {
        "Need 5 relief kits, no water": (5, "unknown"),
        "5 relief kits delivered": (0, "unknown"),
        "୫ କିଟ ଦରକାର ନାହିଁ": (0, "unknown"),
        "We are not safe. Need 5 relief kits": (5, "unknown"),
        "5 relief kits are not needed": (0, "unknown"),
        "5 किट नहीं चाहिए": (0, "unknown"),
        "1.5 relief kits": (0, "unknown"),
    }
    for text, expected in cases.items():
        cleaned = _clean_model(text, payload, villages, "gemini")
        assert (cleaned["reported_kit_quantity"], cleaned["safety_status"]) == expected, text
    assert parse_explicit("Need 5 relief kits, no water", villages)["reported_kit_quantity"] == 5
    assert parse_explicit("5 relief kits delivered", villages) is None
    assert parse_explicit("୫ କିଟ ଦରକାର ନାହିଁ", villages) is None


def test_native_digits_request_kits_and_hindi_delivery_does_not():
    from app.intelligence.extract import _explicit_kits

    hindi = parse_explicit("५ किट चाहिए", [])
    odia = parse_explicit("୫ କିଟ ଦରକାର", [])
    assert hindi["reported_kit_quantity"] == 5
    assert odia["reported_kit_quantity"] == 5
    assert hindi["needs"][0]["evidence"] == "५ किट"
    assert odia["needs"][0]["evidence"] == "୫ କିଟ"
    assert parse_explicit("5 किट भेज दिए", []) is None
    assert _explicit_kits("५ किट चाहिए")[0] == 5
    assert _explicit_kits("୫ କିଟ ଦରକାର")[0] == 5
    assert _explicit_kits("5 किट भेज दिए") is None


def test_benchmark_counts_follow_the_stored_files(tmp_path, monkeypatch):
    from app.services import benchmarks

    historical = tmp_path / "benchmarks.json"
    revised = tmp_path / "revised.json"
    monkeypatch.setattr(benchmarks, "results_path", lambda: historical)
    monkeypatch.setattr(benchmarks, "revised_results_path", lambda: revised)

    def body():
        return benchmarks._revised_suite()

    missing = body()
    assert missing["historical_proportional_allocated_kits"] is None
    assert missing["proportional_allocated_kits"] is None
    historical.write_text(
        json.dumps(
            {
                "details": [
                    {"strategy": "proportional", "scenario_id": "suite-01", "allocated_kits": 897}
                ]
            }
        )
    )
    historical_only = body()
    assert historical_only["historical_proportional_allocated_kits"] == 897
    assert historical_only["proportional_allocated_kits"] is None
    historical.unlink()
    revised.write_text(json.dumps({"strategies": {"proportional": [1183]}}))
    revised_only = body()
    assert revised_only["historical_proportional_allocated_kits"] is None
    assert revised_only["proportional_allocated_kits"] == 1183
    historical.write_text(
        json.dumps(
            {
                "details": [
                    {"strategy": "proportional", "scenario_id": "suite-01", "allocated_kits": 897}
                ]
            }
        )
    )
    both = body()
    assert both["historical_proportional_allocated_kits"] == 897
    assert both["proportional_allocated_kits"] == 1183
    assert both["replaces_historical_rows"] is False
    historical.write_text("{")
    revised.write_text("not-json")
    broken = body()
    assert broken["historical_proportional_allocated_kits"] is None
    assert broken["proportional_allocated_kits"] is None
    assert broken["file"] is None


def test_benchmark_evidence_endpoints_keep_each_file_and_reject_bad_quantities(client, monkeypatch, tmp_path):
    import yaml

    from app.services import benchmarks
    from tests.test_contract import CONTRACT, _assert_shape

    spec = yaml.safe_load(CONTRACT.read_text())
    historical = tmp_path / "benchmarks.json"
    revised = tmp_path / "revised.json"
    monkeypatch.setattr(benchmarks, "results_path", lambda: historical)
    monkeypatch.setattr(benchmarks, "revised_results_path", lambda: revised)
    record = {
        "record_type": "allocation",
        "scenario_id": "shortage-01",
        "seed": 1,
        "strategy": "optimisation",
        "data_origin": "synthetic",
        "git_revision": "synthetic",
        "solver_status": "optimal",
        "critical_demand_coverage_ratio": 1,
        "total_demand_coverage_ratio": 1,
        "worst_served_village_coverage_ratio": 1,
        "fairness_shortfall_kits": 0,
        "estimated_travel_time_min": 1,
        "constraint_violation_count": 0,
        "replanning_runtime_ms": None,
    }
    schemas = {
        "/api/v1/benchmarks": "BenchmarkIndex",
        "/api/v1/benchmarks/results": "BenchmarkResults",
        "/api/v1/benchmarks/comparisons": "BenchmarkComparisons",
        "/api/v1/benchmarks/scenarios/shortage-01": "BenchmarkScenario",
    }

    def write_historical(kits):
        historical.write_text(
            json.dumps(
                {
                    "git_revision": "synthetic",
                    "generated_at": "2026-12-13T00:00:00Z",
                    "records": [record],
                    "details": [
                        {"strategy": "proportional", "scenario_id": "suite-01", "allocated_kits": kits}
                    ],
                }
            )
        )

    def write_revised(value):
        revised.write_text(json.dumps({"strategies": {"proportional": [value]}}))

    def fetch():
        bodies = {}
        for path, name in schemas.items():
            response = client.get(path, headers=AUTH)
            assert response.status_code == 200, (path, response.status_code, response.text)
            body = response.json()
            _assert_shape(spec, {"$ref": f"#/components/schemas/{name}"}, body, path)
            bodies[path] = body
        return bodies

    def suite():
        return fetch()["/api/v1/benchmarks"]["revised_suite"]

    write_historical(42)
    write_revised(99)
    bodies = fetch()
    assert bodies["/api/v1/benchmarks"]["status"] == "available"
    assert bodies["/api/v1/benchmarks"]["revised_suite"]["historical_proportional_allocated_kits"] == 42
    assert bodies["/api/v1/benchmarks"]["revised_suite"]["proportional_allocated_kits"] == 99
    assert bodies["/api/v1/benchmarks/results"]["results"]
    assert bodies["/api/v1/benchmarks/comparisons"]["comparisons"]
    assert bodies["/api/v1/benchmarks/scenarios/shortage-01"]["metrics"]["scenario_id"] == "shortage-01"

    historical.write_text("{")
    write_revised(1183)
    bodies = fetch()
    assert bodies["/api/v1/benchmarks"]["status"] == "failed"
    assert bodies["/api/v1/benchmarks"]["results_present"] is False
    assert bodies["/api/v1/benchmarks"]["revised_suite"]["historical_proportional_allocated_kits"] is None
    assert bodies["/api/v1/benchmarks"]["revised_suite"]["proportional_allocated_kits"] == 1183
    assert bodies["/api/v1/benchmarks/results"]["results"] is None
    assert bodies["/api/v1/benchmarks/comparisons"]["comparisons"] is None
    assert bodies["/api/v1/benchmarks/scenarios/shortage-01"]["metrics"] is None

    historical.unlink()
    body = fetch()["/api/v1/benchmarks"]
    assert body["status"] == "not_run"
    assert body["revised_suite"]["historical_proportional_allocated_kits"] is None
    assert body["revised_suite"]["proportional_allocated_kits"] == 1183

    write_historical(897)
    revised.write_text("not-json")
    body = fetch()["/api/v1/benchmarks"]
    assert body["status"] == "available"
    assert body["revised_suite"]["historical_proportional_allocated_kits"] == 897
    assert body["revised_suite"]["proportional_allocated_kits"] is None
    assert body["revised_suite"]["file"] is None

    revised.unlink()
    counted = suite()
    assert counted["historical_proportional_allocated_kits"] == 897
    assert counted["proportional_allocated_kits"] is None

    historical.unlink()
    body = fetch()["/api/v1/benchmarks"]
    assert body["status"] == "not_run"
    assert body["revised_suite"]["historical_proportional_allocated_kits"] is None
    assert body["revised_suite"]["proportional_allocated_kits"] is None

    historical.write_bytes(b"\xff")
    revised.write_bytes(b"\xff")
    body = fetch()["/api/v1/benchmarks"]
    assert body["status"] == "failed"
    assert body["revised_suite"]["historical_proportional_allocated_kits"] is None
    assert body["revised_suite"]["proportional_allocated_kits"] is None

    write_historical(5)
    for value, expected in ((-3, None), (0, 0), (7, 7)):
        write_revised(value)
        counted = suite()
        assert counted["proportional_allocated_kits"] == expected
        assert counted["historical_proportional_allocated_kits"] == 5
    revised.write_text(json.dumps({"strategies": {}}))
    assert suite()["proportional_allocated_kits"] is None
    revised.write_text(json.dumps({"strategies": {"proportional": ["7"]}}))
    assert suite()["proportional_allocated_kits"] is None
    revised.write_text(json.dumps({"strategies": {"proportional": [True]}}))
    assert suite()["proportional_allocated_kits"] is None
    revised.write_text(json.dumps({"strategies": {"proportional": [1.5]}}))
    assert suite()["proportional_allocated_kits"] is None

    write_revised(11)
    for kits, expected in ((-1, None), (0, 0), (12, 12)):
        write_historical(kits)
        counted = suite()
        assert counted["historical_proportional_allocated_kits"] == expected
        assert counted["proportional_allocated_kits"] == 11
    historical.write_text(
        json.dumps(
            {
                "git_revision": "synthetic",
                "generated_at": "2026-12-13T00:00:00Z",
                "records": [record],
                "details": [{"strategy": "proportional", "scenario_id": "suite-01"}],
            }
        )
    )
    assert suite()["historical_proportional_allocated_kits"] is None
    assert suite()["proportional_allocated_kits"] == 11
    historical.write_text(
        json.dumps(
            {
                "git_revision": "synthetic",
                "generated_at": "2026-12-13T00:00:00Z",
                "records": [record],
                "details": [
                    {"strategy": "proportional", "scenario_id": "suite-01", "allocated_kits": True}
                ],
            }
        )
    )
    assert suite()["historical_proportional_allocated_kits"] is None
    historical.write_text(
        json.dumps(
            {
                "git_revision": "synthetic",
                "generated_at": "2026-12-13T00:00:00Z",
                "records": [record],
                "details": [
                    {"strategy": "proportional", "scenario_id": "suite-01", "allocated_kits": 1.5}
                ],
            }
        )
    )
    assert suite()["historical_proportional_allocated_kits"] is None
    historical.write_text(
        json.dumps(
            {
                "git_revision": "synthetic",
                "generated_at": "2026-12-13T00:00:00Z",
                "records": [record],
                "details": [
                    {"strategy": "proportional", "scenario_id": "suite-01", "allocated_kits": 4},
                    {"strategy": "proportional", "scenario_id": "suite-02", "allocated_kits": -1},
                ],
            }
        )
    )
    assert suite()["historical_proportional_allocated_kits"] is None
    assert suite()["proportional_allocated_kits"] == 11


def test_published_benchmark_endpoint_reads_the_stored_files(client):
    import yaml

    from tests.test_contract import CONTRACT, _assert_shape

    spec = yaml.safe_load(CONTRACT.read_text())
    paths = {
        "/api/v1/benchmarks": "BenchmarkIndex",
        "/api/v1/benchmarks/results": "BenchmarkResults",
        "/api/v1/benchmarks/comparisons": "BenchmarkComparisons",
        "/api/v1/benchmarks/scenarios/shortage-01": "BenchmarkScenario",
    }
    for path, name in paths.items():
        response = client.get(path, headers=AUTH)
        assert response.status_code == 200, (path, response.status_code, response.text)
        _assert_shape(spec, {"$ref": f"#/components/schemas/{name}"}, response.json(), path)
    suite = client.get("/api/v1/benchmarks", headers=AUTH).json()["revised_suite"]
    assert suite["historical_proportional_allocated_kits"] == 897
    assert suite["proportional_allocated_kits"] == 1183
    assert suite["replaces_historical_rows"] is False


def test_published_benchmark_files_keep_their_recorded_totals():
    from app.services.benchmarks import _revised_suite

    suite = _revised_suite()
    assert suite["historical_proportional_allocated_kits"] == 897
    assert suite["proportional_allocated_kits"] == 1183
    assert suite["replaces_historical_rows"] is False


def test_counterfactual_rank_keeps_zero_apart_from_missing():
    ordered = sorted([None, -2, 0, 5], key=_delta_rank)
    assert ordered == [5, 0, -2, None]
