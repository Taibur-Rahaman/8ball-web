# CP323 — Target Mesh Isolation

**Classification: TARGET IS OCCLUDED-OVERLAPPED.**

The identity question is answered, and the answer is none of the three
briefed candidates. The CP320 target pixels are `Rail` / `railWood`. Every
candidate — `RailAccent`/`silverDark`, `Diamond`/`sight`,
`CornerOrnament`/`silver` — is buried inside the `Rail` solid and
contributes **zero** front-most pixels anywhere in the 390×844 gameplay
frame, at any venue.

So does the rail inlay itself (`RailInsert`/`insertWood`). This is the
finding that retires CP317, CP319, CP321 and CP322 in one step.

---

## 1. Browser preflight

**Chromium UNAVAILABLE.**

```
browserType.launch: Executable doesn't exist at
  /sessions/.../chromium_headless_shell-1234/chrome-headless-shell-linux64/...
PostgreSQL  -> ECONNREFUSED 5432 (globalSetup refuses before any browser)
D3D11 config -> present (cp309c-d3d11-playwright.config.js, repo root)
```

Per Step 1 the browser phase was **stopped**. No SwiftShader substitution,
no fabricated screenshots. `docs/cp323-after/cp323-isolation/` was **not
created**. Steps 4–7 (visibility-isolation renders) were not performed.

Work continued as static/headless source analysis, as Step 1 directs. It
turned out to be sufficient to resolve the identity question outright.

## 2. Exact source/material mapping for the three candidates

Obtained by instantiating `new PoolTable({ cueRack: false })` headlessly,
calling `updateMatrixWorld(true)`, and reading real world-space
`THREE.Box3` bounds and real material objects. No values assumed.

| # | mesh | builder | material | instances | world yMin..yMax | metalness | roughness | base colour | ladder |
|---|---|---|---|---|---|---|---|---|---|
| A | `RailAccent` | `_buildRailAccent` (PoolTable.js:1185) | `silverDark` | 1 | 0.3240..0.3320 | 0.88 | 0.34 | `#6e6b64` | `env.trim.*` |
| B | `Diamond` | sights | `sight` | 1 | 0.3020..0.3300 | 0.18 | 0.22 | `#f2ecdc` | `env.accents.sight` |
| C | `CornerOrnament` | corner flourish | `silver` | 4 | 0.3038..0.3246 | 0.92 | 0.28 | `#c9c6bd` | `env.trim.*` |

Visibility state at default construction: `RailAccent.visible = false`
(venue 1 has the accent off); A, B and C are all **`visible = true`** once
`applyDecor(findEnvironment("high-roller").decor)` runs, with `RailAccent`
and `Diamond` re-materialled to `brass` and `CornerOrnament` to `brass`.
Visibility is therefore **not** the reason they do not render.

## 3. Static overlap analysis

### 3.1 The camera, reconstructed and then validated

`GameplayCamera` owns the gameplay transform (`Pool3D.externalCameraControl`).
Reconstructed exactly from source for the CP309-C venue-sweep viewport:

```
viewport        390 x 844   aspect 0.4621   isPortrait = true
mode            THREE_D  fov 38  tilt 14deg  distanceScale 1.0  orbit 0
up              (0, 0, 1)                      GameplayCamera:196
fit extents     vertical 12.0000  horizontal 7.2000     (portrait swap)
distance        22.62604   (forVertical 17.4253, forHorizontal 22.6260)
position        (5.4737, 21.9539, 0)   lookAt (0, 0, 0)
```

`#app` is `width:100%; height:100%` (style.css:9) and the canvas is sized
to it, so the render target is the whole 390×844 screenshot and
NDC→pixel is direct.

**Validation against the real CP319 screenshot** — this is what makes the
rest of the analysis admissible. Predicted front-most-mesh transitions
down column x=195 versus the actual pixels of
`docs/cp319-after/cp309-c/venue-pool-hall.png`:

| predicted transition | predicted y | measured in PNG | agreement |
|---|---|---|---|
| Cabinet → OuterFrame | 112 | luminance spike 12.9 → 47.6 at y=112 | exact |
| OuterFrame → Rail | 132 | bright rail band begins, 156.1 at y=136 | ±4 px |
| Rail → Cloth | 163 | first green pixel y=168 | 5 px |
| Cloth → Spot (head) | 289..294 | bright rows 288..298 | inside |
| Cloth → Spot (foot) | 549..554 | bright rows 544..554 | inside |
| Cloth → Rail | 681 | last green pixel y=675 | 6 px |
| OuterFrame → Cabinet → background | 712 / 732 / 740 | dark from ~736 | ±5 px |

