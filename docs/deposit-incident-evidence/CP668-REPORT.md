# CP668 - Deposit incident fairness policy and design contract - REPORT

## FINAL CLASSIFICATION: **READY FOR OWNER DECISIONS**

This checkpoint is READ-ONLY and made no database connection. It converts the CP663-CP667 evidence into (1) precise fairness definitions, (2) a policy comparison, (3) an owner decision register, and (4) an implementation contract.

**"Ready for owner decisions" does not mean ready for implementation.** CP667 found no design that meets the unchanged per-cell 2x rule for either detector; every path forward needs an owner decision (and some need migrations) before any implementation checkpoint can be authorized. Nothing was implemented, edited, indexed, migrated or wired.

Labels: **MEASURED** = from result files (synthetic data, one machine, full runs unless stated); **FACT** = read in repository source/migrations; **INFERENCE** = my reasoning, not tested; **DEFINITION/CONTRACT** = a normative statement of this document; **UNKNOWN**. Smoke (quick) runs are never used as evidence of full-scale behavior.

---

## 1. Evidence baseline

### 1.1 CP667 full-run results (preserved exactly; 36 cells = 3 sizes x 4 incident states x 3 limits per detector)

| Detector | Design | Cells over 2x | Worst ratio | Note |
|---|---|---|---|---|
| AMOUNT_MISMATCH | Plain two-stage (CP666) | 24/36 | 33.44x | |
| AMOUNT_MISMATCH | Materialized two-stage | 16/36 | 5.50x | |
| AMOUNT_MISMATCH | Materialized hybrid | 14/36 | 4.96x | loses the parallel plan |
| AMOUNT_MISMATCH | Rotation | 0/36 | 1.07x | **discovers no unseen findings** |
| LEDGER_WITHOUT_EVENT | Plain two-stage | 22/36 | 185.53x | |
| LEDGER_WITHOUT_EVENT | Materialized two-stage | 26/36 | 68.42x | |
| LEDGER_WITHOUT_EVENT | Materialized hybrid | 16/36 | 63.22x | |
| LEDGER_WITHOUT_EVENT | CP664 hybrid | 16/36 | 47.71x | |
| LEDGER_WITHOUT_EVENT | Dual-direction window | 30/36 | 755.97x | |
| LEDGER_WITHOUT_EVENT | Rotation, no index | 9/36 | 7.68x | |
| LEDGER_WITHOUT_EVENT | Rotation with scratch index | 3/36 | 4.14x | 3 failures all at the smallest dataset, n=100, where the planner ignored the index |
| LEDGER_WITHOUT_EVENT | Watermark alone | not a pass/fail design | - | MEASURED: misses scattered unseen findings (e.g. 8,000 of 8,000 at the largest size, 80% observed) |

### 1.2 Other evidence carried forward
- **Equivalence (MEASURED, CP665-CP667):** the SQL incident key equals the JavaScript key for all seven detectors (Gate A, zero mismatches); every query variant returned the reference order with no duplicates and consistent overflow flags.
- **Starvation (MEASURED, CP663, CP666, CP667):** the current ordering returns the same oldest n findings every sweep; with a backlog above n, 0 of 300-520 new findings were ever observed in the simulations.
- **Poison (MEASURED, CP665-CP667):** blank-after-trim identifiers are storable in the ledger, are detected as DOUBLE_CREDIT groups, and are refused by the store; this is **latent in production** while the unique ledger index prevents duplicate pairs (FACT, migration 007). A 100%-oldest window stalls completely when poison fills it; every dual split keeps progressing. The 25% oldest / 75% newest split performed best in the tested simulation; **old-backlog latency under that split is unmeasured**.
- **Index (MEASURED, CP666/CP667):** a scratch observation index makes rotation O(limit) at the two larger sizes; its write cost was about +11% on the observation update in CP666 (3 runs, noisy).
- **Unchanged, unmeasured:** hybrid timing for DOUBLE_CREDIT and RETRY_EXHAUSTED; the deployment topology and coordination decision (CP658, UNKNOWN).

