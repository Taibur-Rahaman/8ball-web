# CP667 - Specialized query design and fairness validation - REPORT

Generated from `cp667-results.json` (run mode **full**, started 2026-11-14T10:24:25.655Z, finished 2026-11-14T10:52:36.222Z, error: none).

## FINAL CLASSIFICATION: **DESIGN NEEDS REVISION**

No design meets the unchanged 2x median rule in every required cell, for either detector. Correctness and equivalence are not the problem (they held in every cell); performance and the fairness semantics are.

### Executive summary (MEASURED unless marked)

- **AMOUNT_MISMATCH:** the materialized single-query hybrid proposed in CP666 fails **14 of 36 cells (worst 4.96x)**; the materialized two-stage fails 16/36 (worst 5.50x); the CP666 plain two-stage fails 24/36 (worst 33.44x). The materialization improved the worst case from 33.4x to 5.0x, but it forfeits the parallel top-N plan the current query uses (current: parallel, external-merge sort; materialized: non-parallel, ~8,000-10,000 temp blocks), so it costs a roughly constant ~0.8-1.2 s at the largest size and passes only where the current query is itself slow (n=10,000).
- **AMOUNT_MISMATCH rotation** (re-observing already-observed findings in least-recently-observed order) is cheap and **passes every cell (0/36 fail, worst 1.07x)**, with or without the scratch index. What fails is *discovering unseen findings*, which needs a scan of the anomaly set.
- **LEDGER_WITHOUT_EVENT:** every query that discovers unseen findings fails at small limits at larger sizes: hybrid single-query 47.7x (16/36 fail), materialized hybrid 63.2x (16/36), plain two-stage 185.5x, materialized two-stage 68.4x, dual-direction window 756x (30/36). The ordered-index early exit cannot be kept once findings are observed (confirms CP666).
- **LEDGER_WITHOUT_EVENT rotation** passes at most cells: without an index 9/36 fail (worst 7.68x); **with the scratch observation index 3/36 fail (worst 4.14x)** - all three failures are the smallest dataset at n=100, where the planner did not use the index. At the two larger sizes the rotation query with the index takes about 1-2 ms at n=100.
- **The structural trade-off (INFERENCE supported by the data):** the cheap operation is rotation; the expensive operation is unseen discovery. A design with cheap ordinary sweeps and a periodic discovery pass makes ordinary sweeps pass the rule but leaves the discovery pass far over it (and the index it needs requires a migration and separate approval).
- **Poison (simulation, real store):** a window that is 100% oldest-first stalls completely when poison fills it (0 of 1,300 backlog, 0 of 300 arrivals); every dual split keeps making progress and observes 290 of 300 arrivals with median latency 1 sweep. The 25% oldest / 75% newest split drained the non-poison backlog fully in all poison cases (1,300 of 1,300) and had the fewest repeated skips.
- Nothing was implemented, no index or schema was added, the three passing detectors were not touched, and the 2x threshold was not changed.

MEASURED = from the result files. INFERENCE = my reasoning, not tested. Synthetic data on one machine; not a prediction of production performance.

---

## 1. CP666 baseline (MEASURED in CP666)

- LEDGER_WITHOUT_EVENT two-stage: 20 of 36 cells failed, worst 183.75x. AMOUNT_MISMATCH two-stage: 22 of 36 failed, worst 32.41x. Equivalence held. A scratch observation index did not change those verdicts.
- This run re-measures the CP666 plain two-stage as an in-run baseline (3 repeats for AMOUNT_MISMATCH because it can take 7+ seconds) and adds the new alternatives. The CP666 plain two-stage results are reproduced (LWE worst 185.53x here versus 183.75x; AMM 33.44x versus 32.41x).

## 2. Environment and identity

- Disposable cluster only (`127.0.0.1:5433`); the script refuses to start unless host, port, user and cluster variables match exactly. No production or application database, no source/test/migration/config/doc edits, no wiring.
- Identity (MEASURED): user pool_test_runner, port 5433, cluster 8ball_disposable_test, version 18.4; read-only guard `cp619-identity.mjs` passed before and after (console output supplied by the user).
- Planner settings (defaults): shared_buffers=128MB, work_mem=4MB, effective_cache_size=4GB, random_page_cost=4, max_parallel_workers_per_gather=2, jit=on.
- Scratch databases created (all dropped): `8ball_integration_15156_1794651865764`, `8ball_integration_15156_1794652055754`, `8ball_integration_15156_1794652170150`, `8ball_integration_15156_1794652467246`.
- Scratch-only DDL: candidate observation index `CREATE INDEX cp667_obs ON deposit_incidents (incident_type, last_observed_at) WHERE status <> 'RESOLVED'` (created and dropped per state), a poison-simulation trigger and table (simulation database). No migration, no permanent index.

## 3. Datasets

Each size is a separate scratch database, seeded as in CP665/CP666 (hour-truncated timestamps so many rows tie), vacuumed, then driven through four incident states: none observed; 80% observed; all observed; all observed then 1,000 per type of LWE and AMM resolved through the **real store** (their conditions persist).

| Size | clean deposits | anomalies per type | incidents (none / 80% / all / resolved state) |
|---|---|---|---|
| S1 | 40000 | 4000 | 0 (0 live) / 16000 (16000 live) / 20000 (20000 live) / 20000 (18000 live) |
| S2 | 120000 | 12000 | 0 (0 live) / 48000 (48000 live) / 60000 (60000 live) / 60000 (58000 live) |
| S3 | 400000 | 40000 | 0 (0 live) / 160000 (160000 live) / 200000 (200000 live) / 200000 (198000 live) |

The largest incident table has 200,000 rows (198,000 live), about 80x the CP663 real-store check. Limits tested: n = 100, 1,000, 10,000. Alternating runs, 5 per variant (3 for the CP666 plain stage 1 of AMOUNT_MISMATCH); median, minimum and maximum over the runs.

## 4. Query definitions (reproducible SQL)

The exact SQL of every variant is in the measurement script `cp667-measure.mjs` (constants `SPECS`, `NEWQ`, `LWE_ANOM`, `AMM_ANOM`). The current query is captured at run time from the real detector (`reconcileDepositsBounded`) and never rewritten. Summary of each variant:

