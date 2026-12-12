// ============================================================
// GAME RULES CHARACTERIZATION TEST - CHECKPOINT 11A
// ============================================================
//
// GameRules is 643 lines deciding fouls, groups, the 8 ball and
// every turn transition - and until now it had no direct test.
// The seven suites that mention it all use it incidentally.
//
// This suite exists to pin down what the code does TODAY, before
// any rule is added or changed. It is a characterization suite,
// not a specification: where current behaviour differs from what
// a rulebook would say, the test asserts CURRENT behaviour and
// says so in the assertion name. Nothing here should be "fixed"
// to match WPA/BCA/bar rules - that is a later, deliberate
// decision, and this file is the thing that will tell us what
// such a decision actually changes.
//
// Places where the current behaviour is likely to surprise are
// prefixed CURRENT: in the assertion name.
//
// Run: node src/game3d/tests/GameRulesCharacterizationTest.js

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
    EIGHT_BALL,
    ballsInGroup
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
 * Plays one shot through the public API.
 *
 * @param {GameRules} rules
 * @param {object} shot
 *   firstContact - ball number, or null for no contact
 *   potted       - object ball numbers, in DROP ORDER
 *   scratch      - cue ball pocketed
 *   rail         - any ball reached a cushion
 */
function playShot(rules, shot = {}) {

    const {
        firstContact = null,
        potted = [],
        scratch = false,
        rail = false,

        // ---- ADDED FOR CP31 ----
        //
        // `call` is the pocket the shooter nominated, `pocket` the
        // pocket every ball in `potted` actually went into. Both
        // default to absent, so every existing shot in this file
        // behaves exactly as it did: no call, no recorded pocket.
        //
        // Only the 8-ball resolution reads either, so the
        // characterization of every other rule is untouched.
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

    for (const n of potted) {
        rules.recordPocketed(n, false, pocket);
    }

    if (scratch) {
        rules.recordPocketed(0, true);
    }

    return rules.evaluate();

}

/**
 * Gets past the break into a normal, group-assigned game.
 * Returns rules with player 1 on SOLIDS and player 2 on STRIPES.
 */
function openedGame() {

    const rules = new GameRules({ callShots: false });

    // Break: legal, nothing potted, so the turn passes to P2.
    playShot(rules, { firstContact: 1, rail: true });

    // P2 pots a solid on an open table -> P2 takes SOLIDS.
    // Shoot again as P1 instead: reset and drive it explicitly.
    return rules;

}

console.log("\nGAME RULES - CHARACTERIZATION OF CURRENT BEHAVIOUR");

// ============================================================
section("1. initial state");
// ============================================================
{
    const r = new GameRules({ callShots: false });

    check("1.1 starts in GAME_STATE.BREAK",
        r.state === GAME_STATE.BREAK, `state=${r.state}`);

    check("1.2 player 1 shoots first",
        r.currentPlayerId === 1);

    check("1.3 the table is open",
        r.openTable === true);

    check("1.4 neither player has a group",
        r.players[0].group === GROUP.NONE &&
        r.players[1].group === GROUP.NONE);

    check("1.5 no ball in hand",
        r.ballInHand === false);

    check("1.6 not over, no winner",
        r.gameOver === false && r.winner === null);

    check("1.7 nothing potted",
        r.pottedBalls.length === 0);

    check("1.8 two players by default",
        r.players.length === 2);

    check("1.9 the 8 is not available with no group",
        r.isEightBallAvailable(r.getCurrentPlayer()) === false);
}

// ============================================================
section("2. the break");
// ============================================================
{
    const r = new GameRules({ callShots: false });
    const shot = r.beginShot();

    check("2.1 the first shot is flagged isBreak",
        shot.isBreak === true);

    check("2.2 and records the open table",
        shot.openTable === true);

    r.evaluate();

    check("2.3 CURRENT: state leaves BREAK after the first shot",
        r.state !== GAME_STATE.BREAK, `state=${r.state}`);

    const second = r.beginShot();

    check("2.4 so the second shot is NOT a break",
        second.isBreak === false);
}

{
    // Potting on the break.
    const r = new GameRules({ callShots: false });

    const res = playShot(r, { firstContact: 1, potted: [1, 2] });

    check("2.5 a break does NOT assign groups",
        r.players[0].group === GROUP.NONE &&
        r.players[1].group === GROUP.NONE);

    check("2.6 the table stays open after a break pot",
        r.openTable === true);

    check("2.7 potted balls are still recorded",
        r.pottedBalls.includes(1) && r.pottedBalls.includes(2));

    check("2.8 CURRENT: potting on the break continues the turn",
        res.continuesTurn === true && r.currentPlayerId === 1,
        `continuesTurn=${res.continuesTurn} ` +
        `current=${r.currentPlayerId}`);

    check("2.9 and the break was legal",
        res.foul === false && res.legal === true);
}

{
    // Break with no contact at all.
    const r = new GameRules({ callShots: false });
    const res = playShot(r, {});

    check("2.10 a break that hits nothing is NO_CONTACT",
        res.foul === true &&
        res.foulReason === FOUL_REASON.NO_CONTACT,
        `reason=${res.foulReason}`);

    check("2.11 which hands ball-in-hand to the opponent",
        r.ballInHand === true && r.currentPlayerId === 2);
}

{
    // Break scratch.
    const r = new GameRules({ callShots: false });

    const res = playShot(r, {
        firstContact: 1, potted: [3], scratch: true
    });

    check("2.12 a break scratch is a SCRATCH foul",
        res.foul === true &&
        res.foulReason === FOUL_REASON.SCRATCH);

    check("2.13 CURRENT: balls potted on a scratched break stay down",
        r.pottedBalls.includes(3));

    check("2.14 and the turn passes with ball in hand",
        r.currentPlayerId === 2 && r.ballInHand === true);
}

{
    // Break that contacts but drives nothing to a rail.
    const r = new GameRules({ callShots: false });

    const res = playShot(r, { firstContact: 1 });

    check("2.15 CURRENT: contact with no pot and no rail is a foul",
        res.foul === true);

    check("2.16 on the BREAK it is ILLEGAL_BREAK (WPA four-to-a-rail); " +
        "after the break a no-rail miss is OTHER",
        res.foulReason === FOUL_REASON.ILLEGAL_BREAK &&
        (() => {
            const r2 = new GameRules({ callShots: false });
            playShot(r2, { firstContact: 1, rail: true });
            return playShot(r2, { firstContact: 1 }).foulReason ===
                FOUL_REASON.OTHER;
        })(),
        `reason=${res.foulReason}`);

    check(
        "2.17 WPA legal break: fewer than four object balls to a " +
        "cushion and nothing pocketed is ILLEGAL_BREAK",
        (() => {
            const res = playShot(new GameRules({ callShots: false }), {
                firstContact: 1, rail: true, railBalls: 3
            });
            return res.foul === true &&
                res.foulReason === FOUL_REASON.ILLEGAL_BREAK;
        })()
    );

    check(
        "2.17b four object balls to a cushion is a legal break",
        playShot(new GameRules({ callShots: false }), {
            firstContact: 1, rail: true, railBalls: 4
        }).foul === false
    );

    check(
        "2.17c a pocketed ball makes the break legal regardless of rails",
        playShot(new GameRules({ callShots: false }), {
            firstContact: 1, potted: [3], railBalls: 0
        }).foul === false
    );

    check(
        "2.17d a break foul gives ball in hand BEHIND THE HEAD STRING",
        (() => {
            const r = new GameRules({ callShots: false });
            playShot(r, { firstContact: 1, rail: true, railBalls: 2 });
            return r.ballInHand === true &&
                r.ballInHandZone === "BEHIND_HEAD_STRING";
        })()
    );

    check(
        "2.17e a foul after the break gives ball in hand ANYWHERE",
        (() => {
            const r = new GameRules({ callShots: false });
            playShot(r, { firstContact: 1, rail: true });
            playShot(r, { firstContact: null });
            return r.ballInHand === true &&
                r.ballInHandZone === "ANYWHERE";
        })()
    );
}

// ============================================================
section("3. group assignment");
// ============================================================
{
    const r = new GameRules({ callShots: false });

    // Break first so the next shot is not a break.
    playShot(r, { firstContact: 1, rail: true });   // P1 misses
    // P2 now shoots on an open table and pots a solid.
    const res = playShot(r, { firstContact: 2, potted: [2] });

    check("3.1 potting a solid off the break assigns SOLIDS",
        res.assignedGroup === GROUP.SOLIDS,
        `assigned=${res.assignedGroup}`);

    check("3.2 the shooter takes it",
        r.players[1].group === GROUP.SOLIDS);

    check("3.3 the opponent gets STRIPES",
        r.players[0].group === GROUP.STRIPES);

    check("3.4 the table closes",
        r.openTable === false);

    check("3.5 the state records GROUP_ASSIGNED",
        res.assignedGroup !== null);
}

{
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });
    const res = playShot(r, { firstContact: 9, potted: [9] });

    check("3.6 potting a stripe assigns STRIPES",
        res.assignedGroup === GROUP.STRIPES &&
        r.players[1].group === GROUP.STRIPES &&
        r.players[0].group === GROUP.SOLIDS);
}

