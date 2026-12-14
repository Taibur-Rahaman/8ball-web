// ============================================================
// CUE STRIKE
// ============================================================
//
// Cover for CP30 Phase 1: cue-tip offset becomes initial spin.
//
// ---- what changed ----
// Before this, every shot left the cue ball at omega = 0. CP29
// made spin causal - a ball given backspin slides against it and
// the friction that kills the spin drags the ball back - but
// nothing ever GAVE it any, so draw, follow and stun were the
// same shot in practice. The physics was ready; the strike was
// not.
//
// ---- the model, and why it is an impulse ----
// One impulse J along the shot direction does two things at once:
//
//     J = m * v            (the ball starts at rest)
//     omega = (r x J) / I  with I = 2/5 m R^2
//
// Deriving both from the SAME J is the point. An independent
// "spin multiplier" could put any amount of rotation on any
// speed; an off-centre impulse cannot, because the same J that
// sets the pace sets the spin, and where the tip lands is bounded
// by the ball's own geometry.
//
// The relation that falls out, and which G below measures against
// the engine rather than against a recorded number:
//
//     |omega| / |v| = b / (0.4 R^2)
//
// ---- what this suite refuses to accept ----
// "Draw looks right" is not evidence. Every assertion here is
// against the closed form or against a sign the geometry
// requires, and the tolerances are numerical, not generous. I
// and J check the DIRECTION of the resulting motion, so a model
// that produced plausible magnitudes with the axes confused would
// still fail.
//
// Run: node src/game3d/tests/CueStrikeTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";

import {
    strikeAngularVelocity,
    normaliseTipOffset,
    momentOfInertia,
    MISCUE_LIMIT
} from "../physics/CueStrike.js";

import {
    BALL_RADIUS,
    BALL_MASS,
    FIXED_TIMESTEP
} from "../physics/PhysicsConstants.js";

import { SHOT } from "../gameplay/ShotController3D.js";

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

const R = BALL_RADIUS;
const M = BALL_MASS;
const I = momentOfInertia(M, R);

/** Shot straight up the table, so s = u x d = +x. */
const ALONG_Z = { x: 0, z: 1 };

const mag = (w) => Math.hypot(w.x, w.y, w.z);

/** The closed form this whole module exists to produce. */
function expectedRatio(englishX, englishY) {

    const tip = normaliseTipOffset(englishX, englishY);

    const b = MISCUE_LIMIT * R * Math.hypot(tip.x, tip.y);

    return b / (0.4 * R * R);

}

console.log("\nCUE STRIKE\n");

console.log(
    `  R ${f(R, 4)}   m ${M}   I ${I.toExponential(4)}   ` +
    `miscue limit ${MISCUE_LIMIT}R = ${f(MISCUE_LIMIT * R, 5)} u`
);

// ============================================================
section("A. no tip offset means no spin");
// ============================================================

{
    const w = strikeAngularVelocity({
        direction: ALONG_Z,
        speed: 20,
        englishX: 0,
        englishY: 0,
        mass: M,
        radius: R
    });

    check(
        "A1. (0,0) gives exactly zero on all three axes",
        w.x === 0 && w.y === 0 && w.z === 0,
        `(${w.x}, ${w.y}, ${w.z})`
    );
}

// ============================================================
section("B. sign symmetry");
// ============================================================

{
    const strike = (ex, ey, dir = ALONG_Z) => strikeAngularVelocity({
        direction: dir,
        speed: 20,
        englishX: ex,
        englishY: ey,
        mass: M,
        radius: R
    });

    const right = strike(0.6, 0);
    const left = strike(-0.6, 0);

    check(
        "B1. opposite lateral offsets give exactly opposite spin",
        right.x === -left.x && right.y === -left.y &&
        right.z === -left.z && right.y !== 0,
        `y ${f(right.y, 3)} vs ${f(left.y, 3)}`
    );

    const top = strike(0, 0.6);
    const bottom = strike(0, -0.6);

    check(
        "B2. and so do opposite vertical offsets",
        top.x === -bottom.x && top.y === -bottom.y &&
        top.z === -bottom.z && top.x !== 0,
        `x ${f(top.x, 3)} vs ${f(bottom.x, 3)}`
    );

    check(
        "B3. and the two are the same size - the disc has no " +
        "preferred direction",
        Math.abs(mag(right) - mag(top)) < 1e-12,
        `${f(mag(right), 6)} vs ${f(mag(top), 6)}`
    );
}

// ============================================================
section("C. the tangents map to the axes the geometry requires");
// ============================================================
//
// This is where a plausible-looking but wrong implementation
// fails: getting the magnitudes right while confusing which
// tangent drives which axis.