| Key | Variant | Definition |
|---|---|---|
| current | current detector query | exact captured text, ordered by source order, `LIMIT n+1` |
| hybrid1q | CP664 single-query hybrid | `LEFT JOIN deposit_incidents ... AND status <> 'RESOLVED'`, `ORDER BY di.last_observed_at ASC NULLS FIRST`, then source order |
| s1plain + s2 | CP666 two-stage | stage 1: current query plus `NOT EXISTS` live incident (source order); stage 2: observed findings driven from `deposit_incidents`, ordered by `last_observed_at` then source order; stage 2 only if stage 1 returned fewer than n+1 rows |
| s1mat + s2 | materialized two-stage | stage 1: `WITH anomalies AS MATERIALIZED (<the current predicates, without ORDER/LIMIT>) SELECT ... WHERE NOT EXISTS live incident ORDER BY source order LIMIT n+1`; stage 2 as above |
| hmat | materialized single-query hybrid | same `anomalies` CTE, then `LEFT JOIN deposit_incidents`, `ORDER BY di.last_observed_at ASC NULLS FIRST`, source order, `LIMIT n+1` |
| s2 (rotation) | ordinary-sweep rotation | stage 2 alone, `LIMIT n+1` |
| s1asc + s1desc | dual-direction window (LWE) | stage 1 oldest-first with `LIMIT ceil((n+1)/2)` plus stage 1 newest-first (`ORDER BY created_at DESC, id DESC`) with the same limit, merged without duplicates, then stage 2 as fill |
| s1w | watermark discovery (LWE, design evidence) | stage 1 plus `AND t.created_at > <max created_at of ledger rows that already have a live incident>` |

Stage 2 is timed once at `LIMIT n+1` and reused as the fill cost; the actual fill limit is smaller or equal, so totals slightly overstate stage 2.

Combination rule (deterministic, one read-only repeatable-read snapshot): rows of stage 1, then rows of stage 2, de-duplicated by id, truncated to n+1; `overflow` = more than n rows exist.

## 5. Results - AMOUNT_MISMATCH

Times are median (min-max) milliseconds. Ratios are design total median / current median at the same size, state and limit; **bold = over 2x**. Totals for two-stage designs add stage 2 only when stage 1 returned fewer than n+1 rows.

**S1**

| state | n | current ms | hybrid 1q ratio | CP666 two-stage ratio | materialized two-stage ratio | **materialized hybrid** ms | materialized hybrid ratio | rotation ratio | rotation + index ratio |
|---|---|---|---|---|---|---|---|---|---|
| none observed | 100 | 94.6 (77.4-178.4) | 1.23 | 1.14 | 0.71 | 70.6 (52.7-84.0) | 0.75 | 0.00 | 0.00 |
| none observed | 1000 | 158.9 (151.0-189.2) | 1.08 | 1.52 | 0.31 | 53.1 (42.4-69.9) | 0.33 | 0.00 | 0.00 |
| none observed | 10000 | 38.8 (37.7-42.7) | 1.11 | 1.04 | 1.05 | 42.6 (40.5-49.4) | 1.10 | 0.00 | 0.00 |
| 80% observed | 100 | 52.5 (49.8-155.4) | 1.99 | **4.06** | 0.84 | 46.7 (46.0-48.7) | 0.89 | 0.69 | 0.02 |
| 80% observed | 1000 | 121.5 (113.5-219.2) | **3.44** | **3.39** | 0.70 | 54.7 (47.8-60.3) | 0.45 | 0.32 | 0.08 |
| 80% observed | 10000 | 37.6 (37.3-42.1) | 1.29 | **2.11** | **2.10** | 47.7 (46.3-52.3) | 1.27 | 0.86 | 0.80 |
| all observed | 100 | 48.9 (46.4-151.6) | **6.90** | **13.01** | 1.65 | 46.7 (46.1-49.5) | 0.96 | 0.75 | 0.02 |
| all observed | 1000 | 114.8 (112.1-222.1) | **3.53** | **3.35** | 0.77 | 51.9 (47.0-53.4) | 0.45 | 0.34 | 0.07 |
| all observed | 10000 | 39.4 (37.3-41.5) | 1.26 | **2.21** | **2.28** | 50.4 (49.3-61.4) | 1.28 | 1.00 | 0.95 |
| observed, some resolved | 100 | 91.6 (76.6-174.1) | **2.04** | **2.01** | 0.73 | 77.1 (62.8-86.4) | 0.84 | 0.66 | 0.02 |
| observed, some resolved | 1000 | 179.8 (162.1-267.3) | **3.12** | **3.16** | 0.70 | 69.7 (64.2-96.9) | 0.39 | 0.32 | 0.08 |
| observed, some resolved | 10000 | 53.1 (49.8-59.7) | 1.20 | 1.96 | 1.99 | 77.3 (58.3-78.4) | 1.46 | 0.78 | 0.70 |

**S2**

