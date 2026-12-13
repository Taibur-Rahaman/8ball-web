# CP211 — Tamper-Evident Backup Verification Record

CP210's retention policy treats verification as a precondition for
deletion eligibility — and had no way to learn whether anything
was verified. `report-backup-retention` honestly reported
`NOT_VERIFIED` for every file, so nothing could ever become
eligible.

This is the evidence layer that closes that gap, built on one
rule:

> **The caller is not trusted to say a backup is good.**

A `{ verified: true }` field is not evidence, it is an assertion.
Anyone who can write the evidence file can write that field, and a
retention policy consuming it would delete backups on the strength
of a string somebody typed.

---

## 1. Record format

`backup-verifications.jsonl`, one JSON object per line, inside the
backup directory. Eleven fields in a **fixed order**:

```
recordId · filename · sha256 · sizeBytes · level · result
verifiedAt · postgresVersion · migrationVersion
verifierVersion · previousHash
```

plus `recordHash`, which covers the canonical form of the eleven.

**Never present:** password, `DB_PASSWORD`, `DATABASE_URL`,
connection string, credential, token, API key, private key, wallet
address, balance, amount, user id. Verified by sweeping the real
ledger produced in §5, with a control proving the sweep fires on a
planted secret.

## 2. Cryptographic binding

- **SHA-256 is computed here, from the artifact's bytes.** A
  caller-supplied `sha256` is **refused outright**, not
  overwritten — accepting the field at all would invite someone to
  believe it mattered. Same for `recordId`, `recordHash`,
  `previousHash` and `verified`.
- **Byte size is measured here.**
- Verified against an independent `crypto.createHash` of the same
  file: identical.

A record whose backup changes by **one byte** no longer matches
it — tested by flipping a single bit and by appending one
character, both detected as `ARTIFACT_CHANGED`.

### Canonical form

Field-ordered serialisation, not `JSON.stringify(record)`.
`JSON.stringify` preserves insertion order, so a caller
controlling key order would control the hash. A value containing
the `` delimiter cannot forge a field boundary, because
values are JSON-encoded and the delimiter is not.

## 3. Identity — deterministic, not random

```
backup-verification::<sha256>::<level>
```

A random UUID would make two verifications of the **same immutable
artifact at the same level** look like two different facts, so
duplicates would be undetectable and the ledger could be padded
with meaningless repetitions.

**`result` is deliberately excluded from identity.** A backup that
failed `LEVEL_2` and then "passed" `LEVEL_2` on a retry is the
same question asked twice; the duplicate must be *visible* rather
than silently accepted. The writer refuses it and the reader flags
`DUPLICATE_IDENTITY`.

The same artifact at a *different* level is allowed.

## 4. Hash chain

```
record[0].previousHash = GENESIS (64 zeros)
record[n].previousHash = record[n-1].recordHash
```

**All nine mutations detected**, each with a control proving the
untouched ledger validates first:

| Mutation | Detected as |
|---|---|
| change a record field | `INVALID_RECORD` |
| change `recordHash` | `INVALID_RECORD` |
| change `previousHash` | `INVALID_CHAIN` |
| **remove** a record | `INVALID_CHAIN` |
| **reorder** two records | `INVALID_CHAIN` |
| **insert** an unauthorised record | detected |
| **duplicate** a record | `DUPLICATE_IDENTITY` |
| **truncate** mid-record | `INVALID_RECORD` |
| `recordId` disagreeing with its digest | detected |

Appending to an already-broken ledger is **refused** — extending a
broken chain buries the moment it broke.

## 5. Real verification performed

Against PostgreSQL 14.24, scratch database `pool_platform_cp211`
(**never** `pool_platform`, which does not exist on that server):

```
backup      73,919 bytes
LEVEL_1_ARCHIVE    PASSED   pg_restore --list + header check
LEVEL_2_SCHEMA     PASSED   restored: 18 tables, 18 migrations
LEVEL_3_DATA       PASSED   ledger_sum 250000 = 250000, users 1 = 1
LEVEL_5_CONTROLS   PASSED   audit rows 1, refusals 3/3
LEVEL_4_APPLICATION  NOT RECORDED
```

**`LEVEL_4` is not recorded because the application was not
started against this restore.** CP208 did perform a Level 4
verification, against a different artifact. Recording it here
would be claiming something this run did not do.

Chain after recording: `VALID`, 4 records, each chaining to its
predecessor. Recorded digest matched an independent hash exactly.

## 6. Corruption handling — fails closed

**A ledger that is anything other than `VALID` yields an EMPTY
evidence map.** Every file then reports `NOT_VERIFIED` and stays
`KEEP`.

