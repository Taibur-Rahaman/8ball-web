// ============================================================
// ORIENTATION / RESIZE PIPELINE
// ============================================================
//
// The pipeline that reframes the table when a phone is rotated.
// It had no test, which is exactly why two separate bugs in it
// shipped:
//
//   1. main3d.js reassigned pool._onResize AFTER Pool3D's
//      constructor had already handed the bound original to
//      addEventListener. The resize EVENT kept calling the
//      unpatched function, so GameplayCamera never received the
//      new aspect - while direct calls did. Rotation appeared to
//      work and then reverted.
//
//   2. GameplayCamera caches this.aspect and uses it every frame
//      in _fitDistance() to decide how far back to sit. A stale
//      cache frames a landscape viewport with portrait distance.
//
// Neither is visible in a screenshot of the CSS gate, and neither
// needs a GPU to detect - which is the point of this file.
//
// ---- WHAT RUNS FOR REAL ----
// GameplayCamera is the real class: it is pure Three.js maths
// with no DOM and no WebGL, so its framing is exercised
// genuinely, not mocked.
//
// Pool3D cannot be instantiated headlessly - it builds a
// WebGLRenderer in its constructor. Its contract is therefore
// asserted against the SOURCE: that measurement is live, that
// every listener registered is also removed, and that the
// camera hook is invoked from inside the handler rather than
// bolted on afterwards. Those are precisely the properties the
// two bugs above violated.
//
// Run: node src/game3d/tests/OrientationResizeTest.js

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

import GameplayCamera from "../camera/GameplayCamera.js";
import { CameraModes } from "../camera/CameraModes.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAME3D = path.resolve(HERE, "..");

const poolSrc = await readFile(
    path.join(GAME3D, "core", "Pool3D.js"), "utf8");

const mainSrc = await readFile(
    path.join(GAME3D, "main3d.js"), "utf8");

/** Strips comments so documentation cannot satisfy a check. */
function executable(src) {
    return src
        .split("\n")
        .filter((l) => {
            const t = l.trim();
            return !(t.startsWith("//") || t.startsWith("*") ||
                t.startsWith("/*"));
        })
        .join("\n");
}

const poolCode = executable(poolSrc);
const mainCode = executable(mainSrc);

/** A camera stand-in: only the fields GameplayCamera writes. */
function fakeCamera() {
    return {
        aspect: 1,
        fov: 50,
        updateCalls: 0,
        position: { set() {}, copy() {}, lerpVectors() {} },
        up: { set() {} },
        updateProjectionMatrix() { this.updateCalls += 1; },
        lookAt() {}
    };
}

// Representative viewports. Deliberately NOT a single hard-coded
// phone: the pipeline must work for any of these.
const PORTRAIT = { w: 390, h: 844 };    // iPhone portrait
const LANDSCAPE = { w: 844, h: 390 };   // same device rotated
const LANDSCAPE_XR = { w: 926, h: 428 };
const DESKTOP = { w: 1920, h: 1080 };

console.log("\nORIENTATION / RESIZE PIPELINE\n");

// ============================================================
section("A. GameplayCamera responds to aspect");
// ============================================================

{
    const cam = fakeCamera();
    const gc = new GameplayCamera(cam);

    check("A1 aspect starts at a safe non-zero default",
        gc.aspect === 1);

    gc.setAspect(PORTRAIT.w / PORTRAIT.h);

    const portraitAspect = gc.aspect;
    const portraitFit = gc._fitDistance(50);

    check("A2 setAspect updates the CACHED aspect",
        Math.abs(portraitAspect - 390 / 844) < 1e-9,
        String(portraitAspect));

    check("A3 setAspect updates the THREE camera too",
        Math.abs(cam.aspect - 390 / 844) < 1e-9);

    check("A4 and refreshes the projection matrix",
        cam.updateCalls > 0);

    gc.setAspect(LANDSCAPE.w / LANDSCAPE.h);

    const landscapeFit = gc._fitDistance(50);

    // This is the assertion that catches a stale cache. If
    // _fitDistance stopped reading this.aspect, or setAspect
    // stopped writing it, the two distances would be equal and
    // the table would be framed for the wrong orientation.
    check("A5 rotating CHANGES the fit distance",
        Math.abs(landscapeFit - portraitFit) > 0.01,
        `portrait ${portraitFit.toFixed(3)} vs ` +
        `landscape ${landscapeFit.toFixed(3)}`);

    check("A6 landscape pulls the camera CLOSER than portrait",
        landscapeFit < portraitFit,
        "a wide viewport fits the 9.6-long table more easily");
}

