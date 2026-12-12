// ============================================================
// POCKET DETECTION SAMPLING
// ============================================================
//
// Cover for CP13: detection runs once per physics substep, not
// once per rendered frame.
//
// ---- the bug ----
// PocketController.update() opened with this.detect(), and
// GameplayScene called it once per frame. Detection is an
// instantaneous overlap query - Rapier's intersectionPairsWith,
// no sweep - so a ball only counted as potted if it happened to
// be inside the capture region at the instant a frame boundary
// fell.
//
// The capture region is about 0.44u across on a dead-centre
// line. At 26 u/s a ball covers more than that in one 60Hz
// frame. Measured before the fix, perpendicular shot at the side
// pocket, 12 sub-frame phases each:
//
//   speed 16 -> 12/12 captured
//   speed 20 -> 11/12
//   speed 24 -> 10/12
//   speed 32 ->  8/12
//   speed 40 ->  6/12
//
// and one break in six lost two balls that had physically
// entered pockets (potted [12,0] against [12,10,15,0]).
//
// It was not merely lossy, it was FRAME-RATE DEPENDENT. The
// server resolves shots at a fixed 1/60 (ServerPoolSimulation),
// clients render at whatever rAF gives them, and detection feeds
// GameRules.recordPocketed() -> rules.evaluate() -> the
// authoritative ShotResult. Measured disagreement on identical
// shots: at 20 u/s the 1/60 server said not potted while a
// 90/120/144Hz client said potted; at 24 u/s the server said
// potted and a 30Hz client said not.
//
// ---- the fix ----
// PhysicsWorld3D.step() takes an onSubstep callback and fires it
// after each substep that actually ran. GameplayScene passes
// pocket detection. The drop ANIMATION stays on render delta in
// PocketController.updateAnimation().
//
// ---- what runs for real ----
// The production GameplayScene driven through step() - the same
// class and path the server uses to resolve every paid shot. No
// physics is mocked. The "did the ball physically enter?"
// predicate is sampled by wrapping Rapier's own world.step(), so
// it stays independent of the detector under test: mutating
// detection back to per-frame cannot also blunt the predicate.
//
// Run: node src/game3d/tests/PocketDetectionSamplingTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import { POCKET_DROP } from "../gameplay/PocketController.js";

import { TABLE } from "../table/PoolTable.js";

import {
    BALL_RADIUS,
    FIXED_TIMESTEP,
    MAX_STEPS_PER_FRAME
} from "../physics/PhysicsConstants.js";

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

// The side pocket every capture test aims at.
const SIDE_POCKET = { x: TABLE.PLAY_WIDTH / 2, z: 0 };

// Effective HORIZONTAL capture radius, derived rather than
// assumed: the sensor is a sphere of POCKET_RADIUS centred at
// y = 0 while a ball centre rides at y = BALL_RADIUS, so the
// horizontal reach is the chord at that height, not the plain
// sum of radii.
const CAPTURE_RADIUS = Math.sqrt(
    (TABLE.POCKET_RADIUS + BALL_RADIUS) ** 2 - BALL_RADIUS ** 2
);

// ------------------------------------------------------------
// Harness
// ------------------------------------------------------------

/**
 * A real GameplayScene with every object ball parked at the far
 * end, clear of the pockets and of every shot line used below.
 */
async function makeScene() {

    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    let i = 0;

    for (const ball of gameplay.rack.objectBalls) {

        const row = i < 8 ? 0 : 1;
        const col = i % 8;

        ball.setPosition(-1.05 + col * 0.3, -3.6 + row * 0.35);
        ball.stop();

        i += 1;

    }

    return gameplay;

}

/**
 * Counts detect() calls and, independently, samples the ball's
 * closest approach to a pocket by wrapping Rapier's world.step().
 *
 * The two instruments are deliberately attached to different
 * things. If they shared a hook, a mutation that made detection
 * coarser would make the "did it enter?" predicate coarser too,
 * and the capture assertions would pass vacuously.
 */
