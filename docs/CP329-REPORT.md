# CP329 — Rail Insert Material / Geometry Audit

**Classification: MEASUREMENT_LIMITATION.**

The source path for `RailInsert` and `railWood` is effectively equivalent, and
the one substantive difference — albedo — predicts the insert should be
**brighter**, not darker. It cannot explain low contrast.

The explanation is quantitative and comes from a datum already recorded in
this project's own source: at these fill levels the measured albedo→render
transfer is **0.0161 render-units per albedo-unit**, so the insert's entire
albedo advantage is worth **0.17–0.23/255** — less than one 8-bit
quantisation step. On top of that the feature is **3 screen pixels wide**
(the accent, 2 px), so most of its columns are antialiased against the rail.

There is no rail-insert material defect visible in source. There is a
feature too small, and a difference too faint, to measure the way CP327/CP328
measured it.

Source audit only. Production changes: **0**. All four digests unchanged.

---

## RailInsert source chain

```
TableEnvironmentConfig.js  TABLE_ENVIRONMENTS[venue].wood.insert   (hex)
                           TABLE_ENVIRONMENTS[venue].wood.roughness
                           TABLE_ENVIRONMENTS[venue].wood.metalness
        |
Pool3D.js:587              tint(m.insertWood, env.wood.insert)     -> material.color.setHex
Pool3D.js:589-594          for ["railWood","cabinetWood","frameWood","insertWood"]:
                             material.roughness = env.wood.roughness
                             material.metalness = env.wood.metalness
        |
TableMaterials.js:480      insertMap = createWoodTexture("#7a3520","#3d160c","#a85a38", true)
TableMaterials.js:528      insertWood = new THREE.MeshStandardMaterial({
                             color: insertMap ? 0xffffff : 0x7a3520,
                             map: insertMap,
                             ...woodDefaults,        // roughnessMap woodRough,
                                                    // roughness 0.32, metalness 0.05
                             roughness: 0.26
                           })
        |
PoolTable.js:1165          _buildRailInlay()
PoolTable.js:1169          inset = TABLE_VISUAL.INSERT_WIDTH = 0.055
PoolTable.js:1173-1174     ox = railOuterX - 0.08 ; oz = railOuterZ - 0.08
PoolTable.js:1196          ExtrudeGeometry(ring, { depth: 0.012,
                                                   bevelEnabled: FALSE,
                                                   curveSegments: 1 })
PoolTable.js:1188          geometry.rotateX(-PI/2)
PoolTable.js:1193          geometry.translate(0, RAIL_SURFACE_Y + 0.002, 0)   // CP324
PoolTable.js:1207-1210     new THREE.Mesh(geometry, this.materials.insertWood)
PoolTable.js:1213          this._add(inlay, "RailInsert", false, true)
                             -> castShadow = FALSE, receiveShadow = true
                             -> parent: this.group (the PoolTable group)
        |
visibility                 built visible; applyDecor() never toggles RailInsert
                           (it is not in the show() list) -> visible at all five venues
lighting                   no per-mesh lighting. Shares scene.environment (RoomEnvironment
                           PMREM, Pool3D.js:228, environmentIntensity 0.35) and every light
                           with the rail.
```

`TableOrnaments.js` contains **zero** references to `RailInsert` or
`insertWood` — it is not in this chain.

## Rail material source chain

```
TableEnvironmentConfig.js  TABLE_ENVIRONMENTS[venue].wood.rail     (hex)
                           same wood.roughness / wood.metalness fields
        |
Pool3D.js:584              tint(m.railWood, env.wood.rail)
Pool3D.js:589-594          same loop -> same roughness, same metalness
        |
TableMaterials.js:465      railMap = createWoodTexture("#5c2018","#2b0d09","#8a3a26", true)
TableMaterials.js:507      railWood = new THREE.MeshStandardMaterial({
                             color: railMap ? 0xffffff : 0x5c2018,
                             map: railMap,
                             ...woodDefaults,
                             roughness: 0.28
                           })
        |
PoolTable.js:1106          _buildRails()
PoolTable.js:1098          height = TABLE.RAIL_HEIGHT = 0.32
PoolTable.js:1117-1128     ExtrudeGeometry(perimeter, { depth: height,
                                                        bevelEnabled: TRUE,
                                                        bevelThickness: RAIL_BEVEL 0.018,
                                                        bevelSize: RAIL_BEVEL,
                                                        bevelSegments: 2,
                                                        curveSegments: 14 })
PoolTable.js:1141          geometry.rotateX(-PI/2)   (no translate)
PoolTable.js:1150-1153     new THREE.Mesh(geometry, this.materials.railWood)
PoolTable.js:1155          this._add(rail, "Rail")   -> castShadow TRUE, receiveShadow true
```

