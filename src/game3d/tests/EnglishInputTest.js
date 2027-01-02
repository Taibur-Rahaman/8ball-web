// ============================================================
// ENGLISH INPUT
// ============================================================
//
// CP30 Phase 3B: the player-facing cue-tip control, and the one
// axis it is easiest to get backwards.
//
// ---- THE BUG THIS EXISTS TO CATCH ----
// Screen y grows DOWNWARD. englishY grows UPWARD, toward follow.
// Drop the negation in CueBallEnglishUI._offsetAt and dragging to
// the top of the widget sends englishY = -1: the player asks for
// follow and gets draw. Nothing throws, the value is perfectly
// legal, the server accepts it, and BOTH browsers then faithfully
// render the wrong shot. Section B is that regression test and is
// the reason this file exists.
//
// ---- WHAT RUNS FOR REAL ----
// The real CueBallEnglishUI, the real ShotController3D, the real
// CueStrike, and in section E a real GameplayScene over a real
// Rapier world. Only the DOM is fabricated, following TouchAimTest
// exactly: element/window/document stubs where addEventListener
// stores and dispatch calls. No gameplay behaviour is stubbed, and
// no assertion here is satisfied by reading source text except H,
// which says so.
//
// Run: node src/game3d/tests/EnglishInputTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import PhysicsWorld3D from "../physics/PhysicsWorld3D.js";
import ShotController3D from "../gameplay/ShotController3D.js";
import CueBallEnglishUI from "../ui/CueBallEnglishUI.js";

import { normaliseTipOffset } from "../physics/CueStrike.js";

// See TouchAimTest for why a Rapier world must be stepped BEFORE
// any DOM stub exists. Same harness property, same reason.
{
    const warm = await PhysicsWorld3D.create();

    warm.step(1 / 60);
    warm.dispose();
}

let passed = 0;
let failed = 0;

const real = { log: console.log, warn: console.warn };

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        real.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        real.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    real.log(`\n  -- ${t} --`);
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

const f = (n, d = 6) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

// ------------------------------------------------------------
// DOM stub - same shape as TouchAimTest's
// ------------------------------------------------------------

