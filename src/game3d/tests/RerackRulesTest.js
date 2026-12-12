// ============================================================
// RE-RACK RULES TEST - CP34A
// ============================================================
//
// The 8 potted on the break re-racks. It is not a win and not a
// loss.
//
// Until CP34A it was a LOSS: _resolveEightBall found no group,
// concluded the shot was too early, set gameOver and a winner, and
// the server settled the money on it. That behaviour was pinned by
// GameRulesCharacterizationTest 6.15, which is rewritten alongside
// this file - deliberately, as a decided product change rather
// than a test bending to new code.
//
// ---- WHAT THIS SUITE HAS TO PROVE ----
//
// Two things, and they pull in opposite directions:
//
//   1. the re-rack really resets the table
//   2. it resets NOTHING ELSE
//
// (2) is the harder half and most of the assertions serve it. The
// obvious implementation - call reset() - passes every test of (1)
// and fails (2) in three separate ways, each of which is a real
// bug: it hands the break to seat 1 whoever broke, it erases the
// shot count, and it nulls lastResult, which is the field
// ServerPoolSimulation watches BY IDENTITY to decide a shot has
// settled. That last one does not produce a wrong answer; it
// produces a shot that never resolves at all.
//
// Section G exists for exactly that mutation, and is the reason
// this suite asserts on lastResult identity rather than just on
// lastResult being truthy.
//
// Run: node src/game3d/tests/RerackRulesTest.js

// ---- CALL-SHOT IS OFF IN THIS FILE (2026-12-08) ----
// These checks pin the rules as they were before every shot had to
// name its pocket, and they build their rules with
// { callShots: false } so they keep proving exactly that. The game
// itself runs with call-shot ON; CallShotRulesTest covers it.

import GameRules from "../game/GameRules.js";

import {
    GAME_STATE,
    GROUP,
    FOUL_REASON,
    EIGHT_BALL
} from "../game/GameState.js";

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

function section(title) {
    console.log(`\n--- ${title} ---`);
}

/**
 * Plays one shot through the public API. Same shape as the
 * characterization suite's helper, so a scenario can be moved
 * between the two files unchanged.
 */
function playShot(rules, shot = {}) {

    const {
        firstContact = null,
        potted = [],
        scratch = false,
        rail = false,
        call,
        pocket
    } = shot;

    rules.beginShot(
        call === undefined ? {} : { calledPocket: call });

    if (firstContact !== null) {
        rules.recordFirstContact(firstContact);
    }

    if (rail) {
        rules.recordRailContact();
    }

    for (const n of potted) {
        rules.recordPocketed(n, false, pocket);
    }

    if (scratch) {
        rules.recordPocketed(0, true);
    }

    return rules.evaluate();

}

/** The 8 down on the opening shot of a fresh game. */
function eightOnBreak(extra = {}) {

    const rules = new GameRules({ callShots: false });

    const result = playShot(rules, {
        firstContact: 1,
        potted: [EIGHT_BALL],
        rail: true,
        ...extra
    });

    return { rules, result };

}

console.log("\nRE-RACK RULES (CP34A)");

// ============================================================
section("A. the verdict: not a win, not a loss");
// ============================================================
{
    const { result } = eightOnBreak();

    check("A1 the 8 on the break sets rerack",
        result.rerack === true,
        `rerack=${result.rerack}`);

    check("A2 gameOver stays FALSE",
        result.gameOver === false,
        `gameOver=${result.gameOver}`);

    check("A3 there is no winner",
        result.winner === null,
        `winner=${result.winner}`);

    check("A4 it is not a foul",
        result.foul === false,
        `foul=${result.foul}`);

    check("A5 and no foul reason is invented",
        result.foulReason === null,
        `reason=${result.foulReason}`);

    check("A6 the shot is legal",
        result.legal === true);

    check(
        "A7 continuesTurn stays false - the same player shoots " +
        "again, but not because they potted their own ball",
        result.continuesTurn === false);

    check("A8 no group was assigned by the shot",
        result.assignedGroup === null,
        `assigned=${result.assignedGroup}`);

    check(
        "A9 the RECORD still says the 8 was potted - the verdict " +
        "absorbs the shot, it does not rewrite what happened",
        result.pocketedBalls.includes(EIGHT_BALL));
}

