// ============================================================
// END-TO-END DEPOSIT FLOW - REAL POSTGRESQL, REAL HTTP
// ============================================================
//
//   authenticated user
//     -> POST /api/payments/intents        (bearer token)
//     -> reference issued once, hash stored
//     -> POST /api/payments/webhook        (HMAC over raw bytes)
//     -> payment_events RECEIVED
//     -> recovery sweep claims it
//     -> reference resolves to the intent, under lock
//     -> beneficiary read from THE INTENT
//     -> wallet credited, ledger row written
//     -> intent CONSUMED, event CREDITED
//
// Phase 010 Stage 6. Stage 5 proved the processor in isolation;
// this proves the whole path, every hop real: a real token, a
// real signature over real bytes, real HTTP, and the same sweep
// invocation server.js now performs.
//
// ---- THE CLAIM THAT MATTERS MOST ----
// A webhook can name whoever it likes. The money still goes to
// the user who authenticated when the intent was created, and to
// nobody else.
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
// Run: node server/tests/PaymentEventFlowTest.js

import "dotenv/config";

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import express from "express";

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

// ---- 13 Dec 2026, NETWORK_UNSUPPORTED fix: AMOUNT sits at
// the 10 USDT platform deposit minimum. The stand-in provider
// enforces the minimum through the real checkDepositMinimum,
// exactly as the real client does; a smaller fixture amount
// would be refused before any intent exists.
const AMOUNT = 10 * ONE_USDT;

// Set BEFORE the webhook router is imported. Not a real
// credential; there is still no payment provider.
const SECRET = "phase-010-stage-6-test-only-secret";

process.env.PAYMENT_WEBHOOK_SECRET = SECRET;

const sign = (bytes) =>
    crypto.createHmac("sha256", SECRET).update(bytes).digest("hex");

console.log("\nEND-TO-END DEPOSIT FLOW\n");

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO end-to-end assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about the deposit\n" +
        "  flow, beneficiary binding or atomicity is supported\n" +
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
let server = null;

