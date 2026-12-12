// ============================================================
// WALLET LEDGER HARDENING - REAL POSTGRESQL
// ============================================================
//
// Migration 007 added external payment identity to
// wallet_transactions and a partial unique index over it. This
// file decides whether that index actually does what it claims,
// by making PostgreSQL reject real duplicates rather than by
// reading the migration text and believing it.
//
// It also exercises LedgerReconciliation against balanced and
// deliberately corrupted state, because a detector that has
// never detected anything is not a detector.
//
// ---- WHAT THIS FILE DOES NOT TEST ----
// There is no payment provider, no deposit path and no webhook
// in the repository, so nothing here tests one. What it tests is
// the property a future PaymentService will DEPEND on: that the
// second delivery of one external payment cannot produce a
// second ledger row, and cannot leave a balance moved.
//
// ---- DATABASE SAFETY ----
// Disposable scratch database via the existing harness.
// assertNotProduction refuses production and anything resembling
// it; redirectProcessToScratch runs before any application
// import, so the services under test cannot reach production
// data. Dropped in `finally`, pass or fail.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this exits 2 having run NO
// assertions. Nothing here may be reported as verified unless it
// actually executed.
//
// Run: node server/tests/WalletLedgerHardeningTest.js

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

const ENTRY_FEE = 2_000_000;
const START_BALANCE = 50_000_000;
const BONUS = 3_000_000;
const PURCHASE = 1_000_000;

