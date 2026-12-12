# Backend readiness report

The targeted fixes after `741aa2b` are the current record. Earlier tables stay as history. Do not average extraction files. This is not a production-ready disaster system.

Sensitive messages, including an OTP that also says "help" or names relief, are stored for a person and are not sent to a model. Android and Twilio ingestion run off the event loop. The public overview and the dashboard select the operational run with the latest `approved_at`. `report_corrected` can be filtered. Clause boundaries keep "no water" from cancelling a kit request, and "delivered" or Odia `ନାହିଁ` from creating one. Counterfactual rank is positive, zero, negative, then unavailable. `objective_value_exact` is the decimal string. `revised_suite` points at the 1183-kit proportional file and keeps 897 as the historical figure. The live listener on port 8004 has still not been restarted.

## Independent audit remediation

Checked against the audit of `870ece9a45be28eb4ebde6dd1b93c2836f749cc0`. `pytest -q` reported 99 passed. OpenAPI still lists 52 operations. `PublicAllocationRef.mode`, review decision `correct`, and audit event `report_corrected` were added to the contract.

| Finding | Result |
| --- | --- |
| F01 P0 cross-village merge | Confirm rechecks both reports, the village, and the full incident. A bad or contradictory decision returns 409. The 108-kit case no longer falls to 96. |
| F02 P1 objective overflow | `objective_value` is bigint. PostgreSQL stored and returned 490168405967 and 2147483648. A real solve also stored 619281796010. |
| F03 P1 float objective | Six demands from 999 to 1004 solve as optimal with no `objective_mismatch`. Exact integers are rebuilt from the decisions. |
| F04 P1 populated SQLite upgrade | A seeded database upgrades from 0002 to head and keeps its rows. Downgrade is refused while an `android_sms` row exists. PostgreSQL downgrade to 0001 restores `raw_text` as `character varying`. |
| F05 P1 simulation ancestry | A simulation cannot be approved. A later operational road disruption does not turn that run into an operational plan. The public overview shows an approved operational run only. |
| F06 P1 demand bound | 10001 is rejected. 10000 is accepted. One more kit on the same village is rejected and the first quantity stays. |
| F07 P1 negation | The reproduced English, Hindi, decimal, and delivered-kit sentences stay at 0 kits and unknown safety or urgency. |
| F08 P1 counterfactual warehouse | Tied inventory selects one warehouse and adds one vehicle there. The other fleet is unchanged. |
| F09 P1 inference lock | A delayed extraction releases the event lock. Another writer can start a transaction during the wait. |
| F10 P1 stale contact | A verified village with kits and a ten-day-old message is `stale_contact`. The kits stay. |
| F11 route certificate | Adding 123 km to a stored shipment makes the certificate invalid. The text says it is not a formal proof. |
| F12 proportional baseline | Descending Hamilton order raised the 50-scenario proportional allocation from 897 to 1183 kits. Historical `benchmarks.json` was not overwritten. Optimisation is not better on every kit total. |
| F13 Gemini credibility | No new live Gemini call. An empty object is rejected. Rules-only and post-processed scores are stored separately. |
| F14 duplicate `h11` | The frozen 32-pair window set scores 16 true positives and 0 false positives after the lane and descriptor rules. That rescore was checked on the same frozen pairs. |
| F15 webhook replay | The same device and message id with a new envelope is one row. The live listener was not restarted. |
| F16 integration health | Detail text separates configuration, the 12 December carrier file, and unknown current health. |
| F17 gateway privacy | Password-like texts are not sent to a model. A dedicated SIM is documented. Unrelated prose can still be stored. |
| F18 approval ambiguity | Two operational runs can both be approved. The second audit row lists the first run. The token is not an individual. |
| F19 snapshot lock | Original allocation takes the active-event lock before reading the snapshot. Urgency can still come from a zero-kit verified record. That does not add kit demand. |
| F20 docs and downgrade types | The contract, handoff, and frontend guide match the code above. PostgreSQL `raw_text` downgrades to `character varying`. |

PostgreSQL evidence used a temporary UTF-8 cluster on port 54341. It is not a hosted database and it is not the listener database. Exhaustive CP-SAT checks matched 150 of 150. The six extreme objectives matched. The mathematical engine was not replaced.