## 2. Fairness guarantees - definitions

**Vocabulary (DEFINITION).** A *sweep* is one detection-and-recording run. A *window* is the set of at most `n` findings a detector hands to the recorder in one sweep (the detector fetches `n+1` to detect overflow). A finding is *unseen* if it has no live incident (or discrepancy) and *observed* if it has one. A finding is *recorded* in a sweep when the store returns success for it. A sweep *performs discovery* only if it examines every candidate that could be unseen (i.e., it can prove that no unseen finding was left out); a sweep that only revisits observed findings is a *rotation sweep* and performs no discovery. **Rotation is not discovery.**

### A. New-anomaly discovery latency

**DEFINITION.** For a finding f that becomes detectable at sweep s0, `DL(f)` = (the first sweep at which f is recorded) - s0, counted in sweeps; wall-clock = DL x the real sweep interval (the owner supplies the interval; CP667 used 5 minutes only as an assumption for conversion).

| Design | What is guaranteed | What is NOT guaranteed |
|---|---|---|
| Current ordering | f is recorded only if it is among the first n unseen-or-observed anomalies in source order | Any bound: DL is **unbounded** (infinite while the backlog stays at or above n); MEASURED 0 of 300-520 arrivals ever recorded |
| Periodic discovery (every k-th sweep) | If a discovery pass processes oldest unseen first, f is recorded within `k x ceil((older unseen findings + 1) / n_d)` sweeps of becoming detectable, where `n_d` is the discovery window size | A delay under k sweeps; any delay bound when poison occupies the oldest unseen slots (see C); a bound that does not grow with the backlog |
| Persistent cursor/watermark | f is examined when the cursor reaches its position; if every finding has a `created_at` newer than every already-examined finding (an *append-only ordering assumption*), DL <= 1 sweep | Discovery of findings **older than the cursor** (gaps from failures, poison, interrupted sweeps, late events, resolved-and-recurring conditions) unless a separate gap-repair pass exists. The assumption is **unproven**; MEASURED counter-example: 8,000/8,000 unseen findings were older than the watermark |
| Rotation of observed findings | Nothing about unseen findings | **Any** discovery. A rotation sweep must not be described or reported as having checked for new findings |
| Dual-direction window | The newest unseen findings are examined every sweep (the newest-first share), so arrivals have DL = 1 sweep while the newest-first share is not saturated; MEASURED median 1 sweep | A bound for the **oldest non-poison backlog**, which is reached last at the oldest-first rate only; the dual-window query itself failed the 2x rule (30/36 cells) |

### B. Existing-backlog revisit latency

**DEFINITION.** For an observed live finding f, `RL(f)` = sweeps between two consecutive observations of f.

| Design | Guaranteed | Not guaranteed |
|---|---|---|
| Current ordering | Only findings in the first n are re-observed every sweep | Revisit of any other finding |
| Periodic discovery with rotation sweeps | On rotation sweeps, observed findings are revisited in least-recently-observed order: `RL <= ceil(L / n_r)` sweeps where L = live observed findings, n_r = rotation window, if rotation sweeps are the only revisit path and persistence succeeds | A revisit bound that holds when discovery sweeps consume part of the window or when poison occupies slots |
| Hybrid single query (CP664) | Unseen first, then least recently observed within the same window | The 2x cost bound (failed) |
| Cursor/watermark | Nothing about revisits unless combined with rotation | Revisit of observed findings |

### C. Poison-finding behavior

**DEFINITION.** A *poison finding* is one the detector returns every sweep that the store refuses (class 22/23 data errors, `screenFinding` refusal) or repeatedly fails to persist. Requirements for every design (CONTRACT): a poison finding is **never dropped, never hidden, and never converts the run into CLEAN**; it is counted as skipped/failed on every sweep and remains visible; it must not make `DL(f) = infinity` for any *valid* finding f when the number of poison findings P is below the window (P < n_w), and the design must state its behavior when P >= n_w.
- Current ordering and 100%-oldest windows: **stall completely when P >= n_w** (MEASURED: 0 of 1,300 backlog, 0 of 300 arrivals).
- Dual windows: keep progressing at (newest-first share) per sweep (MEASURED).
- Not guaranteed by any measured design: elimination of the repeated skips (that needs durable attempt memory, which needs a migration and is deferred).

