// ============================================================
// AFFILIATE EVENT HOOKS - TOURNAMENT + CHALLENGE, REAL POSTGRES
// (2026-12-15, Wave 6: hook completion)
// ============================================================
//
// Wave 1 hooked signup / 1v1 settlement / deposit. This suite
// covers the pooled pots Wave 1 left unhooked:
//
//   1. Tournament finalise: wager (each escrow owner's stake)
//      + rake_generated (stake-proportional share of the
//      platform fee) for every referred seat; shares sum to
//      platform_fees.fee_units EXACTLY, wagers sum to the pool.
//   2. Challenge entry: wager at lockFee (create / join /
//      King defence re-lock), reference = escrow id.
//   3. Challenge settle: rake_generated shares of the RETAINED
//      fee (gross - payout - streak bonus) sum to it exactly;
//      a streak-2 King pot retains 0 and writes no rake.
//   4. Challenge decided table: first_match once ever.
//   5. Idempotency: re-finalise / re-report record nothing
//      twice; King defences under one challenge id do NOT
//      collapse into one another.
//   6. Failure isolation: with affiliate_events renamed away,
//      tournament finalise still pays and challenge entry
//      still locks (SAVEPOINT - tracking never blocks money).
//   7. Pure: splitRakeShares largest-remainder arithmetic.
//
// No benefits, no money movement by tracking: balances below
// move only through the real tournament/challenge paths.
//
// Disposable scratch database via the existing harness;
// dropped in `finally`. With no PostgreSQL reachable this
// exits 2 having run NO database assertions - SKIPPED, not
// PASS (pure assertions still run and are reported).
//
// Run: node server/tests/AffiliateHooksTest.js

import "dotenv/config";

import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    scratchDatabaseName,
    assertNotProduction,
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
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