Eight independent landmarks, all within ±6 px. The reconstruction is
sound, and in particular the two spot positions — which depend on the
camera's translation, not just its framing — confirm the follow target was
at or very near zero when that screenshot was taken.

### 3.2 Analytic raycast at the CP320 sample regions

`THREE.Raycaster` from the reconstructed camera through every pixel of the
two CP320 regions. Front-most hit = what the pixel actually shows.

**CP320 "inlay line", x 180–210, y 135–137 (60 samples):**

```
FRONT-MOST
  100.0%  Rail/railWood
ANY HIT ALONG THE RAY (occluded)
  100.0%  Rail/railWood      100.0%  Cabinet/cabinetWood   100.0%  Apron/frameWood
   93.3%  RailInsert/insertWood   91.7%  Cloth   83.3%  OuterFrame/frameWood
    5.0%  DiamondSocket/silverDark     1.7%  Diamond/sight
```

**CP320 "rail band", x 180–210, y 140–160 (600 samples):**

```
FRONT-MOST
  100.0%  Rail/railWood
ANY HIT ALONG THE RAY (occluded)
  100.0%  Rail/railWood   100.0%  Cloth   100.0%  Cabinet   100.0%  Apron
   55.3%  Cushion/cushion    8.7%  RailAccent/silverDark
    3.5%  DiamondSocket/silverDark     2.3%  Diamond/sight
```

Depth order at the band centre (195, 136):

```
d=22.8765  Rail/railWood        <- visible
d=22.8807  RailInsert/insertWood   (4.2 mm behind)
d=23.2285  OuterFrame/frameWood
d=23.2342  Cloth
d=23.4988  Cabinet/cabinetWood
d=24.2184  Apron/frameWood
```

### 3.3 Classification, per the Step 3 criteria

| candidate | overlaps the CP320 band? | front-most there? | classification |
|---|---|---|---|
| A `RailAccent`/`silverDark` | occluded hit on 8.7% of rail-band rays, 0% of inlay-line rays | never | **NO OVERLAP** (occluded) |
| B `Diamond`/`sight` | occluded hit on 1.7% / 2.3% | never | **NO OVERLAP** (occluded) |
| C `CornerOrnament`/`silver` | never on any ray in either region | never | **NO OVERLAP** |

No candidate was eliminated by its material colour. All three were
eliminated by geometry and depth.

## 4–7. Visibility isolation renders

**Not performed.** Chromium unavailable; Step 1 stops the browser phase.
No `docs/cp323-after/` directory was created and no screenshot is claimed.

The static equivalent — an analytic front-most census over the whole frame
— was run instead, and answers the same question without a renderer.

## 8. Strongest static conclusion — the identity IS resolved

A full-frame front-most census (every row, every second column, 164 580
rays) at 390×844 with high-roller decor applied:

```
  64031  Cloth
  24192  Rail/railWood
  18486  OuterFrame/frameWood
  10844  Cabinet/cabinetWood
     96  PocketShaft/pocketShaft
     93  HeadString
     58  PocketRim/pocketLeather
     40  CushionSeam/cushionShadow
     24  Spot/sight
     14  Stud/brass

  RailAccent      front-most pixels: ZERO
  Diamond         front-most pixels: ZERO
  CornerOrnament  front-most pixels: ZERO
  RailInsert      front-most pixels: ZERO
  DiamondSocket   front-most pixels: ZERO
  PocketOrnament  front-most pixels: ZERO
```

### Why: every decoration is below the rail's top surface

`TABLE.RAIL_HEIGHT = 0.32`, but the `Rail` mesh's own top face is at
**y = 0.3380** — 18 mm above nominal. Every decorative ring is placed at
`RAIL_HEIGHT + a few millimetres` and therefore lands *inside* the rail
solid:

| mesh | material | top y | vs rail top (0.3380) |
|---|---|---|---|
| OuterFrame | frameWood | 0.3684 | **+0.0304** (visible) |
| Stud | brass | 0.3440 | **+0.0060** (visible — 14 px) |
| Rail | railWood | 0.3380 | 0 |
| RailInsert | insertWood | 0.3340 | −0.0040 **buried** |
| RailAccent | silverDark | 0.3320 | −0.0060 **buried** |
| Diamond | sight | 0.3300 | −0.0080 **buried** |
| CornerOrnament | silver | 0.3246 | −0.0134 **buried** |
| DiamondSocket | silverDark | 0.3230 | −0.0150 **buried** |
| PocketOrnament | silver | 0.3184 | −0.0196 **buried** |

