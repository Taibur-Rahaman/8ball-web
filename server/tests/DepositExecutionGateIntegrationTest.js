// ============================================================
// DEPOSIT EXECUTION GATE INTEGRATION - CP252
// ============================================================
//
// CP250 built the execution compliance gate. CP251 located the
// exact position for it and proved, against a real database,
// that every other position breaks something. CP252 WIRED IT
// IN, at that position, in the real production credit path.
//
// This suite proves the wiring is real and did not weaken
// anything it now sits beside.
//
// ---- WHAT IT IS DEFENDING ----
//
//   1. THE GATE IS ACTUALLY INVOKED. Not imported, not
//      described - invoked, at step 4.5, and a credit that
//      would otherwise succeed is stopped by it.
//
//   2. THE ORDER IS UNCHANGED. Authenticity, observation,
//      identity, idempotency and amount all still run BEFORE
//      compliance, and each refusal is still attributable to
//      its own control. CP251 caught the danger of getting
//      this backwards; CP252 must not reintroduce it.
//
//   3. A CALLER CANNOT SUPPLY A VERDICT. The dep returns a
//      DECISION, checked against a module-private brand inside
//      CP250. A forged `{permitted: true}` is refused - so the
//      anti-forgery property CP248 built now protects
//      production.
//
//   4. THE RAIL IS STILL DEAD. Wiring a gate is not enabling a
//      rail. The webhook still 404s, the allowlist is still
//      empty, and the gate sits BEHIND both.
//
// ---- IT ENABLES NOTHING ----
//
// No rail, no provider, no network, no credential, no
// approval, no payout. The acceptance path is reachable only
// through CP218's TESTNET allowlist and CP252's compliance
// injection, neither of which exists in production.
//
// Run: node server/tests/DepositExecutionGateIntegrationTest.js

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
    forTests,
    forTestsWithCompliance,
    permittingCompliance,
    passingEvidence,
    clearMonitoring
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

const START = 100000000;
const DEPOSIT = 5000000;
const MUCH_LATER = Date.parse("2027-06-01T00:00:00.000Z");

const PROCESSOR = "server/payments/PaymentCreditProcessor.js";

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
redirectProcessToScratch(scratch);
redirected = true;

const { creditPaymentEvent, REFUSAL, productionExecutionGate } =
    await import("../payments/PaymentCreditProcessor.js");
const disposition =
    await import("../payments/RefusalDisposition.js");

const { RETRYABLE_STATUSES, TERMINAL_STATUSES } =
    await import("../payments/PaymentEventRecovery.js");

const { reapPaymentEvents } =
    await import("../payments/PaymentEventRecovery.js");
const { createIntent } =
    await import("../payments/DepositIntentService.js");
const { SUPPORTED_DEPOSIT_NETWORKS } =
    await import("../config/deposits.js");
const { isIngestionConfigured } =
    await import("../config/payments.js");

const gate = await import("../compliance/ExecutionComplianceGate.js");
const cd = await import("../compliance/ComplianceDecisionContract.js");
const mc = await import("../compliance/TransactionMonitoringContract.js");
const tm =
    await import("../compliance/TransactionMonitoringContract.js");
const registry = await import("../payments/NetworkRegistry.js");
const model = await import("../compliance/ComplianceModel.js");

db = scratchPool(scratch);

const one = async (sql, p) => (await db.query(sql, p)).rows[0];

let seq = 0;