## RailInsert vs rail comparison

| property | RailInsert (`insertWood`) | Rail (`railWood`) | differs? |
|---|---|---|---|
| material type | `MeshStandardMaterial` | `MeshStandardMaterial` | no |
| colour / albedo | `map` present → `color` = `0xffffff`, overwritten per venue by `env.wood.insert` | `map` present → `color` = `0xffffff`, overwritten by `env.wood.rail` | **yes — see arithmetic below** |
| `map` | `insertMap`, `createWoodTexture("#7a3520","#3d160c","#a85a38", figure)` | `railMap`, `createWoodTexture("#5c2018","#2b0d09","#8a3a26", figure)` | **yes, lighter base** |
| roughness | 0.26 base, **overwritten per venue** by `env.wood.roughness` | 0.28 base, **overwritten by the same field** | no (identical at runtime) |
| metalness | 0.05 base, **overwritten** by `env.wood.metalness` | 0.05 base, **overwritten by the same field** | no (identical at runtime) |
| `roughnessMap` | `woodRough` (shared) | `woodRough` (shared) | no |
| `normalMap` | none | none | no |
| emissive | not set (default black) | not set | no |
| opacity / transparent | not set (1 / false) | not set | no |
| `depthWrite` / `depthTest` | not set (defaults) | not set | no |
| `side` | not set (`FrontSide`) | not set | no |
| `envMap` / explicit env intensity | none; inherits `scene.environment` at the global `environmentIntensity` 0.35 | same | no |
| `castShadow` | **false** | **true** | **yes** |
| `receiveShadow` | true | true | no |
| scale | 1 (no scale applied) | 1 | no |
| geometry type | `ExtrudeGeometry`, rectangular ring, **`bevelEnabled: false`**, `curveSegments: 1` | `ExtrudeGeometry`, perimeter with six pocket cut-outs, **`bevelEnabled: true`**, `bevelSegments: 2`, `curveSegments: 14` | **yes** |
| dimensions | band width 0.055, depth 0.012, world y 0.3400–0.3520 | width `RAIL_WIDTH` 0.5, depth 0.32 + bevel, world y −0.018–0.338 | **yes** |
| parent group | `PoolTable.group` | `PoolTable.group` | no |

**Neither the `castShadow` difference nor the bevel difference can darken the
insert.** `castShadow: false` means it casts no shadow *onto* anything; it
still receives, and nothing sits above it to cast one. The bevel affects the
rail's *edges*, which is where the rail gains angled normals the insert does
not have.

### The albedo arithmetic — the insert should be brighter

With `map` present the material colour multiplies the texture, and the wood
texture's mean is its base colour (grain lines are drawn at 5–19 % alpha and
are balanced light/dark). So effective albedo ≈ `env.wood.*` × texture base:

| venue | rail albedo Y | insert albedo Y | insert − rail | ratio |
|---|---|---|---|---|
| pool-hall | 15.17 | 25.68 | **+10.51** | 1.69× |
| club | 14.82 | 29.27 | **+14.45** | 1.98× |
| pro | 12.74 | 26.29 | **+13.56** | 2.06× |
| elite | 11.14 | 23.61 | **+12.47** | 2.12× |
| high-roller | 9.63 | 21.72 | **+12.09** | 2.26× |

Source says the insert's albedo is 1.7–2.3× the rail's at every venue. The
render shows it slightly darker. So **no material or geometry difference in
source explains the low contrast** — the material path predicts the opposite
sign.

## Venue differences

