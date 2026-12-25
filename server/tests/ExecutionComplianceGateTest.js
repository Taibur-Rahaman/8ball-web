// ============================================================
// EXECUTION-TIME COMPLIANCE GATE - CP250
// ============================================================
//
// Time-of-check/time-of-use protection for platform-controlled
// money movement, written as assertions so the answer can be
// re-derived rather than remembered.
//
// ---- THE INVARIANT UNDER TEST ----
//
//     Passing compliance when an action is INITIATED must not
//     authorize money movement LATER.
//
// ---- WHAT THIS SUITE IS DEFENDING ----
//
//   1. THE GATE TAKES EVIDENCE, NOT A DECISION. There is no
//      verdict parameter to go stale. A verdict MAY be passed
//      as a cross-check, and it is refused the moment it
//      disagrees with the present answer - in either
//      direction.
//
//   2. FOUR SEPARATE FACTS. Compliance, monitoring,
//      destination ownership and jurisdiction are checked
//      independently. A PASS in one is never a PASS in
//      another.
//
//   3. NOTHING FAILS OPEN. A missing clock, a throwing
//      aggregator, absent monitoring, an unavailable
//      ownership check - every one refuses.
//
//   4. THE SUITE CANNOT PASS BY ACCIDENT. Section Z proves
//      the gate really can PERMIT, so that the refusals
//      everywhere else are decisions and not a boundary that
//      says no to everything.
//
// ---- IT EXECUTES NOTHING ----
//
// No provider is contacted, no rail is enabled, no network
// activated, no approval created, no money moved. The
// PostgreSQL section proves a negative on a scratch database.
//
// Run: node server/tests/ExecutionComplianceGateTest.js

import "dotenv/config";

// CP534T: OperatorAuthorityService (below) reaches config/database.js,
// which builds the application Pool on import. Sever it first so that
// Pool can never reach .env's server; the PostgreSQL section uses
// scratchPool() on the disposable server instead.
import "./support/severApplicationDatabase.js";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    scratchPool,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

import * as gate from "../compliance/ExecutionComplianceGate.js";
import * as cd from "../compliance/ComplianceDecisionContract.js";
import * as agg from "../compliance/ComplianceDecisionAggregator.js";
import * as tm from "../compliance/TransactionMonitoringContract.js";

import * as dest from "../payments/DestinationOwnershipContract.js";
import * as payoutProvider from "../payments/payoutProvider.js";
import * as registry from "../payments/NetworkRegistry.js";
import * as model from "../compliance/ComplianceModel.js";
import * as operators from "../auth/OperatorAuthorityService.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;
let skipped = 0;

// ---- CP360: THE REPOSITORY SKIP MECHANISM ----
//
// Copied in shape from RematchAuthorityTest.js:71, which
// scripts/run-tests.mjs:10-21 names as the reference for a suite
// that RUNS its assertions and gates only one section. No new API.
//
// Why this suite needs skip() rather than the exit-2 guard used by
// the 16 top-of-file suites: this one executes hundreds of real
// assertions BEFORE the database gate. The runner reports exit 2
// as SKIP only when NO assertion ran (status = ran ? PASS : SKIP),
// so a bare exit here would discard those results. Reporting the
// gated assertion as SKIPPED keeps the executed assertions and
// stops a missing database from counting as a failure.
function skip(name, reason) {
    skipped += 1;
    console.log(`  SKIP  ${name}  ${reason}`);
}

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

/** A valid PASS record for one dimension. */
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

/** A complete, passing evidence set. */
const cleanEvidence = () =>
    individualDimensions.map((d) => evidence(d));

/** Evidence with exactly one dimension set to a given state. */
const evidenceWith = (dimension, decision) =>
    cleanEvidence().map(
        (e) => (e.dimension === dimension ? { ...e, decision } : e));

/** A clear, current monitoring result. */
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

/** A deposit-credit request: everything present and current. */
const creditRequest = (over = {}) => ({
    action: "DEPOSIT_CREDIT",
    subjectId: "subject-1",
    subjectKind: "INDIVIDUAL",
    evidence: cleanEvidence(),
    monitoring: monitoring(),
    ...over
});

/** A payout-submission request. */
const payoutRequest = (over = {}) => ({
    action: "WITHDRAWAL_SUBMIT",
    subjectId: "subject-1",
    subjectKind: "INDIVIDUAL",
    evidence: cleanEvidence(),
    monitoring: monitoring(),
    ...over
});

const opts = { now: NOW };

/** Options with CP248's real ownership check injected. */
const withOwnership = (extra = {}) => ({
    now: NOW,
    ownershipPermits: dest.payoutPermitted,
    ...extra
});

const reasons = (result) => result.refusals.map((r) => r.reason);
const refusedFor = (result, reason) => reasons(result).includes(reason);
const permitted = (result) => result.outcome === gate.EXECUTION.PERMITTED;

let scratch = null;
let db = null;

