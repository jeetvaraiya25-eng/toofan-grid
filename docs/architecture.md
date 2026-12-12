# Architecture

**Status: allocation, the labelled SMS simulator, structured SMS parsing, review, duplicate suggestions, Gemini extraction when configured, explanations, certificates, counterfactuals, verification priority, stored synthetic benchmarks, routing, disruptions, approval, and audit are running locally.** A temporary PostgreSQL cluster served the API for one verification run and was then stopped. One carrier SMS is recorded in `benchmark/results/carrier-sms-2026-12-12.json`. A funded Featherless completion, deployment, and the control room are not verified. This document is the system design for the hackathon MVP. The HTTP contract is [api-contract.md](api-contract.md) and [openapi.yaml](openapi.yaml). The solver is [optimization-model.md](optimization-model.md). Benchmarks are [benchmark-methodology.md](benchmark-methodology.md). Frontend work uses [frontend-handoff.md](frontend-handoff.md). Build order is [implementation-plan.md](implementation-plan.md).

If two documents disagree, fix both in the same change. Do not paper over the difference in code.

## Purpose

Toofan Grid helps an official turn SMS reports from Odisha into a reviewed relief-kit demand picture, then compare that picture with warehouse stock, vehicles, and open roads. A mathematical solver recommends how many kits to send. A person approves or rejects the recommendation.

The product is decision support. Approval means an official accepted a recommendation. It does not mean a vehicle has moved or a kit has been delivered.

## MVP slice

The core demonstration is one commodity and one active disaster event:

1. A labelled SMS simulation, or a stored provider message once a provider is actually configured, enters the system.
2. Extraction proposes fields in Odia, Hindi, English, or mixed text. Every proposal waits for a person.
3. The official verifies or rejects the report, and confirms or rejects duplicate suggestions.
4. Only verified relief-kit quantities become demand. Rescue, medical, and other needs stay visible and do not become kit demand.
5. Villages with no verified report stay on a contact-verification queue. Their silence is not demand.
6. The official generates an allocation. The solver is OR-Tools CP-SAT. Each available vehicle makes at most one direct warehouse-to-village trip.
7. The official can simulate a road closure or an inventory reduction without changing live state, generate a new plan, and compare it with the previous plan.
8. The official approves or rejects the new plan. The previous plan remains stored.
9. Each of those actions is an audit event.

Live Twilio and Exotel delivery, multi-stop routing, extra commodities, and WebSockets are outside this slice.

## Layers

```mermaid
flowchart TB
  subgraph comm [Citizen communication]
    cell[Cellular SMS]
    sim[Labelled SMS simulator]
    hooks[Provider webhooks when configured]
  end

  subgraph intel [Backend intelligence]
    ingest[Idempotent ingestion]
    extract[Multilingual extraction]
    review[Human review]
    dup[Duplicate decisions]
    gap[Information-gap queue]
    demand[Verified kit demand]
  end

  subgraph opt [Optimisation]
    roads[Road graph and accessibility]
    fleet[Inventory and vehicles]
    solve[CP-SAT allocation]
    explain[Explanation from solver numbers]
  end

  subgraph store [Persistence]
    db[(PostgreSQL)]
    audit[Audit trail]
  end

  subgraph room [Official control room]
    ui[Next.js control room]
  end

  cell --> hooks
  sim --> ingest
  hooks --> ingest
  ingest --> extract --> review
  review --> dup
  review --> demand
  gap --> review
  demand --> db
  ingest --> db
  db --> solve
  roads --> solve
  fleet --> solve
  solve --> explain
  explain --> ui
  ui --> review
  ui --> solve
  solve --> audit
  review --> audit
  audit --> db
```

The control room never calls Featherless or the solver library itself. It calls the HTTP API. The extractor never writes kit quantities into an allocation. The solver never calls a language model to choose quantities.

## End-to-end flow

