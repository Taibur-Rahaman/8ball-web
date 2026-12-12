// ============================================================
// QUEUE RELEASE - searches whose player has gone (2026-12-07)
// ============================================================
//
// Seen on staging: a player queued, closed the app, and the next
// player at that table was seated opposite them - OPPONENT FOUND,
// and a table that never opened - with both stakes locked until
// the reaper's ten minutes ran out. And a phone that dropped its
// connection mid-search came back on a new socket that was in no
// rooms, so it never heard the opponent arrive.
//
// Against a real server, real socket.io clients with real JWTs,
// and a scratch database:
//
//   A  nobody is seated opposite a player whose app has gone
//   B  a short drop keeps the search, and matchmaking:resume puts
//      the new socket back in the match's room
//   C  a search whose app stays gone is cancelled and refunded
//      after QUEUE_DISCONNECT_GRACE_MS (20 s, waited for real)
//   D  coming back after that: resume answers RELEASED
//   E  the resumed socket hears the room again
//   F  paired, then the opponent's app goes: the player still
//      there is told PLAYER_LEFT, and both are refunded
//   G  the stale-match reaper tells whoever is still searching
//   H  resume reveals nothing about a match the caller is not in
//   Z  every wallet ends where it started; nothing was created
//
// Run: NODE_ENV=test node server/tests/QueueReleaseSocketTest.js

import "dotenv/config";
import crypto from "node:crypto";
import pg from "pg";
import { io as ioClient } from "socket.io-client";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    originalDatabaseName,
    disposableConnection,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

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

const STAKE = 1_000_000;
// D and E play at another table, so B's open search (same player
// pool, STAKE) is not a candidate for them.
const OTHER_STAKE = 2_000_000;
const START_BALANCE = 10_000_000;
const GRACE_MS = 20_000;

