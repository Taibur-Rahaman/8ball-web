// ============================================================
// PLAYING SESSION REHYDRATION
// ============================================================
//
// The 17.11h-5 blocker, closed and proven: a browser reload
// during a PLAYING paid match used to drop the player into the
// lobby with no way back, and PLAYING_DISCONNECT_GRACE_MS later
// they forfeited their stake to an opponent who did nothing.
//
// ---- WHAT A "RELOAD" IS, HERE ----
// A page reload is, to the server, exactly one thing: the old
// socket disconnects and a brand new one connects with the same
// JWT. That is what this file does - close, then connect fresh.
// It is not an approximation of a reload; from the server's side
// it is indistinguishable from one.
//
// ---- WHAT IS BEING PROVEN ----
// That recovery is a READ. The whole point of the design is that
// rehydration reaches no money path at all, so most of the
// assertions below are negative: no second escrow, no second
// MATCH_ENTRY, no second debit, no second ready, no new match.
// A recovery that quietly re-staked a player would be far worse
// than the forfeit it replaces.
//
// ---- NO NEW PROTOCOL ----
// Only paidGame:started and pool:syncState are asserted, both of
// which existed and were already emitted before this phase.
//
// ---- DATABASE SAFETY ----
// Runs entirely inside a disposable database. Order is the safety
// property: create + migrate scratch, point DB_NAME at it, and
// ONLY THEN import any application module. config/database.js
// reads DB_NAME once at load and caches a Pool.
//
// startServer({ startSweeps: false }) means no unscoped WAITING
// reaper and no unscoped abandonment sweep ever runs.
//
// Run: node server/tests/PlayingRehydrationTest.js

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
const START_BALANCE = 10_000_000;

console.log("\nPLAYING SESSION REHYDRATION\n");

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

// CP534T: a read-only row-count census of the application database
// used to be taken here, through a pool opened with the
// application's own credentials. Production is a different server
// from the verified disposable one now; section X proves instead
// that this suite's connection landed on the scratch database.

const scratch = scratchDatabaseName();
// CP534X.33: true from the line after the redirect - see the finally.
let redirected = false;

assertNotProduction(scratch);

console.log(`SCRATCH DATABASE: ${scratch}`);
console.log("PRODUCTION DATABASE: REFUSED");

await createScratchDatabase(scratch);

let db = null;
let harness = null;
let internals = null;
const sockets = [];

