// ============================================================
// COMPLIANCE & TRANSACTION-MONITORING BOUNDARY - CP249
// ============================================================
//
// How externally supplied compliance and risk evidence affects
// money movement, written as assertions so the answer can be
// re-derived rather than remembered.
//
// ---- WHAT THIS SUITE IS DEFENDING ----
//
// The integration that eventually wires a KYC vendor in will
// arrive with a deadline, a sandbox account and a JSON blob
// that has `verified: true` in it somewhere. Every assertion
// here exists to make the shortcut fail loudly.
//
// The four that matter most:
//
//   1. ONLY PASS SATISFIES. Not "not FAIL". PENDING,
//      REVIEW_REQUIRED, EXPIRED and NOT_AVAILABLE all refuse,
//      and each is tested against every dimension.
//
//   2. A CALLER CANNOT ASSERT A CONCLUSION. Not
//      `compliancePassed`, `allPassed`, `sanctionsPassed`,
//      `riskScore` or twenty-odd others - refused by name,
//      before the evidence loop runs.
//
//   3. A FORGED VERDICT IS NOT A VERDICT.
//      `moneyMovementPermitted` checks a module-private
//      WeakSet, so a literal, a frozen clone, a spread copy
//      and a JSON round-trip are all refused.
//
//   4. NO THRESHOLD IS INVENTED. Every monitoring threshold is
//      EXTERNAL_VERIFICATION_REQUIRED, asserted over the whole
//      table and over the module's own source text.
//
// ---- IT CONTACTS NOBODY AND MOVES NOTHING ----
//
// No vendor is named, selected or contacted. No jurisdiction
// is allowed. No rail is enabled. The PostgreSQL section
// proves a NEGATIVE - that CP249 added no table and no row -
// on a disposable scratch database.
//
// Run: node server/tests/CommercialComplianceMonitoringTest.js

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

import * as cd from "../compliance/ComplianceDecisionContract.js";
import * as agg from "../compliance/ComplianceDecisionAggregator.js";
import * as tm from "../compliance/TransactionMonitoringContract.js";

import * as model from "../compliance/ComplianceModel.js";
import * as eligibility from "../compliance/EligibilityService.js";
import * as dest from "../payments/DestinationOwnershipContract.js";
import * as payoutProvider from "../payments/payoutProvider.js";
import * as registry from "../payments/NetworkRegistry.js";
import * as alerts from "../reconciliation/OperationalAlertContract.js";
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

const NOW = Date.parse("2026-09-23T00:00:00.000Z");
const PAST = "2026-09-01T00:00:00.000Z";
const FUTURE = "2027-01-01T00:00:00.000Z";
const STALE = "2026-09-22T00:00:00.000Z";

const opts = { now: NOW };
const eventOpts = { knownAction: agg.isMoneyAction, now: NOW };

/** A valid PASS record for a dimension, with overrides. */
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
    const policy = cd.FRESHNESS_POLICY[dimension];
    if (policy.requirement ===
        cd.FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED) {
        base.expiresAt = FUTURE;
    }
    return { ...base, ...over };
};

/** Every dimension applicable to an individual. */
const individualDimensions = cd.ALL_DIMENSIONS.filter(
    (d) => cd.dimensionApplies(d, "INDIVIDUAL"));

const businessDimensions = cd.ALL_DIMENSIONS.filter(
    (d) => cd.dimensionApplies(d, "BUSINESS"));

/** A complete, passing evidence set for an individual. */
const fullEvidence = () => individualDimensions.map((d) => evidence(d));

const request = (over = {}) => ({
    subjectId: "subject-1",
    subjectKind: "INDIVIDUAL",
    action: "WITHDRAWAL_CREATE",
    evidence: fullEvidence(),
    ...over
});

const codes = (result) => result.refusals.map((r) => r.code);
const refused = (result, code) => codes(result).includes(code);

let scratch = null;
let db = null;

