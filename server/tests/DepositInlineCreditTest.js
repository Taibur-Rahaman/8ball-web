// ============================================================
// DEPOSIT INLINE CREDIT + IPN CALLBACK + BINDING (Step 369)
// ============================================================
//
//   1. The NOWPayments IPN callback URL is the signed webhook
//      route, /api/payments/webhook - not /api/payments, which
//      is a mount prefix with no POST handler, so every IPN
//      sent there was lost.
//   2. A finalised ingest attempts the claim/credit inline,
//      through the same claim the recovery reaper uses (targeted
//      selector, no grace); the reaper stays the backstop.
//   3. Credit reads and enforces the intent's provider /
//      provider_payment_id / network binding, and binds an
//      unbound intent at credit when that is safe.
//
// No database: the claim and the credit processor are driven
// against recording fake clients, so the SQL shape, the
// transaction discipline and the refusal reasons are asserted
// exactly. Real-PostgreSQL coverage of the same paths lives in
// PaymentCreditProcessorTest / PaymentEventRecoveryTest /
// PaymentEventFlowTest.
//
// Money posture: the deposit network allowlist must still be
// EMPTY. Nothing here enables deposits.
//
// Run: node server/tests/DepositInlineCreditTest.js

import "./support/severApplicationDatabase.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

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

console.log("\nDEPOSIT INLINE CREDIT (Step 369)\n");

const {
    ipnCallbackUrl, createPayment, CREATE_OUTCOME
} = await import("../providers/nowpayments/client.js");

const { SUPPORTED_DEPOSIT_NETWORKS } =
    await import("../config/deposits.js");

const {
    attemptPaymentEventCredit, OUTCOME
} = await import("../payments/PaymentEventRecovery.js");

const { creditPaymentEvent, REFUSAL } =
    await import("../payments/PaymentCreditProcessor.js");

const { TEST_NETWORKS, permittingCompliance } =
    await import("./support/depositObservation.js");

// ============================================================
section("A. IPN callback URL");
// ============================================================

check("A1 callback is origin + /api/payments/webhook",
    ipnCallbackUrl({
        PUBLIC_API_ORIGIN: "https://play.example.com"
    }) === "https://play.example.com/api/payments/webhook");

check("A2 trailing slashes on the origin do not double",
    ipnCallbackUrl({
        PUBLIC_API_ORIGIN: "https://play.example.com///"
    }) === "https://play.example.com/api/payments/webhook");

check("A3 unset origin sends no callback (dashboard default)",
    ipnCallbackUrl({}) === null &&
    ipnCallbackUrl({ PUBLIC_API_ORIGIN: "  " }) === null);

{
    let sentBody = null;

    const created = await createPayment(
        {
            network: "USDT_TRON",
            amountUnits: 10_000_000,
            orderId: "order-ref-1"
        },
        {
            env: {
                NOWPAYMENTS_API_KEY: "test-key-not-a-secret",
                PUBLIC_API_ORIGIN: "https://play.example.com/"
            },
            networks: ["USDT_TRON"],
            fetchImpl: async (url, options) => {
                sentBody = JSON.parse(options.body);
                return {
                    status: 200,
                    json: async () => ({
                        payment_id: 424242,
                        pay_address: "TTestAddress",
                        pay_amount: "10"
                    })
                };
            }
        });

    check("A4 createPayment sends the webhook callback URL",
        created.outcome === CREATE_OUTCOME.CREATED &&
        sentBody.ipn_callback_url ===
            "https://play.example.com/api/payments/webhook",
        JSON.stringify(sentBody));
}

check("A5 money OFF: deposit network allowlist is still empty",
    Array.isArray(SUPPORTED_DEPOSIT_NETWORKS) &&
    SUPPORTED_DEPOSIT_NETWORKS.length === 0);

check("A6 operator docs name the same callback route",
    read(".env.example").includes(
        "appending /api/payments/webhook") &&
    !read(".env.example").includes(
        "/api/payments/gateway/webhook/nowpayments") &&
    read("docs/payments-nowpayments.md").includes(
        "/api/payments/webhook"));

// ============================================================
section("B. inline claim (same claim as the reaper, no grace)");
// ============================================================

function fakeClaimDb(eventRow) {

    const queries = [];

    const client = {
        queries,
        release() {},
        async query(sql, params) {
            const text = String(sql);
            queries.push({ text, params });
            if (/SELECT \*\s+FROM payment_events/.test(text)) {
                return {
                    rows: eventRow ? [eventRow] : [],
                    rowCount: eventRow ? 1 : 0
                };
            }
            return { rows: [], rowCount: 1 };
        }
    };

    return { client, db: { connect: async () => client } };

}

