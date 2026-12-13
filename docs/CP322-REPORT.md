# CP322 — Mesh Identity + Dual Material Ladder Experiment

**Status: PARTIAL.** The four renders were not produced — the browser is
unavailable and Step 4 directs the rendering phase to stop rather than
substitute SwiftShader or fabricate measurements.

The mesh-identity question was nevertheless advanced substantially by
headless geometry inspection, and the result **invalidates the CP322
experiment design as briefed**. That is the main finding.

---

## 1. CP321 finding carried forward

CP321 reported a two-way ambiguity in the measured band: the wood rail
inlay (`insertWood`, `env.wood.metalness`) versus the metal rail accent
(`silverDark`, `env.trim.metalness`).

## 2. Source identity audit — the ambiguity is three-way, not two-way

`PoolTable` was instantiated headlessly and every mesh enumerated with its
real world-space bounding box and material. Seven meshes occupy the rail-top
band, spanning **three** venue tint groups:

| mesh | material | yMin | yMax | metalness | base colour | tint ladder |
|---|---|---|---|---|---|---|
| Rail | railWood | −0.018 | 0.338 | 0.05 | `#5c2018` | `env.wood.*` |
| RailInsert | insertWood | 0.322 | 0.334 | 0.05 | `#7a3520` | `env.wood.*` |
| RailAccent | silverDark | 0.324 | 0.332 | 0.88 | `#6e6b64` | `env.trim.*` |
| DiamondSocket | silverDark | 0.309 | 0.323 | 0.88 | `#6e6b64` | `env.trim.*` |
| Stud | brass | 0.316 | 0.344 | 0.90 | `#b08d46` | `env.trim.*` |
| CornerOrnament | silver | 0.304 | 0.325 | 0.92 | `#c9c6bd` | `env.trim.*` |
| **Diamond** | **sight** | 0.302 | 0.330 | **0.18** | `#f2ecdc` | **`env.accents.sight`** |

`Diamond` / `sight` is on a **third ladder** — `Pool3D.js:614`,
`tint(m.sight, env.accents.sight)` — which the briefed W/T experiment does
not vary at all.

**Consequence: the CP322 design as specified cannot be conclusive.** If the
measured pixels are the Diamond sights, both Experiment W and Experiment T
would return flat lines and the result would read as "neither ladder
controls the target" when in fact the controlling ladder was simply never
varied.

## 3. Exact mesh/material mapping

See table above. The meshes overlap in Y: `RailAccent` (0.324–0.332) lies
entirely inside `RailInsert`'s span (0.322–0.334), and `Stud` reaches
highest at 0.344. A 30 px × 3 px sample at the CP320 region will average
several of these depending on X.

## 4. Production values (unchanged)

| venue | wood.metalness | trim.metalness | accents.sight | trim.roughness |
|---|---|---|---|---|
| pool-hall | 0.04 | 0.72 | `#d8cdb4` (205.5) | 0.38 |
| club | 0.06 | 0.78 | `#e2d6ba` (214.5) | 0.32 |
| pro | 0.10 | 0.86 | `#f0e2bd` (226.3) | 0.24 |
| elite | 0.14 | 0.90 | `#f7ead0` (234.9) | 0.18 |
| high-roller | **0.22** | **0.96** | `#fff3d8` (243.6) | 0.12 |

## 5. Experimental values

W1 = 0.04 (wood), T1 = 0.88 (trim). **Never applied** — no render occurred.
The CP321 seam supports both, and a third (`sight`) would now be required.

## 6. Browser renderer

**UNAVAILABLE.**

```
chromium.launch() -> Executable doesn't exist at
  .../chromium_headless_shell-1234/chrome-headless-shell-linux64/...
PostgreSQL       -> ECONNREFUSED 5432 (globalSetup refuses before any browser)
```

Per Step 4 the rendering phase was stopped. No SwiftShader substitution, no
fabricated measurement. The Intel Arc A380 / Direct3D11 renderer string was
not obtained.

## 7. Screenshot paths

`docs/cp322-after/cp322-material/` — **not created.** `baseline.png`,
`wood-only.png`, `trim-only.png`, `both.png` do not exist.

CP318 and CP319 evidence untouched (11 PNGs each).

## 8–9. CP318 / CP319 baselines

| | rail | inlay | inlay−rail |
|---|---|---|---|
| CP318 | 8.60 | 6.77 | −1.84 |
| CP319 | 8.59 | 6.99 | −1.60 |

## 10. CP322 four-condition table

**Not produced.** No A/B/C/D measurements exist.

## 11–13. Wood / trim / combined effect

**Not measurable.** All three require the renders.

## 14. Mesh identity conclusion — partially resolved

Colour analysis of the CP320 band against each candidate's albedo,
normalised to remove intensity so only hue is compared. Measured band at
pool-hall: `rgb(171,158,136)`.