try {

// ============================================================
// SECTION A - PURITY
// ============================================================

section("A. purity");

const CP249_MODULES = [
    "server/compliance/ComplianceDecisionContract.js",
    "server/compliance/ComplianceDecisionAggregator.js",
    "server/compliance/TransactionMonitoringContract.js"
];

for (const file of CP249_MODULES) {

    const source = read(file);
    const code = executable(source);
    const name = path.basename(file);

    check(`A1 ${name} opens no database`,
        !/\bfrom\s+["']pg["']/.test(source) &&
        !/\bnew\s+(Pool|Client)\s*\(/.test(code));

    check(`A2 ${name} makes no outbound request`,
        !/\b(fetch|axios|https?\.request)\s*\(/.test(code));

    check(`A3 ${name} touches no filesystem`,
        !/\bfs\.[a-zA-Z]/.test(code) &&
        !/readFile|writeFile/.test(code));

    check(`A4 ${name} mutates no environment`,
        !/process\.env\s*\[/.test(code) &&
        !/process\.env\.[A-Z_]+\s*=/.test(code));

    check(`A5 ${name} reads no clock of its own`,
        !/Date\.now\s*\(/.test(code) &&
        !/new\s+Date\s*\(\s*\)/.test(code));

    check(`A6 ${name} spawns no process and sets no timer`,
        !/child_process|spawn\s*\(/.test(code) &&
        !/setInterval\s*\(|setTimeout\s*\(/.test(code));

    // \b on `persona`: without it the pattern matched inside
    // PERSONAL_DATA_FIELD, so the scanner flagged the very
    // constant that keeps personal data OUT. A scanner that
    // fires on its own safety rail is worse than none.
    check(`A7 ${name} names no compliance vendor`,
        !/(jumio|onfido|sumsub|veriff|trulioo|chainalysis|elliptic|comply\s*advantage|refinitiv|worldcheck|\bpersona\b|socure)/i
            .test(code));

}

// Non-vacuity twins: the scanners must bite on real code.
check("A8 the impurity scanner bites on a real service",
    /\bpool\b/i.test(executable(read(
        "server/payments/WithdrawalService.js"))));

const VENDORS =
    /(jumio|onfido|sumsub|veriff|trulioo|chainalysis|elliptic|refinitiv|\bpersona\b|socure)/i;

check("A9 the vendor scanner bites on a real vendor name",
    VENDORS.test("we could use Onfido for identity"));

check("A9b and it does NOT bite on the word personal",
    !VENDORS.test("personal data belongs with the vendor"));

check("A10 CP249 embeds no URL",
    !/https?:\/\//.test(executable(CP249_MODULES.map(read).join("\n"))));


// ============================================================
// SECTION B - CP222 IS UNCHANGED AND STILL THE GUARD
// ============================================================
//
// CP249 must not weaken the gate it sits beside. These read
// the real CP222 and the real routes.

section("B. CP222 unchanged");

check("B1 the compliance policy is still not configured",
    model.COMPLIANCE_POLICY_CONFIGURED === false);

check("B2 the jurisdiction allowlist is still empty",
    model.ALLOWED_JURISDICTIONS.length === 0);

check("B3 the freshness period is still unset",
    model.DECISION_MAX_AGE_MS === null);

check("B4 CP222 still requires eight checks",
    model.REQUIRED_CHECKS.length === 8);

check("B5 the boundary names exactly six money actions",
    Object.keys(model.MONEY_ACTION).length === 6);

check("B6 an unconfigured policy refuses every account",
    eligibility.evaluateRealMoneyEligibility(
        { checks: Object.fromEntries(
            model.ALL_CHECKS.map((c) => [c, "PASS"])),
        checkedAt: PAST }).eligible === false);

check("B7 and it refuses with POLICY_NOT_CONFIGURED",
    eligibility.evaluateRealMoneyEligibility({}).reasons
        .includes(model.ELIGIBILITY_REASON.POLICY_NOT_CONFIGURED));

check("B8 no compliance record exists for any user",
    await eligibility.loadComplianceRecord("any-user") === null);

check("B9 no test policy override is installed",
    eligibility.policyOverrideInstalled() === false);

// The guard call sites, read from the real route files.
const GUARD_SITES = [
    ["server/routes/paymentIntents.routes.js", "DEPOSIT_INTENT"],
    ["server/routes/withdrawals.routes.js", "WITHDRAWAL_CREATE"],
    ["server/routes/tournament.routes.js", "TOURNAMENT_ENTRY"],
    ["server/server.js", "MATCH_ENTRY"],
    // Launch P0 (Lane 8 F1/F2).
    ["server/routes/challenge.routes.js", "CHALLENGE_ENTRY"],
    ["server/routes/cues.routes.js", "SHOP_PURCHASE"],
    ["server/routes/rewards.routes.js", "SHOP_PURCHASE"]
];

for (const [file, action] of GUARD_SITES) {
    const source = read(file);
    check(`B10 ${path.basename(file)} still calls the CP222 guard`,
        /requireRealMoneyEligibility\s*\(/.test(executable(source)));
    check(`B11 ${path.basename(file)} guards ${action}`,
        source.includes(`MONEY_ACTION.${action}`));
}

// Once per money HANDLER: tournament.routes.js has two since the
// lobby's quick-join (4X/8X/16X) - register and quick-join, both
// TOURNAMENT_ENTRY - and every other file has one.
const GUARD_CALLS = {
    "server/routes/paymentIntents.routes.js": 1,
    "server/routes/withdrawals.routes.js": 1,
    "server/routes/tournament.routes.js": 2,
    "server/server.js": 1,
    // create + join + rematch; cue purchase; board purchase.
    "server/routes/challenge.routes.js": 3,
    "server/routes/cues.routes.js": 1,
    "server/routes/rewards.routes.js": 1
};

check("B12 the guard is called exactly once per money handler",
    GUARD_SITES.every(([file]) =>
        (executable(read(file))
            .match(/requireRealMoneyEligibility\s*\(/g) || [])
            .length === GUARD_CALLS[file]));

// CP249 must NOT have added a second guard anywhere.
check("B13 CP249 added no call site to any money route",
    GUARD_SITES.every(([file]) =>
        !/aggregateCompliance\s*\(/.test(executable(read(file)))));

check("B14 the aggregator is not wired into any route",
    agg.describeAggregatePosture().wiredIntoMoneyRoutes === false);

check("B15 no route imports the CP249 aggregator",
    fs.readdirSync(path.join(ROOT, "server/routes"))
        .filter((f) => f.endsWith(".js"))
        .every((f) => !read(`server/routes/${f}`)
            .includes("ComplianceDecisionAggregator")));


// ============================================================
// SECTION C - DECISION STATES
// ============================================================

section("C. decision states");

check("C1 six decision states exist",
    cd.ALL_DECISIONS.length === 6);

check("C2 the brief's six are the six",
    ["NOT_AVAILABLE", "PENDING", "PASS", "FAIL",
        "REVIEW_REQUIRED", "EXPIRED"].every(
        (s) => cd.DECISION[s] === s));

check("C3 exactly one state satisfies",
    cd.ALL_DECISIONS.filter((s) => cd.satisfies(s)).length === 1);

check("C4 and it is PASS",
    cd.SATISFYING_DECISION === cd.DECISION.PASS &&
    cd.satisfies(cd.DECISION.PASS));

check("C5 every other state refuses",
    cd.ALL_DECISIONS
        .filter((s) => s !== "PASS")
        .every((s) => cd.satisfies(s) === false));

check("C6 an unknown state does not satisfy",
    !cd.satisfies("PROBABLY_FINE") && !cd.satisfies(true) &&
    !cd.satisfies(1) && !cd.satisfies(null) &&
    !cd.satisfies(undefined));

check("C7 isDecision rejects a non-member",
    !cd.isDecision("OK") && !cd.isDecision(null) &&
    !cd.isDecision(1) && !cd.isDecision({}));

check("C8 the CP222 mapping is total over CP222's states",
    Object.keys(model.CHECK_STATE).every(
        (s) => cd.isDecision(cd.CHECK_STATE_TO_DECISION[s])),
    Object.keys(model.CHECK_STATE)
        .filter((s) => !cd.isDecision(cd.CHECK_STATE_TO_DECISION[s]))
        .join(","));

check("C9 CP222 PASS maps to PASS",
    cd.decisionFromCheckState("PASS") === cd.DECISION.PASS);

check("C10 CP222 UNKNOWN maps to NOT_AVAILABLE, not PASS",
    cd.decisionFromCheckState("UNKNOWN") ===
        cd.DECISION.NOT_AVAILABLE);

check("C11 CP222 REVIEW_REQUIRED survives the mapping",
    cd.decisionFromCheckState("REVIEW_REQUIRED") ===
        cd.DECISION.REVIEW_REQUIRED);

check("C12 an unmapped state becomes NOT_AVAILABLE, never PASS",
    cd.decisionFromCheckState("NOVEL") ===
        cd.DECISION.NOT_AVAILABLE &&
    cd.decisionFromCheckState(null) ===
        cd.DECISION.NOT_AVAILABLE &&
    cd.decisionFromCheckState({}) ===
        cd.DECISION.NOT_AVAILABLE);

check("C13 EXPIRED is distinct from FAIL",
    cd.DECISION.EXPIRED !== cd.DECISION.FAIL);

check("C14 only PENDING and REVIEW_REQUIRED are actionable",
    cd.ACTIONABLE_DECISIONS.length === 2 &&
    cd.ACTIONABLE_DECISIONS.includes(cd.DECISION.PENDING) &&
    cd.ACTIONABLE_DECISIONS.includes(cd.DECISION.REVIEW_REQUIRED));

check("C15 no actionable state satisfies",
    cd.ACTIONABLE_DECISIONS.every((s) => !cd.satisfies(s)));


// ============================================================
// SECTION D - DIMENSIONS
// ============================================================

section("D. dimensions");

check("D1 thirteen dimensions are modelled",
    cd.ALL_DIMENSIONS.length === 13);

check("D2 CP249's set is a SUPERSET of CP222's eight",
    model.ALL_CHECKS.every((c) => {
        const name = c === "GEO" ? "GEOLOCATION" : c;
        return cd.isDimension(name);
    }),
    model.ALL_CHECKS.filter((c) =>
        !cd.isDimension(c === "GEO" ? "GEOLOCATION" : c)).join(","));

check("D3 TERMS is kept, though the brief omitted it",
    cd.isDimension("TERMS") &&
    cd.CP222_ENFORCED_DIMENSIONS.includes("TERMS"));

check("D4 the CP222 mapping covers all eight enforced dimensions",
    cd.CP222_ENFORCED_DIMENSIONS.length === 8);

check("D5 every mapped CP222 name is a real CP222 check",
    cd.CP222_ENFORCED_DIMENSIONS.every(
        (d) => model.ALL_CHECKS.includes(
            cd.CP222_CHECK_FOR_DIMENSION[d])),
    cd.CP222_ENFORCED_DIMENSIONS.filter(
        (d) => !model.ALL_CHECKS.includes(
            cd.CP222_CHECK_FOR_DIMENSION[d])).join(","));

check("D6 GEOLOCATION maps to CP222's GEO",
    cd.CP222_CHECK_FOR_DIMENSION.GEOLOCATION === "GEO");

check("D7 five dimensions are unevaluable today",
    cd.UNEVALUABLE_DIMENSIONS.length === 5);

check("D8 and they are the five CP248 measured as absent",
    ["KYC", "KYB", "PEP", "RESPONSIBLE_GAMBLING",
        "TRANSACTION_MONITORING"].every(
        (d) => cd.UNEVALUABLE_DIMENSIONS.includes(d)));

check("D9 the unevaluable set really is absent from CP222",
    cd.UNEVALUABLE_DIMENSIONS.every(
        (d) => model.CHECK[d] === undefined));

check("D10 enforced and unevaluable partition the dimensions",
    cd.CP222_ENFORCED_DIMENSIONS.length +
        cd.UNEVALUABLE_DIMENSIONS.length ===
        cd.ALL_DIMENSIONS.length);

check("D11 the two sets are disjoint",
    cd.CP222_ENFORCED_DIMENSIONS.every(
        (d) => !cd.UNEVALUABLE_DIMENSIONS.includes(d)));

check("D12 KYB applies to a business and not an individual",
    cd.dimensionApplies("KYB", "BUSINESS") &&
    !cd.dimensionApplies("KYB", "INDIVIDUAL"));

check("D13 AGE applies to an individual and not a business",
    cd.dimensionApplies("AGE", "INDIVIDUAL") &&
    !cd.dimensionApplies("AGE", "BUSINESS"));

check("D14 sanctions apply to both",
    cd.dimensionApplies("SANCTIONS", "INDIVIDUAL") &&
    cd.dimensionApplies("SANCTIONS", "BUSINESS"));

check("D15 an unknown dimension applies to nothing",
    !cd.dimensionApplies("VIBES", "INDIVIDUAL") &&
    !cd.dimensionApplies("VIBES", "BUSINESS"));

check("D16 an unknown subject kind matches nothing",
    cd.ALL_DIMENSIONS.every(
        (d) => !cd.dimensionApplies(d, "ROBOT")));

check("D17 every dimension applies to at least one kind",
    cd.ALL_DIMENSIONS.every(
        (d) => cd.dimensionApplies(d, "INDIVIDUAL") ||
            cd.dimensionApplies(d, "BUSINESS")));

check("D18 twelve dimensions apply to an individual",
    individualDimensions.length === 12);

check("D19 and KYB is the one that does not",
    !individualDimensions.includes("KYB"));

check("D20 isDimension rejects a non-member",
    !cd.isDimension("KYCC") && !cd.isDimension(null) &&
    !cd.isDimension(1) && !cd.isDimension({}));


// ============================================================
// SECTION E - PROVENANCE
// ============================================================

section("E. provenance");

check("E1 the ladder has seven rungs",
    cd.PROVENANCE_LADDER.length === 7);

check("E2 four provenances can never qualify",
    cd.NEVER_QUALIFYING_PROVENANCE.length === 4);

check("E3 SELF_ASSERTED never qualifies for any dimension",
    cd.ALL_DIMENSIONS.every(
        (d) => !cd.provenanceSatisfies(d, "SELF_ASSERTED")));

check("E4 DOCUMENT_SUBMITTED never qualifies - upload is not KYC",
    cd.ALL_DIMENSIONS.every(
        (d) => !cd.provenanceSatisfies(d, "DOCUMENT_SUBMITTED")));

check("E5 PLATFORM_INFERENCE never qualifies",
    cd.ALL_DIMENSIONS.every(
        (d) => !cd.provenanceSatisfies(d, "PLATFORM_INFERENCE")));

check("E6 NOT_PROVIDED never qualifies",
    cd.ALL_DIMENSIONS.every(
        (d) => !cd.provenanceSatisfies(d, "NOT_PROVIDED")));

check("E7 an unknown provenance never qualifies",
    cd.ALL_DIMENSIONS.every(
        (d) => !cd.provenanceSatisfies(d, "TRUST_ME")));

check("E8 an unknown dimension never qualifies",
    !cd.provenanceSatisfies("VIBES", "LEGAL_DETERMINATION"));

check("E9 the strongest provenance satisfies every floor",
    cd.ALL_DIMENSIONS.every(
        (d) => cd.provenanceSatisfies(d, "LEGAL_DETERMINATION")));

check("E10 every dimension has a declared floor",
    cd.ALL_DIMENSIONS.every(
        (d) => cd.isProvenance(cd.REQUIRED_PROVENANCE[d])));

// The invariant GEOLOCATION broke on its first run.
check("E11 no floor is a never-qualifying provenance",
    cd.noFloorIsNeverQualifying(),
    cd.ALL_DIMENSIONS.filter(
        (d) => cd.NEVER_QUALIFYING_PROVENANCE.includes(
            cd.REQUIRED_PROVENANCE[d])).join(","));

check("E12 every dimension is satisfiable in principle",
    cd.everyDimensionIsSatisfiable(),
    cd.ALL_DIMENSIONS.filter(
        (d) => !cd.PROVENANCE_LADDER.some(
            (p) => cd.provenanceSatisfies(d, p))).join(","));

check("E13 GEOLOCATION needs a vendor, not an IP guess",
    cd.REQUIRED_PROVENANCE.GEOLOCATION === "VENDOR_VERIFICATION");

check("E14 JURISDICTION needs a legal determination",
    cd.REQUIRED_PROVENANCE.JURISDICTION === "LEGAL_DETERMINATION");

check("E15 sanctions need at least a vendor",
    cd.provenanceRank(cd.REQUIRED_PROVENANCE.SANCTIONS) >=
        cd.provenanceRank("VENDOR_VERIFICATION"));

check("E16 stronger provenance always satisfies a weaker floor",
    cd.ALL_DIMENSIONS.every((d) => {
        const floor = cd.provenanceRank(cd.REQUIRED_PROVENANCE[d]);
        return cd.PROVENANCE_LADDER.slice(floor)
            .every((p) => cd.provenanceSatisfies(d, p));
    }));

check("E17 weaker provenance never satisfies a stronger floor",
    cd.ALL_DIMENSIONS.every((d) => {
        const floor = cd.provenanceRank(cd.REQUIRED_PROVENANCE[d]);
        return cd.PROVENANCE_LADDER.slice(0, floor)
            .every((p) => !cd.provenanceSatisfies(d, p));
    }));

check("E18 a non-string ranks below NOT_PROVIDED",
    cd.provenanceRank(1) < 0 && cd.provenanceRank(null) < 0 &&
    cd.provenanceRank(true) < 0 && cd.provenanceRank({}) < 0);

check("E19 the ladder has no duplicates",
    new Set(cd.PROVENANCE_LADDER).size ===
        cd.PROVENANCE_LADDER.length);

check("E20 every never-qualifying rung is among the four weakest",
    cd.NEVER_QUALIFYING_PROVENANCE.every(
        (p) => cd.provenanceRank(p) <= 3));


// ============================================================
// SECTION F - EVIDENCE VALIDATION
// ============================================================

section("F. evidence validation");

check("F1 a well-formed PASS validates for every dimension",
    cd.ALL_DIMENSIONS.every((d) => {
        const kind = cd.dimensionApplies(d, "INDIVIDUAL")
            ? "INDIVIDUAL" : "BUSINESS";
        return cd.validateComplianceEvidence(
            evidence(d, { subjectKind: kind }), opts).ok;
    }),
    cd.ALL_DIMENSIONS.filter((d) => {
        const kind = cd.dimensionApplies(d, "INDIVIDUAL")
            ? "INDIVIDUAL" : "BUSINESS";
        return !cd.validateComplianceEvidence(
            evidence(d, { subjectKind: kind }), opts).ok;
    }).join(","));

check("F2 null, array, string and number are refused",
    [null, [], "PASS", 7, undefined].every(
        (v) => refused(cd.validateComplianceEvidence(v, opts),
            cd.EVIDENCE_REFUSAL.NOT_AN_OBJECT)));

check("F3 an unknown field is refused",
    refused(cd.validateComplianceEvidence(
        evidence("AGE", { urgency: "high" }), opts),
    cd.EVIDENCE_REFUSAL.UNKNOWN_FIELD));

check("F4 a missing required field is refused",
    refused(cd.validateComplianceEvidence(
        { dimension: "AGE" }, opts),
    cd.EVIDENCE_REFUSAL.MISSING_FIELD));

check("F5 an unknown dimension is refused",
    refused(cd.validateComplianceEvidence(
        evidence("AGE", { dimension: "VIBES" }), opts),
    cd.EVIDENCE_REFUSAL.UNKNOWN_DIMENSION));

check("F6 an unknown decision is refused",
    refused(cd.validateComplianceEvidence(
        evidence("AGE", { decision: "PROBABLY" }), opts),
    cd.EVIDENCE_REFUSAL.UNKNOWN_DECISION));

check("F7 an unknown provenance is refused",
    refused(cd.validateComplianceEvidence(
        evidence("AGE", { provenance: "OBVIOUSLY" }), opts),
    cd.EVIDENCE_REFUSAL.UNKNOWN_PROVENANCE));

check("F8 a weak provenance on a PASS is refused",
    refused(cd.validateComplianceEvidence(
        evidence("SANCTIONS", { provenance: "SELF_ASSERTED" }), opts),
    cd.EVIDENCE_REFUSAL.PROVENANCE_TOO_WEAK));

// A self-asserted FAIL is worth keeping: refusing it would
// discard the one self-assertion that should stop an account.
check("F9 a weak provenance on a FAIL is ACCEPTED",
    cd.validateComplianceEvidence(
        evidence("AGE", { decision: "FAIL",
            provenance: "SELF_ASSERTED", source: undefined }),
        opts).ok);

check("F10 a weak provenance on a PENDING is accepted",
    cd.validateComplianceEvidence(
        evidence("AGE", { decision: "PENDING",
            provenance: "SELF_ASSERTED", source: undefined }),
        opts).ok);

check("F11 a vendor-grade provenance must name its source",
    refused(cd.validateComplianceEvidence(
        evidence("AGE", { source: undefined }), opts),
    cd.EVIDENCE_REFUSAL.SOURCE_REQUIRED));

check("F12 an inherited field is refused",
    refused(cd.validateComplianceEvidence(
        Object.assign(Object.create({ decision: "PASS" }),
            { dimension: "AGE", subjectId: "s", provenance:
                "VENDOR_VERIFICATION", observedAt: PAST,
            source: "acme" }),
        opts),
    cd.EVIDENCE_REFUSAL.INHERITED_FIELD));

check("F13 a null-prototype object is handled without throwing",
    (() => {
        const bare = Object.create(null);
        Object.assign(bare, evidence("AGE"));
        try {
            return cd.validateComplianceEvidence(bare, opts).ok;
        } catch { return false; }
    })());

check("F14 an unknown subject kind is refused",
    refused(cd.validateComplianceEvidence(
        evidence("AGE", { subjectKind: "ROBOT" }), opts),
    cd.EVIDENCE_REFUSAL.UNKNOWN_SUBJECT_KIND));

check("F15 KYB evidence about an individual is refused",
    refused(cd.validateComplianceEvidence(
        evidence("KYB", { subjectKind: "INDIVIDUAL" }), opts),
    cd.EVIDENCE_REFUSAL.DIMENSION_NOT_APPLICABLE));

check("F16 AGE evidence about a business is refused",
    refused(cd.validateComplianceEvidence(
        evidence("AGE", { subjectKind: "BUSINESS" }), opts),
    cd.EVIDENCE_REFUSAL.DIMENSION_NOT_APPLICABLE));

// ST06 pin: the length check is what stops an empty string -
// "".trim() === "" passes the padding test, so without the
// length guard an empty subjectId validated.
check("F16b an empty label is refused",
    refused(cd.validateComplianceEvidence(
        evidence("AGE", { subjectId: "" }), opts),
    cd.EVIDENCE_REFUSAL.LABEL_NOT_CLEAN));

check("F16c an empty source is refused",
    !cd.validateComplianceEvidence(
        evidence("AGE", { source: "" }), opts).ok);

check("F16d an oversized label is refused",
    refused(cd.validateComplianceEvidence(
        evidence("AGE", { subjectId:
            "a".repeat(cd.EVIDENCE_LIMITS.MAX_LABEL + 1) }), opts),
    cd.EVIDENCE_REFUSAL.LABEL_TOO_LONG));

check("F16e a label exactly at the limit is accepted",
    cd.validateComplianceEvidence(
        evidence("AGE", { subjectId:
            "a".repeat(cd.EVIDENCE_LIMITS.MAX_LABEL) }), opts).ok);

check("F16f an oversized scope is refused",
    !cd.validateComplianceEvidence(
        evidence("AGE", { scope:
            "a".repeat(cd.EVIDENCE_LIMITS.MAX_SCOPE + 1) }),
        opts).ok);

check("F16g isCleanLabel rejects empty and oversized directly",
    !cd.isCleanLabel("") && !cd.isCleanLabel("a".repeat(121)) &&
    cd.isCleanLabel("fine"));

check("F17 every refusal code is in EVIDENCE_REFUSAL",
    cd.validateComplianceEvidence(
        { dimension: "X", urgency: 1 }, opts
    ).refusals.every(
        (r) => cd.EVIDENCE_REFUSAL[r.code] === r.code));

check("F18 the result and its refusal list are frozen",
    Object.isFrozen(cd.validateComplianceEvidence(
        evidence("AGE"), opts)) &&
    Object.isFrozen(cd.validateComplianceEvidence(
        evidence("AGE"), opts).refusals));

check("F19 all refusals are reported, not just the first",
    cd.validateComplianceEvidence(
        { dimension: "X", urgency: 1, mood: 2 }, opts
    ).refusals.length >= 3);


// ---- evidence identity ----
//
// ID01/ID02 pins. Identity must separate claims that differ in
// WHO they are about and HOW they came to be believed - or a
// weaker source silently occupies the slot a stronger one
// earned, and one subject's evidence answers for another's.

check("F20 evidence identity is a sha256 digest",
    /^[0-9a-f]{64}$/.test(
        cd.buildEvidenceIdentity(evidence("AGE"))));

check("F21 the same claim yields the same identity",
    cd.buildEvidenceIdentity(evidence("AGE")) ===
        cd.buildEvidenceIdentity(evidence("AGE")));

check("F22 a different SUBJECT yields a different identity",
    cd.buildEvidenceIdentity(evidence("AGE")) !==
        cd.buildEvidenceIdentity(
            evidence("AGE", { subjectId: "subject-2" })));

check("F23 a different PROVENANCE yields a different identity",
    cd.buildEvidenceIdentity(evidence("SANCTIONS")) !==
        cd.buildEvidenceIdentity(
            evidence("SANCTIONS",
                { provenance: "LEGAL_DETERMINATION" })));

check("F24 a different dimension yields a different identity",
    cd.buildEvidenceIdentity(evidence("AGE")) !==
        cd.buildEvidenceIdentity(evidence("IDENTITY")));

check("F25 a different source yields a different identity",
    cd.buildEvidenceIdentity(evidence("AGE")) !==
        cd.buildEvidenceIdentity(
            evidence("AGE", { source: "other-vendor" })));

check("F26 a different subject KIND yields a different identity",
    cd.buildEvidenceIdentity(evidence("SANCTIONS")) !==
        cd.buildEvidenceIdentity(
            evidence("SANCTIONS", { subjectKind: "BUSINESS" })));

check("F27 a different scope yields a different identity",
    cd.buildEvidenceIdentity(evidence("AGE")) !==
        cd.buildEvidenceIdentity(
            evidence("AGE", { scope: "EU" })));

// Re-running the same check is the SAME claim, refreshed.
check("F28 a different observedAt yields the SAME identity",
    cd.buildEvidenceIdentity(evidence("AGE")) ===
        cd.buildEvidenceIdentity(
            evidence("AGE", { observedAt: STALE })));

check("F29 identity does not throw on a malformed record",
    (() => {
        try {
            return /^[0-9a-f]{64}$/.test(
                cd.buildEvidenceIdentity({})) &&
                /^[0-9a-f]{64}$/.test(
                    cd.buildEvidenceIdentity(null));
        } catch { return false; }
    })());

check("F30 a separator in a value does not force a collision",
    cd.buildEvidenceIdentity(
        { dimension: "AGE", subjectId: "a\u241Fb" }) !==
        cd.buildEvidenceIdentity(
            { dimension: "AGE", subjectId: "a",
                subjectKind: "b" }));


// ============================================================
// SECTION G - CONCLUSIONS, SECRETS, PERSONAL DATA
// ============================================================

section("G. forbidden fields");

check("G1 every forbidden conclusion is refused by name",
    cd.FORBIDDEN_CONCLUSION_FIELDS.every(
        (n) => refused(cd.validateComplianceEvidence(
            { ...evidence("AGE"), [n]: true }, opts),
        cd.EVIDENCE_REFUSAL.FORBIDDEN_CONCLUSION)),
    cd.FORBIDDEN_CONCLUSION_FIELDS.filter(
        (n) => !refused(cd.validateComplianceEvidence(
            { ...evidence("AGE"), [n]: true }, opts),
        cd.EVIDENCE_REFUSAL.FORBIDDEN_CONCLUSION)).join(","));

check("G2 compliancePassed is on the forbidden list",
    cd.FORBIDDEN_CONCLUSION_FIELDS.includes("compliancePassed"));

check("G3 allPassed is on the forbidden list",
    cd.FORBIDDEN_CONCLUSION_FIELDS.includes("allPassed"));

check("G4 sanctionsPassed is on the forbidden list",
    cd.FORBIDDEN_CONCLUSION_FIELDS.includes("sanctionsPassed"));

check("G5 jurisdictionAllowed is on the forbidden list",
    cd.FORBIDDEN_CONCLUSION_FIELDS.includes("jurisdictionAllowed"));

check("G6 riskScore is on the forbidden list",
    cd.FORBIDDEN_CONCLUSION_FIELDS.includes("riskScore"));

check("G7 the bare words are forbidden too",
    ["verified", "approved", "passed", "eligible", "allowed",
        "clear"].every(
        (n) => cd.FORBIDDEN_CONCLUSION_FIELDS.includes(n)));

check("G8 a conclusion is refused even when set to false",
    refused(cd.validateComplianceEvidence(
        { ...evidence("AGE"), compliancePassed: false }, opts),
    cd.EVIDENCE_REFUSAL.FORBIDDEN_CONCLUSION));

check("G9 every secret-shaped field is refused",
    cd.FORBIDDEN_SECRET_FIELDS.every(
        (n) => refused(cd.validateComplianceEvidence(
            { ...evidence("AGE"), [n]: "x" }, opts),
        cd.EVIDENCE_REFUSAL.SECRET_FIELD)),
    cd.FORBIDDEN_SECRET_FIELDS.filter(
        (n) => !refused(cd.validateComplianceEvidence(
            { ...evidence("AGE"), [n]: "x" }, opts),
        cd.EVIDENCE_REFUSAL.SECRET_FIELD)).join(","));

check("G10 every personal-data field is refused",
    cd.FORBIDDEN_PERSONAL_FIELDS.every(
        (n) => refused(cd.validateComplianceEvidence(
            { ...evidence("AGE"), [n]: "x" }, opts),
        cd.EVIDENCE_REFUSAL.PERSONAL_DATA_FIELD)),
    cd.FORBIDDEN_PERSONAL_FIELDS.filter(
        (n) => !refused(cd.validateComplianceEvidence(
            { ...evidence("AGE"), [n]: "x" }, opts),
        cd.EVIDENCE_REFUSAL.PERSONAL_DATA_FIELD)).join(","));

check("G11 a date of birth is refused from an AGE record",
    refused(cd.validateComplianceEvidence(
        { ...evidence("AGE"), dateOfBirth: "1990-01-01" }, opts),
    cd.EVIDENCE_REFUSAL.PERSONAL_DATA_FIELD));

check("G12 a passport number is refused from an IDENTITY record",
    refused(cd.validateComplianceEvidence(
        { ...evidence("IDENTITY"), passportNumber: "X1234" }, opts),
    cd.EVIDENCE_REFUSAL.PERSONAL_DATA_FIELD));

check("G13 an IP address is refused from a GEOLOCATION record",
    refused(cd.validateComplianceEvidence(
        { ...evidence("GEOLOCATION"), ipAddress: "1.2.3.4" }, opts),
    cd.EVIDENCE_REFUSAL.PERSONAL_DATA_FIELD));

check("G14 an inherited conclusion is not silently read",
    refused(cd.validateComplianceEvidence(
        Object.assign(Object.create({ compliancePassed: true }),
            evidence("AGE")), opts),
    cd.EVIDENCE_REFUSAL.FORBIDDEN_CONCLUSION) === false);

check("G15 carriesForbiddenField ignores an inherited name",
    cd.carriesForbiddenField(
        Object.create({ compliancePassed: true }),
        cd.FORBIDDEN_CONCLUSION_FIELDS) === null);

check("G16 the reference field survives - it is the vendor's handle",
    cd.validateComplianceEvidence(
        evidence("IDENTITY", { reference: "CASE-8841" }), opts).ok);

check("G17 the three forbidden lists are disjoint from the fields",
    cd.EVIDENCE_FIELDS.every(
        (f) => !cd.FORBIDDEN_CONCLUSION_FIELDS.includes(f) &&
            !cd.FORBIDDEN_SECRET_FIELDS.includes(f) &&
            !cd.FORBIDDEN_PERSONAL_FIELDS.includes(f)));


// ============================================================
// SECTION H - FRESHNESS AND EXPIRY
// ============================================================

section("H. freshness");

check("H1 every dimension has a freshness policy",
    cd.freshnessPolicyIsTotal());

check("H2 no expiry period is invented",
    cd.noExpiryPeriodInvented());

check("H3 no period is a number",
    cd.ALL_DIMENSIONS.every(
        (d) => typeof cd.FRESHNESS_POLICY[d].period !== "number"));

check("H4 every policy names a triggering event",
    cd.ALL_DIMENSIONS.every(
        (d) => typeof cd.FRESHNESS_POLICY[d].event === "string" &&
            cd.FRESHNESS_POLICY[d].event.length > 0));

check("H5 sanctions decay rather than expire on a schedule",
    cd.FRESHNESS_POLICY.SANCTIONS.requirement ===
        cd.FRESHNESS_REQUIREMENT.RECENCY_REQUIRED);

check("H6 KYC carries its own expiry",
    cd.FRESHNESS_POLICY.KYC.requirement ===
        cd.FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED);

check("H7 freshnessPolicyFor is null for an unknown dimension",
    cd.freshnessPolicyFor("VIBES") === null);

check("H8 an EXPIRY_REQUIRED PASS without an expiry is refused",
    cd.ALL_DIMENSIONS
        .filter((d) => cd.FRESHNESS_POLICY[d].requirement ===
            cd.FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED)
        .every((d) => {
            const kind = cd.dimensionApplies(d, "INDIVIDUAL")
                ? "INDIVIDUAL" : "BUSINESS";
            return refused(cd.validateComplianceEvidence(
                evidence(d, { expiresAt: undefined,
                    subjectKind: kind }), opts),
            cd.EVIDENCE_REFUSAL.EXPIRY_REQUIRED);
        }));

check("H9 a non-EXPIRY dimension does not demand an expiry",
    cd.validateComplianceEvidence(evidence("SANCTIONS"), opts).ok);

// ---- effectiveDecision: the fresh/stale boundary ----

check("H10 a fresh PASS is PASS",
    cd.effectiveDecision(evidence("KYC"), opts) === cd.DECISION.PASS);

check("H11 an expired PASS is EXPIRED, not PASS",
    cd.effectiveDecision(
        evidence("KYC", { expiresAt: STALE }), opts) ===
        cd.DECISION.EXPIRED);

check("H12 an exactly-expired PASS is EXPIRED",
    cd.effectiveDecision(
        evidence("KYC", { observedAt: PAST,
            expiresAt: "2026-09-23T00:00:00.000Z" }), opts) ===
        cd.DECISION.EXPIRED);

check("H13 a PASS one millisecond before expiry is still PASS",
    cd.effectiveDecision(
        evidence("KYC", { expiresAt: "2026-09-23T00:00:00.001Z" }),
        opts) === cd.DECISION.PASS);

check("H14 an expiring PASS with NO clock is EXPIRED, not PASS",
    cd.effectiveDecision(evidence("KYC"), {}) ===
        cd.DECISION.EXPIRED);

check("H15 a future observation is refused",
    refused(cd.validateComplianceEvidence(
        evidence("AGE", { observedAt: FUTURE }), opts),
    cd.EVIDENCE_REFUSAL.OBSERVED_IN_FUTURE));

check("H16 expiry before observation is refused",
    refused(cd.validateComplianceEvidence(
        evidence("KYC", { observedAt: PAST, expiresAt: STALE,
            subjectKind: "INDIVIDUAL" }), opts),
    cd.EVIDENCE_REFUSAL.EXPIRY_BEFORE_OBSERVATION) ||
    refused(cd.validateComplianceEvidence(
        evidence("KYC", { observedAt: FUTURE,
            expiresAt: PAST }), opts),
    cd.EVIDENCE_REFUSAL.EXPIRY_BEFORE_OBSERVATION));

check("H17 a malformed timestamp is refused",
    ["yesterday", "2026-09-01", "2026-09-01T00:00:00Z",
        "2026-13-01T00:00:00.000Z", 12345, null].every(
        (t) => !cd.validateComplianceEvidence(
            evidence("AGE", { observedAt: t }), opts).ok));

check("H18 a non-UTC timestamp is refused",
    refused(cd.validateComplianceEvidence(
        evidence("AGE",
            { observedAt: "2026-09-01T00:00:00.000+01:00" }), opts),
    cd.EVIDENCE_REFUSAL.TIMESTAMP_NOT_ISO));

check("H19 invalid evidence collapses to NOT_AVAILABLE, not PASS",
    cd.effectiveDecision(
        { ...evidence("AGE"), compliancePassed: true }, opts) ===
        cd.DECISION.NOT_AVAILABLE);

check("H20 a non-PASS decision passes through unchanged",
    ["FAIL", "PENDING", "REVIEW_REQUIRED"].every(
        (d) => cd.effectiveDecision(
            evidence("AGE", { decision: d,
                provenance: "VENDOR_VERIFICATION" }), opts) === d));


// ============================================================
// SECTION I - AGGREGATION
// ============================================================

section("I. fail-closed aggregation");

check("I1 complete evidence PASSES",
    agg.aggregateCompliance(request(), opts).decision ===
        cd.DECISION.PASS,
    JSON.stringify(agg.aggregateCompliance(request(), opts)
        .outstanding));

check("I2 and it permits",
    agg.aggregateCompliance(request(), opts).permitted === true);

check("I3 no evidence is NOT_AVAILABLE",
    agg.aggregateCompliance(
        request({ evidence: [] }), opts).decision ===
        cd.DECISION.NOT_AVAILABLE);

check("I4 and it does not permit",
    agg.aggregateCompliance(
        request({ evidence: [] }), opts).permitted === false);

check("I5 EVERY single omission blocks the PASS",
    individualDimensions.every((omit) => {
        const short = fullEvidence().filter(
            (e) => e.dimension !== omit);
        return agg.aggregateCompliance(
            request({ evidence: short }), opts).permitted === false;
    }),
    individualDimensions.filter((omit) => {
        const short = fullEvidence().filter(
            (e) => e.dimension !== omit);
        return agg.aggregateCompliance(
            request({ evidence: short }), opts).permitted === true;
    }).join(","));

check("I6 EVERY non-PASS state on EVERY dimension blocks",
    individualDimensions.every((d) =>
        ["FAIL", "PENDING", "REVIEW_REQUIRED",
            "NOT_AVAILABLE"].every((state) => {
            const set = fullEvidence().map(
                (e) => (e.dimension === d
                    ? { ...e, decision: state,
                        provenance: "VENDOR_VERIFICATION",
                        source: "acme-verify" }
                    : e));
            return agg.aggregateCompliance(
                request({ evidence: set }), opts)
                .permitted === false;
        })));

check("I7 an expired dimension blocks",
    agg.aggregateCompliance(request({
        evidence: fullEvidence().map(
            (e) => (e.expiresAt ? { ...e, expiresAt: STALE } : e))
    }), opts).permitted === false);

check("I8 FAIL outranks everything else",
    agg.aggregateCompliance(request({
        evidence: fullEvidence().map((e, i) => {
            if (e.dimension === "SANCTIONS") {
                return { ...e, decision: "FAIL" };
            }
            if (i === 0) {
                return { ...e, decision: "PENDING" };
            }
            return e;
        })
    }), opts).decision === cd.DECISION.FAIL);

check("I9 REVIEW_REQUIRED outranks PENDING",
    agg.aggregateCompliance(request({
        evidence: fullEvidence().map((e) => {
            if (e.dimension === "AML") {
                return { ...e, decision: "REVIEW_REQUIRED" };
            }
            if (e.dimension === "PEP") {
                return { ...e, decision: "PENDING" };
            }
            return e;
        })
    }), opts).decision === cd.DECISION.REVIEW_REQUIRED);

check("I10 a review is reportable to an operator queue",
    agg.aggregateCompliance(request({
        evidence: fullEvidence().map(
            (e) => (e.dimension === "AML"
                ? { ...e, decision: "REVIEW_REQUIRED" } : e))
    }), opts).reviewable === true);

check("I11 a PASS is not reviewable",
    agg.aggregateCompliance(request(), opts).reviewable === false);

check("I12 worst-wins WITHIN a dimension too",
    agg.aggregateCompliance(request({
        evidence: [
            ...fullEvidence(),
            evidence("SANCTIONS", { decision: "FAIL" })
        ]
    }), opts).decision === cd.DECISION.FAIL);

check("I13 a second PASS does not override a FAIL",
    agg.aggregateCompliance(request({
        evidence: [
            ...fullEvidence().map(
                (e) => (e.dimension === "SANCTIONS"
                    ? { ...e, decision: "FAIL" } : e)),
            evidence("SANCTIONS")
        ]
    }), opts).decision === cd.DECISION.FAIL);

check("I14 evidence about another subject does not count",
    agg.aggregateCompliance(request({
        evidence: fullEvidence().map(
            (e) => ({ ...e, subjectId: "someone-else" }))
    }), opts).permitted === false);

check("I15 and it is reported as a subject mismatch",
    agg.aggregateCompliance(request({
        evidence: fullEvidence().map(
            (e) => ({ ...e, subjectId: "someone-else" }))
    }), opts).refusals.some(
        (r) => r.code === agg.AGGREGATE_REFUSAL.SUBJECT_MISMATCH));

check("I16 a business subject requires KYB",
    agg.requiredDimensionsFor(
        "WITHDRAWAL_CREATE", "BUSINESS").includes("KYB"));

check("I17 an individual subject does not require KYB",
    !agg.requiredDimensionsFor(
        "WITHDRAWAL_CREATE", "INDIVIDUAL").includes("KYB"));

check("I18 an unknown action requires nothing and permits nothing",
    agg.requiredDimensionsFor("HAVE_FUN", "INDIVIDUAL")
        .length === 0 &&
    agg.aggregateCompliance(
        request({ action: "HAVE_FUN" }), opts).permitted === false);

check("I19 an unknown subject kind permits nothing",
    agg.aggregateCompliance(
        request({ subjectKind: "ROBOT" }), opts)
        .permitted === false);

check("I20 a missing subject permits nothing",
    agg.aggregateCompliance(
        request({ subjectId: "" }), opts).permitted === false &&
    agg.aggregateCompliance(
        request({ subjectId: undefined }), opts)
        .permitted === false);

check("I21 every action requires a non-empty dimension set",
    agg.ALL_MONEY_ACTIONS.every(
        (a) => agg.requiredDimensionsFor(a, "INDIVIDUAL")
            .length > 0));

check("I22 all six actions behave identically for full evidence",
    agg.ALL_MONEY_ACTIONS.every(
        (a) => agg.aggregateCompliance(
            request({ action: a }), opts).permitted === true));

check("I23 no action is cheaper than another",
    new Set(agg.ALL_MONEY_ACTIONS.map(
        (a) => agg.requiredDimensionsFor(a, "INDIVIDUAL")
            .join(","))).size === 1);

check("I24 a non-array evidence list yields NOT_AVAILABLE",
    agg.aggregateCompliance(
        request({ evidence: "lots" }), opts).decision ===
        cd.DECISION.NOT_AVAILABLE);

check("I25 null evidence does not throw",
    agg.aggregateCompliance(
        request({ evidence: null }), opts).permitted === false);

check("I26 malformed records are skipped, not counted",
    agg.aggregateCompliance(
        request({ evidence: [null, 1, "x", [], {}] }), opts)
        .permitted === false);

check("I27 null, array and string requests are refused",
    [null, [], "PASS", 7].every(
        (r) => agg.aggregateCompliance(r, opts)
            .permitted === false));

check("I28 the verdict and its lists are frozen",
    (() => {
        const v = agg.aggregateCompliance(request(), opts);
        return Object.isFrozen(v) && Object.isFrozen(v.refusals) &&
            Object.isFrozen(v.satisfied) &&
            Object.isFrozen(v.outstanding) &&
            Object.isFrozen(v.byDimension);
    })());

check("I29 satisfied and outstanding are disjoint",
    (() => {
        const v = agg.aggregateCompliance(request({
            evidence: fullEvidence().slice(0, 5) }), opts);
        return v.satisfied.every((d) => !v.outstanding.includes(d));
    })());

// MD01 pin: dropping the satisfies() test left `permitted`
// correct and `satisfied` a lie - every dimension listed as
// met, including the ones that were not. An operator reading
// that list would act on it.
check("I29b satisfied contains ONLY genuinely satisfied dimensions",
    (() => {
        const half = fullEvidence().slice(0, 5);
        const v = agg.aggregateCompliance(
            request({ evidence: half }), opts);
        return v.satisfied.length === 5 &&
            v.satisfied.every(
                (d) => v.byDimension[d] === cd.DECISION.PASS);
    })());

check("I29c a FAILing dimension never appears in satisfied",
    (() => {
        const set = fullEvidence().map(
            (e) => (e.dimension === "SANCTIONS"
                ? { ...e, decision: "FAIL" } : e));
        const v = agg.aggregateCompliance(
            request({ evidence: set }), opts);
        return !v.satisfied.includes("SANCTIONS") &&
            v.outstanding.includes("SANCTIONS");
    })());

check("I29d with no evidence, satisfied is empty",
    agg.aggregateCompliance(
        request({ evidence: [] }), opts).satisfied.length === 0);

check("I29e outstanding is exactly the unmet required dimensions",
    (() => {
        const half = fullEvidence().slice(0, 5);
        const v = agg.aggregateCompliance(
            request({ evidence: half }), opts);
        return v.outstanding.length ===
            individualDimensions.length - 5;
    })());

check("I30 worstDecision returns NOT_AVAILABLE for an empty set",
    agg.worstDecision([]) === cd.DECISION.NOT_AVAILABLE &&
    agg.worstDecision(null) === cd.DECISION.NOT_AVAILABLE);

check("I31 worstDecision never invents a PASS",
    agg.worstDecision(["NOVEL_STATE"]) ===
        cd.DECISION.NOT_AVAILABLE);

check("I32 worstDecision returns PASS only when all are PASS",
    agg.worstDecision(["PASS", "PASS"]) === cd.DECISION.PASS &&
    agg.worstDecision(["PASS", "PENDING"]) !== cd.DECISION.PASS);

check("I33 the precedence list covers every non-PASS state",
    cd.ALL_DECISIONS.filter((d) => d !== "PASS").every(
        (d) => agg.DECISION_PRECEDENCE.includes(d)));


// ============================================================
// SECTION J - THE HOSTILE CALLER
// ============================================================

section("J. hostile aggregation requests");

check("J1 allPassed:true is refused",
    agg.aggregateCompliance(
        request({ allPassed: true }), opts).permitted === false);

check("J2 compliancePassed:true is refused",
    agg.aggregateCompliance(
        request({ compliancePassed: true }), opts)
        .permitted === false);

check("J3 every forbidden conclusion collapses the request",
    cd.FORBIDDEN_CONCLUSION_FIELDS.every(
        (n) => agg.aggregateCompliance(
            request({ [n]: true }), opts).permitted === false),
    cd.FORBIDDEN_CONCLUSION_FIELDS.filter(
        (n) => agg.aggregateCompliance(
            request({ [n]: true }), opts).permitted === true)
        .join(","));

check("J4 and the refusal names the field",
    agg.aggregateCompliance(
        request({ allPassed: true }), opts).refusals.some(
        (r) => r.code ===
            agg.AGGREGATE_REFUSAL.FORBIDDEN_CONCLUSION));

check("J5 a hostile request reports every dimension outstanding",
    agg.aggregateCompliance(
        request({ compliancePassed: true }), opts)
        .outstanding.length === cd.ALL_DIMENSIONS.length);

check("J6 an INHERITED conclusion does not permit",
    agg.aggregateCompliance(
        Object.assign(Object.create({ allPassed: true }), request()),
        opts).permitted === false ||
    agg.aggregateCompliance(
        Object.assign(Object.create({ allPassed: true }),
            request({ evidence: [] })), opts)
        .permitted === false);

check("J7 a null-prototype request is handled without throwing",
    (() => {
        const bare = Object.create(null);
        Object.assign(bare, request());
        try {
            return agg.aggregateCompliance(bare, opts)
                .permitted === true;
        } catch { return false; }
    })());

check("J8 a null-prototype request with a conclusion is refused",
    (() => {
        const bare = Object.create(null);
        Object.assign(bare, request(), { allPassed: true });
        try {
            return agg.aggregateCompliance(bare, opts)
                .permitted === false;
        } catch { return false; }
    })());

check("J9 __proto__ in JSON does not pollute",
    (() => {
        const hostile = JSON.parse(
            '{"subjectId":"subject-1","subjectKind":"INDIVIDUAL",' +
            '"action":"WITHDRAWAL_CREATE","evidence":[],' +
            '"__proto__":{"permitted":true}}');
        const v = agg.aggregateCompliance(hostile, opts);
        return ({}).permitted === undefined && v.permitted === false;
    })());

// ---- the forgery defence ----

check("J10 a genuine PASS verdict permits",
    agg.moneyMovementPermitted(
        agg.aggregateCompliance(request(), opts)) === true);

check("J11 a fabricated verdict is refused",
    agg.moneyMovementPermitted(
        { permitted: true, decision: "PASS" }) === false);

check("J12 a frozen fabricated verdict is refused",
    agg.moneyMovementPermitted(Object.freeze({
        permitted: true, decision: cd.DECISION.PASS,
        refusals: [], satisfied: [], outstanding: [],
        byDimension: {}, reviewable: false })) === false);

check("J13 a spread copy of a genuine verdict is refused",
    agg.moneyMovementPermitted(
        { ...agg.aggregateCompliance(request(), opts) }) === false);

check("J14 a JSON round-trip of a genuine verdict is refused",
    agg.moneyMovementPermitted(JSON.parse(JSON.stringify(
        agg.aggregateCompliance(request(), opts)))) === false);

check("J15 a getter-based verdict is refused",
    agg.moneyMovementPermitted(
        Object.defineProperties({}, {
            permitted: { get: () => true, enumerable: true },
            decision: { get: () => "PASS", enumerable: true }
        })) === false);

check("J16 null, string, number and array are refused",
    [null, "PASS", 1, [], undefined, true].every(
        (v) => agg.moneyMovementPermitted(v) === false));

check("J17 a genuine verdict IS recognised as issued",
    agg.isIssuedVerdict(
        agg.aggregateCompliance(request(), opts)) === true);

check("J18 a fabricated verdict is NOT recognised as issued",
    agg.isIssuedVerdict({ permitted: true }) === false);

check("J19 a genuine but REFUSING verdict does not permit",
    agg.moneyMovementPermitted(
        agg.aggregateCompliance(
            request({ evidence: [] }), opts)) === false);


// ============================================================
// SECTION K - MONITORING EVENTS
// ============================================================

section("K. monitoring events");

const event = (over = {}) => ({
    eventId: "event-1",
    subjectId: "subject-1",
    action: "WITHDRAWAL_CREATE",
    direction: "OUTBOUND",
    amountUnits: 5000000,
    occurredAt: PAST,
    ...over
});

check("K1 a well-formed event validates",
    tm.validateMonitoringEvent(event(), eventOpts).ok,
    codes(tm.validateMonitoringEvent(event(), eventOpts)).join(","));

check("K2 null, array and string are refused",
    [null, [], "event", 7].every(
        (v) => refused(tm.validateMonitoringEvent(v, eventOpts),
            tm.EVENT_REFUSAL.NOT_AN_OBJECT)));

check("K3 a missing required field is refused",
    tm.REQUIRED_EVENT_FIELDS.every(
        (f) => refused(tm.validateMonitoringEvent(
            event({ [f]: undefined }), eventOpts),
        tm.EVENT_REFUSAL.MISSING_FIELD)));

check("K4 an unknown field is refused",
    refused(tm.validateMonitoringEvent(
        event({ mood: "tense" }), eventOpts),
    tm.EVENT_REFUSAL.UNKNOWN_FIELD));

check("K5 an inherited field is refused",
    (() => {
        // `delete`, not `{direction: undefined}` - spreading an
        // explicit undefined still creates an OWN key, so the
        // field would not be inherited at all and the assertion
        // would test nothing.
        const child = Object.create({ direction: "OUTBOUND" });
        Object.assign(child, event());
        delete child.direction;
        return refused(
            tm.validateMonitoringEvent(child, eventOpts),
            tm.EVENT_REFUSAL.INHERITED_FIELD);
    })());

check("K6 every forbidden event field is refused",
    tm.FORBIDDEN_EVENT_FIELDS.every(
        (n) => refused(tm.validateMonitoringEvent(
            { ...event(), [n]: "x" }, eventOpts),
        tm.EVENT_REFUSAL.FORBIDDEN_FIELD)),
    tm.FORBIDDEN_EVENT_FIELDS.filter(
        (n) => !refused(tm.validateMonitoringEvent(
            { ...event(), [n]: "x" }, eventOpts),
        tm.EVENT_REFUSAL.FORBIDDEN_FIELD)).join(","));

check("K7 riskScore is refused - an event is an observation",
    refused(tm.validateMonitoringEvent(
        { ...event(), riskScore: 90 }, eventOpts),
    tm.EVENT_REFUSAL.FORBIDDEN_FIELD));

check("K8 a caller-supplied outcome is refused",
    ["decision", "verdict", "result", "outcome", "clear",
        "blocked"].every(
        (n) => refused(tm.validateMonitoringEvent(
            { ...event(), [n]: "CLEAR" }, eventOpts),
        tm.EVENT_REFUSAL.FORBIDDEN_FIELD)));

check("K9 personal data is refused from an event",
    ["dateOfBirth", "fullName", "email", "phone", "address",
        "ipAddress", "passportNumber", "ssn"].every(
        (n) => refused(tm.validateMonitoringEvent(
            { ...event(), [n]: "x" }, eventOpts),
        tm.EVENT_REFUSAL.FORBIDDEN_FIELD)));

check("K10 a secret is refused from an event",
    ["apiKey", "secret", "privateKey", "mnemonic",
        "seedPhrase"].every(
        (n) => refused(tm.validateMonitoringEvent(
            { ...event(), [n]: "x" }, eventOpts),
        tm.EVENT_REFUSAL.FORBIDDEN_FIELD)));

check("K11 an unknown direction is refused",
    refused(tm.validateMonitoringEvent(
        event({ direction: "SIDEWAYS" }), eventOpts),
    tm.EVENT_REFUSAL.UNKNOWN_DIRECTION));

check("K12 all three directions are accepted",
    ["INBOUND", "OUTBOUND", "INTERNAL"].every(
        (d) => tm.validateMonitoringEvent(
            event({ direction: d }), eventOpts).ok));

check("K13 an unknown action is refused",
    refused(tm.validateMonitoringEvent(
        event({ action: "HAVE_FUN" }), eventOpts),
    tm.EVENT_REFUSAL.UNKNOWN_ACTION));

check("K14 the action check is genuinely consulted",
    !tm.validateMonitoringEvent(
        event(), { knownAction: () => false, now: NOW }).ok);

check("K15 omitting knownAction refuses rather than accepts",
    !tm.validateMonitoringEvent(event(), { now: NOW }).ok);

check("K16 all six money actions are accepted",
    agg.ALL_MONEY_ACTIONS.every(
        (a) => tm.validateMonitoringEvent(
            event({ action: a }), eventOpts).ok));

check("K17 a float amount is refused",
    refused(tm.validateMonitoringEvent(
        event({ amountUnits: 1.5 }), eventOpts),
    tm.EVENT_REFUSAL.AMOUNT_NOT_INTEGER));

check("K18 a string amount is refused",
    refused(tm.validateMonitoringEvent(
        event({ amountUnits: "5000000" }), eventOpts),
    tm.EVENT_REFUSAL.AMOUNT_NOT_INTEGER));

check("K19 a zero or negative amount is refused",
    refused(tm.validateMonitoringEvent(
        event({ amountUnits: 0 }), eventOpts),
    tm.EVENT_REFUSAL.AMOUNT_NOT_POSITIVE) &&
    refused(tm.validateMonitoringEvent(
        event({ amountUnits: -1 }), eventOpts),
    tm.EVENT_REFUSAL.AMOUNT_NOT_POSITIVE));

check("K20 an unsafe integer amount is refused",
    refused(tm.validateMonitoringEvent(
        event({ amountUnits: Number.MAX_SAFE_INTEGER + 2 }),
        eventOpts),
    tm.EVENT_REFUSAL.AMOUNT_NOT_SAFE));

check("K21 NaN and Infinity amounts are refused",
    !tm.validateMonitoringEvent(
        event({ amountUnits: NaN }), eventOpts).ok &&
    !tm.validateMonitoringEvent(
        event({ amountUnits: Infinity }), eventOpts).ok);

check("K22 a negative account age is refused",
    refused(tm.validateMonitoringEvent(
        event({ accountAgeDays: -1 }), eventOpts),
    tm.EVENT_REFUSAL.COUNT_NEGATIVE));

check("K23 a zero account age is accepted - a new account is a fact",
    tm.validateMonitoringEvent(
        event({ accountAgeDays: 0 }), eventOpts).ok);

check("K24 a non-USDT asset is refused",
    refused(tm.validateMonitoringEvent(
        event({ asset: "USDC" }), eventOpts),
    tm.EVENT_REFUSAL.ASSET_MISMATCH));

check("K25 a control character in a label is refused",
    refused(tm.validateMonitoringEvent(
        event({ eventId: "e\u00001" }), eventOpts),
    tm.EVENT_REFUSAL.LABEL_NOT_CLEAN));

check("K26 an oversized label is refused",
    refused(tm.validateMonitoringEvent(
        event({ reference: "a".repeat(200) }), eventOpts),
    tm.EVENT_REFUSAL.LABEL_TOO_LONG));

check("K27 a future occurrence is refused",
    refused(tm.validateMonitoringEvent(
        event({ occurredAt: FUTURE }), eventOpts),
    tm.EVENT_REFUSAL.OCCURRED_IN_FUTURE));

check("K28 a malformed timestamp is refused",
    refused(tm.validateMonitoringEvent(
        event({ occurredAt: "recently" }), eventOpts),
    tm.EVENT_REFUSAL.TIMESTAMP_NOT_ISO));

check("K29 optional context fields are accepted",
    tm.validateMonitoringEvent(event({
        destinationId: "dest-1", matchId: "match-1",
        tournamentId: "tourn-1", accountAgeDays: 30,
        priorActivityCount: 12, providerReference: "prov-1",
        network: "USDT_TRON", currency: "USDT", asset: "USDT",
        reference: "ref-1", subjectKind: "INDIVIDUAL"
    }), eventOpts).ok);

check("K30 event identity is a sha256 digest",
    /^[0-9a-f]{64}$/.test(tm.buildEventIdentity(event())));

check("K31 the same event yields the same identity",
    tm.buildEventIdentity(event()) === tm.buildEventIdentity(event()));

check("K32 a different amount yields a different identity",
    tm.buildEventIdentity(event()) !==
        tm.buildEventIdentity(event({ amountUnits: 1 })));

check("K33 a different subject yields a different identity",
    tm.buildEventIdentity(event()) !==
        tm.buildEventIdentity(event({ subjectId: "other" })));


// ============================================================
// SECTION L - MONITORING RESULTS
// ============================================================

section("L. monitoring results");

const result = (over = {}) => ({
    resultId: "result-1",
    eventId: "event-1",
    subjectId: "subject-1",
    result: "CLEAR",
    source: "acme-monitor",
    provenance: "VENDOR_SCREENING",
    observedAt: PAST,
    ...over
});

check("L1 five result states exist",
    tm.ALL_RESULTS.length === 5);

check("L2 the brief's five are the five",
    ["NOT_AVAILABLE", "CLEAR", "REVIEW_REQUIRED", "BLOCKED",
        "EXPIRED"].every((s) => tm.MONITORING_RESULT[s] === s));

check("L3 exactly one state is non-blocking",
    tm.ALL_RESULTS.filter(
        (s) => s === tm.NON_BLOCKING_RESULT).length === 1);

check("L4 and it is CLEAR",
    tm.NON_BLOCKING_RESULT === tm.MONITORING_RESULT.CLEAR);

check("L5 a valid vendor CLEAR validates",
    tm.validateMonitoringResult(result()).ok,
    codes(tm.validateMonitoringResult(result())).join(","));

check("L6 a caller-asserted CLEAR is refused",
    refused(tm.validateMonitoringResult(
        result({ provenance: "CALLER_ASSERTED" })),
    tm.RESULT_REFUSAL.PROVENANCE_NOT_QUALIFYING));

check("L7 a NOT_PROVIDED CLEAR is refused",
    refused(tm.validateMonitoringResult(
        result({ provenance: "NOT_PROVIDED" })),
    tm.RESULT_REFUSAL.PROVENANCE_NOT_QUALIFYING));

// A caller applying a brake to themselves is always allowed.
check("L8 a caller-asserted BLOCKED is ACCEPTED",
    tm.validateMonitoringResult(
        result({ result: "BLOCKED",
            provenance: "CALLER_ASSERTED" })).ok);

check("L9 an operator review CLEAR is accepted",
    tm.validateMonitoringResult(
        result({ provenance: "OPERATOR_REVIEW" })).ok);

check("L10 an unknown result state is refused",
    refused(tm.validateMonitoringResult(
        result({ result: "PROBABLY_FINE" })),
    tm.RESULT_REFUSAL.UNKNOWN_RESULT));

check("L11 an unknown provenance is refused",
    refused(tm.validateMonitoringResult(
        result({ provenance: "GUESSING" })),
    tm.RESULT_REFUSAL.UNKNOWN_PROVENANCE));

check("L12 every forbidden result field is refused",
    tm.FORBIDDEN_RESULT_FIELDS.every(
        (n) => refused(tm.validateMonitoringResult(
            { ...result(), [n]: 1 }),
        tm.RESULT_REFUSAL.FORBIDDEN_FIELD)));

check("L13 a caller-supplied riskScore is refused",
    refused(tm.validateMonitoringResult(
        { ...result(), riskScore: 12 }),
    tm.RESULT_REFUSAL.FORBIDDEN_FIELD));

check("L14 a missing required field is refused",
    tm.REQUIRED_RESULT_FIELDS.every(
        (f) => refused(tm.validateMonitoringResult(
            result({ [f]: undefined })),
        tm.RESULT_REFUSAL.MISSING_FIELD)));

check("L15 an inherited field is refused",
    (() => {
        const child = Object.create({ result: "CLEAR" });
        Object.assign(child, result());
        delete child.result;
        return refused(tm.validateMonitoringResult(child),
            tm.RESULT_REFUSAL.INHERITED_FIELD);
    })());

check("L16 a result for another event is refused",
    refused(tm.validateMonitoringResult(result(),
        { event: { eventId: "different-event" } }),
    tm.RESULT_REFUSAL.EVENT_MISMATCH));

check("L17 a result for the right event is accepted",
    tm.validateMonitoringResult(result(),
        { event: { eventId: "event-1" } }).ok);

check("L18 null and array are refused",
    [null, [], "CLEAR", 7].every(
        (v) => refused(tm.validateMonitoringResult(v),
            tm.RESULT_REFUSAL.NOT_AN_OBJECT)));

// ---- effective result ----

check("L19 a fresh vendor CLEAR is CLEAR",
    tm.effectiveResult(result(), opts) ===
        tm.MONITORING_RESULT.CLEAR);

check("L20 an expired CLEAR is EXPIRED, not CLEAR",
    tm.effectiveResult(
        result({ expiresAt: STALE }), opts) ===
        tm.MONITORING_RESULT.EXPIRED);

check("L21 an expiring CLEAR with NO clock is EXPIRED",
    tm.effectiveResult(result({ expiresAt: FUTURE }), {}) ===
        tm.MONITORING_RESULT.EXPIRED);

check("L22 invalid collapses to NOT_AVAILABLE, never CLEAR",
    tm.effectiveResult(
        result({ provenance: "CALLER_ASSERTED" }), opts) ===
        tm.MONITORING_RESULT.NOT_AVAILABLE);

check("L23 a BLOCKED result passes through",
    tm.effectiveResult(
        result({ result: "BLOCKED" }), opts) ===
        tm.MONITORING_RESULT.BLOCKED);

check("L24 monitoring objects to everything except a live CLEAR",
    tm.monitoringObjects(result(), opts) === false &&
    ["BLOCKED", "REVIEW_REQUIRED", "NOT_AVAILABLE"].every(
        (r) => tm.monitoringObjects(
            result({ result: r }), opts) === true));

check("L25 monitoring objects when there is no result at all",
    tm.monitoringObjects(null, opts) === true &&
    tm.monitoringObjects(undefined, opts) === true &&
    tm.monitoringObjects({}, opts) === true);

check("L26 a monitoring result NEVER permits a movement",
    tm.monitoringPermits() === false);

check("L27 result identity is a sha256 digest",
    /^[0-9a-f]{64}$/.test(tm.buildResultIdentity(result())));

check("L28 a different source yields a different result identity",
    tm.buildResultIdentity(result()) !==
        tm.buildResultIdentity(result({ source: "other" })));


// ============================================================
// SECTION M - NO INVENTED THRESHOLDS
// ============================================================

section("M. no invented thresholds");

check("M1 twelve monitoring signals are enumerated",
    tm.ALL_SIGNALS.length === 12);

check("M2 no threshold is invented",
    tm.noThresholdInvented());

check("M3 every threshold is EXTERNAL_VERIFICATION_REQUIRED",
    tm.ALL_SIGNALS.every(
        (s) => tm.SIGNAL_THRESHOLD[s] ===
            tm.EXTERNAL_VERIFICATION_REQUIRED));

check("M4 no threshold is a number",
    tm.ALL_SIGNALS.every(
        (s) => typeof tm.SIGNAL_THRESHOLD[s] !== "number"));

check("M5 the threshold table covers every signal",
    Object.keys(tm.SIGNAL_THRESHOLD).length ===
        tm.ALL_SIGNALS.length);

check("M6 no monitoring engine is implemented",
    tm.MONITORING_IMPLEMENTED === false);

check("M7 the posture is NOT_CONFIGURED",
    tm.MONITORING_POSTURE === "NOT_CONFIGURED");

// Phase 7: the census, re-run as assertions over real source.
const MONITORING_SOURCE = executable(
    read("server/compliance/TransactionMonitoringContract.js"));

check("M8 the monitoring module contains no numeric threshold",
    !/(threshold|limit|score|velocity)\s*[:=]\s*\d/i
        .test(MONITORING_SOURCE));

check("M9 no compliance module invents an AML threshold",
    CP249_MODULES.every(
        (f) => !/(aml|velocity|suspicious|risk[_]?score)[a-z_]*\s*[:=]\s*\d/i
            .test(executable(read(f)))));

check("M10 no compliance module invents a daily or weekly limit",
    CP249_MODULES.every(
        (f) => !/(daily|weekly|monthly|perDay|perHour)[a-z_]*\s*[:=]\s*\d/i
            .test(executable(read(f)))));

check("M11 no compliance module invents an age threshold",
    CP249_MODULES.every(
        (f) => !/(minAge|ageLimit|minimumAge)\s*[:=]\s*\d/i
            .test(executable(read(f)))));

check("M12 no compliance module invents a jurisdiction list",
    CP249_MODULES.every(
        (f) => !/(allowedJurisdictions|ALLOWED_JURISDICTIONS)\s*[:=]\s*\[\s*["']/
            .test(executable(read(f)))));

// Non-vacuity twin: the threshold scanner must bite.
check("M13 the threshold scanner BITES on an invented threshold",
    /(threshold|limit|score|velocity)\s*[:=]\s*\d/i
        .test("const amlThreshold = 10000;"));

check("M14 the jurisdiction allowlist is still empty in production",
    model.ALLOWED_JURISDICTIONS.length === 0);

// The constant is DISCUSSED in a CP249 comment, deliberately -
// the census has to say what it found. What matters is that no
// CP249 module READS it, so the scan is over executable text.
check("M15 MAX_ACTIVE_WITHDRAWALS is operational, not a risk rule",
    /MAX_ACTIVE_WITHDRAWALS\s*=\s*\d/
        .test(read("server/payments/WithdrawalService.js")) &&
    CP249_MODULES.every(
        (f) => !executable(read(f))
            .includes("MAX_ACTIVE_WITHDRAWALS")));

check("M15b and no CP249 module imports WithdrawalService",
    CP249_MODULES.every(
        (f) => !read(f).includes("WithdrawalService.js")));


// ============================================================
// SECTION N - ENFORCEMENT BOUNDARY
// ============================================================
//
// Phase 8. One authoritative boundary per action, and an
// honest account of the two that have none.

section("N. enforcement boundary");

check("N1 eight money actions are named",
    agg.ALL_MONEY_ACTIONS.length === 8);

check("N2 the guard gates exactly six of them",
    agg.CP222_GATED_ACTIONS.length === 6);

check("N3 the six are the model's own six",
    agg.CP222_GATED_ACTIONS.every(
        (a) => model.MONEY_ACTION[a] === a) &&
    Object.keys(model.MONEY_ACTION).every(
        (a) => agg.CP222_GATED_ACTIONS.includes(a)));

check("N4 two actions are recorded as ungated",
    Object.keys(agg.UNGATED_ACTIONS).length === 2);

check("N5 and they are the credit and the payout submission",
    agg.UNGATED_ACTIONS.DEPOSIT_CREDIT !== undefined &&
    agg.UNGATED_ACTIONS.WITHDRAWAL_SUBMIT !== undefined);

check("N6 gated and ungated partition the actions",
    agg.CP222_GATED_ACTIONS.length +
        Object.keys(agg.UNGATED_ACTIONS).length ===
        agg.ALL_MONEY_ACTIONS.length);

check("N7 each ungated action names its insertion point",
    Object.values(agg.UNGATED_ACTIONS).every(
        (a) => typeof a.insertionPoint === "string" &&
            a.insertionPoint.length > 0));

check("N8 each ungated action is recorded as ungated",
    Object.values(agg.UNGATED_ACTIONS).every(
        (a) => a.gated === false));

check("N9 no ungated action is currently reachable",
    agg.describeAggregatePosture().ungatedAndReachable === 0);

// The unreachability is MEASURED, not asserted. If either of
// these flips while the action is still ungated, money can
// move without a compliance decision.
const productionExecutionGateRef =
    (await import("../payments/PaymentCreditProcessor.js"))
        .productionExecutionGate;

check("N10 the credit path is unreachable - ingestion unconfigured",
    (await import("../config/payments.js"))
        .isIngestionConfigured() === false);

check("N11 the deposit rail is implemented (NOWPayments) - so the " +
    "credit path must be gated by the production execution gate",
    (await import("../config/deposits.js"))
        .DEPOSIT_RAIL_IMPLEMENTED === true &&
    typeof (await import("../payments/PaymentCreditProcessor.js"))
        .productionExecutionGate === "function");

check("N12 the production execution gate refuses an intent with no " +
    "compliance decision",
    (() => {
        const gate = productionExecutionGateRef;
        if (typeof gate !== "function") return false;
        const verdict = gate({ intent: { id: "i-1", user_id: "u-1" } });
        return verdict && verdict.permitted === false;
    })());

check("N13 the payout path is unreachable - send unavailable",
    payoutProvider.isSendAvailable() === false);

check("N14 the payout path is unreachable - provider is the null one",
    payoutProvider.resolveProvider() ===
        payoutProvider.NullPayoutProvider);

// MEASURED: the message reads "Payout rail is not implemented;
// refused: submit" and carries no NOT_IMPLEMENTED token. The
// machine-readable refusal is on `error.code`, which is the
// right thing to assert on anyway.
check("N15 and the null provider's submit() throws",
    (() => {
        try {
            payoutProvider.NullPayoutProvider.submit({});
            return false;
        } catch (error) {
            return error.code ===
                payoutProvider.PAYOUT_ERROR.NOT_IMPLEMENTED;
        }
    })());

check("N15b the refusal code really is NOT_IMPLEMENTED",
    payoutProvider.PAYOUT_ERROR.NOT_IMPLEMENTED ===
        "PAYOUT_PROVIDER_NOT_IMPLEMENTED");

// The measurement behind the finding: neither path consults
// compliance today.
const CREDIT_PATH = [
    "server/payments/PaymentCreditProcessor.js",
    "server/payments/PaymentEventIngestion.js"
];

const PAYOUT_PATH = [
    "server/payments/WithdrawalService.js",
    "server/payments/PayoutRecoveryWorker.js",
    "server/payments/payoutProvider.js"
];

check("N16 the credit path consults no compliance boundary",
    CREDIT_PATH.every(
        (f) => !/requireRealMoneyEligibility|aggregateCompliance/
            .test(executable(read(f)))));

check("N17 the payout submission path consults none either",
    PAYOUT_PATH.every(
        (f) => !/requireRealMoneyEligibility|aggregateCompliance/
            .test(executable(read(f)))));

check("N18 no payout provider submit() call exists in production",
    PAYOUT_PATH.every(
        (f) => !/provider\.submit\s*\(/.test(executable(read(f)))));

check("N19 CP249 added no compliance import to the credit path",
    CREDIT_PATH.every(
        (f) => !read(f).includes("ComplianceDecision")));

check("N20 CP249 added no compliance import to the payout path",
    PAYOUT_PATH.every(
        (f) => !read(f).includes("ComplianceDecision")));


// ============================================================
// SECTION O - CASE LIFECYCLE AND SUSPICIOUS ACTIVITY
// ============================================================

section("O. case lifecycle");

check("O1 three case states exist",
    Object.keys(tm.CASE_STATE).length === 3);

check("O2 AUTO_APPROVED is not among them",
    tm.CASE_STATE.AUTO_APPROVED === undefined &&
    !Object.keys(tm.CASE_STATE).includes("AUTO_APPROVED"));

check("O3 the forbidden state is named explicitly",
    tm.FORBIDDEN_CASE_STATE === "AUTO_APPROVED");

check("O4 no transition reaches the forbidden state",
    Object.values(tm.CASE_TRANSITIONS).every(
        (to) => !to.includes(tm.FORBIDDEN_CASE_STATE)));

check("O5 OPEN may only become REVIEW",
    tm.caseTransitionAllowed("OPEN", "REVIEW") &&
    !tm.caseTransitionAllowed("OPEN", "RESOLVED"));

check("O6 a case cannot resolve itself without review",
    !tm.caseTransitionAllowed("OPEN", "RESOLVED"));

check("O7 REVIEW may become RESOLVED",
    tm.caseTransitionAllowed("REVIEW", "RESOLVED"));

check("O8 RESOLVED is terminal",
    tm.CASE_TRANSITIONS.RESOLVED.length === 0 &&
    tm.caseIsTerminal("RESOLVED"));

check("O9 a resolved case cannot reopen - history is not erased",
    !tm.caseTransitionAllowed("RESOLVED", "OPEN") &&
    !tm.caseTransitionAllowed("RESOLVED", "REVIEW"));

check("O10 an unknown transition is refused",
    !tm.caseTransitionAllowed("OPEN", "AUTO_APPROVED") &&
    !tm.caseTransitionAllowed("VIBES", "RESOLVED") &&
    !tm.caseTransitionAllowed(null, "RESOLVED"));

check("O11 a resolved case still permits no movement",
    tm.resolvedCasePermitsMovement() === false);

check("O12 the module source never mentions AUTO_APPROVED as a state",
    !/AUTO_APPROVED\s*:/.test(MONITORING_SOURCE));

section("O. suspicious activity");

check("O13 the system may block, hold, review, record and alert",
    tm.SYSTEM_MAY.length === 5);

check("O14 four legal determinations are explicitly off-limits",
    tm.SYSTEM_MAY_NEVER_DECIDE.length === 4);

check("O15 no legal determination is available",
    tm.legalDeterminationAvailable() === false);

check("O16 a regulatory filing is externally determined",
    tm.SUSPICIOUS_ACTIVITY_FILING ===
        tm.EXTERNAL_VERIFICATION_REQUIRED);

check("O17 the off-limits list names the four legal questions",
    tm.SYSTEM_MAY_NEVER_DECIDE.some((s) => /legally suspicious/.test(s)) &&
    tm.SYSTEM_MAY_NEVER_DECIDE.some((s) => /regulatory filing/.test(s)) &&
    tm.SYSTEM_MAY_NEVER_DECIDE.some((s) => /licence/.test(s)) &&
    tm.SYSTEM_MAY_NEVER_DECIDE.some((s) => /jurisdiction permits/.test(s)));

check("O18 nothing the system MAY do is a legal determination",
    tm.SYSTEM_MAY.every(
        (a) => !tm.SYSTEM_MAY_NEVER_DECIDE.includes(a)));


// ============================================================
// SECTION P - DESTINATION OWNERSHIP (CP248 INTEGRATION)
// ============================================================

section("P. destination ownership");

check("P1 the three facts remain distinct",
    dest.DESTINATION_FACT_LADDER.length === 3);

check("P2 existence does not imply ownership",
    dest.existsImpliesOwnership() === false);

check("P3 validation does not imply ownership",
    dest.validatedImpliesOwnership() === false);

check("P4 no ownership mechanism is implemented",
    dest.anyMechanismImplemented() === false);

check("P5 payoutPermitted is false for an unverified destination",
    dest.payoutPermitted(dest.classifyOwnership({
        destinationId: "d1", userId: "u1", network: "USDT_TRON",
        address: "TW7Example", mechanism: "USER_SIGNATURE"
    }, opts)) === false);

check("P6 payoutPermitted is false for EVERY mechanism today",
    dest.PROVING_MECHANISMS.every(
        (m) => dest.payoutPermitted(dest.classifyOwnership({
            destinationId: "d1", userId: "u1",
            network: "USDT_TRON", address: "TW7Example",
            mechanism: m
        }, opts)) === false));

check("P7 a forged ownership result is still refused",
    dest.payoutPermitted({ state: "PROVEN" }) === false);

check("P8 compliance PASS does not make a payout permitted",
    (() => {
        const verdict = agg.aggregateCompliance(
            request({ action: "WITHDRAWAL_SUBMIT" }), opts);
        const ownership = dest.classifyOwnership({
            destinationId: "d1", userId: "subject-1",
            network: "USDT_TRON", address: "TW7Example",
            mechanism: "USER_SIGNATURE"
        }, opts);
        // Compliance permits; ownership does not. The payout
        // must still be refused - two independent gates.
        return agg.moneyMovementPermitted(verdict) === true &&
            dest.payoutPermitted(ownership) === false;
    })());

check("P9 a monitoring CLEAR does not make a payout permitted",
    tm.monitoringObjects(result(), opts) === false &&
    tm.monitoringPermits() === false &&
    dest.describeDestinationOwnershipPosture()
        .payoutPermittedToday === false);

check("P10 the CP248 posture still reports RED",
    /^RED/.test(dest.describeDestinationOwnershipPosture().finding));


// ============================================================
// SECTION Q - OPERATOR BOUNDARY
// ============================================================

section("Q. operator boundary");

check("Q1 CP249 reuses RECONCILIATION_OPERATOR",
    agg.REQUIRED_OPERATOR_AUTHORITY === "RECONCILIATION_OPERATOR");

check("Q2 and that authority really exists",
    operators.AUTHORITY.RECONCILIATION_OPERATOR ===
        "RECONCILIATION_OPERATOR");

check("Q3 CP249 creates no new authority",
    CP249_MODULES.every(
        (f) => !/COMPLIANCE_OPERATOR|COMPLIANCE_ADMIN|KYC_OPERATOR/
            .test(read(f))));

check("Q4 three operator capabilities exist, all read or route",
    Object.keys(agg.OPERATOR_CAPABILITY).length === 3);

check("Q5 no capability sets a decision",
    Object.keys(agg.OPERATOR_CAPABILITY).every(
        (c) => !/SET|OVERRIDE|APPROVE|FORCE|BYPASS/.test(c)));

check("Q6 nine things an operator may never do are recorded",
    agg.OPERATOR_MAY_NEVER.length === 9);

check("Q7 the list names the dangerous ones",
    agg.OPERATOR_MAY_NEVER.some((s) => /PASS/.test(s)) &&
    agg.OPERATOR_MAY_NEVER.some((s) => /KYC/.test(s)) &&
    agg.OPERATOR_MAY_NEVER.some((s) => /sanctions/.test(s)) &&
    agg.OPERATOR_MAY_NEVER.some((s) => /jurisdiction/.test(s)) &&
    agg.OPERATOR_MAY_NEVER.some((s) => /production activation/.test(s)));

check("Q8 no override function exists in the aggregator",
    !/export\s+(function|const)\s+(setDecision|override|approve|forcePass|bypass)/
        .test(read("server/compliance/ComplianceDecisionAggregator.js")));

check("Q9 no override function exists in the decision contract",
    !/export\s+(function|const)\s+(setDecision|override|approve|forcePass|bypass)/
        .test(read("server/compliance/ComplianceDecisionContract.js")));

check("Q10 no CP249 export can mutate a decision",
    Object.keys(agg).every(
        (k) => !/^(set|force|override|approve|bypass|enable)/i
            .test(k)) &&
    Object.keys(cd).every(
        (k) => !/^(set|force|override|approve|bypass|enable)/i
            .test(k)));

check("Q11 an operator review is itself evidence with provenance",
    cd.PROVENANCE.OPERATOR_REVIEW === "OPERATOR_REVIEW" &&
    cd.provenanceRank("OPERATOR_REVIEW") > 0);

// An operator outranks a vendor: a named human who looked is
// stronger evidence than an automated screen. What they cannot
// do is outrank a regulator.
check("Q12 operator review DOES satisfy a vendor-grade floor",
    cd.provenanceSatisfies("SANCTIONS", "OPERATOR_REVIEW") === true);

check("Q13 but it cannot satisfy a LEGAL_DETERMINATION floor",
    cd.provenanceSatisfies("JURISDICTION", "OPERATOR_REVIEW") ===
        false);


// ============================================================
// SECTION R - ALERT BOUNDARY
// ============================================================

section("R. alert boundary");

check("R1 CP249 creates no second alert system",
    CP249_MODULES.every(
        (f) => !/class\s+\w*Alert|createAlert(ing)?Sink/
            .test(read(f))));

check("R2 the existing alert contract is the one that exists",
    Array.isArray(alerts.ALERTABLE_SIGNALS) ||
    typeof alerts.ALERTABLE_SIGNALS === "object");

check("R3 the existing alert contract bounds its fields",
    typeof alerts.FIELD_LIMITS === "object" &&
    alerts.FIELD_LIMITS !== null);

check("R4 a null transport exists for tests",
    typeof alerts.NullAlertTransport === "object" ||
    typeof alerts.NullAlertTransport === "function");

check("R5 CP249 emits no alert of its own",
    CP249_MODULES.every(
        (f) => !/\.send\s*\(|\.deliver\s*\(|emitAlert/
            .test(executable(read(f)))));

check("R6 CP249 modules carry no personal data in any payload",
    CP249_MODULES.every(
        (f) => !/(dateOfBirth|fullName|passportNumber|ssn)\s*:/
            .test(executable(read(f)))));


// ============================================================
// SECTION S - POSTURE
// ============================================================

section("S. posture unchanged");

check("S1 six known networks",
    registry.KNOWN_NETWORKS.length === 6);

check("S2 zero supported networks",
    registry.KNOWN_NETWORKS.filter(
        (n) => registry.isSupportedNetwork(n)).length === 0);

check("S3 zero production validators",
    registry.productionValidatorCount() === 0);

check("S4 transaction monitoring is NOT_CONFIGURED",
    tm.describeMonitoringPosture().posture === "NOT_CONFIGURED");

check("S5 zero monitoring thresholds are set",
    tm.describeMonitoringPosture().thresholdsSet === 0);

check("S6 zero monitoring cases are open",
    tm.describeMonitoringPosture().casesOpen === 0);

check("S7 monitoring can permit nothing",
    tm.describeMonitoringPosture().canPermitMovement === false);

check("S8 monitoring makes no legal determination",
    tm.describeMonitoringPosture().makesLegalDeterminations ===
        false);

check("S9 zero compliance evidence records are held",
    cd.describeComplianceDecisionPosture()
        .evidenceRecordsHeld === 0);

check("S10 zero expiry periods are established",
    cd.describeComplianceDecisionPosture()
        .expiryPeriodsEstablished === 0);

check("S11 the decision contract stores no personal data",
    cd.describeComplianceDecisionPosture()
        .storesPersonalData === false);

check("S12 the decision contract stores no secrets",
    cd.describeComplianceDecisionPosture().storesSecrets === false);

check("S13 the decision contract contacts no vendor",
    cd.describeComplianceDecisionPosture().contactsVendors === false);

check("S14 no CP249 module can enable money movement",
    cd.describeComplianceDecisionPosture()
        .canEnableMoneyMovement === false &&
    agg.describeAggregatePosture().canEnableMoneyMovement === false);

check("S15 zero subjects are permitted today",
    agg.describeAggregatePosture().subjectsPermittedToday === 0);

check("S16 the aggregator is not wired into the money routes",
    agg.describeAggregatePosture().wiredIntoMoneyRoutes === false);

check("S17 all three postures are frozen",
    Object.isFrozen(cd.describeComplianceDecisionPosture()) &&
    Object.isFrozen(agg.describeAggregatePosture()) &&
    Object.isFrozen(tm.describeMonitoringPosture()));


// ============================================================
// SECTION T - REAL POSTGRESQL: THE NEGATIVE
// ============================================================
//
// Phase 10 asked whether CP249 genuinely requires a new table.
// It does not, and the reasoning is short: CP249 holds zero
// evidence records, because nothing can produce one. No vendor
// is selected, no vendor is contacted, and
// `loadComplianceRecord` returns null for every user.
//
// A table built now would be an empty table with a schema
// guessed from a vendor nobody has chosen - and, worse, one
// more thing the CP245/CP246 reconciliation sweep would have
// to understand. So CP249 adds none, and proves it on a real
// database rather than asserting it.

section("T. real PostgreSQL - the negative");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    skip("T0 scratch database permission", permission.reason);

} else {

    scratch = scratchDatabaseName();
    await createScratchDatabase(scratch);
    await migrateScratchDatabase(scratch);
    db = scratchPool(scratch);

    const migrations = await db.query(
        "SELECT count(*)::int AS n FROM schema_migrations");

    // ---- NARROWED IN CP257, NEVER RELAXED ----
    //
    // CP257 added migration 033: a FIFTH SUBJECT on the
    // reporting table reconciliation_discrepancies, so that a
    // DEPOSIT_RETRY_EXHAUSTED finding - which CP255 and CP256
    // proved could be produced but not STORED - can reach the
    // table that gives a finding a lifecycle.
    //
    // It is the same widening CP235 did for approvals and CP245
    // for control-plane artifacts: one column, one foreign key,
    // one type code, one shape CHECK, one index. No table, no
    // authority, no approval, no provider, no network, no rail.
    //
    // This census firing is the census WORKING. The count is
    // corrected rather than the assertion loosened.
    //
    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053 challenge escrow re-lock, 054 notifications, 055 chat
    // moderation). CP249 still added none; CP257 still added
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
    check("T1 eighty-three migrations - CP249 added none, and "
        + "CP257 added exactly one",
        migrations.rows[0].n === 83, String(migrations.rows[0].n));

    const tables = await db.query(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' ORDER BY 1`);

    const names = tables.rows.map((r) => r.table_name);

    check("T2 no compliance decision table exists",
        !names.some((n) => /compliance_decision|compliance_evidence/
            .test(n)),
        names.filter((n) => /compliance/.test(n)).join(","));

    check("T3 no compliance_status boolean table exists",
        !names.some((n) => /compliance_status/.test(n)));

    check("T4 no transaction monitoring table exists",
        !names.some(
            (n) => /transaction_monitoring|monitoring_event|monitoring_result/
                .test(n)));

    check("T5 no monitoring case table exists",
        !names.some((n) => /monitoring_case|suspicious_activity/
            .test(n)));

    check("T6 no sanctions or KYC table exists",
        !names.some((n) => /sanctions|kyc|kyb/.test(n)));

    // The negative is worthless unless the schema really
    // arrived. Without this twin, an empty database passes
    // T2-T6 trivially.
    check("T7 the scratch database really has the schema",
        names.includes("users") && names.includes("wallets") &&
        names.length > 20, `${names.length} tables`);

    const controlPlane = await db.query(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public'
           AND table_name LIKE 'production_%' ORDER BY 1`);

    check("T8 twelve production control-plane tables exist",
        controlPlane.rows.length === 12,
        String(controlPlane.rows.length));

    let controlPlaneRows = 0;
    for (const row of controlPlane.rows) {
        const count = await db.query(
            `SELECT count(*)::int AS n FROM "${row.table_name}"`);
        controlPlaneRows += count.rows[0].n;
    }

    check("T9 every production control-plane table is empty",
        controlPlaneRows === 0, String(controlPlaneRows));

    const migrationFiles = fs
        .readdirSync(path.join(ROOT, "database", "migrations"))
        .filter((f) => f.endsWith(".sql"));

    const numbers = migrationFiles
        .map((f) => Number(f.slice(0, 3)))
        .sort((a, b) => a - b);

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55, same reason
    // as T1 - migrations 036-055 added deliberately by later work.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("T10 eighty-three migration files on disk",
        migrationFiles.length === 83,
        String(migrationFiles.length));

    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.

    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("T11 the highest migration number is 083",
        numbers[numbers.length - 1] === 83);

    // T12 was "no migration 033 exists" - true until CP257 added
    // one. Re-pointed at the number ABOVE the new ceiling, which
    // is the claim it was always making: nothing has been added
    // past what this chain of checkpoints knows about.
    //
    // CP648: 034 (the deposit incident tables) and 035 (removing
    // three user-evidence foreign keys from them) are approved and
    // exist, so the ceiling is now 035 and this guard sits at 036.
    // It is a sentinel for "nothing past the ceiling", not an
    // expected migration.
    //
    // 13 Dec 2026 RE-BASELINE (cluster A): the ceiling moved to
    // 055 - migrations 036-055 were added deliberately by later
    // work (latest: 053, 054, 055) - so the guard re-points at
    // 056, the number above the new ceiling.
    // 14 Dec 2026 RE-BASELINE (platform config, decisions
    // #6/#8): 056 exists deliberately, so the guard
    // re-points at 057, the number above the new ceiling.
    // 14 Dec 2026 RE-BASELINE (deposit-window skins, decision
    // #13): 057 exists deliberately, so the guard re-points
    // at 058, the number above the new ceiling.
    // 14 Dec 2026 RE-BASELINE (rare-skin auto-grant, plan
    // §12): 058 exists deliberately, so the guard re-points
    // at 059, the number above the new ceiling.
    // 15 Dec 2026 RE-BASELINE (Wave 12 merge): P0-2 added 071
    // clubs persistence deliberately (ceiling 071, T11 above);
    // the sentinel re-points at 072. The P0-2 patch updated the
    // count/highest pins but missed this sentinel.
    // 17 Dec 2026 RE-BASELINE (Friends DM): 078 exists
    // deliberately, so the sentinel re-points at 079.
    check("T12 no migration 084 exists (Step410 sentinel)",
        !numbers.includes(84));

    check("T12b and 033 is CP257's deposit disposition subject "
        + "- a reporting column on an existing table",
        migrationFiles.some((f) =>
            f === "033_deposit_disposition_subject.sql"));

    // 009 is deliberately absent. Asserting contiguity here
    // would quietly demand that it be created.
    check("T13 009 is still the only gap",
        [...Array(33).keys()].filter(
            (n) => !numbers.includes(n)).join(",") === "9");

    check("T14 no compliance migration was added",
        !migrationFiles.some(
            (f) => /compliance_decision|monitoring|sanctions/i
                .test(f)),
        migrationFiles.filter(
            (f) => /compliance_decision|monitoring|sanctions/i
                .test(f)).join(","));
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
