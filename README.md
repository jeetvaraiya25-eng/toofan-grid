# Toofan Grid

Toofan Grid is an AI-assisted cyclone response and relief-allocation platform, designed first for Odisha, India, and built for HackOdisha 6.0.

Citizens will be able to report safety status and relief needs by SMS in Odia, Hindi, English, or a mix of those languages. SMS does not require mobile internet. It does require cellular connectivity. Officials will use a web control room to review reports, inspect an allocation plan produced by a mathematical solver, simulate road closures, and approve or reject recommendations.

The platform is **human-controlled decision support**. It is not an autonomous emergency-response system. It does not dispatch vehicles, release stock, or declare a village's needs on its own.

## Development status

**Under development. Specification only.**

The repository contains the layout, engineering rules, and an implementation-ready contract for one vertical slice. No application code is running. The following are **not** implemented:

- Next.js control room or any other frontend
- FastAPI application, routes, or schemas
- Database models, migrations, or a live PostgreSQL / Supabase project
- SMS sending, receiving, or the SMS simulator
- Featherless (or any other) model calls and information extraction
- Duplicate detection, village verification, or demand aggregation
- The OR-Tools allocation engine and routing
- Benchmark datasets, scenarios, scripts, or results
- Deployment to Vercel, Render, Railway, or any other host

No external service has been configured. No benchmark number in this repository exists, because no benchmark has been run. Simulated behaviour must stay labelled as simulated once it is built. Nothing here should be treated as a working disaster-response system.

## Intended architecture

```text
Citizen SMS  →  messaging gateway  →  validation and extraction
                                            ↓
                                    human review queue
                                            ↓
                     verified reports + inventory + roads + vehicles
                                            ↓
                              mathematical allocation solver
                                            ↓
                     official control room  →  approval and audit log
```

Silence from a village is an information gap that needs contact verification. It is not evidence of relief demand. Possible duplicate reports are flagged for careful review and are not silently merged. Uncertain extractions wait for a person. Resource quantities come from a solver that must honour hard constraints and must report infeasibility and fairness shortfalls explicitly. Important decisions and every allocation revision are auditable.

The design and the shared contract are written. Nothing in them is deployed or executed.

- [docs/architecture.md](docs/architecture.md)
- [docs/api-contract.md](docs/api-contract.md) and [docs/openapi.yaml](docs/openapi.yaml)
- [docs/optimization-model.md](docs/optimization-model.md)
- [docs/benchmark-methodology.md](docs/benchmark-methodology.md)
- [docs/frontend-handoff.md](docs/frontend-handoff.md)
- [docs/implementation-plan.md](docs/implementation-plan.md)

Persistent instructions for implementation sessions are in [AGENTS.md](AGENTS.md).

## Planned technology stack

These are planned choices. They are not installed in this repository yet.

| Area | Planned technology |
| --- | --- |
| Control room | Next.js, TypeScript, Tailwind CSS, Leaflet, OpenStreetMap, Recharts |
| Backend | Python, FastAPI, Pydantic, SQLAlchemy |
| Database | PostgreSQL, with Supabase as a hosted option |
| Extraction | Featherless API through an OpenAI-compatible interface |
| Allocation | Google OR-Tools |
| Networks | NetworkX, and OSMnx where road-network data is appropriate |
| Messaging | A clearly labelled SMS simulator for development and demonstration. Twilio or Exotel only after availability is verified |
| Tests and benchmarks | pytest, pandas, NumPy, seeded scenarios |
| Hosting (later) | Vercel for the frontend. Render or Railway for the backend, subject to availability |

Frontend and backend are developed in parallel against [docs/openapi.yaml](docs/openapi.yaml). Cursor owns backend, data, APIs, messaging, extraction, optimisation, routing, tests, benchmarks, documentation, GitHub, and deployment. Claude owns the frontend and frontend API integration. Frontend files are not changed without explicit permission.

## Repository layout

```text
toofan-grid/
├── frontend/                  # Control room. Not initialised.
├── backend/
│   ├── app/
│   │   ├── routes/            # HTTP routes
│   │   ├── schemas/           # Pydantic models
│   │   ├── services/          # Use-case orchestration
│   │   ├── database/          # Persistence
│   │   ├── messaging/         # SMS adapters and simulator
│   │   ├── intelligence/      # Multilingual extraction
│   │   ├── optimization/      # Mathematical allocation
│   │   └── routing/           # Accessibility and networks
│   └── tests/
├── benchmark/
│   ├── datasets/
│   ├── scenarios/
│   ├── scripts/
│   └── results/               # Real runs only
├── data/
│   ├── geography/
│   └── synthetic/
├── docs/
├── .env.example
├── AGENTS.md
└── README.md
```

Package directories contain `__init__.py` files so later imports have a stable home. Empty directories contain `.gitkeep` files. Those files do not implement behaviour.

## Configuration

Planned external services are listed as empty placeholders in [.env.example](.env.example). Copy it to `.env` when a later stage needs local secrets. `.env` is gitignored. `.env.example` is tracked and must remain free of real credentials.

Twilio and Exotel are not selected. Featherless is not connected. No database URL in the example file is live.

When messaging work starts, local development and tests must keep working if Twilio, Exotel, Featherless, or a hosted database is unavailable. The SMS simulator used for that path must be clearly labelled and must not be described as a carrier integration.

## Limitations

- There is no install step and no run step. Dependencies have not been added.
- There is no license file yet.
- Geographic and synthetic data directories are empty. No real citizen records are stored.
- Solver feasibility, fairness, duplicate handling, and human review are engineering requirements. They are not running features.
- Hackathon submission materials must follow the organiser's AI-usage disclosure rules. That disclosure is separate from Git history. Git commits use the repository owner's identity and do not carry AI co-author trailers.

## Next stage

The contract is specified and the application is not built. Implementation waits for an explicit next task. Benchmark results do not exist. The numbers in the allocation example are the hand-worked textbook instance, not a solver run and not a benchmark.
