# Implementation plan

**Status: plan only.** This phase does not build the items below. The order is the remaining hackathon slice: one path from a labelled SMS to an approved, audited plan, including a simulated road change and a new plan.

Cursor builds the backend. Claude builds the frontend from [openapi.yaml](openapi.yaml) and [frontend-handoff.md](frontend-handoff.md). Cursor does not edit `frontend/`. Contract changes update `docs/api-contract.md` and `docs/openapi.yaml` together before either side depends on them.

## P0 — essential working product

The demo path is:

labelled simulation → stored message → extraction or a visible extraction failure → human verify → verified kit demand → allocation → simulated road closure → revised allocation → approval → audit list.

| Step | Work | Depends on | Acceptance |
| --- | --- | --- | --- |
| P0.1 | Local PostgreSQL schema for the entities in the architecture document. Seed one `demonstration` event, a few villages, two warehouses, and a small open graph. No phone column | Contract | A village with no message is `verification_required` and has no demand row |
| P0.2 | `GET /health`, `GET /ready`, public overview, dashboard reads, integrations | P0.1 | Ready fails only when the database is down. Featherless being absent does not flip ready to false. Public overview has no message text |
| P0.3 | Simulator `POST` with `Idempotency-Key`. Replay returns the same message. A different body with the same key returns 409 | P0.1 | Records are `data_origin: simulator`. Raw text is not in the audit payload |
| P0.4 | Extraction client. On success, store fields and evidence quotes that are substrings. On failure, store `extraction_failed` and leave fields empty | P0.3 | A down model does not invent a village or a kit count. Status still reaches `needs_review` |
| P0.5 | Review verify and reject. Duplicate suggest, confirm, and reject. Verification queue | P0.4 | Only `verify` creates kit demand. Confirmed duplicates use the maximum quantity. Distinct incidents sum. Rescue and medical stay visible and out of the solver vector |
| P0.6 | Warehouse inventory and fleet patches. Road-network read | P0.1 | Negative stock is 422. Past snapshots do not change |
| P0.7 | CP-SAT model, deterministic explanation, allocation read and create | P0.5, P0.6 | The hand-worked Ratna / Kharod / Belpada case matches the integers in the optimisation document, including objective 3267. Danpur is absent from demand. An infeasible or timeout status is stored as itself |
| P0.8 | Operational and simulated road close and reopen. Inventory simulation. Revision from the parent snapshot. Comparison | P0.7 | A simulation does not change the live edge or live stock. The parent run's kit numbers stay. Comparison shows per-village deltas |
| P0.9 | Approve and reject. Audit list with filters | P0.7 | Infeasible, timeout, and error runs cannot be approved. A second decision is 409. `approval_means_delivery` is false |
| P0.10 | Benchmark endpoints return `not_run` | None | Responses contain null results. They do not contain scores from this plan or from the textbook example |
| P0.11 | Control room pages in the handoff, against the live API or an explicit empty state | OpenAPI, and the matching P0 endpoint | Claude's work. The landing page uses only public endpoints. Evidence Lab shows the not-run state |

P0 does not require Twilio, Exotel, OSMnx, WebSockets, or a published benchmark score. The solver unit test is part of P0. A result file under `benchmark/results/` is not.

Backend and frontend can proceed in parallel after this specification. The frontend should treat every P0 endpoint as real only when the backend answers it. Until then, render the documented empty, error, and `not_run` states. Do not substitute sample allocation numbers as live data.

## P1 — after the core path works

| Item | Why it waits |
| --- | --- |
| Seeded benchmark runner for `balanced-01`, `shortage-01`, and `closure-01`, writing real files the API can read | The demo must not be blocked on a scoreboard, and the files must come from the runner |
| `extraction-01` and `duplicates-01` fixtures and scores | Needs the extraction client and a real model call, or an explicit `failed` record |
| Twilio inbound webhook with signature validation | Availability and credentials are not verified. The simulator covers the demo |
| Optional paraphrase of the allocation explanation | Only with an automatic check that every integer matches the run |
| Map styling for open versus closed edges, and charts for a real benchmark file | Depends on P0 data and a real result file |

## P2 — later

| Item | Boundary |
| --- | --- |
| Exotel, after the vendor payload is verified | Do not invent the form fields |
| Multi-stop routing | The MVP explanation must not call direct trips a full routing solution |
| More than one relief commodity | Rescue and medical would need their own units and constraints |
| More than 30 villages or a live OpenStreetMap extract | Needs a stated limit change and a data source |
| WebSockets, multi-user accounts, and multiple active events | Polling and one operator are enough for the hackathon |
| Hosted deployment | Only when explicitly requested |

## Out of scope

- Autonomous dispatch or any approval that means a vehicle has been sent.
- Treating silence as kit demand.
- Letting a language model choose allocation quantities.
- Hardcoded solver output, hardcoded benchmark tables, or sample JSON presented as a live run.
- Storing or logging phone numbers.

## Parallel boundary

| Owner | May change | Must not change in this product split |
| --- | --- | --- |
| Cursor | `backend/`, `benchmark/`, `data/`, `docs/`, root project files | `frontend/` |
| Claude | `frontend/` and frontend environment examples | Backend solver behaviour. If the API is wrong, ask for a contract change rather than coding around it |

Suggested frontend routes, which Claude may rename if the navigation labels stay clear: `/`, `/control-room`, `/intelligence`, `/villages/[villageId]`, `/resources`, `/optimisation`, `/disruptions`, `/evidence`, `/audit`.
