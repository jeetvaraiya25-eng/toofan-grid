<p align="center">
  <img src="frontend/public/mark.svg" alt="Toofan Grid mark" width="72" height="72" />
</p>

<h1 align="center">Toofan Grid</h1>

<p align="center"><strong>When the network goes silent, relief must not.</strong></p>

<p align="center">
  AI-assisted cyclone response and relief allocation for Odisha.<br/>
  Built for HackOdisha 6.0. Human-controlled decision support for scarce kits, damaged roads, and SMS reports.
</p>

<p align="center">
  <a href="https://toofan-grid.vercel.app"><strong>Live demonstration</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/jeetvaraiya25-eng/toofan-grid">Repository</a>
  &nbsp;·&nbsp;
  <a href="docs/optimization-model.md">Optimisation model</a>
  &nbsp;·&nbsp;
  <a href="docs/benchmark-methodology.md">Benchmark methodology</a>
</p>

<p align="center">
  <a href="https://toofan-grid.vercel.app"><img alt="Live site" src="https://img.shields.io/badge/live-toofan--grid.vercel.app-0f766e" /></a>
  <img alt="React 19" src="https://img.shields.io/badge/React-19-149eca" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178c6" />
  <img alt="Vite" src="https://img.shields.io/badge/Vite-8-646cff" />
  <img alt="Python" src="https://img.shields.io/badge/Python-FastAPI-009688" />
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-Neon-336791" />
  <img alt="OR-Tools" src="https://img.shields.io/badge/OR--Tools-CP--SAT%209.15-f9ab00" />
  <img alt="NetworkX" src="https://img.shields.io/badge/NetworkX-3.7-0b3d91" />
</p>

A citizen can report by SMS when mobile data is down. SMS still needs cellular service. The receiving gateway needs internet. A language model may propose structure for Odia, Hindi, English, or mixed text. A person verifies it. Only verified relief-kit demand enters a mathematical allocator. Google OR-Tools CP-SAT chooses the quantities. NetworkX measures open roads. An official approves or rejects the recommendation. Approval is an audit event. It is not proof that a vehicle moved or a kit was delivered.

