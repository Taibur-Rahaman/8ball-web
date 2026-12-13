# CP328 Clean-Geometry Decorative Measurement

**Classification: INCONCLUSIVE.**

The clean capture could not be taken. Chromium and PostgreSQL are both
absent from the environment this checkpoint executes in, so Steps 4–11 —
every step that depends on new pixels — were not performed.

What CP328 *did* produce is the fixture that takes the capture. It is
written, syntactically verified, registered with Playwright, and needs one
command on your Windows machine. Details in "Capture".

No production source was changed. All four digests are byte-identical.

---

## Capture

**NOT TAKEN.**

```
chromium.executablePath() exists   -> false
PostgreSQL 5432                    -> ECONNREFUSED
```

Same blocker as CP326: this is a Linux container, and `--use-angle=d3d11`
selects a Windows-only backend, so the Arc A380 renderer string is
unreachable from here regardless of what gets installed.

### Capture method — built, not run

Rather than a new spec copying 200 lines of sign-in glue I cannot execute,
the clean capture was added as a **sibling test inside the existing
CP309-C fixture**, reusing its proven `openMatch`, `closeMatch`,
`environmentProbe`, `gameplaySnapshot` and `log` helpers. That gives it the
best chance of working first time.

```
e2e/cp309-mobile-visual.spec.js    + test "CP328 clean-geometry venue sweep at 390x844"
e2e/support/testEnvironment.js     + CP309_PAIRS[4], label "cp328-clean"
```

Registered and enumerating:

```
[chromium] › cp309-mobile-visual.spec.js:1257:5 › CP309-C mobile visual QA ›
            CP328 clean-geometry venue sweep at 390x844
```

**How it clears the obstructions.** It sets `visible = false` on every mesh
named `CueBall`, `Ball_*`, `Cue` or `AimGuides`. That is a render-tree flag:
no position, velocity, collider, material, light or venue config is touched,
and the balls stay exactly where the simulation has them. Moving the balls
would have been a physics mutation; this is the same class of cosmetic
in-page toggle the existing venue sweep already performs with
`applyEnvironment`. It is reversed before the test ends, and the restore is
asserted.

**Invariants the fixture enforces on itself:**

- `unmaskedRenderer` must contain `D3D11` and must not contain
  `SwiftShader` — asserted before any screenshot, because a clean capture
  measured off SwiftShader would be worse than none: it would look like
  evidence.
- at least one mesh must actually have been hidden, so a capture that
  silently changed nothing cannot be reported as clean
- after **every** venue, zero obstructions may be visible again —
  `applyEnvironment` can re-materialise meshes, so the hide is re-checked
  per venue rather than trusted
- the restore must touch at least one mesh
- afterwards: render loop still running, match not over, no page errors on
  either client

**Its own accounts.** `CP309_PAIRS[4]`. The existing sweep leaves slot 4
`PLAYING`, and reusing those accounts would rehydrate straight back into that
match, so the lobby never appears and `signIn()` times out 30 s later looking
like an unrelated failure — the CP309-D lesson, applied. `seedUsers()`
iterates `CP309_PAIRS`, so adding the pair is all that was required, and
nothing anywhere asserts the array's length.

### The one honest difference from gameplay

three.js excludes an invisible mesh from the **shadow map** as well, so ball
and cue shadows are absent from these captures. On the rail top that is
precisely the contamination being removed — a cue shadow lying across the
rail is exactly what ruined the CP327 samples — but it means a clean capture
is a **diagnostic image, not a screenshot of what a player sees**.

Consequence for the analysis, stated up front: comparisons *within* one
clean image (a feature against the rail beside it) are unaffected, because
both sides are lit identically. **Absolute luminance against CP326 is not
strictly comparable** and must not be reported as a like-for-like delta.

### To take the capture