### D. Repeated observations across concurrent sweeps

**DEFINITION/FACT.** `observation_count` counts observations, not distinct intervals; two overlapping sweeps that return the same finding each record an observation. **Guaranteed (MEASURED, store tests + CP657.4 + CP667 simulation):** no duplicate live incident for a key (unique live index), counters never decrease, `last_observed_at` never moves backwards (CP657.5), and coverage with two concurrent sweeps was not worse than with one. **Not guaranteed:** that work is not duplicated (it is: record attempts and observation counts doubled), nor that two instances do not run the same discovery pass. Coordination remains **blocked on the CP658 deployment facts**.

### E. Overflow and incomplete detection

**CONTRACT (normative).**
1. Detector overflow (`DETECTION_CAP`: more than n rows exist) and processing truncation (`MAX_FINDINGS` / `TIME_BUDGET`) remain separate, explicit facts and always make the sweep INCOMPLETE (existing contract).
2. **A rotation-only sweep did not perform discovery and therefore must never be reported as CLEAN, nor as a complete detection**, even when it returns zero findings. The run summary needs an explicit marker (for example a new detection outcome or flag meaning "discovery not performed in this sweep") and `incomplete = true`; this is a **new status requirement** that does not exist today.
3. A cursor/watermark sweep may report CLEAN only for the range it proved; CLEAN for the whole detector requires a completed full pass (cursor wrap or gap-repair).
4. Refused/skipped findings stay in the counters; any non-zero skipped count with nothing stored is NOTHING_STORED (existing), and a separate field must expose skipped counts when other findings were stored.

## 3. Policy comparison

Costs are MEASURED medians at the largest size (S3, ~574,000 payment events, 200,000 incidents), all findings observed, current query for comparison. The cadence used for wall-clock conversion is an **assumption of 5 minutes**.

### 3.0 Measured query costs - LEDGER_WITHOUT_EVENT

| n | current ms | rotation ms (no index / with scratch index) | discovery pass materialized ms | discovery pass plain ms | CP664 hybrid ms | materialized hybrid ms |
|---|---|---|---|---|---|---|
| 100 | 11 | 85 / 1 | 758 | 2056 | 519 | 701 |
| 1000 | 193 | 210 / 205 | 777 | 2162 | 517 | 615 |
| 10000 | 408 | 229 / 198 | 879 | 727 | 615 | 641 |

### 3.0 Measured query costs - AMOUNT_MISMATCH

| n | current ms | rotation ms (no index / with scratch index) | discovery pass materialized ms | discovery pass plain ms | CP664 hybrid ms | materialized hybrid ms |
|---|---|---|---|---|---|---|
| 100 | 234 | 76 / 2 | 1289 | 7831 | 4185 | 1161 |
| 1000 | 354 | 98 / 65 | 1225 | 8430 | 4486 | 1262 |
| 10000 | 1155 | 232 / 149 | 1278 | 4196 | 4063 | 1117 |

