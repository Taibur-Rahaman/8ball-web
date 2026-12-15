// ============================================================
// PLAYING DISCONNECT GRACE TIMER
// ============================================================
//
// Exercises the REAL PlayerDisconnectGrace against REAL
// PoolMatchState instances, a fake scheduler and a recording
// settlement spy. No database, no sockets, no Rapier, and NO
// REAL WAITING - time is advanced deterministically, so the
// 119,999 / +1 boundary is exact rather than approximate.
//
// PoolMatchState is constructed directly rather than through
// create(), which would boot Rapier's WASM. `rules` normally
// proxies to the simulation, so a plain `rules` object is defined
// on the instance for the gameOver interlock; everything else -
// userIds, seatOf, isPlayer, the disconnected Set - is the real
// class.
//
// Run: node server/tests/PlayerDisconnectGraceTest.js

import { readFile } from "node:fs/promises";

import PoolMatchState from "../game/PoolMatchState.js";

import PlayerDisconnectGrace, {
    PLAYING_DISCONNECT_GRACE_MS,
    GRACE_DECLINED,
    GRACE_OUTCOME
} from "../net/PlayerDisconnectGrace.js";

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

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const CAROL = "33333333-3333-4333-8333-333333333333";

const M1 = "aaaaaaaa-0000-4000-8000-000000000001";
const M2 = "aaaaaaaa-0000-4000-8000-000000000002";

// ------------------------------------------------------------

/** Deterministic clock. advance(ms) fires everything now due. */
function makeScheduler() {

    let now = 0;
    let nextId = 1;

    const pending = new Map();

    return {
        get now() { return now; },
        get count() { return pending.size; },

        setTimeout(fn, ms) {
            const id = nextId++;
            pending.set(id, { fn, at: now + ms, ms });
            return id;
        },

        clearTimeout(id) {
            pending.delete(id);
        },

        /** ms scheduled for the most recent timer. */
        lastDelay() {
            const all = [...pending.values()];
            return all.length ? all[all.length - 1].ms : null;
        },

        async advance(ms) {
            now += ms;
            const due = [...pending.entries()]
                .filter(([, t]) => t.at <= now)
                .sort((a, b) => a[1].at - b[1].at);
            for (const [id, t] of due) {
                pending.delete(id);
                await t.fn();
            }
        },

        /** Deliver a callback a SECOND time, without removing it. */
        async redeliver() {
            const all = [...pending.values()];
            if (!all.length) return;
            await all[all.length - 1].fn();
        }
    };

}

function makeGame(matchId, userIds, { gameOver = false } = {}) {

    const game = new PoolMatchState(matchId, userIds);

    // `rules` is normally a getter onto the simulation, which is
    // null here. Shadow it with the one field the interlock reads.
    Object.defineProperty(game, "rules", {
        value: { gameOver },
        writable: true,
        configurable: true
    });

    return game;

}

function makeLogger() {
    const lines = [];
    const push = (kind) => (...a) =>
        lines.push({ kind, text: a.join(" ") });
    return {
        lines,
        log: push("log"),
        warn: push("warn"),
        error: push("error"),
        text() { return lines.map((l) => l.text).join("\n"); }
    };
}

function makeSettler(impl = null) {
    const calls = [];
    const fn = async (matchId, winnerId, ...rest) => {
        calls.push({ matchId, winnerId, rest });
        if (impl) return impl(matchId, winnerId);
        return { success: true };
    };
    fn.calls = calls;
    return fn;
}

function build({
    games = [[M1, [ALICE, BOB]]],
    settler = makeSettler(),
    gameOver = false
} = {}) {

    const poolGames = new Map();

    for (const [id, users] of games) {
        poolGames.set(id, makeGame(id, users, { gameOver }));
    }

    const scheduler = makeScheduler();
    const logger = makeLogger();

    const grace = new PlayerDisconnectGrace({
        poolGames, settleMatch: settler, scheduler, logger
    });

    return { grace, poolGames, scheduler, logger, settler };

}

/** Mirrors the disconnect flow: mark away, then arm. */
function drop(t, userId, matchId = M1) {
    t.poolGames.get(matchId).markDisconnected(userId);
    return t.grace.arm(matchId, userId);
}

console.log("\nPLAYING DISCONNECT GRACE\n");

// ============================================================
section("1-3. arming");
// ============================================================

{
    const t = build();

    const r = drop(t, ALICE);

    check("1a arms exactly one timer",
        r.armed === true && t.grace.size === 1 &&
        t.scheduler.count === 1,
        JSON.stringify(r));

    check("1b keyed by match AND user",
        t.grace.has(M1, ALICE) === true &&
        t.grace.has(M1, BOB) === false &&
        t.grace.has(M2, ALICE) === false);

    check("2  the delay is exactly 120,000 ms",
        t.scheduler.lastDelay() === 120_000 &&
        PLAYING_DISCONNECT_GRACE_MS === 120_000,
        String(t.scheduler.lastDelay()));

    const again = t.grace.arm(M1, ALICE);

    check("3a a duplicate arm is refused",
        again.armed === false &&
        again.reason === GRACE_DECLINED.ALREADY_ARMED);

    check("3b and does NOT replace the original",
        t.grace.size === 1 && t.scheduler.count === 1,
        `timers=${t.grace.size} scheduled=${t.scheduler.count}`);
}

section("3c. deadlineFor - the lobby countdown reads this clock");

{
    const t = build();

    check("3c no timer armed -> no deadline",
        t.grace.deadlineFor(M1, ALICE) === null);

    const before = Date.now();
    drop(t, ALICE);
    const after = Date.now();
    const deadline = t.grace.deadlineFor(M1, ALICE);

    check("3d armed deadline is armedAt + the 120s grace",
        deadline >= before + PLAYING_DISCONNECT_GRACE_MS &&
        deadline <= after + PLAYING_DISCONNECT_GRACE_MS,
        String(deadline));

    check("3e the deadline is this player's only, not the opponent's",
        t.grace.deadlineFor(M1, BOB) === null &&
        t.grace.deadlineFor(M2, ALICE) === null);

    t.grace.cancel(M1, ALICE);
    check("3f cancelling (reconnect) clears the deadline",
        t.grace.deadlineFor(M1, ALICE) === null);
}

// ============================================================
section("4, 13-16. refusals");
// ============================================================

{
    const t = build();

    check("13/14/15 a match not in poolGames never arms",
        t.grace.arm("no-such-match", ALICE).reason ===
            GRACE_DECLINED.NO_GAME &&
        t.grace.size === 0,
        "WAITING, FINISHED and CANCELLED matches are never in " +
        "poolGames - the map is filled at start and deleted at " +
        "settle - so this single check covers all three");

    check("4  a non-player cannot be armed",
        t.grace.arm(M1, CAROL).reason ===
            GRACE_DECLINED.NOT_A_PLAYER &&
        t.grace.size === 0);

    check("4b missing identity is refused",
        t.grace.arm(null, ALICE).reason ===
            GRACE_DECLINED.NO_IDENTITY &&
        t.grace.arm(M1, null).reason ===
            GRACE_DECLINED.NO_IDENTITY &&
        t.grace.size === 0);
}

{
    const t = build({ gameOver: true });

    const r = drop(t, ALICE);

    check("16 gameOver=true does NOT arm",
        r.armed === false &&
        r.reason === GRACE_DECLINED.GAME_OVER &&
        t.grace.size === 0 && t.scheduler.count === 0,
        JSON.stringify(r));
}

// ============================================================
section("5-8. the boundary");
// ============================================================

