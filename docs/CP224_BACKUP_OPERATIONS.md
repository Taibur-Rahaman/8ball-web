# CP224 — Backup Operations

```
Off-host backup:     NOT VERIFIED
Encryption at rest:  NOT VERIFIED
Production RPO:      NOT MEASURED
Production RTO:      NOT MEASURED
Backup schedule:     NOT CONFIGURED
```

Nothing in this repository uploads data anywhere, holds a cloud
credential, names a storage provider, or deletes a backup. No
backup runs on a cadence today.

---

## 1. Architecture

```
BackupScheduler      cadence, overlap guard, shutdown
      ↓
BackupJob            create → observe → verify
      ↓
BackupJobContract    the ladder, the postures, the vocabulary
      ↓
BackupVerificationRecord   CP211 tamper-evident ledger
      ↓
BackupRetentionPolicy      CP210 decisions — never deletion
```

`BackupJobContract` imports **nothing** — no filesystem, no
subprocess, no clock. It is handed facts and returns
classifications, the same discipline as `OperationalAlertContract`
and `BackupRetentionPolicy`. A module that decides whether a
backup is safe must not also be able to be wrong destructively.

### What CP224 found

CP199 created dumps, CP208 rehearsed one restore, CP210 decided
retention, CP211 made verification tamper-evident — and **nothing
connected them, ran them on a cadence, or noticed when a backup
failed**. CP210 §1 said it plainly: *"Backup frequency: daily full
— POLICY ONLY, nothing schedules it."*

### A file is not a backup

The single idea this checkpoint enforces. Each of the following is
a way to believe you are covered when you are not, and each is
discovered at the worst possible moment:

- `pg_dump` exiting 0 having written **zero bytes**
- a dump **nobody verified**
- a copy in a second folder **on the same disk**
- a filesystem somebody **believes** is encrypted

## 2. Creation

`pg_dump --format custom`, preserved from CP199. Chosen because it
is compressed, `pg_restore` consumes it directly, and it allows
selective restore — which is what an operator actually needs at
3am when one table is in question.

**Explicit target, explicit destination.** There is no default
database and no fallback to `DB_NAME`: the failure mode of a
default is backing up the wrong thing and believing you are
covered.

**A real defect CP224 closed.** The CP199 script reported a
zero-byte dump as `OK: 0 bytes written`, and would have thrown an
uncaught exception on a missing output file. The job boundary now
distinguishes three separate questions — does it exist, does it
have bytes, does it carry the archive header — because they have
three separate answers.

## 3–4. Scheduler and concurrency

**Importing the module starts nothing.** No timer at module scope;
`start()` must be called by name. A module that schedules itself
on import runs inside every unit test and every tool that touches
the import graph.

**One scheduler, not a third lifecycle.** `server.js` already owns
two `setInterval` schedulers and a shutdown that clears both and
drains `WorkerTracker`. CP224 registers `WORKER.BACKUP` there
rather than writing a second barrier that could disagree with the
first.

**No queue.** A tick arriving while a backup runs is **refused and
counted**, never queued. Queueing means a slow dump silently
accumulating pending jobs that all fire at once — which is how a
backup system becomes the outage. The refusal counter makes a
cadence that is too fast for the database visible rather than
absorbed.

The overlap flag is set **before the first `await`**, so two ticks
in the same turn cannot both pass — the CP221 lesson about never
relying on event-loop ordering as the only protection.

## 5. Shutdown

`stop()` refuses new jobs and clears the timer. It does **not**
wait for an in-flight job — `WorkerTracker`'s existing drain does
that. Shutdown is checked **before** the overlap guard, because
during a drain the answer is no either way.

A backup is the longest-running worker in the process by a wide
margin, so the 5-second drain will frequently time out on one.
That is the honest outcome, not a bug: SIGKILL follows SIGTERM
regardless, and an abandoned dump is a file the next run replaces.
It is never a half-written balance. The dump subprocess is itself
bounded at 2 hours.

## 6. Verification ladder

CP211's five levels are **reused, not replaced**:

