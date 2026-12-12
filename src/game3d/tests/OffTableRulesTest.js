// ============================================================
// OFF TABLE RULES TEST - CP34B
// ============================================================
//
// A ball can leave the playing area. Until now nothing noticed:
// the ball sat outside the rails, still counted as in play, and no
// shot could ever reach it again.
//
// This suite covers the whole rule in three layers:
//
//   1. the predicate      - where the boundary is
//   2. the detector       - what it will and will not report
//   3. the rules          - what a report means
//
// ---- THE ASSERTIONS THAT MATTER MOST ----
//
// Two of these are worth more than the rest, because they are the
// ones a plausible implementation gets wrong:
//
//   C3  a SCRATCHED cue ball is parked at (1000, 1000) by
//       PocketController and left there until the shot completes.
//       Three of the four exclusions do not cover that window, so
//       a detector written to the obvious spec reports every
//       scratch in the game as the cue ball leaving the table.
//
//   F3  an object ball off the table must NOT overturn a correct
//       called-pocket 8. The cue ball off the table must. They are
//       separate fields for exactly this reason, and a single
//       merged "something went off" list would fail one of the two
//       whichever way it was wired.
//
// Run: node src/game3d/tests/OffTableRulesTest.js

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

import OffTableController, {
    isOutOfBounds,
    LIMIT_X,
    LIMIT_Z
} from "../gameplay/OffTableController.js";

import { TABLE } from "../table/PoolTable.js";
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

function section(title) {
    console.log(`\n--- ${title} ---`);
}

// ------------------------------------------------------------
// Doubles
// ------------------------------------------------------------
//
// The detector needs a rack and a pocket controller, and asks each
// of them a very small number of questions. Faking those questions
// keeps this suite free of Rapier - the REAL physics path is
// covered by the simulation section of AuthoritativeRulesTest,
// which is where a fake would be worthless.

function fakeBall(number, x, z, isCueBall = false) {
    return {
        number,
        isCueBall,
        body: {
            translation: () => ({ x, y: BALL_RADIUS, z })
        },
        move(nx, nz) {
            this.body.translation = () => ({
                x: nx, y: BALL_RADIUS, z: nz
            });
        }
    };
}

function fakePockets(over = {}) {
    return {
        pocketedSet: new Set(),
        animatingSet: new Set(),
        cueBallScratched: false,
        isPocketed(b) { return this.pocketedSet.has(b); },
        isAnimating(b) { return this.animatingSet.has(b); },
        ...over
    };
}

function makeDetector(balls, pockets = fakePockets()) {

    const rack = { balls };

    const controller = new OffTableController(rack, pockets);

    controller.reported = [];

    controller.onOffTable = (e) => controller.reported.push(e);

    return controller;

}

