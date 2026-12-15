// ============================================================
// CLOTH ROLLING RESISTANCE
// ============================================================
//
// Cover for CP12: constant-deceleration cloth resistance.
//
// ---- the bug ----
// Rapier's linear damping is velocity-proportional, so coast
// distance is v/k - LINEAR in v. A full-ball hit leaves the cue
// ball with (1-e)/2 = 2.97% of its impact speed pointing straight
// down the line the object ball just took, and v/0.55 carried
// that residual far enough to reach the pocket the object ball
// had just entered. Measured, object ball 0.60u from a corner:
//
//   power 0.40  residual 0.272 u/s  coast 0.494u  no scratch
//   power 0.50  residual 0.376 u/s  coast 0.684u  SCRATCH
//   power 0.60  residual 0.502 u/s  coast 0.913u  SCRATCH
//   power 0.90  residual 1.022 u/s  coast 1.858u  SCRATCH
//
// The ball-to-ball collision response was measured as CORRECT at
// every power and every cut angle (ratio 0.0297 = (1-e)/2 for
// e = 0.94; cue departs the tangent at 77-89 degrees). The fault
// was never the collision - it was what the cloth did with the
// residual afterwards.
//
// Fix: CLOTH_ROLLING_DECEL, a constant deceleration applied to
// linear velocity in RollingModel. Coast becomes v^2/2a.
//
// It was tried ADDITIVELY first, with BALL_LINEAR_DAMPING left at
// 0.55, and that does not work: the two laws together made the
// minimum shot coast 3.22u against the 4.800u from the cue ball's
// start to the nearest racked ball, so every shot below power
// ~0.18 died before touching anything and a full-power break
// potted nothing. The damping was only ever a placeholder for
// this force - its own comment said so - so it is now 0 and this
// is the whole cloth model. Decel alone gives 8.17u for that same
// minimum shot, which is what real cloth gives.
//
// ---- what runs for real ----
// The production GameplayScene driven through takeShotInstant()
// and step() - the same class and the same path the server uses
// to resolve every paid shot. No physics is mocked.
//
// Not one assertion here is satisfied by finding a constant in
// the source. See the mutation notes on each section.
//
// Run: node src/game3d/tests/ClothRollingResistanceTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";