{
    const t = build();

    drop(t, ALICE);

    await t.scheduler.advance(119_999);

    check("7  119,999 ms does NOT fire",
        t.settler.calls.length === 0 && t.grace.size === 1);

    await t.scheduler.advance(1);

    check("8a +1 ms fires",
        t.settler.calls.length === 1,
        JSON.stringify(t.settler.calls));

    check("8b exactly once",
        t.settler.calls.length === 1 &&
        t.grace.stats.settled === 1);

    check("21 the timer entry is removed after firing",
        t.grace.size === 0 && t.grace.has(M1, ALICE) === false);
}

{
    const t = build();

    drop(t, ALICE);

    check("5  reconnect before expiry cancels",
        t.grace.cancel(M1, ALICE) === true &&
        t.grace.size === 0);

    check("22 the entry and the scheduled callback are both gone",
        t.scheduler.count === 0 &&
        t.grace.has(M1, ALICE) === false);

    await t.scheduler.advance(200_000);

    check("6  reconnect produces ZERO settlement calls",
        t.settler.calls.length === 0,
        JSON.stringify(t.settler.calls));

    check("6b cancelling a timer that does not exist is false",
        t.grace.cancel(M1, ALICE) === false &&
        t.grace.cancel(M2, CAROL) === false);
}

// ============================================================
section("9-12. winner derivation");
// ============================================================

{
    const t = build();

    drop(t, ALICE);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("9  the opponent is derived from game.userIds",
        t.settler.calls.length === 1 &&
        t.settler.calls[0].matchId === M1 &&
        t.settler.calls[0].winnerId === BOB,
        JSON.stringify(t.settler.calls[0]));

    check("9b the disconnected player never wins",
        t.settler.calls[0].winnerId !== ALICE);

    // ---- P1F-96: exactly ONE more argument, and it is the loser ----
    //
    // Was "nothing else is passed". P1F-96 deliberately passes the
    // expiring timer's own verified userId as loserId, so the
    // settlement can re-check left_at under the seat lock. The check
    // stays exact: one extra argument, that value, nothing more.
    check("9c the ONLY extra argument is the loser - the expiring " +
        "timer's own userId",
        t.settler.calls[0].rest.length === 1 &&
        t.settler.calls[0].rest[0] === ALICE,
        JSON.stringify(t.settler.calls[0].rest));

    check("9c2 the loser passed is never the winner",
        t.settler.calls[0].rest[0] !== t.settler.calls[0].winnerId,
        JSON.stringify(t.settler.calls[0]));
}

{
    // Seat 2 dropping must hand it to seat 1, not to seat 1 by
    // luck of array order.
    const t = build();

    drop(t, BOB);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("9d works from either seat",
        t.settler.calls[0].winnerId === ALICE);

    check("9d2 and the loser is the seat-2 player whose timer expired",
        t.settler.calls[0].rest.length === 1 &&
        t.settler.calls[0].rest[0] === BOB,
        JSON.stringify(t.settler.calls[0].rest));
}

{
    // A seat count that is not 2 must NOT produce a guess.
    const t = build({ games: [[M1, [ALICE, BOB, CAROL]]] });

    drop(t, ALICE);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("11 an ambiguous opponent prevents settlement",
        t.settler.calls.length === 0,
        JSON.stringify(t.settler.calls));

    check("11b and says so, without inventing a winner",
        /cannot derive a single opponent/.test(t.logger.text()),
        t.logger.text());

    check("11c the timer is still removed",
        t.grace.size === 0);
}

{
    const t = build({ games: [[M1, [ALICE]]] });

    drop(t, ALICE);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("11d a lone player is not a forfeit",
        t.settler.calls.length === 0 && t.grace.size === 0);
}

{
    // The match vanished while the clock ran - settled, or lost
    // to a restart.
    const t = build();

    drop(t, ALICE);

    t.poolGames.delete(M1);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("12 a missing PoolMatchState prevents settlement",
        t.settler.calls.length === 0 && t.grace.size === 0);
}

// ============================================================
section("17-20. races at expiry");
// ============================================================

{
    // THE mandatory interlock: decided while the clock ran.
    const t = build();

    drop(t, ALICE);

    t.poolGames.get(M1).rules.gameOver = true;

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("17 gameOver before expiry -> NO forfeit settlement",
        t.settler.calls.length === 0,
        JSON.stringify(t.settler.calls));

    check("17b normal settlement is left to win the race",
        t.grace.size === 0 &&
        /GAME_OVER/.test(t.logger.text()));
}

{
    // Came back without cancel() being called.
    const t = build();

    drop(t, ALICE);

    t.poolGames.get(M1).markConnected(ALICE);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("17c a reconnected player is not forfeited",
        t.settler.calls.length === 0 &&
        /RECONNECTED/.test(t.logger.text()));
}

{
    // A scheduler that delivers the same callback twice.
    const t = build();

    drop(t, ALICE);

    await Promise.all([
        t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS),
        t.grace._fire(M1, ALICE),
        t.grace._fire(M1, ALICE)
    ]);

    check("18 duplicate timeout callbacks settle at most once",
        t.settler.calls.length === 1,
        JSON.stringify(t.settler.calls));

    // And a later manual re-fire, after the entry is gone.
    await t.grace._fire(M1, ALICE);

    check("18b a late re-fire cannot settle again",
        t.settler.calls.length === 1,
        JSON.stringify(t.settler.calls));
}

{
    const t = build({
        settler: makeSettler(() => {
            throw new Error(
                "Match X is already FINISHED; refusing to settle " +
                "it twice."
            );
        })
    });

    drop(t, ALICE);

    let threw = false;

    try {
        await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);
    } catch {
        threw = true;
    }

    check("19 'already finished' is treated as benign",
        threw === false &&
        t.logger.lines.some(
            (l) => l.kind === "warn" && /already/i.test(l.text)),
        t.logger.text());

    check("19b no error was logged for a benign race",
        !t.logger.lines.some((l) => l.kind === "error"));
}

{
    const t = build({
        settler: makeSettler(() => {
            throw new Error("connection terminated unexpectedly");
        })
    });

    drop(t, ALICE);

    let threw = false;

    try {
        await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);
    } catch {
        threw = true;
    }

    check("20 a settlement failure does not crash",
        threw === false);

    check("20b it is logged as a real error",
        t.logger.lines.some((l) => l.kind === "error"),
        t.logger.text());

    check("20c and is NOT retried from the timer",
        t.settler.calls.length === 1 && t.grace.size === 0,
        "recovery belongs to the durable sweep, a later phase");
}

// ============================================================
section("23-26. independence");
// ============================================================

{
    const t = build({
        games: [[M1, [ALICE, BOB]], [M2, [ALICE, CAROL]]]
    });

    drop(t, ALICE, M1);
    drop(t, ALICE, M2);

    check("23a one user, two matches, two timers",
        t.grace.size === 2 &&
        t.grace.has(M1, ALICE) && t.grace.has(M2, ALICE));

    t.grace.cancel(M1, ALICE);

    check("23b cancelling one leaves the other armed",
        t.grace.has(M1, ALICE) === false &&
        t.grace.has(M2, ALICE) === true,
        "this is why the key is matchId+userId, never userId");

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("23c only the surviving timer settles",
        t.settler.calls.length === 1 &&
        t.settler.calls[0].matchId === M2 &&
        t.settler.calls[0].winnerId === CAROL,
        JSON.stringify(t.settler.calls));

    check("23d the loser is keyed to the timer's OWN match - ALICE in " +
        "M2, never a loser borrowed from the cancelled M1 timer",
        t.settler.calls.length === 1 &&
        t.settler.calls[0].rest.length === 1 &&
        t.settler.calls[0].rest[0] === ALICE,
        JSON.stringify(t.settler.calls));
}

