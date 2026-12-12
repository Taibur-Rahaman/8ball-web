// ============================================================
// NO LINGER - a potted ball drops out of sight, on every table
// ============================================================
//
// History. 2026-12-07: a player said pots went too quickly, so for a
// few hours a potted ball stayed in sight after its drop on a drawn
// table: half sunk in the opening, it rolled round the inside of the
// pocket for 1.7 s and then sank slowly away (PocketController's
// LINGER). The owner watched it and said it looked like a ball
// falling slowly into a black hole, so it went again the same day,
// along with the ring of light round the pocket. The file keeps its
// name; what it pins now is that the roll round the pocket is gone:
//
//   A  the timing is as it always was: potted at DROP.DURATION, to
//      the frame, and nothing pending after
//   B  what it looks like: once the drop is over the ball is never
//      seen again, and the last of it goes quickly - no ball half
//      sunk in the black, no slow shrink to a dot
//   C  a drawn table and the server's headless one pot it and hide
//      it on the same frames
//   D  the controller keeps no roll-round state, and a new rack
//      shows every ball
//   E  the sound: the ball is still heard running away under the
//      table, starting as it goes out of sight
//
// The drop itself (over the lip at its own pace, into the drawn
// hole, sinking over several frames without a pop) is
// PocketDropTest's.
//
// Run: node src/game3d/tests/PocketLingerTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import { POCKET_DROP } from "../gameplay/PocketController.js";
import PoolTable, { pocketPositions, visualPocketCircles } from "../table/PoolTable.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";
import SoundEngine, { ROLL_AWAY_SECONDS } from "../audio/SoundEngine.js";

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

async function hush(fn) {
    const log = console.log;
    const warn = console.warn;
    console.log = () => {};
    console.warn = () => {};
    try {
        return await fn();
    } finally {
        console.log = log;
        console.warn = warn;
    }
}

const R = BALL_RADIUS;
const DT = 1 / 60;
const HOLES = visualPocketCircles();
const POINTS = pocketPositions();

// The drawn opening's depth, from the real table.
const table = new PoolTable({ cueRack: false });
table.group.updateMatrixWorld(true);
let HOLE_Y = -Infinity;
table.group.traverse((o) => {
    if (o.name === "PocketHole") {
        const p = new THREE.Vector3();
        o.getWorldPosition(p);
        HOLE_Y = Math.max(HOLE_Y, p.y);
    }
});

/** How much of the ball's width an overhead camera sees. */
function visibleSlice(y) {
    if (y >= HOLE_Y) return 1;
    const below = HOLE_Y - y;
    return below >= R ? 0 : Math.sqrt(R * R - below * below) / R;
}

/** A table as the browser draws it (interpolating) or as the server runs it. */
async function makeScene(drawn) {
    const gameplay = await hush(() => GameplayScene.create({
        scene: new THREE.Scene(),
        interpolate: drawn
    }));
    gameplay.rack.balls.forEach((ball, i) => {
        ball.setPosition(-1.2 + (i % 8) * 0.3, 2.0 + Math.floor(i / 8) * 0.35);
        ball.stop();
    });
    return gameplay;
}

/** Rolls a ball into pocket `index` and records every frame for `seconds`. */
async function rollIn({ index, speed, drawn = true, seconds = 2.5, ballNumber = 3, back = 0.8 }) {

    const gameplay = await makeScene(drawn);
    const pockets = gameplay.pockets;
    const ball = gameplay.rack.balls.find((b) => b.number === ballNumber);
    const p = POINTS[index];
    const corner = HOLES[index].corner;
    const dir = corner ? { x: Math.sign(p.x), z: Math.sign(p.z) } : { x: Math.sign(p.x), z: 0 };
    const n = Math.hypot(dir.x, dir.z);
    const ux = dir.x / n;
    const uz = dir.z / n;

    ball.setPosition(p.x - ux * back, p.z - uz * back);
    ball.stop();
    ball.setVelocity(ux * speed, uz * speed);
    ball.setAngularVelocity(uz * speed / R, 0, -ux * speed / R);

    const frames = [];
    let caught = -1;
    let potted = -1;

    for (let i = 0; i < Math.round(seconds / DT); i += 1) {
        await hush(async () => gameplay.step(DT));
        if (caught < 0 && pockets.isAnimating(ball)) caught = i;
        if (potted < 0 && pockets.isPocketed(ball)) potted = i;
        const m = ball.mesh;
        frames.push({
            x: m.position.x, y: m.position.y, z: m.position.z,
            visible: m.visible,
            pending: pockets.hasPendingAnimation()
        });
    }

    return { gameplay, ball, frames, caught, potted };

}

const dropFrames = Math.ceil(POCKET_DROP.DURATION / DT - 1e-9);

// ============================================================
section("A. the timing is as it always was");
// ============================================================

{
    const run = await rollIn({ index: 5, speed: 3 });

    check("A1 the ball is potted DURATION after the sensor takes it, to the frame",
        run.caught >= 0 && run.potted - run.caught === dropFrames - 1,
        `${run.potted - run.caught} frames`);

    check("A2 and from then on nothing is pending",
        run.frames.slice(run.potted).every((f) => !f.pending));

    run.gameplay.dispose();
}

// ============================================================
section("B. what it looks like");
// ============================================================

