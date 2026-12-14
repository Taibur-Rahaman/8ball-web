// ============================================================
// INFLUENCER ("PARTNER") ACCOUNTS - REAL POSTGRESQL
// (2026-12-15, client changes 14 Dec §8, Wave 3)
// ============================================================
//
// Disabled-first partner accounts: migration 062, promo
// ledger separation, admin mark/override/grant, board
// exclusion, entry guards, withdraw refusal, routing hook.
//
// ---- THE CLAIMS UNDER TEST ----
//   1. Pure: band/cap validation, config validation,
//      badge label helper, promo withdraw/convert/
//      transfer refusals, board exclusion list active.
//   2. Disabled-first: config defaults OFF / cap null /
//      no shop items; mark, grant, override, shop-spend,
//      stake/payout and boost all refuse while disabled.
//   3. Promo/real separation: grants, shop-spend, stake
//      and payout move ONLY the promo ledger - wallet
//      balance and wallet_transactions never change;
//      withdrawal of a marked account is refused at the
//      service layer even with a real balance.
//   4. Boost bounds: cap required, override within cap,
//      effective only vs AI/BOT, never vs REAL; suspend
//      and kill-switch make it inert instantly.
//   5. Entry guards: paid challenge create/join and paid
//      tournament register refuse partner accounts; free
//      entry stays open; a seated-then-marked creator
//      blocks a real joiner.
//   6. Board + winnings: partner excluded from both
//      leaderboard orderings; promo wins never increment
//      total_winnings; badge rides the public profile.
//   7. Audit + append-only: every admin action audited
//      with reason; promo/audit/match-log rows cannot be
//      updated or deleted; match log refuses a boosted
//      match vs a real player.
//   8. Admin HTTP: PLATFORM_ADMIN gate (401/403), config
//      + mark + grant over the real admin router.
//
// Disposable scratch database via the existing harness;
// dropped in `finally`. With no PostgreSQL reachable this
// exits 2 having run NO database assertions - SKIPPED, not
// PASS (pure assertions still run and are reported).
//
// Run: node server/tests/InfluencerAccountsTest.js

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

console.log("\nINFLUENCER (PARTNER) ACCOUNTS\n");

const U = 1_000_000;

