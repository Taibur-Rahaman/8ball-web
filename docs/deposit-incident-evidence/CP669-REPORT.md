# CP669 Report: Measurement Closure

**Classification: MEASUREMENT COMPLETE**

Disposable scratch cluster only (127.0.0.1:5433, role `pool_test_runner`, cluster `8ball_disposable_test`, PostgreSQL 18.4). Synthetic data. **Nothing was implemented, activated, wired or changed in the repository.** The per-cell 2x threshold is unchanged, no exception is applied, and no interpretation of the rule is chosen.

## 1. Executive summary

- **AMOUNT_MISMATCH, 36 cells (S1/S2/S3 x 4 incident states x n=100/1,000/10,000), unchanged 2.0x per-cell rule.** Equivalence held for every formulation (same sequence, no duplicates, overflow flag matches). None passed all 36 cells:
  - CP664 hybrid: 21/36 over 2x, worst 20.00x
  - F1 NOT MATERIALIZED CTE: 21/36 over 2x, worst 19.74x
  - F2 OFFSET 0 fence: 14/36 over 2x, worst 5.03x
  - F3 LATERAL probe: 21/36 over 2x, worst 19.84x
  - materialized hybrid: 14/36 over 2x, worst 5.25x
  - materialized two-stage: 18/36 over 2x, worst 5.51x
  - rotation (observed-only, no discovery): 0/36 over 2x, worst 1.04x
- The three formulations requested are **not equivalent in cost.** F1 (NOT MATERIALIZED CTE) and F3 (LATERAL) behave like the CP664 hybrid (worst about 20x). F2 (OFFSET 0 fence) is materially better (worst 5.03x, 14/36 over) but still fails. The F2 plans are non-parallel with sequential scans of the three tables (cause of its cost is inferred, not proven).
- **Rotation (observed-only) passes all 36 AMM cells** (worst 1.04x), but rotation only revisits already-observed findings; it does not discover new ones.
- **Rotation-index crossover (LEDGER_WITHOUT_EVENT, scratch-only index):** the planner did not use the index at 20,000-50,000 clean deposits. For n=100 it used it from 60,000 (all observed) and 80,000 (80% observed). For n=1,000 it never used it through 120,000. Plan choice was stable across three ANALYZE rounds in every cell. It was **not monotonic across states** (see section 6).
- **Old-backlog latency (60 sweeps, backlog 1,500, window n=100):** with no poison all splits drain in 15-17 sweeps. With poison at or above the window (P=200), 100%-oldest never observes any valid backlog finding and discovers 0 of 600 arrivals; 75/25 leaves 450 of 1,300 valid never observed within 60 sweeps; 50/50 and 25/75 observe all.
- **Four interpretations** (section 7): no design is PASS under all four. Discovery-capable designs FAIL under per-query and worst-discovery-sweep for both detectors. Amortized and per-sweep-median results depend on the period k and on unmeasured detectors/writes; whole-sweep outcomes are NOT ESTABLISHED.
- **No design is shown to meet all constraints.** Owner decisions are still required (section 12).

## 2. Identity and cleanup

| Check | Result |
|---|---|
| Identity before (run script) | PASSED: user pool_test_runner, 127.0.0.1:5433, cluster 8ball_disposable_test, 18.4 |
| Identity inside measurement | {"current_user":"pool_test_runner","port":5433,"cluster_name":"8ball_disposable_test","version":"18.4"} |
| Identity after (run script) | PASSED, same fields |
| Scratch databases created by this run | 14 |
| Dropped by this run | 1 at the final cleanup step plus per-stage drops logged as CLEANUP lines; `thisRunLeftBehind` = [], failed = [] |
| Databases remaining on cluster | 8ball_integration_20348_1794640700398, 8ball_integration_20348_1794640700417, postgres, template0, template1 |
| Old CP663 databases | Present, **not touched, not dropped** (exact-name cleanup still needs separate authorization) |
| Password / variables | Entered through hidden prompt; all seven process-scoped variables reported cleared |

## 3. Environment and workload

- Settings: shared_buffers=128MB, work_mem=4MB, effective_cache_size=4GB, random_page_cost=4, max_parallel_workers_per_gather=2, jit=on.
- AMM sizes: S1 40,000 / S2 120,000 / S3 400,000 clean deposits; anomalies per type = clean/10 (4,000 / 12,000 / 40,000). States: none, 80% observed, all observed, 1,000 resolved. Limits n = 100, 1,000, 10,000. 5 alternating EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) runs per formulation per cell; median compared with the current query.
- Methodology matches CP667 (same size definitions, states, alternation, median rule).
- Run window: 2026-11-14T11:46:16.732Z to 2026-11-14T12:13:06.598Z. Mode: full.

## 4. AMOUNT_MISMATCH: 36-cell results (measured)

