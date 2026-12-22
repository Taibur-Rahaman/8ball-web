import "dotenv/config";
import pg from "pg";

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
// TOURNAMENT MATCH - AUTHORIZATION AND IDEMPOTENCY, FOR REAL
// ============================================================
//
// TournamentE2ESmokeTest already plays a whole tournament through
// real sockets and proves the HAPPY path: registration, start,
// bracket, both players ready, settlement, advancement,
// finalisation, one prize row per placing.
//
// This file deliberately does NOT repeat any of that. It proves
// the properties the happy path cannot: what happens when
// somebody asks for a match that is not theirs, and what happens
// when the same thing happens twice.
//
// Those are the two failure modes that matter for a real-money
// bracket. A happy path that works proves the system can pay the
// right person once; it says nothing about whether it can refuse
// the wrong person, or refuse to pay twice.
//
// ---- WHAT IS ASSERTED ----
//   * exactly one match row and two match_players per node
//   * both seated players are authorised, by the server
//   * a THIRD player is refused
//   * an eliminated player is refused
//   * a player cannot enter a match from another bracket
//   * a node cannot be advanced twice (duplicate game-over)
//   * a re-run of advancement creates no second match row
//   * a re-run creates no second match_players row
//   * the loser is ELIMINATED, the winner is not
//   * canPlayMatch refuses before the server is ready
//
// ---- NOTHING IS MOCKED ----
// Real PostgreSQL, real TournamentService, real MatchService,
// real bracket. The only reason this file can be trusted is that
// it asks the production services the same questions the
// production routes ask them.
//
// ---- WHAT THIS FILE DOES *NOT* PROVE ----
// It sets matches.status = 'FINISHED' and winner_id by direct
// UPDATE before calling recordMatchResult(). Those are exactly
// the two columns the settlement funnel writes, so this is the
// real seam rather than a shortcut around the bracket - the
// bracket itself is never touched by hand, and advancement is
// always the production service's own work.
//
// But it does mean settleMatch() is NOT exercised here. The
// gameplay -> settlement half of the chain is
// TournamentE2ESmokeTest's subject, and that file drives it
// through real sockets. The two are complementary: the smoke
// test proves a tournament can be PLAYED, this one proves it
// cannot be CHEATED or double-counted.
//
// ---- DATABASE SAFETY ----
// Same order as the smoke test, and the order IS the safety
// property: create and migrate a scratch database on the verified
// disposable server, redirect DB_NAME, and ONLY THEN import
// anything from the application. config/database.js builds its
// Pool once at load from DB_NAME, so a static application import
// above the redirect would bind this process to the configured
// database permanently.
//
// CP534T removed the read-only census of the configured database
// that used to come first: it connected to production with the
// application's credentials. Production is a different server
// from the disposable one now; G1 proves instead that this suite's
// connection landed on the scratch database.
//
// Run: node server/tests/TournamentMatchE2ETest.js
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

/** A setup step that MUST have worked. */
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

console.log("\nTOURNAMENT MATCH - AUTHORIZATION AND IDEMPOTENCY\n");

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
        "  tournament match authorization is supported by this.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch     : ${scratch}`);
console.log(`  configured  : ${productionName} (REFUSED)\n`);

await createScratchDatabase(scratch);

let db = null;

