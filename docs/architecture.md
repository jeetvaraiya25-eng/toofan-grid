# Architecture

**Status: proposed. Nothing in this document is implemented.**

This is the high-level design for Toofan Grid. Endpoint definitions belong in [api-contract.md](api-contract.md). The mathematical formulation belongs in [optimization-model.md](optimization-model.md). Benchmark design belongs in [benchmark-methodology.md](benchmark-methodology.md). Those three documents are placeholders until their own stages.

## Purpose

Toofan Grid helps Odisha officials turn inbound SMS reports into a reviewed picture of relief need, then compare that picture with warehouses, vehicles, urgency, fairness, and whether roads can actually be used. A person approves any recommendation before it is treated as a decision.

The system does not autonomously respond to a cyclone. It does not dispatch relief, contact citizens on its own authority, or treat missing information as demand.

## System context

Citizens send SMS in Odia, Hindi, English, or a mixture. The message does not require mobile internet. It does require cellular connectivity. If the cellular network itself is down, the platform cannot receive a report from that phone, and the absence of a message must not be rewritten as a known need.

Government users work in a web control room. They monitor incoming reports, see which villages have not been heard from, generate an allocation plan, simulate road closures, compare the revised plan with the previous one, and approve or reject the recommendation.

Operators, warehouses, and the road network are inputs to the decision. They are not automated actors.

## Design principles

1. **Human control.** The product recommends. Officials decide. Approval is a recorded action.
2. **Solver, not a language model, for quantities.** A mathematical solver produces allocations. A language model may extract structure from text and explain evidence. It must not decide how much relief a village receives.
3. **Hard constraints hold.** A plan that violates inventory, vehicle capacity, or an explicit hard constraint is not a valid plan. If the solver cannot find a feasible plan, that status is shown. It is not papered over.
4. **Fairness is visible.** A feasible plan can still miss a fairness target. The shortfall is reported with the plan.
5. **Silence is an information gap.** No message from a village creates a contact-verification item. It does not create a demand figure.
6. **Duplicates stay distinct until a person decides.** Similar reports may be the same incident or two incidents. The system may flag candidates. It must not merge them automatically.
7. **Uncertainty stays in review.** Extractions that are incomplete or low-confidence are queued for a person. Unreviewed fields are not treated as verified demand.
8. **Audit every material change.** Report reviews, duplicate decisions, verification outcomes, plan generation, road-closure simulations, revisions, and approvals are stored so a later reader can see what changed and why.
9. **Local work survives external outages.** Development and tests must not depend on Twilio, Exotel, Featherless, Supabase, or a map provider being reachable. Failed external calls surface as failures. They do not invent a successful result.
10. **Simulated is labelled simulated.** The SMS simulator, synthetic scenarios, and demo data are named as such in the interface, logs, and documentation.

## Logical components

```mermaid
flowchart LR
  sms[Citizen SMS]
  gateway[Messaging gateway]
  ingest[Ingestion and validation]
  extract[Structured extraction]
  review[Human review]
  store[(Report and audit store)]
  solver[Allocation solver]
  roads[Routing and accessibility]
  stock[Inventory and vehicles]
  room[Official control room]

  sms --> gateway --> ingest --> extract --> review --> store
  store --> solver
  roads --> solver
  stock --> solver
  solver --> room
  room --> store
```

### Messaging gateway

Accepts inbound SMS and, when an official action requires it, sends outbound SMS. Three adapters are planned:

- a **simulator**, clearly labelled, for development and demonstration
- **Twilio**, only after availability is verified and credentials exist outside Git
- **Exotel**, only after availability is verified and credentials exist outside Git

Provider choice is deferred. The simulator is the path that keeps local development possible. It is not a cellular network.

### Ingestion and validation

Checks that a message can be stored, records the raw text, and separates what the citizen sent from what the software inferred. Raw text remains available for review. Validation rejects malformed gateway payloads. It does not invent missing fields.

### Structured extraction

Calls Featherless through an OpenAI-compatible interface to pull structured fields from Odia, Hindi, English, and mixed messages, and to attach an explanation tied to the wording that supports each field. The extractor returns uncertainty. It does not write an allocation.

### Human review

Officials confirm or correct uncertain fields, decide whether candidate duplicates are the same incident, and close or escalate contact-verification items for villages that have not reported. Verified demand is only what remains after this step.

### Report and audit store

PostgreSQL, locally or through Supabase, holds reports, review decisions, inventory snapshots used for a plan, accessibility assumptions, solver status, fairness results, and the approval record. SQLAlchemy is the planned access layer. No schema exists yet.

### Allocation solver

Google OR-Tools computes a plan from verified demand, warehouse inventory, vehicle capacity, urgency, fairness, and road accessibility. The solver either returns a plan that respects hard constraints or an explicit infeasibility status, together with any fairness shortfall. Plan revisions, including those produced by a road-closure simulation, are new audited versions.

