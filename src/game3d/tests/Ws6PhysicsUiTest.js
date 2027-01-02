// ============================================================
// WS6 - PHYSICS + UI (2026-12-12)
// ============================================================
//
// P0 first: the player shot must fire - an always-visible power
// bar + a SHOOT button as a backup to drag - then the aim
// preview, spin, determinism, cushion/corner rattle, break,
// shot-clock warning and result-screen actions.
//
// ---- WHAT RUNS FOR REAL ----
// The real GameplayScene over a real Rapier world, the real
// ShotController3D / AimController3D / PocketController, the
// real UI widgets. Only the DOM is fabricated (TouchAimTest's
// rule: warm one Rapier world BEFORE the stub exists, or the
// WASM traps). No gameplay behaviour is stubbed, and no
// assertion here is satisfied by reading source text.
//
// Run: node src/game3d/tests/Ws6PhysicsUiTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import PhysicsWorld3D from "../physics/PhysicsWorld3D.js";
import AimController3D, {
    cueAfterContact,
    pocketForShot,
    POCKET_PREVIEW_DEFAULT
} from "../gameplay/AimController3D.js";
import {
    resolveShootPower,
    canShootInput,
    DEFAULT_SHOOT_POWER,
    MIN_SHOT_POWER
} from "../gameplay/ShotInput.js";
import { MIN_SHOT_POWER as INPUT_MIN } from "../gameplay/InputController3D.js";
import { SHOT } from "../gameplay/ShotController3D.js";
import {
    cushionEnglishKick,
    cushionInwardNormal,
    CUSHION_TOUCH_IMPULSE
} from "../physics/CushionEnglish.js";
import { TOUCH_IMPULSE } from "../game/ContactTracker.js";
import {
    shouldRattleOut,
    RATTLE_MIN_SPEED,
    RATTLE_LATERAL_FRACTION,
    RATTLE_COOLDOWN_SUBSTEPS
} from "../gameplay/PocketController.js";
import { computeRackPositions, HEAD_SPOT_Z } from "../balls/PoolRack.js";
import { TurnClock, SHOT_CLOCK_WARNING_SECONDS } from "../network/TurnClock.js";
import GameRules from "../game/GameRules.js";
import { buildHudModel } from "../ui/HudModel.js";
import GameplayHUD from "../ui/GameplayHUD.js";
import CueBallEnglishUI from "../ui/CueBallEnglishUI.js";
import FineAim from "../ui/FineAim.js";
import MatchResultView from "../ui/MatchResultView.js";
import { makeDocument } from "../ui/tests/ProgressionUiTestSupport.js";

{
    const warm = await PhysicsWorld3D.create();
    warm.step(1 / 60);
    warm.dispose();
}

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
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

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ------------------------------------------------------------
// DOM stub: richer than ProgressionUiTestSupport's - the HUD
// and the widgets use classList and style.setProperty.
// ------------------------------------------------------------

function makeElement(rect) {

    const listeners = new Map();
    const classes = new Set();
    const attrs = Object.create(null);

    const el = {
        tagName: "DIV",
        className: "",
        textContent: "",
        id: "",
        children: [],
        style: {
            setProperty(name, value) {
                el.style[name] = value;
            }
        },
        classList: {
            toggle(name, on) {
                if (on === undefined) {
                    if (classes.has(name)) {
                        classes.delete(name);
                    } else {
                        classes.add(name);
                    }
                } else if (on) {
                    classes.add(name);
                } else {
                    classes.delete(name);
                }
            },
            add(name) { classes.add(name); },
            remove(name) { classes.delete(name); },
            contains: (name) => classes.has(name)
        },
        setAttribute(name, value) {
            attrs[String(name)] = String(value);
        },
        getAttribute(name) {
            return Object.prototype.hasOwnProperty.call(attrs, String(name))
                ? attrs[String(name)]
                : null;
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
        dispatch(type, event = {}) {
            for (const fn of [...(listeners.get(type) ?? [])]) {
                fn(event);
            }
            return (listeners.get(type) ?? []).length;
        },
        click() {
            for (const fn of [...(listeners.get("click") ?? [])]) {
                fn({ detail: 1, preventDefault() {}, stopPropagation() {} });
            }
        },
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
        remove() {},
        getBoundingClientRect: () => rect
    };

    return el;

}

function installDom(width, height) {

    const previous = {
        window: globalThis.window,
        document: globalThis.document
    };

    const viewport = {
        left: 0, top: 0, width, height,
        right: width, bottom: height
    };

    const win = makeElement(viewport);

    const doc = {
        head: makeElement(viewport),
        getElementById: () => null,
        createElement: (tag) => makeElement(viewport)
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
        clientX: 400,
        clientY: 300,
        preventDefault() {},
        stopPropagation() {},
        ...over
    };
}

/** A real scene on a real camera, stub canvas + container. */
async function buildScene(dom) {

    const physicsWorld = await hush(() => PhysicsWorld3D.create());

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100);
    camera.position.set(0, 8, 8);
    camera.lookAt(0, 0, 0);

    const canvas = dom.doc.createElement("canvas");
    const container = dom.doc.createElement("div");

    const g = await hush(() => new GameplayScene(physicsWorld, {
        scene,
        camera,
        domElement: canvas,
        container
    }));

    return { g, canvas, container };

}

