// ============================================================
// SIMULATED CLOCK TEST - CHECKPOINT 10
// ============================================================
//
// Guards the clock-domain bug found by the two-browser
// synchronisation E2E.
//
// THE BUG: GameplayScene.step(delta) handed the SAME wall-clock
// delta to two things that measure different quantities.
//
//   PhysicsWorld3D.step(delta)   CAPPED. It clamps the delta to
//                                0.25s, runs at most
//                                MAX_STEPS_PER_FRAME substeps of
//                                FIXED_TIMESTEP, and DISCARDS the
//                                remaining accumulator when it
//                                hits that cap. So the simulation
//                                advances at most
//                                MAX_STEPS_PER_FRAME * 1/480 per
//                                frame, however long it took.
//                                (16 steps = 33.3ms when this bug
//                                was found; re-baselined
//                                2026-12-14 to 32 = 66.7ms, real-
//                                time down to ~15fps.)
//
//   turn.update(delta)           UNCAPPED. shotTimer += delta,
//                                measured against MAX_SHOT_TIME
//                                (30s), and restTimer += delta
//                                against REST_STABLE_TIME.
//
// At 60fps the two agree exactly. Under load they diverge without
// bound. Measured in a real two-browser run at ~1.5s per frame:
// the simulation advanced 33.3ms (the then cap) while the watchdog counted
// 1500ms, so the watchdog force-completed the shot after roughly
// 0.67s of simulated play - about 8% of a break, with the cue
// ball still short of the rack. GameRules then judged THAT board
// and reported a foul the server never saw.
//
// THE FIX: step() feeds turn.update() the simulated delta,
// derived from the step count the physics stepper already
// returns. Above the cap's real-time floor (~15fps since the
// 2026-12-14 re-baseline) this changes nothing.
//
// Run: node src/game3d/tests/SimulatedClockTest.js

import TurnController3D, {
    SHOT_STATE,
    MAX_SHOT_TIME,
    REST_STABLE_TIME
} from "../gameplay/TurnController3D.js";

