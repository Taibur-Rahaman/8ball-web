# CP320 — Quantitative Pocket/Rail Validation

**Classification: NOT FIXED.** CP319's lighting change did not move the
high-roller rail, and the inlay remains inverted. No production change was
made in CP320; the render path was traced instead, and the root cause is
now identified with evidence.

---

## 1. CP319 quantitative comparison

Methodology identical to CP319, so the numbers are directly comparable:

- luminance = `0.2126R + 0.7152G + 0.0722B`, 0–255
- rail top band: `x 180–210, y 140–160`
- inlay line: `x 180–210, y 135–137`
- pocket: mean of six 9×9 patches at the six pocket centres

Both screenshot sets were confirmed to be genuinely different renders
(differing MD5), not copies.

## 2. CP318 vs CP319

### CP318

| venue | rail | inlay | inlay−rail | pocket | pocket−rail |
|---|---|---|---|---|---|
| pool-hall | 24.95 | 71.59 | +46.65 | 41.13 | +16.18 |
| club | 23.33 | 57.71 | +34.38 | 35.65 | +12.32 |
| pro | 20.34 | 37.16 | +16.82 | 29.38 | +9.04 |
| elite | 15.94 | 18.98 | +3.04 | 22.16 | +6.22 |
| high-roller | 8.60 | 6.77 | **−1.84** | 12.18 | +3.57 |

### CP319

| venue | rail | inlay | inlay−rail | pocket | pocket−rail |
|---|---|---|---|---|---|
| pool-hall | 25.12 | 73.24 | +48.12 | 41.69 | +16.57 |
| club | 23.31 | 60.14 | +36.83 | 36.09 | +12.78 |
| pro | 20.31 | 39.56 | +19.25 | 29.51 | +9.20 |
| elite | 15.92 | 20.19 | +4.27 | 22.20 | +6.28 |
| high-roller | 8.59 | 6.99 | **−1.60** | 12.17 | +3.58 |

### Delta

| venue | rail | inlay | inlay−rail |
|---|---|---|---|
| pool-hall | 24.95 → 25.12 | 71.59 → 73.24 | +46.65 → +48.12 |
| club | 23.33 → 23.31 | 57.71 → 60.14 | +34.38 → +36.83 |
| pro | 20.34 → 20.31 | 37.16 → 39.56 | +16.82 → +19.25 |
| elite | 15.94 → 15.92 | 18.98 → 20.19 | +3.04 → +4.27 |
| high-roller | **8.60 → 8.59** | 6.77 → 6.99 | **−1.84 → −1.60** |

Raising `hemisphereIntensity` 0.34 → 0.47 (+38%) moved the high-roller rail
by **−0.01**. The inlay gained +0.22 and is still **1.60 darker than the
rail it decorates**.

## 3. Classification

**C — NOT FIXED.** Per the Step 3 criteria: the measured values barely
changed, and the high-roller rail/inlay relationship remains inverted.

Pocket separation is likewise unchanged (+3.57 → +3.58).

CP319 did produce a real, if small, improvement at the four lower tiers
(inlay +1.2 to +2.4). It is not harmful and has not been reverted.

## 4. Root cause — traced, not guessed

Two hypotheses have now been disproven by measurement:

| checkpoint | hypothesis | change | result |
|---|---|---|---|
| CP317 | rail albedo too dark | +33/255 albedo | rail +0.53 |
| CP319 | hemisphere fill too low | +38% fill | rail −0.01 |

The diagnostic that identifies the real cause is the **illumination ratio**
(rendered ÷ post-tint albedo) measured on CP319:

| venue | inlay ratio | rail ratio |
|---|---|---|
| pool-hall | 0.802 | 0.318 |
| club | 0.577 | 0.309 |
| pro | 0.427 | 0.316 |
| elite | 0.245 | 0.285 |
| high-roller | **0.093** | 0.180 |

The inlay loses light **8.6×** across the ladder; the rail only **1.8×**, and
is essentially flat for the first three tiers. Same geometry, same region,
same hemisphere fill — so this cannot be a fill problem. A fill change
affects both equally, which is exactly why CP319 failed.

What differs is **metalness**:

| venue | trim metalness | trim roughness |
|---|---|---|
| pool-hall | 0.72 | 0.38 |
| club | 0.78 | 0.32 |
| pro | 0.86 | 0.24 |
| elite | 0.90 | 0.18 |
| high-roller | **0.96** | **0.12** |