// ============================================================
section("B. the instance: the table is fresh");
// ============================================================
{
    const { rules } = eightOnBreak();

    check("B1 cumulative pottedBalls is cleared",
        rules.pottedBalls.length === 0,
        `potted=${JSON.stringify(rules.pottedBalls)}`);

    check("B2 both players are back to GROUP.NONE",
        rules.players[0].group === GROUP.NONE &&
        rules.players[1].group === GROUP.NONE,
        `p1=${rules.players[0].group} p2=${rules.players[1].group}`);

    check("B3 the table is open again",
        rules.openTable === true);

    check("B4 nobody has ball in hand",
        rules.ballInHand === false);

    check("B5 the instance is not over",
        rules.gameOver === false);

    check("B6 and has no winner",
        rules.winner === null);

    check("B7 the state machine is back at BREAK",
        rules.state === GAME_STATE.BREAK,
        `state=${rules.state}`);

    check("B8 no shot is left open",
        rules.currentShot === null);
}

// ============================================================
section("C. what the re-rack must NOT reset");
// ============================================================
//
// Every assertion here fails if rerack() is replaced by reset().
{
    const { rules, result } = eightOnBreak();

    check("C1 the shot counted",
        rules.shotCount === 1,
        `shotCount=${rules.shotCount}`);

    check("C2 lastResult is still a real result",
        rules.lastResult !== null &&
        typeof rules.lastResult === "object");

    check(
        "C3 and is the SAME OBJECT the shot returned - the " +
        "identity ServerPoolSimulation settles on",
        rules.lastResult === result);

    check("C4 lastResult still says rerack",
        rules.lastResult.rerack === true);

    check("C5 the breaker is unchanged",
        rules.currentPlayerId === 1,
        `current=${rules.currentPlayerId}`);
}

{
    // The mirror image, so C5 cannot pass just because seat 1 is
    // the default. Seat 2 is put on strike and must KEEP the
    // break - which is precisely what reset() would take away.
    const rules = new GameRules({ callShots: false });

    // A legal miss hands the table to seat 2.
    playShot(rules, { firstContact: 1, rail: true });

    check("C6 seat 2 is on strike before the 8 drops",
        rules.currentPlayerId === 2,
        `current=${rules.currentPlayerId}`);

    // Force the next shot to be a break again, the way a re-rack
    // leaves the machine, so seat 2 is the breaker.
    rules.rerack();

    check("C6b and the state is BREAK, so this shot is a break",
        rules.state === GAME_STATE.BREAK);

    const result = playShot(rules, {
        firstContact: 1, potted: [EIGHT_BALL], rail: true
    });

    check("C7 the shot was flagged as a break",
        result.isBreak === true);

    check("C8 it re-racked",
        result.rerack === true);

    check(
        "C9 SEAT 2 STILL HAS THE BREAK - reset() would have " +
        "handed it to seat 1",
        rules.currentPlayerId === 2,
        `current=${rules.currentPlayerId}`);
}

// ============================================================
section("D. the re-break really is a break");
// ============================================================
{
    const { rules } = eightOnBreak();

    const second = rules.beginShot();

    check("D1 beginShot() succeeds after a re-rack",
        second !== null);

    check("D2 and the new shot is flagged isBreak",
        second.isBreak === true);

    check("D3 with the open table recorded on it",
        second.openTable === true);

    check("D4 the shooter is still seat 1",
        second.player === 1);
}

{
    // The consequence that matters: a break assigns no group, so
    // if the re-break were not flagged isBreak, potting a solid
    // would close the table a shot too early.
    const { rules } = eightOnBreak();

    const second = playShot(rules, {
        firstContact: 1, potted: [1], rail: true
    });

    check("D5 potting on the RE-break assigns no group",
        second.assignedGroup === null,
        `assigned=${second.assignedGroup}`);

    check("D6 and the table is still open",
        rules.openTable === true);

    check("D7 with both players ungrouped",
        rules.players[0].group === GROUP.NONE &&
        rules.players[1].group === GROUP.NONE);
}

// ============================================================
section("E. fouls on the break are absorbed");
// ============================================================
{
    // Decision 3: a scratch on the same shot is absorbed. There is
    // no coherent ball-in-hand on a rack that no longer exists.
    const { rules, result } = eightOnBreak({ scratch: true });

    check("E1 8 + scratch on the break still re-racks",
        result.rerack === true);

    check("E2 it is not a loss",
        result.gameOver === false && result.winner === null);

    check("E3 and not reported as a foul",
        result.foul === false &&
        result.foulReason !== FOUL_REASON.SCRATCH,
        `reason=${result.foulReason}`);

    check(
        "E4 the record still shows the scratch happened",
        result.cueBallScratch === true);

    check("E5 but nobody gets ball in hand",
        rules.ballInHand === false);
}

