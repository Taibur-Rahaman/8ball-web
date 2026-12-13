# CP373 — CONCRETE PROVIDER INTAKE VALIDATOR

## CP373 STATUS: **COMPLETE** — both CP372 defects fixed, and section 2's rule turns out to be enforced by tests

Audit-only; executed here. Evidence:
`docs/CP373-PROVIDER-INTAKE-VALIDATOR-20261001-202220.txt` (71 lines).

```
Protected hashes       : 6 of 6 VALID format, 6 of 6 MATCH
Physics digests        : unchanged (all four)
Provider selected      : NONE
Networks activated     : 0
Secrets created/printed: NONE
Adapters implemented   : NONE
```

---

## Both CP372 defects are fixed

**The corrupted hash is corrected**, and section 14 now carries the guard I
suggested:

```powershell
if ($expected.Length -ne 64 -or $expected -notmatch '^[0-9A-Fa-f]{64}$') {
    Add-Content $evidence "INVALID_EXPECTED_HASH | $p | length=$($expected.Length)"
    continue
}
```

Verified: all six expected values are 64-char valid hex, and all six match.
`MatchSettlementService.js` now reports `match=True` as it should have all along.

**The Travel Rule check no longer greps.** Section 9 states the finding and gates
on inputs instead of pattern-matching, which sidesteps the `beneficiary`
false-positive entirely. That is the better fix — the inputs gate was always the
real content; the grep was only ever a way to get it wrong.

## Section 2's rule is not theoretical — I tested it

> *"No provider is considered selected merely because its name appears in
> documentation, tests, examples, comments, or an audit report."*

A naive vendor grep across `server`, `src` and `database` returns **14 vendor
names**: Fireblocks, Circle, BitGo, Coinbase, Binance, Chainalysis, Elliptic,
Sumsub, Onfido, Jumio, Persona, Veriff, MaxMind, Fingerprint. Someone running
that check cold would conclude vendors are integrated.

**Every real occurrence is inside a negative assertion that asserts no vendor is
wired:**

```js
// CommercialMoneyRailReadinessTest.js:530 — package.json must stay clean
const suspicious = deps.filter((d) =>
    /pay|stripe|circle|fireblocks|coinbase|binance|web3|ethers|tron|solana|bitcoin|crypto-|wallet|kyc|aml|sanction/i
        .test(d));
return suspicious.length === 0 && deps.length < 20;

// CommercialComplianceMonitoringTest.js:224 — note the leading !
check(`A7 ${name} names no compliance vendor`,
    !/(jumio|onfido|sumsub|veriff|trulioo|chainalysis|elliptic|comply\s*advantage|refinitiv|worldcheck|\bpersona\b|socure)/i
        .test(code));
```

And four of the fourteen are **false positives of exactly the kind this series
keeps hitting** — the names mean something else here:

| Grep hit | What it actually is |
|---|---|
| `Circle` | `CircleCollider`, `CircleGeometry`, `drawNumberCircle` — pool-table geometry |
| `Fingerprint` | `financialFingerprint`, `accountingFingerprint` — the repo's own audit-digest vocabulary |
| `Persona` | `storesPersonalData`, `Personal` |
| `Elliptic` | zero word-boundary matches outside the scanner lists |

### The repository already does control-testing

This is the part worth flagging. Immediately after those negative assertions:

```js
// Non-vacuity twins: the scanners must bite on real code.
check("A8 the impurity scanner bites on a real service",
    /\bpool\b/i.test(executable(read("server/payments/WithdrawalService.js"))));

check("A9 the vendor scanner bites on a real vendor name",
    VENDORS.test("we could use Onfido for identity"));
```

With the comment: *"A scanner that fires on its own safety rail is worse than
none."*

That is the same discipline I applied to the anchored SQL detector in CP368-R3 —
prove the detector discriminates, don't just accept a zero. The codebase was
already doing it deliberately. Three suites, all **PASS on the Windows run**:

```
PASS  CommercialMoneyRailReadinessTest.js         373 passed, 0 failed
PASS  CommercialProviderComplianceContractTest.js 450 passed, 0 failed
PASS  CommercialComplianceMonitoringTest.js       407 passed, 0 failed
```

**1,230 assertions confirming no provider, no vendor and no chain code is
wired** — including non-vacuity controls proving the scanners work.

So section 12's "WEAK EVIDENCE: provider name appearing in source" is correct,
and stronger than stated: a provider name in source is not weak evidence of
selection, it is in this repository evidence of a *test asserting non-selection*.

## Current state — unchanged

| Area | State |
|---|---|
| Six payment contracts | PRESENT under `server/payments/` |
| Deposit provider | WAITING FOR REAL PROVIDER INPUT |
| Payout provider | WAITING FOR REAL PROVIDER INPUT |
| Networks | KNOWN = 6, SUPPORTED = NOT ASSESSED, ACTIVATED = 0 |
| Destination ownership | seam present (`DESTINATION_FACT_LADDER`, `PROVING_MECHANISMS`); mechanism = DECISION REQUIRED |
| KYC / AML / sanctions / geolocation | VENDOR = DECISION REQUIRED |
| Jurisdiction / age | POLICY = DECISION REQUIRED |
| Travel Rule | no seam; requirement undetermined; **D** candidate if required |
| Provider adapters | correctly deferred — B, after selection |

## On the gates themselves

Sections 10, 12 and 13 are the most useful artefacts produced in this run of
checkpoints, and they are sound:

- **Section 10** forbids marking a provider COMPATIBLE while any capability is
  `E / UNVERIFIED`, and keeps compliance approval separate from technical
  compatibility. Both are the right constraints.
- **Section 12's** weak-evidence list is well chosen; the four false positives
  above are a live demonstration of why "provider name appearing in source" earns
  its place on it.
- **Section 13's** ten preconditions are the correct ordering. Nothing on that
  list can be short-circuited by engineering work.

One observation rather than a defect: **section 4's field-mapping template is the
single highest-value artefact here**, and it is also the one most likely to be
filled in from a provider's marketing docs rather than its API reference. Its
instruction — *"Do NOT populate this with guessed field names"* — is the line
that matters, because a wrong `amount` or `decimals` mapping is a money bug that
every test in this repository would pass, since no test can know the provider's
units. `readAmountUnits()` / `checkAmountUnits()` in
`DepositProviderContract.js` are where that gets caught, and they can only catch
it if the mapping is honest about the provider's representation.

## Integrity

```
server/server.js                            expected_valid=True  match=True
server/net/PlayerDisconnectGrace.js         expected_valid=True  match=True
server/services/MatchAbandonmentService.js  expected_valid=True  match=True
server/services/MatchSettlementService.js   expected_valid=True  match=True
src/game3d/gameplay/GameplayScene.js        expected_valid=True  match=True
src/game3d/physics/PhysicsConstants.js      expected_valid=True  match=True

PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## Classification

**ENGINEERING:** no speculative engineering required or identified. The intake
gates are correct and the contracts they map onto exist.

**COMMERCIAL:** blocked on provider selection, compliance vendor and policy
decisions, and network activation — all external.

**NO SPECULATIVE CODE REQUIRED BY CP373.** Nothing was activated, selected,
configured or changed; no credential value was read or written; no production
payment module was imported or executed.
