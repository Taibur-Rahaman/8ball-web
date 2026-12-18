// ============================================================
// GATEWAY DEMO TOPUP - Wave24-C
// ============================================================
//
// Sir, 2026-12-17: demo gateway, locally topup + every check,
// built so NOWPayments is a small change later.
//
//   A. config switch: off by default, demo needs BOTH flags in
//      every environment (production included), typos close it
//   B. interface: both gateways implement PaymentGateway;
//      only "finished" credits (confirmed does not - CP388)
//   C. NOWPayments stub: create refuses while the real allowlist
//      is empty; IPN verify (HMAC-SHA512 sorted JSON) and parse
//      are real and driven with dummy secrets
//   D. E2E on a disposable scratch database, over real HTTP:
//      create -> confirm -> credited once -> repeat webhook /
//      repeat confirm = duplicate, no double credit;
//      failed / expired = no credit; idempotent create replay;
//      bad signature = 401, no credit; allowlist stays empty
//
// Skip is not pass: with no disposable database the DB section
// does not run and this exits 2 (PARTIAL) after the pure checks.
//
// Run: node server/tests/GatewayDemoTopupTest.js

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
import { describeGatewayPosture }
    from "../config/gateway.js";
import { SUPPORTED_DEPOSIT_NETWORKS }
    from "../config/deposits.js";
import {
    assertGatewayShape,
    isCreditableStatus
} from "../providers/gateway/PaymentGateway.js";
import { createDemoGateway }
    from "../providers/gateway/DemoGateway.js";
import {
    createNowPaymentsGateway,
    DEFAULT_STATUS_TIMEOUT_MS,
    resolveStatusTimeoutMs
} from "../providers/gateway/NowPaymentsGateway.js";
import { createNowPaymentsIpnSignature }
    from "../providers/nowpayments/signature.js";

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

console.log("\nGATEWAY DEMO TOPUP (Wave24-C)\n");

section("A. config switch");

check("A1 unset gateway is off",
    describeGatewayPosture({}).gateway === "off" &&
    describeGatewayPosture({}).demoEnabled === false);
check("A2 demo without explicit flag is closed (dev)",
    describeGatewayPosture({
        NODE_ENV: "development", PAYMENT_GATEWAY: "demo"
    }).demoEnabled === false);
check("A3 demo without explicit flag is closed (production)",
    describeGatewayPosture({
        NODE_ENV: "production", PAYMENT_GATEWAY: "demo"
    }).demoEnabled === false);
check("A4 demo with both flags opens (production/staging-demo)",
    describeGatewayPosture({
        NODE_ENV: "production", PAYMENT_GATEWAY: "demo",
        DEMO_TOPUP_ENABLED: "true"
    }).demoEnabled === true);
check("A5 flag alone without gateway selection is closed",
    describeGatewayPosture({
        DEMO_TOPUP_ENABLED: "true"
    }).demoEnabled === false);
check("A6 typo gateway / typo flag close the switch",
    describeGatewayPosture({
        PAYMENT_GATEWAY: "demoo", DEMO_TOPUP_ENABLED: "true"
    }).demoEnabled === false &&
    describeGatewayPosture({
        PAYMENT_GATEWAY: "demo", DEMO_TOPUP_ENABLED: "yes"
    }).demoEnabled === false);
check("A7 real deposit allowlist is still EMPTY",
    Array.isArray(SUPPORTED_DEPOSIT_NETWORKS) &&
    SUPPORTED_DEPOSIT_NETWORKS.length === 0);

section("B. interface + credit rule");

const demoGw = createDemoGateway({ env: {} });
const npGw = createNowPaymentsGateway({ env: {} });
check("B1 both gateways implement the interface",
    assertGatewayShape(demoGw) === demoGw &&
    assertGatewayShape(npGw) === npGw);
check("B2 only finished credits; confirmed does not",
    isCreditableStatus("finished") === true &&
    isCreditableStatus("confirmed") === false &&
    isCreditableStatus("confirming") === false &&
    isCreditableStatus("failed") === false &&
    isCreditableStatus("expired") === false &&
    isCreditableStatus("nonsense") === false);

section("C. NOWPayments stub (dummy secrets only)");

const npCreate = await npGw.createTopup({
    userId: "u", amountUnits: 10_000_000,
    idempotencyKey: "np-test-key-1"
});
check("C1 create refuses while allowlist empty / no keys",
    npCreate.ok === false &&
    npCreate.reason === "NOWPAYMENTS_NOT_READY");