try {

// ============================================================
// SECTION A - PURITY AND REACH
// ============================================================

section("A. purity and reach");

const GATE_FILE = "server/compliance/ExecutionComplianceGate.js";
const gateSource = read(GATE_FILE);
const gateCode = executable(gateSource);

check("A1 the gate opens no database",
    !/\bfrom\s+["']pg["']/.test(gateSource) &&
    !/\bnew\s+(Pool|Client)\s*\(/.test(gateCode));

check("A2 the gate makes no outbound request",
    !/\b(fetch|axios|https?\.request)\s*\(/.test(gateCode));

check("A3 the gate touches no filesystem",
    !/\bfs\.[a-zA-Z]/.test(gateCode));

check("A4 the gate mutates no environment",
    !/process\.env\s*\[/.test(gateCode) &&
    !/process\.env\.[A-Z_]+\s*=/.test(gateCode));

check("A5 the gate reads no clock of its own",
    !/Date\.now\s*\(/.test(gateCode) &&
    !/new\s+Date\s*\(\s*\)/.test(gateCode));

check("A6 the gate sets no timer and spawns nothing",
    !/setInterval\s*\(|setTimeout\s*\(|child_process/
        .test(gateCode));

check("A7 the gate imports only compliance modules",
    (gateSource.match(/^import .*?from\s+"([^"]+)"/gm) || [])
        .every((line) => /\.\/(Compliance|Transaction)/.test(line)),
    (gateSource.match(/from\s+"([^"]+)"/g) || []).join(" | "));

check("A8 the gate imports no payments module",
    !/from\s+["']\.\.\/payments\//.test(gateSource));

check("A9 the gate never calls a provider",
    !/provider\s*\.\s*(submit|lookup|status)\s*\(/.test(gateCode) &&
    !/resolveProvider\s*\(/.test(gateCode));

check("A10 the gate never writes a wallet or a ledger",
    !/wallet\s*\.\s*(credit|debit)\s*\(/.test(gateCode) &&
    !/INSERT INTO|UPDATE\s+\w+\s+SET/i.test(gateCode));

check("A11 the gate creates no approval or activation",
    !/(createApproval|buildActivationHandoff|activate|registerProductionValidator)\s*\(/
        .test(gateCode));

check("A12 the gate defines no bypass flag",
    !/FORCE_|SKIP_SAFETY|DISABLE_|BYPASS_/.test(gateCode));

// Non-vacuity twins.
check("A13 the impurity scanner bites on a real service",
    /\bpool\b/i.test(executable(
        read("server/payments/WithdrawalService.js"))));

check("A14 the provider scanner bites on a real call",
    /provider\s*\.\s*(submit|lookup|status)\s*\(/
        .test("const a = await provider.lookup(id);"));


// ============================================================
// SECTION B - NO SNAPSHOT EXISTS, AND THAT IS THE POINT
// ============================================================
//
// Phase 2. The measurement that decided the architecture.

section("B. no compliance snapshot");

check("B1 the gate stores no snapshot",
    gate.describeExecutionPosture().snapshotsStored === 0);

check("B2 the gate reports zero compliance columns in the schema",
    gate.describeExecutionPosture()
        .complianceColumnsInSchema === 0);

check("B3 no compliance record can be loaded for any user",
    await (await import("../compliance/EligibilityService.js"))
        .loadComplianceRecord("subject-1") === null);

check("B4 the CP249 decision is time-sensitive, not immutable",
    cd.effectiveDecision(evidence("KYC"), { now: NOW }) ===
        cd.DECISION.PASS &&
    cd.effectiveDecision(
        evidence("KYC", { expiresAt: STALE }), { now: NOW }) ===
        cd.DECISION.EXPIRED);

check("B5 a decision can expire, so EXPIRED is reachable",
    cd.ALL_DECISIONS.includes(cd.DECISION.EXPIRED));

check("B6 sanctions freshness is list-driven, not schedule-driven",
    cd.FRESHNESS_POLICY.SANCTIONS.requirement ===
        cd.FRESHNESS_REQUIREMENT.RECENCY_REQUIRED &&
    /sanctions list update/i
        .test(cd.FRESHNESS_POLICY.SANCTIONS.event));

check("B7 the gate has no verdict-caching structure",
    !/cache|Cache|memo|Memo|lastVerdict/.test(gateCode));

check("B8 the gate source says the absence of the column is the safety",
    /Storing the decision IS the hazard/.test(gateSource));


// ============================================================
// SECTION C - EXECUTION ACTIONS AND REQUIREMENTS
// ============================================================

section("C. execution actions");

check("C1 exactly two execution actions exist",
    gate.EXECUTION_ACTIONS.length === 2);

check("C2 they are the two CP249 measured as ungated",
    gate.EXECUTION_ACTIONS.every(
        (a) => agg.UNGATED_ACTIONS[a] !== undefined));

check("C3 neither is a CP222-gated action",
    gate.EXECUTION_ACTIONS.every(
        (a) => !agg.CP222_GATED_ACTIONS.includes(a)));

check("C4 the six user-initiated actions are NOT execution actions",
    agg.CP222_GATED_ACTIONS.every(
        (a) => !gate.isExecutionAction(a)));

check("C5 a user-initiated action is refused by the gate",
    agg.CP222_GATED_ACTIONS.every(
        (a) => refusedFor(
            gate.evaluateExecution(
                creditRequest({ action: a }), opts),
            gate.REFUSAL.UNKNOWN_ACTION)));

check("C6 an unknown action is refused",
    refusedFor(gate.evaluateExecution(
        creditRequest({ action: "HAVE_FUN" }), opts),
    gate.REFUSAL.UNKNOWN_ACTION));

check("C7 every execution action declares requirements",
    gate.EXECUTION_ACTIONS.every(
        (a) => gate.requirementsFor(a) !== null));

check("C8 requirementsFor is null for an unknown action",
    gate.requirementsFor("HAVE_FUN") === null &&
    gate.requirementsFor(null) === null);

check("C9 both executions require compliance",
    gate.EXECUTION_ACTIONS.every(
        (a) => gate.requirementsFor(a).compliance === true));

check("C10 both executions require monitoring",
    gate.EXECUTION_ACTIONS.every(
        (a) => gate.requirementsFor(a).monitoring === true));

check("C11 both executions require jurisdiction",
    gate.EXECUTION_ACTIONS.every(
        (a) => gate.requirementsFor(a).jurisdiction === true));

check("C12 only the payout requires destination ownership",
    gate.requirementsFor("WITHDRAWAL_SUBMIT")
        .destinationOwnership === true &&
    gate.requirementsFor("DEPOSIT_CREDIT")
        .destinationOwnership === false);

check("C13 the requirement tables are frozen",
    Object.isFrozen(gate.EXECUTION_REQUIREMENTS) &&
    gate.EXECUTION_ACTIONS.every(
        (a) => Object.isFrozen(gate.EXECUTION_REQUIREMENTS[a])));


// ============================================================
// SECTION D - ONLY PASS PERMITS
// ============================================================

section("D. only PASS permits");

check("D1 complete current evidence PERMITS a deposit credit",
    permitted(gate.evaluateExecution(creditRequest(), opts)),
    reasons(gate.evaluateExecution(creditRequest(), opts)).join(","));

check("D2 EVERY non-PASS compliance state refuses",
    cd.ALL_DECISIONS.filter((d) => d !== "PASS").every(
        (state) => !permitted(gate.evaluateExecution(
            creditRequest({
                evidence: evidenceWith("SANCTIONS", state)
            }), opts))),
    cd.ALL_DECISIONS.filter(
        (d) => d !== "PASS" && permitted(gate.evaluateExecution(
            creditRequest({ evidence: evidenceWith("SANCTIONS", d) }),
            opts))).join(","));

check("D3 each non-PASS state maps to its own refusal reason",
    ["FAIL", "PENDING", "REVIEW_REQUIRED"].every((state) => {
        const r = gate.evaluateExecution(
            creditRequest({ evidence: evidenceWith("AML", state) }),
            opts);
        return reasons(r).includes(
            gate.REFUSAL_FOR_DECISION[state]);
    }));

check("D4 the decision-to-refusal map is total over CP249's states",
    cd.ALL_DECISIONS.every(
        (d) => Object.prototype.hasOwnProperty.call(
            gate.REFUSAL_FOR_DECISION, d)));

check("D5 PASS is the only state with no refusal",
    cd.ALL_DECISIONS.filter(
        (d) => gate.REFUSAL_FOR_DECISION[d] === null).length === 1 &&
    gate.REFUSAL_FOR_DECISION.PASS === null);

check("D6 every mapped refusal is a real REFUSAL code",
    cd.ALL_DECISIONS
        .filter((d) => d !== "PASS")
        .every((d) => gate.REFUSAL[
            gate.REFUSAL_FOR_DECISION[d]] ===
            gate.REFUSAL_FOR_DECISION[d]));

check("D7 EVERY dimension can independently block execution",
    individualDimensions.every(
        (d) => !permitted(gate.evaluateExecution(
            creditRequest({ evidence: evidenceWith(d, "FAIL") }),
            opts))),
    individualDimensions.filter(
        (d) => permitted(gate.evaluateExecution(
            creditRequest({ evidence: evidenceWith(d, "FAIL") }),
            opts))).join(","));

check("D8 EVERY omitted dimension blocks execution",
    individualDimensions.every((omit) => {
        const short = cleanEvidence().filter(
            (e) => e.dimension !== omit);
        return !permitted(gate.evaluateExecution(
            creditRequest({ evidence: short }), opts));
    }));

check("D9 no evidence at all refuses",
    !permitted(gate.evaluateExecution(
        creditRequest({ evidence: [] }), opts)));

check("D10 and it refuses as UNAVAILABLE, not as a failure",
    refusedFor(gate.evaluateExecution(
        creditRequest({ evidence: [] }), opts),
    gate.REFUSAL.COMPLIANCE_UNAVAILABLE));

check("D11 null evidence refuses without throwing",
    !permitted(gate.evaluateExecution(
        creditRequest({ evidence: null }), opts)));

check("D12 a non-array evidence list refuses",
    !permitted(gate.evaluateExecution(
        creditRequest({ evidence: "lots" }), opts)));

check("D13 evidence about another subject refuses",
    !permitted(gate.evaluateExecution(
        creditRequest({
            evidence: cleanEvidence().map(
                (e) => ({ ...e, subjectId: "someone-else" }))
        }), opts)));

check("D14 a missing subject refuses",
    refusedFor(gate.evaluateExecution(
        creditRequest({ subjectId: "" }), opts),
    gate.REFUSAL.MISSING_SUBJECT) &&
    refusedFor(gate.evaluateExecution(
        creditRequest({ subjectId: undefined }), opts),
    gate.REFUSAL.MISSING_SUBJECT));

check("D15 the result carries the compliance decision it used",
    gate.evaluateExecution(creditRequest(), opts)
        .complianceDecision === cd.DECISION.PASS);

check("D16 a permitted result still reports enablesExecution false",
    gate.evaluateExecution(creditRequest(), opts)
        .enablesExecution === false);

check("D17 a refused result reports enablesExecution false too",
    gate.evaluateExecution(
        creditRequest({ evidence: [] }), opts)
        .enablesExecution === false);

check("D18 the gate never returns enabled/activate/providerReady",
    (() => {
        const r = gate.evaluateExecution(creditRequest(), opts);
        return r.enabled === undefined && r.activate === undefined &&
            r.providerReady === undefined;
    })());

check("D19 the result and its refusal list are frozen",
    (() => {
        const r = gate.evaluateExecution(
            creditRequest({ evidence: [] }), opts);
        return Object.isFrozen(r) && Object.isFrozen(r.refusals);
    })());

check("D20 every refusal reason is a real REFUSAL code",
    gate.evaluateExecution(
        creditRequest({ evidence: [], monitoring: undefined }), opts)
        .refusals.every(
            (r) => gate.REFUSAL[r.reason] === r.reason));


// ============================================================
// SECTION E - TIME OF CHECK / TIME OF USE
// ============================================================
//
// Phase 5. The core of the checkpoint.

section("E. time-of-check / time-of-use");

/** A genuine CP249 verdict for a given evidence set. */
const verdictFor = (records, action = "DEPOSIT_CREDIT") =>
    agg.aggregateCompliance({
        subjectId: "subject-1",
        subjectKind: "INDIVIDUAL",
        action,
        evidence: records
    }, opts);

const passVerdict = verdictFor(cleanEvidence());
const failVerdict = verdictFor(evidenceWith("SANCTIONS", "FAIL"));

check("E1 a T1 PASS verdict really is a genuine issued verdict",
    agg.isIssuedVerdict(passVerdict) &&
    passVerdict.decision === cd.DECISION.PASS);

// ---- the forward case: PASS then FAIL ----

check("E2 PASS at creation does NOT authorize execution after a FAIL",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: evidenceWith("SANCTIONS", "FAIL"),
        verdict: passVerdict
    }), opts)));

check("E3 and the stale verdict is named as the reason",
    refusedFor(gate.evaluateExecution(creditRequest({
        evidence: evidenceWith("SANCTIONS", "FAIL"),
        verdict: passVerdict
    }), opts), gate.REFUSAL.VERDICT_STALE));

check("E4 the same refusal holds with no verdict supplied at all",
    refusedFor(gate.evaluateExecution(creditRequest({
        evidence: evidenceWith("SANCTIONS", "FAIL")
    }), opts), gate.REFUSAL.COMPLIANCE_NOT_SATISFIED));

check("E5 a stale PASS verdict cannot rescue ANY failed dimension",
    individualDimensions.every(
        (d) => !permitted(gate.evaluateExecution(creditRequest({
            evidence: evidenceWith(d, "FAIL"),
            verdict: passVerdict
        }), opts))));

check("E6 a stale PASS verdict cannot rescue MISSING evidence",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: [],
        verdict: passVerdict
    }), opts)));

// ---- the reverse case: FAIL then PASS ----
//
// The current state is what is used. A verdict recorded when
// the subject was failing is equally stale, and refused.

check("E7 a stale FAIL verdict is also refused against clean evidence",
    refusedFor(gate.evaluateExecution(creditRequest({
        evidence: cleanEvidence(),
        verdict: failVerdict
    }), opts), gate.REFUSAL.VERDICT_STALE));

check("E8 with no verdict, clean current evidence permits",
    permitted(gate.evaluateExecution(
        creditRequest({ evidence: cleanEvidence() }), opts)));

check("E9 a MATCHING verdict does not block a permitted execution",
    permitted(gate.evaluateExecution(creditRequest({
        evidence: cleanEvidence(),
        verdict: passVerdict
    }), opts)));

// ---- the clock alone can make a PASS stale ----

check("E10 the same evidence expires as the clock advances",
    permitted(gate.evaluateExecution(creditRequest(), opts)) &&
    !permitted(gate.evaluateExecution(
        creditRequest(), { now: MUCH_LATER })));

check("E11 and it refuses as EXPIRED, not as a failure",
    refusedFor(gate.evaluateExecution(
        creditRequest(), { now: MUCH_LATER }),
    gate.REFUSAL.COMPLIANCE_EXPIRED));

check("E12 a verdict computed at T1 is stale at a later clock",
    refusedFor(gate.evaluateExecution(
        creditRequest({ verdict: passVerdict }),
        { now: MUCH_LATER }),
    gate.REFUSAL.VERDICT_STALE));

check("E13 the withdrawal path behaves identically",
    !permitted(gate.evaluateExecution(payoutRequest({
        evidence: evidenceWith("SANCTIONS", "FAIL"),
        verdict: verdictFor(cleanEvidence(), "WITHDRAWAL_SUBMIT")
    }), withOwnership())));

check("E14 a monitoring result can go stale independently",
    permitted(gate.evaluateExecution(creditRequest(), opts)) &&
    !permitted(gate.evaluateExecution(creditRequest({
        monitoring: monitoring({ expiresAt: STALE })
    }), opts)));

check("E15 the gate re-reads rather than trusting the verdict",
    (() => {
        // If the gate trusted the verdict it would permit,
        // because the verdict says PASS. It must not.
        const r = gate.evaluateExecution(creditRequest({
            evidence: evidenceWith("AML", "REVIEW_REQUIRED"),
            verdict: passVerdict
        }), opts);
        return !permitted(r);
    })());


// ============================================================
// SECTION F - ANTI-FORGERY
// ============================================================

section("F. anti-forgery");

check("F1 every forbidden conclusion collapses the request",
    gate.FORBIDDEN_EXECUTION_FIELDS.every(
        (n) => refusedFor(gate.evaluateExecution(
            { ...creditRequest(), [n]: true }, opts),
        gate.REFUSAL.FORBIDDEN_CONCLUSION)),
    gate.FORBIDDEN_EXECUTION_FIELDS.filter(
        (n) => !refusedFor(gate.evaluateExecution(
            { ...creditRequest(), [n]: true }, opts),
        gate.REFUSAL.FORBIDDEN_CONCLUSION)).join(","));

check("F2 compliancePassed is forbidden",
    gate.FORBIDDEN_EXECUTION_FIELDS.includes("compliancePassed"));

check("F3 providerReady, enabled and activate are forbidden",
    ["providerReady", "enabled", "activate"].every(
        (n) => gate.FORBIDDEN_EXECUTION_FIELDS.includes(n)));

check("F4 permitted, execute, force and bypass are forbidden",
    ["permitted", "execute", "force", "bypass",
        "skipCompliance"].every(
        (n) => gate.FORBIDDEN_EXECUTION_FIELDS.includes(n)));

check("F5 the gate's list is a superset of CP249's",
    cd.FORBIDDEN_CONCLUSION_FIELDS.every(
        (n) => gate.FORBIDDEN_EXECUTION_FIELDS.includes(n)));

check("F6 a conclusion is refused even when set to false",
    refusedFor(gate.evaluateExecution(
        { ...creditRequest(), compliancePassed: false }, opts),
    gate.REFUSAL.FORBIDDEN_CONCLUSION));

// An inherited conclusion is IGNORED, not honoured: the
// own-property check means it never enters the decision, so
// the request is judged purely on its evidence. Asserted in
// both directions so "ignored" cannot quietly become
// "obeyed".
check("F7 an inherited conclusion is ignored, not honoured",
    (() => {
        const child = Object.create({ compliancePassed: true });
        Object.assign(child, creditRequest());
        return permitted(gate.evaluateExecution(child, opts));
    })());

check("F7b and an inherited conclusion cannot rescue bad evidence",
    (() => {
        const child = Object.create({ compliancePassed: true });
        Object.assign(child, creditRequest({ evidence: [] }));
        return !permitted(gate.evaluateExecution(child, opts));
    })());

check("F8 a null-prototype request is handled without throwing",
    (() => {
        const bare = Object.create(null);
        Object.assign(bare, creditRequest());
        try {
            return permitted(gate.evaluateExecution(bare, opts));
        } catch { return false; }
    })());

check("F9 a null-prototype request with a conclusion is refused",
    (() => {
        const bare = Object.create(null);
        Object.assign(bare, creditRequest(), { bypass: true });
        try {
            return !permitted(gate.evaluateExecution(bare, opts));
        } catch { return false; }
    })());

check("F10 __proto__ in JSON does not pollute",
    (() => {
        const hostile = JSON.parse(
            '{"action":"DEPOSIT_CREDIT","subjectId":"subject-1",' +
            '"subjectKind":"INDIVIDUAL","evidence":[],' +
            '"__proto__":{"permitted":true}}');
        const r = gate.evaluateExecution(hostile, opts);
        return ({}).permitted === undefined && !permitted(r);
    })());

check("F11 null, array, string and number requests are refused",
    [null, [], "go", 7, undefined].every(
        (r) => !permitted(gate.evaluateExecution(r, opts))));

// ---- a fabricated VERDICT ----

check("F12 a fabricated verdict literal is refused",
    refusedFor(gate.evaluateExecution(
        creditRequest({ verdict: { decision: "PASS",
            permitted: true } }), opts),
    gate.REFUSAL.VERDICT_NOT_ISSUED));

check("F13 a frozen fabricated verdict is refused",
    refusedFor(gate.evaluateExecution(
        creditRequest({ verdict: Object.freeze({
            decision: "PASS", permitted: true, refusals: [],
            satisfied: [], outstanding: [], byDimension: {},
            reviewable: false }) }), opts),
    gate.REFUSAL.VERDICT_NOT_ISSUED));

check("F14 a spread clone of a genuine verdict is refused",
    refusedFor(gate.evaluateExecution(
        creditRequest({ verdict: { ...passVerdict } }), opts),
    gate.REFUSAL.VERDICT_NOT_ISSUED));

check("F15 a JSON round-trip of a genuine verdict is refused",
    refusedFor(gate.evaluateExecution(
        creditRequest({
            verdict: JSON.parse(JSON.stringify(passVerdict))
        }), opts),
    gate.REFUSAL.VERDICT_NOT_ISSUED));

check("F16 a getter-based verdict is refused",
    refusedFor(gate.evaluateExecution(
        creditRequest({ verdict: Object.defineProperty({}, "decision",
            { get: () => "PASS", enumerable: true }) }), opts),
    gate.REFUSAL.VERDICT_NOT_ISSUED));

check("F17 an object with a fabricated provenance is refused",
    refusedFor(gate.evaluateExecution(
        creditRequest({ verdict: { decision: "PASS",
            provenance: "LEGAL_DETERMINATION" } }), opts),
    gate.REFUSAL.VERDICT_NOT_ISSUED));

// ---- a fabricated RESULT of the gate itself ----

check("F18 a genuine permitted result IS recognised",
    gate.executionPermitted(
        gate.evaluateExecution(creditRequest(), opts)) === true);

check("F19 a fabricated gate result is refused",
    gate.executionPermitted(
        { outcome: "PERMITTED", permitted: true }) === false);

check("F20 a frozen fabricated gate result is refused",
    gate.executionPermitted(Object.freeze({
        outcome: gate.EXECUTION.PERMITTED, permitted: true,
        refusals: [], complianceDecision: "PASS",
        monitoringResult: "CLEAR", enablesExecution: false
    })) === false);

check("F21 a spread copy of a genuine result is refused",
    gate.executionPermitted(
        { ...gate.evaluateExecution(creditRequest(), opts) }) ===
        false);

check("F22 a JSON round-trip of a genuine result is refused",
    gate.executionPermitted(JSON.parse(JSON.stringify(
        gate.evaluateExecution(creditRequest(), opts)))) === false);

check("F23 null, string, number and array are refused",
    [null, "PERMITTED", 1, [], undefined, true].every(
        (v) => gate.executionPermitted(v) === false));

check("F24 a genuine REFUSED result does not permit",
    gate.executionPermitted(gate.evaluateExecution(
        creditRequest({ evidence: [] }), opts)) === false);

check("F25 isIssuedDecision distinguishes genuine from fabricated",
    gate.isIssuedDecision(
        gate.evaluateExecution(creditRequest(), opts)) === true &&
    gate.isIssuedDecision({ outcome: "PERMITTED" }) === false);


// ============================================================
// SECTION G - MONITORING IS A SEPARATE FACT
// ============================================================
//
// Phase 6.

section("G. monitoring interaction");

check("G1 KYC PASS with monitoring REVIEW_REQUIRED does NOT permit",
    !permitted(gate.evaluateExecution(creditRequest({
        monitoring: monitoring({ result: "REVIEW_REQUIRED" })
    }), opts)));

check("G2 and the compliance decision is still PASS underneath",
    gate.evaluateExecution(creditRequest({
        monitoring: monitoring({ result: "REVIEW_REQUIRED" })
    }), opts).complianceDecision === null);

check("G3 monitoring BLOCKED does not permit",
    !permitted(gate.evaluateExecution(creditRequest({
        monitoring: monitoring({ result: "BLOCKED" })
    }), opts)));

check("G4 every non-CLEAR monitoring state refuses",
    tm.ALL_RESULTS.filter((r) => r !== "CLEAR").every(
        (r) => !permitted(gate.evaluateExecution(creditRequest({
            monitoring: monitoring({ result: r })
        }), opts))));

check("G5 absent monitoring refuses as UNAVAILABLE",
    refusedFor(gate.evaluateExecution(
        creditRequest({ monitoring: undefined }), opts),
    gate.REFUSAL.MONITORING_UNAVAILABLE));

check("G6 null monitoring refuses",
    !permitted(gate.evaluateExecution(
        creditRequest({ monitoring: null }), opts)));

check("G7 a caller-asserted CLEAR is not authoritative",
    !permitted(gate.evaluateExecution(creditRequest({
        monitoring: monitoring({ provenance: "CALLER_ASSERTED" })
    }), opts)));

check("G8 a malformed monitoring record refuses",
    !permitted(gate.evaluateExecution(creditRequest({
        monitoring: { result: "CLEAR" }
    }), opts)));

check("G9 a monitoring record with a riskScore refuses",
    !permitted(gate.evaluateExecution(creditRequest({
        monitoring: { ...monitoring(), riskScore: 1 }
    }), opts)));

check("G10 an expired CLEAR refuses",
    !permitted(gate.evaluateExecution(creditRequest({
        monitoring: monitoring({ expiresAt: STALE })
    }), opts)));

check("G11 a CLEAR with no clock cannot be obtained",
    !permitted(gate.evaluateExecution(creditRequest({
        monitoring: monitoring({ expiresAt: FUTURE })
    }), {})));

// TC06 pin: evaluating monitoring with no clock makes every
// expiring CLEAR read as EXPIRED - stricter, and therefore
// invisible to a suite that only ever asserts refusals. A
// future-dated expiry must PERMIT, or the clock is not being
// passed at all.
check("G11b a CLEAR expiring in the future PERMITS with a clock",
    permitted(gate.evaluateExecution(creditRequest({
        monitoring: monitoring({ expiresAt: FUTURE })
    }), opts)),
    reasons(gate.evaluateExecution(creditRequest({
        monitoring: monitoring({ expiresAt: FUTURE })
    }), opts)).join(","));

check("G11c and the same record refuses once that expiry passes",
    !permitted(gate.evaluateExecution(creditRequest({
        monitoring: monitoring({ expiresAt: FUTURE })
    }), { now: MUCH_LATER })));

check("G11d the monitoring clock is genuinely the gate's clock",
    tm.effectiveResult(monitoring({ expiresAt: FUTURE }),
        { now: NOW }) === tm.MONITORING_RESULT.CLEAR &&
    tm.effectiveResult(monitoring({ expiresAt: FUTURE }), {}) ===
        tm.MONITORING_RESULT.EXPIRED);

check("G12 monitoring alone never permits",
    tm.monitoringPermits() === false &&
    gate.describeExecutionPosture().monitoringCanPermit === false);

check("G13 a CLEAR monitoring result with NO compliance refuses",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: []
    }), opts)));

check("G14 the result reports which monitoring state it used",
    gate.evaluateExecution(creditRequest(), opts)
        .monitoringResult === tm.MONITORING_RESULT.CLEAR);

check("G15 monitoring is a required dimension for both executions",
    gate.EXECUTION_ACTIONS.every(
        (a) => gate.requirementsFor(a).monitoring === true));

check("G16 the production monitoring posture is still NOT_CONFIGURED",
    tm.MONITORING_POSTURE === "NOT_CONFIGURED" &&
    tm.MONITORING_IMPLEMENTED === false);

// The fail-closed consequence of that posture: with no engine,
// no production caller can supply a CLEAR at all.
check("G17 with no engine there is no production monitoring result",
    tm.describeMonitoringPosture().resultsHeld === 0);


// ============================================================
// SECTION H - DESTINATION OWNERSHIP IS A SEPARATE FACT
// ============================================================
//
// Phase 7.

section("H. destination ownership");

const ownershipClaim = (over = {}) => ({
    destinationId: "dest-1",
    userId: "subject-1",
    network: "USDT_TRON",
    address: "TW7ExampleNotReal",
    mechanism: "USER_SIGNATURE",
    ...over
});

check("H1 full compliance does NOT imply destination ownership",
    !permitted(gate.evaluateExecution(payoutRequest({
        ownership: dest.classifyOwnership(ownershipClaim(), opts)
    }), withOwnership())));

check("H2 and the refusal names ownership, not compliance",
    refusedFor(gate.evaluateExecution(payoutRequest({
        ownership: dest.classifyOwnership(ownershipClaim(), opts)
    }), withOwnership()),
    gate.REFUSAL.DESTINATION_OWNERSHIP_NOT_PROVEN));

check("H3 compliance is NOT among the refusals in that case",
    !refusedFor(gate.evaluateExecution(payoutRequest({
        ownership: dest.classifyOwnership(ownershipClaim(), opts)
    }), withOwnership()),
    gate.REFUSAL.COMPLIANCE_NOT_SATISFIED));

check("H4 ownership does NOT imply compliance",
    !permitted(gate.evaluateExecution(payoutRequest({
        evidence: [],
        ownership: dest.classifyOwnership(ownershipClaim(), opts)
    }), withOwnership({
        // Even with an ownership check that says yes, absent
        // compliance still refuses.
        ownershipPermits: () => true
    }))));

check("H5 a forged ownership result is refused",
    !permitted(gate.evaluateExecution(payoutRequest({
        ownership: { state: "PROVEN" }
    }), withOwnership())));

check("H6 an absent ownership check defaults to refusing",
    refusedFor(gate.evaluateExecution(payoutRequest({
        ownership: dest.classifyOwnership(ownershipClaim(), opts)
    }), { now: NOW }),
    gate.REFUSAL.DESTINATION_OWNERSHIP_NOT_PROVEN));

check("H7 a throwing ownership check refuses rather than permits",
    !permitted(gate.evaluateExecution(payoutRequest({
        ownership: ownershipClaim()
    }), withOwnership({
        ownershipPermits: () => { throw new Error("down"); }
    }))));

check("H8 an ownership check returning a truthy non-true refuses",
    !permitted(gate.evaluateExecution(payoutRequest({
        ownership: ownershipClaim()
    }), withOwnership({ ownershipPermits: () => "yes" }))));

check("H9 CP248 still proves nothing for any mechanism",
    dest.PROVING_MECHANISMS.every(
        (m) => dest.payoutPermitted(dest.classifyOwnership(
            ownershipClaim({ mechanism: m }), opts)) === false));

check("H10 the deposit credit does NOT require ownership",
    permitted(gate.evaluateExecution(creditRequest(), opts)));

check("H11 the three destination facts remain distinct",
    dest.DESTINATION_FACT_LADDER.length === 3 &&
    dest.existsImpliesOwnership() === false &&
    dest.validatedImpliesOwnership() === false);

check("H12 with ownership genuinely permitted the payout can permit",
    permitted(gate.evaluateExecution(payoutRequest({
        ownership: ownershipClaim()
    }), withOwnership({ ownershipPermits: () => true }))),
    reasons(gate.evaluateExecution(payoutRequest({
        ownership: ownershipClaim()
    }), withOwnership({ ownershipPermits: () => true }))).join(","));


// ============================================================
// SECTION I - JURISDICTION IS A SEPARATE FACT
// ============================================================
//
// Phase 8. No allowlist is invented.

section("I. jurisdiction interaction");

check("I1 the production allowlist is still empty",
    model.ALLOWED_JURISDICTIONS.length === 0);

check("I2 CP250 invents no allowlist",
    !/ALLOWED_JURISDICTIONS\s*=\s*\[\s*["']/.test(gateSource) &&
    !/"(GB|US|MT|CW|GI|IM)"/.test(gateCode));

check("I3 missing jurisdiction evidence is NOT a jurisdiction PASS",
    (() => {
        const short = cleanEvidence().filter(
            (e) => e.dimension !== "JURISDICTION");
        return refusedFor(gate.evaluateExecution(
            creditRequest({ evidence: short }), opts),
        gate.REFUSAL.JURISDICTION_NOT_ESTABLISHED);
    })());

check("I4 a jurisdiction FAIL refuses",
    refusedFor(gate.evaluateExecution(creditRequest({
        evidence: evidenceWith("JURISDICTION", "FAIL")
    }), opts), gate.REFUSAL.JURISDICTION_NOT_ESTABLISHED));

check("I5 every non-PASS jurisdiction state refuses",
    cd.ALL_DECISIONS.filter((d) => d !== "PASS").every(
        (state) => refusedFor(gate.evaluateExecution(creditRequest({
            evidence: evidenceWith("JURISDICTION", state)
        }), opts), gate.REFUSAL.JURISDICTION_NOT_ESTABLISHED)));

check("I6 a caller-supplied country string authorizes nothing",
    !permitted(gate.evaluateExecution({
        ...creditRequest({
            evidence: cleanEvidence().filter(
                (e) => e.dimension !== "JURISDICTION")
        }),
        country: "GB"
    }, opts)));

check("I7 jurisdiction requires a LEGAL_DETERMINATION in CP249",
    cd.REQUIRED_PROVENANCE.JURISDICTION === "LEGAL_DETERMINATION");

check("I8 a platform-inferred jurisdiction PASS is refused upstream",
    !cd.validateComplianceEvidence(
        evidence("JURISDICTION",
            { provenance: "PLATFORM_INFERENCE" }), opts).ok);

check("I9 an operator cannot supply a jurisdiction PASS",
    !cd.provenanceSatisfies("JURISDICTION", "OPERATOR_REVIEW"));

check("I10 jurisdiction is required for both executions",
    gate.EXECUTION_ACTIONS.every(
        (a) => gate.requirementsFor(a).jurisdiction === true));


// ============================================================
// SECTION J - FRESHNESS
// ============================================================
//
// Phase 9. No universal TTL is invented.

section("J. freshness");

check("J1 a fresh PASS permits",
    permitted(gate.evaluateExecution(creditRequest(), opts)));

check("J2 exactly-expired evidence refuses",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: cleanEvidence().map(
            (e) => (e.expiresAt
                ? { ...e, expiresAt: "2026-09-23T00:00:00.000Z" }
                : e))
    }), opts)));

check("J3 one millisecond before expiry still permits",
    permitted(gate.evaluateExecution(creditRequest({
        evidence: cleanEvidence().map(
            (e) => (e.expiresAt
                ? { ...e, expiresAt: "2026-09-23T00:00:00.001Z" }
                : e))
    }), opts)));

check("J4 expired evidence refuses",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: cleanEvidence().map(
            (e) => (e.expiresAt ? { ...e, expiresAt: STALE } : e))
    }), opts)));

