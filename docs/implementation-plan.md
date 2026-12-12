# Implementation plan

Cursor builds the backend. Codex builds the frontend from [openapi.yaml](openapi.yaml) and [frontend-handoff.md](frontend-handoff.md). Cursor does not edit `frontend/`. Contract changes update `docs/api-contract.md` and `docs/openapi.yaml` together.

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

Also done: warehouse inventory and fleet updates, CP-SAT allocation, road and inventory disruptions, revisions, comparisons, approval, and the audit list. Hypothetical disruptions do not change live stock or roads. Approval does not consume stock.

Also done: labelled SMS simulator, Twilio signature webhook (not a verified inbound SMS), human review, duplicate suggestions, and the Featherless client shell. Exotel stays unavailable. No live model extraction has been run.

Also done: Gemini extraction when configured, stored synthetic benchmarks, and benchmark read APIs. Featherless remains an explicit alternative and is not called after a Gemini failure.

The initial Alembic revision builds the schema with SQLAlchemy `create_all` so SQLite and PostgreSQL can each keep their partial unique indexes. Existing local databases are already stamped `0001_initial`. Automated tests upgrade a fresh SQLite file. A local `psql` client is installed, and `pg_isready` found no server, so PostgreSQL runtime was not verified.

Not done yet: a funded Featherless completion and deployment. One carrier SMS is recorded. PostgreSQL migrations and concurrency were checked on a temporary cluster that was then stopped.

## Remaining P0

| Step | Work | Acceptance |
| --- | --- | --- |
| P0.3 | Confirm a real inbound SMS only if a provider can deliver one. Twilio's India guideline currently says two-way SMS is not supported | Do not mark Twilio available from a key alone |
| P0.4 | Set FEATHERLESS_API_KEY and a model id from GET /v1/models, then re-check one Odia and one Hindi message | A failed call stays extraction_failed |
| P0.5 | Control-room review is implemented. Keep silence off the demand vector | Already the review rule |
| P0.10 | Benchmark runner for the seeded scenarios, then the API reads those files | Until the runner writes a file, the API stays `not_run` |
| P0.11 | Control room against the live API | Codex's work |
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
| Codex | `frontend/` | Backend solver behaviour. Ask for a contract change instead of coding around a wrong API |

Suggested frontend routes: `/`, `/control-room`, `/intelligence`, `/villages/[villageId]`, `/resources`, `/optimisation`, `/disruptions`, `/evidence`, `/audit`.
