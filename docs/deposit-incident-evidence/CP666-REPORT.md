# CP666 - Specialized detector query redesign - REPORT

Generated from `cp666-results.json` (run mode **full**, started 2026-11-14T09:05:05.663Z, finished 2026-11-14T09:33:23.503Z, error: none).

## FINAL CLASSIFICATION: **DESIGN NEEDS REVISION**

Neither proposed two-stage design meets the 2x median rule, and for one detector the failure is structural:

- **LEDGER_WITHOUT_EVENT:** two-stage fails 20 of 36 cells (worst **183.75x**). It keeps the early exit only while few findings are observed; once findings are observed, proving that no unseen finding remains costs a full scan.
- **AMOUNT_MISMATCH:** two-stage fails 22 of 36 cells (worst **32.41x**), but the plans suggest the cause is my stage-1 formulation (the incident anti-join appears to be evaluated before the amount filter) rather than an inherent limit (INFERENCE). A different formulation is plausible and is **not yet measured** (sections 2.3 and 11).
- Result-set equivalence, deterministic ordering, no duplicate keys and overflow accounting **held in every cell** for both detectors, and the whitespace/poison findings (Workstream C) were measured with positive results.
- Nothing was implemented. A scratch observation index was tested and did not change the verdicts.

MEASURED = taken from the result files. INFERENCE = my reasoning, not tested. Synthetic data on one machine; not a prediction of production performance.

---

## 1. Scope, safety and identity

- READ-ONLY with respect to the repository: no source, test, migration, configuration or documentation edit. Only disposable scratch databases on `127.0.0.1:5433` were used; no production or application database, no scheduler/route wiring, no payment or wallet operation.
- **Schema/DDL:** no migration and no permanent index. Scratch-only DDL: a candidate observation index (created and dropped per state), a poison-simulation trigger and table, and a `DROP INDEX` of the unique ledger index in the simulation database.
- Identity (MEASURED): user pool_test_runner, port 5433, cluster 8ball_disposable_test, version 18.4. The read-only guard (`cp619-identity.mjs`) passed before and after the run (console output supplied by the user).
- Scratch databases created by this run (all dropped): `8ball_integration_640_1794647105773`, `8ball_integration_640_1794647157178`, `8ball_integration_640_1794647276344`, `8ball_integration_640_1794647545112`.
- Planner settings (defaults): shared_buffers=128MB, work_mem=4MB, effective_cache_size=4GB, random_page_cost=4, max_parallel_workers_per_gather=2, jit=on.

Existing passing detectors (CREDITED_WITHOUT_LEDGER, INTENT_CONSUMED_WITHOUT_EVENT, USER_MISMATCH) were **not touched**; their CP665 results remain the baseline.

## 2. Proposed SQL

All queries keep the current select list, the current source predicates and the current ordering/tie-breakers; limits are parameterised exactly like the current detector (`LIMIT n+1`). `$1` is the ledger type (`DEPOSIT`).

### 2.1 LEDGER_WITHOUT_EVENT - two stages (measured)

```sql
-- stage 1: UNSEEN findings, original created_at order (aims to keep the ordered-index early exit)
SELECT t.id, t.user_id, t.amount
FROM wallet_transactions t
WHERE t.type = $1 AND t.provider IS NOT NULL AND t.external_id IS NOT NULL
AND NOT EXISTS (SELECT 1 FROM payment_events e WHERE e.provider = t.provider AND e.external_id = t.external_id)
AND NOT EXISTS (SELECT 1 FROM deposit_incidents di
                WHERE di.incident_key = 'incident::LEDGER_ENTRY::' || t.id::text || '::DEPOSIT_LEDGER_WITHOUT_EVENT'
                AND di.status <> 'RESOLVED')
ORDER BY t.created_at ASC, t.id ASC LIMIT $2::int;          -- $2 = n+1

-- stage 2: only if stage 1 returned fewer than n+1 rows; OBSERVED findings, least recently observed first
SELECT t.id, t.user_id, t.amount
FROM deposit_incidents di JOIN wallet_transactions t ON t.id = di.subject_ledger_entry_id
WHERE di.incident_type = 'DEPOSIT_LEDGER_WITHOUT_EVENT' AND di.status <> 'RESOLVED'
AND t.type = $1 AND t.provider IS NOT NULL AND t.external_id IS NOT NULL
AND NOT EXISTS (SELECT 1 FROM payment_events e WHERE e.provider = t.provider AND e.external_id = t.external_id)
ORDER BY di.last_observed_at ASC, t.created_at ASC, t.id ASC LIMIT $2::int;   -- $2 = n+1 - rows from stage 1
```

Combination (deterministic, in ONE read-only repeatable-read snapshot): result = stage-1 rows followed by stage-2 rows, de-duplicated by id, truncated to n+1; `overflow` = more than n rows exist. Because stage 1 selects only findings WITHOUT a live incident and stage 2 only findings WITH one, the two sets are disjoint by construction; the script counted duplicates anyway (always 0).

### 2.2 AMOUNT_MISMATCH - two stages (measured)

```sql
-- stage 1: the current query plus the same incident anti-join, current order
SELECT e.id, e.user_id, e.amount AS event_amount, t.amount AS ledger_amount
FROM payment_events e JOIN wallet_transactions t
  ON t.provider = e.provider AND t.external_id = e.external_id AND t.type = $1
WHERE e.status = 'CREDITED' AND e.amount <> t.amount
AND NOT EXISTS (SELECT 1 FROM deposit_incidents di
                WHERE di.incident_key = 'incident::PAYMENT_EVENT::' || e.id::text || '::DEPOSIT_AMOUNT_MISMATCH'
                AND di.status <> 'RESOLVED')
ORDER BY e.created_at ASC, e.id ASC, t.id ASC LIMIT $2::int;

-- stage 2: driven from the incident table (observed findings), only if stage 1 did not fill the window
SELECT e.id, e.user_id, e.amount AS event_amount, t.amount AS ledger_amount
FROM deposit_incidents di
JOIN payment_events e ON e.id = di.subject_payment_event_id
JOIN wallet_transactions t ON t.provider = e.provider AND t.external_id = e.external_id AND t.type = $1
WHERE di.incident_type = 'DEPOSIT_AMOUNT_MISMATCH' AND di.status <> 'RESOLVED'
AND e.status = 'CREDITED' AND e.amount <> t.amount
ORDER BY di.last_observed_at ASC, e.created_at ASC, e.id ASC, t.id ASC LIMIT $2::int;
```

