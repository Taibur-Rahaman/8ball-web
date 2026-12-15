// ============================================================
// DURABLE PLAYER PRESENCE - match_players.left_at
// ============================================================
//
// ---- WHAT THIS IS FOR ----
// PoolMatchState.disconnected is an in-memory Set. It dies with
// the process, so today a server restart during a live match
// loses all knowledge of who had walked away - and, separately,
// leaves both escrows LOCKED forever with no code path able to
// move them (audited in 17.11 §6).
//
// left_at is the durable half of that state. This phase writes it
// and clears it. NOTHING READS IT YET. No timer, no forfeit, no
// sweep, no settlement - those are 17.11b-2 and later, and are
// deliberately absent so that the persistence can be verified on
// its own before anything acts on it.
//
// ---- WHY THE STATUS GUARD IS IN THE SQL ----
// Both statements join `matches` and require status = 'PLAYING'.
// That is not belt-and-braces around a JavaScript check - it is
// THE check. A caller cannot write left_at on a WAITING,
// FINISHED or CANCELLED match even by calling these functions
// directly with a valid match id, because the row simply does not
// match the predicate and rowCount comes back 0.
//
// Similarly, a user who is not in the match has no match_players
// row to update, so a non-participant write is impossible by
// construction rather than by an `if`.
//
// ---- ONE SHORT TRANSACTION, FOR THE PRESENCE LOCK ----
// recordPlayerLeft runs inside a short transaction that first
// takes the per-match presence advisory lock
// (matchPresenceLockKey below). MatchAbandonmentService holds
// the same lock across its inspect -> settle/void decision, so
// a DEPARTURE is serialised against that decision instead of
// landing inside it: either it commits first and the sweep
// sees both seats departed (void, never a payout to an absent
// winner), or the sweep finishes first and the departure then
// meets the PLAYING guard on a terminal match and updates
// nothing. The transaction spans exactly one row of one match
// - never the disconnect loop - so it cannot stall unrelated
// matches.
//
// clearPlayerLeft deliberately takes NO lock. A reconnect must
// keep winning until the money transaction's own seat lock
// (P1F-82): serialising it behind the sweep decision would
// forfeit a player who came back during that decision, which
// the settlement and void guards already refuse correctly.
//
// ---- TYPE AGNOSTIC ----
// The live schema's left_at may be TIMESTAMP or TIMESTAMPTZ;
// database/schema.sql has drifted and does not contain
// match_players at all, so it cannot answer that. NOW() is
// correct for both (it yields timestamptz, which Postgres casts
// on assignment), and IS NULL / IS NOT NULL are type-independent.
// Nothing here depends on knowing which it is.

import pool from "../config/database.js";

/**
 * Advisory-lock key serialising departure writes for one match
 * against the abandonment sweep's decision for that match.
 * Shared with MatchAbandonmentService; the two sides MUST use
 * this one definition or the serialisation silently vanishes.
 * hashtext collisions can only make two unrelated matches wait
 * on each other briefly - never a correctness issue.
 */
export function matchPresenceLockKey(matchId) {
    return `8ball:match-presence:${matchId}`;
}

async function writePresence(matchId, userId, sql) {

    if (!matchId || !userId) {
        return 0;
    }

    const client = await pool.connect();

    try {

        await client.query("BEGIN");

        await client.query(
            "SELECT pg_advisory_xact_lock(hashtext($1))",
            [matchPresenceLockKey(matchId)]
        );

        const result = await client.query(sql, [matchId, userId]);

        await client.query("COMMIT");

        return result.rowCount;

    } catch (error) {

        try {
            await client.query("ROLLBACK");
        } catch {
            // The original error is the one that matters.
        }

        throw error;

    } finally {

        client.release();

    }

}

/**
 * Records that a player's connection dropped.
 *
 * @param {string} matchId
 * @param {string} userId - from the verified socket handshake.
 *   NEVER from an event payload.
 * @returns {Promise<number>} rows updated: 1 when the player is
 *   in this match AND the match is PLAYING, otherwise 0.
 */
export async function recordPlayerLeft(matchId, userId) {

    return writePresence(
        matchId,
        userId,
        `
        UPDATE match_players mp
        SET left_at = NOW()
        FROM matches m
        WHERE m.id = mp.match_id
        AND mp.match_id = $1
        AND mp.user_id = $2
        AND m.status = 'PLAYING'
        `
    );

}

/**
 * Clears a player's disconnect marker on successful reconnect.
 *
 * Same PLAYING guard as above, for the same reason and one more:
 * a match that finished or was cancelled while the player was
 * away must not have its history rewritten by a late sync
 * request. "If the player is no longer in a PLAYING match, do not
 * resurrect anything."
 *
 * Idempotent - clearing an already-NULL left_at updates the row
 * to the same value and is harmless.
 *
 * @param {string} matchId
 * @param {string} userId - from the verified socket handshake.
 * @returns {Promise<number>} rows updated.
 */
export async function clearPlayerLeft(matchId, userId) {

    if (!matchId || !userId) {
        return 0;
    }

    const result = await pool.query(
        `
        UPDATE match_players mp
        SET left_at = NULL
        FROM matches m
        WHERE m.id = mp.match_id
        AND mp.match_id = $1
        AND mp.user_id = $2
        AND m.status = 'PLAYING'
        `,
        [matchId, userId]
    );

    return result.rowCount;

}

export default { recordPlayerLeft, clearPlayerLeft, matchPresenceLockKey };
