// ============================================================
// SHOT CLOCK TEST - 30 seconds a turn, timeouts are fouls
// ============================================================
//
// The rule (Javed, 2026-12-06): every turn gets 30 seconds, the
// break included; the break's clock starts once both players
// have the table open; running out of time is a foul (ball in
// hand to the opponent - on an unbroken rack the opponent breaks
// instead); three timeouts in a row by the same player loses the
// match.
//
//   A-C  the clock itself (server/net/ShotClock.js), on a fake
//        timer - nothing here waits thirty real seconds;
//   D    the rules engine's half (GameRules.passTurnOnTimeout);
//   E    the authoritative match state (PoolMatchState), on the
//        real server simulation;
//   F    the wiring in server.js, which cannot be imported by a
//        test (it binds a port), read as source.
//
// ---- NO DATABASE, NO SOCKET, NO MONEY ----
//
// The forfeit's money path is MatchSettlementService with
// requireIdleSince, already covered against a real database by
// TurnTimeoutTest and MatchAbandonmentReaperTest. Section F pins
// that the clock reaches money only through it.
//
// Run: node server/tests/ShotClockTest.js

import { readFileSync } from "node:fs";

import {
    MatchShotClock,
    SHOT_CLOCK_MS,
    SHOT_CLOCK_GRACE_MS,
    TABLE_READY_WAIT_MS,
    TIMEOUTS_TO_LOSE,
    NORMAL_TURN_PHASE,
    MAX_REPLAY_ALLOWANCE_MS,
    REPLAY_PAD_MS,
    replayAllowanceMs,
    idleBackstopMs,
    firstTurnBackstopMs
} from "../net/ShotClock.js";

import PoolMatchState, { SHOT_REJECT } from "../game/PoolMatchState.js";
import GameRules from "../../src/game3d/game/GameRules.js";
import {
    GAME_STATE,
    BALL_IN_HAND_ZONE
} from "../../src/game3d/game/GameState.js";

let passed = 0;
let failed = 0;

const real = {
    log: console.log, warn: console.warn, error: console.error
};

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        real.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        real.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const section = (t) => real.log(`\n  -- ${t} --\n`);

async function hush(fn) {
    console.log = () => {};
    console.warn = () => {};
    console.error = () => {};
    try {
        return await fn();
    } finally {
        console.log = real.log;
        console.warn = real.warn;
        console.error = real.error;
    }
}

/**
 * A timer wheel driven by hand. advance(ms) fires, in time order,
 * every timer that falls due - including ones a callback sets.
 */
function fakeTimers(start = 1_000_000) {

    let now = start;
    let seq = 0;
    const pending = new Map();

    return {
        now: () => now,
        setTimer(fn, ms) {
            const id = ++seq;
            pending.set(id, { at: now + ms, fn });
            return id;
        },
        clearTimer(id) {
            pending.delete(id);
        },
        pendingCount: () => pending.size,
        advance(ms) {
            const until = now + ms;
            for (;;) {
                let next = null;
                for (const [id, t] of pending) {
                    if (t.at <= until && (!next || t.at < next[1].at)) {
                        next = [id, t];
                    }
                }
                if (!next) {
                    break;
                }
                pending.delete(next[0]);
                now = next[1].at;
                next[1].fn();
            }
            now = until;
        }
    };

}

function makeClock(t, extra = {}) {

    const events = { starts: 0, lapses: [] };

    const clock = new MatchShotClock({
        userIds: ["A", "B"],
        now: t.now,
        setTimer: t.setTimer,
        clearTimer: t.clearTimer,
        onStartDue: () => { events.starts += 1; },
        onLapse: (turnNo) => { events.lapses.push(turnNo); },
        ...extra
    });

    return { clock, events };

}

real.log("\nSHOT CLOCK\n");