### Routing and accessibility

NetworkX represents the supply network used by the solver. OSMnx is appropriate only where an OpenStreetMap road extract is actually needed and its limits are stated. A simulated closure changes accessibility input for a new solver run. It does not edit the previously approved plan in place.

### Official control room

A Next.js application, owned by frontend development, will map reports, list review queues, chart demand and allocation, and present solver status in plain language. Leaflet and OpenStreetMap provide the map. Recharts provides charts. The control room calls the backend only through the shared API contract. That contract is not written yet. The frontend directory has not been initialised.

## Intended report lifecycle

1. An SMS arrives through the gateway, or through the labelled simulator.
2. The raw message is stored.
3. Extraction proposes structured fields and an evidence-linked explanation, each with an uncertainty signal.
4. Certain, internally consistent fields can be marked ready for use. Uncertain fields wait.
5. A reviewer accepts or edits the uncertain fields. Until then they are not verified demand.
6. Near-duplicate reports are listed as candidates. They remain separate records unless a reviewer explicitly links them.
7. Villages with no accepted report in the relevant window appear as verification gaps, not as demand rows.
8. Aggregation for planning uses verified demand only.

## Intended allocation lifecycle

1. An official requests a plan and selects the inventory, fleet, and accessibility snapshot to use.
2. The solver runs. The stored result includes feasibility, binding constraints, and fairness shortfalls.
3. The control room shows that result. It does not silently repair an infeasible model.
4. The official may simulate a road closure. That creates a new solver run and a new plan version linked to the previous one.
5. Approval records the person, the plan version, and the time. Rejection is recorded the same way. No approval means the plan stays a recommendation.

## Trust boundaries

| Boundary | Rule |
| --- | --- |
| Citizen text | Stored as submitted. Inferred fields stay distinct from the raw message. |
| Language model | Extraction and explanation only. No allocation authority. |
| Uncertain fields | Human review before they count as demand. |
| Duplicate candidates | Human confirmation before two reports are treated as one incident. |
| Silent villages | Verification queue only. |
| Solver output | Usable as a recommendation only when hard constraints hold, or shown as infeasible. |
| Official approval | Required before a recommendation is an adopted plan. |
| Secrets and personal data | Not committed, not written into logs by default, not placed in examples. |

## External failure

| Dependency | If it is unavailable |
| --- | --- |
| Twilio or Exotel | Local and demo flows use the labelled simulator once messaging exists. A failed live send is a failed send. |
| Featherless | Ingestion can still store the raw message once that path exists. Extraction stays pending. The system must not fill in a guessed structure. |
| Supabase or remote Postgres | Tests use a local database once the database stage provides one. There is no local database in this foundation. |
| Map or OSMnx download | Routing falls back to an explicit accessibility input supplied with the scenario, once routing exists. Missing map data is not treated as an open road. |

None of these fallbacks are built yet. The requirement is that later stages add them, and that a failure remains visible.

## Code layout

The backend package is split so each concern can change without absorbing the others:

| Path | Responsibility |
| --- | --- |
| `backend/app/routes` | HTTP adapters. Thin. |
| `backend/app/schemas` | Request and response shapes shared with the contract. |
| `backend/app/services` | Use cases: review, verification, plan requests, approval. |
| `backend/app/database` | Persistence and audit records. |
| `backend/app/messaging` | Provider adapters and the simulator. |
| `backend/app/intelligence` | Extraction client and evidence mapping. |
| `backend/app/optimization` | Solver model, feasibility, fairness reporting. |
| `backend/app/routing` | Network and accessibility inputs to the solver. |
| `frontend/` | Control room. Separate ownership. |
| `benchmark/` | Reproducible scenarios and real results only. |
| `data/geography` | Reference geography. Empty. |
| `data/synthetic` | Labelled synthetic inputs. Empty. Never real citizen records. |

Routes must not embed solver maths. The extractor must not write plan rows. The solver must not call a language model to choose quantities. Messaging adapters must be interchangeable behind one gateway interface.

## What this document does not decide

- URL paths, status codes, and payload schemas
- Decision variables, the objective function, and constraint algebra
- Solver time limits, fairness weights, and numeric targets
- Which SMS vendor will be used
- Which Featherless model will be used
- Table and column design
- Benchmark instance sizes and pass thresholds
- Hosting project names and production configuration

## Implementation status

| Component | State |
| --- | --- |
| Messaging gateway and SMS simulator | Not started |
| Ingestion, extraction, review, duplicates, verification | Not started |
| Database | Not started |
| Allocation solver | Not started |
| Routing | Not started |
| Control room | Not started |
| API contract | Not started |
| Benchmarks | Not started. No results exist |
| Deployment | Not started |
