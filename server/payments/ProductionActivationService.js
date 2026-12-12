// ============================================================
// THE PRODUCTION ACTIVATION SERVICE - CP241
// ============================================================
//
// The only sanctioned route from an approval decision to a
// production rail, and it stops one step short of the rail.
//
// ---- THE THREE FUNCTIONS, AND WHERE THIS ONE STOPS ----
//
//   requestActivation   screens a request and loads the exact
//                       decision it names. Reads only.
//   authorizeActivation re-examines the world and writes the
//                       immutable handoff. Mutates no
//                       configuration of any kind.
//   performActivation   REFUSES. There is no activation
//                       implementation in this deployment, and
//                       no activation authority to reach one
//                       with.
//
// PHASE 11 asks for a narrow interface that stops before
// `performActivation`, and for the production implementation to
// remain unavailable. A null implementation that returned
// success would be the worst possible outcome: a system that
// believes a rail is live when nothing happened. So the absence
// is a REFUSAL, with a code, every time.
//
// ---- IT ACTIVATES NOTHING, AND CANNOT ----
//
// Phase 0 established, by running the code rather than reading
// it, that this platform contains exactly ONE function which
// mutates production posture - `registerProductionValidator` -
// and that every other lever is a frozen constant that throws
// when written. This file does not import that function, does
// not import the module that exports it for any writing
// purpose, and issues no statement against anything but CP241's
// own two tables.
//
// ---- IT MOUNTS NO ROUTE ----
//
// Nothing in server/routes imports this. CP188 declined to
// build an HTTP endpoint that grants an operational capability;
// handing a money rail off for activation is further along that
// road, not back down it.

import pool from "../config/database.js";

import {
    ACTIVATION_CAPABILITY,
    ACTIVATION_REFUSAL,
    ACTIVATION_IMPLEMENTATION,
    HANDOFF_STATE,
    HANDOFF_EVENT,
    screenHandoffRequest,
    screenDecisionReference,
    screenCorrelationId,
    scopeFromDecision,
    decisionIsApproved,
    decisionIdentityOf,
    operatorIsNotApprover,
    operatorHoldsAuthority,
    isActivationAuthorityRow,
    evaluateHandoff,
    readOnlyHandoff,
    describeActivationPosture
} from "./ProductionActivationContract.js";

import {
    assessIntegration
} from "./ProductionApprovalDecisionService.js";

import {
    VERIFICATION_STATUS
} from "../audit/ApprovalVerificationContract.js";

import {
    AUDIT_ENVIRONMENT
} from "../audit/ApprovalAuditContract.js";

import {
    isSupportedNetwork
} from "./NetworkRegistry.js";

import {
    evaluateNetworkActivation
} from "./NetworkActivationContract.js";

import {
    COMPLIANCE_POLICY_CONFIGURED
} from "../compliance/ComplianceModel.js";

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


const HANDOFF_COLUMNS = `
    id, decision_id, activation_authority_id, requested_by,
    state, environment, direction, network, provider,
    decision_identity, evidence_identity,
    current_evidence_identity, refusal_reason, requested_at,
    correlation_id
`;


// ============================================================
// PHASE 7 - THE WORLD, READ RATHER THAN ASSERTED
// ============================================================

/**
 * What the platform currently says about one rail.
 *
 * ---- REUSE, NOT DUPLICATION ----
 *
 * PHASE 7 forbids a second copy of the readiness contracts, so
 * every answer here comes from the module that already owns the
 * question:
 *
 *   CP229 `evaluateNetworkActivation`  validator, provider,
 *                                      credential, allowlist
 *   CP220 `isSupportedNetwork`         the supported set
 *   CP222 `COMPLIANCE_POLICY_CONFIGURED`
 *   CP217 `DEPOSIT_RAIL_IMPLEMENTED`
 *   CP212 `WITHDRAWAL_SEND_IMPLEMENTED`
 *   CP232 via CP240 `assessIntegration` the readiness ladder,
 *                                      which already folds in
 *                                      backup operations and
 *                                      reconciliation
 *
 * The CP229 blockers are mapped onto the individual readiness
 * questions by PREFIX rather than by listing every code. A new
 * `VALIDATOR_*` blocker added by a future checkpoint therefore
 * makes the validator unready automatically, which is the
 * fail-closed direction; a new prefix nobody mapped leaves the
 * rail ineligible for want of a positive answer, which is also
 * fail-closed.
 */