function instrument(gameplay, pocket = SIDE_POCKET) {

    const world = gameplay.physicsWorld.world;
    const cue = gameplay.rack.cueBall;

    const origDetect = gameplay.pockets.detect.bind(gameplay.pockets);
    const origStep = world.step.bind(world);

    const probe = {
        detections: 0,
        substeps: 0,
        minDistance: Infinity,
        restore() {
            gameplay.pockets.detect = origDetect;
            world.step = origStep;
        }
    };

    gameplay.pockets.detect = () => {
        probe.detections += 1;
        return origDetect();
    };

    world.step = (...args) => {

        const result = origStep(...args);

        probe.substeps += 1;

        // Read straight from the body. A parked or removed cue
        // ball is skipped rather than sampled at (1000, 1000).
        if (cue.body) {

            const p = cue.translation
                ? cue.translation()
                : cue.getPosition();

            if (Math.abs(p.x) < 100) {

                probe.minDistance = Math.min(
                    probe.minDistance,
                    Math.hypot(p.x - pocket.x, p.z - pocket.z)
                );

            }

        }

        return result;

    };

    return probe;

}

/**
 * Drives the cue ball at the side pocket from startX and reports
 * whether it was captured, plus whether it PHYSICALLY entered the
 * capture region at any substep.
 */
async function perpendicularShot(gameplay, speed, startX, dt) {

    const cue = gameplay.rack.cueBall;

    // Reset pocket state without rebuilding the scene. The cue
    // ball is parked on scratch rather than destroyed, so it can
    // be reused; object balls are untouched by these shots.
    gameplay.pockets.cueBallScratched = false;
    gameplay.pockets.animating.delete(cue);

    cue.mesh.visible = true;
    cue.setPosition(startX, SIDE_POCKET.z);
    cue.stop();

    const probe = instrument(gameplay);

    cue.setVelocity(speed, 0);

    let captured = false;

    for (let frame = 0; frame < 400; frame += 1) {

        await hush(async () => gameplay.step(dt));

        if (gameplay.pockets.cueBallScratched) {
            captured = true;
            break;
        }

        if (!cue.body) {
            break;
        }

        const p = cue.getPosition();

        // Rebounded well clear, or parked.
        if (Math.abs(p.x) > 100 || p.x < 0.4) {
            break;
        }

    }

    probe.restore();

    return {
        captured,
        entered: probe.minDistance < CAPTURE_RADIUS,
        minDistance: probe.minDistance,
        detections: probe.detections,
        substeps: probe.substeps
    };

}

// ------------------------------------------------------------

console.log("\nPOCKET DETECTION SAMPLING\n");

console.log(
    `  FIXED_TIMESTEP ${f(FIXED_TIMESTEP, 6)}, ` +
    `MAX_STEPS_PER_FRAME ${MAX_STEPS_PER_FRAME}, ` +
    `capture radius ${f(CAPTURE_RADIUS, 5)} u`
);

// ============================================================
section("A. detection cadence follows physics substeps");
// ============================================================
//
// MUTATION: skip detection on any one substep and A1/A2/A4 fail
// on the count. Move detection back to once per frame and A1/A2
// collapse to 1.

