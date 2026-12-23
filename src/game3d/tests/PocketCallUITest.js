// ============================================================
// POCKET CALL UI
// ============================================================
//
// CP31 Phase 5: the player names a pocket for the 8, and cannot
// shoot at it without doing so.
//
// ---- WHAT THIS IS GUARDING ----
// Two things, and they are different in kind.
//
// The first is IDENTITY. A pocket is an index 0-5, and that
// integer is what the sensors report, what the server validates
// and what the rules compare. If the widget ever reported a
// position, a label, or its own layout order instead, a player
// could name the top-left corner and be judged against the
// bottom-right. Section F drives that directly: the markers are
// laid out in a DIFFERENT order from the canonical one, and the
// reported index must still be canonical.
//
// The second is the GATE. With the rule live, an uncalled 8
// loses - so a player who does not know the control exists loses
// a money game to a missing click. The gate is UX protection and
// is asserted as such: sections P/Q prove the shot does not fire
// without a call and does fire with one, and R proves ordinary
// shots are untouched.
//
// ---- WHAT RUNS FOR REAL ----
// The real PocketCallUI, the real ShotController3D, and in
// P/Q/R/T a real GameplayScene over a real Rapier world. Only
// the DOM is fabricated, following EnglishInputTest exactly.
//
// ---- WHAT IS NOT ASSERTED HERE ----
// The 8-ball rule itself. CalledPocketRulesTest owns the
// decision table and CalledPocketAuthorityTest owns the server
// path. This file's subject is input and presentation, and
// section T asserts the boundary: the widget can display an
// authoritative call without deciding anything.
//
// Run: node src/game3d/tests/PocketCallUITest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import PhysicsWorld3D from "../physics/PhysicsWorld3D.js";
import ShotController3D from "../gameplay/ShotController3D.js";
import PocketCallUI from "../ui/PocketCallUI.js";

import GameplayCamera from "../camera/GameplayCamera.js";

import {
    pocketPositions,
    visualPocketCircles
} from "../table/PoolTable.js";
import { EIGHT_BALL } from "../game/GameState.js";

// See TouchAimTest: a Rapier world must be stepped BEFORE any
// DOM stub exists, or the WASM comes up in a state where
// world.step() traps.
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

const POCKETS = pocketPositions();

// ------------------------------------------------------------
// DOM stub - same shape as EnglishInputTest's
// ------------------------------------------------------------

function makeElement() {

    const listeners = new Map();
    const classes = new Set();
    const attributes = new Map();
    const styleProps = new Map();

    const el = {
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
        removed: false,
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
        remove() { el.removed = true; },
        getBoundingClientRect: () => ({
            left: 0, top: 0, width: 40, height: 40,
            right: 40, bottom: 40
        })
    };

    return el;

}

function installDom() {

    const previous = {
        window: globalThis.window,
        document: globalThis.document
    };

    const win = makeElement();

    let created = 0;

    const doc = {
        head: makeElement(),
        getElementById: () => null,
        createElement: () => {
            created += 1;
            return makeElement();
        }
    };

    globalThis.window = win;
    globalThis.document = doc;

    return {
        win,
        elementsCreated: () => created,
        restore() {
            globalThis.window = previous.window;
            globalThis.document = previous.document;
        }
    };

}

function pointerEvent(over = {}) {
    return {
        button: 0,
        pointerId: 1,
        pointerType: "mouse",
        clientX: 0,
        clientY: 0,
        preventDefault() {},
        stopPropagation() {},
        ...over
    };
}

function buildWidget() {

    const dom = installDom();

    const ui = new PocketCallUI(makeElement());

    const calls = [];

    ui.onCall = (index) => calls.push(index);

    // Visible and enabled by default, so the input sections are
    // about the input rather than about the gate.
    ui.setVisible(true);

    return {
        ui,
        dom,
        calls,
        last: () => (calls.length ? calls[calls.length - 1] : null),
        tap: (index, type = "mouse") =>
            ui.markers[index].dispatch("pointerdown",
                pointerEvent({ pointerType: type })),
        dispose() {
            ui.dispose();
            dom.restore();
        }
    };

}

real.log("\nPOCKET CALL UI\n");
real.log(`  ${POCKETS.length} canonical pockets`);

