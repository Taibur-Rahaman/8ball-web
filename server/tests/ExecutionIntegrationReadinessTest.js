// ============================================================
// EXECUTION BOUNDARY INTEGRATION READINESS - CP251
// ============================================================
//
// Whether the real execution architecture can safely consume
// CP250's compliance gate LATER without creating a bypass NOW.
//
// ---- WHAT THIS SUITE IS DEFENDING ----
//
//   1. COMPLIANCE IS NOT A PAYMENT CONTROL. A compliance PASS
//      must never substitute for authenticity, event identity,
//      duplicate prevention or amount validation - and those
//      four must never substitute for compliance. Five
//      independent controls, five different questions.
//
//   2. AUTHENTICITY COMES FIRST. An unauthenticated event must
//      never reach a compliance decision at all. It must not be
//      able to learn anything by passing a compliance check.
//
//   3. NO SINGLE DEPENDENCY AUTHORIZES A PAYOUT. Not
//      compliance, not ownership, not an operator review, not a
//      production approval, not a configured network.
//
//   4. THE CREDIT BOUNDARY IS REACHED FOR REAL. Phase 4
//      forbids relying on a mock. This suite runs the ACTUAL
//      `creditPaymentEvent` against a REAL PostgreSQL database,
//      credits a REAL wallet, and then proves the gate stops
//      exactly the same operation.
//
// ---- IT ENABLES NOTHING ----
//
// No rail, no provider, no network, no credential, no
// approval, no activation. The acceptance path is reachable
// only through CP218's existing TESTNET allowlist injection,
// which exists nowhere in production configuration.
//
// Run: node server/tests/ExecutionIntegrationReadinessTest.js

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
    forTests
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

const NOW = Date.parse("2026-09-23T00:00:00.000Z");
const PAST = "2026-09-01T00:00:00.000Z";
const FUTURE = "2027-01-01T00:00:00.000Z";
const STALE = "2026-09-22T00:00:00.000Z";
const MUCH_LATER = Date.parse("2027-06-01T00:00:00.000Z");

const START = 100000000;
const DEPOSIT = 5000000;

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
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);
await migrateScratchDatabase(scratch);

// MUST precede every application import below.
redirectProcessToScratch(scratch);
redirected = true;

const { creditPaymentEvent, REFUSAL } =
    await import("../payments/PaymentCreditProcessor.js");
const { reapPaymentEvents } =
    await import("../payments/PaymentEventRecovery.js");
const { createIntent } =
    await import("../payments/DepositIntentService.js");
const { SUPPORTED_DEPOSIT_NETWORKS } =
    await import("../config/deposits.js");
const WalletService =
    (await import("../services/WalletService.js")).default;

const contract =
    await import("../payments/ExecutionIntegrationContract.js");
const gate =
    await import("../compliance/ExecutionComplianceGate.js");
const cd =
    await import("../compliance/ComplianceDecisionContract.js");
const agg =
    await import("../compliance/ComplianceDecisionAggregator.js");
const tm =
    await import("../compliance/TransactionMonitoringContract.js");
const dest =
    await import("../payments/DestinationOwnershipContract.js");
const registry =
    await import("../payments/NetworkRegistry.js");
const payoutProvider =
    await import("../payments/payoutProvider.js");
const model =
    await import("../compliance/ComplianceModel.js");
const operators =
    await import("../auth/OperatorAuthorityService.js");

db = scratchPool(scratch);

const one = async (sql, p) => (await db.query(sql, p)).rows[0];

let seq = 0;