{
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });

    // A solid AND a stripe drop on the same shot.
    const res = playShot(r, {
        firstContact: 3, potted: [3, 11]
    });

    check(
        "3.7 CURRENT: a mixed pot takes the group of the FIRST " +
        "ball in drop order",
        res.assignedGroup === GROUP.SOLIDS,
        `assigned=${res.assignedGroup}`);

    // The mirror image, so 3.7 cannot pass by coincidence: the
    // SAME two balls in the OTHER order assign the other group.
    const r2 = new GameRules({ callShots: false });

    playShot(r2, { firstContact: 1, rail: true });

    const res2 = playShot(r2, {
        firstContact: 11, potted: [11, 3]
    });

    check(
        "3.7b CURRENT: reversing the drop order reverses the " +
        "group - the assignment is order-dependent, not value-based",
        res2.assignedGroup === GROUP.STRIPES,
        `assigned=${res2.assignedGroup}`);
}

{
    // ---- THE REST OF THE MIXED-POT CONTRACT (CP45) ----
    //
    // 3.7 and 3.7b above pin WHICH group a mixed pot assigns. They
    // assert `res.assignedGroup` and nothing else, so everything
    // that assignment drags with it was unpinned: the table
    // closing, the shooter actually receiving the group, and the
    // opponent receiving the complement. A change that returned
    // the right assignedGroup while failing to seat either player
    // would have passed 3.7 and 3.7b unchanged.
    //
    // ---- WHY THIS IS CHARACTERIZATION, NOT A RULING ----
    //
    // Under common 8-ball rules a shot that pots one ball from
    // each group on an open table leaves the table OPEN. This
    // implementation closes it and hands the shooter whichever
    // ball crossed its pocket sensor first. That is deterministic
    // - the simulation is deterministic, so the same shot always
    // assigns the same group - but it is decided by physics
    // timing rather than by a rule.
    //
    // Nothing here says that is right. These assertions exist so
    // that if the policy is ever changed deliberately, the diff
    // shows exactly what moves. Per this file's header: CURRENT
    // behaviour, named as such.

    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });     // P1 misses

    // P2 pots a solid and a stripe on the same open-table shot,
    // solid first. No 8 ball is involved.
    const res = playShot(r, {
        firstContact: 3, potted: [3, 11]
    });

    check(
        "3.7c CURRENT: a mixed pot CLOSES the table - it does " +
        "not leave it open",
        r.openTable === false,
        `openTable=${r.openTable}`);

    check(
        "3.7d CURRENT: the shooter receives the first-potted " +
        "group",
        r.players[1].group === GROUP.SOLIDS,
        `shooter=${r.players[1].group}`);

    check(
        "3.7e CURRENT: the opponent receives the complement",
        r.players[0].group === GROUP.STRIPES,
        `opponent=${r.players[0].group}`);

    check(
        "3.7f the seated groups are complementary, never equal",
        r.players[0].group !== r.players[1].group &&
        r.players[1].group === res.assignedGroup);

    // ---- THE ORDERING CONTRACT 3.7 DEPENDS ON ----
    //
    // _assignGroups reads `pocketedBalls.find(n => n !== EIGHT)`,
    // so "first potted" means first in that array - and the array
    // is built by recordPocketed pushing in call order, which the
    // simulation drives from pocket sensors. If that array were
    // ever sorted, deduplicated into ascending order, or rebuilt
    // from a set, 3.7 and 3.7b would still pass for [3, 11] by
    // luck of numbering while silently changing what "first"
    // means. Pinned directly.
    check(
        "3.7g pocketedBalls preserves drop order, which is what " +
        "the group assignment reads",
        Array.isArray(res.pocketedBalls) &&
        res.pocketedBalls.length === 2 &&
        res.pocketedBalls[0] === 3 &&
        res.pocketedBalls[1] === 11,
        `pocketedBalls=[${res.pocketedBalls}]`);
}

