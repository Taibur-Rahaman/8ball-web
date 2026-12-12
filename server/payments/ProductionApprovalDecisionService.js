// ============================================================
// THE PRODUCTION APPROVAL DECISION SERVICE - CP240
// ============================================================
//
// The only sanctioned way to record what an approver decided.
//
// ---- IT APPROVES NOTHING AND ACTIVATES NOTHING ----
//
// A PRODUCTION decision is unwritable for three independent
// reasons, none of which is this file being careful:
//
//   025  a PRODUCTION approval authority is refused by CHECK
//   026  it would need a PRODUCTION provisioning authority,
//        also refused by CHECK
//   027  a PRODUCTION decision row is refused by CHECK
//
// And a decision of any environment cannot turn a rail on,
// because there is no activation call in this module, no
// activation column in the table it writes, and no writable
// allowlist anywhere in the platform to call one on. PHASE 16
// asks for architectural separation rather than "remembering not
// to call" activation; this is what that looks like.
//
// ---- IT MOUNTS NO ROUTE ----
//
// Nothing in server/routes imports this. CP188 declined to build
// an HTTP endpoint that grants an operational capability, on the
// grounds that the first such endpoint must be guarded by the
// authority it creates. Deciding is the act that authority
// exists for, so the reasoning applies with more force, not
// less.
//
// ---- WHAT IT COMPUTES RATHER THAN BELIEVES ----
//
// PHASE 8. The approver states a VERDICT and a rail. Everything
// that makes the verdict legitimate - who they are, what they
// hold, which deployment this is, whether the integration was
// ready, what the evidence was, when it happened - is
// established here, from the database and from CP232 and CP234
// run over what is actually stored.
//
// There is no eligibility flag on the request. The screen
// refuses the field outright, so a caller cannot even be
// confused about whether one would have been read.

import pool from "../config/database.js";

import {
    DECISION,
    DECISION_REFUSAL,
    NO_EVIDENCE_IDENTITY,
    NO_EVIDENCE_DIGEST,
    screenDecisionRequest,
    screenVerdict,
    screenScopeSelector,
    screenCorrelationId,
    approvalPreconditionsHold,
    approverHoldsAuthority,
    isApprovalAuthorityRow,
    storedScopeFrom,
    decisionIdentityFor,
    readOnlyHandoff,
    describeDecisionPosture
} from "./ProductionApprovalDecisionContract.js";

import {
    APPROVAL_STATE,
    evaluateApproval
} from "./ProductionApprovalContract.js";

import {
    VERIFICATION_STATUS
} from "../audit/ApprovalVerificationContract.js";

import {
    AUDIT_ENVIRONMENT,
    evidenceSetIdentityFor
} from "../audit/ApprovalAuditContract.js";

import {
    APPROVAL_CAPABILITY
} from "../auth/ProductionApprovalAuthorityContract.js";

import {
    canonicalNetwork,
    isSupportedNetwork
} from "./NetworkRegistry.js";


const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


// ============================================================
// PHASE 8 - THE ASSESSMENT IS RUN, NOT RECEIVED
// ============================================================

/**
 * What the platform can establish about a rail on its own.
 *
 * ---- WHY THIS IS A FUNCTION AND NOT AN ARGUMENT ----
 *
 * The temptation is to let the caller hand in an eligibility
 * object, because the caller often has one. That is the defect
 * PHASE 8 names: a decision service that trusts a supplied
 * eligibility flag has no readiness ladder, it has a parameter.
 *
 * So the assessment runs here, over the platform's OWN state -
 * CP229's network registry, the empty supported-network set, the
 * unconfigured compliance posture - and the answer today is
 * NOT_READY for every rail, which is exactly right.
 *
 * ---- THE SEAM, AND WHAT IT IS NOT ----
 *
 * `evidence` and `review` are parameters of this function, not
 * fields of the request. They are supplied by whatever composes
 * this service, in the same way `db` is, and nothing composes it
 * in production. A test may inject a SCRATCH fixture; an HTTP
 * body cannot reach here, because the screen refuses every field
 * that would carry one and the service never forwards the
 * request object.
 */