export function readWorld({
    environment = null,
    direction = null,
    network = null,
    provider = null,
    now = null
} = {}) {

    const activation = evaluateNetworkActivation({
        network, direction });

    const blockers = Array.isArray(activation.blockers)
        ? activation.blockers
        : [];

    const noneStartingWith = (prefix) =>
        !blockers.some((code) => String(code).startsWith(prefix));

    const assessed = assessIntegration({
        environment, direction, network, provider, now });

    return Object.freeze({
        assessed,

        currentEvidenceIdentity: assessed.evidenceIdentity,
        eligibility: assessed.eligibility,
        verificationStatus: assessed.verificationStatus,

        // ---- CP397: THE DIRECTION IS PASSED ----
        //
        // This read `isSupportedNetwork(network)`, which defaulted
        // to PAYOUT. The direction has been in scope all along -
        // `moneyRailReady` three lines below uses it - so a
        // DEPOSIT posture was asking about the PAYOUT allowlist.
        // Unobservable only because both allowlists are empty.
        networkSupported:
            isSupportedNetwork(network, { direction }) === true,
        validatorReady: noneStartingWith("VALIDATOR_"),
        providerCompatible: noneStartingWith("PROVIDER_"),
        credentialsConfigured: noneStartingWith("CREDENTIAL_") &&
            noneStartingWith("WEBHOOK_"),
        complianceConfigured: COMPLIANCE_POLICY_CONFIGURED === true,

        moneyRailReady: direction === "DEPOSIT"
            ? DEPOSIT_RAIL_IMPLEMENTED === true
            : WITHDRAWAL_SEND_IMPLEMENTED === true,

        // CP226's readiness reaches this function through CP232's
        // ladder: an integration whose backups are unverified
        // never reaches ACTIVATION_ELIGIBLE, so a separate
        // boolean here would be a second opinion about a
        // question that already has an owner.
        backupOperationsReady:
            assessed.eligibilityState === "ACTIVATION_ELIGIBLE",

        // Said out loud, and asserted by the suite: reading the
        // world writes nothing.
        configurationWritten: false
    });

}


// ============================================================
// THE READS
// ============================================================

/**
 * PHASE 4 and 16. Screens the request and loads the EXACT
 * decision it names. Reads only - no transaction, no write.
 *
 * The request carries a decision id and a correlation id and
 * nothing else. Everything a handoff will store is taken from
 * the row this returns.
 */
