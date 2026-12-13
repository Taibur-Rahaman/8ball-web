// ============================================================
// PRODUCTION INTEGRATION EVIDENCE & APPROVAL - CP232
// ============================================================
//
// Everything that has to be true, and everyone who has to have
// said so, before a real USDT rail could ever be switched on.
//
// ---- NOTHING IS APPROVED, SELECTED OR ENABLED BY THIS SUITE ----
//
// Both allowlists stay empty, both rail constants stay false, no
// validator is registered, no provider is selected and no
// credential exists. P-AFTER asserts the production surface is
// byte-identical against a baseline taken before anything runs.
//
// ---- THE ACCEPTANCE PATH IS REACHED BY ARGUMENT, NEVER BY
//      CONFIGURATION ----
//
// A complete submission has to be reachable or every refusal
// below passes vacuously. It is assembled here from synthetic
// evidence records and an INJECTED allowlist function - the same
// device CP229 and CP230 used. Nothing is written: the real
// `isSupportedNetwork` still answers false for every chain, and
// P-AFTER re-asserts it afterwards.
//
// ---- THE SYNTHETIC EVIDENCE ATTESTS TO NOTHING ----
//
// No regulator was consulted, no auditor engaged, no provider
// contacted, no restore rehearsed and no operator asked. These
// are shaped like evidence so the classifier has something to
// classify. A record in this file marked EXTERNAL_VERIFICATION
// means "a record of that provenance class", not "externally
// verified" - and P31 pins that no such record exists outside a
// test.
//
// ---- NO FIXTURE CONTAINS ANYTHING SHAPED LIKE A SECRET ----
//
// No string resembling a key, token or passphrase appears here,
// because a realistic-looking fake secret in a test is a real
// secret to every scanner that reads the repository afterwards.
//
// Run: node server/tests/ProductionIntegrationApprovalTest.js

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    PROVENANCE,
    ALL_PROVENANCE,
    NON_QUALIFYING_PROVENANCE,
    isQualifyingProvenance,
    REQUIRED_PROVENANCE,
    provenanceSatisfies,
    APPROVAL_ASSET,
    APPROVAL_DIRECTION,
    EVIDENCE_TYPE,
    ALL_EVIDENCE_TYPES,
    COMMERCIAL_LEGAL_EVIDENCE,
    OPERATIONAL_EVIDENCE,
    APPROVAL_EVIDENCE,
    FRESHNESS,
    ACCEPTABLE_FRESHNESS,
    FRESHNESS_REFUSAL,
    isIsoInstant,
    classifyFreshness,
    APPROVAL_LIMITS,
    isCleanLabel,
    FORBIDDEN_EVIDENCE_FIELDS,
    carriesForbiddenField,
    IDENTITY_FIELDS,
    ENVIRONMENT,
    IDENTITY_REFUSAL,
    buildEvidenceIdentity,
    EVIDENCE_REFUSAL,
    EVIDENCE_RESULT,
    isDeeplyFrozen,
    validateEvidence,
    APPROVAL_STATE,
    APPROVAL_RANK,
    approvalRank,
    APPROVAL_BLOCKER,
    BLOCKER_FOR_EVIDENCE,
    DEPOSIT_REQUIREMENTS,
    PAYOUT_REQUIREMENTS,
    requirementsFor,
    REQUIRED_APPROVAL_AUTHORITY,
    AUTHORITY_SOURCE_REFUSAL,
    authorizeApproval,
    evaluateApproval,
    buildActivationHandoff,
    describeApprovalPosture
} from "../payments/ProductionApprovalContract.js";

import {
    ASSET,
    KNOWN_NETWORKS,
    canonicalNetwork,
    isSupportedNetwork,
    registeredValidatorCount,
    productionValidatorCount
} from "../payments/NetworkRegistry.js";

import {
    AUTHORITY,
    GRANTABLE
} from "../auth/OperatorAuthorityService.js";

import {
    COMPLIANCE_POLICY_CONFIGURED,
    ALLOWED_JURISDICTIONS,
    REQUIRED_CHECKS
} from "../compliance/ComplianceModel.js";

import {
    describeBackupOperations
} from "../operations/BackupOperationalReadiness.js";

import {
    SUPPORTED_DEPOSIT_NETWORKS,
    DEPOSIT_RAIL_IMPLEMENTED
} from "../config/deposits.js";

import {
    SUPPORTED_PAYOUT_NETWORKS
} from "../payments/PayoutProviderContract.js";

import {
    WITHDRAWAL_SEND_IMPLEMENTED
} from "../config/payments.js";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../..");

const CONTRACT_PATH = path.join(REPO_ROOT,
    "server/payments/ProductionApprovalContract.js");

const CONTRACT_SOURCE = fs.readFileSync(CONTRACT_PATH, "utf8");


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


// ============================================================
// THE BASELINE, TAKEN BEFORE ANYTHING RUNS
// ============================================================

const BASELINE = Object.freeze({
    depositAllowlist: JSON.stringify(SUPPORTED_DEPOSIT_NETWORKS),
    payoutAllowlist: JSON.stringify(SUPPORTED_PAYOUT_NETWORKS),
    depositRail: DEPOSIT_RAIL_IMPLEMENTED,
    payoutRail: WITHDRAWAL_SEND_IMPLEMENTED,
    compliance: COMPLIANCE_POLICY_CONFIGURED,
    jurisdictions: JSON.stringify(ALLOWED_JURISDICTIONS),
    validators: registeredValidatorCount(),
    productionValidators: productionValidatorCount(),
    knownNetworks: JSON.stringify(KNOWN_NETWORKS),
    authorities: JSON.stringify(Object.values(AUTHORITY).sort()),
    grantable: JSON.stringify([...GRANTABLE].sort()),
    globals: JSON.stringify(Object.keys(globalThis).sort())
});


// ============================================================
// FIXTURES
// ============================================================
//
// The chain is taken as the FIRST known network rather than
// named, so this suite cannot read as a chain recommendation and
// keeps working if the vocabulary is reordered.

const NET = KNOWN_NETWORKS[0];
const OTHER_NET = KNOWN_NETWORKS[1];

const CANDIDATE = "candidate-alpha";
const OTHER_CANDIDATE = "candidate-beta";

const REVIEWER = "reviewer-identity-1";
const APPROVER = "approver-identity-2";

const NOW = "2026-09-19T00:00:00.000Z";
const OBSERVED = "2026-09-01T00:00:00.000Z";

const PROVIDER_SUBJECTS = Object.freeze([
    EVIDENCE_TYPE.PROVIDER_SELECTION,
    EVIDENCE_TYPE.PROVIDER_COMPATIBILITY,
    EVIDENCE_TYPE.PROVIDER_CREDENTIAL,
    EVIDENCE_TYPE.PROVIDER_KYB
]);

/** What a piece of evidence of this type is about. */
function subjectFor(evidenceType, provider = CANDIDATE,
    network = NET) {
    return PROVIDER_SUBJECTS.includes(evidenceType)
        ? provider
        : network;
}

/** The provenance class this type demands, or a default. */
function provenanceFor(evidenceType) {
    return REQUIRED_PROVENANCE[evidenceType] ||
        PROVENANCE.EXTERNAL_VERIFICATION;
}

/**
 * One synthetic evidence record. Frozen all the way down.
 *
 * It attests to nothing - see the header. It exists so the
 * acceptance branch is reachable and the refusals below can be
 * shown to be doing work.
 */
function evidence(evidenceType, overrides = {}) {

    const network = overrides.network !== undefined
        ? overrides.network : NET;

    const direction = overrides.direction !== undefined
        ? overrides.direction : "BOTH";

    const provenance = overrides.provenance !== undefined
        ? overrides.provenance : provenanceFor(evidenceType);

    const subjectIdentity = overrides.subjectIdentity !== undefined
        ? overrides.subjectIdentity
        : subjectFor(evidenceType, CANDIDATE, network);

    const environment = overrides.environment !== undefined
        ? overrides.environment : ENVIRONMENT.PRODUCTION;

    const built = buildEvidenceIdentity({
        environment,
        asset: APPROVAL_ASSET,
        network,
        direction,
        evidenceType,
        subjectIdentity,
        provenance
    });

    return Object.freeze({
        evidenceType,
        network,
        direction,
        subjectIdentity,
        environment,
        provenance,
        result: EVIDENCE_RESULT.SATISFIED,
        attestedBy: "ProductionIntegrationApprovalTest",
        observedAt: OBSERVED,
        neverExpires: true,
        identity: built.identity,
        ...overrides
    });

}

/** A complete synthetic submission for one direction. */
function completeEvidence(direction, overrides = {}) {
    const out = {};
    for (const type of requirementsFor(direction)) {
        out[type] = evidence(type);
    }
    return Object.freeze({ ...out, ...overrides });
}

/**
 * The injected allowlist.
 *
 * A FUNCTION passed as an argument, never a written allowlist.
 * The real `SUPPORTED_DEPOSIT_NETWORKS` and
 * `SUPPORTED_PAYOUT_NETWORKS` are untouched and still empty -
 * P-AFTER asserts it.
 */
const SYNTHETIC_ALLOWLIST = (network) => network === NET;

