import pool from "../config/database.js";

// ============================================================
// RUN STORE - EXECUTION HISTORY, DURABLY
// ============================================================
//
// CP192. Migration 017's table, and the only code that writes it.
//
// ---- WHAT IT MAY DO ----
// Open a run, stamp its completion, and read a bounded summary of
// recent history.
//
// ---- WHAT IT MAY NOT DO, AND CANNOT ----
// Settle a match, move a wallet, touch an escrow, change a
// withdrawal, submit a payout, call a provider, or make an HTTP
// request. It imports the pool and nothing else, and issues SQL
// against exactly one table.
//
// ---- IT CANNOT HIDE A PERSISTENCE FAILURE ----
//
// This is the property CP192 cares about most, and it is worth
// being precise about how it holds.
//
// The outcome written here is the one recordReconciliationFindings
// reported. This module does not compute it, cannot soften it,
// and migration 017's CHECK refuses the row outright if `failed`
// disagrees with `outcome` - so a run that lost a finding cannot
// be stored as CLEAN even by a hand-typed UPDATE.
//
// And if THIS module's own write fails, the failure mode is
// deliberately asymmetric:
//
//   the opening INSERT fails   no run row exists. Nothing claims
//                              anything. The discrepancy outcome
//                              is untouched and CP191's
//                              process-local signal still fires.
//
//   the completing UPDATE fails  the row stays completed_at NULL
//                              - INCOMPLETE, which is never
//                              CLEAN and never a success.
//
// Every way this module can fail degrades toward "we do not know"
// and never toward "everything was fine". That is the only
// acceptable direction for a record whose job is to say when the
// books were last checked.

/** Stable codes. Safe to return to an authenticated operator. */
export const RUN_ERROR = Object.freeze({
    INVALID_RUN: "INVALID_RUN",
    RUN_NOT_FOUND: "RUN_NOT_FOUND",
    INVALID_OUTCOME: "INVALID_OUTCOME"
});

/**
 * The completion states a run may be stamped with.
 *
 * CP190's RECONCILIATION_OUTCOME values, restated here as the
 * SQL vocabulary rather than imported, for one reason: this
 * module must not import the discrepancy store, and duplicating
 * three strings is cheaper than a dependency between two storage
 * modules. RunStoreTest asserts the two lists are identical, so
 * they cannot drift silently.
 */
export const RUN_OUTCOME = Object.freeze({
    CLEAN: "CLEAN",
    FINDINGS_PRESENT: "FINDINGS_PRESENT",
    PERSISTENCE_FAILURE: "PERSISTENCE_FAILURE"
});

/** Bounded failure vocabulary. CP191's, and no wider. */
export const RUN_CLASSIFICATION = Object.freeze({
    NONE: "NONE",
    PARTIAL_PERSISTENCE_FAILURE: "PARTIAL_PERSISTENCE_FAILURE",
    TOTAL_PERSISTENCE_FAILURE: "TOTAL_PERSISTENCE_FAILURE"
});

/**
 * How much history a caller may ever ask for.
 *
 * The status endpoint asks for a handful of single rows, so this
 * is a ceiling rather than a page size in use - but a bound that
 * exists only in the caller is not a bound.
 */
export const HISTORY_LIMITS = Object.freeze({
    DEFAULT_RECENT: 5,
    MAX_RECENT: 50
});

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Is this a well-formed run id?
 *
 * CP180.5c.1's lesson, applied again: an id of the wrong shape
 * makes `WHERE id = $1` raise 22P02 rather than return no rows,
 * and a raised error is not a refusal.
 */
export function isRunId(value) {
    return typeof value === "string" && UUID_SHAPE.test(value);
}

/** The columns a caller may ever see. No secrets exist to omit. */
const PUBLIC_COLUMNS = `
    id,
    started_at,
    completed_at,
    outcome,
    attempted,
    opened,
    seen,
    skipped,
    failed,
    failure_classification
`;

const count = (value) => {
    const parsed = Number(value);

    return Number.isSafeInteger(parsed) && parsed >= 0
        ? parsed
        : 0;
};

/**
 * Records that a reconciliation sweep has STARTED.
 *
 * Written before the scan, so a sweep that never returns leaves a
 * durable row saying so. The alternative - writing one row at the
 * end - cannot represent an interrupted run at all, which is the
 * case CP181b makes reachable.
 *
 * @returns {Promise<{success: boolean, runId?: string,
 *                    reason?: string}>}
 */
export async function beginRun({ db = pool } = {}) {

    const started = await db.query(
        `
        INSERT INTO reconciliation_runs DEFAULT VALUES
        RETURNING ${PUBLIC_COLUMNS}
        `
    );

    return {
        success: true,
        runId: started.rows[0].id,
        run: started.rows[0]
    };

}