{
    // The mirror of 3.7c-3.7g: stripe first. Proves the seating
    // and the closing follow the drop order too, not just the
    // reported assignedGroup, and that neither is a hardcoded
    // preference for solids.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });

    const res = playShot(r, {
        firstContact: 11, potted: [11, 3]
    });

    check(
        "3.7h CURRENT: stripe-first mixed pot seats the shooter " +
        "on STRIPES and the opponent on SOLIDS",
        r.openTable === false &&
        r.players[1].group === GROUP.STRIPES &&
        r.players[0].group === GROUP.SOLIDS &&
        res.assignedGroup === GROUP.STRIPES,
        `shooter=${r.players[1].group} ` +
        `opponent=${r.players[0].group}`);

    check(
        "3.7i and drop order is preserved in the mirrored case",
        res.pocketedBalls[0] === 11 &&
        res.pocketedBalls[1] === 3,
        `pocketedBalls=[${res.pocketedBalls}]`);
}

{
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 2, potted: [2] });   // P2 -> SOLIDS

    const before = r.players[1].group;

    // P2 continues and pots a stripe. Groups must not move.
    playShot(r, { firstContact: 3, potted: [11] });

    check("3.8 an assigned group is not reassigned",
        r.players[1].group === before &&
        r.players[0].group === GROUP.STRIPES);

    check("3.9 the table stays closed",
        r.openTable === false);
}

