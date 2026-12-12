import pool from "../config/database.js";

// ============================================================
// REVIEW AUDIT STORE - APPEND ONLY, AND ONLY APPEND
// ============================================================
//
// CP195. Migration 018's table, and the only code that writes it.
//
// ---- THE SURFACE IS ONE VERB ----
//
// recordReviewAudit() inserts. There is no update, no delete, no
// upsert, no "correct" and no "redact" - not because they were
// forgotten but because an audit trail with an edit path is a
// story rather than a record. Migration 018 enforces the same
// thing with a trigger, so the guarantee survives a caller that
// never reads this comment.
//
// ---- IT JOINS THE CALLER'S TRANSACTION. IT NEVER OPENS ONE. ----
//
// The insert takes a `client` - the exact connection
// applyReviewTransition is already holding inside its BEGIN. That
// is the whole atomicity design:
//
//     BEGIN
//     SELECT ... FOR UPDATE          the discrepancy, locked
//     UPDATE ... AND status = $5     the conditional transition
//     INSERT INTO ..._review_audit   this
//     COMMIT
//
// Both writes land or neither does. There is no window in which
// a status moved without a record, and none in which a record
// describes a move that did not happen.
//
// A separate connection would have produced exactly those two
// failures, and they are the ones CP195 exists to prevent. So
// this module refuses to fall back to the pool when asked to
// write inside a transaction: passing no client is a programming
// error, not a thing to paper over.
//
// ---- AND IT MOVES NO MONEY ----
//
// One table, which is not a wallet. No settlement service, no
// escrow, no provider, no HTTP. Recording that a human clicked
// "acknowledge" is an operational act; it was never a financial
// one.

/** Stable codes. Safe to return to an authenticated operator. */
export const AUDIT_ERROR = Object.freeze({
    INVALID_AUDIT: "INVALID_AUDIT",
    DUPLICATE_AUDIT: "DUPLICATE_AUDIT",
    AUDIT_NOT_FOUND: "AUDIT_NOT_FOUND"
});

/**
 * The two actions, and there are only two.
 *
 * Restated rather than imported so this module's SQL vocabulary
 * stands on its own; ReconciliationAuditTest asserts it is
 * identical to REVIEW_ACTION, so the two cannot drift.
 */
export const AUDIT_ACTION = Object.freeze({
    ACKNOWLEDGE: "ACKNOWLEDGE",
    RESOLVE: "RESOLVE"
});

/** CP186's lifecycle, both ends of a move. */
export const AUDIT_STATUS = Object.freeze({
    OPEN: "OPEN",
    ACKNOWLEDGED: "ACKNOWLEDGED",
    RESOLVED: "RESOLVED"
});

/** Bounds on the history read. */
export const AUDIT_LIMITS = Object.freeze({
    DEFAULT_PAGE_SIZE: 50,
    MAX_PAGE_SIZE: 200
});

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Is this a well-formed identifier?
 *
 * CP180.5c.1's lesson, applied again: a malformed id makes
 * `WHERE id = $1` raise 22P02 rather than return no rows, and a
 * raised error is not a refusal.
 */
export function isAuditSubjectId(value) {
    return typeof value === "string" && UUID_SHAPE.test(value);
}

/** The columns a caller may ever see. No secrets exist to omit. */
const PUBLIC_COLUMNS = `
    id,
    audit_key,
    discrepancy_id,
    actor_id,
    action,
    previous_status,
    next_status,
    occurred_at
`;

/**
 * Appends one audit event, inside the caller's transaction.
 *
 * ---- EVERY FIELD IS VALIDATED BEFORE POSTGRESQL SEES IT ----
 *
 * The CHECK constraints in migration 018 are the barrier; these
 * are the refusal. Reaching the database with a bad action would
 * abort the caller's whole transaction with a constraint error,
 * which would roll back a perfectly legal status transition - so
 * the shape is checked here where it can be reported cleanly.
 *
 * @param {object} entry
 * @param {string} entry.auditKey CP187's deterministic identity.
 *   NEVER supplied by a client - see the route, which reads only
 *   expectedStatus and note from a body.
 * @param {object} options
 * @param {object} options.client the transaction's connection.
 *   REQUIRED. See the header for why there is no pool fallback.
 * @returns {Promise<{success: boolean, reason?: string,
 *                    audit?: object}>}
 */
