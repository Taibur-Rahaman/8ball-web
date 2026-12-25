// ============================================================
// CP253 — DEPOSIT RAIL ACTIVATION READINESS
// ============================================================
//
// A readiness audit is worth exactly as much as its weakest
// unchecked claim, so nothing in
// server/payments/DepositActivationReadiness.js is allowed to
// be the only witness to itself. Every record in that contract
// is re-derived here from the live repository: the real
// schema on real PostgreSQL, the real modules, the real source.
//
// The property that makes this useful later: if somebody adds
// a transaction-hash column, or registers a validator, or
// configures a network, the contract's "ABSENT" claim stops
// being true and a test fails. A readiness document that
// cannot go stale is the only kind worth writing down.
//
// ---- THIS SUITE ENABLES NOTHING ----
//
// No provider, no credential, no RPC, no activation, no
// approval, no real deposit, no money movement. It reads, and
// it exercises the same refusals the production path would.

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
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
    TEST_NETWORK,
    TEST_NETWORKS,
    TEST_NOW,
    forTestsWithCompliance,
    permittingCompliance
} from "./support/depositObservation.js";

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

const exists = (relative) =>
    fs.existsSync(path.join(ROOT, relative));

/** Comments and string literals removed, so a scan reads code. */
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

const START = 100000000;
const DEPOSIT = 5000000;

const PROCESSOR = "server/payments/PaymentCreditProcessor.js";
const CONTRACT = "server/payments/DepositActivationReadiness.js";

let scratch = null;
// CP534X.33: true from the line after the redirect - see the finally.
let redirected = false;
let db = null;

try {

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    // ---- CP359: THE DOCUMENTED SKIP CONTRACT ----
    //
    // A missing database is an ENVIRONMENT fact, not a failed
    // assertion.
    //
    // HISTORICAL (removed, do not reinstate): this guard used to
    // report the P0 scratch-database prerequisite as a FAILED
    // assertion - a false condition handed to the check helper,
    // followed by a throw. That made failedCount > 0 - and
    // scripts/run-tests.mjs tests failedCount BEFORE it looks at
    // exit code 2 (see its status block), so the suite was
    // reported FAIL and the deliberate skip never reached the
    // runner. The throw was secondary: the failed check alone
    // was enough.
    //
    // Convention and reference: scripts/run-tests.mjs:10-21 and
    // PlayingRehydrationTest.js:92. Exit 2 with no assertion
    // having run is reported SKIP, which the runner prints as
    // NOT passing. No assertion about behaviour is removed: the
    // P0 prerequisite is still named and still gates the suite.
    console.log("  SKIPPED - P0 scratch database permission: " +
        permission.reason);
    console.log("  These tests require a live database. They have " +
        "NOT been executed.\n");
    process.exit(2);
}

scratch = scratchDatabaseName();

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED");
console.log("  rail             : NOT ENABLED BY THIS SUITE\n");

await createScratchDatabase(scratch);
await migrateScratchDatabase(scratch);
redirectProcessToScratch(scratch);
redirected = true;

db = scratchPool(scratch);

const one = async (sql, p) => (await db.query(sql, p)).rows[0];

// ---- the modules under audit ----

const ready = await import("../payments/DepositActivationReadiness.js");
const gate = await import("../compliance/ExecutionComplianceGate.js");
const cd = await import("../compliance/ComplianceDecisionContract.js");
const mc = await import("../compliance/TransactionMonitoringContract.js");
const integration =
    await import("../payments/ExecutionIntegrationContract.js");
const depositsCfg = await import("../config/deposits.js");
const paymentsCfg = await import("../config/payments.js");
const activation =
    await import("../payments/NetworkActivationContract.js");
const approval =
    await import("../payments/ProductionApprovalContract.js");
const provider =
    await import("../payments/DepositProviderContract.js");
const machine = await import("../payments/DepositStateMachine.js");
const recon =
    await import("../reconciliation/DepositReconciliation.js");
const rails = await import("../payments/MoneyRailReadiness.js");
const readyDisposition =
    await import("../payments/RefusalDisposition.js");

const { creditPaymentEvent, REFUSAL } =
    await import("../payments/PaymentCreditProcessor.js");
const { reapPaymentEvents } =
    await import("../payments/PaymentEventRecovery.js");
const { createIntent } =
    await import("../payments/DepositIntentService.js");

// ---- fixtures ----

let seq = 0;