| Design | Query cost | Total sweep cost | Discovery delay | Backlog revisit delay | Poison behavior | Index / schema | Concurrency | Restart | Failure modes |
|---|---|---|---|---|---|---|---|---|---|
| 1. Current ordering | MEASURED baseline | Baseline | Unbounded | None beyond first n | Stalls at P >= n | None | Duplicate work, no duplicate keys | Stateless (nothing to lose) | Starvation (MEASURED) |
| 2. Periodic unseen discovery | Rotation sweep passes (AMM 1.07x worst; LWE 7.68x worst without index, 4.14x with); **discovery pass fails** (LWE 68x materialized / 186x plain at n=100; AMM 5.5x) | Mean per sweep = (D + (k-1) R) / k (section 4); worst sweep = D | <= k x ceil(unseen / n_d) sweeps (MEASURED latency in 3.1) | Rotation bound ceil(L / n_r) (INFERENCE) | Poison stays in discovery windows; stalls them if P >= n_d | LWE rotation needs the observation index (migration) to pass at small n; none for AMM | Each instance needs the sweep counter; overlapping discovery duplicates work | Counter lost on restart: restart resets the schedule (INFERENCE) unless persisted | Wrong k/cadence; discovery never runs if the counter is stuck |
| 3. Persistent cursor/watermark | Cheap (MEASURED 0-1.5x of current for the watermark query) | Low | <= 1 sweep **only under the unproven append-only ordering assumption** | None | Poison older than the cursor is skipped past unless the cursor refuses to advance (design choice, unmeasured) | **Migration** (cursor table) | Needs a lease/serialized advance (CP658 blocked) | Persisted - survives restart | Cursor passes unrecorded findings; wraparound; gaps need repair; unmeasured as a whole |
| 4. Rotation of observed findings | Passes (see Design 2) | Low | **None** (rotation is not discovery) | ceil(L / n_r) (INFERENCE) | n/a | Index for LWE (migration) | Duplicate work | Stateless | Cannot be the only strategy; must never report CLEAN |
| 5. Dual-direction bounded window | LWE query 756x worst (30/36 fail) | High where findings are observed | Newest-first share: 1 sweep (MEASURED median 1); oldest backlog last | Observed fill only | Progresses when P >= n_w (MEASURED) | None | Same as current (no duplicate keys, MEASURED) | Stateless | Cost; FIFO for old backlog lost (delay unmeasured) |
| 6. Combined (rotation sweeps + periodic discovery whose window is dual-direction) | Rotation passes; discovery pass fails 2x | Mean depends on k | <= k sweeps for the newest findings; older backlog slower | Rotation bound | Poison-resistant while the newest-first share exists | Index (LWE) | As Designs 2 and 5 | Counter state needed | Complexity; correctness of schedule; two new status requirements |

### 3.1 Measured periodic-discovery latency (simulation, real store, n=50, backlog 400, 5 new findings per sweep)

| k | backlog drained at sweep | arrivals observed | latency median / max (sweeps) | estimated median / max at assumed cadence (min) |
|---|---|---|---|---|
| 1 | 8 | 155 / 160 | 1 / 8 | 5 / 40 |
| 2 | 15 | 190 / 200 | 2 / 16 | 10 / 80 |
| 5 | 36 | 250 / 320 | 25.5 / 40 | 128 / 200 |
| 10 | 71 | 150 / 520 | 75.5 / 80 | 378 / 400 |
| current ordering | never | 0 / 520 | never | never |

Latency includes draining the initial backlog oldest-first, which is why it grows faster than k. This is a small simulation; it demonstrates the shape, not production delays.

## 4. The performance-rule ambiguity

The accepted rule ("hybrid median <= 2x current median at the same dataset size and limit") can be read four ways. **This document does not choose one.** It states what each means and what CP667 measured under it.

| Interpretation | Definition | What CP667 data says |
|---|---|---|
| (a) Per-query, per-cell (the rule as applied in CP665-CP667) | Every query class, in every (size, state, limit) cell, must be <= 2x the current query | **No design passes.** Discovery queries fail for both detectors at small limits |
| (b) Per-sweep median | The median over a schedule of sweeps must be <= 2x | With discovery every k >= 2 sweeps, the median sweep is a rotation sweep: AMM passes (0/36 fail); LWE with the scratch index fails 3/36 (smallest size, n=100). Discovery sweeps are excluded from the median by construction, so they can be arbitrarily expensive |
| (c) Amortized mean | The mean cost over a discovery cycle must be <= 2x (computed below) | Depends on detector, size, n and k (table 4.1): for example LWE at the largest size and n=100 stays above 2x until about k=50, while AMM at the same cell passes from k=5; the larger the k, the longer the discovery delay |
| (d) Worst-case discovery-sweep latency | An absolute or relative ceiling on the single most expensive sweep | Largest size: LWE discovery pass about the figures in 3.0 (hundreds of milliseconds to about 2 s); a ratio to the current query is meaningless where the current query is ~11 ms |

