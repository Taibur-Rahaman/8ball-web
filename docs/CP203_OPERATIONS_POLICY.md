# CP203 — Operations Policy & Decisions

Policy decisions and technology-neutral contracts for the
operational gaps CP199–CP202 identified but deliberately did not
fill.

**Read this first:** everything in this document that describes a
future state is labelled **TARGET**. A target is a decision about
what we intend to operate, not a claim that it is implemented or
demonstrated. Where something is not implemented, it says
**NOT IMPLEMENTED**, and that phrase is not softened anywhere.

**Money gate unchanged:** `WITHDRAWAL_SEND_IMPLEMENTED = false`,
`resolveProvider() === NullPayoutProvider`. Nothing here enables
withdrawals, selects a provider, or names a network.

---

## 1. Backup retention policy

**Implementation status: NOT IMPLEMENTED.** `scripts/backup-database.mjs`
creates and names a dump and refuses to overwrite one. It does not
delete, rotate, copy off-host, or encrypt anything, and CP203 adds
no such behaviour — automatic deletion of a financial backup is
not something to introduce in the same checkpoint that first
writes the policy down.

### Policy — OPERATING TARGET

| Question | Decision |
|---|---|
| Daily backups retained | **7** daily full backups |
| Minimum retention | **35 days** (7 daily + 4 weekly) |
| Off-host copy | **Required** before a backup counts as retained |
| Encryption at rest | **Required** on the off-host copy |
| Who may restore | A named operator with a recorded authorization |
| Restore authorization record | Written before the restore, retained with the incident |
| Keeping dumps out of git | `.gitignore` covers `backups/`, `*.dump`, `*.dump.gz`, `*.sql.gz`, `*.backup` — **implemented and tested** |
| Integrity verification | `scripts/verify-database-backup.mjs` on every backup |
| If verification fails | **Incident.** The backup does not count. Do not delete the previous one |
| If backup storage is unavailable | **Incident.** Deployments requiring a pre-deploy backup do not proceed |

### Why these numbers, and what they are not

Seven dailies and thirty-five days is a conservative default for a
system holding balances, chosen so that a discrepancy discovered a
month later is still investigable against a real prior state. It
is **not** derived from a legal retention requirement, because no
legal characterisation of this product exists yet (see the
external blockers). When that characterisation arrives the numbers
may need to grow; they should not shrink without one.

The single genuinely non-negotiable line is the last one in the
table above: **a backup that has not been verified is not a
backup.** An unverified dump provides the feeling of safety
without the property, which is worse than knowing you have none.

### Deliberately absent

No cloud provider is named. No bucket, region, credential, KMS key
or storage SDK appears anywhere in this repository, and CP203 adds
none. "Off-host" is a requirement on the operator, not an
integration.

---

## 2. RPO / RTO

```
RPO TARGET     24 hours   (one daily backup cycle)
RTO TARGET     4 hours
RPO MEASURED   NOT MEASURED
RTO MEASURED   NOT MEASURED
```

The measured values stay **NOT MEASURED** until a rehearsal
actually runs. A target is an intention; a measurement is
evidence. This document does not convert one into the other.

### How RPO will be measured

RPO is the data lost in a recovery. Measure it from evidence the
database itself provides, not from wall-clock guesswork:

1. the timestamp of the newest committed row in the restored copy
   — the ledger and audit tables are append-only and time-stamped,
   so they are the honest witnesses
2. the timestamp of the same table's newest row in the live
   database at the moment the backup began
3. `RPO_observed = (2) − (1)`

If the tables consulted cannot supply both timestamps, RPO stays
**NOT MEASURED**. Do not substitute "the backup ran at 02:00, so
RPO is 24 hours" — that measures the schedule, not the recovery.

### How RTO will be measured

```
  t0  restore begins (pg_restore starts)
  t1  database accepts connections
  t2  schema inventory verified
  t3  application verification complete
```

`RTO_measured = t3 − t0`.

**Boundary, stated explicitly:** the measurement starts when the
restore starts. It excludes operator preparation and excludes
fetching the dump from off-host storage. Those are real minutes in
a real incident, so the 4-hour target is set with room for them —
but they are not part of the measured number, because they vary
with who is awake and how fast the network is, and folding them in
would make the measurement untestable.

