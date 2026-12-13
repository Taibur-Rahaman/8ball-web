# CP226 — Backup Operational Readiness

```
Schedule:              NOT_CONFIGURED
Off-host:              NOT_VERIFIED
Encryption:            NOT_VERIFIED
Alert destination:     NOT_CONFIGURED
Restore rehearsal:     NOT_MEASURED
On-call:               NOT_CONFIGURED
Production RPO:        NOT_MEASURED
Production RTO:        NOT_MEASURED

BACKUP_OPERATIONS_READY = false
```

No vendor selected, no credential, nothing uploaded, no backup
deleted, no operator invented. CP226 deployed no infrastructure.
It turned the absence of that infrastructure into one contract
that can be read, measured and tested.

---

## 1. The readiness contract

Ten dimensions, each with its own explicit state, and **one
computed verdict**:

| Dimension | Satisfied by | Today |
| --- | --- | --- |
| `BACKUP_SCHEDULER` | `CONFIGURED` | NOT_CONFIGURED |
| `BACKUP_DESTINATION` | `VERIFIED` | NOT_CONFIGURED |
| `BACKUP_OFF_HOST` | `VERIFIED` | NOT_CONFIGURED |
| `BACKUP_ENCRYPTION` | `VERIFIED` | NOT_CONFIGURED |
| `BACKUP_VERIFICATION` | `VERIFIED` | NOT_VERIFIED |
| `BACKUP_RPO` | `MEASURED` | TARGET_ONLY |
| `BACKUP_RTO` | *not required* | TARGET_ONLY |
| `BACKUP_ALERTING` | `CONFIGURED` | NOT_CONFIGURED |
| `RESTORE_REHEARSAL` | `VERIFIED` | NOT_CONFIGURED |
| `ON_CALL` | `CONFIGURED` | NOT_CONFIGURED |

Nine of the ten are required. The bar differs **per dimension**
on purpose: a scheduler is `CONFIGURED`, a destination is
`VERIFIED`, an RPO is `MEASURED`. Flattening them into one "is it
verified" test would mean either rejecting a valid schedule or
accepting an unverified destination.

`ready` is the conjunction, **computed in the contract and never
an input**. A caller passing `ready: true` is ignored, and
`blocking` names every dimension holding it back — nine of them
today.

## 2. Scheduler

Milliseconds, integer, and nothing else. **No unit parsing**: an
ambiguous unit is how a 6-hour cadence becomes a 6-millisecond
one, and a contract that accepts two representations has to guess
which one `6` is.

Refused: non-numbers, numeric strings, whitespace, `NaN`,
infinities, fractions, zero, negatives, anything below CP224's
**15-minute floor**, anything above a 30-day ceiling, and
inherited configuration. Each refusal carries its own code, so
`BELOW_MINIMUM` and `NOT_AN_INTEGER` are distinguishable.

**No default production schedule was invented.** No schedule is
`NOT_CONFIGURED` — not `CONFIGURATION_INVALID`. A deployment that
has not set one up has not made a mistake; it has not made a
decision. Only a *configured and malformed* cadence is `BLOCKED`.

## 3. Cadence versus RPO

The distinction this contract exists for. Five relations:

```
TARGET_ONLY                  no cadence, no measurement
CADENCE_CAN_SUPPORT_TARGET   arithmetic only
NOT_MEASURED                 cadence exists and is too slow
MEASURED_WITHIN_TARGET       a real recovery point, inside
MEASURED_EXCEEDS_TARGET      a real recovery point, outside
```

A six-hour cadence against a 24-hour target gives
`CADENCE_CAN_SUPPORT_TARGET` with `measured: false`. That is a
fact about arithmetic, not about production — which may have been
failing its backup for a month. The two facts are separate
**fields**, so they cannot be read as one another even by
accident, and the relation carries an explicit note saying so.

Equality counts: a 24-hour cadence against a 24-hour target leaves
exactly no margin, which is compatible and uncomfortable, and
saying so is the honest answer.

## 4–7. Destination, off-host, encryption, verification

Unchanged from CP225 and consumed rather than re-implemented.
`BACKUP_DESTINATION` requires a descriptor whose **kind** was
established independently; `BACKUP_OFF_HOST` additionally requires
a per-artifact confirmation. They are separate dimensions because
a verified destination is not an off-host one.

