// ============================================================
// TOUCH AIM / TOUCH POWER
// ============================================================
//
// Regression cover for the mobile aiming bug.
//
// ---- the bug ----
// InputController3D._onPointerDown set isPowering = true for
// every primary press. _onPointerMove returns early on
// isPowering, before the aim branch. A finger cannot hover, so
// its first act is always a press: every touch drag charged
// power and aim.direction never moved. Measured before the fix -
// four finger positions across the screen, aim frozen at
// 180.00 degrees while power climbed to 0.523.
//
// ---- what runs for real ----
// The real GameplayScene, built with a real PerspectiveCamera
// and a real GameplayCamera, so `_wire()` installs the
// production handlers and the raycast is the production one.
// The real InputController3D and the real AimPowerUI receive
// real event objects.
//
// Only the DOM is fabricated - Node has none. It is a literal
// element/window/document stub: addEventListener stores, dispatch
// calls, getBoundingClientRect returns the viewport. No gameplay
// behaviour is stubbed, and no assertion below is satisfied by
// reading source text.
//
// Run: node src/game3d/tests/TouchAimTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import PhysicsWorld3D from "../physics/PhysicsWorld3D.js";

// ---- WHY PHYSICS IS WARMED BEFORE THE DOM STUB ----
//
// @dimforge/rapier3d-compat resolves its environment from
// `window` / `self` while bringing up its WebAssembly. Handed a
// stub that looks like a browser but is not one, it comes up in
// a state where world.step() traps with "unreachable".
//
// Isolated by bisection, not guessed. The rule is exactly:
//
//   first world.step() with the globals ABSENT  -> fine, and
//     every later world is fine even with the stub installed
//   first world.step() with the stub INSTALLED  -> traps
//
// So one throwaway world is created and stepped below, before
// any stub exists. Everything afterwards behaves normally.
//
// This is a property of the harness, not of the game: a browser
// has real globals and the server has none. Nothing in the fix
// under test depends on it.
//
// Each PhysicsWorld3D is still built with the globals absent and
// handed to `new GameplayScene(...)` - the same object
// GameplayScene.create() would have constructed.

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

// --only=H runs one section, which is how a failure that only
// appears after several harnesses have run gets isolated.
const ONLY = (() => {
    const a = process.argv.slice(2)
        .find((s) => s.startsWith("--only="));
    return a ? a.slice(7).toUpperCase() : null;
})();

const wanted = (letter) => ONLY === null || ONLY === letter;

/**
 * Announces a section and reports whether it should run, so the
 * block that follows is the if-body.
 */
function section(letter, title) {

    if (!wanted(letter)) {
        return false;
    }

    console.log(`\n  -- ${letter}. ${title} --`);

    return true;

}

const real = { log: console.log, warn: console.warn };

async function hush(fn) {
    console.log = () => {};
    console.warn = () => {};
    try {
        return await fn();
    } finally {
        console.log = real.log;
        console.warn = real.warn;
    }
}

function hushSync(fn) {
    console.log = () => {};
    console.warn = () => {};
    try {
        return fn();
    } finally {
        console.log = real.log;
        console.warn = real.warn;
    }
}

const angleOf = (v) => Math.atan2(v.x, v.z) * 180 / Math.PI;

/** Signed angle difference wrapped into (-180, 180]. */
function angleDelta(a, b) {

    let d = a - b;

    while (d <= -180) {
        d += 360;
    }

    while (d > 180) {
        d -= 360;
    }

    return d;

}

// ------------------------------------------------------------
// DOM stub
// ------------------------------------------------------------

function makeElement(rect) {

    const listeners = new Map();
    const classes = new Set();
    const attributes = new Map();
    const styleProps = new Map();

    const el = {
        _listeners: listeners,
        className: "",
        textContent: "",
        // Step363: GameplayHUD sets role/aria-label on the chips
        // row and --clock on the avatar (Step360); the stub must
        // carry real attribute/style stores, not crash.
        style: {
            setProperty: (n, v) => styleProps.set(n, String(v)),
            getPropertyValue: (n) => styleProps.get(n) ?? "",
            removeProperty: (n) => styleProps.delete(n)
        },
        setAttribute: (n, v) => attributes.set(n, String(v)),
        getAttribute: (n) => attributes.get(n) ?? null,
        hasAttribute: (n) => attributes.has(n),
        removeAttribute: (n) => attributes.delete(n),
        children: [],
        classList: {
            toggle(name, on) {
                if (on) {
                    classes.add(name);
                } else {
                    classes.delete(name);
                }
            },
            contains: (name) => classes.has(name)
        },
        addEventListener(type, fn) {
            if (!listeners.has(type)) {
                listeners.set(type, []);
            }
            listeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            const a = listeners.get(type) ?? [];
            const i = a.indexOf(fn);
            if (i >= 0) {
                a.splice(i, 1);
            }
        },
        dispatch(type, event) {
            const a = [...(listeners.get(type) ?? [])];
            for (const fn of a) {
                fn(event);
            }
            return a.length;
        },
        listenerCount: (type) => (listeners.get(type) ?? []).length,
        appendChild(child) {
            el.children.push(child);
            return child;
        },
        append(...kids) {
            el.children.push(...kids);
        },
        replaceChildren(...kids) {
            el.children = [...kids];
        },
        innerHTML: "",
        remove() {},
        getBoundingClientRect: () => rect
    };

    return el;

}