{
    const strike = (ex, ey, dir) => strikeAngularVelocity({
        direction: dir,
        speed: 20,
        englishX: ex,
        englishY: ey,
        mass: M,
        radius: R
    });

    // Shot along +z: s = u x d = (dz, 0, -dx) = +x.
    const follow = strike(0, 0.5, ALONG_Z);

    check(
        "C1. a VERTICAL tip offset spins about a HORIZONTAL axis",
        Math.abs(follow.y) < 1e-12 && follow.x > 0 &&
        Math.abs(follow.z) < 1e-12,
        `(${f(follow.x, 3)}, ${f(follow.y, 3)}, ${f(follow.z, 3)})`
    );

    const side = strike(0.5, 0, ALONG_Z);

    check(
        "C2. a LATERAL tip offset spins about the VERTICAL axis",
        Math.abs(side.x) < 1e-12 && side.y < 0 &&
        Math.abs(side.z) < 1e-12,
        `(${f(side.x, 3)}, ${f(side.y, 3)}, ${f(side.z, 3)})`
    );

    // Rotate the shot: along +x, s = (0, 0, -1).
    const alongX = strike(0, 0.5, { x: 1, z: 0 });

    check(
        "C3. the horizontal spin axis follows the shot direction",
        Math.abs(alongX.x) < 1e-12 && alongX.z < 0,
        `(${f(alongX.x, 3)}, ${f(alongX.y, 3)}, ${f(alongX.z, 3)})`
    );

    check(
        "C4. while the vertical axis does not - side is side " +
        "whichever way you aim",
        Math.abs(strike(0.5, 0, { x: 1, z: 0 }).y - side.y) < 1e-12,
        `${f(strike(0.5, 0, { x: 1, z: 0 }).y, 4)} vs ${f(side.y, 4)}`
    );
}

// ============================================================
section("D/E. the miscue disc");
// ============================================================

{
    // D. boundary inputs
    for (const [ex, ey, label] of [
        [1, 0, "(1,0)"],
        [0, 1, "(0,1)"],
        [Math.SQRT1_2, Math.SQRT1_2, "diagonal unit"]
    ]) {

        const tip = normaliseTipOffset(ex, ey);
        const b = MISCUE_LIMIT * R * Math.hypot(tip.x, tip.y);

        check(
            `D. ${label} lands exactly on the miscue limit, not ` +
            "past it",
            b <= MISCUE_LIMIT * R + 1e-12 &&
            Math.abs(b - MISCUE_LIMIT * R) < 1e-12,
            `b ${f(b, 8)} vs limit ${f(MISCUE_LIMIT * R, 8)}`
        );

    }

    // E. out-of-disc input keeps its direction
    {
        const tip = normaliseTipOffset(2, 0);

        check(
            "E1. (2,0) is brought back to the boundary",
            Math.abs(Math.hypot(tip.x, tip.y) - 1) < 1e-12 &&
            tip.clamped,
            `|tip| ${f(Math.hypot(tip.x, tip.y), 8)}`
        );

        const diag = normaliseTipOffset(3, 4);

        check(
            "E2. and an out-of-disc DIAGONAL keeps its direction " +
            "- clamping the axes separately would rotate the shot",
            Math.abs(diag.x - 0.6) < 1e-12 &&
            Math.abs(diag.y - 0.8) < 1e-12,
            `(${f(diag.x, 6)}, ${f(diag.y, 6)}) - expected (0.6, 0.8)`
        );

        const w = strikeAngularVelocity({
            direction: ALONG_Z,
            speed: 42,
            englishX: 50,
            englishY: 0,
            mass: M,
            radius: R
        });

        check(
            "E3. so even an absurd offset cannot exceed the spin " +
            "the disc allows",
            Math.abs(mag(w) - 42 * expectedRatio(1, 0)) < 1e-9,
            `${f(mag(w), 3)} vs ${f(42 * expectedRatio(1, 0), 3)}`
        );
    }

    // F. non-finite
    for (const [ex, ey, label] of [
        [NaN, 0, "NaN"],
        [0, Infinity, "Infinity"],
        [-Infinity, NaN, "both"]
    ]) {

        const w = strikeAngularVelocity({
            direction: ALONG_Z,
            speed: 20,
            englishX: ex,
            englishY: ey,
            mass: M,
            radius: R
        });

        check(
            `F. ${label} produces zero spin, never a poisoned body`,
            w.x === 0 && w.y === 0 && w.z === 0 &&
            Number.isFinite(w.x),
            `(${w.x}, ${w.y}, ${w.z})`
        );

    }
}