Physical retest still required: restart is needed before the next carrier SMS uses the new idempotency key, the negation parser, or the password filter. That restart was not done. No new carrier SMS was sent.

External blockers: Featherless has no live completion. Gemini quota was not re-checked and no credits were purchased. `pip-audit` is not installed. The service is not deployed. The shared bearer token does not identify an operator. Process-local solver and inference caps are not shared across workers.

## Quality improvement check

| Item | Evidence | Remaining limit | Status |
| --- | --- | --- | --- |
| Carrier SMS | `benchmark/results/carrier-sms-2026-12-12.json`. One signed delivery, Gemini extraction, human verify, demand 90 to 94, allocation 90 with 4 unmet, fleet bottleneck, certificate valid. | No second delivery was observed. Replay was not exercised by the phone. | PASS |
| Duplicate detection | v2 comparison reproduced precision 0.9000 and recall 0.5625. Current detector on the same pairs: precision 1.0, recall 0.9375 under the old incident gold, with the only miss outside the six-hour window. Held-out v3, scored once: precision 1.0, recall 0.9375, F1 0.9677. One false negative, `h11`. | A suggestion still needs a person. Transitive closure is not applied. | PASS |
| Gemini extraction | Prior English `provider_error` retried as rescue with 0 kits. Fresh v3: 14 of 14 schema-valid, field accuracy 14/14, 0 people-to-kit conversions. Failures would have stayed in the denominator. | The original 59/60 file is unchanged. v3 has 14 messages. | PASS |
| Solver | Existing one-vehicle enumeration still matches. A two-warehouse enumeration matches CP-SAT. Inventory, road, and incident-demand changes block a stale approval. | The formulation was not replaced. | PASS |
| Allocation suite | Strategies and hard constraints were unchanged, so the suite was not rerun. Published suite: optimisation 1602/3836, urgency-greedy 1427/4011, first-come 1420/4018, proportional 897/4541, 0 violations. Median 9.5 ms, p95 159 ms, solver time only. | Not a claim that optimisation wins every scenario. | PASS |
| PostgreSQL | Fresh UTF-8 cluster on port 54340, revision `0003_android_sms_source`, then stopped. Concurrent approvals 200 and 409. Inventory, road, and incident-demand races returned 409 and left the run proposed. One webhook key stored one row. One duplicate decision won. Restart kept the approved run. | Not a hosted database. A SQL_ASCII cluster makes the driver return a bytes version string. | PASS |
| Security | Missing signature 401, bad JSON 422, oversized body 413. Webhook-only app still omits operator routes. `pytest -q` reported 86 passed. OpenAPI lists 52 operations. | `pip-audit` was not installed in this session. Extra workers do not share the process-local solver cap. | PASS |

No unresolved P0 or P1 defect was found. The backend is ready for an independent Codex audit. Featherless has no live completion. Deployment is not done. The public webhook listener on port 8004 was left running and was not restarted.

### Production configuration

- `APP_ENV=production` requires a PostgreSQL URL and rejects `local-dev-token`, `test-operator-token`, and `changeme`.
- Create the database with UTF-8. SQL_ASCII makes `SHOW server_version` return bytes and the SQLAlchemy driver fails while reading it.
- Put `SMS_GATEWAY_SIGNING_KEY` in the repository root `.env`. The listener started from `backend/` reads `../.env`. Do not commit that file.
- Publish only `webhook_app`. Operator routes stay on a private process.
- One Uvicorn worker is the tested deployment. The solver and inference caps are process-local.
- Approval is not delivery. Unknown extraction fields stay unknown until a person verifies them.

### Remaining findings

| Class | Finding |
| --- | --- |
| P2 | Held-out pair `h11` was not suggested. The texts share a lane and water but not enough normalised tokens. |
| P2 | The solver and inference caps are not shared across workers. |
| P3 | `0002` downgrade does not turn `extraction_error` and `note` back into the original string type. |
| P3 | The `android_sms` integration row stays `unavailable` after a confirmed carrier SMS, because the API does not infer that confirmation from a stored row. |
| External blocker | Featherless has not completed a live call. Credits were not purchased. |
| External blocker | The service is not deployed. The Cloudflare quick tunnel is ephemeral. |

