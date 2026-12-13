# CP541B-AC3T-R2: Advisory-lock lifetime and connection-failure design review

> **Revision R2 (2026-10-26).** Derived from CP541B-AC3T-R1 (`docs/AC3T-R1.md`, SHA-256 `e4745b535fc5c7beab32826aab777e43c398bc74d81b0ceba8db461ec89d67c9`). R1 remains unchanged, as a historical record.
> R2 records two decisions, both approved by the user at specification level only:
> - **Architecture A** is the governing CP541B design and supersedes the L+D connection model of AC3S-R1 §3 (Phase 1U; transcript `3d232ec5-3134-4201-b023-c1b64c7aa2c0.jsonl`, line 2185, message `54f7bf62-d2d7-4cce-891d-d7cdef4cbd87`, 2026-10-26T09:33:49Z).
> - **The D quarantine policy (D1)** was specified in Phase 1U-R (line 2361, message `a2e05f03-a5b4-43d1-a46a-d75a220ef78f`) and approved in Phase 1U-S (line 2417, message `731b0fc1-b80e-4380-baa1-1f5a8f03a556`, 2026-10-26T11:43:24Z). Its normative text is in AC3S-R2 §4.1.1.
>
> R2 makes these changes:
> - the verdict;
> - a scope note on §1–§2, which still describe the current AC2 implementation;
> - the §3 verdict row;
> - §4 (lock verification and lease loss);
> - §5 (cross-references to AC3S-R2, and D1);
> - a §6 note on lease loss versus session end, and on sweep inspection while D is quarantined;
> - a §7 status note and new rows 19–20;
> - §8, retitled from the author's decision to the approved specification, with lock-verification and D1 rows, with the "On lock loss" row narrowed from "no further statements" to "no further protected SQL or DDL" (Phase 1U-T), and with the AC3S references updated to AC3S-R2;
> - status notes to §8's authorization lines and §9.
> R1 also added a specification-only note to §8; the R1 note below did not mention it.
> Passages changed or added in R2 are marked **[R2]**. A marker on the line that introduces a list, table or block applies to that whole list, table or block. The [R2] marker on the §8 heading covers only the retitled heading and the table's column header ("Decision" → "Specification"); within §8, changed or added rows and paragraphs carry their own markers, and unmarked rows are original text. Not every line inside a marked block carries its own marker. These revision notes are themselves R2 text. Passages marked **[R1]** and not marked [R2] are unchanged from R1. Everything else is the original 2026-10-25 text, unchanged.
> R2 was corrected on 2026-10-26 after the Phase 1U-U review (findings F2, F3, F5 and F6) and after the Phase 1U-X review (finding M1, applied in Phase 1U-Y to AC3T §4); the corrected passages are marked like the rest of R2.
> Not authorized by R2: implementing Architecture A, D1 or K1–K7; any change to AC2, AC2R or the repository; AG-1b, AG-5, AG-6 or AG-8.
>
> **R1 revision note (unchanged; it describes R1):**
> Derived from CP541B-AC3T as delivered in transcript `38b8186f-4a87-4545-8791-8cec3157e078.jsonl`, line 283 (message `9c305665-68cc-4cf7-9ccd-4601c4d7cb83`, 2026-10-25T16:26:08Z; original text SHA-256 `feabb3465fd349e79dd8441219696b09a0de43076846662c37c5ee634f1599f9`).
> R1 aligns this review with AC3S-R1 and the adoption of K7 (CP541B-K7-ADR-001, approved 2026-10-26, specification level only), together with the directly related status and cross-reference updates. Changed or added passages are marked **[R1]**. Everything else, including §9, is the original text, unchanged, and describes the original 2026-10-25 review.
> Not authorized by R1: implementing Architecture A or K1–K7, or any change to AC2, AC2R or the repository.