// ============================================================
section("0. the rule, as constants");
// ============================================================
{
    check("0.1 a turn is 30 seconds", SHOT_CLOCK_MS === 30_000);
    check("0.2 three timeouts in a row lose", TIMEOUTS_TO_LOSE === 3);
    check("0.3 the break waits at most 30s for the second table",
        TABLE_READY_WAIT_MS === 30_000);
    check("0.4 a shot sent at the buzzer still lands (grace > 0, "
        + "and small)",
        SHOT_CLOCK_GRACE_MS > 0 && SHOT_CLOCK_GRACE_MS <= 3_000);

    // Read as source, not imported: the service reaches the
    // application database module, and this suite stays clear of
    // it (ApplicationPoolSeveranceTest R1). TurnClockTest already
    // pins the client's phase table against the service's export.
    const { TURN_PHASE } = await import(
        "../../src/game3d/network/TurnClock.js");

    const abandonment = readFileSync(new URL(
        "../services/MatchAbandonmentService.js", import.meta.url), "utf8");

    check("0.5 the phase a running turn reports is the NORMAL phase "
        + "both sides already name",
        NORMAL_TURN_PHASE === TURN_PHASE.NORMAL &&
        /NORMAL: "NORMAL_TURN"/.test(abandonment), NORMAL_TURN_PHASE);

    check("0.6 the shot clock and TURN_TIMEOUT_MS agree",
        /export const TURN_TIMEOUT_MS = 30_000;/.test(abandonment) &&
        SHOT_CLOCK_MS === 30_000);
}

// ============================================================
section("A. the break waits for both tables");
// ============================================================
{
    const t = fakeTimers();
    const { clock, events } = makeClock(t);

    check("A1 a new clock has not started, and reports no deadline",
        clock.started === false &&
        clock.payload().turnDeadline === null &&
        clock.payload().turnPhase === null);

    check("A2 the first table is not enough",
        clock.noteTableReady("A") === false && !clock.started);

    check("A3 a stranger's table counts for nothing",
        clock.noteTableReady("Z") === false);

    check("A4 the same player twice is still one table",
        clock.noteTableReady("A") === false);

    check("A5 the second table says: start now",
        clock.noteTableReady("B") === true);

    check("A6 start() works once",
        clock.start() === true && clock.start() === false &&
        clock.started === true);

    t.advance(TABLE_READY_WAIT_MS + 1);

    check("A7 and once started, the table wait never fires",
        events.starts === 0, String(events.starts));

    check("A8 a table reported after the start changes nothing",
        clock.noteTableReady("A") === false);
}

{
    const t = fakeTimers();
    const { clock, events } = makeClock(t);

    clock.noteTableReady("A");

    t.advance(TABLE_READY_WAIT_MS - 1);

    check("A9 the wait has not run out a millisecond early",
        events.starts === 0);

    t.advance(1);

    check("A10 when it runs out, the server is told to start anyway",
        events.starts === 1 && clock.started === false,
        "starting is the caller's job, so the first turn is armed "
        + "and announced in one place");
}

// ============================================================
section("B. one deadline per turn, a lapse after the grace");
// ============================================================
{
    const t = fakeTimers();
    const { clock, events } = makeClock(t);

    check("B1 no turn can be armed before the clock starts",
        clock.armTurn(0) === null);

    clock.start();

    const first = clock.armTurn(0);

    check("B2 the break's deadline is now + 30s",
        first && first.deadline === t.now() + SHOT_CLOCK_MS,
        JSON.stringify(first));

    const p = clock.payload();

    check("B3 the payload carries serverNow + deadline + phase + "
        + "the window, as a pair the client subtracts",
        p.turnDeadline === first.deadline &&
        p.serverNow === t.now() &&
        p.turnPhase === NORMAL_TURN_PHASE &&
        p.turnWindowMs === SHOT_CLOCK_MS);

    t.advance(SHOT_CLOCK_MS + SHOT_CLOCK_GRACE_MS - 1);

    check("B4 nothing at the deadline itself - the grace is for a "
        + "shot sent at 0.1s",
        events.lapses.length === 0);

    t.advance(1);

    check("B5 the lapse fires once, for that turn",
        events.lapses.length === 1 && events.lapses[0] === first.turnNo,
        JSON.stringify(events.lapses));

    const allowance = 4_000;
    const second = clock.armTurn(allowance);

    check("B6 after a shot, the next 30s start when the balls stop: "
        + "now + replay + 30s",
        second.deadline === t.now() + allowance + SHOT_CLOCK_MS);

    t.advance(allowance + SHOT_CLOCK_MS);

    check("B7 the replay time is not charged to the next player",
        events.lapses.length === 1);

    t.advance(SHOT_CLOCK_GRACE_MS);

    check("B8 and the lapse comes when their own 30s are up",
        events.lapses.length === 2 && events.lapses[1] === second.turnNo);
}

