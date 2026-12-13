# CP670 Owner Decision Register and Architecture Selection (updated by CP671 and CP672; evidence paths updated by CP674)

**Classification: READY FOR OWNER REVIEW (D1-D9 OWNER APPROVED; D10 OPEN)**

READ-ONLY documentation. No database connection, no repository edit, no implementation. **CP672 reconciliation:** the earlier CP670 register wrongly marked D1-D10 as OPEN. The owner has stated (CP672) that D1-D9 were explicitly approved in the ChatGPT project decision process; they are recorded here as OWNER APPROVED with their exact scope and deferred numeric parameters. **D10 remains OPEN** (deployment topology unknown). Original approval texts and dates are not in this record and were not independently verified; no approval date is recorded. Approvals are not implementation approval: this document does not authorize implementation, migration, index, scheduler, route, alert, advisory lock, lease or production wiring.

Evidence labels: **M** measured, **D** derived from measured numbers, **P** query-plan observation, **S** simulation (real store, synthetic data), **I** inference, **U** unmeasured assumption or unknown.

## 1. Executive summary

- **No architecture is proven.** No design meets the unchanged per-cell 2x rule on both detectors, and the other interpretations are not established for the whole sweep (seven detectors plus store writes were not measured).
- **What the evidence supports:** the current ordering starves the backlog (M/S). Rotation passes AMM per-query (0/36) but is not discovery. A watermark alone is not exhaustive (M: 8,000 of 8,000 scattered unseen findings missed). Periodic discovery is the only measured family with a discovery bound, but discovery passes fail per-query for both detectors, and LWE fails even amortized at k=2, 5, 10 over all 36 cells. Window splits with at least half newest slots keep progressing when poison fills the window; 100% oldest stalls (S).
- **Proposed (NOT APPROVED):** periodic discovery plus rotation with split poison-resistant windows (families D + F), contingent on owner decisions D1, D3, D4, D7 and D10 and on an LWE solution that does not exist yet (section 5).
- **Owner decisions recorded (CP672):** D1-D9 OWNER APPROVED with their exact scope (see the table in section 7). Numeric parameters deferred by the owner stay deferred: D1 maximum delay, D2 maximum revisit delay, D4 frequency, D8 alert threshold. D3 (binding per-query, per-cell <=2x, no averaging) and D9 (strict no exceptions to D3) are recorded separately.
- **Open decision:** D10 (deployment topology). The D10 questionnaire is in section 3.
- **Effect of the approvals:** the section-5 proposal cannot be implemented as it stands: discovery passes and LWE rotation fail D3 and no exception is permitted (D9); no cursor (D5) or observation index (D6) is authorized. D4 periodic discovery is acceptable only if D1 and D3 are satisfied, which measured evidence does not yet show. Detector redesign and revalidation come first.
- **Gaps recorded:** see section 2.2. The topology decision (D10) rests on missing owner information; it is kept OPEN.

## 2. Evidence inventory

### 2.1 Files used (archived in `docs/deposit-incident-evidence/`; original scratchpad locations, sizes and SHA-256 in `docs/deposit-incident-evidence/MANIFEST.md`)

| ID | File | How used in CP670 | Content relied on |
|---|---|---|---|
| E1 | `docs/deposit-incident-evidence/CP667-REPORT.md` | Read (headings, sections 10.2, 15, selected lines) | Full-run AMM/LWE 36-cell results, equivalence, poison and periodic simulations, limitations |
| E2 | `docs/deposit-incident-evidence/CP668-REPORT.md` | Read (sections 1-9 in full) | Fairness definitions, policy comparison, performance-rule ambiguity, original D1-D10 register, implementation contract R1-R12 |
| E3 | `docs/deposit-incident-evidence/CP669-REPORT.md` | Read at generation (written earlier in this session; sections cited from its generator output and verified) | AMM F1-F3, latency by split, crossover, four interpretations |
| E4 | `docs/deposit-incident-evidence/cp667-results.json` | Read programmatically (keys, LWE/AMM ratios, simPeriodic) | Raw CP667 results. `observationIndexWriteCost` is null in this file |
| E5 | `docs/deposit-incident-evidence/cp669-results.json` | Read programmatically (latencySims, crossover, ammSizes) | Raw CP669 results |
| E6 | `docs/deposit-incident-evidence/cp669-results-summary.json` | Read programmatically | Derived tallies and the four-interpretation arithmetic |
| E7 | `docs/deposit-incident-evidence/cp669-plans.json` | Opened only to confirm it parses (object with 368 top-level keys); individual plans NOT re-read in CP670 | Plan observations are cited through E3/E5 (`planNoIndex`/`planIndex`, per-variant `nodeTypes`, `parallel`, `diskSort`) |
| E8 | `docs/deposit-incident-evidence/CP666-REPORT.md` | Read (section 6, line 285 and grep) | Observation-index write cost, about +11% on the observation UPDATE, 3 runs, noisy |
| E9 | `docs/deposit-incident-evidence/cp661-git-status-before.txt` | Read (line count and comparison) | 420-line Git baseline |

### 2.2 Missing or limited evidence (not reconstructed)

- No CP658, CP659 or CP660 report file exists in the scratchpad (searched by name). Their conclusions reach this checkpoint only through CP668 and CP667 text ("deployment topology UNKNOWN", "coordination undecided"). Decision D10 therefore rests on the absence of owner-supplied facts, not on a CP658 document, and stays OPEN.
- `cp667-results.json` has `observationIndexWriteCost: null`. The only write-cost figure (+11%, 3 runs) is stated in CP666-REPORT.md line 285 (read) and was not re-derived from `cp666-results.json` in CP670. CP669 did not measure index write cost.
- There is no `cp668-results.json`: CP668 was read-only and produced only a report.
- No measurement exists for: hybrid/rotation timing for DOUBLE_CREDIT and RETRY_EXHAUSTED; the other five detectors under any fairness design; a persisted cursor; incident-store write cost under rotation; real sweep cadence, data volume or topology.
- CP669 revisit intervals are null for every split at P=200 within 60 sweeps (not established).

### 2.3 Apparent contradictions between sources (recorded, not resolved by invention)

- CP668 section 6.1 (30-sweep simulation) and CP669 (60-sweep simulation) report different coverage for the same split (for example 75/25, P=200: 430 of 1,300 observed at 30 sweeps; 850 of 1,300 at 60). These are different horizons, not a conflict; coverage depends on the horizon and CP669 supersedes CP668 for first-observation latency.
- CP668 section 4.1 reports LWE amortized ratios for selected cells (S2/S3) using the scratch-index rotation; CP669 section 7.3 reports worst case over all 36 cells (including S1, where the planner ignored the index). The two differ in scope; neither is wrong. Under the CP669 scope, LWE fails at every k tested (k=2, 5, 10).
- CP669 materialized two-stage AMM result is 18/36 over 2x versus CP667's 16/36 (5.51x vs 5.50x): run-to-run variation in borderline cells, already disclosed in CP669.

## 3. Ten-decision register

Every decision: status **OPEN**; explicit owner approval **required**; owner decision field blank.

### D1 - Maximum discovery delay

**Status: OWNER APPROVED** (recorded in CP672; approval date not recorded) | **Owner decision:** APPROVED: Discovery delay is measured in completed sweeps. The numeric maximum is deferred until measurements and the deployment cadence are known. Skipped or incomplete discovery must be explicit.

**Source of approval:** As stated by the owner in CP672: approved in the ChatGPT project decision process. The original approval text and date are not in this record and were not independently verified; no approval date is recorded here.

**Consequences of the decision:** Discovery delay is stated in completed sweeps, not elapsed time. No elapsed-time limit is set or inferred.

**Deferred parameters, conditions and outstanding evidence:**
- Numeric maximum (in completed sweeps): DEFERRED until measurements and deployment cadence are known (D10).
- Skipped or incomplete discovery must be reported explicitly; never CLEAN.

