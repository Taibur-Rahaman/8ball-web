# CP327 Screenshot Material / Pocket Contrast Analysis

**Classification: PARTIALLY FIXED.**

The decoration ladder is now genuinely on screen and measurable — the
side-pocket brass flourish that was invisible through CP324 measures up to
**+116.65 luminance above the adjacent rail**, which is the first large
visible win in this whole sequence. Venue differentiation is monotonic and
clear.

But the rail inlay is **not** brighter than the rail. At 390×844 it is
−0.43 darker at high-roller, and it is darker at *every* venue by 0.43 to
3.83. And pocket interior separation against immediately adjacent rail is
**effectively zero** at all five venues.

Two narratives from earlier checkpoints are corrected by this data. Details
in "High-roller diagnosis" and "Corrections".

---

## Input

```
D:\Projects\8ball-web\docs\cp326-after\
```

All 11 expected files present, all valid PNG, all written 2026-09-29
19:57:38–19:57:54.

| file | dims | bytes | md5 (12) |
|---|---|---|---|
| 375x667-pageA-A-active.png | 375×667 | 176 031 | 17697ae5e719 |
| 375x667-pageB-A-active.png | 375×667 | 171 175 | 76b0f0cbea52 |
| 390x844-pageA-A-active.png | 390×844 | 140 279 | 680f9b948d4f |
| 390x844-pageB-A-active.png | 390×844 | 136 783 | b48d5f57e7af |
| 430x932-pageA-A-active.png | 430×932 | 165 975 | 2aae7cfd380c |
| 430x932-pageB-A-active.png | 430×932 | 164 872 | 5467aa1b824c |
| venue-pool-hall.png | 390×844 | 239 047 | 3222869c7a38 |
| venue-club.png | 390×844 | 224 904 | 7daf129e0547 |
| venue-pro.png | 390×844 | 207 111 | f5047ad3fceb |
| venue-elite.png | 390×844 | 181 957 | d30865f91394 |
| venue-high-roller.png | 390×844 | 143 788 | 0bdff0912b1a |

Every venue PNG is **distinct from both CP318 and CP319** by md5, so these
are genuinely new renders and not copies:

```
venue-high-roller.png   cp318 18b5f3302f   cp319 9f9e8e8a06   cp326 0bdff0912b
```

Nothing was overwritten. `docs/cp318-after/` and `docs/cp319-after/` remain
at 11 PNGs each.

## Renderer evidence

**The D3D11 path is confirmed, by a passing in-test assertion rather than
by a log I was handed.** No `cp326-run.log` exists in the tree, and the
trace archives contain the spec's own source text (which mentions
"SwiftShader" in its comments) but no captured console output — so I cannot
quote the literal renderer string.

What *is* admissible: the CP309-C spec reads the live WebGL context and
asserts against it directly, at `e2e/cp309-mobile-visual.spec.js:993-1006`:

```js
expect(String(env.webgl.unmaskedRenderer || ""),
    "CP309-C DID NOT RUN ON D3D11 - the live renderer is: …"
).toContain("D3D11");

expect(String(env.webgl.unmaskedRenderer || ""),
    "the live renderer is SwiftShader"
).not.toContain("SwiftShader");
```

and `test-results/.last-run.json` reports:

```json
{ "status": "passed", "failedTests": [] }
```

A run that reached the screenshots with those two assertions passing had a
live renderer containing `D3D11` and not containing `SwiftShader`. That is
the evidence. The exact Arc A380 device string is not in the repo; if you
still have the console output, pasting the `LIVE WEBGL` line would complete
the record.

## Method — and why it does not use CP320's pixels

`scripts/cp327-screenshot-analysis.mjs` (new, analysis-only, opens no file
for writing).

For every mesh it measures, the script projects that mesh's own geometry
through a reconstruction of the real `GameplayCamera`, raycasts the frame,
keeps the pixels where that mesh is **front-most**, and samples the
screenshot at exactly those pixels. "Adjacent rail" is derived the same way
— rail pixels within 12 px of a pixel the feature actually occupies, with
`Rail/railWood` confirmed as the front-most mesh there. No pixel coordinate
is named anywhere in the script.

