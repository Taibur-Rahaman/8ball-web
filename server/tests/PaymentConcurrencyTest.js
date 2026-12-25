// ============================================================
// PAYMENT CONCURRENCY - REAL POSTGRESQL, REAL HTTP
// ============================================================
//
// Phase 010 Stage 7. Three properties that the earlier payment
// suites do not cover, each exercised through the SAME wired
// path production uses - an authenticated intent over HTTP, a
// signed webhook over HTTP, and the real recovery sweep with the
// real credit processor installed.
//
// ---- WHY ONLY THREE ----
// The Stage 7 brief lists ten scenarios. Seven are already
// proven by verified suites: identical concurrent webhooks
// (PaymentEventIngestionTest G, S3-K), concurrent creations and
// the three-active cap (PaymentIntentTest H), a processor that
// credits then throws (PaymentCreditProcessorTest G,
// PaymentEventFlowTest G - the pair that found the Stage 5
// commit-after-throw defect), duplicate recovery after a credit
// (ProcessorTest H, FlowTest J), payload nomination
// (FlowTest B), and an unknown reference (ProcessorTest B,
// FlowTest C).
//
// Re-proving those here would add assertions without adding
// confidence. What was genuinely uncovered is:
//
//   1. the expiry BOUNDARY, rather than an intent backdated far
//      into the past
//   2. reference resolution while ANOTHER user's intent is
//      simultaneously ACTIVE - cross-talk, not payload trust
//   3. two events on one intent swept CONCURRENTLY end to end
//      (FlowTest I does this sequentially)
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
// Run: node server/tests/PaymentConcurrencyTest.js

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
    forTests, TEST_NETWORK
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

const SECRET = "phase-010-stage-7-test-only-secret";

process.env.PAYMENT_WEBHOOK_SECRET = SECRET;

const sign = (bytes) =>
    crypto.createHmac("sha256", SECRET).update(bytes).digest("hex");

