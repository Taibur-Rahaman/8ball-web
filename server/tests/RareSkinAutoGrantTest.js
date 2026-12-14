// ============================================================
// RARE-SKIN AUTO-GRANT BY LIFETIME SHOP SPEND - REAL POSTGRESQL
// (2026-12-14, plan §12)
// ============================================================
//
// RARITY_TIERS existed in config since 2026-12-12 but nothing
// granted the skin. RareSkinService now grants each crossed
// tier once (temporary, SPEND_SKIN_DAYS), hooked behind a
// SAVEPOINT into CueSkinService.purchase and
// BoardDesignService.purchase.
//
// ---- THE CLAIMS UNDER TEST ----
//   1. Below the first threshold: purchase works, no skin.
//   2. Crossing rare (10 USDT lifetime shop spend) grants neon
//      once (claim row + temporary skin, source SPEND_RARITY).
//   3. Idempotent: later purchases grant nothing more and do
//      not extend the expiry.
//   4. Crossing epic (50 USDT) grants royal-gold as its own
//      tier; legendary (200) is unreachable in today's catalog.
//   5. A pre-existing spender (rows from before this wiring)
//      is granted on their next purchase (no backfill job).
//   6. Failure isolation: a throwing grant hook (real DB fault
//      inside the savepoint) never rolls back the purchase,
//      burns no claim, and the next purchase grants.
//   7. Money conservation: balances move only by the prices;
//      the grant writes no wallet/ledger/coin rows. Contest /
//      elite-gift board rows never count as spend.
//
// Disposable scratch database via the existing harness;
// dropped in `finally`. With no PostgreSQL reachable this
// exits 2 having run NO assertions - SKIPPED, not PASS.
//
// Run: node server/tests/RareSkinAutoGrantTest.js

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
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const USDT = 1_000_000;
const START = 500 * USDT;

console.log("\nRARE SKIN AUTO-GRANT\n");

// ============================================================
// PURE CONFIG - no database needed
// ============================================================

const {
    RARITY_TIERS, SPEND_SKIN_DAYS, TEMP_SKIN_SOURCES, BOARD_DESIGNS
} = await import("../config/rewards.js");
const { CUE_SKINS } = await import("../config/cueSkins.js");

section("P. config shape");

check("P1 SPEND_RARITY is an admitted temporary-skin source",
    TEMP_SKIN_SOURCES.includes("SPEND_RARITY"));

check("P2 tiers are rare 10 / epic 50 / legendary 200, 7 days",
    RARITY_TIERS[1].minSpendUnits === 10 * USDT &&
    RARITY_TIERS[2].minSpendUnits === 50 * USDT &&
    RARITY_TIERS[3].minSpendUnits === 200 * USDT &&
    SPEND_SKIN_DAYS === 7);

const catalogSpend =
    CUE_SKINS.reduce((sum, s) => sum + s.priceUnits, 0) +
    BOARD_DESIGNS.reduce((sum, d) => sum + d.priceUnits, 0);

check("P3 whole shop today is 64 USDT: epic reachable, " +
    "legendary not (recorded limit)",
    catalogSpend === 64 * USDT &&
    catalogSpend >= RARITY_TIERS[2].minSpendUnits &&
    catalogSpend < RARITY_TIERS[3].minSpendUnits,
    String(catalogSpend));

// ============================================================
// DATABASE
// ============================================================

