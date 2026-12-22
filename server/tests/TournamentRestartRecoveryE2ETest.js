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
// TOURNAMENT RESTART RECOVERY - DOES A CRASH STRAND A BRACKET?
// ============================================================
//
// A player disconnects from a live bracket match. A 90-second
// forfeit clock starts - IN MEMORY. The process then dies.
//
// The question is whether the tournament recovers, or whether the
// match sits PLAYING forever with four entry fees escrowed behind
// it and a bracket that can never advance.
//
// ---- THE DURABLE HALF ----
// match_players.left_at is what survives the process, and
// MatchAbandonmentService is what reads it back:
//
//     WHERE m.status = 'PLAYING'
//     AND mp.left_at IS NOT NULL
//     AND mp.left_at < NOW() - (graceMs * INTERVAL '1ms')
//
// Staleness is computed by PostgreSQL against NOW(), not against
// a JavaScript clock that a restart resets. So the forfeit
// decision outlives the process that armed it.
//
// ---- WHY THE SOCKETS ARE REAL ----
// An earlier draft of this file wrote left_at with its own SQL
// UPDATE. That proved the UPDATE worked - it proved nothing about
// production. Here the disconnect goes through a real socket, so
// it is the PRODUCTION disconnect handler that writes left_at,
// and the reconnect goes through real pool:syncState, so it is
// production's clearPlayerLeft that clears it.
//
// The one thing still simulated is the passage of time: left_at
// is backdated to age a disconnect past the grace. That is
// unavoidable without sleeping 120 seconds, and it changes only
// WHEN the row looks stale, never WHO decides what to do about
// it.
//
// ---- HOW THE RESTART IS SIMULATED ----
// Seams that already exist in production. No new seam was added:
//
//   internals.matchAbandonment
//        the PRODUCTION-wired service, the one carrying the
//        onMatchSettled callback that advances the bracket
//   internals.poolGames.delete(matchId)
//        losing the in-memory session IS what a restart does
//   svc.bootedAt = <past>
//        clears the 150s boot grace without waiting
//   svc.__reapOnlyTheseMatchIdsForTests([id])
//        the existing scoped entry point: refuses in production,
//        refuses an empty or malformed list, and scopes the
//        money-moving sweep to rows this test created
//
// Nothing is overridden or substituted: settleMatch,
// onMatchSettled, advanceTournament and recordMatchResult are all
// the production ones.
//
// Run: node server/tests/TournamentRestartRecoveryE2ETest.js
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
const POOL = ENTRY_FEE * SEATS;

console.log("\nTOURNAMENT RESTART RECOVERY\n");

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
        "  restart recovery is supported by this.\n");

    process.exit(2);

}

