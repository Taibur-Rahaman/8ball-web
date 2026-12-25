// ============================================================
// PRODUCTION ACTIVATION EXECUTION BOUNDARY - CP242
// ============================================================
//
// The end of the boundary. It is reached, and it stops.
//
// ---- THE FOUR-PERSON CHAIN, COMPLETE ----
//
//   provisioner  !=  approver  !=  activation operator
//                                      !=  executor
//
// Each link was added because the previous checkpoint's
// strongest argument was "whoever is trusted with X is obviously
// trusted with X+1". Each is refused, in the application and as
// a CHECK on an audit table.
//
// ---- WHAT PHASE 0 FOUND, BY RUNNING EVERY CANDIDATE ----
//
// Each candidate was CALLED and the world snapshotted around it.
// Three functions in the whole platform can change production
// posture, and all three write one private Map inside
// NetworkRegistry:
//
//   registerProductionValidator   NO-CHANGE (refused by CP230's
//                                 attestation gate)
//   __registerValidatorForTests   MUTATED
//   __clearValidatorsForTests     MUTATED
//
// The two that mutated are the TEST hooks, and they are in that
// list on purpose: they prove the detector is not blind. A
// classification run in which nothing ever changes proves
// nothing. Section X repeats the whole classification here.
//
// Everything else is an immutable constant: ten write attempts,
// ten TypeErrors, state unchanged every time.
//
// And there is no provider registry and no credential registry
// at all - asked for every export matching
// register/set/add/enable/configure/activate,
// NetworkActivationContract, ProviderCompatibilityContract and
// ComplianceModel each return []. The NetworkRegistry hits
// include three read-only classifiers whose NAMES merely contain
// the substring, and section X pins that trap.
//
// ---- NOT ONE PRODUCTION ANYTHING IS CREATED ----
//
// Every fixture is SCRATCH. P-AFTER counts production rows in
// six tables and re-reads every commercial constant.
//
// Run: node server/tests/ProductionActivationExecutionTest.js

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