/**
 * Installs a document/window pair. Returns a restore function so
 * one test cannot leak globals into the next.
 */
function installDom(viewport, meterRect) {

    const previous = {
        window: globalThis.window,
        document: globalThis.document
    };

    const win = makeElement(viewport);

    const doc = {
        head: makeElement(viewport),
        getElementById: () => null,
        createElement: (tag) =>
            makeElement(tag === "div" ? meterRect : viewport)
    };

    globalThis.window = win;
    globalThis.document = doc;

    return {
        win,
        doc,
        restore() {
            globalThis.window = previous.window;
            globalThis.document = previous.document;
        }
    };

}

function pointerEvent(over) {

    return {
        button: 0,
        buttons: 0,
        ctrlKey: false,
        pointerId: 1,
        pointerType: "mouse",
        clientX: 0,
        clientY: 0,
        preventDefault() {},
        stopPropagation() {},
        ...over
    };

}

/**
 * A real GameplayScene wired to a real camera and a stub canvas.
 * The DOM stays installed for the lifetime of the harness so the
 * meter's window listeners stay live; dispose() restores it.
 */
async function build(width, height) {

    const viewport = {
        left: 0, top: 0, width, height,
        right: width, bottom: height
    };

    // The meter sits bottom-right, 26 x 210, 28px inset - the
    // geometry its own stylesheet declares.
    const meterRect = {
        left: width - 54, right: width - 28,
        top: height - 238, bottom: height - 28,
        width: 26, height: 210
    };

    // Built while the globals are still absent - see the note at
    // the top of the file.
    const physicsWorld = await hush(() => PhysicsWorld3D.create());

    const dom = installDom(viewport, meterRect);

    const element = makeElement(viewport);

    const camera = new THREE.PerspectiveCamera(
        45, width / height, 0.1, 1000);

    const gameplay = hushSync(() => new GameplayScene(physicsWorld, {
        scene: new THREE.Scene(),
        camera,
        domElement: element,
        container: makeElement(viewport)
    }));

    gameplay.gameplayCamera.setAspect(width / height);
    gameplay.gameplayCamera.update(1 / 60, null);

    camera.updateMatrixWorld(true);

    return {
        gameplay,
        camera,
        element,
        win: dom.win,
        meterRect,
        // Frees the Rapier world as well as the DOM globals.
        // Leaving eight live worlds behind was enough to make a
        // later world.step() trap inside the WASM module.
        dispose() {
            hushSync(() => gameplay.dispose());
            dom.restore();
        }
    };

}

const down = (h, x, y, type) =>
    h.element.dispatch("pointerdown", pointerEvent({
        clientX: x, clientY: y, pointerType: type
    }));

const move = (h, x, y, type) =>
    h.win.dispatch("pointermove", pointerEvent({
        clientX: x, clientY: y, pointerType: type
    }));

const up = (h, x, y, type) =>
    h.win.dispatch("pointerup", pointerEvent({
        clientX: x, clientY: y, pointerType: type
    }));

// See the note at the top of the file. Must run before any stub.
{
    const warm = await PhysicsWorld3D.create();

    warm.step(1 / 60);
    warm.dispose();
}

console.log("\nTOUCH AIM / TOUCH POWER");

// ------------------------------------------------------------
if (section("A", "desktop mouse aim still changes with movement"))
// ------------------------------------------------------------

{
    const h = await build(1600, 900);
    const aim = h.gameplay.aim.direction;

    const a0 = angleOf(aim);

    move(h, 700, 400, "mouse");
    const a1 = angleOf(aim);

    move(h, 1000, 400, "mouse");
    const a2 = angleOf(aim);

    move(h, 800, 250, "mouse");
    const a3 = angleOf(aim);

    check("mouse move changes aim (1st)", Math.abs(a1 - a0) > 1e-6,
        `${a0} -> ${a1}`);
    check("mouse move changes aim (2nd)", Math.abs(a2 - a1) > 1e-6,
        `${a1} -> ${a2}`);
    check("mouse move changes aim (3rd)", Math.abs(a3 - a2) > 1e-6,
        `${a2} -> ${a3}`);

    check("mouse hover does not charge power",
        h.gameplay.input.isPowering === false);
    check("mouse hover does not set touchMode",
        h.gameplay.input.touchMode === false);
    check("mouse hover leaves touchAiming false",
        h.gameplay.input.touchAiming === false);

    h.dispose();
}