`Stud` is the only decorative element that clears the rail, and it is the
only one with any visible pixels in the census. That is the control case:
the mechanism is confirmed by the one element that escapes it.

### What this retires

- **CP317** raised `insertWood` albedo by +33/255. `RailInsert` is not
  visible. The measured +0.53 on the rail was `railWood`, not the inlay.
- **CP319** raised hemisphere fill 38%. It lit `railWood`; the inlay was
  never in frame.
- **CP321/CP322** were designed to vary `trim` or `wood` metalness to move
  the "inlay". Neither ladder could ever have moved a buried mesh. Both
  would have returned null, and the null would have been misread again.
- **CP320's root-cause analysis must be corrected.** The metalness-versus-
  fixed-`environmentIntensity` account is a coherent story about metal
  trim, but it is not what those pixels are. `environmentIntensity` is not
  the lever for the measured inversion.

### What the CP320 numbers actually measured

Both CP320 bands are the same mesh and the same material. The "inlay line"
at y 135–137 is the rail's top edge, where a warm specular highlight falls;
the "rail band" at y 140–160 is the rail's flatter face below it. The
`inlay − rail` figure is therefore a *highlight-minus-body* contrast on one
piece of wood, not a relationship between two materials.

This also explains CP322's hue result without any metal: the measured
`rgb(171,158,136)` is warm-white because it is the lamp's dielectric
specular reflection, not because the surface is `silverDark` or `sight`.
CP322 §14's conclusion "the band is not wood" is **withdrawn** — it is
wood, seen through a specular highlight that carries the light's colour
rather than the albedo's.

### Reproducibility caveat, reported honestly

`GameplayCamera.update()` adds `0.25 × cue-ball position` to both the
camera position and the look target. Re-running the raycast with plausible
follow offsets:

```
offset (0,0, 0.0)  y=136 -> Rail/railWood        y=150 -> Rail/railWood
offset (0,0,-0.6)  y=136 -> Cloth                y=150 -> Cloth
offset (0,0,+0.6)  y=136 -> Cabinet/cabinetWood  y=150 -> OuterFrame/frameWood
```

A fixed pixel box is not a stable sample of a mesh under a following
camera. The CP319 screenshot happens to have been taken at ~zero offset
(§3.1 proves it), so the CP317/CP319/CP320 comparisons are valid *against
each other*, but the coordinates are not safe to reuse blind. Any CP324
measurement should locate its sample from the render, not from fixed
coordinates.

## 9. Tests

| suite | result |
|---|---|
| TableEnvironment | 151 passed, 0 failed |
| VenueDecor | 86 passed, 0 failed |
| Pocket | 7 suites, 276 passed, 0 failed |
| Cushion | 3 suites, 68 passed, 0 failed |
| Mobile | 3 suites, 195 passed, 0 failed |

Run after the seam removal, i.e. against the final tree.

`npm audit --audit-level=high` → **found 0 vulnerabilities**

Full `npm test` not completed: PostgreSQL unreachable (`ECONNREFUSED
5432`). Infrastructure limitation, not a test failure.

## 10. CP321 seam removed

`CP321_ACTIVE`, `CP321_TARGET`, `CP321_VALUE` and `cp321Override()` are
**deleted** from `src/game3d/table/TableEnvironmentConfig.js` (2 711
characters), and `findEnvironment()` returns the frozen entries directly
again.

The Step 10 "unless needed for a later controlled experiment" allowance
does not apply: the seam exists to vary metalness on meshes that §8 proves
cannot render. Keeping it would preserve apparatus for an experiment that
should not be run.

```
grep -n "CP321\|cp321Override" TableEnvironmentConfig.js  -> no matches
node --check TableEnvironmentConfig.js                    -> SYNTAX OK
findEnvironment("nope").id                                -> "pool-hall"
Object.isFrozen(findEnvironment("high-roller"))           -> true
```

## 11. Production values — unchanged

```
venue        wood.metal  trim.metal  trim.rough  hemisphere  sight
pool-hall       0.04        0.72        0.38        0.62     d8cdb4
club            0.06        0.78        0.32        0.58     e2d6ba
pro             0.10        0.86        0.24        0.54     f0e2bd
elite           0.14        0.90        0.18        0.50     f7ead0
high-roller     0.22        0.96        0.12        0.47     fff3d8
```

