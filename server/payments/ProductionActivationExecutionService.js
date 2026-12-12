// ============================================================
// THE PRODUCTION ACTIVATION EXECUTION SERVICE - CP242
// ============================================================
//
// The end of the boundary. It is reached, and it stops.
//
// ---- THE THREE FUNCTIONS ----
//
//   requestExecution    screens a request and loads the exact
//                       ELIGIBLE handoff it names. Reads only.
//   performActivation   the authorized attempt: re-verify the
//                       world, record an immutable attempt, and
//                       REFUSE. There is no success branch.
//   loadExecutions      the history. A list, never a verdict.
//
// ---- TWO FUNCTIONS CALLED `performActivation` ----
//
// CP241's is a ZERO-ARGUMENT terminal refusal: the answer to
// "can anyone just call activate?". It does no work at all.
//
// This one is the AUTHORIZED PATH: it requires an executor
// authority nobody holds, loads a handoff, re-runs CP232, CP234
// and CP235, and records what it found. And then it refuses,
// with the same code, for the same reason - because
// `ACTIVATION_IMPLEMENTATION` is imported from CP241's contract
// rather than redeclared, so there is exactly one definition of
// "there is nothing to run".
//
// ---- IT MUTATES NOTHING ----
//
// Phase 0 called every candidate mutator and snapshotted the
// world around it. Three functions in the platform can change
// production posture and all three live in NetworkRegistry;
// everything else throws when written. This file imports none of
// the three, calls none of them, and issues no statement against
// anything but CP242's own two tables.
//
// ---- IT MOUNTS NO ROUTE ----
//
// Nothing in server/routes imports this.

import pool from "../config/database.js";

import {
    EXECUTION_CAPABILITY,
    EXECUTION_REFUSAL,
    EXECUTION_REASON,
    EXECUTION_RESULT,
    EXECUTION_EVENT,
    ACTIVATION_IMPLEMENTATION,
    screenExecutionRequest,
    screenHandoffReference,
    screenCorrelationId,
    handoffIsEligible,
    scopeFromHandoff,
    paperworkFromHandoff,
    executorIsSeparate,
    executorHoldsAuthority,
    isExecutorAuthorityRow,
    evaluateExecution,
    readOnlyExecution,
    describeExecutionPosture
} from "./ProductionActivationExecutionContract.js";

import {
    readWorld
} from "./ProductionActivationService.js";

import {
    decisionIdentityOf
} from "./ProductionActivationContract.js";

import {
} from "./NetworkRegistry.js";

import {
    DEPOSIT_RAIL_IMPLEMENTED
} from "../config/deposits.js";

import {
    WITHDRAWAL_SEND_IMPLEMENTED
} from "../config/payments.js";


const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


const EXECUTION_COLUMNS = `
    id, handoff_id, decision_id, executor_authority_id,
    executed_by, outcome, refusal_reason, environment,
    direction, network, provider, decision_identity,
    evidence_identity, current_evidence_identity, attempted_at,
    correlation_id
`;


// ============================================================
// PHASE 3 - THE READ
// ============================================================

/**
 * Screens the request and loads the EXACT handoff it names.
 * Reads only - no transaction, no write.
 *
 * The request carries a handoff id and a correlation id and
 * nothing else. Everything an execution will store is taken
 * from the row this returns.
 */
