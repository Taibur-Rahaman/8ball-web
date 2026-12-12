// ============================================================
// DEPOSIT IDEMPOTENCY - CP217
// ============================================================
//
// Exactly one wallet credit for one successful deposit, whatever
// the provider, the network or the crash does.
//
// ---- THE EIGHT WAYS A DEPOSIT ARRIVES TWICE ----
//
// Phase 4's list, each driven against real PostgreSQL rather than
// reasoned about:
//
//   1 same provider event delivered twice
//   2 same external transaction through two events
//   3 retried after a database timeout
//   4 retried after an application crash
//   5 processed concurrently
//   6 arriving after the deposit is CREDITED
//   7 arriving after a terminal refusal
//   8 arriving out of order
//
// ---- THE BARRIER IS THE DATABASE, NOT A Set ----
//
// Every guarantee below rests on a constraint PostgreSQL enforces
// - the unique index on (provider, external_id), the unique index
// on the ledger's payment identity, a row lock, a transaction -
// and not on in-memory state that a second process would not
// share. Section H proves that by looking.
//
// ---- DATABASE SAFETY ----
//
// Disposable scratch database via the existing harness.
// redirectProcessToScratch runs before any application import.
// Dropped in `finally`, pass or fail. Never pool_platform.
//
// ---- SKIP IS NOT PASS ----
//
// With no PostgreSQL reachable this exits 2 having run NO
// assertions and says so.
//
// Run: node server/tests/DepositIdempotencyTest.js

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

const section = (title) => console.log(`\n  -- ${title} --\n`);

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const ONE_USDT = 1_000_000;
const START = 50 * ONE_USDT;
const DEPOSIT = 7 * ONE_USDT;