| venue | `wood.insert` | `wood.rail` | `wood.roughness` | `wood.metalness` | RailInsert visible | geometry | ornament config |
|---|---|---|---|---|---|---|---|
| pool-hall | `0x7a5636` | `0x6b4a2f` | shared field | 0.04 | yes | identical | not applicable |
| club | `0x8a6339` | `0x6d4527` | shared field | 0.06 | yes | identical | — |
| pro | `0x805636` | `0x5f3a24` | shared field | 0.10 | yes | identical | — |
| elite | `0x754c2e` | `0x54321f` | shared field | 0.14 | yes | identical | — |
| high-roller | `0x6d4529` | `0x4a2a1b` | shared field | 0.22 | yes | identical | — |

RailInsert receives **only a per-venue colour**. Its roughness and metalness
come from the same two fields the rail uses, so they are never different from
the rail's. Its geometry is venue-invariant, it is never toggled by
`applyDecor` (it is absent from the `show()` list, so it is visible at every
venue including pool-hall), and no ornament configuration reaches it.

## CP317 / CP319 historical changes

Taken from source comments and prior reports, with no inference beyond their
own wording.

- **CP317** raised the high-roller rail **albedo** by +33/255. The config's own
  note records the outcome: *"CP317 raised the high-roller rail albedo by
  +33/255 and the rendered rail moved 8.07 -> 8.60. +0.5. The albedo is almost
  irrelevant at this fill level."* (`TableEnvironmentConfig.js:57-61`). The
  re-laddered wood values are still in place.
- **CP319** raised `LEGIBILITY.minHemisphereIntensity` **0.28 → 0.46**
  (`TableEnvironmentConfig.js:39`) and the per-venue hemisphere ladder to
  0.62 / 0.58 / 0.54 / 0.50 / 0.47. Its stated reasoning was that *"The rail
  and its inlay are lit almost entirely by this hemisphere fill — the lamp is
  aimed at the cloth"*. CP320 then measured the result at **−0.01** on the
  high-roller rail, and CP327 measured CP318→CP319 at **0.00** on rail, inlay
  and pocket.
- **`PocketOrnament`** was changed by neither. It was invisible until CP324
  corrected the decoration datum and CP325 fixed its scale-dependent seat;
  nothing about its material was touched.
- Both changes remain in production. Neither was reverted, and CP329 did not
  revert them.

## Can lighting explain the result?

Source-only findings, stated at the strength source supports:

- **Shared lighting path — yes.** No per-mesh light, no per-mesh env map, no
  per-mesh env intensity. Both meshes see the same hemisphere, lamp, aux, rim
  and graze lights and the same `scene.environment` at the global
  `environmentIntensity = 0.35`.
- **Material response — identical at runtime.** `roughness` and `metalness`
  are written for both from the same two config fields
  (`Pool3D.js:589-594`), so the 0.26/0.28 authored difference never survives
  `applyEnvironment`.
- **Normals — the insert is better oriented, not worse.** Measured by
  raycasting all 329,160 pixels at 390×844 and classifying the world-space
  face normal of every front-most hit:

  | mesh | front-most px | top (+Y) | side (vertical) | bevel / angled |
  |---|---|---|---|---|
  | RailInsert | 5 326 | **98.3 %** | 1.7 % | 0 % |
  | RailAccent | 3 244 | 98.1 % | 1.9 % | 0 % |
  | Rail | 38 060 | **86.0 %** | 13.2 % | 0.7 % |
  | CornerOrnament | 776 | 93.8 % | — | 6.2 % |
  | PocketOrnament | 394 | 92.9 % | — | 7.1 % |

  This **disproves** the obvious hypothesis that a raised ring is seen mostly
  on its dark vertical side walls. The insert is almost entirely its lit top
  face — *more* so than the rail, 13.2 % of which is vertical side wall. If
  normals favoured anyone it would be the insert.
- **Shadows — not a differentiator.** `castShadow` differs (false vs true) but
  that governs shadows the mesh *casts*. Both receive, and the insert's top
  face at y = 0.352 is the highest wood surface on the table with nothing
  above it.
- **Parent transforms — identical.** Both are direct children of
  `PoolTable.group`, both unscaled.