| state | n | current ms | hybrid 1q ratio | CP666 two-stage ratio | materialized two-stage ratio | **materialized hybrid** ms | materialized hybrid ratio | rotation ratio | rotation + index ratio |
|---|---|---|---|---|---|---|---|---|---|
| none observed | 100 | 165.0 (107.3-205.2) | 1.02 | 0.63 | 1.54 | 277.7 (241.2-401.9) | 1.68 | 0.00 | 0.00 |
| none observed | 1000 | 220.7 (188.0-260.8) | 1.13 | 0.97 | 1.28 | 274.0 (237.2-319.6) | 1.24 | 0.00 | 0.00 |
| none observed | 10000 | 130.1 (90.9-164.7) | 1.20 | 1.08 | **2.18** | 274.4 (258.8-534.3) | **2.11** | 0.00 | 0.00 |
| 80% observed | 100 | 128.1 (118.7-138.1) | **2.01** | **2.03** | **2.69** | 322.0 (315.0-401.6) | **2.51** | 0.40 | 0.01 |
| 80% observed | 1000 | 198.5 (165.7-235.6) | **3.25** | **2.93** | 1.45 | 289.7 (283.4-466.0) | 1.46 | 0.28 | 0.06 |
| 80% observed | 10000 | 119.5 (107.3-129.3) | 1.17 | **2.61** | **3.36** | 332.3 (291.9-422.9) | **2.78** | 0.82 | 0.82 |
| all observed | 100 | 167.2 (102.0-175.4) | **7.12** | **7.15** | 1.75 | 332.3 (302.2-358.0) | 1.99 | 0.22 | 0.01 |
| all observed | 1000 | 192.1 (169.5-258.2) | **6.29** | **6.05** | 1.70 | 291.7 (283.9-327.5) | 1.52 | 0.25 | 0.06 |
| all observed | 10000 | 85.3 (84.0-141.2) | 1.44 | **2.69** | **4.25** | 292.8 (288.2-303.4) | **3.43** | 1.07 | 0.97 |
| observed, some resolved | 100 | 113.7 (95.3-219.0) | **2.60** | **2.23** | **2.28** | 278.4 (275.5-326.2) | **2.45** | 0.34 | 0.01 |
| observed, some resolved | 1000 | 192.1 (170.7-250.4) | **6.10** | **6.06** | 1.56 | 298.6 (282.5-310.2) | 1.55 | 0.25 | 0.06 |
| observed, some resolved | 10000 | 139.2 (94.6-158.2) | 1.02 | 1.87 | **2.68** | 335.1 (291.8-341.2) | **2.41** | 0.78 | 0.80 |

**S3**

| state | n | current ms | hybrid 1q ratio | CP666 two-stage ratio | materialized two-stage ratio | **materialized hybrid** ms | materialized hybrid ratio | rotation ratio | rotation + index ratio |
|---|---|---|---|---|---|---|---|---|---|
| none observed | 100 | 195.6 (179.1-437.6) | 1.65 | 1.11 | **4.05** | 815.8 (787.7-899.5) | **4.17** | 0.00 | 0.00 |
| none observed | 1000 | 375.8 (315.6-661.5) | 1.35 | 0.85 | **2.73** | 900.7 (816.4-1450.9) | **2.40** | 0.00 | 0.00 |
| none observed | 10000 | 1186.4 (1150.2-1243.6) | 1.12 | 1.09 | 0.72 | 913.3 (843.5-977.8) | 0.77 | 0.00 | 0.00 |
| 80% observed | 100 | 243.6 (196.6-302.6) | **2.06** | 1.48 | **4.03** | 1038.7 (973.5-1290.5) | **4.26** | 0.57 | 0.01 |
| 80% observed | 1000 | 300.4 (277.6-314.2) | **2.99** | **2.79** | **3.51** | 1017.0 (990.3-1111.0) | **3.39** | 0.25 | 0.19 |
| 80% observed | 10000 | 1157.7 (1138.2-1339.6) | **3.40** | **3.74** | 1.09 | 1173.8 (1044.7-1755.3) | 1.01 | 0.20 | 0.12 |
| all observed | 100 | 234.2 (217.8-291.0) | **17.87** | **33.44** | **5.50** | 1160.6 (1055.8-1449.8) | **4.96** | 0.32 | 0.01 |
| all observed | 1000 | 354.1 (347.8-395.9) | **12.67** | **23.81** | **3.46** | 1262.2 (1101.1-1550.9) | **3.56** | 0.28 | 0.17 |
| all observed | 10000 | 1154.7 (1102.4-1326.6) | **3.52** | **3.63** | 1.11 | 1116.7 (1047.7-1185.4) | 0.97 | 0.20 | 0.12 |
| observed, some resolved | 100 | 245.9 (215.8-274.6) | **3.97** | **4.09** | **4.17** | 1099.2 (1027.6-1252.1) | **4.47** | 0.27 | 0.01 |
| observed, some resolved | 1000 | 329.3 (292.9-432.1) | **12.38** | **23.45** | **3.53** | 1067.5 (1006.3-1149.4) | **3.24** | 0.29 | 0.48 |
| observed, some resolved | 10000 | 1154.0 (1131.7-1205.8) | **3.49** | **3.74** | 1.09 | 1039.3 (985.5-1196.4) | 0.90 | 0.18 | 0.13 |

Summary: current baseline; hybrid 1q 20/36 over 2x (worst 17.87x); CP666 two-stage 24/36 (33.44x); materialized two-stage 16/36 (5.50x); **materialized hybrid 14/36 (4.96x)**; rotation 0/36 (1.07x); rotation with index 0/36 (0.97x).

## 6. Results - LEDGER_WITHOUT_EVENT

Same conventions. `watermark` shows the cost ratio and how many unseen findings that discovery missed (missed/total unseen).

**S1**

| state | n | current ms | hybrid 1q ratio | CP666 two-stage ratio | materialized two-stage ratio | materialized hybrid ratio | dual window ratio | rotation ratio | rotation + index ratio | watermark ratio (missed) |
|---|---|---|---|---|---|---|---|---|---|---|
| none observed | 100 | 15.1 (10.9-29.7) | **6.22** | 1.49 | **5.87** | **4.80** | 0.96 | 0.01 | 0.00 | 0.87 (0/4000) |
| none observed | 1000 | 51.3 (36.0-71.1) | 1.32 | 1.30 | 1.07 | 1.08 | **2.63** | 0.00 | 0.00 | 1.52 (0/4000) |
| none observed | 10000 | 53.7 (42.8-73.9) | 1.24 | 0.96 | 0.96 | 1.09 | **2.03** | 0.00 | 0.00 | 1.29 (0/4000) |
| 80% observed | 100 | 7.5 (7.4-7.6) | **6.69** | **5.07** | **4.61** | **5.12** | **5.29** | **3.62** | **3.65** | 0.00 (800/800) |
| 80% observed | 1000 | 28.1 (27.7-30.1) | 1.82 | **2.68** | **2.31** | 1.37 | **4.36** | 0.98 | 0.97 | 0.00 (800/800) |
| 80% observed | 10000 | 29.2 (28.5-31.6) | 1.73 | **2.58** | **2.18** | 1.31 | **4.20** | 0.96 | 0.98 | 0.00 (800/800) |
| all observed | 100 | 7.4 (7.3-7.5) | **6.78** | **44.67** | **9.22** | **5.20** | **84.95** | **4.31** | **4.14** | 0.00 (0/0) |
| all observed | 1000 | 27.9 (27.4-28.4) | 1.83 | **2.88** | **2.50** | 1.40 | **4.55** | 1.17 | 1.14 | 0.00 (0/0) |
| all observed | 10000 | 28.6 (28.0-30.5) | 1.79 | **2.78** | **2.40** | 1.36 | **4.41** | 1.13 | 1.12 | 0.00 (0/0) |
| observed, some resolved | 100 | 22.1 (9.9-27.2) | **5.86** | **4.95** | **4.02** | **4.48** | **3.16** | **3.05** | **3.61** | 0.00 (1000/1000) |
| observed, some resolved | 1000 | 37.8 (34.6-95.5) | 1.99 | **2.68** | **2.23** | 1.23 | **4.54** | 0.84 | 0.97 | 0.00 (1000/1000) |
| observed, some resolved | 10000 | 56.9 (41.5-65.9) | 1.54 | **2.08** | 1.78 | 1.26 | **3.44** | 0.68 | 0.95 | 0.00 (1000/1000) |