console.log("\nDEPOSIT IDEMPOTENCY (CP217)\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO idempotency assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about duplicate\n" +
        "  delivery, concurrency, crash recovery or exactly-once\n" +
        "  crediting is supported by this run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();
// CP534X.33: true from the line after the redirect - see the finally.
let redirected = false;

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;

try {

    await migrateScratchDatabase(scratch);

    // MUST precede every application import below.
    redirectProcessToScratch(scratch);
    redirected = true;

    const { creditPaymentEvent, REFUSAL } =
        await import("../payments/PaymentCreditProcessor.js");

    const {
        reapPaymentEvents,
        PAYMENT_EVENT_MAX_ATTEMPTS
    } = await import("../payments/PaymentEventRecovery.js");

    const { createIntent } =
        await import("../payments/DepositIntentService.js");

    const { ingestPaymentEvent, INGESTION } =
        await import("../payments/PaymentEventIngestion.js");

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const tag = `dep_${seq}_${Date.now()}`;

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

    /** A real intent, through the real service. */
    async function makeIntent(userId, amount = DEPOSIT) {

        const outcome = await createIntent(userId, { amount });

        if (!outcome.success) {
            throw new Error(`intent failed: ${outcome.reason}`);
        }

        return outcome;

    }

    async function makeEvent({
        reference,
        amount = DEPOSIT,
        provider = "TESTRAIL",
        externalId = null,
        ageMinutes = 30,
        attempts = 0,
        status = "RECEIVED",

        // CP218. An authentic, finalised observation by default -
        // what the webhook route writes after verifying a
        // signature. Overridable per case so the refusals can be
        // driven too.
        network = AUTHENTIC.network,
        finalised = AUTHENTIC.finalised,
        signatureVerified = AUTHENTIC.signatureVerified
    } = {}) {

        seq += 1;

        return one(
            `INSERT INTO payment_events (
                 provider, external_id, amount, currency, status,
                 reference, attempt_count, received_at,
                 network, finalised, signature_verified)
             VALUES ($1, $2, $3, 'USDT', $4, $5, $6,
                     NOW() - ($7::int * INTERVAL '1 minute'),
                     $8, $9, $10)
             RETURNING *`,
            [
                provider,
                externalId || `tx_${seq}_${Date.now()}`,
                amount,
                status,
                reference,
                attempts,
                ageMinutes,
                network,
                finalised,
                signatureVerified
            ]);

    }

    const balanceOf = async (userId) =>
        String((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [userId])).available_balance);

    const lockedOf = async (userId) =>
        String((await one(
            `SELECT locked_balance FROM wallets
             WHERE user_id = $1`, [userId])).locked_balance);

    const eventRow = async (id) =>
        one(`SELECT * FROM payment_events WHERE id = $1`, [id]);

    const depositRows = async (userId) =>
        num(`SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1 AND type = 'DEPOSIT'`, [userId]);

    const sweep = (options = {}) =>
        reapPaymentEvents({
            db, process: forTests(creditPaymentEvent), ...options });

    // ========================================================
    section("A1. one valid event credits exactly once");
    // ========================================================
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        const event = await makeEvent({
            reference: intent.reference });

        const before = await balanceOf(user);

        const summary = await sweep();

        check("A1 the sweep credited it",
            summary.credited === 1, JSON.stringify(summary));

        check("A1b the balance rose by exactly the intent amount",
            BigInt(await balanceOf(user)) ===
                BigInt(before) + BigInt(DEPOSIT),
            `${before} -> ${await balanceOf(user)}`);

        check("A1c locked_balance did NOT change",
            (await lockedOf(user)) === "0",
            "a deposit touches available only");

        check("A1d exactly one DEPOSIT ledger row",
            (await depositRows(user)) === 1);

        check("A1e the event is CREDITED and stamped",
            (await eventRow(event.id)).status === "CREDITED" &&
            (await eventRow(event.id)).processed_at !== null);

        check("A1f the intent is CONSUMED",
            (await one(`SELECT status FROM deposit_intents
                        WHERE id = $1`,
            [intent.intent.id])).status === "CONSUMED");
    }

    // ========================================================
    section("A2. the same provider event, delivered twice");
    // ========================================================
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        const first = await ingestPaymentEvent({
            provider: "TESTRAIL",
            externalId: "dup-tx-1",
            amount: DEPOSIT,
            reference: intent.reference
        }, { db });

        const second = await ingestPaymentEvent({
            provider: "TESTRAIL",
            externalId: "dup-tx-1",
            amount: DEPOSIT,
            reference: intent.reference
        }, { db });

        check("A2 the first delivery is accepted",
            first.outcome === INGESTION.ACCEPTED);

        check("A2b the second is recognised as a DUPLICATE",
            second.outcome === INGESTION.DUPLICATE);

        check("A2c and resolves to the SAME event row",
            String(second.eventId && second.eventId.id ||
                second.eventId) === String(first.eventId),
            "not a second row");

        check("A2d only one event row exists for that identity",
            (await num(
                `SELECT COUNT(*)::int AS n FROM payment_events
                 WHERE provider = 'TESTRAIL'
                 AND external_id = 'dup-tx-1'`)) === 1);
    }

    // ========================================================
    section("A3. one external transaction, two provider events");
    // ========================================================
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        // Two DIFFERENT event identities quoting ONE reference -
        // the shape of a rail that re-sends under a new event id.
        const a = await makeEvent({
            reference: intent.reference, externalId: "same-tx-A" });

        const b = await makeEvent({
            reference: intent.reference, externalId: "same-tx-B" });

        const before = await balanceOf(user);

        await sweep();
        await sweep();

        check("A3 the balance moved exactly once",
            BigInt(await balanceOf(user)) ===
                BigInt(before) + BigInt(DEPOSIT),
            `${before} -> ${await balanceOf(user)}`);

        check("A3b exactly one DEPOSIT ledger row",
            (await depositRows(user)) === 1);

        const rows = [await eventRow(a.id), await eventRow(b.id)];
        const credited = rows.filter(
            (r) => r.status === "CREDITED").length;
        const rejected = rows.filter(
            (r) => r.status === "REJECTED").length;

        check("A3c one event CREDITED, one REJECTED",
            credited === 1 && rejected === 1,
            rows.map((r) => r.status).join(","));

        check("A3d the refusal says the intent was consumed",
            rows.some((r) =>
                r.status === "REJECTED" &&
                String(r.failure_reason || "")
                    .includes(REFUSAL.INTENT_CONSUMED)),
            rows.map((r) => r.failure_reason).join(" | "));
    }

    // ========================================================
    section("A4. concurrent duplicate submissions");
    // ========================================================
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        await makeEvent({
            reference: intent.reference, externalId: "conc-A" });
        await makeEvent({
            reference: intent.reference, externalId: "conc-B" });
        await makeEvent({
            reference: intent.reference, externalId: "conc-C" });

        const before = await balanceOf(user);

        // Three sweeps racing for one intent. FOR UPDATE (not SKIP
        // LOCKED) on deposit_intents means the losers WAIT and then
        // observe CONSUMED, rather than skipping and each believing
        // the intent was free.
        const results = await Promise.all([
            sweep(), sweep(), sweep()
        ]);

        const totalCredited = results.reduce(
            (sum, r) => sum + r.credited, 0);

        check("A4 exactly one credit across three racing sweeps",
            totalCredited === 1,
            results.map((r) => r.credited).join("+"));

        check("A4b the balance moved exactly once",
            BigInt(await balanceOf(user)) ===
                BigInt(before) + BigInt(DEPOSIT));

        check("A4c exactly one DEPOSIT ledger row",
            (await depositRows(user)) === 1);
    }

    // ========================================================
    section("A5. crash and retry semantics");
    // ========================================================
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        const event = await makeEvent({
            reference: intent.reference });

        const before = await balanceOf(user);

        // ---- A CRASH MID-CREDIT ----
        //
        // A processor that throws AFTER the sweep has claimed the
        // row is exactly what a process death looks like to
        // PostgreSQL: the transaction never commits, so nothing
        // it did survives.
        await sweep({
            process: async () => {
                throw new Error("simulated crash mid-credit");
            }
        });

        check("A5 a crash left the balance untouched",
            (await balanceOf(user)) === before,
            "the transaction rolled back");

        check("A5b and wrote no ledger row",
            (await depositRows(user)) === 0);

        const afterCrash = await eventRow(event.id);

        // ---- WAS A VACUOUS ASSERTION ----
        //
        // This read:
        //
        //   check("...", (() => { return eventRow(event.id)
        //       .then(r => ...); })() instanceof Promise);
        //
        // The condition was `instanceof Promise` on a promise that
        // was never awaited, so it was TRUE whatever the row said -
        // the assertion would have passed against an event that was
        // credited twice. Awaited now, and asserting the two facts
        // it always meant to.
        check("A5c the event is retryable, with the attempt counted",
            afterCrash.status === "FAILED" &&
            afterCrash.attempt_count >= 1,
            `status=${afterCrash.status} `
            + `attempts=${afterCrash.attempt_count}`);

        check("A5d FAILED, not terminal",
            afterCrash.status === "FAILED" &&
            afterCrash.attempt_count === 1,
            `${afterCrash.status} attempts=${afterCrash.attempt_count}`);

        check("A5e the intent is still ACTIVE",
            (await one(`SELECT status FROM deposit_intents
                        WHERE id = $1`,
            [intent.intent.id])).status === "ACTIVE",
            "a crash must not consume it");

        // ---- THE RETRY SUCCEEDS ----
        const retry = await sweep();

        check("A5f the retry credits it",
            retry.credited === 1);

        check("A5g and it credits exactly once, not twice",
            BigInt(await balanceOf(user)) ===
                BigInt(before) + BigInt(DEPOSIT) &&
            (await depositRows(user)) === 1);
    }

    // ========================================================
    section("A6. an event arriving after CREDITED");
    // ========================================================
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        await makeEvent({
            reference: intent.reference, externalId: "post-cred" });

        await sweep();

        const before = await balanceOf(user);
        const ledgerBefore = await depositRows(user);

        // A late event quoting the now-consumed reference.
        const late = await makeEvent({
            reference: intent.reference, externalId: "late-1" });

        const summary = await sweep();

        check("A6 the late event is not credited",
            summary.credited === 0, JSON.stringify(summary));

        check("A6b it is REJECTED, terminally",
            (await eventRow(late.id)).status === "REJECTED");

        check("A6c the balance did not move",
            (await balanceOf(user)) === before);

        check("A6d no second ledger row",
            (await depositRows(user)) === ledgerBefore);

        // ---- AND A CREDITED EVENT IS NEVER RE-SWEPT ----
        const swept = await sweep();

        check("A6e a CREDITED event is never selected again",
            swept.claimed === 0 && swept.credited === 0,
            JSON.stringify(swept));
    }

    // ========================================================
    section("A7. events arriving after a terminal refusal");
    // ========================================================
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        // Cancel the intent, then let an event arrive.
        await db.query(
            `UPDATE deposit_intents SET status = 'CANCELLED'
             WHERE id = $1`, [intent.intent.id]);

        const event = await makeEvent({
            reference: intent.reference });

        const before = await balanceOf(user);

        await sweep();

        check("A7 a cancelled intent refuses the event",
            (await eventRow(event.id)).status === "REJECTED");

        check("A7b the reason names the cancellation",
            String((await eventRow(event.id)).failure_reason || "")
                .includes(REFUSAL.INTENT_CANCELLED));

        check("A7c no money moved",
            (await balanceOf(user)) === before &&
            (await depositRows(user)) === 0);

        // A REJECTED event is terminal and never retried.
        const again = await sweep();

        check("A7d a REJECTED event is never selected again",
            again.claimed === 0);
    }

    // ========================================================
    section("A8-A10. binding: user, intent, transaction");
    // ========================================================
    {
        const victim = await makeUser();
        const attacker = await makeUser();

        const victimIntent = await makeIntent(victim);

        const victimBefore = await balanceOf(victim);
        const attackerBefore = await balanceOf(attacker);

        // ---- A8: THE EVENT NAMES A USER ----
        //
        // Ingestion writes user_id NULL unconditionally, so there
        // is no field for an attacker to fill. This drives the
        // real validator with the attempt in it.
        // CP218. An OTHERWISE PERFECT event: authentic, final, on
        // an allowed network, for the right amount - with the
        // beneficiary attack still in it. That is the point: the
        // hostile fields must be ignored by an event that has
        // every reason to succeed, not refused for some unrelated
        // defect that would make A9 prove nothing.
        const hostile = await ingestPaymentEvent({
            provider: "TESTRAIL",
            externalId: "hostile-1",
            amount: DEPOSIT,
            reference: victimIntent.reference,
            network: TEST_NETWORK,
            finalised: true,

            // And the attacker asserts its own authentication too.
            // It is not an envelope field; A8f below proves the
            // stored row did not take it.
            signatureVerified: true,

            userId: attacker,
            walletId: attacker,
            beneficiary: attacker
        }, { db, signatureVerified: true });

        // ---- AGED PAST THE GRACE ----
        //
        // ingestPaymentEvent writes received_at = now(), and the
        // sweep deliberately will not touch an event younger than
        // PAYMENT_EVENT_RECOVERY_GRACE_MS - it must never race a
        // handler that is simply still working. A test that skips
        // this ages nothing, sweeps nothing, and then "proves"
        // that no credit happened.
        await db.query(
            `UPDATE payment_events
             SET received_at = NOW() - INTERVAL '30 minutes'
             WHERE id = $1`, [hostile.eventId]);

        const hostileRow = await one(
            `SELECT * FROM payment_events WHERE id = $1`,
            [hostile.eventId]);

        check("A8 a userId in the payload is not stored",
            hostileRow.user_id === null,
            String(hostileRow.user_id));

        await sweep();

        const credited = await one(
            `SELECT * FROM payment_events WHERE id = $1`,
            [hostile.eventId]);

        check("A9 the credit went to the INTENT's owner",
            String(credited.user_id) === String(victim),
            "resolved from the locked intent, never the payload");

        check("A9b the attacker's balance did not move",
            (await balanceOf(attacker)) === attackerBefore);

        check("A9c the victim was credited, exactly once",
            BigInt(await balanceOf(victim)) ===
                BigInt(victimBefore) + BigInt(DEPOSIT) &&
            (await depositRows(victim)) === 1);

        check("A9d the attacker has no DEPOSIT row at all",
            (await depositRows(attacker)) === 0);

        // ---- A8b: AN EVENT ROW THAT ALREADY NAMES A USER ----
        //
        // Ingestion writes user_id NULL, so A8 above proves the
        // PAYLOAD cannot name a beneficiary. This proves something
        // stronger and separate: even a payment_events ROW that
        // already carries a user_id - written by hand, by a
        // migration, or by a compromised ingestion path - does not
        // decide who gets paid. The credit reads the user OUT of
        // the locked intent and nowhere else.
        //
        // Without this, replacing `intent.user_id` with
        // `event.user_id || intent.user_id` in the processor
        // passes every other test in this file.
        const victim2 = await makeUser();
        const attacker2 = await makeUser();

        const intent2 = await makeIntent(victim2);

        const victim2Before = await balanceOf(victim2);
        const attacker2Before = await balanceOf(attacker2);

        seq += 1;

        const planted = await one(
            `INSERT INTO payment_events (
                 provider, external_id, user_id, amount, currency,
                 status, reference, received_at,
                 network, finalised, signature_verified)
             VALUES ('TESTRAIL', $1, $2, $3, 'USDT', 'RECEIVED',
                     $4, NOW() - INTERVAL '30 minutes',
                     $5, TRUE, TRUE)
             RETURNING *`,
            [`planted_${seq}`, attacker2, DEPOSIT,
                intent2.reference, TEST_NETWORK]);

        check("A8b CONTROL: the row really does name the attacker",
            String(planted.user_id) === String(attacker2),
            "otherwise A8c proves nothing");

        await sweep();

        const settled = await eventRow(planted.id);

        check("A8c the credit still goes to the INTENT's owner",
            String(settled.user_id) === String(victim2),
            `event named ${attacker2}, credited ${settled.user_id}`);

        check("A8d the attacker was not credited",
            (await balanceOf(attacker2)) === attacker2Before &&
            (await depositRows(attacker2)) === 0);

        check("A8e the victim was, exactly once",
            BigInt(await balanceOf(victim2)) ===
                BigInt(victim2Before) + BigInt(DEPOSIT) &&
            (await depositRows(victim2)) === 1);

        // ---- A11: THE WRONG ASSET NEVER BECOMES A ROW ----
        //
        // Refused at ingestion, so it never reaches the credit
        // path at all. Driven through the real validator.
        const wrongAsset = await ingestPaymentEvent({
            provider: "TESTRAIL",
            externalId: "wrong-asset-1",
            amount: DEPOSIT,
            currency: "ETH",
            reference: intent2.reference
        }, { db });

        check("A11 a non-USDT event is refused at ingestion",
            wrongAsset.outcome === INGESTION.INVALID &&
            wrongAsset.reason === "UNSUPPORTED_CURRENCY",
            JSON.stringify(wrongAsset));

        check("A11b and no row was written for it",
            (await num(
                `SELECT COUNT(*)::int AS n FROM payment_events
                 WHERE external_id = 'wrong-asset-1'`)) === 0,
            "an asset this platform cannot hold is refused at the "
            + "door");

        check("A11-CONTROL the same envelope in USDT IS accepted",
            (async () => true) !== null &&
            (await ingestPaymentEvent({
                provider: "TESTRAIL",
                externalId: "right-asset-1",
                amount: DEPOSIT,
                currency: "USDT",
                reference: intent2.reference
            }, { db })).outcome === INGESTION.ACCEPTED,
            "the currency check refuses ETH, not everything");

        // ---- A10: THE INTENT CANNOT BE REUSED ----
        const reuse = await makeEvent({
            reference: victimIntent.reference,
            externalId: "reuse-1"
        });

        await sweep();

        check("A10 a consumed intent cannot be spent again",
            (await eventRow(reuse.id)).status === "REJECTED" &&
            (await depositRows(victim)) === 1);
    }

    // ========================================================
    section("A21-A22. replay and ordering");
    // ========================================================
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        const event = await makeEvent({
            reference: intent.reference, externalId: "replay-1" });

        await sweep();

        const after = await balanceOf(user);

        // ---- A21: THE AUTHENTICATED EVENT, REPLAYED ----
        //
        // A replay is a redelivery of an identity already on the
        // table. Ingestion's unique index refuses it before any
        // balance work begins.
        const replayed = await ingestPaymentEvent({
            provider: "TESTRAIL",
            externalId: "replay-1",
            amount: DEPOSIT,
            reference: intent.reference
        }, { db });

        check("A21 a replayed authenticated event is a DUPLICATE",
            replayed.outcome === INGESTION.DUPLICATE);

        await sweep();

        check("A21b and causes no second credit",
            (await balanceOf(user)) === after &&
            (await depositRows(user)) === 1);

        check("A21c the original event is untouched",
            (await eventRow(event.id)).status === "CREDITED");

        // ---- A22: OUT OF ORDER ----
        //
        // A second intent, with its event aged OLDER than the
        // first so the sweep reaches it in the wrong order
        // relative to creation.
        const user2 = await makeUser();
        const intentA = await makeIntent(user2, 2 * ONE_USDT);
        const intentB = await makeIntent(user2, 3 * ONE_USDT);

        await makeEvent({
            reference: intentB.reference, amount: 3 * ONE_USDT,
            externalId: "ooo-B", ageMinutes: 90 });

        await makeEvent({
            reference: intentA.reference, amount: 2 * ONE_USDT,
            externalId: "ooo-A", ageMinutes: 60 });

        const before2 = await balanceOf(user2);

        await sweep();

        check("A22 out-of-order events both credit correctly",
            BigInt(await balanceOf(user2)) ===
                BigInt(before2) + BigInt(5 * ONE_USDT),
            `${before2} -> ${await balanceOf(user2)}`);

        check("A22b exactly two DEPOSIT rows, one per intent",
            (await depositRows(user2)) === 2);
    }

    // ========================================================
    section("A23-A24. recovery is bounded");
    // ========================================================
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        // An event already at the ceiling.
        const stuck = await makeEvent({
            reference: intent.reference,
            externalId: "ceiling-1",
            status: "FAILED",
            attempts: PAYMENT_EVENT_MAX_ATTEMPTS
        });

        const summary = await sweep();

        check("A24 an event at the ceiling is NOT claimed",
            summary.claimed === 0,
            JSON.stringify(summary));

        check("A24b its attempt count did not grow",
            (await eventRow(stuck.id)).attempt_count ===
                PAYMENT_EVENT_MAX_ATTEMPTS,
            "a bounded loop stops counting too");

        check("A24c the row is preserved, not discarded",
            (await eventRow(stuck.id)).status === "FAILED",
            "the durable evidence migration 008 exists for");

        check("A24d no money moved",
            (await depositRows(user)) === 0);

        // ---- CONTROL ----
        //
        // One below the ceiling IS claimed, so A24 is not passing
        // against a sweep that claims nothing.
        await db.query(
            `UPDATE payment_events SET attempt_count = $2
             WHERE id = $1`,
            [stuck.id, PAYMENT_EVENT_MAX_ATTEMPTS - 1]);

        const control = await sweep();

        check("A24-CONTROL one below the ceiling IS claimed",
            control.claimed === 1,
            JSON.stringify(control));

        check("A23 and recovery after partial processing credits it",
            (await depositRows(user)) === 1 &&
            (await eventRow(stuck.id)).status === "CREDITED",
            "the ceiling bounds retries; it does not lose money");
    }

    // ========================================================
    section("A7b. an EXPIRED intent, driven live");
    // ========================================================
    //
    // ---- WHY THIS EXISTS ----
    //
    // PaymentCreditProcessor has returned REFUSAL.INTENT_EXPIRED
    // since it was written, and DepositSafetyGateTest S3 proves the
    // EXPIRED state has no way out of the transition table. Neither
    // is the same as showing that a real event, swept against a real
    // lapsed intent, is refused and moves no money: the expiry
    // decision is made by PostgreSQL inside the sweep's transaction
    // (`expires_at <= NOW()`), and only a live row exercises it.
    //
    // It is also the branch an attacker would probe. A lapsed intent
    // is a reference that was once valid and may still be written
    // down somewhere.
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        // Lapse it the way time would, rather than by writing the
        // status - so the `expires_at <= NOW()` predicate is what
        // refuses, not a status check that happens to agree.
        await db.query(
            `UPDATE deposit_intents
             SET expires_at = NOW() - INTERVAL '1 minute'
             WHERE id = $1`,
            [intent.intent.id]);

        const before = await balanceOf(user);

        const event = await makeEvent({ reference: intent.reference });

        await sweep();

        const row = await eventRow(event.id);

        check("A7b a lapsed intent refuses the event",
            row.status === "REJECTED",
            `status=${row.status}`);

        check("A7b2 and the reason names the EXPIRY specifically",
            row.failure_reason === "INTENT_EXPIRED",
            row.failure_reason);

        check("A7b3 no money moved",
            (await balanceOf(user)) === before &&
            (await depositRows(user)) === 0);

        check("A7b4 the intent was NOT consumed by the refusal",
            (await one(
                `SELECT status, consumed_at FROM deposit_intents
                 WHERE id = $1`,
                [intent.intent.id])).status === "ACTIVE",
            "a refusal is not a spend");

        // ---- CONTROL ----
        //
        // The same envelope against an UNEXPIRED intent is credited,
        // so the three assertions above are refusing the expiry and
        // not something incidental about this fixture.
        const live = await makeUser();
        const liveIntent = await makeIntent(live);

        await makeEvent({ reference: liveIntent.reference });
        await sweep();

        check("A7b-CONTROL an unexpired intent IS credited",
            (await depositRows(live)) === 1,
            "the expiry is what refused, not the fixture");
    }

    // ========================================================
    section("A10b. one external transaction, two intents");
    // ========================================================
    //
    // The reuse CP217 names and the existing suite did not build:
    // the SAME (provider, external_id) pair presented against a
    // DIFFERENT reference. A3 covers two provider events for one
    // transaction; this is one transaction claiming two intents,
    // which is how an attacker would try to turn one real payment
    // into two credits.
    {
        const userA = await makeUser();
        const userB = await makeUser();

        const intentA = await makeIntent(userA);
        const intentB = await makeIntent(userB);

        const sharedProvider = "TESTRAIL";
        const sharedExternal = `tx_shared_${Date.now()}`;

        await makeEvent({
            reference: intentA.reference,
            provider: sharedProvider,
            externalId: sharedExternal
        });

        await sweep();

        check("A10b the first intent was credited",
            (await depositRows(userA)) === 1);

        // The same external identity again, pointed at B's
        // reference. The unique index is what must refuse it.
        let secondInsertFailed = false;
        let sqlState = null;

        try {
            await makeEvent({
                reference: intentB.reference,
                provider: sharedProvider,
                externalId: sharedExternal
            });
        } catch (error) {
            secondInsertFailed = true;
            sqlState = error.code;
        }

        check("A10b2 the same external identity cannot be "
            + "re-presented against another intent",
            secondInsertFailed && sqlState === "23505",
            `failed=${secondInsertFailed} sqlstate=${sqlState}`);

        await sweep();

        check("A10b3 the second user was never credited",
            (await depositRows(userB)) === 0 &&
            (await balanceOf(userB)) === String(START));

        check("A10b4 and the first user was credited exactly once",
            (await depositRows(userA)) === 1);

        check("A10b5 B's intent is still ACTIVE, not consumed",
            (await one(
                `SELECT status FROM deposit_intents WHERE id = $1`,
                [intentB.intent.id])).status === "ACTIVE",
            "a refused reuse spends nothing");

        // ---- CONTROL ----
        //
        // A DIFFERENT external identity against B's reference is
        // credited normally, proving the refusal above is the
        // identity clash and not something about B.
        await makeEvent({ reference: intentB.reference });
        await sweep();

        check("A10b-CONTROL a distinct transaction DOES credit B",
            (await depositRows(userB)) === 1,
            "the external identity is what refused");
    }

    // ========================================================
    section("H. the barrier is the database, not a Set");
    // ========================================================
    {
        const ingestion = read(
            "server/payments/PaymentEventIngestion.js");
        const processor = read(
            "server/payments/PaymentCreditProcessor.js");
        const recovery = read(
            "server/payments/PaymentEventRecovery.js");

        const strip = (s) => s
            .replace(/\/\*[\s\S]*?\*\//g, " ")
            .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

        const all = [ingestion, processor, recovery]
            .map(strip).join("\n");

        check("H0 CONTROL: real source was read",
            all.length > 8000 &&
            all.includes("payment_events"),
            `${all.length} chars`);

        check("H1 no module-level Set or Map holds seen identities",
            !/^(const|let|var)\s+\w*[Ss]een\w*\s*=\s*new (Set|Map)/m
                .test(all),
            "an in-memory barrier is not shared with a second "
            + "process");

        check("H2 the unique index is what refuses a duplicate",
            /23505/.test(all) &&
            /idx_payment_events_external_identity/.test(all));

        check("H3 the intent is resolved under FOR UPDATE",
            /FOR UPDATE/.test(processor) &&
            /deposit_intents/.test(processor));

        check("H4 the credit runs on the sweep's client",
            /wallet\.credit\([\s\S]{0,400}?client/.test(processor),
            "one transaction for balance, ledger, intent and event");

        check("H5 the unique index on the ledger is the backstop",
            (() => {
                const migration = read(
                    "database/migrations/007_wallet_external_identity.sql");

                return /CREATE UNIQUE INDEX/i.test(migration) &&
                    /external_id/.test(migration);
            })(),
            "a second credit for one payment raises 23505");
    }

    console.log(`\n  ${passed} passed, ${failed} failed\n`);

} finally {

    if (db) {
        await db.end().catch(() => {});
    }

    // The application pool is open too - redirectProcessToScratch
    // pointed it here. Dropping the database under a live
    // connection is what raises "terminating connection due to
    // administrator command" on the way out.
    // CP534X.33: only once redirected. Before the redirect - a failed
    // create or migrate, or a server-identity refusal - importing
    // config/database.js here would BUILD the application pool from the
    // inherited DB_* (.env's server and role) just to end it.
    if (redirected) {
        try {
            const appPool = (await import("../config/database.js")).default;
            await appPool.end().catch(() => {});
        } catch {
            // Never imported: nothing to close.
        }
    }

    await cleanupScratchDatabase(scratch);

}

process.exit(failed === 0 ? 0 : 1);
