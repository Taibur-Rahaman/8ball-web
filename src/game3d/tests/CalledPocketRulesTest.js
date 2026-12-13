// ============================================================
// CALLED POCKET RULES
// ============================================================
//
// CP31 Phase 2: the 8 must go in the pocket the shooter named.
//
// ---- WHAT CHANGED, AND WHY IT HAD TO ----
// _resolveEightBall used to decide on three things: scratch,
// whether the player had a group, and whether that group was
// clear. If all three were satisfied the 8 was a win WHEREVER IT
// WENT. On a real table, and in a money match, potting the 8 in
// an uncalled pocket loses - and the engine had no field with
// which to say so. Phase 1 carried the actual pocket into the
// shot result; this phase compares it against the call.
//
// ---- ENTITLEMENT, THEN EXECUTION ----
// The two questions are answered in order and never mixed:
//
//   1. may this player shoot the 8?   scratch, group, cleared
//   2. did it go where they said?     the call
//
// Only a player who clears (1) is ever asked (2), which is why a
// call cannot rescue an early 8 and cannot make a scratch legal.
// Section H exists to hold that precedence.
//
// ---- INTEGERS, NEVER COORDINATES ----
// Both sides are canonical indices into pocketPositions(). Two
// pockets either are the same pocket or they are not; there is no
// distance, no tolerance and no nearest-match anywhere in the
// comparison. Section D walks all six.
//
// ---- WHAT THIS PHASE IS NOT ----
// Rules only. No network field, no server validation, no UI. K
// asserts that GameRules does not quietly repair a malformed
// call - refusing one is the server's job, in a later phase, and
// a rules layer that coerced it would make that job pointless.
//
// Run: node src/game3d/tests/CalledPocketRulesTest.js

// ---- CALL-SHOT IS OFF IN THIS FILE (2026-12-08) ----
// These checks pin the rules as they were before every shot had to
// name its pocket, and they build their rules with
// { callShots: false } so they keep proving exactly that. The game
// itself runs with call-shot ON; CallShotRulesTest covers it.

import GameRules from "../game/GameRules.js";

import {
    FOUL_REASON,
    EIGHT_BALL,
    GROUP
} from "../game/GameState.js";

import { pocketPositions } from "../table/PoolTable.js";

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

const POCKET_COUNT = pocketPositions().length;

/**
 * One shot.
 *
 * `potted` is [ballNumber, pocketIndex] pairs, because after
 * Phase 1 a pot without a pocket is only half the story. A pair
 * with no index records the ball and no pocket, which is what an
 * older caller does.
 */
function playShot(rules, shot = {}) {

    const {
        firstContact = null,
        potted = [],
        scratch = false,
        rail = false,
        call
    } = shot;

    rules.beginShot(
        call === undefined ? {} : { calledPocket: call });

    if (firstContact !== null) {
        rules.recordFirstContact(firstContact);
    }

    if (rail) {
        rules.recordRailContact();
        // `rail: true` means a LEGAL rail outcome. On the break that
        // is the WPA minimum of four object balls to a cushion;
        // `railBalls` overrides the count for break-rule tests.
        const count = shot.railBalls !== undefined
            ? shot.railBalls
            : (rules.currentShot && rules.currentShot.isBreak ? 4 : 1);
        for (let n = 1; n <= count; n += 1) {
            rules.recordRailContact(n);
        }
    }

    for (const entry of potted) {

        const [number, pocket] = Array.isArray(entry)
            ? entry
            : [entry, undefined];

        rules.recordPocketed(number, false, pocket);

    }

    if (scratch) {
        rules.recordPocketed(0, true);
    }

    return rules.evaluate();

}

/**
 * A game where player 2 is on SOLIDS and has cleared them, so the
 * next shot is a legal attempt at the 8.
 *
 * Built by playing real shots rather than by setting fields, so
 * the entitlement the rules check is the one the rules derived.
 */
function clearedGame() {

    const rules = new GameRules({ callShots: false });

    playShot(rules, { firstContact: 1, rail: true });
    playShot(rules, { firstContact: 1, potted: [[1, 0]] });

    playShot(rules, {
        firstContact: 2,
        potted: [[2, 0], [3, 1], [4, 2], [5, 3], [6, 4], [7, 5]]
    });

    return rules;

}

real.log("\nCALLED POCKET RULES\n");

// ============================================================
section("setup");
// ============================================================

