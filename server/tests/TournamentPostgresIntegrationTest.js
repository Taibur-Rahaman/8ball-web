// ============================================================
// TOURNAMENT - REAL POSTGRESQL INTEGRATION
// ============================================================
//
// Everything steps 6A-6D asserted STRUCTURALLY, executed for
// real: a complete 4-player paid tournament from registration to
// prize payout, plus the concurrency and refund races.
//
// ---- WHY THIS FILE EXISTS ----
// Every money claim made in 6A-6D was structural - a regex over
// source text. A structural claim about exactly-once behaviour
// is a claim about what the code SAYS, not about what two
// concurrent transactions actually DO. This is the file that
// decides whether those claims are true.
//
// ---- DATABASE SAFETY ----
// Runs inside a DISPOSABLE scratch database created by the
// existing harness, never the configured one. assertNotProduction
// refuses any name that is - or resembles - production, and
// redirectProcessToScratch runs BEFORE any application module is
// imported, so the services under test physically cannot reach
// production data: their Pool is constructed from the redirected
// DB_NAME. Assertion 0 proves that rather than assuming it. The
// database is dropped in `finally`, pass or fail.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this file exits 2 having run NO
// assertions, and the runner reports SKIPPED. Nothing in here
// may be reported as verified unless it actually executed.
//
// Run: node server/tests/TournamentPostgresIntegrationTest.js

import "dotenv/config";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    originalDatabaseName,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

// 2 USDT - a real tier from the stake allowlist, not a made-up
// number, so the entry fee passes isAllowedEntryFee().
const ENTRY_FEE = 2_000_000;
const START_BALANCE = 50_000_000;
const POOL = ENTRY_FEE * 4;

// A 4-player bracket pays ONE placing - the champion takes the
// whole net pool (winner takes all, decided 2026-12-06) after
// the 10% platform fee. Hardcoded on purpose: importing the
// module under test to compute its own expected answer would
// assert nothing. Re-baselined 2026-12-13: the old 70/20/10
// split (renormalised to 7778/2222 bps for a 4-player field)
// predates that decision.
const PLATFORM_FEE = 800_000;
const NET_POOL = POOL - PLATFORM_FEE;
const CHAMPION_PRIZE = 7_200_000;
const RUNNER_UP_PRIZE = 0;

console.log("\nTOURNAMENT POSTGRESQL INTEGRATION\n");

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO tournament money assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about money\n" +
        "  conservation, exactly-once payout or concurrency is\n" +
        "  supported by this run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;
let appPool = null;