In `MeshStandardMaterial`, diffuse response scales with `(1 − metalness)`.
At 0.72 the trim keeps 28% diffuse and is still lit by the lamp and
hemisphere. At 0.96 only 4% remains, so the trim depends almost entirely on
specular reflection of the image-based environment.

That environment is a single global constant:

```
Pool3D.js:228  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
Pool3D.js:236  scene.environmentIntensity = 0.35
```

`environmentIntensity` appears **zero times** in `TableEnvironmentConfig.js`
— it does not vary per venue.

So the venue ladder increases the trim's reliance on IBL (metalness 0.72 →
0.96, roughness 0.38 → 0.12) while the IBL it relies on stays fixed at 0.35.
The more premium the venue, the darker its metal renders. The inlay
inversion at high-roller is the endpoint of that curve.

This also explains why the rail barely moved: `railWood` is metalness 0.05,
so it is almost pure diffuse and responds to fill — but its own ratio
(0.318 → 0.180) is dominated by the same ladder pulling light away.

## 5. Files changed

**None.** CP320 is measurement and tracing only. No production value,
material, geometry or test was modified.

CP319's lighting values are left in place — they are not the fix, but they
are a small improvement at the lower tiers and reverting them would lose
that for no benefit.

## 6. Tests

| suite | result |
|---|---|
| TableEnvironment | 151 passed, 0 failed |
| VenueDecor | 86 passed, 0 failed |
| Pocket | 276 passed, 0 failed |
| Cushion | 68 passed, 0 failed |
| Mobile | 195 passed, 0 failed |

`npm audit --audit-level=high` → **found 0 vulnerabilities**

Full `npm test` not completed: PostgreSQL is unreachable in this environment
(`ECONNREFUSED 5432`). That is an infrastructure limitation, not a test
failure — the client-side suites above all ran and passed.

## 7. Mutation results

None run. Step 10 gates new regression contracts on a FIXED classification;
the result is NOT FIXED, so no contract was added. Writing a test that
asserts `inlay > rail` would fail against the current build, and writing one
that accommodates the inversion would entrench the defect.

The pocket interior contracts added in CP319 (opacity, darkness ≤ 0.10,
floor ≤ shaft ≤ lip) remain in place and green.

## 8. Physics digests

Measured before any work and again after:

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All four byte-identical to baseline, before and after. Nothing in the
physics scope was touched.

## 9. Browser

Not run. The CP319 screenshots were present and valid, so per Step 8 no
duplicate run was performed. The renderer string and D3D11 flags were
therefore not re-verified in this checkpoint; the CP319 run is the authority
for those.

## 10. Screenshots

Inputs, both preserved and unmodified:

```
docs/cp318-after/cp309-c/   11 PNGs
docs/cp319-after/cp309-c/   11 PNGs
```

`docs/cp320-after/` was not created — no browser run occurred.

## 11. Remaining table visual issues

1. **High-roller inlay is still inverted** (−1.60): the decorative inlay
   renders darker than the rail it sits in.
2. **Root cause identified, not fixed**: metalness climbs 0.72 → 0.96 while
   `scene.environmentIntensity` stays fixed at 0.35, so the metal trim
   progressively loses its only light source.
3. **Pocket−rail separation is weak at the top tiers** (+3.58 at
   high-roller vs +16.57 at pool-hall). Likely to improve on its own once
   the rail/trim illumination is corrected, since the pocket interior is
   already near-black and correct.
4. `pocket.rim` remains dead config in all five venues — defined but never
   read (only `pocket.leather` is consumed, `Pool3D.js:612`).

## 12. Recommended next step (CP321)

Do not change `hemisphereIntensity` again. The candidate fix is to stop the
metal trim losing its light source as metalness rises. Two options, in
order of preference:

1. Make `environmentIntensity` a per-venue value that rises with metalness
   (roughly 0.35 → 0.9 across the ladder), so premium metal has more to
   reflect rather than less.
2. Cap `trim.metalness` around 0.88 so a meaningful diffuse component
   survives at the top tiers.

Either is a one-value visual change, but **neither should be made without a
browser to verify it.** Two changes have now been made on plausible
reasoning and both failed to move the measured target. The prediction to
test is specific: option 1 should raise the high-roller inlay ratio from
0.093 toward the 0.4–0.8 band the lower tiers occupy, flipping inlay−rail
positive.

The measurement script used here is reproducible against any new
`docs/cp32N-after/` directory, so the next run can be scored the same way.
