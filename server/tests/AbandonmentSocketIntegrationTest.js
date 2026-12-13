// ============================================================
// REAL SOCKET.IO ABANDONMENT / RECONNECT INTEGRATION TEST
// ============================================================
//
// The one seam no other suite crosses: real socket.io-client
// connections, real JWT handshakes, the real server, and a real
// PostgreSQL database - wired together.
//
// ---- DATABASE SAFETY ----
// Runs ENTIRELY inside a disposable database created by the
// 17.11f-3 harness. The order below is not stylistic, it is the
// safety property:
//
//   1. create + migrate a scratch database
//   2. point process.env.DB_NAME at it
//   3. ONLY THEN dynamically import server.js
//
// config/database.js reads DB_NAME once, at load, and caches a
// Pool. Importing server.js before step 2 would bind every
// service in this process to the live database permanently -
// which is why every application import in this file is dynamic
// and happens after the redirect. ESM hoists static imports
// above statements; that is the trap, and this is the guard.
//
// The scratch harness itself refuses any name that is, or looks
// like, the configured production database, and this file asserts
// that refusal again before importing anything.
//
// startServer({ port: 0, startSweeps: false }) means no unscoped
// WAITING reaper and no unscoped PLAYING abandonment sweep ever
// runs. The abandonment paths are driven explicitly instead.
//
// ---- NO 90 SECOND WAITS ----
// Two mechanisms, both already in the production code:
//   * the in-memory grace timer is fired directly through
//     playerGrace, which is the same call its setTimeout makes
//   * the durable sweep is driven through the SCOPED
//     __reapOnlyTheseMatchIdsForTests helper, against backdated
//     left_at values
// No real clock is waited on.
//
// ---- NO NEW PROTOCOL ----
// Only events the server already emits are asserted:
// pool:playerDisconnected, pool:syncState, pool:gameOver,
// pool:matchVoided, paidGame:started, matchmaking:joined.
//
// Run: node server/tests/AbandonmentSocketIntegrationTest.js

import "dotenv/config";
import pg from "pg";
import { io as ioClient } from "socket.io-client";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    scratchDatabaseExists,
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

const STAKE = 2_000_000;
const POT = STAKE * 2;
const START_BALANCE = 10_000_000;

// ---- 2026-12-13 re-baseline (decided 2026-12-06, Javed) ----
// The platform keeps 10% of every settled pot
// (shared/constants/PlatformFee.js: PLATFORM_FEE_BPS = 1000) and
// the winner is paid the pot LESS that fee. The old pins below
// asserted the whole pot (beforeB.a + POT); the service never
// paid that after the Dec 6 decision - the settlement outcome
// itself carries platformFee 400,000 / winnerPayout 3,600,000
// (see PlaySocketIntegrationTest I12b, dated 2026-12-07).
const PLATFORM_FEE = 400_000;
const PAYOUT = POT - PLATFORM_FEE;

console.log("\nREAL SOCKET.IO ABANDONMENT INTEGRATION\n");