try {

    await migrateScratchDatabase(scratch);

    // MUST precede every application import below.
    redirectProcessToScratch(scratch);

    // CP222. The eligibility boundary now guards every real-money
    // action and the production policy refuses every account. This
    // suite exercises the ACCEPTANCE paths, so it installs an
    // approved policy for its own process only - see
    // support/compliancePolicy.js.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    // ---- 13 Dec 2026, NETWORK_UNSUPPORTED fix ----
    //
    // The route is built with the test deposit opener (the real
    // openDeposit, the test allowlist, a stand-in provider - see
    // support/fakeDepositProvider.js). The production default
    // would refuse every creation here: no network is configured
    // and no provider key exists in a test process, which is the
    // correct posture - and the reason these suites crashed with
    // 400 NETWORK_UNSUPPORTED before this seam existed. The
    // compliance policy above is the same pattern: an approved
    // stand-in for this process only.
    const { createPaymentIntentsRouter } =
        await import("../routes/paymentIntents.routes.js");

    const { createTestOpenDeposit } =
        await import("./support/fakeDepositProvider.js");

    const intentRoutes = createPaymentIntentsRouter({
        openDeposit: createTestOpenDeposit()
    });

    const webhookRoutes =
        (await import("../routes/payments.routes.js")).default;

    const { RAW_BODY_PATH, rawBody } =
        await import("../middleware/rawBody.js");

    const { reapPaymentEvents } =
        await import("../payments/PaymentEventRecovery.js");

    const { creditPaymentEvent, REFUSAL } =
        await import("../payments/PaymentCreditProcessor.js");

    const AuthService =
        (await import("../services/AuthService.js")).default;

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    // ---- the app, wired exactly as server.js wires it ----
    const app = express();

    app.use(RAW_BODY_PATH, rawBody());
    app.use(express.json());
    app.use(RAW_BODY_PATH, webhookRoutes);
    app.use("/api/payments", intentRoutes);

    app.use((error, request, response, next) => {
        response.status(error.status || 500)
            .json({ success: false, error: error.type || "ERROR" });
    });

    server = app.listen(0);

    await new Promise((resolve) => server.once("listening", resolve));

    const base = `http://127.0.0.1:${server.address().port}`;

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const tag = `pef_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const id = created.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, START]);

        return {
            id,
            token: AuthService._signAccessToken({
                id, username: tag })
        };

    }

    /** Creates an intent through the authenticated HTTP route. */
    async function createIntentHttp(user, amount = AMOUNT) {

        const response = await fetch(
            `${base}/api/payments/intents`, {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    authorization: `Bearer ${user.token}`
                },
                body: JSON.stringify({ amount })
            });

        const json = await response.json().catch(() => null);

        // Step 369 binding: the fake provider binds the intent
        // to NOWPAYMENTS/test-provider-*, but this suite drives
        // the LEGACY rail (provider TESTRAIL, its own external
        // ids) - and the legacy rail may not claim the reserved
        // NOWPAYMENTS identity (CP618). A bound NOWPAYMENTS
        // intent quoted by a TESTRAIL event is now correctly a
        // terminal PROVIDER_MISMATCH, so the fixture models the
        // legacy intent it always meant: UNBOUND at creation,
        // bound at credit from the verified observation (the
        // Step 369 unbound path). Bound-match/mismatch itself
        // is pinned by DepositInlineCreditTest section C.
        if (json && json.intentId) {
            await db.query(
                `UPDATE deposit_intents
                 SET provider = NULL, provider_payment_id = NULL
                 WHERE id = $1`, [json.intentId]);
        }

        return { status: response.status, json };

    }

    /** Delivers a signed webhook over real HTTP. */
    async function deliverWebhook(payload) {

        const body = Buffer.from(JSON.stringify(payload), "utf8");

        const response = await fetch(base + RAW_BODY_PATH, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-payment-signature": sign(body)
            },
            body
        });

        return {
            status: response.status,
            json: await response.json().catch(() => null)
        };

    }

    let externalSeq = 0;

    const nextExternalId = () => {
        externalSeq += 1;
        return `tx_flow_${externalSeq}_${Date.now()}`;
    };

    /** Ages an event past the sweep's grace so it is claimable. */
    const ageEvent = (eventId) => db.query(
        `UPDATE payment_events
         SET received_at = NOW() - INTERVAL '30 minutes'
         WHERE id = $1`, [eventId]);

    /** The sweep, invoked exactly as server.js invokes it. */
    const sweep = (options = {}) =>
        reapPaymentEvents({
            db, process: forTests(creditPaymentEvent), ...options });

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

    /** Intent + aged event, both through the real surfaces. */
    async function fullFlow(user, {
        amount = AMOUNT,
        payAmount = null,
        currency = "USDT",
        reference = null,
        extra = {}
    } = {}) {

        const intent = await createIntentHttp(user, amount);

        const externalId = nextExternalId();

        const delivery = await deliverWebhook({
            provider: "TESTRAIL",
            externalId,
            amount: payAmount === null ? amount : payAmount,
            currency,

            // ---- CP218: THE PROVIDER'S OBSERVED FACTS ----
            //
            // A rail states which chain it saw the funds on and
            // whether they are final. Both are stored by ingestion
            // and re-checked at the credit boundary against the
            // contract.
            //
            // signatureVerified is NOT here, and must never be: it
            // is not the sender's to assert. The route sets it
            // from its own verification of these exact bytes, and
            // section S below proves a payload claiming it changes
            // nothing.
            network: TEST_NETWORK,
            finalised: true,

            reference: reference === null
                ? intent.json.reference
                : reference,
            ...extra
        });

        if (delivery.json && delivery.json.eventId) {
            await ageEvent(delivery.json.eventId);
        }

        return { intent, delivery, externalId };

    }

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
    check("0c migration 011 is withdrawals - the deposit flow added none",
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.startsWith("011"))
            .join(",") === "011_withdrawals.sql" &&
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.startsWith("010"))
            .join(",") === "010_deposit_intents.sql");

    // ========================================================
    section("A. the complete happy path");
    // ========================================================

    const alice = await makeUser();

    const flow = await fullFlow(alice);

    check("A1 the intent was created over HTTP",
        flow.intent.status === 201 &&
        /^[0-9a-f]{64}$/.test(flow.intent.json.reference),
        JSON.stringify(flow.intent));

    check("A2 the webhook was accepted",
        flow.delivery.status === 201,
        JSON.stringify(flow.delivery));

    const received = await eventRow(flow.delivery.json.eventId);

    check("A3 the event landed RECEIVED with no beneficiary",
        received.status === "RECEIVED" &&
        received.user_id === null &&
        received.deposit_intent_id === null);

    check("A4 ingestion stored the claimed reference verbatim",
        received.reference === flow.intent.json.reference);

    const balanceBefore = await balanceOf(alice.id);

    const swept = await sweep();

    check("A5 the sweep credited exactly one event",
        swept.credited === 1 && swept.claimed === 1,
        JSON.stringify(swept));

    check("A6 the wallet increased by exactly the amount",
        await balanceOf(alice.id) ===
            String(Number(balanceBefore) + AMOUNT),
        `${balanceBefore} -> ${await balanceOf(alice.id)}`);

    const creditedEvent = await eventRow(flow.delivery.json.eventId);

    check("A7 the event is CREDITED and stamped",
        creditedEvent.status === "CREDITED" &&
        creditedEvent.processed_at !== null);

    check("A8 the beneficiary is the authenticated intent owner",
        creditedEvent.user_id === alice.id,
        `${creditedEvent.user_id} vs ${alice.id}`);

    check("A9 linked to the intent it resolved",
        creditedEvent.deposit_intent_id ===
            flow.intent.json.intentId);

    const consumed = await intentRow(flow.intent.json.intentId);

    check("A10 the intent is CONSUMED and stamped",
        consumed.status === "CONSUMED" &&
        consumed.consumed_at !== null);

    const ledger = await one(
        `SELECT * FROM wallet_transactions WHERE user_id = $1`,
        [alice.id]);

    check("A11 exactly one ledger row",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [alice.id]) === 1);

    check("A12 it bears the payment identity",
        ledger.provider === "TESTRAIL" &&
        ledger.external_id === flow.externalId,
        `${ledger.provider}/${ledger.external_id}`);

    check("A13 with exact minor-unit arithmetic",
        String(ledger.amount) === String(AMOUNT) &&
        Number(ledger.balance_after) -
            Number(ledger.balance_before) === AMOUNT);

    check("A14 the plaintext reference never reached the ledger",
        !JSON.stringify(ledger)
            .includes(flow.intent.json.reference));

    check("A15 nor is it stored on the intent",
        !JSON.stringify(consumed)
            .includes(flow.intent.json.reference) &&
        consumed.reference_hash === crypto
            .createHash("sha256")
            .update(flow.intent.json.reference)
            .digest("hex"));

    // ========================================================
    section("B. the payload cannot nominate a beneficiary");
    // ========================================================

    const bob = await makeUser();
    const mallory = await makeUser();

    const malloryBefore = await balanceOf(mallory.id);

    const hijack = await fullFlow(bob, {
        extra: {
            userId: mallory.id,
            user_id: mallory.id,
            walletId: mallory.id,
            email: "mallory@test.invalid",
            username: "mallory",
            beneficiary: mallory.id
        }
    });

    const bobBefore = await balanceOf(bob.id);

    await sweep();

    const hijacked = await eventRow(hijack.delivery.json.eventId);

    check("B1 the event was credited",
        hijacked.status === "CREDITED", hijacked.status);

    check("B2 to BOB - the user who authenticated the intent",
        hijacked.user_id === bob.id,
        `${hijacked.user_id} vs bob ${bob.id}`);

    check("B3 bob's wallet received the money",
        await balanceOf(bob.id) ===
            String(Number(bobBefore) + AMOUNT));

    check("B4 mallory's wallet is untouched",
        await balanceOf(mallory.id) === malloryBefore,
        `${malloryBefore} -> ${await balanceOf(mallory.id)}`);

    check("B5 mallory has no ledger row",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [mallory.id]) === 0);

    check("B6 no event anywhere names mallory",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE user_id = $1`, [mallory.id]) === 0);

    // ========================================================
    section("C-F. refusals move no money");
    // ========================================================

    async function refusal(label, build) {

        const user = await makeUser();

        const before = {
            balance: await balanceOf(user.id),
            ledger: await ledgerCount()
        };

        const built = await build(user);

        await sweep();

        const row = await eventRow(built.delivery.json.eventId);

        return {
            label, row, user, before,
            after: {
                balance: await balanceOf(user.id),
                ledger: await ledgerCount()
            },
            intentId: built.intent.json.intentId
        };

    }

    // ---- C: unknown reference ----
    const unknown = await refusal("unknown", (user) =>
        fullFlow(user, {
            reference: crypto.randomBytes(32).toString("hex") }));

    check("C1 an unknown reference is REJECTED",
        unknown.row.status === "REJECTED" &&
        unknown.row.failure_reason === REFUSAL.UNKNOWN_REFERENCE,
        `${unknown.row.status}/${unknown.row.failure_reason}`);

    check("C2 no wallet movement",
        unknown.before.balance === unknown.after.balance);

    check("C3 no ledger row",
        unknown.before.ledger === unknown.after.ledger);

    check("C4 the user's own intent is untouched",
        (await intentRow(unknown.intentId)).status === "ACTIVE" &&
        (await intentRow(unknown.intentId)).consumed_at === null);

    check("C5 no beneficiary recorded",
        unknown.row.user_id === null &&
        unknown.row.deposit_intent_id === null);

    // ---- D: expired intent ----
    const expired = await refusal("expired", async (user) => {

        const built = await fullFlow(user);

        await db.query(
            `UPDATE deposit_intents
             SET expires_at = NOW() - INTERVAL '1 minute'
             WHERE id = $1`, [built.intent.json.intentId]);

        return built;

    });

    check("D1 an expired intent is REJECTED",
        expired.row.status === "REJECTED" &&
        expired.row.failure_reason === REFUSAL.INTENT_EXPIRED,
        `${expired.row.status}/${expired.row.failure_reason}`);

    check("D2 no money moved",
        expired.before.balance === expired.after.balance &&
        expired.before.ledger === expired.after.ledger);

    check("D3 the expired intent was not consumed",
        (await intentRow(expired.intentId)).consumed_at === null);

    // ---- E: already consumed ----
    const consumedCase = await refusal("consumed", async (user) => {

        const built = await fullFlow(user);

        await db.query(
            `UPDATE deposit_intents
             SET status = 'CONSUMED', consumed_at = NOW()
             WHERE id = $1`, [built.intent.json.intentId]);

        return built;

    });

    check("E1 a consumed intent is REJECTED",
        consumedCase.row.status === "REJECTED" &&
        consumedCase.row.failure_reason ===
            REFUSAL.INTENT_CONSUMED,
        `${consumedCase.row.status}/` +
        `${consumedCase.row.failure_reason}`);

    check("E2 no second credit",
        consumedCase.before.balance ===
            consumedCase.after.balance &&
        consumedCase.before.ledger === consumedCase.after.ledger);

    // ---- F: amount and currency mismatch ----
    const underpaid = await refusal("underpaid", (user) =>
        fullFlow(user, {
            amount: 10 * ONE_USDT, payAmount: 9 * ONE_USDT }));

    check("F1 an underpayment is REJECTED - no partial credit",
        underpaid.row.status === "REJECTED" &&
        underpaid.row.failure_reason === REFUSAL.AMOUNT_MISMATCH,
        `${underpaid.row.status}/${underpaid.row.failure_reason}`);

    check("F2 not one unit was credited",
        underpaid.before.balance === underpaid.after.balance &&
        underpaid.before.ledger === underpaid.after.ledger);

    const overpaid = await refusal("overpaid", (user) =>
        fullFlow(user, {
            amount: 10 * ONE_USDT, payAmount: 11 * ONE_USDT }));

    check("F3 an overpayment is REJECTED - not auto-credited",
        overpaid.row.status === "REJECTED" &&
        overpaid.row.failure_reason === REFUSAL.AMOUNT_MISMATCH);

    check("F4 no money moved",
        overpaid.before.balance === overpaid.after.balance);

    // A non-USDT webhook is refused at INGESTION, so it can never
    // become an event at all - the currency mismatch the
    // processor guards against is unreachable from HTTP. Both
    // layers are asserted rather than assumed.
    const foreignCurrency = await deliverWebhook({
        provider: "TESTRAIL",
        externalId: nextExternalId(),
        amount: AMOUNT,
        currency: "EUR",
        reference: crypto.randomBytes(32).toString("hex")
    });

    check("F5 a non-USDT webhook is refused at ingestion",
        foreignCurrency.status === 400 &&
        foreignCurrency.json.error === "UNSUPPORTED_CURRENCY",
        JSON.stringify(foreignCurrency));

    check("F6 and therefore never became an event",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE currency <> 'USDT'`) === 0);

    // ========================================================
    section("G. a transient fault rolls back and retries");
    // ========================================================

    const grace = await makeUser();
    const graceFlow = await fullFlow(grace);

    const graceBefore = await balanceOf(grace.id);
    const ledgerBeforeFault = await ledgerCount();

    const faulted = await reapPaymentEvents({
        db,
        process: async (event, client) => {
            await creditPaymentEvent(event, client);
            throw new Error("simulated infrastructure fault");
        }
    });

    check("G1 the sweep reported a failure, not a credit",
        faulted.failed === 1 && faulted.credited === 0,
        JSON.stringify(faulted));

    const faultedRow = await eventRow(graceFlow.delivery.json.eventId);

    check("G2 the event is FAILED",
        faultedRow.status === "FAILED", faultedRow.status);

    check("G3 processed_at remains NULL - FAILED is not terminal",
        faultedRow.processed_at === null);

    check("G4 the credit was ROLLED BACK",
        await balanceOf(grace.id) === graceBefore,
        `${graceBefore} -> ${await balanceOf(grace.id)}`);

    check("G5 no ledger row survived",
        await ledgerCount() === ledgerBeforeFault);

    check("G6 the intent is still usable",
        (await intentRow(graceFlow.intent.json.intentId))
            .status === "ACTIVE" &&
        (await intentRow(graceFlow.intent.json.intentId))
            .consumed_at === null);

    check("G7 no beneficiary was recorded on the failed event",
        faultedRow.user_id === null &&
        faultedRow.deposit_intent_id === null);

    const retried = await sweep();

    check("G8 the retry credited it exactly once",
        retried.credited === 1, JSON.stringify(retried));

    check("G9 the balance moved exactly once",
        await balanceOf(grace.id) ===
            String(Number(graceBefore) + AMOUNT));

    check("G10 exactly one ledger row for this user",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [grace.id]) === 1);

    check("G11 the event is now CREDITED",
        (await eventRow(graceFlow.delivery.json.eventId))
            .status === "CREDITED");

    // ========================================================
    section("H. concurrent workers, one event");
    // ========================================================

    const ivan = await makeUser();
    const ivanFlow = await fullFlow(ivan);

    const ivanBefore = await balanceOf(ivan.id);

    const workers = await Promise.all([
        sweep(), sweep(), sweep(), sweep(), sweep()
    ]);

    check("H1 exactly one worker credited it",
        workers.reduce((n, w) => n + w.credited, 0) === 1,
        JSON.stringify(workers.map((w) => w.credited)));

    check("H2 the balance moved exactly once",
        await balanceOf(ivan.id) ===
            String(Number(ivanBefore) + AMOUNT));

    check("H3 exactly one ledger row",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [ivan.id]) === 1);

    check("H4 no duplicate ledger identity",
        await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM wallet_transactions
                 WHERE external_id IS NOT NULL
                 GROUP BY provider, external_id
                 HAVING COUNT(*) > 1) AS d`) === 0);

    check("H5 the event was attempted once",
        Number((await eventRow(ivanFlow.delivery.json.eventId))
            .attempt_count) === 1);

    // ========================================================
    section("I. two payments, one intent");
    // ========================================================

    const judy = await makeUser();

    const judyIntent = await createIntentHttp(judy, 10 * ONE_USDT);

    const first = await deliverWebhook({
        provider: "TESTRAIL", externalId: nextExternalId(),
        amount: 10 * ONE_USDT, currency: "USDT",
        network: TEST_NETWORK, finalised: true,
        reference: judyIntent.json.reference });

    const second = await deliverWebhook({
        provider: "TESTRAIL", externalId: nextExternalId(),
        amount: 10 * ONE_USDT, currency: "USDT",
        network: TEST_NETWORK, finalised: true,
        reference: judyIntent.json.reference });

    await ageEvent(first.json.eventId);
    await ageEvent(second.json.eventId);

    const judyBefore = await balanceOf(judy.id);

    await sweep();
    await sweep();

    const rowOne = await eventRow(first.json.eventId);
    const rowTwo = await eventRow(second.json.eventId);

    check("I1 both webhooks were accepted as distinct events",
        first.status === 201 && second.status === 201 &&
        first.json.eventId !== second.json.eventId);

    check("I2 EXACTLY ONE was credited",
        [rowOne, rowTwo]
            .filter((r) => r.status === "CREDITED").length === 1,
        `${rowOne.status} / ${rowTwo.status}`);

    check("I3 the other is REJECTED as already consumed",
        [rowOne, rowTwo].some((r) =>
            r.status === "REJECTED" &&
            r.failure_reason === REFUSAL.INTENT_CONSUMED),
        `${rowOne.failure_reason} / ${rowTwo.failure_reason}`);

    check("I4 the wallet moved by ONE deposit",
        await balanceOf(judy.id) ===
            String(Number(judyBefore) + 10 * ONE_USDT),
        `${judyBefore} -> ${await balanceOf(judy.id)}`);

    check("I5 exactly one ledger row",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [judy.id]) === 1);

    check("I6 the intent was consumed exactly once",
        (await intentRow(judyIntent.json.intentId)).status ===
            "CONSUMED");

    // ========================================================
    section("J. terminal events are never selected again");
    // ========================================================

    const terminalSnapshot = () => db.query(
        `SELECT id, status, attempt_count, updated_at,
                processed_at, user_id, deposit_intent_id
         FROM payment_events
         WHERE status IN ('CREDITED', 'REJECTED')
         ORDER BY id`);

    const beforeSweeps = (await terminalSnapshot()).rows;
    const balanceSnapshot = await balanceOf(alice.id);
    const ledgerSnapshot = await ledgerCount();

    for (let i = 0; i < 3; i += 1) {
        await sweep();
    }

    const afterSweeps = (await terminalSnapshot()).rows;

    check("J1 no terminal event changed in any way",
        JSON.stringify(beforeSweeps) ===
            JSON.stringify(afterSweeps),
        "a terminal event was re-selected");

    check("J2 no CREDITED event was touched",
        JSON.stringify(beforeSweeps
            .filter((r) => r.status === "CREDITED")) ===
        JSON.stringify(afterSweeps
            .filter((r) => r.status === "CREDITED")));

    check("J3 no REJECTED event was touched",
        JSON.stringify(beforeSweeps
            .filter((r) => r.status === "REJECTED")) ===
        JSON.stringify(afterSweeps
            .filter((r) => r.status === "REJECTED")));

    check("J4 no balance or ledger row moved",
        await balanceOf(alice.id) === balanceSnapshot &&
        await ledgerCount() === ledgerSnapshot);

    check("J5 the snapshot is not vacuous",
        beforeSweeps.filter((r) => r.status === "CREDITED")
            .length > 0 &&
        beforeSweeps.filter((r) => r.status === "REJECTED")
            .length > 0,
        JSON.stringify(beforeSweeps.map((r) => r.status)));

    // ---- global conservation ----
    check("J6 every wallet balance equals its ledger head",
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

    check("J7 every ledger row traces to a CREDITED event",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions t
             WHERE NOT EXISTS (
                 SELECT 1 FROM payment_events e
                 WHERE e.id = t.reference_id
                 AND e.status = 'CREDITED')`) === 0);

    check("J8 every CREDITED event has a beneficiary and a stamp",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND (user_id IS NULL OR processed_at IS NULL
                  OR deposit_intent_id IS NULL)`) === 0);

    check("J9 no consumed intent lacks a timestamp",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE status = 'CONSUMED'
             AND consumed_at IS NULL`) === 0);

    check("J10 no wallet went negative, no escrow was touched",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance < 0
             OR locked_balance < 0`) === 0 &&
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    // ========================================================
    section("L. static: the Stage 6 wiring and its boundaries");
    // ========================================================

    const serverSource = read("server/server.js");

    check("L1 the reaper installs the reviewed processor by name",
        /reapPaymentEvents\(\{\s*\n\s*process:\s*creditPaymentEvent/
            .test(serverSource),
        "an inline processor would be a credit path no test covers");

    check("L2 imported from the reviewed module",
        /from "\.\/payments\/PaymentCreditProcessor\.js"/
            .test(serverSource));

    check("L3 exactly one sweep call site in server.js",
        (serverSource.match(/reapPaymentEvents\(/g) || [])
            .length === 1);

    check("L4 server.js moves no money itself",
        !/UPDATE\s+wallets/i.test(serverSource) &&
        !/INSERT\s+INTO\s+wallet_transactions/i.test(serverSource));

    check("L5 the payment log lines carry counts only",
        [...serverSource.matchAll(
            /console\.\w+\(\s*\n?\s*`\[payments\][^`]*`/g)]
            .every((m) =>
                !/reference|secret|signature|user|amount/i
                    .test(m[0])),
        "a payment log line references sensitive material");

    // ---- ownership: recovery owns event state ----
    const recovery = read("server/payments/PaymentEventRecovery.js");

    const processor =
        read("server/payments/PaymentCreditProcessor.js");

    const strip = (s) => s
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    check("L6 only recovery writes payment_events status",
        /UPDATE payment_events/.test(strip(recovery)) &&
        !/UPDATE payment_events/.test(strip(processor)),
        "the processor must not own event state");

    check("L7 only the processor writes deposit_intents",
        /UPDATE deposit_intents/.test(strip(processor)) &&
        !/UPDATE deposit_intents/.test(strip(recovery)));

    check("L8 neither writes wallets or the ledger directly",
        !/UPDATE\s+wallets/i.test(strip(recovery)) &&
        !/UPDATE\s+wallets/i.test(strip(processor)) &&
        !/INSERT\s+INTO\s+wallet_transactions/i
            .test(strip(recovery) + strip(processor)));

    check("L9 the processor opens no transaction of its own",
        !/["'`]\s*(BEGIN|COMMIT|ROLLBACK)\s*["'`]/i
            .test(strip(processor)) &&
        !/pool\.connect/.test(strip(processor)));

    check("L10 no beneficiary is read from the payload anywhere",
        !/event\.(userId|user_id|walletId|email|username)/
            .test(strip(processor)));

    check("L11 no second idempotency mechanism appeared",
        !/SELECT[\s\S]{0,300}FROM wallet_transactions[\s\S]{0,300}INSERT INTO wallet_transactions/i
            .test(strip(read("server/services/WalletService.js"))));

    check("L12 no provider dependency",
        !/stripe|coinbase|paypal|binance|@tronweb/i
            .test(read("package.json")));

    // ---- L13 RE-BASED BY MIGRATIONS 011 AND 012 ----
    //
    // "no new database table was added" is the claim, and it is
    // still true of the payment event flow - but it was expressed
    // as a count of eleven, which two later phases legitimately
    // made twelve. A count also cannot distinguish a table being
    // added from one being added while another is renamed away,
    // which is the drift worth catching in a directory applied to
    // a real-money database in filename order.
    //
    // Stated as the exact inventory instead. The payment flow owns
    // none of these files, and this is where it proves it.
    const FLOW_EXPECTED_MIGRATIONS = [
        "000_baseline_users.sql",
        "001_auth.sql",
        "002_money_tables.sql",
        "003_player_progression.sql",
        "004_tournament_escrow.sql",
        "005_tournament_match_invariant.sql",
        "006_match_activity.sql",
        "007_wallet_external_identity.sql",
        "008_payment_events.sql",
        // no 009 - see L13b
        "010_deposit_intents.sql",
        "011_withdrawals.sql",
        "012_withdrawal_payout.sql",

        // CP180.1. withdrawal_destinations and the nullable
        // withdrawals.destination_id. The deposit path reads
        // neither.
        "013_withdrawal_destinations.sql",

        // CP182a. A withdrawals CHECK is dropped. The deposit
        // path does not reach the withdrawals table at all.
        "014_cancelled_withdrawal_destination.sql",

        // CP188. An authorization table. The deposit path does
        // not read it.
        "015_user_authorities.sql",

        // CP189. A reconciliation report table. The deposit path
        // does not read it.
        "016_reconciliation_discrepancies.sql",

        // CP192. Durable reconciliation RUN history. The deposit
        // path does not read it either.
        "017_reconciliation_runs.sql",

        // CP195. Append-only reconciliation review audit. The
        // deposit path does not read it.
        "018_reconciliation_review_audit.sql",

        // CP218. Adds the provider observation columns
        // (network, finality, authentication) to
        // payment_events so the deposit contract can be
        // re-checked at the durable credit boundary. No
        // new table and no money column.
        "019_payment_event_observation.sql",

        // CP219. Requires a PAID withdrawal to carry the
        // rail's provider and transaction id. One CHECK,
        // no new table, no new column.
        "020_paid_withdrawal_needs_evidence.sql",

        // CP220. Freezes withdrawal_destinations: the
        // address, network, asset and owner of a
        // destination cannot be changed once written.
        // A trigger, no new table, no new column.
        "021_immutable_withdrawal_destinations.sql",
        // CP233. Adds production_approval_audit: the append-only
        // record of an APPROVAL DECISION about a money rail.
        //
        // The payment event flow cannot see it. It touches no
        // deposit intent, no payment event, no credit and no
        // ledger row, and nothing in the flow imports it. A row
        // records that a decision was taken; it enables no rail
        // and moves no money - there is no amount, balance,
        // wallet or address column it could use to.
        "022_production_approval_audit.sql",

        // CP235. Adds three columns to the discrepancy table for
        // approval drift findings. The payment event flow cannot
        // see it: no intent, no event, no credit, no ledger row,
        // and the columns are NULL for every ledger finding -
        // migration 023's CHECK makes the two shapes mutually
        // exclusive.
        "023_approval_drift_findings.sql",

        // CP236. Adds `resolution_reason` to the same discrepancy
        // table: a word from a closed vocabulary saying WHY an
        // operator closed a finding.
        //
        // The payment event flow cannot see it either. It touches
        // no intent, no event, no credit and no ledger row; it is
        // NULL for every row the flow could ever produce, because
        // the requirement to supply one applies only to
        // APPROVAL_* findings and only when they are RESOLVED;
        // and nothing branches on it, so it cannot redirect a
        // credit or authorise anything. Listed because it was
        // reviewed, not to make the test pass.
        "024_resolution_reason.sql",

        // CP238. Adds production_approval_authorities. The
        // payment event flow cannot see it: no intent, no event,
        // no credit, no ledger row, and no foreign key into any
        // of them. A row records who may DECIDE about a rail;
        // it enables no rail and moves no money.
        "025_production_approval_authorities.sql",

        // CP239. Provisioning authority, its audit, and the FK
        // that makes an approver impossible without one. The
        // payment event flow cannot see any of it: no intent,
        // no event, no credit, no ledger row.
        "026_production_approval_provisioning.sql",

        // CP240. The approval DECISION, its append-only audit,
        // and the trigger that refuses a decision no live
        // authority covers.
        //
        // ---- CONCURRENCY-RELEVANT, AND SAFE ----
        //
        // Its idempotency index is UNIQUE on the six columns
        // that define one deciding act, so two simultaneous
        // submissions of one act produce ONE row; the loser is
        // told the decision is already recorded and may read
        // it. Every indexed column is NOT NULL, so there is no
        // row the index silently declines to constrain.
        //
        // The decision path reads the approver's authority
        // FOR SHARE inside the same transaction as the INSERT,
        // so a revocation racing a decision cannot leave a
        // decision behind, and the audit is written on that
        // same connection - no decision without audit, no audit
        // without decision.
        //
        // The decision row is completely immutable: UPDATE,
        // DELETE and TRUNCATE are all refused by trigger, so
        // there is no lost-update window to reason about at
        // all.
        //
        // It touches no payment event, deposit intent, credit
        // or ledger row, and it has no column that could carry
        // an activation state. Listed because it was reviewed.
        "027_production_approval_decisions.sql",
    // CP241. The activation HANDOFF: an activation
    // authority nobody holds, an immutable record binding
    // one exact APPROVED decision to one re-examination,
    // and an append-only audit naming all three people.
    //
    // ---- IT ACTIVATES NOTHING ----
    //
    // It has no `active`, `enabled` or `allowlisted`
    // column; its state vocabulary is ELIGIBLE|REFUSED and
    // a separately named CHECK refuses the word ACTIVATED
    // outright. It creates no withdrawal, no destination,
    // no deposit intent, no payment event and no ledger
    // row, and adds no column to any table that holds one.
    //
    // ---- CONCURRENCY-RELEVANT, AND SAFE ----
    //
    // Its idempotency index is UNIQUE on the three columns
    // that define one act, so a retry produces one row. The
    // handoff path reads the operator's authority FOR
    // SHARE inside the same transaction as the INSERT, and
    // the row is completely immutable - UPDATE, DELETE and
    // TRUNCATE all refused - so there is no lost-update
    // window to reason about.
    //
    // Listed because it was reviewed, not to make the test
    // pass.
    "028_production_activation_handoff.sql",
    // CP242. The activation EXECUTION: a fifth capability
    // nobody holds, an immutable record of one attempt,
    // and an audit JOINED to CP241's chain by a NOT NULL
    // foreign key rather than duplicated beside it.
    //
    // ---- IT EXECUTES NOTHING ----
    //
    // Its outcome vocabulary is REFUSED|NOT_IMPLEMENTED and
    // has no success value; a separately named CHECK
    // refuses PERFORMED, SUCCEEDED, ACTIVATED and the rest
    // outright. There is no `activated` column. Recording
    // an attempt mutates no allowlist, no rail flag, no
    // validator registry, no credential and no compliance
    // setting.
    //
    // ---- CONCURRENCY-RELEVANT, AND SAFE ----
    //
    // Its idempotency index is UNIQUE on the three columns
    // that define one attempt, so a retry produces one row.
    // The execution path reads the executor's authority FOR
    // SHARE inside the same transaction as the INSERT, and
    // the row is completely immutable - UPDATE, DELETE and
    // TRUNCATE all refused.
    //
    // Listed because it was reviewed, not to make the test
    // pass.
    "029_production_activation_execution.sql",

    // ---- CP243 ----
    //
    // Two migrations from the chain-integrity audit, each
    // reviewed before being listed here.
    //
    // 030 closes the ONE relationship in the whole activation
    // chain that was carried by convention rather than by the
    // database: the provisioning audit's authority_id was a
    // bare nullable UUID. It is now NOT NULL with a foreign
    // key. No table, no row, no capability.
    //
    // 031 gives the two newest authority tables the revocation
    // rules the two oldest already had: a REVOKED status must
    // name who revoked it and when, and a revoked authority
    // cannot be resumed. Two CHECKs and two clauses inside
    // existing triggers, on tables holding zero rows.
    //
    // Neither touches wallets, escrow, settlement, withdrawals
    // or anything a payment path reads.
    "030_provisioning_audit_authority_link.sql",
    "031_activation_authority_revocation_parity.sql",

    // ---- CP245 ----
    //
    // Reviewed before being listed, like the rest.
    //
    // 032 adds two NULLABLE columns to
    // `reconciliation_discrepancies` - a subject id and the
    // kind of artifact it names - so a control-plane finding
    // can say what it is about, widens that table's
    // discrepancy_type CHECK from fifteen codes to twenty-one,
    // rewrites its subject-shape CHECK so the three shapes stay
    // mutually exclusive, and adds one BEFORE INSERT trigger
    // giving the new polymorphic subject the integrity a
    // foreign key would if SQL could declare one across four
    // tables. Plus a partial index on the two new columns.
    //
    // Nothing it touches is on a payment path: the table it
    // changes is the operator's findings queue, the columns are
    // nullable so every existing shape still inserts, and no
    // wallet, escrow, settlement, withdrawal or deposit table
    // is named anywhere in it.
    "032_control_plane_discrepancies.sql",
    // CP257. A fifth SUBJECT column on the reporting table
    // reconciliation_discrepancies, so an exhausted-deposit
    // finding can be stored and reviewed. It touches no
    // withdrawal, no wallet and no ledger row.
    "033_deposit_disposition_subject.sql",
    // CP631. The deposit incident store: two reporting tables, no
    // change to any existing table.
    "034_deposit_incidents.sql",
    // CP639. Removes three user-evidence foreign keys from
    // deposit_incidents only; adds nothing.
    "035_deposit_incident_user_fk_relax.sql",
    "036_deposit_intent_provider.sql",
    "037_platform_fees.sql",
    "038_platform_admin_authority.sql",
    "039_withdrawal_review.sql",
    // The player's own deposit limit (ResponsiblePlayService):
    // one new table, deposit_limits; no money table is touched.
    "040_deposit_limits.sql",
    // Account recovery (AccountRecoveryService): password reset
    // links and email verification codes, stored as hashes, and
    // two timestamps on users. No money table is touched.
    "041_account_recovery.sql",
    // ---- RE-BASELINED 2026-12-13 (Step 2) ----
    //
    // Migrations 042-052 arrived legitimately after this pin was
    // written, each from a verified feature. The inventory is
    // still exact: a new file still fails here with its name.
    // 042 friendships; 043 Facebook sign-in; 044 18+ confirmation;
    // 045 cue skins; 046 fair play; 047 league/streak; 048 Google
    // sign-in; 049 challenges; 050 hidden skill point; 051 global
    // chat; 052 rewards economy.
    "042_friendships.sql",
    "043_facebook_login.sql",
    "044_age_confirmation.sql",
    "045_cue_skins.sql",
    "046_fair_play.sql",
    "047_league_streak.sql",
    "048_google_login.sql",
    "049_challenges.sql",
    "050_skill_point.sql",
    "051_global_chat.sql",
    "052_rewards_economy.sql",
    // RE-BASELINED 2026-12-13 (rating movement, plan P4):
    // 053 challenge escrow re-lock - a King second defence
    // re-locks the champion fee, so the 049 unique index on
    // escrows (challenge_id, user_id) becomes LOCKED-only.
    // One file; no money table touched.
    "053_challenge_escrow_relock.sql",
// RE-BASELINED 2026-12-13 (notifications, plan P5):
    // 054 in-app notifications - one table (notifications:
    // kind, title, body, challenge/match ids, dedupe key,
    // read_at). No money table touched, no column added to
    // an existing table.
    "054_notifications.sql",
    // RE-BASELINED 2026-12-13 (chat moderation, plan P5):
    // 055 chat reporting / blocking / admin mute - two tables
    // (chat_reports: one report per reporter per message,
    // auto-hide at 3 distinct reporters; chat_blocks: one row
    // per blocker + blocked pair) and a hidden_at marker on
    // chat_messages. No money table touched.
    "055_chat_moderation.sql",
    // RE-BASELINED 2026-12-14 (platform config,
    // decisions #6/#8): 056 platform settings +
    // audit tables. No money table touched.
    "056_platform_config.sql",
    // RE-BASELINED 2026-12-14 (deposit-window
    // skins, decision #13): 057 claim table +
    // temporary_skins source. No money table touched.
    "057_deposit_window_skins.sql",
    // RE-BASELINED 2026-12-14 (rare-skin auto-grant, plan §12):
    // 058 claim table + temporary_skins source. No money table.
    "058_rare_skin_auto_grant.sql",
    // RE-BASELINED 2026-12-15 (affiliate tracking, plan §7): 060 added deliberately (059 reserved for level tiers); count 58 -> 59 files, highest 58 -> 60, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (badges/avatars, plan §3/§4): 061 added deliberately (059 still reserved for level tiers); count 59 -> 60 files, highest 60 -> 61, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (Wave 3 merge): 059 level tiers + 062 influencer + 063 preferences + 064 venue strictness added deliberately; count 60 -> 64 files, highest 61 -> 64, 009 the only gap again.
    // RE-BASELINED 2026-12-15 (Wave 4 merge): 065 chat winning kind added deliberately; count 64 -> 65 files, highest 64 -> 65, sentinel 066, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 5 merge): 066 spectate broadcast-delay config key added deliberately; count 65 -> 66 files, highest 65 -> 66, sentinel 067, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 6 merge): 067 private challenge invite + 068 replay share tokens + 069 challenge platform fees added deliberately; count 66 -> 69 files, highest 66 -> 69, sentinel 070, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 8 merge): 070 revoked share-token index added deliberately; count 69 -> 70 files, highest 69 -> 70, sentinel 071, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (P0-2 clubs persistence): 071 clubs persistence added deliberately; count 70 -> 71 files, highest 70 -> 71, sentinel 072, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 13 merge): 072 notification producers/deep-links added deliberately; count 71 -> 72 files, highest 71 -> 72, sentinel 073, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 14 merge): 073 user season frames added deliberately; count 72 -> 73 files, highest 72 -> 73, sentinel 074, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 15 merge): 074 drills persistence added deliberately; count 73 -> 74 files, highest 73 -> 74, sentinel 075, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 17 merge): 075 match board snapshots added deliberately; count 74 -> 75 files, highest 74 -> 75, sentinel 076, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Wave24 merge): 076 club hub roles/league/gifts + 077 gateway topups added deliberately; count 75 -> 77 files, highest 75 -> 77, sentinel 078, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Friends DM): 078 friend direct messages added deliberately; count 77 -> 78 files, highest 77 -> 78, sentinel 079, 009 still the only gap.
    // RE-BASELINED 2026-12-20 (Step 213/214): 079 problem reports + 080
    // branding added deliberately; count 78 -> 80 files, highest 78 ->
    // 80, sentinel 081, 009 still the only gap. Neither touches a
    // wallet, escrow or ledger.
    "059_level_tier_config.sql",
    "060_affiliate_tracking.sql",
    "061_badges_avatars.sql",
    "062_influencer_accounts.sql",
    "063_user_preferences.sql",
    "064_venue_strictness_config.sql",
    "065_chat_winning_kind.sql",
    "066_spectate_broadcast_delay_config.sql",
    "067_private_challenge_invite.sql",
    "068_replay_share_tokens.sql",
    "069_challenge_platform_fees.sql",
    "070_revoked_share_token_index.sql",
    "071_clubs_persistence.sql",
    "072_notification_producers_deep_links.sql",
    "073_user_season_frames.sql",
    "074_drills_persistence.sql",
    "075_match_board_snapshots.sql",
    "076_club_hub_roles_league_gifts.sql",
    "077_gateway_topups.sql",
    "078_friend_direct_messages.sql",
    // RE-BASELINED 2026-12-20 (Step 213/214): 079 problem
    // reports + 080 branding, deliberate; neither moves money.
    "079_problem_reports.sql",
    "080_branding.sql",
    // RE-BASELINED 2026-12-25 (Step410 launch merge): 081 bonus
    // balance + 082 admin ops added deliberately; count 80 -> 83 (incl. 083 money rails, renumbered
    // from money-lane 081), highest 083, sentinel 084, 009 still the only gap.
    "081_bonus_balance.sql",
    "082_admin_ops.sql",
    "083_money_rails.sql"
    ]

    const flowMigrations =
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.endsWith(".sql"))
            .sort();

    check("L13 the migration inventory is exactly the expected " +
        "set - the payment flow added none of it",
        flowMigrations.length === FLOW_EXPECTED_MIGRATIONS.length &&
        FLOW_EXPECTED_MIGRATIONS.every(
            (name, i) => flowMigrations[i] === name),
        `on disk: ${JSON.stringify(flowMigrations)}`);

    // The gap is not a missing file. migrate.js keys applied
    // migrations by NAME rather than ordinal continuity, so
    // nothing needs 009 to exist - and creating one to tidy the
    // sequence would rewrite the applied history of every database
    // that has already run this set.
    check("L13b 009 is still absent - the gap is deliberate",
        !flowMigrations.some((n) => n.startsWith("009")),
        `on disk: ${JSON.stringify(flowMigrations)}`);

    // ========================================================
    section("K. production was never reachable");
    // ========================================================

    check("K1 every query ran on the scratch database",
        (await one("SELECT current_database() AS db")).db ===
            scratch);

    check("K2 the scratch name is not production",
        scratch !== productionName);

    check("K3 the harness still refuses production outright",
        (() => {
            try {
                assertNotProduction("pool_platform");
                return false;
            } catch {
                return true;
            }
        })());

} finally {

    if (server) {
        await new Promise((resolve) => server.close(resolve));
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

process.exitCode = failed === 0 ? 0 : 1;
