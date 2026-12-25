// ============================================================
// MONEY RAILS WIRING - Step 406 (launch lane 2)
// ============================================================
//
// Proves the NOWPayments rails are wired AND off:
//   A. pin: live allowlists empty, flags off by default,
//      sandbox lists ignored in live mode, bypass never live
//   B. posture/fees: honest fee descriptor, no invented %,
//      deposit max fail-closed
//   C. createTopup gates refuse before any DB/provider call
//   D. payout resolver: Null while OFF, provider only with
//      every gate; destination network mismatch refused
//   E. DB E2E on a disposable scratch database, mocked
//      provider fetch only (no socket, fake credentials):
//      deposit create -> pay address -> signed IPN ->
//      inline credit once -> duplicate IPN no double credit;
//      withdraw instant -> SUBMITTED -> recovery status
//      FINISHED+hash -> PAID once; above threshold waits,
//      self-approval banned, admin approve submits;
//      UNKNOWN -> REVIEW_REQUIRED, funds locked, never PAID;
//      money report counts the review row.
//
// Skip is not pass: with no disposable database section E
// does not run and this exits 2 (PARTIAL).
//
// Run: node server/tests/MoneyRailsWiringTest.js

import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
const section = (title) => console.log(`\n  -- ${title} --\n`);

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

console.log("\nMONEY RAILS WIRING (Step 406)\n");

const {
    describeMoneyRailsPosture,
    effectiveDepositNetworks,
    effectivePayoutNetworks,
    sandboxComplianceBypass,
    describeMoneyFees,
    depositLimits
} = await import("../config/moneyRails.js");
const { SUPPORTED_DEPOSIT_NETWORKS } =
    await import("../config/deposits.js");
const { SUPPORTED_PAYOUT_NETWORKS } =
    await import("../payments/PayoutProviderContract.js");
const { describeGatewayPosture } =
    await import("../config/gateway.js");

const SANDBOX_ENV = Object.freeze({
    PAYMENT_GATEWAY: "nowpayments",
    NOWPAYMENTS_ENV: "sandbox",
    NOWPAYMENTS_DEPOSIT_ENABLED: "true",
    NOWPAYMENTS_PAYOUT_ENABLED: "true",
    NOWPAYMENTS_API_KEY: "fixture-api-key",
    NOWPAYMENTS_IPN_SECRET: "fixture-ipn-secret",
    NOWPAYMENTS_PAYOUT_EMAIL: "fixture@example.invalid",
    NOWPAYMENTS_PAYOUT_PASSWORD: "fixture-password",
    NOWPAYMENTS_SANDBOX_DEPOSIT_NETWORKS: "USDT_TRON",
    NOWPAYMENTS_SANDBOX_PAYOUT_NETWORKS: "USDT_TRON",
    NOWPAYMENTS_DEPOSIT_MAX_USDT: "100",
    NOWPAYMENTS_PAYOUT_MIN_USDT: "10",
    NOWPAYMENTS_PAYOUT_INSTANT_THRESHOLD_USDT: "25",
    NOWPAYMENTS_PAYOUT_MAX_USDT: "1000",
    NOWPAYMENTS_SANDBOX_COMPLIANCE_BYPASS: "true"
});

