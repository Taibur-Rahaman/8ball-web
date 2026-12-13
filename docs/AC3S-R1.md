# CP541B-AC3S-R1: K1–K7 privilege-check specification and fail-closed review

> **Revision R1.** Derived from CP541B-AC3S as delivered in transcript `38b8186f-4a87-4545-8791-8cec3157e078.jsonl`, line 203 (message `56e271d0-7550-4d71-9c31-e5cec82eae59`, 2026-10-25T16:20:25Z; original text SHA-256 `091bf475a3ddf93a5c5701ee8c9f43af9866eb82c0300a7a8fefe2dfd092737d`).
> R1 records the adoption of K7 (CP541B-K7-ADR-001, approved 2026-10-26, specification level only) and the updates that follow directly from it: consistency edits where K1–K6 or an optional K7 was listed, evidence-status updates where AG-7 resolved an item that was open, and the related cross-references. Changed or added passages are marked **[R1]**. Everything else, including the preamble below and §10, is the original text, unchanged, and describes the original 2026-10-25 review.
> Not authorized by R1: implementing K1–K7, or any change to AC2, AC2R or the repository. Threat model C and gaps G1–G3 remain pending.

**Before you rely on this report, three things:**

1. **Node was run once.** While choosing a transcript parser I ran `node -v`, a version check. No project code, script or module ran, but the brief prohibits running Node. Details are in §8.
2. **Not an independent check.** The same model wrote AC2, AC2R, AC3, AC3R and this specification.
3. **Where the AC3R text came from.** AC3R exists only as a chat reply. I read it from the session transcript `~/.claude/projects/D--Projects-8ball-web/2bd39613-….jsonl` (line 796), using read-only `sed` and `perl`.

