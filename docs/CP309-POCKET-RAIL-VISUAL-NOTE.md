# CP309 — Pocket / rail-cut visual design note

**Status: design note only. Nothing in this document was implemented in CP309-B.**
The pocket and rail-cut redesign is a separate visual checkpoint.

This records the outcome of the CP309-A read-only audit: which
parameters behind the apparent "pocket rail cut" are genuinely
visual, and which look visual but are collider inputs.

---

## The boundary, stated once

`PhysicsWorld3D` imports only `TABLE`, `cushionSegments()`,
`cushionFacings()` and `pocketMouths()` (`PhysicsWorld3D.js:3-9`).
It reads no mesh, no material, no geometry segment count and no
bevel value. That is what makes a visual-only pocket pass possible
at all.

### MUST NOT be modified by any visual work

| Symbol | Where | Why |
|---|---|---|
| `TABLE` | `PoolTable.js:47-81` | Root of every collider, sensor and the out-of-bounds rule |
| `POCKET_RADIUS` | `PoolTable.js:76` (0.1375) | Propagates into `POCKET_MOUTH` and therefore into every collider and the detection half-width |
| `POCKET_DEPTH` | `PoolTable.js:77` (0.35) | Read directly as the pocket sensor depth, `PhysicsWorld3D.js:491` |
| `FACING_MITRE` | `PoolTable.js:288` (π/4) | Yaw of the twelve jaw colliders, `PhysicsWorld3D.js:357-470` |
| `POCKET_MOUTH` | `PoolTable.js:143` (0.3575) | Cushion spans, jaw anchors, sensor half-widths |
| `SIDE_POCKET_EXTRA` | `PoolTable.js:144` (1.14) | Side-pocket jaw anchors and sensor half-width |
| `cushionSegments()` | `PoolTable.js:226-277` | Builds the six cushion cuboids |
| `cushionFacings()` | `PoolTable.js:343-474` | Builds the twelve jaw colliders |
| `pocketMouths()` | `PoolTable.js:496-540` | Builds the six pocket sensors |
| `pocketPositions()` | `PoolTable.js:182-196` | Index order is the cross-process pocket identity |

### ⚠ The trap

`TABLE_VISUAL`'s header comment (`PoolTable.js:84-85`) describes
the whole block as visual-only. **It is not.** `POCKET_MOUTH` and
`SIDE_POCKET_EXTRA` live in that block and are collider inputs. An
edit made on the strength of that comment would silently move the
cushion spans, the jaw anchors and the pocket sensor half-widths —
with no test failure at the point of change, because the digests
cover physics *files*, and these are read from a block that reads
as presentation.

A second, smaller trap: `CUSHION_BEVEL` (`PoolTable.js:166`) is
used both as an extrude parameter and as a compensating translate
at `:1333-1337` and `:1449`. Changing it in one place moves the
rendered rubber off the collider plane. No collider moves, so
nothing fails — the table just stops looking like it plays.

---

## Safe visual-only parameters

All verified to have no consumer in `PhysicsWorld3D`.

### Highest leverage: one shared segment count

`SEG.pocketRadial = 28` (`PoolTable.js:169`) is shared by the
cloth hole, the rim torus, the shaft and the pocket floor. Raising
it smooths all four at once and is the single biggest change to
how polygonal the cut reads. Cost is draw-call/vertex count only.

### Rail termination — the cut line itself

`_buildRails()` / `_innerRailPath()`, `PoolTable.js:1006-1104`.

- `curveSegments: 14` (`:1084`) — smooths the arc of the opening
- `bevelThickness` / `bevelSize: 0.018`, `bevelSegments: 2`
  (`:1081-1083`) — softens the cut edge
- material `railWood` (`TableMaterials.js:507-512`) — colour,
  roughness, metalness

The path's *radius* is `POCKET_MOUTH_RADIUS`, aliased to
`TABLE.POCKET_RADIUS` (`:138`), and is off-limits. Changing the
arc list or ordering in `:1017-1024` is safe; changing `r` is not.

### Pocket rim / collar

`PoolTable.js:1505-1512`, placed `:1575-1589`.

- torus tube factor `0.16`, radial segments `8`
- `rim.position.y = -0.018` (`:1586`)
- `rim.scale.set(widen, 1, 1)`, `widen` = 1.0 corner / 1.16 side
  (`:1573`) — a mesh scale, never read by physics
- material `pocketLeather` (`TableMaterials.js:591-598`)

### Pocket shaft

`PoolTable.js:1528-1537`, placed `:1596-1610`.

- taper factor `0.72`, radial segments, `POCKET_SHAFT_DEPTH`
  multiplier `2.2` (`:145`)
- material `pocketShaft` (`TableMaterials.js:625-631`)

`POCKET_SHAFT_DEPTH`'s only other consumer is
`PocketController.js:44` (`DROP.DEPTH`), which is drop-animation
depth — how deep a ball *appears* to fall, not when it is
detected.

### Cloth-to-pocket transition

`_buildCloth()`, `PoolTable.js:896-977`.

- `curveSegments: SEG.pocketRadial` (`:932`) — how polygonal the
  hole rim looks
- the two-material group assignment (`:966-972`), `cloth` /
  `pocketVoid`

The hole radius (`:918`) is `TABLE.POCKET_RADIUS` — read-only.

### Cushion facings (the jaws), meshes only

`_buildCushionFacings()` / `_addFacing()`, `PoolTable.js:1427-1485`.

- `bevelSegments: 1`, `curveSegments: 3` (`:1436-1445`)
- material `cushion` (`TableMaterials.js:566-577`)
- `castShadow` / `receiveShadow` (`:1483`)

Placement comes from `cushionFacings()` — the same function
physics uses. Do not recompute placement here.

### Decorative rail layers

- `"RailInsert"` (`:1149-1154`) — depth 0.012, y-offset +0.002,
  `curveSegments: 1`. Note it is indexed in `wanted` (`:2057`) but
  `applyDecor()` never reads it: a dead entry worth tidying in the
  same pass.
- `"RailAccent"` (`:1232-1241`) — depth 0.008, y +0.004, inset
  factors
- `"PocketOrnament"` (`:1865-1886`) and `"CornerOrnament"`
  (`:1830-1847`) — scale, rotation, thickness, material. Their
  offsets read `TABLE` constants, but only to place a decoration.

---

## Open question, not yet answered

No frame-cost budget or draw-call assertion exists in any of the
four table files beyond a qualitative note at
`PoolTable.js:2033-2035`. Raising `SEG.pocketRadial` and the
various `curveSegments` is the obvious first move and also the one
with an unmeasured cost. Now that CP302 has shown the D3D11 path
running the full gameplay spec in 12.5 s, a before/after frame
measurement is finally cheap to take — and should be part of the
pocket checkpoint rather than assumed.