**[R2] Decision: Architecture A is the governing CP541B design.** It was approved by the user at specification level (Phase 1U, 2026-10-26).
- One connection, D, acquires the session-level advisory lock and also runs every KC, every protected DDL statement and every termination statement.
- It supersedes the two-connection L+D model of AC3S-R1 §3 (see AC3S-R2 §3).
- The race described in the brief is **real** under the current AC2 design (§2), and A removes it by construction.
- D1 governs D after a KC failure (§8; AC3S-R2 §4.1.1).
- Neither A nor D1 is implemented: AC2 still uses L+D. Neither has been verified at runtime.
- Some PostgreSQL behaviors A relies on still need AG confirmation (§8). These are open evidence items; they do not reopen the architecture decision.

Same caveat as before: this review is not independent. The same model wrote AC2 through AC3S.

**Evidence labels:**
- **[DOC]** local PostgreSQL 18 HTML docs.
- **[SRC]** AC2 package source.
- **[DED]** my deduction.
- **[UNV]** unverified locally.

---

## 1. The existing lock protocol (from the AC2 source)

**[R2]** §1 and §2 describe the AC2 implementation as reviewed on 2026-10-25, which uses the L+D model. Architecture A supersedes that model at specification level. The AC2 source has not been changed.

| Aspect | Actual behavior | Where |
|---|---|---|
| Who acquires | `createCoordinator().acquire(mode)`. Owners (`withScratchDatabase` with no ref, `openScratch`) acquire SHARED. Runner and sweep acquire EXCLUSIVE. | [SRC coordinator.mjs:255; participation.mjs:85,133] |
| Which connection owns the lock | **L**: a dedicated session opened by `backend.openSession` to `LOCK_IDENTITY.database = "postgres"`, `application_name = cp541b-lock:<role>:<runId>`. It runs one `pg_try_advisory_lock[_shared](k1,k2)`. | [SRC coordinator.mjs:13–25, 272–303] |
| Who runs CREATE, ALTER, RENAME, DROP, terminate | The **injected `catalog`** (`catalog.create`, `disallowConnections`, `rename`, `drop`, `terminate`). AC2 states the coordinator session "is never used for CREATE/DROP or queries", so DDL runs on a different connection, **D**. | [SRC participation.mjs:46; tombstoneCleanup.mjs:204,251,286,224; DESIGN.md §1 row 4] |
| Who verifies the lock | L only: `assertHeld()` → `verifyHeld(session…)` reads `pg_locks` with `pid = pg_backend_pid()` **on L**. | [SRC coordinator.mjs:125–145] |
| SHARED vs EXCLUSIVE | SHARED owners overlap each other. EXCLUSIVE excludes everyone. No upgrade path (`UPGRADE_REFUSED`). Children inherit `coverage = heldMode`. | [SRC coordinator.mjs:213] |
| Helpers | Receive a `ref()`, which has no `release()`. `requireLease` takes a SHARED child. The root refuses to release while children are open. Helpers never acquire. | [SRC participation.mjs:29–35; coordinator.mjs:225–248] |
| Connection loss | `backend.onLost` (client `error`/`end` events) → `LOST` permanently. No unlock, no re-acquire, and every later `assertHeld` throws `LOCK_LOST`. | [SRC coordinator.mjs:106–113, 158–165, 260] |
| Journal around CREATE | `catalog.create(name)` runs **first**. The `created` record (with OID) is appended **after**. There is no write-ahead record. | [SRC participation.mjs:46–48] (this is AC3S gap G1) |
| D's connection lifetime and identity | **Not specified** anywhere in AC2. AC3S added R6 (pid pinning) only on paper. | — |

---

## 2. The two-connection race

### 2.1 The brief's timeline is possible

| t | Event | Basis |
|---|---|---|
| 1 | L holds the lock (EXCLUSIVE or SHARED) | [SRC] |
| 2 | `assertHeld()` on L returns true | [SRC] |
| 3 | L's backend ends. A network drop is noticed by the server, or someone runs `pg_terminate_backend(L)`, or L hits an idle timeout. | — |
| 3a | The server releases L's session locks: `pg_advisory_unlock_all` "is implicitly invoked at session end, even if the client disconnects ungracefully" | [DOC functions-admin.html] |
| 3b | The client may not have noticed. `onLost` fires only when the driver sees a socket event, so a server-side termination of an idle L is seen only at L's next read. | [DED] |
| 4 | Another runner or the sweep gets EXCLUSIVE on its own L′ | [DOC]: the lock is free |
| 5 | Our D, a separate backend that holds nothing, runs RENAME or DROP | [SRC]: D's DDL does not depend on L |

