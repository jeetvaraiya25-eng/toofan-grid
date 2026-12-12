# AGENTS.md

Persistent guidance for AI coding sessions on Toofan Grid. These rules apply to every stage. A later task does not cancel them. If a request conflicts with a non-negotiable rule, follow the rule and say so.

## Project

Toofan Grid is an AI-assisted cyclone response and relief-allocation platform for HackOdisha 6.0, designed initially for Odisha, India.

Citizens send SMS in Odia, Hindi, English, or mixed language to report safety and relief needs. SMS does not require mobile internet. SMS requires cellular connectivity. The backend will extract structured information, validate reports, flag potential duplicates, mark villages that need contact verification, and aggregate verified relief demand.

A mathematical optimisation engine allocates limited supplies across villages using warehouse inventory, vehicle capacity, urgency, fairness, and road accessibility.

Officials use a web control room to monitor reports, generate plans, simulate road closures, review revised plans, and approve recommendations.

The system is human-controlled decision support. It is not an autonomous emergency-response system.

The repository is under development. The foundation commit adds structure and documents only. Do not describe unimplemented behaviour as working.

## Ownership

| Owner | Scope |
| --- | --- |
| Cursor | Backend, database, APIs, AI integration, SMS integration, mathematical optimisation, routing, testing, benchmarking, GitHub, documentation, deployment |
| Codex | Frontend development and frontend API integration only |

Both follow `docs/api-contract.md` and `docs/openapi.yaml`. The OpenAPI file is the machine-readable source of truth. If the two disagree, fix both in the same change. Do not invent a private API. Frontend and backend may proceed in parallel against this contract.

**Do not modify files under `frontend/` without explicit permission from the user.** Creating the original `frontend/.gitkeep` was requested for the foundation. Later frontend work belongs to Codex unless the user explicitly asks Cursor to change it.

## Non-negotiable engineering requirements

1. Never fabricate benchmark results.
2. Never present simulated functionality as real functionality.
3. Do not hardcode results to make the product appear functional.
4. Do not expose API keys, credentials, or sensitive citizen information. Do not commit `.env` or real secrets. `.env.example` may contain placeholders only.
5. SMS does not require mobile internet, but it requires cellular connectivity. Say this accurately in docs and UI copy.
6. Silence from a village is an information gap that requires verification. It does not establish relief demand.
7. Potential duplicate reports must be handled carefully. Do not merge records that might be distinct incidents. Linking duplicates requires an explicit reviewed decision.
8. Uncertain AI extractions must be reviewed by a human before they count as verified demand.
9. Resource allocation must be performed by a mathematical solver (Google OR-Tools), not by an LLM. Featherless is for structured extraction and evidence-grounded explanation only.
10. Every allocation plan must respect hard constraints. An infeasible model stays infeasible.
11. Fairness shortfalls and solver feasibility status must be explicitly reported with every plan.
12. Every important decision and allocation revision must be auditable. Revisions are new versions, not silent overwrites.
13. External service failures must not prevent local development and testing. Twilio, Exotel, Featherless, Supabase, and map downloads are optional at dev time. Failures stay visible. Do not invent a successful payload when a call fails.
14. Keep the architecture modular: `routes`, `schemas`, `services`, `database`, `messaging`, `intelligence`, `optimization`, and `routing` stay separated. Routes stay thin. The extractor does not write plans. The solver does not call an LLM to choose quantities.
15. Use meaningful Git commits throughout development. Follow the attribution rules below on every commit.
16. Do not modify frontend files without explicit permission.

Also required:

- Do not claim an unimplemented feature is working.
- Do not configure paid external services unless the user explicitly asks and availability has been verified.
- Do not deploy unless the user explicitly asks.
- The SMS simulator, once built, is clearly labelled and is not described as Twilio, Exotel, or a live cellular delivery.
- Twilio and Exotel remain unverified candidates until their availability is checked.
- Synthetic and benchmark data must be labelled. Real citizen records do not go in Git.
- Hackathon AI-usage disclosure is a submission requirement and is independent of Git attribution. Follow the organiser's disclosure rules in submission materials. Do not satisfy them by adding AI co-author trailers to commits.

## Architectural rules