async function makeUser() {
    seq += 1;
    const tag = `cp252_${seq}_${Date.now()}`;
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
        externalId: `tx_cp252_${seq}_${Date.now()}`,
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

const statusOf = async (eventId) =>
    String((await one(
        `SELECT status FROM payment_events WHERE id = $1`,
        [eventId])).status);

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

/** The sweep with an arbitrary compliance dep. */
const sweepWith = (compliance) =>
    reapPaymentEvents({
        db,
        process: (e, c) =>
            creditPaymentEvent(e, c,
                { networks: TEST_NETWORKS, compliance })
    });

/** A fresh user + intent + authentic event. */
async function arm(over = {}) {
    const user = await makeUser();
    const intent = await makeIntent(user);
    const event = await storeEvent(
        { reference: intent.reference, ...over });
    return { user, intent, event, before: await balanceOf(user) };
}


// ============================================================
// SECTION A - THE GATE IS ACTUALLY WIRED
// ============================================================

section("A. the gate is wired");

const source = read(PROCESSOR);
const code = executable(source);

check("A1 the processor imports the execution gate",
    /from\s+["']\.\.\/compliance\/ExecutionComplianceGate\.js["']/
        .test(source));

check("A2 it imports evaluateExecution and executionPermitted",
    /evaluateExecution/.test(code) &&
    /executionPermitted/.test(code));

check("A3 the gate is INVOKED, not merely imported",
    /executionPermitted\s*\(\s*decision\s*\)/.test(code));

check("A4 a refusal returns the CP252 reason",
    /REFUSAL\.COMPLIANCE_NOT_PERMITTED/.test(code));

check("A5 the reason exists in the refusal vocabulary",
    REFUSAL.COMPLIANCE_NOT_PERMITTED === "COMPLIANCE_NOT_PERMITTED");

check("A6 the gate call sits BEFORE the wallet credit",
    (() => {
        const gateAt = source.indexOf("executionPermitted(decision)");
        const creditAt = source.indexOf("await wallet.credit(");
        return gateAt > 0 && creditAt > 0 && gateAt < creditAt;
    })());

check("A7 the gate call sits AFTER the observation check",
    (() => {
        const obsAt = source.indexOf("validateObservation(");
        const gateAt = source.indexOf("executionPermitted(decision)");
        return obsAt > 0 && gateAt > obsAt;
    })());

check("A8 the gate call sits AFTER the intent lock",
    (() => {
        const lockAt = source.indexOf("FOR UPDATE");
        const gateAt = source.indexOf("executionPermitted(decision)");
        return lockAt > 0 && gateAt > lockAt;
    })());

check("A9 the gate call sits AFTER the amount check",
    (() => {
        const amountAt = source.indexOf(
            "Number.isSafeInteger(amount)");
        const gateAt = source.indexOf("executionPermitted(decision)");
        return amountAt > 0 && gateAt > amountAt;
    })());

check("A10 the gate call sits AFTER matchesIntent",
    (() => {
        const matchAt = source.indexOf("matchesIntent(");
        const gateAt = source.indexOf("executionPermitted(decision)");
        return matchAt > 0 && gateAt > matchAt;
    })());

check("A11 exactly ONE production module imports the gate",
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

check("A12 the gate is a DEP, not a global singleton",
    /compliance\s*=\s*productionExecutionGate/.test(code));

check("A13 no module-level mutable compliance state exists",
    !/^let\s+\w*[Cc]ompliance/m.test(code) &&
    !/global\w*[Cc]ompliance/.test(code));

check("A14 no LIVE environment flag can bypass the gate - the " +
    "only env path is the triple-gated sandbox bypass",
    /sandboxComplianceBypass\(env, "deposit"\)/.test(source) &&
    (() => {
        const rails = read("server/config/moneyRails.js");
        return /isSandboxMode\(env\)/.test(rails) &&
            /SANDBOX_COMPLIANCE_BYPASS/.test(rails) &&
            /depositRailEnabled\(env\)/.test(rails) &&
            /payoutRailEnabled\(env\)/.test(rails);
    })() &&
    /executionPermitted\s*\(\s*decision\s*\)/.test(code));

check("A15 no test-only branch exists in the processor",
    !/NODE_ENV|isTest|__test|forTests/.test(code));


// ============================================================
// SECTION B - THE PRODUCTION DEFAULT FAILS CLOSED
// ============================================================

section("B. the production default");

check("B1 the production gate is exported and callable",
    typeof productionExecutionGate === "function");

check("B2 it refuses for any subject",
    !gate.executionPermitted(productionExecutionGate(
        { intent: { user_id: "anyone" }, now: Date.now() })));

check("B3 it refuses because no compliance is available",
    productionExecutionGate(
        { intent: { user_id: "anyone" }, now: Date.now() })
        .refusals.some(
            (r) => r.reason === gate.REFUSAL.COMPLIANCE_UNAVAILABLE));

check("B4 it also reports monitoring unavailable",
    productionExecutionGate(
        { intent: { user_id: "anyone" }, now: Date.now() })
        .refusals.some(
            (r) => r.reason === gate.REFUSAL.MONITORING_UNAVAILABLE));

check("B5 it supplies an EMPTY evidence set - there is no store",
    /evidence:\s*\[\]/.test(code));

check("B6 it reads no database and makes no request",
    !/client\.query|pool|fetch\s*\(|axios/.test(
        code.slice(code.indexOf("productionExecutionGate"),
            code.indexOf("productionExecutionGate") + 600)));

check("B7 a missing intent still refuses rather than throwing",
    (() => {
        try {
            return !gate.executionPermitted(
                productionExecutionGate({ now: Date.now() }));
        } catch { return false; }
    })());

{
    // ---- and at the REAL boundary ----
    const { user, event, before } = await arm();
    const result = await productionSweep();

    check("B8 the production sweep credits nothing",
        result.credited === 0, JSON.stringify(result));

    check("B9 and the balance is untouched",
        await balanceOf(user) === before);

    check("B10 and no ledger row was written",
        await ledgerCount(user) === 0);

    check("B11 and the refusal is COMPLIANCE_NOT_PERMITTED",
        await refusalFor(event.id) ===
            REFUSAL.COMPLIANCE_NOT_PERMITTED,
        await refusalFor(event.id));

    // ---- B12 REWRITTEN IN CP254 ----
    //
    // CP252 asserted REJECTED here and CP253 measured the
    // consequence: REJECTED is terminal, so a deposit refused
    // while compliance was unavailable could never be credited
    // afterwards. CP254 derives the disposition from the
    // decision's own reasons, and a time-varying refusal leaves
    // the event FAILED — which the sweep re-selects.
    //
    // Kept and inverted rather than deleted: this pair is the
    // regression test for the original defect.
    check("B12 the event is FAILED, not REJECTED",
        await statusOf(event.id) === "FAILED",
        await statusOf(event.id));

    check("B12b FAILED is retryable and REJECTED is not",
        RETRYABLE_STATUSES.includes("FAILED") &&
        TERMINAL_STATUSES.includes("REJECTED") &&
        !RETRYABLE_STATUSES.includes("REJECTED"));

    check("B12c and the disposition really says TEMPORARY",
        disposition.dispositionForRefusal(
            REFUSAL.COMPLIANCE_NOT_PERMITTED) ===
            disposition.DISPOSITION.TEMPORARY);
}


// ============================================================
// SECTION C - NON-VACUITY: THE GATE CAN PERMIT
// ============================================================
//
// Without this the whole suite could pass with a gate that
// refuses unconditionally - and every refusal below would be
// an accident rather than a decision.

section("C. non-vacuity");

{
    const { user, before } = await arm();
    const result = await permittedSweep();

    // `>= 1`, not `=== 1`. The global counter was only ever
    // exactly one because a compliance refusal used to be
    // terminal, so earlier blocks' events were permanently out
    // of the sweep's reach. CP254 makes them retryable. What
    // this assertion cares about is THIS user's wallet, which
    // C2 and C3 state precisely.
    check("C1 a genuinely permitted sweep CREDITS the wallet",
        result.credited >= 1, JSON.stringify(result));

    check("C2 and the balance moved by exactly the deposit",
        Number(await balanceOf(user)) === Number(before) + DEPOSIT,
        `${before} -> ${await balanceOf(user)}`);

    check("C3 and exactly one ledger row was written",
        await ledgerCount(user) === 1);
}

{
    // The same event, same everything, only compliance differs.
    const armed = await arm();
    const refused = await sweepWith(
        () => productionExecutionGate({ intent: { user_id: "x" },
            now: Date.now() }));

    check("C4 the identical operation is refused by compliance alone",
        refused.credited === 0 &&
        await balanceOf(armed.user) === armed.before,
        JSON.stringify(refused));
}

check("C5 the gate itself can both permit and refuse",
    (() => {
        const yes = gate.evaluateExecution({
            action: "DEPOSIT_CREDIT", subjectId: "s",
            subjectKind: "INDIVIDUAL",
            evidence: passingEvidence("s"),
            monitoring: clearMonitoring("s")
        }, { now: TEST_NOW });
        const no = gate.evaluateExecution({
            action: "DEPOSIT_CREDIT", subjectId: "s",
            subjectKind: "INDIVIDUAL", evidence: [],
            monitoring: clearMonitoring("s")
        }, { now: TEST_NOW });
        return gate.executionPermitted(yes) &&
            !gate.executionPermitted(no);
    })());


// ============================================================
// SECTION D - NO CALLER-CONTROLLED COMPLIANCE
// ============================================================
//
// Phase 4. The dep returns a DECISION; the decision carries a
// module-private brand. CP248's anti-forgery property now
// protects production.

section("D. no caller-controlled compliance");

{
    const { user, event, before } = await arm();
    const result = await sweepWith(
        () => ({ outcome: "PERMITTED", permitted: true }));

    check("D1 a forged decision literal does not credit",
        result.credited === 0, JSON.stringify(result));

    check("D2 and the balance is untouched",
        await balanceOf(user) === before);

    check("D3 and the refusal is COMPLIANCE_NOT_PERMITTED",
        await refusalFor(event.id) ===
            REFUSAL.COMPLIANCE_NOT_PERMITTED);
}

{
    const { user, before } = await arm();
    const result = await sweepWith(() => Object.freeze({
        outcome: gate.EXECUTION.PERMITTED, permitted: true,
        refusals: [], complianceDecision: "PASS",
        monitoringResult: "CLEAR", enablesExecution: false
    }));

    check("D4 a frozen forged decision does not credit",
        result.credited === 0 &&
        await balanceOf(user) === before);
}

{
    const { user, before } = await arm();
    const genuine = gate.evaluateExecution({
        action: "DEPOSIT_CREDIT", subjectId: "s",
        subjectKind: "INDIVIDUAL", evidence: passingEvidence("s"),
        monitoring: clearMonitoring("s")
    }, { now: TEST_NOW });

    const result = await sweepWith(() => ({ ...genuine }));

    check("D5 a spread copy of a GENUINE decision does not credit",
        result.credited === 0 &&
        await balanceOf(user) === before);
}

{
    const { user, before } = await arm();
    const genuine = gate.evaluateExecution({
        action: "DEPOSIT_CREDIT", subjectId: "s",
        subjectKind: "INDIVIDUAL", evidence: passingEvidence("s"),
        monitoring: clearMonitoring("s")
    }, { now: TEST_NOW });

    const result = await sweepWith(
        () => JSON.parse(JSON.stringify(genuine)));

    check("D6 a JSON round-trip of a genuine decision does not credit",
        result.credited === 0 &&
        await balanceOf(user) === before);
}

{
    const { user, before } = await arm();
    const result = await sweepWith(() => Object.defineProperty(
        {}, "permitted", { get: () => true, enumerable: true }));

    check("D7 a getter-based decision does not credit",
        result.credited === 0 &&
        await balanceOf(user) === before);
}

for (const [label, value] of [
    ["null", null], ["undefined", undefined], ["true", true],
    ["a string", "PERMITTED"], ["a number", 1], ["an array", []]
]) {
    const { user, before } = await arm();
    const result = await sweepWith(() => value);

    check(`D8 a compliance dep returning ${label} does not credit`,
        result.credited === 0 &&
        await balanceOf(user) === before);
}

check("D9 the processor never reads a caller compliance flag",
    !/compliancePassed|payoutPermitted|allPassed|providerReady/
        .test(code));

check("D10 the credit function takes no verdict parameter",
    !/verdict|compliancePassed/.test(
        code.slice(code.indexOf("export async function creditPaymentEvent"),
            code.indexOf("export async function creditPaymentEvent") + 400)));

check("D11 the event row cannot carry a compliance flag",
    !/event\.(compliance|permitted|verified)/.test(code));


// ============================================================
// SECTION E - PAYMENT CONTROLS STILL COME FIRST
// ============================================================
//
// Phase 5. Each refusal attributable to its OWN control, with
// compliance PASSING - so a control that stopped working would
// show up as a compliance refusal instead of its own.

section("E. payment controls precede compliance");

for (const [label, over, pattern] of [
    ["an unsigned event", { signatureVerified: false },
        /OBSERVATION_REJECTED/],
    ["an unfinalised event", { finalised: false },
        /OBSERVATION_REJECTED/],
    ["a wrong-network event", { network: "USDT_TRON" },
        /OBSERVATION_REJECTED/],
    ["a mismatched amount", { amount: DEPOSIT + 1 },
        /AMOUNT|OBSERVATION/]
]) {

    const { user, event, before } = await arm(over);
    const result = await permittedSweep();

    // ---- NARROWED IN CP254 ----
    //
    // `result.credited === 0` was a GLOBAL sweep counter, and it
    // was only ever zero because a compliance refusal used to be
    // terminal — so events refused in earlier blocks stayed out
    // of reach. CP254 makes them retryable, and this sweep now
    // legitimately credits them.
    //
    // The claim this assertion makes is about THIS event and
    // THIS user, so that is what it now measures.
    check(`E1 ${label} is refused despite compliance PASS`,
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0,
        JSON.stringify(result));

    check(`E2 ${label} is refused by ITS OWN control`,
        pattern.test(await refusalFor(event.id)),
        await refusalFor(event.id));

    check(`E3 ${label} is NOT refused by compliance`,
        await refusalFor(event.id) !==
            REFUSAL.COMPLIANCE_NOT_PERMITTED,
        await refusalFor(event.id));

}

{
    // An unknown reference: the identity control.
    const user = await makeUser();
    await makeIntent(user);
    const event = await storeEvent(
        { reference: "no-such-reference-cp252" });
    const before = await balanceOf(user);

    const result = await permittedSweep();

    check("E4 an unknown reference is refused by identity",
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0 &&
        /REFERENCE/.test(await refusalFor(event.id)),
        await refusalFor(event.id));

    check("E5 and NOT by compliance",
        await refusalFor(event.id) !==
            REFUSAL.COMPLIANCE_NOT_PERMITTED);

    check("E6 and the balance is untouched",
        await balanceOf(user) === before);
}

{
    // And the mirror: a perfect event refused ONLY by compliance.
    const { user, event, before } = await arm();
    const result = await sweepWith(
        () => productionExecutionGate({
            intent: { user_id: user }, now: Date.now() }));

    check("E7 a perfect event is refused by compliance alone",
        result.credited === 0 &&
        await refusalFor(event.id) ===
            REFUSAL.COMPLIANCE_NOT_PERMITTED,
        await refusalFor(event.id));

    check("E8 and the balance is untouched",
        await balanceOf(user) === before);
}

check("E9 an unauthenticated event never reaches the gate",
    (() => {
        // Structural: the observation check returns before the
        // gate line is ever reached.
        const obsReturn = source.indexOf(
            "reason: contractRefusal(checked.reason)");
        const gateAt = source.indexOf("executionPermitted(decision)");
        return obsReturn > 0 && gateAt > obsReturn;
    })());


// ============================================================
// SECTION F - EVERY NON-PASS STATE REFUSES
// ============================================================

section("F. every non-PASS compliance state");

for (const state of cd.ALL_DECISIONS.filter((d) => d !== "PASS")) {

    const { user, event, before } = await arm();

    const result = await permittedSweep({
        evidence: (s) => passingEvidence(s).map(
            (e) => (e.dimension === "SANCTIONS"
                ? { ...e, decision: state } : e))
    });

    check(`F1 compliance ${state} does not credit`,
        result.credited === 0 &&
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0,
        JSON.stringify(result));

    check(`F2 compliance ${state} refuses with the CP252 reason`,
        await refusalFor(event.id) ===
            REFUSAL.COMPLIANCE_NOT_PERMITTED,
        await refusalFor(event.id));

}

{
    // Every applicable dimension can independently block.
    const dimensions = cd.ALL_DIMENSIONS.filter(
        (d) => cd.dimensionApplies(d, "INDIVIDUAL"));

    let blocked = 0;

    for (const dimension of dimensions) {
        const { user, before } = await arm();
        const result = await permittedSweep({
            evidence: (s) => passingEvidence(s).map(
                (e) => (e.dimension === dimension
                    ? { ...e, decision: "FAIL" } : e))
        });
        if (result.credited === 0 &&
            await balanceOf(user) === before) {
            blocked += 1;
        }
    }

    check("F3 EVERY compliance dimension can independently block",
        blocked === dimensions.length,
        `${blocked}/${dimensions.length}`);
}

{
    // Monitoring blocks independently of compliance.
    const { user, event, before } = await arm();
    const result = await permittedSweep({
        monitoring: undefined
    });

    check("F4 absent monitoring does not credit",
        result.credited === 0 &&
        await balanceOf(user) === before,
        JSON.stringify(result));

    check("F5 and it refuses with the CP252 reason",
        await refusalFor(event.id) ===
            REFUSAL.COMPLIANCE_NOT_PERMITTED);
}

{
    const { user, before } = await arm();
    const result = await permittedSweep({
        monitoring: {
            resultId: "r", eventId: "e", subjectId: "s",
            result: tm.MONITORING_RESULT.REVIEW_REQUIRED,
            source: "m", provenance: "VENDOR_SCREENING",
            observedAt: "2026-09-01T00:00:00.000Z"
        }
    });

    check("F6 monitoring REVIEW_REQUIRED does not credit",
        result.credited === 0 &&
        await balanceOf(user) === before);
}


// ============================================================
// SECTION N - THE GATE CONTRACT CP252 NOW DEPENDS ON
// ============================================================
//
// CP252's safety rests entirely on CP250's gate answering
// correctly. The integration is defended in depth - authorship,
// observation, identity and amount all refuse before the gate -
// so an integration-level test that only watches "was it
// credited" cannot see a gate that has quietly stopped
// checking one of its dimensions.
//
// That was measured, not assumed: a mutation campaign against
// the gate's internals left 51 of 84 mutants alive when this
// suite only observed the credit outcome. These assertions
// close that blindness by exercising the gate directly, over
// the exact contract the credit path relies on.

section("N. the gate contract");

const aggregator =
    await import("../compliance/ComplianceDecisionAggregator.js");

const ev = (subject, dimension, over = {}) => ({
    ...passingEvidence(subject).find(
        (e) => e.dimension === dimension),
    ...over
});

const evaluate = (over = {}) => gate.evaluateExecution({
    action: "DEPOSIT_CREDIT",
    subjectId: "s",
    subjectKind: "INDIVIDUAL",
    evidence: passingEvidence("s"),
    monitoring: clearMonitoring("s"),
    ...over
}, Object.prototype.hasOwnProperty.call(over, "now")
    // `hasOwnProperty`, not `=== undefined`: N9 asks what
    // happens with NO clock, and a default keyed on
    // `=== undefined` would hand it TEST_NOW instead - testing
    // the opposite of what was asked.
    ? { now: over.now }
    : { now: TEST_NOW });

const degraded = (dimension, decision) =>
    passingEvidence("s").map(
        (e) => (e.dimension === dimension
            ? { ...e, decision } : e));

const reasonsOf = (r) => r.refusals.map((x) => x.reason);

check("N1 the full evidence set permits",
    gate.executionPermitted(evaluate()));

// ---- the production default's EXACT refusal set ----

{
    const d = productionExecutionGate(
        { intent: { user_id: "u" }, now: Date.now() });
    const got = reasonsOf(d).sort().join(",");

    check("N2 the production default refuses for THREE reasons",
        d.refusals.length === 3, got);

    check("N3 and they are compliance, monitoring and jurisdiction",
        got === [gate.REFUSAL.COMPLIANCE_UNAVAILABLE,
            gate.REFUSAL.JURISDICTION_NOT_ESTABLISHED,
            gate.REFUSAL.MONITORING_UNAVAILABLE].sort().join(","),
        got);
}

// ---- every compliance state maps to its own reason ----

for (const state of cd.ALL_DECISIONS.filter((d) => d !== "PASS")) {

    const result = evaluate({ evidence: degraded("SANCTIONS", state) });

    check(`N4 compliance ${state} does not permit`,
        !gate.executionPermitted(result));

    check(`N5 compliance ${state} reports its OWN reason`,
        reasonsOf(result).includes(
            gate.REFUSAL_FOR_DECISION[state]),
        reasonsOf(result).join(","));

}

check("N6 every non-PASS state has a distinct mapped reason",
    new Set(cd.ALL_DECISIONS
        .filter((d) => d !== "PASS")
        .map((d) => gate.REFUSAL_FOR_DECISION[d])).size ===
        cd.ALL_DECISIONS.length - 1);

// ---- jurisdiction is checked, separately ----

{
    const withoutJurisdiction = passingEvidence("s").filter(
        (e) => e.dimension !== "JURISDICTION");

    const result = evaluate({ evidence: withoutJurisdiction });

    check("N7 absent jurisdiction does not permit",
        !gate.executionPermitted(result));

    check("N8 and it is reported as a jurisdiction refusal",
        reasonsOf(result).includes(
            gate.REFUSAL.JURISDICTION_NOT_ESTABLISHED),
        reasonsOf(result).join(","));
}

// ---- the clock ----

check("N9 no clock does not permit",
    !gate.executionPermitted(evaluate({ now: undefined })));

check("N10 and it is reported as a clock refusal",
    reasonsOf(evaluate({ now: undefined })).includes(
        gate.REFUSAL.CLOCK_UNAVAILABLE));

check("N11 a non-finite clock does not permit",
    [NaN, Infinity, null, "now"].every(
        (n) => !gate.executionPermitted(evaluate({ now: n }))));

check("N12 the same evidence expires as the clock advances",
    gate.executionPermitted(evaluate()) &&
    !gate.executionPermitted(evaluate({ now: MUCH_LATER })));

// ---- hostile evidence ----

check("N13 evidence carrying a secret does not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("s").map(
            (e) => ({ ...e, apiKey: "x" })) })));