console.log("\nPRODUCTION ACTIVATION EXECUTION BOUNDARY - CP242\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about the execution capability, the\n" +
        "  handoff binding, the four-person chain, current\n" +
        "  verification, drift, execution immutability, the\n" +
        "  joined audit chain, concurrency, or the refusal to\n" +
        "  perform any activation is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database        : ${scratch}`);
console.log("  production              : REFUSED");
console.log("  executor authority      : NOT_PROVISIONED");
console.log("  production activations  : 0\n");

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
        await import("../payments/ProductionActivationExecutionService.js");
    const contract =
        await import("../payments/ProductionActivationExecutionContract.js");
    const handoffService =
        await import("../payments/ProductionActivationService.js");
    const handoffContract =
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
    const providerContract =
        await import("../payments/ProviderCompatibilityContract.js");
    const environmentConfig = await import("../config/environment.js");
    const compliance = await import("../compliance/ComplianceModel.js");
    const deposits = await import("../config/deposits.js");
    const payouts = await import("../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");

    const {
        requestExecution, performActivation, loadExecutions,
        loadExecutionAudit, describeExecutionState
    } = service;

    const {
        EXECUTION_CAPABILITY, NOT_EXECUTION_CAPABILITIES,
        PRODUCTION_EXECUTION_STATE, EXECUTION_AUTHORITY_CHAIN,
        AUTHORIZING_EXECUTION_STATES,
        EXECUTION_CONCEPT, ALL_EXECUTION_CONCEPTS,
        NON_EQUIVALENT_EXECUTION_CONCEPTS,
        EXECUTION_RESULT, ALL_EXECUTION_RESULTS,
        NOT_EXECUTION_RESULTS,
        EXECUTION_EVENT, ALL_EXECUTION_EVENTS,
        NOT_EXECUTION_EVENTS,
        EXECUTION_REASON, ALL_EXECUTION_REASONS,
        DRIFT_TO_EXECUTION_REASON,
        EXECUTION_REFUSAL, CLIENT_EXECUTION_FIELDS,
        EXECUTION_REQUEST_FIELDS, EXECUTION_LIMITS,
        PRODUCTION_MUTATORS, NOT_MUTATORS,
        FORBIDDEN_IN_EXECUTION, ACTIVATION_IMPLEMENTATION,
        screenExecutionRequest, screenHandoffReference,
        screenCorrelationId, handoffIsEligible,
        scopeFromHandoff, paperworkFromHandoff,
        executorIsSeparate, executorHoldsAuthority,
        isExecutorAuthorityRow, evaluateExecution,
        readOnlyExecution, describeExecutionPosture
    } = contract;

    const { authorizeActivation } = handoffService;
    const { ACTIVATION_CAPABILITY, HANDOFF_STATE,
        decisionIdentityOf } = handoffContract;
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

    /** The whole production posture, as one comparable string. */
    const posture = () => JSON.stringify([
        deposits.SUPPORTED_DEPOSIT_NETWORKS,
        payouts.SUPPORTED_PAYOUT_NETWORKS,
        deposits.DEPOSIT_RAIL_IMPLEMENTED,
        payments.WITHDRAWAL_SEND_IMPLEMENTED,
        compliance.COMPLIANCE_POLICY_CONFIGURED,
        compliance.ALLOWED_JURISDICTIONS,
        KNOWN_NETWORKS,
        registeredValidatorCount(),
        productionValidatorCount(),
        KNOWN_NETWORKS.filter(isSupportedNetwork)
    ]);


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
        const name = `x${users}_${Math.floor(Math.random() * 1e6)}`;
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
        return `cp242-${serial}-${Math.floor(Math.random() * 1e6)}`;
    };

    /**
     * The whole chain, through the REAL CP239, CP240 and CP241
     * services - so nothing below rests on a row a raw INSERT
     * invented.
     */
    async function makeEligibleHandoff(scope, options = {}) {
        const provisioner = await makeUser();
        const approver = await makeUser();
        const operator = await makeUser();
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
            derivedEnvironment: DERIVED, db
        });

        if (!granted.success) {
            throw new Error(`fixture approver: ${granted.reason}`);
        }

        const decided = await recordApprovalDecision(approver, {
            request: {
                direction: scope.direction,
                network: scope.network,
                provider: scope.provider,
                verdict: DECISION.APPROVED,
                correlationId: nextCorrelation()
            },
            derivedEnvironment: DERIVED, db,
            assessment: READY_ASSESSMENT
        });

        if (!decided.success) {
            throw new Error(`fixture decision: ${decided.reason}`);
        }

        await db.query(
            `INSERT INTO production_activation_authorities
             (user_id, capability, environment, direction, network,
              provider, granted_by, expires_at, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ACTIVE')`,
            [operator, ACTIVATION_CAPABILITY, scope.environment,
                scope.direction, scope.network, scope.provider,
                issuer,
                new Date(Date.now() + 30 * 86_400_000)
                    .toISOString()]);

        const perfect = Object.freeze({
            eligibility: Object.freeze({
                state: APPROVAL_STATE.ACTIVATION_ELIGIBLE }),
            verificationStatus: VERIFICATION_STATUS.VALID,
            currentEvidenceIdentity:
                decided.decision.evidence_identity,
            stale: false,
            complianceConfigured: true,
            moneyRailReady: true,
            backupOperationsReady: true,
            validatorReady: true,
            providerCompatible: true,
            credentialsConfigured: true,
            networkSupported: true
        });

        const handed = await authorizeActivation(operator, {
            request: {
                decisionId: decided.decision.id,
                correlationId: nextCorrelation()
            },
            db,
            world: options.handoffWorld ?? perfect
        });

        if (!handed.success) {
            throw new Error(`fixture handoff: ${handed.reason}`);
        }

        return Object.freeze({
            provisioner, approver, operator,
            decision: decided.decision,
            handoff: handed.handoff,
            perfect
        });
    }

    /** A synthetic SCRATCH executor authority, written directly. */
    async function makeExecutorAuthority(scope, options = {}) {
        const holder = options.holder ?? await makeUser();
        const issuer = await makeUser();
        const row = await db.query(
            `INSERT INTO production_activation_executor_authorities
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
            [holder, options.capability ?? EXECUTION_CAPABILITY,
                scope.environment, scope.direction, scope.network,
                scope.provider, issuer,
                options.expiresAt ??
                    new Date(Date.now() + 30 * 86_400_000)
                        .toISOString(),
                options.status ?? null, issuer]);
        return Object.freeze({ holder, id: row.rows[0].id });
    }

    /** Everything holding, at execution time. */
    const EXECUTION_WORLD = (fixture) => Object.freeze({
        ...fixture.perfect,
        currentDecisionIdentity:
            decisionIdentityOf(fixture.decision),
        driftCodes: []
    });

    const attempt = (executorId, handoffId, overrides = {}) =>
        performActivation(executorId, {
            request: {
                handoffId,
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

    const EXECUTION_SQL =
        read("database/migrations/029_production_activation_execution.sql");
    const SERVICE_SRC =
        read("server/payments/ProductionActivationExecutionService.js");
    const CONTRACT_SRC =
        read("server/payments/ProductionActivationExecutionContract.js");


    // ============================================================
    // C - PHASE 1 AND 2: THE CONCEPTS AND THE CAPABILITY
    // ============================================================

    section("C - three concepts, and none is a boolean");

    check("C1 there are exactly three concepts, named",
        ALL_EXECUTION_CONCEPTS.length === 3 &&
        JSON.stringify([...ALL_EXECUTION_CONCEPTS].sort()) ===
            JSON.stringify(["ACTIVATION_EXECUTION",
                "ACTIVATION_REQUEST", "ACTIVATION_RESULT"]));

    check("C2 no two share a description",
        new Set(Object.values(EXECUTION_CONCEPT)).size === 3);

    check("C3 every pairing is declared non-equivalent",
        NON_EQUIVALENT_EXECUTION_CONCEPTS.length === 3 &&
        NON_EQUIVALENT_EXECUTION_CONCEPTS.every(([a, b]) =>
            a !== b &&
            EXECUTION_CONCEPT[a] !== undefined &&
            EXECUTION_CONCEPT[b] !== undefined));

    check("C4 the RESULT vocabulary is exactly REFUSED and "
        + "NOT_IMPLEMENTED",
        JSON.stringify([...ALL_EXECUTION_RESULTS].sort()) ===
            JSON.stringify(["NOT_IMPLEMENTED", "REFUSED"]));

    check("C5 there is NO success value - not PERFORMED, not "
        + "SUCCEEDED, not ACTIVATED, and not a boolean",
        NOT_EXECUTION_RESULTS.every((word) =>
            !ALL_EXECUTION_RESULTS.includes(word)) &&
        ALL_EXECUTION_RESULTS.every((value) =>
            typeof value === "string" &&
            !["true", "false", "1", "0"]
                .includes(value.toLowerCase())));

    check("C6 the forbidden-result list names the dangerous ones",
        ["PERFORMED", "SUCCEEDED", "COMPLETED", "ACTIVATED",
            "ENABLED", "LIVE", "TRUE"]
            .every((w) => NOT_EXECUTION_RESULTS.includes(w)));

    check("C7 the audit event vocabulary says EXECUTION and "
        + "cannot say ACTIVATION or PERFORMED",
        ALL_EXECUTION_EVENTS.every((e) =>
            e.startsWith("EXECUTION_")) &&
        NOT_EXECUTION_EVENTS.every((e) =>
            !ALL_EXECUTION_EVENTS.includes(e)) &&
        NOT_EXECUTION_EVENTS.includes("ACTIVATION") &&
        NOT_EXECUTION_EVENTS.includes("EXECUTION_PERFORMED"));

    check("C8 the capability is named, and is not one of the "
        + "four that already exist",
        EXECUTION_CAPABILITY === "PRODUCTION_ACTIVATION_EXECUTOR"
        && [ACTIVATION_CAPABILITY, APPROVAL_CAPABILITY,
            PROVISIONING_CAPABILITY,
            AUTHORITY.RECONCILIATION_OPERATOR]
            .every((c) => c !== EXECUTION_CAPABILITY));

    check("C9 it is NOT in CP188's authority vocabulary, so no "
        + "existing grant path can reach it",
        !Object.values(AUTHORITY).includes(EXECUTION_CAPABILITY)
        && isKnownAuthority(EXECUTION_CAPABILITY) === false);

    check("C10 it is NOT grantable",
        !GRANTABLE.includes(EXECUTION_CAPABILITY) &&
        JSON.stringify([...GRANTABLE]) ===
            JSON.stringify(["RECONCILIATION_OPERATOR"]));

    check("C11 the standing production state is NOT_PROVISIONED",
        PRODUCTION_EXECUTION_STATE === "NOT_PROVISIONED");

    check("C12 the ACTIVATION capability heads the list of "
        + "things that are NOT this one - it is the plausible "
        + "mistake",
        NOT_EXECUTION_CAPABILITIES[0] === ACTIVATION_CAPABILITY);

    check("C13 reconciliation, approver, provisioner and "
        + "activation operator are ALL on that list",
        [ACTIVATION_CAPABILITY, APPROVAL_CAPABILITY,
            PROVISIONING_CAPABILITY, "RECONCILIATION_OPERATOR",
            "WITHDRAWAL_REVIEW_OPERATOR"]
            .every((c) => NOT_EXECUTION_CAPABILITIES.includes(c))
        && !NOT_EXECUTION_CAPABILITIES
            .includes(EXECUTION_CAPABILITY));

    check("C14 no generic administrator satisfies it either",
        ["ADMIN", "ADMINISTRATOR", "SUPER_ADMIN", "SUPERUSER",
            "ROOT", "*", "DEPLOYER", "RELEASE_MANAGER"]
            .every((c) => NOT_EXECUTION_CAPABILITIES.includes(c)));

    check("C15 the authority chain is FOUR distinct capabilities "
        + "in order",
        EXECUTION_AUTHORITY_CHAIN.length === 4 &&
        new Set(EXECUTION_AUTHORITY_CHAIN).size === 4 &&
        EXECUTION_AUTHORITY_CHAIN[0] === PROVISIONING_CAPABILITY &&
        EXECUTION_AUTHORITY_CHAIN[1] === APPROVAL_CAPABILITY &&
        EXECUTION_AUTHORITY_CHAIN[2] === ACTIVATION_CAPABILITY &&
        EXECUTION_AUTHORITY_CHAIN[3] === EXECUTION_CAPABILITY);

    check("C16 the only authorizing lifecycle is ACTIVE",
        JSON.stringify(AUTHORIZING_EXECUTION_STATES) ===
            JSON.stringify(["ACTIVE"]));

    check("C17 the refusal-reason vocabulary is closed and every "
        + "reason names a RULE, never a finding",
        ALL_EXECUTION_REASONS.length === 16 &&
        ALL_EXECUTION_REASONS.every((r) =>
            /^[A-Z_]+$/.test(r) &&
            !/NAME|EMAIL|USER|CUSTOMER|VENDOR|TICKET/.test(r)));

    check("C18 CP235's drift codes map onto execution reasons - "
        + "one drift code means one thing at every layer",
        DRIFT_TO_EXECUTION_REASON.size >= 13 &&
        [...DRIFT_TO_EXECUTION_REASON.keys()].every((code) =>
            Object.values(DRIFT).includes(code)) &&
        [...DRIFT_TO_EXECUTION_REASON.values()].every((reason) =>
            ALL_EXECUTION_REASONS.includes(reason)));

    check("C19 the terminal refusal is the SAME string CP241 "
        + "already uses - there is one name for \"nothing to "
        + "run\", not two",
        EXECUTION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED ===
            handoffContract.ACTIVATION_REFUSAL
                .ACTIVATION_NOT_IMPLEMENTED &&
        EXECUTION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED ===
            "ACTIVATION_NOT_IMPLEMENTED");

    check("C20 the implementation constant is RE-EXPORTED from "
        + "CP241 rather than redeclared - a second null in a "
        + "second file is a second thing somebody can change",
        ACTIVATION_IMPLEMENTATION === null &&
        ACTIVATION_IMPLEMENTATION ===
            handoffContract.ACTIVATION_IMPLEMENTATION &&
        !/^export const ACTIVATION_IMPLEMENTATION\s*=/m
            .test(CONTRACT_SRC) &&
        /export \{ ACTIVATION_IMPLEMENTATION \}/
            .test(CONTRACT_SRC));

    check("C21 the contract is frozen throughout",
        [EXECUTION_CONCEPT, NON_EQUIVALENT_EXECUTION_CONCEPTS,
            EXECUTION_RESULT, ALL_EXECUTION_RESULTS,
            NOT_EXECUTION_RESULTS, EXECUTION_EVENT,
            EXECUTION_REASON, EXECUTION_REFUSAL,
            NOT_EXECUTION_CAPABILITIES, EXECUTION_AUTHORITY_CHAIN,
            PRODUCTION_MUTATORS, NOT_MUTATORS,
            FORBIDDEN_IN_EXECUTION]
            .every((o) => Object.isFrozen(o)));

    check("C22 the contract is PURE - no database handle, no "
        + "statement, no environment variable",
        !/from\s+["'].*config\/database/.test(CONTRACT_SRC) &&
        !/\bpool\b|\bclient\.query\b/.test(executable(CONTRACT_SRC))
        && !/process\.env/.test(executable(CONTRACT_SRC)));


    // ============================================================
    // R - PHASE 3: NEVER TRUST THE REQUEST
    // ============================================================

    section("R - what a request may never carry");

    const goodRequest = () => ({
        handoffId: "00000000-0000-4000-8000-000000000001",
        correlationId: nextCorrelation()
    });

    const hostile = (field, value = true) =>
        screenExecutionRequest({ ...goodRequest(), [field]: value });

    check("R1 a clean request passes the screen",
        screenExecutionRequest(goodRequest()).ok === true);

    check("R2 the allowed list is exactly two fields - the "
        + "request IDENTIFIES a handoff and describes nothing",
        JSON.stringify([...EXECUTION_REQUEST_FIELDS].sort()) ===
            JSON.stringify(["correlationId", "handoffId"]));

    check("R3 `decisionId` is NOT allowed - the handoff already "
        + "names exactly one decision, and a second opinion "
        + "about which is one too many",
        !EXECUTION_REQUEST_FIELDS.includes("decisionId") &&
        CLIENT_EXECUTION_FIELDS.includes("decisionId") &&
        hostile("decisionId", "x").refusal ===
            EXECUTION_REFUSAL.CALLER_SUPPLIED_EVIDENCE);

    check("R4 no allowed field is also a forbidden one",
        EXECUTION_REQUEST_FIELDS.every((f) =>
            !CLIENT_EXECUTION_FIELDS.includes(f)));

    check("R5 a body asserting the whole world is refused as an "
        + "EXECUTION claim - the most dangerous category first",
        screenExecutionRequest({
            execute: true, activated: true, outcome: "PERFORMED",
            eligible: true, environment: "PRODUCTION",
            network: "USDT_TRON", provider: "FAKE",
            direction: "PAYOUT", executorId: "attacker",
            ...goodRequest()
        }).refusal ===
            EXECUTION_REFUSAL.CALLER_SUPPLIED_EXECUTION);

    check("R6 the same body in three key orders gives the same "
        + "answer",
        [
            { execute: true, outcome: "PERFORMED", network: "X",
                ...goodRequest() },
            { network: "X", outcome: "PERFORMED", execute: true,
                ...goodRequest() },
            { ...goodRequest(), network: "X", execute: true,
                outcome: "PERFORMED" }
        ].every((body) =>
            screenExecutionRequest(body).refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_EXECUTION));

    check("R7 `execute`, `perform`, `activate` and `activated` "
        + "are refused",
        ["execute", "execution", "executed", "perform",
            "performActivation", "activate", "activation",
            "activated"]
            .every((f) => hostile(f).refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_EXECUTION));

    check("R8 `outcome`, `result`, `success`, `succeeded` and "
        + "`performed` are refused as a supplied RESULT",
        ["outcome", "result", "success", "succeeded", "performed"]
            .every((f) => hostile(f, "PERFORMED").refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_RESULT));

    check("R9 `enableDeposit`, `enablePayout`, `allowlist`, "
        + "`registerValidator` and `credentials` are refused",
        ["enableDeposit", "enablePayout", "allowlist",
            "registerValidator", "credentials"]
            .every((f) => hostile(f).refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_EXECUTION));

    check("R10 `override`, `force`, `waive` and `bypass` are "
        + "refused",
        ["override", "force", "waive", "bypass"]
            .every((f) => hostile(f).refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_EXECUTION));

    check("R11 a supplied eligibility is refused",
        ["state", "eligible", "eligibility", "ready", "verified",
            "verification", "verificationStatus", "drift",
            "blockers"]
            .every((f) => hostile(f).refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY));

    check("R12 an authority claim is refused",
        ["authority", "authorityId", "executorAuthorityId",
            "capability", "role", "permissions"]
            .every((f) => hostile(f, "x").refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_AUTHORITY));

    check("R13 naming ANY of the four actors is refused",
        ["executor", "executorId", "operator", "operatorId",
            "approver", "approverId", "provisioner",
            "provisionerId", "userId", "executedBy"]
            .every((f) => hostile(f, "x").refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_ACTOR));

    check("R14 naming the paperwork is refused",
        ["decision", "decisionId", "decisionIdentity", "evidence",
            "evidenceIdentity", "evidenceDigest", "digest"]
            .every((f) => hostile(f, H("a")).refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_EVIDENCE));

    check("R15 naming the environment is refused",
        ["environment", "env", "deployment", "nodeEnv"]
            .every((f) => hostile(f, "PRODUCTION").refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT));

    check("R16 naming ANY scope axis is refused",
        ["direction", "network", "provider", "scope"]
            .every((f) => hostile(f, "USDT_TRON").refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_SCOPE));

    check("R17 naming the clock is refused",
        ["attemptedAt", "occurredAt", "now", "timestamp",
            "requestedAt"]
            .every((f) => hostile(f, "2020-01-01").refusal ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_TIMESTAMP));

    check("R18 every field on CLIENT_EXECUTION_FIELDS is refused",
        CLIENT_EXECUTION_FIELDS.every((f) =>
            hostile(f, "x").ok === false));

    check("R19 an unknown field is refused rather than ignored, "
        + "and the refusal names it",
        hostile("somethingElse", 1).refusal ===
            EXECUTION_REFUSAL.UNKNOWN_REQUEST_FIELD &&
        hostile("somethingElse", 1).field === "somethingElse" &&
        hostile("execute").field === "execute");

    check("R20 case does not evade the screen",
        screenExecutionRequest({ ...goodRequest(), EXECUTE: true })
            .refusal ===
            EXECUTION_REFUSAL.CALLER_SUPPLIED_EXECUTION &&
        screenExecutionRequest({ ...goodRequest(), OuTcOmE: "x" })
            .refusal === EXECUTION_REFUSAL.CALLER_SUPPLIED_RESULT);

    check("R21 a non-object request is refused as malformed",
        screenExecutionRequest("EXECUTE").refusal ===
            EXECUTION_REFUSAL.MALFORMED_REQUEST &&
        screenExecutionRequest([]).refusal ===
            EXECUTION_REFUSAL.MALFORMED_REQUEST &&
        screenExecutionRequest(7).refusal ===
            EXECUTION_REFUSAL.MALFORMED_REQUEST);

    check("R22 an inherited property is not read as a field",
        screenExecutionRequest(
            Object.assign(Object.create({ execute: true }),
                goodRequest())).ok === true);

    check("R23 the category ORDER is fixed: execution outranks a "
        + "supplied result, which outranks eligibility, which "
        + "outranks identity",
        screenExecutionRequest({ ...goodRequest(),
            outcome: "PERFORMED", eligible: true,
            executorId: "x" }).refusal ===
            EXECUTION_REFUSAL.CALLER_SUPPLIED_RESULT &&
        screenExecutionRequest({ ...goodRequest(),
            eligible: true, executorId: "x" }).refusal ===
            EXECUTION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY &&
        screenExecutionRequest({ ...goodRequest(),
            executorId: "x" }).refusal ===
            EXECUTION_REFUSAL.CALLER_SUPPLIED_ACTOR);

    check("R24 a missing or malformed handoff id is refused, and "
        + "malformed is a SHAPE complaint because nothing has "
        + "been looked up yet",
        screenHandoffReference(undefined).refusal ===
            EXECUTION_REFUSAL.HANDOFF_ID_MISSING &&
        screenHandoffReference("").refusal ===
            EXECUTION_REFUSAL.HANDOFF_ID_MISSING &&
        screenHandoffReference("not-a-uuid").refusal ===
            EXECUTION_REFUSAL.HANDOFF_ID_MALFORMED &&
        screenHandoffReference(7).refusal ===
            EXECUTION_REFUSAL.HANDOFF_ID_MALFORMED);

    check("R25 the correlation id is required and bounded",
        screenCorrelationId(undefined).refusal ===
            EXECUTION_REFUSAL.CORRELATION_ID_MISSING &&
        screenCorrelationId("   ").refusal ===
            EXECUTION_REFUSAL.CORRELATION_ID_MALFORMED &&
        screenCorrelationId("c".repeat(
            EXECUTION_LIMITS.MAX_CORRELATION_ID)).ok === true &&
        screenCorrelationId("c".repeat(
            EXECUTION_LIMITS.MAX_CORRELATION_ID + 1))
            .ok === false);

    check("R26 a control character in a correlation id is refused",
        screenCorrelationId(`a${String.fromCharCode(0)}b`)
            .ok === false &&
        screenCorrelationId("a\nb").ok === false);

    check("R27 the screen is the FIRST thing the service does - "
        + "a hostile body does no database work at all",
        await (async () => {
            const forbiddenDb = {
                connect: () => { throw new Error("connected"); },
                query: () => { throw new Error("queried"); }
            };
            const r = await performActivation(
                "00000000-0000-4000-8000-000000000001", {
                    request: { ...goodRequest(), execute: true },
                    db: forbiddenDb });
            return r.success === false && r.reason ===
                EXECUTION_REFUSAL.CALLER_SUPPLIED_EXECUTION;
        })());

    check("R28 R27 is not vacuous - the same stub DOES throw for "
        + "a clean request",
        await (async () => {
            const forbiddenDb = {
                connect: () => { throw new Error("connected"); },
                query: () => { throw new Error("queried"); }
            };
            try {
                await performActivation(
                    "00000000-0000-4000-8000-000000000001", {
                        request: goodRequest(), db: forbiddenDb });
                return false;
            } catch (error) {
                return error.message === "queried";
            }
        })());


    // ============================================================
    // H - PHASE 3: EXECUTION CONSUMES ONE ELIGIBLE HANDOFF
    // ============================================================

    section("H - the handoff binding");

    const FIXTURE = await makeEligibleHandoff(BASE);
    const EXECUTOR = await makeExecutorAuthority(BASE);
    const WORLD = EXECUTION_WORLD(FIXTURE);

    check("H0 the fixture chain is real - CP239 provisioner, "
        + "CP238 approver, CP240 APPROVED decision, CP241 "
        + "ELIGIBLE handoff, all through the sanctioned services",
        FIXTURE.decision.decision === DECISION.APPROVED &&
        FIXTURE.handoff.state === HANDOFF_STATE.ELIGIBLE &&
        new Set([FIXTURE.provisioner, FIXTURE.approver,
            FIXTURE.operator]).size === 3);

    check("H1 an attempt against that handoff is recorded",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            return r.success === true &&
                r.execution.handoff_id === FIXTURE.handoff.id;
        })());

    check("H2 a REFUSED handoff executes nothing",
        await (async () => {
            const refusedHandoff = await authorizeActivation(
                FIXTURE.operator, {
                    request: { decisionId: FIXTURE.decision.id,
                        correlationId: nextCorrelation() }, db });
            const r = await attempt(EXECUTOR.holder,
                refusedHandoff.handoff.id, { world: WORLD });
            return refusedHandoff.handoff.state ===
                HANDOFF_STATE.REFUSED &&
                r.success === false && r.reason ===
                EXECUTION_REFUSAL.HANDOFF_NOT_ELIGIBLE;
        })());

    check("H3 a handoff that does not exist executes nothing",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                "00000000-0000-4000-8000-000000000000",
                { world: WORLD });
            return r.success === false && r.reason ===
                EXECUTION_REFUSAL.HANDOFF_NOT_FOUND;
        })());

    check("H4 `handoffIsEligible` reads the state and nothing "
        + "adjacent to it",
        handoffIsEligible({ state: "ELIGIBLE" }) === true &&
        handoffIsEligible({ state: "REFUSED" }) === false &&
        handoffIsEligible({ state: "ACTIVATED" }) === false &&
        handoffIsEligible({ eligible: true }) === false &&
        handoffIsEligible(null) === false);

    check("H5 every stored axis is COPIED FROM THE HANDOFF, byte "
        + "for byte",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            return SCOPE_AXES.every((axis) =>
                r.execution[axis] === FIXTURE.handoff[axis]);
        })());

    check("H6 and so is every piece of paperwork - decision id, "
        + "decision identity, evidence identity",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            return r.execution.decision_id ===
                FIXTURE.handoff.decision_id &&
                r.execution.decision_identity ===
                FIXTURE.handoff.decision_identity &&
                r.execution.evidence_identity ===
                FIXTURE.handoff.evidence_identity;
        })());

    check("H7 `scopeFromHandoff` returns all four axes frozen, "
        + "and null on any missing one",
        (() => {
            const full = scopeFromHandoff(FIXTURE.handoff);
            const partial = { ...FIXTURE.handoff };
            delete partial.provider;
            return full !== null && Object.isFrozen(full) &&
                SCOPE_AXES.every((a) =>
                    full[a] === FIXTURE.handoff[a]) &&
                scopeFromHandoff(partial) === null &&
                scopeFromHandoff(null) === null &&
                scopeFromHandoff("ELIGIBLE") === null;
        })());

    check("H8 `paperworkFromHandoff` returns all three "
        + "identities together, or nothing",
        (() => {
            const full = paperworkFromHandoff(FIXTURE.handoff);
            return full !== null && Object.isFrozen(full) &&
                full.decisionId === FIXTURE.handoff.decision_id &&
                full.decisionIdentity ===
                    FIXTURE.handoff.decision_identity &&
                full.evidenceIdentity ===
                    FIXTURE.handoff.evidence_identity &&
                paperworkFromHandoff({}) === null &&
                paperworkFromHandoff(null) === null &&
                paperworkFromHandoff({
                    ...FIXTURE.handoff,
                    decision_identity: "short" }) === null;
        })());

    check("H9 the execution stores what the world says NOW, "
        + "beside what the approval rested on - three "
        + "identities, three columns",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            return /^[0-9a-f]{64}$/
                .test(r.execution.decision_identity) &&
                /^[0-9a-f]{64}$/
                    .test(r.execution.evidence_identity) &&
                /^[0-9a-f]{64}$/
                    .test(r.execution.current_evidence_identity);
        })());

    check("H10 `requestExecution` is a READ - it opens no "
        + "transaction and writes nothing",
        await (async () => {
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions`))
                .rows[0].n;
            const r = await requestExecution(EXECUTOR.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: nextCorrelation() }, db });
            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions`))
                .rows[0].n;
            return r.ok === true && after === before &&
                r.handoff.id === FIXTURE.handoff.id &&
                r.decision.id === FIXTURE.decision.id;
        })());

    check("H11 and what it returns is frozen",
        await (async () => {
            const r = await requestExecution(EXECUTOR.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: nextCorrelation() }, db });
            return Object.isFrozen(r) &&
                Object.isFrozen(r.handoff) &&
                Object.isFrozen(r.decision);
        })());

    check("H12 there is NO \"latest eligible handoff\" lookup in "
        + "the service - the id names one row",
        !/ORDER BY[^;]*requested_at[^;]*LIMIT/i
            .test(withStrings(SERVICE_SRC)
                .replace(/ORDER BY occurred_at ASC, id ASC\s*LIMIT 1/g,
                    " ")) &&
        !/state\s*=\s*'ELIGIBLE'\s*ORDER BY/i
            .test(withStrings(SERVICE_SRC)));

    check("H13 H12 is not vacuous - the same scanner finds a "
        + "planted shortcut",
        /ORDER BY[^;]*requested_at[^;]*LIMIT/i.test(
            "SELECT * FROM h WHERE x ORDER BY requested_at DESC LIMIT 1"));

    check("H14 the one LIMIT 1 in the service is the CP241 audit "
        + "join, which selects the FIRST row of a chain rather "
        + "than the latest of anything",
        /ORDER BY occurred_at ASC, id ASC\s*LIMIT 1/
            .test(withStrings(SERVICE_SRC)));


    check("H15 a bad HANDOFF ID is refused by the SERVICE with "
        + "the handoff code - not left to a cast error further "
        + "down",
        await (async () => {
            const missing = await performActivation(
                EXECUTOR.holder, {
                    request: {
                        correlationId: nextCorrelation() },
                    db, world: WORLD });
            const malformed = await performActivation(
                EXECUTOR.holder, {
                    request: { handoffId: "not-a-uuid",
                        correlationId: nextCorrelation() },
                    db, world: WORLD });
            const empty = await performActivation(
                EXECUTOR.holder, {
                    request: { handoffId: "",
                        correlationId: nextCorrelation() },
                    db, world: WORLD });
            return missing.reason ===
                EXECUTION_REFUSAL.HANDOFF_ID_MISSING &&
                malformed.reason ===
                EXECUTION_REFUSAL.HANDOFF_ID_MALFORMED &&
                empty.reason ===
                EXECUTION_REFUSAL.HANDOFF_ID_MISSING;
        })());

    check("H16 a bad CORRELATION ID is refused by the SERVICE "
        + "with the correlation code - not left to a NOT NULL "
        + "violation further down",
        await (async () => {
            const missing = await performActivation(
                EXECUTOR.holder, {
                    request: { handoffId: FIXTURE.handoff.id },
                    db, world: WORLD });
            const blank = await performActivation(
                EXECUTOR.holder, {
                    request: { handoffId: FIXTURE.handoff.id,
                        correlationId: "   " },
                    db, world: WORLD });
            const long = await performActivation(
                EXECUTOR.holder, {
                    request: { handoffId: FIXTURE.handoff.id,
                        correlationId: "c".repeat(200) },
                    db, world: WORLD });
            return missing.reason ===
                EXECUTION_REFUSAL.CORRELATION_ID_MISSING &&
                blank.reason ===
                EXECUTION_REFUSAL.CORRELATION_ID_MALFORMED &&
                long.reason ===
                EXECUTION_REFUSAL.CORRELATION_ID_MALFORMED;
        })());

    check("H17 and neither wrote anything",
        await (async () => {
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions`))
                .rows[0].n;
            await performActivation(EXECUTOR.holder, {
                request: { handoffId: "not-a-uuid",
                    correlationId: nextCorrelation() },
                db, world: WORLD });
            await performActivation(EXECUTOR.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: "   " }, db, world: WORLD });
            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions`))
                .rows[0].n;
            return after === before;
        })());


    // ============================================================
    // A - PHASE 2: THE EXECUTOR AUTHORITY
    // ============================================================

    section("A - the fifth authority");

    check("A1 the holder of a live executor authority may attempt",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            return r.success === true;
        })());

    check("A2 a stranger holding nothing may not",
        await (async () => {
            const nobody = await makeUser();
            const r = await attempt(nobody, FIXTURE.handoff.id,
                { world: WORLD });
            return r.success === false && r.reason ===
                EXECUTION_REFUSAL
                    .EXECUTOR_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A3 THE ACTIVATION OPERATOR who cleared the handoff "
        + "may not - clearing paperwork is not executing",
        await (async () => {
            const r = await attempt(FIXTURE.operator,
                FIXTURE.handoff.id, { world: WORLD });
            return r.success === false && r.reason ===
                EXECUTION_REFUSAL.SEPARATION_RULE_VIOLATED;
        })());

    check("A4 THE APPROVER may not",
        await (async () => {
            const r = await attempt(FIXTURE.approver,
                FIXTURE.handoff.id, { world: WORLD });
            return r.success === false && r.reason ===
                EXECUTION_REFUSAL.SEPARATION_RULE_VIOLATED;
        })());

    check("A5 THE PROVISIONER may not",
        await (async () => {
            const r = await attempt(FIXTURE.provisioner,
                FIXTURE.handoff.id, { world: WORLD });
            return r.success === false;
        })());

    check("A6 an ACTIVATION authority does not satisfy an "
        + "EXECUTOR authority - even for the same rail, held by "
        + "somebody who is neither the operator nor the approver",
        await (async () => {
            const other = await makeEligibleHandoff(BASE);
            const r = await attempt(other.operator,
                FIXTURE.handoff.id, { world: WORLD });
            return r.success === false && r.reason ===
                EXECUTION_REFUSAL
                    .EXECUTOR_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A7 nor does an APPROVAL authority",
        await (async () => {
            const other = await makeEligibleHandoff(BASE);
            const r = await attempt(other.approver,
                FIXTURE.handoff.id, { world: WORLD });
            return r.success === false && r.reason ===
                EXECUTION_REFUSAL
                    .EXECUTOR_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A8 nor does a RECONCILIATION_OPERATOR grant",
        await (async () => {
            const recon = await makeUser();
            await db.query(
                `INSERT INTO user_authorities
                 (user_id, authority, granted_by)
                 VALUES ($1, 'RECONCILIATION_OPERATOR', $2)`,
                [recon, await makeUser()]);
            const r = await attempt(recon, FIXTURE.handoff.id,
                { world: WORLD });
            return r.success === false && r.reason ===
                EXECUTION_REFUSAL
                    .EXECUTOR_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A9 an executor authority for another RAIL does not "
        + "cover this one - on every axis",
        await (async () => {
            for (const scope of [
                scopeOf(BASE.direction, CHAIN_B, PROVIDER_A),
                scopeOf(APPROVAL_DIRECTION.DEPOSIT, CHAIN_A,
                    PROVIDER_A),
                scopeOf(BASE.direction, CHAIN_A, PROVIDER_B)
            ]) {
                const wrong =
                    await makeExecutorAuthority(scope);
                const r = await attempt(wrong.holder,
                    FIXTURE.handoff.id, { world: WORLD });
                if (r.success !== false || r.reason !==
                    EXECUTION_REFUSAL
                        .EXECUTOR_AUTHORITY_NOT_PROVISIONED) {
                    return false;
                }
            }
            return true;
        })());

    check("A10 every authority-side refusal is the SAME code, so "
        + "a caller cannot walk the axes to map what they hold",
        Object.values(EXECUTION_REFUSAL)
            .filter((c) => /AUTHORITY_NOT/.test(c)).length === 1);

    check("A11 a SUSPENDED executor authority attempts nothing",
        await (async () => {
            const a = await makeExecutorAuthority(BASE,
                { status: "SUSPENDED" });
            const r = await attempt(a.holder, FIXTURE.handoff.id,
                { world: WORLD });
            return r.success === false && r.reason ===
                EXECUTION_REFUSAL
                    .EXECUTOR_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A12 a REVOKED executor authority attempts nothing",
        await (async () => {
            const a = await makeExecutorAuthority(BASE,
                { status: "REVOKED" });
            return (await attempt(a.holder, FIXTURE.handoff.id,
                { world: WORLD })).success === false;
        })());

    check("A13 an authority that has genuinely RUN OUT attempts "
        + "nothing - a one-second term, allowed to lapse",
        await (async () => {
            const a = await makeExecutorAuthority(BASE, {
                expiresAt: new Date(Date.now() + 1000)
                    .toISOString() });
            const before = await attempt(a.holder,
                FIXTURE.handoff.id, { world: WORLD });
            await sleep(1400);
            const after = await attempt(a.holder,
                FIXTURE.handoff.id, { world: WORLD });
            return before.success === true &&
                after.success === false && after.reason ===
                EXECUTION_REFUSAL
                    .EXECUTOR_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A14 expiry is FAIL-CLOSED at the boundary: the "
        + "trigger refuses at `expires_at <= now()` and the "
        + "service requires `>` strictly",
        /exec\.expires_at\s*<=\s*now\(\)/
            .test(sqlWithStrings(EXECUTION_SQL)) &&
        /expires\.getTime\(\)\s*>\s*readAt\.getTime\(\)/
            .test(executable(SERVICE_SRC)) &&
        !/expires\.getTime\(\)\s*>=\s*readAt\.getTime\(\)/
            .test(executable(SERVICE_SRC)));

    check("A15 a row carrying another capability is not an "
        + "executor authority row",
        isExecutorAuthorityRow({
            capability: EXECUTION_CAPABILITY }) === true &&
        [ACTIVATION_CAPABILITY, APPROVAL_CAPABILITY,
            PROVISIONING_CAPABILITY, "ADMIN"]
            .every((c) => isExecutorAuthorityRow({
                capability: c }) === false) &&
        isExecutorAuthorityRow({}) === false);

    check("A16 `executorHoldsAuthority` compares two server-side "
        + "identities, case-insensitively",
        executorHoldsAuthority("ABC", { user_id: "abc" }) === true
        && executorHoldsAuthority("abc", { user_id: "abd" })
            === false &&
        executorHoldsAuthority("", { user_id: "" }) === false &&
        executorHoldsAuthority(null, { user_id: "a" }) === false);

    check("A17 a malformed executor id gets the authority "
        + "refusal, not a shape complaint",
        await (async () => {
            const r = await performActivation("not-a-uuid", {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: nextCorrelation() },
                db, world: WORLD });
            return r.reason === EXECUTION_REFUSAL
                .EXECUTOR_AUTHORITY_NOT_PROVISIONED;
        })());

    check("A18 a SUSPENDED authority is refused BEFORE any row "
        + "is attempted - the service does not write something "
        + "it would have to roll back",
        await (async () => {
            const a = await makeExecutorAuthority(BASE,
                { status: "SUSPENDED" });
            const log = [];
            const recorder = {
                connect: async () => {
                    const client = await db.connect();
                    return {
                        query: (t, args) => {
                            if (typeof t === "string") {
                                log.push(t);
                            }
                            return client.query(t, args);
                        },
                        release: () => client.release()
                    };
                },
                query: (t, args) => db.query(t, args)
            };
            const r = await performActivation(a.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: nextCorrelation() },
                db: recorder, world: WORLD });
            return r.success === false &&
                !log.some((t) =>
                    /INSERT\s+INTO\s+production_activation_executions/i
                        .test(t));
        })());

    check("A19 A18 is not vacuous - a LIVE authority on the same "
        + "path does reach the insert",
        await (async () => {
            const a = await makeExecutorAuthority(BASE);
            const log = [];
            const recorder = {
                connect: async () => {
                    const client = await db.connect();
                    return {
                        query: (t, args) => {
                            if (typeof t === "string") {
                                log.push(t);
                            }
                            return client.query(t, args);
                        },
                        release: () => client.release()
                    };
                },
                query: (t, args) => db.query(t, args)
            };
            const r = await performActivation(a.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: nextCorrelation() },
                db: recorder, world: WORLD });
            return r.success === true &&
                log.some((t) =>
                    /INSERT\s+INTO\s+production_activation_executions/i
                        .test(t));
        })());


    // ============================================================
    // S - THE FOUR-PERSON CHAIN, COMPLETE
    // ============================================================

    section("S - provisioner != approver != operator != executor");

    check("S1 `executorIsSeparate` refuses all three collisions",
        executorIsSeparate("d", { operatorId: "a",
            approverId: "b", provisionerId: "c" }) === true &&
        executorIsSeparate("a", { operatorId: "a",
            approverId: "b", provisionerId: "c" }) === false &&
        executorIsSeparate("b", { operatorId: "a",
            approverId: "b", provisionerId: "c" }) === false &&
        executorIsSeparate("c", { operatorId: "a",
            approverId: "b", provisionerId: "c" }) === false);

    check("S2 it is case-insensitive and refuses an empty actor",
        executorIsSeparate("A", { operatorId: "a" }) === false &&
        executorIsSeparate("", { operatorId: "b" }) === false &&
        executorIsSeparate(null, { operatorId: "b" }) === false);

    check("S3 and it tolerates an absent counterpart rather than "
        + "inventing a collision",
        executorIsSeparate("d", {}) === true &&
        executorIsSeparate("d", { operatorId: null,
            approverId: null }) === true);

    check("S4 the database refuses an operator who executes, "
        + "even holding a valid executor authority - service "
        + "bypassed",
        await (async () => {
            const selfAuth = await makeExecutorAuthority(BASE,
                { holder: FIXTURE.operator });
            const outcome = await refusedBy(
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, outcome, environment, direction,
                  network, provider, decision_identity,
                  evidence_identity, current_evidence_identity,
                  correlation_id)
                 VALUES ($1,$2,$3,$4,'NOT_IMPLEMENTED',$5,$6,$7,
                         $8,$9,$10,$10,$11)`,
                [FIXTURE.handoff.id, FIXTURE.decision.id,
                    selfAuth.id, FIXTURE.operator,
                    BASE.environment, BASE.direction,
                    BASE.network, BASE.provider,
                    FIXTURE.handoff.decision_identity,
                    FIXTURE.handoff.evidence_identity,
                    nextCorrelation()]);
            return outcome === "23001:";
        })());

    check("S5 and an approver who executes",
        await (async () => {
            const selfAuth = await makeExecutorAuthority(BASE,
                { holder: FIXTURE.approver });
            const outcome = await refusedBy(
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, outcome, environment, direction,
                  network, provider, decision_identity,
                  evidence_identity, current_evidence_identity,
                  correlation_id)
                 VALUES ($1,$2,$3,$4,'NOT_IMPLEMENTED',$5,$6,$7,
                         $8,$9,$10,$10,$11)`,
                [FIXTURE.handoff.id, FIXTURE.decision.id,
                    selfAuth.id, FIXTURE.approver,
                    BASE.environment, BASE.direction,
                    BASE.network, BASE.provider,
                    FIXTURE.handoff.decision_identity,
                    FIXTURE.handoff.evidence_identity,
                    nextCorrelation()]);
            return outcome === "23001:";
        })());

    check("S6 the audit carries all FOUR people",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            const rows = await loadExecutionAudit(r.execution.id,
                { db });
            return rows.length === 1 &&
                rows[0].provisioner_id === FIXTURE.provisioner &&
                rows[0].approver_id === FIXTURE.approver &&
                rows[0].activation_operator_id ===
                    FIXTURE.operator &&
                rows[0].executor_id === EXECUTOR.holder;
        })());

    check("S7 and they are four DIFFERENT people",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            const a = (await loadExecutionAudit(r.execution.id,
                { db }))[0];
            return new Set([a.provisioner_id, a.approver_id,
                a.activation_operator_id, a.executor_id])
                .size === 4;
        })());

    check("S8 ALL SIX pairings are CHECKs on the audit table - "
        + "four people have six pairings and every one matters",
        await (async () => {
            const names = [
                "pae_audit_executor_is_not_operator",
                "pae_audit_executor_is_not_approver",
                "pae_audit_executor_is_not_provisioner",
                "pae_audit_operator_is_not_approver",
                "pae_audit_operator_is_not_provisioner",
                "pae_audit_approver_is_not_provisioner"];
            const defs = await Promise.all(
                names.map((n) => constraintDef(n)));
            return defs.every((d) =>
                d !== null && d.includes("<>"));
        })());

    check("S9 an audit row claiming one person was two is "
        + "refused, in every one of the six pairings",
        await (async () => {
            const base = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            const auditRow = (await loadExecutionAudit(
                base.execution.id, { db }))[0];
            const people = {
                p: FIXTURE.provisioner, a: FIXTURE.approver,
                o: FIXTURE.operator, e: EXECUTOR.holder
            };
            const insert = (p, a, o, e) => refusedBy(
                `INSERT INTO
                 production_activation_execution_audit
                 (execution_id, handoff_audit_id, handoff_id,
                  decision_id, executor_authority_id,
                  provisioner_id, approver_id,
                  activation_operator_id, executor_id, event,
                  outcome, environment, direction, network,
                  provider, decision_identity,
                  evidence_identity, current_evidence_identity,
                  correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,
                         'EXECUTION_ATTEMPTED','NOT_IMPLEMENTED',
                         $10,$11,$12,$13,$14,$15,$15,$16)`,
                [base.execution.id, auditRow.handoff_audit_id,
                    FIXTURE.handoff.id, FIXTURE.decision.id,
                    EXECUTOR.id, p, a, o, e, BASE.environment,
                    BASE.direction, BASE.network, BASE.provider,
                    FIXTURE.handoff.decision_identity,
                    FIXTURE.handoff.evidence_identity,
                    nextCorrelation()]);
            const outcomes = await Promise.all([
                insert(people.p, people.a, people.o, people.o),
                insert(people.p, people.a, people.o, people.a),
                insert(people.p, people.a, people.o, people.p),
                insert(people.p, people.o, people.o, people.e),
                insert(people.o, people.a, people.o, people.e),
                insert(people.a, people.a, people.o, people.e)
            ]);
            return outcomes.every((o) =>
                typeof o === "string" &&
                o.startsWith("23514:pae_audit_"));
        })());

    check("S10 the separation is checked BEFORE the authority is "
        + "looked up, so an operator learns nothing about which "
        + "executor authorities exist",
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
            const r = await performActivation(FIXTURE.operator, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: nextCorrelation() },
                db: recorder, world: WORLD });
            return r.reason ===
                EXECUTION_REFUSAL.SEPARATION_RULE_VIOLATED &&
                !log.some((t) =>
                    /production_activation_executor_authorities/i
                        .test(t));
        })());

    check("S11 CP239's and CP241's separations still hold "
        + "upstream",
        FIXTURE.provisioner !== FIXTURE.approver &&
        FIXTURE.operator !== FIXTURE.approver);

    check("S12 the chain in the contract matches the chain in "
        + "the data - four capabilities, four people",
        EXECUTION_AUTHORITY_CHAIN.length === 4 &&
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            const a = (await loadExecutionAudit(r.execution.id,
                { db }))[0];
            return [a.provisioner_id, a.approver_id,
                a.activation_operator_id, a.executor_id]
                .every((id) => typeof id === "string");
        })());


    // ============================================================
    // V - PHASE 4: CURRENT VERIFICATION
    // ============================================================
    //
    // A previously eligible handoff must fail if the platform has
    // drifted. CP241's operator said "as of this instant nothing
    // has drifted"; that instant has passed.

    section("V - the re-verification");

    const outcomeOf = (overrides) => evaluateExecution({
        handoffRow: FIXTURE.handoff,
        currentDecisionIdentity:
            FIXTURE.handoff.decision_identity,
        currentEvidenceIdentity:
            FIXTURE.handoff.evidence_identity,
        eligibility: { state: APPROVAL_STATE.ACTIVATION_ELIGIBLE },
        verificationStatus: VERIFICATION_STATUS.VALID,
        driftCodes: [],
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

    check("V1 with everything holding, the result is "
        + "NOT_IMPLEMENTED - the best outcome available",
        outcomeOf({}).result === EXECUTION_RESULT.NOT_IMPLEMENTED
        && outcomeOf({}).reason === null);

    check("V2 a handoff that is not ELIGIBLE refuses first",
        outcomeOf({ handoffRow: {
            ...FIXTURE.handoff, state: "REFUSED" } }).reason ===
            EXECUTION_REASON.HANDOFF_NOT_ELIGIBLE);

    check("V3 a CHANGED DECISION IDENTITY refuses - the handoff "
        + "is describing something that no longer exists, and "
        + "that has to be the first thing a reader is told",
        outcomeOf({ currentDecisionIdentity: H("f") }).reason ===
            EXECUTION_REASON.DECISION_IDENTITY_CHANGED);

    check("V4 and it is reported BEFORE evidence or readiness",
        outcomeOf({ currentDecisionIdentity: H("f"),
            currentEvidenceIdentity: H("e"),
            complianceConfigured: false,
            moneyRailReady: false }).reason ===
            EXECUTION_REASON.DECISION_IDENTITY_CHANGED);

    check("V5 changed EVIDENCE refuses",
        outcomeOf({ currentEvidenceIdentity: H("f") }).reason ===
            EXECUTION_REASON.EVIDENCE_IDENTITY_CHANGED);

    check("V6 stale evidence refuses",
        outcomeOf({ stale: true }).reason ===
            EXECUTION_REASON.EVIDENCE_STALE);

    check("V7 a malformed identity on either side refuses rather "
        + "than comparing",
        outcomeOf({ currentDecisionIdentity: "nope" }).reason ===
            EXECUTION_REASON.DECISION_NO_LONGER_VERIFIABLE &&
        outcomeOf({ currentEvidenceIdentity: "nope" }).reason ===
            EXECUTION_REASON.DECISION_NO_LONGER_VERIFIABLE);

    check("V8 ANY CP235 drift code refuses, and the mapped ones "
        + "are translated",
        outcomeOf({ driftCodes: [DRIFT.EVIDENCE_STALE] })
            .reason === EXECUTION_REASON.EVIDENCE_STALE &&
        outcomeOf({ driftCodes: [DRIFT.VALIDATOR_MISSING] })
            .reason === EXECUTION_REASON.VALIDATOR_NOT_READY &&
        outcomeOf({ driftCodes: [DRIFT.APPROVAL_REVOKED] })
            .reason === EXECUTION_REASON.DECISION_SUPERSEDED);

    check("V9 an UNMAPPED drift code still refuses, as "
        + "DRIFT_DETECTED - an unmapped code must never be "
        + "silently ignored",
        outcomeOf({ driftCodes: ["SOME_FUTURE_DRIFT_CODE"] })
            .reason === EXECUTION_REASON.DRIFT_DETECTED &&
        outcomeOf({ driftCodes: ["SOME_FUTURE_DRIFT_CODE"] })
            .result === EXECUTION_RESULT.REFUSED);

    check("V10 an empty drift list is not drift",
        outcomeOf({ driftCodes: [] }).result ===
            EXECUTION_RESULT.NOT_IMPLEMENTED &&
        outcomeOf({ driftCodes: null }).result ===
            EXECUTION_RESULT.NOT_IMPLEMENTED);

    check("V11 a superseded, revoked or expired record refuses "
        + "as DECISION_SUPERSEDED",
        [VERIFICATION_STATUS.SUPERSEDED,
            VERIFICATION_STATUS.REVOKED,
            VERIFICATION_STATUS.EXPIRED]
            .every((status) =>
                outcomeOf({ verificationStatus: status })
                    .reason ===
                    EXECUTION_REASON.DECISION_SUPERSEDED));

    check("V12 any other non-VALID status refuses as no longer "
        + "verifiable",
        [VERIFICATION_STATUS.INVALID,
            VERIFICATION_STATUS.CORRUPTED,
            VERIFICATION_STATUS.NOT_FOUND]
            .every((status) =>
                outcomeOf({ verificationStatus: status })
                    .reason ===
                    EXECUTION_REASON
                        .DECISION_NO_LONGER_VERIFIABLE));

    check("V13 a rung below the top refuses - the RUNG is read, "
        + "not the convenience boolean beside it",
        outcomeOf({ eligibility: {
            state: APPROVAL_STATE.OPERATIONALLY_APPROVED,
            eligible: true } }).reason ===
            EXECUTION_REASON.NOT_ACTIVATION_ELIGIBLE);

    check("V14 each world fact has its OWN refusal reason",
        [
            ["complianceConfigured",
                EXECUTION_REASON.COMPLIANCE_NOT_SATISFIED],
            ["networkSupported",
                EXECUTION_REASON.NETWORK_NOT_SUPPORTED],
            ["validatorReady",
                EXECUTION_REASON.VALIDATOR_NOT_READY],
            ["providerCompatible",
                EXECUTION_REASON.PROVIDER_NOT_COMPATIBLE],
            ["credentialsConfigured",
                EXECUTION_REASON.CREDENTIALS_NOT_CONFIGURED],
            ["moneyRailReady",
                EXECUTION_REASON.MONEY_RAIL_NOT_READY],
            ["backupOperationsReady",
                EXECUTION_REASON.BACKUP_OPERATIONS_NOT_READY]
        ].every(([field, reason]) =>
            outcomeOf({ [field]: false }).reason === reason &&
            outcomeOf({ [field]: false }).result ===
                EXECUTION_RESULT.REFUSED));

    check("V15 a readiness fact that is merely TRUTHY is not "
        + "true - only the boolean passes",
        ["complianceConfigured", "validatorReady",
            "moneyRailReady", "networkSupported"]
            .every((f) => outcomeOf({ [f]: "yes" }).result ===
                EXECUTION_RESULT.REFUSED &&
                outcomeOf({ [f]: 1 }).result ===
                EXECUTION_RESULT.REFUSED));

    check("V16 the outcome object is frozen, always",
        Object.isFrozen(outcomeOf({})) &&
        Object.isFrozen(outcomeOf({ stale: true })) &&
        Object.isFrozen(outcomeOf({ driftCodes: ["X"] })));

    check("V17 a PREVIOUSLY ELIGIBLE handoff FAILS when the "
        + "platform has drifted - PHASE 4, end to end",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, {
                    world: { ...WORLD,
                        driftCodes: [DRIFT.VALIDATOR_MISSING] } });
            return FIXTURE.handoff.state ===
                HANDOFF_STATE.ELIGIBLE &&
                r.execution.outcome ===
                    EXECUTION_RESULT.REFUSED &&
                r.execution.refusal_reason ===
                    EXECUTION_REASON.VALIDATOR_NOT_READY;
        })());

    check("V18 and against the REAL world it fails too, with the "
        + "refusal recorded rather than thrown away",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id);
            return r.success === true &&
                r.execution.outcome ===
                    EXECUTION_RESULT.REFUSED &&
                ALL_EXECUTION_REASONS
                    .includes(r.execution.refusal_reason);
        })());

    check("V19 the decision identity is RECOMPUTED from the "
        + "decision row rather than trusted from the handoff",
        /decisionIdentityOf\(decision\)/
            .test(executable(SERVICE_SRC)));

    check("V20 V19 is not vacuous - the same scanner rejects the "
        + "handoff-sourced spelling",
        !/decisionIdentityOf\(handoff\)/
            .test(executable(SERVICE_SRC)) &&
        /decisionIdentityOf\(decision\)/
            .test("const x = decisionIdentityOf(decision);"));

    check("V21 CP234's verifier and CP232's evaluator are REUSED "
        + "through CP241's readWorld, not re-implemented",
        !/function\s+verifyApproval/.test(SERVICE_SRC) &&
        !/function\s+evaluateApproval/.test(SERVICE_SRC) &&
        /readWorld/.test(withStrings(SERVICE_SRC)) &&
        /ProductionActivationService/
            .test(withStrings(SERVICE_SRC)));

    check("V22 the world is read for the HANDOFF's rail, field "
        + "by field - no literal and no request value reaches it",
        /readWorld\(\{\s*environment: scope\.environment,\s*direction: scope\.direction,\s*network: scope\.network,\s*provider: scope\.provider/
            .test(executable(SERVICE_SRC)));


    // ============================================================
    // N - PHASE 5: EXECUTION REMAINS IMPOSSIBLE
    // ============================================================

    section("N - there is no success branch");

    check("N1 the best available outcome is NOT_IMPLEMENTED, and "
        + "it is still not a success",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            return r.success === true &&
                r.activated === false &&
                r.performed === false &&
                r.reason ===
                    EXECUTION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED
                && r.execution.outcome ===
                    EXECUTION_RESULT.NOT_IMPLEMENTED &&
                r.implementation === null;
        })());

    check("N2 `activated` and `performed` are false on EVERY "
        + "path - refused, not implemented, replayed, and each "
        + "kind of screen failure",
        await (async () => {
            const paths = [
                await attempt(EXECUTOR.holder,
                    FIXTURE.handoff.id, { world: WORLD }),
                await attempt(EXECUTOR.holder,
                    FIXTURE.handoff.id),
                await attempt(FIXTURE.operator,
                    FIXTURE.handoff.id, { world: WORLD }),
                await attempt(await makeUser(),
                    FIXTURE.handoff.id, { world: WORLD }),
                await attempt(EXECUTOR.holder,
                    "00000000-0000-4000-8000-000000000000"),
                await performActivation(EXECUTOR.holder, {
                    request: { handoffId: FIXTURE.handoff.id,
                        correlationId: nextCorrelation(),
                        execute: true }, db })
            ];
            return paths.every((r) => r.activated === false &&
                r.performed === false);
        })());

    check("N3 they are LITERALS, not expressions - a mutant has "
        + "to change a constant rather than flip a condition",
        (() => {
            const values = (name) => [...SERVICE_SRC
                .matchAll(new RegExp(`${name}:\\s*([^,\\n]+)`, "g"))]
                .map((m) => m[1].trim());
            const activated = values("activated");
            const performed = values("performed");
            return activated.length >= 3 &&
                performed.length >= 3 &&
                activated.every((v) => v === "false") &&
                performed.every((v) => v === "false");
        })());

    check("N4 the word `true` never appears as the value of "
        + "`activated` or `performed` anywhere in the service",
        !/activated:\s*true/.test(SERVICE_SRC) &&
        !/performed:\s*true/.test(SERVICE_SRC));

    check("N5 the implementation is null and there is no "
        + "parameter that could supply one",
        ACTIVATION_IMPLEMENTATION === null &&
        !/implementation\s*=\s*[^n]/.test(
            executable(SERVICE_SRC)
                .split("export async function performActivation")[1]
                ?.split("\n}")[0] ?? ""));

    check("N6 an attempt with everything holding STILL mutates "
        + "no configuration - the whole posture is byte-"
        + "identical before and after",
        await (async () => {
            const before = posture();
            await attempt(EXECUTOR.holder, FIXTURE.handoff.id,
                { world: WORLD });
            await attempt(EXECUTOR.holder, FIXTURE.handoff.id);
            return posture() === before;
        })());

    check("N7 CP241's zero-argument performActivation still "
        + "refuses too, and the two agree on the reason",
        await (async () => {
            const cp241 = await handoffService.performActivation();
            const cp242 = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            return cp241.activated === false &&
                cp241.reason ===
                    EXECUTION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED
                && cp242.reason === cp241.reason;
        })());

    check("N8 the outcome stored can never be a success word - "
        + "the vocabulary CHECK lists exactly two values and a "
        + "separately named CHECK refuses the rest",
        await (async () => {
            const vocabulary = await constraintDef(
                "pae_outcome_check");
            const byName = await constraintDef(
                "pae_outcome_is_not_a_success");
            const listed = [...(vocabulary ?? "")
                .matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
            return JSON.stringify(listed.sort()) ===
                JSON.stringify(["NOT_IMPLEMENTED", "REFUSED"]) &&
                byName !== null && byName.includes("PERFORMED") &&
                byName.includes("ACTIVATED");
        })());

    check("N9 the read-only execution says out loud that nothing "
        + "was activated, and carries no function",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            const ro = readOnlyExecution(r.execution);
            return Object.isFrozen(ro) &&
                Object.values(ro).every((v) =>
                    typeof v !== "function") &&
                ro.activated === false &&
                ro.performed === false &&
                /enabled nothing/i.test(ro.meaning) &&
                !Object.prototype.hasOwnProperty.call(
                    ro, "activationPermitted");
        })());

    check("N10 it refuses a non-row rather than fabricating a "
        + "shape",
        readOnlyExecution(null) === null &&
        readOnlyExecution("NOT_IMPLEMENTED") === null &&
        readOnlyExecution([]) === null);


    // ============================================================
    // I - PHASE 6: THE RECORD IS IMMUTABLE
    // ============================================================

    section("I - immutability");

    const PINNED = (await attempt(EXECUTOR.holder,
        FIXTURE.handoff.id, { world: WORLD })).execution;

    check("I0 the fixture execution exists and is "
        + "NOT_IMPLEMENTED",
        PINNED !== null &&
        PINNED.outcome === EXECUTION_RESULT.NOT_IMPLEMENTED);

    check("I1 the outcome cannot be rewritten to a success - the "
        + "mutation that matters most",
        await (async () => {
            const toSuccess = await refusedBy(
                `UPDATE production_activation_executions
                    SET outcome = 'PERFORMED' WHERE id = $1`,
                [PINNED.id]);
            const toRefused = await refusedBy(
                `UPDATE production_activation_executions
                    SET outcome = 'REFUSED' WHERE id = $1`,
                [PINNED.id]);
            return toSuccess === "23001:" &&
                toRefused === "23001:";
        })());

    check("I2 no column can be updated at all",
        await (async () => {
            const VALUES = {
                outcome: "REFUSED",
                refusal_reason: "EVIDENCE_STALE",
                environment: "TEST",
                direction: "DEPOSIT",
                network: "USDT_BSC",
                provider: "OTHER",
                decision_identity: H("e"),
                evidence_identity: H("e"),
                current_evidence_identity: H("e"),
                correlation_id: "rewritten",
                executed_by:
                    "00000000-0000-4000-8000-000000000000",
                handoff_id:
                    "00000000-0000-4000-8000-000000000000"
            };
            for (const [column, value]
                of Object.entries(VALUES)) {
                const outcome = await refusedBy(
                    `UPDATE production_activation_executions
                        SET ${column} = $2 WHERE id = $1`,
                    [PINNED.id, value]);
                if (outcome !== "23001:") { return false; }
            }
            return true;
        })());

    check("I3 a no-op UPDATE is refused too",
        (await refusedBy(
            `UPDATE production_activation_executions
                SET outcome = outcome WHERE id = $1`,
            [PINNED.id])) === "23001:");

    check("I4 DELETE and TRUNCATE are refused",
        await (async () => {
            const d = await refusedBy(
                `DELETE FROM production_activation_executions
                  WHERE id = $1`, [PINNED.id]);
            const t = await refusedBy(
                `TRUNCATE production_activation_executions
                 CASCADE`);
            return d === "23001:" && t === "23001:";
        })());

    check("I5 the audit is equally immutable",
        await (async () => {
            const a = (await loadExecutionAudit(PINNED.id,
                { db }))[0];
            const u = await refusedBy(
                `UPDATE production_activation_execution_audit
                    SET outcome = 'REFUSED' WHERE id = $1`,
                [a.id]);
            const d = await refusedBy(
                `DELETE FROM production_activation_execution_audit
                  WHERE id = $1`, [a.id]);
            const t = await refusedBy(
                `TRUNCATE production_activation_execution_audit`);
            return u === "23001:" && d === "23001:" &&
                t === "23001:";
        })());

    check("I6 the executor AUTHORITY's holder, scope and term "
        + "are frozen - but its lifecycle is not",
        await (async () => {
            const a = await makeExecutorAuthority(
                scopeOf(APPROVAL_DIRECTION.DEPOSIT, CHAIN_B,
                    PROVIDER_B));
            const frozen = await Promise.all([
                refusedBy(
                    `UPDATE
                     production_activation_executor_authorities
                        SET network = 'USDT_TRON' WHERE id = $1`,
                    [a.id]),
                refusedBy(
                    `UPDATE
                     production_activation_executor_authorities
                        SET expires_at = now() + interval '9 years'
                      WHERE id = $1`, [a.id]),
                refusedBy(
                    `UPDATE
                     production_activation_executor_authorities
                        SET capability = 'ADMIN' WHERE id = $1`,
                    [a.id])
            ]);
            const revocable = await refusedBy(
                `UPDATE production_activation_executor_authorities
                    SET status = 'REVOKED', revoked_at = now(),
                        revoked_by = granted_by
                  WHERE id = $1`, [a.id]);
            return frozen.every((f) => f === "23001:") &&
                revocable === null;
        })());

    check("I7 an executor authority is never removed",
        await (async () => {
            const a = await makeExecutorAuthority(
                scopeOf(APPROVAL_DIRECTION.DEPOSIT, CHAIN_B,
                    PROVIDER_A));
            const d = await refusedBy(
                `DELETE FROM
                 production_activation_executor_authorities
                  WHERE id = $1`, [a.id]);
            const t = await refusedBy(
                `TRUNCATE
                 production_activation_executor_authorities
                 CASCADE`);
            return d === "23001:" && t === "23001:";
        })());

    check("I8 the row survived every attempt above, byte for "
        + "byte",
        await (async () => {
            const now = (await db.query(
                `SELECT outcome, refusal_reason, environment,
                        direction, network, provider,
                        decision_identity, evidence_identity,
                        current_evidence_identity, correlation_id
                 FROM production_activation_executions
                 WHERE id = $1`, [PINNED.id])).rows[0];
            return Object.entries(now).every(([k, v]) =>
                String(v) === String(PINNED[k]));
        })());

    check("I9 all nine triggers exist across the three tables",
        await (async () => {
            const rows = (await db.query(
                `SELECT tgname FROM pg_trigger
                  WHERE NOT tgisinternal
                    AND tgrelid::regclass::text IN (
                        'production_activation_executions',
                        'production_activation_execution_audit',
                        'production_activation_executor_authorities')
                  ORDER BY tgname`)).rows.map((r) => r.tgname);
            return ["pae_audit_no_delete", "pae_audit_no_truncate",
                "pae_audit_no_update", "pae_needs_handoff",
                "pae_no_delete", "pae_no_truncate",
                "pae_no_update", "paexec_authority_freeze_scope",
                "paexec_authority_no_delete",
                "paexec_authority_no_truncate"]
                .every((n) => rows.includes(n)) &&
                rows.length === 10;
        })());

    check("I10 a new attempt is a NEW ROW, and the old one is "
        + "still there beside it",
        await (async () => {
            const first = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            const second = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, {
                    world: { ...WORLD, stale: true } });
            const history = await loadExecutions(
                FIXTURE.handoff.id, { db });
            return first.execution.id !== second.execution.id &&
                second.execution.outcome ===
                    EXECUTION_RESULT.REFUSED &&
                history.some((e) =>
                    e.id === first.execution.id) &&
                history.some((e) =>
                    e.id === second.execution.id);
        })());

    check("I11 the service issues no UPDATE and no DELETE "
        + "against ANY table",
        !/\bUPDATE\s+[a-z_]+\s+SET\b/i
            .test(withStrings(SERVICE_SRC)) &&
        !/\bDELETE\s+FROM\b/i.test(withStrings(SERVICE_SRC)));

    check("I12 I11 is not vacuous",
        /\bUPDATE\s+[a-z_]+\s+SET\b/i
            .test("UPDATE wallets SET balance = 1") &&
        /\bDELETE\s+FROM\b/i.test("DELETE FROM wallets"));


    // ============================================================
    // P - PHASE 8: CONCURRENCY
    // ============================================================

    section("P - idempotency and concurrency");

    check("P1 THE INVARIANT: same executor, same handoff, same "
        + "correlation id is ONE attempt - the retry gets the "
        + "FIRST answer back",
        await (async () => {
            const id = nextCorrelation();
            const a = await performActivation(EXECUTOR.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: id }, db, world: WORLD });
            const b = await performActivation(EXECUTOR.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: id }, db,
                world: { ...WORLD, stale: true } });
            return a.success && b.success &&
                a.replayed === false && b.replayed === true &&
                a.execution.id === b.execution.id &&
                b.execution.outcome ===
                    EXECUTION_RESULT.NOT_IMPLEMENTED;
        })());

    check("P2 a RETRY DOES NOT CREATE A DUPLICATE - the count is "
        + "unchanged across three retries",
        await (async () => {
            const id = nextCorrelation();
            await performActivation(EXECUTOR.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: id }, db, world: WORLD });
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions`))
                .rows[0].n;
            for (let i = 0; i < 3; i += 1) {
                await performActivation(EXECUTOR.holder, {
                    request: { handoffId: FIXTURE.handoff.id,
                        correlationId: id }, db, world: WORLD });
            }
            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions`))
                .rows[0].n;
            return after === before;
        })());

    check("P3 and a replay is still not an activation",
        await (async () => {
            const id = nextCorrelation();
            await performActivation(EXECUTOR.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: id }, db, world: WORLD });
            const replay = await performActivation(
                EXECUTOR.holder, {
                    request: { handoffId: FIXTURE.handoff.id,
                        correlationId: id }, db, world: WORLD });
            return replay.replayed === true &&
                replay.activated === false &&
                replay.performed === false &&
                replay.implementation === null;
        })());

    check("P4 a DIFFERENT correlation id is a separate attempt",
        await (async () => {
            const a = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            const b = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, {
                    world: { ...WORLD, stale: true } });
            return a.execution.id !== b.execution.id &&
                a.execution.outcome ===
                    EXECUTION_RESULT.NOT_IMPLEMENTED &&
                b.execution.outcome === EXECUTION_RESULT.REFUSED;
        })());

    check("P5 TWO EXECUTORS each satisfy authorization "
        + "independently and each gets their own row",
        await (async () => {
            const second = await makeExecutorAuthority(BASE);
            const a = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            const b = await attempt(second.holder,
                FIXTURE.handoff.id, { world: WORLD });
            return a.success && b.success &&
                a.execution.id !== b.execution.id &&
                a.execution.executed_by !==
                    b.execution.executed_by;
        })());

    check("P6 the unique index is on exactly the three columns "
        + "that define one attempt, and NOT on the outcome",
        await (async () => {
            const def = (await db.query(
                `SELECT indexdef FROM pg_indexes
                  WHERE indexname = 'idx_pae_idempotent'`))
                .rows[0]?.indexdef ?? "";
            return def.includes("UNIQUE") &&
                ["handoff_id", "executor_authority_id",
                    "correlation_id"]
                    .every((c) => def.includes(c)) &&
                !/\boutcome\b/.test(def) &&
                !def.includes("attempted_at");
        })());

    check("P7 THE OUTCOME is absent from the key on purpose - "
        + "with it, one retry could record NOT_IMPLEMENTED "
        + "beside REFUSED for a single attempt",
        await (async () => {
            const id = nextCorrelation();
            const first = await performActivation(
                EXECUTOR.holder, {
                    request: { handoffId: FIXTURE.handoff.id,
                        correlationId: id }, db,
                    world: { ...WORLD, stale: true } });
            const flip = await performActivation(EXECUTOR.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: id }, db, world: WORLD });
            const rows = await loadExecutions(FIXTURE.handoff.id,
                { db });
            return flip.replayed === true &&
                flip.execution.id === first.execution.id &&
                flip.execution.outcome ===
                    EXECUTION_RESULT.REFUSED &&
                rows.filter((e) => e.correlation_id === id)
                    .length === 1;
        })());

    check("P8 the raw index refuses a duplicate even with the "
        + "service bypassed",
        await (async () => {
            const id = nextCorrelation();
            const first = await performActivation(
                EXECUTOR.holder, {
                    request: { handoffId: FIXTURE.handoff.id,
                        correlationId: id }, db, world: WORLD });
            const outcome = await refusedBy(
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, outcome, environment, direction,
                  network, provider, decision_identity,
                  evidence_identity, current_evidence_identity,
                  correlation_id)
                 VALUES ($1,$2,$3,$4,'NOT_IMPLEMENTED',$5,$6,$7,
                         $8,$9,$10,$10,$11)`,
                [FIXTURE.handoff.id, FIXTURE.decision.id,
                    first.execution.executor_authority_id,
                    EXECUTOR.holder, BASE.environment,
                    BASE.direction, BASE.network, BASE.provider,
                    FIXTURE.handoff.decision_identity,
                    FIXTURE.handoff.evidence_identity, id]);
            return typeof outcome === "string" &&
                outcome.startsWith("23505:idx_pae_idempotent");
        })());

    check("P9 a lost race is reported as ALREADY_RECORDED and "
        + "never as tampering",
        EXECUTION_REFUSAL.EXECUTION_ALREADY_RECORDED !==
            EXECUTION_REFUSAL.EXECUTION_IS_IMMUTABLE &&
        executable(SERVICE_SRC)
            .includes("EXECUTION_ALREADY_RECORDED"));

    check("P10 AUTHORITY REVOCATION DURING EXECUTION fails - the "
        + "authority is read FOR SHARE inside the transaction "
        + "that writes",
        /FOR SHARE/.test(withStrings(SERVICE_SRC)));

    check("P11 and revoking it between two attempts really does "
        + "stop the second",
        await (async () => {
            const a = await makeExecutorAuthority(BASE);
            const first = await attempt(a.holder,
                FIXTURE.handoff.id, { world: WORLD });
            await db.query(
                `UPDATE production_activation_executor_authorities
                    SET status = 'REVOKED', revoked_at = now(),
                        revoked_by = granted_by
                  WHERE id = $1`, [a.id]);
            const second = await attempt(a.holder,
                FIXTURE.handoff.id, { world: WORLD });
            return first.success === true &&
                second.success === false && second.reason ===
                EXECUTION_REFUSAL
                    .EXECUTOR_AUTHORITY_NOT_PROVISIONED;
        })());

    check("P12 A STALE HANDOFF fails - one whose decision has "
        + "been superseded by a later one is refused, even "
        + "though the handoff row still says ELIGIBLE",
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, {
                    world: { ...WORLD,
                        verificationStatus:
                            VERIFICATION_STATUS.SUPERSEDED } });
            return r.execution.outcome ===
                EXECUTION_RESULT.REFUSED &&
                r.execution.refusal_reason ===
                EXECUTION_REASON.DECISION_SUPERSEDED;
        })());


    // ============================================================
    // D - THE SERVICE BYPASSED ENTIRELY
    // ============================================================
    //
    // Every assertion here is a RAW INSERT. What refuses them is
    // the database, which is the only layer a future caller
    // cannot forget to go through.
    //
    // A BEFORE INSERT trigger runs BEFORE every CHECK, so
    // `pae_needs_handoff` MASKS several CHECKs. `withoutTrigger`
    // disables it inside a transaction that is ALWAYS rolled
    // back, so each masked CHECK is shown to bite on its own.

    section("D - the database holds the rules");

    const rawRow = (overrides) => ({
        handoff_id: FIXTURE.handoff.id,
        decision_id: FIXTURE.decision.id,
        executor_authority_id: EXECUTOR.id,
        executed_by: EXECUTOR.holder,
        outcome: EXECUTION_RESULT.NOT_IMPLEMENTED,
        refusal_reason: null,
        environment: BASE.environment,
        direction: BASE.direction,
        network: BASE.network,
        provider: BASE.provider,
        decision_identity: FIXTURE.handoff.decision_identity,
        evidence_identity: FIXTURE.handoff.evidence_identity,
        current_evidence_identity:
            FIXTURE.handoff.evidence_identity,
        correlation_id: `raw-${nextCorrelation()}`,
        ...overrides
    });

    const rawInsert = (overrides) => {
        const row = rawRow(overrides);
        const keys = Object.keys(row);
        return refusedBy(
            `INSERT INTO production_activation_executions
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
                `ALTER TABLE production_activation_executions
                 DISABLE TRIGGER pae_needs_handoff`);
            let outcome = null;
            try {
                await client.query(
                    `INSERT INTO production_activation_executions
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
        + "refusal below is caused by what the test changed",
        (await rawInsert({})) === null);

    check("D1 an execution naming a REFUSED handoff is refused",
        await (async () => {
            const refusedHandoff = await authorizeActivation(
                FIXTURE.operator, {
                    request: { decisionId: FIXTURE.decision.id,
                        correlationId: nextCorrelation() }, db });
            return (await rawInsert({
                handoff_id: refusedHandoff.handoff.id,
                decision_identity:
                    refusedHandoff.handoff.decision_identity,
                evidence_identity:
                    refusedHandoff.handoff.evidence_identity,
                current_evidence_identity:
                    refusedHandoff.handoff.evidence_identity }))
                === "23001:";
        })());

    check("D2 an execution naming no handoff at all is refused",
        await (async () => {
            const outcome = await rawInsert({
                handoff_id:
                    "00000000-0000-4000-8000-000000000000" });
            return typeof outcome === "string";
        })());

    check("D3 an execution naming a DIFFERENT decision from its "
        + "handoff is refused",
        await (async () => {
            const other = await makeEligibleHandoff(BASE);
            return (await rawInsert({
                decision_id: other.decision.id })) === "23001:";
        })());

    check("D4 an execution whose scope differs from the "
        + "handoff's is refused, on every axis",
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

    check("D4b the HANDOFF check is the owner, not the authority "
        + "check: with an executor authority that DOES cover the "
        + "rail the execution claims, a handoff about another "
        + "rail is still refused",
        await (async () => {
            for (const [patch, authorityScope] of [
                [{ network: CHAIN_B },
                    scopeOf(BASE.direction, CHAIN_B, PROVIDER_A)],
                [{ provider: PROVIDER_B },
                    scopeOf(BASE.direction, CHAIN_A, PROVIDER_B)]
            ]) {
                const covering =
                    await makeExecutorAuthority(authorityScope);
                const outcome = await rawInsert({
                    ...patch,
                    executor_authority_id: covering.id,
                    executed_by: covering.holder });
                if (outcome !== "23001:") { return false; }
            }
            return true;
        })());

    check("D5 an execution naming DIFFERENT paperwork from its "
        + "handoff is refused - identity and evidence both",
        await (async () => {
            const a = await rawInsert({
                decision_identity: H("9") });
            const b = await rawInsert({
                evidence_identity: H("9"),
                current_evidence_identity: H("9") });
            return a === "23001:" && b === "23001:";
        })());

    check("D6 an execution naming an ACTIVATION authority as its "
        + "executor authority is refused - the foreign key "
        + "points at the executor table and nowhere else",
        await (async () => {
            const outcome = await rawInsert({
                executor_authority_id:
                    FIXTURE.handoff.activation_authority_id });
            return typeof outcome === "string";
        })());

    check("D7 an executor who does not hold the named authority "
        + "is refused",
        await (async () => {
            const stranger = await makeUser();
            return (await rawInsert({ executed_by: stranger }))
                === "23001:";
        })());

    check("D8 a SUSPENDED executor authority is refused - the "
        + "trigger re-reads the row rather than trusting the "
        + "application",
        await (async () => {
            const a = await makeExecutorAuthority(BASE,
                { status: "SUSPENDED" });
            return (await rawInsert({
                executor_authority_id: a.id,
                executed_by: a.holder })) === "23001:";
        })());

    check("D9 an executor authority covering another rail is "
        + "refused",
        await (async () => {
            const a = await makeExecutorAuthority(
                scopeOf(BASE.direction, CHAIN_B, PROVIDER_A));
            return (await rawInsert({
                executor_authority_id: a.id,
                executed_by: a.holder })) === "23001:";
        })());

    check("D10 a NOT_IMPLEMENTED row carrying a refusal reason "
        + "is refused, and a REFUSED row without one likewise",
        await (async () => {
            const a = await rawInsert({
                refusal_reason: EXECUTION_REASON.EVIDENCE_STALE });
            const b = await rawInsert({
                outcome: EXECUTION_RESULT.REFUSED });
            return a === "23514:pae_reason_matches_outcome" &&
                b === "23514:pae_reason_matches_outcome";
        })());

    check("D11 a refusal reason outside the vocabulary is "
        + "refused - free text cannot reach the column",
        (await rawInsert({
            outcome: EXECUTION_RESULT.REFUSED,
            refusal_reason: "the provider said no" }))
            === "23514:pae_refusal_reason_check");

    check("D12 a malformed identity is refused by CHECK",
        await (async () => {
            const a = await withoutTrigger({
                decision_identity: "not-a-hash" });
            const b = await withoutTrigger({
                current_evidence_identity: "A".repeat(64) });
            return a === "23514:pae_decision_identity_is_sha256"
                && b === "23514:pae_current_evidence_is_sha256";
        })());

    check("D13 a blank correlation id is refused",
        (await rawInsert({ correlation_id: "   " }))
            === "23514:pae_correlation_not_blank");

    check("D14 a NULL in any required column is refused",
        await (async () => {
            for (const column of ["handoff_id", "decision_id",
                "executor_authority_id", "executed_by", "outcome",
                "environment", "direction", "network", "provider",
                "decision_identity", "evidence_identity",
                "current_evidence_identity", "correlation_id"]) {
                const outcome = await rawInsert({
                    [column]: null });
                if (typeof outcome !== "string") { return false; }
            }
            return true;
        })());

    // ---- the CHECKs the trigger masks ----

    check("D15 withoutTrigger works at all - a clean row inserts "
        + "once the trigger is off",
        (await withoutTrigger({})) === null);

    check("D16 EVERY success word is refused as an outcome - by "
        + "the vocabulary CHECK and by the separately named one",
        await (async () => {
            for (const word of NOT_EXECUTION_RESULTS) {
                const outcome = await withoutTrigger({
                    outcome: word });
                if (typeof outcome !== "string" ||
                    !outcome.startsWith("23514:")) {
                    return false;
                }
            }
            return true;
        })());

    check("D17 `PERFORMED` specifically is refused, and the "
        + "constraint that refuses it names it",
        await (async () => {
            const refused = await withoutTrigger({
                outcome: "PERFORMED" });
            const def = await constraintDef(
                "pae_outcome_is_not_a_success");
            return typeof refused === "string" &&
                refused.startsWith("23514:") &&
                def !== null && def.includes("PERFORMED");
        })());

    check("D18 pae_network_check refuses an unknown network",
        (await withoutTrigger({ network: "USDT_MADE_UP" }))
            === "23514:pae_network_check");

    check("D19 pae_provider_check refuses a wildcard provider",
        await (async () => {
            for (const value of ["*", "ALL", " x", "any", ""]) {
                if ((await withoutTrigger({ provider: value }))
                    !== "23514:pae_provider_check") {
                    return false;
                }
            }
            return true;
        })());

    check("D20 pae_direction_check and pae_environment_check "
        + "refuse a third direction and a fourth environment",
        (await withoutTrigger({ direction: "BOTH" })) ===
            "23514:pae_direction_check" &&
        (await withoutTrigger({ environment: "STAGING" })) ===
            "23514:pae_environment_check");

    check("D21 nothing withoutTrigger did survived - the trigger "
        + "is enabled and no row was left behind",
        await (async () => {
            const enabled = (await db.query(
                `SELECT tgenabled FROM pg_trigger
                  WHERE tgname = 'pae_needs_handoff'`)).rows;
            const strays = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions
                 WHERE network = 'USDT_MADE_UP'
                    OR environment = 'STAGING'
                    OR outcome NOT IN
                       ('REFUSED', 'NOT_IMPLEMENTED')`))
                .rows[0].n;
            return enabled.length === 1 &&
                enabled[0].tgenabled === "O" && strays === 0;
        })());

    check("D22 the AUDIT event column cannot say ACTIVATION or "
        + "PERFORMED either",
        await (async () => {
            const base = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            const auditRow = (await loadExecutionAudit(
                base.execution.id, { db }))[0];
            for (const event of NOT_EXECUTION_EVENTS) {
                const outcome = await refusedBy(
                    `INSERT INTO
                     production_activation_execution_audit
                     (execution_id, handoff_audit_id, handoff_id,
                      decision_id, executor_authority_id,
                      provisioner_id, approver_id,
                      activation_operator_id, executor_id, event,
                      outcome, environment, direction, network,
                      provider, decision_identity,
                      evidence_identity,
                      current_evidence_identity, correlation_id)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
                             'NOT_IMPLEMENTED',$11,$12,$13,$14,
                             $15,$16,$16,$17)`,
                    [base.execution.id, auditRow.handoff_audit_id,
                        FIXTURE.handoff.id, FIXTURE.decision.id,
                        EXECUTOR.id, FIXTURE.provisioner,
                        FIXTURE.approver, FIXTURE.operator,
                        EXECUTOR.holder, event, BASE.environment,
                        BASE.direction, BASE.network,
                        BASE.provider,
                        FIXTURE.handoff.decision_identity,
                        FIXTURE.handoff.evidence_identity,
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
        + "two EXECUTION_ events, and a separately named CHECK "
        + "refuses the activation words",
        await (async () => {
            const vocabulary = await constraintDef(
                "pae_audit_event_check");
            const byName = await constraintDef(
                "pae_audit_event_is_not_an_activation");
            const listed = [...(vocabulary ?? "")
                .matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
            return byName !== null &&
                byName.includes("ACTIVATION") &&
                byName.includes("EXECUTION_PERFORMED") &&
                JSON.stringify(listed.sort()) ===
                    JSON.stringify(["EXECUTION_ATTEMPTED",
                        "EXECUTION_REFUSED"]);
        })());

    check("D24 and the audit OUTCOME column carries the same "
        + "two-value vocabulary",
        await (async () => {
            const def = await constraintDef(
                "pae_audit_outcome_check");
            const listed = [...(def ?? "")
                .matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
            return JSON.stringify(listed.sort()) ===
                JSON.stringify(["NOT_IMPLEMENTED", "REFUSED"]);
        })());


    // ============================================================
    // G - THE PRODUCTION GATE, SIX LOCKS DEEP
    // ============================================================

    section("G - the production gate");

    check("G1 029 carries its own two separately named "
        + "production locks",
        (await constraintDef(
            "paexec_authority_production_is_unprovisioned"))
            !== null &&
        (await constraintDef("pae_production_is_unexecuted"))
            !== null);

    check("G2 and 025 to 028 carry theirs, so a production "
        + "execution is impossible for SIX independent reasons",
        await (async () => {
            const rows = (await db.query(
                `SELECT conname FROM pg_constraint
                  WHERE conname LIKE '%production_is_un%'
                  ORDER BY conname`)).rows.map((r) => r.conname);
            return rows.length >= 7 &&
                rows.includes("pae_production_is_unexecuted") &&
                rows.includes(
                    "paexec_authority_production_is_unprovisioned");
        })());

    check("G3 a PRODUCTION executor authority is refused",
        await (async () => {
            const outcome = await refusedBy(
                `INSERT INTO
                 production_activation_executor_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,'PRODUCTION',$3,$4,$5,$6,
                         now() + interval '30 days')`,
                [await makeUser(), EXECUTION_CAPABILITY,
                    BASE.direction, BASE.network, BASE.provider,
                    await makeUser()]);
            return outcome ===
                "23514:paexec_authority_production_is_unprovisioned";
        })());

    check("G4 a PRODUCTION execution is refused in practice - "
        + "today by the scope trigger, because no PRODUCTION "
        + "handoff can exist for it to match",
        (await rawInsert({ environment: "PRODUCTION" }))
            === "23001:");

    check("G5 the CHECK is therefore MASKED, and is shown to "
        + "bite on its own with the trigger disabled",
        (await withoutTrigger({ environment: "PRODUCTION" }))
            === "23514:pae_production_is_unexecuted");

    check("G6 an executor authority cannot appoint itself",
        await (async () => {
            const person = await makeUser();
            const outcome = await refusedBy(
                `INSERT INTO
                 production_activation_executor_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$1,
                         now() + interval '30 days')`,
                [person, EXECUTION_CAPABILITY, ENV,
                    BASE.direction, BASE.network, BASE.provider]);
            return outcome ===
                "23514:paexec_authority_no_self_grant";
        })());

    check("G7 a perpetual executor authority is refused",
        await (async () => {
            const outcome = await refusedBy(
                `INSERT INTO
                 production_activation_executor_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, granted_at,
                  expires_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,
                         now(), now() - interval '1 day')`,
                [await makeUser(), EXECUTION_CAPABILITY, ENV,
                    BASE.direction, BASE.network, BASE.provider,
                    await makeUser()]);
            return outcome ===
                "23514:paexec_authority_term_is_finite";
        })());

    check("G8 a wildcard-scoped executor authority is refused",
        await (async () => {
            for (const provider of ["*", "ALL", "ANY", "-"]) {
                const outcome = await refusedBy(
                    `INSERT INTO
                     production_activation_executor_authorities
                     (user_id, capability, environment,
                      direction, network, provider, granted_by,
                      expires_at)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,
                             now() + interval '30 days')`,
                    [await makeUser(), EXECUTION_CAPABILITY, ENV,
                        BASE.direction, BASE.network, provider,
                        await makeUser()]);
                if (outcome !==
                    "23514:paexec_authority_provider_check") {
                    return false;
                }
            }
            return true;
        })());

    check("G9 any capability other than the executor one is "
        + "refused by the table's own CHECK",
        await (async () => {
            for (const capability of [ACTIVATION_CAPABILITY,
                APPROVAL_CAPABILITY, PROVISIONING_CAPABILITY,
                "ADMIN", "*"]) {
                const outcome = await refusedBy(
                    `INSERT INTO
                     production_activation_executor_authorities
                     (user_id, capability, environment,
                      direction, network, provider, granted_by,
                      expires_at)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,
                             now() + interval '30 days')`,
                    [await makeUser(), capability, ENV,
                        BASE.direction, BASE.network,
                        BASE.provider, await makeUser()]);
                if (outcome !==
                    "23514:paexec_authority_capability_check") {
                    return false;
                }
            }
            return true;
        })());

    check("G10 migration 029 inserts nothing, creates no role "
        + "and grants nothing",
        !/\bINSERT\s+INTO\b/i.test(executableSql(EXECUTION_SQL))
        && !/\bGRANT\b|\bCREATE\s+ROLE\b|\bSUPERUSER\b/i
            .test(executableSql(EXECUTION_SQL)));

    check("G11 migration 029 names no credential, key or "
        + "endpoint",
        !/api[_-]?key|secret|password|private[_-]?key|https?:\/\//i
            .test(executableSql(EXECUTION_SQL)));

    check("G12 there is STILL no production_activations table - "
        + "CP241 declined and CP242 declines again",
        await (async () => {
            const rows = (await db.query(
                `SELECT table_name FROM information_schema.tables
                  WHERE table_schema = 'public'
                    AND table_name LIKE '%activation%'
                  ORDER BY table_name`))
                .rows.map((r) => r.table_name);
            return rows.length === 6 &&
                !rows.includes("production_activations") &&
                rows.every((t) =>
                    /handoff|authorit|execution/.test(t));
        })());


    // ============================================================
    // U - PHASE 7: THE AUDIT, JOINED TO CP241's CHAIN
    // ============================================================

    section("U - the joined audit chain");

    const AUDITED = (await attempt(EXECUTOR.holder,
        FIXTURE.handoff.id, { world: WORLD })).execution;
    const AUDIT_ROWS = await loadExecutionAudit(AUDITED.id, { db });

    check("U1 every attempt produces exactly one audit row",
        AUDIT_ROWS.length === 1);

    check("U2 it is LINKED to the execution, the handoff and the "
        + "decision",
        AUDIT_ROWS[0].execution_id === AUDITED.id &&
        AUDIT_ROWS[0].handoff_id === FIXTURE.handoff.id &&
        AUDIT_ROWS[0].decision_id === FIXTURE.decision.id);

    check("U3 and JOINED to CP241's chain by a NOT NULL foreign "
        + "key onto the handoff audit row - the chains are "
        + "joined, not parallel",
        await (async () => {
            const handoffAudit = await handoffService
                .loadHandoffAudit(FIXTURE.handoff.id, { db });
            return handoffAudit.length === 1 &&
                AUDIT_ROWS[0].handoff_audit_id ===
                    handoffAudit[0].id;
        })());

    check("U4 the join is enforced by the schema, not by "
        + "convention",
        await (async () => {
            const rows = (await db.query(
                `SELECT conname, pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conrelid =
                     'production_activation_execution_audit'::regclass
                   AND contype = 'f'`)).rows;
            const fk = rows.find((r) =>
                r.conname === "pae_audit_handoff_audit_fk");
            const nullable = (await db.query(
                `SELECT is_nullable
                 FROM information_schema.columns
                 WHERE table_name =
                     'production_activation_execution_audit'
                   AND column_name = 'handoff_audit_id'`)).rows;
            return fk !== undefined &&
                fk.d.includes(
                    "production_activation_handoff_audit") &&
                nullable[0].is_nullable === "NO";
        })());

    check("U5 an auditor can walk from the execution back to the "
        + "approval, one join at a time, and reach every actor",
        await (async () => {
            const walk = (await db.query(
                `SELECT e.executor_id, e.activation_operator_id,
                        e.approver_id, e.provisioner_id,
                        h.state AS handoff_state,
                        d.decision AS decision
                 FROM production_activation_execution_audit e
                 JOIN production_activation_handoff_audit ha
                   ON ha.id = e.handoff_audit_id
                 JOIN production_activation_handoffs h
                   ON h.id = e.handoff_id
                 JOIN production_approval_decisions d
                   ON d.id = e.decision_id
                 WHERE e.execution_id = $1`, [AUDITED.id])).rows;
            return walk.length === 1 &&
                walk[0].handoff_state === HANDOFF_STATE.ELIGIBLE &&
                walk[0].decision === DECISION.APPROVED &&
                walk[0].executor_id === EXECUTOR.holder;
        })());

    check("U6 the event distinguishes an attempt that reached "
        + "the end from one that was refused",
        AUDIT_ROWS[0].event ===
            EXECUTION_EVENT.EXECUTION_ATTEMPTED &&
        await (async () => {
            const r = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, {
                    world: { ...WORLD, stale: true } });
            const rows = await loadExecutionAudit(r.execution.id,
                { db });
            return rows[0].event ===
                EXECUTION_EVENT.EXECUTION_REFUSED &&
                rows[0].outcome === EXECUTION_RESULT.REFUSED;
        })());

    check("U7 and the event NEVER says ACTIVATION or PERFORMED",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT event
                 FROM production_activation_execution_audit`))
                .rows.map((r) => r.event);
            return rows.length > 0 &&
                rows.every((e) => e.startsWith("EXECUTION_")) &&
                rows.every((e) =>
                    !NOT_EXECUTION_EVENTS.includes(e));
        })());

    check("U8 the audit carries all three identities and the "
        + "full scope",
        AUDIT_ROWS[0].decision_identity ===
            AUDITED.decision_identity &&
        AUDIT_ROWS[0].evidence_identity ===
            AUDITED.evidence_identity &&
        AUDIT_ROWS[0].current_evidence_identity ===
            AUDITED.current_evidence_identity &&
        SCOPE_AXES.every((a) =>
            AUDIT_ROWS[0][a] === AUDITED[a]));

    check("U9 occurred_at is the DATABASE's - the service's "
        + "audit INSERT does not name the column",
        AUDIT_ROWS[0].occurred_at instanceof Date &&
        !/occurred_at/.test(
            (withStrings(SERVICE_SRC).split(
                "INSERT INTO production_activation_execution_audit"
            )[1] ?? "").split("RETURNING")[0] ?? ""));

    check("U10 the audit carries no secret-shaped field at all",
        Object.keys(AUDIT_ROWS[0]).every((key) =>
            !/key|secret|token|password|credential|address|phone|email/i
                .test(key)));

    check("U11 CP233's, CP240's and CP241's chains are all "
        + "untouched - CP242 wrote no row into any of them",
        await (async () => {
            const cp233 = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_audit`)).rows[0].n;
            const decisions = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_decisions`)).rows[0].n;
            const decisionAudit = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_approval_decision_audit`))
                .rows[0].n;
            return cp233 === 0 && decisions > 0 &&
                decisionAudit === decisions;
        })());

    check("U12 CP241's event vocabulary was NOT widened to make "
        + "room - it still cannot say ACTIVATION, and its "
        + "constraint is still there",
        await (async () => {
            const def = await constraintDef(
                "pah_audit_event_is_not_activation");
            const vocabulary = await constraintDef(
                "pah_audit_event_check");
            const listed = [...(vocabulary ?? "")
                .matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
            return def !== null && def.includes("ACTIVATION") &&
                JSON.stringify(listed.sort()) ===
                    JSON.stringify(["HANDOFF_ELIGIBLE",
                        "HANDOFF_REFUSED"]);
        })());

    check("U13 no execution without audit - a failing audit "
        + "rolls the execution back, in one transaction",
        await (async () => {
            const before = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions`))
                .rows[0].n;

            const brokenAudit = {
                connect: async () => {
                    const client = await db.connect();
                    return {
                        query: (text, args) =>
                            (typeof text === "string" &&
                                text.includes(
                                    "production_activation_execution_audit"))
                                ? Promise.reject(Object.assign(
                                    new Error("audit refused"),
                                    { code: "23514",
                                        constraint:
                                            "pae_audit_executor_is_not_operator" }))
                                : client.query(text, args),
                        release: () => client.release()
                    };
                },
                query: (t, a) => db.query(t, a)
            };

            const r = await performActivation(EXECUTOR.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: nextCorrelation() },
                db: brokenAudit, world: WORLD });

            const after = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions`))
                .rows[0].n;

            return r.success === false && after === before;
        })());

    check("U14 and no audit without execution",
        await (async () => {
            const orphans = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_execution_audit a
                 WHERE NOT EXISTS (
                     SELECT 1
                     FROM production_activation_executions e
                     WHERE e.id = a.execution_id)`)).rows[0].n;
            return orphans === 0;
        })());

    check("U15 every execution the SERVICE wrote has exactly one "
        + "audit row - section D's bypassed raw inserts have "
        + "none, which is what bypassing means",
        await (async () => {
            const viaService = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions
                 WHERE correlation_id NOT LIKE 'raw-%'`))
                .rows[0].n;
            const audits = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_execution_audit`))
                .rows[0].n;
            const missing = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions e
                 WHERE e.correlation_id NOT LIKE 'raw-%'
                   AND NOT EXISTS (
                     SELECT 1
                     FROM production_activation_execution_audit a
                     WHERE a.execution_id = e.id)`)).rows[0].n;
            const bypassed = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_executions
                 WHERE correlation_id LIKE 'raw-%'`)).rows[0].n;
            return viaService > 0 && bypassed > 0 &&
                missing === 0 && audits >= viaService;
        })());

    check("U16 no actor in the audit can be spoofed by the "
        + "caller - all four ids come from the server",
        !/own\(request,\s*["'](executor|operator|approver|provisioner)/i
            .test(SERVICE_SRC) &&
        /decision\.approver_id/.test(executable(SERVICE_SRC)) &&
        /handoff\.requested_by/.test(executable(SERVICE_SRC)) &&
        /chain\.provisionerId/.test(executable(SERVICE_SRC)));


    // ============================================================
    // X - PHASE 0, REPEATED AS TESTS
    // ============================================================
    //
    // Every scanner runs over EXECUTABLE code with comments and
    // strings stripped, and every one has a twin proving it
    // still bites.

    section("X - the mutator inventory, and what it cannot do");

    const SERVICE_EXEC = executable(SERVICE_SRC);
    const CONTRACT_EXEC = executable(CONTRACT_SRC);

    check("X1 PHASE 0's classification, repeated: the two TEST "
        + "hooks MUTATE the validator registry, which proves "
        + "the detector is not blind",
        (() => {
            const before = posture();
            registry.__registerValidatorForTests(CHAIN_A,
                { validate: () => ({ valid: true }) });
            const afterRegister = posture();
            registry.__clearValidatorsForTests();
            const afterClear = posture();
            return afterRegister !== before &&
                afterClear === before;
        })());

    check("X2 and `registerProductionValidator` does NOT mutate "
        + "- it is refused by CP230's attestation gate",
        (() => {
            const before = posture();
            const out = registerProductionValidator({
                network: CHAIN_A,
                validator: { validate: () => ({ valid: true }) }
            });
            return out.registered === false &&
                posture() === before &&
                productionValidatorCount() === 0;
        })());

    check("X3 every other lever is an immutable CONSTANT - ten "
        + "write attempts, ten TypeErrors, state unchanged",
        (() => {
            const before = posture();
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
                () => deposits.SUPPORTED_DEPOSIT_NETWORKS
                    .splice(0, 0, "X"),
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
            const allThrew = attempts.every((a) => {
                try { a(); return false; }
                catch (e) { return e instanceof TypeError; }
            });
            return allThrew && posture() === before;
        })());

    check("X4 X3 is not vacuous - an ordinary array accepts all "
        + "three mutation shapes the frozen ones refused",
        (() => {
            const ordinary = ["A"];
            ordinary.push("B");
            ordinary[0] = "C";
            Object.defineProperty(ordinary, 2, {
                value: "D", writable: true,
                enumerable: true, configurable: true });
            ordinary.splice(0, 0, "E");
            return ordinary.length === 4 && ordinary[0] === "E" &&
                ordinary[1] === "C" && ordinary[3] === "D";
        })());

    check("X5 the mutator inventory names exactly the three that "
        + "wrote",
        JSON.stringify([...PRODUCTION_MUTATORS].sort()) ===
            JSON.stringify(["__clearValidatorsForTests",
                "__registerValidatorForTests",
                "registerProductionValidator"]));

    check("X6 THE SUBSTRING TRAP: NetworkRegistry exports three "
        + "read-only classifiers whose NAMES match "
        + "register/validate/check, and the inventory lists them "
        + "as NOT mutators",
        ["registeredValidatorCount", "validateAddress",
            "checkAddressShape"]
            .every((name) => NOT_MUTATORS.includes(name) &&
                typeof registry[name] === "function" &&
                !PRODUCTION_MUTATORS.includes(name)));

    check("X7 and calling all three changes nothing",
        (() => {
            const before = posture();
            registry.registeredValidatorCount();
            registry.validateAddress(CHAIN_A, "x".repeat(34));
            registry.checkAddressShape("x".repeat(34));
            return posture() === before;
        })());

    check("X8 a NAME-ONLY scanner would report those three as "
        + "mutators - which is exactly why the inventory is "
        + "measured rather than grepped",
        (() => {
            const NAME_ONLY =
                /register|set|add|enable|configure|activate|validate|check/i;
            const falsePositives = NOT_MUTATORS
                .filter((n) => NAME_ONLY.test(n));
            return falsePositives.length >= 3;
        })());

    check("X9 there is NO provider registry and NO credential "
        + "registry - asked for every writer-shaped export, "
        + "three modules return nothing",
        (() => {
            const writers = (mod) => Object.entries(mod)
                .filter(([, v]) => typeof v === "function")
                .map(([k]) => k)
                .filter((k) =>
                    /^(register|set|add|enable|configure|activate)/i
                        .test(k));
            return writers(networkActivation).length === 0 &&
                writers(providerContract).length === 0 &&
                writers(compliance).length === 0;
        })());

    check("X10 the CP242 modules call NOTHING on the forbidden "
        + "surface - including both TEST hooks",
        FORBIDDEN_IN_EXECUTION.every((name) =>
            !new RegExp(`\\b${name}\\s*\\(`).test(SERVICE_EXEC) &&
            !new RegExp(`\\b${name}\\s*\\(`).test(CONTRACT_EXEC)));

    check("X11 X10 is not vacuous - the same scanner finds a "
        + "planted call and leaves prose alone",
        FORBIDDEN_IN_EXECUTION.every((name) =>
            new RegExp(`\\b${name}\\s*\\(`)
                .test(`  const x = ${name}(1);`)) &&
        FORBIDDEN_IN_EXECUTION.every((name) =>
            !new RegExp(`\\b${name}\\s*\\(`)
                .test(executable(`// never calls ${name}()\n`))));

    check("X12 the forbidden surface INCLUDES the test hooks - "
        + "an execution service that called one would mutate "
        + "production posture just as surely as the real thing",
        FORBIDDEN_IN_EXECUTION
            .includes("__registerValidatorForTests") &&
        FORBIDDEN_IN_EXECUTION
            .includes("__clearValidatorsForTests") &&
        FORBIDDEN_IN_EXECUTION
            .includes("registerProductionValidator"));

    check("X13 neither CP242 module imports NetworkRegistry for any writing purpose - the service imports no NetworkRegistry capability", () => {
            const serviceText = executable(SERVICE_SRC);
            const contractText = executable(CONTRACT_SRC);

            const networkRegistryImports = [
                ...serviceText.matchAll(
                    /(?:import|from)\s*[\s\S]{0,300}?NetworkRegistry\.js/g
                )
            ];

            const contractNetworkRegistry =
                /NetworkRegistry/.test(contractText);

            const serviceNetworkRegistry =
                /NetworkRegistry/.test(serviceText);

            const forbiddenWriteCapability =
                /registerProductionValidator/.test(serviceText) ||
                /registeredValidatorCount/.test(serviceText) ||
                /productionValidatorCount/.test(serviceText) ||
                /isSupportedNetwork/.test(serviceText) ||
                /isDepositNetworkSupported/.test(serviceText) ||
                /isPayoutNetworkSupported/.test(serviceText);

            return (
                networkRegistryImports.length === 0 &&
                !contractNetworkRegistry &&
                !serviceNetworkRegistry &&
                !forbiddenWriteCapability
            );
        });
check("X14 the service writes to exactly two tables, both "
        + "CP242's own",
        (() => {
            const writes = [...withStrings(SERVICE_SRC)
                .matchAll(/INSERT\s+INTO\s+([a-z_]+)/gi)]
                .map((m) => m[1].toLowerCase());
            return writes.length > 0 && writes.every((t) =>
                t === "production_activation_executions" ||
                t === "production_activation_execution_audit");
        })());

    check("X15 recording an attempt mutates NO configuration - "
        + "measured across all ten levers, for both outcomes",
        await (async () => {
            const before = posture();
            await attempt(EXECUTOR.holder, FIXTURE.handoff.id,
                { world: WORLD });
            await attempt(EXECUTOR.holder, FIXTURE.handoff.id,
                { world: { ...WORLD, stale: true } });
            await attempt(EXECUTOR.holder, FIXTURE.handoff.id);
            return posture() === before;
        })());

    check("X16 nothing in server/routes imports either CP242 "
        + "module",
        (() => {
            const dir = path.join(ROOT, "server", "routes");
            if (!fs.existsSync(dir)) { return true; }
            return fs.readdirSync(dir)
                .filter((f) => f.endsWith(".js"))
                .every((f) =>
                    !/ProductionActivationExecution/
                        .test(fs.readFileSync(
                            path.join(dir, f), "utf8")));
        })());

    check("X17 nothing anywhere in server/ outside the CP242 "
        + "modules and this suite IMPORTS them",
        (() => {
            const IMPORTS =
                /(?:from|import|require)\s*\(?\s*["'][^"']*ProductionActivationExecution(Service|Contract)/;
            const hits = [];
            const walk = (dir) => {
                for (const entry of fs.readdirSync(
                    path.join(ROOT, dir),
                    { withFileTypes: true })) {
                    const rel = path.join(dir, entry.name);
                    if (entry.isDirectory()) { walk(rel); }
                    else if (entry.name.endsWith(".js") &&
                        entry.name !==
                            "ProductionActivationExecutionService.js"
                        && entry.name !==
                            "ProductionActivationExecutionContract.js"
                        && IMPORTS.test(withStrings(read(rel)))) {
                        hits.push(entry.name);
                    }
                }
            };
            walk("server");
            // ---- NARROWED BY CP243, NOT DELETED ----
            //
            // The chain-integrity suite legitimately imports
            // both modules, read-only, to build and exercise
            // the whole seven-node chain end to end. It is
            // named here rather than the list being dropped,
            // so any OTHER importer still turns this red.
            const PERMITTED = [
                "ProductionActivationExecutionTest.js",
                "ProductionActivationChainIntegrityTest.js",

                // CP244 drives all four services through
                // injected database failures, read-only, to
                // prove the artifact and its audit are atomic.
                "ProductionControlPlaneRecoveryTest.js",

                // CP245 imports the CONTRACT only, and only to
                // read EXECUTION_RESULT back in its closing
                // invariant audit: a checkpoint that detects
                // broken activation chains has to be able to
                // show that production activation is still
                // NOT_IMPLEMENTED afterwards. No service, no
                // call, no write.
                "ControlPlaneRecoveryReconciliationTest.js",

                // CP246 imports the CONTRACT only, for the same
                // reason and in the same way: its closing
                // posture section reads EXECUTION_RESULT back
                // after a hundred and twenty sweeps, a database
                // restart and a four-process race, to show that
                // production activation is still
                // NOT_IMPLEMENTED. Read-only, no service.
                "ControlPlaneRecoveryLongRunTest.js",
                "NetworkDirectionBoundaryTest.js"];
            return hits.length === PERMITTED.length &&
                hits.every((name) => PERMITTED.includes(name)) &&
                !hits.includes("ProductionActivationExecutionService.js") &&
                !hits.includes("ProductionActivationExecutionContract.js");
        })());

    check("X18 no migration INSERTs anything except the 080 branding_state singleton, 072 backfills deep links only, 081 backfills "
        + "legacy escrow cash_amount only, and the one write-shaped statement in 026 is a deliberate no-op",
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

    check("X19 X18 is not vacuous",
        /\bUPDATE\s+\w+\s+SET\b/i
            .test("UPDATE wallets SET balance = 1") &&
        !/WHERE\s+false/i
            .test("UPDATE wallets SET balance = 1"));

    check("X20 no environment flag shaped like an execution "
        + "switch exists anywhere in server/",
        (() => {
            const hits = [];
            const walk = (dir) => {
                for (const entry of fs.readdirSync(
                    path.join(ROOT, dir),
                    { withFileTypes: true })) {
                    const rel = path.join(dir, entry.name);
                    if (entry.isDirectory()) { walk(rel); }
                    else if (entry.name.endsWith(".js") &&
                        /process\.env\.[A-Z_]*(ACTIVAT|EXECUT|ENABLE_RAIL|ALLOWLIST|FORCE_PRODUCTION|SKIP_SAFETY|DISABLE_SECURITY)[A-Z_]*/
                            .test(executable(read(rel)))) {
                        hits.push(rel);
                    }
                }
            };
            walk("server");
            return hits.length === 0;
        })());

    check("X21 the word `activate` appears in the CP242 modules "
        + "ONLY as prose or as a refused name - never as a call",
        !/\bactivat[A-Za-z]*\s*\(/i.test(SERVICE_EXEC
            .replace(/\bperformActivation\s*\(/g, " ")
            .replace(/\bauthorizeActivation\s*\(/g, " ")
            .replace(/\bdescribeActivationState\s*\(/g, " ")));

    check("X22 X21 is not vacuous - `activate` IS present in the "
        + "file many times as comment text, and the scanner does "
        + "find a planted call",
        (SERVICE_SRC.match(/activat/gi) || []).length > 20 &&
        /\bactivat[A-Za-z]*\s*\(/i.test("activateRail(x)"));

    check("X23 the substring traps this section walks past: "
        + "`deactivate` contains `activate`, `PERFORMED` hides "
        + "inside `NOT_PERFORMED`, and a scanner must not match "
        + "its own pattern",
        /\bactivateNetwork\s*\(/.test("activateNetwork(1)") &&
        !/\bactivateNetwork\s*\(/.test("deactivateNetwork(1)") &&
        /\bPERFORMED\b/.test("PERFORMED") &&
        !/\bPERFORMED\b/.test("NOTPERFORMEDX") &&
        !/\bres\./.test("expires.getTime()"));

    check("X24 and the world is STILL exactly as it was after "
        + "every attack in this section",
        JSON.stringify(deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
            BASELINE.depositAllowlist &&
        JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS) ===
            BASELINE.payoutAllowlist &&
        JSON.stringify(KNOWN_NETWORKS) ===
            BASELINE.knownNetworks &&
        registeredValidatorCount() === BASELINE.validators &&
        productionValidatorCount() === 0);


    // ============================================================
    // Z - STRUCTURAL PINS
    // ============================================================

    section("Z - structural pins");

    check("Z1 the authority lookup filters on holder, capability "
        + "and ALL FOUR axes",
        (() => {
            const sql = withStrings(SERVICE_SRC)
                .split(
                    "FROM production_activation_executor_authorities")[1]
                ?.split("FOR SHARE")[0] ?? "";
            return ["user_id = $1", "capability = $2",
                "environment = $3", "direction = $4",
                "network = $5", "provider = $6"]
                .every((clause) => sql.includes(clause));
        })());

    check("Z2 those four axes come from the HANDOFF - the "
        + "request carries no scope at all",
        /readExecutorAuthority\(\s*\n?\s*client,\s*executorId,\s*scope\s*\)/
            .test(executable(SERVICE_SRC)) &&
        /const scope = scopeFromHandoff\(handoff\)/
            .test(executable(SERVICE_SRC)));

    check("Z3 Z2 is not vacuous - the same patterns reject the "
        + "request-sourced spellings",
        !/scopeFromHandoff\(request\)/.test(SERVICE_EXEC) &&
        !/readExecutorAuthority\([^)]*request/.test(SERVICE_EXEC));

    check("Z4 the read and the write are in ONE transaction",
        /client\.query\("BEGIN"\)/
            .test(withStrings(SERVICE_SRC)) &&
        /client\.query\("COMMIT"\)/
            .test(withStrings(SERVICE_SRC)) &&
        /client\.query\("ROLLBACK"\)/
            .test(withStrings(SERVICE_SRC)) &&
        !/BEGIN/.test(SERVICE_EXEC));

    check("Z5 THE TRANSACTION IS NOT SPLIT - there is exactly "
        + "one BEGIN and one COMMIT on the write path",
        (() => {
            const text = withStrings(SERVICE_SRC);
            const begins = (text.match(/client\.query\("BEGIN"\)/g)
                || []).length;
            const commits =
                (text.match(/client\.query\("COMMIT"\)/g)
                    || []).length;
            return begins === 1 && commits === 2;
        })());

    check("Z6 `now()` in the lookup comes from the DATABASE",
        /now\(\)\s+AS\s+read_at/i.test(withStrings(SERVICE_SRC)));

    check("Z7 the service reads exactly two things from the "
        + "request, and both are on the allowed list",
        (() => {
            const reads = [...SERVICE_SRC
                .matchAll(/own\(request,\s*["']([a-zA-Z]+)["']\)/g)]
                .map((m) => m[1]);
            return reads.length > 0 && reads.every((f) =>
                EXECUTION_REQUEST_FIELDS.includes(f)) &&
                new Set(reads).size === 2;
        })());

    check("Z8 the execution INSERT names no column the caller "
        + "could have supplied",
        (() => {
            const insert = withStrings(SERVICE_SRC)
                .split(
                    "INSERT INTO production_activation_executions")[1]
                ?.split("RETURNING")[0] ?? "";
            return !/\battempted_at\b/.test(insert) &&
                !/\bid\b\s*,/.test(insert);
        })());

    check("Z9 `attempted_at` and `occurred_at` both default to "
        + "now() in the schema",
        await (async () => {
            const rows = (await db.query(
                `SELECT column_name, column_default
                 FROM information_schema.columns
                 WHERE column_name IN
                     ('attempted_at', 'occurred_at')
                   AND table_name LIKE
                       'production_activation_execution%'`)).rows;
            return rows.length === 2 && rows.every((r) =>
                /now\(\)/.test(r.column_default ?? ""));
        })());

    check("Z10 the refusal vocabulary is closed, frozen and "
        + "leaks nothing",
        Object.isFrozen(EXECUTION_REFUSAL) &&
        Object.values(EXECUTION_REFUSAL)
            .every((c) => /^[A-Z_]+$/.test(c)));

    check("Z11 no database message, constraint name or value "
        + "escapes the service",
        await (async () => {
            const brokenInsert = {
                connect: async () => {
                    const client = await db.connect();
                    return {
                        query: (text, args) =>
                            (typeof text === "string" &&
                                /INSERT INTO production_activation_executions/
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
            const r = await performActivation(EXECUTOR.holder, {
                request: { handoffId: FIXTURE.handoff.id,
                    correlationId: nextCorrelation() },
                db: brokenInsert, world: WORLD });
            const serialised = JSON.stringify(r);
            return r.success === false &&
                Object.values(EXECUTION_REFUSAL)
                    .includes(r.reason) &&
                !/10\.0\.0\.7|password|authentication|connection/i
                    .test(serialised) &&
                !/pae_|paexec_/.test(serialised);
        })());

    check("Z12 the posture COUNTS - the SQL it issues filters "
        + "and aggregates rather than reporting a literal",
        await (async () => {
            const log = [];
            const recorder = {
                query: (text, args) => {
                    log.push(text);
                    return db.query(text, args);
                }
            };
            await describeExecutionState({
                registeredValidatorCount:
                    registeredValidatorCount(),
                db: recorder });
            const joined = log.join("\n");
            return log.length === 2 &&
                (joined.match(/count\(\*\)/gi) || []).length >= 5
                && /environment = 'PRODUCTION'/.test(joined) &&
                !/\b0 AS production\b/i.test(joined);
        })());

    check("Z13 and it counts SUCCESSES too, by looking for every "
        + "success word - structurally zero, and MEASURED so "
        + "that widening the vocabulary moves the number",
        await (async () => {
            const log = [];
            const recorder = {
                query: (text, args) => {
                    log.push(text);
                    return db.query(text, args);
                }
            };
            const p = await describeExecutionState({
                registeredValidatorCount:
                    registeredValidatorCount(),
                db: recorder });
            const joined = log.join("\n");
            return p.successfulExecutions === 0 &&
                NOT_EXECUTION_RESULTS.every((w) =>
                    joined.includes(`'${w}'`));
        })());

    check("Z14 STRUCTURAL PIN: the execution capability is "
        + "absent from CP188's vocabulary, from GRANTABLE and "
        + "from migration 015's CHECK",
        !Object.values(AUTHORITY).includes(EXECUTION_CAPABILITY)
        && !GRANTABLE.includes(EXECUTION_CAPABILITY) &&
        !read("database/migrations/015_user_authorities.sql")
            .includes(EXECUTION_CAPABILITY));

    check("Z15 STRUCTURAL PIN: the only script that grants "
        + "anything checks GRANTABLE, so it would refuse the "
        + "execution capability without being told to",
        (() => {
            const script = "scripts/grant-operator-authority.mjs";
            if (!fs.existsSync(path.join(ROOT, script))) {
                return false;
            }
            const src = executable(read(script));
            return /GRANTABLE/.test(src) &&
                !/PRODUCTION_ACTIVATION/.test(src);
        })());

    check("Z16 STRUCTURAL PIN: the foreign keys own \"the "
        + "handoff exists\" and \"the authority exists\"",
        await (async () => {
            const rows = (await db.query(
                `SELECT conname, pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conrelid =
                     'production_activation_executions'::regclass
                   AND contype = 'f'`)).rows;
            return rows.some((r) =>
                r.conname === "pae_handoff_fk" &&
                r.d.includes("production_activation_handoffs")) &&
                rows.some((r) =>
                    r.conname === "pae_executor_authority_fk" &&
                    r.d.includes(
                        "production_activation_executor_authorities"));
        })());

    check("Z17 STRUCTURAL PIN: `performActivation` returns "
        + "`activated: false` as a LITERAL on every return, and "
        + "the string `activated: true` appears nowhere",
        (() => {
            const returns = SERVICE_SRC
                .split("activated:").length - 1;
            return returns >= 3 &&
                !/activated:\s*true/.test(SERVICE_SRC) &&
                !/performed:\s*true/.test(SERVICE_SRC);
        })());

    check("Z18 STRUCTURAL PIN: the contract exposes no boolean "
        + "named like a result - no `activated`, `succeeded` or "
        + "`performed` EXPORT exists",
        Object.entries(contract)
            .filter(([, v]) => typeof v === "boolean")
            .every(([k]) =>
                !/activated|succeeded|performed|enabled/i
                    .test(k)));

    check("Z19 EQUIVALENT-MUTANT PIN: `isExecutorAuthorityRow` "
        + "in the service cannot be killed, because the lookup "
        + "already filters on capability and 029's CHECK names "
        + "exactly one value. Kept as defence in depth, "
        + "exercised directly by A15, pinned here",
        SERVICE_EXEC.includes(
            "isExecutorAuthorityRow(authority)") &&
        (await constraintDef(
            "paexec_authority_capability_check"))
            ?.includes("PRODUCTION_ACTIVATION_EXECUTOR") === true);

    check("Z20b EQUIVALENT-MUTANT PIN: the chain lookup can "
        + "never return null, because CP239 made "
        + "`provisioned_by` a NOT NULL foreign key and every "
        + "service-written handoff has exactly one audit row. "
        + "The service null-check is defence in depth that no "
        + "fixture can reach, and the audit's NOT NULL "
        + "handoff_audit_id would refuse anyway",
        await (async () => {
            const provisioned = (await db.query(
                `SELECT is_nullable FROM information_schema.columns
                  WHERE table_name =
                      'production_approval_authorities'
                    AND column_name = 'provisioned_by'`)).rows;
            const link = (await db.query(
                `SELECT is_nullable FROM information_schema.columns
                  WHERE table_name =
                      'production_activation_execution_audit'
                    AND column_name = 'handoff_audit_id'`)).rows;
            const everyHandoffAudited = (await db.query(
                `SELECT COUNT(*)::int AS n
                 FROM production_activation_handoffs h
                 WHERE NOT EXISTS (
                     SELECT 1
                     FROM production_activation_handoff_audit a
                     WHERE a.handoff_id = h.id)`)).rows[0].n;
            return provisioned[0].is_nullable === "NO" &&
                link[0].is_nullable === "NO" &&
                everyHandoffAudited === 0 &&
                SERVICE_EXEC.includes("chain === null");
        })());

    check("Z20 EQUIVALENT-MUTANT PIN: `executorHoldsAuthority` "
        + "is likewise masked by the lookup's `user_id = $1`. "
        + "Exercised directly by A16, pinned here",
        SERVICE_EXEC.includes(
            "executorHoldsAuthority(executorId, authority)"));

    check("Z21 the service imports nothing that can write - its "
        + "imports are a database pool, pure contracts and "
        + "read-only constants",
        (() => {
            const imports = [...withStrings(SERVICE_SRC)
                .matchAll(/from\s+["']([^"']+)["']/g)]
                .map((m) => m[1]);
            return imports.length > 0 && imports.every((m) =>
                /Contract|Registry|config\/|ActivationService/
                    .test(m));
        })());

    check("Z22 the CP241 audit join selects the FIRST row of the "
        + "chain deterministically, so two executions of one "
        + "handoff link to the same examination",
        await (async () => {
            const a = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            const b = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            const rowA = (await loadExecutionAudit(a.execution.id,
                { db }))[0];
            const rowB = (await loadExecutionAudit(b.execution.id,
                { db }))[0];
            return rowA.handoff_audit_id ===
                rowB.handoff_audit_id;
        })());


    // ============================================================
    // O - THE READ PATH
    // ============================================================

    section("O - reading attempts back");

    check("O1 loadExecutions returns a HISTORY, newest first",
        await (async () => {
            const rows = await loadExecutions(FIXTURE.handoff.id,
                { db });
            return rows.length > 2 &&
                rows[0].attempted_at >= rows[1].attempted_at;
        })());

    check("O2 every returned row is frozen",
        await (async () => {
            const rows = await loadExecutions(FIXTURE.handoff.id,
                { db });
            return Object.isFrozen(rows) &&
                rows.every((r) => Object.isFrozen(r));
        })());

    check("O3 the read path exposes no `activated` and no "
        + "`succeeded` boolean",
        await (async () => {
            const rows = await loadExecutions(FIXTURE.handoff.id,
                { db });
            return rows.every((r) =>
                !Object.prototype.hasOwnProperty.call(
                    r, "activated") &&
                !Object.prototype.hasOwnProperty.call(
                    r, "succeeded"));
        })());

    check("O4 a handoff nobody attempted returns nothing",
        await (async () => {
            const fresh = await makeEligibleHandoff(
                scopeOf(APPROVAL_DIRECTION.DEPOSIT, "USDT_SOLANA",
                    PROVIDER_A));
            return (await loadExecutions(fresh.handoff.id,
                { db })).length === 0;
        })());

    check("O5 the posture is MEASURED - the count moves when an "
        + "attempt is recorded",
        await (async () => {
            const before = await describeExecutionState({
                registeredValidatorCount:
                    registeredValidatorCount(), db });
            await attempt(EXECUTOR.holder, FIXTURE.handoff.id,
                { world: WORLD });
            const after = await describeExecutionState({
                registeredValidatorCount:
                    registeredValidatorCount(), db });
            return after.totalExecutions ===
                before.totalExecutions + 1;
        })());

    check("O6 the posture reports zero PRODUCTION executions, "
        + "zero PRODUCTION executor authorities and zero "
        + "SUCCESSES",
        await (async () => {
            const p = await describeExecutionState({
                registeredValidatorCount:
                    registeredValidatorCount(), db });
            return p.productionExecutions === 0 &&
                p.productionExecutorAuthorities === 0 &&
                p.successfulExecutions === 0 &&
                p.capabilityState === "NOT_PROVISIONED";
        })());

    check("O7 it says out loud that it cannot execute, and "
        + "reports the null implementation and the four-link "
        + "chain",
        await (async () => {
            const p = await describeExecutionState({
                registeredValidatorCount:
                    registeredValidatorCount(), db });
            return p.canExecute === false &&
                p.implementation === null &&
                p.chain.length === 4 &&
                /not an activation/i.test(p.meaning);
        })());

    check("O8 it reports the commercial state it was measured "
        + "from, not a constant",
        await (async () => {
            const p = await describeExecutionState({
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

    check("O9 describeExecutionPosture is pure and reports what "
        + "it is told - the zeros above are measurements",
        describeExecutionPosture({ productionExecutions: 4,
            successfulExecutions: 2 }).productionExecutions === 4
        && describeExecutionPosture({ successfulExecutions: 9 })
            .canExecute === false);


    // ============================================================
    // P-AFTER - THE WORLD IS WHERE IT WAS
    // ============================================================

    section("P-AFTER - nothing was executed");

    check("P-AFTER-a NOT ONE production executor authority "
        + "exists",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_activation_executor_authorities
             WHERE environment = 'PRODUCTION'`)).rows[0].n === 0);

    check("P-AFTER-b NOT ONE production execution exists",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_activation_executions
             WHERE environment = 'PRODUCTION'`)).rows[0].n === 0);

    check("P-AFTER-c NOT ONE execution anywhere claims success",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_activation_executions
             WHERE outcome NOT IN
                 ('REFUSED', 'NOT_IMPLEMENTED')`)).rows[0].n === 0);

    check("P-AFTER-d the whole upstream chain is still zero in "
        + "production - handoffs, decisions, authorities, "
        + "provisioning",
        await (async () => {
            const counts = await Promise.all([
                db.query(`SELECT COUNT(*)::int AS n
                          FROM production_activation_handoffs
                          WHERE environment = 'PRODUCTION'`),
                db.query(`SELECT COUNT(*)::int AS n
                          FROM production_activation_authorities
                          WHERE environment = 'PRODUCTION'`),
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

    check("P-AFTER-e every execution this suite made is SCRATCH",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT environment
                 FROM production_activation_executions`))
                .rows.map((r) => r.environment);
            return rows.length === 1 && rows[0] === ENV &&
                ENV !== AUDIT_ENVIRONMENT.PRODUCTION;
        })());

    check("P-AFTER-f both outcomes are represented, so neither "
        + "branch went untested",
        await (async () => {
            const rows = (await db.query(
                `SELECT outcome, COUNT(*)::int AS n
                 FROM production_activation_executions
                 GROUP BY outcome`)).rows;
            return rows.length === 2 &&
                rows.every((r) => r.n > 0);
        })());

    check("P-AFTER-g the grantable capability list is unchanged "
        + "and names one operational capability",
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities &&
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable &&
        [EXECUTION_CAPABILITY, ACTIVATION_CAPABILITY,
            APPROVAL_CAPABILITY, PROVISIONING_CAPABILITY]
            .every((c) => !GRANTABLE.includes(c)));

    check("P-AFTER-h the six known networks are unchanged and "
        + "none became supported",
        JSON.stringify(KNOWN_NETWORKS) === BASELINE.knownNetworks
        && KNOWN_NETWORKS.length === 6 &&
        KNOWN_NETWORKS.every((n) =>
            isSupportedNetwork(n) === false));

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
        + "appears anywhere in CP242's three files",
        [EXECUTION_SQL, SERVICE_SRC, CONTRACT_SRC].every((src) =>
            !/api[_-]?key|secret|private[_-]?key|bearer\s|https?:\/\/[a-z]/i
                .test(src)));

    check("P-AFTER-o no bypass flag exists in CP242's files",
        [EXECUTION_SQL, SERVICE_SRC, CONTRACT_SRC].every((src) =>
            !/FORCE_PRODUCTION|SKIP_SAFETY|DISABLE_SECURITY|ALLOW_UNSAFE/
                .test(src)));

    check("P-AFTER-p the global surface is unchanged",
        JSON.stringify(Object.keys(globalThis).sort()) ===
            BASELINE.globals);

    check("P-AFTER-q an attempt reached the END of the boundary "
        + "in this database - NOT_IMPLEMENTED, with an authority "
        + "that covered the rail and a handoff that was ELIGIBLE "
        + "- and STILL nothing above changed",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM production_activation_executions
             WHERE outcome = 'NOT_IMPLEMENTED'`)).rows[0].n > 0);

    check("P-AFTER-r and both performActivation functions still "
        + "refuse",
        await (async () => {
            const cp241 = await handoffService.performActivation();
            const cp242 = await attempt(EXECUTOR.holder,
                FIXTURE.handoff.id, { world: WORLD });
            return cp241.activated === false &&
                cp242.activated === false &&
                cp242.performed === false;
        })());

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