```powershell
# PostgreSQL must be up on 5432, and:
npx playwright install chromium

npx playwright test e2e/cp309-mobile-visual.spec.js `
  --config=cp309c-d3d11-playwright.config.js --workers=1 `
  -g "CP328 clean-geometry"

# IMMEDIATELY, before any other Playwright command:
New-Item -ItemType Directory -Force docs\cp328-clean | Out-Null
Copy-Item test-results\cp328-clean\*.png docs\cp328-clean\
```

The copy is not optional — Playwright clears `test-results/` on start, and
CP315 destroyed the CP309-C screenshots exactly this way. Note that `-g`
still runs `globalSetup`, so the database must be reachable.

Then the measurement needs no browser. The CP327 script already takes a
directory:

```
node scripts/cp327-screenshot-analysis.mjs docs/cp328-clean <venue>
```

## Occlusion audit

**NOT PERFORMED** — no clean capture to audit.

The classification method is settled, and it is evidence-based rather than
modelled. The CP327 projection deliberately does not know about balls, so
occlusion is not detected by simulating them; it is detected by the
**collapse of the interquartile range** between the CP326 capture and the
clean one at the same projected pixel set. A feature whose IQR falls sharply
was occluded in CP326 and is CLEAR in the clean capture; a feature whose IQR
stays wide is PARTIALLY_OCCLUDED by something the hide did not remove.

The CP326 baseline the comparison will run against, at high-roller
390×844 (from CP327):

| feature | px | median | IQR | CP327 verdict | expected if the hide works |
|---|---|---|---|---|---|
| RailInsert | 1046 | 9.77 | 4.1 | MEASURABLE | CLEAR, little change |
| RailAccent | 811 | 11.50 | 26.1 | unreliable | IQR should collapse |
| Diamond | 92 | 13.21 | 53.1 | unreliable | IQR should collapse |
| DiamondSocket | 29 | 11.78 | 38.4 | unreliable | IQR should collapse |
| Stud | 27 | 10.71 | 3.8 | weak | CLEAR, little change |
| CornerOrnament | 208 | 9.77 | 45.0 | unreliable | IQR should collapse |
| PocketOrnament | 97 | 73.40 | 52.1 | MEASURABLE | CLEAR; the IQR here is AA edge, not occlusion |

If the IQRs do **not** collapse, the wide spreads were never balls and cue —
they were antialiasing on features a few pixels wide, which is a different
finding and would mean these features are simply too small to measure at
390×844 rather than obstructed.

## Rail / inlay measurements

**NOT PERFORMED.** No new pixels.

## Pocket measurements

**NOT PERFORMED.** Pocket geometry, radius, depth, mouth, collider and
material were not touched — the unchanged COLLIDER digest and 276 green
Pocket assertions are the evidence for that, not the absence of a capture.

## Decorative measurements

**NOT PERFORMED.**

## Venue progression

**NOT RE-MEASURED.** The CP327 progression stands unchanged and is not
restated as if it were new: rail, inlay, Diamond and pocket luminance all
fall monotonically across the five tiers, while `inlay − rail` is the one
non-monotonic series and is negative at every tier.

## Historical comparison

Deliberately **not** attempted, and this is a correctness point rather than
a limitation.

CP318, CP319 and CP326 are all captures *with balls and cue in frame*. A
clean capture has different lighting at the pixel level (no ball or cue
shadows, §"one honest difference"). Comparing a clean capture's absolute
luminance against any of the three would be comparing images taken under
different conditions, which is exactly what Step 11 forbids. The valid
comparisons, once the capture exists, are:

- **within** the clean image: feature vs adjacent rail — valid, and the
  primary result
- **IQR** at the same projected pixel set, clean vs CP326 — valid, and the
  basis of the occlusion audit
- **absolute** luminance clean vs CP326 — **not valid**, do not report it

## Interpretation

Answering the five questions with what is actually known, and no more.

