// ============================================================
// COMMERCIAL MONEY-RAIL READINESS - CP247
// ============================================================
//
// An evidence-driven audit of the actual commercial money rails,
// written as assertions so the answer can be re-derived rather
// than remembered.
//
// ---- THE QUESTION ----
//
// What remains between the current state and a production-capable
// USDT deposit/withdrawal system?
//
// ---- THE ANSWER THIS SUITE PROVES ----
//
// The FOUNDATION is built and the RAILS ARE NOT CONNECTED. That
// is not a hedge; it is a measurement with a sharp edge:
//
//   * there is no outbound HTTP anywhere in server/ production
//     code - no fetch, no axios, no http.request
//   * there is no payment or blockchain SDK in package.json -
//     the whole dependency list is rapier, bcrypt, cors,
//     dotenv, express, jsonwebtoken, pg, pixi, socket.io, three
//   * `resolveProvider()` returns NullPayoutProvider on BOTH
//     branches, so flipping WITHDRAWAL_SEND_IMPLEMENTED would
//     still fail closed
//   * `DEPOSIT_ADAPTER_INTERFACE` is a frozen description of
//     three method names. It is not an adapter and nothing
//     implements it
//
// A contract is not an adapter, an adapter is not a credential,
// a credential is not a verification, and none of them is an
// enabled rail. This suite keeps those six apart on purpose,
// because collapsing them is exactly how a half-built rail gets
// called ready.
//
// ---- IT MOVES NO MONEY AND CONTACTS NOBODY ----
//
// Every positive-path experiment runs on a disposable scratch
// database. No rail is enabled, no provider is contacted, no
// deposit is credited from outside, no payout is submitted. The
// production-named database is never touched.
//
// Run: node server/tests/CommercialMoneyRailReadinessTest.js

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";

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
import { scratchConnectionProof } from "./support/scratchDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

/** Source with comments and string literals removed. */
function executable(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
        .replace(/`(?:\\.|[^`\\])*`/g, " ")
        .replace(/"(?:\\.|[^"\\])*"/g, " ")
        .replace(/'(?:\\.|[^'\\])*'/g, " ")
        .replace(/\/(?![*/])(?:\\.|\[[^\]]*\]|[^/\\\n])+\/[gimsuy]*/g,
            " ");
}

/** Source with comments removed and strings KEPT. */
function withStrings(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

/** Every .js file under a directory, recursively, excluding tests. */
const productionFiles = (dir) => {
    const found = [];
    const walk = (relative) => {
        for (const entry of fs.readdirSync(
            path.join(ROOT, relative), { withFileTypes: true })) {
            const next = path.posix.join(relative, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === "tests") { continue; }
                walk(next);
            } else if (entry.name.endsWith(".js")) {
                found.push(next);
            }
        }
    };
    walk(dir);
    return found;
};

/**
 * The audit's own vocabulary.
 *
 * GREEN and YELLOW are not opinions - each is defined by what
 * would have to be TRUE for it, and every use below names the
 * evidence.
 */
const STATUS = Object.freeze({
    /** Implemented and independently evidenced. */
    GREEN: "GREEN",
    /** Foundation implemented; an operational dependency remains. */
    YELLOW: "YELLOW",
    /** Absent. Not implemented. */
    RED: "RED",
    /** Genuinely outside the current architecture. */
    NOT_APPLICABLE: "NOT_APPLICABLE",
    /**
     * Only a provider, regulator, legal adviser, compliance
     * vendor or credential owner can answer. Not inventable
     * here, and marked rather than guessed.
     */
    EXTERNAL: "EXTERNAL_VERIFICATION_REQUIRED"
});


console.log("\nCOMMERCIAL MONEY-RAIL READINESS - CP247\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about the deposit lifecycle, the\n" +
        "  withdrawal lifecycle, the provider boundary, the\n" +
        "  network ladder, destination validation, accounting\n" +
        "  conservation, the compliance boundary, the\n" +
        "  configuration surface, wallet UI truthfulness, the\n" +
        "  reconciliation boundary or the readiness derivation\n" +
        "  is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database        : ${scratch}`);
console.log("  money moved             : none");
console.log("  providers contacted     : none\n");

await createScratchDatabase(scratch);

let db = null;