{
    // Decision 4: any non-scratch foul is absorbed too. No contact
    // at all is the strongest case - normally NO_CONTACT.
    const rules = new GameRules({ callShots: false });

    const result = playShot(rules, {
        firstContact: null, potted: [EIGHT_BALL]
    });

    check("E6 8 + no contact on the break still re-racks",
        result.rerack === true);

    check("E7 with no NO_CONTACT foul",
        result.foul === false,
        `reason=${result.foulReason}`);

    check("E8 and no ball in hand",
        rules.ballInHand === false);
}

{
    // No rail, nothing else potted - normally FOUL_REASON.OTHER.
    const rules = new GameRules({ callShots: false });

    const result = playShot(rules, {
        firstContact: 1, potted: [EIGHT_BALL], rail: false
    });

    check("E9 8 + no rail on the break still re-racks",
        result.rerack === true && result.foul === false);
}

// ============================================================
section("F. the ordinary 8-ball path is untouched");
// ============================================================
//
// The re-rack must apply to the BREAK and nothing else. If the
// branch were reached on any other shot, every 8-ball rule in
// CalledPocketRulesTest would become unreachable.
{
    // Not a break: the 8 potted with no group is still a LOSS.
    const rules = new GameRules({ callShots: false });

    playShot(rules, { firstContact: 1, rail: true });   // break

    const result = playShot(rules, {
        firstContact: 1, potted: [EIGHT_BALL], rail: true
    });

    check("F1 the 8 on a NON-break shot does not re-rack",
        result.rerack === false,
        `rerack=${result.rerack}`);

    check("F2 it still LOSES",
        result.gameOver === true && result.foul === true);

    check("F3 reported as EIGHT_BALL_EARLY",
        result.foulReason === FOUL_REASON.EIGHT_BALL_EARLY,
        `reason=${result.foulReason}`);

    check("F4 and the opponent wins",
        result.winner === 1,
        `winner=${result.winner}`);

    check("F5 the instance is over",
        rules.gameOver === true &&
        rules.state === GAME_STATE.GAME_OVER);
}

{
    // The full called-pocket path still decides a real 8-ball.
    const rules = new GameRules({ callShots: false });

    playShot(rules, { firstContact: 1, rail: true });   // break

    // Seat 2 takes SOLIDS and clears them.
    playShot(rules, { firstContact: 1, potted: [1], rail: true });

    for (const n of [2, 3, 4, 5, 6, 7]) {
        playShot(rules, { firstContact: n, potted: [n], rail: true });
    }

    check("F6 seat 2 has cleared SOLIDS",
        rules.isEightBallAvailable(rules.players[1]) === true,
        `group=${rules.players[1].group} ` +
        `potted=${JSON.stringify(rules.pottedBalls)}`);

    const wrong = playShot(rules, {
        firstContact: EIGHT_BALL,
        potted: [EIGHT_BALL],
        call: 2,
        pocket: 5,
        rail: true
    });

    check("F7 the 8 into the WRONG pocket does not re-rack",
        wrong.rerack === false);

    check("F8 it still loses on the wrong pocket",
        wrong.gameOver === true &&
        wrong.foulReason === FOUL_REASON.EIGHT_BALL_WRONG_POCKET,
        `reason=${wrong.foulReason}`);
}

{
    // And a correct call still WINS - the re-rack branch must not
    // be swallowing the win either.
    const rules = new GameRules({ callShots: false });

    playShot(rules, { firstContact: 1, rail: true });
    playShot(rules, { firstContact: 1, potted: [1], rail: true });

    for (const n of [2, 3, 4, 5, 6, 7]) {
        playShot(rules, { firstContact: n, potted: [n], rail: true });
    }

    const win = playShot(rules, {
        firstContact: EIGHT_BALL,
        potted: [EIGHT_BALL],
        call: 4,
        pocket: 4,
        rail: true
    });

    check("F9 a correctly called 8 still WINS",
        win.gameOver === true &&
        win.foul === false &&
        win.winner === 2,
        `winner=${win.winner} foul=${win.foul}`);

    check("F10 and does not re-rack",
        win.rerack === false);
}

