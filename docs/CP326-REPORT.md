# CP326 — D3D11 Browser Verification + First Real Venue Measurement

**Classification: BROWSER BLOCKED.**

The hard stop rule fired. The browser test was run first, as instructed; it
refused at `globalSetup` on PostgreSQL, and the Chromium executable is
absent as well. **No source file was edited, no screenshot was fabricated,
no SwiftShader substituted, and no geometric or material change attempted.**

Nothing in this report is a measurement. Steps 5–11 could not be performed.

---

## Why this keeps happening, stated once plainly

The environment these checkpoints execute in is a **Linux container**. It
has no Chromium binary, no PostgreSQL, and — decisively — **no Intel Arc
A380**. It is not the machine the D3D11 evidence has to come from.

`--use-angle=d3d11` selects a Direct3D 11 backend, which exists only on
Windows. Even with Chromium installed and a database running here, this
container could never produce the renderer string CP326 Step 2 requires. So
CP326 as briefed is not blocked by a missing install; it is blocked by
running in the wrong place.

**The D3D11 run has to be executed on your Windows machine directly, not
through this session.** The command is in §20, and it is the only thing
standing between the current state and the first real measurement of the
venue ladder since CP270.

## 1. Browser preflight

| check | result |
|---|---|
| config exists at repo root | **yes** — `cp309c-d3d11-playwright.config.js`, 4 800 bytes |
| config at `e2e/…` (the wrong path) | absent, and not created |
| `--use-angle=d3d11` in effect | **yes** |
| `--use-gl=swiftshader` absent | **yes** |
| `--use-gl=angle` absent | **yes** |
| Vite root correct | **yes** — `configDir => /…/8ball-web`, Vite served on 127.0.0.1:5173 |
| Chromium executable | **MISSING** — expected `…/ms-playwright/chromium-1234/chrome-linux64/chrome`, `existsSync` → `false` |
| PostgreSQL 5432 | **ECONNREFUSED** |
| globalSetup | **REFUSED** |

## 2. Playwright config

The command was run exactly as briefed, with no modification to the spec:

```
npx playwright test e2e/cp309-mobile-visual.spec.js \
  --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on
```

The config's own self-report printed, and every assertion in it held:

```
========== CP309-C CONFIG ==========
configDir (=> webServer cwd)  = /…/8ball-web
webServer.command             = npx vite --port 5173 --strictPort --host 127.0.0.1
webServer.url                 = http://127.0.0.1:5173
webServer.reuseExistingServer = true
launchOptions.args (IN EFFECT)= ["--disable-renderer-backgrounding",
                                "--disable-backgrounding-occluded-windows",
                                "--use-angle=d3d11"]
baseline args (NOT used)      = ["--use-gl=swiftshader", …]

  --use-angle=d3d11 present   = true
  --use-gl=swiftshader absent = true
  --use-gl=angle absent       = true
====================================
```

Baseline integrity:

```
sha256 playwright.config.js
  78da1f8addfbdef7dd130366848bd49c4d99d10fa3cb741af1ab7d6d1eb7a154   (pinned)
```

Two useful confirmations came out of this even though the run failed:

- The config is correct. Vite started, served the real app from the repo
  root, and the webServer block was inherited rather than replaced. The
  CP299 `webServer.cwd` trap is genuinely avoided by keeping the config at
  the root.
- The baseline's own SwiftShader arg is present in the baseline and
  correctly **not used** by this config.

### Where it stopped

```
Error: E2E REFUSED: PostgreSQL is not reachable — Could not reach the
maintenance database "postgres" (ECONNREFUSED).
This test signs in against a real backend and cannot run without a
database. It is NOT skipped, because a silently skipped authentication
test is worse than a failing one.
   at globalSetup (e2e/support/testEnvironment.js:677)
```

That refusal is the fixture behaving correctly. It fired before any browser
was launched, so the missing Chromium was never even reached.

## 3. Renderer string

**NOT OBTAINED.** No browser launched. Not SwiftShader, not another
backend — nothing rendered at all.

Per Step 2, no screenshot may be accepted as CP326 D3D11 evidence, and none
exists to accept.

## 4. Viewports

**None exercised.** `375×667`, `390×844` and `430×932` were not rendered.
No viewport dimension was changed.

## 5. Venue coverage

**None.** The five venue environments were not rendered.

## 6. Screenshot paths

**`docs/cp326-after/` was not created.** There is nothing to put in it.

Existing evidence verified intact and untouched:

```
docs/cp318-after/cp309-c/   11 PNGs
docs/cp319-after/cp309-c/   11 PNGs
test-results/               absent — so nothing was cleared
```

The CP315 lesson holds: because the Playwright run aborted in globalSetup,
it never reached the stage that clears `test-results/`, and no prior
evidence was at risk.

## 7. Projected feature coordinates

Carried forward from CP325, unchanged and unmeasured. These are the pixels
the browser run must sample — recorded here so the next attempt does not
fall back on the CP320 coordinates:

high-roller, 390 × 844, from `decorationVisibility()` / `frontMostCensus()`:

| feature | vertex-px occupied | census px (true coverage) |
|---|---|---|
| RailInsert | 10 | 1046 |
| RailAccent | 10 | 811 |
| CornerOrnament | 292 | 208 |
| PocketOrnament | 212 | 97 |
| Diamond | 502 | 92 |
| DiamondSocket | 464 | 29 |
| Stud | 198 | 27 |

Reminder from CP325 §10: the vertex-px figure is an existence measure, not
an area — the inlay and accent rings have ~16 vertices each. Use the census
figure for coverage.

## 8. Decoration measurements

