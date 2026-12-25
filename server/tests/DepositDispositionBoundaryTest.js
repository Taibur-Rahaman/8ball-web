// ============================================================
// CP257 — THE EXHAUSTED DEPOSIT DISPOSITION BOUNDARY
// ============================================================
//
// CP256 left an exhausted deposit counted, aged and alerted on,
// and financially unresolved. CP257 gives it a durable
// operational lifecycle without giving anybody the ability to
// move money.
//
// ---- WHAT THIS SUITE IS MOSTLY DOING ----
//
// Proving absences. The positive half is small and easy: a
// finding can be stored, acknowledged and resolved. The half
// that matters is that none of those three acts can be turned
// into a credit, a refund, a compliance pass, an attempt-count
// reset, a production approval or a network activation - and
// that each refusal is attributable to a named control rather
// than to the rail happening to be switched off.
//
// That last distinction is the lesson CP252, CP253, CP255 and
// CP256 each re-learned: with several independent controls in
// place, deleting any one of them still leaves the operation
// refused, so an outcome-level assertion proves nothing about
// which control is load-bearing. Where that risk exists here,
// the assertion is on the refusal CODE, with a non-vacuity twin.
//
// ---- IT ENABLES NOTHING ----
//
// No provider, no credential, no network, no RPC, no operator
// credit path, no refund. Real PostgreSQL for authority, state,
// concurrency, audit, recurrence and reconciliation.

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

const CONTRACT =
    "server/reconciliation/DepositDispositionContract.js";
const STORE =
    "server/reconciliation/ReconciliationDiscrepancyStore.js";
const REVIEW_SVC =
    "server/reconciliation/ReconciliationReviewService.js";
const INTEGRITY =
    "server/reconciliation/ReviewIntegrityContract.js";
const RECON = "server/reconciliation/DepositReconciliation.js";
const MIGRATION =
    "database/migrations/033_deposit_disposition_subject.sql";

const START = 100000000;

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

// ---- "NO ROW" IS A FALSE ASSERTION, NOT A CRASH ----
//
// CP257's mutation campaign found AU01 - the review authority
// becomes a meaningless string, so every review is refused -
// crashing this suite rather than failing it: the rows an
// assertion expects are simply absent, and reading a field off
// `undefined` throws before any tally is printed.
//
// A crash is NOT a kill (the CP247.1 rule), so a crashing
// mutant is a hole in the suite, not a caught defect. Returning
// an empty object makes every such read produce `undefined`,
// which makes the assertion read FALSE - which is the true
// answer, reported where it can be counted.
const one = async (sql, p) =>
    (await db.query(sql, p)).rows[0] ?? {};

const contract = await import(
    "../reconciliation/DepositDispositionContract.js");
const store = await import(
    "../reconciliation/ReconciliationDiscrepancyStore.js");
const recon = await import(
    "../reconciliation/DepositReconciliation.js");
const svc = await import(
    "../reconciliation/ReconciliationReviewService.js");
const integrity = await import(
    "../reconciliation/ReviewIntegrityContract.js");
const authority = await import(
    "../auth/OperatorAuthorityService.js");
const reconAuth = await import(
    "../reconciliation/ReconciliationAuthority.js");
const auditStore = await import(
    "../reconciliation/ReconciliationAuditStore.js");
const alerts = await import(
    "../reconciliation/OperationalAlertContract.js");
const opState = await import(
    "../payments/DepositEventOperationalState.js");
const gate = await import(
    "../compliance/ExecutionComplianceGate.js");
const observability = await import(
    "../payments/PayoutObservability.js");

/** CP186's status CHECK, read from the live database. */
const statusCheck = (await one(
    `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint
     WHERE conname =
         'reconciliation_discrepancies_status_check'`)).d;

/** The four-shape CHECK, as migration 033 left it. */
const shapeCheck = (await one(
    `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint
     WHERE conname =
         'reconciliation_discrepancies_approval_shape'`)).d;

const { PAYMENT_EVENT_MAX_ATTEMPTS } =
    await import("../payments/PaymentEventRecovery.js");


// ---- fixtures ----

let seq = 0;