### 2.3 Candidate formulation NOT yet measured (AMOUNT_MISMATCH stage 1, INFERENCE)

```sql
WITH anomalies AS MATERIALIZED (            -- narrow first: the amount filter, exactly as in the current query
  SELECT e.id, e.user_id, e.created_at, e.amount AS event_amount, t.id AS ledger_id, t.amount AS ledger_amount
  FROM payment_events e JOIN wallet_transactions t
    ON t.provider = e.provider AND t.external_id = e.external_id AND t.type = $1
  WHERE e.status = 'CREDITED' AND e.amount <> t.amount)
SELECT a.id, a.user_id, a.event_amount, a.ledger_amount FROM anomalies a
WHERE NOT EXISTS (SELECT 1 FROM deposit_incidents di
                  WHERE di.incident_key = 'incident::PAYMENT_EVENT::' || a.id::text || '::DEPOSIT_AMOUNT_MISMATCH'
                  AND di.status <> 'RESOLVED')
ORDER BY a.created_at ASC, a.id ASC, a.ledger_id ASC LIMIT $2::int;
```

Rationale (INFERENCE): the measured stage-1 plan probes `idx_deposit_incidents_live` for far more rows than there are anomalies (about 3.4 million buffer hits at the largest size), i.e. the anti-join is evaluated before the amount filter. Forcing the filter first limits the probes to the anomaly count (40,000 per type here), and the current AMOUNT_MISMATCH plan already computes all anomalies (it has no early exit), so the added cost should be about 40,000 index probes. This must be measured before it is relied on.

## 3. Measured comparison - dataset and method

Each size is a separate scratch database (non-cumulative), seeded like CP665, vacuumed, with incidents built in four states: (a) none observed; (b) 80% of anomalies observed (bulk-inserted rows built by the real `screenFinding`, `last_observed_at` spread over 30 days); (c) all observed; (d) all observed, then 1,000 per type of LWE and AMM resolved through the **real store** while their conditions persist. Limits 100, 1,000, 10,000. 7 alternating runs per variant per cell; median and maximum over all runs. Total two-stage time = median(stage 1) + median(stage 2) when stage 2 is needed (stage 1 returned fewer than n+1 rows), else stage 1 only. Acceptance: two-stage total median <= 2.0x current median in every cell.

| Size | state | payment_events | wallet_transactions | deposit_intents | incidents total | live | resolved |
|---|---|---|---|---|---|---|---|
| S1 | no incidents observed | - | - | - | 0 | 0 | 0 |
| S1 | 80% observed | - | - | - | 16000 | 16000 | 0 |
| S1 | all observed | - | - | - | 20000 | 20000 | 0 |
| S1 | all observed, then some resolved | - | - | - | 20000 | 18000 | 2000 |
| S2 | no incidents observed | - | - | - | 0 | 0 | 0 |
| S2 | 80% observed | - | - | - | 48000 | 48000 | 0 |
| S2 | all observed | - | - | - | 60000 | 60000 | 0 |
| S2 | all observed, then some resolved | - | - | - | 60000 | 58000 | 2000 |
| S3 | no incidents observed | - | - | - | 0 | 0 | 0 |
| S3 | 80% observed | - | - | - | 160000 | 160000 | 0 |
| S3 | all observed | - | - | - | 200000 | 200000 | 0 |
| S3 | all observed, then some resolved | - | - | - | 200000 | 198000 | 2000 |

Seeded volumes: S1 = 40,000 clean deposits + 4,000 anomalies per type; S2 = 120,000 + 12,000; S3 = 400,000 + 40,000 (about 574,000 payment events and 532,000 ledger rows at S3, as in CP665). The largest incident table has 200,000 rows (198,000 live), about 80x the CP663 real-store check.

## 4. Results per detector (median and maximum separately)

Ratios are against the current query at the same size, state and limit. `hybrid 1q` = the CP664 single-query hybrid (reference). `with index` = the same two-stage total when the scratch index `(incident_type, last_observed_at) WHERE status <> 'RESOLVED'` exists.

### 4.1 LEDGER_WITHOUT_EVENT - two-stage **FAILS** (20 of 36 cells over 2x; worst 183.75x; with scratch index 18 cells over 2x, worst 178.00x; equivalence ok)

**S1**