export async function requestExecution(executorId, {
    request = null,
    db = pool
} = {}) {

    const refuse = (reason, field = null) => Object.freeze({
        ok: false, reason, field, handoff: null, decision: null
    });

    const screened = screenExecutionRequest(request);

    if (!screened.ok) {
        return refuse(screened.refusal, screened.field);
    }

    const handoffId = own(request, "handoffId");
    const reference = screenHandoffReference(handoffId);

    if (!reference.ok) {
        return refuse(reference.refusal);
    }

    const correlation = screenCorrelationId(
        own(request, "correlationId"));

    if (!correlation.ok) {
        return refuse(correlation.refusal);
    }

    // The executor comes from a verified token. A malformed one
    // gets the authority refusal rather than a shape complaint.
    if (typeof executorId !== "string" ||
        !UUID_SHAPE.test(executorId)) {
        return refuse(
            EXECUTION_REFUSAL.EXECUTOR_AUTHORITY_NOT_PROVISIONED);
    }

    const found = await db.query(
        `
        SELECT id, decision_id, activation_authority_id,
               requested_by, state, environment, direction,
               network, provider, decision_identity,
               evidence_identity, current_evidence_identity,
               refusal_reason, requested_at, correlation_id
        FROM production_activation_handoffs
        WHERE id = $1
        `,
        [handoffId]
    );

    if (found.rows.length !== 1) {
        return refuse(EXECUTION_REFUSAL.HANDOFF_NOT_FOUND);
    }

    const handoff = found.rows[0];

    // PHASE 3. ELIGIBLE and nothing else.
    if (!handoffIsEligible(handoff)) {
        return refuse(EXECUTION_REFUSAL.HANDOFF_NOT_ELIGIBLE);
    }

    const decided = await db.query(
        `
        SELECT id, authority_id, approver_id, decision,
               environment, direction, network, provider,
               evidence_identity, evidence_digest,
               eligibility_state, verification_status,
               decided_at, correlation_id
        FROM production_approval_decisions
        WHERE id = $1
        `,
        [handoff.decision_id]
    );

    if (decided.rows.length !== 1) {
        return refuse(EXECUTION_REFUSAL.HANDOFF_NOT_FOUND);
    }

    const decision = decided.rows[0];

    // ---- PHASE 2, EARLY ----
    //
    // Checked here as well as in the database, and BEFORE the
    // connection is taken, so a self-execution attempt does no
    // further work. The trigger is the one that cannot be
    // bypassed; this is the one that gives a caller a stable
    // code instead of a constraint name.
    if (!executorIsSeparate(executorId, {
        operatorId: handoff.requested_by,
        approverId: decision.approver_id
    })) {
        return refuse(EXECUTION_REFUSAL.SEPARATION_RULE_VIOLATED);
    }

    return Object.freeze({
        ok: true, reason: null, field: null,
        handoff: Object.freeze({ ...handoff }),
        decision: Object.freeze({ ...decision })
    });

}


/**
 * Reads the executor's own live authority for the handoff's
 * rail.
 *
 * The four axes come from the HANDOFF, never from the request -
 * the request carries no scope at all. An executor whose
 * authority covers a different rail matches no row and is told
 * EXECUTOR_AUTHORITY_NOT_PROVISIONED, the same answer as one who
 * holds nothing, so the refusal cannot be walked to discover
 * which scopes they do hold.
 *
 * FOR SHARE: this reads the authority and must block a
 * concurrent revocation from committing underneath, but does not
 * modify it.
 */
async function readExecutorAuthority(client, executorId, scope) {

    const found = await client.query(
        `
        SELECT id, user_id, capability, environment, direction,
               network, provider, status, granted_at, granted_by,
               expires_at, now() AS read_at
        FROM production_activation_executor_authorities
        WHERE user_id = $1
          AND capability = $2
          AND environment = $3
          AND direction = $4
          AND network = $5
          AND provider = $6
        FOR SHARE
        `,
        [executorId, EXECUTION_CAPABILITY, scope.environment,
            scope.direction, scope.network, scope.provider]
    );

    return found.rows.length === 1 ? found.rows[0] : null;

}


/**
 * Is the authority live, by the DATABASE's clock?
 *
 * `read_at` came back in the same statement as the row, so two
 * application servers with drifting clocks cannot disagree.
 * Expiry is `>` rather than `>=`: an authority expiring exactly
 * now has expired.
 */
function authorityIsLive(row) {

    if (row === null || typeof row !== "object") {
        return false;
    }

    if (own(row, "status") !== "ACTIVE") {
        return false;
    }

    const expires = own(row, "expires_at");
    const readAt = own(row, "read_at");

    if (!(expires instanceof Date) || !(readAt instanceof Date)) {
        return false;
    }

    return expires.getTime() > readAt.getTime();

}


/**
 * The provisioner and the CP241 audit row this execution
 * follows.
 *
 * PHASE 7. The execution audit carries a NOT NULL foreign key
 * onto the handoff audit row, so the chains are JOINED rather
 * than parallel. This is where that link is found.
 */