### 4.1 Per-formulation summary

| Formulation | Cells over 2x | Worst ratio | Disk sorts (cells) | Parallel plan (cells) | PASS all 36 |
|---|---|---|---|---|---|
| CP664 hybrid | 21/36 | 20.00x | 28 | 32 | no |
| F1 NOT MATERIALIZED CTE | 21/36 | 19.74x | 28 | 32 | no |
| F2 OFFSET 0 fence | 14/36 | 5.03x | 0 | 0 | no |
| F3 LATERAL probe | 21/36 | 19.84x | 28 | 32 | no |
| materialized hybrid | 14/36 | 5.25x | 0 | 0 | no |
| materialized two-stage | 18/36 | 5.51x | 0 | 0 | no |
| rotation (observed-only, no discovery) | 0/36 | 1.04x | 0 | 24 | yes |

Current query: disk sorts in 28 cells, parallel in 32 cells.

### 4.2 Every cell (ratio to current median; current median in ms)

| Size | State | n | current ms | CP664 hybrid | F1 | F2 | F3 | mat. hybrid | mat. two-stage | rotation |
|---|---|---|---|---|---|---|---|---|---|---|
| S1 | none | 100 | 156.7 | 0.47 | 0.49 | 0.26 | 0.47 | 0.28 | 0.27 | 0.00 |
| S1 | none | 1000 | 120.3 | 1.19 | 1.21 | 0.35 | 1.14 | 0.35 | 0.34 | 0.00 |
| S1 | none | 10000 | 39.1 | 1.08 | 1.07 | 1.06 | 1.07 | 1.09 | 1.05 | 0.00 |
| S1 | partial80 | 100 | 51.4 | 2.07 | 2.52 | 0.95 | 2.21 | 0.91 | 0.89 | 0.72 |
| S1 | partial80 | 1000 | 116.4 | 2.93 | 3.09 | 0.41 | 3.61 | 0.42 | 0.74 | 0.34 |
| S1 | partial80 | 10000 | 38.7 | 1.23 | 1.26 | 1.28 | 1.27 | 1.26 | 2.12 | 0.88 |
| S1 | all100 | 100 | 49.6 | 6.90 | 8.12 | 0.98 | 6.87 | 0.96 | 1.62 | 0.73 |
| S1 | all100 | 1000 | 112.2 | 3.11 | 3.20 | 0.44 | 3.06 | 0.43 | 0.74 | 0.34 |
| S1 | all100 | 10000 | 38.4 | 1.19 | 1.18 | 1.22 | 1.23 | 1.23 | 2.18 | 1.02 |
| S1 | resolved | 100 | 50.5 | 2.03 | 2.08 | 0.91 | 2.04 | 0.96 | 0.92 | 0.72 |
| S1 | resolved | 1000 | 118.4 | 3.01 | 3.50 | 0.39 | 3.10 | 0.44 | 0.71 | 0.33 |
| S1 | resolved | 10000 | 37.5 | 1.25 | 1.29 | 1.30 | 1.26 | 1.33 | 2.03 | 0.85 |
| S2 | none | 100 | 161.9 | 0.92 | 0.99 | 1.42 | 0.84 | 1.40 | 1.43 | 0.00 |
| S2 | none | 1000 | 239.6 | 0.92 | 1.00 | 0.92 | 0.91 | 1.03 | 0.93 | 0.00 |
| S2 | none | 10000 | 88.7 | 1.08 | 1.07 | 2.62 | 1.07 | 2.68 | 2.76 | 0.00 |
| S2 | partial80 | 100 | 94.4 | 2.17 | 2.24 | 2.64 | 2.12 | 2.56 | 2.66 | 0.38 |
| S2 | partial80 | 1000 | 170.4 | 3.21 | 3.17 | 1.41 | 3.24 | 1.46 | 1.55 | 0.83 |
| S2 | partial80 | 10000 | 149.7 | 0.71 | 0.75 | 1.68 | 0.74 | 1.97 | 2.20 | 0.55 |
| S2 | all100 | 100 | 96.4 | 11.18 | 10.84 | 2.75 | 11.17 | 3.05 | 2.90 | 0.37 |
| S2 | all100 | 1000 | 166.9 | 6.40 | 6.30 | 1.67 | 6.46 | 1.65 | 1.71 | 0.25 |
| S2 | all100 | 10000 | 138.7 | 1.02 | 0.78 | 2.06 | 0.82 | 2.07 | 2.83 | 1.04 |
| S2 | resolved | 100 | 95.4 | 2.81 | 2.82 | 3.24 | 2.73 | 3.01 | 2.64 | 0.38 |
| S2 | resolved | 1000 | 238.8 | 4.71 | 4.76 | 1.17 | 4.72 | 1.18 | 1.29 | 0.19 |
| S2 | resolved | 10000 | 107.1 | 1.04 | 1.32 | 2.68 | 1.43 | 2.69 | 3.27 | 0.86 |
| S3 | none | 100 | 229.0 | 1.60 | 1.48 | 3.65 | 1.54 | 3.72 | 3.59 | 0.00 |
| S3 | none | 1000 | 373.0 | 1.20 | 1.19 | 2.13 | 1.27 | 2.24 | 2.20 | 0.00 |
| S3 | none | 10000 | 1209.9 | 1.07 | 1.07 | 0.68 | 1.08 | 0.70 | 0.69 | 0.00 |
| S3 | partial80 | 100 | 202.2 | 2.31 | 2.13 | 5.03 | 2.27 | 5.03 | 4.93 | 0.72 |
| S3 | partial80 | 1000 | 300.7 | 2.89 | 2.84 | 3.37 | 2.80 | 3.41 | 3.34 | 0.27 |
| S3 | partial80 | 10000 | 1182.2 | 3.31 | 3.31 | 0.81 | 3.14 | 0.83 | 0.96 | 0.18 |
| S3 | all100 | 100 | 198.7 | 20.00 | 19.74 | 5.02 | 19.84 | 5.25 | 5.51 | 0.36 |
| S3 | all100 | 1000 | 296.4 | 13.34 | 13.31 | 3.44 | 13.30 | 3.45 | 3.81 | 0.39 |
| S3 | all100 | 10000 | 1164.2 | 3.42 | 3.42 | 0.87 | 3.46 | 0.92 | 1.13 | 0.23 |
| S3 | resolved | 100 | 234.0 | 3.94 | 4.07 | 4.62 | 3.75 | 4.64 | 4.36 | 0.28 |
| S3 | resolved | 1000 | 277.8 | 14.40 | 14.13 | 3.69 | 14.23 | 3.71 | 3.89 | 0.31 |
| S3 | resolved | 10000 | 1117.7 | 3.57 | 3.58 | 0.90 | 3.58 | 0.89 | 1.09 | 0.20 |