Luminance is the unchanged CP320 formula, `0.2126R + 0.7152G + 0.0722B`,
0–255, so every number here is directly comparable with CP318/CP319/CP320.

PNG decoding uses Node's built-in `zlib`. No dependency was added.

**Camera validated against the images being measured.** On `venue-pool-hall.png`:

```
cloth top    measured 168  vs predicted 163   delta 5
cloth bottom measured 675  vs predicted 681   delta 6
```

Same ±6 px as CP323 achieved against the CP319 render, so the CP326 run used
essentially the same camera. At the darker venues the cloth cannot be
separated by colour, and the script says so rather than inventing a delta —
it does not need to, because the five venue PNGs come from **one page in one
loop**: the sweep calls only `applyEnvironment(id)` then `screenshot()`
between them (`cp309-mobile-visual.spec.js:1116-1160`), with no navigation,
no resize and no shot. The camera is identical across all five by
construction.

**Stated limitation.** The projection models the *table only*. The
screenshots are live gameplay, so balls, the cue and HUD overlays can cover
a table mesh at pixels the raycast believes that mesh owns. Contamination
shows up as a wide interquartile range, so each row carries its IQR and a
confidence label, and only `MEASURABLE` rows should be quoted as numbers.

## Venue measurements

390×844 venue sweep. `delta` and `ratio` are against each feature's own
*adjacent* rail; the `rail Y` column is the global `Rail/railWood` median.

| venue | rail Y | inlay Y | inlay − rail | ratio | pocket Y | rail − pocket | confidence |
|---|---|---|---|---|---|---|---|
| pool-hall | 31.94 | 27.03 | **−2.51** | 0.915 | 23.69 | +8.25 | inlay MEASURABLE, pocket unreliable |
| club | 29.22 | 24.98 | **−3.83** | 0.867 | 21.98 | +7.24 | inlay MEASURABLE, pocket unreliable |
| pro | 24.13 | 22.89 | **−0.93** | 0.961 | 19.91 | +4.22 | inlay MEASURABLE, pocket unreliable |
| elite | 18.28 | 17.35 | **−0.72** | 0.960 | 15.14 | +3.14 | inlay MEASURABLE, pocket unreliable |
| high-roller | 10.50 | 9.77 | **−0.43** | 0.958 | 10.14 | +0.36 | inlay MEASURABLE, pocket MEASURABLE |

Full per-feature detail at high-roller (`px` = front-most samples at step 2,
`IQR` = p75 − p25):

| feature | px | RGB median | Y med | Y p25 | Y p75 | rail Y | delta | ratio | IQR | conf |
|---|---|---|---|---|---|---|---|---|---|---|
| RailInsert | 1046 | (12,9,9) | 9.77 | 7.92 | 11.99 | 10.20 | −0.43 | 0.958 | 4.1 | MEASURABLE |
| RailAccent | 811 | (14,11,11) | 11.50 | 8.92 | 34.98 | 10.14 | +1.36 | 1.134 | 26.1 | unreliable |
| Diamond | 92 | (18,13,11) | 13.21 | 9.50 | 62.61 | 10.50 | +2.71 | 1.258 | 53.1 | unreliable |
| DiamondSocket | 29 | (15,11,11) | 11.78 | 8.78 | 47.14 | 10.50 | +1.28 | 1.122 | 38.4 | unreliable |
| Stud | 27 | (15,10,10) | 10.71 | 9.71 | 13.50 | 10.99 | −0.28 | 0.975 | 3.8 | weak |
| CornerOrnament | 208 | (15,8,9) | 9.77 | 7.14 | 52.18 | 9.93 | −0.15 | 0.984 | 45.0 | unreliable |
| **PocketOrnament** | 97 | (80,74,48) | **73.40** | 21.49 | 73.54 | 16.13 | **+57.27** | **4.552** | 52.1 | MEASURABLE |
| Rail | 9793 | (13,10,10) | 10.50 | 8.50 | 15.50 | — | — | — | 7.0 | MEASURABLE |
| PocketShaft | 48 | (11,10,10) | 10.14 | 7.78 | 17.14 | 10.21 | −0.07 | 0.993 | 9.4 | MEASURABLE |
| PocketFloor | 0 | — | — | — | — | — | — | — | — | never front-most |
| PocketRim | 29 | (20,18,19) | 18.07 | 13.07 | 29.65 | 10.43 | +7.65 | 1.734 | 16.6 | weak |