{
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });

    // Only the 8 drops on an open table - no group can come of it.
    const res = playShot(r, {
        firstContact: 1, potted: [], rail: true
    });

    check("3.10 a shot with no pot assigns no group",
        res.assignedGroup === null && r.openTable === true);
}

// ============================================================
section("4. fouls and their priority");
// ============================================================
{
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 2, potted: [2] });   // P2 -> SOLIDS

    // P2 (SOLIDS) hits a stripe first.
    const res = playShot(r, { firstContact: 11, rail: true });

    check("4.1 hitting the wrong group first is WRONG_BALL",
        res.foul === true &&
        res.foulReason === FOUL_REASON.WRONG_BALL,
        `reason=${res.foulReason}`);
}

{
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 2, potted: [2] });   // P2 -> SOLIDS

    const res = playShot(r, {
        firstContact: EIGHT_BALL, rail: true
    });

    check("4.2 hitting the 8 first before clearing is EIGHT_BALL_EARLY",
        res.foul === true &&
        res.foulReason === FOUL_REASON.EIGHT_BALL_EARLY);
}

{
    // Priority: scratch outranks everything.
    const r = new GameRules({ callShots: false });

    const res = playShot(r, { scratch: true });

    check("4.3 scratch outranks no-contact",
        res.foulReason === FOUL_REASON.SCRATCH,
        `reason=${res.foulReason}`);
}