**Exact question:** What is the longest a newly eligible finding may wait before a sweep records it, expressed first in sweeps and then (only once the real sweep cadence is known) in elapsed time?

**Choices, with evidence, benefits and disadvantages:**

| Choice | Evidence refs | Benefits | Disadvantages |
|---|---|---|---|
| D1-a: No bound (current ordering) | E2 s2A; E1 s10.2 | No change | Measured: 0 of 300-520 arrivals ever recorded when backlog >= n; unbounded delay |
| D1-b: Bound of K_d sweeps (owner supplies K_d) | E1 s10.1; E2 s3.1; E5 latencySims | Testable in sweeps now | Needs a design that provably examines every candidate within K_d sweeps; poison can still delay it (D7) |
| D1-c: Bound in elapsed time (owner supplies minutes/hours) | E2 s3.1 (5-minute figure is an assumption only) | Meaningful to operators | Requires D10 sweep cadence; no conversion is valid until then |

**Evidence summary:** MEASURED (simulation, real store, n=50, backlog 400): periodic discovery k=1,2,5,10 gave median first-observation latency 1, 2, 25.5, 75.5 sweeps; k=5 and k=10 include draining the initial backlog (E2 s3.1, E4 simPeriodic). MEASURED (CP669, n=100, backlog 1,500, no poison): all four window splits first-observe the whole backlog in 15-17 sweeps (E5). DERIVED/INFERENCE: bound k x ceil(older unseen / n_d) (E2 s2A). The 5-minute cadence in older reports is an assumption, not a fact.

**Operational and security consequences:** Operational: a bound requires a discovery mechanism that can prove all candidates were examined; a shorter bound means more discovery sweeps and more cost under D3. Security/financial: a discovery delay is a delay in surfacing a possible double credit or missing ledger row; it moves no money but delays operator awareness.

**Unknown:** Real sweep cadence (D10); Real backlog size and arrival rate; Discovery delay under a persisted cursor (unmeasured); Delay at production data volumes (simulations are small: backlog 400-1,500).

**CP670 recommended default (superseded by the owner decision above; kept for the record):** Express the bound in sweeps first. Evidence supports only the statement that an unbounded delay (current ordering) is unacceptable; it does NOT support a numeric value. No number is recommended.

**Acceptance tests before implementation:**
- Per-finding first-observation latency measured on the chosen design (p50/p95/max in sweeps) with P=0, below and above the window, single and concurrent sweeps
- Maximum observed delay does not exceed the approved K_d at the stated backlog and arrival rate; right-censored values reported as such
- A sweep that cannot prove discovery inside K_d is reported incomplete, never CLEAN

### D2 - Maximum old-backlog revisit delay

**Status: OWNER APPROVED** (recorded in CP672; approval date not recorded) | **Owner decision:** APPROVED: Old unresolved finding revisit delay is measured in completed sweeps. The numeric maximum is deferred until high-poison behavior is measured. Unobserved findings are never treated as resolved. Unestablished revisit guarantees must be reported incomplete.

**Source of approval:** As stated by the owner in CP672: approved in the ChatGPT project decision process. The original approval text and date are not in this record and were not independently verified; no approval date is recorded here.

**Consequences of the decision:** A revisit guarantee that is not established must surface as incomplete, not as success.

**Deferred parameters, conditions and outstanding evidence:**
- Numeric maximum (in completed sweeps): DEFERRED until high-poison behavior is measured (CP669 revisit intervals under P=200 were not established).
- Unobserved findings are never treated as resolved.
- Unestablished revisit guarantees must be reported incomplete.

**Exact question:** How long may a previously observed, still-unresolved finding go without another observation, in sweeps and then elapsed time?

**Choices, with evidence, benefits and disadvantages:**

| Choice | Evidence refs | Benefits | Disadvantages |
|---|---|---|---|
| D2-a: No bound (current ordering; only the first n are re-observed) | E2 s2B | No change | Findings beyond n are never revisited |
| D2-b: Bound of K_r sweeps via least-recently-observed rotation | E2 s2B; E5 latencySims | Rotation passes the per-query rule for AMM (0/36, 1.04x) | Rotation is not discovery; LWE rotation fails (9/36 no index, 3/36 scratch index, E4); Bound ceil(L/n_r) is INFERENCE; slots lost to discovery or poison weaken it |
| D2-c: Bound in elapsed time | D10 | Operator meaningful | Needs cadence (D10) |

**Evidence summary:** MEASURED (CP669, n=100, backlog 1,500, no poison, 60 sweeps): revisit interval p50/p95/max 19/21/21 sweeps for every split, with the 25/75 split slightly faster under P=50 (31/39/40 vs 38/41/41). MEASURED: under P=200 revisit intervals are null for EVERY split within 60 sweeps (no finding was observed twice): **not established**. INFERENCE: rotation bound ceil(L/n_r).

**Operational and security consequences:** Operational: revisit refreshes `last_observed_at` and `observation_count` only; it does not change review status (existing contract). Under high poison the revisit delay is unbounded within the measured horizon. Security: a stale observation timestamp may let an operator believe a finding resolved itself; auto-resolution is forbidden.

**Unknown:** Revisit delay under P=200 (needs a longer horizon or a larger window); Revisit delay at production L; Interaction of revisit with a discovery budget in a single design (D4/F).

**CP670 recommended default (superseded by the owner decision above; kept for the record):** No numeric value is recommended. Evidence shows a revisit bound is only established for no-poison and P=50 within 60 sweeps; the high-poison case must be measured before any value is approved.

**Acceptance tests before implementation:**
- Revisit interval p50/p95/max measured on the chosen design with a horizon long enough that revisit intervals are non-null at P=0, below and above the window
- No resolved finding is silently resolved or deleted by revisit
- Observation does not alter review status

### D3 - Performance rule

**Status: OWNER APPROVED** (recorded in CP672; approval date not recorded) | **Owner decision:** APPROVED: Binding per-query, per-cell performance limit of <=2x the reference query. No averaging away failures.

**Source of approval:** As stated by the owner in CP672: approved in the ChatGPT project decision process. The original approval text and date are not in this record and were not independently verified; no approval date is recorded here.

**Consequences of the decision:** The per-query, per-cell rule is the binding performance requirement. Per-sweep-median, amortized-mean and worst-discovery-sweep interpretations cannot be used to pass a failing cell.

**Deferred parameters, conditions and outstanding evidence:**
- Every measured query cell (size x incident state x limit) must be <=2x the reference query; no averaging across cells, detectors or sweeps.
- Measured status: no design passes both detectors (CP667/CP669).

**Exact question:** Which interpretation of the 2x gate governs implementation: (1) per-query, (2) per-sweep median, (3) amortized mean, (4) worst discovery sweep?

**Choices, with evidence, benefits and disadvantages:**

| Choice | Evidence refs | Benefits | Disadvantages |
|---|---|---|---|
| D3-1: Per-query, per-cell 2x (the rule as applied since CP665; default) | E3 s7.1; E1 s11 | Strictest; no hidden cost; no averaging across cells | Measured: no discovery-capable design passes both detectors |
| D3-2: Per-sweep median 2x | E3 s7.2 | AMM rotation passes (0/36) | Excludes discovery sweeps by construction; LWE rotation still fails; needs an owner-set cadence |
| D3-3: Amortized mean over a discovery period of k sweeps | E3 s7.3; E2 s4.1 | AMM materialized two-stage + rotation passes at k=5 and 10 (0/36) | LWE fails at every k tested; larger k lengthens discovery delay (D1/D4) |
| D3-4: Worst discovery sweep 2x | E3 s7.4 | Bounds the most expensive sweep | Every measured discovery formulation fails for both detectors |