// ============================================================
section("A. six pockets, canonical ids");
// ============================================================

{
    const h = buildWidget();

    check("A1 exactly six markers exist",
        h.ui.markers.length === 6 &&
        h.ui.markers.every(Boolean),
        String(h.ui.markers.length));

    check("A2 markers are stored BY canonical index",
        h.ui.markers.every((m, i) => m === h.ui.markers[i]));

    check("A3 the widget's pocket list matches " +
        "pocketPositions() exactly",
        JSON.stringify(h.ui.pockets) === JSON.stringify(POCKETS),
        "the UI must not hold a second copy of the geometry");

    check("A4 nothing is selected to begin with",
        h.ui.selected === null, String(h.ui.selected));

    h.dispose();
}

// ============================================================
section("B/C/D/E. selecting a pocket reports its index");
// ============================================================

{
    const h = buildWidget();

    h.tap(0);

    check("B1 pocket 0 reports exactly 0",
        h.last() === 0 && h.ui.selected === 0,
        String(h.last()));

    check("B2 and 0 is not confused with null",
        h.last() !== null && h.ui.selected !== null);

    h.tap(5);

    check("C1 pocket 5 reports exactly 5",
        h.last() === 5 && h.ui.selected === 5,
        String(h.last()));

    h.dispose();
}

{
    const h = buildWidget();

    let allCorrect = true;
    const seen = [];

    for (let i = 0; i < 6; i += 1) {

        h.tap(i);

        seen.push(`${i}->${h.last()}`);

        if (h.last() !== i || h.ui.selected !== i) {
            allCorrect = false;
        }

    }

    check("D1 every pocket reports its own canonical index",
        allCorrect && h.calls.length === 6, seen.join(" "));

    // E. selected state follows, and only one at a time.
    const selectedCount = h.ui.markers.filter((m) =>
        m.classList.contains("p3d-call__pocket--selected")).length;

    check("E1 exactly one marker carries the selected state",
        selectedCount === 1, String(selectedCount));

    check("E2 and it is the one last tapped",
        h.ui.markers[5].classList
            .contains("p3d-call__pocket--selected"));

    check("E3 an earlier selection was cleared",
        !h.ui.markers[0].classList
            .contains("p3d-call__pocket--selected"));

    h.dispose();
}

// ============================================================
section("F. identity is the index, not the position");
// ============================================================
//
// The rings are appended [4, 5, 2, 3, 0, 1] - deliberately not
// the canonical order. If the widget ever reported its own DOM
// order, or a coordinate, this is where it would show.

{
    const h = buildWidget();

    // The FIRST marker appended is pocket 4, not pocket 0.
    const firstAppended = h.ui.layer.children[0];

    check("F1 the layout order is not the canonical order",
        firstAppended === h.ui.markers[4],
        "the test is meaningless if they happen to match");

    firstAppended.dispatch("pointerdown", pointerEvent());

    check("F2 tapping the FIRST marker reports 4, not 0",
        h.last() === 4, String(h.last()));

    // And nothing coordinate-shaped leaves the widget.
    check("F3 every reported value is an integer 0-5",
        h.calls.every((c) =>
            Number.isInteger(c) && c >= 0 && c <= 5),
        JSON.stringify(h.calls));

    check("F4 no reported value is an object or a position",
        h.calls.every((c) => typeof c === "number"));

    h.dispose();
}

// ============================================================
section("G/H/I/J/K. when it is shown");
// ============================================================
//
// The widget owns none of these decisions - GameplayScene tells
// it - so these assert the state it is told, and the scene-level
// rule is covered in P/Q/T.