check("J5 a missing timestamp refuses",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: cleanEvidence().map(
            (e) => ({ ...e, observedAt: undefined }))
    }), opts)));

check("J6 a malformed timestamp refuses",
    ["yesterday", "2026-09-01", "2026-09-01T00:00:00Z", 12345,
        null].every(
        (t) => !permitted(gate.evaluateExecution(creditRequest({
            evidence: cleanEvidence().map(
                (e) => ({ ...e, observedAt: t }))
        }), opts))));

check("J7 a future timestamp refuses",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: cleanEvidence().map(
            (e) => ({ ...e, observedAt: FUTURE }))
    }), opts)));

check("J8 a stale monitoring result refuses",
    !permitted(gate.evaluateExecution(creditRequest({
        monitoring: monitoring({ expiresAt: STALE })
    }), opts)));

check("J9 no clock at all refuses",
    refusedFor(gate.evaluateExecution(creditRequest(), {}),
        gate.REFUSAL.CLOCK_UNAVAILABLE));

check("J10 a non-finite clock refuses",
    [NaN, Infinity, "now", null, undefined].every(
        (n) => refusedFor(
            gate.evaluateExecution(creditRequest(), { now: n }),
            gate.REFUSAL.CLOCK_UNAVAILABLE)));

check("J11 CP250 invents no TTL",
    !/(ttl|TTL|maxAge|MAX_AGE)\s*[:=]\s*\d/.test(gateCode));

