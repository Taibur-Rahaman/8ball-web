// ============================================================
// CHALLENGE PLATFORM FEES - REAL POSTGRES
// (2026-12-15, Wave 6 follow-up: migration 069)
// ============================================================
//
// 037 created platform_fees for MATCH / TOURNAMENT only, so
// the fee retained at a challenge settlement left the player
// ledger unrecorded (flagged in the Wave 6 affiliate-hooks
// summary). 069 widens the source_kind CHECK to CHALLENGE and
// PostgresChallengeStore.settleToWinner now writes the row in
// the settlement transaction. This suite proves:
//
//   1. Migration: CHALLENGE is legal, MATCH / TOURNAMENT stay
//      legal, an unknown kind is still refused.
//   2. DUEL: one row, fee_units = retained fee exactly,
//      source_id = winner's escrow id; affiliate rake shares
//      sum to fee_units; wallets + platform_fees conserve
//      the funded total.
//   3. KING: every defence gets its OWN row (source_id is an
//      escrow id, so defences under one challenge id do not
//      collapse) - streak-1 retained, streak-2 bonus returns
//      the whole fee so a ZERO row (fee 0, effective 0 bps)
//      is written and no rake, then a new champion's streak-1
//      retained again. Rows sum to total rake exactly.
//   4. Unequal stakes (direct store settle): retained fee
//      exact to the unit, rake shares reconcile to it.
//   5. Idempotency: re-report refused; a replayed
//      settleToWinner is refused (no LOCKED escrows) and
//      writes no second row and moves no money.
//   6. Accounting is authoritative, not best-effort: with
//      platform_fees renamed away the settlement FAILS and
//      rolls back whole (escrows still LOCKED, balances
//      untouched) - the opposite of the savepoint-guarded
//      affiliate tracking hook. Restored, it settles once.
//   7. Memory store twin records the same row shape.
//
// Disposable scratch database via the existing harness;
// dropped in `finally`. With no PostgreSQL reachable this
// exits 2 having run NO database assertions - SKIPPED, not
// PASS.
//
// Run: node server/tests/ChallengePlatformFeesTest.js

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