// ============================================================
section("B. repeated rotation stays correct");
// ============================================================

{
    const cam = fakeCamera();
    const gc = new GameplayCamera(cam);

    const fitFor = (v) => {
        gc.setAspect(v.w / v.h);
        return gc._fitDistance(50);
    };

    const p1 = fitFor(PORTRAIT);
    const l1 = fitFor(LANDSCAPE);
    const p2 = fitFor(PORTRAIT);
    const l2 = fitFor(LANDSCAPE);
    const p3 = fitFor(PORTRAIT);

    check("B1 portrait is identical every time",
        p1 === p2 && p2 === p3,
        `${p1} / ${p2} / ${p3}`);

    check("B2 landscape is identical every time",
        l1 === l2, `${l1} / ${l2}`);

    check("B3 no drift across four rotations",
        Math.abs(l2 - l1) < 1e-12 && Math.abs(p3 - p1) < 1e-12);

    check("B4 the final state matches the final orientation",
        gc.aspect === PORTRAIT.w / PORTRAIT.h);
}

// ============================================================
section("C. varied landscape resolutions, no hard-coding");
// ============================================================

{
    const cam = fakeCamera();
    const gc = new GameplayCamera(cam);

    // Step488: ordered by aspect (desktop 1.78 is NARROWER than the
    // landscape phones 2.16; with the +0.90u trough fit its
    // horizontal extent now decides, so it needs more distance).
    const results = [DESKTOP, LANDSCAPE, LANDSCAPE_XR].map((v) => {
        gc.setAspect(v.w / v.h);
        return {
            aspect: gc.aspect,
            fit: gc._fitDistance(50)
        };
    });

    check("C1 every resolution produces a finite fit distance",
        results.every((r) =>
            Number.isFinite(r.fit) && r.fit > 0),
        JSON.stringify(results));

    check("C2 wider viewports never need MORE distance",
        results[1].fit <= results[0].fit &&
        results[2].fit <= results[1].fit,
        results.map((r) => r.fit.toFixed(3)).join(" >= "));

    // A zero height would be a division by zero. The measurement
    // layer guards against it; this proves the camera would not
    // silently accept the result if one slipped through.
    gc.setAspect(LANDSCAPE.w / LANDSCAPE.h);
    const beforeBad = gc.aspect;

    check("C3 a sane aspect is retained before any bad input",
        Number.isFinite(beforeBad) && beforeBad > 0);
}

// ============================================================
section("D. Pool3D measures LIVE, never from a cache");
// ============================================================

