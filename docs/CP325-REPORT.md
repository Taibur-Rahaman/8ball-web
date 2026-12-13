# CP325 — Pocket Ornament Completion + D3D11 Visual Verification

**Classification: GEOMETRIC FIX HEADLESS-VERIFIED — BROWSER BLOCKED.**

`PocketOrnament` is resolved, and resolved by removing the arithmetic that
buried it rather than by picking a number that turned the assertion green.
The visibility contract is **49 passed, 0 failed** across all five venues
and verified at three viewports.

No browser ran — Chromium is still absent from this environment — so no
luminance was measured and the original "dark inlay" question remains
**unanswered**, not answered. The material question is explicitly left
open.

---

## 1. Starting tree state

```
 M src/game3d/table/PoolTable.js
 M src/game3d/table/TableEnvironmentConfig.js
 M src/game3d/table/TableMaterials.js
 M src/game3d/table/tests/TableEnvironmentConfigTest.js
?? src/game3d/table/tests/RailDecorationVisibilityTest.js
?? src/game3d/table/tests/support/
```

Confirmed present and **not reverted**:

```
TABLE_VISUAL.RAIL_BEVEL      = 0.018
TABLE_VISUAL.RAIL_SURFACE_Y  = TABLE.RAIL_HEIGHT + RAIL_BEVEL = 0.338
:1193  RailInsert            RAIL_SURFACE_Y + 0.002
:1278  RailAccent            RAIL_SURFACE_Y + 0.004
:1783  sights/sockets/studs  RAIL_SURFACE_Y
:1881  ornaments             RAIL_SURFACE_Y - 0.010
```

All four digests at the start of CP325 were the pinned values.

## 2. CP324 provenance

CP324's production change, contract test and projection helper were written
by a run whose session context is not available here; `docs/CP324-REPORT.md`
was written at the end of the previous session after re-measuring
everything. CP325 re-verified the datum constants and the four call sites
from source before touching anything.

CP324 left the contract deliberately red on two assertions and flagged it.
CP325 closes them.

## 3. PocketOrnament intent

Read from source, not assumed.

**It is intended to be visible.** `_buildOrnaments()` builds both ornaments
from one `createFlourishShape()` geometry, and `applyDecor` gates the side
ornaments on `decor.ornaments.sidePockets`, which is `true` at elite and
high-roller only:

```
pool-hall  corners 0            sidePockets false
club       corners 0            sidePockets false
pro        corners 4            sidePockets false
elite      corners 4            sidePockets TRUE
high-roller corners 4           sidePockets TRUE
```

The venue ladder's own comment for elite is "Ornament reaches the side
pockets", and for high-roller "Everything on". The visual role is a
flourish beside each side pocket, matching the corner flourishes — the
builder's comment is "Flush with the rail top so it reads as inlay."

So: enabled on purpose, described as flush, and invisible. Not intentionally
hidden.

**Why it was buried — scale, proven not guessed.** Both ornaments share one
*origin* offset while being drawn at two scales. Measured local geometry:

```
local y extent  -0.012000 .. 0.028000     ( = ORNAMENT_BEVEL .. THICKNESS + BEVEL )
CORNER_ORNAMENT_SCALE  0.52   ->  top 0.028 * 0.52 = 0.014560 above origin
POCKET_ORNAMENT_SCALE  0.30   ->  top 0.028 * 0.30 = 0.008400 above origin

origin (both)  RAIL_SURFACE_Y - 0.010 = 0.328000
corner top     0.342560   ->  +0.004560   PROUD of the 0.338 surface
pocket top     0.336400   ->  -0.001600   UNDER it
```

A single origin offset cannot mean "flush" at two scales. The deficit is
**1.6 mm**, and it is arithmetic, not intent.

> **Correction to the brief.** CP325's objective block states the remaining
> deficit as 0.0136, derived from `PocketOrnament after-low = 0.3244` versus
> the 0.3380 surface. That compares the ornament's *lowest* point to the
> surface. Every decoration on this table is seated *into* the timber and
> emerges above it — `Diamond`'s lowest point is 0.3200 and it is plainly
> visible. The criterion that matters is the *top*, and the deficit is
> 1.6 mm as CP324 reported.
>
> For the same reason CP325 does **not** implement Step 2's literal
> criterion `lowest visible point > RAIL_SURFACE_Y`. Satisfying that would
> require lifting every decoration clear of the rail so it floats above the
> timber instead of being inlaid into it — the opposite of the authored
> intent, and a far larger change than the defect warrants. The criterion
> used is the one the contract already measures: front-most pixels.

## 4. Exact geometric correction

Each ornament is now seated from **its own top** rather than from a shared
origin, so the result no longer depends on scale. The clearance is
*derived* from the corner flourish, so the decoration that already rendered
does not move.