```mermaid
sequenceDiagram
  participant Src as Simulator or provider
  participant API as Backend API
  participant Official as Official
  participant Solver as CP-SAT solver
  participant Audit as Audit log

  Src->>API: Inbound message with an idempotency key
  API->>API: Store raw text, attempt extraction
  API-->>Official: Review item, including extraction failure if the model is down
  Official->>API: Verify fields or reject the report
  Official->>API: Confirm or reject a duplicate suggestion
  Official->>API: Generate an allocation from verified kit demand
  API->>Solver: Integer model with hard constraints
  Solver-->>API: Status, quantities, shortfalls
  API-->>Official: Recommendation and grounded explanation
  Official->>API: Simulate a closure or stock reduction
  Official->>API: Revise from the parent snapshot
  API-->>Official: New run, parent run unchanged
  Official->>API: Approve or reject
  API->>Audit: Record the decision
```

Polling, not WebSockets, refreshes the control room. The recommended interval is 5 seconds while the tab is visible.

## Citizen communication

Citizens send SMS. SMS does not use mobile internet. It does require cellular connectivity. If the cell network is down, no message arrives, and the village remains an information gap.

Three ingress adapters share one internal message record:

| Adapter | Role in the MVP |
| --- | --- |
| Simulator | Operator-authenticated JSON. Labelled `simulator` on every record. This is the development and demo path. |
| SMS Gateway for Android | Signed `sms:received` webhook. The app and its public cloud are free. Phone numbers are discarded. One second-phone SMS with mobile data and Wi-Fi off was confirmed. A signed request is still not, by itself, a confirmed carrier delivery. The gateway phone needs internet to forward. Setup is [android-sms-gateway.md](android-sms-gateway.md). |
| Twilio | Form webhook, separate from the JSON API. Returns "not configured" until real credentials exist. Signature check is required once it is configured. |
| Exotel | Reserved webhook. Availability is not verified. The endpoint stays "not configured" and does not pretend to accept a vendor payload. |

The platform does not store phone numbers. Provider `From` values are discarded and must not be logged. Idempotency uses the simulator `Idempotency-Key` or the provider message id, not the MSISDN. Raw SMS text is visible only on operator review endpoints, because a person cannot review a blank message. It is not copied into audit payloads, public responses, or logs.

Outbound SMS is not part of the MVP. The product does not text citizens on its own.

## Multilingual extraction

The intelligence package sends the raw text to Featherless through the OpenAI-compatible API and asks for a structured object: village hint, safety, urgency, need categories, kit quantity, and a short evidence quote for each filled field. An evidence quote must be a substring of the raw text. If it is not, that field is stored with empty evidence and low confidence.

Languages in scope are Odia, Hindi, English, and mixtures of those. The model is not asked how many kits to dispatch.

Every extracted report requires human verification before it can create demand, including high-confidence output. Confidence only sorts the queue. This is stricter than "review only the uncertain rows", and it is the rule for the MVP so nothing reaches the solver unverified.

If Featherless is down, times out, or returns an unusable payload, the message still stays stored. The report status is `extraction_failed` unless the text matches the deterministic parser. That parser is not a language model. It recognises a leading SAFE marker and an explicit "N relief kits" phrase. A count of people, families, rescue, or medical need does not become a kit quantity. The report evidence summary says when the deterministic parser ran. No other field is guessed.

## Validation and human review

Validation rejects malformed simulator JSON and incomplete webhook forms. It does not fill missing facts.

An official review supplies the village, safety, urgency, verified kit quantity, and any non-kit needs that should remain visible. `verify` with quantity 0 means "we contacted this situation and there is no kit need". `reject` means the extraction is not usable. A rejected report does not create a demand row. If the village has no other verified report, its contact status stays `verification_required`.

Report urgency is a property of the report. It is not the village contact status.

## Duplicate detection

The MVP suggester flags a pair only when both reports already point at the same village, neither is rejected, and the messages arrived within 6 hours. With reported kit quantities `q1` and `q2`, the score is `0.5 + 0.5 * (1 - min(1, abs(q1 - q2) / max(q1, q2, 1)))`, rounded half away from zero to 4 decimal places. It is a hint, not a finding that the reports are the same incident.

Suggestions stay `suggested` until an official chooses `confirm_same` or `reject_distinct`. There is no automatic merge.

