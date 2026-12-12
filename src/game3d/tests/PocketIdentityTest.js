// ============================================================
// POCKET IDENTITY
// ============================================================
//
// CP31 Phase 1: WHICH pocket caught the ball, carried from the
// sensor that fired all the way into the shot result.
//
// ---- WHY THIS DID NOT EXIST ----
// The information was always there and always thrown away.
// PocketController._beginDrop() receives the pocket object from
// the sensor loop, and its onPocket event carried {x, z} - the
// coordinates the drop animation flies toward. GameplayScene's
// handler read `number` and `isCueBall` and ignored the rest, so
// GameRules never learned where anything went. A shot result was
// a list of ball numbers.
//
// That is enough to decide every rule the game has TODAY, which
// is why nothing was wrong. It is not enough for a called-pocket
// 8-ball, where potting into the wrong hole must lose.
//
// ---- WHAT THIS PHASE IS, AND IS NOT ----
// Plumbing only. The index is recorded and nothing reads it: no
// rule consults pocketedIn, no win or loss changes, no network
// field is added. Section E asserts that absence directly, so a
// later phase cannot quietly land a rule change in here.
//
// ---- WHAT RUNS FOR REAL ----
// A real GameplayScene over a real Rapier world. Balls are placed
// and given velocity; the production sensors decide what is
// potted and the production handler records it. Nothing is
// stubbed and no index is asserted from a literal - every
// expected value is derived from pocketPositions().
//
// Run: node src/game3d/tests/PocketIdentityTest.js

// ---- CALL-SHOT IS OFF IN THIS FILE (2026-12-08) ----
// These checks pin the rules as they were before every shot had to
// name its pocket, and they build their rules with
// { callShots: false } so they keep proving exactly that. The game
// itself runs with call-shot ON; CallShotRulesTest covers it.

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import PhysicsWorld3D from "../physics/PhysicsWorld3D.js";
import GameRules from "../game/GameRules.js";
import { createShotResult } from "../game/ShotResult.js";

import {
    pocketPositions,
    isCornerPocket
} from "../table/PoolTable.js";

import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

let passed = 0;
let failed = 0;

const real = { log: console.log, warn: console.warn };

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        real.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        real.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    real.log(`\n  -- ${t} --`);
}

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

const POCKETS = pocketPositions();

real.log("\nPOCKET IDENTITY\n");
real.log(`  ${POCKETS.length} canonical pockets:`);

POCKETS.forEach((p, i) => {
    real.log(
        `    [${i}] (${f(p.x, 3)}, ${f(p.z, 3)})  ` +
        `${isCornerPocket(p) ? "corner" : "side"}`
    );
});

// ============================================================
section("A. the six indices");
// ============================================================

{
    const world = await hush(() => PhysicsWorld3D.create());

    const pockets = world.colliders.pockets;

    check("A1 the world built exactly six pocket sensors",
        pockets.length === 6, `${pockets.length}`);

    const indices = pockets.map((p) => p.index);

    check("A2 every sensor carries an integer index",
        indices.every((i) => Number.isInteger(i)),
        JSON.stringify(indices));

    check("A3 the indices are exactly 0-5, in order",
        JSON.stringify(indices) === JSON.stringify([0, 1, 2, 3, 4, 5]),
        JSON.stringify(indices));

    // ---- THE INDEX MUST MEAN THE SAME THING EVERYWHERE ----
    //
    // Derived, never restated: if the sensor order and
    // pocketPositions() ever diverge, a called pocket would name
    // one hole and be judged against another.
    let aligned = true;

    for (const p of pockets) {

        const canonical = POCKETS[p.index];

        if (
            Math.abs(p.x - canonical.x) > 1e-12 ||
            Math.abs(p.z - canonical.z) > 1e-12
        ) {
            aligned = false;
        }

    }

    check("A4 each index addresses the SAME pocket as " +
        "pocketPositions()",
        aligned,
        pockets.map((p) =>
            `${p.index}:(${f(p.x, 2)},${f(p.z, 2)})`).join(" "));

    check("A5 no two sensors share an index",
        new Set(indices).size === 6);

    world.dispose();
}

// ============================================================
section("B. the rules layer records a pocket per ball");
// ============================================================
//
// GameRules directly, with no world: the recording contract is
// arithmetic-free and testable on its own.