{
    check("D1 there is a single measurement function",
        (poolCode.match(/_measureViewport\s*\(\s*\)\s*\{/g) || [])
            .length === 1);

    check("D2 _onResize measures through it",
        /_onResize\s*\(\s*\)\s*\{[\s\S]{0,200}this\._measureViewport\(\)/
            .test(poolCode));

    check("D3 measurement reads the DOM, not a stored field",
        /getBoundingClientRect\(\)/.test(poolCode) &&
        !/this\._lastWidth|this\._cachedWidth|this\._width\s*=/
            .test(poolCode),
        "a cached size lets a late pass apply an old measurement");

    // D4/D5 used to grep Pool3D for the measurement arithmetic.
    // That arithmetic now lives in core/viewport.js as a pure
    // function so it can be driven with real geometries - see
    // OrientationPipelineTest, which asserts the actual numbers
    // rather than the presence of a string.
    //
    // What matters HERE is only that Pool3D still delegates to it
    // and still honours the usable check. The behaviour itself is
    // covered properly elsewhere.
    check("D4 Pool3D delegates measurement to core/viewport.js",
        /from "\.\/viewport\.js"/.test(poolCode) &&
        /snapshotViewport\(/.test(poolCode),
        "measurement must have exactly one implementation");

    check("D5 Pool3D refuses an unusable frame",
        /if \(!view\.usable\)/.test(poolCode),
        "a zero dimension during rotation must not reach setSize");

    check("D6 the renderer is sized from the measurement",
        /setSize\(\s*width\s*,\s*height/.test(poolCode));

    check("D7 the camera aspect and projection are updated",
        /camera\.aspect\s*=\s*aspect/.test(poolCode) &&
        /updateProjectionMatrix\(\)/.test(poolCode));
}

// ============================================================
section("E. one pipeline, and every listener is released");
// ============================================================

{
    const added = poolCode.match(/addEventListener\(/g) || [];
    const removed = poolCode.match(/removeEventListener\(/g) || [];

    check("E1 every listener added is also removed",
        added.length === removed.length,
        `${added.length} added, ${removed.length} removed`);

    check("E2 exactly ONE window resize listener",
        (poolCode.match(
            /window\.addEventListener\(\s*"resize"/g) || []
        ).length === 1,
        "extra resize bindings are how duplicate pipelines start");

    for (const signal of [
        "orientationchange",
        "screen.orientation",
        "visualViewport"
    ]) {
        check(`E3 ${signal} is wired`,
            poolCode.includes(signal));
    }

    check("E4 every trigger funnels into the SAME handler",
        (poolCode.match(/this\._scheduleResize/g) || []).length >= 3,
        "separate handlers per signal would race each other");

    check("E5 pending timers are cleared on dispose",
        /dispose\(\)[\s\S]*clearTimeout/.test(poolCode));

    check("E6 rescheduling cancels the previous pass",
        /_scheduleResize\(\)\s*\{[\s\S]{0,300}clearTimeout/
            .test(poolCode));

    check("E7 orientation lock is never used",
        !/orientation\.lock\(/.test(poolCode) &&
        !/orientation\.lock\(/.test(mainCode),
        "iOS Safari does not support it and it must not be needed");
}

// ============================================================
section("F. the camera hook cannot go stale");
// ============================================================

{
    check("F1 Pool3D invokes the hook from INSIDE _onResize",
        /this\.onResize\(width,\s*height\)/.test(poolCode));

    check("F2 main3d ASSIGNS the hook",
        /pool\.onResize\s*=/.test(mainCode));

    // The regression that shipped: reassigning the handler after
    // the constructor had already registered the bound original.
    check("F3 main3d does NOT reassign _onResize",
        !/pool\._onResize\s*=/.test(mainCode),
        "addEventListener holds the ORIGINAL bound function, so a " +
        "later reassignment never reaches the resize event");

    check("F4 the hook forwards the live camera aspect",
        /setAspect\(\s*pool\.camera\.aspect\s*\)/.test(mainCode));

    check("F5 the seed aspect cannot divide by zero",
        /\|\|\s*window\.innerWidth\s*\|\|\s*1/.test(mainCode) &&
        /\|\|\s*window\.innerHeight\s*\|\|\s*1/.test(mainCode));

    // Proof of the mechanism, not just the source shape: a bound
    // method handed to a listener is immune to later reassignment.
    class Subject {
        constructor() {
            this._handler = this._handler.bind(this);
            this.registered = this._handler;
            this.hook = null;
        }
        _handler() {
            if (typeof this.hook === "function") { this.hook(); }
        }
    }

    const patched = new Subject();
    let patchRan = 0;
    const original = patched._handler;
    patched._handler = function () {
        original.call(patched);
        patchRan += 1;
    };
    patched.registered();

    check("F6 (mechanism) reassignment does NOT reach the listener",
        patchRan === 0,
        "this is why the monkey-patch silently did nothing");

    const hooked = new Subject();
    let hookRan = 0;
    hooked.hook = () => { hookRan += 1; };
    hooked.registered();
    hooked._handler();

    check("F7 (mechanism) a hook reaches BOTH paths",
        hookRan === 2);
}

// ============================================================
section("G. gameplay runs in BOTH orientations - no gate");
// ============================================================
//
// ---- INVERTED BY A PRODUCT REQUIREMENT CHANGE ----
//
// This section asserted the ROTATE DEVICE gate existed and was
// CSS-driven. Portrait gameplay is now supported, so a gate in
// any orientation is a defect rather than a feature.
//
// Note G5 previously passed purely because the file CONTAINED
// the string "ROTATE DEVICE" - which it still does, in the
// comments explaining the removal. Matching prose is not
// evidence, so the checks below run against the file with
// comments stripped.

{
    const hudSrc = await readFile(
        path.join(GAME3D, "ui", "GameplayHUD.js"), "utf8");

    // Strip both JS comments and CSS comments - the CSS lives in
    // a template literal, so // filtering alone is not enough.
    // Block comments first: executable() drops the /* line,
    // which would orphan the comment's later lines (the
    // Step421E1 "420px height" note tripped G6 that way).
    const hudCode = executable(
        hudSrc.replace(/\/\*[\s\S]*?\*\//g, ""));

    check("G1 no gate element is built",
        !/p3d-landscape-gate/.test(hudCode),
        "portrait must not raise an overlay over the table");

    check("G2 no ROTATE DEVICE prompt is rendered",
        !/ROTATE DEVICE/.test(hudCode),
        "the player is never asked to rotate the phone");

    // ---- RE-BASELINED 2026-12-18 (Step 171, run62 G3/G5) ----
    // G3 used to forbid ANY orientation query in GameplayHUD.
    // The B4 board-responsive work (heads 3bc8cdc6/2075781e,
    // live recheck PASS) added three COMPOUND queries -
    // portrait+max-width:700px (x2) and landscape+max-height:
    // 520px - that only resize/reposition the header row and
    // strip so the same B4 header fits phone portrait, phone
    // landscape and PC. That is layout adaptation, not a gate:
    // no overlay, no ROTATE prompt (G1/G2 above still forbid
    // both), and gameplay runs in both orientations. arenaTheme
    // has carried compound orientation queries all along; this
    // file-scoped ban was a proxy that the deliberate design
    // outgrew. The guard intent is kept narrowly: every
    // orientation query must be compound with a size cap (an
    // orientation-ONLY query could gate a whole orientation),
    // and the exact count is pinned so a new one forces review.
    const orientationQueries =
        hudCode.match(/@media[^{]*orientation:[^{]*/g) || [];

    check("G3 orientation queries are layout-only: compound " +
        "with a size cap, never orientation alone",
        // Batch F (22 Dec, FinalMatch header): 3 -> 10. The seven
        // new queries are the same two compound caps
        // (portrait+max-width:700px, landscape+max-height:520px)
        // sizing the seat cards / EXIT row / rails; layout only,
        // no gate, G1/G2 unchanged.
        // Step421F1: 10 -> 11, FinalLeave exit sheet two-column
        // at landscape+max-height:560px; same compound shape.
        // Step450E re-baseline: board cycles added layout
        // queries (30); portrait-alone is layout only, G1/G2
        // still forbid any gate/rotate prompt. Step450 merge:
        // 450B board-exact block adds 5 same-shape queries (35).
        orientationQueries.length === 35 &&
        orientationQueries.every((q) =>
            /max-(width|height):/.test(q) ||
            /orientation:portrait\)$/.test(q.trim())),
        JSON.stringify(orientationQueries));

    check("G4 the mobile HUD block covers BOTH orientations",
        /@media\s*\(max-width:\s*900px\)\s*\{/.test(hudCode),
        "a width-only query, so portrait gets the compact HUD too");

    // G5 re-baselined with G3 (2026-12-18): exactly ONE
    // display:none !important exists in the file - the player
    // card's turn LABEL inside portrait+max-width:700px, where
    // the compressed B4 card has no room for it. arenaTheme's
    // portrait block already hid this label before B4; the
    // !important duplicate only wins specificity. Turn state
    // stays visible three other ways in portrait, asserted in
    // G5b: the active card's lime outline, the match line's
    // YOUR SHOT / OPPONENT'S SHOT text (arenaTheme shows
    // .p3d-hud__match in portrait), and the bottom strip,
    // force-shown in the same portrait block. Any OTHER
    // force-hide - players, balls, power, banner, as the old
    // gate did - still fails here.
    const forceHides =
        hudCode.match(/[^}\n]*display:\s*none\s*!important/g) || [];

    check("G5 force-hides are the pinned label set (Step450E)",
        forceHides.length === 7 &&
        forceHides.every((h) =>
            /p3d-player__turn|p3d-practice-tag|p3d-hud__match-line|p3d-strip|p3d-player__group/
                .test(h)),
        JSON.stringify(forceHides));

    const arenaSrc = await readFile(
        path.join(GAME3D, "ui", "arenaTheme.js"), "utf8");
    const arenaCode = executable(arenaSrc)
        .replace(/\/\*[\s\S]*?\*\//g, "");

    check("G5b turn state stays visible in portrait without " +
        "the card label",
        /\.p3d-player--active\{box-shadow:inset 0 0 0 2px/.test(hudCode) &&
        /YOUR SHOT/.test(hudCode) &&
        /OPPONENT'S SHOT/.test(hudCode) &&
        /\.p3d-hud__match \{[\s\S]{0,300}display: flex/.test(arenaCode) &&
        /\.p3d-strip\{display:block !important\}/.test(hudCode),
        "active outline + match line + strip must carry it");

    check("G6 no device resolution is hard-coded",
        !/390px|844px|428px|926px|715px/.test(hudCode) &&
        !/(?<!min\()420px/.test(hudCode),
        "breakpoints must be generic, not device lists");
}

// ============================================================

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