const npDummy = createNowPaymentsGateway({
    env: { NOWPAYMENTS_IPN_SECRET: "dummy-ipn-secret" }
});
const ipn = {
    payment_id: 12345,
    payment_status: "finished",
    actually_paid: "10.5",
    order_id: "order-1"
};
const sig = createNowPaymentsIpnSignature(ipn, "dummy-ipn-secret");
check("C2 IPN HMAC-SHA512 sorted-JSON verifies",
    npDummy.verifyWebhook(ipn, { "x-nowpayments-sig": sig }) ===
        true);
check("C3 tampered IPN does not verify",
    npDummy.verifyWebhook(
        { ...ipn, actually_paid: "999" },
        { "x-nowpayments-sig": sig }) === false);
const parsed = npDummy.parseWebhook(ipn);
check("C4 IPN parses to normalised event (exact units)",
    parsed.provider === "NOWPAYMENTS" &&
    parsed.externalId === "12345" &&
    parsed.status === "finished" &&
    parsed.amountUnits === 10_500_000);

// Step 160: getStatus abort timeout. Dummy key only; the fetch
// stubs never leave the process.
check("C5 status timeout default is 10s; env overrides, junk falls back",
    DEFAULT_STATUS_TIMEOUT_MS === 10_000 &&
    resolveStatusTimeoutMs({}) === 10_000 &&
    resolveStatusTimeoutMs(
        { NOWPAYMENTS_STATUS_TIMEOUT_MS: "2500" }) === 2500 &&
    resolveStatusTimeoutMs(
        { NOWPAYMENTS_STATUS_TIMEOUT_MS: "soon" }) === 10_000 &&
    resolveStatusTimeoutMs(
        { NOWPAYMENTS_STATUS_TIMEOUT_MS: "0" }) === 10_000 &&
    resolveStatusTimeoutMs(
        { NOWPAYMENTS_STATUS_TIMEOUT_MS: "-5" }) === 10_000);

let statusSignal = null;
const npStatus = createNowPaymentsGateway({
    env: { NOWPAYMENTS_API_KEY: "dummy-api-key" },
    fetchImpl: async (url, options) => {
        statusSignal = options.signal;
        return {
            status: 200,
            async json() { return { payment_status: "finished" }; }
        };
    }
});
const statusOk = await npStatus.getStatus({ external_id: "12345" });
check("C6 getStatus passes an AbortSignal and still returns the status",
    statusOk.ok === true && statusOk.status === "finished" &&
    statusSignal instanceof AbortSignal &&
    statusSignal.aborted === false);

// A provider socket that never answers: only the abort ends it.
let hangSignal = null;
const npHang = createNowPaymentsGateway({
    env: {
        NOWPAYMENTS_API_KEY: "dummy-api-key",
        NOWPAYMENTS_STATUS_TIMEOUT_MS: "25"
    },
    fetchImpl: (url, options) => new Promise((resolve, reject) => {
        hangSignal = options.signal;
        options.signal.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
        });
    })
});
const hangStarted = Date.now();
const statusHang = await npHang.getStatus({ external_id: "12345" });
check("C7 a hanging getStatus aborts fast as STATUS_UNAVAILABLE",
    statusHang.ok === false &&
    statusHang.reason === "STATUS_UNAVAILABLE" &&
    hangSignal !== null && hangSignal.aborted === true &&
    Date.now() - hangStarted < 2000);

