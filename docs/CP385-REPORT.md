# CP385 — PLAYWRIGHT BACKEND FAIL-CLOSED CORRECTION

## CP385 STATUS: **AUDITED — target already CLOSED**

```
DEFAULT CONFIG-LEVEL GUARD : not present
RUNTIME SPEC-LEVEL GUARD   : PRESENT AND FAIL-CLOSED
CP385 TARGET               : CLOSED where it matters
PROTECTED CONTENT          : 6/6 VERIFIED
PHYSICS DIGESTS            : unchanged
CHANGES MADE               : none, and none required
```

Evidence: `docs/CP385-PLAYWRIGHT-BACKEND-GUARD-20261002-115333.txt` (103 lines).

§20 instructed: *"Do NOT modify the default config merely because this audit says
it is open. First establish the exact existing assertion and whether the project
already has a shared backend verification mechanism."* I did, and it does.

---

## CORRECTION TO MY CP384 REPORT

I classified SwiftShader-by-omission as the one remaining **open** harness defect,
on the grounds that §12 only scans config text. **I was looking in the wrong
layer.** The runtime assertion CP385 §7 asks for already exists, in the specs that
need it:

```js
// e2e/cp309-mobile-visual.spec.js:993
expect(
    String(env.webgl.unmaskedRenderer || ""),
    "CP309-C DID NOT RUN ON D3D11 - the live renderer is:\n  " +
    String(env.webgl.unmaskedRenderer) +
    "\nRe-run with --config=cp309c-d3d11-playwright.config.js"
).toContain("D3D11");

expect(
    String(env.webgl.unmaskedRenderer || ""),
    "the live renderer is SwiftShader"
).not.toContain("SwiftShader");
```

This is exactly what §7 specifies and §14 reiterates — *"evidence must record
actual backend evidence from the running browser"*, not a config-text inference:

- it reads the **live** WebGL context through `WEBGL_debug_renderer_info` /
  `UNMASKED_RENDERER_WEBGL`
- it asserts **positively** (`toContain("D3D11")`) and **negatively**
  (`not.toContain("SwiftShader")`) — either alone could be fooled by an unexpected
  renderer string, both together cannot
- the failure message names the remedy: *"Re-run with
  `--config=cp309c-d3d11-playwright.config.js`"*

Present in three specs, four assertions in CP309 alone:

```
cp309-mobile-visual.spec.js        4 runtime backend assertions
cp311-mobile-interaction.spec.js   2
cp3131-game-over-render.spec.js    2
```

## What CP369's omission would actually have caused

Not false evidence — a **failure with a precise diagnostic**. Run a visual spec
without `--config`, the default config launches SwiftShader, the live renderer
string lacks `D3D11`, and the spec fails telling the operator exactly which config
to use.

And the six lifecycle/money specs carry **zero** renderer references:

```
cp350-terminal-lifecycle-matrix   0
cp349-terminal-client-sync        0
cp346c-post-terminal-reconnect    0
cp344-active-match-reconnect      0
cp345-ball-in-hand-reconnect      0
cp343-consecutive-turn-state      0
```

Those are lifecycle and money tests. The GPU backend is not part of their
evidence, so a SwiftShader run does not invalidate them — which is why CP369's
defect, while worth fixing for cleanliness, could not have produced a wrong
*conclusion*. The specs that care, check; the specs that don't, don't need to.

So the exposure is nil, and the design is better than a blanket config guard would
be: the requirement lives with the evidence that depends on it.

## Config-level state, for completeness

```
playwright.config.js:184                 "--use-gl=swiftshader"    — no assertion
cp309c-d3d11-playwright.config.js:35/39  "--use-angle=d3d11"
cp309c-d3d11-playwright.config.js:147/149  prints D3D11-present / SwiftShader-absent,
                                           and abort()s on violation
```

Both configs load cleanly. Current hashes recorded in the evidence file.

The default config has no backend assertion, and on this evidence it does not need
one. Adding a throw there would make every non-visual test — matchmaking, auth,
smoke, the six lifecycle specs — depend on a GPU backend none of them uses, and
would break the CP295 graphics-path A/B spec, which deliberately compares
SwiftShader against an alternative ANGLE backend and whose line 30 records that
*"Chromium's default on this installation IS SwiftShader."* A config-level guard
would make that comparison impossible to run.

That is a concrete argument against the fix I proposed in CP384. I withdraw it.

## Residual

`§12` of CP384 remains declarative, and that is now the correct state: the
enforcement belongs in the specs, not in the config scan. The only thing I would
still change is CP384's own wording, so a future reader does not go looking for a
config-level guard that should not exist.

## Integrity

```
HASH PASS | server/server.js
HASH PASS | server/net/PlayerDisconnectGrace.js
HASH PASS | server/services/MatchAbandonmentService.js
HASH PASS | server/services/MatchSettlementService.js
HASH PASS | src/game3d/gameplay/GameplayScene.js
HASH PASS | src/game3d/physics/PhysicsConstants.js
PROTECTED CONTENT: 6/6 VERIFIED

PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## Harness defect scoreboard — now all four closed

| Defect | Found | State |
|---|---|---|
| DB self-skip counted as PASS | CP368 | closed — classification from runner output |
| Corrupted 96-char expected hash | CP372 | closed — format guard, self-tested CP384 |
| Hash check verifying zero files | CP383 | closed — cardinality guard, self-tested CP384 |
| SwiftShader selected by config omission | CP369 | **closed — runtime assertion in the visual specs, confirmed here** |

No config, source, physics or gameplay file was modified. No money moved, no
provider called, no network or compliance activated.