// CP534T: a read-only row-count census of the application database
// used to be taken here, through a pool opened with the
// application's own credentials. Production is a different server
// from the verified disposable one now; section K proves instead
// that this suite's connection landed on the scratch database.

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

    const abandonModule =
        await import("../services/MatchAbandonmentService.js");

    // Only the constant is needed. The SERVICE itself is not
    // constructed here - the production-wired instance from
    // __testInternals() is used instead, because that is the one
    // carrying onMatchSettled. See afterRestart().
    const { PLAYING_RECONCILIATION_BOOT_GRACE_MS } = abandonModule;

    const { PLAYING_DISCONNECT_GRACE_MS } =
        await import("../net/PlayerDisconnectGrace.js");

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    // ========================================================
    section("0. isolation and constants");
    // ========================================================

    {
        appPool = (await import("../config/database.js")).default;

        const where = await appPool.query(
            "SELECT current_database() AS db");

        required("K1 the APPLICATION pool is on the scratch db",
            where.rows[0].db === scratch,
            `${where.rows[0].db} - if this names the configured ` +
            "database, an import ran above the redirect");
    }

    // No fallbacks. If either constant stops being exported this
    // must fail loudly rather than quietly substituting a number
    // production no longer uses.
    required("C1 the real grace constant was imported",
        Number.isFinite(PLAYING_DISCONNECT_GRACE_MS),
        String(PLAYING_DISCONNECT_GRACE_MS));

    required("C2 the real boot-grace constant was imported",
        Number.isFinite(PLAYING_RECONCILIATION_BOOT_GRACE_MS),
        String(PLAYING_RECONCILIATION_BOOT_GRACE_MS));

    const graceMs = PLAYING_DISCONNECT_GRACE_MS;
    const bootGrace = PLAYING_RECONCILIATION_BOOT_GRACE_MS;

    harness = await serverModule.startServer({
        port: 0, startSweeps: false
    });

    internals = serverModule.__testInternals();

    required("K2 a real server is listening",
        harness.port > 0, String(harness.port));

    const BASE = `http://127.0.0.1:${harness.port}`;

    // --------------------------------------------------------
    // helpers
    // --------------------------------------------------------

    const stamp = Date.now() % 1000000;

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const username = `rr_${stamp}_${seq}`;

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
                "tournament:matchReady": [],
                "tournament:finished": [],
                "tournament:resubscribed": []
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

    const quiet = (ms = 400) =>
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

    const leftAt = async (matchId, userId) =>
        (await one(
            `SELECT left_at FROM match_players
             WHERE match_id = $1 AND user_id = $2`,
            [matchId, userId])).left_at;

    const statusOf = async (matchId) =>
        (await one(`SELECT status FROM matches WHERE id = $1`,
            [matchId])).status;

    const winnerOf = async (matchId) =>
        (await one(`SELECT winner_id FROM matches WHERE id = $1`,
            [matchId])).winner_id;

    const playerStatus = async (tid, uid) =>
        (await one(
            `SELECT status FROM tournament_players
             WHERE tournament_id = $1 AND user_id = $2`,
            [tid, uid])).status;

    const seatsOf = async (matchId) => (await db.query(
        `SELECT user_id FROM match_players
         WHERE match_id = $1 ORDER BY seat_number`,
        [matchId])).rows.map((r) => r.user_id);

    const matchesOf = async (tournamentId) => (await db.query(
        `SELECT id, tournament_match_id, status, winner_id,
                entry_fee
         FROM matches WHERE tournament_id = $1
         ORDER BY tournament_match_id`,
        [tournamentId])).rows;

    const escrowOutstanding = (tid) => num(
        `SELECT COALESCE(SUM(amount - released_amount), 0)::bigint
         AS n FROM escrows WHERE tournament_id = $1`, [tid]);

    const ledgerOf = (userIds) => num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE user_id = ANY($1)`, [userIds]);

    const typeCount = (type, ref) => num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE type = $1 AND reference_id = $2`, [type, ref]);

    /**
     * The PRODUCTION-wired abandonment service, put into the state
     * a process restart produces.
     *
     * ---- WHY NOT A FRESH INSTANCE ----
     * This used to build its own service with an empty poolGames.
     * That looked like a faithful restart and was in fact blind:
     * MatchAbandonmentService defaults onMatchSettled to null when
     * it is not supplied, and tournament advancement lives inside
     * that callback. So the bare instance settled the match, never
     * ran the callback, and the test could not observe the very
     * defect it exists to catch - F1-F4 passed while F5 timed out
     * whether or not production was correct.
     *
     * server.js wires onMatchSettled on the instance that
     * __testInternals() exposes. Using that instance is what makes
     * this a real regression: the callback, advanceTournament and
     * recordMatchResult are all the production ones.
     *
     * The restart itself is simulated by the one thing a restart
     * actually does to this service - the in-memory session map
     * loses the match - plus backdating bootedAt so the 150s boot
     * grace does not have to be waited out.
     */
    const afterRestart = () => {

        internals.poolGames.delete(matchOne.id);

        internals.matchAbandonment.bootedAt =
            Date.now() - (bootGrace + 1000);

        return internals.matchAbandonment;

    };

    const reap = (svc, ids) =>
        svc.__reapOnlyTheseMatchIdsForTests(ids);

    /** Ages an EXISTING production-written left_at. */
    const backdate = (matchId, userId, ms) => db.query(
        `UPDATE match_players
         SET left_at = NOW() - ($3::bigint * INTERVAL '1 millisecond')
         WHERE match_id = $1 AND user_id = $2
         AND left_at IS NOT NULL`,
        [matchId, userId, ms]);

    /** Drives a bracket match to PLAYING through real sockets. */
    async function startMatch(match, sx, sy) {

        sx.emit("paidMatch:ready", { matchId: match.id });
        sy.emit("paidMatch:ready", { matchId: match.id });

        await seen(sx, "paidGame:started", 1);
        await seen(sy, "paidGame:started", 1);

    }

    // ========================================================
    section("A. a real tournament with a live bracket match");
    // ========================================================

    const players = [];

    for (let i = 0; i < SEATS; i += 1) {
        players.push(await makeUser());
    }

    const cup = await TournamentService.create({
        name: `Restart Cup ${Date.now()}`,
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: SEATS
    });

    required("A1 the tournament was created",
        cup && cup.id, JSON.stringify(cup));

    for (const p of players) {

        const r = await TournamentService.register(cup.id, p.id);

        required(`A2 ${p.username} registered`,
            r && r.success !== false, JSON.stringify(r));

    }

    required("A3 the tournament started",
        (await TournamentService.start(cup.id)).success !== false);

    check("A3a the tournament is IN_PROGRESS",
        (await one(`SELECT status FROM tournaments WHERE id = $1`,
            [cup.id])).status === "IN_PROGRESS");

    const bracket = await matchesOf(cup.id);

    required("A4 round one created two matches",
        bracket.length === 2, String(bracket.length));

    // matchOne is the restart/forfeit subject.
    // matchTwo is the reconnect-before-expiry subject, kept
    // separate so neither case disturbs the other.
    const matchOne = bracket[0];
    const matchTwo = bracket[1];

    const oneSeats = await seatsOf(matchOne.id);
    const twoSeats = await seatsOf(matchTwo.id);

    check("A5 the match has exactly two seats",
        oneSeats.length === 2, String(oneSeats.length));

    const userA = players.find((p) => p.id === oneSeats[0]);
    const userB = players.find((p) => p.id === oneSeats[1]);

    required("A5a both seats map to real tournament players",
        Boolean(userA && userB));

    check("A5b every bracket match costs 0 to enter",
        bracket.every((m) => Number(m.entry_fee) === 0),
        "the stake was escrowed at registration");

    let sa = await connect(userA);
    const sb = await connect(userB);

    await seen(sa, "tournament:resubscribed", 1);
    await seen(sb, "tournament:resubscribed", 1);

    check("A6 both players connected and are in the room",
        sa.seen["tournament:resubscribed"][0]
            .tournamentIds.includes(cup.id) &&
        sb.seen["tournament:resubscribed"][0]
            .tournamentIds.includes(cup.id));

    await startMatch(matchOne, sa, sb);

    check("A7 the bracket match is PLAYING",
        (await statusOf(matchOne.id)) === "PLAYING");

    check("A8 a real poolGames session exists",
        internals.poolGames.has(matchOne.id));

    check("A9 the whole pool is escrowed behind it",
        (await escrowOutstanding(cup.id)) === POOL,
        String(await escrowOutstanding(cup.id)));

    // ---- G: the snapshot everything is compared against ----
    const snap = {
        walletA: await wallet(userA.id),
        walletB: await wallet(userB.id),
        ledger: await ledgerOf([userA.id, userB.id]),
        escrow: await escrowOutstanding(cup.id),
        matches: (await matchesOf(cup.id)).length,
        seats: await num(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE match_id = $1`, [matchOne.id]),
        sessions: internals.poolGames.size
    };

    // ========================================================
    section("B. a REAL disconnect writes the durable marker");
    // ========================================================

    check("B0 no grace timer while both are connected",
        internals.playerGrace.has(matchOne.id, userA.id) === false);

    sa.disconnect();

    await until("A's grace to arm", async () =>
        internals.playerGrace.has(matchOne.id, userA.id) === true);

    check("B1 the in-memory grace timer is armed",
        internals.playerGrace.has(matchOne.id, userA.id) === true,
        "read from the live grace instance");

    await until("left_at to be persisted", async () =>
        (await leftAt(matchOne.id, userA.id)) !== null);

    check("B2 PRODUCTION wrote left_at for the leaver",
        (await leftAt(matchOne.id, userA.id)) !== null,
        "written by the real disconnect handler, not by this test");

    check("B3 the opponent's left_at is still NULL",
        (await leftAt(matchOne.id, userB.id)) === null);

    check("B4 the match is still PLAYING",
        (await statusOf(matchOne.id)) === "PLAYING");

    check("B5 the leaver is not yet in a terminal state",
        (await playerStatus(cup.id, userA.id)) !== "ELIMINATED");

    check("B6 no money moved on disconnect",
        JSON.stringify(await wallet(userA.id)) ===
        JSON.stringify(snap.walletA) &&
        JSON.stringify(await wallet(userB.id)) ===
        JSON.stringify(snap.walletB));

    check("B7 no ledger row was written on disconnect",
        (await ledgerOf([userA.id, userB.id])) === snap.ledger);

    // ========================================================
    section("D. a FRESH disconnect must NOT be forfeited");
    // ========================================================
    //
    // The restart happens while A still has time to come back.

    {
        const svc = afterRestart();

        const found = await svc.findAbandonedMatches([matchOne.id]);

        check("D1 a fresh disconnect is not a candidate",
            found.length === 0,
            `found ${found.length} - forfeiting here would ` +
            "punish a player inside their grace period");

        await reap(svc, [matchOne.id]);

        check("D2 the match is still PLAYING",
            (await statusOf(matchOne.id)) === "PLAYING");

        check("D3 no winner was persisted",
            (await winnerOf(matchOne.id)) === null);

        check("D4 the player is NOT eliminated",
            (await playerStatus(cup.id, userA.id)) !== "ELIMINATED");

        check("D5 no advancement occurred",
            (await matchesOf(cup.id)).length === snap.matches);

        check("D6 no money moved",
            JSON.stringify(await wallet(userA.id)) ===
            JSON.stringify(snap.walletA) &&
            JSON.stringify(await wallet(userB.id)) ===
            JSON.stringify(snap.walletB));

        check("D7 no ledger row was created",
            (await ledgerOf([userA.id, userB.id])) === snap.ledger);

        check("D8 the escrow is untouched",
            (await escrowOutstanding(cup.id)) === snap.escrow);

        check("D9 no duplicate seat rows",
            (await num(
                `SELECT COUNT(*)::int AS n FROM match_players
                 WHERE match_id = $1`, [matchOne.id])) ===
            snap.seats);
    }

    // ========================================================
    section("E. reconnect before expiry clears candidacy");
    // ========================================================
    //
    // Uses the SECOND semi-final, so the forfeit case below is
    // left untouched.

    {
        const userC = players.find((p) => p.id === twoSeats[0]);
        const userD = players.find((p) => p.id === twoSeats[1]);

        const sc = await connect(userC);
        const sd = await connect(userD);

        await startMatch(matchTwo, sc, sd);

        const wC = await wallet(userC.id);
        const ledgerBefore = await ledgerOf([userC.id, userD.id]);
        const sessionsBefore = internals.poolGames.size;

        sc.disconnect();

        await until("C's grace to arm", async () =>
            internals.playerGrace.has(matchTwo.id, userC.id));

        await until("C's left_at", async () =>
            (await leftAt(matchTwo.id, userC.id)) !== null);

        check("E1 the disconnect armed and persisted",
            internals.playerGrace.has(matchTwo.id, userC.id) &&
            (await leftAt(matchTwo.id, userC.id)) !== null);

        // ---- the real reconnect ----
        const back = await connect(userC);

        await seen(back, "tournament:resubscribed", 1);

        back.emit("pool:syncState", { matchId: matchTwo.id });

        await seen(back, "pool:syncState", 1);

        check("E2 pool:syncState cancelled the grace timer",
            internals.playerGrace.has(matchTwo.id, userC.id)
            === false);

        await until("left_at to be cleared", async () =>
            (await leftAt(matchTwo.id, userC.id)) === null);

        check("E3 PRODUCTION cleared left_at on reconnect",
            (await leftAt(matchTwo.id, userC.id)) === null,
            "cleared by clearPlayerLeft, not by this test");

        // Even a restart far past the grace finds nothing now.
        const svc = afterRestart();

        check("E4 the sweep no longer considers it abandoned",
            (await svc.findAbandonedMatches([matchTwo.id]))
                .length === 0);

        await reap(svc, [matchTwo.id]);

        check("E5 the match is still PLAYING",
            (await statusOf(matchTwo.id)) === "PLAYING");

        check("E6 both players remain authorised",
            (await TournamentService.canPlayMatch(
                matchTwo.id, userC.id)).allowed === true &&
            (await TournamentService.canPlayMatch(
                matchTwo.id, userD.id)).allowed === true);

        check("E7 no advancement occurred",
            (await matchesOf(cup.id)).length === snap.matches);

        check("E8 no money moved and no ledger row appeared",
            JSON.stringify(await wallet(userC.id)) ===
            JSON.stringify(wC) &&
            (await ledgerOf([userC.id, userD.id])) ===
            ledgerBefore);

        check("E9 no duplicate game session",
            internals.poolGames.size === sessionsBefore);

        check("E10 no duplicate seats",
            (await num(
                `SELECT COUNT(*)::int AS n FROM match_players
                 WHERE match_id = $1`, [matchTwo.id])) === 2);
    }

    // ========================================================
    section("F. stale after restart - the forfeit");
    // ========================================================

    {
        // Age the marker PRODUCTION wrote. Only the timestamp is
        // simulated; who decides is untouched.
        await backdate(matchOne.id, userA.id, graceMs + 30_000);

        required("F0 the backdate applied to a real marker",
            (await leftAt(matchOne.id, userA.id)) !== null);

        const svc = afterRestart();

        const found = await svc.findAbandonedMatches([matchOne.id]);

        check("F1 a stale disconnect IS discovered after restart",
            found.includes(matchOne.id),
            "if this is empty the match is stranded forever");

        await reap(svc, [matchOne.id]);

        await until("the match to finish", async () =>
            (await statusOf(matchOne.id)) === "FINISHED");

        check("F2 the match does NOT remain PLAYING indefinitely",
            (await statusOf(matchOne.id)) === "FINISHED");

        check("F3 the PRESENT player won - server-derived",
            (await winnerOf(matchOne.id)) === userB.id,
            "the winner is the seat that did not abandon; no " +
            "caller supplied it");

        check("F4 the absent player did NOT win",
            (await winnerOf(matchOne.id)) !== userA.id);

        await until("the bracket to advance", async () =>
            (await playerStatus(cup.id, userA.id)) === "ELIMINATED");

        check("F5 the abandoning player is ELIMINATED",
            (await playerStatus(cup.id, userA.id)) === "ELIMINATED");

        check("F6 the winner is not eliminated",
            (await playerStatus(cup.id, userB.id)) !== "ELIMINATED");

        check("F7 an eliminated player cannot play the node",
            (await TournamentService.canPlayMatch(
                matchOne.id, userA.id)).allowed === false);

        // The final needs BOTH semis; matchTwo is still PLAYING.
        check("F8 the final is NOT created prematurely",
            (await matchesOf(cup.id))
                .filter((m) => m.tournament_match_id
                    .startsWith("r2")).length === 0,
            "one resolved semi-final is not a complete final");

        check("F9 the tournament is not blocked",
            (await one(
                `SELECT status FROM tournaments WHERE id = $1`,
                [cup.id])).status === "IN_PROGRESS");
    }

    // ========================================================
    section("G/J. money and tournament-specific integrity");
    // ========================================================

    const afterForfeit = {
        walletA: await wallet(userA.id),
        walletB: await wallet(userB.id),
        ledger: await ledgerOf([userA.id, userB.id]),
        escrow: await escrowOutstanding(cup.id),
        matches: (await matchesOf(cup.id)).length
    };

    check("G1 a bracket forfeit paid NO MATCH_WIN",
        (await typeCount("MATCH_WIN", matchOne.id)) === 0,
        "a tournament match is not an ordinary paid match");

    check("G2 no prize was paid before finalisation",
        (await typeCount("TOURNAMENT_PRIZE", cup.id)) === 0);

    check("G3 the entry escrow is still fully locked",
        afterForfeit.escrow === POOL,
        `${POOL} -> ${afterForfeit.escrow} - the pool is released ` +
        "at finalisation, not at a bracket forfeit");

    check("G4 no second entry fee was charged",
        (await typeCount("TOURNAMENT_ENTRY", cup.id)) === SEATS);

    check("G5 both stakes are still locked, unchanged",
        afterForfeit.walletA.locked === snap.walletA.locked &&
        afterForfeit.walletB.locked === snap.walletB.locked,
        `A ${snap.walletA.locked}->${afterForfeit.walletA.locked}`);

    check("G6 available balances did not move",
        afterForfeit.walletA.available ===
        snap.walletA.available &&
        afterForfeit.walletB.available ===
        snap.walletB.available);

    check("J1 the tournament linkage survived the forfeit",
        (await one(
            `SELECT tournament_id, tournament_match_id
             FROM matches WHERE id = $1`, [matchOne.id]))
            .tournament_id === cup.id);

    check("J2 the bracket node id is preserved",
        (await one(
            `SELECT tournament_match_id FROM matches WHERE id = $1`,
            [matchOne.id])).tournament_match_id ===
        matchOne.tournament_match_id);

    check("J3 bracket matches still cost 0",
        (await matchesOf(cup.id))
            .every((m) => Number(m.entry_fee) === 0));

    check("J4 no escrow was created for the bracket match",
        (await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE match_id = $1`, [matchOne.id])) === 0);

    // ========================================================
    section("H. repeated restarts settle exactly once");
    // ========================================================

    {
        for (let restart = 0; restart < 3; restart += 1) {
            await reap(afterRestart(), [matchOne.id]);
        }

        await quiet();

        check("H1 wallets are unchanged after three more restarts",
            JSON.stringify(await wallet(userA.id)) ===
            JSON.stringify(afterForfeit.walletA) &&
            JSON.stringify(await wallet(userB.id)) ===
            JSON.stringify(afterForfeit.walletB));

        check("H2 no duplicate ledger rows",
            (await ledgerOf([userA.id, userB.id])) ===
            afterForfeit.ledger);

        check("H3 no duplicate match rows",
            (await matchesOf(cup.id)).length ===
            afterForfeit.matches);

        check("H4 no duplicate seat rows",
            (await num(
                `SELECT COUNT(*)::int AS n FROM match_players
                 WHERE match_id = $1`, [matchOne.id])) ===
            snap.seats && snap.seats === 2);

        check("H5 exactly one winner is persisted",
            (await winnerOf(matchOne.id)) === userB.id);

        check("H6 the escrow is still exactly the pool",
            (await escrowOutstanding(cup.id)) === POOL);

        check("H7 no duplicate prize row exists",
            (await num(
                `SELECT COUNT(*)::int AS n FROM (
                     SELECT user_id FROM wallet_transactions
                     WHERE type = 'TOURNAMENT_PRIZE'
                     AND reference_id = $1
                     GROUP BY user_id HAVING COUNT(*) > 1
                 ) d`, [cup.id])) === 0);

        check("H8 the loser is eliminated exactly once",
            (await playerStatus(cup.id, userA.id)) === "ELIMINATED");
    }

    // ========================================================
    section("I. a FINISHED match is never re-swept");
    // ========================================================

    {
        await db.query(
            `UPDATE match_players
             SET left_at = NOW() - ($2::bigint *
                 INTERVAL '1 millisecond')
             WHERE match_id = $1 AND left_at IS NOT NULL`,
            [matchOne.id, graceMs + 600_000]);

        const svc = afterRestart();

        check("I1 a FINISHED match is not a candidate",
            (await svc.findAbandonedMatches([matchOne.id]))
                .length === 0,
            "the discovery query requires status = 'PLAYING'");

        const w = await wallet(userB.id);

        await reap(svc, [matchOne.id]);

        check("I2 sweeping it again moves nothing",
            JSON.stringify(await wallet(userB.id)) ===
            JSON.stringify(w));

        check("I3 the winner is unchanged",
            (await winnerOf(matchOne.id)) === userB.id);

        check("I4 the escrow is unchanged",
            (await escrowOutstanding(cup.id)) === POOL);
    }

    // ========================================================
    section("K. the run stayed on the disposable scratch database");
    // ========================================================

    {
        // CP534T: was a production row-count census. Production
        // is another server now; this proves where the run was.
        const proof = await scratchConnectionProof(db, scratch);

        check("K3 the run stayed on the disposable scratch database",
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

    // Phase 3 teardown order: close, probe, then drop.

    if (harness) {
        await harness.close({ closePool: true }).catch(() => {});
    }

    if (db) {
        await db.end().catch(() => {});
    }

    if (appPool && !appPool.ended && !appPool.ending) {
        await appPool.end().catch(() => {});
    }

    const appPoolClosed = Boolean(
        appPool && (appPool.ended || appPool.ending));

    let lingering = null;

    // ---- CP180.5a.1: THE PROBE NAMES THE OWNER ----
    //
    // This counted. A count says a connection survived; it cannot
    // say WHOSE, and without that the only way to investigate is
    // to guess. The historical suspicion was an unawaited
    // disconnect write, but performShutdown now drains
    // inFlightPresenceWrites explicitly BEFORE pgPool.end()
    // precisely because closing the sockets is what fires those
    // handlers - so the old explanation no longer fits the code,
    // and a new one should not be assumed either.
    //
    // Selecting the identifying columns instead. K5's assertion is
    // unchanged: still exact zero attached backends. The only
    // difference from a bare count is that a failure now arrives
    // with the backend's pid, its state, when it started and - most
    // usefully - the last statement it ran, which identifies the
    // owner without a second run.
    //
    // Step322 (22 Dec 2026): the single immediate probe became a
    // bounded poll (100 ms interval, 5 s deadline, same probe
    // connection). Why: pg-pool's end() resolves when idle-client
    // teardown has been INITIATED, not when the sockets have closed
    // or the Postgres backends have exited (_remove filters the
    // client out synchronously, then calls client.end()
    // asynchronously; the end callback fires at zero clients). A
    // backend still processing its Terminate therefore appeared in
    // pg_stat_activity at the probe instant under full-suite load
    // (run128: 1 attached, K4/K6 green; Step321: 5/5 isolated
    // re-runs green). This does not mask a real leak: the poll
    // still FAILS unless the count reaches exact zero within the
    // deadline, a checked-out client blocks pool.end() until
    // release, and a leaked idle client cannot vanish inside the
    // window - the app pool sets no idleTimeoutMillis, so pg's
    // 10 s default exceeds the 5 s deadline. A probe error still
    // fails immediately, exactly as before.
    //
    // state and query are the two that matter. An 'idle' backend
    // whose last query is a presence UPDATE is a write that
    // outlived the drain; an 'active' one is a query still in
    // flight; and a backend with no query at all was opened and
    // never used, which points at a pool rather than a call path.
    let detail = "";

    // CP534T: this probe used to ride on the production census pool.
    // pg_stat_activity is server-wide, so the same question is asked
    // from the DISPOSABLE server's maintenance database instead - a
    // connection that is not itself attached to the scratch database.
    const probe = new pg.Client({
        ...disposableConnection(),
        database: "postgres",
        connectionTimeoutMillis: 5000
    });

    let probeAttempts = 0;
    let probeWaitedMs = 0;
    let firstDetail = "";

    try {

        await probe.connect();

        const probeStarted = Date.now();
        const probeDeadlineMs = 5000;

        for (;;) {

            probeAttempts += 1;

            const r = await probe.query(
                `SELECT pid,
                        state,
                        application_name,
                        backend_start,
                        state_change,
                        LEFT(COALESCE(query, ''), 120) AS last_query
                 FROM pg_stat_activity
                 WHERE datname = $1
                 ORDER BY backend_start`,
                [scratch]
            );

            lingering = r.rows.length;

            detail = JSON.stringify(r.rows.map((row) => ({
                pid: row.pid,
                state: row.state,
                app: row.application_name,
                started: String(row.backend_start),
                changed: String(row.state_change),
                lastQuery: String(row.last_query).replace(/\s+/g, " ")
            })));

            if (lingering === 0) {
                break;
            }

            if (!firstDetail) {
                firstDetail = detail;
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

    check("K4 the application pool was closed before the drop",
        appPoolClosed === true);

    check("K5 no connection to the scratch database lingers",
        lingering === 0,
        lingering === null
            ? "could not probe pg_stat_activity"
            : `${lingering} still attached after ` +
              `${probeAttempts} probe(s) over ${probeWaitedMs} ms: ` +
              `${detail}` +
              (firstDetail && firstDetail !== detail
                  ? ` (first probe: ${firstDetail})`
                  : ""));

    try {

        const scratchCleanup = await cleanupScratchDatabase(scratch);

        check("K6 the scratch database was dropped",
            scratchCleanup.dropped);

    } catch (error) {

        check("K6 the scratch database was dropped", false,
            `${error.message} - drop by hand: ` +
            `DROP DATABASE "${scratch}";`);

    }

    console.log(`\n  scratch: ${scratch}`);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