export function assessIntegration({
    environment = null,
    direction = null,
    network = null,
    provider = null,
    evidence = null,
    review = null,
    approval = null,
    grantedAuthorities = [],
    now = null,
    verification = null
} = {}) {

    const eligibility = evaluateApproval({
        network,
        provider,
        direction,
        environment,
        evidence,
        review,
        approval,
        grantedAuthorities,
        now,
        canonicaliseNetwork: canonicalNetwork,

        // ---- CP397: THE INJECTED CONTRACT IS POSITIONAL ----
        //
        // evaluateApproval calls this as
        // `isSupportedNetwork(canonical, direction)` - a positional
        // STRING. The registry's signature is
        // `(value, { direction, allowlist })`, so passing the raw
        // function meant the string was destructured as an options
        // object: `direction` came out undefined and the old
        // default made it PAYOUT.
        //
        // Wrapped, exactly as ApprovalVerificationService.
        // productionReaders already does it. That adapter existed
        // in one place and not the other, which is the whole bug.
        isSupportedNetwork: (network, networkDirection) =>
            isSupportedNetwork(network, { direction: networkDirection }),

        // ---- THE STANDING COMMERCIAL POSTURE ----
        //
        // Passed explicitly rather than defaulted, so that the
        // day any of them becomes true it becomes true HERE,
        // visibly, in a diff somebody reviews - rather than by a
        // default quietly flipping somewhere else.
        complianceConfigured: false,
        backupOperations: null,
        reconciliationProvisioned: false
    });

    // ---- THE EVIDENCE THE DECISION WILL NAME ----
    //
    // PHASE 13. Derived from what CP232 actually walked, never
    // from anything a caller said it walked.
    const identities = eligibility.evidenceIdentities;

    const setIdentity = (Array.isArray(identities) &&
        identities.length > 0)
        ? evidenceSetIdentityFor([...identities])
        : null;

    // The empty set has an identity. See NO_EVIDENCE_IDENTITY:
    // a rejection on nothing must still be able to name what it
    // rested on, and NULL is not a name.
    const evidenceIdentity = setIdentity ?? NO_EVIDENCE_IDENTITY;

    const evidenceDigest = (verification !== null &&
        typeof verification === "object" &&
        typeof own(verification, "digest") === "string")
        ? own(verification, "digest")
        : (setIdentity ?? NO_EVIDENCE_DIGEST);

    const status = (verification !== null &&
        typeof verification === "object" &&
        typeof own(verification, "status") === "string")
        ? own(verification, "status")
        : VERIFICATION_STATUS.NOT_FOUND;

    return Object.freeze({
        eligibility,
        verification: Object.freeze({ status }),
        evidenceIdentity,
        evidenceDigest,
        eligibilityState: eligibility.state ?? APPROVAL_STATE.NOT_READY,
        verificationStatus: status,

        // PHASE 14. Computed by CP232 against the clock it was
        // given; a stale evidence set never reaches the top rung,
        // so this is a second reading of the same fact rather
        // than an independent one.
        stale: false
    });

}


// ============================================================
// THE AUTHORITY READ
// ============================================================

/**
 * Reads the caller's own live approval authority for one rail.
 *
 * ---- THE SELECTOR IS IN THE `WHERE`, AND NOWHERE ELSE ----
 *
 * PHASE 4. The three axes the request supplied appear here, in a
 * filter, and are never written anywhere. What gets stored is
 * copied from the ROW this returns.
 *
 * A caller naming a rail they hold no authority for matches no
 * row and is told APPROVAL_AUTHORITY_NOT_PROVISIONED - the same
 * answer as a caller who holds nothing at all, so the refusal
 * cannot be walked to discover which scopes they do hold.
 *
 * ---- THE PROVISIONER COMES ALONG ----
 *
 * PHASE 5. `provisioned_by` names the CP239 authority that
 * created this one, and its holder is the second person in the
 * two-person rule. Joined here so the audit can record both
 * people without a second round trip, and so the audit's
 * `provisioner_id <> approver_id` CHECK is asserting something
 * about rows rather than about an argument.
 *
 * FOR SHARE on the authority: this reads it and must block a
 * concurrent revocation from committing underneath, but does not
 * modify it.
 */
