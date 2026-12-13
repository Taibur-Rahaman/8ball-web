# CP331 Gameplay Visual QA Closure

**Final status: BLOCKED.**

All four browser suites refused at `globalSetup` because PostgreSQL is
unreachable, and Chromium is absent from this environment as well. No
gameplay QA was performed. Nothing was fixed, and nothing is claimed to pass.

One thing did happen that you need to know about, disclosed up front rather
than buried in a section: **running the tests cleared `test-results/`.**
Details in "Evidence handling".

---

## Browser

**Not launched.**

```
chromium.executablePath() exists        -> false
PostgreSQL 127.0.0.1:5432               -> ECONNREFUSED
D3D11 renderer                          -> not obtained
Arc A380                                -> not reported (no browser ran)
viewport coverage 375x667 / 390x844 / 430x932  -> none exercised
```

The environment these checkpoints execute in is a Linux container. As
recorded in CP326 and CP328, `--use-angle=d3d11` selects a Windows-only
backend, so even a fully provisioned container here could not produce the
renderer string this checkpoint requires. CP331 has to be run on your Windows
machine.

## Step 1 — Source / test inventory

All four suites present, and the D3D11 config is where CP325 established it
(repo root, not `e2e/`):

| file | size |
|---|---|
| `e2e/cp309-mobile-visual.spec.js` | 58 965 B |
| `e2e/cp311-mobile-interaction.spec.js` | 53 928 B |
| `e2e/cp3134-networked-game-over.spec.js` | 39 327 B |
| `e2e/gameplay-shot.spec.js` | 195 438 B |
| `cp309c-d3d11-playwright.config.js` | 4 800 B |

Containment re-verified rather than assumed:

- **CP328 clean fixture is test-only** — the `CP328 clean-geometry venue
  sweep` test lives inside `e2e/cp309-mobile-visual.spec.js`; there is no
  production runtime flag.
- **CP330 analysis is analysis-only** — zero `writeFileSync`,
  `createWriteStream`, `mkdirSync` or `appendFile` calls.
- **CP327 analysis is analysis-only** — same, zero.

Checkpoint artifacts intact: 11 `CP3xx-REPORT.md` files, and the four
evidence directories `cp318-after`, `cp319-after`, `cp326-after`,
`cp328-clean`. Nothing deleted.

## Mobile visual

**NOT RUN.** Exact result:

```
npx playwright test e2e/cp309-mobile-visual.spec.js \
  --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on

Error: E2E REFUSED: PostgreSQL is not reachable - Could not reach the
maintenance database "postgres" (ECONNREFUSED).
   at globalSetup (e2e/support/testEnvironment.js:691)
```

None of the Step 2 checks — canvas/viewport match, overflow, card clipping,
turn-clock overlap, name truncation, English control sizing, hidden-control
pointer capture, pocket/rail appearance, high-roller distinctness, D3D11
activity — were evaluated.

## Mobile interaction

**NOT RUN.** Shares the same `globalSetup`, so it refuses identically before
reaching a browser. None of the pointer lifecycle, `touchAiming` release,
power interactivity, English function, stuck-aim, `serverShotId` or
duplicate-shot checks were evaluated.

## Networked game-over

**NOT RUN.** Same refusal. The CP313.4 regression check — matchmaking, break,
test-rack staging, authoritative terminal shot, `shotResult`, `winnerId`,
cross-client winner agreement, terminal presentation, settlement state,
premature-settlement and false-victory guards — is unexercised.

Worth noting for continuity: `e2e/cp3134-networked-game-over.spec.js` has been
authored since CP313.4B/4D but **has still never been executed** in any
session. CP331 would have been its first real run.

## Normal gameplay shot

**NOT RUN.** Confirmed separately, because this suite uses the baseline
config rather than the D3D11 one — the blocker is the same:

```
npx playwright test e2e/gameplay-shot.spec.js --workers=1 --trace on

Error: E2E REFUSED: PostgreSQL is not reachable (ECONNREFUSED)
   at globalSetup (e2e/support/testEnvironment.js:691)
```

