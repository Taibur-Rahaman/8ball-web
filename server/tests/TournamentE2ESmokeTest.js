// ============================================================
// TOURNAMENT END TO END - REAL SERVER, REAL SOCKETS, REAL MONEY
// ============================================================
//
// The whole lifecycle, through the production path and nothing
// else:
//
//   register (HTTP, real JWT)
//     -> tournament FULL
//     -> AUTOMATIC start from the route
//     -> real bracket, real bracket matches
//     -> both players ready over a real socket
//     -> paidGame:started OBSERVED on both clients
//     -> the existing game-over/settlement funnel
//     -> tournament advancement
//     -> the final
//     -> finalisation
//     -> exactly ONE TOURNAMENT_PRIZE ledger row per placing
//     -> clean teardown
//
// ---- NOTHING IS MOCKED ----
// Real server.js on an ephemeral port. Real socket.io-client.
// Real JWTs from AuthService. Real TournamentService,
// MatchService, MatchSettlementService, EscrowService. Real
// PostgreSQL. The only test-only accessor used is
// __testInternals().settlePaidMatch - which is not a mock but THE
// production funnel: it is the same function the socket
// game-over handler, the forfeit path and the disconnect grace
// timer all call. Calling it is how a game ends in production.
//
// ---- WHY FOUR PLAYERS AND NOT TWO ----
// The brief asked for a two-seat tournament. TournamentService
// refuses one: ALLOWED_SIZES is [4, 8, 16] and create() throws on
// anything else. That is a deliberate product constraint with a
// money consequence - a two-player bracket would still pay two
// placings, so the loser of a heads-up match would be refunded
// most of their own entry fee - so it is NOT something to change
// for a test's convenience. Assertion A0 pins the refusal so the
// constraint is documented rather than worked around.
//
// Four is the smallest ALLOWED bracket, and it is the better
// test anyway: it has two rounds, so it exercises advancement
// between them, and the champion's prize (7,200,000 out of four
// 2,000,000 escrows, less the 10% platform fee) SPANS FOUR
// ESCROW SEGMENTS - which is precisely the shape that produced
// the Phase 6F ledger bug.
//
// (Note, 2026-12-13: the brief's old "a two-player bracket
// would still pay two placings" rationale predates the
// 2026-12-06 winner-takes-all decision - a two-player bracket
// would now pay one placing. The ALLOWED_SIZES constraint
// itself is unchanged and still pinned by A0.)
//
// ---- DATABASE SAFETY ----
// The order below is the safety property, not a style choice:
//
//   1. (CP534T: the read-only census of the configured database
//      that stood here is gone - it connected to production with
//      the application's credentials; H2 now proves the run
//      stayed on the disposable scratch database instead)
//   2. create + migrate a scratch database
//   3. point process.env.DB_NAME at it
//   4. ONLY THEN import anything from the application
//
// config/database.js builds its Pool once, at load, from
// DB_NAME. A static import of any service would bind this
// process to the configured database permanently - that is
// exactly the bug that broke TournamentPlayabilityTest. Every
// application import here is dynamic and every one of them is
// below the redirect.
//
// Run: node server/tests/TournamentE2ESmokeTest.js

import "dotenv/config";
import pg from "pg";
import { io as ioClient } from "socket.io-client";

import { moneyKeys } from "./support/moneyKeys.js";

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
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

/**
 * A setup step that MUST have worked.
 *
 * Every fixture operation goes through this, so a broken setup
 * names the operation that broke instead of surfacing three
 * steps later as `undefined.id`. That is the lesson from the
 * TournamentPlayabilityTest failure.
 */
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

// ---- 2026-12-13 re-baseline (decided 2026-12-06, Javed) ----
// The platform keeps 10% of every settled pool
// (shared/constants/PlatformFee.js: PLATFORM_FEE_BPS = 1000) and
// the champion takes the WHOLE net pool - winner takes all
// (src/tournament/TournamentPrizes.js: PRIZE_SHARES_BPS =
// [10000]). The old pins below asserted the pre-Dec-6 split:
// 70/20 renormalised to 7778/2222 bps of the FULL pool, no fee.
// Hardcoded rather than imported: asking the module under test
// what it expects would assert nothing.
const PLATFORM_FEE = 800000;
const NET_POOL = POOL - PLATFORM_FEE;
const CHAMPION_PRIZE = 7_200_000;
const RUNNER_UP_PRIZE = 0;

console.log("\nTOURNAMENT END TO END\n");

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
        "  the tournament being playable is supported by this.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch     : ${scratch}`);
console.log(`  configured  : ${productionName} (REFUSED)\n`);

await createScratchDatabase(scratch);

let harness = null;
let db = null;
let internals = null;
const sockets = [];