{
    const t = fakeTimers();
    const { clock, events } = makeClock(t);

    clock.start();

    const old = clock.armTurn(0);

    t.advance(10_000);

    const fresh = clock.armTurn(0);

    t.advance(SHOT_CLOCK_MS + SHOT_CLOCK_GRACE_MS - 10_000 + 1);

    check("B9 a new turn cancels the old turn's lapse",
        !events.lapses.includes(old.turnNo) &&
        clock.isCurrent(old.turnNo) === false,
        JSON.stringify(events.lapses));

    t.advance(10_000);

    check("B10 and keeps its own",
        events.lapses.length === 1 && events.lapses[0] === fresh.turnNo);

    clock.armTurn(0);
    clock.halt();

    t.advance(SHOT_CLOCK_MS * 3);

    check("B11 halt(): no lapse, no deadline in the payload",
        events.lapses.length === 1 &&
        clock.payload().turnDeadline === null);

    clock.armTurn(0);
    clock.stop();

    t.advance(SHOT_CLOCK_MS * 3);

    check("B12 stop(): nothing ever fires again, and no timer is "
        + "left pending",
        events.lapses.length === 1 && t.pendingCount() === 0 &&
        clock.armTurn(0) === null &&
        clock.payload().turnDeadline === null);
}

{
    const t = fakeTimers();
    const { clock, events } = makeClock(t);

    clock.stop();
    t.advance(TABLE_READY_WAIT_MS * 2);

    check("B13 a match torn down before its tables arrive never "
        + "asks to start", events.starts === 0 && t.pendingCount() === 0);
}

// ============================================================
section("C. replay allowance and the durable backstop");
// ============================================================
{
    check("C1 nothing to watch, nothing added",
        replayAllowanceMs(0) === 0 && replayAllowanceMs(NaN) === 0 &&
        replayAllowanceMs(-5) === 0);

    check("C2 a 221-frame break is ~3.7s of rolling, plus the pad",
        replayAllowanceMs(221) === Math.round(221 * 1000 / 60) + REPLAY_PAD_MS,
        String(replayAllowanceMs(221)));

    check("C3 a pathological simulation cannot buy a whole minute",
        replayAllowanceMs(3600) === MAX_REPLAY_ALLOWANCE_MS);

    const healthyGap =
        MAX_REPLAY_ALLOWANCE_MS + SHOT_CLOCK_MS + SHOT_CLOCK_GRACE_MS;

    check("C4 the sweep's window is longer than the longest a "
        + "healthy match goes without recording a shot or a timeout "
        + "- it can never beat the clock to a decision",
        idleBackstopMs(SHOT_CLOCK_MS) > healthyGap,
        `${idleBackstopMs(SHOT_CLOCK_MS)} vs ${healthyGap}`);

    check("C5 four shot clocks, and it scales with a test override",
        idleBackstopMs(SHOT_CLOCK_MS) === 4 * SHOT_CLOCK_MS &&
        idleBackstopMs(2_000) === 8_000);

    check("C6 the opening turn's backstop adds the table wait",
        firstTurnBackstopMs(SHOT_CLOCK_MS, TABLE_READY_WAIT_MS) ===
        idleBackstopMs(SHOT_CLOCK_MS) + TABLE_READY_WAIT_MS);
}

// ============================================================
section("D. GameRules: a timeout passes the turn");
// ============================================================
{
    const rules = new GameRules();

    check("D0 a fresh rack: seat 1 to break",
        rules.state === GAME_STATE.BREAK && rules.currentPlayerId === 1);

    const onBreak = rules.passTurnOnTimeout();

    check("D1 on an unbroken rack the opponent takes over the break",
        onBreak && onBreak.breakPassed === true &&
        rules.currentPlayerId === 2 &&
        rules.state === GAME_STATE.BREAK,
        JSON.stringify(onBreak));

    check("D2 with no ball in hand - nobody breaks from anywhere",
        rules.ballInHand === false);

    check("D3 and no shot is counted - there was none",
        rules.shotCount === 0 && rules.lastResult === null);

    rules._setState(GAME_STATE.NEXT_TURN);

    const later = rules.passTurnOnTimeout();

    check("D4 after the break it is a foul: the opponent gets ball "
        + "in hand anywhere",
        later && later.breakPassed === false &&
        rules.currentPlayerId === 1 &&
        rules.ballInHand === true &&
        rules.ballInHandZone === BALL_IN_HAND_ZONE.ANYWHERE &&
        rules.state === GAME_STATE.BALL_IN_HAND,
        JSON.stringify(later));

    const again = rules.passTurnOnTimeout();

    check("D5 timing out while holding ball in hand hands it back",
        again && rules.currentPlayerId === 2 && rules.ballInHand === true);

    rules.gameOver = true;

    check("D6 a decided game has no turn to pass",
        rules.passTurnOnTimeout() === null && rules.currentPlayerId === 2);
}

