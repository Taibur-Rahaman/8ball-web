# CP269.1 — The physics verification boundary

**Status: rescoped, proven, and enforced by
`src/game3d/tests/PhysicsBoundaryTest.js`.**

## Why the old guard was retired, not re-baselined

The guard was one command:

```
find src/game3d/physics src/game3d/gameplay -name "*.js" \
  | xargs sha256sum | sha256sum      ->  0cff9e2948c990f8...
```

CP269 added four lines of HUD plumbing to `GameplayScene.js` and
that digest moved. No physics changed. Re-baselining would have
taught everyone that this digest moves for cosmetic reasons, which
is how a guard stops being one.

## Why "just exclude GameplayScene.js" is not the answer

Because it would be arbitrary — and because the import graph says
something more awkward. The **authoritative** server simulation
imports the scene wholesale:

```
server/game/ServerPoolSimulation.js
    -> src/game3d/gameplay/GameplayScene.js
```

deliberately, so one strike implementation serves both sides and
the server cannot silently disagree with the browser about what a
draw shot does.

Traced from `PoolMatchState.js`, `ServerPoolSimulation.js` and
`PhysicsWorld3D.js`, the closure reaches **38 modules** — including
`GameplayHUD.js`, `AimPowerUI.js`, `CueBallEnglishUI.js`,
`PocketCallUI.js`, `HudModel.js`, `GameplayCamera.js` and
`TableMaterials.js`. A digest over the real closure would be
**broader** than the one it replaced: every CSS string in the HUD
would invalidate the physics guard.

So no file-content digest can separate physics from presentation
while `GameplayScene` is one module. Splitting it is the real fix
and is a refactor of the authoritative path — not something to
attempt inside a visual checkpoint.

## What replaced it — four digests, two different kinds

`scripts/physics-digest.mjs`

| digest | scope | kind |
|---|---|---|
| `PHYSICS-TEXT` | `src/game3d/physics` + `server/game` + `src/game3d/gameplay`, minus two documented exclusions; 15 files, sorted | text |
| `PHYSICS-CONST` | every numeric export of `PhysicsConstants`, plus `SHOT.MIN_SPEED/MAX_SPEED/MIN_POWER`, `MIN_SHOT_POWER`, `MISCUE_LIMIT` | **value** |
| `PHYSICS-SIM` | the authoritative simulation run over 4 scripted shots, hashed on ball position/velocity/potted state | **behaviour** |
| `COLLIDER` | the geometry contract `PoolTable` exports to `PhysicsWorld3D`, serialized | **value** |

### The two exclusions, and how they earned their place

1. **`GameplayScene.js`** — owns authoritative gameplay
   orchestration *and* the HUD render calls. Its physics
   contribution is covered by `PHYSICS-SIM`, which runs it.

2. **`InputController3D.js`** — **found by the script's own
   self-check, not by guesswork.** The first run flagged it for
   `addEventListener` and the flag was right: it is the browser
   input layer, it computes no physics, and the headless server
   never drives a shot through it (`ServerPoolSimulation` calls
   `gameplay.takeShotInstant(power)` directly). Its one real
   constant, `MIN_SHOT_POWER`, moved into `PHYSICS-CONST`.

### The scope polices itself

Every included file is scanned for `document.`, `classList`,
`ensureStyle`, a `ui/` import, `appendChild` and `addEventListener`.
Anything found is reported **and the script exits non-zero** — a
physics digest that quietly covers UI code is worse than no digest.

## Current values

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

`PHYSICS-SIM` is **not pinned** in the test suite. Rapier is a WASM
solver and cross-platform float determinism is not something it
promises, so a pinned value would fail on a different OS for no
reason and teach everyone to ignore the suite. What is asserted is
stability *within* an environment — which is all a regression check
needs, since before and after are measured on the same machine.
The other three are pure text and numbers and are pinned.

## The boundary was tested in both directions

| experiment | TEXT | CONST | SIM | COLLIDER |
|---|---|---|---|---|
| baseline | — | — | — | — |
| **UI edit** (CP269 HUD plumbing in `GameplayScene`) | same | same | same | same |
| physics constant (`CUSHION_RESTITUTION` 0.72 → 9.72) | moved | moved | moved | same |
| physics behaviour **inside the excluded file** (halve power in `takeShotInstant`) | same | same | **moved** | same |

The old broad digest moves `0cff9e2948c990f8` ⇄ `654f660ca6207eb3`
purely on the HUD edit. The four new digests do not move at all.

The third row is the one that justifies the exclusion: a real
physics change inside `GameplayScene` still moves a digest — and it
moves *only* the simulation digest, which is precisely why a text
digest could never tell that change apart from a HUD edit.

All experiments restore the tree; `PhysicsBoundaryTest` section D3
asserts they did.

## How to use it

```
node scripts/physics-digest.mjs           # the four digests
node scripts/physics-digest.mjs --json    # machine readable
node scripts/physics-digest.mjs --files   # list the text scope
node src/game3d/tests/PhysicsBoundaryTest.js
```

When a checkpoint changes physics **on purpose**, update the three
pinned values in `PhysicsBoundaryTest.js` section A deliberately,
in the same commit as the change.