{
    const rules = new GameRules({ callShots: false });

    rules.beginShot();

    rules.recordPocketed(3, false, 0);
    rules.recordPocketed(5, false, 4);

    const shot = rules.currentShot;

    check("B1 pocketedBalls is unchanged in meaning and order",
        JSON.stringify(shot.pocketedBalls) === JSON.stringify([3, 5]),
        JSON.stringify(shot.pocketedBalls));

    check("B2 each ball kept its OWN pocket",
        shot.pocketedIn[3] === 0 && shot.pocketedIn[5] === 4,
        JSON.stringify(shot.pocketedIn));

    check("B3 two balls in one shot can differ",
        shot.pocketedIn[3] !== shot.pocketedIn[5]);

    // A caller with no pocket information must not poison the map
    // with undefined - "not known" and "pocket 0" are different
    // answers and must stay distinguishable.
    rules.recordPocketed(7, false);

    check("B4 a ball recorded without a pocket still pots",
        shot.pocketedBalls.includes(7));

    check("B5 and leaves no entry rather than an undefined one",
        !(7 in shot.pocketedIn),
        JSON.stringify(shot.pocketedIn));

    check("B6 a non-integer index is refused the same way",
        (() => {
            rules.recordPocketed(9, false, "2");
            return !(9 in shot.pocketedIn);
        })(),
        JSON.stringify(shot.pocketedIn));

    // The cue ball is a scratch, not a pot, and has no entry.
    rules.recordPocketed(0, true, 2);

    check("B7 a scratch is still a scratch",
        shot.cueBallScratch === true);

    check("B8 and the cue ball never enters pocketedIn",
        !(0 in shot.pocketedIn),
        JSON.stringify(shot.pocketedIn));

    check("B9 a duplicate pot is still ignored",
        (() => {
            const before = shot.pocketedBalls.length;
            rules.recordPocketed(3, false, 1);
            return shot.pocketedBalls.length === before &&
                shot.pocketedIn[3] === 0;
        })(),
        JSON.stringify(shot.pocketedIn));
}

{
    const fresh = createShotResult();

    check("B10 a new shot result starts with an empty pocket map",
        fresh.pocketedIn &&
        typeof fresh.pocketedIn === "object" &&
        Object.keys(fresh.pocketedIn).length === 0);

    check("B11 and still starts with an empty pocketedBalls array",
        Array.isArray(fresh.pocketedBalls) &&
        fresh.pocketedBalls.length === 0);
}

// ============================================================
section("C. end to end, through the real sensors");
// ============================================================
//
// The production path: sensor -> _beginDrop -> onPocket ->
// GameplayScene handler -> GameRules. Every index below is
// checked against the pocket the ball was actually aimed at,
// derived from pocketPositions().

/**
 * Rolls one object ball straight into the given pocket and
 * returns what the rules recorded.
 */
async function potInto(pocketIndex) {

    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() }));

    const target = POCKETS[pocketIndex];

    // Park every ball far from the action, then bring one back.
    for (const ball of gameplay.rack.objectBalls) {
        ball.setPosition(0, 0);
        ball.stop();
    }

    const ball = gameplay.rack.objectBalls[0];

    // Start a short way inside the pocket, on the line from the
    // table centre outward, and push it the rest of the way.
    const length = Math.hypot(target.x, target.z) || 1;

    const ux = target.x / length;
    const uz = target.z / length;

    const start = {
        x: target.x - ux * BALL_RADIUS * 6,
        z: target.z - uz * BALL_RADIUS * 6
    };

    ball.setPosition(start.x, start.z);
    ball.stop();

    gameplay.rules.beginShot();

    ball.setVelocity(ux * 6, uz * 6);

    const events = [];

    const original = gameplay.pockets.onPocket;

    gameplay.pockets.onPocket = (event) => {
        events.push({ ...event });
        original(event);
    };

    for (let i = 0; i < 240; i += 1) {
        await hush(async () => gameplay.step(1 / 60));
        if (events.length) {
            break;
        }
    }

    const shot = gameplay.rules.currentShot;

    const out = {
        events,
        number: ball.number,
        pocketedBalls: [...shot.pocketedBalls],
        pocketedIn: { ...shot.pocketedIn }
    };

    gameplay.dispose();

    return out;
}

{
    let allCorrect = true;
    const seen = [];

    for (let i = 0; i < 6; i += 1) {

        const r = await potInto(i);

        const ok =
            r.events.length === 1 &&
            r.events[0].pocketIndex === i &&
            r.pocketedIn[r.number] === i;

        seen.push(`${i}->${r.events.length
            ? r.events[0].pocketIndex : "none"}`);

        if (!ok) {
            allCorrect = false;
        }

    }

    check("C1 a ball potted in each of the six pockets is " +
        "recorded with THAT pocket's index",
        allCorrect,
        seen.join(" "));
}

{
    // The event keeps every field it had, so no existing consumer
    // breaks. `pocket` {x, z} is what the drop animation flies to.
    const r = await potInto(0);

    const e = r.events[0];

    check("C2 the event still carries number and isCueBall",
        typeof e.number === "number" && e.isCueBall === false);

    check("C3 and still carries the pocket point for the drop",
        e.pocket &&
        Math.abs(e.pocket.x - POCKETS[0].x) < 1e-12 &&
        Math.abs(e.pocket.z - POCKETS[0].z) < 1e-12,
        JSON.stringify(e.pocket));

    check("C4 pocketedBalls is still just ball numbers",
        r.pocketedBalls.every((n) => typeof n === "number"),
        JSON.stringify(r.pocketedBalls));
}

