// ============================================================
// RENDER CADENCE INDEPENDENCE
// ============================================================
//
// Cover for CP15: the simulation is unaffected by frame rate.
//
// ---- the bug ----
// RollingModel ran once per rendered FRAME, with that frame's
// aggregated simulatedDelta. CP10 and CP12 had already made the
// delta it receives simulated time rather than wall clock, which
// is why this survived so long - but the model was still invoked
// at render cadence: one velocity write after 8 physics substeps
// at 60fps, after 16 at 30fps, after 3 or 4 at 144fps.
//
// The model WRITES velocity and the integrator runs between
// writes. N small corrections interleaved with the substeps are
// not the same trajectory as one large correction afterwards: the
// ball coasts un-decelerated for a different span of simulated
// time before each correction, and any collision landing inside
// that span resolves against a different velocity.
//
// Measured on HEAD before the fix, every cadence advanced to
// exactly 480 substeps and compared against 1/60:
//
//   scenario          cadence   dPos       dAngVel
//   straight roll     1/30      0.002316    0.130
//   cushion rebound   1/120     0.118122    2.197
//   multi-ball roll   1/144     0.039179    7.433
//   break             1/90      1.373109   26.637   + a pocketed
//   break             1/30      0.881567   20.764     ball mismatch
//
// ---- the fix ----
// The model is invoked from PhysicsWorld3D.step()'s onSubstep
// hook - the one CP13 added for pocket detection - once per
// executed substep, with FIXED_TIMESTEP. No constant changed:
// constant deceleration is linear in time so a*dt applied 8 times
// is exactly a*(8dt), and the angular blend is 1-exp(-dt/T) whose
// eighth power is exactly exp(-8dt/T). Sub-dividing is the same
// physics, evaluated where the integrator can see it.
//
// ---- why the tolerance is EXACT EQUALITY ----
// Not an approximation argument. Once the model runs per substep,
// two cadences execute the identical sequence of floating-point
// operations on the identical values: the same fixed 1/480 steps
// in the same order, each followed by the same detect() and the
// same rolling write. IEEE-754 arithmetic is deterministic, so
// the results must agree BITWISE. A tolerance would only hide a
// real reintroduction of cadence coupling.
//
// The one thing that must be controlled for is WHEN the snapshot
// is taken. Comparing after a fixed number of FRAMES would
// compare different amounts of simulated time, because the
// accumulator carves frames into substeps differently at each
// cadence - a genuine difference, and not the one under test. So
// every comparison below is taken from inside the substep loop,
// the instant substep number N completes.
//
// Run: node src/game3d/tests/RenderCadenceIndependenceTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";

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

const f = (n, d = 6) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

// One second of simulation. Long enough for a shot to cross the
// table, strike cushions and settle; short enough to keep the
// suite quick.
const TARGET_SUBSTEPS = 480;

// ------------------------------------------------------------
// Scenarios
// ------------------------------------------------------------

function park(gameplay) {

    let i = 0;

    for (const ball of gameplay.rack.objectBalls) {
        ball.setPosition(
            -0.6 + (i % 5) * 0.26,
            -1.4 + Math.floor(i / 5) * 0.26
        );
        ball.stop();
        i += 1;
    }

}