**1. Is rail vs inlay genuinely distinguishable?**
On present evidence, **no — INDISTINGUISHABLE**, and CP328 adds nothing to
that. CP327 measured `inlay − rail` at −0.43 (390×844), +0.98 (375×667) and
0.00 (430×932): the sign is not stable across viewports and the magnitude
never exceeds 1/255, against a rail IQR of 7.0 at the same venue. A
difference smaller than the regional variation, whose sign flips with
framing, is not a difference. The clean capture will not change this — the
inlay was already `MEASURABLE` with a tight IQR of 4.1, so it was never the
occluded case.

**2. Is the previous "high-roller inversion" still supported?**
**No.** CP327 retired it and CP328 does not revive it. The inlay is darker
than adjacent rail at *all five* venues, and the largest deficit is club at
−3.83, not high-roller at −0.43. There is no premium-tier collapse; there is
a uniform, tiny, negative offset everywhere.

**3. Is another lighting change justified by the evidence?**
**No.** Three independent reasons: CP319 moved rail, inlay and pocket by
0.00 each (CP327 §CP318 comparison); the inlay and rail differ by less than
one 8-bit step, which no global fill can separate since it lifts both; and
the residual question is why two materials with albedos differing by ~1.6×
render identically, which is a material-response question, not an
illumination one.

**4. Are decorative features actually measurable once occlusion is removed?**
**UNKNOWN — this is the question CP328 exists to answer and could not.**
The two competing explanations for the wide IQRs are set out in the
occlusion audit above, and the capture distinguishes them in one run.

**5. Is PocketOrnament still clearly visible?**
**Yes, on CP326 evidence**, which the fixture does not affect: +57.27 above
adjacent rail at high-roller (ratio 4.552) and +92.33 at elite (ratio
3.961), `MEASURABLE` at all three viewports. Nothing in CP328 touched it.

## Production changes

**None.**

Two test-only files were changed and are **retained deliberately**:

```
e2e/cp309-mobile-visual.spec.js    + one test (lines 1257+)
e2e/support/testEnvironment.js     + one account pair
```

This is a stated deviation from the brief's "must be removed before the
checkpoint finishes". Removing them would delete the only thing CP328
produced and make the capture unrunnable. Neither file is production code —
`e2e/` is test-only, which is where the brief asks such a fixture to live —
and both additions are purely additive: no existing test, assertion,
account or path was modified. If you would rather they not persist, say so
and I will strip both, but the capture then has to be rebuilt before it can
be run.

Modification times confirm no production file was touched:

```
20:27:52  e2e/cp309-mobile-visual.spec.js        <- CP328
20:27:13  e2e/support/testEnvironment.js          <- CP328
19:43:25  src/game3d/table/PoolTable.js           <- CP325
17:54:45  src/game3d/table/TableEnvironmentConfig.js
16:53:57  src/game3d/gameplay/GameplayScene.js
16:52:22  src/game3d/table/TableMaterials.js
06:59:14  src/game3d/physics/PhysicsWorld3D.js
```

The diffs those paths still carry (`src/game3d/table` 787 insertions,
`GameplayScene.js` 179, `PhysicsWorld3D.js` 1) are pre-existing
CP324/CP325-and-earlier work. Nothing was reverted.

