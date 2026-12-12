// ============================================================
// CONTACT SAMPLING
// ============================================================
//
// Cover for CP24: first contact is observed at physics cadence.
//
// ---- the bug ----
// GameplayScene called contacts.update() once per rendered FRAME.
// A contact pair only exists while two colliders sit inside the
// narrow phase's reporting distance, and a fast cue ball crosses
// that band in fewer than the 8 substeps a frame contains - so
// the pair could open and close entirely between two samples.
//
// The tracker did not then report "nothing". It latched onto
// whatever it DID see later. Measured across the 21 cases below,
// two of them recorded ball 13 - a spare parked at the far end,
// struck long afterwards - as the first ball the cue touched.
//
// firstContactBall feeds GameRules: it decides NO_CONTACT fouls
// and, once groups are assigned, wrong-ball-first fouls. So the
// symptom is a legally potted ball scored as a foul. In a
// real-money frame that is the worst class of physics bug -
// silent, plausible-looking, and decided against the player.
//
// ---- the fix ----
// contacts.update() moved into GameplayScene._afterSubstep, the
// per-substep hook CP13 added for pocket detection. ContactTracker
// itself was not modified: nothing in it is render work, and both
// its outputs latch once, so sampling more often cannot
// double-count.
//
// ---- how much margin the fix has ----
// Measured by throttling the substep hook. Sampling every substep
// (480 Hz, production) and every 2nd or 4th (240/120 Hz) all pass
// 21/21. Every 6th (80 Hz) misses one; every 8th - which is
// exactly one sample per rendered frame, the old behaviour -
// misses two. So the fix clears the failure threshold by about
// 4x, and the defect was not marginal: frame cadence sat well
// past the edge, not just on it.
//
// ---- what this test does NOT cover ----
// contacts.update() also runs BEFORE pockets.detect() so a potted
// ball's collider is still present when contact is read. This
// scenario cannot exercise that ordering - first contact always
// precedes any pot here - and reordering the two survives the
// suite. That guard is untested; it is noted rather than papered
// over with an assertion this scenario cannot honestly make.
//
// ---- what runs for real ----
// The production GameplayScene and ContactTracker, driven through
// takeShotInstant() and step(). Nothing is mocked or stubbed. The
// control below reconstructs the OLD cadence from the same
// production classes rather than from a copy, so it cannot drift
// away from what was actually fixed.
//
// Run: node src/game3d/tests/ContactSamplingTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";

import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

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

const f = (n, d = 3) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

// The ball the cue is aimed at in every case.
const TARGET = 1;

// Powers span the shot range; distances span the approach. 21
// cases, and the misses live at the fast end.
const POWERS = [0.05, 0.10, 0.20, 0.35, 0.50, 0.75, 1.00];
const DISTANCES = [1.0, 2.0, 3.0];

// ---- WHERE THE SPARES GO, AND WHY IT MATTERS ----
//
// Behind the cue ball's furthest start (z = -3.0), not in front
// of it. An earlier version of this methodology parked them at
// z = -3.25, immediately beside that start, so the cue began
// already touching the cluster - and per-substep sampling
// correctly reported that contact while frame sampling had
// happened to skip the opening frames. That made the FIXED build
// look worse than the broken one. The layout is asserted below
// rather than trusted.
const PARK_Z = -4.30;
const PARK_ROW = 0.25;

/**
 * One case, on a fresh scene.
 *
 * @param {string} mode - "production", or "legacy" to reconstruct
 *   the pre-CP24 render-frame cadence: the substep hook is
 *   stripped back to detection and rolling, and contacts.update()
 *   is driven once per frame instead, exactly as GameplayScene
 *   used to do.
 */
async function firstContact(power, distance, mode = "production") {

    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    let i = 0;

    for (const ball of gameplay.rack.objectBalls) {

        if (ball.number === TARGET) {
            continue;
        }

        ball.setPosition(
            -0.9 + (i % 7) * 0.3,
            PARK_Z + (i < 7 ? 0 : PARK_ROW)
        );
        ball.stop();

        i += 1;

    }

    const target = gameplay.rack.objectBalls
        .find((b) => b.number === TARGET);

    target.setPosition(0, 0);
    target.stop();

    const cue = gameplay.rack.cueBall;

    cue.setPosition(0, -distance);
    cue.stop();

    // How close is the nearest spare to where the cue starts, and
    // is any of them in front of it? Both are recorded so a future
    // layout change cannot quietly recreate the overlap described
    // above.
    let nearestSpare = Infinity;
    let frontmostSpareZ = -Infinity;

    for (const ball of gameplay.rack.objectBalls) {

        if (ball.number === TARGET) {
            continue;
        }

        const p = ball.getPosition();

        nearestSpare = Math.min(
            nearestSpare,
            Math.hypot(p.x - 0, p.z - (-distance))
        );

        frontmostSpareZ = Math.max(frontmostSpareZ, p.z);

    }

    if (mode === "legacy") {

        gameplay._afterSubstep = () => {
            gameplay.pockets.detect();
            gameplay.rolling.update(1 / 480);
        };

    }

    gameplay.contacts.reset();

    const before = gameplay.rules.lastResult;

    gameplay.aim.direction.set(0, 0, 1).normalize();

    await hush(() => gameplay.takeShotInstant(power));

    for (let frame = 0; frame < 2000; frame += 1) {

        await hush(async () => gameplay.step(1 / 60));

        if (mode === "legacy" && gameplay.turn.isBallsMoving()) {
            gameplay.contacts.update();
        }

        if (
            gameplay.rules.lastResult &&
            gameplay.rules.lastResult !== before
        ) {
            break;
        }

    }

    const result = gameplay.rules.lastResult;

    const out = {
        first: result.firstContactBall,
        foul: result.foul,
        reason: result.foulReason,
        nearestSpare,
        frontmostSpareZ,
        cueZ: -distance
    };

    gameplay.dispose();

    return out;

}

