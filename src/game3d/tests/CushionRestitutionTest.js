// ============================================================
// CUSHION RESTITUTION
// ============================================================
//
// Cover for CP27: the cushion rebounds at the coefficient it is
// configured with.
//
// ---- the defect ----
// Rapier combines the two colliders' restitutions with a rule,
// and its default is Average. Nothing ever set one, so a
// ball-to-cushion contact resolved at
//
//     (BALL_RESTITUTION + CUSHION_RESTITUTION) / 2
//     = (0.94 + 0.72) / 2 = 0.83
//
// The constant said 0.72 and its comment said "cushions absorb
// noticeably more energy than a ball", but the rails were only
// 0.11 below the ball's own 0.94. Measured before the fix: a ball
// driven straight into the long rail returned exactly 0.8300 of
// its normal speed at 4, 6, 12, 20, 28 and 42 u/s, and a 20 u/s
// ball still carried 11.44 u/s after three rails.
//
// ---- the fix ----
// The cushion and jaw colliders are built with
// CoefficientCombineRule.Min, so min(0.94, 0.72) = 0.72. No
// restitution or friction NUMBER changed. Friction deliberately
// keeps the engine's default Average.
//
// ---- why the rule and not the number ----
// Restitution belongs to the cushion, not to the pair. Under
// Average the rail's liveliness is a function of the BALL's
// restitution too, so changing one silently moves the other, and
// hitting an effective 0.72 would require writing 0.50 in the
// constant - a number with no physical meaning that would need
// re-deriving whenever the ball changed.
//
// ---- what this asserts ----
// A: the rule itself, read off the live colliders - not inferred
//    from the rebound, so a coincidental number cannot pass it.
// B: the measured consequence across the speed range.
// C: ball-to-ball is untouched.
//
// A and B are both needed: A alone would not notice if Rapier
// stopped honouring the rule, and B alone would pass if someone
// reached 0.72 by retuning the constant under Average - which is
// exactly the change this checkpoint rejected.
//
// Run: node src/game3d/tests/CushionRestitutionTest.js

import * as THREE from "three";

import RAPIER from "@dimforge/rapier3d-compat";

import GameplayScene from "../gameplay/GameplayScene.js";

import PhysicsWorld3D from "../physics/PhysicsWorld3D.js";

import {
    BALL_RESTITUTION,
    CUSHION_RESTITUTION,
    BALL_RADIUS,
    FIXED_TIMESTEP
} from "../physics/PhysicsConstants.js";

import { TABLE } from "../table/PoolTable.js";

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

const HALF_WIDTH = TABLE.PLAY_WIDTH / 2;
const HALF_LENGTH = TABLE.PLAY_LENGTH / 2;

// What Min must produce, derived from the two production
// constants rather than written down.
const EXPECTED = Math.min(BALL_RESTITUTION, CUSHION_RESTITUTION);

console.log("\nCUSHION RESTITUTION\n");

console.log(
    `  BALL_RESTITUTION ${BALL_RESTITUTION}   ` +
    `CUSHION_RESTITUTION ${CUSHION_RESTITUTION}\n` +
    `  Min -> ${f(EXPECTED, 2)}   ` +
    `Average would give ${f((BALL_RESTITUTION + CUSHION_RESTITUTION) / 2, 2)}`
);

// ============================================================
section("A. the rule on the live colliders");
// ============================================================
//
// Read from a real PhysicsWorld3D. This is the assertion that
// distinguishes "the rule is Min" from "the number happens to
// come out right".

{
    const world = await PhysicsWorld3D.create();

    const segments = world.colliders.cushionSegments;
    const jaws = world.colliders.jaws.map((j) => j.collider);

    console.log(
        `\n    ${segments.length} cushion segments, ` +
        `${jaws.length} jaws, ` +
        `CoefficientCombineRule.Min = ${RAPIER.CoefficientCombineRule.Min}`
    );

    check(
        "A1. every straight cushion segment combines restitution " +
        "with Min",
        segments.length > 0 && segments.every(
            (c) => c.restitutionCombineRule() ===
                RAPIER.CoefficientCombineRule.Min
        ),
        segments.map((c) => c.restitutionCombineRule()).join(",")
    );

    check(
        "A2. and so does every jaw - the same material, the same " +
        "rule",
        jaws.length > 0 && jaws.every(
            (c) => c.restitutionCombineRule() ===
                RAPIER.CoefficientCombineRule.Min
        ),
        jaws.map((c) => c.restitutionCombineRule()).join(",")
    );

    // Rapier stores coefficients as f32, so 0.72 comes back as
    // 0.7200000286102295 - a 2.9e-8 round-trip, not a retune. The
    // tolerance is f32 precision, which is still far tighter than
    // any deliberate change to the constant could hide in.
    check(
        "A3. the configured value is still CUSHION_RESTITUTION - " +
        "the rule changed, not the number",
        [...segments, ...jaws].every(
            (c) => Math.abs(c.restitution() - CUSHION_RESTITUTION)
                < 1e-6
        ),
        [...new Set(
            [...segments, ...jaws].map((c) => c.restitution())
        )].join(",")
    );

    // Friction was deliberately left on the engine default.
    check(
        "A4. friction keeps the default Average rule - this " +
        "checkpoint changed restitution only",
        [...segments, ...jaws].every(
            (c) => c.frictionCombineRule() ===
                RAPIER.CoefficientCombineRule.Average
        ),
        [...new Set(
            [...segments, ...jaws].map(
                (c) => c.frictionCombineRule()
            )
        )].join(",")
    );

    world.dispose();
}