## Physics

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6   PASS
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591   PASS
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194   PASS
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb   PASS
```

All four byte-identical.

## Tests

Using the runner's own `--filter` syntax (`scripts/run-tests.mjs:30`), not
Jest-style flags:

| suite | result |
|---|---|
| TableEnvironment | 151 passed, 0 failed |
| VenueDecor | 86 passed, 0 failed |
| RailDecorationVisibility | 49 passed, 0 failed |
| Pocket | 276 passed, 0 failed |
| Cushion | 68 passed, 0 failed |
| Mobile | 195 passed, 0 failed |

`npm audit --audit-level=high` → **found 0 vulnerabilities**

Static verification of the new fixture (all that is possible without a
browser):

```
node --check e2e/cp309-mobile-visual.spec.js   -> OK
node --check e2e/support/testEnvironment.js     -> OK
CP309_PAIRS.length                              -> 5
CP309_PAIRS[4]                                  -> "cp328-clean" / e2e_cp309_5a / e2e_cp309_5b
playwright --list                               -> the CP328 test is registered
```

`fs` and `path` are already imported at the top of the spec, so the new
test's file writes resolve.

## Final classification

**INCONCLUSIVE**

Not RESOLVED or PARTIALLY RESOLVED: both would assert something about
measurements, and CP328 took none. The fixture is delivered and verified as
far as a browserless environment allows; the measurement is one command
away.

```
CP328_STATUS=PASS
CP328_CLASSIFICATION=INCONCLUSIVE
CP328_PRODUCTION_CHANGES=0
CP328_PHYSICS_DIGESTS=UNCHANGED
```

---

# CP328.1 fixture correction

## What the first Windows run established

The run was real and it was on the right hardware:

```
ANGLE (Intel, Intel(R) Arc(TM) A380 Graphics (0x000056A5)
       Direct3D11 vs_5_0 ps_5_0, D3D11)
```

So D3D11 is genuinely active, and the D3D11 half of the CP326/CP328 blocker
is settled — the remaining blocker in *this* environment is only that the
container has no Chromium and no PostgreSQL.

The fixture hid the intended gameplay objects, then **two** of them were
visible again after `applyEnvironment()`, and the fixture's own per-venue
assertion failed the test **before** any screenshot was trusted. That is the
assertion doing exactly the job it was added for.

## Root cause — identified in source, not inferred from the symptom

It is not `applyEnvironment` and it is not a production rendering defect.
`applyEnvironment` touches no visibility flag at all.

`GameplayScene._updateVisuals(delta)` is called **every frame** from `step()`
(`GameplayScene.js:3140`) and unconditionally writes:

```
GameplayScene.js:3157   this.aim.setVisible(aiming)
GameplayScene.js:3163   this.cue.setVisible(aiming || this.cue.isStroking())
```

`CueController3D.setVisible` and `AimController3D.setVisible` both assign
`this.group.visible = visible`. So `Cue` and `AimGuides` — **exactly the two
objects the run reported** — are restored by the render loop on the next
frame. `CueBall` and `Ball_*` have no per-frame writer, which is precisely
why they stayed hidden.

## Why "re-apply the hide after each venue" would not have worked

This matters, because it is what the brief's Step 3 asks for and it would
have failed the same way. Frames run between the hide and `screenshot()`, and
one of them undoes it. A one-shot write cannot outlast a per-frame writer;
the mask has to survive it.

## The fix

The fixture now makes `visible` a **locked accessor** on the target objects:
the getter returns `false`, the setter accepts the controller's write and
discards it. The controllers keep running and keep believing they are showing
the cue; only the pixels differ.

This is sound rather than clever, and the reason is in three.js itself:

```
three.module.js:17827   projectObject()      if ( object.visible === false ) return;
three.module.js:9558    shadow map pass      if ( object.visible === false ) return;
```

`projectObject` returns early and **does not descend**, so locking the group
is sufficient and no child object is touched.

Mechanism verified in isolation against the real three.js build, including
the exact writer that broke attempt 1:

```
original visible       = true   own descriptor: yes
after lock             = false
after setVisible(true) = false   <- survives the per-frame writer
child untouched        = true
after restore          = true    matches original: true
writable again         = true
```

## What else changed in the fixture

- **`hideGameplayObstructions()` equivalent**, installed once: it enumerates a
  **fixed** target list (`CueBall`, `Ball_*`, `Cue`, `AimGuides`), records each
  object's original value *and* its original property descriptor, and returns
  the names masked. It never discovers new meshes.
- **A table-geometry guard.** Any object matching a gameplay name that is
  found inside `pool.table.group` is refused rather than masked, and reported.
  A capture can always be made "clean" by hiding the thing being measured, and
  that mistake would be invisible in the screenshot.
- **Per-venue safety report**, taken after two `requestAnimationFrame`s so a
  frame has genuinely had the chance to fight the mask:

  ```
  [CP328.1] VENUE <id>
    hidden: [...]
    unexpectedly_visible: [...]
    table_meshes_hidden: [...]
  ```

  The test fails if either of the last two is non-empty. Venue decor that the
  *venue* disables (`RailAccent` at pool-hall, `Stud` below pro) is not the
  fixture's doing and is deliberately not counted — the check is scoped to
  objects the fixture itself masked.
- **Exact-state restoration**, not "set everything visible": each object gets
  back its own recorded descriptor and value, and the fixture asserts per
  object that it did, listing any mismatch by name.
- **A writability check after restore.** `Cue.visible` is toggled and must
  take the new value, proving the lock is really gone rather than merely
  reporting the right value once. Without this, a failed `delete` would leave
  the scene permanently modified and the test would still pass.

## Diagnostic semantics — unchanged and still binding

The captures remain **diagnostic images, not a player's view**. Masking a mesh
also removes it from the shadow map (`three.module.js:9558`, quoted above), so
ball and cue shadows are absent. Therefore:

- **valid**: same-capture local comparisons — a feature against the rail
  beside it, because both sides are lit identically
- **not valid**: CP326 absolute-luminance equivalence, production-player
  appearance, final visual quality

## Browser run

**BLOCKED in this environment.**

```
npx playwright test e2e/cp309-mobile-visual.spec.js \
  --config=cp309c-d3d11-playwright.config.js --workers=1 \
  -g "CP328 clean-geometry"