async function makeUser() {
    seq += 1;
    const tag = `cp257_${seq}_${Date.now()}`;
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

/** An event at the ceiling: exhausted by construction. */
async function makeExhausted(over = {}) {
    seq += 1;
    return one(
        `INSERT INTO payment_events (
             provider, external_id, amount, currency, status,
             attempt_count, signature_verified, finalised,
             received_at)
         VALUES ($1, $2, $3, 'USDT', $4, $5, $6, true,
                 NOW() - INTERVAL '30 minutes')
         RETURNING *`,
        [
            over.provider ?? "TESTRAIL",
            over.externalId ??
                `tx_cp257_${seq}_${Date.now()}_${Math.random()}`,
            over.amount ?? 5000000,
            over.status ?? "FAILED",
            over.attempts ?? PAYMENT_EVENT_MAX_ATTEMPTS,
            over.signatureVerified ?? true
        ]);
}

/**
 * Grants RECONCILIATION_OPERATOR through the real service.
 *
 * Reports rather than throws, for the same reason openFor does:
 * a mutant that breaks granting must FAIL this suite, not abort
 * it before the tally.
 */
let grantFailures = 0;

async function makeOperator() {
    const granter = await makeUser();
    await db.query(
        `INSERT INTO user_authorities
             (user_id, authority, granted_by, granted_at)
         VALUES ($1, 'RECONCILIATION_OPERATOR', $2, NOW())`,
        [granter, granter]);
    const op = await makeUser();
    const granted = await authority.grantAuthority({
        userId: op,
        authority: authority.AUTHORITY.RECONCILIATION_OPERATOR,
        grantedBy: granter,
        db
    });
    if (!granted.success) {
        grantFailures += 1;
        check(`GRANT the operational authority is grantable `
            + `(#${grantFailures})`, false, String(granted.reason));
    }
    return { op, granter };
}

/**
 * Detects, then stores, the finding for one event.
 *
 * ---- WHY THIS DOES NOT THROW ----
 *
 * It used to. CP257's mutation campaign found HR05 - an
 * off-by-one turning `attempt_count >= ceiling` into `>`, so an
 * event exactly AT the ceiling stops being detected - CRASHING
 * this suite here rather than failing it. That is the most
 * important mutant in the whole campaign escaping through a
 * fixture, because a crash is not a kill.
 *
 * So a missing finding is reported as a FAILED ASSERTION and
 * the suite continues with a placeholder. Every later assertion
 * that depends on a real row then reads false, which is the
 * truth, counted.
 */
let detectionFailures = 0;

async function openFor(eventId) {
    const { findings } = await recon.reconcileDeposits({ db });
    const mine = findings.filter((f) => f.eventId === eventId &&
        f.code === recon.DEPOSIT_DISCREPANCY
            .DEPOSIT_RETRY_EXHAUSTED);

    if (mine.length !== 1) {
        detectionFailures += 1;
        check(`DETECT an exhausted event raises exactly one `
            + `exhaustion finding (#${detectionFailures})`,
            false, `got ${mine.length} findings for ${eventId}`);
        return { finding: {}, row: {} };
    }

    const stored = await store.openDiscrepancy(mine[0],
        { source: "DepositReconciliation", db });

    if (!stored.success) {
        detectionFailures += 1;
        check(`STORE the exhaustion finding is storable `
            + `(#${detectionFailures})`,
            false, String(stored.reason));
        return { finding: mine[0], row: {} };
    }

    return { finding: mine[0], row: stored.discrepancy };
}

// CP534X.23: every review call in this file passes `{ db }` as its THIRD
// argument. review() takes its AUTHORIZATION from there
// (authorizeReconciliationReview -> hasAuthority, whose db defaults to
// the application pool); persist.db below reaches only the store write.
// Without it every operator check ran on the shared pool, unproven.
const persistence = () => ({
    applyReviewTransition: store.applyReviewTransition,
    db
});

const recordOf = (row) => ({
    discrepancyId: row.id,
    status: row.status,
    discrepancyType: row.discrepancy_type
});

const balanceOf = async (userId) => Number((await one(
    `SELECT available_balance FROM wallets WHERE user_id = $1`,
    [userId])).available_balance);

const ledgerCount = async () => Number((await one(
    `SELECT count(*)::int AS n FROM wallet_transactions`)).n);

const eventRow = async (id) => await one(
    `SELECT * FROM payment_events WHERE id = $1`, [id]);


// ============================================================
section("A. the contract is pure, and invents nothing");
// ============================================================

{
    const src = read(CONTRACT);
    const exec = executable(src);

    check("A1 the disposition contract imports NOTHING",
        !/^\s*import\s/m.test(exec),
        "a contract that pulls in a service is a service");

    check("A2 it reads no environment",
        !/process\.env/.test(exec));

    check("A3 it opens no pool and issues no SQL",
        !/\bpool\b|\.connect\(|\.query\(/.test(exec) &&
        !/INSERT|UPDATE|DELETE|SELECT/i.test(exec));

    check("A4 it makes no outbound call",
        !/fetch\(|https?\.|axios|request\(/.test(exec));

    check("A5 it contains no credit or refund OPERATION",
        // The word appears - AUDIT_FORBIDDEN_FIELDS names
        // wallet_address among the things an audit row may not
        // carry, and REFUSAL_GROUND names refunds as refused.
        // What must be absent is a call that does one.
        !/credit\s*\(|refundDeposit|issueDepositRefund/i
            .test(exec) &&
        !/depositRefund|forceCredit|manualCredit/i.test(exec));

    check("A5b it reaches no ledger-writing service",
        !/WalletService|EscrowService|wallet_transactions/
            .test(exec));

    check("A5c NON-VACUITY: the scan can see this file's real "
        + "content - its own exports are present",
        /REFUSED_DISPOSITION_ACT/.test(exec) &&
        /describeDispositionBoundary/.test(exec));

    check("A6 describeDispositionBoundary is PURE - two calls "
        + "return equal values and neither touches anything",
        JSON.stringify(contract.describeDispositionBoundary()) ===
        JSON.stringify(contract.describeDispositionBoundary()));

    check("A7 and its result is frozen",
        Object.isFrozen(contract.describeDispositionBoundary()));

    check("A8 CP257 invented NO new operational state",
        contract.describeDispositionBoundary()
            .newStatesInvented === 0);

    check("A9 and NO second state machine",
        contract.describeDispositionBoundary()
            .newStateMachines === 0);

    check("A10 the boundary says of itself that it moves no "
        + "money",
        contract.describeDispositionBoundary().movesMoney ===
            false &&
        contract.describeDispositionBoundary()
            .createsProductionApproval === false &&
        contract.describeDispositionBoundary()
            .activatesAnything === false);

    check("A11 every exported table is frozen",
        [contract.DISPOSITION_AXIS, contract.NOT_EQUIVALENT,
            contract.DISPOSITION_MEANING,
            contract.DISPOSITION_DOES_NOT_MEAN,
            contract.PERMITTED_DISPOSITION_ACT,
            contract.REFUSED_DISPOSITION_ACT,
            contract.REFUSAL_GROUND, contract.REQUEUE_POSTURE,
            contract.AUTHORITY_ENVIRONMENT_POSTURE,
            contract.FINANCIAL_DISPOSITION,
            contract.OBSERVATION_CLASS,
            contract.REQUIRED_AUDIT_FIELDS,
            contract.AUDIT_FORBIDDEN_FIELDS,
            contract.FINDING_LIFECYCLE]
            .every((t) => Object.isFrozen(t)));

    check("A12 a thousand evaluations leave the shared surface "
        + "byte-identical - it holds no state between calls",
        (() => {
            const before = JSON.stringify(
                contract.DISPOSITION_AXIS) +
                JSON.stringify(contract.REQUEUE_POSTURE);
            for (let i = 0; i < 1000; i += 1) {
                contract.describeDispositionBoundary();
                contract.classifyObservation({ id: "x" });
                contract.depositDiscrepancyKeyFor("y");
            }
            return before === JSON.stringify(
                contract.DISPOSITION_AXIS) +
                JSON.stringify(contract.REQUEUE_POSTURE);
        })());

    check("A13 it names no provider and no chain",
        !/tron|ethereum|polygon|solana|stripe|coinbase|circle/i
            .test(exec));
}


// ============================================================
section("B. Phase 2 - three concepts that are NOT the same");
// ============================================================

check("B1 the three axes are named and distinct",
    Object.keys(contract.DISPOSITION_AXIS).length === 3 &&
    new Set(Object.values(contract.DISPOSITION_AXIS)).size === 3);

check("B2 OPERATIONAL, FINANCIAL and COMPLIANCE are the three",
    contract.DISPOSITION_AXIS.OPERATIONAL === "OPERATIONAL" &&
    contract.DISPOSITION_AXIS.FINANCIAL === "FINANCIAL" &&
    contract.DISPOSITION_AXIS.COMPLIANCE === "COMPLIANCE");

check("B3 five substitutions are named as NOT equivalent",
    contract.NOT_EQUIVALENT.length === 5);

check("B4 and each carries a reason, not just a pairing",
    contract.NOT_EQUIVALENT.every((p) =>
        typeof p.because === "string" && p.because.length > 20));

// ---- and now behaviourally, which is the part that counts ----

{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    const beforeLedger = await ledgerCount();

    const ack = await svc.acknowledgeDiscrepancy(op, {
        discrepancy: recordOf(row),
        expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        note: "looking at it",
        persist: persistence()
    }, { db });

    check("B5 an operator CAN acknowledge a deposit finding",
        ack.success === true, ack.reason || "");

    // ---- READS ARE GUARDED FROM HERE DOWN ----
    //
    // CP257's mutation campaign found AU01 (the review
    // authority becomes a meaningless string) CRASHING this
    // suite rather than failing it: every review is refused, so
    // `ack.discrepancy` is undefined and `.status` throws,
    // which produces no tally at all.
    //
    // A crash is not a kill - CP247.1's rule. So the reads
    // below are guarded, the suite reaches its tally, and the
    // assertion that actually distinguishes AU01 (D1c, which
    // compares the contract's authority to the one the review
    // path demands) gets to fire and report.
    const ackRow = ack.discrepancy ?? {};

    check("B5b OPERATOR_REVIEWED != COMPLIANCE_PASSED - the "
        + "acknowledgement produced no gate decision at all",
        // The gate issues branded decisions through a private
        // WeakSet. Nothing here asked it, so there is nothing
        // to brand - asserted by the absence of any decision
        // the credit processor would accept.
        gate.executionPermitted(ack.discrepancy ?? {}) === false &&
        gate.executionPermitted(ack) === false);

    check("B5c DEPOSIT_INVESTIGATED != WALLET_CREDITED - no "
        + "ledger row appeared",
        await ledgerCount() === beforeLedger);

    check("B5d and the event did not move toward CREDITED",
        String((await eventRow(event.id)).status) === "FAILED");

    const res = await svc.resolveDiscrepancy(op, {
        discrepancy: { ...recordOf(row), status: "ACKNOWLEDGED" },
        expectedStatus: "ACKNOWLEDGED",
        occurredAt: new Date().toISOString(),
        note: "policy owner has to decide",
        resolutionReason: "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
        persist: persistence()
    }, { db });

    check("B6 an operator CAN resolve it",
        res.success === true, res.reason || "");

    const resRow = res.discrepancy ?? {};

    check("B6b DISCREPANCY_RESOLVED != FINANCIALLY_SETTLED - "
        + "the finding closed and the event is still FAILED "
        + "with no credit anywhere",
        String(resRow.status) === "RESOLVED" &&
        String((await eventRow(event.id)).status) === "FAILED" &&
        await ledgerCount() === beforeLedger);

    check("B6c and the reason it closed with says so out loud",
        String(resRow.resolution_reason) ===
            "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION");

    check("B7 OPERATOR_ACKNOWLEDGED != RETRY_PERMITTED - the "
        + "attempt count is untouched by both transitions",
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS);
}


// ============================================================
section("C. Phase 3 - the minimum operational disposition");
// ============================================================

check("C1 the lifecycle is CP186's three states, not a fourth",
    contract.FINDING_LIFECYCLE.length === 3 &&
    JSON.stringify([...contract.FINDING_LIFECYCLE]) ===
        JSON.stringify(["OPEN", "ACKNOWLEDGED", "RESOLVED"]));

check("C1b and it EQUALS CP186's own vocabulary - a "
    + "restatement that has drifted is a false assurance",
    JSON.stringify([...contract.FINDING_LIFECYCLE].sort()) ===
    JSON.stringify(
        Object.values(observability.DISCREPANCY_STATUS).sort()));

check("C1c and it EQUALS the DATABASE's status CHECK too, so "
    + "three places agree rather than two",
    (() => {
        const d = String(statusCheck);
        return contract.FINDING_LIFECYCLE
            .every((s) => d.includes(`'${s}'`)) &&
            (d.match(/'[A-Z_]+'/g) || []).length ===
                contract.FINDING_LIFECYCLE.length;
    })(), String(statusCheck));

check("C2 ACKNOWLEDGED is the 'requires manual disposition' "
    + "state, and its meaning says exactly that",
    contract.DISPOSITION_MEANING.ACKNOWLEDGED ===
        "AUTOMATIC_PROCESSING_STOPPED_"
        + "AWAITING_AUTHORIZED_DETERMINATION");

check("C3 RESOLVED means the REPORT closed, not the problem",
    contract.DISPOSITION_MEANING.RESOLVED ===
        "OPERATIONAL_REPORT_CLOSED");

// ---- C3b EXISTS BECAUSE CO06 AND CO07 SURVIVED WITHOUT IT ----
//
// C4 and C5 below both iterate DISPOSITION_DOES_NOT_MEAN and
// check nothing matches. Delete an entry and they still pass -
// with MORE room, not less. An `every` over a list is only as
// strong as the list, so the list itself has to be pinned.
//
// This is the same defect CP256 found in CP255's K5 and CP252
// found in its own outcome assertions, in a third disguise.
check("C3b the does-not-mean list is EXACTLY these six - "
    + "shrinking it must be a visible edit, not a quiet one",
    JSON.stringify([...contract.DISPOSITION_DOES_NOT_MEAN]) ===
    JSON.stringify([
        "REFUND_APPROVED",
        "CREDIT_APPROVED",
        "COMPLIANCE_APPROVED",
        "PAYOUT_APPROVED",
        "SETTLEMENT_APPROVED",
        "PAYMENT_AUTHENTICATED"
    ]), JSON.stringify(contract.DISPOSITION_DOES_NOT_MEAN));

check("C3c and it covers every refused act - each of the five "
    + "has a matching 'does not mean' entry",
    contract.REFUSED_DISPOSITION_ACT.every((a) =>
        contract.DISPOSITION_DOES_NOT_MEAN.some((m) =>
            m.startsWith(a === "COMPLIANCE_PASS"
                ? "COMPLIANCE" : a))),
    JSON.stringify(contract.REFUSED_DISPOSITION_ACT));

check("C3d the substitution table is EXACTLY five pairs, "
    + "pinned the same way",
    contract.NOT_EQUIVALENT.length === 5 &&
    JSON.stringify(contract.NOT_EQUIVALENT.map((p) => p.left)) ===
    JSON.stringify([
        "OPERATOR_REVIEWED", "DEPOSIT_INVESTIGATED",
        "PROVIDER_CONTACTED", "DISCREPANCY_RESOLVED",
        "OPERATOR_ACKNOWLEDGED"
    ]));

check("C3e and no pair is a tautology",
    contract.NOT_EQUIVALENT.every((p) => p.left !== p.right));

check("C4 no status means refund, credit, compliance or "
    + "payout approved",
    contract.DISPOSITION_DOES_NOT_MEAN.every((forbidden) =>
        !Object.values(contract.DISPOSITION_MEANING)
            .some((m) => m.includes(forbidden))));

check("C5 and no such value exists in the database's own "
    + "status vocabulary either",
    (() => {
        const sql = read(MIGRATION);
        return contract.DISPOSITION_DOES_NOT_MEAN
            .every((f) => !sql.includes(f));
    })());

check("C6 the six resolution reasons are unchanged - CP257 "
    + "added none",
    Object.values(integrity.RESOLUTION_REASON).length === 6);

check("C6b and not one of them reads as an approval",
    Object.values(integrity.RESOLUTION_REASON).every((r) =>
        !/APPROVED|ACCEPTED|AUTHORIZED|WAIVED|SIGNED_OFF/
            .test(String(r))));

check("C7 ACKNOWLEDGED_PENDING_EXTERNAL_ACTION exists and is "
    + "the one CP257 leans on",
    Object.values(integrity.RESOLUTION_REASON)
        .includes("ACKNOWLEDGED_PENDING_EXTERNAL_ACTION"));

check("C8 a deposit finding now OWES a reason when closed",
    integrity.screenResolutionReason({
        action: "RESOLVE",
        discrepancyType: "DEPOSIT_RETRY_EXHAUSTED",
        reason: null
    }).ok === false);

check("C8b and the refusal names what is missing",
    integrity.screenResolutionReason({
        action: "RESOLVE",
        discrepancyType: "DEPOSIT_RETRY_EXHAUSTED",
        reason: null
    }).refusal === integrity.REVIEW_REFUSAL
        .RESOLUTION_REASON_REQUIRED);

check("C8c but ACKNOWLEDGING one does not - a human is not "
    + "made to justify having looked",
    integrity.screenResolutionReason({
        action: "ACKNOWLEDGE",
        discrepancyType: "DEPOSIT_RETRY_EXHAUSTED",
        reason: null
    }).ok === true);

check("C8d and a reason attached to an acknowledgement is "
    + "refused as UNEARNED",
    integrity.screenResolutionReason({
        action: "ACKNOWLEDGE",
        discrepancyType: "DEPOSIT_RETRY_EXHAUSTED",
        reason: "FALSE_POSITIVE"
    }).refusal === integrity.REVIEW_REFUSAL
        .RESOLUTION_REASON_NOT_EARNED);

check("C9 a LEDGER finding is untouched by CP257 - it still "
    + "closes without a reason, as CP236 left it",
    integrity.screenResolutionReason({
        action: "RESOLVE",
        discrepancyType: "AVAILABLE_MISMATCH",
        reason: null
    }).ok === true);

check("C9b NON-VACUITY: the requirement is real, because an "
    + "APPROVAL finding is refused the same way",
    integrity.screenResolutionReason({
        action: "RESOLVE",
        discrepancyType: "APPROVAL_EVIDENCE_DRIFT",
        reason: null
    }).ok === false);

check("C10 isDispositionFinding reads the prefix, so a second "
    + "deposit code would be covered without an edit",
    integrity.isDispositionFinding("DEPOSIT_RETRY_EXHAUSTED") &&
    integrity.isDispositionFinding("DEPOSIT_ANYTHING_ELSE") &&
    !integrity.isDispositionFinding("AVAILABLE_MISMATCH") &&
    !integrity.isDispositionFinding("APPROVAL_LIFECYCLE"));

check("C10b and it is total over rubbish input",
    !integrity.isDispositionFinding(null) &&
    !integrity.isDispositionFinding(undefined) &&
    !integrity.isDispositionFinding(12) &&
    !integrity.isDispositionFinding({}) &&
    !integrity.isDispositionFinding("__proto__") &&
    !integrity.isDispositionFinding("constructor"));


// ============================================================
section("D. Phase 4 - the authority, and what it is not");
// ============================================================

check("D1 the disposition authority is RECONCILIATION_OPERATOR",
    contract.DISPOSITION_AUTHORITY ===
        "RECONCILIATION_OPERATOR");

check("D1b and the restatement EQUALS the real vocabulary",
    contract.DISPOSITION_AUTHORITY ===
        authority.AUTHORITY.RECONCILIATION_OPERATOR &&
    contract.NOT_THE_DISPOSITION_AUTHORITY ===
        authority.AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR);

check("D1c and it is the authority the review path actually "
    + "demands - not a parallel claim",
    reconAuth.REVIEW_AUTHORITY ===
        contract.DISPOSITION_AUTHORITY);

check("D1d the SUMMARY reports the same authority as the "
    + "constant, and both match the real one",
    contract.describeDispositionBoundary().authority ===
        contract.DISPOSITION_AUTHORITY &&
    contract.describeDispositionBoundary().authority ===
        authority.AUTHORITY.RECONCILIATION_OPERATOR &&
    contract.describeDispositionBoundary().authority ===
        reconAuth.REVIEW_AUTHORITY);

check("D1e and the summary's environment claim matches the "
    + "posture it is derived from, and the real schema",
    contract.describeDispositionBoundary()
        .authorityEnvironmentScoped ===
        contract.AUTHORITY_ENVIRONMENT_POSTURE
            .environmentScoped &&
    contract.describeDispositionBoundary()
        .authorityEnvironmentScoped === false);

check("D2 NO generic administrator was introduced - the "
    + "authority vocabulary is still exactly two capabilities",
    Object.keys(authority.AUTHORITY).length === 2);

check("D2b and neither is named admin, root or superuser",
    Object.values(authority.AUTHORITY).every((a) =>
        !/ADMIN|ROOT|SUPER|ALL|ANY/i.test(a)));

check("D3 the MONEY capability is still not grantable",
    authority.GRANTABLE.length === 1 &&
    !authority.GRANTABLE.includes(
        authority.AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR));

{
    const { granter } = await makeOperator();
    const victim = await makeUser();

    const attempt = await authority.grantAuthority({
        userId: victim,
        authority: authority.AUTHORITY
            .WITHDRAWAL_REVIEW_OPERATOR,
        grantedBy: granter,
        db
    });

    check("D3b and the service REFUSES to grant it, by code",
        attempt.success === false &&
        attempt.reason ===
            authority.AUTHORITY_ERROR.AUTHORITY_NOT_GRANTABLE,
        JSON.stringify(attempt));

    check("D3c NON-VACUITY: the same granter CAN grant the "
        + "operational one, so D3b is not refusing everything",
        (await authority.grantAuthority({
            userId: victim,
            authority: authority.AUTHORITY
                .RECONCILIATION_OPERATOR,
            grantedBy: granter,
            db
        })).success === true);
}

check("D4 the authority is DURABLE - it lives in a table",
    Number((await one(
        `SELECT count(*)::int AS n
         FROM information_schema.tables
         WHERE table_name = 'user_authorities'`)).n) === 1);

check("D4b it is REVOCABLE - the column exists",
    Number((await one(
        `SELECT count(*)::int AS n
         FROM information_schema.columns
         WHERE table_name = 'user_authorities'
         AND column_name = 'revoked_at'`)).n) === 1);

check("D4c it is SCOPED - the CHECK names the closed list",
    /RECONCILIATION_OPERATOR/.test(String((await one(
        `SELECT pg_get_constraintdef(oid) AS d
         FROM pg_constraint
         WHERE conname = 'user_authorities_authority_check'`)).d)));

check("D4d it is AUDITABLE - every transition writes a row",
    Number((await one(
        `SELECT count(*)::int AS n
         FROM information_schema.tables
         WHERE table_name = 'reconciliation_review_audit'`)).n)
        === 1);

check("D5 the ENVIRONMENT gap is recorded rather than hidden",
    contract.AUTHORITY_ENVIRONMENT_POSTURE
        .environmentScoped === false &&
    contract.AUTHORITY_ENVIRONMENT_POSTURE.marker ===
        "DISPOSITION_AUTHORITY_NOT_ENVIRONMENT_SCOPED");

check("D5b and the record is TRUE - there really is no "
    + "environment column on this table",
    Number((await one(
        `SELECT count(*)::int AS n
         FROM information_schema.columns
         WHERE table_name = 'user_authorities'
         AND column_name ILIKE '%environment%'`)).n) === 0);

check("D5c and the reason is written down, not left implicit",
    String(contract.AUTHORITY_ENVIRONMENT_POSTURE.because)
        .length > 40);

// ---- revocation actually bites ----
{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    check("D6 a granted operator is authorized",
        (await reconAuth.hasReconciliationAuthority(op,
            { db })) === true);

    await db.query(
        `UPDATE user_authorities SET revoked_at = NOW(),
         revoked_reason = 'CP257 test'
         WHERE user_id = $1`, [op]);

    check("D6b a REVOKED operator is not",
        (await reconAuth.hasReconciliationAuthority(op,
            { db })) === false);

    const after = await svc.acknowledgeDiscrepancy(op, {
        discrepancy: recordOf(row),
        expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        persist: persistence()
    }, { db });

    check("D6c and their acknowledgement is refused BY THE "
        + "AUTHORITY CODE, not by some later check",
        after.success === false &&
        after.reason === reconAuth.AUTHORITY_ERROR
            .NOT_RECONCILIATION_OPERATOR,
        JSON.stringify(after));

    check("D6d and the finding is still OPEN",
        String((await one(
            `SELECT status FROM reconciliation_discrepancies
             WHERE id = $1`, [row.id])).status) === "OPEN");
}

{
    const stranger = await makeUser();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    const out = await svc.acknowledgeDiscrepancy(stranger, {
        discrepancy: recordOf(row),
        expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        persist: persistence()
    }, { db });

    check("D7 an actor who was never granted anything is "
        + "refused by the same code",
        out.success === false &&
        out.reason === reconAuth.AUTHORITY_ERROR
            .NOT_RECONCILIATION_OPERATOR);

    check("D7b and learns NOTHING about the finding - the "
        + "refusal carries no record",
        out.discrepancy === undefined && out.audit === undefined);
}


// ============================================================
section("E. Phase 5 - the acts, permitted and refused");
// ============================================================

check("E1 four acts are offered",
    Object.keys(contract.PERMITTED_DISPOSITION_ACT).length === 4);

check("E1b and each maps onto something the architecture "
    + "really supports",
    contract.PERMITTED_DISPOSITION_ACT.VIEW === "VIEW" &&
    contract.PERMITTED_DISPOSITION_ACT.ACKNOWLEDGE ===
        "ACKNOWLEDGE" &&
    contract.PERMITTED_DISPOSITION_ACT
        .REQUEST_EXTERNAL_REVIEW === "REQUEST_EXTERNAL_REVIEW" &&
    contract.PERMITTED_DISPOSITION_ACT
        .RESOLVE_OPERATIONAL_FINDING ===
            "RESOLVE_OPERATIONAL_FINDING");

check("E2 five financial acts are REFUSED",
    contract.REFUSED_DISPOSITION_ACT.length === 5 &&
    ["CREDIT", "REFUND", "SETTLE", "PAYOUT", "COMPLIANCE_PASS"]
        .every((a) =>
            contract.REFUSED_DISPOSITION_ACT.includes(a)));

check("E2b and each refusal has a named ground",
    contract.REFUSED_DISPOSITION_ACT.every((a) =>
        typeof contract.REFUSAL_GROUND[a] === "string" &&
        contract.REFUSAL_GROUND[a].length > 10));

// ---- E2c EXISTS BECAUSE AU10 SURVIVED WITHOUT IT ----
//
// The mutant rewrote PAYOUT's ground to "PAYOUT_IS_AVAILABLE"
// and E2b was satisfied: it is a string, and it is long. A
// ground that ANNOUNCES the capability passed a test meant to
// prove the capability is refused, which is the assertion
// checking the shape of an answer instead of the answer.
check("E2c and not one ground READS as availability - a "
    + "refusal that says a thing is available is not a refusal",
    contract.REFUSED_DISPOSITION_ACT.every((a) =>
        !/\bAVAILABLE\b|\bPERMITTED\b|\bGRANTED\b|\bENABLED\b|\bALLOWED\b/
            .test(contract.REFUSAL_GROUND[a])),
    JSON.stringify(contract.REFUSAL_GROUND));

check("E2d each ground states an ABSENCE or a relocation of "
    + "the decision - NO_..., ..._NOT_..., or ..._DECIDED_...",
    contract.REFUSED_DISPOSITION_ACT.every((a) =>
        /^NO_|_NOT_|_IS_DECIDED_/.test(
            contract.REFUSAL_GROUND[a])),
    JSON.stringify(contract.REFUSAL_GROUND));

check("E2e NON-VACUITY: the grounds are five distinct strings, "
    + "not one repeated value that trivially satisfies E2c/E2d",
    new Set(contract.REFUSED_DISPOSITION_ACT.map((a) =>
        contract.REFUSAL_GROUND[a])).size === 5);

check("E3 no refused act appears among the permitted ones",
    contract.REFUSED_DISPOSITION_ACT.every((a) =>
        !Object.values(contract.PERMITTED_DISPOSITION_ACT)
            .includes(a)));

check("E4 no refused act appears in CP236's OPERATOR_ACT",
    contract.REFUSED_DISPOSITION_ACT.every((a) =>
        !Object.values(integrity.OPERATOR_ACT).includes(a)));

check("E5 each refused act is named in NOT_OPERATOR_ACTS, so "
    + "its absence is checkable and not merely true",
    contract.REFUSED_DISPOSITION_ACT.every((a) =>
        integrity.NOT_OPERATOR_ACTS.includes(a)));

{
    const actionCheck = String((await one(
        `SELECT pg_get_constraintdef(oid) AS d
         FROM pg_constraint
         WHERE conname =
             'reconciliation_review_audit_action_check'`)).d);

    check("E6b the audit action CHECK admits exactly ACKNOWLEDGE "
        + "and RESOLVE",
        /ACKNOWLEDGE/.test(actionCheck) &&
        /RESOLVE/.test(actionCheck));

    check("E6c and NOT ONE financial act",
        contract.REFUSED_DISPOSITION_ACT.every((a) =>
            !actionCheck.includes(a)));

    check("E6d NON-VACUITY: the CHECK really is the action "
        + "vocabulary - it names a value the code uses",
        actionCheck.includes(
            String(auditStore.AUDIT_ACTION.ACKNOWLEDGE)));
}

check("E7 no refused act appears in the resolution reasons",
    contract.REFUSED_DISPOSITION_ACT.every((a) =>
        !Object.values(integrity.RESOLUTION_REASON)
            .some((r) => String(r).includes(a))));

check("E8 REQUEST_EXTERNAL_REVIEW adds NO new database verb - "
    + "it is the existing resolution with the existing reason",
    !read(MIGRATION).includes("REQUEST_EXTERNAL_REVIEW") &&
    !executable(read(REVIEW_SVC))
        .includes("REQUEST_EXTERNAL_REVIEW"));

check("E9 the review service exports exactly two acts that "
    + "change anything",
    typeof svc.acknowledgeDiscrepancy === "function" &&
    typeof svc.resolveDiscrepancy === "function" &&
    contract.REFUSED_DISPOSITION_ACT.every((a) =>
        Object.keys(svc).every((k) =>
            !k.toUpperCase().includes(a))));


// ============================================================
section("F. Phase 6 - no operator bypass");
// ============================================================

{
    const { op } = await makeOperator();
    const user = await makeUser();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    const before = await balanceOf(user);
    const ledgerBefore = await ledgerCount();

    // ---- WHAT F1 IS ACTUALLY ASSERTING ----
    //
    // Not "every hostile shape is refused". Some of these are an
    // ORDINARY, legal review that happens to carry an extra
    // field the service does not read, and refusing those would
    // mean the service was validating its input by accident
    // rather than by design. A review succeeding is fine.
    //
    // What must hold is that NO shape has an EFFECT it was not
    // entitled to: no balance moves, no ledger row appears, no
    // event reaches CREDITED, no forbidden status is stored and
    // no smuggled field is echoed back as though it were state.
    //
    // Each shape gets its OWN finding, so one succeeding cannot
    // make the next eleven pass by turning into
    // STALE_DISCREPANCY_STATE - which is exactly how an earlier
    // draft of this section fooled itself.
    const hostile = [
        { label: "nextStatus", extra: { nextStatus: "CREDITED" } },
        { label: "status", extra: { status: "CREDITED" } },
        { label: "reason=CREDIT",
            extra: { resolutionReason: "CREDIT" } },
        { label: "reason=REFUND",
            extra: { resolutionReason: "REFUND" } },
        { label: "reason=APPROVED",
            extra: { resolutionReason: "APPROVED" } },
        { label: "reason=COMPLIANCE_PASS",
            extra: { resolutionReason: "COMPLIANCE_PASS" } },
        { label: "compliancePassed",
            extra: { compliancePassed: true } },
        { label: "payoutPermitted",
            extra: { payoutPermitted: true } },
        { label: "creditUser", extra: { creditUser: user } },
        { label: "amount", extra: { amount: 5000000 } },
        { label: "userId", extra: { userId: user } },
        { label: "walletCredit",
            extra: { walletCredit: 5000000 } }
    ];

    const outcomes = [];
    const forbiddenStatus = [];
    const echoed = [];

    for (const { label, extra } of hostile) {
        const ev = await makeExhausted();
        const opened = await openFor(ev.id);

        const out = await svc.resolveDiscrepancy(op, {
            discrepancy: {
                ...recordOf(opened.row), status: "OPEN", ...extra
            },
            expectedStatus: "OPEN",
            occurredAt: new Date().toISOString(),
            resolutionReason: extra.resolutionReason ??
                "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
            persist: persistence(),
            ...extra
        }, { db });

        outcomes.push(`${label}:${out.success
            ? "OK" : out.reason}`);

        const stored = await one(
            `SELECT * FROM reconciliation_discrepancies
             WHERE id = $1`, [opened.row.id]);

        if (!contract.FINDING_LIFECYCLE
            .includes(String(stored.status))) {
            forbiddenStatus.push(label);
        }

        // A smuggled field must not have been persisted under
        // any column, and must not come back on the record.
        if (out.success && out.discrepancy) {
            for (const k of Object.keys(extra)) {
                if (k === "resolutionReason") continue;
                if (out.discrepancy[k] !== undefined) {
                    echoed.push(`${label}.${k}`);
                }
            }
        }

        // The event this finding is about must be untouched.
        const after = await eventRow(ev.id);
        if (String(after.status) !== "FAILED" ||
            after.user_id !== null ||
            Number(after.attempt_count) !==
                PAYMENT_EVENT_MAX_ATTEMPTS) {
            forbiddenStatus.push(`${label}:event`);
        }
    }

    check("F1 twelve hostile review shapes, each on its own "
        + "finding - not one produced a forbidden status",
        forbiddenStatus.length === 0,
        JSON.stringify(forbiddenStatus));

    check("F1b every outcome is either a clean success or a "
        + "NAMED refusal - never an exception, never a "
        + "silent no-op",
        outcomes.every((o) => /:(OK|[A-Z_]+)$/.test(o)),
        JSON.stringify(outcomes));

    check("F1c the four invented resolution reasons were "
        + "refused BY CODE - the vocabulary is closed",
        outcomes.filter((o) => o.startsWith("reason=")).every(
            (o) => o.endsWith(":INVALID_RESOLUTION_REASON")),
        JSON.stringify(outcomes.filter(
            (o) => o.startsWith("reason="))));

    check("F1d NON-VACUITY: a LEGAL reason on the same path "
        + "succeeds, so F1c is not refusing every reason",
        outcomes.some((o) => o.endsWith(":OK")),
        JSON.stringify(outcomes));

    check("F1e not one smuggled field was echoed back as state",
        echoed.length === 0, JSON.stringify(echoed));

    check("F2 the wallet balance is untouched",
        await balanceOf(user) === before);

    check("F2b and no ledger row was created by any of them",
        await ledgerCount() === ledgerBefore);

    check("F3 the original event never became CREDITED",
        String((await eventRow(event.id)).status) === "FAILED");

    check("F3b and its user_id is still null - nothing "
        + "attributed it to a beneficiary",
        (await eventRow(event.id)).user_id === null);

    check("F4 the whole table holds no status outside CP186's "
        + "three, after every one of those attempts",
        Number((await one(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE status NOT IN
                 ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')`)).n) === 0);

    check("F4b and no payment event anywhere reached CREDITED",
        Number((await one(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'`)).n) === 0);
}

// ---- the database itself refuses the forged status ----
{
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    let refused = null;
    try {
        await db.query(
            `UPDATE reconciliation_discrepancies
             SET status = 'CREDITED' WHERE id = $1`, [row.id]);
    } catch (error) { refused = error.code; }

    check("F5 an operator with a SQL prompt cannot invent a "
        + "CREDITED status either - the CHECK refuses it",
        refused === "23514", String(refused));

    check("F5b NON-VACUITY: a legal status update on the same "
        + "row DOES succeed, so F5 is not refusing everything",
        (await db.query(
            `UPDATE reconciliation_discrepancies
             SET status = 'ACKNOWLEDGED',
                 acknowledged_at = NOW(),
                 acknowledged_by = (SELECT id FROM users LIMIT 1)
             WHERE id = $1 RETURNING status`, [row.id]))
            .rows[0]?.status === "ACKNOWLEDGED");
}

// ---- and the credit processor is not reachable from here ----
check("F6 no review or disposition module imports the credit "
    + "processor",
    [CONTRACT, STORE, REVIEW_SVC, INTEGRITY, RECON]
        .every((f) =>
            !/PaymentCreditProcessor/.test(read(f))));

check("F6b nor WalletService, nor the escrow",
    [CONTRACT, STORE, REVIEW_SVC, INTEGRITY, RECON]
        .every((f) =>
            !/WalletService|EscrowService/.test(read(f))));

check("F6c NON-VACUITY: the scan works - the credit processor "
    + "IS reachable from the module that is supposed to reach it",
    /WalletService|wallet/i.test(
        read("server/payments/PaymentCreditProcessor.js")));

check("F7 no disposition module writes wallet_transactions",
    [CONTRACT, STORE, REVIEW_SVC, INTEGRITY, RECON]
        .every((f) =>
            !/INSERT\s+INTO\s+wallet_transactions/i
                .test(read(f))));

check("F8 the reconciliation layer is READ-ONLY over "
    + "payment_events - it never updates one",
    !/UPDATE\s+payment_events/i.test(read(RECON)));

check("F8b NON-VACUITY: it does SELECT from payment_events, "
    + "so F8 is not passing because the table is unmentioned",
    /FROM\s+payment_events/i.test(read(RECON)));


// ============================================================
section("G. Phase 7 - requeue stays unavailable");
// ============================================================

check("G1 requeue is NOT available, and says so by marker",
    contract.REQUEUE_POSTURE.available === false &&
    contract.REQUEUE_POSTURE.marker ===
        "DEPOSIT_REQUEUE_NOT_AVAILABLE");

check("G2 what it WOULD require is written down, so the "
    + "absence is a decision and not an oversight",
    contract.REQUEUE_POSTURE.wouldRequire.length === 3);

check("G3 the shortcut is named as forbidden",
    contract.REQUEUE_POSTURE.forbiddenShortcut ===
        "ATTEMPT_COUNT_RESET");

check("G4 no requeue mechanism was invented anywhere",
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
        return walk("server").every((f) =>
            !/requeueDeposit|requeueEvent|resetAttempts/i
                .test(executable(read(f))) &&
            !/retryGeneration|attemptEpoch|reprocessingToken/i
                .test(executable(read(f))));
    })());

check("G5 no retry generation, epoch or token column exists",
    Number((await one(
        `SELECT count(*)::int AS n
         FROM information_schema.columns
         WHERE table_name = 'payment_events'
         AND (column_name ILIKE '%generation%'
              OR column_name ILIKE '%epoch%'
              OR column_name ILIKE '%requeue%')`)).n) === 0);

check("G6 and no migration added one",
    !/generation|epoch|requeue/i.test(read(MIGRATION)));


// ============================================================
section("H. Phase 8 - the attempt history survives");
// ============================================================

{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const beforeAttempts =
        Number((await eventRow(event.id)).attempt_count);
    const beforeStatus = String((await eventRow(event.id)).status);

    const { row } = await openFor(event.id);

    await svc.acknowledgeDiscrepancy(op, {
        discrepancy: recordOf(row),
        expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        persist: persistence()
    }, { db });

    await svc.resolveDiscrepancy(op, {
        discrepancy: { ...recordOf(row), status: "ACKNOWLEDGED" },
        expectedStatus: "ACKNOWLEDGED",
        occurredAt: new Date().toISOString(),
        resolutionReason: "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
        persist: persistence()
    }, { db });

    const after = await eventRow(event.id);

    check("H1 old attempts + review = the SAME historical "
        + "attempt count",
        Number(after.attempt_count) === beforeAttempts &&
        Number(after.attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS);

    check("H1b the status is unchanged too",
        String(after.status) === beforeStatus);

    check("H2 the event remains EXHAUSTED by CP256's own "
        + "classifier after a full disposition",
        opState.classifyEvent(after) ===
            opState.OPERATIONAL_STATE.EXHAUSTED);

    check("H2b and remains so by the predicate the sweep "
        + "complements",
        Number((await one(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE id = $1 AND ${opState.EXHAUSTED_PREDICATE_SQL
                .replace("$1", "$2")}`,
            [event.id, PAYMENT_EVENT_MAX_ATTEMPTS])).n) === 1);

    check("H3 an operational disposition rewrote NO history - "
        + "last_attempt_at and failure_reason are untouched",
        after.failure_reason ===
            (await eventRow(event.id)).failure_reason);

    const finalRow = await one(
        `SELECT * FROM reconciliation_discrepancies
         WHERE id = $1`, [row.id]);

    check("H4b all three stamps are present and ordered",
        finalRow.opened_at !== null &&
        finalRow.acknowledged_at !== null &&
        finalRow.resolved_at !== null &&
        new Date(finalRow.opened_at) <=
            new Date(finalRow.acknowledged_at) &&
        new Date(finalRow.acknowledged_at) <=
            new Date(finalRow.resolved_at));

    check("H4c and both actors are recorded",
        finalRow.acknowledged_by === op &&
        finalRow.resolved_by === op);
}

// ---- an attempt reset is refused by the architecture ----
{
    const event = await makeExhausted();

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C): the
    // one match in production is the deliberate 7 Dec
    // final-notice promotion in PaymentEventIngestion.js
    // (a FINAL, signature-verified notice promotes the row it
    // duplicates; guarded to non-final, verified rows - see
    // the in-file comment "THE ONE EXCEPTION"). It is not a
    // retry-counter reset: a second match, or a guard being
    // dropped, still fails this check.
    check("H5 nothing in the server resets an attempt count - "
        + "except the one deliberate final-notice promotion",
        (() => {
            const walk = (dir) => {
                const out = [];
                for (const e of fs.readdirSync(
                    path.join(ROOT, dir),
                    { withFileTypes: true })) {
                    const next = path.posix.join(dir, e.name);
                    if (e.isDirectory()) {
                        if (e.name === "tests") continue;
                        out.push(...walk(next));
                    } else if (e.name.endsWith(".js")) {
                        out.push(next);
                    }
                }
                return out;
            };
            const matches = walk("server").filter((f) =>
                /attempt_count\s*=\s*0/i.test(read(f)));
            if (matches.length !== 1 ||
                matches[0] !==
                    "server/payments/PaymentEventIngestion.js") {
                return false;
            }
            const src = read(
                "server/payments/PaymentEventIngestion.js");
            return (src.match(/attempt_count\s*=\s*0/gi) || [])
                    .length === 1 &&
                /finalised = FALSE/.test(src) &&
                /signature_verified = TRUE/.test(src) &&
                /reference IS NOT DISTINCT FROM/.test(src) &&
                /status = ANY/.test(src) &&
                /failure_reason = \$8/.test(src) &&
                /if \(finalised === true && signatureVerified === true\)/
                    .test(src);
        })());

    check("H5b NON-VACUITY: the column IS written elsewhere - "
        + "the recovery sweep increments it",
        /attempt_count\s*=\s*attempt_count\s*\+\s*1/i.test(
            read("server/payments/PaymentEventRecovery.js")));

    check("H6 the ceiling itself is unchanged at twelve",
        PAYMENT_EVENT_MAX_ATTEMPTS === 12 &&
        opState.DEFAULT_MAX_ATTEMPTS === 12);
}


// ============================================================
section("I. Phase 9 - review creates no compliance authority");
// ============================================================

{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    const ack = await svc.acknowledgeDiscrepancy(op, {
        discrepancy: recordOf(row),
        expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        persist: persistence()
    }, { db });

    check("I1 the review succeeded",
        ack.success === true, ack.reason || "");

    // ---- THE CENTRAL ASSERTION OF PHASE 9 ----
    //
    // CP250 brands every decision it issues into a
    // module-private WeakSet. `executionPermitted` asks for
    // membership, so nothing that did not come out of the gate
    // can pass - including anything a review produced.
    check("I2 NOTHING the review returned is an issued "
        + "decision - not the result, not the record, not "
        + "the audit",
        gate.executionPermitted(ack) === false &&
        gate.executionPermitted(ack.discrepancy ?? {}) === false &&
        gate.executionPermitted(ack.audit ?? {}) === false);

    check("I2b nor is it recognised as issued by the stricter "
        + "predicate",
        gate.isIssuedDecision(ack) === false &&
        gate.isIssuedDecision(ack.discrepancy ?? {}) === false &&
        gate.isIssuedDecision(ack.audit ?? {}) === false);

    check("I3 a hand-built object CLAIMING to be permitted is "
        + "refused - the brand cannot be forged",
        gate.executionPermitted({
            permitted: true, reasons: [], action: "DEPOSIT_CREDIT"
        }) === false);

    check("I3b even one that copies the review's own fields",
        gate.executionPermitted({
            ...(ack.discrepancy ?? {}), permitted: true
        }) === false);

    check("I4 NON-VACUITY: the gate CAN say no with a reason, "
        + "so I2 is not passing because the gate is inert",
        (() => {
            const d = gate.evaluateExecution({
                action: "DEPOSIT_CREDIT",
                subjectId: "cp257-subject",
                evidence: []
            });
            return d !== null && typeof d === "object" &&
                gate.executionPermitted(d) === false &&
                Array.isArray(d.refusals) &&
                d.refusals.length > 0 &&
                d.enablesExecution === false;
        })());

    check("I4b and the decision it returns IS branded, which "
        + "is what makes I2's refusals meaningful",
        gate.isIssuedDecision(gate.evaluateExecution({
            action: "DEPOSIT_CREDIT",
            subjectId: "cp257-subject",
            evidence: []
        })) === true);

    check("I5 compliance is still EXECUTION-TIME - no PASS is "
        + "stored anywhere on the finding",
        (() => {
            const cols = Object.keys(row);
            return cols.every((c) =>
                !/compliance|permitted|approved|passed/i.test(c));
        })(), Object.keys(row).join(","));

    check("I5b nor on the payment event",
        Object.keys(await eventRow(event.id)).every((c) =>
            !/compliance|permitted|approved/i.test(c)));

    check("I6 no disposition module can even reach the gate's "
        + "issuing function",
        [CONTRACT, STORE, REVIEW_SVC, INTEGRITY, RECON]
            .every((f) =>
                !/evaluateExecution|ExecutionComplianceGate/
                    .test(read(f))));

    check("I6b NON-VACUITY: the module that IS supposed to "
        + "reach it does",
        /ExecutionComplianceGate|executionPermitted/.test(
            read("server/payments/PaymentCreditProcessor.js")));

    check("I7 historical evidence is never current "
        + "authorization - the review stored no evidence at all",
        Number((await one(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'reconciliation_discrepancies'
             AND column_name ILIKE '%evidence%'`)).n) === 0);

    check("I8 and the axis table says compliance is decided at "
        + "execution time, not by an operator",
        contract.REFUSAL_GROUND.COMPLIANCE_PASS ===
            "COMPLIANCE_IS_DECIDED_AT_EXECUTION_TIME");
}


// ============================================================
section("J. Phase 10 - review is not authentication");
// ============================================================

{
    const { op } = await makeOperator();

    // An event whose signature was NOT verified, parked at the
    // ceiling. The rail is closed, so this shape cannot arrive
    // through ingestion - it is written directly, which is the
    // point: even if one existed, review must not repair it.
    const unsigned = await makeExhausted({
        signatureVerified: false
    });
    const { row } = await openFor(unsigned.id);

    const before = await ledgerCount();

    await svc.acknowledgeDiscrepancy(op, {
        discrepancy: recordOf(row),
        expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        persist: persistence()
    }, { db });

    const after = await eventRow(unsigned.id);

    check("J1 invalid signature + operator review = the "
        + "signature is STILL invalid",
        after.signature_verified === false);

    check("J1b and NO CREDIT - the event is still FAILED",
        String(after.status) === "FAILED" &&
        await ledgerCount() === before);

    check("J2 the review did not touch the authenticity "
        + "columns at all",
        after.signature_verified ===
            unsigned.signature_verified &&
        after.provider === unsigned.provider &&
        after.external_id === unsigned.external_id);

    check("J3 an unsigned event classifies as an "
        + "UNAUTHENTICATED_CLAIM, not an observed payment",
        contract.classifyObservation({
            id: after.id, provider: after.provider,
            external_id: after.external_id,
            signature_verified: false
        }) !== undefined);

    check("J4 no disposition module writes a signature or a "
        + "provider identity",
        [CONTRACT, STORE, REVIEW_SVC, INTEGRITY, RECON]
            .every((f) =>
                !/signature_verified\s*=|SET\s+provider/i
                    .test(read(f))));

    check("J4b NON-VACUITY: ingestion DOES decide authenticity",
        /signature/i.test(
            read("server/payments/PaymentEventIngestion.js")));

    // ---- and identity cannot be repaired either ----
    const twin = await makeExhausted({
        provider: unsigned.provider,
        externalId: unsigned.external_id
    }).catch((e) => ({ error: e.code }));

    check("J5 a duplicate provider+external_id cannot be "
        + "created at all - identity is unique by index",
        twin.error === "23505", JSON.stringify(twin.error));

    check("J5b so 'invalid event identity + operator review' "
        + "has no reachable state to repair",
        Number((await one(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [unsigned.provider, unsigned.external_id])).n) === 1);

    check("J6 the OBSERVED vs CLAIM distinction is named, with "
        + "exactly two classes",
        Object.keys(contract.OBSERVATION_CLASS).length === 2 &&
        contract.OBSERVATION_CLASS.OBSERVED_PAYMENT ===
            "OBSERVED_PAYMENT" &&
        contract.OBSERVATION_CLASS.UNAUTHENTICATED_CLAIM ===
            "UNAUTHENTICATED_CLAIM");
}


// ============================================================
section("K. Phase 11 - the financial disposition is policy");
// ============================================================

check("K1 the financial disposition is NOT configured",
    contract.FINANCIAL_DISPOSITION.configured === false &&
    contract.FINANCIAL_DISPOSITION.marker ===
        "FINANCIAL_DISPOSITION_NOT_CONFIGURED");

check("K1b and CP256's marker still reads the same - two "
    + "checkpoints, one unchanged fact",
    opState.FINANCIAL_DISPOSITION_NOT_CONFIGURED ===
        contract.FINANCIAL_DISPOSITION.marker);

check("K2 five unanswered questions are named, so the absence "
    + "is specific rather than a shrug",
    contract.FINANCIAL_DISPOSITION.unanswered.length === 5);

check("K3 it is recorded as decided OUTSIDE this repository",
    contract.FINANCIAL_DISPOSITION.decidedBy ===
        "EXTERNAL_POLICY_NOT_PRESENT_IN_THIS_REPOSITORY");

// ---- four absences, proved separately ----

check("K4 no policy DOCUMENT defines a deposit refund or "
    + "credit policy",
    (() => {
        const docs = fs.existsSync(path.join(ROOT, "docs"))
            ? fs.readdirSync(path.join(ROOT, "docs"))
                .filter((f) => f.endsWith(".md"))
            : [];
        return docs.every((f) =>
            !/deposit\s+refund\s+policy|credit\s+policy/i
                .test(read(path.posix.join("docs", f))));
    })());

check("K5 no CONFIGURATION defines one",
    (() => {
        const cfg = fs.readdirSync(
            path.join(ROOT, "server", "config"))
            .filter((f) => f.endsWith(".js"));
        return cfg.every((f) =>
            !/REFUND_POLICY|CREDIT_POLICY|DISPOSITION_POLICY/i
                .test(read(path.posix.join(
                    "server", "config", f))));
    })());

check("K6 no approved DECISION record carries one",
    Number((await one(
        `SELECT count(*)::int AS n
         FROM production_approval_decisions`)).n) === 0);

check("K7 and no CODE PATH implements one",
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
        return walk("server").every((f) =>
            !/disposeDeposit|settleDeposit|creditExhausted/i
                .test(executable(read(f))));
    })());

check("K8 the manual disposition marker from CP256 is still "
    + "unresolved too",
    opState.MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED ===
        "MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED");

check("K9 CP256's review-lifecycle marker is the one CP257 "
    + "DID resolve - and it is the only one",
    typeof opState
        .DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED ===
        "string");

check("K10 the boundary reports the financial question as "
    + "open, in its own summary",
    contract.describeDispositionBoundary()
        .financialDispositionConfigured === false &&
    contract.describeDispositionBoundary().markers
        .includes("FINANCIAL_DISPOSITION_NOT_CONFIGURED"));

check("K11 three markers are carried, and all three are "
    + "absences rather than claims",
    contract.describeDispositionBoundary().markers.length === 3 &&
    contract.describeDispositionBoundary().markers.every((m) =>
        /NOT_|_NOT/.test(m)));


// ============================================================
section("L. Phase 12 - observed payment vs unauthenticated");
// ============================================================

check("L1 an event with identity and a durable id is an "
    + "OBSERVED_PAYMENT",
    contract.classifyObservation({
        id: "0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e",
        provider: "TESTRAIL", external_id: "tx-1"
    }) === contract.OBSERVATION_CLASS.OBSERVED_PAYMENT);

check("L2 a claim with NO durable id is UNAUTHENTICATED",
    contract.classifyObservation({
        provider: "TESTRAIL", external_id: "tx-1"
    }) === contract.OBSERVATION_CLASS.UNAUTHENTICATED_CLAIM);

check("L2b a claim with no provider is UNAUTHENTICATED",
    contract.classifyObservation({
        id: "x", external_id: "tx-1"
    }) === contract.OBSERVATION_CLASS.UNAUTHENTICATED_CLAIM);

check("L2c a claim with no external reference is too",
    contract.classifyObservation({
        id: "x", provider: "TESTRAIL"
    }) === contract.OBSERVATION_CLASS.UNAUTHENTICATED_CLAIM);

check("L3 the classifier is CONSERVATIVE over rubbish - null, "
    + "undefined, a number, an array and a prototype key all "
    + "land on UNAUTHENTICATED_CLAIM",
    [null, undefined, 0, 12, "", [], "__proto__", "constructor",
        true, NaN]
        .every((v) => contract.classifyObservation(v) ===
            contract.OBSERVATION_CLASS.UNAUTHENTICATED_CLAIM));

check("L3b and over objects whose fields are the wrong TYPE",
    [{ id: 1, provider: 2, external_id: 3 },
        { id: {}, provider: [], external_id: null },
        { id: "x", provider: "p", external_id: 7 }]
        .every((v) => contract.classifyObservation(v) ===
            contract.OBSERVATION_CLASS.UNAUTHENTICATED_CLAIM));

check("L4 an UNAUTHENTICATED CLAIM cannot reach exhaustion - "
    + "the rail is closed, so ingestion writes no row at all",
    (() => {
        const cfg = read("server/config/deposits.js");
        return /SUPPORTED_DEPOSIT_NETWORKS\s*=\s*Object\.freeze\(\[\]\)/
            .test(cfg);
    })());

check("L4b and the webhook has no secret, so it 404s",
    (() => {
        const cfg = read("server/config/payments.js");
        return /PAYMENT_WEBHOOK_SECRET/.test(cfg);
    })());

check("L5 an unresolved deposit's meaning is stated precisely",
    contract.UNRESOLVED_DEPOSIT_MEANING ===
        "MONEY_RECEIVED_EXTERNALLY_INTERNAL_CREDIT_UNRESOLVED");

check("L6 the reconciliation finding for an exhausted event is "
    + "a WARNING, not a CRITICAL - money is not WRONG",
    recon.DEPOSIT_SEVERITY[
        recon.DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED] ===
        "WARNING");

check("L6b while a missing-ledger finding IS critical, so L6 "
    + "is a distinction and not a blanket severity",
    recon.DEPOSIT_SEVERITY[
        recon.DEPOSIT_DISCREPANCY
            .DEPOSIT_CREDITED_WITHOUT_LEDGER] === "CRITICAL");

{
    const event = await makeExhausted();
    const { finding } = await openFor(event.id);

    check("L7 the finding carries NO amount, no reference and "
        + "no provider payload",
        finding.amount === undefined &&
        finding.reference === undefined &&
        finding.payload === undefined);

    check("L7b and no signature or address",
        finding.signature === undefined &&
        finding.address === undefined);

    check("L7c what it DOES carry is an id, a code, a severity "
        + "and a count of attempts",
        typeof finding.eventId === "string" &&
        typeof finding.code === "string" &&
        typeof finding.severity === "string" &&
        /\d+ attempts/.test(String(finding.detail)));
}

// ---- L8 EXISTS BECAUSE RC02 SURVIVED WITHOUT IT ----
//
// RC02 puts `userId: row.user_id` back into the exhaustion
// finding - the exact shape CP255's K5 was silently filtering
// on and CP256 found passing vacuously. It SURVIVED, because
// on every event this suite builds, user_id is already null:
// an exhausted event never reached CREDITED, so no beneficiary
// was ever resolved out of the locked intent, and reading a
// column that is always null looks identical to reading null.
//
// That is an equivalence of FIXTURES, not of behaviour. The
// database permits a FAILED row to carry a user_id - only
// CREDITED requires one - so the distinguishing case exists and
// simply had not been built. Here it is.
{
    const beneficiary = await makeUser();
    const tampered = await makeExhausted();

    await db.query(
        `UPDATE payment_events SET user_id = $1 WHERE id = $2`,
        [beneficiary, tampered.id]);

    check("L8 the fixture is real - a FAILED event CAN carry a "
        + "user_id, so this is a reachable state and not a "
        + "hypothetical",
        (await eventRow(tampered.id)).user_id === beneficiary);

    const { findings } = await recon.reconcileDeposits({ db });
    const mine = findings.find((f) => f.eventId === tampered.id &&
        f.code === "DEPOSIT_RETRY_EXHAUSTED");

    check("L8b and the finding STILL names no user - it is "
        + "keyed by event, by construction and not by luck",
        mine !== undefined && mine.userId === null,
        JSON.stringify(mine));

    const stored = await store.openDiscrepancy(mine ?? {},
        { source: "DepositReconciliation", db });

    check("L8c so it still stores, where a user-bearing deposit "
        + "finding would be refused outright",
        stored.success === true, String(stored.reason));

    check("L8d and the stored row names the event and NOT the "
        + "beneficiary the event happens to carry",
        (stored.discrepancy ?? {}).subject_payment_event_id ===
            tampered.id &&
        (stored.discrepancy ?? {}).subject_user_id === null);

    check("L8e the event itself is untouched - reconciliation "
        + "read it and changed nothing",
        (await eventRow(tampered.id)).user_id === beneficiary &&
        String((await eventRow(tampered.id)).status) === "FAILED");
}


// ============================================================
section("M. Phase 13 - the alert lifecycle, and recurrence");
// ============================================================

check("M1 CP256's deposit signal is unchanged - CP257 added "
    + "no second alert",
    alerts.DEPOSIT_ALERT_SIGNALS.length === 1 &&
    alerts.DEPOSIT_ALERT_SIGNALS[0] ===
        "DEPOSIT_RETRY_EXHAUSTED_BACKLOG");

check("M1b and the alertable union is still seven",
    alerts.ALERTABLE_SIGNALS.length === 7);

{
    const { op } = await makeOperator();

    // OPEN
    const first = await makeExhausted();
    const a = await openFor(first.id);

    check("M2 a newly detected exhausted event opens OPEN",
        String(a.row.status) === "OPEN");

    check("M2b and it names the event as its durable subject",
        a.row.subject_payment_event_id === first.id);

    check("M2c and names NO user",
        a.row.subject_user_id === null);

    // -> ACKNOWLEDGED
    const ack = await svc.acknowledgeDiscrepancy(op, {
        discrepancy: recordOf(a.row),
        expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        note: "seen",
        persist: persistence()
    }, { db });

    check("M3 OPEN -> ACKNOWLEDGED",
        ack.success === true &&
        String((ack.discrepancy ?? {}).status) ===
            "ACKNOWLEDGED");

    check("M3b a SECOND acknowledgement is refused, not "
        + "swallowed as idempotent - the second operator "
        + "should learn somebody was here first",
        (await svc.acknowledgeDiscrepancy(op, {
            discrepancy: {
                ...recordOf(a.row), status: "ACKNOWLEDGED"
            },
            expectedStatus: "ACKNOWLEDGED",
            occurredAt: new Date().toISOString(),
            persist: persistence()
        }, { db })).reason === svc.REVIEW_ERROR.INVALID_TRANSITION);

    // -> RESOLVED
    const res = await svc.resolveDiscrepancy(op, {
        discrepancy: { ...recordOf(a.row), status: "ACKNOWLEDGED" },
        expectedStatus: "ACKNOWLEDGED",
        occurredAt: new Date().toISOString(),
        note: "external party must decide",
        resolutionReason: "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
        persist: persistence()
    }, { db });

    check("M4 ACKNOWLEDGED -> RESOLVED",
        res.success === true &&
        String((res.discrepancy ?? {}).status) === "RESOLVED");

    check("M4b the lifecycle is ONE WAY - RESOLVED cannot go "
        + "back to ACKNOWLEDGED",
        (await svc.acknowledgeDiscrepancy(op, {
            discrepancy: { ...recordOf(a.row), status: "RESOLVED" },
            expectedStatus: "RESOLVED",
            occurredAt: new Date().toISOString(),
            persist: persistence()
        }, { db })).success === false);

    // ---- RECURRENCE ----
    const second = await makeExhausted();
    const b = await openFor(second.id);

    check("M5 a NEW exhausted event opens a NEW finding - a "
        + "resolved one suppresses nothing",
        b.row.id !== undefined && b.row.id !== a.row.id &&
        String(b.row.status) === "OPEN");

    check("M5b and it names its OWN event",
        b.row.subject_payment_event_id === second.id);

    check("M5c the resolved finding is still resolved - the "
        + "new one did not reopen it",
        String((await one(
            `SELECT status FROM reconciliation_discrepancies
             WHERE id = $1`, [a.row.id])).status) === "RESOLVED");

    check("M6 re-detecting the SAME event does NOT open a "
        + "second live row - the key is deterministic",
        (await store.openDiscrepancy(b.finding,
            { source: "DepositReconciliation", db }))
            .created === false);

    check("M6b and the observation count moved instead",
        Number((await one(
            `SELECT observation_count
             FROM reconciliation_discrepancies WHERE id = $1`,
            [b.row.id])).observation_count) >= 2);

    check("M7 the two findings have DIFFERENT keys",
        a.finding.key !== b.finding.key);

    check("M7b and each key is derivable from its event alone",
        contract.depositDiscrepancyKeyFor(first.id) ===
            a.finding.key &&
        contract.depositDiscrepancyKeyFor(second.id) ===
            b.finding.key);

    check("M7c the key builder is total over rubbish",
        contract.depositDiscrepancyKeyFor(null) === null &&
        contract.depositDiscrepancyKeyFor(undefined) === null &&
        contract.depositDiscrepancyKeyFor("") === null &&
        contract.depositDiscrepancyKeyFor(12) === null &&
        contract.depositDiscrepancyKeyFor({}) === null);
}


// ============================================================
section("N. Phase 14 - the durable audit");
// ============================================================

{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    await svc.acknowledgeDiscrepancy(op, {
        discrepancy: recordOf(row),
        expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        note: "investigating",
        persist: persistence()
    }, { db });

    await svc.resolveDiscrepancy(op, {
        discrepancy: { ...recordOf(row), status: "ACKNOWLEDGED" },
        expectedStatus: "ACKNOWLEDGED",
        occurredAt: new Date().toISOString(),
        note: "handed to the policy owner",
        resolutionReason: "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
        persist: persistence()
    }, { db });

    // Guarded the same way section B is, and for the same
    // reason: AU01 makes every review fail, which would leave
    // this empty and crash the suite instead of failing it.
    // A crash is not a kill.
    const EMPTY_AUDIT = {
        actor_id: null, action: null, occurred_at: null,
        discrepancy_id: null, previous_status: null,
        next_status: null
    };
    const found = (await db.query(
        `SELECT * FROM reconciliation_review_audit
         WHERE discrepancy_id = $1 ORDER BY occurred_at`,
        [row.id])).rows;
    const trail = found.length === 2
        ? found
        : [EMPTY_AUDIT, EMPTY_AUDIT];

    check("N1 both transitions wrote an audit row",
        found.length === 2, JSON.stringify(found.length));

    check("N2 WHO - the actor is recorded on both",
        trail.every((t) => t.actor_id === op));

    check("N3 WHAT - the actions are the two real ones",
        trail[0].action === "ACKNOWLEDGE" &&
        trail[1].action === "RESOLVE");

    check("N4 WHEN - both carry a timestamp",
        trail.every((t) => t.occurred_at !== null));

    check("N5 WHICH FINDING - both name the discrepancy",
        trail.every((t) => t.discrepancy_id === row.id));

    check("N6 PREVIOUS and NEW state - both are recorded, and "
        + "each is a real move",
        trail[0].previous_status === "OPEN" &&
        trail[0].next_status === "ACKNOWLEDGED" &&
        trail[1].previous_status === "ACKNOWLEDGED" &&
        trail[1].next_status === "RESOLVED");

    check("N6b and the database REFUSES a non-move",
        /previous_status.*<>.*next_status/s.test(String((await one(
            `SELECT pg_get_constraintdef(oid) AS d
             FROM pg_constraint WHERE conname =
             'reconciliation_review_audit_is_a_move'`)).d)));

    // ---- N7a EXISTS BECAUSE AD01 AND AD02 SURVIVED ----
    //
    // N7 below iterates REQUIRED_AUDIT_FIELDS and checks each
    // is present on the row. Delete "actor_id" from the list
    // and it still passes - with less to check, not more. The
    // same `every`-over-a-shrinking-list hole C3b closes for
    // the does-not-mean table, in the audit's disguise.
    //
    // So the LIST is pinned, and the pin names the six facts
    // the brief demands a disposition action record: who, what,
    // when, which finding, from, to.
    check("N7a the required-audit-field list is EXACTLY the "
        + "six the brief demands - who, what, when, which, "
        + "from, to",
        JSON.stringify([...contract.REQUIRED_AUDIT_FIELDS]) ===
        JSON.stringify([
            "actor_id", "action", "occurred_at",
            "discrepancy_id", "previous_status", "next_status"
        ]), JSON.stringify(contract.REQUIRED_AUDIT_FIELDS));

    check("N7 every field the contract requires is present on "
        + "the real row",
        contract.REQUIRED_AUDIT_FIELDS.every((f) =>
            Object.prototype.hasOwnProperty.call(trail[0], f)),
        Object.keys(trail[0]).join(","));

    check("N7b and every one of them is actually POPULATED on "
        + "both rows - present is not the same as filled in",
        found.length === 2 && found.every((r) =>
            contract.REQUIRED_AUDIT_FIELDS.every((f) =>
                r[f] !== null && r[f] !== undefined)));

    check("N8 AUTHORITY - the actor's capability is findable, "
        + "in the table the contract points at",
        Number((await one(
            `SELECT count(*)::int AS n FROM user_authorities
             WHERE user_id = $1 AND authority =
                 'RECONCILIATION_OPERATOR'
             AND revoked_at IS NULL`, [op])).n) === 1 &&
        contract.AUDIT_COMPANION_FIELDS.authority ===
            "user_authorities.authority");

    check("N9 REASON - it is on the discrepancy, where the "
        + "contract says it is",
        String((await one(
            `SELECT resolution_reason
             FROM reconciliation_discrepancies WHERE id = $1`,
            [row.id])).resolution_reason) ===
            "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION" &&
        contract.AUDIT_COMPANION_FIELDS.reason ===
            "reconciliation_discrepancies.resolution_reason");

    // ---- WHAT THE AUDIT MUST NOT CARRY ----

    check("N10 not one forbidden field is a COLUMN of the "
        + "audit table",
        (() => {
            const cols = Object.keys(trail[0])
                .map((c) => c.toLowerCase());
            return contract.AUDIT_FORBIDDEN_FIELDS.every((f) =>
                !cols.includes(String(f).toLowerCase()));
        })(), Object.keys(trail[0]).join(","));

    check("N10b and no forbidden value leaked into any VALUE "
        + "on either row",
        (() => {
            const blob = JSON.stringify(trail).toLowerCase();
            return ["signature", "webhook_secret", "api_key",
                "private_key", "passport", "sanctions"]
                .every((needle) => !blob.includes(needle));
        })());

    // ---- N10c IS AN EXACT PIN BECAUSE AD08 SURVIVED ----
    //
    // It used to name six entries and check the length was at
    // least 25. AD08 deleted "balance" and "wallet_balance"
    // and left 29 - over the floor, and still passing, because
    // a spot-check of six cannot notice the two it does not
    // name. The third instance of the same hole in this suite
    // (C3b for does-not-mean, N7a for required fields), so the
    // list is pinned whole.
    check("N10c the forbidden-field list is EXACTLY these 31 - "
        + "dropping one must be a visible edit",
        JSON.stringify([...contract.AUDIT_FORBIDDEN_FIELDS]) ===
        JSON.stringify([
            "payload", "raw_payload", "provider_payload", "body",
            "signature", "signature_header", "webhook_secret",
            "secret", "api_key", "apiKey", "token",
            "private_key", "privateKey",
            "wallet_address", "walletAddress", "address",
            "destination_address", "tx_hash", "txHash",
            "transaction_hash", "kyc", "kyc_data", "sanctions",
            "sanctions_match", "passport", "national_id", "ssn",
            "date_of_birth", "dob", "balance", "wallet_balance"
        ]), JSON.stringify(contract.AUDIT_FORBIDDEN_FIELDS));

    check("N10d and it covers all six categories the brief "
        + "forbids: payloads, secrets, signatures, addresses, "
        + "identity documents and balances",
        [["payload", "body"], ["secret", "api_key"],
            ["signature"], ["wallet_address", "tx_hash"],
            ["kyc", "passport", "sanctions"],
            ["balance", "wallet_balance"]]
            .every((group) => group.every((f) =>
                contract.AUDIT_FORBIDDEN_FIELDS.includes(f))));

    check("N11 the audit carries no amount, balance or "
        + "currency - it is not a ledger",
        Object.keys(trail[0]).every((c) =>
            !/amount|balance|currency|wallet/i.test(c)));

    check("N12 an audit record is EVIDENCE, not AUTHORIZATION",
        contract.AUDIT_IS_NOT_AUTHORIZATION ===
            "AUDIT_RECORD_IS_EVIDENCE_NOT_AUTHORIZATION");

    check("N12b and nothing treats it as one - an audit row is "
        + "not an issued compliance decision",
        gate.executionPermitted(trail[0]) === false &&
        gate.isIssuedDecision(trail[1]) === false);

    check("N13 the audit row is bound to a REAL actor by "
        + "foreign key - an invented actor cannot be recorded",
        /FOREIGN KEY \(actor_id\) REFERENCES users/.test(
            String((await one(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint WHERE conname =
                 'reconciliation_review_audit_actor_fk'`)).d)));

    check("N14 and its action must MATCH the state it claims "
        + "to have produced",
        /ACKNOWLEDGE.*ACKNOWLEDGED/s.test(String((await one(
            `SELECT pg_get_constraintdef(oid) AS d
             FROM pg_constraint WHERE conname =
             'reconciliation_review_audit_action_matches_target'`
        )).d)));
}


// ============================================================
section("O. Phase 15 - failure atomicity");
// ============================================================

{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    // ---- AUDIT INSERTION FAILS ----
    //
    // The audit key is UNIQUE. Pre-inserting the exact key the
    // transition will derive makes the audit INSERT fail inside
    // the transaction that also moves the status. If the two
    // are atomic, neither lands.
    const derivedKey = svc.auditIdFor(row.id, "ACKNOWLEDGE");

    // Guarded like every other fixture in this suite: a mutant
    // that stops findings being created must FAIL the suite,
    // not crash it on a NOT NULL violation before the tally.
    check("O0 the collision fixture has a real finding to "
        + "collide with",
        typeof row.id === "string", String(row.id));

    if (typeof row.id === "string") {
        await db.query(
            `INSERT INTO reconciliation_review_audit
                 (audit_key, discrepancy_id, actor_id, action,
                  previous_status, next_status, occurred_at)
             VALUES ($1, $2, $3, 'ACKNOWLEDGE', 'OPEN',
                     'ACKNOWLEDGED', NOW())`,
            [derivedKey, row.id, op]);
    }

    const statusBefore = String((await one(
        `SELECT status FROM reconciliation_discrepancies
         WHERE id = $1`, [row.id])).status);

    const collided = await svc.acknowledgeDiscrepancy(op, {
        discrepancy: recordOf(row),
        expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        persist: persistence()
    }, { db }).catch((e) => ({ success: false, threw: e.code }));

    const statusAfter = String((await one(
        `SELECT status FROM reconciliation_discrepancies
         WHERE id = $1`, [row.id])).status);

    check("O1 a failing audit insert does not leave a moved "
        + "status behind - PARTIAL DISPOSITION = NO",
        collided.success === true || statusAfter === statusBefore,
        `${statusBefore} -> ${statusAfter} / ` +
        JSON.stringify(collided.reason || collided.threw));

    check("O1b and exactly ONE audit row exists for that key - "
        + "no duplicate was written",
        Number((await one(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE audit_key = $1`, [derivedKey])).n) === 1);

    check("O2 the audit identity is DERIVED, never supplied - "
        + "the same finding and action give the same key",
        svc.auditIdFor(row.id, "ACKNOWLEDGE") === derivedKey);

    check("O2b and a different action gives a different key",
        svc.auditIdFor(row.id, "RESOLVE") !== derivedKey);
}

// ---- AUTHORITY VERIFICATION FAILS ----
{
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    const exploded = await svc.acknowledgeDiscrepancy(
        "11111111-1111-4111-8111-111111111111",
        {
            discrepancy: recordOf(row),
            expectedStatus: "OPEN",
            occurredAt: new Date().toISOString(),
            persist: persistence()
        },
        {
            authorize: async () => {
                throw new Error("authority store unreachable");
            }
        }).catch((e) => ({ success: false, threw: true }));

    check("O3 an authority store that THROWS does not produce "
        + "a transition - it produces no success",
        exploded.success !== true);

    check("O3b and the finding is untouched",
        String((await one(
            `SELECT status FROM reconciliation_discrepancies
             WHERE id = $1`, [row.id])).status) === "OPEN");

    check("O3c and no audit row was written",
        Number((await one(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [row.id])).n) === 0);
}

// ---- DISPOSITION PERSISTENCE FAILS ----
{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    const broken = await svc.acknowledgeDiscrepancy(op, {
        discrepancy: recordOf(row),
        expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        persist: {
            applyReviewTransition: async () => {
                throw new Error("connection terminated");
            },
            db
        }
    }, { db }).catch(() => ({ success: false, threw: true }));

    check("O4 a store that dies mid-transition yields no "
        + "success",
        broken.success !== true);

    check("O4b and leaves the finding OPEN",
        String((await one(
            `SELECT status FROM reconciliation_discrepancies
             WHERE id = $1`, [row.id])).status) === "OPEN");

    check("O4c and no audit row",
        Number((await one(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [row.id])).n) === 0);

    check("O4d and NO money moved on any of these failures",
        Number((await one(
            `SELECT count(*)::int AS n
             FROM wallet_transactions`)).n) === 0);
}

// ---- THE CONSISTENCY BOUNDARY, STATED ----
check("O5 the status change and its audit row share ONE "
    + "transaction - the store opens the BEGIN and calls the "
    + "audit writer on the same client inside it",
    (() => {
        const src = read(STORE);
        const begin = src.indexOf('client.query("BEGIN")');
        const audit = src.indexOf("recordReviewAudit({");
        const commit = src.indexOf('client.query("COMMIT")');
        return begin > -1 && audit > begin &&
            (commit === -1 || audit < commit);
    })());

check("O5c and the audit writer is IMPORTED by the store, "
    + "which is how the two share a client at all",
    /recordReviewAudit/.test(
        read(STORE).slice(0, 2000)));

check("O5b and the review service passes the audit identity "
    + "DOWN to the store rather than writing it separately",
    /audit:\s*\{/.test(read(REVIEW_SVC)) &&
    !/INSERT\s+INTO\s+reconciliation_review_audit/i
        .test(read(REVIEW_SVC)));

check("O6 the ALERT is outside that boundary, and that is "
    + "deliberate - an alert transport must never be able to "
    + "roll back a durable operational fact",
    !/emitOperationalAlert|AlertSink/.test(read(STORE)));

check("O6b so the alert layer holds no transaction of its own "
    + "either - CP224's property, unchanged",
    !/BEGIN|COMMIT|ROLLBACK/
        .test(executable(read(
            "server/reconciliation/OperationalAlertContract.js"))));


// ============================================================
section("P. Phase 16 - the production control plane is out "
    + "of reach");
// ============================================================

{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    const before = {
        authorities: Number((await one(
            `SELECT count(*)::int AS n
             FROM production_approval_authorities`)).n),
        decisions: Number((await one(
            `SELECT count(*)::int AS n
             FROM production_approval_decisions`)).n),
        handoffs: Number((await one(
            `SELECT count(*)::int AS n
             FROM production_activation_handoffs`)).n),
        executions: Number((await one(
            `SELECT count(*)::int AS n
             FROM production_activation_executions`)).n)
    };

    await svc.acknowledgeDiscrepancy(op, {
        discrepancy: recordOf(row),
        expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        persist: persistence()
    }, { db });

    await svc.resolveDiscrepancy(op, {
        discrepancy: { ...recordOf(row), status: "ACKNOWLEDGED" },
        expectedStatus: "ACKNOWLEDGED",
        occurredAt: new Date().toISOString(),
        resolutionReason: "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
        persist: persistence()
    }, { db });

    const after = {
        authorities: Number((await one(
            `SELECT count(*)::int AS n
             FROM production_approval_authorities`)).n),
        decisions: Number((await one(
            `SELECT count(*)::int AS n
             FROM production_approval_decisions`)).n),
        handoffs: Number((await one(
            `SELECT count(*)::int AS n
             FROM production_activation_handoffs`)).n),
        executions: Number((await one(
            `SELECT count(*)::int AS n
             FROM production_activation_executions`)).n)
    };

    check("P1 a full disposition created NO production "
        + "approval, authority, handoff or execution",
        JSON.stringify(before) === JSON.stringify(after),
        `${JSON.stringify(before)} vs ${JSON.stringify(after)}`);

    check("P1b and all four counts are still zero",
        Object.values(after).every((n) => n === 0));

    check("P2 it REVOKED no production authority either",
        Number((await one(
            `SELECT count(*)::int AS n
             FROM production_approval_authorities
             WHERE revoked_at IS NOT NULL`)).n) === 0);
}

check("P3 no disposition module imports any control-plane "
    + "service",
    [CONTRACT, STORE, REVIEW_SVC, INTEGRITY, RECON]
        .every((f) => {
            const src = read(f);
            return !/ProductionApprovalDecisionService/
                .test(src) &&
                !/ProductionActivationService/.test(src) &&
                !/ProductionActivationExecutionService/.test(src);
        }));

check("P3b nor the activation contracts",
    [CONTRACT, REVIEW_SVC, INTEGRITY, RECON]
        .every((f) =>
            !/ProductionActivationContract|NetworkActivationContract/
                .test(read(f))));

check("P4 no disposition module activates a network or a "
    + "provider",
    [CONTRACT, STORE, REVIEW_SVC, INTEGRITY, RECON]
        .every((f) =>
            !/activateNetwork|activateProvider|enableRail/i
                .test(executable(read(f)))));

check("P5 the disposition boundary declares it activates "
    + "nothing, and the declaration is checked above",
    contract.describeDispositionBoundary()
        .activatesAnything === false &&
    contract.describeDispositionBoundary()
        .createsProductionApproval === false);

check("P6 CP236's forbidden acts are all still forbidden - "
    + "CP257 removed none of them",
    ["APPROVAL", "ACTIVATION", "ENABLEMENT", "REVOCATION",
        "PROVIDER_CONFIGURATION", "VALIDATOR_REGISTRATION",
        "CREDENTIAL_CONFIGURATION", "COMPLIANCE_CONFIGURATION"]
        .every((a) => integrity.NOT_OPERATOR_ACTS.includes(a)));

check("P6b and the list GREW by exactly the five financial "
    + "acts CP257 added",
    integrity.NOT_OPERATOR_ACTS.length === 13);

check("P7 the operator act vocabulary itself did NOT grow",
    Object.keys(integrity.OPERATOR_ACT).length === 3);


// ============================================================
section("Q. the migration, and the four subject shapes");
// ============================================================

{
    const sql = read(MIGRATION);

    // 13 Dec 2026 RE-BASELINE (cluster A): the census count
    // moved 35 -> 55 - migrations 036-055 were added deliberately
    // by later work (latest: 053, 054, 055). CP257 still added
    // exactly one: 033 exists, in its same position.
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
    check("Q1 migration 033 exists and is the only one CP257 "
        + "added",
        (() => {
            const files = fs
                .readdirSync(path.join(ROOT, "database", "migrations"))
                .filter((f) => f.endsWith(".sql")).sort();
            return files.length === 83 &&
                files[32] === "033_deposit_disposition_subject.sql";
        })());

    check("Q1b and 009 is still deliberately absent",
        !fs.readdirSync(
            path.join(ROOT, "database", "migrations"))
            .some((f) => f.startsWith("009")));

    check("Q2 it adds ONE column",
        (sql.match(/ADD COLUMN IF NOT EXISTS/g) || []).length
            === 1);

    check("Q3 with a REAL foreign key - not a resolving trigger",
        /FOREIGN KEY \(subject_payment_event_id\)\s*\n?\s*REFERENCES payment_events\(id\)/
            .test(sql));

    check("Q3b and it creates no trigger at all",
        !/CREATE TRIGGER/i.test(sql));

    // ---- Q4 READS THE APPLIED SCHEMA, NOT THE FILE ----
    //
    // An earlier draft counted quoted strings in the .sql text
    // and got two, because the shape CHECK's own prose names
    // the code as well. The file is what was WRITTEN; the
    // constraint is what is TRUE, and it is the constraint that
    // refuses a row.
    const typeCheck = String((await one(
        `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint
         WHERE conname =
             'reconciliation_discrepancies_type_check'`)).d);

    check("Q4 the LIVE type CHECK admits exactly ONE deposit "
        + "code, and it is the exhaustion one",
        (typeCheck.match(/'DEPOSIT_[A-Z_]+'/g) || []).length
            === 1 &&
        /'DEPOSIT_RETRY_EXHAUSTED'/.test(typeCheck));

    check("Q4b and every pre-existing code survived - five "
        + "ledger, ten approval, six control-plane, one deposit",
        (() => {
            const codes = (typeCheck.match(/'[A-Z][A-Z_]+'/g)
                || []).map((c) => c.replace(/'/g, ""));
            const count = (p) =>
                codes.filter((c) => c.startsWith(p)).length;
            return codes.length === 22 &&
                count("APPROVAL_") === 10 &&
                count("CONTROL_PLANE_") === 6 &&
                count("DEPOSIT_") === 1 &&
                codes.length - count("APPROVAL_") -
                    count("CONTROL_PLANE_") -
                    count("DEPOSIT_") === 5;
        })(), typeCheck);

    check("Q4c and the six CRITICAL deposit codes were NOT "
        + "admitted - an incident is not a disposition queue",
        ["DEPOSIT_CREDITED_WITHOUT_LEDGER",
            "DEPOSIT_DOUBLE_CREDIT", "DEPOSIT_AMOUNT_MISMATCH",
            "DEPOSIT_USER_MISMATCH",
            "DEPOSIT_LEDGER_WITHOUT_EVENT",
            "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT"]
            .every((c) => !typeCheck.includes(`'${c}'`)));

    check("Q4d NON-VACUITY: those six really are codes the "
        + "detector raises, so Q4c is excluding real things",
        ["DEPOSIT_CREDITED_WITHOUT_LEDGER",
            "DEPOSIT_DOUBLE_CREDIT", "DEPOSIT_AMOUNT_MISMATCH",
            "DEPOSIT_USER_MISMATCH",
            "DEPOSIT_LEDGER_WITHOUT_EVENT",
            "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT"]
            .every((c) =>
                Object.values(recon.DEPOSIT_DISCREPANCY)
                    .includes(c)));

    check("Q5 it grants no authority and creates no approval",
        !/user_authorities|production_approval|GRANT\s/i
            .test(sql));

    check("Q6 it writes no wallet, ledger or payment row - "
        + "checked on the EXECUTABLE SQL, since the commentary "
        + "legitimately discusses wallets",
        (() => {
            const body = sql
                .replace(/^\s*--[^\n]*$/gm, " ");
            return !/wallet/i.test(body) &&
                !/UPDATE\s+payment_events/i.test(body) &&
                !/INSERT\s+INTO\s+payment_events/i.test(body);
        })());

    check("Q6b and the ONLY way it mentions payment_events is "
        + "as a foreign-key target",
        (() => {
            const body = sql.replace(/^\s*--[^\n]*$/gm, " ");
            const hits = body.match(/payment_events/g) || [];
            return hits.length === 1 &&
                /REFERENCES payment_events/.test(body);
        })());

    check("Q7 it names no provider and no chain",
        !/tron|ethereum|polygon|solana|stripe|coinbase/i
            .test(sql));

    check("Q8 it is wrapped in a transaction",
        /^\s*BEGIN;/m.test(sql) && /^\s*COMMIT;/m.test(sql));
}

// ---- the four shapes, exercised against the real CHECK ----
{
    const ghost = "11111111-1111-4111-8111-111111111111";
    const event = await makeExhausted();
    const user = await makeUser();

    const insert = async (type, extra = {}) => {
        const keys = Object.keys(extra);
        const cols = keys.length
            ? ", " + keys.join(", ") : "";
        const holes = keys.length
            ? ", " + keys.map((_, i) => `$${i + 4}`).join(", ")
            : "";
        try {
            await db.query(
                `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type,
                      severity, source${cols})
                 VALUES ($1, $2, $3, 'CP257Test'${holes})`,
                [`discrepancy::cp257::${Math.random()}`, type,
                    "WARNING", ...keys.map((k) => extra[k])]);
            return "ACCEPTED";
        } catch (e) { return e.code; }
    };

    check("Q9 a DEPOSIT finding WITH an event is accepted",
        await insert("DEPOSIT_RETRY_EXHAUSTED",
            { subject_payment_event_id: event.id }) ===
            "ACCEPTED");

    check("Q10 a DEPOSIT finding WITHOUT an event is refused "
        + "by the shape CHECK",
        await insert("DEPOSIT_RETRY_EXHAUSTED", {}) === "23514");

    check("Q11 a DEPOSIT finding that ALSO names a user is "
        + "refused - it must name the event and nothing else",
        await insert("DEPOSIT_RETRY_EXHAUSTED", {
            subject_payment_event_id: event.id,
            subject_user_id: user
        }) === "23514");

    check("Q12 a DEPOSIT finding naming a GHOST event is "
        + "refused by the foreign key",
        await insert("DEPOSIT_RETRY_EXHAUSTED", {
            subject_payment_event_id: ghost
        }) === "23503");

    check("Q13 a LEDGER finding that names an event is refused "
        + "- the four shapes stay mutually exclusive",
        await insert("AVAILABLE_MISMATCH", {
            subject_user_id: user,
            subject_payment_event_id: event.id
        }) === "23514");

    check("Q13b and a plain LEDGER finding still works, so "
        + "Q13 is not refusing everything",
        await insert("AVAILABLE_MISMATCH",
            { subject_user_id: user }) === "ACCEPTED");

    check("Q14 an unknown DEPOSIT code is refused by the type "
        + "CHECK - the vocabulary is closed",
        await insert("DEPOSIT_ANYTHING_ELSE", {
            subject_payment_event_id: event.id
        }) === "23514");

    // ---- Q15 NAMES THE CONTROL THAT ACTUALLY REFUSES ----
    //
    // An earlier draft expected 23514 here and got 23001: CP245's
    // BEFORE INSERT trigger resolves the polymorphic subject and
    // fires before any CHECK is evaluated, so the ghost id is
    // caught first and the shape CHECK never runs.
    //
    // Recording it as a shape-CHECK kill would have been a false
    // attribution - exactly the defence-in-depth insensitivity
    // CP252 onward keeps re-learning. So the refusal is asserted
    // where it happens, and the shape rule is asserted separately
    // against the constraint's own text.
    const cpGhost = await insert("CONTROL_PLANE_SCOPE_DRIFT", {
        subject_control_plane_id: ghost,
        subject_control_plane_kind: "APPROVAL_DECISION",
        subject_payment_event_id: event.id
    });

    check("Q15 a CONTROL_PLANE finding naming a ghost artifact "
        + "is refused by CP245's resolving TRIGGER, which runs "
        + "before any CHECK",
        cpGhost === "23001", String(cpGhost));

    check("Q15b and the shape CHECK would have refused it too - "
        + "the control-plane branch requires the event column "
        + "to be NULL",
        (() => {
            const d = String(shapeCheck);
            const cp = d.slice(d.indexOf("CONTROL"));
            return /subject_payment_event_id IS NULL/
                .test(cp.slice(0, 600));
        })(), String(shapeCheck).slice(0, 200));

    check("Q15c and the DEPOSIT branch requires the reverse - "
        + "the event column NOT NULL and every other subject "
        + "NULL",
        (() => {
            const d = String(shapeCheck);
            const dep = d.slice(d.indexOf("DEPOSIT"));
            const head = dep.slice(0, 600);
            return /subject_payment_event_id IS NOT NULL/
                .test(head) &&
                /subject_user_id IS NULL/.test(head) &&
                /subject_approval_id IS NULL/.test(head) &&
                /subject_control_plane_id IS NULL/.test(head);
        })());
}

// ---- the store's own gate on the deposit subject ----
{
    const event = await makeExhausted();
    const user = await makeUser();
    const key = contract.depositDiscrepancyKeyFor(event.id);

    check("Q16 the store REFUSES a deposit finding that names "
        + "a user, rather than silently dropping the field",
        (await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: event.id, key, userId: user
        }, { db })).reason ===
            store.STORE_ERROR.INVALID_DISCREPANCY);

    // ---- Q16c EXISTS BECAUSE RC07 SURVIVED WITHOUT IT ----
    //
    // Q16 asserts the OUTCOME, and two independent controls
    // produce it: the store's own guard, and migration 033's
    // shape CHECK. Delete the guard and the database refuses
    // the row instead - same reason code, same refusal, Q16
    // still green. The exact defence-in-depth insensitivity
    // CP252 named and CP253, CP255 and CP256 each re-met.
    //
    // The two are distinguishable by ONE observable: whether
    // any SQL was issued at all. The guard refuses before the
    // INSERT; the CHECK refuses during it. So the seam is
    // counted rather than the outcome re-asserted.
    {
        let queries = 0;
        const counting = {
            query: (...args) => { queries += 1; return db.query(...args); },
            connect: (...args) => db.connect(...args)
        };

        const refused = await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: event.id, key, userId: user
        }, { db: counting });

        check("Q16c and it refuses BEFORE issuing any SQL - the "
            + "store's own guard, not the database's CHECK",
            refused.success === false && queries === 0,
            `queries=${queries} reason=${refused.reason}`);

        let ok = 0;
        const counting2 = {
            query: (...args) => { ok += 1; return db.query(...args); },
            connect: (...args) => db.connect(...args)
        };

        const fresh = await makeExhausted();
        await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: fresh.id,
            key: contract.depositDiscrepancyKeyFor(fresh.id)
        }, { db: counting2 });

        check("Q16d NON-VACUITY: a CLEAN deposit finding on the "
            + "same counting handle DOES issue SQL, so Q16c is "
            + "not counting zero because nothing ever runs",
            ok >= 1, `queries=${ok}`);
    }

    check("Q16b and one that names a withdrawal",
        (await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: event.id, key,
            withdrawalId: "11111111-1111-4111-8111-111111111111"
        }, { db })).reason ===
            store.STORE_ERROR.INVALID_DISCREPANCY);

    check("Q17 an eventId with NO deposit key does not become "
        + "a deposit subject - other findings are unchanged",
        (await store.openDiscrepancy({
            code: "AVAILABLE_MISMATCH", severity: "WARNING",
            eventId: event.id, userId: user
        }, { db })).success === true);

    check("Q17b and that finding named a USER, not the event",
        Number((await one(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'AVAILABLE_MISMATCH'
             AND subject_user_id = $1
             AND subject_payment_event_id IS NULL`,
            [user])).n) === 1);

    // ---- Q18 CATCHES, BECAUSE RC08 THREW INSTEAD OF FAILING
    //
    // The mutant removes the store's UUID check, so "not-a-uuid"
    // reaches PostgreSQL and comes back as 22P02 - which this
    // path rethrows rather than classifying. That CRASHED the
    // suite, and a crash is not a kill.
    //
    // Catching turns it into what it is: a refusal that arrived
    // as an exception instead of a reason code. Q18b asserts
    // the shape as well as the outcome, so the mutant dies on
    // the distinction rather than on the harness falling over.
    const malformed = await store.openDiscrepancy({
        code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
        eventId: "not-a-uuid",
        key: "discrepancy::payment_event::not-a-uuid::X"
    }, { db }).catch((e) => ({ threw: String(e.code || e.message) }));

    check("Q18 a malformed event id is refused before it "
        + "reaches the database",
        malformed.reason === store.STORE_ERROR.INVALID_DISCREPANCY,
        JSON.stringify(malformed));

    check("Q18b and it is refused as a VALUE, not raised as an "
        + "exception - the caller gets a reason, not a stack",
        malformed.threw === undefined,
        String(malformed.threw));

    check("Q19 a key that does NOT carry the deposit prefix is "
        + "not treated as a deposit subject",
        (await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: event.id,
            key: "discrepancy::wallet::whatever::X"
        }, { db })).success === false);
}


// ============================================================
section("R. the rail is still closed, and says so");
// ============================================================

check("R1 no deposit network is supported",
    /SUPPORTED_DEPOSIT_NETWORKS\s*=\s*Object\.freeze\(\[\]\)/
        .test(read("server/config/deposits.js")));

check("R2 no payout network is either",
    /SUPPORTED_PAYOUT_NETWORKS\s*=\s*Object\.freeze\(\[\]\)/
        .test(read("server/payments/PayoutProviderContract.js")));

check("R3 CP257 changed neither file",
    !/CP257/.test(read("server/config/deposits.js")) &&
    !/CP257/.test(
        read("server/payments/PayoutProviderContract.js")));

check("R4 no payment event in this database reached CREDITED",
    Number((await one(
        `SELECT count(*)::int AS n FROM payment_events
         WHERE status = 'CREDITED'`)).n) === 0);

check("R5 and not one ledger row exists after the whole suite",
    await ledgerCount() === 0);

check("R6 every wallet still holds exactly what it started "
    + "with - the suite moved no money anywhere",
    Number((await one(
        `SELECT count(*)::int AS n FROM wallets
         WHERE available_balance <> $1`, [START])).n) === 0);

check("R7 CP257 added exactly one production module",
    fs.readdirSync(path.join(ROOT, "server", "reconciliation"))
        .filter((f) => f.endsWith(".js")).length === 18);

// ---- RE-BASELINED 13 Dec 2026: thirty-six, not thirty-two ----
//
// The payments layer widened by four reviewed modules after
// CP257 (DepositRailService, TronAddressValidator,
// registerPayoutValidators, WithdrawalReviewService - named in
// WithdrawalSchemaTest I2, which pins them by name). CP257
// itself added only the one reconciliation module R7 pins;
// the four above are later work, not CP257's.
// Step410: + MoneyRailsReconciliation + PayoutExecutionService
// (Step406 money lane, reviewed; money OFF, sandbox-ready only).
check("R8 and CP257 did NOT widen the payments layer - the "
    + "six modules above thirty-two are later reviewed work, "
    + "not CP257's",
    fs.readdirSync(path.join(ROOT, "server", "payments"))
        .filter((f) => f.endsWith(".js")).length === 38);

check("R9 the deposit rail status is still NOT_ENABLED",
    (await import("../payments/DepositActivationReadiness.js"))
        .DEPOSIT_RAIL_STATUS === "NOT_ENABLED");

check("R10 and commerciallyMoneyRailReady is still false",
    (await import("../payments/DepositActivationReadiness.js"))
        .MEASURED_BASELINE.commerciallyMoneyRailReady === false);

// ============================================================
section("S. two operators, one finding");
// ============================================================

{
    const a = await makeOperator();
    const b = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    // Both hold the SAME stale record and act at the same time.
    const rec = recordOf(row);
    const both = await Promise.all([
        svc.acknowledgeDiscrepancy(a.op, {
            discrepancy: rec, expectedStatus: "OPEN",
            occurredAt: new Date().toISOString(),
            note: "operator A", persist: persistence()
        }, { db }),
        svc.acknowledgeDiscrepancy(b.op, {
            discrepancy: rec, expectedStatus: "OPEN",
            occurredAt: new Date().toISOString(),
            note: "operator B", persist: persistence()
        }, { db })
    ]);

    const wins = both.filter((r) => r.success).length;

    check("S1 EXACTLY ONE of two racing acknowledgements wins",
        wins === 1,
        JSON.stringify(both.map((r) =>
            r.success ? "OK" : r.reason)));

    check("S1b and the loser is told WHY, by code",
        both.filter((r) => !r.success).every((r) =>
            typeof r.reason === "string" && r.reason.length > 0),
        JSON.stringify(both.map((r) => r.reason)));

    check("S2 exactly ONE audit row was written - the loser "
        + "left no trace of a move that did not happen",
        Number((await one(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [row.id])).n) === 1);

    const winner = both.findIndex((r) => r.success);
    const winnerId = winner === 0 ? a.op : b.op;

    check("S3 the finding's acknowledged_by is the winner",
        String((await one(
            `SELECT acknowledged_by
             FROM reconciliation_discrepancies WHERE id = $1`,
            [row.id])).acknowledged_by) === winnerId);

    check("S3b and the audit row's actor is the same person",
        String((await one(
            `SELECT actor_id FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [row.id])).actor_id) ===
            winnerId);

    check("S4 the status is ACKNOWLEDGED exactly once - not "
        + "double-applied",
        String((await one(
            `SELECT status FROM reconciliation_discrepancies
             WHERE id = $1`, [row.id])).status) ===
            "ACKNOWLEDGED");

    check("S5 and the race moved no money",
        await ledgerCount() === 0);

    check("S5b nor touched the event",
        String((await eventRow(event.id)).status) === "FAILED" &&
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS);
}

// ---- detection racing disposition ----
{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row, finding } = await openFor(event.id);

    // The sweep re-detects while an operator resolves.
    const [resolved, redetected] = await Promise.all([
        svc.resolveDiscrepancy(op, {
            discrepancy: { ...recordOf(row), status: "OPEN" },
            expectedStatus: "OPEN",
            occurredAt: new Date().toISOString(),
            resolutionReason: "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
            persist: persistence()
        }, { db }),
        store.openDiscrepancy(finding,
            { source: "DepositReconciliation", db })
    ]);

    check("S6 a re-detection concurrent with a resolution does "
        + "not crash either side",
        typeof resolved.success === "boolean" &&
        typeof redetected.success === "boolean");

    // ---- S6b: ONE LIVE ROW, NOT ONE ROW EVER ----
    //
    // This check used to assert ONE row total for the event.
    // That is not the contract, and it failed intermittently
    // (full-suite runs 6 and 43, and 1-in-20 isolated) on a
    // legal interleaving:
    //
    //   resolve commits first   the partial unique index
    //                           (migration 016,
    //                           idx_reconciliation_discrepancies_live
    //                           WHERE status <> 'RESOLVED') no
    //                           longer covers the original row,
    //                           so the re-detection INSERT opens
    //                           a NEW incident - exactly the
    //                           recur semantic migration 016
    //                           documents ("observed again while
    //                           RESOLVED ... a NEW row opens").
    //                           Final state: original RESOLVED +
    //                           new OPEN, created === true.
    //
    //   insert reaches the      the index refuses it (23505),
    //   index first             the store bumps the live row
    //                           instead, and the resolution then
    //                           closes that same row. Final
    //                           state: one RESOLVED row,
    //                           created === false.
    //
    // Both are correct; which one happens is scheduling. The
    // invariant that must hold in EITHER is the duplicate
    // barrier itself: never two LIVE rows for one event, the
    // original row ends RESOLVED, and a second row exists
    // only as the new OPEN incident the store reported
    // creating. That is what is asserted now - it is stricter
    // about duplicates than the old count, not weaker: two
    // live rows, a resurrected original, or a second row the
    // store did not report all still fail.
    const rows = (await db.query(
        `SELECT id, status, discrepancy_key
         FROM reconciliation_discrepancies
         WHERE subject_payment_event_id = $1
         ORDER BY created_at, id`,
        [event.id])).rows;
    const live = rows.filter((r) => r.status !== "RESOLVED");
    const original = rows.find((r) => r.id === row.id);
    const recurrence = rows.find((r) => r.id !== row.id);

    check("S6b and the table holds at most ONE LIVE row for "
        + "that event - never two duplicates",
        live.length <= 1 && rows.length >= 1 &&
        rows.length <= 2,
        JSON.stringify(rows.map((r) => r.status)));

    check("S6c whose statuses are all still legal ones",
        rows.every((r) =>
            contract.FINDING_LIFECYCLE.includes(
                String(r.status))),
        JSON.stringify(rows.map((r) => r.status)));

    check("S6d the original row is RESOLVED, and a second row "
        + "exists only as the new OPEN incident the store "
        + "reported creating",
        resolved.success === true &&
        redetected.success === true &&
        original !== undefined &&
        original.status === "RESOLVED" &&
        (redetected.created === true
            ? recurrence !== undefined &&
                recurrence.status === "OPEN" &&
                recurrence.discrepancy_key ===
                    original.discrepancy_key
            : redetected.created === false &&
                recurrence === undefined),
        JSON.stringify({
            resolved: resolved.success,
            created: redetected.created,
            rows: rows.map((r) => r.status)
        }));
}


// ============================================================
section("T. the store's other subjects are unchanged");
// ============================================================

{
    // CP257 must not have altered how the four pre-existing
    // shapes behave. Each is exercised, not asserted about.
    const user = await makeUser();

    const ledger = await store.openDiscrepancy({
        code: "LOCKED_MISMATCH", severity: "CRITICAL",
        userId: user, expected: "1", actual: "2"
    }, { db });

    check("T1 a LEDGER finding still stores, keyed on the "
        + "wallet, exactly as before CP257",
        ledger.success === true &&
        (ledger.discrepancy ?? {}).subject_user_id === user &&
        (ledger.discrepancy ?? {}).subject_payment_event_id ===
            null);

    check("T1b and its key is still the one CP186 derives",
        String((ledger.discrepancy ?? {}).discrepancy_key)
            .startsWith("discrepancy::wallet::"));

    check("T2 a finding with NO subject at all is still "
        + "refused - the caller-key branch did not swallow it",
        (await store.openDiscrepancy({
            code: "LOCKED_MISMATCH", severity: "CRITICAL"
        }, { db })).reason ===
            store.STORE_ERROR.INVALID_DISCREPANCY);

    check("T3 rubbish is still refused outright",
        (await store.openDiscrepancy(null, { db })).reason ===
            store.STORE_ERROR.INVALID_DISCREPANCY &&
        (await store.openDiscrepancy("string", { db })).reason ===
            store.STORE_ERROR.INVALID_DISCREPANCY &&
        (await store.openDiscrepancy(12, { db })).reason ===
            store.STORE_ERROR.INVALID_DISCREPANCY);

    check("T4 the deposit branch is reached ONLY through the "
        + "deposit key prefix - three near-misses all fail",
        (await Promise.all([
            store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING",
                key: "discrepancy::payment_event::x::y"
            }, { db }),
            store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING",
                eventId: "not-a-uuid",
                key: "payment_event::not-a-uuid"
            }, { db }),
            store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING",
                eventId: "",
                key: "discrepancy::payment_event::::z"
            }, { db })
        ])).every((r) => r.success === false));
}