---

## 3. Restore rehearsal procedure

**Status: NOT PERFORMED.** No `pg_dump`/`pg_restore` cycle has run.

`NEVER restore into pool_platform for a rehearsal.` The guard in
`scripts/restore-database.mjs` enforces this and is proven by
`server/tests/RestoreGuardTest.js` (26 assertions): exactly one
string — `CONFIRM_PRODUCTION_RESTORE=YES` — passes, and 21
near-misses including `yes`, `1`, `true` and `"YES "` are refused.

### Steps

| | Step | Evidence field |
|---|---|---|
| A | Select the backup | `backup filename` |
| B | Verify the archive before trusting it | `backup timestamp` |
| C | Create a scratch database | `restore DB` |
| D | Restore | `restore start`, `restore end` |
| E | Migration / schema inventory | `schema result` |
| F | Wallet + ledger schema | `schema result` |
| G | Escrow schema | `schema result` |
| H | Withdrawal schema | `schema result` |
| I | Reconciliation discrepancy schema | `schema result` |
| J | Reconciliation audit schema | `schema result` |
| K | Reconciliation run history schema | `schema result` |
| L | **Trigger verification** | `schema result` |
| M | Row-count sanity checks | `schema result` |
| N | Application readiness against the restored copy | `application result` |
| O | Destroy the scratch database | `cleanup result` |

### Step L is the one people skip

The append-only guarantee on `reconciliation_review_audit` is
enforced by three triggers, not by application code. Triggers are
schema objects and a restore can produce a database whose tables
are all present and whose triggers are not. Verify on the restored
copy that all three still refuse:

```sql
UPDATE   reconciliation_review_audit SET action = 'x';   -- must raise
DELETE   FROM reconciliation_review_audit;               -- must raise
TRUNCATE reconciliation_review_audit;                    -- must raise
```

A restored audit table that silently accepts an `UPDATE` is not a
restored audit table. It looks like one in every other respect,
which is exactly the problem.

**No evidence field above may be filled with an estimated value.**
An empty field is information; a plausible invented one destroys
the record's usefulness.

---

## 4. Reconciliation audit retention

**`AUDIT_RETENTION = NOT IMPLEMENTED`** — verified, not assumed:
`ReconciliationAuditStore.js` contains no `DELETE`, no `TRUNCATE`,
no retention, cleanup, purge or archive path, and migration 018
installs triggers that refuse `UPDATE`, `DELETE` and `TRUNCATE` at
the database. Audit history currently grows without bound and
cannot be trimmed by application code even by mistake.

### Target policy

Retain in full for **7 years**, then archive rather than delete.

The retained record must always be able to answer, for any
discrepancy: its full lifecycle; which operator acted; what the
acknowledge/resolve actions were and when; and how it relates to a
historical operational incident.

### Two honest caveats

**This is not a compliance claim.** Seven years is the
conservative financial-operations default. No legal retention
obligation has been established for this product, and this
document does not assert that any is met.

**Unbounded growth is a real future problem, and deliberately not
solved here.** Introducing deletion into an append-only audit
table is precisely the kind of change that must be designed on its
own, with its own review — an archive path that can be subverted
into a deletion path would quietly destroy the property the table
exists to provide. It belongs in its own checkpoint.

---

## 5. Monitoring architecture

**Current state, measured:**

```
structured console sites   154
metrics endpoint             0
process crash handlers       0
```

The zero for crash handlers is correct and was re-verified: the
three source matches for `uncaughtException` in `server.js` are
all **comments explaining the deliberate absence** of a global
handler — the reasoning being that a process-level handler could
not know which match failed or which player is still waiting, so
the error boundary sits at the protocol layer instead.

### Required signals — technology-neutral

No vendor is selected. No SaaS, no agent, no credential, no
exporter is added by CP203.

**Application** — process alive; restart count; uncaught process
exit; HTTP 5xx rate; request latency.

**Database** — readiness failure; connection-pool exhaustion;
query timeout; connectivity loss or restart.