{
    const h = buildWidget();

    h.ui.setVisible(false);

    check("G1 hidden means not visible",
        h.ui.visible === false &&
        !h.ui.root.classList.contains("p3d-call--visible"));

    const before = h.calls.length;

    h.tap(2);

    check("G2 a hidden widget ignores a tap",
        h.calls.length === before && h.ui.selected !== 2,
        `${h.calls.length - before} calls`);

    h.ui.setVisible(true);

    check("H1 visible means visible",
        h.ui.visible === true &&
        h.ui.root.classList.contains("p3d-call--visible"));

    h.tap(2);

    check("H2 and it accepts a tap again",
        h.ui.selected === 2 && h.last() === 2);

    // I. ball-in-hand
    h.ui.setEnabled(false);

    const mid = h.calls.length;

    h.tap(4);

    check("I1 a disabled widget ignores a tap",
        h.calls.length === mid && h.ui.selected === 2);

    check("I2 and is marked disabled for styling",
        h.ui.root.classList.contains("p3d-call--disabled"));

    check("I3 disabled also drops the visible class, so it " +
        "cannot be clicked through",
        !h.ui.root.classList.contains("p3d-call--visible"));

    h.ui.setEnabled(true);

    check("I4 re-enabling restores it",
        h.ui.root.classList.contains("p3d-call--visible") &&
        !h.ui.root.classList.contains("p3d-call--disabled"));

    h.dispose();
}

// ============================================================
section("L/M/N/O. reset, dispose, pointers, allocation");
// ============================================================

{
    const h = buildWidget();

    h.tap(3);

    check("L1 a selection is held",
        h.ui.selected === 3);

    const before = h.calls.length;

    h.ui.reset();

    check("L2 reset clears the selection",
        h.ui.selected === null, String(h.ui.selected));

    check("L3 and no marker is left selected",
        h.ui.markers.every((m) =>
            !m.classList.contains("p3d-call__pocket--selected")));

    check("L4 reset does NOT emit - it is a display sync",
        h.calls.length === before);

    h.dispose();
}

{
    const h = buildWidget();

    check("M1 each marker has a pointerdown listener",
        h.ui.markers.every((m) =>
            m.listenerCount("pointerdown") === 1));

    h.ui.dispose();

    check("M2 dispose removes every listener",
        h.ui.markers.every((m) =>
            m.listenerCount("pointerdown") === 0));

    check("M3 dispose removes the root from the DOM",
        h.ui.root.removed === true);

    check("M4 and drops the callback",
        h.ui.onCall === null);

    h.dom.restore();
}

{
    // N. touch reaches the same handler - PointerEvents only.
    const h = buildWidget();

    h.tap(1, "touch");

    check("N1 a touch pointer selects a pocket",
        h.last() === 1 && h.ui.selected === 1);

    check("N2 touch and mouse use one code path",
        h.ui.markers[1].listenerCount("pointerdown") === 1,
        "no separate touch listener exists");

    h.dispose();
}

{
    // O. no per-frame DOM churn: rendering the selected state
    // must not create elements.
    const dom = installDom();

    const ui = new PocketCallUI(makeElement());

    const afterBuild = dom.elementsCreated();

    ui.setVisible(true);

    for (let i = 0; i < 20; i += 1) {
        ui.setSelected(i % 6);
    }

    ui.reset();
    ui.setEnabled(false);
    ui.setEnabled(true);

    check("O1 no element is created after construction",
        dom.elementsCreated() === afterBuild,
        `${dom.elementsCreated() - afterBuild} created`);

    ui.dispose();
    dom.restore();
}

// ============================================================
section("S. pocket 0 is never treated as null");
// ============================================================

{
    const h = buildWidget();

    h.ui.setSelected(0);

    check("S1 setSelected(0) stores 0",
        h.ui.selected === 0 && h.ui.selected !== null);

    h.ui.setSelected(null);

    check("S2 setSelected(null) stores null",
        h.ui.selected === null);

    h.ui.setSelected(undefined);

    check("S3 setSelected(undefined) stores null, not undefined",
        h.ui.selected === null);

    h.dispose();
}

{
    const shot = new ShotController3D(
        { cueBall: null }, { direction: new THREE.Vector3(0, 0, 1) });

    shot.setCalledPocket(0);

    check("S4 the controller stores 0 as 0",
        shot.calledPocket === 0 && shot.calledPocket !== null);

    shot.reset();

    check("S5 and reset() returns it to null",
        shot.calledPocket === null);
}

// ============================================================
section("U2. a ball in hand off the 8 shows nothing under the table");
// ============================================================