Worst-run (max of 5) timings, plans, buffers and sort details per cell are in `cp669-results.json` (`ammSizes[].states[].cells[].variants`) and `cp669-plans.json`. Median-based ratios are the gate; maxima are not used for pass/fail.

### 4.3 Cells over 2x for F2 (the best single-query formulation)

| Size | State | n | F2 ratio | F2 ms | current ms |
|---|---|---|---|---|---|
| S2 | none | 10000 | 2.62x | 232.3 | 88.7 |
| S2 | partial80 | 100 | 2.64x | 249.2 | 94.4 |
| S2 | all100 | 100 | 2.75x | 265.0 | 96.4 |
| S2 | all100 | 10000 | 2.06x | 285.7 | 138.7 |
| S2 | resolved | 100 | 3.24x | 308.8 | 95.4 |
| S2 | resolved | 10000 | 2.68x | 287.4 | 107.1 |
| S3 | none | 100 | 3.65x | 834.8 | 229.0 |
| S3 | none | 1000 | 2.13x | 795.4 | 373.0 |
| S3 | partial80 | 100 | 5.03x | 1018.1 | 202.2 |
| S3 | partial80 | 1000 | 3.37x | 1014.1 | 300.7 |
| S3 | all100 | 100 | 5.02x | 997.0 | 198.7 |
| S3 | all100 | 1000 | 3.44x | 1018.7 | 296.4 |
| S3 | resolved | 100 | 4.62x | 1081.1 | 234.0 |
| S3 | resolved | 1000 | 3.69x | 1024.0 | 277.8 |

Observation (measured): F2 is over 2x only in S2 and S3 cells (none in S1). F2 costs roughly 230-310 ms at S2 and 795-1,080 ms at S3 regardless of n, so it exceeds 2x wherever the current query is comparatively cheap (S3 at n=100 and n=1,000; S2 at n=100 and, in four of the S2 n=10,000 cells, 88-139 ms current) and passes at S3 n=10,000, where the current query is slow (1.1-1.2 s). Cause is inferred from the plans (non-parallel, sequential scans on the three tables), not proven. Plan details for the materialized two-stage row are stage 1 only; the rotation row is stage 2 only.

## 5. Old-backlog revisit latency (measured, in sweeps)

Setup: backlog 1,500 old findings, 10 new arrivals per sweep, window n=100, 60 sweeps, real incident store, simulated poison via a scratch-only trigger. **Latency is in sweeps. No real cadence is assumed or inferred.** `first-obs` = sweeps until a backlog finding was first observed; `revisit` = interval between consecutive observations of the same finding. 'null' = not established within the 60-sweep horizon. `max` equal to 60 is right-censored.