**S2**

| state | n | current ms | hybrid 1q ratio | CP666 two-stage ratio | materialized two-stage ratio | materialized hybrid ratio | dual window ratio | rotation ratio | rotation + index ratio | watermark ratio (missed) |
|---|---|---|---|---|---|---|---|---|---|---|
| none observed | 100 | 9.2 (8.9-9.6) | **9.74** | 1.18 | **10.56** | **10.31** | 1.14 | 0.00 | 0.00 | 1.05 (0/12000) |
| none observed | 1000 | 123.4 (121.9-138.9) | 0.78 | 1.11 | 0.85 | 0.83 | 1.61 | 0.00 | 0.00 | 1.06 (0/12000) |
| none observed | 10000 | 108.1 (91.4-148.7) | 0.92 | 1.12 | 1.00 | 1.01 | **2.15** | 0.00 | 0.00 | 1.17 (0/12000) |
| 80% observed | 100 | 10.2 (8.9-10.4) | **14.88** | **4.93** | **14.25** | **13.97** | **5.04** | **5.58** | 0.11 | 0.00 (2400/2400) |
| 80% observed | 1000 | 147.5 (128.3-243.6) | 0.89 | 0.82 | 0.98 | 0.91 | **3.68** | 0.56 | 0.62 | 0.00 (2400/2400) |
| 80% observed | 10000 | 139.4 (102.1-193.0) | 1.25 | **2.05** | **2.04** | 1.19 | **3.25** | 1.03 | 0.81 | 0.00 (2400/2400) |
| all observed | 100 | 9.9 (8.9-12.4) | **13.72** | **128.02** | **16.00** | **16.74** | **237.11** | **4.32** | 0.11 | 0.00 (0/0) |
| all observed | 1000 | 130.0 (125.1-138.6) | 1.01 | **2.06** | 1.64 | 1.24 | **15.47** | 0.69 | 1.12 | 0.00 (0/0) |
| all observed | 10000 | 97.7 (89.4-146.5) | 1.40 | **2.47** | **2.74** | 1.79 | **4.01** | 0.97 | 0.68 | 0.00 (0/0) |
| observed, some resolved | 100 | 9.7 (8.9-10.7) | **14.29** | **11.27** | **12.07** | **15.68** | **12.18** | **4.06** | 0.10 | 0.00 (1000/1000) |
| observed, some resolved | 1000 | 127.0 (125.9-239.1) | 1.09 | 1.91 | 1.56 | 1.15 | **8.19** | 0.66 | 0.70 | 0.00 (1000/1000) |
| observed, some resolved | 10000 | 92.9 (86.7-136.0) | 1.56 | **2.35** | **2.17** | 1.65 | **3.61** | 0.88 | 0.87 | 0.00 (1000/1000) |

**S3**

| state | n | current ms | hybrid 1q ratio | CP666 two-stage ratio | materialized two-stage ratio | materialized hybrid ratio | dual window ratio | rotation ratio | rotation + index ratio | watermark ratio (missed) |
|---|---|---|---|---|---|---|---|---|---|---|
| none observed | 100 | 11.2 (11.0-11.7) | **35.30** | 1.05 | **39.03** | **36.77** | 1.11 | 0.00 | 0.00 | 1.04 (0/40000) |
| none observed | 1000 | 160.2 (140.0-195.8) | **2.50** | 1.20 | **2.75** | **2.64** | 1.57 | 0.00 | 0.00 | 0.97 (0/40000) |
| none observed | 10000 | 423.3 (394.4-461.6) | 1.03 | 1.03 | 1.26 | 1.06 | 1.79 | 0.00 | 0.00 | 1.00 (0/40000) |
| 80% observed | 100 | 10.8 (10.8-16.0) | **46.19** | **13.72** | **53.07** | **55.61** | **5.96** | **4.56** | 0.11 | 0.00 (8000/8000) |
| 80% observed | 1000 | 138.4 (130.4-190.6) | **3.53** | **2.70** | **4.04** | **4.16** | **3.31** | 1.35 | 1.13 | 0.00 (8000/8000) |
| 80% observed | 10000 | 404.6 (358.2-457.8) | 1.24 | 1.68 | 1.83 | 1.45 | **3.04** | 0.48 | 0.48 | 0.00 (8000/8000) |
| all observed | 100 | 11.1 (10.5-12.8) | **46.79** | **185.53** | **68.42** | **63.22** | **755.97** | **7.68** | 0.10 | 0.00 (0/0) |
| all observed | 1000 | 192.8 (130.5-261.8) | **2.68** | **11.21** | **4.03** | **3.19** | **20.99** | 1.09 | 1.09 | 0.00 (0/0) |
| all observed | 10000 | 407.6 (389.8-434.6) | 1.51 | 1.78 | **2.16** | 1.57 | **2.99** | 0.56 | 0.54 | 0.00 (0/0) |
| observed, some resolved | 100 | 11.6 (11.0-35.6) | **47.71** | **29.72** | **53.64** | **55.14** | **40.12** | **4.56** | 0.10 | 0.00 (1000/1000) |
| observed, some resolved | 1000 | 152.1 (130.2-188.8) | **3.62** | **14.21** | **5.19** | **4.41** | **15.20** | 1.35 | 1.27 | 0.00 (1000/1000) |
| observed, some resolved | 10000 | 406.5 (367.4-490.6) | 1.28 | 2.00 | **2.08** | 1.62 | **3.12** | 0.60 | 0.49 | 0.00 (1000/1000) |