async function readChain(client, handoffId, approvalAuthorityId) {

    const provisioner = await client.query(
        `
        SELECT p.user_id AS provisioner_id
        FROM production_approval_authorities a
        JOIN production_approval_provisioning_authorities p
          ON p.id = a.provisioned_by
        WHERE a.id = $1
        `,
        [approvalAuthorityId]
    );

    const audit = await client.query(
        `
        SELECT id
        FROM production_activation_handoff_audit
        WHERE handoff_id = $1
        ORDER BY occurred_at ASC, id ASC
        LIMIT 1
        `,
        [handoffId]
    );

    if (provisioner.rows.length !== 1 || audit.rows.length !== 1) {
        return null;
    }

    return Object.freeze({
        provisionerId: provisioner.rows[0].provisioner_id,
        handoffAuditId: audit.rows[0].id
    });

}


async function findExistingExecution(client, {
    handoffId, executorAuthorityId, correlationId
}) {

    const found = await client.query(
        `
        SELECT ${EXECUTION_COLUMNS}
        FROM production_activation_executions
        WHERE handoff_id = $1
          AND executor_authority_id = $2
          AND correlation_id = $3
        `,
        [handoffId, executorAuthorityId, correlationId]
    );

    return found.rows.length === 1 ? found.rows[0] : null;

}


/**
 * PHASE 7. Records one execution attempt. Same client, same
 * transaction, joined to CP241's chain.
 *
 * `occurred_at` is not a parameter. A client timestamp in an
 * audit trail is a client-authored history.
 */
async function appendExecutionAudit(client, {
    executionId, handoffAuditId, handoffId, decisionId,
    executorAuthorityId, provisionerId, approverId, operatorId,
    executorId, event, outcome, scope, decisionIdentity,
    evidenceIdentity, currentEvidenceIdentity, correlationId
}) {

    const appended = await client.query(
        `
        INSERT INTO production_activation_execution_audit (
            execution_id, handoff_audit_id, handoff_id,
            decision_id, executor_authority_id, provisioner_id,
            approver_id, activation_operator_id, executor_id,
            event, outcome, environment, direction, network,
            provider, decision_identity, evidence_identity,
            current_evidence_identity, correlation_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
                $12, $13, $14, $15, $16, $17, $18, $19)
        RETURNING id, execution_id, handoff_audit_id, handoff_id,
                  decision_id, executor_authority_id,
                  provisioner_id, approver_id,
                  activation_operator_id, executor_id, event,
                  outcome, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, correlation_id,
                  occurred_at
        `,
        [executionId, handoffAuditId, handoffId, decisionId,
            executorAuthorityId, provisionerId, approverId,
            operatorId, executorId, event, outcome,
            scope.environment, scope.direction, scope.network,
            scope.provider, decisionIdentity, evidenceIdentity,
            currentEvidenceIdentity, correlationId]
    );

    return appended.rows[0];

}


// ============================================================
// PHASE 5 - THE ATTEMPT THAT ALWAYS REFUSES
// ============================================================

/**
 * Attempts a production activation. It does not perform one.
 *
 * The steps, in one transaction:
 *
 *   1. the request may claim nothing         (screen)
 *   2. the EXACT handoff is loaded, and must be ELIGIBLE
 *   3. the executor is not the operator or the approver
 *   4. the executor's OWN authority is read  (FOR SHARE)
 *   5. it must be live, theirs, and cover the handoff's rail
 *   6. the world is RE-READ                  (PHASE 4)
 *   7. the decision identity is RECOMPUTED and compared
 *   8. drift, verification and readiness decide the outcome
 *   9. a prior attempt under this correlation id is returned
 *      unchanged                             (PHASE 8)
 *  10. the immutable execution row is written
 *  11. the audit is appended, joined to CP241's chain
 *
 * All of it, or none.
 *
 * ---- THERE IS NO SUCCESS BRANCH ----
 *
 * The best outcome this function can produce is
 * NOT_IMPLEMENTED: everything held, and there is still nothing
 * in this deployment to run. `activated` is false on every path
 * and is not computed from anything - it is written, once, as a
 * literal.
 *
 * ---- AND IT MUTATES NO CONFIGURATION ----
 *
 * No allowlist, no rail flag, no validator registry, no
 * credential, no compliance setting. It could not: Phase 0
 * established those are frozen constants that throw, and this
 * file imports none of the three functions that can write the
 * one Map that is not.
 */