| state | n | current med / max | hybrid 1q med | stage 1 med / max | stage 2 med / max | two-stage med / max | ratio | hybrid 1q ratio | ratio with index | verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| no incidents observed | 100 | 7.9 / 9.3 | 40.5 | 8.3 / 9.5 | skipped | 8.3 / 9.5 | 1.06 | 5.13 | 0.98 | ok |
| no incidents observed | 1000 | 32.0 / 36.5 | 41.8 | 40.2 / 41.6 | skipped | 40.2 / 41.6 | 1.26 | 1.31 | 1.28 | ok |
| no incidents observed | 10000 | 31.4 / 33.1 | 41.8 | 40.0 / 40.9 | 0.0 / 0.1 | 40.0 / 41.0 | 1.27 | 1.33 | 1.29 | ok |
| 80% observed | 100 | 7.7 / 8.5 | 53.0 | 40.9 / 42.8 | skipped | 40.9 / 42.8 | 5.35 | 6.93 | 5.13 | **FAIL** |
| 80% observed | 1000 | 31.2 / 35.8 | 54.9 | 50.8 / 53.5 | 28.6 / 30.5 | 79.4 / 84.0 | 2.55 | 1.76 | 2.57 | **FAIL** |
| 80% observed | 10000 | 31.5 / 33.1 | 54.9 | 50.8 / 52.0 | 29.7 / 32.7 | 80.5 / 84.7 | 2.56 | 1.75 | 2.56 | **FAIL** |
| all observed | 100 | 7.9 / 8.3 | 52.2 | 311.5 / 315.1 | 32.8 / 33.5 | 344.3 / 348.6 | 43.47 | 6.59 | 46.85 | **FAIL** |
| all observed | 1000 | 30.0 / 34.4 | 54.7 | 52.9 / 54.4 | 33.9 / 37.2 | 86.8 / 91.5 | 2.89 | 1.82 | 2.72 | **FAIL** |
| all observed | 10000 | 31.0 / 33.4 | 55.7 | 51.2 / 52.9 | 34.7 / 36.1 | 85.9 / 89.0 | 2.77 | 1.80 | 2.64 | **FAIL** |
| all observed, then some resolved | 100 | 8.3 / 9.3 | 55.2 | 35.7 / 37.4 | skipped | 35.7 / 37.4 | 4.32 | 6.69 | 4.46 | **FAIL** |
| all observed, then some resolved | 1000 | 30.0 / 32.6 | 52.8 | 50.2 / 50.9 | 26.9 / 28.7 | 77.1 / 79.6 | 2.57 | 1.76 | 1.65 | **FAIL** |
| all observed, then some resolved | 10000 | 31.0 / 32.4 | 53.6 | 50.6 / 55.8 | 27.9 / 28.3 | 78.4 / 84.1 | 2.53 | 1.73 | 2.45 | **FAIL** |

**S2**

| state | n | current med / max | hybrid 1q med | stage 1 med / max | stage 2 med / max | two-stage med / max | ratio | hybrid 1q ratio | ratio with index | verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| no incidents observed | 100 | 9.0 / 10.0 | 87.5 | 9.5 / 10.0 | skipped | 9.5 / 10.0 | 1.05 | 9.70 | 1.06 | ok |
| no incidents observed | 1000 | 125.7 / 247.3 | 140.6 | 138.1 / 238.8 | skipped | 138.1 / 238.8 | 1.10 | 1.12 | 0.98 | ok |
| no incidents observed | 10000 | 102.9 / 146.9 | 94.3 | 109.4 / 159.5 | skipped | 109.4 / 159.5 | 1.06 | 0.92 | 1.25 | ok |
| 80% observed | 100 | 9.3 / 10.8 | 137.8 | 47.2 / 52.6 | skipped | 47.2 / 52.6 | 5.06 | 14.77 | 5.63 | **FAIL** |
| 80% observed | 1000 | 123.5 / 144.5 | 133.2 | 122.3 / 167.8 | skipped | 122.3 / 167.8 | 0.99 | 1.08 | 0.91 | ok |
| 80% observed | 10000 | 96.7 / 152.9 | 170.4 | 153.6 / 171.5 | 138.7 / 153.8 | 292.3 / 325.2 | 3.02 | 1.76 | 1.99 | **FAIL** |
| all observed | 100 | 9.1 / 10.1 | 140.0 | 1108.8 / 1170.3 | 41.0 / 147.9 | 1149.8 / 1318.1 | 126.50 | 15.40 | 116.28 | **FAIL** |
| all observed | 1000 | 139.9 / 149.1 | 143.8 | 171.2 / 213.0 | 89.2 / 145.0 | 260.4 / 358.0 | 1.86 | 1.03 | 1.82 | ok |
| all observed | 10000 | 112.2 / 157.2 | 194.1 | 146.4 / 197.5 | 104.2 / 148.3 | 250.6 / 345.8 | 2.23 | 1.73 | 2.24 | **FAIL** |
| all observed, then some resolved | 100 | 8.6 / 9.4 | 125.5 | 109.9 / 116.5 | skipped | 109.9 / 116.5 | 12.73 | 14.53 | 11.69 | **FAIL** |
| all observed, then some resolved | 1000 | 124.2 / 133.2 | 126.0 | 154.5 / 222.5 | 48.6 / 158.5 | 203.1 / 381.0 | 1.64 | 1.01 | 1.19 | ok |
| all observed, then some resolved | 10000 | 87.5 / 139.5 | 133.9 | 129.7 / 138.5 | 109.4 / 144.7 | 239.0 / 283.1 | 2.73 | 1.53 | 1.71 | **FAIL** |

**S3**

| state | n | current med / max | hybrid 1q med | stage 1 med / max | stage 2 med / max | two-stage med / max | ratio | hybrid 1q ratio | ratio with index | verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| no incidents observed | 100 | 12.1 / 13.6 | 476.9 | 12.5 / 15.7 | skipped | 12.5 / 15.7 | 1.04 | 39.54 | 1.00 | ok |
| no incidents observed | 1000 | 213.9 / 258.9 | 531.3 | 206.6 / 267.1 | skipped | 206.6 / 267.1 | 0.97 | 2.48 | 1.00 | ok |
| no incidents observed | 10000 | 387.1 / 442.5 | 425.4 | 425.8 / 452.0 | skipped | 425.8 / 452.0 | 1.10 | 1.10 | 1.08 | ok |
| 80% observed | 100 | 10.9 / 14.0 | 483.1 | 116.7 / 189.3 | skipped | 116.7 / 189.3 | 10.75 | 44.50 | 16.49 | **FAIL** |
| 80% observed | 1000 | 188.0 / 236.1 | 480.6 | 329.2 / 381.3 | skipped | 329.2 / 381.3 | 1.75 | 2.56 | 2.54 | ok |
| 80% observed | 10000 | 386.6 / 469.5 | 496.1 | 470.5 / 536.0 | 181.2 / 243.8 | 651.7 / 779.8 | 1.69 | 1.28 | 1.78 | ok |
| all observed | 100 | 11.2 / 11.8 | 497.2 | 1912.7 / 1988.3 | 145.2 / 158.0 | 2057.8 / 2146.3 | 183.75 | 44.40 | 178.00 | **FAIL** |
| all observed | 1000 | 198.2 / 223.8 | 538.4 | 2039.8 / 2082.9 | 243.9 / 268.1 | 2283.8 / 2351.0 | 11.52 | 2.72 | 13.41 | **FAIL** |
| all observed | 10000 | 426.7 / 525.9 | 531.2 | 511.8 / 557.6 | 202.6 / 265.3 | 714.4 / 822.8 | 1.67 | 1.24 | 1.74 | ok |
| all observed, then some resolved | 100 | 11.6 / 13.2 | 595.8 | 355.0 / 408.9 | skipped | 355.0 / 408.9 | 30.58 | 51.32 | 29.56 | **FAIL** |
| all observed, then some resolved | 1000 | 153.4 / 185.0 | 538.5 | 1992.7 / 2172.8 | 76.6 / 144.9 | 2069.3 / 2317.7 | 13.49 | 3.51 | 9.95 | **FAIL** |
| all observed, then some resolved | 10000 | 417.0 / 473.1 | 516.7 | 487.9 / 573.9 | 203.4 / 262.6 | 691.3 / 836.6 | 1.66 | 1.24 | 1.70 | ok |

