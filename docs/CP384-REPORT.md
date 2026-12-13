# CP384 — AUDIT HARNESS INTEGRITY

## CP384 STATUS: **PASS**

```
AUDIT HARNESS INTEGRITY : PASS
FALSE-GREEN HASH GUARD  : CLOSED
PROTECTED CONTENT       : 6/6 VERIFIED
PHYSICS DIGESTS         : unchanged
OUTSTANDING             : §12 browser rule is declarative, not enforced
```

Tooling verification only. Evidence:
`docs/CP384-AUDIT-HARNESS-INTEGRITY-20261002-113425.txt` (91 lines).

This is the corrective pass the tooling needed, and it closes the CP383
false-green properly.

---

## The three false-green classes are now closed, and self-tested

What makes CP384 different from the preceding audits is §§20–22: it does not
merely use the guards, it **proves they fire**.

| Self-test | Mechanism | Result |
|---|---|---|
| §20 malformed hash | 96-character synthetic value; `len != 64` | **rejected** — this is exactly the CP372 defect |
| §21 empty manifest | `@{}` with `Count -ne 6` | **throws** — this is exactly the CP383 defect |
| §22 missing file | synthetic nonexistent path | **throws** |

A guard that has never been shown to fail is indistinguishable from no guard.
Testing the negative path is the same discipline the repository already applies in
`CommercialComplianceMonitoringTest` — *"A scanner that fires on its own safety
rail is worse than none"* — and it is the right standard for the harness itself.

Combined with `$ErrorActionPreference="Stop"` and `throw` on mismatch, a drift now
halts at the point of detection rather than being counted and summarised.

## Verified guards

```
§1  manifest cardinality        PASS — exactly 6
§2  expected hash format        PASS — 6/6 are 64-hex
§3  file existence              PASS — 6/6 present
§4  content                     PASS — 6/6 hashes match
§24 final recheck               PASS — 6/6 re-verified

§6  required roots              PASS — server/tests, e2e, scripts all exist
§7  discovery non-zero          PASS — 151 server Test.js, 31 e2e .spec.js
§8  runner present              PASS — scripts/run-tests.mjs
§13 grace-seam leakage          PASS — POOL_DISCONNECT_GRACE_MS unset
§15 required-evidence scans     PASS — 208 / 10 / 52 matches, all > 0
§23 evidence file               PASS — exists, non-empty
```

`§15`'s `Require-RgHit` is a good addition: it makes a *required* scan fail closed,
which is the inverse of the CP383 problem. Paired with §16's cardinality
taxonomy — `REQUIRED > 0`, `REQUIRED = exact`, `REQUIRED = 0`,
`OPTIONAL` — it resolves the ambiguity that produced both my `beneficiary` false
positive and my `MAX_ACTIVE_WITHDRAWALS` false negative. A zero result is only
evidence when absence is what was claimed.

## OUTSTANDING — §12 states the browser rule but cannot enforce it

§12 discovers both Playwright configs and prints their backend references, then
states:

> *"D3D11 = acceptable. SwiftShader = INVALID."*

It asserts nothing. And the material fact is:

```
playwright.config.js:184                  "--use-gl=swiftshader",     ← the DEFAULT config
cp309c-d3d11-playwright.config.js:35      "--use-angle=d3d11"
```

So §12 prints the SwiftShader line and **passes**. More importantly, the defect it
is meant to prevent — the CP369 omission of
`--config=cp309c-d3d11-playwright.config.js`, which silently selects the
SwiftShader default — is a property of the **command line**, not of the config
files. No amount of config scanning catches it.

Two options, and I'd take the first:

1. **Assert at config load.** `cp309c-d3d11-playwright.config.js` already does this
   for itself (`:147`/`:149` print whether `--use-angle=d3d11` is present and
   SwiftShader absent, and the file `abort()`s on violations). The same check
   could be added to `playwright.config.js` so that any run requiring D3D11
   evidence fails loudly when it loads the default — making the backend a property
   of the run rather than of the invocation.
2. **Grep the invocation.** Have the harness verify that every `npx playwright
   test` line in a checkpoint script carries `--config=cp309c-d3d11-…`. Weaker,
   since it checks the script text rather than what actually ran.

Until one exists, "D3D11 was used" remains an assertion about how the command was
typed, and the CP369 defect could recur.

## Notes

- **§5's `Require-Targets` is wrapped in `C`.** `C` captures output via
  `& $cmd | Out-String`, but `Require-Targets` reports through `O`, which uses
  `Write-Host` plus a direct `Add-Content`. `Write-Host` does not enter the output
  stream, so the captured block is empty while `O`'s own `Add-Content` writes
  directly. The content survives; the ordering in the evidence file interleaves.
  Cosmetic.
- **§20's self-test checks the predicate rather than invoking the guard.** It
  confirms `len==64 && hex` evaluates false for a 96-char value, which is sound,
  but it does not execute the real `throw` path. Stronger would be to call the
  guard inside `try/catch` and assert it threw — the pattern §21 and §22 already
  use. Worth aligning the three.
- **§17's stale-evidence rule is well judged.** `docs/CP364-EVIDENCE.txt` is
  exactly the case it protects against: a 9,040-line transcript with real Windows
  results that is legitimate *context* but must not be promoted into a current
  result. CP369-R2 used it correctly — as the source of a dated prior run, clearly
  labelled.
- **§18 and §19** are both right and worth keeping: `git status` is inventory,
  mtime is not evidence, content hash is the only drift proof on this mount.

## Integrity

```
PASS | server/server.js
PASS | server/net/PlayerDisconnectGrace.js
PASS | server/services/MatchAbandonmentService.js
PASS | server/services/MatchSettlementService.js
PASS | src/game3d/gameplay/GameplayScene.js
PASS | src/game3d/physics/PhysicsConstants.js
PROTECTED CONTENT: 6/6 VERIFIED

PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## Where the tooling now stands

Of the four harness defects found across this series, three are closed:

| Defect | Found | State |
|---|---|---|
| DB self-skip counted as PASS | CP368 | closed — classification from runner output |
| Corrupted 96-char expected hash | CP372 | closed — §2 format guard, self-tested |
| Hash check verifying zero files | CP383 | closed — §1 cardinality guard, self-tested |
| SwiftShader selected by config omission | CP369 | **open** — §12 declarative only |

No source was modified, no money moved, no provider called, no network or
compliance activated, no physics or gameplay touched.
