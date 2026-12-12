// ============================================================
// PLACING THE CUE BALL FOR THE BREAK (2026-12-08)
// ============================================================
//
// The owner's rule, in every mode: before the break the player
// breaking may move the cue ball anywhere behind the head string.
// Optional - they may also just shoot.
//
//   A. the rule (GameRules): when it is allowed, and that the shot
//      after it is still the break
//   B. the table (a real headless GameplayScene): a press on the
//      cue ball picks it up, only behind the line is accepted, and
//      leaving it alone still breaks
//   C. the server (PoolMatchState): the same allowance, for the
//      breaker only, behind the line only, before the break only

import * as THREE from "three";

import GameRules from "../game/GameRules.js";
import { GAME_STATE } from "../game/GameState.js";
import { HEAD_STRING_Z } from "../game/BallInHandController.js";
import GameplayScene from "../gameplay/GameplayScene.js";
import PoolMatchState from "../../../server/game/PoolMatchState.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
async function quietly(fn) {
    const log = console.log, warn = console.warn;
    console.log = () => {}; console.warn = () => {};
    try { return await fn(); } finally { console.log = log; console.warn = warn; }
}

console.log("\nA. the rule\n");
{
    const rules = new GameRules();
    check("A1 allowed on a fresh rack", rules.mayPlaceForBreak() === true && rules.ballInHand === false);
    check("A2 taking it gives ball in hand behind the head string", rules.beginBreakPlacement() === true &&
        rules.ballInHand === true && rules.ballInHandZone === "BEHIND_HEAD_STRING");
    check("A3 and the state is still the break", rules.state === GAME_STATE.BREAK);
    rules.clearBallInHand();
    check("A4 placing ends it without leaving the break", rules.ballInHand === false && rules.state === GAME_STATE.BREAK);
    rules.beginShot({});
    check("A5 the shot that follows is the break", rules.currentShot.isBreak === true);
    check("A6 once the break is struck it is over", rules.mayPlaceForBreak() === false && rules.beginBreakPlacement() === false);
    rules.recordFirstContact(1);
    for (const n of [1, 2, 9, 10]) { rules.recordRailContact(n); }
    rules.evaluate();
    check("A7 and it does not come back after the break", rules.mayPlaceForBreak() === false && rules.beginBreakPlacement() === false && rules.ballInHand === false);
}
{
    const rules = new GameRules();
    rules.passTurnOnTimeout();
    check("A8 a break passed on by a timeout may be placed by the new breaker", rules.currentPlayerId === 2 && rules.mayPlaceForBreak() === true);
    rules.rerack();
    check("A9 so may a re-rack", rules.mayPlaceForBreak() === true);
    rules.gameOver = true;
    check("A10 never once the game is over", rules.mayPlaceForBreak() === false);
}

console.log("\nB. the table\n");
{
    const g = await quietly(() => GameplayScene.create({ scene: new THREE.Scene() }));
    await quietly(() => g.resetGame());
    const ball = () => g.cueBall.getPosition();
    const start = { ...ball() };

    check("B1 before the break the player may pick the cue ball up", g._mayGrabForBreak() === true);
    check("B2 a press away from the cue ball does nothing", g._grabCueBallForBreak({ x: start.x + 1.2, z: start.z }) === false && g.ballInHand.active === false);
    check("B3 a press on it takes it in hand, behind the line", g._grabCueBallForBreak({ x: start.x + 0.05, z: start.z }) === true &&
        g.ballInHand.active === true && g.ballInHand.zone === "BEHIND_HEAD_STRING");
    check("B4 nothing is struck while it is in hand", g.takeShot() === false);

    const beyond = g.placeCueBall({ x: 0, z: HEAD_STRING_Z - 0.6 });
    check("B5 past the head string is refused", beyond.placed === false && g.ballInHand.active === true, JSON.stringify(beyond));

    const spot = { x: 1.1, z: HEAD_STRING_Z + 0.9 };
    const placed = g.placeCueBall(spot);
    check("B6 behind it is accepted", placed.placed === true && Math.abs(ball().x - spot.x) < 1e-6 && Math.abs(ball().z - spot.z) < 1e-6, JSON.stringify(placed));
    check("B7 the placement is over and it is still the break", g.ballInHand.active === false && g.rules.ballInHand === false && g.rules.state === GAME_STATE.BREAK);
    check("B8 it may be moved again before breaking", g._grabCueBallForBreak({ x: spot.x, z: spot.z }) === true);
    g.placeCueBall({ x: 0, z: HEAD_STRING_Z + 0.5 });

    g.aim.setAngle(Math.PI);
    await quietly(() => g.takeShotInstant(0.9));
    check("B9 the shot from there is judged as a break", g.rules.currentShot ? g.rules.currentShot.isBreak === true : (g.rules.lastResult && g.rules.lastResult.isBreak === true));
    check("B10 and the cue ball cannot be picked up once it is struck", g._mayGrabForBreak() === false && g._grabCueBallForBreak(ball()) === false);
}
{
    const g = await quietly(() => GameplayScene.create({ scene: new THREE.Scene() }));
    await quietly(() => g.resetGame());
    g.aim.setAngle(Math.PI);
    const record = await quietly(() => g.takeShotInstant(0.9));
    check("B11 leaving the cue ball alone still breaks", record !== null && g.ballInHand.active === false);
}