When two reports are confirmed as one incident, verified kit demand for that incident is the maximum of their verified kit quantities, not the sum. Distinct incidents in the same village are summed. This avoids double-counting a repeated SMS without hiding a second, separate need.

## Verified demand

A demand record exists only after `verify`, and only for the relief kit. `reported_quantity` is what the message or the model suggested. `verified_quantity` is what the official accepted. The solver reads verified quantities only.

Village urgency for a plan is the strongest urgency among that village's verified incidents. `unknown` ranks as the lowest weight.

Rescue, medical, and other needs are stored on the report and shown to officials. They never enter the kit demand total.

## Information gaps

During an active event, a monitored village starts at `verification_required`. A linked message that is not yet verified moves it to `report_received`. It becomes `verified` only after a `verify` decision, including a verified quantity of 0.

The verification queue lists `verification_required` villages and sets `demand_implied` to false. Those villages are absent from the verified-demand vector. They are not given a zero that means "no need", and they are not given a guessed positive need.

## Warehouses and vehicles

Each warehouse has a location, a non-negative kit inventory, a non-negative vehicle count, and a non-negative kit capacity per vehicle. Officials change live stock and fleet through their own endpoints. Those changes are audited and do not rewrite older plan snapshots.

A simulation of a stock reduction is a different object. It does not change the warehouse row.

## Road graph and accessibility

The MVP stores an explicit graph: village nodes, warehouse nodes, optional junction nodes, and edges with distance in kilometres and travel time in whole minutes. Edges are open or closed. A missing edge is not an open road.

NetworkX will answer reachability on the snapshot's open edges. The travel time from a warehouse to a village is the shortest path by `travel_time_min`. Distance is the distance along that same path. OSMnx is not required for the MVP graph. A later import may use it only when an OpenStreetMap extract is actually present and labelled. Until then, accessibility comes from stored edges.

The demo graph is small: at most 30 villages, 6 warehouses, and 200 edges. Larger networks are a later limit change, not a silent truncation.

## Mathematical optimisation

The optimisation package builds the integer model in [optimization-model.md](optimization-model.md) and solves it with CP-SAT. Hard constraints are inventory, vehicle count, per-vehicle capacity, open roads, and integer kit counts. Unmet demand is explicit, so a shortage is a feasible plan with unmet kits, not a fake full delivery. Fairness is a target with a shortfall variable. A shortfall is reported. It is not called a success.

Infeasible, timeout, and error statuses are stored on the run. The API still returns the run. It does not replace the solver output with hand-written quantities.

## Live disruption and re-planning

Disruptions have a mode:

| Mode | Effect |
| --- | --- |
| `operational` | Changes the live road edge. Does not change any stored allocation run. |
| `simulation` | Stored as hypothetical. Live edges and live inventory stay as they are. |

Inventory reduction in this MVP is simulation only. Live stock changes use the warehouse inventory endpoint.

A revised plan is a new allocation run with `parent_run_id` set. It copies the parent input snapshot, applies the selected disruption overlays, and solves again. It does not pick up demand that arrived after the parent snapshot. A fresh picture of current demand is a new original run, not a silent edit of the old one.

An approved run cannot be overwritten. There is no update endpoint for its quantities.

## Grounded explanations

Two different texts exist, and they must not be mixed up.

Extraction evidence quotes the SMS. It is produced with the field it supports. It does not authorise a quantity.

Allocation explanation is a deterministic paragraph filled from the run's own numbers: status, kits allocated, trips, unreachable villages, fairness shortfalls, and the sentence that approval is not delivery. A language model may later paraphrase that paragraph only if every integer in the paraphrase matches the run. The MVP does not depend on that paraphrase. If no incumbent solution exists, the explanation says so and the quantity arrays are empty.

## Human approval

`proposed` runs can be approved only when `solver_status` is `optimal` or `feasible`. Infeasible, timeout, and error runs can be rejected, not approved. A second decision returns a conflict. `approval_means_delivery` is always false.

## Audit trail

