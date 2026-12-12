# Benchmark methodology

**Status: a synthetic run has been stored by `benchmark/run_benchmarks.py`.** The API returns that file. It returns `not_run` when the file is absent. Unreadable evidence is `failed`, with null counts, and is not an HTTP 500. This document defines inputs and metrics. Scores in `benchmark/results/benchmarks.json` come from that script, not from this prose.

Every scenario below is synthetic. None of them is a validation against a real Odisha cyclone, a real SMS corpus, or a real warehouse ledger. Demo geography used later must be labelled `demonstration`.

## What a result is

A result file may be created only by executing repository code. It must include the scenario id, seed, git revision, command, and strategy. Allocation results must also include solver status, fairness shortfall, and constraint-violation count. A hand-filled JSON file, a copied example from the API contract, or the hand-worked objective `3267` from [optimization-model.md](optimization-model.md) is not a benchmark result.

Failed external calls are recorded as `failed` with an error string and no accuracy fields. They are not recorded as zero accuracy.

The hand-worked Ratna / Kharod / Belpada instance is a unit-test fixture for the solver. It is not one of the scenario ids below.

## Shared rules for allocation strategies

Four strategies are compared on `balanced-01`, `shortage-01`, `closure-01`, and the 50-scenario suite:

| Strategy id | Role |
| --- | --- |
| `first_come_first_served` | Baseline |
| `proportional` | Capacity-aware Hamilton baseline |
| `urgency_greedy` | Critical-first greedy baseline |
| `optimisation` | CP-SAT model in the optimisation document |

The Phase 6 file is kept at `benchmark/results/historical/2026-12-12-v1.json`. `benchmark/results/benchmarks.json` is the later published run and is not overwritten by a strategy change. `benchmark/results/benchmarks-2026-12-13-proportional-order.json` repeats the 50-scenario suite after proportional allocation visits larger Hamilton quotas first. That change removes an ordering disadvantage. It is not a smaller fleet. The optimisation row is not universally better: first-come still wins some kit totals and uses less travel. Solver milliseconds in that file are not API latency. Extraction scores must not be averaged across files: the 43-completion file inside `benchmark/results/benchmarks.json`, `benchmark/results/extraction-heldout-c08324f.json`, and `benchmark/results/extraction-heldout-49d1092.json`. The paced file is 59 Gemini completions and 1 provider error on all 60 messages. A deterministic fallback row is not a Gemini completion. `benchmark/results/duplicate-challenge-v1.json` and `benchmark/results/duplicate-challenge-v2.json` are separate sets. Gemini rows marked `excluded: rate_limit` are omitted from the accuracy denominator and are not scored as zero. A perfect duplicate score on the synthetic pairs is a measurement of that set, which uses the same place markers as the rule. The v2 score is the later challenge and is still synthetic.

Hard constraints are identical for all four strategies:

- Do not ship more than snapshot inventory.
- Do not use more vehicles than the warehouse has.
- Do not put more kits on a trip than the vehicle capacity.
- A trip is one direct warehouse-to-village journey.
- Do not ship across a missing or closed path.
- Do not allocate more than verified demand.
- Use only verified relief-kit demand. Silence does not create a row.

Fairness is not a hard constraint for the baselines. After any strategy produces a candidate, the same checker computes fairness shortfall against `ρ = 0.5` and counts hard-constraint violations. A violation is reported. It is not edited out of the table.

If a baseline cannot place a kit without breaking a hard constraint, it leaves the kit unallocated.

### First come, first served

1. Order villages by `verified_at` ascending, then by village UUID ascending.
2. Order warehouses by UUID ascending.
3. For each village, walk warehouses that have an open path. While the village still has unmet verified kits, and the warehouse has stock and an unused vehicle, ship `min(unmet, stock, capacity)` on one new trip.
4. Unreachable villages receive nothing.

### Proportional

1. Let `D` be total verified demand on reachable villages. If `D` is 0, allocate nothing.
2. Let `S` be `min(total stock, sum of vehicle_count * capacity over all warehouses)`.
3. Give each reachable village an initial cap of `min(d_v, floor(d_v * S / D))`.
4. Run the same warehouse walk as first-come-first-served, but stop that village at its cap.
5. Distribute any leftover stock one kit at a time, in village UUID order, to reachable villages that are still below verified demand, still obeying vehicles, capacity, and open paths.

The floor and the leftover pass can leave kits unallocated. That is part of the baseline, not a reason to relax a constraint.

### Optimisation

Solve the CP-SAT model on the same snapshot and the same 5 second limit. Record `optimal`, `feasible`, `infeasible`, `timeout`, or `error` as the solver returns it.

## Metrics

Ratios use the same rounding as the API: half away from zero, 4 decimal places. A ratio whose denominator is 0 is null, not 0.

| Metric | Definition |
| --- | --- |
| Critical demand coverage | Kits allocated to critical villages / critical verified demand |
| Total demand coverage | Kits allocated / all verified demand, including unreachable villages |
| Worst-served village coverage | Minimum coverage among reachable villages with verified demand. Unreachable villages are excluded |
| Fairness shortfall | Sum of per-village shortfalls against `ceil(10 * d_v / 20)` for reachable villages |
| Estimated travel time | Sum of trip minutes |
| Constraint violations | Count of hard-constraint breaks in the candidate |
| Re-planning runtime | Milliseconds to build and solve the revised snapshot. Required for `closure-01`. Null for the original run |

A strategy with a non-zero violation count still appears in the result. Its coverage numbers are reported and marked with that count. They are not dropped to make the chart cleaner.

## Scenario inputs

These are the future fixture definitions. The files are not in the repository yet. Creating them is an implementation task. Filling their output metrics now is not allowed.

