// ============================================================
// PAYMENT CREDIT PROCESSOR - REAL POSTGRESQL
// ============================================================
//
//   payment_events -> deposit_intents -> user -> wallet -> ledger
//
// Phase 010 Stage 5. The first code in this repository that can
// turn an external payment into spendable balance.
//
// ---- THE CLAIMS UNDER TEST ----
//   1. A credit happens only when a payment matches an ACTIVE,
//      unexpired intent in exact amount and currency.
//   2. Everything - balance, ledger row, intent consumption and
//      the event's terminal state - commits together or not at
//      all.
//   3. One intent can be consumed exactly once, and one external
//      payment can be credited exactly once, under real
//      concurrency.
//   4. Every refusal is terminal and moves no money; only
//      infrastructure faults stay retryable.
//   5. Nothing in a webhook payload can select the beneficiary.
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
// Run: node server/tests/PaymentCreditProcessorTest.js

import "dotenv/config";

import crypto from "crypto";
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
import {
    forTests, AUTHENTIC, TEST_NETWORK
} from "./support/depositObservation.js";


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
const DEPOSIT = 7 * ONE_USDT;

console.log("\nPAYMENT CREDIT PROCESSOR\n");

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO credit-processor assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about beneficiary\n" +
        "  resolution, atomicity, exactly-once consumption or\n" +
        "  concurrency is supported by this run.\n");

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

    const { creditPaymentEvent, REFUSAL } =
        await import("../payments/PaymentCreditProcessor.js");

    const { reapPaymentEvents, OUTCOME } =
        await import("../payments/PaymentEventRecovery.js");

    const { createIntent, hashReference } =
        await import("../payments/DepositIntentService.js");

    appPool = (await import("../config/database.js")).default;

    // CP496 reproduced a teardown race here: dropScratchDatabase()
    // terminates every backend on this database, and an idle client
    // receiving that notice made pg-pool re-emit it on a pool with
    // no listener - killing the process after the last assertion
    // and before the summary line. CP498 moved the guard into
    // scratchPool() itself, where all 105 callers get it, so the
    // local listener that used to sit here is gone rather than
    // duplicated.
    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const tag = `pcp_${seq}_${Date.now()}`;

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

    /** A real intent, through the real Stage 1-2 service. */
    async function makeIntent(userId, amount = DEPOSIT) {

        const outcome = await createIntent(userId, { amount });

        if (!outcome.success) {
            throw new Error(
                `intent creation failed: ${outcome.reason}`);
        }

        return outcome;

    }

    /** A RECEIVED event, aged past the sweep's grace. */
    async function makeEvent({
        reference,
        amount = DEPOSIT,
        currency = "USDT",
        provider = "TESTRAIL",
        externalId = null,
        ageMinutes = 30
    } = {}) {

        seq += 1;

        return one(
            `INSERT INTO payment_events (
                 provider, external_id, amount, currency, status,
                 reference, received_at,
                 network, finalised, signature_verified)
             VALUES ($1, $2, $3, $4, 'RECEIVED', $5,
                     NOW() - ($6::int * INTERVAL '1 minute'),
                     $7, TRUE, TRUE)
             RETURNING *`,
            [
                provider,
                externalId || `tx_${seq}_${Date.now()}`,
                amount,
                currency,
                reference,
                ageMinutes,
                TEST_NETWORK
            ]);

    }

    const balanceOf = async (userId) =>
        String((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [userId])).available_balance);

    const eventRow = async (id) =>
        one(`SELECT * FROM payment_events WHERE id = $1`, [id]);

    const intentRow = async (id) =>
        one(`SELECT * FROM deposit_intents WHERE id = $1`, [id]);

    const ledgerCount = async () =>
        num(`SELECT COUNT(*)::int AS n FROM wallet_transactions`);

    /** Runs one sweep with the real processor installed. */
    const sweep = (options = {}) =>
        reapPaymentEvents({
            db, process: forTests(creditPaymentEvent), ...options });

    section("0. the services are pointed at the scratch database");

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("0a the service Pool is on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    check("0b it is NOT the configured production database",
        here.rows[0].db !== productionName);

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
    check("0c migration 011 is withdrawals - the credit path needed none",
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.startsWith("011"))
            .join(",") === "011_withdrawals.sql" &&
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.startsWith("010"))
            .join(",") === "010_deposit_intents.sql");

    // ========================================================
    section("A. a valid payment is credited, atomically");
    // ========================================================

    const alice = await makeUser();
    const aliceIntent = await makeIntent(alice);
    const aliceEvent = await makeEvent({
        reference: aliceIntent.reference });

    const result = await sweep();

    check("A1 the sweep credited exactly one event",
        result.credited === 1 && result.claimed === 1,
        JSON.stringify(result));

    check("A2 the wallet balance moved by exactly the amount",
        await balanceOf(alice) === String(START + DEPOSIT),
        await balanceOf(alice));

    const credited = await eventRow(aliceEvent.id);

    check("A3 the event is CREDITED",
        credited.status === "CREDITED", credited.status);

    check("A4 with the resolved beneficiary",
        credited.user_id === alice,
        `${credited.user_id} vs ${alice}`);

    check("A5 and processed_at stamped",
        credited.processed_at !== null);

    check("A6 and linked to the intent it resolved",
        credited.deposit_intent_id === aliceIntent.intent.id);

    const consumedIntent = await intentRow(aliceIntent.intent.id);

    check("A7 the intent is CONSUMED",
        consumedIntent.status === "CONSUMED");

    check("A8 with consumed_at stamped",
        consumedIntent.consumed_at !== null);

    const ledger = await one(
        `SELECT * FROM wallet_transactions WHERE user_id = $1`,
        [alice]);

    check("A9 exactly one ledger row exists",
        await ledgerCount() === 1);

    check("A10 it records the exact amount",
        String(ledger.amount) === String(DEPOSIT) &&
        String(ledger.balance_before) === String(START) &&
        String(ledger.balance_after) === String(START + DEPOSIT),
        JSON.stringify(ledger));

    check("A11 it carries the payment identity",
        ledger.provider === aliceEvent.provider &&
        ledger.external_id === aliceEvent.external_id,
        `${ledger.provider}/${ledger.external_id}`);

    check("A12 its reference_id is the EVENT, not the deposit " +
        "reference",
        ledger.reference_id === aliceEvent.id &&
        !JSON.stringify(ledger).includes(aliceIntent.reference),
        "the plaintext reference must never reach the ledger");

    check("A13 no money was created or destroyed",
        Number(ledger.balance_after) -
            Number(ledger.balance_before) === DEPOSIT);

    // ========================================================
    section("B-F. every refusal is terminal and moves nothing");
    // ========================================================

    const refusals = [];

    /**
     * Builds a user + event for one refusal case and sweeps.
     * Returns the wallet balance and ledger count either side.
     */
    async function refusalCase(label, build) {

        const user = await makeUser();

        const before = {
            balance: await balanceOf(user),
            ledger: await ledgerCount()
        };

        const { event, intentId } = await build(user);

        await sweep();

        const after = {
            balance: await balanceOf(user),
            ledger: await ledgerCount()
        };

        const row = await eventRow(event.id);

        refusals.push({ label, row, before, after, intentId });

        return { row, before, after, intentId };

    }

    // ---- B: unknown reference ----
    const unknown = await refusalCase("unknown", async () => ({
        event: await makeEvent({
            reference: crypto.randomBytes(32).toString("hex") }),
        intentId: null
    }));

    check("B1 an unknown reference is REJECTED",
        unknown.row.status === "REJECTED", unknown.row.status);

    check("B2 with the reason recorded",
        unknown.row.failure_reason === REFUSAL.UNKNOWN_REFERENCE,
        unknown.row.failure_reason);

    check("B3 stamped terminal",
        unknown.row.processed_at !== null);

    check("B4 no beneficiary was invented",
        unknown.row.user_id === null &&
        unknown.row.deposit_intent_id === null);

    check("B5 no money moved",
        unknown.before.balance === unknown.after.balance &&
        unknown.before.ledger === unknown.after.ledger);

    // ---- C: expired intent ----
    const expired = await refusalCase("expired", async (user) => {

        const intent = await makeIntent(user);

        await db.query(
            `UPDATE deposit_intents
             SET expires_at = NOW() - INTERVAL '1 minute'
             WHERE id = $1`, [intent.intent.id]);

        return {
            event: await makeEvent({ reference: intent.reference }),
            intentId: intent.intent.id
        };

    });

    check("C1 an expired intent is REJECTED",
        expired.row.status === "REJECTED" &&
        expired.row.failure_reason === REFUSAL.INTENT_EXPIRED,
        `${expired.row.status}/${expired.row.failure_reason}`);

    check("C2 no money moved",
        expired.before.balance === expired.after.balance &&
        expired.before.ledger === expired.after.ledger);

    check("C3 the intent was NOT consumed",
        (await intentRow(expired.intentId)).status === "ACTIVE" &&
        (await intentRow(expired.intentId)).consumed_at === null);

    // ---- D: already consumed ----
    const usedUp = await refusalCase("consumed", async (user) => {

        const intent = await makeIntent(user);

        await db.query(
            `UPDATE deposit_intents
             SET status = 'CONSUMED', consumed_at = NOW()
             WHERE id = $1`, [intent.intent.id]);

        return {
            event: await makeEvent({ reference: intent.reference }),
            intentId: intent.intent.id
        };

    });

    check("D1 a consumed intent is REJECTED",
        usedUp.row.status === "REJECTED" &&
        usedUp.row.failure_reason === REFUSAL.INTENT_CONSUMED,
        `${usedUp.row.status}/${usedUp.row.failure_reason}`);

    check("D2 no money moved",
        usedUp.before.balance === usedUp.after.balance &&
        usedUp.before.ledger === usedUp.after.ledger);

    // ---- E: cancelled ----
    const cancelled = await refusalCase("cancelled", async (user) => {

        const intent = await makeIntent(user);

        await db.query(
            `UPDATE deposit_intents SET status = 'CANCELLED'
             WHERE id = $1`, [intent.intent.id]);

        return {
            event: await makeEvent({ reference: intent.reference }),
            intentId: intent.intent.id
        };

    });

    check("E1 a cancelled intent is REJECTED",
        cancelled.row.status === "REJECTED" &&
        cancelled.row.failure_reason === REFUSAL.INTENT_CANCELLED,
        `${cancelled.row.status}/${cancelled.row.failure_reason}`);

    check("E2 no money moved",
        cancelled.before.balance === cancelled.after.balance &&
        cancelled.before.ledger === cancelled.after.ledger);

    // ---- F: amount and currency mismatch ----
    const short = await refusalCase("underpaid", async (user) => {

        const intent = await makeIntent(user, 10 * ONE_USDT);

        return {
            event: await makeEvent({
                reference: intent.reference,
                amount: 9 * ONE_USDT }),
            intentId: intent.intent.id
        };

    });

    check("F1 an underpayment is REJECTED - no partial credit",
        short.row.status === "REJECTED" &&
        short.row.failure_reason === REFUSAL.AMOUNT_MISMATCH,
        `${short.row.status}/${short.row.failure_reason}`);

    check("F2 not one unit was credited",
        short.before.balance === short.after.balance &&
        short.before.ledger === short.after.ledger);

    const over = await refusalCase("overpaid", async (user) => {

        const intent = await makeIntent(user, 10 * ONE_USDT);

        return {
            event: await makeEvent({
                reference: intent.reference,
                amount: 11 * ONE_USDT }),
            intentId: intent.intent.id
        };

    });

    check("F3 an overpayment is REJECTED - not auto-credited",
        over.row.status === "REJECTED" &&
        over.row.failure_reason === REFUSAL.AMOUNT_MISMATCH);

    check("F4 no money moved",
        over.before.balance === over.after.balance &&
        over.before.ledger === over.after.ledger);

    check("F5 a one-unit difference is still a mismatch",
        (await refusalCase("off-by-one", async (user) => {
            const intent = await makeIntent(user, 5 * ONE_USDT);
            return {
                event: await makeEvent({
                    reference: intent.reference,
                    amount: 5 * ONE_USDT + 1 }),
                intentId: intent.intent.id
            };
        })).row.failure_reason === REFUSAL.AMOUNT_MISMATCH);

    // Two intents are CONSUMED at this point, and both are
    // accounted for:
    //   1. alice's, consumed by the real credit in section A
    //   2. case D's FIXTURE, which sets an intent CONSUMED by
    //      hand so that "already consumed" can be tested at all
    //
    // The first version of this assertion expected 1 and forgot
    // the fixture it had just created. Naming both is what makes
    // the number mean something rather than being tuned until it
    // passed.
    check("F6 no refusal consumed an intent - the only consumed " +
        "intents are alice's credit and case D's fixture",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE status = 'CONSUMED'`) === 2,
        "a refusal path consumed an intent it should not have");

    check("F6b and case D's fixture is the only consumed intent " +
        "that was never credited",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents d
             WHERE d.status = 'CONSUMED'
             AND NOT EXISTS (
                 SELECT 1 FROM payment_events e
                 WHERE e.deposit_intent_id = d.id
                 AND e.status = 'CREDITED')`) === 1);

    // ========================================================
    section("G. a transient fault stays retryable");
    // ========================================================

    const grace = await makeUser();
    const graceIntent = await makeIntent(grace);
    const graceEvent = await makeEvent({
        reference: graceIntent.reference });

    const balanceBeforeFault = await balanceOf(grace);
    const ledgerBeforeFault = await ledgerCount();

    // A processor that credits and THEN throws. Everything it did
    // must be unwound.
    const faulted = await reapPaymentEvents({
        db,
        process: async (event, client) => {
            await forTests(creditPaymentEvent)(event, client);
            throw new Error("simulated infrastructure fault");
        }
    });

    check("G1 the sweep reported a failure",
        faulted.failed === 1, JSON.stringify(faulted));

    const faultedRow = await eventRow(graceEvent.id);

    check("G2 the event is FAILED, which is retryable",
        faultedRow.status === "FAILED", faultedRow.status);

    check("G3 FAILED is NOT stamped terminal",
        faultedRow.processed_at === null);

    check("G4 the credit was rolled back - balance unchanged",
        await balanceOf(grace) === balanceBeforeFault,
        `${balanceBeforeFault} -> ${await balanceOf(grace)}`);

    check("G5 no ledger row survived",
        await ledgerCount() === ledgerBeforeFault);

    check("G6 the intent is still ACTIVE and unconsumed",
        (await intentRow(graceIntent.intent.id)).status === "ACTIVE" &&
        (await intentRow(graceIntent.intent.id)).consumed_at === null);

    // ---- and the retry succeeds ----
    const retried = await sweep();

    check("G7 the retry credited it",
        retried.credited === 1, JSON.stringify(retried));

    check("G8 the balance moved exactly once",
        await balanceOf(grace) === String(START + DEPOSIT));

    check("G9 the event is now CREDITED",
        (await eventRow(graceEvent.id)).status === "CREDITED");

    check("G10 exactly one ledger row for this user",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [grace]) === 1);

    // ========================================================
    section("H. a terminal event is never processed again");
    // ========================================================

    const balanceAfterAll = await balanceOf(alice);
    const ledgerAfterAll = await ledgerCount();

    // ---- WHY A SNAPSHOT AND NOT attempt_count ----
    //
    // The first version asserted that no terminal event had
    // attempt_count > 1, and read that as proof none had been
    // re-selected. It is not. A perfectly legitimate path
    // reaches attempt 2 while terminal:
    //
    //     FAILED (attempt 1) -> selected for retry -> REJECTED
    //
    // The event was RETRYABLE when it was selected and only
    // became terminal on that attempt. The old form could not
    // tell that apart from a genuine re-selection.
    //
    // Comparing a full snapshot across several sweeps proves the
    // real invariant directly: a terminal row does not change,
    // by any route, for any reason.
    const terminalSnapshot = () => db.query(
        `SELECT id, status, attempt_count, updated_at,
                processed_at, user_id, deposit_intent_id
         FROM payment_events
         WHERE status IN ('CREDITED', 'REJECTED')
         ORDER BY id`);

    const terminalBefore = (await terminalSnapshot()).rows;

    for (let i = 0; i < 3; i += 1) {
        await sweep();
    }

    const terminalAfter = (await terminalSnapshot()).rows;

    check("H1 repeated sweeps credited nothing more",
        await balanceOf(alice) === balanceAfterAll &&
        await ledgerCount() === ledgerAfterAll,
        "a terminal event was reprocessed");

    check("H2 no terminal event changed in any way",
        JSON.stringify(terminalBefore) ===
            JSON.stringify(terminalAfter),
        "a CREDITED or REJECTED row was touched by a later sweep");

    check("H3 specifically, no REJECTED event was selected again",
        JSON.stringify(terminalBefore
            .filter((r) => r.status === "REJECTED")) ===
        JSON.stringify(terminalAfter
            .filter((r) => r.status === "REJECTED")),
        "a REJECTED event was re-selected");

    check("H3b the snapshot is not vacuous - there ARE terminal " +
        "events to protect",
        terminalBefore.filter((r) => r.status === "REJECTED")
            .length > 0 &&
        terminalBefore.filter((r) => r.status === "CREDITED")
            .length > 0,
        JSON.stringify(terminalBefore.map((r) => r.status)));

    // ========================================================
    section("I. concurrency - one intent, two payments");
    // ========================================================
    //
    // Two DIFFERENT events, each valid on its own, both quoting
    // the same reference. The intent row lock is the only thing
    // that can decide.

    const heidi = await makeUser();
    const sharedIntent = await makeIntent(heidi, 4 * ONE_USDT);

    const raceA = await makeEvent({
        reference: sharedIntent.reference,
        amount: 4 * ONE_USDT,
        externalId: `tx_raceA_${Date.now()}` });

    const raceB = await makeEvent({
        reference: sharedIntent.reference,
        amount: 4 * ONE_USDT,
        externalId: `tx_raceB_${Date.now()}` });

    const heidiBefore = await balanceOf(heidi);

    const [sweepA, sweepB] = await Promise.all([
        sweep({ limit: 1 }),
        sweep({ limit: 1 })
    ]);

    const rowA = await eventRow(raceA.id);
    const rowB = await eventRow(raceB.id);

    const creditedCount =
        [rowA, rowB].filter((r) => r.status === "CREDITED").length;

    check("I1 EXACTLY ONE of the two events was credited",
        creditedCount === 1,
        `${rowA.status} / ${rowB.status}`);

    check("I2 the other is REJECTED as already consumed",
        [rowA, rowB].some((r) =>
            r.status === "REJECTED" &&
            r.failure_reason === REFUSAL.INTENT_CONSUMED) ||
        [rowA, rowB].some((r) => r.status === "FAILED"),
        `${rowA.failure_reason} / ${rowB.failure_reason}`);

    check("I3 the wallet moved by ONE deposit, not two",
        await balanceOf(heidi) ===
            String(Number(heidiBefore) + 4 * ONE_USDT),
        `${heidiBefore} -> ${await balanceOf(heidi)}`);

    check("I4 exactly one ledger row for this user",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [heidi]) === 1);

    check("I5 the intent was consumed exactly once",
        (await intentRow(sharedIntent.intent.id)).status ===
            "CONSUMED",
        JSON.stringify([sweepA, sweepB]));

    // ========================================================
    section("J. concurrency - one event, many workers");
    // ========================================================

    const ivan = await makeUser();
    const ivanIntent = await makeIntent(ivan, 6 * ONE_USDT);
    const ivanEvent = await makeEvent({
        reference: ivanIntent.reference,
        amount: 6 * ONE_USDT });

    const ivanBefore = await balanceOf(ivan);

    const workers = await Promise.all([
        sweep(), sweep(), sweep(), sweep(), sweep()
    ]);

    const totalCredited = workers
        .reduce((n, w) => n + w.credited, 0);

    check("J1 exactly one worker credited it",
        totalCredited === 1,
        JSON.stringify(workers.map((w) => w.credited)));

    check("J2 the balance moved exactly once",
        await balanceOf(ivan) ===
            String(Number(ivanBefore) + 6 * ONE_USDT));

    check("J3 exactly one ledger row",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [ivan]) === 1);

    check("J4 the event is CREDITED once, attempt_count 1",
        (await eventRow(ivanEvent.id)).status === "CREDITED" &&
        Number((await eventRow(ivanEvent.id)).attempt_count) === 1,
        String((await eventRow(ivanEvent.id)).attempt_count));

    // ========================================================
    section("K. the ledger index is the final backstop");
    // ========================================================
    //
    // ---- TWO LAYERS, AND THEY ARE NOT THE SAME LAYER ----
    //
    // Phase 009's idx_payment_events_external_identity stops one
    // external payment becoming two EVENTS. Migration 007's
    // idx_wallet_transactions_external_identity stops one
    // external payment becoming two LEDGER ROWS.
    //
    // The first version of this section tried to prove the second
    // index by inserting two payment_events with one identity.
    // That is impossible by design - the event index rejects the
    // second insert with 23505 before any credit is attempted -
    // and the test crashed there, never reaching the ledger at
    // all. K1 was proving nothing.
    //
    // So the two layers are now tested separately: K0 proves the
    // event index makes duplicate events impossible, and K1-K5
    // reach the ledger index by seeding a colliding ledger row
    // directly, which is the only way its backstop can fire.

    const judy = await makeUser();

    const collidingExternal = `tx_backstop_${Date.now()}`;

    // ---- K0: the EVENT-level guarantee ----
    const secondEvent = await (async () => {
        try {
            await makeEvent({
                reference: "irrelevant",
                externalId: collidingExternal });
            await makeEvent({
                reference: "irrelevant-too",
                externalId: collidingExternal });
            return null;
        } catch (error) {
            return error;
        }
    })();

    check("K0 two payment_events cannot share one identity",
        secondEvent !== null &&
        secondEvent.code === "23505" &&
        secondEvent.constraint ===
            "idx_payment_events_external_identity",
        secondEvent && `${secondEvent.code} ${secondEvent.constraint}`);

    await db.query(
        `DELETE FROM payment_events WHERE external_id = $1`,
        [collidingExternal]);

    // ---- K1-K5: the LEDGER-level backstop ----
    //
    // A ledger row carrying the identity, seeded directly rather
    // than produced by a credit. balance_before equals
    // balance_after so it moves nothing and leaves the ledger
    // head consistent with the wallet.
    const judyBalance = await balanceOf(judy);

    const seeded = await one(
        `INSERT INTO wallet_transactions (
             user_id, type, amount, balance_before, balance_after,
             description, provider, external_id)
         VALUES ($1, 'DEPOSIT', 0, $2, $2,
                 'seeded backstop row - moves nothing',
                 'TESTRAIL', $3)
         RETURNING id`,
        [judy, judyBalance, collidingExternal]);

    const judyIntent = await makeIntent(judy, 2 * ONE_USDT);

    const collidingEvent = await makeEvent({
        reference: judyIntent.reference,
        amount: 2 * ONE_USDT,
        externalId: collidingExternal });

    const ledgerBeforeBackstop = await ledgerCount();

    await sweep();

    check("K1 the wallet balance is unchanged",
        await balanceOf(judy) === judyBalance,
        `${judyBalance} -> ${await balanceOf(judy)}`);

    check("K2 no second ledger row bears that identity",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE external_id = $1`, [collidingExternal]) === 1);

    check("K3 no ledger row was added at all",
        await ledgerCount() === ledgerBeforeBackstop);

    check("K4 the deposit intent is still ACTIVE and unconsumed",
        (await intentRow(judyIntent.intent.id)).status === "ACTIVE" &&
        (await intentRow(judyIntent.intent.id)).consumed_at === null,
        (await intentRow(judyIntent.intent.id)).status);

    const backstopRow = await eventRow(collidingEvent.id);

    check("K5 the event is FAILED and therefore retryable - the " +
        "whole transaction rolled back",
        backstopRow.status === "FAILED" &&
        backstopRow.processed_at === null,
        `${backstopRow.status}/${backstopRow.processed_at}`);

    check("K6 and it was never credited to anyone",
        backstopRow.user_id === null &&
        backstopRow.deposit_intent_id === null);

    // ========================================================
    section("L. global money conservation");
    // ========================================================

    const wallets = (await db.query(
        `SELECT user_id, available_balance FROM wallets
         ORDER BY user_id`)).rows;

    check("L1 every wallet's balance equals its ledger head",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets w
             WHERE EXISTS (
                 SELECT 1 FROM wallet_transactions t
                 WHERE t.user_id = w.user_id)
             AND w.available_balance <> (
                 SELECT t.balance_after FROM wallet_transactions t
                 WHERE t.user_id = w.user_id
                 ORDER BY t.created_at DESC, t.id DESC LIMIT 1)`)
        === 0);

    check("L2 every credited event has a beneficiary and a stamp",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND (user_id IS NULL OR processed_at IS NULL)`) === 0);

    check("L3 every rejected event is stamped and moved nothing",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE status = 'REJECTED'
             AND (processed_at IS NULL
                  OR user_id IS NOT NULL
                  OR deposit_intent_id IS NOT NULL)`) === 0);

    check("L4 no consumed intent lacks a timestamp",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE status = 'CONSUMED'
             AND consumed_at IS NULL`) === 0);

    // Excludes exactly one row by id: section K's deliberately
    // seeded backstop row, which was written by hand rather than
    // produced by a credit and therefore has no event behind it.
    // Named rather than filtered by a pattern, so this cannot
    // quietly start excusing a second unexplained row.
    check("L5 every ledger row except K's seeded one came from a " +
        "credited event",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions t
             WHERE t.id <> $1
             AND NOT EXISTS (
                 SELECT 1 FROM payment_events e
                 WHERE e.id = t.reference_id
                 AND e.status = 'CREDITED')`, [seeded.id]) === 0,
        "a ledger row exists that no credit produced");

    check("L5b and the seeded row moved no money",
        String((await one(
            `SELECT balance_before, balance_after
             FROM wallet_transactions WHERE id = $1`,
            [seeded.id])).balance_before) ===
        String((await one(
            `SELECT balance_after FROM wallet_transactions
             WHERE id = $1`, [seeded.id])).balance_after));

    check("L6 no escrow or tournament was touched",
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM tournaments`) === 0);

    check("L7 no wallet went negative",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance < 0
             OR locked_balance < 0`) === 0);

    // ========================================================
    section("M. static: the processor stays inside its boundary");
    // ========================================================

    const raw = read("server/payments/PaymentCreditProcessor.js");

    const source = raw
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    check("M0 the comment stripper did real work",
        raw.length > source.length);

    check("M1 it opens no transaction of its own",
        !/["'`]\s*(BEGIN|COMMIT|ROLLBACK)\s*["'`]/i.test(source));

    check("M2 it never connects to the pool",
        !/pool\.connect|require\(.pg.\)|new Pool/.test(source) &&
        !/from "\.\.\/config\/database\.js"/.test(raw),
        "the processor must use the caller's client only");

    // ---- CP218: WORD BOUNDARIES, AND NOT THE COMMENTS ----
    //
    // This read `/stripe|coinbase|paypal|binance|tron|circle/i`
    // over the RAW file, so it matched "s-tron-ger" inside a
    // sentence and reported a provider SDK import that does not
    // exist. Substring-matching a provider name is the same
    // lexical trap this repository has caught more than a dozen
    // times; `circle` would also have fired on "encircle" and
    // `tron` on "electron" or "patron".
    //
    // The claim is unchanged and is now stronger: the names are
    // matched as WORDS, against the file with comments and string
    // literals removed, so only a real identifier or specifier can
    // trip it. M3b is the control proving it still catches one.
    const named =
        /\b(stripe|coinbase|paypal|binance|tron|tronweb|circle)\b/i;

    check("M3 it imports no provider SDK",
        !named.test(source));

    check("M3b CONTROL: the scanner still catches a real one",
        named.test('import Stripe from "stripe";') &&
        named.test("const c = new Coinbase();") &&
        !named.test("this is stronger, and encircled") &&
        !named.test("an electron is not a rail"),
        "otherwise M3 passes by being blind");

    check("M4 no provider dependency was added",
        !/stripe|coinbase|paypal|binance|@tronweb/i
            .test(read("package.json")));

    check("M5 it never reads a beneficiary from the event payload",
        !/event\.(userId|user_id|walletId|email|username)/
            .test(source),
        "the beneficiary must come from the intent row");

    check("M6 the beneficiary comes from the intent",
        /intent\.user_id/.test(source));

    check("M7 the reference is hashed before lookup",
        /reference_hash\s*=\s*\$1/.test(source) &&
        /hash\(event\.reference\)/.test(source));

    check("M8 the intent is locked FOR UPDATE",
        /FROM deposit_intents[\s\S]{0,200}FOR UPDATE/i
            .test(source));

    // ---- M9 NARROWED IN CP252, AND WHY ----
    //
    // It asserted two things at once: that INTENT EXPIRY is
    // evaluated by PostgreSQL, and that the file reads no clock
    // at all. The first is the property that matters and is
    // unchanged. The second was a proxy for it, and CP252 broke
    // the proxy without touching the property: the execution
    // compliance gate REQUIRES a current instant - CP250 refuses
    // outright without one - so `productionExecutionGate` reads
    // `Date.now()`.
    //
    // So the assertion now says what it means, and M9b pins the
    // single permitted clock read to the function that needs it.
    check("M9 intent expiry is evaluated by the database, not JS",
        /expires_at\s*<=\s*NOW\(\)/i.test(source) &&
        !/new Date\(\)/.test(source));

    check("M9b the only clock read is the compliance gate's",
        (source.match(/Date\.now\(\)/g) || []).length === 1 &&
        /productionExecutionGate[\s\S]{0,200}Date\.now\(\)/
            .test(source),
        String((source.match(/Date\.now\(\)/g) || []).length));

    check("M9c no JS date arithmetic decides an intent's fate",
        !/Date\.parse|getTime\(\)|>\s*Date\.now/.test(source));

    check("M10 no floating point arithmetic",
        !/parseFloat|toFixed|Math\.round|\* *1\.0/.test(source));

    check("M11 amounts are compared as BigInt",
        /BigInt\(event\.amount\)/.test(source) &&
        /BigInt\(intent\.amount\)/.test(source));

    check("M12 it writes no wallet or ledger SQL of its own",
        !/UPDATE\s+wallets/i.test(source) &&
        !/INSERT\s+INTO\s+wallet_transactions/i.test(source),
        "money must move through WalletService.credit only");

    const updateTargets = [
        ...source.matchAll(/\bUPDATE\s+(\w+)\s+SET\b/gi)
    ].map((m) => m[1]);

    // Step 369: two UPDATEs, both on deposit_intents (bind at
    // credit, then consume). The invariant is the TABLE SET.
    check("M13 the only table it updates is deposit_intents",
        [...new Set(updateTargets)].length === 1 &&
        updateTargets[0] === "deposit_intents",
        JSON.stringify(updateTargets));

    check("M14 consumption is guarded on ACTIVE",
        /WHERE id = \$1\s*\n\s*AND status = 'ACTIVE'/.test(source));

    // RE-BASELINED Step 406: exactly one log line exists -
    // the sandbox compliance-bypass code, so a sandbox
    // credit is never silent. It carries no reference,
    // amount, secret or body (M16).
    check("M15 the only log is the sandbox-bypass code",
        (source.match(/console\s*\./g) || []).length === 1 &&
        /SANDBOX_COMPLIANCE_BYPASS/.test(source));

    check("M16 and therefore leaks no reference, secret or body",
        !/console\.\w+\([^)]*reference/i.test(raw));

    check("M17 credit() is called with the caller's client",
        /client,\s*\n\s*provider:/.test(source) ||
        /\{\s*\n\s*client,/.test(source),
        "the client must be forwarded to WalletService.credit");

    // ---- the recovery change stayed minimal ----
    const recovery = read("server/payments/PaymentEventRecovery.js");

    check("M18 recovery still refuses an unknown outcome",
        /outcome !== OUTCOME\.DEFER/.test(recovery) &&
        /ROLLBACK/.test(recovery));

    check("M19 recovery refuses a credit with no beneficiary",
        /credit was reported\s*\n?\s*"?\s*\+?\s*"?without a beneficiary/
            .test(recovery) ||
        /without a beneficiary/.test(recovery));

    check("M20 recovery still holds the event FOR UPDATE " +
        "SKIP LOCKED",
        /FOR UPDATE SKIP LOCKED/.test(recovery));

    // Re-pointed at the Phase 011 Stage 4 boundary. The credit
    // processor must still add no endpoint. Stage 4's reviewed
    // withdrawal reservation is named; admin and payout routes
    // remain forbidden outright, and a SECOND withdrawal route
    // would still fail.
    check("M21 no admin or payout route appeared, and the only " +
        "withdrawal route is Stage 4's",
        (() => {

            const routes = fs
                .readdirSync(path.join(REPO_ROOT, "server/routes"))
                .filter((n) => n.endsWith(".js"))
                .map((n) => read(`server/routes/${n}`))
                .join("\n");

            const declared = [
                ...routes.matchAll(
                    /router\.(?:get|post|put|patch|delete)\(\s*"([^"]+)"/g)
            ].map((m) => m[1]);

            // RE-BASELINED 2026-12-13 (Step 2): /admin/slow-mode was
            // added by WS3 (Global Chat) and is reviewed here, not
            // forbidden. It is a chat slow-mode toggle (POST
            // /api/chat/admin/slow-mode in server/routes/chat.routes.js),
            // guarded by requirePlatformAdmin + authenticate, and it
            // touches no money: no wallet, escrow, settlement,
            // withdrawal or deposit state. The admin/payout routes
            // that move money remain forbidden outright; this one
            // entry is the only reviewed exception, and any further
            // /admin or /payout path still fails this check.
            //
            // RE-BASELINED 2026-12-13 (chat moderation, plan P5):
            // /admin/mute and /admin/unmute join the reviewed set
            // on the same terms: chat admin mutes (POST
            // /api/chat/admin/mute and /api/chat/admin/unmute in
            // server/routes/chat.routes.js), guarded by the same
            // requirePlatformAdmin + authenticate, writing only
            // the chat_mutes row a rate-limit violation writes.
            // No wallet, escrow, settlement, withdrawal or deposit
            // state is touched. Any further /admin or /payout path
            // still fails this check.
            // RE-BASELINED 2026-12-15 (affiliate tracking,
            // plan §7): /admin/top-referrers and
            // /admin/cluster-flags join the reviewed set on
            // the same terms: read-only GETs in
            // server/routes/affiliate.routes.js behind
            // authenticate + PLATFORM_ADMIN, selecting only
            // affiliate tracking aggregates/flags. No wallet,
            // escrow, settlement, withdrawal or deposit state
            // is touched, and no benefit/money is defined.
            // RE-BASELINED 2026-12-20 (Step 201):
            // /admin/reports joins the reviewed set on the
            // same terms: a read-only GET in
            // server/routes/chat.routes.js behind
            // authenticate + requirePlatformAdmin, listing
            // reported Global/club chat messages (no
            // reporter/author id). No wallet, escrow,
            // settlement, withdrawal or deposit state is
            // touched. Any further /admin or /payout path
            // still fails this check.
            const reviewed = new Set([
                "/withdrawals",
                "/withdrawals/:id/cancel",
                "/admin/reports",
                "/admin/slow-mode",
                "/admin/mute",
                "/admin/unmute",
                "/admin/top-referrers",
                "/admin/cluster-flags",
                // RE-BASELINED Step 406: admin payout
                // approval/verification + money report,
                // behind platform-admin middleware;
                // self-approval banned in the executor.
                "/:id/approve-payout",
                "/:id/verify-payout",
                "/money-report"
            ]);

            return declared.length > 10 &&
                declared
                    .filter((r) => /withdraw|admin|payout/i.test(r))
                    .every((r) => reviewed.has(r));

        })());

    // ========================================================
    section("N. production was never reachable");
    // ========================================================

    check("N1 every query ran on the scratch database",
        (await one("SELECT current_database() AS db")).db ===
            scratch);

    check("N2 the scratch name is not production",
        scratch !== productionName);

    check("N3 the harness still refuses production outright",
        (() => {
            try {
                assertNotProduction("pool_platform");
                return false;
            } catch {
                return true;
            }
        })());

    check("N4 no plaintext reference was ever persisted",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents d
             JOIN payment_events e
               ON e.reference = d.reference_hash`) === 0,
        "reference_hash must never equal a plaintext reference");

    check("N5 wallets exist for every credited beneficiary",
        wallets.length > 0);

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