const EVENT_ID = "11111111-1111-4111-8111-111111111111";

{
    const { client, db } = fakeClaimDb({
        id: EVENT_ID, status: "RECEIVED", finalised: true
    });

    let processed = null;

    const attempt = await attemptPaymentEventCredit(EVENT_ID, {
        db,
        process: async (event) => {
            processed = event;
            return {
                outcome: OUTCOME.CREDIT,
                userId: "user-1",
                depositIntentId: "intent-1"
            };
        }
    });

    const claim = client.queries.find((q) =>
        /SELECT \*\s+FROM payment_events/.test(q.text));

    check("B1 targeted claim by id, retryable, SKIP LOCKED",
        claim &&
        /WHERE id = \$1::uuid/.test(claim.text) &&
        /status = ANY/.test(claim.text) &&
        /attempt_count </.test(claim.text) &&
        /FOR UPDATE SKIP LOCKED/.test(claim.text) &&
        claim.params[0] === EVENT_ID);

    check("B2 inline claim has NO grace wait",
        claim && !/received_at/.test(claim.text));

    check("B3 processor ran on the claimed event, CREDITED written",
        processed?.id === EVENT_ID &&
        attempt.claimed === true &&
        attempt.outcome === OUTCOME.CREDIT &&
        client.queries.some((q) =>
            /SET status = 'CREDITED'/.test(q.text)) &&
        client.queries.some((q) => q.text === "COMMIT"));
}

{
    // Terminal / locked / absent: the selector returns nothing.
    const { db } = fakeClaimDb(null);
    let calls = 0;

    const attempt = await attemptPaymentEventCredit(EVENT_ID, {
        db,
        process: async () => {
            calls += 1;
            return { outcome: OUTCOME.CREDIT, userId: "u" };
        }
    });

    check("B4 unclaimable row is a safe DEFER no-op",
        attempt.claimed === false &&
        attempt.outcome === OUTCOME.DEFER &&
        calls === 0);
}

{
    const { client, db } = fakeClaimDb({
        id: EVENT_ID, status: "RECEIVED", finalised: true
    });

    const attempt = await attemptPaymentEventCredit(EVENT_ID, {
        db,
        process: async () => {
            throw new Error("processor exploded");
        }
    });

    check("B5 processor throw records FAILED for the reaper",
        attempt.claimed === true &&
        attempt.outcome === OUTCOME.FAIL &&
        client.queries.some((q) =>
            /ROLLBACK TO SAVEPOINT processor_work/.test(q.text)) &&
        client.queries.some((q) =>
            /SET status = 'FAILED'/.test(q.text)));
}

check("B6 no processor / no id never claims",
    (await attemptPaymentEventCredit(EVENT_ID, {})).claimed ===
        false &&
    (await attemptPaymentEventCredit("", {
        process: async () => ({})
    })).claimed === false);

// ============================================================
section("C. provider payment / network binding at credit");
// ============================================================

const AMOUNT = 10_000_000;

function fakeCreditClient({ intent, heldElsewhere = [] }) {

    const queries = [];

    return {
        queries,
        async query(sql, params) {
            const text = String(sql);
            queries.push({ text, params });
            if (/FROM deposit_intents\s+WHERE reference_hash/
                .test(text)) {
                return { rows: [intent], rowCount: 1 };
            }
            if (/FROM deposit_intents\s+WHERE provider =/
                .test(text)) {
                return {
                    rows: heldElsewhere,
                    rowCount: heldElsewhere.length
                };
            }
            return { rows: [], rowCount: 1 };
        }
    };

}

function makeIntent(over = {}) {

    return {
        id: "intent-1",
        user_id: "user-1",
        status: "ACTIVE",
        currency: "USDT",
        amount: AMOUNT,
        provider: null,
        provider_payment_id: null,
        network: null,
        expires_at: new Date(Date.now() + 60_000),
        is_expired: false,
        ...over
    };

}

const EVENT = {
    id: EVENT_ID,
    provider: "NOWPAYMENTS",
    external_id: "pay-123",
    provider_event_id: "pay-123:finished",
    currency: "USDT",
    network: "TESTNET",
    amount: AMOUNT,
    reference: "the-reference",
    finalised: true,
    signature_verified: true
};

async function runCredit({ intent, heldElsewhere } = {}) {

    const client = fakeCreditClient({ intent, heldElsewhere });
    const credits = [];

    const result = await creditPaymentEvent(EVENT, client, {
        networks: TEST_NETWORKS,
        compliance: permittingCompliance(),
        wallet: {
            credit: async (...args) => {
                credits.push(args);
            }
        },
        depositWindowReward: async () => ({ granted: false })
    });

    return { result, client, credits };

}