import {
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

/**
 * The ceiling the physics stepper cannot exceed in one frame.
 * Read from the real constants, never hard-coded, so this test
 * follows the engine if either is retuned.
 */
const MAX_SIM_PER_FRAME = MAX_STEPS_PER_FRAME * FIXED_TIMESTEP;

/**
 * What PhysicsWorld3D.step() would return for a given render
 * delta, reproducing its accumulator arithmetic exactly
 * (PhysicsWorld3D.js:260-293) without needing Rapier.
 */
function simulateStepper(renderDelta, accumulator) {

    const delta = Math.min(renderDelta, 0.25);

    let acc = accumulator + delta;
    let steps = 0;

    while (acc >= FIXED_TIMESTEP && steps < MAX_STEPS_PER_FRAME) {
        acc -= FIXED_TIMESTEP;
        steps += 1;
    }

    if (steps >= MAX_STEPS_PER_FRAME) {
        acc = 0;
    }

    return { steps, accumulator: acc };

}

/** A turn controller parked in BALLS_MOVING with nothing resting. */
function movingTurn() {

    const rack = { balls: [] };

    const turn = new TurnController3D(rack, {
        hasPendingAnimation: () => false,
        completeShot: () => ({ potted: [], scratched: false })
    });

    // Never at rest, so only the watchdog can end the shot. That
    // isolates exactly what this test is about.
    turn._allBallsResting = () => false;

    // Above the creep tier too (2026-12-14): the empty rack's
    // fastest speed is 0, which now creep-settles at CREEP_TIME
    // and would end every scenario here at ~1s simulated.
    turn._fastestBall = () => ({ ball: null, speed: 1 });

    turn.state = SHOT_STATE.BALLS_MOVING;

    return turn;

}

console.log("\nSIMULATED CLOCK\n");

// ============================================================
// A. the ceiling itself
// ============================================================
{
    check(
        "A1 physics cannot advance more than 66.7ms per frame",
        Math.abs(MAX_SIM_PER_FRAME - 1 / 15) < 1e-9,
        `MAX_SIM_PER_FRAME=${MAX_SIM_PER_FRAME}`
    );

    const fast = simulateStepper(1 / 60, 0);

    check(
        "A2 at 60fps the stepper keeps up exactly",
        Math.abs(fast.steps * FIXED_TIMESTEP - 1 / 60) < 1e-9,
        `steps=${fast.steps}`
    );

    const slow = simulateStepper(1.5, 0);

    check(
        "A3 a 1.5s frame still advances only 66.7ms",
        Math.abs(slow.steps * FIXED_TIMESTEP - MAX_SIM_PER_FRAME)
            < 1e-9,
        `steps=${slow.steps}`
    );

    check(
        "A4 and the leftover backlog is discarded, not carried",
        slow.accumulator === 0,
        `accumulator=${slow.accumulator}`
    );
}

// ============================================================
// B. THE BUG - raw wall-clock delta
// ============================================================
{
    const turn = movingTurn();

    let wall = 0;
    let simulated = 0;
    let acc = 0;
    let frames = 0;

    // 1.5s frames, the rate measured in the failing E2E.
    while (turn.state === SHOT_STATE.BALLS_MOVING && frames < 500) {

        const stepped = simulateStepper(1.5, acc);

        acc = stepped.accumulator;
        simulated += stepped.steps * FIXED_TIMESTEP;
        wall += 1.5;
        frames += 1;

        // The OLD behaviour: hand the watchdog the render delta.
        turn.update(1.5);

    }

    check(
        "B1 raw delta fires the watchdog",
        turn.state !== SHOT_STATE.BALLS_MOVING,
        `state=${turn.state}`
    );

    check(
        "B2 it fires after 30s of WALL CLOCK",
        Math.abs(wall - MAX_SHOT_TIME) < 1.5,
        `wall=${wall.toFixed(2)}s`
    );

    check(
        "B3 but under 2s of SIMULATED play - the shot is truncated",
        simulated < 2,
        `simulated=${simulated.toFixed(3)}s (a break needs ~8s)`
    );
}

// ============================================================
// C. THE FIX - simulated delta
// ============================================================
{
    const turn = movingTurn();

    let wall = 0;
    let simulated = 0;
    let acc = 0;
    let frames = 0;

    while (turn.state === SHOT_STATE.BALLS_MOVING && frames < 2000) {

        const stepped = simulateStepper(1.5, acc);
        const simulatedDelta = stepped.steps * FIXED_TIMESTEP;

        acc = stepped.accumulator;
        simulated += simulatedDelta;
        wall += 1.5;
        frames += 1;

        // The NEW behaviour: the step count is the clock.
        turn.update(simulatedDelta);

    }

    check(
        "C1 one very long frame does NOT reach MAX_SHOT_TIME",
        simulated >= MAX_SHOT_TIME - 0.05,
        `simulated=${simulated.toFixed(2)}s`
    );

    check(
        "C2 the watchdog now measures simulated time",
        // Within one capped frame: the watchdog can only fire
        // on a frame boundary, and a capped frame is 66.7ms
        // since the 2026-12-14 cap raise (was 33.3ms, inside
        // the old flat 0.05 tolerance).
        Math.abs(simulated - MAX_SHOT_TIME) <= MAX_SIM_PER_FRAME,
        `simulated=${simulated.toFixed(3)}s`
    );

    check(
        "C3 a break's worth of play now actually elapses",
        simulated > 8,
        `simulated=${simulated.toFixed(2)}s`
    );
}

// ============================================================
// D. a single enormous frame cannot end a shot
// ============================================================
{
    const turn = movingTurn();

    const stepped = simulateStepper(45, 0);

    turn.update(stepped.steps * FIXED_TIMESTEP);

    check(
        "D1 a 45s frame leaves the shot running",
        turn.state === SHOT_STATE.BALLS_MOVING,
        `state=${turn.state}`
    );

    check(
        "D2 because it advanced 66.7ms, not 45s",
        Math.abs(turn.shotTimer - MAX_SIM_PER_FRAME) < 1e-9,
        `shotTimer=${turn.shotTimer}`
    );
}

// ============================================================
// E. 60fps behaviour is unchanged
// ============================================================
{
    const turn = movingTurn();

    let acc = 0;
    let simulated = 0;
    let frames = 0;

    while (turn.state === SHOT_STATE.BALLS_MOVING && frames < 5000) {

        const stepped = simulateStepper(1 / 60, acc);
        const simulatedDelta = stepped.steps * FIXED_TIMESTEP;

        acc = stepped.accumulator;
        simulated += simulatedDelta;
        frames += 1;

        turn.update(simulatedDelta);

    }

    check(
        "E1 at 60fps the watchdog still fires at MAX_SHOT_TIME",
        Math.abs(simulated - MAX_SHOT_TIME) < 0.05,
        `simulated=${simulated.toFixed(3)}s`
    );

    check(
        "E2 which is also ~30s of wall clock at 60fps",
        Math.abs(frames / 60 - MAX_SHOT_TIME) < 0.1,
        `wall=${(frames / 60).toFixed(2)}s`
    );
}

// ============================================================
// F. rest detection also stops being frame-rate sensitive
// ============================================================
{
    const rack = { balls: [] };

    const turn = new TurnController3D(rack, {
        hasPendingAnimation: () => false,
        completeShot: () => ({ potted: [], scratched: false })
    });

    turn._allBallsResting = () => true;
    turn.state = SHOT_STATE.BALLS_MOVING;

    // One 1.5s frame advances only 66.7ms of simulated time, so
    // it must NOT satisfy a 0.28s stability window on its own.
    const stepped = simulateStepper(1.5, 0);

    turn.update(stepped.steps * FIXED_TIMESTEP);

    check(
        "F1 one long frame cannot satisfy REST_STABLE_TIME",
        turn.state === SHOT_STATE.BALLS_MOVING &&
            turn.restTimer < REST_STABLE_TIME,
        `restTimer=${turn.restTimer.toFixed(4)} ` +
        `state=${turn.state}`
    );

    // Sustained rest still settles the shot.
    let acc = stepped.accumulator;
    let guard = 0;

    while (turn.state === SHOT_STATE.BALLS_MOVING && guard < 200) {
        const s = simulateStepper(1.5, acc);
        acc = s.accumulator;
        turn.update(s.steps * FIXED_TIMESTEP);
        guard += 1;
    }

    check(
        "F2 sustained rest still completes the shot",
        turn.state !== SHOT_STATE.BALLS_MOVING,
        `state=${turn.state} frames=${guard}`
    );
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