- Human approval is required before a recommendation is an adopted plan.
- Verified demand is the only demand the solver sees.
- Simulator traffic is labelled in stored records and API payloads.
- Missing road data is not treated as an open road.
- Provider adapters sit behind the messaging package so the simulator and any later vendor can be swapped.
- Persistence goes through `backend/app/database`. Audit rows are part of the model, not an afterthought.
- High-level design lives in `docs/architecture.md`. Do not hide API paths, solver algebra, or benchmark protocol only in chat. Update the matching document when that stage is done:
  - `docs/api-contract.md` for the shared contract
  - `docs/optimization-model.md` for the formulation
  - `docs/benchmark-methodology.md` for how results are produced and reported
- `benchmark/results/` receives outputs of real runs only.
- Do not add dependencies until the stage that uses them needs them.

## Implementation boundary

Implement only the stage the user requested. Stop at the end of that stage and wait for the next instruction. Do not initialise Next.js, scaffold FastAPI behaviour, add database models, build the solver, generate fake data, or deploy as a side effect of a narrower task.

When a stage does call for implementation, keep it production-minded: typed boundaries, tests for the behaviour just added, and documentation that matches the code. Do not expand into adjacent product features that were not requested.

## Git and GitHub attribution

These rules apply to every commit in this project.

1. All Git commits must use the repository owner's own GitHub identity.
2. Before creating any commit, verify the configured Git username and email:
   - `git config user.name`
   - `git config user.email`
3. The commit email must be associated with the owner's GitHub account, or be the GitHub-provided noreply address for that account.
4. Verify that GitHub authentication belongs to the owner's account before creating or pushing a repository.
5. Do not use Cursor, Claude, AI agents, bots, or service accounts as commit authors or committers.
6. Do not add `Co-authored-by` trailers or any other AI attribution to commit messages.
7. Use professional, meaningful commit messages that state why the change was made.
8. If the Git identity is missing or incorrect, stop and ask the user to configure it. Do not guess an email address. Do not change Git config to "fix" identity.
9. After every commit, verify the author and committer identities with `git log -1`.
10. Keep these rules in this file for later sessions.
11. Do not rewrite existing commit history without the user's explicit permission. That includes amend, rebase, and force-push.
12. Follow mandatory hackathon AI-usage disclosure requirements in submission materials. That disclosure is separate from commit attribution.

The independent audit of `870ece9` and the verification of `741aa2b` required fixes. Those fixes are in the backend. One carrier SMS remains the only physical delivery. The listener on port 8004 was not restarted. No new live Gemini call was made. The backend is not a production disaster system. The frontend handoff is still for Codex.

The owner identity established for this repository:

- GitHub account: `jeetvaraiya25-eng`
- Git `user.name`: `Jeet Varaiya`
- Git `user.email`: `273569897+jeetvaraiya25-eng@users.noreply.github.com`

If `git config` does not match this identity, stop and ask. Do not commit under a different author.

## Current status

The specification is written. The backend foundation adds FastAPI, SQLAlchemy models, an Alembic migration, a synthetic seed, and the Phase 3 read endpoints. Phase 4 adds OR-Tools CP-SAT allocation, NetworkX routing, warehouse updates, disruptions, revisions, comparisons, approval, and audit history. Phase 5 adds the labelled SMS simulator, a Twilio webhook that stays closed without credentials, human review, duplicate suggestions, and a Featherless client. Phase 6 adds Gemini extraction with `gemini-3.5-flash-lite` when `AI_PROVIDER=gemini` and a key are set, stored synthetic benchmarks, and benchmark read APIs. Phase 7 grounds kit quantities in the message text, adds a structured SMS parser, rejects equal quantities as duplicate proof, uses an explicit Alembic revision, and adds allocation explanations, certificates, bottlenecks, counterfactuals, and verification priority. Featherless remains selectable and is not called when Gemini fails. A temporary PostgreSQL API run was completed and the cluster was stopped. Revision `0003_android_sms_source` accepts a signed SMS Gateway for Android webhook. Phone numbers are not stored. One carrier SMS was received, reviewed, and allocated. The sanitised record is `benchmark/results/carrier-sms-2026-12-12.json`. A second delivery was not observed. Featherless is a hackathon prize, not a submission requirement. A funded Featherless completion, deployment, and the frontend are not verified. Extraction scores are synthetic and are not production accuracy. Deterministic extraction reads Devanagari and Odia digits from the original SMS, and a Hindi delivery phrase does not become requested kits. Historical and revised proportional totals are read from their stored benchmark files and are null when a file is missing, unreadable, or the quantity is not a whole number of zero or more. A bad historical file does not hide the revised file and does not return HTTP 500. The frontend handoff is for Codex. Update this section when a later stage changes that fact, without deleting the rules above.