{
    // Priority: no-contact outranks the rail rule.
    const r = new GameRules({ callShots: false });

    const res = playShot(r, {});

    check("4.4 no-contact outranks the no-rail rule",
        res.foulReason === FOUL_REASON.NO_CONTACT);
}

{
    // Priority: 8-early outranks wrong-ball.
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 2, potted: [2] });   // P2 -> SOLIDS

    const res = playShot(r, { firstContact: EIGHT_BALL });

    check("4.5 8-early outranks both wrong-ball and no-rail",
        res.foulReason === FOUL_REASON.EIGHT_BALL_EARLY);
}

{
    // The rail rule only applies when nothing was potted.
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 2, potted: [2] });   // P2 -> SOLIDS

    const res = playShot(r, { firstContact: 3, potted: [3] });

    check("4.6 a pot with no rail contact is NOT a foul",
        res.foul === false, `reason=${res.foulReason}`);
}

{
    // Open table: any first contact is legal.
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });

    const res = playShot(r, { firstContact: 11, rail: true });

    check("4.7 CURRENT: on an open table any first contact is legal",
        res.foul === false, `reason=${res.foulReason}`);
}

// ============================================================
section("5. legal shots and turn transitions");
// ============================================================
{
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 2, potted: [2] });   // P2 -> SOLIDS

    const res = playShot(r, { firstContact: 3, potted: [3] });

    check("5.1 a legal own-group pot continues the turn",
        res.continuesTurn === true && res.legal === true);

    check("5.2 the player does not change",
        r.currentPlayerId === 2);

    check("5.3 no ball in hand",
        r.ballInHand === false);
}

{
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 2, potted: [2] });   // P2 -> SOLIDS

    const res = playShot(r, { firstContact: 3, rail: true });

    check("5.4 a legal miss ends the turn",
        res.legal === true && res.continuesTurn === false);

    check("5.5 and passes the table WITHOUT ball in hand",
        r.currentPlayerId === 1 && r.ballInHand === false);
}

{
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 2, potted: [2] });   // P2 -> SOLIDS

    const res = playShot(r, { firstContact: 11, rail: true });

    check("5.6 a foul ends the turn",
        res.foul === true && res.continuesTurn === false);

    check("5.7 and gives the opponent ball in hand",
        r.currentPlayerId === 1 && r.ballInHand === true);

    check("5.8 the state becomes BALL_IN_HAND",
        r.state === GAME_STATE.BALL_IN_HAND, `state=${r.state}`);
}

{
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 2, potted: [2] });   // P2 -> SOLIDS

    // Potting an OPPONENT ball only is legal but does not continue.
    const res = playShot(r, { firstContact: 3, potted: [11] });

    check(
        "5.9 CURRENT: potting only an opponent ball is legal " +
        "but does not continue the turn",
        res.foul === false && res.continuesTurn === false,
        `foul=${res.foul} continues=${res.continuesTurn}`);

    check("5.10 and the opponent ball stays down",
        r.pottedBalls.includes(11));
}