**Evidence summary:** MEASURED + DERIVED (E3 s7, E6): per-query: AMM F2 14/36 over 2x, worst 5.03x; AMM materialized hybrid 14/36 over 2x, worst 5.25x; F1 21/36 over 2x, worst 19.74x; F3 21/36 over 2x, worst 19.84x; AMM rotation 0/36 over 2x, worst 1.04x; LWE rotation (no index) 9/36 over 2x, worst 7.68x; LWE rotation (scratch index) 3/36 over 2x, worst 4.14x. Amortized (derived): AMM materialized two-stage + rotation k=2 6/36 over 2x, worst 2.94x, k=5 0/36 over 2x, worst 1.56x, k=10 0/36 over 2x, worst 1.22x; LWE plain two-stage + rotation k=10 11/36 over 2x, worst 25.47x. Whole-sweep (seven detectors plus store writes) is NOT ESTABLISHED under any interpretation.

**Operational and security consequences:** Operational: this decision gates all implementation. A looser interpretation shifts cost into discovery sweeps (large spikes on the database) and lengthens delay. Security: none directly; a performance regression could delay settlement-adjacent reads if sweeps share the pool (topology unknown).

**Unknown:** Whole-sweep cost across all seven detectors; Store write cost; Production data distribution; Whether averaging across detectors would be acceptable (CP668 s8.3 forbids averaging across cells/detectors to hide a failure).

**CP670 recommended default (superseded by the owner decision above; kept for the record):** Keep D3-1 (per-query, per-cell 2x) as the default until the owner changes it in writing. This is the existing rule, not a new choice. Under it, nothing is implementable today.

**Acceptance tests before implementation:**
- The approved interpretation is recorded in writing with its exact method before measurement
- A measurement checkpoint applies the approved interpretation to every applicable cell, with plans, parallelism, spill and spread reported
- No averaging across cells or detectors to convert a failure to a pass

### D4 - Periodic discovery

**Status: OWNER APPROVED** (recorded in CP672; approval date not recorded) | **Owner decision:** APPROVED: Periodic discovery is conditionally acceptable if D1 and D3 are satisfied. Frequency is deferred. A sweep without discovery cannot report CLEAN.

**Source of approval:** As stated by the owner in CP672: approved in the ChatGPT project decision process. The original approval text and date are not in this record and were not independently verified; no approval date is recorded here.

**Consequences of the decision:** Periodic discovery is not usable until a discovery formulation meets D3. This is conditional acceptance of the approach, not approval of any frequency or implementation.

**Deferred parameters, conditions and outstanding evidence:**
- Condition: D1 and D3 must be satisfied. Measured today: discovery passes fail D3 (AMM two-stage 18/36, LWE two-stage 22-26/36 over 2x), so the condition is NOT yet met.
- Frequency (k): DEFERRED.
- A sweep without discovery cannot report CLEAN (rotation-only sweeps report discovery not performed and incomplete).

**Exact question:** Is a schedule of rotation-only sweeps with a full discovery pass every k-th sweep acceptable, and what maximum discovery interval (in sweeps, then elapsed time) is required?

**Choices, with evidence, benefits and disadvantages:**

| Choice | Evidence refs | Benefits | Disadvantages |
|---|---|---|---|
| D4-a: Reject periodic discovery | E3 s7.1 | Avoids spiky sweeps and the counter/schedule state | Leaves the discovery requirement (D1) to another design |
| D4-b: Accept with maximum discovery interval k (owner supplies k) | E1 s10.1; E2 s3.1; E3 s7.3 | Only measured family with a bounded discovery guarantee and cheap ordinary sweeps (AMM) | Discovery sweeps fail the per-query gate; LWE amortized fails at tested k; needs the new 'discovery not performed' status; schedule state and coordination (D10) |

**Evidence summary:** MEASURED simulation (E4 simPeriodic, n=50, backlog 400, 5 arrivals/sweep): k=1,2,5,10 median latency 1, 2, 25.5, 75.5 sweeps. MEASURED/DERIVED (E3 s7.3): AMM amortized pass at k=5,10 only for materialized two-stage; LWE amortized FAIL at k=2,5,10. Elapsed time is NOT derivable: no cadence known.

**Operational and security consequences:** Operational: ordinary sweeps become rotation-only and must report 'discovery not performed' and incomplete (CP668 s2E). Restart: a lost counter resets the schedule unless durable or derived (INFERENCE). Concurrency: two instances may each run a discovery pass (duplicate work, no duplicate keys, measured).

**Unknown:** Real cadence (elapsed time); How the schedule survives restarts; LWE discovery cost redesign; Discovery cost for DOUBLE_CREDIT and RETRY_EXHAUSTED.

**CP670 recommended default (superseded by the owner decision above; kept for the record):** Conditional only: periodic discovery is the family the evidence best supports, but only after D1, D3 and D10 are decided and with an LWE solution. No k is recommended.

**Acceptance tests before implementation:**
- Run summary exposes discoveryPerformed per detector; rotation-only sweep is never CLEAN
- Schedule behavior across restart and concurrent instances tested
- Discovery delay measured in sweeps on the real store at the approved k
- Discovery-pass cost measured per the D3 interpretation

### D5 - Persisted cursor

**Status: OWNER APPROVED** (recorded in CP672; approval date not recorded) | **Owner decision:** APPROVED: Defer the persisted discovery cursor and migration until correctness is demonstrated under concurrent sweeps, restarts, poison records, and failed or incomplete batches.

**Source of approval:** As stated by the owner in CP672: approved in the ChatGPT project decision process. The original approval text and date are not in this record and were not independently verified; no approval date is recorded here.

**Consequences of the decision:** Architecture family E (persisted cursor) is deferred. The watermark counterexample (8,000 of 8,000 scattered unseen findings missed) stands.

**Deferred parameters, conditions and outstanding evidence:**
- Correctness under concurrent sweeps, restarts, poison records, and failed/incomplete batches: NOT demonstrated.
- No cursor migration is authorized now.

**Exact question:** Is a durable discovery position (cursor table, migration, serialized advance) acceptable?

**Choices, with evidence, benefits and disadvantages:**

| Choice | Evidence refs | Benefits | Disadvantages |
|---|---|---|---|
| D5-a: Reject persisted cursor | E1 s10.2 | No migration; stateless sweeps | Gives up cheap incremental discovery |
| D5-b: Cursor with gap-repair pass | E2 s3 design 3 | Survives restart; cheap discovery cost proportional to new rows | Needs migration, serialized advance (CP658 unknown), gap repair; entirely unmeasured as a whole |
| D5-c: Cursor that refuses to advance past a failed/poison finding | E2 s3 design 3 (design choice, unmeasured) | Cursor cannot skip unrecorded findings | A poison finding would block the cursor indefinitely |

**Evidence summary:** MEASURED: watermark query cost about 0-1.5x of current, but it missed 100% of scattered unseen findings in the 80%-observed and resolved states (8,000 of 8,000 at S3) (E1 s10.2). The persisted cursor itself is UNMEASURED. All other properties (restart, concurrency, poison, advancement safety) are design analysis only.

**Operational and security consequences:** Migration: new table, rollback and compatibility review; write per advance. Restart: recovers position if the advance commits atomically with the recorded findings (design requirement, untested). Concurrency: needs a lease or lock with fencing, which depends on D10. Poison: cursor policy decides between skip-past (hides findings) and block (stalls). Financial: cursor passing an unrecorded finding hides a discrepancy.

**Unknown:** Everything except watermark query cost; Cursor behaviour on wraparound, interrupted sweeps, late events, recurrence; Fencing behaviour under the deployed pooler.

**CP670 recommended default (superseded by the owner decision above; kept for the record):** Do not approve now. Evidence shows a watermark alone is unsound; a cursor would need gap repair and measurements that do not exist. Recommended default: DEFERRED.

**Acceptance tests before implementation:**
- Cursor advance and recording are atomic or provably safe on crash
- Restart test: kill mid-sweep, no finding skipped
- Concurrent advance test with fencing
- Poison test: cursor policy documented and tested
- Migration with tested rollback, separately approved
- Scattered-unseen counterexample passes (the 8,000/8,000 case)