## SMS and reliability check

This section was written before the carrier message and the duplicate revision. It is kept as history.

## SMS and reliability check

| Item | Previous | What changed | Evidence | Remaining limit | Status |
| --- | --- | --- | --- | --- | --- |
| Real carrier SMS | Not implemented | Signed SMS Gateway for Android webhook, revision `0003_android_sms_source`. Phone numbers are discarded. A webhook-only app excludes operator routes. | Tests accept a signed synthetic payload, reject a bad signature, replay one delivery, and leave demand unchanged until review. `pytest -q` reported 81 passed. OpenAPI lists 52 operations. | No carrier SMS has arrived. The signing key is not set. The gateway phone still has to be configured. A signed curl is not a carrier delivery. | EXTERNAL BLOCKER |
| Gemini failures | 21 rows had no error string | Category logging, bounded retry for rate limit and timeout, no retry after quota. | One probe returned `ok` for `gemini-3.5-flash-lite`. A paced run of all 60 held-out messages at `49d1092` returned 59 Gemini `needs_review` and 1 `provider_error`. It did not stop for quota or rate limit. | The earlier 21 rows still have no stored error string. This run does not rewrite them. The one new failure is `Gemini rejected the extraction request` with no HTTP status kept. | PASS |
| Multilingual extraction | Romanised Odia and mixed had no Gemini completion in the `c08324f` file | Same extractor, paced 3 seconds apart. | `benchmark/results/extraction-heldout-49d1092.json`: English 11/12, Hindi 12/12, Odia 12/12, Romanised Odia 12/12, mixed 12/12 Gemini schema-valid. On those 59, village, kits, category, safety, and urgency were each 59/59. People and families did not become kits. 59/60 is 98.33% schema-valid. | Synthetic held-out text, not a real cyclone corpus. Not combined with the 43-message score or the `c08324f` file. | PASS |
| Duplicate detection | v1 precision 0.7692, recall 0.7143 | Place markers, Indic word characters, and character trigrams. Human confirmation remains required. | Fresh `duplicate_challenge_v2`, scored once: 9 true positives, 1 false positive, 19 true negatives, 7 false negatives. Precision 0.9000, recall 0.5625, F1 0.6923. | Recall is below 85%. This is not general duplicate detection. The set was not edited after the score. | PARTIAL |
| Featherless | Unfunded | Official HackOdisha prize page lists Featherless credits for the winning team. The rules allow any stack. No credits were purchased and no grant form was submitted. | Gemini and the deterministic parser run without Featherless. | A live Featherless completion is still absent. | EXTERNAL BLOCKER |
| Verified demand and allocation | Already tested | Unchanged rule: only a human verify changes demand. | The Android webhook test left verified kits at 90 while the report was `needs_review`. The existing allocation, certificate, and approval tests still pass. | The solver was not rewritten. | PASS |

The backend is not fully ready. A carrier SMS has not reached it, duplicate recall on the fresh set is 56.25%, and Featherless has not completed a live call.

## Closure check

