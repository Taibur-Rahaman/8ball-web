# CP225 — Backup Destination & Encryption Readiness

```
Off-host:          NOT VERIFIED
Encryption:        NOT VERIFIED
Production RPO:    NOT MEASURED
Production RTO:    NOT MEASURED
```

No provider is selected, no credential exists, nothing is
uploaded anywhere, and no backup is deleted. CP225 did not deploy
infrastructure. It made the absence of that infrastructure
explicit, machine-checkable, and impossible to misreport.

---

## 0. The defect CP225 found

CP224 shipped a rule that read correctly and was wrong:

```js
classifyOffHost(
    { destination: "/var/backups", sameHost: false, sha256: d },
    { destination: "/var/backups", sha256: d })

// -> OFF_HOST_VERIFIED
```

A plainly local absolute path, reported as off-host, because its
own evidence object asserted `sameHost: false`. The evidence was
**self-certifying**: nothing established what the destination
*was*, independently of the confirmation *about* it.

This is not an input somebody has to be malicious to produce. It
is what a half-finished integration looks like — a confirmation
record written by hand to get a test green, a staging destination
pointed at a local folder, a mock left in place. And the symptom
is a backup reporting itself protected while sitting on the disk
it is protecting against.

Found by running the code, not by reading it.

## 1–2. The destination contract

A destination now has a **kind**, established from a descriptor,
and separately an **artifact confirmation**. Neither can supply
the other:

```
descriptor   -> kind          LOCAL | OFF_HOST | UNKNOWN
confirmation -> holds this artifact, by digest
-------------------------------------------------------
OFF_HOST_VERIFIED   only when kind is OFF_HOST
```

`UNKNOWN` is the default, and it is a different fact from `LOCAL`:
"we have not established where this is" is not "we established it
is here". Both refuse off-host; only one is a finding.

**OFF_HOST requires four independent facts:** a well-formed
bounded descriptor; `kind` declared as exactly `"OFF_HOST"`; a
`hostId` that differs from a *known* local host identity; and an
attestation naming who said so and when.

**Not location signals** — none of these may be inferred from:
path syntax (including UNC and URL-looking prefixes), the drive
letter, a hostname alone, the directory name, the filename, the
documentation, the environment variable it came from, or the mere
fact that it is not the primary directory.

`os.hostname()` is deliberately **not** used. It is self-reported,
it changes, and it is identical across every container in a
fleet — so treating it as a failure-domain boundary would make two
containers on one physical host "off-host" from each other.

`LOCAL_HOST_IDENTITY` is `null`, so **OFF_HOST is unreachable in
production today**, and that is the honest posture rather than an
oversight.

## 3. Encryption evidence

| State | Meaning |
| --- | --- |
| `ENCRYPTED` | a configured mechanism produced evidence |
| `NOT_ENCRYPTED` | a configured mechanism reported it is not |
| `NOT_VERIFIED` | configured; no usable evidence came back |
| `NOT_CONFIGURED` | no mechanism at all — **today** |

Four positive facts are required, all of them: the **mechanism**
matching the configured one exactly; the **result** as the literal
string `"ENCRYPTED"`; the **artifact's own digest**; and a real ISO
**verification timestamp**, plus who verified it.

`true`, `"true"`, `"yes"`, `1`, `"Encrypted"` and an inherited
property are all refused. The contract requires the exact
representation, so a boolean somebody set while wiring up an
integration cannot become a claim about encryption at rest.

Four mechanism **kinds** are representable —
`APPLICATION_SYMMETRIC`, `MANAGED_KEY_SERVICE`, `PROVIDER_SIDE`,
`VOLUME_LEVEL` — so a future decision has somewhere to land.
Representing is not deploying: none is selected, configured or
running.

## 2/6. Evidence identity and hostile input

Both records are hashed over a **fixed field list in a fixed
order**, never `JSON.stringify` — which preserves insertion order,
so a caller controlling key order would control the hash. A
*reordered* record has the same identity; a *changed* or
*truncated* one does not.

Refused: inherited properties (own-property reads only), NUL and
every other control character, path traversal (checked on
**segments**, so `..archive` is not a false alarm), oversized
strings, malformed or uppercase digests, non-strings, and any
record carrying a forbidden field — checked case-insensitively,
because `ApiKey` is the same mistake as `apiKey`.

## 4. Composition

```
archive valid  +  ledger trusted  +  verification level met
     +  off-host verified  +  encryption verified
     ↓
retention eligible
```