```js
// PoolTable.js, TABLE_VISUAL
ORNAMENT_BEVEL: 0.012,          // new: names the extrude bevel already used

// PoolTable.js, _buildOrnaments()
const ornamentTop =
    TABLE_VISUAL.ORNAMENT_THICKNESS + TABLE_VISUAL.ORNAMENT_BEVEL;

const proud =
    ornamentTop * TABLE_VISUAL.CORNER_ORNAMENT_SCALE - 0.010;

const seatY = (scale) =>
    TABLE_VISUAL.RAIL_SURFACE_Y + proud - ornamentTop * scale;
```

`extrudeFlat(shape, ORNAMENT_THICKNESS, 0.012)` now passes
`ORNAMENT_BEVEL` — the same value, so the geometry is unchanged.

Before and after:

| mesh | origin before | origin after | top before | top after | proud of 0.338 |
|---|---|---|---|---|---|
| CornerOrnament | 0.328000 | **0.328000** | 0.342560 | **0.342560** | +0.004560 (unchanged) |
| PocketOrnament | 0.328000 | 0.334160 | 0.336400 | **0.342560** | −0.001600 → **+0.004560** |

`seatY(0.52)` returns `RAIL_SURFACE_Y − 0.010` **exactly**, so
`CornerOrnament` is bit-identical. The only mesh that moved is the one that
was invisible, by +6.16 mm. No scale changed. No magic number was invented:
`0.010` is the existing authored value and `proud` is computed from it.

## 5. Visibility contract result

```
49 passed, 0 failed
```

Three assertions were added to section B, pinning the fix so it cannot
silently regress:

- both ornament scales put their **top at the same height** (equality, not
  merely "both above the surface" — this is what stops a future scale change
  re-burying one)
- that height is proud of the visible rail surface
- `CornerOrnament`'s authored origin is untouched

**Mutation check.** Replacing `ornamentTop * scale` with
`ornamentTop * CORNER_ORNAMENT_SCALE` — i.e. reintroducing the
scale-insensitive seat — takes the suite to **46 passed, 3 failed**, killed
by the new equality assertion *and* both venue assertions. Restored: 49/0.

The stale CP324 comment blocks that said section D was expected to fail
were rewritten; the history is kept, the wrong instruction is gone.

## 6. Browser availability

**BLOCKED.**

```
chromium.executablePath()
  /sessions/.../ms-playwright/chromium-1234/chrome-linux64/chrome
launch({args:["--use-angle=d3d11"]})
  -> Executable doesn't exist at
     .../chromium_headless_shell-1234/chrome-headless-shell-linux64/...
PostgreSQL 5432 -> ECONNREFUSED
```

No SwiftShader substitution. No screenshots fabricated. `docs/cp325-after/`
not created. Steps 7 and 9 and the luminance half of Step 8 were not
performed.

## 7. Actual Playwright config

The brief's `e2e/cp309c-d3d11-playwright.config.js` does not exist, and was
**not** recreated. A full search found exactly two configs:

```
./playwright.config.js                     baseline
./cp309c-d3d11-playwright.config.js        the D3D11 config (repo root)
```

`cp309c-d3d11-playwright.config.js` is the working one and is the right
choice for the reasons it documents itself:

- it is at the **repo root**, and `webServer.cwd` defaults to the config
  file's directory — a config placed in `e2e/` makes Vite serve `e2e/` and
  the webServer times out (the CP299 failure its header records)
- it **inherits** the baseline's `testDir`, `globalSetup`, `globalTeardown`,
  reporter and the entire `webServer` block, and aborts if the baseline's
  `webServer.command`, `reuseExistingServer` or `cwd` has drifted
- it overrides only `launchOptions.args`, adding `--use-angle=d3d11`, and
  aborts if `webServer` was replaced rather than inherited
- it never sets SwiftShader args

Baseline integrity confirmed:

```
sha256 playwright.config.js
  78DA1F8ADDFBDEF7DD130366848BD49C4D99D10FA3CB741AF1AB7D6D1EB7A154   (pinned value)
```

## 8. Renderer string

**Not obtained.** No browser launched. Intel Arc A380 / Direct3D11 remains
unverified since CP319, which is the authority for that string.

## 9. Viewport results — geometric only

Front-most pixel counts per venue per decoration, by real-camera raycast.
`-` means the venue does not enable that decoration.

**375 × 667**

| venue | RailInsert | RailAccent | Diamond | DiamondSocket | Stud | CornerOrn | PocketOrn |
|---|---|---|---|---|---|---|---|
| pool-hall | 2 | - | 164 | - | - | - | - |
| club | 2 | 2 | 164 | 110 | - | - | - |
| pro | 2 | 2 | 164 | 110 | 105 | 82 | - |
| elite | 2 | 2 | 164 | 110 | 105 | 82 | **98** |
| high-roller | 2 | 2 | 164 | 110 | 105 | 82 | **98** |