A run counts toward RPO only with `verified === true`. **Absent
means unsafe** — the same rule CP210 applies to inventory items
and CP222 to compliance checks. That was the one place it had no
test until a mutant found it (see §16).

## 8. Alert destination

CP223 only; no second transport was built.

**A sink existing is not a destination being configured.** CP223
built the seam — the wiring that would carry an alert if there
were anywhere to carry it to. Whether there is anywhere is a
deployment fact, and it requires *both* an approved destination
*and* a transport that is configured, activated and **not a test
double**.

A recording test transport that reports itself configured and
activated is refused on its declared name. That is the one place
that must never be fooled: it is the thing that says whether an
alert would reach a human.

No webhook URL, Slack or Discord token, email or SMS credential
appears anywhere.

## 9. Restore rehearsal

CP208's grades, reused: `TARGET_ONLY`, `SCRATCH_MEASURED`,
`PRODUCTION_MEASURED`.

A production rehearsal requires seven fields somebody has to
actually observe — backup selected, restore target, restore start,
restore completion, verification completion, database and
application verification, environment identity. The list is the
point: a rehearsal record that can be written *without doing the
rehearsal* is not evidence.

`environment` must equal `"PRODUCTION"` exactly. `prod`,
`Production` and `production-like` are all scratch. A scratch
rehearsal still reports its **real duration** — it measured
something, just not production — and CP208's 8.8 seconds remains
`SCRATCH_MEASURED` and cannot be promoted.

**No real restore was performed and no database was touched.**

## 10. On-call

`ON_CALL_CONFIGURED = false`. A **posture, not a person**: no
name, no phone number, no email, no rota. None of that belongs in
source control, and a repository that stores it acquires a privacy
obligation it cannot meet. The contract takes opaque references —
a runbook section — and never contact details.

A backup system with no alert destination and no responsible
response path is not ready, however well it backs up.

## 11. Metrics

Nine unlabelled 0/1 gauges through CP204/205 — no second metrics
system — all reading **0**:

```
backup_scheduler_configured          0
backup_destination_configured        0
backup_destination_verified          0
backup_off_host_verified             0
backup_encryption_verified           0
backup_rpo_measured                  0
backup_rpo_within_target             0
backup_restore_rehearsal_verified    0
backup_alert_destination_configured  0
backup_on_call_configured            0
backup_operations_ready              0
```

Every required dimension has its own gauge, so an operator asking
why `backup_operations_ready` is 0 sees **all nine** reasons on
the dashboard. A verdict whose inputs are only partly visible is a
verdict people learn to distrust.

`backup_destination_configured` and `backup_destination_verified`
are deliberately separate: CP225's whole finding was that those
are different states, and collapsing them here would undo it in
the one place an operator actually looks.

`backup_rpo_within_target` is 1 **only** for a measured recovery
point inside the target. A cadence that could in principle meet it
does not set the gauge — that would be the same lie as publishing
an RPO age of 0 when nothing has been measured. Series 19, ceiling
540.

## 12. Operator status

`describeBackupOperations()` returns exactly **25 bounded fields**
— ten states, the verdict, the blocking list, and bounded extras.
Every reason is an upper-case code, never a message.

It carries no destination, host identity, mechanism name, digest,
path, filename, on-call reference or credential. The key set is
**pinned by name** in the test, so adding a field fails there
whatever it holds — which is how the leak in §16 was closed.

## 13. Failure modes

```
schedule       NOT_CONFIGURED | BLOCKED (with a specific reason)
destination    NOT_CONFIGURED | NOT_VERIFIED | VERIFIED
off-host       NOT_CONFIGURED | NOT_VERIFIED | VERIFIED
encryption     NOT_CONFIGURED | NOT_VERIFIED | VERIFIED
rpo            TARGET_ONLY | MEASURED
rehearsal      NOT_CONFIGURED | NOT_VERIFIED | VERIFIED
alerting       NOT_CONFIGURED | CONFIGURED
on-call        NOT_CONFIGURED | CONFIGURED
```