try {

    await migrateScratchDatabase(scratch);

    // ---- THE REDIRECT, then and only then the imports ----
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
        const appPool =
            (await import("../config/database.js")).default;

        const where = await appPool.query(
            "SELECT current_database() AS db");

        required("D0 the APPLICATION pool is on the scratch db",
            where.rows[0].db === scratch,
            `${where.rows[0].db} - if this says ` +
            `"${productionName}" the redirect came too late`);

        required("D0a and it is NOT the configured database",
            where.rows[0].db !== productionName,
            `${where.rows[0].db} vs ${productionName}`);

        const mine = await db.query(
            "SELECT current_database() AS db");

        required("D0b the test pool is on the SAME scratch db",
            mine.rows[0].db === scratch, mine.rows[0].db);
    }

    harness = await serverModule.startServer({
        port: 0, startSweeps: false
    });

    internals = serverModule.__testInternals();

    required("D0c a real server is listening on an ephemeral port",
        harness.port > 0 && harness.port !== 3000,
        String(harness.port));

    const BASE = `http://127.0.0.1:${harness.port}`;

    // --------------------------------------------------------
    // helpers
    // --------------------------------------------------------

    const stamp = Date.now() % 1000000;

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const username = `e2e_${stamp}_${seq}`;

        const r = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [username, `${username}@test.invalid`]);

        const id = r.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, START_BALANCE]);

        return { id, username };

    }

    const token = (u) => AuthService._signAccessToken({
        id: u.id, username: u.username
    });

    /** A real client that COUNTS every event it ever receives. */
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

    const ledgerRows = (userId, type, ref) => num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE user_id = $1 AND type = $2 AND reference_id = $3`,
        [userId, type, ref]);

    const matchesOf = async (tid) => (await db.query(
        `SELECT id, tournament_match_id, entry_fee, status,
                winner_id
         FROM matches WHERE tournament_id = $1
         ORDER BY tournament_match_id`, [tid])).rows;

    const seatsOf = async (matchId) => (await db.query(
        `SELECT user_id FROM match_players
         WHERE match_id = $1 ORDER BY seat_number`,
        [matchId])).rows.map((r) => r.user_id);

    /** Registration through the REAL HTTP route, with a real JWT. */
    const registerOverHttp = async (tournamentId, user) => {

        const response = await fetch(
            `${BASE}/api/tournaments/${tournamentId}/register`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token(user)}`
                }
            });

        return {
            status: response.status,
            body: await response.json().catch(() => null)
        };

    };

    // ========================================================
    section("A. registration collects real money over HTTP");
    // ========================================================

    // The constraint the brief collided with, pinned rather than
    // worked around. See the file header.
    let twoSeatError = null;

    try {

        await TournamentService.create({
            name: "Two Seat Cup",
            entryFeeUnits: ENTRY_FEE,
            maxPlayers: 2
        });

    } catch (error) {

        twoSeatError = error.message;

    }

    check("A0 a two-seat tournament is refused by the service",
        twoSeatError !== null &&
        /Bracket size must be one of/.test(twoSeatError),
        String(twoSeatError));

    const cup = await TournamentService.create({
        name: `E2E Cup ${stamp}`,
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: SEATS
    });

    required("A1 the tournament was created",
        Boolean(cup && cup.id), JSON.stringify(cup));

    check("A2 it opens in REGISTRATION at the requested fee",
        cup.status === "REGISTRATION" &&
        cup.entryFeeUnits === ENTRY_FEE,
        `${cup.status} / ${cup.entryFeeUnits}`);

    const players = [];

    for (let i = 0; i < SEATS; i += 1) {
        players.push(await makeUser());
    }

    required("A3 four funded players exist",
        players.length === SEATS);

    // Sockets connect BEFORE registration, so the auto-start
    // broadcast is observable rather than missed.
    const clients = [];

    for (const p of players) {
        clients.push(await connect(p));
    }

    required("A4 all four clients are connected",
        clients.every((c) => c.connected), "socket handshake");

    const responses = [];

    for (let i = 0; i < SEATS; i += 1) {

        const before = await wallet(players[i].id);

        const res = await registerOverHttp(cup.id, players[i]);

        responses.push(res);

        required(`A5.${i + 1} player ${i + 1} registered over HTTP`,
            res.status === 200 && res.body &&
            res.body.success === true,
            `${res.status} ${JSON.stringify(res.body)}`);

        const after = await wallet(players[i].id);

        check(`A6.${i + 1} debited EXACTLY the entry fee`,
            before.available - after.available === ENTRY_FEE,
            `${before.available} -> ${after.available}`);

        check(`A7.${i + 1} locked EXACTLY the entry fee`,
            after.locked - before.locked === ENTRY_FEE,
            `${before.locked} -> ${after.locked}`);

        check(`A8.${i + 1} exactly one entry ledger row`,
            await ledgerRows(
                players[i].id, "TOURNAMENT_ENTRY", cup.id) === 1);

        // Each registrant subscribes, as the browser client does
        // after a successful join.
        clients[i].emit("tournament:subscribe",
            { tournamentId: cup.id });

        await seen(clients[i], "tournament:subscribed", 1);

        check(`A9.${i + 1} the server admitted them to the room`,
            clients[i].seen["tournament:subscribed"][0]
                .subscribed === true,
            JSON.stringify(
                clients[i].seen["tournament:subscribed"][0]));

    }

    check("A10 exactly two tournament_players per seat filled",
        await num(
            `SELECT COUNT(*)::int AS n FROM tournament_players
             WHERE tournament_id = $1`, [cup.id]) === SEATS);

    check("A11 exactly four escrows exist",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1`, [cup.id]) === SEATS);

    check("A12 every escrow equals the entry fee",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND amount <> $2`,
            [cup.id, ENTRY_FEE]) === 0);

    check("A13 every escrow is LOCKED and unreleased",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1
             AND (status <> 'LOCKED' OR released_amount <> 0)`,
            [cup.id]) === 0);

    check("A14 no tournament escrow carries a match id",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND match_id IS NOT NULL`,
            [cup.id]) === 0);

    const filled = await TournamentService.getTournament(cup.id);

    check("A15 the prize pool equals four entry fees",
        filled.prizePoolUnits === POOL,
        `${filled.prizePoolUnits} vs ${POOL}`);

    // ========================================================
    section("B. the route started it automatically");
    // ========================================================

    // The route started it. Nothing in this test called start()
    // before this point.
    check("B1 the FOURTH registration reported an auto-start",
        responses[SEATS - 1].body.autoStarted === true,
        JSON.stringify(responses[SEATS - 1].body.autoStarted));

    check("B1a no EARLIER registration started anything",
        responses.slice(0, SEATS - 1).every(
            (r) => r.body.autoStarted === false),
        JSON.stringify(
            responses.map((r) => r.body.autoStarted)));

    check("B1b the route returned the post-start tournament",
        responses[SEATS - 1].body.tournament.status ===
        "IN_PROGRESS",
        responses[SEATS - 1].body.tournament.status);

    // A duplicate registration into a running tournament.
    const duplicate = await registerOverHttp(cup.id, players[0]);

    check("B1c registering again is refused",
        duplicate.status === 409 &&
        duplicate.body.success === false,
        `${duplicate.status} ${JSON.stringify(duplicate.body)}`);

    check("B1d and charged nobody a second time",
        await ledgerRows(
            players[0].id, "TOURNAMENT_ENTRY", cup.id) === 1);

    check("B2 the tournament is IN_PROGRESS, not FULL",
        filled.status === "IN_PROGRESS", filled.status);

    const bracketRow = await one(
        `SELECT bracket FROM tournaments WHERE id = $1`,
        [cup.id]);

    required("B3 a bracket was persisted",
        bracketRow.bracket !== null, "start() never ran");

    const bracket = typeof bracketRow.bracket === "string"
        ? JSON.parse(bracketRow.bracket)
        : bracketRow.bracket;

    check("B4 the bracket is a real 4-seat, 2-round draw",
        bracket.size === SEATS && bracket.rounds === 2 &&
        bracket.matches.length === 3,
        JSON.stringify({
            size: bracket.size, rounds: bracket.rounds,
            nodes: bracket.matches.length
        }));

    let bracketMatches = await matchesOf(cup.id);

    required("B5 exactly two first-round matches exist",
        bracketMatches.length === 2,
        `${bracketMatches.length} match(es)`);

    check("B6 every bracket match has entry_fee = 0",
        bracketMatches.every((m) => Number(m.entry_fee) === 0));

    check("B7 no bracket match holds an escrow",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [cup.id]) === 0);

    check("B8 each first-round match seats exactly two players",
        await num(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE match_id = ANY($1)`,
            [bracketMatches.map((m) => m.id)]) === 4);

    const registeredIds = players.map((p) => p.id).sort();

    const seatedIds = (await db.query(
        `SELECT DISTINCT user_id FROM match_players
         WHERE match_id = ANY($1) ORDER BY user_id`,
        [bracketMatches.map((m) => m.id)]))
        .rows.map((r) => r.user_id).sort();

    check("B9 the seats belong to the registered players",
        JSON.stringify(seatedIds) ===
        JSON.stringify([...registeredIds].sort()),
        JSON.stringify(seatedIds));

    // The auto-start broadcast reached the room.
    //
    // ---- WHY ONLY THREE OF THE FOUR ----
    // Subscription requires a tournament_players row, so a
    // player can only join the room AFTER registering. The
    // fourth registration is the one that fills the last seat
    // and starts the tournament, so the broadcast goes out while
    // that player is still mid-request and not yet in the room.
    //
    // That is correct production behaviour, not a gap: the
    // fourth player learns from their own HTTP response, which
    // carries autoStarted and the started tournament (B1/B1b),
    // and the browser client re-reads state on registering
    // anyway. Asserted as three rather than four so the
    // behaviour is documented instead of quietly tolerated.
    await seen(clients[0], "tournament:started", 1);

    check("B10 the already-subscribed players got the broadcast",
        clients.slice(0, SEATS - 1).every(
            (c) => c.seen["tournament:started"].length >= 1),
        clients.map(
            (c) => c.seen["tournament:started"].length).join("/"));

    check("B10a exactly one broadcast each, not a storm",
        clients.slice(0, SEATS - 1).every(
            (c) => c.seen["tournament:started"].length === 1),
        clients.map(
            (c) => c.seen["tournament:started"].length).join("/"));

    check("B10b the last registrant learned from its own response",
        responses[SEATS - 1].body.tournament.status ===
        "IN_PROGRESS");

    check("B11 it named the two first-round matches",
        clients[0].seen["tournament:started"][0]
            .matches.length === 2);

    // Keys, not a substring search over the serialized payload.
    // A UUID is hex, "fee" is spellable in hex, and this event
    // carries seven UUIDs - so the old form failed ~3% of runs
    // on an id like "...044acfee2246". See support/moneyKeys.js.
    check("B12 and carried no money field",
        moneyKeys(
            clients[0].seen["tournament:started"][0]).length === 0,
        JSON.stringify(moneyKeys(
            clients[0].seen["tournament:started"][0])));

    // ---- idempotency ----
    const restart = await TournamentService.start(cup.id);

    check("B13 a second start is idempotent",
        restart.success === true &&
        restart.alreadyStarted === true);

    check("B14 and created no second bracket node",
        (await matchesOf(cup.id)).length === 2);

    check("B15 no duplicate tournament_match_id exists",
        await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT tournament_match_id FROM matches
                 WHERE tournament_id = $1
                 GROUP BY tournament_match_id HAVING COUNT(*) > 1
             ) AS dupes`, [cup.id]) === 0);

    check("B16 and charged nobody again",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_ENTRY' AND reference_id = $1`,
            [cup.id]) === SEATS);

    // ========================================================
    section("C. both players ready -> paidGame:started");
    // ========================================================

    const semiOne = bracketMatches[0];

    const semiOneSeats = await seatsOf(semiOne.id);

    required("C1 the first semi-final has two persisted seats",
        semiOneSeats.length === 2, String(semiOneSeats.length));

    const clientFor = (userId) =>
        clients.find((c) => c.user.id === userId);

    const sa = clientFor(semiOneSeats[0]);
    const sb = clientFor(semiOneSeats[1]);

    required("C2 both seats map to connected clients",
        Boolean(sa && sb));

    // ---- a NON-PARTICIPANT cannot ready this match ----
    const outsider = await makeUser();
    const outsiderClient = await connect(outsider);

    outsiderClient.emit("paidMatch:ready", { matchId: semiOne.id });

    await seen(outsiderClient, "paidMatch:error", 1);

    check("C3 a non-participant is REFUSED by the bracket",
        outsiderClient.seen["paidMatch:error"][0].error ===
        "NOT_YOUR_MATCH",
        JSON.stringify(outsiderClient.seen["paidMatch:error"][0]));

    check("C4 and started nothing",
        outsiderClient.seen["paidGame:started"].length === 0 &&
        sa.seen["paidGame:started"].length === 0);

    check("C5 the match is still WAITING",
        (await one(`SELECT status FROM matches WHERE id = $1`,
            [semiOne.id])).status === "WAITING");

    // ---- the first legitimate player ----
    sa.emit("paidMatch:ready", { matchId: semiOne.id });

    await seen(sa, "paidMatch:update", 1);

    check("C6 the first participant is accepted",
        sa.seen["paidMatch:update"][0].allPlayersReady === false,
        JSON.stringify(sa.seen["paidMatch:update"][0]));

    await quiet();

    check("C7 one ready does NOT start the game",
        sa.seen["paidGame:started"].length === 0);

    // ---- the second, and THE MOMENT THAT WAS BROKEN ----
    //
    // With PLAYERS_PER_MODE.TOURNAMENT at 8 this never fired:
    // allPlayersReady stayed false forever and the bracket match
    // sat in WAITING for good.
    sb.emit("paidMatch:ready", { matchId: semiOne.id });

    await seen(sa, "paidGame:started", 1);
    await seen(sb, "paidGame:started", 1);

    check("C8 paidGame:started was OBSERVED by both players",
        sa.seen["paidGame:started"].length >= 1 &&
        sb.seen["paidGame:started"].length >= 1,
        `${sa.seen["paidGame:started"].length}/` +
        `${sb.seen["paidGame:started"].length}`);

    check("C9 exactly ONE each",
        sa.seen["paidGame:started"].length === 1 &&
        sb.seen["paidGame:started"].length === 1);

    check("C10 it names the bracket match",
        sa.seen["paidGame:started"][0].matchId === semiOne.id &&
        sb.seen["paidGame:started"][0].matchId === semiOne.id);

    check("C11 no tournament-specific gameplay event was invented",
        sa.seen["tournament:matchReady"].length === 0,
        "round one arrives on tournament:started; the GAME " +
        "starts on the existing paidGame:started");

    check("C12 the match row is PLAYING",
        (await one(`SELECT status FROM matches WHERE id = $1`,
            [semiOne.id])).status === "PLAYING");

    check("C13 the server holds a live game session for it",
        internals.poolGames.has(semiOne.id) ||
        internals.paidGameSessions.has(semiOne.id),
        "the existing 8-ball session, not a tournament one");

    check("C14 no money moved to start a bracket match",
        (await wallet(semiOneSeats[0])).available ===
        START_BALANCE - ENTRY_FEE &&
        (await wallet(semiOneSeats[1])).available ===
        START_BALANCE - ENTRY_FEE);

    // ========================================================
    section("D. game over routes through the existing funnel");
    // ========================================================

    const semiOneWinner = semiOneSeats[0];
    const semiOneLoser = semiOneSeats[1];

    // settlePaidMatch is THE funnel - the same function the
    // socket game-over handler, the forfeit path and the
    // disconnect grace timer all call. Not a mock; the
    // production entry point.
    await internals.settlePaidMatch(semiOne.id, semiOneWinner);

    await seen(sa, "pool:gameOver", 1);
    await seen(sb, "pool:gameOver", 1);

    const over = sa.seen["pool:gameOver"][0];

    check("D1 both players received pool:gameOver",
        sa.seen["pool:gameOver"].length >= 1 &&
        sb.seen["pool:gameOver"].length >= 1);

    check("D2 it routed down the TOURNAMENT branch",
        over.status === "TOURNAMENT_ADVANCE", String(over.status));

    check("D3 it reports no pot for a bracket match",
        over.totalPot === 0 && over.winnerStake === 0);

    check("D4 it names the tournament",
        over.tournamentId === cup.id);

    check("D5 the winner is persisted on the match row",
        (await one(
            `SELECT winner_id, status FROM matches WHERE id = $1`,
            [semiOne.id])).winner_id === semiOneWinner);

    check("D6 the match is FINISHED",
        (await one(`SELECT status FROM matches WHERE id = $1`,
            [semiOne.id])).status === "FINISHED");

    await until("the loser to be eliminated", async () =>
        (await one(
            `SELECT status FROM tournament_players
             WHERE tournament_id = $1 AND user_id = $2`,
            [cup.id, semiOneLoser])).status === "ELIMINATED");

    check("D7 the loser is ELIMINATED by advancement",
        (await one(
            `SELECT status FROM tournament_players
             WHERE tournament_id = $1 AND user_id = $2`,
            [cup.id, semiOneLoser])).status === "ELIMINATED");

    check("D8 no MATCH_WIN was paid for a bracket match",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'MATCH_WIN' AND reference_id = $1`,
            [semiOne.id]) === 0);

    check("D9 no prize was paid before the tournament ended",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE' AND reference_id = $1`,
            [cup.id]) === 0);

    check("D10 the whole pool is still escrowed",
        await num(
            `SELECT COALESCE(
                 SUM(amount - released_amount), 0)::bigint AS n
             FROM escrows WHERE tournament_id = $1`,
            [cup.id]) === POOL);

    check("D11 the tournament did NOT enter ordinary matchmaking",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id IS NULL
             AND id IN (
                 SELECT match_id FROM match_players
                 WHERE user_id = ANY($1))`,
            [players.map((p) => p.id)]) === 0);

    check("D12 the eliminated player cannot ready anything else",
        (await TournamentService.canPlayMatch(
            bracketMatches[1].id, semiOneLoser)).allowed === false);

    // ---- the second semi-final: SIMULTANEOUS ready ----
    //
    // Semi one deliberately serialises its two readies - it waits
    // for the first player's paidMatch:update, and pauses, before
    // the second emits. That sequencing accidentally hid a real
    // race for a long time.
    //
    // This one does NOT sequence them. Both readies go out in the
    // same event-loop turn, with no await between, which is what
    // two humans pressing PLAY at the same moment actually looks
    // like. The handler yields at an await before it can act, so
    // both requests are in flight together.
    //
    // That is what caught the bug: socket.join() used to run
    // AFTER that await, so whichever handler resumed first joined,
    // saw allPlayersReady and emitted paidGame:started to the
    // room - while the other socket had not joined yet and never
    // received it. The server logged PAID GAME STARTED and one
    // player sat waiting at a match that had already begun.
    //
    // Keep these two emits adjacent. An await between them
    // restores the serialisation and the regression stops testing
    // anything.
    const semiTwo = bracketMatches[1];

    const semiTwoSeats = await seatsOf(semiTwo.id);

    const ta = clientFor(semiTwoSeats[0]);
    const tb = clientFor(semiTwoSeats[1]);

    const walletsBeforeStart = {
        a: await wallet(semiTwoSeats[0]),
        b: await wallet(semiTwoSeats[1])
    };

    const ledgerBeforeStart = await num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE user_id = ANY($1)`,
        [semiTwoSeats]);

    ta.emit("paidMatch:ready", { matchId: semiTwo.id });
    tb.emit("paidMatch:ready", { matchId: semiTwo.id });

    await seen(ta, "paidGame:started", 1);
    await seen(tb, "paidGame:started", 1);

    check("D13 the second semi-final also started for real",
        ta.seen["paidGame:started"].length === 1 &&
        tb.seen["paidGame:started"].length === 1);

    // BOTH sides, from ONE room emit. This is the assertion the
    // race broke: the loser of the interleaving got zero.
    check("D13a simultaneous readies BOTH receive the start",
        ta.seen["paidGame:started"].length === 1 &&
        tb.seen["paidGame:started"].length === 1,
        `ta=${ta.seen["paidGame:started"].length} ` +
        `tb=${tb.seen["paidGame:started"].length} - a zero here ` +
        "means that socket was not in the room when the server " +
        "emitted");

    check("D13b the event names the right match, for both",
        ta.seen["paidGame:started"][0].matchId === semiTwo.id &&
        tb.seen["paidGame:started"][0].matchId === semiTwo.id,
        JSON.stringify([
            ta.seen["paidGame:started"][0].matchId,
            tb.seen["paidGame:started"][0].matchId
        ]));

    // A double join, or a second emit, would show up here.
    await quiet();

    check("D13c exactly ONE start event each - no duplicate",
        ta.seen["paidGame:started"].length === 1 &&
        tb.seen["paidGame:started"].length === 1,
        `after settle: ta=${ta.seen["paidGame:started"].length} ` +
        `tb=${tb.seen["paidGame:started"].length}`);

    check("D13d the match is PLAYING",
        (await one(`SELECT status FROM matches WHERE id = $1`,
            [semiTwo.id])).status === "PLAYING");

    check("D13e exactly one game session exists for it",
        internals.poolGames.has(semiTwo.id) &&
        [...internals.poolGames.keys()]
            .filter((k) => k === semiTwo.id).length === 1);

    // Starting a BRACKET match moves no money - the stake was
    // taken at registration.
    const walletsAfterStart = {
        a: await wallet(semiTwoSeats[0]),
        b: await wallet(semiTwoSeats[1])
    };

    check("D13f starting the bracket match moved NO money",
        JSON.stringify(walletsAfterStart) ===
        JSON.stringify(walletsBeforeStart),
        `${JSON.stringify(walletsBeforeStart)} -> ` +
        JSON.stringify(walletsAfterStart));

    check("D13g and wrote no ledger row",
        (await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = ANY($1)`,
            [semiTwoSeats])) === ledgerBeforeStart);

    await internals.settlePaidMatch(semiTwo.id, semiTwoSeats[0]);

    await until("the final to be created",
        async () => (await matchesOf(cup.id)).length === 3);

    bracketMatches = await matchesOf(cup.id);

    check("D14 advancement created exactly one final",
        bracketMatches.length === 3, String(bracketMatches.length));

    const finalMatch = bracketMatches.find(
        (m) => m.tournament_match_id === "r2m0");

    required("D15 the final exists and is free",
        Boolean(finalMatch) && Number(finalMatch.entry_fee) === 0);

    await seen(
        clientFor(semiOneWinner), "tournament:matchReady", 1);

    check("D16 the finalists were told their match is ready",
        clientFor(semiOneWinner)
            .seen["tournament:matchReady"].length >= 1 &&
        clientFor(semiTwoSeats[0])
            .seen["tournament:matchReady"].length >= 1,
        "advancement broadcasts into the tournament room");

    const readyEvent = clientFor(semiOneWinner)
        .seen["tournament:matchReady"][0];

    check("D16a it names the final and both finalists",
        readyEvent.matchId === finalMatch.id &&
        readyEvent.players.length === 2,
        JSON.stringify(readyEvent));

    check("D16b and carries no money field",
        moneyKeys(readyEvent).length === 0,
        JSON.stringify(moneyKeys(readyEvent)));

    // The eliminated player is still IN the room - they paid to
    // enter and should see the tournament out - but they must
    // not be named as a participant in the next match.
    check("D16c the eliminated player is not in the ready event",
        !readyEvent.players.includes(semiOneLoser),
        JSON.stringify(readyEvent.players));

    check("D16d nor seated in the final",
        !(await seatsOf(finalMatch.id)).includes(semiOneLoser),
        JSON.stringify(await seatsOf(finalMatch.id)));

    check("D16e and the bracket refuses to let them play it",
        (await TournamentService.canPlayMatch(
            finalMatch.id, semiOneLoser)).allowed === false,
        String((await TournamentService.canPlayMatch(
            finalMatch.id, semiOneLoser)).reason));

    // ========================================================
    section("E. the final, and finalisation");
    // ========================================================

    const finalSeats = await seatsOf(finalMatch.id);

    required("E1 the final seats the two semi-final winners",
        finalSeats.length === 2 &&
        finalSeats.includes(semiOneWinner) &&
        finalSeats.includes(semiTwoSeats[0]),
        JSON.stringify(finalSeats));

    const fa = clientFor(finalSeats[0]);
    const fb = clientFor(finalSeats[1]);

    const champion = finalSeats[0];
    const runnerUp = finalSeats[1];

    const before = {};

    for (const p of players) {
        before[p.id] = await wallet(p.id);
    }

    const prizeRowsBefore = await num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE type = 'TOURNAMENT_PRIZE' AND reference_id = $1`,
        [cup.id]);

    check("E2 no prize row existed before the final",
        prizeRowsBefore === 0);

    fa.emit("paidMatch:ready", { matchId: finalMatch.id });
    fb.emit("paidMatch:ready", { matchId: finalMatch.id });

    // Both finalists already saw one for their semi-final, so
    // the final is their SECOND. Asserted by matchId rather than
    // by count alone, so a missing final could not be satisfied
    // by the earlier event.
    await seen(fa, "paidGame:started", 2);
    await seen(fb, "paidGame:started", 2);

    check("E3 the FINAL started through the same path",
        fa.seen["paidGame:started"].some(
            (p) => p.matchId === finalMatch.id) &&
        fb.seen["paidGame:started"].some(
            (p) => p.matchId === finalMatch.id),
        JSON.stringify([
            fa.seen["paidGame:started"].map((p) => p.matchId),
            fb.seen["paidGame:started"].map((p) => p.matchId)
        ]));

    check("E3a exactly two each - one semi-final, one final",
        fa.seen["paidGame:started"].length === 2 &&
        fb.seen["paidGame:started"].length === 2);

    await internals.settlePaidMatch(finalMatch.id, champion);

    // Finalisation is fire-and-forget inside advanceTournament,
    // so the test waits for the SERVER to finish rather than
    // finalising anything itself.
    await until("the tournament to finish", async () =>
        (await TournamentService.getTournament(cup.id))
            .status === "FINISHED");

    check("E4 the tournament FINISHED through the server path",
        (await TournamentService.getTournament(cup.id))
            .status === "FINISHED",
        "nothing in this test called finalize()");

    await seen(fa, "tournament:finished", 1);

    check("E5 tournament:finished was broadcast",
        clients.some(
            (c) => c.seen["tournament:finished"].length >= 1));

    const finishedPayload = clients
        .map((c) => c.seen["tournament:finished"][0])
        .find(Boolean);

    check("E6 it names the server's champion",
        finishedPayload.championId === champion,
        `${finishedPayload.championId} vs ${champion}`);

    // Re-baselined 2026-12-13 (winner takes all, decided
    // 2026-12-06): the payload carries ONE payout - the whole
    // net pool to the champion - not two.
    check("E7 it carries the server-computed payouts",
        Array.isArray(finishedPayload.payouts) &&
        finishedPayload.payouts.length === 1 &&
        finishedPayload.payouts[0].placement === 1 &&
        finishedPayload.payouts[0].amount === NET_POOL,
        JSON.stringify(finishedPayload.payouts));

    check("E8 it exposes no escrow or wallet internals",
        !/escrow|released_amount|available_balance|locked_balance/i
            .test(JSON.stringify(finishedPayload)));

    check("E9 the champion is recorded on the player row",
        (await one(
            `SELECT status FROM tournament_players
             WHERE tournament_id = $1 AND user_id = $2`,
            [cup.id, champion])).status === "CHAMPION");

    // ========================================================
    section("F. the money - one placing, ONE ledger row");
    // ========================================================

    const paidTotal = await num(
        `SELECT COALESCE(SUM(amount), 0)::bigint AS n
         FROM wallet_transactions
         WHERE type = 'TOURNAMENT_PRIZE' AND reference_id = $1`,
        [cup.id]);

    // Re-baselined 2026-12-13 (fee + winner takes all, decided
    // 2026-12-06): the prizes sum to the NET pool, not the pool;
    // the 10% fee is the platform's, recorded in platform_fees.
    check("F1 SUM(payouts) == NET POOL exactly",
        paidTotal === NET_POOL, `${paidTotal} vs ${NET_POOL}`);

    const championGain =
        (await wallet(champion)).available -
        before[champion].available;

    const runnerUpGain =
        (await wallet(runnerUp)).available -
        before[runnerUp].available;

    check("F2 the prize is greater than zero",
        championGain > 0, String(championGain));

    // Re-baselined 2026-12-13 (winner takes all, decided
    // 2026-12-06): the champion takes the whole net pool.
    check("F3 the champion received the whole net pool",
        championGain === CHAMPION_PRIZE,
        `${championGain} vs ${CHAMPION_PRIZE}`);

    // Re-baselined 2026-12-13 (winner takes all, decided
    // 2026-12-06): the runner-up is paid nothing by design -
    // there is no second placing to pay. The check still guards
    // the money: a runner-up gain here would be a real leak.
    check("F4 the runner-up received nothing",
        runnerUpGain === RUNNER_UP_PRIZE,
        `${runnerUpGain} vs ${RUNNER_UP_PRIZE}`);

    // ---- THE PHASE 6F REGRESSION ----
    //
    // 7,200,000 is drawn from FOUR 2,000,000 escrows. Before the
    // fix, releaseAmount wrote a ledger row per escrow SEGMENT
    // and the champion ended up with four rows for one prize.
    const championRows = await ledgerRows(
        champion, "TOURNAMENT_PRIZE", cup.id);

    check("F5 the champion has EXACTLY ONE prize ledger row",
        championRows === 1,
        `${championRows} - a prize spanning four escrows must ` +
        "still be one row");

    // Re-baselined 2026-12-13 (winner takes all, decided
    // 2026-12-06): the runner-up has NO prize row by design.
    check("F6 the runner-up has no prize row",
        await ledgerRows(
            runnerUp, "TOURNAMENT_PRIZE", cup.id) === 0);

    // Re-baselined 2026-12-13 (winner takes all, decided
    // 2026-12-06): one placing is paid, so one row in total.
    check("F7 exactly one row per paid placing, and no more",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE' AND reference_id = $1`,
            [cup.id]) === 1);

    check("F8 the champion's prize spans MORE than one escrow",
        CHAMPION_PRIZE > ENTRY_FEE,
        `${CHAMPION_PRIZE} > ${ENTRY_FEE} - so F5 is a real test`);

    const championRow = await one(
        `SELECT amount, balance_before, balance_after
         FROM wallet_transactions
         WHERE type = 'TOURNAMENT_PRIZE'
         AND reference_id = $1 AND user_id = $2`,
        [cup.id, champion]);

    check("F9 that one row carries the ENTIRE prize",
        Number(championRow.amount) === CHAMPION_PRIZE,
        String(championRow.amount));

    check("F10 balance_after - balance_before == the prize",
        Number(championRow.balance_after) -
        Number(championRow.balance_before) === CHAMPION_PRIZE,
        `${championRow.balance_before} -> ` +
        `${championRow.balance_after}`);

    check("F11 the bracket matches the real balance change",
        Number(championRow.balance_after) ===
        (await wallet(champion)).available,
        `${championRow.balance_after} vs ` +
        `${(await wallet(champion)).available}`);

    check("F12 no zero-value prize row exists anywhere",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE' AND amount <= 0`,
            []) === 0);

    check("F13 the semi-final losers were paid nothing",
        (await Promise.all(
            players.filter(
                (p) => p.id !== champion && p.id !== runnerUp)
                .map((p) => ledgerRows(
                    p.id, "TOURNAMENT_PRIZE", cup.id))))
            .every((n) => n === 0));

    check("F14 every escrow is SETTLED and fully released",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1
             AND (status <> 'SETTLED' OR released_amount <> amount)`,
            [cup.id]) === 0);

    check("F15 no locked balance is stranded",
        await num(
            `SELECT COALESCE(SUM(locked_balance), 0)::bigint AS n
             FROM wallets WHERE user_id = ANY($1)`,
            [players.map((p) => p.id)]) === 0);

    // ---- conservation ----
    const totalAvailable = await num(
        `SELECT COALESCE(SUM(available_balance), 0)::bigint AS n
         FROM wallets WHERE user_id = ANY($1)`,
        [players.map((p) => p.id)]);

    // Re-baselined 2026-12-13 (fee decided 2026-12-06): the
    // players hold the starting balances less the 10% fee, and
    // the fee is recorded in platform_fees - money is conserved
    // across players + platform, not across players alone.
    const platformFee = await num(
        `SELECT COALESCE(SUM(fee_units), 0)::bigint AS n
         FROM platform_fees
         WHERE source_kind = 'TOURNAMENT' AND source_id = $1`,
        [cup.id]);

    check("F16a the 10% platform fee is recorded",
        platformFee === PLATFORM_FEE,
        `${platformFee} vs ${PLATFORM_FEE}`);

    check("F16 total tournament money is conserved",
        totalAvailable + platformFee === START_BALANCE * SEATS,
        `${totalAvailable} + ${platformFee} vs ` +
        `${START_BALANCE * SEATS}`);

    // ---- re-finalisation ----
    const refinal = await TournamentService.finalize(cup.id);

    check("F17 re-finalising is idempotent",
        refinal.success === true &&
        refinal.alreadyFinalized === true);

    // Re-baselined 2026-12-13 (winner takes all, decided
    // 2026-12-06): one prize row exists, so re-finalising must
    // create no second one.
    check("F18 and created NO second prize row",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE' AND reference_id = $1`,
            [cup.id]) === 1);

    check("F19 the champion still has exactly one",
        await ledgerRows(
            champion, "TOURNAMENT_PRIZE", cup.id) === 1);

    // Re-baselined 2026-12-13 (fee + winner takes all, decided
    // 2026-12-06): the total paid stays at the net pool.
    check("F20 and the total paid did not move",
        await num(
            `SELECT COALESCE(SUM(amount), 0)::bigint AS n
             FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE' AND reference_id = $1`,
            [cup.id]) === NET_POOL);

    check("F21 no bracket match ever held an escrow",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [cup.id]) === 0);

    check("F22 no bracket match ever charged a fee",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id = $1 AND entry_fee <> 0`,
            [cup.id]) === 0);

    // ========================================================
    section("G. row-level cleanup inside the scratch database");
    // ========================================================

    // The scratch database is dropped wholesale below, but the
    // brief asks for FK-safe row cleanup to be exercised and
    // verified - so it is done explicitly, and proven.
    const userIds = [...players.map((p) => p.id), outsider.id];

    const matchIds = (await matchesOf(cup.id)).map((m) => m.id);

    await db.query("BEGIN");

    await db.query(
        `DELETE FROM wallet_transactions WHERE user_id = ANY($1)`,
        [userIds]);

    await db.query(
        `DELETE FROM escrows WHERE user_id = ANY($1)`, [userIds]);

    await db.query(
        `DELETE FROM match_players WHERE match_id = ANY($1)`,
        [matchIds]);

    await db.query(
        `DELETE FROM matches WHERE id = ANY($1)`, [matchIds]);

    await db.query(
        `DELETE FROM tournament_players WHERE tournament_id = $1`,
        [cup.id]);

    await db.query(
        `DELETE FROM tournaments WHERE id = $1`, [cup.id]);

    await db.query(
        `DELETE FROM wallets WHERE user_id = ANY($1)`, [userIds]);

    await db.query(
        `DELETE FROM refresh_tokens WHERE user_id = ANY($1)`,
        [userIds]);

    // RE-BASELINED 2026-12-13 (Step 2): WS4's CoinsService.
    // earnForMatch, called from MatchSettlementService after a
    // match settles, writes coin_balances and coin_transactions
    // rows for the winner and the loser. Both tables reference
    // users with a plain FK (no ON DELETE CASCADE in 052), so
    // they must be cleared before the users themselves or the
    // DELETE FROM users below violates coin_balances_user_fk.
    await db.query(
        `DELETE FROM coin_transactions WHERE user_id = ANY($1)`,
        [userIds]);

    await db.query(
        `DELETE FROM coin_balances WHERE user_id = ANY($1)`,
        [userIds]);

    await db.query(
        `DELETE FROM users WHERE id = ANY($1)`, [userIds]);

    await db.query("COMMIT");

    check("G1 no test users remain",
        await num(
            `SELECT COUNT(*)::int AS n FROM users
             WHERE id = ANY($1)`, [userIds]) === 0);

    check("G2 no test tournament remains",
        await num(
            `SELECT COUNT(*)::int AS n FROM tournaments
             WHERE id = $1`, [cup.id]) === 0);

    check("G3 no tournament_players remain",
        await num(
            `SELECT COUNT(*)::int AS n FROM tournament_players
             WHERE tournament_id = $1`, [cup.id]) === 0);

    check("G4 no escrows remain",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE user_id = ANY($1)`, [userIds]) === 0);

    check("G5 no matches remain",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE id = ANY($1)`, [matchIds]) === 0);

    check("G6 no match_players remain",
        await num(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE match_id = ANY($1)`, [matchIds]) === 0);

    check("G7 no test wallet_transactions remain",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = ANY($1)`, [userIds]) === 0);

    check("G8 no test wallets remain",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE user_id = ANY($1)`, [userIds]) === 0);

    check("G9 no orphaned escrow was left behind",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows e
             WHERE NOT EXISTS (
                 SELECT 1 FROM users u WHERE u.id = e.user_id)`,
            []) === 0);

    check("G10 no orphaned match_players were left behind",
        await num(
            `SELECT COUNT(*)::int AS n FROM match_players mp
             WHERE NOT EXISTS (
                 SELECT 1 FROM matches m WHERE m.id = mp.match_id)`,
            []) === 0);

} catch (error) {

    check(`the run completed without throwing`, false,
        error.message);

    console.error(error);

} finally {

    for (const s of sockets) {

        try {
            s.removeAllListeners();
            s.disconnect();
        } catch { /* already gone */ }

    }

    if (harness) {
        await harness.close({ closePool: true }).catch(() => {});
    }

    // CP534T: H2 was a census of the configured (production)
    // database. Production is another server now; this proves,
    // on the suite's own connection, where the run was.
    if (db) {

        const proof = await scratchConnectionProof(db, scratch);

        check("H2 the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));

    } else {

        check("H2 the run stayed on the disposable scratch database",
            false, "no scratch connection was opened");

    }

    if (db) {
        await db.end().catch(() => {});
    }

    await new Promise((r) => setTimeout(r, 300));

    try {

        const scratchCleanup = await cleanupScratchDatabase(scratch);

        const gone = scratchCleanup.dropped;

        check("H1 the scratch database was dropped", gone);

    } catch (error) {

        check("H1 the scratch database was dropped", false,
            `${error.message} - drop by hand: ` +
            `DROP DATABASE "${scratch}";`);

    }

    check("H3 the configured database was never the target",
        scratch !== productionName);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