### D6 - Observation index

**Status: OWNER APPROVED** (recorded in CP672; approval date not recorded) | **Owner decision:** APPROVED: Defer the observation index and migration until representative-volume planner behavior, read-performance benefits, insert/update overhead, and migration/rollback costs are understood. No migration authorized now.

**Source of approval:** As stated by the owner in CP672: approved in the ChatGPT project decision process. The original approval text and date are not in this record and were not independently verified; no approval date is recorded here.

**Consequences of the decision:** No observation-index migration is authorized. LEDGER_WITHOUT_EVENT rotation must be assessed without the index until the conditions are met; without it rotation failed 9/36 cells (worst 7.68x, CP667), so under D3/D9 that detector needs a redesign that does not depend on the index.

**Deferred parameters, conditions and outstanding evidence:**
- Representative-volume planner behavior: UNMEASURED (CP669 grid reached 120,000 clean deposits on synthetic data only).
- Read-performance benefit: measured only on synthetic data; no benefit observed at n=1,000.
- Insert/update overhead: only CP666's noisy 3-run figure (about +11% on the observation UPDATE); CP669 did not measure it.
- Migration and rollback cost: not evaluated (live index build, DROP INDEX, locks; topology unknown, D10).

**Exact question:** Is a partial index on (incident_type, last_observed_at) WHERE status <> 'RESOLVED' (and its migration) acceptable?

**Choices, with evidence, benefits and disadvantages:**

| Choice | Evidence refs | Benefits | Disadvantages |
|---|---|---|---|
| D6-a: Reject index | E3 s6 | No migration, no write overhead, no planner dependence | LWE rotation fails 9/36 cells (worst 7.68x, E4) |
| D6-b: Approve index | E3 s6; E4; E8 | Rotation about 1 ms when the planner uses it (0.12x at n=100) | Planner uses it only above a size that depends on limit and observed share; write overhead; migration |

**Evidence summary:** MEASURED (CP669, LWE, n=100): index ignored at 20,000-50,000 clean deposits; used at 60,000 and 70,000 only in the all-observed state; used in both states from 80,000. n=1,000: never used through 120,000. Plan stable across 3 ANALYZE rounds in every cell. Non-monotonic across states. One unexplained 16.45x timing at 70,000/partial80/n=100 with identical plans. MEASURED (CP666, noisy, 3 runs): about +11% on the observation UPDATE at S2. CP669 did not measure write cost; CP667 json field is null.

**Operational and security consequences:** Operational: planner choice is data-distribution dependent and could flip after data growth or ANALYZE. Index maintenance cost applies to every observation write. Rollback: DROP INDEX is possible in principle (not tested). Deployment: building an index on a live `deposit_incidents` table has lock implications (topology unknown, not evaluated).

**Unknown:** Write overhead at production scale; Planner behaviour on production data distribution and statistics; Index build/rollback procedure on the real database; Benefit at n=1,000 (none observed).

**CP670 recommended default (superseded by the owner decision above; kept for the record):** Defer. The evidence does not show a clear net benefit: it helps only n=100 above roughly 50,000-80,000 rows, never at n=1,000 in the grid, with unmeasured write cost. No approval is implied.

**Acceptance tests before implementation:**
- Plan-use matrix at production-like volumes and state mixes, repeated across ANALYZE rounds
- Write overhead measured with enough runs to report spread
- Migration and DROP INDEX rollback tested and approved separately
- Gate (D3) re-measured with the index present

### D7 - Poison-resistant window split

**Status: OWNER APPROVED** (recorded in CP672; approval date not recorded) | **Owner decision:** APPROVED: Preferred poison-resistant window candidate is 25% oldest / 75% newest; fallback 50%/50%. Further validation required. This is not implementation approval.

**Source of approval:** As stated by the owner in CP672: approved in the ChatGPT project decision process. The original approval text and date are not in this record and were not independently verified; no approval date is recorded here.

**Consequences of the decision:** 25/75 is the preferred candidate and 50/50 the fallback; neither split's query cost has been shown to meet D3.

**Deferred parameters, conditions and outstanding evidence:**
- Further validation required (revisit intervals at P=200 non-null; per-split query cost against D3; behaviour at production backlog sizes).
- Not implementation approval.
- Measured so far (CP669 simulation): 25/75 first-observed all valid backlog findings within 21 sweeps at P=200 with the fewest skips; the dual-window LWE query itself failed D3 (30/36 cells).

**Exact question:** What share of each detector window goes to oldest-first versus newest-first findings: 100/0, 75/25, 50/50 or 25/75?

**Choices, with evidence, benefits and disadvantages:**

| Choice | Evidence refs | Benefits | Disadvantages |
|---|---|---|---|
| D7-100: 100% oldest / 0% newest | E5 latencySims | Fastest drain with no poison (8/15/15) | Stalls completely at P >= window: 0 of 1,300 backlog and 0 of 600 arrivals observed |
| D7-75: 75% oldest / 25% newest | E5 | Progresses at P=200 | 450 of 1,300 valid findings still unobserved after 60 sweeps at P=200 (right-censored max 60) |
| D7-50: 50% oldest / 50% newest | E5 | All 1,300 observed at P=200 (max 34) | Slower than 25/75 under poison |
| D7-25: 25% oldest / 75% newest | E5 | Best measured under poison (P=200: p50/p95/max 10/20/21; fewest skips) | Slightly slower with no poison (9/16/17 vs 8/15/15); Dual-window query itself failed the 2x rule for LWE (30/36 cells, CP667) |

**Evidence summary:** MEASURED SIMULATION (CP669, real store, scratch-only poison trigger, n=100, 60 sweeps, backlog 1,500, 10 arrivals per sweep; single sweep rows below). Concurrent sweeps gave identical latencies, doubled skips and zero duplicate live keys. The simulation measures coverage and latency in sweeps; it does NOT measure the SQL cost of each split.

| Split oldest/newest | Scenario | first-obs p50/p95/max (sweeps) | revisit p50/p95/max | Valid backlog never observed | Arrivals observed | Skipped |
|---|---|---|---|---|---|---|
| 100/0 | no poison | 8/15/15 | 19/21/21 | 0 of 1500 | 590/600 | 0 |
| 100/0 | P=50 (below window) | 15/28/29 | 38/41/41 | 0 of 1450 | 590/600 | 3000 |
| 100/0 | P=200 (above window) | not established/not established/not established | not established/not established/not established | 1300 of 1300 | 0/600 | 6000 |
| 75/25 | no poison | 9/16/17 | 19/21/21 | 0 of 1500 | 590/600 | 0 |
| 75/25 | P=50 (below window) | 18/35/36 | 38/41/41 | 0 of 1450 | 590/600 | 3000 |
| 75/25 | P=200 (above window) | 30/57/60 | not established/not established/not established | 450 of 1300 | 590/600 | 4560 |
| 50/50 | no poison | 9/16/17 | 19/21/21 | 0 of 1500 | 590/600 | 0 |
| 50/50 | P=50 (below window) | 18/35/36 | 38/41/41 | 0 of 1450 | 590/600 | 3000 |
| 50/50 | P=200 (above window) | 17/32/34 | not established/not established/not established | 0 of 1300 | 590/600 | 4110 |
| 25/75 | no poison | 9/16/17 | 19/21/21 | 0 of 1500 | 590/600 | 0 |
| 25/75 | P=50 (below window) | 12/22/23 | 31/39/40 | 0 of 1450 | 590/600 | 2472 |
| 25/75 | P=200 (above window) | 10/20/21 | not established/not established/not established | 0 of 1300 | 590/600 | 4110 |

**Operational and security consequences:** Operational: the split decides which findings wait when poison exists. Poison is a latent class today (the unique ledger index prevents duplicate ledger pairs in production), so this decision protects against a future data-shape fault. Skips are counted every sweep and never hide the finding; the run must not become CLEAN.

