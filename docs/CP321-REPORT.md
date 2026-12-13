# CP321 — High-Roller Inlay Material A/B Isolation

**Status: BLOCKED — experiment not executed.** The four A/B renders require a
browser; this environment has neither Chromium nor PostgreSQL. The seam is
built and proven; the measurements do not exist.

One source-level finding materially changes the experiment's design and is
reported below, because running the A/B as originally specified would have
produced a misleading null result.

---

## 1. Objective

Determine by causal isolation whether lowering high-roller trim metalness
alone moves the rendered inlay response, as CP320 predicted.

## 2. Pre-test source state

All values read from source, not assumed.

| venue | trim.metalness | trim.roughness | wood.metalness |
|---|---|---|---|
| pool-hall | 0.72 | 0.38 | 0.04 |
| club | 0.78 | 0.32 | 0.06 |
| pro | 0.86 | 0.24 | 0.10 |
| elite | 0.90 | 0.18 | 0.14 |
| high-roller | **0.96** | **0.12** | **0.22** |

## 3. Current high-roller metalness

`trim.metalness = 0.96` — confirmed by reading
`TableEnvironmentConfig.js`, matching the CP320 assumption.

## 4. Environment intensity

`scene.environmentIntensity = 0.35` — **Pool3D.js:236**. Confirmed
unchanged, and confirmed to appear **zero times** in
`TableEnvironmentConfig.js`, i.e. it is a global constant with no per-venue
variation.

## 5. Finding that changes the experiment design

Before building the seam I audited which mesh actually occupies the measured
band. CP320 measured `y 135–137` and labelled it "inlay". There are **two
candidate meshes there, on two separate metalness ladders**:

```
_buildRailInlay()   PoolTable.js:1111  -> this.materials.insertWood
_buildRailAccent()  PoolTable.js:1185  -> this.materials.silverDark
```

And `Pool3D.js` drives them from different config fields:

```
Pool3D.js:589-594   railWood, cabinetWood, frameWood, insertWood  <- env.wood.metalness  (0.04 -> 0.22)
Pool3D.js:603-606   silver, silverDark, brass                     <- env.trim.metalness  (0.72 -> 0.96)
```

**Consequence:** if the measured band is the *rail inlay* (`insertWood`,
metalness 0.04–0.22), then varying `trim.metalness` cannot move it at all.
The A/B would return a flat line, and that null would look exactly like
"material hypothesis disproven" while actually proving only that the
experiment was pointed at the wrong material.

Colour evidence favours — but does not establish — the metal accent. At
pool-hall the band renders `rgb(171,158,136)`, lum 151.6. That is *brighter
and less saturated* than the `insertWood` albedo `#7a5636 = (122,86,54)`,
which a 0.05-metalness diffuse surface at the measured 0.318 illumination
ratio could not produce (it would give roughly `(39,27,17)`). A broad
specular lobe of the warm lamp on `silverDark` at metalness 0.88 /
roughness 0.38 fits the observation. This is inference from one pixel band,
not proof.

**The seam was therefore built to drive either ladder**, so the A/B can
disambiguate rather than assume.

## 6. Experimental controls

Unchanged and untouched: lighting (hemisphere, lamp, aux, rim, graze),
`environmentIntensity`, exposure, tone mapping, renderer config, camera,
geometry, pocket materials, cushion, cloth, physics.

Single experimental variable: high-roller metalness, on one selectable
ladder.

## 7. Candidate values

`0.96` (current) · `0.92` · `0.88` · `0.84`

## 8. The seam

`src/game3d/table/TableEnvironmentConfig.js` — additive only, wrapping
`findEnvironment()` with `cp321Override()`.

Armed by `CP321_METALNESS`; ladder selected by `CP321_TARGET`
(`trim` default, or `wood`).

**Proven scoping, measured:**

| check | result |
|---|---|
| A. disarmed (default) | all five venues at production values |
| B. armed `trim=0.88` | only high-roller.trim moves 0.96 → 0.88; all other venues and both wood ladders untouched |
| C. armed + `NODE_ENV=production` | inert — returns 0.96 |
| D. frozen source | `TABLE_ENVIRONMENTS['high-roller'].trim.metalness` still 0.96; lighting still 0.47 |

The override returns a frozen shallow clone, so the module-level frozen
entry is never mutated and a disarmed call returns production values.

## 9. Screenshot paths

**None produced.** `docs/cp321-after/cp321-material/` was not created.

The four intended filenames remain unclaimed:
`high-roller-m096.png`, `-m092.png`, `-m088.png`, `-m084.png`.

CP318 and CP319 evidence is untouched (11 PNGs each).

## 10. CP320 baseline (carried forward, unverified against new renders)

