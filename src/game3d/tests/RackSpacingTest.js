// ============================================================
// RACK SPACING
// ============================================================
//
// Cover for CP26: the rack sits outside the simultaneous-contact
// regime, so a break resolves as pairwise impacts rather than as
// one rigid block.
//
// ---- the defect ----
// Rapier reports a contact once two colliders are closer than its
// prediction distance. If every neighbour in a cluster is inside
// that distance at once, all those contacts are formed and solved
// in the same substep and the solver answers the question "what
// happens when a ball hits this BLOCK", not "what happens when a
// ball hits this CHAIN". The two have different answers.
//
// CP23 set lengthUnit to the ball diameter, which made the
// prediction distance BALL_RADIUS*2*normalizedPredictionDistance.
// The rack gap is BALL_RADIUS*2*(RACK_GAP_FACTOR-1). Both are the
// same fraction of the same length, so with a factor of 1.02 and
// a normalized prediction distance of 0.02 they were EQUAL - the
// rack sat exactly on the boundary.
//
// ---- what this asserts ----
// A: the geometric relationship, from production constants, with
//    no magic numbers - the rack gap must clear the prediction
//    distance that the live production world actually reports.
// B: the physical consequence, measured against the closed-form
//    equal-mass chain rather than against a recorded snapshot.
//
// B is what makes A load-bearing: without it this would only
// assert that one number exceeds another, with nothing to say
// why that matters.
//
// Run: node src/game3d/tests/RackSpacingTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";

import PhysicsWorld3D from "../physics/PhysicsWorld3D.js";

import {
    BALL_RADIUS,
    BALL_RESTITUTION,
    FIXED_TIMESTEP
} from "../physics/PhysicsConstants.js";

import {
    BALL_SPACING,
    RACK_GAP_FACTOR,
    computeRackPositions
} from "../balls/PoolRack.js";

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

const f = (n, d = 5) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

const DIAMETER = BALL_RADIUS * 2;

// Cue speed for the chain characterisation. Mid-range: fast
// enough that a block response is unmistakable, slow enough that
// the far ball does not reach a rail inside the measurement
// window.
const CHAIN_SPEED = 20;

console.log("\nRACK SPACING\n");

// ============================================================
section("A. the rack clears the prediction distance");
// ============================================================
//
// Read from a real PhysicsWorld3D, not from a constant this test
// defines. If CP23's lengthUnit or the engine's normalized
// prediction distance ever changes, this reads the new value.

const world = await PhysicsWorld3D.create();

const ip = world.world.integrationParameters;

const PREDICTION = ip.lengthUnit * ip.normalizedPredictionDistance;

const gap = BALL_SPACING - DIAMETER;

console.log(
    `\n    ball diameter          ${f(DIAMETER)} u` +
    `\n    RACK_GAP_FACTOR        ${RACK_GAP_FACTOR}` +
    `\n    rack surface gap       ${f(gap)} u` +
    `\n    lengthUnit             ${f(ip.lengthUnit)}` +
    `\n    normalized prediction  ${f(ip.normalizedPredictionDistance)}` +
    `\n    prediction distance    ${f(PREDICTION)} u` +
    `\n    gap / prediction       ${f(gap / PREDICTION, 4)}`
);

check(
    "A1. the rack gap is strictly greater than the contact " +
    "prediction distance",
    gap > PREDICTION,
    `gap ${f(gap)} vs prediction ${f(PREDICTION)}`
);

// A bare inequality would still pass a hair above the boundary,
// where numerical noise decides the regime. The measured
// transition is a step at exactly 1.0, and 1.04x already resolves
// correctly at 8-42 u/s, so 1.25x is a real margin rather than a
// restatement of A1.
check(
    "A2. and clears it with margin, not by a hair",
    gap > PREDICTION * 1.25,
    `ratio ${f(gap / PREDICTION, 4)}, need > 1.25`
);

// The rack is a triangular lattice: every nearest neighbour sits
// at BALL_SPACING, so one gap value governs the whole rack. If
// the construction ever stopped being uniform, A1 would be
// checking a number that no longer describes the tightest pair.
{
    const positions = computeRackPositions();

    let closest = Infinity;

    for (let i = 0; i < positions.length; i += 1) {
        for (let j = i + 1; j < positions.length; j += 1) {
            closest = Math.min(closest, Math.hypot(
                positions[i].x - positions[j].x,
                positions[i].z - positions[j].z
            ));
        }
    }

    console.log(
        `\n    tightest pair in the real rack: ${f(closest)} u ` +
        `(BALL_SPACING ${f(BALL_SPACING)})`
    );

    check(
        "A3. and no pair in the built rack is tighter than " +
        "BALL_SPACING",
        Math.abs(closest - BALL_SPACING) < 1e-9,
        `closest ${f(closest)} vs spacing ${f(BALL_SPACING)}`
    );

    check(
        "A4. so the tightest real pair also clears the " +
        "prediction distance",
        closest - DIAMETER > PREDICTION,
        `${f(closest - DIAMETER)} vs ${f(PREDICTION)}`
    );
}