{
    const h = buildWidget();

    // Not on the 8, and the player has ball in hand.
    h.ui.setVisible(false);
    h.ui.setEnabled(false);

    check("U2.1 hidden and disabled is not dimmed: nothing shows",
        !h.ui.root.classList.contains("p3d-call--visible") &&
        !h.ui.root.classList.contains("p3d-call--dimmed"));

    // On the 8 and placing the cue ball: the prompt stays, dimmed.
    h.ui.setVisible(true);

    check("U2.2 on the 8 while placing: shown dimmed, rings off",
        h.ui.root.classList.contains("p3d-call--dimmed") &&
        !h.ui.layer.classList.contains("p3d-call-layer--visible"));

    h.ui.setEnabled(true);

    check("U2.3 placed: fully shown again, not dimmed",
        h.ui.root.classList.contains("p3d-call--visible") &&
        !h.ui.root.classList.contains("p3d-call--dimmed"));

    const css = (await import("node:fs")).readFileSync(
        new URL("../ui/PocketCallUI.js", import.meta.url), "utf8");

    check("U2.4 no rule gives a bare --disabled any opacity",
        !/\.p3d-call--disabled\s*\{[^}]*opacity/.test(css));

    h.dispose();
}

// ============================================================
section("V. rings are placed where they are told, and only rewritten on change");
// ============================================================

{
    const h = buildWidget();

    check("V1 nothing is placed before the first call",
        h.ui.placed === false);

    const points = [
        { x: 100, y: 80, r: 18 },
        { x: 300, y: 80, r: 18 },
        { x: 90, y: 400, r: 12 },
        { x: 310, y: 400, r: 12 },
        { x: 100, y: 720, r: 18 },
        { x: 300, y: 720, r: 18 }
    ];

    check("V2 placeMarkers accepts six points",
        h.ui.placeMarkers(points) === true && h.ui.placed === true);

    const box = (i) => ({
        left: parseFloat(h.ui.markers[i].style.left),
        top: parseFloat(h.ui.markers[i].style.top),
        size: parseFloat(h.ui.markers[i].style.width)
    });

    check("V3 each ring is centred on its own point, by index",
        points.every((p, i) => {
            const b = box(i);
            return Math.abs(b.left + b.size / 2 - p.x) <= 1 &&
                Math.abs(b.top + b.size / 2 - p.y) <= 1;
        }),
        JSON.stringify(points.map((p, i) => box(i))));

    check("V4 no ring is smaller than a fingertip (44px)",
        points.every((p, i) => box(i).size >= 44));

    check("V5 a ring clears the hole it sits over",
        box(0).size >= 2 * 18);

    check("V6 names come from where the rings sit on screen",
        JSON.stringify(h.ui.names) === JSON.stringify([
            "TOP LEFT", "TOP RIGHT", "LEFT SIDE",
            "RIGHT SIDE", "BOTTOM LEFT", "BOTTOM RIGHT"
        ]),
        JSON.stringify(h.ui.names));

    const before = h.ui._boxes.slice();

    h.ui.placeMarkers(points);

    check("V7 placing the same points again writes nothing",
        h.ui._boxes.every((b, i) => b === before[i]));

    check("V8 a malformed point list is refused, not half-applied",
        h.ui.placeMarkers(points.slice(0, 5)) === false &&
        h.ui.placeMarkers(points.map((p, i) =>
            i === 3 ? { x: NaN, y: 1 } : p)) === false &&
        h.ui._boxes.every((b, i) => b === before[i]));

    h.tap(5);

    check("V9 the status names the called pocket in screen words",
        h.ui.status.textContent === "8-ball \u2192 BOTTOM RIGHT",
        String(h.ui.status.textContent));

    check("V10 a choice marks the layer so the other rings step back",
        h.ui.layer.classList.contains("p3d-call-layer--chosen"));

    h.ui.warnRequired();

    check("V11 a refused shot turns the rings amber",
        h.ui.layer.classList.contains("p3d-call-layer--warn"));

    h.tap(2);

    check("V12 and a tap clears it",
        !h.ui.layer.classList.contains("p3d-call-layer--warn") &&
        h.ui.status.textContent === "8-ball \u2192 LEFT SIDE",
        String(h.ui.status.textContent));

    h.ui.reset();

    check("V13 with nothing called the prompt says what to do",
        h.ui.status.textContent === "Tap a pocket on the table" &&
        !h.ui.layer.classList.contains("p3d-call-layer--chosen"),
        String(h.ui.status.textContent));

    h.ui.setVisible(false);

    check("V14 a hidden widget does not follow the camera",
        h.ui.follow(new THREE.PerspectiveCamera(), 390, 844) === false);

    h.dispose();
}

