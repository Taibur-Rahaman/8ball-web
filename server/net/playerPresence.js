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
// ---- NO TRANSACTION ----
// Each call is one statement on a pooled connection. Single-row,
// single-column, idempotent, and independent of every other
// match. There is deliberately no BEGIN/COMMIT spanning the
// disconnect loop: holding an application-level transaction open
// across an unbounded iteration - while a settlement or a
// cancellation may be waiting on the same match row - is how a
// connectivity update turns into a money-path stall.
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
 * Records that a player's connection dropped.
 *
 * @param {string} matchId
 * @param {string} userId - from the verified socket handshake.
 *   NEVER from an event payload.
 * @returns {Promise<number>} rows updated: 1 when the player is
 *   in this match AND the match is PLAYING, otherwise 0.
 */
export async function recordPlayerLeft(matchId, userId) {

    if (!matchId || !userId) {
        return 0;
    }

    const result = await pool.query(
        `
        UPDATE match_players mp
        SET left_at = NOW()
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

export default { recordPlayerLeft, clearPlayerLeft };