/** Plays one shot through the public rules API. */
function playShot(rules, shot = {}) {

    const {
        firstContact = null,
        potted = [],
        scratch = false,
        rail = false,
        offTable = [],
        cueOffTable = false,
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

    for (const n of offTable) {
        rules.recordOffTable(n, false);
    }

    if (cueOffTable) {
        rules.recordOffTable(0, true);
    }

    return rules.evaluate();

}

/** Gets to a state where seat 2 has cleared SOLIDS. */
function clearedGame() {

    const rules = new GameRules({ callShots: false });

    playShot(rules, { firstContact: 1, rail: true });        // break
    playShot(rules, { firstContact: 1, potted: [1], rail: true });

    for (const n of [2, 3, 4, 5, 6, 7]) {
        playShot(rules, { firstContact: n, potted: [n], rail: true });
    }

    return rules;

}

console.log("\nOFF TABLE RULES (CP34B)");

// ============================================================
section("A. the boundary");
// ============================================================
{
    const halfWidth = TABLE.PLAY_WIDTH / 2;
    const halfLength = TABLE.PLAY_LENGTH / 2;

    check("A0 the limits are the play area plus one ball radius",
        LIMIT_X === halfWidth + BALL_RADIUS &&
        LIMIT_Z === halfLength + BALL_RADIUS,
        `x=${LIMIT_X} z=${LIMIT_Z}`);

    check("A1 the table centre is in bounds",
        isOutOfBounds(0, 0) === false);

    check(
        "A2 EXACTLY on the limit is NOT out - a ball resting on " +
        "a cushion has its centre on the boundary",
        isOutOfBounds(LIMIT_X, 0) === false &&
        isOutOfBounds(0, LIMIT_Z) === false);

    check("A3 just beyond +X is out",
        isOutOfBounds(LIMIT_X + 1e-9, 0) === true);

    check("A4 just beyond -X is out",
        isOutOfBounds(-LIMIT_X - 1e-9, 0) === true);

    check("A5 just beyond +Z is out",
        isOutOfBounds(0, LIMIT_Z + 1e-9) === true);

    check("A6 just beyond -Z is out",
        isOutOfBounds(0, -LIMIT_Z - 1e-9) === true);

    check("A7 a ball against a cushion is still in play",
        isOutOfBounds(halfWidth - BALL_RADIUS, 0) === false &&
        isOutOfBounds(0, halfLength - BALL_RADIUS) === false);

    check("A8 the parked scratch position is out by the predicate",
        isOutOfBounds(1000, 1000) === true,
        "which is why the detector needs the scratch exclusion");
}

// ============================================================
section("B. detection");
// ============================================================
{
    const inPlay = fakeBall(1, 0, 0);
    const escaped = fakeBall(2, LIMIT_X + 0.5, 0);

    const d = makeDetector([inPlay, escaped]);

    d.detect();

    check("B1 the escaped ball is latched",
        d.isOffTable(escaped) === true);

    check("B2 the in-play ball is not",
        d.isOffTable(inPlay) === false);

    check("B3 it was reported once",
        d.reported.length === 1 &&
        d.reported[0].number === 2 &&
        d.reported[0].isCueBall === false,
        JSON.stringify(d.reported));

    check("B4 hasAny reflects it",
        d.hasAny() === true);
}

{
    // All four directions, through the detector rather than the
    // bare predicate.
    const cases = [
        ["B5 +X", LIMIT_X + 0.5, 0],
        ["B6 -X", -LIMIT_X - 0.5, 0],
        ["B7 +Z", 0, LIMIT_Z + 0.5],
        ["B8 -Z", 0, -LIMIT_Z - 0.5]
    ];

    for (const [name, x, z] of cases) {

        const ball = fakeBall(3, x, z);
        const d = makeDetector([ball]);

        d.detect();

        check(`${name} escape is detected`, d.isOffTable(ball));

    }
}

// ============================================================
section("C. what is NOT off the table");
// ============================================================
{
    // A potted object ball. Its body is gone in production; here
    // the pocketed set is what excludes it.
    const potted = fakeBall(4, 3000, 3000);
    const pockets = fakePockets();
    const d = makeDetector([potted], pockets);

    pockets.pocketedSet.add(potted);

    d.detect();

    check("C1 a POCKETED ball is not off the table",
        d.isOffTable(potted) === false && d.hasAny() === false);
}

{
    // Mid-drop. The pocket sensors sit outside the play area, so a
    // dropping ball is legitimately past the bounds.
    const dropping = fakeBall(5, 0, LIMIT_Z + 0.2);
    const pockets = fakePockets();
    const d = makeDetector([dropping], pockets);

    pockets.animatingSet.add(dropping);

    d.detect();

    check("C2 a ball MID-DROP is not off the table",
        d.isOffTable(dropping) === false);
}

{
    // ---- THE ONE THAT BITES ----
    //
    // PocketController parks a scratched cue ball at (1000, 1000)
    // and, when the drop animation ends, removes it from
    // `animating` WITHOUT adding it to `pocketed` - it is the cue
    // ball, and it comes back. So for the rest of the shot it is a
    // thousand units off the table with a live body and neither of
    // the two exclusions above covering it.
    const cue = fakeBall(0, 1000, 1000, true);
    const other = fakeBall(6, 0, 0);

    const pockets = fakePockets();
    const d = makeDetector([cue, other], pockets);

    // Exactly the production state: scratched, animation finished.
    pockets.cueBallScratched = true;

    d.detect();

    check(
        "C3 a SCRATCHED cue ball parked at (1000,1000) is NOT " +
        "off the table, even once its drop has finished",
        d.isOffTable(cue) === false &&
        d.cueBallOffTable === false &&
        d.hasAny() === false,
        `reported=${JSON.stringify(d.reported)}`);
}

{
    // The mirror: the SAME position with no scratch IS an escape.
    // Without this, C3 could pass by never detecting anything.
    const cue = fakeBall(0, 1000, 1000, true);

    const pockets = fakePockets();
    const d = makeDetector([cue], pockets);

    pockets.cueBallScratched = false;

    d.detect();

    check(
        "C3b the same cue ball with NO scratch IS off the table",
        d.isOffTable(cue) === true &&
        d.cueBallOffTable === true);
}

{
    const noBody = fakeBall(7, 5000, 5000);
    noBody.body = null;

    const d = makeDetector([noBody]);

    d.detect();

    check("C4 a ball with no body is skipped",
        d.hasAny() === false);
}

// ============================================================
section("D. latching");
// ============================================================
{
    const ball = fakeBall(8, LIMIT_X + 0.5, 0);
    const d = makeDetector([ball]);

    d.detect();

    check("D1 detected on the way out", d.isOffTable(ball));

    // Knocked back onto the table by another ball.
    ball.move(0, 0);

    d.detect();

    check(
        "D2 STAYS recorded after returning in bounds - the foul " +
        "was committed when it left",
        d.isOffTable(ball) === true);

    check("D3 and was still only reported once",
        d.reported.length === 1,
        `reports=${d.reported.length}`);
}

{
    const ball = fakeBall(9, LIMIT_X + 0.5, 0);
    const d = makeDetector([ball]);

    for (let i = 0; i < 50; i += 1) {
        d.detect();
    }

    check("D4 fifty substeps still report once",
        d.reported.length === 1,
        `reports=${d.reported.length}`);

    check("D5 and the number appears once",
        JSON.stringify(d.objectBallNumbers()) === "[9]");
}

{
    const d = makeDetector([fakeBall(10, LIMIT_X + 1, 0)]);

    d.detect();
    check("D6 latched before beginShot", d.hasAny() === true);

    d.beginShot();

    check("D7 beginShot clears the latch",
        d.hasAny() === false && d.cueBallOffTable === false);
}

{
    // Ordering, so two balls out at once restore deterministically.
    const d = makeDetector([
        fakeBall(11, LIMIT_X + 1, 0),
        fakeBall(3, LIMIT_X + 1, 0),
        fakeBall(7, LIMIT_X + 1, 0)
    ]);

    d.detect();

    check("D8 object ball numbers come back ascending",
        JSON.stringify(d.objectBallNumbers()) === "[3,7,11]",
        JSON.stringify(d.objectBallNumbers()));
}

{
    // The cue ball is never an "object ball number".
    const d = makeDetector([
        fakeBall(0, LIMIT_X + 1, 0, true),
        fakeBall(5, LIMIT_X + 1, 0)
    ]);

    d.detect();

    check("D9 the cue ball is kept out of the object list",
        JSON.stringify(d.objectBallNumbers()) === "[5]" &&
        d.cueBallOffTable === true);

    check("D10 but is included in balls() for restoration",
        d.balls().length === 2);
}

// ============================================================
section("E. the rules");
// ============================================================
{
    const rules = clearedGame();

    // Reset to an ordinary mid-game position: seat 2 on SOLIDS
    // cleared is not what these need.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 1, potted: [1], rail: true });

    const before = r.currentPlayerId;

    const res = playShot(r, {
        firstContact: 2, rail: true, cueOffTable: true
    });

    check("E1 the cue ball off the table is a foul",
        res.foul === true);

    check("E2 reported as CUE_BALL_OFF_TABLE",
        res.foulReason === FOUL_REASON.CUE_BALL_OFF_TABLE,
        `reason=${res.foulReason}`);

    check("E3 the turn passes",
        r.currentPlayerId !== before);

    check("E4 with ball in hand to the opponent",
        r.ballInHand === true &&
        r.state === GAME_STATE.BALL_IN_HAND);

    check("E5 and it is recorded on the result",
        res.cueBallOffTable === true);

    check("E6 the object list stays empty",
        res.offTableBalls.length === 0);

    void rules;
}

{
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 1, potted: [1], rail: true });

    const before = r.currentPlayerId;

    const res = playShot(r, {
        firstContact: 2, rail: true, offTable: [9]
    });

    check("E7 an object ball off the table is a foul",
        res.foul === true);

    check("E8 reported as OBJECT_BALL_OFF_TABLE",
        res.foulReason === FOUL_REASON.OBJECT_BALL_OFF_TABLE,
        `reason=${res.foulReason}`);

    check("E9 the turn passes with ball in hand",
        r.currentPlayerId !== before && r.ballInHand === true);

    check("E10 the ball number is on the result",
        JSON.stringify(res.offTableBalls) === "[9]");
}