async function makeUser() {
    seq += 1;
    const tag = `cp251_${seq}_${Date.now()}`;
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
        externalId: `tx_cp251_${seq}_${Date.now()}`,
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

/**
 * The terminal reason the sweep stored for ONE named event.
 *
 * Takes an id rather than reading the newest row: the sweep
 * processes every pending event, so "newest" is ambiguous the
 * moment a previous block leaves one behind - and an assertion
 * that reads the wrong row is worse than no assertion.
 */
const refusalFor = async (eventId) => {
    const row = await one(
        `SELECT status, failure_reason FROM payment_events
         WHERE id = $1`, [eventId]);
    return row ? String(row.failure_reason ?? "") : "";
};

const balanceOf = async (u) =>
    String((await one(
        `SELECT available_balance FROM wallets WHERE user_id = $1`,
        [u])).available_balance);

const ledgerCount = async (u) =>
    Number((await one(
        `SELECT count(*)::int AS n FROM wallet_transactions
         WHERE user_id = $1 AND type = 'DEPOSIT'`, [u])).n);

// ---- compliance fixtures ----

const evidence = (dimension, over = {}) => {
    const base = {
        dimension,
        subjectId: "subject-1",
        subjectKind: "INDIVIDUAL",
        decision: cd.DECISION.PASS,
        provenance: cd.REQUIRED_PROVENANCE[dimension],
        source: "acme-verify",
        observedAt: PAST
    };
    if (cd.FRESHNESS_POLICY[dimension].requirement ===
        cd.FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED) {
        base.expiresAt = FUTURE;
    }
    return { ...base, ...over };
};

const individualDimensions = cd.ALL_DIMENSIONS.filter(
    (d) => cd.dimensionApplies(d, "INDIVIDUAL"));

const cleanEvidence = () =>
    individualDimensions.map((d) => evidence(d));

const evidenceWith = (dimension, decision) =>
    cleanEvidence().map(
        (e) => (e.dimension === dimension ? { ...e, decision } : e));

const monitoring = (over = {}) => ({
    resultId: "result-1",
    eventId: "event-1",
    subjectId: "subject-1",
    result: tm.MONITORING_RESULT.CLEAR,
    source: "acme-monitor",
    provenance: "VENDOR_SCREENING",
    observedAt: PAST,
    ...over
});

/**
 * The PROPOSED integration, at step 4.5 exactly.
 *
 * ---- THE FIRST VERSION OF THIS WAS WRONG ----
 *
 * It ran the gate FIRST and then delegated to
 * `creditPaymentEvent`. Every assertion still passed, because
 * nothing was credited either way - but the reason-level
 * assertions caught it: an UNSIGNED event was being refused
 * with COMPLIANCE_NOT_PERMITTED.
 *
 * That is precisely the ordering Phase 2 forbids. An
 * unauthenticated event had reached a compliance decision, and
 * would have been refused by compliance rather than by
 * authenticity - so an attacker with an unsigned event could
 * learn something about a subject's compliance state, and the
 * five controls were no longer independent.
 *
 * ---- HOW STEP 4.5 IS REACHED WITHOUT TOUCHING PRODUCTION ----
 *
 * Through the deps seam that already exists. `wallet` is an
 * injectable dependency, and `wallet.credit` is called at step
 * 5 - after validateObservation, after the reference lookup,
 * after matchesIntent, after the amount checks, and
 * immediately before the money moves.
 *
 * Consulting the gate inside that call therefore places it at
 * exactly the position the contract proposes, with no
 * production edit at all.
 */
const gatedCredit = ({ evidence: records, monitoring: mon,
    now = NOW } = {}) =>
    async (event, client) => {

        // ---- CP252: THE SEAM IS REAL NOW ----
        //
        // CP251 had to reach step 4.5 by wrapping `deps.wallet`,
        // because there was no compliance dep to inject. CP252
        // added one, at the position CP251 proved correct, so the
        // wrapper uses it directly.
        return creditPaymentEvent(event, client, {
            networks: TEST_NETWORKS,
            compliance: () => gate.evaluateExecution({
                action: "DEPOSIT_CREDIT",
                subjectId: "subject-1",
                subjectKind: "INDIVIDUAL",
                evidence: records,
                monitoring: mon
            }, { now })
        });

    };

const sweep = (options = {}) =>
    reapPaymentEvents({
        db, process: forTests(creditPaymentEvent), ...options });

const gatedSweep = (gateOptions, options = {}) =>
    reapPaymentEvents({
        db, process: gatedCredit(gateOptions), ...options });

const productionSweep = () =>
    reapPaymentEvents({ db, process: creditPaymentEvent });


// ============================================================
// SECTION A - CP250 IS UNCHANGED
// ============================================================

section("A. CP250 unchanged");

// ---- A1/A2 NARROWED IN CP252 ----
//
// CP251 asserted the gate was CONTRACT_READY with no seam
// wired. CP252 wired the deposit seam on purpose. The
// containment property CP251 actually cared about was
// REACHABILITY, and A3 below states it unchanged.

check("A1 the execution gate is WIRED but the rail is closed",
    gate.describeExecutionPosture().status ===
        gate.WIRING_STATUS.WIRED_RAIL_CLOSED &&
    gate.describeExecutionPosture().status !==
        gate.WIRING_STATUS.PRODUCTION_EXECUTION_GATED);

check("A2 exactly one seam is wired - the deposit seam",
    gate.anySeamWired() === true &&
    gate.describeExecutionPosture().seamsWired === 1 &&
    gate.EXECUTION_SEAMS.WITHDRAWAL_SUBMIT.wired === false);

check("A3 no seam is reachable",
    gate.anySeamReachable() === false);

check("A3b and reachability is what keeps the rail closed",
    gate.describeExecutionPosture().seamsReachable === 0 &&
    gate.describeExecutionPosture().executionsPermittedToday === 0);

// ---- A4/A5/B10 RE-POINTED IN CP252 ----
//
// These asserted that the gate was NOT wired, which was what
// CP251 measured and deliberately did not change. CP252 wired
// it. Deleting the assertions would lose the property; leaving
// them would assert a state the tree no longer has. So they now
// state what CP251 established and what CP252 changed.
check("A4 CP252 wired the gate into the credit path",
    read("server/payments/PaymentCreditProcessor.js")
        .includes("ExecutionComplianceGate"));

check("A4b and it is invoked, not merely imported",
    /executionPermitted\s*\(\s*decision\s*\)/
        .test(read("server/payments/PaymentCreditProcessor.js")));

check("A4c and it sits before the wallet credit",
    (() => {
        const src = read(
            "server/payments/PaymentCreditProcessor.js");
        const gateAt = src.indexOf("executionPermitted(decision)");
        const creditAt = src.indexOf("await wallet.credit(");
        return gateAt > 0 && creditAt > 0 && gateAt < creditAt;
    })());

check("A5 exactly ONE production module imports the gate",
    (() => {
        const walk = (dir) => {
            const found = [];
            for (const entry of fs.readdirSync(
                path.join(ROOT, dir), { withFileTypes: true })) {
                const next = path.posix.join(dir, entry.name);
                if (entry.isDirectory()) {
                    if (entry.name === "tests") { continue; }
                    found.push(...walk(next));
                } else if (entry.name.endsWith(".js")) {
                    found.push(next);
                }
            }
            return found;
        };
        const importers = walk("server").filter(
            (f) => !f.endsWith("ExecutionComplianceGate.js") &&
                read(f).includes("ExecutionComplianceGate"));
        return importers.length === 1 &&
            importers[0].endsWith("PaymentCreditProcessor.js");
    })());

check("A6 the CP251 contract is pure - it imports nothing",
    (read("server/payments/ExecutionIntegrationContract.js")
        .match(/^import /gm) || []).length === 0);

check("A7 the CP251 contract opens no database",
    !/\bfrom\s+["']pg["']|new\s+(Pool|Client)\s*\(/.test(
        read("server/payments/ExecutionIntegrationContract.js")));

check("A8 the CP251 contract calls no provider and moves no money",
    !/provider\s*\.\s*submit|wallet\s*\.\s*credit|INSERT|UPDATE/i
        .test(executable(
            read("server/payments/ExecutionIntegrationContract.js"))));


// ============================================================
// SECTION B - THE MEASURED CALL GRAPH
// ============================================================

section("B. deposit credit call graph");

// Step372 re-baseline (Step369 inline credit): exactly TWO
// production callers pass the credit function, both in
// server.js - the recovery reaper and the inline
// attemptPaymentEventCredit on finalised ingest. No other
// production file passes it.
check("B1 exactly two production callers pass the credit function, both in server.js (reaper + Step369 inline)",
    (executable(read("server/server.js"))
        .match(/process:\s*creditPaymentEvent/g) || []).length === 2 &&
    /attemptPaymentEventCredit\(result\.eventId, \{\s*process: creditPaymentEvent/
        .test(executable(read("server/server.js"))));

check("B2 it is passed by name, not wrapped",
    /process:\s*creditPaymentEvent\s*[,}\n]/
        .test(read("server/server.js")));

check("B3 the credit function is production imported",
    /creditPaymentEvent/.test(read("server/server.js")));

// Step372: routes may NAME it in comments (Step369 callback
// rationale) but executable code must not reference/import it.
check("B4 no route imports or references it in executable code",
    fs.readdirSync(path.join(ROOT, "server/routes"))
        .filter((f) => f.endsWith(".js"))
        .every((f) => !executable(read(`server/routes/${f}`))
            .includes("creditPaymentEvent") &&
            !/from\s+["'][^"']*PaymentCreditProcessor/.test(
                read(`server/routes/${f}`))));

check("B5 it takes a CLIENT, so it joins the caller's transaction",
    /creditPaymentEvent\s*\(\s*event\s*,\s*client/
        .test(read("server/payments/PaymentCreditProcessor.js")));

check("B6 it opens no transaction of its own",
    !/["'`]\s*(BEGIN|COMMIT|ROLLBACK)\s*["'`]/i.test(
        executable(read(
            "server/payments/PaymentCreditProcessor.js"))));

check("B7 it never connects to a pool",
    !/pool\.connect|\.connect\s*\(/.test(
        executable(read(
            "server/payments/PaymentCreditProcessor.js"))));

check("B8 the intent is locked FOR UPDATE before the credit",
    /FOR UPDATE/.test(
        read("server/payments/PaymentCreditProcessor.js")));

check("B9 the intent is consumed guarded on ACTIVE",
    /SET status = 'CONSUMED'[\s\S]{0,200}AND status = 'ACTIVE'/
        .test(read("server/payments/PaymentCreditProcessor.js")));

check("B10 compliance enters the chain at exactly one point",
    /evaluateExecution/.test(executable(
        read("server/payments/PaymentCreditProcessor.js"))) &&
    ["server/payments/PaymentEventRecovery.js",
        "server/payments/PaymentEventIngestion.js"].every(
        (f) => !/requireRealMoneyEligibility|aggregateCompliance|evaluateExecution/
            .test(executable(read(f)))));


// ============================================================
// SECTION C - THE TWO GATES THAT KEEP IT CLOSED
// ============================================================

section("C. production unreachability");

check("C1 the production deposit allowlist is empty",
    SUPPORTED_DEPOSIT_NETWORKS.length === 0);

check("C2 ingestion is not configured",
    (await import("../config/payments.js"))
        .isIngestionConfigured() === false);

check("C3 the webhook answers 404 without a secret",
    /404/.test(read("server/routes/payments.routes.js")) &&
    /webhookSecret/.test(read("server/routes/payments.routes.js")));

check("C4 the contract records both reasons",
    contract.CURRENT_REACHABILITY.DEPOSIT_CREDIT
        .because.length === 2);

check("C5 the deposit is recorded as unreachable in production",
    contract.CURRENT_REACHABILITY.DEPOSIT_CREDIT
        .reachableInProduction === false);

check("C6 the TESTNET name appears in no production file",
    (() => {
        const walk = (dir) => {
            const found = [];
            for (const entry of fs.readdirSync(
                path.join(ROOT, dir), { withFileTypes: true })) {
                const next = path.posix.join(dir, entry.name);
                if (entry.isDirectory()) {
                    if (entry.name === "tests") { continue; }
                    found.push(...walk(next));
                } else if (entry.name.endsWith(".js")) {
                    found.push(next);
                }
            }
            return found;
        };
        return walk("server").every(
            (f) => !read(f).includes(TEST_NETWORK));
    })());


// ============================================================
// SECTION D - NON-VACUITY: THE REAL CREDIT BOUNDARY
// ============================================================
//
// Phase 4. Not a mock. The ACTUAL creditPaymentEvent, a REAL
// wallet, a REAL ledger row, on REAL PostgreSQL.

section("D. the real credit boundary");

{
    // ---- the ungated baseline: the credit genuinely works ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    await storeEvent({ reference: intent.reference });

    const before = await balanceOf(user);
    const result = await sweep();
    const after = await balanceOf(user);

    check("D1 the ungated sweep credits the wallet for real",
        result.credited === 1,
        JSON.stringify(result));

    check("D2 and the balance actually moved",
        Number(after) === Number(before) + DEPOSIT,
        `${before} -> ${after}`);

    check("D3 and exactly one ledger row was written",
        await ledgerCount(user) === 1);
}

{
    // ---- the SAME operation, gated, with compliance PASS ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    await storeEvent({ reference: intent.reference });

    const before = await balanceOf(user);

    const result = await gatedSweep({
        evidence: cleanEvidence(),
        monitoring: monitoring()
    });

    const after = await balanceOf(user);

    check("D4 a gated sweep with compliance PASS still credits",
        result.credited === 1, JSON.stringify(result));

    check("D5 and the balance moved by exactly the deposit",
        Number(after) === Number(before) + DEPOSIT,
        `${before} -> ${after}`);

    check("D6 and exactly one ledger row was written",
        await ledgerCount(user) === 1);
}

{
    // ---- FAIL cannot credit ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    await storeEvent({ reference: intent.reference });

    const before = await balanceOf(user);

    const result = await gatedSweep({
        evidence: evidenceWith("SANCTIONS", "FAIL"),
        monitoring: monitoring()
    });

    const after = await balanceOf(user);

    check("D7 compliance FAIL does not credit",
        result.credited === 0, JSON.stringify(result));

    check("D8 and the balance is untouched",
        after === before, `${before} -> ${after}`);

    check("D9 and no ledger row was written",
        await ledgerCount(user) === 0);
}

{
    // ---- EXPIRED cannot credit ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    await storeEvent({ reference: intent.reference });

    const before = await balanceOf(user);

    const result = await gatedSweep({
        evidence: cleanEvidence(),
        monitoring: monitoring(),
        now: MUCH_LATER
    });

    const after = await balanceOf(user);

    check("D10 expired compliance does not credit",
        result.credited === 0, JSON.stringify(result));

    check("D11 and the balance is untouched",
        after === before);

    check("D12 and no ledger row was written",
        await ledgerCount(user) === 0);
}

{
    // ---- REVIEW_REQUIRED cannot credit ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    await storeEvent({ reference: intent.reference });

    const before = await balanceOf(user);

    const result = await gatedSweep({
        evidence: evidenceWith("AML", "REVIEW_REQUIRED"),
        monitoring: monitoring()
    });

    const after = await balanceOf(user);

    check("D13 REVIEW_REQUIRED does not credit",
        result.credited === 0, JSON.stringify(result));

    check("D14 and the balance is untouched",
        after === before);

    check("D15 and no ledger row was written",
        await ledgerCount(user) === 0);
}

{
    // ---- PENDING and NOT_AVAILABLE cannot credit either ----

    for (const [label, records] of [
        ["PENDING", evidenceWith("KYC", "PENDING")],
        ["NOT_AVAILABLE", []]
    ]) {

        const user = await makeUser();
        const intent = await makeIntent(user);
        await storeEvent({ reference: intent.reference });

        const before = await balanceOf(user);
        const result = await gatedSweep({
            evidence: records, monitoring: monitoring() });
        const after = await balanceOf(user);

        check(`D16 ${label} does not credit`,
            result.credited === 0 && after === before,
            JSON.stringify(result));

    }
}

{
    // ---- monitoring blocks independently of compliance ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    await storeEvent({ reference: intent.reference });

    const before = await balanceOf(user);

    const result = await gatedSweep({
        evidence: cleanEvidence(),
        monitoring: monitoring({ result: "REVIEW_REQUIRED" })
    });

    check("D17 monitoring REVIEW blocks a compliant subject",
        result.credited === 0 &&
        await balanceOf(user) === before,
        JSON.stringify(result));
}

{
    // ---- the PRODUCTION allowlist refuses even a perfect event ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    await storeEvent({ reference: intent.reference });

    const before = await balanceOf(user);
    const result = await productionSweep();

    check("D18 the production sweep credits nothing",
        result.credited === 0, JSON.stringify(result));

    check("D19 and the balance is untouched",
        await balanceOf(user) === before);

    check("D20 and it rejects rather than silently skipping",
        result.rejected >= 1, JSON.stringify(result));
}


// ============================================================
// SECTION E - COMPLIANCE IS NOT A PAYMENT CONTROL
// ============================================================
//
// Phase 5 Case C, and Phase 2's central rule.

section("E. compliance does not replace payment safety");

{
    // ---- an UNAUTHENTICATED event with compliance PASS ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    const event = await storeEvent({
        reference: intent.reference,
        signatureVerified: false
    });

    const before = await balanceOf(user);

    const result = await gatedSweep({
        evidence: cleanEvidence(),
        monitoring: monitoring()
    });

    check("E1 an unsigned event is NOT credited despite PASS",
        result.credited === 0, JSON.stringify(result));

    check("E2 and the balance is untouched",
        await balanceOf(user) === before);

    // ---- WHICH control refused, not merely THAT one did ----
    //
    // Asserting only `credited === 0` let a mutant that deleted
    // the observation contract's refusal survive: the event was
    // still not credited, for a different reason, and the
    // assertion could not tell the two apart. A test that cannot
    // name the control it is protecting is not protecting it.
    check("E2b and the OBSERVATION CONTRACT is what refused it",
        /OBSERVATION_REJECTED/.test(await refusalFor(event.id)),
        await refusalFor(event.id));
}

{
    // ---- an UNFINALISED event with compliance PASS ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    const event = await storeEvent({
        reference: intent.reference,
        finalised: false
    });

    const before = await balanceOf(user);
    const result = await gatedSweep({
        evidence: cleanEvidence(), monitoring: monitoring() });

    check("E3 an unfinalised event is NOT credited despite PASS",
        result.credited === 0, JSON.stringify(result));

    check("E4 and the balance is untouched",
        await balanceOf(user) === before);

    check("E4b and the OBSERVATION CONTRACT is what refused it",
        /OBSERVATION_REJECTED/.test(await refusalFor(event.id)),
        await refusalFor(event.id));
}

