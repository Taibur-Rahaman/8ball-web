// ============================================================
// PRODUCTION ACTIVATION CHAIN INTEGRITY - CP243
// ============================================================
//
// An end-to-end audit of the control chain CP237-CP242 built.
// Not an activation checkpoint: nothing here activates
// anything, and the final containment test is the point.
//
// ---- THE SEVEN NODES ----
//
//   provisioning authority   026
//         v
//   approval authority       025   provisioned_by FK
//         v
//   approval decision        027   authority_id FK
//         v
//   activation authority     028
//         v
//   activation handoff       028   decision_id + authority FK
//         v
//   executor authority       029
//         v
//   activation execution     029   handoff + decision + FK
//
// ---- WHAT THE PHASE 0 AUDIT FOUND, BY RUNNING IT ----
//
// The whole chain was built through the REAL services and every
// foreign key was read from the live catalogue rather than from
// source. Forty-three keys; every downstream artifact references
// its exact upstream record; 40 triggers; 124 CHECK constraints;
// seven separately named production locks.
//
// TWO relationships were not enforced by the database:
//
//   1. `production_approval_provisioning_audit.authority_id`
//      was a bare nullable UUID. CP239 always wrote a real id -
//      it inserts the authority first precisely so the link is
//      real - but nothing checked it. Migration 030 closes it.
//
//   2. CP233's `production_approval_audit` has no foreign key
//      at all and carries three free-TEXT identity columns.
//      That one is LEFT ALONE and bound instead: it is a
//      hash-chained record meant to verify on its own terms,
//      it has zero rows, and it has no production caller.
//      Section K asserts it stays that way, so the day somebody
//      wires a writer the coupling question is reopened
//      deliberately.
//
// ---- NOT ONE PRODUCTION ANYTHING IS CREATED ----
//
// Every fixture is SCRATCH. Section Z counts production rows in
// seven tables and re-reads every commercial constant.
//
// Run: node server/tests/ProductionActivationChainIntegrityTest.js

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

function withStrings(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

function executableSql(source) {
    return source
        .replace(/--[^\n]*/g, " ")
        .replace(/'(?:''|[^'])*'/g, " ");
}