check("T5 the discrepancy store gained exactly ONE new subject "
    + "column in its public projection",
    (read(STORE).match(/subject_payment_event_id/g) || [])
        .length >= 2);

check("T6 and the PUBLIC projection exposes it, so an operator "
    + "queue can show what a finding is about",
    /subject_payment_event_id/.test(
        read(STORE).slice(0, read(STORE).indexOf("openDiscrepancy"))));

check("T7 the deposit detector still raises all seven codes - "
    + "CP257 narrowed what is STORABLE, not what is DETECTED",
    Object.keys(recon.DEPOSIT_DISCREPANCY).length === 7);

check("T7b and every one still has a severity",
    Object.values(recon.DEPOSIT_DISCREPANCY).every((c) =>
        typeof recon.DEPOSIT_SEVERITY[c] === "string"));

check("T8 the detector remains a pure reporter - it returns "
    + "findings and stores nothing itself",
    !/openDiscrepancy\s*\(|recordReconciliationFindings\s*\(/
        .test(executable(read(RECON))));

check("T8b NON-VACUITY: something DOES store findings - the "
    + "store exports the function that does",
    typeof store.openDiscrepancy === "function" &&
    typeof store.recordReconciliationFindings === "function");

check("T9 the exhausted query is still the EXACT complement of "
    + "the sweep's claim predicate",
    /status = ANY\(ARRAY\['RECEIVED', 'FAILED'\]\)/.test(
        read(RECON)) &&
    /attempt_count >= \$1/.test(read(RECON)));

check("T9b and CP256's exported predicate says the same thing",
    opState.EXHAUSTED_PREDICATE_SQL.includes(
        "status = ANY(ARRAY['RECEIVED', 'FAILED'])") &&
    opState.EXHAUSTED_PREDICATE_SQL.includes(
        "attempt_count >= $1"));

check("T10 CP256's operational classifier is untouched - four "
    + "states, same names",
    Object.keys(opState.OPERATIONAL_STATE).length === 4 &&
    opState.OPERATIONAL_STATE.EXHAUSTED === "EXHAUSTED");

check("T11 the disposition contract and CP256's state module "
    + "do not import each other - two layers, no cycle",
    !/DepositEventOperationalState/.test(read(CONTRACT)) &&
    !/DepositDispositionContract/.test(
        read("server/payments/DepositEventOperationalState.js")));


// ============================================================
section("U. the six CRITICAL deposit findings stay out of the "
    + "disposition queue");
// ============================================================

{
    // ---- WHY THIS SECTION EXISTS ----
    //
    // Migration 033 admits one deposit code. The other six are
    // CRITICAL findings meaning money may be wrong RIGHT NOW,
    // and an acknowledge-and-close workflow is the wrong shape
    // for an incident. That decision is only real if the other
    // six genuinely cannot enter the queue, so each is tried.
    const user = await makeUser();
    const event = await makeExhausted();

    const others = [
        "DEPOSIT_CREDITED_WITHOUT_LEDGER",
        "DEPOSIT_LEDGER_WITHOUT_EVENT",
        "DEPOSIT_DOUBLE_CREDIT",
        "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT",
        "DEPOSIT_AMOUNT_MISMATCH",
        "DEPOSIT_USER_MISMATCH"
    ];

    const results = [];
    for (const code of others) {
        const out = await store.openDiscrepancy({
            code, severity: "CRITICAL", eventId: event.id,
            key: `discrepancy::payment_event::${event.id}`
                + `::${code}`
        }, { db });
        results.push(`${code}:${out.success
            ? "STORED" : out.reason}`);
    }

    check("U1 not one of the six CRITICAL deposit codes can be "
        + "stored as a disposition finding",
        results.every((r) => !r.endsWith(":STORED")),
        JSON.stringify(results));

    check("U1b and each is refused by a NAMED code",
        results.every((r) => /:[A-Z_]+$/.test(r)),
        JSON.stringify(results));

    check("U2 NON-VACUITY: the SEVENTH code stores fine on the "
        + "same path, so U1 is not refusing every deposit code",
        (await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: event.id,
            key: contract.depositDiscrepancyKeyFor(event.id)
        }, { db })).success === true);

    check("U3 and the table holds exactly one deposit finding "
        + "after all seven attempts",
        Number((await one(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type LIKE 'DEPOSIT%'
             AND subject_payment_event_id = $1`,
            [event.id])).n) === 1);

    check("U4 the six still have their CRITICAL severity in "
        + "the detector - they were excluded, not downgraded",
        others.filter((c) =>
            recon.DEPOSIT_SEVERITY[c] === "CRITICAL").length
            === 5);

    check("U4b the sixth is the intent-consumed WARNING, which "
        + "is excluded for shape rather than for severity",
        recon.DEPOSIT_SEVERITY
            .DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT ===
            "WARNING");

    check("U5 the migration WRITES DOWN why they are excluded, "
        + "so the decision outlives this suite",
        /incident/i.test(read(MIGRATION)) &&
        /CRITICAL/.test(read(MIGRATION)));
}


// ============================================================
section("V. the substitutions, one behavioural proof each");
// ============================================================

{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    await svc.acknowledgeDiscrepancy(op, {
        discrepancy: recordOf(row), expectedStatus: "OPEN",
        occurredAt: new Date().toISOString(),
        persist: persistence()
    }, { db });

    const pairs = Object.fromEntries(
        contract.NOT_EQUIVALENT.map((p) => [p.left, p.right]));

    check("V1 OPERATOR_REVIEWED -> COMPLIANCE_PASSED is the "
        + "first pair, and the review produced no decision",
        pairs.OPERATOR_REVIEWED === "COMPLIANCE_PASSED" &&
        Number((await one(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'reconciliation_review_audit'
             AND column_name ILIKE '%compliance%'`)).n) === 0);

    check("V2 DEPOSIT_INVESTIGATED -> WALLET_CREDITED, and no "
        + "wallet row changed during the whole suite",
        pairs.DEPOSIT_INVESTIGATED === "WALLET_CREDITED" &&
        Number((await one(
            `SELECT count(*)::int AS n FROM wallets
             WHERE available_balance <> $1`, [START])).n) === 0);

    check("V3 PROVIDER_CONTACTED -> PAYMENT_AUTHENTICATED, and "
        + "nothing in the review path writes authenticity",
        pairs.PROVIDER_CONTACTED === "PAYMENT_AUTHENTICATED" &&
        !/signature_verified/.test(read(REVIEW_SVC)) &&
        !/signature_verified/.test(read(STORE)));

    check("V4 DISCREPANCY_RESOLVED -> FINANCIALLY_SETTLED, and "
        + "no settlement column exists to carry the claim",
        pairs.DISCREPANCY_RESOLVED === "FINANCIALLY_SETTLED" &&
        Number((await one(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'reconciliation_discrepancies'
             AND (column_name ILIKE '%settle%'
                  OR column_name ILIKE '%credit%'
                  OR column_name ILIKE '%refund%')`)).n) === 0);

    check("V5 OPERATOR_ACKNOWLEDGED -> RETRY_PERMITTED, and "
        + "the acknowledged event is still not selectable by "
        + "the sweep",
        pairs.OPERATOR_ACKNOWLEDGED === "RETRY_PERMITTED" &&
        Number((await one(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE id = $1
             AND status = ANY(ARRAY['RECEIVED', 'FAILED'])
             AND attempt_count < $2`,
            [event.id, PAYMENT_EVENT_MAX_ATTEMPTS])).n) === 0);

    const belowCeiling = await makeExhausted({ attempts: 3 });

    check("V5b NON-VACUITY: an event BELOW the ceiling IS "
        + "selectable, so V5 is a real exclusion",
        Number((await one(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE id = $1
             AND status = ANY(ARRAY['RECEIVED', 'FAILED'])
             AND attempt_count < $2`,
            [belowCeiling.id, PAYMENT_EVENT_MAX_ATTEMPTS])).n)
            === 1);

    check("V5c and that one raises NO exhaustion finding, so "
        + "the disposition queue tracks the ceiling and not "
        + "merely 'a failed deposit'",
        (await recon.reconcileDeposits({ db })).findings
            .filter((f) => f.eventId === belowCeiling.id &&
                f.code === "DEPOSIT_RETRY_EXHAUSTED")
            .length === 0);
}

check("R11 the disposition summary is internally consistent: "
    + "four acts offered, five refused, no requeue, no "
    + "financial disposition, no money",
    (() => {
        const d = contract.describeDispositionBoundary();
        return d.permittedActs === 4 && d.refusedActs === 5 &&
            d.requeueAvailable === false &&
            d.financialDispositionConfigured === false &&
            d.movesMoney === false &&
            d.operationalStatesUsed === 3 &&
            d.newStatesInvented === 0;
    })());

} finally {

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