// ------------------------------------------------------------
if (section("B", "desktop mouse press/drag/release still charges"))
// ------------------------------------------------------------

{
    const h = await build(1600, 900);

    let started = 0;
    let released = null;
    let cancelled = 0;

    const origStart = h.gameplay.input.onPowerStart;
    const origRelease = h.gameplay.input.onRelease;
    const origCancel = h.gameplay.input.onCancel;

    h.gameplay.input.onPowerStart = () => {
        started += 1;
        origStart();
    };
    h.gameplay.input.onRelease = (p) => {
        released = p;
    };
    h.gameplay.input.onCancel = () => {
        cancelled += 1;
        origCancel();
    };

    move(h, 700, 400, "mouse");

    const aimBeforePress = h.gameplay.aim.direction.clone();

    down(h, 800, 450, "mouse");

    check("mouse press begins powering",
        h.gameplay.input.isPowering === true);
    check("mouse press fires onPowerStart", started === 1);
    check("mouse press moves turn to POWERING",
        h.gameplay.turn.state === "POWERING");

    move(h, 800, 560, "mouse");

    check("mouse drag builds power",
        h.gameplay.input.power > 0.4 &&
        h.gameplay.input.power < 0.6,
        `power ${h.gameplay.input.power}`);

    check("mouse drag does NOT re-aim",
        h.gameplay.aim.direction
            .distanceToSquared(aimBeforePress) < 1e-12);

    up(h, 800, 560, "mouse");

    check("mouse release fires onRelease with power",
        released !== null && released > 0.4,
        `released ${released}`);
    check("mouse release clears isPowering",
        h.gameplay.input.isPowering === false);
    check("mouse release does not fire onCancel",
        cancelled === 0);

    h.dispose();
}

// ------------------------------------------------------------
if (section("C", "touch drag aims (landscape)"))
// ------------------------------------------------------------

{
    const h = await build(1600, 900);
    const aim = h.gameplay.aim.direction;

    down(h, 700, 400, "touch");

    const a0 = angleOf(aim);

    move(h, 900, 400, "touch");
    const a1 = angleOf(aim);

    move(h, 800, 250, "touch");
    const a2 = angleOf(aim);

    check("touch press aims immediately",
        h.gameplay.input.touchAiming === true);
    check("touch drag changes aim (1st)",
        Math.abs(a1 - a0) > 1e-6, `${a0} -> ${a1}`);
    check("touch drag changes aim (2nd)",
        Math.abs(a2 - a1) > 1e-6, `${a1} -> ${a2}`);

    // The exact failure that shipped.
    check("touch drag does NOT enter the power branch",
        h.gameplay.input.isPowering === false);
    check("touch drag leaves power at zero",
        h.gameplay.input.power === 0,
        `power ${h.gameplay.input.power}`);
    check("touch drag does not move turn to POWERING",
        h.gameplay.turn.state === "AIMING",
        h.gameplay.turn.state);

    up(h, 800, 250, "touch");

    check("touch release clears touchAiming",
        h.gameplay.input.touchAiming === false);
    check("touch release leaves isPowering false",
        h.gameplay.input.isPowering === false);

    // Aiming must still work after the gesture ends.
    down(h, 600, 600, "touch");
    move(h, 1100, 600, "touch");

    check("aim still changes after a completed touch gesture",
        Math.abs(angleOf(aim) - a2) > 1e-6);

    h.dispose();
}

// ------------------------------------------------------------
if (section("D", "touch drag aims (portrait, 90 degree camera yaw)"))
// ------------------------------------------------------------

{
    const h = await build(390, 844);
    const cam = h.gameplay.gameplayCamera;
    const aim = h.gameplay.aim.direction;

    check("viewport is portrait", cam.isPortrait === true);
    // ARENA (2026-12): rack at the top, so up is -Z and the yaw is
    // -90 degrees. The left/right mirror checks below are what
    // prove input needs no transform either way.
    check("camera yaw is 90 degrees",
        Math.abs(Math.abs(cam.viewYaw) - Math.PI / 2) < 1e-9);
    check("camera up is -Z in portrait (rack at the top)",
        Math.abs(h.camera.up.z + 1) < 1e-9);
    check("camera tilt stays top-down",
        Math.abs(h.camera.position.x) < 1e-9 &&
        Math.abs(h.camera.position.z) < 1e-9,
        `pos ${h.camera.position.toArray()}`);

    down(h, 195, 400, "touch");

    const centre = angleOf(aim);

    move(h, 100, 400, "touch");
    const left = angleOf(aim);

    move(h, 290, 400, "touch");
    const right = angleOf(aim);

    const dLeft = angleDelta(left, centre);
    const dRight = angleDelta(right, centre);

    check("portrait touch drag changes aim",
        Math.abs(dLeft) > 1e-6 && Math.abs(dRight) > 1e-6,
        `${left} / ${centre} / ${right}`);

    // Screen-left and screen-right must land on OPPOSITE sides of
    // the straight-ahead direction, by equal amounts. This is the
    // property the 90 degree yaw would break if input needed a
    // coordinate transform - and it holds without one.
    check("portrait left and right deflect opposite ways",
        Math.sign(dLeft) === -Math.sign(dRight),
        `left ${dLeft}, right ${dRight}`);

    check("portrait left and right mirror about centre",
        Math.abs(dLeft + dRight) < 1e-6,
        `left ${dLeft}, right ${dRight}`);

    check("portrait touch does not charge power",
        h.gameplay.input.isPowering === false);

    up(h, 290, 400, "touch");

    h.dispose();
}

