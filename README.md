# Toofan Grid

Toofan Grid is an AI-assisted cyclone response and relief-allocation platform, designed first for Odisha, India, and built for HackOdisha 6.0.

Citizens will be able to report safety status and relief needs by SMS in Odia, Hindi, English, or a mix of those languages. SMS does not require mobile internet. It does require cellular connectivity. Officials will use a web control room to review reports, inspect an allocation plan produced by a mathematical solver, simulate road closures, and approve or reject recommendations.

The platform is **human-controlled decision support**. It is not an autonomous emergency-response system. It does not dispatch vehicles, release stock, or declare a village's needs on its own.

## Development status

**Under development.** The shared contract is written. The backend serves reads, allocation, disruptions, approval, and audit locally on port 8001.

Implemented in `backend/`: FastAPI, configuration, SQLAlchemy models, Alembic revisions through `0004_objective_bigint`, a synthetic Odisha-inspired seed, the read endpoints, OR-Tools CP-SAT allocation, NetworkX shortest paths, warehouse updates, disruptions, revisions, approval, audit history, the labelled SMS simulator, a structured SMS parser, a Twilio webhook adapter, human review, duplicate suggestions, Gemini extraction, allocation explanations, bottleneck notes, counterfactual solves, solution certificates, verification priority, and stored synthetic benchmark reads.

One carrier SMS was received on 12 December 2026 and is recorded, without a phone number, in `benchmark/results/carrier-sms-2026-12-12.json`. That record is historical. It does not mean a gateway is online now. The listener that received it was left running and has not been restarted onto the later code.

The following are **not** implemented or **not** verified:

- Next.js control room or any other frontend
- A second carrier SMS, or a replay of the first one from the phone
- A confirmed Featherless completion (an earlier call returned HTTP 402; it was not purchased or retried)
- Exotel, because its inbound payload is not verified
- A hosted PostgreSQL database (temporary local UTF-8 clusters passed migration checks, then were stopped)
- A new live Gemini evaluation in this remediation (no credits were purchased)
- Deployment to Vercel, Render, Railway, or any other host

Stored benchmark numbers come from `benchmark/run_benchmarks.py`. They are synthetic. The seed is a labelled synthetic scenario. Nothing here should be treated as a working disaster-response system.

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

The design and the shared contract are written. The backend read API can be run locally. It is not deployed.

- [docs/architecture.md](docs/architecture.md)
- [docs/api-contract.md](docs/api-contract.md) and [docs/openapi.yaml](docs/openapi.yaml)
- [docs/optimization-model.md](docs/optimization-model.md)
- [docs/benchmark-methodology.md](docs/benchmark-methodology.md)
- [docs/frontend-handoff.md](docs/frontend-handoff.md)
- [docs/implementation-plan.md](docs/implementation-plan.md)

Persistent instructions for implementation sessions are in [AGENTS.md](AGENTS.md).

## Planned technology stack

Backend runtime dependencies are listed in `backend/requirements.txt` and installed into `backend/.venv`. Frontend, solver, and messaging libraries are not installed yet.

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

Frontend and backend are developed in parallel against [docs/openapi.yaml](docs/openapi.yaml). Cursor owns backend, data, APIs, messaging, extraction, optimisation, routing, tests, benchmarks, documentation, GitHub, and deployment. Codex owns the frontend and frontend API integration. Frontend files are not changed without explicit permission.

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

Copy `.env.example` to `.env` for local secrets. `.env` is gitignored. Twilio is not a verified inbound channel for Indian mobiles. Exotel is not configured. Gemini is the primary extractor when `AI_PROVIDER=gemini` and a key are set. Featherless is used only when `AI_PROVIDER=featherless`. No database URL in the example file is live.

When messaging work starts, local development and tests must keep working if Twilio, Exotel, Featherless, or a hosted database is unavailable. The SMS simulator used for that path must be clearly labelled and must not be described as a carrier integration.

## Backend local development

Run these commands from the repository. Python 3.12 is the version this backend was installed with. The virtual environment stays inside `backend/.venv`.

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
export APP_ENV=development
export OPERATOR_API_TOKEN=local-dev-token
export DATABASE_URL=sqlite:///./toofan_dev.db
alembic upgrade head
python -m app.seed
uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Leave `DATABASE_URL` empty to use the same SQLite file. Production refuses an empty URL and refuses SQLite. A failed PostgreSQL connection stays failed.

In another shell, from `backend/` with the same environment:

```bash
source .venv/bin/activate
pytest
curl http://127.0.0.1:8001/health
curl http://127.0.0.1:8001/docs
curl -H "Authorization: Bearer local-dev-token" http://127.0.0.1:8001/api/v1/dashboard/summary
```

From the repository root, after the backend environment can see `.env`:

```bash
backend/.venv/bin/python benchmark/run_benchmarks.py
```

Libraries used for the running backend include FastAPI (MIT), SQLAlchemy (MIT), Alembic (MIT), Pydantic (MIT), OR-Tools (Apache-2.0), NetworkX (BSD-3-Clause), and google-genai (Apache-2.0). The demonstration data is synthetic. It is not a validation against a real cyclone.

Swagger is at `http://127.0.0.1:8001/docs`. Port 8000 is left free because another local application uses it. The seed prints `seeded` the first time and `already_seeded` after that. It does not replace an existing event. `.venv` and `toofan_dev.db` are gitignored.

## Limitations

- There is no license file yet.
- The SMS simulator is labelled and is not a cellular carrier. Citizen SMS needs cellular connectivity and does not need mobile internet.
- Featherless is not configured here. Without a key, only explicit SAFE and "N relief kits" phrases are parsed, and that parser is not multilingual AI.
- Twilio's India guidelines say two-way SMS is not supported. The webhook is implemented and stays unavailable until credentials exist. No inbound SMS has been received.
- Exotel stays unavailable. Its payload was not verified.
- The benchmark runner and the frontend are not running.
- The seed is synthetic. No real citizen records are stored. Phone numbers are not stored.
- The solver recommends kit quantities. An extraction model does not. Approval does not dispatch a vehicle or consume stock. Fairness is a soft target.
- Hackathon submission materials must follow the organiser's AI-usage disclosure rules. That disclosure is separate from Git history. Git commits use the repository owner's identity and do not carry AI co-author trailers.

## Next stage

The read API is in place. Messaging, extraction, allocation, benchmarks, and deployment are still ahead. Benchmark results do not exist. The numbers in the allocation example are the hand-worked textbook instance, not a solver run and not a benchmark.