{
    const rules = clearedGame();

    check("S1 player 2 is on SOLIDS",
        rules.players[1].group === GROUP.SOLIDS,
        String(rules.players[1].group));

    check("S2 the group is cleared, so the 8 is legal to attempt",
        rules.isEightBallAvailable(rules.players[1]) === true);

    check("S3 the game is not over yet",
        rules.gameOver === false);
}

// ============================================================
section("A/B/C. cleared group: correct, wrong, missing");
// ============================================================

{
    const res = playShot(clearedGame(), {
        firstContact: EIGHT_BALL, potted: [[EIGHT_BALL, 3]], call: 3
    });

    check("A1 8 into the CALLED pocket WINS",
        res.gameOver === true && res.winner === 2,
        `winner=${res.winner}`);

    check("A2 and it is legal, with no foul",
        res.legal === true && res.foul === false &&
        res.foulReason === null,
        `legal=${res.legal} foul=${res.foul} ` +
        `reason=${res.foulReason}`);
}

{
    const res = playShot(clearedGame(), {
        firstContact: EIGHT_BALL, potted: [[EIGHT_BALL, 3]], call: 5
    });

    check("B1 8 into a DIFFERENT pocket LOSES",
        res.gameOver === true && res.winner === 1,
        `winner=${res.winner}`);

    check("B2 reported as a wrong-pocket foul, not an early 8",
        res.legal === false && res.foul === true &&
        res.foulReason === FOUL_REASON.EIGHT_BALL_WRONG_POCKET,
        `reason=${res.foulReason}`);
}

{
    const res = playShot(clearedGame(), {
        firstContact: EIGHT_BALL, potted: [[EIGHT_BALL, 3]]
    });

    check("C1 8 with NO call LOSES",
        res.gameOver === true && res.winner === 1,
        `winner=${res.winner}`);

    check("C2 an absent call is null, not undefined or coerced",
        res.calledPocket === null,
        String(res.calledPocket));

    check("C3 and it reports the same wrong-pocket foul",
        res.foulReason === FOUL_REASON.EIGHT_BALL_WRONG_POCKET,
        `reason=${res.foulReason}`);
}

// ============================================================
section("D/E. every pocket, matched and mismatched");
// ============================================================
//
// All six, both ways. A rule that compared coordinates, or that
// happened to work for one pocket, cannot survive this.

{
    let allWin = true;
    const wins = [];

    for (let p = 0; p < POCKET_COUNT; p += 1) {

        const res = playShot(clearedGame(), {
            firstContact: EIGHT_BALL,
            potted: [[EIGHT_BALL, p]],
            call: p
        });

        const won = res.winner === 2 && res.legal === true;

        wins.push(`${p}:${won ? "win" : "LOSS"}`);

        if (!won) {
            allWin = false;
        }

    }

    check("D1 a matched call WINS in every one of the six pockets",
        allWin, wins.join(" "));
}

{
    let allLose = true;
    let cases = 0;
    const failures = [];

    for (let actual = 0; actual < POCKET_COUNT; actual += 1) {

        for (let call = 0; call < POCKET_COUNT; call += 1) {

            if (call === actual) {
                continue;
            }

            cases += 1;

            const res = playShot(clearedGame(), {
                firstContact: EIGHT_BALL,
                potted: [[EIGHT_BALL, actual]],
                call
            });

            const lost =
                res.winner === 1 &&
                res.legal === false &&
                res.foulReason ===
                    FOUL_REASON.EIGHT_BALL_WRONG_POCKET;

            if (!lost) {
                allLose = false;
                failures.push(`called ${call} got ${actual}`);
            }

        }

    }

    check(`E1 every one of the ${cases} mismatched pairs LOSES`,
        allLose && cases === 30,
        failures.length ? failures.join(", ") : `cases=${cases}`);
}

// ============================================================
section("F/G/H. the paths the call must not touch");
// ============================================================

{
    // F. The 8 is not potted at all - an ordinary shot.
    const rules = clearedGame();

    const res = playShot(rules, {
        firstContact: EIGHT_BALL, rail: true, call: 2
    });

    check("F1 a call on a shot that does not pot the 8 " +
        "does not end the game",
        res.gameOver === false && rules.gameOver === false,
        `gameOver=${res.gameOver}`);

    check("F2 and there is no winner",
        res.winner === null, String(res.winner));

    check("F3 hitting the 8 legally with a cleared group is " +
        "not a foul",
        res.foul === false, `reason=${res.foulReason}`);
}