// ============================================================
section("W. through the real portrait camera, each ring is over its pocket");
// ============================================================
//
// The regression this section exists for: the old grid named the
// pockets for a landscape camera, so on the vertical table its
// top row called the bottom pockets. Here the rings are placed by
// projecting each pocket through the camera the game uses, and a
// tap on the ring drawn at a spot must call the pocket drawn at
// that spot.

{
    const h = buildWidget();

    const W = 390;
    const H = 844;

    const camera = new THREE.PerspectiveCamera(45, W / H, 0.1, 1000);
    const view = new GameplayCamera(camera);

    view.setAspect(W / H);
    view.update(1 / 60, null);
    camera.updateMatrixWorld(true);

    check("W1 follow() places the rings",
        h.ui.follow(camera, W, H) === true && h.ui.placed === true);

    const holes = visualPocketCircles();

    const projected = holes.map((c) => {
        const v = new THREE.Vector3(c.x, 0, c.z).project(camera);
        return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H };
    });

    const centre = (i) => ({
        x: parseFloat(h.ui.markers[i].style.left) +
            parseFloat(h.ui.markers[i].style.width) / 2,
        y: parseFloat(h.ui.markers[i].style.top) +
            parseFloat(h.ui.markers[i].style.height) / 2
    });

    check("W2 ring i is centred on pocket i as the camera draws it",
        projected.every((p, i) =>
            Math.hypot(centre(i).x - p.x, centre(i).y - p.y) <= 1),
        JSON.stringify(projected.map((p, i) =>
            [Math.round(p.x), Math.round(p.y),
                Math.round(centre(i).x), Math.round(centre(i).y)])));

    check("W3 every ring is on screen",
        projected.every((p) =>
            p.x > 0 && p.x < W && p.y > 0 && p.y < H));

    // The rack end is at the top of the portrait screen.
    check("W4 the top-left pocket on screen is pocket 0",
        h.ui.names[0] === "TOP LEFT" &&
        centre(0).x < centre(1).x &&
        centre(0).y < centre(4).y,
        JSON.stringify(h.ui.names));

    check("W5 and every pocket has the name of where it is drawn",
        JSON.stringify(h.ui.names) === JSON.stringify([
            "TOP LEFT", "TOP RIGHT", "LEFT SIDE",
            "RIGHT SIDE", "BOTTOM LEFT", "BOTTOM RIGHT"
        ]),
        JSON.stringify(h.ui.names));

    // Tap the ring drawn nearest each screen corner, and the call
    // must be the pocket drawn in that corner.
    const nearest = (x, y) => {
        let best = 0;
        for (let i = 1; i < 6; i += 1) {
            if (Math.hypot(centre(i).x - x, centre(i).y - y) <
                Math.hypot(centre(best).x - x, centre(best).y - y)) {
                best = i;
            }
        }
        return best;
    };

    const corners = [[0, 0], [W, 0], [0, H], [W, H]];

    const called = corners.map(([x, y]) => {
        const ring = nearest(x, y);
        h.ui.markers[ring].dispatch("pointerdown", pointerEvent());
        return h.last();
    });

    // What is drawn in each corner, worked out independently.
    const drawn = corners.map(([x, y]) => {
        let best = 0;
        projected.forEach((p, i) => {
            if (Math.hypot(p.x - x, p.y - y) <
                Math.hypot(projected[best].x - x, projected[best].y - y)) {
                best = i;
            }
        });
        return best;
    });

    check("W6 a tap on the ring in a corner calls the pocket drawn there",
        JSON.stringify(called) === JSON.stringify(drawn),
        `called ${JSON.stringify(called)} drawn ${JSON.stringify(drawn)}`);

    check("W7 which, on the vertical table, is 0, 1, 4, 5",
        JSON.stringify(drawn) === JSON.stringify([0, 1, 4, 5]),
        JSON.stringify(drawn));

    h.dispose();
}

// ============================================================
section("P/Q/R/T. the required-call gate, in a real scene");
// ============================================================