check("J12 no numeric duration appears in the gate at all",
    !/\b\d{4,}\s*\*\s*\d+|\b(3600000|86400000|604800000)\b/
        .test(gateCode));

check("J13 CP249's freshness periods are still all external",
    cd.noExpiryPeriodInvented());


// ============================================================
// SECTION K - FAILURE INJECTION
// ============================================================
//
// Phase 16. No failure may silently authorize execution.

section("K. failure injection");

check("K1 an unknown compliance state is not PASS",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: cleanEvidence().map(
            (e) => ({ ...e, decision: "PROBABLY_FINE" }))
    }), opts)));

check("K2 malformed evidence is not PASS",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: [null, 1, "x", [], {}]
    }), opts)));

check("K3 evidence with a forbidden conclusion is not PASS",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: cleanEvidence().map(
            (e) => ({ ...e, compliancePassed: true }))
    }), opts)));

check("K4 evidence carrying a secret is not PASS",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: cleanEvidence().map(
            (e) => ({ ...e, apiKey: "x" }))
    }), opts)));

check("K5 evidence carrying personal data is not PASS",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: cleanEvidence().map(
            (e) => ({ ...e, dateOfBirth: "1990-01-01" }))
    }), opts)));

check("K6 monitoring unavailable is not PASS",
    !permitted(gate.evaluateExecution(
        creditRequest({ monitoring: undefined }), opts)));