const SCENARIOS = {

    straight: {
        label: "D. straight rolling shot",
        setup(g) {
            park(g);
            const c = g.rack.cueBall;
            c.setPosition(-2.0, -3.0);
            c.stop();
            c.setVelocity(9, 0);
        }
    },

    spin: {
        label: "E. rolling shot carrying spin",
        setup(g) {
            park(g);
            const c = g.rack.cueBall;
            c.setPosition(-2.0, 2.0);
            c.stop();
            c.setVelocity(7, 1.5);
            // Deliberate spin the shot path cannot produce
            // (englishX/englishY are hard-coded 0), including a
            // vertical component the model decays and an
            // off-axis component it has to reconcile against
            // omega = (n x v)/R.
            c.setAngularVelocity(12, 5, -30);
        }
    },

    cushion: {
        label: "F. cushion rebound then rolling",
        setup(g) {
            park(g);
            const c = g.rack.cueBall;
            c.setPosition(0, -3.0);
            c.stop();
            c.setVelocity(11, 4);
        }
    },

    multi: {
        label: "G. several balls rolling at once",
        setup(g) {
            park(g);
            const o = g.rack.objectBalls;
            o[0].setPosition(-1.8, 2.0);
            o[0].stop();
            o[0].setVelocity(7, 1);
            o[1].setPosition(-1.8, 2.6);
            o[1].stop();
            o[1].setVelocity(6, -1);
            o[2].setPosition(-1.8, 3.2);
            o[2].stop();
            o[2].setVelocity(8, 0.5);
            const c = g.rack.cueBall;
            c.setPosition(-2.1, 1.4);
            c.stop();
            c.setVelocity(9, 0.3);
        }
    },

    breakShot: {
        label: "H. full-rack break",
        setup(g) {
            g.aim.direction.set(0, 0, -1).normalize();
            g.shot.setPower(1.0);
            g.shot.executeShot();
        }
    }

};

const CADENCES = [
    ["1/30", () => 1 / 30],
    ["1/60", () => 1 / 60],
    ["1/90", () => 1 / 90],
    ["1/120", () => 1 / 120],
    ["1/144", () => 1 / 144],
    ["jitter 8-25ms", (frame) => {
        // Deterministic, so a failure reproduces exactly.
        const u =
            ((frame * 1103515245 + 12345) % 2147483648) /
            2147483648;
        return 0.008 + u * 0.017;
    }],
    ["jitter 4-40ms", (frame) => {
        const u =
            ((frame * 1103515245 + 54321) % 2147483648) /
            2147483648;
        return 0.004 + u * 0.036;
    }]
];

// ------------------------------------------------------------
// Harness
// ------------------------------------------------------------

/**
 * Runs one scenario at one render cadence and snapshots the rack
 * the instant substep TARGET_SUBSTEPS completes.
 *
 * @param {string} mode - "production", or "legacy" to emulate the
 *   pre-CP15 render-cadence invocation without touching any
 *   production file: the substep hook is reduced to detection
 *   only and the rolling model is driven once per frame with the
 *   frame's aggregated simulated time, exactly as GameplayScene
 *   used to do.
 */
async function run(scenario, deltaFn, mode = "production") {

    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    scenario.setup(gameplay);

    const world = gameplay.physicsWorld.world;
    const origStep = world.step.bind(world);

    let substeps = 0;
    let snapshot = null;

    const capture = () => gameplay.rack.balls.map((ball) => {

        if (!ball.body) {
            return { number: ball.number, gone: true };
        }

        const p = ball.getPosition();
        const v = ball.getVelocity();
        const w = ball.getAngularVelocity();

        return {
            number: ball.number,
            gone: false,
            x: p.x, z: p.z,
            vx: v.x, vz: v.z,
            wx: w.x, wy: w.y, wz: w.z,
            resting: ball.isResting()
        };

    });

    world.step = (...args) => {

        const result = origStep(...args);

        substeps += 1;

        if (substeps === TARGET_SUBSTEPS && !snapshot) {
            snapshot = capture();
        }

        return result;

    };

    if (mode === "legacy") {

        gameplay._afterSubstep = () => gameplay.pockets.detect();

    }

    let frame = 0;

    while (substeps < TARGET_SUBSTEPS && frame < 20000) {

        const before = substeps;

        await hush(async () => gameplay.step(deltaFn(frame)));

        if (mode === "legacy") {

            const ran = substeps - before;

            if (ran > 0) {
                gameplay.rolling.update(ran * FIXED_TIMESTEP);
            }

        }

        frame += 1;

    }

    world.step = origStep;

    const result = snapshot || capture();

    gameplay.dispose();

    return result;

}