console.log("\nC. the server\n");
{
    const st = await quietly(() => PoolMatchState.create("bp1", ["userA", "userB"]));
    const breaker = st.currentUserId;
    const other = breaker === "userA" ? "userB" : "userA";
    const good = { x: 0.9, z: HEAD_STRING_Z + 0.8 };

    check("C1 no ball in hand has been called", st.rules.ballInHand === false && st.rules.state === GAME_STATE.BREAK);
    const ok = st.validatePlacement(breaker, good);
    check("C2 the breaker may place behind the head string", ok.valid === true, JSON.stringify(ok));
    const far = st.validatePlacement(breaker, { x: 0, z: HEAD_STRING_Z - 0.6 });
    check("C3 not past it", far.valid === false && far.reason === "ILLEGAL_PLACEMENT", JSON.stringify(far));
    const them = st.validatePlacement(other, good);
    check("C4 not the other player", them.valid === false && them.reason === "NOT_YOUR_TURN", JSON.stringify(them));
    const off = st.validatePlacement(breaker, { x: 99, z: 0 });
    check("C5 not off the table", off.valid === false);

    await quietly(() => st.applyPlacement(good));
    const at = st.cueBallPosition;
    check("C6 the cue ball moves there", Math.abs(at.x - good.x) < 1e-6 && Math.abs(at.z - good.z) < 1e-6, JSON.stringify(at));
    check("C7 the rack is still waiting for its break", st.rules.state === GAME_STATE.BREAK && st.rules.ballInHand === false && st.rules.mayPlaceForBreak() === true);

    st.shotInProgress = true;
    check("C8 not while a shot is being resolved", st.validatePlacement(breaker, good).valid === false);
    st.shotInProgress = false;

    const dir = { x: 0 - good.x, z: -3.6 - good.z }; const len = Math.hypot(dir.x, dir.z);
    const d = { x: dir.x / len, z: dir.z / len };
    st.beginShot({ direction: d, power: 0.8, clientShotId: "brk" });
    const res = await quietly(() => st.resolveShot(d, 0.8));
    check("C9 the break is played from the placed spot and judged as a break", Boolean(res) && st.rules.lastResult && st.rules.lastResult.isBreak === true,
        st.rules.lastResult ? String(st.rules.lastResult.isBreak) : "no result");
    const late = st.validatePlacement(st.currentUserId, good);
    check("C10 after the break only a foul gives the cue ball",
        st.rules.ballInHand ? late.valid === true || late.reason === "ILLEGAL_PLACEMENT" : (late.valid === false && late.reason === "NOT_BALL_IN_HAND"),
        JSON.stringify(late));
}

console.log("\nB2. a tap beside the cue ball does not move it\n");
{
    const g = await quietly(() => GameplayScene.create({ scene: new THREE.Scene() }));
    await quietly(() => g.resetGame());
    g.input = { touchMode: true };             // a finger: the wide reach
    const at = () => { const p = g.cueBall.getPosition(); return { x: p.x, z: p.z }; };
    const start = at();
    const finger = { x: start.x + 0.3, z: start.z + 0.1 };
    check("B12 a finger 0.3 away still picks the ball up", g._grabCueBallForBreak(finger) === true && g.ballInHand.active === true);
    // what the aim handler does with that same touch, and with its release
    const held = g._grabOffset;
    g.ballInHand.updatePreview({ x: finger.x + held.x, z: finger.z + held.z });
    g.placeCueBall();
    const after = at();
    check("B13 lifting without moving leaves the ball exactly where it was",
        Math.abs(after.x - start.x) < 1e-6 && Math.abs(after.z - start.z) < 1e-6, JSON.stringify(after));
    g._grabCueBallForBreak(finger);
    const h2 = g._grabOffset;
    g.ballInHand.updatePreview({ x: finger.x + 0.5 + h2.x, z: finger.z + 0.2 + h2.z });
    g.placeCueBall();
    const moved = at();
    check("B14 a drag moves it by what the finger moved, not to the fingertip",
        Math.abs(moved.x - (start.x + 0.5)) < 1e-6 && Math.abs(moved.z - (start.z + 0.2)) < 1e-6, JSON.stringify(moved));
    check("B15 the pick-up is forgotten once the ball is down", g._grabOffset === null);
    g.input = null;
}

