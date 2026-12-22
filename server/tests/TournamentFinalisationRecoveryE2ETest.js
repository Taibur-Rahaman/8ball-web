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
// FINALISATION RECOVERY - IS A DECIDED TOURNAMENT EVER PAID?
// ============================================================
//
// A four-player tournament reaches its final. The final is
// played, the result is committed, the bracket is complete and
// the champion is decided. Then the process dies - or finalize()
// throws a deadlock, or a connection blips - in the moment
// between the bracket commit and the payout.
//
// This file asks one question: does anything ever pay that
// tournament out?
//
// ---- WHY THAT WINDOW IS REACHABLE ----
// finalize() has exactly ONE production caller: server.js:173,
// inside advanceTournament()'s .then() chain. That chain is
// fire-and-forget by design, and its own comment says a failure
// there is "recoverable by calling recordMatchResult again with
// the same match id, which is idempotent."
//
// Nothing ever calls it again.
//
// The only tournament sweep, reapExpiredTournaments(), scans:
//
//     AND bracket IS NULL
//
// A tournament that STARTED has a bracket, so it is invisible to
// that sweep forever.
//
// ---- WHAT IS AT STAKE ----
// The entire prize pool. Entry fees are moved to
// wallets.locked_balance at registration and released only by
// finalisation. A tournament stuck IN_PROGRESS with a complete
// bracket holds every entrant's stake locked permanently: no
// prize, no refund, and no operator path short of manual SQL.
//
// ---- THE SEAM, AND WHY IT IS NOT A BYPASS ----
// The crash is simulated by calling TournamentService
// .recordMatchResult() directly instead of going through
// server.js's advanceTournament().
//
// That is not a test-only shortcut. recordMatchResult commits the
// bracket and deliberately does NOT finalise - its own return
// comment reads "The caller finalises separately, so the payout
// runs in its own transaction with its own status guard rather
// than being nested inside this one." Calling it alone therefore
// reproduces production's exact intermediate state: bracket
// committed, payout not yet attempted. TournamentMatchE2ETest
// already drives the bracket this way.
//
// ---- THIS TEST IS EXPECTED TO FAIL TODAY ----
// Section D asserts that the production recovery path discovers
// and pays a stranded tournament. It does not, and that is the
// point: the gap becomes a demonstrated regression before any
// production line is touched. Do not weaken section D to make it
// pass.
//
// Run: node server/tests/TournamentFinalisationRecoveryE2ETest.js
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

// ---- 2026-12-13 re-baseline (decided 2026-12-06, Javed) ----
// The platform keeps 10% of every settled pool and the champion
// takes the WHOLE net pool - winner takes all
// (src/tournament/TournamentPrizes.js: PRIZE_SHARES_BPS =
// [10000]). The old pins below asserted the pre-Dec-6 split:
// 70/20/5/5 of the FULL pool, no fee.
const PLATFORM_FEE = 800000;
const NET_POOL = POOL - PLATFORM_FEE;

console.log("\nTOURNAMENT FINALISATION RECOVERY\n");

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
        "  finalisation recovery is supported by this.\n");

    process.exit(2);

}