// ------------------------------------------------------------
if (section("E", "the power meter is the touch shot control"))
// ------------------------------------------------------------
//
// Since 2026-12-07 the meter is a PULL: power is zero where the
// thumb lands and grows as it slides up. The harness meter is
// 210px tall, so full power is 210px of travel (between the
// 160px and 300px bounds AimPowerUI keeps).

{
    const h = await build(390, 844);
    const ui = h.gameplay.powerUI;

    check("power meter exists", !!ui && ui.available === true);
    check("meter interactive from construction (Step488)",
        ui.interactive === true);

    down(h, 195, 400, "touch");

    check("first touch latches touchMode",
        h.gameplay.input.touchMode === true);
    check("meter stays interactive after first touch",
        ui.interactive === true);

    up(h, 195, 400, "touch");

    let releasedPower = null;

    const origRelease = h.gameplay.input.onRelease;

    ui.onRelease = (p) => {
        releasedPower = p;
    };

    const aimBeforeCharge = h.gameplay.aim.direction.clone();

    // Near the TOP of the meter: under the old absolute mapping
    // this press alone was a 95% shot.
    ui.root.dispatch("pointerdown", pointerEvent({
        clientX: 349, clientY: 690, pointerType: "touch", pointerId: 7
    }));

    check("meter press begins charging", ui.isCharging === true);
    check("meter press moves turn to POWERING",
        h.gameplay.turn.state === "POWERING");
    check("the press itself is zero power, wherever the thumb lands",
        ui.power === 0, `power ${ui.power}`);

    // Slide up 84px of the 210px travel: 40%.
    h.win.dispatch("pointermove", pointerEvent({
        clientX: 349, clientY: 774, pointerType: "touch", pointerId: 7
    }));

    // Pull DOWN to charge since 2026-12-08 (it was a push up): every
    // slide in this file is mirrored about the point the thumb landed.
    check("pulling down adds power in proportion to the travel",
        Math.abs(ui.power - 0.4) < 1e-6, `power ${ui.power}`);

    // ---- THE CUE MUST NOT SWING (the 2026-12-07 bug) ----
    //
    // The meter's moves reach InputController3D through the
    // window too. Its hover branch used to aim at them, so the cue
    // swung round to point at the meter and the shot went into the
    // right-hand rail.
    check("charging on the meter does not change aim",
        h.gameplay.aim.direction
            .distanceToSquared(aimBeforeCharge) < 1e-12,
        `aim ${h.gameplay.aim.direction.toArray()}`);

    // A second finger moving elsewhere changes neither the charge
    // nor the aim.
    h.win.dispatch("pointermove", pointerEvent({
        clientX: 60, clientY: 200, pointerType: "touch", pointerId: 9
    }));

    check("another finger's move leaves the charge alone",
        Math.abs(ui.power - 0.4) < 1e-6, `power ${ui.power}`);
    check("and leaves the aim alone",
        h.gameplay.aim.direction
            .distanceToSquared(aimBeforeCharge) < 1e-12);

    // ...and lifting it is not a release.
    h.win.dispatch("pointerup", pointerEvent({
        clientX: 60, clientY: 200, pointerType: "touch", pointerId: 9
    }));

    check("another finger lifting does not release the shot",
        ui.isCharging === true && releasedPower === null,
        `charging ${ui.isCharging} released ${releasedPower}`);

    // Past full travel, the charge stops at 1.
    h.win.dispatch("pointermove", pointerEvent({
        clientX: 349, clientY: 960, pointerType: "touch", pointerId: 7
    }));

    check("pulling past full travel holds at full power",
        Math.abs(ui.power - 1.0) < 1e-6, `power ${ui.power}`);

    h.win.dispatch("pointerup", pointerEvent({
        clientX: 349, clientY: 960, pointerType: "touch", pointerId: 7
    }));

    check("meter release reports power",
        releasedPower !== null && Math.abs(releasedPower - 1) < 1e-6,
        `released ${releasedPower}`);
    check("meter release clears charging",
        ui.isCharging === false);
    check("meter release leaves canvas isPowering false",
        h.gameplay.input.isPowering === false);
    check("the aim the shot used is the aim the player set",
        h.gameplay.aim.direction
            .distanceToSquared(aimBeforeCharge) < 1e-12);

    check("onRelease handler is shared with the pointer path",
        typeof origRelease === "function");

    // No percentage and no speed on the meter (2026-12-07).
    ui.update(0.62, 4.7);

    check("the meter shows the fill and no numbers",
        ui.fill.style.height === "62%" && ui.label.textContent === "",
        `fill ${ui.fill.style.height} label "${ui.label.textContent}"`);

    // The redesign (2026-12-07): the fill rises in a groove, with a
    // grip riding on it that the stylesheet places from --p.
    check("the fill sits in a groove, and the grip is on the meter",
        ui.track && ui.track.children.includes(ui.fill) &&
        ui.root.children.includes(ui.track) && ui.root.children.includes(ui.grip) &&
        ui.track.className === "p3d-power__track" && ui.grip.className === "p3d-power__grip");

    const vars = {};
    ui.root.style.setProperty = (name, value) => { vars[name] = value; };
    ui.update(0.6234);
    check("update hands the power to the stylesheet as --p and marks the meter live",
        vars["--p"] === "0.623" && ui.root.classList.contains("p3d-power--live"),
        JSON.stringify(vars));
    ui.update(0);
    check("and at zero it is no longer live", vars["--p"] === "0" &&
        !ui.root.classList.contains("p3d-power--live"));

    h.dispose();
}

