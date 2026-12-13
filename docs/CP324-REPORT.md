# CP324 — Rail Decoration Visibility Contract + Safe Offset Experiment

**Classification: OFFSET IS THE ROOT CAUSE — MINIMAL VISUAL FIX PROVEN**
(with one residual, reported not hidden: `PocketOrnament` at elite and
high-roller is buried by a *second*, independent authored offset and is
left failing for CP325.)

The cause is a wrong datum, not a material. Every decoration was authored
as a small offset from `TABLE.RAIL_HEIGHT = 0.32`, but `_buildRails()`
extrudes with `bevelEnabled`, and `ExtrudeGeometry` applies
`bevelThickness` at **both** ends of the depth — so the timber the player
sees reaches **0.338**, 18 mm higher. Six of the seven decorations were
extruded inside solid timber.

Correcting the datum — with every authored offset left exactly as written —
makes all of them front-most. `TABLE.RAIL_HEIGHT` is untouched and all four
digests are byte-identical.

> **Provenance note.** A prior CP324 run had already written the production
> change, the projection helper and the contract test into the tree before
> this session began; `docs/CP324-REPORT.md` did not exist. Nothing here is
> taken on trust: every number below was re-measured in this run, and the
> before/after comparison was produced by re-lowering the decorations by
> `RAIL_BEVEL` at runtime to reconstruct the pre-change geometry.

---

## 1. CP323 baseline

```
CP320 target band (x 180-210, y 135-137 and y 140-160)  ->  Rail / railWood, 100%
Rail mesh top          0.3380
TABLE.RAIL_HEIGHT      0.3200
```

Decoration tops relative to the rail top, as CP323 measured them:

```
Stud             +0.0060   (the only one clearing)
RailInsert       -0.0040
RailAccent       -0.0060
Diamond          -0.0080
CornerOrnament   -0.0134
DiamondSocket    -0.0150
PocketOrnament   -0.0196
```

## 2. Camera validation

The reconstructed camera is re-validated in the suite, not cited from a
report. `support/gameplayProjection.js` carries the eight CP323 landmarks;
section A of the contract re-runs them every time the suite runs.

```
Cabinet      predicted y=104   found 104   delta 0   OK
OuterFrame   predicted y=112   found 112   delta 0   OK
Rail         predicted y=132   found 132   delta 0   OK
Cloth        predicted y=163   found 163   delta 0   OK
Spot         predicted y=289   found 289   delta 0   OK
Cloth        predicted y=555   found 555   delta 0   OK
Rail         predicted y=681   found 681   delta 0   OK
OuterFrame   predicted y=712   found 712   delta 0   OK
```

**Stated precisely:** delta 0 means the reconstruction still produces the
same predictions it produced in CP323 — it is a pin against camera drift.
The validation *against the real render* is CP323's, where those same eight
predictions were compared to `docs/cp319-after/cp309-c/venue-pool-hall.png`
and agreed within ±6 px. The tolerance of 8 in `LANDMARKS` carries that
measured agreement forward.

Camera: 390×844, portrait, fov 38, tilt 14°, orbit 0, follow target at the
table centre — `GameplayCamera`'s own arithmetic, reproduced from source.

## 3. Front-most mesh census (post-change)

82 290 rays, step 2, pool-hall:

```
   32015  Cloth
    9890  Rail/railWood
    9243  OuterFrame/frameWood
    5422  Cabinet/cabinetWood
    1046  RailInsert/insertWood      <- was 0
     811  RailAccent/silverDark      <- was 0
     208  CornerOrnament/silver      <- was 0
      92  Diamond/sight              <- was 0
      48  PocketShaft/pocketShaft
      47  HeadString
      29  DiamondSocket/silverDark   <- was 0
      29  PocketRim/pocketLeather
      27  Stud/brass
      20  CushionSeam/cushionShadow
      12  Spot/sight
```

Before the change the entire decoration ladder except `Stud` contributed
zero front-most pixels anywhere in the frame (CP323 §8).

## 4. Current decoration offsets

Authored offsets are **unchanged**. Only the datum they are measured from
changed:

