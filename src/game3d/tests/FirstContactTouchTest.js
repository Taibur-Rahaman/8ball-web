// ============================================================
// FIRST BALL HIT - ONLY A REAL TOUCH COUNTS (2026-12-07)
// ============================================================
//
// ContactTracker used to take every pair Rapier's contactPairsWith
// listed, and that list holds pairs that MIGHT touch - square
// bounding boxes with a margin - not pairs that do. So a cue ball
// passing close by a ball, or resting against one and played away
// from it, was recorded as hitting it first, and a player could be
// given a foul for a ball the cue ball never touched. The cushion
// check had the same fault. Now a pair counts only when the solver
// pushed the two apart (TOUCH_IMPULSE).
//
//   A  the old list really does hold balls that were never touched
//   B  near misses, at every pace, are not hits
//   C  a ball resting against the cue ball is not hit by a shot
//      played away from it - and is by one played into it
//   D  every real contact counts: the thinnest graze, slow to
//      full power, the first of two, the break
//   E  cushions: resting by one or rolling past one is not reaching
//      it; being driven into one after the hit is (and only after:
//      RailAfterContactTest has that rule in full)
//   F  end to end through the rules: passing an opponent's ball on
//      the way to your own is no longer a wrong-ball foul
//
// Everything runs the production GameplayScene headless (the class
// the server resolves every paid shot with). Nothing is mocked.
//
// Run: node src/game3d/tests/FirstContactTouchTest.js

import ServerPoolSimulation from "../../../server/game/ServerPoolSimulation.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";
import { SHOT } from "../gameplay/ShotController3D.js";
import { TOUCH_IMPULSE } from "../game/ContactTracker.js";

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

const R = BALL_RADIUS;
const LIM_X = 2.4 - R;

const sim = await ServerPoolSimulation.create();
const g = sim.gameplay;

function quiet(fn) {
    const log = console.log;
    console.log = () => {};
    try {
        return fn();
    } finally {
        console.log = log;
    }
}

function put(ball, x, z) {
    ball.stop();
    ball.body.setTranslation({ x, y: R, z }, true);
    ball.stop();
}

/** Launch speed (u/s) -> the power control.
 * Inverse of the p^1.5 curve (2026-12-14; was sqrt for p^2). */
function power(speed) {
    return Math.pow(
        Math.max(0, speed - SHOT.MIN_SPEED) /
            (SHOT.MAX_SPEED - SHOT.MIN_SPEED),
        2 / 3
    ) || SHOT.MIN_POWER;
}

/**
 * A table with the named object balls where given, the rest parked
 * in a corner, and the cue ball at `cue`.
 */
function setup(objects, cue, state = "OPEN_TABLE") {
    quiet(() => sim.reset());
    let i = 0;
    for (const ball of g.rack.objectBalls) {
        const at = objects.find((o) => o.n === ball.number);
        if (at) {
            put(ball, at.x, at.z);
        } else {
            put(ball, -2.15 + (i % 2) * 0.33, -4.5 + Math.floor(i / 2) * 0.33);
            i += 1;
        }
    }
    put(g.rack.cueBall, cue.x, cue.z);
    g.rules.state = state;
    g.contacts.rebuildIndex();
}

/**
 * Plays one shot to the end. `listed` collects every ball the old
 * method (contactPairsWith alone) would have reported for the cue.
 */
// Frames 900 (15s), was 240 until 2026-12-14: halving the
// cloth decel doubled roll-out times, so shots were still
// rolling when the old 4s cap expired and lastResult never
// landed.
function shoot(dir, speed, frames = 900) {
    const listed = new Set();
    const world = g.physicsWorld.world;
    const update = g.contacts.update.bind(g.contacts);
    g.contacts.update = () => {
        const cue = g.rack.cueBall;
        if (cue.collider) {
            world.contactPairsWith(cue.collider, (other) => {
                const ball = g.contacts.ballsByCollider.get(other.handle);
                if (ball && !ball.isCueBall) listed.add(ball.number);
            });
        }
        update();
    };
    g.aim.direction.set(dir.x, 0, dir.z).normalize();
    g.shot.englishX = 0;
    g.shot.englishY = 0;
    g.contacts.reset();
    g.takeShotInstant(power(speed));
    const before = g.rules.lastResult;
    for (let f = 0; f < frames; f += 1) {
        quiet(() => g.step(1 / 60));
        if (g.rules.lastResult !== before) break;
    }
    g.contacts.update = update;
    return {
        first: g.contacts.firstContactBall,
        rail: g.contacts.railContact,
        railBalls: [...g.contacts.railBalls],
        listed: [...listed],
        result: g.rules.lastResult
    };
}