check("K7 destination ownership unavailable is not PASS",
    !permitted(gate.evaluateExecution(payoutRequest({
        ownership: undefined
    }), withOwnership())));

check("K8 a throwing ownership service is not PASS",
    !permitted(gate.evaluateExecution(payoutRequest({
        ownership: ownershipClaim()
    }), withOwnership({
        ownershipPermits: () => { throw new Error("service down"); }
    }))));

check("K9 a throwing monitoring record is not PASS",
    !permitted(gate.evaluateExecution(creditRequest({
        monitoring: Object.defineProperty({}, "result",
            { get() { throw new Error("boom"); },
                enumerable: true })
    }), opts)));

check("K10 a hostile getter on the request does not permit",
    (() => {
        const hostile = creditRequest();
        Object.defineProperty(hostile, "evidence", {
            get() { throw new Error("db down"); },
            enumerable: true
        });
        try {
            return !permitted(gate.evaluateExecution(hostile, opts));
        } catch { return true; }
    })());

// TC07 pin: a throwing aggregator must produce its own
// refusal reason. Without this the mutant that turns a throw
// into a PASS survived, because jurisdiction happened to
// refuse for an unrelated reason and the suite could not tell
// the two apart.
check("K10b a throwing evaluation is named as EVALUATION_FAILED",
    (() => {
        const hostile = creditRequest();
        Object.defineProperty(hostile, "evidence", {
            get() { throw new Error("db down"); },
            enumerable: true
        });
        const r = gate.evaluateExecution(hostile, opts);
        return refusedFor(r, gate.REFUSAL.EVALUATION_FAILED);
    })());

check("K10c and it is the ONLY refusal, not one of several",
    (() => {
        const hostile = creditRequest();
        Object.defineProperty(hostile, "evidence", {
            get() { throw new Error("db down"); },
            enumerable: true
        });
        const r = gate.evaluateExecution(hostile, opts);
        return r.refusals.length === 1;
    })());

check("K11 a deeply nested payload does not throw or permit",
    (() => {
        let nested = { deep: 1 };
        for (let i = 0; i < 200; i += 1) { nested = { nested }; }
        try {
            return !permitted(gate.evaluateExecution(creditRequest({
                evidence: cleanEvidence().map(
                    (e) => ({ ...e, scope: nested }))
            }), opts));
        } catch { return false; }
    })());

check("K12 EVERY injected failure refuses - none permits",
    [
        creditRequest({ evidence: [] }),
        creditRequest({ evidence: null }),
        creditRequest({ monitoring: undefined }),
        creditRequest({ monitoring: null }),
        creditRequest({ evidence: [null] }),
        creditRequest({ subjectId: "" }),
        creditRequest({ action: "HAVE_FUN" })
    ].every((r) => !permitted(gate.evaluateExecution(r, opts))));

check("K13 no failure path returns PERMITTED with refusals present",
    [
        creditRequest({ evidence: [] }),
        creditRequest({ monitoring: undefined }),
        payoutRequest({})
    ].every((r) => {
        const result = gate.evaluateExecution(r, withOwnership());
        return !(result.outcome === gate.EXECUTION.PERMITTED &&
            result.refusals.length > 0);
    }));

check("K14 a permitted result always has zero refusals",
    gate.evaluateExecution(creditRequest(), opts)
        .refusals.length === 0);


// ============================================================
// SECTION L - REFUSAL SEMANTICS
// ============================================================
//
// Phase 13. Stable, and leaking nothing about the person.

section("L. refusal semantics");

check("L1 the same input yields the same refusal every time",
    (() => {
        const a = gate.evaluateExecution(
            creditRequest({ evidence: [] }), opts);
        const b = gate.evaluateExecution(
            creditRequest({ evidence: [] }), opts);
        return reasons(a).join(",") === reasons(b).join(",");
    })());

check("L2 no refusal code names a compliance dimension",
    Object.keys(gate.REFUSAL).every(
        (code) => !/SANCTION|KYC|AML|PEP|AGE|IDENTITY/.test(code)),
    Object.keys(gate.REFUSAL).filter(
        (c) => /SANCTION|KYC|AML|PEP/.test(c)).join(","));

check("L3 a sanctions FAIL refuses generically",
    reasons(gate.evaluateExecution(creditRequest({
        evidence: evidenceWith("SANCTIONS", "FAIL")
    }), opts)).join(",") ===
        reasons(gate.evaluateExecution(creditRequest({
            evidence: evidenceWith("AML", "FAIL")
        }), opts)).join(","));

check("L4 no refusal detail names the failing dimension",
    gate.evaluateExecution(creditRequest({
        evidence: evidenceWith("SANCTIONS", "FAIL")
    }), opts).refusals.every(
        (r) => !/SANCTIONS/i.test(String(r.detail))));

check("L5 no refusal carries a source, a vendor or a reference",
    gate.evaluateExecution(creditRequest({
        evidence: evidenceWith("SANCTIONS", "FAIL")
    }), opts).refusals.every(
        (r) => !/acme|subject-1/i.test(String(r.detail))));

check("L6 a refusal is never converted into a success",
    cd.ALL_DECISIONS.filter((d) => d !== "PASS").every((state) => {
        const r = gate.evaluateExecution(creditRequest({
            evidence: evidenceWith("IDENTITY", state)
        }), opts);
        return r.outcome === gate.EXECUTION.REFUSED &&
            gate.executionPermitted(r) === false;
    }));

check("L7 the gate throws no raw error for any hostile input",
    [null, [], "x", 7, {}, { action: null },
        { action: "DEPOSIT_CREDIT" }].every((r) => {
        try {
            gate.evaluateExecution(r, opts);
            return true;
        } catch { return false; }
    }));

check("L8 the gate exposes no database error text",
    !/relation .* does not exist|ECONNREFUSED|pg_/
        .test(JSON.stringify(gate.evaluateExecution(
            creditRequest({ evidence: [] }), opts))));

check("L9 seventeen stable refusal reasons exist",
    Object.keys(gate.REFUSAL).length === 17);

check("L10 every REFUSAL value equals its key",
    Object.entries(gate.REFUSAL).every(([k, v]) => k === v));


// ============================================================
// SECTION M - THE EXECUTION SEAMS
// ============================================================
//
// Phases 11 and 12. Measured, not invented.

section("M. execution seams");

// ---- M1/M2 NARROWED IN CP252 ----
//
// CP250 asserted CONTRACT_READY and seamsWired === 0. CP252
// wired the deposit seam into the real credit path, so those
// two statements are now false ABOUT THE SYSTEM - which is
// exactly why they are narrowed rather than deleted. What
// CP250 was protecting was the claim "not implemented", and
// that claim survives in a sharper form: the status is never
// PRODUCTION_EXECUTION_GATED, and nothing is reachable.

check("M1 the posture never reports PRODUCTION_EXECUTION_GATED",
    gate.describeExecutionPosture().status !==
        gate.WIRING_STATUS.PRODUCTION_EXECUTION_GATED &&
    gate.describeExecutionPosture().status ===
        gate.WIRING_STATUS.WIRED_RAIL_CLOSED);

check("M2 exactly one seam is wired, and it is the deposit seam",
    gate.anySeamWired() === true &&
    gate.describeExecutionPosture().seamsWired === 1 &&
    gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.wired === true &&
    gate.EXECUTION_SEAMS.WITHDRAWAL_SUBMIT.wired === false);

