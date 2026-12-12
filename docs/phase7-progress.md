# Phase 7 and 8 progress

## Completed

- Message-grounded Gemini extraction, structured SMS parser, and stricter duplicate suggestions.
- Explicit Alembic `0001_initial`, production token denylist, and 100000-byte body limit.
- Capacity-aware proportional baseline and urgency-greedy baseline.
- Explanation, bottleneck, counterfactual, certificate, and verification-priority reads.
- Synthetic benchmark file with four strategies and a partial 60-message Gemini run.
- Isolated API demonstration on `toofan_phase7_demo.db`.
- 63 pytest passes.

## Pending

- The 17 rate-limited held-out messages.
- PostgreSQL seed, API workflow, and concurrency.
- A duplicate set that is not built from the rule's own markers.
- Frontend, deployment, live SMS, and a funded Featherless completion.

## Next step for Codex

Read `docs/codex-audit-handoff.md` and challenge the claims there. Do not start from the readiness table alone.
