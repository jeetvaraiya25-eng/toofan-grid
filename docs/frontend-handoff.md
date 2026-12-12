# Frontend handoff

**Status: specification for Codex. The frontend is not started.** Read [frontend-integration-guide.md](frontend-integration-guide.md) and [codex-audit-handoff.md](codex-audit-handoff.md) with this file. The backend simulator, review, duplicate decision, allocation, comparison, and stored benchmark routes are implemented. Gemini can extract when configured. Twilio and Featherless are not confirmed live inbound or completion integrations. Cursor does not add pages, components, or TypeScript types under `frontend/`. Generate client types from [openapi.yaml](openapi.yaml). If this note and the OpenAPI file disagree, the OpenAPI file is the payload source of truth and both documents should be corrected together.

Visual design, colour, and component styling are Codex's choices. This note only fixes information architecture, the data each page needs, and the states that must stay honest.

## Product

Toofan Grid is a human-controlled cyclone decision-support tool for an Odisha demo. Citizens would send SMS, which needs cellular service and does not need mobile internet. Officials review those reports, look at a solver recommendation, try a road or stock disruption, and approve or reject a plan.

Approval does not mean kits were delivered. A simulated SMS is not a carrier message. A village that has not reported has an information gap, not a demand figure. Rescue and medical needs are shown and are not converted into relief kits.

## Personas

| Persona | What they can do |
| --- | --- |
| Public visitor | Read the landing page and aggregate counts. No message text, no review actions, no inventory edits |
| Operator | One shared demo role. Reviews reports, edits warehouses, runs the solver, simulates disruptions, approves or rejects, and reads the audit log |

There is no account-management screen in the MVP. The operator client sends `Authorization: Bearer` with the token supplied outside the repository. Do not embed a real token in the frontend source.

## Navigation

Public route:

- Landing

Operator routes:

- Emergency control room
- Live intelligence
- Village details, reached from the dashboard, the map, or intelligence
- Resources
- Relief optimisation
- Disruption and scenario simulator
- Evidence Lab
- Audit and decision history

Suggested paths are in [implementation-plan.md](implementation-plan.md). Labels matter more than the path strings.

## Shared client behaviour

- JSON fields are `snake_case`.
- Times are UTC ISO 8601. Show them in a readable form and keep the timezone obvious.
- Distances are kilometres. Travel times are whole minutes. Inventory and demand are whole relief kits. Coverage fields are ratios from 0 to 1, already rounded to 4 decimal places. Display them as percentages.
- Poll `GET` endpoints that back the control room, intelligence, and disruption pages every 5 seconds while the tab is visible. Stop polling while it is hidden. Do not open a WebSocket.
- Page states, in addition to the happy path:
  - **Loading.** The request is in flight and there is no data yet.
  - **Empty.** The request succeeded and the collection or active event is empty. Say what is missing.
  - **Error.** Show `error.message` from the standard error body. Keep field issues next to forms.
  - **Unavailable.** An integration's `state` is `unavailable` or `not_configured`. Name the integration. Do not replace it with fake successes.
  - **Not run.** Benchmark `status` is `not_run`. Show that sentence. Do not plot zeros.
- `data_origin: simulator` and event `data_origin: demonstration` stay visible as badges. Do not relabel them as live carrier traffic or as an official situation report.
- Maps need a non-map alternative on the same page: a table of the same villages, warehouses, and edges. Colour must not be the only sign of open versus closed, or of approval status.
- Interactive controls are usable with a keyboard. Form fields have visible labels. The layout should work at 375 pixels wide and on a desktop width. Aim for WCAG 2.2 AA contrast and non-text alternatives. Exact chrome is not specified here.
- The public landing page must not request operator endpoints.

## Pages

### 1. Public landing

Purpose: explain the product and its limits without showing citizen reports.

Endpoints:

- `GET /health`
- `GET /api/v1/public/overview`

Show the product summary, the cellular-versus-internet distinction, the human-approval limit, and aggregate counts from the overview. If `disaster_event` is null, show an empty demo state. If health fails, show an error and no invented counts.

Do not add a form that sends an SMS, and do not show raw messages.

### 2. Emergency control room

Purpose: the operator's home for the active event.

Endpoints:

- `GET /api/v1/disaster-events/active`
- `GET /api/v1/dashboard/summary`
- `GET /api/v1/dashboard/village-statistics`
- `GET /api/v1/dashboard/resources`
- `GET /api/v1/dashboard/activity`
- `GET /api/v1/integrations`
- `GET /api/v1/verification-queue`