export async function performActivation(executorId, {
    request = null,
    world = null,
    db = pool
} = {}) {

    const refuse = (reason, field = null) => Object.freeze({
        success: false,
        activated: false,
        performed: false,
        reason,
        field,
        execution: null,
        audit: null,
        replayed: false,
        implementation: ACTIVATION_IMPLEMENTATION
    });

    // ---- 1 to 3: the request, the handoff, the separation ----
    const requested = await requestExecution(executorId, {
        request, db });

    if (!requested.ok) {
        return refuse(requested.reason, requested.field);
    }

    const handoff = requested.handoff;
    const decision = requested.decision;
    const correlationId = own(request, "correlationId");

    const scope = scopeFromHandoff(handoff);
    const paperwork = paperworkFromHandoff(handoff);

    if (scope === null || paperwork === null) {
        return refuse(EXECUTION_REFUSAL.HANDOFF_NOT_FOUND);
    }

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        // ---- 4. THE EXECUTOR'S OWN AUTHORITY ----
        const authority = await readExecutorAuthority(
            client, executorId, scope);

        if (authority === null) {
            await client.query("ROLLBACK");
            return refuse(EXECUTION_REFUSAL
                .EXECUTOR_AUTHORITY_NOT_PROVISIONED);
        }

        // ---- 5. LIVE, THEIRS, RIGHT CAPABILITY ----
        //
        // The query already filtered on holder and capability,
        // so two of these are defence in depth. They are cheap,
        // and the failure they guard against - an ACTIVATION
        // OPERATOR's row read as an executor authority - is not.
        if (!isExecutorAuthorityRow(authority) ||
            !executorHoldsAuthority(executorId, authority) ||
            !authorityIsLive(authority)) {
            await client.query("ROLLBACK");
            return refuse(EXECUTION_REFUSAL
                .EXECUTOR_AUTHORITY_NOT_PROVISIONED);
        }

        // ---- 6 and 7. THE WORLD AND THE PAPERWORK, RE-READ ----
        //
        // Over the scope from the HANDOFF, so a caller cannot
        // get one rail's readiness attached to another rail's
        // attempt. The decision identity is RECOMPUTED from the
        // decision row rather than trusted from the handoff: if
        // somebody found a way to edit an immutable decision,
        // the identities diverge and this is where it shows.
        const observed = (world === null)
            ? readWorld({
                environment: scope.environment,
                direction: scope.direction,
                network: scope.network,
                provider: scope.provider,
                now: authority.read_at
            })
            : world;

        const currentDecisionIdentity =
            own(observed, "currentDecisionIdentity") ??
            decisionIdentityOf(decision);

        // ---- 8. THE OUTCOME ----
        const outcome = evaluateExecution({
            handoffRow: handoff,
            currentDecisionIdentity,
            currentEvidenceIdentity:
                own(observed, "currentEvidenceIdentity"),
            eligibility: own(observed, "eligibility"),
            verificationStatus:
                own(observed, "verificationStatus"),
            driftCodes: own(observed, "driftCodes") ?? null,
            stale: own(observed, "stale") === true,
            complianceConfigured:
                own(observed, "complianceConfigured") === true,
            moneyRailReady:
                own(observed, "moneyRailReady") === true,
            backupOperationsReady:
                own(observed, "backupOperationsReady") === true,
            validatorReady:
                own(observed, "validatorReady") === true,
            providerCompatible:
                own(observed, "providerCompatible") === true,
            credentialsConfigured:
                own(observed, "credentialsConfigured") === true,
            networkSupported:
                own(observed, "networkSupported") === true
        });

        // ---- 9. A PRIOR ATTEMPT UNDER THIS ID ----
        //
        // PHASE 8. The same executor, the same handoff, the same
        // correlation id: ONE attempt, however many times it
        // arrives. This is a READ and never an update, so a
        // retry gets the FIRST answer back rather than
        // overwriting it - which is the point, because the world
        // may have changed between the two.
        const existing = await findExistingExecution(client, {
            handoffId: handoff.id,
            executorAuthorityId: authority.id,
            correlationId
        });

        if (existing !== null) {
            await client.query("COMMIT");
            return Object.freeze({
                success: true,
                activated: false,
                performed: false,
                reason: existing.outcome ===
                    EXECUTION_RESULT.NOT_IMPLEMENTED
                    ? EXECUTION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED
                    : existing.refusal_reason,
                field: null,
                execution: existing,
                audit: null,
                replayed: true,
                implementation: ACTIVATION_IMPLEMENTATION
            });
        }

        // ---- 10. THE ATTEMPT ----
        const inserted = await client.query(
            `
            INSERT INTO production_activation_executions (
                handoff_id, decision_id, executor_authority_id,
                executed_by, outcome, refusal_reason,
                environment, direction, network, provider,
                decision_identity, evidence_identity,
                current_evidence_identity, correlation_id
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                    $11, $12, $13, $14)
            RETURNING ${EXECUTION_COLUMNS}
            `,
            [handoff.id, paperwork.decisionId, authority.id,
                executorId, outcome.result, outcome.reason,
                scope.environment, scope.direction, scope.network,
                scope.provider, paperwork.decisionIdentity,
                paperwork.evidenceIdentity,
                own(observed, "currentEvidenceIdentity"),
                correlationId]
        );

        const execution = inserted.rows[0];

        // ---- 11. THE AUDIT, JOINED TO CP241'S CHAIN ----
        const chain = await readChain(
            client, handoff.id, decision.authority_id);

        if (chain === null) {
            await client.query("ROLLBACK");
            return refuse(EXECUTION_REFUSAL.HANDOFF_NOT_FOUND);
        }

        const audit = await appendExecutionAudit(client, {
            executionId: execution.id,
            handoffAuditId: chain.handoffAuditId,
            handoffId: handoff.id,
            decisionId: paperwork.decisionId,
            executorAuthorityId: authority.id,
            provisionerId: chain.provisionerId,
            approverId: decision.approver_id,
            operatorId: handoff.requested_by,
            executorId,
            event: outcome.result === EXECUTION_RESULT.REFUSED
                ? EXECUTION_EVENT.EXECUTION_REFUSED
                : EXECUTION_EVENT.EXECUTION_ATTEMPTED,
            outcome: outcome.result,
            scope,
            decisionIdentity: paperwork.decisionIdentity,
            evidenceIdentity: paperwork.evidenceIdentity,
            currentEvidenceIdentity:
                own(observed, "currentEvidenceIdentity"),
            correlationId
        });

        await client.query("COMMIT");

        // ---- THE ANSWER ----
        //
        // PHASE 5. `activated` and `performed` are literals, not
        // expressions. Nothing above can make either of them
        // true, and a mutant that tries has to change a constant
        // rather than flip a condition.
        return Object.freeze({
            success: true,
            activated: false,
            performed: false,
            reason: outcome.result === EXECUTION_RESULT.REFUSED
                ? outcome.reason
                : EXECUTION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED,
            field: null,
            execution,
            audit,
            replayed: false,
            implementation: ACTIVATION_IMPLEMENTATION
        });

    } catch (error) {

        try {
            await client.query("ROLLBACK");
        } catch {
            // The connection is already unusable. Releasing it
            // below is what matters.
        }

        return refuse(translate(error));

    } finally {
        client.release();
    }

}