console.log("\nCHALLENGE PLATFORM FEES (069)\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO database assertion in this file ran. This is " +
        "SKIPPED, not PASS.\n");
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

    const AffiliateService =
        (await import("../services/AffiliateService.js")).default;
    const ChallengeService =
        (await import("../services/ChallengeService.js")).default;
    const { PostgresChallengeStore, MemoryChallengeStore } =
        await import("../services/ChallengeService.js");

    appPool = (await import("../config/database.js")).default;
    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];
    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;
    let funded = 0;

    async function makeUser(available = 0) {
        seq += 1;
        funded += available;
        const tag = `fee_${seq}_${Date.now()}`.slice(0, 30);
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

    // CHALLENGE fee rows for one challenge, via the escrow
    // source_id join settleToWinner documents.
    const feeRowsFor = async (challengeId) => (await db.query(
        `SELECT pf.source_id, pf.gross_units, pf.fee_units,
                pf.fee_bps
           FROM platform_fees pf
           JOIN escrows e ON e.id = pf.source_id
          WHERE pf.source_kind = 'CHALLENGE'
            AND e.challenge_id = $1
          ORDER BY pf.created_at, pf.source_id`,
        [challengeId])).rows.map((r) => ({
            sourceId: r.source_id,
            gross: Number(r.gross_units),
            fee: Number(r.fee_units),
            feeBps: Number(r.fee_bps)
        }));

    const rakeSumForUsers = async (userIds) => num(
        `SELECT COALESCE(SUM(amount_units), 0)::bigint AS n
           FROM affiliate_events
          WHERE kind = 'rake_generated'
            AND referred_user_id = ANY($1::uuid[])`,
        [userIds]);

    const conservation = async () => {
        const wallets = await num(
            `SELECT COALESCE(SUM(available_balance +
                locked_balance), 0)::bigint AS n FROM wallets`);
        const fees = await num(
            `SELECT COALESCE(SUM(fee_units), 0)::bigint AS n
               FROM platform_fees`);
        return wallets + fees;
    };

    const challenges = new ChallengeService();
    const ENTRY = 2_000_000; // 2 USDT, BRONZE

    // --------------------------------------------------------
    section("M. migration 069 widens the CHECK, nothing else");

    const condef = (await one(
        `SELECT pg_get_constraintdef(oid) AS def
           FROM pg_constraint
          WHERE conname = 'platform_fees_kind_check'`)).def;
    check("M1 CHECK admits MATCH, TOURNAMENT and CHALLENGE",
        condef.includes("'MATCH'") &&
        condef.includes("'TOURNAMENT'") &&
        condef.includes("'CHALLENGE'"), condef);

    let bogusRefused = false;
    try {
        await db.query(
            `INSERT INTO platform_fees
                 (source_kind, source_id, gross_units,
                  fee_units, fee_bps)
             VALUES ('BOGUS', gen_random_uuid(), 1, 1, 1000)`);
    } catch {
        bogusRefused = true;
    }
    check("M2 unknown source_kind still refused", bogusRefused);

    // --------------------------------------------------------
    section("D. DUEL settlement writes the retained fee");

    const creator = await makeReferred(10_000_000);
    const joiner = await makeReferred(10_000_000);
    const created = await challenges.create({
        creatorId: creator, category: "DUEL",
        entryFeeUnits: ENTRY
    });
    const duelId = created.challenge.id;
    await challenges.join({ challengeId: duelId, userId: joiner });
    const winnerEscrow = (await one(
        `SELECT id FROM escrows
          WHERE challenge_id = $1 AND user_id = $2`,
        [duelId, creator])).id;

    const result = await challenges.recordResult({
        challengeId: duelId, winnerId: creator,
        reporterId: creator
    });
    // Gross 4,000,000; payout 3,600,000; retained 400,000.
    const duelRows = await feeRowsFor(duelId);
    check("D1 one CHALLENGE row, retained fee exact",
        result.ok === true && duelRows.length === 1 &&
        duelRows[0].gross === 4_000_000 &&
        duelRows[0].fee === 400_000 &&
        duelRows[0].feeBps === 1000,
        JSON.stringify({ result, duelRows }));
    check("D2 source_id is the winner's escrow id",
        duelRows.length === 1 &&
        duelRows[0].sourceId === winnerEscrow);
    check("D3 affiliate rake sums to fee_units exactly",
        await rakeSumForUsers([creator, joiner]) === 400_000);
    check("D4 wallets + platform_fees = funded total",
        await conservation() === funded,
        `${await conservation()} vs ${funded}`);

    const again = await challenges.recordResult({
        challengeId: duelId, winnerId: creator,
        reporterId: creator
    });
    check("D5 re-report refused, no second fee row",
        again.ok === false &&
        (await feeRowsFor(duelId)).length === 1);

    // Direct replay of the store settle: escrows are SETTLED,
    // so the payout is refused before any write.
    const store = new PostgresChallengeStore();
    let replayRefused = false;
    const client = await appPool.connect();
    try {
        await client.query("BEGIN");
        try {
            await store.settleToWinner(
                client, duelId, creator, 3_600_000, 0);
        } catch {
            replayRefused = true;
        }
        await client.query("ROLLBACK");
    } finally {
        client.release();
    }
    check("D6 replayed settleToWinner refused, still one row",
        replayRefused &&
        (await feeRowsFor(duelId)).length === 1 &&
        await conservation() === funded);

    // --------------------------------------------------------
    section("K. King defences: one row each, zero included");

    const king = await makeReferred(20_000_000);
    const challenger1 = await makeReferred(10_000_000);
    const challenger2 = await makeReferred(10_000_000);
    const challenger3 = await makeReferred(10_000_000);
    const kingCreated = await challenges.create({
        creatorId: king, category: "KING", entryFeeUnits: ENTRY
    });
    const kingId = kingCreated.challenge.id;

    await challenges.join({
        challengeId: kingId, userId: challenger1 });
    const defence1 = await challenges.recordResult({
        challengeId: kingId, winnerId: king, reporterId: king
    });
    let kingRows = await feeRowsFor(kingId);
    check("K1 defence 1 (streak 1): retained 400,000 row",
        defence1.ok === true && kingRows.length === 1 &&
        kingRows[0].fee === 400_000 &&
        kingRows[0].feeBps === 1000,
        JSON.stringify({ defence1, kingRows }));

    await challenges.join({
        challengeId: kingId, userId: challenger2 });
    const defence2 = await challenges.recordResult({
        challengeId: kingId, winnerId: king, reporterId: king
    });
    kingRows = await feeRowsFor(kingId);
    const zeroRow = kingRows.find((r) => r.fee === 0);
    check("K2 defence 2 (streak bonus = fee): ZERO row written",
        defence2.ok === true && kingRows.length === 2 &&
        zeroRow !== undefined && zeroRow.gross === 4_000_000 &&
        zeroRow.feeBps === 0,
        JSON.stringify({ defence2, kingRows }));
    check("K3 zero retained fee reconciles with zero new rake",
        await rakeSumForUsers(
            [king, challenger1, challenger2]) === 400_000);

    // A new champion's first win retains again, under the
    // SAME challenge id: the row must not collapse into
    // defence 1's (the DO NOTHING trap source_id avoids).
    await challenges.join({
        challengeId: kingId, userId: challenger3 });
    const defence3 = await challenges.recordResult({
        challengeId: kingId, winnerId: challenger3,
        reporterId: challenger3
    });
    kingRows = await feeRowsFor(kingId);
    check("K4 defence 3 (new champion): third row, no collapse",
        defence3.ok === true && kingRows.length === 3 &&
        kingRows.reduce((s, r) => s + r.fee, 0) === 800_000 &&
        new Set(kingRows.map((r) => r.sourceId)).size === 3,
        JSON.stringify({ defence3, kingRows }));
    check("K5 King rows sum to King rake exactly",
        await rakeSumForUsers(
            [king, challenger1, challenger2, challenger3]) ===
            800_000);
    check("K6 conservation holds across King re-locks",
        await conservation() === funded,
        `${await conservation()} vs ${funded}`);

    // --------------------------------------------------------
    section("U. unequal stakes settle (direct store)");

    const big = await makeReferred(10_000_000);
    const small = await makeReferred(10_000_000);
    const unequal = await one(
        `INSERT INTO challenges
             (creator_id, category, tier, entry_fee, size,
              status, expires_at)
         VALUES ($1, 'DUEL', 'BRONZE', 999999, 2,
                 'IN_PROGRESS', now() + interval '1 hour')
         RETURNING id`, [big]);
    const tx = await appPool.connect();
    try {
        await tx.query("BEGIN");
        await store.lockFee(tx, big, 999_999, unequal.id);
        await store.lockFee(tx, small, 1, unequal.id);
        // Gross 1,000,000; payout 900,001; retained 99,999.
        await store.settleToWinner(
            tx, unequal.id, big, 900_001, 0);
        await tx.query("COMMIT");
    } catch (error) {
        await tx.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        tx.release();
    }
    const unequalRows = await feeRowsFor(unequal.id);
    check("U1 retained fee exact to the unit (99,999)",
        unequalRows.length === 1 &&
        unequalRows[0].gross === 1_000_000 &&
        unequalRows[0].fee === 99_999,
        JSON.stringify(unequalRows));
    check("U2 unequal rake shares reconcile to fee_units",
        await rakeSumForUsers([big, small]) === 99_999);
    check("U3 conservation still exact",
        await conservation() === funded,
        `${await conservation()} vs ${funded}`);

    // --------------------------------------------------------
    section("F. accounting authoritative: no row, no settle");

    const faultCreator = await makeReferred(10_000_000);
    const faultJoiner = await makeReferred(10_000_000);
    const faultCreated = await challenges.create({
        creatorId: faultCreator, category: "DUEL",
        entryFeeUnits: ENTRY
    });
    const faultId = faultCreated.challenge.id;
    await challenges.join({
        challengeId: faultId, userId: faultJoiner });

    await db.query(
        "ALTER TABLE platform_fees RENAME TO platform_fees_broken");
    let settleFailed = false;
    try {
        const broken = await challenges.recordResult({
            challengeId: faultId, winnerId: faultCreator,
            reporterId: faultCreator
        });
        settleFailed = broken.ok === false;
    } catch {
        settleFailed = true;
    } finally {
        await db.query(
            "ALTER TABLE platform_fees_broken " +
            "RENAME TO platform_fees");
    }
    check("F1 settlement fails when the fee row cannot write",
        settleFailed);
    check("F2 rollback whole: escrows LOCKED, balances intact",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
              WHERE challenge_id = $1 AND status = 'LOCKED'`,
            [faultId]) === 2 &&
        await num(
            `SELECT available_balance::bigint AS n FROM wallets
              WHERE user_id = $1`, [faultCreator]) === 8_000_000 &&
        (await feeRowsFor(faultId)).length === 0);

    const healed = await challenges.recordResult({
        challengeId: faultId, winnerId: faultCreator,
        reporterId: faultCreator
    });
    check("F3 restored table settles once, one fee row",
        healed.ok === true &&
        (await feeRowsFor(faultId)).length === 1 &&
        (await feeRowsFor(faultId))[0].fee === 400_000,
        JSON.stringify(healed));

    // --------------------------------------------------------
    section("R. global reconciliation");

    const allFees = await num(
        `SELECT COALESCE(SUM(fee_units), 0)::bigint AS n
           FROM platform_fees WHERE source_kind = 'CHALLENGE'`);
    const allRake = await num(
        `SELECT COALESCE(SUM(amount_units), 0)::bigint AS n
           FROM affiliate_events
          WHERE kind = 'rake_generated'`);
    check("R1 total CHALLENGE fees = total affiliate rake",
        allFees === allRake && allFees === 1_699_999,
        `fees ${allFees} rake ${allRake}`);
    check("R2 wallets + platform_fees = funded, end to end",
        await conservation() === funded,
        `${await conservation()} vs ${funded}`);

    // --------------------------------------------------------
    section("T. memory store twin");

    const memory = new MemoryChallengeStore();
    memory.seedPlayer("mem-a", { available: 10_000_000 });
    memory.seedPlayer("mem-b", { available: 10_000_000 });
    const memEscrow = await memory.lockFee(
        null, "mem-a", ENTRY, "mem-challenge");
    await memory.lockFee(null, "mem-b", ENTRY, "mem-challenge");
    await memory.settleToWinner(
        null, "mem-challenge", "mem-a", 3_600_000, 0);
    check("T1 memory twin records the same fee row shape",
        memory.platformFees.length === 1 &&
        memory.platformFees[0].sourceKind === "CHALLENGE" &&
        memory.platformFees[0].sourceId === memEscrow.id &&
        memory.platformFees[0].grossUnits === 4_000_000 &&
        memory.platformFees[0].feeUnits === 400_000 &&
        memory.platformFees[0].feeBps === 1000,
        JSON.stringify(memory.platformFees));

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
process.exit(failed === 0 ? 0 : 1);