// ============================================================
section("D. two balls, two pockets, one shot");
// ============================================================

{
    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() }));

    for (const ball of gameplay.rack.objectBalls) {
        ball.setPosition(0, 0);
        ball.stop();
    }

    gameplay.rules.beginShot();

    const first = gameplay.rack.objectBalls[0];
    const second = gameplay.rack.objectBalls[1];

    const send = (ball, index) => {

        const target = POCKETS[index];
        const length = Math.hypot(target.x, target.z) || 1;
        const ux = target.x / length;
        const uz = target.z / length;

        ball.setPosition(
            target.x - ux * BALL_RADIUS * 6,
            target.z - uz * BALL_RADIUS * 6
        );

        ball.stop();
        ball.setVelocity(ux * 6, uz * 6);

    };

    // Opposite corners, so a single "last pocket" field could not
    // describe both.
    send(first, 0);
    send(second, 5);

    for (let i = 0; i < 240; i += 1) {
        await hush(async () => gameplay.step(1 / 60));
    }

    const shot = gameplay.rules.currentShot;

    check("D1 both balls were potted",
        shot.pocketedBalls.includes(first.number) &&
        shot.pocketedBalls.includes(second.number),
        JSON.stringify(shot.pocketedBalls));

    check("D2 and each kept its own, different pocket",
        shot.pocketedIn[first.number] === 0 &&
        shot.pocketedIn[second.number] === 5,
        JSON.stringify(shot.pocketedIn));

    gameplay.dispose();
}

// ============================================================
section("E. the plumbing feeds the rule");
// ============================================================
//
// ---- RE-DERIVED FOR CP31 PHASE 2 ----
//
// This section originally asserted that Phase 1 had changed NO
// rule: that _resolveEightBall did not consult pocketedIn and
// that an 8 on a cleared group still won whatever pocket it went
// into. Both were true and worth pinning while the phase was
// plumbing only.
//
// Phase 2 deliberately crossed that boundary, so those two
// assertions are obsolete by design rather than broken. They are
// replaced here by the claim that outlives the phase: the index
// this file carries is the one the rule actually reads.
//
// The called-pocket decision table itself belongs to
// CalledPocketRulesTest, not here. What is asserted below is only
// the JOIN - that a pocket observed by the real sensors reaches
// the real verdict.

{
    const rules = new GameRules({ callShots: false });

    const play = (opts) => {
        rules.beginShot(
            opts.call === undefined ? {} : { calledPocket: opts.call });
        if (opts.firstContact !== undefined) {
            rules.recordFirstContact(opts.firstContact);
        }
        if (opts.rail) {
            rules.recordRailContact();
        }
        for (const [n, p] of opts.potted || []) {
            rules.recordPocketed(n, false, p);
        }
        return rules.evaluate();
    };

    play({ firstContact: 1, rail: true });
    play({ firstContact: 1, potted: [[1, 0]] });
    play({
        firstContact: 2,
        potted: [[2, 0], [3, 1], [4, 2], [5, 3], [6, 4], [7, 5]]
    });

    const res = play({
        firstContact: 8, potted: [[8, 3]], call: 3
    });

    check("E1 the recorded pocket is what the 8-ball rule reads",
        res.pocketedIn[8] === 3 && res.calledPocket === 3,
        `actual=${res.pocketedIn[8]} called=${res.calledPocket}`);

    check("E2 a match reaches a legal win",
        res.winner === 2 && res.legal === true,
        `winner=${res.winner}`);
}

{
    // The same shot, one pocket different, decided entirely by
    // the index this file is responsible for carrying.
    const rules = new GameRules({ callShots: false });

    const play = (opts) => {
        rules.beginShot(
            opts.call === undefined ? {} : { calledPocket: opts.call });
        if (opts.firstContact !== undefined) {
            rules.recordFirstContact(opts.firstContact);
        }
        if (opts.rail) {
            rules.recordRailContact();
        }
        for (const [n, p] of opts.potted || []) {
            rules.recordPocketed(n, false, p);
        }
        return rules.evaluate();
    };

    play({ firstContact: 1, rail: true });
    play({ firstContact: 1, potted: [[1, 0]] });
    play({
        firstContact: 2,
        potted: [[2, 0], [3, 1], [4, 2], [5, 3], [6, 4], [7, 5]]
    });

    const res = play({
        firstContact: 8, potted: [[8, 4]], call: 3
    });

    check("E3 a different recorded pocket flips the same shot " +
        "to a loss",
        res.winner === 1 && res.legal === false,
        `winner=${res.winner} actual=${res.pocketedIn[8]}`);

    check("E4 pocketedBalls is still unchanged by any of this",
        JSON.stringify(res.pocketedBalls) === JSON.stringify([8]),
        JSON.stringify(res.pocketedBalls));
}

real.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