// ============================================================
// TRANSLATION
// ============================================================

/**
 * Turns a PostgreSQL failure into a stable refusal code.
 *
 * No message text ever escapes. A constraint name is a fact
 * about this schema; a message is whatever the database chose
 * to say, sometimes including the offending value.
 */
function translate(error) {

    const code = own(error, "code");
    const constraint = own(error, "constraint");

    if (code === "23505") {
        return EXECUTION_REFUSAL.EXECUTION_ALREADY_RECORDED;
    }

    if (code === "23514" && typeof constraint === "string") {

        if (constraint.includes("production_is_un")) {
            return EXECUTION_REFUSAL
                .EXECUTOR_AUTHORITY_NOT_PROVISIONED;
        }

        if (constraint.includes("is_not_a_success") ||
            constraint.includes("is_not_an_activation") ||
            constraint.includes("outcome_check")) {
            return EXECUTION_REFUSAL.MALFORMED_REQUEST;
        }

        if (constraint.includes("is_not_operator") ||
            constraint.includes("is_not_approver") ||
            constraint.includes("is_not_provisioner")) {
            return EXECUTION_REFUSAL.SEPARATION_RULE_VIOLATED;
        }

        return EXECUTION_REFUSAL.MALFORMED_REQUEST;

    }

    if (code === "23001" || code === "23502" || code === "23503") {
        return EXECUTION_REFUSAL
            .EXECUTOR_AUTHORITY_NOT_PROVISIONED;
    }

    return EXECUTION_REFUSAL.MALFORMED_REQUEST;

}


