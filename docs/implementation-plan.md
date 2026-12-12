# Implementation plan

Cursor builds the backend. Claude builds the frontend from [openapi.yaml](openapi.yaml) and [frontend-handoff.md](frontend-handoff.md). Cursor does not edit `frontend/`. Contract changes update `docs/api-contract.md` and `docs/openapi.yaml` together.

## Priorities

A working demo path matters more than every optional endpoint. Keep infrastructure and documentation lean.

P0 is the product an official can actually run:

- Labelled SMS simulation, plus a real provider attempt. If the provider cannot be used, the simulator stays and is labelled as a simulator.
- Extraction or a visible extraction failure, human verification, and verified kit demand.
- Allocation, a road disruption, a revised plan, approval, and the audit list.
- Reproducible benchmark execution that writes real result files. The API must not invent scores before that.
- Deployment of the working application.

P1 is useful after that path is real. P2 is later scope.

## Done in the backend foundation

- FastAPI app, configuration, CORS, errors, operator auth, health, and readiness.
- SQLAlchemy models, initial Alembic migration, SQLite for local development, PostgreSQL when configured.
- Idempotent synthetic Odisha-inspired seed. No allocation results and no benchmark results.
- Read APIs backed by that database: public overview, integrations, dashboard, villages, verification queue, road network, warehouses, and verified demand.

Not done yet: simulator ingest, provider webhooks, extraction, review writes, solver, disruption writes, benchmark runner, deployment.

## Remaining P0

| Step | Work | Acceptance |
| --- | --- | --- |
| P0.3 | Simulator ingest with idempotency. Attempt Twilio if credentials and the vendor format are available. Otherwise keep the simulator and leave the webhook at 501 | Replay is stable. Provider traffic is labelled only when it really came from the provider |
| P0.4 | Extraction client. Failure stores the message and does not invent fields | A down model does not create a kit count |
| P0.5 | Review, duplicates, verification queue writes | Only verify creates kit demand. Silence stays off the demand vector |
| P0.6 | Warehouse inventory and fleet updates | Negative stock is rejected. Old snapshots stay |
| P0.7 | CP-SAT allocation, including the hand-worked textbook case as a unit test | Objective 3267 is asserted by the test, not published as a benchmark |
| P0.8 | Road and inventory disruption, revision, comparison | Simulation does not change live state. Parent quantities stay |
| P0.9 | Approval and audit list | Infeasible runs cannot be approved. Approval is not delivery |
| P0.10 | Benchmark runner for the seeded scenarios, then the API reads those files | Until the runner writes a file, the API stays `not_run` |
| P0.11 | Control room against the live API | Claude's work |
| P0.12 | Deploy the working backend and frontend | Only the features that actually run. No fake scores on the deployed site |

## P1

| Item | Why it waits |
| --- | --- |
| Extraction and duplicate benchmark fixtures | Needs the real extractor or an explicit failed record |
| Optional paraphrase of the allocation explanation | Only with a check that every integer matches the run |
| Charts of a real benchmark file | Needs P0.10 output |

## P2

| Item | Boundary |
| --- | --- |
| Exotel, after the vendor payload is verified | Do not invent the form fields |
| Multi-stop routing | The MVP is one direct trip per vehicle |
| More than one relief commodity | Rescue and medical stay visible and out of the kit model |
| Larger graphs or a live map extract | Needs an explicit limit change |
| WebSockets, multi-user accounts, multiple active events | Polling and one operator are enough for now |

## Out of scope

- Autonomous dispatch, or approval that means a vehicle was sent.
- Treating silence as kit demand.
- Letting a language model choose quantities.
- Hardcoded solver output or sample JSON presented as a live run.
- Storing or logging phone numbers.

## Parallel boundary

| Owner | May change | Must not change |
| --- | --- | --- |
| Cursor | `backend/`, `benchmark/`, `data/`, `docs/`, root project files | `frontend/` |
| Claude | `frontend/` | Backend solver behaviour. Ask for a contract change instead of coding around a wrong API |

Suggested frontend routes: `/`, `/control-room`, `/intelligence`, `/villages/[villageId]`, `/resources`, `/optimisation`, `/disruptions`, `/evidence`, `/audit`.