{
    const t = build();

    drop(t, ALICE);
    drop(t, BOB);

    check("24a both players can be on the clock",
        t.grace.size === 2);

    t.grace.cancel(M1, BOB);

    check("24b cancelling one does not touch the other",
        t.grace.has(M1, ALICE) === true && t.grace.size === 1);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    // ---- CHANGED IN CP536 (deliberately) ----
    //
    // This used to assert that the remaining timer forfeits to
    // BOB. But cancel() alone is not a reconnect: BOB is still in
    // game.disconnected, because only the genuine reconnect path
    // (markConnected) clears it. Both players are therefore away
    // at expiry, and the confirmed policy is a BOTH_ABANDONED void
    // by the durable sweep - never a payout to an absent player.
    check("24c the remaining timer does NOT pay an absent opponent",
        t.settler.calls.length === 0 &&
        t.poolGames.get(M1).disconnected.has(BOB) === true,
        JSON.stringify(t.settler.calls));

    check("24d it declines with OPPONENT_ABSENT",
        /expiry declined match=\S+ reason=OPPONENT_ABSENT/
            .test(t.logger.text()),
        t.logger.text());
}

{
    // Reconnect after the match already resolved.
    const t = build();

    drop(t, ALICE);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    t.poolGames.delete(M1);

    check("25 reconnect after settlement resurrects nothing",
        t.grace.cancel(M1, ALICE) === false &&
        t.grace.size === 0 &&
        t.grace.arm(M1, ALICE).reason === GRACE_DECLINED.NO_GAME,
        "no game, no timer, no second settlement");

    check("25b still exactly one settlement overall",
        t.settler.calls.length === 1);
}

{
    // A stale duplicate socket produces no arm at all - the
    // 17.11a ownership rule decides that, and the existing timer
    // must survive it untouched.
    const t = build();

    drop(t, ALICE);

    // Read through the public surface rather than guessing the
    // internal key format.
    const entryBefore = [...t.grace.timers.values()][0];
    const armedAt = entryBefore.armedAt;
    const handleBefore = entryBefore.handle;

    const dup = t.grace.arm(M1, ALICE);

    const entryAfter = [...t.grace.timers.values()][0];

    check("26 a duplicate disconnect leaves the timer alone",
        dup.armed === false &&
        t.grace.size === 1 &&
        entryAfter.armedAt === armedAt &&
        entryAfter.handle === handleBefore,
        "the original clock must not be restarted");
}

// ============================================================
section("cleanup + shutdown");
// ============================================================

{
    const t = build({
        games: [[M1, [ALICE, BOB]], [M2, [ALICE, CAROL]]]
    });

    drop(t, ALICE, M1);
    drop(t, BOB, M1);
    drop(t, ALICE, M2);

    check("C1 clearAll removes every handle",
        t.grace.clearAll() === 3 &&
        t.grace.size === 0 &&
        t.scheduler.count === 0);

    await t.scheduler.advance(500_000);

    check("C2 nothing fires after clearAll",
        t.settler.calls.length === 0);

    check("C3 clear() is an alias for cancel()",
        typeof t.grace.clear === "function");
}

// ============================================================
section("10, 16-sec. security - identity is server-derived");
// ============================================================

{
    // arm() accepts only (matchId, userId). Anything a client
    // might smuggle alongside must be unreachable - there is no
    // third parameter to read it from.
    const t = build();

    t.poolGames.get(M1).markDisconnected(ALICE);

    const hostile = new Proxy({
        matchId: M1,
        userId: ALICE,
        winnerId: ALICE,
        winner: ALICE,
        forfeit: true
    }, {
        get(target, prop) {
            if (prop === "winnerId" || prop === "winner" ||
                prop === "forfeit") {
                throw new Error(
                    `client-supplied "${String(prop)}" was READ`
                );
            }
            return target[prop];
        }
    });

    let readHostile = false;

    try {
        t.grace.arm(hostile.matchId, hostile.userId, hostile);
    } catch (error) {
        readHostile = /was READ/.test(error.message);
    }

    check("10a arm ignores any extra client-shaped argument",
        readHostile === false && t.grace.size === 1);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("10b the winner is STILL the server-derived opponent",
        t.settler.calls.length === 1 &&
        t.settler.calls[0].winnerId === BOB,
        "a client naming itself winner changed nothing");

    check("10e the loser is the timer's armed userId, and nothing " +
        "from the client-shaped object reached settlement",
        t.settler.calls.length === 1 &&
        t.settler.calls[0].rest.length === 1 &&
        t.settler.calls[0].rest[0] === ALICE &&
        typeof t.settler.calls[0].rest[0] === "string",
        JSON.stringify(t.settler.calls));

    check("10c arm() takes exactly two parameters",
        PlayerDisconnectGrace.prototype.arm.length === 2,
        String(PlayerDisconnectGrace.prototype.arm.length));

    check("10d cancel() takes exactly two parameters",
        PlayerDisconnectGrace.prototype.cancel.length === 2);
}

// ============================================================
section("27. the module touches nothing it should not");
// ============================================================