Summary: hybrid 1q 16/36 over 2x (worst 47.71x); CP666 two-stage 22/36 (185.53x); materialized two-stage 26/36 (68.42x); materialized hybrid 16/36 (63.22x); dual window 30/36 (755.97x); rotation 9/36 (7.68x); **rotation with index 3/36 (4.14x)**.

## 7. EXPLAIN (ANALYZE, BUFFERS) evidence - selected cells

Features of the last run per variant; every plan (including all cells not shown) is in `cp667-plans.json`. `spill` = temp blocks read/written.

| cell | detector/limit | variant | median ms | max ms | rows scanned | shared hit | shared read | spill r/w | sort | parallel | seq scans | index scans |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| S3 none observed | AMM n=100 | current | 196 | 438 | 575272 | 11954 | 4804 | 1265/4772 | external merge 16192 Disk | yes | payment_events | idx_wallet_transactions_external_identity |
| S3 none observed | AMM n=100 | hmat | 816 | 900 | 1105914 | 14826 | 5946 | 8088/8088 | top-N heapsort 48 Memory | no | wallet_transactions/payment_events/deposit_incidents | - |
| S3 all observed | AMM n=100 | current | 234 | 291 | 575272 | 7192 | 9566 | 1387/4774 | external merge 14216 Disk | yes | payment_events | idx_wallet_transactions_external_identity |
| S3 all observed | AMM n=100 | hmat | 1161 | 1450 | 1305914 | 12277 | 17415 | 10619/10619 | top-N heapsort 46 Memory | no | wallet_transactions/payment_events/deposit_incidents | - |
| S3 all observed | AMM n=100 | s2 | 76 | 156 | 200203 | 2226 | 7586 | 0/0 | quicksort 1654 Memory | yes | deposit_incidents | payment_events_pkey/idx_wallet_transactions_external_identity |
| S3 none observed | LWE n=100 | current | 11 | 12 | 3063 | 6312 | 0 | 0/0 | - | no | - | idx_wallet_transactions_created/idx_payment_events_external_identity |
| S3 none observed | LWE n=100 | s1plain | 12 | 24 | 3063 | 6312 | 0 | 0/0 | - | no | deposit_incidents | idx_wallet_transactions_created/idx_payment_events_external_identity |
| S3 none observed | LWE n=100 | hmat | 413 | 430 | 1105913 | 14282 | 6490 | 7659/7724 | top-N heapsort 37 Memory | yes | wallet_transactions/payment_events/deposit_incidents | - |
| S3 all observed | LWE n=100 | current | 11 | 13 | 3063 | 6312 | 0 | 0/0 | - | no | - | idx_wallet_transactions_created/idx_payment_events_external_identity |
| S3 all observed | LWE n=100 | s1plain | 1971 | 2181 | 1050520 | 2212282 | 593 | 0/0 | - | yes | - | idx_wallet_transactions_created/idx_payment_events_external_identity/idx_deposit_incidents_live |
| S3 all observed | LWE n=100 | s1mat | 673 | 824 | 1305913 | 11361 | 18331 | 9953/10044 | quicksort 25 Memory | yes | wallet_transactions/payment_events/deposit_incidents | - |
| S3 all observed | LWE n=100 | s2 | 85 | 156 | 40102 | 2439 | 481 | 0/0 | quicksort 3099 Memory | yes | - | idx_deposit_incidents_subject_ledger/wallet_transactions_pkey/idx_payment_events_external_identity |
| S3 all observed | LWE n=10000 | current | 408 | 435 | 1105913 | 13129 | 7673 | 7656/7712 | quicksort 1352 Memory | yes | wallet_transactions/payment_events | - |
| S3 all observed | LWE n=10000 | hmat | 641 | 702 | 1305913 | 14691 | 15001 | 10103/10158 | top-N heapsort 2860 Memory | yes | wallet_transactions/payment_events/deposit_incidents | - |

### 7.1 What the plans show (MEASURED)

- **AMOUNT_MISMATCH:** the current plan is parallel (Gather Merge over a parallel sequential scan of `payment_events`), probes the ledger's external-identity index and sorts with an **external merge on disk** (external merge 16192kB Disk), 196 ms at S3 n=100. The materialized hybrid reads the same data (about 1105914 rows scanned, 8088 temp blocks) but is **not parallel** and takes 816 ms; with all findings observed it is 1161 ms (the incident table adds a sequential scan of `deposit_incidents`). Rotation (stage 2) is 76 ms because it is driven from incidents and probes the two source tables by key.
- **LEDGER_WITHOUT_EVENT with nothing observed:** plain stage 1 keeps the current plan (ordered scan of `idx_wallet_transactions_created`, 3063 rows scanned, 11.8 ms versus 11.2 ms): the early exit survives. The materialized forms cannot: they must compute the whole anomaly set first (1105913 rows scanned, 413 ms).
- **LEDGER_WITHOUT_EVENT with everything observed (n=100):** plain stage 1 walks the whole ordered index with two probes per row (1050520 rows scanned, 2212282 buffer hits, 1971 ms); the materialized discovery is cheaper (673 ms) because it uses a hash anti-join, yet still about 61x the current 11 ms. Rotation (stage 2) is 85 ms without the index.
- **Rotation plan with the scratch index at S3:** `cp667_obs` index scan, 204 rows examined, 1.2 ms (ratio 0.10). At S1 the planner did **not** use the index (hash join plan, 57212 rows examined, 32.8 ms, ratio 4.14) - the source of the three remaining rotation failures.
- Parallelism matters: the materialized CTE variants run without parallel workers in the AMM cells shown (a materialized CTE scan is not parallel). Whether a non-materialized formulation that still isolates the anomaly set (for example a subquery fence) would keep the parallel plan was **not measured**.

## 8. Equivalence, ordering, duplicate and overflow checks (MEASURED)