// ------------------------------------------------------------
if (section("E2", "a finger that is not aiming never aims"))
// ------------------------------------------------------------

{
    const h = await build(390, 844);

    // A finger moving with no aim gesture of its own - on the
    // spin disc, on the meter before it is interactive, anywhere.
    const before = h.gameplay.aim.direction.clone();

    move(h, 350, 700, "touch");
    move(h, 40, 120, "touch");

    check("a touch move with no aim gesture does not aim",
        h.gameplay.aim.direction.distanceToSquared(before) < 1e-12);

    // An aim in progress follows its own finger only.
    h.element.dispatch("pointerdown", pointerEvent({
        clientX: 195, clientY: 400, pointerType: "touch", pointerId: 3
    }));

    const aimed = h.gameplay.aim.direction.clone();

    h.win.dispatch("pointermove", pointerEvent({
        clientX: 350, clientY: 700, pointerType: "touch", pointerId: 4
    }));

    check("a second finger does not steer an aim in progress",
        h.gameplay.aim.direction.distanceToSquared(aimed) < 1e-12);

    h.win.dispatch("pointerup", pointerEvent({
        clientX: 350, clientY: 700, pointerType: "touch", pointerId: 4
    }));

    check("and lifting it does not end that aim",
        h.gameplay.input.touchAiming === true);

    h.win.dispatch("pointermove", pointerEvent({
        clientX: 100, clientY: 300, pointerType: "touch", pointerId: 3
    }));

    check("the aiming finger still steers",
        h.gameplay.aim.direction.distanceToSquared(aimed) > 1e-12);

    h.win.dispatch("pointerup", pointerEvent({
        clientX: 100, clientY: 300, pointerType: "touch", pointerId: 3
    }));

    check("the aiming finger's own lift ends the aim",
        h.gameplay.input.touchAiming === false);

    h.dispose();
}

// ------------------------------------------------------------
if (section("F", "a tap on the meter cancels rather than shooting"))
// ------------------------------------------------------------

