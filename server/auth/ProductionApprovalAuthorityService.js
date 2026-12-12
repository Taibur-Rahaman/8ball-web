// ============================================================
// PRODUCTION APPROVAL AUTHORITY - THE DURABLE HALF - CP237
// ============================================================
//
// Looks up whether a principal holds the approval capability.
//
// Today the answer is always NOT_PROVISIONED, and this module
// exists to make that answer come from the DATABASE rather than
// from a constant somebody could edit.
//
// ---- IT GRANTS NOTHING, AND CANNOT ----
//
// There is no grant function here, no insert, no update, no
// delete. The only statement it issues is a SELECT. CP188's
// `grantAuthority` is still the one path that writes an
// authority row, it still refuses this capability outright
// (`INVALID_AUTHORITY`, because the capability is not in its
// vocabulary), and migration 015's CHECK still refuses a raw
// INSERT with `23514`. CP237 changes none of those.
//
// ---- WHY IT READS A TABLE THAT CANNOT HOLD THE ANSWER ----
//
// `user_authorities` has seven columns:
//
//     id, user_id, authority, granted_by,
//     granted_at, revoked_at, revoked_reason
//
// No scope. No environment. No expiry. No suspension. So the
// table as it stands could not express a scoped approval
// authority even if the CHECK allowed the name - and CP237 does
// NOT add the columns, because adding storage for a capability
// nobody has decided to issue is building the thing while
// claiming not to.
//
// That is stated rather than hidden: the schema gap is a finding,
// and the migration that closes it belongs to the checkpoint that
// actually provisions an approver, where it can be reviewed
// alongside the decision to issue one.
//
// What this module can do today is ask the honest question -
// "does an active row name this capability" - and get the honest
// answer, fail-closed, every time.

import pool from "../config/database.js";

import {
    APPROVAL_CAPABILITY,
    AUTHORITY_STATE,
    SCOPE_AXES
} from "./ProductionApprovalAuthorityContract.js";

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


/**
 * The scope columns a durable approval authority would need.
 *
 * Named so their ABSENCE is checkable - the CP217-A31 pattern.
 * The suite asserts `user_authorities` has none of them, so the
 * day a migration adds one the binding fails and somebody has to
 * narrow it deliberately, having read why it was empty.
 */
export const REQUIRED_SCOPE_COLUMNS = Object.freeze([
    ...SCOPE_AXES.map((axis) =>
        axis.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()),
    "expires_at",
    "suspended_at"
]);


/**
 * Does this principal hold the approval capability, durably?
 *
 * ---- EVERY REFUSAL PATH RETURNS NOT_PROVISIONED ----
 *
 * A malformed id, a user who does not exist, a user with no
 * grants, a user whose grant was revoked: all the same answer.
 * There is no branch that throws its way into authorizing
 * anything, and no argument that widens the query - the
 * capability is a constant, not a parameter.
 *
 * ---- NO CACHE ----
 *
 * The database is asked every time. CP188 chose this so a revoked
 * operator is refused on their very next request, and an approval
 * capability deserves it more, not less: a cached approval
 * authority is one that keeps working after somebody decided it
 * should stop.
 *
 * @param {string} userId from the verified token. NEVER a body.
 * @returns {Promise<object>} frozen posture
 */
export async function readApprovalAuthority(userId, {
    db = pool
} = {}) {

    const absent = (reason) => Object.freeze({
        capability: APPROVAL_CAPABILITY,
        state: AUTHORITY_STATE.NOT_PROVISIONED,
        scope: null,
        reason
    });

    if (typeof userId !== "string" || !UUID_SHAPE.test(userId)) {
        return absent("INVALID_PRINCIPAL");
    }

    const found = await db.query(
        `
        SELECT id, granted_at, revoked_at
        FROM user_authorities
        WHERE user_id = $1
        AND authority = $2
        AND revoked_at IS NULL
        LIMIT 1
        `,
        [userId, APPROVAL_CAPABILITY]
    );

    if (found.rows.length === 0) {
        return absent("NO_ACTIVE_GRANT");
    }

    // ---- UNREACHABLE TODAY, AND DELIBERATELY NOT DELETED ----
    //
    // Migration 015's CHECK refuses the capability name, so this
    // branch cannot run. It is kept because it is the FAIL-CLOSED
    // answer for the day the CHECK is widened: a row exists, but
    // the table still carries no scope, so the grant cannot say
    // WHAT it authorizes - and an approval authority that cannot
    // name its scope authorizes nothing.
    //
    // The alternative was to return PROVISIONED here, which would
    // mean the first migration to add the capability name would
    // silently create an UNSCOPED production approver. That is
    // precisely the failure CP237 exists to prevent.
    return Object.freeze({
        capability: APPROVAL_CAPABILITY,
        state: AUTHORITY_STATE.NOT_PROVISIONED,
        scope: null,
        reason: "GRANT_CARRIES_NO_SCOPE"
    });

}


/**
 * The scope columns `user_authorities` actually has, if any.
 *
 * Used by the suite to assert the schema gap is still a gap,
 * and by an operator asking why approval is unreachable.
 */
export async function describeAuthoritySchema({ db = pool } = {}) {

    const columns = await db.query(
        `
        SELECT column_name
        FROM information_schema.columns
        WHERE table_name = 'user_authorities'
        ORDER BY ordinal_position
        `
    );

    const present = columns.rows.map((row) => row.column_name);

    return Object.freeze({
        columns: Object.freeze(present),
        scopeColumnsPresent: Object.freeze(
            REQUIRED_SCOPE_COLUMNS.filter(
                (name) => present.includes(name))),
        canExpressScopedAuthority: REQUIRED_SCOPE_COLUMNS
            .every((name) => present.includes(name))
    });

}


/**
 * How many principals hold the approval capability.
 *
 * Counts EVERY row, revoked ones included, because "has this
 * ever been granted" is the question an auditor asks and the
 * answer this platform wants to be able to give is zero.
 */
export async function countApprovalGrants({ db = pool } = {}) {

    const counted = await db.query(
        `
        SELECT COUNT(*)::int AS n
        FROM user_authorities
        WHERE authority = $1
        `,
        [APPROVAL_CAPABILITY]
    );

    return counted.rows[0].n;

}


export default readApprovalAuthority;
