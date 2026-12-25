// ============================================================
// TRANSACTION-AWARE WALLET CREDIT - REAL POSTGRESQL
// ============================================================
//
// Phase 010 Stage 4. WalletService.credit() can now run inside a
// transaction its CALLER owns, so a future credit processor can
// commit the balance, the ledger row and a payment event's
// terminal state together or not at all.
//
// ---- THE FOUR CLAIMS ----
//   1. Every existing calling style behaves exactly as before.
//   2. When a client is supplied it is USED - no second
//      connection, no nested BEGIN, no COMMIT or ROLLBACK the
//      caller did not ask for, no premature release.
//   3. provider/external_id reach the ledger, and a duplicate is
//      refused by the EXISTING unique index from migration 007 -
//      not by any new mechanism.
//   4. The balance and the ledger row are atomic: a ROLLBACK
//      loses both, a COMMIT keeps both.
//
// ---- WHAT THIS FILE DOES NOT DO ----
// It credits nothing from a payment event, resolves no deposit
// intent and touches no webhook. Stage 5 does not exist yet.
//
// ---- DATABASE SAFETY ----
// Disposable scratch database via the existing harness.
// redirectProcessToScratch runs before any application import.
// Dropped in `finally`, pass or fail.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this exits 2 having run NO
// assertions.
//
// Run: node server/tests/WalletCreditTransactionTest.js

import "dotenv/config";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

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

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const ONE_USDT = 1_000_000;
const START = 50 * ONE_USDT;