world.dispose();

// ============================================================
section("B. and a frozen chain resolves pairwise, not as a block");
// ============================================================
//
// Three balls in a line at the production rack spacing, struck by
// the cue ball. Compared against the closed-form result for equal
// masses with restitution e: the struck ball leaves with
// v(1+e)/2 and the striker keeps v(1-e)/2, applied down the
// chain. Derived from BALL_RESTITUTION, not written down.

/**
 * @param {number} spacing - centre-to-centre, so the production
 *   value can be passed straight in.
 */
async function chain(spacing, cueZ = -1.0) {

    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    // Park everything that is not part of the chain well behind
    // the cue ball's start, so nothing else can be struck.
    let i = 0;

    for (const ball of gameplay.rack.objectBalls) {
        ball.setPosition(
            -0.9 + (i % 7) * 0.3,
            -4.30 + (i < 7 ? 0 : 0.25)
        );
        ball.stop();
        i += 1;
    }

    // The cloth model would decelerate the balls during the
    // measurement. This section is about the collision.
    gameplay.rolling.enabled = false;

    const chainBalls = [1, 2, 3].map(
        (n) => gameplay.rack.objectBalls.find((b) => b.number === n)
    );

    chainBalls.forEach((ball, index) => {
        ball.setPosition(0, index * spacing);
        ball.stop();
    });

    const cue = gameplay.rack.cueBall;

    cue.setPosition(0, cueZ);
    cue.stop();
    cue.setVelocity(0, CHAIN_SPEED);

    const involved = [cue, ...chainBalls];

    const handles = new Set(
        involved.filter((b) => b.collider)
            .map((b) => b.collider.handle)
    );

    const rapier = gameplay.physicsWorld.world;
    const origStep = rapier.step.bind(rapier);

    let substep = 0;
    let firstSolved = null;
    let lastSolved = null;
    let mostSimultaneous = 0;
    let deepest = 0;

    rapier.step = (...args) => {

        const result = origStep(...args);

        substep += 1;

        let solved = 0;

        for (const ball of involved) {

            if (!ball.collider) {
                continue;
            }

            rapier.contactPairsWith(ball.collider, (other) => {

                if (!handles.has(other.handle)) {
                    return;
                }

                rapier.contactPair(ball.collider, other, (m) => {
                    for (let k = 0; k < m.numContacts(); k += 1) {
                        deepest = Math.min(deepest, m.contactDist(k));
                        if (m.contactImpulse(k) > 1e-9) {
                            solved += 1;
                        }
                    }
                });

            });

        }

        // Each pair is seen from both balls.
        solved /= 2;

        if (solved > 0) {
            if (firstSolved === null) {
                firstSolved = substep;
            }
            lastSolved = substep;
            mostSimultaneous = Math.max(mostSimultaneous, solved);
        }

        return result;

    };

    // Stop once the cascade is over, and well before the leading
    // ball can reach a cushion - a rail would take momentum out
    // of the system and make the conservation check meaningless.
    for (let k = 0; k < 400; k += 1) {

        await hush(async () => gameplay.step(FIXED_TIMESTEP));

        if (chainBalls[2].getPosition().z > 2.5) {
            break;
        }

        if (lastSolved !== null && substep - lastSolved > 10) {
            break;
        }

    }

    rapier.step = origStep;

    const velocities = involved.map((b) => b.getVelocity().z);

    const signature = involved.map(
        (b) => b.getVelocity().z.toFixed(10)
    ).join("|");

    gameplay.dispose();

    return {
        velocities,
        momentum: velocities.reduce((s, v) => s + v, 0),
        mostSimultaneous,
        deepest,
        signature
    };

}

// Closed form, from the production restitution.
const analytic = [];

{
    let v = CHAIN_SPEED;

    for (let k = 0; k < 3; k += 1) {
        analytic.push(v * (1 - BALL_RESTITUTION) / 2);
        v = v * (1 + BALL_RESTITUTION) / 2;
    }

    analytic.push(v);
}

const measured = await chain(BALL_SPACING);