// ============================================================
// THE READ PATH
// ============================================================

/** Every attempt against one handoff, newest first. A history. */
export async function loadExecutions(handoffId, { db = pool } = {}) {

    const found = await db.query(
        `
        SELECT ${EXECUTION_COLUMNS}
        FROM production_activation_executions
        WHERE handoff_id = $1
        ORDER BY attempted_at DESC, id DESC
        `,
        [handoffId]
    );

    return Object.freeze(found.rows.map(
        (row) => Object.freeze({ ...row })));

}


/** The append-only evidence for one attempt. */
export async function loadExecutionAudit(executionId,
    { db = pool } = {}) {

    const found = await db.query(
        `
        SELECT id, execution_id, handoff_audit_id, handoff_id,
               decision_id, executor_authority_id,
               provisioner_id, approver_id,
               activation_operator_id, executor_id, event,
               outcome, environment, direction, network,
               provider, decision_identity, evidence_identity,
               current_evidence_identity, correlation_id,
               occurred_at
        FROM production_activation_execution_audit
        WHERE execution_id = $1
        ORDER BY occurred_at ASC, id ASC
        `,
        [executionId]
    );

    return Object.freeze(found.rows.map(
        (row) => Object.freeze({ ...row })));

}


export { readOnlyExecution };


/**
 * The standing posture, measured.
 *
 * `successfulExecutions` counts rows whose outcome is one of the
 * success words. It is structurally zero - the CHECK refuses
 * every one of them - and it is COUNTED rather than asserted so
 * that the day somebody widens the vocabulary, this number moves
 * and a test fails.
 */
export async function describeExecutionState({
    registeredValidatorCount = null,
    db = pool
} = {}) {

    const authorities = await db.query(
        `
        SELECT count(*) AS total,
               count(*) FILTER (
                   WHERE environment = 'PRODUCTION') AS production
        FROM production_activation_executor_authorities
        `
    );

    const executions = await db.query(
        `
        SELECT count(*) AS total,
               count(*) FILTER (
                   WHERE environment = 'PRODUCTION') AS production,
               count(*) FILTER (
                   WHERE outcome IN (
                       'PERFORMED', 'SUCCEEDED', 'COMPLETED',
                       'ACTIVATED', 'ACTIVE', 'ENABLED', 'LIVE',
                       'DONE', 'OK', 'TRUE')) AS succeeded
        FROM production_activation_executions
        `
    );

    // CP397: counted per direction - see ProductionActivationService.
    const { depositSupportedNetworkCount } =
        await import("../network/DepositNetworkRegistry.js");
    const { payoutSupportedNetworkCount } =
        await import("../network/PayoutNetworkRegistry.js");

    return describeExecutionPosture({
        executorAuthorities: Number(authorities.rows[0].total),
        productionExecutorAuthorities:
            Number(authorities.rows[0].production),
        totalExecutions: Number(executions.rows[0].total),
        productionExecutions:
            Number(executions.rows[0].production),
        successfulExecutions:
            Number(executions.rows[0].succeeded),
        depositSupportedNetworks: depositSupportedNetworkCount(),
        payoutSupportedNetworks: payoutSupportedNetworkCount(),
        registeredValidators: registeredValidatorCount,
        depositRail: DEPOSIT_RAIL_IMPLEMENTED,
        payoutRail: WITHDRAWAL_SEND_IMPLEMENTED
    });

}