{
    const { result, client, credits } =
        await runCredit({ intent: makeIntent() });

    const bind = client.queries.find((q) =>
        /SET provider = COALESCE/.test(q.text));

    check("C1 unbound intent credits and binds at credit",
        result.outcome === OUTCOME.CREDIT &&
        credits.length === 1 &&
        bind &&
        JSON.stringify(bind.params) === JSON.stringify([
            "intent-1", "NOWPAYMENTS", "pay-123", "TESTNET"
        ]),
        JSON.stringify({ result, bind: bind?.params }));

    const bindAt = client.queries.indexOf(bind);
    const consumeAt = client.queries.findIndex((q) =>
        /SET status = 'CONSUMED'/.test(q.text));

    check("C2 bind lands inside the credit transaction, " +
        "before consumption",
        bindAt >= 0 && consumeAt > bindAt);
}

{
    const { result, credits } = await runCredit({
        intent: makeIntent({
            provider: "NOWPAYMENTS",
            provider_payment_id: "pay-OTHER",
            network: "TESTNET"
        })
    });

    check("C3 bound to a different payment: terminal refusal, " +
        "no money",
        result.outcome === OUTCOME.REJECT &&
        result.reason ===
            REFUSAL.OBSERVATION_INTENT_MISMATCH +
                ":PROVIDER_PAYMENT_MISMATCH" &&
        credits.length === 0,
        JSON.stringify(result));
}

{
    const { result, credits } = await runCredit({
        intent: makeIntent({
            provider: "NOWPAYMENTS",
            provider_payment_id: "pay-123",
            network: "OTHERNET"
        })
    });

    check("C4 bound network disagreement refuses (network is " +
        "actually read now)",
        result.outcome === OUTCOME.REJECT &&
        /NETWORK_MISMATCH/.test(result.reason) &&
        credits.length === 0,
        JSON.stringify(result));
}

{
    const { result, credits } = await runCredit({
        intent: makeIntent({ provider: "OTHERPROVIDER" })
    });

    check("C5 bound provider disagreement refuses",
        result.outcome === OUTCOME.REJECT &&
        result.reason ===
            REFUSAL.OBSERVATION_INTENT_MISMATCH +
                ":PROVIDER_MISMATCH" &&
        credits.length === 0,
        JSON.stringify(result));
}

{
    const { result, credits } = await runCredit({
        intent: makeIntent(),
        heldElsewhere: [{ id: "intent-2" }]
    });

    check("C6 payment already bound to another intent is " +
        "never stolen",
        result.outcome === OUTCOME.REJECT &&
        result.reason ===
            REFUSAL.OBSERVATION_INTENT_MISMATCH +
                ":PROVIDER_PAYMENT_BOUND_ELSEWHERE" &&
        credits.length === 0,
        JSON.stringify(result));
}

{
    const { result, credits } = await runCredit({
        intent: makeIntent({
            provider: "NOWPAYMENTS",
            provider_payment_id: "pay-123",
            network: "TESTNET"
        })
    });

    check("C7 correctly bound intent still credits",
        result.outcome === OUTCOME.CREDIT &&
        credits.length === 1,
        JSON.stringify(result));
}

// ============================================================
section("D. route + server wiring");
// ============================================================

{
    const route = read("server/routes/payments.routes.js");
    const server = read("server/server.js");

    check("D1 route triggers only on finalised ingest, via " +
        "injected callback",
        /envelope\.finalised === true/.test(route) &&
        /onFinalisedIngest\(result\)/.test(route) &&
        /createPaymentsRouter/.test(route));

    const routeImports = route.split("\n")
        .filter((line) => /^import\b/.test(line) ||
            /from\s+"/.test(line))
        .join("\n");

    check("D2 route still imports no money code itself",
        !/WalletService|PaymentCreditProcessor|creditPaymentEvent/
            .test(routeImports),
        routeImports);

    check("D3 server injects the reaper's claim/credit pair",
        /createPaymentsRouter\(\{\s*onFinalisedIngest:/.test(
            server) &&
        /attemptPaymentEventCredit\(result\.eventId, \{\s*process: creditPaymentEvent/
            .test(server) &&
        /reapPaymentEvents\(\{\s*process: creditPaymentEvent/
            .test(server));

    check("D4 inline failure is logged, webhook still " +
        "acknowledges (reaper backstop)",
        /inline credit attempt failed/.test(route) &&
        /recovery sweep will retry/.test(route));
}

console.log(
    `\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