### 4.1 Amortized mean (MEASURED medians, derived arithmetic; INFERENCE as a schedule)

mean ratio = (D + (k-1) x R) / (k x current), D = materialized two-stage discovery total, R = rotation (with scratch index for LWE; no index for AMM).

| Detector | size, n | k=2 | k=5 | k=10 | k=20 | k=50 |
|---|---|---|---|---|---|---|
| LWE | S2, n=100 | 8.05 | 3.28 | 1.69 | 0.90 | 0.42 |
| LWE | S2, n=1000 | 1.38 | 1.23 | 1.18 | 1.15 | 1.13 |
| LWE | S2, n=10000 | 1.86 | 1.32 | 1.15 | 1.06 | 1.00 |
| LWE | S3, n=100 | 34.26 | 13.77 | 6.94 | 3.52 | 1.47 |
| LWE | S3, n=1000 | 2.55 | 1.66 | 1.36 | 1.21 | 1.12 |
| LWE | S3, n=10000 | 1.32 | 0.82 | 0.65 | 0.57 | 0.52 |
| AMM | S2, n=100 | 0.99 | 0.53 | 0.37 | 0.29 | 0.25 |
| AMM | S2, n=1000 | 0.98 | 0.54 | 0.39 | 0.32 | 0.28 |
| AMM | S2, n=10000 | 2.66 | 1.70 | 1.38 | 1.22 | 1.13 |
| AMM | S3, n=100 | 2.91 | 1.36 | 0.84 | 0.58 | 0.43 |
| AMM | S3, n=1000 | 1.87 | 0.91 | 0.59 | 0.43 | 0.34 |
| AMM | S3, n=10000 | 0.65 | 0.38 | 0.29 | 0.25 | 0.22 |

Reading: values <= 2.00 satisfy interpretation (c) for that k; larger k means longer discovery delay (section 3.1). The conversion between k and delay requires the owner's real sweep interval.

**Recommendation (retention, not a choice):** keep the existing per-cell, per-query 2x gate (interpretation (a)) as the gate for implementation until the owner decides otherwise in writing (decision D3). Under (a) no implementation may start.

## 5. AMOUNT_MISMATCH follow-up: read-only measurement plan (not run)

**Goal:** find a formulation that isolates the anomaly set *without* losing the parallel execution plan that the current query uses (MEASURED in CP667: current is parallel with an external-merge sort; the MATERIALIZED CTE variants are not parallel and spill 8,000-10,000 temp blocks). **It is not assumed to pass.**

### 5.1 Candidate formulations to measure (all must keep the current select list, predicates, ordering and `LIMIT n+1` semantics)

```sql
-- F1: NOT MATERIALIZED CTE (allows the planner to parallelize the inner query)
WITH anomalies AS NOT MATERIALIZED (<AMM anomaly set: join + amount filter>)
SELECT ... FROM anomalies a LEFT JOIN deposit_incidents di ON <key> AND di.status <> 'RESOLVED'
ORDER BY di.last_observed_at ASC NULLS FIRST, a.created_at, a.id, a.ledger_id LIMIT $2;

-- F2: subquery fence (OFFSET 0) around the anomaly set, same outer join and order
SELECT ... FROM (<AMM anomaly set> OFFSET 0) a LEFT JOIN deposit_incidents di ON <key> AND di.status <> 'RESOLVED' ORDER BY ... LIMIT $2;

-- F3: LATERAL probe: current query's join feeding a lateral lookup of the live incident
SELECT ... FROM payment_events e JOIN wallet_transactions t ON ... CROSS JOIN LATERAL (SELECT di.last_observed_at FROM deposit_incidents di
   WHERE di.incident_key = <key of e.id> AND di.status <> 'RESOLVED') x  -- LEFT JOIN LATERAL ... ON true for unseen rows
ORDER BY x.last_observed_at ASC NULLS FIRST, e.created_at, e.id, t.id LIMIT $2;

-- F4: rotation sweep (stage 2) plus a discovery pass formulated as F1/F2 restricted to unseen (NOT EXISTS) -- measured separately
```