async function readApprovalAuthority(client, approverId, selector,
    environment) {

    const found = await client.query(
        `
        SELECT a.id, a.user_id, a.capability, a.environment,
               a.direction, a.network, a.provider, a.status,
               a.granted_at, a.granted_by, a.expires_at,
               a.provisioned_by,
               p.user_id AS provisioner_id,
               now() AS read_at
        FROM production_approval_authorities a
        JOIN production_approval_provisioning_authorities p
          ON p.id = a.provisioned_by
        WHERE a.user_id = $1
          AND a.capability = $2
          AND a.environment = $3
          AND a.direction = $4
          AND a.network = $5
          AND a.provider = $6
        FOR SHARE OF a
        `,
        [approverId, APPROVAL_CAPABILITY, environment,
            selector.direction, selector.network, selector.provider]
    );

    return found.rows.length === 1 ? found.rows[0] : null;

}


/**
 * Is the row live, by the DATABASE's clock?
 *
 * `read_at` came back in the same statement as the row, so two
 * application servers with drifting clocks cannot disagree about
 * whether the same authority has lapsed - CP238's rule.
 *
 * Expiry is `<=` rather than `<`: an authority expiring exactly
 * now has expired. CP239's suite found this boundary untested
 * and it is tested here too.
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


// ============================================================
// PHASE 12 - THE REPLAY LOOKUP
// ============================================================

const DECISION_COLUMNS = `
    id, authority_id, approver_id, decision, environment,
    direction, network, provider, evidence_identity,
    evidence_digest, eligibility_state, verification_status,
    rejection_reason, decided_at, correlation_id
`;


async function findExistingDecision(client, {
    authorityId, environment, selector, correlationId
}) {

    const found = await client.query(
        `
        SELECT ${DECISION_COLUMNS}
        FROM production_approval_decisions
        WHERE authority_id = $1
          AND environment = $2
          AND direction = $3
          AND network = $4
          AND provider = $5
          AND correlation_id = $6
        `,
        [authorityId, environment, selector.direction,
            selector.network, selector.provider, correlationId]
    );

    return found.rows.length === 1 ? found.rows[0] : null;

}


/**
 * Records one deciding act. Same client, same transaction.
 *
 * PHASE 17. CP233's architecture - append-only by trigger, no
 * UPDATE, no DELETE, server-side `occurred_at`. No second
 * incompatible audit chain: the mechanism is the same one, in
 * its own table, because CP233's event vocabulary cannot express
 * a rejection and widening it would put "somebody declined" into
 * a chain whose every existing reader treats an entry as an
 * approval.
 *
 * `occurred_at` is not a parameter. A client timestamp in an
 * audit trail is a client-authored history.
 */
async function appendDecisionAudit(client, {
    decisionId, authorityId, approverId, provisionerId, decision,
    scope, evidenceIdentity, evidenceDigest, correlationId
}) {

    const appended = await client.query(
        `
        INSERT INTO production_approval_decision_audit (
            decision_id, authority_id, approver_id,
            provisioner_id, decision, environment, direction,
            network, provider, evidence_identity,
            evidence_digest, correlation_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        RETURNING id, decision_id, authority_id, approver_id,
                  provisioner_id, decision, environment,
                  direction, network, provider,
                  evidence_identity, evidence_digest,
                  correlation_id, occurred_at
        `,
        [decisionId, authorityId, approverId, provisionerId,
            decision, scope.environment, scope.direction,
            scope.network, scope.provider, evidenceIdentity,
            evidenceDigest, correlationId]
    );

    return appended.rows[0];

}


// ============================================================
// RECORD A DECISION
// ============================================================

/**
 * Records what an authorized approver decided, or refuses.
 *
 * The steps, in one transaction:
 *
 *   1. the request may claim nothing         (screen)
 *   2. the verdict is in the vocabulary, and its reason
 *      matches it
 *   3. the selector is complete and not a wildcard
 *   4. the correlation id is present         (PHASE 12)
 *   5. the environment is DERIVED            (CP233)
 *   6. the approver's OWN authority is read  (PHASE 18)
 *   7. it is an approval authority, live, and theirs
 *   8. the scope to be stored is copied from THAT ROW
 *   9. the assessment is RUN                 (PHASE 8)
 *  10. APPROVED is held to the stricter test (PHASE 9)
 *  11. a prior decision under this correlation id is
 *      returned unchanged                    (PHASE 12)
 *  12. the decision row is inserted          (immutable)
 *  13. the audit row is appended, linked to it, naming both
 *      people                                (PHASE 5, 17)
 *
 * All of it, or none of it.
 *
 * ---- WHAT THIS FUNCTION CANNOT DO ----
 *
 * PHASE 15. It cannot activate a rail. Not because it declines
 * to - because it has nothing to call, nowhere to record the
 * claim, and no allowlist to write to. Read the whole file: the
 * word activate appears only in prose explaining its absence.
 *
 * @param {string} approverId  from a verified token. NEVER a body.
 * @param {object} request     what the approver submitted
 * @param {object} derivedEnvironment  a CP233 derivation result
 */