| Split (oldest/newest) | Scenario | Concurrent sweeps | first-obs p50/p95/max | revisit p50/p95/max | Valid backlog never observed | Arrivals observed | Skipped (poison) | Dup live keys |
|---|---|---|---|---|---|---|---|---|
| 100/0 | no poison | 1 | 8/15/15 | 19/21/21 | 0 of 1500 | 590/600 | 0 | 0 |
| 100/0 | P=50 | 1 | 15/28/29 | 38/41/41 | 0 of 1450 | 590/600 | 3000 | 0 |
| 100/0 | P=200 | 1 | not established/not established/not established | not established/not established/not established | 1300 of 1300 | 0/600 | 6000 | 0 |
| 100/0 | no poison | 2 | 8/15/15 | 19/21/21 | 0 of 1500 | 590/600 | 0 | 0 |
| 100/0 | P=200 | 2 | not established/not established/not established | not established/not established/not established | 1300 of 1300 | 0/600 | 12000 | 0 |
| 75/25 | no poison | 1 | 9/16/17 | 19/21/21 | 0 of 1500 | 590/600 | 0 | 0 |
| 75/25 | P=50 | 1 | 18/35/36 | 38/41/41 | 0 of 1450 | 590/600 | 3000 | 0 |
| 75/25 | P=200 | 1 | 30/57/60 | not established/not established/not established | 450 of 1300 | 590/600 | 4560 | 0 |
| 75/25 | no poison | 2 | 9/16/17 | 19/21/21 | 0 of 1500 | 590/600 | 0 | 0 |
| 75/25 | P=200 | 2 | 30/57/60 | not established/not established/not established | 450 of 1300 | 590/600 | 9120 | 0 |
| 50/50 | no poison | 1 | 9/16/17 | 19/21/21 | 0 of 1500 | 590/600 | 0 | 0 |
| 50/50 | P=50 | 1 | 18/35/36 | 38/41/41 | 0 of 1450 | 590/600 | 3000 | 0 |
| 50/50 | P=200 | 1 | 17/32/34 | not established/not established/not established | 0 of 1300 | 590/600 | 4110 | 0 |
| 50/50 | no poison | 2 | 9/16/17 | 19/21/21 | 0 of 1500 | 590/600 | 0 | 0 |
| 50/50 | P=200 | 2 | 17/32/34 | not established/not established/not established | 0 of 1300 | 590/600 | 8220 | 0 |
| 25/75 | no poison | 1 | 9/16/17 | 19/21/21 | 0 of 1500 | 590/600 | 0 | 0 |
| 25/75 | P=50 | 1 | 12/22/23 | 31/39/40 | 0 of 1450 | 590/600 | 2472 | 0 |
| 25/75 | P=200 | 1 | 10/20/21 | not established/not established/not established | 0 of 1300 | 590/600 | 4110 | 0 |
| 25/75 | no poison | 2 | 8/16/16 | 19/21/21 | 0 of 1500 | 590/600 | 0 | 0 |
| 25/75 | P=200 | 2 | 10/20/21 | not established/not established/not established | 0 of 1300 | 590/600 | 8220 | 0 |

Overflow: every sweep in every scenario overflowed the window (60/60, 120/120 sweeps with overflow), as expected because backlog (1,500) exceeds n (100). Overflow is reported as DETECTION_CAP, distinct from processing truncation.

Findings (measured):
- No poison: all splits observe the whole backlog; 100/0 is quickest (p50 8, max 15), the splits that reserve newest slots are slightly slower (p50 9, max 17). The cost of a newest-reserved split is small when nothing is poisoned.
- Poison P=50 (below window): all progress; 25/75 is fastest (max 23 vs 29 for 100/0, 36 for 75/25 and 50/50).
- Poison P=200 (above window): 100/0 starves (never observes any of the 1,300 valid backlog findings, discovers 0 of 600 arrivals). 75/25 observes 850 of 1,300 within 60 sweeps; 50/50 and 25/75 observe all (max 34 and 21).
- Concurrent sweeps (two): latency equals the single-sweep case, skips double, no duplicate live keys in any scenario.
- Revisit intervals under P=200 are null for every split: no finding was observed twice within 60 sweeps. This is a horizon limitation: **not established**, not a pass or fail.
- Poison skips per sweep scale with the poison count and the window share exposed to it; a poison finding is skipped every sweep it falls in the window (the store does not remember it).

## 6. Rotation-index crossover (LEDGER_WITHOUT_EVENT, scratch-only index, measured)

Index: `cp669_obs ON deposit_incidents (incident_type, last_observed_at) WHERE status <> 'RESOLVED'`, created in scratch databases only. Each size: three ANALYZE rounds with a plan probe, then 7 timed runs. 'used' = index scan appears in the timed plan; the three ANALYZE-round probes all agreed in every cell (no instability across ANALYZE).