export async function recordReviewAudit({
    auditKey,
    discrepancyId,
    actorId,
    action,
    previousStatus,
    nextStatus
} = {}, { client } = {}) {

    if (!client || typeof client.query !== "function") {
        throw new Error(
            "recordReviewAudit requires the caller's transaction " +
            "client. Writing the audit on a second connection " +
            "would let a status change commit without its record.");
    }

    if (typeof auditKey !== "string" || auditKey.trim() === "" ||
        auditKey.length > 200) {
        return { success: false, reason: AUDIT_ERROR.INVALID_AUDIT };
    }

    if (!isAuditSubjectId(discrepancyId) ||
        !isAuditSubjectId(actorId)) {
        return { success: false, reason: AUDIT_ERROR.INVALID_AUDIT };
    }

    if (!Object.values(AUDIT_ACTION).includes(action)) {
        return { success: false, reason: AUDIT_ERROR.INVALID_AUDIT };
    }

    if (!Object.values(AUDIT_STATUS).includes(previousStatus) ||
        !Object.values(AUDIT_STATUS).includes(nextStatus) ||
        previousStatus === nextStatus) {
        return { success: false, reason: AUDIT_ERROR.INVALID_AUDIT };
    }

    // The service pairs these through ACTION_TARGET and migration
    // 018 constrains them; refusing here too means neither is the
    // only thing standing between a mismatched pair and the
    // record.
    const expectedTarget = action === AUDIT_ACTION.ACKNOWLEDGE
        ? AUDIT_STATUS.ACKNOWLEDGED
        : AUDIT_STATUS.RESOLVED;

    if (nextStatus !== expectedTarget) {
        return { success: false, reason: AUDIT_ERROR.INVALID_AUDIT };
    }

    try {

        const appended = await client.query(
            `
            INSERT INTO reconciliation_review_audit (
                audit_key, discrepancy_id, actor_id,
                action, previous_status, next_status
            )
            VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING ${PUBLIC_COLUMNS}
            `,
            [
                auditKey, discrepancyId, actorId,
                action, previousStatus, nextStatus
            ]
        );

        return { success: true, audit: appended.rows[0] };

    } catch (error) {

        // ---- A REPLAY IS NOT A SECOND EVENT ----
        //
        // Matched by index NAME so a different unique violation -
        // one from some future constraint - is never quietly
        // reported as a duplicate. The conditional write in
        // applyReviewTransition should already have refused the
        // repeated TRANSITION, so reaching this means two callers
        // raced; the index decides, and the loser is told.
        if (error.code === "23505" &&
            String(error.constraint || "")
                .includes("idx_reconciliation_review_audit_key")) {

            return {
                success: false,
                reason: AUDIT_ERROR.DUPLICATE_AUDIT
            };

        }

        throw error;

    }

}

/**
 * The audit history of ONE discrepancy, bounded and ordered.
 *
 * ---- OLDEST FIRST ----
 *
 * Documented because it is a choice: an audit trail is read as a
 * narrative - opened, acknowledged, resolved - and reversing it
 * makes a two-row history harder to follow rather than easier.
 * The listing surfaces in 016 order newest-first because they are
 * a QUEUE of things to pick up; this is a STORY of what already
 * happened.
 *
 * occurred_at alone is not a total order, so id breaks the tie.
 */
export async function listReviewAudit(discrepancyId, {
    limit = AUDIT_LIMITS.DEFAULT_PAGE_SIZE,
    db = pool
} = {}) {

    if (!isAuditSubjectId(discrepancyId)) {
        return { success: false, reason: AUDIT_ERROR.AUDIT_NOT_FOUND };
    }

    const size = Number.isInteger(limit) && limit > 0
        ? Math.min(limit, AUDIT_LIMITS.MAX_PAGE_SIZE)
        : AUDIT_LIMITS.DEFAULT_PAGE_SIZE;

    const history = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM reconciliation_review_audit
        WHERE discrepancy_id = $1
        ORDER BY occurred_at ASC, id ASC
        LIMIT $2::int
        `,
        [discrepancyId, size]
    );

    return {
        success: true,
        audit: history.rows,
        limit: size
    };

}

export default recordReviewAudit;