// Step410: gateway/provider imports reach the application pool,
// so scratch redirect (or sever + rejecting stand-in when no
// disposable DB) must come first - ScratchIdentityGate G2.
const permission = await checkCreateDatabasePermission();
let scratch = null;
let redirected = false;
if (permission.ok) {
    scratch = scratchDatabaseName();
    assertNotProduction(scratch);
    console.log(`  scratch database : ${scratch}`);
    await createScratchDatabase(scratch);
    const bootstrapFailed = async (error) => {
        await cleanupScratchDatabase(scratch);
        throw error;
    };
    await migrateScratchDatabase(scratch)
        .catch(bootstrapFailed);
}
try {
if (permission.ok) {
    redirectProcessToScratch(scratch);
    redirected = true;
} else {
    await import("./support/severApplicationDatabase.js");
    await import("./support/injectRejectingDatabase.js");
}
const { createNowPaymentsGateway } =
    await import("../providers/gateway/NowPaymentsGateway.js");
const { resolveProvider, isSendAvailable } =
    await import("../payments/payoutProvider.js");

// ============================================================
section("A. pin: money OFF by default, live cannot open by env");

check("A1 live deposit allowlist is still empty",
    SUPPORTED_DEPOSIT_NETWORKS.length === 0);
check("A2 live payout allowlist is still empty",
    SUPPORTED_PAYOUT_NETWORKS.length === 0);
check("A3 empty env: both rails disabled",
    describeMoneyRailsPosture({}).depositEnabled === false &&
    describeMoneyRailsPosture({}).payoutEnabled === false &&
    resolveProvider({}).name === "NONE" &&
    isSendAvailable({}) === false);
check("A4 sandbox env lists are IGNORED in live mode",
    effectiveDepositNetworks(
        { ...SANDBOX_ENV, NOWPAYMENTS_ENV: "live" },
        SUPPORTED_DEPOSIT_NETWORKS).length === 0 &&
    effectivePayoutNetworks(
        { ...SANDBOX_ENV, NOWPAYMENTS_ENV: "live" },
        SUPPORTED_PAYOUT_NETWORKS).length === 0 &&
    resolveProvider({
        ...SANDBOX_ENV, NOWPAYMENTS_ENV: "live"
    }).name === "NONE");
check("A5 sandbox bypass never applies in live mode",
    sandboxComplianceBypass(
        { ...SANDBOX_ENV, NOWPAYMENTS_ENV: "live" },
        "deposit") === false &&
    sandboxComplianceBypass(SANDBOX_ENV, "deposit") === true &&
    sandboxComplianceBypass(
        { ...SANDBOX_ENV, NOWPAYMENTS_DEPOSIT_ENABLED: "" },
        "deposit") === false);
check("A6 unset mode is not live and not sandbox",
    describeMoneyRailsPosture({
        NOWPAYMENTS_DEPOSIT_ENABLED: "true",
        NOWPAYMENTS_SANDBOX_DEPOSIT_NETWORKS: "USDT_TRON",
        NOWPAYMENTS_DEPOSIT_MAX_USDT: "100"
    }).depositEnabled === false);
check("A7 gateway posture: sandbox ready, live not ready",
    describeGatewayPosture(SANDBOX_ENV).creationAllowed ===
        true &&
    describeGatewayPosture({
        ...SANDBOX_ENV, NOWPAYMENTS_ENV: "live"
    }).creationAllowed === false);
check("A8 source pin: allowlists declared empty",
    /SUPPORTED_DEPOSIT_NETWORKS = Object\.freeze\(\[\]\)/
        .test(read("server/config/deposits.js")) &&
    /SUPPORTED_PAYOUT_NETWORKS = Object\.freeze\(\[\]\)/
        .test(read(
            "server/payments/PayoutProviderContract.js")));

// ============================================================
section("B. limits + honest fees");

check("B1 deposit max unset/invalid is fail-closed",
    depositLimits({}).maxConfigured === false &&
    depositLimits({
        NOWPAYMENTS_DEPOSIT_MAX_USDT: "abc"
    }).maxConfigured === false &&
    depositLimits({
        NOWPAYMENTS_DEPOSIT_MAX_USDT: "100"
    }).maxUnits === 100_000_000);
const fees = describeMoneyFees({});
check("B2 unconfigured fee is unknown, never a percentage",
    fees.deposit.feeKnown === false &&
    fees.deposit.feeUnits === null &&
    fees.deposit.feeText === "Shown before you confirm" &&
    !JSON.stringify(fees).includes("%"));
check("B3 configured flat fee is exact units",
    describeMoneyFees({
        NOWPAYMENTS_PAYOUT_FEE_USDT: "1.5"
    }).payout.feeUnits === 1_500_000);

// ============================================================
section("C. createTopup gates (no DB, no provider call)");

{
    let openCalls = 0;
    const gateway = createNowPaymentsGateway({
        env: {},
        openDeposit: async () => {
            openCalls += 1;
            return { success: true };
        }
    });
    const refused = await gateway.createTopup({
        userId: "u", amountUnits: 50_000_000,
        idempotencyKey: "key-12345678"
    });
    check("C1 OFF posture refuses NOT_READY, zero opens",
        refused.ok === false &&
        refused.reason === "NOWPAYMENTS_NOT_READY" &&
        openCalls === 0);
}
{
    const gateway = createNowPaymentsGateway({
        env: SANDBOX_ENV,
        openDeposit: async () => ({ success: true })
    });
    const tooSmall = await gateway.createTopup({
        userId: "u", amountUnits: 5_000_000,
        idempotencyKey: "key-12345678"
    });
    const tooLarge = await gateway.createTopup({
        userId: "u", amountUnits: 101_000_000,
        idempotencyKey: "key-12345678"
    });
    const badNetwork = await gateway.createTopup({
        userId: "u", amountUnits: 50_000_000,
        idempotencyKey: "key-12345678",
        network: "USDT_ETHEREUM"
    });
    check("C2 min/max/network enforced server-side",
        tooSmall.reason === "DEPOSIT_BELOW_MINIMUM" &&
        tooLarge.reason === "AMOUNT_TOO_LARGE" &&
        badNetwork.reason === "NETWORK_UNSUPPORTED",
        JSON.stringify({ tooSmall, tooLarge, badNetwork }));
}

// ============================================================
section("D. payout resolver + destination guard");

{
    const provider = resolveProvider(SANDBOX_ENV, {
        fetchImpl: async () => {
            throw new Error("must not be called");
        },
        resolveDestination: async () => ({
            address: "T" + "A".repeat(33),
            network: "USDT_ETHEREUM"
        })
    });
    check("D1 sandbox gates resolve the real provider",
        provider.name === "NOWPAYMENTS_PAYOUT" &&
        provider.implemented === true);
    let code = null;
    try {
        await provider.submit({
            operationId:
                "11111111-1111-4111-8111-111111111111",
            userId: "22222222-2222-4222-8222-222222222222",
            amount: 20_000_000,
            currency: "USDT",
            destinationId:
                "44444444-4444-4444-8444-444444444444",
            network: "USDT_TRON",
            asset: "USDT"
        });
    } catch (error) {
        code = `${error.code}:${error.detail ?? ""}`;
    }
    check("D2 destination network mismatch refused pre-socket",
        code ===
            "PAYOUT_NETWORK_UNSUPPORTED:" +
            "DESTINATION_NETWORK_MISMATCH",
        String(code));
}

// ============================================================
section("E. DB E2E (disposable, mocked provider fetch)");

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}`);
    console.log(
        "  DB assertions did NOT run. PARTIAL, not PASS.\n");
    console.log(`  ${passed} passed, ${failed} failed\n`);
} else {

let db = null;
try {

    Object.assign(process.env, SANDBOX_ENV, {
        ACCESS_TOKEN_SECRET: "dummy-access-secret",
        REFRESH_TOKEN_SECRET: "dummy-refresh-secret",
        PUBLIC_API_ORIGIN: "https://staging.example.invalid"
    });

    db = scratchPool(scratch);
    const tag = `mr_${Date.now()}`;
    const mkUser = async (suffix, balance) => {
        const user = (await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [`${tag}${suffix}`,
             `${tag}${suffix}@test.invalid`])).rows[0];
        await db.query(
            `INSERT INTO wallets
                 (user_id, available_balance, locked_balance)
             VALUES ($1, $2, 0)`,
            [user.id, balance]);
        return user;
    };
    const user = await mkUser("a", 0);
    const admin = await mkUser("admin", 0);

    const balanceOf = async (userId) => {
        const row = (await db.query(
            `SELECT available_balance, locked_balance
               FROM wallets WHERE user_id = $1`,
            [userId])).rows[0];
        return {
            available: Number(row.available_balance),
            locked: Number(row.locked_balance)
        };
    };

    // Mocked NOWPayments: deposit create + payout auth/create
    // + payout status. No socket leaves the process.
    let payoutStatusBody = {
        id: "batch-1",
        withdrawals: [{
            id: "wd-1", status: "PROCESSING"
        }]
    };
    let payoutCreateCount = 0;
    let paymentCreateCount = 0;
    const mockFetch = async (url) => {
        const json = async () => body;
        let body;
        if (url.endsWith("/v1/payment")) {
            paymentCreateCount += 1;
            body = {
                payment_id: 900000 + paymentCreateCount,
                pay_address: "T" + "B".repeat(33),
                pay_amount: "50",
                payment_status: "waiting"
            };
        } else if (url.endsWith("/v1/auth")) {
            body = { token: "fixture-jwt" };
        } else if (url.endsWith("/v1/payout")) {
            payoutCreateCount += 1;
            body = {
                id: `batch-${payoutCreateCount}`,
                withdrawals: [{
                    id: `wd-${payoutCreateCount}`,
                    status: "WAITING"
                }]
            };
        } else if (url.includes("/v1/payout/")) {
            body = payoutStatusBody;
        } else {
            body = {};
        }
        return { status: 200, json };
    };

    const { createNowPaymentsGateway: mkGateway } =
        await import(
            "../providers/gateway/NowPaymentsGateway.js");
    const gateway = mkGateway({
        env: process.env,
        fetchImpl: mockFetch,
        db
    });

    const created = await gateway.createTopup({
        userId: user.id,
        amountUnits: 50_000_000,
        idempotencyKey: "mr-deposit-0001",
        network: "USDT_TRON"
    });
    check("E1 sandbox deposit create returns pay instructions",
        created.ok === true &&
        created.deposit.payAddress.startsWith("TB") &&
        created.deposit.paymentId === "900001" &&
        created.sandbox === true,
        JSON.stringify(created));

    const replay = await gateway.createTopup({
        userId: user.id,
        amountUnits: 50_000_000,
        idempotencyKey: "mr-deposit-0001",
        network: "USDT_TRON"
    });
    check("E2 idempotent replay: same payment, no second open",
        replay.ok === true &&
        replay.replayed === true &&
        replay.deposit.paymentId === "900001" &&
        replay.deposit.payAddress ===
            created.deposit.payAddress);

    // Signed IPN -> ingest -> inline credit (sandbox bypass).
    const intent = (await db.query(
        `SELECT id FROM deposit_intents
          WHERE provider_payment_id = '900001'`)).rows[0];
    check("E3 intent bound to provider payment",
        Boolean(intent?.id));

    // The reference plaintext only existed in openDeposit's
    // response; read the gateway row link and drive credit
    // through the real envelope path with a fresh intent
    // reference is impossible here, so credit is driven via
    // a second deposit whose reference we capture from the
    // rail directly.
    const { openDeposit } = await import(
        "../payments/DepositRailService.js");
    const second = await openDeposit(user.id, {
        amount: 50_000_000,
        currency: "USDT",
        network: "USDT_TRON"
    }, {
        env: process.env,
        fetchImpl: mockFetch,
        pool: db
    });
    check("E4 canonical rail opens second intent",
        second.success === true &&
        typeof second.reference === "string");

    const { createNowPaymentsIpnSignature } = await import(
        "../providers/nowpayments/signature.js");
    const { nowPaymentsDepositAdapter } = await import(
        "../providers/nowpayments/adapter.js");
    const { ingestPaymentEvent } = await import(
        "../payments/PaymentEventIngestion.js");
    const { attemptPaymentEventCredit } = await import(
        "../payments/PaymentEventRecovery.js");
    const { creditPaymentEvent } = await import(
        "../payments/PaymentCreditProcessor.js");

    const ipnPayload = {
        payment_id: 900002,
        payment_status: "finished",
        price_currency: "USDT",
        pay_currency: "usdttrc20",
        actually_paid: "50",
        order_id: second.reference
    };
    const raw = Buffer.from(JSON.stringify(ipnPayload));
    const signature = createNowPaymentsIpnSignature(
        ipnPayload, process.env.NOWPAYMENTS_IPN_SECRET);
    check("E5 IPN signature verifies",
        nowPaymentsDepositAdapter.verify(raw, {
            "x-nowpayments-sig": signature
        }, process.env) === true);

    const mapped = nowPaymentsDepositAdapter.toEnvelope(raw);
    const ingested = await ingestPaymentEvent(
        mapped.envelope,
        { signatureVerified: true, db });
    const attempt = await attemptPaymentEventCredit(
        ingested.eventId,
        { db, process: creditPaymentEvent });
    const afterCredit = await balanceOf(user.id);
    check("E6 finished IPN credits exactly once, inline",
        attempt.outcome === "CREDIT" &&
        afterCredit.available === 50_000_000,
        JSON.stringify({ attempt, afterCredit }));

    const duplicate = await ingestPaymentEvent(
        mapped.envelope,
        { signatureVerified: true, db });
    const dupAttempt = await attemptPaymentEventCredit(
        duplicate.eventId,
        { db, process: creditPaymentEvent });
    const afterDup = await balanceOf(user.id);
    const ledgerDeposits = Number((await db.query(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
          WHERE user_id = $1 AND type = 'DEPOSIT'`,
        [user.id])).rows[0].n);
    check("E7 duplicate IPN: no double credit, one ledger row",
        afterDup.available === 50_000_000 &&
        ledgerDeposits === 1,
        JSON.stringify({ dupAttempt, afterDup }));

    // Withdraw instant (20 <= threshold 25).
    const destination = (await db.query(
        `INSERT INTO withdrawal_destinations
             (user_id, network, asset, address)
         VALUES ($1, 'USDT_TRON', 'USDT', $2)
         RETURNING id`,
        [user.id, "T" + "C".repeat(33)])).rows[0];

    const { reserveWithdrawal } = await import(
        "../payments/WithdrawalService.js");
    const { executeWithdrawal } = await import(
        "../payments/PayoutExecutionService.js");
    const { resolveProvider: resolveRail } = await import(
        "../payments/payoutProvider.js");
    const rail = resolveRail(process.env, {
        db, fetchImpl: mockFetch
    });

    const reserved = await reserveWithdrawal(user.id, {
        amount: 20_000_000,
        currency: "USDT",
        idempotencyKey: "mr-withdraw-0001",
        destinationId: destination.id
    }, { db });
    check("E8 reserve locks available -> locked (escrow-safe)",
        reserved.success === true &&
        (await balanceOf(user.id)).available === 30_000_000 &&
        (await balanceOf(user.id)).locked === 20_000_000);

    const executed = await executeWithdrawal({
        withdrawalId: reserved.withdrawal.id,
        env: process.env,
        db,
        provider: rail
    });
    check("E9 instant withdraw submits, never PAID on accept",
        executed.success === true &&
        executed.status === "SUBMITTED" &&
        executed.providerReference === "wd-1",
        JSON.stringify(executed));

    const reExecuted = await executeWithdrawal({
        withdrawalId: reserved.withdrawal.id,
        env: process.env,
        db,
        provider: rail
    });
    check("E10 re-execute never resubmits",
        reExecuted.moved === false &&
        payoutCreateCount === 1);

    // Recovery: PROCESSING leaves it, FINISHED+hash settles.
    const { reapPayouts } = await import(
        "../payments/PayoutRecoveryWorker.js");
    await db.query(
        `UPDATE withdrawals
            SET last_attempt_at = NOW() - INTERVAL '10 minutes'
          WHERE id = $1`,
        [reserved.withdrawal.id]);
    const sweep1 = await reapPayouts({
        db, provider: rail, graceMs: 0,
        networks: ["USDT_TRON"]
    });
    const stillSubmitted = (await db.query(
        `SELECT status FROM withdrawals WHERE id = $1`,
        [reserved.withdrawal.id])).rows[0].status;
    check("E11 PROCESSING status leaves SUBMITTED unresolved",
        stillSubmitted === "SUBMITTED" &&
        sweep1.unresolved === 1,
        JSON.stringify(sweep1));

    payoutStatusBody = {
        id: "batch-1",
        withdrawals: [{
            id: "wd-1",
            status: "FINISHED",
            hash: "fixture-tx-hash-1"
        }]
    };
    await db.query(
        `UPDATE withdrawals
            SET last_attempt_at = NOW() - INTERVAL '10 minutes'
          WHERE id = $1`,
        [reserved.withdrawal.id]);
    const sweep2 = await reapPayouts({
        db, provider: rail, graceMs: 0,
        networks: ["USDT_TRON"]
    });
    const paidRow = (await db.query(
        `SELECT status, provider_tx_id FROM withdrawals
          WHERE id = $1`,
        [reserved.withdrawal.id])).rows[0];
    const afterPaid = await balanceOf(user.id);
    check("E12 FINISHED+hash settles PAID once, locked drains",
        sweep2.settled === 1 &&
        paidRow.status === "PAID" &&
        paidRow.provider_tx_id === "fixture-tx-hash-1" &&
        afterPaid.available === 30_000_000 &&
        afterPaid.locked === 0,
        JSON.stringify({ sweep2, paidRow, afterPaid }));

    // Above threshold: waits, self-approval banned, admin ok.
    const reserved2 = await reserveWithdrawal(user.id, {
        amount: 30_000_000,
        currency: "USDT",
        idempotencyKey: "mr-withdraw-0002",
        destinationId: destination.id
    }, { db });
    const noApproval = await executeWithdrawal({
        withdrawalId: reserved2.withdrawal.id,
        env: process.env, db, provider: rail
    });
    const selfApproval = await executeWithdrawal({
        withdrawalId: reserved2.withdrawal.id,
        approverId: user.id,
        approverIsAdmin: true,
        env: process.env, db, provider: rail
    });
    check("E13 above threshold waits; self-approval banned",
        noApproval.success === false &&
        noApproval.reason ===
            "PAYOUT_APPROVER_REQUIRED" &&
        selfApproval.success === false &&
        selfApproval.reason ===
            "PAYOUT_SELF_APPROVAL_FORBIDDEN" &&
        payoutCreateCount === 1,
        JSON.stringify({ noApproval, selfApproval }));

    const adminApproved = await executeWithdrawal({
        withdrawalId: reserved2.withdrawal.id,
        approverId: admin.id,
        approverIsAdmin: true,
        env: process.env, db, provider: rail
    });
    check("E14 distinct admin approval submits",
        adminApproved.success === true &&
        adminApproved.status === "SUBMITTED" &&
        payoutCreateCount === 2,
        JSON.stringify(adminApproved));

    // UNKNOWN ambiguity -> REVIEW_REQUIRED, funds locked.
    const user2 = await mkUser("b", 20_000_000);
    const destination2 = (await db.query(
        `INSERT INTO withdrawal_destinations
             (user_id, network, asset, address)
         VALUES ($1, 'USDT_TRON', 'USDT', $2)
         RETURNING id`,
        [user2.id, "T" + "D".repeat(33)])).rows[0];
    const reserved3 = await reserveWithdrawal(user2.id, {
        amount: 20_000_000,
        currency: "USDT",
        idempotencyKey: "mr-withdraw-0003",
        destinationId: destination2.id
    }, { db });
    const timeoutRail = resolveRail(process.env, {
        db,
        fetchImpl: async (url) => {
            if (url.endsWith("/v1/auth")) {
                return {
                    status: 200,
                    json: async () => ({ token: "fixture-jwt" })
                };
            }
            throw new Error("socket hangup");
        }
    });
    const unknown = await executeWithdrawal({
        withdrawalId: reserved3.withdrawal.id,
        env: process.env, db, provider: timeoutRail
    });
    const user2Balance = await balanceOf(user2.id);
    check("E15 UNKNOWN -> REVIEW_REQUIRED, locked, never PAID",
        unknown.success === false &&
        unknown.status === "REVIEW_REQUIRED" &&
        user2Balance.available === 0 &&
        user2Balance.locked === 20_000_000,
        JSON.stringify({ unknown, user2Balance }));

    const { moneyRailsReport } = await import(
        "../payments/MoneyRailsReconciliation.js");
    const report = await moneyRailsReport({
        db, env: process.env
    });
    check("E16 reconciliation report counts review + posture",
        report.payouts.reviewRequired.count >= 1 &&
        report.payouts.paidWithoutTx.count === 0 &&
        report.posture.sandbox === true &&
        report.attention >= 1,
        JSON.stringify(report.payouts));

    console.log(`\n  ${passed} passed, ${failed} failed\n`);
} finally {
    if (db) {
        await db.end().catch(() => {});
    }
    if (redirected) {
        try {
            const appPool = (await import(
                "../config/database.js")).default;
            await appPool.end().catch(() => {});
        } catch { /* never imported */ }
    }
    await cleanupScratchDatabase(scratch);
}
}
} finally {
    if (scratch) {
        await cleanupScratchDatabase(scratch)
            .catch(() => {});
    }
}

process.exit(failed !== 0 ? 1 : permission.ok ? 0 : 2);