Material actions append an audit event: message accepted or replayed, extraction completed or failed, report verified or rejected, duplicate confirmed or rejected, inventory or fleet updated, road closed or reopened, inventory simulated, allocation created, revised, approved, or rejected.

The payload stores identifiers and numbers. It does not store raw SMS text, phone numbers, or secrets. The event list can be filtered by type, allocation run, and time.

## Benchmarks

The benchmark package will run seeded synthetic scenarios under the method in [benchmark-methodology.md](benchmark-methodology.md). The API returns `not_run` until a real script writes a result. It does not return example scores. The textbook instance in the optimisation document is a hand check for a future unit test. It is not a benchmark result.

## Frontend and backend communication

The control room uses HTTPS JSON, `snake_case` fields, and the paths in the OpenAPI file. Operator actions send `Authorization: Bearer`. The public landing page calls only the public overview and health endpoints.

CORS allows the configured frontend origin. Methods used by the MVP are `GET`, `POST`, `PATCH`, and `OPTIONS`. The dashboard polls. There is no socket channel in the MVP.

## External service failure

| Dependency | Required for readiness | Behaviour when unavailable |
| --- | --- | --- |
| Database | Yes | `/ready` is not ready. Writes fail visibly. Nothing is invented. |
| SMS simulator | No, it is in-process | This is the local path. It is not a carrier. |
| Twilio | No | Webhook returns not configured. Demo uses the simulator. |
| Exotel | No | Webhook returns not configured. Vendor format is not claimed. |
| Featherless | No | Message is kept. Report status is `extraction_failed`. Fields are not guessed. |
| Map download / OSMnx | No | Reachability uses stored edges only. A missing edge is closed. |
| OR-Tools | Yes, for allocation endpoints | The run is stored with `solver_status: error` if the library cannot be called. No substitute allocation is written. |

Readiness does not require the optional services. The integrations endpoint reports each one as `available`, `unavailable`, or `not_configured`.

## Logical data model

Identifiers are UUID strings. Timestamps are UTC ISO 8601 with a `Z` suffix. Coordinates are WGS 84 decimal degrees. Kit counts, vehicle counts, and travel times are integers. Distances are kilometres. Inventory and demand are non-negative. An edge distance is greater than 0. An edge travel time is at least 1 minute.

Physical tables are not created yet. The names below are the logical entities.

### DisasterEvent

One active event is the MVP. It is seeded, not created from the control room.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | Primary key |
| `name` | string | |
| `status` | `setup`, `active`, `closed` | At most one `active` |
| `data_origin` | `demonstration`, `operational` | Synthetic seeds are `demonstration` |
| `summary` | string | |
| `started_at` | datetime | |
| `ended_at` | datetime or null | |
| `created_at`, `updated_at` | datetime | |

### Village

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `disaster_event_id` | UUID | |
| `name`, `district` | string | |
| `block` | string or null | |
| `latitude`, `longitude` | number | Required |
| `population` | integer or null | Reference only. Never demand. Non-negative when present |
| `road_node_id` | UUID | The village's graph node |
| `contact_status` | `verification_required`, `report_received`, `verified` | Independent of urgency |
| `last_message_at` | datetime or null | |
| `created_at`, `updated_at` | datetime | |

Derived, not stored as demand: reported kit total, verified kit total, visible non-kit categories, and whether any warehouse has an open path.

### IncomingMessage

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `disaster_event_id` | UUID | |
| `source` | `simulator`, `twilio`, `exotel`, `android_sms` | |
| `data_origin` | `simulator`, `provider` | |
| `idempotency_key` | string | Unique together with `source` |
| `received_at` | datetime | |
| `raw_text` | string | Operator review only |
| `language_hint` | `odia`, `hindi`, `english`, `mixed`, `unknown` | |
| `provider_message_ref` | string or null | Provider id, never a phone number |
| `ingestion_status` | `accepted` | |
| `created_at` | datetime | |

There is no phone column. Replaying the same source and key returns the original row and writes a `message_replayed` audit event. The same key with a different body is a conflict.

### ExtractedReport