async function runPure() {

    const svc = await import("../services/InfluencerService.js");
    const badge = await import(
        "../../shared/identity/partnerBadge.js");
    const ranking = await import(
        "../services/RankingService.js");

    section("P. pure validation / badge / refusals");

    check("P1 band validation: shape, cap required, cap bound",
        svc.validateWinTargetBand({ min: 0.55, max: 0.65 }, 0.7).ok &&
        svc.validateWinTargetBand({ min: 0.65, max: 0.55 }, 0.7)
            .error === "INVALID_WIN_TARGET_OVERRIDE" &&
        svc.validateWinTargetBand({ min: 0.55, max: 0.65 }, null)
            .error === "WIN_TARGET_CAP_NOT_SET" &&
        svc.validateWinTargetBand({ min: 0.55, max: 0.85 }, 0.7)
            .error === "OVERRIDE_ABOVE_CAP" &&
        svc.validateWinTargetBand({ min: 0, max: 0.5 }, 0.7)
            .error === "INVALID_WIN_TARGET_OVERRIDE" &&
        svc.validateWinTargetBand({ min: 0.5, max: 1 }, 0.99)
            .error === "INVALID_WIN_TARGET_OVERRIDE");

    check("P2 config validation: disabled defaults, field shapes",
        svc.DEFAULT_INFLUENCER_CONFIG.programEnabled === false &&
        svc.DEFAULT_INFLUENCER_CONFIG.winTargetCap === null &&
        svc.DEFAULT_INFLUENCER_CONFIG.promoShopItems.length === 0 &&
        svc.DEFAULT_INFLUENCER_CONFIG.badgeLabel === "Partner" &&
        svc.validateInfluencerConfigField("winTargetCap", null).ok &&
        svc.validateInfluencerConfigField("winTargetCap", 1.5).ok ===
            false &&
        svc.validateInfluencerConfigField(
            "promoShopItems", ["cue:midnight", "board:walnut"]).ok &&
        svc.validateInfluencerConfigField(
            "promoShopItems", ["wallet:everything"]).ok === false &&
        svc.validateInfluencerConfigField("badgeLabel", "  ").ok ===
            false);

    check("P3 badge helper: partner marked, player unmarked",
        badge.partnerBadgeLabel({ accountType: "influencer" }) ===
            "Partner" &&
        badge.partnerBadgeLabel({
            accountType: "influencer", partnerBadge: "Creator"
        }) === "Creator" &&
        badge.partnerBadgeLabel({ accountType: "player" }) === null &&
        // Wave 4 merge: the configured label rides every seat;
        // it must not mark an ordinary player as a partner.
        badge.partnerBadgeLabel({
            accountType: "player", partnerBadge: "Partner"
        }) === null &&
        badge.isPartnerAccount("influencer") === true &&
        badge.isPartnerAccount({ account_type: "player" }) === false);

    check("P4 promo withdraw/convert/transfer refuse, always",
        svc.withdrawPromo().error === "PROMO_NOT_WITHDRAWABLE" &&
        svc.convertPromo().error === "PROMO_NOT_CONVERTIBLE" &&
        svc.transferPromo().error === "PROMO_NOT_TRANSFERABLE");

    check("P5 board exclusion stub is active (influencer)",
        JSON.stringify(
            ranking.LEADERBOARD_EXCLUDED_ACCOUNT_TYPES) ===
            JSON.stringify(["influencer"]));

}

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
let server = null;

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);

    await runPure();

    const svc = await import("../services/InfluencerService.js");
    const RankingService =
        (await import("../services/RankingService.js")).default;
    const ChallengeService =
        (await import("../services/ChallengeService.js")).default;
    const { CATEGORIES } = await import(
        "../../src/challenges/ChallengeRules.js");
    const TournamentService =
        (await import("../services/TournamentService.js")).default;
    const CueSkinService =
        (await import("../services/CueSkinService.js")).default;
    const BoardDesignService =
        (await import("../services/BoardDesignService.js")).default;
    const { reserveWithdrawal } = await import(
        "../payments/WithdrawalService.js");
    const express = (await import("express")).default;

    appPool = (await import("../config/database.js")).default;
    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];
    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser({ rating = 1000, balance = 0 } = {}) {
        seq += 1;
        const tag = `inf_${seq}_${Date.now()}`.slice(0, 30);
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash,
                                rating)
             VALUES ($1, $2, 'not-a-real-hash', $3)
             RETURNING id`,
            [tag, `${tag}@test.invalid`, rating]);
        const id = created.rows[0].id;
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, balance]);
        if (balance > 0) {
            await db.query(
                `INSERT INTO wallet_transactions
                     (user_id, type, amount, balance_before,
                      balance_after, description)
                 VALUES ($1, 'DEPOSIT_CREDIT', $2, 0, $2,
                         'test funding')`,
                [id, balance]);
        }
        return id;
    }

    const walletOf = async (id) => {
        const row = await one(
            `SELECT available_balance, locked_balance
               FROM wallets WHERE user_id = $1`, [id]);
        return {
            available: Number(row.available_balance),
            locked: Number(row.locked_balance)
        };
    };
    const walletTxCount = (id) => num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
          WHERE user_id = $1`, [id]);

    const admin = await makeUser();
    const partner = await makeUser({ balance: 50 * U });
    const real = await makeUser({ balance: 50 * U });
    const real2 = await makeUser({ balance: 50 * U });

    section("A. migration 062 + disabled-first defaults");

    check("A1 migration 062 recorded, tables exist",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
              WHERE name = '062_influencer_accounts.sql'`) === 1 &&
        await num(
            `SELECT COUNT(*)::int AS n
               FROM information_schema.tables
              WHERE table_name IN (
                  'influencer_profiles', 'promo_wallets',
                  'promo_transactions', 'influencer_settings',
                  'influencer_audit', 'influencer_match_log')`) === 6);

    check("A2 nobody is marked by the migration",
        await num(
            `SELECT COUNT(*)::int AS n FROM users
              WHERE account_type = 'influencer'`) === 0 &&
        (await one(
            "SELECT account_type FROM users WHERE id = $1",
            [partner])).account_type === "player");

    const config0 = await svc.getInfluencerConfig(db);
    check("A3 config defaults: OFF, cap null, no shop items",
        config0.programEnabled === false &&
        config0.winTargetCap === null &&
        config0.promoShopItems.length === 0 &&
        config0.badgeLabel === "Partner");

    check("A4 mark/grant/override refuse while disabled",
        (await svc.markInfluencer(db, partner, admin, "test mark"))
            .error === "PROGRAM_DISABLED" &&
        (await svc.grantPromo(db, partner, 10 * U, admin, "test"))
            .error === "PROGRAM_DISABLED" &&
        (await svc.setWinTargetOverride(
            db, partner, { min: 0.55, max: 0.65 }, admin, "test"))
            .error === "PROGRAM_DISABLED" &&
        (await svc.stakePromo(db, partner, U, "m0"))
            .error === "PROGRAM_DISABLED");

    check("A5 config change needs a reason + valid fields",
        (await svc.updateInfluencerConfig(
            db, { programEnabled: true }, admin, ""))
            .error === "REASON_REQUIRED" &&
        (await svc.updateInfluencerConfig(
            db, { winTargetCap: 2 }, admin, "bad cap"))
            .error === "INVALID_INFLUENCER_CONFIG");

    section("B. enable, mark, badge, board exclusion");

    const enabled = await svc.updateInfluencerConfig(
        db, { programEnabled: true }, admin,
        "Sir answered caps/disclosure (test)");
    check("B1 admin enables program, audited",
        enabled.ok && enabled.config.programEnabled === true &&
        await num(
            `SELECT COUNT(*)::int AS n FROM influencer_audit
              WHERE action = 'CONFIG'`) === 1);

    const marked = await svc.markInfluencer(
        db, partner, admin, "launch partner (test)");
    check("B2 mark works once enabled; re-mark refused",
        marked.ok &&
        marked.influencer.accountType === "influencer" &&
        marked.influencer.promoBalanceUnits === 0 &&
        (await svc.markInfluencer(db, partner, admin, "again"))
            .error === "ALREADY_INFLUENCER");

    const profile = await RankingService.getProfile(db, partner);
    const realProfile = await RankingService.getProfile(db, real);
    check("B3 badge rides public profile; player unmarked",
        profile.accountType === "influencer" &&
        profile.partnerBadge === "Partner" &&
        realProfile.accountType === "player" &&
        realProfile.partnerBadge === null);

    await db.query(
        `UPDATE users SET total_winnings = $2, rating = 2400
          WHERE id = $1`, [partner, 999 * U]);
    await db.query(
        `UPDATE users SET total_winnings = $2
          WHERE id = $1`, [real, 5 * U]);

    const boardWinnings = await RankingService.getLeaderboard(
        db, { sort: "winnings", pageSize: 50, viewerId: real });
    const boardRating = await RankingService.getLeaderboard(
        db, { sort: "rating", pageSize: 50, viewerId: real });
    check("B4 partner excluded from both board orderings",
        !boardWinnings.entries.some((e) => e.id === partner) &&
        !boardRating.entries.some((e) => e.id === partner) &&
        boardWinnings.entries.some((e) => e.id === real));

    section("C. override bounds + boost gates");

    check("C1 override refused while cap is null",
        (await svc.setWinTargetOverride(
            db, partner, { min: 0.55, max: 0.65 }, admin, "test"))
            .error === "WIN_TARGET_CAP_NOT_SET");

    await svc.updateInfluencerConfig(
        db, { winTargetCap: 0.7 }, admin, "cap set (test)");

    check("C2 override above cap refused, within cap accepted",
        (await svc.setWinTargetOverride(
            db, partner, { min: 0.6, max: 0.8 }, admin, "test"))
            .error === "OVERRIDE_ABOVE_CAP" &&
        (await svc.setWinTargetOverride(
            db, partner, { min: 0.55, max: 0.65 }, admin,
            "partner band (test)")).ok);

    const vsBot = await svc.effectiveWinTarget(
        db, partner, { opponentKind: "BOT" });
    const vsReal = await svc.effectiveWinTarget(
        db, partner, { opponentKind: "REAL" });
    const realVsBot = await svc.effectiveWinTarget(
        db, real, { opponentKind: "BOT" });
    check("C3 boost only vs AI/BOT, never vs REAL, never for players",
        vsBot.override?.min === 0.55 && vsBot.override?.max === 0.65 &&
        vsReal.override === null &&
        realVsBot.override === null);

    await svc.setBoostSuspended(
        db, partner, true, admin, "pause (test)");
    check("C4 per-account suspend makes boost inert",
        (await svc.effectiveWinTarget(
            db, partner, { opponentKind: "BOT" })).override === null);
    await svc.setBoostSuspended(
        db, partner, false, admin, "resume (test)");

    section("D. promo ledger separation");

    const walletBefore = await walletOf(partner);
    const txBefore = await walletTxCount(partner);

    check("D1 grant needs reason + marked account",
        (await svc.grantPromo(db, partner, 10 * U, admin, ""))
            .error === "REASON_REQUIRED" &&
        (await svc.grantPromo(db, real, 10 * U, admin, "test"))
            .error === "NOT_INFLUENCER");

    const granted = await svc.grantPromo(
        db, partner, 20 * U, admin, "launch float (test)");
    check("D2 grant credits promo only, wallet untouched",
        granted.ok && granted.promoBalanceUnits === 20 * U &&
        (await walletOf(partner)).available ===
            walletBefore.available &&
        await walletTxCount(partner) === txBefore);

    const revoked = await svc.revokePromo(
        db, partner, 5 * U, admin, "trim float (test)");
    check("D3 revoke debits promo; over-revoke refused",
        revoked.ok && revoked.promoBalanceUnits === 15 * U &&
        (await svc.revokePromo(db, partner, 99 * U, admin, "test"))
            .error === "INSUFFICIENT_PROMO");

    const stake = await svc.stakePromo(db, partner, 2 * U, "match-1");
    const stakeAgain =
        await svc.stakePromo(db, partner, 2 * U, "match-1");
    const payout =
        await svc.payoutPromoWin(db, partner, 3_600_000, "match-1");
    const payoutAgain =
        await svc.payoutPromoWin(db, partner, 3_600_000, "match-1");
    check("D4 stake/payout idempotent by match, promo-only",
        stake.ok && stake.promoBalanceUnits === 13 * U &&
        stakeAgain.duplicate === true &&
        payout.ok && payout.promoBalanceUnits === 16_600_000 &&
        payoutAgain.duplicate === true &&
        (await walletOf(partner)).available ===
            walletBefore.available &&
        await walletTxCount(partner) === txBefore);

    const logged = await svc.recordInfluencerMatch(db, {
        userId: partner, matchId: "match-1", opponentKind: "BOT",
        winTargetOverride: { min: 0.55, max: 0.65 },
        aiLevel: "test", result: "WIN",
        promoStakeUnits: 2 * U, promoPayoutUnits: 3_600_000
    });
    const loggedAgain = await svc.recordInfluencerMatch(db, {
        userId: partner, matchId: "match-1", opponentKind: "BOT",
        result: "WIN"
    });
    check("D5 match logged once; boosted-vs-real log refused",
        logged.ok && logged.recorded === true &&
        loggedAgain.duplicate === true &&
        (await svc.recordInfluencerMatch(db, {
            userId: partner, matchId: "match-2",
            opponentKind: "REAL",
            winTargetOverride: { min: 0.55, max: 0.65 },
            result: "WIN"
        })).error === "BOOST_VS_REAL_REFUSED");

    section("E. shop-spend (config-gated) + withdraw refusal");

    const notListed = await CueSkinService.purchase(
        appPool, partner, "midnight", { paymentSource: "promo" });
    check("E1 promo shop-spend refused until item allowlisted",
        notListed.ok === false &&
        notListed.error === "ITEM_NOT_PROMO_ELIGIBLE");

    await svc.updateInfluencerConfig(db, {
        promoShopItems: ["cue:midnight", "board:walnut"]
    }, admin, "cosmetics only (test)");

    const cueBuy = await CueSkinService.purchase(
        appPool, partner, "midnight", { paymentSource: "promo" });
    check("E2 promo cue purchase: promo debited, wallet untouched",
        cueBuy.ok && cueBuy.paymentSource === "promo" &&
        cueBuy.promoBalanceUnits === 15_600_000 &&
        (await walletOf(partner)).available ===
            walletBefore.available &&
        await walletTxCount(partner) === txBefore &&
        await num(
            `SELECT COUNT(*)::int AS n FROM cue_skin_purchases
              WHERE user_id = $1 AND skin_id = 'midnight'`,
            [partner]) === 1);

    const cueAgain = await CueSkinService.purchase(
        appPool, partner, "midnight", { paymentSource: "promo" });
    const boardBuy = await BoardDesignService.purchase(
        appPool, partner, "walnut", { paymentSource: "promo" });
    const realPromoBuy = await CueSkinService.purchase(
        appPool, real, "crimson", { paymentSource: "promo" });
    check("E3 repeat ALREADY_OWNED; board promo works; player refused",
        cueAgain.error === "ALREADY_OWNED" &&
        boardBuy.ok && boardBuy.promoBalanceUnits === 10_600_000 &&
        realPromoBuy.ok === false &&
        (realPromoBuy.error === "ITEM_NOT_PROMO_ELIGIBLE" ||
            realPromoBuy.error === "NOT_INFLUENCER"));

    const withdraw = await reserveWithdrawal(partner, {
        amount: 1 * U, currency: "USDT",
        idempotencyKey: `inf-test-${Date.now()}`
    }, { db: appPool });
    check("E4 withdraw refused at service layer for partner",
        withdraw.success === false &&
        withdraw.reason === "PARTNER_ACCOUNT_NOT_WITHDRAWABLE" &&
        (await walletOf(partner)).locked === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
              WHERE user_id = $1`, [partner]) === 0,
        JSON.stringify(withdraw));

    section("F. entry guards + routing");

    const challenges = new ChallengeService();
    const paidCreate = await challenges.create({
        creatorId: partner, category: CATEGORIES.DUEL,
        entryFeeUnits: 1 * U
    });
    const freeCreate = await challenges.create({
        creatorId: partner, category: CATEGORIES.PRACTICE,
        entryFeeUnits: 0
    });
    check("F1 paid challenge create refused; practice open",
        paidCreate.ok === false &&
        paidCreate.reason === "PARTNER_ACCOUNT" &&
        freeCreate.ok === true,
        JSON.stringify({ paidCreate, freeCreate }));

    const realChallenge = await challenges.create({
        creatorId: real, category: CATEGORIES.DUEL,
        entryFeeUnits: 1 * U
    });
    const partnerJoin = await challenges.join({
        challengeId: realChallenge.challenge.id,
        userId: partner,
        ipAddress: "10.9.9.1", userAgent: "ua-partner"
    });
    check("F2 partner join of paid challenge refused",
        realChallenge.ok === true &&
        partnerJoin.ok === false &&
        partnerJoin.reason === "PARTNER_ACCOUNT",
        JSON.stringify(partnerJoin));

    // Seated-then-marked: real2 creates paid, gets marked,
    // then a real joiner must be refused.
    const seatedChallenge = await challenges.create({
        creatorId: real2, category: CATEGORIES.DUEL,
        entryFeeUnits: 1 * U
    });
    await svc.markInfluencer(db, real2, admin, "seated test");
    const realJoin = await challenges.join({
        challengeId: seatedChallenge.challenge.id,
        userId: real,
        ipAddress: "10.9.9.2", userAgent: "ua-real"
    });
    check("F3 seated-then-marked creator blocks real joiner",
        seatedChallenge.ok === true &&
        realJoin.ok === false &&
        realJoin.reason === "PARTNER_ACCOUNT",
        JSON.stringify(realJoin));
    await svc.unmarkInfluencer(db, real2, admin, "seated test done");

    const paidTourney = await TournamentService.create(
        { name: "Partner Guard Cup", entryFeeUnits: 1 * U,
            maxPlayers: 4 },
        { db: appPool });
    const freeTourney = await TournamentService.create(
        { name: "Partner Free Cup", entryFeeUnits: 0,
            maxPlayers: 4 },
        { db: appPool });
    const tourneyPaid = await TournamentService.register(
        paidTourney.id, partner, { db: appPool });
    const tourneyFree = await TournamentService.register(
        freeTourney.id, partner, { db: appPool });
    check("F4 paid tournament refused; free tournament open",
        tourneyPaid.success === false &&
        tourneyPaid.reason === "PARTNER_ACCOUNT" &&
        tourneyFree.success === true,
        JSON.stringify({ tourneyPaid, tourneyFree }));

    const routePaid = await svc.routeForQueue(
        db, partner, { entryFeeUnits: 1 * U });
    const routeFree = await svc.routeForQueue(
        db, partner, { entryFeeUnits: 0 });
    const routeReal = await svc.routeForQueue(
        db, real, { entryFeeUnits: 1 * U });
    const pairingPaid = await svc.pairingAllowed(
        db, partner, real, { entryFeeUnits: 1 * U });
    const pairingFree = await svc.pairingAllowed(
        db, partner, real, { entryFeeUnits: 0 });
    check("F5 routing: paid partner queue is bot-fill only",
        routePaid.route === "BOT_FILL_ONLY" &&
        routePaid.override?.max === 0.65 &&
        routeFree.route === "NORMAL" &&
        routeFree.override === null &&
        routeReal.route === "NORMAL" &&
        pairingPaid.allowed === false &&
        pairingFree.allowed === true);

    section("G. total_winnings + append-only + audit");

    const client = await appPool.connect();
    let prizeRecorded;
    try {
        await client.query("BEGIN");
        prizeRecorded = await RankingService.recordPrizeWinnings(
            client, partner, 10 * U);
        await client.query("COMMIT");
    } finally {
        client.release();
    }
    check("G1 promo-era prize does not increment total_winnings",
        prizeRecorded === false &&
        Number((await one(
            "SELECT total_winnings FROM users WHERE id = $1",
            [partner])).total_winnings) === 999 * U);

    const appendOnly = async (sql, params) => {
        try {
            await db.query(sql, params);
            return false;
        } catch (error) {
            return /append-only/.test(error.message);
        }
    };
    check("G2 promo/audit/match-log rows are append-only",
        await appendOnly(
            `UPDATE promo_transactions SET amount_units = 1
              WHERE user_id = $1`, [partner]) &&
        await appendOnly(
            `DELETE FROM influencer_audit WHERE user_id = $1`,
            [partner]) &&
        await appendOnly(
            `DELETE FROM influencer_match_log WHERE user_id = $1`,
            [partner]));

    const detail = await svc.getInfluencerDetail(db, partner);
    const actions = detail.audit.map((a) => a.action);
    check("G3 audit trail covers mark/override/grant/revoke",
        detail.ok &&
        ["MARK", "SET_OVERRIDE", "GRANT", "REVOKE",
            "SUSPEND_BOOST", "RESUME_BOOST"]
            .every((a) => actions.includes(a)) &&
        detail.audit.every((a) => a.reason),
        JSON.stringify(actions));

    section("H. kill-switch + unmark");

    await svc.updateInfluencerConfig(
        db, { programEnabled: false }, admin,
        "kill-switch test");
    check("H1 kill-switch: boost, grant, shop-spend all inert",
        (await svc.effectiveWinTarget(
            db, partner, { opponentKind: "BOT" })).override === null &&
        (await svc.grantPromo(db, partner, U, admin, "test"))
            .error === "PROGRAM_DISABLED" &&
        (await CueSkinService.purchase(
            appPool, partner, "crimson",
            { paymentSource: "promo" })).error ===
            "PROGRAM_DISABLED" &&
        (await svc.routeForQueue(
            db, partner, { entryFeeUnits: 1 * U })).route ===
            "BOT_FILL_ONLY");

    const unmarked = await svc.unmarkInfluencer(
        db, partner, admin, "program paused (test)");
    const afterUnmark = await svc.getInfluencerDetail(db, partner);
    check("H2 unmark clears override; promo stays unspendable",
        unmarked.ok &&
        afterUnmark.influencer.accountType === "player" &&
        afterUnmark.influencer.winTargetOverride === null &&
        afterUnmark.influencer.promoBalanceUnits === 10_600_000 &&
        (await svc.isInfluencer(db, partner)) === false);

    section("I. admin HTTP (PLATFORM_ADMIN gate)");

    await db.query(
        `INSERT INTO user_authorities (user_id, authority)
         VALUES ($1, 'PLATFORM_ADMIN')`, [admin]);
    const AuthService =
        (await import("../services/AuthService.js")).default;
    const { createAdminRouter } = await import(
        "../routes/admin.routes.js");

    const app = express();
    app.use(express.json());
    app.use("/api/admin",
        createAdminRouter({ db: appPool }));
    server = app.listen(0);
    const base =
        `http://127.0.0.1:${server.address().port}/api/admin`;
    const adminToken = AuthService._signAccessToken(
        { id: admin, username: "boss" });
    const playerToken = AuthService._signAccessToken(
        { id: real, username: "pat" });
    const call = async (path, { token, method = "GET", body } = {}) => {
        const res = await fetch(base + path, {
            method,
            headers: {
                "Content-Type": "application/json",
                ...(token
                    ? { Authorization: `Bearer ${token}` } : {})
            },
            body: body ? JSON.stringify(body) : undefined
        });
        return { status: res.status, body: await res.json() };
    };

    const anon = await call("/influencers");
    const asPlayer = await call("/influencers", { token: playerToken });
    const asAdmin = await call("/influencers", { token: adminToken });
    check("I1 gate: anon 401, player 403, admin 200 + config",
        anon.status === 401 &&
        asPlayer.status === 403 &&
        asAdmin.status === 200 &&
        asAdmin.body.config.programEnabled === false &&
        Array.isArray(asAdmin.body.influencers),
        JSON.stringify({ anon: anon.status,
            asPlayer: asPlayer.status, asAdmin: asAdmin.status }));

    const httpEnable = await call("/influencers/config", {
        token: adminToken, method: "PUT",
        body: { programEnabled: true, reason: "http test enable" }
    });
    const httpMark = await call(`/influencers/${partner}/mark`, {
        token: adminToken, method: "POST",
        body: { reason: "http test mark" }
    });
    const httpGrantNoReason =
        await call(`/influencers/${partner}/grant`, {
            token: adminToken, method: "POST",
            body: { amountUnits: U }
        });
    const httpGrant = await call(`/influencers/${partner}/grant`, {
        token: adminToken, method: "POST",
        body: { amountUnits: U, reason: "http test grant" }
    });
    check("I2 HTTP enable + mark + grant (reason enforced)",
        httpEnable.status === 200 &&
        httpMark.status === 200 &&
        httpMark.body.influencer.accountType === "influencer" &&
        httpGrantNoReason.status === 400 &&
        httpGrant.status === 200 &&
        httpGrant.body.promoBalanceUnits === 11_600_000,
        JSON.stringify({ httpEnable, httpMark, httpGrant }));

    // Leave the scratch program disabled, as shipped.
    await svc.updateInfluencerConfig(
        db, { programEnabled: false }, admin, "test cleanup");

} finally {

    if (server) {
        await new Promise((r) => server.close(r));
    }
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