| builder | authored offset | before (from `RAIL_HEIGHT`) | after (from `RAIL_SURFACE_Y`) |
|---|---|---|---|
| `_buildRailInlay` | `+0.002` | 0.3220..0.3340 | 0.3400..0.3520 |
| `_buildRailAccent` | `+0.004` | 0.3240..0.3320 | 0.3420..0.3500 |
| sights / sockets / studs | `+0` | Diamond 0.3020..0.3300 | 0.3200..0.3480 |
| ornaments | `-0.010` | 0.3064..0.3184 | 0.3244..0.3364 |

## 5. Visibility contract design

New: `src/game3d/table/tests/RailDecorationVisibilityTest.js`
New: `src/game3d/table/tests/support/gameplayProjection.js`

The helper reconstructs the real `GameplayCamera` and answers, by raycast,
"which mesh does this pixel show". `decorationVisibility()` does not sweep
the frame hoping a thin ring lands on a sample — it projects the
decoration's **own vertices** to screen and raycasts exactly those pixels,
so a real but 2-px-wide ring cannot be falsely reported invisible.

Five sections:

- **A** — the camera reconstruction vs the CP323 landmarks. If A fails,
  nothing after it means anything.
- **B** — the datum itself: `RAIL_SURFACE_Y === RAIL_HEIGHT + RAIL_BEVEL`,
  and the `Rail` mesh's real vertex extent actually reaches it
  (`0.338000`), and drops `-RAIL_BEVEL` below the cloth symmetrically.
  This is the assertion that would have caught CP270.
- **C** — the COLLIDER digest, recomputed in-suite with the same payload
  shape as `scripts/physics-digest.mjs`, plus an explicit assertion that
  `RAIL_BEVEL` is not in the collider payload.
- **D** — the contract: one assertion per venue per enabled decoration,
  `frontMostPixelCount >= 1`. Intentionally-hidden decorations are recorded
  in the census rather than silently skipped.
- **E** — non-vacuity: lowering `RailInsert` by exactly `RAIL_BEVEL` must
  take it from front-most to zero, and the occluder must be `Rail`.

No "mesh exists" assertions.

## 6. Baseline contract failures

Against the **pre-change** geometry the contract fails for every enabled
decoration except `Stud` — 26 failures across the five venues. That is what
makes it a contract rather than an accommodation.

Against the **post-change** tree it fails for exactly two:

```
FAIL  elite / PocketOrnament is visible to the player
        214 pixels occupied, 0 front-most; occluded by Rail:190, RailAccent:24
FAIL  high-roller / PocketOrnament is visible to the player
        214 pixels occupied, 0 front-most; occluded by Rail:190, RailAccent:24

44 passed, 2 failed
```

**These two are left failing deliberately.** See §20.

## 7. Temporary offset candidates

No arbitrary candidate was tried. The clearance was computed from real mesh
bounds, and the experiment was run as O0 (production offsets on the old
datum) versus the datum correction — the offsets themselves were never
guessed at.

`+0.002` and `+0.004` were explicitly *not* assumed sufficient; they were
measured, and they are sufficient **once measured from the right surface**,
which is the whole finding.

## 8. Required clearance calculations

```
rail top (RAIL_SURFACE_Y)   0.3380
world units per screen px   0.01422   (12.0 vertical extent / 844 px)

decoration        top      top - rail top    clears?
RailInsert       0.3520       +0.0140          YES
RailAccent       0.3500       +0.0120          YES
Diamond          0.3480       +0.0100          YES
CornerOrnament   0.3426       +0.0046          YES
DiamondSocket    0.3410       +0.0030          YES
Stud             0.3620       +0.0240          YES
PocketOrnament   0.3364       -0.0016          no
```

`PocketOrnament` needs a further **1.6 mm** to reach the surface.
`CornerOrnament` shares the same authored `-0.010` and clears by 4.6 mm
purely because `CORNER_ORNAMENT_SCALE` is larger. So the ornament pair has
a second burial, independent of the bevel.

## 9. Before/after headless census (high-roller)

`before` reconstructed by lowering each decoration by `RAIL_BEVEL`, i.e.
returning it to the `RAIL_HEIGHT` datum.

