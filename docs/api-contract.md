# API contract

**Status: implemented by the backend, except vendor paths that still return 501.** [openapi.yaml](openapi.yaml) is the machine-readable source of truth for paths, fields, enums, and examples. This document is the human-readable source. They describe the same contract. A mismatch is a defect in the specification, not a choice for the implementer. Exotel stays unimplemented until its payload is verified. Twilio stays closed without credentials.

The frontend may generate types from the OpenAPI file. It must not invent endpoints. Cursor must not add frontend TypeScript.

## Conventions

### Base and version

Product routes use the prefix `/api/v1`. `GET /health` and `GET /ready` are unversioned infrastructure routes.

### Naming, ids, time, units

- JSON fields are `snake_case`.
- Identifiers are UUID strings.
- Timestamps are UTC, ISO 8601, with a `Z` suffix. Example: `2026-12-12T06:30:00Z`.
- Coordinates are WGS 84 decimal degrees. Latitude is from -90 to 90. Longitude is from -180 to 180.
- `distance_km` is kilometres and is greater than 0 on edges.
- `travel_time_min` is a whole number of minutes and is at least 1 on edges.
- Kit counts, vehicle counts, trips, and unmet kits are integers greater than or equal to 0.
- Coverage fields named `*_ratio` are numbers from 0 to 1, rounded half away from zero to 4 decimal places. A ratio with a zero denominator is null. Clients may display a ratio as a percentage. They must not send percentages back.
- The only allocation commodity is `relief_kit`.

### Active event

Operator writes bind to the single active disaster event. `POST /api/v1/messages/simulations` and `POST /api/v1/allocation-runs` include `disaster_event_id`, and the server rejects the call with 409 `no_active_event` when that id is not the active event or when no event is active. Reads that are about the operation also use the active event. There is no event-creation API in the MVP. The event is seeded.

### Authentication and roles

| Role | Credential | May call |
| --- | --- | --- |
| Public | None | `GET /health`, `GET /ready`, `GET /api/v1/public/overview` |
| Operator | `Authorization: Bearer <token>` | Every other `/api/v1` route except the two webhooks |
| Provider webhook | No bearer token | Twilio, Exotel, and the SMS Gateway for Android route only |

The token is the `OPERATOR_API_TOKEN` environment value. It is not committed. A missing or wrong token on an operator route is 401 `unauthorized`. The MVP has one operator role, so it does not return 403.

Webhooks are not operator routes. Without provider configuration they return 501. They must not accept a bearer token as proof that an SMS arrived.

### CORS

The API allows the origin in `CORS_ALLOW_ORIGIN`. Allowed methods are `GET`, `POST`, `PATCH`, and `OPTIONS`. Allowed request headers are `Authorization`, `Content-Type`, and `Idempotency-Key`. Cookies are not used. Browser clients poll. There is no WebSocket URL in this contract.

### Pagination and filters

List routes accept `limit` and `offset`. Default `limit` is 50. Maximum is 200. Default `offset` is 0. A limit outside 1..200 or a negative offset is 422.

```json
{
  "data": [],
  "page": { "limit": 50, "offset": 0, "total": 0 }
}
```

An empty collection is 200 with `data: []` and `total: 0`. It is not a 404. Unknown object ids are 404.

`GET /api/v1/dashboard/activity` defaults `limit` to 20 and still caps it at 200.

`GET /api/v1/road-network` is not paginated. The seeded graph must stay within 30 villages, 6 warehouses, and 200 edges.

### Errors

Every error body has this shape. `details` is an empty array when there is no field to point at.

```json
{
  "error": {
    "code": "validation_error",
    "message": "inventory_kits must be greater than or equal to 0.",
    "details": [
      { "field": "inventory_kits", "issue": "must be greater than or equal to 0" }
    ]
  }
}
```

| HTTP | `error.code` | When |
| --- | --- | --- |
| 401 | `unauthorized` | Operator route without a valid bearer token. Twilio signature failure once Twilio is configured |
| 404 | `not_found` | Unknown id, or a benchmark scenario id outside the five defined ids |
| 409 | `conflict` | Second review, second duplicate decision, second approval, approving a run that is not `optimal` or `feasible`, approving an operational run whose live demand, stock, fleet, or road state no longer matches its snapshot, operational close of an edge that is already closed, operational reopen of an edge that is not closed, revision parent missing a snapshot |
| 409 | `no_active_event` | Write does not target the active event |
| 409 | `idempotency_conflict` | Same idempotency key as a stored message, different body |
| 422 | `validation_error` | Schema, range, fairness step, urgency-weight order, or MVP size limit |
| 501 | `provider_not_configured` | Twilio is not configured, or any Exotel call |
| 500 | `internal_error` | Unexpected server failure. The body has no stack trace and no credentials |
| 503 | `integration_unavailable` | Database is down, or readiness is not met |

Solver infeasibility and solver timeout are not HTTP errors. `POST /api/v1/allocation-runs` returns 201 with the run and a `solver_status` of `infeasible` or `timeout`. The shipment list is empty when there is no incumbent. The server must not substitute a successful plan.

### Idempotency

`POST /api/v1/messages/simulations` requires header `Idempotency-Key`, a UUID. The first request returns 201. The same key and the same body return 200 with `idempotent_replay: true` and the original message. The same key and a different body return 409 `idempotency_conflict`.

Twilio uses `MessageSid` as the idempotency key once that webhook is configured. A replay returns 200 with an empty body.

### Sensitive data

Public responses, audit payloads, and logs must not contain phone numbers, raw SMS text, provider signatures, or secrets. The platform does not have a phone-number field. Operator message and extracted-report reads may return `raw_text`, because review needs it. Those reads are operator-only.

`approval_means_delivery` is always `false`. Clients must show that approval is not delivery.

### Illustrative numbers

JSON examples that contain Ratna, Kharod, Belpada, 14 allocated kits, or objective `3267` are the hand-worked instance from [optimization-model.md](optimization-model.md). They show the response shape. `solver_runtime_ms` is 0 in that illustration because nobody timed it. They are not stored runs and not benchmark results. Benchmark examples in this contract show the `not_run` body. After `benchmark/run_benchmarks.py` writes a file, the same routes return `available` and the stored records. A missing file stays `not_run`.