function settle(g, maxFrames = 60 * 40) {
    for (let i = 0; i < maxFrames; i += 1) {
        g.step(1 / 60);
        if (g.turn.getState() === "AIMING" &&
            g.rack.balls.every((b) =>
                g.pockets.isPocketed(b) ||
                g.pockets.isAnimating(b) ||
                b.isResting())) {
            return i;
        }
    }
    return -1;
}

function aimReady(g) {
    if (g.turn.getState() !== "AIMING") {
        g.turn.ready();
    }
    return g.turn.getState() === "AIMING";
}

console.log("\nWS6 - PHYSICS + UI\n");

// ============================================================
section("A. ShotInput: the button's power and its gates");
// ============================================================

{
    check("A1 no charge means a medium stroke, not a dribble",
        resolveShootPower(0) === DEFAULT_SHOOT_POWER &&
        DEFAULT_SHOOT_POWER === 0.55); // 2026-12-15: medium-firm, displayed + remembered (PracticeFeelTest)
    check("A2 a charge below the threshold falls back too",
        resolveShootPower(0.01) === DEFAULT_SHOOT_POWER);
    check("A3 a real charge is respected, not replaced",
        resolveShootPower(0.8) === 0.8);
    check("A4 a NaN charge falls back instead of poisoning the shot",
        resolveShootPower(NaN) === DEFAULT_SHOOT_POWER);
    check("A5 full power stays full power",
        resolveShootPower(1) === 1 && resolveShootPower(2) === 1);
    check("A6 one threshold everywhere: ShotInput, canvas input and the shot controller agree",
        MIN_SHOT_POWER === INPUT_MIN &&
        MIN_SHOT_POWER === SHOT.MIN_POWER &&
        MIN_SHOT_POWER === 0.02);
    check("A7 every gate term can refuse a shot",
        canShootInput({ hasFired: false, cueResting: true, ballInHand: false, turnCanAim: true, humanMayAct: true }) === true &&
        canShootInput({ hasFired: true, cueResting: true, ballInHand: false, turnCanAim: true, humanMayAct: true }) === false &&
        canShootInput({ hasFired: false, cueResting: false, ballInHand: false, turnCanAim: true, humanMayAct: true }) === false &&
        canShootInput({ hasFired: false, cueResting: true, ballInHand: true, turnCanAim: true, humanMayAct: true }) === false &&
        canShootInput({ hasFired: false, cueResting: true, ballInHand: false, turnCanAim: false, humanMayAct: true }) === false &&
        canShootInput({ hasFired: false, cueResting: true, ballInHand: false, turnCanAim: true, humanMayAct: false }) === false);
    // 2026-12-14: SHOOT readiness includes the called pocket
    // and the network gate; both default open for offline.
    check("A8 pocket-call and network terms can refuse a shot",
        canShootInput({ hasFired: false, cueResting: true, ballInHand: false, turnCanAim: true, humanMayAct: true, pocketReady: false }) === false &&
        canShootInput({ hasFired: false, cueResting: true, ballInHand: false, turnCanAim: true, humanMayAct: true, networkReady: false }) === false &&
        canShootInput({ hasFired: false, cueResting: true, ballInHand: false, turnCanAim: true, humanMayAct: true, pocketReady: true, networkReady: true }) === true);
}

// ============================================================
section("B. P0: aim -> power -> shoot moves the cue ball");
// ============================================================