// ============================================================
section("B. the measured rebound");
// ============================================================

/**
 * Drives the cue ball straight into the +x long rail and returns
 * the normal restitution, measured at substep resolution.
 *
 * Sampling once per rendered frame would straddle the contact -
 * it lasts two substeps - and report a blend of before and after.
 */
async function rebound(speed) {

    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    // Park the rack far from the path.
    let i = 0;

    for (const ball of gameplay.rack.objectBalls) {
        ball.setPosition(
            -0.9 + (i % 7) * 0.3,
            -4.30 + (i < 7 ? 0 : 0.25)
        );
        ball.stop();
        i += 1;
    }

    // The cloth model would take speed out during the rebound.
    gameplay.rolling.enabled = false;

    const cue = gameplay.rack.cueBall;

    // z = -2.0 is on a straight segment, clear of the side pocket
    // jaws at z = 0 and the corner jaws at z = +-4.8.
    cue.setPosition(0, -2.0);
    cue.stop();
    cue.setVelocity(speed, 0);

    const rapier = gameplay.physicsWorld.world;
    const origStep = rapier.step.bind(rapier);

    const segmentHandles = new Set(
        gameplay.physicsWorld.colliders.cushionSegments
            .map((c) => c.handle)
    );

    const jawHandles = new Set(
        gameplay.physicsWorld.colliders.jaws
            .map((j) => j.collider.handle)
    );

    let before = null;
    let after = null;
    let touching = false;
    let substeps = 0;
    let hitJaw = false;

    rapier.step = (...args) => {

        const pre = cue.body
            ? { x: cue.getVelocity().x, z: cue.getVelocity().z }
            : null;

        const result = origStep(...args);

        if (!cue.body) {
            return result;
        }

        let solved = false;

        rapier.contactPairsWith(cue.collider, (other) => {

            const isSegment = segmentHandles.has(other.handle);
            const isJaw = jawHandles.has(other.handle);

            if (!isSegment && !isJaw) {
                return;
            }

            rapier.contactPair(cue.collider, other, (m) => {
                for (let k = 0; k < m.numContacts(); k += 1) {
                    if (m.contactImpulse(k) > 1e-9) {
                        solved = true;
                        if (isJaw) {
                            hitJaw = true;
                        }
                    }
                }
            });

        });

        if (solved) {
            if (!touching) {
                before = pre;
            }
            touching = true;
            substeps += 1;
        } else if (touching && after === null) {
            const v = cue.getVelocity();
            after = { x: v.x, z: v.z };
        }

        return result;

    };

    for (let k = 0; k < 4000; k += 1) {

        await hush(async () => gameplay.step(FIXED_TIMESTEP));

        if (after || !cue.body) {
            break;
        }

        const p = cue.getPosition();

        if (Math.abs(p.z) > HALF_LENGTH - 0.3 ||
            p.x < -HALF_WIDTH + 0.3) {
            break;
        }

    }

    rapier.step = origStep;

    const out = (before && after)
        ? {
            e: Math.abs(after.x) / Math.abs(before.x),
            inNormal: Math.abs(before.x),
            outNormal: Math.abs(after.x),
            substeps,
            hitJaw
        }
        : null;

    gameplay.dispose();

    return out;
}