| Item | Previous | What changed | Evidence | Remaining limit | Status |
| --- | --- | --- | --- | --- | --- |
| PostgreSQL API | PARTIAL, migrations only | Seeded `toofan_phase8` on port 54329 and served the API on port 8002 | Health, ready, dashboard, structured SMS, verify, duplicate decision, allocation, explanation, bottlenecks, certificate, counterfactuals, operational closure, stale approval 409, audit, benchmarks. Restart kept 98 verified kits and the approved run. | The cluster was stopped afterward. This is not a hosted database. | PASS |
| Concurrency | NOT VERIFIED | Event row lock on PostgreSQL and immediate SQLite transactions | Two HTTP approvals of one run on PostgreSQL returned 200 and 409. SQLite tests overlapped inventory and road changes with approval and got 409. Same-report verify and conflicting duplicate decisions left one decision. Repeated webhook delivery stored one message. | The lock is per active event. Extra Uvicorn workers do not share the process-local solver cap. | PASS |
| Objective bounds | Coefficient cap only | `expression_upper_bound` must stay at or below 2^62 | A 30-village critical instance stayed inside the bound. A one-vehicle enumeration matched CP-SAT. Timeout and feasible labels stay distinct from optimal. | The solver itself was not rewritten. | PASS |
| Migrations | Explicit 0001 omitted nullability | Revision `0002_required_columns` | Fresh SQLite matches `create_all`. Fresh PostgreSQL matched `create_all` with 0 column, key, and index mismatches, including the partial active-event index. Downgrade to base and re-upgrade succeeded on `toofan_phase8_down`. | Already-stamped databases need `alembic upgrade head` to apply 0002. | PASS |
| Security | Declared Content-Length only | Actual bytes are capped. Solver and inference slots are process-local. `pip-audit` reported no known vulnerabilities. | A 100001-byte body and a chunked body without a fitting Content-Length returned 413. Production still rejects `local-dev-token`. Public overview had no raw text. | The slot is not shared across workers. No distributed rate limiter. | PASS |
| Gemini provenance | 43 completions mixed with a later code edit | Separate file `benchmark/results/extraction-heldout-c08324f.json` | Current code at `c08324f`: 23 Gemini `needs_review`, 16 deterministic fallback, 21 Gemini `extraction_failed`. Gemini-only field accuracy on those 23 was 23/23. People and families did not become kits. | The 21 failures did not keep their error strings. The run did not stop after the first fast failure. Romanised Odia and mixed had no Gemini completion in this file. | PARTIAL |
| Duplicate challenge | Perfect score on marker-shaped pairs | `duplicate_challenge_v1`, 36 pairs, scored once | 10 true positives, 3 false positives, 19 true negatives, 4 false negatives. Precision 0.7692, recall 0.7143, F1 0.7407. | Not general duplicate detection. Below an 85% target. | PARTIAL |
| Counterfactuals | Deltas were 0 on a covered seed | Shortage cases on the PostgreSQL API | Extra vehicle +10 and +4 kits. Extra stock +10 kits when inventory was 4. Reopening closed roads +5 kits. Extra stock did nothing when the fleet was the limit. Live stock and the closed edge stayed unchanged. | Results are in `benchmark/results/postgres-api-verification.json`. | PASS |
| Tests and contract | 63 tests, 51 operations | 12 closure tests | `pytest -q` reported 75 passed. OpenAPI still lists 51 operations. | Count is not completeness. | PASS |