## Shared enumerations

| Name | Values |
| --- | --- |
| Disaster status | `setup`, `active`, `closed` |
| Data origin | `demonstration`, `operational`, and on the public overview also `none` |
| Contact status | `verification_required`, `report_received`, `verified` |
| Message source | `simulator`, `twilio`, `exotel` |
| Message data origin | `simulator`, `provider` |
| Language hint | `odia`, `hindi`, `english`, `mixed`, `unknown` |
| Report status | `pending`, `extracted`, `extraction_failed`, `needs_review`, `verified`, `rejected` |
| Confidence | `low`, `medium`, `high`, `unknown` |
| Safety | `safe`, `unsafe`, `unknown` |
| Urgency | `low`, `medium`, `high`, `critical`, `unknown` |
| Need category | `relief_kit`, `rescue`, `medical`, `other` |
| Duplicate status | `suggested`, `confirmed_same`, `rejected_distinct` |
| Duplicate decision | `confirm_same`, `reject_distinct` |
| Road node kind | `village`, `warehouse`, `junction` |
| Edge status | `open`, `closed` |
| Solver status | `optimal`, `feasible`, `infeasible`, `timeout`, `error` |
| Approval status | `proposed`, `approved`, `rejected` |
| Run kind | `original`, `revision` |
| Run trigger | `manual`, `road_simulation`, `inventory_simulation`, `operational_change` |
| Run mode | `operational`, `simulation` |
| Disruption kind | `road_closure`, `road_reopen`, `inventory_reduction` |
| Disruption mode | `operational`, `simulation` |
| Disruption status | `hypothetical`, `applied`, `superseded` |
| Integration state | `available`, `unavailable`, `not_configured` |
| Benchmark status | `not_run`, `available`, `failed` |
| Audit event type | `message_accepted`, `message_replayed`, `extraction_completed`, `extraction_failed`, `report_verified`, `report_rejected`, `report_corrected`, `duplicate_confirmed`, `duplicate_rejected`, `inventory_updated`, `fleet_updated`, `road_closed`, `road_reopened`, `inventory_simulated`, `allocation_created`, `allocation_approved`, `allocation_rejected`, `allocation_revised` |

Duplicate suggestions use this score, rounded like other ratios. `q1` and `q2` are the reported kit quantities:

```text
score = 0.5 + 0.5 * (1 - min(1, abs(q1 - q2) / max(q1, q2, 1)))
```

A pair is suggested only when both reports have the same non-null village, neither is `rejected`, and the absolute difference in `received_at` is at most 6 hours. The score does not merge them.

Confirmed duplicates collapse to one incident whose verified kit quantity is the maximum of the linked verified quantities. Distinct incidents in one village are summed. Non-kit categories never enter that sum.

## System and dashboard

### GET /health

Auth: none.

200:

```json
{ "status": "ok" }
```

Does not check the database or third parties.

### GET /ready

Auth: none.

200 when the database check passes:

```json
{ "status": "ready", "checks": { "database": "ok" } }
```

503 `integration_unavailable` when it does not:

```json
{
  "status": "not_ready",
  "checks": { "database": "unavailable" }
}
```

Featherless, Twilio, Exotel, and map downloads are not readiness checks.

### GET /api/v1/public/overview

Auth: none.

200. No message text and no coordinates.

```json
{
  "data_origin": "none",
  "disaster_event": null,
  "village_count": 0,
  "verification_required_count": 0,
  "verified_kit_demand": 0,
  "latest_allocation": null
}
```

When an event exists, `data_origin` copies the event and `disaster_event` is `{ "id", "name", "status", "data_origin" }`. `latest_allocation` is null or `{ "id", "solver_status", "approval_status", "mode", "created_at" }`. It is the operational run with the latest `approved_at`. An equal timestamp uses the greater run id. A simulation is never selected. The operator dashboard uses the same rule. Counts of 0 with `disaster_event: null` mean the overview is empty. Clients must not present that body as a measured relief operation.

### GET /api/v1/dashboard/summary

Auth: operator.

200:

```json
{
  "generated_at": "2026-12-12T06:30:00Z",
  "disaster_event": null,
  "messages_received": 0,
  "reports_needs_review": 0,
  "reports_extraction_failed": 0,
  "duplicate_candidates_open": 0,
  "verification_required_count": 0,
  "verified_kit_demand": 0,
  "available_kits": 0,
  "available_vehicles": 0,
  "latest_allocation_run_id": null
}
```

`disaster_event` uses the event object from the active-event route when one exists. Counts are 0 and `disaster_event` is null when none is active. That is the empty dashboard, not a fabricated operational summary. `reports_needs_review` counts `needs_review` only. `reports_extraction_failed` counts stored extraction failures. Neither count is verified demand.

### GET /api/v1/disaster-events/active

Auth: operator.

200 with `{ "data": null }` when no event is active. 200 with `{ "data": DisasterEvent }` otherwise. This is not a 404.

`DisasterEvent` fields: `id`, `name`, `status`, `data_origin`, `summary`, `started_at`, `ended_at`, `created_at`, `updated_at`.

### GET /api/v1/dashboard/village-statistics

Auth: operator.

200:

```json
{
  "village_count": 0,
  "by_contact_status": {
    "verification_required": 0,
    "report_received": 0,
    "verified": 0
  },
  "verified_need_village_count": 0,
  "verified_no_need_village_count": 0
}
```

`verified_need_village_count` is villages whose verified kit total is greater than 0. `verified_no_need_village_count` is villages in contact status `verified` whose verified kit total is 0.

### GET /api/v1/dashboard/resources

Auth: operator.

200:

```json
{
  "warehouse_count": 0,
  "inventory_kits": 0,
  "vehicle_count": 0,
  "vehicle_capacity_kits_total": 0
}
```

`vehicle_capacity_kits_total` is the sum of `vehicle_count * vehicle_capacity_kits` across warehouses.

### GET /api/v1/dashboard/activity

Auth: operator. Query: `limit`, `offset`.

200 with a page of `AuditEvent`. Default limit 20.

### GET /api/v1/integrations

Auth: operator.