**Unknown:** Revisit intervals at P=200 (null); SQL cost per split at scale (dual query failed 2x for LWE); Durable attempt memory (would remove repeated skips; needs a migration); Behaviour at P values between 50 and 200 and at production backlog sizes; Whether the split should apply to discovery windows only or also rotation windows.

**CP670 recommended default (superseded by the owner decision above; kept for the record):** Candidate default, not an approval: 25/75, because it was the only split that first-observed every valid finding within 21 sweeps at P=200 with the fewest skips, at a small no-poison penalty (max 17 vs 15). 50/50 is the fallback if old-backlog latency matters more. Neither split's query cost was shown to meet the 2x rule.

**Acceptance tests before implementation:**
- Per-finding first-observation and revisit p50/p95/max on the real store at the approved split for P=0, below and at/above the window, single and concurrent
- Revisit intervals non-null at P=200 (longer horizon)
- Query cost of the split measured per the D3 interpretation
- Poison is counted, visible, never dropped; run never CLEAN while poison skipped

### D8 - Poison alert threshold

**Status: OWNER APPROVED** (recorded in CP672; approval date not recorded) | **Owner decision:** APPROVED: No invented numeric poison-alert threshold. Base a future threshold on repeated poison skips, valid findings blocked, and incomplete discovery. Alert when approved discovery/revisit guarantees are threatened. Numeric threshold deferred.

**Source of approval:** As stated by the owner in CP672: approved in the ChatGPT project decision process. The original approval text and date are not in this record and were not independently verified; no approval date is recorded here.

**Consequences of the decision:** A future threshold must be derived from measured signals, not invented.

**Deferred parameters, conditions and outstanding evidence:**
- Numeric threshold: DEFERRED; none may be invented.
- Basis: repeated poison skips, valid findings blocked, incomplete discovery.
- Alert condition: when approved discovery/revisit guarantees are threatened.
- Baseline measurement method (CP668 s6.2) still to be approved; no alert delivery is wired.

**Exact question:** What persistent skipped/failed level should raise an alert, and over what period? (No numeric threshold is proposed.)

**Choices, with evidence, benefits and disadvantages:**

| Choice | Evidence refs | Benefits | Disadvantages |
|---|---|---|---|
| D8-a: Method-first: baseline in a non-production environment, then owner approves numbers | E2 s6.2 | Threshold is evidence-based | Requires a measurement phase |
| D8-b: No alerting until staging data exists | E2 s6.2 | No invented numbers | Poison is visible only by reading run summaries |

**Evidence summary:** Measured inputs available: per-sweep skipped counts per scenario (CP669: P=50 gave 3,000 skips over 60 sweeps for 100/0; 25/75 gave 2,472), blocked valid findings (100/0 at P=200: 1,300 of 1,300), incomplete discovery (every sweep overflowed). No baseline of a healthy system on representative data exists; no threshold is derivable.

**Operational and security consequences:** Operational: alerting on 'skipped' (store refused: data-shaped) versus 'failed' (store error: infrastructure-shaped) needs different responses. Without durable attempt memory the sweep cannot know whether the same findings repeat. Alert delivery is out of scope and not wired.

**Unknown:** Healthy-baseline distribution; False-alarm tolerance; Detection delay tolerance; Whether attempt memory (migration) is wanted.

**CP670 recommended default (superseded by the owner decision above; kept for the record):** No numeric threshold. Recommended method (from CP668 s6.2): record skipped, failed, n and (skipped+failed)/n per sweep per detector, plus valid findings not observed and incomplete-discovery flags; characterize a baseline over an owner-chosen number of sweeps; then propose candidates with false-alarm and delay trade-offs for owner approval.

**Acceptance tests before implementation:**
- Measurement procedure approved before the baseline is taken
- Signals separated: skipped, failed, blocked valid findings, discovery incomplete
- Owner-approved numbers recorded with their false-alarm/delay trade-off
- No alert delivery wired without separate approval

### D9 - Performance exceptions

**Status: OWNER APPROVED** (recorded in CP672; approval date not recorded) | **Owner decision:** APPROVED: Strict no-exceptions enforcement of D3. Every failing query cell requires redesign and revalidation. Changing this policy requires a new owner decision.

**Source of approval:** As stated by the owner in CP672: approved in the ChatGPT project decision process. The original approval text and date are not in this record and were not independently verified; no approval date is recorded here.

**Consequences of the decision:** No performance exception may be granted by any checkpoint. The CP670 option D9-b (scoped exception) is closed. Every failing detector needs a redesign and a measurement checkpoint on a disposable cluster before implementation can be authorized.

**Deferred parameters, conditions and outstanding evidence:**
- Every failing query cell requires redesign and revalidation against D3. Measured status today: AMM F1 21/36, F2 14/36, F3 21/36, materialized hybrid 14/36, materialized two-stage 18/36 over 2x; AMM rotation 0/36; LWE (CP667) hybrid 16/36, discovery two-stage 22-26/36, rotation 9/36 (no index) or 3/36 (scratch index). No design passes both detectors.
- D3 and D9 are recorded separately: D3 is the binding limit; D9 forbids any exception to it.
- Consequence for the section-5 proposal: its discovery passes and LWE rotation fail D3, so it cannot be implemented as it stands.
- Changing this policy requires a new explicit owner decision (no exception mechanism is created by this register).

**Exact question:** Is any exception to the 2x gate permitted? If so, for which exact scope, with what evidence, limits, monitoring, expiry and revalidation?

**Choices, with evidence, benefits and disadvantages:**

| Choice | Evidence refs | Benefits | Disadvantages |
|---|---|---|---|
| D9-a: No exception (default) | E2 s8.3 | Gate stays intact | Nothing is implementable now |
| D9-b: Scoped exception (detector, sweep class, absolute ceiling, expiry) | E1 s10.2 option 4; E3 | Could allow the CP664-style hybrid fairness | Measured costs are large: AMM CP664 hybrid 21/36 over 2x, worst 20.00x, LWE hybrid worst 47.71x (16/36) |

**Evidence summary:** MEASURED: absolute costs at the largest size: LWE discovery pass about 0.76-2.2 s versus about 11 ms current at n=100; AMM materialized hybrid about 1.1-1.3 s at S3 (E2 s3.0). No exception has been requested or granted.

**Operational and security consequences:** Operational: an exception moves load onto the database shared with live play and payments (topology unknown). It must carry an expiry so it cannot become permanent silently.

**Unknown:** Absolute ceiling the production database can tolerate; Interaction with live traffic.

**CP670 recommended default (superseded by the owner decision above; kept for the record):** Do not grant any exception. Recommended default D9-a. If the owner considers one, the requirements are: explicit scope (detector, sweep class), measured evidence, absolute and relative limits, monitoring, an expiry date, and mandatory revalidation.

**Acceptance tests before implementation:**
- Written exception naming scope, limits, monitoring, expiry and revalidation test
- Re-measurement before expiry
- No exception inherited by other detectors

### D10 - Deployment topology

**Status:** OPEN | **Owner approval required:** yes | **Owner decision:** ______

**Exact question:** What is the actual deployment (provider, connection path, instance count, cadence, connection budget, lifetimes, shutdown behavior)?

**Choices, with evidence, benefits and disadvantages:**

| Choice | Evidence refs | Benefits | Disadvantages |
|---|---|---|---|
| D10-a: Direct PostgreSQL or session pooler: session advisory lock is viable | Design analysis only | Simple mutual exclusion | Lock lost on connection drop; holds a connection per sweep |
| D10-b: Transaction pooler: session advisory locks unsafe; use a lease row with fencing token | Design analysis only | Works across pooled connections | Needs a migration (lease table), clock/expiry design, fencing on every write |
| D10-c: Single instance, no coordination | Design analysis only | No coordination code | Cannot be assumed; a restart/overlap still produces duplicate work |