// ============================================================
section("6. the 8 ball");
// ============================================================
{
    // 8 potted with no group at all.
    //
    // ---- WHY THE BREAK COMES FIRST (CP34A) ----
    // This used to pot the 8 on the opening shot. That shot is now
    // a BREAK, and the 8 on the break re-racks rather than losing -
    // so without a break played first this block would be
    // exercising the re-rack path while claiming to test the loss.
    // The legal miss below gets past the break without potting
    // anything, leaving the table open and neither player grouped,
    // which is the state the assertion actually needs.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });

    const res = playShot(r, {
        firstContact: EIGHT_BALL, potted: [EIGHT_BALL]
    });

    check("6.1 potting the 8 with no group LOSES",
        res.gameOver === true && r.gameOver === true);

    // Stated RELATIVE to whoever took the shot rather than as a
    // hardcoded seat. The break played above passes the table to
    // seat 2, so the shooter here is seat 2 and the winner is
    // seat 1 - and an assertion pinned to a literal would be
    // pinning the setup rather than the rule.
    check("6.2 the opponent of the shooter is the winner",
        res.winner === r.getOpponent(res.player).id &&
        r.winner === res.winner,
        `shooter=${res.player} winner=${res.winner}`);

    check("6.3 it is recorded as a foul",
        res.foul === true &&
        res.foulReason === FOUL_REASON.EIGHT_BALL_EARLY);

    check("6.4 and is not legal",
        res.legal === false);

    check("6.5 the state is GAME_OVER",
        r.state === GAME_STATE.GAME_OVER);
}

{
    // 8 potted before the group is cleared.
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 2, potted: [2] });   // P2 -> SOLIDS

    const res = playShot(r, {
        firstContact: EIGHT_BALL, potted: [EIGHT_BALL]
    });

    check("6.6 potting the 8 early LOSES",
        res.gameOver === true && res.winner === 1,
        `winner=${res.winner}`);
}

{
    // 8 potted legally after clearing the group.
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 1, potted: [1] });   // P2 -> SOLIDS

    // Clear the rest of the solids.
    playShot(r, { firstContact: 2, potted: [2, 3, 4, 5, 6, 7] });

    check("6.7 the group is now cleared",
        r.isEightBallAvailable(r.players[1]) === true);

    // ---- RE-DERIVED FOR CP31 PHASE 2 ----
    //
    // 6.8/6.9 used to pot the 8 with no call and no pocket and
    // assert a WIN. That was the honest characterization of the
    // rules as they stood: clearing the group and avoiding a
    // scratch was the whole test, and the 8 could go anywhere.
    //
    // A called-pocket 8 makes that shot a LOSS - it is an uncalled
    // 8 - so the assertion is re-derived rather than patched. The
    // clearing shots above are untouched; only the 8-ball shot now
    // names a pocket, and the WIN is asserted on the terms the
    // rule actually uses.
    //
    // The uncalled and wrong-pocket losses are covered in
    // CalledPocketRulesTest sections B and C.
    const res = playShot(r, {
        firstContact: EIGHT_BALL,
        potted: [EIGHT_BALL],
        pocket: 2,
        call: 2
    });

    check("6.8 potting the 8 on a cleared group, into the CALLED " +
        "pocket, WINS",
        res.gameOver === true && res.winner === 2,
        `winner=${res.winner}`);

    check("6.9 and is legal, not a foul",
        res.legal === true && res.foul === false);
}

{
    // 8 potted legally BUT with a scratch.
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 1, potted: [1] });
    playShot(r, { firstContact: 2, potted: [2, 3, 4, 5, 6, 7] });

    const res = playShot(r, {
        firstContact: EIGHT_BALL,
        potted: [EIGHT_BALL],
        scratch: true
    });

    check("6.10 potting the 8 with a scratch LOSES",
        res.gameOver === true && res.winner === 1,
        `winner=${res.winner}`);

    check("6.11 reported as a SCRATCH foul",
        res.foul === true &&
        res.foulReason === FOUL_REASON.SCRATCH);
}