**Reconciliation** — run outcome (`CLEAN` / `FINDINGS_PRESENT` /
`PERSISTENCE_FAILURE`); incomplete run (started, never completed);
unresolved discrepancy count; recurrence.

**Workers** — active worker count; worker stuck duration;
shutdown drain timeout.

**Payout** — withdrawal send capability; provider posture;
recovery worker activity.

### The payout signal means the opposite of what it looks like

```
WITHDRAWAL_SEND_IMPLEMENTED = false      <-- EXPECTED, SAFE
```

This is the **current correct posture**, and monitoring must treat
it as healthy. The alertable condition is the inverse: if send
capability ever becomes `true`, or the resolved provider stops
being `NullPayoutProvider`, without a reviewed checkpoint having
enabled it, that is an incident — somebody has opened the money
path outside the process.

### Label policy — binding

Metric labels must be **bounded**. Never use as a label:

```
user ID · wallet ID · balance · destination address
discrepancy ID · withdrawal ID · match ID · IP address
email · session or token material
```

Two independent reasons, both sufficient on their own. A metrics
endpoint is typically read by infrastructure with far weaker
access control than the operator API, so a balance in a label is a
balance disclosure through the back door. And unbounded label
cardinality degrades every metrics backend into uselessness at
exactly the moment — an incident — when it is needed.

Counts and bounded enumerations only. "How many discrepancies are
unresolved" is a metric; "which ones" is an authenticated operator
query.

---

## 6. Alert transport boundary

**Unchanged and staying that way in CP203:**

```
EXTERNAL_ALERT_DELIVERY = NOT_IMPLEMENTED
ALERT_TRANSPORT         = NOT_CONFIGURED
```

The contract lives at **`server/reconciliation/OperationalAlertContract.js`**
(869 lines). There is no such file under `server/payments/` — CP193
placed it with reconciliation, and documentation naming the
payments path would be wrong.

No Slack, Discord, Telegram, email, SMS, webhook or push provider
is selected. This remains a launch blocker: reconciliation can
currently detect a `PERSISTENCE_FAILURE` and has nowhere to send
it except a log nobody is watching at 3am.

### Contract any future transport must satisfy

Already built and tested (CP193): bounded payload with an explicit
field allowlist; `TRANSPORT_TIMEOUT_MS = 5000` enforced by
`Promise.race`, so a hung transport resolves to a bounded failure
and can never wedge reconciliation; idempotent event identity;
failure isolation; operator-visible delivery status
(`NOT_CONFIGURED` / `SENT` / `FAILED` / `SUPPRESSED`).

Still to decide when a transport is chosen: authenticated
transport; retry policy and its interaction with the existing
powers-of-two recurrence backoff.

**Never in an alert payload:** credentials or tokens; wallet
balances; destination addresses; user IDs; discrepancy IDs; any
secret. An alert says *that* something is wrong and how severe —
the operator then authenticates to the reconciliation API to learn
*what*. An alert channel is a low-trust, widely-readable surface
and must carry no data that matters on its own.

---

## 7. BIP39 / seed-phrase detection

**`BIP39_DETECTION = NOT IMPLEMENTED`.**

Current detectors (CP196, in `PayoutObservability.js`) do cover:
PEM private-key blocks; vendor key prefixes (`sk_live_`, `whsec_`,
`xox[baprs]-`, `gh[pousr]_`, `AKIA`, `AIza`); TRON base58
addresses; hex key material; and secret-assignment patterns.

Bare seed phrases are the known gap, and it is documented rather
than half-closed. A detector was written during CP196, measured,
and **removed** — it rejected the ordinary English sentence
*"checked the ledger against escrow records before marking this
issue resolved today"* while simultaneously **missing** genuine
24-word phrases.

Correct detection requires, at minimum: the canonical 2048-word
BIP39 wordlist (a word-shaped heuristic cannot substitute);
checksum validation, which is what distinguishes a real mnemonic
from twelve English words in a row; a language decision, since
BIP39 has multiple official wordlists; and operation over bounded
text.

