// ============================================================
// PRACTICE FEEL FIXES (live sweep, 15 Dec 2026)
// ============================================================
//
// The seven practice-feel defects, each pinned at its root:
//   1. default break aim not pointing at the rack (reset kept
//      the previous game's angle)
//   2. drag-aim feeling inverted (the cue-hold strip swallowed
//      ordinary drags; the raycast sign itself is verified in
//      portrait, landscape and both forced presentations)
//   3. default shot power very weak/invisible (bar read 0, the
//      button secretly meant a constant; now the effective
//      power is displayed and the last fired power is remembered)
//   4. turn transition with controls vanished and no banner
//      (waiting strip + progress, controls visible-but-disabled
//      with the reason on the button)
//   5. SHOOT overlapping the hint strip and the bottom side
//      pocket (raised above the strip, shifted off centre)
//   6. DRAW/FOLLOW spin presets clipped at the screen edge
//      (row anchored inward, not centred on an edge disc)
//   7. hidden SHOOT remaining live in the DOM after leaving
//      practice (disabled + aria-hidden + off-table CSS +
//      main3d/practice-stop hide)
//
// Run: node src/game3d/tests/PracticeFeelTest.js

import * as THREE from "three";
import { readFileSync } from "node:fs";

import GameplayScene from "../gameplay/GameplayScene.js";
import PhysicsWorld3D from "../physics/PhysicsWorld3D.js";
import InputController3D from "../gameplay/InputController3D.js";
import GameplayCamera from "../camera/GameplayCamera.js";
import {
    resolveShootPower,
    effectiveShootPower,
    DEFAULT_SHOOT_POWER
} from "../gameplay/ShotInput.js";
import { onCue, CUE_HALF_WIDTH } from "../ui/cueHold.js";
import { buildHudModel } from "../ui/HudModel.js";
import GameRules from "../game/GameRules.js";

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

const real = { log: console.log, warn: console.warn };
async function hush(fn) {
    console.log = () => {};
    console.warn = () => {};
    try { return await fn(); }
    finally { console.log = real.log; console.warn = real.warn; }
}

// ---- DOM stub (Ws6PhysicsUiTest's shape) ----
function makeElement(rect) {
    const listeners = new Map();
    const classes = new Set();
    const attrs = Object.create(null);
    const el = {
        tagName: "DIV", className: "", textContent: "", id: "",
        children: [], disabled: false, tabIndex: 0,
        style: { setProperty(name, value) { el.style[name] = value; } },
        classList: {
            toggle(name, on) {
                if (on === undefined) {
                    classes.has(name) ? classes.delete(name) : classes.add(name);
                } else if (on) { classes.add(name); }
                else { classes.delete(name); }
            },
            add(name) { classes.add(name); },
            remove(name) { classes.delete(name); },
            contains: (name) => classes.has(name)
        },
        setAttribute(name, value) { attrs[String(name)] = String(value); },
        getAttribute(name) {
            return Object.prototype.hasOwnProperty.call(attrs, String(name))
                ? attrs[String(name)] : null;
        },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        removeEventListener() {},
        dispatch(type, event = {}) {
            for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
        },
        click() {
            for (const fn of [...(listeners.get("click") ?? [])]) {
                fn({ detail: 1, preventDefault() {}, stopPropagation() {} });
            }
        },
        appendChild(child) { el.children.push(child); return child; },
        append(...kids) { el.children.push(...kids); },
        replaceChildren(...kids) { el.children = [...kids]; },
        remove() {},
        getBoundingClientRect: () => rect
    };
    return el;
}

function installDom(width, height) {
    const viewport = { left: 0, top: 0, width, height, right: width, bottom: height };
    const win = makeElement(viewport);
    win.innerWidth = width;
    win.innerHeight = height;
    const doc = {
        head: makeElement(viewport),
        body: makeElement(viewport),
        getElementById: () => null,
        createElement: () => makeElement(viewport)
    };
    globalThis.window = win;
    globalThis.document = doc;
    return { win, doc, viewport };
}

async function buildScene(dom) {
    const physicsWorld = await hush(() => PhysicsWorld3D.create());
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100);
    camera.position.set(0, 8, 8);
    camera.lookAt(0, 0, 0);
    const canvas = dom.doc.createElement("canvas");
    const container = dom.doc.createElement("div");
    const g = await hush(() => new GameplayScene(physicsWorld, {
        scene, camera, domElement: canvas, container
    }));
    return { g, canvas, container, camera };
}

console.log("\nPRACTICE FEEL (15 Dec 2026)\n");