| Clean deposits | State | n | current ms | rotation no index ms (ratio) | rotation with index ms (ratio) | Index used (ANALYZE 1/2/3 ; timed) |
|---|---|---|---|---|---|---|
| 20000 | partial80 | 100 | 6.9 | 12.8 (1.85x) | 13.0 (1.87x) | false/false/false ; false |
| 20000 | partial80 | 1000 | 15.4 | 13.3 (0.87x) | 13.2 (0.86x) | false/false/false ; false |
| 20000 | all100 | 100 | 7.4 | 15.5 (2.10x) | 16.0 (2.15x) | false/false/false ; false |
| 20000 | all100 | 1000 | 15.7 | 16.0 (1.02x) | 15.7 (1.00x) | false/false/false ; false |
| 30000 | partial80 | 100 | 7.1 | 19.7 (2.77x) | 20.0 (2.81x) | false/false/false ; false |
| 30000 | partial80 | 1000 | 23.4 | 20.7 (0.89x) | 20.5 (0.88x) | false/false/false ; false |
| 30000 | all100 | 100 | 7.3 | 23.4 (3.21x) | 23.4 (3.21x) | false/false/false ; false |
| 30000 | all100 | 1000 | 23.3 | 23.9 (1.03x) | 24.1 (1.04x) | false/false/false ; false |
| 40000 | partial80 | 100 | 8.0 | 28.5 (3.57x) | 28.3 (3.55x) | false/false/false ; false |
| 40000 | partial80 | 1000 | 32.0 | 29.4 (0.92x) | 29.4 (0.92x) | false/false/false ; false |
| 40000 | all100 | 100 | 7.9 | 33.1 (4.17x) | 34.1 (4.30x) | false/false/false ; false |
| 40000 | all100 | 1000 | 31.7 | 34.3 (1.08x) | 33.9 (1.07x) | false/false/false ; false |
| 50000 | partial80 | 100 | 8.4 | 42.5 (5.08x) | 46.0 (5.51x) | false/false/false ; false |
| 50000 | partial80 | 1000 | 46.4 | 44.7 (0.96x) | 44.4 (0.96x) | false/false/false ; false |
| 50000 | all100 | 100 | 8.2 | 46.7 (5.69x) | 45.6 (5.56x) | false/false/false ; false |
| 50000 | all100 | 1000 | 51.1 | 48.9 (0.96x) | 45.2 (0.88x) | false/false/false ; false |
| 60000 | partial80 | 100 | 8.5 | 48.9 (5.74x) | 47.0 (5.52x) | false/false/false ; false |
| 60000 | partial80 | 1000 | 55.2 | 52.6 (0.95x) | 48.1 (0.87x) | false/false/false ; false |
| 60000 | all100 | 100 | 8.5 | 38.8 (4.58x) | 1.0 (0.11x) | true/true/true ; true |
| 60000 | all100 | 1000 | 53.4 | 52.0 (0.97x) | 52.6 (0.98x) | false/false/false ; false |
| 70000 | partial80 | 100 | 8.7 | 53.6 (6.19x) | 142.4 (16.45x) | false/false/false ; false |
| 70000 | partial80 | 1000 | 59.5 | 51.8 (0.87x) | 51.0 (0.86x) | false/false/false ; false |
| 70000 | all100 | 100 | 8.5 | 42.6 (4.99x) | 1.0 (0.12x) | true/true/true ; true |
| 70000 | all100 | 1000 | 61.0 | 63.0 (1.03x) | 57.8 (0.95x) | false/false/false ; false |
| 80000 | partial80 | 100 | 8.7 | 36.8 (4.22x) | 1.1 (0.12x) | true/true/true ; true |
| 80000 | partial80 | 1000 | 67.3 | 64.0 (0.95x) | 57.4 (0.85x) | false/false/false ; false |
| 80000 | all100 | 100 | 8.6 | 36.0 (4.20x) | 1.0 (0.12x) | true/true/true ; true |
| 80000 | all100 | 1000 | 69.8 | 67.3 (0.96x) | 77.5 (1.11x) | false/false/false ; false |
| 90000 | partial80 | 100 | 8.9 | 38.0 (4.26x) | 1.1 (0.12x) | true/true/true ; true |
| 90000 | partial80 | 1000 | 78.7 | 66.5 (0.84x) | 69.2 (0.88x) | false/false/false ; false |
| 90000 | all100 | 100 | 9.0 | 38.5 (4.29x) | 1.1 (0.12x) | true/true/true ; true |
| 90000 | all100 | 1000 | 77.4 | 66.4 (0.86x) | 70.8 (0.91x) | false/false/false ; false |
| 100000 | partial80 | 100 | 8.9 | 37.9 (4.25x) | 1.1 (0.12x) | true/true/true ; true |
| 100000 | partial80 | 1000 | 132.9 | 74.8 (0.56x) | 73.2 (0.55x) | false/false/false ; false |
| 100000 | all100 | 100 | 9.0 | 36.4 (4.05x) | 1.1 (0.12x) | true/true/true ; true |
| 100000 | all100 | 1000 | 130.6 | 74.8 (0.57x) | 91.5 (0.70x) | false/false/false ; false |
| 120000 | partial80 | 100 | 9.1 | 36.6 (4.04x) | 1.1 (0.12x) | true/true/true ; true |
| 120000 | partial80 | 1000 | 125.0 | 72.1 (0.58x) | 74.8 (0.60x) | false/false/false ; false |
| 120000 | all100 | 100 | 9.0 | 36.0 (4.02x) | 1.1 (0.13x) | true/true/true ; true |
| 120000 | all100 | 1000 | 127.3 | 91.4 (0.72x) | 139.5 (1.10x) | false/false/false ; false |