{
    const gameplay = await makeScene();

    const world = gameplay.physicsWorld;

    // Capture what step() reports alongside what detect() saw.
    const origStep = world.step.bind(world);

    let reportedSteps = 0;

    world.step = (delta, onSubstep) => {
        const n = origStep(delta, onSubstep);
        reportedSteps = n;
        return n;
    };

    const probe = instrument(gameplay);

    // ---- A1: exactly 8 substeps -> exactly 8 detections ----
    probe.detections = 0;

    await hush(async () => gameplay.step(8 * FIXED_TIMESTEP));

    check(
        "A1. a frame of exactly 8 substeps produces 8 detections",
        reportedSteps === 8 && probe.detections === 8,
        `steps=${reportedSteps} detections=${probe.detections}`
    );

    // ---- A2: a capped frame ----
    probe.detections = 0;

    await hush(async () => gameplay.step(1.0));

    check(
        `A2. a capped frame produces exactly ` +
        `MAX_STEPS_PER_FRAME (${MAX_STEPS_PER_FRAME}) detections`,
        reportedSteps === MAX_STEPS_PER_FRAME &&
        probe.detections === MAX_STEPS_PER_FRAME,
        `steps=${reportedSteps} detections=${probe.detections}`
    );

    // ---- A3: a frame too short to advance the simulation ----
    //
    // The accumulator was zeroed by the capped frame above, so a
    // quarter-substep of render time advances nothing.
    probe.detections = 0;

    await hush(async () => gameplay.step(FIXED_TIMESTEP / 4));

    check(
        "A3. a frame that runs no substep produces NO detection",
        reportedSteps === 0 && probe.detections === 0,
        `steps=${reportedSteps} detections=${probe.detections}`
    );

    // ---- A4: the counts never diverge, over mixed deltas ----
    let totalSteps = 0;

    probe.detections = 0;

    const deltas = [
        1 / 60, 1 / 144, 1 / 30, 0.007, 1 / 90, 0.25, 1 / 120,
        FIXED_TIMESTEP / 3, 1 / 60, 0.5
    ];

    let mismatches = 0;

    for (const dt of deltas) {

        const before = probe.detections;

        await hush(async () => gameplay.step(dt));

        totalSteps += reportedSteps;

        if (probe.detections - before !== reportedSteps) {
            mismatches += 1;
        }

    }

    check(
        "A4. detections == executed substeps on every frame, " +
        `across ${deltas.length} mixed deltas`,
        mismatches === 0 && probe.detections === totalSteps,
        `${mismatches} mismatched frames, ` +
        `${probe.detections} detections vs ${totalSteps} substeps`
    );

    check(
        "A4b. and that total is not trivially zero",
        totalSteps > 40,
        `${totalSteps} substeps`
    );

    probe.restore();

    world.step = origStep;

    gameplay.dispose();
}

// ============================================================
section("B. high-speed capture, every sub-frame phase");
// ============================================================
//
// A ball that physically enters the capture region must be
// pocketed no matter where the frame boundaries fall. Entry is
// measured independently, off Rapier's world.step().
//
// MUTATION: revert detection to once per frame and this fails
// from ~20 u/s upward.

{
    const gameplay = await makeScene();

    const SPEEDS = [4, 8, 16, 20, 24, 28, 32, 40, 42];
    const PHASES = 12;

    console.log(
        "\n    speed   entered   captured   missed"
    );

    let totalMissed = 0;
    let totalEntered = 0;

    for (const speed of SPEEDS) {

        let entered = 0;
        let captured = 0;
        let missed = 0;

        for (let k = 0; k < PHASES; k += 1) {

            // Span one frame's worth of travel, so the frame
            // boundary lands everywhere relative to the pocket.
            const offset = (k / PHASES) * (speed / 60);

            const r = await perpendicularShot(
                gameplay,
                speed,
                1.2 + offset,
                1 / 60
            );

            if (r.entered) {
                entered += 1;
                if (r.captured) {
                    captured += 1;
                } else {
                    missed += 1;
                }
            }

        }

        totalMissed += missed;
        totalEntered += entered;

        console.log(
            `    ${String(speed).padStart(3)}      ` +
            `${String(entered).padStart(2)}/12     ` +
            `${String(captured).padStart(2)}       ` +
            `${missed}`
        );

        check(
            `B1.${speed} every entering shot at ${speed} u/s is ` +
            `captured (${PHASES} phases)`,
            missed === 0,
            `${missed} of ${entered} entering shots missed`
        );

    }

    check(
        "B2. and the shots really did enter - not a vacuous pass",
        totalEntered === SPEEDS.length * PHASES,
        `${totalEntered} of ${SPEEDS.length * PHASES} entered`
    );

    check(
        "B3. zero missed captures overall",
        totalMissed === 0,
        `${totalMissed} missed`
    );

    gameplay.dispose();
}