// ------------------------------------------------------------
console.log("  -- 1. break aim points at the rack --");
{
    const dom = installDom(800, 600);
    const { g } = await buildScene(dom);

    g.aim.setAngle(2.1);
    await hush(() => g.resetGame());
    const cue = g.cueBall.getPosition();
    const toRack = new THREE.Vector3(0 - cue.x, 0, -2.4 - cue.z).normalize();
    check("A1 resetGame re-aims at the rack apex, not the last shot's angle",
        g.aim.direction.dot(toRack) > 0.9999,
        `aim=${g.aim.direction.toArray()} cue=${cue.x},${cue.z}`);

    g.aim.aimAtRack({ x: 1.2, z: 2.4 });
    const offCentre = new THREE.Vector3(-1.2, 0, -4.8).normalize();
    check("A2 an off-centre cue ball still aims at the apex",
        g.aim.direction.dot(offCentre) > 0.9999);
    g.dispose();
}

// ------------------------------------------------------------
console.log("\n  -- 2. drag-aim sign, every presentation --");
{
    const ball = { x: 0, z: 2.4 };
    const aimUp = { x: 0, z: -1 };
    check("B1 a finger beside the stick no longer grabs the cue",
        !onCue(ball, { x: 0.4, z: 4.4 }, aimUp) &&
        CUE_HALF_WIDTH <= 0.25);
    check("B2 a finger on the stick still holds it",
        onCue(ball, { x: 0.1, z: 4.4 }, aimUp));

    // Dragging right on screen must move the aim tip right on
    // screen, in portrait, landscape, and both forced cases.
    for (const [name, w, h, forced] of [
        ["portrait", 390, 844, null],
        ["landscape", 844, 390, null],
        ["forced portrait in wide viewport", 844, 390, "portrait"],
        ["forced landscape in tall viewport", 390, 844, "landscape"]
    ]) {
        const dom = installDom(w, h);
        const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 200);
        const gc = new GameplayCamera(camera);
        if (forced) gc.setPresentationOrientation(forced);
        gc.setAspect(w / h);
        gc.update(1 / 60);
        camera.updateMatrixWorld(true);

        const canvas = dom.doc.createElement("canvas");
        const input = new InputController3D(canvas, camera);
        let point = null;
        input.onAim = (p) => { point = { x: p.x, z: p.z }; };

        const cue = { x: 0, z: 2.4 };
        const ahead = new THREE.Vector3(0, 0, -0.5).project(camera);
        const sx = (ahead.x + 1) / 2 * w;
        const sy = (1 - ahead.y) / 2 * h;

        const tipScreen = () => {
            const dir = new THREE.Vector3(
                point.x - cue.x, 0, point.z - cue.z).normalize();
            const tip = new THREE.Vector3(
                cue.x + dir.x * 3, 0, cue.z + dir.z * 3).project(camera);
            return { x: (tip.x + 1) / 2 * w, y: (1 - tip.y) / 2 * h };
        };

        // Drag perpendicular to the aim as drawn (in landscape
        // the aim runs left-right, so a sideways drag along it
        // only shortens it). The tip must move WITH the finger,
        // never against it - that is the inversion check.
        input._emitAim(sx, sy);
        const cueScreen = new THREE.Vector3(cue.x, 0, cue.z).project(camera);
        const aimScreen = {
            x: sx - (cueScreen.x + 1) / 2 * w,
            y: sy - (1 - cueScreen.y) / 2 * h
        };
        const len = Math.hypot(aimScreen.x, aimScreen.y) || 1;
        const perp = { x: -aimScreen.y / len, y: aimScreen.x / len };
        const before = tipScreen();
        input._emitAim(sx + perp.x * 60, sy + perp.y * 60);
        const after = tipScreen();
        const movedWithFinger =
            (after.x - before.x) * perp.x + (after.y - before.y) * perp.y;
        check(`B3 drag moves the aim tip with the finger (${name})`,
            movedWithFinger > 5, `moved=${movedWithFinger.toFixed(1)}px`);
        input.dispose();
    }
}

// ------------------------------------------------------------
console.log("\n  -- 3. default power is sane, shown and remembered --");
{
    check("C1 default is a medium-firm stroke",
        DEFAULT_SHOOT_POWER === 0.55);
    check("C2 no charge fires the remembered power",
        resolveShootPower(0, 0.8) === 0.8 &&
        effectiveShootPower(0, 0.8) === 0.8);
    check("C3 an unusable memory falls back to the default",
        resolveShootPower(0, NaN) === DEFAULT_SHOOT_POWER &&
        resolveShootPower(0, 0) === DEFAULT_SHOOT_POWER);
    check("C4 a real charge still wins over the memory",
        resolveShootPower(0.3, 0.8) === 0.3);

    const dom = installDom(800, 600);
    const { g } = await buildScene(dom);
    await hush(() => g.resetGame());
    g.step(1 / 60);
    check("C5 the bar shows the effective power before any drag",
        g.powerUI.root.style["--p"] === String(DEFAULT_SHOOT_POWER),
        `--p=${g.powerUI.root.style["--p"]}`);

    g.shot.setPower(0.8);
    check("C6 a charged SHOOT fires and is remembered",
        g.shootFromButton() === true && g._lastShotPower === 0.8);
    await hush(() => g.resetGame());
    g.step(1 / 60);
    check("C7 next turn the bar shows the remembered power",
        g.powerUI.root.style["--p"] === "0.8" &&
        g.shootButton.root.classList.contains("p3d-shoot--charged"));
    check("C8 and an uncharged SHOOT fires it",
        g.shootFromButton() === true && g.shot.getPower() === 0.8);
    g.dispose();
}