**Evidence summary:** No topology evidence exists. CP658 concluded topology UNKNOWN; no CP658 file is in the scratchpad. MEASURED: concurrent sweeps create no duplicate live keys but double the work (E5). Coordination choices are design analysis, not measured.

**Owner information required:**
- Actual database provider and destination
- Direct PostgreSQL, session pooler or transaction pooler
- Number of application instances
- Sweep cadence
- Database max_connections and available connection budget
- Connection lifetime, keepalive and timeout settings
- Shutdown and restart behavior (graceful drain, kill)

**Operational and security consequences:** Coordination: session advisory locks need a stable session (direct/session pooler); a transaction pooler returns connections between statements, so the lock may not persist and a lease with fencing is needed. Lease rows need expiry plus a fencing token checked on each write so a stale holder cannot write. Cursor advance (D5) and the discovery counter (D4) also need this. Connection budget decides whether a sweep may hold a dedicated connection.

**Unknown:** All of the owner information listed.

**Recommended default (not an approval):** No recommendation. This is owner information that cannot be derived from the repository or measurements. Keep OPEN.

**Acceptance tests before implementation:**
- Owner-supplied topology recorded
- Coordination test on the real pooler type (lock or lease with fencing), including connection drop and restart
- Connection budget verified before any sweep wiring

#### D10 repository clues (found) versus unknown