| | rail | inlay | inlay−rail | inlay ratio | rail ratio |
|---|---|---|---|---|---|
| CP318 | 8.60 | 6.77 | −1.84 | — | — |
| CP319 | 8.59 | 6.99 | −1.60 | 0.093 | 0.180 |

## 11. CP321 measurement table

**Not produced.** No render was executed, so there are no rail, inlay,
inlay−rail, or illumination-ratio figures for any of the four candidates.

## 12. Causality interpretation

**Not possible.** Steps 6 and 7 require the four measurements. Selecting any
of the four Step 7 outcomes (A material-response / B lighting-coupled /
C no response / D non-monotonic) without renders would be fabrication.

## 13. Material-source findings

| material | type | metalness | roughness | envMap | driven by |
|---|---|---|---|---|---|
| `insertWood` | MeshStandardMaterial | 0.05 base | 0.26 | null | `env.wood.metalness` |
| `silverDark` | MeshStandardMaterial | 0.88 base | 0.34 | null | `env.trim.metalness` |
| `silver` | MeshStandardMaterial | 0.92 base | 0.28 | null | `env.trim.metalness` |
| `brass` | MeshStandardMaterial | 0.90 base | 0.25 | null | `env.trim.metalness` |
| `railWood` | MeshStandardMaterial | 0.05 base | 0.28 | null | `env.wood.metalness` |

No material carries an `envMap`; all metals sample `scene.environment`
(RoomEnvironment via PMREM, `Pool3D.js:228`) at the global
`environmentIntensity = 0.35`.

## 14. Test results

| suite | result |
|---|---|
| TableEnvironment | 151 passed, 0 failed |
| VenueDecor | 86 passed, 0 failed |
| Pocket | 276 passed, 0 failed |
| Cushion | 68 passed, 0 failed |
| Mobile | 195 passed, 0 failed |

Run with the seam disarmed, i.e. in its production configuration.

## 15. PostgreSQL status

**BLOCKED — PostgreSQL ECONNREFUSED 5432.** Full `npm test` not run. This is
an infrastructure limitation, not a test failure.

## 16. npm audit

`npm audit --audit-level=high` → **found 0 vulnerabilities**

## 17. Physics digest verification

Measured before any edit and again after:

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All four byte-identical, before and after.

## 18. Production-source restoration proof

```
high-roller trim.metalness = 0.96   (pre-CP321: 0.96)
high-roller wood.metalness = 0.22   (pre-CP321: 0.22)
high-roller hemisphere     = 0.47   (pre-CP321: 0.47)
  -> PRODUCTION VALUES UNCHANGED
```

Diff against a pristine pre-CP321 copy is purely additive: the only removed
lines are the two `return TABLE_ENVIRONMENTS[...]` statements, now wrapped in
`cp321Override(...)`. No venue numeric value was altered. **No 0.92, 0.88 or
0.84 is retained anywhere in production config.**

The seam is retained deliberately, under the Step 10 allowance for a
documented test-only helper, because it is what lets the experiment be run
on a machine with a browser. It must be removed once CP322 concludes.

## 19. Final classification

**EXPERIMENT NOT EXECUTED — hypothesis remains untested.**

None of the three required labels (SUPPORTED / NOT SUPPORTED / AMBIGUOUS)
can be applied: each asserts a property of measurements that do not exist.
No candidate value is proposed, and none is endorsed.

## 20. Recommended next checkpoint

Run the A/B on a machine with the D3D11 path available. Eight renders, not
four — both ladders, so the mesh-identity ambiguity in §5 is resolved by the
same experiment:

```
$env:CP321_TARGET="trim"
foreach ($m in 0.96,0.92,0.88,0.84) {
  $env:CP321_METALNESS=$m
  npx playwright test e2e/cp309-mobile-visual.spec.js `
    --config=cp309c-d3d11-playwright.config.js --workers=1
  New-Item -ItemType Directory -Force docs\cp321-after\cp321-material | Out-Null
  Copy-Item test-results\cp309-c\venue-high-roller.png `
    docs\cp321-after\cp321-material\high-roller-trim-m$($m -replace '\.','').png
}
$env:CP321_TARGET="wood"   # repeat, writing high-roller-wood-m*.png
Remove-Item Env:CP321_METALNESS, Env:CP321_TARGET
```

Copy immediately after each run — Playwright clears `test-results/` on
start.

Expected discrimination:

- **trim ladder moves the band, wood does not** → the band is the metal
  accent; CP320's hypothesis is supported and `environmentIntensity` is the
  likely lever.
- **wood ladder moves it, trim does not** → the band is the wood inlay;
  CP320's root-cause analysis is wrong and must be retracted.
- **neither moves it** → the band is a third mesh; re-identify before any
  further material work.

Two changes (CP317 albedo, CP319 fill) have already been made on plausible
reasoning and both failed to move the measured target. No third change
should be made until this experiment says which material is actually being
looked at.