{
    const dom = installDom(800, 600);

    const { g, canvas, container } = await buildScene(dom);

    // The constructor already readies the turn (AIMING), so a
    // refusal needs a turn that is not aiming: reset it.
    g.turn.reset();
    check("B1 while the turn is WAITING the button refuses",
        g.shootFromButton() === false);
    g.turn.ready();

    await hush(() => g.resetGame());

    check("B2 the turn is aiming after reset",
        aimReady(g));

    // One frame: _syncShotControls runs in step().
    g.step(1 / 60);

    check("B3 the power bar is VISIBLE while aiming - not hidden until a drag",
        g.powerUI && !g.powerUI.root.classList.contains("p3d-hidden"),
        g.powerUI ? "power root classes hidden" : "no powerUI");
    check("B4 the SHOOT button is visible while aiming",
        g.shootButton && !g.shootButton.root.classList.contains("p3d-hidden"),
        g.shootButton ? "shoot root hidden" : "no shootButton");
    check("B5 the SHOOT button is enabled while aiming",
        g.shootButton && g.shootButton.enabled === true);

    const start = g.rack.cueBall.getPosition();

    // The button with nothing charged: a medium stroke, fired
    // by tapping the button itself - not by calling the scene.
    g.shootButton.root.click();

    check("B6 SHOOT with no charge fires, at the default power",
        g.shot.getPower() === DEFAULT_SHOOT_POWER &&
        (g.turn.getState() === "SHOOTING" ||
            g.turn.getState() === "BALLS_MOVING"),
        `power=${g.shot.getPower()} state=${g.turn.getState()}`);

    const frames = settle(g);

    const end = g.rack.cueBall.getPosition();

    check("B7 and the cue ball actually moved",
        frames >= 0 &&
        Math.hypot(end.x - start.x, end.z - start.z) > 0.5,
        `frames=${frames} moved=${Math.hypot(end.x - start.x, end.z - start.z).toFixed(2)}`);

    // A medium break fouls (too few balls to a rail): ball in
    // hand, correctly. Place the cue ball to go on - the shot
    // fired, the rules did their job.
    if (g.ballInHand.active) {
        const placed = g.placeCueBall({ x: 0, z: 2.4 });
        check("B7b ball in hand after the weak break is placed again",
            placed.placed === true, JSON.stringify(placed));
        g.step(1 / 60);
    }

    // ---- the drag still fires, at the charged power ----
    aimReady(g);
    g.step(1 / 60);

    const dragStart = g.rack.cueBall.getPosition();

    canvas.dispatch("pointerdown", pointerEvent({ clientX: 400, clientY: 300 }));
    dom.win.dispatch("pointermove", pointerEvent({ clientX: 400, clientY: 450 }));
    dom.win.dispatch("pointerup", pointerEvent({ clientX: 400, clientY: 450 }));

    const dragPower = g.shot.getPower();

    check("B8 a canvas drag charges and releases a shot",
        dragPower > 0.5 && dragPower <= 1 &&
        (g.turn.getState() === "SHOOTING" || g.turn.getState() === "BALLS_MOVING"),
        `power=${dragPower} state=${g.turn.getState()}`);

    settle(g);

    const dragEnd = g.rack.cueBall.getPosition();

    check("B9 and the dragged shot moves the cue ball too",
        Math.hypot(dragEnd.x - dragStart.x, dragEnd.z - dragStart.z) > 0.5);

    // The dragged shot may foul again; place the ball if so,
    // so the checks below test the button and not the rules.
    if (g.ballInHand.active) {
        g.placeCueBall({ x: 0, z: 2.4 });
        g.step(1 / 60);
    }

    // ---- a second tap cannot double-strike ----
    aimReady(g);
    g.step(1 / 60);
    // 2026-12-15: with ball-ball friction calibrated 0.18 -> 0.06
    // the drag shot above now pots the 11 and assigns a group, so
    // the call-shot gate correctly refuses an uncalled shot.
    // Name a pocket so B10/B11 test the button, not the call gate.
    g.shot.setCalledPocket(0);
    g.shot.setPower(0.5);
    const first = g.shootFromButton();
    const second = g.shootFromButton();

    check("B10 a second SHOOT tap in the same stroke is refused",
        first === true && second === false,
        `first=${first} second=${second}`);

    settle(g);

    // ---- the button hides while the balls move ----
    aimReady(g);
    g.step(1 / 60);
    g.shot.setCalledPocket(0); // see B10 note, 2026-12-15
    g.shootFromButton();
    g.step(1 / 60);

    check("B11 the button hides while balls are moving",
        g.shootButton.root.classList.contains("p3d-hidden"));

    settle(g);

    if (g.ballInHand.active) {
        g.placeCueBall({ x: 0, z: 2.4 });
    }
    g.step(1 / 60);

    check("B12 and it comes back when the next aim starts",
        !g.shootButton.root.classList.contains("p3d-hidden"));

    dom.restore();
}

