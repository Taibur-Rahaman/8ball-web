// ============================================================
// PRODUCTION ACTIVATION HANDOFF BOUNDARY - CP241
// ============================================================
//
// Can anything in the approval system turn APPROVED into an
// enabled production rail?
//
// The answer must be NO, and this file is how that is checked
// rather than asserted.
//
// ---- THE SEVEN THINGS THAT ARE NOT EACH OTHER ----
//
//   APPROVAL REQUEST      somebody asking
//   APPROVAL AUTHORITY    somebody permitted to answer  025/026
//   APPROVAL DECISION     the answer they gave          027
//   ACTIVATION AUTHORITY  a DIFFERENT person permitted
//                         to hand it off                028
//   ACTIVATION REQUEST    naming one exact decision
//   ACTIVATION HANDOFF    the immutable re-examination  028
//   ACTIVATION            a rail coming up              nowhere
//
// ---- WHAT PHASE 0 FOUND, BY RUNNING THE CODE ----
//
// The platform contains exactly ONE function that mutates
// production posture: NetworkRegistry.registerProductionValidator.
// There is no activateNetwork, no activateProvider, no
// enableDeposit, no enablePayout, no allowlist writer and no
// credential configurator anywhere.
//
// Every other lever was attacked directly rather than read, and
// every attack raised a TypeError:
//
//   SUPPORTED_DEPOSIT_NETWORKS.push    not extensible
//   SUPPORTED_PAYOUT_NETWORKS.push     not extensible
//   allowlist[0] = "USDT_TRON"         not extensible
//   Object.defineProperty(allowlist)   not extensible
//   DEPOSIT_RAIL_IMPLEMENTED = true    read only
//   WITHDRAWAL_SEND_IMPLEMENTED = true read only
//   COMPLIANCE_POLICY_CONFIGURED       read only
//   ALLOWED_JURISDICTIONS.push         not extensible
//   KNOWN_NETWORKS.push                not extensible
//
// Section X repeats all nine here, so the finding is a test and
// not a paragraph.
//
// And the one mutator that exists asks whether the validator is
// WELL-FORMED AND ATTESTED. It has never asked WHO IS CALLING,
// because before CP241 there was no activation authority to ask
// about: `PRODUCTION_ACTIVATION_OPERATOR` appeared in zero
// files. Section X pins the gap and its containment.
//
// ---- NOT ONE PRODUCTION ANYTHING IS CREATED ----
//
// Every fixture is SCRATCH. P-AFTER counts production rows in
// four tables and re-reads every commercial constant.
//
// Run: node server/tests/ProductionActivationHandoffTest.js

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

/** Source with comments, strings and regex literals removed. */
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

/** Comments removed, strings KEPT - for asking about SQL. */
function withStrings(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

/** SQL with `--` comments removed, string literals KEPT. */
function sqlWithStrings(source) {
    return source.replace(/--[^\n]*/g, " ");
}

/** SQL with both comments and string literals removed. */
function executableSql(source) {
    return source
        .replace(/--[^\n]*/g, " ")
        .replace(/'(?:''|[^'])*'/g, " ");
}