Found in repository documentation and code (no secrets read; local configuration is not production evidence):
- Reference topology in DEPLOYMENT.md (section Topology; the file has uncommitted modifications per git status): browser -> reverse proxy (nginx, Caddy or ALB, TLS terminates) -> one Node process (Express + Socket.IO on 127.0.0.1:3000) -> PostgreSQL. This is a documented reference, not evidence of the real deployment; PostgreSQL appears as a box with no provider. deploy/nginx.conf.example is an example (upstream 127.0.0.1:3000).
- Database configuration is through env variable NAMES DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME and DB_SSL (DEPLOYMENT.md: DB_SSL 'true for a managed/remote database'). Values were not read.
- Pool construction (server/config/database.js): new Pool({host, port, user, password, database, ssl}) only. No pool max, idle timeout, connection timeout or keepalive is set in code; library defaults of pg ^8.22.0 apply (defaults not verified here). DB_SSL is validated and an unrecognised value fails boot.
- Multiple instances are anticipated by the docs but no number is stated: migrations are an explicit separate step 'because N instances would race the same DDL'; rate limiting is per-instance and 'N instances allow roughly N times' the rate.
- Existing in-process schedulers: stale-match reaper and playing-abandonment sweep, each a setInterval timer (unref'd) in server/server.js, so each instance would run its own copy. Their interval constants exist; their configured values were not read as deployment facts.
- Shutdown (DEPLOYMENT.md, section Shutdown): SIGTERM starts a graceful drain: sweeps and reapers stop first, the listener stops, in-flight settlements are awaited up to SHUTDOWN_DRAIN_MS (documented default 10 s; a 30 s orchestrator grace is called comfortable), then sockets close and the PostgreSQL pool ends. Health endpoints return 503 as soon as SIGTERM arrives.
- No pg_advisory_lock or lease implementation exists in non-test server or database code. The deposit incident sweep is not wired to any scheduler, route or alert. Withdrawals are refused in production and the deposit rail is disabled.
- A local .env file exists in the repository directory. It was NOT opened and is not treated as production evidence.

Still unknown (owner must supply):
- PostgreSQL hosting provider and destination (managed service, self-hosted, region).
- Whether connections are direct, via PgBouncer session pooling, or via transaction pooling (or a provider's pooler).
- Number of application instances and whether it can change (autoscaling).
- How many processes/workers/schedulers could run the sweep at once.
- Real sweep cadence and per-sweep timeout.
- PostgreSQL max_connections, connections reserved for other clients, and the application pool limit (not set in code).
- Connection timeout, idle timeout, keepalive and statement timeout in effect at the provider or pooler.
- Orchestrator termination grace period, restart policy and failover behavior (primary failover, connection drops).

#### D10 owner questionnaire

| # | Question | Owner answer |
|---|---|---|
| Q1 | PostgreSQL hosting provider and deployment destination (provider, plan, region, self-hosted or managed)? | |
| Q2 | How does the application connect: direct to PostgreSQL, PgBouncer session pooling, or transaction pooling (provider pooler or your own)? What is the pooler's pool mode and its limits? | |
| Q3 | How many application instances run in production, and can that number change (autoscaling, rolling deploys with overlap)? | |
| Q4 | How many workers, processes or schedulers could run the incident sweep at the same time (per instance and in total)? Should only one run at a time? | |
| Q5 | What sweep cadence (interval) and per-sweep timeout do you want? | |
| Q6 | What are PostgreSQL max_connections, the connections reserved for other clients/admin, and the application pool size you will allow for the sweep? | |
| Q7 | What connection timeout, idle timeout, keepalive and statement-timeout settings apply (application, pooler and database)? | |
| Q8 | What happens on restart, shutdown and failover: orchestrator termination grace, restart policy, and database failover behavior (connection drops, replica promotion)? | |

How the answers affect coordination: direct or session-pooled connections can hold a session advisory lock for a sweep; a transaction pooler may hand the connection to another client between statements, so a session lock is unsafe and a lease row with a fencing token checked on each write would be required; instance and scheduler counts decide whether coordination is needed at all; max_connections and the pool limit decide whether a sweep may hold a dedicated connection; shutdown and failover behavior decide lease expiry and recovery. Nothing here is implemented or assumed.

## 4. Architecture comparison

No architecture is labelled production-ready: none has evidence for all required properties.

### A. Fixed oldest-first bounded detection (current)

| Property | Assessment |
|---|---|
| Unseen-finding discovery guarantee | None beyond the first n anomalies in source order. |
| Maximum discovery delay | Unbounded; measured 0 of 300-520 arrivals recorded while backlog >= n. |
| Old-backlog revisit guarantee | Only the first n are re-observed every sweep; others never. |
| Poison behavior | Stalls completely at P >= window (measured). |
| Performance evidence | Baseline (current query). |
| Concurrency and duplicate work | No duplicate keys (measured); duplicate work. |
| Restart recovery | Stateless. |
| Schema and migration | None. |
| Failure and overflow semantics | DETECTION_CAP reported; sweep INCOMPLETE (existing). |
| Observability requirements | Existing run summary. |
| Operational complexity | Lowest. |
| Verdict | **Starves backlog; not acceptable for fairness (E2, E1).** (not production-ready) |

### B. Rotation-only observation

| Property | Assessment |
|---|---|
| Unseen-finding discovery guarantee | None. Rotation is not discovery. |
| Maximum discovery delay | Not applicable (no discovery). |
| Old-backlog revisit guarantee | Least-recently-observed rotation; bound ceil(L/n_r) is INFERENCE. |
| Poison behavior | Not applicable to unseen findings; observed poison not an issue because observed rows are valid. |
| Performance evidence | AMM rotation 0/36 over 2x, worst 1.04x; LWE rotation 9/36 over 2x, worst 7.68x (no index), 3/36 over 2x, worst 4.14x (scratch index). |
| Concurrency and duplicate work | Duplicate work, no duplicate keys. |
| Restart recovery | Stateless. |
| Schema and migration | Optional observation index (D6). |
| Failure and overflow semantics | Must report 'discovery not performed' and incomplete; never CLEAN (new status requirement). |
| Observability requirements | discoveryPerformed flag; rotation window counts. |
| Operational complexity | Low. |
| Verdict | **Cannot stand alone.** (not production-ready) |

### C. Watermark-based discovery

| Property | Assessment |
|---|---|
| Unseen-finding discovery guarantee | Examines rows newer than a position; unsound for findings older than the position. |
| Maximum discovery delay | At most 1 sweep ONLY under the unproven append-only assumption; measured counterexample misses 100% of scattered unseen findings (8,000 of 8,000 at S3). |
| Old-backlog revisit guarantee | None. |
| Poison behavior | Unmeasured; skipping past hides, refusing to advance stalls. |
| Performance evidence | Query about 0-1.5x of current (measured); persisted form unmeasured. |
| Concurrency and duplicate work | Needs serialized advance (D10). |
| Restart recovery | Survives restart only if persisted (needs schema). |
| Schema and migration | Cursor table (migration) if persisted. |
| Failure and overflow semantics | CLEAN only for the proven range. |
| Observability requirements | Cursor position, lag, gap count. |
| Operational complexity | Medium-high. |
| Verdict | **Not exhaustive; not acceptable alone.** (not production-ready) |

### D. Periodic full discovery plus rotation

| Property | Assessment |
|---|---|
| Unseen-finding discovery guarantee | Full two-stage discovery every k-th sweep; rotation otherwise. |
| Maximum discovery delay | <= k x ceil(older unseen / n_d) sweeps (INFERENCE); simulation medians 1, 2, 25.5, 75.5 sweeps for k=1,2,5,10 (n=50, backlog 400). |
| Old-backlog revisit guarantee | Rotation bound ceil(L/n_r) on rotation sweeps (INFERENCE). |
| Poison behavior | Poison stays in discovery windows; stalls them at P >= n_d. |
| Performance evidence | Discovery pass fails per-query for both detectors (AMM 18/36 over 2x, worst 5.51x; LWE materialized 26/36 over 2x, worst 68.42x); amortized AMM mat. passes at k>=5, LWE fails at k=2,5,10 (measured scope). |
| Concurrency and duplicate work | Duplicate discovery passes possible; no duplicate keys. |
| Restart recovery | Counter lost on restart unless durable or derived (INFERENCE). |
| Schema and migration | None required; index optional. |
| Failure and overflow semantics | Rotation sweeps incomplete; discovery sweeps report overflow normally. |
| Observability requirements | discoveryPerformed, discovery age, k. |
| Operational complexity | Medium. |
| Verdict | **Best-supported discovery guarantee; fails per-query gate and LWE amortized.** (not production-ready) |

### E. Persisted cursor discovery plus rotation

| Property | Assessment |
|---|---|
| Unseen-finding discovery guarantee | Durable position plus gap repair; rotation for revisit. |
| Maximum discovery delay | Unmeasured. |
| Old-backlog revisit guarantee | Rotation bound (INFERENCE). |
| Poison behavior | Cursor policy decides: skip-past hides findings, refuse-to-advance stalls. |
| Performance evidence | Cursor query cheap (watermark, measured 0-1.5x); whole design unmeasured. |
| Concurrency and duplicate work | Lease with fencing required (D10). |
| Restart recovery | Recovers if advance is atomic with recording (untested). |
| Schema and migration | Cursor table; optional lease table; migration approval. |
| Failure and overflow semantics | Per-range CLEAN; full CLEAN only after completed pass. |
| Observability requirements | Cursor lag, gap count, pass age. |
| Operational complexity | Highest. |
| Verdict | **Unproven; blocked on D5 and D10.** (not production-ready) |

### F. Separate discovery and revisit budgets with poison-resistant windows

| Property | Assessment |
|---|---|
| Unseen-finding discovery guarantee | Discovery window split oldest/newest (D7); a discovery budget separate from the revisit budget. |
| Maximum discovery delay | Newest-first share gives arrivals about 1 sweep (CP668 measured median 1); old backlog bounded by the oldest share (CP669: 25/75 first-observes 1,500 backlog in 17 sweeps with no poison; 21 at P=200). |
| Old-backlog revisit guarantee | Separate rotation budget; CP669 revisit p50/p95/max 19/21/21 (no poison, 60 sweeps); null at P=200. |
| Poison behavior | Progresses at P>=window for splits with >=50% newest (measured). |
| Performance evidence | Dual-window LWE query failed 2x (30/36, worst 756x, CP667); AMM windows not measured as a split query. |
| Concurrency and duplicate work | No duplicate keys (measured); duplicate work. |
| Restart recovery | Stateless if no cursor. |
| Schema and migration | None by itself. |
| Failure and overflow semantics | Each budget reports its own overflow; discovery-not-performed flagged. |
| Observability requirements | Per-budget counts; poison skipped; blocked-valid estimate. |
| Operational complexity | Medium-high. |
| Verdict | **Best poison behaviour measured; query cost unproven.** (not production-ready) |

### 4.1 Conclusions preserved from earlier checkpoints

- Rotation is not discovery.
- Watermark is not exhaustive under the measured scattered-unseen counterexample (8,000 of 8,000 missed at S3, 80% observed).
- A sweep without discovery must not report CLEAN.
- Incomplete or failed work must never be reported as CLEAN.
- Resolved incidents must not be silently auto-resolved or deleted (RESOLVED rows are immutable; audit is append-only).
- Observation must not alter review status.
- Retry-exhausted findings keep their separate discrepancy handling (key `discrepancy::payment_event::<id>::DEPOSIT_RETRY_EXHAUSTED`, own bounded phase).
- Concurrent sweeps must not conceal incomplete work: each sweep reports its own incompleteness; overlapping sweeps double work but create no duplicate live keys (measured).
- No design has yet been proven to meet all fairness and performance constraints.

## 5. Proposed architecture - PROPOSED - NOT APPROVED

**CP672 note: this proposal is incompatible with the approved D3/D9 as it stands (discovery passes and LWE rotation fail the per-query, per-cell 2x rule and no exception is permitted), with D6 (no observation index is authorized; LWE rotation without it failed 9/36 cells) and with D5 (no persisted cursor). D4 accepts periodic discovery only if D1 and D3 are satisfied; D7 prefers 25/75 with 50/50 as fallback. It would first need detector redesign and revalidation.**

**PROPOSED - NOT APPROVED.** This is a proposal for owner consideration only. It is not implemented, not scheduled and requires owner decisions before any implementation checkpoint. It introduces no migration or code.

Name: **D+F, periodic discovery with split poison-resistant windows.**

| Element | Proposal | Support |
|---|---|---|
| Discovery mechanism | Every k-th sweep (k per D4) runs a full two-stage discovery per detector: unseen candidates first, using a discovery window split oldest/newest per D7 | Discovery guarantee: I/S. Discovery pass cost: M, fails per-query 2x |
| Revisit mechanism | Other sweeps run least-recently-observed rotation of live observed findings, with its own budget | AMM passes per-query (M); LWE fails (M); bound I |
| Poison handling | Poison counted every sweep, never dropped or hidden; split window with at least half newest slots so valid findings progress at P >= window; durable attempt memory remains deferred | Split behavior: S (CP669). Query cost of the split: not shown to meet 2x |
| Budgets | Keep existing two-phase budgets (incident phase, then discrepancy phase with its own reserve); per-detector `n` and total `maxFindings`/time budget explicit with no defaults; discovery and rotation budgets separate | Existing behavior: tests. Separate budgets: untested |
| Overflow and incomplete status | DETECTION_CAP and processing truncation stay distinct; a rotation-only sweep reports `discoveryPerformed=false` and `incomplete=true` and is never CLEAN | Requirement from CP668; new status not implemented |
| Run summary metadata | Per detector: discoveryPerformed, discoveryScope (full or partial), window split, overflow, skipped, failed, valid-findings-not-observed estimate; allowlisted pure summary as today | Design |
| Concurrency coordination | Undecided: depends on D10 (advisory lock for direct/session pooling; lease row with fencing token for a transaction pooler). Overlapping sweeps must still report their own incomplete state | Unmeasured; no-duplicate-key property M |
| Restart behavior | To avoid a counter table, the discovery-due decision could be derived deterministically from the wall-clock interval index modulo k; stateless but depends on clock accuracy and a known cadence | I only; unvalidated |
| Operator observability | Surface per-sweep run summary fields; discovery age; poison skipped; never a bare 'clean' for rotation-only sweeps | Design |
| Future alerting | Not wired. Signals separated (skipped, failed, blocked valid findings, discovery incomplete); thresholds from the D8 method | Method only |
| Migration requirements | None required for the base proposal. Optional: observation index (D6), lease table (D10), attempt memory (deferred) - each separately approved | Design |
| Rollback plan | Base proposal is code-only: revert to the current sweep (the store is unchanged); an index can be dropped; a lease table would need its own rollback plan | I; untested |

**Supported by measurement:** current ordering starves; rotation passes AMM per-query; split windows keep progressing under poison; concurrent sweeps create no duplicate keys; discovery latency in sweeps in small simulations.
**Requires further validation:** discovery-pass cost for LWE (no measured formulation passes), whole-sweep cost, revisit intervals at P=200, restart/derived schedule, coordination, store write cost, behaviour at production volumes.
**Does not meet** the per-query 2x rule today for discovery passes; amortized or median interpretations would still leave LWE failing across the measured 36 cells at k=2, 5, 10. The proposal therefore needs either an LWE redesign or an owner decision under D3/D9 (no exception is granted here).

## 6. Unresolved risks

- No design passes the unchanged gate on both detectors (M).
- LWE discovery cost is unresolved under every interpretation measured (M/D).
- Whole-sweep cost for all seven detectors, plus store writes, is unmeasured (U).
- Poison is latent in production today (the unique ledger index prevents duplicate pairs), so poison resistance is insurance, but a future data-shape fault would stall 100%-oldest windows (S).
- Revisit under P=200 not established (U).
- Deployment topology, cadence and coordination unknown (U); elapsed-time bounds cannot be set.
- Planner behaviour for the index is size, state and limit dependent; one unexplained timing outlier (M).
- Small simulations (backlog 400-1,500); production scale unmeasured (U).
- All measurements were on one synthetic, default-configured machine; run-to-run variation of 20-30% exists in borderline cells (E1 s15).
- Two old CP663 scratch databases still exist; exact-name cleanup needs separate owner authorization (housekeeping, not a design risk).

## 7. Owner decision table

Allowed statuses: OPEN, OWNER APPROVED, OWNER REJECTED, DEFERRED. D1-D9 are OWNER APPROVED (recorded in CP672 on the owner's statement; no approval dates recorded). D10 is OPEN with a blank owner decision.

| ID | Decision | Status | Recommended default (not an approval) | Owner decision |
|---|---|---|---|---|
| D1 | Maximum discovery delay | OWNER APPROVED | (owner approved; see section 3) | APPROVED: Discovery delay is measured in completed sweeps. The numeric maximum is deferred until measurements and the deployment cadence are known. Skipped or incomplete discovery must be explicit. |
| D2 | Maximum old-backlog revisit delay | OWNER APPROVED | (owner approved; see section 3) | APPROVED: Old unresolved finding revisit delay is measured in completed sweeps. The numeric maximum is deferred until high-poison behavior is measured. Unobserved findings are never treated as resolved. Unestablished revisit guarantees must be reported incomplete. |
| D3 | Performance rule | OWNER APPROVED | (owner approved; see section 3) | APPROVED: Binding per-query, per-cell performance limit of <=2x the reference query. No averaging away failures. |
| D4 | Periodic discovery | OWNER APPROVED | (owner approved; see section 3) | APPROVED: Periodic discovery is conditionally acceptable if D1 and D3 are satisfied. Frequency is deferred. A sweep without discovery cannot report CLEAN. |
| D5 | Persisted cursor | OWNER APPROVED | (owner approved; see section 3) | APPROVED: Defer the persisted discovery cursor and migration until correctness is demonstrated under concurrent sweeps, restarts, poison records, and failed or incomplete batches. |
| D6 | Observation index | OWNER APPROVED | (owner approved; see section 3) | APPROVED: Defer the observation index and migration until representative-volume planner behavior, read-performance benefits, insert/update overhead, and migration/rollback costs are understood. No migration authorized now. |
| D7 | Poison-resistant window split | OWNER APPROVED | (owner approved; see section 3) | APPROVED: Preferred poison-resistant window candidate is 25% oldest / 75% newest; fallback 50%/50%. Further validation required. This is not implementation approval. |
| D8 | Poison alert threshold | OWNER APPROVED | (owner approved; see section 3) | APPROVED: No invented numeric poison-alert threshold. Base a future threshold on repeated poison skips, valid findings blocked, and incomplete discovery. Alert when approved discovery/revisit guarantees are threatened. Numeric threshold deferred. |
| D9 | Performance exceptions | OWNER APPROVED | (owner approved; see section 3) | APPROVED: Strict no-exceptions enforcement of D3. Every failing query cell requires redesign and revalidation. Changing this policy requires a new owner decision. |
| D10 | Deployment topology | OPEN | No recommendation; owner supplies facts |  |

## 8. Implementation acceptance criteria

Nothing below authorizes implementation. All must hold, and the owner must authorize the specific implementation checkpoint in writing.

- D10 decided by the owner (the only decision still OPEN). D1-D9 are recorded; D3 is the binding per-query, per-cell limit and D9 forbids any exception and requires redesign and revalidation of every failing query cell. Deferred numeric parameters (D1, D2, D4, D8) must be set by the owner before the checks that depend on them.
- The chosen design meets the chosen interpretation in every applicable cell, shown by a measurement checkpoint on a disposable cluster with plans, parallelism, spill and spread; no smoke-run evidence.
- R1 equivalence: detector result set and deterministic order equal the current implementation (CP668 R1).
- R2 no duplicate live incidents; RESOLVED immutable; audit append-only.
- R3 no silent truncation: overflow, caps, limits and failures each have their own field.
- R4/R5 explicit incomplete status when discovery was not performed; no false CLEAN in any combination of failure, overflow, truncation, skipped, rotation-only or cursor-partial sweeps.
- R6 no automatic resolution; observation does not change review status.
- R7 bounded work with explicit limits and no default numbers; two-phase budgets preserved.
- R8 safe concurrent execution; concurrent sweeps never conceal incomplete work; duplicate-work semantics documented.
- R9 poison visible and counted, window progress at P below the window, documented at P >= window.
- R11 the passing detectors and the discrepancy recorder (RETRY_EXHAUSTED) unchanged unless separately approved.
- R12 no scheduler, route, alert, operator UI or production wiring without separate approval.
- Any migration or index separately approved, with tested rollback. D5: the persisted cursor stays deferred until its correctness conditions are demonstrated. D6: the observation index stays deferred until its conditions are met; no observation-index migration is authorized.
- Topology facts supplied and coordination tested on the actual pooler type (D10).

## 9. Explicit stop conditions

- Stop if any required source evidence is missing or contradictory: record the gap and keep the affected decision OPEN (done in 2.2 and 2.3).
- Stop if any decision is marked approved without the owner's explicit written decision.
- Stop if a design requires a schema change, index or lease table that has not been separately approved.
- Stop if an equivalence, duplicate-key or false-CLEAN test fails.
- Stop if the gate (as interpreted) fails in any cell; do not average across cells or detectors to hide it.
- Stop before any database connection from a decision-register or review checkpoint.
- Do not start CP671 or any implementation automatically.

## 10. Final verification

- Git status line count: 420 (baseline 420); same count: true. Only scratchpad files were created.
- No repository file was modified; no database connection or migration occurred in CP670 or CP671; no production wiring, advisory lock, lease, index or real-money activity occurred. The two old CP663 scratch databases were not touched.
- CP671 inspected repository files for deployment clues (CP672 changed only the approval records) (DEPLOYMENT.md, deploy/nginx.conf.example, server/config/database.js, server/server.js timers, .env.example variable names only). The local .env was not opened.
- Files created: `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\CP670-OWNER-DECISION-REGISTER.md`, `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\cp670-decision-register.json`, generator `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\cp670-make-register.mjs`.