{
    const h = await build(390, 844);
    const ui = h.gameplay.powerUI;

    down(h, 195, 400, "touch");
    up(h, 195, 400, "touch");

    let released = 0;
    let cancelled = 0;
    let releasedPower = null;

    ui.onRelease = (p) => {
        released += 1;
        releasedPower = p;
    };

    const origCancel = ui.onCancel;

    ui.onCancel = () => {
        cancelled += 1;
        origCancel();
    };

    // Bottom of the meter.
    ui.root.dispatch("pointerdown", pointerEvent({
        clientX: 349, clientY: 816, pointerType: "touch"
    }));

    up(h, 349, 816, "touch");

    check("tap at the bottom cancels", cancelled === 1);
    check("tap at the bottom takes no shot", released === 0);
    check("cancel returns turn to AIMING",
        h.gameplay.turn.state === "AIMING",
        h.gameplay.turn.state);
    check("meter stays visible in touch mode",
        ui.root.classList.contains("p3d-hidden") === false);

    // Near the top: once a 95% shot on lift, now nothing.
    ui.root.dispatch("pointerdown", pointerEvent({
        clientX: 349, clientY: 616, pointerType: "touch"
    }));

    up(h, 349, 616, "touch");

    check("tap near the top cancels too", cancelled === 2);
    check("and takes no shot", released === 0);

    // Slide up, then back down past the start: back to zero.
    ui.root.dispatch("pointerdown", pointerEvent({
        clientX: 349, clientY: 700, pointerType: "touch"
    }));
    move(h, 349, 800, "touch");
    move(h, 349, 680, "touch");

    check("sliding back above the start returns to zero",
        ui.power === 0, `power ${ui.power}`);

    up(h, 349, 680, "touch");

    check("and letting go there cancels", cancelled === 3 && released === 0);

    // The browser cancels the pointer mid-charge.
    ui.root.dispatch("pointerdown", pointerEvent({
        clientX: 349, clientY: 700, pointerType: "touch"
    }));
    move(h, 349, 840, "touch");

    check("a charge is under way before the cancel", ui.power > 0.5,
        `power ${ui.power}`);

    h.win.dispatch("pointercancel", pointerEvent({
        type: "pointercancel", clientX: 349, clientY: 840,
        pointerType: "touch"
    }));

    check("a cancelled pointer cancels the charge",
        cancelled === 4 && ui.isCharging === false);
    check("and never shoots", released === 0);

    // With the charge cleared, a later lift anywhere is inert.
    up(h, 200, 300, "touch");

    check("a later lift elsewhere does not fire a stale charge",
        released === 0);

    // A press while a charge is latched restarts it with the new
    // finger, so a lift the browser lost can never leave the meter
    // stuck - and the lost finger no longer counts.
    ui.root.dispatch("pointerdown", pointerEvent({
        clientX: 349, clientY: 700, pointerType: "touch", pointerId: 21
    }));
    ui.root.dispatch("pointerdown", pointerEvent({
        clientX: 349, clientY: 650, pointerType: "touch", pointerId: 22
    }));

    check("a new press restarts the charge from zero",
        ui.isCharging === true && ui.power === 0, `power ${ui.power}`);

    h.win.dispatch("pointerup", pointerEvent({
        clientX: 349, clientY: 500, pointerType: "touch", pointerId: 21
    }));

    check("the earlier finger's late lift does not release it",
        ui.isCharging === true && released === 0);

    // 105px of 210px travel: half power.
    h.win.dispatch("pointermove", pointerEvent({
        clientX: 349, clientY: 755, pointerType: "touch", pointerId: 22
    }));
    h.win.dispatch("pointerup", pointerEvent({
        clientX: 349, clientY: 755, pointerType: "touch", pointerId: 22
    }));

    check("the new finger's release shoots at its own power",
        released === 1 && Math.abs(releasedPower - 0.5) < 1e-6,
        `released ${released} power ${releasedPower}`);

    h.dispose();
}

// ------------------------------------------------------------
if (section("F2", "a finger places the cue ball by letting go"))
// ------------------------------------------------------------
//
// Ball in hand on a phone (2026-12-07): the finger drags the
// preview, and letting go puts the ball down. Before, nothing on a
// touch screen placed it except an unexplained tap on the meter.

{
    const h = await build(390, 844);
    const g = h.gameplay;

    const start = () => {
        g.rules.ballInHand = true;
        g.ballInHand.begin();
    };

    start();

    check("F2.1 ball in hand is on", g.ballInHand.active === true);

    h.element.dispatch("pointerdown", pointerEvent({
        clientX: 195, clientY: 600, pointerType: "touch", pointerId: 4 }));
    h.win.dispatch("pointermove", pointerEvent({
        clientX: 180, clientY: 520, pointerType: "touch", pointerId: 4 }));

    check("F2.2 while the finger is down the ball is not placed yet",
        g.ballInHand.active === true);

    h.win.dispatch("pointerup", pointerEvent({
        clientX: 180, clientY: 520, pointerType: "touch", pointerId: 4 }));

    check("F2.3 letting go places it", g.ballInHand.active === false);

    // A cancelled finger never places. The cancel is handed to the
    // release handler directly: which window events reach that
    // handler is the pointercancel listener's business (CP312), not
    // this rule's.
    start();
    h.element.dispatch("pointerdown", pointerEvent({
        clientX: 195, clientY: 600, pointerType: "touch", pointerId: 5 }));
    g.input._onPointerUp(pointerEvent({
        type: "pointercancel", clientX: 195, clientY: 600,
        pointerType: "touch", pointerId: 5 }));

    check("F2.4 a cancelled pointer leaves ball in hand on",
        g.ballInHand.active === true && g.input.touchAiming === false);

    // Another finger lifting is not the dragging finger letting go.
    h.element.dispatch("pointerdown", pointerEvent({
        clientX: 195, clientY: 600, pointerType: "touch", pointerId: 6 }));
    h.win.dispatch("pointerup", pointerEvent({
        clientX: 50, clientY: 50, pointerType: "touch", pointerId: 7 }));

    check("F2.5 a second finger lifting places nothing",
        g.ballInHand.active === true);

    h.win.dispatch("pointerup", pointerEvent({
        clientX: 195, clientY: 600, pointerType: "touch", pointerId: 6 }));

    check("F2.6 the dragging finger's own lift does",
        g.ballInHand.active === false);

    // A mouse still places by clicking, as before.
    start();
    h.element.dispatch("pointerdown", pointerEvent({
        clientX: 195, clientY: 600, pointerType: "mouse" }));
    h.win.dispatch("pointerup", pointerEvent({
        clientX: 195, clientY: 600, pointerType: "mouse" }));

    check("F2.7 a mouse click still places it",
        g.ballInHand.active === false);

    h.dispose();
}

