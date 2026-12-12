# Optimisation model

**Status: not specified and not implemented.**

Relief quantities will be computed by a mathematical solver (Google OR-Tools). They will not be produced by a language model, a heuristic pasted into a prompt, or hardcoded tables. This file does not yet define that model. Decision variables, the objective, constraint formulas, weights, and solver parameters belong to a later implementation stage.

No plan has been solved. This repository contains no objective values, gaps, runtimes, or feasibility claims.

## Role

Given a snapshot of verified inputs, the solver proposes how to move limited relief from warehouses toward villages. The proposal is a recommendation. An official approves or rejects it in the control room. A road-closure simulation changes the inputs and produces a new solved version. It does not edit an approved plan in place.

## Inputs the model will be required to accept

These are obligations on the future formulation. They are not a formulation.

- **Verified demand only.** Unreviewed extractions and villages that have not reported do not enter as demand. Silence remains a verification gap outside the demand vector.
- **Warehouse inventory.** Allocations cannot exceed stock on hand in the selected snapshot.
- **Vehicle capacity.** Shipments cannot exceed the capacity of the vehicles included in the snapshot.
- **Urgency.** The model must be able to represent that some verified needs are more time-critical than others, without dropping hard constraints to do so.
- **Fairness.** The model must be able to express a fairness requirement, and the result must report any shortfall rather than hiding it inside a single score.
- **Road accessibility.** Villages or arcs that are closed are not treated as reachable. Accessibility comes from an explicit input, including a simulated closure. Missing road data is not assumed to be an open road.

## Outputs the model will be required to expose

- The recommended shipment or allocation, when the model is feasible
- An explicit feasibility status from the solver
- Which hard constraints are binding or violated when the model is infeasible
- Fairness shortfalls, including when a feasible plan still misses a fairness target
- The input snapshot identity, so the plan can be audited and reproduced
- A new version identity when a closure simulation or other revision is solved

A plan that breaks a hard constraint is not returned as a usable recommendation. If the solver fails, times out, or proves infeasibility, that status is the result.

## Boundaries

- `backend/app/optimization` owns the model and the OR-Tools call.
- `backend/app/routing` supplies accessibility. It does not choose relief quantities.
- `backend/app/intelligence` does not call the solver and the solver does not call Featherless.
- `backend/app/services` stores the run and its audit row. It does not replace the solver with application-side arithmetic that pretends to be an optimal plan.
- Tests and benchmarks may use small seeded instances once they exist. Their numbers must come from executing the solver.

## Deferred to the implementation stage

- Index sets, decision variables, and domains
- Objective function and any lexicographic or weighted order
- Constraint algebra and which constraints are hard
- Fairness definition and how a shortfall is measured
- Integrality, time limits, and optimality gaps
- How vehicle routing relates to the allocation, and where NetworkX or OSMnx fits
- Infeasibility explanations shown to officials

Until that stage, this document is a boundary, not a model card.