Reference order = the CP664 single hybrid query. Checked for every detector, size, state and limit:

- materialized hybrid, materialized two-stage and CP666 plain two-stage return exactly the reference sequence (unbounded and as the n+1 prefix);
- unbounded sets equal the current query's set; no duplicate ids in any merged list; the n+1 sentinel and overflow flag equal the current query's;
- the dual window (LWE): merged list has no duplicate ids, is a subset of the current set, has the expected row count and the same overflow flag (its halves overlap when unseen findings are scarce; the overlap is removed).

| Detector | cells with limits checked | all checks hold |
|---|---|---|
| LEDGER_WITHOUT_EVENT | 36 | true |
| AMOUNT_MISMATCH | 36 | true |

Ordering is deterministic because every variant ends in the unchanged unique tie-breakers (`created_at, id` and `t.id` for AMOUNT_MISMATCH). Rotation order uses `last_observed_at` then the same tie-breakers. The CP657.5 monotonic `last_observed_at` makes the rotation order stable under concurrent observation (existing behavior).

## 9. Poison-resistant windows (MEASURED simulation, real store, scratch-only trigger)

A scratch trigger makes the incident insert fail with a class-22 error for the oldest P findings; the store counts them as skipped and they stay in the detector output every sweep (nothing is excluded or dropped). n=100, 30 sweeps, backlog 1,500, 10 new findings per sweep. "oldest %" = share of the unseen window read oldest-first; the rest is read newest-first, then observed findings fill. `p2` = two sweeps in parallel each round.

| scenario | oldest % | poison P | sweeps | backlog observed / non-poison | drain per sweep | arrivals observed / 300 | arrival latency med / max (sweeps) | skipped total | duplicate live keys | observation count sum | median window read ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| w100np | 100 | 0 | 1 | 1500 / 1500 | 50.0 | 290 | 2 / 15 | 0 | 0 | 3000 | 10.1 |
| w100ps | 100 | 50 | 1 | 1450 / 1450 | 48.3 | 50 | 27 / 29 | 1500 | 0 | 1500 | 12.3 |
| w100pl | 100 | 200 | 1 | 0 / 1300 | 0.0 | 0 | never / - | 3000 | 0 | 0 | 1.9 |
| w100pc | 100 | 200 | 2 | 0 / 1300 | 0.0 | 0 | never / - | 6000 | 0 | 0 | 14.0 |
| w75np | 75 | 0 | 1 | 1500 / 1500 | 50.0 | 290 | 1 / 1 | 0 | 0 | 3000 | 27.8 |
| w75ps | 75 | 50 | 1 | 1210 / 1450 | 40.3 | 290 | 1 / 1 | 1500 | 0 | 1500 | 28.3 |
| w75pl | 75 | 200 | 1 | 430 / 1300 | 14.3 | 290 | 1 / 1 | 2280 | 0 | 720 | 28.9 |
| w75pc | 75 | 200 | 2 | 430 / 1300 | 14.3 | 290 | 1 / 1 | 4560 | 0 | 1440 | 31.3 |
| w50np | 50 | 0 | 1 | 1500 / 1500 | 50.0 | 290 | 1 / 1 | 0 | 0 | 3000 | 30.1 |
| w50ps | 50 | 50 | 1 | 1210 / 1450 | 40.3 | 290 | 1 / 1 | 1500 | 0 | 1500 | 28.3 |
| w50pl | 50 | 200 | 1 | 1180 / 1300 | 39.3 | 290 | 1 / 1 | 1530 | 0 | 1470 | 28.4 |
| w50pc | 50 | 200 | 2 | 1180 / 1300 | 39.3 | 290 | 1 / 1 | 3060 | 0 | 2940 | 13.0 |
| w25np | 25 | 0 | 1 | 1500 / 1500 | 50.0 | 290 | 1 / 1 | 0 | 0 | 3000 | 33.8 |
| w25ps | 25 | 50 | 1 | 1450 / 1450 | 48.3 | 290 | 1 / 1 | 972 | 0 | 2028 | 30.8 |
| w25pl | 25 | 200 | 1 | 1300 / 1300 | 43.3 | 290 | 1 / 1 | 1410 | 0 | 1590 | 26.3 |
| w25pc | 25 | 200 | 2 | 1300 / 1300 | 43.3 | 290 | 1 / 1 | 2820 | 0 | 3180 | 27.6 |
| curnp | current ordering | 0 | 1 | 100 / 1500 | 3.3 | 0 | never / - | 0 | 0 | 3000 | 4.5 |
| curpl | current ordering | 200 | 1 | 0 / 1300 | 0.0 | 0 | never / - | 3000 | 0 | 0 | 4.7 |

**MEASURED:**
- **Poison at or above the window (P=200, n=100):** 100% oldest stalls (0 backlog, 0 arrivals, 3000 skips); 75% oldest keeps progressing slowly (430/1300 backlog); 50% oldest reaches 1180/1300; 25% oldest drains everything (1300/1300). All dual splits observed 290 of 300 arrivals with median latency 1 sweep.
- **Poison below the window (P=50):** 100% oldest drains the backlog (1450/1450) but observes only 50 of 300 arrivals (median latency 27 sweeps); 75% and 50% oldest leave 240 backlog findings pending after 30 sweeps; 25% oldest drains all 1450 and has the fewest repeated skips (972 versus 1500).
- **No poison:** all splits end with the same coverage (1500 backlog, 290 arrivals); arrival latency median 2 (100% oldest) versus 1 (dual splits).
- **Why 25% oldest drains faster than 50%/75% under poison:** poison sits at the oldest end, so the oldest-first share is spent on poison; a smaller oldest-first share wastes fewer slots. The price is FIFO fairness for the oldest non-poison backlog: those findings are reached **last**. I did not measure per-finding time-to-first-observation for old backlog findings (only totals at the end and arrival latency), so the old-backlog delay under a 25% split is **not quantified**.
- **Concurrent sweeps (p2 versus single):** two sweeps per round gave the same coverage, doubled the record attempts, skipped counts and observation-count sum, and produced **no duplicate live keys** in any scenario.
- **Read cost:** the dual windows add a second ordered scan: median window-read time 30.1-33.8 ms versus 10.1 ms for oldest-first in this small simulation. At the large datasets the dual window as a query costs **756x worst case** (section 6).
- Refused findings are never excluded: they are returned and counted as skipped on every sweep (visible), and none produced a false CLEAN (a sweep with stored 0 and skipped > 0 is NOTHING_STORED under the existing adapter logic - historical test evidence, not re-run).