// ============================================================
section("G. rerack() in isolation");
// ============================================================
//
// The method must be the SMALLER operation, not reset() renamed.
{
    const rules = new GameRules({ callShots: false });

    // Build up state that a reset would flatten.
    playShot(rules, { firstContact: 1, rail: true });
    playShot(rules, { firstContact: 1, potted: [1], rail: true });

    const before = {
        seat: rules.currentPlayerId,
        shots: rules.shotCount,
        last: rules.lastResult
    };

    check("G0 the setup produced state worth preserving",
        before.shots === 2 &&
        before.last !== null &&
        rules.pottedBalls.length === 1);

    rules.rerack();

    check("G1 pottedBalls cleared",
        rules.pottedBalls.length === 0);

    check("G2 groups cleared",
        rules.players[0].group === GROUP.NONE &&
        rules.players[1].group === GROUP.NONE);

    check("G3 openTable restored",
        rules.openTable === true);

    check("G4 state is BREAK",
        rules.state === GAME_STATE.BREAK);

    check("G5 currentPlayerId PRESERVED",
        rules.currentPlayerId === before.seat,
        `was=${before.seat} now=${rules.currentPlayerId}`);

    check("G6 shotCount PRESERVED",
        rules.shotCount === before.shots,
        `was=${before.shots} now=${rules.shotCount}`);

    check(
        "G7 lastResult PRESERVED, by identity - this is the " +
        "assertion that fails if rerack() becomes reset()",
        rules.lastResult === before.last,
        `last=${rules.lastResult}`);

    check("G8 gameOver still false and winner still null",
        rules.gameOver === false && rules.winner === null);
}

{
    // reset() and rerack() must be genuinely different methods.
    const a = new GameRules({ callShots: false });
    const b = new GameRules({ callShots: false });

    for (const r of [a, b]) {
        playShot(r, { firstContact: 1, rail: true });
        playShot(r, { firstContact: 1, potted: [1], rail: true });
    }

    a.reset();
    b.rerack();

    check(
        "G9 reset() clears lastResult where rerack() keeps it",
        a.lastResult === null && b.lastResult !== null);

    check(
        "G10 reset() zeroes shotCount where rerack() keeps it",
        a.shotCount === 0 && b.shotCount === 2,
        `reset=${a.shotCount} rerack=${b.shotCount}`);
}

// ============================================================
section("H. repeated re-racks");
// ============================================================
{
    const rules = new GameRules({ callShots: false });

    const results = [];

    for (let i = 0; i < 3; i += 1) {

        results.push(playShot(rules, {
            firstContact: 1, potted: [EIGHT_BALL], rail: true
        }));

    }

    check("H1 all three re-racked",
        results.every((r) => r.rerack === true));

    check("H2 none of them ended the match",
        results.every(
            (r) => r.gameOver === false && r.winner === null));

    check("H3 the instance is still playable",
        rules.gameOver === false &&
        rules.state === GAME_STATE.BREAK);

    check("H4 the table is still fresh",
        rules.pottedBalls.length === 0 &&
        rules.openTable === true);

    check("H5 all three shots counted",
        rules.shotCount === 3,
        `shotCount=${rules.shotCount}`);

    check("H6 the same player still has the break",
        rules.currentPlayerId === 1);

    check(
        "H7 each shot produced a DISTINCT result object, so the " +
        "simulation's identity check advances every time",
        results[0] !== results[1] &&
        results[1] !== results[2] &&
        rules.lastResult === results[2]);
}

{
    // A re-rack must not poison the game that follows it: after
    // re-racking, an ordinary game must still be winnable.
    const rules = new GameRules({ callShots: false });

    playShot(rules, {
        firstContact: 1, potted: [EIGHT_BALL], rail: true
    });

    // Re-break, legal miss, opponent takes over.
    playShot(rules, { firstContact: 1, rail: true });

    const assign = playShot(rules, {
        firstContact: 1, potted: [1], rail: true
    });

    check("H8 the shot after the re-break CAN assign a group",
        assign.assignedGroup === GROUP.SOLIDS,
        `assigned=${assign.assignedGroup}`);

    check("H9 and the table closes normally",
        rules.openTable === false);
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