// ============================================================
section("C. the result does not depend on render cadence");
// ============================================================
//
// The server resolves at a fixed 1/60; clients render at
// whatever rAF gives. Before CP13 these disagreed on identical
// shots.

{
    const gameplay = await makeScene();

    const CADENCES = [
        ["1/30", 1 / 30],
        ["1/60 (server)", 1 / 60],
        ["1/90", 1 / 90],
        ["1/120", 1 / 120],
        ["1/144", 1 / 144],
        ["jitter 8-25ms", null],
        ["jitter 4-40ms", null]
    ];

    console.log("\n    speed   " +
        CADENCES.map((c) => c[0].split(" ")[0]).join("  "));

    let disagreements = 0;

    for (const speed of [20, 24, 28, 32, 40]) {

        const results = [];

        for (const [name, dt] of CADENCES) {

            let seed = 12345 + speed;

            const nextDelta = () => {

                if (dt !== null) {
                    return dt;
                }

                // Deterministic pseudo-jitter, so a failure can
                // be reproduced exactly.
                seed = (seed * 1103515245 + 12345) % 2147483648;

                const u = seed / 2147483648;

                return name === "jitter 8-25ms"
                    ? 0.008 + u * 0.017
                    : 0.004 + u * 0.036;

            };

            const cue = gameplay.rack.cueBall;

            gameplay.pockets.cueBallScratched = false;
            gameplay.pockets.animating.delete(cue);
            cue.mesh.visible = true;
            cue.setPosition(1.2, 0);
            cue.stop();
            cue.setVelocity(speed, 0);

            let captured = false;

            for (let frame = 0; frame < 600; frame += 1) {

                await hush(
                    async () => gameplay.step(nextDelta())
                );

                if (gameplay.pockets.cueBallScratched) {
                    captured = true;
                    break;
                }

                if (!cue.body) {
                    break;
                }

                const p = cue.getPosition();

                if (Math.abs(p.x) > 100 || p.x < 0.4) {
                    break;
                }

            }

            results.push(captured);

        }

        const agreed = results.every((r) => r === results[0]);

        if (!agreed) {
            disagreements += 1;
        }

        console.log(
            `    ${String(speed).padStart(3)}     ` +
            results.map((r) => String(r).padEnd(6)).join(" ")
        );

        check(
            `C1.${speed} every render cadence agrees at ` +
            `${speed} u/s`,
            agreed,
            JSON.stringify(results)
        );

    }

    check(
        "C2. no cadence disagreements at any tested speed",
        disagreements === 0,
        `${disagreements} speeds disagreed`
    );

    gameplay.dispose();
}

// ============================================================
section("D. no over-detection");
// ============================================================

{
    const gameplay = await makeScene();

    const cue = gameplay.rack.cueBall;

    // Straight down the middle of the table: never within reach
    // of any pocket.
    gameplay.pockets.cueBallScratched = false;
    cue.setPosition(0, -2.0);
    cue.stop();

    const world = gameplay.physicsWorld.world;
    const origStep = world.step.bind(world);

    let closest = Infinity;

    world.step = (...args) => {

        const r = origStep(...args);

        if (cue.body) {

            const p = cue.getPosition();

            for (const pocket of gameplay.physicsWorld
                .colliders.pockets) {

                closest = Math.min(
                    closest,
                    Math.hypot(p.x - pocket.x, p.z - pocket.z)
                );

            }

        }

        return r;

    };

    cue.setVelocity(0, 6);

    for (let frame = 0; frame < 240; frame += 1) {
        await hush(async () => gameplay.step(1 / 60));
    }

    world.step = origStep;

    check(
        "D1. a ball that never reaches a sensor is not pocketed",
        gameplay.pockets.cueBallScratched === false,
        `scratched=${gameplay.pockets.cueBallScratched}`
    );

    check(
        "D1b. and it genuinely stayed clear - closest approach " +
        "exceeded the capture radius",
        closest > CAPTURE_RADIUS,
        `closest ${f(closest)} vs capture ${f(CAPTURE_RADIUS)}`
    );

    check(
        "D2. no object ball was pocketed either",
        gameplay.pockets.pocketed.size === 0 &&
        gameplay.pockets.animating.size === 0,
        `${gameplay.pockets.pocketed.size} pocketed, ` +
        `${gameplay.pockets.animating.size} animating`
    );

    gameplay.dispose();
}