200 with `{ "data": [ Integration ] }`. Each item has `name`, `state`, and `detail`.

| `name` | MVP meaning |
| --- | --- |
| `sms_simulator` | `available` once the in-process simulator exists. Detail must say it is not a cellular carrier |
| `android_sms` | `not_configured` until `SMS_GATEWAY_SIGNING_KEY` is set. `unavailable` while a key is set, including after signed webhooks are stored, until a carrier delivery is confirmed outside this flag. Detail must say the sender needs cellular connectivity |
| `twilio` | `not_configured` until credentials exist. `unavailable` if a configured call fails |
| `exotel` | `not_configured`. Availability is not verified |
| `featherless` | `not_configured` when no key is set. `unavailable` when a probe fails. `available` only when a probe succeeds. A failure must not invent an extraction |
| `database` | `available` or `unavailable` |
| `solver` | `available` when OR-Tools can be imported, otherwise `not_configured` or `unavailable` |

## Villages and geography

### GET /api/v1/villages

Auth: operator. Query: `contact_status`, `district`, `q` (case-insensitive name substring), `limit`, `offset`.

200 page of `VillageSummary`: `id`, `name`, `district`, `block`, `latitude`, `longitude`, `contact_status`, `reported_kit_demand`, `verified_kit_demand`, `open_need_categories`, `last_message_at`, `reachable`.

`reachable` is live-graph reachability from any warehouse. `reported_kit_demand` is not solver input. `open_need_categories` lists `rescue`, `medical`, and `other` only.

### GET /api/v1/villages/{village_id}

Auth: operator.

200 `VillageDetail`: the summary fields plus `population`, `road_node_id`, `active_incident_count`.

404 if the id is not in the active event.

### GET /api/v1/villages/{village_id}/reports

Auth: operator. Query: `limit`, `offset`.

200 page of `ExtractedReport` linked to that village.

### GET /api/v1/villages/{village_id}/demand

Auth: operator.

200:

```json
{
  "village_id": "22222222-2222-4222-8222-222222222224",
  "reported_kit_quantity": 0,
  "verified_kit_quantity": 0,
  "other_needs": [],
  "demand_records": []
}
```

`other_needs` items are `{ "category", "reported_quantity", "verified_quantity" }` for `rescue`, `medical`, and `other`. A verification-required village uses zeros and an empty record list. Those zeros mean "nothing verified", which the contact status already distinguishes from a verified no-need. Clients must read `contact_status` on the village before describing the village as having no need.

### GET /api/v1/verification-queue

Auth: operator. Query: `limit`, `offset`.

200:

```json
{
  "demand_implied": false,
  "data": [],
  "page": { "limit": 50, "offset": 0, "total": 0 }
}
```

`demand_implied` is always false. `data` contains `VillageSummary` rows whose `contact_status` is `verification_required`.

### GET /api/v1/road-network

Auth: operator.

200:

```json
{ "nodes": [], "edges": [] }
```

`RoadNode`: `id`, `kind`, `name`, `latitude`, `longitude`, `village_id`, `warehouse_id`.

`RoadEdge`: `id`, `from_node_id`, `to_node_id`, `distance_km`, `travel_time_min`, `status`, `bidirectional`.

An empty graph is 200 with empty arrays. Missing edges are not implied.

## Message ingestion and intelligence

### POST /api/v1/messages/simulations

Auth: operator. Header: `Idempotency-Key` UUID, required.

Request:

```json
{
  "disaster_event_id": "11111111-1111-4111-8111-111111111111",
  "raw_text": "Need shelter kits near the school.",
  "language_hint": "english",
  "received_at": "2026-12-12T06:30:00Z"
}
```

`raw_text` is 1 to 1000 characters. `received_at` may be omitted and then defaults to the server clock. There is no phone field. `language_hint` may be omitted and then defaults to `unknown`.

201 on first accept, 200 on replay:

```json
{
  "idempotent_replay": false,
  "data_origin": "simulator",
  "message": {
    "id": "55555555-5555-4555-8555-555555555555",
    "disaster_event_id": "11111111-1111-4111-8111-111111111111",
    "source": "simulator",
    "data_origin": "simulator",
    "received_at": "2026-12-12T06:30:00Z",
    "raw_text": "Need shelter kits near the school.",
    "language_hint": "english",
    "provider_message_ref": null,
    "ingestion_status": "accepted",
    "extracted_report_id": "66666666-6666-4666-8666-666666666666",
    "created_at": "2026-12-12T06:30:00Z"
  },
  "extracted_report": {
    "id": "66666666-6666-4666-8666-666666666666",
    "incoming_message_id": "55555555-5555-4555-8555-555555555555",
    "disaster_event_id": "11111111-1111-4111-8111-111111111111",
    "village_id": null,
    "incident_id": null,
    "status": "extraction_failed",
    "confidence": "unknown",
    "safety_status": "unknown",
    "urgency": "unknown",
    "reported_kit_quantity": 0,
    "verified_kit_quantity": null,
    "needs": [],
    "evidence_summary": "",
    "extraction_error": "Featherless was unavailable. No fields were inferred.",
    "reviewed_at": null,
    "reviewer_label": null,
    "created_at": "2026-12-12T06:30:00Z",
    "updated_at": "2026-12-12T06:30:00Z"
  }
}
```

The `extraction_failed` body is the required shape when the model call fails and the text is not an explicit SAFE or "N relief kits" pattern. That pattern parser is deterministic, not a language model, and its `evidence_summary` says so. A successful extraction uses the same object with `status` `needs_review`, and `needs` entries whose `evidence` is a substring of `raw_text`. Model confidence stays `unknown` in the stored report because a model score is not a calibrated probability. `verified_kit_quantity` stays null. `becomes_kit_demand` on a need is true only for `relief_kit`, and it means "eligible after a human verify", not "already demand".

Need object: `category`, `quantity`, `urgency`, `confidence`, `evidence`, `becomes_kit_demand`.

422 if the header is missing or the body is invalid. 409 `no_active_event` or `idempotency_conflict` as defined above.

### POST /api/v1/webhooks/twilio/sms

Auth: none. Content type: `application/x-www-form-urlencoded`.

