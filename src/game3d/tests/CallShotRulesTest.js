// ============================================================
// CALL-SHOT (2026-12-08)
// ============================================================
//
// The owner's rule: once the groups are decided, every shot names
// a pocket. The break and the open table ask for nothing.
//
//   the shooter's own ball in the called pocket   they keep the table
//   nothing of theirs goes down                   the turn passes, no foul
//   their own ball in a different pocket          FOUL, ball in hand
//   (or no pocket named)
//   the called pocket made AND another of theirs  good - not a foul
//   elsewhere
//   the break                                     no call
//   the 8                                         its own rule, unchanged
//
// Straight against GameRules, the one place the rule lives. The
// server judges with this same class (ServerPoolSimulation steps a
// headless GameplayScene), so what passes here is what a paid match
// is judged by.

import GameRules, { CALL_EVERY_SHOT } from "../game/GameRules.js";
import { GROUP, FOUL_REASON, GAME_STATE } from "../game/GameState.js";
import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

/** One shot: contact, optional pots as [ball, pocket], judged. */
function play(rules, { called = null, first = 1, potted = [], rail = true, scratch = false } = {}) {
    rules.beginShot({ calledPocket: called });
    if (first !== null) { rules.recordFirstContact(first); }
    if (rail) { rules.recordRailContact(); }
    for (const [n, p] of potted) { rules.recordPocketed(n, false, p); }
    if (scratch) { rules.recordPocketed(0, true, 0); }
    return rules.evaluate();
}

/** A game past its break, table open, player 1 to shoot. */
function afterBreak(options) {
    const rules = new GameRules(options);
    play(rules, { first: 1, potted: [], rail: true });   // dry break: railBalls < 4 is a foul
    // whoever is at the table now, the break is over
    rules.ballInHand = false;
    rules.currentPlayerId = 1;
    rules.state = GAME_STATE.PLAYER_TURN;
    return rules;
}

console.log("A. it is on, everywhere");
check("A1 the rule is on by default", CALL_EVERY_SHOT === true && new GameRules().callShots === true);
check("A2 and can be switched off only by asking", new GameRules({ callShots: false }).callShots === false);
{
    const scene = readFileSync(new URL("../gameplay/GameplayScene.js", import.meta.url), "utf8");
    const sim = readFileSync(new URL("../../../server/game/ServerPoolSimulation.js", import.meta.url), "utf8");
    const state = readFileSync(new URL("../../../server/game/PoolMatchState.js", import.meta.url), "utf8");
    check("A3 neither the game nor the server ever turns it off",
        !/callShots:\s*false/.test(scene) && !/callShots/.test(sim) && !/callShots/.test(state));
}

console.log("B. the break needs no call");
{
    const rules = new GameRules();
    rules.beginShot({});
    rules.recordFirstContact(1);
    for (const n of [1, 2, 9, 10]) { rules.recordRailContact(n); }
    rules.recordPocketed(3, false, 2);
    const r = rules.evaluate();
    check("B1 a ball potted on an uncalled break is no foul", r.isBreak === true && r.foul === false, String(r.foulReason));
    check("B2 the breaker keeps the table", r.continuesTurn === true && rules.currentPlayerId === 1);
    check("B3 and the table stays open", rules.openTable === true);
}

console.log("C. open table: no call yet");
{
    const rules = afterBreak();
    const r = play(rules, { called: null, first: 3, potted: [[3, 1]] });
    check("C1 an uncalled pot on an open table is good, as it always was", r.foul === false && r.continuesTurn === true, String(r.foulReason));
    check("C2 and it sets the groups", rules.players[0].group === GROUP.SOLIDS && rules.players[1].group === GROUP.STRIPES && rules.openTable === false);
}
{
    const rules = afterBreak();
    const r = play(rules, { called: 4, first: 3, potted: [[3, 1]] });
    check("C3 naming a pocket early and missing it costs nothing while the table is open", r.foul === false && r.continuesTurn === true);
}
{
    const rules = afterBreak();
    play(rules, { called: null, first: 3, potted: [[3, 1]] });           // groups set by this shot
    const r = play(rules, { called: null, first: 2, potted: [[2, 0]] });  // the very next one must be called
    check("C4 the first shot after the groups are set already needs its call",
        r.foul === true && r.foulReason === FOUL_REASON.WRONG_POCKET && rules.currentPlayerId === 2 && rules.ballInHand === true);
    check("C5 the fouled ball stays down", rules.pottedBalls.includes(2));
}