// ============================================================
section("G/H. omega / v against the closed form");
// ============================================================

{
    // C (scaling) and G (the ratio) are the same measurement seen
    // two ways, so they share a table.
    console.log(
        "\n    english      speed   |omega|    |omega|/|v|   " +
        "predicted b/(0.4R^2)"
    );

    let worst = 0;
    let scalingOk = true;

    for (const speed of [8, 20, 42]) {
        for (const [ex, ey] of [
            [0, 0.25], [0, 0.5], [0, 1], [0.5, 0], [0.6, 0.8]
        ]) {

            const w = strikeAngularVelocity({
                direction: ALONG_Z,
                speed,
                englishX: ex,
                englishY: ey,
                mass: M,
                radius: R
            });

            const ratio = mag(w) / speed;
            const predicted = expectedRatio(ex, ey);

            worst = Math.max(worst, Math.abs(ratio - predicted));

            console.log(
                `    (${f(ex, 2)},${f(ey, 2)})   ${String(speed)
                    .padStart(5)}   ${f(mag(w), 2).padStart(7)}   ` +
                `${f(ratio, 4).padStart(10)}   ${f(predicted, 4)
                    .padStart(18)}`
            );

        }
    }

    check(
        "G1. |omega|/|v| equals b/(0.4 R^2) at every offset and " +
        "every speed",
        worst < 1e-9,
        `worst deviation ${worst.toExponential(3)}`
    );

    // H. the same tip geometry at two powers.
    {
        const slow = strikeAngularVelocity({
            direction: ALONG_Z, speed: 8, englishX: 0,
            englishY: 0.7, mass: M, radius: R
        });

        const fast = strikeAngularVelocity({
            direction: ALONG_Z, speed: 32, englishX: 0,
            englishY: 0.7, mass: M, radius: R
        });

        check(
            "H1. spin scales with speed for a fixed tip offset - " +
            "4x the pace, 4x the spin",
            Math.abs(mag(fast) / mag(slow) - 4) < 1e-9,
            `${f(mag(fast) / mag(slow), 6)}`
        );

        check(
            "H2. and omega/v is therefore independent of power",
            Math.abs(mag(slow) / 8 - mag(fast) / 32) < 1e-9,
            `${f(mag(slow) / 8, 6)} vs ${f(mag(fast) / 32, 6)}`
        );
    }

    // Doubling the offset doubles the spin.
    {
        const half = strikeAngularVelocity({
            direction: ALONG_Z, speed: 20, englishX: 0,
            englishY: 0.25, mass: M, radius: R
        });

        const full = strikeAngularVelocity({
            direction: ALONG_Z, speed: 20, englishX: 0,
            englishY: 0.5, mass: M, radius: R
        });

        check(
            "H3. doubling the tip offset doubles the spin",
            Math.abs(mag(full) / mag(half) - 2) < 1e-9,
            `${f(mag(full) / mag(half), 8)}`
        );
    }
}

// ============================================================
section("I/J/K/L. what it does on the table");
// ============================================================

/**
 * A real shot through the production path, on a clear lane with
 * every object ball parked against the far rail.
 */
// Power 0.07, was 0.3 until 2026-12-14: the P1 recalibration
// (p^1.5 curve, MIN_SPEED 2.0, cloth decel halved) made 0.3
// launch at 8.57 u/s and every variant - centre, draw, follow
// - ran the full table into the far cushion, so travel capped
// at the table end and follow no longer beat centre. At 0.07
// (2.74 u/s) centre stops on the cloth and the three shots
// separate again: draw ~1.98, centre ~7.14, follow ~8.12.
async function shoot(englishX, englishY, power = 0.07) {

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

    cue.setPosition(1.6, -3.6);
    cue.stop();

    gameplay.aim.direction.set(0, 0, 1).normalize();
    gameplay.shot.englishX = englishX;
    gameplay.shot.englishY = englishY;

    const startZ = cue.getPosition().z;

    const record = await hush(
        () => gameplay.takeShotInstant(power)
    );

    const launch = {
        v: { ...cue.getVelocity() },
        w: { ...cue.getAngularVelocity() }
    };

    for (let k = 0; k < 1200; k += 1) {

        await hush(async () => gameplay.step(1 / 60));

        if (!cue.body) {
            break;
        }

        const p = cue.getPosition();

        if (Math.abs(p.x) > 2.1 || Math.abs(p.z) > 4.5) {
            break;
        }

        if (cue.getSpeed() === 0 && k > 3) {
            break;
        }

    }

    const p = cue.body ? cue.getPosition() : { x: 1.6, z: startZ };

    const out = {
        launch,
        speed: record ? record.speed : 0,
        travel: p.z - startZ,
        lateral: p.x - 1.6
    };

    gameplay.dispose();

    return out;
}

