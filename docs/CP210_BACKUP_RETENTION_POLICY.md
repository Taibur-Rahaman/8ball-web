# CP210 — Backup Retention, Off-Host and Encryption Policy

CP208 proved a backup can be taken, verified, destroyed and
restored. What it also established is that the backup **lifecycle**
does not exist. CP210 makes the lifecycle requirements explicit
and machine-checkable **without building anything that deletes**.

## Status key — never collapsed

| | |
|---|---|
| **IMPLEMENTED** | Code exists and runs |
| **VERIFIED** | Executed here, with evidence |
| **POLICY ONLY** | Written down; nothing enforces it |
| **NOT VERIFIED** | Cannot be confirmed in this environment |
| **NOT IMPLEMENTED** | Does not exist |

---

## 1. Frequency and retention

| | | Status |
|---|---|---|
| Backup frequency | daily full | **POLICY ONLY** — nothing schedules it |
| Daily backups retained | **7** | **IMPLEMENTED** (decision), **NOT IMPLEMENTED** (enforcement) |
| Minimum retention | **35 days** | as above |
| Deletion automation | none | **NOT IMPLEMENTED — deliberately** |

CP203's targets are restated, not changed.

## 2. Retention decision — IMPLEMENTED and VERIFIED

`server/operations/BackupRetentionPolicy.js`, 52 assertions in
`server/tests/BackupRetentionPolicyTest.js`.

> **It returns `KEEP` or `ELIGIBLE_FOR_REVIEW`. There is no
> `DELETE` value, no filesystem call, and no import.**

`ELIGIBLE_FOR_REVIEW` means *a human may look at this one*. It is
not permission to remove anything.

### Age is never sufficient

The property the suite attacks hardest. A backup becomes eligible
only when **all eight** conditions hold:

1. structurally valid (PGDMP header present)
2. **verification succeeded** — and absent verification counts as
   failure
3. not the newest recovery point
4. outside the 7-day quota **and** the 35-day window
5. an off-host copy exists, or local-only is explicitly opted into
6. no restore in progress
7. path inside an approved backup directory
8. filename discovered from inventory, never from caller input

Verified: a **400-day-old** backup that is unverified, or
verification-failed, or has no off-host copy, or is zero bytes, or
is structurally invalid, or is mid-restore, or sits outside the
backup root — **stays KEEP in every case**. A ninth assertion
proves the same backup *without* the defect does become eligible,
so those eight are not passing because nothing is ever eligible.

Getting this backwards — "older than 35 days, therefore
deletable" — is how an organisation discovers its only restorable
backup was the one the rotation script removed.

### Safe defaults

A bare `{ filename }` with no other facts is **KEEP**
(`NOT_VERIFIED`, `NO_OFF_HOST_COPY`). A missing fact never reads
as a satisfied condition.

### The quota counts days, not files

Three dumps taken on one day consume **one** of the seven slots.

### Mutation tests

Section M removes one rule at a time and proves the outcome
changes. A policy whose conditions can be deleted with no test
noticing is decoration. All eight rules are confirmed
load-bearing, and `M1b` proves the two compared inputs differ in
exactly one field — a mutation test where two things changed
proves nothing.

## 3. Read-only report — IMPLEMENTED and VERIFIED

```
node scripts/report-backup-retention.mjs --directory ./backups
```

No `--delete`, no `--force`, no `--prune`. No write, unlink or
append anywhere in the file; files are opened for **reading only**
to measure size and check the header. Verified by scan, with a
control proving the scan fires on real delete code.

**Directory guard** — the final path segment must be an approved
backup directory name. Verified refused: `/etc`, `../../etc`,
`/tmp`, `/root`, the home directory, and empty. A prefix check is
only as good as its configured root; a name allowlist needs no
configuration to be correct.

**It never self-certifies verification.** Every item reports
`NOT_VERIFIED` unless a verification record is supplied elsewhere.
A PGDMP header is not a verification — CP208 established that only
a real restore proves a backup.

Against an 8-file simulation containing a zero-byte file, a
truncated file and an unrecognised file: **8 KEEP, 0 eligible.**

## 4. Off-host — **NOT VERIFIED**

```
OFF_HOST_BACKUP = NOT_VERIFIED
```

Nothing was copied off this host, and **a second directory on the
same disk is not off-host**. The Phase 14 simulation is
*algorithmic* evidence — it proves the policy distinguishes
present from missing, not that off-host storage exists.

### Requirement (POLICY ONLY)

A production backup must be copied to infrastructure with an
independent failure domain from the application host — different
machine, different storage, ideally different region.

| | |
|---|---|
| Owner | the operator who owns the deployment |
| Destination class | object storage or a backup host, independently credentialed |
| Copy frequency | every backup, before it counts as retained |
| Integrity | checksum compared after copy |
| Retention sync | off-host copy retained at least as long as local |
| Access control | write-only for the backup identity; restore requires separate authorization |
| If unavailable | **incident.** The backup does not count as retained |

No credential, bucket, region or provider appears anywhere in this
repository, and CP210 added no cloud SDK.

## 5. Encryption at rest — **NOT VERIFIED**