This is not the simulator JSON. Fields the adapter must accept once configured: `MessageSid`, `Body`, `From`, `To`, `AccountSid`. `From`, `To`, and `AccountSid` are not stored and not logged. `MessageSid` is `provider_message_ref` and the idempotency key. `Body` becomes `raw_text`. `source` is `twilio` and `data_origin` is `provider`.

Until Twilio credentials are configured, the only response is 501 `provider_not_configured`. After configuration: 200 with an empty body on accept or replay, 401 `unauthorized` when the Twilio signature is missing or invalid, 422 when `MessageSid` or `Body` is missing, 503 when the message cannot be stored.

### POST /api/v1/webhooks/android-sms/sms

Auth: HMAC, not the operator bearer token. Headers: `X-Timestamp` (unix seconds) and `X-Signature` (hex HMAC-SHA256 of the raw body concatenated with the timestamp, using `SMS_GATEWAY_SIGNING_KEY`). The timestamp must be within `SMS_GATEWAY_MAX_SKEW_SECONDS` (default 300).

This is the [SMS Gateway for Android](https://docs.sms-gate.app/features/webhooks/) `sms:received` event. The app and its public cloud server are free. TextBee was not selected because its free plan counts received SMS against a monthly cap.

`sender`, `recipient`, and SIM numbers are not stored and not logged. `source` is `android_sms`. `data_origin` is `provider`. The idempotency key is `deviceId`, `messageId`, and the envelope `id`. A retry of the same envelope returns 200 `replayed` and does not create a second report. A different body for the same key returns 409 `idempotency_conflict`.

Until the signing key is set, the only response is 501 `provider_not_configured`. After that: 200 `accepted` or `replayed` with `message_id`, 200 `ignored` for any other event, 401 when the signature, timestamp, or optional `SMS_GATEWAY_DEVICE_ID` check fails, 422 when `sms:received` is missing required fields, 503 when there is no active disaster event.

A signed request is not by itself a confirmed carrier SMS. The gateway phone needs internet to forward the webhook. The sending phone needs cellular connectivity and does not need mobile internet. The public tunnel, when used, must target the webhook-only process (`webhook_app`), not the operator API.

### POST /api/v1/webhooks/exotel/sms

Auth: none.

Exotel's availability and payload have not been verified. Every request returns 501 `provider_not_configured`. This contract does not define an Exotel form. A later revision will, after the vendor format is checked. Clients must use the simulator until then.

### GET /api/v1/messages

Auth: operator. Query: `source`, `limit`, `offset`.

200 page of `IncomingMessage` as in the simulator example's `message` object.

### GET /api/v1/messages/{message_id}

Auth: operator. 200 one `IncomingMessage`. 404 otherwise.

### GET /api/v1/extracted-reports

Auth: operator. Query: `status`, `village_id`, `limit`, `offset`.

200 page of `ExtractedReport`.

### GET /api/v1/extracted-reports/{report_id}

Auth: operator. 200 one `ExtractedReport`. 404 otherwise.

### POST /api/v1/extracted-reports/{report_id}/reviews

Auth: operator.

Verify request:

```json
{
  "decision": "verify",
  "village_id": "22222222-2222-4222-8222-222222222221",
  "safety_status": "unsafe",
  "urgency": "critical",
  "verified_kit_quantity": 8,
  "other_needs": [
    { "category": "medical", "quantity": 1, "urgency": "high" }
  ],
  "reviewer_label": "Control room"
}
```

`verify` requires `village_id`, `safety_status`, `urgency`, `verified_kit_quantity` (>= 0 and <= 10000), and `reviewer_label` (1 to 80 characters). `other_needs` may be empty and must not contain `relief_kit`. Kit quantity is only `verified_kit_quantity`. A village total above 10000 verified kits is rejected and nothing is truncated.

`reject` requires `decision` and `reviewer_label` only.

`correct` changes the kit quantity on a report that is already `verified`. It does not move the village. The audit event is `report_corrected`. Earlier proposals stay proposed until a later read shows they are stale.

200 returns:

```json
{
  "extracted_report": {},
  "demand_record": null
}
```

`extracted_report` is the full report. On verify, `status` is `verified`, `verified_kit_quantity` is the submitted integer, and `demand_record` is a `DemandRecord`. On reject, `status` is `rejected` and `demand_record` is null.

`DemandRecord`: `id`, `disaster_event_id`, `village_id`, `incident_id`, `extracted_report_id`, `commodity` (`relief_kit`), `reported_quantity`, `verified_quantity`, `urgency`, `verification_status` (`verified`), `created_at`, `updated_at`.

409 `conflict` if the report is already `verified` or `rejected`. 404 if the report id is unknown. 422 if a verify body is incomplete.

### GET /api/v1/duplicate-candidates

Auth: operator. Query: `status` (default `suggested`), `limit`, `offset`.

200 page of `DuplicateCandidate`: `id`, `disaster_event_id`, `report_a_id`, `report_b_id`, `status`, `score`, `reason`, `created_at`, `decided_at`, `reviewer_label`.

### POST /api/v1/duplicate-candidates/{candidate_id}/decisions

Auth: operator.

```json
{
  "decision": "confirm_same",
  "reviewer_label": "Control room"
}
```

`decision` is `confirm_same` or `reject_distinct`.

200 returns the updated `DuplicateCandidate`. Confirming links the two reports only when both are verified, they name the same village, and every report already in that incident agrees. The incident quantity is the maximum verified quantity, not the sum. A stale suggestion, a cross-village pair, or a reject that would contradict an existing confirmation returns 409 and does not change demand. Rejecting two reports that are not already one incident leaves them separate.

409 if `status` is not `suggested`. 404 if the id is unknown.

## Resource management

### GET /api/v1/warehouses

Auth: operator. Query: `limit`, `offset`.

200 page of `Warehouse`: `id`, `disaster_event_id`, `name`, `latitude`, `longitude`, `road_node_id`, `inventory_kits`, `vehicle_count`, `vehicle_capacity_kits`, `updated_at`.

### GET /api/v1/warehouses/{warehouse_id}

Auth: operator. 200 one `Warehouse`. 404 otherwise.

### PATCH /api/v1/warehouses/{warehouse_id}/inventory

Auth: operator.

```json
{ "inventory_kits": 10, "actor_label": "Control room" }
```

200 returns the warehouse. 422 if `inventory_kits` is negative or the actor label is empty. This changes live stock only. Stored allocation snapshots stay as they were. An audit event `inventory_updated` is appended.

### PATCH /api/v1/warehouses/{warehouse_id}/fleet

Auth: operator.

```json
{
  "vehicle_count": 1,
  "vehicle_capacity_kits": 8,
  "actor_label": "Control room"
}
```

200 returns the warehouse. Both integers are required and non-negative. Audit event: `fleet_updated`.

### GET /api/v1/demand/verified

Auth: operator.

200:

```json
{
  "commodity": "relief_kit",
  "total_verified_kits": 0,
  "by_village": []
}
```

`by_village` items: `village_id`, `village_name`, `verified_kits`, `urgency`, `reachable`.

Villages without verified kit demand are omitted, including silent villages and verified no-need villages. `urgency` is the strongest verified urgency at that village. `reachable` is live reachability, not a promise about a future snapshot.

## Mathematical optimisation

### GET /api/v1/allocation-parameters

Auth: operator.

200:

```json
{
  "fairness_target_ratio": {
    "minimum": 0,
    "maximum": 1,
    "default": 0.5,
    "step": 0.05
  },
  "urgency_weights": {
    "low": 1,
    "medium": 2,
    "high": 4,
    "critical": 8,
    "unknown": 1
  },
  "urgency_weight_bounds": {
    "minimum": 1,
    "maximum": 20,
    "order": "critical >= high >= medium >= low >= 1 and unknown <= low"
  },
  "solver_time_limit_seconds": 5,
  "commodity": "relief_kit",
  "fleet_model": "one_direct_trip_per_vehicle",
  "max_villages": 30,
  "max_warehouses": 6
}
```

### POST /api/v1/allocation-runs

Auth: operator.

```json
{
  "disaster_event_id": "11111111-1111-4111-8111-111111111111",
  "fairness_target_ratio": 0.5,
  "urgency_weights": {
    "low": 1,
    "medium": 2,
    "high": 4,
    "critical": 8,
    "unknown": 1
  },
  "actor_label": "Control room"
}
```

`urgency_weights` may be omitted and then the defaults apply. `fairness_target_ratio` may be omitted and then is 0.5. The ratio must be within 0.000000001 of `k / 20` for an integer `k` from 0 through 20.

201 returns one `AllocationRun` for a snapshot of **current** verified demand, live stock, live fleet, and live edges. `kind` is `original`, `trigger` is `manual`, `parent_run_id` is null. HTTP 201 is used for `optimal`, `feasible`, `infeasible`, `timeout`, and `error`. The illustrative success body is the next section. It is the textbook instance, not a live response the server is expected to hold today.

422 when the snapshot exceeds 30 villages, 6 warehouses, 10000 kits of demand at one village, or 10000 minutes on one edge, or when weights break the order rule.

### GET /api/v1/allocation-runs

Auth: operator. Query: `approval_status`, `kind`, `limit`, `offset`. Newest `created_at` first.

200 page of `AllocationRun`.

### GET /api/v1/allocation-runs/{run_id}

Auth: operator. 200 one `AllocationRun`. 404 otherwise.

### AllocationRun

| Field | Type | Rule |
| --- | --- | --- |
| `id` | UUID | |
| `disaster_event_id` | UUID | |
| `parent_run_id` | UUID or null | Revisions only |
| `kind` | enum | |
| `trigger` | enum | |
| `mode` | enum | |
| `solver_status` | enum | |
| `approval_status` | enum | |
| `approval_means_delivery` | false | Constant |
| `commodity` | `relief_kit` | |
| `input_snapshot_version` | integer | |
| `input_snapshot` | object | Villages, warehouses, edges, disruption ids, parameters, `data_origin`, `version` |
| `parameters` | object | Ratio, weights, and `solver_time_limit_seconds` actually used |
| `total_verified_demand_kits` | integer | Includes unreachable verified demand |
| `total_available_inventory_kits` | integer | |
| `total_allocated_kits` | integer | |
| `unmet_demand_kits` | integer | |
| `total_demand_coverage_ratio` | number or null | Allocated / verified demand |
| `village_coverage` | array | One row per village in the snapshot demand set |
| `critical_village_coverage_ratio` | number or null | |
| `worst_served_village_coverage_ratio` | number or null | Reachable villages only |
| `fairness_shortfalls` | array | Reachable villages with shortfall greater than 0. Always present. May be empty |
| `warehouse_allocations` | array | |
| `vehicle_trips` | array | The stored `AllocationItem` rows, under this name |
| `estimated_travel_time_min` | integer | |
| `unreachable_villages` | array | |
| `constraint_violations` | array | Empty when status is `optimal` or `feasible` |
| `solver_runtime_ms` | integer | Measured wall clock. 0 only if no solver process was timed |
| `objective_value` | integer or null | Null when no incumbent exists |
| `explanation` | string | Numbers copied from this object. States that approval is not delivery |
| `live_inputs_changed` | boolean | Derived on read |
| `approved_at`, `rejected_at` | datetime or null | |
| `actor_label` | string or null | |
| `created_at` | datetime | |

Village coverage item: `village_id`, `village_name`, `verified_demand_kits`, `allocated_kits`, `unmet_kits`, `coverage_ratio`, `urgency`, `reachable`, `fairness_target_kits`, `fairness_shortfall_kits`.

`coverage_ratio` is null when `reachable` is false.

Fairness shortfall item: `village_id`, `village_name`, `target_kits`, `allocated_kits`, `shortfall_kits`.

Warehouse allocation item: `warehouse_id`, `warehouse_name`, `kits_shipped`, `inventory_kits`, `vehicles_used`, `vehicles_available`.

Vehicle trip item: `warehouse_id`, `village_id`, `trips`, `kits`, `travel_time_min`, `distance_km`.

Unreachable item: `village_id`, `village_name`, `verified_demand_kits`, `reason`. MVP reason is `no_open_path`.

Constraint violation item: `code`, `message`.

Input snapshot village: `village_id`, `village_name`, `road_node_id`, `verified_kits`, `urgency`. It does not include a phone or a silent village.

Input snapshot warehouse: `warehouse_id`, `warehouse_name`, `road_node_id`, `inventory_kits`, `vehicle_count`, `vehicle_capacity_kits`.

Input snapshot edge: `edge_id`, `from_node_id`, `to_node_id`, `status`, `travel_time_min`, `distance_km`, `bidirectional`.

Illustrative 201 body for the hand-worked instance. Not a stored run. Danpur, the silent village, is absent. The same JSON is the OpenAPI example `TextbookAllocationRun`.

```json
{
  "id": "44444444-4444-4444-8444-444444444444",
  "disaster_event_id": "11111111-1111-4111-8111-111111111111",
  "parent_run_id": null,
  "kind": "original",
  "trigger": "manual",
  "mode": "operational",
  "solver_status": "optimal",
  "approval_status": "proposed",
  "approval_means_delivery": false,
  "commodity": "relief_kit",
  "input_snapshot_version": 1,
  "input_snapshot": {
    "version": 1,
    "data_origin": "demonstration",
    "villages": [
      {
        "village_id": "22222222-2222-4222-8222-222222222221",
        "village_name": "Ratna",
        "road_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3",
        "verified_kits": 8,
        "urgency": "critical"
      },
      {
        "village_id": "22222222-2222-4222-8222-222222222222",
        "village_name": "Kharod",
        "road_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4",
        "verified_kits": 6,
        "urgency": "medium"
      },
      {
        "village_id": "22222222-2222-4222-8222-222222222223",
        "village_name": "Belpada",
        "road_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5",
        "verified_kits": 4,
        "urgency": "low"
      }
    ],
    "warehouses": [
      {
        "warehouse_id": "33333333-3333-4333-8333-333333333331",
        "warehouse_name": "Depot W1",
        "road_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
        "inventory_kits": 10,
        "vehicle_count": 1,
        "vehicle_capacity_kits": 8
      },
      {
        "warehouse_id": "33333333-3333-4333-8333-333333333332",
        "warehouse_name": "Depot W2",
        "road_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
        "inventory_kits": 6,
        "vehicle_count": 1,
        "vehicle_capacity_kits": 6
      }
    ],
    "edges": [
      {
        "edge_id": "77777777-7777-4777-8777-777777777771",
        "from_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
        "to_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3",
        "status": "open",
        "travel_time_min": 20,
        "distance_km": 12,
        "bidirectional": true
      },
      {
        "edge_id": "77777777-7777-4777-8777-777777777772",
        "from_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
        "to_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3",
        "status": "open",
        "travel_time_min": 50,
        "distance_km": 30,
        "bidirectional": true
      },
      {
        "edge_id": "77777777-7777-4777-8777-777777777773",
        "from_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
        "to_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4",
        "status": "open",
        "travel_time_min": 30,
        "distance_km": 18,
        "bidirectional": true
      },
      {
        "edge_id": "77777777-7777-4777-8777-777777777774",
        "from_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
        "to_node_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4",
        "status": "open",
        "travel_time_min": 15,
        "distance_km": 9,
        "bidirectional": true
      }
    ],
    "disruption_ids": [],
    "parameters": {
      "fairness_target_ratio": 0.5,
      "urgency_weights": { "low": 1, "medium": 2, "high": 4, "critical": 8, "unknown": 1 },
      "solver_time_limit_seconds": 5
    }
  },
  "parameters": {
    "fairness_target_ratio": 0.5,
    "urgency_weights": { "low": 1, "medium": 2, "high": 4, "critical": 8, "unknown": 1 },
    "solver_time_limit_seconds": 5
  },
  "total_verified_demand_kits": 18,
  "total_available_inventory_kits": 16,
  "total_allocated_kits": 14,
  "unmet_demand_kits": 4,
  "total_demand_coverage_ratio": 0.7778,
  "village_coverage": [
    {
      "village_id": "22222222-2222-4222-8222-222222222221",
      "village_name": "Ratna",
      "verified_demand_kits": 8,
      "allocated_kits": 8,
      "unmet_kits": 0,
      "coverage_ratio": 1,
      "urgency": "critical",
      "reachable": true,
      "fairness_target_kits": 4,
      "fairness_shortfall_kits": 0
    },
    {
      "village_id": "22222222-2222-4222-8222-222222222222",
      "village_name": "Kharod",
      "verified_demand_kits": 6,
      "allocated_kits": 6,
      "unmet_kits": 0,
      "coverage_ratio": 1,
      "urgency": "medium",
      "reachable": true,
      "fairness_target_kits": 3,
      "fairness_shortfall_kits": 0
    },
    {
      "village_id": "22222222-2222-4222-8222-222222222223",
      "village_name": "Belpada",
      "verified_demand_kits": 4,
      "allocated_kits": 0,
      "unmet_kits": 4,
      "coverage_ratio": null,
      "urgency": "low",
      "reachable": false,
      "fairness_target_kits": 0,
      "fairness_shortfall_kits": 0
    }
  ],
  "critical_village_coverage_ratio": 1,
  "worst_served_village_coverage_ratio": 1,
  "fairness_shortfalls": [],
  "warehouse_allocations": [
    {
      "warehouse_id": "33333333-3333-4333-8333-333333333331",
      "warehouse_name": "Depot W1",
      "kits_shipped": 8,
      "inventory_kits": 10,
      "vehicles_used": 1,
      "vehicles_available": 1
    },
    {
      "warehouse_id": "33333333-3333-4333-8333-333333333332",
      "warehouse_name": "Depot W2",
      "kits_shipped": 6,
      "inventory_kits": 6,
      "vehicles_used": 1,
      "vehicles_available": 1
    }
  ],
  "vehicle_trips": [
    {
      "warehouse_id": "33333333-3333-4333-8333-333333333331",
      "village_id": "22222222-2222-4222-8222-222222222221",
      "trips": 1,
      "kits": 8,
      "travel_time_min": 20,
      "distance_km": 12
    },
    {
      "warehouse_id": "33333333-3333-4333-8333-333333333332",
      "village_id": "22222222-2222-4222-8222-222222222222",
      "trips": 1,
      "kits": 6,
      "travel_time_min": 15,
      "distance_km": 9
    }
  ],
  "estimated_travel_time_min": 35,
  "unreachable_villages": [
    {
      "village_id": "22222222-2222-4222-8222-222222222223",
      "village_name": "Belpada",
      "verified_demand_kits": 4,
      "reason": "no_open_path"
    }
  ],
  "constraint_violations": [],
  "solver_runtime_ms": 0,
  "objective_value": 3267,
  "objective_value_exact": "3267",
  "explanation": "Illustrative textbook explanation only. This is a recommendation, not a delivery. Solver status: optimal. Allocated 14 of 18 verified relief kits. Belpada is unreachable and its 4 kits are unmet. Fairness shortfall among reachable villages: 0 kits. Objective value: 3267. solver_runtime_ms is 0 because this instance was solved by hand.",
  "live_inputs_changed": false,
  "approved_at": null,
  "rejected_at": null,
  "actor_label": "Control room",
  "created_at": "2026-12-12T06:30:00Z"
}
```

### POST /api/v1/allocation-runs/{run_id}/approval

Auth: operator.

```json
{ "decision": "approve", "actor_label": "District official" }
```

`decision` is `approve` or `reject`.

200 returns the run. Approve is allowed only when `approval_status` is `proposed` and `solver_status` is `optimal` or `feasible`. Reject is allowed for any `proposed` run. Anything else is 409 `conflict`. There is no route that edits kit numbers on an existing run.

Approving an `operational` run is also 409 `conflict` when `live_inputs_changed` is true. Live demand, warehouse stock, fleet, or road state has drifted, so the stored plan is not approved as the current operational recommendation. Rejection of that stale run is still allowed. A `simulation` run cannot be approved. Approval does not consume stock and does not dispatch. The response still has `approval_means_delivery: false`.

Approving sets `approved_at` and leaves `approval_means_delivery` false. Rejecting sets `rejected_at`. The public overview and the operator dashboard both select the approved operational run with the latest `approved_at`, then the greater run id. Older approvals stay in history. `objective_value_exact` is the decimal text of `objective_value`. Clients that use JavaScript numbers must display the string once the value exceeds 9007199254740991.

## Disruption and re-planning

### POST /api/v1/disruptions/road-closures

Auth: operator.

```json
{
  "mode": "simulation",
  "road_edge_id": "77777777-7777-4777-8777-777777777771",
  "actor_label": "Control room",
  "note": "What-if closure"
}
```

`mode` is `operational` or `simulation`. `note` may be omitted.

201 returns a `Disruption`. Simulation stores `status: hypothetical` and does not change `RoadEdge.status`. Operational stores `status: applied`, sets the live edge to `closed`, and marks the previous applied operational action on that edge `superseded`. An operational close of an edge that is already `closed` is 409 `conflict`. A simulation close of an already closed edge is still stored, so a revision can name that overlay. Neither mode edits an allocation run.

`Disruption` fields: `id`, `disaster_event_id`, `kind`, `mode`, `status`, `road_edge_id`, `warehouse_id`, `resulting_inventory_kits`, `note`, `actor_label`, `created_at`.

### POST /api/v1/disruptions/road-reopens

Auth: operator. Same body as a closure.

201 returns a `Disruption`. Operational reopen requires the live edge to be `closed`, otherwise 409. Simulation reopen does not change the live edge. It is an overlay a revision may apply to a parent snapshot that had the edge closed.

### POST /api/v1/disruptions/inventory-simulations

Auth: operator.

```json
{
  "warehouse_id": "33333333-3333-4333-8333-333333333331",
  "resulting_inventory_kits": 4,
  "actor_label": "Control room",
  "note": "What-if stock loss"
}
```

201 returns a `Disruption` with `kind: inventory_reduction`, `mode: simulation`, `status: hypothetical`. Live `inventory_kits` does not change. 422 if `resulting_inventory_kits` is negative or is greater than or equal to the live stock.

### GET /api/v1/disruptions

Auth: operator. Query: `kind`, `mode`, `limit`, `offset`. Newest first.

200 page of `Disruption`.

### POST /api/v1/allocation-runs/{run_id}/revisions

Auth: operator.

```json
{
  "disruption_ids": ["88888888-8888-4888-8888-888888888888"],
  "fairness_target_ratio": 0.5,
  "actor_label": "Control room"
}
```

`urgency_weights` may be included and follows the same rules as create. `disruption_ids` must contain at least one id.

201 returns a new `AllocationRun` with `kind: revision`, `parent_run_id` set to `{run_id}`, and a new id. The parent body's quantities are not modified. The child snapshot is the parent snapshot plus the overlays:

- Road closure: that edge is closed in the copy.
- Road reopen: that edge is open in the copy.
- Inventory simulation: that warehouse's copied stock becomes `resulting_inventory_kits`, which must be less than or equal to the parent snapshot stock.

Demand rows in the copy do not change. Newer live reports are not pulled in. A plan from the latest live demand is a new `POST /api/v1/allocation-runs`, not a revision.

`trigger` and `mode` follow [optimization-model.md](optimization-model.md). 404 if the run or a disruption id is unknown. 409 if the parent has no snapshot. 422 if an inventory overlay increases the parent snapshot stock.

### GET /api/v1/allocation-comparisons

Auth: operator. Query: `baseline_run_id`, `revised_run_id`, both required UUIDs.

200:

```json
{
  "baseline_run_id": "44444444-4444-4444-8444-444444444444",
  "revised_run_id": "44444444-4444-4444-8444-444444444445",
  "approval_means_delivery": false,
  "same_demand_snapshot": true,
  "baseline": {
    "solver_status": "optimal",
    "approval_status": "proposed",
    "total_allocated_kits": 14,
    "unmet_demand_kits": 4,
    "critical_village_coverage_ratio": 1,
    "worst_served_village_coverage_ratio": 1,
    "estimated_travel_time_min": 35,
    "fairness_shortfall_kits_total": 0
  },
  "revised": {
    "solver_status": "optimal",
    "approval_status": "proposed",
    "total_allocated_kits": 14,
    "unmet_demand_kits": 4,
    "critical_village_coverage_ratio": 1,
    "worst_served_village_coverage_ratio": 1,
    "estimated_travel_time_min": 35,
    "fairness_shortfall_kits_total": 0
  },
  "deltas": {
    "total_allocated_kits": 0,
    "unmet_demand_kits": 0,
    "estimated_travel_time_min": 0
  },
  "village_deltas": []
}
```

`same_demand_snapshot` is true only when both snapshots contain the same village id and verified kit pairs. `village_deltas` items: `village_id`, `village_name`, `baseline_allocated_kits`, `revised_allocated_kits`, `baseline_reachable`, `revised_reachable`.

The sample deltas are a shape, using the same textbook totals on both sides. They are not a measured before-and-after experiment.

404 if either run is unknown. 422 if a query id is missing.

## Evidence and benchmarking

Known scenario ids: `balanced-01`, `shortage-01`, `closure-01`, `extraction-01`, `duplicates-01`.

### GET /api/v1/benchmarks

Auth: operator.

200 when nothing has been run:

```json
{
  "status": "not_run",
  "results_present": false,
  "git_revision": null,
  "strategies": ["first_come_first_served", "proportional", "optimisation"],
  "generated_at": null,
  "revised_suite": {
    "file": null,
    "proportional_allocated_kits": null,
    "historical_proportional_allocated_kits": null,
    "replaces_historical_rows": false
  },
  "note": "No benchmark has been executed. This response is not a result."
}
```

`status` may later be `available` or `failed`. `failed` still has `results_present: false` and a note that names the error. Neither status is an excuse to fill ratios. A missing historical file stays `not_run`. A historical file that cannot be read returns `failed` on the benchmark reads and does not return HTTP 500. `revised_suite` is loaded on its own: a bad historical file does not hide a readable revised total, and a bad revised file does not hide a readable historical total. A count is null when its evidence is missing, unreadable, negative, a boolean, or not an integer. Zero is a stored total. An invalid quantity is not reported as zero.

### GET /api/v1/benchmarks/results

Auth: operator.

200:

```json
{
  "status": "not_run",
  "results": null,
  "note": "No benchmark results are stored."
}
```

When `status` is `available`, `results` is an array of records. An allocation record has `record_type` `allocation`, `scenario_id`, `seed`, `strategy`, `data_origin` (`synthetic`), `git_revision`, `solver_status`, `critical_demand_coverage_ratio`, `total_demand_coverage_ratio`, `worst_served_village_coverage_ratio`, `fairness_shortfall_kits`, `estimated_travel_time_min`, `constraint_violation_count`, and `replanning_runtime_ms` (null except for the revision half of `closure-01`).

An extraction record has `record_type` `extraction`, `scenario_id`, `seed`, `data_origin`, `git_revision`, and `field_accuracy` with `village`, `safety`, `kit_quantity`, `need_category`, and `urgency`. Each value is a ratio or null.

A duplicate record has `record_type` `duplicates`, `scenario_id`, `seed`, `data_origin`, `git_revision`, `precision`, `recall`, and `f1`. Ratios may be null when a denominator is zero.

No numeric example of an `available` record is published here.

### GET /api/v1/benchmarks/comparisons

Auth: operator.

200 with `{ "status": "not_run", "comparisons": null, "note": "No benchmark comparison has been stored." }`.

When available, `comparisons` contains one object per allocation scenario and strategy, using the same metric fields as an allocation result record, so a client can place the three strategies side by side. Those objects exist only after a real run.

### GET /api/v1/benchmarks/scenarios/{scenario_id}

Auth: operator.

404 `not_found` when `scenario_id` is not one of the five ids.

200 when it is known and not run:

```json
{
  "scenario_id": "shortage-01",
  "status": "not_run",
  "metrics": null,
  "note": "This scenario has not been run."
}
```

When a real record exists, `status` is `available` or `failed`, and `metrics` is that record or null on failure.

## Audit trail

### GET /api/v1/audit-events

Auth: operator. Query: `event_type`, `allocation_run_id`, `occurred_from`, `occurred_to`, `limit`, `offset`.

`occurred_from` and `occurred_to` are inclusive datetimes. If both are set and `occurred_from` is later than `occurred_to`, the response is 422.

200 page of `AuditEvent`: `id`, `disaster_event_id`, `event_type`, `allocation_run_id`, `entity_type`, `entity_id`, `summary`, `actor_label`, `payload`, `created_at`.

`payload` is a JSON object of ids and numbers. It has no `raw_text`, no phone field, and no secrets. `summary` is a short sentence with the same restriction.

```json
{
  "id": "99999999-9999-4999-8999-999999999999",
  "disaster_event_id": "11111111-1111-4111-8111-111111111111",
  "event_type": "allocation_approved",
  "allocation_run_id": "44444444-4444-4444-8444-444444444444",
  "entity_type": "allocation_run",
  "entity_id": "44444444-4444-4444-8444-444444444444",
  "summary": "Official approved allocation run 44444444-4444-4444-8444-444444444444. Approval does not record delivery.",
  "actor_label": "District official",
  "payload": {
    "solver_status": "optimal",
    "approval_means_delivery": false
  },
  "created_at": "2026-12-12T06:40:00Z"
}
```

This sample is a shape for the audit page. It does not mean a run was approved in this repository.

## Allocation intelligence

These operations read a stored run. They do not call a language model. Counterfactuals solve a copy and set `mutates_operations` to false.

- `GET /api/v1/allocation-runs/{run_id}/explanation`
- `GET /api/v1/allocation-runs/{run_id}/bottlenecks`
- `POST /api/v1/allocation-runs/{run_id}/counterfactuals`
- `GET /api/v1/allocation-runs/{run_id}/certificate`
- `GET /api/v1/verification-priorities`

`proven_optimal` is true only for solver status `optimal`. The certificate kind is `independent_constraint_check`. Verification priority has `demand_implied: false`.

Strategy ids are `first_come_first_served`, `proportional`, `urgency_greedy`, and `optimisation`.

## Implementation

The FastAPI process on port 8001 serves the operations listed in `docs/openapi.yaml`. The OpenAPI file is the field-level source. This prose is the operational reading of that file.