console.log("\nAFFILIATE HOOKS (TOURNAMENT + CHALLENGE)\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    await import("./support/severApplicationDatabase.js");
    await import("./support/injectRejectingDatabase.js");

    await runPure();
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO database assertion in this file ran. This is " +
        "SKIPPED, not PASS.\n");
    console.log(`  ${passed} passed, ${failed} failed (pure)\n`);

    process.exit(failed === 0 ? 2 : 1);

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

    await runPure();

    const AffiliateService =
        (await import("../services/AffiliateService.js")).default;
    const TournamentService =
        (await import("../services/TournamentService.js")).default;
    const ChallengeService =
        (await import("../services/ChallengeService.js")).default;
    const { createBracket, advance } =
        await import("../../src/tournament/TournamentBracket.js");

    appPool = (await import("../config/database.js")).default;
    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];
    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser(available = 0) {
        seq += 1;
        const tag = `hook_${seq}_${Date.now()}`.slice(0, 30);
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);
        await db.query(
            `INSERT INTO wallets
                 (user_id, available_balance, locked_balance)
             VALUES ($1, $2, 0)`,
            [created.rows[0].id, available]);
        return created.rows[0].id;
    }

    const referrer = await makeUser();
    const code = await AffiliateService.ensureAffiliateCode(
        db, referrer);

    async function makeReferred(available = 0) {
        const id = await makeUser(available);
        await db.query(
            `INSERT INTO referrals
                 (referred_user_id, referrer_user_id, code, source)
             VALUES ($1, $2, $3, 'manual')`,
            [id, referrer, code]);
        return id;
    }

    const eventsFor = async (referenceId, kind) =>
        (await db.query(
            `SELECT referred_user_id, amount_units
               FROM affiliate_events
              WHERE reference_id = $1 AND kind = $2`,
            [referenceId, kind])).rows;
    const sumFor = async (referenceId, kind) =>
        Number((await one(
            `SELECT COALESCE(SUM(amount_units), 0)::bigint AS n
               FROM affiliate_events
              WHERE reference_id = $1 AND kind = $2`,
            [referenceId, kind])).n);
    const countFor = async (userId, kind) => num(
        `SELECT COUNT(*)::int AS n FROM affiliate_events
          WHERE referred_user_id = $1 AND kind = $2`,
        [userId, kind]);
    const sumUser = async (userId, kind) => Number((await one(
        `SELECT COALESCE(SUM(amount_units), 0)::bigint AS n
           FROM affiliate_events
          WHERE referred_user_id = $1 AND kind = $2`,
        [userId, kind])).n);

    // --------------------------------------------------------
    section("T. tournament finalise wager + rake");

    // Four referred seats, odd stake so the 10% fee does not
    // divide evenly: pool 3,999,996, fee floor = 399,999,
    // equal shares 99,999.75 -> three seats 100,000, one
    // 99,999 (largest remainder, escrow order), sum exact.
    const T_STAKE = 999_999;
    const tPlayers = [];
    for (let i = 0; i < 4; i += 1) {
        tPlayers.push(await makeReferred(0));
    }

    async function seedCompleteTournament(players, stake) {
        let bracket = createBracket(players);
        // playerA wins every node, in bracket order.
        for (let round = 0; round < 4 && !bracket.championId;
            round += 1) {
            for (const node of bracket.matches) {
                if (!node.resolved && node.playerA && node.playerB) {
                    bracket = advance(bracket, node.id, node.playerA);
                }
            }
        }
        const t = await db.query(
            `INSERT INTO tournaments
                 (name, status, entry_fee, max_players,
                  registered_players, prize_pool, bracket)
             VALUES ('hook cup', 'IN_PROGRESS', $1, 4, 4, $2, $3)
             RETURNING id`,
            [stake, stake * players.length,
                JSON.stringify(bracket)]);
        const tournamentId = t.rows[0].id;
        for (let i = 0; i < players.length; i += 1) {
            await db.query(
                `INSERT INTO tournament_players
                     (tournament_id, user_id, seed, status)
                 VALUES ($1, $2, $3, 'PLAYING')`,
                [tournamentId, players[i], i + 1]);
            await db.query(
                `INSERT INTO escrows
                     (tournament_id, user_id, amount, status)
                 VALUES ($1, $2, $3, 'LOCKED')`,
                [tournamentId, players[i], stake]);
            await db.query(
                `UPDATE wallets
                    SET locked_balance = locked_balance + $2
                  WHERE user_id = $1`,
                [players[i], stake]);
        }
        return { tournamentId, championId: bracket.championId };
    }

    const cup = await seedCompleteTournament(tPlayers, T_STAKE);
    const fin = await TournamentService.finalize(
        cup.tournamentId, { db });

    check("T1 finalize succeeds, fee is floor(10% of pool)",
        fin.success === true && fin.poolUnits === 3_999_996 &&
        fin.platformFee === 399_999,
        JSON.stringify(fin));

    const feeRow = await one(
        `SELECT fee_units, gross_units FROM platform_fees
          WHERE source_kind = 'TOURNAMENT' AND source_id = $1`,
        [cup.tournamentId]);

    check("T2 rake shares sum to platform_fees.fee_units exactly",
        Number(feeRow.fee_units) === 399_999 &&
        await sumFor(cup.tournamentId, "rake_generated") ===
            Number(feeRow.fee_units),
        `rake sum ${await sumFor(cup.tournamentId, "rake_generated")}`);

    const rakeRows = await eventsFor(
        cup.tournamentId, "rake_generated");
    check("T3 one rake row per referred seat, largest-remainder split",
        rakeRows.length === 4 &&
        rakeRows.every((r) =>
            [99_999, 100_000].includes(Number(r.amount_units))) &&
        rakeRows.filter((r) =>
            Number(r.amount_units) === 100_000).length === 3,
        JSON.stringify(rakeRows));

    check("T4 wager rows sum to the pool, one stake each",
        await sumFor(cup.tournamentId, "wager") === 3_999_996 &&
        (await eventsFor(cup.tournamentId, "wager")).length === 4 &&
        (await eventsFor(cup.tournamentId, "wager"))
            .every((r) => Number(r.amount_units) === T_STAKE));

    const fin2 = await TournamentService.finalize(
        cup.tournamentId, { db });
    check("T5 re-finalise is alreadyFinalized, records nothing twice",
        fin2.alreadyFinalized === true &&
        await sumFor(cup.tournamentId, "rake_generated") === 399_999 &&
        (await eventsFor(cup.tournamentId, "wager")).length === 4);

    // Direct hook replay is idempotent per reference too.
    const replay = await AffiliateService
        .recordPoolAffiliateEvents(db, {
            referenceId: cup.tournamentId,
            feeUnits: 399_999,
            players: tPlayers.map((userId) => ({
                userId, stakeUnits: T_STAKE
            }))
        });
    check("T6 replayed pool hook records 0 new rows",
        replay === 0 &&
        await sumFor(cup.tournamentId, "rake_generated") === 399_999);

    // --------------------------------------------------------
    section("C. challenge entry wager + settle rake (DUEL)");

    const ENTRY = 2_000_000; // 2 USDT, BRONZE
    const creator = await makeReferred(10_000_000);
    const joiner = await makeReferred(10_000_000);
    const challenges = new ChallengeService();

    const created = await challenges.create({
        creatorId: creator, category: "DUEL",
        entryFeeUnits: ENTRY
    });
    check("C1 create ok; creator wager recorded at entry lock",
        created.ok === true &&
        await countFor(creator, "wager") === 1 &&
        await sumUser(creator, "wager") === ENTRY,
        JSON.stringify(created));

    const challengeId = created.challenge.id;
    const joined = await challenges.join({
        challengeId, userId: joiner
    });
    check("C2 join ok (auto-start); joiner wager recorded",
        joined.ok === true &&
        await countFor(joiner, "wager") === 1 &&
        await sumUser(joiner, "wager") === ENTRY,
        JSON.stringify(joined));

    const escrowRefs = (await db.query(
        `SELECT id, user_id FROM escrows WHERE challenge_id = $1`,
        [challengeId])).rows;
    check("C3 wager reference is the escrow id, not the challenge id",
        escrowRefs.length === 2 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM affiliate_events
              WHERE kind = 'wager' AND reference_id = ANY($1::uuid[])`,
            [escrowRefs.map((r) => r.id)]) === 2 &&
        await sumFor(challengeId, "wager") === 0);

    const result = await challenges.recordResult({
        challengeId, winnerId: creator, reporterId: creator
    });
    // Gross 4,000,000; payout net 3,600,000; retained fee
    // 400,000; equal stakes -> 200,000 rake each.
    check("C4 settle ok; rake shares sum to retained fee exactly",
        result.ok === true &&
        await sumUser(creator, "rake_generated") === 200_000 &&
        await sumUser(joiner, "rake_generated") === 200_000,
        JSON.stringify(result));

    check("C5 first_match once for both seats",
        await countFor(creator, "first_match") === 1 &&
        await countFor(joiner, "first_match") === 1);

    check("C6 wager not repeated at settle",
        await countFor(creator, "wager") === 1 &&
        await countFor(joiner, "wager") === 1);

    const again = await challenges.recordResult({
        challengeId, winnerId: creator, reporterId: creator
    });
    check("C7 re-report refused, nothing double-recorded",
        again.ok === false &&
        await sumUser(creator, "rake_generated") === 200_000 &&
        await countFor(creator, "first_match") === 1);

    // --------------------------------------------------------
    section("K. King defences: references do not collapse");

    const king = await makeReferred(20_000_000);
    const challenger1 = await makeReferred(10_000_000);
    const challenger2 = await makeReferred(10_000_000);

    const kingCreated = await challenges.create({
        creatorId: king, category: "KING", entryFeeUnits: ENTRY
    });
    const kingId = kingCreated.challenge.id;
    await challenges.join({ challengeId: kingId, userId: challenger1 });
    const defence1 = await challenges.recordResult({
        challengeId: kingId, winnerId: king, reporterId: king
    });

    // Streak 1: no bonus, retained fee 400,000, rake 200k
    // each; champion re-locks a fresh entry (2nd wager).
    check("K1 defence 1: rake 200k each, champion re-lock wagered",
        defence1.ok === true &&
        await sumUser(king, "rake_generated") === 200_000 &&
        await sumUser(challenger1, "rake_generated") === 200_000 &&
        await countFor(king, "wager") === 2 &&
        await sumUser(king, "wager") === 2 * ENTRY,
        JSON.stringify(defence1));

    await challenges.join({ challengeId: kingId, userId: challenger2 });
    const defence2 = await challenges.recordResult({
        challengeId: kingId, winnerId: king, reporterId: king
    });

    // Streak 2: bonus returns the whole fee, retained 0, so
    // NO new rake rows - and the champion's third lock is a
    // third wager, proving escrow-id references keep King
    // defences distinct under one challenge id.
    check("K2 defence 2 (streak bonus = fee): retained 0, no new rake",
        defence2.ok === true &&
        await sumUser(king, "rake_generated") === 200_000 &&
        await countFor(king, "rake_generated") === 1 &&
        await sumUser(challenger2, "rake_generated") === 0,
        JSON.stringify(defence2));

    check("K3 each King lock is its own wager row",
        await countFor(king, "wager") === 3 &&
        await countFor(challenger2, "wager") === 1 &&
        await countFor(king, "first_match") === 1);

    // --------------------------------------------------------
    section("F. failure isolation: tracking never blocks money");

    const cup2Players = [];
    for (let i = 0; i < 4; i += 1) {
        cup2Players.push(await makeReferred(10_000_000));
    }
    const cup2 = await seedCompleteTournament(cup2Players, ENTRY);
    const faultCreator = await makeReferred(10_000_000);

    await db.query(
        "ALTER TABLE affiliate_events RENAME TO affiliate_events_broken");
    let finBroken;
    let createBroken;
    try {
        finBroken = await TournamentService.finalize(
            cup2.tournamentId, { db });
        createBroken = await challenges.create({
            creatorId: faultCreator, category: "DUEL",
            entryFeeUnits: ENTRY
        });
    } finally {
        await db.query(
            "ALTER TABLE affiliate_events_broken " +
            "RENAME TO affiliate_events");
    }

    check("F1 finalize pays in full with tracking table broken",
        finBroken.success === true &&
        finBroken.platformFee === 800_000 &&
        Number((await one(
            `SELECT available_balance FROM wallets
              WHERE user_id = $1`, [cup2.championId]))
            .available_balance) === 10_000_000 + 7_200_000,
        JSON.stringify(finBroken));

    check("F2 broken tracking recorded nothing for that cup",
        await sumFor(cup2.tournamentId, "rake_generated") === 0 &&
        await sumFor(cup2.tournamentId, "wager") === 0);

    check("F3 challenge entry still locks with tracking broken",
        createBroken.ok === true &&
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
              WHERE challenge_id = $1 AND status = 'LOCKED'`,
            [createBroken.challenge.id]) === 1 &&
        await countFor(faultCreator, "wager") === 0,
        JSON.stringify(createBroken));

    // Unreferred seats record nothing (attribution subset):
    // a pool hook over an unreferred player writes no rows.
    const stranger = await makeUser(0);
    const strangerRows = await AffiliateService
        .recordPoolAffiliateEvents(db, {
            referenceId: cup.tournamentId,
            feeUnits: 100,
            players: [{ userId: stranger, stakeUnits: 1000 }]
        });
    check("F4 unreferred player records nothing",
        strangerRows === 0 &&
        await countFor(stranger, "wager") === 0 &&
        await countFor(stranger, "rake_generated") === 0);

} finally {

    if (db) {
        await db.end().catch(() => {});
    }

    if (appPool) {
        await appPool.end().catch(() => {});
    }

    await cleanupScratchDatabase(scratch);

}

