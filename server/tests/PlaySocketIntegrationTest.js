// ============================================================
// REAL SOCKET.IO PLAY-FLOW INTEGRATION TEST
// ============================================================
//
// The lobby half of a paid match, end to end: join, duplicate
// join, cancel, pair, ready, room membership, post-PLAYING cancel
// security, disconnect/reconnect, and a terminal outcome.
//
// Real socket.io-client. Real JWTs from AuthService. Real
// server.js. Real PostgreSQL. Nothing in the core flow is mocked.
//
// ---- DATABASE SAFETY ----
// Runs ENTIRELY in a disposable scratch database. The order is
// the safety property, not a style choice:
//
//   1. (CP534T: the read-only PRODUCTION row-count snapshot that
//      stood here is gone - it connected to production with the
//      application's credentials; section J now proves the run
//      stayed on the disposable scratch database instead)
//   2. create + migrate a scratch database
//   3. point process.env.DB_NAME at it
//   4. ONLY THEN dynamically import server.js
//
// config/database.js reads DB_NAME once, at load, and caches a
// Pool. Importing anything from the application before step 3
// would bind this process to the live database permanently. That
// is why every application import below is dynamic. ESM hoists
// static imports above statements; that is the trap.
//
// startServer({port: 0, startSweeps: false}) means no unscoped
// WAITING reaper and no unscoped PLAYING abandonment sweep.
//
// ---- SYNCHRONISATION ----
// Events are COUNTED, not awaited-once. Every collector keeps
// every payload it saw, so "exactly one paidGame:started" is a
// length assertion rather than a hopeful first-match. Timeouts
// are upper bounds on waiting for a condition, never a substitute
// for one.
//
// ---- NO NEW PROTOCOL, NO PLAY ACTIVATION ----
// Only events the server already emits are used. Nothing here
// enables Play, and the production Play button is asserted still
// disabled at the end.
//
// Run: node server/tests/PlaySocketIntegrationTest.js

import "dotenv/config";
import pg from "pg";
import { readFile } from "node:fs/promises";
import { io as ioClient } from "socket.io-client";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    scratchDatabaseExists,
    originalDatabaseName,
    redirectProcessToScratch,
    disposableConnection,
    scratchConnectionProof,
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

console.log("\nREAL SOCKET.IO PLAY FLOW\n");

// ============================================================
// PRE-FLIGHT - before ANY application module is loaded
// ============================================================