try {

    await migrateScratchDatabase(scratch);

    // MUST precede every service import below.
    redirectProcessToScratch(scratch);

    const TournamentService =
        (await import("../services/TournamentService.js")).default;

    const MatchSettlementService =
        (await import("../services/MatchSettlementService.js"))
            .default;

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    section("0. the services are pointed at the scratch database");

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("0a the service Pool is on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    check("0b it is NOT the configured production database",
        here.rows[0].db !== productionName,
        `${here.rows[0].db} vs ${productionName}`);

    // --------------------------------------------------------
    // fixtures
    // --------------------------------------------------------

    let seq = 0;

    async function makeUser(label) {

        seq += 1;

        const tag = `tpi_${label}_${seq}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const id = created.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`,
            [id, START_BALANCE]);

        return id;

    }

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    const wallet = async (userId) => {

        const row = await one(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);

        return {
            available: Number(row.available_balance),
            locked: Number(row.locked_balance)
        };

    };

    const ledgerRows = (userId, type, referenceId) => num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE user_id = $1 AND type = $2 AND reference_id = $3`,
        [userId, type, referenceId]);

    const matchesOf = async (tournamentId) =>
        (await db.query(
            `SELECT id, tournament_match_id, entry_fee, status
             FROM matches WHERE tournament_id = $1
             ORDER BY tournament_match_id`,
            [tournamentId])).rows;

    const seatsOf = async (matchId) =>
        (await db.query(
            `SELECT user_id FROM match_players
             WHERE match_id = $1 ORDER BY seat_number`,
            [matchId])).rows.map((r) => r.user_id);

    /**
     * A bracket match is created WAITING; the socket layer moves
     * it to PLAYING when both players are in, and settleMatch
     * settles ONLY a PLAYING match. So the test has to do what
     * the live server does rather than settle a WAITING row -
     * doing otherwise would quietly skip the status guard that
     * exists to stop a player paying themselves without playing.
     */
    const startPlaying = (matchId) => db.query(
        `UPDATE matches SET status = 'PLAYING', started_at = NOW()
         WHERE id = $1`, [matchId]);

    /**
     * Plays one bracket match through the REAL funnel: the same
     * settleMatch the socket layer calls, then the same
     * recordMatchResult server.js's advanceTournament calls.
     */
    async function playMatch(matchId, winnerId) {

        await startPlaying(matchId);

        const settled = await MatchSettlementService
            .settleMatch(matchId, winnerId);

        const advanced = await TournamentService
            .recordMatchResult(matchId);

        return { settled, advanced };

    }

    // ========================================================
    section("A. registration collects real money");
    // ========================================================

    const cup = await TournamentService.create({
        name: "Integration Cup",
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: 4
    });

    check("A1 the tournament opens in REGISTRATION",
        cup.status === "REGISTRATION", cup.status);

    check("A2 at the requested entry fee",
        cup.entryFeeUnits === ENTRY_FEE,
        String(cup.entryFeeUnits));

    const players = [];

    for (let i = 0; i < 4; i += 1) {
        players.push(await makeUser(`p${i + 1}`));
    }

    for (let i = 0; i < 4; i += 1) {

        const was = await wallet(players[i]);

        const result =
            await TournamentService.register(cup.id, players[i]);

        check(`A3.${i + 1} player ${i + 1} registered`,
            result.success === true, String(result.reason));

        const now = await wallet(players[i]);

        check(`A4.${i + 1} debited EXACTLY the entry fee`,
            was.available - now.available === ENTRY_FEE,
            `${was.available} -> ${now.available}`);

        check(`A5.${i + 1} locked EXACTLY the entry fee`,
            now.locked - was.locked === ENTRY_FEE,
            `${was.locked} -> ${now.locked}`);

        check(`A6.${i + 1} exactly one entry ledger row`,
            await ledgerRows(
                players[i], "TOURNAMENT_ENTRY", cup.id) === 1);

    }

    const full = await TournamentService.getTournament(cup.id);

    check("A7 the tournament closed itself as FULL",
        full.status === "FULL", full.status);

    check("A8 four players are registered",
        full.registeredPlayers === 4,
        String(full.registeredPlayers));

    check("A9 the prize pool is four entry fees",
        full.prizePoolUnits === POOL,
        `${full.prizePoolUnits} vs ${POOL}`);

    check("A10 exactly four tournament escrows exist",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1`, [cup.id]) === 4);

    check("A11 no tournament escrow carries a match id",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND match_id IS NOT NULL`,
            [cup.id]) === 0);

    check("A12 the escrowed total equals the pool",
        await num(
            `SELECT COALESCE(SUM(amount), 0)::bigint AS n
             FROM escrows WHERE tournament_id = $1`,
            [cup.id]) === POOL);

    check("A13 every escrow is LOCKED with nothing released",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1
             AND (status <> 'LOCKED' OR released_amount <> 0)`,
            [cup.id]) === 0);

    // ========================================================
    section("B. registration refuses what it must");
    // ========================================================

    const duplicate =
        await TournamentService.register(cup.id, players[0]);

    check("B1 a duplicate registration is refused",
        duplicate.success === false, String(duplicate.reason));

    check("B2 and no second escrow was created",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND user_id = $2`,
            [cup.id, players[0]]) === 1);

    check("B3 and the player was not charged twice",
        await ledgerRows(
            players[0], "TOURNAMENT_ENTRY", cup.id) === 1);

    const overflow = await makeUser("overflow");

    const fifth =
        await TournamentService.register(cup.id, overflow);

    check("B4 a fifth player is refused",
        fifth.success === false, String(fifth.reason));

    check("B5 and was not charged",
        (await wallet(overflow)).available === START_BALANCE);

    check("B6 and holds no escrow",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND user_id = $2`,
            [cup.id, overflow]) === 0);

    // ---- CONCURRENT duplicate registration ----
    //
    // The real race: two clicks, two connections, one unique
    // index. A structural test cannot see this at all.
    const raceCup = await TournamentService.create({
        name: "Race Cup",
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: 4
    });

    const racer = await makeUser("racer");

    const [raceA, raceB] = await Promise.all([
        TournamentService.register(raceCup.id, racer),
        TournamentService.register(raceCup.id, racer)
    ]);

    check("B7 concurrent same-user registration succeeds ONCE",
        [raceA.success, raceB.success]
            .filter(Boolean).length === 1,
        `${raceA.success} / ${raceB.success}`);

    check("B8 exactly one escrow exists",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND user_id = $2`,
            [raceCup.id, racer]) === 1);

    check("B9 exactly one wallet debit was written",
        await ledgerRows(
            racer, "TOURNAMENT_ENTRY", raceCup.id) === 1);

    check("B10 exactly one player row exists",
        await num(
            `SELECT COUNT(*)::int AS n FROM tournament_players
             WHERE tournament_id = $1 AND user_id = $2`,
            [raceCup.id, racer]) === 1);

    check("B11 exactly one entry fee is locked",
        (await wallet(racer)).locked === ENTRY_FEE,
        String((await wallet(racer)).locked));

    // ---- insufficient balance ----
    const poor = await makeUser("poor");

    await db.query(
        `UPDATE wallets SET available_balance = 1
         WHERE user_id = $1`, [poor]);

    const broke =
        await TournamentService.register(raceCup.id, poor);

    check("B12 insufficient balance is refused",
        broke.success === false &&
        broke.reason === "INSUFFICIENT_FUNDS",
        String(broke.reason));

    check("B13 no player row was created",
        await num(
            `SELECT COUNT(*)::int AS n FROM tournament_players
             WHERE tournament_id = $1 AND user_id = $2`,
            [raceCup.id, poor]) === 0);

    check("B14 no escrow was created",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND user_id = $2`,
            [raceCup.id, poor]) === 0);

    check("B15 no ledger row was written",
        await ledgerRows(
            poor, "TOURNAMENT_ENTRY", raceCup.id) === 0);

    check("B16 the wallet is untouched - no overdraft",
        (await wallet(poor)).available === 1 &&
        (await wallet(poor)).locked === 0);

    // ========================================================
    section("C. start seeds the bracket exactly once");
    // ========================================================

    const started = await TournamentService.start(cup.id);

    check("C1 start succeeded",
        started.success === true, String(started.reason));

    check("C2 the tournament is IN_PROGRESS",
        (await TournamentService.getTournament(cup.id)).status ===
        "IN_PROGRESS");

    let bracketMatches = await matchesOf(cup.id);

    check("C3 exactly two semi-finals were created",
        bracketMatches.length === 2,
        String(bracketMatches.length));

    check("C4 EVERY tournament match has entry_fee = 0",
        bracketMatches.every((m) => Number(m.entry_fee) === 0));

    check("C5 every tournament match carries its tournament id",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id = $1`, [cup.id]) === 2);

    check("C6 tournament matches hold ZERO match escrows",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [cup.id]) === 0);

    check("C7 no MATCH_ENTRY was charged for a bracket match",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'MATCH_ENTRY' AND reference_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [cup.id]) === 0);

    check("C8 each semi-final seats exactly two players",
        await num(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [cup.id]) === 4);

    check("C9 all four registrants are drawn, each once",
        await num(
            `SELECT COUNT(DISTINCT user_id)::int AS n
             FROM match_players WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [cup.id]) === 4);

    const restarted = await TournamentService.start(cup.id);

    check("C10 a second start is idempotent",
        restarted.success === true &&
        restarted.alreadyStarted === true);

    check("C11 and created no extra match",
        (await matchesOf(cup.id)).length === 2);

    check("C12 and charged nobody again",
        await num(
            `SELECT COALESCE(SUM(amount), 0)::bigint AS n
             FROM wallet_transactions
             WHERE type = 'TOURNAMENT_ENTRY'
             AND reference_id = $1`, [cup.id]) === POOL);

    // ========================================================
    section("D. playing the bracket advances it");
    // ========================================================

    const semiOne = bracketMatches[0];
    const semiTwo = bracketMatches[1];

    const semiOneSeats = await seatsOf(semiOne.id);

    const semiOneWinner = semiOneSeats[0];
    const semiOneLoser = semiOneSeats[1];

    const firstResult =
        await playMatch(semiOne.id, semiOneWinner);

    check("D1 settlement reports a tournament advance",
        firstResult.settled.status === "TOURNAMENT_ADVANCE",
        String(firstResult.settled.status));

    check("D2 and paid NO pot for a bracket match",
        firstResult.settled.totalPot === 0);

    check("D3 no MATCH_WIN row was written",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'MATCH_WIN' AND reference_id = $1`,
            [semiOne.id]) === 0);

    check("D4 the winner's balance did not move",
        (await wallet(semiOneWinner)).available ===
        START_BALANCE - ENTRY_FEE,
        String((await wallet(semiOneWinner)).available));

    check("D5 the bracket advanced",
        firstResult.advanced.success === true &&
        firstResult.advanced.alreadyAdvanced === false);

    check("D6 the loser is ELIMINATED",
        (await one(
            `SELECT status FROM tournament_players
             WHERE tournament_id = $1 AND user_id = $2`,
            [cup.id, semiOneLoser])).status === "ELIMINATED");

    check("D7 the final is NOT opened by one semi-final",
        (await matchesOf(cup.id)).length === 2,
        "a node with one unknown feeder is not playable");

    check("D8 the tournament is not complete",
        firstResult.advanced.tournamentComplete === false);

    const replayed =
        await TournamentService.recordMatchResult(semiOne.id);

    check("D9 a duplicate game-over advances nothing",
        replayed.success === true &&
        replayed.alreadyAdvanced === true);

    check("D10 and created no match",
        (await matchesOf(cup.id)).length === 2);

    // ---- CONCURRENT game-over on the second semi-final ----
    //
    // Both clients report the same result at the same instant.
    // Exactly one advance must happen, and exactly one final
    // must be created.
    const semiTwoSeats = await seatsOf(semiTwo.id);

    await startPlaying(semiTwo.id);

    await MatchSettlementService.settleMatch(
        semiTwo.id, semiTwoSeats[0]);

    const [advA, advB] = await Promise.all([
        TournamentService.recordMatchResult(semiTwo.id),
        TournamentService.recordMatchResult(semiTwo.id)
    ]);

    check("D11 concurrent game-overs advance EXACTLY once",
        [advA, advB].filter(
            (r) => r.success && r.alreadyAdvanced === false)
            .length === 1,
        `${advA.alreadyAdvanced} / ${advB.alreadyAdvanced}`);

    bracketMatches = await matchesOf(cup.id);

    check("D12 exactly one final exists",
        bracketMatches.length === 3,
        String(bracketMatches.length));

    const finalMatch = bracketMatches.find(
        (m) => m.tournament_match_id === "r2m0");

    check("D13 the final is a real, free tournament match",
        Boolean(finalMatch) &&
        Number(finalMatch.entry_fee) === 0);

    check("D14 the final seats exactly two players",
        (await seatsOf(finalMatch.id)).length === 2);

    check("D15 still ZERO match escrows",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [cup.id]) === 0);

    check("D16 the whole pool is still locked and unreleased",
        await num(
            `SELECT COALESCE(
                 SUM(amount - released_amount), 0)::bigint AS n
             FROM escrows WHERE tournament_id = $1`,
            [cup.id]) === POOL);

    // ========================================================
    section("E. the final pays out, once, and conserves");
    // ========================================================

    const finalSeats = await seatsOf(finalMatch.id);

    const champion = finalSeats[0];
    const runnerUp = finalSeats[1];

    const before = {};

    for (const id of players) {
        before[id] = await wallet(id);
    }

    const finalResult = await playMatch(finalMatch.id, champion);

    check("E1 the bracket reports completion",
        finalResult.advanced.tournamentComplete === true);

    check("E2 the champion is the SETTLED winner, not a claim",
        finalResult.advanced.championId === champion,
        `${finalResult.advanced.championId} vs ${champion}`);

    check("E3 nothing was paid before finalisation",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id = $1`, [cup.id]) === 0);

    const finalized = await TournamentService.finalize(cup.id);

    check("E4 finalisation succeeded",
        finalized.success === true, String(finalized.reason));

    check("E5 the tournament is FINISHED",
        (await TournamentService.getTournament(cup.id)).status ===
        "FINISHED");

    check("E6 the champion is recorded on the player row",
        (await one(
            `SELECT status FROM tournament_players
             WHERE tournament_id = $1 AND user_id = $2`,
            [cup.id, champion])).status === "CHAMPION");

    check("E7 the pool finalised equals the pool collected, the " +
        "fee is 800000 and the net pool is 7200000",
        finalized.poolUnits === POOL &&
        finalized.platformFee === PLATFORM_FEE &&
        finalized.netPoolUnits === NET_POOL,
        `${finalized.poolUnits} vs ${POOL}`);

    // ---- MONEY CONSERVATION - the point of this file ----
    const paidOut = await num(
        `SELECT COALESCE(SUM(amount), 0)::bigint AS n
         FROM wallet_transactions
         WHERE type = 'TOURNAMENT_PRIZE' AND reference_id = $1`,
        [cup.id]);

    // Re-baselined 2026-12-13 (winner takes all + 10% fee, decided
    // 2026-12-06): the prizes total the NET pool, not the gross
    // pool - the 800,000 fee sits in platform_fees.
    check("E8 SUM(payouts) == NET POOL (pool minus the 10% fee), EXACTLY",
        paidOut === NET_POOL, `${paidOut} vs ${NET_POOL}`);

    // ---- ONE PLACING, ONE ROW ----
    //
    // A prize is bigger than any single escrow, so it is drawn
    // from several. That is escrow accounting and must not reach
    // the player's history: a player who won one prize must have
    // one row for it, or counting rows can no longer tell one
    // spanning payout from a payout made twice.
    check("E8a the champion has EXACTLY ONE prize ledger row",
        await ledgerRows(
            champion, "TOURNAMENT_PRIZE", cup.id) === 1,
        String(await ledgerRows(
            champion, "TOURNAMENT_PRIZE", cup.id)));

    // Re-baselined 2026-12-13 (winner takes all, decided
    // 2026-12-06): the runner-up is paid nothing by design, so
    // there is no runner-up prize row at all.
    check("E8b the runner-up has NO prize ledger row",
        await ledgerRows(
            runnerUp, "TOURNAMENT_PRIZE", cup.id) === 0,
        String(await ledgerRows(
            runnerUp, "TOURNAMENT_PRIZE", cup.id)));

    check("E8c the tournament wrote one row for the one paid placing",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id = $1`, [cup.id]) === 1);

    check("E8d the champion's single row carries the whole prize",
        await num(
            `SELECT COALESCE(SUM(amount), 0)::bigint AS n
             FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id = $1 AND user_id = $2`,
            [cup.id, champion]) === CHAMPION_PRIZE);

    check("E8e and its balance bracket matches the movement",
        await num(
            `SELECT (balance_after - balance_before)::bigint AS n
             FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id = $1 AND user_id = $2`,
            [cup.id, champion]) === CHAMPION_PRIZE);

    const championGain =
        (await wallet(champion)).available -
        before[champion].available;

    const runnerUpGain =
        (await wallet(runnerUp)).available -
        before[runnerUp].available;

    // Re-baselined 2026-12-13 (winner takes all, decided
    // 2026-12-06): the champion takes the whole net pool; the
    // runner-up receives nothing.
    check("E9 the champion received the whole net pool",
        championGain === CHAMPION_PRIZE,
        `${championGain} vs ${CHAMPION_PRIZE}`);

    check("E10 the runner-up received nothing",
        runnerUpGain === RUNNER_UP_PRIZE,
        `${runnerUpGain} vs ${RUNNER_UP_PRIZE}`);

    check("E11 the prizes total the WHOLE net pool",
        championGain + runnerUpGain === NET_POOL,
        `${championGain + runnerUpGain} vs ${NET_POOL}`);

    const eliminated = players.filter(
        (id) => id !== champion && id !== runnerUp);

    check("E12 two players went out in the semi-finals",
        eliminated.length === 2);

    for (const id of eliminated) {

        check("E13 a semi-finalist was paid nothing",
            (await wallet(id)).available === before[id].available,
            `${before[id].available} -> ` +
            `${(await wallet(id)).available}`);

        check("E14 and holds no prize ledger row",
            await ledgerRows(id, "TOURNAMENT_PRIZE", cup.id) === 0);

    }

    check("E15 no escrow remains unreleased",
        await num(
            `SELECT COALESCE(
                 SUM(amount - released_amount), 0)::bigint AS n
             FROM escrows WHERE tournament_id = $1`,
            [cup.id]) === 0);

    check("E16 every tournament escrow is SETTLED",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND status <> 'SETTLED'`,
            [cup.id]) === 0);

    check("E17 no locked balance is stranded on any player",
        await num(
            `SELECT COALESCE(SUM(locked_balance), 0)::bigint AS n
             FROM wallets WHERE user_id = ANY($1)`,
            [players]) === 0);

    // ---- IDEMPOTENT FINALISATION ----
    const refinalized = await TournamentService.finalize(cup.id);

    check("E18 a second finalisation is idempotent",
        refinalized.success === true &&
        refinalized.alreadyFinalized === true);

    // Re-baselined 2026-12-13 (fee decided 2026-12-06): the
    // second finalisation credited nobody, so the paid total is
    // still the NET pool.
    check("E19 and credited NOBODY",
        await num(
            `SELECT COALESCE(SUM(amount), 0)::bigint AS n
             FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id = $1`, [cup.id]) === NET_POOL);

    check("E20 the champion's balance did not move again",
        (await wallet(champion)).available -
        before[champion].available === CHAMPION_PRIZE);

    check("E20a the champion STILL has exactly one prize row",
        await ledgerRows(
            champion, "TOURNAMENT_PRIZE", cup.id) === 1);

    // Re-baselined 2026-12-13 (winner takes all, decided
    // 2026-12-06): one prize row in total.
    check("E20b and the tournament still has one in total",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id = $1`, [cup.id]) === 1);

    check("E21 no escrow was released beyond its amount",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1
             AND released_amount > amount`, [cup.id]) === 0);

    // ---- CONCURRENT finalisation, on its own fixture ----
    const twinCup = await TournamentService.create({
        name: "Twin Cup",
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: 4
    });

    const twins = [];

    for (let i = 0; i < 4; i += 1) {
        twins.push(await makeUser(`t${i + 1}`));
        await TournamentService.register(twinCup.id, twins[i]);
    }

    await TournamentService.start(twinCup.id);

    for (const m of await matchesOf(twinCup.id)) {
        const seats = await seatsOf(m.id);
        await playMatch(m.id, seats[0]);
    }

    const twinFinal = (await matchesOf(twinCup.id)).find(
        (m) => m.tournament_match_id === "r2m0");

    const twinFinalSeats = await seatsOf(twinFinal.id);

    await playMatch(twinFinal.id, twinFinalSeats[0]);

    const [finA, finB] = await Promise.all([
        TournamentService.finalize(twinCup.id),
        TournamentService.finalize(twinCup.id)
    ]);

    check("E22 concurrent finalisation pays exactly once",
        [finA, finB].filter(
            (r) => r.success && r.alreadyFinalized === false)
            .length === 1,
        `${finA.alreadyFinalized} / ${finB.alreadyFinalized}`);

    // Re-baselined 2026-12-13 (fee decided 2026-12-06): the total
    // paid is the NET pool.
    check("E23 and the total paid is still exactly the net pool",
        await num(
            `SELECT COALESCE(SUM(amount), 0)::bigint AS n
             FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id = $1`, [twinCup.id]) === NET_POOL);

    check("E24 the winner has exactly one prize ledger row",
        await ledgerRows(
            twinFinalSeats[0], "TOURNAMENT_PRIZE",
            twinCup.id) === 1,
        String(await ledgerRows(
            twinFinalSeats[0], "TOURNAMENT_PRIZE", twinCup.id)));

    // Re-baselined 2026-12-13 (winner takes all, decided
    // 2026-12-06): one prize row in total.
    check("E24a a concurrent finalise wrote no extra placing row",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id = $1`, [twinCup.id]) === 1);

    check("E24b no player holds two prize rows for one tournament",
        await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT user_id FROM wallet_transactions
                 WHERE type = 'TOURNAMENT_PRIZE'
                 AND reference_id = $1
                 GROUP BY user_id HAVING COUNT(*) > 1
             ) AS doubled`, [twinCup.id]) === 0);

    check("E25 no locked balance survived the twin tournament",
        await num(
            `SELECT COALESCE(SUM(locked_balance), 0)::bigint AS n
             FROM wallets WHERE user_id = ANY($1)`,
            [twins]) === 0);

    // ========================================================
    section("F. cancellation refunds exactly once");
    // ========================================================

    const cancelCup = await TournamentService.create({
        name: "Cancel Cup",
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: 4
    });

    const cancelPlayers = [];

    for (let i = 0; i < 3; i += 1) {
        cancelPlayers.push(await makeUser(`c${i + 1}`));
        await TournamentService.register(
            cancelCup.id, cancelPlayers[i]);
    }

    const cancelled = await TournamentService.cancel(cancelCup.id);

    check("F1 cancellation succeeded",
        cancelled.success === true &&
        cancelled.alreadyCancelled === false);

    check("F2 all three players were refunded",
        cancelled.refundedPlayers === 3,
        String(cancelled.refundedPlayers));

    check("F3 the refunded total is exact",
        cancelled.refundedUnits === ENTRY_FEE * 3,
        String(cancelled.refundedUnits));

    for (const id of cancelPlayers) {

        const w = await wallet(id);

        check("F4 the balance was restored in full",
            w.available === START_BALANCE, String(w.available));

        check("F5 and nothing is left locked",
            w.locked === 0, String(w.locked));

        check("F6 exactly one refund ledger row",
            await ledgerRows(
                id, "TOURNAMENT_REFUND", cancelCup.id) === 1);

    }

    check("F7 every escrow is REFUNDED",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND status <> 'REFUNDED'`,
            [cancelCup.id]) === 0);

    const recancelled =
        await TournamentService.cancel(cancelCup.id);

    check("F8 a second cancellation is idempotent",
        recancelled.success === true &&
        recancelled.alreadyCancelled === true);

    check("F9 and refunded nobody",
        recancelled.refundedUnits === 0);

    for (const id of cancelPlayers) {

        check("F10 still exactly one refund ledger row",
            await ledgerRows(
                id, "TOURNAMENT_REFUND", cancelCup.id) === 1);

        check("F11 and the balance did not grow again",
            (await wallet(id)).available === START_BALANCE);

    }

    check("F12 registration after cancellation is refused",
        (await TournamentService.register(
            cancelCup.id, await makeUser("toolate")))
            .success === false);

    // ---- CONCURRENT cancellation ----
    const doubleCup = await TournamentService.create({
        name: "Double Cancel Cup",
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: 4
    });

    const doublePlayer = await makeUser("doublecancel");

    await TournamentService.register(doubleCup.id, doublePlayer);

    const [cancelA, cancelB] = await Promise.all([
        TournamentService.cancel(doubleCup.id),
        TournamentService.cancel(doubleCup.id)
    ]);

    check("F13 concurrent cancellation refunds exactly once",
        [cancelA, cancelB].filter(
            (r) => r.success &&
                r.alreadyCancelled === false &&
                r.refundedUnits > 0).length === 1,
        `${cancelA.refundedUnits} / ${cancelB.refundedUnits}`);

    check("F14 exactly one refund ledger row",
        await ledgerRows(
            doublePlayer, "TOURNAMENT_REFUND",
            doubleCup.id) === 1);

    check("F15 the wallet is whole, nothing locked",
        (await wallet(doublePlayer)).available ===
        START_BALANCE &&
        (await wallet(doublePlayer)).locked === 0);

    // ========================================================
    section("G. the terminal states cannot cross");
    // ========================================================

    const cancelFinished = await TournamentService.cancel(cup.id);

    check("G1 a FINISHED tournament cannot be cancelled",
        cancelFinished.success === false &&
        cancelFinished.reason === "ALREADY_FINISHED",
        String(cancelFinished.reason));

    check("G2 and no refund was paid on top of the prizes",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_REFUND'
             AND reference_id = $1`, [cup.id]) === 0);

    const finalizeCancelled =
        await TournamentService.finalize(cancelCup.id);

    check("G3 a CANCELLED tournament cannot be finalised",
        finalizeCancelled.success === false &&
        finalizeCancelled.reason === "TOURNAMENT_CANCELLED",
        String(finalizeCancelled.reason));

    check("G4 and no prize was paid on top of the refunds",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id = $1`, [cancelCup.id]) === 0);

    const finalizeUnstarted =
        await TournamentService.finalize(raceCup.id);

    check("G5 an unstarted tournament cannot be finalised",
        finalizeUnstarted.success === false,
        String(finalizeUnstarted.reason));

    check("G6 and nobody was paid",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id = $1`, [raceCup.id]) === 0);

    // ---- a FREE tournament still finalises ----
    //
    // Zero pool, zero prizes, and therefore zero ledger rows -
    // recording a zero payout would put a prize in somebody's
    // history that never happened. Here because the "one placing,
    // one row" work has to hold at a pool of nothing too.
    const freeCup = await TournamentService.create({
        name: "Free Cup",
        entryFeeUnits: 0,
        maxPlayers: 4
    });

    const freePlayers = [];

    for (let i = 0; i < 4; i += 1) {
        freePlayers.push(await makeUser(`f${i + 1}`));
        await TournamentService.register(
            freeCup.id, freePlayers[i]);
    }

    check("G7 a free tournament charged nobody",
        await num(
            `SELECT COALESCE(SUM(available_balance), 0)::bigint AS n
             FROM wallets WHERE user_id = ANY($1)`,
            [freePlayers]) === START_BALANCE * 4);

    await TournamentService.start(freeCup.id);

    for (const m of await matchesOf(freeCup.id)) {
        const seats = await seatsOf(m.id);
        await playMatch(m.id, seats[0]);
    }

    const freeFinal = (await matchesOf(freeCup.id)).find(
        (m) => m.tournament_match_id === "r2m0");

    await playMatch(
        freeFinal.id, (await seatsOf(freeFinal.id))[0]);

    const freeFinalized =
        await TournamentService.finalize(freeCup.id);

    check("G8 a free tournament finalises without error",
        freeFinalized.success === true,
        String(freeFinalized.reason));

    check("G9 it is FINISHED",
        (await TournamentService.getTournament(freeCup.id))
            .status === "FINISHED");

    check("G10 its pool was zero",
        freeFinalized.poolUnits === 0,
        String(freeFinalized.poolUnits));

    check("G11 no zero-value prize row was invented",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id = $1`, [freeCup.id]) === 0);

    check("G12 and no balance moved",
        await num(
            `SELECT COALESCE(SUM(available_balance), 0)::bigint AS n
             FROM wallets WHERE user_id = ANY($1)`,
            [freePlayers]) === START_BALANCE * 4);

    // ========================================================
    section("H. expiry returns stranded entry fees");
    // ========================================================

    const expiryCup = await TournamentService.create({
        name: "Expiry Cup",
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: 4
    });

    const stranded = [];

    for (let i = 0; i < 2; i += 1) {
        stranded.push(await makeUser(`x${i + 1}`));
        await TournamentService.register(
            expiryCup.id, stranded[i]);
    }

    check("H1 two entry fees are locked and stranded",
        await num(
            `SELECT COALESCE(SUM(locked_balance), 0)::bigint AS n
             FROM wallets WHERE user_id = ANY($1)`,
            [stranded]) === ENTRY_FEE * 2);

    // Push the deadline into the past, well beyond the grace
    // window, so the reaper sees a genuinely expired tournament
    // rather than one that merely closed a moment ago.
    await db.query(
        `UPDATE tournaments
         SET registration_closes_at = NOW() - INTERVAL '1 hour'
         WHERE id = $1`, [expiryCup.id]);

    const sweep = await TournamentService.reapExpiredTournaments();

    check("H2 the reaper found the unfilled tournament",
        sweep.swept.some((s) => s.tournamentId === expiryCup.id),
        JSON.stringify(sweep.swept));

    check("H3 it is CANCELLED",
        (await TournamentService.getTournament(expiryCup.id))
            .status === "CANCELLED");

    for (const id of stranded) {

        const w = await wallet(id);

        check("H4 the entry fee came back",
            w.available === START_BALANCE, String(w.available));

        check("H5 nothing is left locked",
            w.locked === 0, String(w.locked));

        check("H6 exactly one refund ledger row",
            await ledgerRows(
                id, "TOURNAMENT_REFUND", expiryCup.id) === 1);

    }

    const secondSweep =
        await TournamentService.reapExpiredTournaments();

    check("H7 a second sweep refunds nobody again",
        !secondSweep.swept.some(
            (s) => s.tournamentId === expiryCup.id));

    for (const id of stranded) {
        check("H8 still exactly one refund ledger row",
            await ledgerRows(
                id, "TOURNAMENT_REFUND", expiryCup.id) === 1);
    }

    check("H9 a played tournament is never a reaper candidate",
        !sweep.swept.some((s) => s.tournamentId === cup.id) &&
        !secondSweep.swept.some((s) => s.tournamentId === cup.id));

    check("H10 and it kept its bracket intact",
        (await matchesOf(cup.id)).length === 3);

    // ========================================================
    section("I. global conservation across every wallet");
    // ========================================================

    // Every user created at the standard balance. `poor` is
    // excluded only because its wallet was written to directly;
    // `overflow` is included - it was offered a place and
    // refused, so it must still hold exactly what it started
    // with.
    const accounted = [
        ...players, ...twins, ...cancelPlayers, ...stranded,
        ...freePlayers, racer, doublePlayer, overflow
    ];

    const totalAvailable = await num(
        `SELECT COALESCE(SUM(available_balance), 0)::bigint AS n
         FROM wallets WHERE user_id = ANY($1)`, [accounted]);

    const totalLocked = await num(
        `SELECT COALESCE(SUM(locked_balance), 0)::bigint AS n
         FROM wallets WHERE user_id = ANY($1)`, [accounted]);

    const expected = START_BALANCE * accounted.length;

    // Re-baselined 2026-12-13 (fee decided 2026-12-06): two
    // tournaments finalised above (the cup and the twin cup),
    // each keeping an 800,000 platform fee. The wallets hold the
    // starting balances less the fees; the fees themselves sit in
    // platform_fees, so the conservation equation counts them.
    const totalFees = await num(
        `SELECT COALESCE(SUM(fee_units), 0)::bigint AS n
         FROM platform_fees`);

    check("I1 no money was created or destroyed, anywhere",
        totalAvailable + totalLocked + totalFees === expected,
        `${totalAvailable} + ${totalLocked} + ${totalFees} ` +
        `vs ${expected}`);

    check("I2 the only locked funds are the one open entry",
        totalLocked === ENTRY_FEE,
        `${totalLocked} - only Race Cup is still open`);

    check("I3 no SETTLED escrow is partly unpaid",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id IS NOT NULL
             AND status = 'SETTLED'
             AND released_amount <> amount`, []) === 0);

    check("I4 no prize was ever paid against a match id",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND reference_id IN (SELECT id FROM matches)`,
            []) === 0);

    check("I5 no MATCH_WIN exists for any tournament match",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'MATCH_WIN' AND reference_id IN (
                 SELECT id FROM matches
                 WHERE tournament_id IS NOT NULL)`, []) === 0);

    check("I6 no tournament match ever held an escrow",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE match_id IN (
                 SELECT id FROM matches
                 WHERE tournament_id IS NOT NULL)`, []) === 0);

    check("I6a nobody, anywhere, holds two prize rows for one cup",
        await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT user_id, reference_id
                 FROM wallet_transactions
                 WHERE type = 'TOURNAMENT_PRIZE'
                 GROUP BY user_id, reference_id
                 HAVING COUNT(*) > 1
             ) AS doubled`, []) === 0);

    check("I6b nobody holds two refund rows for one cup either",
        await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT user_id, reference_id
                 FROM wallet_transactions
                 WHERE type = 'TOURNAMENT_REFUND'
                 GROUP BY user_id, reference_id
                 HAVING COUNT(*) > 1
             ) AS doubled`, []) === 0);

    check("I6c every prize row's bracket matches its amount",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE'
             AND balance_after - balance_before <> amount`,
            []) === 0);

    check("I7 every tournament escrow ended LOCKED-free",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = ANY($1) AND status = 'LOCKED'`,
            [[cup.id, twinCup.id, cancelCup.id,
                doubleCup.id, expiryCup.id]]) === 0);

    // ========================================================
    section("J. I15: abandonment vs game-over on one bracket match");
    // ========================================================
    //
    // P1F-75. A normal game-over and an abandonment forfeit both
    // settle through MatchSettlementService.settleMatch, whose first
    // lock is the MATCH row:
    //   SELECT id, status, entry_fee, tournament_id FROM matches
    //   WHERE id = $1 FOR UPDATE
    // Whichever takes it first decides the match; the other then
    // reads FINISHED and is refused "already FINISHED". Each order
    // is FORCED and its contention PROVEN:
    //
    //   - settleMatch takes its client from the APPLICATION pool
    //     (no db parameter), so appPool.connect is wrapped for the
    //     duration of ONE race only and restored in a finally. The
    //     first connect() is role FIRST, the second role SECOND;
    //     callback-style connects (pool.query) pass straight through.
    //     The abandonment service reads through the TEST pool (`db`),
    //     so the only application connects in the window are the two
    //     settlements;
    //   - the designated first operation is started, and the second
    //     is started only after FIRST has checked out its client;
    //   - FIRST holds its open transaction and the match lock while a
    //     third connection (the test pool) polls pg_blocking_pids
    //     every 25 ms up to 5 s; SECOND does not send its lock until
    //     FIRST's has returned (5 s bound, else it throws).
    //
    // The REAL MatchAbandonmentService runs with its DEFAULT
    // settleMatch. onMatchSettled is a recording spy; advancement is
    // then driven once by recordMatchResult, mirroring server.js's
    // advanceTournament. Distinct winners reveal which path won:
    // the normal game-over names the player who LEFT, the forfeit
    // names the player who stayed.

    {
        const { default: MatchAbandonmentService, ABANDONMENT } =
            await import("../services/MatchAbandonmentService.js");

        const I15_GRACE_MS = 60_000;
        const I15_POLL_MS = 25;
        const I15_DEADLINE_MS = 5000;

        // The whole race - both operations settled - must finish
        // within this. Comfortably above the two 5 s barrier bounds.
        const I15_RACE_TIMEOUT_MS = 20_000;

        // 2026-12-15 (Wave 11 safety): settleMatch's lock
        // SELECT now also reads challenge_id (settlement
        // refuses challenge matches under the same row
        // lock), so the barrier pattern names it too -
        // same lock, same proof, one more column.
        const I15_SETTLE_LOCK =
            /^\s*SELECT\s+id,\s*status,\s*entry_fee,\s*tournament_id,\s*challenge_id\s+FROM\s+matches\s+WHERE\s+id\s*=\s*\$1\s+FOR\s+UPDATE\s*$/i;

        const i15Pause = (ms) =>
            new Promise((resolve) => setTimeout(resolve, ms));

        // true once `promise` SETTLES (fulfils or rejects) within `ms`,
        // false on timeout. Both outcomes are handled, so the promise
        // this derives can never become an unhandled rejection.
        const i15Within = (promise, ms) => new Promise((resolve) => {
            const timer = setTimeout(() => resolve(false), ms);
            const done = () => {
                clearTimeout(timer);
                resolve(true);
            };
            promise.then(done, done);
        });

        // Section-wide harness state. `fatal` is set only when a race
        // timed out AND its operations still had not settled after the
        // bounded clean-up wait: no further race may start then.
        const i15Harness = { fatal: null };

        // A started 4-player cup, semi-final A PLAYING, its seat-1
        // player's left_at backdated beyond the grace.
        const i15Fixture = async (label) => {

            const cupI = await TournamentService.create({
                name: `I15 ${label} Cup ${Date.now()}`,
                entryFeeUnits: ENTRY_FEE,
                maxPlayers: 4
            });

            const entrants = [];

            for (let i = 0; i < 4; i += 1) {
                const id = await makeUser(`${label}${i + 1}`);
                entrants.push(id);
                const r = await TournamentService.register(cupI.id, id);
                if (!r || r.success !== true) {
                    throw new Error("I15 registration refused: " +
                        JSON.stringify(r));
                }
            }

            const s = await TournamentService.start(cupI.id);

            if (!s || s.success !== true) {
                throw new Error("I15 start failed: " + JSON.stringify(s));
            }

            const semi = (await matchesOf(cupI.id))[0];
            const seats = await seatsOf(semi.id);

            if (seats.length !== 2) {
                throw new Error("I15 semi-final is not seated by two");
            }

            await startPlaying(semi.id);

            const leaver = String(seats[0]);
            const stayer = String(seats[1]);

            const backdated = await db.query(
                `UPDATE match_players
                 SET left_at = NOW() - INTERVAL '1 hour'
                 WHERE match_id = $1 AND user_id = $2`,
                [semi.id, leaver]);

            if (backdated.rowCount !== 1) {
                throw new Error("I15 left_at backdate hit " +
                    `${backdated.rowCount} rows`);
            }

            return { cupI, entrants, semi, leaver, stayer };

        };

        const i15Money = async (tournamentId, users) => ({
            wallets: (await db.query(
                `SELECT user_id, available_balance, locked_balance
                 FROM wallets WHERE user_id = ANY($1)
                 ORDER BY user_id::text`, [users])).rows.map((w) => ({
                userId: String(w.user_id),
                available: String(w.available_balance),
                locked: String(w.locked_balance)
            })),
            escrows: (await db.query(
                `SELECT id, user_id, amount, released_amount, status,
                        match_id
                 FROM escrows WHERE tournament_id = $1
                 ORDER BY id::text`, [tournamentId])).rows.map((e) => ({
                id: String(e.id),
                userId: String(e.user_id),
                amount: String(e.amount),
                released: String(e.released_amount),
                status: e.status,
                matchId: e.match_id === null ? null : String(e.match_id)
            })),
            ledger: (await db.query(
                `SELECT id, user_id, type, amount, reference_id,
                        balance_before, balance_after
                 FROM wallet_transactions WHERE user_id = ANY($1)
                 ORDER BY id::text`, [users])).rows.map((r) => ({
                id: String(r.id),
                userId: String(r.user_id),
                type: String(r.type),
                amount: String(r.amount),
                referenceId: r.reference_id === null
                    ? null : String(r.reference_id),
                before: r.balance_before === null
                    ? null : String(r.balance_before),
                after: r.balance_after === null
                    ? null : String(r.balance_after)
            }))
        });

        const i15Rows = (a, b, keys) =>
            a.length === b.length &&
            a.every((row, i) => keys.every((k) => row[k] === b[i][k]));

        const i15SameMoney = (a, b) =>
            i15Rows(a.wallets, b.wallets,
                ["userId", "available", "locked"]) &&
            i15Rows(a.escrows, b.escrows,
                ["id", "userId", "amount", "released", "status",
                    "matchId"]) &&
            i15Rows(a.ledger, b.ledger,
                ["id", "userId", "type", "amount", "referenceId",
                    "before", "after"]);

        const i15MatchRow = async (matchId) => (await db.query(
            `SELECT status, winner_id, tournament_match_id
             FROM matches WHERE id = $1`, [matchId])).rows[0];

        const i15Bracket = async (tournamentId) => {
            const r = (await db.query(
                `SELECT bracket FROM tournaments WHERE id = $1`,
                [tournamentId])).rows[0];
            return r && typeof r.bracket === "string"
                ? JSON.parse(r.bracket) : (r ? r.bracket : null);
        };

        const i15PlayerStatus = async (tournamentId, userId) =>
            (await db.query(
                `SELECT status FROM tournament_players
                 WHERE tournament_id = $1 AND user_id = $2`,
                [tournamentId, userId])).rows[0]?.status ?? null;

        // Runs opFirst, then - once its settlement client is checked
        // out - opSecond, with the match lock forced FIRST -> SECOND.
        const i15Race = async ({ matchId, opFirst, opSecond }) => {

            // `client` is the RAW checked-out client, kept only so a
            // timed-out race can release it; `forceReleased` marks one
            // released by that path, after which the operation's own
            // late release() is absorbed instead of double-releasing.
            const roles = [
                { role: "first", pid: null, lockRequested: false,
                    connects: 0, releases: 0, client: null,
                    forceReleased: false, lateReleases: 0 },
                { role: "second", pid: null, lockRequested: false,
                    connects: 0, releases: 0, client: null,
                    forceReleased: false, lateReleases: 0 }
            ];

            const [first, second] = roles;

            const barrier = {
                firstConnected: false,
                firstLocked: false,
                secondGateOpened: false,
                blockedByFirst: false,
                ungrantedLocks: 0,
                polls: 0,
                proven: false,
                extraConnects: 0,
                lockConnects: 0,
                lockReleases: 0,
                firstRejection: null,
                secondRejection: null,
                errors: []
            };

            let signalFirstConnected;
            const firstConnectedSignal = new Promise((resolve) => {
                signalFirstConnected = resolve;
            });

            let signalFirstLocked;
            const firstLockedSignal = new Promise((resolve) => {
                signalFirstLocked = resolve;
            });

            const proveContention = async () => {

                const deadline = Date.now() + I15_DEADLINE_MS;

                try {

                    while (Date.now() < deadline) {

                        barrier.polls += 1;

                        if (second.pid !== null && second.lockRequested) {

                            const blocked = (await db.query(
                                `SELECT $2::int = ANY(
                                     pg_blocking_pids($1::int)) AS blocked`,
                                [second.pid, first.pid])).rows[0].blocked;

                            const ungranted = Number((await db.query(
                                `SELECT COUNT(*)::int AS n FROM pg_locks
                                 WHERE pid = $1 AND NOT granted`,
                                [second.pid])).rows[0].n);

                            barrier.blockedByFirst = blocked === true;
                            barrier.ungrantedLocks = ungranted;

                            if (blocked === true) {
                                barrier.proven = true;
                                return;
                            }

                        }

                        await i15Pause(I15_POLL_MS);

                    }

                    barrier.errors.push("contention not observed within " +
                        `${I15_DEADLINE_MS} ms`);

                } catch (error) {
                    barrier.errors.push(
                        `observer: ${error && error.message}`);
                }

            };

            // Roles are assigned by first query, not connect
            // order: reconcileMatch checks out a presence-lock
            // client (pg_advisory_lock) before its settlement
            // client. Lock clients pass through counted in the
            // barrier; the first two settlement clients take
            // the first/second roles in claim order.
            let settlementIndex = 0;

            const wrap = (target) => {

                let me = null;
                let role = null;

                return new Proxy(target, {
                get(obj, prop) {

                    if (prop === "release") {
                        return (...args) => {
                            if (role === "lock") {
                                barrier.lockReleases += 1;
                                return obj.release(...args);
                            }
                            if (!me) {
                                return obj.release(...args);
                            }
                            if (me.forceReleased) {
                                // Already returned (destroyed) by the
                                // race timeout - never release twice.
                                me.lateReleases += 1;
                                return undefined;
                            }
                            me.releases += 1;
                            return obj.release(...args);
                        };
                    }

                    if (prop !== "query") {
                        const value = obj[prop];
                        return typeof value === "function"
                            ? value.bind(obj) : value;
                    }

                    return async (sql, params) => {

                        const text = typeof sql === "string"
                            ? sql : String(sql && sql.text);
                        const values = Array.isArray(params)
                            ? params
                            : (sql && Array.isArray(sql.values)
                                ? sql.values : []);

                        if (role === null &&
                            /^\s*BEGIN\s*$/i.test(text)) {
                            role = "pending";
                            return obj.query(sql, params);
                        }

                        if (role === null || role === "pending") {

                            if (/pg_advisory_(xact_)?lock/
                                .test(text)) {
                                role = "lock";
                                barrier.lockConnects += 1;
                                return obj.query(sql, params);
                            }

                            if (settlementIndex > 1) {
                                role = "extra";
                                barrier.extraConnects += 1;
                                return params === undefined
                                    ? obj.query(sql)
                                    : obj.query(sql, params);
                            }

                            role = "settlement";
                            me = roles[settlementIndex];
                            settlementIndex += 1;
                            me.connects += 1;
                            me.client = obj;
                            obj.query(
                                "SELECT pg_backend_pid() AS pid"
                            ).then((r) => {
                                me.pid = Number(r.rows[0].pid);
                            }).catch(() => {});

                            if (me === first) {
                                barrier.firstConnected = true;
                                signalFirstConnected(true);
                            }

                        } else if (role !== "settlement") {

                            return params === undefined
                                ? obj.query(sql)
                                : obj.query(sql, params);

                        }

                        if (!I15_SETTLE_LOCK.test(text) ||
                            String(values[0]) !== String(matchId)) {
                            return params === undefined
                                ? obj.query(sql)
                                : obj.query(sql, params);
                        }

                        if (me === first) {

                            me.lockRequested = true;

                            const result = await obj.query(sql, params);

                            barrier.firstLocked = true;
                            signalFirstLocked(true);

                            // Hold the lock and the open transaction
                            // until PostgreSQL shows SECOND waiting.
                            await proveContention();

                            return result;

                        }

                        const opened = await i15Within(
                            firstLockedSignal, I15_DEADLINE_MS);

                        barrier.secondGateOpened = opened;

                        if (!opened) {
                            const error = new Error(
                                "I15 barrier: the first settlement did " +
                                "not acquire the match lock within " +
                                `${I15_DEADLINE_MS} ms`);
                            barrier.errors.push(error.message);
                            throw error;
                        }

                        me.lockRequested = true;

                        return obj.query(sql, params);

                    };

                }
                });

            };

            // The exact function reference in effect before the race,
            // and the exact wrapper installed for it - .10 checks the
            // first is back and the second is gone.
            const originalConnect = appPool.connect;
            const hadOwnConnect = Object.prototype.hasOwnProperty.call(
                appPool, "connect");
            let installedWrapper = null;
            let settled = null;
            let raceTimer = null;
            let timedOut = false;

            try {

                installedWrapper = function i15Connect(callback) {

                    // pool.query() and other callback-style callers
                    // are passed straight through, unwrapped.
                    if (typeof callback === "function") {
                        return originalConnect.call(appPool, callback);
                    }

                    return (async () => {

                        const client =
                            await originalConnect.call(appPool);

                        return wrap(client);

                    })();

                };

                appPool.connect = installedWrapper;

                // A synchronous throw becomes a rejected promise, so
                // every path below sees a promise.
                const startOp = (op) => {
                    try {
                        return Promise.resolve(op());
                    } catch (error) {
                        return Promise.reject(error);
                    }
                };

                const firstPromise = startOp(opFirst);

                // Observed IMMEDIATELY - before any await below - so a
                // rejection while we wait for its connect can never be
                // unhandled. The ORIGINAL promise goes to allSettled.
                firstPromise.catch((error) => {
                    barrier.firstRejection =
                        (error && error.message) || String(error);
                });

                // Do not start SECOND until FIRST holds a client - so
                // the connect order, and therefore the roles, are the
                // designated ones.
                const connected = await i15Within(
                    firstConnectedSignal, I15_DEADLINE_MS);

                if (!connected) {
                    barrier.errors.push("the first operation did not " +
                        `check out a client within ${I15_DEADLINE_MS} ms`);
                }

                const secondPromise = startOp(opSecond);

                secondPromise.catch((error) => {
                    barrier.secondRejection =
                        (error && error.message) || String(error);
                });

                // allSettled already observes both promises, so a race
                // abandoned by the timeout leaves no unhandled
                // rejection behind.
                const both = Promise.allSettled(
                    [firstPromise, secondPromise]);

                const timeout = new Promise((resolve) => {
                    raceTimer = setTimeout(
                        () => resolve("TIMEOUT"), I15_RACE_TIMEOUT_MS);
                });

                const winner = await Promise.race([both, timeout]);

                if (winner === "TIMEOUT") {

                    timedOut = true;

                    // Release every client still checked out, with an
                    // error so pg-pool DESTROYS it rather than reusing a
                    // connection that may sit mid-transaction. Ending
                    // that backend also aborts its transaction, which
                    // frees any lock the other operation waits on.
                    for (const me of roles) {
                        if (me.client && me.releases === 0 &&
                            !me.forceReleased) {
                            me.forceReleased = true;
                            try {
                                me.client.release(new Error(
                                    "I15 race timeout"));
                            } catch (error) {
                                barrier.errors.push("forced release: " +
                                    (error && error.message));
                            }
                        }
                    }

                    // Give the abandoned operations a bounded moment to
                    // settle against the destroyed connections.
                    const settledAfterCleanup = await i15Within(
                        both, I15_DEADLINE_MS);

                    const diagnostics =
                        "clients force-released: " +
                        JSON.stringify(roles.map((r) => ({
                            role: r.role, pid: r.pid,
                            connects: r.connects, releases: r.releases,
                            forceReleased: r.forceReleased,
                            lateReleases: r.lateReleases
                        }))) + " barrier: " + JSON.stringify(barrier);

                    const error = new Error(
                        `I15 race did not settle within ` +
                        `${I15_RACE_TIMEOUT_MS} ms` +
                        (settledAfterCleanup
                            ? " (both operations settled after the " +
                              "forced release); "
                            : ` and was STILL unsettled ` +
                              `${I15_DEADLINE_MS} ms after the forced ` +
                              "release - FATAL I15 harness failure; ") +
                        diagnostics);

                    if (!settledAfterCleanup) {
                        // Nothing after this may start a race on a pool
                        // that may still have work in flight.
                        error.i15Fatal = true;
                        i15Harness.fatal = error.message;
                    }

                    throw error;

                }

                settled = winner;

            } finally {

                if (raceTimer !== null) {
                    clearTimeout(raceTimer);
                }

                // Restored on EVERY exit: success, a failed race, the
                // race timeout, or a throw anywhere above. An instance
                // property is removed so the prototype method shows
                // through again.
                if (hadOwnConnect) {
                    appPool.connect = originalConnect;
                } else {
                    delete appPool.connect;
                }

            }

            return { roles, barrier, settled, timedOut,
                originalConnect, installedWrapper };

        };

        const i15Contention = (label, race) => {

            const { roles, barrier } = race;
            const [first, second] = roles;

            const detail = JSON.stringify({
                pids: [first.pid, second.pid], ...barrier
            });

            check(`${label}.1 both settlements ran on their own backend: ` +
                "both pids recorded and different",
                first.pid !== null && second.pid !== null &&
                first.pid !== second.pid,
                detail);

            check(`${label}.2 PostgreSQL confirms the second settlement ` +
                "was blocked by the first on the match row lock",
                barrier.firstConnected === true &&
                barrier.firstLocked === true &&
                barrier.secondGateOpened === true &&
                barrier.blockedByFirst === true &&
                barrier.proven === true,
                detail);

        };

        const i15Release = (label, race) => {
            const [first, second] = race.roles;
            check(`${label}.10 each settlement client was checked out and ` +
                "released exactly once, none force-released, the " +
                "presence-lock client (if any) released, no other " +
                "application connect occurred, appPool.connect is exactly " +
                "the original function again, and the pool is idle",
                first.connects === 1 && first.releases === 1 &&
                second.connects === 1 && second.releases === 1 &&
                !first.forceReleased && !second.forceReleased &&
                first.lateReleases === 0 && second.lateReleases === 0 &&
                race.timedOut === false &&
                race.barrier.extraConnects === 0 &&
                race.barrier.lockConnects <= 1 &&
                race.barrier.lockReleases ===
                    race.barrier.lockConnects &&
                typeof race.originalConnect === "function" &&
                typeof race.installedWrapper === "function" &&
                race.installedWrapper !== race.originalConnect &&
                appPool.connect === race.originalConnect &&
                appPool.connect !== race.installedWrapper &&
                appPool.waitingCount === 0 &&
                appPool.totalCount === appPool.idleCount,
                `first=${first.connects}/${first.releases} ` +
                `second=${second.connects}/${second.releases} ` +
                `extra=${race.barrier.extraConnects} ` +
                `restored=${appPool.connect === race.originalConnect} ` +
                `waiting=${appPool.waitingCount} ` +
                `total=${appPool.totalCount} idle=${appPool.idleCount}`);
        };

        // The shared post-race verification for one ordering.
        const i15Verify = async ({ label, fx, before, winner, loser,
            spyCalls, spyCallsExpected, abandonment }) => {

            const row = await i15MatchRow(fx.semi.id);

            check(`${label}.4 the match is FINISHED with the winner chosen ` +
                "by the settlement that took the lock first",
                Boolean(row) && row.status === "FINISHED" &&
                String(row.winner_id) === winner,
                JSON.stringify(row));

            // Exactly one advancement, as the winning path would.
            const advanced = await TournamentService.recordMatchResult(
                fx.semi.id);

            check(`${label}.5 exactly one bracket advancement: the ` +
                "committed winner advances, the other is eliminated, no " +
                "next-round match is opened yet",
                Boolean(advanced) && advanced.success === true &&
                advanced.alreadyAdvanced === false &&
                String(advanced.winnerId) === winner &&
                String(advanced.eliminatedId) === loser &&
                Array.isArray(advanced.nextMatches) &&
                advanced.nextMatches.length === 0 &&
                (await matchesOf(fx.cupI.id)).length === 2,
                JSON.stringify(advanced));

            const bracket = await i15Bracket(fx.cupI.id);
            const node = bracket.matches.find(
                (m) => m.id === row.tournament_match_id);
            const finalNode = bracket.matches.find(
                (m) => m.nextMatchId === null);

            check(`${label}.6 the bracket position resolves to the winner; ` +
                "the final holds only that winner, is unresolved, and " +
                "there is no champion",
                Boolean(node) && node.resolved === true &&
                String(node.winner) === winner &&
                Boolean(finalNode) && finalNode.resolved === false &&
                [finalNode.playerA, finalNode.playerB]
                    .filter((p) => p !== null)
                    .map(String).join() === winner &&
                bracket.championId === null,
                JSON.stringify({ node, finalNode }));

            check(`${label}.7 the loser is ELIMINATED and the winner still ` +
                "PLAYING",
                await i15PlayerStatus(fx.cupI.id, loser) === "ELIMINATED" &&
                await i15PlayerStatus(fx.cupI.id, winner) === "PLAYING",
                `${await i15PlayerStatus(fx.cupI.id, loser)} / ` +
                `${await i15PlayerStatus(fx.cupI.id, winner)}`);

            const after = await i15Money(fx.cupI.id, fx.entrants);

            check(`${label}.8 no money moved: tournament escrows LOCKED and ` +
                "unreleased, wallets and every ledger record of these " +
                "players identical to the pre-race baseline, no " +
                "MATCH_WIN or MATCH_LOSS for the bracket match",
                i15SameMoney(before, after) &&
                after.escrows.length === 4 &&
                after.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0") &&
                after.ledger.every((r) =>
                    r.referenceId !== String(fx.semi.id)),
                JSON.stringify({ before, after }));

            // ---- idempotent retries ----
            const again = await TournamentService.recordMatchResult(
                fx.semi.id);

            const reAbandon = await abandonment.reconcileMatch(fx.semi.id);

            let reSettleError = null;

            try {
                await MatchSettlementService.settleMatch(
                    fx.semi.id, winner);
            } catch (error) {
                reSettleError = error;
            }

            const afterRetries = await i15Money(fx.cupI.id, fx.entrants);
            const rowAfter = await i15MatchRow(fx.semi.id);

            check(`${label}.9 retries change nothing: advancement is ` +
                "alreadyAdvanced, abandonment ALREADY_SETTLED, a repeat " +
                "normal settlement is refused as already FINISHED",
                Boolean(again) && again.success === true &&
                again.alreadyAdvanced === true &&
                Boolean(reAbandon) &&
                reAbandon.reason === ABANDONMENT.ALREADY_SETTLED &&
                reSettleError !== null &&
                /already FINISHED/i.test(reSettleError.message) &&
                spyCalls.length === spyCallsExpected &&
                rowAfter.status === "FINISHED" &&
                String(rowAfter.winner_id) === winner &&
                (await matchesOf(fx.cupI.id)).length === 2 &&
                i15SameMoney(before, afterRetries),
                JSON.stringify({ again, reAbandon,
                    reSettle: reSettleError && reSettleError.message }));

        };

        // ---- I15-A: the normal game-over takes the lock first ----
        try {

            const fx = await i15Fixture("i15a");

            const spyCalls = [];

            const abandonment = new MatchAbandonmentService({
                db,
                poolGames: new Map(),
                graceMs: I15_GRACE_MS,
                onMatchSettled: (m, w, o) => spyCalls.push({
                    matchId: String(m), winnerId: String(w),
                    status: o && o.status })
            });

            const before = await i15Money(fx.cupI.id, fx.entrants);

            check("I15-A.0 baseline: semi-final PLAYING, the leaver's " +
                "left_at older than the grace, the stayer present, four " +
                "LOCKED tournament escrows",
                (await i15MatchRow(fx.semi.id)).status === "PLAYING" &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at < NOW() -
                         ($3::bigint * INTERVAL '1 millisecond')`,
                    [fx.semi.id, fx.leaver, I15_GRACE_MS]) === 1 &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at IS NULL`,
                    [fx.semi.id, fx.stayer]) === 1 &&
                before.escrows.length === 4 &&
                before.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0"),
                JSON.stringify(before.escrows));

            const race = await i15Race({
                matchId: fx.semi.id,
                // Normal game-over: the leaver won on the table.
                opFirst: () => MatchSettlementService.settleMatch(
                    fx.semi.id, fx.leaver),
                opSecond: () => abandonment.reconcileMatch(fx.semi.id)
            });

            i15Contention("I15-A", race);

            const [normalOut, abandonOut] = race.settled;

            for (const [name, out] of [["normal", normalOut],
                ["abandonment", abandonOut]]) {
                if (out.status === "rejected") {
                    check(`I15-A.REJ the ${name} operation settled ` +
                        "without rejecting", false,
                        out.reason && out.reason.message
                            ? out.reason.message : String(out.reason));
                }
            }

            check("I15-A.3 normal settlement advanced the bracket match " +
                "with no pot; abandonment observed it and returned " +
                "ALREADY_SETTLED without notifying",
                normalOut.status === "fulfilled" &&
                normalOut.value.status === "TOURNAMENT_ADVANCE" &&
                normalOut.value.totalPot === 0 &&
                abandonOut.status === "fulfilled" &&
                abandonOut.value.reason === ABANDONMENT.ALREADY_SETTLED &&
                spyCalls.length === 0,
                JSON.stringify({ normal: normalOut.value,
                    abandon: abandonOut.value, spyCalls }));

            i15Release("I15-A", race);

            await i15Verify({
                label: "I15-A", fx, before,
                winner: fx.leaver, loser: fx.stayer,
                spyCalls, spyCallsExpected: 0, abandonment
            });

        } catch (error) {

            check("I15-A.ERR the I15-A case ran to completion", false,
                error && error.message);

            if (error && error.i15Fatal) {
                check("I15-A.FATAL the I15-A race left operations " +
                    "unsettled after the bounded clean-up; no further " +
                    "I15 race will start", false, i15Harness.fatal);
            }

        }

        // ---- I15-B: the abandonment takes the lock first ----
        //
        // Never started on top of an I15-A race whose operations did
        // not settle: that is recorded as a FAILURE of I15-B, not a
        // skip and not a pass.
        if (i15Harness.fatal) {

            check("I15-B.ERR not started: the I15 harness is in a fatal " +
                "state after I15-A (operations still unsettled)", false,
                i15Harness.fatal);

        } else try {

            const fx = await i15Fixture("i15b");

            const spyCalls = [];

            const abandonment = new MatchAbandonmentService({
                db,
                poolGames: new Map(),
                graceMs: I15_GRACE_MS,
                onMatchSettled: (m, w, o) => spyCalls.push({
                    matchId: String(m), winnerId: String(w),
                    status: o && o.status })
            });

            const before = await i15Money(fx.cupI.id, fx.entrants);

            check("I15-B.0 baseline: semi-final PLAYING, the leaver's " +
                "left_at older than the grace, the stayer present, four " +
                "LOCKED tournament escrows",
                (await i15MatchRow(fx.semi.id)).status === "PLAYING" &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at < NOW() -
                         ($3::bigint * INTERVAL '1 millisecond')`,
                    [fx.semi.id, fx.leaver, I15_GRACE_MS]) === 1 &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at IS NULL`,
                    [fx.semi.id, fx.stayer]) === 1 &&
                before.escrows.length === 4 &&
                before.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0"),
                JSON.stringify(before.escrows));

            const race = await i15Race({
                matchId: fx.semi.id,
                opFirst: () => abandonment.reconcileMatch(fx.semi.id),
                // Normal game-over naming the leaver - refused.
                opSecond: () => MatchSettlementService.settleMatch(
                    fx.semi.id, fx.leaver)
            });

            i15Contention("I15-B", race);

            const [abandonOut, normalOut] = race.settled;

            if (abandonOut.status === "rejected") {
                check("I15-B.REJ the abandonment operation settled " +
                    "without rejecting", false,
                    abandonOut.reason && abandonOut.reason.message
                        ? abandonOut.reason.message
                        : String(abandonOut.reason));
            }

            // The normal settlement's rejection IS the expected
            // refusal; any other rejection, or a resolve, fails .3.
            check("I15-B.3 abandonment forfeited to the stayer and " +
                "notified once; the normal settlement was refused as " +
                "already FINISHED",
                abandonOut.status === "fulfilled" &&
                abandonOut.value.reason === ABANDONMENT.SETTLED &&
                String(abandonOut.value.winnerId) === fx.stayer &&
                String(abandonOut.value.loserId) === fx.leaver &&
                abandonOut.value.outcome &&
                abandonOut.value.outcome.status === "TOURNAMENT_ADVANCE" &&
                spyCalls.length === 1 &&
                spyCalls[0].matchId === String(fx.semi.id) &&
                spyCalls[0].winnerId === fx.stayer &&
                spyCalls[0].status === "TOURNAMENT_ADVANCE" &&
                normalOut.status === "rejected" &&
                /already FINISHED/i.test(
                    (normalOut.reason && normalOut.reason.message) || ""),
                JSON.stringify({
                    abandon: abandonOut.status === "fulfilled"
                        ? abandonOut.value : String(abandonOut.reason),
                    normal: normalOut.status === "rejected"
                        ? normalOut.reason && normalOut.reason.message
                        : normalOut.value,
                    spyCalls }));

            i15Release("I15-B", race);

            await i15Verify({
                label: "I15-B", fx, before,
                winner: fx.stayer, loser: fx.leaver,
                spyCalls, spyCallsExpected: 1, abandonment
            });

        } catch (error) {

            check("I15-B.ERR the I15-B case ran to completion", false,
                error && error.message);

            if (error && error.i15Fatal) {
                check("I15-B.FATAL the I15-B race left operations " +
                    "unsettled after the bounded clean-up", false,
                    i15Harness.fatal);
            }

        }

        // ---- fatal I15: the outer clean-up must NOT run ----
        //
        // A fatal state means an I15 operation was still unsettled
        // after the forced release. The suite's outer finally would
        // then await appPool.end() - which waits, unbounded, for any
        // client that operation still holds or later checks out - and
        // drop the scratch database while that operation may still be
        // using it. Neither is acceptable, so on a fatal state the
        // process terminates HERE, inside the try:
        //
        //   - process.exit() does not run pending finally blocks, so
        //     neither appPool.end() nor cleanupScratchDatabase() is
        //     reached - no unbounded wait, no drop under live work;
        //   - terminating closes every pg socket, so PostgreSQL ends
        //     those backends and rolls back any open transaction;
        //   - the scratch database is deliberately LEFT IN PLACE and
        //     named below. Removing it is a separate, authorized
        //     clean-up step, never done while work may be in flight;
        //   - the exit code is 1 and the FATAL checks above have
        //     already counted as failures, so the runner reports FAIL.
        //     The summary line is printed first so the runner's
        //     "N passed, M failed" parse still sees the counts.
        //
        // Section J is the last section in this try; nothing else is
        // skipped. With no fatal state nothing here runs and the
        // outer finally cleans up exactly as before.
        if (i15Harness.fatal) {

            console.log("\n  I15 FATAL: a race's operations were still " +
                "unsettled after the forced release.\n  " +
                i15Harness.fatal + "\n");

            console.log("  I15 FATAL: the outer teardown is NOT run - " +
                "appPool.end() could wait without bound and the " +
                "scratch database could be dropped under live work.\n" +
                `  scratch database LEFT IN PLACE: ${scratch}\n` +
                "  Remove it only through a separately authorized " +
                "clean-up step.\n");

            console.log(`\n  ${passed} passed, ${failed} failed\n`);

            // Bounded wait for stdout to flush (pipes may be
            // asynchronous), then terminate with FAIL.
            await new Promise((resolve) => {
                const flushTimer = setTimeout(resolve, 2000);
                process.stdout.write("", () => {
                    clearTimeout(flushTimer);
                    resolve();
                });
            });

            // Always 1: a fatal I15 state is a failure regardless of
            // the counters (which already include the FATAL checks).
            process.exit(1);

        }
    }

    // ========================================================
    section("K. both players gone from one bracket match - " +
        "the whole tournament is cancelled (P1F-78 / P1F-81)");
    // ========================================================
    //
    // P1F-91. Replaces the P1F-77 [CURRENT DEFECT] characterization
    // deliberately: the defect it recorded (a double abandonment
    // routed to the two-escrow void, which can never succeed for a
    // bracket match) is fixed by P1F-81. The approved policy
    // (P1F-78, decisions P1-P4) is now asserted:
    //
    //   - BOTH players past their OWN full grace -> the tournament
    //     is cancelled by TournamentService.cancelForDoubleAbandonment
    //     in one transaction: every live bracket match CANCELLED with
    //     no winner, every LOCKED tournament escrow refunded exactly
    //     once, REGISTERED/PLAYING entrants WITHDRAWN, ELIMINATED and
    //     CHAMPION preserved, no prize, no fee, no advancement;
    //   - one player still inside their grace -> AWAITING_GRACE,
    //     nothing settled, voided or cancelled (K2);
    //   - repeats change nothing (K3); a cancelled tournament cannot
    //     be settled or advanced afterwards (K4);
    //   - K5, on its OWN independent fixture, is the one-sided
    //     forfeit after a real reconnect - unchanged policy.
    //
    // ---- ISOLATION ----
    //   - only the scoped test entry point
    //     __reapOnlyTheseMatchIdsForTests([id]) sweeps; the
    //     unscoped sweeps are tripwired on every instance;
    //   - neither tournament sweep (reapExpiredTournaments,
    //     reapUnfinalisedTournaments) is called - both are
    //     unscoped money sweeps over the whole scratch database;
    //   - sequential throughout; no contention harness is needed;
    //   - money is compared as exact strings, totals as BigInt.

    {
        const { default: MatchAbandonmentService, ABANDONMENT } =
            await import("../services/MatchAbandonmentService.js");

        const { clearPlayerLeft } =
            await import("../net/playerPresence.js");

        const K_GRACE_MS = 60_000;
        const K_FEE = BigInt(ENTRY_FEE);
        const K_START = BigInt(START_BALANCE);

        // One service per scenario: the REAL default cancelTournament,
        // voidMatch and settleMatch, an empty poolGames, recording
        // spies (settlement, void AND tournament cancellation) and a
        // recording logger. The unscoped sweeps throw if reached.
        const kService = () => {

            const spies = {
                voided: [], settled: [], cancelled: [], lines: []
            };

            const record = (level) => (...args) => {
                spies.lines.push(
                    `${level} ${args.map((a) => String(a)).join(" ")}`);
            };

            const svc = new MatchAbandonmentService({
                db,
                poolGames: new Map(),
                graceMs: K_GRACE_MS,
                logger: {
                    log: record("log"),
                    info: record("info"),
                    warn: record("warn"),
                    error: record("error")
                },
                onMatchVoided: (m) => spies.voided.push(String(m)),
                onMatchSettled: (m, w, o) => spies.settled.push({
                    matchId: String(m), winnerId: String(w),
                    status: o && o.status }),
                onTournamentCancelled: (result) =>
                    spies.cancelled.push(result)
            });

            const tripwire = (name) => async () => {
                throw new Error(`K tripwire: unscoped ${name} called`);
            };

            svc.reapAbandonedMatches = tripwire("reapAbandonedMatches");
            svc.reconcilePlayingMatches =
                tripwire("reconcilePlayingMatches");

            return { svc, spies };

        };

        const kSweep = (svc, matchId) =>
            svc.__reapOnlyTheseMatchIdsForTests([String(matchId)]);

        // "BOTH players abandoned" log lines for THIS match only -
        // written by _cancelTournament for a bracket match (and by
        // _void for a 1v1, which this section never builds).
        const kVoidLines = (spies, matchId) => spies.lines.filter((l) =>
            l.includes(`match=${matchId}`) &&
            l.includes("BOTH players abandoned")).length;

        const kBackdate = async (matchId, userId) => {
            const r = await db.query(
                `UPDATE match_players
                 SET left_at = NOW() - INTERVAL '1 hour'
                 WHERE match_id = $1 AND user_id = $2`,
                [matchId, userId]);
            if (r.rowCount !== 1) {
                throw new Error(`K backdate hit ${r.rowCount} rows`);
            }
        };

        // Departed NOW - inside the grace window.
        const kMarkFresh = async (matchId, userId) => {
            const r = await db.query(
                `UPDATE match_players SET left_at = NOW()
                 WHERE match_id = $1 AND user_id = $2`,
                [matchId, userId]);
            if (r.rowCount !== 1) {
                throw new Error(`K fresh left_at hit ${r.rowCount} rows`);
            }
        };

        // A started 4-player cup, semi-final A PLAYING. Seat 1 is
        // always backdated past the grace; seat 2 only when
        // secondLeft is "stale" ("none" leaves it to the caller).
        const kFixture = async (label, { secondLeft }) => {

            const cupK = await TournamentService.create({
                name: `K ${label} Cup ${Date.now()}`,
                entryFeeUnits: ENTRY_FEE,
                maxPlayers: 4
            });

            const entrants = [];

            for (let i = 0; i < 4; i += 1) {
                const id = await makeUser(`${label}${i + 1}`);
                entrants.push(id);
                const r = await TournamentService.register(cupK.id, id);
                if (!r || r.success !== true) {
                    throw new Error("K registration refused: " +
                        JSON.stringify(r));
                }
            }

            const s = await TournamentService.start(cupK.id);

            if (!s || s.success !== true) {
                throw new Error("K start failed: " + JSON.stringify(s));
            }

            const semi = (await matchesOf(cupK.id))[0];
            const seats = await seatsOf(semi.id);

            if (seats.length !== 2) {
                throw new Error("K semi-final is not seated by two");
            }

            await startPlaying(semi.id);

            const seat1 = String(seats[0]);
            const seat2 = String(seats[1]);

            await kBackdate(semi.id, seat1);

            if (secondLeft === "stale") {
                await kBackdate(semi.id, seat2);
            }

            return { cupK, entrants, semi, seat1, seat2 };

        };

        // Exact-string snapshot: wallets, the cup's escrows and
        // every ledger row of the entrants.
        const kMoney = async (tournamentId, users) => ({
            wallets: (await db.query(
                `SELECT user_id, available_balance, locked_balance
                 FROM wallets WHERE user_id = ANY($1)
                 ORDER BY user_id::text`, [users])).rows.map((w) => ({
                userId: String(w.user_id),
                available: String(w.available_balance),
                locked: String(w.locked_balance)
            })),
            escrows: (await db.query(
                `SELECT id, user_id, amount, released_amount, status,
                        match_id, tournament_id
                 FROM escrows WHERE tournament_id = $1
                 ORDER BY id::text`, [tournamentId])).rows.map((e) => ({
                id: String(e.id),
                userId: String(e.user_id),
                amount: String(e.amount),
                released: String(e.released_amount),
                status: e.status,
                matchId: e.match_id === null ? null : String(e.match_id),
                tournamentId: e.tournament_id === null
                    ? null : String(e.tournament_id)
            })),
            ledger: (await db.query(
                `SELECT id, user_id, type, amount, reference_id,
                        balance_before, balance_after
                 FROM wallet_transactions WHERE user_id = ANY($1)
                 ORDER BY id::text`, [users])).rows.map((r) => ({
                id: String(r.id),
                userId: String(r.user_id),
                type: String(r.type),
                amount: String(r.amount),
                referenceId: r.reference_id === null
                    ? null : String(r.reference_id),
                before: r.balance_before === null
                    ? null : String(r.balance_before),
                after: r.balance_after === null
                    ? null : String(r.balance_after)
            }))
        });

        const kRows = (a, b, keys) =>
            a.length === b.length &&
            a.every((row, i) => keys.every((k) => row[k] === b[i][k]));

        const kSameMoney = (a, b) =>
            kRows(a.wallets, b.wallets,
                ["userId", "available", "locked"]) &&
            kRows(a.escrows, b.escrows,
                ["id", "userId", "amount", "released", "status",
                    "matchId", "tournamentId"]) &&
            kRows(a.ledger, b.ledger,
                ["id", "userId", "type", "amount", "referenceId",
                    "before", "after"]);

        // available + locked across the snapshot, as BigInt.
        const kTotal = (m) => m.wallets.reduce(
            (sum, w) => sum + BigInt(w.available) + BigInt(w.locked), 0n);

        const kMatchRow = async (matchId) => (await db.query(
            `SELECT status, winner_id, finished_at, tournament_match_id
             FROM matches WHERE id = $1`, [matchId])).rows[0];

        const kLeftAt = async (matchId) => JSON.stringify((await db.query(
            `SELECT user_id::text AS user_id, left_at::text AS left_at
             FROM match_players WHERE match_id = $1
             ORDER BY seat_number`, [matchId])).rows);

        const kBracket = async (tournamentId) => {
            const r = (await db.query(
                `SELECT bracket FROM tournaments WHERE id = $1`,
                [tournamentId])).rows[0];
            return r && typeof r.bracket === "string"
                ? JSON.parse(r.bracket) : (r ? r.bracket : null);
        };

        const kPlayerStatus = async (tournamentId, userId) =>
            (await db.query(
                `SELECT status FROM tournament_players
                 WHERE tournament_id = $1 AND user_id = $2`,
                [tournamentId, userId])).rows[0]?.status ?? null;

        const kRefsTo = (matchId) => num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE reference_id = $1`, [matchId]);

        // The stuck state: tournament IN_PROGRESS, match PLAYING with
        // no winner, its node unresolved, no champion, both seats
        // still PLAYING in the tournament.
        const kStuck = async (fx) => {

            const t = (await db.query(
                `SELECT status FROM tournaments WHERE id = $1`,
                [fx.cupK.id])).rows[0];
            const row = await kMatchRow(fx.semi.id);
            const bracket = await kBracket(fx.cupK.id);
            const node = bracket && Array.isArray(bracket.matches)
                ? bracket.matches.find(
                    (m) => m.id === row.tournament_match_id)
                : null;
            const s1 = await kPlayerStatus(fx.cupK.id, fx.seat1);
            const s2 = await kPlayerStatus(fx.cupK.id, fx.seat2);

            const ok = Boolean(t) && t.status === "IN_PROGRESS" &&
                Boolean(row) && row.status === "PLAYING" &&
                row.winner_id === null && row.finished_at === null &&
                Boolean(node) && node.resolved === false &&
                node.winner === null &&
                bracket.championId === null &&
                s1 === "PLAYING" && s2 === "PLAYING";

            return {
                ok,
                detail: JSON.stringify({
                    tournament: t && t.status, match: row, node,
                    championId: bracket && bracket.championId, s1, s2
                })
            };

        };

        // The exact cancelling sweep: one candidate, the tournament
        // cancelled, nothing settled, voided, skipped or failed, and
        // the outcome naming both stale seats and the refund.
        const kCancelledSweep = (summary, fx, expectedMatchIds) => {
            const out = summary && Array.isArray(summary.outcomes)
                ? summary.outcomes[0] : null;
            return Boolean(summary) &&
                summary.examined === 1 &&
                summary.tournamentCancelled === 1 &&
                summary.bothAbandoned === 0 &&
                summary.voided === 0 &&
                summary.settled === 0 &&
                summary.skipped === 0 &&
                summary.failed === 0 &&
                summary.outcomes.length === 1 &&
                Boolean(out) &&
                String(out.matchId) === String(fx.semi.id) &&
                out.reason === ABANDONMENT.TOURNAMENT_CANCELLED &&
                String(out.tournamentId) === String(fx.cupK.id) &&
                Array.isArray(out.cancelledMatchIds) &&
                out.cancelledMatchIds.map(String).sort().join() ===
                    expectedMatchIds.map(String).sort().join() &&
                out.refundedPlayers === 4 &&
                BigInt(out.refundedUnits) === 4n * K_FEE &&
                Array.isArray(out.players) &&
                out.players.map(String).sort().join() ===
                    [fx.seat1, fx.seat2].sort().join();
        };

        // The exact waiting sweep (one seat stale, the other still
        // inside its own grace): judged AWAITING_GRACE and counted as
        // skipped - nothing settled, voided, cancelled or failed.
        const kAwaitingSweep = (summary, fx) => {
            const out = summary && Array.isArray(summary.outcomes)
                ? summary.outcomes[0] : null;
            return Boolean(summary) &&
                summary.examined === 1 &&
                summary.tournamentCancelled === 0 &&
                summary.bothAbandoned === 0 &&
                summary.voided === 0 &&
                summary.settled === 0 &&
                summary.skipped === 1 &&
                summary.failed === 0 &&
                summary.outcomes.length === 1 &&
                Boolean(out) &&
                String(out.matchId) === String(fx.semi.id) &&
                out.reason === ABANDONMENT.AWAITING_GRACE &&
                String(out.tournamentId) === String(fx.cupK.id) &&
                out.stale === 1 && out.departed === 2;
        };

        // Tournament row, bracket text and every entrant's status.
        const kTournamentState = async (tournamentId) => ({
            row: (await db.query(
                `SELECT status, completed_at::text AS completed_at,
                        bracket::text AS bracket
                 FROM tournaments WHERE id = $1`,
                [tournamentId])).rows[0] || null,
            players: (await db.query(
                `SELECT user_id::text AS user_id, status
                 FROM tournament_players WHERE tournament_id = $1
                 ORDER BY user_id::text`, [tournamentId])).rows
        });

        // Rating/XP/record columns, as text, for an exact compare.
        const kRatings = async (userIds) => JSON.stringify((await db.query(
            `SELECT id::text AS id, rating::text AS rating,
                    exp::text AS exp, wins::text AS wins,
                    losses::text AS losses,
                    matches_played::text AS matches_played
             FROM users WHERE id = ANY($1::uuid[])
             ORDER BY id::text`, [userIds])).rows);

        // Per-match rating/XP record of ONE match's seats, as text,
        // for an exact compare. Columns from 003_player_progression.
        const kMatchPlayerRecords = async (matchId) =>
            JSON.stringify((await db.query(
                `SELECT match_id::text AS match_id,
                        user_id::text AS user_id,
                        rating_before::text AS rating_before,
                        rating_after::text AS rating_after,
                        xp_awarded::text AS xp_awarded
                 FROM match_players WHERE match_id = $1
                 ORDER BY user_id::text`, [matchId])).rows);

        const kRefundRows = (tournamentId) => num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_REFUND' AND reference_id = $1`,
            [tournamentId]);

        const kPrizeRows = (tournamentId) => num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_PRIZE' AND reference_id = $1`,
            [tournamentId]);

        // The refunded end state of a cancelled cup: every escrow
        // REFUNDED, exactly one refund row per entrant of exactly the
        // fee, every wallet back to its pre-entry balance.
        const kRefundedExactly = (money, entrants, tournamentId) => {
            const refunds = money.ledger.filter((r) =>
                r.type === "TOURNAMENT_REFUND" &&
                r.referenceId === String(tournamentId));
            return money.escrows.length === 4 &&
                money.escrows.every((e) =>
                    e.status === "REFUNDED" && e.released === "0") &&
                refunds.length === 4 &&
                entrants.every((u) => refunds.filter(
                    (r) => r.userId === String(u)).length === 1) &&
                refunds.every((r) =>
                    BigInt(r.amount) === K_FEE &&
                    BigInt(r.after) - BigInt(r.before) === K_FEE) &&
                money.wallets.length === 4 &&
                money.wallets.every((w) =>
                    BigInt(w.available) === K_START &&
                    BigInt(w.locked) === 0n) &&
                kTotal(money) === 4n * K_START;
        };

        const kBaselineEscrows = async (fx, before) =>
            before.escrows.length === 4 &&
            before.escrows.every((e) =>
                e.status === "LOCKED" && e.released === "0" &&
                e.matchId === null &&
                e.tournamentId === String(fx.cupK.id)) &&
            await num(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE match_id = $1`, [fx.semi.id]) === 0;

        // State shared by K1 -> K3 -> K4, set only once K1 completed.
        // A later step never starts on a missing or half-finished
        // earlier one: that is recorded as a FAILURE. K1E and K5 use
        // their OWN independent fixtures and share nothing.
        let k1 = null;

        // ---- K1: both seats stale - the tournament is cancelled ----
        try {

            const fx = await kFixture("k1", { secondLeft: "stale" });
            const { svc, spies } = kService();

            const semiB = (await matchesOf(fx.cupK.id)).find(
                (m) => String(m.id) !== String(fx.semi.id));

            if (!semiB) {
                throw new Error("K1: the other semi-final was not found");
            }

            const before = await kMoney(fx.cupK.id, fx.entrants);
            const tBefore = await kTournamentState(fx.cupK.id);

            check("K1.0 baseline: tournament IN_PROGRESS, semi-final A " +
                "PLAYING with both left_at older than the grace, " +
                "semi-final B WAITING, four LOCKED tournament escrows " +
                "with match_id NULL, zero escrows for the match",
                Boolean(tBefore.row) &&
                tBefore.row.status === "IN_PROGRESS" &&
                (await kMatchRow(fx.semi.id)).status === "PLAYING" &&
                (await kMatchRow(semiB.id)).status === "WAITING" &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND left_at IS NOT NULL
                     AND left_at < NOW() -
                         ($2::bigint * INTERVAL '1 millisecond')`,
                    [fx.semi.id, K_GRACE_MS]) === 2 &&
                await kBaselineEscrows(fx, before) &&
                before.wallets.every((w) =>
                    BigInt(w.available) === K_START - K_FEE &&
                    BigInt(w.locked) === K_FEE),
                JSON.stringify(before.escrows));

            const summary = await kSweep(svc, fx.semi.id);

            check("K1.1 the scoped sweep reports tournamentCancelled: 1 " +
                "and a TOURNAMENT_CANCELLED outcome naming both live " +
                "bracket matches and four refunds; nothing settled, " +
                "voided or failed",
                kCancelledSweep(summary, fx, [fx.semi.id, semiB.id]),
                JSON.stringify(summary));

            const tAfter = await kTournamentState(fx.cupK.id);

            check("K1.2 the tournament is CANCELLED with completed_at set",
                Boolean(tAfter.row) &&
                tAfter.row.status === "CANCELLED" &&
                tAfter.row.completed_at !== null,
                JSON.stringify(tAfter.row && {
                    status: tAfter.row.status,
                    completed_at: tAfter.row.completed_at }));

            const rowA = await kMatchRow(fx.semi.id);
            const rowB = await kMatchRow(semiB.id);

            check("K1.3 both live bracket matches are CANCELLED, with no " +
                "winner and finished_at set",
                [rowA, rowB].every((r) => Boolean(r) &&
                    r.status === "CANCELLED" &&
                    r.winner_id === null && r.finished_at !== null) &&
                (await matchesOf(fx.cupK.id)).length === 2,
                JSON.stringify({ rowA, rowB }));

            const bracket = await kBracket(fx.cupK.id);

            check("K1.4 the bracket is not advanced: byte-identical to " +
                "the baseline, no node resolved, no champion",
                tAfter.row.bracket === tBefore.row.bracket &&
                Boolean(bracket) &&
                bracket.matches.every((m) => m.resolved === false) &&
                bracket.championId === null);

            const after = await kMoney(fx.cupK.id, fx.entrants);

            check("K1.5 every entrant refunded exactly once: four " +
                "REFUNDED escrows, one TOURNAMENT_REFUND of the fee per " +
                "entrant, every wallet back to its exact pre-entry " +
                "balance, BigInt total conserved",
                kRefundedExactly(after, fx.entrants, fx.cupK.id) &&
                kTotal(before) === kTotal(after) &&
                await kRefundRows(fx.cupK.id) === 4,
                JSON.stringify({ wallets: after.wallets,
                    escrows: after.escrows }));

            check("K1.6 no match-level settlement and no prize: no ledger " +
                "row references either bracket match, no " +
                "TOURNAMENT_PRIZE, and the entrants' ledger is exactly " +
                "four entries plus four refunds",
                await kRefsTo(fx.semi.id) === 0 &&
                await kRefsTo(semiB.id) === 0 &&
                await kPrizeRows(fx.cupK.id) === 0 &&
                after.ledger.length === 8 &&
                after.ledger.filter((r) =>
                    r.type === "TOURNAMENT_ENTRY").length === 4 &&
                after.ledger.filter((r) =>
                    r.type === "TOURNAMENT_REFUND").length === 4,
                JSON.stringify(after.ledger.map((r) => r.type)));

            const notice = spies.cancelled[0] || null;

            check("K1.7 no settlement and no void notification; exactly " +
                "one tournament-cancelled notification naming the cup, " +
                "both cancelled matches and all four entrants",
                spies.settled.length === 0 &&
                spies.voided.length === 0 &&
                spies.cancelled.length === 1 &&
                Boolean(notice) &&
                notice.success === true &&
                notice.alreadyCancelled === false &&
                String(notice.tournamentId) === String(fx.cupK.id) &&
                notice.cancelledMatchIds.map(String).sort().join() ===
                    [fx.semi.id, semiB.id].map(String).sort().join() &&
                Array.isArray(notice.entrantIds) &&
                notice.entrantIds.map(String).sort().join() ===
                    fx.entrants.map(String).sort().join(),
                JSON.stringify(spies.cancelled));

            check("K1.8 every active/registered entrant is WITHDRAWN " +
                "(none was ELIMINATED in this fixture - see K1E)",
                tAfter.players.length === 4 &&
                tAfter.players.every((p) => p.status === "WITHDRAWN"),
                JSON.stringify(tAfter.players));

            const record = await TournamentService.recordMatchResult(
                fx.semi.id);
            const fin = await TournamentService.finalize(fx.cupK.id);

            check("K1.9 no champion or winner is invented: advancement " +
                "is refused (MATCH_NOT_SETTLED, CANCELLED) and " +
                "finalisation is refused (TOURNAMENT_CANCELLED)",
                Boolean(record) && record.success === false &&
                record.reason === "MATCH_NOT_SETTLED" &&
                record.status === "CANCELLED" &&
                Boolean(fin) && fin.success === false &&
                fin.reason === "TOURNAMENT_CANCELLED" &&
                (await kBracket(fx.cupK.id)).championId === null &&
                await kPrizeRows(fx.cupK.id) === 0,
                JSON.stringify({ record, fin }));

            k1 = { fx, svc, spies, semiB, before,
                postCancel: await kMoney(fx.cupK.id, fx.entrants),
                tAfter: await kTournamentState(fx.cupK.id) };

        } catch (error) {

            check("K1.ERR the K1 case ran to completion", false,
                error && error.message);

        }

        // ---- K1E: an already-ELIMINATED entrant stays ELIMINATED ----
        //
        // Independent fixture: semi-final B is played and advanced
        // FIRST (its loser ELIMINATED, its winner waiting for the
        // final), then semi-final A's two players both go stale. The
        // cancellation keeps the finished match and the ELIMINATED
        // status, withdraws everyone else and refunds all four.
        try {

            const fx = await kFixture("k1e", { secondLeft: "stale" });
            const { svc, spies } = kService();

            const semiB = (await matchesOf(fx.cupK.id)).find(
                (m) => String(m.id) !== String(fx.semi.id));

            if (!semiB) {
                throw new Error("K1E: the other semi-final was not found");
            }

            const seatsB = (await seatsOf(semiB.id)).map(String);
            const winnerB = seatsB[0];
            const loserB = seatsB[1];

            const played = await playMatch(semiB.id, winnerB);

            if (!played.advanced || played.advanced.success !== true) {
                throw new Error("K1E: semi-final B did not advance: " +
                    JSON.stringify(played.advanced));
            }

            const rowBBefore = await kMatchRow(semiB.id);
            const before = await kMoney(fx.cupK.id, fx.entrants);

            // Taken AFTER semi-final B's real settlement and BEFORE the
            // cancellation sweep, so the comparison isolates what the
            // cancellation does - not what normal settlement did.
            const ratingsBBefore = await kRatings(seatsB);
            const recordsBBefore = await kMatchPlayerRecords(semiB.id);

            const summary = await kSweep(svc, fx.semi.id);

            const tAfter = await kTournamentState(fx.cupK.id);
            const status = Object.fromEntries(
                tAfter.players.map((p) => [p.user_id, p.status]));
            const rowBAfter = await kMatchRow(semiB.id);
            const after = await kMoney(fx.cupK.id, fx.entrants);
            const ratingsBAfter = await kRatings(seatsB);
            const recordsBAfter = await kMatchPlayerRecords(semiB.id);

            check("K1E.1 the sweep cancels the tournament; only the live " +
                "semi-final A is cancelled (B had already finished)",
                kCancelledSweep(summary, fx, [fx.semi.id]) &&
                tAfter.row.status === "CANCELLED",
                JSON.stringify(summary));

            check("K1E.2 the ELIMINATED loser of semi-final B stays " +
                "ELIMINATED; semi-final B's winner and both semi-final " +
                "A players become WITHDRAWN",
                status[loserB] === "ELIMINATED" &&
                status[winnerB] === "WITHDRAWN" &&
                status[fx.seat1] === "WITHDRAWN" &&
                status[fx.seat2] === "WITHDRAWN",
                JSON.stringify(status));

            check("K1E.3 the finished semi-final B keeps its result " +
                "(FINISHED, same winner, same finished_at)",
                Boolean(rowBAfter) && rowBAfter.status === "FINISHED" &&
                String(rowBAfter.winner_id) === winnerB &&
                JSON.stringify(rowBAfter) === JSON.stringify(rowBBefore),
                JSON.stringify({ rowBBefore, rowBAfter }));

            const parsedRatings = JSON.parse(ratingsBBefore);
            const parsedRecords = JSON.parse(recordsBBefore);

            check("K1E.3a the cancellation changed no rating, XP (exp), " +
                "wins, losses or matches_played of EITHER semi-final B " +
                "player (exact text compare, both players present)",
                parsedRatings.length === 2 &&
                parsedRatings.map((r) => r.id).sort().join() ===
                    [...seatsB].sort().join() &&
                ratingsBAfter === ratingsBBefore,
                `before=${ratingsBBefore} after=${ratingsBAfter}`);

            check("K1E.3b the cancellation changed no per-match " +
                "rating_before, rating_after or xp_awarded of semi-final " +
                "B's two seats (scoped to semi-final B, exact text " +
                "compare)",
                parsedRecords.length === 2 &&
                parsedRecords.every((r) =>
                    r.match_id === String(semiB.id)) &&
                parsedRecords.map((r) => r.user_id).sort().join() ===
                    [...seatsB].sort().join() &&
                recordsBAfter === recordsBBefore,
                `before=${recordsBBefore} after=${recordsBAfter}`);

            check("K1E.4 all four entrants refunded exactly once, money " +
                "conserved, no prize, exactly one cancellation " +
                "notification",
                kRefundedExactly(after, fx.entrants, fx.cupK.id) &&
                kTotal(before) === kTotal(after) &&
                await kPrizeRows(fx.cupK.id) === 0 &&
                spies.cancelled.length === 1 &&
                spies.settled.length === 0 &&
                spies.voided.length === 0,
                JSON.stringify({ wallets: after.wallets,
                    cancelled: spies.cancelled.length }));

        } catch (error) {

            check("K1E.ERR the K1E case ran to completion", false,
                error && error.message);

        }

        // ---- K2: one seat stale, the other inside its grace ----
        //
        // Both departed, but seat 2 is still inside its OWN grace.
        // P1F-78 decision P1: not a decision point - AWAITING_GRACE,
        // nothing settled, voided or cancelled; the next sweep judges
        // again. (This is NOT the 1v1 CP536 zero-grace void.)
        try {

            const fx = await kFixture("k2", { secondLeft: "none" });
            const { svc, spies } = kService();

            // Immediately before the sweep: well inside 60 s.
            await kMarkFresh(fx.semi.id, fx.seat2);

            const before = await kMoney(fx.cupK.id, fx.entrants);
            const leftBefore = await kLeftAt(fx.semi.id);
            const tBefore = await kTournamentState(fx.cupK.id);

            check("K2.0 baseline: one left_at older than the " +
                "grace, the other departed but inside it; four LOCKED " +
                "tournament escrows with match_id NULL",
                (await kMatchRow(fx.semi.id)).status === "PLAYING" &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at < NOW() -
                         ($3::bigint * INTERVAL '1 millisecond')`,
                    [fx.semi.id, fx.seat1, K_GRACE_MS]) === 1 &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at IS NOT NULL
                     AND left_at >= NOW() -
                         ($3::bigint * INTERVAL '1 millisecond')`,
                    [fx.semi.id, fx.seat2, K_GRACE_MS]) === 1 &&
                await kBaselineEscrows(fx, before),
                JSON.stringify(before.escrows));

            const summary = await kSweep(svc, fx.semi.id);

            check("K2.1 the sweep judges AWAITING_GRACE (one stale, one " +
                "still inside its own grace): no cancellation, no " +
                "settlement, no void, counted as skipped",
                kAwaitingSweep(summary, fx),
                JSON.stringify(summary));

            const stuck = await kStuck(fx);
            const tAfter = await kTournamentState(fx.cupK.id);
            const after = await kMoney(fx.cupK.id, fx.entrants);

            check("K2.2 the tournament is still IN_PROGRESS and the match " +
                "still PLAYING with no winner; left_at unchanged; the " +
                "bracket byte-identical (no advancement) and every " +
                "entrant status unchanged",
                stuck.ok &&
                Boolean(tAfter.row) &&
                tAfter.row.status === "IN_PROGRESS" &&
                tAfter.row.bracket === tBefore.row.bracket &&
                JSON.stringify(tAfter.players) ===
                    JSON.stringify(tBefore.players) &&
                await kLeftAt(fx.semi.id) === leftBefore,
                stuck.detail);

            check("K2.3 no refund and no money movement: wallets, " +
                "escrows (all LOCKED) and every ledger row identical; " +
                "no ledger row references the match",
                kSameMoney(before, after) &&
                after.escrows.every((e) => e.status === "LOCKED") &&
                await kRefundRows(fx.cupK.id) === 0 &&
                await kRefsTo(fx.semi.id) === 0,
                JSON.stringify(after.escrows));

            check("K2.4 no settlement, void or cancellation notification, " +
                "and no BOTH-abandoned log line",
                spies.voided.length === 0 &&
                spies.settled.length === 0 &&
                spies.cancelled.length === 0 &&
                kVoidLines(spies, fx.semi.id) === 0,
                JSON.stringify(spies));

        } catch (error) {

            check("K2.ERR the K2 case ran to completion", false,
                error && error.message);

        }

        // ---- K3: repeated sweeps of K1's match ----
        if (!k1) {

            check("K3.ERR not started: K1 did not complete", false);

        } else try {

            const { fx, svc, spies, semiB, postCancel, tAfter } = k1;

            // The contract for an already-cancelled tournament, from
            // the implementation:
            //   - the sweep: a CANCELLED match is no longer PLAYING,
            //     so findAbandonedMatches never selects it again;
            //   - cancelForDoubleAbandonment: the trigger is not in
            //     the live set and the tournament is CANCELLED, so it
            //     returns _alreadyCancelled (TournamentService.js);
            //   - cancel(): status CANCELLED -> alreadyCancelled.
            const sweeps = [];

            for (let pass = 0; pass < 2; pass += 1) {
                sweeps.push(await kSweep(svc, fx.semi.id));
            }

            const direct = await TournamentService
                .cancelForDoubleAbandonment(fx.semi.id,
                    { graceMs: K_GRACE_MS, db });

            const plain = await TournamentService.cancel(
                fx.cupK.id, { db });

            const after = await kMoney(fx.cupK.id, fx.entrants);
            const tNow = await kTournamentState(fx.cupK.id);

            check("K3.1 repeated sweeps find nothing: examined 0, nothing " +
                "cancelled, settled, voided or failed",
                sweeps.length === 2 &&
                sweeps.every((s) => Boolean(s) &&
                    s.examined === 0 && s.outcomes.length === 0 &&
                    s.tournamentCancelled === 0 && s.settled === 0 &&
                    s.voided === 0 && s.failed === 0),
                JSON.stringify(sweeps));

            check("K3.2 a direct repeat cancellation returns the stable " +
                "already-cancelled result, and cancel() returns " +
                "alreadyCancelled - both refunding nothing",
                JSON.stringify(direct) === JSON.stringify({
                    success: true,
                    alreadyCancelled: true,
                    tournamentId: fx.cupK.id,
                    cancelledMatchIds: [],
                    refundedPlayers: 0,
                    refundedUnits: 0,
                    entrantIds: []
                }) &&
                Boolean(plain) && plain.success === true &&
                plain.alreadyCancelled === true &&
                plain.refundedPlayers === 0 &&
                BigInt(plain.refundedUnits) === 0n,
                JSON.stringify({ direct, plain }));

            check("K3.3 nothing changed: wallets, escrows and every ledger " +
                "row identical to just after K1; still exactly four " +
                "refund rows; tournament, bracket and statuses " +
                "unchanged; no champion",
                kSameMoney(postCancel, after) &&
                await kRefundRows(fx.cupK.id) === 4 &&
                JSON.stringify(tNow) === JSON.stringify(tAfter) &&
                (await kBracket(fx.cupK.id)).championId === null &&
                (await kMatchRow(fx.semi.id)).status === "CANCELLED" &&
                (await kMatchRow(semiB.id)).status === "CANCELLED",
                JSON.stringify(after.escrows));

            check("K3.4 no additional notification and no further " +
                "BOTH-abandoned log line",
                spies.cancelled.length === 1 &&
                spies.settled.length === 0 &&
                spies.voided.length === 0 &&
                kVoidLines(spies, fx.semi.id) === 1,
                JSON.stringify(spies));

        } catch (error) {

            check("K3.ERR the K3 case ran to completion", false,
                error && error.message);

        }

        // ---- K4: the other semi-final after the cancellation ----
        //
        // K1 cancelled semi-final B too (it was a live WAITING match).
        // An attempt to finish it is refused by settlement's status
        // guard, and advancement has nothing to advance. The match is
        // deliberately NOT put back to PLAYING first: that would be a
        // fixture write the production path cannot perform.
        if (!k1) {

            check("K4.ERR not started: K1 did not complete", false);

        } else try {

            const { fx, spies, semiB, postCancel, tAfter } = k1;

            const seatsB = (await seatsOf(semiB.id)).map(String);
            const winnerB = seatsB[0];
            const ratingsBefore = await kRatings(seatsB);

            let settleError = null;

            try {
                await MatchSettlementService.settleMatch(
                    semiB.id, winnerB);
            } catch (error) {
                settleError = error;
            }

            const advanced = await TournamentService.recordMatchResult(
                semiB.id, { db });

            check("K4.1 settling the other semi-final is refused because " +
                "it was cancelled with the tournament, and advancement " +
                "is refused (MATCH_NOT_SETTLED, CANCELLED)",
                settleError !== null &&
                /status is CANCELLED/.test(settleError.message) &&
                Boolean(advanced) && advanced.success === false &&
                advanced.reason === "MATCH_NOT_SETTLED" &&
                advanced.status === "CANCELLED",
                JSON.stringify({
                    settle: settleError && settleError.message,
                    advanced }));

            const tNow = await kTournamentState(fx.cupK.id);
            const bracket = await kBracket(fx.cupK.id);

            check("K4.2 no orphan final, no bracket node resolved, no " +
                "champion, and no entrant moved from WITHDRAWN to " +
                "ELIMINATED",
                (await matchesOf(fx.cupK.id)).length === 2 &&
                tNow.row.bracket === tAfter.row.bracket &&
                bracket.matches.every((m) => m.resolved === false) &&
                bracket.championId === null &&
                tNow.players.every((p) => p.status === "WITHDRAWN") &&
                (await kMatchRow(semiB.id)).status === "CANCELLED",
                JSON.stringify(tNow.players));

            check("K4.3 the refused settlement changed no rating, XP or " +
                "win/loss record",
                (await kRatings(seatsB)) === ratingsBefore,
                ratingsBefore);

            const after = await kMoney(fx.cupK.id, fx.entrants);

            check("K4.4 refunds still exactly once and money conserved: " +
                "identical to just after K1, four refund rows, BigInt " +
                "total equals four starting balances, no prize",
                kSameMoney(postCancel, after) &&
                kRefundedExactly(after, fx.entrants, fx.cupK.id) &&
                await kRefundRows(fx.cupK.id) === 4 &&
                await kPrizeRows(fx.cupK.id) === 0 &&
                spies.cancelled.length === 1 &&
                spies.settled.length === 0,
                `total=${kTotal(after).toString()}`);

        } catch (error) {

            check("K4.ERR the K4 case ran to completion", false,
                error && error.message);

        }

        // ---- K5: one player reconnects - the one-sided forfeit ----
        //
        // INDEPENDENT fixture (P1F-91): a fresh tournament, fresh
        // users, fresh entry escrows and a fresh bracket match. K1's
        // cancelled tournament is never reused. Seat 1 is backdated
        // past the grace; seat 2 departs NOW (inside its grace) and
        // then reconnects through the REAL production write. The next
        // sweep sees one stale seat and one present seat: the
        // existing, unchanged one-sided forfeit to the player who
        // came back, then exactly one advancement.
        try {

            const fx = await kFixture("k5", { secondLeft: "none" });
            const { svc, spies } = kService();

            await kMarkFresh(fx.semi.id, fx.seat2);

            const before = await kMoney(fx.cupK.id, fx.entrants);
            const stuckBefore = await kStuck(fx);

            check("K5.0 baseline: a fresh IN_PROGRESS cup, its own four " +
                "LOCKED escrows, seat 1 stale and seat 2 departed inside " +
                "its grace",
                stuckBefore.ok &&
                await kBaselineEscrows(fx, before) &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at < NOW() -
                         ($3::bigint * INTERVAL '1 millisecond')`,
                    [fx.semi.id, fx.seat1, K_GRACE_MS]) === 1 &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at IS NOT NULL
                     AND left_at >= NOW() -
                         ($3::bigint * INTERVAL '1 millisecond')`,
                    [fx.semi.id, fx.seat2, K_GRACE_MS]) === 1 &&
                (!k1 || String(fx.cupK.id) !== String(k1.fx.cupK.id)),
                stuckBefore.detail);

            // The REAL production reconnect write.
            const cleared = await clearPlayerLeft(fx.semi.id, fx.seat2);

            check("K5.1 the real reconnect write is observed: it clears " +
                "the second player's left_at before the next sweep, and " +
                "the first player is still stale",
                cleared === 1 &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at IS NULL`,
                    [fx.semi.id, fx.seat2]) === 1 &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at < NOW() -
                         ($3::bigint * INTERVAL '1 millisecond')`,
                    [fx.semi.id, fx.seat1, K_GRACE_MS]) === 1,
                `cleared=${cleared}`);

            const summary = await kSweep(svc, fx.semi.id);
            const out = summary && Array.isArray(summary.outcomes)
                ? summary.outcomes[0] : null;

            check("K5.2 the next sweep forfeits to the player who came " +
                "back (SETTLED, TOURNAMENT_ADVANCE) and notifies the " +
                "settlement exactly once; no void notification",
                Boolean(summary) &&
                summary.examined === 1 && summary.settled === 1 &&
                summary.bothAbandoned === 0 && summary.voided === 0 &&
                summary.tournamentCancelled === 0 &&
                summary.failed === 0 &&
                summary.outcomes.length === 1 &&
                Boolean(out) && out.reason === ABANDONMENT.SETTLED &&
                String(out.winnerId) === fx.seat2 &&
                String(out.loserId) === fx.seat1 &&
                Boolean(out.outcome) &&
                out.outcome.status === "TOURNAMENT_ADVANCE" &&
                spies.settled.length === 1 &&
                spies.settled[0].matchId === String(fx.semi.id) &&
                spies.settled[0].winnerId === fx.seat2 &&
                spies.settled[0].status === "TOURNAMENT_ADVANCE" &&
                spies.voided.length === 0 &&
                spies.cancelled.length === 0,
                JSON.stringify({ summary, spies }));

            const row = await kMatchRow(fx.semi.id);

            check("K5.3 the match is FINISHED with the returning player " +
                "as winner",
                Boolean(row) && row.status === "FINISHED" &&
                String(row.winner_id) === fx.seat2,
                JSON.stringify(row));

            // What server.js's advanceTournament does on
            // onMatchSettled for a TOURNAMENT_ADVANCE outcome.
            const advanced = await TournamentService.recordMatchResult(
                fx.semi.id);

            const bracketAfter = await kBracket(fx.cupK.id);
            const nodeA = bracketAfter.matches.find(
                (m) => m.id === row.tournament_match_id);

            // The other semi-final of THIS fixture has not been
            // played, so no final can be opened yet.
            check("K5.4 exactly one advancement: the returning player " +
                "advances, the other is ELIMINATED, the node resolves to " +
                "the returning player, the tournament stays IN_PROGRESS, " +
                "and no final is opened while the other semi-final is " +
                "unplayed",
                Boolean(advanced) && advanced.success === true &&
                advanced.alreadyAdvanced === false &&
                String(advanced.winnerId) === fx.seat2 &&
                String(advanced.eliminatedId) === fx.seat1 &&
                Array.isArray(advanced.nextMatches) &&
                advanced.nextMatches.length === 0 &&
                (await matchesOf(fx.cupK.id)).length === 2 &&
                Boolean(nodeA) && nodeA.resolved === true &&
                String(nodeA.winner) === fx.seat2 &&
                bracketAfter.championId === null &&
                await kPlayerStatus(fx.cupK.id, fx.seat1) ===
                    "ELIMINATED" &&
                await kPlayerStatus(fx.cupK.id, fx.seat2) === "PLAYING" &&
                (await kTournamentState(fx.cupK.id)).row.status ===
                    "IN_PROGRESS",
                JSON.stringify({ advanced, nodeA }));

            const after = await kMoney(fx.cupK.id, fx.entrants);

            check("K5.5 still no money moved: the snapshot is identical " +
                "to this fixture's baseline, the BigInt total is " +
                "conserved, all four escrows LOCKED, no refund, no ledger " +
                "row references the match",
                kSameMoney(before, after) &&
                kTotal(before) === kTotal(after) &&
                after.escrows.length === 4 &&
                after.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0") &&
                await kRefundRows(fx.cupK.id) === 0 &&
                await kRefsTo(fx.semi.id) === 0,
                `total ${kTotal(before).toString()} -> ` +
                `${kTotal(after).toString()}`);

            const repeat = await kSweep(svc, fx.semi.id);
            const again = await TournamentService.recordMatchResult(
                fx.semi.id);

            check("K5.6 repeats change nothing: the sweep no longer " +
                "finds the match, advancement is alreadyAdvanced, no " +
                "further notification",
                Boolean(repeat) && repeat.examined === 0 &&
                repeat.outcomes.length === 0 && repeat.settled === 0 &&
                repeat.tournamentCancelled === 0 &&
                Boolean(again) && again.success === true &&
                again.alreadyAdvanced === true &&
                spies.settled.length === 1 &&
                spies.voided.length === 0 &&
                spies.cancelled.length === 0 &&
                (await matchesOf(fx.cupK.id)).length === 2,
                JSON.stringify({ repeat, again }));

        } catch (error) {

            check("K5.ERR the K5 case ran to completion", false,
                error && error.message);

        }

        // ---- K-REL: the application pool is idle for teardown ----
        check("K-REL the application pool is idle after section K",
            appPool.waitingCount === 0 &&
            appPool.totalCount === appPool.idleCount,
            `waiting=${appPool.waitingCount} ` +
            `total=${appPool.totalCount} idle=${appPool.idleCount}`);
    }

    // ========================================================
    section("L0. cancel() refuses a STARTED tournament (P1F-81 guard)");
    // ========================================================
    //
    // P1F-91. Replaces the P1F-79 [CURRENT DEFECT] characterization
    // deliberately. P1F-81 added the guard: the ordinary cancel()
    // refuses a tournament that is IN_PROGRESS or has a bracket
    // (TOURNAMENT_IN_PROGRESS), because it refunds escrows and never
    // terminates bracket matches. A started tournament is cancelled
    // only by cancelForDoubleAbandonment (section K).
    //
    // L0 asserts the refusal changes NOTHING - status, matches,
    // escrows, wallets, ledger, player statuses - and that ordinary
    // play then continues normally: the live semi-final settles, the
    // bracket advances to exactly one final, repeats are idempotent,
    // nothing is paid, and the double-abandonment path stays a
    // distinct refusal on a match it does not apply to.
    //
    // No cancellation notification exists on this path: cancel() has
    // no callback, and the only cancellation notice
    // (onTournamentCancelled) is raised by MatchAbandonmentService,
    // which L0 never constructs. L0 asserts the observable
    // consequence instead - no TOURNAMENT_REFUND row is written.
    //
    // ---- ISOLATION ----
    //   - no MatchAbandonmentService is constructed and no sweep
    //     runs; the two unscoped tournament sweeps are tripwired
    //     for the duration of L0 and restored in a finally;
    //   - TournamentService calls take { db } (the scratch test
    //     pool) where the method accepts it; settleMatch and the
    //     shared playMatch helper use the redirected application
    //     pool, as in sections D-K;
    //   - sequential; money compared as exact strings, totals and
    //     differences as BigInt.

    {
        const L0_FEE = BigInt(ENTRY_FEE);
        const L0_START = BigInt(START_BALANCE);

        // ---- tripwires on the unscoped tournament sweeps ----
        const l0Originals = {
            reapExpiredTournaments:
                TournamentService.reapExpiredTournaments,
            reapUnfinalisedTournaments:
                TournamentService.reapUnfinalisedTournaments
        };

        const l0Tripped = [];

        const l0Tripwire = (name) => async () => {
            l0Tripped.push(name);
            throw new Error(`L0 tripwire: unscoped ${name} called`);
        };

        // Exact-string snapshot: wallets, the cup's escrows and
        // every ledger row of the entrants.
        const l0Money = async (tournamentId, users) => ({
            wallets: (await db.query(
                `SELECT user_id, available_balance, locked_balance
                 FROM wallets WHERE user_id = ANY($1)
                 ORDER BY user_id::text`, [users])).rows.map((w) => ({
                userId: String(w.user_id),
                available: String(w.available_balance),
                locked: String(w.locked_balance)
            })),
            escrows: (await db.query(
                `SELECT id, user_id, amount, released_amount, status,
                        match_id, tournament_id
                 FROM escrows WHERE tournament_id = $1
                 ORDER BY id::text`, [tournamentId])).rows.map((e) => ({
                id: String(e.id),
                userId: String(e.user_id),
                amount: String(e.amount),
                released: String(e.released_amount),
                status: e.status,
                matchId: e.match_id === null ? null : String(e.match_id),
                tournamentId: e.tournament_id === null
                    ? null : String(e.tournament_id)
            })),
            ledger: (await db.query(
                `SELECT id, user_id, type, amount, reference_id,
                        balance_before, balance_after
                 FROM wallet_transactions WHERE user_id = ANY($1)
                 ORDER BY id::text`, [users])).rows.map((r) => ({
                id: String(r.id),
                userId: String(r.user_id),
                type: String(r.type),
                amount: String(r.amount),
                referenceId: r.reference_id === null
                    ? null : String(r.reference_id),
                before: r.balance_before === null
                    ? null : String(r.balance_before),
                after: r.balance_after === null
                    ? null : String(r.balance_after)
            }))
        });

        const l0Rows = (a, b, keys) =>
            a.length === b.length &&
            a.every((row, i) => keys.every((k) => row[k] === b[i][k]));

        const l0SameMoney = (a, b) =>
            l0Rows(a.wallets, b.wallets,
                ["userId", "available", "locked"]) &&
            l0Rows(a.escrows, b.escrows,
                ["id", "userId", "amount", "released", "status",
                    "matchId", "tournamentId"]) &&
            l0Rows(a.ledger, b.ledger,
                ["id", "userId", "type", "amount", "referenceId",
                    "before", "after"]);

        const l0Total = (m) => m.wallets.reduce(
            (sum, w) => sum + BigInt(w.available) + BigInt(w.locked), 0n);

        const l0Rating = async (userIds) => (await db.query(
            `SELECT id::text AS id, rating::text AS rating,
                    exp::text AS exp, wins::text AS wins,
                    losses::text AS losses,
                    matches_played::text AS matches_played,
                    total_winnings::text AS total_winnings,
                    highest_stake::text AS highest_stake
             FROM users WHERE id = ANY($1::uuid[])`,
            [userIds])).rows.reduce((acc, r) => {
                acc[r.id] = r;
                return acc;
            }, {});

        const l0MatchPlayers = async (matchId) => (await db.query(
            `SELECT user_id::text AS user_id,
                    rating_before::text AS rating_before,
                    rating_after::text AS rating_after,
                    xp_awarded::text AS xp_awarded
             FROM match_players WHERE match_id = $1`,
            [matchId])).rows.reduce((acc, r) => {
                acc[r.user_id] = r;
                return acc;
            }, {});

        const l0Status = async (tournamentId) => (await db.query(
            `SELECT status FROM tournaments WHERE id = $1`,
            [tournamentId])).rows[0]?.status ?? null;

        const l0PlayerStatuses = async (tournamentId) => (await db.query(
            `SELECT user_id::text AS user_id, status
             FROM tournament_players WHERE tournament_id = $1`,
            [tournamentId])).rows.reduce((acc, r) => {
                acc[r.user_id] = r.status;
                return acc;
            }, {});

        const l0Bracket = async (tournamentId) => {
            const r = (await db.query(
                `SELECT bracket FROM tournaments WHERE id = $1`,
                [tournamentId])).rows[0];
            return r && typeof r.bracket === "string"
                ? JSON.parse(r.bracket) : (r ? r.bracket : null);
        };

        const l0MatchRow = async (matchId) => (await db.query(
            `SELECT status, winner_id, tournament_match_id, entry_fee
             FROM matches WHERE id = $1`, [matchId])).rows[0];

        const l0RefundRows = (tournamentId) => num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_REFUND' AND reference_id = $1`,
            [tournamentId]);

        let stage = "setup";

        try {

            TournamentService.reapExpiredTournaments =
                l0Tripwire("reapExpiredTournaments");
            TournamentService.reapUnfinalisedTournaments =
                l0Tripwire("reapUnfinalisedTournaments");

            // ---- fixture: a started 4-player cup ----
            const cupL = await TournamentService.create({
                name: `L0 Cup ${Date.now()}`,
                entryFeeUnits: ENTRY_FEE,
                maxPlayers: 4
            }, { db });

            const entrants = [];

            for (let i = 0; i < 4; i += 1) {
                const id = String(await makeUser(`l0_${i + 1}`));
                entrants.push(id);
                const r = await TournamentService.register(
                    cupL.id, id, { db });
                if (!r || r.success !== true) {
                    throw new Error("L0 registration refused: " +
                        JSON.stringify(r));
                }
            }

            const started = await TournamentService.start(
                cupL.id, { db });

            if (!started || started.success !== true) {
                throw new Error("L0 start failed: " +
                    JSON.stringify(started));
            }

            const semis = await matchesOf(cupL.id);

            if (semis.length !== 2) {
                throw new Error(`L0 expected two semi-finals, found ` +
                    `${semis.length}`);
            }

            const [semiA, semiB] = semis;
            const seatsA = (await seatsOf(semiA.id)).map(String);
            const seatsB = (await seatsOf(semiB.id)).map(String);
            const winnerA = seatsA[0];
            const loserA = seatsA[1];
            const winnerB = seatsB[0];
            const loserB = seatsB[1];

            // Semi-final A is live; semi-final B is played to
            // FINISHED and advanced BEFORE the cancellation, so that
            // advancing A afterwards has a final to create.
            await startPlaying(semiA.id);

            stage = "prepare the other semi-final";

            const playedB = await playMatch(semiB.id, winnerB);

            if (!playedB.advanced || playedB.advanced.success !== true ||
                playedB.advanced.nextMatches.length !== 0) {
                throw new Error("L0 semi-final B did not advance " +
                    "cleanly: " + JSON.stringify(playedB.advanced));
            }

            const preCancel = await l0Money(cupL.id, entrants);
            const preStatuses = await l0PlayerStatuses(cupL.id);
            const preBracket = JSON.stringify(await l0Bracket(cupL.id));
            const preRowB = await l0MatchRow(semiB.id);

            // ---- L0.1: the ordinary cancel() refuses ----
            stage = "L0.1";

            const preOk =
                (await l0Status(cupL.id)) === "IN_PROGRESS" &&
                preCancel.wallets.length === 4 &&
                preCancel.wallets.every((w) =>
                    BigInt(w.available) === L0_START - L0_FEE &&
                    BigInt(w.locked) === L0_FEE) &&
                preCancel.escrows.length === 4 &&
                preCancel.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0" &&
                    BigInt(e.amount) === L0_FEE && e.matchId === null);

            const cancelled = await TournamentService.cancel(
                cupL.id, { db });

            check("L0.1 cancel() on the IN_PROGRESS tournament is " +
                "refused with exactly { success:false, reason:" +
                "TOURNAMENT_IN_PROGRESS, status:IN_PROGRESS }",
                preOk &&
                semis.length === 2 &&
                JSON.stringify(cancelled) === JSON.stringify({
                    success: false,
                    reason: "TOURNAMENT_IN_PROGRESS",
                    status: "IN_PROGRESS"
                }),
                JSON.stringify(cancelled));

            // ---- L0.2: the refusal changed nothing ----
            stage = "L0.2";

            const postRefusal = await l0Money(cupL.id, entrants);
            const statusesAfterRefusal = await l0PlayerStatuses(cupL.id);
            const rowA = await l0MatchRow(semiA.id);
            const rowB = await l0MatchRow(semiB.id);

            check("L0.2 the tournament is still IN_PROGRESS, the live " +
                "semi-final still PLAYING with no winner, the finished " +
                "one unchanged, no bracket match CANCELLED, and the " +
                "bracket byte-identical",
                (await l0Status(cupL.id)) === "IN_PROGRESS" &&
                Boolean(rowA) && rowA.status === "PLAYING" &&
                rowA.winner_id === null &&
                JSON.stringify(rowB) === JSON.stringify(preRowB) &&
                Boolean(rowB) && rowB.status === "FINISHED" &&
                String(rowB.winner_id) === winnerB &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM matches
                     WHERE tournament_id = $1 AND status = 'CANCELLED'`,
                    [cupL.id]) === 0 &&
                JSON.stringify(await l0Bracket(cupL.id)) === preBracket,
                JSON.stringify({ rowA, rowB }));

            check("L0.3 no money moved and no status changed: all four " +
                "escrows still LOCKED, wallets and every ledger row " +
                "identical, no TOURNAMENT_REFUND row (the observable " +
                "proof that no cancellation happened), every entrant " +
                "status unchanged",
                l0SameMoney(preCancel, postRefusal) &&
                postRefusal.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0") &&
                await l0RefundRows(cupL.id) === 0 &&
                JSON.stringify(statusesAfterRefusal) ===
                    JSON.stringify(preStatuses),
                JSON.stringify({ preStatuses, statusesAfterRefusal }));

            // ---- L0.4: a legitimate match still settles ----
            stage = "L0.4";

            const ratingBefore = await l0Rating([winnerA, loserA]);

            const settled = await MatchSettlementService.settleMatch(
                semiA.id, winnerA);

            const rowA2 = await l0MatchRow(semiA.id);
            const ratingAfter = await l0Rating([winnerA, loserA]);
            const mp = await l0MatchPlayers(semiA.id);

            const counted = (u, wonDelta, lostDelta) =>
                Boolean(ratingBefore[u]) && Boolean(ratingAfter[u]) &&
                BigInt(ratingAfter[u].wins) -
                    BigInt(ratingBefore[u].wins) === wonDelta &&
                BigInt(ratingAfter[u].losses) -
                    BigInt(ratingBefore[u].losses) === lostDelta &&
                BigInt(ratingAfter[u].matches_played) -
                    BigInt(ratingBefore[u].matches_played) === 1n &&
                // RankingService._writePlayer: exp = exp + award,
                // and _writeMatchPlayer records that same award.
                Boolean(mp[u]) && mp[u].xp_awarded !== null &&
                BigInt(ratingAfter[u].exp) -
                    BigInt(ratingBefore[u].exp) ===
                    BigInt(mp[u].xp_awarded) &&
                // rating_before/after are the Elo exchange it wrote.
                mp[u].rating_before === ratingBefore[u].rating &&
                mp[u].rating_after === ratingAfter[u].rating &&
                // Zero stake, zero payout: these never move.
                ratingAfter[u].total_winnings ===
                    ratingBefore[u].total_winnings &&
                ratingAfter[u].highest_stake ===
                    ratingBefore[u].highest_stake;

            check("L0.4 the live semi-final still settles normally after " +
                "the refused cancel (TOURNAMENT_ADVANCE, no pot), goes " +
                "FINISHED with its winner, applies rating/XP and the " +
                "win/loss record once, and the tournament is still " +
                "IN_PROGRESS",
                Boolean(settled) && settled.success === true &&
                settled.status === "TOURNAMENT_ADVANCE" &&
                settled.totalPot === 0 &&
                Boolean(rowA2) && rowA2.status === "FINISHED" &&
                String(rowA2.winner_id) === winnerA &&
                (await l0Status(cupL.id)) === "IN_PROGRESS" &&
                counted(winnerA, 1n, 0n) &&
                counted(loserA, 0n, 1n),
                JSON.stringify({ settled, rowA2, ratingBefore,
                    ratingAfter, mp }));

            // ---- L0.5: advancement behaves normally ----
            stage = "L0.5";

            const advanced = await TournamentService.recordMatchResult(
                semiA.id, { db });

            const next = advanced && Array.isArray(advanced.nextMatches)
                ? advanced.nextMatches[0] : null;
            const finalRow = next ? await l0MatchRow(next.matchId) : null;
            const finalSeats = next
                ? (await seatsOf(next.matchId)).map(String).sort().join()
                : null;
            const bracket = await l0Bracket(cupL.id);
            const nodeA = bracket && bracket.matches.find(
                (m) => m.id === semiA.tournament_match_id);
            const finalNode = bracket && bracket.matches.find(
                (m) => m.nextMatchId === null);
            const statuses = await l0PlayerStatuses(cupL.id);

            check("L0.5 the bracket advances normally: semi-final A " +
                "resolves, exactly one WAITING final is created for the " +
                "two winners, the tournament stays IN_PROGRESS with no " +
                "champion",
                Boolean(advanced) && advanced.success === true &&
                advanced.alreadyAdvanced === false &&
                String(advanced.winnerId) === winnerA &&
                String(advanced.eliminatedId) === loserA &&
                advanced.nextMatches.length === 1 &&
                advanced.tournamentComplete === false &&
                Boolean(finalRow) && finalRow.status === "WAITING" &&
                finalSeats === [winnerA, winnerB].sort().join() &&
                (await matchesOf(cupL.id)).length === 3 &&
                Boolean(nodeA) && nodeA.resolved === true &&
                String(nodeA.winner) === winnerA &&
                Boolean(finalNode) && finalNode.resolved === false &&
                [finalNode.playerA, finalNode.playerB]
                    .map(String).sort().join() ===
                    [winnerA, winnerB].sort().join() &&
                bracket.championId === null &&
                (await l0Status(cupL.id)) === "IN_PROGRESS",
                JSON.stringify({ advanced, finalRow, finalSeats,
                    nodeA, finalNode }));

            check("L0.5b statuses follow normal play: both semi-final " +
                "losers ELIMINATED, both winners still PLAYING - nobody " +
                "was WITHDRAWN",
                statuses[loserA] === "ELIMINATED" &&
                statuses[winnerA] === "PLAYING" &&
                statuses[winnerB] === "PLAYING" &&
                statuses[loserB] === "ELIMINATED",
                JSON.stringify(statuses));

            // ---- L0.6: idempotency, no duplicate final, no payout ----
            stage = "L0.6";

            const recAgain = await TournamentService.recordMatchResult(
                semiA.id, { db });

            let settleAgain = null;
            try {
                await MatchSettlementService.settleMatch(
                    semiA.id, winnerA);
            } catch (error) {
                settleAgain = error;
            }

            const postAdvance = await l0Money(cupL.id, entrants);
            const matchIds = (await matchesOf(cupL.id))
                .map((m) => String(m.id));

            check("L0.6 repeats create nothing and nothing is paid: a " +
                "repeat advancement is alreadyAdvanced, a repeat " +
                "settlement is refused as already FINISHED, still exactly " +
                "three matches (one final), money identical to before the " +
                "refused cancel with all escrows LOCKED, BigInt total " +
                "conserved, no refund, no prize, no ledger row against " +
                "any bracket match",
                Boolean(recAgain) && recAgain.success === true &&
                recAgain.alreadyAdvanced === true &&
                settleAgain !== null &&
                /already FINISHED/.test(settleAgain.message) &&
                matchIds.length === 3 &&
                l0SameMoney(preCancel, postAdvance) &&
                postAdvance.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0") &&
                l0Total(preCancel) === l0Total(postAdvance) &&
                postAdvance.ledger.filter((r) =>
                    r.type === "TOURNAMENT_ENTRY").length === 4 &&
                postAdvance.ledger.length === 4 &&
                await l0RefundRows(cupL.id) === 0 &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM wallet_transactions
                     WHERE reference_id = ANY($1::uuid[])`,
                    [matchIds]) === 0 &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM wallet_transactions
                     WHERE type = 'TOURNAMENT_PRIZE'
                     AND reference_id = $1`, [cupL.id]) === 0,
                JSON.stringify({ recAgain,
                    settleAgain: settleAgain && settleAgain.message,
                    matches: matchIds.length }));

            // ---- L0.7: the two cancellation paths stay distinct ----
            stage = "L0.7";

            const cancelAgain = await TournamentService.cancel(
                cupL.id, { db });

            // The double-abandonment path on the WAITING final: not a
            // PLAYING match, so it refuses before touching anything.
            const doubleAbandon = await TournamentService
                .cancelForDoubleAbandonment(next.matchId,
                    { graceMs: 60_000, db });

            const postDistinct = await l0Money(cupL.id, entrants);

            check("L0.7 the paths stay distinct: cancel() is still " +
                "refused (TOURNAMENT_IN_PROGRESS), the double-abandonment " +
                "path refuses the WAITING final (MATCH_NOT_PLAYING), and " +
                "the tournament, the final and the money are unchanged",
                JSON.stringify(cancelAgain) === JSON.stringify({
                    success: false,
                    reason: "TOURNAMENT_IN_PROGRESS",
                    status: "IN_PROGRESS"
                }) &&
                JSON.stringify(doubleAbandon) === JSON.stringify({
                    success: false,
                    reason: "MATCH_NOT_PLAYING",
                    status: "WAITING"
                }) &&
                (await l0Status(cupL.id)) === "IN_PROGRESS" &&
                (await l0MatchRow(next.matchId)).status === "WAITING" &&
                l0SameMoney(postAdvance, postDistinct) &&
                await l0RefundRows(cupL.id) === 0,
                JSON.stringify({ cancelAgain, doubleAbandon }));

            stage = "done";

        } catch (error) {

            check(`L0.ERR the L0 case ran to completion (failed at ` +
                `${stage})`, false, error && error.message);

        } finally {

            TournamentService.reapExpiredTournaments =
                l0Originals.reapExpiredTournaments;
            TournamentService.reapUnfinalisedTournaments =
                l0Originals.reapUnfinalisedTournaments;

        }

        // ---- L0-REL: tripwires restored, nothing tripped, pools idle ----
        check("L0-REL the tournament sweeps are restored and were " +
            "never called; both pools are idle after section L0",
            TournamentService.reapExpiredTournaments ===
                l0Originals.reapExpiredTournaments &&
            TournamentService.reapUnfinalisedTournaments ===
                l0Originals.reapUnfinalisedTournaments &&
            l0Tripped.length === 0 &&
            appPool.waitingCount === 0 &&
            appPool.totalCount === appPool.idleCount &&
            db.waitingCount === 0 &&
            db.totalCount === db.idleCount,
            `tripped=${JSON.stringify(l0Tripped)} ` +
            `app=${appPool.waitingCount}/${appPool.totalCount}/` +
            `${appPool.idleCount} ` +
            `test=${db.waitingCount}/${db.totalCount}/${db.idleCount}`);
    }

    // ========================================================
    section("M. ordinary paid 1v1 settlement beside locked tournament funds");
    // ========================================================
    //
    // P1F-105 (design P1F-104). The gap P1F-102 left open: no suite
    // settled an ordinary PAID 1v1 in a database that also held locked
    // tournament entry funds, nor in a wallet whose locked_balance
    // carries a tournament entry fee AND a 1v1 stake at once. Here
    // both 1v1 players are entrants of a started cup, so both of
    // their wallets carry both when the settlement runs.
    //
    // ---- REAL SERVICES; THIS SECTION WRITES NO ROW ITSELF ----
    //   - the cup: TournamentService create / register / start with
    //     { db }, the scratch test pool, as in L0;
    //   - the 1v1: MatchService createMatch, joinPaidMatch for both
    //     seats, readyAndCheckMatch for both players - the lobby's own
    //     path, on the redirected application pool;
    //   - the settlement: MatchSettlementService.settleMatch(m, e2)
    //     with TWO arguments, the normal game-over call. No mock, no
    //     db parameter, no wrapper on appPool.connect.
    // Every SQL statement in this section is a read.
    //
    // MatchService is imported DYNAMICALLY, inside this block. It is
    // already loaded - TournamentService imports it - so nothing new
    // is built. A top-level import would build the application pool
    // before the redirect, and would fail TournamentPlayabilityTest
    // C2f.
    //
    // ---- M0 IS A HARD GATE ----
    // Both pools on the scratch database, both idle, and no own
    // `connect` property on appPool (I15 installs one per race and
    // deletes it afterwards). If any condition fails the case throws
    // before its first money operation and reports M.ERR.
    //
    // ---- WHY DATABASE-WIDE SNAPSHOTS ARE VALID HERE ----
    // M is the last section and is sequential, and nothing else
    // writes: no server or sweep is running, K and L0 are sequential,
    // and an unsettled I15 race exits the process before this point.
    // S1 is read immediately before the settlement and S2 immediately
    // after it, so every difference between them is the settlement's.
    // Rows left by earlier sections are compared S1 against S2, never
    // against fixed values.
    //
    // ---- AMOUNTS ----
    // M_STAKE (4 USDT) is an allowed stake and deliberately differs
    // from ENTRY_FEE (2 USDT): mistaking a match stake for an entry
    // fee would change every expected figure. Money is compared as
    // exact strings; totals and differences as BigInt.

    {
        // 4 USDT since the venue stakes became powers of two
        // (2026-12-07); 5 USDT is no longer a stake.
        const M_STAKE = 4_000_000;

        const M_FEE = BigInt(ENTRY_FEE);
        const M_STAKE_UNITS = BigInt(M_STAKE);
        const M_START = BigInt(START_BALANCE);

        // The two-player pot, exactly as the brief states it.
        const M_POT = 8_000_000n;

        // The 10% platform fee (decided 2026-12-06) and the
        // winner's payout: the pot minus the fee. Re-baselined
        // 2026-12-13: the old pins paid the winner the whole pot.
        const M_PLATFORM_FEE = 800_000n;
        const M_PAYOUT = M_POT - M_PLATFORM_FEE;

        // e1 / e2 after joining the 1v1; e2 after winning it.
        const M_AFTER_JOIN = M_START - M_FEE - M_STAKE_UNITS;
        const M_WINNER_AFTER =
            M_AFTER_JOIN + M_PAYOUT;

        const mRows = async (sql, params = []) =>
            (await db.query(sql, params)).rows;

        const mSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

        const mPoolsIdle = () =>
            appPool.waitingCount === 0 &&
            appPool.totalCount === appPool.idleCount &&
            db.waitingCount === 0 &&
            db.totalCount === db.idleCount;

        // I15 installs appPool.connect as an OWN property for one race
        // and deletes it afterwards, so the prototype method shows
        // through again. An own property here means a wrapper is left.
        const mUnwrapped = () =>
            !Object.prototype.hasOwnProperty.call(appPool, "connect");

        const mPoolState = () =>
            `app=${appPool.waitingCount}/${appPool.totalCount}/` +
            `${appPool.idleCount} ` +
            `test=${db.waitingCount}/${db.totalCount}/` +
            `${db.idleCount} ownConnect=${!mUnwrapped()}`;

        // Everything the settlement could touch, read through the test
        // pool. Money as exact strings; every row on the tournament
        // side as its whole to_jsonb() text, so a change to ANY column
        // - updated_at included - shows up.
        const mSnap = async (matchId, users, tournamentId) => ({
            wallets: await mRows(
                `SELECT user_id::text AS user_id,
                        available_balance::text AS available,
                        locked_balance::text AS locked
                 FROM wallets WHERE user_id = ANY($1::uuid[])
                 ORDER BY user_id::text`, [users]),
            walletTotal: (await mRows(
                `SELECT COALESCE(SUM(available_balance + locked_balance),
                     0)::text AS n
                 FROM wallets`))[0].n,
            matchRow: (await mRows(
                `SELECT mode, status, entry_fee::text AS entry_fee,
                        pot_amount::text AS pot,
                        winner_id::text AS winner_id,
                        tournament_id::text AS tournament_id,
                        finished_at IS NOT NULL AS finished
                 FROM matches WHERE id = $1`, [matchId]))[0] || null,
            matchEscrows: await mRows(
                `SELECT id::text AS id, user_id::text AS user_id,
                        amount::text AS amount,
                        released_amount::text AS released, status,
                        tournament_id::text AS tournament_id
                 FROM escrows WHERE match_id = $1
                 ORDER BY id::text`, [matchId]),
            otherMatchEscrows: await mRows(
                `SELECT to_jsonb(e)::text AS row_json FROM escrows e
                 WHERE e.match_id IS NOT NULL AND e.match_id <> $1
                 ORDER BY e.id::text`, [matchId]),
            tournamentEscrows: await mRows(
                `SELECT to_jsonb(e)::text AS row_json FROM escrows e
                 WHERE e.tournament_id IS NOT NULL
                 ORDER BY e.id::text`),
            tournamentOutstanding: (await mRows(
                `SELECT COALESCE(SUM(amount - released_amount),
                     0)::text AS n
                 FROM escrows
                 WHERE tournament_id IS NOT NULL
                 AND status = 'LOCKED'`))[0].n,
            tournaments: await mRows(
                `SELECT to_jsonb(t)::text AS row_json FROM tournaments t
                 ORDER BY t.id::text`),
            tournamentPlayers: await mRows(
                `SELECT to_jsonb(tp)::text AS row_json
                 FROM tournament_players tp
                 ORDER BY tp.id::text`),
            tournamentMatches: await mRows(
                `SELECT to_jsonb(mt)::text AS row_json FROM matches mt
                 WHERE mt.tournament_id IS NOT NULL
                 ORDER BY mt.id::text`),
            tournamentSeats: await mRows(
                `SELECT to_jsonb(mp)::text AS row_json FROM match_players mp
                 WHERE mp.match_id IN (
                     SELECT id FROM matches
                     WHERE tournament_id IS NOT NULL)
                 ORDER BY mp.id::text`),
            ledger: await mRows(
                `SELECT id::text AS id, user_id::text AS user_id, type,
                        amount::text AS amount,
                        reference_id::text AS reference_id,
                        balance_before::text AS before,
                        balance_after::text AS after
                 FROM wallet_transactions
                 WHERE user_id = ANY($1::uuid[])
                 ORDER BY id::text`, [users]),
            census: await mRows(
                `SELECT type, COUNT(*)::int AS n,
                        COALESCE(SUM(amount), 0)::text AS total
                 FROM wallet_transactions
                 GROUP BY type ORDER BY type`),
            ledgerCount: (await mRows(
                `SELECT COUNT(*)::int AS n
                 FROM wallet_transactions`))[0].n,
            cupRefs: (await mRows(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE reference_id = $1`, [tournamentId]))[0].n
        });

        // Each wallet's locked_balance beside the LOCKED escrows that
        // back it, counted separately for this cup and this 1v1.
        const mBacking = (users, tournamentId, matchId) => mRows(
            `SELECT w.user_id::text AS user_id,
                    w.locked_balance::text AS locked,
                    COALESCE((SELECT SUM(e.amount - e.released_amount)
                              FROM escrows e
                              WHERE e.user_id = w.user_id
                              AND e.status = 'LOCKED'), 0)::text
                        AS backing,
                    (SELECT COUNT(*)::int FROM escrows e
                     WHERE e.user_id = w.user_id
                     AND e.status = 'LOCKED'
                     AND e.tournament_id = $2) AS cup_locked,
                    (SELECT COUNT(*)::int FROM escrows e
                     WHERE e.user_id = w.user_id
                     AND e.status = 'LOCKED'
                     AND e.match_id = $3) AS match_locked
             FROM wallets w
             WHERE w.user_id = ANY($1::uuid[])
             ORDER BY w.user_id::text`,
            [users, tournamentId, matchId]);

        let stage = "M0";

        try {

            // ---- M0: HARD GATE - nothing below runs unless it opens ----
            const appDb = (await appPool.query(
                "SELECT current_database() AS db")).rows[0].db;

            const testDb = (await db.query(
                "SELECT current_database() AS db")).rows[0].db;

            const gate = {
                appOnScratch: appDb === scratch,
                testOnScratch: testDb === scratch,
                idle: mPoolsIdle(),
                unwrapped: mUnwrapped()
            };

            const gateOpen = Object.values(gate).every((v) => v === true);

            check("M0 GATE both pools are on the scratch database, both " +
                "are idle, and appPool.connect carries no own wrapper " +
                "property",
                gateOpen,
                `${JSON.stringify(gate)} ${mPoolState()}`);

            if (!gateOpen) {
                throw new Error("M0 gate closed - the case stopped " +
                    "before any money operation");
            }

            // ---- M1: a real, started four-player cup ----
            stage = "M1";

            const { default: MatchService } =
                await import("../services/MatchService.js");

            const cupM = await TournamentService.create({
                name: `M Cup ${Date.now()}`,
                entryFeeUnits: ENTRY_FEE,
                maxPlayers: 4
            }, { db });

            const entrants = [];

            for (let i = 0; i < 4; i += 1) {
                const id = String(await makeUser(`m${i + 1}`));
                entrants.push(id);
                const r = await TournamentService.register(
                    cupM.id, id, { db });
                if (!r || r.success !== true) {
                    throw new Error("M registration refused: " +
                        JSON.stringify(r));
                }
            }

            const startedM = await TournamentService.start(
                cupM.id, { db });

            if (!startedM || startedM.success !== true ||
                startedM.alreadyStarted !== false) {
                throw new Error("M start failed: " +
                    JSON.stringify(startedM));
            }

            const [e1, e2, e3, e4] = entrants;

            const sortedEntrants = [...entrants].sort();

            const sameUsers = (rows) => mSame(
                rows.map((r) => r.user_id).sort(), sortedEntrants);

            const cupRow = (await mRows(
                `SELECT status, entry_fee::text AS entry_fee,
                        registered_players,
                        prize_pool::text AS prize_pool,
                        bracket IS NOT NULL AS has_bracket
                 FROM tournaments WHERE id = $1`, [cupM.id]))[0] || null;

            const cupEscrows = await mRows(
                `SELECT user_id::text AS user_id, amount::text AS amount,
                        released_amount::text AS released, status,
                        match_id::text AS match_id
                 FROM escrows WHERE tournament_id = $1`, [cupM.id]);

            const entryRows = await mRows(
                `SELECT user_id::text AS user_id, amount::text AS amount,
                        balance_before::text AS before,
                        balance_after::text AS after
                 FROM wallet_transactions
                 WHERE type = 'TOURNAMENT_ENTRY' AND reference_id = $1`,
                [cupM.id]);

            const afterEntry = await mRows(
                `SELECT user_id::text AS user_id,
                        available_balance::text AS available,
                        locked_balance::text AS locked
                 FROM wallets WHERE user_id = ANY($1::uuid[])`,
                [entrants]);

            const bracketRows = await mRows(
                `SELECT mode, status, entry_fee::text AS entry_fee
                 FROM matches WHERE tournament_id = $1`, [cupM.id]);

            const bracketSeats = await mRows(
                `SELECT user_id::text AS user_id FROM match_players
                 WHERE match_id IN (
                     SELECT id FROM matches WHERE tournament_id = $1)`,
                [cupM.id]);

            const bracketEscrows = await num(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE match_id IN (
                     SELECT id FROM matches WHERE tournament_id = $1)`,
                [cupM.id]);

            check("M1 a real started cup holds four entry fees: " +
                "IN_PROGRESS, four registered, a pool of four fees, four " +
                "LOCKED cup escrows (one per entrant, nothing released, no " +
                "match id), one TOURNAMENT_ENTRY each, every wallet " +
                "START - ENTRY_FEE / ENTRY_FEE, and exactly two WAITING " +
                "free bracket matches seating all four with no match escrow",
                Boolean(cupRow) && cupRow.status === "IN_PROGRESS" &&
                cupRow.entry_fee === String(ENTRY_FEE) &&
                cupRow.registered_players === 4 &&
                cupRow.prize_pool === String(M_FEE * 4n) &&
                cupRow.has_bracket === true &&
                cupEscrows.length === 4 && sameUsers(cupEscrows) &&
                cupEscrows.every((e) => e.status === "LOCKED" &&
                    e.amount === String(ENTRY_FEE) && e.released === "0" &&
                    e.match_id === null) &&
                entryRows.length === 4 && sameUsers(entryRows) &&
                entryRows.every((r) => r.amount === String(ENTRY_FEE) &&
                    r.before === String(M_START) &&
                    r.after === String(M_START - M_FEE)) &&
                afterEntry.length === 4 && sameUsers(afterEntry) &&
                afterEntry.every((w) =>
                    w.available === String(M_START - M_FEE) &&
                    w.locked === String(M_FEE)) &&
                bracketRows.length === 2 &&
                bracketRows.every((x) => x.mode === "TOURNAMENT" &&
                    x.status === "WAITING" && x.entry_fee === "0") &&
                bracketSeats.length === 4 && sameUsers(bracketSeats) &&
                bracketEscrows === 0,
                JSON.stringify({ cupRow, cupEscrows, bracketRows,
                    seats: bracketSeats.length, bracketEscrows }));

            // ---- M2: an ordinary paid 1v1 between two entrants ----
            stage = "M2";

            const created = await MatchService.createMatch(
                "1V1", M_STAKE);

            const m = String(created.id);

            const joinOne = await MatchService.joinPaidMatch(m, e1, 1);
            const joinTwo = await MatchService.joinPaidMatch(m, e2, 2);

            const readyOne =
                await MatchService.readyAndCheckMatch(m, e1);
            const readyTwo =
                await MatchService.readyAndCheckMatch(m, e2);

            const oneRow = (await mRows(
                `SELECT mode, status, entry_fee::text AS entry_fee,
                        pot_amount::text AS pot,
                        winner_id::text AS winner_id,
                        tournament_id::text AS tournament_id
                 FROM matches WHERE id = $1`, [m]))[0] || null;

            const oneEscrows = await mRows(
                `SELECT user_id::text AS user_id, amount::text AS amount,
                        released_amount::text AS released, status,
                        tournament_id::text AS tournament_id
                 FROM escrows WHERE match_id = $1`, [m]);

            const oneSeats = await mRows(
                `SELECT user_id::text AS user_id, seat_number, status
                 FROM match_players WHERE match_id = $1
                 ORDER BY seat_number`, [m]);

            // The balance bracket, not the sign of `amount`: this writer
            // records MATCH_ENTRY positive and WalletService.lockFunds
            // records it negative, a known difference outside this case.
            const entryOne = await mRows(
                `SELECT user_id::text AS user_id,
                        balance_before::text AS before,
                        balance_after::text AS after
                 FROM wallet_transactions
                 WHERE type = 'MATCH_ENTRY' AND reference_id = $1`, [m]);

            const afterJoin = await mRows(
                `SELECT user_id::text AS user_id,
                        available_balance::text AS available,
                        locked_balance::text AS locked
                 FROM wallets WHERE user_id = ANY($1::uuid[])`,
                [entrants]);

            const joined = (id) =>
                afterJoin.find((w) => w.user_id === id) || null;

            const pair = [e1, e2].sort();

            check("M2 the real lobby path made an ordinary paid 1v1 of e1 " +
                "(seat 1) and e2 (seat 2): PLAYING, mode 1V1, stake " +
                "M_STAKE, pot two stakes, no tournament, no winner; two " +
                "LOCKED match escrows of M_STAKE with no tournament; one " +
                "MATCH_ENTRY each moving available by exactly M_STAKE; " +
                "e1/e2 hold ENTRY_FEE + M_STAKE locked; e3/e4 untouched",
                joinOne.success === true && joinTwo.success === true &&
                joinTwo.potAmount === M_STAKE * 2 &&
                readyOne.allPlayersReady === false &&
                readyTwo.allPlayersReady === true &&
                Boolean(oneRow) && oneRow.mode === "1V1" &&
                oneRow.status === "PLAYING" &&
                oneRow.entry_fee === String(M_STAKE) &&
                oneRow.pot === String(M_STAKE * 2) &&
                oneRow.winner_id === null &&
                oneRow.tournament_id === null &&
                oneEscrows.length === 2 &&
                mSame(oneEscrows.map((e) => e.user_id).sort(), pair) &&
                oneEscrows.every((e) => e.status === "LOCKED" &&
                    e.amount === String(M_STAKE) && e.released === "0" &&
                    e.tournament_id === null) &&
                oneSeats.length === 2 &&
                oneSeats[0].user_id === e1 &&
                oneSeats[0].seat_number === 1 &&
                oneSeats[1].user_id === e2 &&
                oneSeats[1].seat_number === 2 &&
                oneSeats.every((s) => s.status === "PLAYING") &&
                entryOne.length === 2 &&
                mSame(entryOne.map((r) => r.user_id).sort(), pair) &&
                entryOne.every((r) =>
                    r.before === String(M_START - M_FEE) &&
                    r.after === String(M_AFTER_JOIN)) &&
                [e1, e2].every((id) => Boolean(joined(id)) &&
                    joined(id).available === String(M_AFTER_JOIN) &&
                    joined(id).locked ===
                        String(M_FEE + M_STAKE_UNITS)) &&
                [e3, e4].every((id) => Boolean(joined(id)) &&
                    joined(id).available === String(M_START - M_FEE) &&
                    joined(id).locked === String(M_FEE)),
                JSON.stringify({ oneRow, oneEscrows, oneSeats, entryOne,
                    afterJoin }));

            // ---- M3: both kinds of record, one database, one wallet ----
            stage = "M3";

            const backing = await mBacking(entrants, cupM.id, m);

            const backed = (id) =>
                backing.find((b) => b.user_id === id) || null;

            check("M3 the same database holds both: e1 and e2 each own one " +
                "LOCKED cup escrow AND one LOCKED 1v1 escrow, e3/e4 one " +
                "LOCKED cup escrow, and every entrant's locked_balance " +
                "equals the outstanding amount of the LOCKED escrows " +
                "backing it",
                backing.length === 4 &&
                [e1, e2].every((id) => Boolean(backed(id)) &&
                    backed(id).cup_locked === 1 &&
                    backed(id).match_locked === 1 &&
                    backed(id).locked ===
                        String(M_FEE + M_STAKE_UNITS) &&
                    backed(id).backing === backed(id).locked) &&
                [e3, e4].every((id) => Boolean(backed(id)) &&
                    backed(id).cup_locked === 1 &&
                    backed(id).match_locked === 0 &&
                    backed(id).locked === String(M_FEE) &&
                    backed(id).backing === backed(id).locked),
                JSON.stringify(backing));

            // ---- S1: immediately before the settlement ----
            stage = "S1";

            const s1 = await mSnap(m, entrants, cupM.id);

            // ---- M4: the real settlement - the normal game-over call ----
            stage = "M4";

            const settled =
                await MatchSettlementService.settleMatch(m, e2);

            check("M4 settleMatch(m, e2) - exactly two arguments - took " +
                "the PAID path: success, status SETTLED (not " +
                "TOURNAMENT_ADVANCE), winner e2 (seat 2), loser e1, each " +
                "stake M_STAKE and a pot of exactly two stakes, a 10% " +
                "platform fee of 800000 and a winner payout of 7200000",
                Boolean(settled) && settled.success === true &&
                settled.status === "SETTLED" &&
                String(settled.matchId) === m &&
                String(settled.winnerUserId) === e2 &&
                String(settled.loserUserId) === e1 &&
                settled.winnerStake === M_STAKE &&
                settled.loserStake === M_STAKE &&
                settled.totalPot === M_STAKE * 2 &&
                settled.platformFee === Number(M_PLATFORM_FEE) &&
                settled.winnerPayout === Number(M_PAYOUT),
                JSON.stringify({ ...settled, progression: undefined }));

            // ---- S2: immediately after it ----
            stage = "S2";

            const s2 = await mSnap(m, entrants, cupM.id);

            stage = "M5-M11";

            check("M5 the 1v1 is FINISHED with winner e2 and a finish " +
                "time - still mode 1V1, its stake and pot unchanged, no " +
                "tournament",
                Boolean(s2.matchRow) &&
                s2.matchRow.status === "FINISHED" &&
                s2.matchRow.winner_id === e2 &&
                s2.matchRow.finished === true &&
                s2.matchRow.mode === "1V1" &&
                s2.matchRow.entry_fee === String(M_STAKE) &&
                s2.matchRow.pot === String(M_STAKE * 2) &&
                s2.matchRow.tournament_id === null,
                JSON.stringify(s2.matchRow));

            const walletOf = (snap, id) =>
                snap.wallets.find((w) => w.user_id === id) || null;

            const moved = (id) => {
                const a = walletOf(s1, id);
                const b = walletOf(s2, id);
                return a && b ? {
                    available: BigInt(b.available) - BigInt(a.available),
                    locked: BigInt(b.locked) - BigInt(a.locked)
                } : null;
            };

            const movedW = moved(e2);
            const movedL = moved(e1);

            // Re-baselined 2026-12-13 (10% fee, decided 2026-12-06):
            // the winner gains the pot minus the fee, 7,200,000.
            check("M6 the winner e2 gains EXACTLY 7,200,000 available - " +
                "the two-player pot minus the 10% platform fee - and " +
                "releases its stake, ending at START - ENTRY_FEE - " +
                "M_STAKE + 7,200,000 / ENTRY_FEE; the loser e1 " +
                "receives no winnings (available unchanged) and its stake " +
                "leaves locked, ending at START - ENTRY_FEE - M_STAKE / " +
                "ENTRY_FEE; the bystanders e3/e4 are identical",
                s1.wallets.length === 4 && s2.wallets.length === 4 &&
                Boolean(movedW) && Boolean(movedL) &&
                movedW.available === M_PAYOUT &&
                M_PAYOUT === M_POT - M_PLATFORM_FEE &&
                movedW.locked === -M_STAKE_UNITS &&
                movedL.available === 0n &&
                movedL.locked === -M_STAKE_UNITS &&
                walletOf(s2, e2).available === String(M_WINNER_AFTER) &&
                walletOf(s2, e2).locked === String(M_FEE) &&
                walletOf(s2, e1).available === String(M_AFTER_JOIN) &&
                walletOf(s2, e1).locked === String(M_FEE) &&
                mSame(walletOf(s2, e3), walletOf(s1, e3)) &&
                mSame(walletOf(s2, e4), walletOf(s1, e4)),
                JSON.stringify({ before: s1.wallets, after: s2.wallets }));

            check("M7 both 1v1 escrows are SETTLED - the same two rows, " +
                "M_STAKE each, nothing in released_amount, no tournament - " +
                "and every OTHER match escrow in the database is unchanged",
                s1.matchEscrows.length === 2 &&
                s2.matchEscrows.length === 2 &&
                mSame(s2.matchEscrows.map((e) => e.id),
                    s1.matchEscrows.map((e) => e.id)) &&
                s1.matchEscrows.every((e) => e.status === "LOCKED") &&
                s2.matchEscrows.every((e) => e.status === "SETTLED" &&
                    e.amount === String(M_STAKE) && e.released === "0" &&
                    e.tournament_id === null) &&
                mSame(s2.otherMatchEscrows, s1.otherMatchEscrows),
                JSON.stringify({ before: s1.matchEscrows,
                    after: s2.matchEscrows }));

            const s1Ids = new Set(s1.ledger.map((r) => r.id));
            const newRows = s2.ledger.filter((r) => !s1Ids.has(r.id));
            const keptRows = s2.ledger.filter((r) => s1Ids.has(r.id));

            const winRow =
                newRows.find((r) => r.type === "MATCH_WIN") || null;
            const lossRow =
                newRows.find((r) => r.type === "MATCH_LOSS") || null;

            const censusOf = (snap) => new Map(snap.census.map((r) =>
                [r.type, { n: r.n, total: BigInt(r.total) }]));

            const c1 = censusOf(s1);
            const c2 = censusOf(s2);

            const censusDelta = (type) => {
                const a = c1.get(type) || { n: 0, total: 0n };
                const b = c2.get(type) || { n: 0, total: 0n };
                return { n: b.n - a.n, total: b.total - a.total };
            };

            const censusTypes = [...new Set([...c1.keys(), ...c2.keys()])];

            // Re-baselined 2026-12-13 (10% fee, decided 2026-12-06):
            // one MATCH_WIN of 7,200,000 - the pot minus the fee.
            check("M8 the settlement wrote EXACTLY two ledger rows in the " +
                "whole database - one MATCH_WIN of 7,200,000 to e2 " +
                "(START - ENTRY_FEE - M_STAKE -> START - ENTRY_FEE - " +
                "M_STAKE + 7,200,000) and one MATCH_LOSS of 0 to e1 " +
                "(balance unchanged), both referencing the 1v1; every " +
                "earlier entrant row is unchanged, and per-type totals " +
                "moved only for MATCH_WIN and MATCH_LOSS",
                s2.ledgerCount - s1.ledgerCount === 2 &&
                newRows.length === 2 &&
                Boolean(winRow) && Boolean(lossRow) &&
                winRow.user_id === e2 && winRow.reference_id === m &&
                winRow.amount === String(M_PAYOUT) &&
                winRow.before === String(M_AFTER_JOIN) &&
                winRow.after === String(M_WINNER_AFTER) &&
                lossRow.user_id === e1 && lossRow.reference_id === m &&
                lossRow.amount === "0" &&
                lossRow.before === String(M_AFTER_JOIN) &&
                lossRow.after === String(M_AFTER_JOIN) &&
                mSame(keptRows, s1.ledger) &&
                await ledgerRows(e2, "MATCH_WIN", m) === 1 &&
                await ledgerRows(e1, "MATCH_LOSS", m) === 1 &&
                await ledgerRows(e1, "MATCH_WIN", m) === 0 &&
                await ledgerRows(e2, "MATCH_LOSS", m) === 0 &&
                c2.has("MATCH_WIN") && c2.has("MATCH_LOSS") &&
                censusTypes.every((type) => {
                    const d = censusDelta(type);
                    if (type === "MATCH_WIN") {
                        return d.n === 1 && d.total === M_PAYOUT;
                    }
                    if (type === "MATCH_LOSS") {
                        return d.n === 1 && d.total === 0n;
                    }
                    return d.n === 0 && d.total === 0n;
                }),
                JSON.stringify({ newRows, before: s1.census,
                    after: s2.census }));

            check("M9 no tournament payout or tournament ledger entry was " +
                "created: TOURNAMENT_ENTRY, TOURNAMENT_PRIZE and " +
                "TOURNAMENT_REFUND are unchanged in count and amount " +
                "across the whole database, and the cup is referenced by " +
                "exactly its four entry rows before and after",
                ["TOURNAMENT_ENTRY", "TOURNAMENT_PRIZE",
                    "TOURNAMENT_REFUND"].every((type) => {
                    const d = censusDelta(type);
                    return d.n === 0 && d.total === 0n;
                }) &&
                s1.cupRefs === 4 && s2.cupRefs === 4,
                JSON.stringify({ cupRefs: [s1.cupRefs, s2.cupRefs],
                    TOURNAMENT_ENTRY: String(
                        censusDelta("TOURNAMENT_ENTRY").total),
                    TOURNAMENT_PRIZE: String(
                        censusDelta("TOURNAMENT_PRIZE").total),
                    TOURNAMENT_REFUND: String(
                        censusDelta("TOURNAMENT_REFUND").total) }));

            const backingAfter = await mBacking(entrants, cupM.id, m);

            const backedAfter = (id) =>
                backingAfter.find((b) => b.user_id === id) || null;

            check("M10 every tournament row in the database is " +
                "byte-identical across the settlement - tournaments, " +
                "tournament players, tournament escrows, bracket matches " +
                "and bracket seats - and each entrant's ENTRY_FEE is still " +
                "locked, backed by exactly one LOCKED cup escrow and " +
                "nothing else",
                s1.tournaments.length > 0 &&
                mSame(s2.tournaments, s1.tournaments) &&
                mSame(s2.tournamentPlayers, s1.tournamentPlayers) &&
                mSame(s2.tournamentEscrows, s1.tournamentEscrows) &&
                mSame(s2.tournamentMatches, s1.tournamentMatches) &&
                mSame(s2.tournamentSeats, s1.tournamentSeats) &&
                backingAfter.length === 4 &&
                entrants.every((id) => Boolean(backedAfter(id)) &&
                    backedAfter(id).locked === String(M_FEE) &&
                    backedAfter(id).backing === String(M_FEE) &&
                    backedAfter(id).cup_locked === 1 &&
                    backedAfter(id).match_locked === 0),
                JSON.stringify({ backingAfter,
                    tournaments: [s1.tournaments.length,
                        s2.tournaments.length],
                    escrows: [s1.tournamentEscrows.length,
                        s2.tournamentEscrows.length] }));

            const totalOf = (snap) => snap.wallets.reduce((sum, w) =>
                sum + BigInt(w.available) + BigInt(w.locked), 0n);

            const deltas = entrants.map((id) => moved(id));

            const netChange = deltas.every(Boolean)
                ? deltas.reduce((sum, d) => sum + d.available + d.locked,
                    0n)
                : null;

            const settledStakes = s2.matchEscrows.reduce(
                (sum, e) => sum + BigInt(e.amount), 0n);

            // Re-baselined 2026-12-13 (10% fee, decided 2026-12-06):
            // the four entrants hold 800,000 less after the
            // settlement - the fee, which sits in platform_fees -
            // and the movements net to -800,000. The MATCH_WIN, the
            // winner's gain and the payout are the same 7,200,000;
            // the reported pot and the two settled stakes are the
            // same 8,000,000 (payout + fee). The all-wallet total is
            // 800,000 lower; the LOCKED tournament outstanding is
            // unchanged.
            check("M11 money is conserved (BigInt): the four entrants hold " +
                "4 x START before and 4 x START minus the 800000 fee " +
                "after; the movements net to -800000 " +
                "(+7,200,000 - 4,000,000 + 0 - 4,000,000); the MATCH_WIN, " +
                "the winner's gain and the payout are the same 7,200,000, " +
                "the reported pot and the two settled stakes are the same " +
                "8,000,000; and the all-wallet total is 800000 lower " +
                "while the LOCKED tournament outstanding is unchanged " +
                "across the database",
                s1.wallets.length === 4 && s2.wallets.length === 4 &&
                totalOf(s1) === 4n * M_START &&
                totalOf(s2) === 4n * M_START - M_PLATFORM_FEE &&
                netChange === -M_PLATFORM_FEE &&
                Boolean(winRow) && Boolean(movedW) &&
                Number.isSafeInteger(settled.totalPot) &&
                BigInt(winRow.amount) === movedW.available &&
                BigInt(settled.totalPot) ===
                    movedW.available + M_PLATFORM_FEE &&
                settledStakes === BigInt(settled.totalPot) &&
                movedW.available === M_PAYOUT &&
                s2.walletTotal ===
                    (BigInt(s1.walletTotal) - M_PLATFORM_FEE)
                        .toString() &&
                s2.tournamentOutstanding === s1.tournamentOutstanding,
                `entrants=${totalOf(s1)}->${totalOf(s2)} ` +
                `net=${netChange} ` +
                `allWallets=${s1.walletTotal}->${s2.walletTotal} ` +
                `cupLocked=${s1.tournamentOutstanding}->` +
                `${s2.tournamentOutstanding}`);

            // ---- M12: repeats are refused and change nothing ----
            stage = "M12";

            const finishedMessage =
                `Match ${m} is already FINISHED; ` +
                "refusing to settle it twice.";

            const repeat = async (winnerId) => {
                try {
                    await MatchSettlementService.settleMatch(m, winnerId);
                    return { resolved: true, message: null };
                } catch (error) {
                    return { resolved: false,
                        message: error && error.message };
                }
            };

            const againWinner = await repeat(e2);
            const againLoser = await repeat(e1);

            const s3 = await mSnap(m, entrants, cupM.id);

            check("M12 a repeat settlement naming e2, and one naming e1, " +
                "are both refused with exactly the FINISHED status-guard " +
                "message, and S3 equals S2 in every part - no second " +
                "credit, no ledger row, no escrow or tournament change",
                againWinner.resolved === false &&
                againWinner.message === finishedMessage &&
                againLoser.resolved === false &&
                againLoser.message === finishedMessage &&
                mSame(s3, s2) &&
                Boolean(walletOf(s3, e2)) &&
                walletOf(s3, e2).available === String(M_WINNER_AFTER) &&
                s3.ledgerCount === s2.ledgerCount,
                JSON.stringify({
                    winner: againWinner.resolved
                        ? "RESOLVED" : againWinner.message,
                    loser: againLoser.resolved
                        ? "RESOLVED" : againLoser.message,
                    identical: mSame(s3, s2) }));

            stage = "done";

        } catch (error) {

            check(`M.ERR the M case ran to completion (failed at ` +
                `${stage})`, false, error && error.message);

        }

        // ---- M-REL: nothing left behind ----
        check("M-REL both pools are idle after section M and " +
            "appPool.connect still carries no own wrapper property",
            mPoolsIdle() && mUnwrapped(),
            mPoolState());
    }

    // ========================================================
    section("N. 1v1 settlement rollback and winner authorization");
    // ========================================================
    //
    // P1F-108 (plan: P1F-107). Two properties of the ordinary paid
    // settlement that were proven only from source:
    //
    //   N1-N7  every write in MatchSettlementService.settleMatch is
    //          rolled back when the transaction fails AFTER that write
    //          has executed - the winner wallet, the loser wallet, the
    //          escrow settlement, the MATCH_WIN row, the MATCH_LOSS row,
    //          the FINISHED update and the first ranking update;
    //   N8     a winner who is not a participant is refused with
    //          nothing written at all.
    //
    // ---- HOW A FAILURE IS INJECTED ----
    // The section J (I15) technique: appPool.connect is replaced for
    // ONE settlement only and restored in a finally - the own property
    // deleted so the prototype method shows through again. Only the
    // first promise-style connect - the settlement's own client - is
    // wrapped; callback-style connects (pool.query) and any further
    // connect pass straight through, unwrapped, and are counted. The
    // wrapped client runs every statement on the REAL client. When the
    // target statement has executed and returned, it throws a unique
    // sentinel exactly once, so the write being rolled back has really
    // happened inside the open transaction. The target is matched on
    // its whitespace-normalised SQL text AND its parameters (match,
    // winner, loser), and the rows it affected are recorded and
    // checked.
    //
    // ---- ISOLATION ----
    //   - N0 is a hard gate, stricter than M0: both pools must prove
    //     the scratch database, the disposable cluster identity and
    //     port (scratchConnectionProof), both idle, no own connect
    //     property on appPool, scratch is not production. A closed
    //     gate stops the section before any money operation;
    //   - every case builds its OWN fresh users and its own match
    //     through the real MatchService; nothing is written by SQL;
    //   - sequential; one wrapped client at a time; the pools are
    //     re-checked idle and unwrapped before every case;
    //   - teardown is the suite's own outer finally.

    {
        // 4 USDT: see M_STAKE.
        const N_STAKE = 4_000_000;
        const N_STAKE_UNITS = BigInt(N_STAKE);

        // The two-player pot, exactly as the plan states it.
        const N_POT = 8_000_000n;

        // The 10% platform fee (decided 2026-12-06) and the
        // winner's payout. Re-baselined 2026-12-13: the old
        // pins paid the winner the whole pot.
        const N_PLATFORM_FEE = 800_000n;
        const N_PAYOUT = N_POT - N_PLATFORM_FEE;

        const N_OUTSIDER_REFUSAL =
            "Winner is not a participant in this match.";

        const nRows = async (sql, params = []) =>
            (await db.query(sql, params)).rows;

        const nSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

        const nOwnConnect = () =>
            Object.prototype.hasOwnProperty.call(appPool, "connect");

        const nPoolsIdle = () =>
            appPool.waitingCount === 0 &&
            appPool.totalCount === appPool.idleCount &&
            db.waitingCount === 0 &&
            db.totalCount === db.idleCount;

        const nPoolState = () =>
            `app=${appPool.waitingCount}/${appPool.totalCount}/` +
            `${appPool.idleCount} ` +
            `test=${db.waitingCount}/${db.totalCount}/` +
            `${db.idleCount} ownConnect=${nOwnConnect()}`;

        const nNormal = (sql) =>
            (typeof sql === "string" ? sql : String(sql && sql.text))
                .replace(/\s+/g, " ").trim();

        // Everything a settlement could touch for one match and its
        // three users, read through the test pool. Exact strings.
        const nSnap = async (matchId, users) => ({
            wallets: await nRows(
                `SELECT user_id::text AS user_id,
                        available_balance::text AS available,
                        locked_balance::text AS locked
                 FROM wallets WHERE user_id = ANY($1::uuid[])
                 ORDER BY user_id::text`, [users]),
            walletTotal: (await nRows(
                `SELECT COALESCE(SUM(available_balance + locked_balance),
                     0)::text AS n
                 FROM wallets`))[0].n,
            match: (await nRows(
                `SELECT status, winner_id::text AS winner_id,
                        finished_at IS NOT NULL AS finished
                 FROM matches WHERE id = $1`, [matchId]))[0] || null,
            matchJson: (await nRows(
                `SELECT to_jsonb(mt)::text AS row_json FROM matches mt
                 WHERE mt.id = $1`, [matchId]))[0] || null,
            escrows: await nRows(
                `SELECT id::text AS id, user_id::text AS user_id,
                        amount::text AS amount,
                        released_amount::text AS released, status
                 FROM escrows WHERE match_id = $1
                 ORDER BY id::text`, [matchId]),
            seats: await nRows(
                `SELECT to_jsonb(mp)::text AS row_json
                 FROM match_players mp WHERE mp.match_id = $1
                 ORDER BY mp.id::text`, [matchId]),
            users: await nRows(
                `SELECT id::text AS id, rating, exp, level, wins,
                        losses, matches_played, current_streak,
                        best_streak,
                        total_winnings::text AS total_winnings,
                        highest_stake::text AS highest_stake,
                        updated_at::text AS updated_at
                 FROM users WHERE id = ANY($1::uuid[])
                 ORDER BY id::text`, [users]),
            matchLedger: await nRows(
                `SELECT id::text AS id, user_id::text AS user_id, type,
                        amount::text AS amount,
                        balance_before::text AS before,
                        balance_after::text AS after
                 FROM wallet_transactions WHERE reference_id = $1
                 ORDER BY id::text`, [matchId]),
            userLedger: await nRows(
                `SELECT id::text AS id, user_id::text AS user_id, type,
                        amount::text AS amount,
                        reference_id::text AS reference_id,
                        balance_before::text AS before,
                        balance_after::text AS after
                 FROM wallet_transactions
                 WHERE user_id = ANY($1::uuid[])
                 ORDER BY id::text`, [users]),
            census: await nRows(
                `SELECT type, COUNT(*)::int AS n,
                        COALESCE(SUM(amount), 0)::text AS total
                 FROM wallet_transactions
                 GROUP BY type ORDER BY type`),
            ledgerCount: (await nRows(
                `SELECT COUNT(*)::int AS n
                 FROM wallet_transactions`))[0].n
        });

        const nTotal = (snap) => snap.wallets.reduce((sum, w) =>
            sum + BigInt(w.available) + BigInt(w.locked), 0n);

        const nWallet = (snap, id) =>
            snap.wallets.find((w) => w.user_id === id) || null;

        const nOfType = (snap, type) =>
            snap.matchLedger.filter((r) => r.type === type);

        // The statements of the paid path, as settleMatch and
        // RankingService issue them, each tied to THIS match and its
        // players by parameter. rowCount is what the write must report.
        const nTargets = ({ matchId, winner, loser }) => [
            {
                id: "N1", what: "the winner wallet UPDATE", rowCount: 1,
                // Step410/Step414: winner UPDATE also carries
                // bonus_balance/bonus_locked_balance.
                matches: (t, p) => t ===
                    "UPDATE wallets SET available_balance = $1, " +
                    "locked_balance = $2, bonus_balance = $3, " +
                    "bonus_locked_balance = $4, " +
                    "updated_at = NOW() WHERE user_id = $5" &&
                    String(p[4]) === winner
            },
            {
                id: "N2", what: "the loser wallet UPDATE", rowCount: 1,
                matches: (t, p) => t ===
                    "UPDATE wallets SET locked_balance = $1, " +
                    "bonus_locked_balance = $2, " +
                    "updated_at = NOW() WHERE user_id = $3" &&
                    String(p[2]) === loser
            },
            {
                id: "N3", what: "the escrow SETTLED UPDATE", rowCount: 2,
                matches: (t, p) => t ===
                    "UPDATE escrows SET status = 'SETTLED' " +
                    "WHERE match_id = $1" &&
                    String(p[0]) === matchId
            },
            {
                id: "N4", what: "the MATCH_WIN INSERT", rowCount: 1,
                matches: (t, p) =>
                    t.startsWith("INSERT INTO wallet_transactions") &&
                    t.includes("'MATCH_WIN'") &&
                    String(p[0]) === winner && String(p[4]) === matchId
            },
            {
                id: "N5", what: "the MATCH_LOSS INSERT", rowCount: 1,
                matches: (t, p) =>
                    t.startsWith("INSERT INTO wallet_transactions") &&
                    t.includes("'MATCH_LOSS'") &&
                    String(p[0]) === loser && String(p[2]) === matchId
            },
            {
                id: "N6", what: "the match FINISHED UPDATE", rowCount: 1,
                matches: (t, p) => t.startsWith(
                    "UPDATE matches SET winner_id = $2, " +
                    "status = 'FINISHED'") &&
                    String(p[0]) === matchId && String(p[1]) === winner
            },
            {
                id: "N7", what: "the first RankingService users UPDATE",
                rowCount: 1,
                matches: (t, p) =>
                    t.startsWith("UPDATE users SET rating = $2") &&
                    [winner, loser].includes(String(p[0]))
            }
        ];

        // One settlement through a wrapped settlement client. `target`
        // null injects nothing and only records (N8). The wrapper is
        // removed in a finally whatever happens.
        const nSettleWrapped = async ({ matchId, winnerId, target }) => {

            const original = appPool.connect;
            const hadOwn = nOwnConnect();

            const sentinel = new Error(
                `P1F-108 sentinel ${target ? target.id : "none"} ` +
                `match=${matchId}`);

            const state = {
                connects: 0, extraConnects: 0, releases: 0,
                begins: 0, commits: 0, rollbacks: 0, writes: 0,
                targetHits: 0, fired: false, firedRowCount: null
            };

            const wrap = (client) => new Proxy(client, {
                get(obj, prop) {

                    if (prop === "release") {
                        return (...args) => {
                            state.releases += 1;
                            return obj.release(...args);
                        };
                    }

                    if (prop !== "query") {
                        const value = obj[prop];
                        return typeof value === "function"
                            ? value.bind(obj) : value;
                    }

                    return async (sql, params) => {

                        const text = nNormal(sql);
                        const values = Array.isArray(params) ? params : [];

                        if (text === "BEGIN") state.begins += 1;
                        if (text === "COMMIT") state.commits += 1;
                        if (text === "ROLLBACK") state.rollbacks += 1;
                        if (/^(UPDATE|INSERT|DELETE)\b/i.test(text)) {
                            state.writes += 1;
                        }

                        const result = params === undefined
                            ? await obj.query(sql)
                            : await obj.query(sql, params);

                        if (target && target.matches(text, values)) {
                            state.targetHits += 1;
                            if (!state.fired) {
                                state.fired = true;
                                state.firedRowCount =
                                    result ? result.rowCount : null;
                                throw sentinel;
                            }
                        }

                        return result;

                    };

                }
            });

            const installed = function nConnect(callback) {

                if (typeof callback === "function") {
                    return original.call(appPool, callback);
                }

                if (state.connects > 0) {
                    state.extraConnects += 1;
                    return original.call(appPool);
                }

                state.connects += 1;

                return original.call(appPool).then((c) => wrap(c));

            };

            let outcome = null;

            try {

                appPool.connect = installed;

                try {
                    const value = await MatchSettlementService
                        .settleMatch(matchId, winnerId);
                    outcome = { resolved: true, value, error: null };
                } catch (error) {
                    outcome = { resolved: false, value: null, error };
                }

            } finally {

                if (hadOwn) {
                    appPool.connect = original;
                } else {
                    delete appPool.connect;
                }

            }

            const restored = hadOwn
                ? appPool.connect === original
                : !nOwnConnect() && appPool.connect !== installed;

            return { outcome, state, sentinel, restored };

        };

        // The client-side bookkeeping every refused settlement must
        // show: one client, one BEGIN, exactly one ROLLBACK, no
        // COMMIT, released once, wrapper gone, pools idle.
        const nCleanRefusal = (run) =>
            run.state.connects === 1 &&
            run.state.extraConnects === 0 &&
            run.state.begins === 1 &&
            run.state.rollbacks === 1 &&
            run.state.commits === 0 &&
            run.state.releases === 1 &&
            run.restored === true &&
            !nOwnConnect() &&
            nPoolsIdle();

        // The refused settlement left everything exactly as it was.
        const nUnchanged = (before, after) =>
            nSame(after, before) &&
            Boolean(after.match) && after.match.status === "PLAYING" &&
            after.match.winner_id === null &&
            after.match.finished === false &&
            after.escrows.length === 2 &&
            after.escrows.every((e) => e.status === "LOCKED" &&
                e.released === "0") &&
            nOfType(after, "MATCH_WIN").length === 0 &&
            nOfType(after, "MATCH_LOSS").length === 0 &&
            nSame(after.users, before.users) &&
            nSame(after.seats, before.seats) &&
            after.wallets.length === 3 &&
            nTotal(after) === nTotal(before) &&
            after.walletTotal === before.walletTotal &&
            after.ledgerCount === before.ledgerCount;

        let stage = "N0";

        try {

            // ---- N0: HARD GATE - no money operation unless it opens ----
            const { scratchConnectionProof } =
                await import("./support/scratchDatabase.js");

            const appProof = await scratchConnectionProof(appPool, scratch);
            const testProof = await scratchConnectionProof(db, scratch);

            const gate = {
                appProof: appProof.ok === true,
                testProof: testProof.ok === true,
                notProduction: scratch !== productionName,
                idle: nPoolsIdle(),
                unwrapped: !nOwnConnect()
            };

            const gateOpen = Object.values(gate).every((v) => v === true);

            check("N0 GATE both pools prove the disposable scratch " +
                "database, cluster identity and port, scratch is not " +
                "production, both pools are idle and appPool.connect " +
                "carries no own wrapper property",
                gateOpen,
                `${JSON.stringify(gate)} ` +
                `app=${appProof.problems.join("; ")} ` +
                `test=${testProof.problems.join("; ")} ${nPoolState()}`);

            if (!gateOpen) {
                throw new Error("N0 gate closed - the section stopped " +
                    "before any money operation");
            }

            stage = "N fixtures";

            const { default: MatchService } =
                await import("../services/MatchService.js");

            // A fresh paid 1v1 through the real lobby path: loser in
            // seat 1, winner in seat 2, plus an outsider who is in no
            // match at all.
            const nFixture = async (label) => {

                const loser = String(await makeUser(`${label}a`));
                const winner = String(await makeUser(`${label}b`));
                const outsider = String(await makeUser(`${label}x`));

                const created = await MatchService.createMatch(
                    "1V1", N_STAKE);

                const matchId = String(created.id);

                await MatchService.joinPaidMatch(matchId, loser, 1);
                await MatchService.joinPaidMatch(matchId, winner, 2);

                await MatchService.readyAndCheckMatch(matchId, loser);
                const ready =
                    await MatchService.readyAndCheckMatch(matchId, winner);

                const row = (await nRows(
                    "SELECT status FROM matches WHERE id = $1",
                    [matchId]))[0];

                if (!ready || ready.allPlayersReady !== true ||
                    !row || row.status !== "PLAYING") {
                    throw new Error(`${label} fixture did not reach ` +
                        "PLAYING");
                }

                return {
                    matchId, winner, loser, outsider,
                    users: [loser, winner, outsider]
                };

            };

            // The recovery every case ends with: a clean, unwrapped,
            // two-argument settlement pays exactly once and a repeat is
            // refused with the FINISHED message.
            const nRecover = async (id, fx, s0) => {

                const result = await MatchSettlementService.settleMatch(
                    fx.matchId, fx.winner);

                const s2 = await nSnap(fx.matchId, fx.users);

                let repeat = null;

                try {
                    await MatchSettlementService.settleMatch(
                        fx.matchId, fx.winner);
                    repeat = "RESOLVED";
                } catch (error) {
                    repeat = error && error.message;
                }

                const s3 = await nSnap(fx.matchId, fx.users);

                const w0 = nWallet(s0, fx.winner);
                const w2 = nWallet(s2, fx.winner);
                const l0 = nWallet(s0, fx.loser);
                const l2 = nWallet(s2, fx.loser);
                const x0 = nWallet(s0, fx.outsider);
                const x2 = nWallet(s2, fx.outsider);

                const wins = nOfType(s2, "MATCH_WIN");
                const losses = nOfType(s2, "MATCH_LOSS");

                // Re-baselined 2026-12-13 (10% fee, decided
                // 2026-12-06): the winner gains the pot minus the
                // fee, 7,200,000; the three users' wallets hold
                // 800,000 less in total - the fee, which sits in
                // platform_fees - and so does the all-wallet total.
                check(`${id}.3 a clean settlement afterwards pays ` +
                    "exactly once: SETTLED, pot 8,000,000, the winner " +
                    "gains 7,200,000 (the pot minus the 10% fee) and " +
                    "releases its stake, the loser's " +
                    "stake leaves locked with available unchanged, the " +
                    "outsider is untouched, both escrows SETTLED, one " +
                    "MATCH_WIN and one MATCH_LOSS (two ledger rows in the " +
                    "whole database), money conserved once the fee is " +
                    "counted, and a repeat is " +
                    "refused as already FINISHED with nothing changed",
                    Boolean(result) && result.success === true &&
                    result.status === "SETTLED" &&
                    result.totalPot === N_STAKE * 2 &&
                    result.platformFee === Number(N_PLATFORM_FEE) &&
                    result.winnerPayout === Number(N_PAYOUT) &&
                    String(result.winnerUserId) === fx.winner &&
                    Boolean(s2.match) && s2.match.status === "FINISHED" &&
                    s2.match.winner_id === fx.winner &&
                    Boolean(w0 && w2 && l0 && l2 && x0 && x2) &&
                    BigInt(w2.available) - BigInt(w0.available) ===
                        N_PAYOUT &&
                    BigInt(w0.locked) - BigInt(w2.locked) ===
                        N_STAKE_UNITS &&
                    l2.available === l0.available &&
                    BigInt(l0.locked) - BigInt(l2.locked) ===
                        N_STAKE_UNITS &&
                    nSame(x2, x0) &&
                    s2.escrows.length === 2 &&
                    s2.escrows.every((e) => e.status === "SETTLED") &&
                    wins.length === 1 && wins[0].user_id === fx.winner &&
                    wins[0].amount === String(N_PAYOUT) &&
                    losses.length === 1 &&
                    losses[0].user_id === fx.loser &&
                    losses[0].amount === "0" &&
                    s2.ledgerCount - s0.ledgerCount === 2 &&
                    nTotal(s2) === nTotal(s0) - N_PLATFORM_FEE &&
                    s2.walletTotal ===
                        (BigInt(s0.walletTotal) - N_PLATFORM_FEE)
                            .toString() &&
                    repeat === `Match ${fx.matchId} is already ` +
                        "FINISHED; refusing to settle it twice." &&
                    nSame(s3, s2) &&
                    nPoolsIdle() && !nOwnConnect(),
                    JSON.stringify({
                        result: result
                            ? { ...result, progression: undefined }
                            : null,
                        repeat, before: s0.wallets, after: s2.wallets }));

            };

            // ---- N1-N7: fail AFTER each write; nothing survives ----
            for (const id of ["N1", "N2", "N3", "N4", "N5", "N6", "N7"]) {

                stage = id;

                if (!nPoolsIdle() || nOwnConnect()) {
                    throw new Error(`pools are not clean before ${id}: ` +
                        nPoolState());
                }

                let caseStage = "fixture";

                try {

                    const fx = await nFixture(id.toLowerCase());

                    const target = nTargets(fx).find((t) => t.id === id);

                    const s0 = await nSnap(fx.matchId, fx.users);

                    caseStage = "injected settlement";

                    const run = await nSettleWrapped({
                        matchId: fx.matchId,
                        winnerId: fx.winner,
                        target
                    });

                    caseStage = "state after the rollback";

                    const s1 = await nSnap(fx.matchId, fx.users);

                    check(`${id}.1 ${target.what} executed (rowCount ` +
                        `${target.rowCount}) inside the settlement ` +
                        "transaction, then the injected failure reached the " +
                        "caller as the sentinel itself: one client, one " +
                        "BEGIN, exactly one ROLLBACK, no COMMIT, released " +
                        "once, the wrapper removed and both pools idle",
                        run.outcome.resolved === false &&
                        run.outcome.error === run.sentinel &&
                        run.state.fired === true &&
                        run.state.targetHits === 1 &&
                        run.state.firedRowCount === target.rowCount &&
                        nCleanRefusal(run),
                        JSON.stringify({
                            ...run.state,
                            restored: run.restored,
                            error: run.outcome.error
                                ? run.outcome.error.message : null }));

                    check(`${id}.2 after the rollback the whole snapshot ` +
                        "equals S0: the match is still PLAYING with no " +
                        "winner, both escrows LOCKED, no MATCH_WIN or " +
                        "MATCH_LOSS (only the two MATCH_ENTRY rows), every " +
                        "wallet - outsider included - and every ranking, " +
                        "XP and seat field unchanged, money conserved",
                        nUnchanged(s0, s1),
                        JSON.stringify({ before: s0.wallets,
                            after: s1.wallets, match: s1.match,
                            escrows: s1.escrows.map((e) => e.status) }));

                    caseStage = "recovery";

                    await nRecover(id, fx, s0);

                } catch (error) {

                    check(`${id}.ERR the ${id} case ran to completion ` +
                        `(failed at ${caseStage})`, false,
                        error && error.message);

                }

            }

            // ---- N8: a non-participant winner is refused ----
            stage = "N8";

            if (!nPoolsIdle() || nOwnConnect()) {
                throw new Error("pools are not clean before N8: " +
                    nPoolState());
            }

            const fx8 = await nFixture("n8");

            const s8 = await nSnap(fx8.matchId, fx8.users);

            // Recorded, never injected: proves at statement level that
            // the refusal wrote nothing before it rolled back.
            const run8 = await nSettleWrapped({
                matchId: fx8.matchId,
                winnerId: fx8.outsider,
                target: null
            });

            const s8after = await nSnap(fx8.matchId, fx8.users);

            check("N8.1 settleMatch(m, outsider) is refused with exactly " +
                `"${N_OUTSIDER_REFUSAL}" - after one BEGIN, with NO ` +
                "UPDATE, INSERT or DELETE issued, exactly one ROLLBACK, no " +
                "COMMIT, the client released once and the wrapper removed",
                run8.outcome.resolved === false &&
                Boolean(run8.outcome.error) &&
                run8.outcome.error.message === N_OUTSIDER_REFUSAL &&
                run8.state.writes === 0 &&
                nCleanRefusal(run8),
                JSON.stringify({
                    ...run8.state,
                    restored: run8.restored,
                    error: run8.outcome.error
                        ? run8.outcome.error.message : null }));

            check("N8.2 the refusal changed nothing: the whole snapshot " +
                "equals the pre-call one - match PLAYING with no winner, " +
                "both escrows LOCKED, both participants' and the " +
                "outsider's wallets, no MATCH_WIN or MATCH_LOSS, rankings, " +
                "XP and seat fields - and money is conserved",
                nUnchanged(s8, s8after) &&
                nSame(nWallet(s8after, fx8.outsider),
                    nWallet(s8, fx8.outsider)),
                JSON.stringify({ before: s8.wallets,
                    after: s8after.wallets, match: s8after.match }));

            await nRecover("N8", fx8, s8);

            stage = "done";

        } catch (error) {

            check(`N.ERR the N section ran to completion (failed at ` +
                `${stage})`, false, error && error.message);

        }

        // ---- N-REL: nothing left behind ----
        check("N-REL both pools are idle after section N and " +
            "appPool.connect carries no own wrapper property",
            nPoolsIdle() && !nOwnConnect(),
            nPoolState());
    }

    // ========================================================
    section("O. wallet lock-order deadlocks and the tournament winner");
    // ========================================================
    //
    // P1F-111 (findings: P1F-110) built this section as a
    // characterization of the deadlocks. Since P1F-116 the cases are
    // REGRESSIONS: they assert the fixed behaviour below.
    //
    //   R-B1  expiry cancellation (TournamentService.cancel, the call
    //         reapExpiredTournaments makes) vs a paid 1v1 settlement
    //   R-B2  finalize() vs a paid 1v1 settlement between two
    //         eliminated entrants
    //   R-B3  cancelForDoubleAbandonment() vs a paid 1v1 settlement
    //         between the trigger match's two players
    //   R-4   finalize() locks its whole wallet set first, ascending
    //   R-5   two finalisations of cups sharing entrants
    //   R-6   two expiry cancellations of cups sharing entrants
    //   R-7   a failure right after the first wallet lock
    //   R-8   a failure right after the first payout wallet write
    //
    // ---- P1F-116: THE CYCLES BELOW ARE CLOSED ----
    // B1-B3 were P1F-111's reproduced deadlocks (O-B1..O-B3). Every
    // multi-wallet path now locks its whole wallet set first through
    // server/wallet/walletLocks.js, one statement per wallet,
    // ascending by user_id. The same fixtures are kept, with the same
    // conflicting escrow-vs-user ordering, and the cases now assert
    // SERIALISATION: one side holds the smaller shared wallet, the
    // other is seen waiting on it (pg_blocking_pids), the reverse wait
    // never appears, nothing returns 40P01, and both commit - in both
    // interleavings. The explanation of the old cycle is kept below
    // for the record.
    //   O-C   REGRESSION (P1F-113): the tournament branch of
    //         settleMatch() refuses a winner who did not play the
    //         match, writes nothing, and still settles a seated winner
    //
    // ---- THE CYCLE ----
    // settleMatch locks both wallets in ONE statement, ORDER BY
    // user_id. The tournament paths lock wallets one at a time, in
    // ESCROW-ID order. Each fixture picks two users X < Y (user_id)
    // whose escrows sort Y before X. Then:
    //   T1 (tournament) locks W_Y ... and is paused, by a test-side
    //      hook, immediately BEFORE it sends its lock for W_X;
    //   T2 (settlement) locks W_X, then waits on W_Y - proven with
    //      pg_blocking_pids(T2) containing T1;
    //   the hook is released, T1 requests W_X - and while both are
    //      still waiting, pg_blocking_pids shows each blocked by the
    //      other. PostgreSQL's deadlock detector then aborts one.
    // Which one is NOT assumed.
    //
    // ---- HOW T1 IS PAUSED WITHOUT TOUCHING PRODUCTION ----
    // All three tournament methods take their only client from the
    // `{ db }` they are given (finalize 1142, cancel 1565,
    // cancelForDoubleAbandonment 1867). T1 is given a test-side db
    // whose connect() hands back a Proxy over a REAL client of the
    // scratch test pool. The proxy runs every statement unchanged;
    // the only addition is an await on a gate before ONE wallet-lock
    // statement. T2's client is taken through the section J technique
    // (one wrapped appPool.connect, removed in a finally).
    //
    // ---- BOUNDS ----
    // Each wrapped transaction runs SET LOCAL lock_timeout '15s'
    // straight after its BEGIN, so no lock wait can outlive the test;
    // every observation is a bounded poll; the gate is opened in a
    // finally. Nothing is retried silently: the aborted side's error
    // and SQLSTATE are kept and reported.
    //
    // ---- ISOLATION ----
    //   - O0 is a hard gate (scratch database on both pools, the
    //     disposable cluster on the configured disposable test port
    //     - TEST_DB_EXPECTED_SERVER_PORT, else TEST_DB_PORT - never
    //     5432 or production, both pools idle, no own
    //     appPool.connect). 2026-12-17: the port was hard-coded to
    //     5433, so every full-suite run on another disposable port
    //     false-failed O0/O.ERR and section O never ran; the gate
    //     now requires both pools to report exactly the configured
    //     disposable port (validated by disposableDatabaseConfig,
    //     which refuses 5432 and the application server) and fails
    //     closed if that configuration is unavailable or invalid;
    //   - every case builds fresh users, cups and matches through the
    //     real services; the only SQL fixture writes are the two the
    //     suite already uses (H's registration deadline backdate and
    //     K's left_at backdate), plus TPI's startPlaying helper;
    //   - an attempt whose random escrow ids give no usable ordering is
    //     abandoned (its cup stays in the scratch database) and a new
    //     one is built, at most O_ATTEMPTS times;
    //   - teardown is the suite's own outer finally.

    {
        // 4 USDT: see M_STAKE.
        const O_STAKE = 4_000_000;
        const O_STAKE_UNITS = BigInt(O_STAKE);
        const O_FEE = BigInt(ENTRY_FEE);
        // 2026-12-17 re-baseline (fee + winner-takes-all decided
        // 2026-12-06, section E): section O never ran in full-suite
        // runs while O0 hard-coded port 5433, so its R checks still
        // expected the whole pot paid to players and wallet-only
        // conservation. The 1v1 pot is 2 x O_STAKE; its 10% fee is
        // PLATFORM_FEE, recorded in platform_fees - conservation
        // below counts wallets + platform_fees, exactly as I1 does.
        const O_MATCH_FEE = BigInt(PLATFORM_FEE);
        const O_PRODUCTION_PORT = 5432;
        const O_LOCK_TIMEOUT = "15s";
        const O_POLL_MS = 5;
        const O_STEP_MS = 10_000;
        const O_RACE_MS = 25_000;
        const O_ATTEMPTS = 8;
        const O_GRACE_MS = 60_000;

        const O_EXPIRY_REASON =
            "Tournament expired without filling; entry fee refunded.";

        const oFinished = (matchId) =>
            `Match ${matchId} is already FINISHED; ` +
            "refusing to settle it twice.";

        const O_WALLET_LOCK =
            /^SELECT .+ FROM wallets WHERE user_id = \$1 FOR UPDATE$/;

        const oRows = async (sql, params = []) =>
            (await db.query(sql, params)).rows;

        const oSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

        const oOwnConnect = () =>
            Object.prototype.hasOwnProperty.call(appPool, "connect");

        const oPoolsIdle = () =>
            appPool.waitingCount === 0 &&
            appPool.totalCount === appPool.idleCount &&
            db.waitingCount === 0 &&
            db.totalCount === db.idleCount;

        const oPoolState = () =>
            `app=${appPool.waitingCount}/${appPool.totalCount}/` +
            `${appPool.idleCount} ` +
            `test=${db.waitingCount}/${db.totalCount}/` +
            `${db.idleCount} ownConnect=${oOwnConnect()}`;

        const oNormal = (sql) =>
            (typeof sql === "string" ? sql : String(sql && sql.text))
                .replace(/\s+/g, " ").trim();

        const oPause = (ms) =>
            new Promise((resolve) => setTimeout(resolve, ms));

        // true once `promise` settles (either way) within `ms`.
        const oWithin = (promise, ms) => new Promise((resolve) => {
            const timer = setTimeout(() => resolve(false), ms);
            const done = () => {
                clearTimeout(timer);
                resolve(true);
            };
            promise.then(done, done);
        });

        // Polls `fn` until it answers true (-> true), answers null
        // (-> false, stop early) or the deadline passes (-> false).
        const oUntil = async (fn, ms) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) {
                const answer = await fn();
                if (answer === true) return true;
                if (answer === null) return false;
                await oPause(O_POLL_MS);
            }
            return false;
        };

        const oGate = () => {
            let open;
            const promise = new Promise((resolve) => { open = resolve; });
            const gate = { opened: false, promise };
            gate.open = () => {
                gate.opened = true;
                open();
            };
            return gate;
        };

        const oSignal = () => {
            let fire;
            const promise = new Promise((resolve) => { fire = resolve; });
            return { promise, fire };
        };

        const oTrack = (role) => ({
            role, pid: null, connects: 0, extraConnects: 0, releases: 0,
            begins: 0, commits: 0, rollbacks: 0, errors: [],
            walletLocks: [], paused: false, holdSeenAtPause: false,
            pausedSignal: oSignal()
        });

        // A REAL client, every statement passed through unchanged.
        // Adds: bookkeeping, SET LOCAL lock_timeout after BEGIN, and
        // the optional hooks. A database error is recorded with its
        // SQLSTATE and rethrown as the same object.
        const oWrapClient = (raw, track, hooks = {}) => new Proxy(raw, {
            get(obj, prop) {

                if (prop === "release") {
                    return (...args) => {
                        track.releases += 1;
                        return obj.release(...args);
                    };
                }

                if (prop !== "query") {
                    const value = obj[prop];
                    return typeof value === "function"
                        ? value.bind(obj) : value;
                }

                return async (sql, params) => {

                    const text = oNormal(sql);
                    const values = Array.isArray(params) ? params : [];

                    if (text === "BEGIN") track.begins += 1;
                    if (text === "COMMIT") track.commits += 1;
                    if (text === "ROLLBACK") track.rollbacks += 1;

                    if (hooks.before) {
                        await hooks.before(text, values);
                    }

                    let result;

                    try {
                        result = params === undefined
                            ? await obj.query(sql)
                            : await obj.query(sql, params);
                    } catch (error) {
                        track.errors.push(
                            (error && error.code) || "NO_SQLSTATE");
                        throw error;
                    }

                    if (text === "BEGIN") {
                        await obj.query(
                            `SET LOCAL lock_timeout = '${O_LOCK_TIMEOUT}'`);
                    }

                    if (hooks.after) {
                        await hooks.after(text, values, result);
                    }

                    return result;

                };

            }
        });

        // A test-side `db` for T1: connect() returns a wrapped REAL
        // client of the scratch test pool and records its pid.
        const oTxDb = (track, hooks) => ({
            connect: async () => {
                const raw = await db.connect();
                track.connects += 1;
                try {
                    track.pid = Number((await raw.query(
                        "SELECT pg_backend_pid() AS pid")).rows[0].pid);
                } catch (error) {
                    track.releases += 1;
                    raw.release(error);
                    throw error;
                }
                return oWrapClient(raw, track, hooks);
            },
            query: (...args) => db.query(...args)
        });

        // Hooks for one side of a race (P1F-116). Every wallet lock
        // the side executes is recorded, in order. With a gate and a
        // pauseUser, the side stops immediately AFTER its first lock of
        // pauseUser has executed - that row is held - until the gate
        // opens. With failAfter, the first statement it matches runs
        // and then the sentinel is thrown, once.
        const oWalletHooks = (track, { gate = null, pauseUser = null,
            failAfter = null } = {}) => ({
            after: async (text, values, result) => {

                if (O_WALLET_LOCK.test(text)) {
                    track.walletLocks.push(String(values[0]));
                }

                if (failAfter && !track.failed &&
                    failAfter.matches(text, values)) {
                    track.failed = true;
                    track.failedRowCount = result ? result.rowCount : null;
                    throw failAfter.sentinel;
                }

                if (gate && pauseUser && !track.paused &&
                    O_WALLET_LOCK.test(text) &&
                    String(values[0]) === pauseUser) {
                    track.paused = true;
                    track.locksAtPause = [...track.walletLocks];
                    track.pausedSignal.fire();
                    await gate.promise;
                }

            }
        });

        // T2's client: the first promise-style appPool.connect is
        // wrapped; callback-style connects and any further connect
        // pass through and are counted. Returns the restore function.
        const oWrapSettlement = (track, hooks = {}) => {

            const original = appPool.connect;
            const hadOwn = oOwnConnect();

            const installed = function oConnect(callback) {

                if (typeof callback === "function") {
                    return original.call(appPool, callback);
                }

                if (track.connects > 0) {
                    track.extraConnects += 1;
                    return original.call(appPool);
                }

                track.connects += 1;

                return (async () => {
                    const raw = await original.call(appPool);
                    try {
                        track.pid = Number((await raw.query(
                            "SELECT pg_backend_pid() AS pid"))
                            .rows[0].pid);
                    } catch (error) {
                        track.releases += 1;
                        raw.release(error);
                        throw error;
                    }
                    return oWrapClient(raw, track, hooks);
                })();

            };

            appPool.connect = installed;

            return () => {
                if (hadOwn) {
                    appPool.connect = original;
                } else {
                    delete appPool.connect;
                }
                return hadOwn
                    ? appPool.connect === original
                    : !oOwnConnect() && appPool.connect !== installed;
            };

        };

        // ---- snapshots ----

        const oSnap = async ({ users, cupId, matchId }) => ({
            wallets: await oRows(
                `SELECT user_id::text AS user_id,
                        available_balance::text AS available,
                        locked_balance::text AS locked
                 FROM wallets WHERE user_id = ANY($1::uuid[])
                 ORDER BY user_id::text`, [users]),
            walletTotal: (await oRows(
                `SELECT COALESCE(SUM(available_balance + locked_balance),
                     0)::text AS n
                 FROM wallets`))[0].n,
            cup: (await oRows(
                `SELECT status, prize_pool::text AS prize_pool,
                        bracket IS NOT NULL AS has_bracket,
                        bracket->>'championId' AS champion
                 FROM tournaments WHERE id = $1`, [cupId]))[0] || null,
            cupRow: (await oRows(
                `SELECT to_jsonb(t)::text AS row_json FROM tournaments t
                 WHERE t.id = $1`, [cupId]))[0] || null,
            cupEscrows: await oRows(
                `SELECT id::text AS id, user_id::text AS user_id,
                        amount::text AS amount,
                        released_amount::text AS released, status,
                        match_id::text AS match_id
                 FROM escrows WHERE tournament_id = $1
                 ORDER BY id::text`, [cupId]),
            tplayers: await oRows(
                `SELECT user_id::text AS user_id, status
                 FROM tournament_players WHERE tournament_id = $1
                 ORDER BY user_id::text`, [cupId]),
            bracketState: await oRows(
                `SELECT id::text AS id, status,
                        winner_id::text AS winner_id
                 FROM matches WHERE tournament_id = $1
                 ORDER BY id::text`, [cupId]),
            bracketMatches: await oRows(
                `SELECT to_jsonb(mt)::text AS row_json FROM matches mt
                 WHERE mt.tournament_id = $1
                 ORDER BY mt.id::text`, [cupId]),
            bracketSeats: await oRows(
                `SELECT to_jsonb(mp)::text AS row_json
                 FROM match_players mp
                 WHERE mp.match_id IN (
                     SELECT id FROM matches WHERE tournament_id = $1)
                 ORDER BY mp.id::text`, [cupId]),
            match: matchId ? (await oRows(
                `SELECT status, winner_id::text AS winner_id,
                        finished_at IS NOT NULL AS finished
                 FROM matches WHERE id = $1`, [matchId]))[0] || null
                : null,
            matchEscrows: matchId ? await oRows(
                `SELECT id::text AS id, user_id::text AS user_id,
                        amount::text AS amount, status
                 FROM escrows WHERE match_id = $1
                 ORDER BY id::text`, [matchId]) : [],
            stats: await oRows(
                `SELECT id::text AS id, wins, losses, matches_played,
                        rating, exp, updated_at::text AS updated_at
                 FROM users WHERE id = ANY($1::uuid[])
                 ORDER BY id::text`, [users]),
            ledger: await oRows(
                `SELECT id::text AS id, user_id::text AS user_id, type,
                        amount::text AS amount,
                        reference_id::text AS reference_id,
                        balance_before::text AS before,
                        balance_after::text AS after
                 FROM wallet_transactions
                 WHERE user_id = ANY($1::uuid[])
                 ORDER BY id::text`, [users]),
            census: await oRows(
                `SELECT type, COUNT(*)::int AS n,
                        COALESCE(SUM(amount), 0)::text AS total
                 FROM wallet_transactions
                 GROUP BY type ORDER BY type`),
            ledgerCount: (await oRows(
                `SELECT COUNT(*)::int AS n
                 FROM wallet_transactions`))[0].n,
            platformFees: (await oRows(
                `SELECT COUNT(*)::int AS n,
                        COALESCE(SUM(fee_units), 0)::text AS total
                 FROM platform_fees`))[0]
        });

        const oTotal = (snap) => snap.wallets.reduce((sum, w) =>
            sum + BigInt(w.available) + BigInt(w.locked), 0n);

        const oCensus = (snap) => new Map(snap.census.map((r) =>
            [r.type, { n: r.n, total: BigInt(r.total) }]));

        // What a snapshot must look like when exactly the operations
        // in `done` (t1 = the tournament operation, t2 = the 1v1
        // settlement) have committed on top of s0, and nothing else.
        const oCheckState = (s0, s, spec, done) => {

            const deltas = new Map();

            const add = (user, a, l) => {
                const d = deltas.get(user) || { a: 0n, l: 0n };
                deltas.set(user, { a: d.a + a, l: d.l + l });
            };

            if (done.t2) {
                add(spec.winner, 2n * O_STAKE_UNITS - O_MATCH_FEE,
                    -O_STAKE_UNITS);
                add(spec.loser, 0n, -O_STAKE_UNITS);
            }

            if (done.t1) {
                for (const [user, d] of spec.t1Deltas) {
                    add(user, d.a, d.l);
                }
            }

            const expectedWallets = s0.wallets.map((w) => {
                const d = deltas.get(w.user_id) || { a: 0n, l: 0n };
                return {
                    user_id: w.user_id,
                    available: String(BigInt(w.available) + d.a),
                    locked: String(BigInt(w.locked) + d.l)
                };
            });

            const expectedCensus = new Map();

            if (done.t2) {
                expectedCensus.set("MATCH_WIN",
                    { n: 1, total: 2n * O_STAKE_UNITS - O_MATCH_FEE });
                expectedCensus.set("MATCH_LOSS", { n: 1, total: 0n });
            }

            if (done.t1) {
                expectedCensus.set(spec.t1Type,
                    { n: spec.t1Rows, total: spec.t1Total });
            }

            const c0 = oCensus(s0);
            const c1 = oCensus(s);

            const types = new Set([...c0.keys(), ...c1.keys(),
                ...expectedCensus.keys()]);

            const zero = { n: 0, total: 0n };

            const censusOk = [...types].every((type) => {
                const a = c0.get(type) || zero;
                const b = c1.get(type) || zero;
                const e = expectedCensus.get(type) || zero;
                return b.n - a.n === e.n && b.total - a.total === e.total;
            });

            const statsOk = s.stats.length === s0.stats.length &&
                s.stats.every((row, i) => {
                    const was = s0.stats[i];
                    if (!was || was.id !== row.id) return false;
                    if (done.t2 && row.id === spec.winner) {
                        return row.wins === was.wins + 1 &&
                            row.losses === was.losses &&
                            row.matches_played === was.matches_played + 1;
                    }
                    if (done.t2 && row.id === spec.loser) {
                        return row.wins === was.wins &&
                            row.losses === was.losses + 1 &&
                            row.matches_played === was.matches_played + 1;
                    }
                    // 2026-12-17: finalize() credits the champion,
                    // which touches that user row's updated_at and
                    // nothing else (proven by the R-B2 stats diff);
                    // allow exactly that touch, for exactly the
                    // champion the spec names.
                    if (done.t1 && spec.t1TouchUser === row.id) {
                        const { updated_at: _a, ...rest } = row;
                        const { updated_at: _b, ...wasRest } = was;
                        return oSame(rest, wasRest);
                    }
                    return oSame(row, was);
                });

            const parts = {
                wallets: oSame(s.wallets, expectedWallets),
                census: censusOk,
                ledgerCount: s.ledgerCount - s0.ledgerCount ===
                    (done.t2 ? 2 : 0) + (done.t1 ? spec.t1Rows : 0),
                oneVsOne: done.t2
                    ? Boolean(s.match) && s.match.status === "FINISHED" &&
                        s.match.winner_id === spec.winner &&
                        s.matchEscrows.length === 2 &&
                        s.matchEscrows.every((e) => e.status === "SETTLED")
                    : oSame(s.match, s0.match) &&
                        oSame(s.matchEscrows, s0.matchEscrows),
                tournament: done.t1
                    ? spec.t1Committed(s, s0)
                    : oSame(s.cupRow, s0.cupRow) &&
                        oSame(s.cupEscrows, s0.cupEscrows) &&
                        oSame(s.tplayers, s0.tplayers) &&
                        oSame(s.bracketMatches, s0.bracketMatches) &&
                        oSame(s.bracketSeats, s0.bracketSeats),
                stats: statsOk,
                conserved: (() => {
                    const fees = (done.t2 ? O_MATCH_FEE : 0n) +
                        (done.t1 ? (spec.t1Fee || 0n) : 0n);
                    const feeRows = (done.t2 ? 1 : 0) +
                        (done.t1 && spec.t1Fee ? 1 : 0);
                    return oTotal(s) - oTotal(s0) === -fees &&
                        BigInt(s.walletTotal) -
                            BigInt(s0.walletTotal) === -fees &&
                        BigInt(s.platformFees.total) -
                            BigInt(s0.platformFees.total) === fees &&
                        s.platformFees.n - s0.platformFees.n === feeRows;
                })()
            };

            return {
                ok: Object.values(parts).every((v) => v === true),
                parts
            };

        };

        let oFatal = null;
        let stage = "O0";

        try {

            // ---- O0: HARD GATE - nothing below runs unless it opens ----
            const { disposableDatabaseConfig, scratchConnectionProof } =
                await import("./support/scratchDatabase.js");

            // 2026-12-17: the disposable port comes from the harness
            // configuration (expectedServerPort: TEST_DB_EXPECTED_
            // SERVER_PORT, else TEST_DB_PORT), never a hard-coded
            // port and never "any port". disposableDatabaseConfig
            // refuses 5432, the application server and a config
            // sourced from .env; if it is unavailable or the port is
            // not a usable non-5432 port, the gate fails closed.
            let oConfiguredPort = null;
            let oConfigProblem = "";

            try {
                const configured =
                    disposableDatabaseConfig().expectedServerPort;

                if (Number.isInteger(configured) &&
                    configured >= 1024 && configured <= 65535 &&
                    configured !== O_PRODUCTION_PORT) {
                    oConfiguredPort = configured;
                } else {
                    oConfigProblem =
                        "configured disposable port is not a usable " +
                        "non-5432 port";
                }
            } catch (error) {
                oConfigProblem =
                    "disposable configuration unavailable: " +
                    String((error && error.message) || error);
            }

            const oWhere = async (queryable) => (await queryable.query(
                `SELECT current_database()::text AS db,
                        inet_server_port() AS port,
                        current_setting('cluster_name') AS cluster`))
                .rows[0];

            const appWhere = await oWhere(appPool);
            const testWhere = await oWhere(db);

            const oProof = async (queryable) => {
                try {
                    return await scratchConnectionProof(
                        queryable, scratch);
                } catch (error) {
                    return {
                        ok: false,
                        problems: [
                            "connection proof unavailable: " +
                            String((error && error.message) || error)]
                    };
                }
            };

            const appProof = await oProof(appPool);
            const testProof = await oProof(db);

            const disposableCluster = (w) =>
                typeof w.cluster === "string" &&
                /^8ball_disposable_[a-z0-9_]+$/.test(w.cluster);

            const gate = {
                appOnScratch: appWhere.db === scratch,
                testOnScratch: testWhere.db === scratch,
                notProduction: scratch !== productionName &&
                    appWhere.db !== productionName &&
                    testWhere.db !== productionName,
                configuredPort: oConfiguredPort !== null,
                appPort: oConfiguredPort !== null &&
                    Number(appWhere.port) === oConfiguredPort,
                testPort: oConfiguredPort !== null &&
                    Number(testWhere.port) === oConfiguredPort,
                notProductionPort:
                    Number(appWhere.port) !== O_PRODUCTION_PORT &&
                    Number(testWhere.port) !== O_PRODUCTION_PORT,
                disposableCluster: disposableCluster(appWhere) &&
                    disposableCluster(testWhere) &&
                    appWhere.cluster === testWhere.cluster,
                appProof: appProof.ok === true,
                testProof: testProof.ok === true,
                idle: oPoolsIdle(),
                unwrapped: !oOwnConnect()
            };

            const gateOpen = Object.values(gate).every((v) => v === true);

            check("O0 GATE both pools are on the scratch database of the " +
                "disposable cluster on the configured disposable test " +
                "port (TEST_DB_EXPECTED_SERVER_PORT, else TEST_DB_PORT; " +
                "never 5432, never production), the harness's " +
                "connection proof passes for both, both pools are idle " +
                "and appPool.connect carries no own wrapper property",
                gateOpen,
                `${JSON.stringify(gate)} ` +
                `configuredPort=${oConfiguredPort} ` +
                `appPort=${appWhere.port} testPort=${testWhere.port} ` +
                `${oConfigProblem} ` +
                `app=${appProof.problems.join("; ")} ` +
                `test=${testProof.problems.join("; ")} ${oPoolState()}`);

            if (!gateOpen) {
                throw new Error("O0 gate closed - the section stopped " +
                    "before any fixture or money operation");
            }

            stage = "O fixtures";

            const { default: MatchService } =
                await import("../services/MatchService.js");

            const { EXPIRABLE_STATUSES, EXPIRY_GRACE_MS } =
                await import("../services/TournamentService.js");

            // Every entrant's tournament escrow id.
            const oEscrowOf = async (cupId) => new Map((await oRows(
                `SELECT user_id::text AS user_id, id::text AS id
                 FROM escrows WHERE tournament_id = $1`, [cupId]))
                .map((r) => [r.user_id, r.id]));

            // A fresh paid 1v1 through the real lobby path: `loser` in
            // seat 1, `winner` in seat 2, then PLAYING.
            const oPaid = async (loser, winner) => {

                const created = await MatchService.createMatch(
                    "1V1", O_STAKE);
                const matchId = String(created.id);

                await MatchService.joinPaidMatch(matchId, loser, 1);
                await MatchService.joinPaidMatch(matchId, winner, 2);
                await MatchService.readyAndCheckMatch(matchId, loser);

                const ready =
                    await MatchService.readyAndCheckMatch(matchId, winner);

                const row = (await oRows(
                    "SELECT status FROM matches WHERE id = $1",
                    [matchId]))[0];

                if (!ready || ready.allPlayersReady !== true ||
                    !row || row.status !== "PLAYING") {
                    throw new Error("the paid 1v1 did not reach PLAYING");
                }

                return matchId;

            };

            const oCup = async (label, maxPlayers, count) => {

                const cup = await TournamentService.create({
                    name: `${label} Cup ${Date.now()}`,
                    entryFeeUnits: ENTRY_FEE,
                    maxPlayers
                }, { db });

                const entrants = [];

                for (let i = 0; i < count; i += 1) {
                    const id = String(await makeUser(
                        `${label.toLowerCase().replace(/-/g, "")}` +
                        `${i + 1}`));
                    entrants.push(id);
                    const r = await TournamentService.register(
                        cup.id, id, { db });
                    if (!r || r.success !== true) {
                        throw new Error(`${label} registration refused: ` +
                            JSON.stringify(r));
                    }
                }

                return { cupId: cup.id, entrants };

            };

            // Every entrant gets the same refund movement.
            const oRefundDeltas = (entrants) => new Map(
                entrants.map((u) => [u, { a: O_FEE, l: -O_FEE }]));

            // ---- the forced interleaving (P1F-116) ----
            //
            // `first` runs until its hooks pause it, immediately AFTER
            // it has locked the smaller shared wallet. `second` is then
            // started and must be seen WAITING on `first`
            // (pg_blocking_pids). The gate opens, and both are polled to
            // the end; the reverse edge (first waiting on second) is
            // looked for on every poll and must never appear. A side
            // with appPool: true takes its client through
            // oWrapSettlement, installed just before that side starts
            // and removed in the finally.
            const oSerialRace = async ({ first, second, gate }) => {

                const report = {
                    deadlockTimeout: (await oRows(
                        "SELECT current_setting('deadlock_timeout') AS v"))
                        [0].v,
                    firstPaused: false, secondPid: false, edge: false,
                    secondLocksAtEdge: null, reverseSeen: false,
                    bothDone: false, polls: 0, drained: false,
                    restored: null
                };

                const outcomes = {};
                const running = [];
                const restores = [];

                const run = (name, side) => {
                    if (side.appPool) {
                        restores.push(oWrapSettlement(side.track, side.hooks));
                    }
                    let promise;
                    try {
                        promise = Promise.resolve(side.start());
                    } catch (error) {
                        promise = Promise.reject(error);
                    }
                    const observed = promise.then(
                        (value) => { outcomes[name] = { ok: true, value }; },
                        (error) => { outcomes[name] = { ok: false, error }; });
                    running.push(observed);
                };

                try {

                    run("first", first);

                    report.firstPaused = await oUntil(() =>
                        first.track.paused
                            ? true : (outcomes.first ? null : false),
                    O_STEP_MS);

                    if (!report.firstPaused) {
                        throw new Error("the first transaction never " +
                            "reached its pause point");
                    }

                    run("second", second);

                    report.secondPid = await oUntil(() =>
                        second.track.pid !== null
                            ? true : (outcomes.second ? null : false),
                    O_STEP_MS);

                    if (!report.secondPid) {
                        throw new Error("the second transaction never " +
                            "obtained its client");
                    }

                    const edges = async () => (await oRows(
                        `SELECT $1::int = ANY(pg_blocking_pids($2::int))
                                    AS second_waits_on_first,
                                $2::int = ANY(pg_blocking_pids($1::int))
                                    AS first_waits_on_second`,
                        [first.track.pid, second.track.pid]))[0];

                    // The forward edge: second blocked by first, which
                    // holds the smaller shared wallet.
                    report.edge = await oUntil(async () => {
                        if (outcomes.second) return null;
                        report.polls += 1;
                        const e = await edges();
                        if (e.first_waits_on_second === true) {
                            report.reverseSeen = true;
                        }
                        return e.second_waits_on_first === true;
                    }, O_STEP_MS);

                    report.secondLocksAtEdge = [...second.track.walletLocks];

                    gate.open();

                    // Both run to the end; the reverse edge is looked for
                    // on every poll and must never be seen.
                    report.bothDone = await oUntil(async () => {
                        if (outcomes.first && outcomes.second) return true;
                        report.polls += 1;
                        const e = await edges();
                        if (e.first_waits_on_second === true) {
                            report.reverseSeen = true;
                        }
                        return false;
                    }, O_RACE_MS);

                } finally {

                    gate.open();

                    report.drained = await oWithin(
                        Promise.all(running), O_RACE_MS);

                    if (restores.length > 0) {
                        report.restored = restores.every((restore) =>
                            restore() === true);
                    }

                }

                if (!report.drained) {
                    oFatal = "a race did not finish within the bound";
                    throw new Error(oFatal);
                }

                return { report, outcomes };

            };

            const oCode = (o) => o && !o.ok
                ? (o.error && o.error.code) || "NO_SQLSTATE" : null;

            // One client, one BEGIN, one COMMIT, no ROLLBACK, released.
            const oCommitted = (track) =>
                track.connects === 1 && track.extraConnects === 0 &&
                track.releases === 1 && track.begins === 1 &&
                track.commits === 1 && track.rollbacks === 0;

            const oTrackView = (track) => ({ ...track,
                pausedSignal: undefined,
                walletLocks: track.walletLocks.length });

            // Assertions shared by R-B1..R-B3. order "T1": the
            // tournament operation pauses first and the settlement
            // waits; order "T2": the settlement pauses first and the
            // tournament operation waits. Both must commit.
            const oSerialCase = async ({ id, build, t1Name, t1Run,
                t1Value, t1Repeat, holdName, waitName, order }) => {

                const label = `${id}${order === "T1" ? "a" : "b"}`;
                const tFirst = order === "T1";

                let caseStage = "fixture";

                try {

                    const fx = await build();

                    check(`${label}.0 fixture: ${fx.describe}; ` +
                        `user_id(${waitName}) < user_id(${holdName}) and ` +
                        `escrow(${holdName}) < escrow(${waitName}) - the ` +
                        "ordering that deadlocked before P1F-116; both " +
                        "hold a LOCKED cup escrow AND a LOCKED escrow of a " +
                        "PLAYING paid 1v1",
                        fx.waitUser < fx.holdUser &&
                        fx.escrowOf.get(fx.holdUser) <
                            fx.escrowOf.get(fx.waitUser) &&
                        fx.ready === true,
                        JSON.stringify(fx.readiness));

                    const s0 = await oSnap(fx.scope);

                    caseStage = "race";

                    const gate = oGate();
                    const t1Track = oTrack("t1");
                    const t2Track = oTrack("t2");

                    const pause = { gate, pauseUser: fx.waitUser };

                    const t1Hooks = oWalletHooks(t1Track,
                        tFirst ? pause : {});
                    const t2Hooks = oWalletHooks(t2Track,
                        tFirst ? {} : pause);

                    const t1Db = oTxDb(t1Track, t1Hooks);

                    const t1Side = {
                        track: t1Track, hooks: t1Hooks, appPool: false,
                        start: () => t1Run(fx, t1Db)
                    };

                    const t2Side = {
                        track: t2Track, hooks: t2Hooks, appPool: true,
                        start: () => MatchSettlementService.settleMatch(
                            fx.matchId, fx.spec.winner)
                    };

                    const firstSide = tFirst ? t1Side : t2Side;
                    const secondSide = tFirst ? t2Side : t1Side;

                    const { report, outcomes } = await oSerialRace({
                        first: firstSide, second: secondSide, gate
                    });

                    const t1Out = tFirst ? outcomes.first : outcomes.second;
                    const t2Out = tFirst ? outcomes.second : outcomes.first;

                    const firstName = tFirst ? t1Name : "the settlement";
                    const secondName = tFirst ? "the settlement" : t1Name;

                    check(`${label}.1 SERIALISED, not deadlocked: ` +
                        `${firstName} paused holding ${waitName}'s wallet ` +
                        `(the smaller id) and not yet ${holdName}'s; ` +
                        `${secondName} was seen waiting on it ` +
                        "(pg_blocking_pids) before it had locked " +
                        `${waitName}'s wallet; the reverse edge was never ` +
                        "seen on any poll",
                        report.firstPaused === true &&
                        Array.isArray(firstSide.track.locksAtPause) &&
                        firstSide.track.locksAtPause.includes(fx.waitUser) &&
                        !firstSide.track.locksAtPause.includes(fx.holdUser) &&
                        report.edge === true &&
                        Array.isArray(report.secondLocksAtEdge) &&
                        !report.secondLocksAtEdge.includes(fx.waitUser) &&
                        report.reverseSeen === false &&
                        report.bothDone === true,
                        JSON.stringify({ ...report,
                            locksAtPause: firstSide.track.locksAtPause }));

                    const no40P01 = oCode(t1Out) !== "40P01" &&
                        oCode(t2Out) !== "40P01" &&
                        !t1Track.errors.includes("40P01") &&
                        !t2Track.errors.includes("40P01");

                    check(`${label}.2 BOTH committed with their normal ` +
                        "results and nothing returned SQLSTATE 40P01; each " +
                        "side used one client, one BEGIN, one COMMIT, no " +
                        "ROLLBACK, released once; the wrapper is gone and " +
                        "both pools are idle",
                        Boolean(t1Out) && Boolean(t2Out) && no40P01 &&
                        t1Out.ok === true && t1Value(t1Out.value) &&
                        t2Out.ok === true &&
                        t2Out.value.status === "SETTLED" &&
                        oCommitted(t1Track) && oCommitted(t2Track) &&
                        report.restored === true && !oOwnConnect() &&
                        oPoolsIdle(),
                        JSON.stringify({
                            codes: [oCode(t1Out), oCode(t2Out)],
                            messages: [t1Out && !t1Out.ok
                                ? t1Out.error.message : null,
                            t2Out && !t2Out.ok
                                ? t2Out.error.message : null],
                            t1: oTrackView(t1Track),
                            t2: oTrackView(t2Track),
                            pools: oPoolState() }));

                    caseStage = "state after the race";

                    const s1 = await oSnap(fx.scope);

                    const state = oCheckState(s0, s1, fx.spec,
                        { t1: true, t2: true });

                    check(`${label}.3 the database holds BOTH complete ` +
                        "operations exactly once: wallets equal S0 plus " +
                        "both operations' movements, ledger totals moved by " +
                        "exactly both, the cup and the 1v1 in their " +
                        "committed states, money conserved (BigInt)",
                        state.ok,
                        JSON.stringify({ parts: state.parts,
                            stats0: s0.stats, stats1: s1.stats }));

                    caseStage = "repeats";

                    const repeated = await t1Repeat(fx);

                    let settleAgain = null;

                    try {
                        await MatchSettlementService.settleMatch(
                            fx.matchId, fx.spec.winner);
                        settleAgain = "RESOLVED";
                    } catch (error) {
                        settleAgain = error && error.message;
                    }

                    const s2 = await oSnap(fx.scope);

                    check(`${label}.4 repeats are idempotent: ${t1Name} ` +
                        "answers already-done, a second settlement is " +
                        "refused as already FINISHED, and the whole " +
                        "snapshot is unchanged; both pools idle",
                        repeated === true &&
                        settleAgain === oFinished(fx.matchId) &&
                        oSame(s2, s1) && oPoolsIdle() && !oOwnConnect(),
                        JSON.stringify({ repeated, settleAgain,
                            unchanged: oSame(s2, s1) }));

                } catch (error) {

                    check(`${label}.ERR the ${label} case ran to ` +
                        `completion (failed at ${caseStage})`, false,
                        `${(error && error.code) || ""} ` +
                        `${error && error.message}`);

                    if (oFatal) {
                        throw error;
                    }

                }

            };

            const oClean = (id) => {
                if (oFatal) {
                    throw new Error(`skipping ${id}: ${oFatal}`);
                }
                if (!oPoolsIdle() || oOwnConnect()) {
                    throw new Error(`pools are not clean before ${id}: ` +
                        oPoolState());
                }
            };

            // ---- R-B1: expiry cancellation vs paid 1v1 settlement ----
            // (formerly O-B1, the reproduced deadlock; same fixture)
            const rB1 = {
                id: "R-B1",
                t1Name: "the expiry cancellation",
                holdName: "B",
                waitName: "A",
                build: async () => {

                    for (let attempt = 1; attempt <= O_ATTEMPTS;
                        attempt += 1) {

                        // 8 of 16 seats: still REGISTRATION, expirable.
                        const { cupId, entrants } =
                            await oCup(`R-B1-${attempt}`, 16, 8);

                        const escrowOf = await oEscrowOf(cupId);

                        let pair = null;

                        for (const a of entrants) {
                            for (const b of entrants) {
                                if (!pair && a < b &&
                                    escrowOf.get(b) < escrowOf.get(a)) {
                                    pair = { a, b };
                                }
                            }
                        }

                        if (!pair) continue;

                        // H's backdate: the registration deadline is now
                        // well past the expiry grace.
                        await db.query(
                            `UPDATE tournaments
                             SET registration_closes_at =
                                 NOW() - INTERVAL '1 hour'
                             WHERE id = $1`, [cupId]);

                        const expirable = (await oRows(
                            `SELECT (status = ANY($2)
                                     AND registration_closes_at < NOW() -
                                         ($3::bigint *
                                          INTERVAL '1 millisecond')
                                     AND bracket IS NULL) AS expirable
                             FROM tournaments WHERE id = $1`,
                            [cupId, EXPIRABLE_STATUSES, EXPIRY_GRACE_MS]))
                            [0].expirable;

                        const matchId = await oPaid(pair.a, pair.b);

                        return {
                            describe: "eight entrants of an expired " +
                                "REGISTRATION cup; A and B also play a paid " +
                                "1v1 (A seat 1, B seat 2 and winner)",
                            holdUser: pair.b,
                            waitUser: pair.a,
                            escrowOf,
                            ready: expirable === true,
                            readiness: { attempt, expirable },
                            cupId,
                            matchId,
                            scope: { users: entrants, cupId, matchId },
                            spec: {
                                winner: pair.b,
                                loser: pair.a,
                                t1Deltas: oRefundDeltas(entrants),
                                t1Type: "TOURNAMENT_REFUND",
                                t1Rows: entrants.length,
                                t1Total: O_FEE * BigInt(entrants.length),
                                t1Committed: (s) =>
                                    Boolean(s.cup) &&
                                    s.cup.status === "CANCELLED" &&
                                    s.cupEscrows.length === 8 &&
                                    s.cupEscrows.every((e) =>
                                        e.status === "REFUNDED") &&
                                    s.tplayers.every((p) =>
                                        p.status === "WITHDRAWN")
                            }
                        };

                    }

                    throw new Error("no usable escrow ordering in " +
                        `${O_ATTEMPTS} attempts`);

                },
                t1Run: (fx, t1Db) => TournamentService.cancel(fx.cupId, {
                    reason: O_EXPIRY_REASON, db: t1Db }),
                t1Value: (v) => Boolean(v) && v.success === true &&
                    v.alreadyCancelled === false && v.refundedPlayers === 8,
                t1Repeat: async (fx) => {
                    const r = await TournamentService.cancel(fx.cupId, {
                        reason: O_EXPIRY_REASON, db });
                    return Boolean(r) && r.success === true &&
                        r.alreadyCancelled === true &&
                        r.refundedPlayers === 0;
                }
            };

            for (const order of ["T1", "T2"]) {
                stage = `R-B1 ${order}`;
                oClean(stage);
                await oSerialCase({ ...rB1, order });
            }

            // ---- R-B2: finalize vs a 1v1 of two eliminated entrants ----
            // (formerly O-B2, the reproduced deadlock; same fixture)
            const rB2 = {
                id: "R-B2",
                t1Name: "finalize()",
                holdName: "Q",
                waitName: "P",
                build: async () => {

                    for (let attempt = 1; attempt <= O_ATTEMPTS;
                        attempt += 1) {

                        const { cupId, entrants } =
                            await oCup(`R-B2-${attempt}`, 4, 4);

                        const started = await TournamentService.start(
                            cupId, { db });

                        if (!started || started.success !== true) {
                            throw new Error("R-B2 start failed: " +
                                JSON.stringify(started));
                        }

                        const escrowOf = await oEscrowOf(cupId);
                        const semis = await matchesOf(cupId);
                        const seatsOne = (await seatsOf(semis[0].id))
                            .map(String);
                        const seatsTwo = (await seatsOf(semis[1].id))
                            .map(String);

                        // One loser from each semi-final: P < Q by
                        // user_id, with Q's escrow before P's.
                        let pick = null;

                        for (const x of seatsOne) {
                            for (const y of seatsTwo) {
                                const p = x < y ? x : y;
                                const q = x < y ? y : x;
                                if (!pick &&
                                    escrowOf.get(q) < escrowOf.get(p)) {
                                    pick = { p, q, x, y };
                                }
                            }
                        }

                        if (!pick) continue;

                        const winnerOne = seatsOne.find((u) => u !== pick.x);
                        const winnerTwo = seatsTwo.find((u) => u !== pick.y);

                        const one = await playMatch(semis[0].id, winnerOne);
                        const two = await playMatch(semis[1].id, winnerTwo);

                        const final = (await matchesOf(cupId)).find(
                            (m) => m.tournament_match_id === "r2m0");

                        if (!final) {
                            throw new Error("R-B2: no final was created");
                        }

                        const decided = await playMatch(final.id, winnerOne);

                        const matchId = await oPaid(pick.p, pick.q);

                        const t1Deltas = new Map(entrants.map((u) =>
                            [u, { a: 0n, l: -O_FEE }]));

                        t1Deltas.set(winnerOne, {
                            a: BigInt(CHAMPION_PRIZE), l: -O_FEE });
                        t1Deltas.set(winnerTwo, {
                            a: BigInt(RUNNER_UP_PRIZE), l: -O_FEE });

                        return {
                            describe: "a decided, unpaid 4-player cup; P and " +
                                "Q were eliminated in the semi-finals and " +
                                "play a paid 1v1 (P seat 1, Q seat 2 and " +
                                "winner)",
                            holdUser: pick.q,
                            waitUser: pick.p,
                            escrowOf,
                            ready: one.advanced.success === true &&
                                two.advanced.success === true &&
                                decided.advanced.tournamentComplete === true &&
                                String(decided.advanced.championId) ===
                                    winnerOne,
                            readiness: { attempt,
                                complete: decided.advanced.tournamentComplete
                            },
                            cupId,
                            matchId,
                            scope: { users: entrants, cupId, matchId },
                            spec: {
                                winner: pick.q,
                                loser: pick.p,
                                t1Deltas,
                                t1Type: "TOURNAMENT_PRIZE",
                                // One placing, net pool (2026-12-17
                                // re-baseline, see O_MATCH_FEE).
                                t1Rows: 1,
                                t1Total: BigInt(NET_POOL),
                                t1Fee: BigInt(PLATFORM_FEE),
                                t1TouchUser: winnerOne,
                                t1Committed: (s, s0) =>
                                    Boolean(s.cup) &&
                                    s.cup.status === "FINISHED" &&
                                    s.cupEscrows.length === 4 &&
                                    s.cupEscrows.every((e) =>
                                        e.status === "SETTLED" &&
                                        e.released === e.amount) &&
                                    s.tplayers.filter((p) =>
                                        p.status === "CHAMPION").length === 1 &&
                                    s.tplayers.find((p) =>
                                        p.user_id === winnerOne).status ===
                                        "CHAMPION" &&
                                    oSame(s.bracketMatches, s0.bracketMatches)
                            }
                        };

                    }

                    throw new Error("no usable escrow ordering in " +
                        `${O_ATTEMPTS} attempts`);

                },
                t1Run: (fx, t1Db) =>
                    TournamentService.finalize(fx.cupId, { db: t1Db }),
                t1Value: (v) => Boolean(v) && v.success === true &&
                    v.alreadyFinalized !== true,
                t1Repeat: async (fx) => {
                    const r = await TournamentService.finalize(fx.cupId,
                        { db });
                    return Boolean(r) && r.success === true &&
                        r.alreadyFinalized === true;
                }
            };

            for (const order of ["T1", "T2"]) {
                stage = `R-B2 ${order}`;
                oClean(stage);
                await oSerialCase({ ...rB2, order });
            }

            // ---- R-B3: double-abandonment cancellation vs a paid 1v1 ----
            // (formerly O-B3, the reproduced deadlock; same fixture)
            const rB3 = {
                id: "R-B3",
                t1Name: "cancelForDoubleAbandonment()",
                holdName: "B",
                waitName: "A",
                build: async () => {

                    for (let attempt = 1; attempt <= O_ATTEMPTS;
                        attempt += 1) {

                        const { cupId, entrants } =
                            await oCup(`R-B3-${attempt}`, 4, 4);

                        const started = await TournamentService.start(
                            cupId, { db });

                        if (!started || started.success !== true) {
                            throw new Error("R-B3 start failed: " +
                                JSON.stringify(started));
                        }

                        const escrowOf = await oEscrowOf(cupId);

                        let pick = null;

                        for (const semi of await matchesOf(cupId)) {
                            const seats = (await seatsOf(semi.id)).map(String);
                            const a = seats[0] < seats[1] ? seats[0] : seats[1];
                            const b = seats[0] < seats[1] ? seats[1] : seats[0];
                            if (!pick && escrowOf.get(b) < escrowOf.get(a)) {
                                pick = { trigger: String(semi.id), a, b };
                            }
                        }

                        if (!pick) continue;

                        // The trigger semi-final is live, and both of its
                        // players left an hour ago (K's backdate).
                        await startPlaying(pick.trigger);

                        const left = await db.query(
                            `UPDATE match_players
                             SET left_at = NOW() - INTERVAL '1 hour'
                             WHERE match_id = $1`, [pick.trigger]);

                        const matchId = await oPaid(pick.a, pick.b);

                        return {
                            describe: "an IN_PROGRESS 4-player cup whose " +
                                "PLAYING semi-final both players left an " +
                                "hour ago; those two also play a paid 1v1 " +
                                "(A seat 1, B seat 2 and winner)",
                            holdUser: pick.b,
                            waitUser: pick.a,
                            escrowOf,
                            ready: left.rowCount === 2,
                            readiness: { attempt, seatsLeft: left.rowCount },
                            cupId,
                            trigger: pick.trigger,
                            matchId,
                            scope: { users: entrants, cupId, matchId },
                            spec: {
                                winner: pick.b,
                                loser: pick.a,
                                t1Deltas: oRefundDeltas(entrants),
                                t1Type: "TOURNAMENT_REFUND",
                                t1Rows: entrants.length,
                                t1Total: O_FEE * BigInt(entrants.length),
                                t1Committed: (s) =>
                                    Boolean(s.cup) &&
                                    s.cup.status === "CANCELLED" &&
                                    s.cupEscrows.length === 4 &&
                                    s.cupEscrows.every((e) =>
                                        e.status === "REFUNDED") &&
                                    s.bracketState.length === 2 &&
                                    s.bracketState.every((m) =>
                                        m.status === "CANCELLED" &&
                                        m.winner_id === null) &&
                                    s.tplayers.every((p) =>
                                        p.status === "WITHDRAWN")
                            }
                        };

                    }

                    throw new Error("no usable escrow ordering in " +
                        `${O_ATTEMPTS} attempts`);

                },
                t1Run: (fx, t1Db) =>
                    TournamentService.cancelForDoubleAbandonment(
                        fx.trigger, { graceMs: O_GRACE_MS, db: t1Db }),
                t1Value: (v) => Boolean(v) && v.success === true &&
                    v.alreadyCancelled === false && v.refundedPlayers === 4,
                t1Repeat: async (fx) => {
                    const r = await TournamentService
                        .cancelForDoubleAbandonment(fx.trigger,
                            { graceMs: O_GRACE_MS, db });
                    return Boolean(r) && r.success === true &&
                        r.alreadyCancelled === true;
                }
            };

            for (const order of ["T1", "T2"]) {
                stage = `R-B3 ${order}`;
                oClean(stage);
                await oSerialCase({ ...rB3, order });
            }

            // ---- R-4..R-8 (P1F-116) ----
            //
            // Fixtures for cups whose entrants are given, so two cups
            // can share them.
            const oCupWith = async (label, maxPlayers, users) => {

                const cup = await TournamentService.create({
                    name: `${label} Cup ${Date.now()}`,
                    entryFeeUnits: ENTRY_FEE,
                    maxPlayers
                }, { db });

                for (const id of users) {
                    const r = await TournamentService.register(
                        cup.id, id, { db });
                    if (!r || r.success !== true) {
                        throw new Error(`${label} registration refused: ` +
                            JSON.stringify(r));
                    }
                }

                return cup.id;

            };

            const oUsers = async (tag, count) => {
                const users = [];
                for (let i = 0; i < count; i += 1) {
                    users.push(String(await makeUser(`${tag}${i + 1}`)));
                }
                return users;
            };

            // Starts a full 4-player cup and plays it to a decided,
            // UNPAID final: seat 1 wins every match.
            const oDecide = async (cupId) => {

                const started = await TournamentService.start(
                    cupId, { db });

                if (!started || started.success !== true) {
                    throw new Error("start failed: " +
                        JSON.stringify(started));
                }

                for (const semi of await matchesOf(cupId)) {
                    const seats = (await seatsOf(semi.id)).map(String);
                    const r = await playMatch(semi.id, seats[0]);
                    if (!r.advanced || r.advanced.success !== true) {
                        throw new Error("a semi-final did not advance");
                    }
                }

                const final = (await matchesOf(cupId)).find(
                    (m) => m.tournament_match_id === "r2m0");

                if (!final) {
                    throw new Error("no final was created");
                }

                const seats = (await seatsOf(final.id)).map(String);
                const decided = await playMatch(final.id, seats[0]);

                if (!decided.advanced ||
                    decided.advanced.tournamentComplete !== true ||
                    String(decided.advanced.championId) !== seats[0]) {
                    throw new Error("the final did not decide the cup");
                }

                return { champion: seats[0], runnerUp: seats[1] };

            };

            // Per-user wallet movements against a base snapshot.
            const oExpectWallets = (s0, s, deltas) => oSame(s.wallets,
                s0.wallets.map((w) => {
                    const d = deltas.get(w.user_id) || { a: 0n, l: 0n };
                    return {
                        user_id: w.user_id,
                        available: String(BigInt(w.available) + d.a),
                        locked: String(BigInt(w.locked) + d.l)
                    };
                }));

            // The ledger census moved by exactly `expected`
            // (type -> { n, total }), every other type unchanged.
            const oCensusMoved = (s0, s, expected) => {
                const c0 = oCensus(s0);
                const c1 = oCensus(s);
                const zero = { n: 0, total: 0n };
                return [...new Set([...c0.keys(), ...c1.keys(),
                    ...expected.keys()])].every((type) => {
                    const a = c0.get(type) || zero;
                    const b = c1.get(type) || zero;
                    const e = expected.get(type) || zero;
                    return b.n - a.n === e.n &&
                        b.total - a.total === e.total;
                });
            };

            // Wallets + platform_fees conserved: the wallets drop
            // by exactly `fee` (0 for refunds), platform_fees rises
            // by exactly `fee` in exactly `feeRows` rows.
            const oConserved = (s0, s, fee = 0n, feeRows = 0) =>
                oTotal(s) - oTotal(s0) === -fee &&
                BigInt(s.walletTotal) - BigInt(s0.walletTotal) === -fee &&
                BigInt(s.platformFees.total) -
                    BigInt(s0.platformFees.total) === fee &&
                s.platformFees.n - s0.platformFees.n === feeRows;

            // A finalize() payout of one 4-player cup.
            const oPrizeDeltas = (users, champion, runnerUp) => {
                const d = new Map(users.map((u) =>
                    [u, { a: 0n, l: -O_FEE }]));
                d.set(champion, { a: BigInt(CHAMPION_PRIZE), l: -O_FEE });
                d.set(runnerUp, { a: BigInt(RUNNER_UP_PRIZE), l: -O_FEE });
                return d;
            };

            const oSumDeltas = (...maps) => {
                const out = new Map();
                for (const m of maps) {
                    for (const [u, d] of m) {
                        const was = out.get(u) || { a: 0n, l: 0n };
                        out.set(u, { a: was.a + d.a, l: was.l + d.l });
                    }
                }
                return out;
            };

            const oFinishedCup = (s, champion) =>
                Boolean(s.cup) && s.cup.status === "FINISHED" &&
                s.cupEscrows.length === 4 &&
                s.cupEscrows.every((e) =>
                    e.status === "SETTLED" && e.released === e.amount) &&
                s.tplayers.filter((p) =>
                    p.status === "CHAMPION").length === 1 &&
                s.tplayers.some((p) => p.user_id === champion &&
                    p.status === "CHAMPION");

            const oCancelledCup = (s, n) =>
                Boolean(s.cup) && s.cup.status === "CANCELLED" &&
                s.cupEscrows.length === n &&
                s.cupEscrows.every((e) => e.status === "REFUNDED") &&
                s.tplayers.every((p) => p.status === "WITHDRAWN");

            const oBackdate = (cupId) => db.query(
                `UPDATE tournaments
                 SET registration_closes_at = NOW() - INTERVAL '1 hour'
                 WHERE id = $1`, [cupId]);

            const oSentinel = (tag) => {
                const error = new Error(`P1F-116 ${tag}: injected ` +
                    "test failure");
                error.code = "P1F116_INJECTED";
                return error;
            };

            const oCaseError = (id, caseStage, error) => {
                check(`${id}.ERR the ${id} case ran to completion ` +
                    `(failed at ${caseStage})`, false,
                    `${(error && error.code) || ""} ` +
                    `${error && error.message}`);
                if (oFatal) {
                    throw error;
                }
            };

            // ---- R-4: finalize() locks its whole set first, ascending ----
            //
            // Every prize recipient is also an escrow owner, so the
            // helper is handed duplicates; an attempt is kept only when
            // the two recipients do NOT sit together at either end of
            // the ascending order, i.e. recipients and the other owners
            // interleave and neither "recipients first" nor escrow-id
            // order could pass by accident.
            stage = "R-4";
            oClean(stage);

            {
                let caseStage = "fixture";

                try {

                    let fx = null;

                    for (let attempt = 1; !fx && attempt <= O_ATTEMPTS;
                        attempt += 1) {

                        const users = await oUsers(`r4a${attempt}u`, 4);
                        const cupId = await oCupWith(`R-4-${attempt}`, 4,
                            users);
                        const { champion, runnerUp } = await oDecide(cupId);

                        const sorted = [...users].sort();
                        const at = [sorted.indexOf(champion),
                            sorted.indexOf(runnerUp)].sort();
                        const escrowOf = await oEscrowOf(cupId);
                        const byEscrow = [...users].sort((a, b) =>
                            escrowOf.get(a) < escrowOf.get(b) ? -1 : 1);

                        if (oSame(at, [0, 1]) || oSame(at, [2, 3]) ||
                            oSame(byEscrow, sorted)) {
                            continue;
                        }

                        fx = { users, cupId, champion, runnerUp, sorted,
                            byEscrow, attempt };

                    }

                    if (!fx) {
                        throw new Error("no interleaved ordering in " +
                            `${O_ATTEMPTS} attempts`);
                    }

                    const scope = { users: fx.users, cupId: fx.cupId,
                        matchId: null };

                    const s0 = await oSnap(scope);

                    caseStage = "finalize";

                    const track = oTrack("r4");
                    const seq = [];
                    const base = oWalletHooks(track);

                    const hooks = {
                        after: async (text, values, result) => {
                            if (/^UPDATE wallets /.test(text)) {
                                seq.push(`W:${values[values.length - 1]}`);
                            }
                            if (O_WALLET_LOCK.test(text)) {
                                seq.push(`L:${values[0]}`);
                            }
                            await base.after(text, values, result);
                        }
                    };

                    const r = await TournamentService.finalize(fx.cupId,
                        { db: oTxDb(track, hooks) });

                    const s1 = await oSnap(scope);

                    const firstFour = track.walletLocks.slice(0, 4);
                    const firstWrite = seq.findIndex((e) =>
                        e.startsWith("W:"));

                    check("R-4.1 finalize() locked the complete wallet set " +
                        "FIRST: the first four wallet locks are the four " +
                        "entrants exactly once each, in ascending user_id " +
                        "order (not recipient order, not escrow order), " +
                        "and no wallet was written before the fourth; " +
                        "every later wallet lock re-locks a row already in " +
                        "that set",
                        oSame(firstFour, fx.sorted) &&
                        new Set(firstFour).size === 4 &&
                        firstWrite >= 4 &&
                        seq.slice(0, 4).every((e) => e.startsWith("L:")) &&
                        track.walletLocks.every((u) =>
                            fx.sorted.includes(u)) &&
                        !oSame(fx.sorted, fx.byEscrow),
                        JSON.stringify({ attempt: fx.attempt,
                            firstFour, sorted: fx.sorted,
                            byEscrow: fx.byEscrow,
                            recipients: [fx.champion, fx.runnerUp],
                            seq: seq.slice(0, 8) }));

                    const deltas = oPrizeDeltas(fx.users, fx.champion,
                        fx.runnerUp);

                    check("R-4.2 the payout is exact and paid once: " +
                        "champion +CHAMPION_PRIZE, runner-up " +
                        "+RUNNER_UP_PRIZE, every entrant's locked fee " +
                        "released, one TOURNAMENT_PRIZE row totalling " +
                        "the net pool, the cup FINISHED; money " +
                        "conserved (wallets + platform_fees); one " +
                        "client, one BEGIN, one COMMIT, no ROLLBACK",
                        Boolean(r) && r.success === true &&
                        r.alreadyFinalized === false &&
                        oExpectWallets(s0, s1, deltas) &&
                        oCensusMoved(s0, s1, new Map([["TOURNAMENT_PRIZE",
                            { n: 1, total: BigInt(NET_POOL) }]])) &&
                        s1.ledgerCount - s0.ledgerCount === 1 &&
                        oFinishedCup(s1, fx.champion) &&
                        oConserved(s0, s1, BigInt(PLATFORM_FEE), 1) &&
                        oCommitted(track) &&
                        oPoolsIdle() && !oOwnConnect(),
                        JSON.stringify({ r: r && { success: r.success,
                            alreadyFinalized: r.alreadyFinalized },
                            track: oTrackView(track) }));

                } catch (error) {
                    oCaseError("R-4", caseStage, error);
                }
            }

            // ---- R-5: two finalisations of cups sharing entrants ----
            stage = "R-5";
            oClean(stage);

            {
                let caseStage = "fixture";

                try {

                    const users = await oUsers("r5u", 4);
                    const cupA = await oCupWith("R-5-A", 4, users);
                    const cupB = await oCupWith("R-5-B", 4, users);
                    const prizeA = await oDecide(cupA);
                    const prizeB = await oDecide(cupB);
                    const smallest = [...users].sort()[0];

                    const scopeA = { users, cupId: cupA, matchId: null };
                    const scopeB = { users, cupId: cupB, matchId: null };

                    const a0 = await oSnap(scopeA);
                    const b0 = await oSnap(scopeB);

                    caseStage = "race";

                    const gate = oGate();
                    const fTrack = oTrack("f1");
                    const gTrack = oTrack("f2");
                    const fHooks = oWalletHooks(fTrack,
                        { gate, pauseUser: smallest });
                    const gHooks = oWalletHooks(gTrack);

                    const { report, outcomes } = await oSerialRace({
                        first: { track: fTrack, hooks: fHooks,
                            appPool: false,
                            start: () => TournamentService.finalize(cupA,
                                { db: oTxDb(fTrack, fHooks) }) },
                        second: { track: gTrack, hooks: gHooks,
                            appPool: false,
                            start: () => TournamentService.finalize(cupB,
                                { db: oTxDb(gTrack, gHooks) }) },
                        gate
                    });

                    const ok = (o) => Boolean(o) && o.ok === true &&
                        o.value.success === true &&
                        o.value.alreadyFinalized === false;

                    check("R-5.1 two finalisations of different cups with " +
                        "the same four entrants SERIALISE: F1 paused " +
                        "holding the smallest shared wallet, F2 was seen " +
                        "waiting on it before locking it, the reverse edge " +
                        "never appeared, and both committed - no 40P01, one " +
                        "BEGIN/COMMIT each, no ROLLBACK",
                        report.firstPaused === true &&
                        oSame(fTrack.locksAtPause, [smallest]) &&
                        report.edge === true &&
                        oSame(report.secondLocksAtEdge, []) &&
                        report.reverseSeen === false &&
                        report.bothDone === true &&
                        ok(outcomes.first) && ok(outcomes.second) &&
                        !fTrack.errors.includes("40P01") &&
                        !gTrack.errors.includes("40P01") &&
                        oCommitted(fTrack) && oCommitted(gTrack) &&
                        oPoolsIdle() && !oOwnConnect(),
                        JSON.stringify({ ...report,
                            codes: [oCode(outcomes.first),
                                oCode(outcomes.second)],
                            f1: oTrackView(fTrack),
                            f2: oTrackView(gTrack) }));

                    caseStage = "state";

                    const a1 = await oSnap(scopeA);
                    const b1 = await oSnap(scopeB);

                    const deltas = oSumDeltas(
                        oPrizeDeltas(users, prizeA.champion,
                            prizeA.runnerUp),
                        oPrizeDeltas(users, prizeB.champion,
                            prizeB.runnerUp));

                    check("R-5.2 exact ledger effects: each entrant's " +
                        "wallet moved by the sum of both cups' payouts and " +
                        "fee releases, exactly two TOURNAMENT_PRIZE rows " +
                        "totalling two net pools, both cups FINISHED " +
                        "with all escrows SETTLED, money conserved " +
                        "(wallets + platform_fees)",
                        oExpectWallets(a0, a1, deltas) &&
                        oCensusMoved(a0, a1, new Map([["TOURNAMENT_PRIZE",
                            { n: 2, total: 2n * BigInt(NET_POOL) }]])) &&
                        a1.ledgerCount - a0.ledgerCount === 2 &&
                        oFinishedCup(a1, prizeA.champion) &&
                        oFinishedCup(b1, prizeB.champion) &&
                        oConserved(a0, a1, 2n * BigInt(PLATFORM_FEE), 2) &&
                        oConserved(b0, b1, 2n * BigInt(PLATFORM_FEE), 2),
                        JSON.stringify({ a: a1.cup, b: b1.cup }));

                } catch (error) {
                    oCaseError("R-5", caseStage, error);
                }
            }

            // ---- R-6: two expiry cancellations of cups sharing entrants ----
            stage = "R-6";
            oClean(stage);

            {
                let caseStage = "fixture";

                try {

                    const users = await oUsers("r6u", 3);
                    const cupA = await oCupWith("R-6-A", 16, users);
                    const cupB = await oCupWith("R-6-B", 16, users);
                    await oBackdate(cupA);
                    await oBackdate(cupB);
                    const smallest = [...users].sort()[0];

                    const scopeA = { users, cupId: cupA, matchId: null };
                    const scopeB = { users, cupId: cupB, matchId: null };

                    const a0 = await oSnap(scopeA);
                    const b0 = await oSnap(scopeB);

                    caseStage = "race";

                    const gate = oGate();
                    const cTrack = oTrack("c1");
                    const dTrack = oTrack("c2");
                    const cHooks = oWalletHooks(cTrack,
                        { gate, pauseUser: smallest });
                    const dHooks = oWalletHooks(dTrack);

                    const { report, outcomes } = await oSerialRace({
                        first: { track: cTrack, hooks: cHooks,
                            appPool: false,
                            start: () => TournamentService.cancel(cupA, {
                                reason: O_EXPIRY_REASON,
                                db: oTxDb(cTrack, cHooks) }) },
                        second: { track: dTrack, hooks: dHooks,
                            appPool: false,
                            start: () => TournamentService.cancel(cupB, {
                                reason: O_EXPIRY_REASON,
                                db: oTxDb(dTrack, dHooks) }) },
                        gate
                    });

                    const ok = (o) => Boolean(o) && o.ok === true &&
                        o.value.success === true &&
                        o.value.alreadyCancelled === false &&
                        o.value.refundedPlayers === 3;

                    check("R-6.1 two expiry cancellations of cups with the " +
                        "same three entrants SERIALISE: C1 paused holding " +
                        "the smallest shared wallet, C2 was seen waiting on " +
                        "it before locking it, the reverse edge never " +
                        "appeared, and both committed - no 40P01, one " +
                        "BEGIN/COMMIT each, no ROLLBACK",
                        report.firstPaused === true &&
                        oSame(cTrack.locksAtPause, [smallest]) &&
                        report.edge === true &&
                        oSame(report.secondLocksAtEdge, []) &&
                        report.reverseSeen === false &&
                        report.bothDone === true &&
                        ok(outcomes.first) && ok(outcomes.second) &&
                        !cTrack.errors.includes("40P01") &&
                        !dTrack.errors.includes("40P01") &&
                        oCommitted(cTrack) && oCommitted(dTrack) &&
                        oPoolsIdle() && !oOwnConnect(),
                        JSON.stringify({ ...report,
                            codes: [oCode(outcomes.first),
                                oCode(outcomes.second)],
                            c1: oTrackView(cTrack),
                            c2: oTrackView(dTrack) }));

                    caseStage = "state";

                    const a1 = await oSnap(scopeA);
                    const b1 = await oSnap(scopeB);

                    const deltas = new Map(users.map((u) =>
                        [u, { a: 2n * O_FEE, l: -2n * O_FEE }]));

                    check("R-6.2 full refunds: every shared entrant got " +
                        "both fees back (+2F available, -2F locked), " +
                        "exactly six TOURNAMENT_REFUND rows totalling 6F, " +
                        "both cups CANCELLED with every escrow REFUNDED, " +
                        "money conserved",
                        oExpectWallets(a0, a1, deltas) &&
                        oCensusMoved(a0, a1, new Map([["TOURNAMENT_REFUND",
                            { n: 6, total: 6n * O_FEE }]])) &&
                        a1.ledgerCount - a0.ledgerCount === 6 &&
                        oCancelledCup(a1, 3) && oCancelledCup(b1, 3) &&
                        oConserved(a0, a1) && oConserved(b0, b1),
                        JSON.stringify({ a: a1.cup, b: b1.cup }));

                } catch (error) {
                    oCaseError("R-6", caseStage, error);
                }
            }

            // ---- R-7: a failure right after the first helper lock ----
            stage = "R-7";
            oClean(stage);

            {
                let caseStage = "fixture";

                try {

                    const users = await oUsers("r7u", 3);
                    const cupId = await oCupWith("R-7", 16, users);
                    await oBackdate(cupId);
                    const sorted = [...users].sort();

                    const scope = { users, cupId, matchId: null };
                    const s0 = await oSnap(scope);

                    caseStage = "failing cancel";

                    const sentinel = oSentinel("R-7");
                    const track = oTrack("r7");
                    const hooks = oWalletHooks(track, { failAfter: {
                        sentinel,
                        matches: (text) => O_WALLET_LOCK.test(text)
                    } });

                    let thrown = null;

                    try {
                        await TournamentService.cancel(cupId, {
                            reason: O_EXPIRY_REASON,
                            db: oTxDb(track, hooks) });
                        thrown = "RESOLVED";
                    } catch (error) {
                        thrown = error;
                    }

                    const s1 = await oSnap(scope);

                    check("R-7.1 the injected failure struck right after " +
                        "the FIRST wallet lock (the smallest entrant's, " +
                        "one row held) and reached the caller unchanged; " +
                        "the transaction issued exactly one ROLLBACK and no " +
                        "COMMIT and released its client once",
                        thrown === sentinel && track.failed === true &&
                        track.failedRowCount === 1 &&
                        oSame(track.walletLocks, [sorted[0]]) &&
                        track.connects === 1 && track.releases === 1 &&
                        track.begins === 1 && track.rollbacks === 1 &&
                        track.commits === 0,
                        JSON.stringify({ thrown: thrown === sentinel
                            ? "sentinel" : String(thrown && thrown.message),
                            track: oTrackView(track) }));

                    caseStage = "lock probe";

                    // Every row the failed transaction could have held is
                    // free: a fresh client takes them all with NOWAIT.
                    const probe = await db.connect();
                    let probeOk = false;
                    let probeError = null;

                    try {
                        await probe.query("BEGIN");
                        const w = await probe.query(
                            `SELECT user_id FROM wallets
                             WHERE user_id = ANY($1::uuid[])
                             FOR UPDATE NOWAIT`, [users]);
                        const t = await probe.query(
                            `SELECT id FROM tournaments WHERE id = $1
                             FOR UPDATE NOWAIT`, [cupId]);
                        const e = await probe.query(
                            `SELECT id FROM escrows WHERE tournament_id = $1
                             FOR UPDATE NOWAIT`, [cupId]);
                        probeOk = w.rows.length === 3 &&
                            t.rows.length === 1 && e.rows.length === 3;
                    } catch (error) {
                        probeError = (error && error.code) ||
                            (error && error.message);
                    } finally {
                        await probe.query("ROLLBACK").catch(() => {});
                        probe.release();
                    }

                    check("R-7.2 the rollback released every lock and " +
                        "mutated nothing: a fresh client takes all three " +
                        "wallets, the cup row and its escrows FOR UPDATE " +
                        "NOWAIT, and the whole snapshot equals the " +
                        "pre-call one (cup still REGISTRATION, escrows " +
                        "LOCKED, no ledger row)",
                        probeOk === true && probeError === null &&
                        oSame(s1, s0) && oPoolsIdle() && !oOwnConnect(),
                        JSON.stringify({ probeOk, probeError,
                            identical: oSame(s1, s0), cup: s1.cup }));

                    caseStage = "clean retry";

                    const r = await TournamentService.cancel(cupId, {
                        reason: O_EXPIRY_REASON, db });

                    const s2 = await oSnap(scope);

                    check("R-7.3 a clean retry cancels and refunds every " +
                        "entrant exactly once (+F available, -F locked, " +
                        "three TOURNAMENT_REFUND rows), money conserved",
                        Boolean(r) && r.success === true &&
                        r.alreadyCancelled === false &&
                        r.refundedPlayers === 3 &&
                        oExpectWallets(s0, s2, oRefundDeltas(users)) &&
                        oCensusMoved(s0, s2, new Map([["TOURNAMENT_REFUND",
                            { n: 3, total: 3n * O_FEE }]])) &&
                        s2.ledgerCount - s0.ledgerCount === 3 &&
                        oCancelledCup(s2, 3) && oConserved(s0, s2),
                        JSON.stringify({ r: r && { success: r.success,
                            alreadyCancelled: r.alreadyCancelled,
                            refundedPlayers: r.refundedPlayers } }));

                } catch (error) {
                    oCaseError("R-7", caseStage, error);
                }
            }

            // ---- R-8: a failure right after the first payout write ----
            stage = "R-8";
            oClean(stage);

            {
                let caseStage = "fixture";

                try {

                    const users = await oUsers("r8u", 4);
                    const cupId = await oCupWith("R-8", 4, users);
                    const { champion, runnerUp } = await oDecide(cupId);

                    const scope = { users, cupId, matchId: null };
                    const s0 = await oSnap(scope);

                    caseStage = "failing finalize";

                    // Step410/Step414: payout write also
                    // carries bonus_balance (own bonus returns
                    // to BONUS, never cash).
                    const PAYOUT_WRITE = "UPDATE wallets SET " +
                        "available_balance = $1, " +
                        "bonus_balance = $2, updated_at = NOW() " +
                        "WHERE user_id = $3";

                    const sentinel = oSentinel("R-8");
                    const track = oTrack("r8");
                    const hooks = oWalletHooks(track, { failAfter: {
                        sentinel,
                        matches: (text) => text === PAYOUT_WRITE
                    } });

                    let thrown = null;

                    try {
                        await TournamentService.finalize(cupId,
                            { db: oTxDb(track, hooks) });
                        thrown = "RESOLVED";
                    } catch (error) {
                        thrown = error;
                    }

                    const s1 = await oSnap(scope);

                    check("R-8.1 the injected failure struck right after " +
                        "the FIRST payout wallet write (one row updated, " +
                        "after all four wallets were locked) and the whole " +
                        "transaction rolled back: one ROLLBACK, no COMMIT, " +
                        "client released once, and the whole snapshot " +
                        "equals the pre-call one (cup unpaid, escrows " +
                        "LOCKED, no ledger row)",
                        thrown === sentinel && track.failed === true &&
                        track.failedRowCount === 1 &&
                        oSame(track.walletLocks.slice(0, 4),
                            [...users].sort()) &&
                        track.connects === 1 && track.releases === 1 &&
                        track.begins === 1 && track.rollbacks === 1 &&
                        track.commits === 0 &&
                        oSame(s1, s0) && oPoolsIdle() && !oOwnConnect(),
                        JSON.stringify({ thrown: thrown === sentinel
                            ? "sentinel" : String(thrown && thrown.message),
                            identical: oSame(s1, s0),
                            track: oTrackView(track) }));

                    caseStage = "clean retry";

                    const r = await TournamentService.finalize(cupId, { db });
                    const s2 = await oSnap(scope);

                    const deltas = oPrizeDeltas(users, champion, runnerUp);

                    check("R-8.2 a clean retry pays exactly once: champion " +
                        "prize (runner-up nothing), every fee released, " +
                        "one TOURNAMENT_PRIZE row totalling the net " +
                        "pool, the cup FINISHED, money conserved " +
                        "(wallets + platform_fees)",
                        Boolean(r) && r.success === true &&
                        r.alreadyFinalized === false &&
                        oExpectWallets(s0, s2, deltas) &&
                        oCensusMoved(s0, s2, new Map([["TOURNAMENT_PRIZE",
                            { n: 1, total: BigInt(NET_POOL) }]])) &&
                        s2.ledgerCount - s0.ledgerCount === 1 &&
                        oFinishedCup(s2, champion) &&
                        oConserved(s0, s2, BigInt(PLATFORM_FEE), 1),
                        JSON.stringify({ r: r && { success: r.success,
                            alreadyFinalized: r.alreadyFinalized } }));

                    caseStage = "repeat";

                    const again = await TournamentService.finalize(cupId,
                        { db });
                    const s3 = await oSnap(scope);

                    check("R-8.3 idempotent: a repeat answers " +
                        "alreadyFinalized, pays nobody, and the whole " +
                        "snapshot is unchanged",
                        Boolean(again) && again.success === true &&
                        again.alreadyFinalized === true &&
                        oSame(s3, s2) && oPoolsIdle() && !oOwnConnect(),
                        JSON.stringify({ again: again && {
                            success: again.success,
                            alreadyFinalized: again.alreadyFinalized },
                        unchanged: oSame(s3, s2) }));

                } catch (error) {
                    oCaseError("R-8", caseStage, error);
                }
            }

            // ---- O-C: REGRESSION (P1F-113) - the outsider is refused ----
            //
            // Formerly the [CURRENT DEFECT] characterization of P1F-111.
            // settleMatch()'s tournament branch now authorizes the
            // winner against the two seats it has locked, before any
            // write. So: the outsider is refused and NOTHING changes
            // (whole snapshot); the seat-2 player then settles the same
            // match normally, the seat-1 player takes the loss, the
            // bracket advances, and repeats are refused.
            stage = "O-C";
            oClean("O-C");

            let cStage = "fixture";

            try {

                const { cupId, entrants } = await oCup("O-C", 4, 4);

                const started = await TournamentService.start(
                    cupId, { db });

                if (!started || started.success !== true) {
                    throw new Error("O-C start failed: " +
                        JSON.stringify(started));
                }

                const semi = (await matchesOf(cupId))[0];
                const semiId = String(semi.id);
                const nodeId = semi.tournament_match_id;
                const seats = (await seatsOf(semiId)).map(String);
                const outsider = String(await makeUser("ocx"));

                if (seats.length !== 2 || seats[0] === seats[1] ||
                    seats.includes(outsider)) {
                    throw new Error("O-C fixture: the semi-final is not " +
                        "seated by two distinct non-outsider players");
                }

                // Seat 2 wins, so a settlement that silently took "the
                // first seat" would be caught.
                const loser = seats[0];
                const winner = seats[1];

                await startPlaying(semiId);

                const users = [...entrants, outsider];
                const scope = { users, cupId, matchId: semiId };

                const statOf = (snap, id) =>
                    snap.stats.find((r) => r.id === id) || null;

                const nodeOf = async () => {
                    const r = (await oRows(
                        "SELECT bracket FROM tournaments WHERE id = $1",
                        [cupId]))[0];
                    const b = r && typeof r.bracket === "string"
                        ? JSON.parse(r.bracket) : (r ? r.bracket : null);
                    return b
                        ? b.matches.find((m) => m.id === nodeId) || null
                        : null;
                };

                const outsiderSeat = (await oRows(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2`,
                    [semiId, outsider]))[0].n;

                const s0 = await oSnap(scope);

                cStage = "outsider settlement";

                let refused = null;

                try {
                    await MatchSettlementService.settleMatch(
                        semiId, outsider);
                    refused = "RESOLVED";
                } catch (error) {
                    refused = error && error.message;
                }

                const s1 = await oSnap(scope);

                check("O-C.1 the tournament branch of settleMatch() refuses " +
                    "a winner who holds no seat, with exactly \"Winner is " +
                    "not a participant in this match.\"",
                    refused === "Winner is not a participant in this match." &&
                    outsiderSeat === 0,
                    JSON.stringify({ refused, outsiderSeat }));

                check("O-C.2 the refusal wrote NOTHING - the whole snapshot " +
                    "equals the pre-call one: the semi-final is still " +
                    "PLAYING with no winner; both seated players', every " +
                    "entrant's and the outsider's rating, XP and win/loss " +
                    "record unchanged; seat XP fields, tournament, player " +
                    "statuses and bracket unchanged; wallets, cup escrows " +
                    "(still LOCKED) and every ledger row unchanged; money " +
                    "conserved",
                    oSame(s1, s0) &&
                    Boolean(s1.match) && s1.match.status === "PLAYING" &&
                    s1.match.winner_id === null &&
                    s1.match.finished === false &&
                    Boolean(s1.cup) && s1.cup.status === "IN_PROGRESS" &&
                    s1.cupEscrows.length === 4 &&
                    s1.cupEscrows.every((e) => e.status === "LOCKED" &&
                        e.released === "0") &&
                    s1.ledgerCount === s0.ledgerCount &&
                    oTotal(s1) === oTotal(s0) &&
                    s1.walletTotal === s0.walletTotal &&
                    oPoolsIdle(),
                    JSON.stringify({ match: s1.match, cup: s1.cup,
                        identical: oSame(s1, s0) }));

                cStage = "valid settlement";

                const settled = await MatchSettlementService.settleMatch(
                    semiId, winner);

                const s2 = await oSnap(scope);

                const delta = (id) => {
                    const a = statOf(s0, id);
                    const b = statOf(s2, id);
                    return a && b ? {
                        wins: b.wins - a.wins,
                        losses: b.losses - a.losses,
                        played: b.matches_played - a.matches_played
                    } : null;
                };

                const others = users.filter((u) =>
                    u !== winner && u !== loser);

                check("O-C.3 a SEATED winner still settles the same match " +
                    "normally: TOURNAMENT_ADVANCE, pot 0, FINISHED with the " +
                    "seat-2 winner; the winner gets one win, the OTHER seat " +
                    "(seat 1) gets the loss, and nobody else's record - the " +
                    "outsider's included - moves; no money moves at all",
                    Boolean(settled) && settled.success === true &&
                    settled.status === "TOURNAMENT_ADVANCE" &&
                    settled.totalPot === 0 &&
                    String(settled.winnerUserId) === winner &&
                    Boolean(s2.match) && s2.match.status === "FINISHED" &&
                    s2.match.winner_id === winner &&
                    oSame(delta(winner), { wins: 1, losses: 0, played: 1 }) &&
                    oSame(delta(loser), { wins: 0, losses: 1, played: 1 }) &&
                    others.every((u) =>
                        oSame(statOf(s2, u), statOf(s0, u))) &&
                    oSame(s2.wallets, s0.wallets) &&
                    oSame(s2.cupEscrows, s0.cupEscrows) &&
                    oSame(s2.ledger, s0.ledger) &&
                    oSame(s2.census, s0.census) &&
                    s2.ledgerCount === s0.ledgerCount &&
                    oTotal(s2) === oTotal(s0) &&
                    s2.walletTotal === s0.walletTotal,
                    JSON.stringify({ status: settled && settled.status,
                        match: s2.match, winner: delta(winner),
                        loser: delta(loser) }));

                cStage = "advancement";

                const advanced = await TournamentService.recordMatchResult(
                    semiId, { db });

                const node = await nodeOf();

                const s3 = await oSnap(scope);

                const statusOf = (snap, id) => {
                    const p = snap.tplayers.find((r) => r.user_id === id);
                    return p ? p.status : null;
                };

                check("O-C.4 the bracket advancement contract still holds: " +
                    "recordMatchResult advances the node once for the " +
                    "seated winner, eliminates exactly the seat-1 loser, " +
                    "opens no final yet (the other semi-final is unplayed) " +
                    "and leaves the cup IN_PROGRESS with its pool LOCKED",
                    Boolean(advanced) && advanced.success === true &&
                    advanced.alreadyAdvanced === false &&
                    String(advanced.winnerId) === winner &&
                    String(advanced.eliminatedId) === loser &&
                    Array.isArray(advanced.nextMatches) &&
                    advanced.nextMatches.length === 0 &&
                    advanced.tournamentComplete === false &&
                    Boolean(node) && node.resolved === true &&
                    String(node.winner) === winner &&
                    statusOf(s3, loser) === "ELIMINATED" &&
                    statusOf(s3, winner) === "PLAYING" &&
                    !s3.tplayers.some((p) => p.user_id === outsider) &&
                    Boolean(s3.cup) && s3.cup.status === "IN_PROGRESS" &&
                    s3.cupEscrows.every((e) => e.status === "LOCKED") &&
                    oSame(s3.wallets, s0.wallets) &&
                    s3.ledgerCount === s0.ledgerCount,
                    JSON.stringify({ advanced, node }));

                cStage = "repeats";

                const repeat = async (who) => {
                    try {
                        await MatchSettlementService.settleMatch(semiId, who);
                        return "RESOLVED";
                    } catch (error) {
                        return error && error.message;
                    }
                };

                const againWinner = await repeat(winner);
                const againOutsider = await repeat(outsider);

                const readvanced = await TournamentService
                    .recordMatchResult(semiId, { db });

                const s4 = await oSnap(scope);

                check("O-C.5 repeats change nothing: settling again - with " +
                    "the winner or the outsider - is refused by the FINISHED " +
                    "guard, recordMatchResult answers alreadyAdvanced, and " +
                    "the whole snapshot is unchanged; money conserved and " +
                    "both pools idle",
                    againWinner === oFinished(semiId) &&
                    againOutsider === oFinished(semiId) &&
                    Boolean(readvanced) && readvanced.success === true &&
                    readvanced.alreadyAdvanced === true &&
                    oSame(s4, s3) &&
                    oTotal(s4) === oTotal(s0) &&
                    s4.walletTotal === s0.walletTotal &&
                    oPoolsIdle() && !oOwnConnect(),
                    JSON.stringify({ againWinner, againOutsider,
                        readvanced }));

            } catch (error) {

                check(`O-C.ERR the O-C case ran to completion (failed at ` +
                    `${cStage})`, false,
                    `${(error && error.code) || ""} ` +
                    `${error && error.message}`);

            }

            stage = "done";

        } catch (error) {

            check(`O.ERR the O section ran to completion (failed at ` +
                `${stage})`, false,
                `${(error && error.code) || ""} ${error && error.message}`);

        }

        // ---- O-REL: nothing left behind ----
        check("O-REL both pools are idle after section O and " +
            "appPool.connect carries no own wrapper property",
            oPoolsIdle() && !oOwnConnect(),
            oPoolState());
    }

    // ========================================================
    section("P. one tournament player abandons - forfeit, advancement " +
        "and money isolation (I13 / I14)");
    // ========================================================
    //
    // P1F-133B. The UNCONTENDED form of the forfeit section J races
    // (I15-A / I15-B, which already force and prove the lock order -
    // not repeated here). The REAL MatchAbandonmentService reads
    // through the test pool and settles with its DEFAULT settleMatch,
    // the real MatchSettlementService on the redirected application
    // pool: nothing is stubbed or wrapped. Advancement is then driven
    // by the real recordMatchResult, as server.js's advanceTournament
    // does. Semi-final B is played through playMatch (real settlement
    // and real advancement), which is what opens the final.
    //
    // Money must not move at all: the forfeit settles a bracket match
    // (entry_fee 0, no match escrow), and the entry fees stay in the
    // cup's four LOCKED escrows. Ranking does change - a forfeit is a
    // result - and is asserted on its own.

    {
        const { default: MatchAbandonmentService, ABANDONMENT } =
            await import("../services/MatchAbandonmentService.js");

        const P_GRACE_MS = 60_000;
        const P_AVAILABLE = "48000000";
        const P_LOCKED = "2000000";
        const P_POOL = "8000000";
        const P_ENTRANTS_TOTAL = 200_000_000n;

        const pPoolsIdle = () =>
            appPool.waitingCount === 0 &&
            appPool.totalCount === appPool.idleCount &&
            db.waitingCount === 0 &&
            db.totalCount === db.idleCount;

        const pOwnConnect = () =>
            Object.prototype.hasOwnProperty.call(appPool, "connect");

        // Everything I13/I14 can observe, as text (BIGINT-safe).
        const pSnap = async ({ cupId, entrants, semiId }) => ({
            wallets: (await db.query(
                `SELECT user_id::text AS user_id,
                        available_balance::text AS available,
                        locked_balance::text AS locked
                 FROM wallets WHERE user_id = ANY($1::uuid[])
                 ORDER BY user_id::text`, [entrants])).rows,
            escrows: (await db.query(
                `SELECT id::text AS id, user_id::text AS user_id,
                        amount::text AS amount,
                        released_amount::text AS released, status,
                        match_id::text AS match_id
                 FROM escrows WHERE tournament_id = $1
                 ORDER BY id::text`, [cupId])).rows,
            ledger: (await db.query(
                `SELECT id::text AS id, user_id::text AS user_id, type,
                        amount::text AS amount,
                        reference_id::text AS reference_id,
                        balance_before::text AS before,
                        balance_after::text AS after
                 FROM wallet_transactions
                 WHERE user_id = ANY($1::uuid[])
                 ORDER BY id::text`, [entrants])).rows,
            census: (await db.query(
                `SELECT type, COUNT(*)::int AS n,
                        COALESCE(SUM(amount), 0)::text AS total
                 FROM wallet_transactions
                 GROUP BY type ORDER BY type`)).rows,
            ledgerCount: (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM wallet_transactions`)).rows[0].n,
            walletTotals: (await db.query(
                `SELECT COALESCE(SUM(available_balance), 0)::text AS available,
                        COALESCE(SUM(locked_balance), 0)::text AS locked,
                        COALESCE(SUM(available_balance + locked_balance),
                            0)::text AS total
                 FROM wallets`)).rows[0],
            cup: (await db.query(
                `SELECT status, prize_pool::text AS prize_pool
                 FROM tournaments WHERE id = $1`, [cupId])).rows[0] || null,
            bracket: (await db.query(
                `SELECT bracket::text AS bracket
                 FROM tournaments WHERE id = $1`, [cupId])).rows[0] || null,
            matches: (await db.query(
                `SELECT id::text AS id, tournament_match_id, status,
                        winner_id::text AS winner_id,
                        entry_fee::text AS entry_fee
                 FROM matches WHERE tournament_id = $1
                 ORDER BY tournament_match_id`, [cupId])).rows,
            semiEscrows: Number((await db.query(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE match_id = $1`, [semiId])).rows[0].n),
            bracketMatchEscrows: Number((await db.query(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE match_id IN (
                     SELECT id FROM matches WHERE tournament_id = $1)`,
                [cupId])).rows[0].n),
            stats: (await db.query(
                `SELECT id::text AS id, wins, losses, matches_played
                 FROM users WHERE id = ANY($1::uuid[])
                 ORDER BY id::text`, [entrants])).rows
        });

        const pMoney = (s) => JSON.stringify({
            wallets: s.wallets, escrows: s.escrows, ledger: s.ledger,
            census: s.census, ledgerCount: s.ledgerCount,
            walletTotals: s.walletTotals, cup: s.cup,
            semiEscrows: s.semiEscrows,
            bracketMatchEscrows: s.bracketMatchEscrows
        });

        const pSameMoney = (a, b) => pMoney(a) === pMoney(b);

        const pSameAll = (a, b) => JSON.stringify(a) === JSON.stringify(b);

        const pEntrantsTotal = (s) => s.wallets.reduce((sum, w) =>
            sum + BigInt(w.available) + BigInt(w.locked), 0n);

        const pUntouchedMoney = (s) =>
            s.wallets.length === 4 &&
            s.wallets.every((w) =>
                w.available === P_AVAILABLE && w.locked === P_LOCKED) &&
            s.escrows.length === 4 &&
            s.escrows.every((e) => e.status === "LOCKED" &&
                e.released === "0" && e.amount === P_LOCKED &&
                e.match_id === null) &&
            s.semiEscrows === 0 && s.bracketMatchEscrows === 0 &&
            Boolean(s.cup) && s.cup.status === "IN_PROGRESS" &&
            s.cup.prize_pool === P_POOL &&
            pEntrantsTotal(s) === P_ENTRANTS_TOTAL;

        const pStatus = async (cupId, userId) => (await db.query(
            `SELECT status FROM tournament_players
             WHERE tournament_id = $1 AND user_id = $2`,
            [cupId, userId])).rows[0]?.status ?? null;

        const pBracket = (s) => s.bracket && s.bracket.bracket
            ? JSON.parse(s.bracket.bracket) : null;

        let pStage = "fixture";

        try {

            // ---- a real started 4-player cup ----
            const cupP = await TournamentService.create({
                name: `P Abandon Cup ${Date.now()}`,
                entryFeeUnits: ENTRY_FEE,
                maxPlayers: 4
            });

            const entrants = [];

            for (let i = 0; i < 4; i += 1) {
                const id = String(await makeUser(`pab${i + 1}`));
                entrants.push(id);
                const r = await TournamentService.register(cupP.id, id);
                if (!r || r.success !== true) {
                    throw new Error("P registration refused: " +
                        JSON.stringify(r));
                }
            }

            const startedP = await TournamentService.start(cupP.id);

            if (!startedP || startedP.success !== true) {
                throw new Error("P start failed: " +
                    JSON.stringify(startedP));
            }

            const semis = await matchesOf(cupP.id);

            if (semis.length !== 2) {
                throw new Error(`P expected 2 semi-finals, found ${semis.length}`);
            }

            const [semiA, semiB] = semis;
            const seatsA = (await seatsOf(semiA.id)).map(String);
            const seatsB = (await seatsOf(semiB.id)).map(String);

            if (seatsA.length !== 2 || seatsB.length !== 2) {
                throw new Error("P a semi-final is not seated by two");
            }

            const leaver = seatsA[0];
            const stayer = seatsA[1];

            // Semi-final A is live; the leaver left an hour ago.
            await startPlaying(semiA.id);

            const backdated = await db.query(
                `UPDATE match_players
                 SET left_at = NOW() - INTERVAL '1 hour'
                 WHERE match_id = $1 AND user_id = $2`,
                [semiA.id, leaver]);

            if (backdated.rowCount !== 1) {
                throw new Error("P left_at backdate hit " +
                    `${backdated.rowCount} rows`);
            }

            const spyCalls = [];

            const abandonment = new MatchAbandonmentService({
                db,
                poolGames: new Map(),
                graceMs: P_GRACE_MS,
                onMatchSettled: (m, w, o) => spyCalls.push({
                    matchId: String(m), winnerId: String(w),
                    status: o && o.status })
            });

            const scope = { cupId: cupP.id, entrants, semiId: semiA.id };
            const s0 = await pSnap(scope);

            check("P0 baseline: semi-final A PLAYING with the leaver's " +
                "left_at an hour old and the stayer present; every entrant " +
                "48000000 available / 2000000 locked; four LOCKED cup " +
                "escrows of 2000000, nothing released, no match id; the cup " +
                "IN_PROGRESS with an 8000000 pool; no escrow on any bracket " +
                "match",
                (await one(`SELECT status FROM matches WHERE id = $1`,
                    [semiA.id])).status === "PLAYING" &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at < NOW() -
                         ($3::bigint * INTERVAL '1 millisecond')`,
                    [semiA.id, leaver, P_GRACE_MS]) === 1 &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE match_id = $1 AND user_id = $2
                     AND left_at IS NULL`,
                    [semiA.id, stayer]) === 1 &&
                pUntouchedMoney(s0),
                JSON.stringify({ wallets: s0.wallets, escrows: s0.escrows,
                    cup: s0.cup }));

            // ---- I13: the uncontended forfeit ----
            pStage = "forfeit";

            const out = await abandonment.reconcileMatch(semiA.id);

            const rowA = await one(
                `SELECT status, winner_id::text AS winner_id
                 FROM matches WHERE id = $1`, [semiA.id]);

            check("P1 (I13) the uncontended abandonment settles semi-final " +
                "A for the stayer through the REAL settlement: SETTLED, " +
                "winner the stayer, loser the leaver, outcome " +
                "TOURNAMENT_ADVANCE with a zero pot, the callback exactly " +
                "once, and the match FINISHED with the stayer as winner",
                Boolean(out) && out.reason === ABANDONMENT.SETTLED &&
                String(out.winnerId) === stayer &&
                String(out.loserId) === leaver &&
                Boolean(out.outcome) &&
                out.outcome.status === "TOURNAMENT_ADVANCE" &&
                out.outcome.totalPot === 0 &&
                spyCalls.length === 1 &&
                spyCalls[0].matchId === String(semiA.id) &&
                spyCalls[0].winnerId === stayer &&
                spyCalls[0].status === "TOURNAMENT_ADVANCE" &&
                Boolean(rowA) && rowA.status === "FINISHED" &&
                rowA.winner_id === stayer,
                JSON.stringify({ out, spyCalls, rowA }));

            const s1 = await pSnap(scope);

            check("P2 (I14) the forfeit moved no money: every entrant " +
                "still 48000000 / 2000000; the same four LOCKED cup escrows " +
                "with nothing released; no escrow on semi-final A; entrant " +
                "ledger rows, the database-wide ledger census by type and " +
                "the total row count unchanged (no MATCH_WIN, MATCH_LOSS, " +
                "TOURNAMENT_PRIZE or TOURNAMENT_REFUND); no ledger row " +
                "references the match; the all-wallet totals and the cup's " +
                "IN_PROGRESS status and 8000000 pool unchanged",
                pSameMoney(s0, s1) && pUntouchedMoney(s1) &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM wallet_transactions
                     WHERE reference_id = $1`, [semiA.id]) === 0,
                JSON.stringify({ before: JSON.parse(pMoney(s0)),
                    after: JSON.parse(pMoney(s1)) }));

            const statOf = (s, id) => s.stats.find((r) => r.id === id);
            const statDelta = (a, b, id) => {
                const x = statOf(a, id);
                const y = statOf(b, id);
                return x && y ? {
                    wins: Number(y.wins) - Number(x.wins),
                    losses: Number(y.losses) - Number(x.losses),
                    played: Number(y.matches_played) -
                        Number(x.matches_played)
                } : null;
            };
            const others = entrants.filter(
                (u) => u !== stayer && u !== leaver);

            check("P3 ranking moves as a result does: the stayer wins +1 " +
                "and matches_played +1, the leaver losses +1 and " +
                "matches_played +1, the two other entrants unchanged",
                JSON.stringify(statDelta(s0, s1, stayer)) ===
                    JSON.stringify({ wins: 1, losses: 0, played: 1 }) &&
                JSON.stringify(statDelta(s0, s1, leaver)) ===
                    JSON.stringify({ wins: 0, losses: 1, played: 1 }) &&
                others.every((u) => JSON.stringify(statOf(s1, u)) ===
                    JSON.stringify(statOf(s0, u))),
                JSON.stringify({ stayer: statDelta(s0, s1, stayer),
                    leaver: statDelta(s0, s1, leaver) }));

            // ---- I13: the real advancement ----
            pStage = "advancement";

            const adv = await TournamentService.recordMatchResult(semiA.id);
            const rowsAfterAdv = await matchesOf(cupP.id);
            const s2 = await pSnap(scope);
            const bracketA = pBracket(s2);
            const nodeA = bracketA ? bracketA.matches.find(
                (m) => m.id === semiA.tournament_match_id) : null;
            const finalNode = bracketA ? bracketA.matches.find(
                (m) => m.nextMatchId === null) : null;

            check("P4 (I13) the real advancement runs once for the forfeit: " +
                "winner the stayer, eliminated the leaver, and no " +
                "next-round match is opened while semi-final B is " +
                "unresolved - still exactly two match rows",
                Boolean(adv) && adv.success === true &&
                adv.alreadyAdvanced === false &&
                String(adv.winnerId) === stayer &&
                String(adv.eliminatedId) === leaver &&
                Array.isArray(adv.nextMatches) &&
                adv.nextMatches.length === 0 &&
                adv.tournamentComplete !== true &&
                rowsAfterAdv.length === 2,
                JSON.stringify(adv));

            check("P5 (I13) the bracket: semi-final A resolved for the " +
                "stayer; the final unresolved and holding only the stayer; " +
                "no champion; the leaver ELIMINATED, the stayer and both " +
                "semi-final B players still PLAYING",
                Boolean(nodeA) && nodeA.resolved === true &&
                String(nodeA.winner) === stayer &&
                Boolean(finalNode) && finalNode.resolved === false &&
                [finalNode.playerA, finalNode.playerB]
                    .filter((p) => p !== null && p !== undefined)
                    .map(String).join() === stayer &&
                (bracketA.championId === null ||
                    bracketA.championId === undefined) &&
                await pStatus(cupP.id, leaver) === "ELIMINATED" &&
                await pStatus(cupP.id, stayer) === "PLAYING" &&
                await pStatus(cupP.id, seatsB[0]) === "PLAYING" &&
                await pStatus(cupP.id, seatsB[1]) === "PLAYING",
                JSON.stringify({ nodeA, finalNode }));

            check("P6 (I14) advancement moved no money either: wallets, " +
                "escrows, ledger, census, totals, cup and pool identical to " +
                "the state before the forfeit",
                pSameMoney(s0, s2) && pUntouchedMoney(s2),
                JSON.stringify(JSON.parse(pMoney(s2))));

            // ---- semi-final B: the sibling resolves, the final opens ----
            pStage = "semi-final B";

            const playedB = await playMatch(semiB.id, seatsB[0]);
            const rowsAfterB = await matchesOf(cupP.id);
            const finals = finalNode ? rowsAfterB.filter(
                (m) => m.tournament_match_id === finalNode.id) : [];
            const finalSeats = finals.length === 1
                ? (await seatsOf(finals[0].id)).map(String).sort() : null;
            const finalEscrows = finals.length === 1
                ? await num(
                    `SELECT COUNT(*)::int AS n FROM escrows
                     WHERE match_id = $1`, [finals[0].id]) : null;

            check("P7 (I13) semi-final B resolves through the real " +
                "settlement and advancement, and only then is the final " +
                "opened - exactly once: WAITING, entry_fee 0, no escrow, " +
                "seated by the stayer and semi-final B's winner",
                Boolean(playedB.settled) &&
                playedB.settled.status === "TOURNAMENT_ADVANCE" &&
                Boolean(playedB.advanced) &&
                playedB.advanced.success === true &&
                playedB.advanced.alreadyAdvanced === false &&
                Array.isArray(playedB.advanced.nextMatches) &&
                playedB.advanced.nextMatches.length === 1 &&
                rowsAfterB.length === 3 && finals.length === 1 &&
                finals[0].status === "WAITING" &&
                Number(finals[0].entry_fee) === 0 &&
                finalEscrows === 0 &&
                JSON.stringify(finalSeats) ===
                    JSON.stringify([stayer, seatsB[0]].sort()),
                JSON.stringify({ playedB, rowsAfterB, finalSeats }));

            const s3 = await pSnap(scope);

            check("P8 (I14) with the final open, money is still exactly as " +
                "before the forfeit: the four cup escrows LOCKED and " +
                "unreleased, every entrant 48000000 / 2000000, no bracket " +
                "match escrow, the ledger census, row count and all-wallet " +
                "totals unchanged",
                pSameMoney(s0, s3) && pUntouchedMoney(s3),
                JSON.stringify(JSON.parse(pMoney(s3))));

            // ---- idempotency ----
            pStage = "repeats";

            const reAbandon = await abandonment.reconcileMatch(semiA.id);

            let reSettle = null;

            try {
                await MatchSettlementService.settleMatch(semiA.id, stayer);
                reSettle = "RESOLVED";
            } catch (error) {
                reSettle = error && error.message;
            }

            const reAdvance = await TournamentService.recordMatchResult(
                semiA.id);

            const s4 = await pSnap(scope);

            check("P9 repeats change nothing: the abandonment reports " +
                "ALREADY_SETTLED with the callback still at one; settleMatch " +
                "is refused by the FINISHED guard; recordMatchResult answers " +
                "alreadyAdvanced; wallets, escrows, ledger, census, ranking, " +
                "bracket and match rows all identical",
                Boolean(reAbandon) &&
                reAbandon.reason === ABANDONMENT.ALREADY_SETTLED &&
                spyCalls.length === 1 &&
                reSettle === `Match ${semiA.id} is already FINISHED; ` +
                    "refusing to settle it twice." &&
                Boolean(reAdvance) && reAdvance.success === true &&
                reAdvance.alreadyAdvanced === true &&
                pSameAll(s3, s4),
                JSON.stringify({ reAbandon, reSettle, reAdvance }));

            pStage = "done";

        } catch (error) {

            check(`P.ERR the P section ran to completion (failed at ` +
                `${pStage})`, false,
                `${(error && error.code) || ""} ${error && error.message}`);

        }

        // ---- P-REL: nothing left behind ----
        check("P-REL both pools are idle after section P and " +
            "appPool.connect carries no own wrapper property",
            pPoolsIdle() && !pOwnConnect(),
            `app=${appPool.waitingCount}/${appPool.totalCount}/` +
            `${appPool.idleCount} test=${db.waitingCount}/` +
            `${db.totalCount}/${db.idleCount} ownConnect=${pOwnConnect()}`);
    }

} finally {

    if (db) {
        await db.end().catch(() => {});
    }

    if (appPool) {
        await appPool.end().catch(() => {});
    }

    await cleanupScratchDatabase(scratch);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