**390 × 844**

| venue | RailInsert | RailAccent | Diamond | DiamondSocket | Stud | CornerOrn | PocketOrn |
|---|---|---|---|---|---|---|---|
| pool-hall | 4 | - | 158 | - | - | - | - |
| club | 4 | 6 | 158 | 104 | - | - | - |
| pro | 4 | 6 | 158 | 104 | 92 | 78 | - |
| elite | 4 | 6 | 158 | 104 | 92 | 78 | **98** |
| high-roller | 4 | 6 | 158 | 104 | 92 | 78 | **98** |

**430 × 932**

| venue | RailInsert | RailAccent | Diamond | DiamondSocket | Stud | CornerOrn | PocketOrn |
|---|---|---|---|---|---|---|---|
| pool-hall | 4 | - | 176 | - | - | - | - |
| club | 4 | 4 | 176 | 108 | - | - | - |
| pro | 4 | 4 | 176 | 108 | 121 | 83 | - |
| elite | 4 | 4 | 176 | 108 | 121 | 83 | **94** |
| high-roller | 4 | 4 | 176 | 108 | 121 | 83 | **94** |

Every intended-visible decoration is front-most at every viewport and
every venue. Nothing regressed.

## 10. Decoration projection results

`decorationVisibility()` projects a mesh's **vertices** and raycasts those
pixels. That makes it a reliable *existence* test but a poor *coverage*
measure for low-vertex geometry: the inlay and accent rings are
`ExtrudeGeometry` with `curveSegments: 1`, so they have ~16 vertices and
occupy only ~10 vertex-pixels even though they span the table's perimeter.

The full-frame census is the coverage figure. High-roller, 390 × 844,
82 290 rays at step 2:

```
   32015  Cloth
    9793  Rail/railWood
    9243  OuterFrame/frameWood
    5422  Cabinet/cabinetWood
    1046  RailInsert/insertWood
     811  RailAccent/brass
     208  CornerOrnament/brass
      97  PocketOrnament/brass      <- was absent entirely
      92  Diamond/brass
      48  PocketShaft
      47  HeadString
      29  DiamondSocket/silverDark
      29  PocketRim/pocketLeather
      27  Stud/brass
      20  CushionSeam
      12  Spot/sight
```

`Rail` went 9890 → 9793, exactly the 97 pixels `PocketOrnament` now
occupies. The pixels were taken from the rail that was hiding it and from
nothing else — no other mesh's count changed.

Projected sample regions the browser run should target at 390 × 844
(high-roller), in place of the CP320 coordinates:

```
  RailInsert       occupies    10 vertex-px,  1046 census px
  RailAccent       occupies    10 vertex-px,   811 census px
  Diamond          occupies   502 vertex-px,    92 census px
  DiamondSocket    occupies   464 vertex-px,    29 census px
  Stud             occupies   198 vertex-px,    27 census px
  CornerOrnament   occupies   292 vertex-px,   208 census px
  PocketOrnament   occupies   212 vertex-px,    97 census px
```

## 11. Real visible-inlay measurements

**Not performed — no browser.**

This is the measurement CP325 most wanted and could not take. Every
decoration is now geometrically visible for the first time since CP270, so
the "dark inlay" question can be asked of the actual inlay — but luminance
requires a render, and inventing numbers here would repeat exactly the
error CP317 through CP322 made.

What the browser run must do, stated so it is not lost: for each of
`RailInsert`, `RailAccent`, `Diamond`, `DiamondSocket`, `Stud`,
`CornerOrnament`, `PocketOrnament`, sample the pixels §10 lists, record
luminance, sample the adjacent `Rail/railWood` pixels, and report the
delta. The CP320 band (x 180–210, y 135–137 / 140–160) must **not** be the
primary target: CP323 §8 showed a fixed pixel box is unstable under the
camera's 0.25× cue-ball follow, and CP323 also showed that band is
`railWood` rather than any inlay.

## 12. Pocket measurements

Pocket geometry, radius, depth, collision and opening are **untouched** —
proven by the COLLIDER digest (§18) and by the 276 green Pocket assertions.
CP319's pocket contracts (opacity, darkness ≤ 0.10, floor ≤ shaft ≤ lip)
remain in place and green.

Pocket **luminance** post-fix is unmeasured. The pre-fix baseline stands at
CP319/CP320's figures (high-roller pocket − rail = +3.58, versus +16.57 at
pool-hall) and should be re-measured in the same browser run, because
`PocketOrnament` now renders beside each side pocket and the pocket/rail
transition it sits in has changed.