/** The fully-satisfied shape, from which every case deviates. */
function complete(direction, overrides = {}) {
    return {
        network: NET,
        provider: CANDIDATE,
        direction,
        environment: ENVIRONMENT.PRODUCTION,
        evidence: completeEvidence(direction),
        now: NOW,
        canonicaliseNetwork: canonicalNetwork,
        isSupportedNetwork: SYNTHETIC_ALLOWLIST,
        complianceConfigured: true,
        backupOperations: Object.freeze({ ready: true }),
        reconciliationProvisioned: true,
        grantedAuthorities: Object.freeze([
            REQUIRED_APPROVAL_AUTHORITY
        ]),
        review: Object.freeze({ actorIdentity: REVIEWER }),
        approval: Object.freeze({
            actorIdentity: APPROVER,
            authority: REQUIRED_APPROVAL_AUTHORITY
        }),
        ...overrides
    };
}

function evalPayout(overrides = {}) {
    return evaluateApproval(
        complete(APPROVAL_DIRECTION.PAYOUT, overrides));
}

function evalDeposit(overrides = {}) {
    return evaluateApproval(
        complete(APPROVAL_DIRECTION.DEPOSIT, overrides));
}

/** Refused, for exactly this reason, and not eligible. */
function blockedBy(result, blocker) {
    return result.eligible === false &&
        result.state !== APPROVAL_STATE.ACTIVATION_ELIGIBLE &&
        result.blockers.includes(blocker);
}

/** A complete submission with one evidence type removed. */
function withoutEvidence(direction, evidenceType) {
    const all = { ...completeEvidence(direction) };
    delete all[evidenceType];
    return Object.freeze(all);
}


// ============================================================
section("P1-P5. the module is a specification, not a rail");
// ============================================================