{
    const src = await readFile(
        new URL("../net/PlayerDisconnectGrace.js", import.meta.url),
        "utf8"
    );

    const code = src.split("\n").filter((line) => {
        const t = line.trim();
        return !t.startsWith("//") && !t.startsWith("*") &&
            !t.startsWith("/*");
    }).join("\n");

    check("27a no pg / database import",
        !/from ["'].*(database|pg)["']|require\(/.test(code));

    check("27b no SQL",
        !/SELECT |UPDATE |INSERT |DELETE FROM|BEGIN|COMMIT/
            .test(code));

    // Prose in a log message ("Escrows remain LOCKED") is fine;
    // an actual money service reference is not.
    check("27c no wallet or escrow service is reachable",
        !/WalletService|EscrowService|BalanceService|PrizeService/
            .test(code) &&
        !/\.(credit|debit|lockFunds|refund|releaseToWinner)\(/
            .test(code));

    check("27d no ledger types",
        !/MATCH_WIN|MATCH_LOSS|MATCH_REFUND|MATCH_ENTRY/
            .test(code));

    check("27e no UI, socket or io dependency",
        !/socket|io\.to|document|window/i.test(code));

    check("27f it imports NOTHING",
        !/^import /m.test(code),
        "every dependency is injected");

    check("27g the grace constant is defined exactly once",
        (code.match(/120_000|120000/g) || []).length === 1,
        String((code.match(/120_000|120000/g) || []).length));
}

// ============================================================
section("28. scope tripwires - server.js");
// ============================================================

{
    const serverSrc = await readFile(
        new URL("../server.js", import.meta.url), "utf8"
    );

    check("28a the grace timer is wired to the disconnect flow",
        /playerGrace\.arm\(matchId, socket\.data\.userId\)/
            .test(serverSrc),
        "identity must come from the verified handshake");

    check("28b armed only from the handler's own result",
        /for \(const matchId of outcome\.markedDisconnected\)/
            .test(serverSrc),
        "so the 17.11a ownership rule governs arming too");

    check("28c reconnect cancels with the verified identity",
        /playerGrace\.cancel\(game\.matchId, socket\.data\.userId\)/
            .test(serverSrc));

    // ---- UPDATED IN P1F-97 FOR P1F-96 ----
    //
    // Still the EXISTING path - settlePaidMatch, the same function a
    // normal game over calls - but the grace wiring now receives the
    // timer's loser and passes it into the durable presence re-check.
    // The regex pins the whole call, including graceMs 0, so the
    // option cannot drift or be dropped silently.
    check("28d settlement is the EXISTING path, not a new one - and " +
        "the grace wiring forwards the loser into requireAbandonedBy " +
        "with graceMs 0",
        /settleMatch:\s*\(matchId, winnerId, loserId\) =>\s*\{[\s\S]{0,700}?return settlePaidMatch\(matchId, winnerId, \{\s*requireAbandonedBy: \{ userId: loserId, graceMs: 0 \}\s*\}\);/
            .test(serverSrc),
        "no second money implementation");

    // Only the grace wiring passes a third argument. The definition
    // itself is excluded; every other call - the normal game over in
    // particular - must still pass exactly (matchId, winnerId).
    const serverCalls = serverSrc
        .replace("function settlePaidMatch(", "function __def__(")
        .match(/settlePaidMatch\([^;]*?\)/g) || [];

    const threeArgCalls = serverCalls.filter((c) =>
        /^settlePaidMatch\(\s*[\w.]+\s*,\s*[\w.]+\s*,/.test(c));

    // ---- UPDATED FOR THE SHOT CLOCK (2026-12-06) ----
    //
    // A second caller passes options now: the shot clock's third
    // timeout in a row, with requireIdleSince - the durable
    // idle guard, as the grace wiring carries the durable presence
    // guard. Still exactly these two, each with its own guard.
    check("28d2 exactly TWO settlePaidMatch calls pass options: the " +
        "grace wiring and the shot clock's timeout forfeit",
        threeArgCalls.length === 2 &&
        threeArgCalls.some((c) =>
            /settlePaidMatch\(matchId, winnerId, \{/.test(c)) &&
        threeArgCalls.some((c) =>
            /settlePaidMatch\(matchId, verdict\.winnerUserId, \{\s*requireIdleSince:/
                .test(c)),
        JSON.stringify(threeArgCalls));

    check("28d3 the normal game over still settles with exactly two " +
        "arguments",
        /settlePaidMatch\(matchId, result\.winnerId\);/.test(serverSrc));

    // Written in 17.11b-2, when a PLAYING reaper was explicitly
    // out of scope. 17.11c added it, so this is inverted rather
    // than removed: the durable sweep must exist AND must reach
    // the money through the same settlement path this timer does.
    check("28e the durable PLAYING sweep exists alongside " +
        "the timer",
        /startAbandonmentSweep/.test(serverSrc) &&
        /MatchAbandonmentService/.test(serverSrc));

    check("28f the WAITING reaper is untouched",
        /MatchmakingService\.reapStaleWaitingMatches\(\)/
            .test(serverSrc) &&
        /REAPER_INTERVAL_MS = 60_000/.test(serverSrc));

    // Same story: 17.11c added startup reconciliation. What must
    // remain true is that it WAITS - a restart must never forfeit
    // a healthy match just because poolGames came back empty.
    check("28g startup reconciliation waits for the boot grace",
        /PLAYING_RECONCILIATION_BOOT_GRACE_MS/.test(serverSrc) &&
        /setTimeout\(\(\) => \{[\s\S]{0,200}?runAbandonmentOnce\("startup"\)/
            .test(serverSrc),
        "the first pass is scheduled, not run at boot");

    check("28h left_at persistence from 17.11b-1 is unchanged",
        /persistLeft:\s*recordPlayerLeft/.test(serverSrc) &&
        /clearPlayerLeft\(game\.matchId, socket\.data\.userId\)/
            .test(serverSrc));

    check("28i Play is still not enabled anywhere",
        !/setPlayEnabled\(true\)/.test(serverSrc));

    const main3d = await readFile(
        new URL("../../src/game3d/main3d.js", import.meta.url),
        "utf8"
    ).catch(() => "");

    // The comment in main3d.js literally says "NOT calling
    // lobbyView.setPlayEnabled(true)", so the negative check has
    // to run against code with comments stripped.
    const main3dCode = main3d.split("\n").filter((line) => {
        const t = line.trim();
        return !t.startsWith("//") && !t.startsWith("*") &&
            !t.startsWith("/*");
    }).join("\n");

    // The load-bearing half is the NEGATIVE: no executable
    // setPlayEnabled anywhere. The comment-text half was matched
    // on wording that 17.11h-3 rewrote when the matchmaking flow
    // was wired, so it now matches the current sentence instead
    // of a phrase that no longer exists.
    // ---- INVERTED IN THE ACTIVATION COMMIT ----
    //
    // Asserted that Play was still OFF. That was a product
    // state, not a safety property, and it has deliberately
    // changed. The property kept is the one that always
    // mattered: activation happens in EXACTLY ONE place, the
    // entry point, and no service, view or test may do it.
    check("28j the client shell enables Play in ONE place",
        main3d.length > 0 &&
        (main3dCode.match(/setPlayEnabled\(\s*true\s*\)/g) || [])
            .length === 1,
        "exactly one activation switch, in the entry point");
}

// ============================================================
section("36. CP536 both players disconnected at grace expiry");
// ============================================================

{
    // 36a: exactly one away, opponent connected -> unchanged forfeit.
    const t = build();

    drop(t, ALICE);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("36a one away, opponent connected -> forfeit to opponent",
        t.settler.calls.length === 1 &&
        t.settler.calls[0].matchId === M1 &&
        t.settler.calls[0].winnerId === BOB,
        JSON.stringify(t.settler.calls));
}

{
    // 36b-36e: both away when the first clock runs out.
    const t = build();

    drop(t, ALICE);
    await t.scheduler.advance(30_000);
    drop(t, BOB);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS - 30_000);

    check("36b both away at ALICE's expiry -> no settlement call",
        t.settler.calls.length === 0,
        JSON.stringify(t.settler.calls));

    check("36c declined with OPPONENT_ABSENT",
        /reason=OPPONENT_ABSENT/.test(t.logger.text()),
        t.logger.text());

    check("36d the live game is left for the durable sweep",
        t.poolGames.has(M1) &&
        t.grace.has(M1, ALICE) === false &&
        t.grace.has(M1, BOB) === true,
        "no local void, no local refund, BOB's clock still running");

    await t.scheduler.advance(30_000);

    check("36e BOB's later expiry declines too - nobody is paid",
        t.settler.calls.length === 0 &&
        (t.logger.text().match(/reason=OPPONENT_ABSENT/g) || [])
            .length === 2 &&
        t.grace.size === 0,
        t.logger.text());
}

{
    // 36f: opponent genuinely reconnects before expiry -> forfeit.
    const t = build();

    drop(t, ALICE);
    drop(t, BOB);

    // The real reconnect path: cancel, THEN markConnected
    // (server.js pool:syncState).
    t.grace.cancel(M1, BOB);
    t.poolGames.get(M1).markConnected(BOB);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("36f opponent reconnected -> normal forfeit to opponent",
        t.settler.calls.length === 1 &&
        t.settler.calls[0].winnerId === BOB,
        JSON.stringify(t.settler.calls));
}

{
    // 36g: the expiring player genuinely reconnects -> no forfeit,
    // even if the opponent is away.
    const t = build();

    drop(t, ALICE);
    drop(t, BOB);

    t.grace.cancel(M1, ALICE);
    t.poolGames.get(M1).markConnected(ALICE);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("36g the reconnected player is never forfeited",
        !t.settler.calls.some((c) => c.winnerId === BOB),
        JSON.stringify(t.settler.calls));

    check("36g2 the still-away BOB is forfeited to ALICE",
        t.settler.calls.length === 1 &&
        t.settler.calls[0].winnerId === ALICE,
        JSON.stringify(t.settler.calls));

    check("36g3 the loser handed to settlement is BOB, not the " +
        "reconnected ALICE",
        t.settler.calls.length === 1 &&
        t.settler.calls[0].rest.length === 1 &&
        t.settler.calls[0].rest[0] === BOB,
        JSON.stringify(t.settler.calls));
}

{
    // 36h: a stale timer whose player came back WITHOUT cancel()
    // (markConnected only) still declines with RECONNECTED.
    const t = build();

    drop(t, ALICE);
    t.poolGames.get(M1).markConnected(ALICE);

    await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

    check("36h stale timer after a real reconnect -> no forfeit",
        t.settler.calls.length === 0 &&
        /reason=RECONNECTED/.test(t.logger.text()),
        t.logger.text());
}

{
    // 36i: duplicate deliveries, both-away case -> zero settlements.
    const t = build();

    drop(t, ALICE);
    drop(t, BOB);

    const first = t.grace._fire(M1, ALICE);
    const second = t.grace._fire(M1, ALICE);
    const [r1, r2] = await Promise.all([first, second]);

    check("36i duplicate expiry while both away settles nothing",
        t.settler.calls.length === 0 &&
        r1.reason === GRACE_DECLINED.OPPONENT_ABSENT &&
        r2.settled === false,
        JSON.stringify([r1, r2]));
}

{
    // 36j: duplicate deliveries, one-away case -> exactly one.
    const t = build();

    drop(t, ALICE);

    const [r1, r2] = await Promise.all([
        t.grace._fire(M1, ALICE),
        t.grace._fire(M1, ALICE)
    ]);

    check("36j duplicate expiry while opponent present settles once",
        t.settler.calls.length === 1 &&
        [r1, r2].filter((r) => r.settled === true).length === 1,
        JSON.stringify([r1, r2]));
}

{
    // 36k: the constant is exported and stable for logging.
    check("36k GRACE_DECLINED.OPPONENT_ABSENT is exported",
        GRACE_DECLINED.OPPONENT_ABSENT === "OPPONENT_ABSENT");
}

// ============================================================
section("37. P1F-96 - grace wiring and the settlePaidMatch catch");
// ============================================================
//
// server.js cannot be imported by a unit test: it binds a port at
// module scope. So the two P1F-96 pieces are lifted out of its
// SOURCE and EXECUTED against recording stubs:
//
//   - the playerGrace `settleMatch:` arrow, with settlePaidMatch
//     replaced by a spy;
//   - the `.catch((error) => {...})` body of settlePaidMatch, with
//     poolGames, paidGameSessions, forgetMatchTurnStamps, io and
//     console replaced by recorders.
//
// This is the production text, unedited, run with injected free
// variables - not a re-implementation. It does NOT prove the
// database side (MatchAbandonmentReaperTest GR-* does) or the
// socket side (PlaySocketIntegrationTest H2/I2 does).

{
    // Balanced-brace slice from the first "{" at or after `from`,
    // skipping strings, template literals and comments. Regex
    // literals in the sliced code contain no quotes or braces; 37a
    // proves the slice landed on the intended text.
    const blockAt = (src, from) => {
        if (typeof src !== "string" || from < 0) {
            return "";
        }
        let depth = 0;
        let open = -1;
        let quote = null;
        let lineComment = false;
        let blockComment = false;
        for (let i = from; i < src.length; i += 1) {
            const c = src[i];
            const n = src[i + 1];
            if (lineComment) {
                if (c === "\n") {
                    lineComment = false;
                }
                continue;
            }
            if (blockComment) {
                if (c === "*" && n === "/") {
                    blockComment = false;
                    i += 1;
                }
                continue;
            }
            if (quote) {
                if (c === "\\") {
                    i += 1;
                } else if (c === quote) {
                    quote = null;
                }
                continue;
            }
            if (c === "/" && n === "/") {
                lineComment = true;
                i += 1;
                continue;
            }
            if (c === "/" && n === "*") {
                blockComment = true;
                i += 1;
                continue;
            }
            if (c === "\"" || c === "'" || c === "`") {
                quote = c;
                continue;
            }
            if (c === "{") {
                if (open < 0) {
                    open = i;
                }
                depth += 1;
            } else if (c === "}") {
                depth -= 1;
                if (open >= 0 && depth === 0) {
                    return src.slice(open, i + 1);
                }
            }
        }
        return "";
    };

    const serverSrc = await readFile(
        new URL("../server.js", import.meta.url), "utf8"
    );

    const wiringBody = blockAt(serverSrc, serverSrc.indexOf(
        "settleMatch: (matchId, winnerId, loserId) =>"));

    const settleFn = blockAt(serverSrc,
        serverSrc.indexOf("function settlePaidMatch("));

    const catchBody = blockAt(settleFn,
        settleFn.indexOf(".catch((error) =>"));

    check("37a both pieces were lifted from server.js - the wiring " +
        "and the settlePaidMatch catch",
        wiringBody.includes("if (!loserId)") &&
        wiringBody.includes("requireAbandonedBy") &&
        catchBody.includes("alreadySettled") &&
        catchBody.includes("cancelledFirst") &&
        catchBody.includes("forfeitRefused") &&
        catchBody.includes("settlementPending: true"),
        `wiring=${wiringBody.length} catch=${catchBody.length}`);

    // ---- recorders ----
    const recConsole = () => {
        const lines = [];
        const push = (kind) => (...a) =>
            lines.push({ kind, text: a.map(String).join(" ") });
        return {
            lines,
            log: push("log"),
            warn: push("warn"),
            error: push("error"),
            has: (kind, re) =>
                lines.some((l) => l.kind === kind && re.test(l.text))
        };
    };

    const makeWiring = (spy, logger) => new Function(
        "settlePaidMatch", "console",
        `"use strict"; return (matchId, winnerId, loserId) => ` +
        `${wiringBody};`
    )(spy, logger);

    // One catch invocation against fresh in-memory state holding
    // TWO live matches, so "only this match's state" is checkable.
    const runCatch = async (message, { options } = {}) => {

        const poolGames = new Map([[M1, { id: M1 }], [M2, { id: M2 }]]);
        const paidGameSessions =
            new Map([[M1, { id: M1 }], [M2, { id: M2 }]]);
        const stamps = [];
        const emits = [];
        const logger = recConsole();

        const io = {
            to(room) {
                return {
                    emit(event, payload) {
                        emits.push({ room, event, payload });
                    }
                };
            }
        };

        // Wave 5 re-baseline: the catch emits through
        // emitToMatch (seated now, watchers via the broadcast
        // buffer); the stub records the seated emit in the
        // same shape the io stub did.
        const emitToMatch = (id, event, payload) =>
            emits.push({ room: `match:${id}`, event, payload });

        const handler = new Function(
            "poolGames", "paidGameSessions", "forgetMatchTurnStamps",
            "io", "console", "matchId", "winnerId", "options",
            "emitToMatch",
            `"use strict"; return (error) => ${catchBody};`
        )(
            poolGames, paidGameSessions,
            (id) => { stamps.push(id); },
            io, logger, M1, BOB, options, emitToMatch
        );

        const error = message === null ? new Error() : new Error(message);

        let threw = null;
        let value;

        try {
            value = await handler(error);
        } catch (e) {
            threw = e;
        }

        return {
            value, threw, emits, stamps, logger, poolGames,
            paidGameSessions,
            // a second, identical call on the SAME state
            again: async () => handler(error)
        };

    };

    const GUARD = { requireAbandonedBy: { userId: ALICE, graceMs: 0 } };

    const CANCELLED_MSG =
        `Refusing to settle match ${M1}: status is CANCELLED, ` +
        "expected PLAYING.";
    const WAITING_MSG =
        `Refusing to settle match ${M1}: status is WAITING, ` +
        "expected PLAYING.";
    const FINISHED_MSG =
        `Match ${M1} is already FINISHED; refusing to settle it twice.`;
    const REFUSED_MSG =
        `Refusing to forfeit match ${M1}: player ${ALICE} is no ` +
        "longer abandoned (reconnected or within the grace period).";

    const pendingEmit = (r) => r.emits.length === 1 &&
        r.emits[0].room === `match:${M1}` &&
        r.emits[0].event === "pool:gameOver" &&
        JSON.stringify(r.emits[0].payload) === JSON.stringify({
            matchId: M1, winnerId: BOB,
            settled: false, settlementPending: true
        });

    const bothKept = (r) =>
        r.poolGames.has(M1) && r.paidGameSessions.has(M1) &&
        r.poolGames.has(M2) && r.paidGameSessions.has(M2) &&
        r.stamps.length === 0;

    // ---------------- the wiring ----------------

    for (const missing of [undefined, null, ""]) {

        const calls = [];
        const logger = recConsole();
        const wiring = makeWiring(
            (...args) => { calls.push(args); return "SHOULD-NOT"; },
            logger);

        const returned = wiring(M1, BOB, missing);
        const resolved = await returned;

        check(`37b a missing loserId (${JSON.stringify(missing)}) ` +
            "never reaches settlement and resolves to null",
            calls.length === 0 &&
            returned instanceof Promise && resolved === null &&
            logger.has("error", /refusing to forfeit without a loser/),
            JSON.stringify({ calls, resolved, lines: logger.lines }));
    }

    {
        const calls = [];
        const sentinel = Promise.resolve("SETTLE-RESULT");
        const wiring = makeWiring(
            (...args) => { calls.push(args); return sentinel; },
            recConsole());

        const returned = wiring(M1, BOB, ALICE);

        check("37c with a loser, settlePaidMatch is called ONCE with " +
            "(matchId, winnerId, { requireAbandonedBy: { userId: " +
            "loser, graceMs: 0 } }) and nothing else",
            calls.length === 1 &&
            calls[0].length === 3 &&
            calls[0][0] === M1 && calls[0][1] === BOB &&
            JSON.stringify(calls[0][2]) === JSON.stringify(GUARD) &&
            Object.keys(calls[0][2]).length === 1,
            JSON.stringify(calls));

        check("37c2 and its promise is returned unchanged",
            returned === sentinel &&
            (await returned) === "SETTLE-RESULT");
    }

    {
        // The real timer driving the real wiring text.
        const calls = [];
        const t = build({
            settler: makeWiring(
                (...args) => { calls.push(args); return Promise.resolve(null); },
                recConsole())
        });

        drop(t, ALICE);
        await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

        check("37d end to end: an expiring ALICE timer reaches " +
            "settlePaidMatch with ALICE as requireAbandonedBy.userId " +
            "and graceMs 0, BOB as winner",
            calls.length === 1 &&
            calls[0][0] === M1 && calls[0][1] === BOB &&
            JSON.stringify(calls[0][2]) === JSON.stringify(GUARD),
            JSON.stringify(calls));
    }

    {
        // Reconnect behaviour through the same chain is unchanged:
        // a cancelled timer and a markConnected player never call it.
        const calls = [];
        const t = build({
            settler: makeWiring(
                (...args) => { calls.push(args); return Promise.resolve(null); },
                recConsole())
        });

        drop(t, ALICE);
        t.grace.cancel(M1, ALICE);
        t.poolGames.get(M1).markConnected(ALICE);
        await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS * 2);

        drop(t, BOB);
        t.poolGames.get(M1).markConnected(BOB);
        await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

        check("37e a cancelled timer, and a stale timer after a real " +
            "reconnect, still produce ZERO settlement calls through " +
            "the new wiring",
            calls.length === 0 &&
            /reason=RECONNECTED/.test(t.logger.text()),
            JSON.stringify(calls));
    }

    // ---------------- the catch ----------------

    {
        const r = await runCatch(FINISHED_MSG);

        check("37f 'already FINISHED' keeps its benign branch: null, " +
            "no emit, live state kept, warning only",
            r.threw === null && r.value === null &&
            r.emits.length === 0 && bothKept(r) &&
            r.logger.has("warn", /already settled - no second payout/) &&
            !r.logger.lines.some((l) => l.kind === "error"),
            JSON.stringify({ emits: r.emits, lines: r.logger.lines }));
    }

    {
        const r = await runCatch(CANCELLED_MSG);

        check("37g a normal settlement losing to CANCELLED returns " +
            "null and emits NOTHING - no settlementPending",
            r.threw === null && r.value === null &&
            r.emits.length === 0,
            JSON.stringify(r.emits));

        check("37g2 it removes ONLY this match's live state and turn " +
            "stamps - the other live match is untouched",
            !r.poolGames.has(M1) && !r.paidGameSessions.has(M1) &&
            r.poolGames.has(M2) && r.paidGameSessions.has(M2) &&
            JSON.stringify(r.stamps) === JSON.stringify([M1]),
            JSON.stringify({ stamps: r.stamps,
                pool: [...r.poolGames.keys()],
                sessions: [...r.paidGameSessions.keys()] }));

        check("37g3 it logs a terminal cancellation, not a failure",
            r.logger.has("warn", /was cancelled before it could settle/) &&
            !r.logger.lines.some((l) => l.kind === "error"),
            JSON.stringify(r.logger.lines));

        let againThrew = null;
        let againValue;

        try {
            againValue = await r.again();
        } catch (e) {
            againThrew = e;
        }

        check("37g4 a repeated terminal attempt is safe: null, still no " +
            "emit, the other match still untouched",
            againThrew === null && againValue === null &&
            r.emits.length === 0 &&
            r.poolGames.has(M2) && r.paidGameSessions.has(M2) &&
            !r.poolGames.has(M1),
            JSON.stringify({ emits: r.emits, stamps: r.stamps }));
    }

    {
        const r = await runCatch(CANCELLED_MSG, { options: GUARD });

        check("37h a GRACE forfeit losing to CANCELLED is terminal too: " +
            "null, no emit, this match's state removed",
            r.value === null && r.emits.length === 0 &&
            !r.poolGames.has(M1) && r.poolGames.has(M2) &&
            JSON.stringify(r.stamps) === JSON.stringify([M1]),
            JSON.stringify({ emits: r.emits, stamps: r.stamps }));
    }

    {
        const r = await runCatch(WAITING_MSG);

        check("37i WAITING is NOT terminal cancellation: the existing " +
            "failure branch emits settlementPending and keeps the state",
            r.value === null && pendingEmit(r) && bothKept(r) &&
            r.logger.has("error", /\[settle\] FAILED/),
            JSON.stringify({ emits: r.emits, lines: r.logger.lines }));
    }

    {
        const r = await runCatch("connection terminated unexpectedly");

        check("37j an unrelated database error keeps the existing " +
            "failure behaviour exactly",
            r.value === null && pendingEmit(r) && bothKept(r) &&
            r.logger.has("error", /\[settle\] FAILED/),
            JSON.stringify({ emits: r.emits, lines: r.logger.lines }));
    }

    {
        const r = await runCatch(
            "Tournament CANCELLED while settling - unexpected");

        check("37k the word CANCELLED alone is not matched - only the " +
            "exact status refusal is terminal",
            r.value === null && pendingEmit(r) && bothKept(r),
            JSON.stringify(r.emits));
    }

    {
        const r = await runCatch(null);

        check("37l an error with no message keeps the failure branch",
            r.threw === null && r.value === null &&
            pendingEmit(r) && bothKept(r),
            JSON.stringify(r.emits));
    }

    {
        const r = await runCatch(REFUSED_MSG, { options: GUARD });

        check("37m the no-longer-abandoned refusal WITH " +
            "requireAbandonedBy: null, no emit, live state KEPT so play " +
            "continues",
            r.threw === null && r.value === null &&
            r.emits.length === 0 && bothKept(r) &&
            r.logger.has("warn", /forfeit refused/) &&
            !r.logger.lines.some((l) => l.kind === "error"),
            JSON.stringify({ emits: r.emits, lines: r.logger.lines }));
    }

    {
        const r = await runCatch(REFUSED_MSG);

        check("37n the same text WITHOUT options is not classified as " +
            "a reconnect refusal - it takes the failure branch",
            r.value === null && pendingEmit(r) && bothKept(r) &&
            r.logger.has("error", /\[settle\] FAILED/),
            JSON.stringify(r.emits));
    }

    {
        const r = await runCatch(REFUSED_MSG, { options: {} });

        check("37n2 options present but WITHOUT requireAbandonedBy is " +
            "not a reconnect refusal either",
            r.value === null && pendingEmit(r) && bothKept(r),
            JSON.stringify(r.emits));
    }

    {
        const r = await runCatch("connection terminated unexpectedly",
            { options: GUARD });

        check("37o a GRACE forfeit hitting an unrelated error still " +
            "takes the failure branch - the guard option does not " +
            "widen the benign cases",
            r.value === null && pendingEmit(r) && bothKept(r),
            JSON.stringify(r.emits));
    }
}

// ============================================================
section("38. P1F-98 - an expiry reports settled only when it was");
// ============================================================
//
// _fire() used to count and report EVERY expiry that reached the
// settlement callback as settled - including a refused forfeit, a
// cancelled or already-resolved match and a failure, all of which
// the production callback resolves as null. These cases pin the
// corrected contract against the REAL timer, with settlement stubs
// resolving the shapes the production callback resolves.

{
    const COUNTERS = ["armed", "cancelled", "expired", "settled",
        "declined", "notSettled", "failed"];

    // Counter deltas between two snapshots of grace.stats.
    const delta = (before, after) => Object.fromEntries(
        COUNTERS.map((k) => [k, after[k] - before[k]]));

    // One armed ALICE timer on M1 (BOB present), expired ONCE through
    // the timer's own entry point. `prepare` runs after arming and
    // before expiry, to set up an in-memory decline.
    const expireOnce = async (settler, prepare = null) => {

        const t = build({ settler });

        drop(t, ALICE);

        if (prepare) {
            prepare(t);
        }

        const before = { ...t.grace.stats };

        const result = await t.grace._fire(M1, ALICE);

        return {
            t,
            result,
            d: delta(before, t.grace.stats),
            calls: t.settler && t.settler.calls
                ? t.settler.calls.length
                : 0
        };

    };

    // Timer cleanup is unchanged in every case: the entry is gone and
    // nothing is left mid-fire.
    const cleanedUp = (x) =>
        x.t.grace.size === 0 &&
        x.t.grace.has(M1, ALICE) === false &&
        x.t.grace.firing.size === 0;

    const keysOf = (o) => Object.keys(o).sort().join(",");

    // The two committed shapes MatchSettlementService resolves.
    const PAID = {
        success: true, status: "SETTLED", matchId: M1,
        winnerUserId: BOB, totalPot: 4_000_000
    };

    const BRACKET = {
        success: true, status: "TOURNAMENT_ADVANCE", matchId: M1,
        winnerUserId: BOB, tournamentId: "cup-p1f98"
    };

    const ALREADY =
        "Match X is already FINISHED; refusing to settle it twice.";
    const BROKEN = "connection terminated unexpectedly";

    check("38.0 the outcome reasons are exactly the three P1F-98 " +
        "strings, and a new timer starts every counter at zero",
        GRACE_OUTCOME.NOT_SETTLED === "NOT_SETTLED" &&
        GRACE_OUTCOME.ALREADY_RESOLVED === "ALREADY_RESOLVED" &&
        GRACE_OUTCOME.SETTLEMENT_ERROR === "SETTLEMENT_ERROR" &&
        Object.keys(GRACE_OUTCOME).length === 3 &&
        JSON.stringify(new PlayerDisconnectGrace({}).stats) ===
            JSON.stringify({
                armed: 0, cancelled: 0, expired: 0, settled: 0,
                declined: 0, notSettled: 0, failed: 0
            }),
        JSON.stringify({
            GRACE_OUTCOME,
            stats: new PlayerDisconnectGrace({}).stats
        }));

    // ---------------- committed results ----------------

    {
        const x = await expireOnce(makeSettler(() => PAID));

        check("38a a committed PAID settlement reports settled:true " +
            "with the callback's result passed through unchanged",
            x.calls === 1 &&
            x.result.settled === true &&
            x.result.matchId === M1 &&
            x.result.winnerId === BOB &&
            x.result.outcome === PAID &&
            keysOf(x.result) === "matchId,outcome,settled,winnerId",
            JSON.stringify(x.result));

        check("38a2 ...and counts exactly one settlement",
            x.d.expired === 1 && x.d.settled === 1 &&
            x.d.notSettled === 0 && x.d.failed === 0 &&
            x.d.declined === 0 && cleanedUp(x),
            JSON.stringify(x.d));
    }

    {
        const x = await expireOnce(makeSettler(() => BRACKET));

        check("38b a committed TOURNAMENT (bracket) forfeit reports " +
            "settled:true with its result passed through unchanged",
            x.calls === 1 &&
            x.result.settled === true &&
            x.result.matchId === M1 &&
            x.result.winnerId === BOB &&
            x.result.outcome === BRACKET &&
            keysOf(x.result) === "matchId,outcome,settled,winnerId",
            JSON.stringify(x.result));

        check("38b2 ...and counts exactly one settlement",
            x.d.expired === 1 && x.d.settled === 1 &&
            x.d.notSettled === 0 && x.d.failed === 0 &&
            x.d.declined === 0 && cleanedUp(x),
            JSON.stringify(x.d));
    }

    // ---------------- resolved without a commit ----------------

    for (const [id, label, value] of [
        ["38c", "NULL", null],
        ["38d", "UNDEFINED", undefined]
    ]) {

        const x = await expireOnce(makeSettler(() => value));

        check(`${id} a ${label} resolution - what the production ` +
            "callback resolves for a refused forfeit, a cancelled or " +
            "already resolved match, a failure or nothing to settle - " +
            "is NOT a settlement: exactly { settled:false, reason:" +
            "NOT_SETTLED, matchId, winnerId, outcome:null }",
            x.calls === 1 &&
            x.result.settled === false &&
            x.result.reason === "NOT_SETTLED" &&
            x.result.reason === GRACE_OUTCOME.NOT_SETTLED &&
            x.result.matchId === M1 &&
            x.result.winnerId === BOB &&
            x.result.outcome === null &&
            keysOf(x.result) ===
                "matchId,outcome,reason,settled,winnerId",
            JSON.stringify(x.result));

        check(`${id}2 ...counted as notSettled, never as settled`,
            x.d.expired === 1 && x.d.notSettled === 1 &&
            x.d.settled === 0 && x.d.failed === 0 &&
            x.d.declined === 0 && cleanedUp(x),
            JSON.stringify(x.d));

        check(`${id}3 ...and logged as a warning that the forfeit was ` +
            "NOT applied, never as an error",
            x.t.logger.lines.some((l) => l.kind === "warn" &&
                /forfeit NOT applied/.test(l.text)) &&
            !x.t.logger.lines.some((l) => l.kind === "error"),
            x.t.logger.text());
    }

    // ---------------- the callback threw ----------------

    {
        const x = await expireOnce(makeSettler(() => {
            throw new Error(ALREADY);
        }));

        check("38e a thrown 'already' error reports ALREADY_RESOLVED, " +
            "settled:false, with its message",
            x.calls === 1 &&
            x.result.settled === false &&
            x.result.reason === "ALREADY_RESOLVED" &&
            x.result.reason === GRACE_OUTCOME.ALREADY_RESOLVED &&
            x.result.matchId === M1 &&
            x.result.error === ALREADY,
            JSON.stringify(x.result));

        check("38e2 ...counted as failed, never as settled, and logged " +
            "as a warning only - the benign split is unchanged",
            x.d.expired === 1 && x.d.failed === 1 &&
            x.d.settled === 0 && x.d.notSettled === 0 &&
            x.d.declined === 0 && cleanedUp(x) &&
            x.t.logger.lines.some((l) => l.kind === "warn" &&
                /already/i.test(l.text)) &&
            !x.t.logger.lines.some((l) => l.kind === "error"),
            JSON.stringify({ d: x.d, log: x.t.logger.text() }));
    }

    {
        const x = await expireOnce(makeSettler(() => {
            throw new Error(BROKEN);
        }));

        check("38f any other thrown error reports SETTLEMENT_ERROR, " +
            "settled:false, with its message",
            x.calls === 1 &&
            x.result.settled === false &&
            x.result.reason === "SETTLEMENT_ERROR" &&
            x.result.reason === GRACE_OUTCOME.SETTLEMENT_ERROR &&
            x.result.matchId === M1 &&
            x.result.error === BROKEN,
            JSON.stringify(x.result));

        check("38f2 ...counted as failed, never as settled, and logged " +
            "as a real error",
            x.d.expired === 1 && x.d.failed === 1 &&
            x.d.settled === 0 && x.d.notSettled === 0 &&
            x.d.declined === 0 && cleanedUp(x) &&
            x.t.logger.lines.some((l) => l.kind === "error"),
            JSON.stringify({ d: x.d, log: x.t.logger.text() }));
    }

    {
        // A SYNCHRONOUS throw: a settler that is not async at all.
        const t = build({
            settler: () => {
                throw new Error(BROKEN);
            }
        });

        drop(t, ALICE);

        const r = await t.grace._fire(M1, ALICE);

        check("38f3 a synchronous throw is caught the same way: " +
            "SETTLEMENT_ERROR, counted as failed, nothing left mid-fire",
            r.settled === false &&
            r.reason === "SETTLEMENT_ERROR" &&
            t.grace.stats.failed === 1 &&
            t.grace.stats.settled === 0 &&
            t.grace.stats.notSettled === 0 &&
            t.grace.size === 0 && t.grace.firing.size === 0,
            JSON.stringify({ r, stats: t.grace.stats }));
    }

    // ---------------- no callback at all ----------------

    {
        const x = await expireOnce(null);

        check("38g with NO settlement callback the expiry declines " +
            "NO_SETTLER exactly as before - counted as declined, not as " +
            "notSettled or failed",
            x.result.settled === false &&
            x.result.reason === "NO_SETTLER" &&
            keysOf(x.result) === "reason,settled" &&
            x.d.expired === 1 && x.d.declined === 1 &&
            x.d.settled === 0 && x.d.notSettled === 0 &&
            x.d.failed === 0 && cleanedUp(x),
            JSON.stringify({ result: x.result, d: x.d }));
    }

    // ---------------- duplicate firing ----------------

    {
        const t = build({ settler: makeSettler(() => null) });

        drop(t, ALICE);

        const [r1, r2] = await Promise.all([
            t.grace._fire(M1, ALICE),
            t.grace._fire(M1, ALICE)
        ]);

        check("38h duplicate deliveries reach the settlement ONCE: one " +
            "result is NOT_SETTLED, the other is turned away by the " +
            "one-shot guard, and neither claims a settlement",
            t.settler.calls.length === 1 &&
            [r1, r2].filter((r) =>
                r.reason === "NOT_SETTLED").length === 1 &&
            [r1, r2].filter((r) =>
                r.reason === "NOT_ARMED" ||
                r.reason === "ALREADY_FIRING").length === 1 &&
            [r1, r2].every((r) => r.settled === false),
            JSON.stringify([r1, r2]));

        // A later manual re-fire, then the scheduler's own callback.
        const late = await t.grace._fire(M1, ALICE);

        await t.scheduler.advance(PLAYING_DISCONNECT_GRACE_MS);

        check("38h2 ...a late re-fire and the scheduler's own callback " +
            "settle nothing more, and the expiry is counted exactly once",
            late.settled === false && late.reason === "NOT_ARMED" &&
            t.settler.calls.length === 1 &&
            t.grace.stats.expired === 1 &&
            t.grace.stats.notSettled === 1 &&
            t.grace.stats.settled === 0 &&
            t.grace.stats.failed === 0 &&
            t.grace.size === 0 && t.grace.firing.size === 0,
            JSON.stringify(t.grace.stats));
    }

    {
        // The same race with a COMMITTED result.
        const t = build({ settler: makeSettler(() => PAID) });

        drop(t, ALICE);

        const [r1, r2] = await Promise.all([
            t.grace._fire(M1, ALICE),
            t.grace._fire(M1, ALICE)
        ]);

        check("38h3 with a committed result, duplicates still reach the " +
            "settlement once and report settled exactly once",
            t.settler.calls.length === 1 &&
            [r1, r2].filter((r) => r.settled === true).length === 1 &&
            t.grace.stats.settled === 1 &&
            t.grace.stats.expired === 1 &&
            t.grace.stats.notSettled === 0 &&
            t.grace.stats.failed === 0,
            JSON.stringify([r1, r2]));
    }

    // ---------------- counter partitioning ----------------

    {
        // [label, settler, prepare, the ONE counter it must move,
        //  whether the settlement callback is reached]
        const SCENARIOS = [
            ["paid committed", makeSettler(() => PAID), null,
                "settled", true],
            ["bracket committed", makeSettler(() => BRACKET), null,
                "settled", true],
            ["resolved null", makeSettler(() => null), null,
                "notSettled", true],
            ["resolved undefined", makeSettler(() => undefined), null,
                "notSettled", true],
            ["threw already", makeSettler(() => {
                throw new Error(ALREADY);
            }), null, "failed", true],
            ["threw error", makeSettler(() => {
                throw new Error(BROKEN);
            }), null, "failed", true],
            ["no settler", null, null, "declined", false],
            ["NO_GAME", makeSettler(),
                (t) => { t.poolGames.delete(M1); },
                "declined", false],
            ["RECONNECTED", makeSettler(),
                (t) => { t.poolGames.get(M1).markConnected(ALICE); },
                "declined", false],
            ["OPPONENT_ABSENT", makeSettler(),
                (t) => { t.poolGames.get(M1).markDisconnected(BOB); },
                "declined", false],
            ["GAME_OVER", makeSettler(),
                (t) => { t.poolGames.get(M1).rules.gameOver = true; },
                "declined", false]
        ];

        const OUTCOME_COUNTERS =
            ["settled", "notSettled", "failed", "declined"];

        const rows = [];

        for (const [label, settler, prepare, counter, reached]
            of SCENARIOS) {

            const x = await expireOnce(settler, prepare);

            rows.push({
                label,
                ok:
                    x.d.expired === 1 &&
                    x.d.armed === 0 &&
                    x.d.cancelled === 0 &&
                    OUTCOME_COUNTERS.every((k) =>
                        x.d[k] === (k === counter ? 1 : 0)) &&
                    (x.result.settled === true) ===
                        (counter === "settled") &&
                    x.calls === (reached ? 1 : 0) &&
                    cleanedUp(x),
                reason: x.result.reason === undefined
                    ? null : x.result.reason,
                d: x.d
            });

        }

        check("38i every expiry adds one to expired and exactly one to " +
            "ONE of settled / notSettled / failed / declined; " +
            "settled:true appears only with the settled counter; the " +
            "callback is reached only when it should be; cleanup is " +
            "unchanged in every case",
            rows.length === SCENARIOS.length &&
            rows.every((r) => r.ok),
            JSON.stringify(rows.filter((r) => !r.ok)));
    }
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