Five named inputs, and the output is a **conjunction computed in
the contract**, not a field a caller supplies. Passing
`retentionEligible: true` is ignored. Each input is compared
against literal `true`, so `"true"`, `1` and inherited values
contribute nothing. Dropping any one makes it ineligible.

Verification is itself a conjunction: a trusted ledger reporting
level 1 is not level 3, and a level-3 record in an untrusted
ledger proves nothing.

## 6/7. CP211 and CP210

**CP211 is untouched and remains authoritative.** No second
ledger, no parallel level vocabulary. The fail-closed bridge is
where it was, and CP225 drives it against a *real* broken chain
rather than only scanning for the source line — because a
structural assertion fails if somebody edits that line and passes
if somebody achieves the same effect three lines away.

**CP210 was strengthened, never weakened.** It required an
off-host copy and said nothing about encryption, which left a gap
it was already reasoning as though it had closed: a backup copied
to a third party, unencrypted, satisfied every condition. So
`NOT_ENCRYPTED` joins the keep-reasons. The change is strictly
additive — it can only turn `ELIGIBLE_FOR_REVIEW` into `KEEP`.

`allowLocalOnlyRetention` deliberately **does not** waive it. That
option exists so a deployment that has consciously accepted the
off-host risk can still rotate backups; it is not a general
skip-the-safety-conditions switch. Off-host is about *losing* the
data, encryption is about somebody else *having* it. Letting one
narrow reviewed waiver silently cover both is how an exception
becomes a blanket.

**No deletion was implemented.** `deletionSupported: false`
remains.

## 8. Configuration posture

```
BACKUP_DESTINATION_CONFIGURED   false
BACKUP_OFF_HOST_VERIFIED        false
BACKUP_ENCRYPTION_CONFIGURED    false
BACKUP_ENCRYPTION_VERIFIED      false
```

Four flags, not two, because **CONFIGURED and VERIFIED are
different states** and conflating them is the whole failure mode.
`BACKUP_DESTINATION=/backup` configures a destination and verifies
nothing. `BACKUP_ENCRYPTION=true` configures an intention and
verifies nothing. An environment variable is a statement about
what somebody *meant*.

`readConfiguredIntent()` exists so that intention has a typed
home: it returns `{ configured, verified: false }`, and **no input
can make `verified` true**. The alternative is
`process.env.X === "true"` at a call site, which is
indistinguishable from evidence once it is three files away.

Every flag is **derived**. A caller cannot pass
`offHostVerified: true`.

## 9. Metrics

Five gauges through the existing CP204/205 infrastructure — no
second metrics system:

```
backup_destination_configured   0
backup_off_host_verified        0
backup_encryption_configured    0
backup_encryption_verified      0
backup_rpo_measured             0
```

**Unlabelled, one series each.** The interesting dimensions —
which destination, which database, which backup file, which
provider replied — are exactly the high-cardinality values that
would blow the series ceiling *and* put infrastructure detail in a
scrape anyone on the network can read. "Is off-host verified" has
one answer per deployment.

`backup_rpo_measured` is a **bit, not an age**. Publishing an age
while the value is unmeasured means publishing `0`, and a
dashboard reading "recovery point age: 0s" is worse than one
reading "not measured" — it is the number a perfectly healthy
system would show.

Read through `describeBackupReadiness` on every collection, never
cached: a cached posture keeps reporting the old value after the
underlying one changes, which is the failure these gauges exist to
catch. Series count 12, ceiling 533.

## 10. Alerting

CP223 only. The destination contract creates no transport, names
no provider and contains no alert logic at all.

**The unconfigured state is not an alert.** `NOT_CONFIGURED` and
`CONFIGURATION_INVALID` raise nothing, and off-host/encryption
being unverified are not themselves alertable conditions. A system
that alerts every scheduler tick that it is unconfigured trains
people to ignore the channel, and a channel people ignore is worse
than no channel.

Proved by driving **one hundred runs** with nothing configured —
fifty through the scheduler and fifty all the way into the sink
decision — for zero alerts, with a control proving the same sink
*does* deliver a real failure.

## 11. Operator status

```
BACKUP_AVAILABLE
BACKUP_VERIFIED
BACKUP_OFF_HOST_UNVERIFIED
BACKUP_ENCRYPTION_UNVERIFIED
BACKUP_RPO_NOT_MEASURED
```

A bounded, stable vocabulary — a dashboard and an alert rule both
key off these strings. Refusal **codes**, never messages.

