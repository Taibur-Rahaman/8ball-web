import pool from "../config/database.js";

// ============================================================
// OPERATOR AUTHORITY - DURABLE, EXPLICIT, REVOCABLE
// ============================================================
//
// CP188. The authorization primitive this repository did not
// have.
//
//     AUTHENTICATION IDENTIFIES THE USER.
//     AUTHORIZATION DETERMINES CURRENT PRIVILEGE.
//     CLIENT INPUT NEVER GRANTS PRIVILEGE.
//
// ---- IT READS THE DATABASE, EVERY TIME ----
//
// No cache. A revoked operator must stop being an operator at the
// next check, not at the next cache expiry, and CP188 has no
// measurement showing a lookup on an operator action is worth
// optimising. Correctness first; a cache needs an invalidation
// story and there is nothing yet to invalidate against.
//
// ---- AUTHORITY IS NOT IN THE TOKEN ----
//
// Deliberately. An access token carrying `authority` would keep
// granting it until the token expired, so a revocation would not
// take effect - it would be scheduled. AuthService signs `sub`
// and `username` and CP188 does not add a third claim: the token
// says who you are, this table says what you may do, and the
// second question is asked fresh each time.
//
// ---- IT MOVES NO MONEY ----
//
// No wallet, no escrow, no settlement service, no provider, no
// ledger. It reads and writes one table whose columns are a user
// id, a capability name and two timestamps.

/**
 * Every capability this system recognises.
 *
 * Mirrors the CHECK constraint in migration 015. Written out
 * rather than read from the database because an application that
 * had to query to learn its own vocabulary could not validate
 * before connecting - and the test asserts the two agree.
 */
export const AUTHORITY = Object.freeze({

    // Operational. Acknowledge and resolve a reconciliation
    // discrepancy. Moves no money.
    RECONCILIATION_OPERATOR: "RECONCILIATION_OPERATOR",

    // MONEY AUTHORITY, and granted to nobody. Named so the
    // separation from the above is a fact rather than a promise.
    // grantAuthority refuses it - see GRANTABLE below.
    WITHDRAWAL_REVIEW_OPERATOR: "WITHDRAWAL_REVIEW_OPERATOR"

});

/**
 * What this service is willing to grant.
 *
 * ---- THE MONEY CAPABILITY IS NOT ON THIS LIST ----
 *
 * WITHDRAWAL_REVIEW_OPERATOR would eventually resolve
 * REVIEW_REQUIRED -> PAID or FAILED, which is a decision about
 * whether a player's money left the platform. CP188 is an
 * authorization foundation checkpoint and has no business
 * creating a path to that, so grantAuthority refuses it outright.
 *
 * The capability still EXISTS in the vocabulary, because a
 * separation that is not written down is not a separation. A
 * future checkpoint that needs it must add it here, deliberately,
 * in a diff, next to this comment.
 */
export const GRANTABLE = Object.freeze([
    AUTHORITY.RECONCILIATION_OPERATOR
]);

/** Stable codes. Safe to log and to return to an operator. */
export const AUTHORITY_ERROR = Object.freeze({
    INVALID_USER: "INVALID_USER",
    INVALID_AUTHORITY: "INVALID_AUTHORITY",
    AUTHORITY_NOT_GRANTABLE: "AUTHORITY_NOT_GRANTABLE",
    USER_NOT_FOUND: "USER_NOT_FOUND",
    NOT_GRANTED: "NOT_GRANTED",
    SELF_GRANT_REFUSED: "SELF_GRANT_REFUSED",
    GRANTER_NOT_AUTHORIZED: "GRANTER_NOT_AUTHORIZED"
});

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** PostgreSQL unique violation. */
const UNIQUE_VIOLATION = "23505";

/** The index migration 015 created, matched by NAME. */
const ACTIVE_INDEX = "idx_user_authorities_active";

/**
 * Is this a capability this system recognises?
 *
 * ---- WHY Object.values AND NOT A PROPERTY LOOKUP ----
 * CP167 recorded what `MAP[key] || FALLBACK` does when the key is
 * "constructor": Object.freeze does not detach Object.prototype,
 * so the lookup returns a function and the caller treats it as a
 * hit. This is an includes() over an array of strings with exact
 * comparison, so "__proto__", "constructor", "prototype" and
 * "toString" are ordinary strings that are simply not in it.
 */