## 10. Fairness options, guarantees and delays

Wall-clock estimates use an **assumed** sweep cadence of 5 minutes between sweeps (an assumption for conversion only; the owner must supply the real cadence).

### 10.1 Measured periodic discovery (n=50, backlog 400, 5 new findings per sweep, no poison)

| schedule | discovery every k-th sweep | backlog drained at sweep | arrivals observed | arrival latency median / max (sweeps) | estimated median / max (min at assumed cadence) | window read ms (median / max) |
|---|---|---|---|---|---|---|
| periodic | 1 | 8 | 155 / 160 | 1 / 8 | 5 / 40 | 12.2 / 29.2 |
| periodic | 2 | 15 | 190 / 200 | 2 / 16 | 10 / 80 | 6.4 / 13.8 |
| periodic | 5 | 36 | 250 / 320 | 25.5 / 40 | 128 / 200 | 5.4 / 8.6 |
| periodic | 10 | 71 | 150 / 520 | 75.5 / 80 | 378 / 400 | 5.6 / 10.5 |
| current ordering | - | never | 0 / 520 | never | never | 4.6 / 12.0 |

Latency includes the time spent draining the initial backlog (discovery is oldest-first), which grows with k.

### 10.2 Per-option guarantee, non-guarantee and measured cost

| Option | What it guarantees | What it does NOT guarantee | Measured |
|---|---|---|---|
| 1. Current ordering | Deterministic first n anomalies; overflow reported | Any finding beyond the first n is ever observed while the backlog exceeds n; no rotation of observed findings. Maximum delay is **unbounded** (not derivable) | 50/400 backlog, 0/520 arrivals; with poison 0 of 1300 |
| 2. Periodic discovery (k) | An unseen finding is examined within k sweeps of a discovery pass plus ceil(older unseen / n) discovery passes; observed findings rotate by last observation on the other sweeps | Discovery in fewer than k sweeps; a bounded delay for large backlogs (delay = k x ceil(backlog / n) sweeps); discovery pass cost within 2x (it is far above) | Latencies in 10.1; ordinary-sweep rotation passes (AMM 0/36 fail; LWE 3/36 fail with the index, 9/36 without); discovery pass fails (section 11) |
| 3. Persisted watermark/cursor | (design) discovery cost proportional to rows after the cursor; no full scan per sweep | Discovery of unseen findings **older than the cursor** (scattered gaps from failures, poison, interrupted sweeps, resolved-persistent conditions) unless a separate gap-repair pass exists | Cost measured as the `watermark` columns (about 0-1.5x); it **missed 100% of scattered unseen findings** in the 80%-observed and resolved states (for example 8,000 of 8,000 at S3) - unsound alone; persistent cursor itself unmeasured |
| 4. Owner-approved exception | Same fairness as the CP664 hybrid (unseen first, then least recently observed) | 2x cost | LWE hybrid single-query at the largest size: 46.8x at n=100, 2.7x at n=1,000, 1.5x at n=10,000 (519 ms versus 11 ms at n=100); AMM materialized hybrid 5.0x / 3.6x / 0.97x (1161 ms at n=100) |

### 10.3 Cost of a periodic schedule (MEASURED medians, derived)

Per-sweep medians at the largest size, all findings observed. `D` = discovery pass (materialized two-stage total); `D plain` = the CP666 plain two-stage total; `R` = rotation sweep (ms, without / with the scratch index). Mean cost of a schedule with discovery every k-th sweep = (D + (k-1) R) / k. The median sweep of such a schedule is R (for k >= 2), but the discovery sweeps themselves are D.

| n | current ms | R no index | R with index | D materialized | D plain | mean ms k=2 (ratio) | mean ms k=5 | mean ms k=10 | D / current |
|---|---|---|---|---|---|---|---|---|---|
| 100 | 11.1 | 85.2 | 1.2 | 758.3 | 2056.3 | 379.8 (34.3x) | 152.6 (13.8x) | 76.9 (6.9x) | 68.4x |
| 1000 | 192.8 | 209.9 | 205.0 | 777.4 | 2162.1 | 491.2 (2.5x) | 319.5 (1.7x) | 262.3 (1.4x) | 4.0x |
| 10000 | 407.6 | 228.8 | 197.9 | 879.4 | 727.5 | 538.7 (1.3x) | 334.2 (0.8x) | 266.1 (0.7x) | 2.2x |

(INFERENCE: this is arithmetic on measured medians, not a measured schedule.) At n=100 even k=10 leaves the mean well above 2x of the current query, because one discovery costs about 60 current queries; whether a *mean* (rather than per-query median) is an acceptable form of the 2x rule is an owner decision.

## 11. Decision matrix

Legend: Evidence = MEASURED unless marked. "Migration" = needs a schema change or index (separate approval).