// ============================================================
section("C. Aim preview: cue ball after contact + pocket");
// ============================================================

{
    const headOn = cueAfterContact({ x: 0, z: -1 }, { x: 0, z: -1 }, 0);
    check("C1 head-on, centre ball: the cue ball stops dead",
        headOn.x === 0 && headOn.z === 0 && headOn.speed === 0);

    const cut = cueAfterContact({ x: 0, z: -1 }, { x: 0.7071, z: -0.7071 }, 0);
    check("C2 a 45-degree cut: the cue ball leaves at right angles to the object ball, keeping ~71% of its speed",
        Math.abs(cut.x + 0.7071) < 0.01 && Math.abs(cut.z + 0.7071) < 0.01 &&
        Math.abs(cut.speed - 0.7071) < 0.01,
        `(${cut.x.toFixed(3)}, ${cut.z.toFixed(3)}) speed=${cut.speed.toFixed(3)}`);

    const follow = cueAfterContact({ x: 0, z: -1 }, { x: 0.7071, z: -0.7071 }, 1);
    const draw = cueAfterContact({ x: 0, z: -1 }, { x: 0.7071, z: -0.7071 }, -1);
    check("C3 follow bends the departure toward the object ball's line, draw bends it back",
        follow.z < cut.z && draw.z > cut.z,
        `follow z=${follow.z.toFixed(3)} cut z=${cut.z.toFixed(3)} draw z=${draw.z.toFixed(3)}`);
    check("C4 the bend is symmetric in the departure vector, for follow and draw alike",
        near(
            Math.hypot(follow.x - cut.x, follow.z - cut.z),
            Math.hypot(draw.x - cut.x, draw.z - cut.z),
            1e-3
        ),
        `follow delta=${Math.hypot(follow.x - cut.x, follow.z - cut.z).toFixed(3)} draw delta=${Math.hypot(draw.x - cut.x, draw.z - cut.z).toFixed(3)}`);

    check("C5 a ball rolling at the side pocket names it",
        pocketForShot({ x: 0, z: 0 }, { x: 1, z: 0 })?.index === 3);
    check("C6 a ball rolling at a corner pocket names it",
        pocketForShot({ x: 0, z: -2 }, { x: 0.6, z: -0.8 })?.index === 1,
        JSON.stringify(pocketForShot({ x: 0, z: -2 }, { x: 0.6, z: -0.8 })));
    check("C7 a line between two pockets names neither",
        pocketForShot({ x: 0, z: 0 }, { x: 0, z: -1 }) === null);
    check("C8 a ball rolling away from every pocket names none",
        pocketForShot({ x: 0, z: 0 }, { x: -0.7, z: 0.7 }) === null);

    // The real guides, on the real controller.
    const aim = new AimController3D(new THREE.Scene());
    const fakeBall = { getPosition: () => ({ x: 2.2, z: 0 }) };
    aim.direction.set(1, 0, 0);
    const pred = aim.predict({ x: 0, y: 0, z: 0 }, [fakeBall]);

    check("C9 predict() names the pocket the object ball is heading for",
        pred.objectPocket === 3 && pred.ball === fakeBall,
        `pocket=${pred.objectPocket}`);
    check("C10 and the cue ball's departure is on the prediction",
        pred.cueAfterSpeed === 0 && pred.cueAfterDirection.x === 0);

    aim.updateGuides({ x: 0, y: 0, z: 0 });

    check("C11 Step420C: no target ring while aiming by default",
        aim.pocketRing.visible === false);

    check("C12 the preview flag defaults OFF (Sir issue 7)",
        POCKET_PREVIEW_DEFAULT === false && aim.pocketPreview === false);

    aim.pocketPreview = true;
    aim.updateGuides({ x: 0, y: 0, z: 0 });
    check("C12b one flag still draws it on the predicted pocket",
        aim.pocketRing.visible === true &&
        near(aim.pocketRing.position.x, 2.4) &&
        near(aim.pocketRing.position.z, 0));

    aim.pocketPreview = false;
    aim.updateGuides({ x: 0, y: 0, z: 0 });

    check("C13 and one flag switches the pocket highlight off",
        aim.pocketRing.visible === false);

    aim.dispose();
}