So both config paths are blocked by the database, not by configuration.

## Venue progression

**NOT RE-OBSERVED.** No new screenshots were produced, and the existing ones
are not re-reported here as if they were CP331 findings. The descriptive
position established by CP328/CP330 stands unchanged: five venues apply, the
table stays visible, the pocket interior stays dark, decoration count rises
2 → 4 → 6 → 7 → 7, and high-roller carries the full ornament set.

## Mobile controls

**NOT EVALUATED.** English, power, aim interaction, hidden game-over
controls, back/menu and the lobby/tournament transition all require the
interaction suite.

## Regressions

**None observed, and none can be claimed either way.** The suites did not
execute, so this checkpoint provides no evidence about regressions in any
direction.

Per the Step-"IMPORTANT" classification requirement, the single failure
encountered is classified as:

> **browser environment** — not a test fixture defect, not a UI, network,
> gameplay or physics regression.

Evidence for that classification: the failure occurs in `globalSetup` before
any test body, any browser launch or any page load; it is a deliberate refusal
by `testEnvironment.js:691`, whose own message states that a silently skipped
authentication test is worse than a failing one; and it reproduces identically
under two different Playwright configs.

No source was edited. No speculative fix was attempted.

## Evidence handling — a disclosure

**Running the two Playwright commands cleared `test-results/`.** It now
contains only `.last-run.json`. The CP326 venue sweep and CP328 clean-capture
PNGs that had been sitting in `test-results/cp309-c/` and
`test-results/cp328-clean/` are gone from that directory.

**Nothing was lost**, because every one of those files had already been copied
into `docs/`, and those copies are verified intact:

```
docs/cp318-after/cp309-c   11 PNGs
docs/cp319-after/cp309-c   11 PNGs
docs/cp326-after           11 PNGs
docs/cp328-clean            5 PNGs
```

This is exactly the CP315 failure mode — a Playwright run wiping screenshots
that had not been copied out — and the only reason it was harmless this time
is that the copy-immediately discipline was followed after CP326 and CP328.
I should have checked `test-results/` before invoking Playwright rather than
after; recording it so the rule keeps earning its place.

## Physics

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6   PASS
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591   PASS
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194   PASS
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb   PASS
```

All four byte-identical.

## Production money safety

Satisfied trivially and verifiably: **no server was started and no test
executed**. The Vite dev server did start under the D3D11 config's inherited
`webServer` block and was torn down when `globalSetup` refused; no
application code ran against it.

Nothing was enabled — no deposit rail, no payout provider, no production
network activation, no production compliance, no live money execution — and
no environment variable was changed. The `NODE_ENV IS NOT SET` condition the
brief anticipates for the local QA harness was left exactly as found.

## Final status

**BLOCKED**

Not PASS: no required test ran. Not PASS_WITH_FINDINGS: that would imply the
tests passed.

## To run CP331

```powershell
# PostgreSQL must be reachable on 5432 - this is the blocker, not Chromium
npx playwright install chromium

npx playwright test e2e/cp309-mobile-visual.spec.js `
  --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on

npx playwright test e2e/cp311-mobile-interaction.spec.js `
  --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on

npx playwright test e2e/cp3134-networked-game-over.spec.js --workers=1 --trace on

npx playwright test e2e/gameplay-shot.spec.js --workers=1 --trace on
```

**Copy anything you want to keep out of `test-results/` between each command**,
not at the end — each invocation clears it, as this checkpoint demonstrated.

Two things worth expecting on the first real run: `cp3134-networked-game-over`
has never executed anywhere, so treat its first result as a fixture shakedown
rather than a regression signal; and `gameplay-shot.spec.js` is 195 KB of
spec, so budget accordingly with `--workers=1`.

```
CP331_STATUS=BLOCKED
CP331_PRODUCTION_CHANGES=0
CP331_PHYSICS_DIGESTS=UNCHANGED
```