{
    const results = [];
    for (const index of [0, 2, 5]) {
        for (const speed of [1.2, 3.5, 6]) {
            results.push({ index, speed, ...(await rollIn({ index, speed })) });
        }
    }

    const label = (run) => `pocket ${run.index} at ${run.speed}`;

    check("B1 every ball is caught and potted",
        results.every((run) => run.caught >= 0 && run.potted > run.caught),
        results.filter((run) => !(run.caught >= 0 && run.potted > run.caught)).map(label).join(", "));

    check("B2 once the drop is over the ball is never seen again - " +
        "it does not sit in the opening or roll round the pocket",
        results.every((run) => run.frames.slice(run.potted).every((f) => !f.visible)),
        results.filter((run) => run.frames.slice(run.potted).some((f) => f.visible)).map(label).join(", "));

    // The black-hole look was a ball shown at less than half its
    // width for over half a second while it shrank away. A ball
    // that drops is past that in a few frames.
    const tail = (run) => run.frames
        .slice(run.caught)
        .filter((f) => f.visible && visibleSlice(f.y) > 0 && visibleSlice(f.y) < 0.5);

    check("B3 the last of it goes quickly: under half shown for at most 0.1 s",
        results.every((run) => tail(run).length * DT <= 0.1 + 1e-9),
        results.map((run) => (tail(run).length * DT).toFixed(3)).join(" "));

    check("B4 the whole pot, from the sensor to out of sight, is over " +
        "within DURATION",
        results.every((run) => {
            const lastSeen = run.frames.reduce((at, f, i) =>
                (f.visible && visibleSlice(f.y) > 0 ? i : at), -1);
            return lastSeen - run.caught < dropFrames;
        }));

    for (const run of results) run.gameplay.dispose();
}

// ============================================================
section("C. a drawn table and the server's table agree");
// ============================================================

{
    const drawn = await rollIn({ index: 2, speed: 3.5, drawn: true });
    const server = await rollIn({ index: 2, speed: 3.5, drawn: false });

    const hiddenAt = (run) => run.frames.findIndex((f, i) => i > run.caught && !f.visible);

    check("C1 caught, potted and hidden on the same frames",
        drawn.caught === server.caught && drawn.potted === server.potted &&
        hiddenAt(drawn) === hiddenAt(server),
        `${drawn.caught}/${drawn.potted}/${hiddenAt(drawn)} vs ` +
        `${server.caught}/${server.potted}/${hiddenAt(server)}`);

    drawn.gameplay.dispose();
    server.gameplay.dispose();
}

// ============================================================
section("D. nothing left behind");
// ============================================================

{
    const run = await rollIn({ index: 4, speed: 3, seconds: 0.6 });
    const pockets = run.gameplay.pockets;

    check("D1 the controller keeps no roll-round state",
        !("lingering" in pockets) && !("lingerEnabled" in pockets));

    await hush(async () => run.gameplay.resetGame());

    check("D2 a new rack shows every ball and nothing is dropping",
        run.gameplay.rack.balls.every((b) => b.mesh.visible) &&
        !run.gameplay.pockets.hasPendingAnimation());

    run.gameplay.dispose();

    const cue = await rollIn({ index: 5, speed: 3, ballNumber: 0, seconds: 1.2 });

    check("D3 the cue ball drops the same way and is not potted",
        cue.caught >= 0 && cue.potted < 0 &&
        cue.frames.slice(cue.caught + dropFrames).every((f) => !f.visible));

    cue.gameplay.dispose();
}

// ============================================================
section("E. the sound of it");
// ============================================================

{
    const made = [];
    const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
    const node = (extra = {}) => ({ connect() {}, ...extra });
    class Ctx {
        constructor() { this.state = "running"; this.currentTime = 1; this.sampleRate = 8000; this.destination = node(); }
        resume() { return Promise.resolve(); }
        createGain() { return node({ gain: param() }); }
        createDynamicsCompressor() {
            return node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() });
        }
        createOscillator() { return node({ type: "", frequency: param(), start() {}, stop() {} }); }
        createBiquadFilter() { return node({ type: "", frequency: param(), Q: param() }); }
        createBufferSource() {
            const src = node({ buffer: null, loop: false,
                start(t, offset, duration) { made.push({ t, duration, loop: this.loop }); } });
            return src;
        }
        createBuffer(ch, len) { const d = new Float32Array(len); return { getChannelData: () => d }; }
    }

    const sound = new SoundEngine({ AudioContextImpl: Ctx, storage: { getItem: () => null, setItem() {} } });
    sound.unlock();
    sound.pocket(6);

    const roll = made.find((m) => m.loop === true);
    const after = roll ? roll.t - 1 : NaN;

    // 1.5 s until the rack came (balls/BallReturn.js, the same day):
    // now the run under the table only has to reach it, and the
    // rack's own roll (rackRoll) carries on until the ball stops.
    check("E1 a pot is followed by the ball heard running away under the " +
        "table until the rack takes over",
        roll && Math.abs(roll.duration - ROLL_AWAY_SECONDS - 0.05) < 1e-9 &&
        ROLL_AWAY_SECONDS >= 0.5);

    check("E2 the roll starts as the ball goes out of sight: within the drop, " +
        "late in it",
        after > POCKET_DROP.DURATION * 0.5 && after <= POCKET_DROP.DURATION,
        after.toFixed(3));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