| Item | Result | Evidence |
| --- | --- | --- |
| Core API functionality | PASS | `pytest -q` reported 63 passed. An isolated API on `toofan_phase7_demo.db` returned dashboard, allocation, revision, approval, and audit responses. |
| Gemini extraction reliability | PARTIAL | 43 of 60 held-out calls returned `needs_review`. 17 returned a Gemini rate limit. Schema-valid rate on completed calls is 43/43. On all 60 attempts it is 43/60. |
| Hindi extraction | PARTIAL | 12 of 12 Hindi messages in the completed slice matched village, kits, safety, and category. The full Hindi list was inside the 43. |
| Odia extraction | PARTIAL | 8 of 12 Odia messages completed and matched those fields. 4 were rate-limited. |
| Romanised Odia extraction | PARTIAL | 5 of 12 completed and matched. 7 were rate-limited. |
| Structured SMS fallback | PASS | `HELP`, `SAFE`, and `MEDICAL` lines on the demo API were `needs_review` with extractor text that says the parser is not a language model. Medical people stayed out of kits. A trailing free-text field was `extraction_failed`. |
| Human verification | PASS | Unverified messages left verified demand at 90. A complete verify call raised it to 98. A verify call missing village, safety, and urgency returned 422. |
| Duplicate detection | PARTIAL | Held-out synthetic pairs: 50 true positives, 0 false positives, 70 true negatives, 0 false negatives, n=120. The pairs use the same place markers as the rule, so this is not general duplicate detection. |
| Verified demand integrity | PASS | Confirming the Alandpur pair and then verifying the second report left demand at 104, the maximum, not 110. |
| Mathematical correctness | PASS | The CP-SAT model was not rewritten. Suite optimisation status was `optimal` on 50/50 with 0 constraint violations. The independent certificate on the demo run was `valid` with 0 violations. |
| Objective bounds | PASS | The existing coefficient guard remains. `proven_optimal` is set only for status `optimal`. |
| Routing correctness | PASS | A simulated closure left the operational edge `open` and produced a child run. |
| Disruption isolation | PASS | Warehouse stock was unchanged after an inventory simulation. |
| Historical immutability | PASS | The approved run still reported 90 allocated kits after later demand changes. Phase 6 results remain in `benchmark/results/historical/2026-12-12-v1.json`. |
| Approval safety | PASS | The second approval of the same run returned 409. `approval_means_delivery` is false. |
| PostgreSQL runtime | PARTIAL | A temporary cluster on port 54329 applied the explicit migration, rejected a second active event, downgraded, and upgraded again. Seed, API traffic, and concurrent requests were not run on PostgreSQL. The cluster was stopped. |
| SQLite runtime | PASS | Tests and the demo API used SQLite. |
| Database migrations | PASS | `0001_initial` no longer calls `create_all()`. Fresh SQLite upgrade is what the tests run. Already-stamped databases keep the same revision id. |
| Concurrency | NOT VERIFIED | No simultaneous request test was executed. SQLite was not given `FOR UPDATE`. |
| Authentication | PASS | Production rejects `local-dev-token`, `test-operator-token`, and `changeme`. The demo token was sent as a bearer header. |
| Security | PARTIAL | Bodies over 100000 bytes are rejected. A process-local rate limiter was not added. Dependency scanning was not run in this session. |
| Privacy | PASS | The public overview has no message text. Raw SMS stays on operator routes. |
| Benchmark integrity | PASS | The file records 43 completed and 17 rate-limited extraction calls. Rate-limited rows are not zeros. Git revision is `f80386a` because the run finished before these commits. |
| Benchmark reproducibility | PASS | `benchmark/run_benchmarks.py` writes the file. Re-running Gemini may hit the same quota. |
| Allocation explainability | PASS | Demo `GET .../explanation` returned 200 with `proven_optimal: true`. |
| Resource bottleneck intelligence | PASS | Demo bottlenecks returned 200. Exhaustion is described as an observation. |
| Counterfactual recommendations | PASS | Three scenarios returned `mutates_operations: false` and `allocated_kits_delta: 0` because the seeded demand was already covered. |
| Solution certificates | PASS | Demo certificate `valid: true`, `violation_count: 0`, kind `independent_constraint_check`. |
| Information-gap prioritisation | PASS | Priorities returned `demand_implied: false` and 10 rows. |
| API contract | PASS | OpenAPI validator accepted the file. It lists 51 operations. FastAPI serves the same implemented set; the contract test passed. |
| Documentation | PASS | This report, the audit handoff, and the contract updates are in `docs/`. |
| Codex frontend handoff | PASS | `docs/frontend-handoff.md` and `docs/frontend-integration-guide.md` name Codex and the new payloads. No frontend code was added. |

## Suite comparison

Fifty synthetic scenarios, total demand 5438 kits, zero hard-constraint violations.

| Strategy | Allocated | Unmet | Status |
| --- | ---: | ---: | --- |
| optimisation | 1602 | 3836 | optimal on 50/50 |
| urgency_greedy | 1427 | 4011 | feasible |
| first_come_first_served | 1420 | 4018 | feasible |
| proportional | 897 | 4541 | feasible |

Optimisation allocated the most kits. Urgency-greedy beat first-come by 7 kits. Proportional rose from the historical 875 to 897 and still finishes last because one vehicle is still one direct trip. The historical file is unchanged.

Optimisation solver runtime on the suite: median 9.5 ms, p95 159 ms. That is solver time, not API latency.

## Extraction

Completed denominator 43. Village 43/43, safety 43/43, explicit kits 43/43, need category 42/43, urgency 40/43. Median completed latency 1137 ms, p95 2795 ms. One English families message was labelled rescue. People and family counts did not become kit quantities on the completed rows. The injection rows that completed stayed at 0 kits. Seventeen messages, mostly Odia, Romanised Odia, and mixed, were not scored.