{
    // What the 8-ball path SKIPS.
    //
    // The break is played first for the same reason as 6.1: these
    // three describe the LOSING 8-ball path, and on the opening
    // shot that path is not reached at all any more. Without it
    // all three would still pass - a re-rack also leaves the seat
    // alone, grants no ball in hand and leaves continuesTurn
    // false - which would be three assertions passing for the
    // wrong reason.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });

    const before = r.currentPlayerId;

    const res = playShot(r, {
        firstContact: EIGHT_BALL, potted: [EIGHT_BALL]
    });

    check(
        "6.12 CURRENT: the 8-ball path returns before the turn " +
        "transition - the current player does NOT change",
        r.currentPlayerId === before,
        `current=${r.currentPlayerId}`);

    check(
        "6.13 CURRENT: and ball-in-hand is never set, even on a " +
        "losing 8-ball foul",
        r.ballInHand === false);

    check("6.14 CURRENT: continuesTurn is left at its default",
        res.continuesTurn === false,
        `continuesTurn=${res.continuesTurn}`);
}

{
    // ---- THE 8 ON THE BREAK: DECIDED CHANGE (CP34A) ----
    //
    // This assertion used to read "CURRENT: the 8 on the break
    // LOSES - there is no re-rack or spot rule". That was an
    // accurate characterization of behaviour nobody had chosen: it
    // fell out of _resolveEightBall finding no group and
    // concluding the shot was too early, and the server settled
    // real money on it.
    //
    // The re-rack was then decided as a product rule, so this is
    // one of the rare places where a characterization test SHOULD
    // move. It is no longer prefixed CURRENT: because it is no
    // longer describing an accident.
    //
    // The full rule - including the scratch and foul cases this
    // suite does not cover - lives in RerackRulesTest.js. What is
    // kept here is the headline, so the 8-ball section of the
    // baseline still states what happens on a break.
    const r = new GameRules({ callShots: false });

    const res = playShot(r, {
        firstContact: 1, potted: [EIGHT_BALL]
    });

    check(
        "6.15 the 8 on the break RE-RACKS - it is not a win and " +
        "not a loss",
        res.rerack === true &&
        res.gameOver === false &&
        res.winner === null,
        `rerack=${res.rerack} over=${res.gameOver} ` +
        `winner=${res.winner}`);

    check(
        "6.15b and the table is returned to a fresh, open break",
        r.openTable === true &&
        r.pottedBalls.length === 0 &&
        r.state === GAME_STATE.BREAK,
        `open=${r.openTable} potted=${r.pottedBalls.length} ` +
        `state=${r.state}`);

    check(
        "6.15c while the shot itself still counted",
        r.shotCount === 1 && r.lastResult === res);
}

{
    // No shot is possible once the game is over.
    //
    // The break is played first so the 8 below actually ends the
    // game. Potting it on the opening shot now re-racks, which
    // leaves the match very much alive - beginShot() would return
    // a record and this assertion would fail.
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });

    playShot(r, {
        firstContact: EIGHT_BALL, potted: [EIGHT_BALL]
    });

    check("6.16 beginShot() returns null once the game is over",
        r.gameOver === true && r.beginShot() === null);
}

// ============================================================
section("7. ball in hand");
// ============================================================
{
    const r = new GameRules({ callShots: false });

    playShot(r, {});   // no contact -> foul

    check("7.1 a foul activates ball in hand",
        r.ballInHand === true &&
        r.state === GAME_STATE.BALL_IN_HAND);

    r.clearBallInHand();

    check("7.2 clearBallInHand() clears the flag",
        r.ballInHand === false);

    check("7.3 and moves the state to PLAYER_TURN",
        r.state === GAME_STATE.PLAYER_TURN, `state=${r.state}`);
}

{
    const r = new GameRules({ callShots: false });

    playShot(r, { firstContact: 1, rail: true });   // legal miss

    check("7.4 a legal miss does NOT give ball in hand",
        r.ballInHand === false);

    check("7.5 the state after a legal miss is NEXT_TURN",
        r.state === GAME_STATE.NEXT_TURN, `state=${r.state}`);

    r.clearBallInHand();

    check(
        "7.6 CURRENT: clearBallInHand() outside BALL_IN_HAND " +
        "leaves the state at NEXT_TURN, it does not force " +
        "PLAYER_TURN",
        r.state === GAME_STATE.NEXT_TURN, `state=${r.state}`);
}