console.log("\nD. after a foul: no limit of one placement\n");
{
    const rules = new GameRules();
    // a break that fouls: the opponent gets the cue ball behind the head string
    rules.beginShot({}); rules.recordFirstContact(1); rules.recordPocketed(0, true, 0); rules.evaluate();
    check("D1 the foul gives ball in hand", rules.ballInHand === true && rules.currentPlayerId === 2 && rules.mayPlaceCueBall() === null);
    const zone = rules.ballInHandZone;
    rules.clearBallInHand();   // they place it
    check("D2 having placed it, they may pick it up again", rules.mayPlaceCueBall() === zone && rules.beginPlacement() === true && rules.ballInHand === true && rules.ballInHandZone === zone);
    rules.clearBallInHand();
    check("D3 and again, as often as they like", rules.beginPlacement() === true);
    rules.clearBallInHand();
    check("D4 without the game state moving", rules.state === GAME_STATE.PLAYER_TURN);
    rules.beginShot({});
    check("D5 once they shoot, the cue ball stays", rules.mayPlaceCueBall() === null && rules.beginPlacement() === false);
    rules.recordFirstContact(1); rules.recordRailContact(1); rules.evaluate();
    check("D6 a clean miss hands over the table with nothing to place", rules.ballInHand === false && rules.mayPlaceCueBall() === null);
}
{
    const rules = new GameRules();
    rules.state = GAME_STATE.PLAYER_TURN;
    check("D7 a turn that began without ball in hand never gets it", rules.mayPlaceCueBall() === null && rules.beginPlacement() === false);
    rules.ballInHand = true; rules.ballInHandZone = "ANYWHERE"; rules.clearBallInHand();
    rules.passTurnOnTimeout();
    rules.clearBallInHand();
    rules.beginShot({}); rules.recordFirstContact(1); rules.recordRailContact(1); rules.evaluate();
    check("D8 and a placement window does not outlive its turn", rules.mayPlaceCueBall() === null);
}
{
    const g = await quietly(() => GameplayScene.create({ scene: new THREE.Scene() }));
    await quietly(() => g.resetGame());
    // a foul has given player 1 the cue ball anywhere
    g.rules.state = GAME_STATE.BALL_IN_HAND; g.rules.ballInHand = true; g.rules.ballInHandZone = "ANYWHERE";
    g.ballInHand.begin("ANYWHERE");
    const first = g.placeCueBall({ x: 0.8, z: 1.2 });
    check("D9 on the table: placed once", first.placed === true && g.ballInHand.active === false);
    check("D10 a press on the cue ball picks it up again", g._grabCueBallForBreak({ x: 0.8, z: 1.2 }) === true && g.ballInHand.active === true && g.ballInHand.zone === "ANYWHERE");
    const second = g.placeCueBall({ x: -1.0, z: -0.5 });
    const at = g.cueBall.getPosition();
    check("D11 and it goes down somewhere new, anywhere on the table", second.placed === true && Math.abs(at.x + 1.0) < 1e-6 && Math.abs(at.z + 0.5) < 1e-6);
    check("D12 a third time too", g._grabCueBallForBreak({ x: -1.0, z: -0.5 }) === true && g.placeCueBall({ x: 0.2, z: 0.4 }).placed === true);
    g.aim.setAngle(Math.PI);
    await quietly(() => g.takeShotInstant(0.5));
    check("D13 not once the shot is struck", g._grabCueBallForBreak(g.cueBall.getPosition()) === false);
}
{
    const st = await quietly(() => PoolMatchState.create("bp2", ["userA", "userB"]));
    const d = { x: 0, z: -1 };
    st.beginShot({ direction: d, power: 0.02, clientShotId: "soft" });
    await quietly(() => st.resolveShot(d, 0.02));    // too soft to reach the rack: a foul
    const who = st.currentUserId;
    if (st.rules.ballInHand) {
        const zone = st.rules.ballInHandZone;
        const spot = { x: 0.5, z: HEAD_STRING_Z + 0.7 };
        const one = st.validatePlacement(who, spot);
        await quietly(() => st.applyPlacement(spot));
        const two = st.validatePlacement(who, { x: -0.6, z: HEAD_STRING_Z + 0.9 });
        check("D14 the server accepts a second placement after the first", one.valid === true && st.rules.ballInHand === false && two.valid === true, JSON.stringify([one, two]));
        await quietly(() => st.applyPlacement({ x: -0.6, z: HEAD_STRING_Z + 0.9 }));
        const beyond = st.validatePlacement(who, { x: 0, z: HEAD_STRING_Z - 1.5 });
        check("D15 still only in the zone the foul gave", zone === "BEHIND_HEAD_STRING" ? beyond.valid === false : beyond.valid === true, `${zone} ${JSON.stringify(beyond)}`);
        const other = who === "userA" ? "userB" : "userA";
        check("D16 and still only for the player at the table", st.validatePlacement(other, spot).valid === false);
    } else {
        check("D14 the soft break is a foul with ball in hand", false, `state=${st.rules.state}`);
    }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