```
ENCRYPTION_AT_REST = NOT_VERIFIED
```

The dumps produced by CP208 and CP210 are plain files on local
disk. **Filesystem permissions are not encryption at rest** —
permissions protect against a logged-in user, encryption protects
against someone who obtains the disk or the storage object.

### Requirement (POLICY ONLY)

Backup storage must use encryption at rest with a managed key
lifecycle.

| | |
|---|---|
| Key ownership | the organisation, not the backup tool |
| Rotation | the platform owner, on a stated schedule |
| Access separation | the identity that writes backups must not hold the decryption key |
| Recovery | the key must be recoverable independently of the application host |
| **If the key is unavailable** | **the backup is unrecoverable. This is the failure mode to design against — an encrypted backup with a lost key is indistinguishable from no backup.** |

No key, key identifier or KMS reference is in this repository.

## 6. Verification levels — the honest ladder

| Level | Proves | CP208 |
|---|---|---|
| **1** archive header / `pg_restore --list` | the file is an archive | done |
| **2** schema restoration | DDL applies | done |
| **3** data fingerprint | rows survive | done |
| **4** application startup | the app runs on it | done |
| **5** append-only controls | triggers survived | done |

> **Level 1 alone is NOT a restore rehearsal.** The project's own
> verifier says so: *"a readable header is not a restorable
> backup."* CP210 audited that wording and left it — it does not
> overclaim.

```
RESTORE_REHEARSAL_CADENCE = NOT IMPLEMENTED
```

One rehearsal has been performed (CP208). No recurring cadence
exists. **Proposal**, clearly labelled as such: Levels 1–3
monthly, Levels 1–5 quarterly and before any schema-affecting
release.

## 7. Integrity manifest — NOT IMPLEMENTED (by choice)

A manifest may carry filename, size, SHA-256, created and verified
timestamps, verification result, PostgreSQL major version and
migration version. It must never carry passwords, `DATABASE_URL`,
connection strings, credentials, wallet addresses or keys.

**CP210 did not create one.** A mutable `verified=true` file is
worse than no manifest: it is a claim anyone with write access can
forge, and the retention policy treats verification as a
precondition for deletion eligibility. If a manifest is ever
built, it must be **append-only or otherwise tamper-evident**, and
generated **only** by something that actually performed the
verification.

## 8. Restore authorization — VERIFIED

Unchanged and re-proven: exactly one string passes.

```
CONFIRM_PRODUCTION_RESTORE=YES
```

`RestoreGuardTest` — 26 assertions, 21 near-miss tokens refused
(`yes`, `Yes`, `true`, `1`, `Y`, `"YES "`, quoted variants,
missing value). No `--force`. No alternate bypass. Re-verified
live in Phase 15: a restore whose target equals `DB_NAME` was
refused.

## 9. RPO / RTO — unchanged

```
RPO TARGET    24 hours        RPO MEASURED   NOT MEASURED
RTO TARGET     4 hours        RTO MEASURED   ~8.8 s at REHEARSAL SCALE ONLY
```

CP208's 8.8 s came from a **74 KB dump with 10 rows**. It proves
the procedure, not production capacity. Restore time scales with
volume, index rebuild and I/O. **Production RTO remains
unmeasured**, and the 4-hour target is not met by that evidence —
merely not contradicted by it.

## 10. Ownership and incident procedure (POLICY ONLY)

| Duty | Owner |
|---|---|
| Backup runs | deployment operator |
| Verification | same, per backup |
| Off-host copy + integrity | platform owner |
| Key lifecycle | platform owner |
| Restore authorization | named operator, recorded before the restore |
| Rehearsal | deployment operator, on the §6 cadence |

**Incidents** — any of these is an incident, not a warning:
verification fails; backup storage unavailable; off-host copy
missing or mismatched; a scheduled backup did not run; a restore
rehearsal fails at any level; the encryption key is unavailable.

In every case the previous backup is **retained**, never replaced
or removed.

## 11. Evidence required before deletion is ever automated

CP210 deliberately stops short of automation. Before any
checkpoint builds a deleter, all of these must be **VERIFIED**,
not policy:

1. off-host copy exists and its integrity is checked
2. encryption at rest with a recoverable key
3. a verification record that is tamper-evident and produced by an
   actual restore
4. a restore rehearsal cadence with at least one completed cycle
5. a named human approval step between `ELIGIBLE_FOR_REVIEW` and
   removal

Today items 1, 2 and 3 are **NOT VERIFIED** and item 4 is **NOT
IMPLEMENTED**. Automating deletion now would mean a script
removing financial backups on the strength of facts nothing
establishes.

---

## Scope

| File | Class |
|---|---|
| `server/operations/BackupRetentionPolicy.js` | **PRODUCTION** (new, pure, no imports) |
| `server/tests/BackupRetentionPolicyTest.js` | **TEST** (new, 52) |
| `scripts/report-backup-retention.mjs` | **SCRIPT** (new, read-only) |
| `docs/CP210_BACKUP_RETENTION_POLICY.md` | **DOCUMENTATION** |

No migration. No dependency. No lockfile change. Zero changes
under `src/game3d/`. No money, reconciliation, payout or alert
code touched.