A *fully populated* status carries no host id, no label, no
mechanism, no digest and no path — asserted with real values
present, so the test would catch a leak rather than merely
observing that empty inputs produce empty output. It is bounded,
not blind: it still reports the true answers.

## 12. Failure states

Destination refusals: `NO_DESTINATION_CONFIGURED`,
`DESTINATION_NOT_OFF_HOST`, `DESTINATION_CHANGED`,
`NO_CONFIRMATION`, `CONFIRMATION_FORBIDDEN_FIELD`,
`SAME_HOST_NOT_DENIED`, `ARTIFACT_DIGEST_MALFORMED`,
`ARTIFACT_DIGEST_MISMATCH`, `CONFIRMED_AT_INVALID`.

Encryption refusals: `NO_MECHANISM_CONFIGURED`, `NO_EVIDENCE`,
`EVIDENCE_FORBIDDEN_FIELD`, `MECHANISM_MISMATCH`,
`MECHANISM_KIND_UNKNOWN`, `RESULT_NOT_A_VERDICT`,
`ARTIFACT_DIGEST_MALFORMED`, `ARTIFACT_DIGEST_MISMATCH`,
`VERIFIED_AT_INVALID`, `VERIFIED_BY_INVALID`, `IDENTITY_MISMATCH`,
`REPORTED_NOT_ENCRYPTED`.

## 13. Synthetic test posture

Every descriptor, confirmation and evidence record in the suite is
a literal written in the test file. No real backup, no real
destination, no provider, no credential, no network.

## 14–15. Current deployment posture and what remains

```
OFF_HOST_DESTINATION   = null
ENCRYPTION_MECHANISM   = null
LOCAL_HOST_IDENTITY    = null
BACKUP_SCHEDULE        = NOT CONFIGURED
deletion                 NOT IMPLEMENTED
RPO / RTO                TARGET ONLY
```

Unresolved, and not claimed otherwise:

- [ ] **An off-host destination** — provider chosen, contracted, credentialed
- [ ] **A stable host identity** — so "elsewhere" can be checked at all
- [ ] **An encryption mechanism** — with a key somebody manages and rotates
- [ ] **A backup schedule** — cadence agreed and switched on
- [ ] **A production RPO measurement** — from a real recovery
- [ ] **A production RTO measurement** — on production hardware
- [ ] **A restore rehearsal cadence** — CP208 was one rehearsal
- [ ] **An alert destination** — CP223's dependency, still open

## 16. Mutation results — 14 mutants, 14 killed

Two required strengthening the tests first:

| Mutation | Outcome |
| --- | --- |
| declared LOCAL classified OFF_HOST | killed — D1/D1b/D1c |
| undeclared destination treated OFF_HOST | killed — D1 |
| `"false"` accepted as a sameHost denial | killed — D3/D4 |
| destination identity not checked | killed — D4c/D5/D6 |
| configuration string becomes verified | killed — D22g/I3 |
| filename accepted as encryption evidence | killed — D7 |
| inherited properties accepted | killed — D4b/D12/C4 |
| loose encryption result accepted | killed — D11c |
| retention drops off-host | killed — D14 |
| retention drops encryption | killed — D15×4, M2b/M2c |
| **untrusted CP211 ledger yields evidence** | killed by a source scan only → **D17-LIVE added** |
| **NOT_CONFIGURED alerts every tick** | storm test never reached the sink → **D25b strengthened + control** |
| metric gains a high-cardinality label | killed — D23e |
| status leaks descriptor and mechanism | killed — D22c |

CP210's own suite failed in ten places the moment the encryption
condition landed — every non-vacuity and load-bearing assertion at
once. That is the suite working as designed: a new safety
condition *should* break the definition of "satisfies every safety
condition" loudly. The repair was one line in the shared `safe()`
fixture. **No individual expectation was flipped**, and `M2b`/`M2c`
were added so the new condition is load-bearing in that suite too.

### The twenty-first and twenty-second lexical traps

Both in CP225's own test scanners, both caught by the assertion
failing rather than by review:

- `/\.enc/i` matched `ENCRYPTION_RESULT.`**`ENC`**`RYPTED`
- `/\bUPDATE\b/i` matched `createHash().`**`update`**`()`

### And a NUL byte, again

A control-character class written with inline escapes reached
disk as **real control bytes**, making the contract "binary" to grep — so
the Phase 17 secret sweep would have skipped the very file it most
needed to read. Rebuilt from `String.fromCharCode`. CP224 hit the
same trap in a test fixture; this time it was in production
source.
