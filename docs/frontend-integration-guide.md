# Frontend integration guide

The control room is not started. Codex implements it against this API. Do not invent fields or scores.

## Local API

- Base URL: `http://localhost:8001`
- Health: `GET /health` with no token
- Public overview: `GET /api/v1/public/overview` with no token. It has no message text.
- Every other `/api/v1` route needs `Authorization: Bearer <operator token>`
- The token belongs in a server-side environment variable such as `OPERATOR_API_TOKEN`. Do not put it in `NEXT_PUBLIC_` or any browser bundle.
- Browser calls to the API need the origin in `CORS_ALLOW_ORIGIN`. The API allows `Authorization`, `Content-Type`, and `Idempotency-Key`.
- Simulator writes also need an `Idempotency-Key` UUID.

## What is actually running

Reads, allocation, the labelled SMS simulator, structured SMS parsing, extraction review, duplicate decisions, disruptions, comparisons, approval, audit, explanations, certificates, counterfactuals, verification priority, and stored benchmark reads.

Gemini is the primary extractor when `AI_PROVIDER=gemini` and `GEMINI_API_KEY` plus `GEMINI_MODEL` are set. The checked local model id is `gemini-3.5-flash-lite`. A failed Gemini call does not call Featherless. Featherless is used only when `AI_PROVIDER=featherless`.

Twilio's webhook exists and returns 501 until credentials are configured. Exotel returns 501. SMS Gateway for Android is `POST /api/v1/webhooks/android-sms/sms`. It returns 501 until `SMS_GATEWAY_SIGNING_KEY` is set, then requires `X-Timestamp` and `X-Signature`. The response is `accepted`, `replayed`, or `ignored` and contains no message text and no phone number. One carrier SMS was confirmed by a person and recorded in `benchmark/results/carrier-sms-2026-12-12.json`. The `android_sms` integration state stays `unavailable` because a stored webhook is not automatically treated as a carrier delivery. The simulator is not a cellular carrier. Citizen SMS needs cellular connectivity and does not need mobile internet. A phone with no cellular coverage cannot send SMS. The integration name `android_sms` stays `unavailable` until a person confirms a carrier delivery. Do not show it as a live inbox before that.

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

The stored run is synthetic. The current extraction record scores 43 completed Gemini calls. Seventeen further held-out messages were rate-limited and are not zeros. Duplicate precision of 1.0 is on a synthetic set that uses the same place markers as the rule. Fairness does not override critical unmet demand.

`GET /api/v1/benchmarks` returns `revised_suite`. `historical_proportional_allocated_kits` is the proportional suite total read from `benchmark/results/benchmarks.json` (897 in the stored file). `proportional_allocated_kits` is the later descending-quota suite read from its own file (1183 in the stored file). Either count is null when its file is missing or unreadable, or when the stored quantity is negative, a boolean, or not an integer. Zero is a stored total. A bad file does not hide the other file and does not turn the benchmark read into an HTTP 500. `replaces_historical_rows` is false. Read `revised_suite.file` for that suite. Do not present either number as production accuracy. Display `objective_value_exact` whenever an allocation objective may exceed `9007199254740991`. The JSON number `objective_value` remains for existing clients.

## What changed for the control room

- `GET /api/v1/public/overview` `latest_allocation` is the latest **approved operational** run. It includes `mode`. A simulation is not shown there. `mode` is `operational` or `simulation`.
- Approving a run whose `mode` is `simulation` returns 409. Approval of an operational run does not cancel an older approval and does not consume inventory. The public overview and the dashboard summary both follow `approved_at`, then the greater run id. The audit payload lists prior approved operational run ids. The bearer token is a shared operator credential, not an identified person. Show `actor_label` as a label.
- `GET /api/v1/audit-events?event_type=report_corrected` returns correction events. Counterfactual `allocated_kits_delta` ranks positive, then zero, then negative. Null means that scenario was not measured and sorts last. Zero is a real measured change.
- Review `decision` may be `verify`, `reject`, or `correct`. `correct` changes the kit quantity of a report that is already verified and writes `report_corrected`. It does not change the village. A village total above 10000 verified kits returns 422 and is not truncated.
- Confirming a duplicate returns 409 when the suggestion is stale, the reports are in different villages, or the decision contradicts an existing confirmation. Demand does not change on that 409.
- Counterfactual rows include `target_warehouse_id`, `target_before`, and `target_after` for the warehouse that was changed. `mutates_operations` stays false.
- The certificate checks stored distance as well as travel time. `limitations` says it is not a formal proof of global optimality.
- A verified village whose last message is older than the freshness window appears in the verification queue as a stale contact. Its known kit demand stays on the village. Silence is still not new demand.
- Android SMS idempotency is the device id plus the message id. The integration `detail` string separates configuration, the historical carrier test, and current health. `unavailable` does not mean the historical test failed, and it does not mean the tunnel is up.
- Messages that look like one-time passwords are not sent to a model. A relief request that also contains those words is still accepted.

## Allocation intelligence

These reads use the stored snapshot. They do not call a language model and they do not change inventory, roads, or approval.

- `GET /api/v1/allocation-runs/{run_id}/explanation` — `villages`, `solver_status`, `proven_optimal`, `limitations`. Reasons are observations.
- `GET /api/v1/allocation-runs/{run_id}/bottlenecks` — `resources`, `unmet_demand_kits`, `unreachable_villages`. A full warehouse is not proof that it is the only bottleneck.
- `POST /api/v1/allocation-runs/{run_id}/counterfactuals` — copied solves named `add_one_vehicle`, `add_ten_kits`, `add_five_capacity`, and `reopen_closed_roads` when the snapshot has a closed edge. Each scenario has `allocated_kits_delta` and `mutates_operations: false`. A delta of 0 is a measured result. HTTP 429 `busy` means this process is already at its solver or extraction cap. That cap is not shared across workers.
- `GET /api/v1/allocation-runs/{run_id}/certificate` — `valid`, `violation_count`, `snapshot_sha256`, `certificate_kind`. This is an independent constraint check, not a formal proof. `proven_optimal` is true only when `solver_status` is `optimal`.
- `GET /api/v1/verification-priorities` — `demand_implied` is false. `priority_band` is a contact-review score, not relief-allocation priority.

Structured SMS uses `KIND | KEY=VALUE`, for example `HELP | VILLAGE=Synthetic Danpur | KITS=8`. The extractor text says it is not a language model. `PEOPLE` does not become kits. A malformed structured line is `extraction_failed`.

Verify requires `village_id`, `safety_status`, `urgency`, and `verified_kit_quantity`. Until that call succeeds, verified demand does not change.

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