One report is created for every accepted message, even when extraction fails.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `incoming_message_id` | UUID | |
| `disaster_event_id` | UUID | |
| `village_id` | UUID or null | Null until a person or a grounded extraction sets it. Extraction does not verify it |
| `incident_id` | UUID or null | Set when a person verifies or links a duplicate |
| `status` | `pending`, `extracted`, `extraction_failed`, `needs_review`, `verified`, `rejected` | |
| `confidence` | `low`, `medium`, `high`, `unknown` | Does not skip review |
| `safety_status` | `safe`, `unsafe`, `unknown` | |
| `urgency` | `low`, `medium`, `high`, `critical`, `unknown` | Report urgency |
| `reported_kit_quantity` | integer | Non-negative. Not solver input |
| `verified_kit_quantity` | integer or null | Null until `verify` |
| `needs` | list | Category, quantity, urgency, confidence, evidence quote, and whether the category is eligible to become kit demand |
| `evidence_summary` | string | May be empty |
| `extraction_error` | string or null | |
| `reviewed_at` | datetime or null | |
| `reviewer_label` | string or null | |
| `created_at`, `updated_at` | datetime | |

Need categories are `relief_kit`, `rescue`, `medical`, and `other`. Only `relief_kit` can become a demand record, and only after verification. `becomes_kit_demand` is true solely for `relief_kit`.

Status path: `pending` to `extracted` or `extraction_failed`, then `needs_review`, then `verified` or `rejected`. A failed extraction goes to `needs_review` so a person can enter the fields. Terminal review statuses do not change in place. A second review returns a conflict.

### Incident

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `disaster_event_id` | UUID | |
| `village_id` | UUID | |
| `status` | `open`, `closed` | |
| `verified_kit_quantity` | integer | Maximum of linked verified reports |
| `created_at`, `updated_at` | datetime | |

### DuplicateCandidate

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `disaster_event_id` | UUID | |
| `report_a_id`, `report_b_id` | UUID | Unordered pair, stored once |
| `status` | `suggested`, `confirmed_same`, `rejected_distinct` | |
| `score` | number | 0 to 1, a hint only |
| `reason` | string | |
| `created_at` | datetime | |
| `decided_at` | datetime or null | |
| `reviewer_label` | string or null | |

### DemandRecord

Created only by a `verify` decision for relief kits.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `disaster_event_id` | UUID | |
| `village_id` | UUID | |
| `incident_id` | UUID | |
| `extracted_report_id` | UUID | |
| `commodity` | `relief_kit` | The only solver commodity |
| `reported_quantity` | integer | Non-negative |
| `verified_quantity` | integer | Non-negative |
| `urgency` | urgency enum | Taken from the verified review |
| `verification_status` | `verified` | Rows that exist are verified |
| `created_at`, `updated_at` | datetime | |

Solver input for a village is the sum, across incidents, of each incident's verified kit quantity. Reported quantities are excluded.

### Warehouse

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `disaster_event_id` | UUID | |
| `name` | string | |
| `latitude`, `longitude` | number | |
| `road_node_id` | UUID | |
| `inventory_kits` | integer | Non-negative live stock |
| `vehicle_count` | integer | Non-negative |
| `vehicle_capacity_kits` | integer | Non-negative kits per vehicle |
| `updated_at` | datetime | |

### RoadNode

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `kind` | `village`, `warehouse`, `junction` | |
| `name` | string | |
| `latitude`, `longitude` | number | |
| `village_id` | UUID or null | Set when `kind` is `village` |
| `warehouse_id` | UUID or null | Set when `kind` is `warehouse` |

### RoadEdge

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `from_node_id`, `to_node_id` | UUID | |
| `distance_km` | number | Greater than 0 |
| `travel_time_min` | integer | At least 1 |
| `status` | `open`, `closed` | Live status |
| `bidirectional` | boolean | MVP edges are bidirectional |

### AllocationRun