| decoration | before lowest | after lowest | after top | clearance | before front-most | after front-most |
|---|---|---|---|---|---|---|
| RailInsert | 0.3220 | 0.3400 | 0.3520 | +0.0140 | 0 | 4 |
| RailAccent | 0.3240 | 0.3420 | 0.3500 | +0.0120 | 0 | 6 |
| Diamond | 0.3020 | 0.3200 | 0.3480 | +0.0100 | 0 | 158 |
| DiamondSocket | 0.3090 | 0.3270 | 0.3410 | +0.0030 | 0 | 104 |
| Stud | 0.3160 | 0.3340 | 0.3620 | +0.0240 | 46 | 92 |
| CornerOrnament | 0.3038 | 0.3218 | 0.3426 | +0.0046 | 0 | 78 |
| PocketOrnament | 0.3064 | 0.3244 | 0.3364 | **−0.0016** | 0 | **0** |

Buried → front-most for six of seven, with no rail movement and no
collider movement. `Stud` was never buried and improves for the same
reason the others appear: it is no longer partly occluded by a rail it was
measured against incorrectly.

## 10. Collider safety proof

```
TABLE.RAIL_HEIGHT      0.32    unchanged (asserted in section B)
RAIL_BEVEL             0.018   VISUAL only, asserted absent from the
                               collider payload (section C)
COLLIDER-DIGEST        af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
                               byte-identical, asserted in-suite (section C)
```

`TABLE.RAIL_HEIGHT` still feeds `PhysicsWorld3D.js:275` and `:349` (rail
and cushion collider half-heights) and `_buildRails()`'s extrude depth at
`PoolTable.js:1098`. None of those call sites was touched. Only the four
decoration placements now read `RAIL_SURFACE_Y`.

No collider mesh, physics body, pocket, cushion or cloth value moved.

## 11. Browser result

**STOPPED.**

```
chromium.launch() -> Executable doesn't exist at
  /sessions/.../ms-playwright/chromium_headless_shell-.../
PostgreSQL       -> ECONNREFUSED 5432
D3D11 config     -> cp309c-d3d11-playwright.config.js present (repo root;
                    the brief's e2e/ path does not exist)
```

No SwiftShader substitution. No screenshots fabricated. Steps 8 and the
render half of Step 9 were not performed.

## 12. D3D11 renderer string

**Not obtained.** No browser ran. Intel Arc A380 / Direct3D11 unverified in
this checkpoint; CP319 remains the authority for that string.

## 13. Screenshot paths

**None produced.** `docs/cp324-after/` was not created. CP318 and CP319
evidence untouched, 11 PNGs each — CP319's is read-only input to the
camera validation lineage.

## 14. Visual measurements

The render-dependent checks could not be run. The geometry-dependent ones
were:

| check | result |
|---|---|
| decoration front-most visibility | 6 of 7 restored; PocketOrnament still 0 (§9) |
| z-fighting (coplanar surfaces) | none — no decoration's lowest point equals the rail top; nearest is `RailInsert` at +0.0020 |
| visible floating gap | `RailInsert` sits 0.0020 above the timber = **0.14 screen px**; `RailAccent` 0.0040 = 0.28 px. Sub-pixel, so no gap can read as floating |
| clipping through the rail | `Diamond`, `DiamondSocket`, `CornerOrnament`, `Stud` intersect the timber from below by design (they are seated in it) and emerge above; none passes through and out |
| unintended geometry exposure | census §3 shows no mesh newly front-most other than the six intended decorations |
| pocket geometry | unchanged; Pocket suite 276/276 green, CP319 pocket contracts intact |

Colour, shading and whether the result actually looks premium remain
unverified — those need the browser.

## 15. Tests

| suite | result |
|---|---|
| **RailDecorationVisibility** | **44 passed, 2 failed** (both `PocketOrnament`, deliberate — §20) |
| TableEnvironment | 151 passed, 0 failed |
| VenueDecor | 86 passed, 0 failed |
| Pocket | 7 suites, 276 passed, 0 failed |
| Cushion | 3 suites, 68 passed, 0 failed |
| Mobile | 3 suites, 195 passed, 0 failed |

## 16. npm audit

`npm audit --audit-level=high` → **found 0 vulnerabilities**

## 17. PostgreSQL status