**What lighting does explain is the magnitude.** Using CP317's own measured
datum (albedo +33 → render +0.53) the transfer at this fill level is
0.53/33 = **0.0161 render-units per albedo-unit**. Applied to the albedo gaps
above:

| venue | albedo gap | predicted **render** gap |
|---|---|---|
| pool-hall | +10.51 | **+0.169 / 255** |
| club | +14.45 | **+0.232 / 255** |
| pro | +13.56 | **+0.218 / 255** |
| elite | +12.47 | **+0.200 / 255** |
| high-roller | +12.09 | **+0.194 / 255** |

Every one is **below a single 8-bit step**. The insert's 2× albedo advantage
is, at these light levels, invisible by construction — and that is the same
conclusion CP317 reached about the rail, now shown to apply to the rail/insert
*difference* as well.

## Mobile pixel scale

CP328 sample counts: RailInsert 1 046, Rail 9 793 (at census step 2).

Measured on-screen width, by raycasting each row across the table's long
sides at 390×844:

| mesh | runs sampled | median width | min | max |
|---|---|---|---|---|
| **RailInsert** | 220 | **3 px** | 3 | 3 |
| RailAccent | 220 | **2 px** | 2 | 2 |
| Rail | 659 | 4 px | 1 | 20 |

The inlay is a **3-pixel-wide** band and the accent a **2-pixel** band. With
antialiasing, the outer column on each side of a 3-px feature is a blend with
the rail, so roughly two of its three columns are partly rail — which pulls
any measured value toward the rail's and further compresses a signal already
below one quantisation step.

No threshold is invented. The evidence is that CP328's own IQRs behave exactly
as a sub-quantisation signal on a 3-px feature would: RailInsert IQR **4.1**
against a median of 9.77 at high-roller — a spread ten times the ±0.2 effect
being looked for — while the measured `insert − rail` figure changes sign
between viewports (−0.43 at 390×844, +0.98 at 375×667, 0.00 at 430×932).

## PocketOrnament control comparison

This is the control that makes the case, because it shares the venue ladder
and the lighting and still reads clearly.

| | RailInsert | PocketOrnament |
|---|---|---|
| material | `insertWood` | `brass` (at elite/high-roller, via `applyDecor`) |
| base colour | texture `#7a3520`, tinted by `env.wood.insert` | `0xb08d46`, tinted by `env.trim.brass` |
| metalness at runtime | `env.wood.metalness` → **0.04 … 0.22** | `env.trim.metalness` → **0.72 … 0.96** |
| roughness at runtime | `env.wood.roughness` | `env.trim.roughness` → 0.38 … **0.12** |
| `map` | `insertMap` | none (`roughnessMap` only) |
| front-most px | 5 326 | 394 |
| on-screen width | 3 px band | compact flourish |
| top-face fraction | 98.3 % | 92.9 % |
| **measured vs adjacent rail** | −0.43 (high-roller) | **+57.62 (high-roller), +92.66 (elite)** |

**Why it separates and the inlay does not: it is not lit the same way, even
though it is lit by the same lights.** At `metalness` 0.96 and `roughness`
0.12 the brass is almost entirely **specular** — a sharp reflection of the
lamp and the environment. Specular response is essentially independent of the
diffuse fill floor that caps the wood, and independent of albedo, which is why
a feature one-tenth the inlay's pixel count produces a hundred times its
contrast.

The wood, at `metalness` 0.04–0.22, is almost entirely **diffuse**, and
diffuse is exactly what the fill floor limits. Two wood surfaces differing
only in albedo therefore cannot separate at this light level; a metal
catching a highlight can.

This also corrects CP320's reasoning a second time. CP320 predicted that
rising metalness would make premium metal render *darker* because
`environmentIntensity` stays fixed. The high-metalness ornaments are in fact
the **brightest** features on the table (+57 to +92). CP320 was measuring
`railWood`, as CP323 established, so its metalness account was never tested
against a metal surface.

## CP328 evidence

Clean-capture `inlay − rail`, as supplied:

```
pool-hall    -1.78
club         -3.20
pro          -0.79
elite        -0.79
high-roller  -0.43
```

High-roller detail:

```
rail   10.50
inlay   9.77
IQR     4.1
```

