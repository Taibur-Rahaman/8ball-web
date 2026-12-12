// ============================================================
// AUTOMATIC TOURNAMENT START - REAL POSTGRESQL
// ============================================================
//
// A tournament that fills up must seed its own bracket, exactly
// once, without disturbing a single figure the registrations
// collected.
//
// ---- WHY THIS IS A DATABASE TEST ----
// "Exactly once under concurrency" is not a property of source
// text. Two registrations arriving together either produce one
// bracket or two, and only a real database with real row locks
// can answer that. The structural half lives in
// TournamentApiSecurityTest; this is the half that executes.
//
// ---- WHAT IT MUST NOT BREAK ----
// Automatic start touches the money path at exactly one point:
// it happens immediately after a registration commits. So every
// assertion 6F made about that money is re-checked here AFTER
// the bracket exists - the fees, the escrows, the locked
// balances and the zero-fee bracket matches.
//
// ---- DATABASE SAFETY ----
// Disposable scratch database, redirected before any service is
// imported, dropped in `finally`. Never the configured one.
//
// Run: node server/tests/TournamentAutoStartTest.js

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

const ENTRY_FEE = 2_000_000;
const START_BALANCE = 50_000_000;

console.log("\nAUTOMATIC TOURNAMENT START\n");

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  No automatic-start assertion ran. Exactly-once under\n" +
        "  concurrency is NOT verified by this run.\n");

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

    redirectProcessToScratch(scratch);

    // CP222. The eligibility boundary now guards every real-money
    // action and the production policy refuses every account. This
    // suite exercises the ACCEPTANCE paths, so it installs an
    // approved policy for its own process only - see
    // support/compliancePolicy.js.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    const TournamentService =
        (await import("../services/TournamentService.js")).default;

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("0 the services are on the scratch database",
        here.rows[0].db === scratch &&
        here.rows[0].db !== productionName,
        here.rows[0].db);

    // --------------------------------------------------------
    // fixtures
    // --------------------------------------------------------

    let seq = 0;

    async function makeUser(label) {

        seq += 1;

        const tag = `as_${label}_${seq}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const id = created.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, START_BALANCE]);

        return id;

    }

    const num = async (sql, params) =>
        Number((await db.query(sql, params)).rows[0].n);

    const wallet = async (userId) => {

        const row = (await db.query(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`,
            [userId])).rows[0];

        return {
            available: Number(row.available_balance),
            locked: Number(row.locked_balance)
        };

    };

    /**
     * The production integration point, transcribed.
     *
     * The route registers, and IF the tournament came back FULL
     * it starts it. Reproduced here rather than importing the
     * router because the router is an Express object that would
     * need a live HTTP server; the ORDER is what matters and the
     * order is asserted structurally in TournamentApiSecurityTest.
     */
    async function registerThroughRoute(tournamentId, userId) {

        const outcome = await TournamentService.register(
            tournamentId, userId);

        if (!outcome.success) {
            return { outcome, started: null };
        }

        let started = null;

        if (outcome.tournament &&
            outcome.tournament.status === "FULL") {

            started = await TournamentService.start(tournamentId);

        }

        return { outcome, started };

    }

    const bracketOf = async (id) => (await db.query(
        `SELECT bracket FROM tournaments WHERE id = $1`,
        [id])).rows[0].bracket;

    // ========================================================
    section("A. filling a tournament starts it");
    // ========================================================

    const cup = await TournamentService.create({
        name: "Auto Cup",
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: 4
    });

    const players = [];

    for (let i = 0; i < 4; i += 1) {
        players.push(await makeUser(`p${i + 1}`));
    }

    const results = [];

    for (let i = 0; i < 4; i += 1) {

        results.push(
            await registerThroughRoute(cup.id, players[i]));

        const state =
            await TournamentService.getTournament(cup.id);

        if (i < 3) {

            check(`A1.${i + 1} still open after ${i + 1} player(s)`,
                state.status === "REGISTRATION", state.status);

            check(`A2.${i + 1} no bracket exists yet`,
                (await bracketOf(cup.id)) === null);

        }

    }

    const afterFull = await TournamentService.getTournament(cup.id);

    check("A3 the tournament went FULL -> IN_PROGRESS by itself",
        afterFull.status === "IN_PROGRESS", afterFull.status);

    check("A4 the fourth registration is the one that started it",
        Boolean(results[3].started) &&
        results[3].started.success === true &&
        results[3].started.alreadyStarted === false);

    check("A5 no earlier registration started anything",
        results.slice(0, 3).every((r) => r.started === null));

    check("A6 a bracket now exists",
        (await bracketOf(cup.id)) !== null);

    check("A7 exactly two semi-finals were created",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id = $1`, [cup.id]) === 2);

    check("A8 exactly ONE bracket node per match",
        await num(
            `SELECT COUNT(DISTINCT tournament_match_id)::int AS n
             FROM matches WHERE tournament_id = $1`,
            [cup.id]) === 2);

    check("A9 no duplicate bracket node exists",
        await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT tournament_match_id
                 FROM matches WHERE tournament_id = $1
                 GROUP BY tournament_match_id HAVING COUNT(*) > 1
             ) AS dupes`, [cup.id]) === 0);

    check("A10 all four players are seated, each once",
        await num(
            `SELECT COUNT(DISTINCT user_id)::int AS n
             FROM match_players WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [cup.id]) === 4);

    // ========================================================
    section("B. the money is exactly as registration left it");
    // ========================================================

    check("B1 every player paid exactly one entry fee",
        (await Promise.all(players.map(
            (id) => wallet(id)))).every(
            (w) => w.available === START_BALANCE - ENTRY_FEE));

    check("B2 every entry fee is still locked",
        (await Promise.all(players.map(
            (id) => wallet(id)))).every(
            (w) => w.locked === ENTRY_FEE));

    check("B3 exactly four tournament escrows exist",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1`, [cup.id]) === 4);

    check("B4 every one is still LOCKED and unreleased",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1
             AND (status <> 'LOCKED' OR released_amount <> 0)`,
            [cup.id]) === 0);

    check("B5 the pool is four entry fees",
        afterFull.prizePoolUnits === ENTRY_FEE * 4,
        String(afterFull.prizePoolUnits));

    check("B6 exactly four entry ledger rows exist",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_ENTRY' AND reference_id = $1`,
            [cup.id]) === 4);

    check("B7 nobody was charged twice",
        await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT user_id FROM wallet_transactions
                 WHERE type = 'TOURNAMENT_ENTRY'
                 AND reference_id = $1
                 GROUP BY user_id HAVING COUNT(*) > 1
             ) AS doubled`, [cup.id]) === 0);

    check("B8 EVERY bracket match has entry_fee = 0",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id = $1 AND entry_fee <> 0`,
            [cup.id]) === 0);

    check("B9 NO bracket match holds an escrow",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [cup.id]) === 0);

    check("B10 no MATCH_ENTRY was charged for a bracket match",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'MATCH_ENTRY' AND reference_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [cup.id]) === 0);

    // ========================================================
    section("C. a repeated start attempt changes nothing");
    // ========================================================

    const repeat = await TournamentService.start(cup.id);

    check("C1 a second start is idempotent",
        repeat.success === true && repeat.alreadyStarted === true);

    check("C2 and created no extra match",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id = $1`, [cup.id]) === 2);

    check("C3 and no extra match_players row",
        await num(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [cup.id]) === 4);

    check("C4 and charged nobody again",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_ENTRY' AND reference_id = $1`,
            [cup.id]) === 4);

    check("C5 and created no extra escrow",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1`, [cup.id]) === 4);

    const fifth = await makeUser("late");

    const late = await registerThroughRoute(cup.id, fifth);

    check("C6 registration into a running tournament is refused",
        late.outcome.success === false, String(late.outcome.reason));

    check("C7 and the latecomer was not charged",
        (await wallet(fifth)).available === START_BALANCE);

    check("C8 and no bracket was disturbed",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id = $1`, [cup.id]) === 2);

    // ========================================================
    section("D. concurrent final registrations start once");
    // ========================================================

    // Three seats taken, two players racing for the last one.
    // Exactly one gets in, the tournament fills, and exactly one
    // bracket must come out of it.
    const raceCup = await TournamentService.create({
        name: "Race Start Cup",
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: 4
    });

    const seated = [];

    for (let i = 0; i < 3; i += 1) {
        seated.push(await makeUser(`r${i + 1}`));
        await registerThroughRoute(raceCup.id, seated[i]);
    }

    check("D1 three seats are taken and nothing has started",
        (await TournamentService.getTournament(raceCup.id))
            .status === "REGISTRATION" &&
        (await bracketOf(raceCup.id)) === null);

    const racerA = await makeUser("raceA");
    const racerB = await makeUser("raceB");

    const [outA, outB] = await Promise.all([
        registerThroughRoute(raceCup.id, racerA),
        registerThroughRoute(raceCup.id, racerB)
    ]);

    const admitted = [outA, outB].filter(
        (r) => r.outcome.success);

    check("D2 exactly one racer was admitted",
        admitted.length === 1,
        `${outA.outcome.success} / ${outB.outcome.success}`);

    check("D3 the refused racer was not charged",
        (await wallet(
            outA.outcome.success ? racerB : racerA)).available ===
        START_BALANCE);

    check("D4 the refused racer holds no escrow",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND user_id = $2`,
            [raceCup.id,
                outA.outcome.success ? racerB : racerA]) === 0);

    check("D5 the tournament is IN_PROGRESS",
        (await TournamentService.getTournament(raceCup.id))
            .status === "IN_PROGRESS");

    check("D6 EXACTLY ONE bracket was created",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id = $1`, [raceCup.id]) === 2,
        "two semi-finals, not four");

    check("D7 no duplicate bracket node exists",
        await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT tournament_match_id
                 FROM matches WHERE tournament_id = $1
                 GROUP BY tournament_match_id HAVING COUNT(*) > 1
             ) AS dupes`, [raceCup.id]) === 0);

    check("D8 exactly four players are seated",
        await num(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [raceCup.id]) === 4);

    check("D9 exactly four entry fees were collected",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'TOURNAMENT_ENTRY' AND reference_id = $1`,
            [raceCup.id]) === 4);

    check("D10 the pool is exactly four entry fees",
        await num(
            `SELECT COALESCE(SUM(amount), 0)::bigint AS n
             FROM escrows WHERE tournament_id = $1`,
            [raceCup.id]) === ENTRY_FEE * 4);

    check("D11 every bracket match is still free",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id = $1 AND entry_fee <> 0`,
            [raceCup.id]) === 0);

    check("D12 no bracket match holds an escrow",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [raceCup.id]) === 0);

    // ========================================================
    section("E. two concurrent starts on the same full cup");
    // ========================================================

    // The harsher case: the tournament is already FULL and two
    // callers try to seed it at the same instant. Only the
    // database can arbitrate this.
    const twinCup = await TournamentService.create({
        name: "Twin Start Cup",
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: 4
    });

    const twins = [];

    for (let i = 0; i < 4; i += 1) {
        twins.push(await makeUser(`t${i + 1}`));

        // Registered through the SERVICE, so the auto-start hook
        // does not fire and the tournament is left sitting at
        // FULL - the state this section needs.
        await TournamentService.register(twinCup.id, twins[i]);
    }

    check("E1 the twin cup is FULL and unseeded",
        (await TournamentService.getTournament(twinCup.id))
            .status === "FULL" &&
        (await bracketOf(twinCup.id)) === null);

    const [startA, startB] = await Promise.all([
        TournamentService.start(twinCup.id),
        TournamentService.start(twinCup.id)
    ]);

    const seededNow = [startA, startB].filter(
        (r) => r.success && r.alreadyStarted === false);

    check("E2 exactly one caller seeded the bracket",
        seededNow.length === 1,
        `${startA.alreadyStarted} / ${startB.alreadyStarted}`);

    check("E3 the other observed the started state safely",
        [startA, startB].every((r) => r.success === true),
        JSON.stringify([startA.reason, startB.reason]));

    check("E4 exactly two matches exist",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id = $1`, [twinCup.id]) === 2);

    check("E5 no duplicate bracket node",
        await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT tournament_match_id
                 FROM matches WHERE tournament_id = $1
                 GROUP BY tournament_match_id HAVING COUNT(*) > 1
             ) AS dupes`, [twinCup.id]) === 0);

    check("E6 exactly four seats",
        await num(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [twinCup.id]) === 4);

    check("E7 the money is untouched by the race",
        (await Promise.all(twins.map((id) => wallet(id))))
            .every((w) =>
                w.available === START_BALANCE - ENTRY_FEE &&
                w.locked === ENTRY_FEE));

    check("E8 exactly four escrows, all LOCKED",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND status = 'LOCKED'`,
            [twinCup.id]) === 4);

    // ========================================================
    section("F. a failed start strands nothing");
    // ========================================================

    // A tournament that is FULL but cannot start must keep every
    // entry fee recoverable. Simulated by asking an unstartable
    // tournament to start.
    const stuckCup = await TournamentService.create({
        name: "Stuck Cup",
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: 4
    });

    const stuck = await makeUser("stuck");

    await TournamentService.register(stuckCup.id, stuck);

    const cannotStart =
        await TournamentService.start(stuckCup.id);

    check("F1 an unfilled tournament refuses to start",
        cannotStart.success === false &&
        cannotStart.reason === "NOT_STARTABLE",
        String(cannotStart.reason));

    check("F2 no bracket was created",
        (await bracketOf(stuckCup.id)) === null);

    check("F3 no match was created",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id = $1`, [stuckCup.id]) === 0);

    check("F4 the registration survived intact",
        (await wallet(stuck)).available ===
        START_BALANCE - ENTRY_FEE &&
        (await wallet(stuck)).locked === ENTRY_FEE);

    check("F5 the escrow is still LOCKED and recoverable",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND status = 'LOCKED'`,
            [stuckCup.id]) === 1);

    // ...and recoverable means recoverable.
    const rescued = await TournamentService.cancel(stuckCup.id);

    check("F6 it can still be cancelled",
        rescued.success === true &&
        rescued.refundedUnits === ENTRY_FEE);

    check("F7 and the money came back in full",
        (await wallet(stuck)).available === START_BALANCE &&
        (await wallet(stuck)).locked === 0);

    // ========================================================
    section("G. global conservation");
    // ========================================================

    const everyone = [
        ...players, ...seated, ...twins,
        racerA, racerB, fifth, stuck
    ];

    const totalAvailable = await num(
        `SELECT COALESCE(SUM(available_balance), 0)::bigint AS n
         FROM wallets WHERE user_id = ANY($1)`, [everyone]);

    const totalLocked = await num(
        `SELECT COALESCE(SUM(locked_balance), 0)::bigint AS n
         FROM wallets WHERE user_id = ANY($1)`, [everyone]);

    check("G1 no money was created or destroyed",
        totalAvailable + totalLocked ===
        START_BALANCE * everyone.length,
        `${totalAvailable} + ${totalLocked} vs ` +
        `${START_BALANCE * everyone.length}`);

    check("G2 the locked total is exactly the entered fees",
        totalLocked === ENTRY_FEE * 12,
        `${totalLocked} - 4 Auto + 4 Race + 4 Twin`);

    check("G3 no tournament match anywhere holds an escrow",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE match_id IN (
                 SELECT id FROM matches
                 WHERE tournament_id IS NOT NULL)`, []) === 0);

    check("G4 no tournament match anywhere charges a fee",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches
             WHERE tournament_id IS NOT NULL AND entry_fee <> 0`,
            []) === 0);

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
