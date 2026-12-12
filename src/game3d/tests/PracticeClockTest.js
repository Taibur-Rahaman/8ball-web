// ============================================================
// PRACTICE: THE SHOT CLOCK AND THE CALLED POCKET (2026-12-08)
// ============================================================
//
// A real headless game (the same GameplayScene the server steps)
// with PracticeMatch driving the computer on a fake timer:
//
//   A. the player has 30 seconds, shown through the scene's clock
//   B. running out passes the table - the break without ball in
//      hand, any later turn with it - and never ends the game
//   C. the clock stops for the computer and for balls in motion
//   D. the scene asks for a pocket on every shot after the break
//      and refuses an uncalled one
//   E. the computer calls its pocket and the scene shows it

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import PracticeMatch, {
    PLAYER_SEAT, COMPUTER_SEAT, TICK_MS, PRACTICE_SHOT_MS, PracticeClock
} from "../practice/PracticeMatch.js";
import { describeTable, planShot } from "../practice/PracticeAI.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function seeded(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
async function quietly(fn) {
    const log = console.log, warn = console.warn;
    console.log = () => {}; console.warn = () => {};
    try { return await fn(); } finally { console.log = log; console.warn = warn; }
}

const timers = [];
let clock = 0, nextId = 1;
const schedule = (fn, ms) => { const t = { id: nextId++, at: clock + ms, fn }; timers.push(t); return t; };
const cancel = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
function advance(ms) {
    const end = clock + ms;
    for (;;) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift(); clock = t.at; t.fn();
    }
    clock = end;
}

const g = await quietly(() => GameplayScene.create({ scene: new THREE.Scene() }));
const practice = new PracticeMatch({ gameplay: g, schedule, cancel, random: seeded(5), now: () => clock });

const frame = () => { advance(1000 / 60); quietly(() => g.step(1 / 60)); };
const seat = () => g.rules.currentPlayerId;
const atRest = () => g.turn.getState() === "AIMING";

/** Frames until `done()`; false if it never comes. */
function until(done, max = 60 * 240) {
    for (let i = 0; i < max; i += 1) { if (done()) return true; frame(); }
    return done();
}

/** The player plays a shot (a sensible one, called as the computer would call it). */
function playerShoots() {
    const t = describeTable(g);
    if (t.ballInHand) {
        let ok = g.placeCueBall({ x: t.cue.x, z: t.cue.z }).placed;
        for (let z = 2.6; !ok && z < 4.4; z += 0.3) for (let x = -1.8; !ok && x <= 1.8; x += 0.3) ok = g.placeCueBall({ x, z }).placed;
    }
    const plan = planShot(describeTable(g), { level: "HARD", random: seeded(11 + g.rules.shotCount) });
    g.aim.setAngle(Math.atan2(plan.direction.x, plan.direction.z));
    g.shot.setCalledPocket(plan.calledPocket ?? null);
    g.turn.beginPowering();
    g.shot.setPower(plan.power);
    return g.takeShot();
}

console.log("\nA. the player's 30 seconds\n");
check("A1 thirty seconds, the online figure", PRACTICE_SHOT_MS === 30000);
check("A2 no clock before practice starts", g.localTurnClock == null && g._turnClockModel().turnSecondsLeft === null);
await quietly(() => practice.start("MEDIUM", { playerName: "Tester" }));
check("A3 the scene is handed practice's clock", g.localTurnClock === practice.turnClock && practice.turnClock instanceof PracticeClock);
advance(TICK_MS);
{
    const m = g._turnClockModel();
    check("A4 it starts for the player's break", practice.turnClock.isRunning() && m.turnSecondsLeft === 30 && m.turnWindowSeconds === 30, JSON.stringify(m));
}
advance(10_000);
check("A5 and counts down", g._turnClockModel().turnSecondsLeft === 20 || g._turnClockModel().turnSecondsLeft === 21, String(g._turnClockModel().turnSecondsLeft));

console.log("\nB. running out\n");
advance(20_500);
check("B1 the break times out: the computer breaks instead", seat() === COMPUTER_SEAT && g.rules.gameOver === false);
check("B2 with no ball in hand, as online", g.rules.ballInHand === false && g.ballInHand.active === false);
check("B3 the HUD is told it was the player's timeout", g._timeoutNotice && g._timeoutNotice.mine === true && g._timeoutNotice.breakPassed === true && g._timeoutNotice.forfeit === false);
check("B4 the clock is off for the computer", practice.turnClock.isRunning() === false && g._turnClockModel().turnSecondsLeft === null);

// let the computer break and play until the table is the player's, at rest, past the break
const back = await quietly(async () => until(() => seat() === PLAYER_SEAT && atRest() && g.rules.state !== "BREAK" && !g.rules.gameOver));
check("B5 the game carries on to the player's next turn", back === true, `seat=${seat()} state=${g.rules.state}`);