// ------------------------------------------------------------
console.log("\n  -- 4. turn transition: banner, progress, honest controls --");
{
    const dom = installDom(800, 600);
    const { g } = await buildScene(dom);
    await hush(() => g.resetGame());

    g.inputGate = () => false; // the computer's turn in practice
    const waiting = g._waitingModel().waiting;
    check("D1 opponent turn names itself in the waiting strip",
        waiting && /Opponent's turn/.test(waiting.text) &&
        waiting.progress === null);
    const model = buildHudModel(new GameRules(), { waiting });
    check("D2 the HUD model carries the progress state",
        model.waitingText === waiting.text &&
        model.waitingProgress === null);

    g.step(1 / 60);
    check("D3 controls stay visible through the transition",
        !g.shootButton.root.classList.contains("p3d-hidden") &&
        !g.powerUI.root.classList.contains("p3d-hidden"));
    check("D4 SHOOT is disabled with the reason on it",
        g.shootButton.enabled === false &&
        g.shootButton.root.disabled === true &&
        g.shootButton.root.textContent === "OPPONENT'S TURN",
        g.shootButton.root.textContent);
    check("D5 the power bar is inert while held",
        g.powerUI.enabled === false &&
        g.powerUI.root.classList.contains("p3d-power--disabled"));

    g.inputGate = null;
    g.turn.reset(); // balls moving / not aiming
    const moving = g._waitingModel().waiting;
    check("D6 balls moving names itself too",
        moving && /Balls moving/.test(moving.text));
    g.step(1 / 60);
    check("D7 and the button says BALLS MOVING",
        g.shootButton.root.textContent === "BALLS MOVING",
        g.shootButton.root.textContent);
    g.dispose();
}

// ------------------------------------------------------------
console.log("\n  -- 5/6/7. layout and leaving practice --");
{
    const shootCss = readFileSync(
        new URL("../ui/ShootButton.js", import.meta.url), "utf8");
    check("E1 SHOOT is raised above the strip and off centre",
        /bottom: calc\(72px/.test(shootCss) &&
        /translateX\(calc\(-50% \+ 96px\)\)/.test(shootCss) &&
        /bottom: calc\(62px/.test(shootCss));

    const english = readFileSync(
        new URL("../ui/CueBallEnglishUI.js", import.meta.url), "utf8");
    check("E2 spin presets anchor inward, portrait right-aligned",
        /\.p3d-english__presets \{[^}]*left: 0;/.test(english) &&
        /orientation: portrait[\s\S]{0,200}\.p3d-english__presets \{[^}]*right: 0;/.test(english) &&
        !/translateX\(-50%\)/.test(
            english.slice(english.indexOf(".p3d-english__presets"),
                english.indexOf(".p3d-english__preset {"))));
    check("E3 the follow preset is labelled FOLLOW",
        english.includes('"FOLLOW"'));

    const arena = readFileSync(
        new URL("../ui/arenaTheme.js", import.meta.url), "utf8");
    check("E4 off-table hides SHOOT and fine-aim",
        arena.includes("#app.p3d-off-table .p3d-shoot") &&
        arena.includes("#app.p3d-off-table .p3d-fineaim"));
    const main = readFileSync(
        new URL("../main3d.js", import.meta.url), "utf8");
    check("E5 leaving the table hides the shot controls",
        main.includes("gameplay.hideShotControls()"));

    const dom = installDom(800, 600);
    const { g } = await buildScene(dom);
    await hush(() => g.resetGame());
    g.step(1 / 60);
    g.hideShotControls();
    check("E6 hidden SHOOT is disabled, unfocusable, aria-hidden",
        g.shootButton.visible === false &&
        g.shootButton.enabled === false &&
        g.shootButton.root.disabled === true &&
        g.shootButton.root.tabIndex === -1 &&
        g.shootButton.root.getAttribute("aria-hidden") === "true");
    let fired = 0;
    g.shootButton.onShoot = () => { fired += 1; };
    g.shootButton.root.click();
    check("E7 a hidden SHOOT cannot fire", fired === 0);
    g.dispose();
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