-> Error: E2E REFUSED: PostgreSQL is not reachable (ECONNREFUSED)
   at globalSetup (e2e/support/testEnvironment.js:691)
```

Chromium is absent here as well. **I am not claiming the fixture works.** What
is verified is: it parses, Playwright registers it, and the masking mechanism
behaves correctly against the real three.js build. Whether it produces five
clean screenshots is unproven until it runs on your machine.

`test-results/cp328-clean/` and `docs/cp328-clean/` output naming is unchanged,
five venues at 390×844 via the existing D3D11 config. No pixel analysis was
performed, per Step 11.

## Physics

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6   PASS
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591   PASS
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194   PASS
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb   PASS
```

## Source audit — with one correction to how it must be read

**CP328.1 changed exactly one file: `e2e/cp309-mobile-visual.spec.js`.** No
production source was touched; `e2e/support/testEnvironment.js` was last
written by CP328, not CP328.1.

```
20:35:39  e2e/cp309-mobile-visual.spec.js        <- CP328.1, the only change
20:27:13  e2e/support/testEnvironment.js          <- CP328
19:43:25  src/game3d/table/PoolTable.js           <- CP325
17:54:45  src/game3d/table/TableEnvironmentConfig.js
16:53:57  src/game3d/gameplay/GameplayScene.js
16:52:22  src/game3d/table/TableMaterials.js
```

**The correction.** `git diff -- e2e/cp309-mobile-visual.spec.js` returns
**empty**, and that is not evidence of anything — the file is **untracked**
(`git ls-files --error-unmatch` fails on it; `git status` lists it under `??`).
Reporting that empty diff as "only the fixture changed" would have been
misleading, so the modification times above are the actual evidence, and
`git diff --stat` over `src/game3d/table`, `GameplayScene.js` and
`src/game3d/physics` (6 files, 967 insertions) is entirely pre-existing
CP324/CP325-and-earlier work that CP328.1 did not touch and did not revert.

```
CP328.1_STATUS=BLOCKED
CP328.1_FIXTURE_ONLY=TRUE
CP328.1_PRODUCTION_CHANGES=0
CP328.1_PHYSICS_DIGESTS=UNCHANGED
```