### 5.2 Correctness tests (every formulation, every size/state/limit)

1. Unbounded result set equals the current query's set (same ids).
2. Sequence equals the CP664 reference hybrid (single query) unbounded and as the n+1 prefix.
3. No duplicate event ids; overflow flag equals the current query's (`more than n exist`).
4. Key equivalence: every returned id matches its incident by the SQL key (re-use the Gate A construction); resolved incidents do not match (they must appear as unseen).
5. Deterministic: three consecutive executions on an unchanged database return identical sequences (tie-breakers included).

### 5.3 Performance tests

1. The same 36 cells as CP667 (sizes S1-S3, four states, n = 100, 1,000, 10,000), alternating current and candidate, 7 runs each; report median, minimum and maximum.
2. **Acceptance (unchanged):** candidate total median <= 2.0x current median in every cell; a single failing cell fails the formulation.
3. Plan checks (EXPLAIN (ANALYZE, BUFFERS)): record parallel workers launched, sort method and spill, temp blocks, buffers hit/read, rows scanned, and whether `deposit_incidents` is scanned sequentially or by the live index; a plan that is not parallel where the current one is must be flagged.
4. Plan stability: re-run after `ANALYZE` three times (the CP666 baseline showed the same plan shape varying 3x between runs); report the spread.
5. No indexes, no schema, no planner settings changes (the default planner settings used in CP663-CP667 stay in force).

## 6. Poison policy

### 6.1 Window splits (MEASURED simulation, n=100, 30 sweeps, backlog 1,500, 10 new per sweep)

| oldest share | poison P | backlog observed / non-poison | arrivals observed / 300 | arrival latency median (sweeps) | skipped total | duplicate live keys |
|---|---|---|---|---|---|---|
| 100% | 50 | 1450 / 1450 | 50 | 27 | 1500 | 0 |
| 75% | 50 | 1210 / 1450 | 290 | 1 | 1500 | 0 |
| 50% | 50 | 1210 / 1450 | 290 | 1 | 1500 | 0 |
| 25% | 50 | 1450 / 1450 | 290 | 1 | 972 | 0 |
| 100% | 200 | 0 / 1300 | 0 | never | 3000 | 0 |
| 75% | 200 | 430 / 1300 | 290 | 1 | 2280 | 0 |
| 50% | 200 | 1180 / 1300 | 290 | 1 | 1530 | 0 |
| 25% | 200 | 1300 / 1300 | 290 | 1 | 1410 | 0 |

(Poison below the window: P=50; at or above: P=200. The 25/75, 50/50 and 75/25 splits are the 25%, 50% and 75% rows.)

- 25% oldest / 75% newest drained the non-poison backlog fully in both poison cases and had the fewest repeated skips; 50% and 75% leave older backlog pending and (at P=200) waste more slots on poison; 100% oldest stalls.
- **Missing evidence:** per-finding time-to-first-observation for **old** backlog findings under each split. The simulation recorded only end-state coverage and arrival latency, so the delay a 25/75 split imposes on the oldest valid findings is unknown. **Required measurement:** record, per backlog finding, the sweep at which it is first observed; report p50, p95 and maximum in sweeps for splits 25/75, 50/50, 75/25 and 100/0, with P = 0, below and at/above the window, with and without concurrent sweeps.