// ============================================================
section("E. PoolMatchState: timeouts in a row, per player");
// ============================================================

const A = "clock-user-a";
const B = "clock-user-b";

let shotIds = 0;

const SHOT = () => ({
    direction: { x: 0, z: -1 },
    power: 0.6,
    clientShotId: `clock-${++shotIds}`
});

{
    const match = await hush(() => PoolMatchState.create("clock-1", [A, B]));

    check("E0 seat 1 (A) breaks", match.currentUserId === A);

    check("E1 refused for the player who is not on turn",
        match.applyTurnTimeout(B, TIMEOUTS_TO_LOSE).applied === false &&
        match.currentUserId === A);

    match.shotInProgress = true;

    check("E2 refused while a shot is in flight - it beat the buzzer",
        match.applyTurnTimeout(A, TIMEOUTS_TO_LOSE).reason ===
        SHOT_REJECT.SHOT_IN_PROGRESS && match.currentUserId === A);

    match.shotInProgress = false;

    const one = match.applyTurnTimeout(A, TIMEOUTS_TO_LOSE);

    check("E3 A's first timeout: a foul, B now breaks",
        one.applied && !one.forfeit && one.streak === 1 &&
        one.passed && one.passed.breakPassed === true &&
        match.currentUserId === B,
        JSON.stringify(one));

    check("E4 the sync a client receives says whose turn it is",
        match.toSyncState().currentPlayerId === B &&
        match.toSyncState().ballInHand === false);

    // B breaks for real.
    const shot = SHOT();
    const verdict = match.validateShot(B, shot);
    match.beginShot(shot);
    await hush(() => match.resolveShot(shot.direction, shot.power));

    check("E5 B's break is accepted and resolves",
        verdict.accepted === true && match.shotInProgress === false);

    // Whoever is on turn now times out twice in their own turns.
    const first = match.currentUserId;
    const other = first === A ? B : A;

    if (match.rules.ballInHand) {
        // Not a timeout: clear a break foul's placement so the
        // turn is a plain one.
        match.rules.clearBallInHand();
    }

    const t1 = match.applyTurnTimeout(first, TIMEOUTS_TO_LOSE);

    check("E6 after the break, a timeout gives ball in hand anywhere",
        t1.applied && !t1.forfeit &&
        match.currentUserId === other &&
        match.rules.ballInHand === true &&
        match.rules.ballInHandZone === BALL_IN_HAND_ZONE.ANYWHERE,
        JSON.stringify(t1));

    const t2 = match.applyTurnTimeout(other, TIMEOUTS_TO_LOSE);

    check("E7 timeouts are counted per player",
        t2.applied && t2.streak === 1 && match.currentUserId === first);

    const streakOfFirstBefore = match.timeoutStreaks.get(first);

    check("E8 the first player's count is where they left it",
        streakOfFirstBefore === (first === A ? 2 : 1),
        String(streakOfFirstBefore));

    // A shot ends a run: clear the ball in hand and shoot.
    match.rules.clearBallInHand();
    const shot2 = SHOT();
    match.beginShot(shot2);

    check("E9 taking a shot clears that player's run of timeouts",
        !match.timeoutStreaks.has(first));

    await hush(() => match.resolveShot(shot2.direction, shot2.power));
}