console.log("\nFIRST BALL HIT - ONLY A REAL TOUCH\n");

// ============================================================
section("A. the old list holds balls that were never touched");
// ============================================================

{
    setup([{ n: 1, x: 2 * R + 0.005, z: 1.0 }], { x: 0, z: 2.5 });
    const run = shoot({ x: 0, z: -1 }, 10);

    check("A1 a cue ball passing 0.005 from ball 1 has it in contactPairsWith - " +
        "what the tracker used to call the first ball hit",
        run.listed.includes(1));

    check("A2 and it is not called hit now", run.first === null, `first ${run.first}`);

    check("A3 the threshold is far below any real contact (0.027 measured) and above zero",
        TOUCH_IMPULSE > 0 && TOUCH_IMPULSE < 0.001);
}

// ============================================================
section("B. near misses are not hits");
// ============================================================

{
    // A real miss in the simulation: the cue ball's centre never
    // comes within two radii of the ball's. (At 18 u/s and more a
    // 0.001 pass is not a miss: the cue ball's line wanders that
    // much and the two do meet - D covers grazes.)
    const cases = [];
    for (const [speed, gaps] of [[3.6, [0.001, 0.005, 0.012]], [10, [0.001, 0.005, 0.012]],
        [18, [0.005, 0.012]], [30, [0.012]]]) {
        for (const gap of gaps) {
            setup([{ n: 1, x: 2 * R + gap, z: 1.0 }], { x: 0, z: 2.5 });
            cases.push({ speed, gap, ...shoot({ x: 0, z: -1 }, speed) });
        }
    }

    check("B1 a ball the cue ball passes by - 0.001 to 0.012 away, slow or fast - is not hit",
        cases.every((c) => c.first === null),
        cases.filter((c) => c.first !== null).map((c) => `${c.speed}/${c.gap}`).join(" "));

    check("B1b though the old list named it in every one of those passes",
        cases.every((c) => c.listed.includes(1)));

    // Diagonal, where square boxes reach furthest: the cue ball
    // stopped near a ball, 0.017 apart but corner to corner, and is
    // then played away from it.
    setup([{ n: 1, x: 0.215, z: 2.5 + 0.215 }], { x: 0, z: 2.5 });
    const diagonal = shoot({ x: 0, z: -1 }, 3.6);

    check("B2 a ball near the cue ball on the diagonal - where the old boxes reached " +
        "half a ball further - is not hit by a shot played away from it",
        Math.hypot(0.215, 0.215) > 2 * R && diagonal.listed.includes(1) &&
        diagonal.first === null,
        `first ${diagonal.first} listed ${diagonal.listed}`);
}

// ============================================================
section("C. a ball resting against the cue ball");
// ============================================================

{
    setup([{ n: 1, x: 0, z: 2.5 + 2 * R }], { x: 0, z: 2.5 });
    const away = shoot({ x: 0, z: -1 }, 6);

    check("C1 played straight away from it, it is not hit",
        away.first === null && away.listed.includes(1));

    setup([{ n: 1, x: 2 * R, z: 2.5 }], { x: 0, z: 2.5 });
    const along = shoot({ x: 0, z: -1 }, 6);

    check("C2 played along past it, it is not hit", along.first === null);

    setup([{ n: 1, x: 0, z: 2.5 + 2 * R }], { x: 0, z: 2.5 });
    const into = shoot({ x: 0, z: 1 }, 6);

    check("C3 played into it, it is", into.first === 1);
}