{
    // Several at once: ONE foul, all recorded.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 1, potted: [1], rail: true });

    const res = playShot(r, {
        firstContact: 2, rail: true, offTable: [9, 10, 11]
    });

    check("E11 three balls off the table is still ONE foul",
        res.foul === true &&
        res.foulReason === FOUL_REASON.OBJECT_BALL_OFF_TABLE);

    check("E12 all three are recorded",
        JSON.stringify(res.offTableBalls) === "[9,10,11]");

    check("E13 and there is one ball-in-hand, not three",
        r.ballInHand === true);
}

{
    // Idempotent, even if a caller reports twice.
    const r = new GameRules({ callShots: false });

    r.beginShot();
    r.recordOffTable(9, false);
    r.recordOffTable(9, false);
    r.recordOffTable(9, false);

    check("E14 a repeated ball is recorded once",
        JSON.stringify(r.currentShot.offTableBalls) === "[9]");

    r.recordOffTable(0, true);
    r.recordOffTable(0, true);

    check("E15 the cue ball flag does not accumulate",
        r.currentShot.cueBallOffTable === true &&
        r.currentShot.offTableBalls.length === 1);
}

{
    const r = new GameRules({ callShots: false });

    check("E16 recording with no shot open is a no-op",
        (() => {
            r.recordOffTable(9, false);
            return r.currentShot === null;
        })());
}