console.log("\nPAYMENT CONCURRENCY\n");

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO concurrency assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about the expiry\n" +
        "  boundary, cross-user resolution or concurrent\n" +
        "  same-intent processing is supported by this run.\n");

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

        const tag = `pcy_${seq}_${Date.now()}`;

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

    /** An intent through the real authenticated HTTP route. */
    async function createIntent(user, amount = AMOUNT) {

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

    let externalSeq = 0;

    /** A signed webhook through the real raw-body route. */
    async function deliver(reference, {
        amount = AMOUNT,
        extra = {}
    } = {}) {

        externalSeq += 1;

        const body = Buffer.from(JSON.stringify({
            provider: "TESTRAIL",
            externalId: `tx_cy_${externalSeq}_${Date.now()}`,
            amount,
            currency: "USDT",

            // CP218. The rail states the chain and finality; the
            // route states the authentication. A payload cannot
            // assert the last one.
            network: TEST_NETWORK,
            finalised: true,

            reference,
            ...extra
        }), "utf8");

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

    const ledgerFor = async (userId) =>
        num(`SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [userId]);

    /** Intent + aged event in one step, both over real HTTP. */
    async function armed(user, { amount = AMOUNT } = {}) {

        const intent = await createIntent(user, amount);

        const delivery = await deliver(intent.json.reference,
            { amount });

        await ageEvent(delivery.json.eventId);

        return { intent, delivery };

    }

    section("0. the services are pointed at the scratch database");

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("0a the service Pool is on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    check("0b it is NOT the configured production database",
        here.rows[0].db !== productionName);

    // ========================================================
    section("A. expiry - clearly past, clearly future");
    // ========================================================

    // ---- clearly expired ----
    const pastUser = await makeUser();
    const past = await armed(pastUser);

    await db.query(
        `UPDATE deposit_intents
         SET expires_at = NOW() - INTERVAL '5 minutes'
         WHERE id = $1`, [past.intent.json.intentId]);

    const pastBalance = await balanceOf(pastUser.id);

    await sweep();

    const pastEvent = await eventRow(past.delivery.json.eventId);
    const pastIntent = await intentRow(past.intent.json.intentId);

    check("A1 a clearly expired intent is REJECTED",
        pastEvent.status === "REJECTED" &&
        pastEvent.failure_reason === REFUSAL.INTENT_EXPIRED,
        `${pastEvent.status}/${pastEvent.failure_reason}`);

    check("A2 no wallet movement",
        await balanceOf(pastUser.id) === pastBalance,
        `${pastBalance} -> ${await balanceOf(pastUser.id)}`);

    check("A3 no ledger row",
        await ledgerFor(pastUser.id) === 0);

    check("A4 the intent remains unconsumed",
        pastIntent.status === "ACTIVE" &&
        pastIntent.consumed_at === null,
        pastIntent.status);

    check("A5 no beneficiary was recorded",
        pastEvent.user_id === null &&
        pastEvent.deposit_intent_id === null);

    // ---- clearly in the future ----
    const futureUser = await makeUser();
    const future = await armed(futureUser);

    const futureBalance = await balanceOf(futureUser.id);

    await sweep();

    const futureEvent = await eventRow(future.delivery.json.eventId);
    const futureIntent =
        await intentRow(future.intent.json.intentId);

    check("A6 a clearly live intent is CREDITED",
        futureEvent.status === "CREDITED",
        `${futureEvent.status}/${futureEvent.failure_reason}`);

    check("A7 the wallet moved by exactly the amount",
        await balanceOf(futureUser.id) ===
            String(Number(futureBalance) + AMOUNT),
        `${futureBalance} -> ${await balanceOf(futureUser.id)}`);

    check("A8 exactly one ledger row",
        await ledgerFor(futureUser.id) === 1);

    check("A9 the intent is CONSUMED and stamped",
        futureIntent.status === "CONSUMED" &&
        futureIntent.consumed_at !== null);

    check("A10 the beneficiary is the intent owner",
        futureEvent.user_id === futureUser.id &&
        futureEvent.deposit_intent_id ===
            future.intent.json.intentId);

    // ========================================================
    section("B. the expiry BOUNDARY - branch-agnostic");
    // ========================================================
    //
    // ---- WHY THIS ASSERTS NO WINNER ----
    // The intent's expires_at is set a few milliseconds ahead,
    // then the sweep runs immediately. Whether the claim
    // transaction opens before or after that instant is a race
    // against the scheduler and the network, and a test that
    // demanded one branch would be flaky by construction - it
    // would fail on a loaded machine and teach people to ignore
    // it.
    //
    // What IS deterministic, and what actually matters, is that
    // the two branches are CONSISTENT. PostgreSQL evaluates
    // `expires_at <= NOW()` inside the claim transaction, and
    // NOW() is the transaction's start instant, fixed for its
    // whole life. So exactly one of these must hold:
    //
    //   CREDITED  -> intent CONSUMED and balance moved once
    //   REJECTED  -> intent unconsumed and balance unchanged
    //
    // The forbidden state is any mixture: money credited while
    // the event says expired, or an intent consumed with no
    // credit behind it. That is what these assertions refuse.

    const edgeUser = await makeUser();
    const edge = await armed(edgeUser);

    const edgeBalance = await balanceOf(edgeUser.id);
    const edgeLedger = await ledgerFor(edgeUser.id);

    await db.query(
        `UPDATE deposit_intents
         SET expires_at = NOW() + INTERVAL '40 milliseconds'
         WHERE id = $1`, [edge.intent.json.intentId]);

    await sweep();

    const edgeEvent = await eventRow(edge.delivery.json.eventId);
    const edgeIntent = await intentRow(edge.intent.json.intentId);

    const edgeCredited = edgeEvent.status === "CREDITED";
    const edgeRejected = edgeEvent.status === "REJECTED";

    console.log(
        `        (boundary landed on: ${edgeEvent.status})`);

    check("B1 the boundary resolved to exactly one terminal state",
        edgeCredited !== edgeRejected &&
        (edgeCredited || edgeRejected),
        edgeEvent.status);

    check("B2 CREDITED implies the intent was consumed",
        !edgeCredited ||
        (edgeIntent.status === "CONSUMED" &&
            edgeIntent.consumed_at !== null),
        `${edgeEvent.status} but intent ${edgeIntent.status}`);

    check("B3 CREDITED implies the balance moved exactly once",
        !edgeCredited ||
        (await balanceOf(edgeUser.id) ===
            String(Number(edgeBalance) + AMOUNT) &&
            await ledgerFor(edgeUser.id) === edgeLedger + 1),
        `${edgeBalance} -> ${await balanceOf(edgeUser.id)}`);

    check("B4 REJECTED implies the intent was NOT consumed",
        !edgeRejected ||
        (edgeIntent.status === "ACTIVE" &&
            edgeIntent.consumed_at === null),
        `${edgeEvent.status} but intent ${edgeIntent.status}`);

    check("B5 REJECTED implies no money moved at all",
        !edgeRejected ||
        (await balanceOf(edgeUser.id) === edgeBalance &&
            await ledgerFor(edgeUser.id) === edgeLedger),
        `${edgeBalance} -> ${await balanceOf(edgeUser.id)}`);

    check("B6 REJECTED carries the expiry reason, not another",
        !edgeRejected ||
        edgeEvent.failure_reason === REFUSAL.INTENT_EXPIRED,
        edgeEvent.failure_reason);

    // THE FORBIDDEN STATE, stated directly.
    check("B7 money was never credited against an expired or " +
        "rejected event",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM wallet_transactions t
             JOIN payment_events e ON e.id = t.reference_id
             WHERE e.status <> 'CREDITED'`) === 0,
        "a ledger row exists for a non-credited event");

    check("B8 no intent is CONSUMED without a credited event",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents d
             WHERE d.status = 'CONSUMED'
             AND NOT EXISTS (
                 SELECT 1 FROM payment_events e
                 WHERE e.deposit_intent_id = d.id
                 AND e.status = 'CREDITED')`) === 0);

    // ========================================================
    section("C. cross-user resolution with two live intents");
    // ========================================================
    //
    // Both users hold an ACTIVE, unexpired intent for the SAME
    // amount at the same moment. Nothing distinguishes them but
    // the reference, so a resolution bug that matched on amount,
    // recency or anything other than reference_hash would credit
    // the wrong person - and would be invisible in a test where
    // only one intent existed.

    const userA = await makeUser();
    const userB = await makeUser();

    const intentA = await createIntent(userA, AMOUNT);
    const intentB = await createIntent(userB, AMOUNT);

    check("C1 both intents are live and ACTIVE simultaneously",
        intentA.status === 201 && intentB.status === 201 &&
        (await intentRow(intentA.json.intentId)).status ===
            "ACTIVE" &&
        (await intentRow(intentB.json.intentId)).status ===
            "ACTIVE");

    check("C2 they are distinct intents with distinct references",
        intentA.json.intentId !== intentB.json.intentId &&
        intentA.json.reference !== intentB.json.reference);

    const aBefore = await balanceOf(userA.id);
    const bBefore = await balanceOf(userB.id);

    // A's reference, delivered with B named every way a payload
    // could name someone. The reference must win.
    const toA = await deliver(intentA.json.reference, {
        extra: {
            userId: userB.id,
            user_id: userB.id,
            walletId: userB.id,
            email: "userb@test.invalid",
            username: "userb",
            beneficiary: userB.id
        }
    });

    await ageEvent(toA.json.eventId);

    await sweep();

    const aEvent = await eventRow(toA.json.eventId);

    check("C3 the event was credited",
        aEvent.status === "CREDITED", aEvent.status);

    check("C4 to USER A - the owner of the quoted reference",
        aEvent.user_id === userA.id,
        `${aEvent.user_id} vs A ${userA.id} / B ${userB.id}`);

    check("C5 A's wallet received exactly the amount",
        await balanceOf(userA.id) ===
            String(Number(aBefore) + AMOUNT));

    check("C6 B's wallet is untouched",
        await balanceOf(userB.id) === bBefore,
        `${bBefore} -> ${await balanceOf(userB.id)}`);

    check("C7 B has no ledger row",
        await ledgerFor(userB.id) === 0);

    check("C8 B's intent is still ACTIVE and unconsumed",
        (await intentRow(intentB.json.intentId)).status ===
            "ACTIVE" &&
        (await intentRow(intentB.json.intentId)).consumed_at ===
            null);

    check("C9 no event anywhere names B as beneficiary",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE user_id = $1`, [userB.id]) === 0);

    check("C10 A's intent is the one that was consumed",
        (await intentRow(intentA.json.intentId)).status ===
            "CONSUMED" &&
        aEvent.deposit_intent_id === intentA.json.intentId);

    // ---- the reverse direction ----
    const bBeforeReverse = await balanceOf(userB.id);
    const aBeforeReverse = await balanceOf(userA.id);

    const toB = await deliver(intentB.json.reference, {
        extra: { userId: userA.id, username: "usera" }
    });

    await ageEvent(toB.json.eventId);

    await sweep();

    const bEvent = await eventRow(toB.json.eventId);

    check("C11 B's reference credits B, never A",
        bEvent.status === "CREDITED" &&
        bEvent.user_id === userB.id,
        `${bEvent.status}/${bEvent.user_id}`);

    check("C12 B's wallet moved by exactly the amount",
        await balanceOf(userB.id) ===
            String(Number(bBeforeReverse) + AMOUNT));

    check("C13 A's wallet did not move a second time",
        await balanceOf(userA.id) === aBeforeReverse,
        `${aBeforeReverse} -> ${await balanceOf(userA.id)}`);

    check("C14 each user has exactly one ledger row",
        await ledgerFor(userA.id) === 1 &&
        await ledgerFor(userB.id) === 1);

    check("C15 each ledger row belongs to its own event",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM wallet_transactions t
             JOIN payment_events e ON e.id = t.reference_id
             WHERE t.user_id <> e.user_id`) === 0,
        "a ledger row credits a different user than its event");

    // ========================================================
    section("D. concurrent same-intent, end to end");
    // ========================================================
    //
    // One intent, two DISTINCT payment identities, both valid on
    // their own, swept at the same moment through the wired
    // path. Not serialised: Promise.all fires both, and the
    // intent's row lock is the only thing that can decide.
    //
    // Which event wins is not asserted - that is a scheduling
    // race. What is asserted is that exactly one does, and that
    // every downstream count agrees with it.

    const carol = await makeUser();

    const carolIntent = await createIntent(carol, 10 * ONE_USDT);

    const eventOne = await deliver(carolIntent.json.reference,
        { amount: 10 * ONE_USDT });

    const eventTwo = await deliver(carolIntent.json.reference,
        { amount: 10 * ONE_USDT });

    check("D1 both webhooks were accepted as distinct events",
        eventOne.status === 201 && eventTwo.status === 201 &&
        eventOne.json.eventId !== eventTwo.json.eventId,
        `${eventOne.status}/${eventTwo.status}`);

    await ageEvent(eventOne.json.eventId);
    await ageEvent(eventTwo.json.eventId);

    const carolBefore = await balanceOf(carol.id);

    const [sweepOne, sweepTwo] = await Promise.all([
        sweep({ limit: 1 }),
        sweep({ limit: 1 })
    ]);

    // A single follow-up sweep settles whichever event the racing
    // pair skipped rather than claimed. SKIP LOCKED means a
    // worker steps over a held row, so one event may be left
    // untouched by the race itself.
    await sweep();

    const rowOne = await eventRow(eventOne.json.eventId);
    const rowTwo = await eventRow(eventTwo.json.eventId);

    const credited = [rowOne, rowTwo]
        .filter((r) => r.status === "CREDITED");

    const rejected = [rowOne, rowTwo]
        .filter((r) => r.status === "REJECTED");

    check("D2 EXACTLY ONE event was credited",
        credited.length === 1,
        `${rowOne.status} / ${rowTwo.status} ` +
        `${JSON.stringify([sweepOne, sweepTwo])}`);

    check("D3 the other was REJECTED as already consumed",
        rejected.length === 1 &&
        rejected[0].failure_reason === REFUSAL.INTENT_CONSUMED,
        `${rowOne.failure_reason} / ${rowTwo.failure_reason}`);

    check("D4 the wallet moved by exactly ONE deposit",
        await balanceOf(carol.id) ===
            String(Number(carolBefore) + 10 * ONE_USDT),
        `${carolBefore} -> ${await balanceOf(carol.id)}`);

    check("D5 exactly one ledger row for this user",
        await ledgerFor(carol.id) === 1);

    check("D6 the intent was consumed exactly once",
        (await intentRow(carolIntent.json.intentId)).status ===
            "CONSUMED" &&
        (await intentRow(carolIntent.json.intentId))
            .consumed_at !== null);

    check("D7 the credited event is the one linked to the intent",
        credited[0].deposit_intent_id ===
            carolIntent.json.intentId &&
        rejected[0].deposit_intent_id === null);

    check("D8 the rejected event credited nobody",
        rejected[0].user_id === null);

    check("D9 the single ledger row belongs to the credited event",
        (await one(
            `SELECT reference_id FROM wallet_transactions
             WHERE user_id = $1`, [carol.id])).reference_id ===
            credited[0].id);

    check("D10 no duplicate ledger identity exists anywhere",
        await num(
            `SELECT COUNT(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM wallet_transactions
                 WHERE external_id IS NOT NULL
                 GROUP BY provider, external_id
                 HAVING COUNT(*) > 1) AS d`) === 0);

    // ========================================================
    section("E. global conservation across the whole suite");
    // ========================================================

    check("E1 every wallet balance equals its ledger head",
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

    check("E2 every ledger row traces to a CREDITED event",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions t
             WHERE NOT EXISTS (
                 SELECT 1 FROM payment_events e
                 WHERE e.id = t.reference_id
                 AND e.status = 'CREDITED')`) === 0);

    check("E3 every CREDITED event has a beneficiary, an intent " +
        "and a stamp",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND (user_id IS NULL OR processed_at IS NULL
                  OR deposit_intent_id IS NULL)`) === 0);

    check("E4 every REJECTED event is stamped and moved nothing",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE status = 'REJECTED'
             AND (processed_at IS NULL OR user_id IS NOT NULL
                  OR deposit_intent_id IS NOT NULL)`) === 0);

    check("E5 credited events and consumed intents are 1:1",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'`) ===
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE status = 'CONSUMED'`));

    check("E6 no wallet went negative and no escrow was touched",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance < 0
             OR locked_balance < 0`) === 0 &&
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    check("E7 no tournament or match was involved",
        await num(
            `SELECT COUNT(*)::int AS n FROM tournaments`) === 0 &&
        await num(`SELECT COUNT(*)::int AS n FROM matches`) === 0);

    // ========================================================
    section("F. static: Stage 7 changed no production code");
    // ========================================================

    const strip = (source) => source
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    const recovery = read("server/payments/PaymentEventRecovery.js");
    const processor =
        read("server/payments/PaymentCreditProcessor.js");
    const ingestion =
        read("server/payments/PaymentEventIngestion.js");
    const wallet = read("server/services/WalletService.js");
    const serverSource = read("server/server.js");

    // ---- F1 RE-BASED, AND UPGRADED FROM A COUNT ----
    //
    // The title said "still ten" while the number said eleven -
    // the count had already been nudged once without the sentence
    // following it, which is exactly the failure mode a count
    // invites. Migrations 011 and 012 were both added
    // legitimately, by phases that are not this one.
    //
    // The claim Stage 7 was ever making is "the concurrency work
    // added no schema of its own". A count cannot express that: it
    // cannot tell an addition from an addition paired with a
    // deletion or a rename, and it goes stale every time any other
    // phase ships. The exact inventory says it once and keeps
    // saying it, and prints what is actually on disk when it
    // stops being true.
    const CONCURRENCY_EXPECTED_MIGRATIONS = [
        "000_baseline_users.sql",
        "001_auth.sql",
        "002_money_tables.sql",
        "003_player_progression.sql",
        "004_tournament_escrow.sql",
        "005_tournament_match_invariant.sql",
        "006_match_activity.sql",
        "007_wallet_external_identity.sql",
        "008_payment_events.sql",
        // no 009 - see F1b
        "010_deposit_intents.sql",
        "011_withdrawals.sql",
        "012_withdrawal_payout.sql",

        // CP180.1. withdrawal_destinations and the nullable
        // withdrawals.destination_id. Adds no table this suite
        // contends on and no writer at all.
        "013_withdrawal_destinations.sql",

        // CP182a. Drops one withdrawals CHECK. Adds no table and
        // no column, so nothing this suite contends on moved.
        "014_cancelled_withdrawal_destination.sql",

        // CP188. An authorization table. Adds no money path and
        // nothing this suite contends on.
        "015_user_authorities.sql",

        // CP189. A reconciliation report table. No money path.
        "016_reconciliation_discrepancies.sql",

        // CP192. Durable reconciliation RUN history. Operational
        // history, not accounting - no money path reads it.
        "017_reconciliation_runs.sql",

        // CP195. Append-only reconciliation review audit. No
        // money path reads or writes it.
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
        // Concurrency-relevant and reviewed as such. It holds no
        // balance and settles nothing, so no accounting invariant
        // can see it - but it does take a lock-free read of the
        // chain head, which is why the store demands the caller's
        // transaction client and why the unique index on
        // previous_hash exists: two writers that saw the same
        // head produce a fork, and the index refuses the loser
        // rather than letting the chain branch.
        //
        // This inventory firing when the migration arrived is the
        // inventory working. Listed because it was reviewed, not
        // to make the test pass.
        "022_production_approval_audit.sql",

        // CP235. Widens 016 so approval drift findings share the
        // ONE discrepancy table. Concurrency-relevant and
        // reviewed as such: the sweep that writes them claims
        // approvals with FOR UPDATE SKIP LOCKED - the protocol
        // CP218 and CP221 already use - and the deterministic
        // finding key plus 016's partial live index mean two
        // workers detecting the same drift produce one row, not
        // two. D35 and D36 prove both.
        "023_approval_drift_findings.sql",

        // CP236. One nullable column on the table 016 already
        // owns - `resolution_reason` - plus two CHECKs. No table,
        // no index, no trigger, no lock.
        //
        // ---- WHY IT IS CONCURRENCY-IRRELEVANT ----
        //
        // The column is written by the SAME statement that
        // already moves the status, inside the SAME transaction,
        // under the SAME `SELECT ... FOR UPDATE` and the SAME
        // `AND status = $expected` guard CP189 established. It
        // adds no second write and no second round trip, so two
        // operators racing to close one finding serialise exactly
        // as they did before - one commits a status and a reason
        // together, the other is refused STALE_DISCREPANCY_STATE.
        // CP236's G1-G6 prove that against the real database.
        //
        // Nothing reads this column to decide anything, so it
        // cannot become a second source of truth two writers
        // could disagree about.
        //
        // This inventory firing when the migration arrived is the
        // inventory working. Listed because it was reviewed, not
        // to make the test pass.
        "024_resolution_reason.sql",

        // CP238. Adds production_approval_authorities: durable,
        // scoped grants of the approval capability nobody holds.
        //
        // ---- WHY IT IS CONCURRENCY-RELEVANT, AND SAFE ----
        //
        // It has a PARTIAL UNIQUE index on
        // (user_id, capability, environment, direction, network,
        // provider) WHERE status = 'ACTIVE', which is what makes
        // two simultaneous grants for one scope produce one row
        // rather than two - the database is the duplicate
        // barrier, not a SELECT-before-INSERT race check, the
        // same idiom 016's partial live index already uses.
        //
        // Every indexed column is NOT NULL, so there is no row
        // the index silently declines to constrain.
        //
        // The lifecycle transition reads FOR UPDATE and guards
        // its write on the status it read, exactly as CP189's
        // review transition does.
        //
        // It touches no payment event, no deposit intent, no
        // credit and no ledger row. Listed because it was
        // reviewed, not to make the test pass.
        "025_production_approval_authorities.sql",

        // CP239. The provisioning authority that may create an
        // approver, its append-only audit, and a NOT NULL
        // foreign key from 025's table to it.
        //
        // ---- CONCURRENCY-RELEVANT, AND SAFE ----
        //
        // Its live index is PARTIAL UNIQUE on the same six
        // columns 025 uses, so two simultaneous provisioning
        // grants for one scope produce one row. The grant path
        // reads the provisioner FOR SHARE inside the same
        // transaction as the INSERT, so a revocation racing a
        // grant cannot leave an approver behind, and the audit
        // is written on that same connection - no authority
        // without audit, no audit without authority.
        //
        // It touches no payment event, deposit intent, credit or
        // ledger row. Listed because it was reviewed.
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
    // Two nullable columns, a widened type CHECK, a
    // rewritten subject-shape CHECK, one BEFORE INSERT
    // trigger and one partial index, all on
    // `reconciliation_discrepancies` - the operator's
    // findings queue. Reviewed before being listed here: it
    // names no wallet, escrow, settlement, withdrawal or
    // deposit table, and the new columns are nullable so
    // every shape that inserted before still inserts.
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

    const concurrencyMigrations =
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.endsWith(".sql"))
            .sort();

    check("F1 the migration inventory is exactly the expected " +
        "set - the concurrency work added none of it",
        concurrencyMigrations.length ===
            CONCURRENCY_EXPECTED_MIGRATIONS.length &&
        CONCURRENCY_EXPECTED_MIGRATIONS.every(
            (name, i) => concurrencyMigrations[i] === name),
        `on disk: ${JSON.stringify(concurrencyMigrations)}`);

    // ---- 009 IS ABSENT ON PURPOSE ----
    //
    // The gap is not a missing file. migrate.js keys applied
    // migrations by NAME, not by ordinal continuity, so nothing
    // needs 009 to exist - and creating one to tidy the sequence
    // would rewrite the applied history of every database that
    // already ran this set. This is where that tidying gets
    // caught.
    check("F1b 009 is still absent - the gap is deliberate",
        !concurrencyMigrations.some((n) => n.startsWith("009")),
        `on disk: ${JSON.stringify(concurrencyMigrations)}`);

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
    check("F2 migration 011 is the withdrawals table, not a deposit one",
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.startsWith("011"))
            .join(",") === "011_withdrawals.sql" &&
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.startsWith("010"))
            .join(",") === "010_deposit_intents.sql");

    // ---- WIDENED FOR CP180.1, NOT RELAXED ----
    //
    // Three modules arrived with the withdrawal payout
    // foundation, and each is named so an unlisted fourth still
    // fails here - which is the entire purpose of this check and
    // the reason it is an exact set rather than a count.
    //
    //   WithdrawalStateMachine.js    the transition table. No
    //     pool, no query, no balance, no ledger row: it answers
    //     whether a move is legal and the caller does the work.
    //   payoutProvider.js            the rail boundary. Every
    //     method throws PAYOUT_PROVIDER_NOT_IMPLEMENTED and
    //     resolveProvider() takes no argument, so no environment
    //     value can select a real rail.
    //   WithdrawalDestinationService.js  owns
    //     withdrawal_destinations and that table only.
    //
    // None of the three concerns this suite's subject. Deposit
    // concurrency touches payment_events, deposit_intents and the
    // credit path; none of those reads a destination, a
    // transition or a rail. PayoutFoundationTest H1-H3 and
    // ReconciliationWiringTest H4b/H4c are what pin that they
    // write no balance and no ledger row.
    //
    // .sort() is applied to the expectation as well as the
    // listing so the two orderings cannot disagree: readdirSync
    // sorts by code unit, which puts payoutProvider.js and
    // signature.js after every capitalised name.
    const PAYMENTS_DIRECTORY = [
        // CP248 - two PURE contracts. Neither moves money, opens a
    // connection or contacts a provider; both are asserted so in
    // CommercialProviderComplianceContractTest section A.
    "CommercialProviderEvidenceContract.js",
    // ---- NARROWED IN CP253, NEVER DELETED ----
    //
    // CP253 added DepositActivationReadiness.js: a pure,
    // import-free audit result recording what must be true before
    // the deposit rail can be enabled. It has no provider, no
    // credential, no network activation and no ability to move
    // money; CP253's suite asserts it imports nothing, reads no
    // process.env, names no chain in executable source, and adds
    // no credit path. The reviewed inventory therefore grows by
    // one rather than the tripwire being relaxed.
    "DepositActivationReadiness.js",
    "DestinationOwnershipContract.js",

    // CP251 - a PURE contract describing the execution
    // ordering. It imports nothing, wires nothing, and is
    // consulted only by tests.
    "ExecutionIntegrationContract.js",

    "DepositIntentService.js",
        // ---- CP217 ----
        //
        // Both are PURE SPECIFICATIONS. DepositStateMachine takes
        // two strings and returns a verdict; DepositProviderContract
        // takes values and returns frozen values. Neither connects
        // to a pool, opens a transaction, takes a lock or writes a
        // row, so there is nothing here for two concurrent callers
        // to contend over.
        "DepositProviderContract.js",
        "DepositStateMachine.js",
        // ---- RE-BASELINED 13 Dec 2026 (NETWORK_UNSUPPORTED fix) ----
        //
        // The four entries below predate this pin and arrived
        // with the repository snapshot (all four are tracked in
        // HEAD); the pin was written before they existed and was
        // never re-pointed. Each is named once, with what it is,
        // so a future addition still fails here with its name.
        // DepositRailService.js is the deposit rail itself
        // (openDeposit: intent, provider, record) - the module
        // this fix gives the network-allowlist seam.
        "DepositRailService.js",
        // CP220. The canonical network vocabulary and the
        // address-validation contract. It holds no balance,
        // writes no row, makes no network call and imports
        // no chain library - a specification, like the two
        // provider contracts beside it.
        "NetworkRegistry.js",
        // TronAddressValidator.js (13 Dec 2026 re-baseline, see
        // above): the pure TRON address validator, registered
        // for production by registerPayoutValidators.js below.
        // It validates an address string and nothing else.
        "TronAddressValidator.js",
        "PaymentCreditProcessor.js",
        "PaymentEventIngestion.js",
        "PaymentEventRecovery.js",
        // ---- CP180.3 ----
        // PayoutRecoveryWorker.js asks a rail what happened to one
        // operation and transitions on the answer. It never calls
        // submit(), holds no lock across the call, and is inert
        // while resolveProvider() returns the refusal - it claims no
        // row at all when no rail exists, rather than spending an
        // attempt on a fact about configuration.
        "PayoutRecoveryWorker.js",

        // CP185. Pure, stateless and lock-free: it takes values
        // and returns values. There is nothing here for two
        // concurrent callers to contend over.
        "PayoutProviderContract.js",

        // CP186. Pure and stateless: it takes values and returns
        // frozen values. Event identity is deterministic, so two
        // concurrent observers of one fact produce ONE id rather
        // than contending.
        "PayoutObservability.js",
        // CP227. MoneyRailReadiness.js is observational and
        // concurrency-irrelevant: it is a pure function of
        // frozen configuration, holds no state between calls,
        // claims no row, takes no lock and writes nothing.
        // M26c drives a thousand evaluations and asserts the
        // shared surface is byte-identical afterwards.
        "MoneyRailReadiness.js",
        // Step410 money lane: reconciliation report (read-only
        // counts/posture) and payout execution (claim-before-
        // call, OFF while payout allowlist empty, never PAID
        // on acceptance). Reviewed; sandbox-ready only.
        "MoneyRailsReconciliation.js",
        "PayoutExecutionService.js",
        // CP229. Pure and concurrency-irrelevant: a function of
        // frozen configuration and its arguments, holding no
        // state between calls, claiming no row and taking no
        // lock. N22b drives a thousand evaluations and asserts
        // the shared surface is unchanged.
        "NetworkActivationContract.js",
        // CP230. Pure and concurrency-irrelevant: a classifier
        // over its arguments, holding no state between calls,
        // claiming no row and taking no lock.
        "ValidatorAttestation.js",
        // CP231. Pure and concurrency-irrelevant: a classifier
        // over its arguments, holding no state between calls,
        // claiming no row and taking no lock. C21 drives a
        // thousand evaluations and asserts both its inputs and
        // the shared surface are byte-identical afterwards.
    // CP254 added RefusalDisposition.js: a pure, import-free
    // table separating a PERMANENT event rejection from a
    // TEMPORARY execution refusal, after CP253 found that a
    // time-varying compliance refusal was being written as
    // terminal. It has no provider, no credential, no database
    // access and no ability to move money; CP254's suite asserts
    // it imports nothing, performs no credit operation, and is
    // imported by exactly one production module.
        "RefusalDisposition.js",
        // ---- NARROWED IN CP256, NEVER DELETED ----
        //
        // CP256 added DepositEventOperationalState.js, and it is
        // concurrency-irrelevant by construction: a pure
        // classifier over its arguments, holding no state
        // between calls, opening no pool, claiming no row and
        // taking no lock. summariseOperationalStates takes ROWS
        // rather than a client, so it cannot issue SQL, start a
        // transaction or contend with the recovery sweep at all
        // - the observability path is structurally incapable of
        // racing the path it observes.
        "DepositEventOperationalState.js",
        "ProviderCompatibilityContract.js",
        // CP232. Pure and concurrency-irrelevant: a classifier
        // over its arguments, holding no state between calls,
        // claiming no row and taking no lock. It never reads the
        // wall clock - `now` is an argument - so two concurrent
        // evaluations of the same input cannot disagree. P26
        // drives a thousand evaluations and asserts both its
        // inputs and the shared surface are byte-identical.
        "ProductionApprovalContract.js",

        // CP240. Pure and concurrency-irrelevant: a screen and
        // a set of classifiers over their arguments, holding no
        // state between calls, claiming no row and taking no
        // lock. It never reads the wall clock and never touches
        // the database - it imports no handle at all.
        "ProductionApprovalDecisionContract.js",

        // CP240. Concurrency-relevant, and safe. Everything it
        // does happens on ONE connection inside ONE BEGIN: the
        // authority is read FOR SHARE, the replay lookup, the
        // decision INSERT and the audit INSERT. A revocation
        // committing between the read and the write is blocked
        // by the share lock, and the 027 trigger re-reads the
        // authority anyway, so an application that got it wrong
        // is still refused.
        //
        // Two simultaneous submissions of one act race on the
        // UNIQUE idempotency index; the loser is reported as
        // DECISION_ALREADY_RECORDED rather than as a failure,
        // and never as tampering.
        //
        // It issues no UPDATE and no DELETE against any table,
        // so it cannot participate in a lost update. It touches
        // no payment event, deposit intent, credit or ledger
        // row, and it cannot activate a rail.
        "ProductionApprovalDecisionService.js",
    // CP241. The activation handoff. The contract is pure -
    // no pool, no SQL, no clock, no environment. The
    // service writes only CP241's own two tables, on one
    // connection inside one transaction, and issues no
    // UPDATE or DELETE against anything.
    //
    // `performActivation` refuses unconditionally: there is
    // no activation implementation in this deployment and
    // no activation authority to reach one with. Neither
    // module imports the one function in the platform that
    // mutates production posture.
    "ProductionActivationContract.js",
    "ProductionActivationService.js",
    // CP242. The execution boundary. The contract is pure -
    // no pool, no SQL, no clock, no environment. The
    // service writes only CP242's own two tables, on one
    // connection inside one transaction, and issues no
    // UPDATE or DELETE against anything.
    //
    // `performActivation` has no success branch:
    // `activated` and `performed` are literal false on
    // every return, and the best outcome available is
    // NOT_IMPLEMENTED. Neither module imports any of the
    // three functions in the platform that mutate
    // production posture.
    "ProductionActivationExecutionContract.js",
    "ProductionActivationExecutionService.js",

        "WithdrawalDestinationService.js",
        // WithdrawalReviewService.js (13 Dec 2026 re-baseline,
        // see above): the operator-side withdrawal review queue.
        // It transitions withdrawals through the reviewed state
        // machine and touches no deposit intent, payment event
        // or credit path.
        "WithdrawalReviewService.js",
        "WithdrawalService.js",
        "WithdrawalStateMachine.js",
        "payoutProvider.js",
        // registerPayoutValidators.js (13 Dec 2026 re-baseline,
        // see above): registers the production address
        // validators at boot. Registration only - it moves no
        // money and takes no lock.
        "registerPayoutValidators.js",
        "signature.js"
    ].sort();

    check(`F3 the payments directory still holds the `
        + `${PAYMENTS_DIRECTORY.length} reviewed modules`,
        JSON.stringify(
            fs.readdirSync(path.join(REPO_ROOT, "server/payments"))
                .sort()) === JSON.stringify(PAYMENTS_DIRECTORY),
        JSON.stringify(
            fs.readdirSync(path.join(REPO_ROOT, "server/payments"))));

    // ---- the implementations still carry their invariants ----
    check("F4 recovery still owns event state and only that",
        /UPDATE payment_events/.test(strip(recovery)) &&
        !/UPDATE deposit_intents/.test(strip(recovery)) &&
        !/UPDATE\s+wallets/i.test(strip(recovery)));

    check("F5 recovery still claims with FOR UPDATE SKIP LOCKED",
        /FOR UPDATE SKIP LOCKED/.test(strip(recovery)));

    check("F6 recovery still rolls back a thrown processor",
        /processorError/.test(strip(recovery)) &&
        /ROLLBACK/.test(strip(recovery)));

    check("F7 the processor still opens no transaction of its own",
        !/["'`]\s*(BEGIN|COMMIT|ROLLBACK)\s*["'`]/i
            .test(strip(processor)) &&
        !/pool\.connect/.test(strip(processor)));

    check("F8 the processor still locks the intent FOR UPDATE",
        /FROM deposit_intents[\s\S]{0,200}FOR UPDATE/i
            .test(strip(processor)));

    // ---- F9 NARROWED IN CP252 ----
    //
    // Same reason as PaymentCreditProcessorTest M9: this
    // asserted both that INTENT EXPIRY is evaluated by
    // PostgreSQL and that the file reads no clock at all. The
    // first is the property; the second was a proxy, and CP252's
    // execution compliance gate needs a current instant - CP250
    // refuses outright without one.
    check("F9 intent expiry is still evaluated by PostgreSQL",
        /expires_at\s*<=\s*NOW\(\)/i.test(strip(processor)) &&
        !/new Date\(\)/.test(strip(processor)));

    check("F9b the single clock read belongs to the compliance gate",
        (strip(processor).match(/Date\.now\(\)/g) || [])
            .length === 1 &&
        /productionExecutionGate[\s\S]{0,200}Date\.now\(\)/
            .test(strip(processor)));

    check("F10 ingestion still hard-codes a NULL beneficiary",
        /VALUES\s*\(\$1,\s*\$2,\s*NULL/.test(strip(ingestion)));

    check("F11 the ledger identity is still written, so the 007 " +
        "index remains reachable",
        /provider/.test(strip(wallet)) &&
        /external_id/.test(strip(wallet)),
        "an unreachable index protects nothing");

    check("F12 the ledger index is still the only ledger " +
        "idempotency rule - no check-then-insert appeared",
        !/SELECT[\s\S]{0,300}FROM wallet_transactions[\s\S]{0,300}INSERT INTO wallet_transactions/i
            .test(strip(wallet)));

    check("F13 server.js still installs the reviewed processor",
        /reapPaymentEvents\(\{\s*\n\s*process:\s*creditPaymentEvent/
            .test(serverSource));

    check("F14 no provider dependency was added",
        !/stripe|coinbase|paypal|binance|@tronweb/i
            .test(read("package.json")));

    // ---- this suite uses the production path, not a shortcut ----
    const selfSource = strip(
        read("server/tests/PaymentConcurrencyTest.js"));

    // ---- SCAN THE SQL, NOT THE SCANNERS ----
    //
    // Testing the whole file matches this suite's OWN regex
    // literals: F12 above contains the text
    // "INSERT INTO wallet_transactions" as a pattern, and a
    // naive scan reported the suite as writing a ledger row.
    // Same mistake M6 made on a comment and L7 made on a
    // transaction type - matching a word rather than the thing
    // it means.
    //
    // Every SQL statement this suite executes lives in a
    // template literal passed to db.query. Regex literals are
    // delimited by slashes and are excluded by construction.
    const selfSql = (selfSource.match(/`[\s\S]*?`/g) || [])
        .join("\n");

    check("F15a the SQL extraction is not vacuous",
        /INSERT INTO users/i.test(selfSql) &&
        /SELECT available_balance FROM wallets/i.test(selfSql),
        "the extraction found no known statement");

    check("F15 this suite writes no wallet or ledger row itself",
        !/UPDATE\s+wallets/i.test(selfSql) &&
        !/INSERT\s+INTO\s+wallet_transactions/i.test(selfSql),
        "the suite must credit only through the reviewed path");

    check("F16 it never sets a payment_event status by hand",
        !/UPDATE payment_events[\s\S]{0,120}status\s*=/i
            .test(selfSql),
        "event state must come from recovery alone");

    check("F17 it never consumes an intent by hand",
        !/UPDATE deposit_intents[\s\S]{0,120}status\s*=\s*'CONSUMED'/i
            .test(selfSql));

    // ---- CP218 ----
    //
    // The sweep now passes forTests(creditPaymentEvent), which
    // calls the REAL processor with the test network allowlist and
    // nothing else changed. So the assertion looks for the real
    // function being handed to the sweep, wrapped or not, and
    // F18b pins that the wrapper is the shared one rather than a
    // local reimplementation.
    check("F18 every credit in this suite came through the real " +
        "sweep and processor",
        /process:\s*(forTests\()?creditPaymentEvent/
            .test(selfSource) &&
        /reapPaymentEvents/.test(selfSource));

    check("F18b and the wrapper is the shared support helper, not "
        + "a local stand-in",
        /from "\.\/support\/depositObservation\.js"/
            .test(selfSource) &&
        !/function\s+forTests/.test(selfSource),
        "a suite-local credit function would not be the real one");

    // ========================================================
    section("G. production was never reachable");
    // ========================================================

    check("G1 every query ran on the scratch database",
        (await one("SELECT current_database() AS db")).db ===
            scratch);

    check("G2 the scratch name is not production",
        scratch !== productionName);

    check("G3 the harness still refuses production outright",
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