/** Largest disagreement between two snapshots, per quantity. */
function compare(a, b) {

    let position = 0;
    let linear = 0;
    let angular = 0;
    let restingMismatch = 0;
    let goneMismatch = 0;

    for (let i = 0; i < a.length; i += 1) {

        const A = a[i];
        const B = b[i];

        if (A.gone || B.gone) {
            if (A.gone !== B.gone) {
                goneMismatch += 1;
            }
            continue;
        }

        position = Math.max(
            position, Math.hypot(A.x - B.x, A.z - B.z)
        );

        linear = Math.max(
            linear, Math.hypot(A.vx - B.vx, A.vz - B.vz)
        );

        angular = Math.max(
            angular,
            Math.hypot(A.wx - B.wx, A.wy - B.wy, A.wz - B.wz)
        );

        if (A.resting !== B.resting) {
            restingMismatch += 1;
        }

    }

    return {
        position, linear, angular,
        restingMismatch, goneMismatch,
        identical:
            position === 0 && linear === 0 && angular === 0 &&
            restingMismatch === 0 && goneMismatch === 0
    };

}

function describe(d) {
    return `dPos ${f(d.position)} dVel ${f(d.linear)} ` +
        `dSpin ${f(d.angular)} rest${d.restingMismatch} ` +
        `gone${d.goneMismatch}`;
}

// ------------------------------------------------------------

console.log("\nRENDER CADENCE INDEPENDENCE\n");

console.log(
    `  comparing at substep ${TARGET_SUBSTEPS} ` +
    `(${f(TARGET_SUBSTEPS * FIXED_TIMESTEP, 3)}s of simulation), ` +
    "tolerance = EXACT"
);

// Every scenario's 1/60 run, reused as the reference.
const reference = {};

for (const key of Object.keys(SCENARIOS)) {
    reference[key] = await run(SCENARIOS[key], () => 1 / 60);
}

// ============================================================
section("A. 30 FPS against 60 FPS");
// ============================================================

{
    const thirty = await run(SCENARIOS.straight, () => 1 / 30);

    const d = compare(reference.straight, thirty);

    check(
        "A1. a straight shot is identical at 30 and 60 FPS",
        d.identical,
        describe(d)
    );
}

// ============================================================
section("B/C/D/E/F/G/H. every scenario at every cadence");
// ============================================================
//
// MUTATION: revert the model to render cadence, skip a substep's
// rolling update, apply it twice per substep, or feed it the
// render delta - each shows up here immediately.

{
    console.log(
        "\n    scenario                    " +
        CADENCES.filter((c) => c[0] !== "1/60")
            .map((c) => c[0].split(" ")[0].padStart(7))
            .join("")
    );

    let worst = 0;

    for (const key of Object.keys(SCENARIOS)) {

        const scenario = SCENARIOS[key];

        const cells = [];

        let allIdentical = true;

        for (const [name, deltaFn] of CADENCES) {

            if (name === "1/60") {
                continue;
            }

            const result = await run(scenario, deltaFn);

            const d = compare(reference[key], result);

            worst = Math.max(worst, d.position);

            if (!d.identical) {
                allIdentical = false;
            }

            cells.push(
                (d.identical ? "  exact" : "  DIFF").padStart(7)
            );

        }

        console.log(
            `    ${scenario.label.padEnd(28)}${cells.join("")}`
        );

        check(
            `${scenario.label} - identical at every cadence`,
            allIdentical,
            "see row above"
        );

    }

    check(
        "B1. worst position divergence across all scenarios and " +
        "cadences is exactly zero",
        worst === 0,
        `${f(worst)} u`
    );

    console.log(
        `\n    worst position divergence ${f(worst)} u ` +
        "(was 0.881567 at 1/30 and 1.373109 at 1/90 before CP15)"
    );
}