`pocket.rim` remains dead config in all five venues — defined but never
read (`pocket.leather` is the only field consumed, `Pool3D.js:612`).
Documented, not touched: it is not implicated in any measured defect.

## 13. Material question status

**MATERIAL STILL NEEDS INVESTIGATION.**

CP317's albedo change and CP319's fill change were neither reverted nor
endorsed, exactly as Step 10 directs. They were applied to surfaces that
CP323 proved were not being measured, so they have never actually been
evaluated — CP320's "rail +0.53" and "rail −0.01" were measurements of
`railWood`, which is not what either change was aimed at.

No material, colour, metalness, roughness, lighting, `environmentIntensity`,
exposure, camera or renderer value was changed in CP325.

## 14. Tests

| suite | result |
|---|---|
| **RailDecorationVisibility** | **49 passed, 0 failed** |
| TableEnvironment | 151 passed, 0 failed |
| VenueDecor | 86 passed, 0 failed |
| Pocket | 276 passed, 0 failed |
| Cushion | 68 passed, 0 failed |
| Mobile | 195 passed, 0 failed |

Mutation: 1 mutant (scale-insensitive seat), killed by 3 assertions.

## 15. npm audit

`npm audit --audit-level=high` → **found 0 vulnerabilities**

## 16. PostgreSQL status

**BLOCKED — PostgreSQL ECONNREFUSED 5432.** Full `npm test` not completed;
a full run is also cut short by this environment's ~178 s command ceiling.
Infrastructure limitation, not a test failure.

## 17. Physics digests

Before and after:

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All four byte-identical.

## 18. Collider digest

```
af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

Unchanged, and asserted **inside the suite** (section C) rather than only
in a manual step, with an explicit assertion that neither `RAIL_BEVEL` nor
any ornament value reaches the collider payload.

```
TABLE.RAIL_HEIGHT = 0.32          unchanged
CP321 seam                        absent (only historical comments remain)
experimental metalness 0.92/0.88/0.84 retained in the ladder:  NONE
high-roller trim.metalness 0.96, wood.metalness 0.22
```

## 19. Production diff

```
M src/game3d/table/PoolTable.js
    + TABLE_VISUAL.ORNAMENT_BEVEL = 0.012   (names the bevel already in use)
    ~ extrudeFlat(..., 0.012) -> extrudeFlat(..., ORNAMENT_BEVEL)   same value
    ~ _buildOrnaments(): shared `y` -> seatY(scale), seating by the
      ornament's own top; corner unchanged to the bit, pocket +6.16 mm
M src/game3d/table/tests/RailDecorationVisibilityTest.js
    + 3 assertions pinning the scale-invariant seat
    ~ stale CP324 "expected to fail" comments rewritten as history
+ docs/CP325-REPORT.md
```

One mesh moved. Nothing else in production changed.

## 20. Remaining issues

1. **No browser verification.** The strongest classification is unavailable
   until the D3D11 run happens. Geometric visibility is proven; legibility
   is not.
2. **The material question is open**, and for the first time it can be asked
   of the right surfaces (§13).
3. **The "inlay inversion" has never been measured on the inlay.** CP320's
   −1.60 was a highlight-vs-body contrast on `railWood`.
4. **`pocket.rim`** dead config in all five venues.
5. **`cloth.key = "tournamentGreen"`** contradicts the blue/burgundy tints.
6. `decorationVisibility()` undercounts coverage for low-vertex meshes
   (§10). Fine for the `>= 1` contract, but do not read its numbers as
   areas.
7. CP301 leftovers still in the tree: `e2e/cp301-webserver-minimal.spec.js`,
   `cp301-baseline-config.js`, `cp301-d3d11-config.js`.

## 21. Recommended CP326

**CP326 should be the browser run, and nothing else.**

Everything geometric is done and pinned. The single blocking gap is that no
pixel has been rendered since CP319 — which was before the decorations
existed on screen at all. Run on the machine with the Intel Arc A380:

```
npx playwright test e2e/cp309-mobile-visual.spec.js `
  --config=cp309c-d3d11-playwright.config.js --workers=1
# then IMMEDIATELY copy test-results\cp309-c\*.png to docs\cp326-after\
# (Playwright clears test-results/ on start)
```

1. Confirm the renderer string is `ANGLE (... Intel(R) Arc(TM) A380 ...
   Direct3D11 ...)`.
2. Measure each decoration at the §10 projected pixels against adjacent
   rail. This is the first real measurement of the venue ladder.
3. Re-measure the pocket figures — `PocketOrnament` now renders beside each
   side pocket.
4. Judge z-fighting and floating by eye as well as by number. Statically
   nothing is coplanar and the largest standoff is 0.28 screen px, but a
   render is the only thing that settles shimmer.
5. **Then** classify the material question, and only after that consider a
   controlled material checkpoint. Do not tune anything in CP326.
