// Step488 power / call / ball-in-hand audit fixes.
// Functional units for AimPowerUI, InputController3D,
// PocketCallUI, BallInHandController and HudModel, plus
// source-order checks for the GameplayScene wiring.
import * as THREE from "three";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const ok = (n, c) => c ? pass++ : (fail++, console.log("FAIL", n));

// ---- minimal DOM ----
function makeEl() {
    const classes = new Set();
    const el = {
        className: "", textContent: "", children: [],
        clientWidth: 28, clientHeight: 200, tabIndex: 0,
        style: { setProperty() {}, getPropertyValue: () => "" },
        classList: {
            add: (n) => classes.add(n),
            remove: (n) => classes.delete(n),
            toggle: (n, on) => on ? classes.add(n) : classes.delete(n),
            contains: (n) => classes.has(n)
        },
        setAttribute() {}, getAttribute: () => null,
        appendChild(c) { el.children.push(c); c.parentNode = el; return c; },
        addEventListener() {}, removeEventListener() {},
        remove() {},
        getBoundingClientRect: () =>
            ({ left: 0, top: 0, width: 800, height: 600 })
    };
    return el;
}
globalThis.document = {
    createElement: () => makeEl(),
    getElementById: () => null,
    head: makeEl()
};
globalThis.window = {
    innerWidth: 800, innerHeight: 800,
    addEventListener() {}, removeEventListener() {}
};

const { default: AimPowerUI } = await import("../AimPowerUI.js");
const { default: PocketCallUI } = await import("../PocketCallUI.js");
const { default: InputController3D } =
    await import("../../gameplay/InputController3D.js");
const { default: BallInHandController, ZONE, HEAD_STRING_Z } =
    await import("../../game/BallInHandController.js");
const { buildHudModel, GROUP } = await import("../HudModel.js");

// ---- power: interactive for mouse / first touch, refusal aborts ----
{
    const ui = new AimPowerUI(makeEl());
    ok("power interactive from construction", ui.interactive === true &&
        ui.root.classList.contains("p3d-power--interactive"));
    ui.setVisible(true);
    let powers = 0, releases = 0;
    ui.onPower = () => powers++;
    ui.onRelease = () => releases++;
    ui.onPowerStart = () => false; // call still owed
    ui._onDown({ stopPropagation() {}, preventDefault() {},
        pointerId: 1, pointerType: "mouse", clientX: 10, clientY: 100 });
    ok("refused press builds no charge", !ui.isCharging && powers === 0);
    ui._onMove({ pointerId: 1, clientX: 10, clientY: 300 });
    ui._onUp({ pointerId: 1, type: "pointerup" });
    ok("refused press release shoots nothing", releases === 0 && powers === 0);
    ui._onKey({ key: "ArrowUp", preventDefault() {} });
    ok("refused keyboard charge does not start",
        !ui.isCharging && ui.power === 0);

    ui.onPowerStart = () => true;
    ui._onDown({ stopPropagation() {}, preventDefault() {},
        pointerId: 2, pointerType: "mouse", clientX: 10, clientY: 100 });
    ui._onMove({ pointerId: 2, clientX: 10, clientY: 200 });
    ok("mouse drag on meter charges", ui.power > 0.4 && ui.power < 0.6);
    ui._onUp({ pointerId: 2, type: "pointerup" });
    ok("mouse release on meter shoots", releases === 1);
}

// ---- input: refused mouse press = placement/aim drag ----
{
    const el = makeEl();
    const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 100);
    camera.position.set(0, 10, 0.001);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const input = new InputController3D(el, camera);
    const aims = [], ends = [];
    let releases = 0;
    input.onAim = (p, g) => aims.push({ x: p.x, z: p.z, g });
    input.onAimEnd = (info) => ends.push(info);
    input.onRelease = () => releases++;
    input.onPowerStart = () => false; // ball in hand
    input._onPointerDown({ button: 0, pointerId: 7,
        pointerType: "mouse", clientX: 400, clientY: 300 });
    ok("placement press does not charge",
        input.mouseAimDrag && !input.isPowering && aims.length === 1);
    input._onPointerMove({ pointerId: 7,
        pointerType: "mouse", clientX: 520, clientY: 300 });
    ok("mouse drag placement follows pointer",
        aims.length === 2 && aims[1].x > aims[0].x);
    input._onPointerUp({ pointerId: 7,
        pointerType: "mouse", type: "pointerup" });
    ok("mouse drag release ends placement, no shot",
        ends.length === 1 && ends[0].movedPx === 120 && releases === 0);

    input.onPowerStart = () => true;
    input._onPointerDown({ button: 0, pointerId: 8,
        pointerType: "mouse", clientX: 400, clientY: 300 });
    input._onPointerMove({ pointerId: 8,
        pointerType: "mouse", clientX: 400, clientY: 520 });
    input._onPointerUp({ pointerId: 8,
        pointerType: "mouse", type: "pointerup" });
    ok("accepted mouse press still charges and shoots", releases === 1);

    input._onPointerDown({ button: 0, pointerId: 9,
        pointerType: "touch", clientX: 400, clientY: 300 });
    input._onPointerMove({ pointerId: 9,
        pointerType: "touch", clientX: 430, clientY: 300 });
    input._onPointerUp({ pointerId: 9,
        pointerType: "touch", type: "pointerup" });
    ok("touch drag ends with movedPx for relative placement",
        ends.length === 2 && ends[1].movedPx === 30 &&
        ends[1].pointerType === "touch");
}