// The APPLICATION pool (server/config/database.js). Captured in
// section 0 so teardown can close it before the scratch database
// is dropped - see the finally block for why that matters.
let appPool = null;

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
        // Hoisted so teardown can END this pool. It is built once
        // at module load from DB_NAME, which the redirect above
        // pointed at the scratch database - so from here until it
        // is closed, the application pool holds live connections
        // to a database this file is going to drop.
        appPool = (await import("../config/database.js")).default;

        const where = await appPool.query(
            "SELECT current_database() AS db");

        required("A0 the APPLICATION pool is on the scratch db",
            where.rows[0].db === scratch,
            `${where.rows[0].db} - if this names the configured ` +
            "database, an import ran above the redirect");
    }

    // ========================================================
    section("1. a real bracket, built by the real service");
    // ========================================================

    // Users and wallets are inserted directly, exactly as
    // TournamentE2ESmokeTest does. Registration and login are
    // that file's subject, not this one's - here they would only
    // be a slower way to obtain a user id.
    const stamp = Date.now() % 1000000;

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const username = `tme_${stamp}_${seq}`;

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

    const players = [];

    // One MORE user than seats: the extra is the outsider who
    // must be refused everywhere below.
    for (let i = 0; i < SEATS + 1; i += 1) {

        const user = await makeUser();

        required(`A1 player ${i} was created`,
            Boolean(user && user.id));

        players.push(user);

    }

    const outsider = players[SEATS];

    const tournament = await TournamentService.create({
        name: `E2E Auth ${Date.now()}`,
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: SEATS
    });

    required("A2 the tournament was created",
        tournament && tournament.id, JSON.stringify(tournament));

    for (let i = 0; i < SEATS; i += 1) {

        const r = await TournamentService.register(
            tournament.id, players[i].id);

        required(`A3 player ${i} registered`,
            r && r.success !== false, JSON.stringify(r));

    }

    const started = await TournamentService.start(tournament.id);

    required("A4 the tournament started",
        started && started.success !== false,
        JSON.stringify(started));

    // ========================================================
    section("1b. the entry fee was charged EXACTLY once");
    // ========================================================
    //
    // register() moves available -> locked under FOR UPDATE and
    // writes one TOURNAMENT_ENTRY ledger row. Asserted against
    // the DATABASE rather than the service's return value: a
    // service that reported success while moving nothing would
    // pass the happy path and lose money in production.

    {
        const wallets = await db.query(
            `SELECT user_id, available_balance, locked_balance
             FROM wallets WHERE user_id = ANY($1::uuid[])`,
            [players.slice(0, SEATS).map((p) => p.id)]
        );

        check("A5 every entrant's stake moved to locked",
            wallets.rows.every((w) =>
                Number(w.locked_balance) === ENTRY_FEE),
            JSON.stringify(wallets.rows.map(
                (w) => Number(w.locked_balance))));

        check("A6 and left available short by exactly the fee",
            wallets.rows.every((w) =>
                Number(w.available_balance) ===
                START_BALANCE - ENTRY_FEE),
            JSON.stringify(wallets.rows.map(
                (w) => Number(w.available_balance))));

        const ledger = await db.query(
            `SELECT user_id, amount FROM wallet_transactions
             WHERE reference_id = $1 AND type = 'TOURNAMENT_ENTRY'`,
            [tournament.id]
        );

        check("A7 exactly one entry ledger row per entrant",
            ledger.rows.length === SEATS,
            `found ${ledger.rows.length}`);

        check("A8 no entrant was charged twice",
            new Set(ledger.rows.map((r) => r.user_id)).size ===
            ledger.rows.length);

        // The outsider never registered.
        const outsiderWallet = await db.query(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`,
            [outsider.id]
        );

        check("A9 a non-entrant was charged nothing",
            Number(outsiderWallet.rows[0].available_balance) ===
            START_BALANCE &&
            Number(outsiderWallet.rows[0].locked_balance) === 0);
    }

    // ========================================================
    section("2. exactly one match, exactly two seats");
    // ========================================================

    const matchRows = await db.query(
        `SELECT id, tournament_match_id, status, entry_fee
         FROM matches WHERE tournament_id = $1
         ORDER BY created_at`,
        [tournament.id]
    );

    check("B1 round one created exactly two matches",
        matchRows.rows.length === 2,
        `found ${matchRows.rows.length}`);

    const matchA = matchRows.rows[0];

    check("B2 each match names its bracket node",
        matchRows.rows.every((m) => Boolean(m.tournament_match_id)),
        "a match with no node cannot be authorised");

    check("B3 a bracket match carries a ZERO entry fee",
        matchRows.rows.every((m) => Number(m.entry_fee) === 0),
        "the stake was escrowed at registration, not here");

    const seats = await db.query(
        `SELECT match_id, user_id FROM match_players
         WHERE match_id = ANY($1::uuid[])`,
        [matchRows.rows.map((m) => m.id)]
    );

    check("B4 exactly two seats per match",
        seats.rows.length === matchRows.rows.length * 2,
        `found ${seats.rows.length}`);

    const seatsOfA = seats.rows
        .filter((s) => s.match_id === matchA.id)
        .map((s) => s.user_id);

    check("B5 no duplicate seat rows",
        new Set(seats.rows.map(
            (s) => `${s.match_id}:${s.user_id}`)).size ===
        seats.rows.length);

    check("B6 the outsider holds no seat anywhere",
        !seats.rows.some((s) => s.user_id === outsider.id));

    // ========================================================
    section("3. the server decides who may play");
    // ========================================================

    for (const seatedId of seatsOfA) {

        const permitted = await TournamentService.canPlayMatch(
            matchA.id, seatedId);

        check("C1 a seated player is authorised",
            permitted.allowed === true,
            JSON.stringify(permitted));

    }

    {
        const refused = await TournamentService.canPlayMatch(
            matchA.id, outsider.id);

        check("C2 a THIRD player is refused",
            refused.allowed === false &&
            refused.reason === "NOT_YOUR_MATCH",
            JSON.stringify(refused));
    }

    {
        // A player seated in the OTHER semi-final asking for this
        // one. Entered in the tournament, but not in this match.
        const otherMatch = matchRows.rows[1];

        const otherSeat = seats.rows
            .find((s) => s.match_id === otherMatch.id);

        const refused = await TournamentService.canPlayMatch(
            matchA.id, otherSeat.user_id);

        check("C3 a player from another node is refused",
            refused.allowed === false &&
            refused.reason === "NOT_YOUR_MATCH",
            JSON.stringify(refused));
    }

    {
        const refused = await TournamentService.canPlayMatch(
            "00000000-0000-4000-8000-000000000000", seatsOfA[0]);

        check("C4 an invented match id is refused",
            refused.allowed === false,
            JSON.stringify(refused));
    }

    // ========================================================
    section("4. one game over, one advancement");
    // ========================================================

    const winnerId = seatsOfA[0];
    const loserId = seatsOfA[1];

    await db.query(
        `UPDATE matches SET status = 'FINISHED', winner_id = $2
         WHERE id = $1`,
        [matchA.id, winnerId]
    );

    const first = await TournamentService.recordMatchResult(
        matchA.id);

    check("D1 the first result advances the bracket",
        first && first.success === true &&
        first.alreadyAdvanced === false,
        JSON.stringify(first));

    const afterFirst = await db.query(
        `SELECT COUNT(*)::int AS n FROM matches
         WHERE tournament_id = $1`,
        [tournament.id]
    );

    // ---- THE DUPLICATE ----
    //
    // The same call again, exactly as a replayed socket
    // game-over would produce it.
    const second = await TournamentService.recordMatchResult(
        matchA.id);

    check("D2 a DUPLICATE game-over does not advance again",
        second && second.alreadyAdvanced === true,
        JSON.stringify(second));

    const afterSecond = await db.query(
        `SELECT COUNT(*)::int AS n FROM matches
         WHERE tournament_id = $1`,
        [tournament.id]
    );

    check("D3 and creates no second match row",
        afterSecond.rows[0].n === afterFirst.rows[0].n,
        `${afterFirst.rows[0].n} -> ${afterSecond.rows[0].n}`);

    const seatsAfter = await db.query(
        `SELECT mp.match_id, mp.user_id
         FROM match_players mp
         JOIN matches m ON m.id = mp.match_id
         WHERE m.tournament_id = $1`,
        [tournament.id]
    );

    check("D4 and no duplicate seat rows",
        new Set(seatsAfter.rows.map(
            (s) => `${s.match_id}:${s.user_id}`)).size ===
        seatsAfter.rows.length,
        `${seatsAfter.rows.length} rows`);

    // A third and fourth replay, because "twice" is not "many".
    await TournamentService.recordMatchResult(matchA.id);
    await TournamentService.recordMatchResult(matchA.id);

    const afterMany = await db.query(
        `SELECT COUNT(*)::int AS n FROM matches
         WHERE tournament_id = $1`,
        [tournament.id]
    );

    check("D5 repeated replays remain a no-op",
        afterMany.rows[0].n === afterFirst.rows[0].n,
        `${afterFirst.rows[0].n} -> ${afterMany.rows[0].n}`);

    // ========================================================
    section("5. the bracket says who is out");
    // ========================================================

    {
        const rows = await db.query(
            `SELECT user_id, status FROM tournament_players
             WHERE tournament_id = $1 AND user_id = ANY($2::uuid[])`,
            [tournament.id, [winnerId, loserId]]
        );

        const statusOf = (id) => {
            const r = rows.rows.find((x) => x.user_id === id);
            return r ? r.status : null;
        };

        check("E1 the loser is ELIMINATED",
            statusOf(loserId) === "ELIMINATED",
            String(statusOf(loserId)));

        check("E2 the winner is NOT eliminated",
            statusOf(winnerId) !== "ELIMINATED",
            String(statusOf(winnerId)));
    }

    {
        const refused = await TournamentService.canPlayMatch(
            matchA.id, loserId);

        check("E3 an eliminated player cannot re-enter the match",
            refused.allowed === false,
            JSON.stringify(refused));
    }

    {
        const refused = await TournamentService.canPlayMatch(
            matchA.id, winnerId);

        // ---- THE PROPERTY IS THE REFUSAL, NOT ITS WORDING ----
        //
        // This originally demanded NODE_ALREADY_RESOLVED and
        // failed against the real database with MATCH_FINISHED.
        // Production was right and the assertion was too specific.
        //
        // canPlayMatch() checks the MATCH ROW before it parses the
        // bracket: `status === 'FINISHED'` is one column, and it
        // short-circuits ahead of the node's `resolved` flag. Once
        // a match has actually been played both facts are true, so
        // the cheaper guard answers first. That ordering is
        // deliberate, not an accident, and pinning the later
        // reason made the test assert an implementation detail it
        // had no business knowing.
        //
        // Either refusal proves the security property. The check
        // still has teeth: it requires an explicit refusal AND a
        // recognised reason, so `allowed: true`, a missing reason
        // or a novel code all fail.
        const AUTHORITATIVE_REFUSALS = [
            "MATCH_FINISHED", "NODE_ALREADY_RESOLVED"
        ];

        check("E4 nor can the winner replay a resolved node",
            refused.allowed === false &&
            AUTHORITATIVE_REFUSALS.includes(refused.reason),
            JSON.stringify(refused));
    }

    // ========================================================
    section("6. the next match appears only when it should");
    // ========================================================

    {
        // The other semi-final has NOT been played, so the final
        // must not exist yet - a bracket that seated a final
        // against an unresolved feeder would be inventing an
        // opponent.
        const finalRow = await db.query(
            `SELECT m.id FROM matches m
             WHERE m.tournament_id = $1
             AND m.tournament_match_id LIKE 'r2%'`,
            [tournament.id]
        );

        check("F1 the final is NOT created after one semi-final",
            finalRow.rows.length === 0,
            `found ${finalRow.rows.length}`);

        // Resolve the other semi.
        const otherMatch = matchRows.rows[1];

        const otherSeats = seats.rows
            .filter((s) => s.match_id === otherMatch.id)
            .map((s) => s.user_id);

        await db.query(
            `UPDATE matches SET status = 'FINISHED', winner_id = $2
             WHERE id = $1`,
            [otherMatch.id, otherSeats[0]]
        );

        const advanced = await TournamentService
            .recordMatchResult(otherMatch.id);

        check("F2 the second semi-final advances",
            advanced && advanced.success === true);

        const finalAfter = await db.query(
            `SELECT m.id, m.tournament_match_id FROM matches m
             WHERE m.tournament_id = $1
             AND m.tournament_match_id LIKE 'r2%'`,
            [tournament.id]
        );

        check("F3 NOW exactly one final exists",
            finalAfter.rows.length === 1,
            `found ${finalAfter.rows.length}`);

        const finalSeats = await db.query(
            `SELECT user_id FROM match_players WHERE match_id = $1`,
            [finalAfter.rows[0].id]
        );

        check("F4 with exactly two seats",
            finalSeats.rows.length === 2,
            `found ${finalSeats.rows.length}`);

        check("F5 seated by the two SEMI-FINAL WINNERS",
            finalSeats.rows.every((s) =>
                s.user_id === winnerId ||
                s.user_id === otherSeats[0]),
            JSON.stringify(finalSeats.rows.map((s) => s.user_id)));

        check("F6 and never by an eliminated player",
            !finalSeats.rows.some((s) => s.user_id === loserId));

        check("F7 nor by the outsider",
            !finalSeats.rows.some(
                (s) => s.user_id === outsider.id));

        // Authorization on the NEW match.
        const permitted = await TournamentService.canPlayMatch(
            finalAfter.rows[0].id, winnerId);

        check("F8 a finalist is authorised for the final",
            permitted.allowed === true,
            JSON.stringify(permitted));

        const refusedOut = await TournamentService.canPlayMatch(
            finalAfter.rows[0].id, loserId);

        check("F9 an eliminated player is refused the final",
            refusedOut.allowed === false,
            JSON.stringify(refusedOut));
    }

    // ========================================================
    section("6b. progressing costs nothing extra");
    // ========================================================
    //
    // The stake was taken once, at registration. Advancing to the
    // final must not touch a wallet again - a bracket match is
    // free precisely because the entry already paid for it.

    {
        const ledger = await db.query(
            `SELECT type, COUNT(*)::int AS n
             FROM wallet_transactions
             WHERE reference_id = $1
             GROUP BY type`,
            [tournament.id]
        );

        const entryRows = ledger.rows
            .find((r) => r.type === "TOURNAMENT_ENTRY");

        check("G0 still exactly one entry charge per entrant",
            entryRows && entryRows.n === SEATS,
            JSON.stringify(ledger.rows));

        check("G0a no prize has been paid before the final",
            !ledger.rows.some((r) => r.type === "TOURNAMENT_PRIZE"),
            "finalisation has not run yet");

        const wallets = await db.query(
            `SELECT locked_balance FROM wallets
             WHERE user_id = ANY($1::uuid[])`,
            [players.slice(0, SEATS).map((p) => p.id)]
        );

        check("G0b every stake is still locked, none re-charged",
            wallets.rows.every(
                (w) => Number(w.locked_balance) === ENTRY_FEE),
            JSON.stringify(wallets.rows.map(
                (w) => Number(w.locked_balance))));

        const feeRows = await db.query(
            `SELECT DISTINCT entry_fee FROM matches
             WHERE tournament_id = $1`,
            [tournament.id]
        );

        check("G0c every bracket match still costs 0",
            feeRows.rows.length === 1 &&
            Number(feeRows.rows[0].entry_fee) === 0,
            JSON.stringify(feeRows.rows));
    }

    // ========================================================
    section("7. the run stayed on the disposable scratch database");
    // ========================================================

    {
        // CP534T: was a production row-count census. Production
        // is another server now; this proves where the run was.
        const proof = await scratchConnectionProof(db, scratch);

        check("G1 the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));
    }

} catch (error) {

    failed += 1;

    console.error(`\n  ERROR  ${error.message}\n`);
    console.error(error.stack);

} finally {

    // ---- ORDER MATTERS: CLOSE, THEN DROP ----
    //
    // dropScratchDatabase() runs pg_terminate_backend() against
    // every remaining connection to the scratch database, because
    // DROP DATABASE refuses to run while any exist. That is
    // correct and deliberate.
    //
    // But it means anything still connected gets killed rather
    // than closed, and a `pg` Pool reports a killed connection
    // through its "error" event. The application pool has one:
    // server/config/database.js logs "Unexpected PostgreSQL pool
    // error" - which is exactly the 57P01 this teardown used to
    // print.
    //
    // The pool was never leaking by accident so much as never
    // being closed at all: this test starts no server, so it has
    // no harness.close({closePool:true}) - the mechanism the smoke
    // test uses to end that same pool.
    //
    // So every pool bound to the scratch database is ended FIRST,
    // and the terminate-backend sweep then finds nothing to kill.
    // The alternative - muting the error handler - would have hidden
    // a real leak in production code.

    if (db) {
        await db.end().catch(() => {});
    }

    // The APPLICATION pool. This is the one that produced 57P01.
    let appPoolClosed = false;

    if (appPool) {

        try {
            await appPool.end();
            appPoolClosed = true;
        } catch {
            appPoolClosed = false;
        }

    }

    // Nothing of ours should still be attached to the scratch
    // database. Asked BEFORE the drop - so it reports the real
    // state rather than the state the terminate sweep forced -
    // and (CP534T) from the DISPOSABLE server's maintenance
    // database rather than the production census pool this once
    // rode on. pg_stat_activity is server-wide, so a connection that
    // is not itself attached to the scratch database sees it all.
    let lingering = null;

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

    check("H0 the application pool was closed before the drop",
        appPoolClosed === true,
        "an unclosed pool is killed by DROP DATABASE and " +
        "surfaces as an unexpected 57P01 pool error");

    check("H0a no connection to the scratch database lingers",
        lingering === 0,
        lingering === null
            ? "could not probe pg_stat_activity"
            : `${lingering} still attached after ` +
              `${probeAttempts} probe(s) over ${probeWaitedMs} ms - ` +
              "the terminate sweep will kill them and the pool " +
              "will report 57P01");

    try {

        const scratchCleanup = await cleanupScratchDatabase(scratch);

        const gone = scratchCleanup.dropped;

        check("H1 the scratch database was dropped", gone);

    } catch (error) {

        check("H1 the scratch database was dropped", false,
            `${error.message} - drop by hand: ` +
            `DROP DATABASE "${scratch}";`);

    }

    console.log(`\n  scratch: ${scratch}`);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