check("P1 the contract imports ONLY node:crypto",
    (() => {
        const imports = [...CONTRACT_SOURCE.matchAll(
            /^import[\s\S]*?from\s+"([^"]+)";/gm)]
            .map((m) => m[1]);
        return imports.length === 1 &&
            imports[0] === "node:crypto";
    })(),
    JSON.stringify([...CONTRACT_SOURCE.matchAll(
        /^import[\s\S]*?from\s+"([^"]+)";/gm)].map((m) => m[1])));

/**
 * Comments, string literals and regex literals stripped.
 *
 * The lexical-vs-executable trap, for the twenty-fifth time in
 * this repository. Every scanner below reads THIS, never the raw
 * source - the contract's prose necessarily discusses secrets,
 * providers, licensing and chains at length, and a scanner that
 * cannot tell a warning about secrets from a secret fires on the
 * warning.
 */
function executable(source) {
    let out = "";
    let i = 0;
    let state = "code";
    let quote = "";
    let previousSignificant = "";

    while (i < source.length) {
        const c = source[i];
        const next = source[i + 1];

        if (state === "code") {
            if (c === "/" && next === "/") { state = "line"; i += 2; continue; }
            if (c === "/" && next === "*") { state = "block"; i += 2; continue; }
            if (c === "\"" || c === "'" || c === "`") {
                state = "string"; quote = c; i += 1; continue;
            }
            if (c === "/" && /[=(,:[!&|?{};+\-*%<>~^]/.test(previousSignificant)) {
                state = "regex"; i += 1; continue;
            }
            if (!/\s/.test(c)) { previousSignificant = c; }
            out += c; i += 1; continue;
        }

        if (state === "line") {
            if (c === "\n") { state = "code"; out += "\n"; }
            i += 1; continue;
        }

        if (state === "block") {
            if (c === "*" && next === "/") { state = "code"; i += 2; continue; }
            i += 1; continue;
        }

        if (state === "string") {
            if (c === "\\") { i += 2; continue; }
            if (c === quote) { state = "code"; previousSignificant = "x"; }
            i += 1; continue;
        }

        if (c === "\\") { i += 2; continue; }
        if (c === "[") {
            while (i < source.length && source[i] !== "]") {
                i += source[i] === "\\" ? 2 : 1;
            }
            i += 1; continue;
        }
        if (c === "/") { state = "code"; previousSignificant = "x"; }
        i += 1;
    }

    return out;
}

const EXECUTABLE = executable(CONTRACT_SOURCE);

/**
 * Is `name` present as a WHOLE identifier, not as a fragment of
 * a longer one?
 *
 * `String.includes` is the wrong tool for asserting a symbol is
 * absent, and it caught this suite out: `REVIEW_REQUIRED` is a
 * CP222 check state, `INDEPENDENT_REVIEW_REQUIRED` is a CP232
 * blocker, and the first is a substring of the second. A scanner
 * that cannot tell them apart reports a violation that is really
 * a coincidence of English.
 *
 * `\b` does the right thing here because underscore is a word
 * character, so the boundary between `INDEPENDENT_` and `REVIEW`
 * is not a boundary at all.
 */
function identifierPresent(source, name) {
    return new RegExp(`\\b${name}\\b`).test(source);
}

/** CP222's decision machinery. Named symbols, not vocabulary. */
const CP222_MACHINERY = Object.freeze([
    "CHECK_STATE",
    "readCheck",
    "ALL_CHECKS",
    "REQUIRED_CHECKS",
    "evaluateRealMoneyEligibility",
    "requireRealMoneyEligibility",
    "ELIGIBILITY_REASON",
    "isAllowedJurisdiction",
    "REVIEW_REQUIRED",
    "MONEY_ACTION",
    "ALLOWED_JURISDICTIONS",
    "DECISION_MAX_AGE_MS"
]);

check("P1b the stripper works - the raw source contains prose "
    + "the executable form does not",
    CONTRACT_SOURCE.includes("ACTIVATION_ELIGIBLE IS NOT") &&
    !EXECUTABLE.includes("ACTIVATION_ELIGIBLE IS NOT") &&
    EXECUTABLE.includes("evaluateApproval"));

check("P2 it opens no connection, runs no SQL and makes no "
    + "outbound call",
    !/\b(pg|Pool|Client|query|fetch|axios|https?\.request|net\.)\b/
        .test(EXECUTABLE));

check("P3 it writes no configuration and no file",
    !/\b(writeFile|appendFile|process\.env\s*\[|process\.env\.\w+\s*=)/
        .test(EXECUTABLE));

check("P4 it holds no module-level mutable state - every "
    + "top-level binding is const",
    (() => {
        const bindings = [...EXECUTABLE.matchAll(
            /^(?:export\s+)?(const|let|var)\s+/gm)].map((m) => m[1]);
        return bindings.length > 0 &&
            bindings.every((k) => k === "const");
    })());

check("P5 it registers, enables and activates nothing, and "
    + "writes only to accumulators it created itself",
    (() => {
        if (/\b(register|enable|activate|set[A-Z]\w*)\s*\(/
            .test(EXECUTABLE)) {
            return false;
        }
        const receivers = [...EXECUTABLE.matchAll(
            /(\w+)\.push\s*\(/g)].map((m) => m[1]);
        const local = ["blockers", "identities"];
        return receivers.length > 0 &&
            receivers.every((r) => local.includes(r)) &&
            local.every((name) => new RegExp(
                `const ${name} = \\[\\]`).test(EXECUTABLE));
    })(),
    JSON.stringify([...new Set([...EXECUTABLE.matchAll(
        /(\w+)\.push\s*\(/g)].map((m) => m[1]))]));

check("P5b it never reads the wall clock - `now` is an argument",
    !/Date\.now\s*\(|new Date\s*\(\s*\)/.test(EXECUTABLE),
    JSON.stringify(EXECUTABLE.match(/Date\.\w+\s*\(/g)));


// ============================================================
section("P6-P8. the production default is NOT_READY");
// ============================================================

check("P6 with NOTHING supplied, both directions are NOT_READY",
    (() => {
        const h = buildActivationHandoff({
            canonicaliseNetwork: canonicalNetwork, now: NOW
        });
        return h.depositState === APPROVAL_STATE.NOT_READY &&
            h.payoutState === APPROVAL_STATE.NOT_READY &&
            h.depositEligible === false &&
            h.payoutEligible === false;
    })());

check("P6b and the bare posture selects nothing",
    (() => {
        const p = describeApprovalPosture({
            canonicaliseNetwork: canonicalNetwork, now: NOW
        });
        return p.networkSelected === false &&
            p.providerSelected === false &&
            p.anyEligible === false &&
            p.activated === false;
    })(),
    JSON.stringify(describeApprovalPosture({
        canonicaliseNetwork: canonicalNetwork, now: NOW })));

check("P7 the bare evaluation names the selection, compliance "
    + "and operations blockers together",
    (() => {
        const r = evaluateApproval({ canonicaliseNetwork: canonicalNetwork, now: NOW });
        return [
            APPROVAL_BLOCKER.NO_NETWORK_SELECTED,
            APPROVAL_BLOCKER.NO_PROVIDER_SELECTED,
            APPROVAL_BLOCKER.COMPLIANCE_NOT_CONFIGURED,
            APPROVAL_BLOCKER.BACKUP_OPERATIONS_NOT_READY,
            APPROVAL_BLOCKER.RECONCILIATION_NOT_READY
        ].every((b) => r.blockers.includes(b));
    })(),
    JSON.stringify(evaluateApproval({
        canonicaliseNetwork: canonicalNetwork, now: NOW }).blockers));

check("P8 the state machine has five rungs, ordered, and "
    + "ACTIVATION_ELIGIBLE is the top one",
    APPROVAL_RANK.length === 5 &&
    APPROVAL_RANK[0] === APPROVAL_STATE.NOT_READY &&
    APPROVAL_RANK[4] === APPROVAL_STATE.ACTIVATION_ELIGIBLE &&
    approvalRank(APPROVAL_STATE.EVIDENCE_COMPLETE) <
        approvalRank(APPROVAL_STATE.INDEPENDENTLY_REVIEWED) &&
    approvalRank(APPROVAL_STATE.INDEPENDENTLY_REVIEWED) <
        approvalRank(APPROVAL_STATE.OPERATIONALLY_APPROVED));


// ============================================================
section("P9-P11. the acceptance path, and that it is not vacuous");
// ============================================================

check("P9 a COMPLETE synthetic submission reaches "
    + "ACTIVATION_ELIGIBLE - without which every refusal below "
    + "passes vacuously",
    evalPayout().state === APPROVAL_STATE.ACTIVATION_ELIGIBLE &&
    evalPayout().eligible === true &&
    evalDeposit().state === APPROVAL_STATE.ACTIVATION_ELIGIBLE &&
    evalDeposit().eligible === true,
    JSON.stringify([evalPayout(), evalDeposit()]));

check("P10 ACTIVATION_ELIGIBLE IS NOT ACTIVATED - the eligible "
    + "result still says it activated nothing",
    (() => {
        const r = evalPayout();
        return r.eligible === true &&
            r.activated === false &&
            r.networkSelectedHere === false &&
            r.providerSelectedHere === false &&
            r.credentialsConfiguredHere === false &&
            r.legalApprovalEstablishedHere === false &&
            r.configurationWritten === false &&
            r.moneyStateTouched === false;
    })());

check("P11 every state below the top is reachable and distinct",
    (() => {
        const states = [
            evalPayout({ evidence: null }).state,
            evalPayout({ review: null }).state,
            evalPayout({ approval: null }).state,
            evalPayout().state
        ];
        return JSON.stringify(states) === JSON.stringify([
            APPROVAL_STATE.NOT_READY,
            APPROVAL_STATE.EVIDENCE_COMPLETE,
            APPROVAL_STATE.INDEPENDENTLY_REVIEWED,
            APPROVAL_STATE.ACTIVATION_ELIGIBLE
        ]);
    })(),
    JSON.stringify([
        evalPayout({ evidence: null }).state,
        evalPayout({ review: null }).state,
        evalPayout({ approval: null }).state,
        evalPayout().state
    ]));


// ============================================================
section("P12-P15. GAP 1: compliance is consumed, not claimed");
// ============================================================

check("P12 GAP 1 - the REAL CP222 state blocks approval",
    blockedBy(evalPayout({
        complianceConfigured: COMPLIANCE_POLICY_CONFIGURED
    }), APPROVAL_BLOCKER.COMPLIANCE_NOT_CONFIGURED) &&
    COMPLIANCE_POLICY_CONFIGURED === false);

check("P13 compliance must be the literal true - \"true\", 1 "
    + "and \"PASS\" all fail closed",
    ["true", 1, "PASS", "yes", {}, [], null, undefined]
        .every((value) => blockedBy(
            evalPayout({ complianceConfigured: value }),
            APPROVAL_BLOCKER.COMPLIANCE_NOT_CONFIGURED)));

check("P14 CP232 does not re-implement CP222 - none of its "
    + "decision machinery appears here",
    // NOT a substring test on the eight check NAMES. CP232's
    // platform-level slots deliberately share vocabulary with
    // CP222's per-user checks - AGE_ASSURANCE and AGE, AML_
    // PROGRAMME and AML - because they are the platform-level
    // counterparts of the same subjects. Sharing a word is the
    // point; sharing an implementation is the thing to refuse.
    REQUIRED_CHECKS.length === 8 &&
    CP222_MACHINERY.every((name) =>
        !identifierPresent(EXECUTABLE, name)),
    JSON.stringify(CP222_MACHINERY.filter((n) =>
        identifierPresent(EXECUTABLE, n))));

check("P14b the two are at different LEVELS - CP222 decides "
    + "about a user, CP232's slots are about a network or a "
    + "provider, and neither can stand in for the other",
    (() => {
        // Every CP232 evidence subject is a network or a
        // provider. None is a user id, and there is no user
        // parameter anywhere in the contract.
        const r = evalPayout();
        return r.evidenceIdentities.length > 0 &&
            !/\buserId\b|\baccountId\b|\bplayerId\b/
                .test(EXECUTABLE);
    })());

check("P15 and the result says compliance was not evaluated here",
    describeApprovalPosture({ canonicaliseNetwork: canonicalNetwork, now: NOW })
        .complianceEvaluatedHere === false);


// ============================================================
section("P16-P19. GAP 2: operations are prerequisites");
// ============================================================

check("P16 GAP 2 - the REAL CP226 posture blocks approval",
    (() => {
        const ops = describeBackupOperations({});
        return ops.ready === false &&
            blockedBy(evalPayout({ backupOperations: ops }),
                APPROVAL_BLOCKER.BACKUP_OPERATIONS_NOT_READY);
    })(),
    JSON.stringify(describeBackupOperations({}).blocking));

check("P17 backup readiness must be the literal true - a "
    + "truthy posture object does not count",
    [null, {}, { ready: "true" }, { ready: 1 },
        { ready: "READY" }, true, "ready"]
        .every((value) => blockedBy(
            evalPayout({ backupOperations: value }),
            APPROVAL_BLOCKER.BACKUP_OPERATIONS_NOT_READY)));

check("P17b an INHERITED ready flag does not count",
    blockedBy(evalPayout({
        backupOperations: Object.create({ ready: true })
    }), APPROVAL_BLOCKER.BACKUP_OPERATIONS_NOT_READY));

check("P18 reconciliation provisioning is required, separately",
    blockedBy(evalPayout({ reconciliationProvisioned: false }),
        APPROVAL_BLOCKER.RECONCILIATION_NOT_READY) &&
    ["true", 1, null, undefined].every((value) => blockedBy(
        evalPayout({ reconciliationProvisioned: value }),
        APPROVAL_BLOCKER.RECONCILIATION_NOT_READY)));

check("P19 CP232 does not recreate backup readiness - the ten "
    + "CP226 dimensions appear nowhere in it",
    ["BACKUP_SCHEDULER", "BACKUP_OFF_HOST", "BACKUP_ENCRYPTION",
        "BACKUP_RPO", "BACKUP_RTO", "classifySchedule",
        "relateCadenceToRpo", "classifyRestoreRehearsal"]
        .every((name) => !EXECUTABLE.includes(name)),
    JSON.stringify(["BACKUP_SCHEDULER", "BACKUP_RPO"]
        .filter((n) => EXECUTABLE.includes(n))));

check("P19c the operational list is pinned by MEMBERSHIP, not "
    + "just iterated - dropping one would otherwise go unnoticed",
    // A mutant that deleted ON_CALL from this list survived: the
    // assertion below iterates the list, so removing an entry
    // removes its own test with it. A list that defines what
    // gets checked cannot also be the only thing checking it.
    JSON.stringify([...OPERATIONAL_EVIDENCE].sort()) ===
        JSON.stringify([
            EVIDENCE_TYPE.ALERTING,
            EVIDENCE_TYPE.BACKUP_OPERATIONS,
            EVIDENCE_TYPE.ON_CALL,
            EVIDENCE_TYPE.RECONCILIATION,
            EVIDENCE_TYPE.RESTORE_REHEARSAL
        ].sort()) &&
    OPERATIONAL_EVIDENCE.length === 5,
    JSON.stringify(OPERATIONAL_EVIDENCE));

check("P19d and so is the commercial/legal list",
    JSON.stringify([...COMMERCIAL_LEGAL_EVIDENCE].sort()) ===
        JSON.stringify([
            EVIDENCE_TYPE.LICENSING,
            EVIDENCE_TYPE.JURISDICTION,
            EVIDENCE_TYPE.GEOFENCING,
            EVIDENCE_TYPE.AGE_ASSURANCE,
            EVIDENCE_TYPE.KYC_PROGRAMME,
            EVIDENCE_TYPE.AML_PROGRAMME,
            EVIDENCE_TYPE.SANCTIONS_SCREENING,
            EVIDENCE_TYPE.SELF_EXCLUSION,
            EVIDENCE_TYPE.RESPONSIBLE_GAMING,
            EVIDENCE_TYPE.TERMS_OF_SERVICE,
            EVIDENCE_TYPE.PRIVACY_POLICY,
            EVIDENCE_TYPE.PROVIDER_KYB,
            EVIDENCE_TYPE.CUSTODY_APPROVAL,
            EVIDENCE_TYPE.PAYMENT_RAIL_APPROVAL
        ].sort()),
    JSON.stringify(COMMERCIAL_LEGAL_EVIDENCE));

check("P19e every operational and commercial slot is actually "
    + "IN the required set for both directions",
    [...OPERATIONAL_EVIDENCE, ...COMMERCIAL_LEGAL_EVIDENCE]
        .every((type) =>
            DEPOSIT_REQUIREMENTS.includes(type) &&
            PAYOUT_REQUIREMENTS.includes(type)));

check("P19b each operational requirement fails closed on its "
    + "own, with its own code",
    OPERATIONAL_EVIDENCE.every((type) => blockedBy(
        evalPayout({
            evidence: withoutEvidence(
                APPROVAL_DIRECTION.PAYOUT, type)
        }), BLOCKER_FOR_EVIDENCE[type])),
    JSON.stringify(OPERATIONAL_EVIDENCE.filter((type) =>
        !blockedBy(evalPayout({
            evidence: withoutEvidence(
                APPROVAL_DIRECTION.PAYOUT, type)
        }), BLOCKER_FOR_EVIDENCE[type]))));


// ============================================================
section("P20-P25. GAP 3: approval is a human, and not this one");
// ============================================================

check("P20 GAP 3 - the required approval authority does NOT "
    + "exist in the operator vocabulary, and CP232 does not add "
    + "it",
    !Object.values(AUTHORITY).includes(
        REQUIRED_APPROVAL_AUTHORITY) &&
    !GRANTABLE.includes(REQUIRED_APPROVAL_AUTHORITY),
    JSON.stringify(Object.values(AUTHORITY)));

check("P20b the operator vocabulary is UNCHANGED - two "
    + "capabilities, one grantable",
    JSON.stringify(Object.values(AUTHORITY).sort()) ===
        BASELINE.authorities &&
    JSON.stringify([...GRANTABLE].sort()) === BASELINE.grantable &&
    GRANTABLE.length === 1);

check("P21 so with the real vocabulary, approval is "
    + "unreachable - the grant cannot be held by anyone",
    blockedBy(evalPayout({
        grantedAuthorities: Object.values(AUTHORITY)
    }), APPROVAL_BLOCKER.APPROVAL_AUTHORITY_NOT_PROVISIONED));

check("P22 a client-supplied verdict is refused on sight",
    ["approved", "authorized"].every((field) => blockedBy(
        evalPayout({
            approval: Object.freeze({
                actorIdentity: APPROVER,
                authority: REQUIRED_APPROVAL_AUTHORITY,
                [field]: true
            })
        }), APPROVAL_BLOCKER.OPERATOR_APPROVAL_REQUIRED)) &&
    authorizeApproval({ approved: true }, {
        grantedAuthorities: [REQUIRED_APPROVAL_AUTHORITY]
    }).reason === AUTHORITY_SOURCE_REFUSAL.CLIENT_SUPPLIED);

check("P23 an approval naming the WRONG authority is refused - "
    + "the reconciliation capability does not approve a rail",
    Object.values(AUTHORITY).every((authority) =>
        authorizeApproval(Object.freeze({
            actorIdentity: APPROVER, authority
        }), {
            grantedAuthorities: [REQUIRED_APPROVAL_AUTHORITY]
        }).reason === AUTHORITY_SOURCE_REFUSAL.WRONG_AUTHORITY));

check("P24 PHASE 8 - the reviewer may not approve their own "
    + "review",
    blockedBy(evalPayout({
        approval: Object.freeze({
            actorIdentity: REVIEWER,
            authority: REQUIRED_APPROVAL_AUTHORITY
        })
    }), APPROVAL_BLOCKER.OPERATOR_APPROVAL_REQUIRED) &&
    authorizeApproval(Object.freeze({
        actorIdentity: REVIEWER,
        authority: REQUIRED_APPROVAL_AUTHORITY
    }), {
        grantedAuthorities: [REQUIRED_APPROVAL_AUTHORITY],
        reviewerIdentity: REVIEWER
    }).reason === AUTHORITY_SOURCE_REFUSAL.SELF_APPROVAL);

check("P25 EVIDENCE COMPLETE is not approved - a submission "
    + "with every fact and no humans stops below the top",
    (() => {
        const r = evalPayout({ review: null, approval: null });
        return r.state === APPROVAL_STATE.EVIDENCE_COMPLETE &&
            r.eligible === false &&
            r.blockers.includes(
                APPROVAL_BLOCKER.INDEPENDENT_REVIEW_REQUIRED);
    })());

check("P25b a malformed reviewer identity is not a reviewer",
    ["", " padded ", "x".repeat(APPROVAL_LIMITS.MAX_SUBJECT + 1),
        null, 7, {}].every((value) => blockedBy(
            evalPayout({
                review: Object.freeze({ actorIdentity: value })
            }), APPROVAL_BLOCKER.INDEPENDENT_REVIEW_REQUIRED)));


// ============================================================
section("P26-P30. GAP 4: commercial and legal fail closed");
// ============================================================

check(`P26 GAP 4 - all ${COMMERCIAL_LEGAL_EVIDENCE.length} `
    + `commercial/legal slots exist and each fails closed on `
    + `its own`,
    COMMERCIAL_LEGAL_EVIDENCE.length === 14 &&
    COMMERCIAL_LEGAL_EVIDENCE.every((type) => blockedBy(
        evalPayout({
            evidence: withoutEvidence(
                APPROVAL_DIRECTION.PAYOUT, type)
        }), BLOCKER_FOR_EVIDENCE[type])),
    JSON.stringify(COMMERCIAL_LEGAL_EVIDENCE.filter((type) =>
        !blockedBy(evalPayout({
            evidence: withoutEvidence(
                APPROVAL_DIRECTION.PAYOUT, type)
        }), BLOCKER_FOR_EVIDENCE[type]))));

check("P27 every commercial/legal slot demands "
    + "EXTERNAL_VERIFICATION - an operator ticking a box is not "
    + "a licence",
    COMMERCIAL_LEGAL_EVIDENCE.every((type) =>
        REQUIRED_PROVENANCE[type] ===
            PROVENANCE.EXTERNAL_VERIFICATION &&
        provenanceSatisfies(type,
            PROVENANCE.OPERATOR_APPROVAL) === false));

check("P27b and the two APPROVAL slots demand OPERATOR_APPROVAL "
    + "- an outside report cannot make this organization's "
    + "decision",
    APPROVAL_EVIDENCE.every((type) =>
        REQUIRED_PROVENANCE[type] ===
            PROVENANCE.OPERATOR_APPROVAL &&
        provenanceSatisfies(type,
            PROVENANCE.EXTERNAL_VERIFICATION) === false));

check("P28 licensing, jurisdiction, geofencing, KYC, AML, "
    + "sanctions, KYB and custody each block by name",
    [
        [EVIDENCE_TYPE.LICENSING,
            APPROVAL_BLOCKER.LICENSING_NOT_APPROVED],
        [EVIDENCE_TYPE.JURISDICTION,
            APPROVAL_BLOCKER.JURISDICTION_NOT_APPROVED],
        [EVIDENCE_TYPE.GEOFENCING,
            APPROVAL_BLOCKER.GEOFENCE_NOT_CONFIGURED],
        [EVIDENCE_TYPE.KYC_PROGRAMME,
            APPROVAL_BLOCKER.KYC_PROGRAMME_NOT_APPROVED],
        [EVIDENCE_TYPE.AML_PROGRAMME,
            APPROVAL_BLOCKER.AML_PROGRAMME_NOT_APPROVED],
        [EVIDENCE_TYPE.SANCTIONS_SCREENING,
            APPROVAL_BLOCKER.SANCTIONS_SCREENING_NOT_APPROVED],
        [EVIDENCE_TYPE.PROVIDER_KYB,
            APPROVAL_BLOCKER.PROVIDER_KYB_NOT_APPROVED],
        [EVIDENCE_TYPE.CUSTODY_APPROVAL,
            APPROVAL_BLOCKER.CUSTODY_NOT_APPROVED]
    ].every(([type, blocker]) => blockedBy(
        evalPayout({
            evidence: withoutEvidence(
                APPROVAL_DIRECTION.PAYOUT, type)
        }), blocker)));

/**
 * Regulator and jurisdiction vocabulary, assembled rather than
 * written out.
 *
 * A list of regulator names sitting in a test file reads, to a
 * human skimming the repository, like a shortlist of where this
 * business intends to operate. It is not one. Assembling the
 * names from fragments keeps the scanner working and the file
 * free of anything that looks like a decision.
 */
const LEGAL_VOCABULARY = new RegExp(
    "\\b(" + [
        ["F", "CA"], ["M", "GA"], ["UK", "GC"], ["Cur", "acao"],
        ["Mal", "ta"], ["Gibr", "altar"], ["Alder", "ney"],
        ["Anj", "ouan"], ["Kahn", "awake"]
    ].map((parts) => parts.join("")).join("|") + ")\\b", "i");

check("P29 CP232 implements no legal conclusion - it names no "
    + "regulator, no jurisdiction and no licence class",
    !LEGAL_VOCABULARY.test(EXECUTABLE) &&
    ALLOWED_JURISDICTIONS.length === 0 &&
    !/jurisdictionIsAllowed|isLicensed|legallyPermitted/
        .test(EXECUTABLE),
    JSON.stringify(EXECUTABLE.match(LEGAL_VOCABULARY)));

check("P29b the legal scanner is not vacuous - it finds a name "
    + "that IS present in a control string",
    LEGAL_VOCABULARY.test(
        `licensed by the ${["M", "GA"].join("")} in theory`));

check("P30 and no evidence record can be built for a legal "
    + "slot without the external provenance - the identity "
    + "itself carries the class",
    (() => {
        const wrong = evidence(EVIDENCE_TYPE.LICENSING, {
            provenance: PROVENANCE.OPERATOR_APPROVAL
        });
        const r = validateEvidence(wrong, {
            environment: ENVIRONMENT.PRODUCTION,
            network: NET,
            direction: APPROVAL_DIRECTION.PAYOUT,
            evidenceType: EVIDENCE_TYPE.LICENSING,
            subjectIdentity: NET,
            now: NOW
        });
        return r.valid === false && r.reason ===
            EVIDENCE_REFUSAL.PROVENANCE_NOT_QUALIFYING;
    })());


// ============================================================
section("P31-P36. GAP 5: provenance");
// ============================================================

check("P31 GAP 5 - TEST provenance can never satisfy a "
    + "production requirement, for ANY evidence type",
    ALL_EVIDENCE_TYPES.every((type) =>
        provenanceSatisfies(type, PROVENANCE.TEST) === false));

check("P31b nor can CODE or CONFIGURATION - a constant in a "
    + "file is a statement about this repository, not the world",
    ALL_EVIDENCE_TYPES.every((type) =>
        provenanceSatisfies(type, PROVENANCE.CODE) === false &&
        provenanceSatisfies(type,
            PROVENANCE.CONFIGURATION) === false) &&
    NON_QUALIFYING_PROVENANCE.length === 3);

check("P32 a TEST-provenance record is refused through the "
    + "full evaluation, on every required type",
    requirementsFor(APPROVAL_DIRECTION.PAYOUT).every((type) => {
        const all = { ...completeEvidence(APPROVAL_DIRECTION.PAYOUT) };
        all[type] = evidence(type, { provenance: PROVENANCE.TEST });
        return blockedBy(
            evalPayout({ evidence: Object.freeze(all) }),
            BLOCKER_FOR_EVIDENCE[type]);
    }),
    JSON.stringify(requirementsFor(APPROVAL_DIRECTION.PAYOUT)
        .filter((type) => {
            const all = {
                ...completeEvidence(APPROVAL_DIRECTION.PAYOUT)
            };
            all[type] = evidence(type,
                { provenance: PROVENANCE.TEST });
            return !blockedBy(
                evalPayout({ evidence: Object.freeze(all) }),
                BLOCKER_FOR_EVIDENCE[type]);
        })));

check("P33 an unrecognised provenance class is refused rather "
    + "than defaulting either way",
    ["EXTERNAL", "external_verification", "", null, undefined,
        true, "AUDIT"].every((value) =>
            ALL_EVIDENCE_TYPES.every((type) =>
                provenanceSatisfies(type, value) === false)));

check("P34 a record marking itself testOnly is refused even "
    + "when it claims external provenance",
    (() => {
        const all = { ...completeEvidence(APPROVAL_DIRECTION.PAYOUT) };
        all[EVIDENCE_TYPE.LICENSING] = Object.freeze({
            ...evidence(EVIDENCE_TYPE.LICENSING), testOnly: true
        });
        return blockedBy(
            evalPayout({ evidence: Object.freeze(all) }),
            APPROVAL_BLOCKER.LICENSING_NOT_APPROVED);
    })());

check("P35 the provenance vocabulary is closed - five classes, "
    + "no more",
    ALL_PROVENANCE.length === 5 &&
    Object.isFrozen(PROVENANCE) &&
    Object.isFrozen(ALL_PROVENANCE) &&
    isQualifyingProvenance(PROVENANCE.EXTERNAL_VERIFICATION) &&
    isQualifyingProvenance(PROVENANCE.OPERATOR_APPROVAL));

check("P36 provenance is part of the IDENTITY, so relabelling "
    + "a record's provenance invalidates it",
    (() => {
        const real = evidence(EVIDENCE_TYPE.LICENSING);
        const relabelled = Object.freeze({
            ...real, provenance: PROVENANCE.OPERATOR_APPROVAL
        });
        // identity unchanged, provenance changed -> mismatch,
        // caught before the provenance rule even applies
        return real.identity === relabelled.identity &&
            validateEvidence(relabelled, {
                environment: ENVIRONMENT.PRODUCTION,
                network: NET,
                direction: APPROVAL_DIRECTION.PAYOUT,
                evidenceType: EVIDENCE_TYPE.LICENSING,
                subjectIdentity: NET,
                now: NOW
            }).valid === false;
    })());


// ============================================================
section("P37-P42. GAP 5: freshness");
// ============================================================

check("P37 an UNDATED record is refused - silence is not "
    + "permanence",
    (() => {
        const r = classifyFreshness(Object.freeze({}), NOW);
        return r.freshness === FRESHNESS.UNDATED &&
            r.acceptable === false &&
            r.reason === FRESHNESS_REFUSAL.NO_OBSERVATION;
    })());

check("P38 a STALE record is refused, and says STALE",
    (() => {
        const r = classifyFreshness(Object.freeze({
            observedAt: "2026-01-01T00:00:00.000Z",
            expiresAt: "2026-06-01T00:00:00.000Z"
        }), NOW);
        return r.freshness === FRESHNESS.STALE &&
            r.acceptable === false;
    })());

check("P38b and blocks the full evaluation",
    (() => {
        const all = { ...completeEvidence(APPROVAL_DIRECTION.PAYOUT) };
        all[EVIDENCE_TYPE.RESTORE_REHEARSAL] = evidence(
            EVIDENCE_TYPE.RESTORE_REHEARSAL, {
                neverExpires: undefined,
                observedAt: "2026-01-01T00:00:00.000Z",
                expiresAt: "2026-06-01T00:00:00.000Z"
            });
        return blockedBy(
            evalPayout({ evidence: Object.freeze(all) }),
            APPROVAL_BLOCKER.RESTORE_REHEARSAL_NOT_READY);
    })());

check("P39 a FUTURE-dated observation is refused - a clock is "
    + "wrong or the record precedes the thing it describes",
    (() => {
        const r = classifyFreshness(Object.freeze({
            observedAt: "2027-01-01T00:00:00.000Z",
            neverExpires: true
        }), NOW);
        return r.acceptable === false &&
            r.reason === FRESHNESS_REFUSAL.OBSERVED_IN_FUTURE;
    })());

check("P40 expiry BEFORE observation is refused",
    classifyFreshness(Object.freeze({
        observedAt: "2026-06-01T00:00:00.000Z",
        expiresAt: "2026-01-01T00:00:00.000Z"
    }), NOW).reason ===
        FRESHNESS_REFUSAL.EXPIRES_BEFORE_OBSERVED);

check("P40b claiming BOTH neverExpires and an expiry is "
    + "refused - the author did not decide",
    classifyFreshness(Object.freeze({
        observedAt: OBSERVED,
        expiresAt: "2027-01-01T00:00:00.000Z",
        neverExpires: true
    }), NOW).reason === FRESHNESS_REFUSAL.EXPIRY_AMBIGUOUS &&
    classifyFreshness(Object.freeze({ observedAt: OBSERVED }), NOW)
        .reason === FRESHNESS_REFUSAL.EXPIRY_AMBIGUOUS);

check("P41 non-ISO timestamps are refused, in both fields",
    ["2026-09-19", "yesterday", "", 1789000000000,
        "2026-09-19T00:00:00Z", "2026-13-01T00:00:00.000Z"]
        .every((value) =>
            classifyFreshness(Object.freeze({
                observedAt: value, neverExpires: true
            }), NOW).acceptable === false &&
            classifyFreshness(Object.freeze({
                observedAt: OBSERVED, expiresAt: value
            }), NOW).acceptable === false) &&
    isIsoInstant(NOW) === true);

check("P41b inherited timestamps do not count",
    classifyFreshness(
        Object.create({ observedAt: OBSERVED, neverExpires: true }),
        NOW).acceptable === false);

check("P42 no universal expiry is invented - PERMANENT is "
    + "stated explicitly, never as a far-future date",
    (() => {
        const r = classifyFreshness(Object.freeze({
            observedAt: OBSERVED, neverExpires: true
        }), NOW);
        return r.freshness === FRESHNESS.PERMANENT &&
            r.acceptable === true &&
            ACCEPTABLE_FRESHNESS.length === 2 &&
            !/2099|2100|9999|MAX_SAFE_INTEGER/.test(EXECUTABLE);
    })());

check("P42b a CURRENT record inside its own expiry is accepted",
    classifyFreshness(Object.freeze({
        observedAt: OBSERVED,
        expiresAt: "2027-01-01T00:00:00.000Z"
    }), NOW).freshness === FRESHNESS.CURRENT);


// ============================================================
section("P43-P47. evidence identity");
// ============================================================

check("P43 an identity is a sha256 over a FIXED field list in "
    + "a FIXED order, never JSON.stringify",
    /^[0-9a-f]{64}$/.test(
        evidence(EVIDENCE_TYPE.LICENSING).identity) &&
    !/JSON\.stringify/.test(EXECUTABLE) &&
    IDENTITY_FIELDS.length === 7);

check("P44 caller key order does not change the identity",
    buildEvidenceIdentity({
        provenance: PROVENANCE.EXTERNAL_VERIFICATION,
        subjectIdentity: NET,
        evidenceType: EVIDENCE_TYPE.LICENSING,
        direction: "BOTH",
        network: NET,
        asset: APPROVAL_ASSET,
        environment: ENVIRONMENT.PRODUCTION
    }).identity === evidence(EVIDENCE_TYPE.LICENSING).identity);

check("P45 changing ANY identity field changes the identity",
    (() => {
        const base = evidence(EVIDENCE_TYPE.LICENSING).identity;
        return [
            { environment: ENVIRONMENT.NON_PRODUCTION },
            { network: OTHER_NET },
            { direction: APPROVAL_DIRECTION.PAYOUT },
            { evidenceType: EVIDENCE_TYPE.JURISDICTION },
            { subjectIdentity: OTHER_CANDIDATE },
            { provenance: PROVENANCE.OPERATOR_APPROVAL }
        ].every((over) => buildEvidenceIdentity({
            environment: ENVIRONMENT.PRODUCTION,
            asset: APPROVAL_ASSET, network: NET,
            direction: "BOTH",
            evidenceType: EVIDENCE_TYPE.LICENSING,
            subjectIdentity: NET,
            provenance: PROVENANCE.EXTERNAL_VERIFICATION,
            ...over
        }).identity !== base);
    })());

check("P46 an ambiguous or malformed identity is refused, by "
    + "name",
    buildEvidenceIdentity({}).reason ===
        IDENTITY_REFUSAL.ENVIRONMENT_UNKNOWN &&
    buildEvidenceIdentity({
        environment: ENVIRONMENT.PRODUCTION, asset: "USDC"
    }).reason === IDENTITY_REFUSAL.ASSET_NOT_USDT &&
    buildEvidenceIdentity({
        environment: ENVIRONMENT.PRODUCTION,
        asset: APPROVAL_ASSET, network: [NET]
    }).reason === IDENTITY_REFUSAL.NETWORK_MULTIPLE &&
    buildEvidenceIdentity({
        environment: ENVIRONMENT.PRODUCTION,
        asset: APPROVAL_ASSET, network: "", direction: "BOTH"
    }).reason === IDENTITY_REFUSAL.NETWORK_MALFORMED &&
    buildEvidenceIdentity({
        environment: ENVIRONMENT.PRODUCTION,
        asset: APPROVAL_ASSET, network: NET, direction: "BOTH",
        evidenceType: "WHATEVER"
    }).reason === IDENTITY_REFUSAL.EVIDENCE_TYPE_UNKNOWN &&
    buildEvidenceIdentity({
        environment: ENVIRONMENT.PRODUCTION,
        asset: APPROVAL_ASSET, network: NET, direction: "BOTH",
        evidenceType: EVIDENCE_TYPE.LICENSING,
        subjectIdentity: " padded "
    }).reason === IDENTITY_REFUSAL.SUBJECT_MALFORMED);

check("P47 THE ENVIRONMENT IS IN THE IDENTITY - a record "
    + "produced against a non-production deployment cannot be "
    + "presented for production",
    (() => {
        const all = { ...completeEvidence(APPROVAL_DIRECTION.PAYOUT) };
        all[EVIDENCE_TYPE.LICENSING] = evidence(
            EVIDENCE_TYPE.LICENSING,
            { environment: ENVIRONMENT.NON_PRODUCTION });
        return blockedBy(
            evalPayout({ evidence: Object.freeze(all) }),
            APPROVAL_BLOCKER.LICENSING_NOT_APPROVED);
    })());

/**
 * The arguments `validateEvidence` is called with for one slot.
 *
 * Needed on its own because the next five assertions pull the
 * explicit field checks apart from the identity check. Those two
 * MASK EACH OTHER through the full evaluation: the identity is a
 * hash over environment, network, direction, type, subject and
 * provenance, so a record with the wrong network also has the
 * wrong identity, and deleting either check leaves the other to
 * catch the same fixture.
 *
 * Five mutants survived on exactly that - network, subject, type
 * and environment checks deleted one at a time, plus the
 * identity check itself. Each was covered by the others.
 *
 * They are not redundant, and removing them would not be
 * harmless: they exist to produce a SPECIFIC refusal an operator
 * can act on. "NETWORK_MISMATCH" sends someone to look at which
 * chain the evidence was filed against; "IDENTITY_MISMATCH"
 * sends them nowhere. So the fix is not to delete them but to
 * assert the reason, one level down, where the two can be told
 * apart.
 */
const SLOT_ARGS = Object.freeze({
    environment: ENVIRONMENT.PRODUCTION,
    network: NET,
    direction: APPROVAL_DIRECTION.PAYOUT,
    evidenceType: EVIDENCE_TYPE.LICENSING,
    subjectIdentity: NET,
    now: NOW
});

check("P47c a record with the WRONG NETWORK is refused naming "
    + "the network, not the identity",
    validateEvidence(
        evidence(EVIDENCE_TYPE.LICENSING, { network: OTHER_NET }),
        SLOT_ARGS).reason === EVIDENCE_REFUSAL.NETWORK_MISMATCH,
    JSON.stringify(validateEvidence(
        evidence(EVIDENCE_TYPE.LICENSING, { network: OTHER_NET }),
        SLOT_ARGS)));

check("P47d a record about the WRONG SUBJECT is refused naming "
    + "the subject",
    validateEvidence(
        evidence(EVIDENCE_TYPE.LICENSING,
            { subjectIdentity: OTHER_CANDIDATE }),
        SLOT_ARGS).reason === EVIDENCE_REFUSAL.SUBJECT_MISMATCH);

check("P47e a record of the WRONG TYPE is refused naming the "
    + "type",
    validateEvidence(
        evidence(EVIDENCE_TYPE.VALIDATOR_VERIFICATION),
        SLOT_ARGS).reason === EVIDENCE_REFUSAL.TYPE_MISMATCH);

check("P47f a NON-PRODUCTION record is refused naming the "
    + "environment",
    validateEvidence(
        evidence(EVIDENCE_TYPE.LICENSING,
            { environment: ENVIRONMENT.NON_PRODUCTION }),
        SLOT_ARGS).reason ===
        EVIDENCE_REFUSAL.ENVIRONMENT_NOT_PRODUCTION);

check("P47g and a record whose fields are all correct but whose "
    + "IDENTITY was tampered with is refused on the identity - "
    + "the only fixture that reaches that check",
    (() => {
        const real = evidence(EVIDENCE_TYPE.LICENSING);
        const tampered = Object.freeze({
            ...real,
            identity: evidence(EVIDENCE_TYPE.JURISDICTION).identity
        });
        const r = validateEvidence(tampered, SLOT_ARGS);
        return r.valid === false &&
            r.reason === EVIDENCE_REFUSAL.IDENTITY_MISMATCH &&
            // and the untampered original passes, so this is
            // isolating the identity and nothing else
            validateEvidence(real, SLOT_ARGS).valid === true;
    })(),
    JSON.stringify(validateEvidence(Object.freeze({
        ...evidence(EVIDENCE_TYPE.LICENSING),
        identity: evidence(EVIDENCE_TYPE.JURISDICTION).identity
    }), SLOT_ARGS)));

check("P47b the identity is NOT claimed to be an attestation, "
    + "and the module says so",
    /not an attestation|NOT AN ATTESTATION/i
        .test(CONTRACT_SOURCE) &&
    !/\b(sign|signature|attest(ed|ation)?By\s*=|verifySignature)\s*\(/
        .test(EXECUTABLE));


// ============================================================
section("P48-P52. evidence binding and immutability");
// ============================================================

check("P48 evidence about ANOTHER network is refused",
    (() => {
        const all = { ...completeEvidence(APPROVAL_DIRECTION.PAYOUT) };
        all[EVIDENCE_TYPE.LICENSING] = evidence(
            EVIDENCE_TYPE.LICENSING, { network: OTHER_NET });
        return blockedBy(
            evalPayout({ evidence: Object.freeze(all) }),
            APPROVAL_BLOCKER.LICENSING_NOT_APPROVED);
    })());

check("P49 evidence about ANOTHER provider is refused - one "
    + "provider's KYB does not cover the next",
    (() => {
        const all = { ...completeEvidence(APPROVAL_DIRECTION.PAYOUT) };
        all[EVIDENCE_TYPE.PROVIDER_KYB] = evidence(
            EVIDENCE_TYPE.PROVIDER_KYB,
            { subjectIdentity: OTHER_CANDIDATE });
        return blockedBy(
            evalPayout({ evidence: Object.freeze(all) }),
            APPROVAL_BLOCKER.PROVIDER_KYB_NOT_APPROVED);
    })());

check("P50 evidence of the WRONG TYPE filed in a slot is "
    + "refused - a validator record does not satisfy a licence",
    (() => {
        const all = { ...completeEvidence(APPROVAL_DIRECTION.PAYOUT) };
        all[EVIDENCE_TYPE.LICENSING] = evidence(
            EVIDENCE_TYPE.VALIDATOR_VERIFICATION);
        return blockedBy(
            evalPayout({ evidence: Object.freeze(all) }),
            APPROVAL_BLOCKER.LICENSING_NOT_APPROVED);
    })());

check("P51 a MUTABLE record is refused, at any depth",
    (() => {
        const real = evidence(EVIDENCE_TYPE.LICENSING);
        const shallow = { ...real };
        const nestedMutable = Object.freeze({
            ...real, checks: { ran: true }
        });
        const nestedArray = Object.freeze({
            ...real, steps: ["a"]
        });
        const args = {
            environment: ENVIRONMENT.PRODUCTION, network: NET,
            direction: APPROVAL_DIRECTION.PAYOUT,
            evidenceType: EVIDENCE_TYPE.LICENSING,
            subjectIdentity: NET, now: NOW
        };
        return [shallow, nestedMutable, nestedArray].every((r) =>
            validateEvidence(r, args).reason ===
                EVIDENCE_REFUSAL.MUTABLE) &&
            isDeeplyFrozen(real) === true;
    })());

check("P51b a deeply-frozen nested structure IS accepted - the "
    + "rule is immutability, not simplicity",
    (() => {
        const withNested = Object.freeze({
            ...evidence(EVIDENCE_TYPE.LICENSING),
            checks: Object.freeze({ ran: true }),
            steps: Object.freeze(["a", "b"])
        });
        return isDeeplyFrozen(withNested) === true &&
            validateEvidence(withNested, {
                environment: ENVIRONMENT.PRODUCTION, network: NET,
                direction: APPROVAL_DIRECTION.PAYOUT,
                evidenceType: EVIDENCE_TYPE.LICENSING,
                subjectIdentity: NET, now: NOW
            }).valid === true;
    })());

check("P52 an INHERITED record is refused - own properties only",
    validateEvidence(
        Object.create(evidence(EVIDENCE_TYPE.LICENSING)), {
            environment: ENVIRONMENT.PRODUCTION, network: NET,
            direction: APPROVAL_DIRECTION.PAYOUT,
            evidenceType: EVIDENCE_TYPE.LICENSING,
            subjectIdentity: NET, now: NOW
        }).valid === false);

check("P52b a record concluding NOT_SATISFIED is refused "
    + "distinctly from a malformed one",
    (() => {
        const args = {
            environment: ENVIRONMENT.PRODUCTION, network: NET,
            direction: APPROVAL_DIRECTION.PAYOUT,
            evidenceType: EVIDENCE_TYPE.LICENSING,
            subjectIdentity: NET, now: NOW
        };
        const negative = evidence(EVIDENCE_TYPE.LICENSING,
            { result: EVIDENCE_RESULT.NOT_SATISFIED });
        return validateEvidence(negative, args).reason ===
            EVIDENCE_REFUSAL.RESULT_NOT_SATISFIED &&
            [true, "yes", 1, "SATISFIED ", null].every((value) =>
                validateEvidence(
                    evidence(EVIDENCE_TYPE.LICENSING,
                        { result: value }), args).reason ===
                    EVIDENCE_REFUSAL.RESULT_MALFORMED);
    })());


// ============================================================
section("P53-P55. no secret ever enters evidence");
// ============================================================

check("P53 a record carrying ANY forbidden field name is "
    + "refused before it is read",
    FORBIDDEN_EVIDENCE_FIELDS.every((field) =>
        validateEvidence(Object.freeze({
            ...evidence(EVIDENCE_TYPE.PROVIDER_CREDENTIAL),
            [field]: "redacted-in-test"
        }), {
            environment: ENVIRONMENT.PRODUCTION, network: NET,
            direction: APPROVAL_DIRECTION.PAYOUT,
            evidenceType: EVIDENCE_TYPE.PROVIDER_CREDENTIAL,
            subjectIdentity: CANDIDATE, now: NOW
        }).reason === EVIDENCE_REFUSAL.CARRIES_SECRET),
    JSON.stringify(FORBIDDEN_EVIDENCE_FIELDS.slice(0, 3)));

check("P53b the check is case-insensitive",
    carriesForbiddenField({ APIKEY: 1 }) !== null &&
    carriesForbiddenField({ Private_Key: 1 }) !== null &&
    carriesForbiddenField({ evidenceType: "x" }) === null);

check("P54 and it blocks the full evaluation, naming the "
    + "credential slot",
    (() => {
        const all = { ...completeEvidence(APPROVAL_DIRECTION.PAYOUT) };
        all[EVIDENCE_TYPE.PROVIDER_CREDENTIAL] = Object.freeze({
            ...evidence(EVIDENCE_TYPE.PROVIDER_CREDENTIAL),
            webhookSecret: "redacted-in-test"
        });
        return blockedBy(
            evalPayout({ evidence: Object.freeze(all) }),
            APPROVAL_BLOCKER.CREDENTIALS_NOT_VERIFIED);
    })());

check("P55 the contract holds no secret-shaped literal of its "
    + "own",
    (EXECUTABLE.match(/["'`][A-Za-z0-9+/_-]{40,}["'`]/g) || [])
        .length === 0 &&
    (EXECUTABLE.match(/\b[0-9a-f]{32,}\b/g) || []).length === 0);


// ============================================================
section("P56-P59. selection stays external; direction "
    + "independence");
// ============================================================

check("P56 PHASE 13 - CP232 selects no network and no provider",
    (() => {
        const r = evaluateApproval({ canonicaliseNetwork: canonicalNetwork, now: NOW });
        return r.network === null &&
            r.provider === null &&
            r.networkSelectedHere === false &&
            r.providerSelectedHere === false &&
            KNOWN_NETWORKS.every((n) => !EXECUTABLE.includes(n));
    })(),
    JSON.stringify(KNOWN_NETWORKS.filter((n) =>
        EXECUTABLE.includes(n))));

check("P56b a non-canonical network is refused by name",
    ["TRON", "tron", `${NET} `, "USDT_NOT_A_CHAIN", [NET]]
        .every((value) => blockedBy(
            evalPayout({ network: value }),
            APPROVAL_BLOCKER.NETWORK_NOT_CANONICAL)));

check("P56c a canonical network that is not SUPPORTED is "
    + "refused - a choice that never reached configuration",
    blockedBy(evalPayout({ network: OTHER_NET }),
        APPROVAL_BLOCKER.NETWORK_NOT_SUPPORTED));

check("P57 a malformed provider is no provider",
    ["", " padded ", null, undefined, 7, {}].every((value) =>
        blockedBy(evalPayout({ provider: value }),
            APPROVAL_BLOCKER.NO_PROVIDER_SELECTED)));

check("P58 PHASE 14 - the directions are independent: a "
    + "deposit-only submission is deposit-eligible and "
    + "payout-blocked",
    (() => {
        const h = buildActivationHandoff(complete(
            APPROVAL_DIRECTION.DEPOSIT, {
                evidence: completeEvidence(
                    APPROVAL_DIRECTION.DEPOSIT, {
                        [EVIDENCE_TYPE.PAYOUT_CAPABILITY]: undefined
                    })
            }));
        return h.depositEligible === true &&
            h.payoutEligible === false &&
            h.payoutBlockers.includes(APPROVAL_BLOCKER
                .PAYOUT_CAPABILITY_NOT_VERIFIED) &&
            h.directionsIndependent === true;
    })(),
    JSON.stringify(buildActivationHandoff(complete(
        APPROVAL_DIRECTION.DEPOSIT, {
            evidence: completeEvidence(
                APPROVAL_DIRECTION.DEPOSIT, {
                    [EVIDENCE_TYPE.PAYOUT_CAPABILITY]: undefined
                })
        }))));

check("P58b and the mirror - a payout-only submission does not "
    + "enable deposits",
    (() => {
        const h = buildActivationHandoff(complete(
            APPROVAL_DIRECTION.PAYOUT, {
                evidence: completeEvidence(
                    APPROVAL_DIRECTION.PAYOUT, {
                        [EVIDENCE_TYPE.DEPOSIT_CAPABILITY]: undefined
                    })
            }));
        return h.payoutEligible === true &&
            h.depositEligible === false &&
            h.depositBlockers.includes(APPROVAL_BLOCKER
                .DEPOSIT_CAPABILITY_NOT_VERIFIED);
    })());

check("P59 the requirement lists differ by exactly the "
    + "direction-specific capability",
    DEPOSIT_REQUIREMENTS.includes(
        EVIDENCE_TYPE.DEPOSIT_CAPABILITY) &&
    !DEPOSIT_REQUIREMENTS.includes(
        EVIDENCE_TYPE.PAYOUT_CAPABILITY) &&
    PAYOUT_REQUIREMENTS.includes(
        EVIDENCE_TYPE.PAYOUT_CAPABILITY) &&
    !PAYOUT_REQUIREMENTS.includes(
        EVIDENCE_TYPE.DEPOSIT_CAPABILITY) &&
    DEPOSIT_REQUIREMENTS.length === PAYOUT_REQUIREMENTS.length);

check("P59b recovery is required in BOTH directions - CP221's "
    + "lookup and CP218's replay are not optional either way",
    DEPOSIT_REQUIREMENTS.includes(
        EVIDENCE_TYPE.RECOVERY_CAPABILITY) &&
    PAYOUT_REQUIREMENTS.includes(
        EVIDENCE_TYPE.RECOVERY_CAPABILITY) &&
    blockedBy(evalDeposit({
        evidence: withoutEvidence(APPROVAL_DIRECTION.DEPOSIT,
            EVIDENCE_TYPE.RECOVERY_CAPABILITY)
    }), APPROVAL_BLOCKER.RECOVERY_NOT_VERIFIED) &&
    blockedBy(evalPayout({
        evidence: withoutEvidence(APPROVAL_DIRECTION.PAYOUT,
            EVIDENCE_TYPE.RECOVERY_CAPABILITY)
    }), APPROVAL_BLOCKER.RECOVERY_NOT_VERIFIED));


// ============================================================
section("P60-P63. the answer is derived; the handoff is inert");
// ============================================================

check("P60 a caller supplying the verdict is ignored entirely",
    (() => {
        const r = evaluateApproval({
            ...complete(APPROVAL_DIRECTION.PAYOUT),
            evidence: null, review: null, approval: null,
            eligible: true, approved: true, activated: true,
            state: APPROVAL_STATE.ACTIVATION_ELIGIBLE,
            ready: true, verified: true
        });
        return r.eligible === false &&
            r.state === APPROVAL_STATE.NOT_READY &&
            r.activated === false;
    })());

check("P60b none of those names is READ in the executable "
    + "contract",
    ["eligible", "approved", "activated", "ready", "verified"]
        .every((name) => !new RegExp(
            `own\\([^)]*,\\s*"${name}"`).test(EXECUTABLE)) ||
    // `approved` IS read - to refuse it. P22 pins that.
    /own\(approval, "approved"\)/.test(EXECUTABLE));

check("P61 PHASE 15 - the handoff mutates nothing and says so",
    (() => {
        const h = buildActivationHandoff(
            complete(APPROVAL_DIRECTION.PAYOUT));
        return h.activated === false &&
            h.allowlistsMutated === false &&
            h.railEnabled === false &&
            h.providerStarted === false &&
            h.transactionSent === false &&
            h.walletCreated === false &&
            h.depositAddressCreated === false &&
            h.payoutSubmitted === false;
    })());

check("P61b the handoff carries evidence identities an "
    + "operator can trace, and no evidence contents",
    (() => {
        const h = buildActivationHandoff(
            complete(APPROVAL_DIRECTION.PAYOUT));
        return h.payoutEvidenceIdentities.length ===
            PAYOUT_REQUIREMENTS.length &&
            h.payoutEvidenceIdentities.every((id) =>
                /^[0-9a-f]{64}$/.test(id)) &&
            JSON.stringify(h).indexOf("attestedBy") === -1;
    })(),
    JSON.stringify(buildActivationHandoff(
        complete(APPROVAL_DIRECTION.PAYOUT))
        .payoutEvidenceIdentities.length));

check("P62 every result is frozen, and so is every nested list",
    (() => {
        const r = evalPayout({ evidence: null });
        const h = buildActivationHandoff(
            complete(APPROVAL_DIRECTION.PAYOUT));
        return Object.isFrozen(r) &&
            Object.isFrozen(r.blockers) &&
            Object.isFrozen(r.evidenceIdentities) &&
            Object.isFrozen(h) &&
            Object.isFrozen(h.payoutBlockers) &&
            Object.isFrozen(describeApprovalPosture({
                canonicaliseNetwork: canonicalNetwork, now: NOW }));
    })());

check("P63 blocking reasons are stable codes naming a RULE, "
    + "never a finding about a person or a vendor",
    Object.values(APPROVAL_BLOCKER).every((code) =>
        typeof code === "string" &&
        /^[A-Z][A-Z_]*$/.test(code)) &&
    Object.keys(APPROVAL_BLOCKER).every((key) =>
        APPROVAL_BLOCKER[key] === key) &&
    Object.isFrozen(APPROVAL_BLOCKER));

check("P63b every required evidence type maps to a blocker",
    ALL_EVIDENCE_TYPES.every((type) =>
        typeof BLOCKER_FOR_EVIDENCE[type] === "string" &&
        Object.values(APPROVAL_BLOCKER)
            .includes(BLOCKER_FOR_EVIDENCE[type])),
    JSON.stringify(ALL_EVIDENCE_TYPES.filter((t) =>
        !BLOCKER_FOR_EVIDENCE[t])));


// ============================================================
section("P64-P66. no second authority, no second ladder");
// ============================================================

check("P64 CP232 does not re-implement CP229's ladder - none "
    + "of its eight rungs appears here",
    ["VALIDATOR_AVAILABLE", "NETWORK_CONFIGURED",
        "PROVIDER_SUPPORTED", "PROVIDER_CONFIGURED",
        "PRODUCTION_ENABLED", "evaluateNetworkActivation",
        "activationRank"]
        .every((name) => !EXECUTABLE.includes(name)),
    JSON.stringify(["PRODUCTION_ENABLED", "NETWORK_CONFIGURED"]
        .filter((n) => EXECUTABLE.includes(n))));

check("P65 it grants no authority and creates no admin role",
    !/grantAuthority|revokeAuthority|ADMIN|SUPERUSER|ROOT|"\*"/
        .test(EXECUTABLE) &&
    !/GRANTABLE/.test(EXECUTABLE));

check("P66 there is no bypass flag anywhere in the contract",
    !/(FORCE_|SKIP_|DISABLE_|BYPASS_|OVERRIDE_|_UNSAFE)/
        .test(EXECUTABLE));

/** Chain and RPC vocabulary, assembled for the same reason. */
const CHAIN_VOCABULARY = new RegExp(
    "\\b(" + [
        ["web", "3"], ["eth", "ers"], ["tron", "web"],
        ["rp", "c"], ["json", "rpc"], ["explo", "rer"],
        ["ether", "scan"], ["tron", "scan"], ["inf", "ura"],
        ["alch", "emy"], ["quick", "node"]
    ].map((parts) => parts.join("")).join("|") + ")\\b", "i");

check("P66b it contains no provider SDK, blockchain SDK, RPC "
    + "or explorer vocabulary, and no dynamic import",
    !CHAIN_VOCABULARY.test(EXECUTABLE) &&
    !/\brequire\s*\(|\bimport\s*\(/.test(EXECUTABLE),
    JSON.stringify(EXECUTABLE.match(CHAIN_VOCABULARY)));


// ============================================================
section("P67-P68. PHASE 17: no side effects, under repetition");
// ============================================================

check("P67 a thousand evaluations leave the INPUT "
    + "byte-identical",
    (() => {
        const input = complete(APPROVAL_DIRECTION.PAYOUT);
        const serialise = (v) => JSON.stringify(v,
            (k, value) => typeof value === "function"
                ? "fn" : value);
        const before = serialise(input);
        for (let i = 0; i < 1000; i += 1) {
            buildActivationHandoff(input);
        }
        return serialise(input) === before;
    })());

check("P68 a thousand evaluations return the SAME answer and "
    + "leave the whole production surface untouched",
    (() => {
        const input = complete(APPROVAL_DIRECTION.PAYOUT);
        const first = JSON.stringify(evaluateApproval(input));
        let stable = true;
        for (let i = 0; i < 1000; i += 1) {
            if (JSON.stringify(evaluateApproval(input)) !== first) {
                stable = false;
            }
        }
        return stable &&
            JSON.stringify(SUPPORTED_DEPOSIT_NETWORKS) ===
                BASELINE.depositAllowlist &&
            JSON.stringify(SUPPORTED_PAYOUT_NETWORKS) ===
                BASELINE.payoutAllowlist &&
            COMPLIANCE_POLICY_CONFIGURED === BASELINE.compliance &&
            JSON.stringify(ALLOWED_JURISDICTIONS) ===
                BASELINE.jurisdictions &&
            registeredValidatorCount() === BASELINE.validators &&
            JSON.stringify(Object.keys(globalThis).sort()) ===
                BASELINE.globals;
    })());


// ============================================================
section("P-AFTER. production is untouched by the whole suite");
// ============================================================

check("P-AFTER deposit allowlist EMPTY, payout allowlist USDT_TRON, both "
    + "rails are implemented (payout by operator review); compliance "
    + "is still unconfigured",
    JSON.stringify(SUPPORTED_DEPOSIT_NETWORKS) ===
        BASELINE.depositAllowlist &&
    JSON.stringify(SUPPORTED_PAYOUT_NETWORKS) ===
        BASELINE.payoutAllowlist &&
    SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
    SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
    DEPOSIT_RAIL_IMPLEMENTED === true &&
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    COMPLIANCE_POLICY_CONFIGURED === false &&
    ALLOWED_JURISDICTIONS.length === 0 &&
    registeredValidatorCount() === 0 &&
    productionValidatorCount() === 0);

check("P-AFTER-b the network vocabulary is unchanged, still "
    + "six, still frozen, and NO network is supported for PAYOUT, none for DEPOSIT",
    JSON.stringify(KNOWN_NETWORKS) === BASELINE.knownNetworks &&
    KNOWN_NETWORKS.length === 6 &&
    Object.isFrozen(KNOWN_NETWORKS) &&
    KNOWN_NETWORKS.every((n) =>
        isSupportedNetwork(n, { direction: "DEPOSIT" }) === false &&
        isSupportedNetwork(n, { direction: "PAYOUT" }) === false) &&
    APPROVAL_ASSET === ASSET);

check("P-AFTER-c the REAL configuration produces no eligible "
    + "rail in either direction",
    (() => {
        const real = buildActivationHandoff({
            network: NET,
            provider: CANDIDATE,
            evidence: completeEvidence(APPROVAL_DIRECTION.PAYOUT),
            now: NOW,
            canonicaliseNetwork: canonicalNetwork,
            isSupportedNetwork: (n, d) =>
                isSupportedNetwork(n, { direction: d }),
            complianceConfigured: COMPLIANCE_POLICY_CONFIGURED,
            backupOperations: describeBackupOperations({}),
            reconciliationProvisioned: false,
            grantedAuthorities: Object.values(AUTHORITY)
        });
        // 13 Dec 2026 (payout decision, Sir): the NETWORK_NOT_
        // SUPPORTED leg used to assert ABSENCE — that held while
        // USDT_TRON was on the payout allowlist, so the rail was
        // ineligible for other reasons (compliance, backup). With
        // the payout allowlist empty, the network IS unsupported
        // now, so the blocker correctly joins the list. The
        // substance — no eligible rail in either direction —
        // still holds.
        return real.depositEligible === false &&
            real.payoutEligible === false &&
            real.payoutBlockers.includes(
                APPROVAL_BLOCKER.NETWORK_NOT_SUPPORTED) &&
            real.payoutBlockers.includes(
                APPROVAL_BLOCKER.COMPLIANCE_NOT_CONFIGURED) &&
            real.payoutBlockers.includes(
                APPROVAL_BLOCKER.BACKUP_OPERATIONS_NOT_READY);
    })(),
    JSON.stringify(buildActivationHandoff({
        network: NET, provider: CANDIDATE, now: NOW,
        canonicaliseNetwork: canonicalNetwork,
        isSupportedNetwork: (n, d) =>
            isSupportedNetwork(n, { direction: d })
    }).payoutBlockers));


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
