# Optimisation model

**Status: implemented in `backend/app/optimization`.** The engine is Google OR-Tools CP-SAT with the weighted integer objective below. It is not a sequence of separate lexicographic solves. `priority_holds` checks that one critical unmet kit, one weighted non-critical unit, and one fairness kit each beat the maximum of every lower term whenever `P1` stays within `10^12`. The full expression `P1 * critical_kits + P2 * weighted_unmet + P3 * fairness + travel` must also stay at or below `2^62`, or the solve is rejected before CP-SAT starts. Search uses one worker and a fixed random seed. `solver_runtime_ms` is 0 only when CP-SAT is not called (no verified demand, or the coefficient guard). A real solve is recorded as at least 1 ms. The worked example's objective 3267 is recomputed in a unit test and is not a benchmark result.

The running allocator is this CP-SAT model. A language model must not choose the quantities. `proportional` now uses Hamilton largest-remainder village caps and fills a vehicle up to capacity. `urgency_greedy` serves critical demand before lower urgency, with the same hard constraints. A baseline status of `feasible` means the independent validator accepted the shipments. Only CP-SAT status `optimal` sets `proven_optimal`. One vehicle makes one direct warehouse-to-village trip, so leftover stock can stay behind when every vehicle has already been assigned. Fairness is the term below critical unmet demand and weighted non-critical unmet demand. Raising the fairness target does not override those higher terms. Changing a route can change travel time while village kit totals stay the same, and the comparison payload reports that in `route_deltas`.

## Commodity and villages

The only commodity is a relief kit. Rescue, medical, and other reported needs do not appear in the model.

The village set `V` contains villages that have verified kit demand for the snapshot. A village with no verified report is not in `V` and is not given a demand of zero or a guessed demand. A village can be in `V` and still be unreachable. Unreachable verified demand stays unmet and is reported separately.

## Sets

| Symbol | Meaning |
| --- | --- |
| `W` | Warehouses in the snapshot |
| `V` | Villages with verified kit demand |
| `A` | Directed service pairs `(w, v)` where an open path exists from `w` to `v` |

`A` is computed on the snapshot graph, not on the live graph, when the two differ. Bidirectional stored edges are traversable both ways. Closed edges and missing edges are absent. Path travel time is the shortest path by integer minutes. Distance follows that same path.

## Parameters

| Symbol | Unit | Meaning |
| --- | --- | --- |
| `d_v` | kits | Verified demand at `v`. Integer, `d_v > 0` |
| `u_v` | enum | Strongest verified urgency at `v` |
| `s_w` | kits | Inventory in the snapshot |
| `n_w` | vehicles | Vehicles available at `w` |
| `q_w` | kits | Capacity of one vehicle at `w` |
| `t_wv` | minutes | Shortest open-path travel time. Integer, at least 1, defined only for `(w, v)` in `A` |
| `ρ` | ratio | Fairness target, `k / 20` for an integer `k` from 0 to 20. Default `10/20` |

Urgency weights are positive integers. Defaults are `low = 1`, `medium = 2`, `high = 4`, `critical = 8`, `unknown = 1`. A request may override them with integers from 1 to 20 if `critical >= high >= medium >= low >= 1` and `unknown <= low`. Otherwise the request is rejected before a solve. The strongest verified urgency on a village is used even when one of those records has zero verified kits. That does not create kit demand. A certificate checks the stored shipments, including distance and travel time, against the snapshot. It is not a formal proof of global optimality. The exact objective is rebuilt from the integer decisions. Above 2^53 the solver's floating-point value is accepted only within one unit in the last place.

The fairness target in kits is:

```text
target_v = ceil(k * d_v / 20)
```

for each village that has at least one pair in `A`. Unreachable villages have no fairness target.

## Decision variables

All of these are non-negative integers.

| Variable | Meaning |
| --- | --- |
| `x_wv` | Kits shipped from warehouse `w` to village `v`. Zero if `(w, v)` is not in `A` |
| `y_wv` | Direct trips from `w` to `v`. One trip uses one vehicle and does not continue to another village |
| `z_v` | Unmet verified kits at `v` |
| `f_v` | Fairness shortfall in kits, and only for villages with a path in `A` |

## Hard constraints

Inventory:

```text
for each w:  sum over v of x_wv  <=  s_w
```

Demand balance:

```text
for each v:  sum over w of x_wv  +  z_v  =  d_v
```

A trip must carry at least one kit, and a vehicle cannot carry more than its capacity:

```text
y_wv <= x_wv
x_wv <= q_w * y_wv
```