function makeElement(rect) {

    const listeners = new Map();
    const classes = new Set();

    const el = {
        className: "",
        textContent: "",
        style: {},
        children: [],
        classList: {
            add: (n) => classes.add(n),
            remove: (n) => classes.delete(n),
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

const VIEWPORT = {
    left: 0, top: 0, width: 1600, height: 900,
    right: 1600, bottom: 900
};

// The widget as its own stylesheet declares it: 96x96, bottom
// left, 28px inset. Centre (76, 824), radius 48.
const WIDGET = {
    left: 28, right: 124,
    top: 900 - 124, bottom: 900 - 28,
    width: 96, height: 96
};

const CX = WIDGET.left + WIDGET.width / 2;
const CY = WIDGET.top + WIDGET.height / 2;
const R = WIDGET.width / 2;

function installDom() {

    const previous = {
        window: globalThis.window,
        document: globalThis.document
    };

    const win = makeElement(VIEWPORT);

    const doc = {
        head: makeElement(VIEWPORT),
        getElementById: () => null,
        createElement: () => makeElement(WIDGET)
    };

    globalThis.window = win;
    globalThis.document = doc;

    return {
        win,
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
 * A real widget over the stub DOM, with the emitted values
 * recorded so a test can assert on what the gameplay layer would
 * have received rather than on the widget's internals.
 */
function buildWidget() {

    const dom = installDom();

    const container = makeElement(VIEWPORT);

    const ui = new CueBallEnglishUI(container);

    const emitted = [];

    ui.onEnglish = (x, y) => emitted.push({ x, y });

    return {
        ui,
        win: dom.win,
        emitted,
        last: () => emitted[emitted.length - 1] ?? null,
        dispose() {
            ui.dispose();
            dom.restore();
        }
    };

}

/** clientX/clientY for a point at (ux, uy) in unit-disc space. */
const at = (ux, uy) => ({
    clientX: CX + ux * R,

    // The inversion under test, written out here so the harness
    // states the mapping independently of the widget.
    clientY: CY - uy * R
});

function drag(h, points, type = "mouse") {

    const [first, ...rest] = points;

    h.ui.root.dispatch("pointerdown", pointerEvent({
        ...at(first[0], first[1]), pointerType: type
    }));

    for (const [ux, uy] of rest) {
        h.win.dispatch("pointermove", pointerEvent({
            ...at(ux, uy), pointerType: type
        }));
    }

    const end = points[points.length - 1];

    h.win.dispatch("pointerup", pointerEvent({
        ...at(end[0], end[1]), pointerType: type
    }));

}

real.log("\nENGLISH INPUT\n");
real.log(
    `  widget centre (${CX}, ${CY})  radius ${R}px`
);

// ============================================================
section("A. centre");
// ============================================================

{
    const h = buildWidget();

    check("A1 the widget starts at centre-ball",
        h.ui.x === 0 && h.ui.y === 0,
        `(${h.ui.x}, ${h.ui.y})`);

    drag(h, [[0, 0]]);

    check("A2 a press on the centre emits exactly (0, 0)",
        h.last() && h.last().x === 0 && h.last().y === 0,
        JSON.stringify(h.last()));

    h.dispose();
}

// ============================================================
section("B. cardinal mapping - the Y-inversion regression");
// ============================================================
//
// Drop the negation in _offsetAt and B2/B3 swap. Everything else
// in the game still works, which is exactly why this is asserted
// rather than left to be noticed.

{
    const h = buildWidget();

    const cardinals = [
        ["B2 TOP of the widget is follow", 0, 1, 0, 1],
        ["B3 BOTTOM of the widget is draw", 0, -1, 0, -1],
        ["B4 RIGHT of the widget", 1, 0, 1, 0],
        ["B5 LEFT of the widget", -1, 0, -1, 0]
    ];

    // Screen-space sanity: the top of the widget really is the
    // SMALLER clientY. If this fails the harness is wrong, not the
    // widget.
    check("B1 the harness agrees that screen y grows downward",
        at(0, 1).clientY < at(0, -1).clientY,
        `top y=${at(0, 1).clientY}, bottom y=${at(0, -1).clientY}`);

    for (const [label, ux, uy, ex, ey] of cardinals) {

        drag(h, [[ux, uy]]);

        const got = h.last();

        check(`${label} -> (${ex}, ${ey})`,
            got && near(got.x, ex) && near(got.y, ey),
            `got (${f(got.x)}, ${f(got.y)})`);

    }

    h.dispose();
}

// ============================================================
section("C. diagonal");
// ============================================================

{
    const h = buildWidget();

    // A point at 45 degrees, pushed out past the rim so the clamp
    // has to bring it back along its own direction.
    drag(h, [[0.9, 0.9]]);

    const got = h.last();
    const expect = Math.SQRT1_2;

    check("C1 a 45-degree drag lands on (0.7071, 0.7071)",
        near(got.x, expect, 1e-9) && near(got.y, expect, 1e-9),
        `(${f(got.x)}, ${f(got.y)})`);

    check("C2 and its magnitude is 1",
        near(Math.hypot(got.x, got.y), 1, 1e-9),
        f(Math.hypot(got.x, got.y)));

    // An interior diagonal is passed through untouched.
    drag(h, [[0.3, 0.4]]);

    check("C3 an interior diagonal is not clamped",
        near(h.last().x, 0.3) && near(h.last().y, 0.4),
        `(${f(h.last().x)}, ${f(h.last().y)})`);

    h.dispose();
}

// ============================================================
section("D. outside the disc");
// ============================================================

{
    const h = buildWidget();

    // (3, 4) has magnitude 5 and must come back as (0.6, 0.8) -
    // the SAME direction, on the boundary. A rectangular clamp
    // would give (1, 1), rotating the offset by 8.1 degrees.
    drag(h, [[3, 4]]);

    const got = h.last();

    check("D1 (3, 4) is brought back to (0.6, 0.8)",
        near(got.x, 0.6) && near(got.y, 0.8),
        `(${f(got.x)}, ${f(got.y)})`);

    check("D2 which is on the boundary",
        near(Math.hypot(got.x, got.y), 1, 1e-12));

    const beforeAngle = Math.atan2(4, 3);
    const afterAngle = Math.atan2(got.y, got.x);

    check("D3 and the direction is unchanged",
        near(beforeAngle, afterAngle, 1e-12),
        `${f(beforeAngle)} vs ${f(afterAngle)}`);

    // Far outside, and on an axis, so a rectangular clamp would
    // look correct here - the diagonal above is what separates
    // them.
    drag(h, [[-40, 0]]);

    check("D4 a wild drag cannot escape the disc",
        near(h.last().x, -1) && near(h.last().y, 0),
        `(${f(h.last().x)}, ${f(h.last().y)})`);

    check("D5 the widget never stores an out-of-disc value",
        Math.hypot(h.ui.x, h.ui.y) <= 1 + 1e-12);

    h.dispose();
}

// ============================================================
section("F. the controller setter");
// ============================================================

{
    const shot = new ShotController3D(
        { cueBall: null }, { direction: new THREE.Vector3(0, 0, 1) });

    check("F1 a fresh controller is centre-ball",
        shot.englishX === 0 && shot.englishY === 0);

    shot.setEnglish(0.3, -0.4);

    check("F2 an in-disc value is stored unchanged",
        near(shot.englishX, 0.3) && near(shot.englishY, -0.4),
        `(${shot.englishX}, ${shot.englishY})`);

    shot.setEnglish(3, 4);

    check("F3 an out-of-disc value is normalised, not rejected",
        near(shot.englishX, 0.6) && near(shot.englishY, 0.8),
        `(${shot.englishX}, ${shot.englishY})`);

    for (const [label, x, y] of [
        ["F4 NaN", NaN, 0.5],
        ["F5 Infinity", Infinity, 0],
        ["F6 -Infinity", 0, -Infinity],
        ["F7 a string", "0.5", 0],
        ["F8 null", null, 0]
    ]) {

        shot.setEnglish(0.5, 0.5);
        shot.setEnglish(x, y);

        check(`${label} becomes centre-ball, never NaN`,
            shot.englishX === 0 && shot.englishY === 0 &&
            Number.isFinite(shot.englishX) &&
            Number.isFinite(shot.englishY),
            `(${shot.englishX}, ${shot.englishY})`);

    }

    // The setter must agree with the module it borrows, not
    // approximate it.
    let matches = true;

    for (const [x, y] of [
        [0, 0], [1, 0], [0, -1], [0.6, 0.8], [5, 5], [-2, 0.5]
    ]) {
        const tip = normaliseTipOffset(x, y);
        shot.setEnglish(x, y);
        matches = matches &&
            shot.englishX === tip.x && shot.englishY === tip.y;
    }

    check("F9 setEnglish is normaliseTipOffset, not a copy of it",
        matches);

    h_noop();
}

function h_noop() {}

// ============================================================
section("G. reset");
// ============================================================

{
    const h = buildWidget();

    const shot = new ShotController3D(
        { cueBall: null }, { direction: new THREE.Vector3(0, 0, 1) });

    h.ui.onEnglish = (x, y) => shot.setEnglish(x, y);

    drag(h, [[0, -1]]);

    check("G1 a drag put english on both widget and controller",
        h.ui.y === -1 && shot.englishY === -1,
        `ui ${h.ui.y}, shot ${shot.englishY}`);

    shot.reset();
    h.ui.reset();

    check("G2 the controller is back to centre",
        shot.englishX === 0 && shot.englishY === 0);

    check("G3 and the widget indicator is back to centre",
        h.ui.x === 0 && h.ui.y === 0);

    check("G4 the invariant holds: widget === controller",
        shot.englishX === h.ui.x && shot.englishY === h.ui.y);

    check("G5 the tip dot is drawn at the centre",
        h.ui.tip.style.transform === "translate(0px, 0px)",
        String(h.ui.tip.style.transform));

    // reset() is a display sync, not an input. Emitting from it
    // would write into a controller that is mid-reset.
    const before = h.emitted.length;

    h.ui.reset();

    check("G6 reset() does not emit",
        h.emitted.length === before);

    h.dispose();
}

// ============================================================
section("J/K. pointer behaviour, mouse and touch");
// ============================================================

{
    const h = buildWidget();

    // J. a continuous mouse drag reports every step.
    drag(h, [[0, 0], [0.2, 0.2], [0.5, 0.5], [0, 0.8]], "mouse");

    check("J1 a mouse drag emitted on down and on every move",
        h.emitted.length === 4,
        `${h.emitted.length} emissions`);

    check("J2 and settled on the last position",
        near(h.ui.y, 0.8) && near(h.ui.x, 0),
        `(${f(h.ui.x)}, ${f(h.ui.y)})`);

    check("J3 the drag is over after pointerup",
        h.ui.dragging === false);

    // A move with no button down must not steer the tip.
    const settled = h.emitted.length;

    h.win.dispatch("pointermove", pointerEvent(at(-1, 0)));

    check("J4 a move with no drag in progress is ignored",
        h.emitted.length === settled && near(h.ui.y, 0.8));

    h.dispose();
}

{
    const h = buildWidget();

    drag(h, [[0, 0], [-0.5, -0.5]], "touch");

    check("K1 a touch drag steers the selector",
        near(h.ui.x, -0.5) && near(h.ui.y, -0.5),
        `(${f(h.ui.x)}, ${f(h.ui.y)})`);

    check("K2 pointerType touch is not treated differently",
        h.emitted.length === 2);

    // A second finger elsewhere must not hijack a drag in
    // progress.
    h.ui.root.dispatch("pointerdown", pointerEvent({
        ...at(0, 0), pointerType: "touch", pointerId: 1
    }));

    const owned = h.emitted.length;

    h.win.dispatch("pointermove", pointerEvent({
        ...at(1, 0), pointerType: "touch", pointerId: 2
    }));

    check("K3 a second pointer cannot steer the drag",
        h.emitted.length === owned && near(h.ui.x, 0),
        `(${f(h.ui.x)}, ${f(h.ui.y)})`);

    // pointercancel must end the drag like a release.
    h.win.dispatch("pointercancel", pointerEvent({
        ...at(0, 0), pointerType: "touch", pointerId: 1
    }));

    check("K4 pointercancel ends the drag",
        h.ui.dragging === false);

    h.dispose();
}

// ============================================================
section("N. a tap sets the spin and opens nothing");
// ============================================================
//
// A tap opened a row of five buttons here, FOLLOW to CENTRE, which lay
// over the table. It is out on the owner's word (2 Jan 2027).

{
    const h = buildWidget();

    for (const [name, ux, uy] of [
        ["the top", 0, 0.9], ["the bottom", 0, -0.9],
        ["the left", -0.9, 0], ["the right", 0.9, 0]
    ]) {
        drag(h, [[ux, uy]], "touch");

        check(`N1 a tap on ${name} puts the tip there`,
            near(h.ui.x, ux) && near(h.ui.y, uy) &&
            near(h.last().x, ux) && near(h.last().y, uy),
            `(${f(h.ui.x)}, ${f(h.ui.y)})`);
    }

    drag(h, [[0.2, -0.2]], "touch");

    check("N2 a tap close to the middle is centre-ball exactly",
        h.ui.x === 0 && h.ui.y === 0 &&
        h.last().x === 0 && h.last().y === 0,
        `(${h.ui.x}, ${h.ui.y})`);

    check("N3 nothing was added to the ball: ring, cross, dot",
        h.ui.root.children.length === 4,
        `${h.ui.root.children.length} parts`);

    h.dispose();
}

{
    const h = buildWidget();

    // 4px is a finger that trembles, 20px is a drag.
    const px = (n) => n / R;
    const down = () => h.ui.root.dispatch("pointerdown", pointerEvent({
        ...at(0, 0.8), pointerType: "touch"
    }));
    const move = (ux, uy) => h.win.dispatch("pointermove", pointerEvent({
        ...at(ux, uy), pointerType: "touch"
    }));

    down();

    const pressed = h.emitted.length;

    move(px(4), 0.8);

    check("N4 a trembling tap is no drag",
        h.emitted.length === pressed && near(h.ui.y, 0.8) &&
        h.ui.x === 0);

    move(px(20), 0.8);

    check("N5 a drag takes the tip along",
        h.emitted.length === pressed + 1 && h.ui.x > 0);

    move(0, 0.8);

    check("N6 and brings it back to where it began",
        h.emitted.length === pressed + 2 && near(h.ui.x, 0));

    h.win.dispatch("pointerup", pointerEvent({
        ...at(0, 0.8), pointerType: "touch"
    }));

    check("N7 letting go changes nothing",
        h.emitted.length === pressed + 2 && near(h.ui.y, 0.8));

    h.dispose();
}

{
    const h = buildWidget();
    const key = (name) => h.ui.root.dispatch("keydown", {
        key: name, preventDefault() {}
    });

    key("ArrowUp");
    key("ArrowUp");
    key("ArrowLeft");

    check("N8 the arrow keys walk the tip",
        near(h.ui.y, 0.5) && near(h.ui.x, -0.25),
        `(${f(h.ui.x)}, ${f(h.ui.y)})`);

    for (const name of ["Enter", " ", "Home", "0"]) {
        key("ArrowUp");
        key(name);

        check(`N9 ${JSON.stringify(name)} goes back to centre-ball`,
            h.ui.x === 0 && h.ui.y === 0);
    }

    const before = h.emitted.length;

    key("Escape");

    check("N10 Escape is none of the ball's business",
        h.emitted.length === before);

    h.dispose();
}

// ============================================================
section("L. ball in hand");
// ============================================================

{
    const h = buildWidget();

    h.ui.setEnabled(false);

    const before = h.emitted.length;

    drag(h, [[0, 1]]);

    check("L1 a disabled widget ignores a press",
        h.emitted.length === before && h.ui.y === 0,
        `${h.emitted.length - before} emissions`);

    check("L2 and is marked disabled for styling",
        h.ui.root.classList.contains("p3d-english--disabled"));

    check("L3 and is not interactive",
        !h.ui.root.classList.contains("p3d-english--interactive"));

    h.ui.setEnabled(true);

    drag(h, [[0, 1]]);

    check("L4 re-enabling restores interaction",
        near(h.ui.y, 1) && h.emitted.length === before + 1,
        `(${f(h.ui.x)}, ${f(h.ui.y)})`);

    check("L5 and the disabled marker is gone",
        !h.ui.root.classList.contains("p3d-english--disabled") &&
        h.ui.root.classList.contains("p3d-english--interactive"));

    // setEnabled(false) mid-drag must abandon it, so a release
    // outside cannot post a stale offset.
    h.ui.root.dispatch("pointerdown", pointerEvent(at(0, 0)));
    h.ui.setEnabled(false);

    const mid = h.emitted.length;

    h.win.dispatch("pointermove", pointerEvent(at(1, 0)));

    check("L6 disabling mid-drag abandons the drag",
        h.emitted.length === mid && h.ui.dragging === false);

    h.dispose();
}

// ============================================================
section("E/M. through the real strike, and the real scene");
// ============================================================
//
// The only section that builds a GameplayScene. It closes the
// loop the earlier sections leave open: that the value the widget
// emits, once it has passed through ShotController3D, produces
// the spin the geometry requires.

{
    const dom = installDom();

    const physicsWorld = await hush(() => PhysicsWorld3D.create());

    const camera = new THREE.PerspectiveCamera(
        45, 1600 / 900, 0.1, 1000);

    const gameplay = hushSync(() => new GameplayScene(physicsWorld, {
        scene: new THREE.Scene(),
        camera,
        domElement: makeElement(VIEWPORT),
        container: makeElement(VIEWPORT)
    }));

    check("E0 the scene built an english widget and wired it",
        Boolean(gameplay.englishUI) &&
        typeof gameplay.englishUI.onEnglish === "function");

    const cue = gameplay.rack.cueBall;

    const shootWith = (ux, uy) => {

        // Re-arm the TURN as well as the shot. takeShotInstant()
        // needs POWERING, and beginPowering() only moves from
        // AIMING - after a shot the machine sits in SHOOTING, so
        // without this the second and later strikes never fire and
        // the test reads a stopped ball instead of a spun one.
        hushSync(() => gameplay.turn.reset());
        gameplay.turn.ready();

        gameplay.shot.reset();
        gameplay._rearmEnglishUI();

        // Drive the WIDGET, not the controller - the point is
        // that the pointer position reaches the physics.
        gameplay.englishUI.root.dispatch("pointerdown",
            pointerEvent(at(ux, uy)));

        dom.win.dispatch("pointerup", pointerEvent(at(ux, uy)));

        cue.setPosition(0, -3.0);
        cue.stop();

        gameplay.aim.direction.set(0, 0, 1).normalize();

        hushSync(() => gameplay.takeShotInstant(0.35));

        return { ...cue.getAngularVelocity() };

    };

    const follow = shootWith(0, 1);
    const draw = shootWith(0, -1);
    const centre = shootWith(0, 0);

    real.log(
        `\n    follow w=(${f(follow.x, 2)}, ${f(follow.y, 2)})\n` +
        `    draw   w=(${f(draw.x, 2)}, ${f(draw.y, 2)})\n` +
        `    centre w=(${f(centre.x, 2)}, ${f(centre.y, 2)})`
    );

    check("E1 dragging to the TOP produces FOLLOW - omega.x > 0",
        follow.x > 0, `wx ${f(follow.x, 3)}`);

    check("E2 dragging to the BOTTOM produces DRAW - omega.x < 0",
        draw.x < 0, `wx ${f(draw.x, 3)}`);

    check("E3 and they are exact opposites",
        follow.x === -draw.x && draw.x !== 0,
        `${f(follow.x, 4)} vs ${f(draw.x, 4)}`);

    check("M1 a centre drag still launches with exactly zero spin",
        centre.x === 0 && centre.y === 0 && centre.z === 0,
        `(${centre.x}, ${centre.y}, ${centre.z})`);

    // Side, for the vertical axis.
    const right = shootWith(1, 0);

    check("E4 dragging RIGHT spins about -y",
        right.y < 0 && Math.abs(right.x) < 1e-9,
        `w=(${f(right.x, 3)}, ${f(right.y, 3)})`);

    // The invariant the whole phase turns on.
    check("E5 widget and controller never disagree",
        gameplay.englishUI.x === gameplay.shot.englishX &&
        gameplay.englishUI.y === gameplay.shot.englishY,
        `ui (${gameplay.englishUI.x}, ${gameplay.englishUI.y}) ` +
        `shot (${gameplay.shot.englishX}, ` +
        `${gameplay.shot.englishY})`);

    gameplay.shot.reset();
    gameplay._rearmEnglishUI();

    check("E6 and still agree after a reset",
        gameplay.englishUI.x === gameplay.shot.englishX &&
        gameplay.englishUI.y === gameplay.shot.englishY &&
        gameplay.shot.englishX === 0);

    hushSync(() => gameplay.dispose());

    dom.restore();
}

real.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