import {
    REST_SPEED,
    BALL_LINEAR_DAMPING,
    CLOTH_ROLLING_DECEL,
    CLOTH_FRICTION,
    CLOTH_NORMAL_GRAVITY,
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

const RENDER_DT = 1 / 60;

// The largest simulated step GameplayScene can ever hand the
// rolling model, from the MAX_STEPS_PER_FRAME accumulator cap.
const CAPPED_DT = MAX_STEPS_PER_FRAME * FIXED_TIMESTEP;

// ------------------------------------------------------------
// Harness
// ------------------------------------------------------------

/**
 * A real GameplayScene with every object ball parked in two rows
 * at the far end, clear of the pockets and of any shot line used
 * below. Nothing is stubbed.
 */
async function makeScene(keep = null) {

    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    let i = 0;

    for (const ball of gameplay.rack.objectBalls) {

        if (keep !== null && ball.number === keep) {
            continue;
        }

        const row = i < 7 ? 0 : 1;
        const col = i % 7;

        ball.setPosition(-0.9 + col * 0.3, -3.6 + row * 0.35);
        ball.stop();

        i += 1;

    }

    return gameplay;

}

/** Corner pocket used by every potting assertion below. */
const POCKET = { x: 2.4, z: 4.8 };

/** Object ball 0.60u out from that pocket, on the diagonal. */
const OBJECT = {
    x: POCKET.x + 0.6 * Math.cos(Math.PI * 1.25),
    z: POCKET.z + 0.6 * Math.sin(Math.PI * 1.25)
};

/**
 * The shot the bug was found with: cue ball placed directly
 * behind the object ball on the line to the pocket, so the hit is
 * full-ball and the cue ball's residual points at the pocket.
 *
 * Runs the production pipeline to settle and reports the verdict.
 */
async function straightOnPot(power, objectBall = 1, back = 1.2) {

    const gameplay = await makeScene(objectBall);

    const target = gameplay.rack.objectBalls.find(
        (b) => b.number === objectBall
    );

    target.setPosition(OBJECT.x, OBJECT.z);
    target.stop();

    const ux = POCKET.x - OBJECT.x;
    const uz = POCKET.z - OBJECT.z;
    const um = Math.hypot(ux, uz);

    const dir = { x: ux / um, z: uz / um };

    gameplay.rack.cueBall.setPosition(
        OBJECT.x - back * dir.x,
        OBJECT.z - back * dir.z
    );
    gameplay.rack.cueBall.stop();

    gameplay.contacts.reset();

    const before = gameplay.rules.lastResult;

    gameplay.aim.direction.set(dir.x, 0, dir.z).normalize();

    const record = await hush(
        () => gameplay.takeShotInstant(power)
    );

    if (!record) {
        return { rejected: true };
    }

    let settledFrame = -1;

    for (let frame = 0; frame < 3600; frame += 1) {

        await hush(async () => gameplay.step(RENDER_DT));

        if (
            gameplay.rules.lastResult &&
            gameplay.rules.lastResult !== before
        ) {
            settledFrame = frame;
            break;
        }

    }

    const result = gameplay.rules.lastResult;

    return {
        potted: [...result.pocketedBalls],
        scratch: result.cueBallScratch,
        foulReason: result.foulReason,
        settledFrame
    };

}

/**
 * Launches the cue ball in a straight line across open cloth and
 * measures how far it travels before the engine calls it stopped.
 * REST_SPEED is the engine's own definition of rest
 * (PoolBall.isResting()), so this is coast distance in the terms
 * the rest of the codebase already uses.
 */
async function coastDistance(speed) {

    const gameplay = await makeScene();

    const cue = gameplay.rack.cueBall;

    cue.setPosition(0, -1.0);
    cue.stop();

    const start = cue.getPosition().x;

    cue.setVelocity(speed, 0);

    for (let frame = 0; frame < 3600; frame += 1) {

        await hush(async () => gameplay.step(RENDER_DT));

        if (cue.isResting()) {
            break;
        }

    }

    return Math.abs(cue.getPosition().x - start);

}

/** Counts calls to setVelocity on one ball. */
function spyOn(ball) {

    const original = ball.setVelocity.bind(ball);

    const spy = {
        writes: 0,
        restore: () => { ball.setVelocity = original; }
    };

    ball.setVelocity = (x, z, y) => {
        spy.writes += 1;
        return original(x, z, y);
    };

    return spy;

}

// ------------------------------------------------------------

console.log("\nCLOTH ROLLING RESISTANCE\n");

console.log(
    `  damping k = ${BALL_LINEAR_DAMPING}, ` +
    `decel a = ${f(CLOTH_ROLLING_DECEL, 5)} u/s^2, ` +
    `REST_SPEED = ${REST_SPEED}, capped dt = ${f(CAPPED_DT, 5)}`
);

// ============================================================
section("A. coast distance scales quadratically, not linearly");
// ============================================================
//
// The whole point of the fix. Velocity-proportional damping alone
// gives d = v/k, so doubling v exactly doubles the coast. A
// constant deceleration gives d = v^2/2a, so doubling v
// quadruples it. With both laws present the ratio must land
// strictly between - and at these low speeds, where a dominates
// kv, it must land well clear of the linear-only value of 2.
//
// MUTATION: delete the deceleration term and every ratio below
// collapses to 2.0 and every measured distance jumps to v/k.

// The pre-CP12 value of BALL_LINEAR_DAMPING. Kept here as the
// reference the fix is measured against - the constant itself is
// now 0, so v/k is no longer computable from it and the old law
// has to be named explicitly to stay falsifiable.
const LEGACY_DAMPING = 0.55;

// Speeds chosen so the whole coast fits on open cloth: the ball
// starts at x=0 and the cushion face is 2.292u away, so anything
// that would reach it is measuring the wrong thing.
const SPEEDS = [0.125, 0.25, 0.5, 1.0];

const coasts = [];

for (const v of SPEEDS) {
    coasts.push(await coastDistance(v));
}

console.log(
    "\n    v       coast     v^2/2a    old v/k    ratio to prev"
);

for (let i = 0; i < SPEEDS.length; i += 1) {

    const quadratic =
        (SPEEDS[i] * SPEEDS[i]) / (2 * CLOTH_ROLLING_DECEL);

    console.log(
        `    ${f(SPEEDS[i], 3)}   ${f(coasts[i])}    ` +
        `${f(quadratic)}    ` +
        `${f(SPEEDS[i] / LEGACY_DAMPING)}     ` +
        `${i === 0 ? "-" : f(coasts[i] / coasts[i - 1], 3)}`
    );

}

// Doubling v QUADRUPLES the coast under v^2/2a and merely doubles
// it under v/k. Anything at or below 2 is the old law.
//
// MUTATION: delete the deceleration term and every ratio here
// collapses toward 2.
for (let i = 1; i < SPEEDS.length; i += 1) {

    const ratio = coasts[i] / coasts[i - 1];

    check(
        `A1.${i} doubling v from ${SPEEDS[i - 1]} to ` +
        `${SPEEDS[i]} roughly QUADRUPLES the coast`,
        ratio > 3.4 && ratio < 4.6,
        `ratio ${f(ratio, 3)} - quadratic is 4.0, ` +
        "the old linear law would give exactly 2.0"
    );

}

// ---- WAS: coast == v^2 / (2 * CLOTH_ROLLING_DECEL) ----
//
// That was right while rolling resistance was the ONLY force on a
// moving ball. CP29 gave the cloth a real contact, so a ball
// struck without spin - which is what coastDistance does - now
// SLIDES first and only then rolls, and the two phases have very
// different decelerations.
//
// The shape assertions above are untouched and still pass: the
// coast is still quadratic in v (measured ratios 4.10, 4.02,
// 4.00). What changed is the magnitude, by a consistent factor of
// about 0.723 - which is not a fudge, it is the two-phase law.
//
// SLIDING. Friction and rolling resistance both act on the
// centre, so
//
//     a_slide = mu*g + a_r
//
// while the contact slip decays faster, because the same friction
// impulse also spins the ball up. For a solid sphere the slip
// responds with the 3.5/m effective inverse mass (see
// ClothContact), so
//
//     a_slip = 3.5*mu*g + a_r
//
// Rolling begins when the slip reaches zero, which happens after
// the centre has lost (a_slide / a_slip) of its speed:
//
//     lambda = 1 - (mu*g + a_r) / (3.5*mu*g + a_r)
//
// NOTE this is NOT the textbook 5/7. The classic result assumes
// friction is the only force; here rolling resistance is also
// removing centre speed during the slide, so rolling is reached
// LOWER. lambda works out at 0.69407 against 5/7 = 0.71429, and
// the measurement agrees: 0.6936, 0.6936, 0.6938, 0.6939, 0.6940
// at v0 = 0.5, 1, 2, 4, 8 - flat across a 16x speed range.
//
// ROLLING. Rolling resistance is applied to linear velocity, but
// the friction restoring the rolling state hands 2/7 of it back
// to spin, so only 5/7 survives as centre deceleration:
//
//     a_roll = 5/7 * a_r
//
// Measured 0.53974-0.53983 against 0.5399 predicted, with a
// constant residual slip of one substep's worth of a_r.
//
// Everything below is derived from the production constants. No
// value is copied from a run.
const MU_G = CLOTH_FRICTION * CLOTH_NORMAL_GRAVITY;
const A_SLIDE = MU_G + CLOTH_ROLLING_DECEL;
const A_SLIP = 3.5 * MU_G + CLOTH_ROLLING_DECEL;
const LAMBDA = 1 - A_SLIDE / A_SLIP;
const A_ROLL = CLOTH_ROLLING_DECEL * 5 / 7;

/** Two-phase coast for a ball struck with no spin. */
function predictedCoast(v0) {

    const slide =
        v0 * v0 * (1 - LAMBDA * LAMBDA) / (2 * A_SLIDE);

    const roll =
        (LAMBDA * v0) * (LAMBDA * v0) / (2 * A_ROLL);

    return slide + roll;

}

console.log(
    `\n    two-phase model: a_slide ${f(A_SLIDE, 4)}, ` +
    `a_slip ${f(A_SLIP, 4)}, lambda ${f(LAMBDA, 5)}, ` +
    `a_roll ${f(A_ROLL, 4)}`
);

for (let i = 0; i < SPEEDS.length; i += 1) {

    const quadratic = predictedCoast(SPEEDS[i]);

    // 5% of the predicted distance, plus a floor for the very
    // slow cases where a single substep of travel is a large
    // fraction of the total. Tighter than the 15% the old
    // single-phase assertion needed, because the model is better.
    check(
        `A1.${i + 1}b coast at v=${SPEEDS[i]} matches the ` +
        "two-phase slide-then-roll model",
        Math.abs(coasts[i] - quadratic) < quadratic * 0.05 + 0.0005,
        `${f(coasts[i])} vs ${f(quadratic)}`
    );

    // Factor 0.6, was 0.5 until 2026-12-14: the cloth
    // recalibration halved CLOTH_ROLLING_DECEL (0.2 -> 0.1
    // m/s^2, real-cloth range), so every coast doubled and
    // v=1 now reaches 52% of the old v/k distance instead of
    // 26%. The assertion's point is the SHAPE - constant
    // deceleration still kills a slow ball far sooner than
    // velocity-proportional damping, whose coast is linear in
    // v - and that still holds at every speed here.
    check(
        `A1.${i + 1}c coast at v=${SPEEDS[i]} is far short of ` +
        `the old v/k law (k=${LEGACY_DAMPING})`,
        coasts[i] < (SPEEDS[i] / LEGACY_DAMPING) * 0.6,
        `${f(coasts[i])} vs ${f(SPEEDS[i] / LEGACY_DAMPING)}`
    );

}

const halfUnit = coasts[SPEEDS.indexOf(0.5)];

check(
    "A2. a ball at 0.50 u/s coasts under 0.25u",
    halfUnit < 0.25,
    `${f(halfUnit)}u  (old law would give ` +
    `${f(0.5 / LEGACY_DAMPING)}u)`
);

// ============================================================
section("B. the write is clamped, deadbanded and never reversing");
// ============================================================
//
// B1 is not decorative. simulatedDelta is capped at
// MAX_STEPS_PER_FRAME * FIXED_TIMESTEP = 66.7ms (cap raised
// 16 -> 32 on 2026-12-14), and a * 0.0667 = 0.0504 - LARGER
// than REST_SPEED. A ball in the 0.020-0.050 u/s band on a
// capped frame is exactly the case
// where an unclamped subtraction sends it backwards.
//
// MUTATION: drop the Math.max(0, ...) clamp and B1 fails on the
// capped-delta rows.

{
    const gameplay = await makeScene();

    const cue = gameplay.rack.cueBall;

    const deltas = [RENDER_DT, 1 / 30, CAPPED_DT];

    const speeds = [
        0.021, 0.0225, 0.024, 0.03, 0.1, 0.5, 4.0
    ];

    let reversed = 0;
    let grew = 0;
    let cases = 0;

    for (const dt of deltas) {

        for (const v of speeds) {

            cue.setPosition(0, -1.0);
            cue.stop();
            cue.setVelocity(v, 0);

            gameplay.rolling.update(dt);

            const after = cue.getVelocity();

            // Original direction is +x, so a negative x component
            // is a reversal by inspection.
            if (after.x < 0) {
                reversed += 1;
            }

            // Rapier stores velocities as f32, so a value written
            // as a float64 comes back very slightly different.
            // The tolerance has to sit above that round-trip or
            // this reports float noise as a physics fault - which
            // it did on 3 of these 21 cases when the deceleration
            // was mutated out and no write happened at all.
            if (Math.hypot(after.x, after.z) > v * (1 + 1e-6)) {
                grew += 1;
            }

            cases += 1;

        }

    }

    check(
        "B1. velocity never reverses across " +
        `${cases} (speed, delta) cases`,
        reversed === 0,
        `${reversed} reversals`
    );

    check(
        "B1b. speed never increases",
        grew === 0,
        `${grew} cases gained speed`
    );

    // ---- RETIRED: B2a "no linear write below REST_SPEED" ----
    //
    // That deadband is gone, deliberately. It existed so a body
    // could sleep, but once omega became causal a truly rolling
    // ball has ZERO slip - so ClothContact produces no impulse -
    // and rolling resistance was the only force left that could
    // stop it. Returning early below REST_SPEED switched that off
    // exactly when it was needed, and the deadband turned out to
    // be an ATTRACTOR: balls converged to just under REST_SPEED
    // from any starting speed and stayed there, 1.14 u of travel
    // in 60 seconds, never asleep.
    //
    // So "no write below REST_SPEED" is no longer a property
    // worth having. B2b below is kept: it is the positive control
    // showing the model writes at all, and it never depended on
    // the deadband.
    //
    // The invariant that MATTERS - that a ball below REST_SPEED
    // is decelerated to a stop and then left alone - is asserted
    // by B3 below and by SlowRollTerminationTest.

    cue.setPosition(0, -1.0);
    cue.stop();
    cue.setVelocity(REST_SPEED * 1.05, 0);

    let spy = spyOn(cue);

    gameplay.rolling.update(RENDER_DT);

    spy.restore();

    cue.setPosition(0, -1.0);
    cue.stop();
    cue.setVelocity(REST_SPEED * 1.05, 0);

    spy = spyOn(cue);

    gameplay.rolling.update(RENDER_DT);

    spy.restore();

    check(
        "B2b. a ball just ABOVE REST_SPEED is written " +
        "(positive control)",
        spy.writes === 1,
        `${spy.writes} writes at ${f(REST_SPEED * 1.05, 5)} u/s`
    );
}

// ---- termination ----
//
// ---- WAS: "a resting ball is not written once in 120 frames" ----
//
// The premise was wrong even then: the ball this starts is moving
// at REST_SPEED/2, not resting. Under the old model nothing
// decelerated it, so "no writes" and "still at rest" were both
// satisfied by a ball that crept forever - which is exactly the
// regression CP29 Phase 2A had to fix.
//
// The property actually worth protecting is that writing does not
// prevent settling. That is now guaranteed by termination rather
// than by silence: the ball is decelerated to EXACTLY zero, and at
// zero the write short-circuits, so the writes stop on their own
// and the body sleeps. Finite writes, then rest.
//
// MUTATION: restore the REST_SPEED early return and this fails -
// the ball never reaches zero and creeps for the whole window.

{
    const gameplay = await makeScene();

    const cue = gameplay.rack.cueBall;

    cue.setPosition(0, -1.0);
    cue.stop();
    cue.setVelocity(REST_SPEED * 0.5, 0);

    const startX = cue.getPosition().x;

    const spy = spyOn(cue);

    let previous = REST_SPEED * 0.5;
    let stoppedAtFrame = null;
    let writesAfterStop = 0;
    let rose = 0;
    let reversed = 0;

    for (let frame = 0; frame < 120; frame += 1) {

        const before = spy.writes;

        await hush(async () => gameplay.step(RENDER_DT));

        const speed = cue.getSpeed();

        if (speed > previous + 1e-12) {
            rose += 1;
        }

        if (cue.getVelocity().x < -1e-12) {
            reversed += 1;
        }

        if (speed === 0 && stoppedAtFrame === null) {
            stoppedAtFrame = frame;
        }

        if (stoppedAtFrame !== null && frame > stoppedAtFrame) {
            writesAfterStop += spy.writes - before;
        }

        previous = speed;

    }

    spy.restore();

    console.log(
        `\n    below REST_SPEED: stopped at frame ` +
        `${stoppedAtFrame}, ${spy.writes} writes total, ` +
        `${writesAfterStop} after stopping, ` +
        `travel ${f(Math.abs(cue.getPosition().x - startX), 6)} u`
    );

    check(
        "B3. a ball below REST_SPEED is decelerated to a full " +
        "stop rather than left to creep",
        stoppedAtFrame !== null && cue.getSpeed() === 0,
        `stopped at ${stoppedAtFrame}, speed ${f(cue.getSpeed(), 8)}`
    );

    check(
        "B3c. and the writes stop once it does - finite, then " +
        "silence, so the body can sleep",
        writesAfterStop === 0 && spy.writes > 0 &&
        spy.writes < 120,
        `${spy.writes} writes, ${writesAfterStop} after stopping`
    );

    check(
        "B3d. without gaining speed or reversing on the way",
        rose === 0 && reversed === 0,
        `${rose} rises, ${reversed} reversals`
    );

    check(
        "B3b. and it is still at rest afterwards",
        cue.isResting(),
        `speed ${f(cue.getSpeed(), 5)}`
    );
}

// ============================================================
section("C. the straight-on scratch is gone, the pot is not");
// ============================================================
//
// The reported defect, end to end through the production shot
// path. C3 is the guard in the other direction: over-damping
// would stop the object ball short and break a shot that always
// worked.
//
// MUTATION: delete the deceleration term and C1 and C2 both fail
// with scratch === true.

const potResults = {};

for (const power of [0.5, 0.9, 0.3]) {
    potResults[power] = await straightOnPot(power);
}

console.log(
    "\n    power   potted   scratch   settledFrame"
);

for (const power of [0.3, 0.5, 0.9]) {

    const r = potResults[power];

    console.log(
        `    ${f(power, 2)}    ` +
        `${JSON.stringify(r.potted).padEnd(8)} ` +
        `${String(r.scratch).padEnd(9)} ` +
        `${String(r.settledFrame)}`
    );

}

const labels = { 0.5: "C1", 0.9: "C2", 0.3: "C3" };

for (const power of [0.5, 0.9, 0.3]) {

    const r = potResults[power];
    const tag = labels[power];

    check(
        `${tag}. power ${f(power, 2)} straight-on: object ball ` +
        "potted",
        Array.isArray(r.potted) && r.potted.includes(1),
        JSON.stringify(r.potted)
    );

}

// C1 is the defect: at firm pace, still skidding at contact, the
// cue ball must stay out.
//
// MUTATION: delete the deceleration term and C1 fails with
// scratch === true.

check(
    "C1b. power 0.50 straight-on: cue ball does NOT scratch",
    potResults[0.5].scratch === false,
    `scratch=${potResults[0.5].scratch} ` +
    `foul=${potResults[0.5].foulReason}`
);

// ---- C3b RE-BASELINED 2026-12-15 (Wave 4 ball-ball friction) ----
//
// This used to assert power 0.30 does NOT scratch. It passed only
// because BALL_FRICTION was 0.18 - three times the published
// ball-ball coefficient - and that friction braked the cue
// ball's topspin at contact, masking the follow-through. At the
// calibrated 0.06 the cue ball arrives rolling (1.2u of travel
// at 8.6 u/s), stops dead translationally on the full hit, and
// its retained topspin drives it forward at ~2/7 of contact
// speed into a pocket 0.89u away. Measured sweep at 0.06:
// powers 0.10-0.30 all follow in, 0.35+ stay out (still skidding
// at contact, less topspin to follow with). That is exactly
// what a real table does to a dead-straight pot played with
// natural roll this close to the pocket - it is why players
// stun or draw these. Asserting "stays out" would lock the
// unphysical spin brake back in, so C3b now pins the follow,
// same reasoning as C2b below. The cloth guard this section
// exists for is C1b plus section A/B's measured deceleration.

check(
    "C3b. power 0.30 straight-on: cue ball follows in " +
    "(natural-roll follow-through at calibrated friction)",
    potResults[0.3].scratch === true,
    `scratch=${potResults[0.3].scratch} ` +
    `foul=${potResults[0.3].foulReason}`
);

// ---- C2 IS THE OPPOSITE ASSERTION, ON PURPOSE ----
//
// This section originally required power 0.90 not to scratch
// either. That was wrong, and asserting it would have locked a
// non-physical behaviour into the suite.
//
// A full-ball hit at 0.90 leaves the cue ball 1.03 u/s at 0.75u
// from the pocket. v^2/2a carries it 0.70u, and the capture
// radius is 0.2205u, so it goes in. On a real table, striking a
// ball dead full at 9 m/s when it sits 16cm from the pocket
// scratches too - that is stun follow-through, and it is why
// players avoid perfectly straight pots.
//
// What was broken before CP12 was the MAGNITUDE of the follow at
// ordinary pace, not the existence of follow at all. Power 0.50
// above is the fix; this is the physics working.

check(
    "C2b. power 0.90 straight-on: the cue ball follows in, and " +
    "that is correct stun follow-through",
    potResults[0.9].scratch === true,
    `scratch=${potResults[0.9].scratch} - if this now stays out, ` +
    "the cloth model has become too slow again"
);

// ============================================================
section("D. determinism and the CP11B geometry both survive");
// ============================================================

{
    const a = await straightOnPot(0.5);
    const b = await straightOnPot(0.5);

    check(
        "D1. the same shot twice settles on the same frame",
        a.settledFrame > 0 && a.settledFrame === b.settledFrame,
        `${a.settledFrame} vs ${b.settledFrame}`
    );

    check(
        "D1b. and reaches the same verdict",
        JSON.stringify(a.potted) === JSON.stringify(b.potted) &&
        a.scratch === b.scratch,
        `${JSON.stringify(a)} vs ${JSON.stringify(b)}`
    );
}

// AuthoritativeRulesTest section J stakes CP11B's whole
// pre-shot/post-shot openTable proof on this exact layout still
// producing a legal pot. It was measured as the assertion with
// the least headroom against a change of this kind, so it is
// guarded here explicitly rather than left to be discovered.

{
    const gameplay = await makeScene(1);

    const target = gameplay.rack.objectBalls.find(
        (b) => b.number === 1
    );

    const BX = 0;
    const BZ = 4.0;

    target.setPosition(BX, BZ);
    target.stop();

    const ux = POCKET.x - BX;
    const uz = POCKET.z - BZ;
    const um = Math.hypot(ux, uz);

    const dir = { x: ux / um, z: uz / um };

    const ghostX = BX - 2 * target.radius * dir.x;
    const ghostZ = BZ - 2 * target.radius * dir.z;

    const BACK = 1.5;

    gameplay.rack.cueBall.setPosition(
        ghostX - BACK * dir.x,
        ghostZ - BACK * dir.z
    );
    gameplay.rack.cueBall.stop();

    gameplay.contacts.reset();

    const before = gameplay.rules.lastResult;

    gameplay.aim.direction.set(dir.x, 0, dir.z).normalize();

    // Power matches AuthoritativeRulesTest section J, which CP12
    // moved from 0.45 to 0.20 - at 0.45 the cue ball now coasts
    // roughly four times further, pots ball 1 and then rattles
    // into a pocket itself.
    await hush(() => gameplay.takeShotInstant(0.20));

    for (let frame = 0; frame < 3600; frame += 1) {

        await hush(async () => gameplay.step(RENDER_DT));

        if (
            gameplay.rules.lastResult &&
            gameplay.rules.lastResult !== before
        ) {
            break;
        }

    }

    const r = gameplay.rules.lastResult;

    check(
        "D2. CP11B section-J geometry still pots ball 1 at " +
        "power 0.20",
        r.pocketedBalls.includes(1),
        `potted ${JSON.stringify(r.pocketedBalls)}`
    );

    check(
        "D2b. and the pot is still legal",
        r.foul === false,
        `foul=${r.foul} reason=${r.foulReason}`
    );
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