console.log("\nQUEUE RELEASE (REAL SOCKET.IO)\n");

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}`);
    console.log("  Nothing was created. Nothing ran.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

await createScratchDatabase(scratch);

let harness = null;
let db = null;
let internals = null;
const sockets = [];

try {

    await migrateScratchDatabase(scratch);

    redirectProcessToScratch(scratch);

    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    process.env.POOL_SERVER_NO_AUTOSTART = "1";

    const serverModule = await import("../server.js");
    const AuthService =
        (await import("../services/AuthService.js")).default;
    const { LEDGER_MATCH_REFUND } =
        await import("../services/MatchmakingService.js");

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    {
        const appPool =
            (await import("../config/database.js")).default;
        const appWhere = await appPool.query(
            "SELECT current_database() AS db");

        check("0 the application's pool is on the scratch database",
            appWhere.rows[0].db === scratch &&
            scratch !== productionName,
            appWhere.rows[0].db);
    }

    harness = await serverModule.startServer({
        port: 0,
        startSweeps: false
    });

    internals = serverModule.__testInternals();

    const BASE = `http://127.0.0.1:${harness.port}`;

    // --------------------------------------------------------
    // helpers
    // --------------------------------------------------------

    const users = [];

    async function makeUser(label) {
        const tag = `qr_${label}_${crypto.randomUUID()
            .replace(/-/g, "").slice(0, 10)}`;
        const r = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [tag, `${tag}@t.invalid`]);
        const id = r.rows[0].id;
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, START_BALANCE]);
        const user = { id, username: tag, label };
        users.push(user);
        return user;
    }

    function connect(user) {
        return new Promise((resolve, reject) => {
            const s = ioClient(BASE, {
                auth: {
                    token: AuthService._signAccessToken({
                        id: user.id, username: user.username
                    })
                },
                transports: ["websocket"],
                reconnection: false,
                forceNew: true
            });
            sockets.push(s);
            const t = setTimeout(
                () => reject(new Error("connect timeout")), 8000);
            s.on("connect", () => { clearTimeout(t); resolve(s); });
            s.on("connect_error", (e) => {
                clearTimeout(t); reject(e);
            });
        });
    }

    function waitFor(socket, event, ms = 8000) {
        return new Promise((resolve, reject) => {
            const t = setTimeout(
                () => reject(new Error(`timeout: ${event}`)), ms);
            socket.once(event, (payload) => {
                clearTimeout(t); resolve(payload);
            });
        });
    }

    /** Resolves null when nothing arrives. */
    function expectSilence(socket, event, ms = 900) {
        return new Promise((resolve) => {
            const t = setTimeout(() => {
                socket.off(event, hit);
                resolve(null);
            }, ms);
            function hit(payload) {
                clearTimeout(t);
                socket.off(event, hit);
                resolve(payload || true);
            }
            socket.on(event, hit);
        });
    }

    const closed = (s) => new Promise((resolve) => {
        if (!s.connected) return resolve();
        s.once("disconnect", () => setTimeout(resolve, 400));
        s.disconnect();
    });

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    async function join(socket, entryFee = STAKE) {
        const joined = waitFor(socket, "matchmaking:joined");
        socket.emit("matchmaking:join", { mode: "1V1", entryFee });
        return joined;
    }

    const row = async (sql, params) =>
        (await db.query(sql, params)).rows[0] || null;

    const matchStatus = async (m) =>
        (await row("SELECT status FROM matches WHERE id=$1", [m]))
            .status;

    const seats = async (m) => (await row(
        "SELECT COUNT(*)::int n FROM match_players WHERE match_id=$1",
        [m])).n;

    const wallet = (u) => row(
        `SELECT available_balance::bigint a, locked_balance::bigint l
         FROM wallets WHERE user_id=$1`, [u.id]);

    const isWhole = async (u) => {
        const w = await wallet(u);
        return Number(w.a) === START_BALANCE && Number(w.l) === 0;
    };

    const escrows = async (m) => (await db.query(
        "SELECT status FROM escrows WHERE match_id=$1", [m]))
        .rows.map((r) => r.status);

    const ledger = async (m) => (await db.query(
        `SELECT type FROM wallet_transactions WHERE reference_id=$1`,
        [m])).rows.map((r) => r.type);

    const A = await makeUser("a");
    const B = await makeUser("b");
    const C = await makeUser("c");
    const D = await makeUser("d");
    const E = await makeUser("e");
    const F = await makeUser("f");

    // ========================================================
    section("A. nobody is seated opposite a player who has gone");
    // ========================================================

    const a1 = await connect(A);
    const joinedA = await join(a1);
    const matchA = joinedA.match.id;

    check("A0 A's search is open and A's stake is locked",
        joinedA.action === "CREATED" &&
        Number((await wallet(A)).l) === STAKE,
        joinedA.action);

    await closed(a1);
    const aGoneAt = Date.now();

    check("A1 A is no longer online",
        internals.onlinePlayers[A.id] === undefined);

    check("A2 and a release is pending for A's search",
        internals.queueReleasePending() >= 1,
        String(internals.queueReleasePending()));

    const b1 = await connect(B);
    const joinedB = await join(b1);
    const matchB = joinedB.match.id;

    check("A3 B is NOT seated opposite A's open search",
        joinedB.action === "CREATED" && matchB !== matchA,
        `${joinedB.action} ${matchB === matchA ? "(A's match!)" : ""}`);

    check("A4 A's search still has only A in it",
        await seats(matchA) === 1);

    // ========================================================
    section("B. a short drop keeps the search; resume rejoins");
    // ========================================================

    await closed(b1);
    await sleep(1500);

    const b2 = await connect(B);
    const resumed = waitFor(b2, "matchmaking:resumed");
    b2.emit("matchmaking:resume", { matchId: matchB });
    const resumedB = await resumed;

    check("B1 resume says B's search stands, not yet full",
        resumedB.matchId === matchB && resumedB.full === false,
        JSON.stringify(resumedB));

    // ========================================================
    section("F (setup). paired, then one app goes");
    // ========================================================

    const d1 = await connect(D);
    const joinedD = await join(d1, OTHER_STAKE);
    const matchD = joinedD.match.id;

    const e1 = await connect(E);
    const joinedE = await join(e1, OTHER_STAKE);

    check("F0 E joined D's search (D is online)",
        joinedE.action === "JOINED" && joinedE.match.id === matchD,
        `${joinedE.action} ${joinedE.match.id}`);

    // E's client readies at once on JOINED; D's app is closed
    // before D's does.
    e1.emit("paidMatch:ready", { matchId: matchD });
    await sleep(500);

    const eTold = waitFor(e1, "matchmaking:cancelled", 40_000);

    await closed(d1);
    const dGoneAt = Date.now();

    // ========================================================
    section("C. a search whose app stays gone is released");
    // ========================================================

    // Past A's grace, and past B's (B was back long before it).
    await sleep(Math.max(0, aGoneAt + GRACE_MS + 4000 - Date.now()));

    check("C1 A's search was cancelled",
        await matchStatus(matchA) === "CANCELLED");

    check("C2 and A's stake is back: wallet whole, nothing locked",
        await isWhole(A), JSON.stringify(await wallet(A)));

    check("C3 through the refund path: escrow REFUNDED, ledger " +
        "MATCH_REFUND",
        JSON.stringify(await escrows(matchA)) === '["REFUNDED"]' &&
        (await ledger(matchA)).includes(LEDGER_MATCH_REFUND),
        `${JSON.stringify(await escrows(matchA))} ` +
        JSON.stringify(await ledger(matchA)));

    check("C4 B, back inside the grace, still has a live search",
        await matchStatus(matchB) === "WAITING" &&
        Number((await wallet(B)).l) === STAKE);

    // ========================================================
    section("F. the player still there is told PLAYER_LEFT");
    // ========================================================

    await sleep(Math.max(0, dGoneAt + GRACE_MS + 3000 - Date.now()));

    let toldE = null;
    try { toldE = await eTold; } catch { toldE = null; }

    check("F1 E was told the match is gone, and why",
        toldE !== null && toldE.matchId === matchD &&
        toldE.reason === "PLAYER_LEFT",
        JSON.stringify(toldE));

    check("F2 the match is CANCELLED and both seats refunded",
        await matchStatus(matchD) === "CANCELLED" &&
        JSON.stringify(await escrows(matchD)) ===
            '["REFUNDED","REFUNDED"]' &&
        await isWhole(D) && await isWhole(E),
        JSON.stringify(await escrows(matchD)));

    check("F3 the refund count was reported",
        toldE !== null && toldE.refundedCount === 2,
        JSON.stringify(toldE));

    // ========================================================
    section("D. back after the release: resume says RELEASED");
    // ========================================================

    const a2 = await connect(A);
    const aTold = waitFor(a2, "matchmaking:cancelled");
    a2.emit("matchmaking:resume", { matchId: matchA });
    const releasedA = await aTold;

    check("D1 A hears the search ended while away (RELEASED)",
        releasedA.matchId === matchA && releasedA.reason === "RELEASED",
        JSON.stringify(releasedA));

    check("D2 and nothing about A's money moved again",
        await isWhole(A));

    // ========================================================
    section("E. the resumed socket hears its room again");
    // ========================================================

    const bHears = waitFor(b2, "matchmaking:update");

    const c1 = await connect(C);
    const joinedC = await join(c1);

    check("E1 C is seated opposite B (B is online again)",
        joinedC.action === "JOINED" && joinedC.match.id === matchB,
        `${joinedC.action} ${joinedC.match.id}`);

    let update = null;
    try { update = await bHears; } catch { update = null; }

    check("E2 B's NEW socket received the room's matchmaking:update",
        update !== null && update.matchId === matchB &&
        update.action === "JOINED",
        JSON.stringify(update));

    // 2026-12-08: each seat now also carries the player's public
    // rating (the leaderboard already prints it), for the OPPONENT
    // FOUND card. Still exactly these keys - nothing about money.
    check("E2b and it names both seats (userId, username and rating only)",
        update !== null && Array.isArray(update.players) &&
        update.players.length === 2 &&
        update.players.some((p) =>
            p.userId === B.id && p.username === B.username) &&
        update.players.some((p) =>
            p.userId === C.id && p.username === C.username) &&
        update.players.every((p) =>
            Object.keys(p).sort().join(",") === "rating,userId,username" &&
            Number.isInteger(p.rating)),
        JSON.stringify(update && update.players));

    const bCancelled = waitFor(b2, "matchmaking:cancelled");
    const cCancelled = waitFor(c1, "matchmaking:cancelled");
    c1.emit("matchmaking:cancel", { matchId: matchB });

    const bGot = await bCancelled;
    await cCancelled;

    check("E3 C cancels; B is told by name (cancelledBy), refunded",
        bGot.matchId === matchB && bGot.cancelledBy === C.id &&
        await isWhole(B) && await isWhole(C),
        JSON.stringify(bGot));

    // ========================================================
    section("G. the reaper tells whoever is still searching");
    // ========================================================

    const f1 = await connect(F);
    const joinedF = await join(f1);
    const matchF = joinedF.match.id;

    check("G0 F's search is open",
        joinedF.action === "CREATED");

    await db.query(
        `UPDATE matches SET created_at = NOW() - INTERVAL '11 minutes'
         WHERE id = $1`, [matchF]);

    const fTold = waitFor(f1, "matchmaking:cancelled");
    await internals.runReaperOnce("queue-release-test");

    let expired = null;
    try { expired = await fTold; } catch { expired = null; }

    check("G1 F was told: EXPIRED, for F's own match",
        expired !== null && expired.matchId === matchF &&
        expired.reason === "EXPIRED",
        JSON.stringify(expired));

    check("G2 and F's stake is back",
        await matchStatus(matchF) === "CANCELLED" && await isWhole(F));

    // ========================================================
    section("H. resume reveals nothing it should not");
    // ========================================================

    {
        const told = waitFor(a2, "matchmaking:cancelled");
        a2.emit("matchmaking:resume", { matchId: crypto.randomUUID() });
        const gone = await told;

        check("H1 a match that does not exist: GONE, nothing else",
            gone.reason === "GONE" &&
            Object.keys(gone).sort().join(",") === "matchId,reason",
            JSON.stringify(gone));
    }

    {
        const told = waitFor(a2, "matchmaking:cancelled");
        a2.emit("matchmaking:resume", { matchId: matchD });
        const notMine = await told;

        check("H2 somebody else's match: the same GONE, no status",
            notMine.reason === "GONE" && notMine.matchId === matchD &&
            Object.keys(notMine).length === 2,
            JSON.stringify(notMine));
    }

    {
        const quiet = Promise.all([
            expectSilence(a2, "matchmaking:cancelled"),
            expectSilence(a2, "matchmaking:resumed")
        ]);
        a2.emit("matchmaking:resume", { matchId: "not-a-uuid" });
        a2.emit("matchmaking:resume", {});
        a2.emit("matchmaking:resume", null);
        const [c, r] = await quiet;

        check("H3 a malformed matchId gets no answer at all",
            c === null && r === null);
    }

    // ========================================================
    section("Z. money");
    // ========================================================

    {
        const whole = [];
        for (const u of users) {
            whole.push(`${u.label}:${await isWhole(u)}`);
        }

        check("Z1 every wallet ends exactly where it started",
            whole.every((w) => w.endsWith(":true")),
            whole.join(" "));

        const locked = await row(
            `SELECT COUNT(*)::int n FROM escrows
             WHERE status = 'LOCKED'`);

        check("Z2 no escrow is left LOCKED", locked.n === 0,
            String(locked.n));

        const live = await row(
            `SELECT COUNT(*)::int n FROM matches
             WHERE status IN ('WAITING', 'PLAYING')`);

        check("Z3 no match is left open", live.n === 0, String(live.n));
    }

    // A release still pending when the server stops is cleared, not
    // left to fire into a closing pool.
    {
        const x1 = await connect(A);
        await join(x1);
        await closed(x1);

        check("S1 a release is pending before shutdown",
            internals.queueReleasePending() >= 1,
            String(internals.queueReleasePending()));

        await harness.close({ closePool: true });
        harness = null;

        check("S2 shutdown cleared it",
            internals.queueReleasePending() === 0,
            String(internals.queueReleasePending()));
    }

} finally {

    section("cleanup");

    for (const s of sockets) {
        try { s.disconnect(); } catch { /* already gone */ }
    }

    if (harness) {
        await harness.close({ closePool: true }).catch(() => {});
    }

    if (db) {
        await db.end().catch(() => {});
    }

    await new Promise((r) => setTimeout(r, 300));

    try {
        const result = await cleanupScratchDatabase(scratch);
        check("C-1 the scratch database was dropped", result.dropped);
    } catch (error) {
        console.error(
            `CLEANUP FAILED - ${error.message}\n` +
            `  Drop it by hand:  DROP DATABASE "${scratch}";`);
    }

}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
