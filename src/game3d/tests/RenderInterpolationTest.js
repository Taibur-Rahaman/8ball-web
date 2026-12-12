// ============================================================
// RENDER INTERPOLATION - balls drawn moving as evenly as they move
// ============================================================
//
// 2026-12-07: "sometimes ball movement is not perfect". Physics
// steps in 1/480 s substeps, and the meshes were copied from the
// bodies after the last substep of each frame, so a ball was drawn
// moving a whole number of substeps per frame - 7, 8 or 9 at 60Hz
// as frames came a little early or late, 5 or 6 at 90Hz, 3 to 5 at
// 120Hz. An evenly rolling ball was drawn 13-25% too far, then too
// short, frame after frame.
//
// Two changes, pinned here:
//
//   A  the server's headless scene is untouched: interpolation is
//      off there and every mesh sits exactly on its body
//   B  where the scene is drawn, a moving ball's drawn step is in
//      proportion to the frame's time, at 60Hz with a wandering
//      frame clock and at 90Hz
//   C  a still ball is drawn exactly on its body
//   D  a ball that was PUT somewhere (not rolled) is drawn there at
//      once, not slid across
//   E  pots, drops and parked cue balls still work with it on
//   F  Pool3D measures frames by the browser's frame clock
//
// Run: node src/game3d/tests/RenderInterpolationTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import Pool3D from "../core/Pool3D.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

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

const f = (n, d = 4) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

const R = BALL_RADIUS;

