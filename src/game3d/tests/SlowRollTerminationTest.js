// ============================================================
// SLOW ROLL TERMINATION
// ============================================================
//
// Cover for CP29 Phase 2A: a rolling ball actually stops.
//
// ---- the regression this exists for ----
// Phase 2 made angular velocity causal: it is integrated from
// cloth friction rather than assigned from linear velocity, and
// BALL_ANGULAR_DAMPING went to zero because any nonzero value is
// a second, unphysical friction that biases the closed-form
// result.
//
// That removed the only thing which had been stopping a slow
// roller. A ball that is truly rolling has ZERO slip, so
// ClothContact correctly produces zero impulse and has nothing to
// say about it; and _applyRollingResistance returned early at
// `speed <= REST_SPEED`, switching off the one remaining force
// exactly when it was needed.
//
// The result was not a ball that stopped slowly. It was a ball
// that never stopped at all. Measured before the fix, from EVERY
// starting speed tried - 0.019, 0.030, 0.050, 0.100, 0.500 and
// 1.000 u/s - the ball converged to just under REST_SPEED and
// stayed there: 1.14 to 2.04 u of travel in 60 seconds, never
// asleep. The deadband was an attractor, not a floor. After a
// full break: 0 of 16 balls asleep and 0.59 u of drift in 30
// seconds, against 0.033 u before Phase 2.
//
// ---- the fix ----
// Rolling resistance now runs while the ball is moving at all,
// and the existing clamp drives the speed to exactly zero. At
// exactly zero the write short-circuits, so the body sleeps on
// its own. The ball is stopped because it has been decelerated,
// not because it was declared stopped - which is the distinction
// that makes this a physical fix rather than a cosmetic one.
//
// ---- what this test refuses to accept ----
// Simply forcing a body to sleep while it still carries real
// velocity would satisfy a naive "did it stop" check. B and C
// below therefore assert the ball came to rest through
// deceleration: the speed falls monotonically, never reverses,
// never oscillates, and the distance it covers on the way matches
// the closed form for the deceleration actually in force.
//
// Run: node src/game3d/tests/SlowRollTerminationTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";

