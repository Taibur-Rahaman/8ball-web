// ============================================================
// REPLAY SHARE-TOKEN SWEEPER JOB (Wave 7, 2026-12-15)
// ============================================================
//
// Housekeeping for replay_share_tokens (migration 068, Wave 6).
// Resolve already refuses an expired or revoked row exactly as
// it refuses an unknown token, so nothing here is load-bearing
// for correctness or privacy - this only stops dead rows
// accumulating forever. 068 even left the index for it:
// replay_share_tokens_expiry_idx (expires_at) WHERE
// revoked_at IS NULL, "when a sweeper is ever added". This is
// that sweeper.
//
// ---- WHAT IS DELETED, AND WHEN ----
//   Expired, never revoked: expires_at <= now. The link is
//     already dead on the wire; the row has no audit value
//     beyond "a link existed", which the match row itself
//     outlives. Deleted via the expiry index (the predicate
//     below matches the partial index exactly: revoked_at
//     IS NULL AND expires_at <= $1, ordered by expires_at).
//   Revoked: revoked_at <= now - REVOKED_RETENTION_MS (30
//     days). 068 keeps a revoked row on purpose, so "revoked"
//     stays distinguishable from "never existed" in the data.
//     Thirty days preserves that distinction for any plausible
//     dispute about a shared link; after it, the row is dead
//     weight like an expired one. There is no index on
//     revoked_at (068's partial indexes exclude revoked rows),
//     so this arm is a bounded scan - acceptable because the
//     table holds one row per minted link, not per shot, and
//     each batch is capped (below). If link volume ever makes
//     it matter, a revoked_at partial index is a future
//     migration, not a reason to sweep unbounded today.
//   Live rows (unrevoked, unexpired) are never touched, and
//   neither are recently revoked ones.
//
// ---- BATCHED, BOUNDED, IDEMPOTENT ----
// Each arm deletes in batches of BATCH_SIZE, at most
// MAX_BATCHES_PER_ARM batches per run, so one tick can never
// hold row locks over an unbounded DELETE or run forever
// against a backlog: a backlog drains over successive ticks,
// oldest first. Deleting is idempotent and two concurrent
// runs merely split the work (row locks serialise the overlap;
// a row one run deleted is simply absent for the other), so
// no advisory lock is taken - unlike the season rollover,
// there is no check-then-pay here to protect. The scheduler
// still refuses overlapping ticks within one process.
//
// ---- SAFE BEFORE MIGRATION 068 ----
// The table may not exist yet (code deployed ahead of the
// migration, or a database that has not run it). A 42P01
// (undefined_table) is reported as a clean skip, never an
// error: housekeeping for a table that is not there is done,
// not failed. Any other database fault reports UNAVAILABLE
// and deletes nothing further that run; the next tick retries.
//
// ---- NEVER THROWS, NO MONEY, NO TOKEN ----
// Like the season rollover job, this returns a result object
// for every outcome. It selects no column at all (DELETE ...
// WHERE id IN (SELECT id ...)), so no token hash, match or
// user id ever leaves the database through it, and the table
// carries no money column to begin with (068).
//
// Invoked by ShareTokenSweeperScheduler.js, or directly by an
// operator/test. No route, no express.

/** Rows deleted per DELETE statement. */
export const SHARE_TOKEN_SWEEP_BATCH_SIZE = 500;

/** Batches per arm per run: a tick deletes at most 2 x 10,000. */
export const SHARE_TOKEN_SWEEP_MAX_BATCHES = 20;

/** How long a revoked row is kept for audit before sweeping. */
export const SHARE_TOKEN_REVOKED_RETENTION_MS =
    30 * 24 * 60 * 60 * 1000;

export const SHARE_TOKEN_SWEEP_ERROR = Object.freeze({
    UNAVAILABLE: "UNAVAILABLE"
});

const clampInt = (value, fallback, min, max) =>
    Number.isInteger(value)
        ? Math.min(max, Math.max(min, value))
        : fallback;

/**
 * One arm: batched deletes until a short batch (drained) or
 * the batch cap (backlog left for the next tick).
 *
 * @returns {Promise<{deleted: number, batches: number,
 *   drained: boolean}>}
 */