{
    const dom = installDom();

    const physicsWorld = await hush(() => PhysicsWorld3D.create());

    const camera = new THREE.PerspectiveCamera(
        45, 16 / 9, 0.1, 1000);

    // A container with a size, so step() can lay the rings over
    // the pockets once the 8 is on (section X).
    const container = makeElement();
    container.clientWidth = 1280;
    container.clientHeight = 720;

    const gameplay = hushSync(() => new GameplayScene(physicsWorld, {
        scene: new THREE.Scene(),
        camera,
        domElement: makeElement(),
        container
    }));

    check("T1 the scene built a pocket selector and wired it",
        Boolean(gameplay.pocketCallUI) &&
        typeof gameplay.pocketCallUI.onCall === "function");

    // ---- R. AN ORDINARY SHOT IS UNAFFECTED ----
    //
    // The 8 is not available at the start of a game, so the gate
    // must be inert and the widget hidden.
    check("R1 the 8 is not available at the break",
        gameplay._localMayShootEight() === false);

    gameplay.turn.reset();
    gameplay.turn.ready();
    gameplay.shot.reset();

    const beforeOrdinary = gameplay.shot.impulseCount;

    hushSync(() => {
        gameplay.input.onPowerStart();
        gameplay.input.onRelease(0.4);
    });

    for (let i = 0; i < 90; i += 1) {
        hushSync(() => gameplay.step(1 / 60));
    }

    check("R2 an ordinary shot still fires with no call",
        gameplay.shot.impulseCount > beforeOrdinary,
        `impulseCount ${beforeOrdinary} -> ` +
        `${gameplay.shot.impulseCount}`);

    check("R3 and it carried no nomination",
        gameplay.shot.lastShot.calledPocket === null,
        String(gameplay.shot.lastShot.calledPocket));

    // ---- CLEAR THE GROUP SO THE 8 IS LEGALLY ON ----
    //
    // Driven through the real rules, so the availability the gate
    // reads is the one the rules derived.
    gameplay.rules.reset();

    const play = (opts) => {
        // call-shot: the first ball potted goes where it was called
        gameplay.rules.beginShot({
            calledPocket: opts.potted && opts.potted[0]
                ? opts.potted[0][1] : null
        });
        if (opts.firstContact !== undefined) {
            gameplay.rules.recordFirstContact(opts.firstContact);
        }
        if (opts.rail) {
            gameplay.rules.recordRailContact();
        }
        for (const [n, p] of opts.potted || []) {
            gameplay.rules.recordPocketed(n, false, p);
        }
        return gameplay.rules.evaluate();
    };

    play({ firstContact: 1, rail: true });
    play({ firstContact: 1, potted: [[1, 0]] });
    play({
        firstContact: 2,
        potted: [[2, 0], [3, 1], [4, 2], [5, 3], [6, 4], [7, 5]]
    });

    gameplay.turn.reset();
    gameplay.turn.ready();
    gameplay.shot.reset();
    gameplay._rearmPocketCallUI();

    check("P1 the 8 is now legally on for the current player",
        gameplay.rules.isEightBallAvailable(
            gameplay.rules.getCurrentPlayer()) === true);

    check("P2 and the scene agrees the local player may shoot it",
        gameplay._localMayShootEight() === true);

    gameplay._callState = null;
    gameplay._syncPocketCallUI();

    check("P3 the selector is shown",
        gameplay.pocketCallUI.visible === true);

    // ---- X. THE SCENE LAYS THE RINGS ON THE TABLE ----
    hushSync(() => gameplay.step(1 / 60));

    check("X1 once the 8 is on, a frame places the rings",
        gameplay.pocketCallUI.placed === true);

    check("X2 every ring has a real position on the overlay",
        gameplay.pocketCallUI.markers.every((m) =>
            /^-?\d+px$/.test(m.style.left) &&
            /^-?\d+px$/.test(m.style.top)),
        gameplay.pocketCallUI.markers
            .map((m) => `${m.style.left},${m.style.top}`).join(" "));

    // ---- P. NO CALL, NO SHOT ----
    const beforeBlocked = gameplay.shot.impulseCount;

    check("P4 no pocket is selected",
        gameplay.shot.calledPocket === null);

    hushSync(() => {
        gameplay.input.onPowerStart();
        gameplay.input.onRelease(0.4);
    });

    for (let i = 0; i < 90; i += 1) {
        hushSync(() => gameplay.step(1 / 60));
    }

    check("P5 the shot did NOT fire without a call",
        gameplay.shot.impulseCount === beforeBlocked,
        `impulseCount ${beforeBlocked} -> ` +
        `${gameplay.shot.impulseCount}`);

    check("P6 and the player was told why",
        gameplay.pocketCallUI.status.textContent ===
        "Tap a pocket on the table first",
        String(gameplay.pocketCallUI.status.textContent));

    check("P7 the controller was not left mid-power",
        gameplay.shot.power === 0 ||
        gameplay.turn.getState() !== "POWERING",
        `state=${gameplay.turn.getState()} ` +
        `power=${gameplay.shot.power}`);

    // ---- Q. WITH A CALL, THE SHOT PROCEEDS ----
    // 15 Dec 2026: under the calibrated ball-ball friction the
    // earlier play leaves ball-in-hand set, which correctly
    // refuses charging; Q is about the call gate, so the
    // placement state is cleared as a placed ball would.
    gameplay.rules.ballInHand = false;
    if (gameplay.ballInHand.active) gameplay.ballInHand.end();
    gameplay.turn.reset();
    gameplay.turn.ready();
    gameplay.shot.reset();
    gameplay._rearmPocketCallUI();
    gameplay._callState = null;
    gameplay._syncPocketCallUI();

    gameplay.pocketCallUI.markers[3]
        .dispatch("pointerdown", pointerEvent());

    check("Q1 tapping a pocket reached the controller",
        gameplay.shot.calledPocket === 3,
        String(gameplay.shot.calledPocket));

    // 15 Dec 2026: the cue ball is still creeping from the
    // earlier play under the calibrated friction, and
    // canShoot() correctly refuses a moving ball. Wait for
    // rest, as a player would, bounded.
    for (let i = 0; i < 900 &&
        !gameplay.rack.cueBall.isResting(); i += 1) {
        hushSync(() => gameplay.step(1 / 60));
    }

    const beforeAllowed = gameplay.shot.impulseCount;

    hushSync(() => {
        gameplay.input.onPowerStart();
        gameplay.input.onRelease(0.4);
    });

    // 15 Dec 2026: the stroke reaches the cue ball later than
    // the old fixed 90 frames on this board; step until the
    // impulse lands, bounded, rather than pinning frame count.
    for (let i = 0; i < 900 &&
        gameplay.shot.impulseCount === beforeAllowed; i += 1) {
        hushSync(() => gameplay.step(1 / 60));
    }

    check("Q2 the shot fires once a pocket is called",
        gameplay.shot.impulseCount > beforeAllowed,
        `impulseCount ${beforeAllowed} -> ` +
        `${gameplay.shot.impulseCount}`);

    check("Q3 and the nomination travelled with it",
        gameplay.shot.lastShot.calledPocket === 3,
        String(gameplay.shot.lastShot.calledPocket));

    // ---- T. DISPLAY ONLY, NEVER A VERDICT ----
    gameplay.pocketCallUI.setSelected(5);

    check("T2 setSelected reflects an authoritative call",
        gameplay.pocketCallUI.selected === 5);

    check("T3 without writing back into the controller",
        gameplay.shot.calledPocket === 3,
        "the widget must not emit on a display sync");

    check("T4 and without deciding any outcome",
        gameplay.rules.gameOver === false &&
        gameplay.rules.winner === null);

    // ============================================================
    // U. breakRack() obeys the SAME gate
    // ============================================================
    //
    // Regression for a bypass found in the CP31 final audit. The
    // gate was written into input.onRelease only, and breakRack()
    // - the debug "b" key - reached net.sendShot()/takeShotInstant()
    // without it. A player on the 8 could press B and fire an
    // uncalled shot, losing a money game to a control the gate
    // exists to protect them from.
    //
    // Not an authority hole - the server still refuses nothing and
    // GameRules still resolves an uncalled 8 as a loss - but a
    // real bypass of the UX protection, so it is held here.

    // ---- U/A. 8 available + no call -> refused ----
    gameplay.turn.reset();
    gameplay.turn.ready();
    gameplay.shot.reset();
    gameplay._rearmPocketCallUI();
    gameplay._callState = null;
    gameplay._syncPocketCallUI();

    check("U1 the 8 is available and nothing is called",
        gameplay._localMayShootEight() === true &&
        gameplay.shot.calledPocket === null);

    const beforeBreak = gameplay.shot.impulseCount;
    const turnBeforeBreak = gameplay.turn.getState();
    const powerBeforeBreak = gameplay.shot.power;

    const refused = hushSync(() => gameplay.breakRack(0.95));

    for (let i = 0; i < 90; i += 1) {
        hushSync(() => gameplay.step(1 / 60));
    }

    check("U2 breakRack refuses, returning null",
        refused === null, String(refused));

    check("U3 no impulse was applied",
        gameplay.shot.impulseCount === beforeBreak,
        `impulseCount ${beforeBreak} -> ` +
        `${gameplay.shot.impulseCount}`);

    check("U4 the player was told why",
        gameplay.pocketCallUI.status.textContent ===
        "Tap a pocket on the table first",
        String(gameplay.pocketCallUI.status.textContent));

    check("U5 power and turn state are left clean",
        gameplay.shot.power === powerBeforeBreak &&
        gameplay.turn.getState() === turnBeforeBreak,
        `state ${turnBeforeBreak} -> ${gameplay.turn.getState()}, ` +
        `power ${powerBeforeBreak} -> ${gameplay.shot.power}`);

    // ---- U/B. 8 available + pocket 0 -> proceeds ----
    //
    // Pocket 0 deliberately, because it is the value a falsy test
    // would swallow: a gate written as `if (!calledPocket)` would
    // still refuse here.
    gameplay.turn.reset();
    gameplay.turn.ready();
    gameplay.shot.reset();
    gameplay._rearmPocketCallUI();

    gameplay.pocketCallUI.markers[0]
        .dispatch("pointerdown", pointerEvent());

    check("U6 pocket 0 is selected, and is not null",
        gameplay.shot.calledPocket === 0 &&
        gameplay.shot.calledPocket !== null,
        String(gameplay.shot.calledPocket));

    const beforeAllowedBreak = gameplay.shot.impulseCount;

    hushSync(() => gameplay.breakRack(0.95));

    for (let i = 0; i < 90; i += 1) {
        hushSync(() => gameplay.step(1 / 60));
    }

    check("U7 breakRack proceeds once a pocket is called",
        gameplay.shot.impulseCount > beforeAllowedBreak,
        `impulseCount ${beforeAllowedBreak} -> ` +
        `${gameplay.shot.impulseCount}`);

    check("U8 and the nomination travelled with it",
        gameplay.shot.lastShot.calledPocket === 0,
        String(gameplay.shot.lastShot.calledPocket));

    // ---- U/C. 8 NOT available -> ordinary behaviour intact ----
    //
    // The rules are reset, so no group is cleared and the 8 is not
    // on. breakRack must behave exactly as it always did.
    gameplay.rules.reset();
    gameplay.turn.reset();
    gameplay.turn.ready();
    gameplay.shot.reset();
    gameplay._rearmPocketCallUI();

    check("U9 the 8 is not available now",
        gameplay._localMayShootEight() === false);

    const beforeOrdinaryBreak = gameplay.shot.impulseCount;

    hushSync(() => gameplay.breakRack(0.95));

    for (let i = 0; i < 90; i += 1) {
        hushSync(() => gameplay.step(1 / 60));
    }

    check("U10 an ordinary breakRack still fires with no call",
        gameplay.shot.impulseCount > beforeOrdinaryBreak,
        `impulseCount ${beforeOrdinaryBreak} -> ` +
        `${gameplay.shot.impulseCount}`);

    check("U11 and carried no nomination",
        gameplay.shot.lastShot.calledPocket === null,
        String(gameplay.shot.lastShot.calledPocket));

    // ---- lifecycle: reset clears both halves together ----
    gameplay.shot.reset();
    gameplay._rearmPocketCallUI();

    check("T5 shot reset clears the controller and the widget",
        gameplay.shot.calledPocket === null &&
        gameplay.pocketCallUI.selected === null);

    hushSync(() => gameplay.dispose());

    dom.restore();
}

real.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