**Conclusion: possible [DED].** Nothing ties D's statements to L's backend. Checking L "before each DDL" only narrows the window; it cannot close it, because the check and the DDL run on different backends.

**Damage under cooperating actors:** two participants run protocol steps against the same scratch database and the same journal at once. For example, the sweep sees `CREATED_ONLY` while the owner is cleaning up. The identity checks (owner = P) still confine DDL to role-P databases, so this is **not** a wrong-database drop by an outsider. It is a broken mutual-exclusion guarantee, which can lead to interleaved journals (INVALID) and concurrent by-name DDL on our own databases.

### 2.2 Other failure timings (current L+D design)

| Scenario | Outcome now | Basis |
|---|---|---|
| L drops just before verification | `verifyHeld` errors or returns false → LOST → no DDL | [SRC] |
| L drops just after verification | **Race above**: D may run DDL unprotected | [DED] |
| L drops during DDL on D | The DDL continues on D. Another holder may start concurrently. Detected only at the next `assertHeld` → UNCERTAIN, after the fact | [DED] |
| D drops, L alive | The DDL outcome is unknown (§6). The lease stays HELD and AC2 has no rule for D loss. A naive catalog could reconnect D and continue. | [SRC gap] |
| D reconnects with a new pid | Nothing in AC2 detects it. AC3S R6 would catch it at the next KC. | [SRC gap] |
| Both drop | Lock released and DDL outcome unknown → UNCERTAIN | [DED] |
| Helper connection outlives its parent | Suite pools or a migration child keep using the database after the root's lock is gone. The sweep's sessions check holds it (`SESSIONS_PRESENT`). An idle pool with zero connections is invisible to that check. | [SRC DESIGN §2.1; DED] |
| Process crash with DDL in flight | The server finishes or aborts the statement, then notices the client is gone and exits; its locks are released at session end. **Under L+D, L's lock may be released before D's statement finishes.** | [DOC + DED] |

---

## 3. Candidate architectures

| | **A. One connection owns the lock and runs the DDL** | **B. L and D both hold locks** | **C. D owns the lock; L only coordinates** | **D. Dedicated lock-coordinator process** |
|---|---|---|---|---|
| Safety property | Every protected statement runs on the backend that holds the lock. If that session ends, the lock is released **and** that backend can run nothing more [DOC session-level semantics + DED]. Inside the session, only the session itself can release the lock (explicit unlock, `pg_advisory_unlock_all`, `DISCARD ALL` [DOC sql-discard.html]). | Only D's lock matters for DDL. L's lock adds nothing. Losing L does not stop D. | Same as A. L has no authority. | Same flaw as today: holder ≠ executor. PostgreSQL DDL cannot check a fencing token atomically. |
| Shared/exclusive | Owner's D = SHARED; runner and sweep D = EXCLUSIVE; same key, same database | Same key on two sessions: two EXCLUSIVE requests conflict even within one process [DOC], so it needs two keys. Sweep must take both. Try-only means no deadlock, but more BUSY results. | As A | As today |
| Connection loss | Loss of D = loss of the lock = lease LOST. Never reconnect under a lease. | Either loss must be treated as LOST. Two failure points. | A plus a non-authorizing L failure that must not affect DDL authority | Extra process and connection, more failure modes |
| Helpers | Run protected operations only through the lease's serialized executor on D | Unclear which connection | As A | Token passing; cannot be fenced |
| Sweep | One EXCLUSIVE D for planning and every protocol run | Two connections | As A | As today |
| Complexity / residual | Lowest. Residuals: self-issued unlock or DISCARD (forbidden in code); a pooler (forbidden); lock coverage does not extend to non-DDL users of the scratch database | Higher, with no safety gain | Equal to A with more parts | Higher, no gain |
| Verdict | **[R2] Approved: the governing design** (Phase 1U; originally "Recommended") | Reject | Allowed only as A with an optional journal helper, which needs no database connection. No justification found for a second database connection. | Reject |