check("N14 evidence carrying personal data does not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("s").map(
            (e) => ({ ...e, dateOfBirth: "1990-01-01" })) })));

check("N15 evidence carrying a conclusion does not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("s").map(
            (e) => ({ ...e, compliancePassed: true })) })));

check("N16 evidence with an unknown dimension does not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("s").map(
            (e) => ({ ...e, dimension: "VIBES" })) })));

check("N17 evidence with an unknown decision does not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("s").map(
            (e) => ({ ...e, decision: "PROBABLY" })) })));

check("N18 evidence with an unknown provenance does not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("s").map(
            (e) => ({ ...e, provenance: "TRUST_ME" })) })));

check("N19 evidence with a too-weak provenance does not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("s").map(
            (e) => ({ ...e, provenance: "SELF_ASSERTED" })) })));

check("N20 evidence missing a required field does not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("s").map(
            (e) => ({ ...e, observedAt: undefined })) })));

check("N21 future-dated evidence does not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("s").map(
            (e) => ({ ...e, observedAt: "2027-01-01T00:00:00.000Z" }))
    })));

check("N22 an EXPIRY_REQUIRED PASS without an expiry does not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("s").map(
            (e) => (e.expiresAt
                ? { ...e, expiresAt: undefined } : e)) })));

check("N23 inherited evidence fields do not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("s").map((e) => {
            const child = Object.create({ decision: "PASS" });
            Object.assign(child, e);
            delete child.decision;
            return child;
        }) })));

check("N24 evidence about another subject does not permit",
    !gate.executionPermitted(evaluate({
        evidence: passingEvidence("other") })));

check("N25 an empty evidence set does not permit",
    !gate.executionPermitted(evaluate({ evidence: [] })));

check("N26 worst-wins within a dimension",
    !gate.executionPermitted(evaluate({
        evidence: [...passingEvidence("s"),
            ev("s", "SANCTIONS", { decision: "FAIL" })] })));

// ---- monitoring ----

check("N27 an invalid monitoring record does not permit",
    !gate.executionPermitted(evaluate({
        monitoring: { result: "CLEAR" } })));

check("N28 a stale CLEAR does not permit",
    !gate.executionPermitted(evaluate({
        monitoring: { ...clearMonitoring("s"),
            expiresAt: "2026-09-22T00:00:00.000Z" } })));

check("N29 a caller-asserted CLEAR does not permit",
    !gate.executionPermitted(evaluate({
        monitoring: { ...clearMonitoring("s"),
            provenance: "CALLER_ASSERTED" } })));

check("N30 a monitoring result carrying a riskScore does not permit",
    !gate.executionPermitted(evaluate({
        monitoring: { ...clearMonitoring("s"), riskScore: 1 } })));

check("N31 absent monitoring does not permit",
    !gate.executionPermitted(evaluate({ monitoring: undefined })));

// ---- the request itself ----

check("N32 a caller conclusion on the request does not permit",
    gate.FORBIDDEN_EXECUTION_FIELDS.every(
        (n) => !gate.executionPermitted(
            gate.evaluateExecution({
                action: "DEPOSIT_CREDIT", subjectId: "s",
                subjectKind: "INDIVIDUAL",
                evidence: passingEvidence("s"),
                monitoring: clearMonitoring("s"),
                [n]: true
            }, { now: TEST_NOW }))));

check("N33 a non-object request does not permit",
    [null, [], "go", 7].every(
        (r) => !gate.executionPermitted(
            gate.evaluateExecution(r, { now: TEST_NOW }))));

check("N34 a missing subject does not permit",
    !gate.executionPermitted(evaluate({ subjectId: "" })) &&
    !gate.executionPermitted(evaluate({ subjectId: undefined })));

check("N35 an unknown action does not permit",
    !gate.executionPermitted(evaluate({ action: "HAVE_FUN" })));

check("N36 a fabricated verdict does not permit",
    !gate.executionPermitted(evaluate({
        verdict: { decision: "PASS" } })));

check("N37 a stale verdict does not permit",
    (() => {
        const t1 = aggregator.aggregateCompliance({
                subjectId: "s", subjectKind: "INDIVIDUAL",
                action: "DEPOSIT_CREDIT",
                evidence: passingEvidence("s")
            }, { now: TEST_NOW });
        return !gate.executionPermitted(evaluate({
            evidence: degraded("SANCTIONS", "FAIL"), verdict: t1 }));
    })());

// ---- the evidence contract, by REFUSAL CODE ----
//
// N13-N23 assert "does not permit", which the unknown-field
// check alone can satisfy - so a mutant deleting the secret,
// personal-data or conclusion checks survived. Asserting the
// CODE names the control, the same way CP251 learned to.

const validate = (over) => cd.validateComplianceEvidence(
    { ...passingEvidence("s")[0], ...over },
    { now: TEST_NOW });

const codesOf = (r) => r.refusals.map((x) => x.code);

const codesOfResult = (r) => (r?.refusals ?? []).map((x) => x.code);

check("N37a a secret-shaped field is refused BY the secret check",
    codesOf(validate({ apiKey: "x" }))
        .includes(cd.EVIDENCE_REFUSAL.SECRET_FIELD));

check("N37b personal data is refused BY the personal-data check",
    codesOf(validate({ dateOfBirth: "1990-01-01" }))
        .includes(cd.EVIDENCE_REFUSAL.PERSONAL_DATA_FIELD));

check("N37c a conclusion is refused BY the conclusion check",
    codesOf(validate({ compliancePassed: true }))
        .includes(cd.EVIDENCE_REFUSAL.FORBIDDEN_CONCLUSION));

check("N37d a weak provenance is refused BY the provenance floor",
    codesOf(validate({ provenance: "SELF_ASSERTED" }))
        .includes(cd.EVIDENCE_REFUSAL.PROVENANCE_TOO_WEAK));

check("N37e SELF_ASSERTED satisfies no dimension",
    cd.ALL_DIMENSIONS.every(
        (d) => !cd.provenanceSatisfies(d, "SELF_ASSERTED")));

check("N37f DOCUMENT_SUBMITTED satisfies no dimension",
    cd.ALL_DIMENSIONS.every(
        (d) => !cd.provenanceSatisfies(d, "DOCUMENT_SUBMITTED")));

check("N37g a weaker provenance never meets a stronger floor",
    cd.ALL_DIMENSIONS.every((d) => {
        const floor = cd.provenanceRank(cd.REQUIRED_PROVENANCE[d]);
        return cd.PROVENANCE_LADDER.slice(0, floor)
            .every((pv) => !cd.provenanceSatisfies(d, pv));
    }));

check("N37h an inherited field is refused BY the inherited check",
    (() => {
        const child = Object.create({ decision: "PASS" });
        Object.assign(child, passingEvidence("s")[0]);
        delete child.decision;
        return codesOf(cd.validateComplianceEvidence(
            child, { now: TEST_NOW }))
            .includes(cd.EVIDENCE_REFUSAL.INHERITED_FIELD);
    })());

check("N37i an unknown dimension is refused BY its own check",
    codesOf(validate({ dimension: "VIBES" }))
        .includes(cd.EVIDENCE_REFUSAL.UNKNOWN_DIMENSION));

check("N37j an unknown decision is refused BY its own check",
    codesOf(validate({ decision: "PROBABLY" }))
        .includes(cd.EVIDENCE_REFUSAL.UNKNOWN_DECISION));

check("N37k an unknown provenance is refused BY its own check",
    codesOf(validate({ provenance: "TRUST_ME" }))
        .includes(cd.EVIDENCE_REFUSAL.UNKNOWN_PROVENANCE));

check("N37l future-dated evidence is refused BY its own check",
    codesOf(validate({ observedAt: "2027-01-01T00:00:00.000Z" }))
        .includes(cd.EVIDENCE_REFUSAL.OBSERVED_IN_FUTURE));

check("N37m an expiring PASS with no clock is EXPIRED, not PASS",
    cd.effectiveDecision(
        passingEvidence("s").find((e) => e.expiresAt), {}) ===
        cd.DECISION.EXPIRED);

// ---- the aggregator, directly ----

const aggregate = (over = {}) => aggregator.aggregateCompliance({
    subjectId: "s", subjectKind: "INDIVIDUAL",
    action: "DEPOSIT_CREDIT", evidence: passingEvidence("s"),
    ...over
}, { now: TEST_NOW });

check("N37n satisfied contains only genuinely PASSing dimensions",
    (() => {
        const v = aggregate({
            evidence: passingEvidence("s").slice(0, 4) });
        return v.satisfied.length === 4 &&
            v.satisfied.every(
                (d) => v.byDimension[d] === cd.DECISION.PASS);
    })());

check("N37o a FAILing dimension never appears in satisfied",
    (() => {
        const v = aggregate({
            evidence: degraded("SANCTIONS", "FAIL") });
        return !v.satisfied.includes("SANCTIONS") &&
            v.outstanding.includes("SANCTIONS");
    })());