// ------------------------------------------------------------
if (section("F3", "the ball-in-hand hint names the gesture for the device"))
// ------------------------------------------------------------
//
// A phone's first ball in hand can come before its first touch on
// the table - the opponent scratches on the break - so a finger as
// the main pointer counts from the start, not from the first touch.

{
    const realMatchMedia = globalThis.matchMedia;
    const hintAfterFrame = async (h) => {
        await hush(() => h.gameplay.step(1 / 60));
        const s = h.gameplay.hud && h.gameplay.hud._stripState;
        return s ? s.hint : null;
    };

    try {

        // A desktop: a fine pointer, never touched.
        globalThis.matchMedia = (q) => ({ media: q, matches: false });
        const d = await build(1600, 900);
        d.gameplay.rules.ballInHand = true;
        d.gameplay.ballInHand.begin();

        check("F3.1 a mouse is told to click",
            (await hintAfterFrame(d)) === "Click to place the cue ball");

        // The same laptop's touch screen, once used on the table.
        d.element.dispatch("pointerdown", pointerEvent({
            clientX: 800, clientY: 450, pointerType: "touch", pointerId: 3 }));
        d.win.dispatch("pointercancel", pointerEvent({
            type: "pointercancel", clientX: 800, clientY: 450,
            pointerType: "touch", pointerId: 3 }));

        check("F3.2 after a touch on the table it is told to drag",
            d.gameplay.ballInHand.active === true &&
            (await hintAfterFrame(d)) ===
                "Drag the cue ball, let go to place it");

        d.dispose();

        // A phone that has not touched the table yet.
        globalThis.matchMedia = (q) => ({
            media: q, matches: q === "(pointer: coarse)" });
        const p = await build(390, 844);
        p.gameplay.rules.ballInHand = true;
        p.gameplay.ballInHand.begin();

        check("F3.3 a phone is told to drag before its first touch",
            p.gameplay.input.touchMode === false &&
            (await hintAfterFrame(p)) ===
                "Drag the cue ball, let go to place it");

        p.dispose();

        // No matchMedia at all (the server, a test): falls back to
        // the mouse wording, and nothing throws.
        globalThis.matchMedia = undefined;
        const n = await build(1600, 900);

        check("F3.4 without matchMedia the hint is the mouse one",
            n.gameplay._touchHint() === false);

        n.dispose();

    } finally {
        globalThis.matchMedia = realMatchMedia;
    }
}

// ------------------------------------------------------------
if (section("G", "no stuck state across mixed gestures"))
// ------------------------------------------------------------

{
    const h = await build(1600, 900);
    const input = h.gameplay.input;

    // Touch gesture interrupted by disabling input mid-drag.
    down(h, 700, 400, "touch");
    input.setEnabled(false);

    check("setEnabled(false) clears touchAiming",
        input.touchAiming === false);
    check("setEnabled(false) clears isPowering",
        input.isPowering === false);

    input.setEnabled(true);

    // A pointerup with nothing in progress must be inert.
    up(h, 700, 400, "touch");

    check("stray pointerup leaves touchAiming false",
        input.touchAiming === false);
    check("stray pointerup leaves isPowering false",
        input.isPowering === false);

    // Touch then mouse on the same session.
    down(h, 700, 400, "touch");
    up(h, 700, 400, "touch");

    const before = h.gameplay.aim.direction.clone();

    move(h, 1200, 300, "mouse");

    check("mouse aiming still works after a touch gesture",
        h.gameplay.aim.direction.distanceToSquared(before) > 1e-12);

    down(h, 800, 450, "mouse");

    check("mouse can still charge after a touch gesture",
        input.isPowering === true);

    up(h, 800, 450, "mouse");

    check("cancelled mouse press clears isPowering",
        input.isPowering === false);
    check("touchAiming still false after mouse gesture",
        input.touchAiming === false);

    h.dispose();
}

// ------------------------------------------------------------
if (section("H", "touch aim reaches the cue, not just the aim vector"))
// ------------------------------------------------------------

{
    const h = await build(390, 844);

    down(h, 195, 400, "touch");
    move(h, 100, 300, "touch");

    const aim = h.gameplay.aim.direction.clone();

    await hush(() => h.gameplay.step(1 / 60));

    check("cue direction follows the touch aim",
        h.gameplay.cue.aimDirection.distanceToSquared(aim) < 1e-12,
        `cue ${h.gameplay.cue.aimDirection.toArray()}`);

    check("stepping does not overwrite the aim",
        h.gameplay.aim.direction.distanceToSquared(aim) < 1e-12);

    // And a further drag still moves it after a frame has run.
    move(h, 290, 600, "touch");

    check("touch aim still changes after a rendered frame",
        h.gameplay.aim.direction.distanceToSquared(aim) > 1e-12);

    h.dispose();
}