/**
 * Stamps a run as finished, with the outcome it actually had.
 *
 * ---- THE OUTCOME IS THE STORE'S, NOT THIS MODULE'S ----
 *
 * It is passed in from recordReconciliationFindings and written
 * verbatim. There is no branch here that could decide a run went
 * better than it did, and migration 017 refuses the row if the
 * counts disagree with the outcome.
 *
 * ---- CONDITIONAL ON STILL BEING OPEN ----
 *
 * `AND completed_at IS NULL`, the same compare-and-set idiom
 * every terminal write in this repository uses. A run is stamped
 * once. A second stamp - a retry, a duplicated call - changes
 * nothing and is reported as such rather than rewriting history.
 *
 * @returns {Promise<{success: boolean, reason?: string,
 *                    run?: object}>}
 */
export async function completeRun({
    runId,
    summary = {},
    db = pool
} = {}) {

    if (!isRunId(runId)) {
        return { success: false, reason: RUN_ERROR.INVALID_RUN };
    }

    const outcome = summary.status || summary.outcome;

    if (!Object.values(RUN_OUTCOME).includes(outcome)) {
        return { success: false, reason: RUN_ERROR.INVALID_OUTCOME };
    }

    const failed = count(summary.failed);

    // Derived the same way CP191 derives it, from counts only -
    // never from an error object, and never from a message.
    const classification = failed === 0
        ? RUN_CLASSIFICATION.NONE
        : count(summary.opened) > 0
            ? RUN_CLASSIFICATION.PARTIAL_PERSISTENCE_FAILURE
            : RUN_CLASSIFICATION.TOTAL_PERSISTENCE_FAILURE;

    const stamped = await db.query(
        `
        UPDATE reconciliation_runs
        SET completed_at = now(),
            outcome = $2,
            attempted = $3,
            opened = $4,
            seen = $5,
            skipped = $6,
            failed = $7,
            failure_classification = $8
        WHERE id = $1
        AND completed_at IS NULL
        RETURNING ${PUBLIC_COLUMNS}
        `,
        [
            runId,
            outcome,
            count(summary.attempted),
            count(summary.opened),
            count(summary.seen),
            count(summary.skipped),
            failed,
            classification
        ]
    );

    if (stamped.rowCount !== 1) {
        return { success: false, reason: RUN_ERROR.RUN_NOT_FOUND };
    }

    return { success: true, run: stamped.rows[0] };

}

/** One run by id, or a refusal. */
export async function getRun(runId, { db = pool } = {}) {

    if (!isRunId(runId)) {
        return { success: false, reason: RUN_ERROR.RUN_NOT_FOUND };
    }

    const found = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM reconciliation_runs
        WHERE id = $1
        `,
        [runId]
    );

    if (found.rows.length === 0) {
        return { success: false, reason: RUN_ERROR.RUN_NOT_FOUND };
    }

    return { success: true, run: found.rows[0] };

}

/**
 * The bounded durable summary an operator reads.
 *
 * ---- FOUR POINTERS AND TWO COUNTS, NOT A FEED ----
 *
 * CP192 asks that an operator be able to distinguish the latest
 * successful run, the latest run with findings, the latest
 * persistence failure and an interrupted run. That is four single
 * rows. A collection endpoint would be a larger surface answering
 * the same four questions less directly, so this returns the
 * answers rather than the raw history.
 *
 * Every query is LIMIT 1 or a COUNT, with a deterministic order
 * and no caller-influenced column, predicate or direction. There
 * is no free-text search, no sort parameter and no offset a
 * caller can drive.
 */
export async function describeRunHistory({ db = pool } = {}) {

    const latestWith = async (outcome) => {

        const found = await db.query(
            `
            SELECT ${PUBLIC_COLUMNS}
            FROM reconciliation_runs
            WHERE completed_at IS NOT NULL
            AND outcome = $1::text
            ORDER BY completed_at DESC, id DESC
            LIMIT 1
            `,
            [outcome]
        );

        return found.rows[0] || null;

    };

    const oldestIncomplete = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM reconciliation_runs
        WHERE completed_at IS NULL
        ORDER BY started_at DESC, id DESC
        LIMIT 1
        `
    );

    const totals = await db.query(
        `
        SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (
                WHERE completed_at IS NULL)::int AS incomplete
        FROM reconciliation_runs
        `
    );

    return {
        success: true,
        latestClean: await latestWith(RUN_OUTCOME.CLEAN),
        latestFindings: await latestWith(RUN_OUTCOME.FINDINGS_PRESENT),
        latestFailure:
            await latestWith(RUN_OUTCOME.PERSISTENCE_FAILURE),
        latestIncomplete: oldestIncomplete.rows[0] || null,
        totalRuns: totals.rows[0].total,
        incompleteRuns: totals.rows[0].incomplete
    };

}

export default beginRun;