export async function requestActivation(operatorId, {
    request = null,
    db = pool
} = {}) {

    const refuse = (reason, field = null) => Object.freeze({
        ok: false, reason, field, decision: null
    });

    const screened = screenHandoffRequest(request);

    if (!screened.ok) {
        return refuse(screened.refusal, screened.field);
    }

    const decisionId = own(request, "decisionId");
    const reference = screenDecisionReference(decisionId);

    if (!reference.ok) {
        return refuse(reference.refusal);
    }

    const correlation = screenCorrelationId(
        own(request, "correlationId"));

    if (!correlation.ok) {
        return refuse(correlation.refusal);
    }

    // The operator comes from a verified token. A malformed one
    // gets the authority refusal rather than a shape complaint:
    // whether a given string is a well-formed user id is not
    // information this endpoint owes anybody.
    if (typeof operatorId !== "string" ||
        !UUID_SHAPE.test(operatorId)) {
        return refuse(
            ACTIVATION_REFUSAL.ACTIVATION_AUTHORITY_NOT_PROVISIONED);
    }

    const found = await db.query(
        `
        SELECT id, authority_id, approver_id, decision,
               environment, direction, network, provider,
               evidence_identity, evidence_digest,
               eligibility_state, verification_status,
               decided_at, correlation_id
        FROM production_approval_decisions
        WHERE id = $1
        `,
        [decisionId]
    );

    if (found.rows.length !== 1) {
        return refuse(ACTIVATION_REFUSAL.DECISION_NOT_FOUND);
    }

    const decision = found.rows[0];

    // PHASE 3. APPROVED and nothing else.
    if (!decisionIsApproved(decision)) {
        return refuse(ACTIVATION_REFUSAL.DECISION_NOT_APPROVED);
    }

    // PHASE 6, early, so a self-handoff does no further work.
    // The database trigger is the one that cannot be bypassed;
    // this is the one that gives a caller a stable code.
    if (!operatorIsNotApprover(operatorId, decision)) {
        return refuse(
            ACTIVATION_REFUSAL.TWO_PERSON_RULE_VIOLATED);
    }

    return Object.freeze({
        ok: true, reason: null, field: null,
        decision: Object.freeze({ ...decision })
    });

}


/**
 * Reads the operator's own live activation authority for the
 * decision's rail.
 *
 * ---- THE SCOPE COMES FROM THE DECISION ----
 *
 * PHASE 4. The four axes in this WHERE clause were taken from
 * the decision row, never from the request - the request carries
 * no scope at all. An operator whose authority covers a
 * different rail matches no row and is told
 * ACTIVATION_AUTHORITY_NOT_PROVISIONED, the same answer as an
 * operator who holds nothing, so the refusal cannot be walked to
 * discover which scopes they do hold.
 *
 * FOR SHARE: this reads the authority and must block a
 * concurrent revocation from committing underneath, but does not
 * modify it.
 */
async function readActivationAuthority(client, operatorId, scope) {

    const found = await client.query(
        `
        SELECT id, user_id, capability, environment, direction,
               network, provider, status, granted_at, granted_by,
               expires_at, now() AS read_at
        FROM production_activation_authorities
        WHERE user_id = $1
          AND capability = $2
          AND environment = $3
          AND direction = $4
          AND network = $5
          AND provider = $6
        FOR SHARE
        `,
        [operatorId, ACTIVATION_CAPABILITY, scope.environment,
            scope.direction, scope.network, scope.provider]
    );

    return found.rows.length === 1 ? found.rows[0] : null;

}


/**
 * Is the authority live, by the DATABASE's clock?
 *
 * `read_at` came back in the same statement as the row, so two
 * application servers with drifting clocks cannot disagree about
 * whether the same authority has lapsed.
 *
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
 * The provisioner behind the decision's approval authority.
 *
 * PHASE 13 wants all three people in the audit row. Two are to
 * hand - the approver from the decision, the operator from the
 * token - and the third is one join away through CP239's
 * `provisioned_by`.
 */
async function readProvisioner(client, approvalAuthorityId) {

    const found = await client.query(
        `
        SELECT p.user_id AS provisioner_id
        FROM production_approval_authorities a
        JOIN production_approval_provisioning_authorities p
          ON p.id = a.provisioned_by
        WHERE a.id = $1
        `,
        [approvalAuthorityId]
    );

    return found.rows.length === 1
        ? found.rows[0].provisioner_id
        : null;

}


async function findExistingHandoff(client, {
    decisionId, activationAuthorityId, correlationId
}) {

    const found = await client.query(
        `
        SELECT ${HANDOFF_COLUMNS}
        FROM production_activation_handoffs
        WHERE decision_id = $1
          AND activation_authority_id = $2
          AND correlation_id = $3
        `,
        [decisionId, activationAuthorityId, correlationId]
    );

    return found.rows.length === 1 ? found.rows[0] : null;

}