| Level | Meaning |
| --- | --- |
| 1 — archive | header / `pg_restore --list`. **Not a rehearsal.** |
| 2 — schema | schema restored into a scratch database |
| 3 — data | row counts, identities and sums matched |
| 4 — application | the app started and answered on the restored copy |
| 5 — controls | append-only triggers refused UPDATE/DELETE |

A job with no verifier injected records **level 1 only** — the
weakest rung — and CP210 requires level 3 before a backup is
retention-eligible, so an unverified job can never by itself
unlock deletion.

A verifier that **throws** is `VERIFICATION_FAILED`, never an
exception and never a pass: a broken verifier must not be able to
make a backup look successful *or* crash the caller.

## 7. Encryption posture

| State | Meaning |
| --- | --- |
| `ENCRYPTED` | a configured mechanism produced evidence |
| `NOT_ENCRYPTED` | a configured mechanism reported it is not |
| `NOT_VERIFIED` | a mechanism is configured; no usable evidence |
| `NOT_CONFIGURED` | no mechanism at all — **today** |

`NOT_ENCRYPTED` and `NOT_VERIFIED` are deliberately different.
"We checked and it is not encrypted" is a finding; "nothing
checked" is the absence of one.

**These are not encryption evidence**, and each is an argument
somebody will eventually make in good faith:

- the filesystem is assumed to be encrypted
- the OS is Windows and BitLocker may be on
- PostgreSQL is running locally
- the filename ends in `.dump`, `.gpg` or `.enc`
- a cloud provider is mentioned in documentation
- a previous backup was encrypted
- the disk was encrypted when the machine was set up

Evidence must name the **configured mechanism**. A bare
`{ encrypted: true }` gets `NOT_VERIFIED`. So does a mechanism
that answers without saying yes — *that case was found by a
surviving mutant*, see §18.

## 8. Off-host posture

| State | Meaning |
| --- | --- |
| `OFF_HOST_VERIFIED` | a remote store confirmed **this** artifact by digest |
| `OFF_HOST_NOT_VERIFIED` | a destination is configured; it did not confirm |
| `NOT_CONFIGURED` | no destination — **today** |

"Somewhere else" means a **different failure domain**. A second
folder on the same disk shares every failure that matters: the
disk, the machine, the room, the ransomware, and the operator who
typed the wrong command.

**Not off-host:** a second directory on the same filesystem; a
second drive in the same machine; a mounted network path whose
location is unverified; a test fixture; an external disk normally
left plugged in; the same directory under a different name.

The evidence must say `sameHost: false` **positively** — an
evidence object that omits it has not answered the question, and
an unanswered question is not a yes — and must carry the
artifact's own sha256. A confirmation that does not name the
digest is a claim that *some* copy of *something* exists.

## 9. Retention

CP210 is preserved unchanged. `KEEP` and `ELIGIBLE_FOR_REVIEW` are
the only outcomes, and the second is **permission to look, not
permission to delete**.

**CP224 implemented no deletion.** There is no `unlink`, no
`rmSync`, no removal path anywhere in the backup layer, and
`classifyRetention` still reports `deletionSupported: false` in
its own summary so a report cannot be read as having applied a
policy it did not.

Eligibility still requires **every** existing condition —
including trusted verification and an off-host copy — so with
off-host unverified, **nothing in this repository is eligible for
review today**. A corrupt CP211 ledger reports every file
unverified, because breaking the evidence file must never be an
attack that unlocks deletion.

## 10–12. RPO, RTO, and measured versus target

```
RPO TARGET     24 hours     (CP203 §2)
RTO TARGET      4 hours     (CP203 §2)
RPO MEASURED   NOT MEASURED
RTO MEASURED   NOT MEASURED
```

Evidence carries a **grade**, and the grade is the whole point:

| Grade | Meaning |
| --- | --- |
| `TARGET_ONLY` | documented objective; nobody has measured it |
| `SCRATCH_MEASURED` | measured at rehearsal scale. **Not production.** |
| `PRODUCTION_MEASURED` | measured against production data and hardware |

**A schedule is not a measurement.** CP203 §2 is explicit: *"we
take a daily backup, therefore RPO is 24 hours"* measures the
schedule, not the recovery. So the target and the observed
recovery-point age are separate fields, and the grade is
`TARGET_ONLY` until real successful verified runs exist.