### 4.2 AMOUNT_MISMATCH - two-stage **FAILS** (22 of 36 cells over 2x; worst 32.41x; with scratch index 21 cells over 2x, worst 33.40x; equivalence ok)

**S1**

| state | n | current med / max | hybrid 1q med | stage 1 med / max | stage 2 med / max | two-stage med / max | ratio | hybrid 1q ratio | ratio with index | verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| no incidents observed | 100 | 51.3 / 152.9 | 99.7 | 54.6 / 70.3 | skipped | 54.6 / 70.3 | 1.06 | 1.94 | 0.86 | ok |
| no incidents observed | 1000 | 127.0 / 223.9 | 140.7 | 128.1 / 141.8 | skipped | 128.1 / 141.8 | 1.01 | 1.11 | 1.00 | ok |
| no incidents observed | 10000 | 42.4 / 47.2 | 44.8 | 41.7 / 46.3 | 0.0 / 0.1 | 41.7 / 46.4 | 0.98 | 1.06 | 1.02 | ok |
| 80% observed | 100 | 48.8 / 182.9 | 126.4 | 115.0 / 217.8 | skipped | 115.0 / 217.8 | 2.36 | 2.59 | 2.27 | **FAIL** |
| 80% observed | 1000 | 123.2 / 216.6 | 360.7 | 341.7 / 429.8 | 37.6 / 146.9 | 379.3 / 576.7 | 3.08 | 2.93 | 2.96 | **FAIL** |
| 80% observed | 10000 | 41.3 / 43.5 | 50.3 | 46.9 / 48.3 | 33.4 / 37.1 | 80.4 / 85.4 | 1.94 | 1.22 | 1.93 | ok |
| all observed | 100 | 52.6 / 160.9 | 349.0 | 614.4 / 635.0 | 36.5 / 146.4 | 650.9 / 781.4 | 12.37 | 6.63 | 12.39 | **FAIL** |
| all observed | 1000 | 117.6 / 216.3 | 356.8 | 339.9 / 460.3 | 43.2 / 146.3 | 383.1 / 606.7 | 3.26 | 3.03 | 2.44 | **FAIL** |
| all observed | 10000 | 39.6 / 42.4 | 50.4 | 47.4 / 54.7 | 38.7 / 41.5 | 86.1 / 96.3 | 2.17 | 1.27 | 2.08 | **FAIL** |
| all observed, then some resolved | 100 | 71.2 / 161.3 | 109.5 | 105.4 / 209.8 | skipped | 105.4 / 209.8 | 1.48 | 1.54 | 0.66 | ok |
| all observed, then some resolved | 1000 | 133.0 / 224.1 | 361.6 | 421.8 / 431.2 | 37.0 / 37.9 | 458.8 / 469.1 | 3.45 | 2.72 | 2.35 | **FAIL** |
| all observed, then some resolved | 10000 | 40.3 / 44.5 | 51.6 | 47.9 / 49.8 | 32.9 / 33.8 | 80.8 / 83.6 | 2.01 | 1.28 | 1.95 | **FAIL** |

**S2**

| state | n | current med / max | hybrid 1q med | stage 1 med / max | stage 2 med / max | two-stage med / max | ratio | hybrid 1q ratio | ratio with index | verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| no incidents observed | 100 | 100.3 / 165.3 | 147.5 | 118.3 / 178.3 | skipped | 118.3 / 178.3 | 1.18 | 1.47 | 0.85 | ok |
| no incidents observed | 1000 | 206.0 / 255.2 | 247.8 | 189.2 / 248.1 | skipped | 189.2 / 248.1 | 0.92 | 1.20 | 0.92 | ok |
| no incidents observed | 10000 | 149.9 / 164.3 | 145.2 | 124.2 / 151.0 | skipped | 124.2 / 151.0 | 0.83 | 0.97 | 1.03 | ok |
| 80% observed | 100 | 106.4 / 179.3 | 205.3 | 203.4 / 217.5 | skipped | 203.4 / 217.5 | 1.91 | 1.93 | 1.64 | ok |
| 80% observed | 1000 | 180.8 / 245.5 | 587.7 | 536.2 / 577.1 | skipped | 536.2 / 577.1 | 2.97 | 3.25 | 2.16 | **FAIL** |
| 80% observed | 10000 | 114.1 / 148.6 | 121.6 | 156.8 / 216.8 | 82.6 / 154.5 | 239.4 / 371.3 | 2.10 | 1.07 | 2.38 | **FAIL** |
| all observed | 100 | 114.5 / 187.7 | 1207.9 | 1141.2 / 1305.7 | 40.2 / 44.6 | 1181.4 / 1350.3 | 10.32 | 10.55 | 8.65 | **FAIL** |
| all observed | 1000 | 180.8 / 244.9 | 1132.3 | 1086.1 / 1241.3 | 42.8 / 44.4 | 1128.9 / 1285.6 | 6.24 | 6.26 | 4.53 | **FAIL** |
| all observed | 10000 | 146.6 / 172.3 | 134.9 | 167.2 / 199.2 | 151.3 / 160.8 | 318.5 / 360.0 | 2.17 | 0.92 | 2.75 | **FAIL** |
| all observed, then some resolved | 100 | 101.2 / 172.9 | 255.8 | 227.9 / 259.0 | skipped | 227.9 / 259.0 | 2.25 | 2.53 | 1.27 | **FAIL** |
| all observed, then some resolved | 1000 | 189.3 / 245.0 | 1084.1 | 1008.0 / 1046.3 | 43.7 / 133.8 | 1051.7 / 1180.1 | 5.56 | 5.73 | 5.93 | **FAIL** |
| all observed, then some resolved | 10000 | 144.3 / 149.5 | 153.1 | 191.0 / 211.1 | 92.5 / 158.9 | 283.5 / 370.0 | 1.96 | 1.06 | 2.93 | ok |