// ============================================================
section("F. precedence");
// ============================================================
{
    // SCRATCH beats CUE_BALL_OFF_TABLE.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 1, potted: [1], rail: true });

    const res = playShot(r, {
        firstContact: 2, rail: true,
        scratch: true, cueOffTable: true
    });

    check("F1 scratch outranks cue-ball-off-table",
        res.foulReason === FOUL_REASON.SCRATCH,
        `reason=${res.foulReason}`);
}

{
    // CUE_BALL_OFF_TABLE beats NO_CONTACT.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });

    const res = playShot(r, {
        firstContact: null, cueOffTable: true
    });

    check("F2 cue-ball-off-table outranks no-contact",
        res.foulReason === FOUL_REASON.CUE_BALL_OFF_TABLE,
        `reason=${res.foulReason}`);
}

{
    // WRONG_BALL beats OBJECT_BALL_OFF_TABLE.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 1, potted: [1], rail: true });

    // Seat 2 is SOLIDS, so hitting a stripe first is WRONG_BALL.
    const res = playShot(r, {
        firstContact: 11, rail: true, offTable: [12]
    });

    check("F3 wrong-ball outranks object-ball-off-table",
        res.foulReason === FOUL_REASON.WRONG_BALL,
        `reason=${res.foulReason}`);

    check("F3b but the ball is still recorded as off the table",
        JSON.stringify(res.offTableBalls) === "[12]");
}

{
    // OBJECT_BALL_OFF_TABLE beats OTHER.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 1, potted: [1], rail: true });

    // No pot and no rail would normally be OTHER.
    const res = playShot(r, {
        firstContact: 2, rail: false, offTable: [9]
    });

    check("F4 object-ball-off-table outranks OTHER",
        res.foulReason === FOUL_REASON.OBJECT_BALL_OFF_TABLE,
        `reason=${res.foulReason}`);
}

{
    // And with nothing else wrong it is still the foul.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 1, potted: [1], rail: true });

    const res = playShot(r, {
        firstContact: 2, potted: [2], rail: true, offTable: [9]
    });

    check(
        "F5 a shot that would otherwise be legal is fouled by an " +
        "off-table ball",
        res.foul === true &&
        res.foulReason === FOUL_REASON.OBJECT_BALL_OFF_TABLE &&
        res.continuesTurn === false,
        `reason=${res.foulReason}`);
}

// ============================================================
section("G. the 8 ball");
// ============================================================
{
    // Baseline: cleared group, correct call, nothing off = WIN.
    const r = clearedGame();

    const res = playShot(r, {
        firstContact: EIGHT_BALL, potted: [EIGHT_BALL],
        call: 4, pocket: 4, rail: true
    });

    check("G1 cleared group + correct call = WIN",
        res.gameOver === true &&
        res.foul === false &&
        res.winner === 2,
        `winner=${res.winner} foul=${res.foul}`);
}

{
    // ---- CUE BALL OFF THE TABLE LOSES IT ----
    const r = clearedGame();

    const res = playShot(r, {
        firstContact: EIGHT_BALL, potted: [EIGHT_BALL],
        call: 4, pocket: 4, rail: true,
        cueOffTable: true
    });

    check(
        "G2 the SAME shot with the cue ball off the table LOSES",
        res.gameOver === true &&
        res.foul === true &&
        res.winner === 1,
        `winner=${res.winner}`);

    check("G3 reported as CUE_BALL_OFF_TABLE",
        res.foulReason === FOUL_REASON.CUE_BALL_OFF_TABLE,
        `reason=${res.foulReason}`);

    check("G4 and it is not legal",
        res.legal === false);
}

