# Frontend integration guide

The control room is not started. Claude implements it against this API. Do not invent fields or scores.

## Local API

- Base URL: `http://localhost:8001`
- Health: `GET /health` with no token
- Public overview: `GET /api/v1/public/overview` with no token. It has no message text.
- Every other `/api/v1` route needs `Authorization: Bearer <operator token>`
- The token belongs in a server-side environment variable such as `OPERATOR_API_TOKEN`. Do not put it in `NEXT_PUBLIC_` or any browser bundle.
- Browser calls to the API need the origin in `CORS_ALLOW_ORIGIN`. The API allows `Authorization`, `Content-Type`, and `Idempotency-Key`.
- Simulator writes also need an `Idempotency-Key` UUID.

## What is actually running

Reads, allocation, the labelled SMS simulator, extraction review, duplicate decisions, disruptions, comparisons, approval, audit, and stored benchmark reads.

Gemini is the primary extractor when `AI_PROVIDER=gemini` and `GEMINI_API_KEY` plus `GEMINI_MODEL` are set. The checked local model id is `gemini-3.5-flash-lite`. A failed Gemini call does not call Featherless. Featherless is used only when `AI_PROVIDER=featherless`.

Twilio's webhook exists and returns 501 until credentials are configured. No inbound SMS has been received. Exotel returns 501. The simulator is not a cellular carrier. Citizen SMS needs cellular connectivity and does not need mobile internet. A phone with no cellular coverage cannot send SMS.

## States the UI must show

- `extraction_failed` is a stored message with no guessed fields. The dashboard field `reports_extraction_failed` counts those rows. `reports_needs_review` does not include them.
- Unverified reports do not change `verified_kit_demand`.
- Duplicate suggestions are not merges. `confirm_same` keeps the maximum verified kit quantity. `reject_distinct` leaves both quantities.
- The verification queue lists `verification_required` villages and villages whose last message is older than `CONTACT_FRESHNESS_HOURS`. `demand_implied` is false. Silence is not demand.
- Allocation approval does not dispatch a vehicle. `approval_means_delivery` is false.
- An operational approval returns 409 when `live_inputs_changed` is true.
- Benchmark `status: not_run` means no file has been stored. Do not plot zeros. `status: available` uses only the numbers in the payload.
- Integration `state` is `available`, `unavailable`, or `not_configured`. A configured key is not the same as a verified provider.

## Comparison

`GET /api/v1/allocation-comparisons?baseline_run_id=&revised_run_id=` returns kit deltas and `route_deltas`. A route row can change when travel time changes even if the village kit total does not. Use `route_deltas` for the changed-route view.

## Evidence Lab

- `GET /api/v1/benchmarks`
- `GET /api/v1/benchmarks/results`
- `GET /api/v1/benchmarks/comparisons`
- `GET /api/v1/benchmarks/scenarios/{scenario_id}`

Known named scenarios include `balanced-01`, `shortage-01`, `closure-01`, `closure-01-original`, `extraction-01`, and `duplicates-01`. Additional synthetic ids look like `suite-01`. Unknown ids return 404.

The stored run is synthetic. Extraction field accuracy on the 12-message set is not production accuracy. Duplicate precision is not perfect. Fairness does not override critical unmet demand.

## Commands

```text
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cd ..
# put secrets only in the gitignored .env
cd backend
.venv/bin/alembic upgrade head
.venv/bin/python -m app.seed
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001
.venv/bin/pytest -q
cd ..
backend/.venv/bin/python benchmark/run_benchmarks.py
```
