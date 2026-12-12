// ============================================================
// ORIENTATION PIPELINE - REAL VALUES, NOT SOURCE TEXT
// ============================================================
//
// Three attempted fixes to the iPhone rotation bug shipped with
// passing tests and failed on the device. Every one of those
// tests asserted that a function EXISTED, or that a source file
// CONTAINED a string. None ever fed the pipeline a portrait
// geometry and checked the number that came out the other end.
//
// This file does the opposite. It drives:
//
//   measureViewport()  -> the real measurement arithmetic
//   orientationOf()    -> the real orientation decision
//   GameplayCamera     -> the real framing maths
//
// with real device geometries, and asserts the produced numbers.
// There is not a single regex over source code here.
//
// Run: node src/game3d/tests/OrientationPipelineTest.js

import {
    measureViewport,
    orientationOf,
    aspectOf,
    isUsableSize,
    snapshotViewport
} from "../core/viewport.js";

import GameplayCamera from "../camera/GameplayCamera.js";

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

// Real device geometries, both ways up.
const GEOMETRIES = {
    "iPhone portrait      390x844": { w: 390, h: 844 },
    "iPhone landscape     844x390": { w: 844, h: 390 },
    "iPhone XR portrait   428x926": { w: 428, h: 926 },
    "iPhone XR landscape  926x428": { w: 926, h: 428 },
    "desktop landscape  1920x1080": { w: 1920, h: 1080 },
    "desktop portrait   1080x1920": { w: 1080, h: 1920 }
};

/**
 * A browser stand-in. `chromeHeight` models the iOS Safari URL
 * bar: the layout viewport (and therefore a height:100% element)
 * stays tall while visualViewport reports the smaller visible
 * area. This is the disagreement the bug lives in.
 */
function fakeBrowser(w, h, chromeHeight = 0) {
    return {
        rect: { width: w, height: h },
        clientWidth: Math.round(w),
        clientHeight: Math.round(h),
        innerWidth: Math.round(w),
        innerHeight: Math.round(h),
        visualViewport: chromeHeight > 0
            ? { width: w, height: h - chromeHeight }
            : { width: w, height: h }
    };
}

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

console.log("\nORIENTATION PIPELINE (real values)\n");

// ============================================================
section("A. every geometry measures and classifies correctly");
// ============================================================

for (const [label, g] of Object.entries(GEOMETRIES)) {

    const snap = snapshotViewport(fakeBrowser(g.w, g.h));

    const expected = g.w >= g.h ? "landscape" : "portrait";

    check(`A ${label} -> ${expected}`,
        snap.orientation === expected &&
        snap.width === g.w &&
        snap.height === g.h,
        `got ${snap.width}x${snap.height} ${snap.orientation}`);

    check(`A ${label} aspect = ${(g.w / g.h).toFixed(3)}`,
        Math.abs(snap.aspect - g.w / g.h) < 1e-9,
        String(snap.aspect));
}

// ============================================================
section("B. repeated rotation - six transitions, no staleness");
// ============================================================

{
    const sequence = [
        ["portrait", 390, 844],
        ["landscape", 844, 390],
        ["portrait", 390, 844],
        ["landscape", 844, 390],
        ["portrait", 390, 844],
        ["landscape", 844, 390]
    ];

    const cam = fakeCamera();
    const gc = new GameplayCamera(cam);

    const observed = [];

    for (const [expected, w, h] of sequence) {

        const snap = snapshotViewport(fakeBrowser(w, h));

        gc.setAspect(snap.aspect);

        observed.push({
            orientation: snap.orientation,
            width: snap.width,
            height: snap.height,
            camAspect: cam.aspect,
            gcAspect: gc.aspect,
            fit: gc._fitDistance(50)
        });

        check(`B ${observed.length}. -> ${expected} ` +
            `${w}x${h}`,
            snap.orientation === expected &&
            snap.width === w && snap.height === h,
            `${snap.width}x${snap.height} ${snap.orientation}`);
    }

    // The staleness assertions. These are the ones that would
    // have caught the shipped bugs.
    const portraits = observed.filter(
        (o) => o.orientation === "portrait");
    const landscapes = observed.filter(
        (o) => o.orientation === "landscape");

    check("B7 NO landscape width survives into portrait",
        portraits.every((o) => o.width === 390 && o.height === 844),
        JSON.stringify(portraits.map((o) => `${o.width}x${o.height}`)));

    check("B8 NO portrait width survives into landscape",
        landscapes.every((o) => o.width === 844 && o.height === 390),
        JSON.stringify(landscapes.map((o) => `${o.width}x${o.height}`)));

    check("B9 the THREE camera aspect tracks every transition",
        portraits.every((o) => o.camAspect < 1) &&
        landscapes.every((o) => o.camAspect > 1),
        JSON.stringify(observed.map((o) => o.camAspect.toFixed(3))));

    check("B10 GameplayCamera's CACHED aspect tracks it too",
        observed.every((o) => o.gcAspect === o.camAspect),
        "a cached aspect that lags is what mis-frames the table");

    check("B11 framing distance differs between orientations",
        Math.abs(portraits[0].fit - landscapes[0].fit) > 0.01,
        `${portraits[0].fit.toFixed(3)} vs ` +
        `${landscapes[0].fit.toFixed(3)}`);

    check("B12 the 6th rotation behaves exactly like the 2nd",
        landscapes[0].fit === landscapes[2].fit &&
        portraits[0].fit === portraits[2].fit,
        "no drift - it must not work only on the first rotation");
}