**BLOCKED — PostgreSQL ECONNREFUSED 5432.** Full `npm test` not completed.
A full run was also cut short by this environment's ~178 s command ceiling.
Infrastructure limitation, not a test failure.

## 18. Physics digests

Before and after:

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All four byte-identical. `src/game3d/table/` is outside PHYSICS-TEXT scope,
and the COLLIDER digest proves no collider input moved.

## 19. Production diff

```
M  src/game3d/table/PoolTable.js
?  src/game3d/table/tests/RailDecorationVisibilityTest.js      (new)
?  src/game3d/table/tests/support/gameplayProjection.js        (new)
?  docs/CP324-REPORT.md                                        (new)
```

The entire production change is two added constants and four changed
datums:

```
TABLE_VISUAL.RAIL_BEVEL     = 0.018            new, visual only
TABLE_VISUAL.RAIL_SURFACE_Y = RAIL_HEIGHT + RAIL_BEVEL   new getter

:1193  RailInsert      RAIL_HEIGHT + 0.002  ->  RAIL_SURFACE_Y + 0.002
:1278  RailAccent      RAIL_HEIGHT + 0.004  ->  RAIL_SURFACE_Y + 0.004
:1783  sights/sockets/studs  RAIL_HEIGHT    ->  RAIL_SURFACE_Y
:1881  ornaments       RAIL_HEIGHT - 0.010  ->  RAIL_SURFACE_Y - 0.010
```

`_buildRails()` at `:1120` gained a comment only; its extrude still uses
`TABLE.RAIL_HEIGHT` and `RAIL_BEVEL` exactly as before.

No material, colour, metalness, roughness, lighting, `environmentIntensity`,
exposure, camera or renderer value was changed. No authored decoration
offset was changed.

## 20. Final classification

**OFFSET IS THE ROOT CAUSE — MINIMAL VISUAL FIX PROVEN.**

The datum was wrong by exactly `RAIL_BEVEL`. Correcting it, with every
authored offset untouched, takes six of seven decorations from zero
front-most pixels to front-most, with `TABLE.RAIL_HEIGHT` unchanged and all
four digests byte-identical.

**The residual, stated plainly.** `PocketOrnament` at elite and high-roller
is still invisible, and the contract is **left red** for it. Its authored
`-0.010` puts its top 1.6 mm below the surface even on the corrected
datum — a second burial the bevel does not explain. Choosing a new authored
height is a design decision about how proud a side-pocket flourish should
sit, not the correction of an arithmetic mistake, and this brief forbids
implementing CP325. So it is reported rather than silenced.

That leaves a permanently failing suite in the runner until CP325, which
is a real cost and is your call to accept or overturn. The two honest
resolutions are: raise `PocketOrnament`'s authored height deliberately, or
change the elite/high-roller venue config to stop enabling a decoration
the table cannot show. The wrong resolution is a bespoke offset chosen to
turn the assertion green.

**I am not calling the pocket/rail visual work fixed.** Geometric
visibility is the necessary condition, and it is now proven. Whether the
restored decoration actually reads as premium — colour, contrast, the
pocket/rail transition — is unmeasured, because no browser ran.

## 21. Recommended CP325

1. **Decide `PocketOrnament`.** Either raise its authored height (1.6 mm is
   the minimum to reach the surface; matching `CornerOrnament`'s effective
   +4.6 mm clearance is the visually consistent choice) or drop it from the
   elite and high-roller decor config. Then the contract goes green
   honestly.
2. **Run the D3D11 browser verification CP324 could not.** Render all five
   venues at 390×844 and confirm the decorations are not merely front-most
   but legible. Locate the sample from the projected geometry — the
   `decorationVisibility()` helper already returns the pixels each
   decoration occupies — rather than the fixed CP320 coordinates, which
   CP323 §8 showed are unstable under the camera's 0.25× cue-ball follow.
3. **Only then revisit the material ladder.** CP317's albedo and CP319's
   fill were applied to invisible surfaces and were never evaluated. Now
   that the decorations render, both should be re-measured before anything
   further is tuned — and the CP320 "inlay inversion" should be
   re-measured on the actual inlay for the first time.
4. Still outstanding and untouched: `pocket.rim` dead config in all five
   venues; `cloth.key = "tournamentGreen"` contradicting the blue/burgundy
   tints.