Seeds are integers passed to a single seeded random generator only where a scenario says a shuffle is used. The fixtures below are fully listed, so the allocation scenarios do not need a random draw. The seed is still recorded.

### balanced-01

Seed `1101`. Fairness ratio 0.5. All listed pairs are open.

| Warehouse | Stock | Vehicles | Capacity |
| --- | --- | --- | --- |
| `b1-w1` | 20 | 2 | 10 |
| `b1-w2` | 20 | 2 | 10 |

| Village | Verified kits | Urgency | `verified_at` | Paths |
| --- | --- | --- | --- | --- |
| `b1-v1` | 5 | high | `2026-01-01T00:00:00Z` | 10 min to each warehouse |
| `b1-v2` | 5 | high | `2026-01-01T00:05:00Z` | 10 min to each warehouse |
| `b1-v3` | 5 | critical | `2026-01-01T00:10:00Z` | 10 min to each warehouse |

One extra monitored village, `b1-silent`, has no report. It must appear in the verification gap count and must not appear in `D`.

### shortage-01

Seed `1102`. Fairness ratio 0.5. All listed pairs are open at 20 minutes.

| Warehouse | Stock | Vehicles | Capacity |
| --- | --- | --- | --- |
| `s1-w1` | 8 | 1 | 8 |

| Village | Verified kits | Urgency | `verified_at` |
| --- | --- | --- | --- |
| `s1-v1` | 6 | critical | `2026-01-01T01:00:00Z` |
| `s1-v2` | 6 | low | `2026-01-01T01:05:00Z` |
| `s1-v3` | 6 | medium | `2026-01-01T01:10:00Z` |

Stock cannot cover all 18 kits. The fairness target can therefore be missed. The result must show the shortfall. It must not raise stock to hide it. `s1-silent` has no report and is not demand.

### closure-01

Seed `1103`. Start from the `balanced-01` snapshot and solve an original plan. Then close the edge that connects `b1-v3` to the rest of the graph, keeping every other input the same, and solve a revision from that parent snapshot.

Record both plans, the coverage delta, and the revision's `replanning_runtime_ms`. The original plan's allocated quantities stay in the result. The revision must not overwrite them.

No strategy may treat `b1-v3` as reachable after the closure. Its unmet kits are unreachable demand, not a fairness shortfall.

## Extraction benchmark

### extraction-01

Seed `1104`. Twelve synthetic messages will be written during implementation: three Odia, three Hindi, three English, and three mixed. Each message has a gold label for village, safety, relief-kit quantity, need category, and urgency. Gold text is part of the fixture. It is not model output.

Field accuracy for a field is exact matches divided by 12, after the normalisation rules below. The five fields are reported separately. There is no single hidden score.

Normalisation:

- Village: match on the fixture's village id, not on a fuzzy spelling, unless the implementation later documents a specific alias list in this file before using it.
- Kit quantity: integer equality.
- Safety and urgency: enum equality.
- Need category: the set of categories on the message. Order does not matter.

A message that the model cannot parse counts as a miss on every gold field that was present, and the run status stays `available` only if the model call actually returned. If Featherless is not called, the scenario status is `failed` or `not_run`, never a fabricated accuracy.

The extractor under test is the same structured-extraction client the product uses. The benchmark does not send a second, secret prompt.

## Duplicate benchmark

### duplicates-01

Seed `1105`. Ten synthetic pairs will be labelled in the fixture: five `same` and five `distinct`. The suggester under test requires the same village and arrival within 6 hours, and then either normalised token overlap of at least 0.34 or a quantity score of at least 0.75. Token overlap is lexical Jaccard after case-folding and Indic digit folding. It is not a multilingual embedding. A pair the rule emits is a positive prediction. Identical quantities from two households can still be suggested. They are not merged until a person confirms.

| Quantity | Meaning |
| --- | --- |
| Precision | Predicted pairs that are labelled `same` / predicted pairs |
| Recall | Predicted pairs that are labelled `same` / pairs labelled `same` |
| F1 | Harmonic mean of precision and recall. Null if precision or recall is undefined because the denominator of either is zero |

Human confirm and reject actions are not part of this score. The benchmark measures suggestions before a person decides.

## Reproducibility

Each future result record contains:

- scenario id and seed
- strategy id, or `extraction` / `duplicates` for those two scenarios
- git revision
- command line
- dependency versions of OR-Tools, when a solver ran
- solver status, when a solver ran
- the metrics in this document
- `data_origin: synthetic`

The API reads stored records. An empty store returns `not_run` and null metric objects. It does not compute a fresh number inside the request and present it as a published benchmark, and it does not return these scenario inputs as if they were outputs.

## Current contents

Stored files stay separate. Do not average them.

- `benchmark/results/historical/2026-12-12-v1.json` is the earlier allocation suite.
- `benchmark/results/benchmarks.json` is the later suite. Optimisation allocated 1602 of 5438 kits, with 3836 unmet and 0 constraint violations, optimal on 50 of 50. Urgency-greedy allocated 1427, first-come 1420, and proportional 897. Solver median 9.5 ms and p95 159 ms are solver time, not API latency. This quality phase did not change those strategies and did not rerun the suite.
- `benchmark/results/carrier-sms-2026-12-12.json` is one real carrier SMS. It is not a synthetic score.
- Extraction files `benchmarks.json`, `extraction-heldout-c08324f.json`, `extraction-heldout-49d1092.json`, and `extraction-heldout-v3.json` use different samples. The v3 file attempted 14 of 14 fresh messages.
- Duplicate files v1, v2, `duplicate-challenge-v2-comparison.json`, and `duplicate-challenge-v3.json` are different sets. v3 was scored once. Its gold is same village, six-hour window, and same incident.