**NOT PERFORMED.** No luminance was sampled. The CP320 formula
(`0.2126R + 0.7152G + 0.0722B`, 0–255) remains the one to use, unchanged,
so the next run's numbers stay comparable with CP318/CP319/CP320.

## 9. Real inlay identification

**NOT PERFORMED.** This remains the open question and the reason CP326
exists.

What is already established and should not be re-derived: CP323 proved the
CP320 band was `Rail/railWood`, so **CP320's "inlay" was never the inlay**.
The candidate features are now all genuinely on screen for the first time
(CP325 §9), and which of them reads as the "premium rail/inlay" is a
question only a render can answer.

## 10. Inlay-vs-rail measurements

**NOT PERFORMED.**

## 11. Venue progression

**NOT PERFORMED.** The only progression data that exists is geometric — the
count of visible decorations per tier, from CP325:

```
pool-hall    2 decorations visible   (RailInsert, Diamond)
club         4                        (+ RailAccent, DiamondSocket)
pro          6                        (+ Stud, CornerOrnament)
elite        7                        (+ PocketOrnament)
high-roller  7
```

That the ladder is now geometrically distinguishable is established.
Whether it is *visually* distinguishable is not.

## 12. Pocket measurements

**NOT PERFORMED.** Pocket geometry, radius, depth, collider and material
were not touched — confirmed by the unchanged COLLIDER digest and 276 green
Pocket assertions.

The pre-fix baseline stands at CP319/CP320: high-roller pocket − rail
`+3.58` versus `+16.57` at pool-hall. It must be re-measured, because
`PocketOrnament` now renders beside each side pocket and sits in the
transition being measured.

## 13. Visual artifact observations

**NOT PERFORMED.** The static standoffs CP324 computed (`RailInsert`
+0.0020 = 0.14 screen px, `RailAccent` +0.0040 = 0.28 px, nothing coplanar)
are exactly what Step 10 wanted checked by eye, and they remain unchecked.
Shimmer in particular cannot be assessed statically.

## 14. Material status

**MATERIAL TARGET STILL AMBIGUOUS.**

Unchanged from CP325, and unchanged for the honest reason: no pixel was
measured. CP317's albedo change and CP319's fill change are still neither
reverted nor endorsed, because they have still never been evaluated against
a surface that renders.

No material, lighting, `environmentIntensity`, exposure, camera or renderer
value was changed in CP326.

## 15. Test results

Run after the browser attempt, per Step 12:

| suite | result |
|---|---|
| RailDecorationVisibility | 49 passed, 0 failed |
| TableEnvironment | 151 passed, 0 failed |
| VenueDecor | 86 passed, 0 failed |
| Pocket | 276 passed, 0 failed |
| Cushion | 68 passed, 0 failed |
| Mobile | 195 passed, 0 failed |

## 16. npm audit

`npm audit --audit-level=high` → **found 0 vulnerabilities**

## 17. PostgreSQL status

**BLOCKED — PostgreSQL ECONNREFUSED 5432.** This is what stopped the
browser run, and it is infrastructure, not a code failure. Full `npm test`
likewise not completed.

## 18. Physics digests

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All four byte-identical.

## 19. Production diff

**ZERO production source changes**, as Step 13 intends. The table-file
working set is exactly the CP324/CP325 set and nothing was added to it:

```
 M src/game3d/table/PoolTable.js                       (CP324 + CP325)
 M src/game3d/table/TableEnvironmentConfig.js           (pre-CP326)
 M src/game3d/table/TableMaterials.js                   (pre-CP326)
 M src/game3d/table/tests/TableEnvironmentConfigTest.js (pre-CP326)
?? src/game3d/table/tests/RailDecorationVisibilityTest.js  (CP324 + CP325)
?? src/game3d/table/tests/support/                         (CP324)
```

The only CP326 artifact is this report. `docs/cp326-after/` does not exist.

## 20. Recommended CP327

**Do not send CP327 through this session as another checkpoint brief.** It
would produce a third consecutive BROWSER BLOCKED report. Run the command
yourself on the Windows machine with the Arc A380, then bring the results
back.

What has to be true first:

```powershell
# 1. PostgreSQL must be running and reachable on 5432 — this is what
#    refused, before Chromium was even reached.

# 2. Chromium must be installed for Playwright:
npx playwright install chromium

# 3. Then, from D:\Projects\8ball-web :
npx playwright test e2e/cp309-mobile-visual.spec.js `
  --config=cp309c-d3d11-playwright.config.js --workers=1

# 4. IMMEDIATELY, before any other Playwright command:
New-Item -ItemType Directory -Force docs\cp326-after | Out-Null
Copy-Item test-results\cp309-c\*.png docs\cp326-after\
```

Step 4 is not optional. Playwright clears `test-results/` on start, and
CP315 destroyed the CP309-C screenshots exactly this way.

Then confirm the renderer line in the output contains
`ANGLE (… Intel(R) Arc(TM) A380 … Direct3D11 …)`. If it says SwiftShader,
stop — the evidence is not admissible.

Once `docs/cp326-after/` holds real PNGs, the measurement work can be done
from the images alone and does not need a browser again: the luminance
sampling, the feature-vs-rail deltas, the venue progression and the pocket
re-measurement are all image analysis over the projected pixel sets in §7,
using the unchanged CP320 luminance formula. That part can come back to
this session.

Still outstanding and untouched: `pocket.rim` dead config in all five
venues; `cloth.key = "tournamentGreen"` contradicting the blue/burgundy
tints; CP301 leftovers (`e2e/cp301-webserver-minimal.spec.js`,
`cp301-baseline-config.js`, `cp301-d3d11-config.js`).