One trip per available vehicle. Vehicles are not reused and do not serve two villages:

```text
for each w:  sum over v of y_wv  <=  n_w
```

Accessibility:

```text
if (w, v) is not in A:  x_wv = 0 and y_wv = 0
```

No constraint forces `z_v` to zero. Serving every village is not a hard constraint. Closed roads are hard constraints.

## Fairness

For each reachable `v`:

```text
sum over w of x_wv  +  f_v  >=  target_v
```

`f_v` is reported. A positive shortfall does not make the model infeasible. Unreachable villages are omitted here so a closed road is not described as a fairness miss. They appear in the unreachable list, and their unmet kits still count in `z_v`.

## Objective

CP-SAT minimises an integer linear function. Priority, from highest to lowest, is:

1. Unmet kits at critical villages.
2. Weighted unmet kits at all other villages in `V`.
3. Fairness shortfall kits on reachable villages.
4. Total trip travel time.

Let:

```text
W_max = sum over non-critical v of (weight(u_v) * d_v)
F_max = sum over reachable v of target_v
T_max = max(1, max_t * sum over w of n_w)
```

`max_t` is the largest `t_wv` in `A`, or 1 when `A` is empty. Then:

```text
P3 = T_max + 1
P2 = P3 * (F_max + 1)
P1 = P2 * (W_max + 1)
```

Minimise:

```text
P1 * (sum of z_v over critical v)
+ P2 * (sum of weight(u_v) * z_v over non-critical v)
+ P3 * (sum of f_v over reachable v)
+ (sum of t_wv * y_wv over A)
```

One critical unmet kit outweighs every non-critical, fairness, and travel term. One weighted non-critical unmet kit outweighs every fairness and travel term. One fairness-shortfall kit outweighs every travel term. Weights do not relax a hard constraint.

If `P1` would exceed `10^12`, the run is stored with `solver_status: error` and no quantities. The MVP also rejects a solve, with a validation error, when the snapshot has more than 30 villages, more than 6 warehouses, a village demand above 10000, or a travel time above 10000.

The solver time limit is 5 seconds.

## Solver status

| Status | Meaning | Quantities in the response |
| --- | --- | --- |
| `optimal` | Proven optimal under this objective and the hard constraints | The solution |
| `feasible` | A feasible incumbent exists and is not proven optimal. Timeouts with an incumbent use this status | The incumbent, with an explanation that it is not proven optimal |
| `infeasible` | CP-SAT proved no integer point exists | Empty shipment list. No repaired plan |
| `timeout` | Time limit hit with no feasible incumbent | Empty shipment list. `objective_value` null |
| `error` | The solver could not be called, or a coefficient guard failed | Empty shipment list |

With the slack variables above, a valid snapshot should not be infeasible. Shortage, zero vehicles, and closed roads are feasible plans with unmet demand. `infeasible` is still a first-class result. The implementation must not convert it into a full delivery.

`constraint_violations` is empty for `optimal` and `feasible`. For `infeasible` it names the failed hard group when CP-SAT exposes one. It must not be filled with a guessed cause.

Approval is allowed only for `optimal` and `feasible`. That approval still does not mean the kits were delivered.

## Response metrics

These are derived from the solution and the snapshot. They are defined here so the API and the benchmarks share one meaning.

| Metric | Definition |
| --- | --- |
| Total verified demand | `sum d_v`, including unreachable villages in `V` |
| Total available inventory | `sum s_w` |
| Total allocated kits | `sum x_wv` |
| Unmet demand | `sum z_v` |
| Village coverage ratio | `allocated / d_v` for a reachable village, rounded half away from zero to 4 decimal places. Null if the village is unreachable |
| Critical coverage | Allocated kits on critical villages divided by critical demand. Null if none of that demand exists. Same rounding |
| Worst-served coverage | Minimum village coverage ratio among reachable villages in `V`. Null if there is no reachable village in `V` |
| Fairness shortfalls | Reachable villages with `f_v > 0` |
| Estimated travel time | `sum t_wv * y_wv` |
| Unreachable villages | Villages in `V` with no pair in `A` |

Warehouse totals and trip rows come from `x_wv` and `y_wv`. A trip row exists only when `y_wv > 0`.

## Re-planning

A revision copies the parent snapshot, then applies the selected disruption ids:

- A road closure removes that edge from the copied graph.
- A road reopen puts that edge back only if the parent snapshot had it closed.
- An inventory simulation sets that warehouse's snapshot stock to `resulting_inventory_kits`, which must be less than or equal to the parent snapshot stock.