### 6.2 Alert threshold methodology (no threshold invented)
1. In a non-production environment, run the sweep read-only against representative data and record, per sweep and per detector, the skipped count, the failed count, n and the quotient `(skipped + failed) / n`.
2. Characterize the baseline distribution over a stated number of sweeps (the owner chooses the observation period); a healthy system is expected to show zero (CP665/CP666: no refusals from schema-valid data).
3. Propose threshold candidates as a function of that baseline (for example a percentile of the baseline plus a margin, or any persistent non-zero value held for m consecutive sweeps); present them with their false-alarm and detection-delay trade-offs; **the owner approves the numbers**.
4. Separate signals: `skipped` (store refused: data-shaped) versus `failed` (store error: infrastructure-shaped), because their causes and responses differ (existing accounting).
5. Alert on *persistence* (same findings skipped across sweeps) only if a cheap way to know that exists; without durable memory the sweep cannot know which findings repeat - which is the argument for attempt memory if the quotient is sustained near the window size.

### 6.3 Durable attempt memory
**Deferred.** It needs a new table and a write per refused attempt. Revisit only if staging measurement shows a sustained skipped quotient approaching 1 (poison near the window) **or** old-backlog latency under every acceptable split is unacceptable. It requires its own migration approval.

## 7. Owner decision register

No decision below has been taken. "Technical input" is evidence or a trade-off, not a recommendation of the owner's policy.

| # | Decision | Options | Technical input (MEASURED unless marked) | Blocks |
|---|---|---|---|---|
| D1 | Maximum acceptable **unseen discovery delay** (sweeps or minutes) | A number tied to the real sweep interval | Periodic discovery: <= k x ceil(unseen/n_d) sweeps (INFERENCE); simulation latencies in 3.1; current ordering: unbounded | Choice of k, of Design 2/3/5 |
| D2 | Maximum acceptable **old-backlog revisit delay** | Sweeps/minutes | Rotation bound ceil(L/n_r) (INFERENCE); old-backlog latency under dual splits **unmeasured** | Rotation window, split |
| D3 | **Interpretation of the 2x rule** | (a) per query per cell; (b) per-sweep median; (c) amortized mean; (d) worst discovery-sweep ceiling | Section 4; under (a) nothing passes | **All implementation** |
| D4 | Is **periodic discovery** acceptable | Yes with k; no | It makes ordinary sweeps cheap and discovery sweeps expensive; needs a sweep counter and the new "discovery not performed" status | Design 2/6 |
| D5 | Is a **persisted cursor** and its migration acceptable | Yes; no | Watermark alone unsound (8,000/8,000 missed); needs gap repair, a serialized advance (CP658 blocked); unmeasured as a whole | Design 3 |
| D6 | Is a new **observation index** (and migration) acceptable | Yes; no | Makes LWE rotation pass at the two larger sizes; does not help discovery; ~+11% write cost in CP666 (3 runs, noisy); AMM rotation passes without it | LWE rotation |
| D7 | **Poison-resistant window split** | 25/75, 50/50, 75/25, or none | 25/75 best in simulation; old-backlog latency unmeasured; dual query cost failed 2x | Design 5/6 |
| D8 | **Poison alert threshold** | Method in 6.2; numbers from the owner | No production threshold exists or is proposed | Alerting |
| D9 | Any explicit **performance exception** | None; per detector; per sweep class | Costs in 3.0: e.g. LWE materialized hybrid at the largest size is hundreds of milliseconds per detector per sweep versus about 11 ms current at n=100 | Design 1/Exception |
| D10 | **Real sweep cadence and instance count** | Values | CP658: deployment topology UNKNOWN; coordination (lock vs lease) undecided | Wall-clock conversions, k, coordination |

## 8. Implementation contract

Implementation may begin only when **all** of the following hold and the owner has authorized the specific checkpoint in writing. Nothing here authorizes any of it.

### 8.1 Preconditions (process)
1. Owner decisions D1-D10 recorded, including the rule interpretation (D3).
2. The chosen design meets the chosen interpretation of the 2x rule in **every cell it applies to**, demonstrated by a measurement checkpoint with the stated method; no design is declared approved on smoke runs.
3. Any migration or index (cursor, observation index, attempt memory) separately approved, with rollback and compatibility reviewed.
4. Coordination approach chosen (CP658 facts available) if more than one instance can run.
5. Explicit operator-authorization design approved: the existing `RECONCILIATION_OPERATOR` seam; incident routes remain out of scope here.

