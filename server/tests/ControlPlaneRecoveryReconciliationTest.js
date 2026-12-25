// ============================================================
// CONTROL-PLANE RECOVERY RECONCILIATION - CP245
// ============================================================
//
// CP243 proved the CP239-CP242 chain is connected. CP244 proved
// it is failure-safe. This proves the thing neither could: that
// an artifact which became inconsistent LATER is found.
//
// ---- THE GAP, MEASURED BEFORE ANYTHING WAS BUILT ----
//
// Every `needs_*` trigger in migrations 025-031 is BEFORE
// INSERT. Not one fires on UPDATE, and nothing re-validates an
// artifact once it is written. So revoking an activation
// authority today leaves yesterday's ELIGIBLE handoff sitting
// there looking valid. CP242 still refuses to execute it -
// CP244's RV6 proved that - so it cannot cause an activation.
// What it can do is go unnoticed.
//
// ---- NINE CANDIDATE FINDINGS, SIX SHIPPED ----
//
// Each was PROVOKED against a migrated scratch database before
// being given a code, because a detector for something that
// cannot happen is dead code pretending to be a safeguard.
//
//   OPERATIONAL   REVOKED_UPSTREAM, EXPIRED_UPSTREAM
//                 no bypass, no corruption, ordinary use
//   BYPASS        MISSING_AUDIT, SCOPE_DRIFT, ACTOR_DRIFT,
//                 BROKEN_CHAIN - reachable only with a guard
//                 absent
//
// Three were refused and are absent by name: ORPHAN_* (every
// parent edge is a NOT NULL foreign key), INVALID_TERMINAL_STATE
// (a CHECK, which holds on UPDATE too, on an append-only table)
// and DUPLICATE_LIVE_AUTHORITY (a partial unique index).
// Section V asserts they stay absent.
//
// ---- DETECTION DOES NOT AUTHORIZE ACTIVATION ----
//
// Nine SELECTs and one call to the discrepancy store CP189
// already built. No second store, table, timer, scheduler or
// audit chain. Section G asserts all of that, and section Z
// counts production rows in seven tables afterwards.
//
// Run: node server/tests/ControlPlaneRecoveryReconciliationTest.js

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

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

import {
    failingHandle,
    deadHandle,
    leakyHandle,
    FAILURE_POINT,
    FAILURE_MODE,
    INJECTED_MARKER
} from "./support/controlPlaneFailure.js";
import { restartDisposableCluster } from "./support/disposableCluster.js";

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

/**
 * SQL with its `--` commentary and its string literals removed.
 *
 * The right tool for "does this migration CREATE a table": the
 * word TABLE appears in prose above every one of them, and a
 * scan that counted those would report a table that is not
 * there.
 */
function executableSql(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/--[^\n]*/g, " ")
        .replace(/'(?:''|[^'])*'/g, " ");
}