// ============================================================
section("D. Spin: follow / draw / side spin off a cushion");
// ============================================================

async function straightShot(english) {
    const g = await hush(() => GameplayScene.create({ scene: new THREE.Scene() }));
    await hush(() => g.resetGame());
    g.aim.direction.set(0, 0, -1);
    g.shot.setEnglish(english.x, english.y);
    // Power 0.43, was 0.5 until 2026-12-14: the P1 power-curve
    // recalibration (p^2 -> p^1.5, MIN_SPEED 3.5 -> 2.0) made
    // 0.5 launch at 16.1 u/s instead of 13.1, and on the
    // halved cloth decel the draw shot no longer came back
    // past the head spot. 0.43 restores the old launch speed;
    // the ordering assertions below are unchanged.
    g.takeShotInstant(0.43);
    settle(g);
    const p = g.rack.cueBall.getPosition();
    return { x: p.x, z: p.z };
}

{
    const centre = await straightShot({ x: 0, y: 0 });
    const follow = await straightShot({ x: 0, y: 1 });
    const draw = await straightShot({ x: 0, y: -1 });

    check("D1 follow runs on past where centre ball stops",
        follow.z < centre.z - 0.2,
        `centre z=${centre.z.toFixed(2)} follow z=${follow.z.toFixed(2)}`);
    check("D2 draw comes back toward the shooter",
        draw.z > 2.5,
        `draw z=${draw.z.toFixed(2)}`);
    check("D3 centre ball stops between the two",
        draw.z > centre.z && centre.z > follow.z);
}

async function railRebound(englishX) {
    const g = await hush(() => GameplayScene.create({ scene: new THREE.Scene() }));
    await hush(() => g.resetGame());
    g.aim.direction.set(0.5, 0, -0.8660254).normalize();
    g.shot.setEnglish(englishX, 0);
    g.takeShotInstant(0.6);
    let prev = null;
    let before = null;
    let after = null;
    for (let i = 0; i < 60 * 12; i += 1) {
        const v = g.rack.cueBall.getVelocity();
        const cur = { vx: v.x, vz: v.z };
        if (prev && prev.vx > 0 && cur.vx <= 0) {
            before = prev;
            after = cur;
            break;
        }
        prev = cur;
        g.step(1 / 60);
        if (g.turn.getState() === "AIMING") {
            break;
        }
    }
    const angle = (v) => (v ? Math.atan2(v.vz, v.vx) * 180 / Math.PI : null);
    return { before: angle(before), after: angle(after) };
}

{
    const none = await railRebound(0);
    const plus = await railRebound(1);
    const minus = await railRebound(-1);

    check("D4 the rail shot is measured on both sides of the bounce",
        none.before !== null && none.after !== null &&
        plus.after !== null && minus.after !== null,
        JSON.stringify({ none, plus, minus }));

    const shiftPlus = plus.after - none.after;
    const shiftMinus = minus.after - none.after;

    check("D5 side spin moves the rebound - and opposite spins move it in OPPOSITE directions",
        shiftPlus * shiftMinus < 0,
        `+1 shifts ${shiftPlus.toFixed(1)} deg, -1 shifts ${shiftMinus.toFixed(1)} deg`);
    check("D6 both shifts are big enough to feel (over 1.5 degrees)",
        Math.abs(shiftPlus) > 1.5 && Math.abs(shiftMinus) > 1.5,
        `+${shiftPlus.toFixed(1)} / ${shiftMinus.toFixed(1)} deg`);

    check("D7 the kick itself is symmetric and capped at the slip speed",
        near(cushionEnglishKick(100), -cushionEnglishKick(-100)) &&
        Math.abs(cushionEnglishKick(100)) <= Math.abs(100 * 0.144) &&
        cushionEnglishKick(0) === 0 &&
        cushionEnglishKick(NaN) === 0);
    check("D8 the cushion touch bar is the same one ContactTracker uses",
        CUSHION_TOUCH_IMPULSE === TOUCH_IMPULSE);
    check("D9 a straight rail's inward normal points into play, a jaw returns null",
        cushionInwardNormal({ x: 2.35, z: 0 }).x === -1 &&
        cushionInwardNormal({ x: 0, z: 4.75 }).z === -1 &&
        cushionInwardNormal({ x: 2.35, z: 4.6 }) === null);
}