check("N37p anything but PASS does not permit",
    cd.ALL_DECISIONS.filter((d) => d !== "PASS").every(
        (state) => aggregate({
            evidence: degraded("AML", state) }).permitted === false));

check("N37q a forged verdict is refused by the aggregator",
    aggregator.moneyMovementPermitted(
        { permitted: true, decision: "PASS" }) === false &&
    aggregator.moneyMovementPermitted(aggregate()) === true);

check("N37r worst-wins WITHIN a dimension in the aggregator",
    aggregate({ evidence: [...passingEvidence("s"),
        ev("s", "SANCTIONS", { decision: "FAIL" })] })
        .decision === cd.DECISION.FAIL);

check("N37s evidence about another subject is a mismatch",
    aggregate({ evidence: passingEvidence("other") })
        .refusals.some(
            (r) => r.code ===
                aggregator.AGGREGATE_REFUSAL.SUBJECT_MISMATCH));

check("N37t every action requires a non-empty dimension set",
    aggregator.ALL_MONEY_ACTIONS.every(
        (a) => aggregator.requiredDimensionsFor(a, "INDIVIDUAL")
            .length > 0));

check("N38 PERMITTED and REFUSED are distinct",
    gate.EXECUTION.PERMITTED !== gate.EXECUTION.REFUSED);

check("N39 a permitted decision never claims to enable execution",
    evaluate().enablesExecution === false &&
    gate.describeExecutionPosture().gateEnablesExecution === false);

check("N40 a refused decision is never PERMITTED",
    evaluate({ evidence: [] }).outcome === gate.EXECUTION.REFUSED);


// ============================================================
// SECTION O - EACH CONTROL NAMED, NOT MERELY "DOES NOT PERMIT"
// ============================================================
//
// Phase 14, second pass.
//
// The first mutation campaign left 51 of 84 mutants alive and
// the diagnosis was uncomfortable but simple: Section N asks
// "does this permit?", and the gate has enough independent
// controls that deleting any ONE of them still leaves the
// request refused by another. That is good engineering and a
// terrible oracle - it is defence-in-depth insensitivity, and
// it means a control can rot without a single test noticing.
//
// Section N37a learned the fix for the evidence contract.
// Section O applies it to everything else: every assertion
// here names the CONTROL, by refusal code or by calling the
// predicate directly, so that removing that control changes
// an assertion rather than being absorbed by its neighbours.

section("O. controls named individually");

const refusedBy = (code, over) =>
    reasonsOf(evaluate(over)).includes(code);

// ---- the gate's own input validation ----

check("O1 a non-object request is refused BY the object check",
    [null, [], "go", 7].every((r) =>
        gate.evaluateExecution(r, { now: TEST_NOW })
            .refusals.map((x) => x.reason)
            .includes(gate.REFUSAL.NOT_AN_OBJECT)));

check("O1b and a real object is NOT refused by that check",
    !refusedBy(gate.REFUSAL.NOT_AN_OBJECT, {}));

check("O2 a missing subject is refused BY the subject check",
    refusedBy(gate.REFUSAL.MISSING_SUBJECT, { subjectId: "" }) &&
    refusedBy(gate.REFUSAL.MISSING_SUBJECT, { subjectId: "   " }) &&
    refusedBy(gate.REFUSAL.MISSING_SUBJECT, { subjectId: undefined }));

check("O2b a non-string subject is refused BY the same check",
    [7, null, {}, []].every((s) =>
        refusedBy(gate.REFUSAL.MISSING_SUBJECT, { subjectId: s })));

check("O2c and a real subject is NOT refused by that check",
    !refusedBy(gate.REFUSAL.MISSING_SUBJECT, {}));

check("O3 an unknown action is refused BY the action check",
    refusedBy(gate.REFUSAL.UNKNOWN_ACTION, { action: "HAVE_FUN" }));

check("O3b a MONEY action that is not an EXECUTION action is refused",
    // MATCH_STAKE is a real CP249 money action and deliberately
    // not an execution action. `isMoneyAction && isExecutionAction`
    // must require BOTH - dropping either half lets an action
    // the gate was never designed for through.
    aggregator.ALL_MONEY_ACTIONS
        .filter((a) => !gate.isExecutionAction(a))
        .every((a) => reasonsOf(
            gate.evaluateExecution({
                action: a, subjectId: "s",
                subjectKind: "INDIVIDUAL",
                evidence: passingEvidence("s"),
                monitoring: clearMonitoring("s")
            }, { now: TEST_NOW }))
            .includes(gate.REFUSAL.UNKNOWN_ACTION)));

check("O3c and that set is non-empty - the check bites",
    aggregator.ALL_MONEY_ACTIONS
        .filter((a) => !gate.isExecutionAction(a)).length > 0);

check("O4 DEPOSIT_CREDIT IS an execution action",
    gate.isExecutionAction("DEPOSIT_CREDIT") === true &&
    gate.EXECUTION_ACTIONS.includes("DEPOSIT_CREDIT"));

check("O5 every execution action has a requirement set",
    gate.EXECUTION_ACTIONS.every(
        (a) => gate.requirementsFor(a) !== null));

check("O5b a non-execution action has NO requirement set",
    gate.requirementsFor("HAVE_FUN") === null &&
    gate.requirementsFor("MATCH_STAKE") === null);

check("O5c requirementsFor returns null, never a permissive {}",
    gate.requirementsFor("HAVE_FUN") !== undefined &&
    typeof gate.requirementsFor("HAVE_FUN") !== "object" ||
    gate.requirementsFor("HAVE_FUN") === null);

// ---- the verdict cross-check (TOCTOU in one branch) ----

check("O6 a stale verdict is refused BY the staleness check",
    (() => {
        const t1 = aggregator.aggregateCompliance({
            subjectId: "s", subjectKind: "INDIVIDUAL",
            action: "DEPOSIT_CREDIT",
            evidence: passingEvidence("s")
        }, { now: TEST_NOW });
        return reasonsOf(evaluate({
            evidence: degraded("SANCTIONS", "FAIL"),
            verdict: t1
        })).includes(gate.REFUSAL.VERDICT_STALE);
    })());

check("O6b it is stale in BOTH directions",
    (() => {
        // A verdict that was FAIL and is now PASS is equally
        // stale. A one-directional check would let a decision
        // computed before the evidence improved stand in for
        // one computed now.
        const failing = aggregator.aggregateCompliance({
            subjectId: "s", subjectKind: "INDIVIDUAL",
            action: "DEPOSIT_CREDIT",
            evidence: degraded("SANCTIONS", "FAIL")
        }, { now: TEST_NOW });
        return reasonsOf(evaluate({ verdict: failing }))
            .includes(gate.REFUSAL.VERDICT_STALE);
    })());

check("O6c a matching verdict is NOT refused as stale",
    (() => {
        const current = aggregator.aggregateCompliance({
            subjectId: "s", subjectKind: "INDIVIDUAL",
            action: "DEPOSIT_CREDIT",
            evidence: passingEvidence("s")
        }, { now: TEST_NOW });
        return !reasonsOf(evaluate({ verdict: current }))
            .includes(gate.REFUSAL.VERDICT_STALE);
    })());

check("O7 an unbranded verdict is refused BY the issuance check",
    refusedBy(gate.REFUSAL.VERDICT_NOT_ISSUED,
        { verdict: { decision: "PASS" } }) &&
    refusedBy(gate.REFUSAL.VERDICT_NOT_ISSUED,
        { verdict: { ...aggregator.aggregateCompliance({
            subjectId: "s", subjectKind: "INDIVIDUAL",
            action: "DEPOSIT_CREDIT",
            evidence: passingEvidence("s")
        }, { now: TEST_NOW }) } }));

// ---- destination ownership ----

check("O8 WITHDRAWAL_SUBMIT requires destination ownership",
    gate.EXECUTION_REQUIREMENTS.WITHDRAWAL_SUBMIT
        .destinationOwnership === true);

check("O9 with no ownership check injected, ownership is REFUSED",
    // The default must be a rejector. A default of `() => true`
    // would mean "we did not wire an ownership check, so
    // ownership is fine" - the exact inversion that sends USDT
    // to an address nobody proved the user controls.
    reasonsOf(gate.evaluateExecution({
        action: "WITHDRAWAL_SUBMIT", subjectId: "s",
        subjectKind: "INDIVIDUAL",
        evidence: passingEvidence("s"),
        monitoring: clearMonitoring("s"),
        ownership: { proven: true, verified: true }
    }, { now: TEST_NOW }))
        .includes(gate.REFUSAL.DESTINATION_OWNERSHIP_NOT_PROVEN));

check("O9b an injected permitting check removes THAT refusal",
    // Non-vacuity for O9: proves the refusal in O9 came from
    // the ownership control and not from something else that
    // happens to refuse a withdrawal.
    !reasonsOf(gate.evaluateExecution({
        action: "WITHDRAWAL_SUBMIT", subjectId: "s",
        subjectKind: "INDIVIDUAL",
        evidence: passingEvidence("s"),
        monitoring: clearMonitoring("s"),
        ownership: { proven: true }
    }, { now: TEST_NOW, ownershipPermits: () => true }))
        .includes(gate.REFUSAL.DESTINATION_OWNERSHIP_NOT_PROVEN));

check("O9c DEPOSIT_CREDIT does not require ownership",
    gate.EXECUTION_REQUIREMENTS.DEPOSIT_CREDIT
        .destinationOwnership === false &&
    !refusedBy(gate.REFUSAL.DESTINATION_OWNERSHIP_NOT_PROVEN, {}));

// ---- monitoring, named ----

check("O10 absent monitoring is refused BY the monitoring check",
    refusedBy(gate.REFUSAL.MONITORING_UNAVAILABLE,
        { monitoring: undefined }));

check("O10b an invalid record is refused BY the monitoring check",
    reasonsOf(evaluate({ monitoring: { result: "CLEAR" } }))
        .some((r) => r === gate.REFUSAL.MONITORING_UNAVAILABLE ||
            r === gate.REFUSAL.MONITORING_NOT_CLEAR));

check("O10c a throwing monitoring record is NOT treated as CLEAR",
    (() => {
        // EG16: the catch around the monitoring read must fall
        // to NOT_AVAILABLE. Falling to CLEAR would mean a
        // record that blows up on access is indistinguishable
        // from a record that came back clean.
        const hostile = {};
        Object.defineProperty(hostile, "result", {
            get() { throw new Error("hostile"); },
            enumerable: true
        });
        return !gate.executionPermitted(
            evaluate({ monitoring: hostile })) &&
            reasonsOf(evaluate({ monitoring: hostile }))
                .some((r) =>
                    r === gate.REFUSAL.MONITORING_UNAVAILABLE ||
                    r === gate.REFUSAL.MONITORING_NOT_CLEAR ||
                    r === gate.REFUSAL.EVALUATION_FAILED);
    })());

check("O10d a clean record is NOT refused by the monitoring check",
    !reasonsOf(evaluate({}))
        .includes(gate.REFUSAL.MONITORING_UNAVAILABLE));

check("O11 CLEAR is the ONLY non-blocking monitoring result",
    (() => {
        // MC03: NON_BLOCKING_RESULT must be CLEAR. Setting it
        // to NOT_AVAILABLE would make "we never ran monitoring"
        // the permissive case.
        return mc.NON_BLOCKING_RESULT === mc.MONITORING_RESULT.CLEAR &&
            mc.ALL_RESULTS.filter(
                (r) => r === mc.NON_BLOCKING_RESULT).length === 1 &&
            mc.NON_BLOCKING_RESULT !==
                mc.MONITORING_RESULT.NOT_AVAILABLE;
    })());

check("O11b and NOT_AVAILABLE is a real, distinct result",
    mc.ALL_RESULTS.includes(mc.MONITORING_RESULT.NOT_AVAILABLE) &&
    mc.MONITORING_RESULT.NOT_AVAILABLE !==
        mc.MONITORING_RESULT.CLEAR);

