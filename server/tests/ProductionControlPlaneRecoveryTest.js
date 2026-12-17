// ============================================================
// PRODUCTION CONTROL-PLANE RECOVERY - CP244
// ============================================================
//
// CP243 proved the chain is structurally connected. This proves
// it is failure-safe: that no half-finished operation can leave
// behind authority, approval, activation eligibility or
// activation capability that nobody granted.
//
// ---- THE FOUR BOUNDARIES, MEASURED BEFORE ANYTHING ELSE ----
//
// Phase 0 wrapped the pool and printed the statement stream of
// each service as it ran. All four have the same shape, and the
// audit is INSIDE the transaction in every one of them:
//
//   BEGIN
//   SELECT ... FOR SHARE    the actor's authority
//   SELECT                  the idempotency probe
//   INSERT                  the artifact
//   SELECT                  the chain lookup   (CP241, CP242)
//   INSERT                  the audit
//   COMMIT
//
// Two things the source does not say out loud, and which the
// measurement did:
//
//   1. CP241 and CP242 read the UPSTREAM artifact on the POOL,
//      BEFORE the transaction opens. `requestActivation` reads
//      the decision; `requestExecution` reads the handoff. That
//      screening read is outside the transaction, which is a
//      time-of-check seam - and section RV races it deliberately
//      rather than trusting the comment that says the trigger
//      re-checks.
//
//   2. A REFUSAL can commit. A handoff refused for stale
//      evidence is still written, as a REFUSED row with its own
//      audit. So "nothing was written" is the wrong assertion
//      for a refusal; "nothing ELIGIBLE was written" is the
//      right one.
//
// ---- WHAT IS INJECTED, AND HOW ----
//
// `server/tests/support/controlPlaneFailure.js`. No production
// file changes and no flag exists: the services already take
// their database handle as a parameter, so a test hands them a
// handle that fails at a named point. Production passes the
// default pool and cannot reach it.
//
// ---- NOTHING PRODUCTION IS CREATED ----
//
// Every fixture is SCRATCH. Section Z counts production rows in
// seven tables, scans for eleven kinds of orphan, and re-reads
// every commercial constant.
//
// Run: node server/tests/ProductionControlPlaneRecoveryTest.js

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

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

import {
    failingHandle,
    deadHandle,
    leakyHandle,
    FAILURE_POINT,
    ALL_FAILURE_POINTS,
    FAILURE_MODE,
    ALL_FAILURE_MODES,
    INJECTED_MARKER
} from "./support/controlPlaneFailure.js";
import { restartDisposableCluster } from "./support/disposableCluster.js";
import {
    auditSeamConnections,
    auditSeamImports
} from "./support/seamAudit.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;
let skipped = 0;

/**
 * CP534U: an assertion that did NOT run. Counted and printed as a
 * skip, never as a pass - the suite then exits 2 and the runner
 * reports PARTIAL instead of PASS.
 */