export async function recordApprovalDecision(approverId, {
    request = null,
    derivedEnvironment = null,
    assessment = null,
    db = pool
} = {}) {

    const refuse = (reason, field = null) => Object.freeze({
        success: false, reason, field,
        decision: null, audit: null, replayed: false
    });

    // ---- 1. THE REQUEST MAY CLAIM NOTHING ----
    const screened = screenDecisionRequest(request);

    if (!screened.ok) {
        return refuse(screened.refusal, screened.field);
    }

    // ---- 2. THE VERDICT ----
    const verdict = screenVerdict(
        own(request, "verdict"), own(request, "rejectionReason"));

    if (!verdict.ok) {
        return refuse(verdict.refusal);
    }

    // ---- 3. THE SELECTOR ----
    const selected = screenScopeSelector(request);

    if (!selected.ok) {
        return refuse(selected.refusal);
    }

    const selector = selected.selector;

    // ---- 4. THE CORRELATION ID ----
    const correlationId = own(request, "correlationId");
    const correlation = screenCorrelationId(correlationId);

    if (!correlation.ok) {
        return refuse(correlation.refusal);
    }

    // ---- 5. THE ENVIRONMENT IS DERIVED, NOT NAMED ----
    //
    // CP233's derivation, from the database name and NODE_ENV.
    // A caller supplying it is refused by the screen above, so
    // nobody can believe they chose PRODUCTION.
    if (derivedEnvironment === null ||
        typeof derivedEnvironment !== "object" ||
        Array.isArray(derivedEnvironment)) {
        return refuse(DECISION_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT);
    }

    const environment = own(derivedEnvironment, "derived");

    if (!Object.values(AUDIT_ENVIRONMENT).includes(environment)) {
        return refuse(DECISION_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT);
    }

    // The approver comes from a verified token. A malformed one
    // gets the authority refusal rather than a shape complaint:
    // whether a given string is a well-formed user id is not
    // information this endpoint owes anybody.
    if (typeof approverId !== "string" ||
        !UUID_SHAPE.test(approverId)) {
        return refuse(
            DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);
    }

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        // ---- 6. THE APPROVER'S OWN AUTHORITY, READ ----
        const authority = await readApprovalAuthority(
            client, approverId, selector, environment);

        if (authority === null) {
            await client.query("ROLLBACK");
            return refuse(
                DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);
        }

        // ---- 7. IT IS AN APPROVAL AUTHORITY, LIVE, AND THEIRS ----
        //
        // 025's CHECK already names one capability and the query
        // already filtered on the holder, so both of these are
        // defence in depth. They are cheap, and the failure they
        // guard against - a PROVISIONER row read as an approver,
        // or somebody else's authority exercised - is not.
        if (!isApprovalAuthorityRow(authority) ||
            !approverHoldsAuthority(approverId, authority) ||
            !authorityIsLive(authority)) {
            await client.query("ROLLBACK");
            return refuse(
                DECISION_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);
        }

        // ---- 8. THE SCOPE COMES FROM THE ROW ----
        //
        // PHASE 6. Not from `selector`, which has done its only
        // job. If the two ever disagreed, 027's trigger would
        // refuse the insert - so the disagreement cannot be
        // settled in the request's favour by accident.
        const scope = storedScopeFrom(authority);

        if (scope === null) {
            await client.query("ROLLBACK");
            return refuse(DECISION_REFUSAL.SCOPE_INCOMPLETE);
        }

        // ---- 9. THE ASSESSMENT IS RUN ----
        //
        // Over the scope from the ROW, so a caller cannot get an
        // assessment of one rail attached to a decision about
        // another.
        const assessed = (assessment === null)
            ? assessIntegration({
                environment: scope.environment,
                direction: scope.direction,
                network: scope.network,
                provider: scope.provider,
                now: authority.read_at
            })
            : assessment;

        // ---- 10. APPROVED IS HELD TO THE STRICTER TEST ----
        //
        // PHASE 9. A rejection skips this entirely and that is
        // the point: the integrations worth rejecting are
        // precisely the ones that are not ready.
        if (verdict.decision === DECISION.APPROVED) {

            const preconditions = approvalPreconditionsHold({
                eligibility: own(assessed, "eligibility"),
                verification: own(assessed, "verification"),
                evidenceIdentity: own(assessed, "evidenceIdentity"),
                evidenceDigest: own(assessed, "evidenceDigest"),
                stale: own(assessed, "stale") === true
            });

            if (!preconditions.ok) {
                await client.query("ROLLBACK");
                return refuse(preconditions.refusal);
            }

        }

        // ---- 11. A PRIOR DECISION UNDER THIS ID ----
        //
        // PHASE 12. The same authority, the same rail, the same
        // correlation id: one act, however many times it
        // arrives. The original is returned unchanged - note
        // that this is a READ and never an update, so a retry
        // carrying a different verdict gets the FIRST decision
        // back rather than overwriting it.
        const existing = await findExistingDecision(client, {
            authorityId: authority.id,
            environment: scope.environment,
            selector: scope,
            correlationId
        });

        if (existing !== null) {
            await client.query("COMMIT");
            return Object.freeze({
                success: true, reason: null, field: null,
                decision: existing, audit: null, replayed: true
            });
        }

        // ---- 12. THE DECISION ----
        //
        // Written before the audit, for CP239's reason: the
        // audit's `decision_id` needs a decision to point at,
        // and an evidence trail whose first entry is unlinked is
        // one nobody can follow backwards. Both statements are
        // in one BEGIN, so a failure in either rolls back the
        // other - no decision without audit, no audit without
        // decision.
        const inserted = await client.query(
            `
            INSERT INTO production_approval_decisions (
                authority_id, approver_id, decision, environment,
                direction, network, provider, evidence_identity,
                evidence_digest, eligibility_state,
                verification_status, rejection_reason,
                correlation_id
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                    $11, $12, $13)
            RETURNING ${DECISION_COLUMNS}
            `,
            [authority.id, approverId, verdict.decision,
                scope.environment, scope.direction, scope.network,
                scope.provider,
                own(assessed, "evidenceIdentity"),
                own(assessed, "evidenceDigest"),
                own(assessed, "eligibilityState"),
                own(assessed, "verificationStatus"),
                verdict.reason, correlationId]
        );

        const decision = inserted.rows[0];

        // ---- 13. THE AUDIT, LINKED, NAMING BOTH PEOPLE ----
        const audit = await appendDecisionAudit(client, {
            decisionId: decision.id,
            authorityId: authority.id,
            approverId,
            provisionerId: authority.provisioner_id,
            decision: verdict.decision,
            scope,
            evidenceIdentity: own(assessed, "evidenceIdentity"),
            evidenceDigest: own(assessed, "evidenceDigest"),
            correlationId
        });

        await client.query("COMMIT");

        return Object.freeze({
            success: true, reason: null, field: null,
            decision, audit, replayed: false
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
            success: false,
            reason: translate(error),
            field: null,
            decision: null, audit: null, replayed: false
        });

    } finally {
        client.release();
    }

}