// ---- call bar/chip only when must call / preview ----
{
    const ui = new PocketCallUI(makeEl());
    const bar = () => ui.calledEl.classList.contains("p3d-call__called--show");
    const chip = () => ui.chipEl.classList.contains("p3d-call__chip--show");
    ok("no call bar/chip at rest", !bar() && !chip());
    ui.setLastShot({ player: 1, pocketedBalls: [4],
        pocketedIn: { 4: 0 }, continuesTurn: true }, 1);
    ui.setChipVisible(false);
    ok("no last-shot bar when no call owed", !bar() && !chip());
    ui.setVisible(true);
    ui.setChipVisible(true);
    ok("bar shows while call owed, says Not called",
        bar() && !chip() && ui.calledNameEl.textContent === "Not called");
    ui.setSelected(2);
    ok("made call: chip only, no bar", chip() && !bar());
    ui.setVisible(false);
    ui.setChipVisible(false);
    ok("chip leaves when call no longer owed/previewed", !chip() && !bar());
    ui.setPreview(true);
    ui.setVisible(true);
    ui.setChipVisible(true);
    ui.setSelected(3);
    ok("opponent preview: gold chip only",
        chip() && !bar() &&
        ui.chipEl.classList.contains("p3d-call__chip--theirs"));
}

// ---- ball in hand: valid seed ----
{
    const pockets = { isPocketed: () => false, isAnimating: () => false };
    const mk = (cue, balls = []) => new BallInHandController({
        cueBall: { getPosition: () => cue },
        objectBalls: balls.map(([x, z], i) =>
            ({ number: i + 1, getPosition: () => ({ x, z }) }))
    }, pockets, null);
    const scratch = mk({ x: 2.4, z: 4.8 }); // in the corner pocket
    scratch.begin(ZONE.ANYWHERE);
    ok("scratch seed is legal, not in pocket",
        scratch.lastCheck.valid &&
        Math.hypot(scratch.previewPosition.x - 2.4,
            scratch.previewPosition.z - 4.8) > 0.2);
    const kitchen = mk({ x: 0, z: -4 });
    kitchen.begin(ZONE.BEHIND_HEAD_STRING);
    ok("break-foul seed is legal in kitchen",
        kitchen.lastCheck.valid &&
        kitchen.previewPosition.z >= HEAD_STRING_Z);
    const exact = mk({ x: 0.5, z: 1 });
    exact.begin(ZONE.ANYWHERE);
    ok("legal seed kept exactly",
        exact.previewPosition.x === 0.5 && exact.previewPosition.z === 1);
    const crowded = mk({ x: 0, z: 0 }, [[0, 0]]);
    crowded.begin(ZONE.ANYWHERE);
    ok("seed avoids overlapping ball", crowded.lastCheck.valid);
}

// ---- seat-aware placement hint model ----
{
    const rules = {
        players: [
            { id: 1, name: "A", group: GROUP.NONE },
            { id: 2, name: "B", group: GROUP.NONE }
        ],
        getCurrentPlayer: () => rules.players[1],
        state: "PLAYING", openTable: false, pottedBalls: [],
        lastResult: null, ballInHand: true, currentPlayerId: 2,
        isEightBallAvailable: () => false,
        gameOver: false, winner: null, shotCount: 3
    };
    ok("opponent placement is not mine",
        buildHudModel(rules, { localSeat: 1 }).placementMine === false);
    ok("own placement is mine",
        buildHudModel(rules, { localSeat: 2 }).placementMine === true);
    ok("hot-seat placement keeps instruction",
        buildHudModel(rules, { localSeat: null }).placementMine === true);
}

// ---- scene wiring order ----
{
    const scene = readFileSync(new URL(
        "../../gameplay/GameplayScene.js", import.meta.url), "utf8");
    const start = scene.indexOf("this.input.onPowerStart = (point)");
    const warn = scene.indexOf("_refuseUncalledEight()", start);
    const charge = scene.indexOf("this.turn.beginPowering()", start);
    ok("warn before charge in onPowerStart",
        start >= 0 && warn > start && charge > warn);
    ok("call bar/chip gate is showing, not always",
        scene.includes("setChipVisible(showing)") &&
        !scene.includes("setChipVisible(true)"));
    ok("touch placement is relative to seed",
        scene.includes("drag.previewX + (point.x - drag.startX)"));
    const hud = readFileSync(new URL("../GameplayHUD.js", import.meta.url), "utf8");
    ok("seat-aware opponent hint in strip",
        hud.includes("Opponent places the cue ball") &&
        hud.includes("model.placementMine === false"));
}

console.log(`Step488 ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