{
    const none = await shoot(0, 0);
    const draw = await shoot(0, -1);
    const follow = await shoot(0, 1);
    const leftSpin = await shoot(-1, 0);
    const rightSpin = await shoot(1, 0);

    console.log(
        `\n    power 0.07, ${f(none.speed, 3)} u/s up the table\n` +
        `      none    travel ${f(none.travel, 4)}   ` +
        `wx ${f(none.launch.w.x, 2)}  wy ${f(none.launch.w.y, 2)}\n` +
        `      draw    travel ${f(draw.travel, 4)}   ` +
        `wx ${f(draw.launch.w.x, 2)}  wy ${f(draw.launch.w.y, 2)}\n` +
        `      follow  travel ${f(follow.travel, 4)}   ` +
        `wx ${f(follow.launch.w.x, 2)}  wy ${f(follow.launch.w.y, 2)}\n` +
        `      left    travel ${f(leftSpin.travel, 4)}   ` +
        `wy ${f(leftSpin.launch.w.y, 2)}\n` +
        `      right   travel ${f(rightSpin.travel, 4)}   ` +
        `wy ${f(rightSpin.launch.w.y, 2)}`
    );

    check(
        "L1. a centre-ball shot still launches with exactly zero " +
        "spin",
        none.launch.w.x === 0 && none.launch.w.y === 0 &&
        none.launch.w.z === 0,
        `(${none.launch.w.x}, ${none.launch.w.y}, ${none.launch.w.z})`
    );

    check(
        "I1. DRAW - a low tip gives backspin against the travel",
        draw.launch.w.x < 0 && draw.launch.v.z > 0,
        `wx ${f(draw.launch.w.x, 2)}, vz ${f(draw.launch.v.z, 2)}`
    );

    check(
        "I2. and the ball ends up SHORT of the centre-ball shot",
        draw.travel < none.travel,
        `draw ${f(draw.travel, 4)} vs none ${f(none.travel, 4)}`
    );

    check(
        "J1. FOLLOW - a high tip gives topspin with the travel",
        follow.launch.w.x > 0,
        `wx ${f(follow.launch.w.x, 2)}`
    );

    check(
        "J2. and the ball ends up FURTHER than the centre-ball " +
        "shot",
        follow.travel > none.travel,
        `follow ${f(follow.travel, 4)} vs none ${f(none.travel, 4)}`
    );

    check(
        "J3. so draw and follow are genuinely different shots",
        follow.travel - draw.travel > 0.5,
        `${f(draw.travel, 4)} vs ${f(follow.travel, 4)}`
    );

    check(
        "K1. SIDE - opposite lateral tips give opposite vertical " +
        "spin",
        leftSpin.launch.w.y === -rightSpin.launch.w.y &&
        leftSpin.launch.w.y !== 0,
        `${f(leftSpin.launch.w.y, 3)} vs ${f(rightSpin.launch.w.y, 3)}`
    );

    // Side spin cannot steer a ball on open cloth: omega about
    // the vertical axis produces no slip at a vertical contact
    // normal, so cloth friction has nothing to push against. It
    // needs a ball or a cushion to bite on.
    //
    // The test for that is DIRECTION, not magnitude. Left and
    // right must be indistinguishable, because a real side-spin
    // effect would send them opposite ways.
    check(
        "K2. side spin does not steer the ball on open cloth - " +
        "left and right travel identically",
        leftSpin.travel === rightSpin.travel &&
        Math.abs(leftSpin.lateral) < 1e-6 &&
        Math.abs(rightSpin.lateral) < 1e-6,
        `left ${f(leftSpin.travel, 8)} right ${f(rightSpin.travel, 8)}` +
        `, lateral ${f(leftSpin.lateral, 8)}`
    );

    // A spinning ball does travel a hair less far than a
    // non-spinning one - 3.0e-4 u over 6 u, symmetric in the sign
    // of the spin. It is far too large to be float noise and far
    // too small to matter at ball scale (0.08mm), and it is NOT
    // explained yet; the candidate is Rapier's CCD sweep seeing a
    // different swept volume for a rotating body. Bounded here so
    // it cannot grow unnoticed, and reported rather than asserted
    // away.
    check(
        "K2b. and the incidental cost of carrying spin stays " +
        "negligible",
        Math.abs(leftSpin.travel - none.travel) < 0.01,
        `${f(Math.abs(leftSpin.travel - none.travel), 8)} u over ` +
        `${f(none.travel, 4)} u of travel`
    );
}