| candidate | normalised | hue distance |
|---|---|---|
| silverDark `#6e6b64` | (0.347, 0.338, 0.315) | **0.046** |
| sight `#f2ecdc` | (0.347, 0.338, 0.315) | **0.046** |
| silver `#c9c6bd` | (0.342, 0.337, 0.321) | 0.058 |
| brass `#b08d46` | (0.455, 0.364, 0.181) | 0.222 |
| insertWood `#7a3520` | (0.589, 0.256, 0.155) | **0.442** |
| railWood `#5c2018` | (0.622, 0.216, 0.162) | **0.508** |

**The band is not wood.** Both wood candidates are an order of magnitude
further from the measured hue than the three neutral candidates. CP321's
central worry — that a trim-only experiment might be aimed at the wood
inlay — is largely retired.

It remains **undetermined** whether the band is `silverDark` (trim ladder),
`sight` (accents ladder) or `silver`; all three normalise identically and
cannot be separated by hue.

One further measured fact constrains the answer. Both remaining candidates'
albedos **rise** across the ladder while the rendered band **falls**:

| venue | measured | sight albedo | ratio | silverDark albedo | ratio |
|---|---|---|---|---|---|
| pool-hall | 73.24 | 205.5 | 0.356 | 94.9 | 0.772 |
| club | 60.14 | 214.5 | 0.280 | 96.3 | 0.625 |
| pro | 39.56 | 226.3 | 0.175 | 110.3 | 0.359 |
| elite | 20.19 | 234.9 | 0.086 | 114.1 | 0.177 |
| high-roller | 6.99 | 243.6 | **0.029** | 133.8 | **0.052** |

Whichever mesh it is, its albedo is getting *brighter* while its render gets
~10× *darker*. This is a material-response or illumination collapse, not an
albedo problem — consistent with CP320's reasoning, and independent of which
of the two neutral candidates is responsible.

## 15. Pocket measurement

Unchanged from CP319: pocket−rail +3.58 at high-roller versus +16.57 at
pool-hall. No pocket geometry or material was touched. CP319's pocket
contracts (opacity, darkness ≤ 0.10, floor ≤ shaft ≤ lip) remain intact and
green within the VenueDecor suite.

## 16. Tests

| suite | result |
|---|---|
| TableEnvironment | 151 passed, 0 failed |
| VenueDecor | 86 passed, 0 failed |
| Pocket | 276 passed, 0 failed |
| Cushion | 68 passed, 0 failed |
| Mobile | 195 passed, 0 failed |

## 17. npm audit

`npm audit --audit-level=high` → **found 0 vulnerabilities**

## 18. PostgreSQL status

**BLOCKED — PostgreSQL ECONNREFUSED 5432.** Full `npm test` not run.
Infrastructure limitation, not a test failure.

## 19. Physics digest verification

Before and after:

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All four byte-identical.

## 20. Production restoration proof

**CP322 made no source change at all** — the audit was entirely read-only
(headless `new PoolTable()` instantiation plus config reads).

```
high-roller trim.metalness = 0.96   (expect 0.96)
high-roller wood.metalness = 0.22   (expect 0.22)
high-roller hemisphere     = 0.47   (expect 0.47)
```

No `0.04` or `0.88` exists anywhere in the production venue ladder. The
CP321 seam remains present and disarmed, as documented in CP321 §18.

## 21. Final classification

**RESULT AMBIGUOUS** — with one sub-question resolved.

Resolved: the target is **not** on the wood ladder (hue distance 0.442 /
0.508 versus 0.046 for the neutrals).

Unresolved: whether it is `silverDark` (trim), `sight` (accents) or
`silver`. No render was produced, so no ladder's effect was measured.

No production value was selected. `environmentIntensity` untouched. No
regression assertion added for any candidate.

## 22. Recommended CP323

The briefed W/T design must be extended to **three** ladders before it can
be conclusive. Add a `sight` arm to the CP321 seam
(`CP321_TARGET=accents`), then render five conditions:

```
A  baseline
B  wood 0.04      (control - expected null, confirms the hue finding)
C  trim 0.88
D  sight albedo forced dark (e.g. #303030)
E  both C and D
```

Condition D is the decisive one: `sight` is metalness 0.18 and therefore
mostly diffuse, while `silverDark` is 0.88 and mostly specular. Forcing the
sight albedo dark will collapse the band if and only if the Diamonds are
what is being measured.

A cheaper alternative that may settle it in one render: a **material
isolation** diagnostic — render with `Diamond` meshes hidden
(`visible = false`, no geometry change) and see whether the band
disappears. Store under `docs/cp322-after/cp322-material/diagnostic/` per
Step 8.

Three attempts (CP317 albedo, CP319 fill, CP321/322 material A/B) have now
failed to move or identify the target. The next checkpoint should not change
any production value until the controlling mesh is named by measurement.
