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

// ============================================================
// TOURNAMENT DISCONNECT -> RECONNECT, FOR REAL
// ============================================================
//
// A player drops mid-bracket and comes back. Their entry fee is
// already escrowed, their opponent is waiting, and a 90-second
// forfeit clock is running. Nothing about that is theoretical -
// it is the most likely way a real tournament goes wrong.
//
// Five existing suites cover disconnect and abandonment
// (PlayingRehydrationTest, AbandonmentSocketIntegrationTest,
// PlayerDisconnectGraceTest, DisconnectOwnershipTest,
// MatchAbandonmentServiceTest). `grep -ci tournament` across all
// five returns 0, 0, 0, 0, 0. The smoke test records
// tournament:resubscribed into an event bucket and never
// disconnects anybody.
//
// So this file is the first thing that exercises reconnect
// against a bracket.
//
// ---- NOTHING IS MOCKED ----
// Real PostgreSQL, real server on an ephemeral port, real
// socket.io-client, real JWTs, real TournamentService. Two test
// seams are used and neither is a mock:
//
//   internals.playerGrace   the LIVE grace instance, inspected
//                           through its own public has()/size
//   playerGrace._fire(...)  the production expiry path, invoked
//                           now instead of in 120 seconds
//
// _fire() carries no winner, no seat and no match snapshot. It
// re-derives everything from server state and refuses to invent a
// winner when it cannot. Calling it is what the scheduler would
// have done; it is not a shortcut around the decision.
//
// ---- NO SLEEPS ----
// The grace period is 120 seconds and this test does not wait for
// it. Nor does it shorten it, swap the scheduler, or touch
// production to expose a seam.
//
// ---- DATABASE SAFETY ----
// Create and migrate a scratch database on the verified disposable
// server, redirect DB_NAME, and ONLY THEN import anything from the
// application. config/database.js builds its Pool once at load
// from DB_NAME, so a static application import above the redirect
// would bind this process to the configured database permanently.
//
// CP534T removed the read-only census of the configured database
// that used to come first: it connected to production with the
// application's credentials. Production is a different server
// from the disposable one now; H3 proves instead that this suite's
// connection landed on the scratch database.
//
// Run: node server/tests/TournamentReconnectE2ETest.js
//   exit 0 = passed, 1 = failed, 2 = SKIPPED (no PostgreSQL)

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

function required(label, cond, detail = "") {

    check(label, cond, detail);

    if (!cond) {
        throw new Error(
            `SETUP FAILED: ${label}${detail ? " - " + detail : ""}`);
    }

}

const ENTRY_FEE = 2_000_000;
const START_BALANCE = 50_000_000;
const SEATS = 4;