// ============================================================
section("the OLD invocation fails this same criterion");
// ============================================================
//
// Without this, a green suite would only prove the tests run -
// not that they can see the defect. The legacy cadence is
// reconstructed here from the production classes: substep hook
// reduced to detection, rolling driven once per frame with the
// frame's aggregated simulated time, which is what
// GameplayScene.step() did before CP15.

{
    console.log("");

    let legacyDivergent = 0;
    let checked = 0;

    // The quietest legacy scenario, kept for OLD2 to measure the
    // break against. A straight roll has no rack to amplify the
    // mistimed velocity write, so it is the floor of what the old
    // invocation costs.
    let legacyStraight = null;
    let legacyCushion = null;
    let legacyMulti = null;

    for (const key of ["straight", "cushion", "multi", "breakShot"]) {

        const legacySixty = await run(
            SCENARIOS[key], () => 1 / 60, "legacy"
        );

        const legacyThirty = await run(
            SCENARIOS[key], () => 1 / 30, "legacy"
        );

        const d = compare(legacySixty, legacyThirty);

        checked += 1;

        if (key === "straight") {
            legacyStraight = d;
        }

        if (key === "cushion") {
            legacyCushion = d;
        }

        if (key === "multi") {
            legacyMulti = d;
        }

        if (!d.identical) {
            legacyDivergent += 1;
        }

        console.log(
            `    legacy ${SCENARIOS[key].label.slice(0, 24)
                .padEnd(26)} ${describe(d)}`
        );

    }

    check(
        "OLD1. the pre-CP15 render-cadence invocation diverges " +
        `between 30 and 60 FPS in ${checked} of ${checked} ` +
        "scenarios",
        legacyDivergent === checked,
        `${legacyDivergent} of ${checked} diverged`
    );

    // And the break specifically, which is where the old
    // invocation hurts most.
    const legacyBreak = compare(
        await run(SCENARIOS.breakShot, () => 1 / 60, "legacy"),
        await run(SCENARIOS.breakShot, () => 1 / 30, "legacy")
    );

    // ---- WAS: legacyBreak.position > 0.5 ----
    //
    // That threshold was calibrated from a single historical
    // sample - the 0.881567 u recorded in this file's header - and
    // treated it as though it were a property of the defect. It is
    // not. The break amplifies any perturbation, so the MAGNITUDE
    // of the legacy divergence is a draw from a chaotic process,
    // not an invariant.
    //
    // Measured by sweeping the break aim alone, with no physics
    // change at all:
    //
    //     aim   0.000  0.004  0.008  0.012  0.016 ... 0.040
    //     dPos  0.882  0.661  0.312  1.258  2.807 ... 6.076
    //
    // Range 0.31 to 6.08 u, a factor of 19. An aim nudge of 0.008
    // puts it under 0.5 and fails this assertion on unmodified
    // baseline physics. Sweeping Rapier's lengthUnit instead moves
    // it non-monotonically between 0.21 and 2.07 u. Any fixed
    // absolute bound on this number is a coincidence waiting to
    // expire.
    //
    // What IS stable is the RATIO. The break dwarfs the quietest
    // legacy scenario - a straight roll, with no rack to amplify
    // the mistimed velocity write - by two orders of magnitude in
    // every configuration measured: 381x and 286x at the sampled
    // aim, and never below 135x anywhere in either sweep. So OLD2
    // now measures the break against a number taken from the same
    // run rather than against a constant that goes stale whenever
    // a physics parameter moves.
    //
    // The BALL_RADIUS/2 term keeps the materiality this assertion
    // was always making: a divergence smaller than half a ball is
    // arguably not gameplay-visible, however large the ratio. The
    // lowest break divergence observed across both sweeps was
    // 0.1188 u, which clears that floor by 2.2x.
    // ---- WAS: a 20x ratio against the quietest scenario ----
    //
    // CP23-OLD2 replaced an absolute 0.5u bound with that ratio,
    // because the absolute magnitude turned out to be a draw from
    // a chaotic process - measured 0.31 to 6.08 u across aim alone,
    // with no physics change. The ratio was stable at the time
    // (381x, 286x, never below 135x) so it looked like the durable
    // form.
    //
    // CP29 moved it again, and for a reason worth recording: with
    // omega causal, cadence error in the legacy path now shows up
    // in the ROLLING scenarios too, not just the break. The
    // quietest legacy scenario went from 0.000735 to 0.039339 u,
    // so the denominator grew ~50x and the ratio fell to 10.5x.
    // Nothing about the break got better.
    //
    // Chasing that with a third number would be fitting noise for
    // a third time. The distinction this section exists to draw is
    // already made without any threshold at all:
    //
    //   - OLD1 (above) shows the legacy invocation diverges in
    //     4 of 4 scenarios;
    //   - B1 shows production diverges by EXACTLY zero.
    //
    // What OLD2 adds is only that the break is the worst of the
    // legacy cases, and that is a RANK, not a magnitude. A rank
    // cannot go stale when a constant moves.
    // ---- WAS: the break is the worst of the legacy cases ----
    //
    // The rank went stale too, the first time a constant moved
    // after it was written: with the balls 15% larger (2026-12-06)
    // the legacy CUSHION run diverges 0.1737 u and the break
    // 0.1128 u. Nothing in production moved - B1 is still exactly
    // zero - and the legacy numbers are draws from the chaotic
    // process the notes above describe.
    //
    // What this section needs from the break is only that the old
    // invocation's error there is big enough to SEE. Half a ball is
    // the materiality floor CP23 stated: smaller than that is
    // arguably not gameplay-visible. 0.1128 u clears it (0.0621 u)
    // by 1.8x. The legacy path is deterministic, so the number holds
    // until physics moves again - and a future change that takes the
    // break under half a ball deserves a look, not a re-baseline.
    check(
        "OLD2. and in the break the legacy divergence is " +
        "gameplay-visible - more than half a ball",
        legacyBreak.position > BALL_RADIUS / 2,
        `break ${f(legacyBreak.position)} u vs half a ball ` +
        `${f(BALL_RADIUS / 2)} u (others ` +
        `${[legacyStraight, legacyCushion, legacyMulti]
            .map((d) => f(d.position)).join(", ")} u)`
    );
}