/** A small seeded generator, so the wandering clock is the same every run. */
function seeded(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

async function makeScene(interpolate) {

    const options = { scene: new THREE.Scene() };

    if (interpolate !== undefined) {
        options.interpolate = interpolate;
    }

    const gameplay = await hush(() => GameplayScene.create(options));

    gameplay.rack.balls.forEach((ball, i) => {
        ball.setPosition(-1.2 + (i % 8) * 0.3, 2.0 + Math.floor(i / 8) * 0.35);
        ball.stop();
    });

    return gameplay;

}

function ball3(gameplay) {
    return gameplay.rack.balls.find((b) => b.number === 3);
}

/** Rolls ball 3 up the table at `speed` and draws `deltas` frames. */
async function roll(interpolate, deltas, speed = 3) {

    const gameplay = await makeScene(interpolate);
    const ball = ball3(gameplay);

    ball.setPosition(-1.2, -3.0);
    ball.stop();
    ball.setVelocity(0, speed);
    ball.setAngularVelocity(speed / R, 0, 0);

    const drawn = [];
    const bodies = [];

    for (const dt of deltas) {
        await hush(async () => gameplay.step(dt));
        drawn.push(ball.mesh.position.z);
        bodies.push(ball.body.translation().z);
    }

    gameplay.dispose();

    return { drawn, bodies };

}

/**
 * The worst frame-to-frame unevenness of a drawn path: how far each
 * frame's speed (step over the frame's time) strays from the
 * average of its two neighbours, as a share of it. The rolling
 * model slows the ball steadily, and a steady change cancels out
 * of a neighbour average; a stutter does not.
 */
function unevenness(positions, deltas) {
    let worst = 0;
    for (let i = 2; i < positions.length - 1; i += 1) {
        const v = (k) => (positions[k] - positions[k - 1]) / deltas[k];
        const here = v(i);
        const around = (v(i - 1) + v(i + 1)) / 2;
        worst = Math.max(worst, Math.abs(here - around) / around);
    }
    return worst;
}

// ============================================================
section("A. the server's scene is untouched");
// ============================================================

{
    const gameplay = await makeScene(undefined);
    const ball = ball3(gameplay);

    ball.setPosition(-1.2, -3.0);
    ball.stop();
    ball.setVelocity(0, 3);
    ball.setAngularVelocity(3 / R, 0, 0);

    let exact = true;

    for (let i = 0; i < 30; i += 1) {
        await hush(async () => gameplay.step(1 / 60 + (i % 3) * 0.0007));
        const t = ball.body.translation();
        const r = ball.body.rotation();
        const m = ball.mesh;
        if (m.position.x !== t.x || m.position.y !== t.y || m.position.z !== t.z ||
            m.quaternion.x !== r.x || m.quaternion.w !== r.w) {
            exact = false;
        }
    }

    check("A1 a scene built with no camera and no canvas - the " +
        "server's - does not interpolate",
        gameplay._interpolate === false);

    check("A2 and every frame its moving ball's mesh is exactly on " +
        "its body, position and rotation",
        exact);

    gameplay.dispose();
}

// ============================================================
section("B. drawn moving evenly");
// ============================================================

{
    const random = seeded(7);
    const wandering = Array.from({ length: 36 },
        () => 1 / 60 + (random() * 2 - 1) * 0.0012);

    const before = await roll(false, wandering);
    const after = await roll(true, wandering);

    const raw = unevenness(before.drawn, wandering);
    const smooth = unevenness(after.drawn, wandering);

    console.log(`\n    60Hz, frame clock wandering 1.2ms: ` +
        `${f(raw * 100, 1)}% before, ${f(smooth * 100, 2)}% now`);

    check("B1 at 60Hz with a frame clock that wanders by a " +
        "millisecond, the drawn step follows the frame's time to " +
        "within 1% (copying the last substep strayed by over 10%)",
        smooth < 0.01 && raw > 0.05,
        `${f(smooth * 100, 2)}% vs ${f(raw * 100, 1)}%`);

    const ninety = Array.from({ length: 36 }, () => 1 / 90);
    const before90 = await roll(false, ninety);
    const after90 = await roll(true, ninety);

    const raw90 = unevenness(before90.drawn, ninety);
    const smooth90 = unevenness(after90.drawn, ninety);

    console.log(`    90Hz, steady: ` +
        `${f(raw90 * 100, 1)}% before, ${f(smooth90 * 100, 2)}% now`);

    check("B2 at 90Hz - 5.33 substeps a frame, so 5 or 6 - the drawn " +
        "step is even to within 1%",
        smooth90 < 0.01 && raw90 > 0.05,
        `${f(smooth90 * 100, 2)}% vs ${f(raw90 * 100, 1)}%`);

    // The price: one substep, about 2ms, behind the body.
    const lag = after90.drawn.map((z, i) => after90.bodies[i] - z);
    const step = 3 / 480;

    check("B3 the drawn ball trails its body by at most one substep " +
        "of travel, and never runs ahead of it",
        lag.every((d) => d >= -1e-9 && d <= step * 1.05),
        lag.map((d) => f(d, 5)).slice(0, 6).join(" "));

    const sameBodies = before90.bodies.every((z, i) => z === after90.bodies[i]);

    check("B4 the bodies move exactly as they did - only what is " +
        "drawn changed",
        sameBodies);
}

// ============================================================
section("C. a still ball is drawn on its body");
// ============================================================

{
    const gameplay = await makeScene(true);
    const parked = gameplay.rack.balls.find((b) => b.number === 9);

    for (let i = 0; i < 20; i += 1) {
        await hush(async () => gameplay.step(1 / 60 + (i % 4) * 0.0009));
    }

    const t = parked.body.translation();
    const m = parked.mesh.position;

    check("C1 with interpolation on, a ball at rest is drawn exactly " +
        "where its body is",
        m.x === t.x && m.y === t.y && m.z === t.z,
        `${f(m.x - t.x, 9)} ${f(m.z - t.z, 9)}`);

    gameplay.dispose();
}

// ============================================================
section("D. a ball put somewhere is drawn there at once");
// ============================================================

{
    const gameplay = await makeScene(true);
    const ball = ball3(gameplay);

    ball.setPosition(-1.2, -3.0);
    ball.stop();
    ball.setVelocity(0, 3);

    for (let i = 0; i < 6; i += 1) {
        await hush(async () => gameplay.step(1 / 60));
    }

    // Moved behind the scene's back - no sync - and then a frame
    // too short to run a substep, so the last captured pose is
    // the one from before the move.
    ball.stop();
    ball.body.setTranslation({ x: 1.0, y: R, z: 1.0 }, true);

    await hush(async () => gameplay.step(0.0005));

    check("D1 a ball that jumped further than one substep could take " +
        "it is drawn where it now is, not part-way",
        ball.mesh.position.x === 1.0 && ball.mesh.position.z === 1.0,
        `${f(ball.mesh.position.x)} ${f(ball.mesh.position.z)}`);

    gameplay.dispose();
}

// ============================================================
section("E. pots still work with it on");
// ============================================================

{
    const gameplay = await makeScene(true);
    const ball = ball3(gameplay);

    ball.setPosition(1.6, 0);
    ball.stop();
    ball.setVelocity(4, 0);
    ball.setAngularVelocity(0, 0, -4 / R);

    let threw = null;

    // Long enough for the ball to reach the pocket and the drop to
    // finish.
    try {
        for (let i = 0; i < 200; i += 1) {
            await hush(async () => gameplay.step(1 / 60));
        }
    } catch (error) {
        threw = error;
    }

    check("E1 a ball rolled into a side pocket with interpolation on " +
        "drops and is potted - no read of its freed body",
        threw === null && gameplay.pockets.isPocketed(ball) &&
        !ball.mesh.visible,
        threw ? String(threw.message).slice(0, 120) : "");

    const cue = gameplay.rack.cueBall;

    cue.setPosition(-1.6, 0);
    cue.stop();
    cue.setVelocity(-4, 0);
    cue.setAngularVelocity(0, 0, 4 / R);

    threw = null;

    try {
        for (let i = 0; i < 90; i += 1) {
            await hush(async () => gameplay.step(1 / 60));
        }
    } catch (error) {
        threw = error;
    }

    check("E2 and a scratched cue ball - its body parked off the " +
        "table rather than removed - drops and stays hidden, with " +
        "nothing thrown",
        threw === null && !cue.mesh.visible,
        threw ? String(threw.message).slice(0, 120) : "");

    gameplay.dispose();
}

// ============================================================
section("F. Pool3D reads the frame clock");
// ============================================================

{
    const frame = (pool, t) => Pool3D.prototype._frameDelta.call(pool, t);
    const pool = { _lastFrameTime: null };

    const first = frame(pool, 1000);
    const second = frame(pool, 1000 + 1000 / 60);
    const third = frame(pool, 1000 + 2000 / 60);

    check("F1 the first frame of a run is 0 s, then each frame is the " +
        "time between the browser's frame timestamps",
        first === 0 &&
        Math.abs(second - 1 / 60) < 1e-12 &&
        Math.abs(third - 1 / 60) < 1e-12,
        `${first} ${second} ${third}`);

    check("F2 never negative, if a timestamp comes in earlier than " +
        "the reading before it",
        frame(pool, 1020) === 0);

    const now = frame(pool, undefined);

    check("F3 a frame with no timestamp - the one start() runs " +
        "itself - falls back to performance.now()",
        Number.isFinite(now) && now >= 0);

    check("F4 _tick hands the timestamp through, and start() begins " +
        "a fresh run",
        /_tick\(timestamp\)[\s\S]*?this\._frameDelta\(timestamp\)/
            .test(Pool3D.prototype._tick.toString()) &&
        /_lastFrameTime = null/.test(Pool3D.prototype.start.toString()));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