This direction matters: a corrupt evidence file must never make a
backup *more* deletable than no evidence file at all, or breaking
the ledger becomes an attack that unlocks deletion.

Corruption is reported as an **incident**, not a quiet
degradation:

```
*** THE VERIFICATION LEDGER IS INVALID_RECORD. ***
This is an operational INCIDENT, not a reason to treat backups as
unverified and carry on. Somebody edited the evidence.
```

Reader statuses: `VALID`, `INVALID_CHAIN`, `INVALID_RECORD`,
`ARTIFACT_CHANGED`, `ARTIFACT_MISSING`, `DUPLICATE_IDENTITY`,
`EMPTY`.

## 7. Path security

Refused: `../`, `..\`, absolute paths outside, sibling
directories, the directory itself, empty, whitespace, `null`,
numbers, and an object with a `toString` returning a valid path.
The directory's final segment must be an approved backup directory
name.

**Symlinks are refused, not followed** — `lstat`, not `stat`.
Zero-byte artifacts refused.

A control proves a real artifact inside an approved directory *is*
accepted, so those refusals are not a resolver that rejects
everything.

## 8. Prototype safety

Inherited `verified`, `sha256` and `level` establish nothing.
Records are parsed into **null-prototype** objects, so a
`__proto__` key in a ledger line is data, not a prototype write. A
polluted `Object.prototype.sha256` does not forge the digest — the
real one is still computed.

## 9. Retention integration

`report-backup-retention.mjs` now consumes evidence **only**
through the trusted reader. End-to-end, on the real verified
backup:

```
verification ledger: VALID (1 artifact with evidence)
KEEP   pool_platform_cp211-...dump
       NO_OFF_HOST_COPY, NEWEST_RECOVERY_POINT, ONLY_BACKUP,
       WITHIN_RETENTION_WINDOW, WITHIN_DAILY_QUOTA
ELIGIBLE_FOR_REVIEW : 0
```

`NOT_VERIFIED` has **disappeared** — the evidence was consumed —
and the backup is **still KEEP**, on infrastructure and
recovery-point grounds. With an off-host copy confirmed,
`NO_OFF_HOST_COPY` drops too and it remains KEEP on the other
four.

That is the intended shape: verification unlocks one gate of
several, and the remaining ones are unresolved.

**Retention still exposes exactly two states: `KEEP` and
`ELIGIBLE_FOR_REVIEW`.** No `DELETE` exists anywhere. No delete
path exists in any of the three modules.

## 10. Concurrency

```
MULTI_PROCESS_APPEND_LOCK = NOT_IMPLEMENTED
```

The writer takes no lock — no `flock`, no lockfile, no `O_EXCL`.
Two sequential appends of the same artifact+level yield exactly
one record, because the second is refused on identity. Two
*concurrent* processes are **not proven safe** and this document
does not claim they are.

The mitigation is detection: a duplicate that did land is caught
on read as `DUPLICATE_IDENTITY`.

## 11. What this does NOT prove

> **A local hash chain is tamper-EVIDENT, not tamper-PROOF.**

An attacker with write access to **both** the backup directory and
the ledger can recompute the entire chain and produce a perfectly
consistent lie. Nothing in a single local file prevents that;
detecting it requires the chain head to be witnessed somewhere the
attacker does not control.

```
EXTERNAL_TAMPER_ANCHOR = NOT_IMPLEMENTED
```

Stronger assurance requires the ledger on independent storage, or
the chain head periodically recorded somewhere append-only and
separately administered. CP211 invents neither.

Also still unproven, unchanged:

```
OFF_HOST_BACKUP    = NOT_VERIFIED
ENCRYPTION_AT_REST = NOT_VERIFIED
```

And what a record asserts is bounded: it says *this artifact*
passed *this level* at *this time*. It does not say the backup
will restore on different hardware, that the schema suits a future
application version, or that anyone looked at the result.

---

## Scope

| File | Class |
|---|---|
| `server/operations/BackupVerificationRecord.js` | **PRODUCTION** (new) |
| `server/tests/BackupVerificationRecordTest.js` | **TEST** (new, 64) |
| `scripts/report-backup-retention.mjs` | **SCRIPT** (evidence wiring) |
| `docs/CP211_BACKUP_VERIFICATION_RECORD.md` | **DOCUMENTATION** |

`BackupRetentionPolicy.js` was **not modified** — its interface
already accepted `verified` / `verificationFailed`, and CP211 only
changed where those facts come from.

No migration. No dependency. No lockfile change. Zero `src/game3d/`
changes. Security scan: outbound HTTP 0, cloud SDK 0, KMS/keys 0,
API keys 0, payout credentials 0, `DATABASE_URL` 0.