The evidence model answers: when was the last successful verified
backup; when was the one before it; how old is the latest recovery
point; did the cadence meet the target. With no runs, every one of
those is `null` rather than a comforting default.

**The CP208 rehearsal is carried, not promoted.** ~8.8 seconds,
frozen, graded `SCRATCH_MEASURED`, `isProduction: false`, with its
scale recorded alongside it. Production has more data, colder
hardware, a human deciding to start, and a verification step
afterwards. A rehearsal that does not *say* it is production is
not production, and the **worst** rehearsal sets the bound, not
the mean — an objective is a bound.

## 13. Failure states

```
SUCCESS                created, non-empty, verified
BACKUP_FAILED          the dump failed or produced nothing usable
VERIFICATION_FAILED    a dump exists; it did not verify
STORAGE_UNAVAILABLE    the destination was unreachable or unwritable
CONFIGURATION_INVALID  asked to do something it must refuse
NOT_CONFIGURED         no backup configuration — a posture, not a failure
```

The ladder is **configuration → storage → creation →
verification**, and each rung is reachable only by passing the one
below. A job can never report `VERIFICATION_FAILED` for a dump
that was never written, even when every verification fact says
PASS.

Encryption and off-host are **reported, never gating**: refusing
to record a backup because it is not yet off-host would leave the
operator with no backup at all. They gate *retention*, which is
CP210's job.

**A backup failure changes nothing else.** The layer imports no
wallet, escrow, withdrawal, deposit, settlement, compliance or
gameplay module, holds no database pool, and issues no SQL. Every
failure path returns a result rather than throwing — a sweep tick
must never be the thing that crashes a money-handling server.

## 14. Operational alerts

Through the **existing CP223 seam only**:

```
BackupJob → AlertSink → emitOperationalAlert → transport
```

Three signals: `BACKUP_FAILED`, `BACKUP_VERIFICATION_FAILED`,
`BACKUP_STORAGE_UNAVAILABLE`. `CONFIGURATION_INVALID` and
`NOT_CONFIGURED` deliberately raise **nothing** — a system
alerting every tick that it is unconfigured trains people to
ignore the channel, and a channel people ignore is worse than no
channel.

The backup layer builds no payload, names no provider and knows
nothing about delivery: it hands a signal to the sink and stops.
With the sink `NOT_CONFIGURED` — which is today — the failure
remains observable through the existing log sink, and **nothing is
delivered anywhere**. An alert path that is broken cannot change a
backup result: the result object is built before the sink is
called and returned unchanged afterwards.

### The vocabulary split

`ALERTABLE_SIGNALS` was one list while reconciliation was the only
producer, and `ReconciliationSignalTest` AA0 asserted it equalled
CP191's `RECONCILIATION_SIGNAL` **exactly**. A second producer
made that false.

The tempting repair — loosening AA0 to a subset check — would have
quietly given up the property: a subset check passes just as
happily when a reconciliation signal is *deleted* from the alert
vocabulary. So the list split into
`RECONCILIATION_ALERT_SIGNALS` + `BACKUP_ALERT_SIGNALS`, AA0 still
asserts exact equality against the reconciliation half, and
AA0b/AA0c/AA0d pin the other half, the union, and their
disjointness by name.

## 15. Credentials and secrets

`PGPASSWORD` goes in the **child process environment**, never in
`argv` — a password in argv is visible to every other process
through `ps` and lands in shell history. The connection string is
never assembled as a single URL that could be logged by accident.

**No shell, ever.** `spawn()` with an argument array and no
`shell: true`. There is no string that gets word-split, so a
database name or path containing a quote, semicolon or backtick is
an **argument, not syntax**. The database name is additionally
bounded to a PostgreSQL identifier — the same rule as CP199's,
asserted identical — before it reaches the subprocess. Twelve
hostile names, including `pool; rm -rf /` and `` pool`whoami` ``,
are refused as `CONFIGURATION_INVALID` before a process is
spawned.

`stdout` and `stderr` are **discarded, not inherited**: pg_dump's
stderr can echo a connection string. The layer writes nothing to
the console, and no operational surface carries a password, path,
database name, host or connection string.