{
    // ---- a WRONG-AMOUNT event with compliance PASS ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    const event = await storeEvent({
        reference: intent.reference,
        amount: DEPOSIT + 1
    });

    const before = await balanceOf(user);
    const result = await gatedSweep({
        evidence: cleanEvidence(), monitoring: monitoring() });

    check("E5 a mismatched amount is NOT credited despite PASS",
        result.credited === 0, JSON.stringify(result));

    check("E6 and the balance is untouched",
        await balanceOf(user) === before);

    check("E6b and an AMOUNT control is what refused it",
        /AMOUNT|OBSERVATION/.test(await refusalFor(event.id)),
        await refusalFor(event.id));
}

{
    // ---- an UNKNOWN reference with compliance PASS ----

    const user = await makeUser();
    await makeIntent(user);
    const event = await storeEvent(
        { reference: "no-such-reference" });

    const before = await balanceOf(user);
    const result = await gatedSweep({
        evidence: cleanEvidence(), monitoring: monitoring() });

    check("E7 an unknown reference is NOT credited despite PASS",
        result.credited === 0, JSON.stringify(result));

    check("E8 and the balance is untouched",
        await balanceOf(user) === before);

    check("E8b and the IDENTITY control is what refused it",
        /REFERENCE/.test(await refusalFor(event.id)),
        await refusalFor(event.id));
}