console.log("\nD. the called pocket\n");
if (g.ballInHand.active) { const t = describeTable(g); g.placeCueBall({ x: t.cue.x, z: t.cue.z }); }
// Calling starts once the groups are decided.
if (g.rules.openTable) {
    check("D0 on an open table nothing is asked for", g._localMustCallPocket() === false && g._refuseUncalledEight() === false);
    g.rules.players[PLAYER_SEAT - 1].group = "SOLIDS";
    g.rules.players[COMPUTER_SEAT - 1].group = "STRIPES";
    g.rules.openTable = false;
    g._callState = null;
}
check("D1 with groups set the player must call", g._localMustCallPocket() === true);
check("D2 an uncalled shot is refused", g.shot.calledPocket === null && g._refuseUncalledEight() === true);
g.shot.setCalledPocket(3);
check("D3 a called one is not", g._refuseUncalledEight() === false);
g.shot.setCalledPocket(null);
check("D4 the rule is the rules' own, on", g.rules.callShots === true);

console.log("\nB (again). a later turn times out with ball in hand\n");
advance(TICK_MS);
check("B6 the clock runs again for this turn", practice.turnClock.isRunning() === true);
let passedAt = null;
for (let i = 0; i < 400 && seat() === PLAYER_SEAT; i += 1) { advance(100); passedAt = clock; }
check("B7 after 30 seconds the table passes", seat() === COMPUTER_SEAT);
check("B8 with ball in hand for the computer", g.rules.ballInHand === true && g.ballInHand.active === true && g.rules.state === "BALL_IN_HAND");
check("B9 and the game is not lost for it", g.rules.gameOver === false && g._timeoutNotice.mine === true && g._timeoutNotice.breakPassed === false);

console.log("\nC. when it does not run\n");
const again = await quietly(async () => until(() => seat() === PLAYER_SEAT && atRest() && !g.rules.gameOver));
if (again) {
    advance(TICK_MS);
    const before = practice.turnClock.isRunning();
    const shot = await quietly(async () => playerShoots());
    advance(TICK_MS);
    check("C1 it runs while the player is at the table", before === true);
    check("C2 and stops the moment they shoot", shot === true && practice.turnClock.isRunning() === false, `shot=${shot}`);
    const who = seat();
    advance(40_000 - TICK_MS);   // far past 30 s, balls still in motion (no frames stepped)
    check("C3 a shot in flight is never timed out", seat() === who && g.passTurnOnLocalTimeout() === null);
} else {
    check("C1 the player gets another turn", false, "game ended first");
}
{
    const { readFileSync } = await import("node:fs");
    const scene = readFileSync(new URL("../gameplay/GameplayScene.js", import.meta.url), "utf8");
    const body = scene.slice(scene.indexOf("    passTurnOnLocalTimeout() {"));
    check("C4 online the scene refuses a local timeout: the server owns that clock",
        /^    passTurnOnLocalTimeout\(\) \{\s*if \(this\.isNetworkMatch \|\|/.test(body));
    check("C5 online the scene reads the server's clock, never practice's",
        /const clock = this\.isNetworkMatch\s*\? \(this\.net \? this\.net\.turnClock : null\)\s*: \(this\.localTurnClock \|\| null\);/.test(scene));
}

console.log("\nE. the computer calls its pocket\n");
await quietly(async () => until(() => seat() === COMPUTER_SEAT && atRest() && g.rules.state !== "BREAK" && !g.rules.gameOver, 60 * 120));
if (seat() === COMPUTER_SEAT && !g.rules.gameOver) {
    const seen = [];
    const preview = g.previewCalledPocket.bind(g);
    g.previewCalledPocket = (index, name) => { seen.push([index, name]); return preview(index, name); };
    await quietly(async () => until(() => seen.length > 0 || seat() !== COMPUTER_SEAT, 60 * 30));
    check("E1 the computer names a pocket for its shot", seen.length > 0 && Number.isInteger(seen[0][0]) && seen[0][0] >= 0 && seen[0][0] <= 5, JSON.stringify(seen[0] || null));
    check("E2 and the plan carries the same pocket to the shot", practice.lastPlan && practice.lastPlan.shot.calledPocket === seen[0][0]);
} else {
    console.log("  (the computer did not get another turn in this game; E is covered by PracticeAITest C3)");
}
check("E3 a preview refuses nonsense", g.previewCalledPocket(9) === false && g.previewCalledPocket(null) === false);

console.log("\nF. leaving\n");
await quietly(() => practice.stop());
check("F1 stopping practice takes its clock away", g.localTurnClock === null && practice.turnClock.isRunning() === false && g._turnClockModel().turnSecondsLeft === null);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