// ============================================================
section("E. drop ordering is deterministic across cadences");
// ============================================================
//
// GameRules assigns groups by the order balls drop (see the
// CP11A characterisation), so an order that shifted with frame
// rate would move a real-money outcome.
//
// ---- WHY THIS USES A STAGED LAYOUT, NOT A BREAK ----
//
// A 16-ball break cannot answer this question, because the
// break's TRAJECTORY is already frame-rate dependent for a
// reason that has nothing to do with pocket detection.
// RollingModel.update() is invoked once per rendered FRAME while
// physics advances in 1/480 substeps, so its velocity writes -
// the angular blend, and since CP12 the linear rolling
// resistance - land at different points in the substep sequence
// at different cadences. A break amplifies any such difference
// chaotically.
//
// Measured, same break advanced to exactly 480 substeps:
//
//   RollingModel ENABLED   1/30 diverges 0.88u from 1/60
//                          1/120 diverges 1.37u
//   RollingModel DISABLED  1/30, 1/60, 1/120 bit-identical (0.000000)
//
// So the balls genuinely go to different places, and asking
// whether they were DETECTED in the same order is meaningless.
// That divergence predates CP13 and is untouched by it; CP12
// corrected the delta VALUE handed to RollingModel but not the
// cadence at which it is invoked. It needs its own checkpoint.
//
// What CP13 owns is: given the same trajectory, does detection
// report pots in the same order at any cadence? Three balls are
// therefore launched at three different pockets, well separated,
// with no ball-to-ball contact and no cushion rebound - so the
// arrival order is unambiguous and the only variable left is the
// detector.

{
    async function stagedDrops(dt) {

        const gameplay = await makeScene();

        const pick = (n) =>
            gameplay.rack.objectBalls.find((b) => b.number === n);

        // Nearest: straight at the +x side pocket.
        pick(1).setPosition(1.9, 0);
        pick(1).stop();
        pick(1).setVelocity(5, 0);

        // Middle: straight at the -x side pocket.
        pick(2).setPosition(-1.4, 0);
        pick(2).stop();
        pick(2).setVelocity(-5, 0);

        // Farthest: up the diagonal into the +x/+z corner.
        pick(3).setPosition(1.2, 3.6);
        pick(3).stop();

        const ux = TABLE.PLAY_WIDTH / 2 - 1.2;
        const uz = TABLE.PLAY_LENGTH / 2 - 3.6;
        const um = Math.hypot(ux, uz);

        pick(3).setVelocity(5 * ux / um, 5 * uz / um);

        const order = [];

        gameplay.pockets.onPocket = (event) => {
            order.push(event.number);
        };

        for (let frame = 0; frame < 1200; frame += 1) {

            await hush(async () => gameplay.step(dt));

            if (order.length >= 3) {
                break;
            }

        }

        gameplay.dispose();

        return order;

    }

    const cadences = [
        ["1/30", 1 / 30],
        ["1/60", 1 / 60],
        ["1/90", 1 / 90],
        ["1/120", 1 / 120],
        ["1/144", 1 / 144]
    ];

    const seen = [];

    console.log("");

    for (const [name, dt] of cadences) {

        const order = await stagedDrops(dt);

        seen.push({ name, order });

        console.log(
            `    ${name.padEnd(6)} drop order ` +
            `${JSON.stringify(order)}`
        );

    }

    const first = JSON.stringify(seen[0].order);

    check(
        "E1. three staged drops land in the same ORDER at every " +
        "render cadence",
        seen.every((s) => JSON.stringify(s.order) === first),
        seen.map((s) => `${s.name}:${JSON.stringify(s.order)}`)
            .join(" ")
    );

    check(
        "E2. all three were detected - not an empty match",
        seen.every((s) => s.order.length === 3),
        seen.map((s) => `${s.name}:${s.order.length}`).join(" ")
    );

    check(
        "E3. and the order is the one the geometry dictates, " +
        "nearest pocket first",
        first === JSON.stringify([1, 2, 3]),
        first
    );
}