console.log("\nTOURNAMENT DISCONNECT -> RECONNECT\n");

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
    console.log(
        "  Nothing was created and nothing ran. No claim about\n" +
        "  tournament reconnect is supported by this.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch     : ${scratch}`);
console.log(`  configured  : ${productionName} (REFUSED)\n`);

await createScratchDatabase(scratch);

let harness = null;
let internals = null;
let db = null;
let appPool = null;

const sockets = [];

try {

    await migrateScratchDatabase(scratch);

    redirectProcessToScratch(scratch);

    // CP222. The eligibility boundary now guards every real-money
    // action and the production policy refuses every account. This
    // suite exercises the ACCEPTANCE paths, so it installs an
    // approved policy for its own process only - see
    // support/compliancePolicy.js.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    process.env.POOL_SERVER_NO_AUTOSTART = "1";

    const serverModule = await import("../server.js");

    const AuthService =
        (await import("../services/AuthService.js")).default;

    const TournamentService =
        (await import("../services/TournamentService.js")).default;

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    // ========================================================
    section("0. isolation - before a single row is written");
    // ========================================================

    {
        appPool = (await import("../config/database.js")).default;

        const where = await appPool.query(
            "SELECT current_database() AS db");

        required("A0 the APPLICATION pool is on the scratch db",
            where.rows[0].db === scratch,
            `${where.rows[0].db} - if this names the configured ` +
            "database, an import ran above the redirect");
    }

    harness = await serverModule.startServer({
        port: 0, startSweeps: false
    });

    internals = serverModule.__testInternals();

    required("A0a a real server is listening",
        harness.port > 0, String(harness.port));

    const BASE = `http://127.0.0.1:${harness.port}`;

    // --------------------------------------------------------
    // helpers - the smoke test's, unchanged
    // --------------------------------------------------------

    const stamp = Date.now() % 1000000;

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const username = `rc_${stamp}_${seq}`;

        const r = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [username, `${username}@test.invalid`]
        );

        const id = r.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`,
            [id, START_BALANCE]
        );

        return { id, username };

    }

    const token = (u) => AuthService._signAccessToken({
        id: u.id, username: u.username
    });

    function connect(user) {

        return new Promise((resolve, reject) => {

            const s = ioClient(BASE, {
                auth: { token: token(user) },
                transports: ["websocket"],
                reconnection: false,
                forceNew: true
            });

            sockets.push(s);

            s.user = user;

            s.seen = {
                "paidMatch:update": [],
                "paidMatch:error": [],
                "paidGame:started": [],
                "pool:gameOver": [],
                "pool:matchVoided": [],
                "pool:syncState": [],
                "pool:playerDisconnected": [],
                "tournament:started": [],
                "tournament:matchReady": [],
                "tournament:finished": [],
                "tournament:subscribed": [],
                "tournament:resubscribed": [],
                "tournament:registrationChanged": []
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

    async function until(label, fn, ms = 8000) {

        const deadline = Date.now() + ms;

        for (;;) {

            let ok = false;

            try { ok = await fn(); } catch { ok = false; }

            if (ok) {
                return true;
            }

            if (Date.now() > deadline) {
                throw new Error(`timed out waiting for ${label}`);
            }

            await new Promise((r) => setTimeout(r, 25));

        }

    }

    const seen = (s, ev, n) =>
        until(`${ev} x${n}`, () => s.seen[ev].length >= n);

    /** A short settle, used ONLY to prove nothing else arrives. */
    const quiet = (ms = 500) =>
        new Promise((r) => setTimeout(r, ms));

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0] || null;

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    const wallet = async (userId) => {

        const w = await one(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);

        return {
            available: Number(w.available_balance),
            locked: Number(w.locked_balance)
        };

    };

    const seatsOf = async (matchId) => (await db.query(
        `SELECT user_id FROM match_players
         WHERE match_id = $1 ORDER BY seat_number`,
        [matchId])).rows.map((r) => r.user_id);

    const matchesOf = async (tournamentId) => (await db.query(
        `SELECT id, tournament_match_id, status
         FROM matches WHERE tournament_id = $1
         ORDER BY tournament_match_id`,
        [tournamentId])).rows;

    // ========================================================
    section("A. a real tournament, a real live match");
    // ========================================================

    const players = [];

    for (let i = 0; i < SEATS; i += 1) {
        players.push(await makeUser());
    }

    const cup = await TournamentService.create({
        name: `Reconnect Cup ${Date.now()}`,
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: SEATS
    });

    required("R1a the tournament was created",
        cup && cup.id, JSON.stringify(cup));

    for (const p of players) {

        const r = await TournamentService.register(cup.id, p.id);

        required(`R1b ${p.username} registered`,
            r && r.success !== false, JSON.stringify(r));

    }

    const started = await TournamentService.start(cup.id);

    required("R1c the tournament started",
        started && started.success !== false,
        JSON.stringify(started));

    const bracketMatches = await matchesOf(cup.id);

    required("R1d round one created two matches",
        bracketMatches.length === 2,
        String(bracketMatches.length));

    const live = bracketMatches[0];

    const liveSeats = await seatsOf(live.id);

    check("R1 the match has exactly two seats",
        liveSeats.length === 2, String(liveSeats.length));

    const userA = players.find((p) => p.id === liveSeats[0]);
    const userB = players.find((p) => p.id === liveSeats[1]);

    required("R1e both seats map to real users",
        Boolean(userA && userB));

    // ---- both connect ----
    let sa = await connect(userA);
    const sb = await connect(userB);

    await seen(sa, "tournament:resubscribed", 1);
    await seen(sb, "tournament:resubscribed", 1);

    check("R2 both players are resubscribed to THIS tournament",
        sa.seen["tournament:resubscribed"][0]
            .tournamentIds.includes(cup.id) &&
        sb.seen["tournament:resubscribed"][0]
            .tournamentIds.includes(cup.id),
        JSON.stringify([
            sa.seen["tournament:resubscribed"][0],
            sb.seen["tournament:resubscribed"][0]
        ]));

    // ---- ready up, simultaneously (the Phase 4 pattern) ----
    sa.emit("paidMatch:ready", { matchId: live.id });
    sb.emit("paidMatch:ready", { matchId: live.id });

    await seen(sa, "paidGame:started", 1);
    await seen(sb, "paidGame:started", 1);

    check("R2a the match is PLAYING",
        (await one(`SELECT status FROM matches WHERE id = $1`,
            [live.id])).status === "PLAYING");

    check("R2b a real pool game session exists",
        internals.poolGames.has(live.id));

    // ========================================================
    section("D-snapshot. everything that must NOT move");
    // ========================================================
    //
    // Taken immediately before the disconnect, so the D-section
    // assertions compare against the state at that instant rather
    // than against anything earlier in the run.

    const before = {
        walletA: await wallet(userA.id),
        walletB: await wallet(userB.id),

        ledger: await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = ANY($1)`,
            [[userA.id, userB.id]]),

        seats: await num(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE match_id = $1`, [live.id]),

        tournamentPlayers: await num(
            `SELECT COUNT(*)::int AS n FROM tournament_players
             WHERE tournament_id = $1`, [cup.id]),

        matches: (await matchesOf(cup.id)).length,

        sessions: internals.poolGames.size,

        // Opponent event counts AT THIS INSTANT - R17 compares
        // against these, not against zero.
        bMatchReady: sb.seen["tournament:matchReady"].length,
        bStarted: sb.seen["paidGame:started"].length,
        bGameOver: sb.seen["pool:gameOver"].length
    };

    // ========================================================
    section("B. the disconnect");
    // ========================================================

    check("R5a no grace timer is armed while both are connected",
        internals.playerGrace.has(live.id, userA.id) === false);

    sa.disconnect();

    await until("A to be marked away", async () =>
        internals.playerGrace.has(live.id, userA.id) === true);

    check("R3/R5 the disconnect armed A's grace timer",
        internals.playerGrace.has(live.id, userA.id) === true,
        "read from the LIVE grace instance, not from a log line");

    check("R4 only A was marked away - B's timer is untouched",
        internals.playerGrace.has(live.id, userB.id) === false,
        "the ownership rule must not touch the other player");

    await until("left_at to be persisted", async () =>
        (await one(
            `SELECT left_at FROM match_players
             WHERE match_id = $1 AND user_id = $2`,
            [live.id, userA.id])).left_at !== null);

    check("R5b match_players.left_at was persisted for A",
        (await one(
            `SELECT left_at FROM match_players
             WHERE match_id = $1 AND user_id = $2`,
            [live.id, userA.id])).left_at !== null);

    check("R5c and NOT for B",
        (await one(
            `SELECT left_at FROM match_players
             WHERE match_id = $1 AND user_id = $2`,
            [live.id, userB.id])).left_at === null);

    // ========================================================
    section("E. identity and ownership");
    // ========================================================
    //
    // Run while A's timer is armed, because that is the only
    // moment at which a cross-user cancellation would be worth
    // anything to an attacker.

    {
        // R19: B is a different verified identity. B syncing its
        // own match must not touch A's timer. No client-supplied
        // userId is used anywhere - production does not accept
        // one, and pretending it did would test nothing.
        sb.emit("pool:syncState", { matchId: live.id });

        await seen(sb, "pool:syncState", 1);

        check("R19 B's sync did NOT cancel A's grace",
            internals.playerGrace.has(live.id, userA.id) === true,
            "cross-user cancellation must be impossible");
    }

    {
        // R18: a SECOND socket for A, opened while A's first
        // socket is already gone. Closing this stale one must not
        // disturb the ownership state.
        //
        // The protection lives at the disconnect call site, not
        // in playerGrace.cancel() - which by design knows only
        // (matchId, userId).
        const stale = await connect(userA);

        await seen(stale, "tournament:resubscribed", 1);

        stale.disconnect();

        await quiet(300);

        check("R18 a stale socket's close did not clear A's timer",
            internals.playerGrace.has(live.id, userA.id) === true,
            "only a real sync from a live socket may cancel");
    }

    // ========================================================
    section("C. reconnect, before expiry");
    // ========================================================

    sa = await connect(userA);

    await seen(sa, "tournament:resubscribed", 1);

    check("R6/R7 the reconnect is resubscribed to the tournament",
        sa.seen["tournament:resubscribed"][0]
            .tournamentIds.includes(cup.id),
        JSON.stringify(sa.seen["tournament:resubscribed"][0]));

    check("R7a the payload carries IDS ONLY",
        Object.keys(sa.seen["tournament:resubscribed"][0])
            .join(",") === "tournamentIds",
        "shipping state here would create a second, unverified " +
        "source for exactly the values that must be refetched");

    // R8: the real client emits this from its own socket "connect"
    // handler (PoolNetworkAdapter). A raw ioClient has no such
    // adapter, so the test performs the same emit the adapter
    // would - the SERVER path under test is identical.
    sa.emit("pool:syncState", { matchId: live.id });

    await seen(sa, "pool:syncState", 1);

    check("R8 the reconnect got the authoritative board back",
        sa.seen["pool:syncState"][0] &&
        typeof sa.seen["pool:syncState"][0] === "object");

    check("R9 pool:syncState CANCELLED A's grace timer",
        internals.playerGrace.has(live.id, userA.id) === false,
        "the forfeit clock must stop when the player returns");

    const authA = await TournamentService.canPlayMatch(
        live.id, userA.id);

    check("R10 A is still authorised for the SAME match",
        authA.allowed === true, JSON.stringify(authA));

    check("R20 and B still is too",
        (await TournamentService.canPlayMatch(
            live.id, userB.id)).allowed === true);

    {
        const row = await one(
            `SELECT status FROM tournament_players
             WHERE tournament_id = $1 AND user_id = $2`,
            [cup.id, userA.id]);

        check("R11 A was not eliminated or forfeited",
            row.status !== "ELIMINATED" &&
            row.status !== "WITHDRAWN",
            String(row.status));
    }

    check("R11a the match is still PLAYING",
        (await one(`SELECT status FROM matches WHERE id = $1`,
            [live.id])).status === "PLAYING");

    // ========================================================
    section("D. nothing moved, nothing duplicated");
    // ========================================================

    check("R12 match_players still has exactly two seats",
        (await num(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE match_id = $1`, [live.id])) === before.seats &&
        before.seats === 2,
        `${before.seats} -> ${await num(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE match_id = $1`, [live.id])}`);

    check("R13 tournament_players is unchanged",
        (await num(
            `SELECT COUNT(*)::int AS n FROM tournament_players
             WHERE tournament_id = $1`, [cup.id])) ===
        before.tournamentPlayers);

    check("R14 both wallets are byte-identical",
        JSON.stringify(await wallet(userA.id)) ===
        JSON.stringify(before.walletA) &&
        JSON.stringify(await wallet(userB.id)) ===
        JSON.stringify(before.walletB),
        `A ${JSON.stringify(before.walletA)} -> ` +
        JSON.stringify(await wallet(userA.id)));

    check("R15 no wallet_transactions row was created",
        (await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = ANY($1)`,
            [[userA.id, userB.id]])) === before.ledger,
        `${before.ledger} -> ${await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = ANY($1)`, [[userA.id, userB.id]])}`);

    check("R16 no duplicate match rows",
        (await matchesOf(cup.id)).length === before.matches,
        `${before.matches} -> ${(await matchesOf(cup.id)).length}`);

    check("R16a no duplicate seat rows anywhere in the tournament",
        (await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT mp.match_id, mp.user_id
                 FROM match_players mp
                 JOIN matches m ON m.id = mp.match_id
                 WHERE m.tournament_id = $1
                 GROUP BY mp.match_id, mp.user_id
                 HAVING COUNT(*) > 1
             ) d`, [cup.id])) === 0);

    check("R16b no second game session was created",
        internals.poolGames.size === before.sessions,
        `${before.sessions} -> ${internals.poolGames.size}`);

    await quiet();

    check("R17 the opponent got no spurious start/ready event",
        sb.seen["tournament:matchReady"].length ===
            before.bMatchReady &&
        sb.seen["paidGame:started"].length === before.bStarted &&
        sb.seen["pool:gameOver"].length === before.bGameOver,
        `matchReady ${before.bMatchReady}->` +
        `${sb.seen["tournament:matchReady"].length} ` +
        `started ${before.bStarted}->` +
        `${sb.seen["paidGame:started"].length}`);

    // ========================================================
    section("G. after the grace period expires");
    // ========================================================
    //
    // The SECOND semi-final is used, so the reconnect case proved
    // above is left intact.
    //
    // Expiry is invoked through playerGrace._fire(), which is the
    // production expiry path: the scheduler calls exactly this,
    // and it carries no winner, no seat and no match snapshot. It
    // re-derives everything from server state and refuses to act
    // when it cannot derive a single opponent. Calling it now
    // rather than in 120 seconds changes when it runs, not what it
    // decides - and the alternative was a 90-second sleep.

    {
        const other = bracketMatches[1];

        const otherSeats = await seatsOf(other.id);

        const userC = players.find((p) => p.id === otherSeats[0]);
        const userD = players.find((p) => p.id === otherSeats[1]);

        const sc = await connect(userC);
        const sd = await connect(userD);

        sc.emit("paidMatch:ready", { matchId: other.id });
        sd.emit("paidMatch:ready", { matchId: other.id });

        await seen(sc, "paidGame:started", 1);
        await seen(sd, "paidGame:started", 1);

        const walletCBefore = await wallet(userC.id);

        sc.disconnect();

        await until("C to be marked away", async () =>
            internals.playerGrace.has(other.id, userC.id) === true);

        check("G1 C's grace timer is armed",
            internals.playerGrace.has(other.id, userC.id) === true);

        // The scheduler's own callback, invoked now.
        const outcome = await internals.playerGrace._fire(
            other.id, userC.id);

        check("G2 expiry settled the match",
            outcome && outcome.settled === true,
            JSON.stringify(outcome));

        await until("the match to finish", async () =>
            (await one(`SELECT status FROM matches WHERE id = $1`,
                [other.id])).status === "FINISHED");

        check("G3 the match is FINISHED",
            (await one(`SELECT status FROM matches WHERE id = $1`,
                [other.id])).status === "FINISHED");

        check("G4 the OPPONENT won by forfeit - server-derived",
            (await one(`SELECT winner_id FROM matches WHERE id = $1`,
                [other.id])).winner_id === userD.id,
            "the winner is the single remaining opponent, never " +
            "a value anyone supplied");

        await until("the bracket to advance", async () =>
            (await one(
                `SELECT status FROM tournament_players
                 WHERE tournament_id = $1 AND user_id = $2`,
                [cup.id, userC.id])).status === "ELIMINATED");

        check("G5 the disconnected player is ELIMINATED",
            (await one(
                `SELECT status FROM tournament_players
                 WHERE tournament_id = $1 AND user_id = $2`,
                [cup.id, userC.id])).status === "ELIMINATED");

        // ---- the late reconnect ----
        const late = await connect(userC);

        await seen(late, "tournament:resubscribed", 1);

        const refused = await TournamentService.canPlayMatch(
            other.id, userC.id);

        check("G6 a late reconnect CANNOT play the resolved match",
            refused.allowed === false &&
            ["MATCH_FINISHED", "NODE_ALREADY_RESOLVED",
                "ELIMINATED"].includes(refused.reason),
            JSON.stringify(refused));

        check("G7 forfeit moved no money out of the loser's wallet",
            JSON.stringify(await wallet(userC.id)) ===
            JSON.stringify(walletCBefore),
            "a bracket match pays nothing - the pool is settled " +
            "at finalisation");
    }

    // ========================================================
    section("H. the run stayed on the disposable scratch database");
    // ========================================================

    {
        // CP534T: was a production row-count census. Production
        // is another server now; this proves where the run was.
        const proof = await scratchConnectionProof(db, scratch);

        check("H3 the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));
    }

} catch (error) {

    failed += 1;

    console.error(`\n  ERROR  ${error.message}\n`);
    console.error(error.stack);

} finally {

    for (const s of sockets) {

        try {
            s.removeAllListeners();
            s.disconnect();
        } catch { /* already gone */ }

    }

    // ---- ORDER MATTERS: CLOSE, THEN DROP (Phase 3) ----
    //
    // dropScratchDatabase() terminates every remaining connection
    // to the scratch database so DROP DATABASE can run. Anything
    // still attached is killed rather than closed, and a pg Pool
    // reports a killed connection through its "error" event -
    // which is the 57P01 this ordering exists to prevent.

    if (harness) {
        await harness.close({ closePool: true }).catch(() => {});
    }

    if (db) {
        await db.end().catch(() => {});
    }

    // harness.close({closePool:true}) above may already have ended
    // the application pool. Only end it if it has not been, then
    // assert the POOL'S OWN state rather than "we called end()" -
    // a try/catch that swallows the second call would make this
    // assertion pass without proving anything.
    if (appPool && !appPool.ended && !appPool.ending) {
        await appPool.end().catch(() => {});
    }

    const appPoolClosed = Boolean(
        appPool && (appPool.ended || appPool.ending));

    let lingering = null;

    // CP534T: this probe used to ride on the production census pool.
    // pg_stat_activity is server-wide, so the same question is asked
    // from the DISPOSABLE server's maintenance database instead - a
    // connection that is not itself attached to the scratch database.
    const probe = new pg.Client({
        ...disposableConnection(),
        database: "postgres",
        connectionTimeoutMillis: 5000
    });

    // Step325 (22 Dec 2026): sibling of TournamentRestartRecovery
    // K5 (Step322). The single immediate probe became a bounded
    // poll (100 ms interval, 5 s deadline, same probe connection,
    // same query). Why: pg-pool's end() resolves when idle-client
    // teardown has been INITIATED, not when the sockets have closed
    // or the Postgres backends have exited, so a backend still
    // processing its Terminate can appear in pg_stat_activity at
    // the probe instant under full-suite load (K5, run128). This
    // does not mask a real leak: the poll still FAILS unless the
    // count reaches exact zero within the deadline, a checked-out
    // client blocks pool.end() until release, and a leaked idle
    // client cannot vanish inside the window - the app pool sets
    // no idleTimeoutMillis, so pg's 10 s default exceeds the 5 s
    // deadline. A probe error still fails immediately.
    let probeAttempts = 0;
    let probeWaitedMs = 0;

    try {

        await probe.connect();

        const probeStarted = Date.now();
        const probeDeadlineMs = 5000;

        for (;;) {

            probeAttempts += 1;

            const r = await probe.query(
                `SELECT COUNT(*)::int AS n FROM pg_stat_activity
                 WHERE datname = $1`,
                [scratch]
            );

            lingering = r.rows[0].n;

            if (lingering === 0) {
                break;
            }

            probeWaitedMs = Date.now() - probeStarted;

            if (probeWaitedMs >= probeDeadlineMs) {
                break;
            }

            await new Promise((resolve) => setTimeout(
                resolve,
                Math.min(100, probeDeadlineMs - probeWaitedMs)));

            probeWaitedMs = Date.now() - probeStarted;

        }

    } catch {
        lingering = null;
    } finally {
        await probe.end().catch(() => {});
    }

    check("R21 the application pool was closed before the drop",
        appPoolClosed === true,
        "asserted from pool.ended/ending, not from a call " +
        "returning without throwing");

    check("R22 no connection to the scratch database lingers",
        lingering === 0,
        lingering === null
            ? "could not probe pg_stat_activity"
            : `${lingering} still attached after ` +
              `${probeAttempts} probe(s) over ${probeWaitedMs} ms`);

    try {

        const scratchCleanup = await cleanupScratchDatabase(scratch);

        check("R23 the scratch database was dropped",
            scratchCleanup.dropped);

    } catch (error) {

        check("R23 the scratch database was dropped", false,
            `${error.message} - drop by hand: ` +
            `DROP DATABASE "${scratch}";`);

    }

    console.log(`\n  scratch: ${scratch}`);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
