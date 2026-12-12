# Codex audit handoff

This note is for an independent review of the backend. Treat the readiness report as a claim to check, not as a result to accept.

## Current SMS and reliability evidence

- Signed webhook: `POST /api/v1/webhooks/android-sms/sms`. Phone setup is `docs/android-sms-gateway.md`. No carrier SMS has been received. Do not treat a unit test as one.
- Webhook-only process: `uvicorn app.main:webhook_app`. It does not mount operator routes. Do not tunnel the operator API.
- Paced Gemini file, not combined with earlier scores: `benchmark/results/extraction-heldout-49d1092.json`. 59 of 60 were Gemini `needs_review`. One was `provider_error`. Field accuracy on the 59 was 59/59. People and families did not become kits.
- Earlier extraction files remain separate: the 43-message section of `benchmark/results/benchmarks.json`, and `benchmark/results/extraction-heldout-c08324f.json`.
- Fresh duplicate score: `benchmark/results/duplicate-challenge-v2.json`. Precision 0.9000, recall 0.5625. The v1 file is a different set.
- Migration `0003_android_sms_source` adds `android_sms` to the source check. Downgrade fails if such a row exists.
- OpenAPI lists 52 operations. `pytest -q` reported 81 passed after that route was added.
- Featherless credits are a HackOdisha prize for the winning team, not a rule that this backend must call Featherless. No credits were purchased.

The sections below are the earlier audit notes. Where they disagree with this section, this section is the later evidence.

## What to run

```text
cd backend
.venv/bin/pytest -q
cd ..
git log -5 --format='%H %an %ae %cn %ce %s'
git diff --stat f80386a8762c5904ca1907834cc45d28588ca72d
```

The API used for the demonstration listens on `http://127.0.0.1:8001` with database `backend/toofan_phase7_demo.db`. Port 8000 is a different application and was not part of this work. The operator token in local development is `local-dev-token`. Do not put that token in frontend browser code. Production rejects it.

## Inventory

- `backend/app/routes` — HTTP
- `backend/app/schemas` — request and response models
- `backend/app/services` — planning, reviews, contacts, insight, benchmarks
- `backend/app/intelligence` — Gemini, structured SMS, deterministic parser, duplicates
- `backend/app/optimization` — CP-SAT, baselines, independent validator
- `backend/app/routing` — NetworkX paths
- `backend/app/database` — SQLAlchemy models
- `backend/alembic/versions/0001_initial.py` — explicit tables, revision id unchanged
- `benchmark/run_benchmarks.py` and `benchmark/results/`

The closure note said 51 OpenAPI operations. The Android SMS webhook makes 52. Matching the count is not evidence that a behaviour is correct.

## Closure evidence

- PostgreSQL API log: `benchmark/results/postgres-api-verification.json`
- Current extractor, separate from the earlier 43-message score: `benchmark/results/extraction-heldout-c08324f.json`
- Duplicate challenge, not the 120-pair file: `benchmark/results/duplicate-challenge-v1.json`
- Revision `0002_required_columns` tightens nulls that `0001_initial` left open. Compare a database stamped only at `0001_initial` before and after `alembic upgrade head`.

## Claims that need scrutiny

1. Kit quantities are taken from the message text, not from the model's number. Check `backend/app/intelligence/extract.py`. A later edit stopped copying model rescue and medical categories. The stored extraction rows were scored before that edit, so one families message in the file is still labelled rescue.
2. Structured SMS is deterministic and labelled as such. It is not an inbound SMS provider.
3. Duplicate precision 1.0 on 120 pairs is real for that file and weak as evidence. The negatives are household, lane, and facility markers the rule already understands. Look for a pair the rule would miss that is not in the file.
4. `0001_initial` was rewritten in place. Databases already stamped at that revision are not rebuilt. A database created by the old `create_all()` revision can therefore differ from a fresh database if the old revision and the new operations ever diverged. Compare a fresh upgrade with `backend/toofan_dev.db` if that file is still present.
5. PostgreSQL was checked for migration, the partial unique active-event index, downgrade, and re-upgrade on a temporary cluster at `/tmp/toofan-pg`, port 54329. It was not checked for seed, API workflows, or concurrent approvals. The cluster is stopped.
6. The solver objective was not re-derived from scratch in this phase. The suite reports optimal and zero validator violations. That does not prove every objective coefficient. Read `docs/optimization-model.md` and `backend/app/optimization/solve.py`.
7. Proportional allocation rose from 875 to 897 kits. It still leaves most of the optimiser's 1602 unallocated because one vehicle is one trip. Confirm the baseline was not given a smaller fleet.
8. Explanations, bottlenecks, and certificates are observations from the stored snapshot. `proven_optimal` must stay false for baseline status `feasible`. Counterfactuals on the demo run added 0 kits because demand was already met. That is not evidence that extra vehicles never help.
9. Concurrency was not tested. Approval uses the existing 409 on a second decision. There is no `SELECT FOR UPDATE`.
10. The benchmark `git_revision` is `f80386a8762c5904ca1907834cc45d28588ca72d`, the parent of this phase. Do not rewrite it to a later commit without running the script again.
11. Frontend files were not modified. Confirm with `git status -- frontend`.

## Deferred

Multi-trip routing, multi-commodity allocation, robust optimisation, and a process-wide rate limiter were not built. One vehicle remains one direct trip. Silence does not create demand. Approval is not delivery.

## External blockers

No paid billing was enabled. Gemini rate-limited 17 of 60 held-out messages. Featherless was not called. No phone delivered an SMS to this process.