// ============================================================
section("F. the drop animation stays on RENDER time");
// ============================================================
//
// Detection moved to simulation time; the animation must not
// follow it. A drop lasts DROP.DURATION of wall clock whatever
// the frame rate, and must advance once per frame - not once per
// substep, which at 60fps would run it 8x too fast.
//
// MUTATION: advance the animation once per physics substep and
// F1 fails - the measured duration collapses toward
// DURATION / 8.

{
    async function dropDuration(dt) {

        const gameplay = await makeScene();

        const cue = gameplay.rack.cueBall;

        gameplay.pockets.cueBallScratched = false;

        // Roll gently straight into the side pocket.
        cue.setPosition(1.9, 0);
        cue.stop();
        cue.setVelocity(4, 0);

        let elapsed = 0;
        let started = false;
        let animationSeconds = 0;

        for (let frame = 0; frame < 2000; frame += 1) {

            await hush(async () => gameplay.step(dt));

            elapsed += dt;

            if (!started && gameplay.pockets.animating.size > 0) {
                started = true;
                animationSeconds = 0;
            }

            if (started) {

                animationSeconds += dt;

                if (gameplay.pockets.animating.size === 0) {
                    break;
                }

            }

        }

        gameplay.dispose();

        return { started, animationSeconds, elapsed };

    }

    const slow = await dropDuration(1 / 30);
    const fast = await dropDuration(1 / 144);

    console.log(
        `\n    DROP.DURATION ${f(POCKET_DROP.DURATION, 3)}s` +
        `   at 1/30: ${f(slow.animationSeconds, 4)}s` +
        `   at 1/144: ${f(fast.animationSeconds, 4)}s`
    );

    check(
        "F0. the drop actually ran in both cases",
        slow.started && fast.started,
        `30fps=${slow.started} 144fps=${fast.started}`
    );

    // One frame of tolerance at the slower cadence: the loop can
    // only notice completion on a frame boundary.
    check(
        "F1. a 30fps drop lasts DROP.DURATION of wall clock",
        Math.abs(slow.animationSeconds - POCKET_DROP.DURATION) <
        (1 / 30) + 1e-9,
        `${f(slow.animationSeconds, 4)}s vs ` +
        `${f(POCKET_DROP.DURATION, 3)}s`
    );

    check(
        "F2. a 144fps drop lasts the same wall clock",
        Math.abs(fast.animationSeconds - POCKET_DROP.DURATION) <
        (1 / 144) + 1e-9,
        `${f(fast.animationSeconds, 4)}s vs ` +
        `${f(POCKET_DROP.DURATION, 3)}s`
    );

    check(
        "F3. the two cadences agree with each other to within a " +
        "frame",
        Math.abs(slow.animationSeconds - fast.animationSeconds) <
        (1 / 30) + 1e-9,
        `${f(slow.animationSeconds, 4)} vs ` +
        `${f(fast.animationSeconds, 4)}`
    );

    // If the animation were advanced per substep it would finish
    // in roughly DURATION / 8 at 60fps. Name that explicitly so
    // the mutation has something to fail against.
    check(
        "F4. and is nowhere near substep-paced (DURATION / 8)",
        slow.animationSeconds > POCKET_DROP.DURATION * 0.5,
        `${f(slow.animationSeconds, 4)}s vs substep-paced ` +
        `${f(POCKET_DROP.DURATION / 8, 4)}s`
    );
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
