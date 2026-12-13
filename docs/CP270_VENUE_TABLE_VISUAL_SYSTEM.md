# CP270 — Venue table visual system

**Status: implemented, tested headlessly, physically inert.
Visual outcome NOT verified — no browser was available.**

## The architecture

One venue table, extended. No second venue system was created.

```
TABLE_ENVIRONMENTS[id].decor        (TableEnvironmentConfig.js)
            |
            v
Pool3D.applyEnvironment(id)         4th step, beside materials,
            |                       lighting and room
            v
PoolTable.applyDecor(decor)         visibility + material ref +
            |                       InstancedMesh.count
            v
geometry that already exists        built once, in the constructor
```

### The rule that shaped it

`applyEnvironment` runs at the start of a **paid** match, and its
existing contract is that it writes onto objects that already
exist — it builds nothing, loads nothing and disposes nothing,
because a geometry rebuild there is a frame hitch on a table
somebody has money on.

A venue decoration system is the obvious way to break that
("venue 5 has more ornament" sounds like more geometry). It is not
built that way. Every decorative element exists on every table,
once, and a venue chooses only:

* whether it is **visible**
* which **shared material** it uses
* for instanced details, **how many instances draw**

So the draw-call ceiling is fixed by construction. The premium
table is not heavier than the plain one, and the plain one is
*lighter*, because hidden meshes are skipped.

`VenueDecorTest` F1/F2 assert it: cycling all five venues changes
neither the mesh count nor the geometry count.

## The `decor` contract

```js
decor: {
    style,                                   // classic..elite
    inlay:      { visible, material, sockets, density },
    studs:      { visible, material },
    ornaments:  { corners, sidePockets, material },
    railAccent: { visible, material },
    pocket:     { interiorLevel, rim }
}
```

Bounded by `DECOR_LIMITS`, exported beside `LEGIBILITY` and
asserted per venue. `material` values are **names** checked against
both the allowlist and the real `TableMaterials` object, because a
typo would otherwise fall back to a default metal in silence.

`PoolTable.applyDecor()` also clamps defensively and returns
`false` on a malformed config rather than throwing — a cosmetic
lookup must never be able to fail a paid match, the same rule
`findEnvironment()` already follows.

## The progression

| venue | style | sights | sockets | studs | corner flourishes | side-pocket ornament | rail accent | pocket interior |
|---|---|---|---|---|---|---|---|---|
| 1 pool-hall | classic | ✓ | — | — | 0 | — | — | 0.55 |
| 2 club | polished | ✓ | ✓ | — | 0 | — | dark | 0.70 |
| 3 pro | premium | ✓ | ✓ | ✓ | 4 | — | brass | 0.82 |
| 4 elite | luxury | ✓ | ✓ | ✓ | 4 | ✓ | brass | 0.90 |
| 5 high-roller | elite | brass | ✓ | ✓ | 4 | ✓ | brass | 1.00 |

Asserted monotonic, and asserted *strictly* increasing end to end,
so the top table cannot be confused with the bottom one.

## What is new geometry

**One mesh.** `_buildRailAccent()` — a thin ring inboard of the
existing inlay, so the rail reads as **layers** (timber, dark line,
metal, sights) rather than one band. Derived from the same
`_dims()` the inlay uses, sits at `RAIL_HEIGHT + 0.004` (clear of
the inlay's 0.002, so no z-fight), outboard of every pocket mouth
so it never crosses an opening. Hidden by default.

Everything else reuses what `_buildSights`, `_buildOrnaments` and
`_buildRailInlay` already built.

## Pocket interiors

The shaft used to share `pocketLeather` with the rim — one material
for both, so the inside of the pocket was exactly as bright as its
lip, and a hole whose wall matches its edge reads as a *ring
painted on the timber*.

Split: new `pocketShaft` material at `0x050403` against the rim's
`0x2a2a2a`, roughness 1.0, no environment contribution.
`applyDecor` scales it per venue down to 25% of that. Never to
zero — a pure black wall loses the silhouette of the ball dropping
past it, which is the one thing the throat is for.

No extra triangles. No change to pocket geometry, position, radius,
depth or detection.

## Lighting

Brighter cloth, driven by the venue, **without** touching exposure,
cloth colour or the renderer pipeline.

| venue | lamp (was → now) | aux (was → now) |
|---|---|---|
| pool-hall | 150 → **168** | 52 → **78** |
| club | 168 → **196** | 50 → **80** |
| pro | 196 → **220** | 46 → **82** |
| elite | 222 → **240** | 40 → **84** |
| high-roller | 248 → **256** | 34 → **88** |

The aux pair is the bigger change in proportional terms, and
deliberately: those two lamps sit over the table ends, so raising
them is what makes the cloth *evenly* brighter rather than
hot-spotted. Exposure, hemisphere, rim, graze and every cloth tint
are untouched.

### A pre-existing invariant caught the first attempt

The first pass set pool-hall to 186 and high-roller to 256.
`TableEnvironmentConfigTest` **D9** failed: it requires the top
venue's lamp to be at least **1.5×** the bottom venue's, which is
what stops "unmistakably the most premium" from being a comment.
With the top capped at 260 by `LEGIBILITY`, the bottom cannot
exceed 170.

The test was right and the values were wrong, so the values
changed. The ladder above satisfies 256 / 168 = **1.524**.

## Verification

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6  IDENTICAL
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591  IDENTICAL
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194  IDENTICAL
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb  IDENTICAL
scope self-check      clean
```

```
Full regression   220 / 220 suites, 23,660 assertions, 0 failed, 52 skipped
                  (CP268's 23,543 + this checkpoint's 117 new — reconciles exactly)
npm audit         0 vulnerabilities
npm run build     FAILED, environmental (lightningcss.linux-x64-gnu.node)
Playwright        NOT RUN
```

Two accounting faults in the regression run, both found and fixed
rather than absorbed:

1. The chunked driver was invoked with `to = 217` after the suite
   count had grown to 220, silently truncating three tournament
   suites. Re-run at 220.
2. `WithdrawalServiceTest` recorded `0 passed` in one batch and
   **231 passed, 0 failed** when re-run alone — a batch-contention
   artefact, not a regression. Same for `PlayingRehydrationTest`
   (63 passed alone). Both re-measured.

## What is NOT verified

Whether the table **looks** premium. Nothing headless can answer
that, and this checkpoint does not claim it. Playwright's Chromium
download is blocked by the sandbox allowlist, there is no system
Chrome, and the browser pane cannot reach a dev server.

The specific things that need eyes:

* whether the accent ring reads as a layer or as clutter at
  gameplay camera distance
* whether the brass-on-brass of venues 4–5 separates, or merges
  into one gold mass
* whether the darker throat now reads as depth, or as a black disc
  (the failure mode it was meant to fix)
* whether 168 is bright enough at venue 1, and 256 not blown at
  venue 5
* pocket-by-pocket symmetry at all six mouths