Findings (measured):
- n=100: the index was ignored at 20,000-50,000 clean deposits in both states. At 60,000 and 70,000 it was used in the all-observed state only. From 80,000 upward it was used in both states. When used, rotation takes about 1 ms (0.12x of current). When ignored, rotation takes 4-6x of current at n=100.
- n=1,000: the index was **never used** through 120,000 clean deposits, in either state. With rotation at about 0.6-1.1x of current there, the index is irrelevant to the 2x gate at this limit.
- Plan instability across ANALYZE rounds / timed plan: none observed in any cell.
- Not monotonic across states: at 70,000 the all-observed state used the index while 80%-observed did not, and at 70,000 / 80%-observed / n=100 the scratch-index variant timed at 142.4 ms (16.45x) while the index was not used (rotationIndexMax vs median in JSON). That single-cell outlier is **unexplained**; the no-index run for the same cell was 53.6 ms. Treat as noise or a transient, not a plan effect (the plans are identical, `planNoIndex` equals `planIndex`).
- The planner crossover is therefore **between 50,000 and 60,000 deposits for n=100** (all-observed) and between 70,000 and 80,000 (80%-observed). It is a function of table size AND observed share AND limit, not of size alone. This is derived from the grid of 10 sizes; finer positions are not measured.
- Index write cost (maintenance on every observation) was **not measured in CP669**; CP667's figure stands for reference (see `cp667-results.json` observationIndexWriteCost).

## 7. The four interpretations of the 2x rule

No interpretation is chosen. Each is computed from measured per-query ratios. Labels: **M** measured, **D** derived arithmetic from measured ratios, **I** inference, **X** missing data. Designs considered are the ones carried from CP667/CP668: single-query hybrids (CP664 hybrid, materialized hybrid, F1/F2/F3 for AMM), two-stage discovery (plain or materialized), rotation (observed-only), and periodic discovery (discovery every k-th sweep, rotation otherwise).

Common missing data (X): the other five detectors were not measured with any new design; incident-store write cost and index maintenance were not measured in CP669; production data volumes and cadence are unknown (CP658 topology UNKNOWN). So **whole-sweep** conclusions are NOT ESTABLISHED under every interpretation.

### 7.1 Per-query (every query, every cell, vs current)
Method: ratio of design median to current median in each (size, state, n) cell; design passes only if all 36 cells are at or below 2.0x. Inputs: M (CP669 for AMM; CP667 for LWE).

| Query | Cells | Over 2x | Worst | Verdict (this detector) |
|---|---|---|---|---|
| AMM F2 (OFFSET 0) | 36 | 14 | 5.03x | FAIL |
| AMM materialized hybrid | 36 | 14 | 5.25x | FAIL |
| AMM F1 | 36 | 21 | 19.74x | FAIL |
| AMM F3 | 36 | 21 | 19.84x | FAIL |
| AMM CP664 hybrid | 36 | 21 | 20.00x | FAIL |
| AMM materialized two-stage | 36 | 18 | 5.51x | FAIL |
| AMM rotation (observed-only; no discovery) | 36 | 0 | 1.04x | PASS |
| LWE CP664 hybrid (CP667) | 36 | 16 | 47.71x | FAIL |
| LWE materialized hybrid (CP667) | 36 | 16 | 63.22x | FAIL |
| LWE plain two-stage discovery (CP667) | 36 | 22 | 185.53x | FAIL |
| LWE materialized two-stage discovery (CP667) | 36 | 26 | 68.42x | FAIL |
| LWE rotation without index (CP667) | 36 | 9 | 7.68x | FAIL |
| LWE rotation with scratch index (CP667) | 36 | 3 | 4.14x | FAIL |

Result: every discovery-capable design is **FAIL** on at least one detector. Rotation alone is **PASS** for AMM and **FAIL** for LWE (with or without the scratch index) and cannot discover new findings. Designs that cover both detectors with one construct are NOT ESTABLISHED beyond these two detectors (X).