// ============================================================
// PURE - splitRakeShares arithmetic
// ============================================================

async function runPure() {

    const { splitRakeShares } =
        await import("../services/AffiliateService.js");
    const seats = (...stakes) =>
        stakes.map((stakeUnits) => ({ stakeUnits }));

    section("P. splitRakeShares");

    check("P1 equal stakes, odd fee: largest remainder, exact sum",
        JSON.stringify(splitRakeShares(
            seats(999_999, 999_999, 999_999, 999_999), 399_999)) ===
            JSON.stringify([100_000, 100_000, 100_000, 99_999]));

    // Exact shares of 100 over stakes 1:2:3 are
    // 16.66/33.33/50 -> floors 16/33/50, leftover 1 to the
    // largest remainder (seat 1).
    check("P2 unequal stakes split proportionally",
        JSON.stringify(splitRakeShares(seats(1, 2, 3), 100)) ===
            JSON.stringify([17, 33, 50]));

    check("P3 zero fee / zero stake / empty pool are all zero",
        JSON.stringify(splitRakeShares(seats(5, 5), 0)) ===
            JSON.stringify([0, 0]) &&
        JSON.stringify(splitRakeShares(seats(0, 0), 100)) ===
            JSON.stringify([0, 0]) &&
        JSON.stringify(splitRakeShares([], 100)) ===
            JSON.stringify([]));

    check("P4 zero-stake seat never takes a leftover unit",
        JSON.stringify(splitRakeShares(seats(0, 1, 1), 3)) ===
            JSON.stringify([0, 2, 1]));

    // fee x stake beyond 2^53: float math would drift.
    const big = splitRakeShares(
        seats(9_007_199_254_740_991, 9_007_199_254_740_991),
        1_000_000_001);
    check("P5 huge stakes still sum to the fee exactly",
        big[0] + big[1] === 1_000_000_001 &&
        Math.abs(big[0] - big[1]) <= 1,
        JSON.stringify(big));

    check("P6 single seat takes the whole fee",
        JSON.stringify(splitRakeShares(seats(123), 45)) ===
            JSON.stringify([45]));

}


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