/**
 * PHASE 13. Records one handoff act. Same client, same
 * transaction.
 *
 * CP233's architecture - append-only by trigger, server-side
 * timestamp - in its own table, because CP233's event
 * vocabulary describes approvals and a handoff is not one.
 *
 * `occurred_at` is not a parameter. A client timestamp in an
 * audit trail is a client-authored history.
 */
async function appendHandoffAudit(client, {
    handoffId, decisionId, activationAuthorityId,
    provisionerId, approverId, operatorId, event, scope,
    decisionIdentity, evidenceIdentity, currentEvidenceIdentity,
    correlationId
}) {

    const appended = await client.query(
        `
        INSERT INTO production_activation_handoff_audit (
            handoff_id, decision_id, activation_authority_id,
            provisioner_id, approver_id, activation_operator_id,
            event, environment, direction, network, provider,
            decision_identity, evidence_identity,
            current_evidence_identity, correlation_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
                $12, $13, $14, $15)
        RETURNING id, handoff_id, decision_id,
                  activation_authority_id, provisioner_id,
                  approver_id, activation_operator_id, event,
                  environment, direction, network, provider,
                  decision_identity, evidence_identity,
                  current_evidence_identity, correlation_id,
                  occurred_at
        `,
        [handoffId, decisionId, activationAuthorityId,
            provisionerId, approverId, operatorId, event,
            scope.environment, scope.direction, scope.network,
            scope.provider, decisionIdentity, evidenceIdentity,
            currentEvidenceIdentity, correlationId]
    );

    return appended.rows[0];

}


// ============================================================
// PHASE 16 - AUTHORIZE THE HANDOFF
// ============================================================

/**
 * Re-examines one approved decision and records the immutable
 * answer. Or refuses.
 *
 * The steps PHASE 16 asks for, in one transaction:
 *
 *   1. the request may claim nothing         (screen)
 *   2. the EXACT decision is loaded          (PHASE 3)
 *   3. it must be APPROVED
 *   4. the operator is not the approver      (PHASE 6)
 *   5. the operator's OWN activation authority is read
 *   6. it must be live, theirs, and cover the decision's rail
 *   7. the world is re-read                  (PHASE 7)
 *   8. evidence drift and readiness decide the outcome
 *      (PHASE 8)
 *   9. a prior handoff under this correlation id is returned
 *      unchanged                             (PHASE 17)
 *  10. the immutable handoff row is written
 *  11. the audit is appended, naming all three people
 *
 * All of it, or none.
 *
 * ---- NO CONFIGURATION MUTATION BELONGS IN THIS TRANSACTION ----
 *
 * PHASE 10 and 16. Nothing here writes an allowlist, a rail
 * flag, a validator record, a credential or a compliance
 * setting - and it could not, because those are frozen
 * constants that throw. The handoff is an authorization
 * artifact. The mutation, if it ever exists, is a separate
 * transaction in a separate process.
 */