// ============================================================
section("E. Deterministic physics: same shot, same result");
// ============================================================

{
    async function runOnce() {
        const g = await hush(() => GameplayScene.create({ scene: new THREE.Scene() }));
        await hush(() => g.resetGame());
        g.aim.direction.set(0, 0, -1);
        g.shot.setEnglish(0.3, -0.4);
        g.takeShotInstant(0.65);
        const frames = settle(g);
        const balls = g.rack.balls.map((b) => {
            if (g.pockets.isPocketed(b)) {
                return `${b.number}:potted`;
            }
            const p = b.getPosition();
            return `${b.number}:${p.x.toFixed(6)},${p.z.toFixed(6)}`;
        });
        return { frames, balls };
    }

    const first = await runOnce();
    const second = await runOnce();

    check("E1 the same aim + power + spin settles in the same number of frames",
        first.frames === second.frames && first.frames > 0,
        `${first.frames} vs ${second.frames}`);
    check("E2 and every ball finishes in exactly the same place",
        JSON.stringify(first.balls) === JSON.stringify(second.balls));
}

// ============================================================
section("F. Pocket rattle: fast + off-centre rattles out");
// ============================================================

{
    check("F1 dead centre at any speed drops",
        shouldRattleOut({ speed: 20, lateralOffset: 0, halfWidth: 0.25 }) === false);
    check("F2 slow and off-centre drops",
        shouldRattleOut({ speed: 3, lateralOffset: 0.24, halfWidth: 0.25 }) === false);
    check("F3 fast and off-centre rattles",
        shouldRattleOut({ speed: 12, lateralOffset: 0.24, halfWidth: 0.25 }) === true);
    check("F4 the gate is the documented numbers, not a guess",
        RATTLE_MIN_SPEED === 8 &&
        near(RATTLE_LATERAL_FRACTION, 0.62));
    check("F5 non-finite input never rattles",
        shouldRattleOut({ speed: NaN, lateralOffset: 0.24, halfWidth: 0.25 }) === false);

    // The gate wired into the controller, against a stub ball:
    // no Rapier, just the reflection the sensor path runs.
    const g = await hush(() => GameplayScene.create({ scene: new THREE.Scene() }));
    await hush(() => g.resetGame());

    const pockets = g.pockets;
    const mouth = { x: -2.4, z: -4.8 };

    const stubBall = {
        number: 1,
        // 0.1 inside the mouth on the diagonal, 0.2 off the
        // centre line, travelling into the pocket at 10 u/s.
        _p: {
            x: mouth.x + 0.0707 + 0.1414,
            z: mouth.z + 0.0707 - 0.1414
        },
        _v: { x: -7.07, z: -7.07 },
        getPosition() { return this._p; },
        getVelocity() { return this._v; },
        setVelocity(x, z) { this._v = { x, z }; }
    };

    const rattled = pockets._rattleOut(stubBall, { index: 0 });

    check("F6 a fast jaw arrival is reflected, not captured",
        rattled === true &&
        stubBall._v.x > 0 && stubBall._v.z > 0,
        `v=(${stubBall._v.x.toFixed(2)}, ${stubBall._v.z.toFixed(2)})`);
    check("F7 the rebound is damped, not a mirror",
        Math.hypot(stubBall._v.x, stubBall._v.z) < 10 &&
        Math.hypot(stubBall._v.x, stubBall._v.z) > 3);
    check("F8 the rattle is recorded for the shot",
        pockets.rattledThisShot.includes(1));

    const centreBall = {
        number: 2,
        _p: { x: mouth.x + 0.05, z: mouth.z + 0.05 },
        _v: { x: -7.07, z: -7.07 },
        getPosition() { return this._p; },
        getVelocity() { return this._v; },
        setVelocity(x, z) { this._v = { x, z }; }
    };

    check("F9 a fast dead-centre arrival is NOT reflected",
        pockets._rattleOut(centreBall, { index: 0 }) === false);

    // The cooldown the rattle armed must not outlive its purpose.
    // It only ever ticked down while the ball overlapped a sensor,
    // and neither beginShot() nor reset() cleared it - so a
    // rattled ball kept capture immunity across shots and games,
    // and its next legitimate pot was suppressed.
    check("F10 the rattle armed the capture cooldown",
        pockets._rattleCooldown.get(stubBall) ===
            RATTLE_COOLDOWN_SUBSTEPS,
        `cooldown=${pockets._rattleCooldown.get(stubBall)}`);

    pockets.beginShot();

    check("F11 beginShot clears the rattle cooldown",
        pockets._rattleCooldown.size === 0,
        `size=${pockets._rattleCooldown.size}`);

    pockets._rattleCooldown.set(stubBall, RATTLE_COOLDOWN_SUBSTEPS);
    pockets.reset();

    check("F12 reset clears the rattle cooldown",
        pockets._rattleCooldown.size === 0,
        `size=${pockets._rattleCooldown.size}`);

    // Within the shot: still inside a sensor, the cooldown ticks
    // down and holds; observed outside every sensor, the ball has
    // finished leaving and is re-armed at once.
    const realBall = g.rack.objectBalls[0];
    const pocket0 = g.physicsWorld.colliders.pockets[0];

    pockets._rattleCooldown.set(realBall, RATTLE_COOLDOWN_SUBSTEPS);
    realBall.stop();
    realBall.body.setTranslation(
        { x: pocket0.x, y: realBall.radius, z: pocket0.z }, true);
    // One substep, so the sensor pair exists for detect() to see.
    g.physicsWorld.step(1 / 480, () => pockets.detect());

    check("F13a still inside the sensor: cooldown ticks down, " +
        "capture still suppressed",
        pockets._rattleCooldown.get(realBall) ===
            RATTLE_COOLDOWN_SUBSTEPS - 1 &&
        !pockets.isAnimating(realBall),
        `cooldown=${pockets._rattleCooldown.get(realBall)}`);

    realBall.stop();
    realBall.body.setTranslation(
        { x: 0, y: realBall.radius, z: 0 }, true);
    g.physicsWorld.step(1 / 480, () => pockets.detect());

    check("F13b observed outside every sensor: re-armed, the " +
        "remaining cooldown is spent",
        !pockets._rattleCooldown.has(realBall),
        `cooldown=${pockets._rattleCooldown.get(realBall)}`);
}