A partial implementation is worse than none: it produces false
positives that train operators to ignore the scanner, and false
negatives that let the real thing through — losing the alert's
credibility and its coverage at the same time. This is a
security-scanner enhancement. It is not runtime financial logic
and nothing in the money path depends on it.

---

## 8. Line endings

**`LINE_ENDING_POLICY = NOT DEFINED`.** Audited:

```
core.autocrlf    unset
.gitattributes   absent
git diff --check 5,838 trailing-whitespace warnings, 0 conflict markers
```

The warnings are CRLF on Windows-authored files, observed from a
Linux checkout. Pre-existing and repository-wide; files added by
CP200–CP203 are LF.

**CP203 changes nothing.** No `.gitattributes`, no
`git add --renormalize`.

### Target procedure

Normalization touches thousands of files. Done alongside anything
else, it produces a diff no human can review, and a reviewer who
cannot see a one-line logic change buried in 5,838 whitespace
changes is a reviewer who will approve it.

1. add `.gitattributes` defining the policy
2. normalize in a **dedicated repository-wide checkpoint**
3. review that diff on its own
4. **never** combine normalization with a production change

---

## 9. Deployment checklist

### BEFORE DEPLOYMENT

1. repository state reviewed — `git status --short`
2. staged changes reviewed — `git diff --cached --stat`
3. `package-lock.json` unchanged (hash before/after `npm ci`)
4. `npm ci`
5. `npm run build`
6. backup created
7. **backup verified** — an unverified backup does not satisfy 6
8. pending migrations reviewed
9. `node scripts\preflight-production.mjs --production` → exit 0
10. release artifact identified (commit SHA)

### DEPLOYMENT

11. stop the old process with **SIGTERM**, never SIGKILL
12. deploy artifact
13. `npm run migrate` — **explicit, its own step**
14. `npm start`
15. `GET /healthz` → 200
16. `GET /readyz` → 200, `database: "ok"`

### AFTER DEPLOYMENT

17. logs — no `FATAL`, no `PERSISTENCE_FAILURE`
18. `GET /api/reconciliation/status` as an operator
19. workers advancing; no stuck incomplete run
20. no unexpected payout activity — gate still `CLOSED`

### ROLLBACK

21. stop safely (SIGTERM; the drain in §12 must complete)
22. restore the previous application artifact
23. restore the database **only** when explicitly authorized
24. verify readiness
25. verify reconciliation status
26. investigate any financial discrepancy before resuming traffic

### Application rollback is not database rollback

> **MIGRATIONS ARE FORWARD-ONLY UNLESS A SPECIFIC REVERSE
> MIGRATION EXISTS.** None of the 18 has one. There is no
> `migrate:down`, and one must not be improvised under pressure.

Rolling the application back leaves the **forward** schema in
place. That is usually survivable — migrations 015–018 are
additive — but it is a fact to confirm for the specific
migrations involved, not to assume. When the schema itself must go
back, the only supported path is a verified backup restored into a
scratch database, verified there, and promoted.

**Never, during any rollback:** edit a wallet balance by hand;
delete or edit a ledger row; delete an escrow row; mark a
withdrawal `PAID` manually; bypass the payout gate or
reconciliation; `TRUNCATE` the audit table. A rollback that edits
money is not a rollback — it is an unreviewed accounting change
with no audit trail.

---

## 10. Production configuration contract

`scripts/preflight-production.mjs` — pure, fail-closed, **not
wired into startup**, and verified to print names and statuses
only. Never a value, a prefix, a length or a hash.