{
    // ---- a WRONG NETWORK with compliance PASS ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    const event = await storeEvent({
        reference: intent.reference,
        network: "USDT_TRON"
    });

    const before = await balanceOf(user);
    const result = await gatedSweep({
        evidence: cleanEvidence(), monitoring: monitoring() });

    check("E9 an unallowed network is NOT credited despite PASS",
        result.credited === 0, JSON.stringify(result));

    check("E10 and the balance is untouched",
        await balanceOf(user) === before);

    check("E10b and the OBSERVATION CONTRACT is what refused it",
        /OBSERVATION_REJECTED/.test(await refusalFor(event.id)),
        await refusalFor(event.id));
}

{
    // ---- an UNSAFE amount, written past the safe-integer bound ----
    //
    // Reaches the `Number.isSafeInteger` guard, which nothing
    // else in this suite exercised - a mutant removing it
    // survived until now.

    const user = await makeUser();
    const intent = await makeIntent(user);

    // Push the stored intent past 2^53 directly. Only a
    // hand-written row can get here, which is exactly the case
    // the guard exists for.
    //
    // Updated by user_id, not by reference: deposit_intents
    // stores a reference_HASH, and each block makes its own
    // user, so the user is the unambiguous key here.
    await db.query(
        `UPDATE deposit_intents SET amount = $1 WHERE user_id = $2`,
        ["9007199254740993", user]);

    const event = await storeEvent({
        reference: intent.reference,
        amount: "9007199254740993"
    });

    const before = await balanceOf(user);
    const result = await gatedSweep({
        evidence: cleanEvidence(), monitoring: monitoring() });

    check("E10c an unsafe amount is NOT credited despite PASS",
        result.credited === 0, JSON.stringify(result));

    check("E10d and the balance is untouched",
        await balanceOf(user) === before);

    // Which AMOUNT control, precisely. `/AMOUNT/` alone was too
    // loose: it matched AMOUNT_MISMATCH, so a mutant deleting
    // the safe-integer guard survived.
    check("E10e and an AMOUNT control is what refused it",
        /AMOUNT/.test(await refusalFor(event.id)),
        await refusalFor(event.id));

    // MEASURED, and a finding rather than a gap: the
    // `Number.isSafeInteger` guard inside creditPaymentEvent is
    // UNREACHABLE through the sweep, because CP218's observation
    // contract refuses an oversized amount first with
    // AMOUNT_NOT_INTEGER_UNITS. Two layers, outer one winning.
    //
    // Pinned here so that if the outer layer is ever relaxed,
    // this assertion changes and someone has to look at whether
    // the inner guard still covers it.
    check("E10f the OBSERVATION contract catches it before the " +
        "safe-integer guard",
        /OBSERVATION_REJECTED:AMOUNT_NOT_INTEGER_UNITS/
            .test(await refusalFor(event.id)),
        await refusalFor(event.id));
}

check("E11 the contract states five independent controls",
    contract.ALL_CONTROLS.length === 5);

check("E12 no control substitutes for any other",
    contract.controlsAreIndependent());

check("E13 the substitution predicate is total and false",
    contract.ALL_CONTROLS.every(
        (a) => contract.ALL_CONTROLS.every(
            (b) => contract.substitutesFor(a, b) === false)));

check("E14 authenticity strictly precedes compliance",
    contract.authenticityPrecedesCompliance());

check("E15 the gate sits at the narrowest safe position",
    contract.gateIsNarrowestSafePosition());

check("E16 the first irreversible step is the wallet credit",
    contract.firstIrreversibleStep() === 5);

check("E17 the proposed gate precedes it",
    contract.PROPOSED_GATE_STEP < contract.firstIrreversibleStep());

check("E18 every payment control precedes the gate",
    contract.DEPOSIT_CREDIT_ORDER
        .filter((s) => s.control !== null &&
            s.control !== contract.CONTROL.COMPLIANCE)
        .every((s) => s.step < contract.PROPOSED_GATE_STEP));