**S3**

| state | n | current med / max | hybrid 1q med | stage 1 med / max | stage 2 med / max | two-stage med / max | ratio | hybrid 1q ratio | ratio with index | verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| no incidents observed | 100 | 230.1 / 269.0 | 344.2 | 235.6 / 360.3 | skipped | 235.6 / 360.3 | 1.02 | 1.50 | 1.06 | ok |
| no incidents observed | 1000 | 291.9 / 332.7 | 440.7 | 318.0 / 381.8 | skipped | 318.0 / 381.8 | 1.09 | 1.51 | 0.98 | ok |
| no incidents observed | 10000 | 1200.2 / 1265.1 | 1307.2 | 1282.3 / 1334.0 | skipped | 1282.3 / 1334.0 | 1.07 | 1.09 | 1.04 | ok |
| 80% observed | 100 | 202.9 / 350.1 | 428.1 | 346.7 / 578.2 | skipped | 346.7 / 578.2 | 1.71 | 2.11 | 1.98 | ok |
| 80% observed | 1000 | 299.4 / 333.1 | 803.4 | 738.0 / 775.8 | skipped | 738.0 / 775.8 | 2.46 | 2.68 | 2.25 | **FAIL** |
| 80% observed | 10000 | 1130.8 / 1430.2 | 3890.2 | 3805.2 / 4141.3 | 91.3 / 104.2 | 3896.5 / 4245.5 | 3.45 | 3.44 | 3.39 | **FAIL** |
| all observed | 100 | 235.4 / 253.1 | 4079.8 | 7562.5 / 7804.7 | 67.5 / 148.8 | 7630.0 / 7953.5 | 32.41 | 17.33 | 33.40 | **FAIL** |
| all observed | 1000 | 307.9 / 329.0 | 4123.3 | 7631.7 / 7717.2 | 89.2 / 107.5 | 7720.9 / 7824.7 | 25.08 | 13.39 | 23.57 | **FAIL** |
| all observed | 10000 | 1138.3 / 1200.0 | 3878.0 | 3757.4 / 3873.2 | 222.7 / 231.9 | 3980.2 / 4105.1 | 3.50 | 3.41 | 3.16 | **FAIL** |
| all observed, then some resolved | 100 | 229.3 / 475.7 | 901.0 | 935.6 / 967.2 | skipped | 935.6 / 967.2 | 4.08 | 3.93 | 4.26 | **FAIL** |
| all observed, then some resolved | 1000 | 329.9 / 353.1 | 4291.5 | 7787.9 / 8556.6 | 70.3 / 150.1 | 7858.2 / 8706.7 | 23.82 | 13.01 | 26.02 | **FAIL** |
| all observed, then some resolved | 10000 | 1149.0 / 1369.9 | 3946.6 | 3817.5 / 3899.3 | 199.5 / 221.1 | 4017.1 / 4120.4 | 3.50 | 3.43 | 3.16 | **FAIL** |

### 4.3 Equivalence and accounting (MEASURED)

For every detector, size, state and limit: unbounded two-stage result set equals the current query's set; the two-stage sequence equals the CP664 hybrid's sequence exactly (unbounded and as the n+1 prefix); duplicates 0; row count equals min(n+1, total); overflow flag equals the current query's overflow (`more than n rows exist`).

| Detector | cells checked | all equivalent | duplicates found |
|---|---|---|---|
| LEDGER_WITHOUT_EVENT | 36 | true | 0 |
| AMOUNT_MISMATCH | 36 | true | 0 |

## 5. Query-plan evidence

Plan features of the last of the 7 runs per variant (every plan is in `cp666-plans.json`). Selected cells that explain the verdicts:

| Cell | detector/limit | variant | median ms | rows scanned | shared hit | shared read | temp blocks r/w | sort | seq scans | index scans |
|---|---|---|---|---|---|---|---|---|---|---|
| S3 no incidents observed | LWE n=100 | current | 12.1 | 3063 | 6312 | 0 | 0/0 | -  | - | idx_wallet_transactions_created/idx_payment_events_external_identity |
| S3 no incidents observed | LWE n=100 | hybrid 1q | 476.9 | 1105913 | 12721 | 8065 | 7659/7712 | top-N heapsort 37 Memory | wallet_transactions/payment_events/deposit_incidents | - |
| S3 no incidents observed | LWE n=100 | stage 1 | 12.5 | 3063 | 6312 | 0 | 0/0 | -  | deposit_incidents | idx_wallet_transactions_created/idx_payment_events_external_identity |
| S3 80% observed | LWE n=100 | current | 10.9 | 3063 | 6312 | 0 | 0/0 | -  | - | idx_wallet_transactions_created/idx_payment_events_external_identity |
| S3 80% observed | LWE n=100 | hybrid 1q | 483.1 | 1137913 | 161899 | 10889 | 7659/7712 | top-N heapsort 41 Memory | wallet_transactions/payment_events | idx_deposit_incidents_live |
| S3 80% observed | LWE n=100 | stage 1 | 116.7 | 27945 | 58695 | 15 | 0/0 | -  | - | idx_wallet_transactions_created/idx_payment_events_external_identity/idx_deposit_incidents_live |
| S3 all observed | LWE n=100 | current | 11.2 | 3063 | 6308 | 4 | 0/0 | -  | - | idx_wallet_transactions_created/idx_payment_events_external_identity |
| S3 all observed | LWE n=100 | hybrid 1q | 497.2 | 1145913 | 168898 | 11890 | 7658/7724 | top-N heapsort 48 Memory | wallet_transactions/payment_events | idx_deposit_incidents_live |
| S3 all observed | LWE n=100 | stage 1 | 1912.7 | 1050520 | 2212283 | 592 | 0/0 | -  | - | idx_wallet_transactions_created/idx_payment_events_external_identity/idx_deposit_incidents_live |
| S3 all observed | LWE n=100 | stage 2 | 145.2 | 40102 | 2422 | 507 | 0/0 | - ; quicksort 3099 Memory | - | idx_deposit_incidents_subject_ledger/wallet_transactions_pkey/idx_payment_events_external_identity |
| S3 all observed | LWE n=10000 | current | 426.7 | 1105913 | 12787 | 7999 | 7659/7712 | quicksort 1305 Memory | wallet_transactions/payment_events | - |
| S3 all observed | LWE n=10000 | hybrid 1q | 531.2 | 1145913 | 172887 | 7901 | 7659/7712 | quicksort 2288 Memory | wallet_transactions/payment_events | idx_deposit_incidents_live |
| S3 all observed | LWE n=10000 | stage 1 | 511.8 | 1145913 | 133132 | 7659 | 7656/7700 | quicksort 25 Memory | wallet_transactions/payment_events | idx_deposit_incidents_live |
| S3 all observed | LWE n=10000 | stage 2 | 202.6 | 572120 | 131419 | 244 | 0/0 | quicksort 2173 Memory | wallet_transactions | idx_deposit_incidents_subject_ledger/idx_payment_events_external_identity |
| S3 all observed | AMM n=100 | current | 235.4 | 575275 | 6956 | 9792 | 1361/4774 | - ; external merge 16016 Disk | payment_events | idx_wallet_transactions_external_identity |
| S3 all observed | AMM n=100 | hybrid 1q | 4079.8 | 1253895 | 1881994 | 18588 | 12411/12468 | - ; external merge 12256 Disk | payment_events/deposit_incidents | idx_wallet_transactions_external_identity |
| S3 all observed | AMM n=100 | stage 1 | 7562.5 | 1095393 | 3441860 | 9455 | 4760/4774 | - ; external merge 16120 Disk | payment_events | idx_deposit_incidents_live/idx_wallet_transactions_external_identity |
| S3 all observed | AMM n=100 | stage 2 | 67.5 | 200203 | 821 | 8991 | 0/0 | - ; quicksort 2919 Memory | deposit_incidents | payment_events_pkey/idx_wallet_transactions_external_identity |
| S3 80% observed | AMM n=10000 | current | 1130.8 | 714301 | 512004 | 9709 | 1728/4774 | - ; external merge 14216 Disk | payment_events | idx_wallet_transactions_external_identity |
| S3 80% observed | AMM n=10000 | hybrid 1q | 3890.2 | 1233595 | 1922073 | 16374 | 4602/4826 | - ; external merge 13088 Disk | payment_events/deposit_incidents | idx_wallet_transactions_external_identity |
| S3 80% observed | AMM n=10000 | stage 1 | 3805.2 | 1231553 | 1914440 | 15999 | 4468/4480 | - ; external merge 12088 Disk | payment_events/deposit_incidents | idx_wallet_transactions_external_identity |
| S3 80% observed | AMM n=10000 | stage 2 | 91.3 | 164005 | 15406 | 7871 | 0/0 | - ; quicksort 1926 Memory | deposit_incidents | payment_events_pkey/idx_wallet_transactions_external_identity |

### 5.1 LEDGER_WITHOUT_EVENT: can stage 1 keep the early exit? (MEASURED)

- **Yes, while unseen findings are plentiful.** With nothing observed, stage 1 keeps the current plan (ordered scan of `idx_wallet_transactions_created` with an anti-join probe, 3063 rows scanned, 12.5 ms against 12.1 ms current, ratio 1.04x; the extra incident probe is a seq scan of an empty table).
- **It degrades as findings are observed.** At 80% observed and n=100 stage 1 still exits early but needs about 5x more rows (27945 scanned, 116.7 ms against 10.9 ms, ratio 10.75x), because only about one anomaly in five is unseen.
- **When everything is observed there is no early exit to keep.** Stage 1 must walk every candidate to prove that no unseen anomaly exists: 1050520 rows scanned, 2212283 buffer hits, 1912.7 ms (current 11.2 ms), two-stage total 2057.8 ms = **183.8x**. The planner also chose the early-exit plan (ordered index walk with per-row probes) because it cannot know every anomaly is observed; that walk is about 4x slower than a hash-join full scan (497.2 ms for the single hybrid). Even the ideal full-scan plan (about 497 ms) would be about 44x the current query, so a better plan choice cannot rescue this cell.
- **Stage 2 is cheap and not the problem:** 145.2 ms at the largest size without an index; with the scratch index it scans about 200 rows (`cp666_obs` index scan, Memoize) - see the "ratio with index" columns, which did not change the verdict.
- **Structural conclusion (INFERENCE supported by these measurements):** to prove that no unseen anomaly exists, any correct query must examine every ledger row, whereas the current query stops after about `n` anomalies. So a per-sweep guarantee of "unseen findings first" cannot meet a 2x bound at small n in the all-observed state without extra state (a watermark, a persisted unseen set) or a changed guarantee.

### 5.2 AMOUNT_MISMATCH: why the two-stage fails (MEASURED)