// ============================================================
section("G. Break: proper spread, nothing leaves the table");
// ============================================================

{
    const g = await hush(() => GameplayScene.create({ scene: new THREE.Scene() }));
    await hush(() => g.resetGame());

    const start = new Map();
    for (const pos of computeRackPositions()) {
        start.set(pos.number, pos);
    }
    start.set(0, { x: 0, z: HEAD_SPOT_Z });

    g.aim.direction.set(0, 0, -1);
    const rec = g.takeShotInstant(1.0);
    const frames = settle(g);

    let outOfBounds = 0;
    let moved = 0;

    for (const ball of g.rack.balls) {
        // A potted ball has no body left: it counts as moved,
        // and it is in a pocket, not off the table.
        if (g.pockets.isPocketed(ball)) {
            moved += 1;
            continue;
        }
        const p = ball.getPosition();
        if (Math.abs(p.x) > 2.4 + 0.15 || Math.abs(p.z) > 4.8 + 0.15) {
            outOfBounds += 1;
        }
        const s = start.get(ball.number);
        if (s && Math.hypot(p.x - s.x, p.z - s.z) > 0.3) {
            moved += 1;
        }
    }

    check("G1 a full-power break fires and settles",
        rec !== null && frames > 0, `frames=${frames}`);
    check("G2 no ball flies off the table",
        outOfBounds === 0, `${outOfBounds} out`);
    check("G3 the rack spreads - at least 10 balls move over 0.3u",
        moved >= 10, `${moved} moved`);
    check("G4 the cue ball stays on the table",
        Math.abs(g.rack.cueBall.getPosition().x) <= 2.4 &&
        Math.abs(g.rack.cueBall.getPosition().z) <= 4.8);
}

// ============================================================
section("H. Shot clock: ten-second warning, ball in hand");
// ============================================================