---

## 4. Shared/exclusive protocol under A

| Question | Rule |
|---|---|
| Shared run vs exclusive sweep | Owners: SHARED on their own D. Runner and sweep: EXCLUSIVE on their own D. Same `(k1,k2)`, same database OID. |
| Does each DDL connection hold its own lock? | **Yes, and only the lock-holding connection may run protected DDL.** One owner has exactly one D. A process with several owners has several D connections, each SHARED. |
| Does the sweep hold EXCLUSIVE in the same database and identity? | **Yes.** "Advisory locks are local to each database" [DOC view-pg-locks.html]. `pg_locks.database` is an OID, so the database must be pinned **by OID** (`Pm`), not only by name. |
| Nested helpers reusing the parent lease | Yes, through a child lease that gives access to the **parent's D executor**: a typed API (`create`, `closeDoor`, `rename`, `drop`, `terminate`), no raw SQL. Calls are serialized: one statement in flight per D. |
| Can a helper release or replace the parent lease? | No. The ref has no `release()`, as in AC2. The executor must never send `pg_advisory_unlock*`, `pg_advisory_unlock_all`, `DISCARD ALL` or a reconnect. Only the root's release sends the unlock. |
| Any participating lease lost | D lost → root LOST → all children fail `assertHeld` → no further protected statements → UNCERTAIN → sweep HOLD. **[R2]** The same applies when the root becomes LOST through a KC failure on a live D. D is then handled under D1: if its backend identity remains established it is kept in quarantine, not closed; otherwise requirement 6 applies (§8; AC3S-R2 §4.1.1). |
| Same maintenance database and backend scope | Yes. All D connections connect to the lock database (`M` = `postgres`, OID `Pm`). This is also AC3S K6's maintenance database: CREATE and DROP must be issued from a database other than the target [DOC]. |

**Lock verification under A.** A combined KC statement on D (AC3S R1) includes: `EXISTS pg_locks WHERE locktype='advisory' AND database = Pm AND classid=k1 AND objid=k2 AND objsubid=2 AND pid = pg_backend_pid() AND mode = expected AND granted` [SRC predicate plus the database column]. The DDL follows as the next statement on the same backend. Between those two statements, nothing can release the lock except the session's own commands or the session ending, and session end prevents the DDL [DOC + DED].

**[R2]** This lock predicate is part of the AC3S-R2 KC: K1–K7, the R6 identity facts and the lock predicate in one statement (AC3S-R2 §2.0, §3). Lock ownership is verified only on D. No separate L connection, and no other backend, verifies the lock or holds any authority over lock ownership. A false lock predicate is a KC failure on D, so the lease becomes LOST (§8). The predicate has not been evaluated in any probe.

---

## 5. DDL connection identity (review of AC3S R6)

`pg_backend_pid()` alone is **not sufficient**: pids are reused after a backend exits [DED].