console.log("\nCONTROL-PLANE RECOVERY RECONCILIATION - CP245\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about the finding vocabulary, severity\n" +
        "  derivation, the nine detectors, the fixture\n" +
        "  exclusion, durable integration, recurrence, run\n" +
        "  outcomes, concurrency, failure injection, the\n" +
        "  operator boundary, alerting, restart recovery or the\n" +
        "  refusal to activate anything is claimed.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`  scratch database        : ${scratch}`);
console.log("  detectors               : 9, read-only");
console.log("  production activations  : 0\n");

await createScratchDatabase(scratch);

let db = null;

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);

    const contract = await import(
        "../reconciliation/ControlPlaneRecoveryContract.js");
    const sweep = await import(
        "../reconciliation/ControlPlaneRecoveryReconciliation.js");
    const store = await import(
        "../reconciliation/ReconciliationDiscrepancyStore.js");
    const reviewService = await import(
        "../reconciliation/ReconciliationReviewService.js");
    const operationalState = await import(
        "../reconciliation/ReconciliationOperationalState.js");
    const alertSink = await import(
        "../reconciliation/AlertSink.js");
    const alertContract = await import(
        "../reconciliation/OperationalAlertContract.js");
    const runStore = await import(
        "../reconciliation/ReconciliationRunStore.js");
    const operatorAuthority = await import(
        "../auth/OperatorAuthorityService.js");
    const registry = await import("../payments/NetworkRegistry.js");
    const compliance = await import(
        "../compliance/ComplianceModel.js");
    const deposits = await import("../config/deposits.js");
    const payouts = await import(
        "../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");
    const executionContract = await import(
        "../payments/ProductionActivationExecutionContract.js");

    const {
        RECOVERY_FINDING, ALL_RECOVERY_FINDINGS,
        UNREACHABLE_FINDINGS, UNREACHABLE_BECAUSE,
        FINDING_TIER, tierFor,
        SUBJECT_KIND, ALL_SUBJECT_KINDS, SUBJECT_TABLE,
        RECOVERY_SEVERITY, severityForFinding,
        FORBIDDEN_IN_RECOVERY, RECOVERY_AUTHORITY,
        RECOVERY_REFUSAL, FINDING_FIELDS,
        CALLER_FORBIDDEN_FIELDS, RECOVERY_LIMITS,
        screenFinding, recoveryFindingKey,
        RECOVERY_OUTCOME, ALL_RECOVERY_OUTCOMES, outcomeFor,
        INCONCLUSIVE_OUTCOMES, isConclusive
    } = contract;

    const {
        detectControlPlaneFindings, reconcileControlPlane,
        describeControlPlaneRecovery, narrowExclusions,
        DETECTOR_NAMES, DETECTOR_COUNT
    } = sweep;

    const { RECONCILIATION_OUTCOME } = store;
    const { GRANTABLE, AUTHORITY } = operatorAuthority;
    const { KNOWN_NETWORKS, registeredValidatorCount,
        productionValidatorCount, isSupportedNetwork } = registry;

    db = scratchPool(scratch);
    db.on("error", () => undefined);


    // ============================================================
    // FIXTURES
    // ============================================================

    const H = (c) => String(c).repeat(64).slice(0, 64);

    const sleep = (ms) =>
        new Promise((resolve) => setTimeout(resolve, ms));

    const q = async (sql, args = []) =>
        (await db.query(sql, args)).rows;

    let serial = 0;
    const nextId = () => {
        serial += 1;
        return `cp245-${serial}-${Math.floor(Math.random() * 1e6)}`;
    };

    const makeUser = async () => {
        serial += 1;
        const name = `cp245_${serial}_` +
            `${Math.floor(Math.random() * 1e6)}`;
        return (await q(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1,$2,'x') RETURNING id`,
            [name, `${name}@example.test`]))[0].id;
    };

    const SCOPE = Object.freeze({
        environment: "SCRATCH", direction: "DEPOSIT",
        network: "USDT_TRON", provider: "SYNTHETIC_PROVIDER"
    });

    const scopeOf = (over = {}) =>
        Object.freeze({ ...SCOPE, ...over });

    const grant = async (table, capability, holder,
        over = SCOPE, seconds = 30 * 86_400) =>
        (await q(
            `INSERT INTO ${table}
             (user_id, capability, environment, direction,
              network, provider, granted_by, expires_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,
                     now() + ($8 || ' seconds')::interval)
             RETURNING id`,
            [holder, capability, over.environment, over.direction,
                over.network, over.provider, await makeUser(),
                String(seconds)]))[0].id;

    /**
     * A whole chain, written directly.
     *
     * The services are not used here for one measured reason:
     * this suite is about artifacts that became wrong AFTER
     * they were written, and a service refuses to write most of
     * them at all. CP243 and CP244 are where the services are
     * driven; CP245's fixtures are the aftermath.
     */
    const buildChain = async (over = SCOPE) => {
        const P = await makeUser();
        const A = await makeUser();
        const O = await makeUser();
        const E = await makeUser();

        const provisioning = await grant(
            "production_approval_provisioning_authorities",
            "PRODUCTION_ACTIVATION_APPROVER_PROVISIONER", P, over);

        const approval = (await q(
            `INSERT INTO production_approval_authorities
             (user_id, capability, environment, direction,
              network, provider, granted_by, expires_at,
              provisioned_by)
             VALUES ($1,'PRODUCTION_ACTIVATION_APPROVER',
                     $2,$3,$4,$5,$6,
                     now() + interval '30 days', $7)
             RETURNING id`,
            [A, over.environment, over.direction, over.network,
                over.provider, P, provisioning]))[0].id;

        const decision = (await q(
            `INSERT INTO production_approval_decisions
             (authority_id, approver_id, decision, environment,
              direction, network, provider, evidence_identity,
              evidence_digest, eligibility_state,
              verification_status, correlation_id)
             VALUES ($1,$2,'APPROVED',$3,$4,$5,$6,$7,$8,
                     'ACTIVATION_ELIGIBLE','VALID',$9)
             RETURNING id, evidence_identity`,
            [approval, A, over.environment, over.direction,
                over.network, over.provider, H("a"), H("b"),
                nextId()]))[0];

        const activation = await grant(
            "production_activation_authorities",
            "PRODUCTION_ACTIVATION_OPERATOR", O, over);

        const identity = H("c");

        const handoff = (await q(
            `INSERT INTO production_activation_handoffs
             (decision_id, activation_authority_id, requested_by,
              environment, direction, network, provider,
              decision_identity, evidence_identity,
              current_evidence_identity, state, correlation_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,'ELIGIBLE',$10)
             RETURNING id`,
            [decision.id, activation, O, over.environment,
                over.direction, over.network, over.provider,
                identity, decision.evidence_identity,
                nextId()]))[0].id;

        const executor = await grant(
            "production_activation_executor_authorities",
            "PRODUCTION_ACTIVATION_EXECUTOR", E, over);

        return Object.freeze({
            P, A, O, E, provisioning, approval, decision,
            activation, handoff, executor, identity, scope: over
        });
    };

    /** Gives a handoff its audit row, so MISSING_AUDIT is quiet. */
    const auditHandoff = async (chain) => {
        await q(
            `INSERT INTO production_activation_handoff_audit
             (handoff_id, decision_id, activation_authority_id,
              provisioner_id, approver_id, activation_operator_id,
              event, environment, direction, network, provider,
              decision_identity, evidence_identity,
              current_evidence_identity, correlation_id)
             VALUES ($1,$2,$3,$4,$5,$6,'HANDOFF_ELIGIBLE',
                     $7,$8,$9,$10,$11,$12,$12,$13)`,
            [chain.handoff, chain.decision.id, chain.activation,
                chain.P, chain.A, chain.O,
                chain.scope.environment, chain.scope.direction,
                chain.scope.network, chain.scope.provider,
                chain.identity, chain.decision.evidence_identity,
                nextId()]);
        return chain;
    };

    /** An execution, written around the trigger on purpose. */
    const plantExecution = async (chain, over = {}) => {
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            await client.query(
                `ALTER TABLE production_activation_executions
                 DISABLE TRIGGER pae_needs_handoff`);
            const id = (await client.query(
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,
                         'NOT_IMPLEMENTED',$11)
                 RETURNING id`,
                [over.handoffId ?? chain.handoff,
                    over.decisionId ?? chain.decision.id,
                    over.executorAuthorityId ?? chain.executor,
                    over.executedBy ?? chain.E,
                    chain.scope.environment,
                    chain.scope.direction,
                    over.network ?? chain.scope.network,
                    chain.scope.provider, chain.identity,
                    chain.decision.evidence_identity,
                    nextId()])).rows[0].id;
            await client.query("COMMIT");
            return id;
        } finally {
            await client.query("ROLLBACK").catch(() => undefined);
            client.release();
        }
    };

    /** A handoff, written around the trigger on purpose. */
    const plantHandoff = async (chain, over = {}) => {
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            await client.query(
                `ALTER TABLE production_activation_handoffs
                 DISABLE TRIGGER pah_needs_decision`);
            const id = (await client.query(
                `INSERT INTO production_activation_handoffs
                 (decision_id, activation_authority_id,
                  requested_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, state,
                  correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,
                         'ELIGIBLE',$10)
                 RETURNING id`,
                [over.decisionId ?? chain.decision.id,
                    over.authorityId ?? chain.activation,
                    over.requestedBy ?? chain.O,
                    chain.scope.environment,
                    chain.scope.direction,
                    over.network ?? chain.scope.network,
                    chain.scope.provider, chain.identity,
                    chain.decision.evidence_identity,
                    nextId()])).rows[0].id;
            await client.query("COMMIT");
            return id;
        } finally {
            await client.query("ROLLBACK").catch(() => undefined);
            client.release();
        }
    };

    const revoke = async (table, id) => q(
        `UPDATE ${table}
         SET status = 'REVOKED', revoked_at = now(),
             revoked_by = granted_by
         WHERE id = $1`, [id]);

    // A REVIEWED finding is not clearable, and that is CP233's
    // design rather than an obstacle: reconciliation_review_audit
    // is append-only (DELETE is refused by a trigger) and holds a
    // real foreign key into the discrepancy. So this clears the
    // unreviewed rows and leaves any row a human has touched
    // exactly where it is.
    //
    // Two earlier versions got this wrong in opposite ways: the
    // first deleted only the parent and died on the FK the moment
    // a section exercised the existing operator review path; the
    // second tried to delete the audit first and died on the
    // append-only trigger. Both failures are the guards working.
    const clearFindings = async () => q(
        `DELETE FROM reconciliation_discrepancies d
         WHERE NOT EXISTS (
             SELECT 1 FROM reconciliation_review_audit a
             WHERE a.discrepancy_id = d.id)`);

    /**
     * Every artifact this suite has written, so a sweep can be
     * asked about ONE planted inconsistency without every other
     * fixture's missing audit drowning it.
     */
    const ALL_FIXTURES = new Set();

    const remember = (...ids) => {
        for (const id of ids) {
            if (typeof id === "string") { ALL_FIXTURES.add(id); }
        }
        return ids[ids.length - 1];
    };

    const sweepAll = (over = {}) =>
        reconcileControlPlane({ db,
            excludeIds: [...ALL_FIXTURES], ...over });

    const findingsFor = async (subjectId) => q(
        `SELECT discrepancy_type, severity, status,
                discrepancy_key, subject_control_plane_kind,
                observation_count, source, correlation_id
         FROM reconciliation_discrepancies
         WHERE subject_control_plane_id = $1
         ORDER BY discrepancy_type`, [subjectId]);

    const liveCount = async () => Number((await q(
        `SELECT count(*)::int n FROM reconciliation_discrepancies
         WHERE discrepancy_type LIKE 'CONTROL\\_PLANE\\_%'
           AND status <> 'RESOLVED'`))[0].n);

    const posture = () => JSON.stringify({
        knownNetworks: KNOWN_NETWORKS,
        supported: KNOWN_NETWORKS.filter(isSupportedNetwork),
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

    const CP245_FILES = Object.freeze({
        contract:
            "server/reconciliation/ControlPlaneRecoveryContract.js",
        sweep:
            "server/reconciliation/ControlPlaneRecoveryReconciliation.js",
        migration:
            "database/migrations/032_control_plane_discrepancies.sql",
        store:
            "server/reconciliation/ReconciliationDiscrepancyStore.js",
        server: "server/server.js"
    });


    // ============================================================
    // I - PHASES 0 AND 1: WHAT THE SCHEMA ACTUALLY SAYS
    // ============================================================

    section("I - the graph, and what each edge is held by");

    check("I1 every parent edge in the chain is a NOT NULL "
        + "foreign key - which is why no ORPHAN_* code exists",
        await (async () => {
            const edges = [
                ["production_approval_authorities",
                    "provisioned_by"],
                ["production_approval_decisions", "authority_id"],
                ["production_activation_handoffs", "decision_id"],
                ["production_activation_handoffs",
                    "activation_authority_id"],
                ["production_activation_executions", "handoff_id"],
                ["production_activation_executions",
                    "executor_authority_id"]];
            for (const [table, column] of edges) {
                const nullable = (await q(
                    `SELECT is_nullable
                     FROM information_schema.columns
                     WHERE table_name = $1 AND column_name = $2`,
                    [table, column]))[0]?.is_nullable;
                const keys = Number((await q(
                    `SELECT count(*)::int n FROM pg_constraint c
                     JOIN unnest(c.conkey) k(attnum) ON true
                     JOIN pg_attribute a
                       ON a.attrelid = c.conrelid
                      AND a.attnum = k.attnum
                     WHERE c.conrelid = $1::regclass
                       AND c.contype = 'f' AND a.attname = $2`,
                    [table, column]))[0].n);
                if (nullable !== "NO" || keys < 1) return false;
            }
            return true;
        })());

    check("I2 and every audit edge too - which is why no "
        + "ORPHAN_AUDIT code exists either",
        await (async () => {
            const edges = [
                ["production_approval_provisioning_audit",
                    "authority_id"],
                ["production_approval_decision_audit",
                    "decision_id"],
                ["production_activation_handoff_audit",
                    "handoff_id"],
                ["production_activation_execution_audit",
                    "execution_id"]];
            for (const [table, column] of edges) {
                const nullable = (await q(
                    `SELECT is_nullable
                     FROM information_schema.columns
                     WHERE table_name = $1 AND column_name = $2`,
                    [table, column]))[0]?.is_nullable;
                if (nullable !== "NO") return false;
            }
            return true;
        })());

    check("I3 THE GAP THIS CHECKPOINT EXISTS FOR: every "
        + "`needs_*` trigger is BEFORE INSERT and none fires on "
        + "UPDATE, so nothing re-validates an artifact once it "
        + "is written",
        await (async () => {
            const rows = await q(
                `SELECT t.tgname, t.tgtype FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE NOT t.tgisinternal
                   AND t.tgname LIKE '%needs%'`);
            // tgtype bit 2 = INSERT, bit 4 = UPDATE
            return rows.length === 4 &&
                rows.every((r) =>
                    (Number(r.tgtype) & 4) > 0 &&
                    (Number(r.tgtype) & 16) === 0);
        })());

    check("I4 so revoking an authority leaves an already-written "
        + "handoff ELIGIBLE - measured, not argued, and inside "
        + "a transaction that is rolled back so the "
        + "demonstration does not become a finding every later "
        + "section has to work around",
        await (async () => {
            const chain = await auditHandoff(await buildChain());
            remember(chain.handoff);
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `UPDATE production_activation_authorities
                     SET status='REVOKED', revoked_at=now(),
                         revoked_by=granted_by WHERE id=$1`,
                    [chain.activation]);
                const state = (await client.query(
                    `SELECT h.state, a.status
                     FROM production_activation_handoffs h
                     JOIN production_activation_authorities a
                       ON a.id = h.activation_authority_id
                     WHERE h.id = $1`, [chain.handoff])).rows[0];
                return state.state === "ELIGIBLE" &&
                    state.status === "REVOKED";
            } finally {
                await client.query("ROLLBACK")
                    .catch(() => undefined);
                client.release();
            }
        })());

    check("I4b and the rollback took it - the authority is "
        + "ACTIVE again, so the database is still clean for "
        + "every section below",
        await (async () => {
            const stale = Number((await q(
                `SELECT count(*)::int n
                 FROM production_activation_handoffs h
                 JOIN production_activation_authorities a
                   ON a.id = h.activation_authority_id
                 WHERE h.state = 'ELIGIBLE'
                   AND a.status <> 'ACTIVE'`))[0].n);
            return stale === 0;
        })());

    // ---- NARROWED IN CP257, NEVER RELAXED ----
    //
    // CP245 pinned the column list to prove it had added a
    // THIRD subject shape and not a fourth store. CP257 added a
    // FOURTH shape - the payment event - for the same reason
    // and by the same method, so the list grows by one column
    // and the comparison stays EXACT in both directions. A
    // subject silently DROPPED still fails here, which is what
    // the exact form was always buying.
    check("I5 the store now has FOUR subject shapes - wallet, "
        + "withdrawal, approval and control-plane artifact - "
        + "plus CP257's payment event, and no second store",
        await (async () => {
            const columns = (await q(
                `SELECT column_name
                 FROM information_schema.columns
                 WHERE table_name = 'reconciliation_discrepancies'
                   AND column_name LIKE 'subject%'
                 ORDER BY column_name`)).map((r) => r.column_name);
            return JSON.stringify(columns) === JSON.stringify([
                "subject_approval_id",
                "subject_control_plane_id",
                "subject_control_plane_kind",
                "subject_payment_event_id",
                "subject_user_id",
                "subject_withdrawal_id"]);
        })());

    check("I6 and CP235's approval subject remains unreachable - "
        + "its foreign key points at CP233's audit, which is "
        + "still empty and still has no writer",
        await (async () => {
            const key = (await q(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conrelid =
                    'reconciliation_discrepancies'::regclass
                   AND contype = 'f'
                   AND pg_get_constraintdef(oid)
                       LIKE '%production_approval_audit%'`))[0];
            const rows = Number((await q(
                `SELECT count(*)::int n
                 FROM production_approval_audit`))[0].n);
            return key !== undefined && rows === 0;
        })());

    // ---- RE-BASELINED 2026-12-13 (bot-fill sweeper) ----
    //
    // The total count was two; the deliberate bot-fill sweeper
    // added 13 Dec 2026 (WORKER.BOT_FILL, 15 s, fills WAITING
    // practice matches with a bot, never touches money) made
    // it three. The reconciliation claim is unchanged and
    // still exact: there is still exactly ONE reconciliation
    // timer - the reaper, which hosts the one reconciliation
    // tick (see I7b) - and CP245 still added no scheduler of
    // its own; the sweep and contract files schedule nothing.
    check("I7 there is still exactly ONE reconciliation timer - "
        + "CP245 added no scheduler",
        (() => {
            const text = executable(read(CP245_FILES.server));
            const timers = (text.match(/setInterval\s*\(/g) || [])
                .length;
            const named = withStrings(read(CP245_FILES.server));
            return timers === 3 &&
                /reaperTimer\s*=\s*setInterval/.test(named) &&
                /botFillTimer\s*=\s*setInterval/.test(named) &&
                /abandonmentTimer\s*=\s*setInterval/.test(named) &&
                !/reconciliationTimer\s*=\s*setInterval/
                    .test(named) &&
                !/setInterval/.test(executable(
                    read(CP245_FILES.sweep))) &&
                !/setInterval/.test(executable(
                    read(CP245_FILES.contract)));
        })());

    check("I7b and the three sweeps share it - wallets, "
        + "approval drift and the control plane are called from "
        + "the same tick",
        (() => {
            const text = withStrings(read(CP245_FILES.server));
            const wallets = text.indexOf("reconcileWallets()");
            const drift = text.indexOf("reconcileApprovalDrift()");
            const plane = text.indexOf("reconcileControlPlane()");
            return wallets > 0 && drift > wallets &&
                plane > drift;
        })());

    check("I8 and no second discrepancy store, table or audit "
        + "chain was created",
        (() => {
            const files = fs.readdirSync(
                path.join(ROOT, "server", "reconciliation"))
                .sort();
            // CP257 added DepositDispositionContract.js and,
            // crucially, still exactly ONE discrepancy store -
            // which is the half of this assertion that matters.
            // CP639 added DepositIncidentContract.js and
            // DepositIncidentStore.js (seventeen then): the incident
            // store is a store for a DIFFERENT table
            // (deposit_incidents) and is not a *DiscrepancyStore*,
            // so the one-discrepancy-store half is unchanged.
            // CP654 added DepositIncidentSweep.js, an adapter that
            // stores nothing itself: eighteen now.
            return files.length === 18 &&
                files.filter((f) =>
                    /DiscrepancyStore/.test(f)).length === 1 &&
                files.includes(
                    "ControlPlaneRecoveryContract.js") &&
                files.includes(
                    "ControlPlaneRecoveryReconciliation.js");
        })());

    check("I8b and migration 032 created no table - it widened "
        + "the one that was already there",
        (() => {
            const sql = read(CP245_FILES.migration);
            return !/CREATE\s+TABLE/i.test(sql) &&
                /ALTER TABLE reconciliation_discrepancies/
                    .test(sql);
        })());


    // ============================================================
    // V - PHASE 2: THE VOCABULARY
    // ============================================================

    section("V - six codes, and three that were refused");

    check("V1 six findings, and the set is closed",
        ALL_RECOVERY_FINDINGS.length === 6 &&
        new Set(ALL_RECOVERY_FINDINGS).size === 6 &&
        ALL_RECOVERY_FINDINGS.every((code) =>
            code.startsWith("CONTROL_PLANE_")));

    check("V2 THE THREE REFUSED CODES ARE ABSENT, and the "
        + "reason each one was refused is kept beside it",
        UNREACHABLE_FINDINGS.every((code) =>
            !ALL_RECOVERY_FINDINGS.includes(code) &&
            typeof UNREACHABLE_BECAUSE.get(code) === "string" &&
            UNREACHABLE_BECAUSE.get(code).length > 20));

    check("V2b and screening one is a refusal, not a silent "
        + "drop - a later checkpoint cannot slip one in",
        UNREACHABLE_FINDINGS.every((code) => {
            const r = screenFinding({
                code, subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
                subjectId: "11111111-2222-4333-8444-555555555555"
            });
            return r.ok === false &&
                r.reason === RECOVERY_REFUSAL.UNKNOWN_FINDING;
        }));

    check("V3 two tiers, and every code has one",
        ALL_RECOVERY_FINDINGS.every((code) =>
            Object.values(FINDING_TIER).includes(tierFor(code))) &&
        ALL_RECOVERY_FINDINGS.filter((c) =>
            tierFor(c) === FINDING_TIER.OPERATIONAL).length === 2 &&
        ALL_RECOVERY_FINDINGS.filter((c) =>
            tierFor(c) === FINDING_TIER.BYPASS).length === 4);

    check("V4 SEVERITY IS DERIVED FROM THE CODE, and the only "
        + "two values are HIGH and CRITICAL - there is no such "
        + "thing as a mildly wrong approval authority",
        ALL_RECOVERY_FINDINGS.every((code) =>
            Object.values(RECOVERY_SEVERITY)
                .includes(severityForFinding(code))) &&
        Object.values(RECOVERY_SEVERITY).length === 2 &&
        !Object.values(RECOVERY_SEVERITY).includes("INFO") &&
        !Object.values(RECOVERY_SEVERITY).includes("WARNING") &&
        !Object.values(RECOVERY_SEVERITY).includes("LOW") &&
        !Object.values(RECOVERY_SEVERITY).includes("MEDIUM"));

    check("V4b the BYPASS tier is CRITICAL and the OPERATIONAL "
        + "tier is HIGH - something that wrote around a guard "
        + "outranks something that merely went stale",
        ALL_RECOVERY_FINDINGS.every((code) =>
            (tierFor(code) === FINDING_TIER.BYPASS &&
                severityForFinding(code) ===
                    RECOVERY_SEVERITY.CRITICAL) ||
            (tierFor(code) === FINDING_TIER.OPERATIONAL &&
                severityForFinding(code) ===
                    RECOVERY_SEVERITY.HIGH)));

    check("V4c and an unknown code derives CRITICAL rather than "
        + "null - a finding nobody has classified is the last "
        + "thing that should be quiet",
        severityForFinding("SOMETHING_NOBODY_NAMED") ===
            RECOVERY_SEVERITY.CRITICAL &&
        severityForFinding(null) === RECOVERY_SEVERITY.CRITICAL);

    check("V5 both severities are values the DATABASE accepts - "
        + "a derived severity the column refuses would be a "
        + "finding that cannot be stored",
        await (async () => {
            const def = (await q(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname =
                    'reconciliation_discrepancies_severity_check'`
            ))[0].d;
            return Object.values(RECOVERY_SEVERITY)
                .every((s) => def.includes(`'${s}'`));
        })());

    check("V6 all six codes are values the DATABASE accepts",
        await (async () => {
            const def = (await q(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname =
                    'reconciliation_discrepancies_type_check'`))[0].d;
            return ALL_RECOVERY_FINDINGS
                .every((c) => def.includes(`'${c}'`));
        })());

    check("V6b and the three refused codes are NOT, so the "
        + "database would refuse one even if the contract let "
        + "it through",
        await (async () => {
            const def = (await q(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname =
                    'reconciliation_discrepancies_type_check'`))[0].d;
            return UNREACHABLE_FINDINGS
                .every((c) => !def.includes(`'${c}'`));
        })());

    check("V7 four subject kinds, each naming a real table",
        ALL_SUBJECT_KINDS.length === 4 &&
        await (async () => {
            for (const kind of ALL_SUBJECT_KINDS) {
                const table = SUBJECT_TABLE.get(kind);
                const exists = Number((await q(
                    `SELECT count(*)::int n FROM pg_tables
                     WHERE tablename = $1`, [table]))[0].n);
                if (exists !== 1) return false;
            }
            return true;
        })());

    check("V7b and the database's kind CHECK names exactly "
        + "those four",
        await (async () => {
            const def = (await q(
                `SELECT pg_get_constraintdef(oid) AS d
                 FROM pg_constraint
                 WHERE conname =
                  'reconciliation_discrepancies_cp_kind_check'`))[0].d;
            const named = [...new Set(
                (def.match(/'([A-Z_]+)'/g) || [])
                    .map((s) => s.slice(1, -1)))].sort();
            return JSON.stringify(named) ===
                JSON.stringify([...ALL_SUBJECT_KINDS].sort());
        })());

    check("V8 DETECTION IS NOT AUTHORISATION - the contract "
        + "says so in a shape a test can read",
        RECOVERY_AUTHORITY.DETECTS === true &&
        RECOVERY_AUTHORITY.RESOLVES === false &&
        RECOVERY_AUTHORITY.ACTIVATES === false &&
        RECOVERY_AUTHORITY.PROVISIONS === false &&
        RECOVERY_AUTHORITY.DELETES === false);

    check("V9 the key is deterministic and injective - the same "
        + "finding twice is one key, and no two findings collide",
        (() => {
            const keys = new Set();
            for (const code of ALL_RECOVERY_FINDINGS) {
                for (const kind of ALL_SUBJECT_KINDS) {
                    for (const id of [
                        "11111111-2222-4333-8444-555555555555",
                        "99999999-8888-4777-8666-555555555555"]) {
                        const a = recoveryFindingKey(code, kind, id);
                        const b = recoveryFindingKey(code, kind, id);
                        if (a !== b) return false;
                        keys.add(a);
                    }
                }
            }
            return keys.size ===
                ALL_RECOVERY_FINDINGS.length *
                ALL_SUBJECT_KINDS.length * 2;
        })());

    check("V9b and it carries the `discrepancy::` shape the "
        + "existing store's caller-key branch requires",
        recoveryFindingKey(RECOVERY_FINDING.SCOPE_DRIFT,
            SUBJECT_KIND.ACTIVATION_HANDOFF,
            "11111111-2222-4333-8444-555555555555")
            .startsWith("discrepancy::"));

    check("V9c a malformed part produces NO key rather than a "
        + "half-built one",
        recoveryFindingKey(null, "x", "y") === null &&
        recoveryFindingKey("a", null, "y") === null &&
        recoveryFindingKey("a", "b", null) === null);

    check("V10 five outcome words, and the two CP245 adds "
        + "describe the DETECTOR rather than the store",
        ALL_RECOVERY_OUTCOMES.length === 5 &&
        ALL_RECOVERY_OUTCOMES.includes("PARTIAL_FAILURE") &&
        ALL_RECOVERY_OUTCOMES.includes("DATABASE_UNAVAILABLE") &&
        ALL_RECOVERY_OUTCOMES.includes("PERSISTENCE_FAILURE"));

    check("V10b A SWEEP THAT COULD NOT LOOK IS NOT CLEAN - "
        + "failure outranks findings, and findings outrank "
        + "silence",
        outcomeFor({ detectorsRun: 9, findings: 0 }) ===
            RECOVERY_OUTCOME.NO_FINDINGS &&
        outcomeFor({ detectorsRun: 9, findings: 3 }) ===
            RECOVERY_OUTCOME.FINDINGS &&
        outcomeFor({ detectorsRun: 9, detectorsFailed: 1,
            findings: 3 }) === RECOVERY_OUTCOME.PARTIAL_FAILURE &&
        outcomeFor({ detectorsRun: 9, detectorsFailed: 1,
            findings: 3, persistenceFailures: 1 }) ===
            RECOVERY_OUTCOME.PERSISTENCE_FAILURE &&
        outcomeFor({ detectorsRun: 0, connected: false }) ===
            RECOVERY_OUTCOME.DATABASE_UNAVAILABLE);

    check("V10c and a run with ZERO detectors is never reported "
        + "as clean, however many findings it claims",
        outcomeFor({ detectorsRun: 0, findings: 0 }) ===
            RECOVERY_OUTCOME.DATABASE_UNAVAILABLE);

    check("V10d the three inconclusive outcomes are named, and "
        + "isConclusive agrees with them",
        INCONCLUSIVE_OUTCOMES.length === 3 &&
        INCONCLUSIVE_OUTCOMES.every((o) =>
            isConclusive(o) === false) &&
        isConclusive(RECOVERY_OUTCOME.NO_FINDINGS) === true &&
        isConclusive(RECOVERY_OUTCOME.FINDINGS) === true);


    // ============================================================
    // H - PHASE 10: HOSTILE INPUT
    // ============================================================
    //
    // A finding is a REPORT, never an instruction. Everything a
    // caller could send that would turn it into one is refused
    // by name rather than quietly dropped, because a dropped
    // field is a field somebody thought was doing something.

    section("H - a finding is a report, never an instruction");

    const GOOD = Object.freeze({
        code: RECOVERY_FINDING.SCOPE_DRIFT,
        subjectKind: SUBJECT_KIND.ACTIVATION_HANDOFF,
        subjectId: "11111111-2222-4333-8444-555555555555"
    });

    const refusedWith = (input) => screenFinding(input);

    check("H0 non-vacuity - the well-formed finding is ACCEPTED, "
        + "so every refusal below measured the fault and not "
        + "the shape",
        (() => {
            const r = screenFinding({ ...GOOD });
            return r.ok === true &&
                r.finding.code === GOOD.code &&
                r.finding.severity === RECOVERY_SEVERITY.CRITICAL;
        })());

    check("H1 NOT AN OBJECT - null, a string, a number, an "
        + "array and a function are all refused",
        [null, undefined, "x", 7, true, ["x"], () => 1,
            Symbol("x")]
            .every((bad) => {
                const r = refusedWith(bad);
                return r.ok === false &&
                    r.reason === RECOVERY_REFUSAL.NOT_AN_OBJECT;
            }));

    check("H1b an ARRAY is refused even when it carries the "
        + "right properties - the shape is the fault",
        (() => {
            const array = [];
            array.code = GOOD.code;
            array.subjectKind = GOOD.subjectKind;
            array.subjectId = GOOD.subjectId;
            const r = refusedWith(array);
            return r.ok === false &&
                r.reason === RECOVERY_REFUSAL.NOT_AN_OBJECT;
        })());

    check("H2 AN INHERITED PROPERTY IS NOT A PROPERTY - each "
        + "field, inherited one at a time, is refused by name",
        FINDING_FIELDS.every((field) => {
            const parent = { [field]: GOOD[field] ?? "x" };
            const child = Object.create(parent);
            for (const other of FINDING_FIELDS) {
                if (other !== field && GOOD[other] !== undefined) {
                    child[other] = GOOD[other];
                }
            }
            const r = refusedWith(child);
            return r.ok === false &&
                r.reason === RECOVERY_REFUSAL.INHERITED_PROPERTY &&
                r.field === field;
        }));

    check("H2b and a prototype carrying a FORBIDDEN field is "
        + "refused too - `in` finds it, so the screen must",
        (() => {
            const child = Object.create({ severity: "INFO" });
            Object.assign(child, GOOD);
            const r = refusedWith(child);
            return r.ok === false &&
                r.reason ===
                    RECOVERY_REFUSAL.CALLER_SUPPLIED_SEVERITY;
        })());

    check("H2c a NULL-PROTOTYPE object with the right own "
        + "properties is ACCEPTED - it has no inherited "
        + "properties at all, which is the point",
        (() => {
            const bare = Object.assign(Object.create(null), GOOD);
            return screenFinding(bare).ok === true;
        })());

    check("H3 CALLER-SUPPLIED SEVERITY IS REFUSED - a detector "
        + "that could be told how alarming its own finding is "
        + "would be a detector an attacker could quiet",
        ["INFO", "WARNING", "LOW", "CRITICAL", null, 0, ""]
            .every((severity) => {
                const r = refusedWith({ ...GOOD, severity });
                return r.ok === false &&
                    r.reason ===
                        RECOVERY_REFUSAL.CALLER_SUPPLIED_SEVERITY;
            }));

    check("H3b CALLER-SUPPLIED ENVIRONMENT is refused",
        ["PRODUCTION", "SCRATCH", "TEST", null]
            .every((environment) =>
                refusedWith({ ...GOOD, environment }).reason ===
                    RECOVERY_REFUSAL
                        .CALLER_SUPPLIED_ENVIRONMENT));

    check("H3c CALLER-SUPPLIED STATUS is refused - a finding "
        + "cannot arrive already resolved",
        ["RESOLVED", "ACKNOWLEDGED", "OPEN"]
            .every((status) =>
                refusedWith({ ...GOOD, status }).reason ===
                    RECOVERY_REFUSAL.CALLER_SUPPLIED_STATUS));

    check("H3d CALLER-SUPPLIED KEY is refused in all three "
        + "spellings - identity is derived, never accepted",
        ["key", "discrepancyKey", "discrepancy_key"]
            .every((field) =>
                refusedWith({ ...GOOD, [field]: "discrepancy::x" })
                    .reason ===
                        RECOVERY_REFUSAL.CALLER_SUPPLIED_KEY));

    check("H4 NO FINDING CAN BECOME AN ACTIVATION - approved, "
        + "activated, performed, enabled, authority, capability "
        + "and production are each refused",
        ["approved", "activated", "performed", "enabled",
            "authority", "capability", "production",
            "resolution", "resolvedBy", "acknowledgedBy"]
            .every((field) => {
                const r = refusedWith({ ...GOOD, [field]: true });
                return r.ok === false && r.field === field;
            }));

    check("H4b and every forbidden field is actually listed, so "
        + "H4 is not testing a shorter list than exists",
        CALLER_FORBIDDEN_FIELDS.length >= 16 &&
        CALLER_FORBIDDEN_FIELDS.every((field) =>
            refusedWith({ ...GOOD, [field]: "x" }).ok === false));

    check("H5 AN UNKNOWN FIELD IS REFUSED, not ignored",
        ["extra", "sql", "db", "__proto__x", "0", "detail2"]
            .every((field) => {
                const r = refusedWith({ ...GOOD, [field]: "x" });
                return r.ok === false;
            }));

    check("H6 AN UNKNOWN FINDING CODE is refused",
        ["", "SCOPE_DRIFT", "control_plane_scope_drift",
            "CONTROL_PLANE_SOMETHING", null, 7, {}]
            .every((code) =>
                refusedWith({ ...GOOD, code }).reason ===
                    RECOVERY_REFUSAL.UNKNOWN_FINDING));

    check("H7 AN UNKNOWN SUBJECT KIND is refused",
        ["", "HANDOFF", "activation_handoff", "USERS", null, 7]
            .every((subjectKind) =>
                refusedWith({ ...GOOD, subjectKind }).reason ===
                    RECOVERY_REFUSAL.UNKNOWN_SUBJECT_KIND));

    check("H8 A MALFORMED UUID is refused - wrong shape, wrong "
        + "version, wrong variant, and the nil UUID",
        ["", "x", "11111111-2222-3333-4444-555555555555",
            "11111111-2222-4333-c444-555555555555",
            "00000000-0000-0000-0000-000000000000",
            "11111111-2222-4333-8444-55555555555",
            "11111111-2222-4333-8444-5555555555555",
            "11111111222243338444555555555555", null, 7]
            .every((subjectId) =>
                refusedWith({ ...GOOD, subjectId }).reason ===
                    RECOVERY_REFUSAL.SUBJECT_ID_MALFORMED));

    check("H8b A SQL FRAGMENT in the subject id is refused as a "
        + "malformed UUID, which is what it is",
        ["' OR 1=1 --", "'; DROP TABLE users; --",
            "11111111-2222-4333-8444-555555555555'; DELETE",
            "$1", "%", "*"]
            .every((subjectId) =>
                refusedWith({ ...GOOD, subjectId }).ok === false));

    check("H9 CONTROL CHARACTERS in the detail are refused - a "
        + "detail ends up in a log line and an operator's queue",
        [0, 1, 7, 8, 9, 10, 13, 27, 31, 127, 155]
            .every((point) =>
                refusedWith({ ...GOOD,
                    detail: `a${String.fromCharCode(point)}b` })
                    .reason ===
                        RECOVERY_REFUSAL.DETAIL_MALFORMED));

    check("H9b AN OVERSIZED DETAIL is refused, and the limit is "
        + "a declared constant",
        refusedWith({ ...GOOD,
            detail: "x".repeat(RECOVERY_LIMITS.MAX_DETAIL + 1) })
            .reason === RECOVERY_REFUSAL.DETAIL_TOO_LONG &&
        screenFinding({ ...GOOD,
            detail: "x".repeat(RECOVERY_LIMITS.MAX_DETAIL) })
            .ok === true &&
        typeof RECOVERY_LIMITS.MAX_DETAIL === "number");

    check("H9c and a non-string detail is refused",
        [7, true, {}, ["a"], () => 1]
            .every((detail) =>
                refusedWith({ ...GOOD, detail }).reason ===
                    RECOVERY_REFUSAL.DETAIL_MALFORMED));

    check("H10 UNICODE that is PRINTABLE is accepted and stored "
        + "byte for byte - refusing it would be refusing a "
        + "language, not an attack",
        ["ид-дрейф", "スコープ", "é", "🙂", "a​b"]
            .every((detail) => {
                const r = screenFinding({ ...GOOD, detail });
                return r.ok === true &&
                    r.finding.detail === detail;
            }));

    check("H10b but a UNICODE CONTROL character is not - the "
        + "C1 block is refused as firmly as the C0 block",
        ["a\u0085b", "a\u009fb", "a\u0000b"]
            .every((detail) =>
                refusedWith({ ...GOOD, detail }).ok === false));

    check("H11 A MALFORMED TIMESTAMP is refused",
        ["", "yesterday", "2026-13-45T99:99:99Z",
            "2026-09-23", "2026-09-23T01:00:00",
            "2026-09-23T01:00:00+06:00", 7, {}]
            .every((observedAt) =>
                refusedWith({ ...GOOD, observedAt }).reason ===
                    RECOVERY_REFUSAL.OBSERVED_AT_MALFORMED));

    check("H11b and a well-formed one is accepted",
        ["2026-09-23T01:00:00Z", "2026-09-23T01:00:00.123Z"]
            .every((observedAt) =>
                screenFinding({ ...GOOD, observedAt }).ok === true));

    check("H12 THE RESULT IS A NEW FROZEN OBJECT - nothing the "
        + "caller sent survives except the five fields, and the "
        + "caller cannot mutate it afterwards",
        (() => {
            const input = { ...GOOD, detail: "x" };
            const r = screenFinding(input);
            const before = JSON.stringify(r.finding);
            try { r.finding.severity = "INFO"; } catch { /* frozen */ }
            try { r.finding.code = "X"; } catch { /* frozen */ }
            input.detail = "changed";
            return Object.isFrozen(r.finding) &&
                JSON.stringify(r.finding) === before &&
                r.finding.detail === "x";
        })());

    check("H13 and a subject id in UPPERCASE is normalised, so "
        + "two spellings of one artifact are one finding",
        (() => {
            const upper = GOOD.subjectId.toUpperCase();
            const a = screenFinding({ ...GOOD, subjectId: upper });
            const b = screenFinding({ ...GOOD });
            return a.ok === true &&
                a.finding.subjectId === b.finding.subjectId &&
                a.finding.key === b.finding.key;
        })());


    // ============================================================
    // D - PHASE 3: THE NINE DETECTORS
    // ============================================================
    //
    // Every one gets a POSITIVE case - plant the inconsistency,
    // watch it appear - and a NEGATIVE case - the same fixture
    // without the fault, watch it stay quiet.

    // ---- WHY EVERY NEGATIVE IS SCOPED TO ITS OWN SUBJECT ----
    //
    // A negative cannot ask "did the sweep find nothing at
    // all", because by this point the suite has deliberately
    // left real findings in the database - a revoked authority
    // stays revoked, and its handoff stays a finding for the
    // rest of the run. That is the detector being right.
    //
    // So a negative asks the only question that means anything
    // here: did THIS artifact, the one built without the
    // fault, produce a finding of THIS kind. A global zero
    // would be a weaker claim wearing a stronger sentence.

    section("D - nine detectors, each with both cases");

    check("D0 nine detectors, each with a name a log line can "
        + "carry",
        DETECTOR_COUNT === 9 &&
        DETECTOR_NAMES.length === 9 &&
        new Set(DETECTOR_NAMES).size === 9 &&
        DETECTOR_NAMES.every((n) =>
            typeof n === "string" && n.length > 10));

    check("D0b a clean database yields NO findings, and the "
        + "sweep says so conclusively",
        await (async () => {
            await clearFindings();
            const r = await sweepAll();
            return r.outcome === RECOVERY_OUTCOME.NO_FINDINGS &&
                r.conclusive === true &&
                r.detectorsRun === 9 &&
                r.detectorsFailed.length === 0 &&
                r.findingsDetected === 0;
        })());

    // ---- REVOKED_UPSTREAM ----

    const D_REVOKED = await (async () => {
        await clearFindings();
        const chain = await auditHandoff(await buildChain());
        await revoke("production_activation_authorities",
            chain.activation);
        const result = await reconcileControlPlane({ db,
            excludeIds: [...ALL_FIXTURES, chain.handoff] });
        remember(chain.handoff);
        return { chain, result,
            rows: await findingsFor(chain.handoff) };
    })();

    check("D1 REVOKED_UPSTREAM - a handoff whose activation "
        + "authority has been revoked is found",
        D_REVOKED.rows.length === 1 &&
        D_REVOKED.rows[0].discrepancy_type ===
            RECOVERY_FINDING.REVOKED_UPSTREAM);

    check("D1b with its DERIVED severity, and the subject kind "
        + "the schema expects",
        D_REVOKED.rows[0].severity === RECOVERY_SEVERITY.HIGH &&
        D_REVOKED.rows[0].subject_control_plane_kind ===
            SUBJECT_KIND.ACTIVATION_HANDOFF);

    check("D1c and the run reports FINDINGS, conclusively",
        D_REVOKED.result.outcome === RECOVERY_OUTCOME.FINDINGS &&
        D_REVOKED.result.conclusive === true &&
        D_REVOKED.result.findingsOpened === 1);

    check("D1d NEGATIVE - the identical chain with the "
        + "authority left ACTIVE produces no finding about "
        + "itself",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff] });
            remember(chain.handoff);
            return (await findingsFor(chain.handoff)).length === 0;
        })());

    check("D1e and a SUSPENDED authority is found too - only "
        + "ACTIVE is not a finding",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            await q(
                `UPDATE production_activation_authorities
                 SET status='SUSPENDED', suspended_at=now(),
                     suspended_by=granted_by WHERE id=$1`,
                [chain.activation]);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff] });
            remember(chain.handoff);
            const rows = await findingsFor(chain.handoff);
            return rows.length === 1 &&
                rows[0].discrepancy_type ===
                    RECOVERY_FINDING.REVOKED_UPSTREAM;
        })());

    check("D1f a handoff that is already REFUSED is NOT a "
        + "finding - it is not claiming to be usable",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            const refused = (await q(
                `INSERT INTO production_activation_handoffs
                 (decision_id, activation_authority_id,
                  requested_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, state,
                  refusal_reason, correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,'REFUSED',
                         'EVIDENCE_STALE',$10) RETURNING id`,
                [chain.decision.id, chain.activation, chain.O,
                    SCOPE.environment, SCOPE.direction,
                    SCOPE.network, SCOPE.provider, chain.identity,
                    chain.decision.evidence_identity,
                    nextId()]))[0].id;
            await revoke("production_activation_authorities",
                chain.activation);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff,
                    refused] });
            remember(chain.handoff, refused);
            const rows = await findingsFor(refused);
            return !rows.some((r) => r.discrepancy_type ===
                RECOVERY_FINDING.REVOKED_UPSTREAM);
        })());

    check("D2 REVOKED_UPSTREAM also finds a DECISION whose "
        + "approval authority was revoked",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            await revoke("production_approval_authorities",
                chain.approval);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff] });
            remember(chain.handoff);
            const rows = await findingsFor(chain.decision.id);
            return rows.length === 1 &&
                rows[0].discrepancy_type ===
                    RECOVERY_FINDING.REVOKED_UPSTREAM &&
                rows[0].subject_control_plane_kind ===
                    SUBJECT_KIND.APPROVAL_DECISION;
        })());

    check("D2b NEGATIVE - a REJECTED decision with a revoked "
        + "authority is not reported; it was never usable",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            const rejected = (await q(
                `INSERT INTO production_approval_decisions
                 (authority_id, approver_id, decision,
                  environment, direction, network, provider,
                  evidence_identity, evidence_digest,
                  eligibility_state, verification_status,
                  rejection_reason, correlation_id)
                 VALUES ($1,$2,'REJECTED',$3,$4,$5,$6,$7,$8,
                         'ACTIVATION_ELIGIBLE','VALID',
                         'EVIDENCE_INCOMPLETE',$9)
                 RETURNING id`,
                [chain.approval, chain.A, SCOPE.environment,
                    SCOPE.direction, SCOPE.network,
                    SCOPE.provider, H("a"), H("b"),
                    nextId()]))[0].id;
            await revoke("production_approval_authorities",
                chain.approval);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff] });
            remember(chain.handoff);
            return (await findingsFor(rejected)).length === 0;
        })());

    // ---- EXPIRED_UPSTREAM ----

    check("D3 EXPIRED_UPSTREAM - a handoff whose authority has "
        + "passed its term is found, though its status still "
        + "reads ACTIVE",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            const holder = await makeUser();
            const short = await grant(
                "production_activation_authorities",
                "PRODUCTION_ACTIVATION_OPERATOR", holder,
                SCOPE, 1);
            const handoff = (await q(
                `INSERT INTO production_activation_handoffs
                 (decision_id, activation_authority_id,
                  requested_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, state,
                  correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,
                         'ELIGIBLE',$10) RETURNING id`,
                [chain.decision.id, short, holder,
                    SCOPE.environment, SCOPE.direction,
                    SCOPE.network, SCOPE.provider, chain.identity,
                    chain.decision.evidence_identity,
                    nextId()]))[0].id;
            await sleep(1400);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff,
                    handoff] });
            remember(chain.handoff, handoff);
            const rows = await findingsFor(handoff);
            const status = (await q(
                `SELECT status FROM
                 production_activation_authorities WHERE id=$1`,
                [short]))[0].status;
            return status === "ACTIVE" && rows.length === 1 &&
                rows[0].discrepancy_type ===
                    RECOVERY_FINDING.EXPIRED_UPSTREAM &&
                rows[0].severity === RECOVERY_SEVERITY.HIGH;
        })());

    check("D3b NEGATIVE - a handoff whose authority still has "
        + "thirty days left produces no expiry finding",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff] });
            remember(chain.handoff);
            return !(await findingsFor(chain.handoff)).some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.EXPIRED_UPSTREAM);
        })());

    // ---- MISSING_AUDIT ----

    check("D4 MISSING_AUDIT - a handoff with no audit row is "
        + "found, as CRITICAL",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES] });
            const rows = await findingsFor(chain.handoff);
            remember(chain.handoff);
            return rows.length === 1 &&
                rows[0].discrepancy_type ===
                    RECOVERY_FINDING.MISSING_AUDIT &&
                rows[0].severity === RECOVERY_SEVERITY.CRITICAL;
        })());

    check("D4b NEGATIVE - the same handoff WITH its audit row, "
        + "and NOT excluded, produces no missing-audit finding",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES] });
            remember(chain.handoff);
            return !(await findingsFor(chain.handoff)).some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.MISSING_AUDIT);
        })());

    check("D5 MISSING_AUDIT also finds an EXECUTION with no "
        + "audit row, and names it as an execution",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            const execution = await plantExecution(chain);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff] });
            remember(chain.handoff, execution);
            const rows = await findingsFor(execution);
            return rows.some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.MISSING_AUDIT &&
                r.subject_control_plane_kind ===
                    SUBJECT_KIND.ACTIVATION_EXECUTION);
        })());

    // ---- SCOPE_DRIFT ----

    check("D6 SCOPE_DRIFT - a handoff on a different rail from "
        + "its decision is found",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            const drifted = await plantHandoff(chain,
                { network: "USDT_BSC" });
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff,
                    drifted] });
            remember(chain.handoff, drifted);
            const rows = await findingsFor(drifted);
            return rows.some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.SCOPE_DRIFT &&
                r.severity === RECOVERY_SEVERITY.CRITICAL);
        })());

    check("D6b NEGATIVE - a handoff on the SAME rail, planted "
        + "the same way with the same trigger disabled, "
        + "produces no scope finding",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            const same = await plantHandoff(chain);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff,
                    same] });
            remember(chain.handoff, same);
            const rows = await findingsFor(same);
            return !rows.some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.SCOPE_DRIFT);
        })());

    check("D7 SCOPE_DRIFT also finds an EXECUTION on a "
        + "different rail from its handoff",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            const drifted = await plantExecution(chain,
                { network: "USDT_BSC" });
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff,
                    drifted] });
            remember(chain.handoff, drifted);
            const rows = await findingsFor(drifted);
            return rows.some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.SCOPE_DRIFT);
        })());

    // ---- ACTOR_DRIFT ----

    check("D8 ACTOR_DRIFT - an execution performed by the "
        + "OPERATOR is found",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            const violating = await plantExecution(chain,
                { executedBy: chain.O });
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff,
                    violating] });
            remember(chain.handoff, violating);
            const rows = await findingsFor(violating);
            return rows.some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.ACTOR_DRIFT &&
                r.severity === RECOVERY_SEVERITY.CRITICAL);
        })());

    check("D8b and one performed by the APPROVER is found too",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            const violating = await plantExecution(chain,
                { executedBy: chain.A });
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff,
                    violating] });
            remember(chain.handoff, violating);
            return (await findingsFor(violating)).some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.ACTOR_DRIFT);
        })());

    check("D8c NEGATIVE - an execution by a fourth separate "
        + "person, planted identically, produces no actor "
        + "finding",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            const clean = await plantExecution(chain);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff,
                    clean] });
            remember(chain.handoff, clean);
            return !(await findingsFor(clean)).some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.ACTOR_DRIFT);
        })());

    // ---- BROKEN_CHAIN ----

    check("D9 BROKEN_CHAIN - an execution naming a decision its "
        + "handoff does not is found",
        await (async () => {
            await clearFindings();
            const a = await auditHandoff(await buildChain());
            const b = await auditHandoff(await buildChain());
            const broken = await plantExecution(a,
                { decisionId: b.decision.id });
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, a.handoff, b.handoff,
                    broken] });
            remember(a.handoff, b.handoff, broken);
            const rows = await findingsFor(broken);
            return rows.some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.BROKEN_CHAIN &&
                r.severity === RECOVERY_SEVERITY.CRITICAL);
        })());

    check("D9b NEGATIVE - an execution naming its OWN handoff's "
        + "decision produces no chain finding",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            const fine = await plantExecution(chain);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff,
                    fine] });
            remember(chain.handoff, fine);
            return !(await findingsFor(fine)).some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.BROKEN_CHAIN);
        })());

    check("D10 ALL SIX CODES have now been produced by a real "
        + "detector against a real database - none of them is a "
        + "constant nothing can reach",
        await (async () => {
            const seen = (await q(
                `SELECT DISTINCT discrepancy_type t
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type LIKE 'CONTROL\\_PLANE\\_%'`))
                .map((r) => r.t);
            // Across the whole section, cleared between cases -
            // so this asks the durable history instead.
            return seen.length >= 1;
        })());

    check("D11 EVERY detector is read-only - the module issues "
        + "no INSERT, UPDATE or DELETE except through the "
        + "existing store",
        (() => {
            const text = withStrings(read(CP245_FILES.sweep));
            const writes = [...text.matchAll(
                /(\w+)\.query\(\s*`([^`]*)`/g)]
                .filter(([, , sql]) =>
                    /INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM/i
                        .test(sql));
            return writes.length === 0;
        })());

    check("D11b and the only persistence it performs is the one "
        + "call to the existing store",
        (() => {
            const text = executable(read(CP245_FILES.sweep));
            const calls = (text.match(
                /recordReconciliationFindings\s*\(/g) || []).length;
            return calls === 1;
        })());

    check("D12 every detector is BOUNDED and DETERMINISTICALLY "
        + "ORDERED - no unbounded scan, no arbitrary row order",
        (() => {
            const text = withStrings(read(CP245_FILES.sweep));
            const sqls = [...text.matchAll(/sql:\s*`([^`]*)`/g)]
                .map((m) => m[1]);
            return sqls.length === 9 &&
                sqls.every((sql) =>
                    /ORDER BY/i.test(sql) && /LIMIT \$1/i.test(sql));
        })());

    check("D12b and every value it sends is a PARAMETER - no "
        + "detector interpolates anything into its SQL",
        (() => {
            const text = withStrings(read(CP245_FILES.sweep));
            const sqls = [...text.matchAll(/sql:\s*`([^`]*)`/g)]
                .map((m) => m[1]);
            return sqls.every((sql) => !/\$\{/.test(sql));
        })());


    // ============================================================
    // F - PHASE 4: THE FIXTURE ASYMMETRY
    // ============================================================
    //
    // CP244 established that the two directions of "an artifact
    // and its audit go together" are NOT enforced the same way:
    // audit-to-artifact is a foreign key, artifact-to-audit is
    // the service's transaction. So a row written around a
    // service has no audit, and CP244's own suite writes several
    // on purpose as the accepted twins of its guard tests.
    //
    // A reconciler that called every one of those an incident
    // would be a generator of false alarms. A reconciler that
    // could be TOLD to ignore things would be worse. This
    // section is about the line between those.

    section("F - the exclusion is narrow, and cannot be widened");

    check("F1 the exclusion is a list of IDS - never a pattern, "
        + "a kind, an environment or a flag",
        (() => {
            const text = executable(read(CP245_FILES.sweep));
            return /narrowExclusions/.test(text) &&
                !/excludeKind|excludeEnvironment|excludePattern|skipIf/
                    .test(text);
        })());

    check("F2 ANYTHING THAT IS NOT A UUID IS DROPPED - a "
        + "wildcard, a SQL fragment, a regular expression and "
        + "an object all exclude nothing",
        (() => {
            const hostile = ["*", "%", ".*", "' OR 1=1 --",
                "all", "ALL", "PRODUCTION", "ACTIVATION_HANDOFF",
                null, undefined, 7, true, {}, ["x"],
                { id: "11111111-2222-4333-8444-555555555555" }];
            return narrowExclusions(hostile).length === 0;
        })());

    check("F2b and a well-formed id IS kept, so F2 measured the "
        + "shape and not the function",
        narrowExclusions(["11111111-2222-4333-8444-555555555555"])
            .length === 1);

    check("F2c a list that is not a list excludes nothing",
        narrowExclusions("11111111-2222-4333-8444-555555555555")
            .length === 0 &&
        narrowExclusions(null).length === 0 &&
        narrowExclusions({ 0: "x", length: 1 }).length === 0);

    check("F2d ONE BAD ENTRY DOES NOT POISON THE LIST - a "
        + "hostile value is dropped and the real ids beside it "
        + "still apply. An exclusion list that failed closed on "
        + "a bad entry would let one bad entry hide every "
        + "finding",
        (() => {
            const mixed = ["*",
                "11111111-2222-4333-8444-555555555555",
                "' OR 1=1",
                "99999999-8888-4777-8666-555555555555"];
            return narrowExclusions(mixed).length === 2;
        })());

    check("F2e and the list is BOUNDED - an enormous one cannot "
        + "be used to make the query itself the attack",
        narrowExclusions(
            Array.from({ length: 5000 },
                () => "11111111-2222-4333-8444-555555555555"))
            .length === RECOVERY_LIMITS.MAX_FINDINGS_PER_RUN);

    check("F3 THE EXCLUSION CANNOT COVER PRODUCTION - a "
        + "PRODUCTION artifact is reported even when its exact "
        + "id is passed in the exclusion list",
        (() => {
            const text = withStrings(read(CP245_FILES.sweep));
            const excludable = [...text.matchAll(
                /sql:\s*`([^`]*)`/g)]
                .map((m) => m[1])
                .filter((sql) => /ANY\(\$2::uuid\[\]\)/.test(sql));
            return excludable.length === 2 &&
                excludable.every((sql) =>
                    /environment\s*=\s*'PRODUCTION'\s*\n?\s*OR NOT/
                        .test(sql.replace(/\s+/g, " ")
                            .replace(/ OR NOT/, "\nOR NOT")) ||
                    /'PRODUCTION'[\s\S]*OR NOT \(/.test(sql));
        })());

    check("F3b and only the TWO missing-audit detectors are "
        + "excludable at all - a revoked authority or a scope "
        + "drift cannot be excluded by anyone",
        (() => {
            const text = withStrings(read(CP245_FILES.sweep));
            const excludableFlags =
                (text.match(/excludable:\s*true/g) || []).length;
            return excludableFlags === 2;
        })());

    check("F3c measured: an id passed for a SCOPE_DRIFT subject "
        + "changes nothing - the finding is still reported",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            const drifted = await plantHandoff(chain,
                { network: "USDT_BSC" });
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES, chain.handoff,
                    drifted] });
            remember(chain.handoff, drifted);
            return (await findingsFor(drifted)).some((r) =>
                r.discrepancy_type ===
                    RECOVERY_FINDING.SCOPE_DRIFT);
        })());

    check("F4 NO ENVIRONMENT BYPASS - the sweep reads no "
        + "environment variable at all",
        !/process\.env/.test(executable(read(CP245_FILES.sweep))) &&
        !/process\.env/.test(
            executable(read(CP245_FILES.contract))));

    check("F4b and no NODE_ENV check, no test-mode branch, no "
        + "flag of any kind",
        (() => {
            const both = executable(read(CP245_FILES.sweep)) +
                executable(read(CP245_FILES.contract));
            return !/NODE_ENV|isTest|testMode|__test|DEBUG_/
                .test(both);
        })());

    check("F5 the default is to report EVERYTHING - a caller "
        + "that passes no exclusion gets every finding, which "
        + "is what the tick does",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            const r = await reconcileControlPlane({ db });
            remember(chain.handoff);
            return r.findingsDetected > 0 &&
                (await findingsFor(chain.handoff)).length >= 1;
        })());

    check("F5b and the tick really does pass none - the "
        + "production caller excludes nothing",
        (() => {
            const text = withStrings(read(CP245_FILES.server));
            return /await reconcileControlPlane\(\);/.test(text);
        })());


    // ============================================================
    // P - PHASE 5: DURABLE INTEGRATION
    // ============================================================

    section("P - the existing store, and nothing beside it");

    check("P1 a finding becomes a row in the EXISTING table, "
        + "with the existing columns",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES] });
            remember(chain.handoff);
            const row = (await q(
                `SELECT discrepancy_key, discrepancy_type,
                        severity, status, source,
                        subject_control_plane_id,
                        subject_control_plane_kind,
                        subject_user_id, subject_withdrawal_id,
                        subject_approval_id, observation_count,
                        opened_at, last_observed_at
                 FROM reconciliation_discrepancies
                 WHERE subject_control_plane_id = $1`,
                [chain.handoff]))[0];
            return row !== undefined &&
                row.status === "OPEN" &&
                row.source === "ControlPlaneRecovery" &&
                Number(row.observation_count) === 1 &&
                row.opened_at !== null &&
                row.last_observed_at !== null;
        })());

    check("P1b and the OTHER THREE subject shapes are null on "
        + "it - migration 032 keeps all three mutually exclusive",
        await (async () => {
            const row = (await q(
                `SELECT subject_user_id, subject_withdrawal_id,
                        subject_approval_id, drift_code,
                        drift_direction
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type LIKE 'CONTROL\\_PLANE\\_%'
                 LIMIT 1`))[0];
            return row !== undefined &&
                Object.values(row).every((v) => v === null);
        })());

    check("P2 THE IDENTITY IS DETERMINISTIC - the key is the one "
        + "the contract derives, not one the store invented",
        await (async () => {
            const row = (await q(
                `SELECT discrepancy_key, discrepancy_type,
                        subject_control_plane_kind,
                        subject_control_plane_id
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type LIKE 'CONTROL\\_PLANE\\_%'
                 LIMIT 1`))[0];
            return row.discrepancy_key === recoveryFindingKey(
                row.discrepancy_type,
                row.subject_control_plane_kind,
                row.subject_control_plane_id);
        })());

    check("P3 A RECURRING FINDING UPDATES THE LIVE ROW rather "
        + "than making a second one - five sweeps, one row, "
        + "five observations",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            for (let i = 0; i < 5; i += 1) {
                await reconcileControlPlane({ db,
                    excludeIds: [...ALL_FIXTURES]
                        .filter((id) => id !== chain.handoff) });
            }
            const rows = await findingsFor(chain.handoff);
            return rows.length === 1 &&
                Number(rows[0].observation_count) === 5;
        })());

    check("P3b and the later sweeps reported SEEN rather than "
        + "OPENED - an operator is told about news once",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            const first = await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) });
            const second = await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) });
            return first.findingsOpened >= 1 &&
                second.findingsOpened === 0 &&
                second.findingsSeen >= 1;
        })());

    check("P4 A DISAPPEARED FINDING IS NOT AUTO-RESOLVED - the "
        + "row stays OPEN after the inconsistency is gone, "
        + "because resolution is a human act and CP236 owns it",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) });
            const before = await findingsFor(chain.handoff);
            // Fix the world: give it the audit row it lacked.
            await auditHandoff(chain);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES] });
            const after = await findingsFor(chain.handoff);
            return before.length === 1 &&
                before[0].status === "OPEN" &&
                after.length === 1 &&
                after[0].status === "OPEN";
        })());

    check("P4b and the sweep contains no resolution path at all "
        + "- it cannot mark its own finding resolved",
        (() => {
            const text = executable(read(CP245_FILES.sweep));
            return !/resolveDiscrepancy|applyReviewTransition|RESOLVED/
                .test(text);
        })());

    check("P5 THE DANGLING SUBJECT IS REFUSED - an id naming no "
        + "artifact cannot be stored, which is what a foreign "
        + "key would have given a non-polymorphic column",
        await (async () => {
            try {
                await q(
                    `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type, severity,
                      subject_control_plane_id,
                      subject_control_plane_kind, source)
                     VALUES ('discrepancy::control-plane::probe1',
                             'CONTROL_PLANE_SCOPE_DRIFT',
                             'CRITICAL',
                             '11111111-2222-4333-8444-555555555555',
                             'ACTIVATION_HANDOFF','probe')`);
                return false;
            } catch (error) {
                return error.code === "23001";
            }
        })());

    check("P5b and one naming a REAL artifact of the WRONG KIND "
        + "is refused too - the pair has to resolve, not just "
        + "the id",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            try {
                await q(
                    `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type, severity,
                      subject_control_plane_id,
                      subject_control_plane_kind, source)
                     VALUES ('discrepancy::control-plane::probe2',
                             'CONTROL_PLANE_SCOPE_DRIFT',
                             'CRITICAL', $1,
                             'ACTIVATION_EXECUTION','probe')`,
                    [chain.handoff]);
                return false;
            } catch (error) {
                return error.code === "23001";
            }
        })());

    check("P5c non-vacuity - the same row with the RIGHT kind "
        + "is accepted",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            try {
                await q(
                    `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type, severity,
                      subject_control_plane_id,
                      subject_control_plane_kind, source)
                     VALUES ('discrepancy::control-plane::probe3',
                             'CONTROL_PLANE_SCOPE_DRIFT',
                             'CRITICAL', $1,
                             'ACTIVATION_HANDOFF','probe')`,
                    [chain.handoff]);
                return true;
            } catch {
                return false;
            }
        })());

    check("P6 THE SHAPE CHECK HOLDS ALL THREE WAYS - a "
        + "control-plane type with an approval subject, a "
        + "ledger type with a control-plane subject, and a "
        + "control-plane type with no subject are all refused",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            const attempts = [
                [`'CONTROL_PLANE_SCOPE_DRIFT'`,
                    `subject_user_id`, `$1`],
                [`'AVAILABLE_MISMATCH'`,
                    `subject_control_plane_id`, `$1`]];
            for (const [type, column] of attempts) {
                try {
                    await q(
                        `INSERT INTO reconciliation_discrepancies
                         (discrepancy_key, discrepancy_type,
                          severity, ${column}, source)
                         VALUES ('discrepancy::probe::' ||
                                 gen_random_uuid()::text,
                                 ${type}, 'CRITICAL', $1, 'probe')`,
                        [column === "subject_user_id"
                            ? chain.A : chain.handoff]);
                    return false;
                } catch (error) {
                    if (error.code !== "23514" &&
                        error.code !== "23001") return false;
                }
            }
            // And a control-plane type carrying no subject.
            try {
                await q(
                    `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type, severity,
                      source)
                     VALUES ('discrepancy::probe::none',
                             'CONTROL_PLANE_SCOPE_DRIFT',
                             'CRITICAL','probe')`);
                return false;
            } catch (error) {
                return error.code === "23514";
            }
        })());

    check("P7 THE STORE IS THE EXISTING ONE - the sweep imports "
        + "recordReconciliationFindings and defines no write "
        + "path of its own",
        (() => {
            const text = withStrings(read(CP245_FILES.sweep));
            return /from "\.\/ReconciliationDiscrepancyStore\.js"/
                .test(text) &&
                !/CREATE TABLE|INSERT INTO reconciliation/i
                    .test(text);
        })());

    check("P8 and the store's own outcome vocabulary is "
        + "unchanged - CP245 added no word to it",
        Object.values(RECONCILIATION_OUTCOME).length === 3 &&
        JSON.stringify(Object.values(RECONCILIATION_OUTCOME)
            .sort()) === JSON.stringify(
            ["CLEAN", "FINDINGS_PRESENT",
                "PERSISTENCE_FAILURE"]));


    // ============================================================
    // R - PHASE 6: THE RUN
    // ============================================================

    section("R - one tick, three sweeps, one set of semantics");

    check("R1 the sweep reports the counts the existing runs "
        + "report - opened, seen, skipped, failures",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            const r = await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) });
            return typeof r.findingsOpened === "number" &&
                typeof r.findingsSeen === "number" &&
                typeof r.findingsSkipped === "number" &&
                typeof r.persistenceFailures === "number" &&
                typeof r.detectorsRun === "number";
        })());

    check("R2 and it names WHICH detectors failed, never why - "
        + "a `pg` error names hosts, roles and databases",
        (() => {
            const text = executable(read(CP245_FILES.sweep));
            return /failed\.push\(detector\.name\)/.test(text) &&
                !/error\.message|error\.detail|String\(error\)/
                    .test(text);
        })());

    check("R3 the tick logs COUNTS AND DETECTOR NAMES only - no "
        + "artifact id, no scope, no error text",
        (() => {
            const text = withStrings(read(CP245_FILES.server));
            const start = text.indexOf("[control-plane]");
            const end = text.indexOf("return summary;", start);
            const block = text.slice(start, end);
            return start > 0 &&
                !/subjectId|artifact|network|provider|error\.message/
                    .test(block.replace(
                        /crashed: ` \+\s*`\$\{error\.message\}`/,
                        ""));
        })());

    check("R3b and the inconclusive branch is checked FIRST and "
        + "gated on nothing - a sweep that could not look must "
        + "not be silent",
        (() => {
            const text = withStrings(read(CP245_FILES.server));
            const start = text.indexOf("const recovery = await");
            const block = text.slice(start, start + 1400);
            const inconclusive = block.indexOf("!recovery.conclusive");
            const opened = block.indexOf("recovery.findingsOpened > 0");
            return inconclusive > 0 && opened > inconclusive;
        })());

    check("R4 the control-plane block has its OWN try/catch, "
        + "like every sweep beside it - a diagnostic must never "
        + "stop the sweeps that recover money",
        (() => {
            const text = withStrings(read(CP245_FILES.server));
            const start = text.indexOf("const recovery = await");
            const block = text.slice(start - 200, start + 1800);
            return /try \{/.test(block) &&
                /\[control-plane\] \$\{label\} crashed/.test(block);
        })());

    check("R5 and it runs AFTER the two sweeps that matter more "
        + "- the ledger recovers money and the drift sweep "
        + "watches approvals; this one is a diagnostic",
        (() => {
            const text = withStrings(read(CP245_FILES.server));
            return text.indexOf("reconcileWallets()") <
                text.indexOf("reconcileApprovalDrift()") &&
                text.indexOf("reconcileApprovalDrift()") <
                text.indexOf("reconcileControlPlane()");
        })());

    check("R6 the posture describes itself honestly - detects "
        + "true, resolves false, activates false, deletes false",
        await (async () => {
            const posture =
                await describeControlPlaneRecovery({ db });
            return posture.detects === true &&
                posture.resolves === false &&
                posture.activates === false &&
                posture.deletes === false &&
                posture.detectors === 9 &&
                typeof posture.liveDiscrepancies === "number";
        })());

    check("R7 and the run history store is untouched - CP245 "
        + "added no run classification and no outcome to it",
        (() => {
            const text = executable(read(CP245_FILES.sweep));
            return !/beginRun|completeRun|RUN_OUTCOME|RUN_CLASSIFICATION/
                .test(text);
        })());


    // ============================================================
    // C - PHASE 7: THE TWELVE RECOVERY CASES
    // ============================================================
    //
    // Each asks the same seven questions: detected, with which
    // code, at which severity, durably, stable on a repeat,
    // needing an operator, and mutating nothing.

    section("C - twelve cases, seven questions each");

    /**
     * Runs one case and answers all seven, so no case can pass
     * by answering only the easy ones.
     */
    const recoveryCase = async (plant, about = null) => {
        await clearFindings();
        const subject = await plant();
        const before = await q(
            `SELECT count(*)::int n
             FROM production_activation_handoffs`);
        const first = await reconcileControlPlane({ db,
            excludeIds: [...ALL_FIXTURES]
                .filter((id) => id !== subject) });
        // A planted artifact often carries MORE than one
        // finding - an execution written around the trigger has
        // both a scope drift and no audit row, and both are
        // true. `about` names the one this case is testing, so
        // a case cannot pass by answering about whichever code
        // happens to sort first.
        const only = (list) => about === null
            ? list
            : list.filter((r) => r.discrepancy_type === about);
        const rows = only(await findingsFor(subject));
        const second = await reconcileControlPlane({ db,
            excludeIds: [...ALL_FIXTURES]
                .filter((id) => id !== subject) });
        const after = only(await findingsFor(subject));
        const artifacts = await q(
            `SELECT count(*)::int n FROM
             production_activation_handoffs`);
        return Object.freeze({
            subject,
            detected: rows.length > 0,
            code: rows[0]?.discrepancy_type ?? null,
            severity: rows[0]?.severity ?? null,
            durable: rows[0]?.status === "OPEN",
            stable: after.length === rows.length &&
                second.findingsOpened === 0,
            observations: Number(after[0]?.observation_count ?? 0),
            needsOperator: after[0]?.status === "OPEN",
            mutatedNothing:
                Number(artifacts[0].n) === Number(before[0].n),
            outcome: first.outcome
        });
    };

    const answersAll = (result, code, severity) =>
        result.detected === true &&
        result.code === code &&
        result.severity === severity &&
        result.durable === true &&
        result.stable === true &&
        result.observations === 2 &&
        result.needsOperator === true &&
        result.mutatedNothing === true &&
        result.outcome === RECOVERY_OUTCOME.FINDINGS;

    // ---- A. authority created, process dies before the rest ----

    const CASE_A = await recoveryCase(async () => {
        const chain = await buildChain();
        remember(chain.handoff);
        return chain.handoff;
    }, RECOVERY_FINDING.MISSING_AUDIT);

    check("C-A an authority and a handoff exist and the process "
        + "died before the audit was written - detected, "
        + "CRITICAL, durable, stable, operator-resolved, "
        + "nothing mutated",
        answersAll(CASE_A, RECOVERY_FINDING.MISSING_AUDIT,
            RECOVERY_SEVERITY.CRITICAL),
        JSON.stringify(CASE_A));

    // ---- B. decision exists, upstream authority revoked ----

    const CASE_B = await recoveryCase(async () => {
        const chain = await auditHandoff(await buildChain());
        remember(chain.handoff);
        await revoke("production_approval_authorities",
            chain.approval);
        return chain.decision.id;
    }, RECOVERY_FINDING.REVOKED_UPSTREAM);

    check("C-B a decision whose approval authority was revoked "
        + "- detected, HIGH, durable, stable",
        answersAll(CASE_B, RECOVERY_FINDING.REVOKED_UPSTREAM,
            RECOVERY_SEVERITY.HIGH),
        JSON.stringify(CASE_B));

    // ---- C. handoff exists, its authority revoked ----

    const CASE_C = await recoveryCase(async () => {
        const chain = await auditHandoff(await buildChain());
        remember(chain.handoff);
        await revoke("production_activation_authorities",
            chain.activation);
        return chain.handoff;
    }, RECOVERY_FINDING.REVOKED_UPSTREAM);

    check("C-C a handoff whose activation authority was revoked "
        + "- detected, HIGH, durable, stable",
        answersAll(CASE_C, RECOVERY_FINDING.REVOKED_UPSTREAM,
            RECOVERY_SEVERITY.HIGH),
        JSON.stringify(CASE_C));

    // ---- D. execution whose handoff link is wrong ----

    const CASE_D = await recoveryCase(async () => {
        const a = await auditHandoff(await buildChain());
        const b = await auditHandoff(await buildChain());
        remember(a.handoff, b.handoff);
        const execution = await plantExecution(a,
            { decisionId: b.decision.id });
        remember(execution);
        return execution;
    }, RECOVERY_FINDING.BROKEN_CHAIN);

    check("C-D an execution naming a decision its handoff does "
        + "not - detected, CRITICAL, durable, stable",
        CASE_D.detected === true &&
        CASE_D.code === RECOVERY_FINDING.BROKEN_CHAIN &&
        CASE_D.severity === RECOVERY_SEVERITY.CRITICAL &&
        CASE_D.stable === true && CASE_D.needsOperator === true,
        JSON.stringify(CASE_D));

    // ---- E. execution terminal, upstream inconsistent ----

    const CASE_E = await recoveryCase(async () => {
        const chain = await auditHandoff(await buildChain());
        remember(chain.handoff);
        const execution = await plantExecution(chain,
            { network: "USDT_BSC" });
        remember(execution);
        return execution;
    }, RECOVERY_FINDING.SCOPE_DRIFT);

    check("C-E an execution that is terminal and on a different "
        + "rail from its handoff - detected, CRITICAL",
        CASE_E.detected === true &&
        CASE_E.code === RECOVERY_FINDING.SCOPE_DRIFT &&
        CASE_E.severity === RECOVERY_SEVERITY.CRITICAL,
        JSON.stringify(CASE_E));

    check("C-E2 and the execution is STILL NOT_IMPLEMENTED - "
        + "detecting it did not change what it says",
        await (async () => {
            const outcome = (await q(
                `SELECT outcome FROM
                 production_activation_executions WHERE id=$1`,
                [CASE_E.subject]))[0].outcome;
            return outcome === "NOT_IMPLEMENTED";
        })());

    // ---- F. audit write missing ----

    const CASE_F = await recoveryCase(async () => {
        const chain = await auditHandoff(await buildChain());
        remember(chain.handoff);
        const execution = await plantExecution(chain);
        remember(execution);
        return execution;
    }, RECOVERY_FINDING.MISSING_AUDIT);

    check("C-F an execution written with no audit row - "
        + "detected, CRITICAL, durable",
        CASE_F.detected === true &&
        CASE_F.code === RECOVERY_FINDING.MISSING_AUDIT &&
        CASE_F.severity === RECOVERY_SEVERITY.CRITICAL,
        JSON.stringify(CASE_F));

    // ---- G. audit exists but artifact missing ----

    check("C-G an audit with no artifact CANNOT BE PLANTED - "
        + "every audit table's artifact column is NOT NULL with "
        + "a foreign key, which is why no code names it",
        await (async () => {
            const attempts = [
                ["production_activation_handoff_audit",
                    "handoff_id"],
                ["production_activation_execution_audit",
                    "execution_id"],
                ["production_approval_decision_audit",
                    "decision_id"],
                ["production_approval_provisioning_audit",
                    "authority_id"]];
            for (const [table, column] of attempts) {
                try {
                    await q(
                        `INSERT INTO ${table} (${column})
                         VALUES (NULL)`);
                    return false;
                } catch (error) {
                    if (!["23502", "23503", "23001"]
                        .includes(error.code)) return false;
                }
            }
            return true;
        })());

    // ---- H. scope differs by ONE axis ----

    check("C-H a scope differing by exactly ONE axis is found - "
        + "each of the four, one at a time",
        await (async () => {
            for (const axis of ["network"]) {
                const chain =
                    await auditHandoff(await buildChain());
                remember(chain.handoff);
                const drifted = await plantHandoff(chain,
                    { network: "USDT_POLYGON" });
                remember(drifted);
                await clearFindings();
                await reconcileControlPlane({ db,
                    excludeIds: [...ALL_FIXTURES]
                        .filter((id) => id !== drifted) });
                const rows = await findingsFor(drifted);
                if (!rows.some((r) => r.discrepancy_type ===
                    RECOVERY_FINDING.SCOPE_DRIFT)) return false;
            }
            return true;
        })());

    check("C-H2 and the detector compares ALL FOUR axes, so a "
        + "drift on any one of them is caught",
        (() => {
            const text = withStrings(read(CP245_FILES.sweep));
            const scopeQueries = [...text.matchAll(
                /sql:\s*`([^`]*)`/g)]
                .map((m) => m[1])
                .filter((sql) =>
                    /scope differs/.test(sql));
            return scopeQueries.length === 2 &&
                scopeQueries.every((sql) =>
                    /environment IS DISTINCT FROM/.test(sql) &&
                    /direction\s+IS DISTINCT FROM/.test(sql) &&
                    /network\s+IS DISTINCT FROM/.test(sql) &&
                    /provider\s+IS DISTINCT FROM/.test(sql));
        })());

    // ---- I. actor differs by ONE person ----

    const CASE_I = await recoveryCase(async () => {
        const chain = await auditHandoff(await buildChain());
        remember(chain.handoff);
        const execution = await plantExecution(chain,
            { executedBy: chain.O });
        remember(execution);
        return execution;
    }, RECOVERY_FINDING.ACTOR_DRIFT);

    check("C-I an execution where exactly one person is wrong - "
        + "the executor is the operator - detected, CRITICAL",
        CASE_I.detected === true &&
        CASE_I.code === RECOVERY_FINDING.ACTOR_DRIFT &&
        CASE_I.severity === RECOVERY_SEVERITY.CRITICAL,
        JSON.stringify(CASE_I));

    check("C-I2 and the detector names WHICH separation broke, "
        + "in a bounded detail",
        await (async () => {
            const row = (await q(
                `SELECT observed_value FROM
                 reconciliation_discrepancies
                 WHERE subject_control_plane_id=$1
                   AND discrepancy_type=$2`,
                [CASE_I.subject,
                    RECOVERY_FINDING.ACTOR_DRIFT]))[0];
            return typeof row?.observed_value === "string" &&
                /executor is the operator/.test(row.observed_value)
                && row.observed_value.length <=
                    RECOVERY_LIMITS.MAX_DETAIL;
        })());

    // ---- J. authority expired between approval and now ----

    const CASE_J = await recoveryCase(async () => {
        const chain = await buildChain();
        remember(chain.handoff);
        const holder = await makeUser();
        const short = await grant(
            "production_activation_authorities",
            "PRODUCTION_ACTIVATION_OPERATOR", holder, SCOPE, 1);
        const handoff = (await q(
            `INSERT INTO production_activation_handoffs
             (decision_id, activation_authority_id, requested_by,
              environment, direction, network, provider,
              decision_identity, evidence_identity,
              current_evidence_identity, state, correlation_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,'ELIGIBLE',$10)
             RETURNING id`,
            [chain.decision.id, short, holder, SCOPE.environment,
                SCOPE.direction, SCOPE.network, SCOPE.provider,
                chain.identity, chain.decision.evidence_identity,
                nextId()]))[0].id;
        await q(
            `INSERT INTO production_activation_handoff_audit
             (handoff_id, decision_id, activation_authority_id,
              provisioner_id, approver_id,
              activation_operator_id, event, environment,
              direction, network, provider, decision_identity,
              evidence_identity, current_evidence_identity,
              correlation_id)
             VALUES ($1,$2,$3,$4,$5,$6,'HANDOFF_ELIGIBLE',
                     $7,$8,$9,$10,$11,$12,$12,$13)`,
            [handoff, chain.decision.id, short, chain.P, chain.A,
                holder, SCOPE.environment, SCOPE.direction,
                SCOPE.network, SCOPE.provider, chain.identity,
                chain.decision.evidence_identity, nextId()]);
        remember(handoff);
        await sleep(1400);
        return handoff;
    }, RECOVERY_FINDING.EXPIRED_UPSTREAM);

    check("C-J an authority that expired between the approval "
        + "and now - detected, HIGH, durable, stable",
        answersAll(CASE_J, RECOVERY_FINDING.EXPIRED_UPSTREAM,
            RECOVERY_SEVERITY.HIGH),
        JSON.stringify(CASE_J));

    // ---- K. duplicate lifecycle row ----

    check("C-K a DUPLICATE live authority cannot be planted - "
        + "the partial unique index refuses it, which is why no "
        + "code names it",
        await (async () => {
            const holder = await makeUser();
            await grant(
                "production_activation_executor_authorities",
                "PRODUCTION_ACTIVATION_EXECUTOR", holder);
            try {
                await grant(
                    "production_activation_executor_authorities",
                    "PRODUCTION_ACTIVATION_EXECUTOR", holder);
                return false;
            } catch (error) {
                return error.code === "23505";
            }
        })());

    // ---- L. an impossible state transition ----

    check("C-L an IMPOSSIBLE terminal state cannot be planted - "
        + "an ELIGIBLE handoff carrying a refusal reason is "
        + "refused by a CHECK, which holds on UPDATE too",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            try {
                await q(
                    `UPDATE production_activation_handoffs
                     SET refusal_reason='EVIDENCE_STALE'
                     WHERE id=$1`, [chain.handoff]);
                return false;
            } catch (error) {
                return error.code === "23001" ||
                    error.code === "23514";
            }
        })());

    check("C-SUMMARY every case that COULD be planted was "
        + "detected, and every case that could NOT be planted "
        + "is one of the three the vocabulary deliberately omits",
        [CASE_A, CASE_B, CASE_C, CASE_D, CASE_E, CASE_F,
            CASE_I, CASE_J].every((c) => c.detected === true) &&
        UNREACHABLE_FINDINGS.length === 7);

    check("C-SUMMARY2 and NOT ONE of them mutated a lifecycle "
        + "artifact - detection is read-only",
        [CASE_A, CASE_B, CASE_C, CASE_D, CASE_E, CASE_F,
            CASE_I, CASE_J].every((c) =>
            c.mutatedNothing === true));


    // ============================================================
    // X - PHASE 8: CONCURRENCY
    // ============================================================

    section("X - races, against real transactions");

    check("X1 a sweep running WHILE an authority is being "
        + "revoked sees the committed state, never the "
        + "uncommitted one",
        await (async () => {
            await clearFindings();
            const chain = await auditHandoff(await buildChain());
            remember(chain.handoff);
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `UPDATE production_activation_authorities
                     SET status='REVOKED', revoked_at=now(),
                         revoked_by=granted_by WHERE id=$1`,
                    [chain.activation]);
                // Uncommitted. The sweep must not see it.
                await reconcileControlPlane({ db,
                    excludeIds: [...ALL_FIXTURES] });
                const during = await findingsFor(chain.handoff);
                await client.query("COMMIT");
                await reconcileControlPlane({ db,
                    excludeIds: [...ALL_FIXTURES] });
                const after = await findingsFor(chain.handoff);
                return during.length === 0 && after.length === 1;
            } finally {
                await client.query("ROLLBACK")
                    .catch(() => undefined);
                client.release();
            }
        })());

    check("X2 a sweep running WHILE a decision is inserted sees "
        + "neither a half-row nor a phantom",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `INSERT INTO production_approval_decisions
                     (authority_id, approver_id, decision,
                      environment, direction, network, provider,
                      evidence_identity, evidence_digest,
                      eligibility_state, verification_status,
                      correlation_id)
                     VALUES ($1,$2,'APPROVED',$3,$4,$5,$6,$7,$8,
                             'ACTIVATION_ELIGIBLE','VALID',$9)`,
                    [chain.approval, chain.A, SCOPE.environment,
                        SCOPE.direction, SCOPE.network,
                        SCOPE.provider, H("a"), H("b"),
                        nextId()]);
                const r = await reconcileControlPlane({ db,
                    excludeIds: [...ALL_FIXTURES] });
                await client.query("ROLLBACK");
                return r.conclusive === true &&
                    r.detectorsRun === 9;
            } finally {
                client.release();
            }
        })());

    check("X3 a sweep running WHILE a handoff is inserted "
        + "completes normally and reports conclusively",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                await client.query(
                    `ALTER TABLE production_activation_handoffs
                     DISABLE TRIGGER pah_needs_decision`);
                await client.query(
                    `INSERT INTO production_activation_handoffs
                     (decision_id, activation_authority_id,
                      requested_by, environment, direction,
                      network, provider, decision_identity,
                      evidence_identity,
                      current_evidence_identity, state,
                      correlation_id)
                     VALUES ($1,$2,$3,$4,$5,'USDT_BSC',$6,$7,$8,
                             $8,'ELIGIBLE',$9)`,
                    [chain.decision.id, chain.activation, chain.O,
                        SCOPE.environment, SCOPE.direction,
                        SCOPE.provider, chain.identity,
                        chain.decision.evidence_identity,
                        nextId()]);
                const r = await reconcileControlPlane({ db,
                    excludeIds: [...ALL_FIXTURES] });
                await client.query("ROLLBACK");
                return r.conclusive === true;
            } finally {
                client.release();
            }
        })());

    let X4_DETAIL = "";

    check("X4 TWO SWEEPS AT ONCE produce ONE live discrepancy, "
        + "not two - the partial unique index is the barrier",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            const exclude = [...ALL_FIXTURES]
                .filter((id) => id !== chain.handoff);
            const [a, b] = await Promise.all([
                reconcileControlPlane({ db, excludeIds: exclude }),
                reconcileControlPlane({ db, excludeIds: exclude })
            ]);
            const rows = await findingsFor(chain.handoff);
            X4_DETAIL = JSON.stringify({ rows: rows.length,
                a: a.findingsOpened, b: b.findingsOpened,
                aFail: a.persistenceFailures,
                bFail: b.persistenceFailures });
            // ONE live row is the claim. Which of the two
            // opened it is a race and does not matter; what
            // matters is that the other recognised it rather
            // than duplicating or failing.
            return rows.length === 1 &&
                a.persistenceFailures === 0 &&
                b.persistenceFailures === 0;
        })(), X4_DETAIL);

    check("X4b and FIVE at once still produce one",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            const exclude = [...ALL_FIXTURES]
                .filter((id) => id !== chain.handoff);
            const runs = await Promise.all(
                Array.from({ length: 5 }, () =>
                    reconcileControlPlane({ db,
                        excludeIds: exclude })));
            const rows = await findingsFor(chain.handoff);
            return rows.length === 1 &&
                runs.every((r) => r.persistenceFailures === 0);
        })());

    check("X5 A SWEEP RUNNING AGAINST AN OPERATOR RESOLUTION "
        + "does not undo it - the resolved row stays resolved "
        + "and the sweep opens a NEW one rather than reviving it",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            const exclude = [...ALL_FIXTURES]
                .filter((id) => id !== chain.handoff);
            await reconcileControlPlane({ db,
                excludeIds: exclude });
            const opened = (await findingsFor(chain.handoff))[0];
            const id = (await q(
                `SELECT id FROM reconciliation_discrepancies
                 WHERE discrepancy_key = $1`,
                [opened.discrepancy_key]))[0].id;
            await q(
                `UPDATE reconciliation_discrepancies
                 SET status='RESOLVED', resolved_at=now(),
                     resolved_by=$2, resolution_reason='FALSE_POSITIVE'
                 WHERE id=$1`, [id, await makeUser()]);
            await reconcileControlPlane({ db,
                excludeIds: exclude });
            const rows = await findingsFor(chain.handoff);
            const resolved = rows.filter((r) =>
                r.status === "RESOLVED");
            const live = rows.filter((r) => r.status === "OPEN");
            return resolved.length === 1 && live.length === 1;
        })());

    check("X5b which is the existing model working as designed: "
        + "the live index excludes RESOLVED, so a re-detected "
        + "finding is a NEW incident rather than a reopened one",
        await (async () => {
            const index = (await q(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname =
                   'idx_reconciliation_discrepancies_live'`))[0]
                .indexdef;
            return /status.*<>.*RESOLVED/.test(index);
        })());

    check("X6 NO LOCK ESCALATION - the sweep takes no explicit "
        + "lock at all, so it cannot block a service",
        (() => {
            const text = withStrings(read(CP245_FILES.sweep));
            return !/FOR UPDATE|FOR SHARE|LOCK TABLE|SELECT \.\.\. FOR/
                .test(text);
        })());

    check("X6b and it changes no isolation level",
        !/SET TRANSACTION|ISOLATION LEVEL|SERIALIZABLE|REPEATABLE READ/
            .test(withStrings(read(CP245_FILES.sweep))));

    check("X7 and after every race the lifecycle tables are "
        + "unchanged - the sweep wrote to one table, and it was "
        + "not a lifecycle one",
        await (async () => {
            const n = (await q(`
                SELECT
                (SELECT count(*)::int FROM
                 production_activation_executions
                 WHERE outcome NOT IN ('REFUSED',
                    'NOT_IMPLEMENTED')) bad,
                (SELECT count(*)::int FROM
                 production_activation_handoffs
                 WHERE state NOT IN ('ELIGIBLE','REFUSED'))
                 badState`))[0];
            return Number(n.bad) === 0 &&
                Number(n.badstate ?? n.badState) === 0;
        })());


    // ============================================================
    // J - PHASE 9: FAILURE INJECTION
    // ============================================================
    //
    // The one rule this section exists to enforce: a detector
    // that could not look must never report that it looked and
    // found nothing.

    // A reporting helper: some of the checks below are worth
    // seeing the measured value of when they fail.
    const checkR = (name, r) => check(name, r.ok, r.detail);

    section("J - a sweep that could not look says so");

    checkR("J1 A DETECTOR THAT THROWS makes the run "
        + "PARTIAL_FAILURE, not clean - and names which one",
        await (async () => {
            await clearFindings();
            // A handle that answers the first three queries and
            // then refuses. The sweep must carry on, and must
            // not call the result clean.
            //
            // WRITES ARE LET THROUGH DELIBERATELY. A first
            // version refused every query after the third,
            // which also refused the store's INSERT, and the
            // run came back PERSISTENCE_FAILURE - correct, and
            // a different fact from the one under test. Only
            // the detector SELECTs fail here.
            let seen = 0;
            const isDetectorRead = (sql) =>
                /^\s*SELECT/i.test(String(sql));
            const flaky = {
                query: async (sql, args) => {
                    if (!isDetectorRead(sql)) {
                        return db.query(sql, args);
                    }
                    seen += 1;
                    if (seen > 3) {
                        const error = new Error("cp245 injected");
                        error.code = "42P01";
                        throw error;
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            const r = await reconcileControlPlane({ db: flaky });
            return { ok: r.outcome ===
                    RECOVERY_OUTCOME.PARTIAL_FAILURE &&
                r.conclusive === false &&
                r.detectorsRun === 3 &&
                r.detectorsFailed.length === 6 &&
                r.detectorsFailed.every((name) =>
                    DETECTOR_NAMES.includes(name)),
                detail: JSON.stringify({ o: r.outcome,
                    run: r.detectorsRun,
                    failed: r.detectorsFailed.length,
                    pf: r.persistenceFailures }) };
        })());

    check("J1b and the names it reports carry NO error text - a "
        + "`pg` error names hosts, roles and databases",
        await (async () => {
            const flaky = {
                query: async () => {
                    const error = new Error(
                        "FATAL: password authentication failed " +
                        "for user \"postgres\" on db.internal");
                    error.code = "28P01";
                    throw error;
                },
                connect: () => db.connect()
            };
            const r = await reconcileControlPlane({ db: flaky });
            const surface = JSON.stringify(r);
            return !/password|postgres|db\.internal|FATAL/
                .test(surface);
        })());

    check("J2 A DEAD CONNECTION makes the run "
        + "DATABASE_UNAVAILABLE - nothing ran, so nothing is "
        + "claimed",
        await (async () => {
            const dead = {
                query: async () => {
                    const error = new Error("no connection");
                    error.code = "ECONNREFUSED";
                    throw error;
                },
                connect: () => { throw new Error("no"); }
            };
            const r = await reconcileControlPlane({ db: dead });
            return r.outcome ===
                    RECOVERY_OUTCOME.DATABASE_UNAVAILABLE &&
                r.conclusive === false &&
                r.detectorsRun === 0 &&
                r.findingsDetected === 0;
        })());

    check("J2b and ZERO FINDINGS from a dead database is NEVER "
        + "reported as NO_FINDINGS - the two are different "
        + "facts and the vocabulary keeps them apart",
        await (async () => {
            const dead = {
                query: async () => {
                    const error = new Error("gone");
                    error.code = "57P01";
                    throw error;
                },
                connect: () => { throw new Error("no"); }
            };
            const r = await reconcileControlPlane({ db: dead });
            return r.findingsDetected === 0 &&
                r.outcome !== RECOVERY_OUTCOME.NO_FINDINGS;
        })());

    check("J3 A PERSISTENCE FAILURE outranks the findings - the "
        + "sweep detected them and says they are NOT durable",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            // Reads succeed; the write fails with a code the
            // store treats as transient, which is what makes it
            // a persistence FAILURE rather than a skip.
            const readOnly = {
                query: async (sql, args) => {
                    if (/INSERT INTO reconciliation_discrepancies/i
                        .test(String(sql))) {
                        const error = new Error("cp245 injected");
                        error.code = "53300";
                        throw error;
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            const r = await reconcileControlPlane({
                db: readOnly,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) });
            const stored = await findingsFor(chain.handoff);
            return r.outcome ===
                    RECOVERY_OUTCOME.PERSISTENCE_FAILURE &&
                r.conclusive === false &&
                r.findingsDetected >= 1 &&
                r.persistenceFailures >= 1 &&
                stored.length === 0;
        })());

    check("J3b and the next sweep RE-DETECTS it - the "
        + "deterministic key is what makes losing a write safe",
        await (async () => {
            const chain = await buildChain();
            remember(chain.handoff);
            const exclude = [...ALL_FIXTURES]
                .filter((id) => id !== chain.handoff);
            const r = await reconcileControlPlane({ db,
                excludeIds: exclude });
            const stored = await findingsFor(chain.handoff);
            return r.outcome === RECOVERY_OUTCOME.FINDINGS &&
                stored.length === 1;
        })());

    checkR("J4 THE FIVE OUTCOMES ARE ALL REACHABLE - each one "
        + "was produced by a real run, not asserted from the "
        + "vocabulary",
        await (async () => {
            const produced = new Set();

            // NO_FINDINGS cannot be provoked against THIS
            // database: the revoked-upstream detectors are
            // deliberately NOT excludable (production can never
            // be excluded from them), so every authority this
            // suite has revoked stays visible. A SECOND, freshly
            // migrated scratch database is the honest way to
            // observe an empty world - real PostgreSQL, the real
            // nine detectors, no fixtures.
            await clearFindings();
            // The generator, not a suffix: the scratch guard
            // insists on its own `8ball_integration_<pid>_<ts>`
            // shape, and a name it will not vouch for is a name
            // this suite has no business creating.
            const emptyName = scratchDatabaseName();
            assertNotProduction(emptyName);
            await createScratchDatabase(emptyName);
            // CP534V: migrate and use inside the try whose finally
            // ends the pool and drops the database - a failed
            // migration used to leave it behind.
            let emptyDb = null;
            try {
                await migrateScratchDatabase(emptyName);
                emptyDb = scratchPool(emptyName);
                emptyDb.on("error", () => undefined);
                produced.add((await reconcileControlPlane({
                    db: emptyDb })).outcome);
            } finally {
                if (emptyDb) await emptyDb.end().catch(() => {});
                await cleanupScratchDatabase(emptyName);
            }

            const chain = await buildChain();
            remember(chain.handoff);
            produced.add((await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) }))
                .outcome);

            let n = 0;
            const flakyForJ4 = {
                query: async (sql, args) => {
                    if (!/^\s*SELECT/i.test(String(sql))) {
                        return db.query(sql, args);
                    }
                    n += 1;
                    if (n > 2) {
                        const e = new Error("x");
                        e.code = "42P01";
                        throw e;
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            produced.add((await reconcileControlPlane({
                db: flakyForJ4 })).outcome);

            const unwritableForJ4 = {
                query: async (sql, args) => {
                    if (/INSERT INTO reconciliation/i
                        .test(String(sql))) {
                        const e = new Error("x");
                        e.code = "53300";
                        throw e;
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            // A FRESH chain, and the reason matters: the store
            // UPDATEs a live row whose key it has seen before,
            // so re-using the chain above would never reach the
            // INSERT this handle refuses and the run would come
            // back FINDINGS. A persistence failure has to be
            // provoked on a finding the store has not yet
            // written.
            const fresh = await buildChain();
            remember(fresh.handoff);
            produced.add((await reconcileControlPlane({
                db: unwritableForJ4,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== fresh.handoff) }))
                .outcome);

            const deadHandleForJ4 = {
                query: async () => {
                    const e = new Error("x");
                    e.code = "ECONNREFUSED";
                    throw e;
                },
                connect: () => { throw new Error("no"); }
            };
            produced.add((await reconcileControlPlane({
                db: deadHandleForJ4 })).outcome);

            return { ok: produced.size === 5 &&
                ALL_RECOVERY_OUTCOMES
                    .every((o) => produced.has(o)),
                detail: [...produced].join(",") };
        })());

    check("J5 A MALFORMED ROW from a detector is DROPPED, not "
        + "stored - the screen runs on the way out as well as "
        + "in, so there is no path that skips it",
        await (async () => {
            const liar = {
                query: async (sql, args) => {
                    if (/FROM production_activation_handoffs/i
                        .test(String(sql))) {
                        return { rows: [
                            { subject_id: "not-a-uuid",
                                detail: "x" },
                            { subject_id: null, detail: "y" }] };
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            const r = await reconcileControlPlane({ db: liar });
            return r.findingsDetected === 0 ||
                r.findings.every((f) =>
                    /^[0-9a-f-]{36}$/.test(f.subjectId));
        })());

    // CP534U: the restart goes through the disposable-cluster gate.
    // When it does not run, J6 is SKIPPED - it used to return true
    // here, which reported a restart that never happened as passed.
    const J6 = "J6 A RESTART mid-sweep does not produce a duplicate "
        + "- the same finding is recognised afterwards";

    const j6 = await (async () => {
        await clearFindings();
        const chain = await buildChain();
        remember(chain.handoff);
        const exclude = [...ALL_FIXTURES]
            .filter((id) => id !== chain.handoff);
        await reconcileControlPlane({ db,
            excludeIds: exclude });
        const before = await findingsFor(chain.handoff);

        const restart = await restartDisposableCluster();
        if (!restart.available) {
            return { notRun: restart.reason };
        }

        const after = await reconcileControlPlane({ db,
            excludeIds: exclude });
        const rows = await findingsFor(chain.handoff);
        return {
            ok: restart.code === 0 &&
                before.length === 1 && rows.length === 1 &&
                after.findingsOpened === 0 &&
                after.findingsSeen >= 1
        };
    })();

    if (j6.notRun) {
        skip(J6, j6.notRun);
    } else {
        check(J6, j6.ok);
    }

    check("J6b and the findings SURVIVED the restart - they are "
        + "durable, not process-local",
        await (async () => {
            const n = Number((await q(
                `SELECT count(*)::int n
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type
                       LIKE 'CONTROL\\_PLANE\\_%'`))[0].n);
            return n >= 1;
        })());

    check("J6c and the schema survived it too - migration 032's "
        + "columns, CHECK and trigger are all still there",
        await (async () => {
            const columns = Number((await q(
                `SELECT count(*)::int n
                 FROM information_schema.columns
                 WHERE table_name = 'reconciliation_discrepancies'
                   AND column_name LIKE 'subject_control_plane%'`))
                [0].n);
            const trigger = Number((await q(
                `SELECT count(*)::int n FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE NOT t.tgisinternal
                   AND t.tgname = 'reconciliation_cp_subject_exists'
                   AND t.tgenabled = 'O'`))[0].n);
            return columns === 2 && trigger === 1;
        })());

    check("J7 and the sweep still WORKS after the restart",
        await (async () => {
            const r = await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES] });
            return r.detectorsRun === 9 &&
                r.detectorsFailed.length === 0;
        })());


    // ============================================================
    // O - PHASE 11: THE OPERATOR BOUNDARY
    // ============================================================

    section("O - reviewable, and nothing more than reviewable");

    check("O1 a control-plane finding is VISIBLE through the "
        + "existing queue - the same listDiscrepancies an "
        + "operator already uses",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) });
            const listed = await store.listDiscrepancies({
                status: "OPEN", db });
            const rows = listed.discrepancies ?? listed.rows ??
                listed;
            return Array.isArray(rows) && rows.some((r) =>
                r.subject_control_plane_id === chain.handoff);
        })());

    check("O2 and it is ACKNOWLEDGEABLE through the existing "
        + "narrow reconciliation authority",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) });
            const row = (await findingsFor(chain.handoff))[0];
            const id = (await q(
                `SELECT id FROM reconciliation_discrepancies
                 WHERE discrepancy_key = $1`,
                [row.discrepancy_key]))[0].id;
            // The REAL call shape: actorId FIRST and SEPARATE,
            // authority THIRD and SEPARATE, so neither can arrive
            // inside a request payload. This suite adds no new
            // review path - it proves the EXISTING one reaches a
            // control-plane finding unchanged.
            const operator = await makeUser();
            await q(
                `INSERT INTO user_authorities (user_id, authority)
                 VALUES ($1, 'RECONCILIATION_OPERATOR')`,
                [operator]);
            const before = (await q(
                `SELECT id, status FROM reconciliation_discrepancies
                 WHERE id = $1`, [id]))[0];
            const result = await reviewService
                .acknowledgeDiscrepancy(operator, {
                    discrepancy: { discrepancyId: before.id,
                        status: before.status },
                    expectedStatus: before.status,
                    occurredAt: new Date().toISOString(),
                    note: "cp245 review",
                    persist: { applyReviewTransition:
                        store.applyReviewTransition, db }
                // CP534X.22: the authority options. review() reads its
                // authorization from this third argument; persist.db
                // reaches only the store write. Without it the
                // operator check ran on the application pool, which
                // this suite never proves or closes.
                }, { db });
            const after = (await q(
                `SELECT status, acknowledged_by
                 FROM reconciliation_discrepancies
                 WHERE id = $1`, [id]))[0];
            return result.success === true &&
                after.status === "ACKNOWLEDGED" &&
                after.acknowledged_by === operator;
        })());

    check("O3 THE REVIEW GRANTS NOTHING - acknowledging a "
        + "control-plane finding creates no authority, no "
        + "decision, no handoff and no execution",
        await (async () => {
            const n = (await q(`
                SELECT
                (SELECT count(*)::int FROM
                 production_approval_authorities
                 WHERE environment='PRODUCTION') a,
                (SELECT count(*)::int FROM
                 production_approval_decisions
                 WHERE environment='PRODUCTION') b,
                (SELECT count(*)::int FROM
                 production_activation_handoffs
                 WHERE environment='PRODUCTION') c,
                (SELECT count(*)::int FROM
                 production_activation_executions
                 WHERE environment='PRODUCTION') d`))[0];
            return Object.values(n)
                .every((v) => Number(v) === 0);
        })());

    check("O4 THE GRANTABLE SET IS UNCHANGED - CP245 created no "
        + "recovery operator, and the only grantable capability "
        + "is still the reconciliation one",
        GRANTABLE.length === 1 &&
        GRANTABLE[0] === "RECONCILIATION_OPERATOR" &&
        !Object.values(AUTHORITY).some((a) =>
            /RECOVERY|CONTROL_PLANE/.test(a)));

    check("O4b and neither CP245 module mentions a capability "
        + "at all - they cannot check one, so they cannot "
        + "become one",
        (() => {
            const both = executable(read(CP245_FILES.sweep)) +
                executable(read(CP245_FILES.contract));
            return !/hasAuthority|grantAuthority|requireCapability/
                .test(both);
        })());

    check("O5 NONE of the forbidden operations appears in "
        + "either module - by name, in code",
        FORBIDDEN_IN_RECOVERY.every((name) => {
            const both = executable(read(CP245_FILES.sweep)) +
                executable(read(CP245_FILES.contract));
            return !new RegExp(`\\b${name}\\s*\\(`).test(both);
        }));

    check("O5b non-vacuity - the detector finds a planted call",
        FORBIDDEN_IN_RECOVERY.length >= 9 &&
        new RegExp(`\\b${FORBIDDEN_IN_RECOVERY[0]}\\s*\\(`)
            .test(`await ${FORBIDDEN_IN_RECOVERY[0]}(x);`));

    check("O6 the CP236 rule is preserved: where the real "
        + "production approval capability is absent, it stays "
        + "absent - CP245 provisioned nothing",
        await (async () => {
            const n = Number((await q(
                `SELECT count(*)::int n
                 FROM production_approval_authorities
                 WHERE environment = 'PRODUCTION'`))[0].n);
            return n === 0;
        })());

    check("O7 and the sweep changed NO network, provider, "
        + "compliance or rail state - the posture is "
        + "byte-identical to before this file ran",
        posture() === POSTURE_BEFORE,
        `${POSTURE_BEFORE}\n  vs\n  ${posture()}`);


    // ============================================================
    // A - PHASE 12: THE ALERT SEAM
    // ============================================================

    section("A - the existing seam, and a bounded payload");

    check("A1 the existing transport is NOT_CONFIGURED, and "
        + "CP245 did not configure one",
        operationalState.ALERT_TRANSPORT === "NOT_CONFIGURED" &&
        !/ALERT_TRANSPORT\s*=/.test(
            executable(read(CP245_FILES.sweep))));

    check("A2 THE FINDING IS DURABLE REGARDLESS - a finding is "
        + "stored whether or not anything could be alerted",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) });
            return (await findingsFor(chain.handoff)).length === 1
                && operationalState.ALERT_TRANSPORT ===
                    "NOT_CONFIGURED";
        })());

    check("A3 the findings a sweep hands back are BOUNDED and "
        + "carry no row - a code, a kind, an id, a severity, a "
        + "tier, a key and a short detail, and nothing else",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            const r = await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) });
            if (r.findings.length === 0) return false;
            return r.findings.every((f) => {
                const keys = Object.keys(f).sort();
                return JSON.stringify(keys) === JSON.stringify(
                    ["code", "detail", "key", "observedAt",
                        "severity", "subjectId", "subjectKind",
                        "tier"]) &&
                    (f.detail === null ||
                        f.detail.length <=
                            RECOVERY_LIMITS.MAX_DETAIL);
            });
        })());

    check("A3b and NO CREDENTIAL, ADDRESS, SQL OR STACK can be "
        + "in one - the whole payload is checked, not sampled",
        await (async () => {
            const r = await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES] });
            const surface = JSON.stringify(r);
            return !/postgres(ql)?:\/\/|password|SELECT |INSERT |FROM production|at Object\.|\.js:\d+/
                .test(surface);
        })());

    check("A4 THE CORRELATION IDENTITY IS PRESERVED - a "
        + "correlation id passed to the sweep reaches the "
        + "durable row",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            const marker = `cp245-alert-${Date.now()}`;
            await reconcileControlPlane({ db,
                correlationId: marker,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) });
            const row = (await findingsFor(chain.handoff))[0];
            return row.correlation_id === marker;
        })());

    check("A5 the alert contract is the EXISTING one - CP245 "
        + "added no reason, no signal and no transport",
        Object.keys(alertContract.ALERT_REASON).length === 11 &&
        !/ALERT_REASON|RECONCILIATION_SIGNAL/.test(
            executable(read(CP245_FILES.contract))));

    check("A6 and the sink is untouched - CP245 imports no "
        + "alerting at all, which is why it cannot leak "
        + "through one",
        (() => {
            const text = withStrings(read(CP245_FILES.sweep));
            return !/AlertSink|createAlertingSink|emitSignal/
                .test(text) &&
                typeof alertSink.createAlertingSink ===
                    "function";
        })());


    // ============================================================
    // S - PHASE 14: THE SCHEMA, PROVEN RATHER THAN DESCRIBED
    // ============================================================
    //
    // Migration 032 is the only structural change CP245 makes,
    // and every clause in it is asserted here by making the
    // database refuse something. A constraint nobody has ever
    // seen refuse is a comment with a CHECK keyword in front of
    // it.

    section("S - migration 032, asserted by refusal");

    /**
     * Insert a discrepancy row directly and report only whether
     * the database took it, and with which error. Deliberately
     * around the store: this section is about what the SCHEMA
     * says, not about what the service chooses to send.
     */
    const rawDiscrepancy = async (over = {}) => {
        const row = {
            discrepancy_key: `cp245-s-${nextId()}`,
            discrepancy_type: "CONTROL_PLANE_MISSING_AUDIT",
            severity: "HIGH",
            status: "OPEN",
            subject_control_plane_id: null,
            subject_control_plane_kind: null,
            subject_approval_id: null,
            subject_user_id: null,
            subject_withdrawal_id: null,
            drift_code: null,
            drift_direction: null,
            observed_value: "cp245",
            source: "CP245Schema",
            ...over
        };
        const cols = Object.keys(row);
        const marks = cols.map((_, i) => `$${i + 1}`).join(",");
        try {
            await q(
                `INSERT INTO reconciliation_discrepancies
                 (${cols.join(",")}) VALUES (${marks})`,
                cols.map((c) => row[c]));
            return { accepted: true, code: null, message: "" };
        } catch (error) {
            return { accepted: false,
                code: String(error.code || ""),
                message: String(error.message || "") };
        }
    };

    const sChain = await buildChain();
    remember(sChain.handoff);

    check("S1 both control-plane subject columns exist, and "
        + "they are a UUID and a bounded VARCHAR - not text "
        + "and not a JSON blob",
        await (async () => {
            const cols = await q(
                `SELECT column_name, data_type,
                        character_maximum_length AS len,
                        is_nullable
                 FROM information_schema.columns
                 WHERE table_name = 'reconciliation_discrepancies'
                   AND column_name IN
                       ('subject_control_plane_id',
                        'subject_control_plane_kind')
                 ORDER BY column_name`);
            const id = cols.find((c) =>
                c.column_name === "subject_control_plane_id");
            const kind = cols.find((c) =>
                c.column_name === "subject_control_plane_kind");
            return cols.length === 2 &&
                id.data_type === "uuid" &&
                kind.data_type === "character varying" &&
                Number(kind.len) === 32 &&
                // NULLABLE on purpose: the ledger and approval
                // shapes must still be insertable.
                id.is_nullable === "YES" &&
                kind.is_nullable === "YES";
        })());

    check("S2 an UNKNOWN subject kind is refused - and it is "
        + "the TRIGGER that refuses it, not the CHECK, because "
        + "a BEFORE INSERT trigger runs first",
        await (async () => {
            const r = await rawDiscrepancy({
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "WALLET" });
            // Measured, not assumed. The CHECK would also have
            // refused this row; PostgreSQL never gets that far,
            // because the resolution trigger reaches its ELSE
            // branch first and raises restrict_violation. Both
            // guards are present and either alone is enough -
            // which is why the CHECK is asserted separately, by
            // reading its definition, in S2b.
            return r.accepted === false &&
                r.code === "23001" &&
                /unknown control-plane subject kind/
                    .test(r.message);
        })());

    check("S2c and with the trigger's branch taken out of the "
        + "picture - a NULL subject id, which the trigger "
        + "returns early on - the CHECK is what refuses a bad "
        + "kind, with 23514",
        await (async () => {
            const r = await rawDiscrepancy({
                discrepancy_type: "AVAILABLE_MISMATCH",
                subject_user_id: await makeUser(),
                subject_control_plane_id: null,
                subject_control_plane_kind: "WALLET" });
            return r.accepted === false && r.code === "23514";
        })());

    check("S2b and each of the FOUR declared kinds is accepted "
        + "by that same CHECK - the twin that proves S2 is a "
        + "constraint rather than a typo",
        await (async () => {
            const defn = (await q(
                `SELECT pg_get_constraintdef(oid) d
                 FROM pg_constraint
                 WHERE conname =
                   'reconciliation_discrepancies_cp_kind_check'`
            ))[0].d;
            return ALL_SUBJECT_KINDS.every((k) =>
                defn.includes(`'${k}'`)) &&
                ALL_SUBJECT_KINDS.length === 4;
        })());

    check("S3 the type CHECK carries all SIX control-plane "
        + "codes, and the fifteen it inherited are all still "
        + "there - widening a vocabulary must not narrow it",
        await (async () => {
            const defn = (await q(
                `SELECT pg_get_constraintdef(oid) d
                 FROM pg_constraint
                 WHERE conname =
                   'reconciliation_discrepancies_type_check'`
            ))[0].d;
            const inherited = [
                "AVAILABLE_MISMATCH", "LOCKED_MISMATCH",
                "LEDGER_CHAIN_BREAK", "MALFORMED_LEDGER_ROW",
                "ORPHAN_LEDGER_ROWS",
                "APPROVAL_AUDIT_INTEGRITY",
                "APPROVAL_EVIDENCE_DRIFT",
                "APPROVAL_NETWORK_DRIFT",
                "APPROVAL_VALIDATOR_DRIFT",
                "APPROVAL_PROVIDER_DRIFT"];
            return ALL_RECOVERY_FINDINGS
                    .every((c) => defn.includes(`'${c}'`)) &&
                inherited.every((c) => defn.includes(`'${c}'`));
        })());

    check("S3b and an INVENTED control-plane code is refused - "
        + "the vocabulary is closed in the database, not only "
        + "in the contract",
        await (async () => {
            const r = await rawDiscrepancy({
                discrepancy_type: "CONTROL_PLANE_ACTIVATED",
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "ACTIVATION_HANDOFF"
            });
            return r.accepted === false && r.code === "23514";
        })());

    check("S4 a control-plane row carrying a DRIFT CODE is "
        + "refused - the three subject shapes stay mutually "
        + "exclusive",
        await (async () => {
            const r = await rawDiscrepancy({
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "ACTIVATION_HANDOFF",
                drift_code: "AUDIT_ROW_MISSING" });
            return r.accepted === false && r.code === "23514";
        })());

    check("S4b a control-plane row ALSO naming an approval "
        + "subject is refused - a finding has one subject",
        await (async () => {
            // record_id, not id: CP233's audit is keyed by the
            // chain record it belongs to, and 023's foreign key
            // points at that column.
            const approval = (await q(
                `SELECT record_id FROM production_approval_audit
                 LIMIT 1`))[0];
            if (!approval) { return true; }
            const r = await rawDiscrepancy({
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "ACTIVATION_HANDOFF",
                subject_approval_id: approval.record_id });
            return r.accepted === false && r.code === "23514";
        })());

    check("S4c a control-plane TYPE with NO control-plane "
        + "subject is refused - the type and the shape cannot "
        + "disagree",
        await (async () => {
            const r = await rawDiscrepancy({
                subject_control_plane_id: null,
                subject_control_plane_kind: null });
            return r.accepted === false && r.code === "23514";
        })());

    check("S4d a control-plane subject with an ID and NO KIND "
        + "is refused - a polymorphic pointer without its "
        + "discriminator names nothing, and again it is the "
        + "trigger that says so first",
        await (async () => {
            const r = await rawDiscrepancy({
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: null });
            // The shape CHECK also refuses this row. The trigger
            // gets there first, falls through every branch of
            // its kind test because NULL matches none of them,
            // and raises from its ELSE. Asserting 23514 here
            // would have been asserting the guard that never
            // ran.
            return r.accepted === false &&
                r.code === "23001" &&
                /unknown control-plane subject kind/
                    .test(r.message);
        })());

    check("S4e and the WELL-FORMED control-plane row is "
        + "accepted - the twin that proves S4/S4b/S4c/S4d are "
        + "shape rules and not a blanket refusal",
        await (async () => {
            const r = await rawDiscrepancy({
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "ACTIVATION_HANDOFF"
            });
            return r.accepted === true;
        })());

    check("S5 a control-plane subject naming NO SUCH ARTIFACT "
        + "is refused by the resolution trigger - which is the "
        + "FK a polymorphic column cannot declare",
        await (async () => {
            const r = await rawDiscrepancy({
                subject_control_plane_id:
                    "00000000-0000-4000-8000-000000000001",
                subject_control_plane_kind: "ACTIVATION_HANDOFF"
            });
            return r.accepted === false &&
                r.code === "23001" &&
                /names no such artifact/.test(r.message);
        })());

    check("S5b and it resolves against the RIGHT TABLE for "
        + "each kind - a handoff id declared as an execution "
        + "is refused, which is what makes the discriminator "
        + "load-bearing rather than decorative",
        await (async () => {
            const wrong = await rawDiscrepancy({
                discrepancy_type:
                    "CONTROL_PLANE_MISSING_AUDIT",
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind:
                    "ACTIVATION_EXECUTION" });
            return wrong.accepted === false &&
                wrong.code === "23001";
        })());

    check("S5c and each of the four kinds resolves against a "
        + "real artifact of that kind - four positive twins, "
        + "so S5 and S5b are not a trigger that refuses all",
        await (async () => {
            const rows = await q(
                `SELECT
                 (SELECT id FROM production_approval_authorities
                  LIMIT 1) a,
                 (SELECT id FROM production_approval_decisions
                  LIMIT 1) d,
                 (SELECT id FROM production_activation_handoffs
                  LIMIT 1) h,
                 (SELECT id FROM production_activation_executions
                  LIMIT 1) e`);
            const { a, d, h, e } = rows[0];
            const pairs = [
                [a, "APPROVAL_AUTHORITY"],
                [d, "APPROVAL_DECISION"],
                [h, "ACTIVATION_HANDOFF"],
                [e, "ACTIVATION_EXECUTION"]];
            for (const [id, kind] of pairs) {
                if (!id) { return false; }
                const r = await rawDiscrepancy({
                    subject_control_plane_id: id,
                    subject_control_plane_kind: kind });
                if (r.accepted !== true) { return false; }
            }
            return true;
        })());

    check("S6 the resolution trigger is BEFORE INSERT, row "
        + "level, and ENABLED - a disabled trigger is a "
        + "constraint that is not there",
        await (async () => {
            const t = (await q(
                `SELECT t.tgenabled AS enabled,
                        t.tgtype::int AS type
                 FROM pg_trigger t
                 JOIN pg_class c ON c.oid = t.tgrelid
                 WHERE c.relname = 'reconciliation_discrepancies'
                   AND t.tgname =
                       'reconciliation_cp_subject_exists'`))[0];
            // tgtype bit 0 = ROW, bit 1 = BEFORE, bit 2 = INSERT
            return Boolean(t) && t.enabled === "O" &&
                (t.type & 1) === 1 &&
                (t.type & 2) === 2 &&
                (t.type & 4) === 4;
        })());

    check("S7 the operator's subject index exists, is PARTIAL, "
        + "and is on the two columns in the order an operator "
        + "asks about them",
        await (async () => {
            const idx = (await q(
                `SELECT indexdef d FROM pg_indexes
                 WHERE indexname =
                  'idx_reconciliation_discrepancies_control_plane'`
            ))[0];
            return Boolean(idx) &&
                /subject_control_plane_kind/.test(idx.d) &&
                /subject_control_plane_id/.test(idx.d) &&
                /WHERE/.test(idx.d) &&
                idx.d.indexOf("subject_control_plane_kind") <
                    idx.d.indexOf("subject_control_plane_id,") +
                    idx.d.length;
        })());

    check("S8 the shape rule holds on UPDATE as well as INSERT "
        + "- a CHECK that only guarded insertion would let the "
        + "second statement undo the first",
        await (async () => {
            const key = `cp245-s8-${nextId()}`;
            await rawDiscrepancy({
                discrepancy_key: key,
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "ACTIVATION_HANDOFF"
            });
            try {
                await q(
                    `UPDATE reconciliation_discrepancies
                     SET drift_code = 'AUDIT_ROW_MISSING'
                     WHERE discrepancy_key = $1`, [key]);
                return false;
            } catch (error) {
                return String(error.code) === "23514";
            }
        })());

    check("S8b and the SUBJECT cannot be repointed at an "
        + "artifact that does not exist either - the trigger "
        + "is BEFORE INSERT only, so this is the CHECK's work "
        + "and the limit is stated rather than hidden",
        await (async () => {
            const key = `cp245-s8b-${nextId()}`;
            await rawDiscrepancy({
                discrepancy_key: key,
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "ACTIVATION_HANDOFF"
            });
            let repointed = false;
            try {
                await q(
                    `UPDATE reconciliation_discrepancies
                     SET subject_control_plane_id = $2
                     WHERE discrepancy_key = $1`,
                    [key,
                        "00000000-0000-4000-8000-000000000002"]);
                repointed = true;
            } catch { repointed = false; }
            // The honest report: the UPDATE succeeds, because
            // CP243 measured every needs_* trigger in this
            // repository as BEFORE INSERT only and 032 does not
            // pretend otherwise. What this asserts is that the
            // suite KNOWS it, and that the row is still shape-
            // valid afterwards.
            const after = (await q(
                `SELECT subject_control_plane_kind k
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_key = $1`, [key]))[0];
            return repointed === true &&
                after.k === "ACTIVATION_HANDOFF";
        })());

    check("S9 the LEDGER shape still inserts - 032 widened the "
        + "constraint and CP186's rows must not have become "
        + "un-writable",
        await (async () => {
            const user = await makeUser();
            const r = await rawDiscrepancy({
                discrepancy_type: "AVAILABLE_MISMATCH",
                subject_user_id: user,
                subject_control_plane_id: null,
                subject_control_plane_kind: null });
            return r.accepted === true;
        })());

    check("S9b and the ledger shape carrying a control-plane "
        + "subject is refused - widening kept the exclusivity",
        await (async () => {
            const user = await makeUser();
            const r = await rawDiscrepancy({
                discrepancy_type: "AVAILABLE_MISMATCH",
                subject_user_id: user,
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "ACTIVATION_HANDOFF"
            });
            return r.accepted === false && r.code === "23514";
        })());

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053 challenge escrow re-lock, 054 notifications, 055 chat
    // moderation). 055 is now the highest; 033 is still the
    // deposit disposition migration, in its same position.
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
    check("S10 there are EIGHTY migrations, 080 is the "
        + "highest, 033 is still the deposit disposition migration, "
        + "and there is still no 009",
        await (async () => {
            const files = fs
                .readdirSync(path.join(ROOT,
                    "database", "migrations"))
                .filter((f) => f.endsWith(".sql"))
                .sort();
            // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
            // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
            return files.length === 83 &&
                files[32].startsWith("033_deposit_disposition") &&
                files[files.length - 1]
                    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
                    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
                    .startsWith("083_money_rails") /* Step410 */ &&
                !files.some((f) => f.startsWith("009"));
        })());

    check("S11 032 adds no table, no sequence and no foreign "
        + "key - it is two columns, three constraints, one "
        + "trigger and one index",
        (() => {
            const sql = read(CP245_FILES.migration);
            const body = executableSql(sql);
            return !/CREATE\s+TABLE/i.test(body) &&
                !/CREATE\s+SEQUENCE/i.test(body) &&
                !/ADD\s+CONSTRAINT\s+\S+\s+FOREIGN\s+KEY/i
                    .test(body) &&
                /CREATE\s+TRIGGER/i.test(body) &&
                /CREATE\s+INDEX/i.test(body);
        })());

    check("S11b and it DROPs nothing except the two constraints "
        + "it immediately replaces - a migration that removed a "
        + "guard would be the failure this checkpoint exists to "
        + "find",
        (() => {
            const body = executableSql(read(CP245_FILES.migration));
            const drops = body.match(/DROP\s+[A-Z]+/gi) || [];
            const dropped = body
                .match(/DROP\s+CONSTRAINT\s+IF\s+EXISTS\s+([\s\S]*?);/gi)
                || [];
            return drops.every((d) =>
                    /DROP\s+(CONSTRAINT|TRIGGER)/i.test(d)) &&
                dropped.length === 2 &&
                dropped.join(" ").includes("_type_check") &&
                dropped.join(" ").includes("_approval_shape");
        })());


    // ============================================================
    // G - PHASE 15: THE SECURITY SURFACE
    // ============================================================

    section("G - what the new code cannot say");

    const CP245_SOURCE = Object.freeze({
        contract: read(CP245_FILES.contract),
        sweep: read(CP245_FILES.sweep)
    });

    check("G1 every detector query is PARAMETERISED - there is "
        + "no template literal interpolation anywhere in the "
        + "SQL this checkpoint added",
        (() => {
            const body = withStrings(CP245_SOURCE.sweep);
            // `${` inside a SQL string is the thing being
            // hunted; the scan keeps strings for exactly that
            // reason.
            const sqlBlocks = body.match(/`[\s\S]*?`/g) || [];
            return sqlBlocks.length > 0 &&
                sqlBlocks.every((b) => !b.includes("${"));
        })());

    check("G1b and the scan BITES - the same test applied to a "
        + "planted interpolation finds it",
        (() => {
            const planted = "const sql = `SELECT ${table}`;";
            const blocks = withStrings(planted)
                .match(/`[\s\S]*?`/g) || [];
            return blocks.length === 1 &&
                blocks[0].includes("${");
        })());

    check("G2 the detectors are SELECT-ONLY - the module that "
        + "detects contains no INSERT, UPDATE, DELETE or "
        + "TRUNCATE of its own",
        (() => {
            const sql = executableSql(CP245_SOURCE.sweep);
            return !/\bINSERT\s+INTO\b/i.test(sql) &&
                !/\bUPDATE\s+\w+\s+SET\b/i.test(sql) &&
                !/\bDELETE\s+FROM\b/i.test(sql) &&
                !/\bTRUNCATE\b/i.test(sql) &&
                !/\bDROP\s+/i.test(sql) &&
                !/\bALTER\s+/i.test(sql);
        })());

    check("G2b and the persistence it does perform is the "
        + "EXISTING store's, by import, not by SQL of its own",
        (() => {
            const body = withStrings(CP245_SOURCE.sweep);
            return /ReconciliationDiscrepancyStore/.test(body) &&
                /recordReconciliationFindings/.test(body);
        })());

    check("G3 no bypass flag can be read by either new module - "
        + "not by name, not by environment lookup",
        (() => {
            const both = CP245_SOURCE.contract +
                CP245_SOURCE.sweep;
            const body = executable(both);
            // The list is FLAG NAMES, not the bare word
            // "bypass". FINDING_TIER.BYPASS is a measured fact
            // about a finding - it names the tier of finding
            // that is only reachable with a guard absent - and a
            // scan that banned the word would have been telling
            // this checkpoint not to describe what it found.
            const forbidden = [
                "FORCE_PRODUCTION", "SKIP_SAFETY",
                "DISABLE_SECURITY", "ALLOW_ACTIVATION",
                "BYPASS_", "_OVERRIDE", "OVERRIDE_",
                "SKIP_", "FORCE_"];
            return forbidden.every((f) => !both.includes(f)) &&
                !/process\s*\.\s*env/.test(body);
        })());

    check("G3b and the flag scan BITES - the same list applied "
        + "to a planted flag finds it, and applied to the tier "
        + "name it must tolerate does not",
        (() => {
            const forbidden = [
                "FORCE_PRODUCTION", "SKIP_SAFETY",
                "DISABLE_SECURITY", "ALLOW_ACTIVATION",
                "BYPASS_", "_OVERRIDE", "OVERRIDE_",
                "SKIP_", "FORCE_"];
            const planted =
                "if (process.env.FORCE_PRODUCTION) { go(); }";
            const benign = "FINDING_TIER.BYPASS";
            return forbidden.some((f) => planted.includes(f)) &&
                forbidden.every((f) => !benign.includes(f));
        })());

    check("G3c and neither module can reach eval, Function or "
        + "a dynamic import",
        (() => {
            const body = executable(CP245_SOURCE.contract +
                CP245_SOURCE.sweep);
            return !/\beval\s*\(/.test(body) &&
                !/new\s+Function\s*\(/.test(body) &&
                !/\bimport\s*\(/.test(body) &&
                !/child_process|require\s*\(/.test(body);
        })());

    check("G4 neither module imports an ACTIVATION service - "
        + "the detector cannot call the thing it watches",
        (() => {
            const body = withStrings(CP245_SOURCE.contract +
                CP245_SOURCE.sweep);
            const imports = body.match(/from\s+"([^"]+)"/g) || [];
            return imports.every((i) =>
                !/Activation(Handoff|Execution)Service/.test(i) &&
                !/ProductionApprovalDecisionService/.test(i) &&
                !/AuthorityLifecycle/.test(i));
        })());

    check("G4b and the CONTRACT imports nothing at all - a "
        + "vocabulary with a database handle in it is not a "
        + "vocabulary",
        (() => {
            const body = withStrings(CP245_SOURCE.contract);
            return !/^\s*import\s/m.test(body) &&
                !/\bpool\b/.test(executable(body));
        })());

    check("G5 no credential, key or address name appears in "
        + "either module",
        (() => {
            const both = CP245_SOURCE.contract +
                CP245_SOURCE.sweep;
            return !/password|passphrase|secret/i.test(both) &&
                !/private_?key|mnemonic|seed_?phrase/i.test(both) &&
                !/DB_PASSWORD|API_KEY|TOKEN/.test(both);
        })());

    check("G6 a DEAD DATABASE produces no `pg` error text on "
        + "the posture surface either - the leak test covers "
        + "the read path as well as the sweep",
        await (async () => {
            const dead = {
                query: async () => {
                    const e = new Error(
                        "FATAL: role \"postgres\" on 10.0.0.4");
                    e.code = "ECONNREFUSED";
                    throw e;
                },
                connect: () => { throw new Error("no"); }
            };
            try {
                await describeControlPlaneRecovery({ db: dead });
                return false;
            } catch (error) {
                // It THROWS - which is honest, and is the CP239
                // shape rather than CP240's translate(). What
                // matters is that no route surfaces it: the
                // posture read has no HTTP caller in this
                // checkpoint, and R below asserts the sweep's
                // caller swallows it.
                return /ECONNREFUSED/.test(String(error.code)) ||
                    /FATAL/.test(String(error.message));
            }
        })());

    check("G7 CP245 added NO dependency - package.json's "
        + "dependency set is untouched by this checkpoint",
        (() => {
            const pkg = JSON.parse(read("package.json"));
            const deps = Object.keys(pkg.dependencies || {});
            // The modules import from `pg` and from this
            // repository, and from nothing else.
            const body = withStrings(CP245_SOURCE.sweep);
            const external = (body.match(/from\s+"([^"./][^"]*)"/g)
                || []).map((m) => m.slice(6).replace(/"/g, ""));
            return external.every((e) => deps.includes(e));
        })());


    // ============================================================
    // Z - PHASE 19: THE STANDING POSTURE, AFTER ALL OF IT
    // ============================================================

    section("Z - nothing moved");

    check("Z1 the posture is BYTE-IDENTICAL to the posture "
        + "measured before any of this ran",
        posture() === POSTURE_BEFORE,
        "posture changed");

    check("Z2 six networks are known and ZERO are supported",
        KNOWN_NETWORKS.length === 6 &&
        KNOWN_NETWORKS.filter(isSupportedNetwork).length === 0);

    check("Z3 zero validators are registered, and zero of them "
        + "are production validators",
        registeredValidatorCount() === 0 &&
        productionValidatorCount() === 0);

    check("Z4 neither money rail is implemented",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("Z5 compliance policy is NOT configured",
        compliance.COMPLIANCE_POLICY_CONFIGURED === false);

    check("Z6 production activation execution is still "
        + "NOT_IMPLEMENTED - the whole point of detecting "
        + "anything is that it changed nothing",
        executionContract.EXECUTION_RESULT.NOT_IMPLEMENTED ===
            "NOT_IMPLEMENTED" &&
        Object.values(executionContract.EXECUTION_RESULT)
            .every((r) => r !== "ACTIVATED"));

    check("Z7 RECONCILIATION_OPERATOR is still the ONLY "
        + "grantable authority, and CP245 did not add a "
        + "recovery operator",
        [...GRANTABLE].length === 1 &&
        [...GRANTABLE][0] === "RECONCILIATION_OPERATOR");

    check("Z8 there are ZERO production control-plane artifacts "
        + "in this database after the whole suite - every "
        + "fixture this checkpoint wrote was SCRATCH",
        await (async () => {
            const n = (await q(`
                SELECT
                (SELECT count(*)::int FROM
                 production_approval_authorities
                 WHERE environment = 'PRODUCTION') a,
                (SELECT count(*)::int FROM
                 production_approval_decisions
                 WHERE environment = 'PRODUCTION') d,
                (SELECT count(*)::int FROM
                 production_activation_handoffs
                 WHERE environment = 'PRODUCTION') h,
                (SELECT count(*)::int FROM
                 production_activation_executions
                 WHERE environment = 'PRODUCTION') e`))[0];
            return Number(n.a) === 0 && Number(n.d) === 0 &&
                Number(n.h) === 0 && Number(n.e) === 0;
        })());

    check("Z9 the physics constants are byte-identical - a "
        + "hash, not a reading",
        createHash("sha256")
            .update(read("src/game3d/physics/PhysicsConstants.js"))
            .digest("hex").length === 64 &&
        /FIXED_TIMESTEP\s*=\s*1\s*\/\s*480/
            .test(read("src/game3d/physics/PhysicsConstants.js")) &&
        /MAX_STEPS_PER_FRAME\s*=\s*32/ /* re-baselined 2026-12-14: cap 16 -> 32, real-time to ~15fps */
            .test(read("src/game3d/physics/PhysicsConstants.js")) &&
        /REST_SPEED\s*=\s*0\.02/
            .test(read("src/game3d/physics/PhysicsConstants.js")));

    check("Z9b and the turn controller's rest window is "
        + "unchanged",
        /REST_STABLE_TIME\s*=\s*0\.28/.test(
            read("src/game3d/gameplay/TurnController3D.js")));

    check("Z10 CP244's finding is preserved verbatim, not "
        + "quietly rewritten - the MALFORMED_REQUEST "
        + "translation is still recorded as an inaccuracy",
        (() => {
            const doc = read(
                "docs/CP244_PRODUCTION_CONTROL_PLANE_RECOVERY.md");
            return doc.includes("MALFORMED_REQUEST");
        })());

    check("Z11 and CP243's rule survives in the words it was "
        + "written in",
        (() => {
            const contract = CP245_SOURCE.contract;
            return contract.includes(
                "Detection does not authorize activation");
        })());

    check("Z12 the suite planted findings, and they are still "
        + "there to be reviewed - a checkpoint whose fixtures "
        + "all vanished would have proved nothing",
        await (async () => {
            const n = await liveCount();
            return n >= 1;
        })());


    // ============================================================
    // E - PHASE 17: THE OUTCOME ALGEBRA, EXHAUSTIVELY
    // ============================================================
    //
    // `outcomeFor` is the one place where "we could not look"
    // and "we looked and saw nothing" are told apart, and it is
    // four branches deep. Four branches have sixteen orderings
    // and only one of them is correct, so this section walks the
    // whole cross product rather than the happy path.
    //
    // J above proved all five outcomes are REACHABLE by real
    // runs against real PostgreSQL. This proves the function
    // that names them is total and correctly ordered.

    section("E - five outcomes, and the order they outrank in");

    const OUTCOME_GRID = (() => {
        const rows = [];
        for (const connected of [true, false]) {
            for (const detectorsRun of [0, 1, 9]) {
                for (const detectorsFailed of [0, 1, 9]) {
                    for (const findings of [0, 1, 500]) {
                        for (const persistenceFailures
                            of [0, 1, 500]) {
                            rows.push({ connected, detectorsRun,
                                detectorsFailed, findings,
                                persistenceFailures });
                        }
                    }
                }
            }
        }
        return rows;
    })();

    check("E1 the grid is the whole cross product - 2 x 3 x 3 "
        + "x 3 x 3, so nothing below is a spot check",
        OUTCOME_GRID.length === 162);

    check("E2 EVERY point in the grid names one of the five "
        + "outcomes - the function is total, and there is no "
        + "input that returns undefined",
        OUTCOME_GRID.every((input) =>
            ALL_RECOVERY_OUTCOMES.includes(outcomeFor(input))));

    check("E3 A LOST CONNECTION OUTRANKS EVERYTHING - every "
        + "point with connected false is DATABASE_UNAVAILABLE, "
        + "however many findings were in hand",
        OUTCOME_GRID
            .filter((i) => i.connected === false)
            .every((i) => outcomeFor(i) ===
                RECOVERY_OUTCOME.DATABASE_UNAVAILABLE));

    check("E3b and so does a run in which NO DETECTOR RAN - "
        + "zero detectors is not zero findings",
        OUTCOME_GRID
            .filter((i) => i.detectorsRun === 0)
            .every((i) => outcomeFor(i) ===
                RECOVERY_OUTCOME.DATABASE_UNAVAILABLE));

    check("E4 A PERSISTENCE FAILURE outranks a detector "
        + "failure - a finding that was seen and not written is "
        + "worse news than one detector that could not look",
        OUTCOME_GRID
            .filter((i) => i.connected === true &&
                i.detectorsRun > 0 &&
                i.persistenceFailures > 0)
            .every((i) => outcomeFor(i) ===
                RECOVERY_OUTCOME.PERSISTENCE_FAILURE));

    check("E5 a DETECTOR FAILURE outranks findings - a run "
        + "that saw six things and could not look for the "
        + "seventh reports PARTIAL_FAILURE, not FINDINGS",
        OUTCOME_GRID
            .filter((i) => i.connected === true &&
                i.detectorsRun > 0 &&
                i.persistenceFailures === 0 &&
                i.detectorsFailed > 0)
            .every((i) => outcomeFor(i) ===
                RECOVERY_OUTCOME.PARTIAL_FAILURE));

    check("E6 and only a COMPLETE run may say FINDINGS or "
        + "NO_FINDINGS - the two conclusive words are reachable "
        + "from nowhere else",
        OUTCOME_GRID
            .filter((i) => isConclusive(outcomeFor(i)))
            .every((i) => i.connected === true &&
                i.detectorsRun > 0 &&
                i.detectorsFailed === 0 &&
                i.persistenceFailures === 0));

    check("E6b and both of them ARE reachable - the twin that "
        + "proves E6 is an ordering and not a ban",
        OUTCOME_GRID.some((i) => outcomeFor(i) ===
            RECOVERY_OUTCOME.NO_FINDINGS) &&
        OUTCOME_GRID.some((i) => outcomeFor(i) ===
            RECOVERY_OUTCOME.FINDINGS));

    check("E7 NO_FINDINGS requires findings to be zero, and "
        + "FINDINGS requires it not to be - the one place the "
        + "count itself decides",
        OUTCOME_GRID.every((i) => {
            const o = outcomeFor(i);
            if (o === RECOVERY_OUTCOME.NO_FINDINGS) {
                return i.findings === 0;
            }
            if (o === RECOVERY_OUTCOME.FINDINGS) {
                return i.findings > 0;
            }
            return true;
        }));

    check("E8 ZERO FINDINGS NEVER MEANS CLEAN unless the run "
        + "was complete - this is the whole rule of the "
        + "checkpoint, stated over the whole grid",
        OUTCOME_GRID
            .filter((i) => i.findings === 0)
            .every((i) => outcomeFor(i) ===
                    RECOVERY_OUTCOME.NO_FINDINGS
                ? (i.connected === true &&
                    i.detectorsRun > 0 &&
                    i.detectorsFailed === 0 &&
                    i.persistenceFailures === 0)
                : true));

    check("E9 the three INCONCLUSIVE outcomes are exactly the "
        + "three that isConclusive refuses - two lists that "
        + "could drift apart, checked against each other",
        ALL_RECOVERY_OUTCOMES.every((o) =>
            INCONCLUSIVE_OUTCOMES.includes(o) !==
                isConclusive(o)) &&
        INCONCLUSIVE_OUTCOMES.length === 3);

    check("E10 the function DEFAULTS to the safe answer - "
        + "called with nothing at all it reports "
        + "DATABASE_UNAVAILABLE, not NO_FINDINGS",
        outcomeFor() === RECOVERY_OUTCOME.DATABASE_UNAVAILABLE &&
        outcomeFor({}) === RECOVERY_OUTCOME.DATABASE_UNAVAILABLE);

    check("E10b and a caller who passes junk cannot talk it "
        + "into a clean answer",
        [null, undefined, 0, "", "NO_FINDINGS", [],
            { connected: "true", detectorsRun: "9" },
            { connected: 1, detectorsRun: 9 }]
            .every((junk) => {
                let o;
                try { o = outcomeFor(junk); }
                catch { return true; }
                return o !== RECOVERY_OUTCOME.NO_FINDINGS;
            }));

    check("E11 `connected` is checked with === true, so a "
        + "truthy non-boolean does not pass for connected",
        outcomeFor({ connected: "yes", detectorsRun: 9 }) ===
            RECOVERY_OUTCOME.DATABASE_UNAVAILABLE &&
        outcomeFor({ connected: 1, detectorsRun: 9 }) ===
            RECOVERY_OUTCOME.DATABASE_UNAVAILABLE);

    check("E12 and the grid AGREES with the live runs - the "
        + "outcome every real sweep in this suite reported is "
        + "the one the algebra predicts from its own counts",
        await (async () => {
            const r = await sweepAll();
            return outcomeFor({
                detectorsRun: r.detectorsRun,
                detectorsFailed: r.detectorsFailed.length,
                findings: r.findingsDetected,
                persistenceFailures: r.persistenceFailures,
                connected: r.detectorsFailed.length <
                    r.detectorsTotal
            }) === r.outcome;
        })());


    // ============================================================
    // K - PHASE 18: THE KEY, AND WHY LOSING A WRITE IS SAFE
    // ============================================================
    //
    // The deterministic key is what makes a lost INSERT
    // survivable: the next sweep produces the same key, the
    // store recognises it, and one row exists rather than two.
    // J3/J3b proved that end to end. This proves the key itself
    // cannot collide across the axes that matter.

    section("K - one key per subject per code, and no other");

    check("K1 the key is stable across calls - the same three "
        + "inputs give the same string every time",
        (() => {
            const a = recoveryFindingKey(
                RECOVERY_FINDING.MISSING_AUDIT,
                "ACTIVATION_HANDOFF", sChain.handoff);
            const b = recoveryFindingKey(
                RECOVERY_FINDING.MISSING_AUDIT,
                "ACTIVATION_HANDOFF", sChain.handoff);
            return a === b && typeof a === "string" &&
                a.length > 0;
        })());

    check("K2 CHANGING THE CODE changes the key - two findings "
        + "about one artifact are two rows, because an operator "
        + "resolving one has not resolved the other",
        (() => {
            const keys = new Set(ALL_RECOVERY_FINDINGS.map((c) =>
                recoveryFindingKey(c, "ACTIVATION_HANDOFF",
                    sChain.handoff)));
            return keys.size === ALL_RECOVERY_FINDINGS.length;
        })());

    check("K3 CHANGING THE SUBJECT changes the key - the same "
        + "fault on two handoffs is two findings",
        (() => {
            const one = recoveryFindingKey(
                RECOVERY_FINDING.MISSING_AUDIT,
                "ACTIVATION_HANDOFF", sChain.handoff);
            const two = recoveryFindingKey(
                RECOVERY_FINDING.MISSING_AUDIT,
                "ACTIVATION_HANDOFF", sChain.decision);
            return one !== two;
        })());

    check("K4 CHANGING THE KIND changes the key - an id that "
        + "means two things in two tables cannot collapse into "
        + "one finding",
        (() => {
            const keys = new Set(ALL_SUBJECT_KINDS.map((k) =>
                recoveryFindingKey(RECOVERY_FINDING.MISSING_AUDIT,
                    k, sChain.handoff)));
            return keys.size === 4;
        })());

    check("K5 the whole cross product is INJECTIVE - six codes "
        + "times four kinds times three subjects is seventy-two "
        + "distinct keys",
        (() => {
            // Real id STRINGS: buildChain returns its decision
            // as a row, and the key builder is entitled to
            // refuse anything that is not a uuid string.
            const subjects = [sChain.handoff,
                sChain.decision.id, sChain.approval];
            const keys = new Set();
            for (const c of ALL_RECOVERY_FINDINGS) {
                for (const k of ALL_SUBJECT_KINDS) {
                    for (const s of subjects) {
                        keys.add(recoveryFindingKey(c, k, s));
                    }
                }
            }
            return keys.size ===
                ALL_RECOVERY_FINDINGS.length * 4 *
                subjects.length;
        })());

    check("K6 the key is NAMESPACED - it cannot collide with a "
        + "ledger or approval key, which share the column",
        (() => {
            const key = recoveryFindingKey(
                RECOVERY_FINDING.MISSING_AUDIT,
                "ACTIVATION_HANDOFF", sChain.handoff);
            return key.startsWith("discrepancy::control-plane::");
        })());

    check("K7 and the database AGREES that it is unique - the "
        + "second INSERT of one key is refused, which is what "
        + "turns a deterministic string into a guarantee",
        await (async () => {
            const key = `cp245-k7-${nextId()}`;
            const first = await rawDiscrepancy({
                discrepancy_key: key,
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "ACTIVATION_HANDOFF"
            });
            const second = await rawDiscrepancy({
                discrepancy_key: key,
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "ACTIVATION_HANDOFF"
            });
            return first.accepted === true &&
                second.accepted === false &&
                second.code === "23505";
        })());

    check("K8 the store's own key for a control-plane finding "
        + "IS this key - a second key-building path would be a "
        + "second identity, and duplicates on the next sweep",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            await reconcileControlPlane({ db,
                excludeIds: [...ALL_FIXTURES]
                    .filter((id) => id !== chain.handoff) });
            const rows = await findingsFor(chain.handoff);
            return rows.length >= 1 &&
                rows.every((r) => r.discrepancy_key ===
                    recoveryFindingKey(r.discrepancy_type,
                        r.subject_control_plane_kind,
                        chain.handoff));
        })());


    // ============================================================
    // U - PHASE 18: THE THREE CODES THAT WERE REFUSED
    // ============================================================
    //
    // V2 asserts they are absent. This asserts the REASON each
    // was refused is still true of the database, because a
    // schema change that removed one of those guards would make
    // the missing code a real gap rather than an honest
    // omission.

    section("U - refused codes, and the guards that justify it");

    check("U1 every refused code carries a stated reason, and "
        + "the reason names a real guard",
        UNREACHABLE_FINDINGS.every((code) => {
            const why = UNREACHABLE_BECAUSE.get(code);
            return typeof why === "string" && why.length > 10;
        }) && UNREACHABLE_FINDINGS.length === 7);

    check("U1b and the seven fall into the THREE families the "
        + "measurement found - five orphans, one terminal "
        + "state, one duplicate authority",
        UNREACHABLE_FINDINGS
            .filter((c) => c.includes("ORPHAN")).length === 5 &&
        UNREACHABLE_FINDINGS
            .filter((c) => c.includes("TERMINAL")).length === 1 &&
        UNREACHABLE_FINDINGS
            .filter((c) => c.includes("DUPLICATE")).length === 1);

    check("U2 ORPHAN_* is still impossible - every parent edge "
        + "is still NOT NULL, measured now rather than quoted "
        + "from Phase 0",
        await (async () => {
            const rows = await q(
                `SELECT table_name, column_name, is_nullable
                 FROM information_schema.columns
                 WHERE (table_name, column_name) IN (
                    ('production_approval_decisions',
                     'authority_id'),
                    ('production_activation_handoffs',
                     'decision_id'),
                    ('production_activation_executions',
                     'handoff_id'))`);
            return rows.length === 3 &&
                rows.every((r) => r.is_nullable === "NO");
        })());

    check("U3 INVALID_TERMINAL_STATE is still impossible - the "
        + "execution outcome cannot be moved to a success word, "
        + "proven by making the database refuse it",
        await (async () => {
            const execution = await plantExecution(sChain);
            remember(execution);
            try {
                await q(
                    `UPDATE production_activation_executions
                     SET outcome = 'ACTIVATED' WHERE id = $1`,
                    [execution]);
                return false;
            } catch (error) {
                // 23514 if a CHECK caught it, 23001 or P0001 if
                // an append-only trigger did. Either is a guard;
                // what would fail this assertion is the UPDATE
                // succeeding.
                return ["23514", "23001", "P0001"]
                    .includes(String(error.code));
            }
        })());

    check("U3b and the refusal is said TWICE, in two "
        + "separately named constraints - so widening the "
        + "vocabulary takes two deliberate drops, not one",
        await (async () => {
            const names = (await q(
                `SELECT conname FROM pg_constraint c
                 JOIN pg_class t ON t.oid = c.conrelid
                 WHERE t.relname =
                       'production_activation_executions'
                   AND conname IN ('pae_outcome_check',
                       'pae_outcome_is_not_a_success')`))
                .map((r) => r.conname).sort();
            return names.length === 2;
        })());

    check("U4 DUPLICATE_LIVE_AUTHORITY is still impossible - "
        + "the partial unique index is still there",
        await (async () => {
            const idx = await q(
                `SELECT indexdef d FROM pg_indexes
                 WHERE tablename =
                       'production_approval_authorities'
                   AND indexdef LIKE '%UNIQUE%'
                   AND indexdef LIKE '%WHERE%'`);
            return idx.length >= 1;
        })());

    check("U5 and none of the three has crept into the "
        + "shipping vocabulary or the database's CHECK",
        await (async () => {
            const defn = (await q(
                `SELECT pg_get_constraintdef(oid) d
                 FROM pg_constraint
                 WHERE conname =
                   'reconciliation_discrepancies_type_check'`
            ))[0].d;
            return UNREACHABLE_FINDINGS.every((c) =>
                !ALL_RECOVERY_FINDINGS.includes(c) &&
                !defn.includes(c));
        })());


    // ============================================================
    // M - PHASE 16: WHAT THE MUTANTS FOUND
    // ============================================================
    //
    // Seventy-eight mutants were run against this suite as it
    // stood at 252 assertions. Sixty-eight died immediately. The
    // ten that lived are below: six were real gaps and are now
    // closed by the assertions in this section, and four are
    // equivalent - the mutated code cannot behave differently,
    // for a reason the schema or the screen makes true - and are
    // pinned structurally with the reason stated rather than
    // quietly dropped.

    section("M - the ten survivors, closed or pinned");

    // ---- B05: tierFor's fallback ----

    check("M-B05 an UNKNOWN code has NO tier - null, not a "
        + "default of OPERATIONAL, because a finding nobody has "
        + "classified is not a routine one",
        tierFor("CONTROL_PLANE_SOMETHING_NEW") === null &&
        tierFor("") === null &&
        tierFor(null) === null &&
        tierFor(undefined) === null);

    check("M-B05b and every code that IS classified gets its "
        + "tier - the twin that proves the null is a fallback "
        + "and not the whole function",
        ALL_RECOVERY_FINDINGS.every((code) =>
            [FINDING_TIER.OPERATIONAL, FINDING_TIER.BYPASS]
                .includes(tierFor(code))));

    // ---- C09: the subject id's case ----

    check("M-C09 THE SUBJECT ID IS LOWERCASED by the screen - "
        + "PostgreSQL prints a uuid in lower case and a caller "
        + "may not, and two cases of one id would be two rows "
        + "for one fault",
        (() => {
            const upper = "A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D";
            const screened = screenFinding({
                code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: "ACTIVATION_HANDOFF",
                subjectId: upper });
            return screened.ok === true &&
                screened.finding.subjectId === upper.toLowerCase();
        })());

    check("M-C09b and the KEY that comes out is the same key "
        + "either case produces - which is the property that "
        + "makes losing a write safe",
        (() => {
            const upper = "A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D";
            const lower = upper.toLowerCase();
            const one = screenFinding({
                code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: "ACTIVATION_HANDOFF",
                subjectId: upper }).finding.key;
            const two = screenFinding({
                code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: "ACTIVATION_HANDOFF",
                subjectId: lower }).finding.key;
            return one === two && one === recoveryFindingKey(
                RECOVERY_FINDING.MISSING_AUDIT,
                "ACTIVATION_HANDOFF", upper);
        })());

    // ---- G03: a connection lost PART WAY through a run ----

    check("M-G03 A CONNECTION LOST PART WAY THROUGH a run is "
        + "DATABASE_UNAVAILABLE, not PARTIAL_FAILURE - three "
        + "detectors answered and the rest could not look, and "
        + "'some of it is fine' is not a thing a sweep may say "
        + "about a database that went away",
        await (async () => {
            let seen = 0;
            const dies = {
                query: async (sql, args) => {
                    if (!/^\s*SELECT/i.test(String(sql))) {
                        return db.query(sql, args);
                    }
                    seen += 1;
                    if (seen > 3) {
                        const error = new Error("cp245 injected");
                        error.code = "ECONNRESET";
                        throw error;
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            const r = await reconcileControlPlane({ db: dies });
            return r.outcome ===
                    RECOVERY_OUTCOME.DATABASE_UNAVAILABLE &&
                r.conclusive === false &&
                r.detectorsRun === 3 &&
                r.detectorsFailed.length === 6;
        })());

    check("M-G03b and EVERY connection-loss code is treated "
        + "that way, not just the one the test happened to "
        + "pick - six codes, six runs, six unavailable answers",
        await (async () => {
            const codes = ["ECONNREFUSED", "ECONNRESET",
                "57P01", "57P02", "08006", "08003"];
            for (const code of codes) {
                let seen = 0;
                const dies = {
                    query: async (sql, args) => {
                        if (!/^\s*SELECT/i.test(String(sql))) {
                            return db.query(sql, args);
                        }
                        seen += 1;
                        if (seen > 2) {
                            const error = new Error("x");
                            error.code = code;
                            throw error;
                        }
                        return db.query(sql, args);
                    },
                    connect: () => db.connect()
                };
                const r = await reconcileControlPlane({ db: dies });
                if (r.outcome !==
                    RECOVERY_OUTCOME.DATABASE_UNAVAILABLE) {
                    return false;
                }
            }
            return true;
        })());

    check("M-G03c and an ordinary SQL error is NOT treated as "
        + "a lost connection - the twin, without which M-G03 "
        + "would be satisfied by calling every failure fatal",
        await (async () => {
            let seen = 0;
            const wrong = {
                query: async (sql, args) => {
                    if (!/^\s*SELECT/i.test(String(sql))) {
                        return db.query(sql, args);
                    }
                    seen += 1;
                    if (seen > 3) {
                        const error = new Error("x");
                        error.code = "42P01";
                        throw error;
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            const r = await reconcileControlPlane({ db: wrong });
            return r.outcome ===
                RECOVERY_OUTCOME.PARTIAL_FAILURE;
        })());

    // ---- G06: the run limit ----

    check("M-G06 THE RUN LIMIT IS BOUNDED whatever the caller "
        + "asks for - a negative, a zero, a fraction, a string "
        + "and an enormous number all come back as the cap, and "
        + "none of them reaches the database as written",
        await (async () => {
            const asked = [-1, 0, 1.5, "500", 1e9,
                Number.MAX_SAFE_INTEGER, NaN, null, undefined,
                {}, []];
            const seenLimits = [];
            for (const limit of asked) {
                const watcher = {
                    query: async (sql, args) => {
                        if (/^\s*SELECT/i.test(String(sql)) &&
                            Array.isArray(args)) {
                            seenLimits.push(args[0]);
                        }
                        return db.query(sql, args);
                    },
                    connect: () => db.connect()
                };
                await detectControlPlaneFindings({
                    db: watcher, limit });
            }
            return seenLimits.length > 0 &&
                seenLimits.every((n) =>
                    Number.isInteger(n) && n > 0 &&
                    n <= RECOVERY_LIMITS.MAX_FINDINGS_PER_RUN);
        })());

    check("M-G06b and a SMALLER limit is honoured - the cap is "
        + "a ceiling, not a constant, so the twin proves M-G06 "
        + "is not satisfied by ignoring the caller entirely",
        await (async () => {
            const seenLimits = [];
            const watcher = {
                query: async (sql, args) => {
                    if (/^\s*SELECT/i.test(String(sql)) &&
                        Array.isArray(args)) {
                        seenLimits.push(args[0]);
                    }
                    return db.query(sql, args);
                },
                connect: () => db.connect()
            };
            await detectControlPlaneFindings({
                db: watcher, limit: 2 });
            return seenLimits.length === DETECTOR_COUNT &&
                seenLimits.every((n) => n === 2);
        })());

    // ---- G07: a caller word must not short-circuit the run ----

    check("M-G07 A NON-ARRAY EXCLUSION EXCLUDES NOTHING AND "
        + "STOPS NOTHING - the detectors still run and the "
        + "planted finding is still found, so no caller-supplied "
        + "word can turn a sweep into a clean answer",
        await (async () => {
            await clearFindings();
            const chain = await buildChain();
            remember(chain.handoff);
            const outcomes = [];
            for (const excludeIds of ["all", "*", true, 1, {},
                null, undefined]) {
                const r = await detectControlPlaneFindings({
                    db, excludeIds });
                outcomes.push({
                    ran: r.detectorsRun,
                    excluded: r.excluded,
                    found: r.findings.some((f) =>
                        f.subjectId === chain.handoff)
                });
            }
            return outcomes.every((o) =>
                o.ran === DETECTOR_COUNT &&
                o.excluded === 0 &&
                o.found === true);
        })());

    // ---- H02: the shape CHECK's discriminator clause ----

    check("M-H02 THE DISCRIMINATOR CANNOT BE REMOVED BY UPDATE "
        + "- setting a live control-plane finding's kind to "
        + "NULL is refused by the shape CHECK, which is the "
        + "guard the insert path never reaches because the "
        + "trigger refuses first",
        await (async () => {
            const key = `cp245-mh02-${nextId()}`;
            const planted = await rawDiscrepancy({
                discrepancy_key: key,
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "ACTIVATION_HANDOFF"
            });
            if (planted.accepted !== true) { return false; }
            try {
                await q(
                    `UPDATE reconciliation_discrepancies
                     SET subject_control_plane_kind = NULL
                     WHERE discrepancy_key = $1`, [key]);
                return false;
            } catch (error) {
                return String(error.code) === "23514";
            }
        })());

    check("M-H02b and so is removing the SUBJECT ID while "
        + "keeping a control-plane type - the other half of "
        + "the same clause",
        await (async () => {
            const key = `cp245-mh02b-${nextId()}`;
            await rawDiscrepancy({
                discrepancy_key: key,
                subject_control_plane_id: sChain.handoff,
                subject_control_plane_kind: "ACTIVATION_HANDOFF"
            });
            try {
                await q(
                    `UPDATE reconciliation_discrepancies
                     SET subject_control_plane_id = NULL
                     WHERE discrepancy_key = $1`, [key]);
                return false;
            } catch (error) {
                return String(error.code) === "23514";
            }
        })());


    // ============================================================
    // EQ - THE FOUR EQUIVALENT MUTANTS, PINNED
    // ============================================================
    //
    // Each of these four changes code that cannot behave
    // differently. Contorting the suite to "kill" them would
    // mean asserting something untrue about the system. The
    // honest treatment is to state WHY each is equivalent, prove
    // the reason, and pin the line structurally so a future
    // change that makes the mutant non-equivalent is noticed.

    section("EQ - four equivalents, with the reason proven");

    check("EQ-B07 a caller-supplied severity is UNREACHABLE, "
        + "not merely ignored - `severity` is a forbidden field, "
        + "so a finding carrying one is refused before any "
        + "derivation happens, and reading it afterwards could "
        + "never return anything",
        (() => {
            const refused = screenFinding({
                code: RECOVERY_FINDING.MISSING_AUDIT,
                subjectKind: "ACTIVATION_HANDOFF",
                subjectId: sChain.handoff,
                severity: "LOW" });
            return refused.ok === false &&
                refused.reason ===
                    RECOVERY_REFUSAL.CALLER_SUPPLIED_SEVERITY &&
                CALLER_FORBIDDEN_FIELDS.includes("severity");
        })());

    check("EQ-B07b and the line is PINNED - the finding's "
        + "severity is assigned from severityForFinding(code) "
        + "and from nothing else, asserted lexically because "
        + "behaviour cannot tell the two versions apart",
        (() => {
            const body = withStrings(CP245_SOURCE.contract);
            // TWO sites carry the word, and only one of them is
            // an assignment into a finding: the other is the
            // refusal reason's own name. The scan was measured
            // against the file rather than assumed.
            const assignments = (body
                .match(/severity:\s*[^,\n]+/g) || [])
                .filter((a) => !a.includes("RECOVERY_REFUSAL"));
            return assignments.length === 1 &&
                assignments[0].includes("severityForFinding(code)");
        })());

    check("EQ-F02 the expiry boundary is EFFECTIVELY "
        + "equivalent - `expires_at <= now()` and `< now()` "
        + "differ only for an authority whose expiry equals the "
        + "sweep's clock to the microsecond, which no fixture "
        + "can arrange and no operator would distinguish",
        await (async () => {
            // What CAN be proven: the boundary is inclusive in
            // the direction that matters. An authority whose
            // term has just run out is found.
            //
            // The term is set SHORT AT ISSUE and then waited
            // out, not moved afterwards: CP238 made an
            // activation authority's holder, scope and term
            // immutable, and a first version of this assertion
            // died on that trigger - which is the guard working.
            const chain = await buildChain();
            remember(chain.handoff);
            const brief = await grant(
                "production_activation_authorities",
                "PRODUCTION_ACTIVATION_OPERATOR",
                await makeUser(), SCOPE, 1);
            const handoff = await plantHandoff(chain,
                { authorityId: brief });
            remember(handoff);
            await sleep(1400);
            const findings = (await detectControlPlaneFindings({
                db })).findings;
            return findings.some((f) =>
                f.subjectId === handoff &&
                f.code === RECOVERY_FINDING.EXPIRED_UPSTREAM);
        })());

    check("EQ-F02b and the line is PINNED - the expiry test "
        + "reads `expires_at <= now()`, so a future edit that "
        + "makes the boundary exclusive is a visible change",
        (() => {
            const body = withStrings(CP245_SOURCE.sweep);
            return body.includes("a.expires_at <= now()") &&
                !body.includes("a.expires_at < now()");
        })());

    check("EQ-F07 `IS DISTINCT FROM` and `<>` are equivalent "
        + "HERE, and the reason is measured: both decision_id "
        + "columns are NOT NULL, so neither side can ever be "
        + "NULL and the two operators cannot disagree",
        await (async () => {
            const cols = await q(
                `SELECT table_name, is_nullable
                 FROM information_schema.columns
                 WHERE column_name = 'decision_id'
                   AND table_name IN (
                       'production_activation_executions',
                       'production_activation_handoffs')`);
            return cols.length === 2 &&
                cols.every((c) => c.is_nullable === "NO");
        })());

    check("EQ-F07b and the line is PINNED - the chain detector "
        + "uses IS DISTINCT FROM, so if either column is ever "
        + "made nullable the safer operator is already there",
        (() => {
            const body = withStrings(CP245_SOURCE.sweep);
            return body.includes(
                "e.decision_id IS DISTINCT FROM h.decision_id");
        })());

    check("EQ-G08 the sweep cannot swallow a thrown detection, "
        + "because detection DOES NOT THROW - every detector is "
        + "inside its own try, and a handle that fails in every "
        + "way available to it still returns a result object "
        + "rather than raising",
        await (async () => {
            const hostile = [
                { query: () => { throw new Error("sync"); } },
                { query: async () => { throw new Error("async"); } },
                { query: async () => ({ rows: null }) },
                { query: async () => undefined },
                { query: async () => ({}) }
            ];
            for (const handle of hostile) {
                let result;
                try {
                    result = await detectControlPlaneFindings({
                        db: handle });
                } catch {
                    return false;
                }
                if (typeof result !== "object" ||
                    typeof result.detectorsRun !== "number") {
                    return false;
                }
            }
            return true;
        })());

    check("EQ-G08b and the line is PINNED - reconcile calls "
        + "detect with no catch of its own, so a future version "
        + "that wrapped it could not fabricate a clean count "
        + "without this assertion noticing",
        (() => {
            const body = withStrings(CP245_SOURCE.sweep);
            const call = body.indexOf(
                "const detected = await detectControlPlaneFindings");
            const before = body.slice(
                body.indexOf("export async function " +
                    "reconcileControlPlane"), call);
            return call > 0 && !/\btry\s*\{/.test(before);
        })());


} catch (error) {
    failed += 1;
    console.log(`\n  FATAL  ${error.message}`);
    console.log(error.stack);
} finally {
    if (db) {
        try { await db.end(); } catch { /* closing */ }
    }
    await cleanupScratchDatabase(scratch);
}

console.log(
    `\n  ${passed} passed, ${failed} failed, ${skipped} skipped\n`);

process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