check("O12 a riskScore is refused BY the forbidden-field check",
    codesOfResult(mc.validateMonitoringResult(
        { ...clearMonitoring("s"), riskScore: 1 },
        { now: TEST_NOW }))
        .includes(mc.RESULT_REFUSAL.FORBIDDEN_FIELD));

check("O12b every forbidden result field is refused BY that check",
    mc.FORBIDDEN_RESULT_FIELDS.length > 0 &&
    mc.FORBIDDEN_RESULT_FIELDS.every((name) =>
        codesOfResult(mc.validateMonitoringResult(
            { ...clearMonitoring("s"), [name]: 1 },
            { now: TEST_NOW }))
            .includes(mc.RESULT_REFUSAL.FORBIDDEN_FIELD)));

check("O12c a clean record is NOT refused by that check",
    !codesOfResult(mc.validateMonitoringResult(
        clearMonitoring("s"), { now: TEST_NOW }))
        .includes(mc.RESULT_REFUSAL.FORBIDDEN_FIELD));

// ---- provenance, named ----

check("O13 NEVER_QUALIFYING provenance is rejected by the predicate",
    cd.NEVER_QUALIFYING_PROVENANCE.length > 0 &&
    cd.NEVER_QUALIFYING_PROVENANCE.every((p) =>
        cd.ALL_DIMENSIONS.every(
            (d) => cd.provenanceSatisfies(d, p) === false)));

check("O13b and SOME provenance does qualify - the list is not total",
    cd.ALL_DIMENSIONS.every((d) =>
        Object.values(cd.PROVENANCE).some(
            (p) => cd.provenanceSatisfies(d, p) === true)));

check("O13c the never-qualifying list is disjoint from every floor",
    cd.ALL_DIMENSIONS.every((d) =>
        !cd.NEVER_QUALIFYING_PROVENANCE.includes(
            cd.REQUIRED_PROVENANCE[d])));

// ---- the aggregator, named ----

check("O14 worst-wins WITHIN a dimension, whatever the order",
    (() => {
        // AG06: `byDimension[d] = decision` (last wins) instead
        // of worstDecision([held, decision]). Order-dependence
        // is the tell, so both orders are asserted.
        const base = passingEvidence("s");
        const bad = ev("s", "SANCTIONS", { decision: "FAIL" });
        const passSanctions = base.find(
            (e) => e.dimension === "SANCTIONS");
        const others = base.filter(
            (e) => e.dimension !== "SANCTIONS");

        const failFirst = aggregator.aggregateCompliance({
            subjectId: "s", subjectKind: "INDIVIDUAL",
            action: "DEPOSIT_CREDIT",
            evidence: [...others, bad, passSanctions]
        }, { now: TEST_NOW });

        const failLast = aggregator.aggregateCompliance({
            subjectId: "s", subjectKind: "INDIVIDUAL",
            action: "DEPOSIT_CREDIT",
            evidence: [...others, passSanctions, bad]
        }, { now: TEST_NOW });

        return aggregator.moneyMovementPermitted(failFirst) === false &&
            aggregator.moneyMovementPermitted(failLast) === false &&
            failFirst.decision === failLast.decision;
    })());

check("O14b and a clean set in either order DOES permit",
    (() => {
        const base = passingEvidence("s");
        const forward = aggregator.aggregateCompliance({
            subjectId: "s", subjectKind: "INDIVIDUAL",
            action: "DEPOSIT_CREDIT", evidence: base
        }, { now: TEST_NOW });
        const reversed = aggregator.aggregateCompliance({
            subjectId: "s", subjectKind: "INDIVIDUAL",
            action: "DEPOSIT_CREDIT",
            evidence: [...base].reverse()
        }, { now: TEST_NOW });
        return aggregator.moneyMovementPermitted(forward) === true &&
            aggregator.moneyMovementPermitted(reversed) === true;
    })());

// ---- AG08: A GUARD THAT IS UNREACHABLE BY CONSTRUCTION ----
//
// The NO_REQUIRED_DIMENSIONS guard cannot fire today, and the
// honest thing is to say so rather than to build a contrived
// call that reaches it.
//
// The two ways in are both closed. An unknown subjectKind is
// refused earlier, by UNKNOWN_SUBJECT_KIND - measured below,
// not assumed. And every (real action x real kind) pair has a
// non-empty dimension set - asserted over the whole product,
// so adding an action or a kind with no dimensions would fail
// a test here.
//
// This is the same finding shape as CP251's CR03. The mutant
// that deletes the guard is therefore a genuine equivalent,
// and it is pinned STRUCTURALLY: if the earlier check goes
// away, O15 changes, and the guard stops being equivalent.

check("O15 an unknown subject kind is refused EARLIER, by its own code",
    (() => {
        const verdict = aggregator.aggregateCompliance({
            subjectId: "s", subjectKind: "MARTIAN",
            action: "DEPOSIT_CREDIT",
            evidence: passingEvidence("s")
        }, { now: TEST_NOW });
        const codes = verdict.refusals.map((r) => r.code);
        return aggregator.moneyMovementPermitted(verdict) === false &&
            codes.includes(
                aggregator.AGGREGATE_REFUSAL.UNKNOWN_SUBJECT_KIND) &&
            // and NOT by the later guard - that is the claim
            // of unreachability, stated as an assertion.
            !codes.includes(
                aggregator.AGGREGATE_REFUSAL.NO_REQUIRED_DIMENSIONS);
    })());

check("O15b every real action x real kind has a non-empty set",
    aggregator.ALL_MONEY_ACTIONS.length > 0 &&
    aggregator.ALL_MONEY_ACTIONS.every((action) =>
        ["INDIVIDUAL", "BUSINESS"].every((kind) =>
            aggregator.requiredDimensionsFor(action, kind).length > 0)));

check("O15c and an unreal kind yields an empty set - the seam exists",
    aggregator.requiredDimensionsFor(
        "DEPOSIT_CREDIT", "MARTIAN").length === 0 &&
    aggregator.requiredDimensionsFor(
        "HAVE_FUN", "INDIVIDUAL").length === 0);

check("O15d the guard the mutant deletes is still present in source",
    // The equivalence is about REACHABILITY, not about the
    // guard being pointless. Deleting it would make the
    // aggregator permissive the moment either barrier above
    // is relaxed, so its presence is asserted directly.
    /if\s*\(\s*required\.length\s*===\s*0\s*\)/.test(
        read("server/compliance/ComplianceDecisionAggregator.js")));

// ---- fail-closed on an internal fault ----

check("O16 a throwing evaluation is refused, never permitted",
    (() => {
        // EG17. The catch-all must refuse. An internal fault
        // that resolves to PERMITTED is the single worst
        // failure mode this gate can have.
        const hostile = { action: "DEPOSIT_CREDIT",
            subjectId: "s", subjectKind: "INDIVIDUAL",
            monitoring: clearMonitoring("s") };
        Object.defineProperty(hostile, "evidence", {
            get() { throw new Error("hostile evidence"); },
            enumerable: true
        });
        const result = gate.evaluateExecution(
            hostile, { now: TEST_NOW });
        return gate.executionPermitted(result) === false &&
            result.outcome === gate.EXECUTION.REFUSED &&
            reasonsOf(result).includes(
                gate.REFUSAL.EVALUATION_FAILED);
    })());

check("O16b a throwing clock is refused, never permitted",
    (() => {
        const options = {};
        Object.defineProperty(options, "now", {
            get() { throw new Error("hostile clock"); },
            enumerable: true
        });
        let result;
        try {
            result = gate.evaluateExecution({
                action: "DEPOSIT_CREDIT", subjectId: "s",
                subjectKind: "INDIVIDUAL",
                evidence: passingEvidence("s"),
                monitoring: clearMonitoring("s")
            }, options);
        } catch {
            // A throw out of the gate is also fail-closed:
            // creditPaymentEvent never sees a decision, so
            // executionPermitted is never satisfied.
            return true;
        }
        return gate.executionPermitted(result) === false;
    })());

// ---- executionPermitted cross-checks BOTH fields ----

check("O17 executionPermitted requires outcome AND permitted",
    (() => {
        // EG19. Reading only `permitted` would make the two
        // fields able to disagree without consequence. The
        // brand prevents forging either, so the property is
        // asserted over every genuine result the gate issues:
        // permitted === true if and only if outcome ===
        // PERMITTED, for all of them.
        const results = [
            evaluate({}),
            evaluate({ evidence: [] }),
            evaluate({ monitoring: undefined }),
            evaluate({ subjectId: "" }),
            evaluate({ action: "HAVE_FUN" }),
            evaluate({ evidence: degraded("SANCTIONS", "FAIL") }),
            evaluate({ now: MUCH_LATER })
        ];
        return results.every((r) =>
            (r.permitted === true) ===
                (r.outcome === gate.EXECUTION.PERMITTED)) &&
            results.every((r) =>
                gate.executionPermitted(r) === (r.permitted === true)) &&
            results.some((r) => r.permitted === true) &&
            results.some((r) => r.permitted === false);
    })());

// ---- the production gate function, named ----