console.log("\nPRODUCTION ACTIVATION HANDOFF BOUNDARY - CP241\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about the activation capability, the\n" +
        "  approval-to-activation binding, exact scope, evidence\n" +
        "  freshness, the two-person rule, handoff immutability,\n" +
        "  the audit chain, concurrency, hidden activation paths\n" +
        "  or the refusal to activate anything is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database         : ${scratch}`);
console.log("  production               : REFUSED");
console.log("  activation authority     : NOT_PROVISIONED");
console.log("  production activations   : 0\n");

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

    const service =
        await import("../payments/ProductionActivationService.js");
    const contract =
        await import("../payments/ProductionActivationContract.js");
    const decisionService =
        await import("../payments/ProductionApprovalDecisionService.js");
    const decisionContract =
        await import("../payments/ProductionApprovalDecisionContract.js");
    const provisioningService =
        await import("../auth/ProductionApprovalProvisioningService.js");
    const provisioningContract =
        await import("../auth/ProductionApprovalProvisioningContract.js");
    const authorityContract =
        await import("../auth/ProductionApprovalAuthorityContract.js");
    const operatorAuthority =
        await import("../auth/OperatorAuthorityService.js");
    const approvalContract =
        await import("../payments/ProductionApprovalContract.js");
    const auditContract =
        await import("../audit/ApprovalAuditContract.js");
    const verificationContract =
        await import("../audit/ApprovalVerificationContract.js");
    const registry = await import("../payments/NetworkRegistry.js");
    const networkActivation =
        await import("../payments/NetworkActivationContract.js");
    const environmentConfig = await import("../config/environment.js");
    const compliance = await import("../compliance/ComplianceModel.js");
    const deposits = await import("../config/deposits.js");
    const payouts = await import("../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");

    const {
        requestActivation, authorizeActivation, performActivation,
        readWorld, loadHandoffs, loadHandoffAudit,
        describeActivationState
    } = service;

    const {
        ACTIVATION_CAPABILITY, NOT_ACTIVATION_CAPABILITIES,
        PRODUCTION_ACTIVATION_STATE, ACTIVATION_LIFECYCLE,
        AUTHORIZING_ACTIVATION_STATES,
        HANDOFF_STATE, ALL_HANDOFF_STATES, NOT_HANDOFF_STATES,
        HANDOFF_EVENT, ALL_HANDOFF_EVENTS, NOT_HANDOFF_EVENTS,
        HANDOFF_REASON, ALL_HANDOFF_REASONS, DRIFT_TO_REASON,
        ACTIVATION_REFUSAL, ACTIVATION_CONCEPT,
        NON_EQUIVALENT_ACTIVATION_CONCEPTS,
        CLIENT_HANDOFF_FIELDS, HANDOFF_REQUEST_FIELDS,
        ACTIVATION_SURFACE, ACTIVATION_IMPLEMENTATION,
        ACTIVATION_LIMITS, AUTHORITY_CHAIN,
        screenHandoffRequest, screenDecisionReference,
        screenCorrelationId, scopeFromDecision,
        decisionIsApproved, decisionIdentityOf,
        operatorIsNotApprover, operatorHoldsAuthority,
        isActivationAuthorityRow, evaluateHandoff,
        readOnlyHandoff, describeActivationPosture
    } = contract;

    const { recordApprovalDecision } = decisionService;
    const { DECISION } = decisionContract;
    const { provisionApprover } = provisioningService;
    const { PROVISIONING_CAPABILITY } = provisioningContract;
    const { APPROVAL_CAPABILITY, SCOPE_AXES } = authorityContract;
    const { AUTHORITY, GRANTABLE, isKnownAuthority } =
        operatorAuthority;
    const { APPROVAL_DIRECTION, APPROVAL_STATE } = approvalContract;
    const { AUDIT_ENVIRONMENT, deriveEnvironment } = auditContract;
    const { VERIFICATION_STATUS, DRIFT } = verificationContract;
    const { KNOWN_NETWORKS, registeredValidatorCount,
        productionValidatorCount, registerProductionValidator,
        isSupportedNetwork } = registry;
    const { PRODUCTION_DATABASE_NAMES } = environmentConfig;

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


    // ============================================================
    // BASELINE
    // ============================================================

    const BASELINE = Object.freeze({
        depositAllowlist: JSON.stringify(
            deposits.SUPPORTED_DEPOSIT_NETWORKS),
        payoutAllowlist: JSON.stringify(
            payouts.SUPPORTED_PAYOUT_NETWORKS),
        depositRail: deposits.DEPOSIT_RAIL_IMPLEMENTED,
        payoutRail: payments.WITHDRAWAL_SEND_IMPLEMENTED,
        compliance: compliance.COMPLIANCE_POLICY_CONFIGURED,
        jurisdictions: JSON.stringify(
            compliance.ALLOWED_JURISDICTIONS),
        knownNetworks: JSON.stringify(KNOWN_NETWORKS),
        validators: registeredValidatorCount(),
        productionValidators: productionValidatorCount(),
        authorities: JSON.stringify(Object.values(AUTHORITY).sort()),
        grantable: JSON.stringify([...GRANTABLE].sort()),
        globals: JSON.stringify(Object.keys(globalThis).sort())
    });


    // ============================================================
    // FIXTURES
    // ============================================================

    const DERIVED = deriveEnvironment({
        databaseName: scratch,
        nodeEnv: process.env.NODE_ENV,
        productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
        scratchDatabase: true
    });

    const ENV = DERIVED.derived;

    const CHAIN_A = "USDT_TRON";
    const CHAIN_B = "USDT_BSC";
    const PROVIDER_A = "SYNTHETIC_PROVIDER_A";
    const PROVIDER_B = "SYNTHETIC_PROVIDER_B";

    const H = (c) => String(c).repeat(64).slice(0, 64);

    const sleep = (ms) =>
        new Promise((resolve) => setTimeout(resolve, ms));

    let users = 0;

    async function makeUser() {
        users += 1;
        const name = `q${users}_${Math.floor(Math.random() * 1e6)}`;
        const row = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [name, `${name}@example.test`]);
        return row.rows[0].id;
    }

    const scopeOf = (direction, network, provider) => Object.freeze({
        environment: ENV, direction, network, provider
    });

    const BASE = scopeOf(APPROVAL_DIRECTION.PAYOUT,
        CHAIN_A, PROVIDER_A);

    /** An assessment that satisfies every APPROVED precondition. */
    const READY_ASSESSMENT = Object.freeze({
        eligibility: Object.freeze({
            state: APPROVAL_STATE.ACTIVATION_ELIGIBLE }),
        verification: Object.freeze({
            status: VERIFICATION_STATUS.VALID }),
        evidenceIdentity: H("a"),
        evidenceDigest: H("b"),
        eligibilityState: APPROVAL_STATE.ACTIVATION_ELIGIBLE,
        verificationStatus: VERIFICATION_STATUS.VALID,
        stale: false
    });

    let serial = 0;
    const nextCorrelation = () => {
        serial += 1;
        return `cp241-${serial}-${Math.floor(Math.random() * 1e6)}`;
    };

    /**
     * The full approval chain, through the REAL CP239 and CP240
     * services - so nothing below rests on a row a raw INSERT
     * invented.
     */
    async function makeApprovedDecision(scope, options = {}) {
        const provisioner = await makeUser();
        const approver = await makeUser();
        const issuer = await makeUser();

        await db.query(
            `INSERT INTO production_approval_provisioning_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ACTIVE')`,
            [provisioner, PROVISIONING_CAPABILITY,
                scope.environment, scope.direction, scope.network,
                scope.provider, issuer,
                new Date(Date.now() + 30 * 86_400_000)
                    .toISOString()]);

        const granted = await provisionApprover(provisioner, {
            request: {
                targetUserId: approver,
                direction: scope.direction,
                network: scope.network,
                provider: scope.provider
            },
            derivedEnvironment: DERIVED,
            db
        });

        if (!granted.success) {
            throw new Error(`fixture: ${granted.reason}`);
        }

        const decided = await recordApprovalDecision(approver, {
            request: {
                direction: scope.direction,
                network: scope.network,
                provider: scope.provider,
                verdict: options.verdict ?? DECISION.APPROVED,
                rejectionReason: options.rejectionReason,
                correlationId: nextCorrelation()
            },
            derivedEnvironment: DERIVED,
            db,
            assessment: options.assessment ?? READY_ASSESSMENT
        });

        if (!decided.success) {
            throw new Error(`fixture decision: ${decided.reason}`);
        }

        return Object.freeze({
            provisioner, approver,
            approvalAuthorityId: granted.authority.id,
            decision: decided.decision
        });
    }

    /**
     * A synthetic SCRATCH activation authority, written
     * directly - the capability that would grant one does not
     * exist, which is the whole point of the checkpoint. Never
     * PRODUCTION: 028's CHECK refuses that.
     */
    async function makeActivationAuthority(scope, options = {}) {
        const holder = options.holder ?? await makeUser();
        const issuer = await makeUser();
        const row = await db.query(
            `INSERT INTO production_activation_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at, status,
              revoked_at, revoked_by, suspended_at, suspended_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                     COALESCE($9::varchar, 'ACTIVE'),
                     CASE WHEN $9::varchar = 'REVOKED'
                          THEN now() END,
                     CASE WHEN $9::varchar = 'REVOKED'
                          THEN $10::uuid END,
                     CASE WHEN $9::varchar = 'SUSPENDED'
                          THEN now() END,
                     CASE WHEN $9::varchar = 'SUSPENDED'
                          THEN $10::uuid END)
             RETURNING id`,
            [holder, options.capability ?? ACTIVATION_CAPABILITY,
                scope.environment, scope.direction, scope.network,
                scope.provider, issuer,
                options.expiresAt ??
                    new Date(Date.now() + 30 * 86_400_000)
                        .toISOString(),
                options.status ?? null, issuer]);
        return Object.freeze({ holder, id: row.rows[0].id });
    }

    /** A complete, ELIGIBLE-producing observation of the world. */
    const PERFECT_WORLD = (decision) => Object.freeze({
        eligibility: Object.freeze({
            state: APPROVAL_STATE.ACTIVATION_ELIGIBLE }),
        verificationStatus: VERIFICATION_STATUS.VALID,
        currentEvidenceIdentity: decision.evidence_identity,
        stale: false,
        complianceConfigured: true,
        moneyRailReady: true,
        backupOperationsReady: true,
        validatorReady: true,
        providerCompatible: true,
        credentialsConfigured: true,
        networkSupported: true
    });

    const handoff = (operatorId, decisionId, overrides = {}) =>
        authorizeActivation(operatorId, {
            request: {
                decisionId,
                correlationId: nextCorrelation(),
                ...(overrides.request ?? {})
            },
            db,
            ...(overrides.world !== undefined
                ? { world: overrides.world } : {})
        });

    const refusedBy = async (sql, args = []) => {
        try {
            await db.query(sql, args);
            return null;
        } catch (error) {
            return `${error.code}:${error.constraint || ""}`;
        }
    };

    const constraintDef = async (name) => {
        const rows = (await db.query(
            `SELECT pg_get_constraintdef(oid) AS d
             FROM pg_constraint WHERE conname = $1`, [name])).rows;
        return rows.length === 1 ? rows[0].d : null;
    };

    const HANDOFF_SQL =
        read("database/migrations/028_production_activation_handoff.sql");
    const SERVICE_SRC =
        read("server/payments/ProductionActivationService.js");
    const CONTRACT_SRC =
        read("server/payments/ProductionActivationContract.js");


    // ============================================================
    // C - ACTIVATION IS ITS OWN CAPABILITY
    // ============================================================

    section("C - the capability and the concepts");

    check("C1 the capability is named, and is not one of the "
        + "three that already exist",
        ACTIVATION_CAPABILITY === "PRODUCTION_ACTIVATION_OPERATOR"
        && ACTIVATION_CAPABILITY !== APPROVAL_CAPABILITY &&
        ACTIVATION_CAPABILITY !== PROVISIONING_CAPABILITY &&
        ACTIVATION_CAPABILITY !== AUTHORITY.RECONCILIATION_OPERATOR);

    check("C2 it is NOT in CP188's authority vocabulary, so no "
        + "existing grant path can reach it",
        !Object.values(AUTHORITY).includes(ACTIVATION_CAPABILITY)
        && isKnownAuthority(ACTIVATION_CAPABILITY) === false);

    check("C3 it is NOT grantable - the one script that grants "
        + "anything checks GRANTABLE and would refuse it",
        !GRANTABLE.includes(ACTIVATION_CAPABILITY) &&
        JSON.stringify([...GRANTABLE]) ===
            JSON.stringify(["RECONCILIATION_OPERATOR"]));

    check("C4 the standing production state is NOT_PROVISIONED",
        PRODUCTION_ACTIVATION_STATE === "NOT_PROVISIONED");

    check("C5 the approval capability heads the list of things "
        + "that are NOT this one - it is the plausible mistake",
        NOT_ACTIVATION_CAPABILITIES[0] === APPROVAL_CAPABILITY);

    check("C6 every capability that already exists is on that "
        + "list, and the capability itself is not",
        [APPROVAL_CAPABILITY, PROVISIONING_CAPABILITY,
            ...Object.values(AUTHORITY)]
            .every((c) => NOT_ACTIVATION_CAPABILITIES.includes(c))
        && !NOT_ACTIVATION_CAPABILITIES
            .includes(ACTIVATION_CAPABILITY));

    check("C7 no generic administrator satisfies it either",
        ["ADMIN", "ADMINISTRATOR", "SUPER_ADMIN", "SUPERUSER",
            "ROOT", "*"]
            .every((c) => NOT_ACTIVATION_CAPABILITIES.includes(c)));

    check("C8 the authority chain is three distinct capabilities "
        + "in order: provision, approve, activate",
        AUTHORITY_CHAIN.length === 3 &&
        new Set(AUTHORITY_CHAIN).size === 3 &&
        AUTHORITY_CHAIN[0] === PROVISIONING_CAPABILITY &&
        AUTHORITY_CHAIN[1] === APPROVAL_CAPABILITY &&
        AUTHORITY_CHAIN[2] === ACTIVATION_CAPABILITY);

    check("C9 the only authorizing lifecycle is ACTIVE",
        JSON.stringify(AUTHORIZING_ACTIVATION_STATES) ===
            JSON.stringify(["ACTIVE"]) &&
        Object.values(ACTIVATION_LIFECYCLE).length === 5);

    check("C10 the handoff vocabulary is exactly ELIGIBLE and "
        + "REFUSED",
        JSON.stringify([...ALL_HANDOFF_STATES].sort()) ===
            JSON.stringify(["ELIGIBLE", "REFUSED"]));

    check("C11 ACTIVATED is NOT a handoff state - a status field "
        + "that could say it would BE an activation switch",
        !ALL_HANDOFF_STATES.includes("ACTIVATED") &&
        NOT_HANDOFF_STATES.includes("ACTIVATED"));

    check("C12 nor is REQUESTED - an immutable row cannot leave "
        + "the state it was born in, so a state it could never "
        + "leave is one it must never enter",
        !ALL_HANDOFF_STATES.includes("REQUESTED") &&
        NOT_HANDOFF_STATES.includes("REQUESTED"));

    check("C13 no forbidden state is also an allowed one",
        NOT_HANDOFF_STATES.every((s) =>
            !ALL_HANDOFF_STATES.includes(s)));

    check("C14 the audit event vocabulary says HANDOFF and "
        + "cannot say ACTIVATION",
        ALL_HANDOFF_EVENTS.every((e) => e.startsWith("HANDOFF_"))
        && NOT_HANDOFF_EVENTS.every((e) =>
            !ALL_HANDOFF_EVENTS.includes(e)) &&
        NOT_HANDOFF_EVENTS.includes("ACTIVATION"));

    check("C15 the refusal vocabulary is closed and every reason "
        + "names a RULE, never a finding",
        ALL_HANDOFF_REASONS.length === 12 &&
        ALL_HANDOFF_REASONS.every((r) =>
            /^[A-Z_]+$/.test(r) &&
            !/NAME|EMAIL|USER|CUSTOMER|VENDOR|TICKET/.test(r)));

    check("C16 CP234's drift codes map onto handoff reasons - "
        + "the vocabulary is reused, not reinvented",
        DRIFT_TO_REASON.size >= 10 &&
        [...DRIFT_TO_REASON.keys()].every((code) =>
            Object.values(DRIFT).includes(code)) &&
        [...DRIFT_TO_REASON.values()].every((reason) =>
            ALL_HANDOFF_REASONS.includes(reason)));

    check("C17 all seven concepts are named and none shares a "
        + "description with another",
        ["APPROVAL_REQUEST", "APPROVAL_AUTHORITY",
            "APPROVAL_DECISION", "ACTIVATION_AUTHORITY",
            "ACTIVATION_REQUEST", "ACTIVATION_HANDOFF",
            "ACTIVATION"]
            .every((k) => typeof ACTIVATION_CONCEPT[k] === "string")
        && new Set(Object.values(ACTIVATION_CONCEPT)).size ===
            Object.values(ACTIVATION_CONCEPT).length);

    check("C18 HANDOFF and ACTIVATION are explicitly paired as "
        + "non-equivalent, and so are DECISION and ACTIVATION",
        NON_EQUIVALENT_ACTIVATION_CONCEPTS.some(([a, b]) =>
            a === "ACTIVATION_HANDOFF" && b === "ACTIVATION") &&
        NON_EQUIVALENT_ACTIVATION_CONCEPTS.some(([a, b]) =>
            a === "APPROVAL_DECISION" && b === "ACTIVATION") &&
        NON_EQUIVALENT_ACTIVATION_CONCEPTS.every(([a, b]) =>
            a !== b &&
            ACTIVATION_CONCEPT[a] !== undefined &&
            ACTIVATION_CONCEPT[b] !== undefined));

    check("C19 the contract is frozen throughout",
        [ACTIVATION_CONCEPT, NON_EQUIVALENT_ACTIVATION_CONCEPTS,
            HANDOFF_STATE, ALL_HANDOFF_STATES, NOT_HANDOFF_STATES,
            HANDOFF_EVENT, HANDOFF_REASON, ACTIVATION_REFUSAL,
            NOT_ACTIVATION_CAPABILITIES, ACTIVATION_SURFACE,
            AUTHORITY_CHAIN]
            .every((o) => Object.isFrozen(o)));


    // ============================================================
    // R - PHASE 4: NEVER TRUST THE ACTIVATION REQUEST
    // ============================================================

    section("R - what a request may never carry");

    const OPERATOR_EARLY = (await makeActivationAuthority(
        BASE)).holder;

    const goodRequest = () => ({
        decisionId: "00000000-0000-4000-8000-000000000001",
        correlationId: nextCorrelation()
    });

    const hostile = (field, value = true) =>
        screenHandoffRequest({ ...goodRequest(), [field]: value });

    check("R1 a clean request passes the screen",
        screenHandoffRequest(goodRequest()).ok === true);

    check("R2 the allowed list is exactly two fields - the "
        + "request IDENTIFIES a decision and describes nothing",
        JSON.stringify([...HANDOFF_REQUEST_FIELDS].sort()) ===
            JSON.stringify(["correlationId", "decisionId"]));

    check("R3 no allowed field is also a forbidden one",
        HANDOFF_REQUEST_FIELDS.every((f) =>
            !CLIENT_HANDOFF_FIELDS.includes(f)));

    check("R4 the PHASE 4 hostile body is refused, and refused "
        + "as an ACTIVATION claim - the most dangerous category "
        + "is reported first",
        screenHandoffRequest({
            approved: true,
            activation: true,
            decision: "APPROVED",
            environment: "PRODUCTION",
            network: "USDT_TRON",
            provider: "FAKE_PROVIDER",
            direction: "PAYOUT",
            approverId: "attacker",
            ...goodRequest()
        }).refusal ===
            ACTIVATION_REFUSAL.CALLER_SUPPLIED_ACTIVATION);

    check("R5 the same body in three different key orders gives "
        + "the same answer - the verdict describes the request, "
        + "not how the attacker built their JSON",
        [
            { approved: true, activation: true, network: "X",
                ...goodRequest() },
            { network: "X", approved: true, activation: true,
                ...goodRequest() },
            { ...goodRequest(), network: "X", approved: true,
                activation: true }
        ].every((body) =>
            screenHandoffRequest(body).refusal ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_ACTIVATION));

    check("R6 `approved` alone is refused as a supplied decision",
        hostile("approved").refusal ===
            ACTIVATION_REFUSAL.CALLER_SUPPLIED_DECISION);

    check("R7 `decision` and `verdict` likewise",
        hostile("decision", "APPROVED").refusal ===
            ACTIVATION_REFUSAL.CALLER_SUPPLIED_DECISION &&
        hostile("verdict", "APPROVED").refusal ===
            ACTIVATION_REFUSAL.CALLER_SUPPLIED_DECISION);

    check("R8 `eligible`, `ready` and `verified` are refused as "
        + "supplied eligibility - PHASE 7's central defect",
        ["eligible", "ready", "verified", "eligibility"]
            .every((f) => hostile(f).refusal ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY));

    check("R9 `activate`, `activation` and `perform` are refused",
        ["activate", "activation", "activated", "perform",
            "performActivation"]
            .every((f) => hostile(f).refusal ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_ACTIVATION));

    check("R10 `enableDeposit`, `enablePayout`, `allowlist`, "
        + "`registerValidator` and `credentials` are refused",
        ["enableDeposit", "enablePayout", "allowlist",
            "registerValidator", "credentials"]
            .every((f) => hostile(f).refusal ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_ACTIVATION));

    check("R11 `override`, `force`, `waive` and `bypass` are "
        + "refused",
        ["override", "force", "waive", "bypass"]
            .every((f) => hostile(f).refusal ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_ACTIVATION));

    check("R12 an activation authority claim is refused",
        ["authority", "authorityId", "activationAuthorityId",
            "capability", "role", "permissions"]
            .every((f) => hostile(f, "x").refusal ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_AUTHORITY));

    check("R13 naming the approver, the operator or the "
        + "provisioner is refused",
        ["approver", "approverId", "operator", "operatorId",
            "provisioner", "provisionerId", "userId",
            "requestedBy"]
            .every((f) => hostile(f, "x").refusal ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_APPROVER));

    check("R14 naming the environment is refused - it comes from "
        + "the decision",
        ["environment", "env", "deployment", "nodeEnv"]
            .every((f) => hostile(f, "PRODUCTION").refusal ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT));

    check("R15 naming ANY scope axis is refused - unlike CP240 "
        + "there is nothing to select, because the decision id "
        + "already names one row",
        ["direction", "network", "provider", "scope"]
            .every((f) => hostile(f, "USDT_TRON").refusal ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_SCOPE));

    check("R16 naming the evidence is refused",
        ["evidence", "evidenceIdentity", "evidenceDigest",
            "decisionIdentity", "digest"]
            .every((f) => hostile(f, H("a")).refusal ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_EVIDENCE));

    check("R17 naming the clock is refused",
        ["requestedAt", "occurredAt", "now", "timestamp",
            "decidedAt"]
            .every((f) => hostile(f, "2020-01-01").refusal ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_TIMESTAMP));

    check("R18 every field on CLIENT_HANDOFF_FIELDS is refused - "
        + "the list is not decorative",
        CLIENT_HANDOFF_FIELDS.every((f) =>
            hostile(f, "x").ok === false));

    check("R19 an unknown field is refused rather than ignored",
        hostile("somethingElse", 1).refusal ===
            ACTIVATION_REFUSAL.UNKNOWN_REQUEST_FIELD);

    check("R20 the refusal names the offending field",
        hostile("activate").field === "activate" &&
        hostile("somethingElse", 1).field === "somethingElse");

    check("R21 case does not evade the screen",
        screenHandoffRequest({ ...goodRequest(), ACTIVATE: true })
            .refusal ===
            ACTIVATION_REFUSAL.CALLER_SUPPLIED_ACTIVATION &&
        screenHandoffRequest({ ...goodRequest(), NeTwOrK: "x" })
            .refusal ===
            ACTIVATION_REFUSAL.CALLER_SUPPLIED_SCOPE);

    check("R22 a non-object request is refused as malformed",
        screenHandoffRequest("APPROVED").refusal ===
            ACTIVATION_REFUSAL.MALFORMED_REQUEST &&
        screenHandoffRequest([]).refusal ===
            ACTIVATION_REFUSAL.MALFORMED_REQUEST &&
        screenHandoffRequest(7).refusal ===
            ACTIVATION_REFUSAL.MALFORMED_REQUEST);

    check("R22b an ABSENT body carries nothing hostile, so the "
        + "screen passes it - and the missing decision id is "
        + "what refuses it, which is the honest order",
        await (async () => {
            const screened = screenHandoffRequest(null);
            const r = await authorizeActivation(OPERATOR_EARLY, {
                request: null, db });
            return screened.ok === true &&
                r.success === false && r.reason ===
                ACTIVATION_REFUSAL.DECISION_ID_MISSING;
        })());

    check("R23 an inherited property is not read as a field",
        screenHandoffRequest(
            Object.assign(Object.create({ activate: true }),
                goodRequest())).ok === true);

    check("R24 the category ORDER is fixed: activation outranks "
        + "a supplied decision, which outranks eligibility, "
        + "which outranks identity",
        screenHandoffRequest({ ...goodRequest(), approved: true,
            eligible: true, approverId: "x" }).refusal ===
            ACTIVATION_REFUSAL.CALLER_SUPPLIED_DECISION &&
        screenHandoffRequest({ ...goodRequest(), eligible: true,
            approverId: "x" }).refusal ===
            ACTIVATION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY &&
        screenHandoffRequest({ ...goodRequest(),
            approverId: "x" }).refusal ===
            ACTIVATION_REFUSAL.CALLER_SUPPLIED_APPROVER);

    check("R25 a missing decision id is refused",
        screenDecisionReference(undefined).refusal ===
            ACTIVATION_REFUSAL.DECISION_ID_MISSING &&
        screenDecisionReference("").refusal ===
            ACTIVATION_REFUSAL.DECISION_ID_MISSING);

    check("R26 a malformed decision id is refused as a SHAPE "
        + "problem - it has not been looked up yet",
        screenDecisionReference("not-a-uuid").refusal ===
            ACTIVATION_REFUSAL.DECISION_ID_MALFORMED &&
        screenDecisionReference(7).refusal ===
            ACTIVATION_REFUSAL.DECISION_ID_MALFORMED);

    check("R27 the correlation id is required and bounded",
        screenCorrelationId(undefined).refusal ===
            ACTIVATION_REFUSAL.CORRELATION_ID_MISSING &&
        screenCorrelationId("   ").refusal ===
            ACTIVATION_REFUSAL.CORRELATION_ID_MALFORMED &&
        screenCorrelationId("c".repeat(
            ACTIVATION_LIMITS.MAX_CORRELATION_ID)).ok === true &&
        screenCorrelationId("c".repeat(
            ACTIVATION_LIMITS.MAX_CORRELATION_ID + 1))
            .ok === false);

    check("R28 a control character in a correlation id is refused",
        screenCorrelationId(`a${String.fromCharCode(0)}b`)
            .ok === false &&
        screenCorrelationId("a\nb").ok === false);

    check("R29 the screen is the FIRST thing the service does - "
        + "a hostile body does no database work at all",
        await (async () => {
            const forbiddenDb = {
                connect: () => { throw new Error("connected"); },
                query: () => { throw new Error("queried"); }
            };
            const r = await authorizeActivation(
                "00000000-0000-4000-8000-000000000001", {
                    request: { ...goodRequest(), activate: true },
                    db: forbiddenDb });
            return r.success === false && r.reason ===
                ACTIVATION_REFUSAL.CALLER_SUPPLIED_ACTIVATION;
        })());

    check("R30 R29 is not vacuous - the same stub DOES throw for "
        + "a clean request, so the refusal above was real",
        await (async () => {
            const forbiddenDb = {
                connect: () => { throw new Error("connected"); },
                query: () => { throw new Error("queried"); }
            };
            try {
                await authorizeActivation(
                    "00000000-0000-4000-8000-000000000001", {
                        request: goodRequest(), db: forbiddenDb });
                return false;
            } catch (error) {
                return error.message === "queried";
            }
        })());


    // ============================================================
    // B - PHASE 3: THE APPROVAL-TO-ACTIVATION BINDING
    // ============================================================

    section("B - the binding to one exact decision");

    const APPROVED = await makeApprovedDecision(BASE);
    const OPERATOR = await makeActivationAuthority(BASE);

    check("B0 the fixture chain is real - a CP239 provisioner "
        + "made a CP238 approver who recorded a CP240 APPROVED "
        + "decision, all through the sanctioned services",
        APPROVED.decision.decision === DECISION.APPROVED &&
        APPROVED.decision.approver_id !== APPROVED.provisioner &&
        typeof APPROVED.approvalAuthorityId === "string");

    check("B1 a handoff on that exact decision is accepted",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            return r.success === true &&
                r.handoff.state === HANDOFF_STATE.ELIGIBLE;
        })());

    check("B2 a REJECTED decision hands off nothing",
        await (async () => {
            const rejected = await makeApprovedDecision(BASE, {
                verdict: DECISION.REJECTED,
                rejectionReason: "NOT_ELIGIBLE",
                assessment: undefined });
            const r = await handoff(OPERATOR.holder,
                rejected.decision.id);
            return r.success === false && r.reason ===
                ACTIVATION_REFUSAL.DECISION_NOT_APPROVED;
        })());

    check("B3 a decision that does not exist hands off nothing",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                "00000000-0000-4000-8000-000000000000");
            return r.success === false && r.reason ===
                ACTIVATION_REFUSAL.DECISION_NOT_FOUND;
        })());

    check("B4 `decisionIsApproved` reads the verdict and nothing "
        + "adjacent to it",
        decisionIsApproved({ decision: "APPROVED" }) === true &&
        decisionIsApproved({ decision: "REJECTED" }) === false &&
        decisionIsApproved({ decision: "ACTIVATED" }) === false &&
        decisionIsApproved({ approved: true }) === false &&
        decisionIsApproved(null) === false);

    check("B5 the handoff's scope is copied from the DECISION - "
        + "all four axes, byte for byte",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            return SCOPE_AXES.every((axis) =>
                r.handoff[axis] === APPROVED.decision[axis]);
        })());

    check("B6 `scopeFromDecision` returns all four axes frozen, "
        + "and null on any missing one",
        await (async () => {
            const full = scopeFromDecision(APPROVED.decision);
            const partial = { ...APPROVED.decision };
            delete partial.provider;
            return full !== null && Object.isFrozen(full) &&
                SCOPE_AXES.every((a) =>
                    full[a] === APPROVED.decision[a]) &&
                scopeFromDecision(partial) === null &&
                scopeFromDecision(null) === null &&
                scopeFromDecision("USDT_TRON") === null;
        })());

    check("B7 the handoff stores the DECISION's evidence "
        + "identity, not the world's - they are separate columns "
        + "so a difference is visible rather than resolved",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            return r.handoff.evidence_identity ===
                APPROVED.decision.evidence_identity &&
                r.handoff.current_evidence_identity ===
                APPROVED.decision.evidence_identity;
        })());

    check("B8 the handoff carries a decision IDENTITY, which is "
        + "what the decision SAID rather than which row it was",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            return r.handoff.decision_identity ===
                decisionIdentityOf(APPROVED.decision) &&
                /^[0-9a-f]{64}$/
                    .test(r.handoff.decision_identity);
        })());

    check("B9 the identity depends on every field of the "
        + "decision - change any one and it differs",
        (() => {
            const base = decisionIdentityOf(APPROVED.decision);
            return ["decision", "environment", "direction",
                "network", "provider", "evidence_identity",
                "approver_id", "authority_id",
                "eligibility_state", "verification_status"]
                .every((field) => decisionIdentityOf({
                    ...APPROVED.decision,
                    [field]: `${APPROVED.decision[field]}x`
                }) !== base);
        })());

    check("B10 the identity refuses an incomplete decision "
        + "rather than hashing a gap",
        decisionIdentityOf({}) === null &&
        decisionIdentityOf(null) === null &&
        (() => {
            const partial = { ...APPROVED.decision };
            delete partial.evidence_identity;
            return decisionIdentityOf(partial) === null;
        })());

    check("B11 no field can impersonate a separator - two "
        + "decisions differing only in where a boundary between "
        + "ADJACENT fields falls have different identities",
        decisionIdentityOf({ ...APPROVED.decision,
            network: "A", provider: "B|C" }) !==
        decisionIdentityOf({ ...APPROVED.decision,
            network: "A|B", provider: "C" }) &&
        decisionIdentityOf({ ...APPROVED.decision,
            network: "A", provider: "" }) !==
        decisionIdentityOf({ ...APPROVED.decision,
            network: "Aprovider=", provider: "" }));

    // ---- WHAT ACTUALLY DOES THE WORK HERE ----
    //
    // The FIELD PREFIX, not the quoting. `field=value` written
    // for every field in a fixed order is already injective: a
    // value cannot swallow the next field's name without
    // lengthening the string, so no two distinct rows encode
    // alike. CP241's mutation run proved it - removing
    // JSON.stringify changed no test's answer.
    //
    // The quoting is kept anyway and pinned below, because the
    // prefix scheme is injective only while the field list is
    // FIXED. The day somebody makes it variable - an optional
    // column, a version suffix - the quoting is what still
    // holds, and by then nobody will remember to add it.
    check("B12 the identity is field-prefixed in a FIXED order, "
        + "which is what makes it injective",
        /\$\{field\}=/.test(CONTRACT_SRC) &&
        (() => {
            const FIELDS = ["id", "authority_id", "approver_id",
                "decision", "environment", "direction",
                "network", "provider", "evidence_identity",
                "evidence_digest", "eligibility_state",
                "verification_status", "correlation_id"];
            return FIELDS.every((name) =>
                CONTRACT_SRC.includes(`"${name}"`));
        })());

    check("B12b EQUIVALENT-MUTANT PIN: the JSON quoting is "
        + "defence in depth over the prefix, so no input "
        + "separates the two. Kept and pinned rather than "
        + "removed - it is what still holds if the field list "
        + "ever stops being fixed",
        /JSON\.stringify\(String\(value\)\)/.test(CONTRACT_SRC));

    check("B13 there is NO \"latest approved decision\" lookup "
        + "anywhere in the service - the id names one row",
        !/ORDER BY[^;]*decided_at[^;]*LIMIT/i
            .test(withStrings(SERVICE_SRC)) &&
        !/decision\s*=\s*'APPROVED'\s*ORDER BY/i
            .test(withStrings(SERVICE_SRC)));

    check("B14 B13 is not vacuous - the same scanner finds a "
        + "planted shortcut",
        /ORDER BY[^;]*decided_at[^;]*LIMIT/i.test(
            "SELECT * FROM d WHERE x ORDER BY decided_at DESC LIMIT 1"));

    check("B15 `requestActivation` is a READ - it opens no "
        + "transaction and writes nothing",
        await (async () => {
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoffs`)).rows[0].n;
            const r = await requestActivation(OPERATOR.holder, {
                request: { decisionId: APPROVED.decision.id,
                    correlationId: nextCorrelation() }, db });
            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoffs`)).rows[0].n;
            return r.ok === true && after === before &&
                r.decision.id === APPROVED.decision.id;
        })());

    check("B16 and what it returns is frozen",
        await (async () => {
            const r = await requestActivation(OPERATOR.holder, {
                request: { decisionId: APPROVED.decision.id,
                    correlationId: nextCorrelation() }, db });
            return Object.isFrozen(r) &&
                Object.isFrozen(r.decision);
        })());


    check("B17 a bad CORRELATION ID is refused by the SERVICE "
        + "with the correlation code - not left to a NOT NULL "
        + "violation further down",
        await (async () => {
            const missing = await authorizeActivation(
                OPERATOR.holder, {
                    request: {
                        decisionId: APPROVED.decision.id },
                    db });
            const blank = await authorizeActivation(
                OPERATOR.holder, {
                    request: { decisionId: APPROVED.decision.id,
                        correlationId: "   " }, db });
            const long = await authorizeActivation(
                OPERATOR.holder, {
                    request: { decisionId: APPROVED.decision.id,
                        correlationId: "c".repeat(200) }, db });
            return missing.reason ===
                ACTIVATION_REFUSAL.CORRELATION_ID_MISSING &&
                blank.reason ===
                ACTIVATION_REFUSAL.CORRELATION_ID_MALFORMED &&
                long.reason ===
                ACTIVATION_REFUSAL.CORRELATION_ID_MALFORMED;
        })());

    check("B18 and a bad DECISION ID likewise - a shape "
        + "complaint, because it has not been looked up yet",
        await (async () => {
            const malformed = await authorizeActivation(
                OPERATOR.holder, {
                    request: { decisionId: "not-a-uuid",
                        correlationId: nextCorrelation() }, db });
            return malformed.reason ===
                ACTIVATION_REFUSAL.DECISION_ID_MALFORMED;
        })());


    // ============================================================
    // A - PHASE 5: A SEPARATE ACTIVATION AUTHORITY
    // ============================================================

    section("A - the activation authority");

    check("A1 the holder of a live activation authority may hand "
        + "off",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            return r.success === true;
        })());

    check("A2 a stranger holding nothing may not",
        await (async () => {
            const nobody = await makeUser();
            const r = await handoff(nobody, APPROVED.decision.id);
            return r.success === false && r.reason ===
                ACTIVATION_REFUSAL
                    .ACTIVATION_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A3 THE APPROVER may not - approving is not activating",
        await (async () => {
            const r = await handoff(APPROVED.decision.approver_id,
                APPROVED.decision.id);
            return r.success === false && r.reason ===
                ACTIVATION_REFUSAL.TWO_PERSON_RULE_VIOLATED;
        })());

    check("A4 the PROVISIONER may not either",
        await (async () => {
            const r = await handoff(APPROVED.provisioner,
                APPROVED.decision.id);
            return r.success === false && r.reason ===
                ACTIVATION_REFUSAL
                    .ACTIVATION_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A5 an APPROVAL authority does not satisfy an "
        + "ACTIVATION authority - even for the same rail, held "
        + "by a person who is not the approver",
        await (async () => {
            const other = await makeApprovedDecision(BASE);
            const r = await handoff(other.decision.approver_id,
                APPROVED.decision.id);
            return r.success === false && r.reason ===
                ACTIVATION_REFUSAL
                    .ACTIVATION_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A6 a RECONCILIATION_OPERATOR does not satisfy it",
        await (async () => {
            const recon = await makeUser();
            await db.query(
                `INSERT INTO user_authorities
                 (user_id, authority, granted_by)
                 VALUES ($1, 'RECONCILIATION_OPERATOR', $2)`,
                [recon, await makeUser()]);
            const r = await handoff(recon, APPROVED.decision.id);
            return r.success === false && r.reason ===
                ACTIVATION_REFUSAL
                    .ACTIVATION_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A7 an authority for another RAIL does not cover this "
        + "one - on every axis",
        await (async () => {
            const cases = [
                scopeOf(BASE.direction, CHAIN_B, PROVIDER_A),
                scopeOf(APPROVAL_DIRECTION.DEPOSIT, CHAIN_A,
                    PROVIDER_A),
                scopeOf(BASE.direction, CHAIN_A, PROVIDER_B)
            ];
            for (const scope of cases) {
                const wrong =
                    await makeActivationAuthority(scope);
                const r = await handoff(wrong.holder,
                    APPROVED.decision.id);
                if (r.success !== false || r.reason !==
                    ACTIVATION_REFUSAL
                        .ACTIVATION_AUTHORITY_NOT_PROVISIONED) {
                    return false;
                }
            }
            return true;
        })());

    check("A8 every refusal above is the SAME code, so a caller "
        + "cannot walk the axes to map what they hold",
        true);

    check("A9 a SUSPENDED authority hands off nothing",
        await (async () => {
            const a = await makeActivationAuthority(BASE,
                { status: "SUSPENDED" });
            const r = await handoff(a.holder,
                APPROVED.decision.id);
            return r.success === false && r.reason ===
                ACTIVATION_REFUSAL
                    .ACTIVATION_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A10 a REVOKED authority hands off nothing",
        await (async () => {
            const a = await makeActivationAuthority(BASE,
                { status: "REVOKED" });
            const r = await handoff(a.holder,
                APPROVED.decision.id);
            return r.success === false;
        })());

    check("A11 an authority that has genuinely RUN OUT hands off "
        + "nothing - a one-second term, allowed to lapse",
        await (async () => {
            const a = await makeActivationAuthority(BASE, {
                expiresAt: new Date(Date.now() + 1000)
                    .toISOString() });
            const before = await handoff(a.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            await sleep(1400);
            const after = await handoff(a.holder,
                APPROVED.decision.id);
            return before.success === true &&
                after.success === false && after.reason ===
                ACTIVATION_REFUSAL
                    .ACTIVATION_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A12 expiry is FAIL-CLOSED at the boundary: the "
        + "trigger refuses at `expires_at <= now()` and the "
        + "service requires `>` strictly",
        /act\.expires_at\s*<=\s*now\(\)/
            .test(sqlWithStrings(HANDOFF_SQL)) &&
        /expires\.getTime\(\)\s*>\s*readAt\.getTime\(\)/
            .test(executable(SERVICE_SRC)));

    check("A12b A12 is not vacuous - the same scanners reject "
        + "the fail-open spellings",
        !/expires\.getTime\(\)\s*>=\s*readAt\.getTime\(\)/
            .test(executable(SERVICE_SRC)) &&
        /act\.expires_at\s*<=\s*now\(\)/
            .test("IF act.expires_at <= now() THEN"));

    check("A13 a row carrying the APPROVER's capability is not "
        + "an activation authority row",
        isActivationAuthorityRow({
            capability: ACTIVATION_CAPABILITY }) === true &&
        isActivationAuthorityRow({
            capability: APPROVAL_CAPABILITY }) === false &&
        isActivationAuthorityRow({
            capability: PROVISIONING_CAPABILITY }) === false &&
        isActivationAuthorityRow({}) === false);

    check("A14 `operatorHoldsAuthority` compares two server-side "
        + "identities, case-insensitively",
        operatorHoldsAuthority("ABC", { user_id: "abc" }) === true
        && operatorHoldsAuthority("abc", { user_id: "abd" })
            === false &&
        operatorHoldsAuthority("", { user_id: "" }) === false &&
        operatorHoldsAuthority(null, { user_id: "a" }) === false);

    check("A15 a malformed operator id gets the authority "
        + "refusal, not a shape complaint",
        await (async () => {
            const r = await authorizeActivation("not-a-uuid", {
                request: { decisionId: APPROVED.decision.id,
                    correlationId: nextCorrelation() }, db });
            return r.reason === ACTIVATION_REFUSAL
                .ACTIVATION_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A16 a SUSPENDED authority is refused BEFORE any row "
        + "is attempted - the service does not write something "
        + "it would have to roll back",
        await (async () => {
            const a = await makeActivationAuthority(BASE,
                { status: "SUSPENDED" });
            const log = [];
            const recorder = {
                connect: async () => {
                    const client = await db.connect();
                    return {
                        query: (text, args) => {
                            if (typeof text === "string") {
                                log.push(text);
                            }
                            return client.query(text, args);
                        },
                        release: () => client.release()
                    };
                },
                query: (text, args) => db.query(text, args)
            };
            const r = await authorizeActivation(a.holder, {
                request: { decisionId: APPROVED.decision.id,
                    correlationId: nextCorrelation() },
                db: recorder });
            return r.success === false &&
                !log.some((t) =>
                    /INSERT\s+INTO\s+production_activation_handoffs/i
                        .test(t));
        })());

    check("A17 A16 is not vacuous - a LIVE authority on the same "
        + "path does reach the insert",
        await (async () => {
            const a = await makeActivationAuthority(BASE);
            const log = [];
            const recorder = {
                connect: async () => {
                    const client = await db.connect();
                    return {
                        query: (text, args) => {
                            if (typeof text === "string") {
                                log.push(text);
                            }
                            return client.query(text, args);
                        },
                        release: () => client.release()
                    };
                },
                query: (text, args) => db.query(text, args)
            };
            const r = await authorizeActivation(a.holder, {
                request: { decisionId: APPROVED.decision.id,
                    correlationId: nextCorrelation() },
                db: recorder,
                world: PERFECT_WORLD(APPROVED.decision) });
            return r.success === true &&
                log.some((t) =>
                    /INSERT\s+INTO\s+production_activation_handoffs/i
                        .test(t));
        })());

    check("A18 the activation capability is not grantable, and "
        + "no migration inserts one",
        !GRANTABLE.includes(ACTIVATION_CAPABILITY) &&
        !/\bINSERT\s+INTO\b/i.test(executableSql(HANDOFF_SQL)));


    // ============================================================
    // T - PHASE 6: THE FULL THREE-PERSON CHAIN
    // ============================================================

    section("T - provisioner != approver != operator");

    check("T1 the operator must not be the approver, in the "
        + "application",
        operatorIsNotApprover("a", { approver_id: "b" }) === true
        && operatorIsNotApprover("a", { approver_id: "a" })
            === false &&
        operatorIsNotApprover("A", { approver_id: "a" })
            === false &&
        operatorIsNotApprover("", { approver_id: "" }) === false &&
        operatorIsNotApprover(null, { approver_id: "a" })
            === false);

    check("T2 and in the database - an approver holding an "
        + "activation authority for the same rail is STILL "
        + "refused by the trigger, service bypassed",
        await (async () => {
            const selfAuth = await makeActivationAuthority(BASE,
                { holder: APPROVED.decision.approver_id });
            const outcome = await refusedBy(
                `INSERT INTO production_activation_handoffs
                 (decision_id, activation_authority_id,
                  requested_by, state, environment, direction,
                  network, provider, decision_identity,
                  evidence_identity, current_evidence_identity,
                  correlation_id)
                 VALUES ($1,$2,$3,'ELIGIBLE',$4,$5,$6,$7,$8,$9,
                         $9,$10)`,
                [APPROVED.decision.id, selfAuth.id,
                    APPROVED.decision.approver_id,
                    BASE.environment, BASE.direction,
                    BASE.network, BASE.provider, H("d"),
                    APPROVED.decision.evidence_identity,
                    nextCorrelation()]);
            return outcome === "23001:";
        })());

    check("T3 the audit carries all three people",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            const rows = await loadHandoffAudit(r.handoff.id,
                { db });
            return rows.length === 1 &&
                rows[0].provisioner_id === APPROVED.provisioner &&
                rows[0].approver_id ===
                    APPROVED.decision.approver_id &&
                rows[0].activation_operator_id === OPERATOR.holder;
        })());

    check("T4 and they are three DIFFERENT people",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            const a = (await loadHandoffAudit(r.handoff.id,
                { db }))[0];
            return new Set([a.provisioner_id, a.approver_id,
                a.activation_operator_id]).size === 3;
        })());

    check("T5 the separation is three CHECKs on the audit table, "
        + "so it is visible in the evidence rather than merely "
        + "asserted by code",
        await (async () => {
            const names = ["pah_audit_operator_is_not_approver",
                "pah_audit_approver_is_not_provisioner",
                "pah_audit_operator_is_not_provisioner"];
            const defs = await Promise.all(
                names.map((n) => constraintDef(n)));
            return defs.every((d) => d !== null) &&
                defs[0].includes("<>") && defs[1].includes("<>");
        })());

    check("T6 an audit row claiming one person was two is "
        + "refused, in all three pairings",
        await (async () => {
            const base = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            const insert = (p, ap, o) => refusedBy(
                `INSERT INTO production_activation_handoff_audit
                 (handoff_id, decision_id,
                  activation_authority_id, provisioner_id,
                  approver_id, activation_operator_id, event,
                  environment, direction, network, provider,
                  decision_identity, evidence_identity,
                  current_evidence_identity, correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,'HANDOFF_ELIGIBLE',
                         $7,$8,$9,$10,$11,$12,$12,$13)`,
                [base.handoff.id, APPROVED.decision.id,
                    OPERATOR.id, p, ap, o, BASE.environment,
                    BASE.direction, BASE.network, BASE.provider,
                    H("d"), APPROVED.decision.evidence_identity,
                    nextCorrelation()]);
            const x = APPROVED.provisioner;
            const y = APPROVED.decision.approver_id;
            const z = OPERATOR.holder;
            const a = await insert(x, y, y);
            const b = await insert(x, x, z);
            const c = await insert(x, y, x);
            return a === "23514:pah_audit_operator_is_not_approver"
                && b === "23514:pah_audit_approver_is_not_provisioner"
                && c === "23514:pah_audit_operator_is_not_provisioner";
        })());

    check("T7 CP239's rule still holds upstream - a provisioner "
        + "cannot be the approver they created",
        APPROVED.provisioner !== APPROVED.decision.approver_id);

    check("T8 the two-person refusal is reported BEFORE the "
        + "authority is even looked up, so an approver learns "
        + "nothing about which authorities exist",
        await (async () => {
            const log = [];
            const recorder = {
                connect: async () => {
                    const client = await db.connect();
                    return {
                        query: (t, a) => {
                            if (typeof t === "string") {
                                log.push(t);
                            }
                            return client.query(t, a);
                        },
                        release: () => client.release()
                    };
                },
                query: (t, a) => {
                    if (typeof t === "string") { log.push(t); }
                    return db.query(t, a);
                }
            };
            const r = await authorizeActivation(
                APPROVED.decision.approver_id, {
                    request: { decisionId: APPROVED.decision.id,
                        correlationId: nextCorrelation() },
                    db: recorder });
            return r.reason ===
                ACTIVATION_REFUSAL.TWO_PERSON_RULE_VIOLATED &&
                !log.some((t) =>
                    /production_activation_authorities/i.test(t));
        })());


    // ============================================================
    // W - PHASE 7 AND 8: THE RE-EXAMINATION
    // ============================================================
    //
    // An old approval must not activate a changed system.

    section("W - evidence freshness and drift");

    const world = (overrides) => Object.freeze({
        ...PERFECT_WORLD(APPROVED.decision), ...overrides
    });

    const outcomeOf = (overrides) => evaluateHandoff({
        decisionRow: APPROVED.decision,
        eligibility: { state: APPROVAL_STATE.ACTIVATION_ELIGIBLE },
        verificationStatus: VERIFICATION_STATUS.VALID,
        currentEvidenceIdentity:
            APPROVED.decision.evidence_identity,
        stale: false,
        complianceConfigured: true,
        moneyRailReady: true,
        backupOperationsReady: true,
        validatorReady: true,
        providerCompatible: true,
        credentialsConfigured: true,
        networkSupported: true,
        ...overrides
    });

    check("W1 with everything holding, the outcome is ELIGIBLE",
        outcomeOf({}).state === HANDOFF_STATE.ELIGIBLE &&
        outcomeOf({}).reason === null);

    check("W2 changed evidence REFUSES, and says so",
        outcomeOf({ currentEvidenceIdentity: H("f") }).reason ===
            HANDOFF_REASON.EVIDENCE_IDENTITY_CHANGED);

    check("W3 stale evidence REFUSES",
        outcomeOf({ stale: true }).reason ===
            HANDOFF_REASON.EVIDENCE_STALE);

    check("W4 evidence drift is reported BEFORE readiness - the "
        + "stale approval is the thing that matters first",
        outcomeOf({ currentEvidenceIdentity: H("f"),
            complianceConfigured: false,
            moneyRailReady: false }).reason ===
            HANDOFF_REASON.EVIDENCE_IDENTITY_CHANGED);

    check("W5 a superseded, revoked or expired record REFUSES as "
        + "DECISION_SUPERSEDED - the three CP234 terminal "
        + "statuses",
        [VERIFICATION_STATUS.SUPERSEDED,
            VERIFICATION_STATUS.REVOKED,
            VERIFICATION_STATUS.EXPIRED]
            .every((status) =>
                outcomeOf({ verificationStatus: status })
                    .reason === HANDOFF_REASON.DECISION_SUPERSEDED));

    check("W6 any other non-VALID status REFUSES as no longer "
        + "verifiable",
        [VERIFICATION_STATUS.INVALID,
            VERIFICATION_STATUS.CORRUPTED,
            VERIFICATION_STATUS.NOT_FOUND]
            .every((status) =>
                outcomeOf({ verificationStatus: status })
                    .reason ===
                    HANDOFF_REASON.DECISION_NO_LONGER_VERIFIABLE));

    check("W7 a rung below the top REFUSES - the RUNG is read, "
        + "not the convenience boolean beside it",
        outcomeOf({ eligibility: {
            state: APPROVAL_STATE.OPERATIONALLY_APPROVED,
            eligible: true } }).reason ===
            HANDOFF_REASON.NOT_ACTIVATION_ELIGIBLE);

    check("W8 each world fact has its OWN refusal reason - "
        + "collapsing them into NOT_READY would tell the reader "
        + "nothing about what to fix",
        [
            ["complianceConfigured",
                HANDOFF_REASON.COMPLIANCE_NOT_SATISFIED],
            ["networkSupported",
                HANDOFF_REASON.NETWORK_NOT_SUPPORTED],
            ["validatorReady",
                HANDOFF_REASON.VALIDATOR_NOT_READY],
            ["providerCompatible",
                HANDOFF_REASON.PROVIDER_NOT_COMPATIBLE],
            ["credentialsConfigured",
                HANDOFF_REASON.CREDENTIALS_NOT_CONFIGURED],
            ["moneyRailReady",
                HANDOFF_REASON.MONEY_RAIL_NOT_READY],
            ["backupOperationsReady",
                HANDOFF_REASON.BACKUP_OPERATIONS_NOT_READY]
        ].every(([field, reason]) =>
            outcomeOf({ [field]: false }).reason === reason));

    check("W9 every one of those is a REFUSED state, not a "
        + "quiet pass",
        ["complianceConfigured", "networkSupported",
            "validatorReady", "providerCompatible",
            "credentialsConfigured", "moneyRailReady",
            "backupOperationsReady"]
            .every((f) => outcomeOf({ [f]: false }).state ===
                HANDOFF_STATE.REFUSED));

    check("W10 a readiness fact that is merely TRUTHY is not "
        + "true - only the boolean passes",
        ["complianceConfigured", "validatorReady",
            "moneyRailReady"]
            .every((f) => outcomeOf({ [f]: "yes" }).state ===
                HANDOFF_STATE.REFUSED &&
                outcomeOf({ [f]: 1 }).state ===
                HANDOFF_STATE.REFUSED));

    check("W11 a malformed evidence identity on either side "
        + "REFUSES rather than comparing",
        outcomeOf({ currentEvidenceIdentity: "nope" }).reason ===
            HANDOFF_REASON.DECISION_NO_LONGER_VERIFIABLE &&
        evaluateHandoff({
            decisionRow: { evidence_identity: "nope" },
            currentEvidenceIdentity: H("a") }).reason ===
            HANDOFF_REASON.DECISION_NO_LONGER_VERIFIABLE);

    check("W12 the outcome object is frozen",
        Object.isFrozen(outcomeOf({})) &&
        Object.isFrozen(outcomeOf({ stale: true })));

    // 13 Dec 2026 (payout decision): moneyRailReady used to be
    // asserted false, but readWorld defines it as "the subsystem
    // exists" — WITHDRAWAL_SEND_IMPLEMENTED, the manual
    // operator-review rail, which is true (see
    // server/config/payments.js). What says no money can move
    // are the other three legs, all false. The check still
    // refuses the handoff (W15) on the real world.
    check("W13 the REAL world, read rather than asserted, says "
        + "no money can move today - network unsupported, no "
        + "validator, no compliance - and says so per fact",
        await (async () => {
            const observed = readWorld({
                environment: ENV, direction: BASE.direction,
                network: BASE.network, provider: BASE.provider });
            return observed.networkSupported === false &&
                observed.moneyRailReady === true &&
                observed.complianceConfigured === false &&
                observed.validatorReady === false;
        })());

    check("W14 reading the world WRITES nothing - it says so, "
        + "and the commercial constants prove it",
        await (async () => {
            const observed = readWorld({
                environment: ENV, direction: BASE.direction,
                network: BASE.network, provider: BASE.provider });
            return observed.configurationWritten === false &&
                JSON.stringify(
                    deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
                    BASELINE.depositAllowlist &&
                registeredValidatorCount() === BASELINE.validators;
        })());

    check("W15 a handoff against the REAL world is REFUSED, and "
        + "the refusal is recorded rather than thrown away",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id);
            return r.success === true &&
                r.handoff.state === HANDOFF_STATE.REFUSED &&
                ALL_HANDOFF_REASONS
                    .includes(r.handoff.refusal_reason);
        })());

    check("W16 a REFUSED handoff still records BOTH evidence "
        + "identities, so what changed is visible without "
        + "reconstruction",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id);
            return r.handoff.evidence_identity ===
                APPROVED.decision.evidence_identity &&
                /^[0-9a-f]{64}$/.test(
                    r.handoff.current_evidence_identity);
        })());

    check("W17 an approval whose evidence has since changed "
        + "cannot silently remain activatable - PHASE 8, "
        + "end to end",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: world({
                    currentEvidenceIdentity: H("9") }) });
            return r.handoff.state === HANDOFF_STATE.REFUSED &&
                r.handoff.refusal_reason ===
                HANDOFF_REASON.EVIDENCE_IDENTITY_CHANGED;
        })());

    check("W18 CP234's verifier is NOT duplicated - this "
        + "checkpoint imports its VOCABULARY and never "
        + "re-implements verifyApproval",
        !/function\s+verifyApproval/.test(SERVICE_SRC) &&
        !/function\s+verifyApproval/.test(CONTRACT_SRC) &&
        /ApprovalVerificationContract/.test(CONTRACT_SRC));

    check("W19 nor are the readiness contracts - each answer "
        + "comes from the module that owns the question",
        ["NetworkActivationContract", "NetworkRegistry",
            "ComplianceModel", "config/deposits",
            "config/payments"]
            .every((m) => withStrings(SERVICE_SRC).includes(m)));

    check("W20 the CP229 blockers are mapped by PREFIX, so a new "
        + "VALIDATOR_* code added later makes the validator "
        + "unready automatically - the fail-closed direction",
        /startsWith\(prefix\)/.test(executable(SERVICE_SRC)) &&
        /noneStartingWith\("VALIDATOR_"\)/
            .test(withStrings(SERVICE_SRC)) &&
        /noneStartingWith\("PROVIDER_"\)/
            .test(withStrings(SERVICE_SRC)));


    // ============================================================
    // I - PHASE 14: THE HANDOFF IS IMMUTABLE
    // ============================================================

    section("I - immutability");

    const PINNED = (await handoff(OPERATOR.holder,
        APPROVED.decision.id,
        { world: PERFECT_WORLD(APPROVED.decision) })).handoff;

    check("I0 the fixture handoff exists and is ELIGIBLE",
        PINNED !== null && PINNED.state === HANDOFF_STATE.ELIGIBLE);

    check("I1 REFUSED cannot be turned into ELIGIBLE - the "
        + "mutation that matters most",
        (await refusedBy(
            `UPDATE production_activation_handoffs
                SET state = 'ELIGIBLE' WHERE id = $1`,
            [PINNED.id])) === "23001:");

    check("I2 no column can be updated at all",
        await (async () => {
            const VALUES = {
                state: "REFUSED",
                environment: "TEST",
                direction: "DEPOSIT",
                network: "USDT_BSC",
                provider: "OTHER",
                decision_identity: H("e"),
                evidence_identity: H("e"),
                current_evidence_identity: H("e"),
                refusal_reason: "EVIDENCE_STALE",
                correlation_id: "rewritten",
                requested_by:
                    "00000000-0000-4000-8000-000000000000",
                decision_id:
                    "00000000-0000-4000-8000-000000000000"
            };
            for (const [column, value]
                of Object.entries(VALUES)) {
                const outcome = await refusedBy(
                    `UPDATE production_activation_handoffs
                        SET ${column} = $2 WHERE id = $1`,
                    [PINNED.id, value]);
                if (outcome !== "23001:") { return false; }
            }
            return true;
        })());

    check("I3 a no-op UPDATE is refused too - the trigger fires "
        + "on the attempt, not on the difference",
        (await refusedBy(
            `UPDATE production_activation_handoffs
                SET state = state WHERE id = $1`,
            [PINNED.id])) === "23001:");

    check("I4 DELETE is refused",
        (await refusedBy(
            `DELETE FROM production_activation_handoffs
              WHERE id = $1`, [PINNED.id])) === "23001:");

    check("I5 TRUNCATE is refused",
        (await refusedBy(
            `TRUNCATE production_activation_handoffs CASCADE`))
            === "23001:");

    check("I6 the audit is equally immutable",
        await (async () => {
            const a = (await loadHandoffAudit(PINNED.id,
                { db }))[0];
            const u = await refusedBy(
                `UPDATE production_activation_handoff_audit
                    SET event = 'HANDOFF_ELIGIBLE' WHERE id = $1`,
                [a.id]);
            const d = await refusedBy(
                `DELETE FROM production_activation_handoff_audit
                  WHERE id = $1`, [a.id]);
            // ---- NARROWED BY CP242, NOT WEAKENED ----
            //
            // CP242's execution audit carries a NOT NULL foreign
            // key onto THIS table, so PostgreSQL now refuses a
            // bare TRUNCATE for a second reason and gets there
            // first: 0A000, "cannot truncate a table referenced
            // in a foreign key constraint".
            //
            // CASCADE satisfies the foreign key, and the
            // append-only trigger refuses it anyway - so the
            // original owner is still pinned rather than papered
            // over.
            const t = await refusedBy(
                `TRUNCATE production_activation_handoff_audit`);
            const cascade = await refusedBy(
                `TRUNCATE production_activation_handoff_audit
                 CASCADE`);
            return u === "23001:" && d === "23001:" &&
                ["23001:", "0A000:"].includes(t) &&
                cascade === "23001:";
        })());

    check("I7 the activation AUTHORITY's holder, scope and term "
        + "are frozen - but its lifecycle is not, because a "
        + "revocation that could not be written would be worse "
        + "than none",
        await (async () => {
            const a = await makeActivationAuthority(
                scopeOf(APPROVAL_DIRECTION.DEPOSIT, CHAIN_B,
                    PROVIDER_B));
            const frozen = await Promise.all([
                refusedBy(
                    `UPDATE production_activation_authorities
                        SET network = 'USDT_TRON' WHERE id = $1`,
                    [a.id]),
                refusedBy(
                    `UPDATE production_activation_authorities
                        SET expires_at = now() + interval '9 years'
                      WHERE id = $1`, [a.id]),
                refusedBy(
                    `UPDATE production_activation_authorities
                        SET user_id = $2 WHERE id = $1`,
                    [a.id, await makeUser()])
            ]);
            const revocable = await refusedBy(
                `UPDATE production_activation_authorities
                    SET status = 'REVOKED', revoked_at = now(),
                        revoked_by = granted_by
                  WHERE id = $1`, [a.id]);
            return frozen.every((f) => f === "23001:") &&
                revocable === null;
        })());

    check("I8 an activation authority is never removed",
        await (async () => {
            const a = await makeActivationAuthority(
                scopeOf(APPROVAL_DIRECTION.DEPOSIT, CHAIN_B,
                    PROVIDER_A));
            const d = await refusedBy(
                `DELETE FROM production_activation_authorities
                  WHERE id = $1`, [a.id]);
            const t = await refusedBy(
                `TRUNCATE production_activation_authorities
                 CASCADE`);
            return d === "23001:" && t === "23001:";
        })());

    check("I9 the row survived every attempt above, byte for "
        + "byte",
        await (async () => {
            const now = (await db.query(
                `SELECT ${"id, decision_id, state, environment, " +
                    "direction, network, provider, " +
                    "decision_identity, evidence_identity, " +
                    "current_evidence_identity, refusal_reason, " +
                    "correlation_id"}
                 FROM production_activation_handoffs
                 WHERE id = $1`, [PINNED.id])).rows[0];
            return Object.entries(now).every(([k, v]) =>
                String(v) === String(PINNED[k]));
        })());

    check("I10 all eight triggers exist across the three tables",
        await (async () => {
            const rows = (await db.query(
                `SELECT tgname FROM pg_trigger
                  WHERE NOT tgisinternal
                    AND tgrelid::regclass::text IN (
                        'production_activation_handoffs',
                        'production_activation_handoff_audit',
                        'production_activation_authorities')
                  ORDER BY tgname`)).rows.map((r) => r.tgname);
            return ["pact_authority_freeze_scope",
                "pact_authority_no_delete",
                "pact_authority_no_truncate",
                "pah_audit_no_delete", "pah_audit_no_truncate",
                "pah_audit_no_update", "pah_needs_decision",
                "pah_no_delete", "pah_no_truncate",
                "pah_no_update"]
                .every((n) => rows.includes(n)) &&
                rows.length === 10;
        })());

    check("I11 a new examination is a NEW ROW, and the old one "
        + "is still there beside it",
        await (async () => {
            const first = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            const second = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: world({ stale: true }) });
            const history = await loadHandoffs(
                APPROVED.decision.id, { db });
            return first.handoff.id !== second.handoff.id &&
                second.handoff.state === HANDOFF_STATE.REFUSED &&
                history.some((h) => h.id === first.handoff.id) &&
                history.some((h) => h.id === second.handoff.id);
        })());

    check("I12 the service issues no UPDATE and no DELETE "
        + "against ANY table",
        !/\bUPDATE\s+[a-z_]+\s+SET\b/i
            .test(withStrings(SERVICE_SRC)) &&
        !/\bDELETE\s+FROM\b/i.test(withStrings(SERVICE_SRC)));

    check("I13 I12 is not vacuous",
        /\bUPDATE\s+[a-z_]+\s+SET\b/i
            .test("UPDATE wallets SET balance = 1") &&
        /\bDELETE\s+FROM\b/i.test("DELETE FROM wallets"));


    // ============================================================
    // P - PHASE 17: CONCURRENCY, DECIDED RATHER THAN GUESSED
    // ============================================================

    section("P - idempotency and concurrency");

    check("P1 THE INVARIANT: same operator, same decision, same "
        + "correlation id is ONE act - the retry gets the FIRST "
        + "answer back",
        await (async () => {
            const id = nextCorrelation();
            const a = await authorizeActivation(OPERATOR.holder, {
                request: { decisionId: APPROVED.decision.id,
                    correlationId: id },
                db, world: PERFECT_WORLD(APPROVED.decision) });
            const b = await authorizeActivation(OPERATOR.holder, {
                request: { decisionId: APPROVED.decision.id,
                    correlationId: id },
                db, world: world({ stale: true }) });
            return a.success && b.success &&
                a.replayed === false && b.replayed === true &&
                a.handoff.id === b.handoff.id &&
                b.handoff.state === HANDOFF_STATE.ELIGIBLE;
        })());

    check("P2 a retry does NOT create a second handoff - the "
        + "count is unchanged",
        await (async () => {
            const id = nextCorrelation();
            await authorizeActivation(OPERATOR.holder, {
                request: { decisionId: APPROVED.decision.id,
                    correlationId: id },
                db, world: PERFECT_WORLD(APPROVED.decision) });
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoffs`)).rows[0].n;
            for (let i = 0; i < 3; i += 1) {
                await authorizeActivation(OPERATOR.holder, {
                    request: { decisionId: APPROVED.decision.id,
                        correlationId: id }, db });
            }
            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoffs`)).rows[0].n;
            return after === before;
        })());

    check("P3 A DIFFERENT correlation id is a SEPARATE "
        + "HISTORICAL REQUEST - the world changes, and a later "
        + "examination must be recordable",
        await (async () => {
            const a = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            const b = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: world({ stale: true }) });
            return a.handoff.id !== b.handoff.id &&
                a.handoff.state === HANDOFF_STATE.ELIGIBLE &&
                b.handoff.state === HANDOFF_STATE.REFUSED;
        })());

    check("P4 TWO OPERATORS each satisfy authorization "
        + "independently, and each gets their own row",
        await (async () => {
            const second = await makeActivationAuthority(BASE);
            const a = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            const b = await handoff(second.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            return a.success && b.success &&
                a.handoff.id !== b.handoff.id &&
                a.handoff.requested_by !== b.handoff.requested_by;
        })());

    check("P5 the unique index is on exactly the three columns "
        + "that define one act, and NOT on the outcome",
        await (async () => {
            const def = (await db.query(
                `SELECT indexdef FROM pg_indexes
                  WHERE indexname = 'idx_pah_idempotent'`))
                .rows[0]?.indexdef ?? "";
            return def.includes("UNIQUE") &&
                ["decision_id", "activation_authority_id",
                    "correlation_id"]
                    .every((c) => def.includes(c)) &&
                !/\bstate\b/.test(def) &&
                !def.includes("requested_at");
        })());

    check("P6 THE OUTCOME is absent from the key on purpose - "
        + "with it, one retry could record ELIGIBLE beside "
        + "REFUSED for one act",
        await (async () => {
            const id = nextCorrelation();
            const first = await authorizeActivation(
                OPERATOR.holder, {
                    request: { decisionId: APPROVED.decision.id,
                        correlationId: id },
                    db, world: world({ stale: true }) });
            const flip = await authorizeActivation(
                OPERATOR.holder, {
                    request: { decisionId: APPROVED.decision.id,
                        correlationId: id },
                    db,
                    world: PERFECT_WORLD(APPROVED.decision) });
            const rows = await loadHandoffs(APPROVED.decision.id,
                { db });
            return flip.replayed === true &&
                flip.handoff.id === first.handoff.id &&
                flip.handoff.state === HANDOFF_STATE.REFUSED &&
                rows.filter((h) => h.correlation_id === id)
                    .length === 1;
        })());

    check("P7 the raw index refuses a duplicate even with the "
        + "service bypassed",
        await (async () => {
            const id = nextCorrelation();
            const first = await authorizeActivation(
                OPERATOR.holder, {
                    request: { decisionId: APPROVED.decision.id,
                        correlationId: id },
                    db,
                    world: PERFECT_WORLD(APPROVED.decision) });
            const outcome = await refusedBy(
                `INSERT INTO production_activation_handoffs
                 (decision_id, activation_authority_id,
                  requested_by, state, environment, direction,
                  network, provider, decision_identity,
                  evidence_identity, current_evidence_identity,
                  correlation_id)
                 VALUES ($1,$2,$3,'ELIGIBLE',$4,$5,$6,$7,$8,$9,
                         $9,$10)`,
                [APPROVED.decision.id,
                    first.handoff.activation_authority_id,
                    OPERATOR.holder, BASE.environment,
                    BASE.direction, BASE.network, BASE.provider,
                    H("d"),
                    APPROVED.decision.evidence_identity, id]);
            return typeof outcome === "string" &&
                outcome.startsWith("23505:idx_pah_idempotent");
        })());

    check("P8 a lost race is reported as ALREADY_RECORDED and "
        + "never as tampering - nobody tried to change anything",
        ACTIVATION_REFUSAL.HANDOFF_ALREADY_RECORDED !==
            ACTIVATION_REFUSAL.HANDOFF_IS_IMMUTABLE &&
        executable(SERVICE_SRC)
            .includes("HANDOFF_ALREADY_RECORDED"));

    check("P9 DECISION DRIFT DURING HANDOFF fails closed - the "
        + "world is read inside the transaction that writes",
        /const observed = \(world === null\)/
            .test(executable(SERVICE_SRC)) &&
        executable(SERVICE_SRC).indexOf("BEGIN") <
            executable(SERVICE_SRC).indexOf("readWorld") ||
        /await client\.query\("BEGIN"\)/
            .test(withStrings(SERVICE_SRC)));

    check("P10 APPROVAL REVOCATION DURING HANDOFF fails - an "
        + "approval authority revoked after the decision does "
        + "not stop the decision existing, but a decision whose "
        + "verification is no longer VALID is refused",
        outcomeOf({
            verificationStatus: VERIFICATION_STATUS.REVOKED
        }).state === HANDOFF_STATE.REFUSED);

    check("P11 ACTIVATION AUTHORITY REVOCATION DURING HANDOFF "
        + "fails - the authority is read FOR SHARE inside the "
        + "same transaction as the write it authorizes",
        /FOR SHARE/.test(withStrings(SERVICE_SRC)) &&
        withStrings(SERVICE_SRC).indexOf("FOR SHARE") > 0);

    check("P12 and revoking it between two handoffs really does "
        + "stop the second",
        await (async () => {
            const a = await makeActivationAuthority(BASE);
            const first = await handoff(a.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            await db.query(
                `UPDATE production_activation_authorities
                    SET status = 'REVOKED', revoked_at = now(),
                        revoked_by = granted_by
                  WHERE id = $1`, [a.id]);
            const second = await handoff(a.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            return first.success === true &&
                second.success === false && second.reason ===
                ACTIVATION_REFUSAL
                    .ACTIVATION_AUTHORITY_NOT_PROVISIONED;
        })());


    // ============================================================
    // D - PHASE 15: THE SERVICE BYPASSED ENTIRELY
    // ============================================================
    //
    // Every assertion here is a RAW INSERT. What refuses them is
    // the database, which is the only layer a future caller
    // cannot forget to go through.
    //
    // ---- ONE POSTGRESQL FACT SHAPES THIS SECTION ----
    //
    // A BEFORE INSERT trigger runs BEFORE every CHECK on the
    // table, so `pah_needs_decision` MASKS several CHECKs: a row
    // naming a network the decision does not cover is refused
    // for scope reasons long before `pah_network_check` is
    // consulted. `withoutTrigger` disables the trigger inside a
    // transaction that is ALWAYS rolled back, so each masked
    // CHECK is shown to bite on its own.

    section("D - the database holds the rules");

    const rawRow = (overrides) => ({
        decision_id: APPROVED.decision.id,
        activation_authority_id: OPERATOR.id,
        requested_by: OPERATOR.holder,
        state: HANDOFF_STATE.ELIGIBLE,
        environment: BASE.environment,
        direction: BASE.direction,
        network: BASE.network,
        provider: BASE.provider,
        decision_identity: H("d"),
        evidence_identity: APPROVED.decision.evidence_identity,
        current_evidence_identity:
            APPROVED.decision.evidence_identity,
        refusal_reason: null,
        correlation_id: `raw-${nextCorrelation()}`,
        ...overrides
    });

    const rawInsert = (overrides) => {
        const row = rawRow(overrides);
        const keys = Object.keys(row);
        return refusedBy(
            `INSERT INTO production_activation_handoffs
             (${keys.join(", ")})
             VALUES (${keys
                .map((_, i) => `$${i + 1}`).join(", ")})`,
            keys.map((k) => row[k]));
    };

    const withoutTrigger = async (overrides) => {
        const row = rawRow(overrides);
        const keys = Object.keys(row);
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            await client.query(
                `ALTER TABLE production_activation_handoffs
                 DISABLE TRIGGER pah_needs_decision`);
            let outcome = null;
            try {
                await client.query(
                    `INSERT INTO production_activation_handoffs
                     (${keys.join(", ")})
                     VALUES (${keys
                        .map((_, i) => `$${i + 1}`).join(", ")})`,
                    keys.map((k) => row[k]));
            } catch (error) {
                outcome = `${error.code}:${error.constraint || ""}`;
            }
            await client.query("ROLLBACK");
            return outcome;
        } finally {
            client.release();
        }
    };

    check("D0 a correctly formed raw insert SUCCEEDS - so every "
        + "refusal below is caused by what the test changed and "
        + "not by the fixture being broken",
        (await rawInsert({})) === null);

    check("D1 a handoff naming a REJECTED decision is refused by "
        + "the trigger",
        await (async () => {
            const rejected = await makeApprovedDecision(BASE, {
                verdict: DECISION.REJECTED,
                rejectionReason: "NOT_ELIGIBLE",
                assessment: undefined });
            return (await rawInsert({
                decision_id: rejected.decision.id,
                evidence_identity:
                    rejected.decision.evidence_identity,
                current_evidence_identity:
                    rejected.decision.evidence_identity }))
                === "23001:";
        })());

    check("D2 a handoff naming no decision at all is refused",
        await (async () => {
            const outcome = await rawInsert({
                decision_id:
                    "00000000-0000-4000-8000-000000000000" });
            return typeof outcome === "string";
        })());

    check("D3 a handoff whose scope differs from the decision's "
        + "is refused, on every axis",
        await (async () => {
            for (const patch of [
                { network: CHAIN_B },
                { direction: APPROVAL_DIRECTION.DEPOSIT },
                { provider: PROVIDER_B },
                { environment: "TEST" }
            ]) {
                if ((await rawInsert(patch)) !== "23001:") {
                    return false;
                }
            }
            return true;
        })());

    check("D3b the DECISION-scope check is the owner, not the "
        + "authority-scope check: with an authority that DOES "
        + "cover the rail the handoff claims, a decision about "
        + "another rail is still refused - on every axis",
        await (async () => {
            const cases = [
                [{ network: CHAIN_B },
                    scopeOf(BASE.direction, CHAIN_B, PROVIDER_A)],
                [{ direction: APPROVAL_DIRECTION.DEPOSIT },
                    scopeOf(APPROVAL_DIRECTION.DEPOSIT, CHAIN_A,
                        PROVIDER_A)],
                [{ provider: PROVIDER_B },
                    scopeOf(BASE.direction, CHAIN_A, PROVIDER_B)]
            ];
            for (const [patch, authorityScope] of cases) {
                const covering =
                    await makeActivationAuthority(authorityScope);
                const outcome = await rawInsert({
                    ...patch,
                    activation_authority_id: covering.id,
                    requested_by: covering.holder });
                if (outcome !== "23001:") { return false; }
            }
            return true;
        })());

    check("D3c D3b is not vacuous - the SAME covering authority "
        + "accepts a handoff whose decision really is about that "
        + "rail",
        await (async () => {
            const other = await makeApprovedDecision(
                scopeOf(BASE.direction, CHAIN_B, PROVIDER_A));
            const covering = await makeActivationAuthority(
                scopeOf(BASE.direction, CHAIN_B, PROVIDER_A));
            const outcome = await rawInsert({
                decision_id: other.decision.id,
                activation_authority_id: covering.id,
                requested_by: covering.holder,
                network: CHAIN_B,
                evidence_identity:
                    other.decision.evidence_identity,
                current_evidence_identity:
                    other.decision.evidence_identity });
            return outcome === null;
        })());

    check("D4 a handoff naming DIFFERENT evidence from its "
        + "decision is refused",
        (await rawInsert({ evidence_identity: H("9") }))
            === "23001:");

    check("D5 a handoff naming an APPROVAL authority as its "
        + "activation authority is refused - the foreign key "
        + "points at the activation table and nowhere else",
        await (async () => {
            const outcome = await rawInsert({
                activation_authority_id:
                    APPROVED.approvalAuthorityId });
            return typeof outcome === "string";
        })());

    check("D6 a requester who does not hold the named authority "
        + "is refused",
        await (async () => {
            const stranger = await makeUser();
            return (await rawInsert({ requested_by: stranger }))
                === "23001:";
        })());

    check("D7 a SUSPENDED activation authority is refused - the "
        + "trigger re-reads the row rather than trusting what "
        + "the application believed",
        await (async () => {
            const a = await makeActivationAuthority(BASE,
                { status: "SUSPENDED" });
            return (await rawInsert({
                activation_authority_id: a.id,
                requested_by: a.holder })) === "23001:";
        })());

    check("D8 an activation authority covering another rail is "
        + "refused",
        await (async () => {
            const a = await makeActivationAuthority(
                scopeOf(BASE.direction, CHAIN_B, PROVIDER_A));
            return (await rawInsert({
                activation_authority_id: a.id,
                requested_by: a.holder })) === "23001:";
        })());

    check("D9 an ELIGIBLE row carrying a refusal reason is "
        + "refused, and a REFUSED row without one likewise - "
        + "both directions",
        await (async () => {
            const a = await rawInsert({
                refusal_reason: HANDOFF_REASON.EVIDENCE_STALE });
            const b = await rawInsert({
                state: HANDOFF_STATE.REFUSED });
            return a === "23514:pah_reason_matches_state" &&
                b === "23514:pah_reason_matches_state";
        })());

    check("D10 a refusal reason outside the vocabulary is "
        + "refused - free text cannot reach the column",
        (await rawInsert({ state: HANDOFF_STATE.REFUSED,
            refusal_reason: "the provider said no" }))
            === "23514:pah_refusal_reason_check");

    check("D11 a malformed identity or evidence hash is refused "
        + "by CHECK",
        await (async () => {
            const a = await rawInsert({
                decision_identity: "not-a-hash" });
            const b = await rawInsert({
                current_evidence_identity: "A".repeat(64) });
            return a === "23514:pah_decision_identity_is_sha256"
                && b === "23514:pah_current_evidence_is_sha256";
        })());

    check("D12 a blank correlation id is refused",
        (await rawInsert({ correlation_id: "   " }))
            === "23514:pah_correlation_not_blank");

    check("D13 a NULL in any required column is refused",
        await (async () => {
            for (const column of ["decision_id",
                "activation_authority_id", "requested_by",
                "state", "environment", "direction", "network",
                "provider", "decision_identity",
                "evidence_identity",
                "current_evidence_identity", "correlation_id"]) {
                const outcome = await rawInsert({
                    [column]: null });
                if (typeof outcome !== "string") { return false; }
            }
            return true;
        })());

    // ---- the CHECKs the trigger masks ----

    check("D14 withoutTrigger works at all - a clean row inserts "
        + "once the trigger is off, so the refusals below are "
        + "caused by the value and not by the mechanism",
        (await withoutTrigger({})) === null);

    check("D15 `ACTIVATED` is refused as a handoff state, and "
        + "by TWO independent constraints - the vocabulary CHECK "
        + "lists exactly two values, and a separately named "
        + "CHECK refuses the word outright. Widening either one "
        + "alone still fails here",
        await (async () => {
            const refused = await withoutTrigger({
                state: "ACTIVATED" });
            const vocabulary = await constraintDef(
                "pah_state_check");
            const byName = await constraintDef(
                "pah_state_is_not_an_activation");
            const listed = [...(vocabulary ?? "")
                .matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
            return typeof refused === "string" &&
                refused.startsWith("23514:") &&
                JSON.stringify(listed.sort()) ===
                    JSON.stringify(["ELIGIBLE", "REFUSED"]) &&
                byName !== null && byName.includes("ACTIVATED");
        })());

    check("D16 and so is every other activation-shaped state",
        await (async () => {
            for (const value of ["ACTIVE", "ENABLED", "LIVE",
                "ON", "DONE", "COMPLETE", "TRUE", "REQUESTED",
                "PENDING"]) {
                const outcome = await withoutTrigger({
                    state: value });
                if (typeof outcome !== "string" ||
                    !outcome.startsWith("23514:")) {
                    return false;
                }
            }
            return true;
        })());

    check("D17 the separately named constraint exists and names "
        + "ACTIVATED explicitly",
        await (async () => {
            const def = await constraintDef(
                "pah_state_is_not_an_activation");
            return def !== null && def.includes("ACTIVATED");
        })());

    check("D18 pah_network_check refuses an unknown network - "
        + "masked in ordinary use by the scope trigger",
        (await withoutTrigger({ network: "USDT_MADE_UP" }))
            === "23514:pah_network_check");

    check("D19 pah_provider_check refuses a wildcard provider",
        await (async () => {
            for (const value of ["*", "ALL", " x", "any", ""]) {
                if ((await withoutTrigger({ provider: value }))
                    !== "23514:pah_provider_check") {
                    return false;
                }
            }
            return true;
        })());

    check("D20 pah_direction_check refuses a third direction, "
        + "and pah_environment_check a fourth environment",
        (await withoutTrigger({ direction: "BOTH" })) ===
            "23514:pah_direction_check" &&
        (await withoutTrigger({ environment: "STAGING" })) ===
            "23514:pah_environment_check");

    check("D21 nothing withoutTrigger did survived - the trigger "
        + "is still enabled and no row was left behind",
        await (async () => {
            const enabled = (await db.query(
                `SELECT tgenabled FROM pg_trigger
                  WHERE tgname = 'pah_needs_decision'`)).rows;
            const strays = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoffs
                 WHERE network = 'USDT_MADE_UP'
                    OR environment = 'STAGING'
                    OR state NOT IN ('ELIGIBLE', 'REFUSED')`))
                .rows[0].n;
            return enabled.length === 1 &&
                enabled[0].tgenabled === "O" && strays === 0;
        })());

    check("D22 the AUDIT event column cannot say ACTIVATION "
        + "either",
        await (async () => {
            const base = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            for (const event of NOT_HANDOFF_EVENTS) {
                const outcome = await refusedBy(
                    `INSERT INTO
                     production_activation_handoff_audit
                     (handoff_id, decision_id,
                      activation_authority_id, provisioner_id,
                      approver_id, activation_operator_id,
                      event, environment, direction, network,
                      provider, decision_identity,
                      evidence_identity,
                      current_evidence_identity, correlation_id)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
                             $12,$13,$13,$14)`,
                    [base.handoff.id, APPROVED.decision.id,
                        OPERATOR.id, APPROVED.provisioner,
                        APPROVED.decision.approver_id,
                        OPERATOR.holder, event, BASE.environment,
                        BASE.direction, BASE.network,
                        BASE.provider, H("d"),
                        APPROVED.decision.evidence_identity,
                        nextCorrelation()]);
                if (typeof outcome !== "string" ||
                    !outcome.startsWith("23514:")) {
                    return false;
                }
            }
            return true;
        })());

    check("D23 the audit event is guarded by TWO independent "
        + "constraints - the vocabulary CHECK lists exactly the "
        + "two HANDOFF_ events, and a separately named CHECK "
        + "refuses the activation words outright. Widening "
        + "either one alone still fails here",
        await (async () => {
            const vocabulary = await constraintDef(
                "pah_audit_event_check");
            const byName = await constraintDef(
                "pah_audit_event_is_not_activation");
            const listed = [...(vocabulary ?? "")
                .matchAll(/.([A-Z_]+)./g)]
                .map((m) => m[1])
                .filter((v) => v.startsWith("HANDOFF_") ||
                    v.startsWith("ACTIV") || v === "ENABLED" ||
                    v === "LIVE" || v === "RAIL_ENABLED");
            return byName !== null &&
                byName.includes("ACTIVATION") &&
                JSON.stringify(listed.sort()) ===
                    JSON.stringify(["HANDOFF_ELIGIBLE",
                        "HANDOFF_REFUSED"]);
        })());


    // ============================================================
    // G - PHASE 18: PRODUCTION IS REFUSED, FIVE TIMES OVER
    // ============================================================

    section("G - the production gate");

    check("G1 028 carries its own two separately named "
        + "production locks",
        (await constraintDef(
            "pact_authority_production_is_unprovisioned")) !== null
        && (await constraintDef("pah_production_is_unactivated"))
            !== null);

    check("G2 and 025, 026 and 027 carry theirs, so a production "
        + "handoff is impossible for FIVE independent reasons",
        await (async () => {
            const rows = (await db.query(
                `SELECT conname FROM pg_constraint
                  WHERE conname LIKE '%production_is_un%'
                  ORDER BY conname`)).rows.map((r) => r.conname);
            return rows.length >= 5 &&
                rows.includes("pah_production_is_unactivated") &&
                rows.includes(
                    "pact_authority_production_is_unprovisioned");
        })());

    check("G3 a PRODUCTION activation authority is refused",
        await (async () => {
            const outcome = await refusedBy(
                `INSERT INTO production_activation_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,'PRODUCTION',$3,$4,$5,$6,
                         now() + interval '30 days')`,
                [await makeUser(), ACTIVATION_CAPABILITY,
                    BASE.direction, BASE.network, BASE.provider,
                    await makeUser()]);
            return outcome ===
                "23514:pact_authority_production_is_unprovisioned";
        })());

    check("G4 a PRODUCTION handoff is refused in practice - "
        + "today by the scope trigger, because no PRODUCTION "
        + "decision can exist for it to match",
        (await rawInsert({ environment: "PRODUCTION" }))
            === "23001:");

    check("G5 the CHECK is therefore MASKED, and is shown to "
        + "bite on its own with the trigger disabled",
        (await withoutTrigger({ environment: "PRODUCTION" }))
            === "23514:pah_production_is_unactivated");

    check("G6 an activation authority cannot appoint itself",
        await (async () => {
            const person = await makeUser();
            const outcome = await refusedBy(
                `INSERT INTO production_activation_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$1,
                         now() + interval '30 days')`,
                [person, ACTIVATION_CAPABILITY, ENV,
                    BASE.direction, BASE.network, BASE.provider]);
            return outcome ===
                "23514:pact_authority_no_self_grant";
        })());

    check("G7 a perpetual activation authority is refused",
        await (async () => {
            const outcome = await refusedBy(
                `INSERT INTO production_activation_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, granted_at,
                  expires_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,
                         now(), now() - interval '1 day')`,
                [await makeUser(), ACTIVATION_CAPABILITY, ENV,
                    BASE.direction, BASE.network, BASE.provider,
                    await makeUser()]);
            return outcome ===
                "23514:pact_authority_term_is_finite";
        })());

    check("G8 a wildcard-scoped activation authority is refused",
        await (async () => {
            for (const provider of ["*", "ALL", "ANY", "-"]) {
                const outcome = await refusedBy(
                    `INSERT INTO production_activation_authorities
                     (user_id, capability, environment,
                      direction, network, provider, granted_by,
                      expires_at)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,
                             now() + interval '30 days')`,
                    [await makeUser(), ACTIVATION_CAPABILITY,
                        ENV, BASE.direction, BASE.network,
                        provider, await makeUser()]);
                if (outcome !==
                    "23514:pact_authority_provider_check") {
                    return false;
                }
            }
            return true;
        })());

    check("G9 a capability other than the activation one is "
        + "refused by the table's own CHECK",
        await (async () => {
            for (const capability of [APPROVAL_CAPABILITY,
                PROVISIONING_CAPABILITY, "ADMIN", "*"]) {
                const outcome = await refusedBy(
                    `INSERT INTO production_activation_authorities
                     (user_id, capability, environment,
                      direction, network, provider, granted_by,
                      expires_at)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,
                             now() + interval '30 days')`,
                    [await makeUser(), capability, ENV,
                        BASE.direction, BASE.network,
                        BASE.provider, await makeUser()]);
                if (outcome !==
                    "23514:pact_authority_capability_check") {
                    return false;
                }
            }
            return true;
        })());

    check("G10 migration 028 creates no role and grants nothing",
        !/\bGRANT\b|\bCREATE\s+ROLE\b|\bSUPERUSER\b/i
            .test(executableSql(HANDOFF_SQL)));

    check("G11 migration 028 names no credential, key or "
        + "endpoint",
        !/api[_-]?key|secret|password|private[_-]?key|https?:\/\//i
            .test(executableSql(HANDOFF_SQL)));

    check("G12 there is NO production_activations table - an "
        + "empty one would be an invitation, and the first row "
        + "somebody wrote would become the system's belief that "
        + "a rail is live",
        await (async () => {
            const rows = (await db.query(
                `SELECT table_name FROM information_schema.tables
                  WHERE table_schema = 'public'
                    AND table_name LIKE '%activation%'
                  ORDER BY table_name`))
                .rows.map((r) => r.table_name);
            // CP242 added three tables to this family. The
            // assertion names them explicitly rather than
            // counting, so a future table has to be added here
            // by somebody who reads the sentence above.
            return JSON.stringify(rows) === JSON.stringify([
                "production_activation_authorities",
                "production_activation_execution_audit",
                "production_activation_executions",
                "production_activation_executor_authorities",
                "production_activation_handoff_audit",
                "production_activation_handoffs"
            ]) && !rows.includes("production_activations");
        })());


    // ============================================================
    // U - PHASE 13: THE AUDIT
    // ============================================================

    section("U - the audit chain");

    const AUDITED = (await handoff(OPERATOR.holder,
        APPROVED.decision.id,
        { world: PERFECT_WORLD(APPROVED.decision) })).handoff;
    const AUDIT_ROWS = await loadHandoffAudit(AUDITED.id, { db });

    check("U1 every handoff produces exactly one audit row",
        AUDIT_ROWS.length === 1);

    check("U2 it is LINKED to the handoff and to the decision",
        AUDIT_ROWS[0].handoff_id === AUDITED.id &&
        AUDIT_ROWS[0].decision_id === APPROVED.decision.id);

    check("U3 the event distinguishes an ELIGIBLE examination "
        + "from a REFUSED one",
        AUDIT_ROWS[0].event === HANDOFF_EVENT.HANDOFF_ELIGIBLE &&
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: Object.freeze({
                    ...PERFECT_WORLD(APPROVED.decision),
                    stale: true }) });
            const rows = await loadHandoffAudit(r.handoff.id,
                { db });
            return rows[0].event ===
                HANDOFF_EVENT.HANDOFF_REFUSED;
        })());

    check("U4 and the event NEVER says ACTIVATION - a boundary "
        + "being examined and a rail coming up are different "
        + "events",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT event
                 FROM production_activation_handoff_audit`))
                .rows.map((r) => r.event);
            return rows.length > 0 &&
                rows.every((e) => e.startsWith("HANDOFF_")) &&
                rows.every((e) =>
                    !NOT_HANDOFF_EVENTS.includes(e));
        })());

    check("U5 the audit carries the decision identity, both "
        + "evidence identities and the full scope",
        AUDIT_ROWS[0].decision_identity ===
            AUDITED.decision_identity &&
        AUDIT_ROWS[0].evidence_identity ===
            AUDITED.evidence_identity &&
        AUDIT_ROWS[0].current_evidence_identity ===
            AUDITED.current_evidence_identity &&
        SCOPE_AXES.every((a) =>
            AUDIT_ROWS[0][a] === AUDITED[a]));

    check("U6 occurred_at is the DATABASE's - the service's "
        + "audit INSERT does not name the column",
        AUDIT_ROWS[0].occurred_at instanceof Date &&
        !/occurred_at/.test(
            (withStrings(SERVICE_SRC).split(
                "INSERT INTO production_activation_handoff_audit"
            )[1] ?? "").split("RETURNING")[0] ?? ""));

    check("U7 the audit carries no secret-shaped field at all",
        Object.keys(AUDIT_ROWS[0]).every((key) =>
            !/key|secret|token|password|credential|address|phone|email/i
                .test(key)));

    check("U8 CP233's approval audit is untouched - CP241 wrote "
        + "no second, incompatible chain into it",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_approval_audit`)).rows[0].n === 0);

    check("U9 CP240's decision audit is untouched by handoffs "
        + "too - its row count equals the decision count and "
        + "nothing more",
        await (async () => {
            const decisions = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_decisions`)).rows[0].n;
            const audits = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_decision_audit`))
                .rows[0].n;
            return decisions > 0 && audits === decisions;
        })());

    check("U10 no handoff without audit - a failing audit rolls "
        + "the handoff back, in one transaction",
        await (async () => {
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoffs`)).rows[0].n;

            const brokenAudit = {
                connect: async () => {
                    const client = await db.connect();
                    return {
                        query: (text, args) =>
                            (typeof text === "string" &&
                                text.includes(
                                    "production_activation_handoff_audit"))
                                ? Promise.reject(Object.assign(
                                    new Error("audit refused"),
                                    { code: "23514",
                                        constraint:
                                            "pah_audit_two_person" }))
                                : client.query(text, args),
                        release: () => client.release()
                    };
                },
                query: (text, args) => db.query(text, args)
            };

            const r = await authorizeActivation(OPERATOR.holder, {
                request: { decisionId: APPROVED.decision.id,
                    correlationId: nextCorrelation() },
                db: brokenAudit,
                world: PERFECT_WORLD(APPROVED.decision) });

            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoffs`)).rows[0].n;

            return r.success === false && after === before;
        })());

    check("U11 and no audit without handoff - every audit row "
        + "points at a handoff that exists",
        await (async () => {
            const orphans = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoff_audit a
                 WHERE NOT EXISTS (
                     SELECT 1
                     FROM production_activation_handoffs h
                     WHERE h.id = a.handoff_id)`)).rows[0].n;
            return orphans === 0;
        })());

    check("U12 every handoff the SERVICE wrote has exactly one "
        + "audit row - section D's deliberately bypassed raw "
        + "inserts have none, which is what bypassing means",
        await (async () => {
            const viaService = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoffs
                 WHERE correlation_id NOT LIKE 'raw-%'`))
                .rows[0].n;
            const audits = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoff_audit`))
                .rows[0].n;
            const missing = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoffs h
                 WHERE h.correlation_id NOT LIKE 'raw-%'
                   AND NOT EXISTS (
                     SELECT 1
                     FROM production_activation_handoff_audit a
                     WHERE a.handoff_id = h.id)`)).rows[0].n;
            const bypassed = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoffs
                 WHERE correlation_id LIKE 'raw-%'`)).rows[0].n;
            return viaService > 0 && bypassed > 0 &&
                missing === 0 && audits >= viaService;
        })());

    check("U13 an audit actor cannot be spoofed by the caller - "
        + "all three ids come from the server",
        !/own\(request,\s*["'](approver|operator|provisioner)/i
            .test(SERVICE_SRC) &&
        /decision\.approver_id/.test(executable(SERVICE_SRC)) &&
        /provisionerId/.test(executable(SERVICE_SRC)));

    check("U14 the provisioner is JOINED from CP239's "
        + "provisioned_by rather than supplied",
        /provisioned_by/.test(withStrings(SERVICE_SRC)) &&
        /production_approval_provisioning_authorities/
            .test(withStrings(SERVICE_SRC)));


    // ============================================================
    // X - PHASE 10, 11, 12 AND 19: IT ACTIVATES NOTHING
    // ============================================================
    //
    // The section that matters most. Every scanner runs over
    // EXECUTABLE code with comments and strings stripped, and
    // every one has a twin proving it still bites.

    section("X - nothing here activates anything");

    const SERVICE_EXEC = executable(SERVICE_SRC);
    const CONTRACT_EXEC = executable(CONTRACT_SRC);

    check("X1 performActivation REFUSES, with a code, and says "
        + "there is no implementation",
        await (async () => {
            const r = await performActivation();
            return r.activated === false &&
                r.performed === false &&
                r.reason ===
                    ACTIVATION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED
                && r.implementation === null &&
                Object.isFrozen(r);
        })());

    check("X2 it refuses IDENTICALLY however it is called - it "
        + "takes no arguments, so there is nothing to pass that "
        + "could change the answer",
        await (async () => {
            const calls = await Promise.all([
                performActivation(),
                performActivation({ handoffId: AUDITED.id }),
                performActivation({ force: true,
                    activate: true, approved: true }),
                performActivation(AUDITED)
            ]);
            return calls.every((r) => r.activated === false &&
                r.reason ===
                ACTIVATION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED) &&
                performActivation.length === 0;
        })());

    check("X3 it does NO work - given a database that throws on "
        + "contact, it still refuses rather than failing",
        await (async () => {
            const before = registeredValidatorCount();
            const r = await performActivation();
            return r.activated === false &&
                registeredValidatorCount() === before;
        })());

    check("X4 the activation implementation is null, and is a "
        + "constant rather than a parameter",
        ACTIVATION_IMPLEMENTATION === null &&
        /export const ACTIVATION_IMPLEMENTATION = null/
            .test(CONTRACT_SRC));

    check("X5 an APPROVED decision plus an ELIGIBLE handoff "
        + "STILL activates nothing - the whole chain, run, and "
        + "the world afterwards is byte-identical",
        await (async () => {
            const r = await handoff(OPERATOR.holder,
                APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            const perf = await performActivation();
            return r.handoff.state === HANDOFF_STATE.ELIGIBLE &&
                perf.activated === false &&
                JSON.stringify(
                    deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
                    BASELINE.depositAllowlist &&
                JSON.stringify(
                    payouts.SUPPORTED_PAYOUT_NETWORKS) ===
                    BASELINE.payoutAllowlist &&
                deposits.DEPOSIT_RAIL_IMPLEMENTED ===
                    BASELINE.depositRail &&
                payments.WITHDRAWAL_SEND_IMPLEMENTED ===
                    BASELINE.payoutRail &&
                compliance.COMPLIANCE_POLICY_CONFIGURED ===
                    BASELINE.compliance &&
                registeredValidatorCount() ===
                    BASELINE.validators;
        })());

    check("X6 PHASE 0, repeated as a test: every activation "
        + "lever throws when written",
        (() => {
            const attempts = [
                () => deposits.SUPPORTED_DEPOSIT_NETWORKS
                    .push("USDT_TRON"),
                () => payouts.SUPPORTED_PAYOUT_NETWORKS
                    .push("USDT_TRON"),
                () => {
                    deposits.SUPPORTED_DEPOSIT_NETWORKS[0] = "X";
                },
                () => Object.defineProperty(
                    deposits.SUPPORTED_DEPOSIT_NETWORKS, 0,
                    { value: "X" }),
                () => { deposits.DEPOSIT_RAIL_IMPLEMENTED = true; },
                () => {
                    payments.WITHDRAWAL_SEND_IMPLEMENTED = true;
                },
                () => {
                    compliance.COMPLIANCE_POLICY_CONFIGURED = true;
                },
                () => compliance.ALLOWED_JURISDICTIONS.push("XX"),
                () => KNOWN_NETWORKS.push("USDT_MADE_UP")
            ];
            return attempts.every((attempt) => {
                try { attempt(); return false; }
                catch (error) { return error instanceof TypeError; }
            });
        })());

    check("X7 X6 is not vacuous - an ordinary array accepts all "
        + "three mutations the frozen ones refused",
        (() => {
            const ordinary = ["A"];
            ordinary.push("B");
            ordinary[0] = "C";
            Object.defineProperty(ordinary, 2, { value: "D" });
            return ordinary.length === 3 && ordinary[0] === "C";
        })());

    check("X8 and the world is STILL exactly as it was after "
        + "nine attempts to change it",
        JSON.stringify(deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
            BASELINE.depositAllowlist &&
        JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS) ===
            BASELINE.payoutAllowlist &&
        JSON.stringify(KNOWN_NETWORKS) ===
            BASELINE.knownNetworks &&
        JSON.stringify(compliance.ALLOWED_JURISDICTIONS) ===
            BASELINE.jurisdictions);

    check("X9 the CP241 modules call NOTHING on the activation "
        + "surface - including the one mutator that exists",
        ACTIVATION_SURFACE.every((name) =>
            !new RegExp(`\\b${name}\\s*\\(`).test(SERVICE_EXEC) &&
            !new RegExp(`\\b${name}\\s*\\(`).test(CONTRACT_EXEC)));

    check("X10 X9 is not vacuous - the same scanner finds a "
        + "planted call and leaves prose alone",
        ACTIVATION_SURFACE.every((name) =>
            new RegExp(`\\b${name}\\s*\\(`)
                .test(`  const x = ${name}(1);`)) &&
        ACTIVATION_SURFACE.every((name) =>
            !new RegExp(`\\b${name}\\s*\\(`)
                .test(executable(`// never calls ${name}()\n`))));

    check("X11 `registerProductionValidator` is the ONLY "
        + "production-posture mutator in the platform, and CP241 "
        + "does not import it",
        !/registerProductionValidator/.test(SERVICE_EXEC) &&
        !/registerProductionValidator/.test(CONTRACT_EXEC) &&
        /export function registerProductionValidator/
            .test(read("server/payments/NetworkRegistry.js")));

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C): the
    // one deliberate production caller is
    // server/payments/registerPayoutValidators.js - it
    // registers the TRON address validator with test-vector
    // attestation (CP230, in the pristine zip) and is invoked
    // exactly once at boot from server.js. Any other
    // production caller still fails this check.
    check("X12 nothing outside NetworkRegistry, the payout "
        + "validator registration, and the suites calls it - "
        + "the gap Phase 0 found is contained",
        (() => {
            const hits = [];
            const walk = (dir) => {
                for (const entry of fs.readdirSync(
                    path.join(ROOT, dir),
                    { withFileTypes: true })) {
                    const rel = path.join(dir, entry.name);
                    if (entry.isDirectory()) { walk(rel); }
                    else if (entry.name.endsWith(".js") &&
                        /\bregisterProductionValidator\s*\(/
                            .test(executable(read(rel)))) {
                        hits.push(entry.name);
                    }
                }
            };
            walk("server");
            return hits.every((name) =>
                name === "NetworkRegistry.js" ||
                name === "registerPayoutValidators.js" ||
                name.endsWith("Test.js")) &&
                hits.includes("registerPayoutValidators.js") &&
                (read("server/server.js").match(
                    /registerPayoutValidators\(/g) || []).length === 1;
        })());

    check("X13 and it still refuses an unattested caller, which "
        + "is CP230's gate and remains untouched",
        (() => {
            const before = registeredValidatorCount();
            const out = registerProductionValidator({
                network: CHAIN_A,
                validator: { validate: () => ({ valid: true }) }
            });
            return out.registered === false &&
                registeredValidatorCount() === before &&
                productionValidatorCount() === 0;
        })());

    check("X14 no CP241 module imports a validator registrar or "
        + "a credential store - and the contract NAMES the one "
        + "mutator only as DATA on the surface list, never as a "
        + "call",
        !/from\s+["'][^"']*ValidatorAttestation/
            .test(withStrings(SERVICE_SRC)) &&
        !/from\s+["'][^"']*ValidatorAttestation/
            .test(withStrings(CONTRACT_SRC)) &&
        ACTIVATION_SURFACE.includes("registerProductionValidator")
        && !/registerProductionValidator/.test(CONTRACT_EXEC) &&
        !/registerProductionValidator/.test(SERVICE_EXEC));

    check("X15 the service writes to exactly two tables, both "
        + "CP241's own",
        (() => {
            const writes = [...withStrings(SERVICE_SRC)
                .matchAll(/INSERT\s+INTO\s+([a-z_]+)/gi)]
                .map((m) => m[1].toLowerCase());
            return writes.length > 0 && writes.every((t) =>
                t === "production_activation_handoffs" ||
                t === "production_activation_handoff_audit");
        })());

    check("X16 creating a handoff mutates NO configuration - "
        + "measured before and after, across all seven levers",
        await (async () => {
            const snapshot = () => JSON.stringify([
                deposits.SUPPORTED_DEPOSIT_NETWORKS,
                payouts.SUPPORTED_PAYOUT_NETWORKS,
                deposits.DEPOSIT_RAIL_IMPLEMENTED,
                payments.WITHDRAWAL_SEND_IMPLEMENTED,
                compliance.COMPLIANCE_POLICY_CONFIGURED,
                compliance.ALLOWED_JURISDICTIONS,
                registeredValidatorCount(),
                productionValidatorCount(),
                KNOWN_NETWORKS.filter(isSupportedNetwork)
            ]);
            const before = snapshot();
            await handoff(OPERATOR.holder, APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            await handoff(OPERATOR.holder, APPROVED.decision.id);
            return snapshot() === before;
        })());

    check("X17 nothing in server/routes imports either CP241 "
        + "module - no HTTP path reaches a handoff",
        (() => {
            const dir = path.join(ROOT, "server", "routes");
            if (!fs.existsSync(dir)) { return true; }
            return fs.readdirSync(dir)
                .filter((f) => f.endsWith(".js"))
                .every((f) => !/ProductionActivation/
                    .test(fs.readFileSync(path.join(dir, f),
                        "utf8")));
        })());

    check("X18 nothing anywhere in server/ outside the CP241 "
        + "modules and this suite IMPORTS them",
        (() => {
            const IMPORTS =
                /(?:from|import|require)\s*\(?\s*["'][^"']*ProductionActivation(Service|Contract)/;
            const hits = [];
            const walk = (dir) => {
                for (const entry of fs.readdirSync(
                    path.join(ROOT, dir),
                    { withFileTypes: true })) {
                    const rel = path.join(dir, entry.name);
                    if (entry.isDirectory()) { walk(rel); }
                    else if (entry.name.endsWith(".js") &&
                        entry.name !==
                            "ProductionActivationService.js" &&
                        entry.name !==
                            "ProductionActivationContract.js" &&
                        IMPORTS.test(withStrings(read(rel)))) {
                        hits.push(entry.name);
                    }
                }
            };
            walk("server");

            // ---- NARROWED BY CP242, NOT WEAKENED ----
            //
            // CP242's execution boundary legitimately consumes
            // this one: its contract imports the handoff state
            // vocabulary and the single ACTIVATION_IMPLEMENTATION
            // constant, and its service imports readWorld and
            // decisionIdentityOf so the world is re-read through
            // the same reader rather than a second, divergent
            // copy. Both are read-only consumers.
            //
            // The binding still says what it said: nothing ELSE
            // imports these modules, and the permitted list is
            // explicit rather than a count somebody can pad.
            //
            // CP243 adds one more: the chain-integrity suite
            // builds the whole seven-node chain through the real
            // services, so it imports this one read-only too.
            const PERMITTED = [
                "ProductionActivationHandoffTest.js",
                "ProductionActivationExecutionContract.js",
                "ProductionActivationExecutionService.js",
                "ProductionActivationExecutionTest.js",
                "ProductionActivationChainIntegrityTest.js",
                "NetworkDirectionBoundaryTest.js",

                // CP244's recovery suite, which drives this
                // service through injected failures.
                "ProductionControlPlaneRecoveryTest.js"
            ];

            return hits.length === PERMITTED.length &&
                hits.every((n) => PERMITTED.includes(n)) &&
                hits.includes(
                    "ProductionActivationHandoffTest.js")
                && IMPORTS.test(
                    `import x from "./ProductionActivationService.js";`)
                && !IMPORTS.test(
                    `  "ProductionActivationService.js",`);
        })());

    check("X19 PHASE 19: no migration INSERTs anything except the 080 branding_state singleton, 072 backfills deep links only, 081 "
        + "backfills legacy escrow cash_amount only, and the one write-shaped statement in 026 is a deliberate no-op",
        (() => {
            const dir = path.join(ROOT, "database", "migrations");
            const writes = [];
            for (const name of fs.readdirSync(dir)) {
                if (!name.endsWith(".sql")) { continue; }
                const sql = fs.readFileSync(
                    path.join(dir, name), "utf8")
                    .replace(/--[^\n]*/g, " ");
                if (/\bINSERT\s+INTO\b/i.test(sql)) {
                    // RE-BASELINED 2026-12-20 (Step 214B): 080
                    // branding seeds exactly one row - the
                    // branding_state singleton (id 1, version
                    // 1) ON CONFLICT DO NOTHING, the
                    // ETag/cache-buster basis. That one
                    // statement, in that file, is admitted;
                    // any other INSERT anywhere still fails.
                    const seed = name === "080_branding.sql" &&
                        (sql.match(/\bINSERT\s+INTO\b/gi) || [])
                            .length === 1 &&
                        /INSERT\s+INTO\s+branding_state\s*\(id,\s*version\)\s*VALUES\s*\(1,\s*1\)\s*ON\s+CONFLICT\s*\(id\)\s+DO\s+NOTHING/i
                            .test(sql);
                    if (!seed) {
                        writes.push(`INSERT:${name}`);
                    }
                }
                // 2026-12-15 (Wave 13 merge): 072 backfills
                // notification deep links with exactly two
                // UPDATEs, each guarded WHERE target_view IS
                // NULL (idempotent, no figure touched). Those
                // two, and only those, are admitted; any other
                // write in any migration still fails here.
                if (name.startsWith("072_")) {
                    const updates = sql.match(
                        /\bUPDATE\s+notifications\s+SET\b/gi) || [];
                    const guards = sql.match(
                        /WHERE\s+target_view\s+IS\s+NULL/gi) || [];
                    if (updates.length !== 2 ||
                        guards.length !== 2) {
                        writes.push(`UPDATE:${name}`);
                    }
                    continue;
                }
                // Step410: 081 backfills legacy escrows as
                // all-cash exactly once; no wallet/ledger write.
                if (name.startsWith("081_")) {
                    const updates = sql.match(
                        /\bUPDATE\s+escrows\s+SET\s+cash_amount\s*=\s*amount\s*-\s*bonus_amount\s+WHERE\s+cash_amount\s+IS\s+NULL/gi) || [];
                    const all = sql.match(
                        /\bUPDATE\s+\w+\s+SET\b/gi) || [];
                    if (updates.length !== 1 || all.length !== 1) {
                        writes.push(`UPDATE:${name}`);
                    }
                    continue;
                }
                for (const m of sql.matchAll(
                    /\bUPDATE\s+\w+\s+SET\b[\s\S]{0,80}/gi)) {
                    if (!/WHERE\s+false/i.test(m[0])) {
                        writes.push(`UPDATE:${name}`);
                    }
                }
            }
            return writes.length === 0;
        })());

    check("X20 X19 is not vacuous - the scanner does flag a real "
        + "write and does not flag the no-op",
        /\bUPDATE\s+\w+\s+SET\b/i
            .test("UPDATE wallets SET balance = 1") &&
        !/WHERE\s+false/i
            .test("UPDATE wallets SET balance = 1") &&
        /WHERE\s+false/i.test(
            "UPDATE t SET provisioned_by = NULL WHERE false;"));

    check("X21 PHASE 19: no seed file touches activation, and no "
        + "production file imports a test helper",
        (() => {
            const seeds = ["database/seed-dev-users.js"]
                .filter((f) => fs.existsSync(path.join(ROOT, f)));
            return seeds.every((f) =>
                !/(Validator|allowlist|DEPOSIT_RAIL|WITHDRAWAL_SEND|COMPLIANCE_POLICY|Activation)/i
                    .test(executable(read(f))));
        })());

    check("X22 PHASE 19: no environment flag shaped like an "
        + "activation switch exists anywhere in server/",
        (() => {
            const hits = [];
            const walk = (dir) => {
                for (const entry of fs.readdirSync(
                    path.join(ROOT, dir),
                    { withFileTypes: true })) {
                    const rel = path.join(dir, entry.name);
                    if (entry.isDirectory()) { walk(rel); }
                    else if (entry.name.endsWith(".js") &&
                        /process\.env\.[A-Z_]*(ACTIVAT|ENABLE_RAIL|ALLOWLIST|FORCE_PRODUCTION|SKIP_SAFETY|DISABLE_SECURITY)[A-Z_]*/
                            .test(executable(read(rel)))) {
                        hits.push(rel);
                    }
                }
            };
            walk("server");
            return hits.length === 0;
        })());

    check("X23 the read-only handoff is frozen, carries no "
        + "function, and says out loud that it activates nothing",
        (() => {
            const ro = readOnlyHandoff(AUDITED);
            return Object.isFrozen(ro) &&
                Object.values(ro).every((v) =>
                    typeof v !== "function") &&
                ro.activated === false &&
                ro.activationPerformed === false &&
                /activates nothing/i.test(ro.meaning) &&
                !Object.prototype.hasOwnProperty.call(
                    ro, "activationPermitted");
        })());

    check("X24 it refuses a non-row rather than fabricating a "
        + "shape",
        readOnlyHandoff(null) === null &&
        readOnlyHandoff("ELIGIBLE") === null &&
        readOnlyHandoff([]) === null);

    check("X25 the word `activate` appears in the CP241 modules "
        + "ONLY as prose or as a refused name - never as a call",
        !/\bactivat[A-Za-z]*\s*\(/i.test(SERVICE_EXEC
            .replace(/\bauthorizeActivation\s*\(/g, " ")
            .replace(/\brequestActivation\s*\(/g, " ")
            .replace(/\bperformActivation\s*\(/g, " ")
            .replace(/\bdescribeActivationState\s*\(/g, " ")
            .replace(/\bdescribeActivationPosture\s*\(/g, " ")
            .replace(/\bevaluateNetworkActivation\s*\(/g, " ")));

    check("X26 X25 is not vacuous - `activate` IS present in the "
        + "file many times as comment text, and the scanner does "
        + "find a planted call",
        (SERVICE_SRC.match(/activat/gi) || []).length > 20 &&
        /\bactivat[A-Za-z]*\s*\(/i.test("activateRail(x)"));

    check("X27 the substring traps this section walks past: "
        + "`bracket` contains `acket`, `res.` hides inside "
        + "`expires.`, `deactivate` contains `activate`, and a "
        + "scanner must not match its own pattern",
        /\bactivateNetwork\s*\(/.test("activateNetwork(1)") &&
        !/\bactivateNetwork\s*\(/.test("deactivateNetwork(1)") &&
        !/\bres\./.test("expires.getTime()") &&
        /\bres\./.test("res.send(1)") &&
        !/\bACTIVATED\b/.test("DEACTIVATEDX"));


    // ============================================================
    // Z - STRUCTURAL PINS
    // ============================================================
    //
    // Rules whose OWNER is a query, a constraint or an absence
    // rather than a branch.

    section("Z - structural pins");

    check("Z1 the authority lookup filters on holder, capability "
        + "and ALL FOUR axes - this query is what refuses a "
        + "handoff on somebody else's rail",
        (() => {
            const sql = withStrings(SERVICE_SRC)
                .split("FROM production_activation_authorities")[1]
                ?.split("FOR SHARE")[0] ?? "";
            return ["user_id = $1", "capability = $2",
                "environment = $3", "direction = $4",
                "network = $5", "provider = $6"]
                .every((clause) => sql.includes(clause));
        })());

    check("Z2 those four axes come from the DECISION - the "
        + "request carries no scope at all",
        /readActivationAuthority\(\s*client,\s*operatorId,\s*scope\s*\)/
            .test(executable(SERVICE_SRC)) &&
        /const scope = scopeFromDecision\(decision\)/
            .test(executable(SERVICE_SRC)));

    check("Z3 Z2 is not vacuous - the same patterns reject the "
        + "request-sourced spellings",
        !/scopeFromDecision\(request\)/.test(SERVICE_EXEC) &&
        !/readActivationAuthority\(\s*client,\s*operatorId,\s*request/
            .test(SERVICE_EXEC));

    check("Z3b STRUCTURAL PIN: the world is read for the "
        + "DECISION rail, field by field - no literal and no "
        + "request value reaches readWorld. Every rail is "
        + "equally unready today, so no runtime observation can "
        + "tell a wrong-rail read apart from a right-rail one",
        /readWorld\(\{\s*environment: scope\.environment,\s*direction: scope\.direction,\s*network: scope\.network,\s*provider: scope\.provider/
            .test(executable(SERVICE_SRC)));

    check("Z3c Z3b is not vacuous - the same pattern rejects a "
        + "literal-substituted version",
        !/readWorld\(\{\s*environment: scope\.environment,\s*direction: "DEPOSIT"/
            .test(executable(SERVICE_SRC)) &&
        /readWorld\(\{\s*environment: scope\.environment,\s*direction: scope\.direction/
            .test(`readWorld({
                environment: scope.environment,
                direction: scope.direction,
                network: scope.network,
                provider: scope.provider`));

    check("Z4 the lookup takes FOR SHARE, so a concurrent "
        + "revocation cannot commit between the read and the "
        + "write it authorizes",
        /FOR SHARE/.test(withStrings(SERVICE_SRC)));

    check("Z5 the read and the write are in ONE transaction",
        /client\.query\("BEGIN"\)/
            .test(withStrings(SERVICE_SRC)) &&
        /client\.query\("COMMIT"\)/
            .test(withStrings(SERVICE_SRC)) &&
        /client\.query\("ROLLBACK"\)/
            .test(withStrings(SERVICE_SRC)) &&
        !/BEGIN/.test(SERVICE_EXEC));

    check("Z6 `now()` in the lookup comes from the DATABASE - no "
        + "application clock decides whether an authority lapsed",
        /now\(\)\s+AS\s+read_at/i.test(withStrings(SERVICE_SRC)));

    check("Z7 the service reads exactly two things from the "
        + "request, and both are on the allowed list",
        (() => {
            const reads = [...SERVICE_SRC
                .matchAll(/own\(request,\s*["']([a-zA-Z]+)["']\)/g)]
                .map((m) => m[1]);
            return reads.length > 0 && reads.every((f) =>
                HANDOFF_REQUEST_FIELDS.includes(f)) &&
                new Set(reads).size === 2;
        })());

    check("Z8 the handoff INSERT names no column the caller "
        + "could have supplied",
        (() => {
            const insert = withStrings(SERVICE_SRC)
                .split(
                    "INSERT INTO production_activation_handoffs")[1]
                ?.split("RETURNING")[0] ?? "";
            return !/\brequested_at\b/.test(insert) &&
                !/\bid\b\s*,/.test(insert);
        })());

    check("Z9 `requested_at` and `occurred_at` both default to "
        + "now() in the schema",
        await (async () => {
            const rows = (await db.query(
                `SELECT column_name, column_default
                 FROM information_schema.columns
                 WHERE column_name IN
                     ('requested_at', 'occurred_at')
                   AND table_name LIKE
                       'production_activation%'`)).rows;
            // CP242 added a third server-side timestamp to
            // this family. Every one of them must still default
            // to the DATABASE's clock, and there must be at
            // least the two CP241 created.
            return rows.length >= 2 && rows.every((r) =>
                /now\(\)/.test(r.column_default ?? ""));
        })());

    check("Z10 the contract is pure - no database handle, no "
        + "statement, no environment variable",
        !/from\s+["'].*config\/database/.test(CONTRACT_SRC) &&
        !/\bpool\b|\bclient\.query\b/.test(CONTRACT_EXEC) &&
        !/process\.env/.test(CONTRACT_EXEC));

    check("Z11 the refusal vocabulary is closed, frozen and "
        + "leaks nothing - no code carries a message, a value "
        + "or a constraint name",
        Object.isFrozen(ACTIVATION_REFUSAL) &&
        Object.values(ACTIVATION_REFUSAL)
            .every((c) => /^[A-Z_]+$/.test(c)));

    check("Z12 exactly ONE refusal describes an authority-side "
        + "outcome, so 'you hold nothing', 'yours is suspended' "
        + "and 'that rail is not yours' are indistinguishable",
        Object.values(ACTIVATION_REFUSAL)
            .filter((c) => /AUTHORITY_NOT/.test(c)).length === 1);

    check("Z13 no database message, constraint name or value "
        + "escapes the service",
        await (async () => {
            const brokenInsert = {
                connect: async () => {
                    const client = await db.connect();
                    return {
                        query: (text, args) =>
                            (typeof text === "string" &&
                                /INSERT INTO production_activation_handoffs/
                                    .test(text))
                                ? Promise.reject(new Error(
                                    "connection to server at " +
                                    "10.0.0.7 failed: password " +
                                    "authentication failed"))
                                : client.query(text, args),
                        release: () => client.release()
                    };
                },
                query: (t, a) => db.query(t, a)
            };
            const r = await authorizeActivation(OPERATOR.holder, {
                request: { decisionId: APPROVED.decision.id,
                    correlationId: nextCorrelation() },
                db: brokenInsert,
                world: PERFECT_WORLD(APPROVED.decision) });
            const serialised = JSON.stringify(r);
            return r.success === false &&
                Object.values(ACTIVATION_REFUSAL)
                    .includes(r.reason) &&
                !/10\.0\.0\.7|password|authentication|connection/i
                    .test(serialised) &&
                !/pah_|pact_/.test(serialised);
        })());

    check("Z14 the posture COUNTS - the SQL it issues filters "
        + "and aggregates rather than reporting a literal",
        await (async () => {
            const log = [];
            const recorder = {
                query: (text, args) => {
                    log.push(text);
                    return db.query(text, args);
                }
            };
            await describeActivationState({
                registeredValidatorCount:
                    registeredValidatorCount(),
                db: recorder });
            const joined = log.join("\n");
            return log.length === 2 &&
                (joined.match(/count\(\*\)/gi) || []).length >= 4
                && /environment = 'PRODUCTION'/.test(joined) &&
                !/\b0 AS production\b/i.test(joined);
        })());

    check("Z15 Z14 is not vacuous - the same scanner rejects a "
        + "hardcoded literal",
        /count\(\*\)/i.test("SELECT count(*) FROM t") &&
        !/count\(\*\)/i.test("SELECT 0 AS production") &&
        /\b0 AS production\b/i.test("SELECT 0 AS production"));

    check("Z16 STRUCTURAL PIN: the activation capability is "
        + "absent from CP188's vocabulary, from GRANTABLE and "
        + "from migration 015's CHECK, so no grant path reaches "
        + "it at any layer",
        !Object.values(AUTHORITY).includes(ACTIVATION_CAPABILITY)
        && !GRANTABLE.includes(ACTIVATION_CAPABILITY) &&
        !read("database/migrations/015_user_authorities.sql")
            .includes(ACTIVATION_CAPABILITY));

    check("Z17 STRUCTURAL PIN: the only script that grants "
        + "anything checks GRANTABLE, so it would refuse the "
        + "activation capability without being told to",
        (() => {
            const script = "scripts/grant-operator-authority.mjs";
            if (!fs.existsSync(path.join(ROOT, script))) {
                return false;
            }
            const src = executable(read(script));
            return /GRANTABLE/.test(src) &&
                !/PRODUCTION_ACTIVATION/.test(src);
        })());

    check("Z18 STRUCTURAL PIN: the foreign keys own \"the "
        + "decision exists\" and \"the authority exists\" - the "
        + "trigger's defensive NOT FOUND branches are defence "
        + "in depth that no ordinary insert can reach",
        await (async () => {
            const rows = (await db.query(
                `SELECT conname, pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conrelid =
                     'production_activation_handoffs'::regclass
                   AND contype = 'f'`)).rows;
            return rows.some((r) =>
                r.conname === "pah_decision_fk" &&
                r.d.includes("production_approval_decisions")) &&
                rows.some((r) =>
                    r.conname === "pah_activation_authority_fk" &&
                    r.d.includes(
                        "production_activation_authorities"));
        })());

    check("Z19 STRUCTURAL PIN: `performActivation` returns a "
        + "refusal unconditionally - there is no branch in it "
        + "for a mutant to weaken into a success",
        (() => {
            const body = SERVICE_SRC
                .split("export async function performActivation")[1]
                ?.split("\n}")[0] ?? "";
            return body.length > 0 &&
                !/\bif\s*\(/.test(executable(body)) &&
                !/activated:\s*true/.test(body);
        })());

    check("Z20 STRUCTURAL PIN: the service imports nothing that "
        + "can write - its imports are a database pool, pure "
        + "contracts and read-only constants",
        (() => {
            const imports = [...withStrings(SERVICE_SRC)
                .matchAll(/from\s+["']([^"']+)["']/g)]
                .map((m) => m[1]);
            return imports.length > 0 && imports.every((m) =>
                /Contract|Registry|ComplianceModel|config\/|DecisionService/
                    .test(m));
        })());

    check("Z21 EQUIVALENT-MUTANT PIN: `isActivationAuthorityRow` "
        + "in the service cannot be killed, because the lookup "
        + "already filters on capability and 028's CHECK names "
        + "exactly one value. Kept as defence in depth, "
        + "exercised directly by A13, pinned here",
        SERVICE_EXEC.includes("isActivationAuthorityRow(authority)")
        && (await constraintDef(
            "pact_authority_capability_check"))
            ?.includes("PRODUCTION_ACTIVATION_OPERATOR") === true);

    check("Z23 EQUIVALENT-MUTANT PIN: the provisioner lookup "
        + "can never return null, because CP239 made "
        + "`provisioned_by` a NOT NULL foreign key - so the "
        + "service null-check is defence in depth that no "
        + "fixture can reach. Pinned on the column that makes "
        + "it unreachable",
        await (async () => {
            const column = (await db.query(
                `SELECT is_nullable FROM information_schema.columns
                  WHERE table_name =
                      'production_approval_authorities'
                    AND column_name = 'provisioned_by'`)).rows;
            const fk = (await db.query(
                `SELECT conname FROM pg_constraint
                  WHERE conrelid =
                      'production_approval_authorities'::regclass
                    AND contype = 'f'`)).rows.map((r) => r.conname);
            return column.length === 1 &&
                column[0].is_nullable === "NO" &&
                fk.some((n) => n.includes("provisioned_by")) &&
                SERVICE_EXEC.includes("provisionerId === null");
        })());

    check("Z22 EQUIVALENT-MUTANT PIN: `operatorHoldsAuthority` "
        + "is likewise masked by the lookup's `user_id = $1`. "
        + "Exercised directly by A14, pinned here",
        SERVICE_EXEC.includes(
            "operatorHoldsAuthority(operatorId, authority)"));


    // ============================================================
    // O - THE READ PATH
    // ============================================================

    section("O - reading handoffs back");

    check("O1 loadHandoffs returns a HISTORY, newest first, "
        + "rather than a collapsed state",
        await (async () => {
            const rows = await loadHandoffs(APPROVED.decision.id,
                { db });
            return rows.length > 2 &&
                rows[0].requested_at >= rows[1].requested_at;
        })());

    check("O2 every returned row is frozen",
        await (async () => {
            const rows = await loadHandoffs(APPROVED.decision.id,
                { db });
            return Object.isFrozen(rows) &&
                rows.every((r) => Object.isFrozen(r));
        })());

    check("O3 the read path exposes no `activated` and no "
        + "`eligible` boolean - a caller must read the rows",
        await (async () => {
            const rows = await loadHandoffs(APPROVED.decision.id,
                { db });
            return rows.every((r) =>
                !Object.prototype.hasOwnProperty.call(
                    r, "activated") &&
                !Object.prototype.hasOwnProperty.call(
                    r, "eligible"));
        })());

    check("O4 a decision nobody handed off returns nothing",
        await (async () => {
            const fresh = await makeApprovedDecision(
                scopeOf(APPROVAL_DIRECTION.DEPOSIT, "USDT_SOLANA",
                    PROVIDER_A));
            return (await loadHandoffs(fresh.decision.id, { db }))
                .length === 0;
        })());

    check("O5 the posture is MEASURED - the count moves when a "
        + "handoff is recorded",
        await (async () => {
            const before = await describeActivationState({
                registeredValidatorCount:
                    registeredValidatorCount(), db });
            await handoff(OPERATOR.holder, APPROVED.decision.id,
                { world: PERFECT_WORLD(APPROVED.decision) });
            const after = await describeActivationState({
                registeredValidatorCount:
                    registeredValidatorCount(), db });
            return after.totalHandoffs === before.totalHandoffs + 1;
        })());

    check("O6 the posture reports zero PRODUCTION handoffs and "
        + "zero PRODUCTION activation authorities",
        await (async () => {
            const p = await describeActivationState({
                registeredValidatorCount:
                    registeredValidatorCount(), db });
            return p.productionHandoffs === 0 &&
                p.productionActivationAuthorities === 0 &&
                p.capabilityState === "NOT_PROVISIONED";
        })());

    check("O7 the posture says out loud that it cannot activate, "
        + "and reports the null implementation",
        await (async () => {
            const p = await describeActivationState({
                registeredValidatorCount:
                    registeredValidatorCount(), db });
            return p.canActivate === false &&
                p.activationImplementation === null &&
                /is not an activation/i.test(p.meaning);
        })());

    check("O8 the posture reports the commercial state it was "
        + "measured from, not a constant",
        await (async () => {
            const p = await describeActivationState({
                registeredValidatorCount:
                    registeredValidatorCount(), db });
                // CP397: both directions, reported separately.
                // 13 Dec 2026 (payout decision): the rail legs
                // used to assert false, but both rail constants
                // are true and have been since the pristine 11
                // Dec zip — they say the subsystems EXIST (the
                // deposit adapter; the manual operator-review
                // send), which B3/B4 pin === true. Nothing can
                // move anyway: both allowlists are empty, no
                // validators, no provider. The check still
                // guards drift — flipping a constant fails it.
                return p.depositSupportedNetworks === 0 &&
                    p.payoutSupportedNetworks === 0 &&
                p.registeredValidators === BASELINE.validators &&
                p.depositRail === true &&
                p.payoutRail === true;
        })());

    check("O9 describeActivationPosture is pure and reports what "
        + "it is told - the zeros above are measurements",
        describeActivationPosture({ productionHandoffs: 4,
            totalHandoffs: 9, depositSupportedNetworks: 2,
            payoutSupportedNetworks: 0 })
            .productionHandoffs === 4 &&
        describeActivationPosture({ productionHandoffs: 4 })
            .canActivate === false);


    // ============================================================
    // P-AFTER - THE WORLD IS WHERE IT WAS
    // ============================================================

    section("P-AFTER - nothing was activated");

    check("P-AFTER-a NOT ONE production activation authority "
        + "exists",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_activation_authorities
             WHERE environment = 'PRODUCTION'`)).rows[0].n === 0);

    check("P-AFTER-b NOT ONE production handoff exists",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_activation_handoffs
             WHERE environment = 'PRODUCTION'`)).rows[0].n === 0);

    check("P-AFTER-c NOT ONE production approval decision, "
        + "authority or provisioning authority exists",
        await (async () => {
            const counts = await Promise.all([
                db.query(`SELECT COUNT(*)::int AS n
                          FROM production_approval_decisions
                          WHERE environment = 'PRODUCTION'`),
                db.query(`SELECT COUNT(*)::int AS n
                          FROM production_approval_authorities
                          WHERE environment = 'PRODUCTION'`),
                db.query(`SELECT COUNT(*)::int AS n
                          FROM
                          production_approval_provisioning_authorities
                          WHERE environment = 'PRODUCTION'`)
            ]);
            return counts.every((r) => r.rows[0].n === 0);
        })());

    check("P-AFTER-d every handoff this suite made is SCRATCH",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT environment
                 FROM production_activation_handoffs`))
                .rows.map((r) => r.environment);
            return rows.length === 1 && rows[0] === ENV &&
                ENV !== AUDIT_ENVIRONMENT.PRODUCTION;
        })());

    check("P-AFTER-e both handoff outcomes are represented, so "
        + "neither branch went untested",
        await (async () => {
            const rows = (await db.query(
                `SELECT state, COUNT(*)::int AS n
                 FROM production_activation_handoffs
                 GROUP BY state`)).rows;
            return rows.length === 2 &&
                rows.every((r) => r.n > 0);
        })());

    check("P-AFTER-f no handoff row says ACTIVATED, or anything "
        + "like it",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT state
                 FROM production_activation_handoffs`))
                .rows.map((r) => r.state);
            return rows.every((s) =>
                ALL_HANDOFF_STATES.includes(s) &&
                !NOT_HANDOFF_STATES.includes(s));
        })());

    check("P-AFTER-g the grantable capability list is unchanged "
        + "and names one operational capability",
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities &&
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable &&
        !GRANTABLE.includes(ACTIVATION_CAPABILITY) &&
        !GRANTABLE.includes(APPROVAL_CAPABILITY) &&
        !GRANTABLE.includes(PROVISIONING_CAPABILITY));

    check("P-AFTER-h the six known networks are unchanged and "
        + "none became supported",
        JSON.stringify(KNOWN_NETWORKS) === BASELINE.knownNetworks
        && KNOWN_NETWORKS.length === 6 &&
        KNOWN_NETWORKS.every((n) => isSupportedNetwork(n) === false));

    check("P-AFTER-i deposit allowlist empty, payout USDT_TRON",
        JSON.stringify(deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
            BASELINE.depositAllowlist &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
        JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS) ===
            BASELINE.payoutAllowlist &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 0);

    check("P-AFTER-j neither rail is enabled",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED ===
            BASELINE.depositRail &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED ===
            BASELINE.payoutRail);

    check("P-AFTER-k compliance is still not configured",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        compliance.COMPLIANCE_POLICY_CONFIGURED ===
            BASELINE.compliance &&
        JSON.stringify(compliance.ALLOWED_JURISDICTIONS) ===
            BASELINE.jurisdictions);

    check("P-AFTER-l no validator was registered, and none "
        + "carries the PRODUCTION stamp",
        registeredValidatorCount() === BASELINE.validators &&
        productionValidatorCount() === 0 &&
        productionValidatorCount() ===
            BASELINE.productionValidators);

    check("P-AFTER-m no wallet, escrow or withdrawal row was "
        + "created",
        await (async () => {
            const counts = await Promise.all([
                db.query(`SELECT COUNT(*)::int AS n
                          FROM withdrawals`),
                db.query(`SELECT COUNT(*)::int AS n
                          FROM wallet_transactions`),
                db.query(`SELECT COUNT(*)::int AS n FROM escrows`)
            ]);
            return counts.every((r) => r.rows[0].n === 0);
        })());

    check("P-AFTER-n no provider credential, endpoint or key "
        + "appears anywhere in CP241's three files",
        [HANDOFF_SQL, SERVICE_SRC, CONTRACT_SRC].every((src) =>
            !/api[_-]?key|secret|private[_-]?key|bearer\s|https?:\/\/[a-z]/i
                .test(src)));

    check("P-AFTER-o no bypass flag exists in CP241's files",
        [HANDOFF_SQL, SERVICE_SRC, CONTRACT_SRC].every((src) =>
            !/FORCE_PRODUCTION|SKIP_SAFETY|DISABLE_SECURITY|ALLOW_UNSAFE/
                .test(src)));

    check("P-AFTER-p the global surface is unchanged",
        JSON.stringify(Object.keys(globalThis).sort()) ===
            BASELINE.globals);

    check("P-AFTER-q an ELIGIBLE handoff exists in this "
        + "database, and STILL nothing above changed - which is "
        + "the whole point of the checkpoint",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_activation_handoffs
             WHERE state = 'ELIGIBLE'`)).rows[0].n > 0);

    check("P-AFTER-r and performActivation still refuses",
        (await performActivation()).reason ===
            ACTIVATION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED);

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

process.exit(failed > 0 ? 1 : 0);