### 8.2 Behavioral requirements (tests must prove each)
| # | Requirement | Test |
|---|---|---|
| R1 | Correctness and equivalence: the detector result set equals the current implementation's; order deterministic | equivalence matrix as in CP667 (sets, sequence, ties) |
| R2 | No duplicate live incidents; recurrence history preserved (RESOLVED immutable, successor occurrence chain, audit append-only) | existing store/schema suites unchanged plus concurrent-sweep test |
| R3 | No silent truncation: every window cap, overflow, processing limit and failure is reported with its own field | overflow/limit tests; summary fields |
| R4 | **Explicit incomplete status** whenever discovery was not performed (rotation-only sweep), on overflow, and on any failed detector | new status tests; a rotation-only sweep with zero findings is not CLEAN |
| R5 | **No false CLEAN** in any combination of failure, overflow, truncation, skipped findings, rotation-only or cursor-partial sweeps | exhaustive status-combination test (as P15/P17 style) |
| R6 | **No automatic resolution** when a finding disappears; observation never changes review status | existing store tests; a disappearance test |
| R7 | Bounded detection and persistence work: explicit limits, no defaults; two-phase budgets preserved | existing bounded-batch tests; no unbounded query added |
| R8 | Safe concurrent execution: concurrent sweeps create no duplicate keys and no lost counts; documented duplicate-work semantics | concurrency test (as CP667 simulation) on the scratch database |
| R9 | Poison findings visible, never dropped, window progress under P below the window; behavior at P >= window documented | poison simulation with the real store |
| R10 | Performance gate per the approved interpretation, with plans captured (parallelism, spill, buffers) and spread reported | measurement checkpoint, disposable cluster only |
| R11 | The three passing detectors and the discrepancy recorder are not changed | file hashes and existing suites |
| R12 | No production activation; no scheduler/route/alert wiring without separate approval | diff review; wiring tests |

### 8.3 Stop rules
- Stop if any equivalence, duplicate-key or false-CLEAN test fails.
- Stop if a design requires a schema change that has not been approved.
- Stop if the 2x gate (as interpreted) fails in any cell; do not average across detectors or cells to hide a failure.

## 9. Blockers and next checkpoint

**Blockers to any implementation checkpoint (all open):** no design passes the per-cell 2x rule (D3 unresolved); owner decisions D1-D10; deployment topology and coordination (CP658); the missing old-backlog latency evidence; the unmeasured non-materialized AMOUNT_MISMATCH formulation; any migration approvals.

**Exact next checkpoint (recommended): CP669 - measurement closure (disposable databases only, no implementation).** It requires the owner's explicit authorization and the usual hidden-password procedure. Scope:
1. AMOUNT_MISMATCH: measure formulations F1-F3 (section 5) at the full 36 cells; report plans and parallelism; apply the unchanged 2x gate.
2. Old-backlog latency: per-finding time-to-first-observation (p50, p95, max) for windows 100/0, 75/25, 50/50, 25/75, P = 0, below, at/above the window, single and concurrent sweeps.
3. Rotation + index crossover: sizes between S1 and S2 to find where the planner switches to the index plan (the three LWE failures).
4. Report which designs satisfy each interpretation (a)-(d) of the 2x rule with the new data, **without choosing one**.
In parallel (no engineering needed): the owner works through the decision register; the exact-name cleanup of the two old CP663 databases needs separate authorization.

## 10. Safety and repository integrity

- READ-ONLY: no database connection was made in CP668; no production access; no migration, schema, index, scheduler, route, alert or payment change; no repository file edited.
- The two old CP663 databases (`8ball_integration_20348_1794640700398`, `8ball_integration_20348_1794640700417`) were not touched.
- `git status --short`: **420 lines** (baseline 420); content **identical** to the CP661 baseline. Only scratchpad files were created (this report and its generator).
- All numbers in tables come from `cp667-results.json` (full run). No smoke result is used as evidence.