export function isKnownAuthority(authority) {
    return typeof authority === "string" &&
        Object.values(AUTHORITY).includes(authority);
}

/**
 * Does this user currently hold this capability?
 *
 * ---- THE ONLY QUESTION THAT MATTERS, ASKED OF THE DATABASE ----
 *
 * `revoked_at IS NULL` is what "currently" means. A revoked grant
 * is still in the table and still readable; it just stops
 * answering this question, immediately, with no cache to expire.
 *
 * ---- EVERY REFUSAL PATH RETURNS false ----
 *
 * A malformed id, an unknown capability, a user who does not
 * exist, a user who never held it, a user who held it and lost
 * it: all false. There is no branch that throws its way into
 * granting anything, and no argument that could widen the query.
 *
 * @param {string} userId from req.userId. NEVER from a body.
 * @param {string} authority an AUTHORITY value
 * @param {object} [options]
 * @param {object} [options.db] pool or client
 * @returns {Promise<boolean>}
 */
export async function hasAuthority(userId, authority, {
    db = pool
} = {}) {

    if (typeof userId !== "string" || !UUID_SHAPE.test(userId)) {
        return false;
    }

    if (!isKnownAuthority(authority)) {
        return false;
    }

    const found = await db.query(
        `
        SELECT 1
        FROM user_authorities
        WHERE user_id = $1
        AND authority = $2
        AND revoked_at IS NULL
        LIMIT 1
        `,
        [userId, authority]
    );

    return found.rows.length === 1;

}

/**
 * Every capability this user currently holds.
 *
 * Returns names only - no ids, no timestamps, no granter. A
 * caller deciding whether to show a menu needs the list; the
 * provenance is a database question for an operator with access.
 *
 * @returns {Promise<Array<string>>}
 */
export async function listAuthorities(userId, { db = pool } = {}) {

    if (typeof userId !== "string" || !UUID_SHAPE.test(userId)) {
        return [];
    }

    const held = await db.query(
        `
        SELECT authority
        FROM user_authorities
        WHERE user_id = $1
        AND revoked_at IS NULL
        ORDER BY authority
        `,
        [userId]
    );

    return held.rows.map((row) => row.authority);

}

/**
 * Grants a capability to a user.
 *
 * ---- THIS IS NOT AN HTTP OPERATION ----
 *
 * Nothing routes to it. CP188 deliberately does not create
 * POST /api/admin/grant or any equivalent, because an endpoint
 * that grants privilege is the exact escalation problem an
 * authorization foundation exists to prevent - and the first such
 * endpoint would have to be guarded by the authority it is
 * creating, which is circular.
 *
 * Provisioning happens out-of-band, through the reviewed script
 * in scripts/grant-operator-authority.mjs, run deliberately by a
 * human with database access. See the CP188 document.
 *
 * ---- A CALLER CANNOT GRANT ITSELF ----
 *
 * grantedBy is required to differ from userId. Self-granting is
 * refused even for a caller who already holds authority, because
 * "the operator who could already do this" is not the same person
 * as "the operator who decided somebody else should".
 *
 * The bootstrap case - the first grant in a deployment, where
 * there is no granting operator at all - passes grantedBy as
 * null, which the FK allows and this function permits. That is
 * the one path with no second party, and it is exactly the path
 * that requires database access to take.
 *
 * ---- REPEATED GRANT IS IDEMPOTENT ----
 *
 * A second grant of a capability the user already holds does not
 * create a second row and does not raise. The partial unique
 * index refuses it, and this reports the existing grant with
 * `created: false`. A provisioning script must be safe to run
 * twice.
 *
 * @param {object} options
 * @param {string} options.userId who receives it
 * @param {string} options.authority which capability
 * @param {string|null} [options.grantedBy] who decided. null ONLY
 *   for out-of-band bootstrap.
 * @param {object} [options.db]
 * @returns {Promise<{success: boolean, reason?: string,
 *                    created?: boolean, authority?: string}>}
 */