{
    // G. 8 potted before the group is cleared. The call is
    //    irrelevant - entitlement fails first.
    const rules = new GameRules({ callShots: false });

    playShot(rules, { firstContact: 1, rail: true });
    playShot(rules, { firstContact: 2, potted: [[2, 0]] });

    const res = playShot(rules, {
        firstContact: EIGHT_BALL,
        potted: [[EIGHT_BALL, 4]],
        call: 4
    });

    check("G1 an early 8 still LOSES even with a perfect call",
        res.gameOver === true && res.winner === 1,
        `winner=${res.winner}`);

    check("G2 and is still reported as EIGHT_BALL_EARLY",
        res.foulReason === FOUL_REASON.EIGHT_BALL_EARLY,
        `reason=${res.foulReason}`);
}

{
    // H. Scratch keeps its precedence over everything.
    const res = playShot(clearedGame(), {
        firstContact: EIGHT_BALL,
        potted: [[EIGHT_BALL, 1]],
        call: 1,
        scratch: true
    });

    check("H1 a scratch LOSES even on a correctly called 8",
        res.gameOver === true && res.winner === 1,
        `winner=${res.winner}`);

    check("H2 and SCRATCH outranks the pocket check in the " +
        "reported reason",
        res.foulReason === FOUL_REASON.SCRATCH,
        `reason=${res.foulReason}`);
}

// ============================================================
section("I/J. the call touches nothing else");
// ============================================================

{
    // I. A call present on an ordinary object-ball shot.
    const rules = new GameRules({ callShots: false });

    playShot(rules, { firstContact: 1, rail: true });

    const res = playShot(rules, {
        firstContact: 1, potted: [[1, 2]], call: 5
    });

    check("I1 a call does not affect group assignment",
        res.assignedGroup === GROUP.SOLIDS,
        String(res.assignedGroup));

    check("I2 nor legality or the turn",
        res.legal === true && res.foul === false &&
        res.continuesTurn === true,
        `legal=${res.legal} continues=${res.continuesTurn}`);

    check("I3 nor the potted list",
        JSON.stringify(res.pocketedBalls) === JSON.stringify([1]),
        JSON.stringify(res.pocketedBalls));

    check("I4 the call is still carried on the result",
        res.calledPocket === 5, String(res.calledPocket));
}

{
    // J. Phase 1's per-ball map survives, and is the source the
    //    rule reads.
    const res = playShot(clearedGame(), {
        firstContact: EIGHT_BALL,
        potted: [[3, 1], [EIGHT_BALL, 4]],
        call: 4
    });

    check("J1 the actual 8 pocket is still in the per-ball map",
        res.pocketedIn[EIGHT_BALL] === 4,
        JSON.stringify(res.pocketedIn));

    check("J2 alongside the other ball's own pocket",
        res.pocketedIn[3] === 1,
        JSON.stringify(res.pocketedIn));

    check("J3 and pocketedBalls is unchanged in meaning",
        res.pocketedBalls.includes(3) &&
        res.pocketedBalls.includes(EIGHT_BALL),
        JSON.stringify(res.pocketedBalls));

    check("J4 a matched call still WINS when another ball drops " +
        "in the same shot",
        res.winner === 2 && res.legal === true,
        `winner=${res.winner}`);
}

// ============================================================
section("K. GameRules does not repair a malformed call");
// ============================================================
//
// Rejecting bad input is the SERVER's job, in Phase 3. What must
// never happen is a rules layer that quietly turns "3" or 3.5 or
// 7 into a valid call - that would make the server's rejection
// cosmetic, and would hand a win to a malformed payload.

{
    const malformed = [
        ["K1 a numeric string", "3"],
        ["K2 a float", 3.5],
        ["K3 an out-of-range index", 7],
        ["K4 a negative index", -1],
        ["K5 NaN", NaN],
        ["K6 Infinity", Infinity],
        ["K7 a boolean", true],
        ["K8 an object", { pocket: 3 }],
        ["K9 an array", [3]]
    ];

    for (const [label, value] of malformed) {

        const res = playShot(clearedGame(), {
            firstContact: EIGHT_BALL,
            potted: [[EIGHT_BALL, 3]],
            call: value
        });

        check(`${label} never wins`,
            res.winner === 1 && res.legal === false,
            `winner=${res.winner} call=${JSON.stringify(value)}`);

    }

    // And the raw value is stored, not normalised into something
    // that could later be mistaken for a real call.
    const res = playShot(clearedGame(), {
        firstContact: EIGHT_BALL,
        potted: [[EIGHT_BALL, 3]],
        call: "3"
    });

    check("K10 the malformed value is stored verbatim, " +
        "not coerced to 3",
        res.calledPocket === "3" && res.calledPocket !== 3,
        JSON.stringify(res.calledPocket));
}

