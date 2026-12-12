# API contract

**Status: not specified.**

This file reserves the shared contract between the FastAPI backend and the Next.js control room. Detailed paths, payloads, status codes, and authentication are intentionally not written in the foundation stage. Both sides will implement against the contract once it is added here. Until then, no client or server should invent private endpoints and treat them as agreed.

## Why a contract exists

Frontend and backend work proceeds in parallel. Cursor owns the backend. Claude owns the frontend and frontend API integration. Frontend files are not modified without explicit permission. The contract is the interface they share, so neither side has to read the other's internals to stay compatible.

## Areas the contract will have to cover

The list below is a scope reminder, not an endpoint design.

- Health and readiness, including a clear statement when a dependency is down
- Inbound SMS acceptance from a live provider webhook and from the labelled simulator
- Raw report retrieval and the separation of submitted text from extracted fields
- Human review of uncertain extractions
- Duplicate candidates, and an explicit action that links or declines a link
- Village contact-verification items created by silence, with no demand field attached
- Verified demand aggregates used as solver input
- Inventory, vehicle, and accessibility snapshots
- Allocation-plan requests, plan versions, feasibility status, and fairness shortfalls
- Road-closure simulation as a new plan version, not an in-place overwrite
- Approval and rejection
- Audit history for the actions above

## Rules the contract must preserve

- Uncertain extractions are not returned as verified demand.
- Silence is represented as a verification gap, not as a quantity of need.
- Duplicate suggestions do not merge records. A link happens only through an explicit reviewed action.
- Every plan response includes solver feasibility. A missing feasibility field is not allowed once the plan endpoint exists.
- Fairness shortfalls are part of the plan response even when the plan is feasible.
- Infeasible models are returned as infeasible. The API does not substitute a hand-written allocation.
- Simulator traffic is labelled simulator in the payload and in stored records.
- Approval is a separate action from plan generation.
- Error responses for failed external services describe the failure. They do not contain fabricated extracted fields or fabricated plans.
- Responses must not echo API keys, gateway secrets, or unnecessary citizen identifiers.

## Current contents

No OpenAPI document, route table, or example payload is included. Adding those is a later stage.
