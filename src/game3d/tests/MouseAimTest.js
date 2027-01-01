// The mouse's aim on a computer (2027-01-01).
//
// The owner's own Chrome: aimed at the rack, went to the power bar, pulled, and the ball flew towards the bar. The cue
// follows the mouse, and it followed it there. Now one click on the table holds the aim, and a mouse that reaches a control
// gives the aim back. Phones are not touched by any of it. Run it with: node src/game3d/tests/MouseAimTest.js
import * as THREE from "three";
import { readFileSync } from "node:fs";
import GameplayScene from "../gameplay/GameplayScene.js";
import InputController3D from "../gameplay/InputController3D.js";
import PhysicsWorld3D from "../physics/PhysicsWorld3D.js";
import GameRules from "../game/GameRules.js";
import MouseAim, { STOP_MS } from "../ui/mouseAim.js";
import { buildHudModel } from "../ui/HudModel.js";

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
    if (ok) { passed += 1; } else { failed += 1; }
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== "" ? `  -> ${detail}` : ""}`);
};
const near = (a, b, by = 1e-6) => Math.abs(a - b) <= by;

// ---- a hand, one report every 8 ms ----
const hand = () => ({ x: 800, y: 400, t: 1000 });
const stroke = (h, x, y, ms, each) => {
    const from = { x: h.x, y: h.y };
    const steps = Math.max(1, Math.round(ms / 8));
    for (let i = 1; i <= steps; i += 1) {
        h.t += 8;
        h.x = from.x + (x - from.x) * i / steps;
        h.y = from.y + (y - from.y) * i / steps;
        each({ x: h.x, y: h.y, at: h.t, from: h.t });
    }
};
const rest = (h, ms) => { h.t += ms; };
const BAR = { x: 1520, y: 380 };
const WHEEL = { x: 50, y: 590 };

console.log("\nA. which aim the cue goes back to");
{
    // The cue points at the mouse: the angle is simply the mouse's x here, so an answer reads as a place.
    const run = (script) => {
        const h = hand(); const m = new MouseAim(); let angle = 800;
        const to = (x, y, ms, onBall) => stroke(h, x, y, ms, (p) => { if (m.move(p, angle, onBall)) { angle = p.x; } });
        script({ m, h, to, rest: (ms) => rest(h, ms), at: () => angle, set: (v) => { angle = v; } });
    };

    run(({ m, to, rest: wait }) => {
        to(500, 380, 300); wait(600); to(BAR.x, BAR.y, 300);
        check("A1 aimed, looked, went to the bar: the aim", near(m.leave(BAR), 500), "");
        check("A2 and only once per visit: after that the cue stays as it is", m.leave(BAR) === null);
    });
    run(({ m, to, rest: wait }) => {
        to(500, 380, 300); wait(STOP_MS + 20); to(BAR.x, BAR.y, 300);
        check("A3 a short look is enough", near(m.leave(BAR), 500));
    });
    run(({ m, to, rest: wait }) => {
        to(500, 380, 300); wait(400); to(504, 372, 60); wait(120); to(BAR.x, BAR.y, 300);
        check("A4 the last small correction is the aim, not the look before it", near(m.leave(BAR), 504));
    });
    run(({ m, to, rest: wait }) => {
        to(500, 380, 300); wait(600); to(850, 380, 130); wait(220); to(1200, 380, 130); wait(220); to(BAR.x, BAR.y, 130);
        check("A5 a touchpad's lifts on the way to the bar are not aims", near(m.leave(BAR), 500));
    });
    run(({ m, to, rest: wait }) => {
        to(500, 380, 300); wait(600); to(900, 380, 130); wait(500); to(BAR.x, BAR.y, 300);
        check("A6 but a stop long enough to look along the cue is one", near(m.leave(BAR), 900));
    });
    run(({ m, to, rest: wait }) => {
        to(500, 380, 300); wait(600); to(700, 180, 130); wait(200); to(BAR.x, BAR.y, 300);
        check("A7 and so is a quick one that isn't on the way", near(m.leave(BAR), 700));
    });
    run(({ m, to }) => {
        to(BAR.x, BAR.y, 400);
        check("A8 the break, straight to the bar: the cue stays on the rack", near(m.leave(BAR), 800));
    });
    run(({ m, to, rest: wait }) => {
        to(1100, 390, 130, true); wait(220); to(BAR.x, BAR.y, 130, false);
        check("A9 the same with one lift in between, where the cue pointed at nothing", near(m.leave(BAR), 800));
    });
    run(({ m, to, rest: wait }) => {
        to(1100, 390, 130, true); wait(220); to(BAR.x, BAR.y, 130, true);
        check("A10 but with a ball in the cue's line there, that was the aim", near(m.leave(BAR), 1100));
    });
    run(({ m, to, rest: wait, set, at }) => {
        to(500, 380, 300); wait(300); to(WHEEL.x, WHEEL.y, 300); set(m.leave(WHEEL));
        check("A11 to the fine-aim buttons and back: the aim is there to be trimmed", near(at(), 500));
        set(500.4); wait(700); to(BAR.x, BAR.y, 450);
        check("A12 and the trimmed aim is what the bar shoots", near(m.leave(BAR), 500.4));
    });
    run(({ m, h, to, rest: wait, set, at }) => {
        to(500, 380, 300); wait(600);
        // A slow screen: the whole way comes as three events. The first of the moves gathered in each says when it began.
        for (const [x, gap] of [[850, 8], [1200, 8], [1520, 8]]) {
            const began = h.t + gap; h.t += 120;
            if (m.move({ x, y: 380, at: h.t, from: began }, at())) { set(x); }
        }
        check("A13 a slow screen doesn't turn one movement into several stops", near(m.leave(BAR), 500));
    });
    run(({ m, to, rest: wait }) => {
        to(500, 380, 300); wait(300);
        check("A14 a click holds: the cue no longer follows", m.click() === true && m.held && m.move({ x: 900, y: 1, at: 1e6, from: 1e6 }, 1) === false);
        check("A15 and a control changes nothing about it", m.leave(BAR) === null);
        check("A16 the next click lets go", m.click() === false && m.move({ x: 901, y: 1, at: 1e6 + 9, from: 1e6 + 9 }, 1) === true);
        m.click(); m.reset();
        check("A17 a shot or a new turn lets go too", m.held === false && m.leave(BAR) === null);
    });
}

// ---- the page, as little of it as is needed ----
const element = (rect) => {
    const listeners = new Map();
    const attributes = new Map();
    const names = new Set();
    const el = {
        className: "", textContent: "", innerHTML: "", children: [], clientWidth: 26, clientHeight: 210, tabIndex: 0,
        style: { setProperty() {}, getPropertyValue: () => "", removeProperty() {} },
        classList: {
            add: (n) => names.add(n), remove: (n) => names.delete(n), contains: (n) => names.has(n),
            toggle: (n, on = !names.has(n)) => (on ? names.add(n) : names.delete(n))
        },
        setAttribute: (n, v) => attributes.set(n, String(v)), getAttribute: (n) => attributes.get(n) ?? null,
        hasAttribute: (n) => attributes.has(n), removeAttribute: (n) => attributes.delete(n),
        appendChild(c) { el.children.push(c); return c; }, append(...c) { el.children.push(...c); },
        replaceChildren(...c) { el.children = c; }, remove() {}, getBoundingClientRect: () => rect,
        addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) ?? []), fn]); },
        removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn)); },
        dispatch(type, event) { for (const fn of listeners.get(type) ?? []) { fn(event); } },
        // what InputController3D asks of the thing under the mouse
        closest: () => (["button", "slider", "dialog"].includes(attributes.get("role")) ? el : null)
    };
    return el;
};
const event = (over) => ({
    button: 0, buttons: 0, ctrlKey: false, pointerId: 1, pointerType: "mouse", clientX: 0, clientY: 0,
    preventDefault() {}, stopPropagation() {}, ...over
});

console.log("\nB. what the mouse is doing, from the page's events");
{
    const before = { window: globalThis.window, document: globalThis.document };
    const view = { left: 0, top: 0, width: 800, height: 600 };
    globalThis.window = element(view);
    const canvas = element(view);
    const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 100);
    camera.position.set(0, 10, 0.001); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    const input = new InputController3D(canvas, camera);
    const seen = [];
    input.onAim = (point, gesture, mouse) => seen.push(["aim", gesture, mouse]);
    input.onAimAway = (mouse) => seen.push(["away", mouse]);
    input.onClick = (point, mouse) => seen.push(["click", mouse]);
    input.onCancel = () => seen.push(["cancel"]);
    input.onRelease = () => seen.push(["shot"]);
    const got = (what) => { const names = seen.map((s) => s[0]).join(" "); seen.length = 0; return names === what ? true : (console.log(`        got: ${names}`), false); };
    const bar = element(view); bar.setAttribute("role", "slider");
    const ring = element(view); ring.setAttribute("role", "button"); ring.setAttribute("data-aim-through", "");
    const move = (over) => input._onPointerMove(event({ clientX: 420, clientY: 300, timeStamp: 50, ...over }));

    move({ target: canvas }); check("B1 over the table the mouse aims, and says where and when", seen[0][2].x === 420 && seen[0][2].at === 50 && got("aim"));
    move({ target: bar }); check("B2 on a control it doesn't", got("away"));
    move({ target: ring }); check("B3 a pocket ring lies over the table: it aims", got("aim"));
    move({ target: canvas, buttons: 1 }); check("B4 a pull that ran off the bar still belongs to the bar", got("away"));
    move({}); check("B5 an event that doesn't say what is under it aims, as it always did", got("aim"));
    move({ target: canvas, timeStamp: 90, getCoalescedEvents: () => [{ timeStamp: 61 }, { timeStamp: 90 }] });
    check("B6 moves gathered into one event say when the first was", seen[0][2].from === 61 && seen[0][2].at === 90 && got("aim"));

    input.onPowerStart = () => true;
    move({ target: canvas, clientX: 400 }); seen.length = 0;
    input._onPointerDown(event({ clientX: 400, clientY: 300 })); input._onPointerUp(event({ type: "pointerup", clientX: 401, clientY: 300 }));
    check("B7 a press let go at once is a click, and says the mouse was there already", seen[1][1].hovered === true && got("cancel click"));
    input._onPointerDown(event({ pointerType: "pen", clientX: 200, clientY: 200 })); input._onPointerUp(event({ type: "pointerup", pointerType: "pen", clientX: 200, clientY: 200 }));
    check("B7b a pen comes down out of nowhere, and says that", seen[1][1].hovered === false && got("cancel click"));
    input._onPointerDown(event({ clientX: 400, clientY: 300 })); move({ clientX: 500 }); input._onPointerUp(event({ type: "pointerup", clientX: 500, clientY: 300 }));
    check("B8 a press that is pulled is a shot and no click", got("shot"));
    input._onPointerDown(event({ clientX: 400, clientY: 300 })); input._onPointerUp(event({ type: "pointercancel", clientX: 400, clientY: 300 }));
    check("B9 one the browser took away is neither", got("cancel"));
    input.onPowerStart = () => false;
    input._onPointerDown(event({ clientX: 400, clientY: 300 })); input._onPointerUp(event({ type: "pointerup", clientX: 402, clientY: 300 }));
    check("B10 a refused press let go at once is a click as well: a pocket is still to be called", got("aim click"));
    input._onPointerDown(event({ clientX: 400, clientY: 300 })); move({ clientX: 440 }); input._onPointerUp(event({ type: "pointerup", clientX: 440, clientY: 300 }));
    check("B11 and when it is dragged, it aims", got("aim aim"));
    input._onPointerDown(event({ pointerType: "touch", clientX: 400, clientY: 300 })); move({ pointerType: "touch", target: bar }); input._onPointerUp(event({ type: "pointerup", pointerType: "touch", clientX: 400, clientY: 300 }));
    check("B12 a finger aims, and never clicks or goes away", seen.every((s) => s[2] === undefined) && got("aim aim"));
    move({ pointerType: "touch", pointerId: 7, target: bar }); check("B13 a second finger on the bar says nothing here", got(""));
    input.dispose();
    globalThis.window = before.window; globalThis.document = before.document;
}

// ---- a real table ----
const quiet = async (fn) => {
    const { log, warn } = console; console.log = () => {}; console.warn = () => {};
    try { return await fn(); } finally { console.log = log; console.warn = warn; }
};
{ const warm = await PhysicsWorld3D.create(); warm.step(1 / 60); warm.dispose(); }     // before any stand-in page: see TouchAimTest

const table = async () => {
    const W = 1568, H = 744;
    const view = { left: 0, top: 0, width: W, height: H, right: W, bottom: H };
    const world = await quiet(() => PhysicsWorld3D.create());
    const before = { window: globalThis.window, document: globalThis.document };
    globalThis.window = element(view); globalThis.window.innerWidth = W; globalThis.window.innerHeight = H;
    globalThis.document = { head: element(view), getElementById: () => null, addEventListener() {}, removeEventListener() {}, createElement: () => element(view) };
    const canvas = element(view);
    const camera = new THREE.PerspectiveCamera(45, W / H, 0.1, 1000);
    const g = await quiet(() => new GameplayScene(world, { scene: new THREE.Scene(), camera, domElement: canvas, container: element(view) }));
    g.gameplayCamera.setAspect(W / H); g.gameplayCamera.update(1 / 60, null); camera.updateMatrixWorld(true);
    const t = {
        g, canvas, now: 1000, bar: g.powerUI.root,
        deg: () => g.aim.getAngle() * 180 / Math.PI,
        frame: () => quiet(() => g.step(1 / 60)),
        over(x, y, target = canvas, more = {}) { t.now += 8; globalThis.window.dispatch("pointermove", event({ clientX: x, clientY: y, target, timeStamp: t.now, ...more })); },
        press(x, y, more = {}) { canvas.dispatch("pointerdown", event({ clientX: x, clientY: y, target: canvas, timeStamp: t.now, buttons: 1, ...more })); },
        letGo(x, y, more = {}) { globalThis.window.dispatch("pointerup", event({ type: "pointerup", clientX: x, clientY: y, target: canvas, timeStamp: t.now, ...more })); },
        async click(x, y) { await quiet(() => { t.press(x, y); t.letGo(x, y); }); },
        strip: () => { g.hud.render(buildHudModel(g.rules, { aimHeld: g.mouseAim.held, breakPlacement: true })); return g.hud._stripState; },
        async end() { await quiet(() => g.dispose()); globalThis.window = before.window; globalThis.document = before.document; }
    };
    await t.frame();
    return t;
};

console.log("\nC. on a real table");
{
    const t = await table(); const { g } = t;
    const rack = t.deg();
    t.over(1300, 400); t.over(1517, 380, t.bar);
    check("C1 the break, straight to the bar: the cue still points at the rack", near(t.deg(), rack, 1e-6), `${rack} -> ${t.deg()}`);

    t.over(1300, 420); t.over(600, 300); t.now += 600; const aimed = (t.over(601, 300), t.over(600, 300), t.deg()); await t.frame();
    t.now += 300; t.over(900, 320); t.over(1300, 360);
    check("C2 on its way the cue follows the mouse, as it always did", Math.abs(t.deg() - aimed) > 5);
    t.over(1517, 380, t.bar);
    check("C3 on the bar it is back on the aim", near(t.deg(), aimed, 1e-6), `${aimed} -> ${t.deg()}`);
    await quiet(() => t.bar.dispatch("pointerdown", event({ clientX: 1517, clientY: 380, target: t.bar })));
    t.over(1517, 450, t.bar, { buttons: 1 }); t.over(1380, 520, t.canvas, { buttons: 1 });
    check("C4 and stays there while the bar is pulled, also when the hand runs off it", near(t.deg(), aimed, 1e-6) && g.turn.getState() === "POWERING", `${t.deg()} ${g.turn.getState()}`);
    globalThis.window.dispatch("pointercancel", event({ type: "pointercancel" })); await t.frame();
    check("C5 a bar let go without a shot holds nothing", g.turn.getState() === "AIMING" && !g.mouseAim.held);
    await t.end();
}
{
    const t = await table(); const { g } = t;
    t.over(620, 310); await t.frame(); const aimed = t.deg();
    await t.click(620, 310);
    check("C6 one click holds the aim, to the hair", g.mouseAim.held && near(t.deg(), aimed, 1e-9));
    await t.frame(); t.over(900, 600); t.now += 900; t.over(300, 200); t.over(1517, 380, t.bar); t.over(700, 650);
    check("C7 the cue stays still wherever the mouse goes", near(t.deg(), aimed, 1e-9) && g.mouseAim.held, t.deg());
    check("C8 the strip says so, and how to aim again", t.strip().text === "AIM HELD" && /click the table to aim again/i.test(t.strip().hint), JSON.stringify(t.strip()));
    await t.click(700, 650); const mouse = g.input._worldPoint(700, 650).clone(); const ball = g.cueBall.getPosition();
    check("C9 the next click lets go, and the cue points at the mouse", !g.mouseAim.held && near(t.deg(), Math.atan2(mouse.x - ball.x, mouse.z - ball.z) * 180 / Math.PI, 1e-3), t.deg());
    check("C10 and the strip goes back to what it said", t.strip().text === "BREAK");

    t.over(620, 310); await t.frame(); await t.click(620, 310); const held = t.deg();
    await quiet(() => { t.press(500, 500); }); t.over(700, 520, t.canvas, { buttons: 1 });
    check("C11 a held aim can be shot by pulling on the table, from anywhere on it", g.turn.getState() === "POWERING" && near(t.deg(), held, 1e-9) && g.shot.getPower() > 0.5, `${g.turn.getState()} ${g.shot.getPower()}`);
    await quiet(() => { t.letGo(700, 520); }); await t.frame();
    for (let i = 0; i < 90 && !g.turn.isBallsMoving(); i += 1) { await t.frame(); }
    await t.frame();
    check("C12 the shot goes where it was held, and nothing is held after it", g.turn.isBallsMoving() && !g.mouseAim.held && near(t.deg(), held, 1e-6), `${g.turn.getState()} ${g.mouseAim.held}`);
    await t.end();
}
{
    const t = await table(); const { g } = t;
    const spot = g.cueBall.getPosition(); const v = new THREE.Vector3(spot.x, 0, spot.z).project(g._viewCamera);
    const [x, y] = [(v.x + 1) / 2 * 1568, (1 - v.y) / 2 * 744];
    t.over(x, y); await t.click(x, y);
    check("C13 a click that takes up the cue ball doesn't hold the aim", g.ballInHand.active && !g.mouseAim.held);
    await t.frame(); t.over(x + 20, y + 40); await t.click(x + 20, y + 40); await t.frame();
    check("C14 nor does the one that puts it down", !g.ballInHand.active && !g.mouseAim.held);

    const calls = g._localMustCallPocket; g._localMustCallPocket = () => true; g.shot.setCalledPocket(null);
    t.over(620, 310); await t.click(620, 310);
    check("C15 with a pocket still to be called a click holds the aim too: then it can be called", g.mouseAim.held);
    g._localMustCallPocket = calls;

    t.over(900, 300); const angle = t.deg(); const pen = { pointerType: "pen", pointerId: 9 };
    g.mouseAim.reset(); await quiet(() => { t.press(500, 600, pen); t.letGo(500, 600, pen); });
    const point = g.input._worldPoint(500, 600).clone(); const cue = g.cueBall.getPosition();
    check("C15b a pen has no hover: its tap points the cue there, and holds it", g.mouseAim.held && Math.abs(t.deg() - angle) > 1 &&
        near(t.deg(), Math.atan2(point.x - cue.x, point.z - cue.z) * 180 / Math.PI, 1e-3), `${angle} -> ${t.deg()}`);

    canvasTouch(t, 800, 500);
    check("C16 a finger on the table lets go of what the mouse held", !g.mouseAim.held);
    await t.click(620, 310); g.inputGate = () => false; await t.frame();
    check("C17 so does the other player's turn", !g.mouseAim.held);
    await t.click(620, 310); g.inputGate = null;
    check("C18 during which a click holds nothing", !g.mouseAim.held);

    // Against another player the server says whose turn it is.
    const turns = { matchId: "m1", isMyTurn: true, shotInProgress: false, pendingShot: null, isAuthoritative: () => true };
    g.net = new Proxy(turns, { get: (o, k) => (k in o ? o[k] : () => null) });
    t.over(620, 310); const mine = t.deg(); await t.click(620, 310); t.over(1000, 600); t.over(1517, 380, t.bar);
    check("C19 online, on my turn, it works the same", g.mouseAim.held && near(t.deg(), mine, 1e-9), `${mine} -> ${t.deg()}`);
    await t.click(620, 310); t.over(600, 300); const looked = t.deg(); t.now += 400; t.over(900, 400); t.over(1300, 380); t.over(1517, 380, t.bar);
    check("C20 and so does the way back from the bar", !g.mouseAim.held && near(t.deg(), looked, 1e-6), `${looked} -> ${t.deg()}`);
    turns.isMyTurn = false; const theirs = t.deg(); t.over(500, 200); await t.click(500, 200);
    check("C21 on the other player's turn the mouse neither turns the cue nor holds it", !g.mouseAim.held && near(t.deg(), theirs, 1e-9));
    g.net = null;
    await t.end();
}
function canvasTouch(t, x, y) {
    const finger = { pointerType: "touch", pointerId: 5 };
    t.press(x, y, finger); t.letGo(x, y, finger);
}

console.log("\nD. the pocket rings, and the phones");
{
    const rings = readFileSync(new URL("../ui/PocketCallUI.js", import.meta.url), "utf8");
    check("D1 every pocket ring lets the aim through", /attr\(marker, "data-aim-through", ""\)/.test(rings));
    const rules = new GameRules();
    const told = [buildHudModel(rules, {}).aimHeld, buildHudModel(rules, { aimHeld: true }).aimHeld];
    rules.ballInHand = true; told.push(buildHudModel(rules, { aimHeld: true }).aimHeld);
    check("D2 the screen hears of it only when it is so, and never with the ball in hand", told.join() === "false,true,false", told.join());
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