- The current plan has no early exit (it computes every anomaly: sequential scan of `payment_events`, nested loop into the ledger, sort with an external merge on disk): 235.4 ms at n=100 and 1138.3 ms at n=10,000 at the largest size.
- Stage 1 (the current query plus the incident anti-join) touched 3441860 shared buffers and took **7562.5 ms** at n=100 when everything is observed (235.4 ms current), 3805.2 ms at n=10,000 with 80% observed. The plan shows `idx_deposit_incidents_live` being probed for roughly the whole joined set (1095393 rows scanned), which suggests the anti-join ran before the amount filter (INFERENCE from the plan, not isolated).
- Stage 2 is cheap (67.5 ms at n=100, 222.7 ms at n=10,000 at the largest size). With the scratch index it uses an index scan on `cp666_obs` and scans a few hundred rows.
- **At the smaller sizes the same query nearly passes** (S1 at n=10,000: 2.17x), so the failure is plan- and size-dependent. Because AMOUNT_MISMATCH has no early exit to lose, a formulation that narrows to the anomaly set before probing incidents (section 2.3) is plausible. **It was not measured, so AMOUNT_MISMATCH is not proven either way.**

## 6. Index candidate and write cost (MEASURED, scratch only)

Index tested: `CREATE INDEX cp666_obs ON deposit_incidents (incident_type, last_observed_at) WHERE status <> 'RESOLVED'`.

- It makes stage 2 O(limit) (index scan, a few hundred rows) but changed no verdict: LWE worst 178.00x (was 183.75x), AMM worst 33.40x (was 32.41x), because stage 1 dominates.
- Write cost on the observation UPDATE (S2, all observed, 5000 rows in a rolled-back transaction, 3 runs each): with index median 366 ms (375, 358, 366), without 330 ms (314, 330, 344) - about 11% more. Three runs per case: indicative only.
- **Recommendation:** do not propose this index on this evidence; it helps a part that is not the bottleneck.

## 7. Workstream C - poison findings

### 7.1 What was confirmed and where it can occur
- CP665 showed (MEASURED, PostgreSQL) that identifiers JavaScript treats as blank (empty, whitespace, NBSP, em space, BOM) are storable in the ledger, are returned as DOUBLE_CREDIT groups, and are refused by the incident store as `INVALID_FINDING`.
- **Reachability (FACT + INFERENCE):** a DOUBLE_CREDIT group needs two ledger rows with the same (provider, external id). The unique partial index `idx_wallet_transactions_external_identity` (migration 007) prevents that while it exists, so this poison is **latent** in production. The other detectors do not use provider or external id in their keys, so blank identifiers do not make their findings refusable.

### 7.2 Blank-value classification: PostgreSQL versus JavaScript (MEASURED)
A PostgreSQL regular expression marking a value as JavaScript-blank (empty, or only characters that `String.prototype.trim()` removes) was compared with JavaScript for **every BMP code point** (63487 non-surrogate code points): PostgreSQL 25 blank, JavaScript 25 blank, differences in either direction: **0**; empty string matches: true; 9 multi-character checks all equal. Regex: `^[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*$`.

### 7.3 Rank-last, never exclude (MEASURED for DOUBLE_CREDIT)
```sql
ORDER BY (g.provider ~ '<blank regex>' OR g.external_id ~ '<blank regex>') ASC, g.provider ASC, g.external_id ASC
```
11 duplicate groups (6 refused-class): the result set equals the current query's set (true), valid groups come first and refused-class groups last (true), and a 4-row window contains only valid groups (true). Nothing is dropped; the classification affects order only, so a regex mismatch could only mis-rank, never hide.

### 7.3b Window protection under persistence failure (MEASURED simulation)
A scratch-only trigger made the incident insert fail with a class-22 error for the oldest P findings (the store counts these as skipped/refused). n=100, 30 rounds, 10 new findings per round, backlog 1500. "Single" = oldest-first unseen window; "dual" = half oldest-first and half newest-first (de-duplicated), then observed findings.

| Scenario | strategy | poison P | backlog observed (of 1,500) | non-poison backlog still unobserved | arrivals observed (of 300) | skipped (refused) total | poison in window per round |
|---|---|---|---|---|---|---|---|
| pa | single | 0 | 1500 | 0 | 290 | 0 | 0 -> 0 |
| pb | single | 50 | 1450 | 0 | 50 | 1500 | 50 -> 50 |
| pc | single | 200 | 0 | 1300 | 0 | 3000 | 100 -> 100 |
| pd | dual | 200 | 1180 | 120 | 290 | 1530 | 51 -> 51 |
| pe | dual | 50 | 1210 | 240 | 290 | 1500 | 50 -> 50 |
| pf | dual | 0 | 1500 | 0 | 290 | 0 | 0 -> 0 |

**MEASURED:**
- With P >= n (pc, P=200 >= n=100), the single oldest-first window **stalls completely**: 0 of 1500 backlog and 0 of 300 arrivals observed; every sweep returns only poison, and the observed findings (stage 2) are never even reached.
- The dual window keeps making progress in the same scenario (pd): 1180 backlog and 290 of 300 arrivals observed after 30 rounds, with 120 non-poison backlog findings still pending (still draining, not stalled).
- **Trade-off:** with P < n the dual window drains the older backlog about half as fast (pe: 1210 versus pb: 1450 backlog observed) but serves new findings promptly (290 versus 50 of 300), because half the window starts from the newest finding. With no poison the dual window ends at the same coverage as the single window (pf versus pa: 1500/1500 backlog, 290/290 arrivals).
- Poison findings are visible in every scenario: they are counted as skipped on every sweep (`skippedTotal`), never dropped, and the sweep's existing accounting keeps the run from being CLEAN (stored 0 and skipped > 0 gives NOTHING_STORED).

### 7.4 Recommended poison handling (design; nothing implemented)
1. **Visibility (no schema):** report per-detector refused/skipped counts in the run summary and alert on `(skipped + failed) / n`. Caveat (FACT from `batchStatus`): when other findings were stored, `skipped` does not change the outcome (FINDINGS_RECORDED), so the count must be a separate, explicit summary field and alert input.
2. **Rank-last for known refusal classes** (section 7.3), using the verified regex; never excluded; mis-ranking is harmless.
3. **Dual-direction unseen window** when the fairness redesign is adopted, to bound the damage of unknown poison (P >= n). Its cost is slower draining of old backlog; the half split is a parameter that needs an owner decision. Because it adds a second ordered scan, its query cost must be included in whichever formulation is approved.
4. **Durable attempt memory** (a small table keyed by finding key with attempts and last attempt time, ordering failing findings behind others) is the complete solution but **needs a migration and separate approval**; it is not required unless alerts show poison approaching n.