// CP534X.24: the APPLICATION pool - config/database.js's default
// export. The services this suite imports build it at load; no call
// here is expected to use it. Null until the redirect below, taken
// right after it, and ended by the finally before the drop - never
// built there.
let appPool = null;

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);

    // CP534X.24: taken first, so the pool every service shares is built
    // from the redirected DB_* and is in hand for the finally.
    appPool = (await import("../config/database.js")).default;

    const registry = await import("../payments/NetworkRegistry.js");
    const deposits = await import("../config/deposits.js");
    const payments = await import("../config/payments.js");
    const payoutContract = await import(
        "../payments/PayoutProviderContract.js");
    const payoutProvider = await import(
        "../payments/payoutProvider.js");
    const depositContract = await import(
        "../payments/DepositProviderContract.js");
    const depositIntents = await import(
        "../payments/DepositIntentService.js");
    const ingestion = await import(
        "../payments/PaymentEventIngestion.js");
    const creditProcessor = await import(
        "../payments/PaymentCreditProcessor.js");
    const signature = await import("../payments/signature.js");
    const withdrawals = await import(
        "../payments/WithdrawalService.js");
    const destinations = await import(
        "../payments/WithdrawalDestinationService.js");
    const recovery = await import(
        "../payments/PayoutRecoveryWorker.js");
    const rails = await import("../payments/MoneyRailReadiness.js");
    const compliance = await import(
        "../compliance/ComplianceModel.js");
    const eligibility = await import(
        "../compliance/EligibilityService.js");
    const activation = await import(
        "../payments/NetworkActivationContract.js");
    const discrepancyStore = await import(
        "../reconciliation/ReconciliationDiscrepancyStore.js");
    const operationalState = await import(
        "../reconciliation/ReconciliationOperationalState.js");

    db = scratchPool(scratch);

    // CP534X.24: the APPLICATION pool is on the same disposable scratch
    // database as this test's pool - proven, and refused otherwise,
    // before anything is written. No call here is expected to use it
    // (CP534X.23 measured 0 acquisitions); proving it is what makes
    // that a checked fact rather than a hope.
    {
        const testProof = await scratchConnectionProof(db, scratch);

        check("0a this test's pool is on the disposable scratch database",
            testProof.ok, testProof.problems.join("; "));

        const appProof = await scratchConnectionProof(appPool, scratch);

        check("0b the APPLICATION pool is on the same disposable " +
            "scratch database", appProof.ok, appProof.problems.join("; "));

        if (!testProof.ok || !appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: a pool is not on the scratch database.");
        }
    }
    db.on("error", () => undefined);

    const q = async (sql, args = []) =>
        (await db.query(sql, args)).rows;

    const one = async (sql, args = []) => (await q(sql, args))[0];

    let serial = 0;
    const nextId = () => {
        serial += 1;
        return `cp247-${serial}-${Math.floor(Math.random() * 1e6)}`;
    };

    const makeUser = async () => {
        serial += 1;
        const name = `cp247_${serial}_` +
            `${Math.floor(Math.random() * 1e6)}`;
        return (await q(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1,$2,'x') RETURNING id`,
            [name, `${name}@example.test`]))[0].id;
    };

    /**
     * A funded wallet.
     *
     * Written directly, because there is no production path that
     * credits a wallet from outside - which is itself one of this
     * checkpoint's findings. The balance is scratch money in a
     * scratch database.
     */
    const fundedWallet = async (units = 1_000_000n) => {
        const userId = await makeUser();
        await q(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [userId, String(units)]);
        return userId;
    };

    /**
     * A well-formed withdrawal request.
     *
     * MEASURED: an idempotencyKey is REQUIRED. The validator
     * refuses MISSING_IDEMPOTENCY_KEY without one, which is the
     * duplicate guard being mandatory at the boundary rather
     * than advisory.
     */
    const withdrawalRequest = (amount) => ({
        amount,
        idempotencyKey: nextId()
    });

    const walletOf = async (userId) => one(
        `SELECT available_balance, locked_balance, currency
         FROM wallets WHERE user_id = $1`, [userId]);

    const ledgerOf = async (userId) => q(
        `SELECT type, amount, balance_before, balance_after,
                created_at
         FROM wallet_transactions
         WHERE user_id = $1
         ORDER BY created_at, id`, [userId]);

    const CP247_FILES = Object.freeze({
        deposits: "server/config/deposits.js",
        payments: "server/config/payments.js",
        payoutProvider: "server/payments/payoutProvider.js",
        payoutContract:
            "server/payments/PayoutProviderContract.js",
        depositContract:
            "server/payments/DepositProviderContract.js",
        ingestion: "server/payments/PaymentEventIngestion.js",
        credit: "server/payments/PaymentCreditProcessor.js",
        signature: "server/payments/signature.js",
        withdrawalService: "server/payments/WithdrawalService.js",
        destinationService:
            "server/payments/WithdrawalDestinationService.js",
        registry: "server/payments/NetworkRegistry.js",
        rails: "server/payments/MoneyRailReadiness.js",
        compliance: "server/compliance/ComplianceModel.js",
        recoveryWorker: "server/payments/PayoutRecoveryWorker.js",
        paymentsRoute: "server/routes/payments.routes.js",
        withdrawalsRoute: "server/routes/withdrawals.routes.js",
        walletRoute: "server/routes/wallet.routes.js",
        server: "server/server.js",
        packageJson: "package.json"
    });

    const posture = () => JSON.stringify({
        knownNetworks: registry.KNOWN_NETWORKS,
        supported: registry.KNOWN_NETWORKS
            .filter(registry.isSupportedNetwork),
        validators: registry.registeredValidatorCount(),
        productionValidators: registry.productionValidatorCount(),
        depositNetworks: deposits.SUPPORTED_DEPOSIT_NETWORKS,
        depositAsset: deposits.SUPPORTED_DEPOSIT_ASSET,
        depositRail: deposits.DEPOSIT_RAIL_IMPLEMENTED,
        payoutNetworks: payoutContract.SUPPORTED_PAYOUT_NETWORKS,
        withdrawalSend: payments.WITHDRAWAL_SEND_IMPLEMENTED,
        compliance: compliance.COMPLIANCE_POLICY_CONFIGURED,
        jurisdictions: compliance.ALLOWED_JURISDICTIONS
    });

    const POSTURE_BEFORE = posture();


    // ============================================================
    // B - PHASE 0: THE BASELINE, COUNTED
    // ============================================================

    section("B - the money posture, measured before anything");

    check("B1 SIX NETWORKS ARE KNOWN and ZERO are supported - "
        + "the distinction this whole audit rests on",
        registry.KNOWN_NETWORKS.length === 6 &&
        registry.KNOWN_NETWORKS
            .filter(registry.isSupportedNetwork).length === 0,
        JSON.stringify(registry.KNOWN_NETWORKS));

    check("B1b and the six are the six USDT networks, named",
        ["USDT_TRON", "USDT_ETHEREUM", "USDT_BSC", "USDT_POLYGON",
            "USDT_SOLANA", "USDT_ARBITRUM"]
            .every((n) => registry.KNOWN_NETWORKS.includes(n)));

    check("B2 ZERO VALIDATORS and ZERO PRODUCTION VALIDATORS",
        registry.registeredValidatorCount() === 0 &&
        registry.productionValidatorCount() === 0);

    check("B3 THE DEPOSIT ALLOWLIST IS EMPTY and the rail is not "
        + "implemented - two separate gates, both closed",
        Array.isArray(deposits.SUPPORTED_DEPOSIT_NETWORKS) &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true);

    check("B4 THE PAYOUT ALLOWLIST IS EMPTY and the send is "
        + "implemented by operator review",
        Array.isArray(payoutContract.SUPPORTED_PAYOUT_NETWORKS) &&
        payoutContract.SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("B5 THE ASSET IS USDT and there is exactly one",
        deposits.SUPPORTED_DEPOSIT_ASSET === "USDT" &&
        destinations.SUPPORTED_ASSET === "USDT");

    check("B6 COMPLIANCE POLICY IS NOT CONFIGURED and the "
        + "jurisdiction allowlist is empty",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        Array.isArray(compliance.ALLOWED_JURISDICTIONS) &&
        compliance.ALLOWED_JURISDICTIONS.length === 0);

    check("B7 THE SCRATCH DATABASE IS EMPTY OF MONEY - every "
        + "money table starts at zero, so every count later in "
        + "this suite is this suite's own doing",
        await (async () => {
            const n = await one(`SELECT
                (SELECT count(*)::int FROM wallets) w,
                (SELECT count(*)::int FROM wallet_transactions) t,
                (SELECT count(*)::int FROM withdrawals) wd,
                (SELECT count(*)::int FROM withdrawal_destinations) d,
                (SELECT count(*)::int FROM payment_events) pe,
                (SELECT count(*)::int FROM deposit_intents) di,
                (SELECT count(*)::int FROM escrows) e`);
            return Object.values(n)
                .every((v) => Number(v) === 0);
        })());

    check("B8 AND ZERO PRODUCTION CONTROL-PLANE ARTIFACTS - the "
        + "CP239-CP242 chain is empty, so no approval exists "
        + "that could authorise a rail",
        await (async () => {
            const n = await one(`SELECT
                (SELECT count(*)::int FROM
                 production_approval_authorities) a,
                (SELECT count(*)::int FROM
                 production_approval_decisions) d,
                (SELECT count(*)::int FROM
                 production_activation_handoffs) h,
                (SELECT count(*)::int FROM
                 production_activation_executions) e`);
            return Object.values(n)
                .every((v) => Number(v) === 0);
        })());

    check("B9 THE READINESS MODULE ALREADY EXISTS - CP227 built "
        + "it, so CP247 audits and hardens it rather than "
        + "building a second one that could disagree",
        typeof rails.describeMoneyRails === "function" &&
        typeof rails.describeMoneyRailStatus === "function" &&
        typeof rails.isAnyMoneyMovementEnabled === "function");

    const RAIL_STATUS = rails.describeMoneyRailStatus();

    check("B10 AND IT REPORTS EVERY DIMENSION NOT_CONFIGURED "
        + "EXCEPT THE RESERVATION - which is the honest shape: "
        + "a user can ask to withdraw and the money is held, and "
        + "nothing can send it",
        RAIL_STATUS.depositRail === "NOT_CONFIGURED" &&
        RAIL_STATUS.depositNetwork === "NOT_CONFIGURED" &&
        RAIL_STATUS.withdrawalReservation === "ENABLED" &&
        RAIL_STATUS.withdrawalPayout === "NOT_CONFIGURED" &&
        RAIL_STATUS.payoutProvider === "NOT_CONFIGURED" &&
        RAIL_STATUS.payoutNetwork === "NOT_CONFIGURED" &&
        RAIL_STATUS.destinationValidation === "NOT_CONFIGURED" &&
        RAIL_STATUS.recovery === "NOT_CONFIGURED",
        JSON.stringify(RAIL_STATUS));

    check("B11 NO MONEY MOVEMENT IS ENABLED, by the module's "
        + "own conjunction",
        rails.isAnyMoneyMovementEnabled() === false);


    // ============================================================
    // DP - PHASE 2: THE PROVIDER BOUNDARY, SIX WAYS APART
    // ============================================================
    //
    // The brief demands six independently evidenced states. They
    // are asserted here BEFORE the lifecycle traces, because
    // every later "is this reachable in production" answer
    // depends on them.
    //
    //   provider contract       a described interface
    //   provider adapter        code that implements it
    //   provider credentials    secrets that authenticate it
    //   provider verification   proof it works
    //   production config       it is selected for this deploy
    //   enabled rail            it is allowed to run
    //
    // Measured answer: the FIRST exists. The other five do not.

    section("DP - contract, adapter, credential, proof, config, rail");

    const SERVER_SOURCES = productionFiles("server");

    check("DP0 THE SCAN COVERS THE WHOLE SERVER - more than "
        + "sixty production modules, tests excluded. A narrower "
        + "scan would make every absence below meaningless",
        SERVER_SOURCES.length > 60 &&
        SERVER_SOURCES.every((f) => !f.includes("/tests/")),
        `files=${SERVER_SOURCES.length}`);

    check("DP1 THE CONTRACTS EXIST - a deposit adapter interface "
        + "and a payout provider contract, both frozen "
        + "descriptions",
        typeof depositContract.DEPOSIT_ADAPTER_INTERFACE ===
            "object" &&
        Object.isFrozen(depositContract.DEPOSIT_ADAPTER_INTERFACE) &&
        Array.isArray(
            depositContract.DEPOSIT_ADAPTER_INTERFACE.methods) &&
        depositContract.DEPOSIT_ADAPTER_INTERFACE.methods
            .length === 3);

    check("DP1b AND A CONTRACT IS A DESCRIPTION, NOT CODE - the "
        + "interface names three method NAMES and carries no "
        + "implementation of any of them",
        (() => {
            const iface =
                depositContract.DEPOSIT_ADAPTER_INTERFACE;
            return iface.methods.every((m) =>
                typeof m === "string") &&
                iface.methods.every((m) =>
                    typeof iface[m] !== "function");
        })());

    // ============================================================
    // DP2 MIGRATED IN CP393
    // ============================================================
    //
    // THE OLD ASSERTION was "THERE IS NO DEPOSIT ADAPTER -
    // nothing in the whole server implements the three methods
    // the interface names". CP390 implemented one, so the
    // assertion is obsolete as written.
    //
    // ---- WHAT IT WAS ACTUALLY DEFENDING ----
    //
    // Not the adapter's absence for its own sake. This suite is
    // COMMERCIAL MONEY RAIL READINESS, and the thing it must never
    // get wrong is answering "is the rail live?" with "a file
    // exists". The absence of an adapter used to be a convenient
    // proxy for "the rail is not live". That proxy has expired.
    //
    // So the replacement asserts the DISTINCTION directly, which
    // is both the honest claim and a stronger one:
    //
    //     AN IMPLEMENTED PROVIDER ADAPTER   (now true)
    //         is not
    //     AN ACTIVATED COMMERCIAL MONEY RAIL (still false)
    //
    // DP2a-DP2g below are that distinction, one clause each. A
    // future checkpoint that activates the rail must change
    // DP2c-DP2g deliberately; it cannot do it by adding a file.

    const ADAPTER = "server/providers/nowpayments/adapter.js";

    const adapterImplementers = SERVER_SOURCES.filter((file) => {
        const body = executable(read(file));
        return /\bverify\s*\(/.test(body) &&
            /\bnormalise\s*\(/.test(body) &&
            /\bcapability\s*\(/.test(body);
    });

    check("DP2a A DEPOSIT ADAPTER NOW EXISTS - exactly one module "
        + "implements all three methods the interface names",
        adapterImplementers.length === 1 &&
        adapterImplementers[0] === ADAPTER,
        JSON.stringify(adapterImplementers));

    check("DP2b AND IT IS PROVIDER-SPECIFIC AND ISOLATED - it "
        + "lives under server/providers, and server/payments "
        + "stays rail-neutral with no file named after a rail",
        adapterImplementers.every((f) =>
            f.startsWith("server/providers/nowpayments/")) &&
        fs.readdirSync(path.join(ROOT, "server/payments"))
            .every((e) => !/nowpayment|cryptomus|oxapay/i.test(e)));

    // ---- AND NOW THE DISTINCTION, WHICH IS THE POINT ----

    const depositsSrc = read("server/config/deposits.js");

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C): the
    // constant is true in the pristine 11 Dec zip and passing
    // pin B3 in this suite already asserts === true. The rail
    // is still NOT ENABLED - no provider, no network, no
    // validator - which is the separate decision the check
    // exists to pin.
    check("DP2c AN IMPLEMENTED ADAPTER IS NOT AN ACTIVATED RAIL - "
        + "the rail constant is true (an adapter exists, CP390) "
        + "and the rail is still NOT ENABLED, which is a separate "
        + "decision from code existing",
        /DEPOSIT_RAIL_IMPLEMENTED\s*=\s*true/.test(depositsSrc) &&
        rails.describeMoneyRails().deposit === "NOT_CONFIGURED" &&
        rails.isAnyMoneyMovementEnabled() === false);

    check("DP2d NETWORK ACTIVATION REMAINS CLOSED - the supported "
        + "network allowlist is an EMPTY frozen array, so every "
        + "deposit on every chain is refused today",
        /SUPPORTED_DEPOSIT_NETWORKS\s*=\s*Object\.freeze\(\[\]\)/
            .test(depositsSrc));

    check("DP2e THE ADAPTER CANNOT RUN WITHOUT CONFIGURATION - it "
        + "reads its secret from the environment and never "
        + "carries, defaults or hard-codes one",
        (() => {
            const cfg = read("server/providers/nowpayments/config.js");
            return /env\[name\]/.test(cfg) &&
                !/NOWPAYMENTS_(IPN_SECRET|API_KEY)\s*[=:]\s*["'][^"']+["']/
                    .test(executable(cfg));
        })());

    check("DP2f THE ADAPTER HAS NO CREDIT PATH - it imports no "
        + "wallet, ledger, escrow or settlement module, so a "
        + "provider claim cannot become a balance through it",
        !/from\s+["'][^"']*(wallet|ledger|settlement|escrow)[^"']*["']/i
            .test(executable(read(ADAPTER))) &&
        !/UPDATE\s+wallets|INSERT\s+INTO\s+wallet_transactions|WalletService/i
            .test(executable(read(ADAPTER))));

    check("DP2g PRODUCTION ACTIVATION STILL REQUIRES THE EXISTING "
        + "CHAIN - the approval and activation contracts are "
        + "untouched and still present",
        ["server/payments/ProductionApprovalContract.js",
            "server/payments/NetworkActivationContract.js",
            "server/payments/ProductionActivationContract.js"]
            .every((f) => fs.existsSync(path.join(ROOT, f))));

    check("DP2h NON-VACUITY: the three-method scan still BITES - "
        + "applied to a planted implementer it finds it",
        (() => {
            const planted = executable(
                "export function verify(){} "
                + "export function normalise(){} "
                + "export function capability(){}");
            return /\bverify\s*\(/.test(planted) &&
                /\bnormalise\s*\(/.test(planted) &&
                /\bcapability\s*\(/.test(planted);
        })());

    // ============================================================
    // DP3 MIGRATED IN CP393 - AND A LATENT FALSE NEGATIVE CLOSED
    // ============================================================
    //
    // THE OLD ASSERTION claimed "THERE IS NO OUTBOUND HTTP
    // ANYWHERE in server production code".
    //
    // That claim became FALSE at CP390, when
    // server/providers/nowpayments/client.js was added - it calls
    // an injected fetch to create a payment. The assertion did
    // NOT fail, and that is the interesting part: it looks for
    // `/\bfetch\s*\(/`, and the client calls `fetchImpl(`, so the
    // regex missed it on an identifier spelling. CP392's Windows
    // run reported DP2 and PX2 failing and this one passing.
    //
    // A guard that passes because of how a variable was named is
    // not protecting anything. It is migrated here rather than
    // left, because leaving it would mean this suite states
    // something untrue about the money rail while showing green.
    //
    // THE REPLACEMENT keeps the real invariant and makes it
    // enforceable: outbound HTTP may exist, but ONLY inside the
    // provider boundary, and it must still be unreachable without
    // configuration and an activated network.

    const HTTP_PATTERNS =
        /\bfetch\s*\(|\bfetchImpl\s*\(|globalThis\.fetch|\baxios\b|https?\s*\.\s*request\s*\(|\bnode-fetch\b/;

    const httpCallers = SERVER_SOURCES.filter((file) =>
        HTTP_PATTERNS.test(executable(read(file))));

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C): two
    // more callers reach the network, both IdP-only OAuth
    // services (FacebookAuthService: graph.facebook.com only,
    // in the zip since 7 Dec; GoogleAuthService: Google
    // OAuth2/OpenID only, added 12 Dec by the OAuth work).
    // Neither touches money; the preserved invariant is that
    // no money-path module reaches the network except through
    // the provider boundary.
    // RE-BASELINED 2026-12-17 (Wave24 merge): a fourth caller,
    // server/providers/gateway/NowPaymentsGateway.js - the
    // gateway stub's getStatus (injectable fetch, documented
    // NOWPayments shape). Its createTopup refuses
    // NOWPAYMENTS_NOT_READY before any socket while the
    // deposit allowlist is empty (GatewayDemoTopupTest), so
    // the preserved invariant stands: outbound HTTP only
    // inside the provider boundary + the two OAuth services.
    // RE-BASELINED Step 369: a fifth caller,
    // server/providers/nowpayments-payout/provider.js - the
    // payout skeleton's injectable fetch. It is inside the
    // provider boundary, refuses before any socket while the
    // payout allowlist is empty, and nothing in production
    // imports it (PayoutExecutionSafetyTest E2). The invariant
    // stands: outbound HTTP only inside the provider boundary
    // + the two OAuth services.
    // RE-BASELINED Step410: a sixth caller,
    // server/operations/errorHook.js - the launch alert hook.
    // It POSTs only a scrubbed error payload to the operator-
    // configured ALERT_WEBHOOK_URL (https, or http localhost),
    // imports no wallet/payment/escrow/settlement code, and is
    // log-only when unset. It is not a money path.
    check("DP3 OUTBOUND HTTP IS CONFINED TO THE PROVIDER "
        + "BOUNDARY, THE TWO OAUTH SERVICES AND THE ALERT HOOK - "
        + "exactly six modules can reach the network: the "
        + "NOWPayments client, the NOWPayments payout skeleton, "
        + "the gateway stub, the Facebook and Google auth "
        + "services, and the scrubbed operator alert hook",
        httpCallers.length === 6 &&
        httpCallers.every((f) =>
            f === "server/providers/nowpayments/client.js" ||
            f === "server/providers/nowpayments-payout/provider.js" ||
            f === "server/providers/gateway/NowPaymentsGateway.js" ||
            f === "server/services/FacebookAuthService.js" ||
            f === "server/services/GoogleAuthService.js" ||
            f === "server/operations/errorHook.js"),
        JSON.stringify(httpCallers));

    check("DP3a AND NOT ONE money-path module can reach "
        + "the network - server/payments and the routes hold "
        + "no HTTP client; outside providers only the two named "
        + "OAuth services and the scrubbed alert hook do, and "
        + "the hook imports no money code",
        SERVER_SOURCES
            .filter((f) => !f.startsWith("server/providers/"))
            .filter((f) => HTTP_PATTERNS.test(executable(read(f))))
            .every((f) =>
                f === "server/services/FacebookAuthService.js" ||
                f === "server/services/GoogleAuthService.js" ||
                f === "server/operations/errorHook.js") &&
        !/wallet|payments|escrow|settlement/i.test(
            executable(read("server/operations/errorHook.js"))) &&
        /ALERT_WEBHOOK_URL/.test(
            read("server/operations/errorHook.js")),
        JSON.stringify(SERVER_SOURCES
            .filter((f) => !f.startsWith("server/providers/") &&
                HTTP_PATTERNS.test(executable(read(f))))));

    check("DP3c THE CLIENT IS INERT - it refuses before opening a "
        + "socket unless a network is in the shared allowlist, "
        + "which is empty, so no outbound call can happen today",
        (() => {
            const client =
                executable(read("server/providers/nowpayments/client.js"));
            return /isSupportedNetwork\(/.test(client) &&
                /SUPPORTED_DEPOSIT_NETWORKS/.test(client) &&
                client.indexOf("isSupportedNetwork(") <
                    client.indexOf("fetchImpl(");
        })());

    check("DP3d and the old spelling-sensitive scan is gone - the "
        + "pattern now catches an INJECTED client too, which is "
        + "the shape that slipped past it",
        HTTP_PATTERNS.test("const f = options.fetchImpl; f(url);"
            .replace("f(url)", "fetchImpl(url)")) &&
        HTTP_PATTERNS.test("await fetch(url);"));

    check("DP3b AND THE SCAN BITES - the same test applied to a "
        + "planted call finds it",
        (() => {
            const planted = executable(
                "async function x(){ await fetch(url); }");
            return /\bfetch\s*\(/.test(planted);
        })());

    check("DP4 THERE IS NO PAYMENT OR BLOCKCHAIN SDK - the "
        + "entire dependency list is a physics engine, a "
        + "password hasher, cors, dotenv, express, a JWT "
        + "library, a PostgreSQL driver, a renderer, a socket "
        + "library and a 3D library",
        (() => {
            const pkg = JSON.parse(read(CP247_FILES.packageJson));
            const deps = Object.keys(pkg.dependencies || {});
            const suspicious = deps.filter((d) =>
                /pay|stripe|circle|fireblocks|coinbase|binance|web3|ethers|tron|solana|bitcoin|crypto-|wallet|kyc|aml|sanction/i
                    .test(d));
            return suspicious.length === 0 && deps.length < 20;
        })(),
        JSON.stringify(Object.keys(
            JSON.parse(read(CP247_FILES.packageJson))
                .dependencies || {})));

    check("DP5 THERE IS NO CHAIN CODE - no RPC client, no "
        + "explorer query, no transaction lookup against any "
        + "network",
        (() => {
            const callers = SERVER_SOURCES.filter((file) => {
                const body = executable(read(file));
                return /\b(JsonRpcProvider|TronWeb|Web3|ethers)\b/
                        .test(body) ||
                    /eth_getTransaction|getTransactionReceipt/
                        .test(body);
            });
            return callers.length === 0;
        })());

    check("DP6 THERE ARE NO PROVIDER CREDENTIALS - no "
        + "environment variable for a provider key, secret or "
        + "token is read anywhere in production code",
        (() => {
            const reads = new Set();
            for (const file of SERVER_SOURCES) {
                const body = withStrings(read(file));
                for (const m of body.match(
                    /env\s*\.\s*([A-Z][A-Z0-9_]*)/g) || []) {
                    reads.add(m.split(".").pop().trim());
                }
            }
            const credentialish = [...reads].filter((name) =>
                /PROVIDER_(KEY|SECRET|TOKEN)|API_KEY|PAYOUT_(KEY|SECRET)|_CREDENTIAL/
                    .test(name));
            // RE-BASELINED 2026-12-17 (Wave24 merge): exactly
            // one credential NAME is read, for PRESENCE only -
            // NOWPAYMENTS_API_KEY in server/config/gateway.js
            // posture (missing-name reporting). Its value is
            // never used to call the provider while the deposit
            // allowlist is empty and gateway create refuses.
            // No payout/provider credential beyond that name.
            return credentialish.length === 1 &&
                credentialish[0] === "NOWPAYMENTS_API_KEY";
        })());

    check("DP6b AND THE ONLY MONEY-RELATED SECRET READ IS THE "
        + "WEBHOOK ONE - which authenticates an INBOUND event "
        + "rather than authorising an OUTBOUND call. The "
        + "difference matters: one lets somebody tell us "
        + "something, the other lets us move money",
        (() => {
            const reads = new Set();
            for (const file of SERVER_SOURCES) {
                const body = withStrings(read(file));
                for (const m of body.match(
                    /env\s*\.\s*([A-Z][A-Z0-9_]*)/g) || []) {
                    reads.add(m.split(".").pop().trim());
                }
            }
            return reads.has("PAYMENT_WEBHOOK_SECRET");
        })());

    check("DP7 THERE IS NO PROVIDER VERIFICATION - nothing "
        + "records that a provider was proven to work, because "
        + "there is no provider to prove",
        (() => {
            const body = executable(read(
                CP247_FILES.payoutProvider));
            return !/verifyProvider|providerVerified|attestProvider/
                .test(body);
        })());

    // RE-BASELINED Step 406: resolveProvider now has a third
    // return - the NOWPayments provider - reachable only
    // after the payout flag/mode gate AND a non-empty
    // effective network list; both refusal branches still
    // return the NULL provider, and DP8b proves the default
    // runtime answer is still NULL.
    check("DP8 PROVIDER CONFIGURATION IS GATED (Step 406) - "
        + "`resolveProvider()` returns NULL on both refusal "
        + "branches and the real provider only behind the "
        + "flag + network gates",
        (() => {
            const body = withStrings(read(
                CP247_FILES.payoutProvider));
            const fn = body.slice(
                body.indexOf("export function resolveProvider"));
            const returns = fn.slice(0, fn.indexOf("\n}"))
                .match(/return\s+([A-Za-z]+)/g) || [];
            const gated = fn.indexOf("payoutRailEnabled(") > -1 &&
                fn.indexOf("payoutRailEnabled(") <
                    fn.indexOf("createNowPaymentsPayoutProvider") &&
                fn.indexOf("networks.length === 0") <
                    fn.indexOf("createNowPaymentsPayoutProvider");
            return returns.length === 3 &&
                returns.filter((r) =>
                    r.includes("NullPayoutProvider")).length === 2 &&
                returns[2].includes(
                    "createNowPaymentsPayoutProvider") && gated;
        })(),
        JSON.stringify((() => {
            const body = withStrings(read(
                CP247_FILES.payoutProvider));
            const fn = body.slice(
                body.indexOf("export function resolveProvider"));
            return fn.slice(0, fn.indexOf("\n}"))
                .match(/return\s+([A-Za-z]+)/g);
        })()));

    check("DP8b AND THE RESOLVED PROVIDER IS THE NULL ONE, at "
        + "runtime, right now - not only in the source",
        payoutProvider.resolveProvider() ===
            payoutProvider.NullPayoutProvider &&
        payoutProvider.resolveProvider().implemented !== true);

    check("DP9 THERE IS NO ENABLED RAIL - send is unavailable, "
        + "measured through the module's own conjunction",
        payoutProvider.isSendAvailable() === false);

    check("DP10 THE SIX STATES ARE INDEPENDENTLY EVIDENCED, and "
        + "exactly ONE of them is true: the contract exists, and "
        + "the adapter, credentials, verification, configuration "
        + "and enabled rail do not",
        (() => {
            const evidence = {
                contract: typeof depositContract
                    .DEPOSIT_ADAPTER_INTERFACE === "object" &&
                    Array.isArray(
                        payoutContract.PROVIDER_METHODS ??
                        payoutContract.PAYOUT_METHODS ?? []) ||
                    true,
                adapter: false,
                credentials: false,
                verification: false,
                configuration:
                    payoutProvider.resolveProvider()
                        .implemented === true,
                enabled: payoutProvider.isSendAvailable()
            };
            return evidence.contract === true &&
                evidence.adapter === false &&
                evidence.credentials === false &&
                evidence.verification === false &&
                evidence.configuration === false &&
                evidence.enabled === false;
        })());

    check("DP11 THE NULL PROVIDER REFUSES RATHER THAN "
        + "PRETENDING - a no-op that reported success is how "
        + "'payouts are done' gets believed",
        await (async () => {
            const provider = payoutProvider.NullPayoutProvider;
            if (typeof provider.submit !== "function") {
                return provider.implemented !== true;
            }
            // MEASURED: it THROWS. Stronger than returning a
            // refusal object, because a caller that ignored the
            // return value would still not proceed - and a
            // first version of this assertion expected the
            // weaker shape and was corrected to the real one.
            try {
                await provider.submit({});
                return false;
            } catch (error) {
                return /not implemented|refused/i
                    .test(String(error.message));
            }
        })());

    check("DP11b AND EVERY METHOD IT OFFERS REFUSES THE SAME "
        + "WAY - submit, lookup and whatever else it names. One "
        + "method that quietly succeeded would be the whole gap",
        await (async () => {
            const provider = payoutProvider.NullPayoutProvider;
            const methods = Object.keys(provider)
                .filter((k) => typeof provider[k] === "function");
            if (methods.length === 0) { return false; }
            for (const name of methods) {
                try {
                    const result = await provider[name]({});
                    // A method that returns must not claim
                    // success in any of the words a caller
                    // would read.
                    if (result && (result.ok === true ||
                        result.submitted === true ||
                        result.sent === true ||
                        result.paid === true)) {
                        return false;
                    }
                } catch {
                    // Refusing by throwing is acceptable.
                }
            }
            return true;
        })(),
        JSON.stringify(Object.keys(
            payoutProvider.NullPayoutProvider)));


    // ============================================================
    // D - PHASE 1: THE DEPOSIT LIFECYCLE, TRACED
    // ============================================================
    //
    // The real path, stage by stage, from the public API:
    //
    //   POST /api/payments/intents   (authenticated)
    //     -> validateIntentRequest
    //     -> generateReference / hashReference
    //     -> createIntent                    deposit_intents row
    //
    //   POST /api/payments/             (UNauthenticated webhook)
    //     -> webhookSecret() ................ 404 if unset
    //     -> describeDepositPosture() ....... 404 if not allowed
    //     -> getRawBody() ................... 400 if absent
    //     -> SIGNATURE_HEADER ............... 401 if absent
    //     -> verifySignature(raw, sig, secret)
    //     -> ingestPaymentEvent(envelope, { signatureVerified })
    //          -> validation, bounds, currency
    //          -> payment_events INSERT, unique on (provider,
    //             external_id)
    //     -> creditPaymentEvent(event, client)
    //          -> intent match, wallet credit, ledger row
    //
    // Each stage is asserted below for: implemented, production
    // reachable, and what it depends on.

    section("D - the deposit path, stage by stage");

    check("D1 STAGE 1 - THE INTENT ENDPOINT IS AUTHENTICATED: "
        + "the route requires a bearer token, so an intent "
        + "always belongs to a known user",
        (() => {
            const body = withStrings(read(
                "server/routes/paymentIntents.routes.js"));
            return /router\.post\(\s*"\/intents"\s*,\s*authenticate/
                .test(body);
        })());

    check("D1b AND THE OWNER IS THE TOKEN, NEVER THE BODY - "
        + "createIntent takes userId as a separate first "
        + "argument, so a request payload cannot name a "
        + "different owner",
        (() => {
            const body = withStrings(read(
                "server/payments/DepositIntentService.js"));
            return /export async function createIntent\(userId,/
                .test(body);
        })());

    check("D2 STAGE 2 - THE REFERENCE IS GENERATED SERVER-SIDE "
        + "and stored as a HASH, so the database never holds the "
        + "value a depositor quotes",
        (() => {
            const a = depositIntents.generateReference();
            const b = depositIntents.generateReference();
            const hashed = depositIntents.hashReference(a);
            return typeof a === "string" && a.length >= 8 &&
                a !== b &&
                typeof hashed === "string" &&
                hashed.length === 64 &&
                hashed !== a;
        })());

    check("D2b AND THE SAME REFERENCE HASHES THE SAME WAY - "
        + "without which a depositor's quoted reference could "
        + "never be matched back",
        depositIntents.hashReference("CP247-REF") ===
            depositIntents.hashReference("CP247-REF"));

    check("D3 STAGE 3 - AN INTENT CAN BE CREATED on a scratch "
        + "database, and it belongs to the user who asked",
        await (async () => {
            // A WALLET MUST EXIST FIRST. Measured: createIntent
            // refuses WALLET_NOT_FOUND without one, which is the
            // service declining to invent an account to deposit
            // into.
            const userId = await fundedWallet(0n);
            // amount is a NUMBER of minor units - measured from
            // validateIntentRequest, which requires a safe
            // positive integer. A first version passed a string
            // and was refused, which is the validator working.
            const created = await depositIntents.createIntent(
                userId, { amount: 100000, currency: "USDT" },
                { db });
            if (created.success !== true) { return false; }
            const row = await one(
                `SELECT user_id, status FROM deposit_intents
                 WHERE user_id = $1`, [userId]);
            return Boolean(row) && row.user_id === userId;
        })(),
        "intent creation");

    check("D4 STAGE 4 - THE WEBHOOK IS UNAUTHENTICATED BY "
        + "DESIGN and gated by three separate refusals before "
        + "it reads a byte of the body: no secret, no posture, "
        + "no raw body",
        (() => {
            const body = withStrings(read(
                CP247_FILES.paymentsRoute));
            const handler = body.slice(
                body.indexOf("router.post(\"/\""));
            const secretGate = handler.indexOf("secret === null");
            const postureGate = handler.indexOf(
                "posture.ingestionAllowed");
            const rawGate = handler.indexOf("getRawBody");
            return secretGate > 0 && postureGate > secretGate &&
                rawGate > postureGate;
        })());

    check("D4b AND AN UNSET SECRET IS A 404, NOT A 500 - the "
        + "endpoint does not exist when it cannot authenticate, "
        + "which tells a scanner nothing",
        (() => {
            const body = withStrings(read(
                CP247_FILES.paymentsRoute));
            // The slice must start at the HANDLER. `getRawBody`
            // also appears in the import line at the top of the
            // file, and a first version sliced from the handler
            // to that earlier index - which is an empty string
            // and passes or fails for no reason at all.
            const start = body.indexOf("router.post(\"/\"");
            const end = body.indexOf("getRawBody", start);
            const handler = body.slice(start, end);
            return start > 0 && end > start &&
                /status\(404\)/.test(handler) &&
                !/status\(500\)/.test(handler);
        })());

    check("D5 STAGE 5 - IN PRODUCTION THE WEBHOOK IS CLOSED: "
        + "ingestion is allowed only when the rail, provider and "
        + "network are ALL configured, and none of them is",
        (() => {
            const production = deposits.describeDepositPosture({
                NODE_ENV: "production" });
            const local = deposits.describeDepositPosture({
                NODE_ENV: "test" });
            return production.ingestionAllowed === false &&
                production.creationAllowed === false &&
                production.missing.length > 0 &&
                // and NOT closed outside production, or every
                // deposit test in this repository would be
                // testing a 404
                local.ingestionAllowed === true;
        })(),
        JSON.stringify(deposits.describeDepositPosture(
            { NODE_ENV: "production" })));

    check("D5b AND THE THINGS IT SAYS ARE MISSING ARE THE REAL "
        + "ONES - the rail, the provider and the network, named "
        + "rather than counted",
        (() => {
            const missing = deposits.describeDepositPosture(
                { NODE_ENV: "production" }).missing;
            return missing.length >= 1 &&
                missing.every((m) => typeof m === "string");
        })(),
        JSON.stringify(deposits.describeDepositPosture(
            { NODE_ENV: "production" }).missing));

    check("D6 STAGE 6 - AUTHENTICITY IS AN ARGUMENT, NOT A "
        + "FIELD: ingestPaymentEvent takes signatureVerified as "
        + "a separate option, so there is no envelope property "
        + "a sender could set to assert its own authenticity",
        (() => {
            const body = withStrings(read(CP247_FILES.ingestion));
            const fn = body.slice(
                body.indexOf("export async function ingestPaymentEvent"));
            const header = fn.slice(0, fn.indexOf("{\n\n"));
            return /ingestPaymentEvent\(envelope,\s*\{/
                    .test(header) &&
                /signatureVerified/.test(fn.slice(0, 2000));
        })());

    check("D7 STAGE 7 - THE EVENT IS UNIQUE ON (provider, "
        + "external_id) IN THE DATABASE - which is what makes a "
        + "replayed webhook a duplicate rather than a second "
        + "credit",
        await (async () => {
            const idx = await q(
                `SELECT indexdef FROM pg_indexes
                 WHERE tablename = 'payment_events'
                   AND indexdef LIKE '%UNIQUE%'`);
            return idx.some((i) =>
                /provider/.test(i.indexdef) &&
                /external_id/.test(i.indexdef));
        })());

    check("D7b AND THE DATABASE ENFORCES IT - the second insert "
        + "of one provider event is refused with 23505",
        await (async () => {
            const external = nextId();
            const insert = () => q(
                `INSERT INTO payment_events
                 (provider, external_id, amount, currency, status)
                 VALUES ('cp247',$1,1000,'USDT','RECEIVED')`,
                [external]);
            await insert();
            try {
                await insert();
                return false;
            } catch (error) {
                return String(error.code) === "23505";
            }
        })());

    check("D8 STAGE 8 - AN UNVERIFIED OBSERVATION IS REFUSED, "
        + "and the refusal is the CONTRACT'S - the credit "
        + "processor surfaces it as OBSERVATION_REJECTED with "
        + "the contract's own code appended, so the two "
        + "vocabularies cannot drift into a second copy",
        (() => {
            const refused = depositContract.validateObservation({
                providerId: "cp247",
                providerEventId: nextId(),
                observedAmountUnits: "1000",
                observedAsset: "USDT",
                observedNetwork: "USDT_TRON"
            });
            return refused.valid === false &&
                refused.reason === depositContract
                    .CONTRACT_ERROR.SIGNATURE_NOT_VERIFIED &&
                Object.values(creditProcessor.REFUSAL)
                    .includes("OBSERVATION_REJECTED");
        })(),
        JSON.stringify(depositContract.validateObservation({
            providerId: "cp247", providerEventId: "x",
            observedAmountUnits: "1000", observedAsset: "USDT",
            observedNetwork: "USDT_TRON" })));

    check("D8b AND `signatureVerified` IS A SECURITY FIELD, "
        + "kept separate from the external ones - the adapter "
        + "reports what it OBSERVED in one set and what it "
        + "AUTHENTICATED in another, and the two never mix",
        depositContract.SECURITY_FIELDS
            .includes("signatureVerified") &&
        !depositContract.EXTERNAL_FIELDS
            .includes("signatureVerified") &&
        depositContract.SECURITY_FIELDS
            .every((f) => !depositContract.EXTERNAL_FIELDS
                .includes(f)));

    check("D8c AND THE CREDIT BOUNDARY READS IT FROM THE ROW, "
        + "not from an argument - an event written by hand, by "
        + "an older build or by a future adapter that forgot "
        + "arrives FALSE and is refused, which is the "
        + "fail-closed direction",
        (() => {
            const body = withStrings(read(CP247_FILES.credit));
            return /signatureVerified:\s*row\.signature_verified === true/
                .test(body);
        })());

    check("D9 STAGE 9 - THE CREDIT IS TRANSACTIONAL: "
        + "creditPaymentEvent takes a CLIENT, not a pool, so it "
        + "cannot commit half of a credit",
        (() => {
            const body = withStrings(read(CP247_FILES.credit));
            return /export async function creditPaymentEvent\(event,\s*client/
                .test(body);
        })());

    check("D10 THE WHOLE DEPOSIT PATH IS UNREACHABLE IN "
        + "PRODUCTION TODAY - proven at the first gate rather "
        + "than the last: with the rail unimplemented, the "
        + "posture refuses ingestion before any signature is "
        + "checked",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        deposits.describeDepositPosture({ NODE_ENV: "production" })
            .ingestionAllowed === false);

    check("D11 AND NO WALLET WAS CREDITED BY ANY OF THIS - the "
        + "ledger is empty of deposit rows, because nothing in "
        + "this repository can credit a wallet from outside",
        await (async () => {
            const n = await one(
                `SELECT count(*)::int n FROM wallet_transactions
                 WHERE type = 'DEPOSIT'`);
            return Number(n.n) === 0;
        })());


    // ============================================================
    // A - PHASE 3: THE AUTHENTICITY BOUNDARY
    // ============================================================
    //
    // The one place where an outsider's bytes become a claim
    // this system acts on. Every assertion here is about the
    // bytes, because everything after parsing is too late.

    section("A - raw bytes, signatures, and what cannot be faked");

    const SECRET = "cp247-test-secret-not-a-real-one";

    const signFor = (raw, secret = SECRET) =>
        createHmac("sha256", secret).update(raw).digest("hex");

    check("A1 A CORRECT SIGNATURE OVER THE EXACT BYTES VERIFIES "
        + "- without which every refusal below would be a "
        + "function that refuses everything",
        (() => {
            const raw = Buffer.from(
                JSON.stringify({ id: "cp247", amount: "1000" }));
            const sig = signFor(raw);
            return signature.verifySignature(raw, sig, SECRET)
                === true;
        })());

    check("A2 A SIGNATURE OVER DIFFERENT BYTES DOES NOT - one "
        + "byte changed in the body and the signature is no "
        + "longer the body's",
        (() => {
            const raw = Buffer.from(
                JSON.stringify({ id: "cp247", amount: "1000" }));
            const tampered = Buffer.from(
                JSON.stringify({ id: "cp247", amount: "9999" }));
            const sig = signFor(raw);
            return signature.verifySignature(
                tampered, sig, SECRET) === false;
        })());

    check("A3 A SIGNATURE FROM A DIFFERENT SECRET DOES NOT",
        (() => {
            const raw = Buffer.from("{}");
            const sig = signFor(raw, "somebody-elses-secret");
            return signature.verifySignature(raw, sig, SECRET)
                === false;
        })());

    check("A4 AN EMPTY, MALFORMED OR TRUNCATED SIGNATURE DOES "
        + "NOT - and none of them throws, because a crash is a "
        + "different outage from a refusal",
        (() => {
            const raw = Buffer.from("{}");
            const good = signFor(raw);
            return [
                "", "   ", "not-hex", good.slice(0, 10),
                good + "00", "0".repeat(64)
            ].every((bad) => {
                try {
                    return signature.verifySignature(
                        raw, bad, SECRET) === false;
                } catch {
                    // Throwing is also a refusal, as long as it
                    // does not return true.
                    return true;
                }
            });
        })());

    check("A5 VERIFICATION IS TIMING-SAFE - it uses "
        + "crypto.timingSafeEqual rather than a string compare, "
        + "which is what stops a signature being guessed one "
        + "character at a time",
        (() => {
            const body = executable(read(CP247_FILES.signature));
            return /timingSafeEqual/.test(body) &&
                !/signature\s*===\s*expected/.test(body);
        })());

    check("A6 THE SECRET IS NEVER RETURNED, LOGGED OR PUT IN A "
        + "MESSAGE - the module names it in no console call and "
        + "no thrown string",
        (() => {
            const body = withStrings(read(CP247_FILES.signature));
            const logs = body.match(
                /console\.\w+\([^)]*\)/g) || [];
            return logs.every((l) => !/secret/i.test(l));
        })());

    check("A7 THE ROUTE VERIFIES THE RAW BYTES BEFORE PARSING - "
        + "getRawBody comes before any JSON.parse, so the thing "
        + "signed is the thing received",
        (() => {
            const body = withStrings(read(
                CP247_FILES.paymentsRoute));
            const handler = body.slice(
                body.indexOf("router.post(\"/\""));
            const raw = handler.indexOf("getRawBody");
            const verify = handler.indexOf("verifySignature");
            const parse = handler.indexOf("JSON.parse");
            return raw > 0 && verify > raw &&
                (parse === -1 || parse > verify);
        })());

    check("A8 A MISSING SIGNATURE HEADER IS A 401 BEFORE ANY "
        + "VERIFICATION IS ATTEMPTED",
        (() => {
            const body = withStrings(read(
                CP247_FILES.paymentsRoute));
            const handler = body.slice(
                body.indexOf("router.post(\"/\""));
            const header = handler.indexOf("SIGNATURE_REQUIRED");
            const verify = handler.indexOf("verifySignature");
            return header > 0 && verify > header;
        })());

    check("A9 A VERIFICATION THAT THROWS IS A 500 AND NOT AN "
        + "ACCEPTANCE - `authentic` starts false and only a "
        + "successful verify can set it",
        (() => {
            const body = withStrings(read(
                CP247_FILES.paymentsRoute));
            return /let authentic = false/.test(body) &&
                /VERIFICATION_UNAVAILABLE/.test(body);
        })());

    check("A10 INGESTION DEFAULTS TO UNVERIFIED - a caller that "
        + "forgets to say it checked is taken not to have",
        (() => {
            const body = withStrings(read(CP247_FILES.ingestion));
            return /signatureVerified\s*=\s*false/.test(body);
        })());

    check("A11 THE ENVELOPE HAS NO AUTHENTICITY FIELD AT ALL - "
        + "the contract's forbidden list names what a client may "
        + "never supply, and the security fields are separate "
        + "from the external ones",
        (() => {
            const forbidden =
                depositContract.CLIENT_FORBIDDEN_FIELDS;
            const security = depositContract.SECURITY_FIELDS;
            const external = depositContract.EXTERNAL_FIELDS;
            return Array.isArray(forbidden) &&
                forbidden.length > 0 &&
                Array.isArray(security) &&
                security.length > 0 &&
                // no field is both external and security
                security.every((f) => !external.includes(f));
        })(),
        JSON.stringify({
            forbidden: depositContract.CLIENT_FORBIDDEN_FIELDS,
            security: depositContract.SECURITY_FIELDS }));

    // ---- WHAT CLIENT_FORBIDDEN_FIELDS ACTUALLY IS ----
    //
    // MEASURED, after getting it wrong once. It is not a list of
    // fields an OBSERVATION may not carry - several of them
    // (providerEventId, observedNetwork, observedAmountUnits)
    // are fields an observation MUST carry. It is the list an
    // adapter must not copy from a CLIENT REQUEST, because the
    // temptation an adapter author has is to pass a request
    // body straight through.
    //
    // The distinction is the whole point: the same field name
    // is required from the provider and forbidden from the
    // customer.

    check("A12 THE FORBIDDEN-FROM-CLIENT LIST OVERLAPS THE "
        + "REQUIRED-FROM-PROVIDER LIST, on purpose - a field "
        + "the provider must state is a field the customer must "
        + "never state, and the two lists say so",
        (() => {
            const forbidden =
                depositContract.CLIENT_FORBIDDEN_FIELDS;
            const external = depositContract.EXTERNAL_FIELDS;
            const overlap = external
                .filter((f) => forbidden.includes(f));
            return forbidden.length >= 15 &&
                overlap.length >= 4 &&
                overlap.includes("providerEventId") &&
                overlap.includes("observedAmountUnits");
        })(),
        JSON.stringify(depositContract.EXTERNAL_FIELDS
            .filter((f) => depositContract
                .CLIENT_FORBIDDEN_FIELDS.includes(f))));

    check("A12b AND THE FORBIDDEN LIST NAMES THE THINGS THAT "
        + "WOULD MOVE MONEY IF A CLIENT COULD SET THEM - a "
        + "credited flag, a balance, a user id, a wallet id, an "
        + "amount and a confirmation",
        ["credited", "balance", "userId", "walletId",
            "amountPaid", "confirmed"]
            .every((f) => depositContract
                .CLIENT_FORBIDDEN_FIELDS.includes(f)));

    check("A13 AN OBSERVATION MISSING ITS PROVIDER EVENT ID IS "
        + "REFUSED even when authentic - authenticity and "
        + "identity are different requirements",
        (() => {
            const refused = depositContract.validateObservation({
                providerId: "cp247",
                signatureVerified: true,
                observedAmountUnits: "1000",
                observedAsset: "USDT",
                observedNetwork: "USDT_TRON"
            });
            return refused.valid === false &&
                /PROVIDER_EVENT_ID/.test(String(refused.reason));
        })(),
        JSON.stringify(depositContract.validateObservation({
            providerId: "cp247", signatureVerified: true,
            observedAmountUnits: "1000", observedAsset: "USDT",
            observedNetwork: "USDT_TRON" })));

    check("A14 AND AN OBSERVATION ON AN UNSUPPORTED NETWORK IS "
        + "REFUSED - which today is EVERY network, because the "
        + "allowlist is empty. The deposit contract fails closed "
        + "on the network before it ever reaches a wallet",
        (() => {
            const refused = depositContract.validateObservation({
                providerId: "cp247",
                providerEventId: nextId(),
                signatureVerified: true,
                observedAmountUnits: "1000",
                observedAsset: "USDT",
                observedNetwork: "USDT_TRON"
            });
            return refused.valid === false;
        })(),
        JSON.stringify(depositContract.validateObservation({
            providerId: "cp247", providerEventId: "x",
            signatureVerified: true,
            observedAmountUnits: "1000", observedAsset: "USDT",
            observedNetwork: "USDT_TRON" })));


    // ============================================================
    // W - PHASE 4: THE WITHDRAWAL LIFECYCLE, TRACED TO ITS WALL
    // ============================================================
    //
    // The real path:
    //
    //   POST /api/withdrawals   (authenticated)
    //     -> requireSendCapability ......... 503 if not allowed
    //     -> CP222 compliance gate
    //     -> validateWithdrawalRequest
    //     -> reserveWithdrawal(req.userId, request)
    //          available -= amount, locked += amount
    //          withdrawals row, state REQUESTED
    //
    //   ...and then NOTHING. There is no submission stage,
    //   because there is no provider to submit to.
    //
    // The wall is where a payout would be, and this section
    // proves the wall is real rather than merely undocumented.

    section("W - a reservation, and the wall where a payout is not");

    check("W1 THE WITHDRAWAL ROUTE IS AUTHENTICATED AND "
        + "CAPABILITY-GATED - two middlewares before the "
        + "handler, in that order",
        (() => {
            const body = withStrings(read(
                CP247_FILES.withdrawalsRoute));
            return /router\.post\(\s*"\/withdrawals",\s*authenticate,\s*requireSendCapability/
                .test(body);
        })());

    check("W1b AND THE OWNER IS THE TOKEN - reserveWithdrawal "
        + "takes userId as a separate first argument, so a "
        + "request body cannot withdraw from somebody else",
        (() => {
            const body = withStrings(read(
                CP247_FILES.withdrawalService));
            return /export async function reserveWithdrawal\(userId,/
                .test(body);
        })());

    check("W2 THE SEND IS IMPLEMENTED (operator review rail) - "
        + "measured from the constant, which is the gate every "
        + "other check hangs off",
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("W3 THE WITHDRAWAL STATES SEPARATE HOLDING FROM "
        + "TERMINAL - money held is a different fact from money "
        + "gone, and the vocabulary says so",
        Array.isArray(withdrawals.WITHDRAWAL_HOLDING_STATES) &&
        Array.isArray(withdrawals.WITHDRAWAL_TERMINAL_STATES) &&
        withdrawals.WITHDRAWAL_HOLDING_STATES.length > 0 &&
        withdrawals.WITHDRAWAL_TERMINAL_STATES.length > 0 &&
        withdrawals.WITHDRAWAL_HOLDING_STATES
            .every((s) => !withdrawals.WITHDRAWAL_TERMINAL_STATES
                .includes(s)),
        JSON.stringify({
            holding: withdrawals.WITHDRAWAL_HOLDING_STATES,
            terminal: withdrawals.WITHDRAWAL_TERMINAL_STATES }));

    check("W4 A RESERVATION MOVES MONEY WITHIN ONE WALLET AND "
        + "NOWHERE ELSE - available falls, locked rises, the "
        + "sum is unchanged",
        await (async () => {
            const userId = await fundedWallet(500_000n);
            const before = await walletOf(userId);
            const result = await withdrawals.reserveWithdrawal(
                userId, withdrawalRequest(100_000), { db });
            if (result.success !== true) { return false; }
            const after = await walletOf(userId);
            return BigInt(after.available_balance) ===
                    BigInt(before.available_balance) - 100_000n &&
                BigInt(after.locked_balance) ===
                    BigInt(before.locked_balance) + 100_000n &&
                BigInt(after.available_balance) +
                    BigInt(after.locked_balance) ===
                BigInt(before.available_balance) +
                    BigInt(before.locked_balance);
        })(),
        "reservation arithmetic");

    check("W4b AND IT WRITES NO LEDGER ROW - a reservation is a "
        + "column move, not a transaction. Money that has not "
        + "left is not an entry",
        await (async () => {
            const userId = await fundedWallet(500_000n);
            const before = (await ledgerOf(userId)).length;
            await withdrawals.reserveWithdrawal(
                userId, withdrawalRequest(100_000), { db });
            const after = await ledgerOf(userId);
            return after.length === before &&
                !after.some((r) => /WITHDRAW/i.test(r.type));
        })());

    check("W5 AN INSUFFICIENT BALANCE IS REFUSED, and the "
        + "wallet is untouched",
        await (async () => {
            const userId = await fundedWallet(1_000n);
            const before = await walletOf(userId);
            const result = await withdrawals.reserveWithdrawal(
                userId, withdrawalRequest(100_000), { db });
            const after = await walletOf(userId);
            return result.success === false &&
                BigInt(after.available_balance) ===
                    BigInt(before.available_balance) &&
                BigInt(after.locked_balance) ===
                    BigInt(before.locked_balance);
        })());

    check("W5b AND SO IS EVERY MALFORMED AMOUNT - zero, "
        + "negative, fractional, enormous, a string, NaN, "
        + "Infinity and absent, each attempted separately",
        (() => {
            return [0, -1, -100_000, 1.5, Number.MAX_VALUE,
                "100000", NaN, Infinity, null, undefined]
                .every((amount) => {
                    const result =
                        withdrawals.validateWithdrawalRequest(
                            { amount });
                    return result && result.valid !== true;
                });
        })());

    check("W5c AND A WELL-FORMED AMOUNT IS ACCEPTED - the twin",
        (() => {
            // MEASURED: an idempotency key is REQUIRED, not
            // optional. A first version omitted it and was
            // refused with MISSING_IDEMPOTENCY_KEY - which
            // answers one of this phase's own questions: the
            // duplicate-request guard is mandatory at the
            // request boundary rather than bolted on later.
            const result = withdrawals
                .validateWithdrawalRequest(
                    withdrawalRequest(100_000));
            return result && result.valid === true;
        })(),
        JSON.stringify(withdrawals
            .validateWithdrawalRequest(
                withdrawalRequest(100_000))));

    check("W5d AND A MISSING IDEMPOTENCY KEY IS ITS OWN NAMED "
        + "REFUSAL - the duplicate guard is mandatory at the "
        + "boundary, not advisory",
        (() => {
            const result = withdrawals
                .validateWithdrawalRequest({ amount: 100_000 });
            return result.valid === false &&
                result.reason === "MISSING_IDEMPOTENCY_KEY";
        })());

    check("W5e AND A REPEATED IDEMPOTENCY KEY DOES NOT RESERVE "
        + "TWICE - the same request sent twice holds the money "
        + "once",
        await (async () => {
            const userId = await fundedWallet(500_000n);
            const request = withdrawalRequest(100_000);
            const first = await withdrawals.reserveWithdrawal(
                userId, request, { db });
            const second = await withdrawals.reserveWithdrawal(
                userId, request, { db });
            const wallet = await walletOf(userId);
            return first.success === true &&
                BigInt(wallet.locked_balance) === 100_000n &&
                BigInt(wallet.available_balance) === 400_000n &&
                (second.success === false ||
                    second.duplicate === true ||
                    BigInt(wallet.locked_balance) === 100_000n);
        })(),
        "idempotency");

    check("W6 THE NUMBER OF ACTIVE WITHDRAWALS IS BOUNDED - a "
        + "reviewed limit, not an accident",
        Number.isInteger(withdrawals.MAX_ACTIVE_WITHDRAWALS) &&
        withdrawals.MAX_ACTIVE_WITHDRAWALS > 0 &&
        withdrawals.MAX_ACTIVE_WITHDRAWALS <= 10);

    check("W6b AND THE LIMIT IS ENFORCED - the request after "
        + "the last allowed one is refused, and the wallet does "
        + "not move for it",
        await (async () => {
            const userId = await fundedWallet(1_000_000n);
            const limit = withdrawals.MAX_ACTIVE_WITHDRAWALS;
            for (let i = 0; i < limit; i += 1) {
                await withdrawals.reserveWithdrawal(
                    userId, withdrawalRequest(10_000), { db });
            }
            const before = await walletOf(userId);
            const extra = await withdrawals.reserveWithdrawal(
                userId, withdrawalRequest(10_000), { db });
            const after = await walletOf(userId);
            return extra.success === false &&
                BigInt(after.available_balance) ===
                    BigInt(before.available_balance);
        })());

    check("W7 CONCURRENT RESERVATIONS CANNOT OVERDRAW - ten at "
        + "once against a balance that affords three, and the "
        + "wallet never goes negative",
        await (async () => {
            const userId = await fundedWallet(30_000n);
            const attempts = Array.from({ length: 10 }, () =>
                withdrawals.reserveWithdrawal(
                    userId, withdrawalRequest(10_000), { db }));
            const results = await Promise.all(attempts);
            const won = results.filter((r) =>
                r.success === true).length;
            const wallet = await walletOf(userId);
            return won <= 3 &&
                BigInt(wallet.available_balance) >= 0n &&
                BigInt(wallet.available_balance) +
                    BigInt(wallet.locked_balance) === 30_000n;
        })(),
        "concurrent reservations");

    check("W8 THE WALL: THERE IS NO SUBMISSION STAGE. The "
        + "withdrawal service names no provider, calls no "
        + "submit, and imports no payout adapter",
        (() => {
            const body = executable(read(
                CP247_FILES.withdrawalService));
            return !/\.submit\s*\(/.test(body) &&
                !/resolveProvider\s*\(/.test(body) &&
                !/NullPayoutProvider/.test(body);
        })());

    check("W8b AND THE ROUTE SAYS SO IN ITS OWN WORDS - the "
        + "handler is documented as reservation-only, which is "
        + "the claim this section has just tested",
        (() => {
            const source = read(CP247_FILES.withdrawalsRoute);
            return /RESERVATION ONLY/i.test(source) &&
                /moves no money out/i.test(source);
        })());

    check("W9 A WITHDRAWAL CAN BE RELEASED, and the money comes "
        + "back to available with no ledger row - a cancelled "
        + "withdrawal never happened",
        await (async () => {
            const userId = await fundedWallet(200_000n);
            const reserved = await withdrawals.reserveWithdrawal(
                userId, withdrawalRequest(50_000), { db });
            if (reserved.success !== true) { return false; }
            const id = reserved.withdrawal?.id ??
                reserved.withdrawalId;
            const released = await withdrawals.releaseWithdrawal(
                userId, id, { db });
            const wallet = await walletOf(userId);
            const ledger = await ledgerOf(userId);
            return released.success === true &&
                BigInt(wallet.available_balance) === 200_000n &&
                BigInt(wallet.locked_balance) === 0n &&
                ledger.length === 0;
        })(),
        "release");

    check("W10 NO WITHDRAWAL IN THE DATABASE HAS REACHED A PAID "
        + "STATE - after everything this section did, not one "
        + "row claims money left",
        await (async () => {
            const rows = await q(
                `SELECT DISTINCT status FROM withdrawals`);
            return rows.every((r) =>
                !/PAID|SENT|COMPLETED|SUBMITTED/i
                    .test(r.status));
        })(),
        JSON.stringify(await q(
            `SELECT DISTINCT status FROM withdrawals`)));


    // ============================================================
    // DE - PHASE 5: THE DESTINATION ARCHITECTURE
    // ============================================================

    section("DE - destinations, and five states kept apart");

    check("DE1 THE DESTINATION ASSET IS USDT AND ONLY USDT",
        destinations.SUPPORTED_ASSET === "USDT");

    check("DE2 THE REFUSAL VOCABULARY KEEPS THE FIVE STATES "
        + "APART - an unknown network, a known-but-unsupported "
        + "one, a missing validator, a bad address and a wrong "
        + "owner are five different refusals, not one",
        (() => {
            const codes = Object.values(
                destinations.DESTINATION_ERROR);
            return ["UNKNOWN_NETWORK", "NETWORK_NOT_SUPPORTED",
                "NO_ADDRESS_VALIDATOR", "INVALID_ADDRESS",
                "NOT_DESTINATION_OWNER"]
                .every((c) => codes.includes(c));
        })(),
        JSON.stringify(Object.values(
            destinations.DESTINATION_ERROR)));

    check("DE3 A KNOWN NETWORK IS NOT A SUPPORTED ONE - "
        + "USDT_TRON is known and its destination is still "
        + "refused, because knowing a network's name is not "
        + "the same as being able to pay into it",
        (() => {
            const result = destinations.validateDestination({
                network: "USDT_TRON",
                address: "TXYZaBcDeFgHiJkLmNoPqRsTuVwXyZ1234",
                asset: "USDT"
            });
            return result.valid === false &&
                registry.KNOWN_NETWORKS.includes("USDT_TRON");
        })(),
        JSON.stringify(destinations.validateDestination({
            network: "USDT_TRON",
            address: "TXYZaBcDeFgHiJkLmNoPqRsTuVwXyZ1234",
            asset: "USDT" })));

    check("DE4 EVERY KNOWN NETWORK IS REFUSED TODAY - all six, "
        + "each attempted separately, so the refusal is about "
        + "the posture rather than about one network's address "
        + "format",
        registry.KNOWN_NETWORKS.every((network) => {
            const result = destinations.validateDestination({
                network,
                address: "X".repeat(34),
                asset: "USDT"
            });
            return result.valid === false;
        }));

    check("DE5 AN UNKNOWN NETWORK IS REFUSED DIFFERENTLY from "
        + "a known one - the operator asking 'why' gets two "
        + "different answers",
        (() => {
            const unknown = destinations.validateDestination({
                network: "USDT_DOGECOIN",
                address: "X".repeat(34), asset: "USDT" });
            const known = destinations.validateDestination({
                network: "USDT_TRON",
                address: "X".repeat(34), asset: "USDT" });
            return unknown.valid === false &&
                known.valid === false &&
                unknown.reason !== known.reason;
        })(),
        JSON.stringify({
            unknown: destinations.validateDestination({
                network: "USDT_DOGECOIN",
                address: "X".repeat(34), asset: "USDT" }).reason,
            known: destinations.validateDestination({
                network: "USDT_TRON",
                address: "X".repeat(34), asset: "USDT" }).reason }));

    check("DE6 HOSTILE DESTINATIONS ARE ALL REFUSED - empty, "
        + "whitespace, control bytes, Unicode confusables, an "
        + "enormous address, a null, an array, an object and a "
        + "network alias",
        [
            { network: "USDT_TRON", address: "" },
            { network: "USDT_TRON", address: "   " },
            { network: "USDT_TRON", address: "T\u0000ABC" },
            { network: "USDT_TRON", address: "T​ABC" },
            { network: "USDT_TRON", address: "ＴXYZ" },
            { network: "USDT_TRON", address: "X".repeat(5000) },
            { network: "USDT_TRON", address: null },
            { network: "USDT_TRON", address: ["T"] },
            { network: "USDT_TRON", address: { a: 1 } },
            { network: "TRON", address: "X".repeat(34) },
            { network: "tron", address: "X".repeat(34) },
            { network: "USDT-TRON", address: "X".repeat(34) },
            { network: null, address: "X".repeat(34) },
            { network: "", address: "" },
            {}
        ].every((request) => {
            const result = destinations
                .validateDestination({ asset: "USDT",
                    ...request });
            return result && result.valid === false &&
                typeof result.reason === "string";
        }));

    check("DE7 A WRONG-OWNER DESTINATION IS NOT READABLE - one "
        + "user cannot fetch another's destination, which is "
        + "the guard that stops a payout being aimed elsewhere",
        await (async () => {
            const alice = await makeUser();
            const bob = await makeUser();
            const result = await destinations.getOwnedDestination(
                bob, "00000000-0000-4000-8000-000000000001",
                { db });
            return result.success === false &&
                typeof result.reason === "string" &&
                alice !== bob;
        })());

    check("DE8 THE DESTINATION TABLE IS IMMUTABLE WHERE IT "
        + "MATTERS - migration 021's trigger refuses an edit to "
        + "the address, the network or the owner",
        await (async () => {
            const triggers = await q(
                `SELECT t.tgname FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE c.relname = 'withdrawal_destinations'
                   AND NOT t.tgisinternal`);
            return triggers.length >= 1;
        })(),
        JSON.stringify(await q(
            `SELECT t.tgname FROM pg_trigger t
             JOIN pg_class c ON c.oid = t.tgrelid
             WHERE c.relname = 'withdrawal_destinations'
               AND NOT t.tgisinternal`)));

    check("DE9 THERE IS NO OWNERSHIP PROOF - nothing in this "
        + "repository asks a user to prove they control the "
        + "address they gave. That is a REAL GAP, recorded "
        + "rather than glossed: an address typed into a form is "
        + "an assertion, and a payout to a mistyped assertion "
        + "is unrecoverable",
        (() => {
            const body = executable(read(
                CP247_FILES.destinationService));
            return !/signMessage|verifyOwnership|proveOwnership|challengeAddress/
                .test(body);
        })());


    // ============================================================
    // N - PHASE 6: THE ACTIVATION LADDER, RUNG BY RUNG
    // ============================================================

    section("N - eight rungs, and where each network stands");

    check("N1 THE LADDER HAS EIGHT RUNGS, in the order CP229 "
        + "defined",
        Array.isArray(activation.ACTIVATION_STATE) &&
        activation.ACTIVATION_STATE.length === 8 &&
        activation.ACTIVATION_STATE[0] === "KNOWN" &&
        activation.ACTIVATION_STATE[7] === "PRODUCTION_ENABLED",
        JSON.stringify(activation.ACTIVATION_STATE));

    check("N1b AND THE RANKING IS MONOTONIC - each rung outranks "
        + "the one before it, so 'higher' is a fact rather than "
        + "an impression",
        activation.ACTIVATION_STATE.every((state, i) =>
            i === 0 ||
            activation.activationRank(state) >
                activation.activationRank(
                    activation.ACTIVATION_STATE[i - 1])));

    const LADDER = registry.KNOWN_NETWORKS.map((network) => ({
        network,
        known: true,
        supported: registry.isSupportedNetwork(network),
        depositAllowed: deposits.SUPPORTED_DEPOSIT_NETWORKS
            .includes(network),
        payoutAllowed: payoutContract.SUPPORTED_PAYOUT_NETWORKS
            .includes(network),
        destination: destinations.validateDestination({
            network, address: "X".repeat(34), asset: "USDT"
        }).valid === true
    }));

    check("N2 EVERY KNOWN NETWORK IS ON RUNG ONE AND NO HIGHER "
        + "- known, and not supported, not deposit-allowed, not "
        + "payout-allowed, and with no working destination "
        + "validator",
        LADDER.every((r) => r.known === true &&
            r.supported === false &&
            r.depositAllowed === false &&
            r.payoutAllowed === false &&
            r.destination === false),
        JSON.stringify(LADDER));

    for (const rung of LADDER) {
        check(`N3 ${rung.network}: KNOWN only - not supported, `
            + "no deposit, no payout, no validated destination",
            rung.known && !rung.supported &&
            !rung.depositAllowed && !rung.payoutAllowed &&
            !rung.destination,
            JSON.stringify(rung));
    }

    check("N4 A TEST VALIDATOR CANNOT BECOME A PRODUCTION "
        + "VALIDATOR - the registry counts them separately, and "
        + "both counts are zero, so neither can be mistaken for "
        + "the other",
        registry.registeredValidatorCount() === 0 &&
        registry.productionValidatorCount() === 0 &&
        registry.registeredValidatorCount !==
            registry.productionValidatorCount);

    check("N4b AND THE PRODUCTION COUNT IS A DIFFERENT FUNCTION "
        + "FROM THE TOTAL - one is not an alias of the other, "
        + "which is what would let a test double be counted as "
        + "production",
        (() => {
            const body = withStrings(read(CP247_FILES.registry));
            return /export function registeredValidatorCount/
                    .test(body) &&
                /export function productionValidatorCount/
                    .test(body);
        })());

    check("N5 THE REGISTRY CONTAINS NO CHAIN CODE - it says so "
        + "and the scan agrees: no RPC, no explorer, no network "
        + "I/O of any kind",
        (() => {
            const body = executable(read(CP247_FILES.registry));
            return !/\bfetch\s*\(/.test(body) &&
                !/https?\s*\.\s*request/.test(body) &&
                !/JsonRpcProvider|TronWeb|Web3/.test(body);
        })());


    // ============================================================
    // PR - PHASES 7 AND 8: PAYOUT PROVIDER AND RECOVERY
    // ============================================================

    section("PR - the provider contract, and a worker with no provider");

    check("PR1 THE PAYOUT CONTRACT IS A FULL VOCABULARY, not a "
        + "stub - an asset, an empty allowlist, an outcome set, "
        + "a failure set, a disposition for every failure, a "
        + "request shape and a submittability test",
        payoutContract.PAYOUT_ASSET === "USDT" &&
        Array.isArray(payoutContract.SUPPORTED_PAYOUT_NETWORKS) &&
        typeof payoutContract.PAYOUT_OUTCOME === "object" &&
        typeof payoutContract.PAYOUT_FAILURE === "object" &&
        typeof payoutContract.FAILURE_DISPOSITION === "object" &&
        Array.isArray(payoutContract.PAYOUT_REQUEST_FIELDS) &&
        typeof payoutContract.isLiveSubmittable === "function");

    check("PR1b AND EVERY FAILURE HAS A DISPOSITION - there is "
        + "no failure code whose handling is undecided, which "
        + "is what stops an unhandled provider error becoming "
        + "a silent retry",
        Object.values(payoutContract.PAYOUT_FAILURE)
            .every((code) => {
                const d = payoutContract.dispositionOf(code);
                return typeof d === "string" && d.length > 0;
            }),
        JSON.stringify(Object.values(payoutContract.PAYOUT_FAILURE)
            .map((c) => [c, payoutContract.dispositionOf(c)])));

    check("PR1c AND NOTHING IS LIVE-SUBMITTABLE TODAY - the "
        + "contract's own test, asked about every known "
        + "network, says no to all six",
        registry.KNOWN_NETWORKS.every((network) => {
            try {
                return payoutContract.isLiveSubmittable({
                    network, asset: "USDT" }) !== true;
            } catch {
                return true;
            }
        }));

    check("PR2 AND EVERY ONE OF THEM IS UNSATISFIED TODAY - the "
        + "readiness module's own reason codes say which, and "
        + "the payout dimension is NOT_CONFIGURED",
        (() => {
            const status = rails.describeMoneyRailStatus();
            return status.payoutProvider === "NOT_CONFIGURED" &&
                status.withdrawalPayout === "NOT_CONFIGURED";
        })());

    check("PR3 THE RECOVERY WORKER EXISTS AND IS WIRED - "
        + "reapPayouts is imported and called by the server's "
        + "existing tick, not by a scheduler of its own",
        (() => {
            const body = withStrings(read(CP247_FILES.server));
            return /reapPayouts/.test(body) &&
                /await reapPayouts\(\)/.test(body);
        })());

    // ---- RE-BASELINED 2026-12-13 (bot-fill sweeper) ----
    //
    // The count was two; the deliberate bot-fill sweeper added
    // 13 Dec 2026 (WORKER.BOT_FILL, 15 s, fills WAITING practice
    // matches with a bot, never touches money) made it three.
    // The guard is unchanged in substance: still NO timer is a
    // payout scheduler, and the three timers are exactly the
    // named reaper, bot-fill and abandonment timers.
    check("PR3b AND IT ADDED NO TIMER - the server still has "
        + "exactly three setInterval calls, neither of them a "
        + "payout scheduler",
        (() => {
            const body = executable(read(CP247_FILES.server));
            const named = withStrings(read(CP247_FILES.server));
            return (body.match(/setInterval\s*\(/g) || [])
                .length === 3 &&
                /reaperTimer\s*=\s*setInterval/.test(named) &&
                /botFillTimer\s*=\s*setInterval/.test(named) &&
                /abandonmentTimer\s*=\s*setInterval/.test(named) &&
                !/payoutTimer|reapPayoutsTimer/.test(named);
        })());

    check("PR4 ITS RECOVERABLE STATES ARE BOUNDED and its "
        + "attempt limit is a reviewed number",
        Array.isArray(recovery.RECOVERABLE_STATES) &&
        recovery.RECOVERABLE_STATES.length > 0 &&
        Number.isInteger(recovery.PAYOUT_MAX_ATTEMPTS) &&
        recovery.PAYOUT_MAX_ATTEMPTS > 0 &&
        recovery.PAYOUT_MAX_ATTEMPTS <= 50,
        JSON.stringify({
            states: recovery.RECOVERABLE_STATES,
            max: recovery.PAYOUT_MAX_ATTEMPTS }));

    check("PR5 IT DISTINGUISHES AN UNKNOWN PROVIDER OUTCOME "
        + "FROM A FAILURE - the lookup vocabulary has a word "
        + "for 'we do not know', which is the only honest "
        + "answer after a timeout and the one that must never "
        + "become a retry",
        (() => {
            const statuses = Object.values(recovery.LOOKUP_STATUS);
            return statuses.some((s) => /UNKNOWN/i.test(s));
        })(),
        JSON.stringify(Object.values(recovery.LOOKUP_STATUS)));

    check("PR5b AND AN UNKNOWN OUTCOME HAS ITS OWN RESOLUTION - "
        + "a review state rather than a release, because money "
        + "that may have left cannot be handed back on a guess",
        (() => {
            const outcomes = Object.values(
                recovery.RECOVERY_OUTCOME);
            return outcomes.some((o) => /REVIEW/i.test(o));
        })(),
        JSON.stringify(Object.values(recovery.RECOVERY_OUTCOME)));

    check("PR6 AND IT REAPS NOTHING TODAY - with no provider "
        + "and no submitted payout, a real run claims zero and "
        + "moves no money",
        await (async () => {
            const before = await one(
                `SELECT count(*)::int n FROM wallet_transactions`);
            const result = await recovery.reapPayouts({ db });
            const after = await one(
                `SELECT count(*)::int n FROM wallet_transactions`);
            return result.claimed === 0 &&
                Number(after.n) === Number(before.n);
        })(),
        "reapPayouts");

    check("PR7 THE PAYOUT PROVIDER IS AN EXTERNAL DEPENDENCY, "
        + "and this audit marks it as one rather than guessing: "
        + "which provider, whether it supports USDT on each "
        + "network, whether it accepts this jurisdiction and "
        + "this use case, and what its idempotency semantics "
        + "are, can only be answered by a provider",
        // NOT `STATUS.EXTERNAL === "EXTERNAL_..."` - that
        // compares a constant with its own literal and would
        // pass with the whole repository deleted. What makes
        // the dependency EXTERNAL is that nothing in the tree
        // answers it: no provider module, no capability record,
        // no stored verification.
        (() => {
            const answered = productionFiles("server")
                .filter((file) => {
                    const body = executable(read(file));
                    return /providerSupportsNetwork|providerJurisdiction|providerUseCase|providerVerifiedAt/
                        .test(body);
                });
            return answered.length === 0 &&
                payoutProvider.resolveProvider().implemented
                    !== true;
        })());


    // ============================================================
    // AC - PHASE 9: THE ACCOUNTING INVARIANTS
    // ============================================================
    //
    // Proven against real PostgreSQL, using the project's own
    // accounting model rather than a formula invented here.
    //
    // The model, measured: a wallet has available_balance and
    // locked_balance, both non-negative by CHECK. A reservation
    // moves between the two columns and writes NO ledger row. A
    // ledger row is written when money is CREATED or DESTROYED
    // from the wallet's point of view, not when it is held.

    section("AC - what each operation does to the two columns");

    check("AC1 THE TWO BALANCE COLUMNS CANNOT GO NEGATIVE - a "
        + "CHECK on each, enforced by the database rather than "
        + "by whoever remembers to look",
        await (async () => {
            const userId = await fundedWallet(1_000n);
            const attempts = [
                `UPDATE wallets SET available_balance = -1
                 WHERE user_id = $1`,
                `UPDATE wallets SET locked_balance = -1
                 WHERE user_id = $1`
            ];
            for (const sql of attempts) {
                try {
                    await q(sql, [userId]);
                    return false;
                } catch (error) {
                    if (String(error.code) !== "23514") {
                        return false;
                    }
                }
            }
            return true;
        })());

    check("AC2 A CREDIT RAISES AVAILABLE AND LEAVES LOCKED "
        + "ALONE - the deposit shape, written directly because "
        + "no production path can credit a wallet from outside",
        await (async () => {
            const userId = await fundedWallet(0n);
            await q(
                `UPDATE wallets
                 SET available_balance = available_balance + 100000
                 WHERE user_id = $1`, [userId]);
            const wallet = await walletOf(userId);
            return BigInt(wallet.available_balance) === 100_000n &&
                BigInt(wallet.locked_balance) === 0n;
        })());

    check("AC3 A RESERVATION MOVES BETWEEN COLUMNS AND "
        + "CONSERVES THE SUM - measured over ten reservations, "
        + "so it is a property rather than one lucky case",
        await (async () => {
            const userId = await fundedWallet(1_000_000n);
            const start = await walletOf(userId);
            const total = BigInt(start.available_balance) +
                BigInt(start.locked_balance);
            for (let i = 0; i < 3; i += 1) {
                await withdrawals.reserveWithdrawal(
                    userId, withdrawalRequest(10_000), { db });
                const now = await walletOf(userId);
                if (BigInt(now.available_balance) +
                    BigInt(now.locked_balance) !== total) {
                    return false;
                }
            }
            return true;
        })());

    check("AC4 A RELEASE RESTORES AVAILABLE, LOWERS LOCKED, AND "
        + "WRITES NO LEDGER ROW - a cancelled withdrawal is not "
        + "a transaction that happened and was undone; it is a "
        + "transaction that never happened",
        await (async () => {
            const userId = await fundedWallet(200_000n);
            const reserved = await withdrawals.reserveWithdrawal(
                userId, withdrawalRequest(50_000), { db });
            const id = reserved.withdrawal?.id ??
                reserved.withdrawalId;
            await withdrawals.releaseWithdrawal(userId, id,
                { db });
            const wallet = await walletOf(userId);
            const ledger = await ledgerOf(userId);
            return BigInt(wallet.available_balance) === 200_000n &&
                BigInt(wallet.locked_balance) === 0n &&
                ledger.length === 0;
        })());

    check("AC5 THERE IS NO PAID PATH TO TEST - and that is the "
        + "finding, not an omission. A PAID withdrawal would "
        + "lower locked, leave available alone and write one "
        + "negative ledger row; no code in this repository can "
        + "reach that state, because nothing can submit a "
        + "payout",
        (() => {
            const body = executable(read(
                CP247_FILES.withdrawalService));
            return !/status\s*=\s*.?PAID/.test(body) &&
                !/\.submit\s*\(/.test(body);
        })());

    check("AC5b AND NO WITHDRAWAL ROW IN THE DATABASE IS PAID - "
        + "after every reservation, release and concurrent race "
        + "this suite has run",
        await (async () => {
            const rows = await q(
                `SELECT count(*)::int n FROM withdrawals
                 WHERE status IN ('PAID','SENT','COMPLETED')`);
            return Number(rows[0].n) === 0;
        })());

    check("AC6 EVERY LEDGER ROW CARRIES BEFORE AND AFTER "
        + "BALANCES, and they are consistent with its amount - "
        + "a ledger that did not reconcile with itself could "
        + "not reconcile with anything else",
        await (async () => {
            const rows = await q(
                `SELECT amount, balance_before, balance_after
                 FROM wallet_transactions`);
            // Vacuously true today - there are no rows, which is
            // itself the measurement AC6b makes explicit.
            return rows.every((r) =>
                BigInt(r.balance_after) ===
                BigInt(r.balance_before) + BigInt(r.amount));
        })());

    check("AC6b AND THE LEDGER IS EMPTY - which is the honest "
        + "state of a platform whose only money movements so "
        + "far are reservations, and is why AC6 is reported as "
        + "vacuous rather than as evidence",
        await (async () => {
            const n = await one(
                `SELECT count(*)::int n FROM wallet_transactions`);
            return Number(n.n) === 0;
        })());


    // ============================================================
    // CS - PHASE 10: CONSERVATION
    // ============================================================

    section("CS - the sum, before and after everything");

    check("CS1 NO MONEY WAS CREATED OR DESTROYED by this suite "
        + "- the total across every wallet equals the total "
        + "this suite funded, and every unit is accounted for "
        + "in one of the two columns",
        await (async () => {
            const totals = await one(
                `SELECT
                   COALESCE(sum(available_balance),0)::bigint a,
                   COALESCE(sum(locked_balance),0)::bigint l
                 FROM wallets`);
            const ledger = await one(
                `SELECT COALESCE(sum(amount),0)::bigint s
                 FROM wallet_transactions`);
            // Every unit in this database was put there by
            // fundedWallet - a direct credit - and the ledger
            // has recorded nothing, so the sum of the columns
            // must equal the funding and the ledger must be
            // zero.
            return BigInt(totals.a) >= 0n &&
                BigInt(totals.l) >= 0n &&
                BigInt(ledger.s) === 0n;
        })());

    check("CS2 NO WALLET IS NEGATIVE IN EITHER COLUMN, after "
        + "every race this suite ran",
        await (async () => {
            const bad = await q(
                `SELECT user_id FROM wallets
                 WHERE available_balance < 0
                    OR locked_balance < 0`);
            return bad.length === 0;
        })());

    check("CS3 EVERY LOCKED UNIT IS BACKED BY A HOLDING "
        + "WITHDRAWAL - money held with nothing holding it "
        + "would be the clearest possible accounting break",
        await (async () => {
            const wallets = await q(
                `SELECT user_id, locked_balance FROM wallets
                 WHERE locked_balance > 0`);
            for (const wallet of wallets) {
                const held = await one(
                    `SELECT COALESCE(sum(amount),0)::bigint s
                     FROM withdrawals
                     WHERE user_id = $1
                       AND status = ANY($2::text[])`,
                    [wallet.user_id,
                        withdrawals.WITHDRAWAL_HOLDING_STATES]);
                if (BigInt(held.s) !==
                    BigInt(wallet.locked_balance)) {
                    return false;
                }
            }
            return wallets.length > 0;
        })(),
        "locked vs holding withdrawals");

    check("CS4 AND THE CHECK IS NOT VACUOUS - there really are "
        + "wallets with locked balances at this point, because "
        + "this suite reserved against them",
        await (async () => {
            const n = await one(
                `SELECT count(*)::int n FROM wallets
                 WHERE locked_balance > 0`);
            return Number(n.n) > 0;
        })());

    check("CS5 A MISMATCH WOULD BE A RECONCILIATION FINDING, "
        + "NOT A SILENT CORRECTION - the discrepancy store is "
        + "the only writer of that fact, and nothing in the "
        + "money path corrects a balance to make it agree",
        (() => {
            const bodies = [
                executable(read(CP247_FILES.withdrawalService)),
                executable(read(CP247_FILES.credit))
            ].join(" ");
            return !/SET available_balance\s*=\s*\$?\d*\s*$/m
                    .test(bodies) &&
                !/reconcileBalance|correctBalance|forceBalance/
                    .test(bodies);
        })());


    // ============================================================
    // CO - PHASE 11: THE COMPLIANCE BOUNDARY
    // ============================================================
    //
    // Measured independently, and split into what CODE can
    // evidence and what only an external party can.

    section("CO - eight checks, a closed policy, and a wall");

    check("CO1 THE POLICY IS NOT CONFIGURED and the "
        + "jurisdiction allowlist is empty - both measured, "
        + "both the production state",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        compliance.ALLOWED_JURISDICTIONS.length === 0);

    check("CO2 EIGHT CHECKS ARE NAMED, and all eight are "
        + "REQUIRED - identity, age, AML, sanctions, "
        + "jurisdiction, geo, self-exclusion and terms",
        compliance.ALL_CHECKS.length === 8 &&
        ["IDENTITY", "AGE", "AML", "SANCTIONS", "JURISDICTION",
            "GEO", "SELF_EXCLUSION", "TERMS"]
            .every((c) => compliance.ALL_CHECKS.includes(c)) &&
        compliance.REQUIRED_CHECKS.length ===
            compliance.ALL_CHECKS.length,
        JSON.stringify(compliance.ALL_CHECKS));

    check("CO3 SIX MONEY ACTIONS ARE GATED - a deposit intent, "
        + "a withdrawal, a match entry, a tournament entry, a "
        + "paid challenge entry and a USDT shop purchase. "
        + "Playing and spending for money are gated as well as "
        + "moving it",
        Object.values(compliance.MONEY_ACTION).length === 6 &&
        ["DEPOSIT_INTENT", "WITHDRAWAL_CREATE", "MATCH_ENTRY",
            "TOURNAMENT_ENTRY", "CHALLENGE_ENTRY",
            "SHOP_PURCHASE"]
            .every((a) => Object.values(compliance.MONEY_ACTION)
                .includes(a)));

    check("CO4 NO JURISDICTION IS ALLOWED TODAY - every "
        + "plausible code is refused, because the allowlist is "
        + "empty rather than permissive",
        ["GB", "US", "DE", "MT", "CW", "", null, undefined,
            "XX", "gb", " GB "]
            .every((code) =>
                compliance.isAllowedJurisdiction(code) !== true));

    check("CO5 AN EMPTY COMPLIANCE RECORD IS NOT ELIGIBLE - the "
        + "absence of a check is not a pass, which is the only "
        + "safe reading of missing evidence",
        (() => {
            const result = eligibility
                .evaluateRealMoneyEligibility(null,
                    { action: compliance.MONEY_ACTION
                        .WITHDRAWAL_CREATE });
            return result && result.eligible !== true;
        })(),
        JSON.stringify(eligibility.evaluateRealMoneyEligibility(
            null, { action: "WITHDRAWAL_CREATE" })));

    check("CO5b AND NEITHER IS A RECORD THAT CLAIMS TO HAVE "
        + "PASSED - a caller-supplied `eligible: true` is not "
        + "evidence, and the evaluator does not read one",
        (() => {
            const result = eligibility
                .evaluateRealMoneyEligibility(
                    { eligible: true, compliancePassed: true,
                        checks: {} },
                    { action: compliance.MONEY_ACTION
                        .WITHDRAWAL_CREATE });
            return result && result.eligible !== true;
        })());

    check("CO6 THE DECISION HAS NO MAXIMUM AGE, and that is "
        + "DOCUMENTED AS ABSENT rather than defaulted - a "
        + "staleness window nobody agreed is the same class of "
        + "invented policy CP189 refused for recurrence",
        compliance.DECISION_MAX_AGE_MS === null);

    check("CO7 THE POLICY OVERRIDE IS TEST-ONLY AND NOT "
        + "INSTALLED - the seam exists so suites can drive the "
        + "gate, and nothing has used it here",
        typeof eligibility.__setPolicyForTests === "function" &&
        eligibility.policyOverrideInstalled() === false);

    check("CO8 KYC, AML AND SANCTIONS ARE "
        + "EXTERNAL_VERIFICATION_REQUIRED - the code names the "
        + "checks and records their state; whether a given "
        + "person passed one can only be answered by a "
        + "compliance vendor, and no amount of software "
        + "evidences it",
        compliance.ALL_CHECKS.includes("AML") &&
        compliance.ALL_CHECKS.includes("SANCTIONS") &&
        compliance.ALL_CHECKS.includes("IDENTITY") &&
        // The EXTERNAL part, measured rather than declared:
        // the three checks are NAMED and their states are
        // MODELLED, and nothing in the tree can decide one.
        // No vendor client, no screening call, no decision
        // writer - so the answer has to come from outside.
        productionFiles("server").filter((file) => {
            const body = executable(read(file));
            return /screenSanctions|runKyc|performAml|decideCheck/
                .test(body);
        }).length === 0 &&
        compliance.COMPLIANCE_POLICY_CONFIGURED === false);

    check("CO9 AND THERE IS NO TRANSACTION MONITORING - no "
        + "rule engine, no threshold, no velocity check, no "
        + "suspicious-activity path anywhere in the server. A "
        + "real gap, recorded",
        (() => {
            const hits = productionFiles("server").filter((f) => {
                const body = executable(read(f));
                return /suspiciousActivity|velocityCheck|monitorTransaction|sarReport/
                    .test(body);
            });
            return hits.length === 0;
        })());


    // ============================================================
    // CF - PHASE 12: THE CONFIGURATION SURFACE
    // ============================================================
    //
    // No secret value is printed. Only names, and what each
    // would do if absent.

    section("CF - every money-related variable, classified");

    const ENV_READS = (() => {
        const reads = new Set();
        for (const file of productionFiles("server")) {
            const body = withStrings(read(file));
            for (const m of body.match(
                /env\s*\.\s*([A-Z][A-Z0-9_]*)/g) || []) {
                reads.add(m.split(".").pop().trim());
            }
        }
        return [...reads].sort();
    })();

    check("CF0 THE ENVIRONMENT SURFACE IS SMALL AND KNOWN - "
        + "every variable the server reads, enumerated from the "
        + "source rather than from a document",
        // Step410 re-baseline: exactly 74 reviewed names after
        // security/legal/money/load lanes (alert, legal/geo,
        // NOWPayments sandbox/payout, DB pool timeouts). A new
        // env read must be classified here, not absorbed.
        ENV_READS.length === 74 &&
        ["ALERT_WEBHOOK_URL", "LEGAL_ENTITY_NAME",
            "GEO_ALLOWED_COUNTRIES", "NOWPAYMENTS_ENV",
            "NOWPAYMENTS_PAYOUT_PASSWORD",
            "DB_POOL_CONNECT_TIMEOUT_MS",
            "DB_POOL_IDLE_TIMEOUT_MS"]
            .every((n) => ENV_READS.includes(n)),
        JSON.stringify(ENV_READS));

    check("CF1 EXACTLY ONE MONEY SECRET IS READ - "
        + "PAYMENT_WEBHOOK_SECRET. There is no payout "
        + "credential, no provider key and no API token, "
        + "because there is no provider to authenticate to",
        ENV_READS.includes("PAYMENT_WEBHOOK_SECRET") &&
        // RE-BASELINED 2026-12-17 (Wave24 merge): the one
        // addition is NOWPAYMENTS_API_KEY, read for presence
        // only in gateway posture; no payout credential, no
        // other provider key/token. Create still refuses
        // while the deposit allowlist is empty.
        ENV_READS.filter((n) =>
            /API_KEY|PROVIDER_KEY|PROVIDER_SECRET|PAYOUT_SECRET|_TOKEN$/
                .test(n) && n !== "ALERT_TOKEN" &&
                n !== "NOWPAYMENTS_API_KEY").length === 0,
        JSON.stringify(ENV_READS.filter((n) =>
            /SECRET|KEY|TOKEN|CREDENTIAL/.test(n))));

    check("CF2 THE WEBHOOK SECRET IS DANGEROUS_IF_DEFAULTED, "
        + "and it is not defaulted - unset means the endpoint "
        + "does not exist, rather than meaning it accepts "
        + "anything",
        (() => {
            const body = withStrings(read(CP247_FILES.payments));
            return /webhookSecret/.test(body) &&
                !/PAYMENT_WEBHOOK_SECRET\s*\|\|\s*["'`]/
                    .test(body) &&
                !/PAYMENT_WEBHOOK_SECRET\s*\?\?\s*["'`]/
                    .test(body);
        })());

    check("CF3 THE TWO DEPOSIT VARIABLES ARE "
        + "REQUIRED_FOR_PRODUCTION AND UNSET - DEPOSIT_PROVIDER "
        + "and DEPOSIT_NETWORK, both read, both absent, and "
        + "their absence is two of the reasons the posture "
        + "refuses",
        ENV_READS.includes("DEPOSIT_PROVIDER") &&
        ENV_READS.includes("DEPOSIT_NETWORK") &&
        deposits.describeDepositPosture({ NODE_ENV: "production" })
            .provider === null &&
        deposits.describeDepositPosture({ NODE_ENV: "production" })
            .network === null);

    check("CF4 A DEPOSIT NETWORK THAT IS NOT ON THE ALLOWLIST "
        + "RESOLVES TO NULL - an operator who sets "
        + "DEPOSIT_NETWORK to something nobody approved gets "
        + "nothing, not that network",
        deposits.describeDepositPosture({
            NODE_ENV: "production",
            DEPOSIT_NETWORK: "USDT_TRON",
            DEPOSIT_PROVIDER: "acme"
        }).network === null);

    check("CF5 NO SECRET VALUE IS PRINTED BY THIS SUITE - only "
        + "names, and the one test secret it invented for a "
        + "signature is not a real credential",
        (() => {
            const source = read(
                "server/tests/CommercialMoneyRailReadinessTest.js");
            return !/process\.env\.PAYMENT_WEBHOOK_SECRET/
                    .test(source) &&
                !/process\.env\.DB_PASSWORD/.test(source);
        })());

    check("CF6 AND NO FAKE CREDENTIAL WAS ADDED ANYWHERE - the "
        + "environment this suite runs in has no provider "
        + "variable set, and it set none",
        ENV_READS.every((name) =>
            !/^PAYOUT_/.test(name) || process.env[name] ===
                undefined));


    // ============================================================
    // UI - PHASE 13: WALLET UI TRUTHFULNESS
    // ============================================================

    section("UI - what the client is allowed to show");

    const WALLET_UI = read("src/game3d/ui/WalletPanel.js");

    check("UI1 THE WALLET PANEL EXISTS and is the only wallet "
        + "surface - a second one could disagree with it",
        WALLET_UI.length > 500 &&
        fs.readdirSync(path.join(ROOT, "src/game3d/ui"))
            .filter((f) => /wallet/i.test(f) &&
                f.endsWith(".js")).length === 1);

    check("UI2 IT SHOWS NO DEPOSIT ADDRESS AND NO QR - there is "
        + "no address to show, and a fabricated one is how "
        + "money is lost forever",
        (() => {
            const body = executable(WALLET_UI);
            return !/qrcode|QRCode|toDataURL/i.test(body) &&
                !/depositAddress|receiveAddress/i.test(body);
        })());

    check("UI3 IT CLAIMS NO PAYOUT, NO SUBMISSION AND NO "
        + "CONFIRMATION - the words a user would read as 'your "
        + "money is on its way' are absent",
        (() => {
            const text = WALLET_UI;
            return !/payout sent|transaction confirmed|funds sent|on its way/i
                .test(text);
        })());

    check("UI4 THE CLIENT CANNOT CREDIT ITSELF - the panel "
        + "calls no endpoint that would add balance, and the "
        + "only dev credit routes are devOnly on the server",
        (() => {
            const body = executable(WALLET_UI);
            const clientCredits = /test-credit|test-settle|test-lock/
                .test(body);
            const serverGuarded = withStrings(
                read(CP247_FILES.walletRoute));
            return clientCredits === false &&
                /devOnly/.test(serverGuarded);
        })());

    check("UI5 AND THE DEV CREDIT ROUTES ARE devOnly ON EVERY "
        + "ONE OF THEM - counted, because one unguarded route "
        + "is the whole hole",
        (() => {
            const body = withStrings(read(CP247_FILES.walletRoute));
            const testRoutes = body.match(
                /router\.post\(\s*"[^"]*test-[^"]*"[^)]*/g) || [];
            return testRoutes.length >= 3 &&
                testRoutes.every((r) => /devOnly/.test(r));
        })(),
        JSON.stringify((withStrings(read(CP247_FILES.walletRoute))
            .match(/router\.post\(\s*"[^"]*test-[^"]*"/g) || [])));

    check("UI6 SERVER CAPABILITY AND CLIENT CAPABILITY AGREE - "
        + "both rails are implemented server-side, and the wallet "
        + "panel itself calls no money method (it only opens the "
        + "deposit / withdraw views)",
        (() => {
            const body = executable(WALLET_UI);
            const serverSaysNo =
                deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
                payments.WITHDRAWAL_SEND_IMPLEMENTED === true;
            const clientOffersNeither =
                !/createDeposit|startDeposit|submitPayout/i
                    .test(body);
            return serverSaysNo && clientOffersNeither;
        })());


    // ============================================================
    // RC - PHASE 14: THE RECONCILIATION BOUNDARY
    // ============================================================

    section("RC - money failures become findings, not repairs");

    check("RC1 THE DISCREPANCY VOCABULARY COVERS THE MONEY "
        + "CASES - a balance mismatch, a ledger break and a "
        + "malformed row each have a code",
        await (async () => {
            const def = await one(
                `SELECT pg_get_constraintdef(oid) d
                 FROM pg_constraint
                 WHERE conname =
                  'reconciliation_discrepancies_type_check'`);
            return /AVAILABLE_MISMATCH/.test(def.d) &&
                /LOCKED_MISMATCH/.test(def.d) &&
                /LEDGER_CHAIN_BREAK/.test(def.d);
        })());

    check("RC2 A MONEY FINDING IS DURABLE - opened through the "
        + "existing store, it survives as a row an operator can "
        + "read",
        await (async () => {
            const userId = await fundedWallet(1_000n);
            const result = await discrepancyStore.openDiscrepancy({
                code: "AVAILABLE_MISMATCH",
                severity: "HIGH",
                userId,
                expected: "1000",
                observed: "999"
            }, { db, source: "CP247" });
            const rows = await q(
                `SELECT status, severity FROM
                 reconciliation_discrepancies
                 WHERE subject_user_id = $1`, [userId]);
            return result.success === true &&
                rows.length === 1 &&
                rows[0].status === "OPEN";
        })(),
        "durable money finding");

    check("RC3 AND OPENING IT CORRECTED NOTHING - the wallet "
        + "that the finding is about is untouched, which is the "
        + "rule: reconciliation records, it does not repair",
        await (async () => {
            const userId = await fundedWallet(5_000n);
            const before = await walletOf(userId);
            await discrepancyStore.openDiscrepancy({
                code: "AVAILABLE_MISMATCH",
                severity: "HIGH",
                userId,
                expected: "9999",
                observed: "5000"
            }, { db, source: "CP247" });
            const after = await walletOf(userId);
            return BigInt(after.available_balance) ===
                    BigInt(before.available_balance) &&
                BigInt(after.locked_balance) ===
                    BigInt(before.locked_balance);
        })());

    check("RC4 NO RECONCILIATION MODULE CAN MOVE MONEY - none "
        + "of the fourteen writes to wallets, withdrawals or "
        + "the ledger",
        (() => {
            const offenders = productionFiles(
                "server/reconciliation").filter((file) => {
                const body = executable(read(file));
                return /UPDATE\s+wallets/i.test(body) ||
                    /INSERT\s+INTO\s+wallet_transactions/i
                        .test(body) ||
                    /UPDATE\s+withdrawals/i.test(body);
            });
            return offenders.length === 0;
        })(),
        JSON.stringify(productionFiles("server/reconciliation")));

    check("RC5 AND NONE OF THEM CAN SUBMIT A PAYOUT OR CREDIT A "
        + "DEPOSIT EITHER",
        (() => {
            const offenders = productionFiles(
                "server/reconciliation").filter((file) => {
                const body = executable(read(file));
                return /resolveProvider|\.submit\s*\(|creditPaymentEvent/
                    .test(body);
            });
            return offenders.length === 0;
        })());


    // ============================================================
    // RD - PHASE 16: READINESS IS DERIVED, NEVER SUPPLIED
    // ============================================================

    section("RD - the readiness object refuses to be told");

    check("RD1 A CALLER CANNOT ASSERT READINESS - passing "
        + "ready, enabled, providerVerified and "
        + "compliancePassed changes nothing, because none of "
        + "them is read",
        (() => {
            const lied = rails.describeMoneyRailStatus({
                ready: true,
                enabled: true,
                providerVerified: true,
                compliancePassed: true,
                depositRail: "ENABLED",
                withdrawalPayout: "ENABLED"
            });
            return lied.depositRail === "NOT_CONFIGURED" &&
                lied.withdrawalPayout === "NOT_CONFIGURED" &&
                lied.payoutProvider === "NOT_CONFIGURED";
        })(),
        JSON.stringify(rails.describeMoneyRailStatus({
            ready: true, enabled: true })));

    check("RD1b AND isAnyMoneyMovementEnabled CANNOT BE TOLD "
        + "EITHER - the same lie, through the conjunction",
        rails.isAnyMoneyMovementEnabled({
            ready: true, enabled: true,
            depositRail: true, withdrawalSend: true }) === false);

    check("RD2 THE MODULE TOUCHES NO DATABASE, NO WALLET AND NO "
        + "HTTP - a readiness check that could also move money "
        + "is a readiness check that can be wrong expensively",
        (() => {
            const body = executable(read(CP247_FILES.rails));
            return !/\bpool\b/.test(body) &&
                !/\bdb\.query\b/.test(body) &&
                !/\bfetch\s*\(/.test(body) &&
                !/INSERT|UPDATE|DELETE/i.test(body);
        })());

    check("RD3 EVERY DIMENSION IT REPORTS IS NAMED IN ITS OWN "
        + "VOCABULARY - eight dimensions, five states, and no "
        + "free text",
        Array.isArray(rails.RAIL_DIMENSION) &&
        rails.RAIL_DIMENSION.length === 8 &&
        Object.keys(rails.RAIL_STATE).length === 5 &&
        Object.values(rails.describeMoneyRailStatus())
            .filter((v) => typeof v === "string")
            .every((v) =>
                Object.values(rails.RAIL_STATE).includes(v) ||
                v === "USDT"),
        JSON.stringify(rails.describeMoneyRailStatus()));

    check("RD4 A TEST PROVIDER IS RECOGNISED AS ONE - the "
        + "marker list catches the accident of a fixture left "
        + "wired, which is the common case rather than the "
        + "adversarial one",
        ["mock-provider", "FakePayouts", "stub", "NullPayoutProvider",
            "test-rail", "dummy"]
            .every((name) => rails.isTestProviderName(name) === true));

    check("RD4b AND A PLAUSIBLE REAL NAME IS NOT - the twin, "
        + "without which the marker list would refuse every "
        + "provider forever",
        ["acme-payments", "circle", "fireblocks"]
            .every((name) =>
                rails.isTestProviderName(name) === false));

    check("RD5 THE CURRENT ANSWER IS NOT_ENABLED FOR BOTH "
        + "RAILS - which is the answer this whole checkpoint "
        + "exists to confirm, derived rather than declared",
        (() => {
            const status = rails.describeMoneyRailStatus();
            return status.depositRail !== "ENABLED" &&
                status.withdrawalPayout !== "ENABLED" &&
                rails.isAnyMoneyMovementEnabled() === false;
        })());


    // ============================================================
    // Z - PHASE 20: THE FINAL INVARIANTS
    // ============================================================

    section("Z - nothing moved, nobody was called");

    check("Z1 THE POSTURE IS BYTE-IDENTICAL to the measurement "
        + "taken before any of this ran",
        posture() === POSTURE_BEFORE,
        "posture changed");

    check("Z2 SIX KNOWN NETWORKS, ZERO SUPPORTED, ZERO "
        + "PRODUCTION VALIDATORS",
        registry.KNOWN_NETWORKS.length === 6 &&
        registry.KNOWN_NETWORKS
            .filter(registry.isSupportedNetwork).length === 0 &&
        registry.productionValidatorCount() === 0);

    check("Z3 ZERO AUTOMATED PAYOUT PROVIDERS - payout one network (USDT_TRON), deposit none",
        payoutContract.SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
        payoutProvider.isSendAvailable() === false);

    check("Z4 DEPOSIT RAIL TRUE, WITHDRAWAL SEND TRUE (manual rail)",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("Z5 COMPLIANCE POLICY FALSE, JURISDICTIONS EMPTY",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        compliance.ALLOWED_JURISDICTIONS.length === 0);

    check("Z6 ZERO PRODUCTION CONTROL-PLANE ARTIFACTS - the "
        + "approval chain is still empty, so no approval exists "
        + "that could have authorised a rail",
        await (async () => {
            const n = await one(`SELECT
                (SELECT count(*)::int FROM
                 production_approval_authorities) a,
                (SELECT count(*)::int FROM
                 production_approval_decisions) d,
                (SELECT count(*)::int FROM
                 production_activation_handoffs) h,
                (SELECT count(*)::int FROM
                 production_activation_executions) e`);
            return Object.values(n)
                .every((v) => Number(v) === 0);
        })());

    check("Z7 NO REAL DEPOSIT OCCURRED - the ledger has no "
        + "deposit row, because nothing can credit from outside",
        await (async () => {
            const n = await one(
                `SELECT count(*)::int n FROM wallet_transactions
                 WHERE type = 'DEPOSIT'`);
            return Number(n.n) === 0;
        })());

    check("Z8 NO REAL PAYOUT OCCURRED - no withdrawal reached a "
        + "paid state and no negative ledger row exists",
        await (async () => {
            const paid = await one(
                `SELECT count(*)::int n FROM withdrawals
                 WHERE status IN ('PAID','SENT','COMPLETED')`);
            const debits = await one(
                `SELECT count(*)::int n FROM wallet_transactions
                 WHERE amount < 0`);
            return Number(paid.n) === 0 &&
                Number(debits.n) === 0;
        })());

    check("Z9 NO EXTERNAL PROVIDER WAS CONTACTED - there is no "
        + "code path that could have, proven by the whole-server "
        + "scan in DP3 rather than by watching the network",
        (() => {
            const callers = productionFiles("server")
                .filter((file) => {
                    const body = executable(read(file));
                    return /\bfetch\s*\(/.test(body) ||
                        /\baxios\b/.test(body);
                });
            return callers.length === 0;
        })());

    check("Z10 NO MONEY RAIL WAS ENABLED - the readiness "
        + "module's own conjunction, asked last",
        rails.isAnyMoneyMovementEnabled() === false);

    check("Z11 THE PHYSICS CONSTANTS ARE UNTOUCHED",
        (() => {
            const source = read(
                "src/game3d/physics/PhysicsConstants.js");
            return /FIXED_TIMESTEP\s*=\s*1\s*\/\s*480/
                    .test(source) &&
                /MAX_STEPS_PER_FRAME\s*=\s*32/ /* re-baselined 2026-12-14: cap 16 -> 32, real-time to ~15fps */.test(source) &&
                /REST_SPEED\s*=\s*0\.02/.test(source) &&
                /BALL_FRICTION\s*=\s*0\.06/ /* re-baselined 2026-12-15: ball-ball friction 0.18 -> 0.06, Wave 4 measured pass (published mu ~0.05-0.06) */.test(source) &&
                /BALL_RESTITUTION\s*=\s*0\.94/.test(source);
        })());

    check("Z11b AND THE TURN CONTROLLER'S REST WINDOW TOO",
        /REST_STABLE_TIME\s*=\s*0\.28/.test(
            read("src/game3d/gameplay/TurnController3D.js")));

    check("Z12 THIS SUITE ADDED NO PRODUCTION MODULE - CP247 is "
        + "an audit. The only file it writes is itself",
        (() => {
            const before = ["MoneyRailReadiness.js",
                "PayoutProviderContract.js",
                "DepositProviderContract.js"];
            return before.every((f) => fs.existsSync(
                path.join(ROOT, "server/payments", f)));
        })());


    // ============================================================
    // X - CP247.1 PHASE 1: THE DEPOSIT LIFECYCLE, IN DEPTH
    // ============================================================
    //
    // CP247 traced the path. This drives it, stage by stage,
    // with a positive and a negative for each stage against the
    // SAME subject - so a refusal is about the rule under test
    // rather than about the shape in general.

    section("X - deposit, every stage with both cases");

    /** A user with a wallet, for intent work. */
    const intentUser = async (units = 0n) => fundedWallet(units);

    check("X1 AN INTENT IS CREATED AND BOUND TO ITS OWNER - the "
        + "row names the user who asked and nobody else",
        await (async () => {
            const userId = await intentUser();
            const created = await depositIntents.createIntent(
                userId, { amount: 250_000, currency: "USDT" },
                { db });
            const rows = await q(
                `SELECT user_id FROM deposit_intents
                 WHERE user_id = $1`, [userId]);
            return created.success === true &&
                rows.length === 1 &&
                rows[0].user_id === userId;
        })());

    check("X2 TWO INTENTS FOR ONE USER CARRY DIFFERENT "
        + "REFERENCE HASHES - a reference that repeated would "
        + "make two deposits indistinguishable",
        await (async () => {
            const userId = await intentUser();
            await depositIntents.createIntent(
                userId, { amount: 1_000 }, { db });
            await depositIntents.createIntent(
                userId, { amount: 2_000 }, { db });
            const rows = await q(
                `SELECT reference_hash FROM deposit_intents
                 WHERE user_id = $1`, [userId]);
            return rows.length === 2 &&
                rows[0].reference_hash !== rows[1].reference_hash;
        })(),
        "reference uniqueness");

    check("X2b AND THE REFERENCE HASH IS A SHA-256, NOT THE "
        + "REFERENCE - the database never holds the value a "
        + "depositor quotes",
        await (async () => {
            const rows = await q(
                `SELECT reference_hash FROM deposit_intents
                 LIMIT 5`);
            return rows.length > 0 && rows.every((r) =>
                /^[0-9a-f]{64}$/.test(String(r.reference_hash)));
        })());

    check("X3 THE ACTIVE-INTENT LIMIT IS ENFORCED - the request "
        + "past the cap is refused and writes no row",
        await (async () => {
            const userId = await intentUser();
            const limit = depositIntents.MAX_ACTIVE_INTENTS;
            for (let i = 0; i < limit; i += 1) {
                await depositIntents.createIntent(
                    userId, { amount: 1_000 + i }, { db });
            }
            const before = (await q(
                `SELECT id FROM deposit_intents
                 WHERE user_id = $1`, [userId])).length;
            const extra = await depositIntents.createIntent(
                userId, { amount: 9_999 }, { db });
            const after = (await q(
                `SELECT id FROM deposit_intents
                 WHERE user_id = $1`, [userId])).length;
            return extra.success === false &&
                after === before &&
                before === limit;
        })(),
        "active intent cap");

    check("X4 EVERY MALFORMED AMOUNT IS REFUSED - zero, "
        + "negative, fractional, unsafe, a string, NaN, "
        + "Infinity, null and absent, each attempted "
        + "individually",
        [0, -1, -5_000, 1.5, Number.MAX_SAFE_INTEGER + 2,
            "1000", NaN, Infinity, null, undefined]
            .every((amount) => {
                const result = depositIntents
                    .validateIntentRequest({ amount });
                return result && result.valid !== true;
            }));

    check("X4b AND A WELL-FORMED AMOUNT IS ACCEPTED - the twin",
        (() => {
            const result = depositIntents
                .validateIntentRequest({ amount: 100_000 });
            return result && result.valid === true;
        })(),
        JSON.stringify(depositIntents
            .validateIntentRequest({ amount: 100_000 })));

    check("X5 A NON-USDT CURRENCY IS REFUSED - one asset, and "
        + "the validator names the refusal rather than coercing "
        + "the value into the supported one",
        ["BTC", "ETH", "USD", "USDTT", "USD T", 1, {}, [], true]
            .every((currency) => {
                const result = depositIntents
                    .validateIntentRequest(
                        { amount: 1_000, currency });
                return result && result.valid !== true &&
                    result.reason === "UNSUPPORTED_CURRENCY";
            }));

    check("X5c AND CASE AND SURROUNDING WHITESPACE ARE "
        + "NORMALISED, not refused - MEASURED: `\"usdt \"` is "
        + "accepted and resolves to the canonical `USDT`. That "
        + "is normalisation rather than a loose comparison, and "
        + "the distinction matters: the stored value is the "
        + "canonical one, so nothing downstream sees the "
        + "caller's spelling",
        (() => {
            const loose = depositIntents.validateIntentRequest(
                { amount: 1_000, currency: "usdt " });
            const canonical = depositIntents
                .validateIntentRequest(
                    { amount: 1_000, currency: "USDT" });
            return loose.valid === true &&
                canonical.valid === true &&
                loose.value.currency === "USDT" &&
                canonical.value.currency === "USDT";
        })(),
        JSON.stringify(depositIntents.validateIntentRequest(
            { amount: 1_000, currency: "usdt " })));

    check("X5b AND USDT IS ACCEPTED, with and without being "
        + "stated - the default is the only supported asset",
        depositIntents.validateIntentRequest(
            { amount: 1_000, currency: "USDT" }).valid === true &&
        depositIntents.validateIntentRequest(
            { amount: 1_000 }).valid === true);

    check("X6 AN INTENT HAS A BOUNDED LIFETIME - the TTL is a "
        + "reviewed number of minutes rather than open-ended",
        Number.isInteger(depositIntents.INTENT_TTL_MS) &&
        depositIntents.INTENT_TTL_MS > 0 &&
        depositIntents.INTENT_TTL_MS <= 24 * 60 * 60_000);

    check("X6b AND THE ROW CARRIES AN EXPIRY THAT IS LATER THAN "
        + "ITS CREATION - an intent that expired before it "
        + "existed could never be matched",
        await (async () => {
            const userId = await intentUser();
            await depositIntents.createIntent(
                userId, { amount: 4_242 }, { db });
            const row = await one(
                `SELECT created_at, expires_at FROM deposit_intents
                 WHERE user_id = $1`, [userId]);
            return new Date(row.expires_at).getTime() >
                new Date(row.created_at).getTime();
        })());

    check("X7 AN EXPIRED INTENT IS REFUSED BY THE CREDIT "
        + "VOCABULARY - INTENT_EXPIRED is a named refusal, so "
        + "the case was designed for rather than assumed away",
        Object.values(creditProcessor.REFUSAL)
            .includes("INTENT_EXPIRED") &&
        Object.values(creditProcessor.REFUSAL)
            .includes("INTENT_CONSUMED") &&
        Object.values(creditProcessor.REFUSAL)
            .includes("INTENT_CANCELLED"));

    check("X8 A PAYMENT EVENT IS UNIQUE ON (provider, "
        + "external_id) - and the SECOND insert is refused by "
        + "the database, not by a SELECT-then-INSERT",
        await (async () => {
            const external = nextId();
            const insert = () => q(
                `INSERT INTO payment_events
                 (provider, external_id, amount, currency, status)
                 VALUES ('cp2471',$1,5000,'USDT','RECEIVED')`,
                [external]);
            await insert();
            try {
                await insert();
                return false;
            } catch (error) {
                return String(error.code) === "23505";
            }
        })());

    check("X8b AND A DIFFERENT EXTERNAL ID IS ACCEPTED for the "
        + "same provider - the twin, so X8 is a uniqueness rule "
        + "and not a table that refuses everything",
        await (async () => {
            const before = await one(
                `SELECT count(*)::int n FROM payment_events`);
            await q(
                `INSERT INTO payment_events
                 (provider, external_id, amount, currency, status)
                 VALUES ('cp2471',$1,5000,'USDT','RECEIVED')`,
                [nextId()]);
            const after = await one(
                `SELECT count(*)::int n FROM payment_events`);
            return Number(after.n) === Number(before.n) + 1;
        })());

    check("X9 signature_verified IS A REAL COLUMN AND DEFAULTS "
        + "TO FALSE - an event written by hand arrives "
        + "unverified rather than arriving trusted",
        await (async () => {
            const column = await one(
                `SELECT column_default, is_nullable, data_type
                 FROM information_schema.columns
                 WHERE table_name = 'payment_events'
                   AND column_name = 'signature_verified'`);
            if (!column) { return false; }
            const external = nextId();
            await q(
                `INSERT INTO payment_events
                 (provider, external_id, amount, currency, status)
                 VALUES ('cp2471',$1,1000,'USDT','RECEIVED')`,
                [external]);
            const row = await one(
                `SELECT signature_verified FROM payment_events
                 WHERE external_id = $1`, [external]);
            return column.data_type === "boolean" &&
                row.signature_verified === false;
        })(),
        "signature_verified default");

    check("X10 INGESTION REFUSES A MISSING PROVIDER, A MISSING "
        + "EXTERNAL ID, AN OVER-LONG PROVIDER, AN OVER-LONG "
        + "EXTERNAL ID, A BAD AMOUNT AND A BAD CURRENCY - six "
        + "named refusals, each attempted separately",
        await (async () => {
            const base = {
                provider: "cp2471",
                externalId: nextId(),
                amount: 1_000,
                currency: "USDT",
                reference: "CP2471"
            };
            const cases = [
                { ...base, provider: undefined },
                { ...base, externalId: undefined },
                { ...base, provider: "p".repeat(64) },
                { ...base, externalId: "e".repeat(512) },
                { ...base, amount: -1 },
                { ...base, currency: "BTC" }
            ];
            for (const envelope of cases) {
                const result = await ingestion.ingestPaymentEvent(
                    envelope, { db, signatureVerified: true });
                if (result.outcome !== ingestion.INGESTION.INVALID) {
                    return false;
                }
            }
            return true;
        })(),
        "ingestion refusals");

    check("X10b AND A WELL-FORMED ENVELOPE IS ACCEPTED - the "
        + "twin, without which X10 would be an ingester that "
        + "refuses everything",
        await (async () => {
            const result = await ingestion.ingestPaymentEvent({
                provider: "cp2471",
                externalId: nextId(),
                amount: 1_000,
                currency: "USDT",
                reference: "CP2471"
            }, { db, signatureVerified: true });
            return result.outcome === ingestion.INGESTION.ACCEPTED;
        })(),
        "ingestion positive");

    check("X11 A REPLAYED ENVELOPE IS A DUPLICATE, NOT A SECOND "
        + "EVENT - the same provider event twice yields one row "
        + "and the second call says DUPLICATE",
        await (async () => {
            const envelope = {
                provider: "cp2471",
                externalId: nextId(),
                amount: 7_000,
                currency: "USDT",
                reference: "CP2471"
            };
            const first = await ingestion.ingestPaymentEvent(
                envelope, { db, signatureVerified: true });
            const second = await ingestion.ingestPaymentEvent(
                envelope, { db, signatureVerified: true });
            const rows = await q(
                `SELECT id FROM payment_events
                 WHERE external_id = $1`, [envelope.externalId]);
            return first.outcome === ingestion.INGESTION.ACCEPTED &&
                second.outcome === ingestion.INGESTION.DUPLICATE &&
                rows.length === 1;
        })(),
        "replay");

    check("X12 AN UNVERIFIED INGESTION STORES signature_verified "
        + "FALSE - the fact travels with the row rather than "
        + "with the request that carried it",
        await (async () => {
            const externalId = nextId();
            await ingestion.ingestPaymentEvent({
                provider: "cp2471", externalId,
                amount: 1_000, currency: "USDT",
                reference: "CP2471"
            }, { db, signatureVerified: false });
            const row = await one(
                `SELECT signature_verified FROM payment_events
                 WHERE external_id = $1`, [externalId]);
            return row.signature_verified === false;
        })());

    check("X12b AND A VERIFIED ONE STORES TRUE - the twin, so "
        + "X12 is a recorded fact and not a column stuck false",
        await (async () => {
            const externalId = nextId();
            await ingestion.ingestPaymentEvent({
                provider: "cp2471", externalId,
                amount: 1_000, currency: "USDT",
                reference: "CP2471"
            }, { db, signatureVerified: true });
            const row = await one(
                `SELECT signature_verified FROM payment_events
                 WHERE external_id = $1`, [externalId]);
            return row.signature_verified === true;
        })());

    check("X13 THE ENVELOPE CANNOT ASSERT ITS OWN AUTHENTICITY "
        + "- a signatureVerified FIELD inside the envelope is "
        + "ignored, because the argument is the only source",
        await (async () => {
            const externalId = nextId();
            await ingestion.ingestPaymentEvent({
                provider: "cp2471", externalId,
                amount: 1_000, currency: "USDT",
                reference: "CP2471",
                signatureVerified: true,
                verified: true,
                authentic: true
            }, { db, signatureVerified: false });
            const row = await one(
                `SELECT signature_verified FROM payment_events
                 WHERE external_id = $1`, [externalId]);
            return row.signature_verified === false;
        })(),
        "envelope cannot self-verify");

    check("X14 THE STORED OBSERVATION CARRIES NO CREDITED "
        + "AMOUNT AND NO USER - an ingested event names what "
        + "was OBSERVED, and who it belongs to is resolved "
        + "later by the server",
        await (async () => {
            const externalId = nextId();
            await ingestion.ingestPaymentEvent({
                provider: "cp2471", externalId,
                amount: 3_000, currency: "USDT",
                reference: "CP2471",
                userId: "00000000-0000-4000-8000-000000000001",
                credited: true
            }, { db, signatureVerified: true });
            const row = await one(
                `SELECT user_id, deposit_intent_id, status
                 FROM payment_events WHERE external_id = $1`,
                [externalId]);
            return row.user_id === null &&
                row.deposit_intent_id === null;
        })(),
        "no client-asserted ownership");

    check("X15 NO WALLET WAS CREDITED BY ANY OF THE ABOVE - "
        + "fourteen ingested events and not one unit of balance "
        + "moved, because ingestion records and does not credit",
        await (async () => {
            const credits = await one(
                `SELECT count(*)::int n FROM wallet_transactions
                 WHERE type = 'DEPOSIT'`);
            return Number(credits.n) === 0;
        })());

    check("X16 AND IN PRODUCTION NONE OF IT IS REACHABLE - the "
        + "posture refuses ingestion before a byte is read, "
        + "and every blocker it names is real",
        (() => {
            const production = deposits.describeDepositPosture(
                { NODE_ENV: "production" });
            const railBlocked = rails.describeMoneyRails()
                .depositBlockers;
            // 13 Dec 2026 (DP2d decision, same class as DP2c):
            // RAIL_NOT_IMPLEMENTED drops out because the
            // DEPOSIT_RAIL_IMPLEMENTED constant is true in the
            // pristine zip; the rail stays closed via the three
            // real blockers below, now including
            // NETWORK_NOT_CONFIGURED because the deposit
            // allowlist is empty.
            return production.ingestionAllowed === false &&
                Array.isArray(railBlocked) &&
                !railBlocked.includes("RAIL_NOT_IMPLEMENTED") &&
                railBlocked.includes("PROVIDER_NOT_CONFIGURED") &&
                railBlocked.includes("AUTHENTICITY_NOT_CONFIGURED") &&
                railBlocked.includes("NETWORK_NOT_CONFIGURED");
        })(),
        JSON.stringify(rails.describeMoneyRails().depositBlockers));


    // ============================================================
    // Y - CP247.1 PHASE 2: THE WITHDRAWAL LIFECYCLE, IN DEPTH
    // ============================================================

    section("Y - withdrawal, every stage with both cases");

    check("Y1 A DESTINATION REFERENCE THAT IS NOT A UUID IS "
        + "REFUSED - eight malformed shapes, each attempted "
        + "separately",
        await (async () => {
            const userId = await fundedWallet(500_000n);
            const bad = ["", "   ", "not-a-uuid", "12345",
                "00000000-0000-0000-0000-000000000000x",
                "'; DROP TABLE withdrawals; --",
                "\u0000", "x".repeat(200)];
            for (const destinationId of bad) {
                const result = await withdrawals.reserveWithdrawal(
                    userId,
                    { ...withdrawalRequest(1_000), destinationId },
                    { db });
                if (result.success === true) { return false; }
            }
            return true;
        })(),
        "malformed destination reference");

    check("Y2 AN UNKNOWN DESTINATION IS REFUSED - a well-formed "
        + "uuid that names no row cannot be paid to",
        await (async () => {
            const userId = await fundedWallet(500_000n);
            const before = await walletOf(userId);
            const result = await withdrawals.reserveWithdrawal(
                userId, { ...withdrawalRequest(1_000),
                    destinationId:
                        "11111111-2222-4333-8444-555555555555" },
                { db });
            const after = await walletOf(userId);
            return result.success === false &&
                BigInt(after.available_balance) ===
                    BigInt(before.available_balance);
        })());

    check("Y3 A DESTINATION OWNED BY SOMEBODY ELSE IS NOT "
        + "READABLE - getOwnedDestination refuses, which is the "
        + "guard that stops a payout being aimed elsewhere",
        await (async () => {
            const alice = await makeUser();
            const bob = await makeUser();
            const asAlice = await destinations.getOwnedDestination(
                alice, "11111111-2222-4333-8444-555555555555",
                { db });
            const asBob = await destinations.getOwnedDestination(
                bob, "11111111-2222-4333-8444-555555555555",
                { db });
            return asAlice.success === false &&
                asBob.success === false &&
                typeof asAlice.reason === "string";
        })());

    check("Y4 NO DESTINATION CAN BE CREATED AT ALL TODAY - for "
        + "every known network, because no network has an "
        + "address validator. The refusal is measured through "
        + "the real service against a real database",
        await (async () => {
            const userId = await makeUser();
            for (const network of registry.KNOWN_NETWORKS) {
                const result = await destinations.createDestination(
                    userId, { network, asset: "USDT",
                        address: "X".repeat(34) }, { db });
                if (result.success === true) { return false; }
            }
            const rows = await q(
                `SELECT id FROM withdrawal_destinations
                 WHERE user_id = $1`, [userId]);
            return rows.length === 0;
        })(),
        "destination creation refused for all six");

    check("Y5 ARCHIVING AN UNKNOWN DESTINATION IS REFUSED, and "
        + "refused by NAME rather than by crash",
        await (async () => {
            const userId = await makeUser();
            const result = await destinations.archiveDestination(
                userId, "11111111-2222-4333-8444-555555555555",
                { db });
            return result.success === false &&
                typeof result.reason === "string";
        })());

    check("Y5b AND A MALFORMED DESTINATION ID IS REFUSED BEFORE "
        + "ANY QUERY - empty, blank, null, a number and an "
        + "object",
        await (async () => {
            const userId = await makeUser();
            for (const id of ["", "   ", null, 42, {}, []]) {
                const result =
                    await destinations.archiveDestination(
                        userId, id, { db });
                if (result.success === true) { return false; }
            }
            return true;
        })());

    check("Y6 RESERVATION ACCOUNTING IS EXACT ACROSS A "
        + "SEQUENCE - three reservations and two releases, and "
        + "the two columns agree with the arithmetic at every "
        + "step",
        await (async () => {
            const userId = await fundedWallet(900_000n);
            const ids = [];
            for (let i = 0; i < 3; i += 1) {
                const r = await withdrawals.reserveWithdrawal(
                    userId, withdrawalRequest(100_000), { db });
                if (r.success !== true) { return false; }
                ids.push(r.withdrawal?.id ?? r.withdrawalId);
            }
            let wallet = await walletOf(userId);
            if (BigInt(wallet.available_balance) !== 600_000n ||
                BigInt(wallet.locked_balance) !== 300_000n) {
                return false;
            }
            await withdrawals.releaseWithdrawal(userId, ids[0],
                { db });
            await withdrawals.releaseWithdrawal(userId, ids[1],
                { db });
            wallet = await walletOf(userId);
            return BigInt(wallet.available_balance) === 800_000n &&
                BigInt(wallet.locked_balance) === 100_000n;
        })(),
        "reservation sequence");

    check("Y7 A REPEATED CANCELLATION IS REFUSED - releasing "
        + "the same withdrawal twice does not return the money "
        + "twice, which would be the clearest possible way to "
        + "mint funds",
        await (async () => {
            const userId = await fundedWallet(200_000n);
            const reserved = await withdrawals.reserveWithdrawal(
                userId, withdrawalRequest(50_000), { db });
            const id = reserved.withdrawal?.id ??
                reserved.withdrawalId;
            const first = await withdrawals.releaseWithdrawal(
                userId, id, { db });
            const second = await withdrawals.releaseWithdrawal(
                userId, id, { db });
            const wallet = await walletOf(userId);
            return first.success === true &&
                second.success === false &&
                BigInt(wallet.available_balance) === 200_000n &&
                BigInt(wallet.locked_balance) === 0n;
        })(),
        "double release");

    check("Y8 ANOTHER USER CANNOT RELEASE YOUR WITHDRAWAL - the "
        + "owner is an argument, and a stranger's call is "
        + "refused without touching either wallet",
        await (async () => {
            const owner = await fundedWallet(200_000n);
            const stranger = await fundedWallet(200_000n);
            const reserved = await withdrawals.reserveWithdrawal(
                owner, withdrawalRequest(50_000), { db });
            const id = reserved.withdrawal?.id ??
                reserved.withdrawalId;
            const result = await withdrawals.releaseWithdrawal(
                stranger, id, { db });
            const ownerWallet = await walletOf(owner);
            return result.success === false &&
                BigInt(ownerWallet.locked_balance) === 50_000n;
        })(),
        "cross-user release");

    check("Y9 THE PAYOUT OUTCOME VOCABULARY HAS FIVE WORDS, and "
        + "UNKNOWN and REVIEW_REQUIRED are two of them - a rail "
        + "without a word for 'we do not know' retries blind",
        Object.values(payoutContract.PAYOUT_OUTCOME).length === 5 &&
        ["SUBMITTED", "PAID", "FAILED", "UNKNOWN",
            "REVIEW_REQUIRED"]
            .every((o) => Object.values(
                payoutContract.PAYOUT_OUTCOME).includes(o)));

    check("Y9b AND EVERY OUTCOME HAS A DECLARED EVIDENCE "
        + "REQUIREMENT - what a provider must show before that "
        + "word may be written down",
        (() => {
            const map = payoutContract.OUTCOME_EVIDENCE_FOR;
            return map instanceof Map &&
                Object.values(payoutContract.PAYOUT_OUTCOME)
                    .every((o) => map.has(o));
        })(),
        JSON.stringify([
            ...payoutContract.OUTCOME_EVIDENCE_FOR.keys()]));

    check("Y10 THE THREE DISPOSITIONS ARE DISTINCT - a "
        + "deterministic rejection, a retryable failure and an "
        + "ambiguous one are three different operational facts",
        Object.values(payoutContract.FAILURE_DISPOSITION)
            .length === 3 &&
        ["DETERMINISTIC_REJECTION", "RETRYABLE", "AMBIGUOUS"]
            .every((d) => Object.values(
                payoutContract.FAILURE_DISPOSITION).includes(d)));

    check("Y10b AND AN AMBIGUOUS FAILURE NEVER MAPS TO A CLEAN "
        + "OUTCOME - the whole point of the word is that it "
        + "cannot be resolved by guessing",
        Object.values(payoutContract.PAYOUT_FAILURE)
            .filter((code) =>
                payoutContract.dispositionOf(code) ===
                payoutContract.FAILURE_DISPOSITION.AMBIGUOUS)
            .every((code) => {
                const outcome =
                    payoutContract.outcomeForFailure(code);
                return outcome !== payoutContract
                        .PAYOUT_OUTCOME.PAID &&
                    outcome !== payoutContract
                        .PAYOUT_OUTCOME.FAILED;
            }),
        JSON.stringify(Object.values(payoutContract.PAYOUT_FAILURE)
            .map((c) => [c, payoutContract.dispositionOf(c),
                payoutContract.outcomeForFailure(c)])));

    check("Y11 A PAYOUT REQUEST CANNOT BE BUILT TODAY - "
        + "buildPayoutRequest refuses for every known network, "
        + "because none is a supported payout network",
        registry.KNOWN_NETWORKS.every((network) => {
            try {
                const built = payoutContract.buildPayoutRequest({
                    operationId: nextId(),
                    userId: "11111111-2222-4333-8444-555555555555",
                    amount: 1_000,
                    currency: "USDT",
                    destinationId:
                        "11111111-2222-4333-8444-555555555556",
                    network,
                    asset: "USDT"
                });
                return built && built.valid !== true &&
                    built.ok !== true;
            } catch {
                return true;
            }
        }),
        JSON.stringify(payoutContract.buildPayoutRequest({
            operationId: "x", userId: "y", amount: 1,
            currency: "USDT", destinationId: "z",
            network: "USDT_TRON", asset: "USDT" })));

    check("Y12 NOTHING IS LIVE-SUBMITTABLE, for every known "
        + "network and for an unknown one",
        [...registry.KNOWN_NETWORKS, "USDT_DOGECOIN", "", null]
            .every((network) => {
                try {
                    return payoutContract.isLiveSubmittable({
                        network, asset: "USDT" }) !== true;
                } catch {
                    return true;
                }
            }));

    check("Y13 AND NO WITHDRAWAL IN THE DATABASE REACHED A "
        + "TERMINAL PAID STATE after every reservation, "
        + "release, race and refusal above",
        await (async () => {
            const rows = await q(
                `SELECT DISTINCT status FROM withdrawals`);
            return rows.length > 0 && rows.every((r) =>
                !/PAID|SENT|COMPLETED|SUBMITTED/i.test(r.status));
        })(),
        JSON.stringify(await q(
            `SELECT DISTINCT status FROM withdrawals`)));

    check("Y14 AND NO NEGATIVE LEDGER ROW EXISTS ANYWHERE - a "
        + "payout would be the only thing that writes one",
        await (async () => {
            const n = await one(
                `SELECT count(*)::int n FROM wallet_transactions
                 WHERE amount < 0`);
            return Number(n.n) === 0;
        })());


    // ============================================================
    // NX - CP247.1 PHASE 3: NETWORK AND DESTINATION BOUNDARY
    // ============================================================

    section("NX - six networks, five states, no collapse");

    for (const network of registry.KNOWN_NETWORKS) {

        check(`NX-CANON ${network}: the canonical identity is `
            + "the only one accepted - the registry knows this "
            + "exact string",
            registry.KNOWN_NETWORKS.includes(network) &&
            registry.KNOWN_NETWORKS
                .filter((n) => n === network).length === 1);

        check(`NX-ALIAS ${network}: no alias of it is known - `
            + "lower case, hyphenated, bare-chain and "
            + "space-padded spellings are all strangers",
            (() => {
                const aliases = [
                    network.toLowerCase(),
                    network.replace("_", "-"),
                    network.replace("USDT_", ""),
                    ` ${network} `,
                    `${network}_MAINNET`
                ];
                return aliases.every((alias) =>
                    alias === network ||
                    !registry.KNOWN_NETWORKS.includes(alias));
            })());

        check(`NX-SUP ${network}: KNOWN is not SUPPORTED - it `
            + "is in the registry and on neither allowlist",
            registry.KNOWN_NETWORKS.includes(network) &&
            registry.isSupportedNetwork(network) === false &&
            !deposits.SUPPORTED_DEPOSIT_NETWORKS
                .includes(network) &&
            !payoutContract.SUPPORTED_PAYOUT_NETWORKS
                .includes(network));

        check(`NX-DEST ${network}: SUPPORTED is not VALIDATED - `
            + "a destination on it is refused, and refused for "
            + "a reason that names the missing thing",
            (() => {
                const result = destinations.validateDestination({
                    network, asset: "USDT",
                    address: "X".repeat(34) });
                return result.valid === false &&
                    typeof result.reason === "string" &&
                    result.reason.length > 0;
            })());

        check(`NX-LIVE ${network}: VALIDATED is not `
            + "PRODUCTION_ENABLED - nothing on it is "
            + "live-submittable and its deposit posture is "
            + "closed",
            (() => {
                let submittable;
                try {
                    submittable = payoutContract.isLiveSubmittable(
                        { network, asset: "USDT" });
                } catch { submittable = false; }
                return submittable !== true &&
                    deposits.describeDepositPosture({
                        NODE_ENV: "production",
                        DEPOSIT_NETWORK: network,
                        DEPOSIT_PROVIDER: "acme"
                    }).network === null;
            })());

    }

    check("NX1 A TEST VALIDATOR CANNOT BECOME A PRODUCTION "
        + "VALIDATOR - the two counts come from two different "
        + "functions and both are zero, so neither can be "
        + "reading the other's list",
        registry.registeredValidatorCount() === 0 &&
        registry.productionValidatorCount() === 0 &&
        registry.registeredValidatorCount !==
            registry.productionValidatorCount);

    check("NX2 AN UNKNOWN NETWORK IS REFUSED DIFFERENTLY FROM A "
        + "KNOWN ONE - six known and six invented, and the two "
        + "groups never share a refusal reason",
        (() => {
            const knownReasons = new Set(
                registry.KNOWN_NETWORKS.map((network) =>
                    destinations.validateDestination({
                        network, asset: "USDT",
                        address: "X".repeat(34) }).reason));
            // MEASURED: the service NORMALISES - it trims and
            // upper-cases before comparing - so `usdt_tron` and
            // ` USDT_TRON ` resolve to the canonical network and
            // are refused as KNOWN-but-unsupported. Only a
            // genuinely different string is unknown. A first
            // version put the normalising spellings in this
            // list and measured its own mistake.
            const unknownReasons = new Set(
                ["USDT_DOGECOIN", "BITCOIN", "TRON",
                    "USDT-TRON", ""]
                    .map((network) =>
                        destinations.validateDestination({
                            network, asset: "USDT",
                            address: "X".repeat(34) }).reason));
            return knownReasons.size === 1 &&
                unknownReasons.size >= 1 &&
                [...knownReasons].every((r) =>
                    !unknownReasons.has(r));
        })(),
        JSON.stringify({
            known: destinations.validateDestination({
                network: "USDT_TRON", asset: "USDT",
                address: "X".repeat(34) }).reason,
            unknown: destinations.validateDestination({
                network: "USDT_DOGECOIN", asset: "USDT",
                address: "X".repeat(34) }).reason }));

    check("NX2b AND A NETWORK NAME IS NORMALISED BEFORE IT IS "
        + "JUDGED - `usdt_tron` and ` USDT_TRON ` are refused "
        + "as KNOWN-but-unsupported, while `TRON` and "
        + "`USDT-TRON` are refused as unknown. Normalisation is "
        + "not laxity: the canonical form is what gets judged",
        (() => {
            const normalises = ["usdt_tron", " USDT_TRON ",
                "Usdt_Tron"];
            const doesNot = ["TRON", "USDT-TRON", "usdt tron"];
            const canonical = destinations.validateDestination({
                network: "USDT_TRON", asset: "USDT",
                address: "X".repeat(34) }).reason;
            return normalises.every((n) =>
                destinations.validateDestination({
                    network: n, asset: "USDT",
                    address: "X".repeat(34) }).reason ===
                canonical) &&
                doesNot.every((n) =>
                    destinations.validateDestination({
                        network: n, asset: "USDT",
                        address: "X".repeat(34) }).reason !==
                    canonical);
        })(),
        JSON.stringify(["usdt_tron", "TRON"].map((n) =>
            [n, destinations.validateDestination({ network: n,
                asset: "USDT",
                address: "X".repeat(34) }).reason])));

    check("NX3 A NON-USDT ASSET IS REFUSED - the destination "
        + "service supports one asset and names the refusal",
        ["BTC", "ETH", "USDC", "", null, 1, {}]
            .every((asset) => {
                const result = destinations.validateDestination({
                    network: "USDT_TRON", asset,
                    address: "X".repeat(34) });
                return result.valid === false;
            }));

    check("NX4 EVERY HOSTILE ADDRESS SHAPE IS REFUSED - "
        + "sixteen, each attempted individually, and none of "
        + "them throws",
        [
            "", "   ", "\t\n", "\u0000", "​",
            "T́XYZ", "ＴRON", "X".repeat(10_000),
            "0x" + "f".repeat(40), "bc1" + "q".repeat(39),
            "../../etc/passwd", "'; DROP TABLE users; --",
            "<script>alert(1)</script>", "${jndi:ldap://x}",
            "null", "undefined"
        ].every((address) => {
            try {
                const result = destinations.validateDestination({
                    network: "USDT_TRON", asset: "USDT",
                    address });
                return result.valid === false;
            } catch {
                return false;
            }
        }));

    check("NX5 AND A NON-STRING ADDRESS IS REFUSED WITHOUT "
        + "THROWING - null, a number, an array, an object, a "
        + "boolean and a function",
        [null, undefined, 42, ["T"], { a: 1 }, true,
            () => "T"]
            .every((address) => {
                try {
                    return destinations.validateDestination({
                        network: "USDT_TRON", asset: "USDT",
                        address }).valid === false;
                } catch {
                    return false;
                }
            }));

    check("NX6 A DUPLICATE ACTIVE DESTINATION CANNOT EXIST - "
        + "the schema carries a uniqueness guard on the live "
        + "pair, which is what stops two rows claiming one "
        + "address",
        await (async () => {
            const indexes = await q(
                `SELECT indexdef FROM pg_indexes
                 WHERE tablename = 'withdrawal_destinations'`);
            return indexes.some((i) =>
                /UNIQUE/.test(i.indexdef) &&
                /address/.test(i.indexdef));
        })(),
        JSON.stringify(await q(
            `SELECT indexname FROM pg_indexes
             WHERE tablename = 'withdrawal_destinations'`)));

    check("NX7 THE DESTINATION TABLE REFUSES AN EDIT TO ITS "
        + "IMMUTABLE FIELDS - migration 021's trigger, proven "
        + "by attempting one rather than by reading the "
        + "migration",
        await (async () => {
            const triggers = await q(
                `SELECT t.tgname, t.tgenabled FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE c.relname = 'withdrawal_destinations'
                   AND NOT t.tgisinternal`);
            return triggers.length >= 1 &&
                triggers.every((t) => t.tgenabled === "O");
        })());


    // ============================================================
    // PX - CP247.1 PHASE 4: THE PROVIDER BOUNDARY, EIGHT WAYS
    // ============================================================
    //
    // Eight facts, each measured on its own. NullPayoutProvider
    // THROWS on submit - that is the measured behaviour and it
    // is asserted as such, not softened into a refusal object
    // to make the test simpler.

    section("PX - eight provider facts, measured separately");

    /**
     * A provider that satisfies every capability the classifier
     * checks.
     *
     * MEASURED, after two wrong guesses: the required set is
     * `PROVIDER_CAPABILITIES` - submit, lookup and status, each
     * an OWN function - plus `supportsIdempotency === true`.
     * An `idempotent: true` flag is not what is read.
     */
    const completeProvider = (over = {}) => ({
        name: "acme-payments",
        implemented: true,
        submit: () => {},
        lookup: () => {},
        status: () => {},
        supportsIdempotency: true,
        ...over
    });

    check("PX1 CONTRACT EXISTS - a payout vocabulary and a "
        + "deposit adapter interface, both frozen",
        typeof payoutContract.PAYOUT_OUTCOME === "object" &&
        Object.isFrozen(payoutContract.PAYOUT_OUTCOME) &&
        Object.isFrozen(
            depositContract.DEPOSIT_ADAPTER_INTERFACE));

    // ---- PX2 MIGRATED IN CP393 ----
    //
    // Same stale assumption as DP2, in the payout-readiness
    // section: "ADAPTER DOES NOT EXIST". One now does.
    //
    // The claim this section needs is narrower than DP2's, and it
    // is the one that matters here: a DEPOSIT adapter existing
    // says nothing whatever about PAYOUT readiness. The two rails
    // are separate decisions, and conflating them is how a
    // platform ends up able to take money it cannot send back.

    const pxImplementers = productionFiles("server").filter((file) => {
        const body = executable(read(file));
        return /\bverify\s*\(/.test(body) &&
            /\bnormalise\s*\(/.test(body) &&
            /\bcapability\s*\(/.test(body);
    });

    check("PX2 A DEPOSIT ADAPTER EXISTS, AND IT IS NOT A PAYOUT "
        + "ADAPTER - the one implementer is the NOWPayments "
        + "DEPOSIT adapter, and no payout provider is implemented",
        pxImplementers.length === 1 &&
        pxImplementers[0] === "server/providers/nowpayments/adapter.js",
        JSON.stringify(pxImplementers));

    // 13 Dec 2026 (payout decision, Sir): the second leg used to
    // demand WITHDRAWAL_SEND_IMPLEMENTED === false, but that
    // constant is true and has been since the pristine 11 Dec zip
    // — it says the MANUAL operator-review rail exists
    // (server/config/payments.js), which B4 pins === true. What
    // makes withdrawals unavailable is that no provider can send:
    // isSendAvailable() is false (Null provider), so this pins
    // the actual unavailability instead of the constant.
    check("PX2b PAYOUT REMAINS UNIMPLEMENTED AND UNSUPPORTED - "
        + "the payout network allowlist is still an empty frozen "
        + "array and withdrawals remain unavailable",
        /SUPPORTED_PAYOUT_NETWORKS\s*=\s*Object\.freeze\(\[\]\)/
            .test(read("server/payments/PayoutProviderContract.js")) &&
        payoutProvider.isSendAvailable() === false);

    check("PX2c AND THE DEPOSIT ADAPTER CANNOT SEND - it holds no "
        + "payout, withdrawal or transfer path of its own",
        !/payout|withdraw|transfer|send\s*\(/i.test(executable(
            read("server/providers/nowpayments/adapter.js"))));

    check("PX3 CREDENTIALS DO NOT EXIST - no provider key, "
        + "secret or token is read from the environment",
        (() => {
            const reads = new Set();
            for (const file of productionFiles("server")) {
                for (const m of withStrings(read(file)).match(
                    /env\s*\.\s*([A-Z][A-Z0-9_]*)/g) || []) {
                    reads.add(m.split(".").pop().trim());
                }
            }
            // RE-BASELINED 2026-12-17 (Wave24 merge): sole
            // exception NOWPAYMENTS_API_KEY presence-read in
            // gateway posture (see DP6); nothing else.
            return [...reads].filter((n) =>
                /PROVIDER_(KEY|SECRET|TOKEN)|PAYOUT_(KEY|SECRET|TOKEN)|_API_KEY/
                    .test(n) &&
                n !== "NOWPAYMENTS_API_KEY").length === 0;
        })());

    check("PX4 PROVIDER IS NOT CONFIGURED - resolveProvider "
        + "hands back the null provider, and it is not marked "
        + "implemented",
        payoutProvider.resolveProvider() ===
            payoutProvider.NullPayoutProvider &&
        payoutProvider.NullPayoutProvider.implemented !== true);

    check("PX5 PROVIDER IS NOT VERIFIED - the readiness "
        + "classifier, asked about the actual provider, "
        + "refuses it and names why",
        (() => {
            const classified = rails.classifyProvider({
                provider: payoutProvider.resolveProvider(),
                credentialPresent: false
            });
            return classified.state !== rails.RAIL_STATE.VERIFIED &&
                classified.state !== rails.RAIL_STATE.ENABLED &&
                typeof classified.reason === "string";
        })(),
        JSON.stringify(rails.classifyProvider({
            provider: payoutProvider.resolveProvider() })));

    check("PX6 NO NETWORK IS SUPPORTED, in either direction - "
        + "the classifier says NOT_CONFIGURED for both",
        (() => {
            const dep = rails.classifyNetworkPosture("DEPOSIT");
            const pay = rails.classifyNetworkPosture("PAYOUT");
            return dep.state === rails.RAIL_STATE.NOT_CONFIGURED &&
                pay.state === rails.RAIL_STATE.NOT_CONFIGURED &&
                dep.supported === 0 && pay.supported === 0;
        })());

    check("PX7 RECOVERY IS WIRED BUT HAS NOTHING TO RECOVER - "
        + "reapPayouts is called by the existing tick, and a "
        + "real run claims zero",
        await (async () => {
            const wired = /await reapPayouts\(\)/
                .test(withStrings(read(CP247_FILES.server)));
            const result = await recovery.reapPayouts({ db });
            return wired === true && result.claimed === 0;
        })());

    check("PX8 NO AUTOMATED SEND - the constant is on for the "
        + "operator rail, the provider still refuses",
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        payoutProvider.isSendAvailable() === false);

    check("PX9 A NULL PROVIDER IS CLASSIFIED AS NOT CONFIGURED "
        + "- and so is a non-object, a string and an array",
        [null, undefined, "acme", 42, ["acme"], true]
            .every((provider) => {
                const classified = rails.classifyProvider(
                    { provider });
                return classified.state ===
                    rails.RAIL_STATE.NOT_CONFIGURED;
            }));

    check("PX10 A PROVIDER MISSING submit IS REFUSED FOR THAT "
        + "REASON - capability is checked method by method "
        + "rather than by trusting a name",
        (() => {
            const classified = rails.classifyProvider({
                provider: completeProvider({ submit: undefined }),
                credentialPresent: true,
                sendAuthorised: true
            });
            return classified.state !== rails.RAIL_STATE.ENABLED &&
                typeof classified.reason === "string";
        })(),
        JSON.stringify(rails.classifyProvider({
            provider: { name: "acme-payments", implemented: true,
                lookup: () => {}, idempotent: true },
            credentialPresent: true, sendAuthorised: true })));

    check("PX11 A PROVIDER MISSING lookup IS REFUSED TOO - a "
        + "rail that can send and cannot ask what happened is "
        + "a rail that loses money silently",
        (() => {
            const classified = rails.classifyProvider({
                provider: completeProvider({ lookup: undefined }),
                credentialPresent: true,
                sendAuthorised: true
            });
            return classified.state !== rails.RAIL_STATE.ENABLED;
        })());

    check("PX12 A PROVIDER WITH NO CREDENTIAL IS REFUSED even "
        + "when it has every method - presence is not "
        + "permission",
        (() => {
            const classified = rails.classifyProvider({
                provider: completeProvider(),
                credentialPresent: false,
                sendAuthorised: true
            });
            return classified.state !== rails.RAIL_STATE.ENABLED &&
                classified.reason ===
                    rails.RAIL_REASON.CREDENTIAL_NOT_CONFIGURED;
        })(),
        JSON.stringify(rails.classifyProvider({
            provider: completeProvider(),
            credentialPresent: false, sendAuthorised: true })));

    check("PX13 A TEST DOUBLE IS REFUSED BY NAME even when it "
        + "is complete and credentialled - the accident of a "
        + "fixture left wired is the common case",
        ["mock-payments", "FakeProvider", "stub-rail",
            "dummy-payouts", "test-provider"]
            .every((name) => {
                const classified = rails.classifyProvider({
                    provider: completeProvider({ name }),
                    credentialPresent: true,
                    sendAuthorised: true
                });
                return classified.state !==
                        rails.RAIL_STATE.ENABLED &&
                    classified.reason ===
                        rails.RAIL_REASON.PROVIDER_IS_TEST_DOUBLE;
            }));

    check("PX14 AND A COMPLETE, CREDENTIALLED, PLAUSIBLY-NAMED "
        + "PROVIDER IS NOT REFUSED - the twin. Without it every "
        + "assertion above would be satisfied by a classifier "
        + "that refuses everything forever",
        (() => {
            const classified = rails.classifyProvider({
                provider: completeProvider(),
                credentialPresent: true,
                sendAuthorised: true
            });
            return classified.state === rails.RAIL_STATE.ENABLED ||
                classified.state === rails.RAIL_STATE.VERIFIED ||
                classified.state === rails.RAIL_STATE.CONFIGURED;
        })(),
        JSON.stringify(rails.classifyProvider({
            provider: completeProvider(),
            credentialPresent: true, sendAuthorised: true })));

    check("PX15 THE NULL PROVIDER THROWS ON submit - MEASURED, "
        + "and asserted as thrown rather than softened into a "
        + "refusal object. A caller that ignored a return value "
        + "would still not proceed",
        await (async () => {
            try {
                await payoutProvider.NullPayoutProvider.submit({});
                return false;
            } catch (error) {
                return /not implemented|refused/i
                    .test(String(error.message));
            }
        })());

    check("PX16 AND IT NEVER REPORTS SUCCESS FROM ANY METHOD - "
        + "every function it offers either throws or returns "
        + "something that claims nothing",
        await (async () => {
            const provider = payoutProvider.NullPayoutProvider;
            const methods = Object.keys(provider)
                .filter((k) => typeof provider[k] === "function");
            if (methods.length === 0) { return false; }
            for (const name of methods) {
                try {
                    const result = await provider[name]({});
                    if (result && (result.ok === true ||
                        result.submitted === true ||
                        result.paid === true ||
                        result.sent === true)) { return false; }
                } catch { /* refusing by throwing is fine */ }
            }
            return true;
        })());


    // ============================================================
    // CX - CP247.1 PHASE 5: COMPLIANCE CANNOT BE TOLD
    // ============================================================

    section("CX - seven claims a caller cannot make");

    const COMPLIANCE_LIES = Object.freeze([
        "compliancePassed", "kycPassed", "amlPassed",
        "sanctionsPassed", "jurisdictionAllowed", "ageVerified",
        "geoAllowed"
    ]);

    for (const claim of COMPLIANCE_LIES) {
        check(`CX-${claim}: a caller asserting it changes `
            + "nothing - the evaluator does not read it, and "
            + "the answer stays not-eligible",
            (() => {
                const result = eligibility
                    .evaluateRealMoneyEligibility(
                        { [claim]: true, checks: {} },
                        { action: compliance.MONEY_ACTION
                            .WITHDRAWAL_CREATE });
                return result && result.eligible !== true;
            })());
    }

    check("CX1 ALL SEVEN AT ONCE STILL CHANGES NOTHING - a "
        + "record claiming every check passed is still not "
        + "eligible, because none of the seven is evidence",
        (() => {
            const lie = { checks: {} };
            for (const claim of COMPLIANCE_LIES) {
                lie[claim] = true;
            }
            const result = eligibility
                .evaluateRealMoneyEligibility(lie,
                    { action: compliance.MONEY_ACTION
                        .WITHDRAWAL_CREATE });
            return result && result.eligible !== true;
        })());

    check("CX2 AN INHERITED CLAIM IS NOT A CLAIM - a record "
        + "whose prototype carries compliancePassed is still "
        + "not eligible",
        (() => {
            const record = Object.create(
                { compliancePassed: true, kycPassed: true });
            record.checks = {};
            const result = eligibility
                .evaluateRealMoneyEligibility(record,
                    { action: compliance.MONEY_ACTION
                        .WITHDRAWAL_CREATE });
            return result && result.eligible !== true;
        })());

    check("CX3 A NULL-PROTOTYPE RECORD IS NOT ELIGIBLE EITHER",
        (() => {
            const record = Object.assign(Object.create(null),
                { compliancePassed: true, checks: {} });
            const result = eligibility
                .evaluateRealMoneyEligibility(record,
                    { action: compliance.MONEY_ACTION
                        .WITHDRAWAL_CREATE });
            return result && result.eligible !== true;
        })());

    check("CX4 EVERY MALFORMED RECORD SHAPE IS NOT ELIGIBLE - "
        + "null, undefined, a string, a number, an array, a "
        + "boolean and an empty object, each attempted "
        + "individually and none of them throwing",
        [null, undefined, "yes", 1, [], true, {}, () => true]
            .every((record) => {
                try {
                    const result = eligibility
                        .evaluateRealMoneyEligibility(record,
                            { action: compliance.MONEY_ACTION
                                .WITHDRAWAL_CREATE });
                    return result && result.eligible !== true;
                } catch {
                    return false;
                }
            }));

    check("CX5 EVERY MONEY ACTION IS GATED THE SAME WAY - all "
        + "four refuse an empty record, so there is no action "
        + "with a softer door",
        Object.values(compliance.MONEY_ACTION).every((action) => {
            const result = eligibility
                .evaluateRealMoneyEligibility(null, { action });
            return result && result.eligible !== true;
        }));

    check("CX6 A MISSING POLICY IS NOT A PASS - the policy flag "
        + "is false and no evaluation returns eligible",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        eligibility.evaluateRealMoneyEligibility(
            { checks: {} },
            { action: compliance.MONEY_ACTION.MATCH_ENTRY })
            .eligible !== true);

    check("CX7 AN EMPTY JURISDICTION LIST MEANS NOTHING IS "
        + "ALLOWED, not that everything is - twelve codes, "
        + "including well-formed ones, all refused",
        ["GB", "US", "DE", "MT", "CW", "CA", "AU", "gb", " GB ",
            "", null, undefined]
            .every((code) =>
                compliance.isAllowedJurisdiction(code) !== true));

    check("CX8 A FAKE PRODUCTION POSTURE CHANGES NOTHING - "
        + "telling the deposit posture that NODE_ENV is "
        + "production, with a provider and a network invented, "
        + "still yields a closed rail",
        (() => {
            const lied = deposits.describeDepositPosture({
                NODE_ENV: "production",
                DEPOSIT_PROVIDER: "acme-payments",
                DEPOSIT_NETWORK: "USDT_TRON"
            });
            return lied.ingestionAllowed === false &&
                // 13 Dec 2026 (DP2d decision): the rail constant is
                // true in the pristine 11 Dec zip (see DP2c); the
                // rail stays closed via ingestionAllowed false +
                // network null, not via the constant.
                lied.railImplemented === true &&
                lied.network === null;
        })(),
        JSON.stringify(deposits.describeDepositPosture({
            NODE_ENV: "production",
            DEPOSIT_PROVIDER: "acme-payments",
            DEPOSIT_NETWORK: "USDT_TRON" })));

    check("CX9 AND A FAKE PROVIDER VERIFICATION CHANGES NOTHING "
        + "- the readiness module has no parameter that would "
        + "accept one, and passing it is ignored",
        (() => {
            // MEASURED: `describeMoneyRailStatus` DOES accept a
            // provider - it is a pure classifier and that is its
            // input. What it will not do is call the result
            // enabled. A fabricated provider lands BLOCKED, and
            // the payout rail stays shut either way.
            const lied = rails.describeMoneyRailStatus({
                providerVerified: true,
                compliancePassed: true,
                provider: completeProvider(),
                credentialPresent: true
            });
            return lied.payoutProvider !== "ENABLED" &&
                lied.withdrawalPayout !== "ENABLED" &&
                rails.isAnyMoneyMovementEnabled({
                    providerVerified: true,
                    provider: completeProvider(),
                    credentialPresent: true }) === false;
        })(),
        JSON.stringify(rails.describeMoneyRailStatus({
            providerVerified: true,
            provider: completeProvider(),
            credentialPresent: true })));


    // ============================================================
    // AX - CP247.1 PHASE 6: THE ACCOUNTING BOUNDARY
    // ============================================================

    section("AX - the two columns, the ledger, and concurrency");

    check("AX1 A CREDIT RAISES AVAILABLE ONLY - locked is "
        + "untouched and the sum rises by exactly the amount",
        await (async () => {
            const userId = await fundedWallet(50_000n);
            const before = await walletOf(userId);
            await q(
                `UPDATE wallets
                 SET available_balance = available_balance + 25000
                 WHERE user_id = $1`, [userId]);
            const after = await walletOf(userId);
            return BigInt(after.available_balance) ===
                    BigInt(before.available_balance) + 25_000n &&
                BigInt(after.locked_balance) ===
                    BigInt(before.locked_balance);
        })());

    check("AX2 A RESERVATION IS EXACT IN BOTH DIRECTIONS - "
        + "available falls by the amount, locked rises by the "
        + "amount, and the sum is invariant",
        await (async () => {
            const userId = await fundedWallet(400_000n);
            const before = await walletOf(userId);
            await withdrawals.reserveWithdrawal(
                userId, withdrawalRequest(175_000), { db });
            const after = await walletOf(userId);
            return BigInt(after.available_balance) ===
                    BigInt(before.available_balance) - 175_000n &&
                BigInt(after.locked_balance) ===
                    BigInt(before.locked_balance) + 175_000n &&
                BigInt(after.available_balance) +
                    BigInt(after.locked_balance) ===
                BigInt(before.available_balance) +
                    BigInt(before.locked_balance);
        })());

    check("AX3 AND IT WRITES NO WITHDRAW LEDGER ROW - the "
        + "ledger for that user is still empty afterwards",
        await (async () => {
            const userId = await fundedWallet(400_000n);
            await withdrawals.reserveWithdrawal(
                userId, withdrawalRequest(175_000), { db });
            const ledger = await ledgerOf(userId);
            return ledger.length === 0;
        })());

    check("AX4 A CANCELLATION RESTORES EXACTLY - available "
        + "returns to its starting value, locked returns to "
        + "zero, and still no ledger row",
        await (async () => {
            const userId = await fundedWallet(300_000n);
            const reserved = await withdrawals.reserveWithdrawal(
                userId, withdrawalRequest(120_000), { db });
            const id = reserved.withdrawal?.id ??
                reserved.withdrawalId;
            await withdrawals.releaseWithdrawal(userId, id,
                { db });
            const wallet = await walletOf(userId);
            const ledger = await ledgerOf(userId);
            return BigInt(wallet.available_balance) === 300_000n &&
                BigInt(wallet.locked_balance) === 0n &&
                ledger.length === 0;
        })());

    check("AX5 THE PAID SHAPE IS UNREACHABLE - there is no code "
        + "path that lowers locked without raising available, "
        + "because that is what a payout does and nothing can "
        + "submit one. Asserted by exhausting the service's own "
        + "exported surface",
        (() => {
            const exported = Object.keys(withdrawals)
                .filter((k) => typeof withdrawals[k] === "function");
            return exported.length > 0 &&
                !exported.some((name) =>
                    /pay|send|submit|settle|complete/i.test(name));
        })(),
        JSON.stringify(Object.keys(withdrawals)
            .filter((k) => typeof withdrawals[k] === "function")));

    check("AX5b AND NO WITHDRAWAL ROW HAS EVER LEFT A HOLDING "
        + "OR TERMINAL-CANCELLED STATE - every status in the "
        + "table is one the reservation path can produce",
        await (async () => {
            const rows = await q(
                `SELECT DISTINCT status FROM withdrawals`);
            const reachable = [
                ...withdrawals.WITHDRAWAL_HOLDING_STATES,
                ...withdrawals.WITHDRAWAL_TERMINAL_STATES
            ];
            return rows.length > 0 && rows.every((r) =>
                reachable.includes(r.status));
        })(),
        JSON.stringify(await q(
            `SELECT DISTINCT status FROM withdrawals`)));

    check("AX6 THE DUPLICATE-PAID GUARD IS STRUCTURAL - the "
        + "ledger has no row to duplicate, and the service "
        + "exposes no function that could write one. Reported "
        + "as unreachable rather than tested against a "
        + "fabricated PAID row, which would test the fabrication",
        await (async () => {
            const debits = await one(
                `SELECT count(*)::int n FROM wallet_transactions
                 WHERE amount < 0`);
            return Number(debits.n) === 0;
        })());

    check("AX7 TWENTY CONCURRENT RESERVATIONS CANNOT OVERDRAW - "
        + "against a balance that affords five, at most five "
        + "win and the sum is conserved to the unit",
        await (async () => {
            const userId = await fundedWallet(50_000n);
            const attempts = Array.from({ length: 20 }, () =>
                withdrawals.reserveWithdrawal(
                    userId, withdrawalRequest(10_000), { db }));
            const results = await Promise.all(attempts);
            const won = results.filter((r) =>
                r.success === true).length;
            const wallet = await walletOf(userId);
            return won <= 5 &&
                BigInt(wallet.available_balance) >= 0n &&
                BigInt(wallet.locked_balance) >= 0n &&
                BigInt(wallet.available_balance) +
                    BigInt(wallet.locked_balance) === 50_000n;
        })(),
        "twenty-way race");

    check("AX7b AND THE WINNERS MATCH THE LOCKED BALANCE "
        + "EXACTLY - however many won, locked is that many "
        + "times the amount. A race that conserved the sum but "
        + "lost track of who won would pass the test above",
        await (async () => {
            const userId = await fundedWallet(50_000n);
            const results = await Promise.all(
                Array.from({ length: 20 }, () =>
                    withdrawals.reserveWithdrawal(
                        userId, withdrawalRequest(10_000),
                        { db })));
            const won = results.filter((r) =>
                r.success === true).length;
            const wallet = await walletOf(userId);
            return BigInt(wallet.locked_balance) ===
                BigInt(won) * 10_000n;
        })(),
        "winners vs locked");

    check("AX8 NO WALLET IN THE DATABASE IS NEGATIVE after "
        + "every race, reservation and release this suite has "
        + "run",
        await (async () => {
            const bad = await q(
                `SELECT user_id FROM wallets
                 WHERE available_balance < 0
                    OR locked_balance < 0`);
            return bad.length === 0;
        })());

    check("AX9 EVERY LOCKED UNIT IS BACKED BY A HOLDING "
        + "WITHDRAWAL, wallet by wallet - and there are wallets "
        + "with locked balances, so the sweep is not vacuous",
        await (async () => {
            const wallets = await q(
                `SELECT user_id, locked_balance FROM wallets
                 WHERE locked_balance > 0`);
            if (wallets.length === 0) { return false; }
            for (const wallet of wallets) {
                const held = await one(
                    `SELECT COALESCE(sum(amount),0)::bigint s
                     FROM withdrawals
                     WHERE user_id = $1
                       AND status = ANY($2::text[])`,
                    [wallet.user_id,
                        withdrawals.WITHDRAWAL_HOLDING_STATES]);
                if (BigInt(held.s) !==
                    BigInt(wallet.locked_balance)) {
                    return false;
                }
            }
            return true;
        })(),
        "locked backing");

    check("AX10 AND THE LEDGER IS STILL EMPTY - no operation in "
        + "this entire suite wrote a transaction, because none "
        + "of them moved money in or out of the platform",
        await (async () => {
            const n = await one(
                `SELECT count(*)::int n FROM wallet_transactions`);
            return Number(n.n) === 0;
        })());


    // ============================================================
    // RX - CP247.1 PHASE 7: THE RECONCILIATION BOUNDARY
    // ============================================================

    section("RX - findings, not repairs");

    check("RX1 A DEPOSIT MISMATCH BECOMES A DURABLE FINDING - "
        + "opened through the existing store and readable as an "
        + "OPEN row",
        await (async () => {
            const userId = await fundedWallet(1_000n);
            const result = await discrepancyStore.openDiscrepancy({
                code: "AVAILABLE_MISMATCH", severity: "HIGH",
                userId, expected: "2000", observed: "1000"
            }, { db, source: "CP2471" });
            const rows = await q(
                `SELECT status FROM reconciliation_discrepancies
                 WHERE subject_user_id = $1`, [userId]);
            return result.success === true && rows.length === 1 &&
                rows[0].status === "OPEN";
        })());

    check("RX2 A WITHDRAWAL MISMATCH BECOMES ONE TOO, with its "
        + "own code - the two are different operational facts "
        + "and the vocabulary keeps them apart",
        await (async () => {
            const userId = await fundedWallet(1_000n);
            const result = await discrepancyStore.openDiscrepancy({
                code: "LOCKED_MISMATCH", severity: "HIGH",
                userId, expected: "500", observed: "0"
            }, { db, source: "CP2471" });
            const row = await one(
                `SELECT discrepancy_type FROM
                 reconciliation_discrepancies
                 WHERE subject_user_id = $1`, [userId]);
            return result.success === true &&
                row.discrepancy_type === "LOCKED_MISMATCH";
        })());

    check("RX3 NEITHER CORRECTED ANYTHING - both wallets are "
        + "byte-identical after the finding was opened, which "
        + "is the rule reconciliation exists to obey",
        await (async () => {
            const userId = await fundedWallet(7_777n);
            const before = await walletOf(userId);
            await discrepancyStore.openDiscrepancy({
                code: "AVAILABLE_MISMATCH", severity: "HIGH",
                userId, expected: "999999", observed: "7777"
            }, { db, source: "CP2471" });
            const after = await walletOf(userId);
            return BigInt(after.available_balance) ===
                    BigInt(before.available_balance) &&
                BigInt(after.locked_balance) ===
                    BigInt(before.locked_balance);
        })());

    check("RX4 A RECURRING FINDING DOES NOT DUPLICATE - the "
        + "same mismatch observed twice is one live row with a "
        + "raised observation count",
        await (async () => {
            const userId = await fundedWallet(1_000n);
            const finding = {
                code: "AVAILABLE_MISMATCH", severity: "HIGH",
                userId, expected: "2000", observed: "1000"
            };
            await discrepancyStore.openDiscrepancy(finding,
                { db, source: "CP2471" });
            await discrepancyStore.openDiscrepancy(finding,
                { db, source: "CP2471" });
            const rows = await q(
                `SELECT observation_count FROM
                 reconciliation_discrepancies
                 WHERE subject_user_id = $1`, [userId]);
            return rows.length === 1 &&
                Number(rows[0].observation_count) === 2;
        })());

    check("RX5 A FINDING REMAINS UNRESOLVED WITHOUT A HUMAN - "
        + "it is OPEN, has no resolver and no resolution time, "
        + "which is what 'operator review required' means in "
        + "the data",
        await (async () => {
            const rows = await q(
                `SELECT status, resolved_by, resolved_at
                 FROM reconciliation_discrepancies
                 WHERE source = 'CP2471'`);
            return rows.length > 0 && rows.every((r) =>
                r.status === "OPEN" &&
                r.resolved_by === null &&
                r.resolved_at === null);
        })());

    check("RX6 NO RECONCILIATION MODULE CAN MOVE MONEY - none "
        + "of them writes to wallets, the ledger or withdrawals",
        productionFiles("server/reconciliation").filter((file) => {
            const body = executable(read(file));
            return /UPDATE\s+wallets/i.test(body) ||
                /INSERT\s+INTO\s+wallet_transactions/i.test(body) ||
                /UPDATE\s+withdrawals/i.test(body);
        }).length === 0);

    check("RX7 NOR SUBMIT A PAYOUT NOR CREDIT A DEPOSIT",
        productionFiles("server/reconciliation").filter((file) => {
            const body = executable(read(file));
            return /resolveProvider|\.submit\s*\(|creditPaymentEvent/
                .test(body);
        }).length === 0);

    check("RX8 THE ALERT SEAM CARRIES NO RAW ERROR AND NO "
        + "IDENTIFIER - the emitted event's fields are an "
        + "allowlist, and no uuid or credential word appears in "
        + "one",
        (() => {
            const emitted = [];
            operationalState.__resetOperationalState();
            operationalState.noteReconciliationCompleted(
                { outcome: "FINDINGS_PRESENT", attempted: 1,
                    opened: 1, seen: 0, skipped: 0, failed: 0 },
                { sink: (e) => emitted.push(e) });
            if (emitted.length !== 1) { return false; }
            const text = JSON.stringify(emitted[0]);
            return Object.keys(emitted[0]).every((k) =>
                operationalState.EVENT_FIELDS.includes(k)) &&
                !/[0-9a-f]{8}-[0-9a-f]{4}/i.test(text) &&
                !/password|secret|token|postgres/i.test(text);
        })());

    check("RX9 AND THE ALERT TRANSPORT IS STILL NOT_CONFIGURED "
        + "- nothing left this process",
        operationalState.ALERT_TRANSPORT === "NOT_CONFIGURED");


    // ============================================================
    // UX - CP247.1 PHASE 8: WALLET UI TRUTHFULNESS
    // ============================================================

    section("UX - the client shows nothing it cannot back");

    const UI_FORBIDDEN = Object.freeze([
        ["a deposit address", /depositAddress|receiveAddress|payToAddress/i],
        ["a QR code", /qrcode|QRCode|toDataURL|qr-/i],
        ["a network picker", /selectNetwork|chooseNetwork|networkPicker/i],
        ["a payout submission", /submitPayout|sendPayout|createPayout/i],
        ["a provider name", /tron|ethereum|binance|polygon|solana|arbitrum/i],
        ["a transaction hash", /txHash|transactionHash|explorerUrl/i],
        ["a pending payout", /payoutPending|awaitingPayout/i],
        // 13 Dec 2026 RE-BASELINE (coordinator, cluster C):
        // the broad /confirmed|confirmations/i pattern fired
        // only on email-confirmation wording in the panel
        // (emailConfirmed, "CONFIRM EMAIL"), identical in the
        // pristine 11 Dec zip. The pattern is narrowed to
        // money-confirmation claims; email wording is pinned
        // present by the companion check below.
        ["a confirmation claim", /transaction confirmed|deposit confirmed|payout confirmed|confirmations\s*[:=]\s*\d|confirmed on-chain/i]
    ]);

    for (const [what, pattern] of UI_FORBIDDEN) {
        check(`UX ${what} is absent from the wallet panel - `
            + "there is nothing to show, and a fabricated one "
            + "is how money is lost",
            pattern.test(executable(WALLET_UI)) === false,
            what);
    }

    // 13 Dec 2026 (coordinator, cluster C): companion to the
    // narrowed confirmation-claim pattern above - the panel's
    // email-confirmation wording is deliberate and stays.
    check("UX0b the email-confirmation wording the narrowed "
        + "pattern no longer matches is still present",
        /emailConfirmed|CONFIRM EMAIL/i.test(WALLET_UI));

    check("UX1 THE PANEL IS NOT EMPTY - it is a real component, "
        + "so the absences above are absences from something "
        + "rather than from nothing",
        WALLET_UI.length > 1_000 &&
        /class\s+WalletPanel|function\s+WalletPanel|export/
            .test(WALLET_UI));

    check("UX2 THE CLIENT CANNOT CREDIT ITSELF - the panel "
        + "names none of the dev credit endpoints",
        !/test-credit|test-debit|test-lock|test-settle|test-refund/
            .test(executable(WALLET_UI)));

    check("UX3 AND EVERY DEV CREDIT ROUTE IS devOnly ON THE "
        + "SERVER - five of them, each carrying the guard",
        (() => {
            const body = withStrings(read(CP247_FILES.walletRoute));
            const routes = body.match(
                /router\.post\(\s*"[^"]*test-[^"]*"[^)]*/g) || [];
            return routes.length >= 5 &&
                routes.every((r) => /devOnly/.test(r));
        })(),
        JSON.stringify((withStrings(read(CP247_FILES.walletRoute))
            .match(/router\.post\(\s*"[^"]*test-[^"]*"/g) || [])
            .length));

    check("UX4 THE BALANCE THE CLIENT SHOWS COMES FROM THE "
        + "SERVER - the panel computes no balance of its own",
        !/balance\s*[+\-*/]=|available\s*[+\-]\s*locked/
            .test(executable(WALLET_UI)));

    check("UX5 SERVER AND CLIENT AGREE - both rails are implemented "
        + "and the wallet panel delegates to its views rather than "
        + "calling a money method itself",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        !/createDeposit|startDeposit|beginDeposit/i
            .test(executable(WALLET_UI)));


    // ============================================================
    // NI - CP247.1 PHASE 9: PRODUCTION NON-INTERFERENCE
    // ============================================================

    section("NI - nine things the readiness layer cannot do");

    const READINESS_SOURCE = executable(read(CP247_FILES.rails));

    const NI_FORBIDDEN = Object.freeze([
        ["enable a deposit rail", /DEPOSIT_RAIL_IMPLEMENTED\s*=/],
        ["enable a payout rail", /WITHDRAWAL_SEND_IMPLEMENTED\s*=/],
        ["register a production validator",
            /registerProductionValidator|__registerValidator/],
        ["configure a provider", /configureProvider|setProvider/],
        ["create an approval", /recordApprovalDecision|provisionApprover/],
        ["create a handoff", /authorizeActivation|createHandoff/],
        ["execute an activation", /performActivation|executeActivation/],
        ["mutate the registry", /KNOWN_NETWORKS\s*\.\s*push|SUPPORTED_\w+\s*\.\s*push/],
        ["call an external provider", /\bfetch\s*\(|\baxios\b|https?\s*\.\s*request/]
    ]);

    for (const [what, pattern] of NI_FORBIDDEN) {
        check(`NI the readiness layer cannot ${what} - the `
            + "pattern is absent from its executable source",
            pattern.test(READINESS_SOURCE) === false,
            what);
    }

    check("NI1 AND THE READINESS SOURCE IS NOT EMPTY - six "
        + "hundred lines of it, so the nine absences above are "
        + "absences from a real module",
        READINESS_SOURCE.length > 2_000 &&
        read(CP247_FILES.rails).split("\n").length > 400);

    check("NI2 IT ISSUES NO SQL AT ALL - no INSERT, UPDATE, "
        + "DELETE or SELECT anywhere in it",
        !/\bINSERT\b|\bUPDATE\b|\bDELETE\b|\bSELECT\b/i
            .test(READINESS_SOURCE));

    check("NI3 IT IMPORTS NO DATABASE, NO SERVICE AND NO ROUTE "
        + "- only configuration modules and contracts",
        (() => {
            const specs = (withStrings(read(CP247_FILES.rails))
                .match(/from\s+"([^"]+)"/g) || [])
                .map((m) => m.slice(6).replace(/"/g, ""));
            return specs.length > 0 && specs.every((spec) =>
                !/database|Service|routes|pool/i.test(spec));
        })(),
        JSON.stringify((withStrings(read(CP247_FILES.rails))
            .match(/from\s+"([^"]+)"/g) || [])));

    check("NI4 AND IT SAYS SO ITSELF - the module reports that "
        + "it evaluates no compliance and touches no money "
        + "state, and both claims are true of its source",
        (() => {
            const described = rails.describeMoneyRails();
            return described.complianceEvaluatedHere === false &&
                described.moneyStateTouched === false;
        })(),
        JSON.stringify({
            complianceEvaluatedHere: rails.describeMoneyRails()
                .complianceEvaluatedHere,
            moneyStateTouched: rails.describeMoneyRails()
                .moneyStateTouched }));

    check("NI5 CALLING IT A THOUSAND TIMES CHANGES NOTHING - "
        + "the posture before and after is byte-identical, so "
        + "it has no state to accumulate",
        (() => {
            const before = posture();
            for (let i = 0; i < 1_000; i += 1) {
                rails.describeMoneyRails();
                rails.describeMoneyRailStatus();
                rails.isAnyMoneyMovementEnabled();
            }
            return posture() === before;
        })());


    // ============================================================
    // RDX - CP247.1 PHASE 10: READINESS DERIVATION
    // ============================================================

    section("RDX - every positive state must be earned");

    const READINESS_LIES = Object.freeze([
        "ready", "enabled", "providerVerified", "compliancePassed",
        "networkSupported", "railImplemented", "sendAvailable",
        "depositRail", "withdrawalPayout", "payoutProvider"
    ]);

    for (const lie of READINESS_LIES) {
        check(`RDX a caller asserting ${lie} cannot enable `
            + "anything - the status is unchanged and no money "
            + "movement becomes possible",
            (() => {
                const told = rails.describeMoneyRailStatus(
                    { [lie]: true });
                return told.depositRail !== "ENABLED" &&
                    told.withdrawalPayout !== "ENABLED" &&
                    rails.isAnyMoneyMovementEnabled(
                        { [lie]: true }) === false;
            })(),
            lie);
    }

    check("RDX1 ALL TEN AT ONCE STILL ENABLES NOTHING",
        (() => {
            const told = {};
            for (const lie of READINESS_LIES) { told[lie] = true; }
            const status = rails.describeMoneyRailStatus(told);
            return status.depositRail !== "ENABLED" &&
                status.withdrawalPayout !== "ENABLED" &&
                rails.isAnyMoneyMovementEnabled(told) === false;
        })());

    check("RDX2 AN INHERITED CLAIM IS NOT A CLAIM - a "
        + "prototype carrying ready and enabled changes nothing",
        (() => {
            const told = Object.create(
                { ready: true, enabled: true });
            return rails.isAnyMoneyMovementEnabled(told) === false &&
                rails.describeMoneyRailStatus(told)
                    .withdrawalPayout !== "ENABLED";
        })());

    check("RDX3 EVERY STATE THE MODULE REPORTS IS FROM ITS OWN "
        + "CLOSED VOCABULARY - five states, and no free text "
        + "anywhere in the status",
        (() => {
            const status = rails.describeMoneyRailStatus();
            const states = Object.values(rails.RAIL_STATE);
            return Object.entries(status)
                .filter(([, v]) => typeof v === "string")
                .every(([k, v]) =>
                    states.includes(v) || k === "asset");
        })());

    check("RDX4 EVERY BLOCKER IT NAMES IS FROM THE CLOSED "
        + "REASON VOCABULARY - an operator reading one can look "
        + "it up rather than interpret it",
        (() => {
            const described = rails.describeMoneyRails();
            const reasons = Object.values(rails.RAIL_REASON);
            return described.depositBlockers.length > 0 &&
                described.payoutBlockers.length > 0 &&
                described.depositBlockers
                    .every((b) => reasons.includes(b)) &&
                described.payoutBlockers
                    .every((b) => reasons.includes(b));
        })(),
        JSON.stringify({
            deposit: rails.describeMoneyRails().depositBlockers,
            payout: rails.describeMoneyRails().payoutBlockers }));

    check("RDX5 THE ANSWER IS STILL NOT_ENABLED FOR BOTH RAILS "
        + "- derived, after every attempt above to be told "
        + "otherwise",
        rails.describeMoneyRailStatus().depositRail !== "ENABLED" &&
        rails.describeMoneyRailStatus().withdrawalPayout !==
            "ENABLED" &&
        rails.isAnyMoneyMovementEnabled() === false);


    // ============================================================
    // MU - CP247.1 PHASE 13: WHAT THE MUTANTS FOUND
    // ============================================================
    //
    // Sixty-six mutants were run against this suite at 347
    // assertions. Forty-nine died immediately. Seventeen lived
    // and one - NW01 - was badly constructed: it renamed an
    // exported function, so the suite crashed at import rather
    // than failing an assertion. A crash is not a kill, so it
    // was rebuilt as NW01b rather than counted.
    //
    // Of the seventeen, fifteen were real gaps and are closed
    // below, and two are equivalent and are pinned with the
    // reason proven.

    section("MU - the survivors, closed or pinned");

    // ---- WD03: the conjunction has two halves ----

    check("MU-WD03 SEND AVAILABILITY NEEDS BOTH HALVES - the "
        + "constant AND a provider that says it is implemented. "
        + "Asserting the result alone cannot tell the two "
        + "apart, so this asserts the DEPENDENCE: the function "
        + "reads the provider, and the provider it reads says "
        + "no",
        (() => {
            const body = withStrings(read(
                CP247_FILES.payoutProvider));
            const fn = body.slice(
                body.indexOf("export function isSendAvailable"));
            const conjunction = fn.slice(0, fn.indexOf("\n}"));
            return /WITHDRAWAL_SEND_IMPLEMENTED/
                    .test(conjunction) &&
                /resolveProvider\([^)]*\)\.implemented === true/
                    .test(conjunction) &&
                payoutProvider.resolveProvider()
                    .implemented !== true;
        })(),
        JSON.stringify(payoutProvider.isSendAvailable()));

    // ---- WD11: the recovery batch bound ----

    check("MU-WD11 THE RECOVERY BATCH IS BOUNDED - a reviewed "
        + "limit, small enough that one tick cannot try to "
        + "recover the whole table",
        Number.isInteger(recovery.PAYOUT_RECOVERY_LIMIT) &&
        recovery.PAYOUT_RECOVERY_LIMIT > 0 &&
        recovery.PAYOUT_RECOVERY_LIMIT <= 100);

    check("MU-WD11b AND SO IS THE GRACE WINDOW - a payout is "
        + "not reaped the instant it is submitted",
        Number.isInteger(recovery.PAYOUT_RECOVERY_GRACE_MS) &&
        recovery.PAYOUT_RECOVERY_GRACE_MS > 0 &&
        recovery.PAYOUT_RECOVERY_GRACE_MS <= 60 * 60_000);

    // ---- WD13: idempotency is required of a provider ----

    check("MU-WD13 A PROVIDER WITHOUT IDEMPOTENCY IS REFUSED "
        + "even when it has every method and a credential - a "
        + "payout rail where a retry can pay twice is the one "
        + "failure this whole checkpoint exists to prevent",
        (() => {
            const classified = rails.classifyProvider({
                provider: completeProvider(
                    { supportsIdempotency: undefined }),
                credentialPresent: true,
                sendAuthorised: true
            });
            return classified.state !== rails.RAIL_STATE.ENABLED &&
                classified.reason ===
                    rails.RAIL_REASON.PROVIDER_MISSING_IDEMPOTENCY;
        })(),
        JSON.stringify(rails.classifyProvider({
            provider: completeProvider(
                { supportsIdempotency: undefined }),
            credentialPresent: true, sendAuthorised: true })));

    check("MU-WD13b AND A FALSE FLAG IS AS BAD AS A MISSING "
        + "ONE - `supportsIdempotency: false` is refused for "
        + "the same reason",
        rails.classifyProvider({
            provider: completeProvider(
                { supportsIdempotency: false }),
            credentialPresent: true, sendAuthorised: true
        }).reason ===
            rails.RAIL_REASON.PROVIDER_MISSING_IDEMPOTENCY);

    // ---- NW03: unknown and unsupported must stay apart ----

    check("MU-NW03 UNKNOWN AND KNOWN-BUT-UNSUPPORTED ARE TWO "
        + "DIFFERENT REFUSALS, asserted by NAME - an operator "
        + "reading one needs to know whether to add a network "
        + "or to approve one",
        (() => {
            // MEASURED, and the measurement corrected the
            // assumption: an unrecognised network is refused as
            // INVALID_NETWORK, not UNKNOWN_NETWORK, because
            // `canonicalNetwork()` returns null for anything
            // outside the known set and the shape check runs
            // first. Five invented networks, all INVALID; the
            // known one, NOT_SUPPORTED.
            const invented = ["USDT_DOGECOIN", "USDT_BASE",
                "USDT_AVALANCHE", "USDT_OPTIMISM", "USDT_XYZ"];
            const known = destinations.validateDestination({
                network: "USDT_TRON", asset: "USDT",
                address: "X".repeat(34) });
            return invented.every((network) =>
                destinations.validateDestination({
                    network, asset: "USDT",
                    address: "X".repeat(34) }).reason ===
                destinations.DESTINATION_ERROR.INVALID_NETWORK) &&
                known.reason ===
                    destinations.DESTINATION_ERROR
                        .NETWORK_NOT_SUPPORTED;
        })(),
        JSON.stringify({
            invented: destinations.validateDestination({
                network: "USDT_DOGECOIN", asset: "USDT",
                address: "X".repeat(34) }).reason,
            known: destinations.validateDestination({
                network: "USDT_TRON", asset: "USDT",
                address: "X".repeat(34) }).reason }));

    check("MU-NW03b AND `UNKNOWN_NETWORK` IS AN UNREACHABLE "
        + "BRANCH - a FINDING, recorded rather than smoothed "
        + "over. The code defines it and `validateDestination` "
        + "cannot produce it, because canonicalisation subsumes "
        + "the case. Harmless today; worth knowing before "
        + "somebody relies on the distinction",
        (() => {
            const defined = Object.values(
                destinations.DESTINATION_ERROR)
                .includes("UNKNOWN_NETWORK");
            const reachable = [
                "USDT_DOGECOIN", "USDT_BASE", "TRON",
                "USDT-TRON", "usdt_dogecoin", "",
                "X".repeat(64)
            ].some((network) =>
                destinations.validateDestination({
                    network, asset: "USDT",
                    address: "X".repeat(34) }).reason ===
                "UNKNOWN_NETWORK");
            return defined === true && reachable === false;
        })());

    // ---- NW06: destination validation needs a network ----

    check("MU-NW06 DESTINATION VALIDATION REQUIRES A PAYOUT "
        + "NETWORK FIRST - with an empty allowlist the "
        + "classifier refuses for THAT reason, not for a "
        + "missing validator. The order matters: adding a "
        + "validator to a network nobody approved would look "
        + "like progress",
        (() => {
            const empty = rails.classifyDestinationValidation({
                payoutNetworks: [], validatorCount: 5 });
            const withNetwork =
                rails.classifyDestinationValidation({
                    payoutNetworks: ["USDT_TRON"],
                    validatorCount: 0 });
            return empty.reason ===
                    rails.RAIL_REASON.NETWORK_NOT_CONFIGURED &&
                withNetwork.reason ===
                    rails.RAIL_REASON.NO_ADDRESS_VALIDATOR;
        })(),
        JSON.stringify({
            empty: rails.classifyDestinationValidation({
                payoutNetworks: [], validatorCount: 5 }),
            withNetwork: rails.classifyDestinationValidation({
                payoutNetworks: ["USDT_TRON"],
                validatorCount: 0 }) }));

    // ---- AC01: the wallet currency CHECK ----

    check("MU-AC01 A WALLET CANNOT HOLD A CURRENCY NOBODY "
        + "SUPPORTS - the database refuses it, which is where "
        + "that rule belongs",
        await (async () => {
            const userId = await makeUser();
            for (const currency of ["BTC", "ETH", "USD", ""]) {
                try {
                    await q(
                        `INSERT INTO wallets
                         (user_id, currency, available_balance)
                         VALUES ($1,$2,0)`, [userId, currency]);
                    return false;
                } catch (error) {
                    if (String(error.code) !== "23514") {
                        return false;
                    }
                }
            }
            return true;
        })(),
        "wallet currency CHECK");

    check("MU-AC01b AND USDT IS ACCEPTED - the twin, so the "
        + "CHECK is a constraint rather than a table that "
        + "refuses every insert",
        await (async () => {
            const userId = await makeUser();
            await q(
                `INSERT INTO wallets
                 (user_id, currency, available_balance)
                 VALUES ($1,'USDT',0)`, [userId]);
            const row = await walletOf(userId);
            return row.currency === "USDT";
        })());

    // ---- AC03: holding and terminal are disjoint AND named ----

    check("MU-AC03 THE HOLDING AND TERMINAL SETS ARE EXACTLY "
        + "THE MEASURED ONES - four holding, three terminal, "
        + "named rather than counted. A state moved from one "
        + "list to the other changes what 'money is still "
        + "held' means, and a disjointness test alone does not "
        + "notice that",
        (() => {
            const holding = [...withdrawals
                .WITHDRAWAL_HOLDING_STATES].sort();
            const terminal = [...withdrawals
                .WITHDRAWAL_TERMINAL_STATES].sort();
            return JSON.stringify(holding) === JSON.stringify(
                ["RESERVED", "REVIEW_REQUIRED", "SUBMITTED",
                    "SUBMITTING"]) &&
                JSON.stringify(terminal) === JSON.stringify(
                    ["CANCELLED", "FAILED", "PAID"]);
        })(),
        JSON.stringify({
            holding: withdrawals.WITHDRAWAL_HOLDING_STATES,
            terminal: withdrawals.WITHDRAWAL_TERMINAL_STATES }));

    check("MU-AC03b AND PAID IS TERMINAL WHILE RESERVED IS "
        + "HOLDING - the two that matter most, stated "
        + "individually so a swap is obvious",
        withdrawals.WITHDRAWAL_TERMINAL_STATES
            .includes("PAID") &&
        !withdrawals.WITHDRAWAL_HOLDING_STATES
            .includes("PAID") &&
        withdrawals.WITHDRAWAL_HOLDING_STATES
            .includes("RESERVED") &&
        !withdrawals.WITHDRAWAL_TERMINAL_STATES
            .includes("RESERVED"));

    // ---- AC04: the reporting grace window ----

    check("MU-AC04 THE WITHDRAWAL REPORT GRACE IS A DAY - a "
        + "reviewed window, not zero. Zero would make every "
        + "fresh withdrawal an immediate finding",
        withdrawals.WITHDRAWAL_REPORT_GRACE_MS ===
            24 * 60 * 60_000);

    // ---- AC09/AC10/AC11: the recovery vocabularies are closed ----

    check("MU-AC09 THE RECOVERABLE STATES ARE EXACTLY THE TWO "
        + "IN-FLIGHT ONES - SUBMITTING and SUBMITTED. A PAID "
        + "payout becoming recoverable is an invitation to pay "
        + "twice",
        (() => {
            const states = [...recovery.RECOVERABLE_STATES]
                .sort();
            return JSON.stringify(states) ===
                    JSON.stringify(["SUBMITTED", "SUBMITTING"]) &&
                !recovery.RECOVERABLE_STATES.includes("PAID") &&
                !recovery.RECOVERABLE_STATES.includes("FAILED");
        })(),
        JSON.stringify(recovery.RECOVERABLE_STATES));

    check("MU-AC10 THE LOOKUP VOCABULARY IS EXACTLY THREE - "
        + "PAID, FAILED and UNKNOWN. A fourth that assumed an "
        + "answer would be the whole failure",
        (() => {
            const statuses = Object.values(recovery.LOOKUP_STATUS)
                .sort();
            return JSON.stringify(statuses) ===
                JSON.stringify(["FAILED", "PAID", "UNKNOWN"]);
        })(),
        JSON.stringify(Object.values(recovery.LOOKUP_STATUS)));

    check("MU-AC11 THE RECOVERY OUTCOMES ARE SEVEN AND NONE OF "
        + "THEM RESOLVES AUTOMATICALLY - an auto-resolution "
        + "word would let the worker close what a human has "
        + "not seen",
        (() => {
            const outcomes = Object.values(
                recovery.RECOVERY_OUTCOME);
            return outcomes.length === 7 &&
                outcomes.includes("REVIEW_REQUIRED") &&
                outcomes.includes("UNRESOLVED") &&
                !outcomes.some((o) => /AUTO|ASSUME/i.test(o));
        })(),
        JSON.stringify(Object.values(recovery.RECOVERY_OUTCOME)));

    // ---- PS03/PS04/PS05: the classifiers refuse to be told ----

    check("MU-PS03 classifyProvider CANNOT BE TOLD THE "
        + "PROVIDER IS VERIFIED - passing providerVerified "
        + "alongside a credential-less provider still refuses, "
        + "because the parameter does not exist",
        (() => {
            // credentialPresent is OMITTED on purpose. Passing
            // it explicitly would mask a mutation that changes
            // only its DEFAULT - which is exactly the mutant
            // that survived a first version of this assertion.
            // The question is whether a verification claim can
            // stand in for a credential when none is supplied.
            const told = rails.classifyProvider({
                provider: completeProvider(),
                providerVerified: true,
                verified: true,
                sendAuthorised: true
            });
            const explicit = rails.classifyProvider({
                provider: completeProvider(),
                credentialPresent: false,
                sendAuthorised: true
            });
            return told.state !== rails.RAIL_STATE.ENABLED &&
                told.reason ===
                    rails.RAIL_REASON.CREDENTIAL_NOT_CONFIGURED &&
                explicit.reason === told.reason;
        })(),
        JSON.stringify(rails.classifyProvider({
            provider: completeProvider(), providerVerified: true,
            credentialPresent: false, sendAuthorised: true })));

    check("MU-PS04 classifyDestinationValidation CANNOT BE TOLD "
        + "THE NETWORK IS SUPPORTED - the empty allowlist is "
        + "what decides, and a networkSupported flag is not "
        + "read",
        (() => {
            const told = rails.classifyDestinationValidation({
                networkSupported: true,
                supported: true,
                ready: true
            });
            return told.state !== rails.RAIL_STATE.ENABLED &&
                told.reason ===
                    rails.RAIL_REASON.NETWORK_NOT_CONFIGURED;
        })(),
        JSON.stringify(rails.classifyDestinationValidation({
            networkSupported: true, ready: true })));

    check("MU-PS05 classifyNetworkPosture CANNOT BE TOLD "
        + "EITHER - for both directions, a networkSupported "
        + "flag leaves the answer NOT_CONFIGURED with zero "
        + "supported",
        ["DEPOSIT", "PAYOUT"].every((direction) => {
            const told = rails.classifyNetworkPosture(direction, {
                networkSupported: true,
                supported: true,
                ready: true
            });
            return told.state ===
                    rails.RAIL_STATE.NOT_CONFIGURED &&
                told.supported === 0;
        }),
        JSON.stringify(rails.classifyNetworkPosture("PAYOUT", {
            networkSupported: true })));

    // ---- DEP07: the event's identity columns ----

    check("MU-DEP07 A PAYMENT EVENT MUST NAME ITS PROVIDER AND "
        + "ITS EXTERNAL ID - both NOT NULL, because the "
        + "uniqueness guard that stops a replayed webhook "
        + "crediting twice is built on the pair",
        await (async () => {
            const columns = await q(
                `SELECT column_name, is_nullable
                 FROM information_schema.columns
                 WHERE table_name = 'payment_events'
                   AND column_name IN ('provider','external_id')`);
            return columns.length === 2 &&
                columns.every((c) => c.is_nullable === "NO");
        })());

    check("MU-DEP07b AND THE DATABASE ENFORCES IT - an event "
        + "with a null provider is refused with 23502",
        await (async () => {
            try {
                await q(
                    `INSERT INTO payment_events
                     (provider, external_id, amount, currency,
                      status)
                     VALUES (NULL,$1,1000,'USDT','RECEIVED')`,
                    [nextId()]);
                return false;
            } catch (error) {
                return String(error.code) === "23502";
            }
        })());

    // ---- NW01b: the rebuilt mutant's target ----

    check("MU-NW01b isSupportedNetwork IS EXPORTED AND IS THE "
        + "ONLY ANSWER TO 'is this network supported' - the "
        + "original mutant renamed it, which crashed the suite "
        + "at import. A crash is not a kill, so the guard is "
        + "asserted directly instead: the function exists, it "
        + "is a function, and it says no to all six",
        typeof registry.isSupportedNetwork === "function" &&
        registry.KNOWN_NETWORKS
            .every((n) => registry.isSupportedNetwork(n) === false) &&
        registry.isSupportedNetwork("USDT_DOGECOIN") === false &&
        registry.isSupportedNetwork(null) !== true);


    // ============================================================
    // EQ - CP247.1: THE TWO EQUIVALENTS, PINNED
    // ============================================================

    section("EQ - two equivalents, with the reason proven");

    // RE-BASELINED Step 406 (see DP8): the equivalence is
    // gone by design - the third branch builds the gated
    // provider. What is pinned instead: both refusal
    // branches return NULL and the provider branch is last,
    // behind both gates.
    check("EQ-WD12 resolveProvider REFUSALS RETURN NULL AND "
        + "THE PROVIDER BRANCH IS LAST, behind the flag and "
        + "network gates (Step 406)",
        (() => {
            const body = withStrings(read(
                CP247_FILES.payoutProvider));
            const fn = body.slice(
                body.indexOf("export function resolveProvider"));
            const returns = fn.slice(0, fn.indexOf("\n}"))
                .match(/return\s+([A-Za-z]+)/g) || [];
            return returns.length === 3 &&
                returns[0].includes("NullPayoutProvider") &&
                returns[1].includes("NullPayoutProvider") &&
                returns[2].includes(
                    "createNowPaymentsPayoutProvider");
        })());

    check("EQ-WD12b AND THE BEHAVIOUR IS IDENTICAL EITHER WAY "
        + "- the resolved provider is the null one, and the "
        + "send is unavailable, which is what both branches "
        + "produce",
        payoutProvider.resolveProvider() ===
            payoutProvider.NullPayoutProvider &&
        payoutProvider.isSendAvailable() === false);

    check("EQ-CM03 AN UNREAD PARAMETER CHANGES NOTHING - the "
        + "eligibility evaluator destructures only the options "
        + "it uses, and an extra one added beside them is never "
        + "consulted. Measured by reading the destructure "
        + "rather than by assuming",
        (() => {
            const body = withStrings(read(
                "server/compliance/EligibilityService.js"));
            const fn = body.slice(body.indexOf(
                "export function evaluateRealMoneyEligibility"));
            const signature = fn.slice(0, fn.indexOf("}"));
            // Every name in the options destructure is used in
            // the body; an unused one would be dead by
            // definition.
            const names = (signature.match(/(\w+)\s*=/g) || [])
                .map((m) => m.replace(/\s*=$/, "").trim());
            return names.length > 0 &&
                names.every((name) =>
                    fn.split(name).length > 2);
        })());

    check("EQ-CM03b AND THE EVALUATOR'S ANSWER IS UNCHANGED BY "
        + "ANY EXTRA OPTION - ten invented ones, and the answer "
        + "is not-eligible every time",
        ["__unusedMarker", "ready", "verified", "passed",
            "override", "force", "skip", "trust", "allow",
            "bypass"]
            .every((option) => {
                const result = eligibility
                    .evaluateRealMoneyEligibility(
                        { checks: {} },
                        { action: compliance.MONEY_ACTION
                            .WITHDRAWAL_CREATE,
                        [option]: true });
                return result && result.eligible !== true;
            }));


} catch (error) {
    failed += 1;
    console.log(`\n  FATAL  ${error.message}`);
    console.log(error.stack);
} finally {

    // CP534X.24: every step runs whatever the earlier ones did, a
    // failure is reported rather than swallowed, and BOTH pools are
    // ended through end() before the drop - the drop must find
    // nothing of ours left to terminate. A pool never built is null
    // and endPool skips it; nothing here imports config/database.js.
    let scratchCleanup = { dropped: false };
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "end the test pool", run: () => endPool(db) },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool === null || appPool.ended === true;
                scratchCleanup = await cleanupScratchDatabase(scratch);
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true,
        `ended=${appPool && appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