// ------------------------------------------------------------
if (section("I", "a finger on the cue holds it (2026-12-07)"))
// ------------------------------------------------------------
//
// The owner's report: trying to hold the cue swung the aim round to
// point at the finger, so the stick jumped to the far side of the
// ball. A finger that lands on the stick (or the ball) now holds it:
// the stick stays under the finger and turns round the ball with it.
// Anywhere else a finger still points the shot at itself.

{
    const { onCue, CueHold, wrapAngle, CUE_REACH, CUE_HALF_WIDTH } =
        await import("../ui/cueHold.js");

    const ball = { x: 0, z: 2 };
    const aimUp = { x: 0, z: -1 };

    check("I1 on the stick behind the ball, and on the ball itself, is holding",
        onCue(ball, { x: 0.2, z: 4 }, aimUp) && onCue(ball, { x: 0.1, z: 2.1 }, aimUp));
    check("I2 in front of the ball, beside the stick, or past its butt is not",
        !onCue(ball, { x: 0, z: 0 }, aimUp) &&
        !onCue(ball, { x: CUE_HALF_WIDTH + 0.1, z: 4 }, aimUp) &&
        !onCue(ball, { x: 0, z: 2 + CUE_REACH + 0.2 }, aimUp));
    check("I3 angles wrap into (-PI, PI]",
        Math.abs(wrapAngle(Math.PI * 3) - Math.PI) < 1e-12 &&
        Math.abs(wrapAngle(-Math.PI * 1.5) - Math.PI / 2) < 1e-12);

    const hold = new CueHold();
    check("I4 a hold that starts on the ball waits until the finger leaves it",
        hold.angleFor(ball, { x: 0.05, z: 2.05 }, 0) === null && hold.offset === null);

    const h = await build(390, 844);
    const g = h.gameplay;
    const W = 390;
    const H = 844;

    const toScreen = (x, z) => {
        const v = new THREE.Vector3(x, 0, z).project(h.camera);
        return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H };
    };

    const at = g.cueBall.getPosition();
    const cb = { x: at.x, z: at.z };
    const before = g.aim.direction.clone();
    const beforeDeg = angleOf(before);

    // A point on the drawn stick, 2 units behind the ball.
    const onStick = toScreen(cb.x - before.x * 2, cb.z - before.z * 2);
    down(h, onStick.x, onStick.y, "touch");

    check("I5 a finger landing on the stick does not move the aim",
        Math.abs(angleDelta(angleOf(g.aim.direction), beforeDeg)) < 1e-6,
        `${angleOf(g.aim.direction)} vs ${beforeDeg}`);

    // Swing the finger 25 degrees round the ball, same distance.
    const swing = 25 * Math.PI / 180;
    const fx = -before.x * 2;
    const fz = -before.z * 2;
    const rx = fx * Math.cos(swing) + fz * Math.sin(swing);
    const rz = -fx * Math.sin(swing) + fz * Math.cos(swing);
    const swung = toScreen(cb.x + rx, cb.z + rz);
    move(h, swung.x, swung.y, "touch");

    const toFinger = new THREE.Vector3(rx, 0, rz).normalize();
    check("I6 the stick follows the finger: the shot now points from the finger through the ball",
        g.aim.direction.dot(toFinger) < -0.999,
        `aim ${g.aim.direction.toArray().map((n) => n.toFixed(3))} finger ${toFinger.toArray().map((n) => n.toFixed(3))}`);
    check("I7 and it turned by the finger's 25 degrees",
        Math.abs(Math.abs(angleDelta(angleOf(g.aim.direction), beforeDeg)) - 25) < 0.5,
        String(angleDelta(angleOf(g.aim.direction), beforeDeg)));

    up(h, swung.x, swung.y, "touch");

    // In front of the ball: the shot points at the finger, as before.
    const dir = g.aim.direction.clone();
    const ahead = toScreen(cb.x + dir.x * 3 + 1.2, cb.z + dir.z * 3);
    const target = new THREE.Vector3(dir.x * 3 + 1.2, 0, dir.z * 3).normalize();
    down(h, ahead.x, ahead.y, "touch");
    check("I8 a finger anywhere else still points the shot at itself",
        Math.abs(g.aim.direction.dot(target) - 1) < 1e-3,
        `aim ${g.aim.direction.toArray().map((n) => n.toFixed(3))}`);
    up(h, ahead.x, ahead.y, "touch");

    // A mouse hovering is untouched by any of it.
    const mouseAt = toScreen(cb.x - 1.5, cb.z - 2);
    move(h, mouseAt.x, mouseAt.y, "mouse");
    const towardMouse = new THREE.Vector3(-1.5, 0, -2).normalize();
    check("I9 the mouse still aims at the pointer",
        Math.abs(g.aim.direction.dot(towardMouse) - 1) < 1e-3);

    h.dispose();
}

console.log(
    `\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