The copied demand does not change. Live warehouse rows and live edges change only when the disruption itself was operational, and that live change already happened before the revision. The revision never writes an approved parent's quantities.

`trigger` is `road_simulation` when every overlay is a road disruption, `inventory_simulation` when every overlay is an inventory simulation, and `operational_change` when every overlay is already an applied operational road change. Mixed overlays use `road_simulation` if any overlay is a road, otherwise `inventory_simulation`. `mode` is `simulation` when any overlay is hypothetical. Otherwise it is `operational`.

## Edge cases

| Case | Result |
| --- | --- |
| No verified demand | `V` is empty. Status `optimal`. All kit totals are 0. Explanation says there is no verified demand. Silent villages are not listed as unmet demand |
| Stock or vehicles cannot cover demand | `optimal` or `feasible`, with `z_v` and any `f_v` reported |
| Village in `V` has no open path | `x = 0`, `z_v = d_v`, listed as unreachable, no fairness variable |
| Fairness ratio 0 | Every `target_v` is 0, so every `f_v` is 0 |
| Fairness ratio 1 | `target_v = d_v`. Shortfall equals unmet on reachable villages. Still feasible |
| Capacity 0 or vehicle count 0 | Trips stay 0 because a trip must carry a kit and capacity forbids it. All demand is unmet |
| Empty trip | Forbidden by `y_wv <= x_wv` |
| Two reports, one incident | Already collapsed to one `d_v` contribution before the solve, using the maximum verified quantity |
| Approved plan, then a closure | The approved run stays byte-for-byte except its derived `live_inputs_changed` flag. A new run holds the new numbers |

## Worked example

This instance is fictional. It is small enough to check by hand. It is not a recorded solver run, and the runtime in any API example of this instance is not a measurement.

Monitored village with no report: "Danpur". It is not in `V`.

| Place | Verified kits | Urgency | Notes |
| --- | --- | --- | --- |
| Ratna `V1` | 8 | critical | Open to W1 in 20 min, to W2 in 50 min |
| Kharod `V2` | 6 | medium | Open to W1 in 30 min, to W2 in 15 min |
| Belpada `V3` | 4 | low | No open path |
| Danpur | none | none | Silence. Excluded |

| Warehouse | Stock | Vehicles | Capacity per vehicle |
| --- | --- | --- | --- |
| W1 | 10 | 1 | 8 |
| W2 | 6 | 1 | 6 |

`ρ = 0.5`, so `k = 10`. Targets: Ratna `ceil(80 / 20) = 4`, Kharod `ceil(60 / 20) = 3`. Belpada has no target.

Bounds: `W_max = 2*6 + 1*4 = 16`, `F_max = 7`, `T_max = 50 * 2 = 100`, `P3 = 101`, `P2 = 808`, `P1 = 13736`.

Hand solution:

- W1 sends 8 kits to Ratna on 1 trip, 20 minutes. Stock 10, capacity 8, and the single vehicle allow it.
- W2 sends 6 kits to Kharod on 1 trip, 15 minutes. Stock 6 and capacity 6 allow it.
- Belpada receives nothing. Unmet is 4. It is unreachable, not a fairness shortfall.
- Danpur is not a demand row.

No other assignment covers both reachable villages. W2 cannot carry Ratna's 8 kits. W1 has only one vehicle, so it cannot also serve Kharod.

Checks:

- Inventory used is 8 and 6, both within stock.
- Trips are 1 and 1, within vehicle counts.
- Kits on each trip are within capacity.
- Demand balance: `8 + 0 = 8`, `6 + 0 = 6`, `0 + 4 = 4`.
- Fairness: Ratna `8 >= 4`, Kharod `6 >= 3`, both shortfalls 0.
- Critical unmet is 0. Non-critical weighted unmet is `1 * 4 = 4`. Travel is `35`.
- Objective is `808 * 4 + 35 = 3267`.

Derived metrics: verified demand 18, inventory 16, allocated 14, unmet 4, critical coverage 1, worst-served reachable coverage 1, total coverage `14/18` rounded to 0.7778, fairness shortfalls empty, unreachable list contains only Belpada.

`backend/tests/test_solver.py` builds this snapshot, recomputes 3267 from the coefficients, and checks the CP-SAT result. That test is not a benchmark result.

`backend/app/scenarios/shortage.py` is a separate labelled synthetic instance. It is not seeded into the database and it does not overwrite operational stock. Demand exceeds the two depots, urgencies differ, one village has no open path, and another village has a short path and a long path so a later closure can still re-route. The solver chooses the quantities. The module does not store an expected allocation.