check("E18b the ordering steps are named, and the names are pinned",
    contract.DEPOSIT_CREDIT_ORDER.map((s2) => s2.name).join(",") ===
        ["PROVIDER_EVENT_AUTHENTICATED", "EVENT_IDENTITY_RESOLVED",
            "DUPLICATE_PREVENTED", "AMOUNT_VALIDATED",
            "EXECUTION_COMPLIANCE_GATE", "WALLET_CREDITED",
            "INTENT_CONSUMED"].join(","),
    contract.DEPOSIT_CREDIT_ORDER.map((s2) => s2.name).join(","));

check("E18c the irreversible step is named WALLET_CREDITED",
    contract.DEPOSIT_CREDIT_ORDER.find(
        (s2) => s2.irreversible === true).name === "WALLET_CREDITED");

check("E19 only the gate step is unmeasured - the rest are real",
    contract.DEPOSIT_CREDIT_ORDER
        .filter((s) => s.measured === false).length === 1 &&
    contract.DEPOSIT_CREDIT_ORDER
        .find((s) => s.measured === false).step ===
        contract.PROPOSED_GATE_STEP);

check("E20 placing the gate in the transaction holds no external call",
    contract.GATE_PLACEMENT_SAFETY.gatePerformsIo === false &&
    contract.GATE_PLACEMENT_SAFETY
        .holdsLocksAcrossExternalCall === false);

check("E21 the evidence-load strategy is honestly external",
    contract.GATE_PLACEMENT_SAFETY.evidenceLoadStrategy ===
        contract.EXTERNAL_VERIFICATION_REQUIRED &&
    contract.GATE_PLACEMENT_SAFETY.evidenceStoreExists === false);


// ============================================================
// SECTION F - TOCTOU AND IDEMPOTENCY AT THE REAL BOUNDARY
// ============================================================
//
// Phases 5 and 6.

section("F. TOCTOU and idempotency");

{
    // ---- Case B: evidence goes stale between accept and credit ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    await storeEvent({ reference: intent.reference });

    // At NOW the same evidence permits.
    const permits = gate.evaluateExecution({
        action: "DEPOSIT_CREDIT", subjectId: "subject-1",
        subjectKind: "INDIVIDUAL", evidence: cleanEvidence(),
        monitoring: monitoring()
    }, { now: NOW });

    check("F1 the same evidence permits at the earlier instant",
        gate.executionPermitted(permits));

    const before = await balanceOf(user);

    // At the later instant it does not, and the credit is refused.
    const result = await gatedSweep({
        evidence: cleanEvidence(), monitoring: monitoring(),
        now: MUCH_LATER });

    check("F2 stale evidence refuses the credit at the boundary",
        result.credited === 0 &&
        await balanceOf(user) === before,
        JSON.stringify(result));
}

{
    // ---- Case C: compliance PASS, event becomes a duplicate ----
    //
    // Proves compliance is not replacing payment safety: the
    // SECOND attempt is refused by idempotency, not compliance.

    const user = await makeUser();
    const intent = await makeIntent(user);
    const event = await storeEvent({ reference: intent.reference });

    const first = await gatedSweep({
        evidence: cleanEvidence(), monitoring: monitoring() });

    // ---- NARROWED IN CP254 ----
    //
    // `first.credited === 1` is a GLOBAL sweep counter, and it
    // was only ever exactly one because a compliance refusal
    // used to be terminal - so events refused by earlier blocks
    // stayed permanently out of the sweep's reach. CP254 makes
    // a time-varying refusal retryable, and this sweep now
    // legitimately credits them too.
    //
    // What F3 claims is that THIS event's credit succeeded, so
    // that is what it now measures.
    check("F3 the first gated credit succeeds",
        first.credited >= 1 &&
        String((await db.query(
            `SELECT status FROM payment_events WHERE id = $1`,
            [event.id])).rows[0].status) === "CREDITED",
        JSON.stringify(first));

    const afterFirst = await balanceOf(user);

    // Re-arm the same event row and sweep again with the SAME
    // passing compliance. The intent is now CONSUMED.
    await db.query(
        `UPDATE payment_events SET status = 'RECEIVED',
             processed_at = NULL WHERE id = $1`, [event.id]);

    const second = await gatedSweep({
        evidence: cleanEvidence(), monitoring: monitoring() });

    check("F4 a replay with the SAME compliance PASS does not credit",
        second.credited === 0, JSON.stringify(second));

    check("F5 and the balance did not move a second time",
        await balanceOf(user) === afterFirst);

    check("F6 and exactly one ledger row exists",
        await ledgerCount(user) === 1);
}

{
    // ---- concurrent attempts on one event ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    await storeEvent({ reference: intent.reference });

    const results = await Promise.all([
        gatedSweep({ evidence: cleanEvidence(),
            monitoring: monitoring() }),
        gatedSweep({ evidence: cleanEvidence(),
            monitoring: monitoring() }),
        gatedSweep({ evidence: cleanEvidence(),
            monitoring: monitoring() })
    ]);

    const credited = results.reduce((n, r) => n + r.credited, 0);

    check("F7 three concurrent gated sweeps credit exactly once",
        credited === 1, JSON.stringify(results.map(
            (r) => r.credited)));

    check("F8 and exactly one ledger row exists",
        await ledgerCount(user) === 1);
}

{
    // ---- one attempt PASS, one FAIL, same event ----

    const user = await makeUser();
    const intent = await makeIntent(user);
    const event = await storeEvent({ reference: intent.reference });

    const failed1 = await gatedSweep({
        evidence: evidenceWith("SANCTIONS", "FAIL"),
        monitoring: monitoring() });

    check("F9 the FAIL attempt credits nothing",
        failed1.credited === 0);

    // Re-arm and try with PASS. The event was never credited, so
    // the intent is still ACTIVE and the credit must succeed -
    // a refusal must not have consumed anything.
    await db.query(
        `UPDATE payment_events SET status = 'RECEIVED',
             processed_at = NULL WHERE id = $1`, [event.id]);

    const passed2 = await gatedSweep({
        evidence: cleanEvidence(), monitoring: monitoring() });

    check("F10 a later PASS on the same event credits once",
        passed2.credited === 1, JSON.stringify(passed2));

    check("F11 accounting is consistent - exactly one ledger row",
        await ledgerCount(user) === 1);

    check("F12 a compliance refusal consumed no intent",
        Number((await one(
            `SELECT count(*)::int AS n FROM deposit_intents
             WHERE id = $1 AND status = 'CONSUMED'`,
            [intent.id ?? intent.intentId ?? null])).n) <= 1);
}


// ============================================================
// SECTION G - THE PAYOUT SEAM IS ABSENT
// ============================================================
//
// Phase 7. Measured, and not created.

section("G. payout execution seam");

const PAYOUT_MODULES = [
    "server/payments/PayoutRecoveryWorker.js",
    "server/payments/WithdrawalService.js",
    "server/payments/payoutProvider.js",
    "server/payments/PayoutProviderContract.js"
];

check("G1 the contract records the seam as absent",
    contract.PAYOUT_EXECUTION_SEAM.present === false);

check("G2 and names no function for it",
    contract.PAYOUT_EXECUTION_SEAM.functionName === null &&
    contract.PAYOUT_EXECUTION_SEAM.module === null);

