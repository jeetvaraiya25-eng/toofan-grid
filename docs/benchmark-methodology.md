# Benchmark methodology

**Status: not defined. No benchmark has been run.**

`benchmark/datasets/`, `benchmark/scenarios/`, `benchmark/scripts/`, and `benchmark/results/` contain only placeholder files. There are no datasets, no scenarios, no scripts, and no results. Any number quoted as a Toofan Grid benchmark result before a real run exists would be invalid.

This file records the rules the later methodology must follow. It is not that methodology. Instance sizes, metrics, baselines, hardware notes, and pass thresholds will be written when benchmarking is implemented.

## Rules

1. **Never fabricate a result.** Tables, charts, and README claims may include only numbers produced by executing project code and recorded with enough detail to rerun them.
2. **Never present a simulation as a live integration.** Simulator SMS, synthetic populations, and offline map extracts stay labelled. A demo run is not a carrier delivery and not an official deployment.
3. **Do not hardcode outputs.** Tests and scripts must not ship expected allocations, feasibility flags, or scores that were typed in to look successful. Expected values in tests must be derived from a stated fixture and checked by running the code.
4. **Seed every stochastic scenario.** Disaster scenarios that use randomness record the seed, the generator, and the code version. A rerun with the same seed and version produces the same inputs.
5. **Separate input from output.** Datasets and scenarios are inputs. `benchmark/results/` receives outputs of real runs only. Hand-written JSON that mimics a solver result does not belong there.
6. **Report solver status.** Any published allocation result includes feasibility, hard-constraint violations if the run was infeasible, and fairness shortfalls. A single headline score is not sufficient.
7. **Do not treat missing reports as demand.** A scenario may include silent villages. The benchmark must show them as verification gaps. Scoring a method for "serving" a silent village as if its need were known is not a valid Toofan Grid result.
8. **Keep citizen data out.** Benchmarks use synthetic or properly licensed public data. Real SMS content and personal identifiers are not committed as fixtures.
9. **External services are optional.** A benchmark of the solver or the parser must be runnable without Featherless, Twilio, Exotel, or a hosted database. If a benchmark specifically measures a live service, the report says so and does not fill gaps with invented latency or accuracy.
10. **Failed runs stay failed.** Timeouts, infeasible models, and exceptions are recorded as outcomes. They are not deleted to improve a table.

## Planned tools

pytest, pandas, and NumPy are the planned tools for fixtures, aggregation, and numeric checks. They are not installed yet. Google OR-Tools will be the component under test for allocation quality and feasibility. NetworkX, and OSMnx where a scenario actually uses a road extract, will be the components under test for accessibility.

## What a future result record needs

When results are added, each record should be able to state:

- git revision of the code that produced it
- scenario name and seed
- command that was run
- solver feasibility status
- fairness shortfall
- metric values computed by the script, not transcribed from memory
- whether the run used the SMS simulator, a live provider, or no messaging at all

## Current contents

No result record exists. Do not add one until a real run produces it.