### 7.5 Concurrent sweeps (MEASURED simulation)

| Sweeps per round | backlog observed at rounds 1 / 5 / 10 / 15 / 30 | arrivals observed | record attempts | duplicate live keys | observation count sum |
|---|---|---|---|---|---|
| 1 | 100 / 500 / 1000 / 1500 / 1500 | 290 | 3000 | 0 | 3000 |
| 2 | 167 / 567 / 1067 / 1500 / 1500 | 290 | 6000 | 0 | 6000 |

Two simultaneous sweeps produced **no duplicate live keys** (the store's unique indexes arbitrate) and reached the same coverage, but recorded each finding twice per round, so observation counts double (known semantics: counts are observations, not intervals). Coverage speed did not improve materially.

## 8. Edge cases requested (status)

| Edge case | Status |
|---|---|
| No previously observed incidents | MEASURED: stage 1 keeps the early exit (LWE ratio 1.04-1.10x at n=100 across sizes); all cells pass |
| All findings previously observed | MEASURED: fails for LWE (43x to 184x at n=100) and for AMM stage 1 as formulated |
| Partially observed backlog | MEASURED: LWE fails at n=100 (5x to 11x); AMM fails at some cells |
| Resolved incidents | MEASURED (state "resolved"): resolved findings look unseen and are found by stage 1; same failure pattern as the all-observed state |
| Duplicate keys | MEASURED: 0 duplicates in every equivalence check and in all simulations; unique live-key index holds |
| Findings that fail persistence | MEASURED in the simulation (section 7.3b) |
| Concurrent sweeps | MEASURED in the simulation (section 7.5) |
| Backlog larger than the cap | MEASURED: every size/limit with anomalies far above n; overflow flag matches the current query in all cells |
| False CLEAN on incomplete detection | Not changed by these queries; the overflow flag is preserved and the sweep's existing CLEAN assertions apply (existing tests, historical) |

## 9. Limitations

- Synthetic data, one default-configured machine; 7 runs per cell; run-to-run differences of 20-30% are within noise. Failures here are 2x to 180x, far outside it.
- Incidents were bulk-inserted (rows built by the real contract, so every CHECK holds); the "resolved" state resolves 1,000 per type through the real store.
- Only LEDGER_WITHOUT_EVENT and AMOUNT_MISMATCH were redesigned; the three passing detectors were not re-measured. DOUBLE_CREDIT and RETRY_EXHAUSTED hybrid timing remains unmeasured.
- The AMOUNT_MISMATCH materialized-candidate query (section 2.3) and any watermark/periodic-discovery design for LEDGER_WITHOUT_EVENT are **not measured**.
- Poison and concurrency results come from a small simulation (backlog 1,500), not from the large datasets.
- Plan choices depend on planner statistics; the LWE stage-1 plan in the all-observed state is an early-exit plan chosen on a wrong estimate - a different plan would be faster but still far above the 2x bound.

## 10. Decisions requiring owner approval (none taken here)

| # | Decision | Options | Notes |
|---|---|---|---|
| D1 | LEDGER_WITHOUT_EVENT fairness | (a) keep current ordering (starvation remains); (b) accept a different guarantee: full unseen discovery only every k-th sweep, cheap rotation otherwise (needs k and a latency bound); (c) a stateful watermark or persisted unseen set (needs schema, separate approval); (d) waive the 2x rule for this detector and accept about 500 ms per sweep at 560k events (CP665/CP666 MEASURED) | The 2x rule cannot be met by a stateless query in the all-observed state |
| D2 | AMOUNT_MISMATCH | Measure the materialized-candidate formulation (section 2.3) before deciding; keep current ordering until then | Only measurement can decide |
| D3 | Poison window | Adopt the dual-direction unseen window? Window split (half/half is an owner parameter) | Trade-off measured: promptness of new findings versus slower old-backlog drain |
| D4 | Poison alert threshold | Alert on `(skipped + failed) / n`; threshold owner-chosen | No schema |
| D5 | Durable attempt memory | Defer unless alerts show poison near n | Needs a migration and separate approval |
| D6 | Scratch observation index | Do not adopt on this evidence | Did not change any verdict; small write overhead |

## 11. Required next measurement (not a decision)

1. AMOUNT_MISMATCH: re-run the full cell matrix with the materialized-candidate stage 1 (section 2.3) and the existing stage 2, same acceptance rule.
2. LEDGER_WITHOUT_EVENT: if the owner prefers option D1(b), measure the cheap-rotation query (stage 2 plus a bounded recent-discovery stage) and the periodic full-discovery query separately, with the median taken over the realistic schedule.
3. Include the dual-direction window's second scan in the cost of whichever formulation is chosen.

## 12. Cleanup, identity and changes

- Dropped by the harness during or at the end of the run: `8ball_integration_640_1794647105773`, `8ball_integration_640_1794647157178`, `8ball_integration_640_1794647276344`, `8ball_integration_640_1794647545112`. Failed drops: none.
- Cluster listing at the end of the run: `8ball_integration_20348_1794640700398, 8ball_integration_20348_1794640700417, postgres, template0, template1`. Read-only identity guard after the run (console output supplied): PASS, same listing. All seven environment variables reported cleared.
- **Pre-existing, not created by CP666:** `8ball_integration_20348_1794640700398`, `8ball_integration_20348_1794640700417` were on the cluster before this run (leftovers of the CP663 attempt). They were not touched; their cleanup remains outstanding via the prepared `cp663-cleanup.mjs`.
- `git status --short`: **420 lines** (baseline 420); content **identical** to the CP661 baseline.
- **Repository files changed: none.** Scratchpad files created: `cp666-measure.mjs`, `cp666-run.ps1`, `cp666-make-report.mjs`, `cp666-results.json`, `cp666-plans.json` (224 raw plans), `cp666-run-log.txt` and this report.
- Nothing was implemented. The three passing detectors were not changed.