### 7.2 Per-sweep median (the median sweep over a run of sweeps)
Method (D): for periodic discovery with period k >= 2, the median sweep is a rotation-only sweep, so the median-sweep ratio is the rotation per-query ratio in each cell. For k = 1 every sweep is a discovery sweep and the result equals 7.1. Whole-sweep sums across the seven detectors cannot be formed (X).

| Detector | Cells | Over 2x | Worst | Verdict for median sweep (k>=2) |
|---|---|---|---|---|
| AMM rotation | 36 | 0 | 1.04x | PASS |
| LWE rotation (no index) | 36 | 9 | 7.68x | FAIL |
| LWE rotation (scratch index) | 36 | 3 | 4.14x | FAIL |

Result: AMM PASS; LWE FAIL (no index and with index). Whole sweep: NOT ESTABLISHED. This interpretation requires a discovery cadence the owner has not set. No default was inferred.

### 7.3 Amortized mean (mean cost per sweep over a period of k sweeps)
Method (D): per cell ratio = (discovery ratio + (k-1) x rotation ratio) / k, using the same cell's measured ratios. Discovery = two-stage plain or materialized. AMM plain discovery uses the CP667 run (different run from CP669; noise applies).

| Design | k | Cells | Over 2x | Worst | Verdict |
|---|---|---|---|---|---|
| AMM mat. two-stage + rotation | 2 | 36 | 6 | 2.94x | FAIL |
| AMM plain two-stage (CP667) + rotation | 2 | 36 | 9 | 16.88x | FAIL |
| LWE plain two-stage + rotation | 2 | 36 | 13 | 96.61x | FAIL |
| LWE mat. two-stage + rotation | 2 | 36 | 15 | 38.05x | FAIL |
| LWE plain two-stage + indexed rotation | 2 | 36 | 12 | 92.82x | FAIL |
| AMM mat. two-stage + rotation | 5 | 36 | 0 | 1.56x | PASS |
| AMM plain two-stage (CP667) + rotation | 5 | 36 | 4 | 6.95x | FAIL |
| LWE plain two-stage + rotation | 5 | 36 | 11 | 43.25x | FAIL |
| LWE mat. two-stage + rotation | 5 | 36 | 12 | 19.83x | FAIL |
| LWE plain two-stage + indexed rotation | 5 | 36 | 10 | 37.18x | FAIL |
| AMM mat. two-stage + rotation | 10 | 36 | 0 | 1.22x | PASS |
| AMM plain two-stage (CP667) + rotation | 10 | 36 | 3 | 3.64x | FAIL |
| LWE plain two-stage + rotation | 10 | 36 | 11 | 25.47x | FAIL |
| LWE mat. two-stage + rotation | 10 | 36 | 10 | 13.76x | FAIL |
| LWE plain two-stage + indexed rotation | 10 | 36 | 8 | 18.64x | FAIL |

Result: see the table; any row with cells over 2x is FAIL for that design/k. A larger k lowers the amortized ratio but raises discovery latency (CP667 simulation: k=1, 2, 5, 10 gave a median of 1, 2, 25.5, 75.5 sweeps for first observation of an arrival at n=50, backlog 400; that simulation is a different workload). Whole-sweep and cost per real time are NOT ESTABLISHED (X: no cadence, other detectors, write cost). Averages can hide the worst sweep, which is why 7.4 is shown separately.

### 7.4 Worst discovery sweep
Method (D): the sweep that runs discovery is the slowest sweep; its ratio is the discovery query ratio in each cell (rotation adds a few ms at most and is excluded; including it would only increase the ratio).

| Discovery query | Cells | Over 2x | Worst | Verdict |
|---|---|---|---|---|
| AMM mat. two-stage (CP669) | 36 | 18 | 5.51x | FAIL |
| AMM plain two-stage (CP667) | 36 | 24 | 33.44x | FAIL |
| AMM F2 single query (CP669) | 36 | 14 | 5.03x | FAIL |
| LWE plain two-stage (CP667) | 36 | 22 | 185.53x | FAIL |
| LWE mat. two-stage (CP667) | 36 | 26 | 68.42x | FAIL |

Result: FAIL for every discovery formulation measured for both detectors. Identical in effect to 7.1 for discovery-capable designs.

### 7.5 Summary matrix (no interpretation chosen)