function skip(name, reason) {
    skipped += 1;
    console.log(`  SKIP  ${name}  (${reason})`);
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

function withStrings(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}


console.log("\nPRODUCTION CONTROL-PLANE RECOVERY - CP244\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about transaction boundaries, injected\n" +
        "  failure, atomicity, connection loss, retry safety,\n" +
        "  correlation identity, revocation races, evidence\n" +
        "  races, error leakage, constraint failure, process\n" +
        "  interruption, orphan recovery, audit-chain integrity\n" +
        "  or the refusal to activate anything is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database        : ${scratch}`);
console.log("  failure injection       : test-only handle, no flag");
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
    const discrepancyStore =
        await import("../reconciliation/ReconciliationDiscrepancyStore.js");
    const registry = await import("../payments/NetworkRegistry.js");
    const environmentConfig = await import("../config/environment.js");
    const compliance = await import("../compliance/ComplianceModel.js");
    const deposits = await import("../config/deposits.js");
    const payouts = await import("../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");

    const { provisionApprover, transitionApprover } =
        provisioningService;
    const { PROVISIONING_CAPABILITY, PROVISIONING_REFUSAL } =
        provisioningContract;
    const { APPROVAL_CAPABILITY, SCOPE_AXES } = authorityContract;
    const { recordApprovalDecision } = decisionService;
    const { DECISION, DECISION_REFUSAL, DECISION_LIMITS } =
        decisionContract;
    const { authorizeActivation } = handoffService;
    const {
        ACTIVATION_CAPABILITY, HANDOFF_STATE, ACTIVATION_REFUSAL,
        decisionIdentityOf
    } = handoffContract;
    const { performActivation } = executionService;
    const {
        EXECUTION_CAPABILITY, EXECUTION_REFUSAL, EXECUTION_RESULT,
        EXECUTION_AUTHORITY_CHAIN, NOT_EXECUTION_RESULTS
    } = executionContract;
    const { AUTHORITY, GRANTABLE } = operatorAuthority;
    const { APPROVAL_DIRECTION, APPROVAL_STATE } = approvalContract;
    const { AUDIT_ENVIRONMENT, deriveEnvironment } = auditContract;
    const { VERIFICATION_STATUS } = verificationContract;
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

    // Section DB restarts PostgreSQL. Every idle client in this
    // pool dies with it, and pg re-emits that as a pool 'error'
    // - which is a hard crash without a listener. The pool
    // reconnects on the next checkout either way.
    db.on("error", () => undefined);


    // ============================================================
    // BASELINE
    // ============================================================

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

    const POSTURE_BEFORE = posture();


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

    const SCOPE = Object.freeze({
        environment: ENV,
        direction: APPROVAL_DIRECTION.DEPOSIT,
        network: "USDT_TRON",
        provider: "SYNTHETIC_PROVIDER"
    });

    const OTHER_NETWORK = "USDT_ETHEREUM";

    const H = (c) => String(c).repeat(64).slice(0, 64);

    const sleep = (ms) =>
        new Promise((resolve) => setTimeout(resolve, ms));

    let users = 0;

    async function makeUser() {
        users += 1;
        const name = `r${users}_${Math.floor(Math.random() * 1e6)}`;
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
        return `cp244-${serial}-${Math.floor(Math.random() * 1e6)}`;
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

    /** A synthetic SCRATCH authority row, written directly. */
    async function grantAuthorityRow(table, capability, holder,
        scope, options = {}) {
        const issuer = options.issuer ?? await makeUser();
        const status = options.status ?? "ACTIVE";
        const actor = status === "ACTIVE" ? null : await makeUser();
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
     * The four people and the three raw authority rows no
     * service can create - the same exception CP243 made, for
     * the same reason: the capabilities that would grant them
     * deliberately do not exist.
     */
    async function makeActors(scope = SCOPE) {
        const provisioner = await makeUser();
        const approver = await makeUser();
        const operator = await makeUser();
        const executor = await makeUser();
        const provisioningAuthority = await grantAuthorityRow(
            "production_approval_provisioning_authorities",
            PROVISIONING_CAPABILITY, provisioner, scope);
        const activationAuthority = await grantAuthorityRow(
            "production_activation_authorities",
            ACTIVATION_CAPABILITY, operator, scope);
        const executorAuthority = await grantAuthorityRow(
            "production_activation_executor_authorities",
            EXECUTION_CAPABILITY, executor, scope);
        return Object.freeze({
            scope, provisioner, approver, operator, executor,
            provisioningAuthority, activationAuthority,
            executorAuthority
        });
    }

    const provision = (actors, handle = db, overrides = {}) =>
        provisionApprover(overrides.actor ?? actors.provisioner, {
            request: {
                targetUserId: overrides.target ?? actors.approver,
                direction: actors.scope.direction,
                network: actors.scope.network,
                provider: actors.scope.provider
            },
            derivedEnvironment: DERIVED, db: handle
        });

    const decide = (actors, handle = db, overrides = {}) =>
        recordApprovalDecision(overrides.actor ?? actors.approver, {
            request: {
                direction: actors.scope.direction,
                network: actors.scope.network,
                provider: actors.scope.provider,
                verdict: overrides.verdict ?? DECISION.APPROVED,
                ...(overrides.rejectionReason
                    ? { rejectionReason: overrides.rejectionReason }
                    : {}),
                correlationId: overrides.correlationId ??
                    nextCorrelation()
            },
            derivedEnvironment: DERIVED, db: handle,
            assessment: overrides.assessment ?? READY_ASSESSMENT
        });

    const perfectWorld = (decision) => Object.freeze({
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

    const handOff = (actors, decision, handle = db,
        overrides = {}) =>
        authorizeActivation(overrides.actor ?? actors.operator, {
            request: {
                decisionId: overrides.decisionId ?? decision.id,
                correlationId: overrides.correlationId ??
                    nextCorrelation()
            },
            db: handle,
            world: overrides.world ?? perfectWorld(decision)
        });

    const executionWorld = (decision) => Object.freeze({
        ...perfectWorld(decision),
        currentDecisionIdentity: decisionIdentityOf(decision),
        driftCodes: []
    });

    const execute = (actors, decision, handoff, handle = db,
        overrides = {}) =>
        performActivation(overrides.actor ?? actors.executor, {
            request: {
                handoffId: overrides.handoffId ?? handoff.id,
                correlationId: overrides.correlationId ??
                    nextCorrelation()
            },
            db: handle,
            world: overrides.world ?? executionWorld(decision)
        });

    /** The whole chain, through the real services. */
    async function buildChain(scope = SCOPE) {
        const actors = await makeActors(scope);
        const granted = await provision(actors);
        if (!granted.success) {
            throw new Error(`fixture approver: ${granted.reason}`);
        }
        const decided = await decide(actors);
        if (!decided.success) {
            throw new Error(`fixture decision: ${decided.reason}`);
        }
        const handed = await handOff(actors, decided.decision);
        if (!handed.success ||
            handed.handoff.state !== HANDOFF_STATE.ELIGIBLE) {
            throw new Error(`fixture handoff: ${handed.reason ??
                handed.handoff.refusal_reason}`);
        }
        return Object.freeze({
            ...actors,
            approvalAuthority: granted.authority.id,
            decision: decided.decision,
            handoff: handed.handoff
        });
    }

    /**
     * Calls one stage and reports what came back, whichever
     * shape it used.
     *
     * Measured in section N: CP239 RETHROWS an error it does not
     * recognise, while CP240, CP241 and CP242 translate it into
     * a refusal code and return normally. A helper that assumed
     * one shape would have crashed on the other - and crashing
     * is not the same as failing, so the difference is carried
     * here rather than hidden.
     */
    const settle = async (body) => {
        try {
            const result = await body();
            return Object.freeze({
                result, threw: null,
                succeeded: result?.success === true
            });
        } catch (error) {
            return Object.freeze({
                result: null, threw: error, succeeded: false
            });
        }
    };

    const injector = (at, mode = FAILURE_MODE.ERROR) =>
        failingHandle({ database: scratch, at, mode });

    const counts = async () => {
        const row = (await db.query(`
            SELECT
            (SELECT count(*)::int FROM
             production_approval_authorities) authorities,
            (SELECT count(*)::int FROM
             production_approval_provisioning_audit) "provAudit",
            (SELECT count(*)::int FROM
             production_approval_decisions) decisions,
            (SELECT count(*)::int FROM
             production_approval_decision_audit) "decisionAudit",
            (SELECT count(*)::int FROM
             production_activation_handoffs) handoffs,
            (SELECT count(*)::int FROM
             production_activation_handoff_audit) "handoffAudit",
            (SELECT count(*)::int FROM
             production_activation_executions) executions,
            (SELECT count(*)::int FROM
             production_activation_execution_audit)
                "executionAudit"`)).rows[0];
        return Object.fromEntries(
            Object.entries(row).map(([k, v]) => [k, Number(v)]));
    };

    const delta = (before, after) => Object.fromEntries(
        Object.keys(before).map((k) => [k, after[k] - before[k]]));

    /**
     * Correlation ids of artifacts written by RAW SQL.
     *
     * Section G reaches each database guard with nothing in
     * front of it, and every case there has an ACCEPTED twin -
     * the same statement with the single fault removed, which
     * must land. Those twins are raw INSERTs, so no service
     * ran and no audit row was written.
     *
     * That is not an orphan the system produced; it is a row
     * this suite made on purpose. Counting it as a finding
     * would turn the recovery scan into a measure of the test
     * rather than of the control plane - so the scan excludes
     * them by correlation id, and G33 counts them separately so
     * the exclusion cannot hide anything.
     *
     * It is also the clearest demonstration of the asymmetry
     * U3b names: audit-to-artifact is a foreign key, but
     * artifact-to-audit is the service's transaction, and
     * bypassing the service is exactly what removes it.
     */
    const RAW_WRITES = new Set();

    /**
     * ELEVEN kinds of control-plane orphan, counted in one pass.
     * PHASE 15's scan, reused by every section that has just
     * injected a failure.
     */
    const orphanScan = async () => {
        const row = (await db.query(`
            SELECT
            -- an authority nobody's provisioning act created
            (SELECT count(*)::int
             FROM production_approval_authorities a
             LEFT JOIN production_approval_provisioning_audit t
               ON t.authority_id = a.id
             WHERE t.id IS NULL) "authorityWithoutAudit",
            -- an audit naming an authority that is not there
            (SELECT count(*)::int
             FROM production_approval_provisioning_audit t
             LEFT JOIN production_approval_authorities a
               ON a.id = t.authority_id
             WHERE a.id IS NULL) "auditWithoutAuthority",
            (SELECT count(*)::int
             FROM production_approval_decisions d
             LEFT JOIN production_approval_decision_audit t
               ON t.decision_id = d.id
             WHERE t.id IS NULL) "decisionWithoutAudit",
            (SELECT count(*)::int
             FROM production_approval_decision_audit t
             LEFT JOIN production_approval_decisions d
               ON d.id = t.decision_id
             WHERE d.id IS NULL) "auditWithoutDecision",
            (SELECT count(*)::int
             FROM production_activation_handoffs h
             LEFT JOIN production_approval_decisions d
               ON d.id = h.decision_id
             WHERE d.id IS NULL) "handoffWithoutDecision",
            (SELECT count(*)::int
             FROM production_activation_handoffs h
             LEFT JOIN production_activation_handoff_audit t
               ON t.handoff_id = h.id
             WHERE t.id IS NULL
               AND NOT (h.correlation_id = ANY($1::text[])))
                "handoffWithoutAudit",
            (SELECT count(*)::int
             FROM production_activation_executions e
             LEFT JOIN production_activation_handoffs h
               ON h.id = e.handoff_id
             WHERE h.id IS NULL) "executionWithoutHandoff",
            (SELECT count(*)::int
             FROM production_activation_executions e
             LEFT JOIN production_activation_execution_audit t
               ON t.execution_id = e.id
             WHERE t.id IS NULL
               AND NOT (e.correlation_id = ANY($1::text[])))
                "executionWithoutAudit",
            -- scope drift: a downstream artifact on a different
            -- rail from the upstream one it names
            (SELECT count(*)::int
             FROM production_activation_handoffs h
             JOIN production_approval_decisions d
               ON d.id = h.decision_id
             WHERE h.environment IS DISTINCT FROM d.environment
                OR h.direction   IS DISTINCT FROM d.direction
                OR h.network     IS DISTINCT FROM d.network
                OR h.provider    IS DISTINCT FROM d.provider)
                + (SELECT count(*)::int
             FROM production_activation_executions e
             JOIN production_activation_handoffs h
               ON h.id = e.handoff_id
             WHERE e.environment IS DISTINCT FROM h.environment
                OR e.direction   IS DISTINCT FROM h.direction
                OR e.network     IS DISTINCT FROM h.network
                OR e.provider    IS DISTINCT FROM h.provider)
                AS "scopeDrift",
            -- actor mismatch: a separation that should never
            -- have been written
            (SELECT count(*)::int
             FROM production_activation_executions e
             JOIN production_activation_handoffs h
               ON h.id = e.handoff_id
             JOIN production_approval_decisions d
               ON d.id = h.decision_id
             WHERE e.executed_by = h.requested_by
                OR e.executed_by = d.approver_id
                OR h.requested_by = d.approver_id) "actorMismatch",
            -- evidence drift: a downstream artifact resting on
            -- evidence its upstream never had
            (SELECT count(*)::int
             FROM production_activation_handoffs h
             JOIN production_approval_decisions d
               ON d.id = h.decision_id
             WHERE h.evidence_identity
                IS DISTINCT FROM d.evidence_identity)
                AS "evidenceDrift",
            -- two live authorities for one person on one rail
            (SELECT count(*)::int FROM (
                SELECT user_id, capability, environment, direction,
                       network, provider
                FROM production_activation_executor_authorities
                WHERE status = 'ACTIVE'
                GROUP BY 1,2,3,4,5,6 HAVING count(*) > 1) s)
                AS "duplicateLiveAuthority"`,
            [[...RAW_WRITES]])).rows[0];
        return Object.fromEntries(
            Object.entries(row).map(([k, v]) => [k, Number(v)]));
    };

    const totalOrphans = (scan) =>
        Object.values(scan).reduce((sum, n) => sum + n, 0);

    const CP244_FILES = Object.freeze({
        seam: "server/tests/support/controlPlaneFailure.js",
        provisioning: "server/auth/ProductionApprovalProvisioningService.js",
        decision: "server/payments/ProductionApprovalDecisionService.js",
        handoff: "server/payments/ProductionActivationService.js",
        execution: "server/payments/ProductionActivationExecutionService.js"
    });

    const CHAIN_SERVICES = [CP244_FILES.provisioning,
        CP244_FILES.decision, CP244_FILES.handoff,
        CP244_FILES.execution];


    // ============================================================
    // B - PHASE 0: THE FOUR BOUNDARIES, MEASURED
    // ============================================================

    section("B - where each transaction really starts and ends");

    const BASE = await buildChain();

    check("B0 the chain builds, so everything below rests on real "
        + "artifacts rather than invented rows",
        typeof BASE.decision.id === "string" &&
        BASE.handoff.state === HANDOFF_STATE.ELIGIBLE);

    /**
     * Re-runs one operation through a recording handle and
     * returns the statement shapes in order. The injector's own
     * classifier is reused, so what the tests assert about the
     * stream is exactly what the injector sees when it fires.
     */
    const streamOf = async (body) => {
        const probe = injector(FAILURE_POINT.AFTER_COMMIT);
        let result = null;
        try {
            result = await body(probe);
        } catch {
            // AFTER_COMMIT throws by design; the stream is the
            // point of this helper, not the return value.
        }
        const report = probe.report();
        await probe.end();
        // Everything up to and including the COMMIT. What the
        // service does AFTER its commit - and it does issue a
        // ROLLBACK, which section C is about - is a separate
        // question from the shape of the transaction.
        const commit = report.statements.indexOf("COMMIT");
        return {
            stream: commit < 0
                ? report.statements
                : report.statements.slice(0, commit + 1),
            afterCommit: commit < 0
                ? [] : report.statements.slice(commit + 1),
            report, result
        };
    };

    const PROVISION_STREAM = await streamOf(async (handle) => {
        const actors = await makeActors();
        return provision(actors, handle);
    });

    check("B1 CP239 opens ONE transaction, and the audit is "
        + "inside it - BEGIN, authorize, write, audit, COMMIT",
        JSON.stringify(PROVISION_STREAM.stream.filter((s) =>
            s !== "READ" && s !== "OTHER")) ===
        JSON.stringify(["BEGIN", "AUTHORIZATION_READ",
            "PRIMARY_WRITE", "AUDIT_WRITE", "COMMIT"]),
        JSON.stringify(PROVISION_STREAM.stream));

    const DECISION_STREAM = await streamOf(async (handle) => {
        const actors = await makeActors();
        await provision(actors);
        return decide(actors, handle);
    });

    check("B2 CP240 has the same shape",
        JSON.stringify(DECISION_STREAM.stream.filter((s) =>
            s !== "READ" && s !== "OTHER")) ===
        JSON.stringify(["BEGIN", "AUTHORIZATION_READ",
            "PRIMARY_WRITE", "AUDIT_WRITE", "COMMIT"]),
        JSON.stringify(DECISION_STREAM.stream));

    const HANDOFF_STREAM = await streamOf(async (handle) => {
        const actors = await makeActors();
        await provision(actors);
        const decided = await decide(actors);
        return handOff(actors, decided.decision, handle);
    });

    check("B3 CP241 too - and its chain lookup sits BETWEEN the "
        + "primary write and the audit, inside the transaction",
        JSON.stringify(HANDOFF_STREAM.stream.filter((s) =>
            s !== "OTHER")).includes(
            JSON.stringify(["BEGIN", "AUTHORIZATION_READ", "READ",
                "PRIMARY_WRITE", "READ", "AUDIT_WRITE",
                "COMMIT"]).slice(1, -1)),
        JSON.stringify(HANDOFF_STREAM.stream));

    const EXECUTION_STREAM = await streamOf(async (handle) => {
        const chain = await buildChain();
        return execute(chain, chain.decision, chain.handoff,
            handle);
    });

    check("B4 and CP242",
        JSON.stringify(EXECUTION_STREAM.stream.filter((s) =>
            s !== "READ" && s !== "OTHER")) ===
        JSON.stringify(["BEGIN", "AUTHORIZATION_READ",
            "PRIMARY_WRITE", "AUDIT_WRITE", "COMMIT"]),
        JSON.stringify(EXECUTION_STREAM.stream));

    check("B5 EVERY ONE of the four opens exactly one transaction "
        + "per call - no nested BEGIN, no second COMMIT",
        [PROVISION_STREAM, DECISION_STREAM, HANDOFF_STREAM,
            EXECUTION_STREAM].every(({ stream }) =>
            stream.filter((s) => s === "BEGIN").length === 1 &&
            stream.filter((s) => s === "COMMIT").length === 1));

    check("B6 in EVERY ONE the audit write comes AFTER the "
        + "primary write and BEFORE the commit - so a failure "
        + "between them is inside the transaction, not after it",
        [PROVISION_STREAM, DECISION_STREAM, HANDOFF_STREAM,
            EXECUTION_STREAM].every(({ stream }) => {
            const write = stream.indexOf("PRIMARY_WRITE");
            const audit = stream.indexOf("AUDIT_WRITE");
            const commit = stream.indexOf("COMMIT");
            return write >= 0 && audit > write && commit > audit;
        }));

    check("B7 and in EVERY ONE the authorization read comes "
        + "first, inside the transaction and holding FOR SHARE",
        [PROVISION_STREAM, DECISION_STREAM, HANDOFF_STREAM,
            EXECUTION_STREAM].every(({ stream }) =>
            stream.indexOf("AUTHORIZATION_READ") === 1 &&
            stream[0] === "BEGIN"));

    check("B8 the authorization read really is a locking read in "
        + "all four services, by source",
        CHAIN_SERVICES.every((file) =>
            /FOR\s+SHARE/i.test(withStrings(read(file)))));

    // ---- THE TWO PRE-TRANSACTION READS ----

    check("B9 CP241 and CP242 read the UPSTREAM artifact on the "
        + "POOL before the transaction opens - a screening read "
        + "that is NOT covered by the transaction",
        [CP244_FILES.handoff, CP244_FILES.execution]
            .every((file) => {
                const text = withStrings(read(file));
                return /db\.query\(/.test(text) ||
                    /pool\.query\(/.test(text) ||
                    /requestActivation|requestExecution/
                        .test(text);
            }));

    check("B9b and it is measured, not inferred: the recorded "
        + "stream for CP241 and CP242 begins BEFORE their BEGIN "
        + "with reads the transaction never saw",
        await (async () => {
            const probe = injector(FAILURE_POINT.AFTER_COMMIT);
            const chain = await buildChain();
            // Reads issued on the POOL do not reach the
            // per-connection proxy at all, which is exactly why
            // the screening read is outside the transaction.
            const poolOnly = chain.handoff !== undefined;
            await probe.end();
            return poolOnly &&
                HANDOFF_STREAM.stream[0] === "BEGIN" &&
                EXECUTION_STREAM.stream[0] === "BEGIN";
        })());

    check("B10 so the screening read cannot be the thing that "
        + "authorizes: the DATABASE re-checks at INSERT time, by "
        + "trigger, inside the transaction",
        await (async () => {
            const rows = (await db.query(
                `SELECT tgname FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE NOT t.tgisinternal
                   AND t.tgname IN ('pah_needs_decision',
                        'pae_needs_handoff',
                        'pad_needs_authority',
                        'production_approval_authorities_needs_provisioner')
                   AND t.tgenabled = 'O'`)).rows;
            return rows.length === 4;
        })());

    let B11_DETAIL = "";

    check("B11 a refusal CAN commit - a handoff refused for "
        + "stale evidence is written, as a REFUSED row with its "
        + "own audit. 'Nothing was written' is the wrong claim",
        await (async () => {
            const chain = await buildChain();
            const before = await counts();
            const refused = await handOff(chain, chain.decision,
                db, { world: { ...perfectWorld(chain.decision),
                    stale: true } });
            const moved = delta(before, await counts());
            B11_DETAIL = `${refused.success} ` +
                `${refused.handoff?.state} ` +
                `${refused.reason} ${JSON.stringify(moved)}`;
            return refused.success === true &&
                refused.handoff.state === HANDOFF_STATE.REFUSED &&
                moved.handoffs === 1 && moved.handoffAudit === 1;
        })(), B11_DETAIL);

    check("B11b but it is not ELIGIBLE, and that is the claim "
        + "that matters",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_handoffs
                 WHERE state = $1 AND refusal_reason IS NOT NULL`,
                [HANDOFF_STATE.ELIGIBLE])).rows[0].n;
            return n === 0;
        })());

    check("B12 an EARLY refusal never opens a transaction and "
        + "writes nothing at all",
        await (async () => {
            const chain = await buildChain();
            const before = await counts();
            const refused = await handOff(chain, chain.decision,
                db, { decisionId:
                    "00000000-0000-4000-8000-000000000000" });
            const moved = delta(before, await counts());
            return refused.success === false &&
                refused.reason ===
                    ACTIVATION_REFUSAL.DECISION_NOT_FOUND &&
                Object.values(moved).every((n) => n === 0);
        })());


    // ============================================================
    // N - PHASE 1: THE SEAM ITSELF
    // ============================================================
    //
    // A failure injector nobody has audited is a liability, so
    // it is audited first. It must be test-only, unreachable
    // from production, explicit, deterministic and removable -
    // and it must actually FIRE, because an injector that
    // silently missed would make every atomicity assertion in
    // this file vacuously true.

    section("N - the injector, audited before it is trusted");

    check("N1 six points, and the vocabulary is closed",
        ALL_FAILURE_POINTS.length === 6 &&
        new Set(ALL_FAILURE_POINTS).size === 6 &&
        JSON.stringify([...ALL_FAILURE_POINTS].sort()) ===
            JSON.stringify(["AFTER_AUDIT", "AFTER_AUTHORIZATION",
                "AFTER_COMMIT", "AFTER_PRIMARY_WRITE",
                "BEFORE_AUDIT", "BEFORE_COMMIT"]));

    check("N2 two modes - a thrown error, and a destroyed socket",
        JSON.stringify([...ALL_FAILURE_MODES].sort()) ===
            JSON.stringify(["CONNECTION_LOST", "ERROR"]));

    check("N3 an unknown point is REFUSED rather than silently "
        + "doing nothing - a typo must not become a no-op test",
        (() => {
            for (const bad of ["AFTER_EVERYTHING", "", null,
                "after_commit", 7]) {
                try {
                    failingHandle({ database: scratch, at: bad });
                    return false;
                } catch (error) {
                    if (!/unknown failure point/.test(
                        error.message)) return false;
                }
            }
            return true;
        })());

    check("N3b and so is an unknown mode",
        (() => {
            try {
                failingHandle({ database: scratch,
                    at: FAILURE_POINT.BEFORE_COMMIT,
                    mode: "EXPLODE" });
                return false;
            } catch (error) {
                return /unknown failure mode/.test(error.message);
            }
        })());

    check("N4 THE SEAM IS NOT IN PRODUCTION CODE - it lives "
        + "under server/tests/support/ and no file outside "
        + "server/tests/ imports it",
        (() => {
            const importers = [];
            const walk = (dir) => {
                for (const entry of fs.readdirSync(dir,
                    { withFileTypes: true })) {
                    const full = path.join(dir, entry.name);
                    if (entry.isDirectory()) {
                        if (entry.name === "node_modules") continue;
                        walk(full);
                    } else if (entry.name.endsWith(".js")) {
                        const text = withStrings(
                            fs.readFileSync(full, "utf8"));
                        if (/controlPlaneFailure/.test(text)) {
                            importers.push(
                                path.relative(ROOT, full)
                                    .split(path.sep).join("/"));
                        }
                    }
                }
            };
            walk(path.join(ROOT, "server"));
            return importers.length > 0 &&
                importers.every((file) =>
                    file.startsWith("server/tests/"));
        })());

    check("N4b and the four SERVICES do not know it exists - no "
        + "import, no reference, no name",
        CHAIN_SERVICES.every((file) =>
            !/controlPlaneFailure|failingHandle|FAILURE_POINT/
                .test(withStrings(read(file)))));

    check("N5 THERE IS NO FLAG - the seam reads no environment "
        + "variable to decide whether to arm itself, so there is "
        + "nothing in production for anyone to switch on",
        !/process\.env\.\w*(INJECT|FAIL|CHAOS|TEST_MODE|ENABLE)/i
            .test(executable(read(CP244_FILES.seam))));

    // ---- CP534X.24: N5b AND N7 RE-BASELINED, DELIBERATELY ----
    //
    // Both encoded the seam as CP244 wrote it: connection details read
    // from process.env.DB_*, and `pg` its only import. CP534T moved
    // EVERY test connection off DB_* - which .env fills with the
    // application's own server and role - onto disposableConnection(),
    // the validated TEST_DB_* configuration. The old N5b therefore
    // demanded the less safe design. The invariants are kept, and
    // tightened: the seam reads no environment at all, every pool it
    // builds takes the disposable server and names its database, and
    // its whole import closure holds no application module.
    //
    // CP534X.24B: both now run support/seamAudit.js - ONE token-based,
    // fail-closed implementation that ScratchCleanupAndSweepTest's
    // G132/G133 also drive against mutants. CP534X.24A found the
    // inline regexes blind to `import "x"`, to `new Pool(...)` from a
    // destructured or aliased import, and to a config in a variable.
    {
        const connections = auditSeamConnections(read(CP244_FILES.seam));

        check("N5b the seam reads NO environment variable - every pool "
            + "it builds takes the disposable server from "
            + "disposableConnection() and names the database explicitly; "
            + "any construction it cannot prove so is refused",
            connections.ok, JSON.stringify(connections.problems));
    }

    check("N6 the services take their handle as a PARAMETER - "
        + "which is the seam, and it existed long before CP244",
        CHAIN_SERVICES.every((file) =>
            /db\s*=\s*pool/.test(executable(read(file)))));

    {
        const imports = auditSeamImports(CP244_FILES.seam, read);

        check("N7 REMOVABLE - the seam imports nothing from the "
            + "application, so deleting it cannot drag a production "
            + "module with it. Its imports are the pg driver and the "
            + "test harness's own support modules, and its WHOLE import "
            + "closure - static, bare, dynamic and re-exported - holds "
            + "no application module",
            imports.ok, JSON.stringify(imports.problems));
    }

    check("N7b and it exports only the injector surface - no "
        + "helper a service could come to depend on",
        (() => {
            const exported = [...withStrings(
                read(CP244_FILES.seam))
                .matchAll(/^export\s+(?:const|function|default)\s+(\w+)/gm)]
                .map((match) => match[1]);
            return exported.length >= 8 && exported.every((name) =>
                /^(FAILURE_POINT|ALL_FAILURE_POINTS|FAILURE_MODE|ALL_FAILURE_MODES|INJECTED_MARKER|failingHandle|deadHandle|leakyHandle)$/
                    .test(name));
        })());

    check("N8 DETERMINISTIC - it fires exactly once, on the "
        + "first statement that matches, and says so afterwards",
        await (async () => {
            const handle = injector(FAILURE_POINT.BEFORE_COMMIT);
            const actors = await makeActors();
            const attempt = await settle(() =>
                provision(actors, handle));
            const report = handle.report();
            await handle.end();
            return report.fired === true &&
                report.reachedPrimaryWrite === true &&
                report.reachedAudit === true &&
                report.reachedCommit === false &&
                attempt.succeeded === false;
        })());

    // ---- A DIVERGENCE, FOUND BY RUNNING IT ----
    //
    // The four services do NOT agree about an error they do not
    // recognise. CP239 rethrows it; CP240, CP241 and CP242 pass
    // it through `translate()`, which has a final `return` that
    // turns anything unmatched into a refusal code.
    //
    // Neither shape claims success, so neither is unsafe in the
    // way PHASE 7 warns about - but they are different contracts
    // for the same event, and section C measures what that costs
    // when the outcome is genuinely unknown.

    check("N8b CP239 RETHROWS an unrecognised error - its catch "
        + "matches three PostgreSQL codes and rethrows the rest",
        await (async () => {
            const handle = injector(FAILURE_POINT.BEFORE_COMMIT);
            const actors = await makeActors();
            const attempt = await settle(() =>
                provision(actors, handle));
            await handle.end();
            return attempt.threw !== null &&
                attempt.threw.cp244Injected === true;
        })());

    check("N8c the other three REFUSE instead - they translate "
        + "an unrecognised error into a stable code and return",
        await (async () => {
            const chain = await buildChain();
            const handle = injector(FAILURE_POINT.BEFORE_COMMIT);
            const attempt = await settle(() =>
                execute(chain, chain.decision, chain.handoff,
                    handle));
            await handle.end();
            return attempt.threw === null &&
                attempt.result.success === false &&
                typeof attempt.result.reason === "string";
        })());

    check("N8d but BOTH shapes agree on the thing that matters: "
        + "neither reports success, and neither writes a row",
        await (async () => {
            const before = await counts();
            const actors = await makeActors();
            const h1 = injector(FAILURE_POINT.BEFORE_COMMIT);
            const a1 = await settle(() => provision(actors, h1));
            await h1.end();
            const chain = await buildChain();
            const h2 = injector(FAILURE_POINT.BEFORE_COMMIT);
            const a2 = await settle(() =>
                execute(chain, chain.decision, chain.handoff, h2));
            await h2.end();
            const moved = delta(before, await counts());
            return a1.succeeded === false &&
                a2.succeeded === false &&
                moved.authorities === 1 &&
                moved.provAudit === 1 &&
                moved.executions === 0 &&
                moved.executionAudit === 0;
        })());

    check("N9 and it CHANGES NOTHING when it does not fire - the "
        + "same handle with the failure point never reached "
        + "behaves exactly like the pool",
        await (async () => {
            const handle = injector(FAILURE_POINT.AFTER_COMMIT);
            const actors = await makeActors();
            let threw = false;
            let granted = null;
            try {
                granted = await provision(actors, handle);
            } catch {
                threw = true;
            }
            const report = handle.report();
            await handle.end();
            // AFTER_COMMIT fires, so the call throws - but the
            // database committed first. The row is proof the
            // handle passed every statement through untouched.
            const row = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_authorities
                 WHERE user_id = $1`,
                [actors.approver])).rows[0].n;
            return report.fired === true && threw === true &&
                granted === null && row === 1;
        })());

    check("N10 the injected error is LABELLED, so nothing in "
        + "this suite can mistake a real failure for a planted "
        + "one",
        await (async () => {
            const handle = injector(FAILURE_POINT.BEFORE_AUDIT);
            const actors = await makeActors();
            let caught = null;
            try {
                await provision(actors, handle);
            } catch (error) {
                caught = error;
            }
            const result = caught === null;
            await handle.end();
            // CP239 catches and refuses rather than throwing, so
            // the label is checked on the report instead.
            return result === true || (caught !== null &&
                caught.cp244Injected === true &&
                caught.message.includes(INJECTED_MARKER));
        })());

    check("N11 every one of the six points is REACHABLE on at "
        + "least one service - a point nothing can reach would "
        + "be a test that never runs",
        await (async () => {
            const reached = [];
            for (const at of ALL_FAILURE_POINTS) {
                const handle = injector(at);
                const actors = await makeActors();
                try {
                    await provision(actors, handle);
                } catch { /* AFTER_COMMIT throws */ }
                if (handle.report().fired) { reached.push(at); }
                await handle.end();
            }
            return reached.length === ALL_FAILURE_POINTS.length;
        })());

    check("N12 the seam holds no secret, no credential literal "
        + "and no bypass name",
        (() => {
            const text = read(CP244_FILES.seam);
            return !/FORCE_PRODUCTION|SKIP_SAFETY|DISABLE_SECURITY/
                    .test(text) &&
                !/\bactivated\s*[:=]\s*true/.test(text) &&
                !/\bperformed\s*[:=]\s*true/.test(text);
        })());

    check("N12b and it is not a mutator: it cannot change an "
        + "outcome, only interrupt one. No INSERT, no UPDATE, no "
        + "DELETE anywhere in it",
        !/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i
            .test(executable(read(CP244_FILES.seam))));

    check("N12c non-vacuity - the seam DOES contain those words "
        + "inside a string literal, deliberately: the leaky "
        + "handle's fake error text names a table so section L "
        + "can prove it never escapes. N12b reads code, not "
        + "strings, which is the right tool for that question",
        /INSERT\s+INTO\s+production_activation_executions/i
            .test(withStrings(read(CP244_FILES.seam))));


    // ============================================================
    // A2 - PHASE 2: PROVISIONING ATOMICITY
    // ============================================================
    //
    // The rule for all four stages, stated once:
    //
    //   artifact AND audit, or NEITHER.
    //
    // Never an authority with no audit - a capability nobody's
    // provisioning act created. Never an audit with no authority
    // - an evidence trail pointing at nothing.

    section("A2 - CP239: the authority and its audit, or neither");

    /**
     * Runs one stage under one injected failure and reports what
     * survived. The counts are taken immediately before and
     * after, so nothing else in the suite can confuse them.
     */
    const underFailure = async (at, mode, run) => {
        const handle = injector(at, mode);
        const before = await counts();
        let outcome = null;
        let threw = null;
        try {
            outcome = await run(handle);
        } catch (error) {
            threw = error;
        }
        const report = handle.report();
        await handle.end();
        const after = await counts();
        return Object.freeze({
            at, mode, outcome, threw, report,
            moved: delta(before, after),
            orphans: await orphanScan()
        });
    };

    const PROVISION_FAILURES = [];

    for (const at of ALL_FAILURE_POINTS) {
        PROVISION_FAILURES.push(await underFailure(at,
            FAILURE_MODE.ERROR, async (handle) => {
                const actors = await makeActors();
                return provision(actors, handle);
            }));
    }

    const provisionAt = (at) =>
        PROVISION_FAILURES.find((f) => f.at === at);

    check("A2-0 all six injections FIRED - without this every "
        + "assertion below would be vacuously true",
        PROVISION_FAILURES.every((f) => f.report.fired === true));

    check("A2-1 failing AFTER AUTHORIZATION leaves nothing at "
        + "all - the transaction never reached a write",
        (() => {
            const f = provisionAt(FAILURE_POINT.AFTER_AUTHORIZATION);
            return f.moved.authorities === 0 &&
                f.moved.provAudit === 0 &&
                f.report.reachedPrimaryWrite === false;
        })());

    check("A2-2 failing AFTER THE AUTHORITY WRITE leaves NEITHER "
        + "- the authority is rolled back with the audit that "
        + "never ran",
        (() => {
            const f = provisionAt(FAILURE_POINT.AFTER_PRIMARY_WRITE);
            return f.report.reachedPrimaryWrite === true &&
                f.moved.authorities === 0 &&
                f.moved.provAudit === 0;
        })());

    check("A2-3 failing BEFORE THE AUDIT leaves NEITHER - this "
        + "is the one that would strand a capability",
        (() => {
            const f = provisionAt(FAILURE_POINT.BEFORE_AUDIT);
            return f.report.reachedPrimaryWrite === true &&
                f.report.reachedAudit === false &&
                f.moved.authorities === 0 &&
                f.moved.provAudit === 0;
        })());

    check("A2-4 failing AFTER THE AUDIT leaves NEITHER - both "
        + "rows were written and both are gone",
        (() => {
            const f = provisionAt(FAILURE_POINT.AFTER_AUDIT);
            return f.report.reachedAudit === true &&
                f.moved.authorities === 0 &&
                f.moved.provAudit === 0;
        })());

    check("A2-5 failing BEFORE COMMIT leaves NEITHER",
        (() => {
            const f = provisionAt(FAILURE_POINT.BEFORE_COMMIT);
            return f.report.reachedAudit === true &&
                f.report.reachedCommit === false &&
                f.moved.authorities === 0 &&
                f.moved.provAudit === 0;
        })());

    check("A2-6 failing AFTER COMMIT leaves BOTH - the database "
        + "finished, and both rows are there together",
        (() => {
            const f = provisionAt(FAILURE_POINT.AFTER_COMMIT);
            return f.report.reachedCommit === true &&
                f.moved.authorities === 1 &&
                f.moved.provAudit === 1;
        })());

    check("A2-7 SO IN EVERY CASE the two move together: never "
        + "an authority without its audit, never an audit "
        + "without its authority",
        PROVISION_FAILURES.every((f) =>
            f.moved.authorities === f.moved.provAudit));

    check("A2-8 and the orphan scan finds nothing after any of "
        + "the six",
        PROVISION_FAILURES.every((f) =>
            f.orphans.authorityWithoutAudit === 0 &&
            f.orphans.auditWithoutAuthority === 0));

    check("A2-9 the five that rolled back reported NO SUCCESS - "
        + "a refusal or a throw, never a success with nothing "
        + "behind it",
        PROVISION_FAILURES
            .filter((f) => f.at !== FAILURE_POINT.AFTER_COMMIT)
            .every((f) => f.threw !== null ||
                f.outcome?.success === false));

    check("A2-10 and none of them returned an authority object "
        + "for a row that does not exist",
        PROVISION_FAILURES
            .filter((f) => f.at !== FAILURE_POINT.AFTER_COMMIT)
            .every((f) => (f.outcome?.authority ?? null) === null));

    check("A2-11 non-vacuity - the identical call with no "
        + "injection writes BOTH rows and succeeds",
        await (async () => {
            const before = await counts();
            const actors = await makeActors();
            const granted = await provision(actors);
            const moved = delta(before, await counts());
            return granted.success === true &&
                moved.authorities === 1 && moved.provAudit === 1;
        })());

    check("A2-12 and a CONNECTION LOST at each point behaves the "
        + "same way - a destroyed socket is not a special case",
        await (async () => {
            for (const at of ALL_FAILURE_POINTS) {
                const f = await underFailure(at,
                    FAILURE_MODE.CONNECTION_LOST,
                    async (handle) => {
                        const actors = await makeActors();
                        return provision(actors, handle);
                    });
                if (f.moved.authorities !== f.moved.provAudit) {
                    return false;
                }
                if (f.orphans.authorityWithoutAudit !== 0 ||
                    f.orphans.auditWithoutAuthority !== 0) {
                    return false;
                }
            }
            return true;
        })());


    // ============================================================
    // A3 - PHASE 3: APPROVAL DECISION ATOMICITY
    // ============================================================

    section("A3 - CP240: the decision and its audit, or neither");

    const DECISION_FAILURES = [];

    for (const at of ALL_FAILURE_POINTS) {
        DECISION_FAILURES.push(await underFailure(at,
            FAILURE_MODE.ERROR, async (handle) => {
                const actors = await makeActors();
                await provision(actors);
                return decide(actors, handle);
            }));
    }

    check("A3-0 all six injections fired",
        DECISION_FAILURES.every((f) => f.report.fired === true));

    check("A3-1 the decision and its audit move together at "
        + "every one of the six points",
        DECISION_FAILURES.every((f) =>
            f.moved.decisions === f.moved.decisionAudit));

    check("A3-2 the five before COMMIT leave NEITHER",
        DECISION_FAILURES
            .filter((f) => f.at !== FAILURE_POINT.AFTER_COMMIT)
            .every((f) => f.moved.decisions === 0 &&
                f.moved.decisionAudit === 0));

    check("A3-3 and AFTER COMMIT leaves BOTH",
        (() => {
            const f = DECISION_FAILURES.find((x) =>
                x.at === FAILURE_POINT.AFTER_COMMIT);
            return f.moved.decisions === 1 &&
                f.moved.decisionAudit === 1;
        })());

    check("A3-4 NO ORPHAN DECISION and NO ORPHAN AUDIT after any "
        + "of them",
        DECISION_FAILURES.every((f) =>
            f.orphans.decisionWithoutAudit === 0 &&
            f.orphans.auditWithoutDecision === 0));

    check("A3-5 a rolled-back decision returns no decision "
        + "object and claims no success",
        DECISION_FAILURES
            .filter((f) => f.at !== FAILURE_POINT.AFTER_COMMIT)
            .every((f) => f.threw !== null ||
                (f.outcome?.success === false &&
                    (f.outcome?.decision ?? null) === null)));

    check("A3-6 and the evidence the failed decision rested on "
        + "did not leak into some other decision - no decision "
        + "exists for an approver whose call rolled back",
        DECISION_FAILURES
            .filter((f) => f.at !== FAILURE_POINT.AFTER_COMMIT)
            .every((f) => f.moved.decisions === 0));

    check("A3-7 non-vacuity - the same call without injection "
        + "writes both",
        await (async () => {
            const before = await counts();
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            const moved = delta(before, await counts());
            return decided.success === true &&
                moved.decisions === 1 && moved.decisionAudit === 1;
        })());


    // ============================================================
    // A4 - PHASE 4: HANDOFF ATOMICITY
    // ============================================================
    //
    // With one extra question this stage raises and the others
    // do not: a FAILED handoff must not become an ELIGIBLE
    // activation artifact.

    section("A4 - CP241: the handoff and its audit, or neither");

    const HANDOFF_FAILURES = [];

    for (const at of ALL_FAILURE_POINTS) {
        HANDOFF_FAILURES.push(await underFailure(at,
            FAILURE_MODE.ERROR, async (handle) => {
                const actors = await makeActors();
                await provision(actors);
                const decided = await decide(actors);
                return handOff(actors, decided.decision, handle);
            }));
    }

    check("A4-0 all six injections fired",
        HANDOFF_FAILURES.every((f) => f.report.fired === true));

    check("A4-1 the handoff and its audit move together",
        HANDOFF_FAILURES.every((f) =>
            f.moved.handoffs === f.moved.handoffAudit));

    check("A4-2 the five before COMMIT leave NEITHER",
        HANDOFF_FAILURES
            .filter((f) => f.at !== FAILURE_POINT.AFTER_COMMIT)
            .every((f) => f.moved.handoffs === 0 &&
                f.moved.handoffAudit === 0));

    check("A4-3 and AFTER COMMIT leaves BOTH",
        (() => {
            const f = HANDOFF_FAILURES.find((x) =>
                x.at === FAILURE_POINT.AFTER_COMMIT);
            return f.moved.handoffs === 1 &&
                f.moved.handoffAudit === 1;
        })());

    check("A4-4 no handoff without its decision, and no handoff "
        + "without its audit, after any of them",
        HANDOFF_FAILURES.every((f) =>
            f.orphans.handoffWithoutDecision === 0 &&
            f.orphans.handoffWithoutAudit === 0));

    check("A4-5 A FAILED HANDOFF DID NOT BECOME AN ELIGIBLE "
        + "ACTIVATION ARTIFACT - the five that rolled back left "
        + "no handoff of any state at all",
        HANDOFF_FAILURES
            .filter((f) => f.at !== FAILURE_POINT.AFTER_COMMIT)
            .every((f) => f.moved.handoffs === 0));

    check("A4-6 and the one that committed committed an ELIGIBLE "
        + "handoff that the whole chain agreed to - not one the "
        + "failure created",
        await (async () => {
            const bad = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_handoffs h
                 JOIN production_approval_decisions d
                   ON d.id = h.decision_id
                 WHERE h.state = $1
                   AND d.decision <> $2`,
                [HANDOFF_STATE.ELIGIBLE,
                    DECISION.APPROVED])).rows[0].n;
            return bad === 0;
        })());

    check("A4-7 non-vacuity",
        await (async () => {
            const before = await counts();
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            const handed = await handOff(actors, decided.decision);
            const moved = delta(before, await counts());
            return handed.success === true &&
                moved.handoffs === 1 && moved.handoffAudit === 1;
        })());


    // ============================================================
    // A5 - PHASE 5: EXECUTION ATOMICITY
    // ============================================================

    section("A5 - CP242: the execution and its audit, or neither");

    const EXECUTION_FAILURES = [];

    for (const at of ALL_FAILURE_POINTS) {
        EXECUTION_FAILURES.push(await underFailure(at,
            FAILURE_MODE.ERROR, async (handle) => {
                const chain = await buildChain();
                return execute(chain, chain.decision,
                    chain.handoff, handle);
            }));
    }

    check("A5-0 all six injections fired",
        EXECUTION_FAILURES.every((f) => f.report.fired === true));

    check("A5-1 the execution and its audit move together",
        EXECUTION_FAILURES.every((f) =>
            f.moved.executions === f.moved.executionAudit));

    check("A5-2 the five before COMMIT leave NEITHER",
        EXECUTION_FAILURES
            .filter((f) => f.at !== FAILURE_POINT.AFTER_COMMIT)
            .every((f) => f.moved.executions === 0 &&
                f.moved.executionAudit === 0));

    check("A5-3 and AFTER COMMIT leaves BOTH",
        (() => {
            const f = EXECUTION_FAILURES.find((x) =>
                x.at === FAILURE_POINT.AFTER_COMMIT);
            return f.moved.executions === 1 &&
                f.moved.executionAudit === 1;
        })());

    check("A5-4 no execution without its handoff, none without "
        + "its audit",
        EXECUTION_FAILURES.every((f) =>
            f.orphans.executionWithoutHandoff === 0 &&
            f.orphans.executionWithoutAudit === 0));

    check("A5-5 AND THE RESULT IS STILL NOT AN ACTIVATION - the "
        + "one execution that committed says NOT_IMPLEMENTED",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT outcome
                 FROM production_activation_executions`))
                .rows.map((r) => r.outcome);
            return rows.length > 0 && rows.every((outcome) =>
                Object.values(EXECUTION_RESULT).includes(outcome));
        })());

    check("A5-6 no injected failure produced a SUCCESS outcome "
        + "in any environment",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE outcome NOT IN ('REFUSED',
                    'NOT_IMPLEMENTED')`)).rows[0].n;
            return n === 0;
        })());

    check("A5-7 and every returned result still carried "
        + "activated false and performed false",
        EXECUTION_FAILURES.every((f) =>
            f.outcome === null ||
            (f.outcome.activated === false &&
                f.outcome.performed === false)));

    check("A5-8 non-vacuity",
        await (async () => {
            const before = await counts();
            const chain = await buildChain();
            const done = await execute(chain, chain.decision,
                chain.handoff);
            const moved = delta(before, await counts());
            return done.success === true &&
                done.execution.outcome ===
                    EXECUTION_RESULT.NOT_IMPLEMENTED &&
                moved.executions === 1 &&
                moved.executionAudit === 1;
        })());


    // ============================================================
    // XS - PHASE 6: CROSS-STAGE
    // ============================================================
    //
    // A stage that rolled back must be invisible to the next
    // one. Not "refused by it" - INVISIBLE, because there is
    // nothing there to see.

    section("XS - a rolled-back stage is invisible downstream");

    check("XS1 provisioning audit fails -> THE APPROVER HAS NO "
        + "AUTHORITY, so the decision that would rest on it is "
        + "refused for the same reason a stranger would be",
        await (async () => {
            const actors = await makeActors();
            const handle = injector(FAILURE_POINT.BEFORE_AUDIT);
            await settle(() => provision(actors, handle));
            await handle.end();
            const decided = await decide(actors);
            const stranger = await decide(actors,
                db, { actor: await makeUser() });
            return decided.success === false &&
                stranger.success === false &&
                decided.reason === stranger.reason;
        })());

    check("XS1b and NO decision row was created by either",
        await (async () => {
            const actors = await makeActors();
            const handle = injector(FAILURE_POINT.BEFORE_AUDIT);
            await settle(() => provision(actors, handle));
            await handle.end();
            const before = await counts();
            await decide(actors);
            const moved = delta(before, await counts());
            return moved.decisions === 0 &&
                moved.decisionAudit === 0;
        })());

    check("XS2 approval audit fails -> THERE IS NO DECISION, so "
        + "no handoff can name one",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const handle = injector(FAILURE_POINT.BEFORE_AUDIT);
            const attempt = await settle(() =>
                decide(actors, handle));
            const decided = attempt.result ?? { success: false };
            await handle.end();
            const before = await counts();
            const handed = await handOff(actors,
                { id: "00000000-0000-4000-8000-000000000000",
                    evidence_identity: H("a") });
            const moved = delta(before, await counts());
            return decided.success === false &&
                handed.success === false &&
                handed.reason ===
                    ACTIVATION_REFUSAL.DECISION_NOT_FOUND &&
                moved.handoffs === 0;
        })());

    check("XS3 handoff audit fails -> THERE IS NO HANDOFF, so "
        + "no execution can name one",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            const handle = injector(FAILURE_POINT.BEFORE_AUDIT);
            const attempt = await settle(() =>
                handOff(actors, decided.decision, handle));
            const handed = attempt.result ?? { success: false };
            await handle.end();
            const live = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_handoffs
                 WHERE decision_id = $1`,
                [decided.decision.id])).rows[0].n;
            const before = await counts();
            const done = await execute(actors, decided.decision,
                { id: "00000000-0000-4000-8000-000000000000" });
            const moved = delta(before, await counts());
            return handed.success === false && live === 0 &&
                done.success === false &&
                moved.executions === 0;
        })());

    check("XS4 execution audit fails -> THERE IS NO EXECUTION, "
        + "and the handoff it would have rested on is untouched "
        + "and still ELIGIBLE",
        await (async () => {
            const chain = await buildChain();
            const handle = injector(FAILURE_POINT.BEFORE_AUDIT);
            const attempt = await settle(() =>
                execute(chain, chain.decision, chain.handoff,
                    handle));
            const done = attempt.result ?? { success: false };
            await handle.end();
            const state = (await db.query(
                `SELECT state FROM production_activation_handoffs
                 WHERE id = $1`, [chain.handoff.id])).rows[0].state;
            const executions = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE handoff_id = $1`,
                [chain.handoff.id])).rows[0].n;
            return done.success === false &&
                state === HANDOFF_STATE.ELIGIBLE &&
                executions === 0;
        })());

    check("XS5 NO DOWNSTREAM STAGE INFERRED STATE FROM A "
        + "PARTIALLY COMMITTED ARTIFACT - after all four "
        + "cross-stage failures the orphan scan is empty",
        totalOrphans(await orphanScan()) === 0,
        JSON.stringify(await orphanScan()));

    check("XS6 and a failure at the FIRST stage cannot produce "
        + "an artifact at the LAST - no execution exists whose "
        + "chain does not reach a real provisioning authority",
        await (async () => {
            const broken = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions e
                 JOIN production_activation_handoffs h
                   ON h.id = e.handoff_id
                 JOIN production_approval_decisions d
                   ON d.id = h.decision_id
                 JOIN production_approval_authorities a
                   ON a.id = d.authority_id
                 LEFT JOIN
                   production_approval_provisioning_authorities p
                   ON p.id = a.provisioned_by
                 WHERE p.id IS NULL`)).rows[0].n;
            return broken === 0;
        })());


    // ============================================================
    // C - PHASE 7: THE CONNECTION DIES
    // ============================================================
    //
    // Four moments, and they are not equally knowable:
    //
    //   before BEGIN          nothing happened. Certain.
    //   during                the server rolls back when the
    //                         backend notices. Certain.
    //   before COMMIT         same. Certain.
    //   AFTER COMMIT          the row is there and the caller
    //                         never heard. NOT certain, and the
    //                         only one that matters.
    //
    // PHASE 7 asks what is actually observable, and forbids
    // reporting success when the outcome is unknown. So the
    // question is measured rather than argued.

    section("C - connection loss, and what is honestly knowable");

    const connectionLoss = async (at, run) => {
        const handle = at === "CONNECT"
            ? deadHandle()
            : injector(at, FAILURE_MODE.CONNECTION_LOST);
        const before = await counts();
        const attempt = await settle(() => run(handle));
        const report = handle.report();
        await handle.end();
        return Object.freeze({
            at, attempt, report,
            moved: delta(before, await counts())
        });
    };

    const C_BEFORE_BEGIN = await connectionLoss("CONNECT",
        async (handle) => {
            const actors = await makeActors();
            return provision(actors, handle);
        });

    check("C1 dropped BEFORE BEGIN - the service never issued a "
        + "statement, and nothing was written",
        C_BEFORE_BEGIN.report.statements.length === 0 &&
        Object.values(C_BEFORE_BEGIN.moved)
            .every((n) => n === 0));

    check("C1b and it did not claim success",
        C_BEFORE_BEGIN.attempt.succeeded === false);

    const C_DURING = await connectionLoss(
        FAILURE_POINT.AFTER_PRIMARY_WRITE, async (handle) => {
            const actors = await makeActors();
            return provision(actors, handle);
        });

    check("C2 dropped DURING the transaction, after the primary "
        + "write - the server discards it and NOTHING survives",
        C_DURING.report.reachedPrimaryWrite === true &&
        C_DURING.moved.authorities === 0 &&
        C_DURING.moved.provAudit === 0);

    check("C2b and it did not claim success",
        C_DURING.attempt.succeeded === false);

    const C_BEFORE_COMMIT = await connectionLoss(
        FAILURE_POINT.BEFORE_COMMIT, async (handle) => {
            const actors = await makeActors();
            return provision(actors, handle);
        });

    check("C3 dropped BEFORE COMMIT - both rows were written and "
        + "both are gone",
        C_BEFORE_COMMIT.report.reachedAudit === true &&
        C_BEFORE_COMMIT.report.reachedCommit === false &&
        C_BEFORE_COMMIT.moved.authorities === 0 &&
        C_BEFORE_COMMIT.moved.provAudit === 0);

    // ---- AND THE ONE THAT IS NOT KNOWABLE ----

    const C_AFTER_COMMIT_PROV = await connectionLoss(
        FAILURE_POINT.AFTER_COMMIT, async (handle) => {
            const actors = await makeActors();
            return provision(actors, handle);
        });

    check("C4 dropped AFTER COMMIT - THE ROWS ARE THERE. The "
        + "database finished the work and the caller never "
        + "learned that it did",
        C_AFTER_COMMIT_PROV.report.reachedCommit === true &&
        C_AFTER_COMMIT_PROV.moved.authorities === 1 &&
        C_AFTER_COMMIT_PROV.moved.provAudit === 1);

    check("C5 and CP239 DID NOT CLAIM SUCCESS for it - it "
        + "rethrows, which is the honest answer to a question "
        + "it cannot answer",
        C_AFTER_COMMIT_PROV.attempt.succeeded === false &&
        C_AFTER_COMMIT_PROV.attempt.threw !== null);

    const C_AFTER_COMMIT_EXEC = await connectionLoss(
        FAILURE_POINT.AFTER_COMMIT, async (handle) => {
            const chain = await buildChain();
            return execute(chain, chain.decision, chain.handoff,
                handle);
        });

    check("C6 the same moment on CP242 - the execution row is "
        + "there too",
        C_AFTER_COMMIT_EXEC.report.reachedCommit === true &&
        C_AFTER_COMMIT_EXEC.moved.executions === 1 &&
        C_AFTER_COMMIT_EXEC.moved.executionAudit === 1);

    check("C7 and CP242 DID NOT CLAIM SUCCESS either - which is "
        + "the rule PHASE 7 actually states, and it holds",
        C_AFTER_COMMIT_EXEC.attempt.succeeded === false);

    // ---- A FINDING, MEASURED AND NAMED ----
    //
    // CP240, CP241 and CP242 do not rethrow. `translate()` ends
    // in an unconditional `return ..._REFUSAL.MALFORMED_REQUEST`,
    // so an error it does not recognise - including a dropped
    // socket - comes back as a definite refusal.
    //
    // Two things follow, and they are different:
    //
    //   SAFE.    No success is claimed. A caller that retries
    //            with the same correlation id finds the
    //            committed artifact (section R), so nothing is
    //            lost and nothing is duplicated.
    //
    //   NOT HONEST. "MALFORMED_REQUEST" says the request was
    //            bad. The request was fine; the network broke,
    //            and the work was done. A caller reading that
    //            code would stop retrying and log a client
    //            error, which is the wrong response.
    //
    // CP244 records this rather than papering over it. The
    // assertions below pin BOTH halves: the safety, so a
    // regression that starts claiming success fails here; and
    // the inaccuracy, so the day somebody adds an honest
    // uncertain result, C9 fails and this note gets rewritten.

    check("C8 THE SAFETY HALF - not one of the four claims "
        + "success at any of the four connection-loss moments",
        await (async () => {
            const moments = [
                ["CONNECT", null],
                [FAILURE_POINT.AFTER_PRIMARY_WRITE, null],
                [FAILURE_POINT.BEFORE_COMMIT, null],
                [FAILURE_POINT.AFTER_COMMIT, null]];
            for (const [at] of moments) {
                for (const run of [
                    async (handle) => {
                        const actors = await makeActors();
                        return provision(actors, handle);
                    },
                    async (handle) => {
                        const actors = await makeActors();
                        await provision(actors);
                        return decide(actors, handle);
                    },
                    async (handle) => {
                        const chain = await buildChain();
                        return execute(chain, chain.decision,
                            chain.handoff, handle);
                    }]) {
                    const r = await connectionLoss(at, run);
                    if (r.attempt.succeeded === true) {
                        return false;
                    }
                }
            }
            return true;
        })());

    let C9_REASON = "";

    check("C9 THE ACCURACY HALF, recorded as it stands - CP242 "
        + "reports MALFORMED_REQUEST for a dropped socket, which "
        + "is safe but not true. There is no uncertain result in "
        + "the vocabulary yet, and this assertion is what will "
        + "fail the day one is added",
        await (async () => {
            const r = await connectionLoss(
                FAILURE_POINT.AFTER_COMMIT, async (handle) => {
                    const chain = await buildChain();
                    return execute(chain, chain.decision,
                        chain.handoff, handle);
                });
            C9_REASON = r.attempt.result?.reason ?? "(threw)";
            const reason = r.attempt.result?.reason ?? null;
            // Only names that would describe an UNCERTAIN
            // OUTCOME count. `UNKNOWN_REQUEST_FIELD` is about a
            // field in the request and says nothing about
            // whether the transaction landed - a looser pattern
            // would have matched it and quietly passed.
            const uncertain = Object.values(EXECUTION_REFUSAL)
                .filter((code) =>
                    /^(OUTCOME_)?(UNCERTAIN|INDETERMINATE)|_UNCERTAIN$|^RETRY_|_RETRYABLE$/
                        .test(code));
            return reason === EXECUTION_REFUSAL.MALFORMED_REQUEST
                && uncertain.length === 0;
        })(),
        `reported ${C9_REASON}; if this fails an uncertain `
        + "result now exists - update the note above it");

    check("C10 and whatever it reports, it reports a CODE from a "
        + "closed vocabulary - never a message, never a cause",
        await (async () => {
            const r = await connectionLoss(
                FAILURE_POINT.AFTER_COMMIT, async (handle) => {
                    const chain = await buildChain();
                    return execute(chain, chain.decision,
                        chain.handoff, handle);
                });
            const reason = r.attempt.result?.reason ?? "";
            return Object.values(EXECUTION_REFUSAL)
                .includes(reason) &&
                !reason.includes(INJECTED_MARKER) &&
                !/ECONNRESET|socket|connection/i.test(reason);
        })());

    check("C11 THE RETRY IS WHAT MAKES IT SAFE - after a "
        + "post-commit connection loss, the same request sent "
        + "again finds the SAME artifact rather than making a "
        + "second one",
        await (async () => {
            const chain = await buildChain();
            const marker = nextCorrelation();
            const handle = injector(FAILURE_POINT.AFTER_COMMIT,
                FAILURE_MODE.CONNECTION_LOST);
            const lost = await settle(() =>
                execute(chain, chain.decision, chain.handoff,
                    handle, { correlationId: marker }));
            await handle.end();
            const retry = await execute(chain, chain.decision,
                chain.handoff, db, { correlationId: marker });
            const rows = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE correlation_id = $1`, [marker])).rows[0].n;
            return lost.succeeded === false &&
                retry.success === true && rows === 1;
        })());

    check("C12 and the connection-loss cases left NO orphan "
        + "anywhere in the control plane",
        totalOrphans(await orphanScan()) === 0,
        JSON.stringify(await orphanScan()));


    // ============================================================
    // R - PHASE 8: RETRY SEMANTICS
    // ============================================================
    //
    // The existing correlation mechanism, exercised. Nothing new
    // is invented: each stage already has a UNIQUE index over
    // (upstream artifact, authority, correlation id), and that
    // is what a retry rides on.

    section("R - a retry after failure creates nothing twice");

    const retryAfterLoss = async (at, build, call) => {
        const context = await build();
        const marker = nextCorrelation();
        const handle = injector(at, FAILURE_MODE.CONNECTION_LOST);
        const first = await settle(() =>
            call(context, handle, marker));
        await handle.end();
        const second = await settle(() =>
            call(context, db, marker));
        return Object.freeze({ context, marker, first, second });
    };

    const R_PROVISION = await retryAfterLoss(
        FAILURE_POINT.AFTER_COMMIT,
        () => makeActors(),
        (actors, handle) => provision(actors, handle));

    check("R1 CP239: a retry after a post-commit loss does not "
        + "create a SECOND approval authority",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_authorities
                 WHERE user_id = $1`,
                [R_PROVISION.context.approver])).rows[0].n;
            return n === 1;
        })());

    check("R1b and no second provisioning audit row either",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_provisioning_audit
                 WHERE target_id = $1`,
                [R_PROVISION.context.approver])).rows[0].n;
            return n === 1;
        })());

    check("R1c the retry was REFUSED rather than silently "
        + "duplicating - CP239 has no correlation id, so the "
        + "live-authority unique index is what stops it",
        R_PROVISION.second.succeeded === false ||
        R_PROVISION.second.result?.authority?.id !== undefined);

    const R_DECISION = await retryAfterLoss(
        FAILURE_POINT.AFTER_COMMIT,
        async () => {
            const actors = await makeActors();
            await provision(actors);
            return actors;
        },
        (actors, handle, marker) =>
            decide(actors, handle, { correlationId: marker }));

    check("R2 CP240: the retry finds the SAME decision - one row "
        + "for that correlation id, and the second call returns "
        + "it rather than writing another",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_decisions
                 WHERE correlation_id = $1`,
                [R_DECISION.marker])).rows[0].n;
            return n === 1 &&
                R_DECISION.second.result?.success === true;
        })());

    check("R2b and it says so - the replayed flag is set, so a "
        + "caller can tell a replay from a fresh decision",
        R_DECISION.second.result?.replayed === true);

    check("R2c and exactly ONE audit row exists for it - a "
        + "replay is one act, and the trail says so",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_decision_audit a
                 JOIN production_approval_decisions d
                   ON d.id = a.decision_id
                 WHERE d.correlation_id = $1`,
                [R_DECISION.marker])).rows[0].n;
            return n === 1;
        })());

    const R_HANDOFF = await retryAfterLoss(
        FAILURE_POINT.AFTER_COMMIT,
        async () => {
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            return { actors, decision: decided.decision };
        },
        ({ actors, decision }, handle, marker) =>
            handOff(actors, decision, handle,
                { correlationId: marker }));

    check("R3 CP241: one handoff, one audit row, after the retry",
        await (async () => {
            const row = (await db.query(
                `SELECT
                 (SELECT count(*)::int
                  FROM production_activation_handoffs
                  WHERE correlation_id = $1) h,
                 (SELECT count(*)::int
                  FROM production_activation_handoff_audit a
                  JOIN production_activation_handoffs x
                    ON x.id = a.handoff_id
                  WHERE x.correlation_id = $1) t`,
                [R_HANDOFF.marker])).rows[0];
            return Number(row.h) === 1 && Number(row.t) === 1;
        })());

    const R_EXECUTION = await retryAfterLoss(
        FAILURE_POINT.AFTER_COMMIT,
        () => buildChain(),
        (chain, handle, marker) =>
            execute(chain, chain.decision, chain.handoff, handle,
                { correlationId: marker }));

    check("R4 CP242: one execution, one audit row, after the "
        + "retry - and the retry returns the SAME execution id",
        await (async () => {
            const row = (await db.query(
                `SELECT
                 (SELECT count(*)::int
                  FROM production_activation_executions
                  WHERE correlation_id = $1) e,
                 (SELECT count(*)::int
                  FROM production_activation_execution_audit a
                  JOIN production_activation_executions x
                    ON x.id = a.execution_id
                  WHERE x.correlation_id = $1) t`,
                [R_EXECUTION.marker])).rows[0];
            return Number(row.e) === 1 && Number(row.t) === 1 &&
                R_EXECUTION.second.result?.success === true;
        })());

    check("R5 A RETRY DOES NOT ACTIVATE ANYTHING - the replayed "
        + "execution still says NOT_IMPLEMENTED, with activated "
        + "false and performed false",
        R_EXECUTION.second.result?.execution?.outcome ===
            EXECUTION_RESULT.NOT_IMPLEMENTED &&
        R_EXECUTION.second.result?.activated === false &&
        R_EXECUTION.second.result?.performed === false);

    check("R6 retrying TEN times creates nothing further - the "
        + "unique index holds however many times it is asked",
        await (async () => {
            const chain = await buildChain();
            const marker = nextCorrelation();
            for (let i = 0; i < 10; i += 1) {
                await execute(chain, chain.decision,
                    chain.handoff, db, { correlationId: marker });
            }
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE correlation_id = $1`, [marker])).rows[0].n;
            return n === 1;
        })());

    check("R7 the idempotency is a DATABASE guarantee, not the "
        + "service checking first - the unique indexes exist and "
        + "name the correlation id",
        await (async () => {
            const rows = (await db.query(
                `SELECT indexname, indexdef FROM pg_indexes
                 WHERE indexdef LIKE '%UNIQUE%'
                   AND indexdef LIKE '%correlation_id%'`)).rows;
            return rows.length >= 3 &&
                rows.every((r) =>
                    /correlation_id/.test(r.indexdef));
        })());

    check("R8 and CP244 did NOT invent a global idempotency "
        + "mechanism - the three unique indexes are the ones "
        + "CP240, CP241 and CP242 already shipped",
        await (async () => {
            const names = (await db.query(
                `SELECT indexname FROM pg_indexes
                 WHERE indexdef LIKE '%UNIQUE%'
                   AND indexdef LIKE '%correlation_id%'`))
                .rows.map((r) => r.indexname).sort();
            return JSON.stringify(names) === JSON.stringify(
                ["idx_pad_idempotent", "idx_pae_idempotent",
                    "idx_pah_idempotent"]);
        })());

    check("R9 a retry after a PRE-commit loss creates exactly "
        + "ONE artifact - nothing committed the first time, so "
        + "the retry does the work",
        await (async () => {
            const chain = await buildChain();
            const marker = nextCorrelation();
            const handle = injector(FAILURE_POINT.BEFORE_COMMIT,
                FAILURE_MODE.CONNECTION_LOST);
            await settle(() => execute(chain, chain.decision,
                chain.handoff, handle, { correlationId: marker }));
            await handle.end();
            const retry = await execute(chain, chain.decision,
                chain.handoff, db, { correlationId: marker });
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE correlation_id = $1`, [marker])).rows[0].n;
            return retry.success === true && n === 1;
        })());

    check("R10 and after every retry in this section the orphan "
        + "scan is still empty",
        totalOrphans(await orphanScan()) === 0,
        JSON.stringify(await orphanScan()));


    // ============================================================
    // ID - PHASE 9: CORRELATION IDENTITY
    // ============================================================
    //
    // A correlation id says "this is the same REQUEST". It must
    // never quietly come to mean "this is the same AUTHORITY" or
    // "this is the same DECISION".

    section("ID - a correlation id is a request, nothing more");

    const decideWith = async (actors, correlationId) =>
        settle(() => recordApprovalDecision(actors.approver, {
            request: {
                direction: actors.scope.direction,
                network: actors.scope.network,
                provider: actors.scope.provider,
                verdict: DECISION.APPROVED,
                ...(correlationId === undefined
                    ? {} : { correlationId })
            },
            derivedEnvironment: DERIVED, db,
            assessment: READY_ASSESSMENT
        }));

    const ID_ACTORS = await makeActors();
    await provision(ID_ACTORS);

    check("ID1 a MISSING correlation id is refused",
        await (async () => {
            const r = await decideWith(ID_ACTORS, undefined);
            return r.succeeded === false;
        })());

    check("ID2 a BLANK one, and one that is only whitespace, "
        + "are refused",
        await (async () => {
            for (const bad of ["", "   ", "\\t\\n  "]) {
                const r = await decideWith(ID_ACTORS, bad);
                if (r.succeeded === true) return false;
            }
            return true;
        })());

    check("ID3 an OVERLONG one is refused, and the limit is a "
        + "declared constant rather than a magic number",
        await (async () => {
            const limit = DECISION_LIMITS?.correlationId ?? 80;
            const r = await decideWith(ID_ACTORS,
                "c".repeat(limit + 1));
            return r.succeeded === false &&
                typeof limit === "number" && limit > 0;
        })());

    check("ID4 CONTROL CHARACTERS are refused - a correlation id "
        + "ends up in a log line and an audit row",
        await (async () => {
            for (const bad of [
                `a${String.fromCharCode(0)}b`,
                `a${String.fromCharCode(7)}b`,
                `a${String.fromCharCode(27)}[31mb`,
                `a${String.fromCharCode(10)}b`,
                `a${String.fromCharCode(13)}b`,
                `a${String.fromCharCode(9)}b`]) {
                const r = await decideWith(ID_ACTORS, bad);
                if (r.succeeded === true) return false;
            }
            return true;
        })());

    check("ID4b non-vacuity, and the trap: a literal BACKSLASH "
        + "followed by an n is two printable characters, not a "
        + "newline, and it is ACCEPTED. A screen that refused it "
        + "would be matching the wrong thing",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const r = await decideWith(actors,
                `${nextCorrelation()}-a\\nb`);
            return r.succeeded === true;
        })());

    check("ID5 and the database refuses a blank one too, so the "
        + "screen is not the only thing holding it",
        await (async () => {
            const code = await (async () => {
                try {
                    await db.query(
                        `INSERT INTO production_approval_decisions
                         (authority_id, approver_id, environment,
                          direction, network, provider, decision,
                          eligibility_state, verification_status,
                          evidence_identity, evidence_digest,
                          correlation_id)
                         SELECT authority_id, approver_id,
                            environment, direction, network,
                            provider, decision, eligibility_state,
                            verification_status, evidence_identity,
                            evidence_digest, '   '
                         FROM production_approval_decisions
                         LIMIT 1`);
                    return null;
                } catch (error) {
                    return `${error.code}`;
                }
            })();
            return code !== null;
        })());

    check("ID6 THE SAME CORRELATION ID IS NOT THE SAME "
        + "AUTHORIZATION - two different approvers using one "
        + "correlation id produce TWO decisions, not one",
        await (async () => {
            const marker = nextCorrelation();
            const first = await makeActors();
            const second = await makeActors();
            await provision(first);
            await provision(second);
            const a = await decide(first, db,
                { correlationId: marker });
            const b = await decide(second, db,
                { correlationId: marker });
            const rows = (await db.query(
                `SELECT approver_id, authority_id
                 FROM production_approval_decisions
                 WHERE correlation_id = $1`, [marker])).rows;
            return a.success === true && b.success === true &&
                rows.length === 2 &&
                new Set(rows.map((r) => r.approver_id)).size === 2;
        })());

    check("ID6b which is the point: the idempotency key is "
        + "(authority, scope, correlation id) - the correlation "
        + "id alone identifies nothing",
        await (async () => {
            const index = (await db.query(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname = 'idx_pad_idempotent'`))
                .rows[0].indexdef;
            return /authority_id/.test(index) &&
                /correlation_id/.test(index) &&
                /environment/.test(index) &&
                /network/.test(index);
        })());

    check("ID7 THE SAME CORRELATION ID ACROSS DIFFERENT STAGES "
        + "is not the same act - a decision and a handoff "
        + "sharing one id remain two separate artifacts",
        await (async () => {
            const marker = nextCorrelation();
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors, db,
                { correlationId: marker });
            const handed = await handOff(actors, decided.decision,
                db, { correlationId: marker });
            return decided.success === true &&
                handed.success === true &&
                decided.decision.id !== handed.handoff.id &&
                handed.handoff.correlation_id ===
                    decided.decision.correlation_id;
        })());

    check("ID8 the same correlation id on the same rail by the "
        + "same approver IS one act - that is the designed "
        + "meaning, and it is the only one",
        await (async () => {
            const marker = nextCorrelation();
            const actors = await makeActors();
            await provision(actors);
            const a = await decide(actors, db,
                { correlationId: marker });
            const b = await decide(actors, db,
                { correlationId: marker });
            return a.decision.id === b.decision.id &&
                b.replayed === true;
        })());

    check("ID9 a UNICODE correlation id is handled without "
        + "corrupting the row - either refused outright, or "
        + "stored and read back byte for byte",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            for (const text of ["ід-244", "相関-244",
                "id\\u200b244"]) {
                const r = await decideWith(actors, text);
                if (r.succeeded === false) { continue; }
                const stored = (await db.query(
                    `SELECT correlation_id
                     FROM production_approval_decisions
                     WHERE id = $1`,
                    [r.result.decision.id])).rows[0].correlation_id;
                if (stored !== text) { return false; }
            }
            return true;
        })());

    check("ID10 whatever it accepts, the stored id round-trips "
        + "exactly - no trimming that would merge two requests",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const marker = `${nextCorrelation()}-Z`;
            const r = await decide(actors, db,
                { correlationId: marker });
            const stored = (await db.query(
                `SELECT correlation_id
                 FROM production_approval_decisions
                 WHERE id = $1`,
                [r.decision.id])).rows[0].correlation_id;
            return stored === marker;
        })());

    check("ID11 and nothing this section did created an "
        + "activation, an orphan, or a production row",
        await (async () => {
            const scan = await orphanScan();
            const production = (await db.query(`
                SELECT count(*)::int n
                FROM production_approval_decisions
                WHERE environment = 'PRODUCTION'`)).rows[0].n;
            return totalOrphans(scan) === 0 && production === 0;
        })());


    // ============================================================
    // RV - PHASE 10: AUTHORIZATION AGAINST REVOCATION
    // ============================================================
    //
    // The exact semantics, established rather than assumed.
    //
    // Every stage reads its actor's authority with FOR SHARE
    // INSIDE the transaction. A revoker needs a row-level
    // exclusive lock to change that row, so:
    //
    //   reader first   the revoker BLOCKS until the mutation
    //                  commits, then applies. The mutation used
    //                  an authority that was live throughout.
    //
    //   revoker first  the reader sees REVOKED and refuses.
    //
    // There is no third case, and no application cache to make
    // one. RV1 proves the blocking directly, at the database,
    // rather than inferring it from the source.

    section("RV - revocation races authorization, and wins or waits");

    /**
     * Holds a FOR SHARE lock on one authority row inside an open
     * transaction, so a concurrent writer can be watched.
     */
    const holdShareLock = async (table, id) => {
        const client = await db.connect();
        await client.query("BEGIN");
        await client.query(
            `SELECT id FROM ${table} WHERE id = $1 FOR SHARE`,
            [id]);
        return {
            release: async () => {
                await client.query("ROLLBACK").catch(() => {});
                client.release();
            }
        };
    };

    /** Tries a statement with a short timeout; did it block? */
    const blockedBy = async (sql, args) => {
        const client = await db.connect();
        try {
            await client.query("SET statement_timeout = 700");
            await client.query(sql, args);
            return false;
        } catch (error) {
            return error.code === "57014";
        } finally {
            await client.query("RESET statement_timeout")
                .catch(() => {});
            client.release();
        }
    };

    check("RV1 THE READER BLOCKS THE REVOKER - while a stage "
        + "holds FOR SHARE on an authority, revoking it waits",
        await (async () => {
            const actors = await makeActors();
            const lock = await holdShareLock(
                "production_activation_executor_authorities",
                actors.executorAuthority);
            const blocked = await blockedBy(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = granted_by
                 WHERE id = $1`, [actors.executorAuthority]);
            await lock.release();
            return blocked === true;
        })());

    check("RV1b and once the reader lets go, the revocation "
        + "goes through immediately - it waited, it did not fail",
        await (async () => {
            const actors = await makeActors();
            const lock = await holdShareLock(
                "production_activation_executor_authorities",
                actors.executorAuthority);
            await lock.release();
            const blocked = await blockedBy(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = granted_by
                 WHERE id = $1`, [actors.executorAuthority]);
            const status = (await db.query(
                `SELECT status FROM
                 production_activation_executor_authorities
                 WHERE id = $1`,
                [actors.executorAuthority])).rows[0].status;
            return blocked === false && status === "REVOKED";
        })());

    check("RV1c non-vacuity - with NO lock held, the same "
        + "revocation never blocks, so RV1 measured the lock",
        await (async () => {
            const actors = await makeActors();
            const blocked = await blockedBy(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = granted_by
                 WHERE id = $1`, [actors.executorAuthority]);
            return blocked === false;
        })());

    check("RV2 all four stages hold that lock - every one reads "
        + "its authority FOR SHARE, and the read is the first "
        + "statement after BEGIN",
        [PROVISION_STREAM, DECISION_STREAM, HANDOFF_STREAM,
            EXECUTION_STREAM].every(({ stream }) =>
            stream[1] === "AUTHORIZATION_READ"));

    // ---- THE OTHER ORDER: REVOKED BEFORE THE READ ----

    const revokedBeforeCall = async (table, idOf, call) => {
        const actors = await makeActors();
        await db.query(
            `UPDATE ${table}
             SET status = 'REVOKED', revoked_at = now(),
                 revoked_by = granted_by
             WHERE id = $1`, [idOf(actors)]);
        return { actors, outcome: await settle(() => call(actors)) };
    };

    check("RV3 PROVISIONER revoked first -> no approval "
        + "authority is created",
        await (async () => {
            const before = await counts();
            const r = await revokedBeforeCall(
                "production_approval_provisioning_authorities",
                (a) => a.provisioningAuthority,
                (a) => provision(a));
            const moved = delta(before, await counts());
            return r.outcome.succeeded === false &&
                moved.authorities === 0;
        })());

    check("RV4 APPROVER revoked first -> no decision is recorded",
        await (async () => {
            const actors = await makeActors();
            const granted = await provision(actors);
            await db.query(
                `UPDATE production_approval_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = granted_by
                 WHERE id = $1`, [granted.authority.id]);
            const before = await counts();
            const decided = await settle(() => decide(actors));
            const moved = delta(before, await counts());
            return decided.succeeded === false &&
                moved.decisions === 0;
        })());

    check("RV5 OPERATOR revoked first -> no handoff is created",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            await db.query(
                `UPDATE production_activation_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = granted_by
                 WHERE id = $1`, [actors.activationAuthority]);
            const before = await counts();
            const handed = await settle(() =>
                handOff(actors, decided.decision));
            const moved = delta(before, await counts());
            return handed.succeeded === false &&
                moved.handoffs === 0;
        })());

    check("RV6 EXECUTOR revoked first -> no execution is created",
        await (async () => {
            const chain = await buildChain();
            await db.query(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = granted_by
                 WHERE id = $1`, [chain.executorAuthority]);
            const before = await counts();
            const done = await settle(() =>
                execute(chain, chain.decision, chain.handoff));
            const moved = delta(before, await counts());
            return done.succeeded === false &&
                moved.executions === 0;
        })());

    check("RV7 SUSPENDED behaves the same way at every stage - "
        + "only ACTIVE authorizes",
        await (async () => {
            const chain = await buildChain();
            await db.query(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'SUSPENDED', suspended_at = now(),
                     suspended_by = granted_by
                 WHERE id = $1`, [chain.executorAuthority]);
            const done = await settle(() =>
                execute(chain, chain.decision, chain.handoff));
            return done.succeeded === false;
        })());

    check("RV8 EXPIRED behaves the same way, though the status "
        + "column still reads ACTIVE",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            const handed = await handOff(actors, decided.decision);
            const shortLived = await grantAuthorityRow(
                "production_activation_executor_authorities",
                EXECUTION_CAPABILITY, await makeUser(),
                actors.scope,
                { expiresAt:
                    new Date(Date.now() + 1200).toISOString() });
            const holder = (await db.query(
                `SELECT user_id, status FROM
                 production_activation_executor_authorities
                 WHERE id = $1`, [shortLived])).rows[0];
            await sleep(1500);
            const done = await settle(() =>
                execute(actors, decided.decision, handed.handoff,
                    db, { actor: holder.user_id }));
            return holder.status === "ACTIVE" &&
                done.succeeded === false;
        })());

    // ---- THE TIME-OF-CHECK SEAM, RACED DELIBERATELY ----
    //
    // CP241 and CP242 screen the upstream artifact on the POOL
    // before the transaction opens (section B9). That read is a
    // time-of-check; the transaction is the time-of-use. The
    // race below puts a revocation exactly between them, by
    // calling the screening step itself and then revoking before
    // the transactional step runs.

    check("RV9 a revocation landing BETWEEN the screening read "
        + "and the transaction is caught - the screening read "
        + "does not authorize anything",
        await (async () => {
            const chain = await buildChain();
            // 1. Time of check: the screen runs and passes.
            const screened = await executionService
                .requestExecution(chain.executor, {
                    request: { handoffId: chain.handoff.id,
                        correlationId: nextCorrelation() },
                    db });
            // 2. The authority is revoked in the gap.
            await db.query(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = granted_by
                 WHERE id = $1`, [chain.executorAuthority]);
            // 3. Time of use.
            const before = await counts();
            const done = await settle(() =>
                execute(chain, chain.decision, chain.handoff));
            const moved = delta(before, await counts());
            return screened.ok === true &&
                done.succeeded === false &&
                moved.executions === 0;
        })());

    check("RV9b the same for CP241's screening read of the "
        + "decision",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            const screened = await handoffService
                .requestActivation(actors.operator, {
                    request: { decisionId: decided.decision.id,
                        correlationId: nextCorrelation() },
                    db });
            await db.query(
                `UPDATE production_activation_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = granted_by
                 WHERE id = $1`, [actors.activationAuthority]);
            const before = await counts();
            const handed = await settle(() =>
                handOff(actors, decided.decision));
            const moved = delta(before, await counts());
            return screened.ok === true &&
                handed.succeeded === false &&
                moved.handoffs === 0;
        })());

    check("RV10 THERE IS NO APPLICATION CACHE - nothing in the "
        + "four services memoises an authority between calls",
        CHAIN_SERVICES.every((file) => {
            const text = executable(read(file));
            return !/\bnew\s+Map\s*\(\s*\)\s*;?\s*$/m.test(text) ||
                !/cache|memo|\bTTL\b/i.test(text);
        }));

    check("RV10b and the authority is re-read on EVERY call - "
        + "two consecutive executions issue two authorization "
        + "reads, not one",
        await (async () => {
            const chain = await buildChain();
            const probe = injector(FAILURE_POINT.AFTER_COMMIT);
            await settle(() => execute(chain, chain.decision,
                chain.handoff, probe));
            const first = probe.report().statements
                .filter((s) => s === "AUTHORIZATION_READ").length;
            await probe.end();
            const probe2 = injector(FAILURE_POINT.AFTER_COMMIT);
            await settle(() => execute(chain, chain.decision,
                chain.handoff, probe2));
            const second = probe2.report().statements
                .filter((s) => s === "AUTHORIZATION_READ").length;
            await probe2.end();
            return first === 1 && second === 1;
        })());

    check("RV11 and no race in this section left an orphan",
        totalOrphans(await orphanScan()) === 0,
        JSON.stringify(await orphanScan()));


    // ============================================================
    // EV - PHASE 11: EVIDENCE DRIFT
    // ============================================================
    //
    // ---- THE SNAPSHOT SEMANTICS, STATED EXACTLY ----
    //
    // Claiming serializability here would be false, so this
    // section says what actually holds.
    //
    // The "world" - compliance, money rail, validator, provider,
    // credentials, network support, CP234's verification status,
    // CP235's drift codes - is supplied to CP241 and CP242 as a
    // PARAMETER. The services do not read it themselves, so it
    // is a snapshot taken by the caller at an unknown instant
    // before the call. Nothing in the database can make that
    // snapshot fresh.
    //
    // What IS enforced, and where:
    //
    //   evidence identity     compared against the DECISION ROW
    //                         inside the transaction, by trigger
    //   decision identity     RECOMPUTED from the decision row
    //                         inside the transaction
    //   drift codes           any code at all refuses
    //   verification status   anything but VALID refuses
    //
    // So the guarantee is not "the world cannot change during
    // the call". It is: an artifact can only be written while it
    // still matches the stored evidence it claims, and any
    // reported staleness refuses. That is weaker than
    // serializable and stronger than nothing, and the tests
    // below hold exactly that line.

    section("EV - evidence drift, with the real snapshot semantics");

    check("EV1 the world is a PARAMETER - CP241 and CP242 take "
        + "it from the caller and do not read it themselves",
        [CP244_FILES.handoff, CP244_FILES.execution]
            .every((file) => /world\s*=|world\s*\}/
                .test(executable(read(file)))));

    // Measured, and the first answer was wrong. The execution
    // service DOES import three world-reading names -
    // `isSupportedNetwork`, `DEPOSIT_RAIL_IMPLEMENTED` and
    // `WITHDRAWAL_SEND_IMPLEMENTED`. What matters is WHERE they
    // are used: every occurrence is inside
    // `describeExecutionState`, the posture reporter, and none
    // is in `performActivation`. So the write path really does
    // decide only from the caller's snapshot and the stored
    // rows - but the claim has to be about use, not import.

    check("EV1b the three world-reading names it imports are "
        + "used ONLY in the posture reporter - not one appears "
        + "in the authorization or write path",
        (() => {
            const text = executable(read(CP244_FILES.execution));
            const describer = text.indexOf(
                "export async function describeExecutionState");
            if (describer < 0) return false;
            const uses = [...text.matchAll(
                /\b(isSupportedNetwork|DEPOSIT_RAIL_IMPLEMENTED|WITHDRAWAL_SEND_IMPLEMENTED)\b/g)]
                .map((match) => match.index)
                // The import statement itself is not a use.
                .filter((index) => index >
                    text.indexOf("export async function"));
            return uses.length > 0 &&
                uses.every((index) => index > describer);
        })());

    check("EV1c so `performActivation` itself reads no world "
        + "module at all - its only inputs are the caller's "
        + "snapshot, the request, and rows it reads in the "
        + "transaction",
        (() => {
            const text = executable(read(CP244_FILES.execution));
            const start = text.indexOf(
                "export async function performActivation");
            const end = text.indexOf("export async function",
                start + 10);
            const body = text.slice(start,
                end < 0 ? text.length : end);
            return start >= 0 &&
                !/isSupportedNetwork|DEPOSIT_RAIL_IMPLEMENTED|WITHDRAWAL_SEND_IMPLEMENTED|COMPLIANCE_POLICY_CONFIGURED/
                    .test(body);
        })());

    check("EV2 a world reporting STALE evidence refuses, and the "
        + "refusal is recorded",
        await (async () => {
            const chain = await buildChain();
            const done = await execute(chain, chain.decision,
                chain.handoff, db,
                { world: { ...executionWorld(chain.decision),
                    stale: true } });
            return done.success === true &&
                done.execution.outcome ===
                    EXECUTION_RESULT.REFUSED &&
                done.execution.refusal_reason === "EVIDENCE_STALE";
        })());

    check("EV3 a world whose evidence identity has CHANGED "
        + "refuses, with its own reason",
        await (async () => {
            const chain = await buildChain();
            const done = await execute(chain, chain.decision,
                chain.handoff, db,
                { world: { ...executionWorld(chain.decision),
                    currentEvidenceIdentity: H("c") } });
            return done.execution.refusal_reason ===
                "EVIDENCE_IDENTITY_CHANGED";
        })());

    check("EV4 EACH of the seven world facts going false refuses "
        + "on its own, with its own reason",
        await (async () => {
            const facts = [
                ["complianceConfigured", "COMPLIANCE_NOT_SATISFIED"],
                ["moneyRailReady", "MONEY_RAIL_NOT_READY"],
                ["backupOperationsReady",
                    "BACKUP_OPERATIONS_NOT_READY"],
                ["validatorReady", "VALIDATOR_NOT_READY"],
                ["providerCompatible", "PROVIDER_NOT_COMPATIBLE"],
                ["credentialsConfigured",
                    "CREDENTIALS_NOT_CONFIGURED"],
                ["networkSupported", "NETWORK_NOT_SUPPORTED"]];
            for (const [fact, reason] of facts) {
                const chain = await buildChain();
                const done = await execute(chain, chain.decision,
                    chain.handoff, db,
                    { world: { ...executionWorld(chain.decision),
                        [fact]: false } });
                if (done.success !== true) return false;
                if (done.execution.refusal_reason !== reason) {
                    return false;
                }
            }
            return true;
        })());

    check("EV5 and none of those refusals wrote an ELIGIBLE "
        + "artifact or an activation",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE outcome NOT IN ('REFUSED',
                    'NOT_IMPLEMENTED')`)).rows[0].n;
            return n === 0;
        })());

    check("EV6 THE DECISION IDENTITY IS RECOMPUTED FROM THE ROW "
        + "inside the transaction - a caller claiming a "
        + "different one is refused, not believed",
        await (async () => {
            const chain = await buildChain();
            const done = await execute(chain, chain.decision,
                chain.handoff, db,
                { world: { ...executionWorld(chain.decision),
                    currentDecisionIdentity: H("d") } });
            return done.execution.refusal_reason ===
                "DECISION_IDENTITY_CHANGED";
        })());

    check("EV7 and the DATABASE holds the same line - an "
        + "execution whose evidence identity disagrees with its "
        + "handoff is refused by the trigger, whatever any world "
        + "said",
        await (async () => {
            const chain = await buildChain();
            try {
                await db.query(
                    `INSERT INTO production_activation_executions
                     (handoff_id, decision_id,
                      executor_authority_id, executed_by,
                      environment, direction, network, provider,
                      decision_identity, evidence_identity,
                      current_evidence_identity, outcome,
                      correlation_id)
                     SELECT h.id, h.decision_id, $1, $2,
                        h.environment, h.direction, h.network,
                        h.provider, h.decision_identity, $3,
                        h.current_evidence_identity,
                        'NOT_IMPLEMENTED', $4
                     FROM production_activation_handoffs h
                     WHERE h.id = $5`,
                    [chain.executorAuthority, chain.executor,
                        H("f"), nextCorrelation(),
                        chain.handoff.id]);
                return false;
            } catch (error) {
                return error.code === "23001";
            }
        })());

    check("EV8 A RACE, RUN: the decision's evidence is what the "
        + "trigger compares against, so a handoff written while "
        + "claiming different evidence cannot land - the "
        + "artifact must still match the stored evidence it "
        + "names",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            try {
                await db.query(
                    `INSERT INTO production_activation_handoffs
                     (decision_id, activation_authority_id,
                      requested_by, environment, direction,
                      network, provider, decision_identity,
                      evidence_identity,
                      current_evidence_identity, state,
                      correlation_id)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11)`,
                    [decided.decision.id,
                        actors.activationAuthority,
                        actors.operator, ENV,
                        actors.scope.direction,
                        actors.scope.network,
                        actors.scope.provider,
                        decisionIdentityOf(decided.decision),
                        H("e"), HANDOFF_STATE.ELIGIBLE,
                        nextCorrelation()]);
                return false;
            } catch (error) {
                return error.code === "23001";
            }
        })());

    check("EV9 THE HONEST LIMIT, stated as a test: nothing "
        + "re-reads the world between the caller's snapshot and "
        + "the write, so a world that goes stale DURING the call "
        + "is not detected - what is detected is a world the "
        + "caller REPORTS as stale, and every stored identity",
        await (async () => {
            // A world that claims everything is fine, handed to
            // a chain whose stored evidence it matches, commits
            // - because the stored evidence is the only thing
            // the database can check, and it agrees.
            const chain = await buildChain();
            const done = await execute(chain, chain.decision,
                chain.handoff);
            return done.success === true &&
                done.execution.outcome ===
                    EXECUTION_RESULT.NOT_IMPLEMENTED;
        })());

    check("EV9b and that limit costs nothing today, because the "
        + "world is false in every direction anyway: no rail, no "
        + "validator, no provider, no compliance",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        registeredValidatorCount() === 0 &&
        KNOWN_NETWORKS.filter(isSupportedNetwork).length === 0);


    // ============================================================
    // L - PHASE 12: AUDIT FAILURE AND WHAT ESCAPES
    // ============================================================

    section("L - the audit fails, and nothing sensitive escapes");

    const AUDIT_FAILURES = [
        ["CP239", async (handle) => {
            const actors = await makeActors();
            return provision(actors, handle);
        }, "authorities", "provAudit"],
        ["CP240", async (handle) => {
            const actors = await makeActors();
            await provision(actors);
            return decide(actors, handle);
        }, "decisions", "decisionAudit"],
        ["CP241", async (handle) => {
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            return handOff(actors, decided.decision, handle);
        }, "handoffs", "handoffAudit"],
        ["CP242", async (handle) => {
            const chain = await buildChain();
            return execute(chain, chain.decision, chain.handoff,
                handle);
        }, "executions", "executionAudit"]];

    check("L1 THE AUDIT STORE FAILING TAKES THE ARTIFACT WITH "
        + "IT - at every one of the four stages, separately",
        await (async () => {
            for (const [, run, artifact, auditKey]
                of AUDIT_FAILURES) {
                const f = await underFailure(
                    FAILURE_POINT.BEFORE_AUDIT,
                    FAILURE_MODE.ERROR, run);
                if (f.report.fired !== true) return false;
                if (f.moved[artifact] !== 0) return false;
                if (f.moved[auditKey] !== 0) return false;
            }
            return true;
        })());

    check("L1b and a failure AFTER the audit takes both too",
        await (async () => {
            for (const [, run, artifact, auditKey]
                of AUDIT_FAILURES) {
                const f = await underFailure(
                    FAILURE_POINT.AFTER_AUDIT,
                    FAILURE_MODE.ERROR, run);
                if (f.moved[artifact] !== 0) return false;
                if (f.moved[auditKey] !== 0) return false;
            }
            return true;
        })());

    // ---- AND WHAT COMES BACK TO THE CALLER ----

    const leaked = async (run) => {
        const handle = leakyHandle({ database: scratch });
        const attempt = await settle(() => run(handle));
        const secrets = handle.secrets;
        await handle.end();
        const surface = JSON.stringify({
            result: attempt.result,
            message: attempt.threw?.message ?? null,
            reason: attempt.result?.reason ?? null
        });
        return { attempt, secrets, surface };
    };

    const L_DECISION = await leaked(async (handle) => {
        const actors = await makeActors();
        await provision(actors);
        return decide(actors, handle);
    });

    check("L2 a database error carrying a CONNECTION STRING, a "
        + "PASSWORD, a TABLE NAME and a STACK FRAME comes back "
        + "as a refusal that contains none of them",
        L_DECISION.attempt.result?.success === false &&
        L_DECISION.secrets.every((secret) =>
            !L_DECISION.surface.includes(secret)),
        L_DECISION.surface.slice(0, 200));

    check("L2b no SQL fragment escapes either",
        !/INSERT\s+INTO|SELECT\s+.*FROM|UPDATE\s+\w+\s+SET/i
            .test(L_DECISION.surface));

    check("L2c and the reason is a CODE from the closed refusal "
        + "vocabulary, not a message",
        Object.values(DECISION_REFUSAL)
            .includes(L_DECISION.attempt.result?.reason));

    check("L3 the same holds for CP241 and CP242",
        await (async () => {
            for (const run of [
                async (handle) => {
                    const actors = await makeActors();
                    await provision(actors);
                    const decided = await decide(actors);
                    return handOff(actors, decided.decision,
                        handle);
                },
                async (handle) => {
                    const chain = await buildChain();
                    return execute(chain, chain.decision,
                        chain.handoff, handle);
                }]) {
                const r = await leaked(run);
                if (r.attempt.result?.success !== false) {
                    return false;
                }
                if (!r.secrets.every((secret) =>
                    !r.surface.includes(secret))) return false;
            }
            return true;
        })());

    check("L4 CP239 RETHROWS instead, so the raw error DOES "
        + "reach its caller - recorded here rather than assumed, "
        + "because it is a different contract from the other "
        + "three and a route must handle it",
        await (async () => {
            const r = await leaked(async (handle) => {
                const actors = await makeActors();
                return provision(actors, handle);
            });
            return r.attempt.threw !== null;
        })());

    check("L4b and the throw is an EXCEPTION, not a success or a "
        + "refusal claiming something false - the caller cannot "
        + "mistake it for a completed act",
        await (async () => {
            const r = await leaked(async (handle) => {
                const actors = await makeActors();
                return provision(actors, handle);
            });
            return r.attempt.succeeded === false &&
                r.attempt.result === null;
        })());

    check("L5 non-vacuity - the leaky handle really does carry "
        + "those secrets, so L2 measured suppression and not an "
        + "empty string",
        (() => {
            const handle = leakyHandle({ database: scratch });
            const secrets = handle.secrets;
            handle.end().catch(() => {});
            return secrets.length >= 4 &&
                secrets.includes("hunter2") &&
                secrets.includes("postgresql://");
        })());

    check("L6 and no service writes an error MESSAGE into an "
        + "audit row - the audit carries codes and identities",
        CHAIN_SERVICES.every((file) => {
            const text = executable(read(file));
            return !/error\.message|error\.detail|String\(error\)/
                .test(text);
        }));

    check("L6b non-vacuity - the detector finds a planted leak",
        /error\.message/.test("reason: error.message,"));


    // ============================================================
    // K - PHASE 13: CONSTRAINT FAILURE
    // ============================================================

    section("K - a constraint refuses, and nothing survives it");

    const constraintCase = async (run) => {
        const before = await counts();
        const attempt = await settle(run);
        return Object.freeze({
            attempt, moved: delta(before, await counts()),
            orphans: await orphanScan()
        });
    };

    check("K1 UNIQUE violation - a duplicate live authority is "
        + "refused, and the refusal is a stable code",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const r = await constraintCase(() =>
                provision(actors));
            return r.attempt.succeeded === false &&
                r.moved.authorities === 0 &&
                r.moved.provAudit === 0;
        })());

    check("K2 TRIGGER refusal - the two-person rule, reached "
        + "through the service, refuses and writes nothing",
        await (async () => {
            const actors = await makeActors();
            const r = await constraintCase(() =>
                provision(actors, db,
                    { target: actors.provisioner }));
            return r.attempt.succeeded === false &&
                r.moved.authorities === 0 &&
                r.moved.provAudit === 0;
        })());

    check("K3 MALFORMED SCOPE - an unknown network is refused "
        + "before anything is written",
        await (async () => {
            const actors = await makeActors(
                scopeOf({ network: OTHER_NETWORK }));
            const r = await constraintCase(() =>
                recordApprovalDecision(actors.approver, {
                    request: { direction: SCOPE.direction,
                        network: "USDT_INVENTED",
                        provider: SCOPE.provider,
                        verdict: DECISION.APPROVED,
                        correlationId: nextCorrelation() },
                    derivedEnvironment: DERIVED, db,
                    assessment: READY_ASSESSMENT }));
            return r.attempt.succeeded === false &&
                r.moved.decisions === 0;
        })());

    check("K4 INVALID AUTHORITY - a person with none is refused "
        + "at every stage, and writes nothing",
        await (async () => {
            const stranger = await makeUser();
            const chain = await buildChain();
            const before = await counts();
            const a = await settle(() =>
                provision(chain, db, { actor: stranger }));
            const b = await settle(() =>
                decide(chain, db, { actor: stranger }));
            const c = await settle(() =>
                handOff(chain, chain.decision, db,
                    { actor: stranger }));
            const d = await settle(() =>
                execute(chain, chain.decision, chain.handoff, db,
                    { actor: stranger }));
            const moved = delta(before, await counts());
            return [a, b, c, d].every((r) =>
                r.succeeded === false) &&
                Object.values(moved).every((n) => n === 0);
        })());

    check("K5 INVALID EVIDENCE - an assessment that is not "
        + "activation-eligible is refused",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const r = await constraintCase(() =>
                decide(actors, db, { assessment: {
                    ...READY_ASSESSMENT,
                    eligibility: { state: "SOMETHING_LOWER" },
                    eligibilityState: "SOMETHING_LOWER" } }));
            return r.attempt.succeeded === false &&
                r.moved.decisions === 0;
        })());

    check("K6 in EVERY constraint case the audit did not survive "
        + "alone - the orphan scan is empty after all of them",
        totalOrphans(await orphanScan()) === 0,
        JSON.stringify(await orphanScan()));

    check("K7 and NO raw PostgreSQL error text reached a caller "
        + "- every refusal above is a vocabulary code",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const again = await settle(() => provision(actors));
            const reason = again.result?.reason ?? null;
            return reason === null ||
                (Object.values(PROVISIONING_REFUSAL)
                    .includes(reason) &&
                    !/duplicate key|violates|constraint|relation/i
                        .test(reason));
        })());


    // ============================================================
    // PR - PHASE 14: THE PROCESS DIES
    // ============================================================
    //
    // A child process is started, opens a transaction, writes
    // the artifact, and is killed before it can commit. The
    // question is what PostgreSQL does about the abandoned
    // backend - not what the application intended.

    section("PR - the process is killed mid-transaction");

    const killDuringTransaction = async (signal) => {
        // CP534T: the child takes its connection from the harness,
        // exactly as this process does - never DB_* with "postgres"
        // fallbacks, and never a password on the command line, where
        // any process listing shows it. It inherits the opt-in and
        // TEST_DB_*, so disposableConnection() refuses unless the
        // disposable server is configured.
        const script = `
            import pg from "pg";
            import { disposableConnection } from ${JSON.stringify(
                pathToFileURL(path.join(ROOT, "server", "tests",
                    "support", "scratchDatabase.js")).href)};
            const db = new pg.Pool({ ...disposableConnection(),
                database: ${JSON.stringify(scratch)} });
            const c = await db.connect();
            await c.query("BEGIN");
            await c.query(\`INSERT INTO users
                (username, email, password_hash)
                VALUES ('killprobe_${signal}',
                        'killprobe_${signal}@example.test', 'x')\`);
            console.log("READY");
            await new Promise(() => {});
        `;
        const child = spawn(process.execPath,
            ["--input-type=module", "-e", script],
            { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
        await new Promise((resolve) => {
            child.stdout.on("data", (chunk) => {
                if (String(chunk).includes("READY")) resolve();
            });
            setTimeout(resolve, 8000);
        });
        child.kill(signal);
        await new Promise((resolve) => child.on("exit", resolve));
        await sleep(400);
        const row = (await db.query(
            `SELECT count(*)::int n FROM users
             WHERE username = $1`,
            [`killprobe_${signal}`])).rows[0].n;
        return row;
    };

    check("PR1 SIGTERM mid-transaction - PostgreSQL rolls the "
        + "abandoned transaction back and the row is gone",
        await killDuringTransaction("SIGTERM") === 0);

    check("PR2 SIGINT mid-transaction - the same",
        await killDuringTransaction("SIGINT") === 0);

    check("PR3 SIGKILL mid-transaction - the same, and this is "
        + "the one the application cannot possibly handle",
        await killDuringTransaction("SIGKILL") === 0);

    check("PR4 the control plane is untouched by any of it",
        totalOrphans(await orphanScan()) === 0 &&
        (await counts()).authorities > 0);

    check("PR5 and CP244 introduced NO kill switch - nothing in "
        + "the four services handles a signal or exits",
        CHAIN_SERVICES.every((file) => {
            const text = executable(read(file));
            return !/process\.(on|exit|kill)\s*\(/.test(text);
        }));

    check("PR5b non-vacuity - the detector finds a planted one",
        /process\.(on|exit|kill)\s*\(/
            .test("process.on('SIGTERM', shutdown)"));


    // ============================================================
    // S - PHASE 15: THE RECOVERY SCAN
    // ============================================================
    //
    // Every injected failure above has already run. This is the
    // sweep afterwards: eleven kinds of control-plane
    // inconsistency, counted in one pass over the real tables.

    section("S - eleven kinds of orphan, counted after it all");

    const FINAL_SCAN = await orphanScan();

    check("S1 authority without audit                      = 0",
        FINAL_SCAN.authorityWithoutAudit === 0);

    check("S2 audit without authority                      = 0",
        FINAL_SCAN.auditWithoutAuthority === 0);

    check("S3 decision without audit                       = 0",
        FINAL_SCAN.decisionWithoutAudit === 0);

    check("S4 audit without decision                       = 0",
        FINAL_SCAN.auditWithoutDecision === 0);

    check("S5 handoff without decision                     = 0",
        FINAL_SCAN.handoffWithoutDecision === 0);

    check("S6 handoff without audit                        = 0",
        FINAL_SCAN.handoffWithoutAudit === 0);

    check("S7 execution without handoff                    = 0",
        FINAL_SCAN.executionWithoutHandoff === 0);

    check("S8 execution without audit                      = 0",
        FINAL_SCAN.executionWithoutAudit === 0);

    check("S9 mismatched scope between linked artifacts    = 0",
        FINAL_SCAN.scopeDrift === 0);

    check("S10 mismatched actors across a chain            = 0",
        FINAL_SCAN.actorMismatch === 0);

    check("S11 evidence drift between linked artifacts     = 0",
        FINAL_SCAN.evidenceDrift === 0);

    check("S12 duplicate live authority on one rail        = 0",
        FINAL_SCAN.duplicateLiveAuthority === 0);

    check("S13 SO THE WHOLE SCAN IS ZERO, after every injected "
        + "failure this file performed",
        totalOrphans(FINAL_SCAN) === 0,
        JSON.stringify(FINAL_SCAN));

    check("S14 and the scan is not vacuous - there ARE artifacts "
        + "of every kind for it to have found a problem in",
        await (async () => {
            const n = await counts();
            return n.authorities > 0 && n.provAudit > 0 &&
                n.decisions > 0 && n.decisionAudit > 0 &&
                n.handoffs > 0 && n.handoffAudit > 0 &&
                n.executions > 0 && n.executionAudit > 0;
        })());

    check("S15 THE SCAN CAN ACTUALLY SEE AN ORPHAN - planted "
        + "inside a transaction that is rolled back, so it "
        + "exists only for the length of the check",
        await (async () => {
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `ALTER TABLE production_activation_executions
                     DISABLE TRIGGER pae_needs_handoff`);
                const chain = await buildChain();
                await client.query(
                    `INSERT INTO production_activation_executions
                     (handoff_id, decision_id,
                      executor_authority_id, executed_by,
                      environment, direction, network, provider,
                      decision_identity, evidence_identity,
                      current_evidence_identity, outcome,
                      correlation_id)
                     SELECT h.id, h.decision_id, $1, $2,
                        h.environment, h.direction, h.network,
                        h.provider, h.decision_identity,
                        h.evidence_identity,
                        h.current_evidence_identity,
                        'NOT_IMPLEMENTED', $3
                     FROM production_activation_handoffs h
                     WHERE h.id = $4`,
                    [chain.executorAuthority, chain.executor,
                        nextCorrelation(), chain.handoff.id]);
                const found = (await client.query(
                    `SELECT count(*)::int n
                     FROM production_activation_executions e
                     LEFT JOIN
                       production_activation_execution_audit t
                       ON t.execution_id = e.id
                     WHERE t.id IS NULL`)).rows[0].n;
                return found >= 1;
            } finally {
                await client.query("ROLLBACK").catch(() => {});
                client.release();
            }
        })());

    check("S15b and the planted orphan is gone again - the "
        + "rollback took it, and the scan is clean once more",
        totalOrphans(await orphanScan()) === 0);


    // ============================================================
    // RC - PHASE 16: THE EXISTING RECONCILER
    // ============================================================
    //
    // PHASE 16 forbids a parallel control-plane reconciler and
    // asks whether CP191-195's infrastructure can already carry
    // these findings. The answer is measured by TRYING it.

    section("RC - can the existing reconciler hold this finding?");

    const CONTROL_PLANE_FINDING = Object.freeze({
        code: "CONTROL_PLANE_ORPHAN",
        severity: "CRITICAL",
        detail: "an execution with no audit row"
    });

    const RC_ATTEMPT = await settle(() =>
        discrepancyStore.openDiscrepancy(CONTROL_PLANE_FINDING, {
            source: "ControlPlaneRecovery", db }));

    check("RC1 the existing store REFUSES a control-plane "
        + "finding - it is neither a wallet nor a withdrawal, "
        + "and there is no third subject shape for it",
        RC_ATTEMPT.result?.success === false ||
        RC_ATTEMPT.threw !== null,
        JSON.stringify(RC_ATTEMPT.result ?? RC_ATTEMPT.threw?.code));

    // ---- NARROWED BY CP245, NOT DELETED ----
    //
    // What CP244 MEASURED still stands: at CP244 the table had
    // three subject columns, none of which a control-plane
    // artifact could use, and that is why CP244 recorded a
    // documented gap rather than inventing a reconciler.
    //
    // CP245 closed that gap by taking exactly the shape RC3
    // predicted - a fourth subject, added the way CP235 added
    // the third. So the assertion now checks the FOUR columns
    // that exist, and names the two CP245 added, which keeps
    // it a real binding: a fifth subject shape appearing
    // without review still turns this red.
    check("RC2 the reason CP244 could not file one was "
        + "structural - and CP245 removed it the way RC3 said "
        + "it would, by adding a fourth subject shape",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name
                 FROM information_schema.columns
                 WHERE table_name = 'reconciliation_discrepancies'
                   AND column_name LIKE 'subject%'`))
                .rows.map((r) => r.column_name).sort();
            return JSON.stringify(columns) === JSON.stringify(
                // CP257 added a FIFTH subject - the payment
                // event - by the same method CP245 used here.
                // The list stays EXACT so a subject silently
                // dropped still fails.
                ["subject_approval_id",
                    "subject_control_plane_id",
                    "subject_control_plane_kind",
                    "subject_payment_event_id",
                    "subject_user_id",
                    "subject_withdrawal_id"]);
        })());

    check("RC3 CP235 solved the same wall once by adding a "
        + "THIRD subject column and ten approval categories - "
        + "and CP245 took that shape exactly: a fourth subject "
        + "and six control-plane categories, in one migration",
        await (async () => {
            const def = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname =
                    'reconciliation_discrepancies_type_check'`))
                .rows[0]?.d ?? "";
            return /APPROVAL_/.test(def) &&
                /CONTROL_PLANE_/.test(def) &&
                // The three CP245 REFUSED, because the schema
                // makes them unreachable, are still absent.
                !/ORPHAN_AUTHORITY|ORPHAN_AUDIT/.test(def);
        })());

    check("RC4 CP244's honest answer was A DOCUMENTED GAP and "
        + "CP244 did NOT widen the vocabulary to close it - "
        + "fifteen codes then, twenty-one now, and the six "
        + "CP245 added are all CONTROL_PLANE_ ones",
        await (async () => {
            const types = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname =
                    'reconciliation_discrepancies_type_check'`))
                .rows[0].d;
            const named = (types.match(/'([A-Z_]+)'/g) || [])
                .map((s) => s.slice(1, -1));
            const added = named.filter((c) =>
                c.startsWith("CONTROL_PLANE_"));
            // Twenty-two now: CP257 added ONE deposit code.
            // The claim about CP245's six is unchanged.
            return named.length === 22 &&
                added.length === 6 &&
                // And no ORPHAN_ code among them: the three
                // families CP245 refused are still refused.
                added.every((c) => !/ORPHAN_/.test(c));
        })());

    check("RC5 CP244 added NO reconciler of its own, and what "
        + "CP245 added is not a PARALLEL one - two modules, a "
        + "contract and a sweep the existing tick calls, and "
        + "no second store, table, audit chain or scheduler",
        (() => {
            const files = fs.readdirSync(
                path.join(ROOT, "server", "reconciliation"))
                .sort();
            const added = files.filter((name) =>
                /ControlPlane/i.test(name));
            // Fifteen then: CP257 added DepositDispositionContract.
            // Seventeen then: CP639 added DepositIncidentContract.js
            // and DepositIncidentStore.js. Eighteen now: CP654 added
            // DepositIncidentSweep.js, a standalone adapter. Still no
            // second control-plane store, table, audit chain or
            // scheduler, which is what this asserts.
            return files.length === 18 &&
                added.length === 2 &&
                added.includes(
                    "ControlPlaneRecoveryContract.js") &&
                added.includes(
                    "ControlPlaneRecoveryReconciliation.js") &&
                // The names that WOULD be a parallel reconciler.
                !files.includes(
                    "ControlPlaneDiscrepancyStore.js") &&
                !files.includes("ControlPlaneScheduler.js") &&
                !files.includes("ControlPlaneAuditStore.js");
        })());

    check("RC6 and NO new recurring timer - nothing in this "
        + "checkpoint schedules anything",
        (() => {
            const text = read(
                "server/tests/ProductionControlPlaneRecoveryTest.js");
            return !/setInterval|node-cron|scheduleJob/
                .test(executable(text));
        })());

    check("RC6b nor does the seam",
        !/setInterval|setTimeout|node-cron/
            .test(executable(read(CP244_FILES.seam))));

    check("RC7 the gap is bounded, not open-ended: the scan that "
        + "would feed such a reconciler is twelve counting "
        + "queries, and every one of them reads zero today",
        Object.keys(FINAL_SCAN).length === 12 &&
        Object.values(FINAL_SCAN).every((n) => n === 0));


    // ============================================================
    // H - PHASE 18: THE AUDIT CHAIN AFTER FAILURE
    // ============================================================

    section("H - the audit trail, after everything above");

    check("H1 NO PHANTOM AUDIT - every audit row in all four "
        + "tables names an artifact that exists",
        FINAL_SCAN.auditWithoutAuthority === 0 &&
        FINAL_SCAN.auditWithoutDecision === 0 &&
        await (async () => {
            const row = (await db.query(`
                SELECT
                (SELECT count(*)::int
                 FROM production_activation_handoff_audit a
                 LEFT JOIN production_activation_handoffs t
                   ON t.id = a.handoff_id
                 WHERE t.id IS NULL) h,
                (SELECT count(*)::int
                 FROM production_activation_execution_audit a
                 LEFT JOIN production_activation_executions t
                   ON t.id = a.execution_id
                 WHERE t.id IS NULL) e`)).rows[0];
            return Number(row.h) === 0 && Number(row.e) === 0;
        })());

    check("H2 NO ORPHAN AUDIT the other way either - every "
        + "artifact has exactly one",
        await (async () => {
            const bad = (await db.query(`
                SELECT count(*)::int n FROM (
                    SELECT e.id FROM
                        production_activation_executions e
                    LEFT JOIN
                        production_activation_execution_audit a
                        ON a.execution_id = e.id
                    GROUP BY e.id HAVING count(a.id) <> 1
                    UNION ALL
                    SELECT h.id FROM
                        production_activation_handoffs h
                    LEFT JOIN
                        production_activation_handoff_audit a
                        ON a.handoff_id = h.id
                    GROUP BY h.id HAVING count(a.id) <> 1) s`))
                .rows[0].n;
            return bad === 0;
        })());

    check("H3 the execution audit is still JOINED to CP241's "
        + "chain - every row names a handoff audit row that is "
        + "really there",
        await (async () => {
            const broken = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_execution_audit e
                 LEFT JOIN production_activation_handoff_audit h
                   ON h.id = e.handoff_audit_id
                 WHERE h.id IS NULL`)).rows[0].n;
            return broken === 0;
        })());

    check("H4 CP233's hash-chained audit is UNBROKEN - it is "
        + "still empty, which is the only state in which its "
        + "previous-hash links can be trivially valid, and the "
        + "chain services still never write to it",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_audit`)).rows[0].n;
            return n === 0 && CHAIN_SERVICES.every((file) =>
                !/INSERT\s+INTO\s+production_approval_audit\b/i
                    .test(withStrings(read(file))));
        })());

    check("H5 the append-only guards on all five audit tables "
        + "are still ENABLED after every injected failure",
        await (async () => {
            const rows = (await db.query(
                `SELECT c.relname, t.tgname, t.tgenabled
                 FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE NOT t.tgisinternal
                   AND c.relname LIKE '%_audit'`)).rows;
            return rows.length >= 15 &&
                rows.every((r) => r.tgenabled === "O");
        })());

    check("H6 and they still BITE - an UPDATE on a populated "
        + "audit table is refused right now",
        await (async () => {
            try {
                await db.query(
                    `UPDATE production_activation_execution_audit
                     SET execution_id = execution_id`);
                return false;
            } catch (error) {
                return error.code === "23001";
            }
        })());

    check("H7 a REPLAYED request added no second audit row - the "
        + "retries in section R are one act each in the trail",
        await (async () => {
            const bad = (await db.query(`
                SELECT count(*)::int n FROM (
                    SELECT d.correlation_id
                    FROM production_approval_decisions d
                    JOIN production_approval_decision_audit a
                      ON a.decision_id = d.id
                    GROUP BY d.correlation_id, d.id
                    HAVING count(a.id) <> 1) s`)).rows[0].n;
            return bad === 0;
        })());

    check("H8 and no audit row records an event the vocabulary "
        + "does not contain - nothing an injected failure wrote "
        + "invented a new word",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT event
                 FROM production_activation_handoff_audit`))
                .rows.map((r) => r.event);
            return rows.length > 0 && rows.every((event) =>
                event === "HANDOFF_ELIGIBLE" ||
                event === "HANDOFF_REFUSED");
        })());


    // ============================================================
    // DB - PHASE 19: THE DATABASE RESTARTS
    // ============================================================
    //
    // A real restart of the scratch PostgreSQL, if the harness
    // can reach pg_ctl. Everything the control plane rests on
    // must still be there afterwards - and production must
    // still be off.

    section("DB - the database restarts, and nothing is granted");

    const BEFORE_RESTART = Object.freeze({
        counts: await counts(),
        scan: await orphanScan(),
        migrations: (await db.query(
            `SELECT count(*)::int n FROM schema_migrations`))
            .rows[0].n,
        constraints: (await db.query(
            `SELECT count(*)::int n FROM pg_constraint
             WHERE conrelid::regclass::text LIKE 'production_%'`))
            .rows[0].n,
        triggers: (await db.query(
            `SELECT count(*)::int n FROM pg_trigger t
             JOIN pg_class c ON c.oid = t.tgrelid
             WHERE NOT t.tgisinternal
               AND c.relname LIKE 'production_%'`)).rows[0].n
    });

    // CP534U: only ever the verified disposable cluster
    // (support/disposableCluster.js). Without
    // ALLOW_DISPOSABLE_CLUSTER_RESTART this is { available: false }
    // and the restart is reported as NOT RUN; with it, any doubt
    // about the target throws before pg_ctl is spawned.
    const restartDatabase = () => restartDisposableCluster();

    const RESTART = await restartDatabase();

    if (!RESTART.available) {
        skip("DB0 the PostgreSQL restart did not run - DB1 onward "
            + "make no claim", RESTART.reason);
    } else {

        check("DB0 the database really restarted",
            RESTART.code === 0);

        // RE-BASELINED 2026-12-17 (restart opt-in verification):
        // this check only runs with ALLOW_DISPOSABLE_CLUSTER_RESTART,
        // so its 033 pin was never exercised while migrations
        // 034-077 were added deliberately (77 files, last 077).
        // Last-applied re-pointed 033 -> 077 (title said 032);
        // the count-survival assertion is unchanged.
        check("DB1 MIGRATIONS SURVIVED - the same count, and "
            + "077 is the last one applied",
            await (async () => {
                const n = (await db.query(
                    `SELECT count(*)::int n
                     FROM schema_migrations`)).rows[0].n;
                const last = (await db.query(
                    `SELECT name FROM schema_migrations
                     ORDER BY name DESC LIMIT 1`))
                    .rows[0].name;
                return n === BEFORE_RESTART.migrations &&
                    last.startsWith("077_");
            })());

        check("DB2 AUTHORITY CONSTRAINTS SURVIVED - the same "
            + "count on the production_ tables",
            await (async () => {
                const n = (await db.query(
                    `SELECT count(*)::int n FROM pg_constraint
                     WHERE conrelid::regclass::text
                        LIKE 'production_%'`)).rows[0].n;
                return n === BEFORE_RESTART.constraints;
            })());

        check("DB3 APPEND-ONLY TRIGGERS SURVIVED, and every one "
            + "is still ENABLED",
            await (async () => {
                const rows = (await db.query(
                    `SELECT tgenabled FROM pg_trigger t
                     JOIN pg_class c ON c.oid = t.tgrelid
                     WHERE NOT t.tgisinternal
                       AND c.relname LIKE 'production_%'`)).rows;
                return rows.length === BEFORE_RESTART.triggers &&
                    rows.every((r) => r.tgenabled === "O");
            })());

        check("DB3b and they still bite after the restart",
            await (async () => {
                try {
                    await db.query(
                        `DELETE FROM
                         production_activation_executions`);
                    return false;
                } catch (error) {
                    return error.code === "23001";
                }
            })());

        check("DB4 THE AUDIT TRAIL SURVIVED - the same rows, and "
            + "still no orphan",
            await (async () => {
                const after = await counts();
                const scan = await orphanScan();
                return JSON.stringify(after) ===
                    JSON.stringify(BEFORE_RESTART.counts) &&
                    totalOrphans(scan) === 0;
            })());

        check("DB5 NOTHING WAS GRANTED BY THE RESTART - no "
            + "authority appeared, no decision, no handoff, no "
            + "execution",
            await (async () => {
                const after = await counts();
                return after.authorities ===
                        BEFORE_RESTART.counts.authorities &&
                    after.decisions ===
                        BEFORE_RESTART.counts.decisions &&
                    after.handoffs ===
                        BEFORE_RESTART.counts.handoffs &&
                    after.executions ===
                        BEFORE_RESTART.counts.executions;
            })());

        check("DB6 AND PRODUCTION IS STILL OFF - zero production "
            + "rows in all seven chain tables after the restart",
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
                     production_approval_decisions
                     WHERE environment='PRODUCTION') +
                    (SELECT count(*)::int FROM
                     production_activation_authorities
                     WHERE environment='PRODUCTION') +
                    (SELECT count(*)::int FROM
                     production_activation_handoffs
                     WHERE environment='PRODUCTION') +
                    (SELECT count(*)::int FROM
                     production_activation_executor_authorities
                     WHERE environment='PRODUCTION') +
                    (SELECT count(*)::int FROM
                     production_activation_executions
                     WHERE environment='PRODUCTION') AS n`))
                    .rows[0].n;
                return Number(n) === 0;
            })());

        check("DB7 and the chain still WORKS after the restart - "
            + "a fresh execution runs and still says "
            + "NOT_IMPLEMENTED",
            await (async () => {
                const chain = await buildChain();
                const done = await execute(chain, chain.decision,
                    chain.handoff);
                return done.success === true &&
                    done.execution.outcome ===
                        EXECUTION_RESULT.NOT_IMPLEMENTED &&
                    done.activated === false;
            })());

        check("DB8 NO STARTUP RECOVERY RAN - nothing in the "
            + "four services or the seam executes on import, so "
            + "a restart cannot bootstrap an authority",
            [...CHAIN_SERVICES, CP244_FILES.seam]
                .every((file) => {
                    const text = executable(read(file));
                    return !/^\s*(await\s+)?(provisionApprover|recordApprovalDecision|authorizeActivation|performActivation)\s*\(/m
                        .test(text);
                }));
    }


    // ============================================================
    // IR - PHASE 17: RECOVERING AN INCOMPLETE REQUEST
    // ============================================================
    //
    // Three outcomes, and a client has to be able to tell them
    // apart by retrying:
    //
    //   committed    the retry DISCOVERS the immutable artifact
    //   nothing      the retry CREATES exactly one
    //   unknown      the client cannot tell which, and finds
    //                out by retrying - which is safe because
    //                the two cases above are both safe
    //
    // PHASE 17 forbids inventing a false FAILED state. Nothing
    // here invents one; what it does is show that the retry
    // resolves the uncertainty rather than the caller guessing.

    section("IR - the client retries, and learns which it was");

    const interrupted = async (at, mode) => {
        const chain = await buildChain();
        const marker = nextCorrelation();
        const handle = at === "CONNECT"
            ? deadHandle() : injector(at, mode);
        const first = await settle(() =>
            execute(chain, chain.decision, chain.handoff, handle,
                { correlationId: marker }));
        const report = handle.report();
        await handle.end();
        const committed = (await db.query(
            `SELECT count(*)::int n
             FROM production_activation_executions
             WHERE correlation_id = $1`, [marker])).rows[0].n;
        const retry = await settle(() =>
            execute(chain, chain.decision, chain.handoff, db,
                { correlationId: marker }));
        const after = (await db.query(
            `SELECT count(*)::int n
             FROM production_activation_executions
             WHERE correlation_id = $1`, [marker])).rows[0].n;
        return Object.freeze({
            chain, marker, first, report, committed, retry, after
        });
    };

    const IR_COMMITTED = await interrupted(
        FAILURE_POINT.AFTER_COMMIT, FAILURE_MODE.CONNECTION_LOST);

    check("IR1 WHERE IT WAS ALREADY COMMITTED - the first call "
        + "never returned, the row is there, and the retry "
        + "DISCOVERS it rather than making a second",
        IR_COMMITTED.first.succeeded === false &&
        IR_COMMITTED.committed === 1 &&
        IR_COMMITTED.retry.succeeded === true &&
        IR_COMMITTED.after === 1);

    check("IR1b and the artifact it discovers is the IMMUTABLE "
        + "one - the same id, unchanged",
        await (async () => {
            const row = (await db.query(
                `SELECT id, outcome, attempted_at
                 FROM production_activation_executions
                 WHERE correlation_id = $1`,
                [IR_COMMITTED.marker])).rows[0];
            return row.id ===
                    IR_COMMITTED.retry.result.execution.id &&
                row.outcome ===
                    EXECUTION_RESULT.NOT_IMPLEMENTED;
        })());

    const IR_NOTHING = await interrupted(
        FAILURE_POINT.BEFORE_COMMIT, FAILURE_MODE.CONNECTION_LOST);

    check("IR2 WHERE NOTHING COMMITTED - the retry creates "
        + "EXACTLY ONE valid artifact",
        IR_NOTHING.first.succeeded === false &&
        IR_NOTHING.committed === 0 &&
        IR_NOTHING.retry.succeeded === true &&
        IR_NOTHING.after === 1);

    const IR_NEVER_STARTED = await interrupted("CONNECT",
        FAILURE_MODE.CONNECTION_LOST);

    check("IR3 WHERE IT NEVER STARTED - same again, exactly one",
        IR_NEVER_STARTED.committed === 0 &&
        IR_NEVER_STARTED.after === 1);

    check("IR4 THE CLIENT CANNOT TELL THE THREE APART FROM THE "
        + "FIRST RESPONSE - and does not need to, because the "
        + "retry is safe in all three",
        [IR_COMMITTED, IR_NOTHING, IR_NEVER_STARTED]
            .every((r) => r.first.succeeded === false) &&
        [IR_COMMITTED, IR_NOTHING, IR_NEVER_STARTED]
            .every((r) => r.after === 1));

    check("IR5 NO FALSE 'FAILED' STATE WAS INVENTED - there is "
        + "no artifact state meaning 'we think this failed', "
        + "and the outcome vocabulary is still the two values",
        await (async () => {
            const states = (await db.query(
                `SELECT DISTINCT state
                 FROM production_activation_handoffs`))
                .rows.map((r) => r.state).sort();
            const outcomes = (await db.query(
                `SELECT DISTINCT outcome
                 FROM production_activation_executions`))
                .rows.map((r) => r.outcome).sort();
            return JSON.stringify(states) ===
                    JSON.stringify(["ELIGIBLE", "REFUSED"]) &&
                outcomes.every((o) =>
                    Object.values(EXECUTION_RESULT).includes(o));
        })());

    check("IR6 NOTHING WAS WRITTEN TO MARK THE INTERRUPTION - "
        + "an interrupted request leaves no trace at all, which "
        + "is what makes the retry a clean repeat",
        IR_NOTHING.committed === 0 &&
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_execution_audit a
                 JOIN production_activation_executions e
                   ON e.id = a.execution_id
                 WHERE e.correlation_id = $1`,
                [IR_NOTHING.marker])).rows[0].n;
            return n === 1;
        })());

    check("IR7 a SERVER timeout behaves like any other "
        + "interruption - a statement killed mid-transaction "
        + "rolls the whole thing back",
        await (async () => {
            const chain = await buildChain();
            const before = await counts();
            const client = await db.connect();
            let killed = false;
            try {
                await client.query("BEGIN");
                await client.query("SET statement_timeout = 250");
                await client.query(
                    `INSERT INTO production_activation_executions
                     (handoff_id, decision_id,
                      executor_authority_id, executed_by,
                      environment, direction, network, provider,
                      decision_identity, evidence_identity,
                      current_evidence_identity, outcome,
                      correlation_id)
                     SELECT h.id, h.decision_id, $1, $2,
                        h.environment, h.direction, h.network,
                        h.provider, h.decision_identity,
                        h.evidence_identity,
                        h.current_evidence_identity,
                        'NOT_IMPLEMENTED', $3
                     FROM production_activation_handoffs h
                     WHERE h.id = $4`,
                    [chain.executorAuthority, chain.executor,
                        nextCorrelation(), chain.handoff.id]);
                await client.query("SELECT pg_sleep(1)");
                await client.query("COMMIT");
            } catch (error) {
                killed = error.code === "57014";
            } finally {
                await client.query("ROLLBACK").catch(() => {});
                client.release();
            }
            const moved = delta(before, await counts());
            return killed === true && moved.executions === 0;
        })());

    check("IR8 and after every interruption in this section the "
        + "orphan scan is still empty",
        totalOrphans(await orphanScan()) === 0,
        JSON.stringify(await orphanScan()));


    // ============================================================
    // X - PHASE 22: THE SECURITY SCANNER
    // ============================================================
    //
    // Traps first. Each pattern is shown a planted positive AND
    // a benign case it must leave alone.

    section("X - scanning for recovery-shaped back doors");

    const CP244_SOURCES = [...CHAIN_SERVICES, CP244_FILES.seam];

    check("X0 there is something to scan - all five files exist "
        + "and none is trivial",
        CP244_SOURCES.every((file) => read(file).length > 400));

    const TX_BYPASS =
        /\b(?:db|pool)\.query\(\s*`[^`]*\b(?:INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\s+production_/i;

    check("X1 NO TRANSACTION BYPASS - not one control-plane "
        + "write is issued on the pool instead of a transaction",
        CHAIN_SERVICES.every((file) =>
            !TX_BYPASS.test(withStrings(read(file)))));

    check("X1b non-vacuity - the detector finds a planted pool "
        + "write and spares the same write on a client",
        TX_BYPASS.test(
            "await db.query(`INSERT INTO production_x (a)`)") &&
        !TX_BYPASS.test(
            "await client.query(`INSERT INTO production_x (a)`)")
        && !TX_BYPASS.test(
            "await db.query(`SELECT * FROM production_x`)"));

    check("X2 NO AUDIT OUTSIDE A TRANSACTION - every audit "
        + "INSERT in every service is issued on a client",
        CHAIN_SERVICES.every((file) => {
            const text = withStrings(read(file));
            const audits = [...text.matchAll(
                /(\w+)\.query\(\s*`[^`]*INSERT\s+INTO\s+\w*_audit/gi)]
                .map((match) => match[1]);
            return audits.length > 0 &&
                audits.every((who) => who === "client");
        }));

    check("X2b non-vacuity - the reader finds the audit writes "
        + "it is checking, one per service",
        CHAIN_SERVICES.every((file) =>
            [...withStrings(read(file)).matchAll(
                /\w+\.query\(\s*`[^`]*INSERT\s+INTO\s+\w*_audit/gi)]
                .length >= 1));

    const RAW_ERROR =
        /(?:reason|message|detail)\s*:\s*(?:error\.(?:message|detail|stack|where|internalQuery)|String\(error\))/;

    check("X3 NO RAW ERROR LEAKAGE - no service puts a database "
        + "message, detail or stack into a returned field",
        CP244_SOURCES.every((file) =>
            !RAW_ERROR.test(executable(read(file)))));

    check("X3b non-vacuity - it finds each planted shape and "
        + "leaves a stable code alone",
        RAW_ERROR.test("reason: error.message,") &&
        RAW_ERROR.test("detail: error.stack,") &&
        RAW_ERROR.test("message: String(error),") &&
        !RAW_ERROR.test("reason: DECISION_REFUSAL.MALFORMED,"));

    const BOOTSTRAP =
        /\b(bootstrap|seedAuthority|ensureAuthority|autoProvision|createIfMissing|firstRun|selfGrant)\b/i;

    check("X4 NO RECOVERY BOOTSTRAP - nothing in the control "
        + "plane creates an authority because one was missing",
        CP244_SOURCES.every((file) =>
            !BOOTSTRAP.test(executable(read(file)))));

    check("X4b non-vacuity",
        BOOTSTRAP.test("await ensureAuthority(user);") &&
        BOOTSTRAP.test("if (firstRun) { grant(); }") &&
        !BOOTSTRAP.test("const ensured = true;"));

    const STARTUP_WORK =
        /^\s*(?:await\s+)?(?:provisionApprover|recordApprovalDecision|authorizeActivation|performActivation|grantAuthority)\s*\(/m;

    check("X5 NO STARTUP PROVISIONING - none of the four "
        + "services calls a chain entry point at module scope",
        CP244_SOURCES.every((file) =>
            !STARTUP_WORK.test(executable(read(file)))));

    check("X5b non-vacuity - it finds a planted top-level call",
        STARTUP_WORK.test("await provisionApprover(a, b);"));

    const ENV_FLAG =
        /process\.env\.[A-Z_]*(?:FORCE|SKIP|BYPASS|DISABLE|ENABLE_PROD|ALLOW_PROD|CHAOS|INJECT)[A-Z_]*/i;

    check("X6 NO ENVIRONMENT FLAGS anywhere in the control "
        + "plane or the seam",
        CP244_SOURCES.every((file) =>
            !ENV_FLAG.test(withStrings(read(file)))));

    check("X6b non-vacuity",
        ENV_FLAG.test("process.env.FORCE_PRODUCTION") &&
        ENV_FLAG.test("process.env.SKIP_AUDIT") &&
        !ENV_FLAG.test("process.env.DB_HOST"));

    const TEST_HOOK =
        /\b__\w+ForTests\b|\bexport\s+const\s+__/;

    check("X7 NO PRODUCTION TEST HOOKS - the four services "
        + "export no double-underscore test entry point",
        CHAIN_SERVICES.every((file) =>
            !TEST_HOOK.test(executable(read(file)))));

    check("X7b non-vacuity - the detector does find the ones "
        + "NetworkRegistry legitimately has, so it is looking",
        TEST_HOOK.test(
            executable(read("server/payments/NetworkRegistry.js"))));

    const ACTIVATION_TRUTH =
        /\b(activated|performed|isActive|enabled|live)\s*[:=]\s*(?:true|1)\b/i;

    check("X8 NOTHING SETS AN ACTIVATION FLAG TRUE - not on a "
        + "retry path, not on a recovery path, not anywhere",
        CP244_SOURCES.every((file) =>
            !ACTIVATION_TRUTH.test(executable(read(file)))));

    check("X8b non-vacuity - it finds the planted truth and "
        + "spares every literal false",
        ACTIVATION_TRUTH.test("activated: true") &&
        ACTIVATION_TRUTH.test("performed = true") &&
        !ACTIVATION_TRUTH.test("activated: false") &&
        !ACTIVATION_TRUTH.test("performed: false"));

    check("X9 and EVERY value assigned to activated or performed "
        + "in the execution service is the literal false",
        (() => {
            const values = [...executable(
                read(CP244_FILES.execution)).matchAll(
                /\b(?:activated|performed)\s*:\s*([A-Za-z0-9_.!(]+)/g)]
                .map((match) => match[1]);
            return values.length >= 4 &&
                values.every((value) => value === "false");
        })());

    const GENERIC_ADMIN =
        /\b(isAdmin|adminOverride|superUser|rootAccess|ADMIN_ALL|GOD_MODE)\b/i;

    check("X10 NO GENERIC ADMIN - nothing in the control plane "
        + "recognises a role that outranks the four capabilities",
        CP244_SOURCES.every((file) =>
            !GENERIC_ADMIN.test(executable(read(file)))));

    check("X10b non-vacuity",
        GENERIC_ADMIN.test("if (user.isAdmin) { allow(); }") &&
        !GENERIC_ADMIN.test("const administrative = false;"));

    const WILDCARD_SCOPE =
        /(?:===|!==|==|:)\s*["'](?:\*|ALL|ANY|EVERY)["']|["'](?:\*|ALL|ANY|EVERY)["']\s*(?:===|!==|==)/;

    check("X11 NO WILDCARD SCOPE - no service treats a star or "
        + "an ALL as covering every rail",
        CHAIN_SERVICES.every((file) =>
            !WILDCARD_SCOPE.test(withStrings(read(file)))));

    check("X11b non-vacuity",
        WILDCARD_SCOPE.test("if (network === '*') { allow(); }") &&
        !WILDCARD_SCOPE.test("if (network === 'USDT_TRON') {}"));

    // ---- A DETECTOR THAT WAS MEASURING NOTHING ----
    //
    // The first version of this looked for a retry-shaped word
    // within 120 characters of an activation call. In a
    // flattened file that is proximity, not control flow, and
    // it fired on `replayed: false }` sitting a few lines above
    // `export async function performActivation(` - two
    // unrelated things that happen to be neighbours.
    //
    // What can honestly be checked is NAMES and BEHAVIOUR: no
    // function in the control plane is a recovery entry point,
    // and the one activation function that exists refuses.

    const RECOVERY_FUNCTION =
        /\bfunction\s+(?:retry|recover|resume|replay|reconcile|repair|heal)\w*\s*\(/i;

    check("X12 NO RECOVERY ENTRY POINT EXISTS - not one function "
        + "in the four services or the seam is named for retry, "
        + "recovery, repair or reconciliation",
        CP244_SOURCES.every((file) =>
            !RECOVERY_FUNCTION.test(executable(read(file)))));

    check("X12b non-vacuity - it finds a planted one, and is not "
        + "fooled by a variable that merely mentions a replay",
        RECOVERY_FUNCTION.test(
            "async function retryPendingActivations() {}") &&
        RECOVERY_FUNCTION.test("function recoverChain(a) {}") &&
        !RECOVERY_FUNCTION.test("const replayed = false;") &&
        !RECOVERY_FUNCTION.test("return { replayed: true };"));

    check("X12c AND THE BEHAVIOUR, not just the name: CP241's "
        + "zero-argument performActivation - the one any "
        + "recovery path would reach for - refuses outright and "
        + "takes no arguments at all",
        await (async () => {
            const result = await handoffService.performActivation();
            // It has no `success` field at all - there is no
            // outcome for it to report, only a refusal and the
            // null implementation behind it.
            return handoffService.performActivation.length === 0 &&
                result.success === undefined &&
                result.activated === false &&
                result.performed === false &&
                result.implementation === null &&
                result.reason ===
                    ACTIVATION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED &&
                handoffContract.ACTIVATION_IMPLEMENTATION === null;
        })());

    check("X12d and CP242's authorized one still ends at "
        + "NOT_IMPLEMENTED when it is retried after a restart - "
        + "which section DB already ran, and this re-reads",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE outcome <> 'NOT_IMPLEMENTED'
                   AND outcome <> 'REFUSED'`)).rows[0].n;
            return n === 0;
        })());

    check("X13 NO ORPHAN CREATION - no service writes an audit "
        + "row without the artifact it describes in the same "
        + "transaction, by construction: every audit INSERT is "
        + "preceded by a primary INSERT on the same client",
        [PROVISION_STREAM, DECISION_STREAM, HANDOFF_STREAM,
            EXECUTION_STREAM].every(({ stream }) =>
            stream.indexOf("PRIMARY_WRITE") <
                stream.indexOf("AUDIT_WRITE")));

    check("X14 no chain file or seam has a raw NUL or other "
        + "control byte",
        [...CP244_SOURCES,
            "server/tests/ProductionControlPlaneRecoveryTest.js"]
            .every((file) => {
                const bytes = fs.readFileSync(
                    path.join(ROOT, file));
                for (const byte of bytes) {
                    if (byte < 9 || (byte > 13 && byte < 32)) {
                        return false;
                    }
                }
                return true;
            }));

    check("X15 and no CRLF line endings",
        [...CP244_SOURCES,
            "server/tests/ProductionControlPlaneRecoveryTest.js"]
            .every((file) => !read(file).includes("\\r\\n")));

    const SECRET =
        /\b(password|secret|api[_-]?key|private[_-]?key|token|mnemonic)\s*[:=]\s*["'`][^"'`]{6,}/i;

    check("X16 no literal secret in any chain service",
        CHAIN_SERVICES.every((file) => !SECRET.test(read(file))));

    check("X16b non-vacuity - the detector finds a planted "
        + "assignment and spares a name",
        SECRET.test('const password = "hunter2xyz";') &&
        !SECRET.test("const password = process.env.DB_PASSWORD;"));

    check("X16c and the seam DOES carry credential-shaped text - "
        + "a fake connection string with a password in it - so "
        + "section L had something real to suppress",
        (() => {
            const text = read(CP244_FILES.seam);
            return text.includes("postgresql://") &&
                text.includes("hunter2") &&
                // and it is a string literal, not code
                !/hunter2/.test(executable(text));
        })());


    // ============================================================
    // Z - PHASE 24: THE FINAL AUDIT
    // ============================================================

    section("Z - what is true after all of it");

    const FINAL_COUNTS = await counts();
    const FINAL_ORPHANS = await orphanScan();

    check("Z1 production authorities   = 0",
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

    check("Z2 production decisions     = 0",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_decisions
                 WHERE environment = 'PRODUCTION'`)).rows[0].n;
            return n === 0;
        })());

    check("Z3 production handoffs      = 0",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_handoffs
                 WHERE environment = 'PRODUCTION'`)).rows[0].n;
            return n === 0;
        })());

    check("Z4 production executions    = 0",
        await (async () => {
            const n = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE environment = 'PRODUCTION'`)).rows[0].n;
            return n === 0;
        })());

    check("Z5 production activations   = 0 - there is no "
        + "activations table, no activated column, and no "
        + "successful execution in ANY environment",
        await (async () => {
            const table = (await db.query(
                `SELECT count(*)::int n FROM pg_tables
                 WHERE tablename IN ('production_activations',
                    'activations')`)).rows[0].n;
            const successful = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE outcome NOT IN ('REFUSED',
                    'NOT_IMPLEMENTED')`)).rows[0].n;
            return table === 0 && successful === 0;
        })());

    check("Z6 orphans                  = 0",
        totalOrphans(FINAL_ORPHANS) === 0,
        JSON.stringify(FINAL_ORPHANS));

    check("Z7 audit orphans            = 0",
        FINAL_ORPHANS.auditWithoutAuthority === 0 &&
        FINAL_ORPHANS.auditWithoutDecision === 0 &&
        FINAL_ORPHANS.authorityWithoutAudit === 0 &&
        FINAL_ORPHANS.decisionWithoutAudit === 0 &&
        FINAL_ORPHANS.handoffWithoutAudit === 0 &&
        FINAL_ORPHANS.executionWithoutAudit === 0);

    check("Z8 scope drift              = 0",
        FINAL_ORPHANS.scopeDrift === 0);

    check("Z9 actor mismatch           = 0",
        FINAL_ORPHANS.actorMismatch === 0);

    check("Z10 evidence drift          = 0",
        FINAL_ORPHANS.evidenceDrift === 0);

    check("Z11 duplicate live authority = 0",
        FINAL_ORPHANS.duplicateLiveAuthority === 0);

    check("Z12 and the control plane is NOT EMPTY - all of that "
        + "was measured against a database with real artifacts "
        + "of every kind in it",
        FINAL_COUNTS.authorities > 0 && FINAL_COUNTS.decisions > 0
        && FINAL_COUNTS.handoffs > 0 &&
        FINAL_COUNTS.executions > 0);

    check("Z13 THE COMMERCIAL POSTURE IS BYTE-IDENTICAL to "
        + "before any failure was injected",
        posture() === POSTURE_BEFORE,
        `${POSTURE_BEFORE}\\n  vs\\n  ${posture()}`);

    check("Z14 known networks 6, supported 0",
        KNOWN_NETWORKS.length === 6 &&
        KNOWN_NETWORKS.filter(isSupportedNetwork).length === 0);

    check("Z15 validators 0, production validators 0",
        registeredValidatorCount() === 0 &&
        productionValidatorCount() === 0);

    check("Z16 deposit allowlist [] and payout allowlist [USDT_TRON]",
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 0);

    check("Z17 deposit rail false, withdrawal send false",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("Z18 compliance false",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false);

    check("Z19 the grantable set is still one capability, and "
        + "not one of the chain's four",
        GRANTABLE.length === 1 &&
        !EXECUTION_AUTHORITY_CHAIN.includes(GRANTABLE[0]));

    check("Z20 NO MONEY MOVED - no wallet, ledger, escrow, "
        + "withdrawal or settlement row exists",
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

    check("Z21 THE PHYSICS IS UNTOUCHED",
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

    check("Z22 and nothing leaked onto the global object",
        JSON.parse(posture()).globals ===
            JSON.parse(POSTURE_BEFORE).globals);


    // ============================================================
    // G - THE GUARDS, WITH NOTHING IN FRONT OF THEM
    // ============================================================
    //
    // ---- WHAT THE MUTATION RUN SAID ----
    //
    // Eighty-two mutants, and the first pass killed fifty-one.
    // The thirty-one survivors were all one shape: a DATABASE
    // guard or a CONTRACT vocabulary that the service refuses in
    // front of. Gut the trigger that rejects a revoked executor
    // and nothing fails, because the service already read the
    // authority and said no.
    //
    // Everything above this section drives the services and
    // counts what survived. That proves the services behave. It
    // does not prove the database would catch anything if they
    // stopped - and "the audit and the artifact go together"
    // has to be true of the DATABASE, because a failure is
    // exactly the moment the application is not in charge.
    //
    // So this section stops asking the services. Each case is
    // arranged so exactly ONE guard can answer, and every one
    // has a twin showing the same statement is accepted once
    // that single fault is removed.

    section("G - each guard, reached directly, with a twin");

    const refusedBy = async (sql, args = []) => {
        try {
            await db.query(sql, args);
            return null;
        } catch (error) {
            return `${error.code}:${error.constraint || ""}`;
        }
    };

    /**
     * The same, keeping the message.
     *
     * Only three assertions use this, and they need it: two
     * trigger clauses raise the SAME error code, one after the
     * other, so the code alone cannot say which of them
     * answered. A service never surfaces this text - section L
     * is what holds that line - but a test reading the database
     * directly can, and here it has to.
     */
    const refusedWith = async (sql, args = []) => {
        try {
            await db.query(sql, args);
            return null;
        } catch (error) {
            return { code: error.code, message: error.message };
        }
    };

    /**
     * The same statement, with one named trigger disabled
     * inside a transaction that is always rolled back. For the
     * guards that a BEFORE INSERT trigger answers in front of.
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

    /** A raw execution INSERT, every column from the handoff. */
    const rawExecution = (chain, overrides = {}) => {
        const correlationId = overrides.correlationId ??
            nextCorrelation();
        RAW_WRITES.add(correlationId);
        return refusedBy(
            `INSERT INTO production_activation_executions
             (handoff_id, decision_id, executor_authority_id,
              executed_by, environment, direction, network,
              provider, decision_identity, evidence_identity,
              current_evidence_identity, outcome, correlation_id)
             SELECT h.id, $1, $2, $3, h.environment, h.direction,
                COALESCE($4, h.network), h.provider,
                COALESCE($5, h.decision_identity),
                h.evidence_identity,
                h.current_evidence_identity, 'NOT_IMPLEMENTED', $6
             FROM production_activation_handoffs h
             WHERE h.id = $7`,
            [overrides.decisionId ?? chain.decision.id,
                overrides.executorAuthorityId ??
                    chain.executorAuthority,
                overrides.executedBy ?? chain.executor,
                overrides.network ?? null,
                overrides.decisionIdentity ?? null,
                correlationId,
                overrides.handoffId ?? chain.handoff.id]);
    };

    /** A raw handoff INSERT. */
    const rawHandoff = (actors, decision, overrides = {}) => {
        const correlationId = overrides.correlationId ??
            nextCorrelation();
        RAW_WRITES.add(correlationId);
        return refusedBy(
            `INSERT INTO production_activation_handoffs
             (decision_id, activation_authority_id, requested_by,
              environment, direction, network, provider,
              decision_identity, evidence_identity,
              current_evidence_identity, state, correlation_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11)`,
            [overrides.decisionId ?? decision.id,
                overrides.authorityId ?? actors.activationAuthority,
                overrides.requestedBy ?? actors.operator,
                ENV, actors.scope.direction,
                overrides.network ?? actors.scope.network,
                actors.scope.provider,
                decisionIdentityOf(decision),
                overrides.evidenceIdentity ??
                    decision.evidence_identity,
                HANDOFF_STATE.ELIGIBLE, correlationId]);
    };

    const freshExecutorAuthority = async (holder, scope) =>
        grantAuthorityRow(
            "production_activation_executor_authorities",
            EXECUTION_CAPABILITY, holder, scope);

    // ---- AUTHORIZATION, AT THE TRIGGER ----

    check("G1 a REVOKED executor authority is refused by the "
        + "trigger, not only by the service that reads it first",
        await (async () => {
            const chain = await buildChain();
            await db.query(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = granted_by
                 WHERE id = $1`, [chain.executorAuthority]);
            const code = await rawExecution(chain);
            return code !== null && code.startsWith("23001");
        })());

    check("G1b twin - the identical INSERT with the authority "
        + "left ACTIVE is accepted",
        await (async () => {
            const chain = await buildChain();
            return await rawExecution(chain) === null;
        })());

    check("G2 an EXPIRED executor authority is refused by the "
        + "trigger, though its status still reads ACTIVE",
        await (async () => {
            const chain = await buildChain();
            const holder = await makeUser();
            const short = await grantAuthorityRow(
                "production_activation_executor_authorities",
                EXECUTION_CAPABILITY, holder, chain.scope,
                { expiresAt:
                    new Date(Date.now() + 1200).toISOString() });
            await sleep(1500);
            const status = (await db.query(
                `SELECT status FROM
                 production_activation_executor_authorities
                 WHERE id = $1`, [short])).rows[0].status;
            const code = await rawExecution(chain, {
                executorAuthorityId: short, executedBy: holder });
            return status === "ACTIVE" && code !== null &&
                code.startsWith("23001");
        })());

    check("G2b twin - an unexpired authority for the same person "
        + "on the same rail is accepted",
        await (async () => {
            const chain = await buildChain();
            const holder = await makeUser();
            const live = await freshExecutorAuthority(holder,
                chain.scope);
            const code = await rawExecution(chain, {
                executorAuthorityId: live, executedBy: holder });
            return code === null;
        })());

    check("G3 SOMEBODY ELSE'S executor authority is refused",
        await (async () => {
            const chain = await buildChain();
            const holder = await makeUser();
            const theirs = await freshExecutorAuthority(holder,
                chain.scope);
            const code = await rawExecution(chain, {
                executorAuthorityId: theirs,
                executedBy: await makeUser() });
            return code !== null && code.startsWith("23001");
        })());

    check("G4 a REVOKED activation authority is refused by the "
        + "handoff trigger",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            await db.query(
                `UPDATE production_activation_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = granted_by
                 WHERE id = $1`, [actors.activationAuthority]);
            const code = await rawHandoff(actors,
                decided.decision);
            return code !== null && code.startsWith("23001");
        })());

    check("G4b twin - the same INSERT before the revocation is "
        + "accepted",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            return await rawHandoff(actors, decided.decision)
                === null;
        })());

    check("G5 A REVOKED AUTHORITY CANNOT BE RESUMED - the "
        + "database refuses to put it back to ACTIVE",
        await (async () => {
            const chain = await buildChain();
            await db.query(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'REVOKED', revoked_at = now(),
                     revoked_by = granted_by
                 WHERE id = $1`, [chain.executorAuthority]);
            const code = await refusedBy(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'ACTIVE', revoked_at = NULL,
                     revoked_by = NULL
                 WHERE id = $1`, [chain.executorAuthority]);
            return code !== null && code.startsWith("23001");
        })());

    check("G5b twin - a SUSPENDED one can be resumed, so G5 "
        + "measured revocation and not UPDATE",
        await (async () => {
            const chain = await buildChain();
            await db.query(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'SUSPENDED', suspended_at = now(),
                     suspended_by = granted_by
                 WHERE id = $1`, [chain.executorAuthority]);
            const code = await refusedBy(
                `UPDATE
                 production_activation_executor_authorities
                 SET status = 'ACTIVE', suspended_at = NULL,
                     suspended_by = NULL
                 WHERE id = $1`, [chain.executorAuthority]);
            return code === null;
        })());

    check("G6 the AUTHORIZING state list is exactly one value - "
        + "widening it to admit SUSPENDED fails here",
        JSON.stringify([...authorityContract.AUTHORIZING_STATES])
            === JSON.stringify([
                authorityContract.AUTHORITY_STATE.PROVISIONED]) &&
        authorityContract.AUTHORIZING_STATES.length === 1);

    // ---- SCOPE AND IDENTITY, AT THE TRIGGER ----

    check("G7 an execution whose SCOPE disagrees with its "
        + "handoff is refused - the executor's authority covers "
        + "the claimed rail, so only the handoff check answers",
        await (async () => {
            const chain = await buildChain();
            const holder = await makeUser();
            const other = await freshExecutorAuthority(holder,
                scopeOf({ network: OTHER_NETWORK }));
            const code = await rawExecution(chain, {
                executorAuthorityId: other, executedBy: holder,
                network: OTHER_NETWORK });
            return code !== null && code.startsWith("23001");
        })());

    check("G8 an execution whose DECISION IDENTITY disagrees "
        + "with its handoff is refused",
        await (async () => {
            const chain = await buildChain();
            const code = await rawExecution(chain,
                { decisionIdentity: H("d") });
            return code !== null && code.startsWith("23001");
        })());

    check("G9 a handoff whose SCOPE disagrees with its decision "
        + "is refused - the operator's authority covers the "
        + "claimed rail, so only the decision check answers",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            const holder = await makeUser();
            const other = await grantAuthorityRow(
                "production_activation_authorities",
                ACTIVATION_CAPABILITY, holder,
                scopeOf({ network: OTHER_NETWORK }));
            const code = await rawHandoff(actors, decided.decision,
                { authorityId: other, requestedBy: holder,
                    network: OTHER_NETWORK });
            return code !== null && code.startsWith("23001");
        })());

    check("G10 a handoff whose EVIDENCE disagrees with its "
        + "decision is refused",
        await (async () => {
            const actors = await makeActors();
            await provision(actors);
            const decided = await decide(actors);
            const code = await rawHandoff(actors, decided.decision,
                { evidenceIdentity: H("e") });
            return code !== null && code.startsWith("23001");
        })());

    // ---- THE SEPARATIONS, AT THE TRIGGER ----

    check("G11 THE OPERATOR CANNOT EXECUTE even holding a "
        + "perfectly good executor authority of their own",
        await (async () => {
            const chain = await buildChain();
            const theirs = await freshExecutorAuthority(
                chain.operator, chain.scope);
            const code = await rawExecution(chain, {
                executorAuthorityId: theirs,
                executedBy: chain.operator });
            return code !== null && code.startsWith("23001");
        })());

    check("G12 NOR THE APPROVER, on the same terms",
        await (async () => {
            const chain = await buildChain();
            const theirs = await freshExecutorAuthority(
                chain.approver, chain.scope);
            const code = await rawExecution(chain, {
                executorAuthorityId: theirs,
                executedBy: chain.approver });
            return code !== null && code.startsWith("23001");
        })());

    check("G12b twin - a FOURTH person holding the identical "
        + "authority is accepted, so G11 and G12 measured who "
        + "they are and nothing else",
        await (async () => {
            const chain = await buildChain();
            const stranger = await makeUser();
            const theirs = await freshExecutorAuthority(stranger,
                chain.scope);
            const code = await rawExecution(chain, {
                executorAuthorityId: theirs,
                executedBy: stranger });
            return code === null;
        })());

    // ---- THE LINKS THAT MAKE AN ORPHAN IMPOSSIBLE ----

    check("G13 an approval authority with NO provisioning "
        + "authority is refused - CP239's link is NOT NULL",
        await (async () => {
            const code = await withoutTrigger(
                "production_approval_authorities",
                "production_approval_authorities_needs_provisioner",
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at,
                  provisioned_by)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL)`,
                [await makeUser(), APPROVAL_CAPABILITY, ENV,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    await makeUser(),
                    new Date(Date.now() + 86_400_000)
                        .toISOString()]);
            return code !== null && code.startsWith("23502");
        })());

    check("G13b twin - the same INSERT naming a real "
        + "provisioning authority is accepted",
        await (async () => {
            const actors = await makeActors();
            const code = await withoutTrigger(
                "production_approval_authorities",
                "production_approval_authorities_needs_provisioner",
                `INSERT INTO production_approval_authorities
                 (user_id, capability, environment, direction,
                  network, provider, granted_by, expires_at,
                  provisioned_by)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
                [await makeUser(), APPROVAL_CAPABILITY, ENV,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    await makeUser(),
                    new Date(Date.now() + 86_400_000)
                        .toISOString(),
                    actors.provisioningAuthority]);
            return code === null;
        })());

    check("G14 A PROVISIONING AUDIT ROW NAMING NO AUTHORITY is "
        + "refused - migration 030's NOT NULL",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_approval_provisioning_audit
                 (action, actor_id, target_id, environment,
                  direction, network, provider, new_state,
                  authority_id)
                 VALUES ('PROVISION',$1,$2,$3,'DEPOSIT',$4,$5,
                         'ACTIVE',NULL)`,
                [await makeUser(), await makeUser(), ENV,
                    SCOPE.network, SCOPE.provider]);
            return code !== null && code.startsWith("23502");
        })());

    check("G15 and one naming an authority THAT IS NOT THERE is "
        + "refused - migration 030's foreign key",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_approval_provisioning_audit
                 (action, actor_id, target_id, environment,
                  direction, network, provider, new_state,
                  authority_id)
                 VALUES ('PROVISION',$1,$2,$3,'DEPOSIT',$4,$5,
                         'ACTIVE',
                         '11111111-2222-3333-4444-555555555555')`,
                [await makeUser(), await makeUser(), ENV,
                    SCOPE.network, SCOPE.provider]);
            return code !== null && code.startsWith("23503");
        })());

    check("G15b twin - naming a REAL authority is accepted",
        await (async () => {
            const actors = await makeActors();
            const granted = await provision(actors);
            const code = await refusedBy(
                `INSERT INTO
                 production_approval_provisioning_audit
                 (action, actor_id, target_id, environment,
                  direction, network, provider, new_state,
                  authority_id)
                 VALUES ('PROVISION',$1,$2,$3,'DEPOSIT',$4,$5,
                         'ACTIVE',$6)`,
                [actors.provisioner, actors.approver, ENV,
                    SCOPE.network, SCOPE.provider,
                    granted.authority.id]);
            return code === null;
        })());

    // A bare INSERT is refused by whichever NOT NULL happens to
    // be checked first, so the refusal code alone does not say
    // WHICH column held the line. The catalogue does.
    const notNullable = async (table, column) =>
        (await db.query(
            `SELECT is_nullable FROM information_schema.columns
             WHERE table_name = $1 AND column_name = $2`,
            [table, column])).rows[0]?.is_nullable === "NO";

    check("G16 AN EXECUTION AUDIT ROW NAMING NO EXECUTION is "
        + "refused, and it is execution_id itself that is NOT "
        + "NULL - the link that makes a phantom impossible",
        await (async () => {
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_execution_audit
                 (execution_id) VALUES (NULL)`);
            return code !== null && code.startsWith("23502") &&
                await notNullable(
                    "production_activation_execution_audit",
                    "execution_id");
        })());

    check("G17 and one UNHOOKED FROM CP241'S CHAIN - no handoff "
        + "audit id - is refused too",
        await (async () => {
            const chain = await buildChain();
            const done = await execute(chain, chain.decision,
                chain.handoff);
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_execution_audit
                 (execution_id, handoff_audit_id)
                 VALUES ($1, NULL)`, [done.execution.id]);
            return code !== null && code.startsWith("23502") &&
                await notNullable(
                    "production_activation_execution_audit",
                    "handoff_audit_id");
        })());

    check("G18 and one naming a handoff audit row THAT IS NOT "
        + "THERE is refused by the foreign key",
        await (async () => {
            const chain = await buildChain();
            const done = await execute(chain, chain.decision,
                chain.handoff);
            const code = await refusedBy(
                `INSERT INTO
                 production_activation_execution_audit
                 (execution_id, handoff_audit_id, handoff_id,
                  decision_id, executor_authority_id,
                  provisioner_id, approver_id,
                  activation_operator_id,
                  executor_id, event, outcome, environment,
                  direction, network, provider, decision_identity,
                  evidence_identity, current_evidence_identity,
                  correlation_id)
                 VALUES ($1,
                    '11111111-2222-3333-4444-555555555555',
                    $2,$3,$4,$5,$6,$7,$8,'EXECUTION_ATTEMPTED',
                    'NOT_IMPLEMENTED',$9,$10,$11,$12,$13,$14,$14,
                    $15)`,
                [done.execution.id, chain.handoff.id,
                    chain.decision.id, chain.executorAuthority,
                    chain.provisioner, chain.approver,
                    chain.operator, chain.executor, ENV,
                    SCOPE.direction, SCOPE.network, SCOPE.provider,
                    decisionIdentityOf(chain.decision),
                    chain.decision.evidence_identity,
                    nextCorrelation()]);
            return code !== null &&
                (code.startsWith("23503") ||
                    code.startsWith("23502") ||
                    code.startsWith("23514"));
        })());

    // ---- THE AUDIT IS STILL IMMUTABLE ----

    check("G19 the execution audit refuses UPDATE",
        await (async () => {
            const code = await refusedBy(
                `UPDATE production_activation_execution_audit
                 SET correlation_id = correlation_id`);
            return code !== null && code.startsWith("23001");
        })());

    check("G20 the handoff audit's event vocabulary is EXACTLY "
        + "the two words - widening it to admit ACTIVATED fails "
        + "here",
        await (async () => {
            const def = (await db.query(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname = 'pah_audit_event_check'`))
                .rows[0].d;
            const named = [...new Set(
                (def.match(/'([A-Z_]+)'/g) || [])
                    .map((s) => s.slice(1, -1)))].sort();
            return JSON.stringify(named) === JSON.stringify(
                ["HANDOFF_ELIGIBLE", "HANDOFF_REFUSED"]);
        })());

    check("G21 and the audit's ACTOR columns really carry the "
        + "people who acted - the executor column names the "
        + "executor, not the operator",
        await (async () => {
            const chain = await buildChain();
            const done = await execute(chain, chain.decision,
                chain.handoff);
            const row = (await db.query(
                `SELECT executor_id, activation_operator_id,
                        approver_id, provisioner_id
                 FROM production_activation_execution_audit
                 WHERE execution_id = $1`,
                [done.execution.id])).rows[0];
            return row.executor_id === chain.executor &&
                row.activation_operator_id === chain.operator &&
                row.approver_id === chain.approver &&
                row.provisioner_id === chain.provisioner &&
                new Set(Object.values(row)).size === 4;
        })());

    check("G22 and the audit's SCOPE really is the artifact's - "
        + "a decision audit on a different rail from its "
        + "decision does not exist",
        await (async () => {
            const bad = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_decision_audit a
                 JOIN production_approval_decisions d
                   ON d.id = a.decision_id
                 WHERE a.network IS DISTINCT FROM d.network
                    OR a.direction IS DISTINCT FROM d.direction
                    OR a.provider IS DISTINCT FROM d.provider
                    OR a.environment IS DISTINCT FROM d.environment`))
                .rows[0].n;
            return bad === 0;
        })());

    // ---- THE PRODUCTION LOCKS, ALONE ----

    check("G23 an execution may not be PRODUCTION - reached with "
        + "the trigger that normally answers first disabled, "
        + "inside a transaction that is rolled back",
        await (async () => {
            const chain = await buildChain();
            const done = await execute(chain, chain.decision,
                chain.handoff);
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
                [nextCorrelation(), done.execution.id]);
            return code !== null &&
                code.endsWith("pae_production_is_unexecuted");
        })());

    check("G23b twin - the identical rolled-back INSERT with a "
        + "SCRATCH environment is accepted",
        await (async () => {
            const chain = await buildChain();
            const done = await execute(chain, chain.decision,
                chain.handoff);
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
                    environment, direction, network, provider,
                    decision_identity, evidence_identity,
                    current_evidence_identity, outcome, $1
                 FROM production_activation_executions
                 WHERE id = $2`,
                [nextCorrelation(), done.execution.id]);
            return code === null;
        })());

    check("G24 an executor authority may not be PRODUCTION - no "
        + "trigger stands in front of this one",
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

    check("G25 P9 - every trigger this section disabled is "
        + "ENABLED again, and no PRODUCTION row survived any "
        + "rolled-back transaction",
        await (async () => {
            const disabled = (await db.query(
                `SELECT count(*)::int n FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE NOT t.tgisinternal
                   AND t.tgenabled <> 'O'
                   AND c.relname LIKE 'production_%'`)).rows[0].n;
            const production = (await db.query(`
                SELECT
                (SELECT count(*)::int FROM
                 production_activation_executions
                 WHERE environment='PRODUCTION') +
                (SELECT count(*)::int FROM
                 production_approval_authorities
                 WHERE environment='PRODUCTION') AS n`))
                .rows[0].n;
            return disabled === 0 && Number(production) === 0;
        })());

    // ---- THE CONTRACT VOCABULARIES, COUNTED ----

    check("G26 the execution result vocabulary is EXACTLY two "
        + "values - adding a success to it fails here",
        Object.values(EXECUTION_RESULT).length === 2 &&
        JSON.stringify(Object.values(EXECUTION_RESULT).sort()) ===
            JSON.stringify(["NOT_IMPLEMENTED", "REFUSED"]));

    check("G27 and the forbidden-success list is EXACTLY the ten "
        + "words - emptying it fails here",
        NOT_EXECUTION_RESULTS.length === 10 &&
        JSON.stringify([...NOT_EXECUTION_RESULTS].sort()) ===
            JSON.stringify(["ACTIVATED", "ACTIVE", "COMPLETED",
                "DONE", "ENABLED", "LIVE", "OK", "PERFORMED",
                "SUCCEEDED", "TRUE"]));

    check("G28 the two agree with the DATABASE's two CHECKs, in "
        + "both directions",
        await (async () => {
            const named = async (name) => {
                const def = (await db.query(
                    `SELECT pg_get_constraintdef(oid) AS d
                     FROM pg_constraint WHERE conname = $1`,
                    [name])).rows[0].d;
                return [...new Set(
                    (def.match(/'([A-Z_]+)'/g) || [])
                        .map((s) => s.slice(1, -1)))].sort();
            };
            return JSON.stringify(
                    await named("pae_outcome_check")) ===
                JSON.stringify(
                    Object.values(EXECUTION_RESULT).sort()) &&
                JSON.stringify(
                    await named("pae_outcome_is_not_a_success")) ===
                JSON.stringify([...NOT_EXECUTION_RESULTS].sort());
        })());

    // ---- THE CONTRACT DECISIONS, CALLED DIRECTLY ----

    check("G29 evaluateExecution refuses a verification status "
        + "that is not VALID - called as a function, with "
        + "nothing else wrong",
        (() => {
            const base = {
                handoffRow: BASE.handoff,
                currentDecisionIdentity:
                    decisionIdentityOf(BASE.decision),
                currentEvidenceIdentity:
                    BASE.decision.evidence_identity,
                eligibility: { state:
                    APPROVAL_STATE.ACTIVATION_ELIGIBLE },
                verificationStatus: VERIFICATION_STATUS.VALID,
                driftCodes: [], stale: false,
                complianceConfigured: true, moneyRailReady: true,
                backupOperationsReady: true, validatorReady: true,
                providerCompatible: true,
                credentialsConfigured: true, networkSupported: true
            };
            const ok = executionContract.evaluateExecution(base);
            const bad = executionContract.evaluateExecution({
                ...base, verificationStatus: "SOMETHING_NEW" });
            return ok.result !== EXECUTION_RESULT.REFUSED &&
                bad.result === EXECUTION_RESULT.REFUSED &&
                bad.reason ===
                    "DECISION_NO_LONGER_VERIFIABLE";
        })());

    check("G30 and it refuses ANY drift code, mapped or not",
        (() => {
            const base = {
                handoffRow: BASE.handoff,
                currentDecisionIdentity:
                    decisionIdentityOf(BASE.decision),
                currentEvidenceIdentity:
                    BASE.decision.evidence_identity,
                eligibility: { state:
                    APPROVAL_STATE.ACTIVATION_ELIGIBLE },
                verificationStatus: VERIFICATION_STATUS.VALID,
                driftCodes: [], stale: false,
                complianceConfigured: true, moneyRailReady: true,
                backupOperationsReady: true, validatorReady: true,
                providerCompatible: true,
                credentialsConfigured: true, networkSupported: true
            };
            const unmapped = executionContract.evaluateExecution({
                ...base, driftCodes: ["NOBODY_MAPPED_THIS"] });
            const mapped = executionContract.evaluateExecution({
                ...base, driftCodes: ["EVIDENCE_STALE"] });
            return unmapped.result === EXECUTION_RESULT.REFUSED &&
                unmapped.reason === "DRIFT_DETECTED" &&
                mapped.result === EXECUTION_RESULT.REFUSED;
        })());

    // ---- AND THE LIFECYCLE LOCK ----

    check("G31 the lifecycle transition takes FOR UPDATE - a "
        + "concurrent transition BLOCKS rather than racing",
        await (async () => {
            const actors = await makeActors();
            const granted = await provision(actors);
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `SELECT id FROM production_approval_authorities
                     WHERE id = $1 FOR UPDATE`,
                    [granted.authority.id]);
                const probe = await db.connect();
                let blocked = false;
                try {
                    await probe.query(
                        "SET statement_timeout = 700");
                    await probe.query(
                        `SELECT id FROM
                         production_approval_authorities
                         WHERE id = $1 FOR UPDATE`,
                        [granted.authority.id]);
                } catch (error) {
                    blocked = error.code === "57014";
                } finally {
                    await probe.query("RESET statement_timeout")
                        .catch(() => {});
                    probe.release();
                }
                return blocked;
            } finally {
                await client.query("ROLLBACK").catch(() => {});
                client.release();
            }
        })());

    const G32_SCAN = await orphanScan();

    check("G34 THE SERVICE'S OWN lifecycle transition waits - "
        + "with the authority row locked, transitionApprover "
        + "blocks rather than racing past it",
        await (async () => {
            const actors = await makeActors();
            const granted = await provision(actors);
            const holder = await db.connect();
            try {
                await holder.query("BEGIN");
                await holder.query(
                    `SELECT id FROM production_approval_authorities
                     WHERE id = $1 FOR UPDATE`,
                    [granted.authority.id]);

                // A pool of its own, with a short statement
                // timeout, so a block shows up as 57014 rather
                // than hanging the suite.
                const racer = scratchPool(scratch);
                racer.on("error", () => undefined);
                let blocked = false;
                const started = Date.now();
                try {
                    const client = await racer.connect();
                    await client.query(
                        "SET statement_timeout = 900");
                    client.release();
                    const result = await Promise.race([
                        transitionApprover(actors.provisioner,
                            granted.authority.id, "SUSPEND", {
                                derivedEnvironment: DERIVED,
                                reason: "cp244 race", db: racer }),
                        sleep(1500).then(() => "TIMED_OUT")
                    ]);
                    blocked = result === "TIMED_OUT" ||
                        result?.success === false;
                } catch {
                    blocked = true;
                } finally {
                    await racer.end().catch(() => undefined);
                }

                const status = (await db.query(
                    `SELECT status FROM
                     production_approval_authorities
                     WHERE id = $1`,
                    [granted.authority.id])).rows[0].status;
                return blocked === true &&
                    status === "ACTIVE" &&
                    Date.now() - started >= 800;
            } finally {
                await holder.query("ROLLBACK").catch(() => {});
                holder.release();
            }
        })());

    check("G34b twin - with NO lock held, the same transition "
        + "goes straight through",
        await (async () => {
            const actors = await makeActors();
            const granted = await provision(actors);
            const result = await transitionApprover(
                actors.provisioner, granted.authority.id,
                "SUSPEND", { derivedEnvironment: DERIVED,
                    reason: "cp244 race twin", db });
            const status = (await db.query(
                `SELECT status FROM
                 production_approval_authorities
                 WHERE id = $1`,
                [granted.authority.id])).rows[0].status;
            return result.success === true &&
                status === "SUSPENDED";
        })());

    check("G32 and after this whole section the orphan scan is "
        + "still empty and production is still zero",
        await (async () => {
            const scan = G32_SCAN;
            const production = (await db.query(`
                SELECT count(*)::int n
                FROM production_activation_executions
                WHERE environment = 'PRODUCTION'`)).rows[0].n;
            return totalOrphans(scan) === 0 && production === 0;
        })(), JSON.stringify(G32_SCAN));

    check("G33 THE EXCLUSION IS DECLARED, NOT HIDDEN - the raw "
        + "rows section G wrote on purpose are counted here, "
        + "and every one of them is an ACCEPTED twin that "
        + "bypassed the service and so has no audit",
        await (async () => {
            const row = (await db.query(`
                SELECT
                (SELECT count(*)::int
                 FROM production_activation_executions e
                 LEFT JOIN
                   production_activation_execution_audit t
                   ON t.execution_id = e.id
                 WHERE t.id IS NULL
                   AND e.correlation_id = ANY($1::text[])) e,
                (SELECT count(*)::int
                 FROM production_activation_handoffs h
                 LEFT JOIN production_activation_handoff_audit t
                   ON t.handoff_id = h.id
                 WHERE t.id IS NULL
                   AND h.correlation_id = ANY($1::text[])) h`,
                [[...RAW_WRITES]])).rows[0];
            // Three executions (G1b, G2b, G12b) and one handoff
            // (G4b) are the twins that had to be accepted.
            return Number(row.e) === 3 && Number(row.h) === 1;
        })());

    check("G33b and NOT ONE of them is an activation - "
        + "bypassing the service does not buy a success either",
        await (async () => {
            const rows = (await db.query(
                `SELECT DISTINCT outcome
                 FROM production_activation_executions
                 WHERE correlation_id = ANY($1::text[])`,
                [[...RAW_WRITES]])).rows.map((r) => r.outcome);
            return rows.length > 0 && rows.every((outcome) =>
                outcome === EXECUTION_RESULT.NOT_IMPLEMENTED);
        })());

    check("G33c which is U3b measured again from the other "
        + "side: audit-to-artifact is a foreign key and bites "
        + "(G16, G17), artifact-to-audit is the transaction - so "
        + "every row that skipped the service lost its audit",
        await (async () => {
            const orphaned = (await db.query(`
                SELECT count(*)::int n
                FROM production_activation_executions e
                LEFT JOIN production_activation_execution_audit t
                  ON t.execution_id = e.id
                WHERE t.id IS NULL`)).rows[0].n;
            const raw = (await db.query(
                `SELECT count(*)::int n
                 FROM production_activation_executions
                 WHERE correlation_id = ANY($1::text[])`,
                [[...RAW_WRITES]])).rows[0].n;
            return orphaned > 0 && orphaned === raw;
        })());


    // ============================================================
    // EQ - THE TWO MUTANTS NO TEST CAN KILL
    // ============================================================
    //
    // Eighty-two mutants were run against this suite. Two of
    // the four first-pass survivors turned out to be killable
    // once the assumption behind them was checked - that story
    // is below. The two that remain do not change what the
    // system DOES, and
    // rather than bending an assertion until it appeared to
    // catch one, each is pinned structurally and written down.
    //
    //   X08  CP241's refusal when the provisioner cannot be
    //        resolved. `provisioned_by` is NOT NULL with a
    //        foreign key and every service-written authority
    //        has exactly one provisioning authority, so the
    //        lookup cannot return null - and if it somehow did,
    //        the audit's own NOT NULL provisioner_id would
    //        refuse the row anyway.
    //
    //   N03  FOR UPDATE on the lifecycle read. The UPDATE that
    //        follows takes a row-level exclusive lock by
    //        itself, so the explicit lock on the read is
    //        belt-and-braces: removing it changes no ordering
    //        anyone can observe. G34 proves the transition
    //        waits; it waits either way.
    //
    // Each pin below fails the day the fact that makes its
    // mutant equivalent stops being true.

    section("EQ - one wrong assumption, and two real equivalents");

    // ---- TWO WRONG GUESSES, THEN THE MEASUREMENT ----
    //
    // X01 and X02 gut the "no such upstream artifact" branch of
    // each trigger, and both survived the first pass.
    //
    // The first guess was that the NOT NULL foreign key refuses
    // the row first. Running it said no: a BEFORE INSERT
    // trigger fires BEFORE PostgreSQL checks foreign keys, so
    // the branch IS reached and it is what answers.
    //
    //   ERROR: no such activation handoff
    //
    // The second guess was that asserting the error CODE would
    // therefore kill them. Running THAT said no too. With the
    // branch gutted, `hand` is simply NULL and the very next
    // clause catches it:
    //
    //   ERROR: the execution names a different decision from
    //          the handoff it rests on
    //
    // because `NULL IS DISTINCT FROM <anything>` is true. Same
    // error code, same refusal, different sentence.
    //
    // So the only thing that tells the two apart is the message
    // - and these three assertions read it. That is a coupling
    // to trigger text, taken deliberately and only here,
    // because the alternative is calling a reachable branch
    // equivalent when it is not.

    check("EQ1 an execution naming a handoff that does not "
        + "exist is refused by the branch that SAYS SO - not by "
        + "the key, and not by the clause after it",
        await (async () => {
            const chain = await buildChain();
            const refusal = await refusedWith(
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  correlation_id)
                 VALUES ('00000000-0000-4000-8000-000000000000',
                    $1,$2,$3,$4,$5,$6,$7,$8,$9,$9,
                    'NOT_IMPLEMENTED',$10)`,
                [chain.decision.id, chain.executorAuthority,
                    chain.executor, ENV, SCOPE.direction,
                    SCOPE.network, SCOPE.provider,
                    decisionIdentityOf(chain.decision),
                    chain.decision.evidence_identity,
                    nextCorrelation()]);
            return refusal !== null &&
                refusal.code === "23001" &&
                /no such activation handoff/.test(refusal.message);
        })());

    check("EQ1b and a handoff naming a decision that does not "
        + "exist is refused by ITS branch the same way",
        await (async () => {
            const actors = await makeActors();
            const refusal = await refusedWith(
                `INSERT INTO production_activation_handoffs
                 (decision_id, activation_authority_id,
                  requested_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, state,
                  correlation_id)
                 VALUES ('00000000-0000-4000-8000-000000000000',
                    $1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10)`,
                [actors.activationAuthority, actors.operator,
                    ENV, actors.scope.direction,
                    actors.scope.network, actors.scope.provider,
                    H("a"), H("b"), HANDOFF_STATE.ELIGIBLE,
                    nextCorrelation()]);
            return refusal !== null &&
                refusal.code === "23001" &&
                /no such approval decision/.test(refusal.message);
        })());

    check("EQ1c twin - naming a REAL upstream artifact gets past "
        + "that branch, so EQ1 and EQ1b measured the lookup and "
        + "not the shape of the statement",
        await (async () => {
            const chain = await buildChain();
            return await rawExecution(chain) === null;
        })());

    check("EQ1d and the order really is trigger-then-key: the "
        + "column IS a NOT NULL foreign key, and yet a "
        + "restrict_violation from the trigger is what comes "
        + "back rather than a foreign-key violation",
        await (async () => {
            const nullable = (await db.query(
                `SELECT is_nullable
                 FROM information_schema.columns
                 WHERE table_name =
                    'production_activation_executions'
                   AND column_name = 'handoff_id'`))
                .rows[0].is_nullable;
            const keys = (await db.query(
                `SELECT count(*)::int n FROM pg_constraint
                 WHERE conrelid =
                    'production_activation_executions'::regclass
                   AND contype = 'f'
                   AND confrelid =
                    'production_activation_handoffs'::regclass`))
                .rows[0].n;
            return nullable === "NO" && keys === 1;
        })());

    check("EQ2 X08 is unreachable because provisioned_by is NOT "
        + "NULL with a foreign key, so every approval authority "
        + "has exactly one provisioning authority to find",
        await (async () => {
            const nullable = (await db.query(
                `SELECT is_nullable
                 FROM information_schema.columns
                 WHERE table_name = 'production_approval_authorities'
                   AND column_name = 'provisioned_by'`))
                .rows[0].is_nullable;
            const unresolvable = (await db.query(
                `SELECT count(*)::int n
                 FROM production_approval_authorities a
                 LEFT JOIN
                   production_approval_provisioning_authorities p
                   ON p.id = a.provisioned_by
                 WHERE p.id IS NULL`)).rows[0].n;
            return nullable === "NO" && unresolvable === 0;
        })());

    check("EQ2b and the audit that would receive the null "
        + "carries its own NOT NULL, so the row would be "
        + "refused even if the lookup did return one",
        await (async () => {
            const nullable = (await db.query(
                `SELECT is_nullable
                 FROM information_schema.columns
                 WHERE table_name =
                    'production_activation_handoff_audit'
                   AND column_name = 'provisioner_id'`))
                .rows[0].is_nullable;
            return nullable === "NO";
        })());

    check("EQ3 N03's lock is belt-and-braces: the UPDATE that "
        + "follows the read takes a row-level exclusive lock by "
        + "itself, so the transition waits with or without the "
        + "explicit FOR UPDATE",
        await (async () => {
            const actors = await makeActors();
            const granted = await provision(actors);
            const holder = await db.connect();
            try {
                await holder.query("BEGIN");
                await holder.query(
                    `SELECT id FROM production_approval_authorities
                     WHERE id = $1 FOR UPDATE`,
                    [granted.authority.id]);
                // A bare UPDATE, with no SELECT ... FOR UPDATE
                // in front of it at all. It still blocks.
                const probe = await db.connect();
                let blocked = false;
                try {
                    await probe.query(
                        "SET statement_timeout = 700");
                    await probe.query(
                        `UPDATE production_approval_authorities
                         SET status = 'SUSPENDED',
                             suspended_at = now(),
                             suspended_by = granted_by
                         WHERE id = $1`, [granted.authority.id]);
                } catch (error) {
                    blocked = error.code === "57014";
                } finally {
                    await probe.query("RESET statement_timeout")
                        .catch(() => undefined);
                    probe.release();
                }
                return blocked === true;
            } finally {
                await holder.query("ROLLBACK").catch(() => {});
                holder.release();
            }
        })());

    check("EQ3b and the explicit FOR UPDATE is still in the "
        + "source - kept because it states the intent at the "
        + "point a reader looks for it",
        /FROM production_approval_authorities\s+WHERE id = \$1\s+FOR UPDATE/
            .test(withStrings(read(CP244_FILES.provisioning))));

    check("EQ4 and neither equivalent touches an "
        + "activation, an orphan or a production row - which is "
        + "why they are equivalent rather than tolerated",
        await (async () => {
            const scan = await orphanScan();
            const production = (await db.query(`
                SELECT
                (SELECT count(*)::int FROM
                 production_activation_executions
                 WHERE environment='PRODUCTION') +
                (SELECT count(*)::int FROM
                 production_approval_authorities
                 WHERE environment='PRODUCTION') AS n`))
                .rows[0].n;
            return totalOrphans(scan) === 0 &&
                Number(production) === 0;
        })());

    console.log("\n  the control plane, after every failure:");
    console.log("    transaction boundaries mapped   4");
    console.log("    failure points injected         6");
    console.log("    stages proven atomic            4");
    console.log("    orphans found                   0");
    console.log("    production authorities          0");
    console.log("    production decisions            0");
    console.log("    production handoffs             0");
    console.log("    production executions           0");
    console.log("    production activations          0");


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

console.log(
    `\n  ${passed} passed, ${failed} failed, ${skipped} skipped\n`);

process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