{
    const match = await hush(() => PoolMatchState.create("clock-2", [A, B]));

    // A times out on the break, then B and A trade timeouts.
    const r1 = match.applyTurnTimeout(A, TIMEOUTS_TO_LOSE);
    const r2 = match.applyTurnTimeout(B, TIMEOUTS_TO_LOSE);
    const r3 = match.applyTurnTimeout(A, TIMEOUTS_TO_LOSE);
    const r4 = match.applyTurnTimeout(B, TIMEOUTS_TO_LOSE);

    check("E10 four timeouts, none a forfeit yet",
        [r1, r2, r3, r4].every((r) => r.applied && !r.forfeit) &&
        match.timeoutStreaks.get(A) === 2 &&
        match.timeoutStreaks.get(B) === 2);

    const before = match.toSyncState();
    const r5 = match.applyTurnTimeout(A, TIMEOUTS_TO_LOSE);

    check("E11 A's third in a row: a forfeit, B named the winner",
        r5.applied && r5.forfeit === true && r5.streak === 3 &&
        r5.winnerUserId === B,
        JSON.stringify(r5));

    const after = match.toSyncState();

    check("E12 and the board is left exactly as it was - ending a "
        + "match moves money, which is the settlement's decision",
        after.currentPlayerId === before.currentPlayerId &&
        after.ballInHand === before.ballInHand &&
        after.gameOver === false && match.rules.gameOver === false);

    const passed = match.passTurnAfterTimeout();

    check("E13 if that settlement is refused, the turn passes like "
        + "any other timeout",
        passed && match.currentUserId === B);
}

// ============================================================
section("F. server.js wiring, read as source");
// ============================================================

const SERVER = readFileSync(
    new URL("../server.js", import.meta.url), "utf8");

/** The balanced { ... } block starting at the first brace after `at`. */
function blockAt(src, at) {
    if (at < 0) {
        return "";
    }
    const open = src.indexOf("{", at);
    let depth = 0;
    for (let i = open; i < src.length; i += 1) {
        if (src[i] === "{") depth += 1;
        if (src[i] === "}") {
            depth -= 1;
            if (depth === 0) {
                return src.slice(at, i + 1);
            }
        }
    }
    return "";
}

const fn = (name) => blockAt(SERVER, SERVER.indexOf(`function ${name}(`));

const handler = (event) => blockAt(
    SERVER, SERVER.search(new RegExp(
        `socket\\.on\\(\\s*"${event.replace(/[.:]/g, "\\$&")}"`)));