{
    const SPEEDS = [4, 6, 12, 20, 28, 42];

    const results = [];

    console.log(
        "\n    speed   in normal   out normal        e   substeps"
    );

    for (const speed of SPEEDS) {

        const r = await rebound(speed);

        results.push({ speed, ...(r ?? {}) });

        console.log(
            `    ${String(speed).padStart(5)}   ` +
            `${f(r?.inNormal, 3).padStart(9)}   ` +
            `${f(r?.outNormal, 3).padStart(10)}   ` +
            `${f(r?.e).padStart(6)}   ${String(r?.substeps ?? "-")
                .padStart(8)}`
        );

    }

    check(
        "B1. a rebound is captured at every speed",
        results.every((r) => Number.isFinite(r.e)),
        results.filter((r) => !Number.isFinite(r.e))
            .map((r) => `${r.speed} u/s`).join(" ")
    );

    // Guards against measuring a jaw instead of the flat rail -
    // the jaws share the material but not the geometry, and a
    // mitre contact is not a cushion rebound.
    check(
        "B2. and every one is off the straight cushion, not a jaw",
        results.every((r) => r.hitJaw === false),
        results.filter((r) => r.hitJaw)
            .map((r) => `${r.speed} u/s`).join(" ")
    );

    const worst = Math.max(
        ...results.map((r) => Math.abs(r.e - EXPECTED))
    );

    check(
        `B3. normal restitution is ${f(EXPECTED, 2)} - the ` +
        "configured cushion value, not the average with the ball",
        worst < 0.01,
        `worst deviation ${f(worst)} from ${f(EXPECTED, 2)}`
    );

    // Under Average this is 0.83. The gap is 0.11, so a bound at
    // half of it cannot be satisfied by the old behaviour.
    const average = (BALL_RESTITUTION + CUSHION_RESTITUTION) / 2;

    check(
        "B4. and is nowhere near what the Average rule would give",
        results.every(
            (r) => Math.abs(r.e - average) > (average - EXPECTED) / 2
        ),
        `average rule would give ${f(average, 4)}`
    );

    const spread = Math.max(...results.map((r) => r.e)) -
        Math.min(...results.map((r) => r.e));

    console.log(`\n    spread across 4-42 u/s: ${f(spread, 6)}`);

    // Rapier's restitution is a constant, so this should be flat.
    // Real cushions are livelier when slow and deader when struck
    // hard; that is a known approximation, recorded rather than
    // asserted away.
    check(
        "B5. and does not vary with speed across 4-42 u/s",
        spread < 0.005,
        `spread ${f(spread, 6)}`
    );
}

// ============================================================
section("C. ball-to-ball is untouched");
// ============================================================
//
// The rule was applied to the cushion colliders only. Two balls
// still combine with the engine default, and since both carry the
// same coefficient the result is the same either way - but if
// someone ever applies Min globally, this is what notices.

{
    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    let i = 0;

    for (const ball of gameplay.rack.objectBalls) {
        ball.setPosition(
            -0.9 + (i % 7) * 0.3,
            -4.30 + (i < 7 ? 0 : 0.25)
        );
        ball.stop();
        i += 1;
    }

    gameplay.rolling.enabled = false;

    const target = gameplay.rack.objectBalls
        .find((b) => b.number === 1);

    target.setPosition(0, 0);
    target.stop();

    const cue = gameplay.rack.cueBall;

    cue.setPosition(0, -1.0);
    cue.stop();
    cue.setVelocity(0, 20);

    let out = null;

    for (let k = 0; k < 3000; k += 1) {

        await hush(async () => gameplay.step(FIXED_TIMESTEP));

        if (Math.abs(target.getVelocity().z) > 1e-9) {

            for (let j = 0; j < 30; j += 1) {
                await hush(
                    async () => gameplay.step(FIXED_TIMESTEP)
                );
            }

            out = {
                cue: cue.getVelocity().z,
                target: target.getVelocity().z
            };

            break;

        }

    }

    // Head-on, equal masses: the struck ball leaves with
    // v(1+e)/2 and the striker keeps v(1-e)/2.
    const expectedTarget = 20 * (1 + BALL_RESTITUTION) / 2;

    console.log(
        `\n    head-on at 20 u/s: cue ${f(out?.cue, 3)}, ` +
        `object ${f(out?.target, 3)} ` +
        `(analytic ${f(expectedTarget, 3)} at e = ${BALL_RESTITUTION})`
    );

    check(
        "C1. ball-to-ball still resolves at BALL_RESTITUTION",
        out !== null &&
        Math.abs(out.target - expectedTarget) < 0.05,
        `object ${f(out?.target, 4)} vs ${f(expectedTarget, 4)}`
    );

    check(
        "C2. the ball colliders keep the engine's default rule",
        gameplay.rack.balls.every(
            (b) => !b.collider ||
                b.collider.restitutionCombineRule() ===
                RAPIER.CoefficientCombineRule.Average
        ),
        [...new Set(gameplay.rack.balls.filter((b) => b.collider)
            .map((b) => b.collider.restitutionCombineRule()))]
            .join(",")
    );

    gameplay.dispose();
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