| Design | Correctness / equivalence | Performance vs the 2x rule | Fairness guarantee | Operational complexity | Migration |
|---|---|---|---|---|---|
| Current ordering (both) | Baseline | 1x by definition | None for backlog > n; unbounded delay; poison stalls | None | No |
| CP664 single hybrid (both) | Equivalent | LWE 16/36 fail, worst 47.7x; AMM 20/36, worst 17.9x | Unseen first, then least recently observed | One query per detector | No |
| CP666 two-stage (both) | Equivalent | LWE worst 186x; AMM worst 33.4x | As above | Two queries | No |
| Materialized two-stage / hybrid, AMM | Equivalent | two-stage 16/36 (5.50x); hybrid 14/36 (4.96x); fails n <= 1,000 at larger sizes | As the hybrid | One CTE query | No |
| Materialized hybrid / two-stage, LWE | Equivalent | hybrid 16/36 (63.2x); two-stage 26/36 (68.4x) | As the hybrid | One CTE query | No |
| Rotation-only ordinary sweep (AMM) | Subset of anomalies; deterministic | **0/36 fail**, worst 1.07x, no index needed | Re-observes observed findings by last observation; **cannot discover unseen** | Needs a discovery schedule | No |
| Rotation-only ordinary sweep (LWE) | Same | without index 9/36 fail (7.68x); **with scratch index 3/36 fail** (4.14x, smallest size only) | As above | Needs discovery schedule + index | **Index needs a migration** (separate approval); write cost about +11% on the observation UPDATE in CP666 (3 runs, noisy) |
| Periodic discovery pass (every k sweeps) | Each pass equivalent | Discovery pass fails: LWE 68x at S3 n=100 (materialized), plain 186x; AMM 5.5x | Delay up to k x ceil(backlog/n) sweeps | Scheduler state (sweep counter) per instance, interacts with coordination (CP658 blocked) | Index for LWE rotation |
| Dual-direction window (LWE) | Equivalent subset, no duplicates | 30/36 fail, worst 756x as a query | Poison-resistant; FIFO for oldest backlog lost | Two ordered scans | No |
| Watermark/cursor (LWE) | **Unsound alone** (misses scattered unseen) | Cheap (0-1.5x) | Only for rows newer than the cursor | Persisted cursor, gap repair, wraparound, concurrency | **Yes** (design only, unmeasured) |
| Durable attempt memory for poison | n/a | not measured | Rotates failing findings to the back | New table and writes | **Yes** (deferred) |

### 11.1 Supported by measurement
- Equivalence, ordering, duplicate and overflow semantics of every query variant.
- Rotation is cheap for AMM everywhere and for LWE with the index at the two larger sizes.
- A stateless query that discovers unseen findings cannot meet 2x at small limits for LWE, and the materialized AMM formulation does not either at n <= 1,000 at larger sizes.
- A 100%-oldest window stalls under poison; every dual split keeps progressing and serves arrivals promptly; no duplicate live keys under concurrency.
### 11.2 Blocked or unproven
- **Any design that meets 2x in every cell** - none exists in this evidence.
- **Persisted watermark/cursor, attempt memory, and the observation index**: require migrations and separate approval; the cursor design is unmeasured.
- **Periodic discovery** depends on coordination of sweep counters across instances (CP658 topology unknown).

## 12. Owner decisions required (none taken here)

| # | Decision | Notes |
|---|---|---|
| O1 | Is a *periodic discovery* design acceptable, and does the 2x rule apply per query, per sweep median, or per amortized mean? | Rotation passes; discovery cannot; the rule's interpretation decides |
| O2 | Discovery frequency k and the real sweep cadence | Measured latency grows faster than k because the backlog drains oldest-first; assumed cadence 5 min is only for conversion |
| O3 | Approve (or reject) the observation index for LWE rotation | Needs a migration; helps rotation, not discovery; measured write cost small but noisy |
| O4 | Exception to the 2x rule for discovery, or keep the current ordering (with its starvation) for LEDGER_WITHOUT_EVENT / AMOUNT_MISMATCH | Option 4 costs are in section 10.2 |
| O5 | Persisted watermark/cursor and its migration | Design only; unsound without gap repair |
| O6 | Window split for poison resistance | Measured: 25% oldest drained fastest under poison; FIFO for old backlog is lost and its delay is unmeasured |
| O7 | Poison alert threshold and durable attempt memory | Alert on skipped share of n; attempt memory needs a migration |
| O8 | Whether the AMOUNT_MISMATCH rotation-only sweep plus a (rare) discovery sweep is acceptable | Rotation 0/36 fail |

## 13. Required follow-up measurements (not done here)

1. AMOUNT_MISMATCH: a formulation that isolates the anomaly set but keeps a parallel plan (for example a non-materialized subquery fence), measured at the same cells.
2. LEDGER_WITHOUT_EVENT: per-finding time-to-first-observation for old backlog under 25/75 and 50/50 splits.
3. Rotation with the index at sizes between S1 and S2, to see where the planner switches to the index plan.
4. The persisted-cursor design with a gap-repair pass, if the owner wants Option 3.
5. Discovery-pass cost on the largest data when the incident table has a much higher resolved share.

## 14. Cleanup, identity and repository integrity

- Dropped by the harness during or at the end of the run: `8ball_integration_15156_1794651865764`, `8ball_integration_15156_1794652055754`, `8ball_integration_15156_1794652170150`, `8ball_integration_15156_1794652467246`. Failed drops: none.
- Cluster listing at the end of the run: `8ball_integration_20348_1794640700398, 8ball_integration_20348_1794640700417, postgres, template0, template1`. Read-only identity guard after the run (console output supplied): PASS, same listing; all seven environment variables reported cleared.
- **Pre-existing, not created by CP667:** `8ball_integration_20348_1794640700398`, `8ball_integration_20348_1794640700417` were on the cluster before this run and were deliberately not touched; their exact-name cleanup still needs separate authorization.
- `git status --short`: **420 lines** (baseline 420); content **identical** to the CP661 baseline. No tracked or untracked repository file was changed; nothing was overwritten.
- Scratchpad files created: `cp667-measure.mjs`, `cp667-part2.txt`, `cp667-assemble.mjs`, `cp667-fix1.mjs`, `cp667-run.ps1`, `cp667-make-report.mjs`, `cp667-results.json`, `cp667-plans.json` (612 raw plans), `cp667-run-log.txt` and this report.
- Nothing was implemented.

## 15. Limitations and unmeasured areas

- Synthetic data, one default-configured machine; 5 runs per cell (3 for one baseline); run-to-run noise of 20-30% exists, while the failures reported are several times that.
- Rotation (stage 2) is timed at `LIMIT n+1` and reused as the fill cost.
- The smallest dataset (S1) is plan-sensitive: the rotation index was not used there, so S1 results show planner choices, not index capability.
- The poison, window and periodic simulations use a small database (backlog 400-1,500), not the large datasets, and measure coverage, not large-scale query cost.
- Per-finding delay for old backlog under dual windows, a persisted cursor, parallel non-materialized AMM formulations, and DOUBLE_CREDIT / RETRY_EXHAUSTED hybrid timing were not measured.
- The three previously passing detectors were not re-measured or changed.