// ============================================================
section("8. edge cases");
// ============================================================
{
    const r = new GameRules({ callShots: false });

    check("8.1 evaluate() with no shot open returns null",
        r.evaluate() === null);
}

{
    const r = new GameRules({ callShots: false });

    r.beginShot();
    r.recordFirstContact(3);
    r.recordFirstContact(9);

    const res = r.evaluate();

    check("8.2 first contact cannot be overwritten",
        res.firstContactBall === 3,
        `first=${res.firstContactBall}`);
}

{
    const r = new GameRules({ callShots: false });

    r.beginShot();
    r.recordPocketed(4);
    r.recordPocketed(4);

    const res = r.evaluate();

    check("8.3 a duplicate pot is recorded once",
        res.pocketedBalls.filter((n) => n === 4).length === 1);
}

{
    const r = new GameRules({ callShots: false });

    r.beginShot();
    r.recordPocketed(0);          // cue ball by number
    const res = r.evaluate();

    check("8.4 ball 0 counts as a scratch, not a pot",
        res.cueBallScratch === true &&
        res.pocketedBalls.length === 0);
}

{
    const r = new GameRules({ callShots: false });

    // Recording outside a shot must not throw or accumulate.
    r.recordFirstContact(5);
    r.recordPocketed(5);
    r.recordRailContact();

    check("8.5 recording with no shot open is a no-op",
        r.currentShot === null && r.pottedBalls.length === 0);
}

{
    const r = new GameRules({ callShots: false });
    playShot(r, { firstContact: 1, rail: true });
    playShot(r, { firstContact: 1, potted: [1] });   // P2 -> SOLIDS

    const res = playShot(r, {
        firstContact: 2, potted: [2, 3, 4]
    });

    check("8.6 multiple own-group pots all count",
        res.continuesTurn === true &&
        r.pottedBalls.includes(2) &&
        r.pottedBalls.includes(3) &&
        r.pottedBalls.includes(4));

    // ---- CREDIT IS DERIVED, NOT STORED (CP33 / D5) ----
    //
    // This used to read players[1].ballsPotted, a second per-player
    // list maintained alongside the cumulative one. Nothing in
    // production ever read it and it was never reconciled, so on a
    // network client it stayed empty for the whole match. It is
    // gone; a player's share of the table is now derived, which is
    // what HudModel has always done.
    //
    // Asserted the same way HudModel derives it - group filtered
    // against the cumulative list - rather than by restating the
    // numbers, so this fails if either half stops agreeing.
    const shooter = r.players[1];

    const credited = ballsInGroup(shooter.group).filter(
        (n) => r.pottedBalls.includes(n));

    check("8.7 and are credited to the player by derivation",
        shooter.group === GROUP.SOLIDS &&
        credited.includes(2) &&
        credited.includes(3) &&
        credited.includes(4),
        `group=${shooter.group} credited=[${credited}]`);

    check("8.7b the opponent is credited none of them",
        ballsInGroup(r.players[0].group).filter(
            (n) => r.pottedBalls.includes(n)
        ).length === 0);

    check("8.7c and no per-player list survives on the model",
        shooter.ballsPotted === undefined,
        `ballsPotted=${JSON.stringify(shooter.ballsPotted)}`);
}

{
    const r = new GameRules({ callShots: false });

    check("8.8 getValidTargets on an open table is non-empty",
        r.getValidTargets(r.getCurrentPlayer()).length > 0);
}

{
    const r = new GameRules({ callShots: false });

    const d = r.describe();

    check("8.9 describe() reports the opening position",
        d.gameState === GAME_STATE.BREAK &&
        d.currentPlayer === 1 &&
        d.openTable === true &&
        d.gameOver === false &&
        d.winner === null);

    check("8.10 describe() exposes both groups",
        d.player1Group === GROUP.NONE &&
        d.player2Group === GROUP.NONE);
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