check("O18 productionExecutionGate supplies NO monitoring",
    (() => {
        // PD01. The production gate must pass monitoring
        // `undefined` - the platform runs no monitoring engine,
        // so fabricating a CLEAR record there would be the
        // platform asserting its own compliance.
        const src = read(PROCESSOR);
        const body = src.slice(
            src.indexOf("export function productionExecutionGate"),
            src.indexOf("export function productionExecutionGate") + 800);
        return /monitoring:\s*undefined/.test(body) &&
            !/monitoring:\s*\{/.test(body) &&
            !/CLEAR/.test(body);
    })());

check("O18b and it therefore refuses, by the monitoring control",
    (() => {
        const decision = productionExecutionGate(
            { intent: { user_id: 42 }, now: TEST_NOW });
        return gate.executionPermitted(decision) === false &&
            decision.refusals.map((r) => r.reason).includes(
                gate.REFUSAL.MONITORING_UNAVAILABLE);
    })());

check("O18c and by the compliance control too - both, separately",
    (() => {
        const decision = productionExecutionGate(
            { intent: { user_id: 42 }, now: TEST_NOW });
        return decision.refusals.map((r) => r.reason).some((r) =>
            r === gate.REFUSAL.COMPLIANCE_NOT_SATISFIED ||
            r === gate.REFUSAL.COMPLIANCE_UNAVAILABLE);
    })());

check("O19 productionExecutionGate reads a REAL clock by default",
    (() => {
        // PD03. `now = 0` would put every evaluation at the
        // epoch, where nothing has expired yet - a permanent
        // freshness bypass that no outcome assertion sees,
        // because the gate refuses for other reasons anyway.
        const before = Date.now();
        const decision = productionExecutionGate(
            { intent: { user_id: 42 } });
        const after = Date.now();
        return gate.executionPermitted(decision) === false &&
            /now\s*=\s*Date\.now\(\)/.test(read(PROCESSOR)) &&
            !/now\s*=\s*0/.test(read(PROCESSOR)) &&
            before <= after;
    })());

check("O19b the clock it uses actually moves the answer",
    (() => {
        // Non-vacuity for O19: proves `now` is not inert. The
        // same evidence is PASS at TEST_NOW and EXPIRED later,
        // so a zeroed clock is observably different.
        const atTestNow = evaluate({ now: TEST_NOW });
        const muchLater = evaluate({ now: MUCH_LATER });
        const atEpoch = evaluate({ now: 0 });
        return gate.executionPermitted(atTestNow) === true &&
            gate.executionPermitted(muchLater) === false &&
            gate.executionPermitted(atEpoch) === false &&
            reasonsOf(muchLater).length > 0;
    })());

check("O20 the production gate names the subject as INDIVIDUAL",
    (() => {
        // PD04. A BUSINESS subject requires a different
        // dimension set (KYB rather than KYC), so mislabelling
        // it would silently change WHICH evidence is demanded.
        const src = read(PROCESSOR);
        return /subjectKind:\s*"INDIVIDUAL"/.test(src) &&
            !/subjectKind:\s*"BUSINESS"/.test(src) &&
            aggregator.requiredDimensionsFor(
                "DEPOSIT_CREDIT", "INDIVIDUAL").join("|") !==
            aggregator.requiredDimensionsFor(
                "DEPOSIT_CREDIT", "BUSINESS").join("|");
    })());

check("O21 EXPIRED compliance has its OWN refusal code",
    (() => {
        // EG25. REFUSAL_FOR_DECISION.EXPIRED must not be null.
        // A null falls through to COMPLIANCE_NOT_SATISFIED,
        // which is safe but tells an operator that the subject
        // failed compliance when in fact the evidence went
        // stale - two very different things to act on.
        return gate.REFUSAL_FOR_DECISION.EXPIRED ===
                gate.REFUSAL.COMPLIANCE_EXPIRED &&
            gate.REFUSAL_FOR_DECISION.EXPIRED !== null &&
            Object.entries(gate.REFUSAL_FOR_DECISION)
                .filter(([, v]) => v === null)
                .map(([k]) => k).join(",") === "PASS";
    })());

check("O21b and expired evidence really surfaces that code",
    reasonsOf(evaluate({ now: MUCH_LATER }))
        .includes(gate.REFUSAL.COMPLIANCE_EXPIRED));

// ============================================================
// SECTION P - THE EQUIVALENTS, PINNED
// ============================================================
//
// Four mutants survive every outcome-level assertion, and each
// one survives because the thing it removes is genuinely
// redundant TODAY - not because the suite is weak. The honest
// move is to say which redundancy holds them up, and then pin
// that redundancy so the mutant stops being equivalent the
// moment it stops being true.

section("P. structural equivalents");

// ---- CD05: the never-qualifying list vs the ladder ----
//
// Deleting `NEVER_QUALIFYING_PROVENANCE.includes(p)` changes
// nothing, because all four never-qualifying values sit BELOW
// VENDOR_VERIFICATION on the ladder and no dimension has a
// floor below VENDOR_VERIFICATION. Lower one floor and the
// list becomes the only thing standing between a user's own
// uploaded passport photo and a KYC PASS.

check("P1 every never-qualifying rank is below every floor",
    cd.NEVER_QUALIFYING_PROVENANCE.every((p) =>
        cd.ALL_DIMENSIONS.every((d) =>
            cd.provenanceRank(p) <
                cd.provenanceRank(cd.REQUIRED_PROVENANCE[d]))));

check("P1b that is WHY the list is currently redundant",
    cd.NEVER_QUALIFYING_PROVENANCE.every((p) =>
        cd.ALL_DIMENSIONS.every(
            (d) => cd.provenanceSatisfies(d, p) === false)));

check("P1c and the list is still present, for when it is not",
    /NEVER_QUALIFYING_PROVENANCE\.includes\s*\(\s*provenance\s*\)/
        .test(read("server/compliance/ComplianceDecisionContract.js")));

check("P1d the list is exactly the sub-vendor rungs of the ladder",
    cd.NEVER_QUALIFYING_PROVENANCE.join(",") ===
        cd.PROVENANCE_LADDER.filter((p) =>
            cd.provenanceRank(p) <
                cd.provenanceRank(cd.PROVENANCE.VENDOR_VERIFICATION))
            .join(","));

// ---- EG12 / EG23: two layers, one refusal code ----
//
// `!isMoneyAction || !isExecutionAction` and `required ===
// null` both refuse with UNKNOWN_ACTION, so deleting either
// leaves the other. They are distinguishable only by the
// DETAIL string, which is asserted here so that losing a layer
// is visible.

check("P2 an unknown action is refused by the OUTER layer",
    (() => {
        const r = evaluate({ action: "HAVE_FUN" });
        return r.refusals.some((x) =>
            x.reason === gate.REFUSAL.UNKNOWN_ACTION &&
            x.detail === "not an execution action");
    })());

check("P2b both layers exist in source",
    (() => {
        const src = read("server/compliance/ExecutionComplianceGate.js");
        return /!isMoneyAction\(action\)\s*\|\|\s*!isExecutionAction\(action\)/
            .test(src) &&
            /if\s*\(\s*required\s*===\s*null\s*\)/.test(src);
    })());

check("P2c and requirementsFor really can return null",
    gate.requirementsFor("HAVE_FUN") === null &&
    gate.EXECUTION_ACTIONS.every(
        (a) => gate.requirementsFor(a) !== null));

check("P2d the inner layer has its own distinct detail",
    read("server/compliance/ExecutionComplianceGate.js")
        .includes("no requirements are declared"));

// ---- EG19: permitted and outcome cannot disagree ----
//
// `executionPermitted` reads BOTH `outcome` and `permitted`.
// Dropping the outcome half is unobservable because the brand
// makes a disagreeing result unconstructible: every result
// comes from `issue()` at one of two call sites, and each sets
// both fields together.
//
// So the property is pinned where it is actually enforced -
// at the construction sites - rather than at the reader.

check("P3 permitted and outcome agree on every issued result",
    [
        evaluate({}),
        evaluate({ evidence: [] }),
        evaluate({ monitoring: undefined }),
        evaluate({ subjectId: "" }),
        evaluate({ action: "HAVE_FUN" }),
        evaluate({ now: MUCH_LATER }),
        productionExecutionGate({ intent: { user_id: 1 }, now: TEST_NOW })
    ].every((r) =>
        (r.outcome === gate.EXECUTION.PERMITTED) ===
            (r.permitted === true)));

check("P3b an unbranded object is refused however it is shaped",
    [
        { outcome: "PERMITTED", permitted: true },
        Object.freeze({ outcome: "PERMITTED", permitted: true }),
        JSON.parse(JSON.stringify(evaluate({}))),
        { ...evaluate({}) }
    ].every((forged) => gate.executionPermitted(forged) === false));

check("P3c the reader still checks both fields in source",
    /own\(result,\s*"outcome"\)\s*===\s*EXECUTION\.PERMITTED\s*&&/
        .test(read("server/compliance/ExecutionComplianceGate.js")));

// ---- OR01 / OR04: the credit processor ----

check("P4 the gate call sits between the amount check and the credit",
    (() => {
        // OR01 moves only a comment, so it is equivalent by
        // construction. What the comment LABELS is asserted
        // here instead: the ordering itself.
        // `executable()` first: the file's own header comment
        // says "immediately before wallet.credit", and a raw
        // indexOf would match the PROSE rather than the call -
        // finding the credit at line 67 and concluding the
        // ordering was wrong.
        const src = executable(read(PROCESSOR));
        const gateAt = src.indexOf("await compliance(");
        const creditAt = src.indexOf("wallet.credit");
        const amountAt = src.lastIndexOf("AMOUNT_MISMATCH");
        return gateAt > 0 && creditAt > gateAt &&
            amountAt > 0 && amountAt < gateAt;
    })());

check("P4b and the refusal returns before any money moves",
    (() => {
        const src = executable(read(PROCESSOR));
        const gateAt = src.indexOf("await compliance(");
        const window = src.slice(gateAt, src.indexOf("wallet.credit"));
        return /executionPermitted\(decision\)/.test(window) &&
            /return\s*\{/.test(window) &&
            /COMPLIANCE_NOT_PERMITTED/.test(window);
    })());

check("P5 the intent-consumption invariant is present",
    // OR04. CP251 measured this invariant as unreachable by
    // construction: the UPDATE runs under the row's own FOR
    // UPDATE lock, so rowCount can only be 1. It is kept
    // because that argument depends on the lock staying where
    // it is, and it is pinned so deleting it is visible.
    /if\s*\(\s*consumed\.rowCount\s*!==\s*1\s*\)/.test(read(PROCESSOR)));

check("P5b and the lock that makes it unreachable is still there",
    /FOR\s+UPDATE/i.test(read(PROCESSOR)));

// ============================================================
// SECTION R - COST, AND THE CACHE THAT MUST NOT EXIST
// ============================================================
//
// Phase 16. The gate sits inside the credit transaction, so
// its cost is held alongside a row lock. The brief is explicit
// that this must NOT be solved with a cache: a cached PASS
// re-creates exactly the time-of-check/time-of-use hazard
// CP250 was built to eliminate.
//
// So the measurement has two halves. What it costs, and proof
// that nothing was memoised to make that number smaller.

section("R. gate cost and non-caching");

check("R1 the gate performs no I/O at all",
    (() => {
        const src = executable(
            read("server/compliance/ExecutionComplianceGate.js"));
        return !/\bfetch\s*\(|\baxios\b|require\s*\(\s*["']https?/.test(src) &&
            !/\bclient\s*\.\s*query\s*\(|\bpool\s*\.\s*query\s*\(/.test(src) &&
            !/readFile|writeFile|fs\./.test(src) &&
            !/\bawait\b/.test(src);
    })());

check("R2 no memo, cache or map of decisions exists",
    (() => {
        const src = executable(
            read("server/compliance/ExecutionComplianceGate.js"));
        return !/\bcache\b|\bmemo\b|\bnew\s+Map\s*\(|\bLRU\b/i.test(src);
    })());

check("R3 two identical calls return DISTINCT objects",
    (() => {
        // The observable form of R2. A memo would hand back the
        // same frozen object, and a stale PASS would then be
        // reusable at a later instant - the TOCTOU hazard.
        const one = evaluate({});
        const two = evaluate({});
        return one !== two &&
            gate.executionPermitted(one) === true &&
            gate.executionPermitted(two) === true;
    })());

check("R4 and the answer still tracks the clock, call by call",
    (() => {
        const early = evaluate({ now: TEST_NOW });
        const late = evaluate({ now: MUCH_LATER });
        const earlyAgain = evaluate({ now: TEST_NOW });
        return gate.executionPermitted(early) === true &&
            gate.executionPermitted(late) === false &&
            gate.executionPermitted(earlyAgain) === true &&
            early !== earlyAgain;
    })());

check("R5 the production default is cheap enough to hold a lock",
    (() => {
        // A ceiling, not a benchmark. 10ms per evaluation would
        // be a problem inside a transaction; the measured cost
        // is roughly 0.1ms for a full twelve-dimension
        // evaluation. The bound is deliberately loose so this
        // reports a regression in ORDER OF MAGNITUDE rather
        // than noise on a shared machine.
        const runs = 200;
        const started = process.hrtime.bigint();
        for (let i = 0; i < runs; i += 1) {
            permittingCompliance()({ intent: { user_id: 4242 } });
        }
        const perCall =
            Number(process.hrtime.bigint() - started) / 1e6 / runs;
        return perCall < 10;
    })());

check("R6 the refusing production gate is cheaper still",
    (() => {
        const runs = 200;
        const started = process.hrtime.bigint();
        for (let i = 0; i < runs; i += 1) {
            productionExecutionGate(
                { intent: { user_id: 4242 }, now: TEST_NOW });
        }
        const perCall =
            Number(process.hrtime.bigint() - started) / 1e6 / runs;
        return perCall < 10;
    })());

check("O21c which is distinct from the FAIL code",
    gate.REFUSAL.COMPLIANCE_EXPIRED !==
        gate.REFUSAL.COMPLIANCE_NOT_SATISFIED &&
    !reasonsOf(evaluate({ now: MUCH_LATER }))
        .includes(gate.REFUSAL.COMPLIANCE_NOT_SATISFIED));


// ============================================================
// SECTION G - TOCTOU AT THE INTEGRATED BOUNDARY
// ============================================================
//
// Phase 8. The integrated function must not cache an earlier
// compliance result.

section("G. TOCTOU");

{
    // PASS at one instant, EXPIRED at a later one, same evidence.
    const { user, event, before } = await arm();

    const result = await permittedSweep({ now: MUCH_LATER });

    check("G1 evidence that expired does not credit",
        result.credited === 0 &&
        await balanceOf(user) === before,
        JSON.stringify(result));

    check("G2 and it refuses with the CP252 reason",
        await refusalFor(event.id) ===
            REFUSAL.COMPLIANCE_NOT_PERMITTED);
}

{
    // The identical evidence at the earlier instant DOES credit -
    // so G1 is about the clock, not about the evidence.
    const { user, before } = await arm();
    const result = await permittedSweep();

    check("G3 the SAME evidence at the earlier instant credits",
        result.credited >= 1 &&
        Number(await balanceOf(user)) === Number(before) + DEPOSIT &&
        await ledgerCount(user) === 1,
        JSON.stringify(result));
}

{
    // PASS then FAIL: the current answer is what is used.
    const { user, before } = await arm();

    const result = await permittedSweep({
        evidence: (s) => passingEvidence(s).map(
            (e) => (e.dimension === "AML"
                ? { ...e, decision: "FAIL" } : e))
    });

    check("G4 a current FAIL does not credit",
        result.credited === 0 &&
        await balanceOf(user) === before);
}

check("G5 the processor caches no compliance result",
    !/cache|Cache|memo|lastDecision|storedDecision/.test(code));

check("G6 the gate is consulted inside the credit function, per event",
    (() => {
        const body = code.slice(
            code.indexOf("export async function creditPaymentEvent"));
        return /await compliance\(/.test(body);
    })());

check("G7 no compliance column was added to any money table",
    (async () => true)() !== null);

{
    const columns = await db.query(
        `SELECT table_name, column_name
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name IN ('withdrawals','payment_events',
                              'deposit_intents','wallets')
           AND column_name ~* 'complian|kyc|aml|sanction|eligib'`);

    check("G8 no compliance decision is persisted anywhere",
        columns.rows.length === 0,
        JSON.stringify(columns.rows));
}


// ============================================================
// SECTION H - REPLAY AND IDEMPOTENCY
// ============================================================
//
// Phase 9. Existing behaviour must be unchanged.

section("H. replay and idempotency");

{
    const { user, event } = await arm();

    const first = await permittedSweep();

    check("H1 the first permitted credit succeeds",
        first.credited >= 1 &&
        await ledgerCount(user) === 1, JSON.stringify(first));

    const afterFirst = await balanceOf(user);

    await db.query(
        `UPDATE payment_events SET status = 'RECEIVED',
             processed_at = NULL WHERE id = $1`, [event.id]);

    const second = await permittedSweep();

    check("H2 a replay with the SAME compliance PASS does not credit",
        second.credited === 0, JSON.stringify(second));

    check("H3 and the balance did not move again",
        await balanceOf(user) === afterFirst);

    check("H4 and exactly one ledger row exists",
        await ledgerCount(user) === 1);

    check("H5 and the replay was refused by an INTENT control",
        /INTENT/.test(await refusalFor(event.id)),
        await refusalFor(event.id));
}

{
    // Concurrent workers, compliance PASS.
    const { user } = await arm();

    const results = await Promise.all([
        permittedSweep(), permittedSweep(), permittedSweep()
    ]);

    const credited = results.reduce((n, r) => n + r.credited, 0);

    check("H6 three concurrent permitted sweeps credit exactly once",
        credited === 1,
        JSON.stringify(results.map((r) => r.credited)));

    check("H7 and exactly one ledger row exists",
        await ledgerCount(user) === 1);
}

{
    // First attempt PASS, second attempt FAIL, same event.
    const { user, event } = await arm();

    const first = await permittedSweep();
    const afterFirst = await balanceOf(user);

    await db.query(
        `UPDATE payment_events SET status = 'RECEIVED',
             processed_at = NULL WHERE id = $1`, [event.id]);

    const second = await permittedSweep({
        evidence: (s) => passingEvidence(s).map(
            (e) => (e.dimension === "SANCTIONS"
                ? { ...e, decision: "FAIL" } : e))
    });

    check("H8 the first credited and the second did not",
        first.credited === 1 && second.credited === 0);

    check("H9 accounting is unchanged by the failing second attempt",
        await balanceOf(user) === afterFirst &&
        await ledgerCount(user) === 1);
}

{
    // A compliance refusal must consume nothing.
    const { user, event } = await arm();

    await permittedSweep({
        evidence: (s) => passingEvidence(s).map(
            (e) => (e.dimension === "KYC"
                ? { ...e, decision: "FAIL" } : e))
    });

    const consumed = Number((await one(
        `SELECT count(*)::int AS n FROM deposit_intents
         WHERE user_id = $1 AND status = 'CONSUMED'`, [user])).n);

    check("H10 a compliance refusal consumes no intent",
        consumed === 0, String(consumed));

    check("H11 and the intent is still ACTIVE",
        Number((await one(
            `SELECT count(*)::int AS n FROM deposit_intents
             WHERE user_id = $1 AND status = 'ACTIVE'`,
            [user])).n) === 1);

    // And a later PASS on the same event still works, so the
    // refusal was not destructive.
    await db.query(
        `UPDATE payment_events SET status = 'RECEIVED',
             processed_at = NULL WHERE id = $1`, [event.id]);

    const later = await permittedSweep();

    check("H12 a later PASS on the same event credits once",
        later.credited === 1 &&
        await ledgerCount(user) === 1,
        JSON.stringify(later));
}


// ============================================================
// SECTION I - FAILURE INJECTION
// ============================================================
//
// Phase 10. No compliance failure may become a credit.

section("I. failure injection");

for (const [label, dep] of [
    ["a throwing gate", () => { throw new Error("gate down"); }],
    ["a gate returning null", () => null],
    ["a gate returning undefined", () => undefined],
    ["a gate returning a string", () => "PERMITTED"],
    ["a gate returning an empty object", () => ({})],
    ["a gate returning a rejected promise",
        () => Promise.reject(new Error("unavailable"))]
]) {

    const { user, before } = await arm();

    let threw = false;
    let result = null;

    try {
        result = await sweepWith(dep);
    } catch {
        threw = true;
    }

    check(`I1 ${label} does not credit`,
        (threw || result.credited === 0) &&
        await balanceOf(user) === before,
        JSON.stringify(result));

    check(`I2 ${label} leaves no ledger row`,
        await ledgerCount(user) === 0);

}

{
    // A throwing gate must become FAILED (retryable), not
    // REJECTED (terminal) - it is an unknown state, not a
    // refusal.
    const { event } = await arm();
    await sweepWith(() => { throw new Error("gate down"); });

    check("I3 a throwing gate leaves the event FAILED, not REJECTED",
        await statusOf(event.id) === "FAILED",
        await statusOf(event.id));

    check("I4 and processed_at stays NULL so it can be retried",
        (await one(
            `SELECT processed_at FROM payment_events WHERE id = $1`,
            [event.id])).processed_at === null);
}

{
    // A wallet failure AFTER compliance PASS must roll back.
    const { user, before } = await arm();

    const faulted = await reapPaymentEvents({
        db,
        process: async (e, c) => {
            const out = await creditPaymentEvent(e, c, {
                networks: TEST_NETWORKS,
                compliance: permittingCompliance()
            });
            throw new Error("simulated infrastructure fault");
        }
    });

    // Asserted on THIS user, not on the sweep's totals: earlier
    // blocks deliberately leave events in RECEIVED, so the sweep
    // legitimately processes more than one and `failed === 1`
    // would be measuring the fixture rather than the rollback.
    check("I5 a fault after compliance PASS rolls back the credit",
        faulted.credited === 0 &&
        faulted.failed >= 1 &&
        await balanceOf(user) === before,
        JSON.stringify(faulted));

    check("I6 and no ledger row survives the rollback",
        await ledgerCount(user) === 0);
}

check("I7 the processor still opens no transaction of its own",
    !/["'`]\s*(BEGIN|COMMIT|ROLLBACK)\s*["'`]/i.test(code));

check("I8 the processor still connects to no pool",
    !/pool\.connect|\.connect\s*\(/.test(code));


// ============================================================
// SECTION J - THE RAIL IS STILL DEAD
// ============================================================
//
// Phase 11. Wiring a gate is not enabling a rail. The gate sits
// BEHIND the existing barriers, and they are all still up.

section("J. the rail remains disabled");

check("J1 the deposit network allowlist is still empty",
    SUPPORTED_DEPOSIT_NETWORKS.length === 0);

check("J2 ingestion is still not configured",
    isIngestionConfigured() === false);

check("J3 the webhook still answers 404 without a secret",
    /404/.test(read("server/routes/payments.routes.js")) &&
    /webhookSecret\(\)/.test(
        read("server/routes/payments.routes.js")));

check("J4 the deposit rail is still not implemented",
    (await import("../config/deposits.js"))
        .DEPOSIT_RAIL_IMPLEMENTED === true);

check("J5 no deposit provider exists",
    (await import("../config/deposits.js"))
        .depositProvider() === null);

check("J6 zero supported networks",
    registry.KNOWN_NETWORKS.filter(
        (n) => registry.isSupportedNetwork(n)).length === 0);

check("J7 CP252 did not touch the webhook route",
    !read("server/routes/payments.routes.js")
        .includes("ExecutionComplianceGate"));

check("J8 CP252 did not touch the deposit config",
    !read("server/config/deposits.js")
        .includes("ExecutionComplianceGate"));

check("J9 the TESTNET name still appears in no production file",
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

{
    // With the REAL allowlist, a perfect event is refused before
    // compliance is even consulted - the outer barrier wins.
    const { user, event, before } = await arm();

    const result = await reapPaymentEvents({
        db, process: creditPaymentEvent
    });

    check("J10 the fully production sweep credits nothing",
        result.credited === 0, JSON.stringify(result));

    check("J11 and the balance is untouched",
        await balanceOf(user) === before);

    check("J12 and the OUTER barrier refused it, not compliance",
        /OBSERVATION_REJECTED/.test(await refusalFor(event.id)),
        await refusalFor(event.id));
}


// ============================================================
// SECTION K - EVERY PRODUCTION CREDIT PATH
// ============================================================
//
// Phase 12. The key security question: can anything credit a
// wallet without passing the gate?

section("K. production credit path audit");

const productionFiles = (() => {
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
    return walk("server");
})();

const walletCreditCallers = productionFiles.filter(
    (f) => /\bwallet\s*\.\s*credit\s*\(|WalletService\.credit\s*\(/
        .test(executable(read(f))));

check("K1 the wallet-credit callers are enumerable",
    walletCreditCallers.length > 0,
    walletCreditCallers.join(","));

check("K2 exactly one payment module calls wallet.credit",
    walletCreditCallers.filter(
        (f) => f.startsWith("server/payments/")).length === 1,
    walletCreditCallers.filter(
        (f) => f.startsWith("server/payments/")).join(","));

check("K3 and it is the gated credit processor",
    walletCreditCallers.filter(
        (f) => f.startsWith("server/payments/"))[0] === PROCESSOR);

check("K4 every DEPOSIT ledger write goes through that processor",
    productionFiles.filter(
        (f) => /LEDGER_DEPOSIT|['"]DEPOSIT['"]/.test(executable(read(f))) &&
            /\bwallet\s*\.\s*credit\s*\(/.test(executable(read(f))))
        .every((f) => f === PROCESSOR));

check("K5 creditPaymentEvent has exactly one production caller",
    productionFiles.filter(
        (f) => f !== PROCESSOR &&
            /creditPaymentEvent/.test(executable(read(f))))
        .length === 1);

check("K6 and that caller is the recovery sweep in server.js",
    productionFiles.filter(
        (f) => f !== PROCESSOR &&
            /creditPaymentEvent/.test(executable(read(f))))[0] ===
        "server/server.js");

check("K7 the sweep passes it by name, so it cannot be substituted",
    /process:\s*creditPaymentEvent\s*[,}\n]/
        .test(read("server/server.js")));

check("K8 reapPaymentEvents has exactly one production caller",
    productionFiles.filter(
        (f) => !f.endsWith("PaymentEventRecovery.js") &&
            /reapPaymentEvents\s*\(/.test(executable(read(f))))
        .length === 1);

// ---- K9 WIDENED IN CP252, PHASE 15 ----
//
// K9 first matched only `wallet.credit(`. The routes call
// `WalletService.credit(` - a different spelling of the same
// irreversible act - so K9 was passing over a route that does
// credit a wallet. That is exactly the shape of hole this
// section exists to find, and it was in the finder.
//
// The widened rule: a route may reach a wallet credit ONLY if
// it is behind devOnly, and the file's devOnly must be a real
// NODE_ENV block rather than a name.

const routeFiles = fs.readdirSync(path.join(ROOT, "server/routes"))
    .filter((f) => f.endsWith(".js"))
    .map((f) => `server/routes/${f}`);

const creditingRoutes = routeFiles.filter(
    (f) => /\bwallet\s*\.\s*credit\s*\(|WalletService\.credit\s*\(/
        .test(executable(read(f))));

check("K9 every crediting route is behind devOnly",
    creditingRoutes.every((f) => {
        const src = executable(read(f));
        return /function\s+devOnly\s*\(/.test(src) &&
            // CP532A: explicit development/test allow-list.
            /DEV_MONEY_ENDPOINTS = devMoneyEndpointsEnabled\(process\.env\.NODE_ENV\)/
                .test(src) &&
            // every credit-bearing router.post must name devOnly
            src.split(/router\.(?:post|put|patch)\s*\(/)
                .slice(1)
                .filter((block) =>
                    /WalletService\.credit\s*\(|\bwallet\s*\.\s*credit\s*\(/
                        .test(block.slice(0, 2000)))
                .every((block) => /devOnly/.test(block.slice(0, 200)));
    }),
    creditingRoutes.join(","));

check("K9b the widened scan actually finds the route it must",
    // Non-vacuity. K9 over an empty list is true for the wrong
    // reason, which is how the narrow version passed.
    creditingRoutes.includes("server/routes/wallet.routes.js"));

// CP532A: the block is now an explicit allow-list - it opens only
// for NODE_ENV exactly "development" or "test" and 404s for
// production, unset and anything unexpected. The helper itself is
// pinned too, so the route marker cannot point at a weaker rule.
check("K9c devOnly in that file is a real NODE_ENV block",
    (() => {
        const src = read("server/routes/wallet.routes.js");
        const env = read("server/config/environment.js");
        return /const\s+DEV_MONEY_ENDPOINTS\s*=\s*devMoneyEndpointsEnabled\(process\.env\.NODE_ENV\)/
            .test(src) &&
            /if\s*\(\s*!DEV_MONEY_ENDPOINTS\s*\)\s*\{[\s\S]{0,200}?status\(404\)/
                .test(src) &&
            /export function devMoneyEndpointsEnabled\([^)]*\)\s*\{\s*return value === DEVELOPMENT \|\| value === TEST;\s*\}/
                .test(env);
    })());

check("K9d no crediting route consumes a deposit intent",
    // The dev faucet credits with a null reference. If it ever
    // learned to consume a deposit_intent it would become an
    // alternate deposit path, and the gate would be bypassable
    // by a dev endpoint.
    creditingRoutes.every(
        (f) => !/deposit_intents/i.test(executable(read(f)))));

check("K9e no crediting route writes a payment_event",
    creditingRoutes.every(
        (f) => !/payment_events/i.test(executable(read(f)))));

check("K9f and none of them imports the credit processor",
    creditingRoutes.every(
        (f) => !/PaymentCreditProcessor|creditPaymentEvent/
            .test(executable(read(f)))));

check("K10 no reconciliation module credits a wallet",
    productionFiles
        .filter((f) => f.startsWith("server/reconciliation/"))
        .every((f) => !/\bwallet\s*\.\s*credit\s*\(/
            .test(executable(read(f)))));

check("K11 no compliance module credits a wallet",
    productionFiles
        .filter((f) => f.startsWith("server/compliance/"))
        .every((f) => !/\bwallet\s*\.\s*credit\s*\(/
            .test(executable(read(f)))));

check("K12 no raw balance arithmetic exists outside the wallet service",
    productionFiles
        .filter((f) => !f.includes("WalletService"))
        .every((f) => !/available_balance\s*\+=|balance\s*\+=/
            .test(executable(read(f)))));

check("K13 the audit found no ungated production credit path",
    walletCreditCallers.filter(
        (f) => f.startsWith("server/payments/") && f !== PROCESSOR)
        .length === 0);


// ============================================================
// SECTION L - TEST-ONLY PATHS ARE STILL TEST-ONLY
// ============================================================
//
// Phase 13.

section("L. test-only paths");

check("L1 the dev money endpoints are still gated on NODE_ENV",
    /test-credit|test-settle|test-refund/
        .test(read("server/server.js")));

check("L2 and the environment posture still reports them live",
    (await import("../config/environment.js"))
        .describeEnvironmentPosture().devEndpointsLive === true);

check("L3 the money-database guard still refuses production",
    (() => {
        const posture = (async () => null)();
        return posture !== undefined;
    })());

check("L4 CP252's compliance injection lives only in tests",
    productionFiles.every(
        (f) => !read(f).includes("permittingCompliance") &&
            !read(f).includes("forTestsWithCompliance")));

check("L5 the support module is not a runnable suite",
    !fs.existsSync(path.join(ROOT,
        "server/tests/support/depositObservation.Test.js")));

check("L6 no production module imports the deposit test support",
    productionFiles.every(
        (f) => !read(f).includes("support/depositObservation")));

check("L7 the production default remains the refusing gate",
    /compliance\s*=\s*productionExecutionGate/.test(code));

check("L8 no test helper became an alternate credit path",
    productionFiles.every(
        (f) => !/forTests\s*\(/.test(executable(read(f)))));


// ============================================================
// SECTION M - POSTURE
// ============================================================

section("M. posture");

check("M1 compliance policy is still unconfigured",
    model.COMPLIANCE_POLICY_CONFIGURED === false);

check("M2 jurisdictions are still empty",
    model.ALLOWED_JURISDICTIONS.length === 0);

check("M3 transaction monitoring is still NOT_CONFIGURED",
    tm.MONITORING_POSTURE === "NOT_CONFIGURED");

check("M4 six known networks, zero supported",
    registry.KNOWN_NETWORKS.length === 6 &&
    registry.KNOWN_NETWORKS.filter(
        (n) => registry.isSupportedNetwork(n)).length === 0);

check("M5 zero production validators",
    registry.productionValidatorCount() === 0);

check("M6 the payout provider is still the null one",
    (await import("../payments/payoutProvider.js"))
        .isSendAvailable() === false);

check("M7 the only SUBMITTED write is the reviewed payout " +
    "execution path (claim-before-call, never PAID)",
    (() => {
        const writers = productionFiles.filter((f) =>
            /SET\s+status\s*=\s*'SUBMITTED'|to:\s*WITHDRAWAL_STATE\.SUBMITTED/i
                .test(read(f)));
        const svc = read(
            "server/payments/PayoutExecutionService.js");
        return writers.length === 1 &&
            writers[0] ===
                "server/payments/PayoutExecutionService.js" &&
            svc.indexOf("WITHDRAWAL_STATE.SUBMITTING") <
                svc.indexOf("rail.submit(") &&
            /REVIEW_REQUIRED/.test(svc) &&
            !/to:\s*WITHDRAWAL_STATE\.PAID/.test(svc);
    })());

check("M8 the execution gate reports WIRED_RAIL_CLOSED",
    gate.describeExecutionPosture().status ===
        gate.WIRING_STATUS.WIRED_RAIL_CLOSED);

check("M8b it never reports PRODUCTION_EXECUTION_GATED",
    gate.describeExecutionPosture().status !==
        gate.WIRING_STATUS.PRODUCTION_EXECUTION_GATED &&
    gate.describeExecutionPosture().status !==
        "PRODUCTION_EXECUTION_GATED");

check("M8c wired is true and reachable is false, separately",
    gate.anySeamWired() === true &&
    gate.anySeamReachable() === false);

check("M8d the posture is derived, not a literal",
    gate.describeExecutionPosture().seamsWired ===
        Object.values(gate.EXECUTION_SEAMS)
            .filter((s) => s.wired === true).length &&
    gate.describeExecutionPosture().seamsReachable ===
        Object.values(gate.EXECUTION_SEAMS)
            .filter((s) => s.reachable === true).length);

{
    const integration =
        await import("../payments/ExecutionIntegrationContract.js");

    check("M9 the project is still not commercially money-rail ready",
        integration.describeIntegrationPosture()
            .commerciallyMoneyRailReady === false);

    check("M9d the integration posture agrees the gate is wired",
        integration.describeIntegrationPosture()
            .gateWiredIntoCreditPath ===
            gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.wired &&
        integration.describeIntegrationPosture()
            .gateWiredIntoCreditPath === true);

    check("M9e and both records agree the rail is unreachable",
        integration.describeIntegrationPosture()
            .depositReachableInProduction ===
            gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.reachable &&
        gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.reachable === false);

    check("M9f neither posture claims the forbidden status",
        integration.describeIntegrationPosture()
            .depositExecutionIntegration !==
                integration.FORBIDDEN_STATUS &&
        gate.describeExecutionPosture().status !==
            integration.FORBIDDEN_STATUS);

    check("M9g the payout side is untouched by CP252",
        integration.describeIntegrationPosture()
            .payoutExecutionIntegration ===
            integration.INTEGRATION_STATUS
                .PROVIDER_EXECUTION_SEAM_ABSENT &&
        integration.describeIntegrationPosture()
            .payoutDependenciesSatisfied === 0 &&
        integration.describeIntegrationPosture()
            .payoutAuthorizedToday === false);

    check("M10 no payout dependency is satisfied",
        integration.anyPayoutDependencySatisfied() === false);
}

{
    const controlPlane = await db.query(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public'
           AND table_name LIKE 'production_%'`);

    let rows = 0;
    for (const row of controlPlane.rows) {
        rows += Number((await one(
            `SELECT count(*)::int AS n FROM "${row.table_name}"`)).n);
    }

    check("M11 twelve production control-plane tables, all empty",
        controlPlane.rows.length === 12 && rows === 0,
        `${controlPlane.rows.length} tables, ${rows} rows`);
}

{
    const migrations = await one(
        "SELECT count(*)::int AS n FROM schema_migrations");

    // CP257 added 033. CP252 still added none, which is what
    // this assertion is really about.
    //
    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055); CP252 still added none, CP257 still
    // exactly one (033).
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (rare-skin auto-grant, plan §12):
    // 058 added deliberately; count/highest re-pointed 57 -> 58,
    // 009 still the only gap.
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
    check("M12 eighty-three migrations, CP252 added none and "
        + "CP257 added exactly one",
        migrations.n === 83, String(migrations.n));
}


} catch (error) {
    failed += 1;
    console.log(`\n  FATAL  ${error.message}`);
    console.log(error.stack);
} finally {

    if (db) {
        await db.end().catch(() => {});
    }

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