// ============================================================
section("M. energy");
// ============================================================
//
// The power curve is KINEMATIC: it maps power straight onto a
// speed, so the cue's impulse is defined by the speed it produces
// and the ball's centre always receives the same energy whatever
// the tip does. Spin energy is therefore ADDED rather than
// traded, and a maximum-offset strike carries more total energy
// than a centre-ball one at the same power.
//
// That is a real limitation of the existing shot model, not of
// the strike geometry, and it is recorded rather than corrected -
// changing the power curve is out of scope for this phase.

{
    const linear = 0.5 * M * 20 * 20;

    console.log("\n    speed 20 u/s, energy in world units");
    console.log("      english      E_linear   E_spin    total   ratio");

    let worst = 0;

    for (const [ex, ey] of [[0, 0], [0, 0.5], [0, 1], [1, 0]]) {

        const w = strikeAngularVelocity({
            direction: ALONG_Z, speed: 20, englishX: ex,
            englishY: ey, mass: M, radius: R
        });

        const spin = 0.5 * I * mag(w) * mag(w);

        worst = Math.max(worst, (linear + spin) / linear);

        console.log(
            `      (${f(ex, 2)},${f(ey, 2)})   ${f(linear, 3)
                .padStart(9)}  ${f(spin, 3).padStart(7)}  ` +
            `${f(linear + spin, 3).padStart(7)}  ` +
            `${f((linear + spin) / linear, 4)}`
        );

    }

    // At the miscue limit the spin energy is
    //   (1/2) I (b v / (0.4 R^2))^2  =  (1/2) m v^2 * (b^2/(0.4R^2))
    // which for b = R/2 is 0.625 of the linear energy. Asserting
    // the closed form rather than the measured number.
    const predicted = 1 + (MISCUE_LIMIT * MISCUE_LIMIT) / 0.4;

    check(
        "M1. total energy grows with tip offset exactly as the " +
        "impulse model predicts - no unexplained growth",
        Math.abs(worst - predicted) < 1e-9,
        `${f(worst, 6)} vs predicted ${f(predicted, 6)}`
    );

    check(
        "M2. and a centre-ball strike adds no energy at all",
        (() => {
            const w = strikeAngularVelocity({
                direction: ALONG_Z, speed: 20, englishX: 0,
                englishY: 0, mass: M, radius: R
            });
            return mag(w) === 0;
        })()
    );
}

// ============================================================
section("N. determinism");
// ============================================================

{
    const sig = async (cadence) => {

        const gameplay = await hush(
            () => GameplayScene.create({ scene: new THREE.Scene() })
        );

        gameplay.aim.direction.set(0, 0, -1).normalize();
        gameplay.shot.englishX = 0.6;
        gameplay.shot.englishY = -0.8;

        await hush(() => gameplay.takeShotInstant(0.5));

        const cue = gameplay.rack.cueBall;

        const launch = `${cue.getVelocity().x.toFixed(12)},` +
            `${cue.getVelocity().z.toFixed(12)},` +
            `${cue.getAngularVelocity().x.toFixed(12)},` +
            `${cue.getAngularVelocity().y.toFixed(12)},` +
            `${cue.getAngularVelocity().z.toFixed(12)}`;

        for (let k = 0; k < 240; k += 1) {
            await hush(async () => gameplay.step(cadence(k)));
        }

        gameplay.dispose();

        return launch;
    };

    const base = await sig(() => 1 / 60);

    const repeats =
        (await sig(() => 1 / 60)) === base &&
        (await sig(() => 1 / 60)) === base;

    const cadences = [];

    for (const [label, fn] of [
        ["1/30", () => 1 / 30],
        ["1/90", () => 1 / 90],
        ["1/120", () => 1 / 120],
        ["1/144", () => 1 / 144],
        ["jitter", (k) => 0.004 +
            (((k * 1103515245 + 12345) % 2147483648) /
                2147483648) * 0.036]
    ]) {
        cadences.push(
            `${label}:${(await sig(fn)) === base ? "ok" : "DIFF"}`
        );
    }

    console.log(`\n    launch state: ${base}`);

    check(
        "N1. the launch state is identical across three repeats",
        repeats
    );

    check(
        "N2. and independent of render cadence - the strike is " +
        "applied once, not per frame",
        cadences.every((c) => c.endsWith(":ok")),
        cadences.join("  ")
    );
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