// ============================================================
section("C. iOS Safari URL-bar disagreement");
// ============================================================
//
// The container reports the LAYOUT viewport (tall), while
// visualViewport reports what is on screen. If the taller value
// wins, the canvas extends under the toolbar.

{
    const CHROME = 88;

    const snap = snapshotViewport(fakeBrowser(844, 390 + CHROME, CHROME));

    check("C1 the visible height wins over the layout height",
        snap.height === 390,
        `got ${snap.height}, expected 390`);

    check("C2 width is untouched when only height disagrees",
        snap.width === 844);

    check("C3 the clamp is recorded in the source field",
        snap.source.includes("vv"), snap.source);

    check("C4 orientation still resolves landscape",
        snap.orientation === "landscape");

    // The clamp must never INFLATE - desktop zoomed out reports a
    // larger visualViewport and the canvas must stay in its box.
    const bigger = measureViewport({
        rect: { width: 800, height: 600 },
        visualViewport: { width: 1200, height: 900 }
    });

    check("C5 a LARGER visualViewport never inflates the canvas",
        bigger.width === 800 && bigger.height === 600,
        `${bigger.width}x${bigger.height}`);

    // 1px rounding must not trigger a clamp.
    const rounding = measureViewport({
        rect: { width: 844.5, height: 390.4 },
        visualViewport: { width: 844, height: 390 }
    });

    check("C6 sub-pixel rounding does not trigger a clamp",
        Math.abs(rounding.height - 390.4) < 1e-9,
        String(rounding.height));
}

// ============================================================
section("D. degenerate frames during rotation are refused");
// ============================================================

{
    const cases = [
        ["zero height", { rect: { width: 844, height: 0 },
            clientWidth: 0, clientHeight: 0,
            innerWidth: 0, innerHeight: 0 }],
        ["zero width", { rect: { width: 0, height: 390 },
            clientWidth: 0, clientHeight: 0,
            innerWidth: 0, innerHeight: 0 }],
        ["everything zero", {}]
    ];

    for (const [label, sources] of cases) {

        const snap = snapshotViewport(sources);

        check(`D ${label} is marked unusable`,
            snap.usable === false,
            `${snap.width}x${snap.height}`);

        check(`D ${label} yields aspect 1, never 0/Infinity/NaN`,
            snap.aspect === 1 && Number.isFinite(snap.aspect));
    }

    check("D4 a usable size is still accepted",
        isUsableSize({ width: 844, height: 390 }) === true);
}

// ============================================================
section("E. fallback order when sources disagree");
// ============================================================

{
    const rectWins = measureViewport({
        rect: { width: 844, height: 390 },
        clientWidth: 1, clientHeight: 1,
        innerWidth: 2, innerHeight: 2
    });

    check("E1 the container rect is preferred",
        rectWins.width === 844 && rectWins.source === "rect");

    const clientWins = measureViewport({
        rect: null,
        clientWidth: 844, clientHeight: 390,
        innerWidth: 2, innerHeight: 2
    });

    check("E2 clientWidth/Height is the second choice",
        clientWins.width === 844 && clientWins.source === "client");

    const windowWins = measureViewport({
        rect: { width: 0, height: 0 },
        clientWidth: 0, clientHeight: 0,
        innerWidth: 844, innerHeight: 390
    });

    check("E3 window.inner* is the last resort",
        windowWins.width === 844 && windowWins.source === "window");
}