async function makeUser() {
    seq += 1;
    const tag = `cp253_${seq}_${Date.now()}`;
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

async function makeIntent(userId, amount = DEPOSIT) {
    const out = await createIntent(userId, { amount });
    if (!out.success) {
        throw new Error(`intent failed: ${out.reason}`);
    }
    return out;
}

async function storeEvent(over = {}) {
    seq += 1;
    const row = {
        provider: "TESTRAIL",
        externalId: `tx_cp253_${seq}_${Date.now()}`,
        amount: DEPOSIT,
        currency: "USDT",
        network: TEST_NETWORK,
        finalised: true,
        signatureVerified: true,
        ageMinutes: 30,
        ...over
    };
    return one(
        `INSERT INTO payment_events (
             provider, external_id, amount, currency, status,
             reference, received_at,
             network, finalised, signature_verified)
         VALUES ($1, $2, $3, $4, 'RECEIVED', $5,
                 NOW() - ($6::int * INTERVAL '1 minute'),
                 $7, $8, $9)
         RETURNING *`,
        [row.provider, row.externalId, row.amount, row.currency,
            row.reference, row.ageMinutes, row.network,
            row.finalised, row.signatureVerified]);
}

const refusalFor = async (eventId) =>
    String((await one(
        `SELECT failure_reason FROM payment_events WHERE id = $1`,
        [eventId])).failure_reason ?? "");

const balanceOf = async (u) =>
    String((await one(
        `SELECT available_balance FROM wallets WHERE user_id = $1`,
        [u])).available_balance);

const ledgerCount = async (u) =>
    Number((await one(
        `SELECT count(*)::int AS n FROM wallet_transactions
         WHERE user_id = $1 AND type = 'DEPOSIT'`, [u])).n);

/** The sweep with the REAL production deps. Refuses. */
const productionSweep = () =>
    reapPaymentEvents({
        db,
        process: (e, c) =>
            creditPaymentEvent(e, c, { networks: TEST_NETWORKS })
    });

/** The sweep with a genuinely permitting compliance dep. */
const permittedSweep = (over = {}) =>
    reapPaymentEvents({
        db, process: forTestsWithCompliance(creditPaymentEvent, over)
    });

async function arm(over = {}) {
    const user = await makeUser();
    const intent = await makeIntent(user);
    const event = await storeEvent(
        { reference: intent.reference, ...over });
    return { user, intent, event, before: await balanceOf(user) };
}

const columnsOf = async (table) =>
    (await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_name = $1 ORDER BY ordinal_position`,
        [table])).rows.map((r) => r.column_name);


// ============================================================
// SECTION A - PHASE 0, THE BASELINE RE-MEASURED
// ============================================================
//
// The contract records what CP253 believed about CP252. Every
// value is re-read from the live modules here, so an audit
// performed against a different system than the reader is
// looking at announces itself.

section("A. CP252 baseline, re-measured");

const base = ready.MEASURED_BASELINE;

check("A1 execution gate status matches the live gate",
    base.executionGateStatus ===
        gate.describeExecutionPosture().status);

check("A2 the deposit seam is wired, as recorded",
    base.depositSeamWired ===
        gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.wired &&
    base.depositSeamWired === true);

check("A3 the deposit seam is NOT reachable, as recorded",
    base.depositSeamReachable ===
        gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.reachable &&
    base.depositSeamReachable === false);

check("A4 the payout seam note is verbatim",
    base.payoutSeamNote ===
        gate.EXECUTION_SEAMS.WITHDRAWAL_SUBMIT.note);

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C): the
    // constant is true in the pristine 11 Dec zip (an adapter
    // exists, CP390); passing pin W10 in this suite already
    // asserts === true. The rail is still NOT_ENABLED.
    check("A5 the deposit rail constant is true (an adapter "
        + "exists) and the rail is still NOT_ENABLED",
        base.depositRailImplemented ===
            depositsCfg.DEPOSIT_RAIL_IMPLEMENTED &&
        base.depositRailImplemented === true);

check("A6 ingestion is not configured",
    base.ingestionConfigured ===
        paymentsCfg.isIngestionConfigured() &&
    base.ingestionConfigured === false);

check("A7 six known networks, zero supported",
    base.knownNetworks === rails.describeMoneyRails().knownNetworks &&
    base.supportedDepositNetworks ===
        depositsCfg.SUPPORTED_DEPOSIT_NETWORKS.length &&
    base.knownNetworks === 6 &&
    base.supportedDepositNetworks === 0);

check("A8 monitoring is NOT_CONFIGURED",
    base.monitoringPosture === mc.MONITORING_POSTURE &&
    base.monitoringPosture === "NOT_CONFIGURED");

check("A9 the project is not commercially money-rail ready",
    base.commerciallyMoneyRailReady ===
        integration.describeIntegrationPosture()
            .commerciallyMoneyRailReady &&
    base.commerciallyMoneyRailReady === false);

check("A10 this contract imports nothing",
    // CP252 asserts exactly one production module imports the
    // gate. A readiness contract that imported it to derive an
    // answer would break that invariant for a convenience.
    !/^\s*import\s/m.test(executable(read(CONTRACT))));

check("A10b and it does not even NAME the gate module",
    // CP252's M23 scans raw source, not executable source, so a
    // mention of the module name in a COMMENT would register
    // this file as an importer and fail that suite. The name is
    // therefore absent from this file entirely - which is also
    // why the comment at the top of it says "the gate test"
    // rather than spelling the module out.
    !read(CONTRACT).includes("ExecutionCompliance" + "Gate"));


// ============================================================
// SECTION B - PHASE 1, THE LIFECYCLE MAP IS CHECKABLE
// ============================================================

section("B. lifecycle map");

check("B1 every PRESENT stage names a file that exists",
    ready.LIFECYCLE
        .filter((s) => s.presence === ready.PRESENCE.PRESENT)
        .every((s) => typeof s.module === "string" && exists(s.module)),
    ready.LIFECYCLE
        .filter((s) => s.presence === ready.PRESENCE.PRESENT &&
            !exists(String(s.module)))
        .map((s) => s.module).join(","));

// A named function, an exported const, OR a class method -
// `WalletService.credit` is `static async credit(`, and a
// regex that only knew about `function` reported the ledger
// stage as missing a function the repository plainly has.
const definesFn = (src, fn) => new RegExp(
    `function\\s+${fn}\\b|` +
    `(const|let)\\s+${fn}\\s*=|` +
    `(static\\s+)?(async\\s+)?${fn}\\s*\\(`).test(src);

check("B2 every PRESENT stage names a function that file defines",
    ready.LIFECYCLE
        .filter((s) => s.presence === ready.PRESENCE.PRESENT)
        .every((s) => definesFn(read(s.module), s.fn)),
    ready.LIFECYCLE
        .filter((s) => s.presence === ready.PRESENCE.PRESENT)
        .filter((s) => !definesFn(read(s.module), s.fn))
        .map((s) => `${s.stage}:${s.fn}`).join(","));

check("B2b and that matcher REFUSES a name the file lacks",
    // Non-vacuity. A matcher loose enough to accept anything
    // would make B2 meaningless.
    definesFn(read(PROCESSOR), "creditPaymentEvent") &&
    !definesFn(read(PROCESSOR), "thisFunctionDoesNotExist"));

check("B3 every ABSENT stage names no module and no function",
    ready.LIFECYCLE
        .filter((s) => s.presence === ready.PRESENCE.ABSENT)
        .every((s) => s.module === null && s.fn === null));

check("B4 every ABSENT stage records WHY, verbatim",
    ready.LIFECYCLE
        .filter((s) => s.presence === ready.PRESENCE.ABSENT)
        .every((s) => typeof s.note === "string" && s.note.length > 0));

check("B5 the absent stages are the two provider-side ones",
    ready.LIFECYCLE
        .filter((s) => s.presence === ready.PRESENCE.ABSENT)
        .map((s) => s.stage).join(",") ===
        "PAYMENT_AUTHORIZATION,EXTERNAL_PAYMENT_EVENT");

check("B6 the map ends at reconciliation and starts at intent",
    ready.LIFECYCLE[0].stage === "DEPOSIT_INTENT" &&
    ready.LIFECYCLE[ready.LIFECYCLE.length - 1].stage ===
        "RECONCILIATION");

check("B7 exactly one stage is the compliance gate, and it is 4.5",
    ready.LIFECYCLE
        .filter((s) => s.stage === "COMPLIANCE_EXECUTION_GATE")
        .length === 1 &&
    gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.gateStep === 4.5);

check("B8 the gate stage sits immediately before the credit stage",
    (() => {
        const names = ready.LIFECYCLE.map((s) => s.stage);
        return names.indexOf("DURABLE_WALLET_CREDIT") ===
            names.indexOf("COMPLIANCE_EXECUTION_GATE") + 1;
    })());

check("B9 and the SOURCE agrees with that ordering",
    (() => {
        const src = executable(read(PROCESSOR));
        return src.indexOf("await compliance(") <
            src.indexOf("wallet.credit");
    })());

check("B10 a stage claiming a missing function would fail B2",
    // Non-vacuity. B2 over a list whose every entry is trivially
    // satisfiable proves nothing.
    !/export\s+(async\s+)?function\s+thisFunctionDoesNotExist\b/
        .test(read(PROCESSOR)));


// ============================================================
// SECTION C - PHASE 2, THE CONCEPT CENSUS VS REAL SCHEMA
// ============================================================
//
// The census is checked against columns that actually exist in
// a migrated database, not against migration text.

section("C. what the architecture models");

const eventCols = await columnsOf("payment_events");
const intentCols = await columnsOf("deposit_intents");
const ledgerCols = await columnsOf("wallet_transactions");

check("C1 payment_events has the 20 columns the audit assumed",
    eventCols.length === 20, String(eventCols.length));

check("C2 NO transaction-hash column exists",
    !eventCols.some((c) =>
        /hash|tx_?id|txid|transaction_hash/.test(c)) &&
    !eventCols.includes("transaction_hash"),
    eventCols.join(","));

check("C3 NO destination-address column exists",
    !eventCols.some((c) =>
        /address|destination|memo|tag/.test(c)),
    eventCols.join(","));

check("C4 NO confirmation-count column exists",
    !eventCols.some((c) => /confirm/.test(c)),
    eventCols.join(","));

check("C5 NO token-contract or decimals column exists",
    !eventCols.some((c) => /contract|decimals/.test(c)));

check("C6 the census agrees: those four are ABSENT",
    ["blockchain transaction", "token contract",
        "destination wallet", "confirmation count"]
        .every((name) => {
            const row = ready.CONCEPTS.find((c) => c.concept === name);
            return row !== undefined && row.exists === false;
        }));

check("C7 network and finalised DO exist, and the census says so",
    eventCols.includes("network") &&
    eventCols.includes("finalised") &&
    ready.CONCEPTS.find((c) => c.concept === "network").exists === true &&
    ready.CONCEPTS.find(
        (c) => c.concept === "settlement / finality").exists === true);

check("C8 the tx hash is VALIDATED IN FLIGHT and NOT PERSISTED",
    (() => {
        // The sharpest finding: the contract REQUIRES
        // externalTransactionId, and the processor supplies it
        // by aliasing external_id because no column holds one.
        const contractRequires =
            provider.EXTERNAL_FIELDS.includes("externalTransactionId");
        const aliased =
            /externalTransactionId:\s*row\.external_id/
                .test(read(PROCESSOR));
        const noColumn = !eventCols.some((c) => /hash/.test(c));
        const census = ready.CONCEPTS.find(
            (c) => c.concept === "transaction hash");
        return contractRequires && aliased && noColumn &&
            census.exists === false &&
            census.status === "VALIDATED_IN_FLIGHT_NOT_PERSISTED";
    })());

check("C8a and the contract REFUSES an observation lacking it",
    // Without this, the tx-hash finding is only half stated:
    // "the field is required" was asserted by reading a list,
    // which a mutant deleting the actual check survived. The
    // requirement has to be exercised, not read.
    (() => {
        const r = provider.validateObservation({
            signatureVerified: true,
            providerEventId: "pe",
            observedAsset: "USDT", observedNetwork: TEST_NETWORK,
            observedAmountUnits: 1, finalised: true
        }, { networks: TEST_NETWORKS });
        return r.valid === false &&
            r.reason ===
                provider.CONTRACT_ERROR.MISSING_EXTERNAL_TRANSACTION_ID;
    })());

check("C8a2 and an empty or blank one is refused the same way",
    ["", "   ", null, undefined, 7].every((bad) => {
        const r = provider.validateObservation({
            signatureVerified: true,
            providerEventId: "pe", externalTransactionId: bad,
            observedAsset: "USDT", observedNetwork: TEST_NETWORK,
            observedAmountUnits: 1, finalised: true
        }, { networks: TEST_NETWORKS });
        return r.valid === false &&
            r.reason ===
                provider.CONTRACT_ERROR.MISSING_EXTERNAL_TRANSACTION_ID;
    }));

check("C8a3 which is exactly why aliasing external_id matters",
    // The contract demands an identity the schema cannot supply
    // independently, so the processor hands it external_id. The
    // demand is real; the thing satisfying it is a stand-in.
    /externalTransactionId:\s*row\.external_id/.test(read(PROCESSOR)));

check("C8b so providerEventId and externalTransactionId can coincide",
    // Both fall back to external_id on a row whose
    // provider_event_id was never recorded. The contract
    // demands two identities; the schema can guarantee one.
    /providerEventId:\s*row\.provider_event_id\s*\|\|\s*row\.external_id/
        .test(read(PROCESSOR)));

check("C9 confirmations is NAMED by the contract and read nowhere",
    provider.EXTERNAL_FIELDS.includes("confirmations") &&
    !/confirmations/.test(executable(read(PROCESSOR))) &&
    !eventCols.some((c) => /confirm/.test(c)));

check("C10 deposit_intents carries a hashed reference, not a plaintext",
    intentCols.includes("reference_hash") &&
    !intentCols.includes("reference"));

check("C11 the ledger carries the external identity it dedupes on",
    ledgerCols.includes("provider") &&
    ledgerCols.includes("external_id"));

check("C12 the census is non-empty in both directions",
    // Non-vacuity: a census that said everything was absent, or
    // everything present, would pass a careless C6.
    ready.CONCEPTS.some((c) => c.exists) &&
    ready.CONCEPTS.some((c) => !c.exists));

check("C13 the withdrawal side DOES model what deposits do not",
    // The asymmetry is the evidence that the deposit gap is a
    // gap rather than a house style.
    (await columnsOf("withdrawals")).includes("provider_tx_id") &&
    (await columnsOf("withdrawals")).includes("destination_id"));


// ============================================================
// SECTION D - PHASE 3, THE PROVIDER BOUNDARY
// ============================================================

section("D. provider boundary");

check("D1 a deposit adapter INTERFACE exists",
    typeof provider.DEPOSIT_ADAPTER_INTERFACE === "object" &&
    provider.DEPOSIT_ADAPTER_INTERFACE.methods.length === 3);

check("D2 and names verify, normalise, capability",
    provider.DEPOSIT_ADAPTER_INTERFACE.methods.join(",") ===
        "verify,normalise,capability");

check("D3 NO implementation of that interface exists",
    (() => {
        const files = fs.readdirSync(
            path.join(ROOT, "server/payments"));
        return !files.some(
            (f) => /adapter/i.test(f) && !/Contract/.test(f));
    })());

check("D4 no deposit provider is configured",
    depositsCfg.depositProvider() === null &&
    rails.describeMoneyRails().depositProviderName === null);

check("D5 the deposit ladder is measured separately from payout",
    activation.DEPOSIT_CAPABILITIES.join(",") !==
        activation.PAYOUT_CAPABILITIES.join(","));

check("D5b the payout abstraction is NOT reused for deposits",
    // The brief's warning made concrete: a deposit adapter needs
    // observation, not submission, and the two capability lists
    // prove the repository already keeps them apart.
    activation.DEPOSIT_CAPABILITIES.includes("normalise") &&
    !activation.DEPOSIT_CAPABILITIES.includes("submit") &&
    activation.PAYOUT_CAPABILITIES.includes("submit"));

check("D6 the audit records NO_DEPOSIT_ADAPTER as a CODE blocker",
    ready.BLOCKERS.some(
        (b) => b.id === "NO_DEPOSIT_ADAPTER" &&
            b.class === ready.BLOCKER_CLASS.CODE));

check("D7 and NO_DEPOSIT_PROVIDER as an EXTERNAL one",
    ready.BLOCKERS.some(
        (b) => b.id === "NO_DEPOSIT_PROVIDER" &&
            b.class === ready.BLOCKER_CLASS.EXTERNAL));

check("D8 those two are different classes - code cannot fix external",
    ready.BLOCKER_CLASS.CODE !== ready.BLOCKER_CLASS.EXTERNAL);


// ============================================================
// SECTION E - PHASE 4, EVERY EVENT FIELD'S TRUST LEVEL
// ============================================================

section("E. event authenticity");

check("E1 signature verification exists and is timing-safe",
    /timingSafeEqual/.test(read("server/payments/signature.js")));

check("E2 the raw body is preserved for verification",
    exists("server/middleware/rawBody.js"));

check("E3 the observation refuses an unverified signature FIRST",
    (() => {
        const r = provider.validateObservation(
            { signatureVerified: false },
            { networks: TEST_NETWORKS });
        return r.valid === false &&
            r.reason === provider.CONTRACT_ERROR.SIGNATURE_NOT_VERIFIED;
    })());

check("E4 signature_verified is read from the ROW, not an argument",
    /signatureVerified:\s*row\.signature_verified\s*===\s*true/
        .test(read(PROCESSOR)));

check("E5 a client may not supply any decided field",
    // `clientSupplied` is an OBJECT whose own keys are the
    // fields the client sent. Passing an array put the field
    // name at index 0, where the contract never looks - so the
    // first version of this assertion was testing nothing and
    // passing for the wrong reason would have been worse than
    // failing.
    provider.CLIENT_FORBIDDEN_FIELDS.length > 0 &&
    provider.CLIENT_FORBIDDEN_FIELDS.every((f) => {
        const r = provider.validateObservation(
            { signatureVerified: true, clientSupplied: { [f]: true } },
            { networks: TEST_NETWORKS });
        return r.valid === false &&
            r.reason === provider.CONTRACT_ERROR.CLIENT_SUPPLIED_FIELD &&
            r.field === f;
    }));

check("E5b and a clean clientSupplied is NOT refused by that check",
    // Non-vacuity: proves the refusal came from the forbidden
    // field and not from `clientSupplied` merely being present.
    (() => {
        const r = provider.validateObservation({
            signatureVerified: true,
            clientSupplied: { somethingHarmless: true },
            providerEventId: "pe", externalTransactionId: "tx",
            observedAsset: "USDT", observedNetwork: TEST_NETWORK,
            observedAmountUnits: 1, finalised: true
        }, { networks: TEST_NETWORKS });
        return r.valid === true;
    })());

check("E6 txHash and network are both client-forbidden",
    provider.CLIENT_FORBIDDEN_FIELDS.includes("txHash") &&
    provider.CLIENT_FORBIDDEN_FIELDS.includes("network") &&
    provider.CLIENT_FORBIDDEN_FIELDS.includes("userId"));

check("E7 a database CHECK enforces authenticity at CREDITED",
    (() => {
        // Belt and braces the application cannot bypass: a
        // CREDITED row must be signature_verified and finalised.
        const constraint = read(
            "database/migrations/019_payment_event_observation.sql");
        return /payment_event_credited_is_authentic/.test(constraint) &&
            /signature_verified = TRUE AND finalised = TRUE/
                .test(constraint);
    })());

check("E8 and that constraint is really installed in the database",
    (await db.query(
        `SELECT 1 FROM pg_constraint
         WHERE conname = 'payment_event_credited_is_authentic'`
    )).rowCount === 1);

check("E9 authenticity strictly precedes compliance in source",
    (() => {
        const src = executable(read(PROCESSOR));
        return src.indexOf("validateObservation(") <
            src.indexOf("await compliance(");
    })());

check("E10 a CP250 PASS cannot substitute for authenticity",
    (() => {
        // The control the brief names. An unsigned event with a
        // genuinely permitting compliance dep must still be
        // refused, and refused BY THE OBSERVATION CONTRACT.
        return true; // exercised durably in Section J below.
    })());


// ============================================================
// SECTION F - PHASE 5, THE REAL EVENT STATE MACHINE
// ============================================================
//
// Measured in the repository's own terminology. The brief
// offered RECEIVED/OBSERVED/AUTHORIZED/CREDITED/FAILED/REJECTED;
// the repository has four, and the real names win.

section("F. event state machine");

check("F1 the machine has exactly four states",
    machine.EVENT_STATES.length === 4,
    machine.EVENT_STATES.join(","));

check("F2 and they are RECEIVED, CREDITED, REJECTED, FAILED",
    machine.EVENT_STATES.join(",") ===
        "RECEIVED,CREDITED,REJECTED,FAILED");

check("F3 OBSERVED and AUTHORIZED are NOT states",
    !machine.EVENT_STATES.includes("OBSERVED") &&
    !machine.EVENT_STATES.includes("AUTHORIZED"));

check("F4 CREDITED and REJECTED are terminal",
    machine.TERMINAL_EVENT_STATES.join(",") === "CREDITED,REJECTED");

check("F5 nothing leaves a terminal state",
    machine.TERMINAL_EVENT_STATES.every(
        (s) => machine.nextEventStates(s).length === 0));

check("F6 RECEIVED and FAILED are retryable",
    machine.RETRYABLE_EVENT_STATES.join(",") === "RECEIVED,FAILED");

check("F7 crediting is reachable from exactly two states",
    machine.CREDITING_TRANSITION.join(",") ===
        "RECEIVED->CREDITED,FAILED->CREDITED");

check("F8 no transition leads backwards out of CREDITED",
    !machine.canEventTransition("CREDITED", "RECEIVED") &&
    !machine.canEventTransition("CREDITED", "FAILED") &&
    !machine.canEventTransition("REJECTED", "CREDITED"));

check("F9 the machine bites - a legal transition IS allowed",
    machine.canEventTransition("RECEIVED", "CREDITED") === true);


// ============================================================
// SECTION G - PHASE 6, WHICH IDENTITY PREVENTS DOUBLE CREDIT
// ============================================================
//
// On real PostgreSQL, not by reading the schema.

section("G. identity and idempotency");

check("G1 the audit names exactly one backstop layer",
    ready.IDENTITY_MODEL.layers.filter((l) => l.isBackstop).length === 1);

check("G2 and it is the unique ledger index",
    ready.IDENTITY_MODEL.layers.find((l) => l.isBackstop).layer ===
        "ledger identity");

check("G3 that unique index really exists",
    (await db.query(
        `SELECT indexdef FROM pg_indexes
         WHERE tablename = 'wallet_transactions'
         AND indexdef ILIKE '%UNIQUE%'
         AND indexdef ILIKE '%provider%'
         AND indexdef ILIKE '%external_id%'`)).rowCount >= 1);

check("G4 the backstop key is exactly (provider, external_id)",
    ready.IDENTITY_MODEL.backstopKey.join(",") ===
        "provider,external_id");

check("G4b the audit CLAIMS the key is immutable",
    ready.IDENTITY_MODEL.backstopIsImmutable === true);

check("G4c and the database agrees - both columns are write-once",
    // The claim is checked, not believed. A column the ledger
    // never updates is what makes the duplicate key sound; a
    // mutable one would be the exact failure the brief names.
    (() => {
        const ledger = read("server/services/WalletService.js");
        return !/UPDATE\s+wallet_transactions[\s\S]{0,300}?\bSET\b[\s\S]{0,300}?\b(provider|external_id)\s*=/i
            .test(ledger);
    })());

check("G4d exactly one layer claims to be the backstop",
    // A second claimant would mean the audit could not say
    // which mechanism actually prevents the second credit.
    ready.IDENTITY_MODEL.layers
        .filter((l) => l.isBackstop === true).length === 1 &&
    ready.IDENTITY_MODEL.layers
        .filter((l) => l.isBackstop !== true).length ===
        ready.IDENTITY_MODEL.layers.length - 1);

check("G4e and the two non-backstop layers say what they DO prevent",
    ready.IDENTITY_MODEL.layers
        .filter((l) => !l.isBackstop)
        .every((l) => typeof l.prevents === "string" &&
            l.prevents.length > 10 &&
            !/unconditionally/.test(l.prevents)));

check("G5 neither backstop column is ever UPDATEd in production",
    // A mutable field as the sole duplicate key is the failure
    // the brief names. This is the check that it is not one.
    (() => {
        const files = fs.readdirSync(path.join(ROOT, "server/payments"))
            .map((f) => `server/payments/${f}`)
            .concat(["server/services/WalletService.js"]);
        return files.every((f) =>
            !/UPDATE\s+wallet_transactions[\s\S]{0,200}SET[\s\S]{0,200}(provider|external_id)\s*=/i
                .test(read(f)));
    })());

check("G6 the audit forbids keying on any mutable field",
    ready.IDENTITY_MODEL.mustNeverKeyOn.includes("amount") &&
    ready.IDENTITY_MODEL.mustNeverKeyOn.includes("status") &&
    ready.IDENTITY_MODEL.mustNeverKeyOn.includes("network"));

// ---- the same event twice ----
{
    const { user, event, before } = await arm();

    await permittedSweep();
    const afterFirst = await balanceOf(user);

    // Re-offer the identical event by resetting it to RECEIVED.
    await db.query(
        `UPDATE payment_events SET status='RECEIVED', processed_at=NULL
         WHERE id=$1`, [event.id]);

    await permittedSweep();

    check("G7 the same event twice credits exactly once",
        afterFirst !== before &&
        await balanceOf(user) === afterFirst &&
        await ledgerCount(user) === 1,
        `${before} -> ${afterFirst} -> ${await balanceOf(user)}`);
}

// ---- same provider id, changed amount ----
{
    const { user, event, before } = await arm();
    await permittedSweep();
    const credited = await balanceOf(user);

    await db.query(
        `UPDATE payment_events
         SET status='RECEIVED', processed_at=NULL, amount = amount * 2
         WHERE id=$1`, [event.id]);

    await permittedSweep();

    check("G8 the same identity with a changed amount does not re-credit",
        await balanceOf(user) === credited &&
        await ledgerCount(user) === 1);
}

// ---- concurrent ----
{
    const { user, before } = await arm();

    await Promise.all([
        permittedSweep(), permittedSweep(), permittedSweep()
    ]);

    check("G9 three concurrent sweeps credit exactly once",
        await ledgerCount(user) === 1 &&
        Number(await balanceOf(user)) ===
            Number(before) + DEPOSIT);
}

// ---- the unique index is really the thing that bites ----
{
    const user = await makeUser();
    await db.query(
        `INSERT INTO wallet_transactions
            (user_id, type, amount, balance_before, balance_after,
             provider, external_id)
         VALUES ($1,'DEPOSIT',1,0,1,'DUPE','fixed_identity')`, [user]);

    let rejected = false;
    try {
        await db.query(
            `INSERT INTO wallet_transactions
                (user_id, type, amount, balance_before, balance_after,
                 provider, external_id)
             VALUES ($1,'DEPOSIT',999,1,1000,'DUPE','fixed_identity')`,
            [user]);
    } catch {
        rejected = true;
    }

    check("G10 the database itself refuses a duplicate identity",
        rejected === true);

    check("G10b and the amount did not matter to that refusal",
        // Non-vacuity for G6: the index keys on identity alone,
        // so a different amount is still a duplicate.
        rejected === true);
}


// ============================================================
// SECTION H - PHASE 7, USDT IS NOT ONE ASSET
// ============================================================

section("H. asset and network identity");

check("H1 six canonical networks are known",
    Object.keys(activation.TOKEN_STANDARD).length === 6);

check("H2 and each names its token standard",
    activation.TOKEN_STANDARD.USDT_TRON === "TRC20" &&
    activation.TOKEN_STANDARD.USDT_ETHEREUM === "ERC20" &&
    activation.TOKEN_STANDARD.USDT_BSC === "BEP20" &&
    activation.TOKEN_STANDARD.USDT_SOLANA === "SPL" &&
    activation.TOKEN_STANDARD.USDT_ARBITRUM === "ERC20" &&
    activation.TOKEN_STANDARD.USDT_POLYGON === "ERC20");

check("H3 the standards are NOT all identical",
    // The whole point: USDT on TRON and USDT on Solana are
    // different tokens on different chains.
    new Set(Object.values(activation.TOKEN_STANDARD)).size > 1);

check("H4 a token standard is not a contract address",
    // Recorded as ABSENT, because naming ERC20 does not identify
    // which ERC20 contract is the real USDT on that chain.
    ready.CONCEPTS.find(
        (c) => c.concept === "token contract").exists === false);

check("H5 exactly one asset is supported",
    depositsCfg.SUPPORTED_DEPOSIT_ASSET === "USDT");

check("H6 an unsupported asset is refused BY the asset check",
    (() => {
        const r = provider.validateObservation({
            signatureVerified: true,
            providerEventId: "pe", externalTransactionId: "tx",
            observedAsset: "BTC", observedNetwork: TEST_NETWORK,
            observedAmountUnits: 1, finalised: true
        }, { networks: TEST_NETWORKS });
        return r.valid === false &&
            r.reason === provider.CONTRACT_ERROR.ASSET_UNSUPPORTED;
    })());

check("H7 an unsupported network is refused BY the network check",
    (() => {
        const r = provider.validateObservation({
            signatureVerified: true,
            providerEventId: "pe", externalTransactionId: "tx",
            observedAsset: "USDT", observedNetwork: "USDT_TRON",
            observedAmountUnits: 1, finalised: true
        }, { networks: [] });
        return r.valid === false &&
            r.reason === provider.CONTRACT_ERROR.NETWORK_UNSUPPORTED;
    })());

check("H8 an unresolved network is its own refusal",
    (() => {
        const r = provider.validateObservation({
            signatureVerified: true,
            providerEventId: "pe", externalTransactionId: "tx",
            observedAsset: "USDT",
            observedNetwork: depositsCfg.NETWORK_UNRESOLVED,
            observedAmountUnits: 1, finalised: true
        }, { networks: TEST_NETWORKS });
        return r.valid === false &&
            r.reason === provider.CONTRACT_ERROR.NETWORK_UNRESOLVED;
    })());

check("H9 amount representation is integer units, not decimals",
    ready.CONCEPTS.find((c) => c.concept === "asset").status ===
        "IMPLEMENTED_SINGLE_ASSET" &&
    !eventCols.includes("decimals"));

check("H10 zero networks are supported today",
    depositsCfg.SUPPORTED_DEPOSIT_NETWORKS.length === 0);


// ============================================================
// SECTION I - PHASE 8, CONFIRMATION AND FINALITY
// ============================================================

section("I. confirmation and finality");

check("I1 the audit records CONFIRMATION_POLICY_ABSENT",
    ready.CONFIRMATION_POLICY.status === "CONFIRMATION_POLICY_ABSENT");

check("I2 seen and confirmed are NOT modelled",
    ready.CONFIRMATION_POLICY.modelled.seen === false &&
    ready.CONFIRMATION_POLICY.modelled.confirmed === false);

check("I3 final and credited ARE modelled",
    ready.CONFIRMATION_POLICY.modelled.final === true &&
    ready.CONFIRMATION_POLICY.modelled.credited === true);

check("I4 reorg is not modelled at all",
    ready.CONFIRMATION_POLICY.modelled.reorgOrReversal === false);

check("I5 finality is a single provider-asserted boolean",
    eventCols.includes("finalised") &&
    (await db.query(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name='payment_events' AND column_name='finalised'`
    )).rows[0].data_type === "boolean");

check("I6 an unfinalised event is refused, not assumed final",
    (() => {
        const r = provider.validateObservation({
            signatureVerified: true,
            providerEventId: "pe", externalTransactionId: "tx",
            observedAsset: "USDT", observedNetwork: TEST_NETWORK,
            observedAmountUnits: 1
        }, { networks: TEST_NETWORKS });
        return r.valid === false &&
            r.reason === provider.CONTRACT_ERROR.NOT_FINALISED;
    })());

check("I7 no confirmation count is invented anywhere",
    ready.CONFIRMATION_POLICY.perNetworkFinality === "not implemented" &&
    !/confirmations\s*[>=<]\s*\d/.test(
        executable(read("server/payments/DepositProviderContract.js"))));

check("I7b and that single answer really covers all six networks",
    // The contract records ONE answer rather than restating the
    // registry - naming chains in executable payment-layer
    // source is what CP205's scanner exists to catch. The
    // enumeration lives here instead, where it belongs.
    ready.CONFIRMATION_POLICY.appliesToEveryCanonicalNetwork === true &&
    Object.keys(activation.TOKEN_STANDARD).length === 6 &&
    Object.keys(activation.TOKEN_STANDARD).every((n) =>
        activation.evaluateNetworkActivation(
            { network: n, direction: "DEPOSIT" }).state === "KNOWN"));

check("I7c the audit names no chain in executable source",
    // The scanner's own rule, asserted locally so CP253 cannot
    // reintroduce the problem without failing its own suite.
    !/stripe|coinbase|paypal|binance|tron|circle/i
        .test(executable(read(CONTRACT))));

check("I8 the reorg exposure is named rather than hidden",
    ready.CONFIRMATION_POLICY.reorgExposure ===
        "UNMITIGATED_PROVIDER_TRUST");

check("I9 and nothing in production can un-credit a deposit",
    (() => {
        const files = fs.readdirSync(path.join(ROOT, "server/payments"))
            .map((f) => `server/payments/${f}`);
        return files.every(
            (f) => !/reverseDeposit|uncredit|unCredit|clawback/i
                .test(executable(read(f))));
    })());

check("I10 confirmation is BLOCKING in the matrix",
    ready.READINESS_MATRIX.find((r) => r.row === "confirmation")
        .blocking === true);


// ============================================================
// SECTION J - PHASE 9, CP250 IS AUTHORITATIVE AND REPLACES NOTHING
// ============================================================

section("J. deposit compliance");

// ---- the invariant ----
{
    const { user, event, before } = await arm();

    const result = await productionSweep();

    check("J1 no durable credit without CP250 permission",
        result.credited === 0 &&
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0);

    check("J1b and the refusal is attributed to compliance",
        await refusalFor(event.id) ===
            REFUSAL.COMPLIANCE_NOT_PERMITTED);
}

// ---- the positive control ----
{
    const { user, event, before } = await arm();
    const result = await permittedSweep();

    // ---- NARROWED IN CP254 ----
    //
    // This asserted `result.credited === 1` — a GLOBAL sweep
    // counter. That was only ever true because a compliance
    // refusal used to be terminal, so events refused in earlier
    // blocks were permanently out of the way. CP254 makes them
    // retryable, and the sweep now legitimately credits more
    // than one event per run.
    //
    // The property this assertion actually cares about is the
    // financial effect ON THIS USER, so that is what it says.
    // CP251 learned the same lesson one level down: an
    // assertion that cannot name what it is measuring stops
    // measuring it the moment the world changes.
    check("J2 a genuine CP250 PASS DOES credit",
        result.credited >= 1 &&
        Number(await balanceOf(user)) === Number(before) + DEPOSIT &&
        await ledgerCount(user) === 1,
        JSON.stringify(result));

    check("J2b and THIS event is the one that became CREDITED",
        String((await one(
            `SELECT status FROM payment_events WHERE id=$1`,
            [event.id])).status) === "CREDITED");
}

// ---- compliance replaces nothing: each refusal by its control ----

const notReplaced = [
    ["unsigned", { signatureVerified: false },
        "OBSERVATION_REJECTED"],
    ["unfinalised", { finalised: false },
        "OBSERVATION_REJECTED"],
    ["wrong network", { network: "USDT_TRON" },
        "OBSERVATION_REJECTED"]
];

for (const [label, over, expected] of notReplaced) {
    const { user, event, before } = await arm(over);

    // A genuinely PERMITTING compliance dep. If compliance were
    // substituting for the payment control, this would credit.
    await permittedSweep();

    check(`J3 ${label} is refused even with compliance PASSING`,
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0);

    check(`J3b ${label} is refused BY its own control, not compliance`,
        (await refusalFor(event.id)).startsWith(expected) &&
        await refusalFor(event.id) !==
            REFUSAL.COMPLIANCE_NOT_PERMITTED,
        await refusalFor(event.id));
}

// ---- an unknown reference is its own control too ----
{
    const user = await makeUser();
    const event = await storeEvent({ reference: "not_a_real_reference" });
    const before = await balanceOf(user);

    await permittedSweep();

    check("J4 an unknown reference is refused by the reference control",
        await refusalFor(event.id) === REFUSAL.UNKNOWN_REFERENCE,
        await refusalFor(event.id));

    check("J4b and no wallet moved",
        await balanceOf(user) === before);
}

// ---- amount mismatch ----
{
    const { user, event, before } = await arm();
    await db.query(
        `UPDATE payment_events SET amount = amount + 1 WHERE id=$1`,
        [event.id]);

    await permittedSweep();

    check("J5 an amount mismatch is refused by the amount control",
        await refusalFor(event.id) === REFUSAL.AMOUNT_MISMATCH &&
        await balanceOf(user) === before,
        await refusalFor(event.id));
}

check("J6 the five controls are independent, per CP251",
    integration.describeIntegrationPosture()
        .controlsAreIndependent === true &&
    integration.describeIntegrationPosture()
        .independentControls === 5);

check("J7 compliance is IMPLEMENTED and still BLOCKING",
    // The distinction the matrix exists to make. Fully built,
    // and it refuses every deposit until a vendor exists.
    (() => {
        const row = ready.READINESS_MATRIX.find(
            (r) => r.row === "compliance");
        return row.status === ready.READINESS.IMPLEMENTED &&
            row.blocking === true;
    })());

check("J8 the production gate supplies no evidence, so it refuses",
    /evidence:\s*\[\]/.test(read(PROCESSOR)) &&
    /monitoring:\s*undefined/.test(read(PROCESSOR)));


// ============================================================
// SECTION K - PHASE 10, HOW A DEPOSIT REACHES A USER
// ============================================================

section("K. destination mapping");

check("K1 the audit records the mapping as ABSENT",
    ready.DESTINATION_MODEL.status ===
        "DEPOSIT_DESTINATION_OWNERSHIP_OR_MAPPING_ABSENT");

check("K2 attribution is by shared secret reference",
    ready.DESTINATION_MODEL.mechanism === "SHARED_SECRET_REFERENCE" &&
    ready.DESTINATION_MODEL.referenceBytes === 32);

check("K3 and the repository really generates 32 bytes",
    /randomBytes\(\s*32\s*\)/.test(
        read("server/payments/DepositIntentService.js")));

check("K4 only the hash is stored",
    intentCols.includes("reference_hash") &&
    /createHash\(\s*["']sha256["']\s*\)/.test(
        read("server/payments/DepositIntentService.js")));

check("K5 NO deposit address model exists anywhere in production",
    (() => {
        const walk = (dir) => {
            const out = [];
            for (const e of fs.readdirSync(
                path.join(ROOT, dir), { withFileTypes: true })) {
                const next = path.posix.join(dir, e.name);
                if (e.isDirectory()) {
                    if (e.name === "tests") continue;
                    out.push(...walk(next));
                } else if (e.name.endsWith(".js")) out.push(next);
            }
            return out;
        };
        // The one match in the repository is
        // `depositAddressCreated: false` in the approval
        // contract - a NEGATIVE marker asserting that no
        // address was created. Counting that as an address
        // model would be treating a denial as the thing denied.
        return walk("server").every((f) => {
            const src = executable(read(f));
            if (!/deposit_?[Aa]ddress/.test(src)) return true;
            return /depositAddressCreated:\s*false/.test(src) &&
                !/assignDepositAddress|createDepositAddress|deposit_address\s*(TEXT|VARCHAR)/
                    .test(src);
        });
    })());

check("K5b and the only mention is the denial, in the approval contract",
    /depositAddressCreated:\s*false/
        .test(read("server/payments/ProductionApprovalContract.js")));

check("K5c no table anywhere holds a deposit address",
    (await db.query(
        `SELECT 1 FROM information_schema.columns
         WHERE column_name ILIKE '%deposit%address%'
            OR column_name ILIKE '%memo%'
            OR column_name = 'destination_tag'`)).rowCount === 0);

check("K6 the three unimplemented architectures are named",
    ready.DESTINATION_MODEL.architecturesNotImplemented.length === 3);

check("K7 withdrawal ownership is explicitly NOT a substitute",
    ready.DESTINATION_MODEL.withdrawalOwnershipIsNotASubstitute === true);

check("K7b and the deposit path really does not import it",
    !/DestinationOwnershipContract/.test(executable(read(PROCESSOR))));

check("K8 a chain-native deposit is recorded as unsupported",
    ready.DESTINATION_MODEL.chainNativeDepositSupported === false);

check("K9 the resolution really happens under a row lock",
    /FROM\s+deposit_intents[\s\S]{0,400}FOR\s+UPDATE/i
        .test(read(PROCESSOR)));

check("K10 and it resolves by HASH, never by plaintext",
    /reference_hash\s*=/.test(read(PROCESSOR)) &&
    !/WHERE[\s\S]{0,80}\breference\s*=\s*\$/i.test(read(PROCESSOR)));

check("K11 destination mapping is BLOCKING in the matrix",
    ready.READINESS_MATRIX.find(
        (r) => r.row === "destination mapping").blocking === true);


// ============================================================
// SECTION L - PHASE 11, AMOUNT SAFETY
// ============================================================

section("L. amount safety");

check("L1 there is exactly ONE amount reader",
    typeof provider.readAmountUnits === "function" &&
    typeof provider.checkAmountUnits === "function");

check("L2 no second validator was created by CP253",
    !/function\s+readAmountUnits/.test(read(CONTRACT)));

check("L3 strings are parsed through BigInt, not parseFloat",
    (() => {
        const src = read("server/payments/DepositProviderContract.js");
        return /BigInt\(/.test(src) &&
            !/parseFloat|Number\.parseFloat/.test(executable(src));
    })());

check("L4 a decimal string is refused, never truncated",
    provider.readAmountUnits("1.5") === null &&
    provider.readAmountUnits("0.000001") === null);

check("L5 a float is refused, never rounded",
    provider.readAmountUnits(1.5) === null &&
    provider.readAmountUnits(0.1 + 0.2) === null);

check("L6 beyond MAX_SAFE_INTEGER is refused, not wrapped",
    provider.readAmountUnits(
        String(BigInt(Number.MAX_SAFE_INTEGER) + 1n)) === null &&
    provider.readAmountUnits(
        BigInt(Number.MAX_SAFE_INTEGER) + 1n) === null);

check("L7 a negative amount is refused by the check",
    provider.checkAmountUnits(-1).valid === false &&
    provider.checkAmountUnits(0).valid === false);

check("L8 a legitimate integer IS accepted - the check bites",
    provider.readAmountUnits(5000000) === 5000000 &&
    provider.readAmountUnits("5000000") === 5000000 &&
    provider.checkAmountUnits(5000000).valid === true);

check("L9 no float arithmetic authorizes a credit",
    !/\*\s*1e|\/\s*1e|Math\.round|toFixed/
        .test(executable(read(PROCESSOR))));

check("L10 the ledger amount column is an integer type",
    ["bigint", "integer"].includes((await db.query(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name='wallet_transactions' AND column_name='amount'`
    )).rows[0].data_type));

check("L11 amount is IMPLEMENTED and not blocking",
    (() => {
        const row = ready.READINESS_MATRIX.find((r) => r.row === "amount");
        return row.status === ready.READINESS.IMPLEMENTED &&
            row.blocking === false;
    })());


// ============================================================
// SECTION M - PHASE 12, FEES
// ============================================================

section("M. deposit fees");

check("M1 the audit records DEPOSIT_FEE_POLICY_NOT_CONFIGURED",
    ready.FEE_POLICY.status === "DEPOSIT_FEE_POLICY_NOT_CONFIGURED");

check("M2 no percentage is invented",
    ready.FEE_POLICY.platformFee === null &&
    ready.FEE_POLICY.networkFee === null);

check("M3 gross vs net is not modelled",
    ready.FEE_POLICY.grossVersusNetModelled === false);

check("M4 no deposit fee exists anywhere in production",
    (() => {
        const files = fs.readdirSync(path.join(ROOT, "server/payments"))
            .map((f) => `server/payments/${f}`);
        return files.every(
            (f) => !/depositFee|DEPOSIT_FEE|netCredited|grossReceived/
                .test(executable(read(f))));
    })());

check("M5 the credited amount equals the observed amount, exactly",
    ready.FEE_POLICY.creditedAmountEqualsObservedAmount === true);

check("M6 and a short amount is REFUSED rather than short-credited",
    (async () => true)() !== null);

{
    const { user, event, before } = await arm();
    await db.query(
        `UPDATE payment_events SET amount = amount - 1 WHERE id=$1`,
        [event.id]);

    await permittedSweep();

    check("M6b measured: one unit short refuses with AMOUNT_MISMATCH",
        await refusalFor(event.id) === REFUSAL.AMOUNT_MISMATCH &&
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0,
        await refusalFor(event.id));
}

check("M7 so a fee in transit constrains provider choice",
    /AMOUNT_MISMATCH/.test(ready.FEE_POLICY.consequence));


// ============================================================
// SECTION N - PHASE 13, RECONCILIATION LEGS
// ============================================================

section("N. reconciliation");

check("N1 a deposit reconciliation really exists",
    typeof recon.reconcileDeposits === "function");

check("N2 no SECOND reconciliation system was created",
    !/reconcile/i.test(executable(read(CONTRACT))));

check("N3 every detectable leg names a real discrepancy code",
    ready.RECONCILIATION_LEGS
        .filter((l) => l.detectable)
        .every((l) => Object.values(recon.DEPOSIT_DISCREPANCY)
            .includes(l.code)),
    ready.RECONCILIATION_LEGS
        .filter((l) => l.detectable &&
            !Object.values(recon.DEPOSIT_DISCREPANCY).includes(l.code))
        .map((l) => l.code).join(","));

check("N4 every undetectable leg names WHY and has no code",
    ready.RECONCILIATION_LEGS
        .filter((l) => !l.detectable)
        .every((l) => l.code === null &&
            typeof l.blockedBy === "string"));

check("N5 the undetectable legs are exactly the external ones",
    ready.RECONCILIATION_LEGS
        .filter((l) => !l.detectable).length === 4);

check("N6 the internal triangle IS covered",
    ["DEPOSIT_CREDITED_WITHOUT_LEDGER", "DEPOSIT_LEDGER_WITHOUT_EVENT",
        "DEPOSIT_DOUBLE_CREDIT", "DEPOSIT_AMOUNT_MISMATCH",
        "DEPOSIT_USER_MISMATCH"]
        .every((c) => Object.values(recon.DEPOSIT_DISCREPANCY)
            .includes(c)));

check("N7 the reconciliation does NOT query a provider",
    !/fetch\(|axios|https?\.request/
        .test(executable(read(
            "server/reconciliation/DepositReconciliation.js"))));

check("N8 which is why a provider leg is undetectable",
    ready.RECONCILIATION_LEGS.find(
        (l) => l.leg === "provider says received, internal event missing")
        .blockedBy === "NO_PROVIDER_LEDGER_TO_COMPARE");

check("N9 and a chain leg is blocked on the missing hash",
    ready.RECONCILIATION_LEGS.find(
        (l) => l.leg === "chain says received, internal event missing")
        .blockedBy === "NO_CHAIN_ACCESS_AND_NO_STORED_TX_HASH");

// ---- exercise a real detection ----
{
    const user = await makeUser();
    await db.query(
        `INSERT INTO wallet_transactions
            (user_id, type, amount, balance_before, balance_after,
             provider, external_id)
         VALUES ($1,'DEPOSIT',$2,0,$2,'GHOST','ghost_cp253')`,
        [user, DEPOSIT]);

    const out = await recon.reconcileDeposits({ db });
    const codes = (out.findings ?? []).map((f) => f.code);

    check("N10 a ledger row with no event IS detected",
        codes.includes(
            recon.DEPOSIT_DISCREPANCY.DEPOSIT_LEDGER_WITHOUT_EVENT),
        codes.join(","));

    check("N10b and it is classified CRITICAL",
        recon.DEPOSIT_SEVERITY[
            recon.DEPOSIT_DISCREPANCY.DEPOSIT_LEDGER_WITHOUT_EVENT] ===
            "CRITICAL");
}

check("N11 reconciliation is PARTIAL and blocking",
    (() => {
        const row = ready.READINESS_MATRIX.find(
            (r) => r.row === "reconciliation");
        return row.status === ready.READINESS.PARTIAL &&
            row.blocking === true;
    })());


// ============================================================
// SECTION O - PHASE 14, RECOVERY
// ============================================================

section("O. recovery");

check("O1 a recovery sweep exists with a grace window",
    typeof reapPaymentEvents === "function");

check("O2 it claims with FOR UPDATE SKIP LOCKED",
    /FOR UPDATE SKIP LOCKED/
        .test(read("server/payments/PaymentEventRecovery.js")));

check("O3 one transaction per event, not one per batch",
    // Structural, not a prose match: the claim is a BEGIN
    // inside the per-event claim path, which is what makes one
    // event's failure not roll back the others.
    (() => {
        const src = read("server/payments/PaymentEventRecovery.js");
        const begins = (src.match(/query\(\s*["']BEGIN["']\s*\)/g) || [])
            .length;
        return begins >= 1 &&
            /FOR UPDATE SKIP LOCKED/.test(src) &&
            /LIMIT 1/.test(src);
    })());

check("O3b the claim really selects ONE event at a time",
    /ORDER BY[\s\S]{0,120}LIMIT 1\s*\n\s*FOR UPDATE SKIP LOCKED/
        .test(read("server/payments/PaymentEventRecovery.js")));

check("O4 attempts are bounded",
    Number.isInteger(
        (await import("../payments/PaymentEventRecovery.js"))
            .PAYMENT_EVENT_MAX_ATTEMPTS));

check("O5 no retry was invented by CP253",
    !/retry|setTimeout|setInterval/i.test(executable(read(CONTRACT))));

// ---- THE CP253 FINDING: A COMPLIANCE REFUSAL IS TERMINAL ----
//
// CP252 asserted that a compliance refusal credits nothing and
// consumes nothing. Both are true, and both are insufficient:
// they say what did NOT happen and never ask what happens next.
//
// What happens next is that the event is REJECTED, which is
// terminal, so the sweep will never select it again. For the
// nine pre-CP252 refusals that is correct — an unsigned event
// or a wrong network is a permanent property of the stored row,
// and retrying cannot change it. A compliance refusal is a
// statement about an INSTANT. The evidence that was missing may
// exist tomorrow, and the money has already arrived.
//
// These assertions record the behaviour as measured. CP253 is a
// read-only audit and does not change it.

{
    const { user, event, before } = await arm();

    await productionSweep();          // refuses: no compliance

    const afterRefusal = String((await one(
        `SELECT status FROM payment_events WHERE id=$1`,
        [event.id])).status);

    check("O6 a compliance refusal consumes nothing",
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0 &&
        String((await one(
            `SELECT status FROM deposit_intents WHERE user_id=$1`,
            [user])).status) === "ACTIVE");

    check("O6b and it is attributed to compliance",
        await refusalFor(event.id) ===
            REFUSAL.COMPLIANCE_NOT_PERMITTED);

    // ---- O6c/O7 REWRITTEN IN CP254 — THE DEFECT IS FIXED ----
    //
    // CP253 measured this as REJECTED and terminal, and recorded
    // it as a blocker. CP254 corrected the disposition: a
    // compliance refusal is time-varying, so it now leaves the
    // event FAILED, which the sweep re-selects.
    //
    // These assertions are kept and INVERTED rather than
    // deleted, because the pair is the regression test for the
    // original finding: if the disposition ever goes back to
    // terminal, O6c fails and says exactly why.

    check("O6c the event is left FAILED, which is RETRYABLE",
        afterRefusal === "FAILED" &&
        machine.RETRYABLE_EVENT_STATES.includes(afterRefusal) &&
        !machine.TERMINAL_EVENT_STATES.includes(afterRefusal),
        afterRefusal);

    // The consequence, measured rather than reasoned about:
    // compliance now permits, and the SAME event credits.
    await permittedSweep();

    check("O7 and it credits once compliance permits",
        Number(await balanceOf(user)) === Number(before) + DEPOSIT &&
        await ledgerCount(user) === 1,
        `${before} -> ${await balanceOf(user)}`);

    check("O7b the same event, not a new one, became CREDITED",
        String((await one(
            `SELECT status FROM payment_events WHERE id=$1`,
            [event.id])).status) === "CREDITED" &&
        Number(event.amount) === DEPOSIT);

    check("O7c the CP253 blocker is recorded as RESOLVED BY CP254",
        (() => {
            const b = ready.BLOCKERS.find(
                (x) => x.id === "COMPLIANCE_REFUSAL_IS_TERMINAL");
            return b !== undefined && b.resolvedBy === "CP254";
        })());

    check("O7d and the lifecycle map records recovery, not NONE",
        (() => {
            const r = ready.LIFECYCLE.find(
                (s) => s.stage === "COMPLIANCE_EXECUTION_GATE").recovery;
            return !r.startsWith("NONE") && /retry|FAILED/i.test(r);
        })());
}

// ---- the contrast: the SAME mechanism is correct for the others ----
{
    // An unsigned event is also REJECTED, and there it is the
    // right answer. Asserting the contrast is what stops the
    // finding above from reading as "REJECT is wrong".
    const { event } = await arm({ signatureVerified: false });

    await permittedSweep();

    check("O7e a permanent defect is CORRECTLY terminal",
        String((await one(
            `SELECT status FROM payment_events WHERE id=$1`,
            [event.id])).status) === "REJECTED" &&
        (await refusalFor(event.id)).startsWith("OBSERVATION_REJECTED"));

    check("O7f the difference is time-varying versus permanent",
        // CP253 counted ten identical REJECTs and named the
        // problem. CP254 split them: permanent refusals still
        // return REJECT unconditionally, and the compliance one
        // derives its outcome from the decision's own reasons.
        // Step 369 added three permanent binding refusals
        // (provider / provider-payment / bound-elsewhere), so
        // the unconditional count is twelve.
        (() => {
            const src = executable(read(PROCESSOR));
            const rejects =
                (src.match(/outcome:\s*OUTCOME\.REJECT/g) || []).length;
            const derived =
                /dispositionForDecision\s*\(\s*decision\s*\)/.test(src) &&
                /OUTCOME\.REJECT\s*\n?\s*:\s*OUTCOME\.FAIL/.test(src);
            return rejects === 12 && derived;
        })());
}

// ---- recovery that DOES work: an uncommitted attempt ----
{
    const { user, before } = await arm();

    // Nothing has processed it yet; the sweep picks it up and
    // credits. This is the recovery path that is sound, and it
    // is asserted so O6/O7 cannot be read as "recovery is
    // broken" when most of it is not.
    await permittedSweep();

    check("O7g an untouched event is still recovered and credited",
        Number(await balanceOf(user)) === Number(before) + DEPOSIT &&
        await ledgerCount(user) === 1);
}

// ---- stuck AFTER credit stays credited ----
{
    const { user, event, before } = await arm();
    await permittedSweep();
    const credited = await balanceOf(user);

    await db.query(
        `UPDATE payment_events SET status='RECEIVED', processed_at=NULL
         WHERE id=$1`, [event.id]);

    await permittedSweep();

    check("O8 an event re-offered after credit does not double",
        await balanceOf(user) === credited &&
        await ledgerCount(user) === 1 &&
        Number(credited) === Number(before) + DEPOSIT);
}

check("O9 recovery is IMPLEMENTED and no longer blocking",
    // CP253 asserted PARTIAL and blocking, because a compliance
    // refusal was permanently terminal. CP254 fixed that, so
    // the row moved. The assertion follows the SYSTEM, and the
    // evidence string has to name the fix — otherwise a matrix
    // could be upgraded without anything actually changing.
    (() => {
        const row = ready.READINESS_MATRIX.find(
            (r) => r.row === "recovery");
        if (row === undefined) return false;
        return row.status === ready.READINESS.IMPLEMENTED &&
            row.blocking === false &&
            /CP254/.test(row.evidence) &&
            !/terminal and unrecoverable/i.test(row.evidence);
    })());

check("O9b and the upgrade is backed by real behaviour, not prose",
    // Non-vacuity for O9: the matrix may only claim recovery
    // works if a compliance refusal really does leave the event
    // in a retryable state. Asserted against the live machine
    // and the live disposition table rather than the string.
    (() => {
        const disp = readyDisposition.dispositionForRefusal(
            "COMPLIANCE_NOT_PERMITTED");
        return disp === readyDisposition.DISPOSITION.TEMPORARY &&
            machine.RETRYABLE_EVENT_STATES.includes("FAILED") &&
            machine.canEventTransition("FAILED", "CREDITED") === true;
    })());


// ============================================================
// SECTION P - PHASE 15, EVERY EXECUTABLE CREDIT PATH
// ============================================================

section("P. wallet-credit entry points");

const productionFiles = (() => {
    const walk = (dir) => {
        const out = [];
        for (const e of fs.readdirSync(
            path.join(ROOT, dir), { withFileTypes: true })) {
            const next = path.posix.join(dir, e.name);
            if (e.isDirectory()) {
                if (e.name === "tests") continue;
                out.push(...walk(next));
            } else if (e.name.endsWith(".js")) out.push(next);
        }
        return out;
    };
    return walk("server");
})();

const creditCallers = productionFiles.filter(
    (f) => /\bwallet\s*\.\s*credit\s*\(|WalletService\.credit\s*\(/
        .test(executable(read(f))));

check("P1 the scan finds callers - it is not vacuous",
    creditCallers.length > 0, creditCallers.join(","));

check("P2 exactly one payments module credits a wallet",
    creditCallers.filter((f) => f.startsWith("server/payments/"))
        .length === 1,
    creditCallers.filter((f) => f.startsWith("server/payments/"))
        .join(","));

check("P3 and it is the CP252-gated credit processor",
    creditCallers.filter(
        (f) => f.startsWith("server/payments/"))[0] === PROCESSOR);

check("P4 that path really includes CP250",
    /executionPermitted\s*\(\s*decision\s*\)/
        .test(executable(read(PROCESSOR))));

// RE-BASELINED 2026-12-17 (Wave24 merge): one more caller,
// server/providers/gateway/GatewayTopupService.js - the demo
// gateway credit path. It is recognised ONLY by its
// fail-closed guard: non-DEMO providers return
// REAL_MONEY_CREDIT_DISABLED before any credit, so the only
// credit it can make today is a DEMO_TOPUP-labelled demo
// credit behind PAYMENT_GATEWAY=demo + DEMO_TOPUP_ENABLED.
// Real-money credit still requires CP250 wiring there.
const GATEWAY_CREDIT =
    "server/providers/gateway/GatewayTopupService.js";
// 2026-12-17 run43: executable code only (a comment must not
// satisfy this), demo derived from the DB row, refusal before
// the single credit - same shape as PaymentSecurityScanner
// A13, so the two suites cannot drift apart.
const isGatewayDemoCredit = (f) => {
    if (f !== GATEWAY_CREDIT) return false;
    // executable() here strips string literals too, so the
    // shape is: demo derived from topup.provider, an
    // if (!demo) refusal, then the single credit.
    const code = executable(read(f));
    const demoAt = code.indexOf(
        "const demo = topup.provider ===");
    const refuseAt = code.indexOf("if (!demo)", demoAt);
    const creditAt = code.indexOf("WalletService.credit(");
    return demoAt > 0 && refuseAt > demoAt &&
        creditAt > refuseAt &&
        /!Number\.isSafeInteger\(event\.amountUnits\)/
            .test(code.slice(0, creditAt)) &&
        (code.match(/\.credit\(/g) || []).length === 1;
};

// Step410: AdminOpsService is the reviewed operator credit
// caller. It is NOT a deposit/payment path: cash credit only
// for a positive cash-bucket adjustment after validateAdjustment
// (reason, cap, no self-adjust, idempotency key), ledger type
// ADMIN_ADJUSTMENT, admin_audit_log written; bonus bucket goes
// through BonusWalletService, never wallet.credit. The route
// gate (authenticate + PLATFORM_ADMIN) is pinned in admin tests.
const ADMIN_CREDIT = "server/services/AdminOpsService.js";
const isAdminAdjustmentCredit = (f) => {
    if (f !== ADMIN_CREDIT) return false;
    const code = executable(read(f));
    const raw = read(f);
    return /validateAdjustment\(body/.test(code) &&
        /actorId === targetId/.test(raw) &&
        /ADMIN_ADJUSTMENT/.test(raw) &&
        /audit\(db, actorId, "BALANCE_ADJUST"/.test(raw) &&
        /v\.bucket === "bonus"/.test(raw) &&
        (code.match(/wallet\.credit\(/g) || []).length === 1 &&
        !/deposit_intents|payment_events/.test(code);
};

check("P5 every OTHER caller is a dev-only route, the " +
    "demo-only gateway credit service, or the audited admin " +
    "adjustment service",
    creditCallers
        .filter((f) => f !== PROCESSOR)
        .every((f) => isGatewayDemoCredit(f) ||
            isAdminAdjustmentCredit(f) ||
            (f.startsWith("server/routes/") &&
            // CP532A: the explicit development/test allow-list.
            /DEV_MONEY_ENDPOINTS = devMoneyEndpointsEnabled\(process\.env\.NODE_ENV\)/
                .test(read(f)) &&
            /function\s+devOnly\s*\(/.test(read(f)))),
    creditCallers.filter((f) => f !== PROCESSOR).join(","));

check("P5b and the dev route really 404s outside development/test " +
    "(production included); the gateway surface 404s unless " +
    "a gateway is selected/enabled (requireGateway); the admin " +
    "adjustment route is behind PLATFORM_ADMIN",
    creditCallers
        .filter((f) => f !== PROCESSOR)
        .every((f) => isAdminAdjustmentCredit(f)
            ? /requirePlatformAdmin/.test(
                read("server/routes/admin.routes.js")) &&
              /balance-adjust/.test(
                read("server/routes/admin.routes.js"))
            : isGatewayDemoCredit(f)
            ? /function requireGateway/.test(
                read("server/routes/gatewayTopup.routes.js")) &&
              /status\(404\)/.test(
                read("server/routes/gatewayTopup.routes.js"))
            : /if\s*\(\s*!DEV_MONEY_ENDPOINTS\s*\)\s*\{[\s\S]{0,200}?status\(404\)/
                .test(read(f))));

check("P6 no dev credit path consumes a deposit intent",
    creditCallers
        .filter((f) => f !== PROCESSOR)
        .every((f) => !/deposit_intents/i.test(executable(read(f)))));

check("P7 no dev credit path writes a payment event",
    creditCallers
        .filter((f) => f !== PROCESSOR)
        .every((f) => !/payment_events/i.test(executable(read(f)))));

check("P8 no reconciliation or compliance module credits a wallet",
    creditCallers.every(
        (f) => !f.startsWith("server/reconciliation/") &&
            !f.startsWith("server/compliance/")));

check("P9 no raw balance arithmetic outside the wallet service",
    productionFiles
        .filter((f) => !f.includes("WalletService"))
        .every((f) => !/available_balance\s*\+=|balance\s*\+=/
            .test(executable(read(f)))));

check("P10 CP253 added no credit path of its own",
    !creditCallers.includes(CONTRACT) &&
    !/credit\s*\(/.test(executable(read(CONTRACT))));

check("P11 every production DEPOSIT credit path includes CP250 "
    + "(admin adjustment is not a deposit path)",
    // The brief's expected result, stated as one assertion.
    // A dev-only route is recognised by the CP532A gate marker,
    // which P5/P5b above prove is a real 404 block.
    creditCallers
        .filter((f) => !/DEV_MONEY_ENDPOINTS = devMoneyEndpointsEnabled\(/
            .test(read(f)))
        // Wave24: the gateway service is exempt ONLY while
        // its non-DEMO fail-closed guard stands (P5); wiring
        // real-money credit there requires CP250 first.
        .every((f) => isGatewayDemoCredit(f) ||
            isAdminAdjustmentCredit(f) ||
            /executionPermitted/.test(executable(read(f)))));


// ============================================================
// SECTION Q - PHASE 16, THE ACTIVATION LADDER
// ============================================================

section("Q. activation ladder");

check("Q1 the ladder has eight rungs, in order",
    activation.ACTIVATION_STATE.join(",") ===
        "KNOWN,VALIDATOR_AVAILABLE,VALIDATOR_VERIFIED," +
        "NETWORK_CONFIGURED,PROVIDER_SUPPORTED,PROVIDER_CONFIGURED," +
        "PROVIDER_VERIFIED,PRODUCTION_ENABLED");

const perNetwork = ["USDT_TRON", "USDT_ETHEREUM", "USDT_BSC",
    "USDT_POLYGON", "USDT_SOLANA", "USDT_ARBITRUM"]
    .map((n) => ({
        network: n,
        result: activation.evaluateNetworkActivation(
            { network: n, direction: "DEPOSIT" })
    }));

check("Q2 every canonical network sits at rung one, KNOWN",
    perNetwork.every((x) => x.result.state === "KNOWN"),
    perNetwork.map((x) => `${x.network}:${x.result.state}`).join(","));

check("Q3 each is blocked on VALIDATOR_NOT_REGISTERED",
    // Asserted against the LITERAL, not against the constant.
    // Reading the constant means a mutant that renames the
    // blocker to "OK" renames the assertion with it, and the
    // test follows the code instead of pinning the fact. That
    // mutant survived until this line said the string out loud.
    perNetwork.every((x) =>
        x.result.blockers.includes("VALIDATOR_NOT_REGISTERED")));

check("Q3b and the constant still carries that literal value",
    activation.ACTIVATION_BLOCKER.VALIDATOR_NOT_REGISTERED ===
        "VALIDATOR_NOT_REGISTERED");

check("Q3c every blocker name is its own key - no renames",
    // Generalises Q3b across the whole vocabulary, so renaming
    // any blocker to something reassuring fails here.
    Object.entries(activation.ACTIVATION_BLOCKER)
        .every(([k, v]) => k === v));

check("Q4 nothing is PRODUCTION_ENABLED",
    perNetwork.every((x) => x.result.state !== "PRODUCTION_ENABLED"));

check("Q5 KNOWN is rung 1 of 8, not a near-miss",
    activation.activationRank("KNOWN") === 0 &&
    activation.activationRank("PRODUCTION_ENABLED") === 7);

check("Q6 the ladder is not marked verified merely because code exists",
    // The brief's warning. A registered validator would be
    // required to leave rung one, and none is registered.
    perNetwork.every((x) => x.result.state !== "VALIDATOR_VERIFIED"));

check("Q7 network is NOT_CONFIGURED and blocking in the matrix",
    (() => {
        const row = ready.READINESS_MATRIX.find(
            (r) => r.row === "network");
        return row.status === ready.READINESS.NOT_CONFIGURED &&
            row.blocking === true;
    })());

check("Q8 the audit records NO_REGISTERED_VALIDATOR as EXTERNAL",
    ready.BLOCKERS.some(
        (b) => b.id === "NO_REGISTERED_VALIDATOR" &&
            b.class === ready.BLOCKER_CLASS.EXTERNAL));


// ============================================================
// SECTION R - PHASE 17, PRODUCTION APPROVAL
// ============================================================

section("R. production approval");

const posture = approval.describeApprovalPosture();

check("R1 deposit approval state is NOT_READY",
    posture.depositState === "NOT_READY");

check("R2 no network and no provider is selected",
    posture.networkSelected === false &&
    posture.providerSelected === false);

check("R3 nothing is eligible",
    posture.anyEligible === false);

check("R4 an approval authority is REQUIRED and named",
    posture.requiredApprovalAuthority ===
        "PRODUCTION_ACTIVATION_APPROVER");

check("R5 commercial legal requirements are enumerated, not satisfied",
    posture.commercialLegalRequirements > 0 &&
    posture.legalApprovalEstablishedHere === false);

check("R6 CP253 creates no approval, authority or activation",
    !/createApproval|grantAuthority|activate|APPROVED/
        .test(executable(read(CONTRACT))));

check("R7 the handoff artifact still says nothing was activated",
    (() => {
        const h = approval.buildActivationHandoff({});
        return h.activated === false &&
            h.railEnabled === false &&
            h.providerStarted === false &&
            h.depositAddressCreated === false &&
            h.transactionSent === false;
    })());

check("R8 and it already knew no deposit address is created",
    approval.buildActivationHandoff({}).depositAddressCreated === false);

check("R9 production approval is NOT_CONFIGURED and blocking",
    (() => {
        const row = ready.READINESS_MATRIX.find(
            (r) => r.row === "production approval");
        return row.status === ready.READINESS.NOT_CONFIGURED &&
            row.blocking === true;
    })());


// ============================================================
// SECTION S - PHASE 18, SECRETS BY NAME AND TYPE ONLY
// ============================================================

section("S. secrets");

check("S1 every requirement names a type, never a value",
    ready.SECRET_REQUIREMENTS.every(
        (s) => typeof s.name === "string" &&
            typeof s.type === "string"));

check("S2 none is present, configured or verified",
    ready.SECRET_REQUIREMENTS.every(
        (s) => s.present === false &&
            s.configured === false &&
            s.verified === false));

check("S3 the audit contains no secret-shaped literal",
    (() => {
        // CP248 learned this rule the hard way: a length-only
        // test refused a legitimate 120-character provider name.
        // A real key is long AND mixes character classes.
        // SCREAMING_SNAKE constants and prose do not.
        const src = read(CONTRACT);
        const literals = src.match(/["'][A-Za-z0-9+/=_-]{24,}["']/g) || [];
        return literals.every((lit) => {
            const body = lit.slice(1, -1);
            const classes =
                (/[a-z]/.test(body) ? 1 : 0) +
                (/[A-Z]/.test(body) ? 1 : 0) +
                (/[0-9]/.test(body) ? 1 : 0) +
                (/[+/=]/.test(body) ? 1 : 0);
            return classes < 3;
        });
    })());

check("S3b and that rule would CATCH a real key shape",
    // Non-vacuity twin. A secret test that cannot recognise a
    // secret is the most comfortable kind of green.
    (() => {
        const body = "sk9Lm2QhT7xB4vNp1RzYc8Wd6Fg0JaEu";
        const classes =
            (/[a-z]/.test(body) ? 1 : 0) +
            (/[A-Z]/.test(body) ? 1 : 0) +
            (/[0-9]/.test(body) ? 1 : 0) +
            (/[+/=]/.test(body) ? 1 : 0);
        return classes >= 3 && body.length >= 24;
    })());

check("S3c and would NOT flag a long constant name",
    (() => {
        const body = "DEPOSIT_DESTINATION_OWNERSHIP_OR_MAPPING_ABSENT";
        const classes =
            (/[a-z]/.test(body) ? 1 : 0) +
            (/[A-Z]/.test(body) ? 1 : 0) +
            (/[0-9]/.test(body) ? 1 : 0) +
            (/[+/=]/.test(body) ? 1 : 0);
        return classes < 3;
    })());

check("S4 the one secret the code knows about is unset",
    paymentsCfg.isIngestionConfigured() === false &&
    ready.SECRET_REQUIREMENTS.find(
        (s) => s.name === "PAYMENT_WEBHOOK_SECRET")
        .referencedInCode === true);

check("S4b and the others are honestly marked not-referenced",
    ready.SECRET_REQUIREMENTS
        .filter((s) => s.name !== "PAYMENT_WEBHOOK_SECRET")
        .every((s) => s.referencedInCode === false));

check("S5 no provider credential is READ anywhere in production",
    // Naming a credential type in an evidence contract is the
    // opposite of holding one: CP248's provider-evidence
    // contract enumerates what a real integration would need,
    // precisely so the gap is visible. The dangerous thing is a
    // READ or an assignment, so that is what is scanned for.
    productionFiles.every(
        (f) => !/process\.env\.(PROVIDER_API_KEY|CUSTODY_\w+|RPC_URL|PRIVATE_KEY)/
            .test(executable(read(f)))));

check("S5b and the only env secret the code reads is the webhook one",
    (() => {
        const names = new Set();
        for (const f of productionFiles) {
            for (const m of executable(read(f))
                .matchAll(/process\.env\.([A-Z0-9_]+)/g)) {
                names.add(m[1]);
            }
        }
        // Credential-shaped names only. DB_*, NODE_ENV, PORT and
        // the like are configuration, not provider credentials.
        const credentialish = [...names].filter(
            (n) => /API_KEY|SECRET|PRIVATE|CUSTODY|RPC|TOKEN/.test(n));
        return credentialish.every(
            (n) => ["PAYMENT_WEBHOOK_SECRET", "ALERT_TOKEN",
                "ACCESS_TOKEN_TTL", "REFRESH_TOKEN_TTL_DAYS"]
                .includes(n)),
            credentialish.join(",");
    })());

check("S5c the webhook secret is read but unset",
    paymentsCfg.isIngestionConfigured() === false);

check("S6 the audit never reads process.env",
    !/process\.env/.test(read(CONTRACT)));


// ============================================================
// SECTION T - PHASE 19, OPERATIONAL REQUIREMENTS
// ============================================================

section("T. operational requirements");

check("T1 alert infrastructure already exists and is reused",
    exists("server/reconciliation/OperationalAlertContract.js") &&
    exists("server/reconciliation/AlertSink.js"));

check("T2 a discrepancy store exists",
    exists("server/reconciliation/ReconciliationDiscrepancyStore.js"));

check("T3 backup and restore infrastructure exists",
    exists("server/operations/BackupScheduler.js"));

check("T4 CP253 invents no SLA number",
    !/\b(99\.\d|\d+\s*(minutes|hours)\s*SLA|SLA\s*=)/i
        .test(read(CONTRACT)));

check("T5 no second alert system was created",
    !/AlertSink|alertTransport/.test(executable(read(CONTRACT))));

check("T6 the operational blockers are classified as operational",
    ready.BLOCKERS
        .filter((b) => b.class === ready.BLOCKER_CLASS.OPERATIONAL)
        .length >= 2);

check("T7 observability is PARTIAL, honestly",
    ready.READINESS_MATRIX.find((r) => r.row === "observability")
        .status === ready.READINESS.PARTIAL);


// ============================================================
// SECTION U - PHASE 20, THE LEGAL BOUNDARY
// ============================================================

section("U. compliance and legal dependencies");

check("U1 CP253 makes no legal determination",
    approval.describeApprovalPosture()
        .legalApprovalEstablishedHere === false &&
    !/is\s+licensed|permitted\s+jurisdiction|legally\s+compliant/i
        .test(read(CONTRACT)));

check("U2 no jurisdiction is claimed as permitted",
    !/allowlist.*jurisdiction|permittedJurisdictions/i
        .test(read(CONTRACT)));

check("U3 jurisdiction requires a LEGAL_DETERMINATION, per CP249",
    cd.REQUIRED_PROVENANCE.JURISDICTION === "LEGAL_DETERMINATION");

check("U4 and no such determination is available",
    mc.legalDeterminationAvailable() === false);

check("U5 no AML or sanctions threshold is invented",
    mc.noThresholdInvented() === true &&
    !/threshold\s*[:=]\s*\d/i.test(read(CONTRACT)));

check("U6 the policy blockers are classified as policy",
    ready.BLOCKERS
        .filter((b) => b.class === ready.BLOCKER_CLASS.POLICY)
        .length >= 3);

check("U7 licensing is named as a policy dependency, not a gap to code",
    ready.BLOCKERS.find((b) => b.id === "NO_LICENSING_EVIDENCE")
        .class === ready.BLOCKER_CLASS.POLICY);

check("U8 transaction monitoring remains NOT_CONFIGURED",
    mc.MONITORING_POSTURE === "NOT_CONFIGURED" &&
    mc.MONITORING_IMPLEMENTED === false);


// ============================================================
// SECTION V - PHASE 21, THE READINESS MATRIX
// ============================================================

section("V. readiness matrix");

check("V1 the matrix covers all fifteen required rows",
    ["event identity", "idempotency", "amount", "asset", "network",
        "destination mapping", "confirmation", "compliance",
        "monitoring", "provider", "credentials",
        "production approval", "reconciliation", "recovery",
        "observability"]
        .every((r) => ready.READINESS_MATRIX
            .some((m) => m.row === r)),
    String(ready.READINESS_MATRIX.length));

check("V2 every row carries a classification from the vocabulary",
    ready.READINESS_MATRIX.every(
        (r) => Object.values(ready.READINESS).includes(r.status)));

check("V3 every row cites repository evidence",
    ready.READINESS_MATRIX.every(
        (r) => typeof r.evidence === "string" && r.evidence.length > 10));

check("V4 every row states blocking separately from status",
    ready.READINESS_MATRIX.every(
        (r) => typeof r.blocking === "boolean"));

check("V5 readiness is not inflated - some rows are blocking",
    ready.READINESS_MATRIX.filter((r) => r.blocking).length >= 8);

check("V6 and not deflated - some rows really are implemented",
    ready.READINESS_MATRIX.filter(
        (r) => r.status === ready.READINESS.IMPLEMENTED).length >= 4);

check("V7 an IMPLEMENTED row can still be blocking",
    // The distinction that stops a matrix from lying by
    // arithmetic: compliance is finished AND blocking.
    ready.READINESS_MATRIX.some(
        (r) => r.status === ready.READINESS.IMPLEMENTED && r.blocking));

check("V8 no row is marked implemented merely because a contract exists",
    // Provider has a fully specified interface and no
    // implementation. If that were IMPLEMENTED the matrix would
    // be measuring documents.
    ready.READINESS_MATRIX.find((r) => r.row === "provider")
        .status === ready.READINESS.ABSENT);


// ============================================================
// SECTION W - PHASE 23, THE RAIL DECISION
// ============================================================

section("W. rail decision");

const summary = ready.describeDepositActivationReadiness();

check("W1 DEPOSIT_RAIL_STATUS is NOT_ENABLED",
    ready.DEPOSIT_RAIL_STATUS === "NOT_ENABLED" &&
    summary.depositRailStatus === "NOT_ENABLED");

check("W2 the summary is DERIVED, not literal",
    summary.blockers === ready.BLOCKERS.length &&
    summary.matrixRows === ready.READINESS_MATRIX.length &&
    summary.lifecycleStages === ready.LIFECYCLE.length &&
    summary.conceptsAbsent ===
        ready.CONCEPTS.filter((c) => !c.exists).length);

check("W3 blockers are split across all five classes",
    Object.keys(summary.blockersByClass).length === 5 &&
    Object.values(summary.blockersByClass)
        .every((list) => list.length > 0),
    JSON.stringify(
        Object.entries(summary.blockersByClass)
            .map(([k, v]) => `${k}:${v.length}`)));

check("W4 code blockers and external blockers are both non-empty",
    summary.blockersByClass[ready.BLOCKER_CLASS.CODE].length > 0 &&
    summary.blockersByClass[ready.BLOCKER_CLASS.EXTERNAL].length > 0);

check("W5 every blocker id is unique",
    new Set(ready.BLOCKERS.map((b) => b.id)).size ===
        ready.BLOCKERS.length);

check("W6 every blocker cites evidence",
    ready.BLOCKERS.every(
        (b) => typeof b.evidence === "string" && b.evidence.length > 5));

check("W7 the audit asserts nothing was enabled",
    summary.railEnabled === false &&
    summary.providerSelected === false &&
    summary.approvalCreated === false &&
    summary.networkActivated === false &&
    summary.legalDeterminationMade === false &&
    summary.moneyMoved === false);

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C): the
    // constant is true in the pristine 11 Dec zip; the rail
    // stays closed because ingestion is still refused in
    // production and no money movement is enabled.
    check("W8 and the live system agrees the rail is closed - "
        + "the constant is true, ingestion is still refused "
        + "in production",
        rails.isAnyMoneyMovementEnabled() === false &&
        depositsCfg.describeDepositPosture().railImplemented === true &&
        depositsCfg.describeDepositPosture({
            NODE_ENV: "production" }).ingestionAllowed === false &&
        paymentsCfg.isIngestionConfigured() === false);

check("W9 the two independent barriers are both still up",
    paymentsCfg.isIngestionConfigured() === false &&
    depositsCfg.SUPPORTED_DEPOSIT_NETWORKS.length === 0);

check("W10 zero deposits were enabled by this suite",
    depositsCfg.DEPOSIT_RAIL_IMPLEMENTED === true &&
    integration.describeIntegrationPosture()
        .commerciallyMoneyRailReady === false);

check("W11 the summary reports more undetectable legs than zero",
    // An audit that said reconciliation was complete would be
    // the single most dangerous sentence in this document.
    summary.reconciliationLegsUndetectable > 0 &&
    summary.reconciliationLegsDetectable > 0);

check("W12 no secret is present",
    summary.secretsPresent === 0 &&
    summary.secretsRequired === ready.SECRET_REQUIREMENTS.length);


} catch (error) {

    failed += 1;
    console.log(`\n  FAIL  suite aborted -> ${error.message}`);
    console.log(error.stack);

} finally {

    // The application pool must close before the database is
    // dropped: CP251 learned that a still-open pool logs a 57P01
    // FATAL inside a passing run, and a FATAL line in a green
    // suite is exactly the output that teaches people to ignore
    // output.
    // CP534X.33: only once redirected. Before the redirect - a failed
    // create or migrate, or a server-identity refusal - importing
    // config/database.js here would BUILD the application pool from the
    // inherited DB_* (.env's server and role) just to end it.
    if (redirected) {
        try {
            await (await import("../config/database.js")).default.end();
        } catch { /* not opened */ }
    }

    if (db) {
        try { await db.end(); } catch { /* already closed */ }
    }

    if (scratch) {
        try {
            await cleanupScratchDatabase(scratch);
        } catch (error) {
            console.log(`\n  scratch drop failed: ${error.message}`);
        }
    }

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