At elite, `PocketOrnament` is the standout: **123.51** against adjacent rail
**31.18**, delta **+92.33**, ratio **3.961**.

### Other viewports

| viewport | file | rail Y | inlay Y | inlay − rail | PocketOrnament delta |
|---|---|---|---|---|---|
| 375×667 | 375x667-pageA-A-active.png | 17.49 | 18.46 | **+0.98** | +116.65 (ratio 6.635) |
| 390×844 | venue-high-roller.png | 10.50 | 9.77 | **−0.43** | +57.27 |
| 430×932 | 430x932-pageA-A-active.png | 10.14 | 10.14 | **0.00** | +54.97 |

The inlay-minus-rail sign is **not stable across viewports** and its
magnitude never exceeds 1/255. That is the single most important number in
this report: the inlay is not "inverted", it is *indistinguishable* from the
rail.

(The 375×667 capture reads brighter overall than the 390×844 venue sweep.
Those are different tests with different match state, and the sweep's
screenshot is taken after cycling all five environments, so the two are not
strictly comparable. Noted as an observation, not used as a conclusion.)

## High-roller diagnosis

```
rail            = 10.50
inlay           =  9.77
inlay - rail    = -0.43      (ratio 0.958)
pocket          = 10.14
rail - pocket   = +0.36      (against adjacent rail: -0.07)
```

`inlay_luminance > rail_luminance` is **FALSE** at 390×844. It is TRUE at
375×667 (+0.98) and exactly neutral at 430×932 (0.00).

The desired relationship `inlay > rail > pocket` **does not hold**. What the
pixels show at high-roller is `inlay ≈ rail ≈ pocket`, all three within
0.8/255 of each other.

No hard numeric threshold is asserted, because the data does not support
one: these differences are at the quantisation floor of an 8-bit image at
Y ≈ 10.

## CP318 comparison

CP318 and CP319 screenshots are both available, and were measured through
the identical pipeline — same projected pixel sets, same formula.

| measure | CP318 | CP319 | CP326 | CP318→CP326 |
|---|---|---|---|---|
| high-roller rail | 9.50 | 9.50 | 10.50 | **+1.00** |
| high-roller inlay-pixel set | 8.50 | 8.50 | 9.77 | **+1.27** |
| high-roller pocket (PocketShaft) | 8.50 | 8.50 | 10.14 | **+1.64** |
| inlay − rail | −0.28 | −0.43 | −0.43 | **−0.15** |

**Did CP319 produce a visible change? No.** CP318 → CP319 moved rail by
0.00, the inlay pixel set by 0.00, and the pocket by 0.00. The
`inlay − rail` figure went from −0.28 to −0.43, i.e. marginally worse. This
confirms CP320's "NOT FIXED" verdict independently, with a properly located
sample set rather than CP320's fixed box.

**Essential caveat on this comparison.** In CP318 and CP319 the inlay was
buried inside the timber (CP323), so the "inlay pixel set" measured
`railWood` in those images and measures `insertWood` now. The +1.27 is
therefore *not* the inlay getting brighter — it is one surface being
replaced by another that renders at almost the same luminance. That is
itself the finding: the newly visible inlay is no brighter than the rail it
replaced.

## Venue progression

Measured, described, not scored.

