// ============================================================
// A FINAL NOTICE PROMOTES THE PAYMENT IT REPEATS (2026-12-07)
// ============================================================
//
// A provider reports one payment several times as it moves:
// NOWPayments sends `confirming`, then `finished`, with the same
// payment id. The first was recorded with finalised = false and
// every later one was dropped as a redelivery, so the row never
// became final, the credit sweep rejected it (NOT_FINALISED) and
// the deposit was never credited.
//
// ingestPaymentEvent now lets a FINAL, VERIFIED notice promote
// the row it duplicates - and nothing else. This file checks the
// promotion and every guard on it, against real PostgreSQL in a
// disposable scratch database, with the real credit sweep.
//
// Run: node server/tests/PaymentEventFinalNoticeTest.js

import "dotenv/config";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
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

console.log("\nA FINAL NOTICE PROMOTES THE PAYMENT IT REPEATS\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not PASS.\n");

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

    const {
        ingestPaymentEvent, INGESTION, NOT_FINALISED_REFUSAL
    } = await import("../payments/PaymentEventIngestion.js");

    const { reapPaymentEvents, OUTCOME } =
        await import("../payments/PaymentEventRecovery.js");

    const { creditPaymentEvent } =
        await import("../payments/PaymentCreditProcessor.js");

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const here = await appPool.query("SELECT current_database() AS db");

    check("0 the services are on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    let seq = 0;

    /** A payment's two notices: not final, then final. */
    const payment = (over = {}) => {
        seq += 1;
        const id = `final-notice-${seq}-${Date.now()}`;
        const base = {
            provider: "NOWPAYMENTS",
            externalId: id,
            amount: 25_000_000,
            currency: "USDT",
            reference: `deposit-ref-${id}`,
            network: "USDT_TRON",
            ...over
        };
        return {
            id,
            confirming: { ...base, providerEventId: `${id}:confirming`, finalised: false },
            finished: { ...base, providerEventId: `${id}:finished`, finalised: true }
        };
    };

    const row = async (id) => (await db.query(
        `SELECT status, finalised, amount, network, reference,
                provider_event_id, attempt_count, failure_reason,
                processed_at, signature_verified, user_id,
                updated_at
           FROM payment_events
          WHERE provider = 'NOWPAYMENTS' AND external_id = $1`,
        [id])).rows;

    const verified = { signatureVerified: true };

    const money = async () => JSON.stringify((await db.query(
        `SELECT (SELECT COUNT(*) FROM wallet_transactions)::int AS tx,
                (SELECT COALESCE(SUM(available_balance + locked_balance), 0)
                   FROM wallets)::text AS total`)).rows[0]);

    const moneyBefore = await money();

    // ========================================================
    section("A. confirming, then finished");
    // ========================================================

    {
        const p = payment();

        const first = await ingestPaymentEvent(p.confirming, verified);
        const before = (await row(p.id))[0];

        check("A1 the first notice is recorded, not final",
            first.outcome === INGESTION.ACCEPTED &&
            before.finalised === false && before.status === "RECEIVED");

        const second = await ingestPaymentEvent(p.finished, verified);
        const rows = await row(p.id);
        const after = rows[0];

        check("A2 the final notice is still one row for the payment, answered as a duplicate",
            rows.length === 1 && second.outcome === INGESTION.DUPLICATE &&
            second.eventId === first.eventId);

        check("A3 and that row is now final, waiting for the credit sweep",
            after.finalised === true && after.status === "RECEIVED" &&
            second.promoted === true && second.status === "RECEIVED",
            JSON.stringify({ after, second }));

        check("A4 it carries the final notice's own event id; its reference is unchanged",
            after.provider_event_id === `${p.id}:finished` &&
            after.reference === before.reference);

        const stamp = String(after.updated_at);
        const third = await ingestPaymentEvent(p.finished, verified);
        const again = (await row(p.id))[0];

        check("A5 a second final notice changes nothing: a final row is never rewritten",
            third.outcome === INGESTION.DUPLICATE && third.promoted === false &&
            String(again.updated_at) === stamp);

        const late = await ingestPaymentEvent(p.confirming, verified);

        check("A6 nor does a late not-final one: finality is never taken back",
            late.promoted === false && (await row(p.id))[0].finalised === true);
    }

    // ========================================================
    section("B. the final amount is the one that counts");
    // ========================================================

    {
        const p = payment();

        await ingestPaymentEvent({ ...p.confirming, amount: 10_000_000 }, verified);
        await ingestPaymentEvent(p.finished, verified);

        const after = (await row(p.id))[0];

        check("B1 the row takes the amount the final notice reports",
            String(after.amount) === "25000000", String(after.amount));
    }

    // ========================================================
    section("C. the sweep got there first");
    // ========================================================

    {
        const p = payment();

        await ingestPaymentEvent(p.confirming, verified);

        // The real credit sweep, with no grace, meets the not-final row.
        // 13 Dec 2026 (DP2d decision): the production deposit
        // allowlist is empty, so the sweep refuses every network
        // by default. The credit processor's own `networks` seam
        // exists so accounting suites can exercise the ACCEPTANCE
        // path against an allowed network (see
        // PaymentCreditProcessor.js CP218) - inject USDT_TRON
        // here so this file still proves the promotion mechanics.
        await reapPaymentEvents({
            process: (event, client) =>
                creditPaymentEvent(event, client,
                    { networks: ["USDT_TRON"] }),
            graceMs: 0 });

        const rejected = (await row(p.id))[0];

        check("C1 the real credit sweep rejects a not-final event, with the reason ingestion knows by name",
            rejected.status === "REJECTED" &&
            rejected.failure_reason === NOT_FINALISED_REFUSAL,
            JSON.stringify(rejected));

        const second = await ingestPaymentEvent(p.finished, verified);
        const after = (await row(p.id))[0];

        check("C2 the final notice reopens it: final, RECEIVED, its attempts and its rejection cleared",
            second.promoted === true && after.finalised === true &&
            after.status === "RECEIVED" && after.attempt_count === 0 &&
            after.failure_reason === null && after.processed_at === null,
            JSON.stringify(after));

        // And the sweep takes it up again.
        const seen = [];
        await reapPaymentEvents({
            graceMs: 0,
            process: async (event) => {
                seen.push(event.id);
                return { outcome: OUTCOME.DEFER };
            }
        });

        check("C3 and the sweep picks it up again",
            seen.includes(second.eventId), JSON.stringify(seen));
    }

    // ========================================================
    section("D. what a final notice may never do");
    // ========================================================

    {
        // Rejected for another reason: stays rejected.
        const p = payment();
        await ingestPaymentEvent(p.confirming, verified);
        await db.query(
            `UPDATE payment_events
                SET status = 'REJECTED', processed_at = NOW(),
                    failure_reason = 'AMOUNT_MISMATCH'
              WHERE external_id = $1`, [p.id]);

        const r = await ingestPaymentEvent(p.finished, verified);
        const after = (await row(p.id))[0];

        check("D1 a payment rejected for any other reason is not reopened",
            r.promoted === false && after.status === "REJECTED" &&
            after.finalised === false && after.failure_reason === "AMOUNT_MISMATCH");
    }

    {
        // A notice whose signature this request did not verify.
        const p = payment();
        await ingestPaymentEvent(p.confirming, verified);

        const r = await ingestPaymentEvent(p.finished, { signatureVerified: false });
        const r2 = await ingestPaymentEvent(p.finished);

        check("D2 an unverified final notice promotes nothing",
            r.promoted === false && r2.promoted === false &&
            (await row(p.id))[0].finalised === false);
    }

    {
        // The recorded notice was itself unverified.
        const p = payment();
        await ingestPaymentEvent(p.confirming, { signatureVerified: false });

        const r = await ingestPaymentEvent(p.finished, verified);
        const after = (await row(p.id))[0];

        check("D3 a row recorded from an unverified notice is never promoted",
            r.promoted === false && after.finalised === false &&
            after.signature_verified === false);
    }

    {
        // Same payment id, another deposit's reference.
        const p = payment();
        await ingestPaymentEvent(p.confirming, verified);

        const r = await ingestPaymentEvent(
            { ...p.finished, reference: "deposit-ref-someone-else" }, verified);
        const after = (await row(p.id))[0];

        check("D4 a final notice naming another reference cannot re-point the payment",
            r.promoted === false && after.finalised === false &&
            after.reference === p.confirming.reference);
    }

    {
        // Already credited (as the sweep would have left it): untouched.
        const p = payment();
        await ingestPaymentEvent(p.finished, verified);
        await db.query(
            `UPDATE payment_events
                SET status = 'CREDITED', processed_at = NOW(),
                    user_id = gen_random_uuid()
              WHERE external_id = $1`, [p.id]);

        const stamp = String((await row(p.id))[0].updated_at);
        const r = await ingestPaymentEvent(p.finished, verified);
        const after = (await row(p.id))[0];

        check("D5 a credited payment is never touched: no second credit can start here",
            r.promoted === false && after.status === "CREDITED" &&
            String(after.updated_at) === stamp);
    }

    // ========================================================
    section("E. no money moved");
    // ========================================================

    check("E1 nothing in this file wrote a wallet row or changed a balance",
        (await money()) === moneyBefore, `${moneyBefore} -> ${await money()}`);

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