The [public site](https://toofan-grid.vercel.app) serves a labelled synthetic demonstration. On 13 December 2026, `GET /bridge/health` returned `{"status":"ok"}` and `GET /bridge/public/overview` returned the synthetic Odisha-coast exercise: 10 villages, 3 still requiring contact verification, 90 verified kits, and no approved operational plan selected. That response is not a live cyclone.

## Product

Captures below are from the local review build. They show the synthetic demonstration. Storm artwork on the landing page is an original illustration, not satellite imagery. Sources: [frontend/REVIEW_REPORT.md](frontend/REVIEW_REPORT.md).

| Command Centre | Allocation |
| --- | --- |
| ![Command Centre overview](frontend/public/overview.webp) | ![Allocation recommendation](frontend/review/allocation.webp) |
| Terrain, demand, and the decision queue | CP-SAT shipments, coverage, and the operator decision |

| Roads | Evidence Lab |
| --- | --- |
| ![Road and terrain view](frontend/review/command.webp) | ![Evidence Lab](frontend/review/evidence.webp) |
| MapLibre terrain, with an SVG network when WebGL is unavailable | Synthetic suites, labelled separately from the carrier record |

Further captures: [verification](frontend/review/extract.webp), [routing](frontend/review/solve.webp), [benchmark view](frontend/review/proof.webp), [narrow layout](frontend/review/mobile.webp).

## The problem

A cyclone on the Odisha coast fails in several places at once.

Cellular data and broadband fail before the cell network that still carries SMS. Reports then arrive as short, mixed-language texts, often without a stable village spelling, an explicit kit count, or a way to tell two households apart. The same incident is texted twice. Two different households ask for the same number of kits. Villages that send nothing are an information gap. Silence is not a demand figure.

Warehouses hold a finite stock and a small fleet. One vehicle can make one direct trip. A bridge that is missing from the road graph, or marked closed, is not an open road. A queue of raw messages does not say which of those constraints binds.

Collecting reports is the start of the work. It does not decide whose need has been verified, whether two texts are one incident, which villages have not been contacted, which depot can spare a vehicle, or which plan remains feasible after a road closes. First-come-first-served will spend the fleet on whoever was reviewed first. An unconstrained wish-list will promise kits the warehouses do not have.

## What the system does

```mermaid
flowchart TB
  subgraph ingress [Reporting]
    handset[Citizen handset<br/>cellular SMS, no mobile data required]
    gateway[Android SMS Gateway<br/>internet required to forward]
    simulator[Labelled SMS simulator]
  end

  subgraph intelligence [Verification]
    extract[Gemini structured extraction<br/>or deterministic parser]
    review[Human review]
    dup[Duplicate suggestion<br/>confirmed only by a person]
    demand[Verified village kit demand]
  end

  subgraph planning [Planning]
    graph[NetworkX shortest open path]
    solve[OR-Tools CP-SAT<br/>custom integer model]
    explain[Explanation, bottlenecks,<br/>counterfactuals, certificate]
  end

  room[Command Centre]
  audit[(Audit log)]

  handset --> gateway --> extract
  simulator --> extract
  extract --> review --> demand
  review --> dup --> demand
  demand --> solve
  graph --> solve
  solve --> explain --> room
  review --> room
  room --> audit
  solve --> audit
```

1. **SMS intake.** A signed `sms:received` webhook from [SMS Gateway for Android](https://docs.sms-gate.app/features/webhooks/) (capcom6) stores one message. Phone numbers are discarded. The same device id and message id are one row. The local simulator is labelled `simulator` on every record and is not a carrier.
2. **Extraction.** With `AI_PROVIDER=gemini` and a key, Gemini (`gemini-3.5-flash-lite` on the stored runs) proposes village, safety, urgency, need category, and kit quantity. Evidence quotes must be substrings of the SMS. A Hindi delivery phrase, Odia `ନାହିଁ`, a count of people, or a count of families does not become a kit request. If the model fails, the deterministic parser reads an explicit pattern, including Devanagari and Odia digits. It does not invent the rest. Featherless is a separate provider. It is not called when Gemini fails.
3. **Human verification.** Every extraction waits for a person, including a high-confidence one. `verify` sets the village, safety, urgency, and verified kit quantity. `reject` creates no demand. A verified quantity of 0 means the contact found no kit need.
4. **Duplicates.** A suggestion requires the same village and arrival within six hours, then lexical overlap. Equal quantities are not proof of one incident. A confirmed pair contributes the maximum verified quantity, not the sum. Distinct incidents in the same village are added. Nothing merges itself.
5. **Verified demand.** The solver sees verified relief kits only. Rescue and medical needs stay visible and stay out of the kit model. A monitored village with no verified report is a contact-verification gap. It is absent from the demand vector.
6. **Allocation.** CP-SAT assigns integer kit shipments and direct warehouse-to-village trips under hard inventory, fleet, capacity, and open-road constraints.
7. **Replanning.** A road closure or an inventory reduction can be simulated on a copied snapshot. The parent plan stays stored. A new run is a new version.
8. **Explanation and approval.** The explanation is assembled from the solver numbers. An independent checker recomputes the constraints. An official approves or rejects. The audit log records the decision.

The control room calls the HTTP API. It does not call Gemini or CP-SAT itself. The extractor does not write a plan. The solver does not ask a language model how many kits to send.

## Mathematical optimisation

The formulation is documented in [docs/optimization-model.md](docs/optimization-model.md) and implemented in `backend/app/optimization`. OR-Tools CP-SAT is the search engine. The decision variables, the priority weights, the trip coupling, and the fairness shortfall are this project's model. NetworkX answers reachability and shortest open-path time. It does not choose quantities.

The commodity is one relief kit. The village set `V` contains villages with verified kit demand. A silent village is not given a demand of zero and is not given a guessed demand.

### Decision variables

All of these are non-negative integers.

| Variable | Meaning |
| --- | --- |
| `x_wv` | Kits shipped from warehouse `w` to village `v`. Zero when no open path exists |
| `y_wv` | Direct trips. One trip uses one vehicle and does not continue to another village |
| `z_v` | Unmet verified kits at `v` |
| `f_v` | Fairness shortfall, and only for a village with an open path |

### Hard constraints

```text
inventory:     for each w,  sum_v x_wv  <=  stock_w
balance:       for each v,  sum_w x_wv  +  z_v  =  demand_v
trip load:     y_wv <= x_wv  and  x_wv <= capacity_w * y_wv
fleet:         for each w,  sum_v y_wv  <=  vehicles_w
access:        if no open path,  x_wv = 0 and y_wv = 0
```

Serving every village is not required. A shortage, a fleet of zero, or a closed road remains a feasible plan with unmet kits. An infeasible model stays infeasible. The implementation does not repair it into a full delivery. Closed edges and missing edges are absent from the graph.

The API solver limit is 5 seconds, one search worker, random seed 1. The published benchmark script builds each scenario with a 2 second limit. A snapshot with more than 30 villages, more than 6 warehouses, a village demand above 10,000, or a travel time above 10,000 minutes is rejected before CP-SAT starts.

### Objective hierarchy

CP-SAT minimises one integer linear function. The hierarchy is encoded in the coefficients, so one higher-priority kit outweighs the maximum of every lower term. It is not a sequence of separate solves.

Default urgency weights are `low = 1`, `medium = 2`, `high = 4`, `critical = 8`, `unknown = 1`. The fairness target is `ceil(k * demand_v / 20)` with default `k = 10`, so half of verified demand, rounded up, on reachable villages only. An unreachable village has no fairness target. Its unmet kits still count in `z_v`.

```text
P3 = T_max + 1
P2 = P3 * (F_max + 1)
P1 = P2 * (W_max + 1)

minimise
    P1 * (critical unmet kits)
  + P2 * (weighted non-critical unmet kits)
  + P3 * (fairness shortfall kits)
  + (travel minutes on the trips taken)
```

`W_max` is the largest weighted non-critical unmet the snapshot can produce. `F_max` is the sum of fairness targets. `T_max` bounds total trip minutes. The order is:

1. Minimise unmet critical demand.
2. Minimise weighted non-critical unmet demand.
3. Minimise fairness shortfall.
4. Minimise travel time.

If `P1` would exceed `10^12`, or the full expression could exceed `2^62`, the run is stored as `error` and no quantities are returned. Above `2^53`, the solver's floating-point objective is accepted only within one unit in the last place. The exact integer is rebuilt from the decisions and exposed as `objective_value_exact`.

`proven_optimal` is set only when CP-SAT returns `optimal`. A timed-out incumbent is `feasible` and is labelled as not proven optimal. Approval is allowed for `optimal` and `feasible`. That approval still does not mean the kits were delivered.

### Why this beats first-come-first-served

First-come-first-served walks villages in verification order and warehouses in id order, then ships `min(unmet, stock, capacity)` on one new trip. It honours the same hard constraints. It has no term for critical demand, fairness, or travel.

Under scarcity the early villages consume the fleet. On the 50-scenario synthetic suite below, that policy leaves **1,019** critical kits unmet. The CP-SAT model leaves **168**. It also places **1,602** kits against **1,420** for first-come and **1,427** for urgency-first. Urgency-first serves critical villages before lower urgency and still misses the joint trade-off among fairness, residual non-critical demand, and which warehouse should move.

The optimiser does not win every recorded column. First-come allocates more kits on 9 of 50 scenarios and records less travel on 46. Its aggregate weighted non-critical unmet is lower, because the objective will leave a non-critical kit behind to cover a critical one. Travel sits last on purpose: a shorter trip is not allowed to displace a critical kit.

### What an official can inspect

- **Bottlenecks** name warehouses that used all of their snapshot stock or all of their vehicles. The API calls that an observation. A fully used resource is not, by itself, proof that it is the only limit.
- **Counterfactuals** re-solve a copy with one extra vehicle, ten extra kits, five extra units of capacity, or previously closed roads reopened. Live stock and live edges stay as they were. `mutates_operations` is false.
- **Road closures** in simulation copy the parent snapshot and remove the edge. The parent quantities stay. An operational closure changes the live edge and blocks approval of a plan built on the old graph. A simulation run cannot be approved.
- **The certificate** recomputes inventory, fleet, capacity, open paths, demand balance, travel time, distance, and fairness shortfall from the stored shipments. Its kind is `independent_constraint_check`. The text says it is not a formal proof of global optimality. CP-SAT's own `optimal` status is that claim, and only for this objective.

A worked instance, Ratna / Kharod / Belpada, has objective **3267**. `backend/tests/test_solver.py` recomputes that number and checks the CP-SAT result. It is a unit fixture. It is not a benchmark score.

## Measured results

Every allocation figure below is synthetic. None of it is a measured outcome from a real Odisha cyclone, a real warehouse ledger, or a real SMS corpus. The carrier section is separate and small.

The comparison a reader can recompute is:

| Strategy | Relief kits allocated | Critical unmet demand |
| --- | ---: | ---: |
| Toofan Grid optimiser | 1,602 | 168 |
| Urgency-first | 1,427 | 228 |
| First-come-first-served | 1,420 | 1,019 |
| Revised proportional allocation | 1,183 | 941 |

On that comparison, against urgency-first:

- **12.26% more kits allocated:** `(1602 − 1427) / 1427`.
- **26.32% less critical unmet demand:** `(228 − 168) / 228`.
- **50/50 scenarios** returned CP-SAT status `optimal` for the optimiser. The baselines are marked `feasible` when the independent checker accepts them. They are not proofs of optimality.
- **Zero hard-constraint violations** on the optimiser's 50 scenarios. The same checker also recorded zero violations for the three baselines in these files. A violation would have been kept in the table.
- **9.5 ms median solver time** on the published suite. That is CP-SAT time inside the process, not API latency. For 50 sorted runs the median is the mean of the 25th and 26th values, 9 ms and 10 ms. The 95th percentile in that list is 159 ms. The longest stored run is 496 ms.

The suite demand is **5,438** verified kits. The optimiser allocates 1,602 and leaves **3,836** unmet. Most demand stays unmet because stock and vehicles are hard limits. The result is a better use of a scarce fleet, not coverage of the scenario.

Pairwise counts from the 13 December file, as wins / ties / losses for the optimiser:

| Against | Kits allocated | Critical unmet | Travel time |
| --- | --- | --- | --- |
| Urgency-first | 32 / 18 / 0 | 11 / 39 / 0 | 16 / 14 / 20 |
| First-come-first-served | 29 / 12 / 9 | 49 / 1 / 0 | 4 / 0 / 46 |
| Revised proportional | 46 / 2 / 2 | 48 / 2 / 0 | 30 / 3 / 17 |

Critical unmet never loses to any of the three baselines on this suite. Kit totals do. First-come wins 9 scenarios. Revised proportional wins 2.

### Which file is which

Do not average these files.

| File | What it is |
| --- | --- |
| [benchmark/results/benchmarks.json](benchmark/results/benchmarks.json) | Published suite at git `f80386a`, OR-Tools 9.15.6755, generated 12 December 2026. Optimiser 1,602 kits, urgency-first 1,427, first-come 1,420, **historical proportional 897**. Median solver time **9.5 ms**. |
| [benchmark/results/benchmarks-2026-12-13-proportional-order.json](benchmark/results/benchmarks-2026-12-13-proportional-order.json) | The same 50 scenarios after proportional allocation visits larger Hamilton quotas first. Revised proportional allocation is **1,183** kits and **941** critical unmet. This file's own solver median is **9.0 ms**. It does not replace `benchmarks.json`. |
| [benchmark/results/historical/2026-12-12-v1.json](benchmark/results/historical/2026-12-12-v1.json) | Earlier suite, kept intact. |
| [docs/benchmark-methodology.md](docs/benchmark-methodology.md) | Scenario rules, metrics, and the instruction that a hand-filled JSON file is not a result. |
| [frontend/src/fixtures/evidence.json](frontend/src/fixtures/evidence.json) | Landing-page figures recomputed from the files above. `frontend/tests/landing-evidence.test.mjs` fails if those figures drift. |

The proportional change removes an ordering disadvantage. It does not shrink the fleet. Historical proportional fairness shortfall on the published suite was 2,041 kits. The revised file records 1,786. The optimiser's fairness shortfall in both published totals is 1,754.

`benchmark/run_benchmarks.py` is the writer of `benchmark/results/benchmarks.json`. Running it replaces that file. It does not rewrite the historical file or the 13 December proportional file. With `AI_PROVIDER=gemini` it will call Gemini. A failed call stays a failure. It is not recorded as zero accuracy.

### Extraction and duplicates

These are synthetic held-out texts. They are not production accuracy, and they are not one score.

| Evidence | Result | Boundary |
| --- | --- | --- |
| [extraction inside benchmarks.json](benchmark/results/benchmarks.json) | 43 of 60 Gemini calls completed. 17 were rate-limited. | Rate-limited rows are omitted from the accuracy denominator. They are not zeros. |
| [extraction-heldout-49d1092.json](benchmark/results/extraction-heldout-49d1092.json) | 59 of 60 schema-valid at `gemini-3.5-flash-lite`, paced 3 seconds apart. One provider error. On the 59, village, kits, category, safety, and urgency were each 59/59. | Synthetic `extraction_heldout_v2`. English 11/12 schema-valid. Hindi, Odia, Romanised Odia, and mixed were 12/12. |
| [extraction-heldout-v3.json](benchmark/results/extraction-heldout-v3.json) | 14 of 14 schema-valid. Field accuracy 14/14 on those messages, including failures in the denominator. Failures were zero on this run. | 14 fresh messages. Not combined with the 43 or the 59. |
| [extraction-heldout-c08324f.json](benchmark/results/extraction-heldout-c08324f.json) | 23 Gemini completions, 16 deterministic fallbacks, 21 Gemini failures. Gemini-only field accuracy on the 23 was 23/23. | A deterministic row is not a Gemini completion. |
| [duplicate-challenge-v3.json](benchmark/results/duplicate-challenge-v3.json) | 32 pairs, scored once. Precision 1.0, recall 0.9375, F1 0.9677. One false negative, `h11`. | A person still confirms every link. Transitive closure is not applied. |

The earlier duplicate challenge v2, scored once before the later rule adjustment, was precision 0.9000 and recall 0.5625. Rescoring those same pairs is a tuned result. It is not a new held-out set. People and family counts did not become kit quantities on the completed extraction rows.

### Carrier SMS

[benchmark/results/carrier-sms-2026-12-12.json](benchmark/results/carrier-sms-2026-12-12.json) is one real carrier delivery, received 12 December 2026.

The sending phone had Wi-Fi and mobile data off. The text was the synthetic sentence `Synthetic Danpur needs 4 relief kits`. No phone number is stored. An unsigned local POST returned 401. One signed tunnel POST to the webhook returned 200. Gemini extracted 4 kits and left urgency unknown, because the SMS states none. Verified demand stayed 90 until a person verified the report, then became 94. The following allocation was `optimal`: 90 kits allocated, 4 unmet, all 6 vehicles used, Danpur reachable and still unmet because the fleet was exhausted elsewhere. The independent certificate was valid, with zero violations. No second delivery of that same message was observed, so replay was not exercised by the phone.

The Evidence Lab also describes a later owner retest at Nilgiri Halt: one signed message, deterministic fallback reading 6 kits, demand moving from 94 to 100 only after review, and a proposed plan allocating 90 of 100 kits with Nilgiri Halt unmet by 6. That narrative is the owner's retest log, linked when a stored plan with actor label `Physical retest` is present. It is not a second file in `benchmark/results/`. Earlier backend notes record that this second physical SMS was not written into the published carrier file, and that the listener on port 8004 was not restarted onto later code. Current gateway health is unknown. Neither test is a general SMS accuracy study.

### Exhaustive solver checks

[docs/backend-readiness-report.md](docs/backend-readiness-report.md) records that exhaustive CP-SAT checks matched 150 of 150, and that six extreme objectives matched. The repository does not contain a script or a result file that lists those 150 cases, so that count cannot be recomputed from `benchmark/results/`. What a reader can rerun is `backend/tests/test_solver.py`, including objective 3267, and the one-vehicle and two-warehouse enumerations in `backend/tests/test_phase8.py`.

## Where this sits among humanitarian systems

The notes below describe what those projects publish about themselves. Toofan Grid's benchmark suite was **not** run against them. A higher kit total in the table above is a comparison with three baselines in this repository.

| System | Published strength | What this repository adds |
| --- | --- | --- |
| [Ushahidi](https://www.ushahidi.com/features/) | Crowdsourced reports by SMS, email, web, and other channels, then triage, workflow, and maps. The platform manual describes collection, management, and visualisation. The 2010 Haiti 4636 short code showed how unstructured SMS can be structured by people and passed to responders. | The same reporting problem is carried through to verified kit demand and a constrained allocation, with duplicate confirmation, an audit log, and an explicit statement that silence is not demand. |
| [Sahana Eden](https://sahanafoundation.org/products/eden/) | A humanitarian information system. Its inventory and request modules track warehouse stock, commitments, and shipments between sites. Staff match a request to a warehouse that has the item. | Eden's published request flow is a commitment and a shipment record. This project adds an integer optimisation model with a declared priority order, a fairness shortfall, unreachable villages kept out of that shortfall, and a certificate that recomputes the constraints. |
| [WFP Optimus](https://innovation.wfp.org/project/optimus) | WFP's supply-chain decision-support system. Mathematical models compare food-basket design, sourcing, and delivery networks under operational constraints such as lead time and funding. WFP reports operational use across many country operations. | Optimus plans professional logistics data for food assistance at a scale this prototype does not approach. Toofan Grid starts from a citizen SMS in Odia, Hindi, or English, refuses to treat an unverified extraction as demand, and allocates one relief-kit commodity with a human approval step. |
| [Humanitarian OpenStreetMap Team](https://www.hotosm.org/en/programs/disaster-response/) | Crisis mapping. HOT coordinates volunteers and local communities to produce open road, building, and place data when those layers are missing. | This demonstration uses a stored road graph, Natural Earth coastline, and Mapzen terrain tiles in the interface. Missing edges are not treated as open. It does not replace HOT's map production. A later import of an OpenStreetMap extract would have to be present and labelled before it could be used. |

The useful distinction is the workflow in one system: a message that does not need mobile data, a verified demand vector, a solver that cannot spend stock it does not have, a replanned version that leaves the parent plan intact, and a person who approves the recommendation.

## Engineering challenges

### SMS when the sender has no mobile internet

The sender needs cellular service, not a data plan. The gateway phone is a different handset and needs internet to forward the webhook. Phone numbers in the payload are discarded and are not the idempotency key. Idempotency is the gateway device id plus the message id. A different body for that pair returns 409. The webhook process does not mount operator routes. Twilio's webhook exists and returns 501 until credentials exist. Exotel is not configured. The verified outcome is the sanitised carrier record above: one signed acceptance, no phone number stored, demand unchanged until review.

### Multilingual and ambiguous messages

Kit quantities have to be grounded in the text. The deterministic parser reads Devanagari and Odia digits from the original SMS. Clause boundaries keep "no water" from cancelling a kit request, and "delivered" or Odia `ନାହିଁ` from creating one. Unknown urgency stays unknown. The stored Gemini runs above are the measured outcome, each on its own sample. They are not a field corpus.

### Provider failure

Gemini quota, rate limit, timeout, and an empty object are stored failures. No fields are inferred to hide them. `AI_PROVIDER=gemini` does not fall through to Featherless. An earlier Featherless call returned HTTP 402 and was not purchased or retried. A funded Featherless completion is still absent. The deterministic parser remains available with both keys empty. Rate-limited extraction rows were kept out of the accuracy denominator.

### Duplicate reports and inflated demand

Two households can request the same number of kits. The suggester will not treat equal quantities as duplicate proof. A confirmed same incident contributes the maximum, which is what kept a test case from falling from 108 kits to 96 when a cross-village confirm was rejected. Distinct incidents still sum. Held-out v3 is the score in the table above. `h11` remains a miss: the texts share a lane and water without enough overlapping tokens.

### Scarcity and fairness

A plan that looks fair by splitting kits evenly can leave a critical village short. The coefficient order forbids that trade. Fairness remains soft, so a shortfall is reported and does not make the model infeasible. On the synthetic suite the optimiser's critical unmet is 168 against 228, 1,019, and 941, with the travel and per-scenario losses reported in the same file.

### Roads that are closed or simply missing

NetworkX shortest paths run on the snapshot's open edges. A simulated closure leaves the operational edge open and writes a child run. An operational closure blocks approval of a stale plan. Unreachable verified demand is listed on its own and is excluded from the fairness shortfall, so a cut road is not described as a fairness miss.

### Mathematical correctness

Solver status alone is not the check. `backend/app/optimization/validate.py` recomputes the hard constraints and the fairness shortfall from the stored shipments. The published suite recorded zero violations and 50 optimal statuses. The hand-worked objective 3267 is asserted in a unit test. Enumerations of a one-vehicle instance and a two-warehouse instance match CP-SAT. The 150-case note is cited above with its source limit.

### Integers that do not fit a 32-bit column or a JavaScript number

Lexicographic weights produce objectives past `2^31` and past the 53-bit mantissa. Alembic revision `0004_objective_bigint` stores `objective_value` as a bigint. Downgrade is refused while a stored objective sits outside the 32-bit range. PostgreSQL stored and returned 490168405967 and 2147483648 during the audit remediation. The API also returns `objective_value_exact` as a decimal string. Six demands from 999 to 1004 solved as optimal with no objective mismatch.

### A public dashboard without the operator credential

Anonymous visitors may read an explicit allowlist. Writes require a signed HttpOnly session. The browser never receives `OPERATOR_API_TOKEN`. The access code and the session signing secret are different values, so a leaked password cannot forge a cookie. Production refuses `local-dev-token`, `test-operator-token`, and `changeme`. Public responses drop secret-shaped fields, withhold non-simulator message text, and redact phone-like strings. The live overview fetched on 13 December 2026 contained the demonstration event and no message body.

### Vercel nested routes

A catch-all under `/api/gateway` matched a single path segment in production, so `dashboard/summary` and `allocation-runs/{id}/explanation` never arrived. [frontend/vercel.json](frontend/vercel.json) now rewrites `/bridge/:path*` to `/api/gateway?tg_route=:path*`. `inboundRoute` reads that parameter. Commit `1ae25f7` restored the public reads. The live health and overview requests above used those nested paths.

### Map identifiers and privacy scrubbing

The phone scrub also matched digit groups inside UUIDs, so village and road ids became `[redacted]` and the map lost its geometry. `scrubText` now leaves a value unchanged when the entire string is a UUID. Public reads can draw the graph again. Message text and secrets stay withheld.

### A cinematic page that still has to respond

The landing environment is one WebGL2 context and a GLSL fragment shader. The command map is MapLibre with terrain tiles, and it falls back to an SVG schematic when WebGL is missing. A single local Chrome sample in the review report measured, for the story, first contentful paint 52 ms, largest contentful paint 396 ms, and layout shift 0. The overview sample was 32 ms, 400 ms, and 0.074. Those are one-machine observations. They are not a Lighthouse score and not a field-performance claim.

## Command Centre

Nine sections, each a real URL:

| Section | Path | Role |
| --- | --- | --- |
| Overview | `/command` | Where demand sits, what is blocked, and what needs a decision |
| Inbox | `/inbox` | Messages the gateway accepted, with the extraction result |
| Verification | `/verification` | Human review of reports, duplicate decisions, and silent villages |
| Villages | `/villages` | Verified demand, contact state, and access |
| Resources | `/resources` | Warehouse stock and the fleet that can move it |
| Allocation | `/allocation` | CP-SAT recommendations, constraints, and the operator decision |
| Roads | `/roads` | Closures, hypothetical changes, and replanning |
| Evidence Lab | `/evidence` | Synthetic benchmark files, labelled by suite, plus the carrier record |
| Audit | `/audit` | Recorded decisions, in order |

**Public read-only access** covers the demonstration allowlist: overview, villages, warehouses, the road graph, allocations, explanations, certificates, benchmarks, and related reads. Message text from a real provider is withheld. Simulator text may be shown, with phone-like strings redacted.

**Operator access** is a separate access code exchanged for a signed session. The session can verify a report, confirm or reject a duplicate, edit inventory or fleet, generate a plan, run a counterfactual, simulate a closure, and approve or reject. The operator bearer token stays on the server. The shared token does not identify which person acted. Two operational runs can both be approved. The public overview selects the operational run with the latest `approved_at`.

## Technology and deployment

| Layer | What the repository uses |
| --- | --- |
| Interface | React 19, TypeScript, Vite 8. WebGL2 and GLSL for the landing environment. MapLibre GL for the terrain map. An SVG network is the fallback. |
| Command Centre server | `frontend/server.mjs` locally. On Vercel, static files plus `frontend/api/gateway.js`. |
| API | Python, FastAPI, Pydantic, Uvicorn. Routes stay thin. Services sit in `messaging`, `intelligence`, `optimization`, and `routing`. |
| Data | PostgreSQL in production, SQLAlchemy, Alembic through `0004_objective_bigint`. SQLite is for local development and tests. Production refuses SQLite and refuses an empty database URL. |
| Allocation | OR-Tools 9.15.6755 CP-SAT. NetworkX 3.7 for shortest open paths. |
| Extraction | `google-genai`, model id from `GEMINI_MODEL`. Stored runs used `gemini-3.5-flash-lite`. Featherless remains selectable and unused unless `AI_PROVIDER=featherless`. |
| SMS | SMS Gateway for Android. A labelled simulator. Twilio and Exotel webhooks stay closed without credentials. |
| Hosting | Vercel for the frontend and the gateway. The API origin is `TOOFAN_API_ORIGIN`, deployed on Render. Neon is the production PostgreSQL host. |

```mermaid
flowchart LR
  browser[Browser]
  vercel[Vercel<br/>React app and server-side gateway]
  render[Render<br/>FastAPI]
  neon[(Neon PostgreSQL)]

  browser -->|public reads and signed operator session| vercel
  vercel -->|OPERATOR_API_TOKEN stays here| render
  render --> neon
```

The Vercel response for the live site on 13 December 2026 carried `server: Vercel`. The gateway then reached an API that answered `/health`. Render and Neon hostnames are environment variables. They are not committed. `backend/app/database/session.py` sets a 15-second connect timeout on non-SQLite databases because Neon can take longer than a local socket to accept the first connection. A failed PostgreSQL connection is not replaced with SQLite.

The production database behind the public site holds the synthetic seed. It is not the SQLite file that received the carrier SMS.

## Install and reproduce

Python 3.12 is the version this backend was installed with. Node.js and npm are required for the frontend. No external key is required for the local demonstration. Copy [.env.example](.env.example) to `.env` only when a local secret is needed. `.env` is gitignored. The example file has empty placeholders.

Names the processes actually read, with no values:

`APP_ENV`, `LOG_LEVEL`, `DATABASE_URL`, `OPERATOR_API_TOKEN`, `CORS_ALLOW_ORIGIN`, `API_BASE_URL`, `AI_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_TIMEOUT_SECONDS`, `GEMINI_MAX_RETRIES`, `FEATHERLESS_BASE_URL`, `FEATHERLESS_API_KEY`, `FEATHERLESS_MODEL`, `FEATHERLESS_TIMEOUT_SECONDS`, `FEATHERLESS_MAX_RETRIES`, `CONTACT_FRESHNESS_HOURS`, `SMS_PROVIDER`, `SMS_GATEWAY_SIGNING_KEY`, `SMS_GATEWAY_DEVICE_ID`, `SMS_GATEWAY_MAX_SKEW_SECONDS`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN`, `EXOTEL_ACCOUNT_SID`, `EXOTEL_SENDER`.

The Vercel gateway also reads `TOOFAN_API_ORIGIN`, `OPERATOR_ACCESS_CODE`, and `SESSION_SIGNING_SECRET`. Leave them out of Git.

### Backend

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
export APP_ENV=development
export OPERATOR_API_TOKEN=local-dev-token
export DATABASE_URL=sqlite:///./toofan_dev.db
alembic upgrade head
python -m app.seed
uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Leave `DATABASE_URL` empty for the same SQLite file. The seed prints `seeded` the first time and `already_seeded` after that. It refuses to replace an existing event. Port 8000 is left free because another local application uses it. Swagger is at `http://127.0.0.1:8001/docs`.

```bash
curl http://127.0.0.1:8001/health
curl -H "Authorization: Bearer local-dev-token" http://127.0.0.1:8001/api/v1/dashboard/summary
```

`local-dev-token` is for this local process. Production rejects it.

### Tests

From `backend/` with the virtual environment active:

```bash
pytest -q
```

From `frontend/`:

```bash
npm ci
npm test
npm run lint
npm run build
```

`npm test` runs the Node tests under `frontend/tests/*.test.mjs`, including the evidence recomputation and the gateway rewrite checks. Playwright review scripts in that folder are separate from `npm test`.

### Frontend

`npm start` serves the production build and an isolated API. Build first.

```bash
cd frontend
npm ci
npm run build
npm start
```

The review site binds to `http://127.0.0.1:3173` and starts a copy of the demonstration database. When `OPERATOR_ACCESS_CODE` is unset, the process prints a one-time local access code in that terminal. That code is not the backend token. `npm start -- --operator` attaches to an already running API and will mutate it. Use the isolated default for a demonstration.

### Benchmarks

Published numbers are the committed JSON files linked above. To execute the suite again, from the repository root, with the backend environment able to see the code:

```bash
backend/.venv/bin/python benchmark/run_benchmarks.py
```

This overwrites `benchmark/results/benchmarks.json` only. Compare the new file with the committed one. Do not treat a fresh Gemini run that hits a quota as a copy of the stored 59/60 or 14/14 files. Allocation scenarios in the script are deterministic given the code and the 2 second limit. Solver milliseconds will still move between machines.

The carrier file is a historical record of one delivery. Re-running the benchmark script does not reproduce it.

## Responsible design

- The sender's SMS needs cellular service. It does not need mobile internet on that handset. A phone with no cellular coverage cannot send the message.
- The receiving gateway needs internet. A signed webhook is not, by itself, proof of a carrier delivery.
- AI extraction is a proposal. It counts as demand only after a person verifies it.
- Silence from a village is a contact gap. It does not establish relief demand.
- Allocation approval records that an official accepted a recommendation. It is not proof of physical delivery, and it does not consume live stock by itself.
- The current production website uses the synthetic demonstration seed. Village names, roads, inventories, and seeded reports are fictional.
- The real carrier tests were conducted separately, against a listener database, and are described in the evidence section with the limits of each record.
- This is a research prototype for human decision support. It is not a deployed emergency-response system. It does not dispatch vehicles, release stock, or declare a village's needs on its own.

Hackathon AI-usage disclosure belongs in the submission materials and follows the organiser's rules. Git history uses the repository owner's identity and does not carry AI co-author trailers.

## What would come next

A repeated carrier test after the webhook process is restarted onto the current idempotency, negation, and password filters. Per-person operator accounts, in place of one shared bearer token. Multi-stop routes and more than one commodity. A labelled OpenStreetMap extract, used only when the file is actually present. A Featherless completion, if credits exist. An evaluation on real citizen messages, which this repository does not contain and should not contain.

## Documents

- [docs/architecture.md](docs/architecture.md)
- [docs/optimization-model.md](docs/optimization-model.md)
- [docs/benchmark-methodology.md](docs/benchmark-methodology.md)
- [docs/api-contract.md](docs/api-contract.md) and [docs/openapi.yaml](docs/openapi.yaml)
- [docs/android-sms-gateway.md](docs/android-sms-gateway.md)
- [docs/backend-readiness-report.md](docs/backend-readiness-report.md)