**These are not a strong inversion, and are not read as one here.** The
largest deficit is club at −3.20, not high-roller; the series is
non-monotonic; the high-roller figure is −0.43 against an IQR of 4.1; and the
sign is not stable across viewports. What the numbers show is two surfaces
that render the same to within the noise of a 3-pixel feature.

## Classification

**MEASUREMENT_LIMITATION**

Per the Step 8 definition: the source and material path is effectively
equivalent — same material class, same runtime roughness and metalness from
the same config fields, same lights, same environment, same parent, same
scale, and normals that favour the insert — and CP328 indicates a
mobile-resolution measurement limitation: a 3-px band, an effect predicted at
0.17–0.23/255 against a one-step quantisation floor and an IQR of 4.1, with
the sign flipping between viewports.

Not **MATERIAL_PATH_CANDIDATE**: the only substantive material difference is
albedo, and it predicts the insert should be **brighter**. No difference found
in source is capable of explaining low contrast.

Not **MIXED**: `castShadow: false` and the bevel/`curveSegments` difference
are real implementation differences, but neither can darken the insert —
shadow casting is outbound, and the bevel gives the *rail* the angled normals.
Calling this MIXED would imply a material lead worth chasing, and the
arithmetic says there is not one.

### One caveat I will not paper over

A pure quantisation/AA argument predicts `insert − rail ≈ 0`, not a consistent
negative. The −1.78 and −3.20 at pool-hall and club are larger than the ±0.2
signal, so something systematic is pulling the 3-px ring below the broad rail.
The leading explanation, which source supports but does not prove, is a
**sampling asymmetry**: the rail's luminance is not uniform across its 0.5
width — it runs from a bevelled, specular-catching outer edge (the bright band
CP323 identified at y≈136) to a shaded inner edge — so a 3-px ring samples one
narrow slice of a gradient while "adjacent rail" averages a much wider one.
Where in that gradient the ring falls depends on the projection, which is
precisely why the sign changes with viewport.

That is a hypothesis about the *measurement*, not about the material, and it
is testable from the captures already in hand.

## Production changes

**0.**

`src/game3d/table/PoolTable.js`, `TableMaterials.js`,
`TableEnvironmentConfig.js`, `TableOrnaments.js` and `src/game3d/core/Pool3D.js`
were read only. Modification times, against a CP329 wall-clock of 21:33:

```
20:35:39  e2e/cp309-mobile-visual.spec.js          <- CP328.1
19:43:25  src/game3d/table/PoolTable.js            <- CP325
17:54:45  src/game3d/table/TableEnvironmentConfig.js
16:52:22  src/game3d/table/TableMaterials.js
14:43:05  src/game3d/core/Pool3D.js
09:03:04  src/game3d/table/TableOrnaments.js
```

Nothing was written after 20:35, i.e. nothing during CP329. The four audited
files are all tracked, and the diffs they carry are pre-existing
CP317/CP319/CP324/CP325 work which was deliberately not reverted. The only
CP329 artifact is this report.

## Physics digests

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6   PASS
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591   PASS
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194   PASS
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb   PASS
```

All four byte-identical.

## Suggested CP330 — one measurement, no capture, no source change

Settle the caveat above using the CP328 clean captures already on disk. For
each venue, instead of comparing the ring's median against all adjacent rail,
sample the rail in **width-matched 3-px bands** at increasing offsets on both
sides of the ring, and plot luminance against offset. That either shows a
gradient across the rail's width — in which case the negative deltas are a
sampling artifact and the rail/inlay question is closed — or shows a flat rail
profile, in which case a genuine material difference remains and
MATERIAL_PATH_CANDIDATE becomes the right classification after all.

If the aim instead becomes *making* the inlay read, the evidence points at the
`PocketOrnament` mechanism rather than at wood albedo or fill: a specular
response separates at this light level and a diffuse albedo difference
demonstrably does not. That is a design decision, not a defect fix, and it
belongs in its own checkpoint.

```
CP329_STATUS=PASS
CP329_CLASSIFICATION=MEASUREMENT_LIMITATION
CP329_PRODUCTION_CHANGES=0
CP329_PHYSICS_DIGESTS=UNCHANGED
```