console.log("\nWALLET LEDGER HARDENING\n");

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO ledger hardening assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about external\n" +
        "  payment idempotency or reconciliation is supported\n" +
        "  by this run.\n");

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

    const TournamentService =
        (await import("../services/TournamentService.js")).default;

    const { reconcileWallets, RECONCILIATION_CODES } =
        await import("../wallet/LedgerReconciliation.js");

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    const wallet = async (userId) =>
        one(`SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);

    let seq = 0;

    async function makeUser(label) {

        seq += 1;

        const tag = `wlh_${label}_${seq}_${Date.now()}`;

        // ---- users.username IS VARCHAR(30) ----
        //
        // The budget is invisible at the call site: `wlh_` and
        // two separators spend 6, Date.now() spends 13, so a
        // label and its sequence number share the remaining 11.
        // Section O's first labels were "recon_escrow" and
        // "recon_withdrawal", which produced 32 and 37 characters
        // and failed with a bare "value too long for type
        // character varying(30)" a thousand lines into the run,
        // naming neither the column nor the value.
        //
        // Checked rather than truncated. Silently shortening the
        // name would make two fixtures collide the moment their
        // first 30 characters matched, and a colliding username
        // is a harder failure to read than this one. The label is
        // the caller's to shorten.
        if (tag.length > 30) {

            throw new Error(
                `fixture username "${tag}" is ${tag.length} ` +
                "characters; users.username is VARCHAR(30). " +
                `Shorten the makeUser label "${label}" by at ` +
                `least ${tag.length - 30}.`
            );

        }

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const id = created.rows[0].id;

        // Seeded directly, with no opening ledger row - exactly
        // how every existing fixture and the dev seeding script
        // do it. Reconciliation has to cope with that, so the
        // fixture deliberately does not help it.
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`,
            [id, START_BALANCE]);

        return id;

    }

    // Inserts a ledger row directly. Used ONLY to drive the
    // uniqueness index, which no production code path can reach
    // yet - WalletService has no external-identity parameter,
    // by design, because there is no PaymentService to use one.
    async function insertExternal(
        userId, provider, externalId, amount = 1_000_000
    ) {

        return db.query(
            `INSERT INTO wallet_transactions (
                 user_id, type, amount,
                 balance_before, balance_after,
                 provider, external_id, description)
             VALUES ($1, 'DEPOSIT', $2, 0, $2, $3, $4, 'test')`,
            [userId, amount, provider, externalId]);

    }

    async function rejects(fn) {

        try {
            await fn();
            return null;
        } catch (error) {
            return error;
        }

    }

    section("0. the services are pointed at the scratch database");

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("0a the service Pool is on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    check("0b it is NOT the configured production database",
        here.rows[0].db !== productionName,
        `${here.rows[0].db} vs ${productionName}`);

    // ========================================================
    section("A. migration 007 created the external identity");
    // ========================================================

    const columns = await db.query(
        `SELECT column_name, data_type, is_nullable,
                character_maximum_length AS len
         FROM information_schema.columns
         WHERE table_name = 'wallet_transactions'
         AND column_name IN ('provider', 'external_id')
         ORDER BY column_name`);

    const col = Object.fromEntries(
        columns.rows.map((r) => [r.column_name, r]));

    check("A1 provider column exists",
        Boolean(col.provider));

    check("A2 external_id column exists",
        Boolean(col.external_id));

    check("A3 provider is a bounded varchar",
        col.provider &&
        col.provider.data_type === "character varying" &&
        Number(col.provider.len) === 30,
        JSON.stringify(col.provider));

    check("A4 external_id is a bounded varchar",
        col.external_id &&
        col.external_id.data_type === "character varying" &&
        Number(col.external_id.len) === 255,
        JSON.stringify(col.external_id));

    // The whole point of the phase: internal rows must not be
    // forced to carry an external identity they do not have.
    check("A5 provider is NULLABLE - internal rows have none",
        col.provider && col.provider.is_nullable === "YES");

    check("A6 external_id is NULLABLE - internal rows have none",
        col.external_id && col.external_id.is_nullable === "YES");

    check("A7 migration 007 is recorded in schema_migrations",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '007_wallet_external_identity.sql'`)
        === 1);

    const indexDef = await one(
        `SELECT indexdef FROM pg_indexes
         WHERE tablename = 'wallet_transactions'
         AND indexname = 'idx_wallet_transactions_external_identity'`
    );

    check("A8 the external identity index exists",
        Boolean(indexDef));

    check("A9 it is UNIQUE",
        indexDef && /CREATE UNIQUE INDEX/.test(indexDef.indexdef),
        indexDef && indexDef.indexdef);

    check("A10 it covers the PAIR, not external_id alone",
        indexDef &&
        /\(provider, external_id\)/.test(indexDef.indexdef),
        indexDef && indexDef.indexdef);

    check("A11 it is PARTIAL on external_id IS NOT NULL",
        indexDef &&
        /WHERE \(external_id IS NOT NULL\)/
            .test(indexDef.indexdef),
        indexDef && indexDef.indexdef);

    check("A12 an external_id cannot exist without a provider",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_constraint
             WHERE conname =
             'wallet_transactions_external_needs_provider'`)
        === 1);

    // ========================================================
    section("B. existing ledger rows and columns are untouched");
    // ========================================================

    const preserved = await db.query(
        `SELECT column_name, is_nullable
         FROM information_schema.columns
         WHERE table_name = 'wallet_transactions'
         ORDER BY column_name`);

    const names = preserved.rows.map((r) => r.column_name);

    for (const required of [
        "id", "user_id", "type", "amount", "balance_before",
        "balance_after", "reference_id", "description",
        "created_at"
    ]) {

        check(`B1 ${required} still exists`,
            names.includes(required), names.join(","));

    }

    check("B2 reference_id is still nullable - 007 did not " +
        "conscript it as the payment key",
        preserved.rows.find(
            (r) => r.column_name === "reference_id"
        ).is_nullable === "YES");

    check("B3 the pre-existing user index survived",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_indexes
             WHERE tablename = 'wallet_transactions'
             AND indexname = 'idx_wallet_transactions_user'`)
        === 1);

    check("B4 the pre-existing created index survived",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_indexes
             WHERE tablename = 'wallet_transactions'
             AND indexname = 'idx_wallet_transactions_created'`)
        === 1);

    // ========================================================
    section("G. internal transaction flows are unchanged");
    // ========================================================
    //
    // Run BEFORE the uniqueness cases so the balanced wallet
    // that section J reconciles is built by real services rather
    // than by hand.

    const alice = await makeUser("alice");

    await WalletService.credit(
        alice, BONUS, "BONUS", null, "Signup bonus.");

    await WalletService.debit(
        alice, PURCHASE, "PURCHASE", null, "Cue skin.");

    const cup = await TournamentService.create({
        name: `Ledger hardening ${Date.now()}`,
        entryFeeUnits: ENTRY_FEE,
        maxPlayers: 4
    });

    const registered = await TournamentService.register(
        cup.id, alice);

    check("G1 tournament registration still succeeds",
        registered.success === true,
        JSON.stringify(registered).slice(0, 160));

    const aliceWallet = await wallet(alice);

    const expectedAvailable =
        START_BALANCE + BONUS - PURCHASE - ENTRY_FEE;

    check("G2 available balance is exactly right",
        Number(aliceWallet.available_balance) ===
            expectedAvailable,
        `${aliceWallet.available_balance} vs ${expectedAvailable}`);

    check("G3 locked balance is exactly the entry fee",
        Number(aliceWallet.locked_balance) === ENTRY_FEE,
        String(aliceWallet.locked_balance));

    const aliceRows = await db.query(
        `SELECT type, amount, balance_before, balance_after,
                provider, external_id
         FROM wallet_transactions
         WHERE user_id = $1 ORDER BY created_at, id`, [alice]);

    check("G4 three ledger rows were written",
        aliceRows.rows.length === 3,
        String(aliceRows.rows.length));

    check("G5 every internal row has a NULL provider",
        aliceRows.rows.every((r) => r.provider === null));

    check("G6 every internal row has a NULL external_id",
        aliceRows.rows.every((r) => r.external_id === null));

    check("G7 the ledger chain is continuous",
        aliceRows.rows.every((r, i) =>
            i === 0 ||
            Number(r.balance_before) ===
                Number(aliceRows.rows[i - 1].balance_after)));

    check("G8 the head equals the wallet's available balance",
        Number(
            aliceRows.rows[aliceRows.rows.length - 1].balance_after
        ) === Number(aliceWallet.available_balance));

    // ---- the sign split, pinned ----
    //
    // Two outflows of the same wallet, recorded with OPPOSITE
    // signs by two different writers. WalletService.debit()
    // stores -amount (line 270); TournamentService.register
    // stores a positive entryFee and puts the direction in the
    // before/after pair.
    //
    // This is asserted rather than tolerated in silence, because
    // an earlier version of the reconciliation assumed `amount`
    // was universally unsigned and reported this sound wallet as
    // corrupt. If either writer's convention ever changes, this
    // is where it surfaces.

    const purchaseRow = aliceRows.rows.find(
        (r) => r.type === "PURCHASE");

    const entryRow = aliceRows.rows.find(
        (r) => r.type === "TOURNAMENT_ENTRY");

    check("G9 debit() records an outflow as a NEGATIVE amount",
        purchaseRow && Number(purchaseRow.amount) === -PURCHASE,
        purchaseRow && String(purchaseRow.amount));

    check("G10 its balance pair moves down by the same magnitude",
        purchaseRow &&
        Number(purchaseRow.balance_before) -
            Number(purchaseRow.balance_after) === PURCHASE,
        purchaseRow &&
        `${purchaseRow.balance_before} -> ` +
        `${purchaseRow.balance_after}`);

    check("G11 register() records its outflow as POSITIVE - the " +
        "opposite convention, on the same wallet",
        entryRow && Number(entryRow.amount) === ENTRY_FEE,
        entryRow && String(entryRow.amount));

    check("G12 so |delta| == |amount| is the only invariant " +
        "both writers satisfy",
        [purchaseRow, entryRow].every((r) =>
            r && Math.abs(
                Number(r.balance_after) - Number(r.balance_before)
            ) === Math.abs(Number(r.amount))));

    // ========================================================
    section("C. many rows may carry no external identity");
    // ========================================================

    const carol = await makeUser("carol");

    const nullBatch = await rejects(async () => {

        for (let i = 0; i < 4; i += 1) {

            await db.query(
                `INSERT INTO wallet_transactions (
                     user_id, type, amount,
                     balance_before, balance_after, description)
                 VALUES ($1, 'BONUS', 0, 0, 0, 'internal')`,
                [carol]);

        }

    });

    check("C1 four rows with no external identity all inserted",
        nullBatch === null,
        nullBatch && nullBatch.message);

    check("C2 all four are present",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1 AND external_id IS NULL`,
            [carol]) === 4);

    // A named rail that has not yet produced a transaction id is
    // legal, and must not be forced into uniqueness either.
    const providerOnly = await rejects(async () => {

        for (let i = 0; i < 2; i += 1) {

            await db.query(
                `INSERT INTO wallet_transactions (
                     user_id, type, amount, balance_before,
                     balance_after, provider, description)
                 VALUES ($1, 'DEPOSIT', 0, 0, 0, 'TRON', 'x')`,
                [carol]);

        }

    });

    check("C3 provider without external_id repeats freely",
        providerOnly === null,
        providerOnly && providerOnly.message);

    // ========================================================
    section("D. one external payment, one ledger row");
    // ========================================================

    const dave = await makeUser("dave");

    const first = await rejects(
        () => insertExternal(dave, "COINBASE", "tx_alpha"));

    check("D1 the first delivery is accepted",
        first === null, first && first.message);

    const second = await rejects(
        () => insertExternal(dave, "COINBASE", "tx_alpha"));

    check("D2 the redelivery is REJECTED",
        second !== null,
        "the duplicate was accepted");

    check("D3 rejected as a unique violation (23505)",
        second && second.code === "23505",
        second && `${second.code} ${second.message}`);

    // node-postgres puts the violated index in `constraint`; the
    // `detail` field carries only the offending key values, so
    // matching on detail would silently pass against ANY unique
    // index on this table.
    check("D4 by the external identity index specifically",
        second &&
        second.constraint ===
            "idx_wallet_transactions_external_identity",
        second && String(second.constraint));

    check("D5 the detail names the offending pair",
        second && /provider, external_id/.test(
            String(second.detail || "")),
        second && String(second.detail));

    // A different USER replaying the same provider id is still
    // the same external payment, and is still refused. The
    // identity is the payment, not the payee.
    const otherUser = await makeUser("mallory");

    const crossUser = await rejects(
        () => insertExternal(otherUser, "COINBASE", "tx_alpha"));

    check("D6 the same external id under another user is " +
        "refused too",
        crossUser !== null && crossUser.code === "23505",
        crossUser && crossUser.code);

    // The hole the CHECK constraint closes: without it, two rows
    // of (NULL, 'tx_alpha') would BOTH pass the unique index,
    // because NULL is never equal to NULL.
    const noProvider = await rejects(() => db.query(
        `INSERT INTO wallet_transactions (
             user_id, type, amount, balance_before,
             balance_after, external_id, description)
         VALUES ($1, 'DEPOSIT', 1, 0, 1, 'tx_orphan', 'x')`,
        [dave]));

    check("D7 an external_id with no provider is refused",
        noProvider !== null &&
        noProvider.code === "23514",
        noProvider && `${noProvider.code} ${noProvider.message}`);

    check("D8 refused by the pairing CHECK, not by chance",
        noProvider &&
        noProvider.constraint ===
            "wallet_transactions_external_needs_provider",
        noProvider && String(noProvider.constraint));

    // ========================================================
    section("E. providers have their own id namespaces");
    // ========================================================

    const sameIdOtherRail = await rejects(
        () => insertExternal(dave, "STRIPE", "tx_alpha"));

    check("E1 the same external id on another provider is " +
        "accepted",
        sameIdOtherRail === null,
        sameIdOtherRail && sameIdOtherRail.message);

    check("E2 both rails now hold tx_alpha, once each",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE external_id = 'tx_alpha'`) === 2);

    // ========================================================
    section("F. one provider may issue many payments");
    // ========================================================

    const secondPayment = await rejects(
        () => insertExternal(dave, "COINBASE", "tx_beta"));

    check("F1 a different external id on the same provider is " +
        "accepted",
        secondPayment === null,
        secondPayment && secondPayment.message);

    check("F2 COINBASE holds two distinct payments",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE provider = 'COINBASE'`, []) === 2);

    // ========================================================
    section("H. the duplicate produced no second row");
    // ========================================================

    check("H1 exactly one COINBASE/tx_alpha row exists",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE provider = 'COINBASE'
             AND external_id = 'tx_alpha'`) === 1);

    check("H2 no external identity is duplicated anywhere",
        await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM wallet_transactions
                 WHERE external_id IS NOT NULL
                 GROUP BY provider, external_id
                 HAVING COUNT(*) > 1
             ) AS doubled`) === 0);

    // ========================================================
    section("I. a refused redelivery moves no money");
    // ========================================================
    //
    // This is the property a future PaymentService inherits for
    // free, and the reason the constraint - not an application
    // "have I seen this?" check - is the guarantee.
    //
    // WalletService.credit() already does the balance UPDATE and
    // the ledger INSERT inside ONE transaction. The sequence
    // below is that transaction, with the external identity
    // filled in as PaymentService will fill it: the INSERT
    // raises, and the balance update dies with it.
    //
    // Two concurrent webhook deliveries cannot both survive this,
    // because the loser blocks on the index and then fails -
    // whereas two check-then-act deliveries could both read
    // "unseen" before either wrote.

    const erin = await makeUser("erin");

    await insertExternal(erin, "COINBASE", "tx_paid", 5_000_000);

    const beforeReplay = await wallet(erin);

    const client = await db.connect();

    let replayError = null;

    try {

        await client.query("BEGIN");

        const locked = await client.query(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1 FOR UPDATE`, [erin]);

        const before = Number(locked.rows[0].available_balance);
        const after = before + 5_000_000;

        await client.query(
            `UPDATE wallets SET available_balance = $1
             WHERE user_id = $2`, [after, erin]);

        await client.query(
            `INSERT INTO wallet_transactions (
                 user_id, type, amount, balance_before,
                 balance_after, provider, external_id, description)
             VALUES ($1, 'DEPOSIT', $2, $3, $4,
                     'COINBASE', 'tx_paid', 'replay')`,
            [erin, 5_000_000, before, after]);

        await client.query("COMMIT");

    } catch (error) {

        replayError = error;

        await client.query("ROLLBACK");

    } finally {

        client.release();

    }

    check("I1 the replayed credit failed",
        replayError !== null && replayError.code === "23505",
        replayError && replayError.code);

    const afterReplay = await wallet(erin);

    check("I2 available_balance is byte-for-byte unchanged",
        String(afterReplay.available_balance) ===
            String(beforeReplay.available_balance),
        `${beforeReplay.available_balance} -> ` +
        `${afterReplay.available_balance}`);

    check("I3 locked_balance is unchanged too",
        String(afterReplay.locked_balance) ===
            String(beforeReplay.locked_balance));

    check("I4 still exactly one tx_paid row",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE provider = 'COINBASE'
             AND external_id = 'tx_paid'`) === 1);

    // ========================================================
    section("J. reconciliation agrees with a sound wallet");
    // ========================================================

    const clean = await reconcileWallets({ db, userId: alice });

    check("J1 one wallet was checked",
        clean.checked === 1, String(clean.checked));

    check("J2 no discrepancies on a wallet built by the " +
        "real services",
        clean.discrepancies.length === 0,
        JSON.stringify(clean.discrepancies).slice(0, 300));

    check("J3 it is reported as balanced",
        clean.balanced === 1, String(clean.balanced));

    // The fixture seeded 50 USDT with no opening ledger row, so
    // this also proves reconciliation does not assume a wallet
    // starts at zero.
    check("J4 an unledgered opening balance is not a discrepancy",
        Number(aliceWallet.available_balance) !== 0 &&
        clean.discrepancies.length === 0);

    // A funded wallet that has never transacted. There is no
    // ledger to derive an available balance from, and saying so
    // is the correct answer - reporting it as a discrepancy
    // would flag every newly created wallet in the system.
    const untouched = await makeUser("untouched");

    const quiet = await reconcileWallets({ db, userId: untouched });

    check("J5 a wallet with no ledger is not a discrepancy",
        quiet.discrepancies.length === 0,
        JSON.stringify(quiet.discrepancies).slice(0, 300));

    check("J6 it is reported as NO_LEDGER rather than silently",
        quiet.notes.some((n) => n.note === "NO_LEDGER"),
        JSON.stringify(quiet.notes).slice(0, 200));

    // ========================================================
    section("K. reconciliation detects a corrupted balance");
    // ========================================================

    const trueAvailable = String(aliceWallet.available_balance);
    const trueLocked = String(aliceWallet.locked_balance);

    await db.query(
        `UPDATE wallets SET available_balance = $1
         WHERE user_id = $2`,
        [Number(trueAvailable) + 1, alice]);

    const corrupted = await reconcileWallets({ db, userId: alice });

    const availableFinding = corrupted.discrepancies.find(
        (d) => d.code === RECONCILIATION_CODES.AVAILABLE_MISMATCH);

    check("K1 the one-unit drift is detected",
        Boolean(availableFinding),
        JSON.stringify(corrupted.discrepancies).slice(0, 300));

    check("K2 it reports the ledger figure as expected",
        availableFinding &&
        availableFinding.expected === trueAvailable,
        availableFinding && availableFinding.expected);

    check("K3 it reports the drift exactly",
        availableFinding && availableFinding.delta === "1",
        availableFinding && availableFinding.delta);

    check("K4 the wallet is no longer counted balanced",
        corrupted.balanced === 0, String(corrupted.balanced));

    // Locked drifts against escrows, not against the ledger.
    await db.query(
        `UPDATE wallets
         SET available_balance = $1, locked_balance = $2
         WHERE user_id = $3`,
        [trueAvailable, Number(trueLocked) + 500, alice]);

    const lockedDrift = await reconcileWallets(
        { db, userId: alice });

    const lockedFinding = lockedDrift.discrepancies.find(
        (d) => d.code === RECONCILIATION_CODES.LOCKED_MISMATCH);

    check("K5 a locked drift is detected against escrows",
        Boolean(lockedFinding),
        JSON.stringify(lockedDrift.discrepancies).slice(0, 300));

    check("K6 it reports the outstanding escrow as expected",
        lockedFinding && lockedFinding.expected === String(ENTRY_FEE),
        lockedFinding && lockedFinding.expected);

    check("K7 available is clean again in the same run",
        !lockedDrift.discrepancies.some(
            (d) => d.code ===
                RECONCILIATION_CODES.AVAILABLE_MISMATCH));

    // Restored exactly, and proved restored.
    await db.query(
        `UPDATE wallets
         SET available_balance = $1, locked_balance = $2
         WHERE user_id = $3`,
        [trueAvailable, trueLocked, alice]);

    const restored = await reconcileWallets({ db, userId: alice });

    check("K8 the wallet reconciles again once restored",
        restored.discrepancies.length === 0,
        JSON.stringify(restored.discrepancies).slice(0, 300));

    // ========================================================
    section("L. reconciliation detects a bad ledger");
    // ========================================================
    //
    // A corrupted BALANCE is one failure. A corrupted HISTORY is
    // a different one, and a check that only compared totals
    // would miss it.

    const frank = await makeUser("frank");

    await WalletService.credit(
        frank, BONUS, "BONUS", null, "Signup bonus.");

    const frankWallet = await wallet(frank);

    // A row claiming to move 999 while moving nothing.
    await db.query(
        `INSERT INTO wallet_transactions (
             user_id, type, amount, balance_before,
             balance_after, description)
         VALUES ($1, 'MATCH_WIN', 999, $2, $2, 'malformed')`,
        [frank, frankWallet.available_balance]);

    const malformed = await reconcileWallets({ db, userId: frank });

    check("L1 a row whose amount contradicts its own delta is " +
        "detected",
        malformed.discrepancies.some(
            (d) => d.code ===
                RECONCILIATION_CODES.MALFORMED_LEDGER_ROW),
        JSON.stringify(malformed.discrepancies).slice(0, 300));

    check("L2 the balance itself still matches, so a totals-only " +
        "check would have missed it",
        !malformed.discrepancies.some(
            (d) => d.code ===
                RECONCILIATION_CODES.AVAILABLE_MISMATCH),
        JSON.stringify(malformed.discrepancies).slice(0, 300));

    // A row that does not continue from the one before it.
    const grace = await makeUser("grace");

    await WalletService.credit(
        grace, BONUS, "BONUS", null, "Signup bonus.");

    await db.query(
        `INSERT INTO wallet_transactions (
             user_id, type, amount, balance_before,
             balance_after, description)
         VALUES ($1, 'MATCH_WIN', 100, 7, 107, 'chain break')`,
        [grace]);

    const broken = await reconcileWallets({ db, userId: grace });

    check("L3 a discontinuous chain is detected",
        broken.discrepancies.some(
            (d) => d.code ===
                RECONCILIATION_CODES.LEDGER_CHAIN_BREAK),
        JSON.stringify(broken.discrepancies).slice(0, 300));

    check("L4 the resulting head mismatch is detected as well",
        broken.discrepancies.some(
            (d) => d.code ===
                RECONCILIATION_CODES.AVAILABLE_MISMATCH),
        JSON.stringify(broken.discrepancies).slice(0, 300));

    const everyone = await reconcileWallets({ db });

    check("L5 a full scan finds the corrupted wallets",
        new Set(everyone.discrepancies.map((d) => d.userId))
            .size >= 2,
        String(everyone.discrepancies.length));

    check("L6 and still counts the sound ones as balanced",
        everyone.balanced >= 1, String(everyone.balanced));

    // ========================================================
    section("M. reconciliation changes nothing");
    // ========================================================

    const snapshot = async () => ({
        wallets: (await db.query(
            `SELECT user_id, available_balance, locked_balance,
                    updated_at
             FROM wallets ORDER BY user_id`)).rows,
        ledger: await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`),
        escrows: (await db.query(
            `SELECT id, amount, released_amount, status
             FROM escrows ORDER BY id`)).rows
    });

    const beforeScan = await snapshot();

    // Run it against knowingly corrupted state - the moment a
    // "helpful" repair would be most tempting.
    await reconcileWallets({ db });
    await reconcileWallets({ db, userId: frank });
    await reconcileWallets({ db, userId: grace });

    const afterScan = await snapshot();

    check("M1 no wallet row changed",
        JSON.stringify(beforeScan.wallets) ===
            JSON.stringify(afterScan.wallets));

    check("M2 updated_at was not even touched",
        beforeScan.wallets.every((w, i) =>
            String(w.updated_at) ===
                String(afterScan.wallets[i].updated_at)));

    check("M3 no ledger row was added or removed",
        beforeScan.ledger === afterScan.ledger,
        `${beforeScan.ledger} -> ${afterScan.ledger}`);

    check("M4 no escrow changed",
        JSON.stringify(beforeScan.escrows) ===
            JSON.stringify(afterScan.escrows));

    // Structural, because "it did not write this time" is weaker
    // than "it contains no way to write".
    //
    // ---- WHY THE COMMENTS HAVE TO GO FIRST ----
    // Scanning the raw file matches prose. The module's header
    // documents its own semantics by naming what it read - "every
    // INSERT INTO wallet_transactions in the repository" - and a
    // bare /INSERT INTO/ test flagged that sentence as executable
    // SQL. The scanner was wrong, not the module.
    //
    // The answer is not to delete the sentence, which is the most
    // useful documentation in the file. It is to scan what
    // actually executes. Comments are stripped; STRING LITERALS
    // ARE NOT, because the SQL this module runs lives inside
    // template literals and stripping those would blind the
    // check entirely.
    function executableSource(source) {

        return source
            .replace(/\/\*[\s\S]*?\*\//g, "\n")
            .split("\n")
            .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
            .join("\n");

    }

    const reconRaw = fs.readFileSync(
        path.join(REPO_ROOT, "server/wallet/LedgerReconciliation.js"),
        "utf8");

    const reconSource = executableSource(reconRaw);

    // A stripper that returned everything, or nothing, would make
    // every assertion below meaningless in opposite directions.
    // Both failure modes are caught here rather than assumed away.
    check("M5a the comment stripper removed the prose that " +
        "caused the false positive",
        /\bINSERT\s+INTO\b/i.test(reconRaw) &&
        !/\bINSERT\s+INTO\b/i.test(reconSource));

    check("M5b the stripper kept the executable SQL",
        /SELECT[\s\S]*FROM wallet_transactions/i
            .test(reconSource));

    check("M5c it did not simply empty the file",
        reconSource.length > reconRaw.length / 4,
        `${reconSource.length} of ${reconRaw.length}`);

    check("M6a no executable UPDATE",
        !/\bUPDATE\s+(wallets|wallet_transactions|escrows)\b/i
            .test(reconSource));

    check("M6b no executable INSERT",
        !/\bINSERT\s+INTO\b/i.test(reconSource));

    check("M7 no executable DELETE",
        !/\bDELETE\s+FROM\b/i.test(reconSource));

    check("M8 the module opens no transaction",
        !/["'`]\s*BEGIN\s*["'`]/.test(reconSource));

    check("M9 the module takes no row lock",
        !/FOR\s+UPDATE/i.test(reconSource));

    // ========================================================
    section("N. the rest of the money system still works");
    // ========================================================

    check("N1 escrow semantics were not altered by 007",
        await num(
            `SELECT COUNT(*)::int AS n FROM information_schema.columns
             WHERE table_name = 'escrows'
             AND column_name IN ('provider', 'external_id')`)
        === 0);

    check("N2 wallets gained no payment columns either",
        await num(
            `SELECT COUNT(*)::int AS n FROM information_schema.columns
             WHERE table_name = 'wallets'
             AND column_name IN ('provider', 'external_id')`)
        === 0);

    check("N3 the tournament escrow is still LOCKED and intact",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND status = 'LOCKED'
             AND amount = $2 AND released_amount = 0`,
            [cup.id, ENTRY_FEE]) === 1);

    check("N4 no production service writes an external identity",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE external_id IS NOT NULL
             AND type IN ('MATCH_ENTRY', 'MATCH_WIN',
                          'MATCH_LOSS', 'MATCH_REFUND',
                          'TOURNAMENT_ENTRY', 'TOURNAMENT_PRIZE',
                          'TOURNAMENT_REFUND')`) === 0);

    // WalletService deliberately has no external-identity
    // parameter yet. Asserting that here means the day someone
    // adds one, this test tells them the design note in 007
    // needs revisiting rather than letting it drift in silently.
    const walletSource = fs.readFileSync(
        path.join(REPO_ROOT, "server/services/WalletService.js"),
        "utf8");

    // ---- N5 WAS INVERTED, NOT DELETED ----
    //
    // Until Phase 010 Stage 4 this asserted that WalletService
    // wrote NO external identity, and said so deliberately: the
    // day someone added one, this test was meant to make it a
    // conscious decision rather than a silent drift. Stage 4 is
    // that decision, so the assertion is turned around rather
    // than removed - the same treatment DeploymentConfigTest H5
    // gave DB_SSL and TRUST_PROXY when 6M made them live.
    //
    // What it now guards is the shape of the change: the columns
    // are written, they default to NULL so every existing caller
    // is unaffected, and no SELECT-before-INSERT was smuggled in
    // beside the database constraint.
    check("N5 WalletService now carries external identity into " +
        "the ledger",
        /provider/.test(walletSource) &&
        /external_id/.test(walletSource));

    check("N5b it defaults to NULL, so internal transfers are " +
        "unchanged",
        /provider = null/.test(walletSource) &&
        /externalId = null/.test(walletSource));

    check("N5c the database constraint stayed the only " +
        "idempotency mechanism",
        !/SELECT[\s\S]{0,300}FROM wallet_transactions[\s\S]{0,300}INSERT INTO wallet_transactions/i
            .test(walletSource),
        "a check-then-insert would race two concurrent deliveries");

    check("N5d credit() can join a caller's transaction",
        /ownsTransaction\s*=\s*!externalClient/.test(walletSource),
        "the ownership idiom must match MatchService.joinPaidMatch");

    check("N5e and never commits or releases what it does not own",
        (walletSource.match(
            /if \(ownsTransaction\) \{\s*\n\s*(await client\.query\("(COMMIT|ROLLBACK)"\)|client\.release\(\))/g)
            || []).length === 3,
        "COMMIT, ROLLBACK and release must each be guarded");

    // ---- N6 WIDENED FOR CP180.2, NOT RELAXED ----
    //
    // CP180.2 added the withdrawal accounting primitives here
    // rather than in the payment layer, because B3 in
    // PaymentSecurityScannerTest requires that money move through
    // WalletService only. Three methods arrived:
    // _ledgerHead, settlePaidWithdrawal, releaseLockedWithdrawal.
    //
    // The EXTRACTION is untouched. Same regex, same stripped
    // source, and it counts the underscore-prefixed helper for
    // the same reason it always has - it is a static async at the
    // same indentation as the rest.
    //
    // N6b names them. This suite's subject is the ledger, and the
    // method that decides a WITHDRAW row's balance_before is now
    // one of these; a count alone would let a tenth method arrive
    // behind a bumped number.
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

    check(`N6 WalletService still has exactly `
        + `${WALLET_METHODS.length} methods`,
        (walletSource.match(/^ {4}static async /gm) || []).length
        === WALLET_METHODS.length,
        String((walletSource.match(/^ {4}static async /gm) || [])
            .length));

    check("N6b and they are exactly the reviewed nine, in order",
        JSON.stringify([...walletSource.matchAll(
            /^ {4}static async ([A-Za-z_][\w$]*)/gm)]
            .map((m) => m[1])) === JSON.stringify(WALLET_METHODS),
        JSON.stringify([...walletSource.matchAll(
            /^ {4}static async ([A-Za-z_][\w$]*)/gm)]
            .map((m) => m[1])));

    // ========================================================
    section("O. reconciliation understands reserved withdrawals");
    // ========================================================
    //
    // Phase 011 Stage 6A. locked_balance has TWO sources, not
    // one:
    //
    //     expected locked = live LOCKED escrow
    //                     + RESERVED withdrawals
    //
    // Before Stage 6A the reconciler knew only the first, so
    // every correctly reserved withdrawal was reported as a
    // LOCKED_MISMATCH. This section proves the corrected rule
    // BEHAVIOURALLY - by reserving and releasing through the real
    // service and asking the real reconciler - rather than by
    // looking for "FROM withdrawals" in the source.

    const { reserveWithdrawal, releaseWithdrawal } =
        await import("../payments/WithdrawalService.js");

    const lockedFindingFor = async (userId) =>
        (await reconcileWallets({ db, userId })).discrepancies
            .find((d) =>
                d.code === RECONCILIATION_CODES.LOCKED_MISMATCH)
        || null;

    const isClean = async (userId) =>
        (await reconcileWallets({ db, userId }))
            .discrepancies.length === 0;

    /** Locks funds into a real LOCKED escrow, as a match would. */
    async function lockIntoEscrow(userId, amount) {

        const matchRow = await db.query(
            `INSERT INTO matches (mode, entry_fee, pot_amount, status)
             VALUES ('1V1', $1, $1, 'WAITING') RETURNING id`,
            [amount]);

        const matchId = matchRow.rows[0].id;

        await db.query(
            `INSERT INTO match_players
                 (match_id, user_id, seat_number, status)
             VALUES ($1, $2, 1, 'JOINED')`, [matchId, userId]);

        await db.query(
            `UPDATE wallets
             SET available_balance = available_balance - $1,
                 locked_balance = locked_balance + $1
             WHERE user_id = $2`, [amount, userId]);

        await db.query(
            `INSERT INTO escrows (match_id, user_id, amount, status)
             VALUES ($1, $2, $3, 'LOCKED')`,
            [matchId, userId, amount]);

        return matchId;

    }

    const reserveFor = async (userId, amount) => {

        const outcome = await reserveWithdrawal(
            userId,
            {
                amount,
                idempotencyKey: `wlh_${userId}_${amount}_${Date.now()}`
            },
            { db });

        if (!outcome.success) {
            throw new Error(
                `fixture could not reserve: ${outcome.reason}`);
        }

        return outcome.withdrawal;

    };

    // ---- 1. escrow only ----
    const onlyEscrow = await makeUser("rc_esc");

    const escrowMatch = await lockIntoEscrow(onlyEscrow, ENTRY_FEE);

    check("O1 a wallet locked purely by escrow reconciles clean",
        await isClean(onlyEscrow),
        JSON.stringify(
            (await reconcileWallets({ db, userId: onlyEscrow }))
                .discrepancies).slice(0, 300));

    // ---- 2. reserved withdrawal only ----
    //
    // THE ASSERTION STAGE 6A EXISTS FOR. Before the fix this
    // wallet - correct in every respect - was reported as a
    // LOCKED_MISMATCH of exactly the reserved amount.
    const onlyWithdrawal = await makeUser("rc_wd");

    const wOnly = await reserveFor(onlyWithdrawal, 3_000_000);

    check("O2 a wallet locked purely by a RESERVED withdrawal " +
        "reconciles clean",
        await isClean(onlyWithdrawal),
        JSON.stringify(await lockedFindingFor(onlyWithdrawal)));

    // ---- 2b. EVERY state that still holds locked funds ----
    //
    // Migration 012 gave withdrawals a payout lifecycle, and the
    // reconciler counted only RESERVED until CP155. That omission
    // would have reproduced the exact defect O2 exists for - a
    // correct wallet reported as a LOCKED_MISMATCH - for every
    // in-flight payout.
    //
    // Each case reserves through the real service (so the wallet
    // genuinely moves available -> locked), then advances ONLY
    // the withdrawal row into the state under test. The wallet is
    // deliberately NOT touched by the UPDATE: the funds are still
    // locked, which is the whole point, and the reconciler must
    // agree without being told.
    //
    // Driven through reconcileWallets() rather than by re-running
    // the predicate here: a test that restates the SQL passes
    // whenever the test and the query are wrong in the same way.
    const advanceWithdrawal = async (id, status, stamps = "") =>
        db.query(
            `UPDATE withdrawals
             SET status = $2${stamps}
             WHERE id = $1`,
            [id, status]);

    for (const [status, stamps] of [
        ["SUBMITTING", ""],
        ["SUBMITTED", ", submitted_at = NOW()"],
        ["REVIEW_REQUIRED", ", review_required_at = NOW()"]
    ]) {

        const user = await makeUser(`rc_${status.slice(0, 6)}`);
        const w = await reserveFor(user, 3_000_000);

        await advanceWithdrawal(w.id, status, stamps);

        check(`O2b a ${status} withdrawal still contributes to ` +
            "expected locked - the funds have not moved",
            await isClean(user),
            JSON.stringify(await lockedFindingFor(user)));

    }

    // ---- 2c. the states that must contribute NOTHING ----
    //
    // FAILED and CANCELLED returned the money to available; PAID
    // consumed it. Each is simulated by making the WALLET change
    // the outcome would have made, then advancing the row. If the
    // reconciler still counted these, it would now report a
    // mismatch in the opposite direction - expecting locked funds
    // that are provably gone.
    const releaseToAvailable = (userId, amount) =>
        db.query(
            `UPDATE wallets
             SET available_balance = available_balance + $1,
                 locked_balance = locked_balance - $1
             WHERE user_id = $2`, [amount, userId]);

    for (const [status, stamps] of [
        ["FAILED", ", failed_at = NOW(), released_at = NOW()"],
        ["CANCELLED", ", released_at = NOW()"]
    ]) {

        const user = await makeUser(`rc_${status.slice(0, 6)}`);
        const w = await reserveFor(user, 3_000_000);

        await releaseToAvailable(user, 3_000_000);
        await advanceWithdrawal(w.id, status, stamps);

        check(`O2c a ${status} withdrawal contributes NOTHING - ` +
            "the funds went back to available",
            await isClean(user),
            JSON.stringify(await lockedFindingFor(user)));

    }

    // PAID is the one state where the money LEFT the platform:
    // locked decreases and available is untouched, so the wallet
    // total genuinely shrinks.
    const paidUser = await makeUser("rc_paid");
    const paidW = await reserveFor(paidUser, 3_000_000);

    await db.query(
        `UPDATE wallets
         SET locked_balance = locked_balance - $1
         WHERE user_id = $2`, [3_000_000, paidUser]);

    // CP219. Migration 020 requires a PAID row to carry the rail's
    // evidence, and the settlement service now writes it. This
    // fixture drives the state directly, so it supplies what a
    // real payout would have.
    await advanceWithdrawal(paidW.id, "PAID",
        ", paid_at = NOW(), provider = 'TESTRAIL'"
        + ", provider_tx_id = 'hard_' || id");

    check("O2d a PAID withdrawal contributes NOTHING - locked " +
        "was consumed when the payout landed",
        await isClean(paidUser),
        JSON.stringify(await lockedFindingFor(paidUser)));

    // ---- 2e. the detector still bites ----
    //
    // Non-vacuity. Every assertion above passes if the reconciler
    // simply never reports anything, so one case must still FAIL:
    // a SUBMITTING withdrawal whose funds were wrongly released
    // is exactly the bug REVIEW_REQUIRED exists to prevent, and
    // the reconciler must catch it.
    const leaked = await makeUser("rc_leak");
    const leakedW = await reserveFor(leaked, 3_000_000);

    await releaseToAvailable(leaked, 3_000_000);
    await advanceWithdrawal(leakedW.id, "SUBMITTING", "");

    check("O2e an in-flight withdrawal whose funds were released " +
        "IS reported - the detector has not been blinded",
        (await lockedFindingFor(leaked)) !== undefined,
        JSON.stringify(
            (await reconcileWallets({ db, userId: leaked }))
                .discrepancies).slice(0, 300));

    // ---- 3. both at once ----
    const both = await makeUser("rc_both");

    const bothMatch = await lockIntoEscrow(both, ENTRY_FEE);
    const wBoth = await reserveFor(both, 4_000_000);

    check("O3 a wallet holding BOTH reconciles clean",
        await isClean(both),
        JSON.stringify(await lockedFindingFor(both)));

    check("O3b and its locked_balance really is the sum of the " +
        "two - the fixture is not trivially satisfied",
        String((await wallet(both)).locked_balance) ===
            String(ENTRY_FEE + 4_000_000));

    // ---- 6/13. THE WITHDRAWAL TERM IS LOAD-BEARING ----
    //
    // Not "the SQL mentions withdrawals". The proof is that
    // REMOVING the withdrawal's contribution - by cancelling the
    // row WITHOUT returning the funds, which is exactly the state
    // the escrow-only reconciler effectively assumed - makes the
    // very same wallet report a mismatch of exactly that amount.
    await db.query(
        `UPDATE withdrawals SET status = 'CANCELLED',
             released_at = NOW() WHERE id = $1`, [wBoth.id]);

    const withoutTerm = await lockedFindingFor(both);

    check("O4 with the withdrawal no longer RESERVED, the SAME " +
        "wallet is reported as a mismatch",
        withoutTerm !== null,
        "the withdrawal term contributes nothing - it is not " +
        "load-bearing");

    check("O4b and the gap is exactly the withdrawal amount",
        withoutTerm && withoutTerm.delta === String(4_000_000),
        withoutTerm && withoutTerm.delta);

    check("O4c the reported expectation falls back to the escrow " +
        "alone",
        withoutTerm && withoutTerm.expected === String(ENTRY_FEE),
        withoutTerm && withoutTerm.expected);

    check("O4d a CANCELLED withdrawal contributes ZERO - it is " +
        "excluded, not subtracted",
        withoutTerm && withoutTerm.reserved === "0",
        withoutTerm && withoutTerm.reserved);

    // Restored exactly: the row goes back to RESERVED and the
    // stamp is cleared, which is the state the wallet's balance
    // has described all along.
    await db.query(
        `UPDATE withdrawals SET status = 'RESERVED',
             released_at = NULL WHERE id = $1`, [wBoth.id]);

    check("O4e restored - the wallet reconciles clean again",
        await isClean(both));

    // ---- 4. a real release makes the term legitimately zero ----
    const bothBeforeRelease = await wallet(both);

    await releaseWithdrawal(both, wBoth.id, { db });

    check("O5 after a REAL release the wallet still reconciles " +
        "clean - the funds came back as the row stopped counting",
        await isClean(both),
        JSON.stringify(await lockedFindingFor(both)));

    check("O5b locked fell by exactly the released amount",
        BigInt(bothBeforeRelease.locked_balance) -
            BigInt((await wallet(both)).locked_balance) ===
            BigInt(4_000_000));

    check("O5c and the escrow term alone now explains the wallet",
        String((await wallet(both)).locked_balance) ===
            String(ENTRY_FEE));

    // ---- 5. an incorrect locked_balance is still detected ----
    const trueLockedOnly =
        String((await wallet(onlyWithdrawal)).locked_balance);

    await db.query(
        `UPDATE wallets SET locked_balance = locked_balance + 700
         WHERE user_id = $1`, [onlyWithdrawal]);

    const drifted = await lockedFindingFor(onlyWithdrawal);

    check("O6 a genuinely wrong locked_balance is still caught",
        drifted !== null);

    check("O6b the expectation names the withdrawal term",
        drifted && drifted.expected === String(3_000_000) &&
        drifted.reserved === String(3_000_000) &&
        drifted.escrow === "0",
        JSON.stringify(drifted));

    check("O6c and the drift is reported exactly",
        drifted && drifted.delta === "700", drifted && drifted.delta);

    await db.query(
        `UPDATE wallets SET locked_balance = $1 WHERE user_id = $2`,
        [trueLockedOnly, onlyWithdrawal]);

    check("O6d restored, and clean again",
        await isClean(onlyWithdrawal));

    // ---- 6-12. reconciliation still changes nothing ----
    //
    // M proved this before withdrawals existed in the reconciler.
    // Re-proved here with withdrawals present and with a KNOWN
    // mismatch on the table, because a new read is exactly where
    // a "helpful" repair would be introduced.
    const snapshotO = async () => ({
        wallets: (await db.query(
            `SELECT user_id, available_balance, locked_balance,
                    updated_at
             FROM wallets ORDER BY user_id`)).rows,
        ledger: await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`),
        escrows: (await db.query(
            `SELECT id, amount, released_amount, status
             FROM escrows ORDER BY id`)).rows,
        withdrawals: (await db.query(
            `SELECT id, user_id, amount, status, released_at,
                    updated_at
             FROM withdrawals ORDER BY id`)).rows
    });

    // A wallet that IS wrong, so the scan below has something it
    // might be tempted to fix.
    await db.query(
        `UPDATE wallets SET locked_balance = locked_balance + 900
         WHERE user_id = $1`, [both]);

    const beforeO = await snapshotO();

    await reconcileWallets({ db });
    await reconcileWallets({ db, userId: both });
    await reconcileWallets({ db, userId: onlyWithdrawal });

    const afterO = await snapshotO();

    check("O7 no wallet row changed",
        JSON.stringify(beforeO.wallets) ===
            JSON.stringify(afterO.wallets));

    check("O8 no ledger row was created",
        beforeO.ledger === afterO.ledger,
        `${beforeO.ledger} -> ${afterO.ledger}`);

    check("O9 no escrow was created or changed",
        JSON.stringify(beforeO.escrows) ===
            JSON.stringify(afterO.escrows));

    check("O10 no withdrawal status or released_at changed",
        JSON.stringify(beforeO.withdrawals) ===
            JSON.stringify(afterO.withdrawals));

    check("O11 the scan really did see the mismatch it declined " +
        "to fix",
        (await lockedFindingFor(both)) !== null,
        "O7-O10 are vacuous if there was nothing to repair");

    await db.query(
        `UPDATE wallets SET locked_balance = locked_balance - 900
         WHERE user_id = $1`, [both]);

    check("O12 restored, and clean again",
        await isClean(both));

    // ---- 11/12. no lock, no transaction, on the NEW query too ----
    const reconSourceO = executableSource(fs.readFileSync(
        path.join(REPO_ROOT, "server/wallet/LedgerReconciliation.js"),
        "utf8"));

    check("O13 the withdrawals read takes no row lock",
        /FROM withdrawals/i.test(reconSourceO) &&
        !/FOR\s+UPDATE/i.test(reconSourceO));

    check("O14 and opens no transaction",
        !/["'`]\s*(BEGIN|COMMIT|ROLLBACK)\s*["'`]/
            .test(reconSourceO) &&
        !/\.connect\(\)/.test(reconSourceO));

    // ---- O15 WIDENED BY 012, NOT WEAKENED ----
    //
    // It read "status = 'RESERVED'" and that was the whole
    // contract while a withdrawal had two states. Migration 012
    // gave it seven, four of which still hold funds in
    // wallet.locked, so the predicate had to widen - and this
    // assertion widens WITH it rather than being relaxed into
    // "RESERVED appears somewhere", which would pass against a
    // query that had quietly dropped the other three.
    //
    // Both halves are load-bearing:
    //
    //   every holding state PRESENT - a missing one means
    //   in-flight payouts get reported as LOCKED_MISMATCH, the
    //   false positive section O exists to prevent
    //
    //   every terminal state ABSENT - a stray one means the
    //   reconciler expects locked funds that were already
    //   returned or spent, which is the same lie in reverse
    //
    // Read from executableSource, so comments naming these states
    // cannot satisfy it; only the query can.
    const withdrawalPredicate =
        (reconSourceO.match(
            /FROM withdrawals[\s\S]{0,400}?GROUP BY/i) || [""])[0];

    check("O15a the withdrawal predicate was actually extracted",
        withdrawalPredicate.length > 0,
        "non-vacuity: the two assertions below are meaningless " +
        "against an empty string");

    for (const holding of [
        "RESERVED", "SUBMITTING", "SUBMITTED", "REVIEW_REQUIRED"
    ]) {

        check(`O15b it selects ${holding} - funds are still locked`,
            new RegExp(`'${holding}'`).test(withdrawalPredicate),
            withdrawalPredicate.slice(0, 300));

    }

    for (const terminal of ["PAID", "FAILED", "CANCELLED"]) {

        check(`O15c it does NOT select ${terminal} - those funds ` +
            "have been returned or spent",
            !new RegExp(`'${terminal}'`).test(withdrawalPredicate),
            withdrawalPredicate.slice(0, 300));

    }

    // ---- fixtures removed exactly ----
    await db.query(
        `DELETE FROM escrows WHERE match_id = ANY($1::uuid[])`,
        [[escrowMatch, bothMatch]]);

    await db.query(
        `UPDATE wallets
         SET available_balance = available_balance + $1,
             locked_balance = locked_balance - $1
         WHERE user_id = ANY($2::uuid[])`,
        [ENTRY_FEE, [onlyEscrow, both]]);

    await db.query(
        `DELETE FROM match_players WHERE match_id = ANY($1::uuid[])`,
        [[escrowMatch, bothMatch]]);

    await db.query(
        `DELETE FROM matches WHERE id = ANY($1::uuid[])`,
        [[escrowMatch, bothMatch]]);

    check("O16 the escrow fixtures were removed and the wallets " +
        "restored",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE match_id = ANY($1::uuid[])`,
            [[escrowMatch, bothMatch]]) === 0 &&
        String((await wallet(both)).locked_balance) === "0" &&
        String((await wallet(onlyEscrow)).locked_balance) === "0");

    check("O17 the tournament escrow from section G is still " +
        "intact - section O disturbed nothing",
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE tournament_id = $1 AND status = 'LOCKED'`,
            [cup.id]) === 1);

    // ========================================================
    section("P. reconciliation against a REAL ledger history");
    // ========================================================
    //
    // R-3. Section O proved the LOCKED side understands
    // withdrawals. It could not prove anything about the AVAILABLE
    // side, and the reason is structural rather than an oversight
    // in any one assertion:
    //
    //   LedgerReconciliation :487-498 treats a wallet with ZERO
    //   ledger rows as a NO_LEDGER *note* and skips the available
    //   comparison entirely.
    //
    // Every section O fixture is exactly that wallet. makeUser
    // seeds available_balance directly (:188-195, deliberately,
    // "the fixture does not help it") and lockIntoEscrow moves
    // money with a bare UPDATE. So O3, O4e and O5 assert isClean
    // against wallets whose available check never executed - and
    // isClean would have kept returning true no matter how wrong
    // that check was.
    //
    // The defect it hid: reserveWithdrawal moves available into
    // locked and writes NO ledger row, on purpose (011:29-35).
    // The head therefore stops following available the moment a
    // reservation opens, and comparing them directly reported
    // every such wallet as an AVAILABLE_MISMATCH.
    //
    // Section P exists to make that check run. Every wallet below
    // is funded through the REAL WalletService.credit so it has a
    // genuine ledger chain, and P0 asserts the chain exists before
    // any conclusion is drawn from it. A test that can pass
    // through NO_LEDGER proves nothing here, so the non-vacuity
    // guard comes first and is repeated per fixture.

    /**
     * A user whose balance came from the REAL ledger writer.
     *
     * makeUser seeds START_BALANCE directly with no opening row -
     * which reconciliation must cope with (header note 5), and
     * which credit() then builds on: its first ledger row states
     * the opening figure in balance_before. After one credit the
     * head and available agree, which is the clean starting point
     * every case below perturbs.
     */
    async function ledgerBackedUser(label, creditAmount) {

        const id = await makeUser(label);

        await WalletService.credit(
            id, creditAmount, "DEPOSIT", null, "cp159 fixture");

        return id;

    }

    const ledgerRows = (userId) =>
        num(`SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [userId]);

    const ledgerHead = async (userId) =>
        (await one(
            `SELECT balance_after FROM wallet_transactions
             WHERE user_id = $1
             ORDER BY created_at DESC, id DESC LIMIT 1`,
            [userId]) || { balance_after: null }).balance_after;

    const availableFindingFor = async (userId) =>
        (await reconcileWallets({ db, userId })).discrepancies
            .find((d) =>
                d.code === RECONCILIATION_CODES.AVAILABLE_MISMATCH)
        || null;

    const noteCodesFor = async (userId) =>
        (await reconcileWallets({ db, userId })).notes
            .map((n) => n.note);

    // ---- P0. the fixture is genuinely ledger-backed ----
    //
    // START_BALANCE seeded + 50 USDT credited = 100 USDT of head,
    // which is the 100 the R-3 worked example uses.
    const CREDIT = 50 * 1_000_000;
    const HEAD = START_BALANCE + CREDIT;
    const RESERVE = 30 * 1_000_000;

    const backed = await ledgerBackedUser("p_base", CREDIT);

    check("P0 the fixture wrote a REAL ledger row",
        await ledgerRows(backed) >= 1,
        String(await ledgerRows(backed)));

    check("P0b its latest balance_after exists and is the head",
        (await ledgerHead(backed)) !== null &&
        String(await ledgerHead(backed)) === String(HEAD),
        String(await ledgerHead(backed)));

    check("P0c so reconciliation does NOT report NO_LEDGER - the " +
        "available check actually runs for this wallet",
        !(await noteCodesFor(backed))
            .includes("NO_LEDGER"),
        JSON.stringify(await noteCodesFor(backed)));

    check("P0d and the wallet is clean before anything is reserved",
        await isClean(backed),
        JSON.stringify(
            (await reconcileWallets({ db, userId: backed }))
                .discrepancies));

    // ---- P1. RESERVED: head 100, available 70, CLEAN ----
    const pReserved = await reserveFor(backed, RESERVE);

    check("P1a the reservation moved available without touching " +
        "the ledger head",
        String((await wallet(backed)).available_balance) ===
            String(HEAD - RESERVE) &&
        String(await ledgerHead(backed)) === String(HEAD),
        `${(await wallet(backed)).available_balance} / ` +
        `${await ledgerHead(backed)}`);

    check("P1b reserveWithdrawal wrote NO ledger row - the " +
        "011:29-35 contract is intact",
        await ledgerRows(backed) === 1,
        String(await ledgerRows(backed)));

    check("P1 a RESERVED withdrawal on a ledger-backed wallet " +
        "reconciles CLEAN",
        await isClean(backed),
        JSON.stringify(
            (await reconcileWallets({ db, userId: backed }))
                .discrepancies));

    // ---- P1c. THE DEFECT, DEMONSTRATED ----
    //
    // Not a claim about the source. The two figures are read from
    // the database and shown to disagree by exactly the reserved
    // amount - which is what the OLD production comparison
    // (head !== available) tested, and what it would have
    // reported. The corrected reconciler, above, calls the same
    // wallet clean.
    //
    // The old comparison is expressed here and NOWHERE in
    // production.
    check("P1c the old head-vs-available comparison WOULD have " +
        "failed on this sound wallet - R-3 reproduced",
        BigInt(await ledgerHead(backed)) !==
            BigInt((await wallet(backed)).available_balance) &&
        BigInt(await ledgerHead(backed)) -
            BigInt((await wallet(backed)).available_balance) ===
            BigInt(RESERVE),
        `head ${await ledgerHead(backed)} vs available ` +
        `${(await wallet(backed)).available_balance}`);

    // ---- P2-P4. every other holding state, same wallet ----
    //
    // The withdrawal row alone is advanced; the wallet is
    // deliberately untouched, because the funds genuinely stay
    // locked in all three (012:27-48). Same posture as O2b.
    for (const [label, status, stamps] of [
        ["P2 SUBMITTING", "SUBMITTING", ""],
        ["P3 SUBMITTED", "SUBMITTED", ", submitted_at = NOW()"],
        ["P4 REVIEW_REQUIRED", "REVIEW_REQUIRED",
            ", review_required_at = NOW()"]
    ]) {

        await advanceWithdrawal(pReserved.id, status, stamps);

        check(`${label} still holds funds, so it reconciles CLEAN`,
            await isClean(backed),
            JSON.stringify(
                (await reconcileWallets({ db, userId: backed }))
                    .discrepancies));

        check(`${label}b and the available check really ran`,
            !(await noteCodesFor(backed)).includes("NO_LEDGER"));

    }

    // ---- P5. FAILED - production semantics, funds returned ----
    //
    // No production code writes FAILED yet, so the fixture does
    // what TRANSACTION D will: return locked -> available and
    // stamp the row, atomically. The head is untouched, because
    // nothing left the platform - and the wallet must now
    // reconcile with NO subtraction at all, since a FAILED
    // withdrawal holds nothing.
    {
        const client = await db.connect();

        try {

            await client.query("BEGIN");

            await client.query(
                `UPDATE wallets
                 SET locked_balance = locked_balance - $2,
                     available_balance = available_balance + $2,
                     updated_at = NOW()
                 WHERE user_id = $1`, [backed, RESERVE]);

            await client.query(
                `UPDATE withdrawals
                 SET status = 'FAILED', failed_at = NOW(),
                     released_at = NOW(), updated_at = NOW()
                 WHERE id = $1`, [pReserved.id]);

            await client.query("COMMIT");

        } catch (error) {

            await client.query("ROLLBACK").catch(() => {});

            throw error;

        } finally {

            client.release();

        }
    }

    check("P5 a FAILED withdrawal returned the funds and " +
        "reconciles CLEAN - it is subtracted from neither side",
        await isClean(backed) &&
        String((await wallet(backed)).available_balance) ===
            String(HEAD) &&
        String((await wallet(backed)).locked_balance) === "0",
        JSON.stringify(
            (await reconcileWallets({ db, userId: backed }))
                .discrepancies));

    check("P5b available is back AT the head - which is exactly " +
        "why a terminal state must not be subtracted",
        BigInt(await ledgerHead(backed)) ===
            BigInt((await wallet(backed)).available_balance));

    // ---- P6. CANCELLED through the REAL release path ----
    const cancelled = await ledgerBackedUser("p_cancel", CREDIT);
    const toCancel = await reserveFor(cancelled, RESERVE);

    check("P6a reserved and clean before cancelling",
        await isClean(cancelled) &&
        await ledgerRows(cancelled) === 1);

    const releasedP6 = await releaseWithdrawal(
        cancelled, toCancel.id, { db });

    check("P6 a CANCELLED withdrawal reconciles CLEAN",
        releasedP6.success === true &&
        await isClean(cancelled) &&
        String((await wallet(cancelled)).available_balance) ===
            String(HEAD),
        JSON.stringify(
            (await reconcileWallets({ db, userId: cancelled }))
                .discrepancies));

    check("P6b the real release wrote no ledger row either",
        await ledgerRows(cancelled) === 1,
        String(await ledgerRows(cancelled)));

    // ---- P7. TWO active withdrawals, summed not handled once ----
    //
    // 30 reserved + 20 submitted against a head of 100 leaves 50
    // available. An implementation that subtracted only the first
    // row, or only the newest, reports a mismatch of exactly the
    // other one.
    const two = await ledgerBackedUser("p_two", CREDIT);

    const w30 = await reserveFor(two, 30 * 1_000_000);
    const w20 = await reserveFor(two, 20 * 1_000_000);

    await advanceWithdrawal(w20.id, "SUBMITTED",
        ", submitted_at = NOW()");

    check("P7a the wallet really is head 100 / available 50",
        String(await ledgerHead(two)) === String(HEAD) &&
        String((await wallet(two)).available_balance) ===
            String(HEAD - 50 * 1_000_000),
        `${await ledgerHead(two)} / ` +
        `${(await wallet(two)).available_balance}`);

    check("P7 TWO active withdrawals in DIFFERENT states " +
        "reconcile CLEAN - the term is a SUM",
        await isClean(two),
        JSON.stringify(
            (await reconcileWallets({ db, userId: two }))
                .discrepancies));

    check("P7b and the locked side agrees with the same two rows",
        String((await wallet(two)).locked_balance) ===
            String(50 * 1_000_000) &&
        (await lockedFindingFor(two)) === null);

    // ---- P8. holding AND terminal together ----
    //
    // 30 RESERVED + 20 SUBMITTED still held; 10 FAILED and 5
    // CANCELLED already returned. Only 50 may be subtracted. An
    // implementation that subtracted all four would report a
    // mismatch of exactly 15.
    const mixedP = await ledgerBackedUser("p_mixed", CREDIT);

    const m30 = await reserveFor(mixedP, 30 * 1_000_000);
    const m20 = await reserveFor(mixedP, 20 * 1_000_000);
    const m10 = await reserveFor(mixedP, 10 * 1_000_000);

    await advanceWithdrawal(m20.id, "SUBMITTED",
        ", submitted_at = NOW()");

    // m10 -> FAILED, funds returned, in one transaction.
    {
        const client = await db.connect();

        try {

            await client.query("BEGIN");

            await client.query(
                `UPDATE wallets
                 SET locked_balance = locked_balance - $2,
                     available_balance = available_balance + $2
                 WHERE user_id = $1`, [mixedP, 10 * 1_000_000]);

            await client.query(
                `UPDATE withdrawals
                 SET status = 'FAILED', failed_at = NOW(),
                     released_at = NOW()
                 WHERE id = $1`, [m10.id]);

            await client.query("COMMIT");

        } catch (error) {

            await client.query("ROLLBACK").catch(() => {});

            throw error;

        } finally {

            client.release();

        }
    }

    // m5 -> CANCELLED through the real service.
    const m5 = await reserveFor(mixedP, 5 * 1_000_000);
    const releasedM5 = await releaseWithdrawal(
        mixedP, m5.id, { db });

    check("P8a the fixture built all four states",
        releasedM5.success === true &&
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1 AND status IN
                 ('RESERVED','SUBMITTED','FAILED','CANCELLED')`,
            [mixedP]) === 4);

    check("P8b only 50 is actually held",
        String((await wallet(mixedP)).locked_balance) ===
            String(50 * 1_000_000) &&
        String((await wallet(mixedP)).available_balance) ===
            String(HEAD - 50 * 1_000_000),
        `${(await wallet(mixedP)).locked_balance} / ` +
        `${(await wallet(mixedP)).available_balance}`);

    check("P8 holding AND terminal withdrawals together " +
        "reconcile CLEAN - terminal states are not subtracted",
        await isClean(mixedP),
        JSON.stringify(
            (await reconcileWallets({ db, userId: mixedP }))
                .discrepancies));

    // ---- P9. the head is the LATEST row, over several ----
    const many = await ledgerBackedUser("p_many", CREDIT);

    await WalletService.credit(
        many, 7 * 1_000_000, "DEPOSIT", null, "cp159 second");

    await WalletService.credit(
        many, 3 * 1_000_000, "DEPOSIT", null, "cp159 third");

    const MANY_HEAD = HEAD + 10 * 1_000_000;

    check("P9a three ledger rows, head is the newest",
        await ledgerRows(many) === 3 &&
        String(await ledgerHead(many)) === String(MANY_HEAD),
        `${await ledgerRows(many)} rows, head ` +
        `${await ledgerHead(many)}`);

    await reserveFor(many, RESERVE);

    check("P9 a reservation over a multi-row ledger reconciles " +
        "CLEAN against the LATEST head",
        await isClean(many) &&
        String((await wallet(many)).available_balance) ===
            String(MANY_HEAD - RESERVE),
        JSON.stringify(
            (await reconcileWallets({ db, userId: many }))
                .discrepancies));

    // ========================================================
    // P-NEG. the fix did not blind the detector
    // ========================================================

    // ---- NEGATIVE A: available short by 1 ----
    const negA = await ledgerBackedUser("p_nega", CREDIT);

    await reserveFor(negA, RESERVE);

    check("PN1a clean before corruption",
        await isClean(negA));

    await db.query(
        `UPDATE wallets SET available_balance = available_balance - 1
         WHERE user_id = $1`, [negA]);

    const findingA = await availableFindingFor(negA);

    check("PN1 available short by ONE unit is still reported",
        findingA !== null,
        "the widened check has blinded AVAILABLE_MISMATCH");

    check("PN1b and the delta is exactly -1",
        findingA && findingA.delta === "-1",
        findingA && findingA.delta);

    check("PN1c the finding names BOTH parts of the expectation",
        findingA &&
        findingA.head === String(HEAD) &&
        findingA.holding === String(RESERVE),
        JSON.stringify(findingA));

    // ---- NEGATIVE B: the ledger head itself corrupted ----
    const negB = await ledgerBackedUser("p_negb", CREDIT);

    await reserveFor(negB, RESERVE);

    check("PN2a clean before corruption",
        await isClean(negB));

    await db.query(
        `UPDATE wallet_transactions
         SET balance_after = balance_after + 1
         WHERE id = (SELECT id FROM wallet_transactions
                     WHERE user_id = $1
                     ORDER BY created_at DESC, id DESC LIMIT 1)`,
        [negB]);

    check("PN2 a corrupted latest balance_after is still reported",
        (await availableFindingFor(negB)) !== null,
        "corrupting the head no longer fails the check");

    // ---- NEGATIVE C: a terminal row must not be subtracted ----
    //
    // The mirror of P5/P6: if the predicate ever widened to
    // include CANCELLED, this wallet - whose funds came back -
    // would be reported as 30 short. Proving the detector fires
    // on that mistake is what stops the fix being "subtract every
    // withdrawal".
    const negC = await ledgerBackedUser("p_negc", CREDIT);
    const cW = await reserveFor(negC, RESERVE);

    await releaseWithdrawal(negC, cW.id, { db });

    check("PN3a a cancelled withdrawal leaves the wallet clean",
        await isClean(negC));

    // The funds are back; now put the row back into a holding
    // state WITHOUT re-locking them. That is precisely the state
    // a wrongly-widened predicate would believe in, and it must
    // be reported on BOTH sides.
    await db.query(
        `UPDATE withdrawals
         SET status = 'RESERVED', released_at = NULL
         WHERE id = $1`, [cW.id]);

    check("PN3 a holding row whose funds were already returned " +
        "is reported on the AVAILABLE side",
        (await availableFindingFor(negC)) !== null,
        "the available term is not load-bearing");

    check("PN3b and on the LOCKED side, as section O established",
        (await lockedFindingFor(negC)) !== null);

    check("PN3c the available gap is exactly the amount that " +
        "should not have been subtracted",
        (await availableFindingFor(negC)).delta === String(RESERVE),
        (await availableFindingFor(negC)).delta);

    // ---- P10. reconciliation still changed nothing ----
    check("P10 section P wrote no ledger row through the " +
        "reconciler - it is still read-only",
        await ledgerRows(backed) === 1 &&
        await ledgerRows(two) === 1 &&
        await ledgerRows(mixedP) === 1,
        `${await ledgerRows(backed)}/${await ledgerRows(two)}/` +
        `${await ledgerRows(mixedP)}`);

    check("P10b and no withdrawal reached a state 012 forbids",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE status NOT IN (
                 'RESERVED','SUBMITTING','SUBMITTED','PAID',
                 'FAILED','CANCELLED','REVIEW_REQUIRED')`) === 0);

    // ---- P10c SCOPED TO SECTION P, AND HERE IS WHY ----
    //
    // This read `... FROM withdrawals WHERE status = 'PAID'`
    // across the WHOLE scratch database, and it failed - for a
    // real reason, but not the one it was testing.
    //
    // Section O's O2d fixture at :1306-1322 deliberately creates a
    // PAID withdrawal. It decrements locked WITHOUT crediting
    // available - the wallet effect a real payout has, since the
    // money left the platform - and then advances the row, in
    // order to prove a PAID withdrawal contributes NOTHING to the
    // locked expectation. That row is load-bearing for O2d and
    // must stay exactly where it is.
    //
    // So the global form was measuring another section's fixture,
    // and it would have kept failing however correct section P
    // was. The claim P10c is actually making is about SECTION P:
    // that the R-3 work neither implemented PAID accounting nor
    // needed to simulate it. Scoped to section P's own wallets
    // that claim is exactly as strong, and it is now testing what
    // its name says.
    //
    // ---- SCOPED BY USER, NOT BY CAPTURED ID ----
    // Every section P withdrawal belongs to one of these eight
    // wallets, including the three whose ids were never bound to a
    // variable - P9's, PN1's and PN2's reservations. An id list
    // would go quietly incomplete the first time a case forgot to
    // capture one, and a narrowing that silently stops covering
    // rows is the failure mode this whole checkpoint exists to
    // fix. A user list cannot drift that way.
    const SECTION_P_USERS = [
        backed, cancelled, two, mixedP, many, negA, negB, negC
    ];

    const sectionPWithdrawals = await num(
        `SELECT COUNT(*)::int AS n FROM withdrawals
         WHERE user_id = ANY($1::uuid[])`, [SECTION_P_USERS]);

    check("P10c-nv section P created the twelve withdrawals the " +
        "claim below is about - it is not vacuous",
        sectionPWithdrawals === 12,
        `${sectionPWithdrawals} withdrawals across ` +
        `${SECTION_P_USERS.length} wallets`);

    check("P10c no PAID accounting was invented - not one section " +
        "P withdrawal is PAID",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = ANY($1::uuid[])
             AND status = 'PAID'`, [SECTION_P_USERS]) === 0,
        JSON.stringify((await db.query(
            `SELECT id, status FROM withdrawals
             WHERE user_id = ANY($1::uuid[])
             AND status = 'PAID'`, [SECTION_P_USERS])).rows));

    check("P10d and section O's ONE deliberate PAID fixture is " +
        "still there, untouched - O2d depends on it",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1 AND status = 'PAID'`,
            [paidUser]) === 1,
        "section P disturbed section O's PAID fixture");

    check("P10e so the only PAID row in the database is that one " +
        "- the boundary is stated, not assumed",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE status = 'PAID'`) === 1,
        JSON.stringify((await db.query(
            `SELECT user_id, status FROM withdrawals
             WHERE status = 'PAID'`)).rows));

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