## 16. Restore procedure

Unchanged — `scripts/restore-database.mjs` and CP199's runbook,
with the CP208 rehearsal as the worked example. CP224 added no
restore path and changed no restore guard.

## 17. Scratch versus production evidence

Every number this repository holds about recovery is rehearsal
evidence. The distinction is carried in the data model rather than
in prose, so a future reader cannot mistake one for the other, and
a mutation that erases the distinction fails a test (§18, M11/M12).

## 18. Mutation results — 15 mutants, 15 killed

Three required **strengthening the tests first**, and all three
were recorded because the weakness was real:

| Mutation | Outcome |
| --- | --- |
| bypass backup failure (nonzero exit ignored) | killed — B2 |
| zero-byte output accepted | killed — B4 |
| skip verification | killed — B5 |
| **unverified encryption reported ENCRYPTED** | **survived** → B7h added |
| local copy accepted as off-host | killed — B8b/B8c |
| **bypass scheduler overlap guard** | **hung the suite** → B10 restructured |
| bypass shutdown guard | killed — B12 |
| remove the AlertSink call | killed — B15/B16 |
| **alert failure crashes the backup** | **crashed the suite** → B15e restructured |
| retention claims deletion support | killed — B18 |
| scratch RTO graded production | killed — B21b/B21c |
| target RPO reported as measured | killed — B19/B20 |
| revert the runner skip-counter fix | killed — R1 + 5 hostile cases |
| claim the schedule is configured | killed — P1/P4/B11c |
| drop a worker metric label | killed — K5 |

**M4** is the instructive one. Every encryption assertion exited
through the mechanism-mismatch branch, so none of them ever
reached the line the mutant changed. The uncovered case was the
one that matters most in practice: the configured mechanism *was*
asked, it answered, and its answer says neither yes nor no. A
mechanism that is present but silent is the normal shape of a
half-finished integration, and reading its silence as `ENCRYPTED`
is exactly how a system comes to claim encryption it does not
have.

**M6 and M9** were killed by the *first* run too — but by hanging
and by crashing the suite, with no summary line. A mutant that
produces a 600-second timeout is technically caught and
practically useless: the signal is indistinguishable from an
infrastructure problem. Both tests were restructured so the
mutation now fails in milliseconds with a readable message.

### The twentieth lexical trap

The first version of the provider-name scanner read `...|rsync|...`
with no word boundary and matched `mkdi`**`rSync`**`(directory)`
inside this layer's own code. It was caught by the assertion
failing rather than by review, which is the only reason it is a
footnote instead of a false green sitting in the audit for a year.

## 19. Current configuration

```
BACKUP_SCHEDULE_CONFIGURED   = false
BACKUP_SCHEDULE_INTERVAL_MS  = null
ENCRYPTION_MECHANISM         = null
OFF_HOST_DESTINATION         = null
deletion                       NOT IMPLEMENTED
RPO / RTO                      TARGET ONLY
→ no backup runs automatically
→ nothing is retention-eligible
```

These are **constants in reviewed source, not environment
variables**, precisely so they cannot be flipped in a hurry by
someone who has done none of the work behind them.

## 20. Remaining operational dependencies

None of these is satisfied, and none is claimed to be:

- [ ] **An off-host destination** — provider chosen, contracted, credentialed
- [ ] **An encryption mechanism** — with a key somebody manages and rotates
- [ ] **A backup schedule** — cadence agreed and switched on
- [ ] **A production RPO measurement** — from a real recovery
- [ ] **A production RTO measurement** — on production hardware
- [ ] **A restore rehearsal cadence** — CP208 was one rehearsal, not a cycle
- [ ] **A deletion executor** — its own reviewed checkpoint, if ever
- [ ] **An alert destination** — CP223's dependency, still open
- [ ] **Someone on call** — to receive the alert when it fires

Until an off-host destination and an encryption mechanism exist,
the honest summary is that this platform takes backups **when a
human runs the script**, keeps them **on one machine**, and can
prove they are archive-shaped but not that they are safe from the
event that destroys that machine.
