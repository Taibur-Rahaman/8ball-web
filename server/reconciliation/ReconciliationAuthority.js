import {
    EVENT_ACTOR
} from "../payments/PayoutObservability.js";

import {
    hasAuthority,
    AUTHORITY
} from "../auth/OperatorAuthorityService.js";

// ============================================================
// RECONCILIATION AUTHORITY - NOW DURABLE
// ============================================================
//
// CP187 established this boundary and stood in a frozen empty
// array, fail-closed and explicitly temporary, because the
// repository had no authorization model at all. CP188 built one
// (migration 015, OperatorAuthorityService) and this is the
// replacement: the same question, asked of the database.
//
// ---- WHAT CHANGED, AND WHAT DID NOT ----
//
// Changed: the source of truth is a row in user_authorities
// rather than a constant, so authority can be granted and revoked
// without a code change, and these functions are async.
//
// Unchanged: the identity still comes from `req.userId`, set by
// authenticate.js from a VERIFIED bearer token. There is still no
// parameter for a role, a claim, a header or a body field. A
// client still cannot supply anything that grants it privilege -
// CP188 moved where the answer comes FROM, not who gets to ask.
//
// ---- STILL FAIL-CLOSED, AND STILL EMPTY ----
//
// Migration 015 inserts nothing. No user becomes an operator by
// running it and no user becomes one by registering afterwards.
// Every refusal path - malformed id, unknown capability, unknown
// user, never granted, granted and revoked - returns false.
//
// ---- AND THE ACTION IT GUARDS STILL MOVES NO MONEY ----
//
// Worth restating because CP188 makes this capability real and
// therefore grantable. The two operations it gates are "a human
// has seen this" and "a human has dealt with this". Neither
// refunds, settles, cancels, releases or marks anything, and
// ReconciliationReviewService is structurally incapable of doing
// so. A failure of this boundary leaks the ability to annotate an
// operational record.
//
// WITHDRAWAL_REVIEW_OPERATOR - the capability that would resolve
// REVIEW_REQUIRED to PAID or FAILED, which IS money authority -
// is a separate value, granted to nobody, and refused by
// OperatorAuthorityService.grantAuthority. Holding this one does
// not imply that one.

/**
 * The actor string an authorized reviewer acts as.
 *
 * Imported from the observability model, which imported it from
 * WithdrawalStateMachine's TRANSITION_ACTOR. One vocabulary,
 * three files deep, no copies.
 */
export const REVIEW_ACTOR = EVENT_ACTOR.OPERATOR;

/**
 * The capability a reconciliation reviewer must hold.
 *
 * ---- TWO DIFFERENT THINGS CALLED OPERATOR ----
 *
 * They are related and they are not the same, and conflating
 * them is how a capability quietly widens:
 *
 *   EVENT_ACTOR.OPERATOR        an ACTOR in CP186's discrepancy
 *   (= "OPERATOR")              lifecycle. It answers "who
 *                               performed this transition", and
 *                               it is what appears in an audit
 *                               record.
 *
 *   AUTHORITY                   a CAPABILITY in migration 015.
 *   .RECONCILIATION_OPERATOR    It answers "may this user do
 *                               that at all", and it is a row in
 *                               a database table.
 *
 * The mapping between them is deliberate and is declared HERE,
 * once: a user holding RECONCILIATION_OPERATOR acts as the
 * lifecycle actor OPERATOR. Nothing infers one from the other by
 * name similarity, and a second capability would not become an
 * actor by being called something similar.
 */
export const REVIEW_AUTHORITY = AUTHORITY.RECONCILIATION_OPERATOR;

/** Stable codes. Safe to return to an authenticated caller. */
export const AUTHORITY_ERROR = Object.freeze({
    NOT_AUTHENTICATED: "NOT_AUTHENTICATED",
    NOT_RECONCILIATION_OPERATOR: "NOT_RECONCILIATION_OPERATOR"
});

/**
 * Does this authenticated user currently hold review authority?
 *
 * The durable replacement for CP187's list membership. It asks
 * OperatorAuthorityService, which reads user_authorities with
 * `revoked_at IS NULL`, every time and with no cache - so a
 * revocation takes effect at the next check rather than at the
 * next token expiry.
 *
 * @param {string} userId from req.userId. NEVER from a body.
 * @param {object} [options]
 * @param {object} [options.db] pool or client
 * @returns {Promise<boolean>}
 */
export async function hasReconciliationAuthority(userId, options = {}) {
    return hasAuthority(userId, REVIEW_AUTHORITY, options);
}

/**
 * The authorization decision, with a reason.
 *
 * Separates "you did not authenticate" from "you authenticated
 * and may not do this", because they are different facts and a
 * route answers them with different statuses.
 *
 * @returns {Promise<{authorized: boolean, reason?: string,
 *                    actor?: string}>}
 */
export async function authorizeReconciliationReview(
    userId, options = {}) {

    if (typeof userId !== "string" || userId.trim() === "") {
        return {
            authorized: false,
            reason: AUTHORITY_ERROR.NOT_AUTHENTICATED
        };
    }

    const held = await hasReconciliationAuthority(userId, options);

    if (!held) {
        return {
            authorized: false,
            reason: AUTHORITY_ERROR.NOT_RECONCILIATION_OPERATOR
        };
    }

    return { authorized: true, actor: REVIEW_ACTOR };

}

/**
 * How many reviewers are provisioned right now?
 *
 * Exported so a deployment check, a boot banner or a test can
 * state the posture out loud rather than inferring it. On a
 * database that has only had migration 015 applied, this is zero.
 *
 * @returns {Promise<{provisioned: boolean, count: number,
 *                    actor: string, authority: string}>}
 */
export async function describeReviewPosture({ db = null } = {}) {

    const pool = db ||
        (await import("../config/database.js")).default;

    const counted = await pool.query(
        `
        SELECT COUNT(*)::int AS n
        FROM user_authorities
        WHERE authority = $1
        AND revoked_at IS NULL
        `,
        [REVIEW_AUTHORITY]
    );

    const count = counted.rows[0].n;

    return {
        provisioned: count > 0,
        count,
        actor: REVIEW_ACTOR,
        authority: REVIEW_AUTHORITY
    };

}

export default authorizeReconciliationReview;