| feature | pool-hall | club | pro | elite | high-roller | direction |
|---|---|---|---|---|---|---|
| Rail | 31.94 | 29.22 | 24.13 | 18.28 | 10.50 | **monotonically darker** |
| RailInsert | 27.03 | 24.98 | 22.89 | 17.35 | 9.77 | **monotonically darker** |
| Diamond | 39.34 | 33.90 | 25.88 | 20.21 | 13.21 | **monotonically darker** |
| PocketShaft | 23.69 | 21.98 | 19.91 | 15.14 | 10.14 | **monotonically darker** |
| visible decorations | 2 | 4 | 6 | 7 | 7 | monotonically more |
| inlay − rail | −2.51 | −3.83 | −0.93 | −0.72 | −0.43 | **non-monotonic** |

Every absolute luminance falls monotonically across the ladder. Venue
differentiation is measurable and consistent: no two tiers are confusable on
rail luminance, and the decoration count rises.

The `inlay − rail` contrast is the one non-monotonic series (club is the
worst at −3.83, not high-roller), and it is negative at every tier.

## Pocket findings

Only what the pixels support.

- **Pocket interior is not distinguishable from immediately adjacent rail.**
  `PocketShaft` minus adjacent rail: +0.21 / 0.00 / 0.00 / −0.21 / −0.07
  across the five venues. Against the *global* rail median there is
  separation at the lower tiers (+8.25 down to +0.36), so the pocket is
  darker than the table's rail *on average* while being the same luminance
  as the rail right beside it.
- **Pocket separation at high-roller is effectively nil**: rail − pocket
  = +0.36 globally, −0.07 locally.
- **No evidence of a transparent floor showing through.** `PocketFloor`
  (material `pocketVoid`, pure black) is **never front-most** at any venue
  and any viewport — 0 pixels. Nothing in the pixels supports a
  see-through-floor artifact.
- **Pocket interior is not becoming grey.** RGB medians stay neutral-dark
  and track the venue ladder down to (11,10,10) at high-roller.
- **`PocketRim` reads brighter than adjacent rail at every venue** (+54.58
  pool-hall, +44.16 club, +33.80 pro, +20.94 elite, +7.65 high-roller), so
  the rim is doing visible work — though all five are `weak` confidence, and
  the leather rim sits where balls congregate.
- Pocket geometry, radius, depth, collider and material were **not touched**.
  `pocket.rim` remains dead config in all five venues; not implicated in
  any measurement here.

## Decoration visibility

| feature | verdict | basis |
|---|---|---|
| rail inlay (`RailInsert`) | **measurable** | 1046–1838 px, IQR 4.1–8.2 at three viewports |
| side-pocket ornament (`PocketOrnament`) | **measurable** | 96–117 px, delta +54.97 to +116.65, ratio 4.3–6.6 |
| rail accent (`RailAccent`) | **measurable at 375×667 and 430×932** (IQR 9.4/4.5), unreliable at 390×844 (IQR 26.1) | viewport-dependent contamination |
| pocket shaft | measurable at 390×844 / 430×932, unreliable at the lower tiers | 40–55 px |
| studs (`Stud`) | **weakly measurable** | 27 px, IQR 3.8, delta −0.28 |
| pocket rim | **weakly measurable** | 29 px, IQR 16.6–59.5 |
| sights (`Diamond`) | **not reliably measurable** | 92 px but IQR 53–133 — bimodal |
| sockets (`DiamondSocket`) | **not reliably measurable** | 29 px, IQR 38–124 |
| corner ornament (`CornerOrnament`) | **not reliably measurable** | 208 px, IQR 45 at 390×844; median swings 9.77 → 87.21 between viewports |

The unreliable rows are all small features sitting where balls, the cue and
AA edges land. No unseen geometry is inferred from any of them.

## Corrections to earlier checkpoints