Poll the dashboard reads. Show verification count with the sentence that silence is not demand. Show integration rows that are not `available`. Recent activity is the audit feed, short, with a link to the audit page.

If there is no active event, the rest of the dashboard is an empty state, not a set of zeros that imply a measured operation.

### 3. Live intelligence and report review

Purpose: see incoming messages, correct extraction, and decide duplicates.

Endpoints:

- `GET /api/v1/messages`
- `GET /api/v1/messages/{message_id}`
- `GET /api/v1/extracted-reports`
- `GET /api/v1/extracted-reports/{report_id}`
- `POST /api/v1/extracted-reports/{report_id}/reviews`
- `GET /api/v1/duplicate-candidates`
- `POST /api/v1/duplicate-candidates/{candidate_id}/decisions`
- `POST /api/v1/messages/simulations`
- `GET /api/v1/villages` for the village selector

The simulator form posts `raw_text`, `language_hint`, and the active event id. It must be titled as a simulator. It has no phone field. Send a new UUID `Idempotency-Key` per submission. A 409 on replay tells the operator the key was reused with a different body.

A report in `extraction_failed` or `needs_review` opens a form whose JSON fields are `decision`, `village_id`, `safety_status`, `urgency`, `verified_kit_quantity`, `other_needs`, and `reviewer_label`. `other_needs` accepts only `rescue`, `medical`, and `other`. Submitting verify or reject is explicit. Show evidence quotes beside the fields they support. If evidence is empty, say the model did not ground that field.

Duplicate rows show both reports, the score, and the reason. Confirm and reject are separate buttons. Copy should say that confirming keeps the maximum verified kit quantity, not the sum.

The verification queue can live on this page as well as on the dashboard. Those rows have no kit demand.

### 4. Village details

Purpose: one village's contact status, reports, and demand.

Endpoints:

- `GET /api/v1/villages/{village_id}`
- `GET /api/v1/villages/{village_id}/reports`
- `GET /api/v1/villages/{village_id}/demand`
- `GET /api/v1/road-network` for the local edges if the map is on this page

Show `contact_status` apart from report urgency. For `verification_required`, say that no relief-kit demand has been verified. Show reported kit quantity and verified kit quantity as different numbers. List non-kit needs without adding them into the kit total. Show whether the village is reachable.

A 404 means the id is not in this event. Do not fall back to a neighbouring village.

### 5. Resource and warehouse management

Purpose: see depots and change live stock and fleet.

Endpoints:

- `GET /api/v1/warehouses`
- `GET /api/v1/warehouses/{warehouse_id}`
- `PATCH /api/v1/warehouses/{warehouse_id}/inventory`
- `PATCH /api/v1/warehouses/{warehouse_id}/fleet`
- `GET /api/v1/demand/verified`
- `GET /api/v1/road-network`

The map plots warehouse and village nodes and the edges. Edge `status` is the only source for open versus closed. An empty graph is an empty map plus an empty table.

Inventory and fleet forms send non-negative integers. Show 422 details on the fields. After a save, the page shows the updated warehouse. It does not claim that older plans were recalculated.

Verified demand on this page is read-only context for the next solve.

### 6. Relief optimisation

Purpose: generate a recommendation and accept or reject it.

Endpoints:

- `GET /api/v1/allocation-parameters`
- `POST /api/v1/allocation-runs`
- `GET /api/v1/allocation-runs`
- `GET /api/v1/allocation-runs/{run_id}`
- `POST /api/v1/allocation-runs/{run_id}/approval`

The form exposes the fairness ratio within the documented minimum, maximum, and step. Urgency weights use the documented bounds and the required order. Defaults come from the parameters endpoint.

The result view shows every allocation field the contract returns, including solver status, unmet kits, critical coverage, worst-served coverage, fairness shortfalls, trips, unreachable villages, constraint violations, runtime, objective, snapshot version, and the explanation. Null coverage stays null. An empty shortfall list means no reachable village missed the target. It does not mean the field failed to load.

Approve is enabled only when status is `optimal` or `feasible` and approval status is `proposed`. Reject is available for any `proposed` run. After a decision, the buttons go away. Always show that approval is not delivery. If `live_inputs_changed` is true, tell the operator the live inputs have drifted and that a new original run is required to capture them. Do not edit the displayed plan in the browser. `POST` approval with `decision: approve` on an operational run in that state returns 409 `conflict`. Rejection of the same run is still allowed. A simulation run may still be approved; that approval is not dispatch.