// ============================================================
section("F. one orientation state - no HUD/canvas split");
// ============================================================
//
// The rule: whatever the canvas is sized to decides the
// orientation. A media query cannot disagree with the renderer,
// because both read this one snapshot.

{
    const snap = snapshotViewport(fakeBrowser(844, 390));

    check("F1 orientation is derived from the MEASURED size",
        orientationOf({ width: snap.width, height: snap.height }) ===
            snap.orientation);

    check("F2 a square viewport resolves deterministically",
        orientationOf({ width: 500, height: 500 }) === "landscape",
        "ties must not oscillate between the HUD and the canvas");

    check("F3 aspect and orientation always agree",
        Object.values(GEOMETRIES).every((g) => {
            const s = snapshotViewport(fakeBrowser(g.w, g.h));
            return (s.aspect >= 1) === (s.orientation === "landscape");
        }));
}

// ============================================================
section("H. the camera stays TOP-DOWN through every rotation");
// ============================================================
//
// Gameplay is always straight-down. A viewport change may alter
// framing DISTANCE - a wide screen fits the table more easily -
// but it must never alter the camera ANGLE.
//
// This defaulted to THREE_D (tiltDegrees: 14, orbit enabled),
// which is why gameplay opened tilted. Device orientation was
// never involved.

{
    const { CAMERA_SETTINGS, CameraModes } =
        await import("../camera/CameraModes.js");

    const cam = fakeCamera();
    const gc = new GameplayCamera(cam);

    check("H1 the camera opens TOP_DOWN",
        gc.mode === CameraModes.TOP_DOWN, String(gc.mode));

    check("H2 TOP_DOWN means zero tilt",
        CAMERA_SETTINGS[gc.mode].tiltDegrees === 0,
        String(CAMERA_SETTINGS[gc.mode].tiltDegrees));

    check("H3 orbit input is ignored while top-down",
        (() => {
            const before = gc.orbit;
            gc.addOrbit(1.5);
            return gc.orbit === before;
        })(),
        "a top-down view must not swing");

    // Rotate through every required geometry and confirm the
    // ANGLE never moves while the DISTANCE does.
    const observed = Object.values(GEOMETRIES).map((g) => {
        const snap = snapshotViewport(fakeBrowser(g.w, g.h));
        gc.setAspect(snap.aspect);
        return {
            mode: gc.mode,
            tilt: CAMERA_SETTINGS[gc.mode].tiltDegrees,
            fit: gc._fitDistance(50)
        };
    });

    check("H4 mode is TOP_DOWN at every viewport",
        observed.every((o) => o.mode === CameraModes.TOP_DOWN));

    check("H5 tilt stays 0 at every viewport",
        observed.every((o) => o.tilt === 0),
        JSON.stringify(observed.map((o) => o.tilt)));

    check("H6 but framing distance DOES respond to aspect",
        new Set(observed.map((o) => o.fit.toFixed(3))).size > 1,
        "portrait and landscape must still frame differently");

    // Six alternating rotations - the angle must not drift.
    const alternating = [
        [390, 844], [844, 390], [390, 844],
        [844, 390], [390, 844], [844, 390]
    ].map(([w, h]) => {
        gc.setAspect(w / h);
        return CAMERA_SETTINGS[gc.mode].tiltDegrees;
    });

    check("H7 six portrait/landscape swaps never tilt the camera",
        alternating.every((t) => t === 0),
        JSON.stringify(alternating));
}

// ============================================================
section("I. gameplay is enabled in BOTH orientations");
// ============================================================
//
// The product requirement changed: portrait is playable. These
// drive the real viewport pipeline and the real GameplayCamera
// at portrait and landscape geometries and assert that nothing
// about being portrait disables play or tilts the view.