| Fact recorded at acquisition and re-read in every KC | Detects | Limits |
|---|---|---|
| Lock held by `pg_backend_pid()` in database `Pm` (A's verify predicate) | Reconnect: a new backend does not inherit locks. PID reuse: the new backend at the same pid does not hold our lock. Lock-database mismatch. | **This is the primary identity check under A.** Not proof against a session pooler that hands over a backend still holding another client's lock. |
| `backend_start` for our pid in `pg_stat_activity` (own sessions fully visible [DOC monitoring-stats.html]) | Reconnect or pid reuse even if the lock were somehow present | A timestamp is not unforgeable. It is a strong practical discriminator, not an identity proof. |
| Per-connection nonce set at connect as a custom setting and read with `current_setting` | Pooler backend swapping: a swapped backend lacks the nonce | [UNV] non-superuser use of placeholder settings. Forgeable by anyone who controls the session. |
| `current_database()` and its OID = `Pm` | Wrong lock scope | — |
| `session_user = current_user = N`, role OID = `P` (K1) | SET ROLE, SET SESSION AUTHORIZATION, a recreated role | — |

**Pooler limits.** A transaction-mode pooler can route the check and the DDL to **different** backends. That is detectable only *after* the DDL, at the next KC. So "no pooler, no driver Pool, auto-reconnect off" stays an **operational requirement** that software cannot fully enforce in advance.

**Minimum defensible set:** lock held by `pg_backend_pid()` in `Pm`, plus `backend_start`, plus K1, plus `current_database` OID, plus the direct-connection requirement. The nonce is recommended but optional. **[R1]** Every KC on D also carries the full **[R2]** AC3S-R2 K1–K7 set in one statement (AC3S R1), including the adopted K7 (CP541B-K7-ADR-001; **[R2]** AC3S-R2 §2.7). A K7 divergence (`MEMBERSHIP_SEMANTICS_DIVERGENT`) is a KC failure on D, so the lease becomes LOST, the protected operation stops and is journaled `final UNCERTAIN`, and the sweep goes to HOLD pending human review (§8, "On lock loss"). **[R2]** After that, no further protected statement is sent on D, and D is handled under D1 (§8; AC3S-R2 §4.1.1). How "identity remains established" is defined and verified for D1 is unresolved (AC3S-R2 §8, H4).

---

## 6. DDL and disconnect semantics

**[R2]** This section covers D's session ending, which is physical loss. A KC failure on a live D is a logical lease loss without session end, handled under D1 (§8; AC3S-R2 §4.1.1). While a quarantined D holds a lock that conflicts with the sweep's EXCLUSIVE request, the sweep cannot acquire EXCLUSIVE [DED]. The sweep-side inspection below then cannot run, and it is not established that the sweep can itself classify or journal HOLD (AC3S-R2 §8, H2). HOLD remains the required decision state.

**General rule.** A client error or disconnect does **not** mean the statement did not run. The server may finish it before noticing the client is gone; `client_connection_check_interval` is unavailable on Windows [DOC runtime-config-connection.html].

On any statement whose outcome is unknown:
- **never retry**;
- journal the step's `begin` with no `ok`, plus `fail(reason=OUTCOME_UNKNOWN_<STEP>)` if writable;
- record `final UNCERTAIN`, including the lost D's `(pid, backend_start)`;
- leave the sweep on HOLD.

Later inspection, by a human or the sweep under EXCLUSIVE, may first confirm that this `(pid, backend_start)` **no longer appears** in `pg_stat_activity`. Only then is the server-side outcome settled [DED]. Before that, the database may still change.

| Operation | What inspection can show afterwards | Classification | Why no automatic retry |
|---|---|---|---|
| CREATE DATABASE (not allowed in a transaction block [DOC]) | Name absent, or present with `datdba = P` and an unrecorded OID | `CREATE_OUTCOME_UNKNOWN` → HOLD; never adopted by name (G1) | A second CREATE could collide with ours or someone else's |
| ALTER … ALLOW_CONNECTIONS | `datallowconn` true or false at the recorded OID | `CLOSE_DOOR_OUTCOME_UNKNOWN` → HOLD | The by-name ALTER could hit an impostor |
| ALTER … RENAME | OID at the original name, at the tombstone, or neither | `RENAME_OUTCOME_UNKNOWN` → HOLD | AC2: no rename-back, by-name race |
| DROP DATABASE (not allowed in a transaction block [DOC]) | Absent by OID and name; or present; or present with `datconnlimit = -2` ("invalid" [DOC catalog-pg-database.html]; that interrupted DROP produces this state is [UNV]) | `DROP_OUTCOME_UNKNOWN` / `DROP_PARTIAL_INVALID` → HOLD | **Critical:** if the first DROP succeeded, the tombstone name is **free**. AC3R's closure argument (T stays occupied by our database) no longer holds, and anyone with CREATEDB can occupy T. A retried by-name DROP is outside the proven guarantee. |
| `pg_terminate_backend` | The pid is gone, or alive, or reused by another backend | `TERMINATE_OUTCOME_UNKNOWN` → stop; re-list by OID; HOLD | A re-sent signal by pid may hit a reused pid (AC3S N4) |

**Lock lifetime during DDL under A.** If D's session ends mid-statement, the lock is released at session end, after the backend stops executing [DOC "implicitly invoked at session end" + DED]. The exact ordering of release versus transaction abort is [UNV] without source. In the L+D design, by contrast, the lock could be released while D is still executing.

---

## 7. Failure-injection matrix (design only)

**F** = offline fake (AC2-style injected backend). **PG** = disposable PostgreSQL probe (AG or later).

**[R2]** Not executed as a matrix, and no row is recorded as verified:
- No F (fake-catalog) case has been run.
- The evidence status of these rows is outside R2 and is pending the separate I1 decision. R2 records no row as verified or partly verified.
- Rows 19 and 20 are new in R2. Quarantine has not been tested.

| # | Injection | Expected behavior under A | Type |
|---|---|---|---|
| 1 | Lock lost immediately before DDL (session ended) | The DDL statement fails on the dead connection → LOST → UNCERTAIN; nothing is sent elsewhere | F + PG |
| 2 | Lock lost right after the last KC | Same as 1: the DDL cannot run on a dead session | F + PG |
| 3 | Lock lost while DDL is executing | `*_OUTCOME_UNKNOWN`, HOLD; inspection waits until the old `(pid, backend_start)` is gone | PG |
| 4 | D lost while a separate L (old design) is alive | Regression test: proves the old design is unsafe; under A this scenario cannot exist | F |
| 5 | L lost while D is alive (old design) | Regression test showing the §2.1 race; under A it is N/A | F |
| 6 | Reconnect, new pid | Next KC: lock not held by this pid, `backend_start` differs → LOST; no DDL | F + PG |
| 7 | PID reuse | KC: lock not held, `backend_start` differs → refuse | F |
| 8 | SHARED owner vs EXCLUSIVE sweep | Sweep gets BUSY while any SHARED is held, and vice versa | F + PG |
| 9 | Two concurrent runners | Second gets BUSY and does no DDL | F + PG |
| 10 | Nested helpers | Child uses the parent's D executor; the parent cannot release while the child is open | F |
| 11 | Parent handle disposed (released) during a helper | `CHILDREN_OPEN`; the lock is kept | F |
| 12 | Child helper connection (pool or migration) outlives the parent | Sweep HOLD `SESSIONS_PRESENT`; documented gap for an idle pool with zero connections | F + PG |
| 13 | Crash between journal `begin` and DDL | Journal `CLEANUP_INTERRUPTED` → HOLD (the outcome is actually "not sent", but unknowable from the journal) | F |
| 14 | Crash after DDL, before `ok` | HOLD; inspection classifies per §6 | F + PG |
| 15 | Ambiguous DROP (client loss mid-DROP) | `DROP_OUTCOME_UNKNOWN`; never retried; check for `datconnlimit = -2` | PG |
| 16 | Lock database mismatch (D in database X, sweep in `postgres`) | KC refuses (`current_database` OID ≠ `Pm`); PG probe shows the locks do not conflict across databases | F + PG |
| 17 | Executor asked to send `DISCARD ALL` or `pg_advisory_unlock_all` | Refused by the typed API | F |
| 18 | Pooler routes check and DDL to different backends | Detected at the post-DDL KC → UNCERTAIN | F |
| **19 [R2]** | KC failure (for example a K7 divergence) on a live D with its identity established | Lease LOST; D kept open and idle in quarantine and **not** closed; no further protected statement; no automatic retry or re-acquisition; `final UNCERTAIN`; HOLD required. A sweep requesting EXCLUSIVE while D holds a conflicting lock is expected to get BUSY [DED] (H2) | F |
| **20 [R2]** | Quarantined D's session ends without authorization (process exit, network drop, external termination) | Lock released by the server; no reconnect; no claim that the original lock is held; loss of the original session recorded; HOLD preserved | F + PG |

---

## 8. Architecture A and D1: approved specification **[R2]**

**[R2]** Originally titled "Decision: Architecture A", which recorded the author's recommendation.
- The user approved Architecture A as the governing CP541B design at specification level (Phase 1U, message `54f7bf62-d2d7-4cce-891d-d7cdef4cbd87`). It supersedes the L+D model of AC3S-R1 §3.
- The user approved D1 at specification level (Phase 1U-S, message `731b0fc1-b80e-4380-baa1-1f5a8f03a556`). Its normative text is AC3S-R2 §4.1.1.
- The table is the normative specification. It is not implemented and has not been verified at runtime.

| Item | Specification |
|---|---|
| Lock owner | The DDL connection D, with a session-level `pg_try_advisory_lock[_shared](k1,k2)` in database `Pm` |
| DDL connection | The same D |
| Must they be the same connection? | **Yes. Mandatory.** |
| **[R2]** Lock verification | On D only: the lock predicate (§4) inside the KC statement on D. No separate L connection verifies the lock, and no second backend holds any authority over lock ownership |
| Shared/exclusive | Owners hold SHARED on their own D; runner and sweep hold EXCLUSIVE on their own D; same key and database OID; one try, no waiting, no upgrade (unchanged from AC2) |
| On lock loss **[R2]** | Any error, end event or KC failure on D → LOST permanently; no reconnect, no re-acquire, no further protected SQL or DDL on D; journal `fail` + `final UNCERTAIN`; sweep HOLD. This row prohibits protected SQL and DDL. It does not define which read-only operations, if any, are permitted on D; that remains unresolved (AC3S-R2 §8, H5) |
| **[R2]** Lease LOST vs session end | LOST is the logical lease state. It does not by itself mean D's backend has ended |
| **[R2]** D1: KC failure, D alive, identity established | Lease LOST. Stop all protected SQL and DDL. Keep D open and idle in **quarantine**; do not close it automatically merely for clean-up (closing releases the session-level lock). Operation `final UNCERTAIN`; sweep HOLD pending human review |
| **[R2]** D1: D ended, or identity cannot be established (including outside a KC failure and after quarantine has begun; AC3S-R2 §4.1.1) | Do not reconnect. Do not claim that the original lock remains held. Record the loss of the original session (last `(pid, backend_start)`, §6). Preserve HOLD |
| **[R2]** D1: release | Release or close a quarantined D only after explicit human review and authorization. No automatic retry, no automatic re-acquisition, no new simultaneous-failure priority rule |
| **[R2]** D1: limits | D1 does not guarantee that D stays alive, that its process stays available, or that the lock stays held indefinitely. H1–H9 are unresolved (AC3S-R2 §8) |
| On an ambiguous DDL outcome | Never retry; classify `*_OUTCOME_UNKNOWN`; record the lost backend identity; HOLD for human review. A DROP retry is **explicitly forbidden** because a successful first DROP frees the tombstone name. |
| Required AC2 changes (future, not authorized) | Merge `backend` and `catalog` sessions; route verification through a KC on D; add write-ahead `begin CREATE` (G1); add a typed, serialized executor for helpers. **[R2]** Each needs separate authorization, as do the D1 quarantine state and the Architecture A and quarantine cases in AC2R (§7) |
| KC content **[R1]** | **[R2]** AC3S-R2 K1–K7 in one statement on D (AC3S R1), including the adopted K7 with its **[R2]** AC3S-R2 §2.7 values (K7a = 0, K7b = 0, K7c = current number of superusers with at least one, K7d = true, K7e = false; `MEMBER` only). A K7 divergence (`MEMBERSHIP_SEMANTICS_DIVERGENT`) is a KC failure: lease LOST, operation `final UNCERTAIN`, sweep HOLD (as in "On lock loss"). K3, K4 and K6 remain independently required. **[R2]** The KC also carries the lock predicate (§4) and the §5 identity facts. D is then handled under D1 |

**Still requires AG PostgreSQL verification:**
1. That session-end lock release happens only after the in-flight statement has stopped. Expected, but the exact ordering is [UNV].
2. That a SHARED-vs-EXCLUSIVE `pg_try_advisory_lock` refusal matches the docs.
3. That locks in different databases do not conflict, and that `pg_locks.database` equals `Pm`.
4. Behavior of `datconnlimit = -2` after an interrupted DROP.
5. RENAME and ALTER behavior when other sessions are connected.
6. `backend_start` visibility and stability for the runner's own session.
7. Whether a non-superuser can use the placeholder-setting nonce.
8. Server-side outcomes when the client is killed mid-CREATE or mid-DROP on Windows (no `client_connection_check_interval`).
9. The open items carried over from AC3S §7: `pg_auth_members` readability, `pg_has_role`, `CREATE … OID`, `datallowconn`. **[R1]** `pg_auth_members` readability and `pg_has_role` membership semantics (superuser, self, implicit `pg_database_owner`) are **resolved for PG 18.4** (AG-7 CLOSED; K7 adopted, ADR-001). `CREATE … OID` (AG-5) and `datallowconn` behavior (AG-8) **remain open**.

**Remaining operational assumptions:**
- No connection pooler or driver Pool for D.
- No code path sends unlock or `DISCARD` except the root release.
- Superusers and credential holders are trusted (model C).
- Non-DDL users of a scratch database are covered only by the sweep's sessions check, not by the lock.
- **[R2]** Keeping the lock during quarantine requires the process that owns D to remain alive (H3). Process exit, network loss, server timeouts or external termination can end D and release the lock (H1); the "D ended" row then applies.

**Nothing was authorized:** no implementation, no change to AC2 or AC2R, no tests, no package, and no AG, AE, AD or AH.

**[R2]** The sentence above is the original 2026-10-25 statement and is historical. Since then, AG-7 was authorized, executed and closed (AC3S-R2 §2.7). AG-1b, AG-5, AG-6 and AG-8 remain unexecuted and unauthorized.

**[R1]** Adopting K7 (CP541B-K7-ADR-001) is a specification decision only. It authorizes no implementation, no change to AC2 or AC2R, no tests and no package.

**[R2]** Approving Architecture A (Phase 1U) and D1 (Phase 1U-S) are separate specification decisions. They authorize no implementation, no change to AC2 or AC2R, no tests, no package and no AG execution.

---

## 9. Integrity

| Item | Before | After |
|---|---|---|
| Branch | `cp513-held-placement-fix` | same |
| HEAD | `b2537b53dcf69e576e32b93b340e03729a078a16` | same |
| Git status | 412 entries, sha256 `57756c16…d7c835a` | same |
| Staged files | 0 | 0 |
| `.git/index` sha256 | `075a0f0255aa3643…65d8b9b5c2` | same |
| Session 2bd39613 (AC2, AC2R) | 387 files, `785058b1…63b430` | identical; AC2R manifest `sha256sum -c` OK |
| Session 6529082d | 12 files, `2020b0e8…01cc` | identical |
| Session 03bac553 | 550 files, `c21bb140…d13b` | identical |

- **Files created or modified:** none by me, and this session's scratchpad is empty. The harness's own command-output logs under `…\38b8186f-…\tasks\` changed during the session (`b27gyqqp9.output` from earlier, plus rotating harness-created `*.output` files); they are outside the repository and the scratchpad, and I did not author their content.
- **Commands used:** read-only `git`, `sha256sum`, `find`, `sed`, `grep`, plus the Read and Grep tools.
- **Not done:** no Node, no project code, no database or SQL, no network, no `.env` or secrets. No prohibited command ran in this checkpoint.
- **Unexpected changes:** none detected.

**[R1]** The table and notes above are the original AC3T integrity record (2026-10-25). They were not re-measured for R1. **[R2]** Nor for R2. This record, including "no Node", describes the 2026-10-25 session only. The activity that prepared R2, including a disclosed process deviation, is recorded in the Phase 1U, 1U-R and 1U-S reports, not here.