| Design | Per-query | Per-sweep median | Amortized mean | Worst discovery sweep |
|---|---|---|---|---|
| Current ordering (no fairness) | PASS (baseline) | PASS | PASS | PASS - but starves backlog beyond n (CP664) |
| Single-query hybrid (CP664, F1, F3, materialized hybrid) | FAIL (AMM and LWE) | FAIL | FAIL | FAIL |
| F2 OFFSET 0 single query (AMM only measured) | FAIL (14/36) | FAIL | FAIL | FAIL |
| Two-stage discovery + rotation, periodic (k=2,5,10) | FAIL | AMM PASS, LWE FAIL (whole sweep NOT ESTABLISHED) | AMM materialized two-stage: FAIL at k=2, PASS at k=5 and 10; AMM plain two-stage FAIL at all k; LWE FAIL at all k (7.3) | FAIL |
| Rotation only (observed-only, no discovery) | AMM PASS, LWE FAIL | AMM PASS, LWE FAIL | AMM PASS, LWE FAIL | not applicable (no discovery) |
| Dual-direction windows | FAIL (LWE 30/36, worst 756x, CP667) | not measured | not measured | FAIL |

Whole-sweep (all seven detectors plus store writes) is **NOT ESTABLISHED** in every column (X).

## 8. Correctness (measured)

- Equivalence of F1, F2, F3, materialized hybrid, materialized two-stage versus the reference ordering, unbounded and at each limit: all equal, same sequence, no duplicate ids, overflow flag matches the current query, in every state and size. `classification.equivalenceOk` = true.
- The manual finding mapping used by the latency simulations matched the real detector output on the sampled findings: true.
- Duplicate live incident keys in every latency simulation: 0 (including two concurrent sweeps).
- Rotation does not change review status or create new incidents: it only observes existing live incident rows (by design, carried from CP664/CP667).

## 9. Concurrency and poison (measured)

- Two concurrent sweeps: no duplicate live keys, same first-observation latency as one sweep, skip counts doubled. No deadlock or abort recorded.
- Poison simulation used a scratch-only trigger (SQLSTATE 22023) on chosen subject ids; the real store counted them as skipped (INVALID_FINDING). Poison is the latent DOUBLE_CREDIT class (the unique ledger index prevents it in production) plus any invalid finding.
- P at or above window starves 100/0 and degrades 75/25 (never observed 450 of 1,300 in 60 sweeps).

## 10. Measured, derived, inferred

| Kind | Items |
|---|---|
| Measured (M) | AMM 36-cell medians/maxima/plans for all formulations; equivalence; latency simulations; crossover plans and timings |
| Derived (D) | Amortized and median-sweep ratios; crossover bracket from the 10-size grid |
| Inferred (I) | Why F2 is cheaper (plan shape); why splits with newest slots help under poison; the 142 ms outlier being noise |
| Missing (X) | Other five detectors under any design; write/index maintenance cost; production cadence/volume; whole-sweep totals; finer crossover granularity |

## 11. Failed or incomplete items

- No script failure: exit code 0, `error` is null.
- Incomplete by design or horizon: revisit intervals under P=200 (null); whole-sweep interpretations; index write cost at crossover sizes; the 142 ms outlier unexplained.
- The materialized two-stage AMM result here (18/36 over, worst 5.51x) differs slightly from CP667 (16/36, 5.50x): run-to-run variation in borderline cells.
- The 2x gate was **not** relaxed. Cells near 2x are reported as measured.

## 12. Remaining owner decisions

1. **Which interpretation of the 2x rule governs** (per-query, per-sweep median, amortized mean, worst discovery sweep). This report does not choose.
2. Whether a design that fails per-query but passes another interpretation needs a recorded exception (none is authorized now).
3. Discovery cadence k and acceptable first-observation latency in sweeps for new findings.
4. Window split (75/25, 50/50, 25/75), given the measured poison behaviour: 100/0 starves at P >= window; splits with at least half newest progress in all tested cases.
5. Whether an observation index may be added (it helps only above roughly 50,000-70,000 deposits at n=100 and never at n=1,000 in this grid; write cost unmeasured).
6. Remaining CP668 decisions D1-D10 and the CP658 topology remain unresolved.
7. Exact-name authorization to drop the two old CP663 databases, if wanted.

## 13. Does any design meet all constraints?

**No design is shown to meet all constraints.** Under the unchanged per-cell rule, no discovery-capable design passes both detectors in every cell. Rotation-only passes AMM but not LWE and cannot discover. Under the other three interpretations, results depend on an unset cadence and unmeasured detectors, so they are NOT ESTABLISHED for the whole sweep. A statement that a design passes would need either an owner interpretation plus complete measurements, or a different design.

## 14. Nothing was implemented

No source, test, migration, schema, index (other than scratch-only indexes in dropped scratch databases), configuration, scheduler, route or alert was changed. No design was implemented or activated. No production, staging, provider, wallet or real-money operation occurred. CP670 and implementation were not started.

## 15. Final verification

- Git status line count: 420 (baseline 420). Same as baseline: true.
- Measurement files live only in the scratchpad; none in the repository.
- CP663 databases `8ball_integration_20348_1794640700398` and `8ball_integration_20348_1794640700417` remain on the cluster, untouched.
- Test variables: cleared (run script output).