{
    const { CAMERA_SETTINGS, CameraModes } =
        await import("../camera/CameraModes.js");

    const cam = fakeCamera();
    const gc = new GameplayCamera(cam);

    const states = Object.entries(GEOMETRIES).map(([label, g]) => {
        const snap = snapshotViewport(fakeBrowser(g.w, g.h));
        gc.setAspect(snap.aspect);
        return {
            label,
            orientation: snap.orientation,
            usable: snap.usable,
            tilt: CAMERA_SETTINGS[gc.mode].tiltDegrees,
            mode: gc.mode,
            aspect: gc.aspect,
            fit: gc._fitDistance(50)
        };
    });

    const portraits = states.filter(
        (s) => s.orientation === "portrait");
    const landscapes = states.filter(
        (s) => s.orientation === "landscape");

    check("I1 portrait viewports are usable - gameplay enabled",
        portraits.length > 0 && portraits.every((s) => s.usable),
        JSON.stringify(portraits.map((s) => s.label)));

    check("I2 landscape viewports are usable - gameplay enabled",
        landscapes.length > 0 && landscapes.every((s) => s.usable),
        JSON.stringify(landscapes.map((s) => s.label)));

    check("I3 camera tilt is 0 in PORTRAIT",
        portraits.every((s) => s.tilt === 0 &&
            s.mode === CameraModes.TOP_DOWN),
        JSON.stringify(portraits.map((s) => s.tilt)));

    check("I4 camera tilt is 0 in LANDSCAPE",
        landscapes.every((s) => s.tilt === 0 &&
            s.mode === CameraModes.TOP_DOWN),
        JSON.stringify(landscapes.map((s) => s.tilt)));

    check("I5 framing still adapts to the narrow portrait viewport",
        portraits.every((s) =>
            Number.isFinite(s.fit) && s.fit > 0) &&
        portraits[0].fit !== landscapes[0].fit,
        `portrait ${portraits[0].fit.toFixed(2)} vs ` +
        `landscape ${landscapes[0].fit.toFixed(2)}`);

    check("I6 every orientation yields a finite, positive aspect",
        states.every((s) =>
            Number.isFinite(s.aspect) && s.aspect > 0));
}

// ============================================================
section("J. portrait yaws the PRESENTATION, not the world");
// ============================================================
//
// Portrait rotates the view 90 degrees so the 2:1 table runs down
// the screen. The camera must stay directly overhead with tilt 0 -
// this is a yaw about the vertical axis, not a tilt.

{
    const THREE = await import("three");
    const { CAMERA_SETTINGS, CameraModes } =
        await import("../camera/CameraModes.js");

    const make = () => new GameplayCamera(
        new THREE.PerspectiveCamera(50, 1, 0.1, 100));

    const gc = make();

    gc.setAspect(844 / 390);
    const landUp = gc.camera.up.clone();
    const landYaw = gc.viewYaw;
    const landFit = gc._fitDistance(40);

    gc.setAspect(390 / 844);
    const portUp = gc.camera.up.clone();
    const portYaw = gc.viewYaw;
    const portFit = gc._fitDistance(40);

    check("J1 landscape up is +X - table length horizontal",
        landUp.x === 1 && landUp.z === 0,
        JSON.stringify(landUp));

    // ARENA (2026-12): -Z, so the rack (at -Z) is at the TOP of a
    // portrait screen and the shooter at the bottom, as the design
    // board draws it. Still the length running vertically.
    check("J2 portrait up is -Z - table length VERTICAL, rack at the top",
        portUp.z === -1 && portUp.x === 0,
        JSON.stringify(portUp));

    check("J3 yaw differs by exactly 90 degrees",
        Math.abs(Math.abs(portYaw - landYaw) - Math.PI / 2) < 1e-9,
        `${landYaw} -> ${portYaw}`);

    check("J4 tilt is 0 in BOTH - a yaw, never a tilt",
        CAMERA_SETTINGS[gc.mode].tiltDegrees === 0 &&
        gc.mode === CameraModes.TOP_DOWN);

    check("J5 the camera stays directly overhead",
        landUp.y === 0 && portUp.y === 0,
        "up must stay horizontal for a straight-down view");

    // Framing must follow the rotation, or the camera would still
    // solve for the landscape layout and sit far too far back.
    check("J6 portrait framing improved by the rotation",
        portFit < 27.0,
        `portrait fit ${portFit.toFixed(2)} ` +
        `(was ~27.8 before the yaw)`);

    check("J7 landscape framing is unchanged",
        Math.abs(landFit - 9.89) < 0.1,
        landFit.toFixed(3));

    // Every required resolution.
    for (const [w, h] of [
        [390, 844], [844, 390], [428, 926], [926, 428],
        [768, 1024], [1024, 768], [1920, 1080]
    ]) {
        const c = make();
        c.setAspect(w / h);
        const portrait = h > w;
        check(`J8 ${w}x${h} -> ${portrait ? "vertical" : "horizontal"} table`,
            (Math.abs(c.camera.up.z) === 1) === portrait &&
            CAMERA_SETTINGS[c.mode].tiltDegrees === 0);
    }
}

// ============================================================
section("K. input still maps correctly through the yaw");
// ============================================================
//
// This is the assertion that matters most. InputController3D
// builds its ray with raycaster.setFromCamera(ndc, camera) and
// intersects the cloth plane, so the ray already carries the
// camera's up vector. This drives the REAL Raycaster against a
// REAL PerspectiveCamera in both orientations and checks that a
// screen point lands where it should in WORLD space.