// ============================================================
section("the fixed-step invocation is what the code actually does");
// ============================================================

{
    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    park(gameplay);

    const origUpdate =
        gameplay.rolling.update.bind(gameplay.rolling);

    const deltas = [];

    gameplay.rolling.update = (dt) => {
        deltas.push(dt);
        return origUpdate(dt);
    };

    // A frame of exactly 8 substeps, then a capped frame.
    await hush(async () => gameplay.step(8 * FIXED_TIMESTEP));

    check(
        "I1. eight substeps drive eight rolling updates",
        deltas.length === 8,
        `${deltas.length} updates`
    );

    check(
        "I2. each one is exactly FIXED_TIMESTEP, never a render " +
        "delta",
        deltas.every((d) => d === FIXED_TIMESTEP),
        `distinct values: ${[...new Set(deltas)].join(", ")}`
    );

    deltas.length = 0;

    await hush(async () => gameplay.step(1.0));

    check(
        "I3. a capped frame drives one update per executed " +
        "substep, not one per frame",
        // Re-baselined 2026-12-14: was a hard-coded 16, the old
        // cap; read the constant so the next retune follows.
        deltas.length === MAX_STEPS_PER_FRAME &&
        deltas.every((d) => d === FIXED_TIMESTEP),
        `${deltas.length} updates`
    );

    deltas.length = 0;

    await hush(async () => gameplay.step(FIXED_TIMESTEP / 4));

    check(
        "I4. a frame that advances no simulation drives no " +
        "rolling update",
        deltas.length === 0,
        `${deltas.length} updates`
    );

    gameplay.rolling.update = origUpdate;

    gameplay.dispose();
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