History is the list endpoint, newest first, with kind, status, and approval.

### 7. Disruption and scenario simulator

Purpose: separate a what-if from a live road change, then compare plans.

Endpoints:

- `POST /api/v1/disruptions/road-closures`
- `POST /api/v1/disruptions/road-reopens`
- `POST /api/v1/disruptions/inventory-simulations`
- `GET /api/v1/disruptions`
- `POST /api/v1/allocation-runs/{run_id}/revisions`
- `GET /api/v1/allocation-comparisons`
- `GET /api/v1/road-network`
- `GET /api/v1/warehouses`

The mode control defaults to `simulation`. Operational close and reopen must say that the live map will change and that existing plans will not be rewritten. Inventory reduction is simulation only. The form must not offer a live stock wipe on this page. Live stock stays on the resources page.

A revision is requested from a selected parent run and a set of disruption ids. The comparison view places baseline and revised totals side by side, then a village table with allocated kits and reachability before and after. If `same_demand_snapshot` is false, say the two runs are not the same demand picture.

Do not animate a hypothetical closure onto the live edge style. Show hypothetical edges in the comparison, and live `status` on the operational map.

### 8. Evidence Lab

Purpose: show benchmark metadata and, later, real scores.

Endpoints:

- `GET /api/v1/benchmarks`
- `GET /api/v1/benchmarks/results`
- `GET /api/v1/benchmarks/comparisons`
- `GET /api/v1/benchmarks/scenarios/{scenario_id}`

When `status` is `not_run`, the page says no benchmark has been run and renders no bars, no zeros, and no sample objective. When `status` is `failed`, show the error string and no accuracy. When `status` is `available`, plot only the numbers in that payload: critical coverage, total coverage, worst-served coverage, fairness shortfall, travel time, and violation counts, by strategy. Extraction and duplicate scenarios use their own fields. Label the whole lab as synthetic, not as field validation.

Known scenario ids are `balanced-01`, `shortage-01`, `closure-01`, `extraction-01`, and `duplicates-01`. An unknown id is a 404.

### 9. Audit and decision history

Purpose: show the append-only record.

Endpoints:

- `GET /api/v1/audit-events`

Filters are `event_type`, `allocation_run_id`, `occurred_from`, and `occurred_to`. The list shows time, actor, type, and summary. Do not expect raw SMS or phone numbers in `payload`. An empty filter result is an empty list, not an error.

Link an allocation run id to the optimisation page.

## Map data

Use Leaflet with OpenStreetMap tiles. Plot:

- Village and warehouse coordinates from `GET /api/v1/road-network` nodes, or from the village and warehouse resources when a node id matches.
- Edges as lines between node coordinates. Do not infer a road that is not in `edges`.
- Closed edges differently from open edges, with a text label in the table.

The MVP graph is small. Request the whole network once per page load and refresh it on the poll used by that page if the page shows live closures.

## Allocation visualisation

On the optimisation page, show:

- A village table: demand, allocated, unmet, coverage, urgency, reachable, fairness shortfall.
- A warehouse table: stock in the snapshot, kits shipped, vehicles used.
- A trip list: warehouse, village, trips, kits, minutes, kilometres.
- Unreachable villages in their own list.
- Solver status and approval status as text, not colour alone.

Charts are optional. If used, they must read these fields and include the unreachable kits in the unmet total rather than dropping them.

## Approval controls

One approve button and one reject button, each with an actor label. Disable approve when the contract forbids it. Surface 409 as a conflict message. After success, render the returned run rather than assuming the local status flipped.

## Distinction the UI must keep

| Kind | How it appears |
| --- | --- |
| Live operational road | Edge `status` on the road network |
| Hypothetical disruption | Disruption `mode: simulation` and comparison data |
| Simulator message | `source` and `data_origin` of `simulator` |
| Provider message | `source` of `twilio`, `exotel`, or `android_sms`. Show `android_sms` only as a stored webhook until the integration state is `available`. It is not `available` merely because a signing key is set |
| Demonstration event | `data_origin: demonstration` |
| Missing benchmark | `status: not_run` |
| Failed extraction | Report `status: extraction_failed` |
| Approved recommendation | `approval_status: approved` and `approval_means_delivery: false` |