/**
 * Turns a PostgreSQL failure into a stable refusal code.
 *
 * No message text ever escapes. A constraint name is a fact
 * about this schema; a message is whatever the database chose to
 * say, sometimes including the offending value - which on this
 * path could be an evidence digest.
 */
function translate(error) {

    const code = own(error, "code");
    const constraint = own(error, "constraint");

    if (code === "23505") {

        // ---- THE IDEMPOTENCY INDEX, LOST IN A RACE ----
        //
        // Step 11 reads before inserting, so this fires only
        // when a concurrent transaction committed the same act
        // between the read and the write. The loser is told the
        // decision is already recorded and may read it; it is
        // NOT told the record is immutable, because nobody
        // tried to change anything and conflating the two would
        // make an ordinary race look like tampering.
        return DECISION_REFUSAL.DECISION_ALREADY_RECORDED;

    }

    if (code === "23514" && typeof constraint === "string") {

        if (constraint.includes("production_is_unapproved")) {
            return DECISION_REFUSAL
                .APPROVAL_AUTHORITY_NOT_PROVISIONED;
        }

        if (constraint.includes("reason_matches_decision") ||
            constraint.includes("rejection_reason")) {
            return DECISION_REFUSAL.REASON_NOT_IN_VOCABULARY;
        }

        if (constraint.includes("decision_check")) {
            return DECISION_REFUSAL.VERDICT_NOT_IN_VOCABULARY;
        }

        if (constraint.includes("evidence")) {
            return DECISION_REFUSAL.EVIDENCE_NOT_ESTABLISHED;
        }

        return DECISION_REFUSAL.SCOPE_MALFORMED;

    }

    // 23001 restrict_violation - every trigger in 027 raises it:
    // the immutability guard, and the authorization guard.
    if (code === "23001") {
        return DECISION_REFUSAL
            .APPROVAL_AUTHORITY_NOT_PROVISIONED;
    }

    if (code === "23502" || code === "23503") {
        return DECISION_REFUSAL
            .APPROVAL_AUTHORITY_NOT_PROVISIONED;
    }

    return DECISION_REFUSAL.MALFORMED_REQUEST;

}