A run is immutable after creation except for the single approval transition from `proposed` to `approved` or `rejected`.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `disaster_event_id` | UUID | |
| `parent_run_id` | UUID or null | Set on revisions |
| `kind` | `original`, `revision` | |
| `trigger` | `manual`, `road_simulation`, `inventory_simulation`, `operational_change` | |
| `mode` | `operational`, `simulation` | `simulation` if any applied overlay is hypothetical |
| `solver_status` | `optimal`, `feasible`, `infeasible`, `timeout`, `error` | |
| `approval_status` | `proposed`, `approved`, `rejected` | |
| `approval_means_delivery` | false | Constant |
| `commodity` | `relief_kit` | |
| `input_snapshot_version` | integer | Starts at 1 |
| `input_snapshot` | object | Demand, stock, fleet, edges, disruption ids, parameters. Villages and warehouses include `road_node_id` so the copied graph can be rebuilt |
| `parameters` | object | Fairness ratio and urgency weights actually used |
| Metrics | integers and ratios | The fields required by the API contract |
| `explanation` | string | Built from the metrics |
| `live_inputs_changed` | boolean | Derived. True when live demand, stock, fleet, or closed edges differ from the snapshot |
| `created_at` | datetime | |
| `approved_at`, `rejected_at` | datetime or null | |
| `actor_label` | string or null | |

`objective_value` is an integer when a solution or incumbent exists, and null otherwise. `solver_runtime_ms` is the measured solver wall clock once a real call exists.

### AllocationItem

One stored shipment line, exposed in the API as a vehicle trip.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `allocation_run_id` | UUID | |
| `warehouse_id`, `village_id` | UUID | |
| `kits` | integer | Non-negative |
| `trips` | integer | Non-negative. Each trip uses one vehicle |
| `travel_time_min` | integer | Shortest open path |
| `distance_km` | number | Same path |

Village coverage, warehouse totals, and unmet kits are derived from these lines plus the snapshot. They are not a second allocation.

### RoadDisruption

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `disaster_event_id` | UUID | |
| `kind` | `road_closure`, `road_reopen`, `inventory_reduction` | |
| `mode` | `operational`, `simulation` | Inventory reduction is always `simulation` |
| `status` | `hypothetical`, `applied`, `superseded` | |
| `road_edge_id` | UUID or null | |
| `warehouse_id` | UUID or null | |
| `resulting_inventory_kits` | integer or null | Simulation result, not a live write |
| `note` | string or null | |
| `actor_label` | string | |
| `created_at` | datetime | |

### AuditEvent

| Field | Type | Notes |
| --- | --- | --- |
| `id` | UUID | |
| `disaster_event_id` | UUID | |
| `event_type` | enum | See the API contract |
| `allocation_run_id` | UUID or null | |
| `entity_type` | string | |
| `entity_id` | UUID | |
| `summary` | string | No phone numbers and no raw SMS |
| `actor_label` | string | `system` or an official label |
| `payload` | object | Identifiers and numbers only |
| `created_at` | datetime | |

### Relationships

- A disaster event has many villages, warehouses, messages, reports, incidents, demand records, runs, disruptions, and audit events.
- A village has one road node. A warehouse has one road node.
- A message has one extracted report.
- A report may belong to one incident.
- A duplicate candidate links two reports.
- A demand record belongs to one verified report, one incident, and one village.
- An allocation run has many allocation items and an optional parent run.
- A disruption may be cited by a later revision snapshot. Citing it does not edit the parent run.

## Assumptions

- The active event and the demo villages, warehouses, and roads will be seeded and labelled `demonstration`. They are not a live picture of a current cyclone.
- Officials are one shared operator role. There is no multi-user directory in the MVP.
- The monitored set is small enough for one CP-SAT call with a 5 second limit.
- Direct trips are an acceptable fleet model for the demo. The product must not claim multi-stop routing.
- Human verification of every report is acceptable for a hackathon demo and is safer than auto-accepting high confidence.
- Not storing phone numbers is acceptable because the MVP does not send reply SMS.

## Implementation status

| Piece | State |
| --- | --- |
| This design and the API contract | Written |
| FastAPI, database, solver, messaging | Running locally on SQLite |
| Frontend | Not started. Codex owns it |
| Benchmark results | Stored synthetic file. Missing file stays `not_run` |