console.log("D. groups decided");
function solidsAtTable() {
    const rules = afterBreak();
    play(rules, { called: null, first: 1, potted: [[1, 0]] });   // open table: no call
    return rules;   // player 1 on solids, still at the table
}
{
    const rules = solidsAtTable();
    const r = play(rules, { called: 2, first: 2, potted: [[2, 2]] });
    check("D1 own ball, called pocket: keep shooting", r.foul === false && r.continuesTurn === true && rules.currentPlayerId === 1);
}
{
    const rules = solidsAtTable();
    const r = play(rules, { called: 2, first: 2, potted: [] });
    check("D2 a miss is only a miss: the turn passes with no foul",
        r.foul === false && r.continuesTurn === false && rules.currentPlayerId === 2 && rules.ballInHand === false);
}
{
    const rules = solidsAtTable();
    const r = play(rules, { called: 2, first: 2, potted: [[2, 3]] });
    check("D3 own ball, wrong pocket: foul and ball in hand",
        r.foul === true && r.foulReason === FOUL_REASON.WRONG_POCKET && rules.currentPlayerId === 2 && rules.ballInHand === true);
}
{
    const rules = solidsAtTable();
    const r = play(rules, { called: 2, first: 2, potted: [[2, 2], [4, 5]] });
    check("D4 called pocket made and another of their own elsewhere: good, not a foul", r.foul === false && r.continuesTurn === true);
}
{
    const rules = solidsAtTable();
    const r = play(rules, { called: 2, first: 2, potted: [[2, 2], [11, 4]] });
    check("D5 the opponent's ball falling with it is not held against them", r.foul === false && r.continuesTurn === true);
}
{
    const rules = solidsAtTable();
    const r = play(rules, { called: 2, first: 2, potted: [[11, 2]] });
    check("D6 only the opponent's ball down: no foul, as before - the turn just passes",
        r.foul === false && r.continuesTurn === false && rules.currentPlayerId === 2 && rules.ballInHand === false);
}
{
    const rules = solidsAtTable();
    const r = play(rules, { called: 2, first: 2, potted: [[2, 2]], scratch: true });
    check("D7 a scratch is still a scratch, named as one", r.foul === true && r.foulReason === FOUL_REASON.SCRATCH);
}
{
    const rules = solidsAtTable();
    const r = play(rules, { called: 2, first: 11, potted: [[2, 2]] });
    check("D8 hitting the wrong ball first is still that foul", r.foul === true && r.foulReason === FOUL_REASON.WRONG_BALL);
}
{
    const rules = solidsAtTable();
    const seen = [];
    rules.events.onFoul = (e) => seen.push(e.reason);
    play(rules, { called: 2, first: 2, potted: [[2, 3]] });
    check("D9 the foul is announced once", seen.length === 1 && seen[0] === FOUL_REASON.WRONG_POCKET);
}
{
    const rules = solidsAtTable();
    play(rules, { called: 2, first: 2, potted: [[2, 2]] });
    const r = play(rules, { called: null, first: 3, potted: [[3, 2]] });
    check("D10 a call does not carry over: the next shot needs its own", r.foul === true && r.foulReason === FOUL_REASON.WRONG_POCKET);
}

console.log("E. the 8 keeps its own rule");
{
    const rules = solidsAtTable();
    play(rules, { called: 0, first: 2, potted: [[2, 0], [3, 1], [4, 2], [5, 3], [6, 4], [7, 5]] });
    const win = play(rules, { called: 3, first: 8, potted: [[8, 3]] });
    check("E1 a called 8 wins", rules.gameOver === true && rules.winner === 1, `winner=${rules.winner} ${win.foulReason}`);
}
{
    const rules = solidsAtTable();
    play(rules, { called: 0, first: 2, potted: [[2, 0], [3, 1], [4, 2], [5, 3], [6, 4], [7, 5]] });
    const lose = play(rules, { called: 3, first: 8, potted: [[8, 4]] });
    check("E2 the 8 in the wrong pocket still loses the game, under its own name",
        rules.gameOver === true && rules.winner === 2 && lose.foulReason === FOUL_REASON.EIGHT_BALL_WRONG_POCKET);
}

console.log("F. with the rule off, the old game");
{
    const rules = afterBreak({ callShots: false });
    const r = play(rules, { called: null, first: 3, potted: [[3, 1]] });
    check("F1 an uncalled pot is legal", r.foul === false && r.continuesTurn === true);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