console.log("\nTRANSACTION-AWARE WALLET CREDIT\n");

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO credit assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about transaction\n" +
        "  ownership, atomicity or external identity is\n" +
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

    // MUST precede every application import below.
    redirectProcessToScratch(scratch);

    const WalletService =
        (await import("../services/WalletService.js")).default;

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const tag = `wct_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const id = created.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, START]);

        return id;

    }

    const balanceOf = async (userId) =>
        String((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [userId])).available_balance);

    const lockedOf = async (userId) =>
        String((await one(
            `SELECT locked_balance FROM wallets
             WHERE user_id = $1`, [userId])).locked_balance);

    const ledgerCount = async (userId) =>
        num(`SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [userId]);

    const threw = async (fn) => {
        try {
            await fn();
            return null;
        } catch (error) {
            return error;
        }
    };

    section("0. the service is pointed at the scratch database");

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("0a the service Pool is on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    check("0b it is NOT the configured production database",
        here.rows[0].db !== productionName,
        `${here.rows[0].db} vs ${productionName}`);

    // ---- RE-POINTED, NOT DELETED ----
    //
    // This asserted that no migration 011 existed, which was the
    // right claim while Phase 010 owned the newest schema: it
    // proved the deposit work needed no further migration.
    //
    // Phase 011 Stage 1 legitimately adds 011_withdrawals.sql. The
    // claim being made here was never "011 must not exist" - it
    // was "Phase 010 added no schema of its own beyond 010". That
    // is what is now asserted: 011 is the withdrawals table, and
    // nothing in the deposit path depends on it.
    check("0c migration 011 is withdrawals - 007 already had the index",
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.startsWith("011"))
            .join(",") === "011_withdrawals.sql" &&
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.startsWith("010"))
            .join(",") === "010_deposit_intents.sql");

    // ========================================================
    section("A. the existing calling style is unchanged");
    // ========================================================

    const alice = await makeUser();

    // Exactly the five positional arguments wallet.routes.js:238
    // passes today.
    const wallet = await WalletService.credit(
        alice, 3 * ONE_USDT, "DEPOSIT", null,
        "Development test credit");

    check("A1 it returns the updated wallet row",
        wallet && String(wallet.available_balance) ===
            String(START + 3 * ONE_USDT),
        JSON.stringify(wallet && wallet.available_balance));

    check("A2 the balance moved by exactly the amount",
        await balanceOf(alice) === String(START + 3 * ONE_USDT));

    check("A3 locked_balance is untouched",
        await lockedOf(alice) === "0");

    check("A4 exactly one ledger row",
        await ledgerCount(alice) === 1);

    const aliceRow = await one(
        `SELECT * FROM wallet_transactions WHERE user_id = $1`,
        [alice]);

    check("A5 the ledger row is unchanged in shape",
        aliceRow.type === "DEPOSIT" &&
        String(aliceRow.amount) === String(3 * ONE_USDT) &&
        String(aliceRow.balance_before) === String(START) &&
        String(aliceRow.balance_after) ===
            String(START + 3 * ONE_USDT) &&
        aliceRow.reference_id === null &&
        aliceRow.description === "Development test credit",
        JSON.stringify(aliceRow));

    check("A6 provider and external_id default to NULL - an " +
        "internal transfer is unaffected",
        aliceRow.provider === null && aliceRow.external_id === null);

    check("A7 the default type is still DEPOSIT",
        (await (async () => {
            const u = await makeUser();
            await WalletService.credit(u, ONE_USDT);
            return one(`SELECT type FROM wallet_transactions
                        WHERE user_id = $1`, [u]);
        })()).type === "DEPOSIT");

    check("A8 a non-integer amount still throws, before any lock",
        (await threw(() =>
            WalletService.credit(alice, 1.5))) !== null &&
        (await threw(() =>
            WalletService.credit(alice, 0))) !== null &&
        (await threw(() =>
            WalletService.credit(alice, -1))) !== null);

    check("A9 a missing wallet still throws",
        (await threw(() =>
            WalletService.credit(
                "00000000-0000-0000-0000-000000000000",
                ONE_USDT))) !== null);

    check("A10 the rejected attempts wrote nothing",
        await ledgerCount(alice) === 1 &&
        await balanceOf(alice) === String(START + 3 * ONE_USDT));

    // ========================================================
    section("B-D. a supplied client is used, and only used");
    // ========================================================

    const bob = await makeUser();

    // ---- C: prove no second connection is checked out ----
    //
    // The application pool's idle count is the observable. If
    // credit() called pool.connect() it would take a connection
    // from this pool while ours is already held.
    const client = await appPool.connect();

    const idleBefore = appPool.idleCount;
    const totalBefore = appPool.totalCount;

    await client.query("BEGIN");

    const inTransaction = await WalletService.credit(
        bob, 4 * ONE_USDT, "DEPOSIT", null, "inside a caller txn",
        { client });

    check("B1 credit() succeeded on the caller's client",
        inTransaction &&
        String(inTransaction.available_balance) ===
            String(START + 4 * ONE_USDT),
        JSON.stringify(inTransaction));

    check("C1 no additional pool connection was checked out",
        appPool.totalCount === totalBefore &&
        appPool.idleCount === idleBefore,
        `total ${totalBefore}->${appPool.totalCount}, ` +
        `idle ${idleBefore}->${appPool.idleCount}`);

    // ---- D: the work is INVISIBLE outside the transaction ----
    //
    // This is the real proof that no COMMIT was issued. A
    // separate pool reading the same row sees the pre-credit
    // value because the caller has not committed yet.
    check("D1 the credit is NOT visible outside the open " +
        "transaction - credit() did not COMMIT",
        await balanceOf(bob) === String(START),
        "credit() committed a transaction it does not own");

    check("D2 nor is the ledger row visible yet",
        await ledgerCount(bob) === 0);

    // ---- the caller's client is still usable ----
    const stillAlive = await client.query("SELECT 1 AS ok");

    check("D3 the caller's client was not released or closed",
        stillAlive.rows[0].ok === 1);

    // More work in the SAME transaction, after credit().
    await client.query(
        `INSERT INTO payment_events (
             provider, external_id, amount, currency, status)
         VALUES ('TESTRAIL', $1, $2, 'USDT', 'RECEIVED')`,
        [`tx_same_txn_${Date.now()}`, 4 * ONE_USDT]);

    await client.query("COMMIT");

    check("D4 after the CALLER commits, the credit is visible",
        await balanceOf(bob) === String(START + 4 * ONE_USDT));

    check("D5 and its ledger row landed",
        await ledgerCount(bob) === 1);

    check("D6 the caller's own later work committed with it",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`) === 1);

    client.release();

    // ========================================================
    section("E-F. external identity reaches the ledger");
    // ========================================================

    const carol = await makeUser();
    const externalId = `tx_ext_${Date.now()}`;

    await WalletService.credit(
        carol, 6 * ONE_USDT, "DEPOSIT", null, "external credit",
        { provider: "TESTRAIL", externalId });

    const carolRow = await one(
        `SELECT * FROM wallet_transactions WHERE user_id = $1`,
        [carol]);

    check("E1 provider was persisted",
        carolRow.provider === "TESTRAIL", carolRow.provider);

    check("E2 external_id was persisted",
        carolRow.external_id === externalId, carolRow.external_id);

    check("E3 the balance arithmetic is unchanged by it",
        await balanceOf(carol) === String(START + 6 * ONE_USDT) &&
        Number(carolRow.balance_after) -
            Number(carolRow.balance_before) === 6 * ONE_USDT,
        `${carolRow.balance_before} -> ${carolRow.balance_after}`);

    check("F1 a caller passing neither still writes NULLs",
        (await (async () => {
            const u = await makeUser();
            await WalletService.credit(u, ONE_USDT, "BONUS");
            return one(`SELECT provider, external_id
                        FROM wallet_transactions
                        WHERE user_id = $1`, [u]);
        })()).provider === null);

    // An external_id without a provider is refused BEFORE a lock.
    const unpaired = await threw(() =>
        WalletService.credit(carol, ONE_USDT, "DEPOSIT", null, "",
            { externalId: "tx_no_provider" }));

    check("F2 an external_id with no provider is refused",
        unpaired !== null &&
        /provider/i.test(unpaired.message),
        unpaired && unpaired.message);

    check("F3 and wrote nothing",
        await ledgerCount(carol) === 1 &&
        await balanceOf(carol) === String(START + 6 * ONE_USDT));

    // ========================================================
    section("G. duplicates are refused by the 007 index");
    // ========================================================

    const dave = await makeUser();
    const shared = `tx_dup_${Date.now()}`;

    await WalletService.credit(
        dave, 2 * ONE_USDT, "DEPOSIT", null, "first",
        { provider: "TESTRAIL", externalId: shared });

    const balanceAfterFirst = await balanceOf(dave);

    const duplicate = await threw(() =>
        WalletService.credit(
            dave, 2 * ONE_USDT, "DEPOSIT", null, "replay",
            { provider: "TESTRAIL", externalId: shared }));

    check("G1 the duplicate was refused",
        duplicate !== null, "the duplicate was accepted");

    check("G2 by the EXISTING unique index, not a new mechanism",
        duplicate && duplicate.code === "23505" &&
        duplicate.constraint ===
            "idx_wallet_transactions_external_identity",
        duplicate && `${duplicate.code} ${duplicate.constraint}`);

    check("G3 the balance is byte-for-byte unchanged - the " +
        "rollback undid the credit too",
        await balanceOf(dave) === balanceAfterFirst,
        `${balanceAfterFirst} -> ${await balanceOf(dave)}`);

    check("G4 still exactly one ledger row",
        await ledgerCount(dave) === 1);

    check("G5 the same external id under a DIFFERENT provider is " +
        "accepted",
        (await threw(() =>
            WalletService.credit(
                dave, ONE_USDT, "DEPOSIT", null, "other rail",
                { provider: "OTHERRAIL", externalId: shared })))
        === null);

    check("G6 a different external id on the same provider is " +
        "accepted",
        (await threw(() =>
            WalletService.credit(
                dave, ONE_USDT, "DEPOSIT", null, "next",
                { provider: "TESTRAIL",
                    externalId: `${shared}_b` }))) === null);

    // ========================================================
    section("H-J. atomicity across the caller's boundary");
    // ========================================================

    const erin = await makeUser();

    // ---- H: ROLLBACK loses BOTH ----
    const rollbackClient = await appPool.connect();

    await rollbackClient.query("BEGIN");

    await WalletService.credit(
        erin, 9 * ONE_USDT, "DEPOSIT", null, "will be rolled back",
        { client: rollbackClient });

    // Visible inside the transaction...
    const insideView = await rollbackClient.query(
        `SELECT available_balance FROM wallets WHERE user_id = $1`,
        [erin]);

    check("H1 the credit is visible INSIDE the transaction",
        String(insideView.rows[0].available_balance) ===
            String(START + 9 * ONE_USDT));

    await rollbackClient.query("ROLLBACK");

    rollbackClient.release();

    check("H2 after ROLLBACK the balance is unchanged",
        await balanceOf(erin) === String(START),
        await balanceOf(erin));

    check("H3 and NO ledger row survives",
        await ledgerCount(erin) === 0);

    check("H4 locked_balance untouched throughout",
        await lockedOf(erin) === "0");

    // ---- I: COMMIT keeps BOTH ----
    const commitClient = await appPool.connect();

    await commitClient.query("BEGIN");

    await WalletService.credit(
        erin, 7 * ONE_USDT, "DEPOSIT", null, "will commit",
        { client: commitClient,
            provider: "TESTRAIL",
            externalId: `tx_commit_${Date.now()}` });

    await commitClient.query("COMMIT");

    commitClient.release();

    check("I1 after COMMIT the balance moved exactly once",
        await balanceOf(erin) === String(START + 7 * ONE_USDT));

    check("I2 exactly one ledger row",
        await ledgerCount(erin) === 1);

    check("I3 carrying the external identity",
        (await one(`SELECT provider FROM wallet_transactions
                    WHERE user_id = $1`, [erin])).provider ===
            "TESTRAIL");

    // ---- J: a failure LATER in the caller's transaction also
    // unwinds the credit. This is the property the future
    // processor depends on.
    const frank = await makeUser();

    const failLater = await appPool.connect();

    await failLater.query("BEGIN");

    await WalletService.credit(
        frank, 5 * ONE_USDT, "DEPOSIT", null, "doomed",
        { client: failLater });

    const laterFailure = await threw(() =>
        failLater.query(
            `INSERT INTO payment_events (
                 provider, external_id, amount, currency, status)
             VALUES ('TESTRAIL', 'tx_j', -1, 'USDT', 'RECEIVED')`));

    check("J1 an unrelated later statement failed as intended",
        laterFailure !== null && laterFailure.code === "23514",
        laterFailure && laterFailure.code);

    await failLater.query("ROLLBACK");

    failLater.release();

    check("J2 the credit was unwound by the CALLER's rollback",
        await balanceOf(frank) === String(START),
        await balanceOf(frank));

    check("J3 with no ledger row left behind",
        await ledgerCount(frank) === 0);

    // ========================================================
    section("K-M. nothing else was disturbed");
    // ========================================================

    check("K1 no escrow row was ever created",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    check("L1 no tournament row was ever created",
        await num(
            `SELECT COUNT(*)::int AS n FROM tournaments`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM tournament_players`)
        === 0);

    check("L2 no match row was ever created",
        await num(
            `SELECT COUNT(*)::int AS n FROM matches`) === 0);

    check("M1 no payment event was credited or resolved",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE status <> 'RECEIVED'
             OR user_id IS NOT NULL
             OR deposit_intent_id IS NOT NULL`) === 0);

    check("M2 no deposit intent was created or consumed",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents`) === 0);

    // Every wallet's ledger head still equals its balance.
    check("M3 every wallet reconciles against its ledger",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets w
             WHERE EXISTS (
                 SELECT 1 FROM wallet_transactions t
                 WHERE t.user_id = w.user_id)
             AND w.available_balance <> (
                 SELECT t.balance_after
                 FROM wallet_transactions t
                 WHERE t.user_id = w.user_id
                 ORDER BY t.created_at DESC, t.id DESC
                 LIMIT 1)`) === 0,
        "a wallet balance disagrees with its ledger head");

    // ========================================================
    section("N. static: Stage 4 stayed inside its boundary");
    // ========================================================

    const walletRaw = read("server/services/WalletService.js");

    const walletSource = walletRaw
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    // Step414: + BonusWalletService (bonus split at lockFunds);
    // still no payment module (N2).
    check("N1 WalletService imports nothing new",
        (walletRaw.match(/^import .*$/gm) || []).length === 2 &&
        /from "\.\.\/config\/database\.js"/.test(walletRaw) &&
        /from "\.\/BonusWalletService\.js"/.test(walletRaw),
        JSON.stringify(walletRaw.match(/^import .*$/gm)));

    check("N2 it imports no payment module",
        !/PaymentEvent|payments\/|paymentIntents|DepositIntent/
            .test(walletRaw));

    // ---- N3 WIDENED FOR CP180.2, NOT RELAXED ----
    //
    // Six became nine when the withdrawal accounting primitives
    // landed. The EXTRACTION is unchanged - the same
    // /^ {4}static async /gm - so the three arrivals are counted
    // the same way the original six were, including the
    // underscore-prefixed helper, which this regex has always
    // counted because it is a static async at the same
    // indentation.
    //
    //   _ledgerHead               reads balance_after of the most
    //     recent row, under the caller's lock. The PAID row's
    //     balance_before is the HEAD, not the live balance -
    //     after a reservation the two differ, because reserving
    //     writes no ledger row.
    //   settlePaidWithdrawal      locked falls, available does
    //     NOT, one negative WITHDRAW row.
    //   releaseLockedWithdrawal   locked back to available, no
    //     ledger row. FAILED and CANCELLED both.
    //
    // N3b names them, so a TENTH method cannot hide behind a
    // count that someone bumped. That is the census this
    // assertion is for: catching an unintended arrival in the
    // money chokepoint, not measuring the file.
    const WALLET_METHODS = [
        "createWallet",
        "getWallet",
        "credit",
        "debit",
        "lockFunds",
        "getTransactions",
        "_ledgerHead",
        "settlePaidWithdrawal",
        "releaseLockedWithdrawal"
    ];

    check(`N3 it still has exactly ${WALLET_METHODS.length} `
        + `methods`,
        (walletRaw.match(/^ {4}static async /gm) || []).length
            === WALLET_METHODS.length,
        String((walletRaw.match(/^ {4}static async /gm) || [])
            .length));

    check("N3b and they are exactly the reviewed nine, in order",
        JSON.stringify([...walletRaw.matchAll(
            /^ {4}static async ([A-Za-z_][\w$]*)/gm)]
            .map((m) => m[1])) === JSON.stringify(WALLET_METHODS),
        JSON.stringify([...walletRaw.matchAll(
            /^ {4}static async ([A-Za-z_][\w$]*)/gm)]
            .map((m) => m[1])));

    check("N4 no floating-point arithmetic was introduced",
        !/parseFloat|toFixed|\* *1\.0|Math\.round/.test(
            walletSource));

    check("N5 COMMIT, ROLLBACK and release are each guarded by " +
        "ownsTransaction",
        (walletSource.match(
            /if \(ownsTransaction\) \{\s*\n\s*(await client\.query\("(COMMIT|ROLLBACK)"\)|client\.release\(\))/g)
            || []).length === 3,
        "an unguarded COMMIT would commit a caller's transaction");

    check("N6 no SELECT-before-INSERT idempotency check appeared",
        !/SELECT[\s\S]{0,300}FROM wallet_transactions[\s\S]{0,300}INSERT INTO wallet_transactions/i
            .test(walletSource));

    check("N7 no provider dependency was added",
        !/stripe|coinbase|paypal|binance|@tronweb/i
            .test(read("package.json")));

    // ---- THE ROUTE TABLE, AS STAGE 4 LEFT IT ----
    //
    // Re-pointed, not relaxed. Until Phase 011 Stage 4 this was
    // the table Stage 4 INHERITED and no withdrawal route
    // existed. Stage 4 added exactly one - the authenticated
    // reservation endpoint - so the list below gains exactly one
    // row. The invariant is unchanged: the route table is an
    // exact list, and anything not on it is a new route.
    //
    // Listed rather than counted, for the reason
    // ScratchDatabaseTest gives about its own inventories: a
    // count would stay green if one route were removed and
    // another added in the same change, which is the weakest
    // property a list like this has.
    //
    // Sorted "file METHOD path", which is what the extraction
    // below produces, so a new route anywhere is a visible diff
    // rather than a number that quietly moves.
    //
    // ---- RENAMED 13 Dec 2026: STAGE4_ROUTE_INVENTORY ->
    // REVIEWED_ROUTE_INVENTORY ----
    //
    // The table is no longer what Stage 4 left: 98 reviewed
    // routes landed after it, in 21 files, each named with its
    // feature in the group comment above it (admin panel,
    // challenges, chat, clubs, destinations, OAuth, replays,
    // rewards and the rest). Every one of the 55 Stage-4 routes
    // is still present - N8b's detail prints removed: [] - so
    // the rename records growth, not replacement: the inventory
    // is still exact, and anything not on it is still a new
    // route. A route that was never reviewed does not get in
    // by being listed here; the groups name the feature that
    // reviewed each one.
    const REVIEWED_ROUTE_INVENTORY = [
        // ---- 13 Dec 2026: the admin panel. Read-mostly
        // (authenticate + PLATFORM_ADMIN); the deposits and
        // withdrawals lists are SELECTs, fairplay review and
        // player status the only writes. AdminPanelTest pins
        // the gate and the read-mostly shape.
        // ---- 14 Dec 2026: platform config (decisions #6/#8).
        // GET/PUT the fee + AI win-target bands and GET their
        // audit, same PLATFORM_ADMIN gate; PlatformConfigTest
        // pins the gate, bounds and audit. No money moves.
        // Step410 admin ops (PLATFORM_ADMIN): announcements,
        // audit, flags, support queue; bonus/void/adjust writes
        // audited, bonus non-withdrawable. Step414AdminOps pins.
        "admin.routes.js GET /announcements",
        "admin.routes.js GET /audit",
        "admin.routes.js GET /config",
        "admin.routes.js GET /config/audit",
        "admin.routes.js GET /deposits",
        "admin.routes.js GET /fairplay",
        "admin.routes.js GET /fairplay/matches/:id/shots",
        "admin.routes.js GET /fees",
        "admin.routes.js GET /flags",
        "admin.routes.js GET /live",
        "admin.routes.js GET /matches",
        "admin.routes.js GET /overview",
        "admin.routes.js GET /players",
        "admin.routes.js GET /players/:id",
        "admin.routes.js GET /support",
        "admin.routes.js GET /transactions",
        "admin.routes.js GET /withdrawals",
        "admin.routes.js POST /announcements",
        "admin.routes.js POST /announcements/:id/deactivate",
        "admin.routes.js POST /bonus/:grantId/revoke",
        "admin.routes.js POST /fairplay/:kind/:id/reviewed",
        "admin.routes.js POST /matches/:id/void",
        "admin.routes.js POST /players/:id/balance-adjust",
        "admin.routes.js POST /players/:id/bonus",
        "admin.routes.js POST /players/:id/status",
        "admin.routes.js POST /support/:id/status",
        "admin.routes.js PUT /config",
        // ---- 13 Dec 2026: operator withdrawal review
        // (take/paid/failed via WithdrawalReviewService,
        // migration 039) plus the providers list. Same admin
        // gate; the file header names it the ONE place in the
        // admin surface that moves money.
        // ---- 15 Dec 2026 (Wave 3, plan section 8): partner
        // accounts admin surface, registered inside the
        // PLATFORM_ADMIN admin router; program ships disabled
        // (kill-switch off, cap null, nobody marked).
        // InfluencerAccountsTest pins gate + audit + promo
        // ledger separation. No wallet money moves.
        "adminInfluencer.routes.js GET /influencers",
        "adminInfluencer.routes.js GET /influencers/:id",
        "adminInfluencer.routes.js GET /influencers/config",
        "adminInfluencer.routes.js GET /influencers/config/audit",
        "adminInfluencer.routes.js POST /influencers/:id/boost-suspended",
        "adminInfluencer.routes.js POST /influencers/:id/grant",
        "adminInfluencer.routes.js POST /influencers/:id/mark",
        "adminInfluencer.routes.js POST /influencers/:id/revoke",
        "adminInfluencer.routes.js POST /influencers/:id/unmark",
        "adminInfluencer.routes.js PUT /influencers/:id/override",
        "adminInfluencer.routes.js PUT /influencers/config",
        // Step410 money ops: report read; approve/verify are
        // PLATFORM_ADMIN operator actions, money OFF while the
        // payout allowlist is empty (sandbox-ready only).
        "adminWithdrawals.routes.js GET /money-report",
        "adminWithdrawals.routes.js GET /providers",
        "adminWithdrawals.routes.js POST /:id/approve-payout",
        "adminWithdrawals.routes.js POST /:id/failed",
        "adminWithdrawals.routes.js POST /:id/paid",
        "adminWithdrawals.routes.js POST /:id/take",
        "adminWithdrawals.routes.js POST /:id/verify-payout",
        // ---- 15 Dec 2026: affiliate tracking (plan §7).
        // Read-only GETs: own stats (authenticate, referred
        // names starred, no balances) and two PLATFORM_ADMIN
        // aggregates/flags. No money moves; tracking writes
        // happen inside signup/settlement/deposit txs only.
        "affiliate.routes.js GET /admin/cluster-flags",
        "affiliate.routes.js GET /admin/top-referrers",
        "affiliate.routes.js GET /me",
        "auth.routes.js GET /me",
        // Account recovery: reset links (public) and email
        // verification (authenticated). No money moves.
        "auth.routes.js POST /email/change",
        "auth.routes.js POST /email/send-code",
        "auth.routes.js POST /email/verify",
        "auth.routes.js POST /login",
        "auth.routes.js POST /logout",
        "auth.routes.js POST /logout-all",
        "auth.routes.js POST /password/forgot",
        "auth.routes.js POST /password/reset",
        "auth.routes.js POST /password/reset/check",
        "auth.routes.js POST /refresh",
        "auth.routes.js POST /register",
        // ---- 20 Dec 2026 (Step 214B): admin branding.
        // Two routers in one file, hence GET / twice: the
        // public read (resolved slots/colours, no user data)
        // and the PLATFORM_ADMIN panel read; writes
        // (upload/reset/colours) behind authenticate +
        // requirePlatformAdmin. Images/colours only - no
        // money moves. BrandingTest pins the gate.
        "branding.routes.js DELETE /slots/:slot",
        "branding.routes.js GET /",
        "branding.routes.js GET /",
        "branding.routes.js GET /assets/:slot",
        "branding.routes.js POST /slots/:slot",
        "branding.routes.js PUT /colours",
        // ---- 13 Dec 2026: challenges (migration 049).
        "challenge.routes.js GET /",
        "challenge.routes.js GET /:id",
        "challenge.routes.js GET /mine",
        "challenge.routes.js POST /",
        "challenge.routes.js POST /:id/cancel",
        // 15 Dec 2026 (Wave 6): invitee declines a private
        // challenge; refunds creator via existing escrow path.
        "challenge.routes.js POST /:id/decline",
        "challenge.routes.js POST /:id/enter",
        "challenge.routes.js POST /:id/join",
        "challenge.routes.js POST /:id/no-show",
        "challenge.routes.js POST /:id/rematch",
        // 15 Dec 2026 (P0-1): POST /:id/result REMOVED - the
        // winner is the server match engine's, never a
        // participant claim that could steal the pot.
        "challenge.routes.js POST /:id/start",
        // ---- 13 Dec 2026: global chat (migration 051) and
        // moderation (055: report, blocks, admin mute and
        // slow-mode).
        "chat.routes.js DELETE /blocks/:username",
        // 20 Dec 2026 (Step 201): platform-admin read-only
        // reported-messages review queue (Global + club
        // merged). Authenticated + PLATFORM_ADMIN, no
        // reporter/author id on the wire, no money moves.
        // ChatReportReviewTest pins the gates.
        "chat.routes.js GET /admin/reports",
        "chat.routes.js GET /blocks",
        "chat.routes.js GET /global",
        "chat.routes.js POST /admin/mute",
        "chat.routes.js POST /admin/slow-mode",
        "chat.routes.js POST /admin/unmute",
        "chat.routes.js POST /blocks",
        "chat.routes.js POST /global",
        "chat.routes.js POST /global/:messageId/report",
        // ---- 15 Dec 2026: winning card in Global Chat (Wave 2
        // §6). Authenticated, winner-only, server re-derives the
        // match/amount; posts a chat line only - no money moves.
        "chat.routes.js POST /global/winning-card",
        // ---- 13 Dec 2026: clubs.
        "clubs.routes.js GET /:id",
        "clubs.routes.js GET /:id/chat",
        "clubs.routes.js GET /:id/gift-requests", // Wave24-B 076
        // 15 Dec 2026 (Wave 11): open club-vs-club challenges
        // for the requester's club. Authenticated read-only;
        // no fee, no wallet figure, no user id; private
        // friend challenges are never listed. No money moves.
        "clubs.routes.js GET /challenges",
        "clubs.routes.js GET /leaderboard",
        "clubs.routes.js GET /league", // Wave24-B 076
        "clubs.routes.js GET /mine",
        "clubs.routes.js GET /search", // Wave24-B 076
        "clubs.routes.js POST /",
        "clubs.routes.js POST /:id/challenge",
        "clubs.routes.js POST /:id/chat",
        // 19 Dec 2026 (Step 187): club-chat Report, Global
        // Chat parity. Authenticated, members only (gate
        // before message lookup), reuses ChatService's
        // report rule over the per-club in-memory store;
        // no money moves. ClubChatReportTest pins the gates.
        "clubs.routes.js POST /:id/chat/:messageId/report",
        "clubs.routes.js POST /:id/gift-requests", // Wave24-B 076
        "clubs.routes.js POST /:id/join",
        "clubs.routes.js POST /:id/leave",
        "clubs.routes.js POST /:id/members/:userId/kick", // Wave24-B 076
        "clubs.routes.js POST /:id/members/:userId/role", // Wave24-B 076
        "clubs.routes.js POST /challenges/:id/accept",
        "clubs.routes.js POST /challenges/:id/result",
        "clubs.routes.js POST /gift-requests/:id/donate", // Wave24-B 076 Coins only
        "clubs.routes.js POST /league/claim", // Wave24-B 076 Coins only
        // ---- 17 Dec 2026 (Wave24-B club hub, migration 076):
        // roles/kick, search, weekly league + Coins claim,
        // gift requests + Coins donate. Coins only, no USDT.
        // ---- 13 Dec 2026: cue skins (migration 045).
        "cues.routes.js GET /",
        "cues.routes.js POST /:skinId/equip",
        "cues.routes.js POST /:skinId/purchase",
        // 15 Dec 2026 (Wave 3, section 8): promo-ledger cue
        // purchase - separate ledger, allowlist empty while
        // disabled; never a wallet debit.
        "cues.routes.js POST /:skinId/purchase-promo",
        // ---- 13 Dec 2026: payout destinations and the
        // player's own withdrawals list (CP180.1).
        "destinations.routes.js DELETE /destinations/:id",
        "destinations.routes.js GET /destinations",
        "destinations.routes.js GET /withdrawals",
        "destinations.routes.js POST /destinations",
        // ---- 17 Dec 2026 (Friends DM, migration 078):
        // accepted-friends-only private messages. No money
        // route; FriendDirectMessageTest pins the gates.
        "directMessages.routes.js GET /conversations",
        "directMessages.routes.js GET /conversations/:username/messages",
        "directMessages.routes.js POST /conversations/:username/messages",
        "directMessages.routes.js POST /conversations/:username/read",
        "directMessages.routes.js POST /messages/:messageId/report",
        // ---- 13 Dec 2026: drills.
        "drills.routes.js GET /",
        "drills.routes.js GET /feed",
        "drills.routes.js POST /:id/complete",
        "drills.routes.js POST /start",
        // ---- 13 Dec 2026: Facebook sign-in (043).
        "facebookAuth.routes.js GET /callback",
        "facebookAuth.routes.js GET /start",
        "facebookAuth.routes.js GET /status",
        // ---- 13 Dec 2026: fair-play reports (046).
        "fairplay.routes.js POST /matches/:matchId/report",
        // ---- 13 Dec 2026: friendships (042).
        "friends.routes.js GET /",
        "friends.routes.js GET /search",
        "friends.routes.js POST /:userId/accept",
        "friends.routes.js POST /:userId/gift", // Wave24-B 50 Coins, daily cap
        "friends.routes.js POST /:userId/remove",
        "friends.routes.js POST /requests",
        // 17 Dec 2026 (Wave24-B): 50 Coins friend gift,
        // accepted friends only, once per pair per UTC day.
        // ---- 17 Dec 2026 (Wave24-C demo gateway, migration
        // 077): 404 unless PAYMENT_GATEWAY selects a gateway
        // (demo also needs DEMO_TOPUP_ENABLED=true). Demo
        // credit is DEMO_TOPUP-labelled; non-DEMO credit is
        // fail-closed until CP250 is wired (merge guard).
        "gatewayTopup.routes.js GET /posture",
        "gatewayTopup.routes.js GET /topups/:id",
        "gatewayTopup.routes.js POST /topups",
        "gatewayTopup.routes.js POST /topups/:id/demo-action",
        "gatewayTopup.routes.js POST /webhook/:provider",
        // ---- 13 Dec 2026: Google sign-in (048).
        "googleAuth.routes.js GET /callback",
        "googleAuth.routes.js GET /start",
        "googleAuth.routes.js GET /status",
        "health.routes.js GET /healthz",
        "health.routes.js GET /readyz",
        // ---- 13 Dec 2026: league and streak (047).
        "league.routes.js GET /",
        "league.routes.js GET /streak",
        "league.routes.js POST /streak",
        // Lobby activity counts: read-only, no money.
        "lobby.routes.js GET /activity",
        // ---- 14 Dec 2026: the configured platform fee for
        // display (migration 056 follow-up). Public, read-only,
        // fee bps only - no win-target bands, no money moves.
        "lobby.routes.js GET /fee",
        // ---- 14 Dec 2026: money-rails state for honest
        // DEPOSIT/WITHDRAW UI (live-check defect fix). Public,
        // read-only, two booleans derived from the enforced
        // allowlists - no network names, no money moves.
        "lobby.routes.js GET /money-rails",
        // 15 Dec 2026 (Wave 3, section 5): public venue
        // strictness thresholds for card labels; null =
        // disabled, the shipped state. Read-only.
        "lobby.routes.js GET /venue-rules",
        "match.routes.js GET /:matchId",
        "match.routes.js POST /:matchId/test-add-player",
        "match.routes.js POST /:matchId/test-paid-join",
        "match.routes.js POST /:matchId/test-ready",
        "match.routes.js POST /:matchId/test-ready-paid",
        "match.routes.js POST /test-create",
        "match.routes.js POST /test-matchmaking-1v1",
        // ---- 13 Dec 2026: missions.
        "missions.routes.js GET /",
        "missions.routes.js POST /claim",
        // ---- 13 Dec 2026: in-app notifications (054).
        "notifications.routes.js GET /",
        "notifications.routes.js POST /:id/read",
        "notifications.routes.js POST /read-all",
        // ---- 13 Dec 2026: the intent read on the same
        // router that holds Stage 4's POST /intents.
        "paymentIntents.routes.js GET /intents/:id",
        "paymentIntents.routes.js POST /intents",
        "payments.routes.js POST /",
        // ---- 15 Dec 2026 (Wave 3, sections 2+9): own
        // Settings preferences behind authenticate; no money.
        "preferences.routes.js GET /me",
        "preferences.routes.js PATCH /me",
        "profile.routes.js GET /:userId",
        "profile.routes.js GET /history",
        "profile.routes.js GET /leaderboard",
        "profile.routes.js GET /me",
        // 20 Dec 2026 (Step 213): own Your Game stats
        // read behind authenticate; no money moves.
        "profile.routes.js GET /your-game",
        // ---- 13 Dec 2026: auto-match preference.
        "profile.routes.js PATCH /auto-match",
        "profile.routes.js PATCH /me",
        // ---- CP189: FOUR, AND THEY ARE THE ONLY FOUR ----
        //
        // The operator reconciliation review surface. They are on
        // this inventory because they were reviewed, not because
        // the census was too noisy to keep - a fifth
        // reconciliation route, or any route in any other file,
        // still fails N8b. N8d below states their shape
        // separately: all four under /discrepancies, none under
        // /api/admin, and no create or delete among them.
        //
        // They move no money. The store they reach touches one
        // table, reconciliation_discrepancies, which has no
        // amount, no balance and no numeric column - so N8's
        // deposit/withdraw claim is untouched by their presence.
        "reconciliation.routes.js GET /discrepancies",
        "reconciliation.routes.js GET /discrepancies/:id",
        // CP195. The append-only operator review history of ONE
        // discrepancy. A READ, behind the same capability, and
        // the table it reads has no money column at all.
        "reconciliation.routes.js GET /discrepancies/:id/audit",
        // CP191. The operational status READ - process-local
        // counters behind the same capability. It is on this
        // inventory because it was reviewed; a sixth still fails.
        "reconciliation.routes.js GET /status",
        "reconciliation.routes.js POST /discrepancies/:id/acknowledge",
        "reconciliation.routes.js POST /discrepancies/:id/resolve",
        // ---- 13 Dec 2026: replays. GET /:matchId appears
        // twice because the file exports TWO routers (the
        // replay router and the coach router); the text
        // extraction lists both. Each is a seated-player read.
        // 15 Dec 2026 (Wave 6, 068): revoke share links -
        // seated-only kill switch, no money in payloads.
        "replays.routes.js DELETE /:matchId/share",
        "replays.routes.js DELETE /share/:token",
        "replays.routes.js GET /:matchId",
        "replays.routes.js GET /:matchId",
        // 14 Dec 2026: best-shot clip spec read, same seated
        // guard as slowmo; positions/phases only, no money.
        // 15 Dec 2026: own-matches list + best-shot clip read
        // (coach/replays fix); seated/own reads, no money.
        "replays.routes.js GET /:matchId/best-clip",
        "replays.routes.js GET /:matchId/clip/:shotNumber",
        "replays.routes.js GET /:matchId/slowmo",
        "replays.routes.js GET /mine",
        "replays.routes.js GET /share/:token",
        // Wave 12 (P1-4): recipient clip + slow-mo reads.
        "replays.routes.js GET /share/:token/clip/:shotNumber",
        "replays.routes.js GET /share/:token/slowmo",
        "replays.routes.js POST /:matchId/share",
        // The player's own deposit limit and session numbers.
        "responsible.routes.js GET /limits",
        "responsible.routes.js GET /session",
        "responsible.routes.js PUT /limits",
        // ---- 13 Dec 2026: rewards economy (052).
        "rewards.routes.js GET /boards",
        "rewards.routes.js GET /me",
        "rewards.routes.js POST /boards/:designId/purchase",
        // 15 Dec 2026 (Wave 3, section 8): promo-ledger board
        // purchase, same separation as cues above.
        "rewards.routes.js POST /boards/:designId/purchase-promo",
        "rewards.routes.js POST /boards/contest",
        "rewards.routes.js POST /boards/contest/:entryId/vote",
        "rewards.routes.js POST /coins/spend",
        "rewards.routes.js POST /daily/claim",
        "rewards.routes.js POST /skins/:skinId/rent",
        // ---- 13 Dec 2026: seasons.
        "seasons.routes.js GET /",
        "seasons.routes.js GET /me",
        // ---- 20 Dec 2026 (Step 213): report a problem.
        // Own reports only, behind authenticate
        // (router.use); filing moves no money and reverses
        // nothing. TrustBackendTest pins the gate/shape.
        // Step410 legal/support: announcements read, delete-
        // account and self-exclusion requests (authenticated).
        "support.routes.js GET /announcements",
        "support.routes.js GET /my-reports",
        "support.routes.js POST /delete-account-request",
        "support.routes.js POST /report-problem",
        "support.routes.js POST /self-exclusion-request",
        "tournament.routes.js GET /",
        "tournament.routes.js GET /:id",
        "tournament.routes.js GET /:id/my-match",
        "tournament.routes.js GET /mine",
        // ---- 13 Dec 2026: tournament leave and quick-join.
        "tournament.routes.js POST /:id/leave",
        "tournament.routes.js POST /:id/register",
        "tournament.routes.js POST /quick-join",
        "wallet.routes.js GET /:userId",
        "wallet.routes.js GET /:userId/transactions",
        "wallet.routes.js GET /me",
        "wallet.routes.js GET /me/transactions",
        "wallet.routes.js POST /:userId/create",
        "wallet.routes.js POST /:userId/test-credit",
        "wallet.routes.js POST /:userId/test-debit",
        "wallet.routes.js POST /:userId/test-lock",
        "wallet.routes.js POST /test-refund",
        "wallet.routes.js POST /test-settle",
        "withdrawals.routes.js POST /withdrawals",
        "withdrawals.routes.js POST /withdrawals/:id/cancel"
    ];

    const routeFiles = fs
        .readdirSync(path.join(REPO_ROOT, "server/routes"))
        .filter((name) => name.endsWith(".js"))
        .sort();

    const declaredRoutes = [];

    for (const file of routeFiles) {

        const source = read(`server/routes/${file}`);

        for (const match of source.matchAll(
            /router\.(get|post|put|patch|delete)\(\s*"([^"]+)"/g)) {

            declaredRoutes.push(
                `${file} ${match[1].toUpperCase()} ${match[2]}`);

        }

    }

    declaredRoutes.sort();

    // ---- N8 NARROWED, AND THE REASON RECORDED ----
    //
    // This forbade /deposit|withdraw|credit/i and failed on
    // wallet.routes.js:220 - POST "/:userId/test-credit" - a
    // devOnly route that predates Phase 010 by two weeks, is
    // unmodified in the working tree, and which N9 below
    // separately requires to still exist. The two assertions
    // contradicted each other.
    //
    // "credit" went into the pattern because this file tests a
    // method called credit(), not because a route path
    // containing that word is dangerous. It is the same mistake
    // M6 made matching "INSERT INTO" inside a comment, and L7
    // made matching "DEPOSIT" as a transaction type: a scanner
    // matching a WORD rather than the thing it means.
    //
    // Narrowing alone would have been a weakening, so the real
    // claim - Stage 4 added no route - is asserted directly by
    // N8b instead of inferred from a keyword blocklist.
    // ---- RE-POINTED AT THE STAGE 4 BOUNDARY ----
    //
    // The claim was never "no route may contain the word
    // withdraw". It was "no money-moving endpoint appeared
    // without review". Phase 011 Stage 4 reviewed and added
    // exactly one, so that one is named here and everything else
    // is still forbidden. A second withdrawal route, a /deposit,
    // a /payout under another name - all still fail.
    //
    // Named as the full "file METHOD path" triple, so a
    // DIFFERENT file declaring POST /withdrawals does not slip
    // through on the path alone.
    // Stage 6B added the second, and only the second: owner
    // cancellation, which calls the already-reviewed
    // releaseWithdrawal and moves money back the way it came.
    // Named as full file+METHOD+path triples, so a DIFFERENT file
    // declaring either path still fails.
    //
    // ---- 13 Dec 2026: seven more triples, all reviewed ----
    //
    // The money-named surface grew after Stage 6B, and every
    // addition has a reviewed owner. None of them is a second
    // reservation endpoint - the only POST /withdrawals in the
    // repository is still Stage 4's:
    //
    //   destinations.routes.js GET /withdrawals
    //       The player's own requests, own user_id only
    //       (CP180.1). A read, never a reservation.
    //   admin.routes.js GET /withdrawals, GET /deposits
    //       The admin panel lists (SELECTs, behind authenticate
    //       + PLATFORM_ADMIN). Reads, never reservations.
    //   adminWithdrawals.routes.js GET /providers
    //       The operator review's provider list (a constant).
    //   adminWithdrawals.routes.js POST /:id/take|paid|failed
    //       The operator review actions (WithdrawalReviewService,
    //       migration 039), behind the same admin gate. The one
    //       place in the admin surface that moves money, kept in
    //       its own file so admin.routes.js stays read-mostly.
    //
    // A deposit or withdrawal route in ANY other file, or a
    // non-GET one in the admin router outside this set, still
    // fails - the set is exact, and the filename is part of
    // the triple, so adminWithdrawals' POSTs match here by
    // their file as well as their path.
    const REVIEWED_MONEY_ROUTES = new Set([
        "withdrawals.routes.js POST /withdrawals",
        "withdrawals.routes.js POST /withdrawals/:id/cancel",
        "destinations.routes.js GET /withdrawals",
        "admin.routes.js GET /deposits",
        "admin.routes.js GET /withdrawals",
        "adminWithdrawals.routes.js GET /providers",
        "adminWithdrawals.routes.js POST /:id/take",
        "adminWithdrawals.routes.js POST /:id/paid",
        "adminWithdrawals.routes.js POST /:id/failed",
        "adminWithdrawals.routes.js GET /money-report",
        "adminWithdrawals.routes.js POST /:id/approve-payout",
        "adminWithdrawals.routes.js POST /:id/verify-payout"
    ]);

    check("N8 the deposit and withdrawal routes are exactly the "
        + "reviewed set - Stage 4's reservation, Stage 6B's "
        + "cancellation, the read-only lists and the operator "
        + "review actions",
        declaredRoutes.length > 10 &&
        declaredRoutes
            .filter((route) => /deposit|withdraw/i.test(route))
            .every((route) => REVIEWED_MONEY_ROUTES.has(route)),
        JSON.stringify(declaredRoutes.filter((route) =>
            /deposit|withdraw/i.test(route) &&
            !REVIEWED_MONEY_ROUTES.has(route))));

    // The assertion N8 was reaching for, stated directly. This
    // catches a new route whatever it is called - /topup,
    // /payout, /settle - which the keyword form never could.
    check("N8b the route table is exactly the reviewed table",
        JSON.stringify(declaredRoutes) ===
            JSON.stringify(REVIEWED_ROUTE_INVENTORY),
        `added: ${JSON.stringify(declaredRoutes.filter(
            (r) => !REVIEWED_ROUTE_INVENTORY.includes(r)))} ` +
        `removed: ${JSON.stringify(REVIEWED_ROUTE_INVENTORY.filter(
            (r) => !declaredRoutes.includes(r)))}`);

    // A scanner that parsed nothing would make both of the above
    // pass vacuously - N8 by finding no forbidden path, N8b by
    // comparing two empty lists if the inventory were also
    // emptied. Proving the extraction found the real table is
    // what stops that.
    check("N8c the extraction really parsed the route table",
        declaredRoutes.length === REVIEWED_ROUTE_INVENTORY.length &&
        routeFiles.length === new Set(
            REVIEWED_ROUTE_INVENTORY.map((r) => r.split(" ")[0])).size &&
        declaredRoutes.includes(
            "wallet.routes.js POST /:userId/test-credit") &&
        // CP189's router is a SECOND anchor, in a different file
        // and declared across two lines - an extractor that had
        // quietly stopped matching multi-line router.get( calls
        // would drop these four and take the inventory with it.
        declaredRoutes.includes(
            "reconciliation.routes.js GET /discrepancies"),
        `${declaredRoutes.length} routes in ` +
        `${routeFiles.length} files`);

    // ---- N8d: THE CP189 ROUTES, ACCOUNTED FOR BY SHAPE ----
    //
    // N8b proves the table is exactly the reviewed list. This
    // proves the four added to that list are the four that were
    // actually reviewed - every one under /discrepancies, read or
    // lifecycle only, and none of them an admin surface.
    //
    // Stated as properties rather than as a second copy of the
    // list, so it cannot pass by agreeing with a mistake in
    // N8b's inventory.
    const reconciliationRoutes = declaredRoutes.filter((route) =>
        route.startsWith("reconciliation.routes.js "));

    // ---- CP191 ADDED THE FIFTH, AND ONLY THE FIFTH ----
    //
    // GET /status - a read of process-local operational counters,
    // behind the same authenticate -> requireReconciliationOperator
    // pair. It is the one route on this router that is not under
    // /discrepancies, so the shape claim is stated as "four
    // discrepancy routes plus exactly one status read" rather
    // than loosened to "any path".
    //
    // The MUTATION surface is unchanged: still two POSTs, still
    // the CP187 lifecycle actions, still no PUT and no DELETE
    // on THIS router.
    //
    // ---- 13 Dec 2026: the no-PUT/no-DELETE clause is scoped
    // to this router, where it belongs ----
    //
    // It used to read the whole declaredRoutes table, which was
    // never true: responsible.routes.js PUT /limits was already
    // in the Stage-4 inventory beside it, and two DELETEs have
    // since landed deliberately - destinations DELETE
    // /destinations/:id (archive, CP180.1) and chat DELETE
    // /blocks/:username (moderation, migration 055). The claim
    // this check owns is the reconciliation surface's, so the
    // clause now reads reconciliationRoutes; the three
    // repo-wide PUT/DELETE routes are named here so the
    // scoping is visible rather than silent.
    check("N8d the reconciliation routes are six - five under "
        + "/discrepancies plus one status READ, none an admin "
        + "surface",
        reconciliationRoutes.length === 6 &&
        reconciliationRoutes.filter((route) =>
            / (GET|POST) \/discrepancies/.test(route)).length === 5 &&
        reconciliationRoutes.filter((r) => r.endsWith(" /status"))
            .length === 1 &&
        reconciliationRoutes.filter((r) => r.includes(" GET "))
            .length === 4 &&
        reconciliationRoutes.filter((r) => r.includes(" POST "))
            .length === 2 &&
        !reconciliationRoutes.some((route) =>
            /admin|grant|revoke|authority|role/i.test(route)) &&
        !reconciliationRoutes.some((route) =>
            /PUT|DELETE/.test(route.split(" ")[1])),
        JSON.stringify(reconciliationRoutes));

    // ---- THE MUTATION SURFACE HAS NOT MOVED SINCE CP187 ----
    //
    // CP191 added a status READ and CP195 added an audit READ.
    // Both are GETs. The two POSTs are still the two lifecycle
    // actions, which is the claim worth restating every time this
    // router grows: a reconciliation surface that gained a third
    // way to WRITE would be a different thing.
    check("N8d2 every route CP191 and CP195 added is a READ - the "
        + "mutation surface is still CP187's two actions",
        reconciliationRoutes
            .filter((r) => r.endsWith(" /status") ||
                r.endsWith("/audit"))
            .every((r) => r.includes(" GET ")) &&
        reconciliationRoutes.filter((r) => r.includes(" POST "))
            .every((r) => /acknowledge|resolve/.test(r)),
        JSON.stringify(reconciliationRoutes));

    check("N8e and they add no money route - N8's claim is "
        + "unchanged by CP189",
        reconciliationRoutes.every((route) =>
            !/deposit|withdraw|credit|debit|payout|settle|refund|transfer/i
                .test(route)),
        JSON.stringify(reconciliationRoutes));

    check("N9 the devOnly test-credit route still passes five " +
        "positional arguments",
        /WalletService\.credit\(\s*\n\s*userId,\s*\n\s*amount,\s*\n\s*"DEPOSIT",\s*\n\s*null,/
            .test(read("server/routes/wallet.routes.js")),
        "the only production caller must be untouched");

    // ========================================================
    section("O. production was never reachable");
    // ========================================================

    check("O1 every query ran on the scratch database",
        (await one("SELECT current_database() AS db")).db ===
            scratch);

    check("O2 the scratch name is not production",
        scratch !== productionName);

    check("O3 the harness still refuses production outright",
        (() => {
            try {
                assertNotProduction("pool_platform");
                return false;
            } catch {
                return true;
            }
        })());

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