{
    // ---- AN OBJECT BALL OFF THE TABLE DOES NOT ----
    const r = clearedGame();

    const res = playShot(r, {
        firstContact: EIGHT_BALL, potted: [EIGHT_BALL],
        call: 4, pocket: 4, rail: true,
        offTable: [9, 10]
    });

    check(
        "G5 the same shot with OBJECT balls off the table still " +
        "WINS - the 8 went where it was called",
        res.gameOver === true &&
        res.foul === false &&
        res.winner === 2,
        `winner=${res.winner} foul=${res.foul} ` +
        `reason=${res.foulReason}`);

    check("G6 the escaped balls are still recorded",
        JSON.stringify(res.offTableBalls) === "[9,10]");
}

{
    // Wrong pocket still loses, off-table or not.
    const r = clearedGame();

    const res = playShot(r, {
        firstContact: EIGHT_BALL, potted: [EIGHT_BALL],
        call: 2, pocket: 5, rail: true,
        offTable: [9]
    });

    check("G7 a wrong-pocket 8 still loses",
        res.gameOver === true &&
        res.foulReason === FOUL_REASON.EIGHT_BALL_WRONG_POCKET,
        `reason=${res.foulReason}`);
}

{
    // Early 8 still loses.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });

    const res = playShot(r, {
        firstContact: EIGHT_BALL, potted: [EIGHT_BALL],
        rail: true, offTable: [9]
    });

    check("G8 an early 8 still loses",
        res.gameOver === true &&
        res.foulReason === FOUL_REASON.EIGHT_BALL_EARLY,
        `reason=${res.foulReason}`);
}

{
    // Cue off table beats "too early" in the reported reason,
    // because losing the cue ball is the higher-ranked fault.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });

    const res = playShot(r, {
        firstContact: EIGHT_BALL, potted: [EIGHT_BALL],
        rail: true, cueOffTable: true
    });

    check("G9 cue-off-table outranks EIGHT_BALL_EARLY",
        res.gameOver === true &&
        res.foulReason === FOUL_REASON.CUE_BALL_OFF_TABLE,
        `reason=${res.foulReason}`);
}

// ============================================================
section("H. CP34A is untouched");
// ============================================================
{
    // The 8 on the break still re-racks, with balls off the table.
    const r = new GameRules({ callShots: false });

    const res = playShot(r, {
        firstContact: 1, potted: [EIGHT_BALL], rail: true,
        offTable: [9]
    });

    check("H1 the 8 on the break still re-racks",
        res.rerack === true &&
        res.gameOver === false &&
        res.winner === null);

    check("H2 the off-table ball does not foul a re-rack",
        res.foul === false,
        `reason=${res.foulReason}`);

    check("H3 the table is still returned to a fresh break",
        r.state === GAME_STATE.BREAK &&
        r.openTable === true &&
        r.pottedBalls.length === 0);

    check("H4 nobody gets ball in hand",
        r.ballInHand === false);
}

{
    // Cue ball off the table on the break is absorbed too - the
    // break absorbs the whole shot, and a fresh rack has no
    // coherent ball-in-hand.
    const r = new GameRules({ callShots: false });

    const res = playShot(r, {
        firstContact: 1, potted: [EIGHT_BALL], rail: true,
        cueOffTable: true
    });

    check("H5 8 + cue off table on the break still re-racks",
        res.rerack === true && res.gameOver === false);

    check("H6 with no foul and no ball in hand",
        res.foul === false && r.ballInHand === false);

    check("H7 the record still says the cue ball went off",
        res.cueBallOffTable === true);
}

// ============================================================
section("I. a fresh list every shot");
// ============================================================
{
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });

    const first = playShot(r, {
        firstContact: 1, rail: true, offTable: [9]
    });

    const second = playShot(r, { firstContact: 1, rail: true });

    check("I1 the first shot recorded the escape",
        JSON.stringify(first.offTableBalls) === "[9]");

    check("I2 the NEXT shot starts empty",
        second.offTableBalls.length === 0,
        JSON.stringify(second.offTableBalls));

    check("I3 and is not fouled by the previous shot",
        second.foulReason !== FOUL_REASON.OBJECT_BALL_OFF_TABLE,
        `reason=${second.foulReason}`);

    check("I4 the two results are distinct objects",
        first !== second &&
        first.offTableBalls !== second.offTableBalls);
}

{
    const r = new GameRules({ callShots: false });

    r.beginShot();

    check("I5 a fresh shot record starts clean",
        r.currentShot.cueBallOffTable === false &&
        Array.isArray(r.currentShot.offTableBalls) &&
        r.currentShot.offTableBalls.length === 0);
}

void GROUP;

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