{
    check("H1 the warning threshold is ten seconds, shared by clock and HUD",
        SHOT_CLOCK_WARNING_SECONDS === 10);

    const dom = installDom(800, 600);
    const container = dom.doc.createElement("div");
    const hud = new GameplayHUD(container, {});
    const rules = new GameRules();

    const warnings = [];
    hud.onClockWarning = (seconds) => warnings.push(seconds);

    const modelAt = (secondsLeft, shotCount) => {
        rules.shotCount = shotCount;
        return buildHudModel(rules, {
            turnSecondsLeft: secondsLeft,
            turnPhase: "NORMAL_TURN",
            turnWindowSeconds: 30,
            // localIsCurrent is derived from the seat, not passed
            // in: this browser is the current player.
            localSeat: rules.currentPlayerId
        });
    };

    hud.render(modelAt(30, 0));
    check("H2 no warning while the clock is above ten",
        warnings.length === 0);

    hud.render(modelAt(10, 0));
    check("H3 the warning fires once, at ten seconds",
        warnings.length === 1 && warnings[0] === 10,
        JSON.stringify(warnings));

    hud.render(modelAt(9, 0));
    hud.render(modelAt(5, 0));
    check("H4 it does not fire again on the same turn",
        warnings.length === 1);

    hud.render(modelAt(10, 1));
    check("H5 a new turn warns again",
        warnings.length === 2 && warnings[1] === 10);

    hud.render(modelAt(10, 1));
    check("H6 the clock shows urgent at ten seconds",
        hud.turnClockEl.classList.contains("p3d-turnclock--urgent"));

    // ballInHand is read off the rules, not passed in: set it
    // on the rules, as a scratch would.
    rules.ballInHand = true;
    rules.shotCount = 2;
    const bih = buildHudModel(rules, {
        placementValid: true,
        touch: false
    });
    hud.render(bih);

    check("H7 ball in hand is shown, and pulses",
        hud.stripEl.classList.contains("p3d-strip--ballinhand") &&
        hud.stripText.textContent === "BALL IN HAND",
        `"${hud.stripText.textContent}"`);

    dom.restore();
}

// ============================================================
section("I. Tappable spin, fine-aim zoom, result actions");
// ============================================================

{
    const dom = installDom(800, 600);
    const container = dom.doc.createElement("div");
    const english = new CueBallEnglishUI(container);

    const seen = [];
    english.onEnglish = (x, y) => seen.push([x, y]);

    check("I1 the top of the ball is follow",
        JSON.stringify(english.setTip(0, 1)) === JSON.stringify({ x: 0, y: 1 }) &&
        seen.length === 1 && seen[0][1] === 1);
    check("I2 the bottom is draw",
        english.setTip(0, -1).y === -1);
    check("I3 left and right are side spin",
        english.setTip(-1, 0).x === -1 &&
        english.setTip(1, 0).x === 1);
    check("I4 the middle clears the spin",
        JSON.stringify(english.setTip(0, 0)) === JSON.stringify({ x: 0, y: 0 }));

    // The stub gives every element the whole 800x600 page: the middle is
    // (400, 300), the top of the ball (400, 0).
    english.root.dispatch("pointerdown", pointerEvent({ clientY: 0 }));
    dom.win.dispatch("pointerup", pointerEvent({ clientY: 0 }));

    check("I5 a tap on the top of the ball emits follow",
        seen[seen.length - 1][0] === 0 && seen[seen.length - 1][1] === 1);
    check("I6 and opens nothing: ring, cross and dot are all there is",
        english.root.children.length === 4);

    dom.restore();
}

{
    let zooms = 0;
    const aim = new FineAim({
        onTurn: () => {},
        onZoom: () => {
            zooms += 1;
            return true;
        },
        document: makeDocument()
    });

    check("I7 fine aim has a ZOOM button",
        aim.buttons.zoom && aim.buttons.zoom.textContent === "ZOOM");
    check("I8 tapping it asks for the pocket view",
        aim.zoom() === true && zooms === 1);
}

{
    let challenged = null;
    const view = new MatchResultView({
        authClient: { userId: "me" },
        document: makeDocument(),
        onChallengeFriend: (payload) => {
            challenged = payload;
        }
    });

    // Buttons are built when the card is shown, not in the
    // constructor: show a settled result first.
    check("I9a a settled result shows",
        view.show({
            matchId: "m1", winnerId: "me", settled: true
        }) !== false);

    check("I9 the result screen has a CHALLENGE A FRIEND button",
        view.challengeButton &&
        view.challengeButton.textContent === "CHALLENGE A FRIEND");

    view.challengeButton.click();

    check("I10 one tap hands the match to the challenge flow",
        challenged && challenged.matchId === "m1");

    // RE-BASELINED 2026-12-20 (batch C FinalWin): the
    // play-again button reads REMATCH now.
    check("I11 REMATCH is still there, beside it",
        view.playAgainButton &&
        view.playAgainButton.textContent === "REMATCH");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