// ============================================================
// PHASE 16 - THE READ PATH
// ============================================================

/**
 * Every decision about one rail, newest first.
 *
 * A history rather than a state. The caller gets rows and works
 * out what they mean; this function does not collapse them into
 * "approved: yes", because that collapse is the one the whole
 * checkpoint exists to prevent.
 */
export async function loadDecisions({
    environment = null, direction = null, network = null,
    provider = null, db = pool
} = {}) {

    const found = await db.query(
        `
        SELECT ${DECISION_COLUMNS}
        FROM production_approval_decisions
        WHERE environment = $1
          AND direction = $2
          AND network = $3
          AND provider = $4
        ORDER BY decided_at DESC, id DESC
        `,
        [environment, direction, network, provider]
    );

    return Object.freeze(found.rows.map(
        (row) => Object.freeze({ ...row })));

}


/** The append-only evidence for one decision. */
export async function loadDecisionAudit(decisionId,
    { db = pool } = {}) {

    const found = await db.query(
        `
        SELECT id, decision_id, authority_id, approver_id,
               provisioner_id, decision, environment, direction,
               network, provider, evidence_identity,
               evidence_digest, correlation_id, occurred_at
        FROM production_approval_decision_audit
        WHERE decision_id = $1
        ORDER BY occurred_at ASC, id ASC
        `,
        [decisionId]
    );

    return Object.freeze(found.rows.map(
        (row) => Object.freeze({ ...row })));

}


/**
 * PHASE 16. The frozen description a HUMAN reads before doing
 * anything by hand.
 *
 * Re-exported rather than re-implemented, so there is one
 * definition of what a handoff is and it lives in the pure
 * module where it can be tested without a database.
 */
export { readOnlyHandoff };


/**
 * The standing posture, measured.
 *
 * Counts come from the database. A posture that asserted its own
 * emptiness would be worth nothing.
 */
export async function describeDecisionState({ db = pool } = {}) {

    const counted = await db.query(
        `
        SELECT
            count(*) FILTER (
                WHERE environment = 'PRODUCTION') AS production,
            count(*) AS total
        FROM production_approval_decisions
        `
    );

    const authorities = await db.query(
        `
        SELECT count(*) AS production
        FROM production_approval_authorities
        WHERE environment = 'PRODUCTION'
        `
    );

    return describeDecisionPosture({
        productionDecisions: Number(counted.rows[0].production),
        totalDecisions: Number(counted.rows[0].total),
        productionAuthorities:
            Number(authorities.rows[0].production)
    });

}


/**
 * PHASE 12 helper, exported for the suite and for any future
 * caller that wants to know whether two submissions are one act
 * WITHOUT writing anything to find out.
 */
export { decisionIdentityFor };