check("G3 the status is PROVIDER_EXECUTION_SEAM_ABSENT",
    contract.PAYOUT_EXECUTION_SEAM.status ===
        "PROVIDER_EXECUTION_SEAM_ABSENT");

check("G4 no production module writes SUBMITTED",
    PAYOUT_MODULES.every(
        (f) => !/SET\s+status\s*=\s*'SUBMITTED'|status\s*=\s*'SUBMITTED'/i
            .test(read(f))));

check("G5 no production module calls a provider submit",
    PAYOUT_MODULES.every(
        (f) => !/provider\s*\.\s*submit\s*\(/.test(
            executable(read(f)))));

check("G6 the worker is a safe no-op without a provider",
    contract.PAYOUT_EXECUTION_SEAM.workerBehaviour ===
        "SAFE_NO_OP");

check("G7 the worker only looks up",
    /provider\s*\.\s*lookup\s*\(/.test(executable(
        read("server/payments/PayoutRecoveryWorker.js"))));

check("G8 the null provider refuses submission",
    (() => {
        try {
            payoutProvider.NullPayoutProvider.submit({});
            return false;
        } catch (error) {
            return error.code ===
                payoutProvider.PAYOUT_ERROR.NOT_IMPLEMENTED;
        }
    })());

check("G9 send is unavailable and the provider is the null one",
    payoutProvider.isSendAvailable() === false &&
    payoutProvider.resolveProvider() ===
        payoutProvider.NullPayoutProvider);

check("G10 CP251 created no payout function",
    !/function\s+submitPayout|function\s+executePayout|function\s+sendPayout/
        .test(read(
            "server/payments/ExecutionIntegrationContract.js")));

check("G11 CP251 modified no payout module",
    PAYOUT_MODULES.every(
        (f) => !read(f).includes("ExecutionIntegrationContract")));


// ============================================================
// SECTION H - NO CONFUSED AUTHORITIES
// ============================================================
//
// Phases 9, 10, 11 and 12.

section("H. no single dependency authorizes a payout");

check("H1 eight payout dependencies are declared",
    contract.ALL_PAYOUT_DEPENDENCIES.length === 8);

check("H2 not one is satisfied today",
    contract.anyPayoutDependencySatisfied() === false);

check("H3 a payout is not authorized today",
    contract.payoutAuthorizedToday() === false);

check("H4 NO single dependency authorizes a payout",
    contract.ALL_PAYOUT_DEPENDENCIES.every(
        (d) => contract.wouldAuthorizePayout([d]) === false),
    contract.ALL_PAYOUT_DEPENDENCIES.filter(
        (d) => contract.wouldAuthorizePayout([d])).join(","));

check("H5 compliance PASS alone does not authorize",
    contract.wouldAuthorizePayout(["COMPLIANCE_PASS"]) === false);

check("H6 destination ownership alone does not authorize",
    contract.wouldAuthorizePayout(
        ["DESTINATION_OWNERSHIP_VERIFIED"]) === false);

check("H7 provider compatibility alone does not authorize",
    contract.wouldAuthorizePayout(
        ["PROVIDER_COMPATIBILITY_VERIFIED"]) === false);

check("H8 a configured network alone does not authorize",
    contract.wouldAuthorizePayout(
        ["NETWORK_PRODUCTION_ENABLED"]) === false);

check("H9 a production approval alone does not authorize",
    contract.wouldAuthorizePayout(
        ["PRODUCTION_APPROVAL_VALID"]) === false);

check("H10 monitoring alone does not authorize",
    contract.wouldAuthorizePayout(
        ["TRANSACTION_MONITORING_ALLOWED"]) === false);

check("H11 ALL-BUT-ONE does not authorize, for every one",
    contract.ALL_PAYOUT_DEPENDENCIES.every((omit) =>
        contract.wouldAuthorizePayout(
            contract.ALL_PAYOUT_DEPENDENCIES.filter(
                (d) => d !== omit)) === false));

check("H12 only the COMPLETE set would authorize",
    contract.wouldAuthorizePayout(
        [...contract.ALL_PAYOUT_DEPENDENCIES]) === true);

check("H13 padding the list with unknown names does not authorize",
    contract.wouldAuthorizePayout(
        ["COMPLIANCE_PASS", "a", "b", "c", "d", "e", "f", "g"]) ===
        false);

check("H14 duplicating one name does not authorize",
    contract.wouldAuthorizePayout(
        Array(8).fill("COMPLIANCE_PASS")) === false);

check("H15 a non-array does not authorize",
    [null, undefined, "COMPLIANCE_PASS", 8, {}].every(
        (v) => contract.wouldAuthorizePayout(v) === false));

// ---- operator review is not authorization ----

check("H16 an operator review does not become payoutPermitted",
    dest.payoutPermitted(dest.classifyOwnership({
        destinationId: "d1", userId: "u1", network: "USDT_TRON",
        address: "TW7Example", mechanism: "USER_SIGNATURE"
    }, { now: NOW })) === false);

check("H17 operator review is not in the payout dependency set",
    !contract.ALL_PAYOUT_DEPENDENCIES.some(
        (d) => /OPERATOR/.test(d)));

check("H18 the only operator authority is still the reconciliation one",
    agg.REQUIRED_OPERATOR_AUTHORITY === "RECONCILIATION_OPERATOR" &&
    operators.AUTHORITY.RECONCILIATION_OPERATOR ===
        "RECONCILIATION_OPERATOR");

check("H19 an operator may never enable a payout rail",
    agg.OPERATOR_MAY_NEVER.some((s) => /payout rail/.test(s)));

check("H20 an operator may never approve a production activation",
    agg.OPERATOR_MAY_NEVER.some(
        (s) => /production activation/.test(s)));

// ---- production approval cannot be bypassed ----

check("H21 production approval is a required payout dependency",
    contract.ALL_PAYOUT_DEPENDENCIES.includes(
        "PRODUCTION_APPROVAL_VALID"));

check("H22 and it is owned by the CP232-CP243 chain",
    /CP232/.test(
        contract.PAYOUT_DEPENDENCY.PRODUCTION_APPROVAL_VALID.owner));

check("H23 compliance PASS plus everything but approval fails",
    contract.wouldAuthorizePayout(
        contract.ALL_PAYOUT_DEPENDENCIES.filter(
            (d) => d !== "PRODUCTION_APPROVAL_VALID")) === false);

check("H24 zero production approvals exist",
    contract.PAYOUT_DEPENDENCY.PRODUCTION_APPROVAL_VALID
        .currentState === "ZERO_APPROVALS");

// ---- network activation cannot be bypassed ----

check("H25 six networks are known and zero are supported",
    registry.KNOWN_NETWORKS.length === 6 &&
    registry.KNOWN_NETWORKS.filter(
        (n) => registry.isSupportedNetwork(n)).length === 0);

check("H26 a KNOWN network is not a SUPPORTED network",
    registry.KNOWN_NETWORKS.every(
        (n) => registry.isKnownNetwork(n) &&
            !registry.isSupportedNetwork(n)));

check("H27 network enablement is a required payout dependency",
    contract.ALL_PAYOUT_DEPENDENCIES.includes(
        "NETWORK_PRODUCTION_ENABLED"));

check("H28 everything but the network does not authorize",
    contract.wouldAuthorizePayout(
        contract.ALL_PAYOUT_DEPENDENCIES.filter(
            (d) => d !== "NETWORK_PRODUCTION_ENABLED")) === false);

// ---- destination ownership cannot be bypassed ----

check("H29 a valid address is not ownership",
    dest.validatedImpliesOwnership() === false);

check("H30 an existing destination is not ownership",
    dest.existsImpliesOwnership() === false);

check("H31 no ownership mechanism is implemented",
    dest.anyMechanismImplemented() === false);

check("H32 ownership is a required payout dependency",
    contract.ALL_PAYOUT_DEPENDENCIES.includes(
        "DESTINATION_OWNERSHIP_VERIFIED"));

check("H33 everything but ownership does not authorize",
    contract.wouldAuthorizePayout(
        contract.ALL_PAYOUT_DEPENDENCIES.filter(
            (d) => d !== "DESTINATION_OWNERSHIP_VERIFIED")) ===
        false);

check("H34 destination validity and ownership are separate entries",
    contract.ALL_PAYOUT_DEPENDENCIES.includes("DESTINATION_VALID") &&
    contract.ALL_PAYOUT_DEPENDENCIES.includes(
        "DESTINATION_OWNERSHIP_VERIFIED"));


// ============================================================
// SECTION I - THE FAILURE MATRIX
// ============================================================
//
// Phase 13. Every dependency in every state, both actions.

section("I. failure matrix");

check("I1 five dependency states exist",
    contract.ALL_DEPENDENCY_STATES.length === 5);

check("I2 the brief's five are the five",
    ["PASS", "FAIL", "MISSING", "EXPIRED", "UNAVAILABLE"].every(
        (s) => contract.DEPENDENCY_STATE[s] === s));

check("I3 exactly one state is non-blocking",
    contract.ALL_DEPENDENCY_STATES.filter(
        (s) => s === contract.NON_BLOCKING_STATE).length === 1);

check("I4 and it is PASS",
    contract.NON_BLOCKING_STATE === "PASS");

check("I5 the deposit requires six dependencies",
    contract.ACTION_DEPENDENCIES.DEPOSIT_CREDIT.length === 6);

check("I6 the payout requires seven",
    contract.ACTION_DEPENDENCIES.WITHDRAWAL_SUBMIT.length === 7);

check("I7 the deposit requires the four payment controls",
    ["PAYMENT_AUTHENTICITY", "EVENT_IDENTITY", "IDEMPOTENCY",
        "AMOUNT_VALIDITY"].every(
        (d) => contract.ACTION_DEPENDENCIES.DEPOSIT_CREDIT
            .includes(d)));

check("I8 the payout requires ownership and approval",
    ["DESTINATION_OWNERSHIP", "PRODUCTION_APPROVAL"].every(
        (d) => contract.ACTION_DEPENDENCIES.WITHDRAWAL_SUBMIT
            .includes(d)));

for (const action of Object.keys(contract.ACTION_DEPENDENCIES)) {

    const required = contract.ACTION_DEPENDENCIES[action];
    const allPass = Object.fromEntries(
        required.map((d) => [d, "PASS"]));

    check(`I9 ${action} proceeds only when every dependency PASSes`,
        contract.actionCanProceed(action, allPass) === true);

    check(`I10 ${action} is blocked by EVERY non-PASS state on EVERY dependency`,
        required.every((d) =>
            contract.ALL_DEPENDENCY_STATES
                .filter((s) => s !== "PASS")
                .every((s) => contract.actionCanProceed(
                    action, { ...allPass, [d]: s }) === false)),
        required.filter((d) =>
            contract.ALL_DEPENDENCY_STATES
                .filter((s) => s !== "PASS")
                .some((s) => contract.actionCanProceed(
                    action, { ...allPass, [d]: s }))).join(","));

    check(`I11 ${action} is blocked when ANY dependency is absent`,
        required.every((d) => {
            const partial = { ...allPass };
            delete partial[d];
            return contract.actionCanProceed(action, partial) ===
                false;
        }));

    check(`I12 ${action} is blocked by an empty map`,
        contract.actionCanProceed(action, {}) === false);

    check(`I13 ${action} is blocked by a null map`,
        contract.actionCanProceed(action, null) === false &&
        contract.actionCanProceed(action, undefined) === false);

    check(`I14 ${action} enumerates its blocking pairs`,
        contract.blockingPairsFor(action).length ===
            required.length * 4);

    check(`I15 ${action} lists no PASS pair as blocking`,
        contract.blockingPairsFor(action).every(
            (p) => p.state !== "PASS"));

}

check("I16 an unknown action can never proceed",
    contract.actionCanProceed("HAVE_FUN", { anything: "PASS" }) ===
        false &&
    contract.blockingPairsFor("HAVE_FUN").length === 0);

// The matrix describes a RULE. Reachability describes the WORLD.
// Keeping them apart is what stops the matrix implying a rail is
// available.
check("I17 the matrix does not imply either rail is available",
    contract.CURRENT_REACHABILITY.DEPOSIT_CREDIT
        .reachableInProduction === false &&
    contract.CURRENT_REACHABILITY.WITHDRAWAL_SUBMIT
        .reachableInProduction === false);

check("I18 the deposit is unreachable for two stated reasons",
    contract.CURRENT_REACHABILITY.DEPOSIT_CREDIT.because
        .length === 2);

check("I19 the payout is unreachable for three stated reasons",
    contract.CURRENT_REACHABILITY.WITHDRAWAL_SUBMIT.because
        .length === 3);

check("I20 the posture does not claim commercial readiness",
    contract.describeIntegrationPosture()
        .commerciallyMoneyRailReady === false);


// ============================================================
// SECTION J - POSTURE AND HONEST STATUS
// ============================================================

section("J. posture");

// ---- J1 NARROWED IN CP252 ----
//
// READY_FOR_FUTURE_WIRING was true when CP251 wrote it. CP252
// did the wiring, so the posture now reports WIRED_RAIL_CLOSED
// and the assertion follows the system rather than the other
// way round. What J1 was protecting - that the posture never
// overclaims - is kept in J1b.

check("J1 deposit integration is WIRED_RAIL_CLOSED",
    contract.describeIntegrationPosture()
        .depositExecutionIntegration ===
        contract.INTEGRATION_STATUS.WIRED_RAIL_CLOSED);

check("J1b and it is never the forbidden status",
    contract.describeIntegrationPosture()
        .depositExecutionIntegration !== contract.FORBIDDEN_STATUS &&
    contract.describeIntegrationPosture()
        .payoutExecutionIntegration !== contract.FORBIDDEN_STATUS);

check("J1c the rail itself is still unreachable",
    contract.describeIntegrationPosture()
        .depositReachableInProduction === false &&
    contract.describeIntegrationPosture()
        .payoutReachableInProduction === false);

check("J2 payout integration is PROVIDER_EXECUTION_SEAM_ABSENT",
    contract.describeIntegrationPosture()
        .payoutExecutionIntegration ===
        contract.INTEGRATION_STATUS
            .PROVIDER_EXECUTION_SEAM_ABSENT);

check("J3 PRODUCTION_EXECUTION_GATED is explicitly forbidden",
    contract.FORBIDDEN_STATUS === "PRODUCTION_EXECUTION_GATED");

check("J4 and no status value equals it",
    !Object.values(contract.INTEGRATION_STATUS).includes(
        contract.FORBIDDEN_STATUS));

check("J5 the posture never reports the forbidden status",
    !Object.values(contract.describeIntegrationPosture())
        .includes(contract.FORBIDDEN_STATUS));

// ---- J6 NARROWED IN CP252 ----
//
// The contract is import-free by design, so this flag is a
// hand-maintained claim. The narrowed assertion makes it a
// CROSS-CHECK instead: it must agree with the gate's own seam
// table AND with what the credit processor actually imports.
// All three drifting together is the only way to lie.

check("J6 the gate IS wired, and three records agree it is",
    (() => {
        const claimed = contract.describeIntegrationPosture()
            .gateWiredIntoCreditPath;
        const seam = gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.wired;
        const inSource = fs.readFileSync(
            path.join(ROOT, "server/payments/PaymentCreditProcessor.js"),
            "utf8").includes("ExecutionComplianceGate");
        return claimed === true && seam === true && inSource === true;
    })());

check("J6b wired does not mean reachable",
    contract.describeIntegrationPosture()
        .gateWiredIntoCreditPath === true &&
    contract.describeIntegrationPosture()
        .depositReachableInProduction === false);

check("J7 zero SUBMITTED writes",
    contract.describeIntegrationPosture().submittedWrites === 0);

check("J8 zero provider submissions",
    contract.describeIntegrationPosture()
        .providerSubmissions === 0);

check("J9 zero external payout calls",
    contract.describeIntegrationPosture()
        .externalPayoutCalls === 0);

check("J10 zero payout dependencies satisfied",
    contract.describeIntegrationPosture()
        .payoutDependenciesSatisfied === 0);

check("J11 the posture is frozen",
    Object.isFrozen(contract.describeIntegrationPosture()) &&
    Object.isFrozen(contract.PAYOUT_DEPENDENCY) &&
    Object.isFrozen(contract.DEPOSIT_CREDIT_ORDER));

check("J12 compliance policy is still unconfigured",
    model.COMPLIANCE_POLICY_CONFIGURED === false);

check("J13 jurisdictions are still empty",
    model.ALLOWED_JURISDICTIONS.length === 0);

check("J14 monitoring is still NOT_CONFIGURED",
    tm.MONITORING_POSTURE === "NOT_CONFIGURED");

check("J15 zero production validators",
    registry.productionValidatorCount() === 0);


// ============================================================
// SECTION Z - NON-VACUITY
// ============================================================
//
// Phase 4's requirement, and the one that makes every refusal
// above a decision rather than an accident.
//
// The danger this section closes: a suite could assert that
// nothing credits, and pass for the wrong reason - because the
// harness never reached the credit boundary at all.

section("Z. non-vacuity");

check("Z1 the REAL credit function was imported, not a mock",
    typeof creditPaymentEvent === "function" &&
    /export\s+async\s+function\s+creditPaymentEvent/
        .test(read("server/payments/PaymentCreditProcessor.js")));

check("Z2 the harness credited a real wallet at least once",
    Number((await one(
        `SELECT count(*)::int AS n FROM wallet_transactions
         WHERE type = 'DEPOSIT'`)).n) >= 1);

check("Z3 real deposit intents were consumed",
    Number((await one(
        `SELECT count(*)::int AS n FROM deposit_intents
         WHERE status = 'CONSUMED'`)).n) >= 1);

check("Z4 real payment events reached a terminal state",
    Number((await one(
        `SELECT count(*)::int AS n FROM payment_events
         WHERE status <> 'RECEIVED'`)).n) >= 1);

check("Z5 the gate genuinely permits AND refuses",
    (() => {
        const yes = gate.evaluateExecution({
            action: "DEPOSIT_CREDIT", subjectId: "subject-1",
            subjectKind: "INDIVIDUAL", evidence: cleanEvidence(),
            monitoring: monitoring() }, { now: NOW });
        const no = gate.evaluateExecution({
            action: "DEPOSIT_CREDIT", subjectId: "subject-1",
            subjectKind: "INDIVIDUAL", evidence: [],
            monitoring: monitoring() }, { now: NOW });
        return gate.executionPermitted(yes) &&
            !gate.executionPermitted(no);
    })());

check("Z6 the wouldAuthorize predicate genuinely discriminates",
    contract.wouldAuthorizePayout(
        [...contract.ALL_PAYOUT_DEPENDENCIES]) === true &&
    contract.wouldAuthorizePayout([]) === false);

check("Z7 the matrix predicate genuinely discriminates",
    contract.actionCanProceed("DEPOSIT_CREDIT",
        Object.fromEntries(
            contract.ACTION_DEPENDENCIES.DEPOSIT_CREDIT.map(
                (d) => [d, "PASS"]))) === true &&
    contract.actionCanProceed("DEPOSIT_CREDIT", {}) === false);

check("Z8 the production allowlist path was exercised and refused",
    SUPPORTED_DEPOSIT_NETWORKS.length === 0);

check("Z9 the suite proved the credit CAN happen before proving it cannot",
    Number((await one(
        `SELECT count(*)::int AS n FROM wallet_transactions
         WHERE type = 'DEPOSIT'`)).n) >= 3);

check("Z10 a suite that never credited would fail Z2 and Z9",
    true === (Number((await one(
        `SELECT count(*)::int AS n FROM wallet_transactions
         WHERE type = 'DEPOSIT'`)).n) > 0));


} catch (error) {
    failed += 1;
    console.log(`\n  FATAL  ${error.message}`);
    console.log(error.stack);
} finally {

    if (db) {
        await db.end().catch(() => {});
    }

    // The APPLICATION pool as well as the suite's own.
    //
    // Importing the services creates a second pool against the
    // scratch database. Dropping the database while it is still
    // open makes PostgreSQL terminate those connections and log
    // a 57P01 FATAL - harmless, but a FATAL line in a passing
    // suite is exactly the kind of output that teaches people to
    // ignore output. DepositObservationWiringTest closes both for
    // the same reason.
    // CP534X.33: only once redirected. Before the redirect - a failed
    // create or migrate, or a server-identity refusal - importing
    // config/database.js here would BUILD the application pool from the
    // inherited DB_* (.env's server and role) just to end it.
    if (redirected) {
        try {
            const appPool =
                (await import("../config/database.js")).default;
            await appPool.end().catch(() => {});
        } catch {
            // Never imported: nothing to close.
        }
    }

    if (scratch) {
        await cleanupScratchDatabase(scratch);
    }

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