const productionName = originalDatabaseName();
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

    const CueSkinService =
        (await import("../services/CueSkinService.js")).default;
    const BoardDesignService =
        (await import("../services/BoardDesignService.js")).default;
    const RareSkinService =
        (await import("../services/RareSkinService.js")).default;

    appPool = (await import("../config/database.js")).default;
    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];
    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser(balance = START) {
        seq += 1;
        const tag = `rsa_${seq}_${Date.now()}`;
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);
        const id = created.rows[0].id;
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, balance]);
        // Ledger head the purchase path appends from.
        await db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description)
             VALUES ($1, 'DEPOSIT', $2, 0, $2, 'test seed')`,
            [id, balance]);
        return id;
    }

    const balanceOf = async (userId) =>
        Number((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [userId])).available_balance);

    const claimsOf = (userId) => num(
        `SELECT COUNT(*)::int AS n
         FROM rare_skin_grants WHERE user_id = $1`, [userId]);

    const skinOf = (userId, skinId) => one(
        `SELECT skin_id, source, expires_at FROM temporary_skins
         WHERE user_id = $1 AND skin_id = $2`, [userId, skinId]);

    const ledgerCount = (userId) => num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE user_id = $1`, [userId]);

    section("A. below threshold, then crossing rare");

    const a = await makeUser();
    const buy1 = await BoardDesignService.purchase(
        appPool, a, "walnut"); // 5 USDT

    check("A1 below 10 USDT: purchase ok, no grant",
        buy1.ok === true && buy1.rareSkins.length === 0 &&
        await claimsOf(a) === 0 && !(await skinOf(a, "neon")),
        JSON.stringify(buy1));

    const buy2 = await BoardDesignService.purchase(
        appPool, a, "mahogany"); // +10 = 15 USDT lifetime

    check("A2 crossing rare grants neon once, in the result",
        buy2.ok === true && buy2.rareSkins.length === 1 &&
        buy2.rareSkins[0].tier === "rare" &&
        buy2.rareSkins[0].skinId === "neon" &&
        await claimsOf(a) === 1,
        JSON.stringify(buy2));

    const neonA = await skinOf(a, "neon");

    check("A3 temporary skin row, source SPEND_RARITY, ~7 days",
        neonA && neonA.source === "SPEND_RARITY" &&
        Math.abs(new Date(neonA.expires_at).getTime() -
            (Date.now() + 7 * 86_400_000)) < 60_000,
        JSON.stringify(neonA));

    check("A4 claim records lifetime spend at grant time",
        Number((await one(
            `SELECT spend_units FROM rare_skin_grants
             WHERE user_id = $1`, [a])).spend_units) === 15 * USDT);

    section("B. idempotency: later purchases extend nothing");

    const expiryBefore = new Date(neonA.expires_at).getTime();
    const buy3 = await CueSkinService.purchase(
        appPool, a, "crimson"); // +1 USDT

    check("B1 next purchase grants nothing, expiry unchanged",
        buy3.ok === true && buy3.rareSkins.length === 0 &&
        await claimsOf(a) === 1 &&
        new Date((await skinOf(a, "neon")).expires_at).getTime() ===
            expiryBefore,
        JSON.stringify(buy3));

    const again = await RareSkinService.grantForLifetimeSpend(
        db, { userId: a });

    check("B2 direct re-evaluation is ALREADY_GRANTED",
        again.granted.length === 0 &&
        again.reason === "ALREADY_GRANTED" &&
        again.spendUnits === 16 * USDT,
        JSON.stringify(again));

    section("C. crossing epic grants its own tier");

    // a: 16 spent. midnight-blue 15 -> 31, royal-gold-board 25
    // -> 56, crossing epic (50) on the second.
    await BoardDesignService.purchase(appPool, a, "midnight-blue");
    const buyEpic = await BoardDesignService.purchase(
        appPool, a, "royal-gold-board");

    check("C1 epic grants royal-gold, rare claim untouched",
        buyEpic.ok === true && buyEpic.rareSkins.length === 1 &&
        buyEpic.rareSkins[0].tier === "epic" &&
        buyEpic.rareSkins[0].skinId === "royal-gold" &&
        await claimsOf(a) === 2 &&
        (await skinOf(a, "royal-gold")).source === "SPEND_RARITY",
        JSON.stringify(buyEpic));

    check("C2 no legendary claim (200 unreachable today)",
        await num(
            `SELECT COUNT(*)::int AS n FROM rare_skin_grants
             WHERE user_id = $1 AND tier = 'legendary'`, [a]) === 0);

    section("D. pre-existing spender granted on next purchase");

    const d = await makeUser();
    // Rows as they would exist from before this wiring: 15 USDT
    // of board spend, no claim, no skin.
    await db.query(
        `INSERT INTO board_design_purchases
             (user_id, design_id, price_units, source)
         VALUES ($1, 'mahogany', $2, 'PURCHASE'),
                ($1, 'walnut', $3, 'PURCHASE')`,
        [d, 10 * USDT, 5 * USDT]);

    const buyD = await CueSkinService.purchase(
        appPool, d, "midnight"); // +1 -> 16 lifetime

    check("D1 backfill on next purchase, no job needed",
        buyD.ok === true && buyD.rareSkins.length === 1 &&
        buyD.rareSkins[0].tier === "rare" &&
        await claimsOf(d) === 1,
        JSON.stringify(buyD));

    section("E. failure isolation: grant throws, purchase stands");

    const e = await makeUser();
    await BoardDesignService.purchase(appPool, e, "walnut");
    const balanceBeforeE = await balanceOf(e);
    const ledgerBeforeE = await ledgerCount(e);

    const buyE = await BoardDesignService.purchase(
        appPool, e, "mahogany", {
            rareSkinGrant: async (client) => {
                // A real database fault inside the hook, so the
                // savepoint - not just a JS catch - is what
                // saves the purchase.
                await client.query(
                    "SELECT * FROM no_such_reward_table");
                return { granted: [{ tier: "rare" }] };
            }
        });

    check("E1 purchase commits despite the throwing grant hook",
        buyE.ok === true && buyE.rareSkins.length === 0 &&
        await balanceOf(e) === balanceBeforeE - 10 * USDT &&
        await ledgerCount(e) === ledgerBeforeE + 1,
        JSON.stringify(buyE));

    check("E2 no claim burned, no skin left behind",
        await claimsOf(e) === 0 && !(await skinOf(e, "neon")));

    const buyE2 = await CueSkinService.purchase(
        appPool, e, "ocean"); // next purchase retries naturally

    check("E3 next purchase grants the tier for real",
        buyE2.ok === true && buyE2.rareSkins.length === 1 &&
        buyE2.rareSkins[0].tier === "rare" &&
        await claimsOf(e) === 1,
        JSON.stringify(buyE2));

    section("F. spend definition + money conservation");

    const f = await makeUser();
    // Free board rows must never count, even with a price_units
    // value a future bug might write.
    await db.query(
        `INSERT INTO board_design_purchases
             (user_id, design_id, price_units, source)
         VALUES ($1, 'royal-gold-board', $2, 'ELITE_GIFT'),
                ($1, 'contest-abcdef0123456789', $2, 'CONTEST')`,
        [f, 100 * USDT]);

    const spendF = await RareSkinService.lifetimeSpendUnits(db, f);
    const evalF = await RareSkinService.grantForLifetimeSpend(
        db, { userId: f });

    check("F1 elite-gift/contest rows are not spend",
        spendF === 0 && evalF.reason === "BELOW_THRESHOLD" &&
        await claimsOf(f) === 0);

    check("F2 invalid identity refuses without a query result",
        (await RareSkinService.grantForLifetimeSpend(
            db, { userId: "not-a-uuid" })).reason ===
            "INVALID_IDENTITY");

    // a spent 5+10+1+15+25 = 56; balance and ledger must show
    // exactly the five prices and nothing for the two grants.
    check("F3 a's balance moved only by the five prices",
        await balanceOf(a) === START - 56 * USDT &&
        await ledgerCount(a) === 1 + 5);

    check("F4 grant wrote no coin rows anywhere",
        await num(
            `SELECT COUNT(*)::int AS n FROM coin_transactions`) ===
            0);

    section("G. migration 058 shape");

    check("G1 migration 058 is recorded",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '058_rare_skin_auto_grant.sql'`) === 1);

    check("G2 temporary_skins CHECK admits SPEND_RARITY",
        String((await one(
            `SELECT pg_get_constraintdef(oid) AS def
             FROM pg_constraint
             WHERE conname = 'temporary_skins_source_check'`)).def)
            .includes("SPEND_RARITY"));

    check("G3 granted skin shows owned in the cue inventory",
        (await CueSkinService.list(db, a)).skins
            .find((s) => s.id === "neon").owned === true);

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