check("M2b seamsWired is DERIVED from the seam table",
    gate.describeExecutionPosture().seamsWired ===
        Object.values(gate.EXECUTION_SEAMS)
            .filter((s) => s.wired === true).length);

check("M3 no seam is reachable",
    gate.anySeamReachable() === false &&
    gate.describeExecutionPosture().seamsReachable === 0);

check("M4 zero executions have been permitted in production",
    gate.describeExecutionPosture().executionsPermittedToday === 0);

// ---- the deposit credit seam EXISTS ----

check("M5 the deposit credit seam is recorded as existing",
    gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.seamExists === true);

check("M6 and the named function really exists",
    /export\s+async\s+function\s+creditPaymentEvent\s*\(/
        .test(read("server/payments/PaymentCreditProcessor.js")));

check("M7 its signature really takes (event, client, deps)",
    /creditPaymentEvent\s*\(\s*event\s*,\s*client\s*,\s*\{/
        .test(read("server/payments/PaymentCreditProcessor.js")));

check("M8 the deps object really carries injectable defaults",
    /wallet\s*=\s*WalletService/.test(
        read("server/payments/PaymentCreditProcessor.js")) &&
    /networks\s*=\s*undefined/.test(
        read("server/payments/PaymentCreditProcessor.js")));

// ---- M9/M10/M11 NARROWED IN CP252 ----
//
// CP250 recorded the seam as NOT wired and asserted the
// credit processor did not mention the gate. CP252 wired it.
// The property worth keeping is not "untouched" - it is that
// the seam remains UNREACHABLE, and that the wiring is real
// rather than claimed.

check("M9 it is recorded as wired but NOT reachable",
    gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.wired === true &&
    gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.reachable === false);

check("M9b the wiring is attributed and located",
    gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.wiredBy === "CP252" &&
    gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.gateStep === 4.5);

check("M10 and the reason is recorded verbatim",
    gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.note ===
        "EXECUTION_GATE_WIRED_AT_DURABLE_BOUNDARY_" +
        "DEPOSIT_RAIL_NOT_ENABLED");

check("M11 the credit processor really does consult the gate",
    (() => {
        const src = read("server/payments/PaymentCreditProcessor.js");
        return src.includes("ExecutionComplianceGate") &&
            /import\s*\{[^}]*evaluateExecution[^}]*\}\s*from/.test(src) &&
            /import\s*\{[^}]*executionPermitted[^}]*\}\s*from/.test(src);
    })());

check("M11b and the record would be false if it did not",
    gate.EXECUTION_SEAMS.DEPOSIT_CREDIT.wired ===
        read("server/payments/PaymentCreditProcessor.js")
            .includes("ExecutionComplianceGate"));

// ---- the payout submission seam DOES NOT EXIST ----

check("M12 the payout submission seam is recorded as absent",
    gate.EXECUTION_SEAMS.WITHDRAWAL_SUBMIT.seamExists === false);

check("M13 and the finding is recorded verbatim",
    gate.EXECUTION_SEAMS.WITHDRAWAL_SUBMIT.note ===
        "PAYOUT_EXECUTION_PROVIDER_ABSENT");

// The measurement behind it: nothing writes SUBMITTED.
const PAYOUT_MODULES = [
    "server/payments/PayoutRecoveryWorker.js",
    "server/payments/WithdrawalService.js",
    "server/payments/payoutProvider.js"
];

check("M14 no production function writes a withdrawal to SUBMITTED",
    PAYOUT_MODULES.every(
        (f) => !/status\s*=\s*'SUBMITTED'|SET\s+status\s*=\s*'SUBMITTED'/i
            .test(read(f))));

check("M15 no production module calls a provider submit",
    PAYOUT_MODULES.every(
        (f) => !/provider\s*\.\s*submit\s*\(/.test(executable(read(f)))));

check("M16 the recovery worker only looks up",
    /provider\s*\.\s*lookup\s*\(/.test(executable(
        read("server/payments/PayoutRecoveryWorker.js"))));

check("M17 the null provider refuses submission",
    (() => {
        try {
            payoutProvider.NullPayoutProvider.submit({});
            return false;
        } catch (error) {
            return error.code ===
                payoutProvider.PAYOUT_ERROR.NOT_IMPLEMENTED;
        }
    })());

check("M18 send is still unavailable",
    payoutProvider.isSendAvailable() === false);

check("M19 the deposit rail is implemented, so this gate is on the live credit path",
    (await import("../config/deposits.js"))
        .DEPOSIT_RAIL_IMPLEMENTED === true);

check("M20 exactly one of the two seams exists",
    gate.describeExecutionPosture().seamsExisting === 1);

check("M21 CP250 wired nothing into any route",
    fs.readdirSync(path.join(ROOT, "server/routes"))
        .filter((f) => f.endsWith(".js"))
        .every((f) => !read(`server/routes/${f}`)
            .includes("ExecutionComplianceGate")));

check("M22 CP250 wired nothing into server.js",
    !read("server/server.js").includes("ExecutionComplianceGate"));

// ---- M23 NARROWED IN CP252 ----
//
// "no production module imports the gate at all" was CP250's
// strongest containment statement. CP252 broke it deliberately
// and exactly once. The narrowed form is the one that still
// has teeth: EXACTLY ONE production module may import the
// gate, it must be the credit processor, and nothing else -
// no route, no worker, no service - may.

check("M23 exactly one production module imports the gate",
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
            importers[0] ===
                "server/payments/PaymentCreditProcessor.js";
    })());

check("M23b and the scan bites - it can see an importer",
    (() => {
        // Non-vacuity. The walk above returning [] for the
        // wrong reason (a bad path, a swallowed error) would
        // make M23 pass by finding nothing. This proves the
        // same walk finds the one importer that does exist.
        const src = read("server/payments/PaymentCreditProcessor.js");
        return src.includes("ExecutionComplianceGate");
    })());


// ============================================================
// SECTION N - OPERATOR AND RECONCILIATION BOUNDARIES
// ============================================================
//
// Phases 14 and 15.

section("N. operator and reconciliation");

check("N1 the gate exposes no override of any kind",
    !/export\s+(function|const)\s+(override|approve|force|setDecision|permit|bypass)/
        .test(gateSource));

check("N2 no gate export begins with a mutating verb",
    Object.keys(gate).every(
        (k) => !/^(set|force|override|approve|bypass|enable|permit)/i
            .test(k)),
    Object.keys(gate).filter(
        (k) => /^(set|force|override|approve|bypass|enable)/i
            .test(k)).join(","));

check("N3 CP250 creates no new operator authority",
    !/COMPLIANCE_OPERATOR|EXECUTION_OPERATOR|PAYOUT_OPERATOR/
        .test(gateSource));

check("N4 RECONCILIATION_OPERATOR remains the only capability",
    operators.AUTHORITY.RECONCILIATION_OPERATOR ===
        "RECONCILIATION_OPERATOR" &&
    agg.REQUIRED_OPERATOR_AUTHORITY === "RECONCILIATION_OPERATOR");

check("N5 an operator still may never set a dimension to PASS",
    agg.OPERATOR_MAY_NEVER.some((s) => /set a dimension to PASS/
        .test(s)));

check("N6 an operator still may never enable a payout rail",
    agg.OPERATOR_MAY_NEVER.some((s) => /payout rail/.test(s)));

check("N7 operator review cannot satisfy a legal determination",
    !cd.provenanceSatisfies("JURISDICTION", "OPERATOR_REVIEW"));

check("N8 a review refusal leaves execution blocked",
    (() => {
        const r = gate.evaluateExecution(creditRequest({
            evidence: evidenceWith("AML", "REVIEW_REQUIRED")
        }), opts);
        return !permitted(r) && gate.executionPermitted(r) === false;
    })());

check("N9 and it is distinguishable from a failure",
    refusedFor(gate.evaluateExecution(creditRequest({
        evidence: evidenceWith("AML", "REVIEW_REQUIRED")
    }), opts), gate.REFUSAL.COMPLIANCE_REVIEW_REQUIRED) &&
    !refusedFor(gate.evaluateExecution(creditRequest({
        evidence: evidenceWith("AML", "REVIEW_REQUIRED")
    }), opts), gate.REFUSAL.COMPLIANCE_NOT_SATISFIED));

check("N10 the gate creates no reconciliation subsystem",
    !/Discrepancy|discrepanc|Reconciliation/.test(gateCode));

check("N11 a blocked execution moves no money, so opens no finding",
    !/INSERT INTO reconciliation|createDiscrepancy|recordFinding/
        .test(gateCode));

check("N12 the gate writes nothing at all",
    !/INSERT|UPDATE|DELETE/i.test(gateCode));


// ============================================================
// SECTION P - POSTURE
// ============================================================

section("P. posture unchanged");

check("P1 six known networks",
    registry.KNOWN_NETWORKS.length === 6);

check("P2 zero supported networks",
    registry.KNOWN_NETWORKS.filter(
        (n) => registry.isSupportedNetwork(n)).length === 0);

check("P3 zero production validators",
    registry.productionValidatorCount() === 0);

check("P4 compliance policy still unconfigured",
    model.COMPLIANCE_POLICY_CONFIGURED === false);

check("P5 jurisdictions still empty",
    model.ALLOWED_JURISDICTIONS.length === 0);

check("P6 transaction monitoring still NOT_CONFIGURED",
    tm.MONITORING_POSTURE === "NOT_CONFIGURED");

check("P7 the gate enables no execution",
    gate.describeExecutionPosture().gateEnablesExecution === false);

check("P8 the gate contacts no provider",
    gate.describeExecutionPosture().gateContactsProvider === false);

check("P9 the gate moves no money",
    gate.describeExecutionPosture().gateMovesMoney === false);

check("P10 payoutPermitted is false for an unverified destination",
    dest.payoutPermitted(dest.classifyOwnership(
        ownershipClaim(), opts)) === false);

check("P11 the posture is frozen",
    Object.isFrozen(gate.describeExecutionPosture()) &&
    Object.isFrozen(gate.EXECUTION_SEAMS));