async function sweepArm(db, sql, cutoff, batchSize, maxBatches) {

    let deleted = 0;
    let batches = 0;

    while (batches < maxBatches) {

        const result = await db.query(sql, [cutoff, batchSize]);
        const count = Number.isInteger(result && result.rowCount)
            ? result.rowCount
            : 0;

        deleted += count;
        batches += 1;

        if (count < batchSize) {
            return { deleted, batches, drained: true };
        }

    }

    return { deleted, batches, drained: false };

}

// Expired arm. The predicate is replay_share_tokens_expiry_idx
// verbatim (partial: revoked_at IS NULL), so Postgres walks
// the index oldest-first instead of scanning the table.
const EXPIRED_SQL = `
    DELETE FROM replay_share_tokens
    WHERE id IN (
        SELECT id FROM replay_share_tokens
        WHERE revoked_at IS NULL
          AND expires_at <= $1
        ORDER BY expires_at ASC
        LIMIT $2
    )
`;

// Revoked arm. No revoked_at index exists (see header); the
// batch cap bounds each statement regardless.
const REVOKED_SQL = `
    DELETE FROM replay_share_tokens
    WHERE id IN (
        SELECT id FROM replay_share_tokens
        WHERE revoked_at IS NOT NULL
          AND revoked_at <= $1
        ORDER BY revoked_at ASC
        LIMIT $2
    )
`;

/**
 * One sweep.
 *
 * @param {{query: Function}|null} db - pool or bare query handle
 * @param {object} [options]
 * @param {number} [options.now] - ms epoch; injectable clock
 * @param {number} [options.batchSize]
 * @param {number} [options.maxBatches]
 * @param {number} [options.revokedRetentionMs]
 * @returns {Promise<object>} never rejects
 */
export async function runShareTokenSweep(db, {
    now = Date.now(),
    batchSize = SHARE_TOKEN_SWEEP_BATCH_SIZE,
    maxBatches = SHARE_TOKEN_SWEEP_MAX_BATCHES,
    revokedRetentionMs = SHARE_TOKEN_REVOKED_RETENTION_MS
} = {}) {

    if (!db || typeof db.query !== "function") {
        return Object.freeze({
            ok: false,
            error: SHARE_TOKEN_SWEEP_ERROR.UNAVAILABLE,
            skipped: false,
            deletedExpired: 0,
            deletedRevoked: 0,
            drained: false
        });
    }

    const at = Number.isFinite(now) ? now : Date.now();
    const batch = clampInt(batchSize,
        SHARE_TOKEN_SWEEP_BATCH_SIZE, 1, 10_000);
    const cap = clampInt(maxBatches,
        SHARE_TOKEN_SWEEP_MAX_BATCHES, 1, 1_000);
    const retention = Number.isFinite(revokedRetentionMs) &&
        revokedRetentionMs >= 0
        ? revokedRetentionMs
        : SHARE_TOKEN_REVOKED_RETENTION_MS;

    let expired = { deleted: 0, batches: 0, drained: false };
    let revoked = { deleted: 0, batches: 0, drained: false };

    try {

        expired = await sweepArm(db, EXPIRED_SQL,
            new Date(at), batch, cap);
        revoked = await sweepArm(db, REVOKED_SQL,
            new Date(at - retention), batch, cap);

    } catch (error) {

        // Pre-068: the table is not there yet. A clean skip,
        // with whatever the first arm already deleted counted
        // (in practice zero: both arms name the same table).
        if (error && error.code === "42P01") {
            return Object.freeze({
                ok: true,
                error: null,
                skipped: true,
                reason: "TABLE_MISSING",
                deletedExpired: expired.deleted,
                deletedRevoked: revoked.deleted,
                drained: true
            });
        }

        return Object.freeze({
            ok: false,
            error: SHARE_TOKEN_SWEEP_ERROR.UNAVAILABLE,
            skipped: false,
            deletedExpired: expired.deleted,
            deletedRevoked: revoked.deleted,
            drained: false
        });

    }

    return Object.freeze({
        ok: true,
        error: null,
        skipped: false,
        deletedExpired: expired.deleted,
        deletedRevoked: revoked.deleted,
        batches: expired.batches + revoked.batches,
        drained: expired.drained && revoked.drained
    });

}

export default runShareTokenSweep;