{
    // Wave 18 (2026-12-16) dated pin update: the restart
    // restore is the second mirror/clock creation site. Both
    // sites must create the clock with the stamps, in the same
    // shape - a restored match with a mirror but no clock (or
    // the reverse) would strand its turn.
    // ---- RE-BASELINED 2026-12-31 (disclosed House Computer paid
    // fallback): startAuthoritativeGame is a third start path (it
    // starts a bot seat whose READY never arrives through the
    // socket handler), and it creates the same clock + stamps. ----
    check("F1 every live match gets its clock where its mirror is "
        + "made - all three matchTurnStamps.set sites (ready + restore + house start)",
        (SERVER.match(/matchTurnStamps\.set\(/g) || []).length === 3 &&
        /matchTurnStamps\.set\(matchId, \{\s*startedAt,\s*lastActivityAt: startedAt,\s*clock: createShotClock\(/
            .test(SERVER) &&
        fn("doRestorePlayingMatch").includes(
            "clock: createShotClock(matchId, orderedUserIds)") &&
        fn("startAuthoritativeGame").includes(
            "createShotClock(") &&
        fn("startAuthoritativeGame").includes(
            "matchTurnStamps.set(matchId, {"));

    check("F2 every teardown stops it: forgetMatchTurnStamps stops "
        + "the clock before dropping the entry",
        /stamps\.clock\.stop\(\)/.test(fn("forgetMatchTurnStamps")));

    const sync = handler("pool:syncState");

    check("F3 a player's board request is them reaching the table; "
        + "the second one starts the clock",
        /noteTableReady\(socket\.data\.userId\)/.test(sync) &&
        /startShotClock\(game\.matchId\)/.test(sync));

    check("F4 and that happens before the sync is emitted, with "
        + "nothing awaited in front of the board",
        sync.indexOf("noteTableReady") > -1 &&
        sync.indexOf("noteTableReady") <
            sync.indexOf('socket.emit("pool:syncState"') &&
        // Comments stripped: the handler's own notes talk about
        // what is "awaited", which is the point, not a violation.
        !/\bawait\b/.test(sync.slice(
            sync.indexOf("noteTableReady"),
            sync.indexOf('socket.emit("pool:syncState"'))
            .replace(/\/\/.*$/gm, "")));

    const shot = handler("pool:shot");

    const refusal = fn("shotClockRefusal");

    check("F5 a shot is refused before the clock starts, and while "
        + "a third timeout is being settled",
        /const clockRefusal = shotClockRefusal\(matchId\);/.test(shot) &&
        /if \(!clock\.started\) \{\s*return SHOT_REJECT\.WAITING_FOR_OPPONENT;/
            .test(refusal) &&
        /if \(clock\.settling\) \{\s*return SHOT_REJECT\.TIME_EXPIRED;/
            .test(refusal));

    check("F6 that check runs before the shot is judged or admitted",
        shot.indexOf("shotClockRefusal(matchId)") > -1 &&
        shot.indexOf("shotClockRefusal(matchId)") <
            shot.indexOf("game.validateShot(") &&
        shot.indexOf("game.validateShot(") <
            shot.indexOf("game.beginShot("));

    check("F7 a resolved shot arms the next turn with the replay "
        + "allowance from the server's own step count",
        /armNextTurn\(\s*matchId,\s*replayAllowanceMs\(result\.simulationSteps\)\s*\)/
            .test(shot));

    check("F8 and the turn change carries that same deadline",
        /"pool:turnChanged",\s*\{[\s\S]{0,200}?\.\.\.turnDeadlinePayload\(matchId\)/
            .test(shot) &&
        !/TURN_TIMEOUT_MS/.test(shot));

    check("F9 the countdown players see is read from the clock",
        /stamps\.clock\.payload\(\)/.test(fn("turnDeadlinePayload")));

    const lapse = fn("onShotClockLapsed");

    check("F10 a lapse re-checks the live board before acting",
        /clock\.isCurrent\(turnNo\)/.test(lapse) &&
        /game\.shotInProgress/.test(lapse) &&
        /game\.applyTurnTimeout\(userId, TIMEOUTS_TO_LOSE\)/.test(lapse));

    check("F11 the third timeout reaches money ONLY through "
        + "settlePaidMatch with requireIdleSince - the durable guard "
        + "decides",
        /settlePaidMatch\(matchId, verdict\.winnerUserId, \{\s*requireIdleSince: \{\s*userId,\s*timeoutMs: SHOT_CLOCK_LENGTH_MS\s*\}\s*\}\)/
            .test(lapse) &&
        !/MatchSettlementService/.test(lapse));

    check("F12 and records no activity before settling, so the guard "
        + "sees the turn exactly as idle as it is",
        lapse.indexOf("clock.settling = true") > -1 &&
        !/recordMatchActivity/.test(lapse.slice(
            lapse.indexOf("clock.settling = true"),
            lapse.indexOf("settlePaidMatch("))));

    const settle = fn("settlePaidMatch");

    check("F13 a refused timeout forfeit is play-on, not a game over",
        /Boolean\(options && options\.requireIdleSince\)/.test(settle) &&
        /no longer idle\|abandonment path owns this match/.test(settle));

    check("F14 a timeout records activity in exactly one place, the "
        + "server's own foul announcement",
        /recordMatchActivity\(matchId\)/.test(fn("announceTimeoutFoul")) &&
        !/recordMatchActivity/.test(handler("pool:syncState")) &&
        !/recordMatchActivity/.test(fn("startShotClock")));

    check("F15 the durable sweep is a backstop behind the clock",
        /const SWEEP_TURN_BACKSTOP_MS = idleBackstopMs\(SHOT_CLOCK_LENGTH_MS\);/
            .test(SERVER) &&
        /SWEEP_FIRST_TURN_BACKSTOP_MS =\s*firstTurnBackstopMs\(SHOT_CLOCK_LENGTH_MS, TABLE_READY_WAIT_MS\);/
            .test(SERVER) &&
        /new MatchAbandonmentService\(\{[\s\S]{0,400}?turnTimeoutMs: SWEEP_TURN_BACKSTOP_MS,\s*firstTurnTimeoutMs: SWEEP_FIRST_TURN_BACKSTOP_MS,/
            .test(SERVER));

    check("F16 the test-only seam scales the shot clock, read once",
        (SERVER.replace("function resolveTurnTimeoutOverrideMs()", "")
            .match(/resolveTurnTimeoutOverrideMs\(\)/g) || [])
            .length === 1 &&
        /const SHOT_CLOCK_LENGTH_MS =/.test(SERVER));
}

real.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