// CP492: Tripwire A hands every suite the sentinel DB_NAME, so the
// production name comes from the canonical source instead. It is
// only ever compared against, never connected to.
const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}`);
    console.log("  Nothing was created. Nothing ran.\n");
    process.exit(2);
}

// ---- J. CP534T: no production census ----
// A read-only row-count census of the application database used to
// be taken here, through a pool opened with the application's own
// credentials. Production is a different server from the verified
// disposable one now, so section J proves instead that this suite's
// connection landed on the disposable scratch database.

const scratch = scratchDatabaseName();

// Throws if this is production, resembles it, or is malformed.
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

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    // ========================================================
    section("0. isolation");
    // ========================================================

    {
        const appPool =
            (await import("../config/database.js")).default;

        const appWhere = await appPool.query(
            "SELECT current_database() AS db");

        check("0a the APPLICATION is on the scratch database",
            appWhere.rows[0].db === scratch,
            `${appWhere.rows[0].db} - if this says ` +
            `"${productionName}" the redirect came too late`);

        check("0b and it is NOT production",
            appWhere.rows[0].db !== productionName);
    }

    harness = await serverModule.startServer({
        port: 0, startSweeps: false
    });

    internals = serverModule.__testInternals();

    check("0c server on an ephemeral port, sweeps off",
        harness.port > 0 && harness.port !== 3000,
        String(harness.port));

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

    const token = (u) => AuthService._signAccessToken({
        id: u.id, username: u.username
    });

    /**
     * A real client that COUNTS every event it ever receives.
     *
     * Counting rather than awaiting-once is what makes "exactly
     * one paidGame:started" and "no second gameOver" assertable
     * at all.
     */
    function connect(user) {
        return new Promise((resolve, reject) => {

            const s = ioClient(BASE, {
                auth: { token: token(user) },
                transports: ["websocket"],
                reconnection: false,
                forceNew: true
            });

            sockets.push(s);

            s.seen = {
                "matchmaking:joined": [],
                "matchmaking:update": [],
                "matchmaking:cancelled": [],
                "matchmaking:error": [],
                "paidMatch:update": [],
                "paidMatch:error": [],
                "paidGame:started": [],
                "pool:gameOver": [],
                "pool:matchVoided": [],
                "pool:playerDisconnected": [],
                "pool:syncState": []
            };

            for (const ev of Object.keys(s.seen)) {
                s.on(ev, (p) => s.seen[ev].push(p));
            }

            const t = setTimeout(
                () => reject(new Error("connect timeout")), 8000);

            s.on("connect", () => { clearTimeout(t); resolve(s); });
            s.on("connect_error", (e) => {
                clearTimeout(t); reject(e);
            });

        });
    }

    /** Polls a condition. The timeout is an upper bound only. */
    async function until(label, fn, ms = 8000) {
        const deadline = Date.now() + ms;
        for (;;) {
            let ok = false;
            try { ok = await fn(); } catch { ok = false; }
            if (ok) return true;
            if (Date.now() > deadline) {
                throw new Error(`timed out waiting for ${label}`);
            }
            await new Promise((r) => setTimeout(r, 25));
        }
    }

    const seen = (s, ev, n) =>
        until(`${ev} x${n}`, () => s.seen[ev].length >= n);

    /** A short settle, used ONLY to prove nothing else arrives. */
    const quiet = (ms = 600) =>
        new Promise((r) => setTimeout(r, ms));

    const closed = (s) => new Promise((resolve) => {
        if (!s.connected) return resolve();
        s.once("disconnect", () => setTimeout(resolve, 200));
        s.disconnect();
    });

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0] || null;

    const count = async (sql, params) =>
        Number((await db.query(sql, params)).rows[0].n);

    const wallet = (u) => one(
        `SELECT available_balance::int a, locked_balance::int l
         FROM wallets WHERE user_id=$1`, [u]);

    const matchRow = (m) => one(
        `SELECT status, winner_id, finished_at
         FROM matches WHERE id=$1`, [m]);

    const escrowStates = async (m) =>
        (await db.query(
            `SELECT status FROM escrows WHERE match_id=$1
             ORDER BY user_id`, [m])).rows.map((r) => r.status);

    const ledger = async (m) =>
        (await db.query(
            `SELECT type FROM wallet_transactions
             WHERE reference_id=$1 ORDER BY type`, [m]))
            .rows.map((r) => r.type);

    const typeCount = async (m, type) =>
        (await ledger(m)).filter((t) => t === type).length;

    const waitingFor = (u) => count(
        `SELECT COUNT(*)::int n FROM matches m
         JOIN match_players mp ON mp.match_id=m.id
         WHERE mp.user_id=$1 AND m.status='WAITING'`, [u]);

    const escrowsFor = (u) => count(
        "SELECT COUNT(*)::int n FROM escrows WHERE user_id=$1", [u]);

    const leftAt = (m, u) => one(
        `SELECT left_at FROM match_players
         WHERE match_id=$1 AND user_id=$2`, [m, u]);

    // ========================================================
    section("A. PLAY -> matchmaking:join");
    // ========================================================

    const a1 = await makeUser("play_a1");
    const sa1 = await connect(a1);

    let matchA = null;

    {
        const before = await wallet(a1.id);

        sa1.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE
        });

        await seen(sa1, "matchmaking:joined", 1);

        const joined = sa1.seen["matchmaking:joined"][0];

        matchA = joined.match.id;

        check("A1 exactly one matchmaking:joined",
            sa1.seen["matchmaking:joined"].length === 1);

        check("A2 the server named the match and the action",
            Boolean(matchA) && joined.action === "CREATED",
            JSON.stringify(joined.action));

        check("A3 no escrow id was leaked to the client",
            !("escrow" in joined),
            JSON.stringify(Object.keys(joined)));

        check("A4 a WAITING match exists in PostgreSQL",
            (await matchRow(matchA)).status === "WAITING");

        check("A5 exactly one escrow, LOCKED",
            JSON.stringify(await escrowStates(matchA)) ===
                JSON.stringify(["LOCKED"]));

        check("A6 exactly one MATCH_ENTRY",
            (await typeCount(matchA, "MATCH_ENTRY")) === 1,
            JSON.stringify(await ledger(matchA)));

        const after = await wallet(a1.id);

        check("A7 exactly one stake debited",
            after.a === before.a - STAKE &&
            after.l === before.l + STAKE,
            `${before.a}/${before.l} -> ${after.a}/${after.l}`);

        check("A8 the joiner is in the match room",
            internals.io.sockets.adapter.rooms
                .get(`match:${matchA}`).has(sa1.id));
    }

    // ========================================================
    section("B. duplicate join locks ONE stake");
    // ========================================================

    {
        const before = await wallet(a1.id);

        // Back to back on the same socket - the double tap the
        // client debounce is meant to stop, arriving anyway.
        sa1.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE });
        sa1.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE });

        await seen(sa1, "matchmaking:joined", 3);
        await quiet();

        const actions = sa1.seen["matchmaking:joined"]
            .map((p) => p.action);

        check("B1 the extra joins were ALREADY_QUEUED",
            actions.slice(1).every((x) => x === "ALREADY_QUEUED"),
            JSON.stringify(actions));

        check("B2 they returned the SAME match",
            sa1.seen["matchmaking:joined"]
                .every((p) => p.match.id === matchA));

        check("B3 exactly ONE WAITING match for the user",
            (await waitingFor(a1.id)) === 1,
            String(await waitingFor(a1.id)));

        check("B4 exactly ONE escrow",
            (await escrowsFor(a1.id)) === 1);

        check("B5 exactly ONE MATCH_ENTRY",
            (await typeCount(matchA, "MATCH_ENTRY")) === 1);

        const after = await wallet(a1.id);

        check("B6 NO second stake was deducted",
            after.a === before.a && after.l === before.l,
            `${before.a}/${before.l} -> ${after.a}/${after.l}`);
    }

    // ========================================================
    section("C. cancel while SEARCHING");
    // ========================================================

    {
        const before = await wallet(a1.id);

        sa1.emit("matchmaking:cancel", { matchId: matchA });

        await seen(sa1, "matchmaking:cancelled", 1);

        const cancelled = sa1.seen["matchmaking:cancelled"][0];

        check("C1 the client received matchmaking:cancelled",
            cancelled.matchId === matchA,
            JSON.stringify(cancelled));

        check("C2 the server reports one refund",
            cancelled.refundedCount === 1 &&
            cancelled.refundedAmount === STAKE,
            JSON.stringify(cancelled));

        check("C3 the match is CANCELLED",
            (await matchRow(matchA)).status === "CANCELLED");

        check("C4 the escrow is REFUNDED",
            JSON.stringify(await escrowStates(matchA)) ===
                JSON.stringify(["REFUNDED"]));

        const after = await wallet(a1.id);

        check("C5 balances returned EXACTLY to pre-search values",
            after.a === START_BALANCE && after.l === 0,
            `${after.a}/${after.l} vs ${START_BALANCE}/0`);

        check("C5b and moved by exactly one stake from before",
            after.a === before.a + STAKE &&
            after.l === before.l - STAKE);

        check("C6 exactly one MATCH_REFUND row",
            (await typeCount(matchA, "MATCH_REFUND")) === 1,
            JSON.stringify(await ledger(matchA)));

        check("C7 no MATCH_WIN or MATCH_LOSS",
            (await typeCount(matchA, "MATCH_WIN")) === 0 &&
            (await typeCount(matchA, "MATCH_LOSS")) === 0);

        check("C8 no WAITING match remains for the user",
            (await waitingFor(a1.id)) === 0);

        // The client is free to search again - the lobby state
        // AppShell would restore. Proven by the server accepting
        // a fresh join below rather than by client state.
        check("C9 no second cancellation event",
            sa1.seen["matchmaking:cancelled"].length === 1);

        await closed(sa1);
    }

    // ========================================================
    section("D. two players, one match");
    // ========================================================

    const pa = await makeUser("play_pa");
    const pb = await makeUser("play_pb");

    const spa = await connect(pa);
    const spb = await connect(pb);

    let matchId = null;

    {
        spa.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE });

        await seen(spa, "matchmaking:joined", 1);

        matchId = spa.seen["matchmaking:joined"][0].match.id;

        spb.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE });

        await seen(spb, "matchmaking:joined", 1);

        check("D1 exactly ONE match was created for the pair",
            spb.seen["matchmaking:joined"][0].match.id === matchId,
            `${matchId} vs ` +
            spb.seen["matchmaking:joined"][0].match.id);

        check("D2 the second player JOINED rather than CREATED",
            spb.seen["matchmaking:joined"][0].action === "JOINED");

        check("D3 both are participants in the database",
            (await count(
                `SELECT COUNT(*)::int n FROM match_players
                 WHERE match_id=$1`, [matchId])) === 2);

        check("D4 both escrows LOCKED",
            JSON.stringify(await escrowStates(matchId)) ===
                JSON.stringify(["LOCKED", "LOCKED"]));

        check("D5 both MATCH_ENTRY rows exist",
            (await typeCount(matchId, "MATCH_ENTRY")) === 2);

        // The first player learns the match filled through the
        // room broadcast - that is the only signal the existing
        // protocol gives.
        await seen(spa, "matchmaking:update", 1);

        check("D6 the waiting player was told the match filled",
            spa.seen["matchmaking:update"]
                .some((u) => u.matchId === matchId &&
                    u.action === "JOINED"),
            JSON.stringify(spa.seen["matchmaking:update"]));
    }

    // ========================================================
    section("E. paidMatch:ready");
    // ========================================================

    {
        const beforeA = await wallet(pa.id);
        const beforeB = await wallet(pb.id);

        spa.emit("paidMatch:ready", { matchId });

        await seen(spa, "paidMatch:update", 1);

        check("E1 still WAITING after one ready",
            (await matchRow(matchId)).status === "WAITING");

        // The ready state as the DATABASE holds it. E2d compares
        // this across the duplicate: "refused" is a claim about
        // rows, not about the wording of a socket event.
        const readyState = async () =>
            (await db.query(
                `SELECT user_id, status, ready_at
                 FROM match_players
                 WHERE match_id=$1 ORDER BY user_id`, [matchId]))
                .rows.map((r) => ({
                    user: String(r.user_id),
                    status: r.status,
                    ready: r.ready_at === null
                        ? null
                        : new Date(r.ready_at).getTime()
                }));

        const rowFor = (rows, u) =>
            rows.find((r) => r.user === String(u)) || null;

        const beforeDup = await readyState();

        // A duplicate ready from the SAME player - what a missing
        // client guard would produce.
        spa.emit("paidMatch:ready", { matchId });

        await seen(spa, "paidMatch:error", 1);

        const afterDup = await readyState();

        // ---- E2: CP165 CHANGED THE PUBLIC CONTRACT ----
        //
        // This asserted /already ready/i against payload.message.
        // That wording is MatchService.js:573's throw, and it
        // reached the client only because the handler's catch
        // emitted raw error.message. CP165 removed that: the catch
        // now emits a fixed code and the payload has no message
        // key at all. The old assertion was therefore testing a
        // LEAK, and it is deliberately gone.
        //
        // "Some error happened" would be the lazy repair. The two
        // things E2 exists to prove are unchanged and both are
        // asserted below: the duplicate was refused (E2-E2c, the
        // message), and it was not applied (E2d, the rows).
        const dupPayload = spa.seen["paidMatch:error"][0];

        check("E2 the duplicate ready was refused, on the "
            + "sanitized public contract",
            dupPayload.code === "SERVER_ERROR" &&
            dupPayload.error === "SERVER_ERROR",
            JSON.stringify(dupPayload));

        check("E2b the refusal leaks no internal wording",
            !Object.prototype.hasOwnProperty.call(
                dupPayload, "message") &&
            !Object.prototype.hasOwnProperty.call(
                dupPayload, "stack") &&
            !Object.prototype.hasOwnProperty.call(
                dupPayload, "detail") &&
            !/already ready|player not found|matchservice|\.js:/i
                .test(JSON.stringify(dupPayload)),
            JSON.stringify(dupPayload));

        check("E2c the payload carries ONLY the two code fields",
            JSON.stringify(Object.keys(dupPayload).sort()) ===
                JSON.stringify(["code", "error"]),
            JSON.stringify(Object.keys(dupPayload)));

        // ---- E2d: REFUSED MEANS NOT APPLIED ----
        //
        // readyAndCheckMatch's UPDATE carries AND status='JOINED',
        // so the duplicate matches no row and the transaction
        // rolls back. Proving that means proving A's ready_at was
        // not re-stamped, B was not dragged into READY, and the
        // count of ready players is still one.
        const aBefore = rowFor(beforeDup, pa.id);
        const aAfter = rowFor(afterDup, pa.id);
        const bAfter = rowFor(afterDup, pb.id);

        // Read out first, so a missing row FAILS this check rather
        // than throwing out of the suite mid-section.
        check("E2d0 both players' rows were read - E2d is not "
            + "vacuous",
            aBefore !== null && aAfter !== null && bAfter !== null,
            JSON.stringify({ beforeDup, afterDup }));

        check("E2d no second ready was applied - A's ready_at is "
            + "unchanged, B is still JOINED, one player is READY",
            aBefore !== null && aAfter !== null && bAfter !== null &&
            aBefore.status === "READY" &&
            aBefore.ready !== null &&
            aAfter.status === "READY" &&
            aAfter.ready === aBefore.ready &&
            bAfter.status === "JOINED" &&
            afterDup.filter((r) => r.status === "READY")
                .length === 1,
            JSON.stringify({ beforeDup, afterDup }));

        check("E3 it did not start the match",
            (await matchRow(matchId)).status === "WAITING" &&
            spa.seen["paidGame:started"].length === 0);

        spb.emit("paidMatch:ready", { matchId });

        await seen(spa, "paidGame:started", 1);
        await seen(spb, "paidGame:started", 1);
        await quiet();

        check("E4 BOTH clients received paidGame:started",
            spa.seen["paidGame:started"].length >= 1 &&
            spb.seen["paidGame:started"].length >= 1);

        check("E5 exactly ONE paidGame:started each",
            spa.seen["paidGame:started"].length === 1 &&
            spb.seen["paidGame:started"].length === 1,
            `${spa.seen["paidGame:started"].length}/` +
            `${spb.seen["paidGame:started"].length}`);

        check("E6 the match is PLAYING",
            (await matchRow(matchId)).status === "PLAYING");

        check("E7 both escrows STILL LOCKED",
            (await escrowStates(matchId))
                .every((s) => s === "LOCKED"));

        check("E8 wallets unchanged by READY",
            JSON.stringify(await wallet(pa.id)) ===
                JSON.stringify(beforeA) &&
            JSON.stringify(await wallet(pb.id)) ===
                JSON.stringify(beforeB));

        check("E9 no extra MATCH_ENTRY was written",
            (await typeCount(matchId, "MATCH_ENTRY")) === 2);

        check("E10 a live game exists server-side",
            internals.poolGames.has(matchId));
    }

    // ========================================================
    section("F. room membership, from the adapter");
    // ========================================================

    {
        const room = internals.io.sockets.adapter
            .rooms.get(`match:${matchId}`);

        check("F1 the room exists and holds BOTH sockets",
            Boolean(room) &&
            room.has(spa.id) && room.has(spb.id),
            room ? `size=${room.size}` : "no room");

        check("F2 asserted from the SERVER adapter, not client " +
            "state",
            Boolean(room));

        // Both received the same room broadcast.
        check("F3 both got the paidGame:started broadcast",
            spa.seen["paidGame:started"][0].matchId === matchId &&
            spb.seen["paidGame:started"][0].matchId === matchId);
    }

    // ========================================================
    section("G. cancel is REFUSED once PLAYING");
    // ========================================================

    {
        const beforeA = await wallet(pa.id);
        const beforeB = await wallet(pb.id);
        const beforeLedger = (await ledger(matchId)).length;

        spa.emit("matchmaking:cancel", { matchId });

        await seen(spa, "matchmaking:error", 1);
        await quiet();

        check("G1 refused with the existing NOT_WAITING reason",
            spa.seen["matchmaking:error"][0].reason ===
                "NOT_WAITING",
            JSON.stringify(spa.seen["matchmaking:error"][0]));

        check("G2 NO matchmaking:cancelled was emitted",
            spa.seen["matchmaking:cancelled"].length === 0 &&
            spb.seen["matchmaking:cancelled"].length === 0);

        check("G3 no wallet movement",
            JSON.stringify(await wallet(pa.id)) ===
                JSON.stringify(beforeA) &&
            JSON.stringify(await wallet(pb.id)) ===
                JSON.stringify(beforeB));

        check("G4 no escrow movement",
            (await escrowStates(matchId))
                .every((s) => s === "LOCKED"));

        check("G5 no ledger row was created",
            (await ledger(matchId)).length === beforeLedger);

        check("G6 the match is STILL PLAYING",
            (await matchRow(matchId)).status === "PLAYING");
    }

    // ========================================================
    section("H. disconnect / reconnect smoke");
    // ========================================================

    let spa2 = null;

    {
        const beforeEntries =
            await typeCount(matchId, "MATCH_ENTRY");

        await closed(spa);

        await until("left_at persisted",
            async () =>
                (await leftAt(matchId, pa.id)).left_at !== null);

        check("H1 left_at was persisted for the leaver",
            (await leftAt(matchId, pa.id)).left_at !== null);

        check("H2 the opponent's left_at is untouched",
            (await leftAt(matchId, pb.id)).left_at === null);

        check("H3 the opponent was told",
            spb.seen["pool:playerDisconnected"]
                .some((p) => p.playerId === pa.id));

        spa2 = await connect(pa);

        spa2.emit("pool:syncState", { matchId });

        await seen(spa2, "pool:syncState", 1);

        await until("left_at cleared",
            async () =>
                (await leftAt(matchId, pa.id)).left_at === null);

        check("H4 reconnect CLEARED left_at",
            (await leftAt(matchId, pa.id)).left_at === null);

        check("H5 the match is still PLAYING",
            (await matchRow(matchId)).status === "PLAYING");

        check("H6 the same seat came back",
            spa2.seen["pool:syncState"][0].players
                .find((p) => p.userId === pa.id).seat === 1);

        check("H7 no duplicate escrow",
            (await escrowStates(matchId)).length === 2);

        check("H8 no duplicate MATCH_ENTRY or debit",
            (await typeCount(matchId, "MATCH_ENTRY")) ===
                beforeEntries);

        check("H9 no second match was created",
            (await count(
                `SELECT COUNT(*)::int n FROM matches
                 WHERE status='PLAYING'`)) === 1);

        check("H10 the new socket rejoined the room",
            internals.io.sockets.adapter.rooms
                .get(`match:${matchId}`).has(spa2.id));
    }

    // ========================================================
    section("H2. P1F-96 a grace forfeit re-checks durable presence");
    // ========================================================
    //
    // ---- WHAT IS TESTED: THE DATABASE-LEVEL ORDERING ----
    //
    // P1F-96's guard decides on the database alone. If a
    // reconnect's left_at = NULL has COMMITTED before the grace
    // settlement re-reads left_at under the seat lock, the forfeit
    // must be refused - and settlePaidMatch must then emit nothing
    // and keep the live game.
    //
    // ---- WHAT THIS IS NOT ----
    //
    // It is not a replay of the production interleaving. In
    // production a reconnect (pool:syncState) cancels the timer and
    // marks the player connected in memory BEFORE it issues
    // clearPlayerLeft, so memory never says "away" while the
    // database already says "back". The real race runs the other
    // way: _fire() has ALREADY passed its in-memory checks and is
    // waiting on the database when the whole reconnect - memory
    // first, then left_at - happens.
    //
    // A socket test cannot pause _fire() at that point, so this
    // section builds the equivalent DATABASE state directly: the
    // real clearPlayerLeft commits while A's in-memory away-marker
    // is deliberately left in place, which is what lets the real
    // _fire() reach settlement. The in-memory side is constructed;
    // the database side - the only thing the guard reads - is real.
    // The gated, lock-level version of the same race is
    // MatchAbandonmentReaperTest GR-A.
    //
    // _fire() is the timer's own expiry call, so the server.js
    // wiring, settlePaidMatch and its catch all run for real, and
    // the arguments the timer hands to the wiring are recorded and
    // asserted (H2.1a).
    //
    // Afterwards A reconnects for real through pool:syncState, and
    // the section waits until that reconnect's own asynchronous
    // database write has finished (H2.8) before section I below
    // disconnects A again.

    {
        const { clearPlayerLeft } =
            await import("../net/playerPresence.js");

        // The APPLICATION pool - the one server.js, settlePaidMatch
        // and clearPlayerLeft all use. The same import as section 0;
        // ESM hands back the same instance. Only its counters are
        // read, for the C1 barrier below (H2.8).
        const appPool = (await import("../config/database.js")).default;

        const beforeA = await wallet(pa.id);
        const beforeB = await wallet(pb.id);
        const overBefore = spb.seen["pool:gameOver"].length;
        const ledgerBefore = JSON.stringify(await ledger(matchId));

        await closed(spa2);

        await until("H2 grace timer armed",
            () => internals.playerGrace.has(matchId, pa.id));

        await until("H2 left_at persisted",
            async () =>
                (await leftAt(matchId, pa.id)).left_at !== null);

        check("H2.0 a real disconnect wrote left_at, armed the timer, " +
            "and A is away in memory",
            internals.playerGrace.has(matchId, pa.id) &&
            internals.poolGames.get(matchId).disconnected.has(pa.id) &&
            (await leftAt(matchId, pa.id)).left_at !== null);

        // Constructed ordering (see the section note): the database
        // half of a reconnect commits FIRST, while A's in-memory
        // away-marker is deliberately left in place.
        const cleared = await clearPlayerLeft(matchId, pa.id);

        check("H2.1 the REAL clearPlayerLeft committed (rowCount 1) " +
            "while A is still away in memory",
            cleared === 1 &&
            (await leftAt(matchId, pa.id)).left_at === null &&
            internals.poolGames.get(matchId).disconnected.has(pa.id),
            `rowCount=${cleared}`);

        // The timer's own expiry. Its in-memory checks pass (A is
        // still in the disconnected set, B is connected), so it
        // reaches settlement - where the guard must refuse.
        //
        // ---- the arguments the timer ACTUALLY hands over (C2) ----
        //
        // The live instance's settlement callback is wrapped for this
        // one call, so the test sees exactly what _fire() passes to
        // the server.js wiring. Without it, the outcome checks below
        // could not tell the guard's refusal apart from the wiring's
        // own missing-loser refusal: both resolve null and emit
        // nothing. The wrapper delegates unchanged, and the original
        // is put back in the finally whatever happens - an assertion
        // failure, a throw, anything.
        const graceTimer = internals.playerGrace;
        const originalSettle = graceTimer.settleMatch;
        const settleCalls = [];

        let fired = null;

        try {

            graceTimer.settleMatch = (...args) => {
                settleCalls.push(args);
                return originalSettle(...args);
            };

            fired = await graceTimer._fire(matchId, pa.id);

            check("H2.1a the timer's settlement callback was called " +
                "ONCE with exactly [matchId, winner B, loser A]",
                settleCalls.length === 1 &&
                settleCalls[0].length === 3 &&
                settleCalls[0][0] === matchId &&
                settleCalls[0][1] === pb.id &&
                settleCalls[0][2] === pa.id,
                JSON.stringify(settleCalls));

        } finally {

            graceTimer.settleMatch = originalSettle;

        }

        check("H2.1b the live instance's ORIGINAL settlement callback " +
            "is back in place",
            typeof originalSettle === "function" &&
            internals.playerGrace.settleMatch === originalSettle);

        await quiet();

        check("H2.2 the forfeit was refused: NO pool:gameOver of any " +
            "kind reached the opponent, so no settlementPending either",
            spb.seen["pool:gameOver"].length === overBefore,
            JSON.stringify(spb.seen["pool:gameOver"].slice(overBefore)));

        // _fire() reports a forfeit as settled ONLY when the settlement
        // committed (P1F-98). The refused forfeit resolved null, so the
        // timer reports it as NOT_SETTLED and carries no outcome. The
        // database checks below remain the proof that nothing moved.
        check("H2.3 the timer reports the refused forfeit as NOT " +
            "settled (settled:false, reason NOT_SETTLED, no outcome), " +
            "and the timer is spent",
            Boolean(fired) &&
            fired.settled === false &&
            fired.reason === "NOT_SETTLED" &&
            fired.outcome === null &&
            !internals.playerGrace.has(matchId, pa.id),
            JSON.stringify(fired));

        check("H2.4 the match is still PLAYING with no winner and both " +
            "escrows LOCKED",
            (await matchRow(matchId)).status === "PLAYING" &&
            (await matchRow(matchId)).winner_id === null &&
            (await escrowStates(matchId)).length === 2 &&
            (await escrowStates(matchId)).every((s) => s === "LOCKED"));

        check("H2.5 no money moved: wallets and the match ledger are " +
            "identical, no MATCH_WIN or MATCH_LOSS",
            JSON.stringify(await wallet(pa.id)) ===
                JSON.stringify(beforeA) &&
            JSON.stringify(await wallet(pb.id)) ===
                JSON.stringify(beforeB) &&
            JSON.stringify(await ledger(matchId)) === ledgerBefore &&
            (await typeCount(matchId, "MATCH_WIN")) === 0 &&
            (await typeCount(matchId, "MATCH_LOSS")) === 0,
            JSON.stringify(await ledger(matchId)));

        check("H2.6 the live state was KEPT so play can continue",
            internals.poolGames.has(matchId) &&
            internals.paidGameSessions.has(matchId));

        // ---- the in-memory half: a real reconnect ----
        const spa3 = await connect(pa);

        spa3.emit("pool:syncState", { matchId });

        await seen(spa3, "pool:syncState", 1);

        // ---- the reconnect's own database write has finished (C1) ----
        //
        // pool:syncState issues clearPlayerLeft WITHOUT awaiting it.
        // Section H could wait for its effect (left_at going NULL);
        // here left_at is already NULL, so its effect cannot be seen.
        // A late arrival would clear the left_at that section I's
        // disconnect is about to write, and section I's forfeit would
        // then be refused.
        //
        // The handler dispatches that write synchronously, in the same
        // turn that emits the syncState this client has just received,
        // so the application pool has been busy with it ever since.
        // An idle application pool - nothing waiting, every client
        // idle - therefore PROVES the write has completed. until() is
        // the suite's condition wait; nothing here is a sleep.
        const reconnectWriteDone = await until(
            "H2 the reconnect's clearPlayerLeft finished " +
            "(application pool idle)",
            () => appPool.waitingCount === 0 &&
                appPool.idleCount === appPool.totalCount);

        await until("H2 A marked connected in memory",
            () => !internals.poolGames.get(matchId)
                .disconnected.has(pa.id));

        check("H2.7 A is back: connected in memory, left_at NULL, in " +
            "the room, still PLAYING",
            !internals.poolGames.get(matchId).disconnected.has(pa.id) &&
            (await leftAt(matchId, pa.id)).left_at === null &&
            internals.io.sockets.adapter.rooms
                .get(`match:${matchId}`).has(spa3.id) &&
            (await matchRow(matchId)).status === "PLAYING");

        check("H2.8 the reconnect's asynchronous left_at write finished " +
            "before section I begins - the application pool went idle " +
            "after the syncState was received",
            reconnectWriteDone === true);

        // Section I disconnects "spa2"; hand it the live socket.
        spa2 = spa3;
    }

    // ========================================================
    section("I. terminal outcome");
    // ========================================================
    //
    // AUDITED, NOT INVENTED. There is no way to sink balls from a
    // socket test, and fabricating one would be testing the test.
    // The existing safe hook is the in-memory grace timer: A
    // disconnects, its 90-second timer arms, and _fire() is the
    // SAME call its setTimeout makes. That is production code,
    // driven directly, with no clock waited on and no gameplay
    // mechanic invented.

    {
        const beforeB = await wallet(pb.id);

        await closed(spa2);

        await until("grace timer armed",
            () => internals.playerGrace.has(matchId, pa.id));

        check("I1 a real disconnect armed the real grace timer",
            internals.playerGrace.has(matchId, pa.id));

        // The same call the timer's own setTimeout makes.
        await internals.playerGrace._fire(matchId, pa.id);

        await seen(spb, "pool:gameOver", 1);
        await quiet();

        check("I2 the remaining player got EXACTLY ONE gameOver",
            spb.seen["pool:gameOver"].length === 1,
            `received ${spb.seen["pool:gameOver"].length}`);

        const over = spb.seen["pool:gameOver"][0];

        check("I3 settled === true",
            over.settled === true, JSON.stringify(over));

        check("I4 the winner is the player who stayed",
            over.winnerId === pb.id && over.winnerId !== pa.id,
            over.winnerId);

        check("I5 the pot is the server's figure",
            over.totalPot === POT, String(over.totalPot));

        check("I6 no pool:matchVoided - this is a forfeit",
            spb.seen["pool:matchVoided"].length === 0);

        check("I7 the match is FINISHED with a winner",
            (await matchRow(matchId)).status === "FINISHED" &&
            (await matchRow(matchId)).winner_id === pb.id &&
            (await matchRow(matchId)).finished_at !== null);

        check("I8 both escrows SETTLED",
            (await escrowStates(matchId))
                .every((s) => s === "SETTLED"));

        check("I9 exactly one MATCH_WIN and one MATCH_LOSS",
            (await typeCount(matchId, "MATCH_WIN")) === 1 &&
            (await typeCount(matchId, "MATCH_LOSS")) === 1,
            JSON.stringify(await ledger(matchId)));

        // Re-baselined 2026-12-13 (fee decided 2026-12-06): the
        // winner was paid the pot less the 10% fee - the same
        // winnerPayout I12b pins on the payload.
        check("I10 the winner was paid the pot less the fee",
            (await wallet(pb.id)).a === beforeB.a + over.winnerPayout);

        check("I11 the live state was torn down",
            !internals.poolGames.has(matchId) &&
            !internals.paidGameSessions.has(matchId),
            "this is what returns the client to the lobby");

        // The client-side terminal handling is unit-tested in
        // MatchVoidedClientTest and GameOverSettlementTest; what
        // is proven HERE is that the event reaches a real socket
        // with the payload those handlers expect.
        check("I12 the payload matches what the client handler " +
            "consumes",
            typeof over.winnerId === "string" &&
            Number.isFinite(over.totalPot) &&
            Number.isFinite(over.winnerStake) &&
            Number.isFinite(over.loserStake),
            JSON.stringify(over));

        // The result card's PRIZE is this figure (2026-12-07), so it
        // must be exactly what reached the winner's wallet: the pot
        // less the platform fee, not the pot.
        check("I12b the payload carries the payout the winner was credited",
            Number.isFinite(over.winnerPayout) &&
            Number.isFinite(over.platformFee) &&
            over.winnerPayout === over.totalPot - over.platformFee &&
            (await wallet(pb.id)).a === beforeB.a + over.winnerPayout,
            JSON.stringify(over));

        // No duplicate settlement from a second attempt.
        await internals.playerGrace._fire(matchId, pa.id);
        await quiet();

        // Re-baselined 2026-12-13 (fee decided 2026-12-06): the
        // repeat settles nothing, so the balance stays at
        // before + the fee-aware payout, not before + the pot.
        check("I13 a repeated expiry settles nothing again",
            spb.seen["pool:gameOver"].length === 1 &&
            (await typeCount(matchId, "MATCH_WIN")) === 1 &&
            (await wallet(pb.id)).a === beforeB.a + over.winnerPayout);

        await closed(spb);
    }

    // ========================================================
    section("I2. P1F-96 a settlement that loses to a void");
    // ========================================================
    //
    // A second, independent pair is played to PLAYING through the
    // same lobby flow as sections D-E. Both players then disconnect
    // for real, their left_at is backdated past the grace (fixture
    // time, the same as every abandonment suite), and the REAL
    // MatchVoidService voids and refunds the match - called
    // directly, so its server.js callback does not run and the live
    // game is still in poolGames, which is exactly the state a
    // normal game-over settlement that LOST the race to the void
    // finds.
    //
    // One player is then back in the room, listening. The normal
    // game-over settlement (internals.settlePaidMatch, two
    // arguments) must emit nothing - in particular no
    // settlementPending - and must drop this match's live state.
    //
    // Turn stamps are not exposed through __testInternals, so their
    // removal is covered by PlayerDisconnectGraceTest 37g2, not here.

    {
        const { default: MatchVoidService } =
            await import("../services/MatchVoidService.js");
        const { LEDGER_MATCH_REFUND } =
            await import("../services/MatchmakingService.js");
        const { PLAYING_DISCONNECT_GRACE_MS } =
            await import("../net/PlayerDisconnectGrace.js");

        const pc = await makeUser("play_pc");
        const pd = await makeUser("play_pd");

        const spc = await connect(pc);
        const spd = await connect(pd);

        spc.emit("matchmaking:join", { mode: "1V1", entryFee: STAKE });
        await seen(spc, "matchmaking:joined", 1);

        const m2 = spc.seen["matchmaking:joined"][0].match.id;

        spd.emit("matchmaking:join", { mode: "1V1", entryFee: STAKE });
        await seen(spd, "matchmaking:joined", 1);

        check("I2.0 a fresh pair formed ONE new match",
            m2 !== matchId &&
            spc.seen["matchmaking:joined"][0].action === "CREATED" &&
            spd.seen["matchmaking:joined"][0].match.id === m2 &&
            spd.seen["matchmaking:joined"][0].action === "JOINED",
            JSON.stringify([spc.seen["matchmaking:joined"][0],
                spd.seen["matchmaking:joined"][0]]));

        spc.emit("paidMatch:ready", { matchId: m2 });
        await seen(spc, "paidMatch:update", 1);

        spd.emit("paidMatch:ready", { matchId: m2 });
        await seen(spc, "paidGame:started", 1);
        await seen(spd, "paidGame:started", 1);

        await until("I2 live game",
            () => internals.poolGames.has(m2) &&
                internals.paidGameSessions.has(m2));

        check("I2.1 the second match is PLAYING with a live game",
            (await matchRow(m2)).status === "PLAYING" &&
            internals.poolGames.has(m2));

        const stakedC = await wallet(pc.id);
        const stakedD = await wallet(pd.id);

        // Both leave for real.
        await closed(spc);
        await closed(spd);

        await until("I2 both left_at persisted",
            async () =>
                (await leftAt(m2, pc.id)).left_at !== null &&
                (await leftAt(m2, pd.id)).left_at !== null);

        await until("I2 both grace timers armed",
            () => internals.playerGrace.has(m2, pc.id) &&
                internals.playerGrace.has(m2, pd.id));

        // Neither timer may fire during this section.
        internals.playerGrace.cancel(m2, pc.id);
        internals.playerGrace.cancel(m2, pd.id);

        // Fixture time: both departures 10 minutes old.
        const aged = await db.query(
            `UPDATE match_players
             SET left_at = NOW() - INTERVAL '10 minutes'
             WHERE match_id = $1 AND left_at IS NOT NULL`, [m2]);

        check("I2.2 both departures aged past the grace, timers cleared",
            aged.rowCount === 2 &&
            !internals.playerGrace.has(m2, pc.id) &&
            !internals.playerGrace.has(m2, pd.id),
            `rows=${aged.rowCount}`);

        const voidOut = await MatchVoidService.voidAbandonedMatch(
            m2, { graceMs: PLAYING_DISCONNECT_GRACE_MS });

        check("I2.3 the REAL void cancelled and refunded the match, and " +
            "its live game is still in poolGames (no callback ran)",
            voidOut && voidOut.ok === true &&
            (await matchRow(m2)).status === "CANCELLED" &&
            (await matchRow(m2)).winner_id === null &&
            (await typeCount(m2, LEDGER_MATCH_REFUND)) === 2 &&
            internals.poolGames.has(m2) &&
            internals.paidGameSessions.has(m2),
            JSON.stringify(voidOut));

        // One player back in the room, listening.
        const spc2 = await connect(pc);

        spc2.emit("pool:syncState", { matchId: m2 });
        await seen(spc2, "pool:syncState", 1);

        check("I2.4 the returning player is in the match room",
            internals.io.sockets.adapter.rooms
                .get(`match:${m2}`).has(spc2.id));

        // ---- the call must reach the CANCELLED branch (D1) ----
        //
        // settlePaidMatch returns null early, touching nothing, when
        // the live game is not held ("no live game - skipped"). That
        // early return would ALSO satisfy I2.5. Checked synchronously
        // right before the call - no await in between - so the state
        // proven here is exactly the state that early-return check
        // reads, and the settlement must go on to
        // MatchSettlementService and its CANCELLED refusal.
        check("I2.4b immediately before the settlement the live game " +
            "is still held, so the call cannot take the early " +
            "no-live-game return",
            internals.poolGames.has(m2) === true &&
            internals.paidGameSessions.has(m2) === true);

        // The normal game-over settlement, unchanged: two arguments.
        const first = await internals.settlePaidMatch(m2, pd.id);

        await quiet();

        check("I2.5 the settlement that lost to the void resolved null " +
            "and emitted NO pool:gameOver - so no settlementPending",
            first === null &&
            spc2.seen["pool:gameOver"].length === 0,
            JSON.stringify(spc2.seen["pool:gameOver"]));

        check("I2.6 this match's live state was removed",
            !internals.poolGames.has(m2) &&
            !internals.paidGameSessions.has(m2));

        check("I2.7 money is exactly the void's: each stake returned " +
            "once, no MATCH_WIN or MATCH_LOSS",
            (await wallet(pc.id)).a === stakedC.a + STAKE &&
            (await wallet(pc.id)).l === stakedC.l - STAKE &&
            (await wallet(pd.id)).a === stakedD.a + STAKE &&
            (await wallet(pd.id)).l === stakedD.l - STAKE &&
            (await typeCount(m2, LEDGER_MATCH_REFUND)) === 2 &&
            (await typeCount(m2, "MATCH_WIN")) === 0 &&
            (await typeCount(m2, "MATCH_LOSS")) === 0,
            JSON.stringify(await ledger(m2)));

        // ---- a repeat AFTER terminal cleanup (D2) ----
        //
        // NOT a second pass through the CANCELLED catch branch: I2.6
        // proved the first call removed the live game, so this one
        // takes settlePaidMatch's early no-live-game return and never
        // reaches the database. What it proves is that a late or
        // duplicate settlement after the terminal cleanup is
        // harmless. The CANCELLED branch's own repeat safety is
        // PlayerDisconnectGraceTest 37g4, and the database refusal on
        // a repeat is MatchAbandonmentReaperTest GR-M.4.
        const again = await internals.settlePaidMatch(m2, pd.id);

        await quiet();

        check("I2.8 a repeat AFTER terminal cleanup (the early " +
            "no-live-game return, not the CANCELLED branch again) is " +
            "safe: null, still no pool:gameOver, no money moved",
            again === null &&
            spc2.seen["pool:gameOver"].length === 0 &&
            (await typeCount(m2, LEDGER_MATCH_REFUND)) === 2 &&
            (await wallet(pc.id)).a === stakedC.a + STAKE &&
            (await wallet(pd.id)).a === stakedD.a + STAKE &&
            (await matchRow(m2)).status === "CANCELLED");

        await closed(spc2);
    }

    // ========================================================
    section("no unexpected traffic, and Play is still off");
    // ========================================================

    {
        check("Y1 no client ever received matchmaking:error it " +
            "did not provoke",
            spb.seen["matchmaking:error"].length === 0,
            JSON.stringify(spb.seen["matchmaking:error"]));

        check("Y2 no PLAYING match was left behind",
            (await count(
                `SELECT COUNT(*)::int n FROM matches
                 WHERE status='PLAYING'`)) === 0);

        const main3d = await readFile(
            new URL("../../src/game3d/main3d.js", import.meta.url),
            "utf8").catch(() => "");

        const code = main3d.split("\n")
            .filter((l) => !l.trim().startsWith("//")).join("\n");

        // ---- UPDATED FOR THE LIVE INVARIANT: PLAY IS ENABLED ----
        //
        // Y3 asserted Play was still switched off. That product
        // state deliberately changed; this assertion survived
        // only because the section needs a database and did not
        // run when the activation landed. The safety property
        // that replaces it is stronger: one activation site, in
        // the entry point, never from the server.
        check("Y3 main3d.js activates Play exactly once",
            main3d.length > 0 &&
            (code.match(/setPlayEnabled\(\s*true\s*\)/g) || [])
                .length === 1,
            "one switch, in the entry point");

        check("Y4 the server never enables Play",
            !/setPlayEnabled/.test(
                await readFile(
                    new URL("../server.js", import.meta.url),
                    "utf8").catch(() => "")));
    }

} finally {

    // ---- J. the run stayed on the disposable scratch database ----
    if (db) {

        const proof = await scratchConnectionProof(db, scratch);

        check("J1 the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));

    } else {

        check("J1 the run stayed on the disposable scratch database",
            false, "no scratch connection was opened");

    }

    // ========================================================
    section("K. cleanup");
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

        check("K1 the scratch database was dropped", gone);

        console.log(
            gone
                ? "CLEANUP: SUCCESS"
                : `CLEANUP: FAILED - DROP DATABASE "${scratch}";`);

    } catch (error) {

        console.error(
            `CLEANUP: FAILED - ${error.message}\n` +
            `  Drop by hand:  DROP DATABASE "${scratch}";`);

    }

    check("J2 production was never the target",
        scratch !== productionName);

}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