**Configuration absence is never an alert.** `OFF_HOST =
NOT_VERIFIED` must not page anybody every fifteen minutes forever;
it is visible through status and metrics instead. Two hundred
evaluations with nothing configured produce zero alerts, with a
control proving the same sink *does* deliver a real failure.

Operational failures — `BACKUP_FAILED`, `VERIFICATION_FAILED`,
`STORAGE_UNAVAILABLE` — use the existing CP223 path unchanged.

**Readiness disables nothing.** It is reported, never enforced: no
caller gates on it and the health endpoints do not read it. A
backup posture must not be able to take a game server down.

## 14. Test posture

Every descriptor, confirmation, rehearsal and on-call record in
the suite is a literal written in the test file. No real backup,
destination, provider, credential or network.

## 15. Production posture

```
BACKUP_SCHEDULE_CONFIGURED  = false
ALERT_DESTINATION           = null
ON_CALL_CONFIGURED          = false
OFF_HOST_DESTINATION        = null
ENCRYPTION_MECHANISM        = null
LOCAL_HOST_IDENTITY         = null
→ blocking: all nine required dimensions
→ BACKUP_OPERATIONS_READY = false
```

Constants in reviewed source, not environment variables, so they
cannot be flipped in a hurry by someone who has done none of the
work behind them.

## 16. Mutation results — 15 mutants, 15 killed

Two required strengthening the tests first, and both were real:

| Mutation | Outcome |
| --- | --- |
| unconfigured schedule accepted | killed — P1/O1/O2c/O14 |
| cadence below the floor accepted | killed — O3 |
| cadence reported as measured RPO | killed — O4/O5 |
| **unverified run counted** | **survived** → O6b-ABSENT added |
| scratch rehearsal accepted as production | killed — O7b |
| off-host dropped from required set | killed — P2/O10/O14 |
| encryption dropped from required set | killed — P2/O14 |
| alert destination assumed | killed — P5/O15c |
| on-call assumed configured | killed — P5 |
| one prerequisite ignored | killed — P2/O10/O14 |
| test double accepted as production | killed — O15/O15b/I6 |
| `backup_rpo_measured` hard-coded to 1 | killed — O18c/O18d |
| static absence alerts every tick | killed — O19/O19b |
| **status leaks on-call ref and destination** | **survived** → O17-KEYS added |
| readiness honours a caller boolean | killed — R-DECLARE |

**The unverified-run mutant** is the instructive one. `O6b` and
CP224's `B19c` both drive `verified: false`; neither drove
`verified` **missing**. Changing `=== true` to `!== false` passed
both suites. That is the shape the gap actually takes: nobody
writes `verified: false` — a caller that has not verified anything
writes nothing at all.

**The status-leak mutant** escaped for two reasons, and the second
is worse than the first. The forbidden-literal list never
contained the alert destination string, so that half leaked
uncaught; the on-call half only escaped because the mutant guessed
the wrong field name and serialised `undefined`. It was caught by
luck, which is not caught. Chasing literals can only catch values
somebody remembered to list, so the **key set** is now pinned by
name instead.

## The twenty-third lexical trap

`O22b` asserted CP216 was untouched with

```js
!/shot|cue|replay|turn/i.test(executable(src))
```

and failed — because `turn` matches re**turn**. No CP216
regression existed. It is the most expensive kind of scanner bug:
one that cries wolf teaches the next reader to wave the failure
through, which is exactly what a real regression would then get.
Now pinned to real CP216 symbols, with a control proving the scan
catches a genuine reference and is not fooled by `return copy;`.

## What remains externally configurable

None of these is satisfied, and none is claimed to be:

- [ ] **A backup cadence** — agreed and switched on
- [ ] **An off-host destination** — provider chosen, contracted, credentialed
- [ ] **A stable host identity** — so "elsewhere" can be checked at all
- [ ] **An encryption mechanism** — with a key somebody manages and rotates
- [ ] **An approved alert destination** — and a non-test transport for it
- [ ] **A production restore rehearsal** — actually performed
- [ ] **An on-call responsibility** — somebody who answers
- [ ] **A production RPO measurement** — from a real recovery
- [ ] **A production RTO measurement** — on production hardware

Until then this platform takes backups when a human runs the
script, keeps them on one machine, can prove they are
archive-shaped but not that they survive the loss of that machine,
and has nobody to tell when that stops being true.