// ============================================================
section("D. every real contact counts");
// ============================================================

{
    const thin = [];
    for (const speed of [3.6, 10, 25, 42]) {
        for (const overlap of [0.0005, 0.003, 0.02]) {
            setup([{ n: 1, x: 2 * R - overlap, z: 1.0 }], { x: 0, z: 2.5 });
            thin.push({ speed, overlap, first: shoot({ x: 0, z: -1 }, speed).first });
        }
    }

    check("D1 the thinnest grazes, from the slowest pace to full power, are hits",
        thin.every((c) => c.first === 1),
        thin.filter((c) => c.first !== 1).map((c) => `${c.speed}/${c.overlap}`).join(" "));

    setup([{ n: 2, x: 2 * R - 0.01, z: 1.5 }, { n: 1, x: 0, z: -0.5 }], { x: 0, z: 2.5 });

    check("D2 a graze on one ball and then a full hit on another: the graze was first",
        shoot({ x: 0, z: -1 }, 12).first === 2);

    quiet(() => sim.reset());
    g.contacts.rebuildIndex();
    const apex = g.rack.objectBalls.reduce((best, b) =>
        (b.getPosition().z > best.getPosition().z ? b : best));
    g.aim.setAngle(Math.PI);
    g.contacts.reset();
    g.takeShotInstant(0.95);
    for (let f = 0; f < 60; f += 1) quiet(() => g.step(1 / 60));

    check("D3 the break hits the head ball first", g.contacts.firstContactBall === apex.number,
        `${g.contacts.firstContactBall} vs ${apex.number}`);
}

// ============================================================
section("E. cushions");
// ============================================================

{
    setup([], { x: LIM_X - 0.003, z: 3.0 });
    check("E1 rolling along a cushion 0.003 off it is not reaching it",
        shoot({ x: 0, z: -1 }, 3.6).rail === false);

    setup([{ n: 5, x: LIM_X, z: -1.5 }], { x: -1.0, z: 2.0 });
    const resting = shoot({ x: 0, z: -1 }, 3.6);
    check("E2 a ball resting against a cushion, untouched, has not reached it",
        !resting.railBalls.includes(5));

    setup([], { x: 1.0, z: 0.5 });
    // Speed 2.6, was 3.6 until 2026-12-14: on the recalibrated
    // cloth/cushions the firmer shot rebounded into the parked
    // balls and made contact, which is not this scenario.
    const alone = shoot({ x: 1, z: 0.2 }, 2.6);
    check("E3 driven into a cushion before any ball is hit, it does not count - " +
        "the rule wants one after the hit",
        alone.rail === false && alone.first === null &&
        alone.result && alone.result.foulReason === "NO_CONTACT");

    setup([{ n: 5, x: 1.4, z: 0.4 }], { x: 0.2, z: 0.4 });
    const driven = shoot({ x: 1, z: 0 }, 6);
    check("E4 and an object ball driven to a cushion is counted as one",
        driven.first === 5 && driven.railBalls.includes(5));
}

// ============================================================
section("F. through the rules");
// ============================================================

{
    // Solids for the shooter: ball 9 (theirs) sits just off the path
    // to ball 3 (mine). The old tracker called 9 the first ball hit.
    setup([
        { n: 9, x: 2 * R + 0.006, z: 1.2 },
        { n: 3, x: 0, z: -0.6 }
    ], { x: 0, z: 2.5 }, "GROUP_ASSIGNED");
    g.rules.openTable = false;
    g.rules.players[0].group = "SOLIDS";
    g.rules.players[1].group = "STRIPES";
    g.rules.currentPlayerId = 1;

    const run = shoot({ x: 0, z: -1 }, 9);

    check("F1 passing an opponent's ball on the way to your own is not a foul",
        run.listed.includes(9) && run.first === 3 &&
        run.result && run.result.foul === false,
        run.result && `${run.result.foulReason} first ${run.first} ` +
        `listed ${run.listed} rail ${run.rail} pots ${run.pots}`);
}

sim.dispose();

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