1. **The "high-roller inlay inversion" is not high-roller-specific.** The
   inlay is darker than the adjacent rail at *all five* venues, and the
   worst tier is club (−3.83), not high-roller (−0.43). CP319's and CP320's
   framing of this as a premium-tier collapse does not survive a properly
   located measurement.
2. **The magnitude is far smaller than reported.** CP320 put
   `inlay − rail` at −1.60 at high-roller from its fixed box. Measured at
   the inlay's real pixels it is −0.43, and it changes sign between
   viewports. "Inverted" overstates it; "indistinguishable" is what the data
   says.
3. **CP319 changed nothing measurable**, confirmed a second way (CP318 →
   CP319 deltas of 0.00 on rail, inlay and pocket).

## Classification

**PARTIALLY FIXED**

Against the Step 9 criteria: rail readability improved and the decoration
ladder became genuinely visible (`PocketOrnament` +57 to +117; the geometric
work of CP324/CP325 is confirmed in pixels). But the inlay remains
equal-or-darker than the rail at every venue, **and** pocket separation
against adjacent rail is weak — either one alone would force PARTIALLY
FIXED.

Not FIXED: `inlay > rail` is false at the primary viewport and the
`inlay > rail > pocket` relationship does not hold.

Not NOT FIXED: the rail/inlay relationship is no longer "effectively
unchanged" in a meaningful sense — the surface being measured is a different
mesh now, the side-pocket ornament went from invisible to a 4–6× contrast
feature, and no pocket artifact is supported by the pixels.

## Physics integrity

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6   PASS
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591   PASS
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194   PASS
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb   PASS
```

All four byte-identical to the expected baselines.

## Source integrity

**CP327 changed no source file.**

The audited diff over `src/game3d/physics`, `GameplayScene.js`,
`PoolTable.js`, `TableMaterials.js` and `TableEnvironmentConfig.js` is
entirely pre-existing CP324/CP325-and-earlier work; modification times
confirm none of them was touched during CP327 (latest 19:43, versus 20:16
for the new script). Nothing was reverted.

The only CP327 artifacts are:

```
scripts/cp327-screenshot-analysis.mjs   (new, analysis-only)
docs/CP327-REPORT.md                    (new)
```

## Test result

The brief's command uses Jest-style flags this project's custom runner does
not implement:

```
npm test -- --runInBand src/game3d/table/tests/TableEnvironmentConfigTest.js
  -> the path argument is ignored; the runner executes the whole suite set
```

No package configuration was altered. Using the runner's own documented
syntax (`scripts/run-tests.mjs:30`):

```
node scripts/run-tests.mjs --filter=TableEnvironment
  PASS  TableEnvironmentConfigTest.js   151 passed, 0 failed   0.1s
  suites  1 total  1 passed  0 failed  0 skipped
  asserts 151 passed  0 failed  0 skipped
```

## Final disposition

No production visual change made. Next checkpoint should isolate the
remaining material/normal/shadow/geometry cause before changing lighting
again.

Concretely, the question CP328 should answer is narrow and now well posed:
**why do `insertWood` and `railWood` render within 1/255 of each other when
their albedos differ by a factor of ~1.6?** `railWood` is `#5c2018`,
`insertWood` is `#7a3520` — the inlay's albedo is substantially lighter at
every venue, and the render shows no difference at all. That points at the
shared `wood.metalness` / `wood.roughness` treatment, the per-venue tint
being applied to both from the same ladder, or normals/shadow on a 12 mm
ring seen at 14° — not at global venue lighting, which CP319 already proved
inert.

Also worth noting for whoever runs CP328: `Diamond`, `DiamondSocket` and
`CornerOrnament` could not be measured reliably here because balls and the
cue overlap them. A capture taken from a table with no balls racked — or a
second screenshot after the balls are cleared — would make those four
features measurable without changing anything about the render.

```
CP327_STATUS=PASS
CP327_CLASSIFICATION=PARTIALLY_FIXED
CP327_SOURCE_CHANGES=0
CP327_PHYSICS_DIGESTS=UNCHANGED
```