section("D. E2E on disposable scratch database (real HTTP)");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}`);
    console.log(
        "  The E2E credit/duplicate/no-credit assertions did " +
        "NOT run. This is PARTIAL, not PASS.\n");
    console.log(`  ${passed} passed, ${failed} failed\n`);
    process.exit(2);
}

const scratch = scratchDatabaseName();
let redirected = false;
assertNotProduction(scratch);
console.log(`  scratch database : ${scratch}`);
await createScratchDatabase(scratch);

let db = null;
let server = null;

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);
    redirected = true;

    // Dummy env only; no real secret is read or needed.
    process.env.ACCESS_TOKEN_SECRET = "dummy-access-secret";
    process.env.REFRESH_TOKEN_SECRET = "dummy-refresh-secret";
    process.env.PAYMENT_GATEWAY = "demo";
    process.env.DEMO_TOPUP_ENABLED = "true";
    process.env.DEMO_GATEWAY_WEBHOOK_SECRET = "dummy-demo-secret";

    const express = (await import("express")).default;
    const jwt = (await import("jsonwebtoken")).default;
    const { createGatewayTopupRouter } =
        await import("../routes/gatewayTopup.routes.js");

    db = scratchPool(scratch);

    const tag = `gw_${Date.now()}`;
    const user = (await db.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [tag, `${tag}@test.invalid`])).rows[0];
    await db.query(
        `INSERT INTO wallets (user_id, available_balance)
         VALUES ($1, 0)`, [user.id]);

    const token = jwt.sign(
        { sub: user.id, username: tag },
        "dummy-access-secret",
        { issuer: "8ball-platform", algorithm: "HS256",
            expiresIn: "15m" });
    const auth = { authorization: `Bearer ${token}`,
        "content-type": "application/json" };

    const app = express();
    app.use(express.json());
    app.use("/api/payments/gateway", createGatewayTopupRouter());
    server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const base =
        `http://127.0.0.1:${server.address().port}` +
        "/api/payments/gateway";

    const call = async (method, path, body, headers = auth) => {
        const res = await fetch(base + path, {
            method, headers,
            body: body === undefined
                ? undefined : JSON.stringify(body)
        });
        return { status: res.status,
            body: await res.json().catch(() => null) };
    };
    const balance = async () => Number((await db.query(
        `SELECT available_balance FROM wallets WHERE user_id=$1`,
        [user.id])).rows[0].available_balance);
    const ledgerCount = async () => Number((await db.query(
        `SELECT count(*) AS n FROM wallet_transactions
          WHERE user_id=$1 AND type='DEMO_TOPUP'`,
        [user.id])).rows[0].n);

    // Create (10 USDT) - no credit yet.
    const created = await call("POST", "/topups", {
        amountUnits: 10_000_000,
        idempotencyKey: "e2e-key-0001"
    });
    check("D1 demo topup created, labelled demo, waiting",
        created.status === 201 &&
        created.body.topup.demo === true &&
        created.body.topup.provider === "DEMO" &&
        created.body.topup.status === "waiting",
        JSON.stringify(created.body));
    check("D2 no credit before confirm",
        await balance() === 0 && await ledgerCount() === 0);

    // Idempotent create replay: same key, same topup.
    const replay = await call("POST", "/topups", {
        amountUnits: 10_000_000,
        idempotencyKey: "e2e-key-0001"
    });
    check("D3 retried create replays same topup (no second row)",
        replay.status === 200 &&
        replay.body.replayed === true &&
        replay.body.topup.id === created.body.topup.id);

    // Confirm -> credited once.
    const topupId = created.body.topup.id;
    const confirmed = await call(
        "POST", `/topups/${topupId}/demo-action`,
        { action: "confirm" });
    check("D4 confirm credits (outcome CREDITED)",
        confirmed.status === 200 &&
        confirmed.body.outcome === "CREDITED",
        JSON.stringify(confirmed.body));
    check("D5 balance +10 USDT, one DEMO_TOPUP ledger row",
        await balance() === 10_000_000 &&
        await ledgerCount() === 1);

    // Repeat confirm = duplicate webhook, no double credit.
    const again = await call(
        "POST", `/topups/${topupId}/demo-action`,
        { action: "confirm" });
    check("D6 repeat confirm is DUPLICATE, balance unchanged",
        again.body.outcome === "DUPLICATE" &&
        await balance() === 10_000_000 &&
        await ledgerCount() === 1);

    // External webhook redelivery, correctly signed: duplicate.
    const gw = createDemoGateway({ env: process.env });
    const row = (await db.query(
        `SELECT * FROM gateway_topups WHERE id=$1`,
        [topupId])).rows[0];
    const evt = gw.signedEvent(row, "finished");
    const redelivered = await call(
        "POST", "/webhook/demo", evt.payload,
        { "content-type": "application/json", ...evt.headers });
    check("D7 signed webhook redelivery is DUPLICATE",
        redelivered.body.outcome === "DUPLICATE" &&
        await balance() === 10_000_000);

    // Bad signature: 401, nothing moves.
    const forged = await call(
        "POST", "/webhook/demo", evt.payload,
        { "content-type": "application/json",
            "x-demo-gateway-sig": "00".repeat(64) });
    check("D8 forged webhook signature refused 401",
        forged.status === 401 &&
        await balance() === 10_000_000);

    // Failed and expired topups never credit.
    for (const [action, key] of [
        ["fail", "e2e-key-fail"], ["expire", "e2e-key-exp"]
    ]) {
        const c = await call("POST", "/topups", {
            amountUnits: 5_000_000, idempotencyKey: key
        });
        const r = await call(
            "POST",
            `/topups/${c.body.topup.id}/demo-action`,
            { action });
        check(`D9 ${action}: TERMINAL_NO_CREDIT, balance same`,
            r.body.outcome === "TERMINAL_NO_CREDIT" &&
            await balance() === 10_000_000 &&
            await ledgerCount() === 1);
        // Late confirm after terminal cannot resurrect it.
        const late = await call(
            "POST",
            `/topups/${c.body.topup.id}/demo-action`,
            { action: "confirm" });
        check(`D10 late confirm after ${action} ignored`,
            late.body.outcome === "IGNORED_TERMINAL" &&
            await balance() === 10_000_000);
    }

    // Over-cap demo amount refused; unauthenticated refused.
    const tooBig = await call("POST", "/topups", {
        amountUnits: 999_000_000,
        idempotencyKey: "e2e-key-big1"
    });
    check("D11 over-cap demo amount refused",
        tooBig.status === 400 &&
        tooBig.body.error === "AMOUNT_TOO_LARGE");
    const anon = await call("POST", "/topups", {
        amountUnits: 1_000_000,
        idempotencyKey: "e2e-key-anon"
    }, { "content-type": "application/json" });
    check("D12 unauthenticated create refused",
        anon.status === 401);

    // 2026-12-17 run43 security review: a finished event with
    // NO trustworthy amount (amount_units omitted -> null) or a
    // wrong amount holds as AMOUNT_MISMATCH and credits
    // nothing; a corrected redelivery then credits once. And
    // a NOWPAYMENTS row can never credit through this service
    // (REAL_MONEY_CREDIT_DISABLED, balance/ledger untouched).
    const c2 = await call("POST", "/topups", {
        amountUnits: 3_000_000, idempotencyKey: "e2e-key-amt1"
    });
    const row2 = (await db.query(
        `SELECT * FROM gateway_topups WHERE id=$1`,
        [c2.body.topup.id])).rows[0];
    const signDemo = (payload) => ({
        "content-type": "application/json",
        "x-demo-gateway-sig": createNowPaymentsIpnSignature(
            payload, process.env.DEMO_GATEWAY_WEBHOOK_SECRET)
    });
    const noAmountPayload = {
        external_id: row2.external_id, status: "finished",
        demo: true
    };
    const noAmount = await call("POST", "/webhook/demo",
        noAmountPayload, signDemo(noAmountPayload));
    check("D13 finished with no amount holds, no credit",
        noAmount.body.outcome === "AMOUNT_MISMATCH" &&
        await balance() === 10_000_000 &&
        await ledgerCount() === 1,
        JSON.stringify(noAmount.body));
    const wrongPayload = {
        external_id: row2.external_id, status: "finished",
        amount_units: 2_000_000, demo: true
    };
    const wrong = await call("POST", "/webhook/demo",
        wrongPayload, signDemo(wrongPayload));
    check("D14 finished with wrong amount holds, no credit",
        wrong.body.outcome === "AMOUNT_MISMATCH" &&
        await balance() === 10_000_000 &&
        await ledgerCount() === 1,
        JSON.stringify(wrong.body));
    const fixed = await call("POST",
        `/topups/${c2.body.topup.id}/demo-action`,
        { action: "confirm" });
    check("D15 corrected redelivery credits exactly once",
        fixed.body.outcome === "CREDITED" &&
        await balance() === 13_000_000 &&
        await ledgerCount() === 2,
        JSON.stringify(fixed.body));
    const npRow = (await db.query(
        `INSERT INTO gateway_topups
            (user_id, provider, external_id, idempotency_key,
             amount_units, status)
         VALUES ($1, 'NOWPAYMENTS', 'np-e2e-1', 'np-key-1',
                 4000000, 'waiting')
         RETURNING *`, [user.id])).rows[0];
    const { applyGatewayEvent } = await import(
        "../providers/gateway/GatewayTopupService.js");
    const npResult = await applyGatewayEvent({
        provider: "NOWPAYMENTS", externalId: npRow.external_id,
        status: "finished", amountUnits: 4_000_000
    }, db);
    const npAfter = (await db.query(
        `SELECT status, credited_at FROM gateway_topups
          WHERE id=$1`, [npRow.id])).rows[0];
    check("D16 NOWPAYMENTS finished never credits here",
        npResult.outcome === "REAL_MONEY_CREDIT_DISABLED" &&
        npAfter.status === "waiting" &&
        npAfter.credited_at === null &&
        await balance() === 13_000_000 &&
        await ledgerCount() === 2,
        JSON.stringify(npResult));

    console.log(`\n  ${passed} passed, ${failed} failed\n`);

} finally {

    if (server) {
        await new Promise((r) => server.close(r));
    }
    if (db) {
        await db.end().catch(() => {});
    }
    if (redirected) {
        try {
            const appPool =
                (await import("../config/database.js")).default;
            await appPool.end().catch(() => {});
        } catch { /* never imported */ }
    }
    await cleanupScratchDatabase(scratch);

}

process.exit(failed === 0 ? 0 : 1);
