# CP203 — Release Evidence Manifest

An **index of where evidence for each gate stands**. It is not a
claim that any blocked gate passed.

Read the Status column strictly:

| Status | Means |
|---|---|
| **VERIFIED** | Executed in this environment; the result is real |
| **NOT RUN** | Never executed. Not "probably fine" |
| **NOT IMPLEMENTED** | The capability does not exist |
| **NOT MEASURED** | A target may exist; no measurement does |
| **DOCUMENTED** | A decision or procedure is written down, nothing more |

The environment that produced the VERIFIED rows is a **Linux
sandbox with no PostgreSQL, no root, and `node_modules` installed
for Windows**. That is the whole reason the right-hand columns
matter.

---

## Gates

| Gate | Evidence available here | Requires Windows | Requires PostgreSQL | Status |
|---|---|---|---|---|
| Node / npm version | — | **yes** | no | **NOT RUN** |
| `npm ci` | — | **yes** | no | **NOT RUN** |
| Windows build | Failure is environmental: `lightningcss` has no binding for this platform; 105 modules transform first | **yes** | no | **NOT RUN** |
| Migrations (run 1) | — | **yes** | **yes** | **NOT RUN** |
| Migrations (run 2, idempotency) | — | **yes** | **yes** | **NOT RUN** |
| DB-backed test suite (51 suites) | — | **yes** | **yes** | **NOT RUN** — skipped ≠ passed |
| Production startup | — | **yes** | **yes** | **NOT RUN** |
| Backup creation | — | **yes** | **yes** (`pg_dump`) | **NOT RUN** |
| Backup verification | — | **yes** | **yes** | **NOT RUN** |
| Restore rehearsal | — | **yes** | **yes** (`pg_restore`) | **NOT PERFORMED** |
| RPO | Methodology — policy §2 | **yes** | **yes** | **NOT MEASURED** |
| RTO | Methodology + boundary — policy §2 | **yes** | **yes** | **NOT MEASURED** |
| **Restore safety guard** | `RestoreGuardTest.js` — 26 assertions, 21 near-miss tokens refused, only `YES` passes | no | no | **VERIFIED** |
| Offline test suites | 6 suites, 332 assertions, 0 failures | no | no | **VERIFIED** |
| CORS origin policy | `isOriginAllowed` driven at runtime: prod rejects loopback + LAN, discards `*` | no | no | **VERIFIED** |
| `TRUST_PROXY` | All documented values exercised | no | no | **VERIFIED** |
| HTTPS expectation | Proxy-terminated; `X-Forwarded-Proto` requires `TRUST_PROXY` | no | no | **DOCUMENTED** |
| Money gate (runtime) | 6/6 values confirmed by execution; `submit()` refuses | no | no | **VERIFIED** |
| `provider.submit` callers | 0 executable callers | no | no | **VERIFIED** |
| Outbound payout HTTP | 0 in `server/` + `scripts/` | no | no | **VERIFIED** |
| Payout credentials / SDK / network | 0 / 0 / 0 | no | no | **VERIFIED** |
| Accounting — all 7 states | Source-level, with non-vacuity guards | no | **yes** for runtime proof | **VERIFIED (source)** |
| Physics constants | All four hold | no | no | **VERIFIED** |
| Reconciliation route auth | 6/6 routes, `authenticate` → operator guard | no | no | **VERIFIED** |
| Operator authority | DB-backed, no cache, `revoked_at IS NULL` per call | no | **yes** for runtime proof | **VERIFIED (source)** |
| Audit append-only | 3 triggers in migration 018 | no | **yes** to exercise | **VERIFIED (schema)** |
| Shutdown barrier | Drain precedes the single `pgPool.end()` | no | no | **VERIFIED** |
| Monitoring | 154 console sites, 0 metrics, 0 crash handlers | no | no | **NOT IMPLEMENTED** |
| Alert transport | `NOT_CONFIGURED`; contract at `server/reconciliation/OperationalAlertContract.js` | no | no | **NOT IMPLEMENTED** |
| Backup retention | Policy — policy §1 | no | no | **NOT IMPLEMENTED** |
| Audit retention | No deletion path exists anywhere | no | no | **NOT IMPLEMENTED** |
| BIP39 detection | Reasoning — policy §7 | no | no | **NOT IMPLEMENTED** |
| Line-ending policy | Audited: `autocrlf` unset, no `.gitattributes` | no | no | **NOT DEFINED** |
| `engines` / `packageManager` | Absent from `package.json` | — | — | **NOT DECLARED** |

---

## The single-pass Windows execution list

Everything above marked NOT RUN, in the order to run it.
`scripts\cp201-windows-gates.ps1` contains these as separate
blocks — run one at a time, not unattended.

```
1  node --version ; npm --version          record both
2  npm ci                                  hash package-lock before/after
3  npm run build                           Vite version, module count, duration
4  npm run migrate                         applied + pending
5  npm run migrate                         must apply 0
6  node scripts\run-tests.mjs              suites/passed/failed/skipped/assertions
7  npm start  (scratch DB)                 healthz, readyz, shutdown order
8  backup-database.mjs                     filename + size
9  verify-database-backup.mjs              archive validity
10 restore rehearsal (scratch)             t0..t3 -> measured RTO
11 restore guard refusal (pool_platform)   must REFUSE
```

Add `node server\tests\RestoreGuardTest.js` to step 6's run.

### Recording rules

- A suite skipped for lack of PostgreSQL is **not** a pass. Record
  skips by name.
- Record the **exact** `npm ci` exit code and whether
  `package-lock.json` changed. If it changed, stop.
- Record `t0..t3` as timestamps, not as a duration someone
  reconstructed afterwards.
- If a step fails, record the failure. A partially-complete
  manifest with one honest failure is more useful than a complete
  one containing a guess.

---

## Out of scope for any amount of execution

No sequence of commands on any machine closes these. They are
external decisions, listed so nobody mistakes a green test run for
readiness to take real money:

licensing · jurisdiction · KYC/AML · sanctions screening ·
payout provider approval · custody · USDT network selection ·
fee treatment · independent security review

`WITHDRAWAL_SEND_IMPLEMENTED = false` is the correct posture until
every one of those is resolved.