{
    // The mirror case: a well-formed call but an UNKNOWN actual
    // pocket. Cannot be demonstrated correct, so it cannot win.
    const res = playShot(clearedGame(), {
        firstContact: EIGHT_BALL,
        potted: [EIGHT_BALL],
        call: 3
    });

    check("K11 an unknown actual pocket cannot produce a win",
        res.winner === 1 && res.legal === false,
        `winner=${res.winner} ` +
        `pocketedIn=${JSON.stringify(res.pocketedIn)}`);
}

// ============================================================
section("L. the first ball struck decides too");
// ============================================================
//
// A potted 8 never reaches _detectFouls, so the foul in how the
// shot was PLAYED has to be answered by _resolveEightBall. It
// used not to be: cleared group, opponent's ball first, 8 in the
// called pocket was a WIN. Precedence mirrors _detectFouls, with
// the called pocket last: SCRATCH > CUE_BALL_OFF_TABLE >
// NO_CONTACT > EIGHT_BALL_EARLY > WRONG_BALL >
// EIGHT_BALL_WRONG_POCKET. Player 2 in clearedGame() is on
// SOLIDS, so 9 is an opponent's ball.

{
    const res = playShot(clearedGame(), {
        firstContact: 9, potted: [[EIGHT_BALL, 3]], call: 3
    });

    check("L1 an opponent's ball first, then the 8 in the " +
        "CALLED pocket, LOSES",
        res.gameOver === true && res.winner === 1,
        `winner=${res.winner}`);

    check("L2 reported as WRONG_BALL, foul and not legal",
        res.legal === false && res.foul === true &&
        res.foulReason === FOUL_REASON.WRONG_BALL,
        `reason=${res.foulReason}`);
}

{
    const res = playShot(clearedGame(), {
        potted: [[EIGHT_BALL, 3]], call: 3
    });

    check("L3 no contact at all, then the 8 in the called " +
        "pocket, LOSES as NO_CONTACT",
        res.gameOver === true && res.winner === 1 &&
        res.legal === false &&
        res.foulReason === FOUL_REASON.NO_CONTACT,
        `winner=${res.winner} reason=${res.foulReason}`);
}

{
    // Scratch keeps its precedence over the wrong ball.
    const res = playShot(clearedGame(), {
        firstContact: 9,
        potted: [[EIGHT_BALL, 3]],
        call: 3,
        scratch: true
    });

    check("L4 a scratch outranks the wrong ball in the " +
        "reported reason",
        res.winner === 1 &&
        res.foulReason === FOUL_REASON.SCRATCH,
        `reason=${res.foulReason}`);
}

{
    // And the wrong ball outranks the wrong pocket: how the
    // shot was played is judged before where the 8 went.
    const res = playShot(clearedGame(), {
        firstContact: 9, potted: [[EIGHT_BALL, 3]], call: 5
    });

    check("L5 the wrong ball outranks the wrong pocket",
        res.winner === 1 &&
        res.foulReason === FOUL_REASON.WRONG_BALL,
        `reason=${res.foulReason}`);
}

{
    // No contact outranks an early 8, as in _detectFouls.
    const rules = new GameRules({ callShots: false });

    playShot(rules, { firstContact: 1, rail: true });

    const res = playShot(rules, {
        potted: [[EIGHT_BALL, 3]], call: 3
    });

    check("L6 no contact outranks EIGHT_BALL_EARLY",
        res.gameOver === true && res.legal === false &&
        res.foulReason === FOUL_REASON.NO_CONTACT,
        `reason=${res.foulReason}`);
}

{
    // An early 8 keeps its precedence over the wrong ball, as
    // it always has: the group was not clear, so the 8 was not
    // the player's to pot whoever was struck first.
    const rules = new GameRules({ callShots: false });

    playShot(rules, { firstContact: 1, rail: true });
    playShot(rules, { firstContact: 2, potted: [[2, 0]] });

    const res = playShot(rules, {
        firstContact: 9, potted: [[EIGHT_BALL, 3]], call: 3
    });

    check("L7 an early 8 outranks the wrong ball",
        res.gameOver === true && res.winner === 1 &&
        res.foulReason === FOUL_REASON.EIGHT_BALL_EARLY,
        `winner=${res.winner} reason=${res.foulReason}`);
}

real.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