try {

    await migrateScratchDatabase(scratch);

    // ---- THE REDIRECT, then and only then the imports ----
    redirectProcessToScratch(scratch);
    redirected = true;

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
    section("0. the process is pointed at the scratch database");
    // ========================================================

    {
        const where = await db.query(
            "SELECT current_database() AS db");

        check("0a this test's pool is on the scratch database",
            where.rows[0].db === scratch, where.rows[0].db);

        if (where.rows[0].db !== scratch) {
            throw new Error(
                `REFUSING TO CONTINUE: current_database() is ` +
                `"${where.rows[0].db}".`
            );
        }

        const appPool =
            (await import("../config/database.js")).default;

        const appWhere = await appPool.query(
            "SELECT current_database() AS db");

        check("0b the APPLICATION's pool is on it too",
            appWhere.rows[0].db === scratch,
            `${appWhere.rows[0].db} - if this names ` +
            `"${productionName}" the redirect came too late`);

        if (appWhere.rows[0].db !== scratch) {
            throw new Error("REFUSING TO CONTINUE.");
        }
    }

    harness = await serverModule.startServer({
        port: 0,
        startSweeps: false
    });

    internals = serverModule.__testInternals();

    check("0c listening on an ephemeral port with sweeps off",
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

    function token(user) {
        return AuthService._signAccessToken({
            id: user.id, username: user.username
        });
    }

    const TRACKED = [
        "matchmaking:joined",
        "matchmaking:update",
        "matchmaking:error",
        "paidMatch:update",
        "paidMatch:error",
        "paidGame:started",
        "pool:syncState",
        "pool:gameOver",
        "pool:matchVoided",
        "pool:shotRejected"
    ];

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
            s.seen = {};
            for (const ev of TRACKED) { s.seen[ev] = []; }
            s.trace = [];
            s.onAny((name, ...args) => {
                s.trace.push(name);
                if (s.seen[name]) { s.seen[name].push(args[0]); }
            });
            const t = setTimeout(
                () => reject(new Error("connect timeout")), 8000);
            s.on("connect", () => { clearTimeout(t); resolve(s); });
            s.on("connect_error", (e) => {
                clearTimeout(t); reject(e);
            });
        });
    }

    /** Waits for the nth occurrence, or returns null. */
    async function seen(s, event, n = 1, ms = 8000) {
        const deadline = Date.now() + ms;
        for (;;) {
            if (s.seen[event].length >= n) {
                return s.seen[event][n - 1];
            }
            if (Date.now() > deadline) { return null; }
            await new Promise((r) => setTimeout(r, 30));
        }
    }

    /** Closes a socket and waits for the server to notice. */
    function closed(s) {
        return new Promise((resolve) => {
            if (!s.connected) { resolve(); return; }
            s.on("disconnect", () => setTimeout(resolve, 250));
            s.close();
            setTimeout(resolve, 3000);
        });
    }

    /** Proves nothing ELSE arrives. */
    function quiet(ms = 700) {
        return new Promise((r) => setTimeout(r, ms));
    }

    async function count(sql, params) {
        const r = await db.query(sql, params);
        return r.rows[0].n;
    }

    async function walletOf(userId) {
        const r = await db.query(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);
        return {
            available: String(r.rows[0].available_balance),
            locked: String(r.rows[0].locked_balance)
        };
    }

    /** Drives two users all the way to a PLAYING match. */
    async function startPlayingMatch(tag) {

        const ua = await makeUser(`rehy_${tag}_a`);
        const ub = await makeUser(`rehy_${tag}_b`);

        const sa = await connect(ua);
        const sb = await connect(ub);

        sa.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE });

        const joinedA = await seen(sa, "matchmaking:joined", 1);

        const matchId = joinedA.match.id;

        sb.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE });

        await seen(sb, "matchmaking:joined", 1);

        sa.emit("paidMatch:ready", { matchId });
        sb.emit("paidMatch:ready", { matchId });

        // ---- SETUP MUST FAIL AT SETUP ----
        //
        // These two results used to be discarded. seen() returns
        // NULL on timeout rather than throwing, so if either
        // player never received the room broadcast the helper
        // carried on regardless and the run continued with a
        // half-started match. The first assertion to notice was
        // H3, a hundred-odd checks downstream, which made a
        // missing INITIAL broadcast look like a fault in
        // RECONNECT behaviour.
        //
        // Asserting here does not change what is tested. It moves
        // the failure to where it happens.
        const startedA = await seen(sa, "paidGame:started", 1);
        const startedB = await seen(sb, "paidGame:started", 1);

        check(`S1 [${tag}] player A received the initial ` +
            "paidGame:started",
            startedA !== null,
            `trace=${JSON.stringify(sa.trace)}`);

        check(`S2 [${tag}] player B received the initial ` +
            "paidGame:started",
            startedB !== null,
            "the opponent must be in match:<id> when the room " +
            `broadcast fires. trace=${JSON.stringify(sb.trace)}`);

        check(`S3 [${tag}] both received EXACTLY one`,
            sa.seen["paidGame:started"].length === 1 &&
            sb.seen["paidGame:started"].length === 1,
            `A=${sa.seen["paidGame:started"].length} ` +
            `B=${sb.seen["paidGame:started"].length} - a count ` +
            "above one here means the start broadcast fired " +
            "twice, before any reconnect happened");

        return { ua, ub, sa, sb, matchId };
    }

    // ========================================================
    section("A. no active match -> no recovery");
    // ========================================================

    {
        const idle = await makeUser("rehy_idle");

        const s = await connect(idle);

        await quiet(900);

        check("A1 a user with no match receives NO " +
            "paidGame:started",
            s.seen["paidGame:started"].length === 0,
            JSON.stringify(s.trace));

        check("A2 and no board is pushed at them",
            s.seen["pool:syncState"].length === 0);

        check("A3 no match row was created by connecting",
            (await count(
                `SELECT COUNT(*)::int n FROM match_players
                 WHERE user_id = $1`, [idle.id])) === 0);

        await closed(s);
    }

    // ========================================================
    section("B-J. reload during PLAYING recovers the match");
    // ========================================================

    const m = await startPlayingMatch("main");

    // The financial facts BEFORE the reload. Everything after
    // must match these exactly.
    const walletBefore = await walletOf(m.ua.id);

    const escrowsBefore = await count(
        `SELECT COUNT(*)::int n FROM escrows WHERE match_id = $1`,
        [m.matchId]);

    const entriesBefore = await count(
        `SELECT COUNT(*)::int n FROM wallet_transactions
         WHERE user_id = $1 AND type = 'MATCH_ENTRY'`,
        [m.ua.id]);

    const seatBefore = (await db.query(
        `SELECT seat_number FROM match_players
         WHERE match_id = $1 AND user_id = $2`,
        [m.matchId, m.ua.id])).rows[0].seat_number;

    // Both paidMatch:ready calls emit room-wide updates. Wait for
    // the final update to be observed before taking the baseline;
    // otherwise a delayed pre-reload update can arrive during the
    // rehydration window and look like recovery re-readied the match.
    await quiet();
    const readyUpdatesBefore = m.sb.seen["paidMatch:update"].length;

    check("B0 the match really is PLAYING before the reload",
        (await db.query(
            "SELECT status FROM matches WHERE id = $1",
            [m.matchId])).rows[0].status === "PLAYING");

    check("B0b and the server holds live state for it",
        internals.poolGames.has(m.matchId));

    // ---- THE RELOAD ----
    //
    // Close the socket. To the server this is a disconnect: the
    // grace clock arms and left_at is written. Then connect a
    // brand new socket with the same token, which is precisely
    // what a browser does after F5.

    await closed(m.sa);

    check("B1 the disconnect armed the forfeit clock",
        internals.playerGrace.has(m.matchId, m.ua.id),
        `${internals.playerGrace.size} timer(s) live`);

    {
        const left = await db.query(
            `SELECT left_at FROM match_players
             WHERE match_id = $1 AND user_id = $2`,
            [m.matchId, m.ua.id]);

        check("B2 and left_at was persisted",
            left.rows[0].left_at !== null);
    }

    const reloaded = await connect(m.ua);

    const recovered = await seen(reloaded, "paidGame:started", 1);

    check("B3 the reloaded client is told about its live match",
        recovered !== null,
        JSON.stringify(reloaded.trace));

    check("C1 it is the SAME match",
        recovered?.matchId === m.matchId,
        `${recovered?.matchId} vs ${m.matchId}`);

    check("D1 the seat is unchanged in the payload",
        (recovered?.players || []).find(
            (p) => p.userId === m.ua.id)?.seatNumber === seatBefore,
        JSON.stringify(recovered?.players));

    check("D2 and unchanged in the database",
        (await db.query(
            `SELECT seat_number FROM match_players
             WHERE match_id = $1 AND user_id = $2`,
            [m.matchId, m.ua.id])).rows[0].seat_number ===
            seatBefore);

    check("E1 NO second escrow was created",
        (await count(
            `SELECT COUNT(*)::int n FROM escrows
             WHERE match_id = $1`, [m.matchId])) === escrowsBefore,
        `was ${escrowsBefore}`);

    check("F1 NO second MATCH_ENTRY was written",
        (await count(
            `SELECT COUNT(*)::int n FROM wallet_transactions
             WHERE user_id = $1 AND type = 'MATCH_ENTRY'`,
            [m.ua.id])) === entriesBefore,
        `was ${entriesBefore}`);

    check("G1 NO second debit - the wallet is untouched",
        JSON.stringify(await walletOf(m.ua.id)) ===
            JSON.stringify(walletBefore),
        `${JSON.stringify(await walletOf(m.ua.id))} vs ` +
        JSON.stringify(walletBefore));

    check("G2 no new match was created anywhere",
        (await count(
            `SELECT COUNT(*)::int n FROM match_players
             WHERE user_id = $1`, [m.ua.id])) === 1);

    check("H1 recovery did NOT re-ready the match - the " +
        "opponent saw no new paidMatch:update",
        m.sb.seen["paidMatch:update"].length ===
            readyUpdatesBefore,
        `${m.sb.seen["paidMatch:update"].length} vs ` +
        readyUpdatesBefore);

    check("H2 and the recovering client got no paidMatch:error",
        reloaded.seen["paidMatch:error"].length === 0,
        JSON.stringify(reloaded.seen["paidMatch:error"]));

    // ---- H3 DIAGNOSTIC ----
    //
    // The condition is unchanged and deliberately so: the
    // opponent must see EXACTLY ONE paidGame:started for the
    // whole match - the original start - and none from the
    // reconnect, which is emitted direct to the recovering
    // socket.
    //
    // Only the failure message changed. It used to be a static
    // sentence, so a failure told you the assertion broke but not
    // which way, and 0 versus 2 have opposite causes:
    //
    //   0  the opponent never got the INITIAL broadcast - a room
    //      membership problem in paidMatch:ready, nothing to do
    //      with reconnect. S2 above now catches this first.
    //   2  the reconnect leaked into the room, or the start
    //      broadcast fired twice.
    //
    // The count, the opponent's full event trace and the
    // recovering socket's count are all printed so the next step
    // is decided by evidence rather than inference.
    const opponentStarts = m.sb.seen["paidGame:started"];

    check("H3 the opponent was NOT told the match restarted",
        opponentStarts.length === 1,
        `observed ${opponentStarts.length} paidGame:started for ` +
        "the opponent, expected exactly 1. " +
        `matchIds=${JSON.stringify(
            opponentStarts.map((p) => p && p.matchId))} ` +
        `(this match=${m.matchId}). ` +
        `recovering socket saw ` +
        `${reloaded.seen["paidGame:started"].length}. ` +
        `opponent trace=${JSON.stringify(m.sb.trace)}. ` +
        "0 => the opponent missed the INITIAL room broadcast " +
        "(membership, not reconnect); >1 => a duplicate emit or " +
        "the reconnect reached the room.");

    // ---- the client half of the chain ----
    //
    // The real client answers paidGame:started by building its
    // adapter and calling requestSync(). That is
    // PoolNetworkAdapter's job and is unit-tested; here the same
    // emit is made directly, which is what proves the recovered
    // matchId is actually usable.

    reloaded.emit("pool:syncState", { matchId: recovered.matchId });

    const board = await seen(reloaded, "pool:syncState", 1);

    check("J1 pool:syncState returns the board for the " +
        "recovered match",
        board !== null && typeof board === "object",
        JSON.stringify(reloaded.trace));

    check("J2 and it is not a rejection",
        reloaded.seen["pool:shotRejected"].length === 0,
        JSON.stringify(reloaded.seen["pool:shotRejected"]));

    check("B4 the forfeit clock was cancelled by the sync",
        internals.playerGrace.has(m.matchId, m.ua.id) === false,
        `${internals.playerGrace.size} timer(s) still live`);

    {
        // clearPlayerLeft is deliberately not awaited by the
        // handler, so poll rather than read once.
        const deadline = Date.now() + 5000;
        let leftAt = "unset";
        while (Date.now() < deadline) {
            const r = await db.query(
                `SELECT left_at FROM match_players
                 WHERE match_id = $1 AND user_id = $2`,
                [m.matchId, m.ua.id]);
            leftAt = r.rows[0].left_at;
            if (leftAt === null) { break; }
            await new Promise((r2) => setTimeout(r2, 50));
        }

        check("I1 left_at was cleared after the reconnect",
            leftAt === null, String(leftAt));
    }

    check("I2 the match is STILL PLAYING - a reload settles " +
        "nothing",
        (await db.query(
            "SELECT status, winner_id FROM matches WHERE id = $1",
            [m.matchId])).rows[0].status === "PLAYING");

    check("I3 no settlement ledger row exists",
        (await count(
            `SELECT COUNT(*)::int n FROM wallet_transactions
             WHERE type IN ('MATCH_WIN','MATCH_LOSS','MATCH_REFUND')
             AND user_id = $1`, [m.ua.id])) === 0);

    // ========================================================
    section("M. repeated reloads are idempotent");
    // ========================================================

    {
        let last = reloaded;

        for (let i = 0; i < 3; i += 1) {
            await closed(last);
            last = await connect(m.ua);
            const again = await seen(last, "paidGame:started", 1);
            check(`M1.${i + 1} reload ${i + 1} recovered the ` +
                "same match",
                again?.matchId === m.matchId,
                String(again?.matchId));
            last.emit("pool:syncState", { matchId: m.matchId });
            await seen(last, "pool:syncState", 1);
        }

        check("M2 still exactly one escrow pair",
            (await count(
                `SELECT COUNT(*)::int n FROM escrows
                 WHERE match_id = $1`, [m.matchId])) ===
                escrowsBefore);

        check("M3 still exactly one MATCH_ENTRY",
            (await count(
                `SELECT COUNT(*)::int n FROM wallet_transactions
                 WHERE user_id = $1 AND type = 'MATCH_ENTRY'`,
                [m.ua.id])) === entriesBefore);

        check("M4 the wallet never moved across four reloads",
            JSON.stringify(await walletOf(m.ua.id)) ===
                JSON.stringify(walletBefore));

        check("M5 the forfeit clock is not left armed",
            internals.playerGrace.has(m.matchId, m.ua.id) === false);

        // ====================================================
        section("N. two tabs, one account");
        // ====================================================
        //
        // The agreed behaviour: BOTH tabs recover and render the
        // same match. What must be impossible is duplicate
        // financial state, so that is what is asserted - not the
        // number of tabs.

        const tab2 = await connect(m.ua);

        const tab2Recovered =
            await seen(tab2, "paidGame:started", 1);

        check("N1 a second tab also recovers the same match",
            tab2Recovered?.matchId === m.matchId,
            String(tab2Recovered?.matchId));

        tab2.emit("pool:syncState", { matchId: m.matchId });

        check("N2 and it can sync the board",
            (await seen(tab2, "pool:syncState", 1)) !== null);

        check("N3 TWO TABS CREATED NO SECOND ESCROW",
            (await count(
                `SELECT COUNT(*)::int n FROM escrows
                 WHERE match_id = $1`, [m.matchId])) ===
                escrowsBefore);

        check("N4 TWO TABS CREATED NO SECOND MATCH_ENTRY",
            (await count(
                `SELECT COUNT(*)::int n FROM wallet_transactions
                 WHERE user_id = $1 AND type = 'MATCH_ENTRY'`,
                [m.ua.id])) === entriesBefore);

        check("N5 TWO TABS MOVED NO MONEY",
            JSON.stringify(await walletOf(m.ua.id)) ===
                JSON.stringify(walletBefore));

        check("N6 still exactly two seats in the match",
            (await count(
                `SELECT COUNT(*)::int n FROM match_players
                 WHERE match_id = $1`, [m.matchId])) === 2);

        check("N7 the match is still PLAYING",
            (await db.query(
                "SELECT status FROM matches WHERE id = $1",
                [m.matchId])).rows[0].status === "PLAYING");

        // Closing the STALE tab must not mark the user away -
        // the 17.11a ownership rule. tab2 is the current socket.
        await closed(last);

        await quiet(400);

        check("N8 closing the older tab did NOT arm a forfeit " +
            "clock - the newer tab is still the current socket",
            internals.playerGrace.has(m.matchId, m.ua.id) === false,
            "17.11a: only the CURRENT socket may mark a user away");

        await closed(tab2);
    }

    // ========================================================
    section("L. a stranger cannot recover someone else's match");
    // ========================================================

    {
        const stranger = await makeUser("rehy_stranger");

        const ss = await connect(stranger);

        await quiet(900);

        check("L1 a non-participant receives NO paidGame:started",
            ss.seen["paidGame:started"].length === 0,
            JSON.stringify(ss.trace));

        // And naming the match explicitly does not help: the
        // isPlayer gate is on socket.data.userId, which a client
        // cannot influence.
        ss.emit("pool:syncState", { matchId: m.matchId });

        await quiet(700);

        check("L2 naming the match id directly returns no board",
            ss.seen["pool:syncState"].length === 0,
            JSON.stringify(ss.seen["pool:syncState"]));

        check("L3 it is refused as NOT_A_PLAYER",
            ss.seen["pool:shotRejected"].length === 1 &&
            ss.seen["pool:shotRejected"][0].reason ===
                "NOT_A_PLAYER",
            JSON.stringify(ss.seen["pool:shotRejected"]));

        check("L4 the stranger's own wallet never moved",
            JSON.stringify(await walletOf(stranger.id)) ===
                JSON.stringify({
                    available: String(START_BALANCE),
                    locked: "0"
                }));

        check("L5 and the victim's match is untouched",
            (await db.query(
                "SELECT status FROM matches WHERE id = $1",
                [m.matchId])).rows[0].status === "PLAYING");

        await closed(ss);
    }

    // ========================================================
    section("K. a match that ended during the reload");
    // ========================================================
    //
    // The player disconnects, the grace expires and the match
    // settles while they are away - then they come back. There
    // is no live match to recover, and the existing terminal
    // path must tell them so.

    {
        const k = await startPlayingMatch("term");

        await closed(k.sa);

        // The SAME call the grace timer's own setTimeout makes.
        // No clock is waited on and no mechanic is invented.
        await internals.playerGrace._fire(k.matchId, k.ua.id);

        const status = (await db.query(
            "SELECT status, winner_id FROM matches WHERE id = $1",
            [k.matchId])).rows[0];

        check("K1 the match settled while the player was away",
            status.status === "FINISHED" &&
            status.winner_id === k.ub.id,
            JSON.stringify(status));

        const back = await connect(k.ua);

        await quiet(900);

        check("K2 a FINISHED match is NOT rehydrated",
            back.seen["paidGame:started"].length === 0,
            JSON.stringify(back.trace));

        // The client's stored matchId would still be asked
        // about - and the existing terminal path answers.
        back.emit("pool:syncState", { matchId: k.matchId });

        const over = await seen(back, "pool:gameOver", 1);

        check("K3 the existing terminal path reports the outcome",
            over?.settled === true && over?.winnerId === k.ub.id,
            JSON.stringify(over));

        check("K4 recovery did not resurrect the match",
            (await db.query(
                "SELECT status FROM matches WHERE id = $1",
                [k.matchId])).rows[0].status === "FINISHED");

        check("K5 and did not re-settle it - exactly one WIN row",
            (await count(
                `SELECT COUNT(*)::int n FROM wallet_transactions
                 WHERE user_id = $1 AND type = 'MATCH_WIN'`,
                [k.ub.id])) === 1);

        await closed(back);
        await closed(k.sb);
    }

    // ========================================================
    section("Z. Play is still disabled");
    // ========================================================

    {
        const { readFile } = await import("node:fs/promises");

        const code = (await readFile(
            new URL("../../src/game3d/main3d.js", import.meta.url),
            "utf8"))
            .split("\n")
            .filter((l) => {
                const t = l.trim();
                return !(t.startsWith("//") || t.startsWith("*") ||
                    t.startsWith("/*"));
            })
            .join("\n");

        // ---- UPDATED FOR THE LIVE INVARIANT: PLAY IS ENABLED ----
        //
        // This asserted Play was switched OFF. That is a product
        // state and it deliberately changed; the assertion was
        // left behind because this section only runs with a
        // database attached. What is asserted now is the safety
        // property that was always the point: exactly one
        // activation site, in the entry point, and never from
        // the server.
        check("Z1 main3d.js activates Play exactly once",
            code.length > 0 &&
            (code.match(/setPlayEnabled\(\s*true\s*\)/g) || [])
                .length === 1,
            "one switch, in the entry point");

        check("Z2 the server never enables Play",
            !/setPlayEnabled/.test(
                await readFile(
                    new URL("../server.js", import.meta.url),
                    "utf8").catch(() => "")));
    }

} finally {

    for (const s of sockets) {
        try { s.close(); } catch {}
    }

    if (harness) {
        try {
            await (await import("../server.js"))
                .stopServer({ closePool: false });
        } catch {}
    }

    // ====================================================
    section("X. the run stayed on the disposable scratch database");
    // ====================================================

    // CP534T: was a production row-count census. Production is
    // another server now; this proves where the run was, on the
    // suite's own connection, before that connection is closed.
    if (db) {
        const proof = await scratchConnectionProof(db, scratch);

        check("X1 the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));
    } else {
        check("X1 the run stayed on the disposable scratch database",
            false, "no scratch connection was opened");
    }

    if (db) { await db.end().catch(() => {}); }

    // CP534X.33: only once redirected. Before the redirect - a failed
    // create or migrate, or a server-identity refusal - importing
    // config/database.js here would BUILD the application pool from the
    // inherited DB_* (.env's server and role) just to end it.
    if (redirected) {
        try {
            const appPool =
                (await import("../config/database.js")).default;
            await appPool.end().catch(() => {});
        } catch {}
    }

    check("X2 production was never the target",
        scratch !== productionName &&
        scratch !== originalDatabaseName());


    section("Y. cleanup");

    try {
        await cleanupScratchDatabase(scratch);
        check("Y1 the scratch database was dropped",
            (await scratchDatabaseExists(scratch)) === false,
            scratch);
    } catch (error) {
        check("Y1 the scratch database was dropped",
            false, error.message);
    }

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