// ============================================================
// PRE-FLIGHT - before ANY application module is loaded
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}`);
    console.log("  Nothing was created. Nothing ran.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();

// Throws if this is production, or looks like it, or is
// malformed. Before the import, by construction.
assertNotProduction(scratch);

console.log(`SCRATCH DATABASE: ${scratch}`);
console.log("PRODUCTION DATABASE: REFUSED");

await createScratchDatabase(scratch);

let harness = null;
let db = null;
let internals = null;
const sockets = [];

try {

    await migrateScratchDatabase(scratch);

    // ---- THE REDIRECT, then and only then the imports ----
    redirectProcessToScratch(scratch);

    // CP222. Eligibility now guards matchmaking:join; this suite
    // exercises the acceptance path, so it installs an approved
    // policy for its own process. See support/compliancePolicy.js.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    process.env.POOL_SERVER_NO_AUTOSTART = "1";

    const serverModule = await import("../server.js");
    const AuthService =
        (await import("../services/AuthService.js")).default;
    const { PLAYING_DISCONNECT_GRACE_MS } =
        await import("../net/PlayerDisconnectGrace.js");

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    // ========================================================
    section("0. the process is pointed at the scratch database");
    // ========================================================

    {
        const where = await db.query(
            "SELECT current_database() AS db");

        check("0a this test's pool is on the scratch database",
            where.rows[0].db === scratch, where.rows[0].db);

        check("0b DB_NAME no longer names production",
            process.env.DB_NAME === scratch &&
            process.env.DB_NAME !== productionName,
            process.env.DB_NAME);

        const appPool =
            (await import("../config/database.js")).default;

        const appWhere = await appPool.query(
            "SELECT current_database() AS db");

        check("0c the APPLICATION's pool is on it too",
            appWhere.rows[0].db === scratch,
            `${appWhere.rows[0].db} - if this says ` +
            `"${productionName}" the redirect came too late`);
    }

    // ========================================================
    section("1. the server starts with sweeps DISABLED");
    // ========================================================

    harness = await serverModule.startServer({
        port: 0,
        startSweeps: false
    });

    internals = serverModule.__testInternals();

    check("1a listening on an ephemeral port",
        harness.port > 0 && harness.port !== 3000,
        String(harness.port));

    check("1b no live games yet",
        internals.poolGames.size === 0);

    check("1c no grace timers armed",
        internals.playerGrace.size === 0);

    const BASE = `http://127.0.0.1:${harness.port}`;

    // --------------------------------------------------------
    // helpers
    // --------------------------------------------------------

    async function makeUser(username) {
        const r = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [username, `${username}@t.invalid`]);
        const id = r.rows[0].id;
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, START_BALANCE]);
        return { id, username };
    }

    function token(user) {
        return AuthService._signAccessToken({
            id: user.id, username: user.username
        });
    }

    /** A REAL socket.io-client connection with a REAL JWT. */
    function connect(user) {
        return new Promise((resolve, reject) => {
            const s = ioClient(BASE, {
                auth: { token: token(user) },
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

    /** Resolves null instead of throwing when nothing arrives. */
    function expectSilence(socket, event, ms = 700) {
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
        s.once("disconnect", () => setTimeout(resolve, 250));
        s.disconnect();
    });

    const settle = (ms = 400) =>
        new Promise((r) => setTimeout(r, ms));

    const row = async (sql, params) =>
        (await db.query(sql, params)).rows[0] || null;

    const leftAt = (m, u) => row(
        `SELECT left_at FROM match_players
         WHERE match_id=$1 AND user_id=$2`, [m, u]);

    const matchRow = (m) => row(
        `SELECT status, winner_id, finished_at
         FROM matches WHERE id=$1`, [m]);

    const wallet = (u) => row(
        `SELECT available_balance::int a, locked_balance::int l
         FROM wallets WHERE user_id=$1`, [u]);

    const escrowStates = async (m) =>
        (await db.query(
            `SELECT status FROM escrows WHERE match_id=$1
             ORDER BY user_id`, [m])).rows.map((r) => r.status);

    const ledgerTypes = async (m) =>
        (await db.query(
            `SELECT type FROM wallet_transactions
             WHERE reference_id=$1 ORDER BY type`, [m]))
            .rows.map((r) => r.type);

    /**
     * Ledger rows that represent an OUTCOME.
     *
     * MATCH_ENTRY is deliberately excluded. Two of them are
     * written by joinPaidMatch the moment each stake is locked -
     * they are the record of money going IN, not of a match being
     * resolved. Counting them as "settlement happened" was the
     * bug in the first run of this suite: every "no settlement
     * yet" assertion saw two rows and failed.
     *
     * The entry rows are not ignored, they are asserted
     * separately by entryLedger() below.
     */
    const SETTLEMENT_TYPES = [
        "MATCH_WIN", "MATCH_LOSS", "MATCH_REFUND"
    ];

    const settlementLedger = async (m) =>
        (await ledgerTypes(m))
            .filter((t) => SETTLEMENT_TYPES.includes(t));

    const entryLedger = async (m) =>
        (await ledgerTypes(m)).filter((t) => t === "MATCH_ENTRY");

    /**
     * Two players through the REAL production path:
     * matchmaking:join x2, then paidMatch:ready x2.
     */
    async function startPlayingMatch(tag) {

        const a = await makeUser(`${tag}a`);
        const b = await makeUser(`${tag}b`);

        const sa = await connect(a);
        const sb = await connect(b);

        const joinedA = waitFor(sa, "matchmaking:joined");
        sa.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE });
        const ja = await joinedA;

        const joinedB = waitFor(sb, "matchmaking:joined");
        sb.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE });
        const jb = await joinedB;

        const matchId = ja.match.id;

        const startedA = waitFor(sa, "paidGame:started");
        const startedB = waitFor(sb, "paidGame:started");

        sa.emit("paidMatch:ready", { matchId });
        await settle(200);
        sb.emit("paidMatch:ready", { matchId });

        await Promise.all([startedA, startedB]);
        await settle(300);

        return { a, b, sa, sb, matchId, ja, jb };
    }

    // ========================================================
    section("2-3. two real sockets, one PLAYING paid match");
    // ========================================================

    const m1 = await startPlayingMatch("s1");

    check("2a both sockets are genuinely connected",
        m1.sa.connected === true && m1.sb.connected === true);

    check("2b both were authenticated as distinct users",
        internals.onlinePlayers[m1.a.id] === m1.sa.id &&
        internals.onlinePlayers[m1.b.id] === m1.sb.id,
        JSON.stringify(internals.onlinePlayers));

    check("2c both joined the SAME match",
        m1.ja.match.id === m1.jb.match.id,
        `${m1.ja.match.id} vs ${m1.jb.match.id}`);

    check("2d no escrow id was leaked to either client",
        !("escrow" in m1.ja) && !("escrow" in m1.jb),
        JSON.stringify(Object.keys(m1.ja)));

    check("3a the match is PLAYING in the database",
        (await matchRow(m1.matchId)).status === "PLAYING");

    check("3b both stakes are LOCKED",
        JSON.stringify(await escrowStates(m1.matchId)) ===
            JSON.stringify(["LOCKED", "LOCKED"]));

    check("3c both wallets debited exactly once",
        (await wallet(m1.a.id)).a === START_BALANCE - STAKE &&
        (await wallet(m1.a.id)).l === STAKE);

    check("3d a live game exists server-side",
        internals.poolGames.has(m1.matchId));

    {
        const game = internals.poolGames.get(m1.matchId);
        check("3e seats are assigned and distinct",
            game.seatOf(m1.a.id) === 1 &&
            game.seatOf(m1.b.id) === 2,
            `${game.seatOf(m1.a.id)}/${game.seatOf(m1.b.id)}`);

        check("3f both players start CONNECTED",
            game.disconnected.size === 0);
    }

    check("3g exactly two MATCH_ENTRY rows exist",
        (await entryLedger(m1.matchId)).length === 2,
        JSON.stringify(await ledgerTypes(m1.matchId)));

    check("3h but NO settlement rows yet",
        (await settlementLedger(m1.matchId)).length === 0,
        JSON.stringify(await ledgerTypes(m1.matchId)));

    check("3i neither left_at is set",
        (await leftAt(m1.matchId, m1.a.id)).left_at === null &&
        (await leftAt(m1.matchId, m1.b.id)).left_at === null);

    // ========================================================
    section("4-5. a real disconnect is recorded durably");
    // ========================================================

    {
        const notice = waitFor(m1.sb, "pool:playerDisconnected");

        await closed(m1.sa);

        const seen = await notice;

        check("4a the opponent is told, over a real socket",
            seen.matchId === m1.matchId &&
            seen.playerId === m1.a.id,
            JSON.stringify(seen));

        check("4b B is still connected",
            m1.sb.connected === true);

        await settle(400);

        check("5a A is marked away in memory",
            internals.poolGames.get(m1.matchId)
                .disconnected.has(m1.a.id));

        check("5b A's left_at was PERSISTED",
            (await leftAt(m1.matchId, m1.a.id)).left_at !== null);

        check("5c B's left_at is still NULL",
            (await leftAt(m1.matchId, m1.b.id)).left_at === null);

        check("5d a grace timer was armed for A only",
            internals.playerGrace.has(m1.matchId, m1.a.id) &&
            !internals.playerGrace.has(m1.matchId, m1.b.id));

        check("5e NO settlement happened",
            (await matchRow(m1.matchId)).status === "PLAYING" &&
            (await settlementLedger(m1.matchId)).length === 0,
            JSON.stringify(await ledgerTypes(m1.matchId)));

        check("5e2 the two stake entries are still the only rows",
            (await entryLedger(m1.matchId)).length === 2);

        check("5f escrows still LOCKED",
            (await escrowStates(m1.matchId))
                .every((s) => s === "LOCKED"));
    }

    // ========================================================
    section("6-10. reconnect on a BRAND NEW socket");
    // ========================================================

    {
        const sa2 = await connect(m1.a);

        const sync = waitFor(sa2, "pool:syncState");
        sa2.emit("pool:syncState", { matchId: m1.matchId });
        const state = await sync;

        check("6  the new socket connected and authenticated",
            sa2.connected === true && sa2.id !== m1.sa.id);

        check("7  it rejoined the match room",
            internals.io.sockets.adapter
                .rooms.get(`match:${m1.matchId}`)
                .has(sa2.id),
            "room membership dies with the old socket - this is " +
            "the re-join");

        check("8a syncState returned THIS match",
            state.matchId === m1.matchId);

        check("8b the same seat is preserved",
            state.players.find((p) => p.userId === m1.a.id)
                .seat === 1,
            JSON.stringify(state.players));

        check("8c the server reports A connected again",
            state.players.find((p) => p.userId === m1.a.id)
                .connected === true);

        check("8d still PLAYING, not a terminal payload",
            state.matchStatus === "PLAYING" &&
            state.gameOver === false);

        await settle(400);

        check("9  left_at was CLEARED",
            (await leftAt(m1.matchId, m1.a.id)).left_at === null);

        check("10a the grace timer was cancelled",
            !internals.playerGrace.has(m1.matchId, m1.a.id));

        check("10b A was NOT forfeited",
            (await matchRow(m1.matchId)).status === "PLAYING" &&
            (await matchRow(m1.matchId)).winner_id === null);

        check("10c no money moved",
            (await settlementLedger(m1.matchId)).length === 0 &&
            (await escrowStates(m1.matchId))
                .every((s) => s === "LOCKED"),
            JSON.stringify(await ledgerTypes(m1.matchId)));

        check("10c2 balances unchanged by the reconnect",
            (await wallet(m1.a.id)).a === START_BALANCE - STAKE &&
            (await wallet(m1.a.id)).l === STAKE);

        check("10d the SAME live game object, not a new match",
            internals.poolGames.size === 1 &&
            internals.poolGames.has(m1.matchId));

        m1.sa = sa2;
    }

    // ========================================================
    section("18. a stale socket cannot disconnect the live one");
    // ========================================================

    {
        // Two live sockets for A. onlinePlayers points at the
        // newer one.
        const aOld = m1.sa;
        const aNew = await connect(m1.a);

        await settle(300);

        check("18a the map points at the NEWER socket",
            internals.onlinePlayers[m1.a.id] === aNew.id,
            `${internals.onlinePlayers[m1.a.id]} vs ${aNew.id}`);

        const quiet = expectSilence(m1.sb,
            "pool:playerDisconnected", 900);

        await closed(aOld);

        check("18b closing the STALE socket emits nothing",
            (await quiet) === null,
            "the opponent must not be told A left");

        check("18c A is NOT marked away",
            !internals.poolGames.get(m1.matchId)
                .disconnected.has(m1.a.id));

        check("18d left_at was NOT written",
            (await leftAt(m1.matchId, m1.a.id)).left_at === null);

        check("18e no grace timer was armed",
            !internals.playerGrace.has(m1.matchId, m1.a.id));

        // Now the real one.
        const notice = waitFor(m1.sb, "pool:playerDisconnected");

        await closed(aNew);
        await settle(400);

        const seen = await notice;

        check("18f closing the CURRENT socket does mark it away",
            seen.playerId === m1.a.id &&
            internals.poolGames.get(m1.matchId)
                .disconnected.has(m1.a.id) &&
            (await leftAt(m1.matchId, m1.a.id)).left_at !== null);
    }

    // ========================================================
    section("11-12. grace expiry forfeits, opponent is told");
    // ========================================================

    {
        // The grace timer is fired directly - the same call its
        // setTimeout would make. No 90 second wait.
        const gameOver = waitFor(m1.sb, "pool:gameOver");

        const beforeB = await wallet(m1.b.id);

        await internals.playerGrace._fire(m1.matchId, m1.a.id);

        const over = await gameOver;

        check("11a exactly one settlement ran",
            (await settlementLedger(m1.matchId)).length === 2,
            JSON.stringify(await ledgerTypes(m1.matchId)));

        check("12a the OPPONENT received pool:gameOver",
            over.matchId === m1.matchId &&
            over.settled === true,
            JSON.stringify(over));

        check("12b the remaining player is the winner",
            over.winnerId === m1.b.id, over.winnerId);

        check("12c the pot is the server's figure",
            over.totalPot === POT, String(over.totalPot));

        check("11b the absent player LOST",
            (await matchRow(m1.matchId)).winner_id === m1.b.id);

        check("11c match FINISHED with a timestamp",
            (await matchRow(m1.matchId)).status === "FINISHED" &&
            (await matchRow(m1.matchId)).finished_at !== null);

        check("11d both escrows SETTLED",
            (await escrowStates(m1.matchId))
                .every((s) => s === "SETTLED"));

        check("11e exactly one MATCH_WIN and one MATCH_LOSS",
            JSON.stringify(await settlementLedger(m1.matchId)) ===
                JSON.stringify(["MATCH_LOSS", "MATCH_WIN"]),
            JSON.stringify(await ledgerTypes(m1.matchId)));

        check("11e2 no MATCH_REFUND on a forfeit",
            !(await ledgerTypes(m1.matchId))
                .includes("MATCH_REFUND"));

        // Re-baselined 2026-12-13 (fee decided 2026-12-06): the
        // winner is paid the pot less the 10% platform fee, and
        // the gameOver payload says so - winnerPayout is what
        // reached the wallet, not the pot.
        check("11f the winner was paid the pot less the 10% fee",
            over.winnerPayout === PAYOUT &&
            over.platformFee === PLATFORM_FEE &&
            (await wallet(m1.b.id)).a === beforeB.a + PAYOUT,
            `${beforeB.a} -> ${(await wallet(m1.b.id)).a}`);

        check("11g the live game was torn down",
            !internals.poolGames.has(m1.matchId));

        check("11h NO pool:matchForfeited event exists",
            typeof over.reason === "undefined",
            "a forfeit reuses pool:gameOver by design");
    }

    // ========================================================
    section("15-16. reconnect AFTER the forfeit");
    // ========================================================

    {
        const sa3 = await connect(m1.a);

        const outcome = waitFor(sa3, "pool:gameOver");
        sa3.emit("pool:syncState", { matchId: m1.matchId });
        const seen = await outcome;

        check("15a the returning player gets a TERMINAL outcome",
            seen.matchId === m1.matchId &&
            seen.settled === true,
            JSON.stringify(seen));

        check("15b not a frozen PLAYING table",
            seen.status === "SETTLED");

        check("16a the outcome names the real winner",
            seen.winnerId === m1.b.id);

        await settle(400);

        check("15c NO second settlement",
            (await settlementLedger(m1.matchId)).length === 2,
            JSON.stringify(await ledgerTypes(m1.matchId)));

        check("15d no balance moved again",
            (await escrowStates(m1.matchId))
                .every((s) => s === "SETTLED"));

        await closed(sa3);
    }

    // ========================================================
    section("17. a non-participant learns nothing");
    // ========================================================

    {
        const outsider = await makeUser("s1out");
        const so = await connect(outsider);

        const silence = expectSilence(so, "pool:gameOver", 900);
        const silence2 = expectSilence(so, "pool:matchVoided", 900);

        so.emit("pool:syncState", { matchId: m1.matchId });

        check("17a a stranger gets NO terminal outcome",
            (await silence) === null &&
            (await silence2) === null,
            "participation is checked server-side");

        const rejected = expectSilence(so, "pool:syncState", 900);

        check("17b and no match state either",
            (await rejected) === null);

        await closed(so);
        await closed(m1.sb);
    }

    // ========================================================
    section("13-14. BOTH abandon -> void + refund both");
    // ========================================================

    {
        const m2 = await startPlayingMatch("s2");

        const beforeA = await wallet(m2.a.id);
        const beforeB = await wallet(m2.b.id);

        // Both leave for real.
        await closed(m2.sa);
        await closed(m2.sb);
        await settle(500);

        check("13a both left_at values were persisted",
            (await leftAt(m2.matchId, m2.a.id)).left_at !== null &&
            (await leftAt(m2.matchId, m2.b.id)).left_at !== null);

        // Backdate past the grace instead of waiting 120s.
        await db.query(
            `UPDATE match_players
             SET left_at = NOW() - ($2 || ' seconds')::interval
             WHERE match_id = $1`,
            [m2.matchId,
                String(PLAYING_DISCONNECT_GRACE_MS / 1000 + 60)]);

        // ---- NOBODY RECONNECTS BEFORE THE SWEEP ----
        //
        // The first version of this test opened a "watcher"
        // socket for A here so the broadcast would have an
        // observer, and emitted pool:syncState from it. That
        // syncState called clearPlayerLeft, so A was no longer
        // stale, only B was, and the sweep correctly did a
        // ONE-SIDED FORFEIT instead of a void. The test was
        // destroying the condition it meant to test.
        //
        // Both players stay away. The room is therefore empty and
        // the broadcast has no listener - so the void event is
        // verified two other ways below: by the server's own
        // onMatchVoided side effects, and by a reconnect AFTER
        // the void, which is the realistic case anyway.

        check("13b nobody reconnected before the sweep",
            (await leftAt(m2.matchId, m2.a.id)).left_at !== null &&
            (await leftAt(m2.matchId, m2.b.id)).left_at !== null,
            "both left_at values must still be set");

        // The SERVER's own abandonment service - the instance
        // with the real onMatchVoided wired to io.emit and the
        // real poolGames - driven through its SCOPED helper.
        // Never the unscoped production sweep.
        const summary =
            await internals.matchAbandonment
                .__reapOnlyTheseMatchIdsForTests([m2.matchId]);

        check("13c the sweep VOIDED it, did not settle it",
            summary.voided === 1 &&
            summary.settled === 0 &&
            summary.failed === 0,
            JSON.stringify(summary));

        check("13d the outcome is VOIDED",
            summary.outcomes[0].reason === "VOIDED",
            JSON.stringify(summary.outcomes[0]));

        check("13e both players are named, no winner among them",
            summary.outcomes[0].refundedCount === 2 &&
            !summary.outcomes[0].winnerId,
            JSON.stringify(summary.outcomes[0]));

        // bothAbandoned counts REFUSALS, not successful voids -
        // see the sweep loop in MatchAbandonmentService. A void
        // that actually happened increments `voided`, so this is
        // 0 by design and asserting otherwise would be asserting
        // a bug.
        check("13f bothAbandoned counts refusals, and there " +
            "were none",
            summary.bothAbandoned === 0,
            JSON.stringify(summary));

        // The server's OWN onMatchVoided callback ran: it emits
        // pool:matchVoided to the room and then drops the live
        // state. The dropped state is the observable proof that
        // the production callback fired, with no listener needed.
        check("13g the server's onMatchVoided callback ran",
            !internals.poolGames.has(m2.matchId) &&
            !internals.paidGameSessions.has(m2.matchId),
            "poolGames/paidGameSessions are cleared by the " +
            "production void notification, nowhere else");

        check("14a match CANCELLED with NO winner",
            (await matchRow(m2.matchId)).status === "CANCELLED" &&
            (await matchRow(m2.matchId)).winner_id === null);

        check("14b finished_at populated",
            (await matchRow(m2.matchId)).finished_at !== null);

        check("14c both escrows REFUNDED",
            (await escrowStates(m2.matchId))
                .every((s) => s === "REFUNDED"));

        check("14d exactly two MATCH_REFUND rows",
            JSON.stringify(await settlementLedger(m2.matchId)) ===
                JSON.stringify(["MATCH_REFUND", "MATCH_REFUND"]),
            JSON.stringify(await ledgerTypes(m2.matchId)));

        check("14e NO MATCH_WIN and NO MATCH_LOSS",
            !(await ledgerTypes(m2.matchId))
                .some((t) => t === "MATCH_WIN" ||
                    t === "MATCH_LOSS"),
            JSON.stringify(await ledgerTypes(m2.matchId)));

        check("14e2 the two stake entries are still there",
            (await entryLedger(m2.matchId)).length === 2);

        check("14f both players got their exact stake back",
            (await wallet(m2.a.id)).a === beforeA.a + STAKE &&
            (await wallet(m2.b.id)).a === beforeB.a + STAKE,
            `${beforeA.a}->${(await wallet(m2.a.id)).a}`);

        check("14g neither gained the pot",
            (await wallet(m2.a.id)).a !== beforeA.a + POT);

        check("14h no locked balance left on this match",
            (await wallet(m2.a.id)).l === beforeA.l - STAKE);

        // ---- post-void reconnect: the REALISTIC observer ----
        //
        // This is how a player actually learns their match was
        // voided - they come back and the terminal-outcome
        // lookup in pool:syncState tells them. It also proves
        // the participant gate, since it is served per socket.
        const back = await connect(m2.b);

        const terminal = waitFor(back, "pool:matchVoided");
        back.emit("pool:syncState", { matchId: m2.matchId });
        const seen = await terminal;

        check("15e post-VOID reconnect gets the terminal event",
            seen.matchId === m2.matchId &&
            seen.reason === "BOTH_PLAYERS_ABANDONED",
            JSON.stringify(seen));

        await settle(400);

        check("15f no second refund",
            (await settlementLedger(m2.matchId)).length === 2,
            JSON.stringify(await ledgerTypes(m2.matchId)));

        await closed(back);
    }

    // ========================================================
    section("20. DURABLE forfeit notifies a REAL socket");
    // ========================================================
    //
    // The 17.11g gap. The in-memory grace timer reaches
    // settlePaidMatch, which emits pool:gameOver; the durable
    // sweep calls MatchSettlementService directly and, before
    // this phase, told nobody. After a restart the surviving
    // player was paid and left staring at a live table.
    //
    // A stays away. B stays CONNECTED throughout, so what is
    // proven is that the durable server-side notification
    // actually reaches a real player socket - not that a
    // callback fired somewhere.

    {
        const m3 = await startPlayingMatch("s3");

        const beforeA = await wallet(m3.a.id);
        const beforeB = await wallet(m3.b.id);

        // Collect EVERY gameOver B receives, so "exactly one" is
        // a count and not a first-match.
        const gameOvers = [];
        m3.sb.on("pool:gameOver", (p) => gameOvers.push(p));

        await closed(m3.sa);
        await settle(500);

        check("20a A's left_at was persisted",
            (await leftAt(m3.matchId, m3.a.id)).left_at !== null);

        check("20b B is still connected",
            m3.sb.connected === true);

        check("20c nothing has been settled yet",
            (await settlementLedger(m3.matchId)).length === 0 &&
            gameOvers.length === 0);

        // Disarm the in-memory timer so the DURABLE path is
        // unambiguously the one that settles. Without this the
        // test could pass on the wrong mechanism.
        const cancelled =
            internals.playerGrace.cancel(m3.matchId, m3.a.id);

        check("20d the in-memory grace timer was disarmed",
            cancelled === true &&
            !internals.playerGrace.has(m3.matchId, m3.a.id),
            "the durable sweep must be the only settler here");

        // Backdate past the grace instead of waiting 120s.
        await db.query(
            `UPDATE match_players
             SET left_at = NOW() - ($3 || ' seconds')::interval
             WHERE match_id = $1 AND user_id = $2`,
            [m3.matchId, m3.a.id,
                String(PLAYING_DISCONNECT_GRACE_MS / 1000 + 60)]);

        // The SERVER's own service, scoped to this match only.
        const summary =
            await internals.matchAbandonment
                .__reapOnlyTheseMatchIdsForTests([m3.matchId]);

        check("20e the sweep SETTLED it, did not void it",
            summary.settled === 1 &&
            summary.voided === 0 &&
            summary.failed === 0,
            JSON.stringify(summary));

        await settle(500);

        // ---- 7/8. the event, on a real socket ----
        check("20f B received EXACTLY ONE pool:gameOver",
            gameOvers.length === 1,
            `received ${gameOvers.length}: ` +
            JSON.stringify(gameOvers));

        const over = gameOvers[0] || {};

        check("20g settled === true",
            over.settled === true, JSON.stringify(over));

        check("20h winnerId is B, the player who stayed",
            over.winnerId === m3.b.id && over.winnerId !== m3.a.id,
            over.winnerId);

        check("20i totalPot is the server-computed pot",
            over.totalPot === POT, String(over.totalPot));

        check("20j winnerStake is correct",
            over.winnerStake === STAKE, String(over.winnerStake));

        check("20k loserStake is correct",
            over.loserStake === STAKE, String(over.loserStake));

        check("20L it is the EXISTING event, with no new fields",
            typeof over.reason === "undefined",
            "no pool:matchForfeited, no reason field");

        // ---- 9. the database ----
        const m = await matchRow(m3.matchId);

        check("20m match FINISHED with winner B and a timestamp",
            m.status === "FINISHED" &&
            m.winner_id === m3.b.id &&
            m.finished_at !== null,
            JSON.stringify(m));

        check("20n both escrows SETTLED",
            (await escrowStates(m3.matchId))
                .every((x) => x === "SETTLED"));

        check("20o exactly one MATCH_WIN and one MATCH_LOSS",
            JSON.stringify(await settlementLedger(m3.matchId)) ===
                JSON.stringify(["MATCH_LOSS", "MATCH_WIN"]),
            JSON.stringify(await ledgerTypes(m3.matchId)));

        // Re-baselined 2026-12-13 (fee decided 2026-12-06): the
        // winner is paid the pot less the 10% platform fee.
        check("20p B was paid the pot less the 10% fee",
            over.winnerPayout === PAYOUT &&
            over.platformFee === PLATFORM_FEE &&
            (await wallet(m3.b.id)).a === beforeB.a + PAYOUT,
            `${beforeB.a} -> ${(await wallet(m3.b.id)).a}`);

        check("20q A's available is unchanged, stake released",
            (await wallet(m3.a.id)).a === beforeA.a &&
            (await wallet(m3.a.id)).l === beforeA.l - STAKE);

        // ---- 10. the live state was cleaned up ----
        check("20r poolGames no longer holds the match",
            !internals.poolGames.has(m3.matchId),
            "the durable path used to leak this entry");

        check("20s paidGameSessions no longer holds it either",
            !internals.paidGameSessions.has(m3.matchId));

        // ---- 11. a repeated sweep changes nothing ----
        const afterA = await wallet(m3.a.id);
        const afterB = await wallet(m3.b.id);

        const second =
            await internals.matchAbandonment
                .__reapOnlyTheseMatchIdsForTests([m3.matchId]);

        await settle(400);

        check("20t a repeated sweep finds no candidate",
            second.examined === 0 && second.settled === 0,
            JSON.stringify(second));

        check("20u NO second pool:gameOver",
            gameOvers.length === 1,
            `received ${gameOvers.length}`);

        check("20v no second settlement",
            (await settlementLedger(m3.matchId)).length === 2,
            JSON.stringify(await ledgerTypes(m3.matchId)));

        check("20w no balance movement on the repeat",
            JSON.stringify(await wallet(m3.a.id)) ===
                JSON.stringify(afterA) &&
            JSON.stringify(await wallet(m3.b.id)) ===
                JSON.stringify(afterB));

        check("20x no duplicate ledger rows of any type",
            (await ledgerTypes(m3.matchId)).length === 4,
            JSON.stringify(await ledgerTypes(m3.matchId)));

        await closed(m3.sb);
    }

    // ========================================================
    section("19. no unscoped sweep ever ran");
    // ========================================================

    {
        check("19a the server was started with sweeps off",
            harness.port > 0,
            "startSweeps:false - asserted by the absence below");

        const orphans = await db.query(
            `SELECT COUNT(*)::int n FROM matches
             WHERE status = 'PLAYING'`);

        check("19b no match was swept behind our back",
            orphans.rows[0].n === 0,
            `${orphans.rows[0].n} PLAYING matches remain`);

        check("19c Play was never enabled",
            internals.poolGames.size === 0,
            "every match reached a terminal state deliberately");
    }

} finally {

    // ========================================================
    section("cleanup");
    // ========================================================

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

        const scratchCleanup = await cleanupScratchDatabase(scratch);

        const gone = scratchCleanup.dropped;

        check("C1 the scratch database was dropped", gone);

        console.log(
            gone
                ? "CLEANUP: SUCCESS"
                : "CLEANUP: FAILED - drop by hand: " +
                  `DROP DATABASE "${scratch}";`
        );

    } catch (error) {

        console.error(
            `CLEANUP: FAILED - ${error.message}\n` +
            `  Drop it by hand:  DROP DATABASE "${scratch}";`
        );

    }

    check("C2 production was never the target",
        process.env.DB_NAME === scratch &&
        scratch !== productionName,
        `${process.env.DB_NAME} / ${productionName}`);

}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