export async function grantAuthority({
    userId,
    authority,
    grantedBy = null,
    db = pool
} = {}) {

    if (typeof userId !== "string" || !UUID_SHAPE.test(userId)) {
        return {
            success: false,
            reason: AUTHORITY_ERROR.INVALID_USER
        };
    }

    if (!isKnownAuthority(authority)) {
        return {
            success: false,
            reason: AUTHORITY_ERROR.INVALID_AUTHORITY
        };
    }

    // ---- THE MONEY CAPABILITY IS REFUSED HERE ----
    if (!GRANTABLE.includes(authority)) {
        return {
            success: false,
            reason: AUTHORITY_ERROR.AUTHORITY_NOT_GRANTABLE
        };
    }

    if (grantedBy !== null &&
        (typeof grantedBy !== "string" ||
            !UUID_SHAPE.test(grantedBy))) {
        return {
            success: false,
            reason: AUTHORITY_ERROR.INVALID_USER
        };
    }

    if (grantedBy !== null && grantedBy === userId) {
        return {
            success: false,
            reason: AUTHORITY_ERROR.SELF_GRANT_REFUSED
        };
    }

    try {

        const inserted = await db.query(
            `
            INSERT INTO user_authorities
                (user_id, authority, granted_by)
            VALUES ($1, $2, $3)
            RETURNING authority
            `,
            [userId, authority, grantedBy]
        );

        return {
            success: true,
            created: true,
            authority: inserted.rows[0].authority
        };

    } catch (error) {

        // Matched by index NAME so a different unique violation -
        // one from some future constraint - is never silently
        // reported as an existing grant.
        if (error.code === UNIQUE_VIOLATION &&
            String(error.constraint || "").includes(ACTIVE_INDEX)) {

            return { success: true, created: false, authority };

        }

        // A foreign key violation means the user does not exist.
        // Reported rather than thrown, because a provisioning
        // script mistyping a uuid should read a sentence.
        if (error.code === "23503") {
            return {
                success: false,
                reason: AUTHORITY_ERROR.USER_NOT_FOUND
            };
        }

        throw error;

    }

}

/**
 * Revokes a capability.
 *
 * ---- IT TAKES EFFECT IMMEDIATELY ----
 *
 * The next hasAuthority() call reads the stamped row and answers
 * false. There is no cache, no token to expire and no session to
 * wait out.
 *
 * ---- THE ROW SURVIVES ----
 *
 * revoked_at is stamped; nothing is deleted. The grant remains
 * readable as history, which is the whole reason revocation is a
 * timestamp rather than a DELETE.
 *
 * ---- REPEATED REVOKE IS IDEMPOTENT ----
 *
 * The UPDATE is guarded on `revoked_at IS NULL`, so a second
 * revoke matches no row and reports `revoked: false` rather than
 * re-stamping. The original revocation time is the fact worth
 * keeping - the same reasoning archiveDestination uses.
 *
 * @returns {Promise<{success: boolean, reason?: string,
 *                    revoked?: boolean}>}
 */
export async function revokeAuthority({
    userId,
    authority,
    reason = null,
    db = pool
} = {}) {

    if (typeof userId !== "string" || !UUID_SHAPE.test(userId)) {
        return {
            success: false,
            reason: AUTHORITY_ERROR.INVALID_USER
        };
    }

    if (!isKnownAuthority(authority)) {
        return {
            success: false,
            reason: AUTHORITY_ERROR.INVALID_AUTHORITY
        };
    }

    const note = typeof reason === "string" &&
        reason.trim() !== ""
        ? reason.trim().slice(0, 200)
        : null;

    const revoked = await db.query(
        `
        UPDATE user_authorities
        SET revoked_at = NOW(),
            revoked_reason = $3
        WHERE user_id = $1
        AND authority = $2
        AND revoked_at IS NULL
        RETURNING id
        `,
        [userId, authority, note]
    );

    if (revoked.rows.length === 1) {
        return { success: true, revoked: true };
    }

    // Nothing active to revoke. Not an error - a provisioning
    // script must be safe to run twice - but distinguished, so a
    // caller can tell "I revoked it" from "it was already gone".
    return {
        success: true,
        revoked: false,
        reason: AUTHORITY_ERROR.NOT_GRANTED
    };

}

export default hasAuthority;