// CP534T: a read-only row-count census of the application database
// used to be taken here, through a pool opened with the
// application's own credentials. Production is a different server
// from the verified disposable one now; section E proves instead
// that this suite's connection landed on the scratch database.

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch     : ${scratch}`);
console.log(`  configured  : ${productionName} (REFUSED)\n`);

await createScratchDatabase(scratch);

let db = null;
let appPool = null;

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

    const TournamentService =
        (await import("../services/TournamentService.js")).default;

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    // ========================================================
    section("0. isolation");
    // ========================================================

    {
        appPool = (await import("../config/database.js")).default;

        const where = await appPool.query(
            "SELECT current_database() AS db");

        required("Z1 the APPLICATION pool is on the scratch db",
            where.rows[0].db === scratch,
            `${where.rows[0].db} - if this names the configured ` +
            "database, an import ran above the redirect");
    }

    // --------------------------------------------------------
    // helpers
    // --------------------------------------------------------

    const stamp = Date.now() % 1000000;

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const username = `fr_${stamp}_${seq}`;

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
        `SELECT id, tournament_match_id, status, winner_id
         FROM matches WHERE tournament_id = $1
         ORDER BY tournament_match_id`,
        [tournamentId])).rows;

    const tournamentRow = (id) => one(
        `SELECT status, bracket FROM tournaments WHERE id = $1`,
        [id]);

    const escrowOutstanding = (tid) => num(
        `SELECT COALESCE(SUM(amount - released_amount), 0)::bigint
         AS n FROM escrows WHERE tournament_id = $1`, [tid]);

    const prizeRows = (tid) => num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE type = 'TOURNAMENT_PRIZE' AND reference_id = $1`,
        [tid]);

    /**
     * Resolves one bracket match through the REAL services.
     *
     * The two columns written here are exactly the two the
     * settlement funnel writes before it calls recordMatchResult;
     * the bracket itself is never touched by hand.
     *
     * recordMatchResult is then called DIRECTLY - which is the
     * crash window: it commits the bracket and, by its own
     * contract, leaves finalisation to its caller.
     */
    async function resolveMatch(matchId, winnerId) {

        await db.query(
            `UPDATE matches SET status = 'FINISHED', winner_id = $2
             WHERE id = $1`,
            [matchId, winnerId]);

        return TournamentService.recordMatchResult(matchId);

    }

    // ========================================================
    section("A. a real tournament, played to its final");
    // ========================================================

    const players = [];

    for (let i = 0; i < SEATS; i += 1) {
        players.push(await makeUser());
    }

    const cup = await TournamentService.create({
        name: `Finalisation Cup ${Date.now()}`,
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

    check("A4 the whole pool is escrowed",
        (await escrowOutstanding(cup.id)) === POOL,
        String(await escrowOutstanding(cup.id)));

    const semis = await matchesOf(cup.id);

    required("A5 round one created two matches",
        semis.length === 2, String(semis.length));

    // ---- both semi-finals ----
    const semiOneSeats = await seatsOf(semis[0].id);
    const semiTwoSeats = await seatsOf(semis[1].id);

    const finalistA = semiOneSeats[0];
    const finalistB = semiTwoSeats[0];

    required("A6 the first semi-final advanced",
        (await resolveMatch(semis[0].id, finalistA)).success ===
        true);

    required("A7 the second semi-final advanced",
        (await resolveMatch(semis[1].id, finalistB)).success ===
        true);

    const withFinal = await matchesOf(cup.id);

    const finalMatch = withFinal.find(
        (m) => m.tournament_match_id.startsWith("r2"));

    required("A8 the final was created",
        Boolean(finalMatch), JSON.stringify(
            withFinal.map((m) => m.tournament_match_id)));

    const finalSeats = await seatsOf(finalMatch.id);

    check("A9 the final seats the two semi-final winners",
        finalSeats.includes(finalistA) &&
        finalSeats.includes(finalistB),
        JSON.stringify(finalSeats));

    // ========================================================
    section("B. the crash window - decided, not yet paid");
    // ========================================================
    //
    // The final's result is committed and the bracket is
    // complete. finalize() is NOT called - exactly what happens
    // when the process dies, or finalize throws, between the
    // bracket commit and the payout.

    const champion = finalistA;

    const finalResult = await resolveMatch(finalMatch.id, champion);

    required("B1 the final was recorded",
        finalResult.success === true, JSON.stringify(finalResult));

    check("B2 the service reports the tournament COMPLETE",
        finalResult.tournamentComplete === true,
        JSON.stringify({
            complete: finalResult.tournamentComplete,
            champion: finalResult.championId
        }));

    check("B3 and names the champion it derived",
        finalResult.championId === champion,
        `${finalResult.championId} vs ${champion}`);

    // ========================================================
    section("C. the stranded state, established explicitly");
    // ========================================================

    const stranded = await tournamentRow(cup.id);

    check("C1 the tournament is still IN_PROGRESS",
        stranded.status === "IN_PROGRESS",
        String(stranded.status));

    check("C2 a bracket exists",
        stranded.bracket !== null);

    check("C3 the bracket records the champion",
        (typeof stranded.bracket === "string"
            ? JSON.parse(stranded.bracket)
            : stranded.bracket).championId === champion,
        "the winner is decided and durable");

    check("C4 NO prize has been paid",
        (await prizeRows(cup.id)) === 0,
        `${await prizeRows(cup.id)} prize rows`);

    check("C5 the ENTIRE pool is still locked in escrow",
        (await escrowOutstanding(cup.id)) === POOL,
        `${await escrowOutstanding(cup.id)} of ${POOL}`);

    {
        const locked = [];

        for (const p of players) {
            locked.push((await wallet(p.id)).locked);
        }

        check("C6 every entrant's stake is still locked",
            locked.every((n) => n === ENTRY_FEE),
            JSON.stringify(locked));

        check("C7 nobody can spend or withdraw it",
            (await wallet(champion)).available ===
            START_BALANCE - ENTRY_FEE,
            "available is short by the fee, and the fee is gone " +
            "into a tournament that will never pay out");
    }

    // ========================================================
    section("D. RECOVERY - the assertion that fails today");
    // ========================================================
    //
    // Everything above describes a tournament that is decided but
    // unpaid. Production has one tournament sweep. If nothing
    // discovers this, the money is stranded permanently.
    //
    // This section is EXPECTED TO FAIL until the Phase 7 fix
    // lands. Do not weaken it.

    {
        // ---- AGE THE TOURNAMENT PAST THE REAL GRACE ----
        //
        // The recovery sweep only considers a tournament that has
        // sat decided-but-unpaid for longer than
        // FINALISATION_RECOVERY_GRACE_MS, so that it never races
        // the live finalisation that normally wins. This test
        // strands its tournament seconds ago, which the real
        // default would correctly exclude.
        //
        // updated_at is backdated rather than passing graceMs: 0,
        // so the DEFAULT production grace is what runs. Passing a
        // zero grace would test a configuration production never
        // uses. Same technique TournamentRestartRecoveryE2ETest
        // uses to age left_at.
        //
        // Only the clock is simulated. Nothing about which
        // tournaments qualify, or what finalisation does, is
        // touched.
        await db.query(
            `UPDATE tournaments
             SET updated_at = NOW() - INTERVAL '30 minutes'
             WHERE id = $1`,
            [cup.id]);

        required("D0 the stranded tournament was aged past the " +
            "recovery grace",
            (await one(
                `SELECT updated_at < NOW() - INTERVAL '10 minutes'
                 AS stale FROM tournaments WHERE id = $1`,
                [cup.id])).stale === true);

        // The NEW production recovery sweep, called exactly as
        // server.js's reaper calls it (no arguments, so the real
        // default grace applies).
        const swept = await TournamentService
            .reapUnfinalisedTournaments();

        const found = Array.isArray(swept.swept)
            ? swept.swept.map((t) => t.tournamentId || t.id)
            : [];

        check("D1 the production sweep DISCOVERS the stranded " +
            "tournament",
            found.includes(cup.id),
            `scanned=${swept.scanned} swept=${JSON.stringify(found)}` +
            " - reapUnfinalisedTournaments selects IN_PROGRESS " +
            "tournaments whose bracket->>'championId' is set and " +
            "which have been stale longer than the recovery grace");
    }

    check("D2 recovery finalised the tournament",
        (await tournamentRow(cup.id)).status === "FINISHED",
        `still ${(await tournamentRow(cup.id)).status} - no ` +
        "production path retries finalize() after the " +
        "fire-and-forget chain in advanceTournament() fails");

    check("D3 the champion was paid",
        (await prizeRows(cup.id)) > 0,
        `${await prizeRows(cup.id)} prize rows - the pool is ` +
        "still locked and no operator path exists short of SQL");

    check("D4 the escrow was released",
        (await escrowOutstanding(cup.id)) === 0,
        `${await escrowOutstanding(cup.id)} still outstanding ` +
        `of ${POOL}`);

    // ========================================================
    // SAFETY HARDENING - the recovery sweep must not misfire
    // ========================================================
    //
    // Everything above proves recovery WORKS. What follows proves
    // it does not work when it must not: on a half-played
    // bracket, inside the grace window, on a tournament already
    // paid, after a refused cancellation, twice, or against a live
    // finalisation running at the same moment.
    //
    // A recovery sweep that pays the wrong tournament is worse
    // than no sweep at all - the stranded case is at least
    // fixable by hand.

    /**
     * A fresh started tournament, with its own users.
     *
     * Built through the real services so each case gets an
     * independent bracket - no case can contaminate another's
     * money.
     *
     * `seats` defaults to SEATS, so every existing 4-player case
     * behaves exactly as before. It is parameterised only because
     * CASE G needs a size whose bracket pays THREE placings, and
     * ALLOWED_SIZES makes 8 the smallest of those.
     */
    async function makeStartedTournament(label, seats = SEATS) {

        const roster = [];

        for (let i = 0; i < seats; i += 1) {
            roster.push(await makeUser());
        }

        const t = await TournamentService.create({
            name: `${label} ${Date.now()}`,
            entryFeeUnits: ENTRY_FEE,
            maxPlayers: seats
        });

        for (const p of roster) {
            await TournamentService.register(t.id, p.id);
        }

        await TournamentService.start(t.id);

        return { tournament: t, roster };

    }

    /** Ages a tournament past the REAL recovery grace. */
    const age = (tid) => db.query(
        `UPDATE tournaments
         SET updated_at = NOW() - INTERVAL '30 minutes'
         WHERE id = $1`, [tid]);

    const lockedOf = async (roster) => {

        const out = [];

        for (const p of roster) {
            out.push((await wallet(p.id)).locked);
        }

        return out;

    };

    const ledgerOf = (roster) => num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE user_id = ANY($1)`,
        [roster.map((p) => p.id)]);

    // ========================================================
    section("CASE A. an INCOMPLETE tournament must not pay");
    // ========================================================
    //
    // The one mistake this sweep must never make. A tournament
    // with a half-played bracket has a null championId, so it is
    // excluded by the SQL predicate - and finalize() re-checks
    // isComplete() under its own lock anyway.

    {
        const { tournament: t, roster } =
            await makeStartedTournament("Case A Cup");

        const semis = await matchesOf(t.id);

        // ONE semi-final only. The bracket stays incomplete.
        await resolveMatch(semis[0].id, (await seatsOf(semis[0].id))[0]);

        await age(t.id);

        const lockedBefore = await lockedOf(roster);
        const ledgerBefore = await ledgerOf(roster);

        const row = await tournamentRow(t.id);

        const bracket = typeof row.bracket === "string"
            ? JSON.parse(row.bracket) : row.bracket;

        required("CA0 the bracket really is incomplete",
            bracket.championId === null,
            `championId=${bracket.championId}`);

        const swept = await TournamentService
            .reapUnfinalisedTournaments();

        const found = swept.swept.map((x) => x.tournamentId);

        check("CA1 an incomplete tournament is NOT swept",
            !found.includes(t.id),
            `scanned=${swept.scanned} swept=${JSON.stringify(found)}`);

        check("CA2 it is still IN_PROGRESS",
            (await tournamentRow(t.id)).status === "IN_PROGRESS");

        check("CA3 championId is still null",
            ((x) => (typeof x === "string" ? JSON.parse(x) : x)
                .championId)((await tournamentRow(t.id)).bracket)
            === null);

        check("CA4 no prize was paid",
            (await prizeRows(t.id)) === 0);

        check("CA5 the entire pool is still escrowed",
            (await escrowOutstanding(t.id)) === POOL,
            `${await escrowOutstanding(t.id)} of ${POOL}`);

        check("CA6 every entrant's stake is untouched",
            JSON.stringify(await lockedOf(roster)) ===
            JSON.stringify(lockedBefore),
            JSON.stringify(lockedBefore));

        check("CA7 no ledger row was written",
            (await ledgerOf(roster)) === ledgerBefore);
    }

    // ========================================================
    section("CASE B. the grace window is respected");
    // ========================================================
    //
    // The grace exists so recovery never races the live
    // finalisation that normally wins. A tournament stranded one
    // second ago must be left alone; the same tournament aged
    // past the real default must be recovered.

    {
        const { tournament: t, roster } =
            await makeStartedTournament("Case B Cup");

        const semis = await matchesOf(t.id);

        const a = (await seatsOf(semis[0].id))[0];
        const b = (await seatsOf(semis[1].id))[0];

        await resolveMatch(semis[0].id, a);
        await resolveMatch(semis[1].id, b);

        const fin = (await matchesOf(t.id))
            .find((m) => m.tournament_match_id.startsWith("r2"));

        await resolveMatch(fin.id, a);

        // ---- fresh: must NOT be recovered ----
        const fresh = await TournamentService
            .reapUnfinalisedTournaments();

        check("CB1 a FRESHLY stranded tournament is not swept",
            !fresh.swept.map((x) => x.tournamentId).includes(t.id),
            `scanned=${fresh.scanned} - the live path must be ` +
            "given its chance to finalise first");

        check("CB2 it is still IN_PROGRESS",
            (await tournamentRow(t.id)).status === "IN_PROGRESS");

        check("CB3 no prize was paid yet",
            (await prizeRows(t.id)) === 0);

        check("CB4 the pool is still escrowed",
            (await escrowOutstanding(t.id)) === POOL);

        // ---- aged past the REAL default grace ----
        await age(t.id);

        const aged = await TournamentService
            .reapUnfinalisedTournaments();

        check("CB5 the SAME tournament IS swept once stale",
            aged.swept.map((x) => x.tournamentId).includes(t.id),
            `scanned=${aged.scanned}`);

        check("CB6 and is now FINISHED",
            (await tournamentRow(t.id)).status === "FINISHED");

        check("CB7 the champion was paid",
            (await prizeRows(t.id)) > 0);

        check("CB8 the escrow was released",
            (await escrowOutstanding(t.id)) === 0,
            `${await escrowOutstanding(t.id)} outstanding`);
    }

    // ========================================================
    section("CASE C. a FINISHED tournament is never re-paid");
    // ========================================================

    {
        const { tournament: t, roster } =
            await makeStartedTournament("Case C Cup");

        const semis = await matchesOf(t.id);

        const a = (await seatsOf(semis[0].id))[0];
        const b = (await seatsOf(semis[1].id))[0];

        await resolveMatch(semis[0].id, a);
        await resolveMatch(semis[1].id, b);

        const fin = (await matchesOf(t.id))
            .find((m) => m.tournament_match_id.startsWith("r2"));

        await resolveMatch(fin.id, a);

        // Finalise through the NORMAL production path.
        required("CC0 the tournament finalised normally",
            (await TournamentService.finalize(t.id)).success === true);

        const after = {
            status: (await tournamentRow(t.id)).status,
            prizes: await prizeRows(t.id),
            ledger: await ledgerOf(roster),
            escrow: await escrowOutstanding(t.id),
            locked: await lockedOf(roster),
            balances: await Promise.all(
                roster.map((p) => wallet(p.id)))
        };

        check("CC1 it is FINISHED", after.status === "FINISHED");

        check("CC2 the escrow is settled",
            after.escrow === 0, String(after.escrow));

        await age(t.id);

        for (let i = 0; i < 3; i += 1) {
            await TournamentService.reapUnfinalisedTournaments();
        }

        check("CC3 repeated sweeps add NO prize rows",
            (await prizeRows(t.id)) === after.prizes,
            `${after.prizes} -> ${await prizeRows(t.id)}`);

        check("CC4 no additional wallet transactions",
            (await ledgerOf(roster)) === after.ledger,
            `${after.ledger} -> ${await ledgerOf(roster)}`);

        check("CC5 every balance is unchanged",
            JSON.stringify(await Promise.all(
                roster.map((p) => wallet(p.id)))) ===
            JSON.stringify(after.balances));

        check("CC6 the escrow stays settled",
            (await escrowOutstanding(t.id)) === after.escrow);

        check("CC7 it is still FINISHED",
            (await tournamentRow(t.id)).status === "FINISHED");
    }

    // ========================================================
    section("CASE D. a started tournament refuses cancel(); " +
        "recovery pays it once");
    // ========================================================
    //
    // Not a formality. This case was written when cancel() guarded
    // only CANCELLED and FINISHED, so a tournament could be
    // cancelled and refunded AFTER its bracket completed - and if
    // recovery then paid prizes on top of those refunds, the pool
    // would be paid out twice.
    //
    // ---- P1F-100: the P1F-81 contract ----
    // cancel() now refuses a started tournament with
    // TOURNAMENT_IN_PROGRESS, so that double payout can no longer be
    // set up. On the same completed-but-unpaid fixture, and with the
    // same operator cancel() call, this case now proves the two
    // halves of the guarantee:
    //
    //   - the refusal is TOTAL: no refund, no status change, no
    //     escrow change, no wallet movement, no ledger row;
    //   - recovery then treats the tournament as what it still is -
    //     decided and unpaid - and pays the pool EXACTLY once, with
    //     no refund beside it.
    //
    // ---- NOT COVERED HERE ----
    // "Recovery ignores a CANCELLED started tournament" cannot be
    // set up from this fixture any more: with the bracket complete
    // there is no live match, so neither cancel() nor
    // cancelForDoubleAbandonment() can cancel it. A tournament
    // cancelled by cancelForDoubleAbandonment() has no champion, so
    // the recovery sweep's own predicate already excludes it; no
    // test here exercises that combination.
    //
    // The whole case runs inside its own try, and nothing in it is
    // required(): whatever happens here, CASES E, F and G still run.

    {
        try {

            const { tournament: t, roster } =
                await makeStartedTournament("Case D Cup");

            const semis = await matchesOf(t.id);

            const a = (await seatsOf(semis[0].id))[0];
            const b = (await seatsOf(semis[1].id))[0];

            await resolveMatch(semis[0].id, a);
            await resolveMatch(semis[1].id, b);

            const fin = (await matchesOf(t.id))
                .find((m) => m.tournament_match_id.startsWith("r2"));

            await resolveMatch(fin.id, a);

            // Everything a refused cancellation must leave alone, read
            // fresh. Escrow amounts are compared as the text PostgreSQL
            // returns; balances come from this file's existing wallet()
            // reader.
            const caseDState = async () => {

                const row = await one(
                    `SELECT status, bracket, completed_at
                     FROM tournaments WHERE id = $1`, [t.id]);

                const bracket = typeof row.bracket === "string"
                    ? JSON.parse(row.bracket) : row.bracket;

                return {
                    status: row.status,
                    championId: bracket ? bracket.championId : null,
                    completedAt: row.completed_at === null
                        ? null
                        : new Date(row.completed_at).toISOString(),
                    players: (await db.query(
                        `SELECT user_id::text AS user_id, status
                         FROM tournament_players
                         WHERE tournament_id = $1
                         ORDER BY user_id::text`, [t.id])).rows,
                    escrows: (await db.query(
                        `SELECT id::text AS id, user_id::text AS user_id,
                                amount::text AS amount,
                                released_amount::text AS released,
                                status
                         FROM escrows WHERE tournament_id = $1
                         ORDER BY id::text`, [t.id])).rows,
                    balances: await Promise.all(
                        roster.map((p) => wallet(p.id))),
                    ledger: await ledgerOf(roster),
                    prizes: await prizeRows(t.id),
                    refunds: await num(
                        `SELECT COUNT(*)::int AS n FROM wallet_transactions
                         WHERE type = 'TOURNAMENT_REFUND'
                         AND reference_id = $1`, [t.id]),
                    outstanding: await escrowOutstanding(t.id)
                };

            };

            const before = await caseDState();

            check("CD0.0 baseline: a started tournament with a complete " +
                "bracket - IN_PROGRESS, champion decided, nothing paid " +
                "or refunded, every escrow LOCKED, the whole pool " +
                "outstanding, one fee locked per entrant",
                before.status === "IN_PROGRESS" &&
                before.championId === a &&
                before.prizes === 0 &&
                before.refunds === 0 &&
                before.outstanding === POOL &&
                before.escrows.length === SEATS &&
                before.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0") &&
                before.balances.every((w) => w.locked === ENTRY_FEE),
                JSON.stringify(before));

            // The SAME operator call the case always made.
            const cancelled = await TournamentService.cancel(t.id, {
                reason: "Operator cancelled after completion."
            });

            check("CD0 cancel() REFUSES the started tournament with " +
                "exactly { success:false, reason:TOURNAMENT_IN_PROGRESS, " +
                "status:IN_PROGRESS } (P1F-81)",
                Boolean(cancelled) &&
                cancelled.success === false &&
                cancelled.reason === "TOURNAMENT_IN_PROGRESS" &&
                cancelled.status === "IN_PROGRESS" &&
                Object.keys(cancelled).sort().join(",") ===
                    "reason,status,success",
                JSON.stringify(cancelled));

            const afterRefusal = await caseDState();

            const unchanged = (key) =>
                JSON.stringify(before[key]) ===
                JSON.stringify(afterRefusal[key]);

            check("CD0a the refusal refunded nobody: no refund row, no " +
                "prize row, and no new ledger row of any kind",
                afterRefusal.refunds === 0 &&
                unchanged("prizes") &&
                unchanged("ledger"),
                JSON.stringify({
                    refunds: afterRefusal.refunds,
                    ledger: [before.ledger, afterRefusal.ledger]
                }));

            check("CD0b the refusal changed no status: still " +
                "IN_PROGRESS with the same champion and completion " +
                "time, every player row unchanged, nobody WITHDRAWN",
                unchanged("status") &&
                unchanged("championId") &&
                unchanged("completedAt") &&
                unchanged("players") &&
                afterRefusal.players.every((p) =>
                    p.status !== "WITHDRAWN"),
                JSON.stringify({
                    before: before.players,
                    after: afterRefusal.players
                }));

            check("CD0c the refusal changed no escrow: every escrow row " +
                "identical and the whole pool still outstanding",
                unchanged("escrows") &&
                afterRefusal.outstanding === POOL,
                JSON.stringify(afterRefusal.escrows));

            check("CD0d the refusal moved no wallet balance, available " +
                "or locked",
                unchanged("balances"),
                JSON.stringify({
                    before: before.balances,
                    after: afterRefusal.balances
                }));

            // ---- recovery, run exactly as this case always ran it ----
            const totalOf = (balances) => balances.reduce(
                (n, w) => n + w.available + w.locked, 0);

            await age(t.id);

            const swept = await TournamentService
                .reapUnfinalisedTournaments();

            const sweptIds = swept.swept.map((x) => x.tournamentId);

            check("CD1 the recovery sweep treats the tournament as what " +
                "it still is - decided and unpaid - and discovers it",
                sweptIds.includes(t.id),
                `scanned=${swept.scanned} ` +
                `swept=${JSON.stringify(sweptIds)}`);

            const recovered = await caseDState();

            check("CD2 recovery finalised it: FINISHED",
                recovered.status === "FINISHED",
                String(recovered.status));

            const prizeTotal = await num(
                `SELECT COALESCE(SUM(amount), 0)::bigint AS n
                 FROM wallet_transactions
                 WHERE type = 'TOURNAMENT_PRIZE'
                 AND reference_id = $1`, [t.id]);

            const doubledPrizes = await num(
                `SELECT COUNT(*)::int AS n FROM (
                     SELECT user_id FROM wallet_transactions
                     WHERE type = 'TOURNAMENT_PRIZE'
                     AND reference_id = $1
                     GROUP BY user_id HAVING COUNT(*) > 1
                 ) d`, [t.id]);

            // Re-baselined 2026-12-13 (fee + winner takes all,
            // decided 2026-12-06): the prizes total the NET pool,
            // one row for the one placing paid, no refund.
            check("CD3 the pool was paid out EXACTLY once - as prizes " +
                "totalling the net pool, one row per winner, and no refund " +
                "on top or beside them",
                recovered.refunds === 0 &&
                prizeTotal === NET_POOL &&
                doubledPrizes === 0,
                `refunds=${recovered.refunds} prizes=${prizeTotal} ` +
                `of ${NET_POOL} doubled=${doubledPrizes}`);

            check("CD4 every escrow was released",
                recovered.outstanding === 0,
                `${recovered.outstanding} outstanding`);

            // Re-baselined 2026-12-13 (fee decided 2026-12-06):
            // the roster holds the starting balances less the
            // 10% fee, which sits in platform_fees (migration
            // 037) - money is conserved across players +
            // platform, not across players alone.
            const cdFee = await num(
                `SELECT COALESCE(SUM(fee_units), 0)::bigint AS n
                 FROM platform_fees
                 WHERE source_kind = 'TOURNAMENT' AND source_id = $1`,
                [t.id]);

            check("CD5 no money was created or destroyed across the " +
                "roster",
                totalOf(recovered.balances) + cdFee ===
                    totalOf(before.balances) &&
                cdFee === PLATFORM_FEE,
                `${totalOf(before.balances)} -> ` +
                `${totalOf(recovered.balances)} + ${cdFee}`);

        } catch (error) {

            check("CD.ERR the CASE D case ran to completion", false,
                error && error.message);

        }
    }

    // ========================================================
    section("CASE E. repeated recovery pays exactly once");
    // ========================================================

    {
        const { tournament: t, roster } =
            await makeStartedTournament("Case E Cup");

        const semis = await matchesOf(t.id);

        const a = (await seatsOf(semis[0].id))[0];
        const b = (await seatsOf(semis[1].id))[0];

        await resolveMatch(semis[0].id, a);
        await resolveMatch(semis[1].id, b);

        const fin = (await matchesOf(t.id))
            .find((m) => m.tournament_match_id.startsWith("r2"));

        await resolveMatch(fin.id, a);

        await age(t.id);

        const first = await TournamentService
            .reapUnfinalisedTournaments();

        check("CE1 the first sweep finalises and pays",
            first.swept.map((x) => x.tournamentId).includes(t.id) &&
            (await prizeRows(t.id)) > 0);

        const afterFirst = {
            prizes: await prizeRows(t.id),
            ledger: await ledgerOf(roster),
            balances: await Promise.all(
                roster.map((p) => wallet(p.id)))
        };

        // Three more sweeps, each re-aged so staleness is never
        // the reason they decline.
        for (let i = 0; i < 3; i += 1) {
            await age(t.id);
            await TournamentService.reapUnfinalisedTournaments();
        }

        check("CE2 later sweeps create no additional payouts",
            (await prizeRows(t.id)) === afterFirst.prizes,
            `${afterFirst.prizes} -> ${await prizeRows(t.id)}`);

        check("CE3 no duplicate prize row per player",
            (await num(
                `SELECT COUNT(*)::int AS n FROM (
                     SELECT user_id FROM wallet_transactions
                     WHERE type = 'TOURNAMENT_PRIZE'
                     AND reference_id = $1
                     GROUP BY user_id HAVING COUNT(*) > 1
                 ) d`, [t.id])) === 0);

        check("CE4 no additional ledger rows at all",
            (await ledgerOf(roster)) === afterFirst.ledger);

        check("CE5 balances are unchanged after the first payout",
            JSON.stringify(await Promise.all(
                roster.map((p) => wallet(p.id)))) ===
            JSON.stringify(afterFirst.balances));

        // Re-baselined 2026-12-13 (fee + winner takes all,
        // decided 2026-12-06): the total paid is the net pool.
        check("CE6 total paid equals the net pool exactly",
            (await num(
                `SELECT COALESCE(SUM(amount), 0)::bigint AS n
                 FROM wallet_transactions
                 WHERE type = 'TOURNAMENT_PRIZE'
                 AND reference_id = $1`, [t.id])) === NET_POOL,
            `paid vs net pool ${NET_POOL}`);

        check("CE7 all escrow is released",
            (await escrowOutstanding(t.id)) === 0);

        check("CE8 it remains FINISHED",
            (await tournamentRow(t.id)).status === "FINISHED");
    }

    // ========================================================
    section("CASE F. live finalise vs recovery - one payout");
    // ========================================================
    //
    // The most important case. Both paths call finalize(), which
    // takes the tournament row FOR UPDATE. Whichever transaction
    // gets the lock first wins; the other reads FINISHED and
    // returns alreadyFinalized, paying nobody.
    //
    // No new lock is added and finalize() is untouched - this
    // proves the EXISTING protection is sufficient.

    {
        const { tournament: t, roster } =
            await makeStartedTournament("Case F Cup");

        const semis = await matchesOf(t.id);

        const a = (await seatsOf(semis[0].id))[0];
        const b = (await seatsOf(semis[1].id))[0];

        await resolveMatch(semis[0].id, a);
        await resolveMatch(semis[1].id, b);

        const fin = (await matchesOf(t.id))
            .find((m) => m.tournament_match_id.startsWith("r2"));

        await resolveMatch(fin.id, a);

        await age(t.id);

        const totalBefore = await num(
            `SELECT COALESCE(SUM(available_balance + locked_balance),
             0)::bigint AS n FROM wallets WHERE user_id = ANY($1)`,
            [roster.map((p) => p.id)]);

        // Fired together, deliberately un-awaited between, so both
        // are in flight at the same moment.
        const [direct, sweep] = await Promise.all([
            TournamentService.finalize(t.id),
            TournamentService.reapUnfinalisedTournaments()
        ]);

        check("CF1 the tournament is FINISHED",
            (await tournamentRow(t.id)).status === "FINISHED");

        // Exactly one of the two did the paying. Either ordering
        // is legitimate; both paying is not.
        const sweepPaid = sweep.swept
            .map((x) => x.tournamentId).includes(t.id);

        const directPaid = direct.success === true &&
            direct.alreadyFinalized !== true;

        check("CF2 EXACTLY ONE path performed the payout",
            (sweepPaid ? 1 : 0) + (directPaid ? 1 : 0) === 1,
            `sweepPaid=${sweepPaid} directPaid=${directPaid} ` +
            `direct=${JSON.stringify({
                success: direct.success,
                alreadyFinalized: direct.alreadyFinalized
            })}`);

        check("CF3 no duplicate prize row per player",
            (await num(
                `SELECT COUNT(*)::int AS n FROM (
                     SELECT user_id FROM wallet_transactions
                     WHERE type = 'TOURNAMENT_PRIZE'
                     AND reference_id = $1
                     GROUP BY user_id HAVING COUNT(*) > 1
                 ) d`, [t.id])) === 0);

        // Re-baselined 2026-12-13 (fee + winner takes all,
        // decided 2026-12-06): the total paid is the net pool.
        check("CF4 total paid equals the net pool exactly",
            (await num(
                `SELECT COALESCE(SUM(amount), 0)::bigint AS n
                 FROM wallet_transactions
                 WHERE type = 'TOURNAMENT_PRIZE'
                 AND reference_id = $1`, [t.id])) === NET_POOL);

        check("CF5 all escrow is released",
            (await escrowOutstanding(t.id)) === 0,
            `${await escrowOutstanding(t.id)} outstanding`);

        // The conservation check: entry fees left these wallets
        // and the net pool came back. Nothing was created or lost.
        // Re-baselined 2026-12-13 (fee decided 2026-12-06): the
        // 10% fee sits in platform_fees, so it counts too.
        const cfFee = await num(
            `SELECT COALESCE(SUM(fee_units), 0)::bigint AS n
             FROM platform_fees
             WHERE source_kind = 'TOURNAMENT' AND source_id = $1`,
            [t.id]);

        check("CF6 no money was created or destroyed",
            (await num(
                `SELECT COALESCE(SUM(available_balance +
                 locked_balance), 0)::bigint AS n FROM wallets
                 WHERE user_id = ANY($1)`,
                [roster.map((p) => p.id)])) + cfFee === totalBefore &&
            cfFee === PLATFORM_FEE,
            `${totalBefore} -> ${await num(
                `SELECT COALESCE(SUM(available_balance +
                 locked_balance), 0)::bigint AS n FROM wallets
                 WHERE user_id = ANY($1)`,
                [roster.map((p) => p.id)])} + ${cfFee}`);

        check("CF7 no stranded escrow anywhere in this tournament",
            (await num(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE tournament_id = $1
                 AND amount <> released_amount`, [t.id])) === 0);
    }

    // ========================================================
    section("CASE G. eight players, ONE placing - winner takes all");
    // ========================================================
    //
    // Every other tournament in this repository's E2E suites is
    // four players, which pays ONE placing. Eight is the largest
    // bracket this suite drives, and it is the better test for
    // the escrow-spanning loop: with eight escrows of 2,000,000
    // the champion's 14,400,000 spans 7.2 of them - a
    // segmentation the four-player tests never produce, and the
    // Phase 6F ledger bug lived in exactly that loop.
    //
    // Re-baselined 2026-12-13 (fee + winner takes all, decided
    // 2026-12-06): the old case paid THREE placings (70/20/5/5
    // of the full pool - four rows, the third tied between the
    // two semi-final losers). The champion now takes the whole
    // net pool and nobody else is paid.
    //
    // Amounts are hardcoded rather than recomputed from the
    // production splitter. Asking the module under test what it
    // expects would assert nothing.

    {
        const SEATS_8 = 8;
        const POOL_8 = ENTRY_FEE * SEATS_8;          // 16,000,000

        const PLATFORM_FEE_8 = 1_600_000;            // 10% of POOL_8
        const NET_POOL_8 = POOL_8 - PLATFORM_FEE_8;  // 14,400,000
        const FIRST = 14_400_000;                    // winner takes all

        const { tournament: t, roster } =
            await makeStartedTournament("Case G Cup", SEATS_8);

        required("CG0 eight entrants were registered",
            (await num(
                `SELECT COUNT(*)::int AS n FROM tournament_players
                 WHERE tournament_id = $1`, [t.id])) === SEATS_8,
            String(await num(
                `SELECT COUNT(*)::int AS n FROM tournament_players
                 WHERE tournament_id = $1`, [t.id])));

        check("CG1 the pool is the eight-player pool",
            (await escrowOutstanding(t.id)) === POOL_8,
            `${await escrowOutstanding(t.id)} vs ${POOL_8}`);

        const totalBefore = await num(
            `SELECT COALESCE(SUM(available_balance + locked_balance),
             0)::bigint AS n FROM wallets WHERE user_id = ANY($1)`,
            [roster.map((p) => p.id)]);

        // ---- drive the REAL bracket to completion ----
        //
        // Nothing is written into the bracket by hand. Each round
        // is discovered from the matches the SERVER created, and
        // resolved through resolveMatch -> recordMatchResult, so
        // advancement and seeding are entirely production's.
        //
        // The lower seat always wins, purely so the outcome is
        // deterministic.
        let resolved = 0;

        for (let guard = 0; guard < 32; guard += 1) {

            const open = (await matchesOf(t.id))
                .filter((m) => m.status !== "FINISHED");

            if (open.length === 0) {
                break;
            }

            for (const m of open) {

                const seats = await seatsOf(m.id);

                if (seats.length !== 2) {
                    continue;
                }

                await resolveMatch(m.id, seats[0]);

                resolved += 1;

            }

        }

        check("CG2 exactly seven matches were resolved",
            resolved === 7, `${resolved} - an 8-bracket is 4+2+1`);

        const row = await tournamentRow(t.id);

        const bracket = typeof row.bracket === "string"
            ? JSON.parse(row.bracket) : row.bracket;

        required("CG3 the bracket produced a champion",
            bracket.championId !== null,
            "the bracket never completed");

        check("CG4 the champion is one of the entrants",
            roster.some((p) => p.id === bracket.championId));

        // ---- finalise through the production path ----
        const fin = await TournamentService.finalize(t.id);

        required("CG5 finalisation succeeded",
            fin.success === true, JSON.stringify(fin));

        check("CG6 the tournament is FINISHED",
            (await tournamentRow(t.id)).status === "FINISHED");

        // ---- THE POINT OF THIS CASE ----
        const prizes = (await db.query(
            `SELECT user_id, amount FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE' AND reference_id = $1
             ORDER BY amount DESC, user_id ASC`,
            [t.id])).rows.map((r) => ({
                userId: r.user_id, amount: Number(r.amount)
            }));

        // Re-baselined 2026-12-13 (winner takes all, decided
        // 2026-12-06): one placing is paid, so one prize row.
        check("CG7 there is EXACTLY ONE prize row",
            prizes.length === 1,
            `${prizes.length} - winner takes all: ` +
            JSON.stringify(prizes.map((p) => p.amount)));

        check("CG8 first place received 14,400,000",
            prizes[0] && prizes[0].amount === FIRST,
            String(prizes[0] && prizes[0].amount));

        // Re-baselined 2026-12-13 (winner takes all, decided
        // 2026-12-06): there is no second placing to pay.
        check("CG9 there is no second-place row",
            prizes.length === 1,
            JSON.stringify(prizes.map((p) => p.amount)));

        // Re-baselined 2026-12-13 (winner takes all, decided
        // 2026-12-06): there are no third-place rows either.
        check("CG10 there are no third-place rows",
            prizes.length === 1,
            JSON.stringify(prizes.map((p) => p.amount)));

        check("CG11 the champion is the one paid first place",
            prizes[0] && prizes[0].userId === bracket.championId,
            `${prizes[0] && prizes[0].userId} vs ` +
            String(bracket.championId));

        // ---- conservation ----
        // Re-baselined 2026-12-13 (fee + winner takes all,
        // decided 2026-12-06): the prizes total the net pool.
        check("CG12 total paid equals the net pool EXACTLY",
            prizes.reduce((n, p) => n + p.amount, 0) === NET_POOL_8,
            `${prizes.reduce((n, p) => n + p.amount, 0)} vs ` +
            `${NET_POOL_8}`);

        check("CG13 no single payout exceeds the pool",
            prizes.every((p) => p.amount <= POOL_8) &&
            prizes.every((p) => p.amount > 0),
            JSON.stringify(prizes.map((p) => p.amount)));

        check("CG14 each recipient has exactly ONE prize row",
            new Set(prizes.map((p) => p.userId)).size ===
            prizes.length,
            JSON.stringify(prizes.map((p) => p.userId)));

        // Re-baselined 2026-12-13 (winner takes all, decided
        // 2026-12-06): one player was paid.
        check("CG15 one player was paid",
            new Set(prizes.map((p) => p.userId)).size === 1);

        // ---- escrow and ledger ----
        check("CG16 every escrow row is fully released",
            (await num(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE tournament_id = $1
                 AND amount <> released_amount`, [t.id])) === 0);

        check("CG17 nothing is left outstanding",
            (await escrowOutstanding(t.id)) === 0,
            `${await escrowOutstanding(t.id)} outstanding`);

        check("CG18 no duplicate prize ledger row for any player",
            (await num(
                `SELECT COUNT(*)::int AS n FROM (
                     SELECT user_id FROM wallet_transactions
                     WHERE type = 'TOURNAMENT_PRIZE'
                     AND reference_id = $1
                     GROUP BY user_id HAVING COUNT(*) > 1
                 ) d`, [t.id])) === 0);

        check("CG19 exactly eight entry-fee rows, one per entrant",
            (await num(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE type = 'TOURNAMENT_ENTRY'
                 AND reference_id = $1`, [t.id])) === SEATS_8);

        // ---- wallets ----
        check("CG20 no stake remains locked",
            (await num(
                `SELECT COALESCE(SUM(locked_balance), 0)::bigint
                 AS n FROM wallets WHERE user_id = ANY($1)`,
                [roster.map((p) => p.id)])) === 0,
            "every entry fee left escrow at finalisation");

        // Conservation across the whole roster: the eight stakes
        // went out and the net pool came back. Re-baselined
        // 2026-12-13 (fee decided 2026-12-06): the 10% fee sits
        // in platform_fees, so it counts toward conservation.
        const cgFee = await num(
            `SELECT COALESCE(SUM(fee_units), 0)::bigint AS n
             FROM platform_fees
             WHERE source_kind = 'TOURNAMENT' AND source_id = $1`,
            [t.id]);

        check("CG21 no money was created or destroyed",
            (await num(
                `SELECT COALESCE(SUM(available_balance +
                 locked_balance), 0)::bigint AS n FROM wallets
                 WHERE user_id = ANY($1)`,
                [roster.map((p) => p.id)])) + cgFee === totalBefore &&
            cgFee === PLATFORM_FEE_8,
            `${totalBefore} -> ${await num(
                `SELECT COALESCE(SUM(available_balance +
                 locked_balance), 0)::bigint AS n FROM wallets
                 WHERE user_id = ANY($1)`,
                [roster.map((p) => p.id)])} + ${cgFee}`);

        check("CG22 the champion's balance rose by their prize",
            (await wallet(bracket.championId)).available ===
            START_BALANCE - ENTRY_FEE + FIRST,
            `${(await wallet(bracket.championId)).available} vs ` +
            `${START_BALANCE - ENTRY_FEE + FIRST}`);

        {
            // A player who won nothing is down exactly their stake.
            const paidIds = new Set(prizes.map((p) => p.userId));

            const unpaid = roster.find((p) => !paidIds.has(p.id));

            check("CG23 an unpaid entrant is down exactly one stake",
                unpaid &&
                (await wallet(unpaid.id)).available ===
                START_BALANCE - ENTRY_FEE &&
                (await wallet(unpaid.id)).locked === 0,
                unpaid
                    ? JSON.stringify(await wallet(unpaid.id))
                    : "no unpaid entrant found");
        }
    }

    // ========================================================
    section("E. the run stayed on the disposable scratch database");
    // ========================================================

    {
        // CP534T: was a production row-count census. Production
        // is another server now; this proves where the run was.
        const proof = await scratchConnectionProof(db, scratch);

        check("E1 the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));
    }

} catch (error) {

    failed += 1;

    console.error(`\n  ERROR  ${error.message}\n`);
    console.error(error.stack);

} finally {

    // Phase 3 teardown order: close, probe, then drop.

    if (db) {
        await db.end().catch(() => {});
    }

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

    check("Z2 the application pool was closed before the drop",
        appPoolClosed === true);

    check("Z3 no connection to the scratch database lingers",
        lingering === 0,
        lingering === null
            ? "could not probe pg_stat_activity"
            : `${lingering} still attached after ` +
              `${probeAttempts} probe(s) over ${probeWaitedMs} ms`);

    try {

        const scratchCleanup = await cleanupScratchDatabase(scratch);

        check("Z4 the scratch database was dropped",
            scratchCleanup.dropped);

    } catch (error) {

        check("Z4 the scratch database was dropped", false,
            `${error.message} - drop by hand: ` +
            `DROP DATABASE "${scratch}";`);

    }

    console.log(`\n  scratch: ${scratch}`);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