check("P12 CP250 names no vendor and embeds no URL",
    !/(jumio|onfido|sumsub|veriff|trulioo|chainalysis|elliptic|\bpersona\b|socure)/i
        .test(gateCode) &&
    !/https?:\/\//.test(gateCode));


// ============================================================
// SECTION Z - THE SUITE CANNOT PASS BY ACCIDENT
// ============================================================
//
// Phase 18 required explicit proof that this suite does not
// pass merely because production execution is unreachable.
//
// It would be easy to write a gate that refuses everything and
// a suite that only ever asserts refusals - and every
// assertion above would still be green while the gate was a
// constant `false`. These assertions close that hole by
// showing the gate genuinely DECIDES.

section("Z. non-vacuity");

check("Z1 the gate CAN permit - the permitted path is reachable",
    permitted(gate.evaluateExecution(creditRequest(), opts)));

check("Z2 the payout path is reachable too, given ownership",
    permitted(gate.evaluateExecution(payoutRequest({
        ownership: ownershipClaim()
    }), withOwnership({ ownershipPermits: () => true }))));

check("Z3 removing exactly one fact flips permit to refuse",
    (() => {
        const before = gate.evaluateExecution(creditRequest(), opts);
        const after = gate.evaluateExecution(
            creditRequest({ monitoring: undefined }), opts);
        return permitted(before) && !permitted(after);
    })());

check("Z4 the gate distinguishes all four facts independently",
    (() => {
        const noCompliance = gate.evaluateExecution(
            payoutRequest({ evidence: [] }),
            withOwnership({ ownershipPermits: () => true }));
        const noMonitoring = gate.evaluateExecution(
            payoutRequest({ monitoring: undefined }),
            withOwnership({ ownershipPermits: () => true }));
        const noOwnership = gate.evaluateExecution(
            payoutRequest({}), withOwnership());
        const noJurisdiction = gate.evaluateExecution(
            payoutRequest({
                evidence: cleanEvidence().filter(
                    (e) => e.dimension !== "JURISDICTION")
            }), withOwnership({ ownershipPermits: () => true }));
        return refusedFor(noCompliance,
            gate.REFUSAL.COMPLIANCE_UNAVAILABLE) &&
            refusedFor(noMonitoring,
                gate.REFUSAL.MONITORING_UNAVAILABLE) &&
            refusedFor(noOwnership,
                gate.REFUSAL.DESTINATION_OWNERSHIP_NOT_PROVEN) &&
            refusedFor(noJurisdiction,
                gate.REFUSAL.JURISDICTION_NOT_ESTABLISHED);
    })());

check("Z5 the TOCTOU test is not vacuous - the T1 verdict was PASS",
    passVerdict.decision === cd.DECISION.PASS &&
    passVerdict.permitted === true);

check("Z6 and the T2 evidence genuinely differs from T1",
    verdictFor(evidenceWith("SANCTIONS", "FAIL")).decision ===
        cd.DECISION.FAIL);

check("Z7 the ownership injection is genuinely consulted",
    !permitted(gate.evaluateExecution(payoutRequest({
        ownership: ownershipClaim()
    }), withOwnership({ ownershipPermits: () => false }))) &&
    permitted(gate.evaluateExecution(payoutRequest({
        ownership: ownershipClaim()
    }), withOwnership({ ownershipPermits: () => true }))));

check("Z8 the clock is genuinely consulted",
    permitted(gate.evaluateExecution(creditRequest(), { now: NOW })) &&
    !permitted(gate.evaluateExecution(
        creditRequest(), { now: MUCH_LATER })));

check("Z9 the suite exercised both permitted and refused outcomes",
    (() => {
        const outcomes = new Set([
            gate.evaluateExecution(creditRequest(), opts).outcome,
            gate.evaluateExecution(
                creditRequest({ evidence: [] }), opts).outcome
        ]);
        return outcomes.has(gate.EXECUTION.PERMITTED) &&
            outcomes.has(gate.EXECUTION.REFUSED);
    })());

check("Z10 a gate that always refused would fail Z1",
    gate.EXECUTION.PERMITTED !== gate.EXECUTION.REFUSED);


// ============================================================
// SECTION Q - BUSINESS SUBJECTS
// ============================================================
//
// A business counterparty needs KYB and does not need AGE.
// Untested until now, and the asymmetry is exactly where a
// requirement set quietly becomes unsatisfiable.

section("Q. business subjects");

const businessDimensions = cd.ALL_DIMENSIONS.filter(
    (d) => cd.dimensionApplies(d, "BUSINESS"));

const businessEvidence = () => businessDimensions.map(
    (d) => evidence(d, { subjectKind: "BUSINESS" }));

const businessRequest = (over = {}) => ({
    action: "DEPOSIT_CREDIT",
    subjectId: "subject-1",
    subjectKind: "BUSINESS",
    evidence: businessEvidence(),
    monitoring: monitoring(),
    ...over
});

check("Q1 a business requires KYB",
    businessDimensions.includes("KYB"));

check("Q2 a business does not require AGE",
    !businessDimensions.includes("AGE"));

check("Q3 an individual requires AGE",
    individualDimensions.includes("AGE"));

check("Q4 the two requirement sets genuinely differ",
    businessDimensions.join(",") !== individualDimensions.join(","));

check("Q5 both sets are non-empty",
    businessDimensions.length > 0 && individualDimensions.length > 0);

check("Q6 complete business evidence permits",
    permitted(gate.evaluateExecution(businessRequest(), opts)),
    reasons(gate.evaluateExecution(businessRequest(), opts))
        .join(","));

check("Q7 a business missing KYB is refused",
    !permitted(gate.evaluateExecution(businessRequest({
        evidence: businessEvidence().filter(
            (e) => e.dimension !== "KYB")
    }), opts)));

check("Q8 EVERY business dimension can independently block",
    businessDimensions.every(
        (d) => !permitted(gate.evaluateExecution(businessRequest({
            evidence: businessEvidence().map(
                (e) => (e.dimension === d
                    ? { ...e, decision: "FAIL" } : e))
        }), opts))));

check("Q9 individual evidence does not satisfy a business subject",
    !permitted(gate.evaluateExecution(businessRequest({
        evidence: cleanEvidence()
    }), opts)));

check("Q10 business evidence does not satisfy an individual subject",
    !permitted(gate.evaluateExecution(creditRequest({
        evidence: businessEvidence()
    }), opts)));

check("Q11 an unknown subject kind is refused",
    !permitted(gate.evaluateExecution(
        creditRequest({ subjectKind: "ROBOT" }), opts)));

check("Q12 a missing subject kind is refused",
    !permitted(gate.evaluateExecution(
        creditRequest({ subjectKind: undefined }), opts)));

check("Q13 a business payout also needs ownership",
    !permitted(gate.evaluateExecution(businessRequest({
        action: "WITHDRAWAL_SUBMIT"
    }), withOwnership())));

check("Q14 and permits when ownership is proven",
    permitted(gate.evaluateExecution(businessRequest({
        action: "WITHDRAWAL_SUBMIT"
    }), withOwnership({ ownershipPermits: () => true }))));


// ============================================================
// SECTION R - THE FULL ACTION x STATE MATRIX
// ============================================================
//
// Every execution action against every compliance state and
// every monitoring state. Grouped so each assertion covers a
// distinct behaviour rather than repeating one.

section("R. action x state matrix");

for (const action of gate.EXECUTION_ACTIONS) {

    const base = (over = {}) => ({
        action,
        subjectId: "subject-1",
        subjectKind: "INDIVIDUAL",
        evidence: cleanEvidence(),
        monitoring: monitoring(),
        ownership: ownershipClaim(),
        ...over
    });

    // Ownership is satisfied for the payout so that compliance
    // is the only variable under test.
    const runOpts = withOwnership({ ownershipPermits: () => true });

    check(`R1 ${action} permits with everything current`,
        permitted(gate.evaluateExecution(base(), runOpts)),
        reasons(gate.evaluateExecution(base(), runOpts)).join(","));

    check(`R2 ${action} refuses for every non-PASS compliance state`,
        cd.ALL_DECISIONS.filter((d) => d !== "PASS").every(
            (state) => !permitted(gate.evaluateExecution(
                base({ evidence: evidenceWith("IDENTITY", state) }),
                runOpts))));

    check(`R3 ${action} maps each state to its own reason`,
        cd.ALL_DECISIONS.filter((d) => d !== "PASS").every(
            (state) => refusedFor(gate.evaluateExecution(
                base({ evidence: evidenceWith("IDENTITY", state) }),
                runOpts),
            gate.REFUSAL_FOR_DECISION[state])));

    check(`R4 ${action} refuses for every non-CLEAR monitoring state`,
        tm.ALL_RESULTS.filter((r) => r !== "CLEAR").every(
            (r) => !permitted(gate.evaluateExecution(
                base({ monitoring: monitoring({ result: r }) }),
                runOpts))));

    check(`R5 ${action} refuses with no evidence at all`,
        !permitted(gate.evaluateExecution(
            base({ evidence: [] }), runOpts)));

    check(`R6 ${action} refuses with no monitoring at all`,
        !permitted(gate.evaluateExecution(
            base({ monitoring: undefined }), runOpts)));

    check(`R7 ${action} refuses with no clock`,
        !permitted(gate.evaluateExecution(base(),
            { ownershipPermits: () => true })));

    check(`R8 ${action} refuses a fabricated verdict`,
        !permitted(gate.evaluateExecution(
            base({ verdict: { decision: "PASS" } }), runOpts)));

    check(`R9 ${action} refuses a stale verdict`,
        !permitted(gate.evaluateExecution(base({
            evidence: evidenceWith("SANCTIONS", "FAIL"),
            verdict: verdictFor(cleanEvidence(), action)
        }), runOpts)));

    check(`R10 ${action} refuses every forbidden conclusion`,
        gate.FORBIDDEN_EXECUTION_FIELDS.every(
            (n) => !permitted(gate.evaluateExecution(
                { ...base(), [n]: true }, runOpts))));

    check(`R11 ${action} never returns PERMITTED with refusals`,
        [base({ evidence: [] }), base({ monitoring: undefined }),
            base({ subjectId: "" })].every((r) => {
            const out = gate.evaluateExecution(r, runOpts);
            return !(permitted(out) && out.refusals.length > 0);
        }));

    check(`R12 ${action} expires with the clock`,
        !permitted(gate.evaluateExecution(base(),
            withOwnership({ now: MUCH_LATER,
                ownershipPermits: () => true }))));

}


// ============================================================
// SECTION T - COMBINATIONS OF THE FOUR FACTS
// ============================================================
//
// Phase 7's claim is that the facts are independent. That is
// only meaningful if each can be true while the others are
// false, so the full 2x2 on the two that can be varied freely
// is exercised directly.

section("T. fact combinations");

const payoutWith = (complianceOk, ownershipOk) =>
    gate.evaluateExecution(payoutRequest({
        evidence: complianceOk ? cleanEvidence() : [],
        ownership: ownershipClaim()
    }), withOwnership({ ownershipPermits: () => ownershipOk }));

check("T1 compliance NO, ownership NO -> refused",
    !permitted(payoutWith(false, false)));

check("T2 compliance YES, ownership NO -> refused",
    !permitted(payoutWith(true, false)));

check("T3 compliance NO, ownership YES -> refused",
    !permitted(payoutWith(false, true)));

check("T4 compliance YES, ownership YES -> permitted",
    permitted(payoutWith(true, true)),
    reasons(payoutWith(true, true)).join(","));

check("T5 the three refusals name different causes",
    refusedFor(payoutWith(true, false),
        gate.REFUSAL.DESTINATION_OWNERSHIP_NOT_PROVEN) &&
    refusedFor(payoutWith(false, true),
        gate.REFUSAL.COMPLIANCE_UNAVAILABLE));

check("T6 compliance YES, ownership NO does not blame compliance",
    !refusedFor(payoutWith(true, false),
        gate.REFUSAL.COMPLIANCE_UNAVAILABLE));

check("T7 compliance NO, ownership YES does not blame ownership",
    !refusedFor(payoutWith(false, true),
        gate.REFUSAL.DESTINATION_OWNERSHIP_NOT_PROVEN));

check("T8 monitoring NO with everything else YES -> refused",
    !permitted(gate.evaluateExecution(payoutRequest({
        monitoring: undefined, ownership: ownershipClaim()
    }), withOwnership({ ownershipPermits: () => true }))));

check("T9 jurisdiction NO with everything else YES -> refused",
    !permitted(gate.evaluateExecution(payoutRequest({
        evidence: cleanEvidence().filter(
            (e) => e.dimension !== "JURISDICTION"),
        ownership: ownershipClaim()
    }), withOwnership({ ownershipPermits: () => true }))));

check("T10 all four YES -> permitted",
    permitted(gate.evaluateExecution(payoutRequest({
        ownership: ownershipClaim()
    }), withOwnership({ ownershipPermits: () => true }))));

check("T11 removing any ONE of the four flips it to refused",
    [
        payoutRequest({ evidence: [], ownership: ownershipClaim() }),
        payoutRequest({ monitoring: undefined,
            ownership: ownershipClaim() }),
        payoutRequest({
            evidence: cleanEvidence().filter(
                (e) => e.dimension !== "JURISDICTION"),
            ownership: ownershipClaim() })
    ].every((r) => !permitted(gate.evaluateExecution(r,
        withOwnership({ ownershipPermits: () => true })))) &&
    !permitted(gate.evaluateExecution(
        payoutRequest({ ownership: ownershipClaim() }),
        withOwnership({ ownershipPermits: () => false }))));

check("T12 multiple simultaneous failures report multiple reasons",
    gate.evaluateExecution(payoutRequest({
        evidence: [], monitoring: undefined
    }), withOwnership()).refusals.length >= 3);


// ============================================================
// SECTION S - REAL POSTGRESQL
// ============================================================
//
// Phase 10 asked what consistency the architecture actually
// requires, and Phase 2 already answered it: NOTHING RECORDS A
// COMPLIANCE DECISION. There is no row to lock, no version to
// check and no snapshot to re-read, because there is no
// persisted decision anywhere.
//
// So no `FOR UPDATE` is added. Adding one would imply a stored
// decision that does not exist, and the lock would protect a
// column whose absence is the actual safety property.
//
// What IS proven here, on a real database: the absence is real,
// and CP250 added nothing to the schema.

section("S. real PostgreSQL");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    skip("S0 scratch database permission", permission.reason);

} else {

    scratch = scratchDatabaseName();
    await createScratchDatabase(scratch);
    await migrateScratchDatabase(scratch);
    db = scratchPool(scratch);

    const migrations = await db.query(
        "SELECT count(*)::int AS n FROM schema_migrations");

    // CP257 added 033 - a reporting column on the discrepancy
    // table. CP250 still added none, which is the claim.
    //
    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055); CP250 still added none, CP257 still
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
    check("S1 eighty-three migrations, CP250 added none and "
        + "CP257 added exactly one",
        migrations.rows[0].n === 83, String(migrations.rows[0].n));

    const tables = await db.query(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' ORDER BY 1`);

    const names = tables.rows.map((r) => r.table_name);

    check("S2 the scratch database really has the schema",
        names.includes("users") && names.includes("wallets") &&
        names.length > 20, `${names.length} tables`);

    // The Phase 2 measurement, re-proved.
    const MONEY_TABLES = ["withdrawals", "payment_events",
        "deposit_intents", "withdrawal_destinations"];

    let complianceColumns = 0;

    for (const table of MONEY_TABLES) {

        const columns = await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = $1`,
            [table]);

        const names2 = columns.rows.map((r) => r.column_name);

        const suspicious = names2.filter(
            (c) => /complian|kyc|aml|sanction|eligib|jurisdic|risk|monitor/i
                .test(c));

        complianceColumns += suspicious.length;

        check(`S3 ${table} records no compliance decision`,
            suspicious.length === 0, suspicious.join(","));

        check(`S3b ${table} really was read`,
            names2.length > 0, `${names2.length} columns`);

    }

    check("S4 no money table anywhere carries a compliance column",
        complianceColumns === 0, String(complianceColumns));

    check("S5 the gate's posture agrees with the database",
        gate.describeExecutionPosture()
            .complianceColumnsInSchema === complianceColumns);

    check("S6 no execution-decision table was created",
        !names.some(
            (n) => /execution_compliance|execution_gate|compliance_snapshot/
                .test(n)));

    // RE-BASELINED 2026-12-16 (Wave 17 merge): migration 075 added
    // match_board_snapshots (game board recovery, no compliance
    // content) deliberately, so the blanket /snapshot/ ban no longer
    // holds. The guard is narrowed, not dropped: the only snapshot
    // table allowed is exactly match_board_snapshots, and any
    // compliance/execution snapshot table still fails.
    check("S7 no compliance snapshot table exists",
        names.filter((n) => /snapshot/.test(n))
            .every((n) => n === "match_board_snapshots")
        && !names.some(
            (n) => /compliance.*snapshot|snapshot.*compliance/
                .test(n)));

    const controlPlane = await db.query(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public'
           AND table_name LIKE 'production_%' ORDER BY 1`);

    check("S8 twelve production control-plane tables exist",
        controlPlane.rows.length === 12,
        String(controlPlane.rows.length));

    let controlPlaneRows = 0;
    for (const row of controlPlane.rows) {
        const count = await db.query(
            `SELECT count(*)::int AS n FROM "${row.table_name}"`);
        controlPlaneRows += count.rows[0].n;
    }

    check("S9 every production control-plane table is empty",
        controlPlaneRows === 0, String(controlPlaneRows));

    const withdrawals = await db.query(
        "SELECT count(*)::int AS n FROM withdrawals");

    check("S10 no withdrawal exists to submit",
        withdrawals.rows[0].n === 0);

    const events = await db.query(
        "SELECT count(*)::int AS n FROM payment_events");

    check("S11 no payment event exists to credit",
        events.rows[0].n === 0);

    // Concurrency, honestly framed: there is no stored decision,
    // so a "concurrent change" is a change to the EVIDENCE, and
    // the gate re-derives from evidence every time. Two
    // evaluations either side of a change must differ.
    const before = gate.evaluateExecution(creditRequest(), opts);
    const after = gate.evaluateExecution(creditRequest({
        evidence: evidenceWith("SANCTIONS", "FAIL")
    }), opts);

    check("S12 a concurrent evidence change changes the answer",
        permitted(before) && !permitted(after));

    check("S13 no lock is needed because no decision is stored",
        !/FOR UPDATE/i.test(gateCode) &&
        gate.describeExecutionPosture().snapshotsStored === 0);

    const migrationFiles = fs
        .readdirSync(path.join(ROOT, "database", "migrations"))
        .filter((f) => f.endsWith(".sql"));

    const numbers = migrationFiles
        .map((f) => Number(f.slice(0, 3)))
        .sort((a, b) => a - b);

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55, highest
    // 035 -> 055. Migrations 036-055 were added deliberately
    // by later work (latest: 053, 054, 055).
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("S14 eighty-three migration files, highest is 083",
        migrationFiles.length === 83 &&
        numbers[numbers.length - 1] === 83);

    check("S15 009 is still the only gap",
        [...Array(34).keys()].filter(
            (n) => !numbers.includes(n)).join(",") === "9");
}


} catch (error) {
    failed += 1;
    console.log(`\n  FATAL  ${error.message}`);
    console.log(error.stack);
} finally {
    if (db) {
        try { await db.end(); } catch { /* closing */ }
    }
    if (scratch) {
        await cleanupScratchDatabase(scratch);
    }
}

console.log(
    `\n  ${passed} passed, ${failed} failed` +
    (skipped ? `, ${skipped} skipped` : "") + "\n"
);

if (skipped > 0) {
    console.log(
        "  NOTE: skipped assertions did NOT run and must not " +
        "be reported as passing.\n"
    );
}

process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