export async function authorizeActivation(operatorId, {
    request = null,
    world = null,
    db = pool
} = {}) {

    const refuse = (reason, field = null) => Object.freeze({
        success: false, reason, field,
        handoff: null, audit: null, replayed: false
    });

    // ---- 1 to 4: the request and the decision ----
    const requested = await requestActivation(operatorId, {
        request, db });

    if (!requested.ok) {
        return refuse(requested.reason, requested.field);
    }

    const decision = requested.decision;
    const correlationId = own(request, "correlationId");

    const scope = scopeFromDecision(decision);

    if (scope === null) {
        return refuse(ACTIVATION_REFUSAL.DECISION_NOT_FOUND);
    }

    if (!Object.values(AUDIT_ENVIRONMENT)
        .includes(scope.environment)) {
        return refuse(
            ACTIVATION_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT);
    }

    const decisionIdentity = decisionIdentityOf(decision);

    if (decisionIdentity === null) {
        return refuse(ACTIVATION_REFUSAL.DECISION_NOT_FOUND);
    }

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        // ---- 5. THE OPERATOR'S OWN AUTHORITY, READ ----
        const authority = await readActivationAuthority(
            client, operatorId, scope);

        if (authority === null) {
            await client.query("ROLLBACK");
            return refuse(ACTIVATION_REFUSAL
                .ACTIVATION_AUTHORITY_NOT_PROVISIONED);
        }

        // ---- 6. LIVE, THEIRS, AND THE RIGHT CAPABILITY ----
        //
        // The query already filtered on holder and capability,
        // so two of these are defence in depth. They are cheap,
        // and the failure they guard against - an APPROVER's row
        // read as an activation authority - is not.
        if (!isActivationAuthorityRow(authority) ||
            !operatorHoldsAuthority(operatorId, authority) ||
            !authorityIsLive(authority)) {
            await client.query("ROLLBACK");
            return refuse(ACTIVATION_REFUSAL
                .ACTIVATION_AUTHORITY_NOT_PROVISIONED);
        }

        // ---- 7. THE WORLD, RE-READ ----
        //
        // Over the scope from the DECISION, so a caller cannot
        // get one rail's readiness attached to another rail's
        // handoff.
        const observed = (world === null)
            ? readWorld({
                environment: scope.environment,
                direction: scope.direction,
                network: scope.network,
                provider: scope.provider,
                now: authority.read_at
            })
            : world;

        // ---- 8. THE OUTCOME ----
        const outcome = evaluateHandoff({
            decisionRow: decision,
            eligibility: own(observed, "eligibility"),
            verificationStatus: own(observed, "verificationStatus"),
            currentEvidenceIdentity:
                own(observed, "currentEvidenceIdentity"),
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

        // ---- 9. A PRIOR HANDOFF UNDER THIS ID ----
        //
        // PHASE 17. The same operator, the same decision, the
        // same correlation id: ONE act, however many times it
        // arrives. This is a READ and never an update, so a
        // retry gets the FIRST answer back rather than
        // overwriting it - which is the whole point, because the
        // world may have changed between the two.
        const existing = await findExistingHandoff(client, {
            decisionId: decision.id,
            activationAuthorityId: authority.id,
            correlationId
        });

        if (existing !== null) {
            await client.query("COMMIT");
            return Object.freeze({
                success: true, reason: null, field: null,
                handoff: existing, audit: null, replayed: true
            });
        }

        // ---- 10. THE HANDOFF ----
        //
        // Written before the audit, for CP239's and CP240's
        // reason: the audit's `handoff_id` needs a handoff to
        // point at, and an evidence trail whose first entry is
        // unlinked is one nobody can follow backwards. Both
        // statements are in one BEGIN, so a failure in either
        // rolls the other back.
        const inserted = await client.query(
            `
            INSERT INTO production_activation_handoffs (
                decision_id, activation_authority_id,
                requested_by, state, environment, direction,
                network, provider, decision_identity,
                evidence_identity, current_evidence_identity,
                refusal_reason, correlation_id
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                    $11, $12, $13)
            RETURNING ${HANDOFF_COLUMNS}
            `,
            [decision.id, authority.id, operatorId,
                outcome.state, scope.environment, scope.direction,
                scope.network, scope.provider, decisionIdentity,
                decision.evidence_identity,
                own(observed, "currentEvidenceIdentity"),
                outcome.reason, correlationId]
        );

        const handoff = inserted.rows[0];

        // ---- 11. THE AUDIT, LINKED, NAMING THREE PEOPLE ----
        const provisionerId = await readProvisioner(
            client, decision.authority_id);

        if (provisionerId === null) {
            await client.query("ROLLBACK");
            return refuse(ACTIVATION_REFUSAL.DECISION_NOT_FOUND);
        }

        const audit = await appendHandoffAudit(client, {
            handoffId: handoff.id,
            decisionId: decision.id,
            activationAuthorityId: authority.id,
            provisionerId,
            approverId: decision.approver_id,
            operatorId,
            event: outcome.state === HANDOFF_STATE.ELIGIBLE
                ? HANDOFF_EVENT.HANDOFF_ELIGIBLE
                : HANDOFF_EVENT.HANDOFF_REFUSED,
            scope,
            decisionIdentity,
            evidenceIdentity: decision.evidence_identity,
            currentEvidenceIdentity:
                own(observed, "currentEvidenceIdentity"),
            correlationId
        });

        await client.query("COMMIT");

        return Object.freeze({
            success: true, reason: null, field: null,
            handoff, audit, replayed: false
        });

    } catch (error) {

        try {
            await client.query("ROLLBACK");
        } catch {
            // The connection is already unusable. Releasing it
            // below is what matters; the original error is what
            // gets reported.
        }

        return Object.freeze({
            success: false, reason: translate(error), field: null,
            handoff: null, audit: null, replayed: false
        });

    } finally {
        client.release();
    }

}


// ============================================================
// PHASE 11 AND 12 - THE STEP THAT IS NOT TAKEN
// ============================================================

/**
 * Performs a production activation. It does not.
 *
 * ---- TWO INDEPENDENT REFUSALS, IN THIS ORDER ----
 *
 * First: there is no activation implementation in this
 * deployment. `ACTIVATION_IMPLEMENTATION` is null and there is
 * no configuration, environment variable or argument that makes
 * it anything else - a caller cannot inject one, because this
 * function takes no implementation parameter.
 *
 * Second, and it would refuse here anyway: an activation
 * requires a live `PRODUCTION_ACTIVATION_OPERATOR` authority,
 * and no production one can exist - 028's CHECK refuses it.
 *
 * ---- WHY IT REFUSES BEFORE READING ANYTHING ----
 *
 * PHASE 12 asks that `APPROVED -> activate()` be impossible.
 * The strongest form of impossible is a function that does no
 * work at all: it opens no connection, loads no handoff, reads
 * no decision and touches no configuration. There is nothing
 * here for a mutant to weaken into a success, because success
 * is not one of the outcomes.
 *
 * ---- AND WHY IT IS NOT SIMPLY ABSENT ----
 *
 * A missing function would be a `TypeError` at some future call
 * site, which is a refusal by accident. This is a refusal on
 * purpose, with a stable code, that a caller can log and a test
 * can assert.
 */
export async function performActivation() {

    return Object.freeze({
        activated: false,
        performed: false,
        reason: ACTIVATION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED,
        implementation: ACTIVATION_IMPLEMENTATION,

        meaning:
            "this deployment has no production activation " +
            "implementation and no activation authority to " +
            "reach one with. Bringing a money rail up is a " +
            "separate, manual act performed outside this " +
            "system."
    });

}


// ============================================================
// TRANSLATION
// ============================================================

/**
 * Turns a PostgreSQL failure into a stable refusal code.
 *
 * No message text ever escapes. A constraint name is a fact
 * about this schema; a message is whatever the database chose to
 * say, sometimes including the offending value - which on this
 * path could be an evidence identity.
 */
function translate(error) {

    const code = own(error, "code");
    const constraint = own(error, "constraint");

    if (code === "23505") {
        // Two submissions of one act racing. The loser is told
        // the handoff is already recorded and may read it; it is
        // NOT told the record is immutable, because nobody tried
        // to change anything.
        return ACTIVATION_REFUSAL.HANDOFF_ALREADY_RECORDED;
    }

    if (code === "23514" && typeof constraint === "string") {

        if (constraint.includes("production_is_unactivated") ||
            constraint.includes("production_is_unprovisioned")) {
            return ACTIVATION_REFUSAL
                .ACTIVATION_AUTHORITY_NOT_PROVISIONED;
        }

        if (constraint.includes("is_not_an_activation") ||
            constraint.includes("state_check")) {
            return ACTIVATION_REFUSAL.MALFORMED_REQUEST;
        }

        if (constraint.includes("operator_is_not_approver") ||
            constraint.includes("is_not_provisioner")) {
            return ACTIVATION_REFUSAL.TWO_PERSON_RULE_VIOLATED;
        }

        return ACTIVATION_REFUSAL.MALFORMED_REQUEST;

    }

    // 23001 restrict_violation - every trigger in 028 raises it:
    // the immutability guards and the binding guard.
    if (code === "23001" || code === "23502" || code === "23503") {
        return ACTIVATION_REFUSAL
            .ACTIVATION_AUTHORITY_NOT_PROVISIONED;
    }

    return ACTIVATION_REFUSAL.MALFORMED_REQUEST;

}


// ============================================================
// THE READ PATH
// ============================================================

/** Every handoff for one decision, newest first. A history. */
export async function loadHandoffs(decisionId, { db = pool } = {}) {

    const found = await db.query(
        `
        SELECT ${HANDOFF_COLUMNS}
        FROM production_activation_handoffs
        WHERE decision_id = $1
        ORDER BY requested_at DESC, id DESC
        `,
        [decisionId]
    );

    return Object.freeze(found.rows.map(
        (row) => Object.freeze({ ...row })));

}


/** The append-only evidence for one handoff. */
export async function loadHandoffAudit(handoffId,
    { db = pool } = {}) {

    const found = await db.query(
        `
        SELECT id, handoff_id, decision_id,
               activation_authority_id, provisioner_id,
               approver_id, activation_operator_id, event,
               environment, direction, network, provider,
               decision_identity, evidence_identity,
               current_evidence_identity, correlation_id,
               occurred_at
        FROM production_activation_handoff_audit
        WHERE handoff_id = $1
        ORDER BY occurred_at ASC, id ASC
        `,
        [handoffId]
    );

    return Object.freeze(found.rows.map(
        (row) => Object.freeze({ ...row })));

}


export { readOnlyHandoff };


/**
 * The standing posture, measured.
 *
 * The commercial counts come from the modules that own them
 * rather than from constants copied here, so a posture that
 * asserted its own emptiness would be worth nothing.
 */
export async function describeActivationState({
    registeredValidatorCount = null,
    db = pool
} = {}) {

    const authorities = await db.query(
        `
        SELECT count(*) AS total,
               count(*) FILTER (
                   WHERE environment = 'PRODUCTION') AS production
        FROM production_activation_authorities
        `
    );

    const handoffs = await db.query(
        `
        SELECT count(*) AS total,
               count(*) FILTER (
                   WHERE environment = 'PRODUCTION') AS production
        FROM production_activation_handoffs
        `
    );

    // ---- CP397: COUNTED PER DIRECTION ----
    //
    // Was KNOWN_NETWORKS.filter(isSupportedNetwork), with no
    // direction, so it counted the PAYOUT allowlist by default and
    // reported the number as though it answered for both rails.
    // Each direction now has its own reader.
    const { depositSupportedNetworkCount } =
        await import("../network/DepositNetworkRegistry.js");
    const { payoutSupportedNetworkCount } =
        await import("../network/PayoutNetworkRegistry.js");

    return describeActivationPosture({
        activationAuthorities:
            Number(authorities.rows[0].total),
        productionActivationAuthorities:
            Number(authorities.rows[0].production),
        totalHandoffs: Number(handoffs.rows[0].total),
        productionHandoffs: Number(handoffs.rows[0].production),
        depositSupportedNetworks: depositSupportedNetworkCount(),
        payoutSupportedNetworks: payoutSupportedNetworkCount(),
        registeredValidators: registeredValidatorCount,
        depositRail: DEPOSIT_RAIL_IMPLEMENTED,
        payoutRail: WITHDRAWAL_SEND_IMPLEMENTED
    });

}