console.log("\nCONTACT SAMPLING\n");

console.log(
    `  ${POWERS.length} powers x ${DISTANCES.length} distances = ` +
    `${POWERS.length * DISTANCES.length} cases, ` +
    `fresh scene each, straight cue -> ball ${TARGET}`
);

// ============================================================
section("A. every first contact is observed");
// ============================================================

const results = [];

for (const power of POWERS) {
    for (const distance of DISTANCES) {
        results.push({
            power,
            distance,
            ...await firstContact(power, distance)
        });
    }
}

{
    const missed = results.filter((r) => r.first !== TARGET);

    console.log("\n    power  dist   firstContact  foul  reason");

    for (const r of results) {
        console.log(
            `    ${f(r.power, 2)}   ${f(r.distance, 1)}    ` +
            `${String(r.first).padEnd(12)}  ` +
            `${String(r.foul).padEnd(5)} ${r.reason ?? ""}` +
            `${r.first !== TARGET ? "   <-- MISSED" : ""}`
        );
    }

    check(
        `A1. all ${results.length} first contacts detected`,
        missed.length === 0,
        `${missed.length} missed: ` +
        missed.map((r) => `p${r.power}/d${r.distance}->${r.first}`)
            .join(" ")
    );

    // The bug's signature was not a null: it was the WRONG ball,
    // picked up long after the real first contact.
    check(
        "A2. and none of them recorded a later ball instead of " +
        `ball ${TARGET}`,
        results.every(
            (r) => r.first === TARGET || r.first === null
        ),
        missed.map((r) => `got ${r.first}`).join(" ")
    );

    check(
        "A3. no case is adjudicated NO_CONTACT",
        results.every((r) => r.reason !== "NO_CONTACT"),
        results.filter((r) => r.reason === "NO_CONTACT")
            .map((r) => `p${r.power}/d${r.distance}`).join(" ")
    );
}

// ============================================================
section("B. the layout cannot fake the result");
// ============================================================
//
// If a spare were parked within reach of the cue's start, the cue
// would begin in contact with it and A1 could pass or fail for
// reasons that have nothing to do with sampling cadence.

{
    const closest = Math.min(...results.map((r) => r.nearestSpare));

    console.log(
        `\n    nearest spare to any cue start: ${f(closest, 4)} u ` +
        `(ball diameter ${f(2 * BALL_RADIUS, 4)})`
    );

    check(
        "B1. every cue start is clear of the parked spares by " +
        "more than a ball diameter",
        closest > 2 * BALL_RADIUS * 2,
        `closest ${f(closest, 4)} u`
    );

    // The spares are nearer than the target at the long start
    // distance, which is fine - they are BEHIND the cue, and the
    // shot travels +z. What must hold is that they stay behind it.
    const worstMargin = Math.min(
        ...results.map((r) => r.cueZ - r.frontmostSpareZ)
    );

    console.log(
        `    frontmost spare sits ${f(worstMargin, 4)} u behind ` +
        "the furthest cue start"
    );

    check(
        "B2. and every spare is behind the cue, so the shot " +
        "travels away from the cluster",
        worstMargin > 2 * BALL_RADIUS,
        `worst margin ${f(worstMargin, 4)} u`
    );
}

// ============================================================
section("C. control - the old cadence still fails");
// ============================================================
//
// Without this the suite would only show that the tests run, not
// that they can see the defect. The legacy path is rebuilt from
// the production classes: substep hook reduced to detection and
// rolling, contacts.update() driven once per frame.
//
// Only the fast cases are replayed - the misses were measured at
// (0.75, 2.0) and (1.00, 1.0), and replaying all 21 doubles the
// suite's runtime for no extra signal.

{
    const CONTROL = [
        { power: 0.75, distance: 2.0 },
        { power: 1.00, distance: 1.0 },
        { power: 1.00, distance: 2.0 }
    ];

    const legacy = [];

    for (const c of CONTROL) {
        legacy.push({
            ...c,
            ...await firstContact(c.power, c.distance, "legacy")
        });
    }

    console.log("\n    power  dist   legacy firstContact");

    for (const r of legacy) {
        console.log(
            `    ${f(r.power, 2)}   ${f(r.distance, 1)}    ` +
            `${String(r.first).padEnd(6)}` +
            `${r.first !== TARGET ? "  <-- missed, as expected" : ""}`
        );
    }

    const legacyMissed = legacy.filter((r) => r.first !== TARGET);

    check(
        "C1. render-frame sampling misses at least one first " +
        "contact that substep sampling catches",
        legacyMissed.length > 0,
        `${legacyMissed.length} of ${legacy.length} missed under ` +
        "the old cadence"
    );

    // And the same cases pass under production, which is what
    // makes C1 a difference rather than a coincidence.
    const sameUnderProduction = CONTROL.every((c) =>
        results.find(
            (r) => r.power === c.power && r.distance === c.distance
        ).first === TARGET);

    check(
        "C2. while production sampling detects all of them",
        sameUnderProduction,
        CONTROL.map((c) => {
            const r = results.find(
                (x) => x.power === c.power &&
                    x.distance === c.distance
            );
            return `p${c.power}/d${c.distance}->${r.first}`;
        }).join(" ")
    );
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