**Evidence labels:**
- **[DOC]** local PostgreSQL 18 HTML docs, `C:\Program Files\PostgreSQL\18\doc\src\sgml\html\`.
- **[SQL]** local `…\18\share\*.sql`.
- **[HDR]** catalog headers, as cited by AC3R.
- **[DED]** my deduction from those sources.
- **[UNVERIFIED]** cannot be established from local evidence.

---

## 1. Verdict

**READY FOR HUMAN REVIEW, as a specification only.** **[R1]** The §7 items that concern K7 (`pg_auth_members` readability and `pg_has_role` membership semantics) are resolved (AG-7 CLOSED), and K7 is adopted (CP541B-K7-ADR-001). The other §7 items remain open. The safeguard itself stays **BLOCKED** until the remaining AG items (§7) are resolved and a human accepts threat model C.

This review found things AC2 and AC3R missed. Two of them change the design:

| # | Finding | Evidence | Effect |
|---|---|---|---|
| N1 | `pg_terminate_backend(pid)` "returns true whether the process actually terminates or not" unless a timeout is given. | [DOC functions-admin.html] | AC2's `TERMINATION_CONFIRMED` check proves only that the signal was sent. The re-list (`SESSIONS_REMAIN`) is the only real confirmation. The spec requires a timeout and a re-list. |
| N2 | A **non-superuser** CREATEROLE role that creates a role is automatically granted it back "WITH ADMIN TRUE, SET FALSE, INHERIT FALSE". | [DOC user-manag.html, role-attributes.html] | A runner role provisioned by a non-superuser always has a `pg_auth_members` row, so K3 fails, and that is correct: the creator can grant membership in the runner. Operational rule: a superuser must create the runner, or that grant must be revoked. |
| N3 | "Advisory locks are local to each database." | [DOC view-pg-locks.html] | Every participant must take the lock in the same database. The coordinator session must verify `current_database()` equals `LOCK_IDENTITY.database`. AC2 pins that database but does not verify it. |
| N4 | A pid can be reused between listing a session and terminating it. | [DED] | With K4 = 0, the runner can only signal backends of its own role [DOC functions-admin.html]. The victim would be another cooperating session of the same role. The spec narrows this window but cannot close it. |
| N5 | `pg_database_owner` membership is implicit and has no `pg_auth_members` row. | [SQL information_schema.sql:243–257, `applicable_roles` adds it with a UNION] | Corroborates AC3R. K4 cannot see it, so K6 is needed. |
| N6 | Members of the runner role may terminate runner backends. | [DOC functions-admin.html] | One more capability that K3 = 0 removes. `pg_signal_backend` holders keep this ability, but it is denial of service only. |

---

## 2. K1–K7 specification

### 2.0 Rules that apply to every check (KC)

| Rule | Specification |
|---|---|
| R1 One statement, one connection | K1–K7 (**[R1]** K7 adopted) are evaluated in **one SELECT on the connection that will issue the DDL**, returning exactly one row of facts. [DED] One statement reads one snapshot, so the facts are mutually consistent. They are still not atomic with the following DDL. |
| R2 Qualified names | Every relation and function is written `pg_catalog.x`. This avoids search_path and `pg_temp` shadowing. |
| R3 Strict decoding | Exactly 1 result row and every column non-NULL. Booleans must be exactly `true` or `false`. OIDs are compared as canonical decimal strings, never as JS numbers. Counts must be exact integers. |
| R4 Any anomaly fails closed | Any error (including SQLSTATE 42501 permission denied), 0 or >1 result rows, NULL, a type mismatch or an unexpected value refuses the DDL. The run becomes UNCERTAIN. |
| R5 Pinned inputs | Configuration, set by a human at provisioning, never discovered at run time: runner role name `N`, runner OID `P`, maintenance database name `M`, maintenance OID `Pm` (recommended), cluster `system_identifier`. |
| R6 Backend identity | Each KC returns `pg_backend_pid()`. It must equal the pid recorded when the DDL connection was opened. This detects a pooler or driver reconnect swapping the backend. |
| R7 Record on failure only | The KC row is not journalled on success; AC2's `begin`/`ok` already cover that. On failure it goes into the `fail` record. |

Exact SQL text is **not** given here. The predicates are specified, but whether the final SQL behaves exactly as intended is UNVERIFIED until AG runs it as the real runner role. **[R1]** The K1–K7 predicates have since been run as the real runner role on PostgreSQL 18.4 (Phase 1L P1; Phase 1N-E AG-7R probe, SHA-256 `4e578950d8a6f686deae033ab320142f282ec2a29b5a9709c5e114481ea94f12`). That SQL is evidence, not normative text.

### 2.1 Check table

| | Exact property | Catalog / function | Inputs → expected output | Kind | Visibility needed | Can change after the check? By whom? | Essential for closing the tombstone race? |
|---|---|---|---|---|---|---|---|
| **K1** Effective identity | Session runs as the pinned role with no SET ROLE, and that role has not been recreated | `current_user`, `session_user` [DOC functions-info.html]; `pg_roles` (publicly readable [DOC view-pg-roles.html]); `pg_backend_pid()` | `current_user = session_user = N`; exactly 1 `pg_roles` row with `rolname = N`, and its `oid = P`; pid = recorded pid | Contextual, per session | Public | `SET ROLE` by our own process (code bug); recreating the role needs a superuser, or a CREATEROLE role with ADMIN on the runner (none if K3 passes) | **Essential, indirectly.** It gives K3 and K5 their meaning: they compare against `P`, so the session must actually be `P`. |
| **K2** Role attributes | See §2.3 | `pg_roles` row for `P` | `rolsuper=false`, `rolcreatedb=true`; `rolcreaterole`, `rolreplication`, `rolbypassrls` all `false` | Direct (attributes are "never inherited" [DOC role-membership.html]) | Public | Superuser; CREATEROLE with ADMIN on the runner (excluded by K3) | **No** (see §2.3). `rolcreatedb` is a functional prerequisite. The rest are defense in depth. |
| **K3** No incoming membership | No role is a member of `P` in any form | `pg_auth_members WHERE roleid = P` | count = **0**. Any row (any grantor, any options) fails | Direct check, valid transitively **only because it requires zero** | **[R1]** Readable as the runner (§7; AG-7) | Superuser only. Granting needs ADMIN on `P`; K3 = 0 shows nobody has it; "a role is not considered to hold ADMIN on itself" [DOC sql-grant.html] | **Yes. This is the essential check.** |
| **K4** No outgoing membership | `P` is a member of no role | `pg_auth_members WHERE member = P` | count = **0** | Direct, valid transitively for zero | **[R1]** Readable as the runner (§7; AG-7) | **Yes, by actors inside model B**: anyone with ADMIN on some role G can `GRANT G TO runner` | **No.** Defense in depth: bounds the blast radius. |
| **K5** Target identity | The name currently points at the recorded database, owned by `P`, and it is not a template | `pg_database` by `datname`, and by `oid` | See §2.5 for each phase | Direct | `pg_database`: public is assumed [UNVERIFIED that every column is readable] | Owner (`P` sessions) or superuser [DOC sql-alterdatabase.html, sql-dropdatabase.html] | **Yes** for "the DDL targets ours". The race closure itself rests on name occupancy plus owner-only DROP/RENAME, not on OID. |
| **K6** Maintenance database | Connected to `M` (OID `Pm`), which is not the target and not owned by `P` | `current_database()`; `pg_database` row for `M` | `current_database() = M`; exactly 1 row; `oid = Pm`; `datdba ≠ P`; `M ≠` target name or tombstone name | Contextual | Public | `M`'s owner or a superuser | **No.** Keeps K4's zero claim honest (no hidden `pg_database_owner` membership). |
| **K7** Membership cross-check (**adopted [R1]**, CP541B-K7-ADR-001) | The server's own membership logic agrees with K3, K4 and K6 | `pg_has_role(·, ·, 'MEMBER')` over `pg_roles`, evaluated as K7a–K7e (§2.7); `MEMBER` only, never `USAGE` or `SET` | K7a = 0; K7b = 0; K7c = current number of superusers (at least 1); K7d = true; K7e = false (§2.7) | Transitive; K7b and K7e also depend on the current database (contextual) | Public function [DOC]; behavior observed on PG 18.4 (§2.7) | As K3/K4 | **No** for closing the race. **Required** as defense in depth (§2.7); never compensates for a K3, K4 or K6 failure. |

### 2.2 K1: detecting SET ROLE and a recreated role

| Condition | How it is detected | Status |
|---|---|---|
| `SET ROLE x` | `current_user ≠ session_user` | [DOC functions-info.html] |
| `SET SESSION AUTHORIZATION` | `session_user ≠ N`. Only a session started by a superuser can do this [DOC] | DOC |
| SECURITY DEFINER context | `current_user` differs inside it. KC must never run inside a function | DED |
| Role dropped and recreated under the same name | `pg_roles.oid ≠ P` | [DED] A new role gets a new OID. OID reuse after wraparound is theoretically possible and is **not** detectable. |
| Recreated role still owning the scratch database | Not possible as such. K5 requires `datdba = P`, so a database owned by a recreated role (OID ≠ P) fails K5 | DED |
| Dropping a role that still owns databases | Believed to fail [UNVERIFIED locally]. So recreating the runner mid-run would need a superuser to reassign first, which is outside B | UNVERIFIED |
| Pooler or driver reconnect | pid ≠ recorded pid (R6) | DED |
| Maintenance database identity | Checked in K6 | — |

Re-pinning `P` is **never automatic**. An OID mismatch means a human must re-provision.

### 2.3 K2: which attributes matter for safety

| Attribute | Required value | Role in the guarantee |
|---|---|---|
| `rolcreatedb` | `true` | **Functional.** CREATE needs it [DOC sql-createdatabase.html], and so does RENAME for non-superuser owners [DOC sql-alterdatabase.html]. Without it the DDL fails anyway; checking first avoids creating something that cannot then be renamed. It is not a safety property. |
| `rolsuper` | `false` | **Defense in depth, strongly recommended.** It does not affect whether an outsider can clear T (AC3R C2). It does bound what the runner's own by-name DROP and terminate can hit: a superuser runner could drop any database and terminate any backend. It also stops AC2's "only our own databases and sessions" mitigation from evaporating. Refuse anyway. |
| `rolcreaterole` | `false` | **Defense in depth.** A CREATEROLE runner still cannot grant itself to others ("not ADMIN on itself"). It only enlarges credential-misuse damage. |
| `rolreplication`, `rolbypassrls` | `false` | **Defense in depth.** Unrelated to the race; least-privilege only. |
| Others (`rolinherit`, `rolconnlimit`, `rolvaliduntil`) | not checked | `rolinherit` is irrelevant once K4 = 0. Not every attribute is needed. |

### 2.4 K3 and K4: what zero rows does and does not catch

**K3 (`roleid = P`).**

| Case | Caught? | Why |
|---|---|---|
| Direct membership | Yes | It is a row |
| Transitive membership (A→B→P) | Yes | [DED] Every chain into P ends in a row with `roleid = P`. Zero such rows means no chain. |
| Multiple grantors | Yes | Rows are unique per (roleid, member, grantor) [DOC/HDR]. Any row fails. |
| ADMIN OPTION holder | Yes | In PG 16+ ADMIN exists only as `admin_option` on a membership row [DOC sql-grant.html], and that row has `roleid = P` |
| INHERIT false / SET false | Yes | The row exists whatever its options. The check **never interprets options**. |
| CREATEROLE auto-grant (N2) | Yes | A real row with the bootstrap superuser as grantor |
| **Exception 1: superusers** | **No** | They need no row and bypass checks [DOC role-attributes.html] |
| **Exception 2: implicit memberships** | None known *into* an ordinary role | `pg_database_owner` cannot have members granted [DOC predefined-roles.html]. Implicit membership *into* P is not documented [DED]. |
| Exception 3: `pg_signal_backend` holders | Not membership | They can terminate runner backends: denial of service only, not replacement |
| Exception 4: visibility | — | A permission error fails closed. A *silently filtered* zero (no error) is not expected for an un-RLS'd catalog [UNVERIFIED]; K7 is the cross-check for this case (§2.7) **[R1]**. |

**Why zero is enough and non-zero is not interpretable.** Zero is closed under transitivity [DED]. Once any row exists, the effect depends on the options of every edge along every grantor chain. A fail-closed design refuses rather than evaluating that.

**K4 (`member = P`).**
- **What it prevents:** the runner inheriting rights from other roles. That covers inherited ownership of another role's databases (ownership rights "can be inherited" [DOC ddl-priv.html], which would let the runner's DROP/RENAME succeed on them), `SET ROLE G` to create or re-own databases as G, terminating G's backends via membership [DOC functions-admin.html], and predefined-role powers (`pg_signal_backend`, `pg_read_all_data`, and so on).
- **What follows from K3 + K4 + K2 together:** a by-name DROP or RENAME by the runner can succeed only on a database whose `datdba = P` exactly [DED].
- **Not needed to close the race** (AC3R C2/C4): runner ∈ G gives no third party a way to clear T.
- **Not a lasting guarantee:** model-B actors can make it false after the check. A failure seen later still refuses (conservative), which hands model-B actors a denial-of-service lever. That is accepted.
- **Blind spot:** implicit `pg_database_owner` membership (N5), which K6 covers. **[R1]** K7 (K7b, K7e) also reports it; observed on PG 18.4 (§2.7).

### 2.5 K5: target database identity, by phase

| Phase | Requirements |
|---|---|
| Before CREATE | 0 rows for the target name. The name matches the scratch pattern. 0 rows for any tombstone name derived from this runId. |
| CREATE | No `OWNER` clause (owner defaults to `current_user` = P). No `OID` clause. `IS_TEMPLATE` not set. |
| After CREATE | Exactly 1 row by name; `datdba = P`; `datistemplate = false`. OID → exactly that name. The OID is journalled now (see §4, gap G1). |
| Before CLOSE_DOOR, RENAME and DROP | AC2's IDENTITY / RECHECK / PRE_RENAME / PRE_DROP checks, plus `datistemplate = false`, plus K1–K4, K6 and K7 (**[R1]** K7 adopted) in the same statement. `current_database()` ≠ the target (it cannot be dropped or renamed while connected [DOC]). |
| Before RENAME | `datallowconn = false`. The tombstone name has 0 rows. |
| After RENAME | AC2's VERIFY_TOMBSTONE checks: the tombstone resolves to the OID and owner, the OID resolves back to the tombstone, and the original name is vacant. |
| Sessions | Only the AC2 rule set. Partly hidden rows (columns NULL because of insufficient privilege [UNVERIFIED which columns]) count as **foreign**. |

**Why `datistemplate = false`:** "if true, then any user with CREATEDB privileges can clone it" [DOC sql-createdatabase.html]. That is a data-exposure path, not a replacement path.

**Limits of the OID check and name-based DROP:**
- (a) PostgreSQL has no DROP or RENAME by OID.
- (b) Check-then-act is never atomic. The PRE_DROP → DROP interval cannot be observed (AC2 §3.2).
- (c) OIDs can be reused after a drop [DED]. OID is a *current* identity, not a *historical* one.
- (d) Under model B, closure rests on **name occupancy** (a unique name index [HDR]) plus **owner-only DROP/RENAME** [DOC], not on the OID.
- (e) The tombstone name is predictable, so an outsider can squat it before RENAME. That causes denial of service and UNCERTAIN, never a wrong drop.

### 2.6 K6: maintenance database

**Why `datdba ≠ P` is required:**
- (1) An owner of `M` is implicitly a member of `pg_database_owner` while connected to `M` [DOC predefined-roles.html; SQL applicable_roles]. That membership is invisible to K4, so K4's "no outgoing membership" claim would be false. **[R1]** Observed on PG 18.4: with the runner owning the current database, `pg_has_role(P, 'pg_database_owner', 'MEMBER')` was true while `pg_auth_members` held no row for `pg_database_owner` (§2.7).
- (2) It would make the runner able to change `M`'s settings, for example `ALLOW_CONNECTIONS false` on its own maintenance database.

**Not race-relevant** [DED]: the runner's DROP still targets T, and `pg_database_owner` confers rights only inside `M`.

**Additional requirement (from N3):** the AC2 coordinator session must verify `current_database() = LOCK_IDENTITY.database`. Recommendation: `M` = the lock database = `postgres`.

### 2.7 K7: adopted specification **[R1]**

**Status.** Adopted as a required defense-in-depth check by CP541B-K7-ADR-001 (2026-10-26, specification level only). K3, K4 and K6 remain independently required. K7 never replaces or relaxes them, and a K7 pass never compensates for a K3, K4 or K6 failure.

**Privilege type.** `MEMBER` only. `USAGE` and `SET` are not part of K7 and must never be substituted for `MEMBER`.

**Sub-checks.** All five are evaluated in the single KC statement (R1), on the connection that will issue the DDL, while connected to `M`. `P` is the pinned runner OID.

| Sub-check | Definition | Normative value in `M` | Observed on PG 18.4 (evidence, not a constant) |
|---|---|---|---|
| K7a | Count of roles `x`, `x ≠ P`, `x` **not** a superuser, with `pg_has_role(x, P, 'MEMBER')` | **0** | 0 |
| K7b | Count of roles `x`, `x ≠ P`, with `pg_has_role(P, x, 'MEMBER')` | **0** | 0 |
| K7c | Count of superusers `x` with `pg_has_role(x, P, 'MEMBER')` | **Equal to the current number of superusers; at least one superuser must exist** | 1 of 1 |
| K7d | `pg_has_role(P, P, 'MEMBER')` | **true** | true |
| K7e | `pg_has_role(P, 'pg_database_owner', 'MEMBER')` | **false** | false |

**Superusers.** K7a excludes superusers from its count, because a superuser's apparent membership is not a membership grant. K7c separately requires that *every* superuser is reported as a member of `P`. Superusers are not removed from K7 as a whole. The K7c expectation is the current superuser count, so a legitimate change in the number of superusers does not by itself cause divergence. A server with no superuser, or one where any superuser is not reported as a member, diverges.

**Implicit `pg_database_owner` membership (observed).** `pg_database_owner` "always has exactly one implicit member: the current database owner", and no role can be granted membership in it [DOC predefined-roles.html]. Observed on PG 18.4 with the runner connected to a database it owns: `pg_has_role(P, 'pg_database_owner', 'MEMBER')` = true and K7b = 1, while K3 = K4 = 0 and `pg_auth_members` held no row for `pg_database_owner`. In `M`, which the runner must not own (K6), K7e = false and K7b = 0. K7 therefore reports a membership that K4 cannot see; K6 independently refuses a runner-owned `M`.

**USAGE (informational only).** Observed on PG 18.4: `pg_has_role(P, 'pg_database_owner', 'USAGE')` was true on the database the runner owned, despite `rolinherit = false`, and false on `M`. This is recorded only and is not part of K7.

**Decoding.** R3 applies to every K7 column: exactly one row, no NULL, integers for K7a–K7c and booleans for K7d–K7e. Any error during the K7 scan fails closed and is never read as a passing result. This is a requirement on the implementation. Whether a role dropped concurrently during the scan actually raises an error has not been experimentally verified (§8).

**Failure modes it catches.** (1) **Semantic divergence:** the server treats some role as a member although `pg_auth_members` has no row (an undocumented implicit membership, a version change). (2) **Silent visibility filtering:** `pg_auth_members` returns zero rows without an error while membership exists. (3) **Cross-check of K6:** `pg_has_role(P, 'pg_database_owner', 'MEMBER')` is true if P owns `M`, now observed on PG 18.4.

**Divergence.** Any K7 value that differs from its normative value above, any R3 anomaly in a K7 column, or any error during the K7 scan is a K7 failure, with reason code `MEMBERSHIP_SEMANTICS_DIVERGENT`. It is handled like every other K failure (§4.1, §4.2): the DDL is refused, the protected operation stops and is journaled `final UNCERTAIN`, and the sweep goes to HOLD pending human review. Under AC3T-R1 Architecture A, where the KC runs on the lock-owning connection D, the lease also becomes LOST (AC3T-R1 §8, "On lock loss"). Never relax K3, K4 or K6 because K7 passed.

**Version rule.** This evidence was obtained on PostgreSQL 18.4 only, on the disposable cluster, with runner OID 16384. After any PostgreSQL major-version change, the superuser, self and implicit-membership behavior must be re-verified before K7 is relied on. PG 18.4 evidence must not be represented as verification of another major version.

**Risk.** A role dropped concurrently during the scan may raise an error; this is expected but not experimentally verified. Any such error must fail closed, which is noisy.

**Evidence.** Superuser: Phase 1I Q7; Phase 1L P1 AG7-K7c; Phase 1N-E PK-1 and SK-1. Self: Phase 1I Q7; Phase 1L P1 AG7-K7d; Phase 1N-E PK-1 and SK-1. Implicit membership: Phase 1L P1 AG7-K7e and Phase 1N-E P-3 (false on `postgres`); Phase 1N-E S-4 and SK-4 (true on a runner-owned database); Phase 1N-E P-4 and S-3 (no `pg_auth_members` row); Phase 1N-E SK-1 (K4 = 0).

---

## 3. Phase ordering

**Two connections:**
- **L**: the AC2 lock session. No DDL runs on it.
- **D**: the DDL session. Direct to the server, `application_name = cp541b-run:<runId>`, with the driver's auto-reconnect off.

**Step template, for every DDL step:** interrupt check → `assertHeld()` on L → journal `begin` → **KC-full on D** → DDL on D (no other I/O in between) → journal `ok`. Each post-DDL verification step starts with its own KC.

| # | Phase | Required checks (all on D unless noted) | Repeated on the DDL connection? |
|---|---|---|---|
| 0 | Acquire | L: cluster identity, `current_database()` = lock database (N3), K1 on L (recommended). Then the lock and `verifyHeld`. | n/a |
| 1 | Open D | Record the pid. KC-full (K1–K7; **[R1]** K7 adopted). | yes |
| 2 | Before CREATE | Template; KC-full + K5 "name absent"; journal `begin CREATE` with name, P, Pm, runId | **yes** |
| 3 | After CREATE | KC + K5 after-create; journal OID | yes |
| 4 | Before CLOSE_DOOR | IDENTITY step (AC2) + KC inside the DDL step | **yes** |
| 5 | RECHECK | KC + AC2 RECHECK | yes |
| 6 | Before any session termination | KC + re-read of the session list. Terminate in **one statement filtered by** `pid`, `datid`, `usesysid = P`, `application_name` and the recorded `backend_start`, with a **timeout > 0** (N1, N4). Re-list must be empty apart from autovacuum. | **yes** |
| 7 | Before RENAME | PRE_RENAME (AC2) + KC inside the RENAME step | **yes** |
| 8 | After RENAME | KC + VERIFY_TOMBSTONE | yes |
| 9 | Before DROP | PRE_DROP (AC2) + KC inside the DROP step. No `IF EXISTS`, no `FORCE`. | **yes** |
| 10 | After DROP | KC (K1 and pid unchanged) + VERIFY_ABSENCE | yes |
| 11 | Sweep plan | EXCLUSIVE lease, then KC-full on the sweep's D before **any** catalog listing. If it fails there is no plan and everything is held. Each CLEANUP item reruns the whole protocol from phase 4. | yes |

**Same-connection requirement:**
- K1, K6, the pid and **[R1]** K7b/K7e (which depend on the current database) are per-session facts, so they are **meaningless on any other connection**.
- K2–K5 read shared catalogs, but are kept in the same statement for one snapshot (R1).
- No check is valid beyond its statement. Each DDL is preceded by a fresh one.

---

## 4. Failure and journal rules

### 4.1 Rules for every K failure

Every K-check failure:
- refuses **before** the DDL;
- journals `fail(step, reason=K#_<detail>, kc row)` if a step is open, then `final UNCERTAIN`;
- forbids any retry **under the same runId** (AC2: single-use coordinator, `JOURNAL_NOT_FRESH`);
- leaves any existing scratch database or tombstone **untouched**, with no rename-back and no revert;
- makes the sweep **HOLD**.

**[R1]** For K7, the reason code is `MEMBERSHIP_SEMANTICS_DIVERGENT` (§2.7). How it maps onto the `K#_<detail>` form above is open (§8); no mapping is defined here.

### 4.2 Per check

| Check | Typical meaning | New run with a fresh runId? | Sweep classification |
|---|---|---|---|
| K1 role OID ≠ P | Role recreated | **Only after a human re-provisions and re-pins** | HOLD `RUN_UNCERTAIN`. Databases owned by the old OID are never touched automatically. |
| K1 SET ROLE / pid changed | Code bug or pooler | After the fix | HOLD |
| K2 | Misprovisioned role | Fails again until fixed. No retry loop. | HOLD |
| K3 ≥ 1 row | Closure condition broken | **Forbidden until a human removes the rows** | HOLD, and flag that the race guarantee was void for that run |
| K4 ≥ 1 row | Blast radius widened | Fails closed until fixed | HOLD |
| K5 mismatch | Identity changed | — | AC2 classification (`NAME_REUSED_OID_DIFFERS`, `OWNER_MISMATCH`, `TOMBSTONE_AMBIGUOUS`) |
| K6 | Wrong or owned maintenance database | Fix the configuration | HOLD |
| K7 divergent (`MEMBERSHIP_SEMANTICS_DIVERGENT`) **[R1]**: any K7a–K7e value different from §2.7, an R3 anomaly in a K7 column, or an error during the K7 scan | The server's membership logic disagrees with the catalogs or with the verified baseline | **Forbidden until a human investigates and explicitly resolves it.** Never cleared automatically. K3, K4 and K6 are not relaxed | HOLD |
| Error, NULL or row-count anomaly | Unknown | No automatic retry | HOLD |
| Journal write failure (AC2) | The record is broken | — | `JOURNAL_INVALID` → HOLD |

### 4.3 Gaps for human decision

| Gap | Issue | Options |
|---|---|---|
| **G1** | The OID is known only **after** CREATE. A crash between CREATE and the `ok`-with-OID record leaves the name existing with no OID. | Must be classified UNCERTAIN and HOLD. Never adopt the database by name. |
| **G2** | AC2 has only the outcomes CLEANED and UNCERTAIN. A K refusal before CREATE is *known* to have created nothing. | Keep UNCERTAIN (conservative, recommended), or add `REFUSED_NOT_CREATED`, which changes AC2. |
| **G3** | A failure in a post-DDL KC, for example K3 failing after RENAME. | The DDL already happened. Stop. The tombstone is HOLD `TOMBSTONE_*_REVIEW_REQUIRED`. **Never** drop. |

---

## 5. Threat-model boundary

| | A. Full | B. Restricted | C. B + K1–K7 + operational controls |
|---|---|---|---|
| In scope | Superusers, role administrators (ADMIN on the runner), runner credential misuse, everyone in B | Unrelated CREATEDB roles, owners of other databases, `pg_signal_backend` holders, ADMIN holders on roles *other than* the runner | Same actors as B |
| Can the tombstone be replaced? | **Yes.** A superuser bypasses everything, and credentials allow DROP/RENAME of T. **FAIL.** | **No, by deduction** (AC3R §6): clearing T needs owner or superuser. Not tested against a server. B cannot notice its own exclusions being violated. | **No, by deduction**, and K1/K3/K5 now *detect* the violations that are detectable at check time |
| What the software detects | Nothing that protects | Nothing | A superuser runner (K2); SET ROLE or a recreated role (K1); any member of or ADMIN on the runner (K3); widened runner rights (K4); identity, owner or template mismatches (K5); maintenance-database ownership (K6); membership-semantics divergence and implicit `pg_database_owner` membership (K7, adopted **[R1]**); pooler swaps (R6) |
| Operational assumptions that remain | — | All exclusions | (1) No superuser acts against the protocol, at any time. (2) Runner credentials are used only by cooperating processes. (3) Between each KC and its DDL, no superuser changes K1–K3. K4 can be changed by B actors, which is harmless to the race. (4) The server matches its documentation (AG); **[R1]** for membership semantics this was observed on PG 18.4 and must be re-verified after a major-version change. (5) Journal integrity. (6) Direct connections. The runner is provisioned **by a superuser** (N2) with no grants. (7) `pg_auth_members` is readable (**[R1]** observed, AG-7). |

**C does not protect against superusers, compromised credentials or malicious privileged administrators.**

**[R1]** Adopting K7 (CP541B-K7-ADR-001) does not accept threat model C. That decision remains pending.

---

## 6. Proposed test matrix (not executed; **[R1]** PostgreSQL results recorded for T10 and T26)

**F** = offline fake catalog (AC2-style). **PG** = needs a disposable PG 18 probe (AG or later).

| # | Test | Expected behavior | Type |
|---|---|---|---|
| T1 | Runner `rolsuper = true` | K2 refuses before CREATE. No DDL. Journal fail/UNCERTAIN. | F + PG |
| T2 | Role dropped and recreated as N (new OID) | K1 `ROLE_OID_MISMATCH`, no DDL, HOLD | F + PG |
| T3 | Direct `GRANT runner TO x` | K3 refuses | F + PG |
| T4 | Transitive x→y→runner | K3 refuses (the y→runner row) | F + PG |
| T5 | Same pair, two grantors | K3 refuses; count 2 | F + PG |
| T6 | `WITH ADMIN TRUE, INHERIT FALSE, SET FALSE` | K3 refuses | F + PG |
| T7 | INHERIT false only / SET false only | K3 refuses, options ignored | F + PG |
| T8 | Runner created by a non-superuser CREATEROLE role (N2) | K3 refuses on the auto-grant row | PG |
| T9 | `GRANT g TO runner` | K4 refuses. Injected mid-run: next KC refuses, UNCERTAIN | F + PG |
| T10 | Maintenance database owned by the runner | K6 refuses. K7 outgoing reports `pg_database_owner` (records AG behavior). **[R1] PG result (PG 18.4, runner connected to a scratch database it owns): owner = P, so K6 would refuse; K7b = 1 and K7e = true; K4 = 0.** The F part is not yet done. | F + PG |
| T11 | Connected to the wrong database, or lock database ≠ M (N3) | K6 or L-check refuses | F |
| T12 | `pg_auth_members` permission denied | Error → UNCERTAIN, no DDL | F + PG (readability probe) |
| T13 | KC returns 0 rows, 2 rows, a NULL column, a wrong type, or OID as a number | Each refuses | F |
| T14 | `SET ROLE` between phases | K1 refuses at the next KC | F + PG |
| T15 | pid changes (reconnect) between KC and DDL | Detected at the next KC → UNCERTAIN | F |
| T16 | `datdba ≠ P` | K5 `OWNER_MISMATCH` | F + PG |
| T17 | OID differs at the name | K5 `OID_MISMATCH` / `NAME_REUSED_OID_DIFFERS` → HOLD | F |
| T18 | `datistemplate = true` | K5 refuses | F + PG |
| T19 | Tombstone name squatted before RENAME | `TOMBSTONE_NAME_IN_USE`, UNCERTAIN, nothing renamed | F + PG |
| T20 | Foreign session; session with hidden columns; pid reused before terminate (N4) | Refuse / foreign / the filtered terminate affects 0 rows → UNCERTAIN | F + PG |
| T21 | Terminate without a timeout returns true but the backend is still alive (N1) | Re-list → `SESSIONS_REMAIN` | F + PG |
| T22 | Lock lost at each step | `LOCK_LOST` → UNCERTAIN, no further DDL | F |
| T23 | Journal write fails at each begin/ok/final | `JOURNAL_WRITE_FAILED` / `FINAL_NOT_RECORDED` → UNCERTAIN | F |
| T24 | Crash after each transition (create, close, terminate, rename, drop, final, plus G1) | The sweep classifies each as HOLD, never auto-drops | F |
| T25 | Unrelated CREATEDB role X tries DROP T, RENAME T, CREATE T, RENAME into T, CREATE … OID | All fail ("must be owner" or the name is taken). The runner's DROP never hits X's database. | **PG** |
| T26 | K7 with a superuser, self, and `pg_database_owner` | Record the actual results. Divergence → refuse. **[R1] PG result (PG 18.4): superuser reported as MEMBER of P (1 of 1); self true; `pg_database_owner` false on `postgres` and true on a runner-owned database. No divergence.** | PG |
| T27 | `datallowconn = false`: superuser, owner and other roles connect | Record which are blocked | PG |
| T28 | Non-superuser `CREATE DATABASE … OID = n ≥ 16384` | Record whether it is allowed | PG |
| T29 | Advisory lock taken in database A, tried in database B | Not mutually exclusive (expected per the DOC) | PG |

---

## 7. AG probe requirements

| Topic | Documented | Deduced | Unresolved (needs AG) |
|---|---|---|---|
| `pg_auth_members` readable by the runner | Catalog is shared [DOC] | — | **[R1] Resolved:** readable as the runner (Phase 1I Q5; Phase 1L P1; Phase 1N-E). |
| Membership semantics (PG 18) | MEMBER/USAGE/SET/ADMIN [DOC functions-info.html]; CREATEROLE auto-grant [DOC user-manag.html]; `pg_database_owner` implicit [DOC, SQL] | Zero rows is transitive | **[R1] Resolved for PG 18.4:** `pg_has_role` for superusers, self and implicit membership observed (AG-7 CLOSED; ADR-001). Re-verify after a major-version change. |
| Non-superuser `CREATE … OID` | Option exists; < 16384 reserved for pg_upgrade [DOC] | Reuse after a drop is possible | **Yes** |
| DROP/RENAME ownership | Owner only; RENAME also needs CREATEDB; ownership rights inheritable [DOC] | Non-members get "must be owner" | Behavior in practice (T25) |
| `datallowconn` | "no one can connect"; existing sessions survive [DOC] | — | Superusers, workers, single-user mode |
| Advisory lock scope | "local to each database" [DOC view-pg-locks.html] | Lock database must be pinned | Confirmation only (T29) |
| Terminate semantics | true = signal sent unless a timeout is given [DOC] | Re-list is needed | Behavior with a timeout under load |
| Direct connection, pooling | — | R6 pid pinning detects swaps | Whether the deployment path has any pooler |
| Dropping a role that owns databases | — | Should fail | **Yes** |
| `pg_stat_activity` columns hidden from non-owners | Partial-hiding exists | Treat as foreign | Which columns |
| One-statement snapshot consistency for catalog reads | — | [DED] | Low-risk confirmation |

---

## 8. Remaining assumptions and limitations

- No PostgreSQL C source is available locally, so every claim about server behavior rests on the docs.
- The PRE_DROP → DROP window cannot be observed. It is safe only under the assumptions of model B or C.
- K4 can be invalidated by model-B actors between check and DDL. That is harmless to the race but gives them a denial-of-service lever.
- Superusers always exist, so they can only be excluded by assumption.
- OID wraparound reuse is not detectable.
- Journal durability (fsync) is not modelled (AC2 [U]).
- This specification has not been reviewed independently.
- **[R1]** K7's behavior is verified only on PostgreSQL 18.4, on the disposable cluster, with one superuser present. It must be re-verified after a major-version change.
- **[R1]** A role dropped concurrently during the K7 scan must fail closed (§2.7). Whether PostgreSQL raises an error in that case has not been experimentally verified.
- **[R1]** Open: §4.1 journals one `reason` per K failure, and this specification does not say which reason is recorded when several K checks fail in the same KC statement.
- **[R1]** Open: how §4.1's `K#_<detail>` reason form relates to the K7 reason code `MEMBERSHIP_SEMANTICS_DIVERGENT` is not specified.
- **[R1]** Open: the Phase 1I, 1L and 1N-E evidence cited in §2.0 and §2.7 is held in temporary session storage. Archiving it durably needs separate authorization.

## 9. Authorization statement

Original statement (2026-10-25): nothing was authorized or done beyond reading. Implementing K1–K7, changes to AC2 or the repository, any package, any PostgreSQL connection or SQL, and AG, AE, AD or AH were not granted. Threat model C, gaps G1–G3 and adopting K7 needed separate human authorization.

**[R1] Current status:**
- **Decided:** adopting K7, by CP541B-K7-ADR-001 (2026-10-26), at specification level only.
- **Completed:** AG-7 (CLOSED); the evidence is in §2.7.
- **Not granted:** implementing K1–K7; changes to AC2, AC2R or the repository; any package; AE, AD or AH; AG-1b, AG-5, AG-6 and AG-8.
- **Needs separate human authorization:** threat model C and gaps G1–G3.

## 10. Integrity

| Item | Before | After |
|---|---|---|
| Branch | `cp513-held-placement-fix` | same |
| HEAD | `b2537b53dcf69e576e32b93b340e03729a078a16` | same |
| Git status | 412 entries, sha256 `57756c16da4ce5b4…d7c835a` | same |
| Staged files | 0 | 0 |
| `.git/index` sha256 | `075a0f0255aa3643…65d8b9b5c2` | same |
| Session 2bd39613 packages (AC2, AC2 work, AC2R validation, AC2R mutation output) | 387 files, aggregate `785058b1…63b430` | identical |
| AC2R evidence manifest | — | `sha256sum -c` passed |
| Session 6529082d | 12 files, `2020b0e8…01cc` | identical |
| Session 03bac553 (`cp541b-*` paths) | 550 files, `c21bb140…d13b` | identical |

AC3R reported 556 files for session 03bac553 because it used a different file filter. My 550 is consistent before and after within this session.

- **Files created or modified by me:** none, and this session's scratchpad is empty. One background search timed out, so the harness wrote command-output logs to `C:\Users\MRBROW~1\AppData\Local\Temp\claude\D--Projects-8ball-web\38b8186f-4a87-4545-8791-8cec3157e078\tasks\b27gyqqp9.output` and `…\tasks\b20e15um3.output`. They are outside the scratchpad and the repository, and I did not author their content.
- **Execution:** I used only read-only `git`, `grep`, `sed`, `find`, `sha256sum` and `perl` text extraction, plus `python -c` (not installed, so nothing ran) and **`node -v`, which ran once**.
- **Not done:** no database access, no SQL, no network or DNS, no `.env` or credential access, and no project code, tests or mutation runners.
- **Unexpected modifications:** none found.

**[R1]** The table and notes above are the original AC3S integrity record (2026-10-25). They were not re-measured for R1.