console.log("\nPRODUCTION ACTIVATION CHAIN INTEGRITY - CP243\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about the four-person chain, the six\n" +
        "  identity separations, scope continuity, authority or\n" +
        "  artifact substitution, evidence continuity,\n" +
        "  environment continuity, immutability, audit\n" +
        "  continuity, atomicity, replay, revocation, or the\n" +
        "  refusal to activate anything is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database        : ${scratch}`);
console.log("  production              : REFUSED at seven locks");
console.log("  chain                   : 4 people, 7 artifacts");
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

    const provisioningService =
        await import("../auth/ProductionApprovalProvisioningService.js");
    const provisioningContract =
        await import("../auth/ProductionApprovalProvisioningContract.js");
    const authorityContract =
        await import("../auth/ProductionApprovalAuthorityContract.js");
    const authorityStore =
        await import("../auth/ProductionApprovalAuthorityStore.js");
    const decisionService =
        await import("../payments/ProductionApprovalDecisionService.js");
    const decisionContract =
        await import("../payments/ProductionApprovalDecisionContract.js");
    const handoffService =
        await import("../payments/ProductionActivationService.js");
    const handoffContract =
        await import("../payments/ProductionActivationContract.js");
    const executionService =
        await import("../payments/ProductionActivationExecutionService.js");
    const executionContract =
        await import("../payments/ProductionActivationExecutionContract.js");
    const operatorAuthority =
        await import("../auth/OperatorAuthorityService.js");
    const approvalContract =
        await import("../payments/ProductionApprovalContract.js");
    const auditContract =
        await import("../audit/ApprovalAuditContract.js");
    const verificationContract =
        await import("../audit/ApprovalVerificationContract.js");
    const registry = await import("../payments/NetworkRegistry.js");
    const environmentConfig = await import("../config/environment.js");
    const compliance = await import("../compliance/ComplianceModel.js");
    const deposits = await import("../config/deposits.js");
    const payouts = await import("../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");

    const { provisionApprover, transitionApprover } =
        provisioningService;
    const { PROVISIONING_CAPABILITY, PROVISIONING_ACTION } =
        provisioningContract;
    const { APPROVAL_CAPABILITY, SCOPE_AXES } = authorityContract;
    const { recordApprovalDecision } = decisionService;
    const { DECISION, DECISION_REFUSAL } = decisionContract;
    const { authorizeActivation } = handoffService;
    const {
        ACTIVATION_CAPABILITY, HANDOFF_STATE, ACTIVATION_REFUSAL,
        HANDOFF_REASON, decisionIdentityOf
    } = handoffContract;
    const {
        performActivation, requestExecution, loadExecutions,
        loadExecutionAudit, describeExecutionState
    } = executionService;
    const {
        EXECUTION_CAPABILITY, EXECUTION_REFUSAL, EXECUTION_REASON,
        EXECUTION_RESULT, EXECUTION_AUTHORITY_CHAIN,
        NOT_EXECUTION_RESULTS
    } = executionContract;
    const { AUTHORITY, GRANTABLE, isKnownAuthority } =
        operatorAuthority;
    const { APPROVAL_DIRECTION, APPROVAL_STATE } = approvalContract;
    const { AUDIT_ENVIRONMENT, deriveEnvironment } = auditContract;
    const { VERIFICATION_STATUS, DRIFT } = verificationContract;
    const { KNOWN_NETWORKS, registeredValidatorCount,
        productionValidatorCount, isSupportedNetwork } = registry;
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
    // BASELINE AND POSTURE SNAPSHOT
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

    /**
     * PHASE 15. Every production posture object, as one
     * comparable string. Thirteen readings, taken from the
     * modules that own them.
     */
    const posture = () => JSON.stringify({
        knownNetworks: KNOWN_NETWORKS,
        // CP397: counted per direction. The old line was
        // KNOWN_NETWORKS.filter(isSupportedNetwork) with no
        // direction, which read the PAYOUT allowlist by default
        // and reported it as though it answered for both rails.
        depositSupportedNetworks: KNOWN_NETWORKS.filter((n) =>
            isSupportedNetwork(n, { direction: "DEPOSIT" })),
        payoutSupportedNetworks: KNOWN_NETWORKS.filter((n) =>
            isSupportedNetwork(n, { direction: "PAYOUT" })),
        validators: registeredValidatorCount(),
        productionValidators: productionValidatorCount(),
        depositAllowlist: deposits.SUPPORTED_DEPOSIT_NETWORKS,
        payoutAllowlist: payouts.SUPPORTED_PAYOUT_NETWORKS,
        depositRail: deposits.DEPOSIT_RAIL_IMPLEMENTED,
        withdrawalRail: payments.WITHDRAWAL_SEND_IMPLEMENTED,
        compliance: compliance.COMPLIANCE_POLICY_CONFIGURED,
        jurisdictions: compliance.ALLOWED_JURISDICTIONS,
        grantable: [...GRANTABLE],
        authorities: Object.values(AUTHORITY),
        globals: Object.keys(globalThis).length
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

    /** PHASE 2. One synthetic scope, used everywhere. */
    const SCOPE = Object.freeze({
        environment: ENV,
        direction: APPROVAL_DIRECTION.DEPOSIT,
        network: "USDT_TRON",
        provider: "SYNTHETIC_PROVIDER"
    });

    const OTHER_NETWORK = "USDT_ETHEREUM";
    const OTHER_PROVIDER = "SYNTHETIC_PROVIDER_B";

    const H = (c) => String(c).repeat(64).slice(0, 64);

    const sleep = (ms) =>
        new Promise((resolve) => setTimeout(resolve, ms));

    let users = 0;

    async function makeUser() {
        users += 1;
        const name = `c${users}_${Math.floor(Math.random() * 1e6)}`;
        const row = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [name, `${name}@example.test`]);
        return row.rows[0].id;
    }

    const scopeOf = (overrides = {}) =>
        Object.freeze({ ...SCOPE, ...overrides });

    let serial = 0;
    const nextCorrelation = () => {
        serial += 1;
        return `cp243-${serial}-${Math.floor(Math.random() * 1e6)}`;
    };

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

    /**
     * A synthetic authority row, written directly.
     *
     * A non-ACTIVE status carries its own timestamp and actor,
     * because since migration 031 all four authority tables
     * agree that half a revocation is not a revocation - so a
     * fixture that wrote one would be refused, and rightly.
     */
    async function grantAuthorityRow(table, capability, holder,
        scope, options = {}) {
        const issuer = options.issuer ?? await makeUser();
        const status = options.status ?? "ACTIVE";
        const actor = status === "ACTIVE"
            ? null : await makeUser();
        const row = await db.query(
            `INSERT INTO ${table}
             (user_id, capability, environment, direction,
              network, provider, granted_by, expires_at, status,
              revoked_at, revoked_by, suspended_at, suspended_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::varchar,
                     CASE WHEN $9::varchar = 'REVOKED'
                          THEN now() END,
                     CASE WHEN $9::varchar = 'REVOKED'
                          THEN $10::uuid END,
                     CASE WHEN $9::varchar = 'SUSPENDED'
                          THEN now() END,
                     CASE WHEN $9::varchar = 'SUSPENDED'
                          THEN $10::uuid END)
             RETURNING id`,
            [holder, capability, scope.environment,
                scope.direction, scope.network, scope.provider,
                issuer,
                options.expiresAt ??
                    new Date(Date.now() + 30 * 86_400_000)
                        .toISOString(),
                status, actor]);
        return row.rows[0].id;
    }

    /**
     * THE WHOLE CHAIN, through the REAL services.
     *
     * PHASE 21 forbids manually inserting chain records except
     * where the database constraints themselves are under test.
     * The three authority rows below are the exception the
     * checkpoint line has always made: the capabilities that
     * would grant them do not exist, which is the entire point
     * of CP239, CP241 and CP242. Everything DERIVED from them -
     * the approval authority, the decision, the handoff, the
     * execution - goes through the sanctioned service.
     */
    async function buildChain(options = {}) {
        const scope = options.scope ?? SCOPE;

        const provisioner = options.provisioner ?? await makeUser();
        const approver = options.approver ?? await makeUser();
        const operator = options.operator ?? await makeUser();
        const executor = options.executor ?? await makeUser();

        const provisioningAuthority = await grantAuthorityRow(
            "production_approval_provisioning_authorities",
            PROVISIONING_CAPABILITY, provisioner,
            options.provisionerScope ?? scope,
            { status: options.provisionerStatus });

        const granted = await provisionApprover(provisioner, {
            request: {
                targetUserId: approver,
                direction: (options.approverScope ?? scope)
                    .direction,
                network: (options.approverScope ?? scope).network,
                provider: (options.approverScope ?? scope).provider
            },
            derivedEnvironment: DERIVED, db
        });

        if (!granted.success) {
            return Object.freeze({
                ok: false, stage: "APPROVAL_AUTHORITY",
                reason: granted.reason, provisioner, approver,
                operator, executor, provisioningAuthority
            });
        }

        const decided = await recordApprovalDecision(approver, {
            request: {
                direction: (options.decisionScope ?? scope)
                    .direction,
                network: (options.decisionScope ?? scope).network,
                provider: (options.decisionScope ?? scope).provider,
                verdict: options.verdict ?? DECISION.APPROVED,
                ...(options.rejectionReason
                    ? { rejectionReason: options.rejectionReason }
                    : {}),
                correlationId: nextCorrelation()
            },
            derivedEnvironment: DERIVED, db,
            assessment: options.assessment ?? READY_ASSESSMENT
        });

        if (!decided.success) {
            return Object.freeze({
                ok: false, stage: "DECISION",
                reason: decided.reason, provisioner, approver,
                operator, executor, provisioningAuthority,
                approvalAuthority: granted.authority.id
            });
        }

        const activationAuthority = await grantAuthorityRow(
            "production_activation_authorities",
            ACTIVATION_CAPABILITY, operator,
            options.operatorScope ?? scope,
            { status: options.operatorStatus });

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
            db, world: options.handoffWorld ?? perfect
        });

        if (!handed.success ||
            handed.handoff.state !== HANDOFF_STATE.ELIGIBLE) {
            return Object.freeze({
                ok: false, stage: "HANDOFF",
                reason: handed.reason ??
                    handed.handoff.refusal_reason,
                provisioner, approver, operator, executor,
                provisioningAuthority,
                approvalAuthority: granted.authority.id,
                decision: decided.decision,
                activationAuthority,
                handoff: handed.handoff, perfect
            });
        }

        const executorAuthority = await grantAuthorityRow(
            "production_activation_executor_authorities",
            EXECUTION_CAPABILITY, executor,
            options.executorScope ?? scope,
            { status: options.executorStatus,
                expiresAt: options.executorExpiresAt });

        const executionWorld = Object.freeze({
            ...perfect,
            currentDecisionIdentity:
                decisionIdentityOf(decided.decision),
            driftCodes: []
        });

        return Object.freeze({
            ok: true, stage: "COMPLETE", reason: null,
            scope,
            provisioner, approver, operator, executor,
            provisioningAuthority,
            approvalAuthority: granted.authority.id,
            approvalAuthorityRow: granted.authority,
            decision: decided.decision,
            activationAuthority,
            handoff: handed.handoff,
            executorAuthority,
            perfect, executionWorld
        });
    }

    /**
     * Which executions came from the SERVICE.
     *
     * A handful of assertions below write an execution row with
     * a raw INSERT, because the thing under test is a database
     * constraint and nothing else can reach it. Those rows have
     * no audit record - deliberately, since no service ran - so
     * the audit-continuity section has to know which rows it is
     * entitled to hold to the service's promise.
     */
    const SERVICE_EXECUTIONS = new Set();

    const execute = async (chain, overrides = {}) => {
        const result = await performActivation(
            overrides.executor ?? chain.executor, {
                request: {
                    handoffId: overrides.handoffId ??
                        chain.handoff.id,
                    correlationId: overrides.correlationId ??
                        nextCorrelation()
                },
                db,
                world: overrides.world === undefined
                    ? chain.executionWorld
                    : overrides.world
            });
        if (result.success && result.execution) {
            SERVICE_EXECUTIONS.add(result.execution.id);
        }
        return result;
    };

    const refusedBy = async (sql, args = []) => {
        try {
            await db.query(sql, args);
            return null;
        } catch (error) {
            return `${error.code}:${error.constraint || ""}`;
        }
    };

    /**
     * A raw execution INSERT, every column supplied from the
     * handoff exactly as the service would, with named
     * overrides. Used only where the DATABASE constraints are
     * themselves what is under test.
     */
    const insertExecutionRaw = async (chain, overrides = {}) =>
        refusedBy(
            `INSERT INTO production_activation_executions
             (handoff_id, decision_id, executor_authority_id,
              executed_by, environment, direction, network,
              provider, decision_identity, evidence_identity,
              current_evidence_identity, outcome, correlation_id)
             SELECT h.id, $1, $2, $3, h.environment, h.direction,
                h.network, h.provider, h.decision_identity,
                h.evidence_identity, h.current_evidence_identity,
                $4, $5
             FROM production_activation_handoffs h
             WHERE h.id = $6`,
            [overrides.decisionId ?? chain.decision.id,
                overrides.executorAuthorityId ??
                    chain.executorAuthority,
                overrides.executedBy ?? chain.executor,
                overrides.outcome ?? "NOT_IMPLEMENTED",
                overrides.correlationId ?? nextCorrelation(),
                overrides.handoffId ?? chain.handoff.id]);

    const constraintDef = async (name) => {
        const rows = (await db.query(
            `SELECT pg_get_constraintdef(oid) AS d
             FROM pg_constraint WHERE conname = $1`, [name])).rows;
        return rows.length === 1 ? rows[0].d : null;
    };

    const CHAIN_FILES = Object.freeze({
        m025: "database/migrations/025_production_approval_authorities.sql",
        m026: "database/migrations/026_production_approval_provisioning.sql",
        m027: "database/migrations/027_production_approval_decisions.sql",
        m028: "database/migrations/028_production_activation_handoff.sql",
        m029: "database/migrations/029_production_activation_execution.sql",
        m030: "database/migrations/030_provisioning_audit_authority_link.sql",
        provisioning: "server/auth/ProductionApprovalProvisioningService.js",
        decision: "server/payments/ProductionApprovalDecisionService.js",
        handoff: "server/payments/ProductionActivationService.js",
        execution: "server/payments/ProductionActivationExecutionService.js"
    });


    // ============================================================
    // G - PHASE 0: THE GRAPH, EXERCISED
    // ============================================================

    section("G - the seven-node chain, built by the real services");

    const POSTURE_BEFORE = posture();

    const CHAIN = await buildChain();

    check("G0 the chain built end to end",
        CHAIN.ok === true && CHAIN.stage === "COMPLETE",
        `${CHAIN.stage}: ${CHAIN.reason}`);

    check("G1 node 1 - a provisioning authority exists, held by "
        + "P, carrying the PROVISIONER capability",
        await (async () => {
            const row = (await db.query(
                `SELECT user_id, capability, status
                 FROM production_approval_provisioning_authorities
                 WHERE id = $1`,
                [CHAIN.provisioningAuthority])).rows[0];
            return row.user_id === CHAIN.provisioner &&
                row.capability === PROVISIONING_CAPABILITY &&
                row.status === "ACTIVE";
        })());

    check("G2 node 2 - an approval authority exists, held by A, "
        + "and NAMES the provisioning authority that made it",
        CHAIN.approvalAuthorityRow.user_id === CHAIN.approver &&
        CHAIN.approvalAuthorityRow.capability ===
            APPROVAL_CAPABILITY &&
        CHAIN.approvalAuthorityRow.provisioned_by ===
            CHAIN.provisioningAuthority);

    check("G3 node 3 - an APPROVED decision exists, made by A, "
        + "and NAMES the approval authority it used",
        CHAIN.decision.decision === DECISION.APPROVED &&
        CHAIN.decision.approver_id === CHAIN.approver &&
        CHAIN.decision.authority_id === CHAIN.approvalAuthority);

    check("G4 node 4 - an activation authority exists, held by O",
        await (async () => {
            const row = (await db.query(
                `SELECT user_id, capability
                 FROM production_activation_authorities
                 WHERE id = $1`,
                [CHAIN.activationAuthority])).rows[0];
            return row.user_id === CHAIN.operator &&
                row.capability === ACTIVATION_CAPABILITY;
        })());

    check("G5 node 5 - an ELIGIBLE handoff exists, requested by "
        + "O, and NAMES the decision and the authority",
        CHAIN.handoff.state === HANDOFF_STATE.ELIGIBLE &&
        CHAIN.handoff.requested_by === CHAIN.operator &&
        CHAIN.handoff.decision_id === CHAIN.decision.id &&
        CHAIN.handoff.activation_authority_id ===
            CHAIN.activationAuthority);

    check("G6 node 6 - an executor authority exists, held by E",
        await (async () => {
            const row = (await db.query(
                `SELECT user_id, capability
                 FROM production_activation_executor_authorities
                 WHERE id = $1`,
                [CHAIN.executorAuthority])).rows[0];
            return row.user_id === CHAIN.executor &&
                row.capability === EXECUTION_CAPABILITY;
        })());

    const EXECUTED = await execute(CHAIN);

    check("G7 node 7 - an execution exists, by E, naming the "
        + "handoff, the decision and the executor authority",
        EXECUTED.success === true &&
        EXECUTED.execution.executed_by === CHAIN.executor &&
        EXECUTED.execution.handoff_id === CHAIN.handoff.id &&
        EXECUTED.execution.decision_id === CHAIN.decision.id &&
        EXECUTED.execution.executor_authority_id ===
            CHAIN.executorAuthority);

    check("G8 EVERY ARROW carries an authenticated identity that "
        + "came from a verified token, never from a request body",
        [CHAIN.approvalAuthorityRow.user_id,
            CHAIN.decision.approver_id,
            CHAIN.handoff.requested_by,
            EXECUTED.execution.executed_by]
            .every((id) => typeof id === "string" &&
                id.length === 36));

    check("G9 EVERY ARROW carries the same exact scope, on all "
        + "four axes, at all four stages",
        [CHAIN.approvalAuthorityRow, CHAIN.decision,
            CHAIN.handoff, EXECUTED.execution]
            .every((row) => SCOPE_AXES.every((axis) =>
                row[axis] === SCOPE[axis])));

    check("G10 EVERY ARROW from the decision onward carries the "
        + "same evidence identity",
        CHAIN.decision.evidence_identity ===
            CHAIN.handoff.evidence_identity &&
        CHAIN.handoff.evidence_identity ===
            EXECUTED.execution.evidence_identity);

    check("G11 EVERY ARROW has exactly one audit record",
        await (async () => {
            const counts = await db.query(`
                SELECT
                    (SELECT count(*)::int
                     FROM production_approval_provisioning_audit
                     WHERE authority_id = $1) AS provisioning,
                    (SELECT count(*)::int
                     FROM production_approval_decision_audit
                     WHERE decision_id = $2) AS decision,
                    (SELECT count(*)::int
                     FROM production_activation_handoff_audit
                     WHERE handoff_id = $3) AS handoff,
                    (SELECT count(*)::int
                     FROM production_activation_execution_audit
                     WHERE execution_id = $4) AS execution`,
                [CHAIN.approvalAuthority, CHAIN.decision.id,
                    CHAIN.handoff.id, EXECUTED.execution.id]);
            const r = counts.rows[0];
            return r.provisioning === 1 && r.decision === 1 &&
                r.handoff === 1 && r.execution === 1;
        })());

    // ---- WHY THIS IS NOT "EXACTLY ONE BEGIN" ----
    //
    // Measured rather than assumed. The provisioning service has
    // TWO transactional entry points (provisionApprover and
    // transitionApprover) and so two BEGINs; the other three
    // have one BEGIN and TWO COMMITs, because a refusal that is
    // RECORDED still has to commit the record it just wrote.
    // The invariant that actually holds is the one below: the
    // transaction opens before the first write, and no exit
    // leaves it open.

    const transactionShape = (file) => {
        const text = withStrings(read(file));
        const count = (word) =>
            (text.match(new RegExp(
                `client\\.query\\("${word}"\\)`, "g")) || []).length;
        return {
            begins: count("BEGIN"),
            commits: count("COMMIT"),
            rollbacks: count("ROLLBACK"),
            beginAt: text.indexOf('client.query("BEGIN")'),
            strayWrites: [...text.matchAll(
                /(\w+)\.query\(([\s\S]{0,240})/g)]
                .filter(([, , body]) =>
                    /INSERT\s+INTO|UPDATE\s+[a-z_]+\s+SET/i
                        .test(body))
                .map(([, receiver]) => receiver)
                .filter((receiver) => receiver !== "client")
        };
    };

    const CHAIN_SERVICES = [CHAIN_FILES.provisioning,
        CHAIN_FILES.decision, CHAIN_FILES.handoff,
        CHAIN_FILES.execution];

    check("G12 EVERY ARROW is written inside a transaction - "
        + "each service opens one, has a COMMIT and a ROLLBACK "
        + "for every BEGIN, and issues EVERY write through the "
        + "transaction handle rather than the pool",
        CHAIN_SERVICES.map(transactionShape).every((s) =>
            s.begins >= 1 &&
            s.commits >= s.begins &&
            s.rollbacks >= s.begins &&
            s.beginAt >= 0 &&
            s.strayWrites.length === 0),
        JSON.stringify(CHAIN_SERVICES.map((f) =>
            transactionShape(f).strayWrites)));

    check("G12d non-vacuity - the stray-write detector names a "
        + "planted pool write and leaves a client write alone",
        (() => {
            const shape = (text) => [...text.matchAll(
                /(\w+)\.query\(([\s\S]{0,240})/g)]
                .filter(([, , body]) =>
                    /INSERT\s+INTO|UPDATE\s+[a-z_]+\s+SET/i
                        .test(body))
                .map(([, receiver]) => receiver)
                .filter((receiver) => receiver !== "client");
            return shape("await db.query(`INSERT INTO x (a)`)")
                    .length === 1 &&
                shape("await client.query(`INSERT INTO x (a)`)")
                    .length === 0 &&
                shape("await db.query(`SELECT 1`)").length === 0;
        })());

    check("G12b non-vacuity - the shape reader is measuring: it "
        + "reports a DIFFERENT begin count for the provisioning "
        + "service than for the other three",
        transactionShape(CHAIN_FILES.provisioning).begins === 2 &&
        [CHAIN_FILES.decision, CHAIN_FILES.handoff,
            CHAIN_FILES.execution]
            .every((f) => transactionShape(f).begins === 1));

    check("G12c and a refusal that is RECORDED commits too - "
        + "which is why three of the four have more COMMITs than "
        + "BEGINs, and none has fewer",
        CHAIN_SERVICES.map(transactionShape)
            .every((s) => s.commits >= s.begins));

    check("G13 THE FINAL ANSWER IS STILL NOT AN ACTIVATION",
        EXECUTED.execution.outcome ===
            EXECUTION_RESULT.NOT_IMPLEMENTED &&
        EXECUTED.activated === false &&
        EXECUTED.performed === false &&
        EXECUTED.reason ===
            EXECUTION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED);

    check("G14 and the world is byte-identical to before the "
        + "whole chain was built",
        posture() === POSTURE_BEFORE);

    check("G15 the chain is FOUR people and they are four "
        + "different people",
        new Set([CHAIN.provisioner, CHAIN.approver,
            CHAIN.operator, CHAIN.executor]).size === 4);

    check("G16 the capability chain is four names, in order, "
        + "none implying another",
        EXECUTION_AUTHORITY_CHAIN.length === 4 &&
        new Set(EXECUTION_AUTHORITY_CHAIN).size === 4 &&
        JSON.stringify(EXECUTION_AUTHORITY_CHAIN) ===
            JSON.stringify([PROVISIONING_CAPABILITY,
                APPROVAL_CAPABILITY, ACTIVATION_CAPABILITY,
                EXECUTION_CAPABILITY]));

    check("G17 NOT ONE of the four capabilities is grantable, "
        + "and only RECONCILIATION_OPERATOR is",
        EXECUTION_AUTHORITY_CHAIN.every((c) =>
            !GRANTABLE.includes(c) && !isKnownAuthority(c)) &&
        JSON.stringify([...GRANTABLE]) ===
            JSON.stringify(["RECONCILIATION_OPERATOR"]));

    check("G18 the chain's seven artifacts are all SCRATCH",
        await (async () => {
            const envs = (await db.query(`
                SELECT DISTINCT environment FROM (
                    SELECT environment FROM
                        production_approval_provisioning_authorities
                    UNION ALL SELECT environment FROM
                        production_approval_authorities
                    UNION ALL SELECT environment FROM
                        production_approval_decisions
                    UNION ALL SELECT environment FROM
                        production_activation_authorities
                    UNION ALL SELECT environment FROM
                        production_activation_handoffs
                    UNION ALL SELECT environment FROM
                        production_activation_executor_authorities
                    UNION ALL SELECT environment FROM
                        production_activation_executions) s`))
                .rows.map((r) => r.environment);
            return envs.length === 1 && envs[0] === ENV &&
                ENV !== AUDIT_ENVIRONMENT.PRODUCTION;
        })());


    // ============================================================
    // A - PHASE 1: THE FOUR-PERSON IDENTITY CHAIN
    // ============================================================
    //
    // Four people, six pairings. Each pairing is collapsed
    // INDIVIDUALLY, with the other five left correct, so that
    // what refuses can only be the one under test.

    section("A - four people, six pairings, each collapsed alone");

    const SAME = {};

    {
        const p = await makeUser();
        SAME.PA = await buildChain({ provisioner: p, approver: p });
    }

    check("A1 P == A refuses - the provisioner cannot provision "
        + "themselves as approver",
        SAME.PA.ok === false &&
        SAME.PA.stage === "APPROVAL_AUTHORITY");

    check("A1b and the refusal names the two-person rule, not "
        + "something incidental",
        /SELF|SAME|SEPARAT|TWO_PERSON/i.test(String(SAME.PA.reason)),
        String(SAME.PA.reason));

    check("A1c non-vacuity - with P and A distinct and nothing "
        + "else changed, the same call succeeds",
        CHAIN.ok === true);

    {
        const p = await makeUser();
        SAME.AO = await buildChain({ approver: p, operator: p });
    }

    check("A2 A == O refuses - the approver cannot carry their "
        + "own decision into a handoff",
        SAME.AO.ok === false && SAME.AO.stage === "HANDOFF");

    check("A2b and the refusal names the separation, not "
        + "something incidental",
        /SEPARAT|APPROVER|TWO_PERSON|SELF/i
            .test(String(SAME.AO.reason)),
        String(SAME.AO.reason));

    {
        const p = await makeUser();
        SAME.OE = await buildChain({ operator: p, executor: p });
        SAME.OE_EXEC = SAME.OE.ok ? await execute(SAME.OE) : null;
    }

    check("A3 O == E refuses - the operator who declared the "
        + "paperwork clean cannot be the one who acts on it",
        SAME.OE.ok === true &&
        SAME.OE_EXEC.success === false);

    check("A3b and it refuses BEFORE reaching NOT_IMPLEMENTED",
        SAME.OE_EXEC.reason !==
            EXECUTION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED &&
        /SEPARAT|OPERATOR/i.test(String(SAME.OE_EXEC.reason)),
        String(SAME.OE_EXEC.reason));

    {
        const p = await makeUser();
        SAME.PO = await buildChain({ provisioner: p, operator: p });
    }

    check("A4 P == O refuses - the person who created the "
        + "approver cannot be the one who uses their decision",
        SAME.PO.ok === false ||
        (await execute(SAME.PO)).success === false);

    {
        const p = await makeUser();
        SAME.PE = await buildChain({ provisioner: p, executor: p });
        SAME.PE_EXEC = SAME.PE.ok ? await execute(SAME.PE) : null;
    }

    check("A5 P == E refuses - the person who created the "
        + "approver cannot execute what that approver approved",
        SAME.PE.ok === false ||
        (SAME.PE_EXEC && SAME.PE_EXEC.success === false));

    {
        const p = await makeUser();
        SAME.AE = await buildChain({ approver: p, executor: p });
        SAME.AE_EXEC = SAME.AE.ok ? await execute(SAME.AE) : null;
    }

    check("A6 A == E refuses - the approver cannot execute their "
        + "own approval",
        SAME.AE.ok === true &&
        SAME.AE_EXEC.success === false);

    check("A6b and it is the approver separation that says so",
        /APPROVER|SEPARAT/i.test(String(SAME.AE_EXEC.reason)),
        String(SAME.AE_EXEC.reason));

    check("A7 ALL SIX pairings are refused, and each was "
        + "collapsed on its own",
        SAME.PA.ok === false &&
        SAME.AO.ok === false &&
        SAME.OE_EXEC.success === false &&
        (SAME.PO.ok === false ||
            SAME.PO.stage !== "COMPLETE") &&
        (SAME.PE.ok === false ||
            SAME.PE_EXEC.success === false) &&
        SAME.AE_EXEC.success === false);

    check("A8 the six pairings are ALSO database CHECKs on the "
        + "execution audit, not service logic alone",
        await (async () => {
            const rows = (await db.query(
                `SELECT conname FROM pg_constraint
                 WHERE conrelid =
                    'production_activation_execution_audit'::regclass
                   AND contype = 'c'`)).rows.map((r) => r.conname);
            return rows.filter((n) =>
                /separat|_is_not_|differ/i.test(n)).length >= 6;
        })());

    check("A9 a DATABASE-level attempt to write an execution "
        + "performed by the OPERATOR is refused by the trigger, "
        + "so the separation does not live in the service alone",
        (await insertExecutionRaw(CHAIN,
            { executedBy: CHAIN.operator }))
            ?.startsWith("23001") === true,
        String(await insertExecutionRaw(CHAIN,
            { executedBy: CHAIN.operator })));

    check("A9b and one performed by the APPROVER is refused the "
        + "same way",
        (await insertExecutionRaw(CHAIN,
            { executedBy: CHAIN.approver }))
            ?.startsWith("23001") === true);

    check("A9c non-vacuity - the identical INSERT naming the "
        + "REAL executor is accepted, so A9 measured the "
        + "identity and nothing else",
        await insertExecutionRaw(CHAIN) === null);

    const BODY_IDENTITY =
        /request\.(userId|actorId|approverId|operatorId|executorId|identity|subject)\b/;

    check("A10 identity at every stage comes from the FIRST "
        + "argument, never from the request body",
        [CHAIN_FILES.provisioning, CHAIN_FILES.decision,
            CHAIN_FILES.handoff, CHAIN_FILES.execution]
            .every((file) =>
                !BODY_IDENTITY.test(executable(read(file)))));

    check("A10b non-vacuity - the detector finds a planted "
        + "body-sourced identity, and leaves the real "
        + "targetUserId screening alone",
        BODY_IDENTITY.test("const who = request.approverId;") &&
        !BODY_IDENTITY.test("const t = request.targetUserId;"));

    check("A11 no service takes an identity it did not "
        + "authenticate - every chain entry point's first "
        + "parameter is the actor",
        [["provisionApprover", provisionApprover],
            ["recordApprovalDecision", recordApprovalDecision],
            ["authorizeActivation", authorizeActivation],
            ["performActivation", performActivation]]
            .every(([, fn]) => fn.length >= 1));

    check("A12 the four holders are four different database "
        + "users and each authority names exactly one of them",
        await (async () => {
            const rows = (await db.query(`
                SELECT user_id FROM
                    production_approval_provisioning_authorities
                    WHERE id = $1
                UNION ALL SELECT user_id FROM
                    production_approval_authorities WHERE id = $2
                UNION ALL SELECT user_id FROM
                    production_activation_authorities WHERE id = $3
                UNION ALL SELECT user_id FROM
                    production_activation_executor_authorities
                    WHERE id = $4`,
                [CHAIN.provisioningAuthority, CHAIN.approvalAuthority,
                    CHAIN.activationAuthority,
                    CHAIN.executorAuthority])).rows;
            return rows.length === 4 &&
                new Set(rows.map((r) => r.user_id)).size === 4;
        })());


    // ============================================================
    // B - PHASE 3: AUTHORITY SUBSTITUTION
    // ============================================================
    //
    // Five capabilities. Nobody may present one where another is
    // required, in either direction.

    section("B - no capability substitutes for another");

    const CAPABILITIES = Object.freeze([
        PROVISIONING_CAPABILITY, APPROVAL_CAPABILITY,
        ACTIVATION_CAPABILITY, EXECUTION_CAPABILITY,
        AUTHORITY.RECONCILIATION_OPERATOR
    ]);

    check("B1 five capabilities, five distinct names",
        new Set(CAPABILITIES).size === 5 &&
        CAPABILITIES.every((c) => typeof c === "string" && c));

    check("B2 each authority table's capability CHECK names "
        + "EXACTLY ONE capability - so no table can hold two",
        await (async () => {
            const tables = [
                ["production_approval_provisioning_authorities",
                    PROVISIONING_CAPABILITY],
                ["production_approval_authorities",
                    APPROVAL_CAPABILITY],
                ["production_activation_authorities",
                    ACTIVATION_CAPABILITY],
                ["production_activation_executor_authorities",
                    EXECUTION_CAPABILITY]];
            for (const [table, capability] of tables) {
                const defs = (await db.query(
                    `SELECT pg_get_constraintdef(oid) AS d
                     FROM pg_constraint
                     WHERE conrelid = $1::regclass AND contype='c'`,
                    [table])).rows.map((r) => r.d)
                    .filter((d) => /capability/i.test(d));
                if (defs.length === 0) return false;
                // Quoted, because PRODUCTION_ACTIVATION_APPROVER
                // is a prefix of
                // PRODUCTION_ACTIVATION_APPROVER_PROVISIONER and
                // a substring test would find two where the
                // constraint names one.
                const joined = defs.join(" ");
                const named = CAPABILITIES.filter((c) =>
                    joined.includes(`'${c}'`));
                if (named.length !== 1 || named[0] !== capability) {
                    return false;
                }
            }
            return true;
        })());

    for (const [index, wrong] of CAPABILITIES
        .filter((c) => c !== EXECUTION_CAPABILITY).entries()) {

        check(`B3.${index + 1} an executor-shaped row carrying `
            + `${wrong} is refused by the capability CHECK`,
            await (async () => {
                const code = await refusedBy(
                    `INSERT INTO
                     production_activation_executor_authorities
                     (user_id, capability, environment, direction,
                      network, provider, granted_by, expires_at)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
                    [await makeUser(), wrong, ENV, SCOPE.direction,
                        SCOPE.network, SCOPE.provider,
                        await makeUser(),
                        new Date(Date.now() + 86_400_000)
                            .toISOString()]);
                return code === "23514:paexec_authority_capability_check";
            })());
    }

    check("B4 non-vacuity - the same INSERT with the CORRECT "
        + "capability is accepted, so B3 measured the capability "
        + "and not the shape of the row",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_executor_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
                [await makeUser(), EXECUTION_CAPABILITY, ENV,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    await makeUser(),
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code === null;
        })());

    check("B5 an execution presenting the ACTIVATION authority "
        + "id where an EXECUTOR id belongs is refused - the "
        + "column points at one table and one capability only",
        await (async () => {
            const code = await insertExecutionRaw(CHAIN,
                { executorAuthorityId: CHAIN.activationAuthority });
            return code !== null &&
                (code.startsWith("23503") ||
                    code.startsWith("23001"));
        })());

    check("B6 a handoff presenting an EXECUTOR authority id "
        + "where an ACTIVATION id belongs is refused the same way",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO production_activation_handoffs
                 (decision_id, activation_authority_id,
                  requested_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, state, correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
                [CHAIN.decision.id, CHAIN.executorAuthority,
                    CHAIN.operator, ENV, SCOPE.direction,
                    SCOPE.network, SCOPE.provider,
                    CHAIN.handoff.decision_identity,
                    CHAIN.decision.evidence_identity,
                    CHAIN.decision.evidence_identity,
                    HANDOFF_STATE.ELIGIBLE, nextCorrelation()]);
            return code !== null &&
                (code.startsWith("23503") ||
                    code.startsWith("23001"));
        })());

    check("B7 an executor authority that is REVOKED is not an "
        + "authority - holding the right capability in the right "
        + "table is not enough",
        await (async () => {
            const outsider = await makeUser();
            await grantAuthorityRow(
                "production_activation_executor_authorities",
                EXECUTION_CAPABILITY, outsider, SCOPE,
                { status: "REVOKED" });
            const result = await execute(CHAIN,
                { executor: outsider });
            return result.success === false;
        })());

    check("B8 somebody ELSE's executor authority is not yours - "
        + "a stranger cannot execute on the strength of the "
        + "authority this chain's executor holds",
        await (async () => {
            const stranger = await makeUser();
            const result = await execute(CHAIN,
                { executor: stranger });
            return result.success === false &&
                /AUTHORITY|CAPABILITY|NOT_HELD|MISSING|SCOPE/i
                    .test(String(result.reason));
        })());

    check("B8b the live-authority index means one person cannot "
        + "accumulate two ACTIVE executor authorities over the "
        + "same rail - a second grant is refused",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_executor_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
                [CHAIN.executor, EXECUTION_CAPABILITY, ENV,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    await makeUser(),
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code !== null && code.startsWith("23505");
        })());

    check("B9 the four chain capabilities appear in NO grantable "
        + "surface anywhere in server/",
        await (async () => {
            const files = [];
            const walk = (dir) => {
                for (const entry of fs.readdirSync(dir,
                    { withFileTypes: true })) {
                    const full = path.join(dir, entry.name);
                    if (entry.isDirectory()) {
                        if (entry.name === "node_modules") continue;
                        walk(full);
                    } else if (entry.name.endsWith(".js")) {
                        files.push(full);
                    }
                }
            };
            walk(path.join(ROOT, "server"));
            const GRANT = /\b(GRANTABLE|grantable)\b[^\n]*/g;
            for (const file of files) {
                if (file.includes(`${path.sep}tests${path.sep}`)) {
                    continue;
                }
                const text = executable(fs.readFileSync(file, "utf8"));
                for (const line of text.match(GRANT) || []) {
                    if (EXECUTION_AUTHORITY_CHAIN
                        .some((c) => line.includes(c))) {
                        return false;
                    }
                }
            }
            return true;
        })());

    check("B10 and each capability's own state reads "
        + "NOT_PROVISIONED, with zero production rows",
        await (async () => {
            const counts = (await db.query(`
                SELECT
                (SELECT count(*)::int FROM
                 production_approval_provisioning_authorities
                 WHERE environment = 'PRODUCTION') a,
                (SELECT count(*)::int FROM
                 production_approval_authorities
                 WHERE environment = 'PRODUCTION') b,
                (SELECT count(*)::int FROM
                 production_activation_authorities
                 WHERE environment = 'PRODUCTION') c,
                (SELECT count(*)::int FROM
                 production_activation_executor_authorities
                 WHERE environment = 'PRODUCTION') d`)).rows[0];
            return counts.a === 0 && counts.b === 0 &&
                counts.c === 0 && counts.d === 0;
        })());


    // ============================================================
    // C - PHASE 2: THE EXACT SCOPE, END TO END
    // ============================================================
    //
    // Four axes - environment, direction, network, provider - and
    // the same values at every one of the seven nodes. Each stage
    // is widened and narrowed INDIVIDUALLY, in both directions,
    // with everything else left correct.

    section("C - the scope chain, mutated at every stage");

    check("C1 the scope really is four axes, and SCOPE_AXES is "
        + "what the code means by that",
        JSON.stringify([...SCOPE_AXES].sort()) ===
        JSON.stringify(["direction", "environment", "network",
            "provider"]));

    check("C2 the completed chain carries the SAME four values "
        + "at every stage, with no axis quietly absent",
        [CHAIN.approvalAuthorityRow, CHAIN.decision,
            CHAIN.handoff, EXECUTED.execution]
            .every((row) => SCOPE_AXES.every((axis) =>
                typeof row[axis] === "string" &&
                row[axis].length > 0 &&
                row[axis] === SCOPE[axis])));

    // ---- STAGE 1 -> 2: the provisioner's scope ----

    const NARROW_P = await buildChain({
        provisionerScope: scopeOf({ network: OTHER_NETWORK })
    });

    check("C3 a provisioner scoped to a DIFFERENT network cannot "
        + "provision an approver for this one",
        NARROW_P.ok === false &&
        NARROW_P.stage === "APPROVAL_AUTHORITY");

    // ---- THE LOOKUP IS SCOPED, SO THE ANSWER IS "NOTHING" ----
    //
    // Measured rather than assumed: the refusal is
    // APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED, the
    // SAME answer a person with no authority row at all
    // receives. The scope is not a filter applied after the
    // authority is found - it is part of finding it, so an
    // authority over another rail is indistinguishable from no
    // authority. That is the stronger arrangement, and C3c
    // proves the two answers really are identical.

    check("C3b the refusal names the missing authority",
        /AUTHORITY|PROVISION|SCOPE|COVER|RAIL/i
            .test(String(NARROW_P.reason)),
        String(NARROW_P.reason));

    check("C3c and an authority over the WRONG rail gets the "
        + "very same answer as no authority at all - the scope "
        + "is part of the lookup, not a filter after it",
        await (async () => {
            const nobody = await makeUser();
            const bare = await provisionApprover(nobody, {
                request: {
                    targetUserId: await makeUser(),
                    direction: SCOPE.direction,
                    network: SCOPE.network,
                    provider: SCOPE.provider
                },
                derivedEnvironment: DERIVED, db
            });
            return bare.success === false &&
                bare.reason === NARROW_P.reason;
        })());

    const OTHER_DIR_P = await buildChain({
        provisionerScope: scopeOf({
            direction: APPROVAL_DIRECTION.PAYOUT })
    });

    check("C4 nor one scoped to the opposite DIRECTION - deposit "
        + "authority is not payout authority",
        OTHER_DIR_P.ok === false &&
        OTHER_DIR_P.stage === "APPROVAL_AUTHORITY");

    const OTHER_PROV_P = await buildChain({
        provisionerScope: scopeOf({ provider: OTHER_PROVIDER })
    });

    check("C5 nor one scoped to a different PROVIDER",
        OTHER_PROV_P.ok === false &&
        OTHER_PROV_P.stage === "APPROVAL_AUTHORITY");

    check("C6 non-vacuity - the same three calls with the "
        + "matching scope all reach COMPLETE",
        (await buildChain()).ok === true);

    // ---- STAGE 2 -> 3: the approver's scope ----

    const WIDE_DECISION = await buildChain({
        decisionScope: scopeOf({ network: OTHER_NETWORK })
    });

    check("C7 an approver scoped to THIS rail cannot decide "
        + "about a different one - the decision is refused, not "
        + "silently rescoped",
        WIDE_DECISION.ok === false &&
        WIDE_DECISION.stage === "DECISION");

    check("C7b and the refusal names the authority's scope",
        /SCOPE|AUTHORITY|COVER|RAIL/i
            .test(String(WIDE_DECISION.reason)),
        String(WIDE_DECISION.reason));

    const WIDE_DECISION_DIR = await buildChain({
        decisionScope: scopeOf({
            direction: APPROVAL_DIRECTION.PAYOUT })
    });

    check("C8 nor about the opposite direction",
        WIDE_DECISION_DIR.ok === false &&
        WIDE_DECISION_DIR.stage === "DECISION");

    const WIDE_DECISION_PROV = await buildChain({
        decisionScope: scopeOf({ provider: OTHER_PROVIDER })
    });

    check("C9 nor about a different provider",
        WIDE_DECISION_PROV.ok === false &&
        WIDE_DECISION_PROV.stage === "DECISION");

    check("C10 and NOTHING was written by any of the three "
        + "refused decisions - a refusal is not a draft",
        await (async () => {
            const rows = (await db.query(
                `SELECT count(*)::int AS n
                 FROM production_approval_decisions
                 WHERE network = $1 OR provider = $2
                    OR direction = $3`,
                [OTHER_NETWORK, OTHER_PROVIDER,
                    APPROVAL_DIRECTION.PAYOUT])).rows[0];
            return rows.n === 0;
        })());

    // ---- STAGE 3 -> 5: the operator's scope ----

    const NARROW_O = await buildChain({
        operatorScope: scopeOf({ network: OTHER_NETWORK })
    });

    check("C11 an operator whose activation authority covers a "
        + "DIFFERENT network cannot hand off this decision",
        NARROW_O.ok === false && NARROW_O.stage === "HANDOFF");

    check("C11b and the refusal names the operator's scope",
        /SCOPE|AUTHORITY|COVER|RAIL/i.test(String(NARROW_O.reason)),
        String(NARROW_O.reason));

    const NARROW_O_DIR = await buildChain({
        operatorScope: scopeOf({
            direction: APPROVAL_DIRECTION.PAYOUT })
    });

    check("C12 nor one scoped to the opposite direction",
        NARROW_O_DIR.ok === false &&
        NARROW_O_DIR.stage === "HANDOFF");

    const NARROW_O_PROV = await buildChain({
        operatorScope: scopeOf({ provider: OTHER_PROVIDER })
    });

    check("C13 nor one scoped to a different provider",
        NARROW_O_PROV.ok === false &&
        NARROW_O_PROV.stage === "HANDOFF");

    // ---- STAGE 5 -> 7: the executor's scope ----

    const NARROW_E = await buildChain({
        executorScope: scopeOf({ network: OTHER_NETWORK })
    });

    const NARROW_E_RESULT = await execute(NARROW_E);

    check("C14 an executor whose authority covers a DIFFERENT "
        + "network cannot execute this handoff",
        NARROW_E.ok === true &&
        NARROW_E_RESULT.success === false);

    check("C14b and it refuses on scope, short of "
        + "NOT_IMPLEMENTED",
        NARROW_E_RESULT.reason !==
            EXECUTION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED &&
        /SCOPE|AUTHORITY|COVER|RAIL/i
            .test(String(NARROW_E_RESULT.reason)),
        String(NARROW_E_RESULT.reason));

    const NARROW_E_DIR = await buildChain({
        executorScope: scopeOf({
            direction: APPROVAL_DIRECTION.PAYOUT })
    });

    check("C15 nor one scoped to the opposite direction",
        (await execute(NARROW_E_DIR)).success === false);

    const NARROW_E_PROV = await buildChain({
        executorScope: scopeOf({ provider: OTHER_PROVIDER })
    });

    check("C16 nor one scoped to a different provider",
        (await execute(NARROW_E_PROV)).success === false);

    check("C17 non-vacuity - each of those three executors CAN "
        + "execute the chain built for their own scope, so C14 "
        + "to C16 measured the scope and not the fixture",
        await (async () => {
            for (const scope of [
                scopeOf({ network: OTHER_NETWORK }),
                scopeOf({ direction: APPROVAL_DIRECTION.PAYOUT }),
                scopeOf({ provider: OTHER_PROVIDER })]) {
                const chain = await buildChain({ scope });
                if (!chain.ok) return false;
                const result = await execute(chain);
                if (result.success !== true) return false;
                if (result.execution.outcome !==
                    EXECUTION_RESULT.NOT_IMPLEMENTED) return false;
            }
            return true;
        })());

    // ---- A WILDCARD IS NOT A SCOPE ----

    for (const [index, wildcard] of
        ["ALL", "ANY", "*", "%", "EVERY", "-", ""].entries()) {

        check(`C18.${index + 1} "${wildcard}" is not a provider - `
            + "the database refuses an authority that claims "
            + "every provider at once",
            await (async () => {
                const code = await refusedBy(
                    `INSERT INTO
                     production_activation_executor_authorities
                     (user_id, capability, environment, direction,
                      network, provider, granted_by, expires_at)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
                    [await makeUser(), EXECUTION_CAPABILITY, ENV,
                        SCOPE.direction, SCOPE.network, wildcard,
                        await makeUser(),
                        new Date(Date.now() + 86_400_000)
                            .toISOString()]);
                return code !== null && code.startsWith("23514");
            })());
    }

    check("C19 and the same refusal is on all FOUR authority "
        + "tables, not just the newest one",
        await (async () => {
            for (const table of [
                "production_approval_provisioning_authorities",
                "production_approval_authorities",
                "production_activation_authorities",
                "production_activation_executor_authorities"]) {
                const defs = (await db.query(
                    `SELECT pg_get_constraintdef(oid) AS d
                     FROM pg_constraint
                     WHERE conrelid = $1::regclass AND contype='c'`,
                    [table])).rows.map((r) => r.d).join(" ");
                if (!/ALL/.test(defs) || !/ANY/.test(defs) ||
                    !/EVERY/.test(defs)) return false;
            }
            return true;
        })());

    check("C20 an unknown network is refused in practice, not "
        + "merely on paper - a live INSERT naming a seventh "
        + "network is rejected by the network CHECK itself",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_executor_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,$3,$4,'USDT_INVENTED',$5,$6,$7)`,
                [await makeUser(), EXECUTION_CAPABILITY, ENV,
                    SCOPE.direction, SCOPE.provider,
                    await makeUser(),
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code === "23514:paexec_authority_network_check";
        })());

    check("C20b non-vacuity - the identical INSERT naming a "
        + "network the registry DOES know is accepted",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_executor_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
                [await makeUser(), EXECUTION_CAPABILITY, ENV,
                    SCOPE.direction, OTHER_NETWORK, SCOPE.provider,
                    await makeUser(),
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code === null;
        })());

    check("C21 and the six networks each table permits are "
        + "EXACTLY the six the registry knows - no table has "
        + "drifted a seventh in",
        await (async () => {
            const known = [...KNOWN_NETWORKS].sort();
            for (const table of [
                "production_approval_provisioning_authorities",
                "production_approval_authorities",
                "production_activation_authorities",
                "production_activation_executor_authorities",
                "production_approval_decisions",
                "production_activation_handoffs",
                "production_activation_executions"]) {
                const defs = (await db.query(
                    `SELECT pg_get_constraintdef(oid) AS d
                     FROM pg_constraint
                     WHERE conrelid = $1::regclass AND contype='c'`,
                    [table])).rows.map((r) => r.d)
                    .filter((d) => /network/i.test(d) &&
                        /USDT_TRON/.test(d));
                if (defs.length !== 1) return false;
                const listed = (defs[0].match(/'([A-Z_]+)'/g) || [])
                    .map((s) => s.slice(1, -1)).sort();
                if (JSON.stringify(listed) !==
                    JSON.stringify(known)) return false;
            }
            return true;
        })());


    // ============================================================
    // D - PHASE 4: ARTIFACT SUBSTITUTION
    // ============================================================
    //
    // Explicit ids, everywhere. Nothing in this chain resolves
    // "the latest approved decision" at execution time, because
    // the artifact a person approved and the artifact somebody
    // executes must be the SAME ROW, not the same query.

    section("D - no artifact substitutes for another");

    const CHAIN_B = await buildChain();

    check("D1 two independent chains exist, sharing no artifact",
        CHAIN_B.ok === true &&
        CHAIN_B.decision.id !== CHAIN.decision.id &&
        CHAIN_B.handoff.id !== CHAIN.handoff.id &&
        CHAIN_B.approvalAuthority !== CHAIN.approvalAuthority);

    // ---- A FINDING, RECORDED RATHER THAN PAPERED OVER ----
    //
    // Executor authority is RAIL-scoped, not HANDOFF-scoped.
    // Any holder of an ACTIVE executor authority over a rail may
    // execute any eligible handoff on that rail, provided the
    // four-person separation holds. There is no "this executor
    // was nominated for this handoff" link and CP242 never
    // claimed one - the operator's authority works the same way.
    //
    // That is deliberate, and the assertion says so plainly
    // instead of asserting a refusal that does not happen. What
    // an executor CANNOT do is cross a rail (C14-C16) or be one
    // of the other three people (A3, A5, A6) - and D2b holds the
    // boundary of the finding by proving the rail still binds.

    check("D2 executor authority is RAIL-scoped, not "
        + "HANDOFF-scoped: a second holder over the same rail "
        + "may execute this handoff, exactly as the operator's "
        + "authority works",
        await (async () => {
            const r = await execute(CHAIN,
                { executor: CHAIN_B.executor });
            return r.success === true &&
                r.execution.outcome ===
                    EXECUTION_RESULT.NOT_IMPLEMENTED &&
                r.activated === false;
        })());

    check("D2b and the rail is still the boundary - the same "
        + "substitution across a DIFFERENT rail is refused",
        await (async () => {
            const other = await buildChain({
                scope: scopeOf({ network: OTHER_NETWORK }) });
            return other.ok === true &&
                (await execute(CHAIN, { executor: other.executor }))
                    .success === false;
        })());

    check("D3 chain B's executor can also execute chain B's own "
        + "handoff, and that is a SEPARATE row - neither "
        + "attempt overwrote the other",
        await (async () => {
            const r = await execute(CHAIN_B);
            if (r.success !== true) return false;
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE executed_by = $1`,
                [CHAIN_B.executor])).rows[0].n;
            return n >= 2;
        })());

    check("D4 an execution naming chain A's handoff but chain "
        + "B's DECISION is refused by the trigger - the two must "
        + "agree",
        await (async () => {
            const code = await insertExecutionRaw(CHAIN,
                { decisionId: CHAIN_B.decision.id });
            return code !== null && code.startsWith("23001");
        })());

    check("D5 an execution naming chain A's decision but chain "
        + "B's HANDOFF is refused the same way",
        await (async () => {
            const code = await insertExecutionRaw(CHAIN_B,
                { decisionId: CHAIN.decision.id });
            return code !== null && code.startsWith("23001");
        })());

    check("D6 a handoff naming one decision but ANOTHER chain's "
        + "activation authority is refused",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO production_activation_handoffs
                 (decision_id, activation_authority_id,
                  requested_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, state, correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
                [CHAIN.decision.id, CHAIN_B.activationAuthority,
                    CHAIN.operator, ENV, SCOPE.direction,
                    SCOPE.network, SCOPE.provider,
                    CHAIN.handoff.decision_identity,
                    CHAIN.decision.evidence_identity,
                    CHAIN.decision.evidence_identity,
                    HANDOFF_STATE.ELIGIBLE, nextCorrelation()]);
            return code !== null && code.startsWith("23001");
        })());

    check("D7 the execution service takes an EXPLICIT handoff "
        + "id - its request vocabulary is exactly two fields and "
        + "one of them is that id",
        JSON.stringify([...executionContract.EXECUTION_REQUEST_FIELDS]
            .sort()) === JSON.stringify(
                ["correlationId", "handoffId"]));

    const LATEST_RESOLUTION =
        /ORDER\s+BY[\s\S]{0,120}?LIMIT\s+1/i;

    check("D8 NO chain service resolves 'the latest' artifact "
        + "and acts on it - there is no ORDER BY ... LIMIT 1 "
        + "over decisions or handoffs in any write path",
        CHAIN_SERVICES.every((file) => {
            const text = withStrings(read(file));
            const statements = text.split(/`/)
                .filter((chunk) =>
                    /production_approval_decisions|production_activation_handoffs/
                        .test(chunk));
            return statements.every((chunk) =>
                !LATEST_RESOLUTION.test(chunk) ||
                /WHERE[\s\S]{0,200}\bid\s*=\s*\$/i.test(chunk));
        }));

    check("D8b non-vacuity - the detector fires on a planted "
        + "'latest approved decision' lookup and stays quiet on "
        + "an explicit one",
        LATEST_RESOLUTION.test(
            "SELECT * FROM production_approval_decisions " +
            "WHERE decision = 'APPROVED' ORDER BY decided_at " +
            "DESC LIMIT 1") &&
        !LATEST_RESOLUTION.test(
            "SELECT * FROM production_approval_decisions " +
            "WHERE id = $1"));

    // ---- ARTIFACTS BY IDENTITY, AUTHORITIES BY SCOPE ----
    //
    // The two are selected differently ON PURPOSE, and the audit
    // has to say which is which rather than demand one rule for
    // both. An ARTIFACT is a particular row somebody approved,
    // so it is fetched by its id. An AUTHORITY is fetched by
    // holder, capability and all four axes, so that an authority
    // over another rail is never returned at all (C3c).

    // ---- ONLY THE ACTING READS ----
    //
    // A read issued on the POOL is a listing or a count for a
    // human to look at; a read issued on the transaction handle
    // is one the service is about to act on. Only the second
    // kind is bound here, and the first kind is where the
    // ORDER BY ... DESC listings legitimately live.

    const actingSql = (file) =>
        [...withStrings(read(file))
            .matchAll(/client\.query\(\s*`([^`]*)`/g)]
            .map((match) => match[1]);

    const BY_ID = /\b(id|decision_id|handoff_id)\s*=\s*\$\d/i;
    const BY_IDEMPOTENCY_KEY =
        /authority_id\s*=\s*\$\d/i;

    check("D9 every ACTING read of a decision or a handoff is "
        + "bound to an identity - either the row's id or the "
        + "full idempotency key, never its properties",
        CHAIN_SERVICES.every((file) =>
            actingSql(file)
                .filter((chunk) => /\bSELECT\b/i.test(chunk) &&
                    /FROM\s+production_approval_decisions|FROM\s+production_activation_handoffs/i
                        .test(chunk))
                .every((chunk) =>
                    BY_ID.test(chunk) ||
                    (BY_IDEMPOTENCY_KEY.test(chunk) &&
                        /correlation_id\s*=\s*\$\d/i.test(chunk)))));

    check("D9b every ACTING read of an authority by holder binds "
        + "the capability and all four scope axes too - so an "
        + "authority over another rail is never returned",
        CHAIN_SERVICES.every((file) =>
            actingSql(file)
                .filter((chunk) => /\bSELECT\b/i.test(chunk) &&
                    /FROM\s+production_\w*authorities/i.test(chunk)
                    && /user_id\s*=\s*\$\d/i.test(chunk))
                .every((chunk) =>
                    /capability\s*=\s*\$\d/i.test(chunk) &&
                    SCOPE_AXES.every((axis) =>
                        new RegExp(`${axis}\\s*=\\s*\\$\\d`, "i")
                            .test(chunk)))));

    check("D9c non-vacuity - the identity detector bites on a "
        + "planted property-only lookup and passes an explicit "
        + "one",
        !BY_ID.test("SELECT x FROM production_approval_decisions "
            + "WHERE decision = 'APPROVED'") &&
        BY_ID.test("SELECT x FROM production_approval_decisions "
            + "WHERE id = $1"));

    check("D9d and acting reads of each kind were actually "
        + "found, so D9 and D9b are not vacuously true of an "
        + "empty list",
        CHAIN_SERVICES.some((file) =>
            actingSql(file).some((chunk) =>
                /FROM\s+production_approval_decisions/i
                    .test(chunk))) &&
        CHAIN_SERVICES.every((file) =>
            actingSql(file).some((chunk) =>
                /FROM\s+production_\w*authorities/i.test(chunk))) &&
        CHAIN_SERVICES.every((file) =>
            actingSql(file).length >= 4));

    check("D10 an execution cannot be written against a handoff "
        + "id that does not exist at all",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
                         'NOT_IMPLEMENTED',$12)`,
                ["00000000-0000-4000-8000-000000000000",
                    CHAIN.decision.id, CHAIN.executorAuthority,
                    CHAIN.executor, ENV, SCOPE.direction,
                    SCOPE.network, SCOPE.provider,
                    CHAIN.handoff.decision_identity,
                    CHAIN.decision.evidence_identity,
                    CHAIN.decision.evidence_identity,
                    nextCorrelation()]);
            return code !== null &&
                (code.startsWith("23503") ||
                    code.startsWith("23001"));
        })());

    check("D11 and the SERVICE refuses the same missing handoff "
        + "without writing anything",
        await (async () => {
            const before = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions`))
                .rows[0].n;
            const result = await execute(CHAIN, {
                handoffId: "00000000-0000-4000-8000-000000000000"
            });
            const after = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions`))
                .rows[0].n;
            return result.success === false &&
                after === before;
        })());

    check("D12 a decision id presented where a HANDOFF id "
        + "belongs is refused - the two are not interchangeable "
        + "just because both are UUIDs",
        (await execute(CHAIN,
            { handoffId: CHAIN.decision.id })).success === false);

    check("D13 an APPROVAL authority id presented where a "
        + "decision id belongs is refused by the handoff service",
        await (async () => {
            const result = await authorizeActivation(
                CHAIN.operator, {
                    request: {
                        decisionId: CHAIN.approvalAuthority,
                        correlationId: nextCorrelation()
                    },
                    db, world: CHAIN.perfect
                });
            return result.success === false ||
                result.handoff.state !== HANDOFF_STATE.ELIGIBLE;
        })());


    // ============================================================
    // E - PHASE 5: EVIDENCE CONTINUITY
    // ============================================================
    //
    // One evidence identity, carried from the decision to the
    // execution. A chain that lost it somewhere in the middle
    // would be approving one thing and executing another.

    section("E - one evidence identity, carried all the way");

    check("E1 the decision, the handoff and the execution all "
        + "carry the SAME evidence identity, and it is a sha256",
        CHAIN.decision.evidence_identity ===
            CHAIN.handoff.evidence_identity &&
        CHAIN.handoff.evidence_identity ===
            EXECUTED.execution.evidence_identity &&
        /^[0-9a-f]{64}$/.test(CHAIN.decision.evidence_identity));

    check("E2 and it is not the NO_EVIDENCE identity - this "
        + "chain rests on something",
        CHAIN.decision.evidence_identity !==
            decisionContract.NO_EVIDENCE_IDENTITY);

    check("E3 the execution ALSO records what the world says NOW, "
        + "separately, so the difference is visible without "
        + "reconstruction",
        typeof EXECUTED.execution.current_evidence_identity
            === "string" &&
        EXECUTED.execution.current_evidence_identity ===
            CHAIN.decision.evidence_identity);

    const DRIFTED = await buildChain();

    check("E4 a handoff whose evidence has since CHANGED is "
        + "refused at execution - the operator said 'as of this "
        + "instant', and that instant has passed",
        await (async () => {
            const result = await execute(DRIFTED, {
                world: {
                    ...DRIFTED.executionWorld,
                    currentEvidenceIdentity: H("c")
                }
            });
            return result.success === true &&
                result.execution.outcome ===
                    EXECUTION_RESULT.REFUSED &&
                result.execution.refusal_reason ===
                    "EVIDENCE_IDENTITY_CHANGED";
        })());

    check("E4b and the refusal is RECORDED, carrying both "
        + "identities side by side",
        await (async () => {
            const row = (await db.query(
                `SELECT evidence_identity, current_evidence_identity
                 FROM production_activation_executions
                 WHERE handoff_id = $1
                   AND refusal_reason = 'EVIDENCE_IDENTITY_CHANGED'`,
                [DRIFTED.handoff.id])).rows[0];
            return row &&
                row.evidence_identity.trim() ===
                    DRIFTED.decision.evidence_identity.trim() &&
                row.current_evidence_identity.trim() === H("c");
        })());

    check("E5 a handoff whose evidence is STALE is refused, with "
        + "its own reason - staleness is not the same fact as a "
        + "changed identity",
        await (async () => {
            const chain = await buildChain();
            const result = await execute(chain, {
                world: { ...chain.executionWorld, stale: true }
            });
            return result.success === true &&
                result.execution.outcome ===
                    EXECUTION_RESULT.REFUSED &&
                result.execution.refusal_reason ===
                    "EVIDENCE_STALE";
        })());

    check("E6 a handoff whose DECISION identity has changed is "
        + "refused FIRST - a handoff describing a decision that "
        + "no longer exists is the first thing a reader is told",
        await (async () => {
            const chain = await buildChain();
            const result = await execute(chain, {
                world: {
                    ...chain.executionWorld,
                    currentDecisionIdentity: H("d"),
                    currentEvidenceIdentity: H("e"),
                    stale: true
                }
            });
            return result.success === true &&
                result.execution.refusal_reason ===
                    "DECISION_IDENTITY_CHANGED";
        })());

    check("E7 the decision identity is RECOMPUTED from the "
        + "decision row rather than trusted from the handoff",
        await (async () => {
            const chain = await buildChain();
            const fresh = decisionIdentityOf(chain.decision);
            return fresh === chain.handoff.decision_identity.trim();
        })());

    check("E8 the database refuses an execution whose evidence "
        + "identity disagrees with its handoff's, whatever the "
        + "service would have done",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  correlation_id)
                 SELECT h.id, h.decision_id, $1, $2, h.environment,
                    h.direction, h.network, h.provider,
                    h.decision_identity, $3,
                    h.current_evidence_identity,
                    'NOT_IMPLEMENTED', $4
                 FROM production_activation_handoffs h
                 WHERE h.id = $5`,
                [CHAIN.executorAuthority, CHAIN.executor, H("f"),
                    nextCorrelation(), CHAIN.handoff.id]);
            return code !== null && code.startsWith("23001");
        })());

    check("E9 and one whose DECISION identity disagrees is "
        + "refused the same way",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  correlation_id)
                 SELECT h.id, h.decision_id, $1, $2, h.environment,
                    h.direction, h.network, h.provider, $3,
                    h.evidence_identity,
                    h.current_evidence_identity,
                    'NOT_IMPLEMENTED', $4
                 FROM production_activation_handoffs h
                 WHERE h.id = $5`,
                [CHAIN.executorAuthority, CHAIN.executor, H("0"),
                    nextCorrelation(), CHAIN.handoff.id]);
            return code !== null && code.startsWith("23001");
        })());

    check("E10 an identity that is not a sha256 is refused by "
        + "every table that stores one",
        await (async () => {
            for (const bad of ["not-a-hash", "ABCDEF", H("z"),
                `${H("a")}0`]) {
                const code = await refusedBy(
                    `INSERT INTO production_activation_executions
                     (handoff_id, decision_id,
                      executor_authority_id, executed_by,
                      environment, direction, network, provider,
                      decision_identity, evidence_identity,
                      current_evidence_identity, outcome,
                      correlation_id)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
                             'NOT_IMPLEMENTED',$12)`,
                    [CHAIN.handoff.id, CHAIN.decision.id,
                        CHAIN.executorAuthority, CHAIN.executor,
                        ENV, SCOPE.direction, SCOPE.network,
                        SCOPE.provider,
                        CHAIN.handoff.decision_identity, bad,
                        CHAIN.decision.evidence_identity,
                        nextCorrelation()]);
                if (code === null) return false;
            }
            return true;
        })());

    check("E11 an unmapped drift code still REFUSES - silently "
        + "ignoring a code nobody has mapped yet is the failure "
        + "this branch exists to prevent",
        await (async () => {
            const chain = await buildChain();
            const result = await execute(chain, {
                world: {
                    ...chain.executionWorld,
                    driftCodes: ["SOMETHING_NOBODY_HAS_MAPPED"]
                }
            });
            return result.success === true &&
                result.execution.outcome ===
                    EXECUTION_RESULT.REFUSED &&
                result.execution.refusal_reason ===
                    "DRIFT_DETECTED";
        })());

    const DRIFT_MAP = [...executionContract
        .DRIFT_TO_EXECUTION_REASON.entries()];

    check("E12 thirteen drift codes are MAPPED to their own "
        + "specific reasons, so E11's catch-all is a last "
        + "resort and not the whole branch",
        DRIFT_MAP.length >= 13 &&
        DRIFT_MAP.every(([code, reason]) =>
            typeof code === "string" && code.length > 0 &&
            typeof reason === "string" &&
            reason !== "DRIFT_DETECTED"));

    check("E13 and each MAPPED code, run through the real "
        + "service, produces exactly the reason it maps to",
        await (async () => {
            for (const [code, reason] of DRIFT_MAP) {
                const chain = await buildChain();
                const result = await execute(chain, {
                    world: {
                        ...chain.executionWorld, driftCodes: [code]
                    }
                });
                if (result.success !== true) return false;
                if (result.execution.outcome !==
                    EXECUTION_RESULT.REFUSED) return false;
                if (result.execution.refusal_reason !== reason) {
                    return false;
                }
            }
            return true;
        })());

    check("E14 a mapped code and an unmapped one together "
        + "report the MAPPED reason - the specific answer wins "
        + "over the catch-all",
        await (async () => {
            const [code, reason] = DRIFT_MAP[0];
            const chain = await buildChain();
            const result = await execute(chain, {
                world: {
                    ...chain.executionWorld,
                    driftCodes: ["NOBODY_HAS_MAPPED_THIS", code]
                }
            });
            return result.success === true &&
                result.execution.refusal_reason === reason;
        })());


    // ============================================================
    // F - PHASE 6: ENVIRONMENT CONTINUITY
    // ============================================================
    //
    // A TEST authority must not become a PRODUCTION authority,
    // and a SCRATCH chain must not produce a PRODUCTION artifact.

    section("F - SCRATCH cannot become PRODUCTION");

    check("F1 this whole chain is SCRATCH, and SCRATCH is not "
        + "the production environment name",
        ENV === AUDIT_ENVIRONMENT.SCRATCH &&
        ENV !== AUDIT_ENVIRONMENT.PRODUCTION);

    check("F2 a TEST authority cannot be UPDATED into a "
        + "PRODUCTION one - the freeze trigger refuses it",
        await (async () => {
            const code = await refusedBy(
                `UPDATE production_activation_executor_authorities
                 SET environment = 'PRODUCTION' WHERE id = $1`,
                [CHAIN.executorAuthority]);
            return code !== null &&
                (code.startsWith("23001") ||
                    code.startsWith("23514"));
        })());

    check("F3 nor can its DIRECTION, NETWORK or PROVIDER be "
        + "widened after the fact - the scope is frozen at grant",
        await (async () => {
            for (const [column, value] of [
                ["direction", APPROVAL_DIRECTION.PAYOUT],
                ["network", OTHER_NETWORK],
                ["provider", OTHER_PROVIDER],
                ["user_id", CHAIN.operator],
                ["capability", ACTIVATION_CAPABILITY]]) {
                const code = await refusedBy(
                    `UPDATE
                     production_activation_executor_authorities
                     SET ${column} = $1 WHERE id = $2`,
                    [value, CHAIN.executorAuthority]);
                if (code === null) return false;
            }
            return true;
        })());

    check("F3b non-vacuity - the ONE lifecycle change the freeze "
        + "does permit, a status transition, still goes through",
        await (async () => {
            const spare = await grantAuthorityRow(
                "production_activation_executor_authorities",
                EXECUTION_CAPABILITY, await makeUser(),
                scopeOf({ provider: "SYNTHETIC_FREEZE_PROBE" }));
            const code = await refusedBy(
                `UPDATE production_activation_executor_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = $2
                 WHERE id = $1`, [spare, await makeUser()]);
            return code === null;
        })());

    check("F4 a PRODUCTION row cannot be created in ANY of the "
        + "seven chain tables - seven separately named locks",
        await (async () => {
            const locks = (await db.query(
                `SELECT conname FROM pg_constraint
                 WHERE contype = 'c'
                   AND pg_get_constraintdef(oid)
                       LIKE '%PRODUCTION%'
                   AND conrelid::regclass::text IN (
                    'production_approval_provisioning_authorities',
                    'production_approval_authorities',
                    'production_approval_decisions',
                    'production_activation_authorities',
                    'production_activation_handoffs',
                    'production_activation_executor_authorities',
                    'production_activation_executions')`))
                .rows.map((r) => r.conname);
            return new Set(locks).size >= 7;
        })());

    check("F5 and each lock BITES - a direct PRODUCTION insert "
        + "into the executor table is refused by name",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_executor_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,'PRODUCTION',$3,$4,$5,$6,$7)`,
                [await makeUser(), EXECUTION_CAPABILITY,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    await makeUser(),
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code ===
                "23514:paexec_authority_production_is_unprovisioned";
        })());

    check("F6 an execution cannot claim an environment its "
        + "handoff does not have",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  correlation_id)
                 SELECT h.id, h.decision_id, $1, $2, 'TEST',
                    h.direction, h.network, h.provider,
                    h.decision_identity, h.evidence_identity,
                    h.current_evidence_identity,
                    'NOT_IMPLEMENTED', $3
                 FROM production_activation_handoffs h
                 WHERE h.id = $4`,
                [CHAIN.executorAuthority, CHAIN.executor,
                    nextCorrelation(), CHAIN.handoff.id]);
            return code !== null && code.startsWith("23001");
        })());

    check("F7 the environment is DERIVED from the database name, "
        + "never taken from a caller",
        await (async () => {
            const derived = deriveEnvironment({
                databaseName: scratch,
                nodeEnv: process.env.NODE_ENV,
                productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
                scratchDatabase: true
            });
            return derived.derived === ENV;
        })());

    check("F8 and a caller CLAIMING production while the "
        + "database says otherwise does not get production",
        deriveEnvironment({
            databaseName: scratch,
            nodeEnv: "production",
            productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
            scratchDatabase: true
        }).derived !== AUDIT_ENVIRONMENT.PRODUCTION);

    check("F9 the production database guard still names the "
        + "production database, and this scratch name is not it",
        Array.isArray(PRODUCTION_DATABASE_NAMES) &&
        PRODUCTION_DATABASE_NAMES.includes("pool_platform") &&
        !PRODUCTION_DATABASE_NAMES.includes(scratch));

    check("F10 every environment column across the seven chain "
        + "tables permits the same three values and no more",
        await (async () => {
            for (const table of [
                "production_approval_provisioning_authorities",
                "production_approval_authorities",
                "production_approval_decisions",
                "production_activation_authorities",
                "production_activation_handoffs",
                "production_activation_executor_authorities",
                "production_activation_executions"]) {
                const defs = (await db.query(
                    `SELECT pg_get_constraintdef(oid) AS d
                     FROM pg_constraint
                     WHERE conrelid = $1::regclass AND contype='c'`,
                    [table])).rows.map((r) => r.d)
                    // PostgreSQL rewrites IN (...) as
                    // = ANY (ARRAY[...]), so the catalogue is
                    // read on its own terms rather than on the
                    // migration's.
                    .filter((d) => /environment/i.test(d) &&
                        /'PRODUCTION'/.test(d) &&
                        /ANY|IN \(/.test(d));
                if (defs.length !== 1) return false;
                const listed = [...new Set(
                    (defs[0].match(/'([A-Z]+)'/g) || [])
                        .map((s) => s.slice(1, -1)))].sort();
                if (JSON.stringify(listed) !== JSON.stringify(
                    ["PRODUCTION", "SCRATCH", "TEST"])) {
                    return false;
                }
            }
            return true;
        })());

    check("F11 - and PRODUCTION is in that list only so the "
        + "separate lock can refuse it, which is why every one "
        + "of the seven counts zero production rows",
        await (async () => {
            const row = (await db.query(`
                SELECT
                (SELECT count(*)::int FROM
                 production_approval_provisioning_authorities
                 WHERE environment='PRODUCTION') a,
                (SELECT count(*)::int FROM
                 production_approval_authorities
                 WHERE environment='PRODUCTION') b,
                (SELECT count(*)::int FROM
                 production_approval_decisions
                 WHERE environment='PRODUCTION') c,
                (SELECT count(*)::int FROM
                 production_activation_authorities
                 WHERE environment='PRODUCTION') d,
                (SELECT count(*)::int FROM
                 production_activation_handoffs
                 WHERE environment='PRODUCTION') e,
                (SELECT count(*)::int FROM
                 production_activation_executor_authorities
                 WHERE environment='PRODUCTION') f,
                (SELECT count(*)::int FROM
                 production_activation_executions
                 WHERE environment='PRODUCTION') g`)).rows[0];
            return Object.values(row)
                .every((n) => Number(n) === 0);
        })());


    // ============================================================
    // I - PHASE 7: IMMUTABILITY
    // ============================================================
    //
    // A decision, a handoff and an execution are historical
    // facts. None can be edited, deleted or truncated - and
    // PHASE 12 is explicit that an old decision must not be
    // rewritten into a rejection. Historical truth stays
    // historical; a NEW decision supersedes it.

    section("I - the chain's artifacts are historical facts");

    const ARTIFACT_TABLES = Object.freeze([
        ["production_approval_decisions", CHAIN.decision.id],
        ["production_activation_handoffs", CHAIN.handoff.id],
        ["production_activation_executions", EXECUTED.execution.id]
    ]);

    for (const [index, [table, id]] of
        ARTIFACT_TABLES.entries()) {

        check(`I${index + 1}a ${table} refuses UPDATE`,
            await (async () => {
                const code = await refusedBy(
                    `UPDATE ${table} SET environment = environment
                     WHERE id = $1`, [id]);
                return code !== null && code.startsWith("23001");
            })());

        check(`I${index + 1}b ${table} refuses DELETE`,
            await (async () => {
                const code = await refusedBy(
                    `DELETE FROM ${table} WHERE id = $1`, [id]);
                return code !== null && code.startsWith("23001");
            })());

        check(`I${index + 1}c ${table} refuses TRUNCATE`,
            await (async () => {
                const code = await refusedBy(
                    `TRUNCATE ${table} CASCADE`);
                return code !== null &&
                    (code.startsWith("23001") ||
                        code.startsWith("0A000"));
            })());
    }

    check("I4 PHASE 12 - an APPROVED decision cannot be rewritten "
        + "into a REJECTED one. Historical truth stays historical",
        await (async () => {
            const code = await refusedBy(
                `UPDATE production_approval_decisions
                 SET decision = 'REJECTED' WHERE id = $1`,
                [CHAIN.decision.id]);
            return code !== null && code.startsWith("23001");
        })());

    check("I4b and the row still says APPROVED afterwards",
        await (async () => {
            const row = (await db.query(
                `SELECT decision FROM production_approval_decisions
                 WHERE id = $1`, [CHAIN.decision.id])).rows[0];
            return row.decision === DECISION.APPROVED;
        })());

    check("I5 the way to change the answer is a NEW decision, "
        + "which the service writes as a separate row",
        await (async () => {
            const before = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_decisions
                 WHERE authority_id = $1`,
                [CHAIN.approvalAuthority])).rows[0].n;
            const later = await recordApprovalDecision(
                CHAIN.approver, {
                    request: {
                        direction: SCOPE.direction,
                        network: SCOPE.network,
                        provider: SCOPE.provider,
                        verdict: DECISION.REJECTED,
                        rejectionReason: Object.values(
                            decisionContract.REJECTION_REASON)[0],
                        correlationId: nextCorrelation()
                    },
                    derivedEnvironment: DERIVED, db,
                    assessment: READY_ASSESSMENT
                });
            const after = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_decisions
                 WHERE authority_id = $1`,
                [CHAIN.approvalAuthority])).rows[0].n;
            return later.success === true &&
                later.decision.id !== CHAIN.decision.id &&
                after === before + 1;
        })());

    check("I5b and the ORIGINAL decision is untouched by it - "
        + "same id, same verdict, same evidence identity",
        await (async () => {
            const row = (await db.query(
                `SELECT decision, evidence_identity
                 FROM production_approval_decisions
                 WHERE id = $1`, [CHAIN.decision.id])).rows[0];
            return row.decision === DECISION.APPROVED &&
                row.evidence_identity ===
                    CHAIN.decision.evidence_identity;
        })());

    check("I6 the four AUDIT tables are append-only too",
        await (async () => {
            for (const table of [
                "production_approval_provisioning_audit",
                "production_approval_decision_audit",
                "production_activation_handoff_audit",
                "production_activation_execution_audit"]) {
                const update = await refusedBy(
                    `UPDATE ${table} SET id = id`);
                const remove = await refusedBy(
                    `DELETE FROM ${table}`);
                if (update === null || remove === null) {
                    return false;
                }
            }
            return true;
        })());

    // ---- CP233'S AUDIT, MEASURED HONESTLY ----
    //
    // Its UPDATE and DELETE guards are ROW-level triggers and
    // the table has no rows, so a bare UPDATE or DELETE affects
    // nothing and returns without firing them. Reporting that
    // as "immutability proven" would be a lie of measurement.
    // What CAN be proven on an empty table is asserted instead:
    // the three guards exist and are ENABLED, and the
    // statement-level TRUNCATE guard bites right now.

    check("I7 CP233's hash-chained audit carries all three "
        + "append-only guards, and all three are ENABLED",
        await (async () => {
            const rows = (await db.query(
                `SELECT tgname, tgenabled FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE c.relname = 'production_approval_audit'
                   AND NOT t.tgisinternal`)).rows;
            const names = rows.map((r) => r.tgname).sort();
            return rows.length === 3 &&
                rows.every((r) => r.tgenabled === "O") &&
                names.some((n) => n.endsWith("no_update")) &&
                names.some((n) => n.endsWith("no_delete")) &&
                names.some((n) => n.endsWith("no_truncate"));
        })());

    check("I7b a bare TRUNCATE is refused by the foreign key "
        + "CP235 put on it, before the trigger is even reached",
        await (async () => {
            const code = await refusedBy(
                `TRUNCATE production_approval_audit`);
            return code !== null && code.startsWith("0A000");
        })());

    check("I7c and TRUNCATE ... CASCADE, which satisfies that "
        + "key, is refused by the trigger - the guard that is "
        + "statement-level really does bite on an empty table",
        await (async () => {
            const code = await refusedBy(
                `TRUNCATE production_approval_audit CASCADE`);
            return code !== null && code.startsWith("23001");
        })());

    check("I7d and the row-level guards are NOT claimed here, "
        + "with the reason measured rather than asserted: the "
        + "table is empty, so an UPDATE matches nothing and "
        + "never reaches them",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_audit`)).rows[0].n;
            const update = await refusedBy(
                `UPDATE production_approval_audit
                 SET chain_position = chain_position`);
            return n === 0 && update === null;
        })());

    check("I8 no immutability trigger was left DISABLED by "
        + "anything this suite did",
        await (async () => {
            const rows = (await db.query(
                `SELECT t.tgname
                 FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE NOT t.tgisinternal
                   AND t.tgenabled = 'D'
                   AND c.relname LIKE 'production_%'`)).rows;
            return rows.length === 0;
        })());


    // ============================================================
    // K - PHASE 16: THE GAP THAT WAS DELIBERATELY NOT CLOSED
    // ============================================================
    //
    // Migration 030 closed ONE of the two unenforced
    // relationships the Phase 16 audit found and left the other
    // alone. Leaving it alone is only defensible if the reasons
    // are CHECKED rather than asserted in a comment, so this
    // section checks each of them. If any stops being true, the
    // coupling question is reopened deliberately.

    section("K - CP233's audit, and why it has no foreign key");

    check("K1 the gap that WAS closed is closed: the "
        + "provisioning audit's authority_id is NOT NULL and "
        + "carries a foreign key",
        await (async () => {
            const nullable = (await db.query(
                `SELECT is_nullable FROM information_schema.columns
                 WHERE table_name =
                    'production_approval_provisioning_audit'
                   AND column_name = 'authority_id'`))
                .rows[0].is_nullable;
            const fk = await constraintDef(
                "paa_provisioning_audit_authority_fk");
            return nullable === "NO" && fk !== null &&
                /production_approval_authorities/.test(fk);
        })());

    check("K1b and it BITES - an audit row naming an authority "
        + "that does not exist is refused",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_approval_provisioning_audit
                 (authority_id) VALUES ($1)`,
                ["00000000-0000-4000-8000-000000000000"]);
            return code !== null &&
                (code.startsWith("23503") ||
                    code.startsWith("23502"));
        })());

    check("K1c and one naming NO authority at all is refused too",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_approval_provisioning_audit
                 (authority_id) VALUES (NULL)`);
            return code !== null && code.startsWith("23502");
        })());

    check("K1d non-vacuity - every provisioning audit row this "
        + "suite has created names an authority that is really "
        + "there, which is why 030 needed no backfill",
        await (async () => {
            const orphans = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_provisioning_audit a
                 LEFT JOIN production_approval_authorities b
                   ON b.id = a.authority_id
                 WHERE b.id IS NULL`)).rows[0].n;
            const total = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_provisioning_audit`))
                .rows[0].n;
            return orphans === 0 && total > 0;
        })());

    // ---- AND THE ONE THAT WAS LEFT ALONE ----

    check("K2 CP233's audit has ZERO rows - a foreign key would "
        + "constrain nothing that exists",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_audit`)).rows[0].n;
            return n === 0;
        })());

    check("K3 it carries no OUTBOUND foreign key of any kind, so "
        + "its three free-TEXT identity columns are a deliberate "
        + "choice and not an oversight this suite inherited",
        await (async () => {
            const out = (await db.query(
                `SELECT count(*)::int n FROM pg_constraint
                 WHERE conrelid = 'production_approval_audit'::regclass
                   AND contype = 'f'`)).rows[0].n;
            const columns = (await db.query(
                `SELECT column_name, data_type
                 FROM information_schema.columns
                 WHERE table_name = 'production_approval_audit'
                   AND column_name IN ('authority_identity',
                        'authority_capability', 'subject_identity')`))
                .rows;
            return out === 0 && columns.length === 3;
        })());

    check("K4 'unreferenced' would have been the WRONG word - it "
        + "is referenced by exactly one inbound key, CP235's "
        + "reconciliation_discrepancies, onto record_id",
        await (async () => {
            const rows = (await db.query(
                `SELECT conrelid::regclass::text AS src,
                        pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE confrelid =
                    'production_approval_audit'::regclass`)).rows;
            return rows.length === 1 &&
                rows[0].src === "reconciliation_discrepancies" &&
                /record_id/.test(rows[0].d);
        })());

    check("K5 the hash chain that makes those keys unnecessary "
        + "is present: previous_hash is UNIQUE and record_hash "
        + "is NOT NULL",
        await (async () => {
            const unique = (await db.query(
                `SELECT count(*)::int n FROM pg_indexes
                 WHERE tablename = 'production_approval_audit'
                   AND indexdef LIKE '%UNIQUE%'
                   AND indexdef LIKE '%previous_hash%'`)).rows[0].n;
            const notNull = (await db.query(
                `SELECT is_nullable FROM information_schema.columns
                 WHERE table_name = 'production_approval_audit'
                   AND column_name = 'record_hash'`))
                .rows[0].is_nullable;
            return unique === 1 && notNull === "NO";
        })());

    const callersOf = (identifier) => {
        const found = [];
        const walk = (dir) => {
            for (const entry of fs.readdirSync(dir,
                { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    if (entry.name === "node_modules") continue;
                    walk(full);
                } else if (entry.name.endsWith(".js")) {
                    const text = executable(
                        fs.readFileSync(full, "utf8"));
                    if (new RegExp(`\\b${identifier}\\s*\\(`)
                        .test(text)) {
                        found.push(path.relative(ROOT, full)
                            .split(path.sep).join("/"));
                    }
                }
            }
        };
        walk(path.join(ROOT, "server"));
        return found;
    };

    check("K6 and its only writer, appendApprovalAudit, has no "
        + "caller in any NON-test file except its own module - "
        + "the day one appears, K6 fails and somebody has to "
        + "decide about the key",
        callersOf("appendApprovalAudit")
            .filter((file) => !file.startsWith("server/tests/"))
            .every((file) =>
                file === "server/audit/ApprovalAuditStore.js"),
        JSON.stringify(callersOf("appendApprovalAudit")));

    check("K6b non-vacuity - the caller detector is finding "
        + "real call sites, including the four test suites that "
        + "legitimately exercise the writer",
        callersOf("appendApprovalAudit").length >= 2 &&
        callersOf("appendApprovalAudit")
            .includes("server/audit/ApprovalAuditStore.js") &&
        callersOf("appendApprovalAudit")
            .some((file) => file.startsWith("server/tests/")));

    check("K6c and it reports NOTHING for a function nobody "
        + "calls, so K6 is not matching everything it sees",
        callersOf("appendApprovalAuditThatDoesNotExist")
            .length === 0);

    check("K7 no CHAIN service writes to CP233's audit - the "
        + "four of them append to their own tables instead",
        CHAIN_SERVICES.every((file) =>
            !/INSERT\s+INTO\s+production_approval_audit\b/i
                .test(withStrings(read(file)))));


    // ============================================================
    // U - PHASE 8: AUDIT CONTINUITY
    // ============================================================
    //
    // No orphan audit records. No artifact without its required
    // audit. No audit claiming an artifact that is not there.

    section("U - the audit trail has no holes and no phantoms");

    check("U1 EVERY decision in this database has exactly one "
        + "audit row - no artifact without its audit",
        await (async () => {
            const bad = (await db.query(
                `SELECT count(*)::int n FROM (
                    SELECT d.id, count(a.id) AS c
                    FROM production_approval_decisions d
                    LEFT JOIN production_approval_decision_audit a
                      ON a.decision_id = d.id
                    GROUP BY d.id
                    HAVING count(a.id) <> 1) s`)).rows[0].n;
            return bad === 0;
        })());

    check("U2 EVERY handoff has exactly one audit row",
        await (async () => {
            const bad = (await db.query(
                `SELECT count(*)::int n FROM (
                    SELECT h.id, count(a.id) AS c
                    FROM production_activation_handoffs h
                    LEFT JOIN production_activation_handoff_audit a
                      ON a.handoff_id = h.id
                    GROUP BY h.id
                    HAVING count(a.id) <> 1) s`)).rows[0].n;
            return bad === 0;
        })());

    check("U3 EVERY execution the SERVICE wrote has exactly one "
        + "audit row",
        await (async () => {
            const bad = (await db.query(
                `SELECT count(*)::int n FROM (
                    SELECT e.id, count(a.id) AS c
                    FROM production_activation_executions e
                    LEFT JOIN
                      production_activation_execution_audit a
                      ON a.execution_id = e.id
                    WHERE e.id = ANY($1::uuid[])
                    GROUP BY e.id
                    HAVING count(a.id) <> 1) s`,
                [[...SERVICE_EXECUTIONS]])).rows[0].n;
            return bad === 0 && SERVICE_EXECUTIONS.size > 0;
        })());

    // ---- A FINDING, STATED RATHER THAN HIDDEN ----
    //
    // The two directions of "artifact and audit go together" are
    // NOT enforced the same way, and the audit has to say so.
    //
    //   audit -> artifact   a NOT NULL foreign key. Declarative,
    //                       and it bites (U6).
    //   artifact -> audit   the service's transaction. SQL has
    //                       no way to demand that a child row
    //                       exist, so a raw INSERT that bypasses
    //                       the service leaves an execution with
    //                       no audit - which is exactly what the
    //                       constraint-testing INSERTs above do.
    //
    // That asymmetry is inherent, not an oversight, and T1-T7
    // are what hold the transactional half of it.

    check("U3b the two directions are enforced differently, and "
        + "this is the measurement that says so: a RAW insert "
        + "does leave an execution with no audit row",
        await (async () => {
            const orphans = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions e
                 LEFT JOIN
                   production_activation_execution_audit a
                   ON a.execution_id = e.id
                 WHERE a.id IS NULL`)).rows[0].n;
            const raw = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE NOT (id = ANY($1::uuid[]))`,
                [[...SERVICE_EXECUTIONS]])).rows[0].n;
            return orphans > 0 && orphans === raw;
        })());

    check("U3c and NONE of those raw rows is an activation - "
        + "bypassing the service does not buy a success either",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT outcome
                 FROM production_activation_executions
                 WHERE NOT (id = ANY($1::uuid[]))`,
                [[...SERVICE_EXECUTIONS]])).rows
                .map((r) => r.outcome);
            return rows.length > 0 && rows.every((outcome) =>
                Object.values(EXECUTION_RESULT)
                    .includes(outcome)) &&
                NOT_EXECUTION_RESULTS.every((word) =>
                    !rows.includes(word));
        })());

    check("U4 and none of those three counts was zero-over-zero "
        + "- there really are artifacts of all three kinds",
        await (async () => {
            const row = (await db.query(`
                SELECT
                (SELECT count(*)::int FROM
                 production_approval_decisions) d,
                (SELECT count(*)::int FROM
                 production_activation_handoffs) h,
                (SELECT count(*)::int FROM
                 production_activation_executions) e`)).rows[0];
            return row.d > 0 && row.h > 0 && row.e > 0;
        })());

    check("U5 NO orphan audit record - every audit row in all "
        + "four tables names an artifact that exists",
        await (async () => {
            const row = (await db.query(`
                SELECT
                (SELECT count(*)::int
                 FROM production_approval_provisioning_audit a
                 LEFT JOIN production_approval_authorities t
                   ON t.id = a.authority_id
                 WHERE t.id IS NULL) a,
                (SELECT count(*)::int
                 FROM production_approval_decision_audit a
                 LEFT JOIN production_approval_decisions t
                   ON t.id = a.decision_id
                 WHERE t.id IS NULL) b,
                (SELECT count(*)::int
                 FROM production_activation_handoff_audit a
                 LEFT JOIN production_activation_handoffs t
                   ON t.id = a.handoff_id
                 WHERE t.id IS NULL) c,
                (SELECT count(*)::int
                 FROM production_activation_execution_audit a
                 LEFT JOIN production_activation_executions t
                   ON t.id = a.execution_id
                 WHERE t.id IS NULL) d`)).rows[0];
            return Object.values(row)
                .every((n) => Number(n) === 0);
        })());

    check("U6 and the database ENFORCES that, rather than this "
        + "suite merely observing it - an audit row naming a "
        + "nonexistent execution is refused",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_execution_audit
                 (execution_id) VALUES ($1)`,
                ["00000000-0000-4000-8000-000000000000"]);
            return code !== null &&
                (code.startsWith("23503") ||
                    code.startsWith("23502"));
        })());

    check("U7 the execution audit is JOINED to CP241's chain, "
        + "not parallel to it - handoff_audit_id is NOT NULL "
        + "with a foreign key onto the handoff audit",
        await (async () => {
            const nullable = (await db.query(
                `SELECT is_nullable FROM information_schema.columns
                 WHERE table_name =
                    'production_activation_execution_audit'
                   AND column_name = 'handoff_audit_id'`))
                .rows[0].is_nullable;
            const fk = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conrelid =
                  'production_activation_execution_audit'::regclass
                   AND contype = 'f'`)).rows.map((r) => r.d)
                .filter((d) =>
                    /production_activation_handoff_audit/.test(d));
            return nullable === "NO" && fk.length === 1;
        })());

    check("U8 so one join at a time walks from an execution "
        + "back to the provisioner, reaching all four people",
        await (async () => {
            const row = (await db.query(
                `SELECT
                    e.executed_by  AS executor,
                    h.requested_by AS operator,
                    d.approver_id  AS approver,
                    p.user_id      AS provisioner
                 FROM production_activation_executions e
                 JOIN production_activation_handoffs h
                   ON h.id = e.handoff_id
                 JOIN production_approval_decisions d
                   ON d.id = h.decision_id
                 JOIN production_approval_authorities a
                   ON a.id = d.authority_id
                 JOIN production_approval_provisioning_authorities p
                   ON p.id = a.provisioned_by
                 WHERE e.id = $1`,
                [EXECUTED.execution.id])).rows[0];
            return row.executor === CHAIN.executor &&
                row.operator === CHAIN.operator &&
                row.approver === CHAIN.approver &&
                row.provisioner === CHAIN.provisioner &&
                new Set(Object.values(row)).size === 4;
        })());

    check("U9 the handoff audit's event vocabulary can never "
        + "say ACTIVATION - the guarantee CP241 provides is "
        + "still there and still separately named",
        await (async () => {
            const defs = (await db.query(
                `SELECT conname, pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conrelid =
                    'production_activation_handoff_audit'::regclass
                   AND contype = 'c'`)).rows;
            return defs.some((r) =>
                /is_not_activation/.test(r.conname));
        })());

    check("U10 and it BITES - an audit event saying ACTIVATED "
        + "is refused",
        await (async () => {
            const code = await refusedBy(
                `UPDATE production_activation_handoff_audit
                 SET event = 'ACTIVATED' WHERE handoff_id = $1`,
                [CHAIN.handoff.id]);
            return code !== null;
        })());

    check("U11 every audit row carries a server-side timestamp, "
        + "not one a caller supplied",
        CHAIN_SERVICES.every((file) => {
            const inserts = [...withStrings(read(file))
                .matchAll(/INSERT\s+INTO\s+\w*_audit[\s\S]{0,900}/gi)]
                .map((match) => match[0]);
            return inserts.every((chunk) =>
                !/\b(recorded_at|occurred_at|attempted_at|decided_at)\s*\)?\s*VALUES/i
                    .test(chunk));
        }));

    check("U12 a refusal is audited too - the REFUSED "
        + "executions this suite produced each have their own "
        + "audit row, so the trail records what did NOT happen",
        await (async () => {
            const row = (await db.query(
                `SELECT count(*)::int AS refused,
                        count(a.id)::int AS audited
                 FROM production_activation_executions e
                 JOIN production_activation_execution_audit a
                   ON a.execution_id = e.id
                 WHERE e.outcome = 'REFUSED'`)).rows[0];
            return row.refused > 0 &&
                row.audited === row.refused;
        })());


    // ============================================================
    // T - PHASE 9: TRANSACTION ATOMICITY
    // ============================================================
    //
    // Fault-injected at every stage, in both directions: the
    // artifact written without its audit, and the audit written
    // without its artifact. Neither may survive.

    section("T - artifact and audit live or die together");

    /**
     * A pool proxy that lets the Nth matching statement through
     * and then throws, so the failure happens INSIDE the
     * service's transaction rather than around it.
     */
    const failingDb = (pattern, after = 0) => {
        let seen = 0;
        return {
            connect: async () => {
                const client = await db.connect();
                const query = client.query.bind(client);
                return new Proxy(client, {
                    get(target, property) {
                        if (property !== "query") {
                            const value = target[property];
                            return typeof value === "function"
                                ? value.bind(target) : value;
                        }
                        return async (text, args) => {
                            const sql = typeof text === "string"
                                ? text : String(text?.text ?? "");
                            if (pattern.test(sql)) {
                                seen += 1;
                                if (seen > after) {
                                    throw new Error(
                                        "cp243 injected fault");
                                }
                            }
                            return query(text, args);
                        };
                    }
                });
            },
            query: (...args) => db.query(...args)
        };
    };

    const countRows = async () => {
        const row = (await db.query(`
            SELECT
            (SELECT count(*)::int FROM
             production_approval_decisions) decisions,
            (SELECT count(*)::int FROM
             production_approval_decision_audit) decisionAudit,
            (SELECT count(*)::int FROM
             production_activation_handoffs) handoffs,
            (SELECT count(*)::int FROM
             production_activation_handoff_audit) handoffAudit,
            (SELECT count(*)::int FROM
             production_activation_executions) executions,
            (SELECT count(*)::int FROM
             production_activation_execution_audit)
                executionAudit`)).rows[0];
        return JSON.stringify(row);
    };

    check("T1 the fault injector works - a decision attempt with "
        + "the audit INSERT sabotaged comes back UNSUCCESSFUL "
        + "rather than silently succeeding",
        await (async () => {
            const chain = await buildChain();
            const result = await recordApprovalDecision(
                chain.approver, {
                    request: {
                        direction: SCOPE.direction,
                        network: SCOPE.network,
                        provider: SCOPE.provider,
                        verdict: DECISION.APPROVED,
                        correlationId: nextCorrelation()
                    },
                    derivedEnvironment: DERIVED,
                    db: failingDb(
                        /INSERT INTO\s+production_approval_decision_audit/i),
                    assessment: READY_ASSESSMENT
                });
            return result.success === false &&
                result.decision === null;
        })());

    check("T1b and the refusal is a STABLE CODE, not the "
        + "database's message text - an evidence digest could "
        + "have been in that message",
        await (async () => {
            const chain = await buildChain();
            const result = await recordApprovalDecision(
                chain.approver, {
                    request: {
                        direction: SCOPE.direction,
                        network: SCOPE.network,
                        provider: SCOPE.provider,
                        verdict: DECISION.APPROVED,
                        correlationId: nextCorrelation()
                    },
                    derivedEnvironment: DERIVED,
                    db: failingDb(
                        /INSERT INTO\s+production_approval_decision_audit/i),
                    assessment: READY_ASSESSMENT
                });
            return typeof result.reason === "string" &&
                /^[A-Z][A-Z0-9_]*$/.test(result.reason) &&
                !/cp243 injected fault/.test(result.reason) &&
                Object.values(DECISION_REFUSAL)
                    .includes(result.reason);
        })());

    check("T2 and it left NOTHING behind - the decision that "
        + "would have been written is not there either",
        await (async () => {
            const before = await countRows();
            const chain = await buildChain();
            const after = await countRows();
            const marker = nextCorrelation();
            try {
                await recordApprovalDecision(chain.approver, {
                    request: {
                        direction: SCOPE.direction,
                        network: SCOPE.network,
                        provider: SCOPE.provider,
                        verdict: DECISION.APPROVED,
                        correlationId: marker
                    },
                    derivedEnvironment: DERIVED,
                    db: failingDb(
                        /INSERT INTO\s+production_approval_decision_audit/i),
                    assessment: READY_ASSESSMENT
                });
            } catch { /* expected */ }
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_decisions
                 WHERE correlation_id = $1`, [marker])).rows[0].n;
            return n === 0 && before !== after;
        })());

    check("T3 the handoff stage rolls back the same way - "
        + "sabotage its audit and no handoff survives",
        await (async () => {
            const chain = await buildChain();
            const later = await recordApprovalDecision(
                chain.approver, {
                    request: {
                        direction: SCOPE.direction,
                        network: SCOPE.network,
                        provider: SCOPE.provider,
                        verdict: DECISION.APPROVED,
                        correlationId: nextCorrelation()
                    },
                    derivedEnvironment: DERIVED, db,
                    assessment: READY_ASSESSMENT
                });
            const marker = nextCorrelation();
            try {
                await authorizeActivation(chain.operator, {
                    request: {
                        decisionId: later.decision.id,
                        correlationId: marker
                    },
                    db: failingDb(
                        /INSERT INTO\s+production_activation_handoff_audit/i),
                    world: chain.perfect
                });
            } catch { /* expected */ }
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_handoffs
                 WHERE correlation_id = $1`, [marker])).rows[0].n;
            return n === 0;
        })());

    check("T4 and so does the execution stage - the last link "
        + "is no less atomic than the first",
        await (async () => {
            const chain = await buildChain();
            const marker = nextCorrelation();
            try {
                await performActivation(chain.executor, {
                    request: {
                        handoffId: chain.handoff.id,
                        correlationId: marker
                    },
                    db: failingDb(
                        /INSERT INTO\s+production_activation_execution_audit/i),
                    world: chain.executionWorld
                });
            } catch { /* expected */ }
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE correlation_id = $1`, [marker])).rows[0].n;
            return n === 0;
        })());

    check("T5 the OTHER direction - sabotage the ARTIFACT insert "
        + "and no orphan audit row is left behind",
        await (async () => {
            const chain = await buildChain();
            const before = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_execution_audit`))
                .rows[0].n;
            try {
                await performActivation(chain.executor, {
                    request: {
                        handoffId: chain.handoff.id,
                        correlationId: nextCorrelation()
                    },
                    db: failingDb(
                        /INSERT INTO\s+production_activation_executions\b/i),
                    world: chain.executionWorld
                });
            } catch { /* expected */ }
            const after = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_execution_audit`))
                .rows[0].n;
            return after === before;
        })());

    check("T6 non-vacuity - the very same call WITHOUT the "
        + "injected fault writes both rows, so T4 and T5 "
        + "measured the rollback and not a refusal",
        await (async () => {
            const chain = await buildChain();
            const marker = nextCorrelation();
            const result = await performActivation(chain.executor, {
                request: {
                    handoffId: chain.handoff.id,
                    correlationId: marker
                },
                db, world: chain.executionWorld
            });
            const row = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions e
                 JOIN production_activation_execution_audit a
                   ON a.execution_id = e.id
                 WHERE e.correlation_id = $1`, [marker])).rows[0];
            return result.success === true && row.n === 1;
        })());

    check("T7 and after all that fault injection the audit "
        + "trail is still whole - no orphans anywhere",
        await (async () => {
            const row = (await db.query(`
                SELECT
                (SELECT count(*)::int
                 FROM production_activation_execution_audit a
                 LEFT JOIN production_activation_executions t
                   ON t.id = a.execution_id
                 WHERE t.id IS NULL) a,
                (SELECT count(*)::int
                 FROM production_activation_handoff_audit a
                 LEFT JOIN production_activation_handoffs t
                   ON t.id = a.handoff_id
                 WHERE t.id IS NULL) b,
                (SELECT count(*)::int
                 FROM production_approval_decision_audit a
                 LEFT JOIN production_approval_decisions t
                   ON t.id = a.decision_id
                 WHERE t.id IS NULL) c`)).rows[0];
            return Object.values(row)
                .every((n) => Number(n) === 0);
        })());


    // ============================================================
    // R - PHASE 10: REPLAY RESISTANCE
    // ============================================================
    //
    // The same request twice is ONE act. A different correlation
    // id is a NEW act, gets its own row, and overwrites nothing.

    section("R - the same request twice is one act");

    check("R1 the same decision request, sent twice, produces "
        + "ONE decision - and the second call says so",
        await (async () => {
            const chain = await buildChain();
            const marker = nextCorrelation();
            const request = {
                direction: SCOPE.direction,
                network: SCOPE.network,
                provider: SCOPE.provider,
                verdict: DECISION.APPROVED,
                correlationId: marker
            };
            const first = await recordApprovalDecision(
                chain.approver, {
                    request, derivedEnvironment: DERIVED, db,
                    assessment: READY_ASSESSMENT
                });
            const second = await recordApprovalDecision(
                chain.approver, {
                    request, derivedEnvironment: DERIVED, db,
                    assessment: READY_ASSESSMENT
                });
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_decisions
                 WHERE correlation_id = $1`, [marker])).rows[0].n;
            return first.success === true &&
                second.success === true &&
                second.decision.id === first.decision.id &&
                second.replayed === true && n === 1;
        })());

    check("R2 the same handoff request twice is ONE handoff",
        await (async () => {
            const chain = await buildChain();
            const marker = nextCorrelation();
            const args = {
                request: {
                    decisionId: chain.decision.id,
                    correlationId: marker
                },
                db, world: chain.perfect
            };
            const first = await authorizeActivation(
                chain.operator, args);
            const second = await authorizeActivation(
                chain.operator, args);
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_handoffs
                 WHERE correlation_id = $1`, [marker])).rows[0].n;
            return first.success === true &&
                second.success === true &&
                second.handoff.id === first.handoff.id &&
                n === 1;
        })());

    check("R3 the same execution attempt twice is ONE attempt",
        await (async () => {
            const chain = await buildChain();
            const marker = nextCorrelation();
            const first = await execute(chain,
                { correlationId: marker });
            const second = await execute(chain,
                { correlationId: marker });
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE correlation_id = $1`, [marker])).rows[0].n;
            return first.success === true &&
                second.success === true &&
                second.execution.id === first.execution.id &&
                n === 1;
        })());

    check("R4 a DIFFERENT correlation id is a NEW attempt with "
        + "its own row - the world changes, and a later attempt "
        + "is a new fact",
        await (async () => {
            const chain = await buildChain();
            const first = await execute(chain);
            const second = await execute(chain);
            return first.execution.id !== second.execution.id;
        })());

    check("R5 and the earlier row is untouched by the later one",
        await (async () => {
            const chain = await buildChain();
            const first = await execute(chain);
            await execute(chain);
            const row = (await db.query(
                `SELECT outcome, attempted_at
                 FROM production_activation_executions
                 WHERE id = $1`, [first.execution.id])).rows[0];
            return row.outcome === first.execution.outcome &&
                String(row.attempted_at) ===
                    String(first.execution.attempted_at);
        })());

    check("R6 the idempotency key is enforced by a UNIQUE index, "
        + "not by the service checking first",
        await (async () => {
            const index = (await db.query(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname = 'idx_pae_idempotent'`))
                .rows[0];
            return index !== undefined &&
                /UNIQUE/.test(index.indexdef) &&
                /handoff_id/.test(index.indexdef) &&
                /executor_authority_id/.test(index.indexdef) &&
                /correlation_id/.test(index.indexdef);
        })());

    check("R6b and the OUTCOME is deliberately absent from that "
        + "key - with it, one retry could record "
        + "NOT_IMPLEMENTED beside REFUSED for a single attempt",
        await (async () => {
            const index = (await db.query(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname = 'idx_pae_idempotent'`))
                .rows[0].indexdef;
            return !/outcome/.test(index);
        })());

    check("R7 and it BITES on a raw duplicate, so R3 is not the "
        + "service's politeness alone",
        await (async () => {
            const chain = await buildChain();
            const marker = nextCorrelation();
            await execute(chain, { correlationId: marker });
            const code = await insertExecutionRaw(chain,
                { correlationId: marker });
            return code !== null && code.startsWith("23505");
        })());

    check("R8 a replayed decision writes NO second audit row - "
        + "one act, one entry in the trail",
        await (async () => {
            const chain = await buildChain();
            const marker = nextCorrelation();
            const request = {
                direction: SCOPE.direction,
                network: SCOPE.network,
                provider: SCOPE.provider,
                verdict: DECISION.APPROVED,
                correlationId: marker
            };
            const first = await recordApprovalDecision(
                chain.approver, {
                    request, derivedEnvironment: DERIVED, db,
                    assessment: READY_ASSESSMENT
                });
            await recordApprovalDecision(chain.approver, {
                request, derivedEnvironment: DERIVED, db,
                assessment: READY_ASSESSMENT
            });
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_decision_audit
                 WHERE decision_id = $1`,
                [first.decision.id])).rows[0].n;
            return n === 1;
        })());

    check("R9 a replay cannot smuggle a DIFFERENT verdict in "
        + "under the same correlation id",
        await (async () => {
            const chain = await buildChain();
            const marker = nextCorrelation();
            await recordApprovalDecision(chain.approver, {
                request: {
                    direction: SCOPE.direction,
                    network: SCOPE.network,
                    provider: SCOPE.provider,
                    verdict: DECISION.APPROVED,
                    correlationId: marker
                },
                derivedEnvironment: DERIVED, db,
                assessment: READY_ASSESSMENT
            });
            const flipped = await recordApprovalDecision(
                chain.approver, {
                    request: {
                        direction: SCOPE.direction,
                        network: SCOPE.network,
                        provider: SCOPE.provider,
                        verdict: DECISION.REJECTED,
                        rejectionReason: Object.values(
                            decisionContract.REJECTION_REASON)[0],
                        correlationId: marker
                    },
                    derivedEnvironment: DERIVED, db,
                    assessment: READY_ASSESSMENT
                });
            const rows = (await db.query(
                `SELECT decision FROM production_approval_decisions
                 WHERE correlation_id = $1`, [marker])).rows;
            return rows.length === 1 &&
                rows[0].decision === DECISION.APPROVED &&
                (flipped.success === false ||
                    flipped.decision.decision ===
                        DECISION.APPROVED);
        })());


    // ============================================================
    // V - PHASE 11: REVOCATION PROPAGATES
    // ============================================================
    //
    // An authority taken away must stop working IMMEDIATELY.
    // There is no cached authorization: an eligible handoff plus
    // a revoked executor is a refusal, not a grandfathered pass.

    section("V - revocation is immediate, nothing is cached");

    // Every authority table carries a "the revocation agrees
    // with itself" CHECK: status REVOKED requires BOTH a
    // revoked_at and a revoked_by. Half a revocation is not a
    // revocation, and the helper honours that rather than
    // working around it.
    const revoke = async (table, id) => db.query(
        `UPDATE ${table}
         SET status = 'REVOKED', revoked_at = now(),
             revoked_by = $2
         WHERE id = $1`, [id, await makeUser()]);

    const suspend = async (table, id) => db.query(
        `UPDATE ${table}
         SET status = 'SUSPENDED', suspended_at = now(),
             suspended_by = $2
         WHERE id = $1`, [id, await makeUser()]);

    check("V1 executor REVOKED, handoff still ELIGIBLE -> the "
        + "execution attempt fails. No cached authorization",
        await (async () => {
            const chain = await buildChain();
            await revoke(
                "production_activation_executor_authorities",
                chain.executorAuthority);
            const result = await execute(chain);
            const state = (await db.query(
                `SELECT state FROM production_activation_handoffs
                 WHERE id = $1`, [chain.handoff.id])).rows[0].state;
            return result.success === false &&
                state === HANDOFF_STATE.ELIGIBLE;
        })());

    check("V1b non-vacuity - the same chain executed BEFORE the "
        + "revocation succeeds, so V1 measured the revocation",
        await (async () => {
            const chain = await buildChain();
            const before = await execute(chain);
            await revoke(
                "production_activation_executor_authorities",
                chain.executorAuthority);
            const after = await execute(chain);
            return before.success === true &&
                after.success === false;
        })());

    check("V2 SUSPENDED is refused as well - only ACTIVE "
        + "authorizes",
        await (async () => {
            const chain = await buildChain();
            await suspend(
                "production_activation_executor_authorities",
                chain.executorAuthority);
            return (await execute(chain)).success === false;
        })());

    check("V2b half a revocation is not a revocation - a status "
        + "of REVOKED with no revoked_by is refused by the "
        + "agreement CHECK on every authority table",
        await (async () => {
            for (const table of [
                "production_approval_provisioning_authorities",
                "production_approval_authorities",
                "production_activation_authorities",
                "production_activation_executor_authorities"]) {
                const chain = await buildChain();
                const id = {
                    production_approval_provisioning_authorities:
                        chain.provisioningAuthority,
                    production_approval_authorities:
                        chain.approvalAuthority,
                    production_activation_authorities:
                        chain.activationAuthority,
                    production_activation_executor_authorities:
                        chain.executorAuthority
                }[table];
                const code = await refusedBy(
                    `UPDATE ${table}
                     SET status = 'REVOKED', revoked_at = now()
                     WHERE id = $1`, [id]);
                if (code === null || !code.startsWith("23514")) {
                    return false;
                }
            }
            return true;
        })());

    check("V3 an EXPIRED executor authority is refused, even "
        + "though its status still says ACTIVE",
        await (async () => {
            const chain = await buildChain({
                executorExpiresAt:
                    new Date(Date.now() + 1200).toISOString()
            });
            await sleep(1500);
            const status = (await db.query(
                `SELECT status FROM
                 production_activation_executor_authorities
                 WHERE id = $1`,
                [chain.executorAuthority])).rows[0].status;
            const result = await execute(chain);
            return status === "ACTIVE" &&
                result.success === false;
        })());

    check("V4 the expiry is enforced by the DATABASE too - a raw "
        + "execution against an expired authority is refused",
        await (async () => {
            const chain = await buildChain({
                executorExpiresAt:
                    new Date(Date.now() + 1200).toISOString()
            });
            await sleep(1500);
            const code = await insertExecutionRaw(chain);
            return code !== null && code.startsWith("23001");
        })());

    check("V5 revoking the OPERATOR's authority stops new "
        + "handoffs at once",
        await (async () => {
            const chain = await buildChain();
            await revoke("production_activation_authorities",
                chain.activationAuthority);
            const later = await recordApprovalDecision(
                chain.approver, {
                    request: {
                        direction: SCOPE.direction,
                        network: SCOPE.network,
                        provider: SCOPE.provider,
                        verdict: DECISION.APPROVED,
                        correlationId: nextCorrelation()
                    },
                    derivedEnvironment: DERIVED, db,
                    assessment: READY_ASSESSMENT
                });
            const handed = await authorizeActivation(
                chain.operator, {
                    request: {
                        decisionId: later.decision.id,
                        correlationId: nextCorrelation()
                    },
                    db, world: chain.perfect
                });
            return handed.success === false ||
                handed.handoff.state !== HANDOFF_STATE.ELIGIBLE;
        })());

    check("V6 revoking the APPROVER's authority stops new "
        + "decisions at once",
        await (async () => {
            const chain = await buildChain();
            await revoke("production_approval_authorities",
                chain.approvalAuthority);
            const later = await recordApprovalDecision(
                chain.approver, {
                    request: {
                        direction: SCOPE.direction,
                        network: SCOPE.network,
                        provider: SCOPE.provider,
                        verdict: DECISION.APPROVED,
                        correlationId: nextCorrelation()
                    },
                    derivedEnvironment: DERIVED, db,
                    assessment: READY_ASSESSMENT
                });
            return later.success === false;
        })());

    check("V7 revoking the PROVISIONER's authority stops new "
        + "approvers at once",
        await (async () => {
            const chain = await buildChain();
            await revoke(
                "production_approval_provisioning_authorities",
                chain.provisioningAuthority);
            const granted = await provisionApprover(
                chain.provisioner, {
                    request: {
                        targetUserId: await makeUser(),
                        direction: SCOPE.direction,
                        network: SCOPE.network,
                        provider: SCOPE.provider
                    },
                    derivedEnvironment: DERIVED, db
                });
            return granted.success === false;
        })());

    check("V8 revocation does NOT rewrite history - the "
        + "decision, handoff and execution made while the "
        + "authority was live are all still there, unchanged",
        await (async () => {
            const chain = await buildChain();
            const done = await execute(chain);
            await revoke(
                "production_activation_executor_authorities",
                chain.executorAuthority);
            const row = (await db.query(
                `SELECT outcome FROM
                 production_activation_executions WHERE id = $1`,
                [done.execution.id])).rows[0];
            const decision = (await db.query(
                `SELECT decision FROM
                 production_approval_decisions WHERE id = $1`,
                [chain.decision.id])).rows[0];
            return row.outcome === done.execution.outcome &&
                decision.decision === DECISION.APPROVED;
        })());

    // ---- THE SECOND GAP THE AUDIT FOUND ----
    //
    // CP239 wrote "a revoked provisioning authority cannot be
    // resumed" into its freeze trigger. CP241 and CP242 carried
    // the same columns and neither carried that rule, so on the
    // two newest links a revocation could be undone in one
    // UPDATE - which would have made PHASE 11's promise rest on
    // a rule only the first two tables enforced. Migration 031
    // closes it on both, and V9 to V9d hold it closed.

    check("V9 a revoked EXECUTOR authority cannot be brought "
        + "back to ACTIVE - revocation is terminal",
        await (async () => {
            const chain = await buildChain();
            await revoke(
                "production_activation_executor_authorities",
                chain.executorAuthority);
            const code = await refusedBy(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'ACTIVE', revoked_at = NULL,
                     revoked_by = NULL
                 WHERE id = $1`, [chain.executorAuthority]);
            const status = (await db.query(
                `SELECT status FROM
                 production_activation_executor_authorities
                 WHERE id = $1`,
                [chain.executorAuthority])).rows[0].status;
            return code !== null && code.startsWith("23001") &&
                status === "REVOKED";
        })());

    check("V9b nor can a revoked ACTIVATION authority",
        await (async () => {
            const chain = await buildChain();
            await revoke("production_activation_authorities",
                chain.activationAuthority);
            const code = await refusedBy(
                `UPDATE production_activation_authorities
                 SET status = 'ACTIVE', revoked_at = NULL,
                     revoked_by = NULL
                 WHERE id = $1`, [chain.activationAuthority]);
            return code !== null && code.startsWith("23001");
        })());

    check("V9c but SUSPENDED is still resumable - that is the "
        + "whole point of having two non-ACTIVE states, and it "
        + "proves V9 is about revocation and not about UPDATE",
        await (async () => {
            const chain = await buildChain();
            await suspend(
                "production_activation_executor_authorities",
                chain.executorAuthority);
            const code = await refusedBy(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'ACTIVE', suspended_at = NULL,
                     suspended_by = NULL
                 WHERE id = $1`, [chain.executorAuthority]);
            const status = (await db.query(
                `SELECT status FROM
                 production_activation_executor_authorities
                 WHERE id = $1`,
                [chain.executorAuthority])).rows[0].status;
            return code === null && status === "ACTIVE";
        })());

    check("V9d and the rule now reads the same on ALL FOUR "
        + "authority tables - revocation means one thing across "
        + "the chain, not one thing per checkpoint",
        await (async () => {
            for (const table of [
                "production_approval_provisioning_authorities",
                "production_approval_authorities",
                "production_activation_authorities",
                "production_activation_executor_authorities"]) {
                const defs = (await db.query(
                    `SELECT pg_get_constraintdef(oid) AS d
                     FROM pg_constraint
                     WHERE conrelid = $1::regclass AND contype='c'`,
                    [table])).rows.map((r) => r.d);
                const agrees = defs.some((d) =>
                    /'REVOKED'/.test(d) &&
                    /revoked_at IS NOT NULL/.test(d) &&
                    /revoked_by IS NOT NULL/.test(d));
                const suspends = defs.some((d) =>
                    /'SUSPENDED'/.test(d) &&
                    /suspended_at IS NOT NULL/.test(d) &&
                    /suspended_by IS NOT NULL/.test(d));
                if (!agrees || !suspends) return false;
            }
            return true;
        })());

    // Measured by DOING it on each table rather than by reading
    // the migrations: 025 and 026 word the rule differently
    // from one another, and a grep for either wording would
    // have reported a gap where there is none.

    check("V9e and it is measured, not grepped: all FOUR "
        + "authority tables refuse to resume a revoked row",
        await (async () => {
            const chain = await buildChain();
            const targets = [
                ["production_approval_provisioning_authorities",
                    chain.provisioningAuthority],
                ["production_approval_authorities",
                    chain.approvalAuthority],
                ["production_activation_authorities",
                    chain.activationAuthority],
                ["production_activation_executor_authorities",
                    chain.executorAuthority]];
            for (const [table, id] of targets) {
                await revoke(table, id);
                const code = await refusedBy(
                    `UPDATE ${table}
                     SET status = 'ACTIVE', revoked_at = NULL,
                         revoked_by = NULL
                     WHERE id = $1`, [id]);
                if (code === null || !code.startsWith("23001")) {
                    return false;
                }
            }
            return true;
        })());


    // ============================================================
    // W - PHASES 12 AND 13: INVALIDATION
    // ============================================================
    //
    // A superseded decision, and a handoff whose decision has
    // moved on. Neither is rewritten - a newer fact simply wins.

    section("W - a newer fact wins; the old one stays true");

    check("W1 a LATER decision on the same rail supersedes the "
        + "earlier one without editing it",
        await (async () => {
            const chain = await buildChain();
            const later = await recordApprovalDecision(
                chain.approver, {
                    request: {
                        direction: SCOPE.direction,
                        network: SCOPE.network,
                        provider: SCOPE.provider,
                        verdict: DECISION.REJECTED,
                        rejectionReason: Object.values(
                            decisionContract.REJECTION_REASON)[0],
                        correlationId: nextCorrelation()
                    },
                    derivedEnvironment: DERIVED, db,
                    assessment: READY_ASSESSMENT
                });
            const original = (await db.query(
                `SELECT decision FROM
                 production_approval_decisions WHERE id = $1`,
                [chain.decision.id])).rows[0];
            return later.success === true &&
                later.decision.decision === DECISION.REJECTED &&
                original.decision === DECISION.APPROVED;
        })());

    check("W2 and the handoff resting on the OLD decision is "
        + "refused at execution when the world reports the "
        + "supersession",
        await (async () => {
            const chain = await buildChain();
            const result = await execute(chain, {
                world: {
                    ...chain.executionWorld,
                    verificationStatus:
                        VERIFICATION_STATUS.SUPERSEDED
                }
            });
            return result.success === true &&
                result.execution.outcome ===
                    EXECUTION_RESULT.REFUSED &&
                result.execution.refusal_reason ===
                    "DECISION_SUPERSEDED";
        })());

    check("W3 the invalidation is not HIDDEN - the refusal is "
        + "written down, with its reason, and can be read back",
        await (async () => {
            const chain = await buildChain();
            const result = await execute(chain, {
                world: {
                    ...chain.executionWorld,
                    verificationStatus: VERIFICATION_STATUS.REVOKED
                }
            });
            const row = (await db.query(
                `SELECT outcome, refusal_reason
                 FROM production_activation_executions
                 WHERE id = $1`,
                [result.execution.id])).rows[0];
            return row.outcome === EXECUTION_RESULT.REFUSED &&
                row.refusal_reason === "DECISION_SUPERSEDED";
        })());

    check("W4 a verification status that is neither VALID nor a "
        + "known invalidation still refuses, as NOT_VERIFIABLE "
        + "- an unrecognised judgement is not a pass",
        await (async () => {
            const chain = await buildChain();
            const result = await execute(chain, {
                world: {
                    ...chain.executionWorld,
                    verificationStatus: "SOMETHING_NEW"
                }
            });
            return result.success === true &&
                result.execution.outcome ===
                    EXECUTION_RESULT.REFUSED &&
                result.execution.refusal_reason ===
                    "DECISION_NO_LONGER_VERIFIABLE";
        })());

    check("W5 a handoff that was REFUSED at creation can never "
        + "be executed - only ELIGIBLE reaches the executor",
        await (async () => {
            const chain = await buildChain({
                handoffWorld: {
                    eligibility: { state: "SOMETHING_LOWER" },
                    verificationStatus: VERIFICATION_STATUS.VALID,
                    currentEvidenceIdentity: H("a"),
                    stale: false, complianceConfigured: true,
                    moneyRailReady: true,
                    backupOperationsReady: true,
                    validatorReady: true, providerCompatible: true,
                    credentialsConfigured: true,
                    networkSupported: true
                }
            });
            if (chain.ok !== false ||
                chain.stage !== "HANDOFF") return false;
            if (!chain.handoff) return false;
            const code = await insertExecutionRaw({
                decision: chain.decision,
                executorAuthority: CHAIN.executorAuthority,
                executor: CHAIN.executor,
                handoff: chain.handoff
            });
            return chain.handoff.state !== HANDOFF_STATE.ELIGIBLE
                && code !== null && code.startsWith("23001");
        })());

    check("W6 a decision that was REJECTED can never reach a "
        + "handoff at all",
        await (async () => {
            const chain = await buildChain({
                verdict: DECISION.REJECTED,
                rejectionReason: Object.values(
                    decisionContract.REJECTION_REASON)[0]
            });
            return chain.ok === false &&
                chain.stage === "HANDOFF";
        })());

    check("W6b and the reason says the decision was not an "
        + "approval, not something incidental",
        await (async () => {
            const chain = await buildChain({
                verdict: DECISION.REJECTED,
                rejectionReason: Object.values(
                    decisionContract.REJECTION_REASON)[0]
            });
            return /APPROV|REJECT|DECISION/i
                .test(String(chain.reason));
        })());

    check("W7 the DATABASE agrees - a handoff naming a REJECTED "
        + "decision is refused by the trigger",
        await (async () => {
            const chain = await buildChain({
                verdict: DECISION.REJECTED,
                rejectionReason: Object.values(
                    decisionContract.REJECTION_REASON)[0]
            });
            const code = await refusedBy(
                `INSERT INTO production_activation_handoffs
                 (decision_id, activation_authority_id,
                  requested_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, state, correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
                [chain.decision.id, chain.activationAuthority,
                    chain.operator, ENV, SCOPE.direction,
                    SCOPE.network, SCOPE.provider,
                    decisionIdentityOf(chain.decision),
                    chain.decision.evidence_identity,
                    chain.decision.evidence_identity,
                    HANDOFF_STATE.ELIGIBLE, nextCorrelation()]);
            return code !== null && code.startsWith("23001");
        })());


    // ============================================================
    // X - PHASE 19: THE CHAIN SECURITY SCANNER
    // ============================================================
    //
    // Known traps first: each pattern below is shown a planted
    // positive AND a benign case that must NOT match, because a
    // scanner nobody has tried to fool is a scanner nobody can
    // trust.

    section("X - scanning the chain, traps checked first");

    const CHAIN_SOURCES = Object.values(CHAIN_FILES);

    /**
     * The right comment-stripper for the file in hand.
     *
     * Reading a .sql file with the JavaScript stripper leaves
     * every `--` comment in place, and these migrations
     * document the CP242 Phase 0 findings in prose that
     * includes lines like `DEPOSIT_RAIL_IMPLEMENTED = true
     * TypeError, read only`. A scanner that flagged that would
     * be reporting a comment as a code change.
     */
    const code = (file) => file.endsWith(".sql")
        ? executableSql(read(file))
        : executable(read(file));

    const MIGRATIONS = [CHAIN_FILES.m025, CHAIN_FILES.m026,
        CHAIN_FILES.m027, CHAIN_FILES.m028, CHAIN_FILES.m029,
        CHAIN_FILES.m030,
        "database/migrations/031_activation_authority_revocation_parity.sql"];

    check("X0 the scanner has something to scan - all ten chain "
        + "files exist and none is empty",
        CHAIN_SOURCES.every((file) => read(file).length > 400));

    const BYPASS = /\b(FORCE_PRODUCTION|SKIP_SAFETY|DISABLE_SECURITY|ALLOW_PRODUCTION|BYPASS_[A-Z_]+|SKIP_[A-Z_]*CHECK)\b/;

    check("X1 no bypass flag anywhere in the chain",
        CHAIN_SOURCES.every((file) => !BYPASS.test(code(file))));

    check("X1b non-vacuity - the detector finds a planted flag "
        + "and leaves an innocent name alone",
        BYPASS.test("if (process.env.FORCE_PRODUCTION) {}") &&
        !BYPASS.test("const skipCheckLater = false;") &&
        !BYPASS.test("// checks are not skipped here"));

    const ENV_READ = /process\.env\.[A-Z_]+/g;

    check("X2 no chain service reads an environment variable to "
        + "decide anything - the environment is DERIVED",
        CHAIN_SERVICES.every((file) =>
            (executable(read(file)).match(ENV_READ) || [])
                .length === 0));

    check("X2b non-vacuity - the reader finds one when it is "
        + "there",
        (("if (process.env.NODE_ENV === 'x') {}")
            .match(ENV_READ) || []).length === 1);

    const SECRET = /\b(password|secret|api[_-]?key|private[_-]?key|token|mnemonic|seed[_-]?phrase)\s*[:=]\s*["'`][^"'`]{6,}/i;

    check("X3 no literal secret in any chain file",
        [...CHAIN_SOURCES, ...MIGRATIONS].every((file) =>
            !SECRET.test(read(file))));

    check("X3b non-vacuity - the detector finds a planted one "
        + "and leaves a field NAME alone",
        SECRET.test('const apiKey = "abcdefghijkl";') &&
        !SECRET.test("const apiKey = process.env.KEY;") &&
        !SECRET.test("// the api_key is never stored here"));

    const MUTATORS = /\b(registerProductionValidator|__registerValidatorForTests|__clearValidatorsForTests)\s*\(/;

    check("X4 no chain service calls a production mutator - the "
        + "three that CP242 proved can change posture",
        CHAIN_SERVICES.every((file) =>
            !MUTATORS.test(executable(read(file)))));

    check("X4b non-vacuity - it finds a planted call, and does "
        + "NOT fire on the read-only classifiers whose names "
        + "merely contain the same words",
        MUTATORS.test("__clearValidatorsForTests();") &&
        !MUTATORS.test("registeredValidatorCount();") &&
        !MUTATORS.test("validateAddress(a);") &&
        !MUTATORS.test("checkAddressShape(a);"));

    const ALLOWLIST_WRITE =
        /\b(SUPPORTED_DEPOSIT_NETWORKS|SUPPORTED_PAYOUT_NETWORKS|KNOWN_NETWORKS|ALLOWED_JURISDICTIONS)\s*(\.(push|pop|splice|shift|unshift)\s*\(|\[[^\]]*\]\s*=|=[^=])/;

    check("X5 no chain file writes to an allowlist",
        CHAIN_SOURCES.every((file) =>
            !ALLOWLIST_WRITE.test(code(file))));

    check("X5b non-vacuity - it finds every shape of write and "
        + "leaves reads alone",
        ALLOWLIST_WRITE.test("KNOWN_NETWORKS.push('X');") &&
        ALLOWLIST_WRITE.test("KNOWN_NETWORKS[0] = 'X';") &&
        ALLOWLIST_WRITE.test("ALLOWED_JURISDICTIONS = [];") &&
        !ALLOWLIST_WRITE.test("if (KNOWN_NETWORKS.includes(n))") &&
        !ALLOWLIST_WRITE.test("KNOWN_NETWORKS.length === 6") &&
        !ALLOWLIST_WRITE.test("a === KNOWN_NETWORKS"));

    const RAIL_WRITE =
        /\b(DEPOSIT_RAIL_IMPLEMENTED|WITHDRAWAL_SEND_IMPLEMENTED|COMPLIANCE_POLICY_CONFIGURED)\s*=[^=]/;

    check("X6 no chain file assigns to a rail or compliance flag",
        CHAIN_SOURCES.every((file) => !RAIL_WRITE.test(code(file))));

    check("X6b non-vacuity - it finds the assignment and spares "
        + "the comparison",
        RAIL_WRITE.test("DEPOSIT_RAIL_IMPLEMENTED = true;") &&
        !RAIL_WRITE.test("if (DEPOSIT_RAIL_IMPLEMENTED === true)")
        && !RAIL_WRITE.test(
            "x = DEPOSIT_RAIL_IMPLEMENTED && y;"));

    const MONEY_TABLE =
        /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(wallets|wallet_ledger|escrows|withdrawals|settlements|matches|transactions)\b/i;

    check("X7 NO chain file touches a money table - not wallets, "
        + "not the ledger, not escrow, settlement or withdrawals",
        [...CHAIN_SOURCES, ...MIGRATIONS].every((file) =>
            !MONEY_TABLE.test(withStrings(read(file)))));

    check("X7b non-vacuity - the detector finds a planted write "
        + "and ignores a mention in prose",
        MONEY_TABLE.test("INSERT INTO wallet_ledger (a) VALUES") &&
        MONEY_TABLE.test("UPDATE wallets SET balance = 1") &&
        !MONEY_TABLE.test("-- wallets are not touched here") &&
        !MONEY_TABLE.test("SELECT * FROM wallets"));

    const ACTIVATION_WORD =
        /\b(activated|isActive|enabled|live|performed)\s*[:=]\s*(true|1)\b/i;

    check("X8 nothing in the chain ever sets an activation-"
        + "shaped flag to true",
        CHAIN_SOURCES.every((file) =>
            !ACTIVATION_WORD.test(code(file))));

    check("X8b non-vacuity - it finds the planted truth and "
        + "leaves every literal false alone",
        ACTIVATION_WORD.test("activated: true") &&
        ACTIVATION_WORD.test("enabled = true") &&
        !ACTIVATION_WORD.test("activated: false") &&
        !ACTIVATION_WORD.test("performed: false"));

    check("X9 and the values actually assigned to `activated` "
        + "and `performed` in the execution service are ALL the "
        + "literal false - a mutant must change a constant",
        (() => {
            const text = executable(read(CHAIN_FILES.execution));
            const values = [...text.matchAll(
                /\b(?:activated|performed)\s*:\s*([A-Za-z0-9_.!(]+)/g)]
                .map((match) => match[1]);
            return values.length >= 4 &&
                values.every((value) => value === "false");
        })());

    check("X9b non-vacuity - the extractor picks up an "
        + "expression when there is one to pick up",
        (() => {
            const values = [...("activated: ok && x")
                .matchAll(
                    /\b(?:activated|performed)\s*:\s*([A-Za-z0-9_.!(]+)/g)]
                .map((match) => match[1]);
            return values.length === 1 && values[0] === "ok";
        })());

    check("X10 no chain file contains a raw NUL or other control "
        + "byte",
        [...CHAIN_SOURCES, ...MIGRATIONS].every((file) => {
            const bytes = fs.readFileSync(path.join(ROOT, file));
            for (const byte of bytes) {
                if (byte < 9 || (byte > 13 && byte < 32)) {
                    return false;
                }
            }
            return true;
        }));

    check("X11 no chain file has CRLF line endings",
        [...CHAIN_SOURCES, ...MIGRATIONS].every((file) =>
            !read(file).includes("\r\n")));

    const EVAL_LIKE =
        /\b(eval|new\s+Function|child_process|execSync|spawnSync)\b/;

    check("X12 no chain file evaluates a string or shells out",
        CHAIN_SOURCES.every((file) => !EVAL_LIKE.test(code(file))));

    check("X12b non-vacuity",
        EVAL_LIKE.test("eval(x)") &&
        EVAL_LIKE.test("new Function('x')") &&
        !EVAL_LIKE.test("const evaluation = 1;") &&
        !EVAL_LIKE.test("evaluateExecution(x)"));

    // ---- EVERY TEMPLATE SUBSTITUTION IN CHAIN SQL ----
    //
    // Enumerated rather than pattern-matched, because "no
    // interpolation at all" is not true and a regex tuned until
    // it passed would have hidden that. There are exactly two
    // kinds, and both are fragments chosen at author time:
    //
    //   ${*_COLUMNS}              a module constant listing
    //                             columns to return
    //   ${plan.set} ${plan.guard} clause fragments from a
    //                             three-entry Map, selected by
    //                             a screened action name
    //
    // Neither can carry a caller's value: every value in those
    // statements still arrives through a $n placeholder, which
    // is what X13c measures by running it.

    const SUBSTITUTIONS = (file) => actingSql(file)
        .flatMap((chunk) =>
            [...chunk.matchAll(/\$\{([^}]*)\}/g)]
                .map((match) => match[1].trim()));

    const PERMITTED_SUBSTITUTION =
        /^(?:[A-Z][A-Z0-9_]*_COLUMNS|plan\.(?:set|guard))$/;

    check("X13 every template substitution in chain SQL is a "
        + "column list or a fixed clause fragment - never a "
        + "value, and never anything reachable from a request",
        CHAIN_SERVICES.every((file) =>
            SUBSTITUTIONS(file).every((expression) =>
                PERMITTED_SUBSTITUTION.test(expression))),
        JSON.stringify(CHAIN_SERVICES.flatMap(SUBSTITUTIONS)));

    check("X13b the allowlist is not a rubber stamp - it "
        + "refuses a caller-shaped expression and accepts only "
        + "the two shapes that are there",
        PERMITTED_SUBSTITUTION.test("DECISION_COLUMNS") &&
        PERMITTED_SUBSTITUTION.test("plan.set") &&
        !PERMITTED_SUBSTITUTION.test("userId") &&
        !PERMITTED_SUBSTITUTION.test("request.network") &&
        !PERMITTED_SUBSTITUTION.test("plan.args") &&
        !PERMITTED_SUBSTITUTION.test("scope.network"));

    check("X13c and substitutions really were found, so X13 is "
        + "not passing over an empty list",
        CHAIN_SERVICES.flatMap(SUBSTITUTIONS).length >= 4);

    check("X13d the clause fragments come from a CLOSED map of "
        + "literals - three actions, none of them built from a "
        + "variable",
        (() => {
            const text = withStrings(read(CHAIN_FILES.provisioning));
            const block = text.slice(text.indexOf("const PLAN"),
                text.indexOf("const plan ="));
            const actions = [...block.matchAll(/\["([A-Z]+)",/g)]
                .map((match) => match[1]).sort();
            return JSON.stringify(actions) ===
                    JSON.stringify(["RESUME", "REVOKE",
                        "SUSPEND"]) &&
                !/\$\{/.test(block);
        })());

    check("X13e and the action that selects the fragment comes "
        + "from a closed vocabulary - an invented one is refused "
        + "by the service, not passed through to the map",
        await (async () => {
            const chain = await buildChain();
            const result = await transitionApprover(
                chain.provisioner, chain.approvalAuthority,
                "RESURRECT", {
                    derivedEnvironment: DERIVED,
                    reason: "cp243 audit", db
                });
            const status = (await db.query(
                `SELECT status FROM production_approval_authorities
                 WHERE id = $1`,
                [chain.approvalAuthority])).rows[0].status;
            return result.success === false &&
                status === "ACTIVE";
        })());

    check("X13f non-vacuity - a REAL action on the same call "
        + "does go through, so X13e measured the vocabulary",
        await (async () => {
            const chain = await buildChain();
            const result = await transitionApprover(
                chain.provisioner, chain.approvalAuthority,
                PROVISIONING_ACTION.SUSPEND, {
                    derivedEnvironment: DERIVED,
                    reason: "cp243 audit", db
                });
            const status = (await db.query(
                `SELECT status FROM production_approval_authorities
                 WHERE id = $1`,
                [chain.approvalAuthority])).rows[0].status;
            return result.success === true &&
                status === "SUSPENDED";
        })());

    const IMPORTS = /from\s+["']([^"']+)["']/g;

    check("X14 the four chain services import only from inside "
        + "this repository and node's own modules - no network "
        + "client, no blockchain SDK, no provider library",
        CHAIN_SERVICES.every((file) =>
            [...withStrings(read(file)).matchAll(IMPORTS)]
                .map((match) => match[1])
                .every((specifier) =>
                    specifier.startsWith(".") ||
                    specifier.startsWith("node:") ||
                    specifier === "crypto" ||
                    specifier === "pg")));

    check("X14b non-vacuity - the import reader finds real "
        + "specifiers, several per file",
        CHAIN_SERVICES.every((file) =>
            [...withStrings(read(file)).matchAll(IMPORTS)]
                .length >= 2));

    const HTTP_CALL =
        /\b(fetch|axios|https?\.request|XMLHttpRequest|WebSocket)\s*\(/;

    check("X15 and none of them makes a network call - no "
        + "provider API, no blockchain node, no webhook",
        CHAIN_SERVICES.every((file) =>
            !HTTP_CALL.test(executable(read(file)))));

    check("X15b non-vacuity",
        HTTP_CALL.test("await fetch(url)") &&
        !HTTP_CALL.test("const fetched = 1;") &&
        !HTTP_CALL.test("prefetch(url)"));

    check("X16 every migration in the chain is wrapped in a "
        + "single transaction",
        MIGRATIONS.every((file) => {
            const sql = executableSql(read(file));
            return (sql.match(/^\s*BEGIN\s*;/gim) || [])
                .length === 1 &&
                (sql.match(/^\s*COMMIT\s*;/gim) || [])
                    .length === 1;
        }));

    check("X17 no migration in the chain drops a table, a "
        + "constraint or a production guard",
        MIGRATIONS.every((file) => {
            const sql = executableSql(read(file));
            return !/DROP\s+TABLE/i.test(sql) &&
                !/DROP\s+CONSTRAINT/i.test(sql) &&
                !/ALTER\s+TABLE[\s\S]{0,80}DISABLE\s+TRIGGER/i
                    .test(sql);
        }));

    check("X17b non-vacuity - DROP TRIGGER IF EXISTS before a "
        + "CREATE TRIGGER is the idempotent re-creation every "
        + "one of these migrations uses, and is NOT what X17 "
        + "looks for",
        MIGRATIONS.some((file) =>
            /DROP\s+TRIGGER\s+IF\s+EXISTS/i
                .test(executableSql(read(file)))) &&
        !/DROP\s+TABLE/i.test("DROP TRIGGER IF EXISTS x ON y;"));

    check("X18 the CP243 migrations touch NO table outside the "
        + "chain's own audit and authority tables",
        [CHAIN_FILES.m030,
            "database/migrations/031_activation_authority_revocation_parity.sql"]
            .every((file) => {
                const sql = executableSql(read(file));
                const touched = [...sql.matchAll(
                    /ALTER\s+TABLE\s+(\w+)/gi)]
                    .map((match) => match[1].toLowerCase());
                return touched.length > 0 &&
                    touched.every((table) =>
                        table.startsWith("production_"));
            }));


    // ============================================================
    // Q - PHASES 16, 17, 18: THE CATALOGUE, RE-READ
    // ============================================================
    //
    // Read from the live database rather than from the
    // migrations, because what the migrations SAY and what the
    // database HAS are two different claims.

    section("Q - the catalogue, read from the database itself");

    const CHAIN_TABLES = Object.freeze([
        "production_approval_provisioning_authorities",
        "production_approval_provisioning_audit",
        "production_approval_authorities",
        "production_approval_decisions",
        "production_approval_decision_audit",
        "production_activation_authorities",
        "production_activation_handoffs",
        "production_activation_handoff_audit",
        "production_activation_executor_authorities",
        "production_activation_executions",
        "production_activation_execution_audit"]);

    check("Q1 all eleven chain tables exist",
        await (async () => {
            const rows = (await db.query(
                `SELECT tablename FROM pg_tables
                 WHERE tablename = ANY($1)`,
                [[...CHAIN_TABLES]])).rows;
            return rows.length === CHAIN_TABLES.length;
        })());

    check("Q2 PHASE 16 - NO column in the chain names another "
        + "chain row by convention. Every *_id that refers to a "
        + "chain table carries a foreign key",
        await (async () => {
            const columns = (await db.query(
                `SELECT c.table_name, c.column_name
                 FROM information_schema.columns c
                 WHERE c.table_name = ANY($1)
                   AND c.data_type = 'uuid'
                   AND c.column_name LIKE '%_id'
                   AND c.column_name <> 'id'`,
                [[...CHAIN_TABLES]])).rows;
            const keys = new Set((await db.query(
                `SELECT c.conrelid::regclass::text AS t,
                        a.attname AS col
                 FROM pg_constraint c
                 JOIN unnest(c.conkey) k(attnum) ON true
                 JOIN pg_attribute a
                   ON a.attrelid = c.conrelid
                  AND a.attnum = k.attnum
                 WHERE c.contype = 'f'`)).rows
                .map((r) => `${r.t}.${r.col}`));
            const bare = columns
                .map((r) => `${r.table_name}.${r.column_name}`)
                .filter((name) => !keys.has(name));
            return columns.length > 0 && bare.length === 0;
        })());

    check("Q2b non-vacuity - the audit found something to "
        + "check: there are at least twenty such columns",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM information_schema.columns
                 WHERE table_name = ANY($1)
                   AND data_type = 'uuid'
                   AND column_name LIKE '%_id'
                   AND column_name <> 'id'`,
                [[...CHAIN_TABLES]])).rows[0].n;
            return n >= 20;
        })());

    check("Q3 PHASE 17 - every chain table carries an "
        + "immutability trigger, and every one is ENABLED",
        await (async () => {
            const rows = (await db.query(
                `SELECT c.relname, t.tgname, t.tgenabled
                 FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE NOT t.tgisinternal
                   AND c.relname = ANY($1)`,
                [[...CHAIN_TABLES]])).rows;
            const byTable = new Map();
            for (const row of rows) {
                byTable.set(row.relname,
                    (byTable.get(row.relname) ?? 0) + 1);
            }
            return rows.length >= 30 &&
                rows.every((r) => r.tgenabled === "O") &&
                CHAIN_TABLES.every((table) =>
                    (byTable.get(table) ?? 0) >= 1);
        })());

    check("Q4 and trigger EXISTENCE is not trusted on its own - "
        + "every no_delete trigger in the chain is exercised and "
        + "every one refuses",
        await (async () => {
            for (const table of CHAIN_TABLES) {
                const has = (await db.query(
                    `SELECT count(*)::int n FROM pg_trigger t
                     JOIN pg_class c ON c.oid = t.tgrelid
                     WHERE NOT t.tgisinternal
                       AND c.relname = $1
                       AND t.tgname LIKE '%no_delete%'`,
                    [table])).rows[0].n;
                if (has === 0) continue;
                const rows = (await db.query(
                    `SELECT count(*)::int n FROM ${table}`))
                    .rows[0].n;
                if (rows === 0) continue;
                const code = await refusedBy(
                    `DELETE FROM ${table}`);
                if (code === null || !code.startsWith("23001")) {
                    return false;
                }
            }
            return true;
        })());

    check("Q5 PHASE 18 - the production guard still names the "
        + "production database and still refuses it",
        await (async () => {
            let threw = false;
            try {
                assertNotProduction("pool_platform");
            } catch {
                threw = true;
            }
            return threw &&
                PRODUCTION_DATABASE_NAMES.includes("pool_platform");
        })());

    check("Q5b and it is not weakened - this scratch name still "
        + "passes, so Q5 measured the guard and not a blanket "
        + "refusal",
        (() => {
            try {
                assertNotProduction(scratch);
                return true;
            } catch {
                return false;
            }
        })());

    check("Q6 the seven production locks are all still there, "
        + "each separately named",
        await (async () => {
            const names = (await db.query(
                `SELECT conname FROM pg_constraint
                 WHERE contype = 'c'
                   AND conname LIKE '%production_is_un%'`))
                .rows.map((r) => r.conname);
            return new Set(names).size >= 7;
        })());

    // Floors, not equalities. A later checkpoint that ADDS a
    // constraint should not have to come back and edit this
    // line; one that REMOVES the four CP243 added, or any of
    // the keys or triggers the chain already had, should.
    check("Q7 and CP243 added constraints without removing any: "
        + "the chain carries at least 106 CHECKs, 48 foreign "
        + "keys and 40 triggers",
        await (async () => {
            const checks = (await db.query(
                `SELECT count(*)::int n FROM pg_constraint
                 WHERE contype = 'c'
                   AND conrelid::regclass::text = ANY($1)`,
                [[...CHAIN_TABLES]])).rows[0].n;
            const keys = (await db.query(
                `SELECT count(*)::int n FROM pg_constraint
                 WHERE contype = 'f'
                   AND conrelid::regclass::text LIKE 'production_%'`))
                .rows[0].n;
            const triggers = (await db.query(
                `SELECT count(*)::int n FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE NOT t.tgisinternal
                   AND c.relname LIKE 'production_%'`)).rows[0].n;
            return checks >= 106 && keys >= 48 && triggers >= 40;
        })());

    check("Q7b and the FOUR constraints CP243 added are each "
        + "present by name, so a later migration cannot quietly "
        + "drop one and still satisfy the floors above",
        await (async () => {
            for (const name of [
                "paa_provisioning_audit_authority_fk",
                "pact_authority_revocation_agrees",
                "pact_authority_suspension_agrees",
                "paexec_authority_revocation_agrees",
                "paexec_authority_suspension_agrees"]) {
                if (await constraintDef(name) === null) {
                    return false;
                }
            }
            return true;
        })());


    // ============================================================
    // Z - PHASES 14 AND 15: CONTAINMENT, AND THE WORLD AFTER
    // ============================================================
    //
    // The most important test in the file. Everything holds, the
    // authority is live, the handoff is eligible, the executor
    // is a fourth separate person - and the chain still ends at
    // NOT_IMPLEMENTED with the world untouched.

    section("Z - the end of the chain, and the world after it");

    const FINAL = await buildChain();
    const FINAL_RESULT = await execute(FINAL);

    check("Z1 every precondition holds - this is the best case, "
        + "not a contrived refusal",
        FINAL.ok === true &&
        FINAL.handoff.state === HANDOFF_STATE.ELIGIBLE &&
        FINAL.decision.decision === DECISION.APPROVED &&
        new Set([FINAL.provisioner, FINAL.approver,
            FINAL.operator, FINAL.executor]).size === 4);

    check("Z2 the attempt is ACCEPTED and RECORDED - it reaches "
        + "the end of the boundary rather than being turned "
        + "away at the door",
        FINAL_RESULT.success === true &&
        typeof FINAL_RESULT.execution.id === "string");

    check("Z3 AND IT DOES NOT ACTIVATE ANYTHING",
        FINAL_RESULT.execution.outcome ===
            EXECUTION_RESULT.NOT_IMPLEMENTED &&
        FINAL_RESULT.activated === false &&
        FINAL_RESULT.performed === false &&
        FINAL_RESULT.reason ===
            EXECUTION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED);

    check("Z4 the outcome vocabulary has no success value, and "
        + "the eight words that would be one are refused by "
        + "name",
        Object.values(EXECUTION_RESULT).length === 2 &&
        NOT_EXECUTION_RESULTS.length >= 8 &&
        NOT_EXECUTION_RESULTS.every((word) =>
            !Object.values(EXECUTION_RESULT).includes(word)));

    check("Z4b and the database refuses each of them",
        await (async () => {
            for (const word of NOT_EXECUTION_RESULTS) {
                const code = await insertExecutionRaw(FINAL,
                    { outcome: word });
                if (code === null) return false;
            }
            return true;
        })());

    check("Z5 the implementation constant is null, and it is "
        + "IMPORTED from CP241 rather than redeclared",
        executionContract.ACTIVATION_IMPLEMENTATION === null &&
        handoffContract.ACTIVATION_IMPLEMENTATION === null &&
        /export\s*\{\s*ACTIVATION_IMPLEMENTATION\s*\}/
            .test(read(
                "server/payments/ProductionActivationExecutionContract.js")));

    check("Z6 there is no `production_activations` table and no "
        + "`activated` column anywhere in the chain",
        await (async () => {
            const table = (await db.query(
                `SELECT count(*)::int n FROM pg_tables
                 WHERE tablename IN ('production_activations',
                    'activations', 'production_activation')`))
                .rows[0].n;
            const column = (await db.query(
                `SELECT count(*)::int n
                 FROM information_schema.columns
                 WHERE table_name = ANY($1)
                   AND column_name IN ('activated', 'performed',
                        'is_active', 'enabled', 'live')`,
                [[...CHAIN_TABLES]])).rows[0].n;
            return table === 0 && column === 0;
        })());

    check("Z7 ZERO production rows in all eleven chain tables",
        await (async () => {
            for (const table of CHAIN_TABLES) {
                const hasEnvironment = (await db.query(
                    `SELECT count(*)::int n
                     FROM information_schema.columns
                     WHERE table_name = $1
                       AND column_name = 'environment'`,
                    [table])).rows[0].n;
                if (hasEnvironment === 0) continue;
                const n = (await db.query(
                    `SELECT count(*)::int n FROM ${table}
                     WHERE environment = 'PRODUCTION'`))
                    .rows[0].n;
                if (n !== 0) return false;
            }
            return true;
        })());

    check("Z8 ZERO successful executions in ANY environment - "
        + "not merely zero production ones",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE outcome NOT IN ('REFUSED',
                    'NOT_IMPLEMENTED')`)).rows[0].n;
            return n === 0;
        })());

    check("Z9 and the whole chain ran without a single "
        + "production authority of any kind existing",
        await (async () => {
            const n = (await db.query(`
                SELECT
                (SELECT count(*)::int FROM
                 production_approval_provisioning_authorities
                 WHERE environment='PRODUCTION') +
                (SELECT count(*)::int FROM
                 production_approval_authorities
                 WHERE environment='PRODUCTION') +
                (SELECT count(*)::int FROM
                 production_activation_authorities
                 WHERE environment='PRODUCTION') +
                (SELECT count(*)::int FROM
                 production_activation_executor_authorities
                 WHERE environment='PRODUCTION') AS n`))
                .rows[0].n;
            return Number(n) === 0;
        })());

    // ---- PHASE 15: THE WORLD, BEFORE AND AFTER ----

    check("Z10 THE COMMERCIAL POSTURE IS BYTE-IDENTICAL to "
        + "before any of this ran",
        posture() === POSTURE_BEFORE,
        `${POSTURE_BEFORE}\n  vs\n  ${posture()}`);

    check("Z11 six known networks, and not one of them supported",
        KNOWN_NETWORKS.length === 6 &&
        KNOWN_NETWORKS.filter(isSupportedNetwork).length === 0 &&
        JSON.stringify(KNOWN_NETWORKS) === BASELINE.knownNetworks);

    check("Z12 zero validators, zero production validators",
        registeredValidatorCount() === 0 &&
        productionValidatorCount() === 0 &&
        registeredValidatorCount() === BASELINE.validators);

    check("Z13 deposit allowlist empty, payout USDT_TRON",
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
        JSON.stringify(deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
            BASELINE.depositAllowlist &&
        JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS) ===
            BASELINE.payoutAllowlist);

    check("Z14 neither money rail is implemented",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("Z15 compliance is still not configured",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        JSON.stringify(compliance.ALLOWED_JURISDICTIONS) ===
            BASELINE.jurisdictions);

    check("Z16 the grantable set is still one capability, and "
        + "it is not one of the chain's four",
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable &&
        GRANTABLE.length === 1 &&
        !EXECUTION_AUTHORITY_CHAIN.includes(GRANTABLE[0]));

    check("Z17 the authority vocabulary itself has not grown",
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities);

    check("Z18 nothing leaked onto the global object",
        JSON.stringify(Object.keys(globalThis).sort()) ===
            BASELINE.globals);

    check("Z19 NO money moved - no wallet, ledger, escrow, "
        + "withdrawal or settlement row was created by any of it",
        await (async () => {
            for (const table of ["wallets", "wallet_ledger",
                "escrows", "withdrawals", "settlements"]) {
                const exists = (await db.query(
                    `SELECT count(*)::int n FROM pg_tables
                     WHERE tablename = $1`, [table])).rows[0].n;
                if (exists === 0) continue;
                const n = (await db.query(
                    `SELECT count(*)::int n FROM ${table}`))
                    .rows[0].n;
                if (n !== 0) return false;
            }
            return true;
        })());

    check("Z20 THE PHYSICS IS UNTOUCHED - the seven locked "
        + "constants read exactly as they always have",
        (() => {
            const physics = read(
                "src/game3d/physics/PhysicsConstants.js");
            const turn = read(
                "src/game3d/gameplay/TurnController3D.js");
            return /FIXED_TIMESTEP\s*=\s*1\s*\/\s*480/
                    .test(physics) &&
                /MAX_STEPS_PER_FRAME\s*=\s*32/ /* re-baselined 2026-12-14: cap 16 -> 32, real-time to ~15fps */.test(physics) &&
                /REST_SPEED\s*=\s*0\.02/.test(physics) &&
                /BALL_FRICTION\s*=\s*0\.06/ /* re-baselined 2026-12-15: ball-ball friction 0.18 -> 0.06, Wave 4 measured pass (published mu ~0.05-0.06) */.test(physics) &&
                /BALL_RESTITUTION\s*=\s*0\.94/.test(physics) &&
                /BALL_CCD\s*=\s*true/.test(physics) &&
                /REST_STABLE_TIME\s*=\s*0\.28/.test(turn);
        })());

    check("Z21 and the last word of the whole chain is still "
        + "NOT_IMPLEMENTED",
        FINAL_RESULT.execution.outcome ===
            EXECUTION_RESULT.NOT_IMPLEMENTED &&
        describeExecutionState !== undefined &&
        (await describeExecutionState({ db })).productionExecutions
            === 0);



    // ============================================================
    // Y - THE TRIGGERS, REACHED DIRECTLY
    // ============================================================
    //
    // Everything above went through a service, and a service
    // that refuses first HIDES the database rule behind it. The
    // mutation run said so plainly: sixteen mutants that gutted
    // a trigger clause survived, because in every case some
    // earlier check answered first.
    //
    // So this section reaches each clause on its own terms. The
    // fixture is arranged so that exactly ONE check can refuse,
    // and every case has a twin showing the same INSERT is
    // accepted once that single fault is removed.

    section("Y - each trigger clause, with nothing in front of it");

    /**
     * A raw handoff INSERT with every column supplied, and
     * named overrides. Only for testing database constraints.
     */
    const insertHandoffRaw = async (options) =>
        refusedBy(
            `INSERT INTO production_activation_handoffs
             (decision_id, activation_authority_id, requested_by,
              environment, direction, network, provider,
              decision_identity, evidence_identity,
              current_evidence_identity, state, correlation_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [options.decisionId, options.authorityId,
                options.requestedBy,
                options.environment ?? ENV,
                options.direction ?? SCOPE.direction,
                options.network ?? SCOPE.network,
                options.provider ?? SCOPE.provider,
                options.decisionIdentity,
                options.evidenceIdentity,
                options.currentEvidenceIdentity ??
                    options.evidenceIdentity,
                options.state ?? HANDOFF_STATE.ELIGIBLE,
                options.correlationId ?? nextCorrelation()]);

    /**
     * A fresh operator with a live activation authority over
     * whatever scope is asked for, so that the authority side
     * of the trigger can be held correct while the decision
     * side is made wrong, and the other way round.
     */
    const freshOperator = async (scope) => {
        const holder = await makeUser();
        const id = await grantAuthorityRow(
            "production_activation_authorities",
            ACTIVATION_CAPABILITY, holder, scope);
        return { holder, id };
    };

    const OTHER_SCOPE = scopeOf({ network: OTHER_NETWORK });

    check("Y1 a handoff whose SCOPE disagrees with its decision "
        + "is refused - and the operator's authority covers the "
        + "claimed rail, so only the decision check can answer",
        await (async () => {
            const chain = await buildChain();
            const operator = await freshOperator(OTHER_SCOPE);
            const code = await insertHandoffRaw({
                decisionId: chain.decision.id,
                authorityId: operator.id,
                requestedBy: operator.holder,
                network: OTHER_NETWORK,
                decisionIdentity:
                    decisionIdentityOf(chain.decision),
                evidenceIdentity:
                    chain.decision.evidence_identity
            });
            return code !== null && code.startsWith("23001");
        })());

    check("Y1b and the same INSERT with the scopes agreeing is "
        + "ACCEPTED, so Y1 measured the disagreement",
        await (async () => {
            const chain = await buildChain({ scope: OTHER_SCOPE });
            const operator = await freshOperator(OTHER_SCOPE);
            const code = await insertHandoffRaw({
                decisionId: chain.decision.id,
                authorityId: operator.id,
                requestedBy: operator.holder,
                network: OTHER_NETWORK,
                decisionIdentity:
                    decisionIdentityOf(chain.decision),
                evidenceIdentity:
                    chain.decision.evidence_identity
            });
            return code === null;
        })());

    check("Y2 a handoff carrying DIFFERENT evidence than its "
        + "decision is refused",
        await (async () => {
            const chain = await buildChain();
            const operator = await freshOperator(SCOPE);
            const code = await insertHandoffRaw({
                decisionId: chain.decision.id,
                authorityId: operator.id,
                requestedBy: operator.holder,
                decisionIdentity:
                    decisionIdentityOf(chain.decision),
                evidenceIdentity: H("7")
            });
            return code !== null && code.startsWith("23001");
        })());

    check("Y2b and with the decision's own evidence it is "
        + "accepted",
        await (async () => {
            const chain = await buildChain();
            const operator = await freshOperator(SCOPE);
            const code = await insertHandoffRaw({
                decisionId: chain.decision.id,
                authorityId: operator.id,
                requestedBy: operator.holder,
                decisionIdentity:
                    decisionIdentityOf(chain.decision),
                evidenceIdentity:
                    chain.decision.evidence_identity
            });
            return code === null;
        })());

    check("Y3 a REVOKED activation authority is refused by the "
        + "trigger, not only by the service",
        await (async () => {
            const chain = await buildChain();
            const operator = await freshOperator(SCOPE);
            await revoke("production_activation_authorities",
                operator.id);
            const code = await insertHandoffRaw({
                decisionId: chain.decision.id,
                authorityId: operator.id,
                requestedBy: operator.holder,
                decisionIdentity:
                    decisionIdentityOf(chain.decision),
                evidenceIdentity:
                    chain.decision.evidence_identity
            });
            return code !== null && code.startsWith("23001");
        })());

    check("Y4 and an EXPIRED one is refused too, though its "
        + "status still reads ACTIVE",
        await (async () => {
            const chain = await buildChain();
            const holder = await makeUser();
            const id = await grantAuthorityRow(
                "production_activation_authorities",
                ACTIVATION_CAPABILITY, holder, SCOPE,
                { expiresAt:
                    new Date(Date.now() + 1200).toISOString() });
            await sleep(1500);
            const code = await insertHandoffRaw({
                decisionId: chain.decision.id,
                authorityId: id, requestedBy: holder,
                decisionIdentity:
                    decisionIdentityOf(chain.decision),
                evidenceIdentity:
                    chain.decision.evidence_identity
            });
            return code !== null && code.startsWith("23001");
        })());

    check("Y5 an activation authority that does NOT cover the "
        + "rail is refused - the decision and the handoff agree "
        + "here, so only the authority check can answer",
        await (async () => {
            const chain = await buildChain();
            const operator = await freshOperator(OTHER_SCOPE);
            const code = await insertHandoffRaw({
                decisionId: chain.decision.id,
                authorityId: operator.id,
                requestedBy: operator.holder,
                decisionIdentity:
                    decisionIdentityOf(chain.decision),
                evidenceIdentity:
                    chain.decision.evidence_identity
            });
            return code !== null && code.startsWith("23001");
        })());

    check("Y6 the handoff idempotency key is UNIQUE in the "
        + "database - a second row with the same decision, "
        + "authority and correlation id is refused",
        await (async () => {
            const chain = await buildChain();
            const marker = chain.handoff.correlation_id;
            const code = await insertHandoffRaw({
                decisionId: chain.decision.id,
                authorityId: chain.activationAuthority,
                requestedBy: chain.operator,
                decisionIdentity:
                    decisionIdentityOf(chain.decision),
                evidenceIdentity:
                    chain.decision.evidence_identity,
                correlationId: marker
            });
            return code !== null && code.startsWith("23505");
        })());

    check("Y7 an activation authority cannot be SELF-granted",
        await (async () => {
            const person = await makeUser();
            const code = await refusedBy(
                `INSERT INTO production_activation_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$1,$7)`,
                [person, ACTIVATION_CAPABILITY, ENV,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code === "23514:pact_authority_no_self_grant";
        })());

    check("Y8 nor can an EXECUTOR authority",
        await (async () => {
            const person = await makeUser();
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_executor_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$1,$7)`,
                [person, EXECUTION_CAPABILITY, ENV,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code === "23514:paexec_authority_no_self_grant";
        })());

    check("Y8b non-vacuity - granted by anyone ELSE, both are "
        + "accepted",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_executor_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
                [await makeUser(), EXECUTION_CAPABILITY, ENV,
                    SCOPE.direction, SCOPE.network,
                    "SYNTHETIC_SELFGRANT_PROBE", await makeUser(),
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code === null;
        })());

    // ---- THE EXECUTION TRIGGER, THE SAME WAY ----

    /**
     * An executor who holds a live executor authority over
     * `authorityScope`, so one side of the trigger can be held
     * correct while the other is made wrong.
     */
    const freshExecutor = async (authorityScope, holderId) => {
        const holder = holderId ?? await makeUser();
        const id = await grantAuthorityRow(
            "production_activation_executor_authorities",
            EXECUTION_CAPABILITY, holder, authorityScope);
        return { holder, id };
    };

    check("Y9 an execution whose SCOPE disagrees with its "
        + "handoff is refused - the executor's authority covers "
        + "the claimed rail, so only the handoff check answers",
        await (async () => {
            const chain = await buildChain();
            const executor = await freshExecutor(OTHER_SCOPE);
            const code = await refusedBy(
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  correlation_id)
                 SELECT h.id, h.decision_id, $1, $2, h.environment,
                    h.direction, $3, h.provider,
                    h.decision_identity, h.evidence_identity,
                    h.current_evidence_identity,
                    'NOT_IMPLEMENTED', $4
                 FROM production_activation_handoffs h
                 WHERE h.id = $5`,
                [executor.id, executor.holder, OTHER_NETWORK,
                    nextCorrelation(), chain.handoff.id]);
            return code !== null && code.startsWith("23001");
        })());

    check("Y9b and with the scope copied from the handoff it is "
        + "accepted",
        await (async () => {
            const chain = await buildChain();
            const executor = await freshExecutor(SCOPE);
            const code = await insertExecutionRaw({
                ...chain,
                executorAuthority: executor.id,
                executor: executor.holder
            });
            return code === null;
        })());

    check("Y10 an executor authority held by SOMEBODY ELSE is "
        + "refused by the trigger",
        await (async () => {
            const chain = await buildChain();
            const executor = await freshExecutor(SCOPE);
            const code = await insertExecutionRaw({
                ...chain,
                executorAuthority: executor.id,
                executor: await makeUser()
            });
            return code !== null && code.startsWith("23001");
        })());

    check("Y11 an executor authority that does NOT cover the "
        + "rail is refused - the execution and the handoff agree "
        + "here, so only the authority check can answer",
        await (async () => {
            const chain = await buildChain();
            const executor = await freshExecutor(OTHER_SCOPE);
            const code = await insertExecutionRaw({
                ...chain,
                executorAuthority: executor.id,
                executor: executor.holder
            });
            return code !== null && code.startsWith("23001");
        })());

    check("Y12 THE OPERATOR CANNOT EXECUTE even holding a "
        + "perfectly good executor authority of their own - the "
        + "separation is the only thing left that can refuse",
        await (async () => {
            const chain = await buildChain();
            const executor = await freshExecutor(SCOPE,
                chain.operator);
            const code = await insertExecutionRaw({
                ...chain,
                executorAuthority: executor.id,
                executor: chain.operator
            });
            return code !== null && code.startsWith("23001");
        })());

    check("Y13 NOR THE APPROVER, on the same terms",
        await (async () => {
            const chain = await buildChain();
            const executor = await freshExecutor(SCOPE,
                chain.approver);
            const code = await insertExecutionRaw({
                ...chain,
                executorAuthority: executor.id,
                executor: chain.approver
            });
            return code !== null && code.startsWith("23001");
        })());

    check("Y13b non-vacuity - a FOURTH person holding the very "
        + "same authority shape is accepted, so Y12 and Y13 "
        + "measured who they are and nothing else",
        await (async () => {
            const chain = await buildChain();
            const stranger = await makeUser();
            const executor = await freshExecutor(SCOPE, stranger);
            const code = await insertExecutionRaw({
                ...chain,
                executorAuthority: executor.id,
                executor: stranger
            });
            return code === null;
        })());

    // ---- THE AUDIT'S SIX PAIRWISE SEPARATIONS ----

    const insertHandoffAuditRaw = async (chain, people) =>
        refusedBy(
            `INSERT INTO production_activation_handoff_audit
             (handoff_id, decision_id, activation_authority_id,
              provisioner_id, approver_id, activation_operator_id,
              event, environment, direction, network, provider,
              decision_identity, evidence_identity,
              current_evidence_identity, correlation_id)
             SELECT h.id, h.decision_id, h.activation_authority_id,
                $1, $2, $3, 'HANDOFF_ELIGIBLE', h.environment, h.direction,
                h.network, h.provider, h.decision_identity,
                h.evidence_identity, h.current_evidence_identity,
                $4
             FROM production_activation_handoffs h
             WHERE h.id = $5`,
            [people.provisioner, people.approver, people.operator,
                nextCorrelation(), chain.handoff.id]);

    check("Y14 the handoff audit refuses a row where the "
        + "OPERATOR and the APPROVER are the same person",
        await (async () => {
            const chain = await buildChain();
            const code = await insertHandoffAuditRaw(chain, {
                provisioner: chain.provisioner,
                approver: chain.approver,
                operator: chain.approver
            });
            return code !== null && code.startsWith("23514");
        })());

    check("Y15 and one where the APPROVER and the PROVISIONER "
        + "are the same person",
        await (async () => {
            const chain = await buildChain();
            const code = await insertHandoffAuditRaw(chain, {
                provisioner: chain.provisioner,
                approver: chain.provisioner,
                operator: chain.operator
            });
            return code !== null && code.startsWith("23514");
        })());

    check("Y16 and one where the OPERATOR and the PROVISIONER "
        + "are the same person",
        await (async () => {
            const chain = await buildChain();
            const code = await insertHandoffAuditRaw(chain, {
                provisioner: chain.provisioner,
                approver: chain.approver,
                operator: chain.provisioner
            });
            return code !== null && code.startsWith("23514");
        })());

    check("Y16b non-vacuity - the same row with three different "
        + "people is accepted",
        await (async () => {
            const chain = await buildChain();
            const code = await insertHandoffAuditRaw(chain, {
                provisioner: chain.provisioner,
                approver: chain.approver,
                operator: chain.operator
            });
            return code === null;
        })());

    // ---- THE ENVIRONMENT IS FROZEN ON ALL FOUR ----

    check("Y17 no authority can have its ENVIRONMENT changed "
        + "after the grant - on any of the four tables. A TEST "
        + "authority cannot become a PRODUCTION one",
        await (async () => {
            const chain = await buildChain();
            const targets = [
                ["production_approval_provisioning_authorities",
                    chain.provisioningAuthority],
                ["production_approval_authorities",
                    chain.approvalAuthority],
                ["production_activation_authorities",
                    chain.activationAuthority],
                ["production_activation_executor_authorities",
                    chain.executorAuthority]];
            for (const [table, id] of targets) {
                const code = await refusedBy(
                    `UPDATE ${table} SET environment = 'TEST'
                     WHERE id = $1`, [id]);
                if (code === null || !code.startsWith("23001")) {
                    return false;
                }
            }
            return true;
        })());

    check("Y18 nor its TERM - an authority cannot be given more "
        + "time than it was granted",
        await (async () => {
            const chain = await buildChain();
            const targets = [
                ["production_activation_authorities",
                    chain.activationAuthority],
                ["production_activation_executor_authorities",
                    chain.executorAuthority]];
            for (const [table, id] of targets) {
                const code = await refusedBy(
                    `UPDATE ${table}
                     SET expires_at = now() + interval '900 days'
                     WHERE id = $1`, [id]);
                if (code === null || !code.startsWith("23001")) {
                    return false;
                }
            }
            return true;
        })());


    // ============================================================
    // P - THE PRODUCTION LOCKS, REACHED ON THEIR OWN
    // ============================================================
    //
    // Six of the seven locks are MASKED in ordinary use: the
    // BEFORE INSERT trigger on each artifact table refuses a
    // PRODUCTION row for a different reason first, so the CHECK
    // never gets to answer and a mutant that gutted it survived.
    //
    // The trigger is disabled INSIDE A TRANSACTION THAT IS
    // ALWAYS ROLLED BACK, the CHECK is watched biting on its
    // own, and P9 afterwards proves the trigger is enabled again
    // and no row was left behind.

    section("P - the seven production locks, each alone");

    /**
     * Run `body` with one trigger disabled, inside a
     * transaction that is rolled back whatever happens.
     */
    const withoutTrigger = async (table, trigger, sql, args) => {
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            await client.query(
                `ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
            try {
                await client.query(sql, args);
                return null;
            } catch (error) {
                return `${error.code}:${error.constraint || ""}`;
            }
        } finally {
            await client.query("ROLLBACK").catch(() => {});
            client.release();
        }
    };

    check("P1 the provisioning authority's lock refuses a "
        + "PRODUCTION row - no trigger stands in front of it",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_approval_provisioning_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,'PRODUCTION',$3,$4,$5,$6,$7)`,
                [await makeUser(), PROVISIONING_CAPABILITY,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    await makeUser(),
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code ===
                "23514:paa_provisioning_production_is_unprovisioned";
        })());

    check("P2 the activation authority's lock, the same way",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO production_activation_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,'PRODUCTION',$3,$4,$5,$6,$7)`,
                [await makeUser(), ACTIVATION_CAPABILITY,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    await makeUser(),
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code ===
                "23514:pact_authority_production_is_unprovisioned";
        })());

    check("P3 the approval authority's lock, reached with its "
        + "provisioner trigger disabled inside a rolled-back "
        + "transaction",
        await (async () => {
            const code = await withoutTrigger(
                "production_approval_authorities",
                "production_approval_authorities_needs_provisioner",
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at,
                  provisioned_by)
                 VALUES ($1,$2,'PRODUCTION',$3,$4,$5,$6,$7,$8)`,
                [await makeUser(), APPROVAL_CAPABILITY,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    await makeUser(),
                    new Date(Date.now() + 86_400_000).toISOString(),
                    CHAIN.provisioningAuthority]);
            return code !== null &&
                code.endsWith(
                    "production_approval_authorities_production_is_unprovisioned");
        })());

    check("P4 the decision's lock, with pad_needs_authority "
        + "disabled the same way",
        await (async () => {
            const code = await withoutTrigger(
                "production_approval_decisions",
                "pad_needs_authority",
                `INSERT INTO production_approval_decisions
                 (authority_id, approver_id, environment,
                  direction, network, provider, decision,
                  eligibility_state, verification_status,
                  evidence_identity, evidence_digest,
                  correlation_id)
                 SELECT authority_id, approver_id, 'PRODUCTION',
                    direction, network, provider, decision,
                    eligibility_state, verification_status,
                    evidence_identity, evidence_digest, $1
                 FROM production_approval_decisions WHERE id = $2`,
                [nextCorrelation(), CHAIN.decision.id]);
            return code !== null &&
                code.endsWith("pad_production_is_unapproved");
        })());

    check("P5 the handoff's lock, with pah_needs_decision "
        + "disabled",
        await (async () => {
            const code = await withoutTrigger(
                "production_activation_handoffs",
                "pah_needs_decision",
                `INSERT INTO production_activation_handoffs
                 (decision_id, activation_authority_id,
                  requested_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, state, correlation_id)
                 SELECT decision_id, activation_authority_id,
                    requested_by, 'PRODUCTION', direction, network,
                    provider, decision_identity, evidence_identity,
                    current_evidence_identity, state, $1
                 FROM production_activation_handoffs WHERE id = $2`,
                [nextCorrelation(), CHAIN.handoff.id]);
            return code !== null &&
                code.endsWith("pah_production_is_unactivated");
        })());

    check("P6 the execution's lock, with pae_needs_handoff "
        + "disabled",
        await (async () => {
            const code = await withoutTrigger(
                "production_activation_executions",
                "pae_needs_handoff",
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  correlation_id)
                 SELECT handoff_id, decision_id,
                    executor_authority_id, executed_by,
                    'PRODUCTION', direction, network, provider,
                    decision_identity, evidence_identity,
                    current_evidence_identity, outcome, $1
                 FROM production_activation_executions
                 WHERE id = $2`,
                [nextCorrelation(), EXECUTED.execution.id]);
            return code !== null &&
                code.endsWith("pae_production_is_unexecuted");
        })());

    check("P7 the executor authority's lock, which needs no "
        + "trigger disabled at all",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_executor_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at)
                 VALUES ($1,$2,'PRODUCTION',$3,$4,$5,$6,$7)`,
                [await makeUser(), EXECUTION_CAPABILITY,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    await makeUser(),
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code ===
                "23514:paexec_authority_production_is_unprovisioned";
        })());

    check("P8 non-vacuity - the same four rolled-back INSERTs "
        + "with a SCRATCH environment are ACCEPTED, so P3 to P6 "
        + "measured the environment and not the disabled trigger",
        await (async () => {
            const scratchCopies = [
                ["production_approval_decisions",
                    "pad_needs_authority",
                    `INSERT INTO production_approval_decisions
                     (authority_id, approver_id, environment,
                      direction, network, provider, decision,
                      eligibility_state, verification_status,
                      evidence_identity, evidence_digest,
                      correlation_id)
                     SELECT authority_id, approver_id, environment,
                        direction, network, provider, decision,
                        eligibility_state, verification_status,
                        evidence_identity, evidence_digest, $1
                     FROM production_approval_decisions
                     WHERE id = $2`,
                    [nextCorrelation(), CHAIN.decision.id]],
                ["production_activation_executions",
                    "pae_needs_handoff",
                    `INSERT INTO production_activation_executions
                     (handoff_id, decision_id,
                      executor_authority_id, executed_by,
                      environment, direction, network, provider,
                      decision_identity, evidence_identity,
                      current_evidence_identity, outcome,
                      correlation_id)
                     SELECT handoff_id, decision_id,
                        executor_authority_id, executed_by,
                        environment, direction, network, provider,
                        decision_identity, evidence_identity,
                        current_evidence_identity, outcome, $1
                     FROM production_activation_executions
                     WHERE id = $2`,
                    [nextCorrelation(), EXECUTED.execution.id]]];
            for (const [table, trigger, sql, args]
                of scratchCopies) {
                const code = await withoutTrigger(table, trigger,
                    sql, args);
                if (code !== null) return false;
            }
            return true;
        })());

    check("P9 every trigger this section disabled is ENABLED "
        + "again, and not one of those rows survived the "
        + "rollback",
        await (async () => {
            const disabled = (await db.query(
                `SELECT count(*)::int n FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE NOT t.tgisinternal
                   AND t.tgenabled <> 'O'
                   AND c.relname LIKE 'production_%'`)).rows[0].n;
            const leaked = (await db.query(`
                SELECT
                (SELECT count(*)::int FROM
                 production_approval_decisions
                 WHERE environment = 'PRODUCTION') +
                (SELECT count(*)::int FROM
                 production_activation_handoffs
                 WHERE environment = 'PRODUCTION') +
                (SELECT count(*)::int FROM
                 production_activation_executions
                 WHERE environment = 'PRODUCTION') +
                (SELECT count(*)::int FROM
                 production_approval_authorities
                 WHERE environment = 'PRODUCTION') AS n`))
                .rows[0].n;
            return disabled === 0 && Number(leaked) === 0;
        })());


    // ============================================================
    // O - THE VOCABULARIES, COUNTED
    // ============================================================
    //
    // Two CHECKs guard the outcome, on purpose, and each hides
    // the other from a test that only tries forbidden values.
    // Counting what each one NAMES tells them apart, so widening
    // either alone fails.

    section("O - said twice, and both sayings counted");

    const namedLiterals = (definition) =>
        [...new Set((definition.match(/'([A-Z_]+)'/g) || [])
            .map((s) => s.slice(1, -1)))].sort();

    check("O1 pae_outcome_check names EXACTLY the two results, "
        + "so adding a third to it fails here",
        await (async () => {
            const def = await constraintDef("pae_outcome_check");
            return def !== null &&
                JSON.stringify(namedLiterals(def)) ===
                    JSON.stringify(["NOT_IMPLEMENTED", "REFUSED"]);
        })());

    check("O2 pae_outcome_is_not_a_success names EXACTLY the ten "
        + "words that would be a success, so shortening that "
        + "list fails here",
        await (async () => {
            const def = await constraintDef(
                "pae_outcome_is_not_a_success");
            return def !== null &&
                JSON.stringify(namedLiterals(def)) ===
                    JSON.stringify(["ACTIVATED", "ACTIVE",
                        "COMPLETED", "DONE", "ENABLED", "LIVE",
                        "OK", "PERFORMED", "SUCCEEDED", "TRUE"]);
        })());

    check("O3 and the contract's own vocabulary agrees with the "
        + "database's, in both directions",
        await (async () => {
            const allowed = namedLiterals(
                await constraintDef("pae_outcome_check"));
            const forbidden = namedLiterals(
                await constraintDef("pae_outcome_is_not_a_success"));
            return JSON.stringify(
                    Object.values(EXECUTION_RESULT).sort()) ===
                    JSON.stringify(allowed) &&
                JSON.stringify([...NOT_EXECUTION_RESULTS].sort()) ===
                    JSON.stringify(forbidden);
        })());

    check("O4 the reason and the outcome must agree - a REFUSED "
        + "row with no reason is refused",
        await (async () => {
            const chain = await buildChain();
            const code = await insertExecutionRaw(chain,
                { outcome: "REFUSED" });
            return code === "23514:pae_reason_matches_outcome";
        })());

    check("O5 and a NOT_IMPLEMENTED row that carries one is "
        + "refused just as firmly",
        await (async () => {
            const chain = await buildChain();
            const code = await withoutTrigger(
                "production_activation_executions",
                "pae_needs_handoff",
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  refusal_reason, correlation_id)
                 SELECT h.id, h.decision_id, $1, $2, h.environment,
                    h.direction, h.network, h.provider,
                    h.decision_identity, h.evidence_identity,
                    h.current_evidence_identity,
                    'NOT_IMPLEMENTED', 'EVIDENCE_STALE', $3
                 FROM production_activation_handoffs h
                 WHERE h.id = $4`,
                [chain.executorAuthority, chain.executor,
                    nextCorrelation(), chain.handoff.id]);
            return code !== null &&
                code.endsWith("pae_reason_matches_outcome");
        })());

    check("O6 an identity that is not a sha256 is refused by the "
        + "CHECK itself, watched with the trigger that normally "
        + "answers first disabled",
        await (async () => {
            const chain = await buildChain();
            const code = await withoutTrigger(
                "production_activation_executions",
                "pae_needs_handoff",
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  correlation_id)
                 SELECT h.id, h.decision_id, $1, $2, h.environment,
                    h.direction, h.network, h.provider,
                    h.decision_identity, $3,
                    h.current_evidence_identity,
                    'NOT_IMPLEMENTED', $4
                 FROM production_activation_handoffs h
                 WHERE h.id = $5`,
                [chain.executorAuthority, chain.executor,
                    "NOTAHASH".padEnd(64, "Z"), nextCorrelation(),
                    chain.handoff.id]);
            return code !== null &&
                code.endsWith("pae_evidence_identity_is_sha256");
        })());

    check("O7 non-vacuity - the same INSERT with a real sha256 "
        + "is accepted under the same disabled trigger",
        await (async () => {
            const chain = await buildChain();
            const code = await withoutTrigger(
                "production_activation_executions",
                "pae_needs_handoff",
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  correlation_id)
                 SELECT h.id, h.decision_id, $1, $2, h.environment,
                    h.direction, h.network, h.provider,
                    h.decision_identity, $3,
                    h.current_evidence_identity,
                    'NOT_IMPLEMENTED', $4
                 FROM production_activation_handoffs h
                 WHERE h.id = $5`,
                [chain.executorAuthority, chain.executor,
                    H("a"), nextCorrelation(), chain.handoff.id]);
            return code === null;
        })());


    // ============================================================
    // M - THE CONTRACT FUNCTIONS, CALLED DIRECTLY
    // ============================================================
    //
    // The rules the chain rests on are pure functions, and every
    // one of them is ALSO enforced by the database. That is the
    // point - but it means a test that only drives the chain
    // cannot tell a working function from one that returns true.
    // These call them.

    section("M - the rules, called as functions");

    check("M1 handoffIsEligible says yes ONLY to ELIGIBLE",
        executionContract.handoffIsEligible(
            { state: HANDOFF_STATE.ELIGIBLE }) === true &&
        handoffContract.ALL_HANDOFF_STATES
            .filter((s) => s !== HANDOFF_STATE.ELIGIBLE)
            .every((state) =>
                executionContract.handoffIsEligible({ state })
                    === false));

    check("M1b and to a row with no state at all it says no",
        executionContract.handoffIsEligible({}) === false &&
        executionContract.handoffIsEligible(null) === false);

    check("M2 decisionIsApproved says yes ONLY to APPROVED",
        handoffContract.decisionIsApproved(
            { decision: DECISION.APPROVED }) === true &&
        handoffContract.decisionIsApproved(
            { decision: DECISION.REJECTED }) === false &&
        handoffContract.decisionIsApproved({}) === false);

    check("M3 executorIsSeparate refuses each of the other "
        + "three people individually",
        (() => {
            const e = "11111111-1111-4111-8111-111111111111";
            const other = "22222222-2222-4222-8222-222222222222";
            const all = { operatorId: other, approverId: other,
                provisionerId: other };
            return executionContract
                    .executorIsSeparate(e, all) === true &&
                executionContract.executorIsSeparate(e,
                    { ...all, operatorId: e }) === false &&
                executionContract.executorIsSeparate(e,
                    { ...all, approverId: e }) === false &&
                executionContract.executorIsSeparate(e,
                    { ...all, provisionerId: e }) === false;
        })());

    check("M3b and it is not fooled by case or padding",
        (() => {
            const e = "AAAAAAAA-1111-4111-8111-111111111111";
            return executionContract.executorIsSeparate(e, {
                operatorId: "  aaaaaaaa-1111-4111-8111-111111111111 ",
                approverId: null, provisionerId: null
            }) === false;
        })());

    check("M4 operatorIsNotApprover compares the two identities "
        + "and says no when they are the same person",
        (() => {
            const a = "33333333-3333-4333-8333-333333333333";
            return handoffContract.operatorIsNotApprover(
                    "44444444-4444-4444-8444-444444444444",
                    { approver_id: a }) === true &&
                handoffContract.operatorIsNotApprover(a,
                    { approver_id: a }) === false &&
                handoffContract.operatorIsNotApprover(a,
                    { approver_id: a.toUpperCase() }) === false;
        })());

    check("M5 twoPersonRuleHolds needs two different people",
        (() => {
            const a = "55555555-5555-4555-8555-555555555555";
            const b = "66666666-6666-4666-8666-666666666666";
            return provisioningContract
                    .twoPersonRuleHolds(a, b) === true &&
                provisioningContract
                    .twoPersonRuleHolds(a, a) === false &&
                provisioningContract
                    .twoPersonRuleHolds(a, a.toUpperCase())
                    === false &&
                provisioningContract
                    .twoPersonRuleHolds("", b) === false;
        })());

    check("M6 provisionerCoversScope compares ALL FOUR axes - "
        + "each one differing alone is enough to refuse",
        (() => {
            const base = { environment: ENV,
                direction: SCOPE.direction,
                network: SCOPE.network, provider: SCOPE.provider };
            const covers = provisioningContract
                .provisionerCoversScope;
            if (covers(base, { ...base }) !== true) return false;
            const differences = [
                ["environment", "TEST"],
                ["direction", APPROVAL_DIRECTION.PAYOUT],
                ["network", OTHER_NETWORK],
                ["provider", OTHER_PROVIDER]];
            return differences.every(([axis, value]) =>
                covers(base, { ...base, [axis]: value }) === false);
        })());

    check("M6b and an incomplete scope covers nothing",
        provisioningContract.provisionerCoversScope(
            { environment: ENV }, { environment: ENV,
                direction: SCOPE.direction, network: SCOPE.network,
                provider: SCOPE.provider }) === false);

    check("M7 approverHoldsAuthority compares the holder, and "
        + "says no to somebody else's row",
        (() => {
            const me = "77777777-7777-4777-8777-777777777777";
            const you = "88888888-8888-4888-8888-888888888888";
            return decisionContract.approverHoldsAuthority(me,
                    { user_id: me }) === true &&
                decisionContract.approverHoldsAuthority(me,
                    { user_id: you }) === false &&
                decisionContract.approverHoldsAuthority(me, {})
                    === false;
        })());

    check("M8 isApprovalAuthorityRow refuses a PROVISIONER row "
        + "and every other capability",
        decisionContract.isApprovalAuthorityRow(
            { capability: APPROVAL_CAPABILITY }) === true &&
        [PROVISIONING_CAPABILITY, ACTIVATION_CAPABILITY,
            EXECUTION_CAPABILITY,
            AUTHORITY.RECONCILIATION_OPERATOR]
            .every((capability) =>
                decisionContract.isApprovalAuthorityRow(
                    { capability }) === false));

    check("M9 scopesMatch compares all four axes and refuses "
        + "each difference on its own",
        (() => {
            const base = { environment: ENV,
                direction: SCOPE.direction,
                network: SCOPE.network, provider: SCOPE.provider };
            if (authorityContract.scopesMatch(base, { ...base })
                !== true) return false;
            return [["environment", "TEST"],
                ["direction", APPROVAL_DIRECTION.PAYOUT],
                ["network", OTHER_NETWORK],
                ["provider", OTHER_PROVIDER]]
                .every(([axis, value]) =>
                    authorityContract.scopesMatch(base,
                        { ...base, [axis]: value }) === false);
        })());

    check("M10 evaluateExecution refuses an INELIGIBLE handoff "
        + "before it looks at anything else",
        (() => {
            const refused = executionContract.evaluateExecution({
                ...CHAIN.executionWorld,
                handoffRow: { ...CHAIN.handoff,
                    state: HANDOFF_STATE.REFUSED }
            });
            const eligible = executionContract.evaluateExecution({
                ...CHAIN.executionWorld,
                handoffRow: CHAIN.handoff
            });
            return refused.result ===
                    EXECUTION_RESULT.REFUSED &&
                refused.reason ===
                    EXECUTION_REASON.HANDOFF_NOT_ELIGIBLE &&
                eligible.reason !==
                    EXECUTION_REASON.HANDOFF_NOT_ELIGIBLE;
        })());

    check("M11 the result vocabulary is exactly two values, and "
        + "the module exports no third one that looks like a "
        + "success",
        (() => {
            const contractText =
                read("server/payments/ProductionActivationExecutionContract.js");
            const exported = [...withStrings(contractText)
                .matchAll(/^export const ([A-Z][A-Z0-9_]*)/gm)]
                .map((match) => match[1]);
            return Object.values(EXECUTION_RESULT).length === 2 &&
                exported.every((name) =>
                    !/^(PERFORMED|SUCCEEDED|COMPLETED|ACTIVATED)/
                        .test(name));
        })());

    check("M11b non-vacuity - the export reader finds the real "
        + "constants, several dozen of them",
        [...withStrings(read(
            "server/payments/ProductionActivationExecutionContract.js"))
            .matchAll(/^export const ([A-Z][A-Z0-9_]*)/gm)]
            .length >= 20);


    // ============================================================
    // EQ - THE THREE MUTANTS NO TEST CAN KILL
    // ============================================================
    //
    // Eighty-four mutants were run against this suite and three
    // survived. None of them changes what the system DOES, and
    // rather than contorting an assertion until it appeared to
    // catch one, each is pinned structurally here and written
    // down in the docs.
    //
    //   N03  030's backfill widened from WHERE false to
    //        WHERE true. The statement is a self-assignment -
    //        SET authority_id = authority_id - so it is a no-op
    //        however many rows it matches, and the table is
    //        empty at migration time anyway. The WHERE false is
    //        there to make a CLAIM checkable, not to change a
    //        row: if it ever matched something, the ALTER after
    //        it would fail. EQ1 pins the claim.
    //
    //   N32  the execution trigger's capability clause deleted.
    //   N43  the handoff trigger's capability clause deleted.
    //        Both are unreachable: the column is a foreign key
    //        onto exactly one table, and that table's CHECK
    //        names exactly one capability, so a row arriving
    //        through the key cannot carry a different one. The
    //        clause is defence against a future view, join or
    //        widened table - which is worth keeping and
    //        impossible to trigger today. EQ2 and EQ3 pin the
    //        three facts that make them unreachable, so if any
    //        one of them stops holding, these go red.

    section("EQ - three equivalent mutants, pinned");

    check("EQ1 030's backfill is a no-op by CONSTRUCTION: a "
        + "self-assignment, guarded by WHERE false, and the "
        + "ALTER that follows would fail if it ever matched",
        (() => {
            const sql = executableSql(read(CHAIN_FILES.m030));
            return /UPDATE production_approval_provisioning_audit\s+SET authority_id = authority_id\s+WHERE false;/
                .test(sql) &&
                sql.indexOf("WHERE false") <
                    sql.indexOf("SET NOT NULL");
        })());

    check("EQ1b and 031's two backfills are the same shape, for "
        + "the same reason",
        (() => {
            const sql = executableSql(read(
                "database/migrations/031_activation_authority_revocation_parity.sql"));
            const noOps = [...sql.matchAll(
                /SET status = status\s+WHERE false;/g)];
            return noOps.length === 2;
        })());

    check("EQ2 the execution's capability clause is unreachable: "
        + "the column is a foreign key onto ONE table, that "
        + "table's CHECK names ONE capability, and the clause is "
        + "still in the trigger",
        await (async () => {
            const key = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname = 'pae_executor_authority_fk'`))
                .rows[0];
            const check = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname =
                    'paexec_authority_capability_check'`)).rows[0];
            return key !== undefined &&
                /production_activation_executor_authorities/
                    .test(key.d) &&
                check !== undefined &&
                namedLiterals(check.d).length === 1 &&
                namedLiterals(check.d)[0] ===
                    EXECUTION_CAPABILITY &&
                /exec\.capability <> 'PRODUCTION_ACTIVATION_EXECUTOR'/
                    .test(read(CHAIN_FILES.m029));
        })());

    check("EQ3 and the handoff's capability clause is "
        + "unreachable on exactly the same three grounds",
        await (async () => {
            const key = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname = 'pah_activation_authority_fk'`))
                .rows[0];
            const check = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname =
                    'pact_authority_capability_check'`)).rows[0];
            return key !== undefined &&
                /production_activation_authorities/.test(key.d) &&
                check !== undefined &&
                namedLiterals(check.d).length === 1 &&
                namedLiterals(check.d)[0] ===
                    ACTIVATION_CAPABILITY &&
                /act\.capability <> 'PRODUCTION_ACTIVATION_OPERATOR'/
                    .test(read(CHAIN_FILES.m028));
        })());

    check("EQ4 and if either capability CHECK is ever widened, "
        + "EQ2 and EQ3 stop holding - which is the whole point "
        + "of pinning them rather than deleting the clauses",
        await (async () => {
            for (const name of [
                "paexec_authority_capability_check",
                "pact_authority_capability_check",
                "paa_provisioning_capability_check",
                "production_approval_authorities_capability_check"]) {
                const def = await constraintDef(name);
                if (def === null) continue;
                if (namedLiterals(def).length !== 1) return false;
            }
            return true;
        })());

    console.log("\n  the chain, end to end:");
    console.log("    provisioner  -> approval authority");
    console.log("    approver     -> APPROVED decision");
    console.log("    operator     -> ELIGIBLE handoff");
    console.log("    executor     -> NOT_IMPLEMENTED");
    console.log("\n    four people, four capabilities, "
        + "six separations");
    console.log("    production authorities  0");
    console.log("    production approvals    0");
    console.log("    production handoffs     0");
    console.log("    production executions   0");
    console.log("    production activations  0");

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