console.log(
    `\n    cue ${CHAIN_SPEED} u/s into three balls at the ` +
    "production spacing\n" +
    `\n    ball        cue       b1       b2       b3` +
    `\n    analytic  ${analytic.map(
        (v) => f(v, 3).padStart(7)
    ).join("  ")}` +
    `\n    measured  ${measured.velocities.map(
        (v) => f(v, 3).padStart(7)
    ).join("  ")}`
);

{
    const worst = Math.max(
        ...measured.velocities.map(
            (v, k) => Math.abs(v - analytic[k])
        )
    );

    console.log(
        `\n    worst deviation ${f(worst, 4)} u/s` +
        `\n    most contacts solved in one substep: ` +
        `${measured.mostSimultaneous}` +
        `\n    deepest penetration ${f(measured.deepest)} u ` +
        `(${f(Math.abs(measured.deepest) / DIAMETER * 100, 2)}% of a diameter)`
    );

    // The block response put this at 10.4 u/s.
    check(
        "B1. every ball matches the analytic pairwise chain",
        worst < 0.5,
        `worst deviation ${f(worst, 4)} u/s`
    );

    // The signature of the defect: the cue ball came back at
    // -3.555 u/s off a chain it should have followed through.
    check(
        "B2. and the cue ball is not thrown backwards",
        measured.velocities[0] > 0,
        `cue ${f(measured.velocities[0], 4)} u/s`
    );

    check(
        "B3. momentum is conserved",
        Math.abs(measured.momentum - CHAIN_SPEED) < 1e-3,
        `${f(measured.momentum, 6)} vs ${CHAIN_SPEED}`
    );

    // ---- B4, REWRITTEN 2026-12-07: SWEEP THE CONTACT PHASE ----
    //
    // B4 used to assert that this one run never solved all three
    // contacts in the same substep, as the signature of the block
    // regime. The balls grew 10% (BALL_SIZE_SCALE 1.15 -> 1.265)
    // and that one run started reporting three - with the outcome
    // still matching the analytic chain to 0.009 u/s.
    //
    // Measured across 24 starting offsets spanning one substep of
    // the cue ball's travel, the count was never the signature:
    // three-at-once happens in 10 of 24 phases at 1.15 and 9 of 24
    // at 1.265, every one of them resolving pairwise within 0.009
    // u/s. Which phase the fixed -1.0 start lands on decided the
    // old check, not the physics. The block regime this exists to
    // catch threw the cue ball BACKWARDS at -3.555 u/s and missed
    // the analytic speeds by 10.4 u/s, so that is what is now
    // asserted - at every phase rather than at one.
    {
        const PHASES = 24;
        const travel = CHAIN_SPEED * FIXED_TIMESTEP;
        let worstDev = 0;
        let worstPen = 0;
        let backwards = 0;
        let threeAtOnce = 0;

        for (let k = 0; k < PHASES; k += 1) {

            const run = await chain(BALL_SPACING, -1.0 - k * travel / PHASES);

            worstDev = Math.max(worstDev, ...run.velocities.map(
                (v, i) => Math.abs(v - analytic[i])));
            worstPen = Math.max(worstPen, Math.abs(run.deepest));
            if (run.velocities[0] <= 0) backwards += 1;
            if (run.mostSimultaneous >= 3) threeAtOnce += 1;

        }

        console.log(
            `\n    across ${PHASES} contact phases: worst deviation ` +
            `${f(worstDev, 4)} u/s, deepest penetration ` +
            `${f(worstPen / DIAMETER * 100, 2)}% of a diameter, ` +
            `three contacts at once in ${threeAtOnce}`
        );

        check(
            "B4. at every contact phase the chain resolves pairwise " +
            "(within 0.05 u/s of the analytic chain) and never throws " +
            "the cue ball back",
            worstDev < 0.05 && backwards === 0,
            `worst ${f(worstDev, 4)} u/s, ${backwards} backwards`
        );

        check(
            "B4b. and penetration stays inside the budget at every phase",
            worstPen < DIAMETER * 0.15,
            `${f(worstPen / DIAMETER * 100, 2)}% of a diameter`
        );
    }

    // At 1/480 the documented worst case during a full break is
    // about 6% of a diameter. A tunnelling failure would be a
    // ball passing clean through and showing no contact at all,
    // which B1 would already catch.
    check(
        "B5. penetration stays within the documented budget",
        Math.abs(measured.deepest) < DIAMETER * 0.15,
        `${f(Math.abs(measured.deepest) / DIAMETER * 100, 2)}% ` +
        "of a diameter"
    );
}

// ============================================================
section("C. deterministic");
// ============================================================

{
    const again = await chain(BALL_SPACING);

    check(
        "C1. the same chain gives bit-identical velocities on a " +
        "second run",
        again.signature === measured.signature,
        `${measured.signature} vs ${again.signature}`
    );
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