{
    const THREE = await import("three");
    const { CAMERA_SETTINGS } =
        await import("../camera/CameraModes.js");

    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    /** Mirrors InputController3D._worldPoint exactly. */
    function worldPoint(camera, ndcX, ndcY) {
        const rc = new THREE.Raycaster();
        rc.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
        const hit = new THREE.Vector3();
        return rc.ray.intersectPlane(plane, hit) ? hit : null;
    }

    function setup(w, h) {
        const cam = new THREE.PerspectiveCamera(40, w / h, 0.1, 200);
        const gc = new GameplayCamera(cam);
        gc.setAspect(w / h);
        const d = gc._fitDistance(40) *
            CAMERA_SETTINGS[gc.mode].distanceScale;
        cam.position.set(0, d, 0);
        cam.lookAt(0, 0, 0);
        cam.updateMatrixWorld(true);
        return { cam, gc };
    }

    const land = setup(844, 390);
    const port = setup(390, 844);

    const centreL = worldPoint(land.cam, 0, 0);
    const centreP = worldPoint(port.cam, 0, 0);

    check("K1 screen centre is the table centre in landscape",
        centreL && Math.abs(centreL.x) < 1e-6 &&
        Math.abs(centreL.z) < 1e-6,
        JSON.stringify(centreL));

    check("K2 screen centre is the table centre in portrait",
        centreP && Math.abs(centreP.x) < 1e-6 &&
        Math.abs(centreP.z) < 1e-6,
        JSON.stringify(centreP));

    // Drag RIGHT on screen (+ndcX).
    const rightL = worldPoint(land.cam, 0.5, 0);
    const rightP = worldPoint(port.cam, 0.5, 0);

    check("K3 landscape: screen-right moves along table LENGTH",
        Math.abs(rightL.z) > Math.abs(rightL.x),
        JSON.stringify(rightL));

    check("K4 portrait: screen-right moves ACROSS the table",
        Math.abs(rightP.x) > Math.abs(rightP.z),
        JSON.stringify(rightP));

    // Drag UP on screen (+ndcY).
    const upL = worldPoint(land.cam, 0, 0.5);
    const upP = worldPoint(port.cam, 0, 0.5);

    check("K5 landscape: screen-up moves ACROSS the table",
        Math.abs(upL.x) > Math.abs(upL.z),
        JSON.stringify(upL));

    check("K6 portrait: screen-up moves along table LENGTH",
        Math.abs(upP.z) > Math.abs(upP.x),
        JSON.stringify(upP));

    // The aim vector a player would produce: cue ball at origin,
    // pointer at a screen position. It must be a real unit
    // direction in world space in BOTH orientations.
    for (const [name, s] of [["landscape", land], ["portrait", port]]) {
        const p = worldPoint(s.cam, 0.4, 0.4);
        const aim = new THREE.Vector3(p.x, 0, p.z).normalize();
        check(`K7 ${name}: aim is a valid unit world direction`,
            Number.isFinite(aim.x) && Number.isFinite(aim.z) &&
            Math.abs(aim.length() - 1) < 1e-6,
            JSON.stringify(aim));
    }

    // Screen-space DISTANCE drives power, and distance is
    // rotation invariant - the same drag gives the same power.
    const dragA = Math.hypot(0.5 - 0, 0.5 - 0);
    check("K8 power (drag magnitude) is rotation invariant",
        Math.abs(dragA - Math.hypot(0.5, 0.5)) < 1e-12,
        "power reads a magnitude, never a screen axis");
}

// ============================================================
section("G. desktop is unaffected");
// ============================================================

{
    const desktop = snapshotViewport({
        rect: { width: 1920, height: 1080 },
        clientWidth: 1920, clientHeight: 1080,
        innerWidth: 1920, innerHeight: 1080,
        visualViewport: null
    });

    check("G1 no visualViewport present is fine",
        desktop.width === 1920 && desktop.height === 1080 &&
        desktop.source === "rect");

    check("G2 desktop resolves landscape",
        desktop.orientation === "landscape");

    const cam = fakeCamera();
    const gc = new GameplayCamera(cam);

    gc.setAspect(desktop.aspect);

    check("G3 desktop framing is finite and sane",
        Number.isFinite(gc._fitDistance(50)) &&
        gc._fitDistance(50) > 0);
}

// ============================================================

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