high-roller `trim.metalness = 0.96`, `wood.metalness = 0.22`,
`hemisphere = 0.47` — all three at their pre-CP321 values. No `0.92`,
`0.88` or `0.84` metalness exists anywhere in the venue ladder. The only
`0.04` present is pool-hall's own production `wood.metalness`.

**No production material value was changed in CP323.** The only source
change is the subtractive removal of the CP321 experimental seam.
`environmentIntensity` untouched. No geometry, pocket, cushion, cloth or
physics value touched.

## 12. Physics digests

Before and after:

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All four byte-identical.

## 13. Screenshots

**None produced.** `docs/cp323-after/` was not created. CP318 and CP319
evidence untouched: 11 PNGs each, read-only, used as the validation input
for §3.1.

## 14. Regression contracts added

**None.** The brief is an identity experiment, not a fix, and a contract
asserting the current burial would entrench it. The correct contract —
"every decorative mesh the venue enables is visible from the gameplay
camera" — belongs with the fix that makes it pass, in CP324.

## 15. Mutation testing

Not applicable. No production behaviour was added; the only change is a
deletion of test-only apparatus, covered by the 151 TableEnvironment
assertions re-run in §9.

## 16. Files changed

```
src/game3d/table/TableEnvironmentConfig.js   CP321 seam removed (subtractive)
docs/CP323-REPORT.md                         new
```

Four temporary analysis scripts were written at the repo root during the
audit and deleted before verification; none is present in the tree.

## 17. Remaining table visual issues

1. **Every rail decoration is geometrically buried** — inlay, accent,
   diamonds, sockets, corner ornaments and pocket ornaments all sit below
   the `Rail` mesh's 0.3380 top face. The entire CP270 venue decoration
   ladder is invisible in gameplay. `Stud` alone escapes, at +0.0060.
2. The high-roller "inlay inversion" (CP320, −1.60) is a
   highlight-versus-body contrast on `railWood`, not an inlay defect. It
   may well be benign; it cannot be judged until there is an inlay to see.
3. Pocket−rail separation is weak at the top tiers (+3.58 vs +16.57).
   Unassessed by CP323.
4. `pocket.rim` remains dead config in all five venues.
5. The venue decoration system has 86 green assertions that test
   configuration and material assignment, and none that test visibility
   from the camera. That gap is why this survived CP270 through CP322.

## 18. Final classification

**TARGET IS OCCLUDED-OVERLAPPED.**

The CP320 target pixels are `Rail`/`railWood`. `RailAccent`/`silverDark`,
`Diamond`/`sight` and `CornerOrnament`/`silver` each contribute zero
front-most pixels to those regions and to the entire frame, because the
`Rail` mesh's top face sits 4–20 mm above every one of them.

No production value was selected or changed. No visual fix was attempted.

## 19. Recommended CP324

**Do not touch any material parameter.** Three checkpoints have now
adjusted albedo, fill and (nearly) metalness on surfaces that do not
render. The defect is geometric.

The smallest candidate change is to the `Rail` mesh's top surface or to
the decoration heights, so that the enabled decorations clear it — the
same relationship `Stud` already has at +0.0060. `_buildRailInlay` places
its ring at `TABLE.RAIL_HEIGHT + 0.002` and `_buildRailAccent` at
`+ 0.004`, both against a rail whose mesh reaches `RAIL_HEIGHT + 0.018`.
Either the rail's visual top or those offsets is wrong; source inspection
alone does not say which is intended, and that is a design question worth
deciding deliberately rather than by whichever number is easier to move.

Constraints CP324 must respect: `TABLE.RAIL_HEIGHT` is read by the cushion
and rail colliders, so it must not move — only the *visual* rail top or
the decoration offsets are in scope, and the COLLIDER digest must be
asserted unchanged before and after.

Before the change, add the contract that was missing: a headless assertion
that for each venue, every mesh `applyDecor` makes visible has at least one
front-most pixel from the real `GameplayCamera` at 390×844. That test needs
no browser — the raycast method used in §8 runs in the existing suite — and
it fails today, which is what makes it a real contract rather than an
accommodation.

Then verify with a browser run on the D3D11 machine, sampling the rail from
located features rather than the fixed CP320 coordinates (§8 caveat).