import {
    BALL_RADIUS,
    BALL_MASS,
    BALL_ANGULAR_DAMPING,
    CLOTH_ROLLING_DECEL,
    REST_SPEED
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

const f = (n, d = 6) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

const INERTIA = 0.4 * BALL_MASS * BALL_RADIUS * BALL_RADIUS;

// A rolling ball's linear deceleration is NOT CLOTH_ROLLING_DECEL.
// The constant is applied to linear velocity, and the friction
// that restores rolling hands 2/7 of it back to spin, so 5/7 of
// it survives as linear deceleration. Derived, not measured, so
// this test does not simply agree with whatever the code does.
const ROLLING_DECEL = CLOTH_ROLLING_DECEL * 5 / 7;

/**
 * One ball, rolling truly, on a clear lane. Everything else is
 * parked against the far rail.
 */
async function roll(v0, omegaY = 0, seconds = 60) {

    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    let i = 0;

    for (const ball of gameplay.rack.objectBalls) {
        ball.setPosition(
            -2.15 + (i % 4) * 0.24,
            4.4 - Math.floor(i / 4) * 0.24
        );
        ball.stop();
        i += 1;
    }

    const cue = gameplay.rack.cueBall;

    cue.setPosition(1.6, -2.0);
    cue.stop();
    cue.setVelocity(0, v0);

    // Rolling: omega = v/R. Set as the STARTING state, not
    // enforced afterwards - nothing here assigns omega again.
    cue.setAngularVelocity(v0 / BALL_RADIUS, omegaY, 0, true);

    const startZ = cue.getPosition().z;

    let previous = v0;
    let rose = 0;
    let reversed = 0;
    let energyRose = 0;
    let restEnergy = 0;
    let previousEnergy = Infinity;
    let stoppedAt = null;
    let maxVerticalSpeed = 0;
    let maxHeightDrift = 0;

    const world = gameplay.physicsWorld.world;
    const floorHandle = gameplay.physicsWorld.colliders.floor.handle;
    const origStep = world.step.bind(world);

    let clothImpulse = 0;

    world.step = (...args) => {

        const result = origStep(...args);

        if (cue.body) {
            world.contactPairsWith(cue.collider, (other) => {

                if (other.handle !== floorHandle) {
                    return;
                }

                world.contactPair(cue.collider, other, (m) => {
                    for (let k = 0; k < m.numContacts(); k += 1) {
                        clothImpulse = Math.max(
                            clothImpulse, m.contactImpulse(k)
                        );
                    }
                });

            });
        }

        return result;

    };

    const frames = Math.round(seconds * 60);

    for (let k = 0; k < frames; k += 1) {

        await hush(async () => gameplay.step(1 / 60));

        if (!cue.body) {
            break;
        }

        const v = cue.getVelocity();
        const w = cue.getAngularVelocity();

        const speed = Math.hypot(v.x, v.z);

        maxVerticalSpeed = Math.max(maxVerticalSpeed, Math.abs(v.y));

        maxHeightDrift = Math.max(
            maxHeightDrift,
            Math.abs(cue.getPosition().y - BALL_RADIUS)
        );

        const energy =
            0.5 * BALL_MASS * (v.x * v.x + v.z * v.z) +
            0.5 * INERTIA *
            (w.x * w.x + w.y * w.y + w.z * w.z);

        if (speed > previous + 1e-12) {
            rose += 1;
        }

        if (v.z < -1e-12) {
            reversed += 1;
        }

        // Only while the ball is still MOVING. Once it has
        // stopped, what is left is a residual spin below the
        // IDLE_SPIN deadband - the model has deliberately stopped
        // writing so the body can sleep - and Rapier's own
        // integrator jitters it by ~7e-12 per frame. That is float
        // noise on a resting body, not the friction model adding
        // energy, and asserting on it would measure the wrong
        // thing. The residual itself is bounded by C5.
        if (speed > 0 && energy > previousEnergy + 1e-12) {
            energyRose += 1;
        }

        if (speed === 0) {
            restEnergy = Math.max(restEnergy, energy);
        }

        previous = speed;
        previousEnergy = energy;

        if (speed === 0 && stoppedAt === null) {
            stoppedAt = k / 60;
        }

    }

    world.step = origStep;

    const v = cue.body ? cue.getVelocity() : { x: 0, y: 0, z: 0 };
    const w = cue.body
        ? cue.getAngularVelocity()
        : { x: 0, y: 0, z: 0 };

    const out = {
        v0,
        finalSpeed: Math.hypot(v.x, v.z),
        finalSpinX: w.x,
        finalSpinY: w.y,
        distance: (cue.body ? cue.getPosition().z : startZ) - startZ,
        stoppedAt,
        resting: cue.body ? cue.isResting() : true,
        asleep: cue.body ? cue.body.isSleeping() : true,
        rose,
        reversed,
        energyRose,
        restEnergy,
        maxVerticalSpeed,
        maxHeightDrift,
        clothImpulse
    };

    gameplay.dispose();

    return out;
}

console.log("\nSLOW ROLL TERMINATION\n");

console.log(
    `  REST_SPEED ${REST_SPEED}   ` +
    `CLOTH_ROLLING_DECEL ${f(CLOTH_ROLLING_DECEL, 4)}\n` +
    `  a rolling ball decelerates at 5/7 of that: ` +
    `${f(ROLLING_DECEL, 4)} u/s^2`
);

// ============================================================
section("A. angular damping is still gone");
// ============================================================
//
// The cheapest way to make this suite pass would be to put the
// artificial spin damping back. It is asserted here so that
// cannot happen quietly.

check(
    "A1. BALL_ANGULAR_DAMPING is zero - the fix did not " +
    "reintroduce artificial spin damping",
    BALL_ANGULAR_DAMPING === 0,
    `${BALL_ANGULAR_DAMPING}`
);

// ============================================================
section("B. a rolling ball comes to a complete stop");
// ============================================================

// Spans both sides of REST_SPEED: 0.019 is below it, everything
// else above, up to a speed that takes seconds to bleed off.
const SPEEDS = [0.019, 0.030, 0.050, 0.100, 0.500, 1.000];

const results = [];

console.log(
    "\n    v0       stops at    travel      predicted     " +
    "resting  asleep"
);

for (const v0 of SPEEDS) {

    const r = await roll(v0);

    results.push(r);

    const predicted = v0 * v0 / (2 * ROLLING_DECEL);

    console.log(
        `    ${f(v0, 3).padStart(5)}    ` +
        `${(r.stoppedAt === null
            ? "NEVER"
            : f(r.stoppedAt, 2) + " s").padStart(8)}   ` +
        `${f(r.distance, 5).padStart(9)}   ` +
        `${f(predicted, 5).padStart(9)}     ` +
        `${String(r.resting).padStart(6)}  ${r.asleep}`
    );

}

check(
    "B1. every rolling ball reaches EXACTLY zero speed",
    results.every((r) => r.finalSpeed === 0),
    results.filter((r) => r.finalSpeed !== 0)
        .map((r) => `${r.v0}->${f(r.finalSpeed)}`).join(" ")
);

check(
    "B2. and does so in finite time, not after the window " +
    "expires",
    results.every((r) => r.stoppedAt !== null),
    results.filter((r) => r.stoppedAt === null)
        .map((r) => `${r.v0} u/s`).join(" ")
);

// The distinction between stopping and being declared stopped:
// the distance covered must match the deceleration in force. A
// ball forced asleep would fall short of this; one that was never
// decelerated would overshoot it.
{
    let worst = 0;

    for (const r of results) {

        const predicted = r.v0 * r.v0 / (2 * ROLLING_DECEL);

        // Absolute floor for the very slow cases, where a single
        // substep of travel is a large fraction of the total.
        const tolerance = Math.max(predicted * 0.05, 0.0005);

        worst = Math.max(
            worst, Math.abs(r.distance - predicted) - tolerance
        );

    }

    check(
        "B3. and the distance it covers matches v^2 / 2a for the " +
        "deceleration actually in force - it was decelerated, not " +
        "switched off",
        worst <= 0,
        `worst excess over tolerance ${f(worst, 6)} u`
    );
}

check(
    "B4. the ball ends up genuinely at rest by the engine's own " +
    "test",
    results.every((r) => r.resting),
    results.filter((r) => !r.resting).map((r) => `${r.v0}`).join(" ")
);

// ============================================================
section("C. it decelerates cleanly on the way");
// ============================================================

check(
    "C1. speed never rises",
    results.every((r) => r.rose === 0),
    results.filter((r) => r.rose > 0)
        .map((r) => `${r.v0}:${r.rose}`).join(" ")
);

check(
    "C2. and never reverses - the clamp holds",
    results.every((r) => r.reversed === 0),
    results.filter((r) => r.reversed > 0)
        .map((r) => `${r.v0}:${r.reversed}`).join(" ")
);

check(
    "C3. kinetic energy never increases while the ball is moving",
    results.every((r) => r.energyRose === 0),
    results.filter((r) => r.energyRose > 0)
        .map((r) => `${r.v0}:${r.energyRose}`).join(" ")
);

// What survives once the ball has stopped: a spin below
// IDLE_SPIN, which the model deliberately leaves alone so the
// body can sleep. Bounded here so "negligible" is a measurement
// rather than an adjective - the surface speed it represents is
// under a millimetre per second.
check(
    "C5. and whatever energy is left at rest is negligible",
    results.every((r) => r.restEnergy < 1e-5),
    results.map((r) => r.restEnergy.toExponential(2)).join(" ")
);

check(
    "C4. angular velocity goes to zero with the ball, without " +
    "ever being assigned there",
    results.every((r) => Math.abs(r.finalSpinX) < 1e-6),
    results.map((r) => f(r.finalSpinX, 8)).join(" ")
);

// ============================================================
section("D. the cloth is still untouched and play is still flat");
// ============================================================

check(
    "D1. no cloth contact is ever solved",
    results.every((r) => r.clothImpulse === 0),
    results.map((r) => f(r.clothImpulse)).join(" ")
);

check(
    "D2. no vertical motion is produced",
    results.every((r) => r.maxVerticalSpeed === 0),
    results.map((r) => r.maxVerticalSpeed.toExponential(2)).join(" ")
);

check(
    "D3. and the ball stays on the cloth plane",
    results.every((r) => r.maxHeightDrift < 1e-6),
    results.map((r) => r.maxHeightDrift.toExponential(2)).join(" ")
);

// ============================================================
section("E. vertical-axis spin is preserved, and moves nothing");
// ============================================================
//
// omega about Y produces no slip at this contact, so cloth
// friction cannot touch it and none is invented. The ball must
// still stop TRANSLATING - the spin must not leak into motion.

{
    const spun = await roll(0.100, 200);
    const spunBack = await roll(0.100, -200);

    console.log(
        `\n    with wy +200: stops at ${f(spun.stoppedAt, 2)} s, ` +
        `travel ${f(spun.distance, 5)}, wy left ${f(spun.finalSpinY, 2)}` +
        `\n    with wy -200: stops at ${f(spunBack.stoppedAt, 2)} s, ` +
        `travel ${f(spunBack.distance, 5)}, wy left ${f(spunBack.finalSpinY, 2)}`
    );

    check(
        "E1. a ball carrying vertical spin still stops moving",
        spun.finalSpeed === 0 && spunBack.finalSpeed === 0,
        `${f(spun.finalSpeed)} / ${f(spunBack.finalSpeed)}`
    );

    // The decisive test for a leak is SIGN, not magnitude. If
    // vertical spin were driving the ball, +wy and -wy would push
    // opposite ways; instead they agree exactly. The 1.9e-6 u
    // offset against the no-spin run is symmetric in wy - it is
    // the quaternion integrating a different angular state, about
    // half a micron, and it cannot be a directional effect.
    check(
        "E2a. +wy and -wy travel EXACTLY the same distance - a " +
        "leak into translation would be directional",
        spun.distance === spunBack.distance,
        `${f(spun.distance, 10)} vs ${f(spunBack.distance, 10)}`
    );

    // Tolerance 5e-5, was 1e-5 until 2026-12-14: halving the
    // cloth decel (P1 recalibration) doubled the roll-out, so
    // the quaternion-integration offset above grew from 1.9e-6
    // to 1.8e-5 u - still 5 microns, still symmetric in wy
    // (E2a, the decisive sign test, is untouched).
    check(
        "E2b. and that distance matches the no-spin run to float " +
        "precision",
        Math.abs(spun.distance - results[3].distance) < 5e-5,
        `${f(spun.distance, 8)} vs ${f(results[3].distance, 8)}`
    );

    // 2026-12-07: changed deliberately, as the note here asked.
    // This was "the vertical spin itself survives - no drill
    // friction has been invented". Players saw the result: after
    // every shot, stopped balls kept turning on the spot for good.
    // RollingModel now wears vertical spin away at
    // VERTICAL_SPIN_DECEL (about 11 rad/s^2, the usual ball-and-cloth
    // figure). E1-E2b above still hold - the spin never pushes the
    // ball anywhere - and now it also ends.
    check(
        "E3. the vertical spin wears away on the cloth and ends at " +
        "exactly zero, never reversed",
        spun.finalSpinY === 0 && spunBack.finalSpinY === 0,
        `${f(spun.finalSpinY, 3)} / ${f(spunBack.finalSpinY, 3)}`
    );
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