| Class | Variables |
|---|---|
| **REQUIRED** | `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `JWT_SECRET` (or `ACCESS_TOKEN_SECRET` / `REFRESH_TOKEN_SECRET`), `PAYMENT_WEBHOOK_SECRET` |
| **PRODUCTION-SAFETY-CRITICAL** | `DB_NAME`, `ALLOWED_ORIGINS` |
| **OPTIONAL** | `DB_SSL`, `TRUST_PROXY`, `NODE_ENV`, `PORT`, `SHUTDOWN_DRAIN_MS` |
| **DEVELOPMENT-ONLY** | `ALLOWED_ORIGINS` when the target is not production |
| **MUST NOT BE SET** | `PAYOUT_API_KEY`, `PAYOUT_SECRET`, `PROVIDER_KEY`, `WALLET_PRIVATE_KEY`, `CUSTODY_KEY`, `USDT_NETWORK`, `PAYOUT_PROVIDER` |

Verified: does not print secrets; distinguishes
`SET`/`UNSET`/`INVALID`/`DEFAULTED`; invents no values; never makes
`ALLOWED_ORIGINS` permissive (a `*` is reported `INVALID` and
discarded by the parser); does not touch the database production
guard; cannot enable withdrawals — it reads
`WITHDRAWAL_SEND_IMPLEMENTED` and never assigns it.

`DB_NAME` is safety-critical because it is simultaneously the
connection target and the restore guard's protected name.

### CORS / proxy / HTTPS — runtime-verified

The function CORS actually calls is `isOriginAllowed`. In
production it returns **false** for loopback and LAN and **true**
only for explicitly named origins; a `*` is discarded; an empty
allowlist is reported misconfigured. `TRUST_PROXY` unset means
`X-Forwarded-For` is not trusted — correct with no proxy. HTTPS is
**proxy-terminated**: the app originates no TLS and does not
redirect, and secure cookies depend on the proxy setting
`X-Forwarded-Proto`, which requires `TRUST_PROXY`.

---

## 11. Reconciliation operations contract

Six endpoints, every one `authenticate` → `requireReconciliationOperator`,
in that order, verified by a paren-balanced scan that found 6 of 6
registrations:

```
GET  /api/reconciliation/discrepancies
GET  /api/reconciliation/discrepancies/:id
POST /api/reconciliation/discrepancies/:id/acknowledge
POST /api/reconciliation/discrepancies/:id/resolve
GET  /api/reconciliation/discrepancies/:id/audit
GET  /api/reconciliation/status
```

The ordering is deliberate: `authenticate` answers "who are you"
and returns 401; the authority check answers "may you" and returns
403. An anonymous caller learns it is unauthenticated rather than
that the resource exists.

- **No generic admin** — no `/api/admin` surface, no `ADMIN` role
- **Operator authority is DB-backed**, with **no cache**;
  `revoked_at IS NULL` is evaluated per call
- **Revocation is immediate** — authority is deliberately kept out
  of the access token, because a token carrying it would keep
  working until expiry
- **Audit is append-only** — enforced by database triggers
- **Discrepancy lifecycle and run history are durable**
- **Operational process state is NOT durable** — in-memory signal
  state resets on restart, by design

No operator UI is added.

---

## 12. Shutdown contract

The real sequence, read from `performShutdown` (7,680 characters —
an extractor that balances the parameter parens first, since the
signature destructures):

```
0. SIGTERM/SIGINT received; /healthz flips to 503 immediately
1. clear timers        reaperTimer, abandonmentTimer,
                       abandonmentBootTimer
2. stop accepting      server.close()
3. settlement drain    bounded by drainMs (default 10 000 ms)
4. io.close()          Socket.IO closed
5. server.close()      awaited to completion
6. presence drain      bounded by presenceDrainMs (5 000 ms)
7. WORKER drain        drainWorkers(), bounded by
                       SHUTDOWN_WORKER_DRAIN_MS (5 000 ms)
8. pgPool.end()        exactly one call, after the barrier
9. process.exitCode set — NOT process.exit()
```

Two details that differ from the conceptual list and are worth
stating exactly:

**The shutdown mark is not inside `performShutdown`.** It is set
by the signal handler, so `/healthz` returns 503 the instant
SIGTERM arrives — a load balancer stops sending traffic while the
drain is still running.

**Step 9 sets `process.exitCode`; it does not call
`process.exit()`.** `process.exit()` terminates immediately and
would truncate whatever the drains were protecting, which would
defeat steps 3–8 entirely.

Every drain is **bounded**, and a timeout is logged as a timeout,
never as completion — `drainWorkers` returns `DRAIN_RESULT.TIMED_OUT`
with the remaining count and worker names.

`pgPool.end()` cannot precede the worker barrier: a worker holding
a client when the pool closes is a query that fails partway, and
for the reconciliation worker that means a half-written run.
