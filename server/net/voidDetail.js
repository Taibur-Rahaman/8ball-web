// ============================================================
// VOID DETAIL - a seated player's OWN figures, privately
// (Step 349, 2026-12-23)
// ============================================================
//
// The room event pool:matchVoided stays exactly
// { matchId, reason }: the match room reaches seated players
// AND, through emitToMatch, the sanitized watcher room, so no
// money figure may ever ride it (pinned by
// MatchVoidedClientTest 14b/14c - do not weaken).
//
// This module is the private counterpart. After the void
// transaction has COMMITTED (MatchVoidService: escrow
// LOCKED -> REFUNDED, wallet credited, MATCH_REFUND ledger
// row, match CANCELLED with winner_id NULL - one transaction),
// each SEATED player may be told their own two figures on
// their own user:<id> room (the notificationNotifier pattern)
// or on their own reconnecting socket:
//
//   entryReturnedUnits - the amount actually credited back,
//     read from the REFUNDED escrow and required to agree
//     with the MATCH_REFUND ledger row for this match+user.
//     Either row missing, or the two disagreeing, omits the
//     figure - it is never derived from the entry fee.
//   balanceUnits - wallets.available_balance as it stands
//     when read, after the refund committed.
//
// Nothing here moves money, decides a recipient from client
// input, or reads another player's rows: every query is
// keyed by (match_id, user_id) and gated on the match being
// CANCELLED with no winner and the user being seated
// (match_players). A spectator has no seat, so a spectator
// query returns no row and a spectator is never in the
// seated list sendVoidDetails iterates. A figure that cannot
// be read from a real row is omitted, never invented; a
// detail with no figures is not sent at all, and the client
// card renders without those rows exactly as before.

export const VOID_DETAIL_EVENT = "pool:matchVoidedDetail";

function units(value) {

    if (value === null || value === undefined) {
        return null;
    }

    const n = Number(value);

    return Number.isSafeInteger(n) && n >= 0 ? n : null;

}

/**
 * One player's detail payload from their own rows, or null
 * when no figure can be stated honestly.
 *
 * @param {string} matchId
 * @param {object|null} row - { entry_returned,
 *   refund_ledger_amount, balance_units } as read below.
 */
export function buildVoidDetailPayload(matchId, row) {

    if (!matchId || !row) {
        return null;
    }

    const payload = { matchId };

    const entry = units(row.entry_returned);
    const ledger = units(row.refund_ledger_amount);

    // The escrow says REFUNDED and the ledger says credited,
    // for the same amount. Anything less is not proof the
    // entry came back, so the row is omitted.
    if (entry !== null && entry > 0 && ledger === entry) {
        payload.entryReturnedUnits = entry;
    }

    const balance = units(row.balance_units);

    if (balance !== null) {
        payload.balanceUnits = balance;
    }

    return ("entryReturnedUnits" in payload ||
        "balanceUnits" in payload) ? payload : null;

}

/**
 * Read ONE seated player's own void figures. Returns the
 * payload, or null for a non-seated user, a match that is
 * not a void, or no readable figure. Read-only.
 *
 * @param {{query: Function}} db - pg pool (or a test double).
 */
export async function readVoidDetail(db, matchId, userId) {

    if (!db || !matchId || !userId) {
        return null;
    }

    const result = await db.query(
        `
        SELECT
            e.amount AS entry_returned,
            wt.amount AS refund_ledger_amount,
            w.available_balance AS balance_units
        FROM matches m
        JOIN match_players mp
          ON mp.match_id = m.id AND mp.user_id = $2
        LEFT JOIN escrows e
          ON e.match_id = m.id
         AND e.user_id = mp.user_id
         AND e.status = 'REFUNDED'
        LEFT JOIN wallet_transactions wt
          ON wt.user_id = mp.user_id
         AND wt.reference_id = m.id
         AND wt.type = 'MATCH_REFUND'
        LEFT JOIN wallets w
          ON w.user_id = mp.user_id
        WHERE m.id = $1
          AND m.status = 'CANCELLED'
          AND m.winner_id IS NULL
        `,
        [matchId, userId]
    );

    if (!result || !Array.isArray(result.rows) ||
        result.rows.length === 0) {
        return null;
    }

    return buildVoidDetailPayload(matchId, result.rows[0]);

}

/**
 * Send each seated player their own detail, and nobody else.
 * The seated list is read from match_players for a voided
 * match - never from memory, never from a client - so a
 * spectator cannot be added to it. Best-effort per player:
 * one player's failed read/emit never blocks the other's,
 * and nothing here can undo the committed refund.
 *
 * @param {object} args
 * @param {{query: Function}} args.db
 * @param {string} args.matchId
 * @param {Function} args.emitToUser - (userId, payload) =>
 *   void; server.js binds this to io.to(userRoom(userId)).
 * @param {Function} [args.onError] - (userId, error) => void.
 * @returns {Promise<number>} details actually emitted.
 */
export async function sendVoidDetails({
    db, matchId, emitToUser, onError
} = {}) {

    if (!db || !matchId || typeof emitToUser !== "function") {
        return 0;
    }

    const seated = await db.query(
        `
        SELECT mp.user_id
        FROM matches m
        JOIN match_players mp ON mp.match_id = m.id
        WHERE m.id = $1
          AND m.status = 'CANCELLED'
          AND m.winner_id IS NULL
        ORDER BY mp.user_id ASC
        `,
        [matchId]
    );

    let sent = 0;

    for (const row of seated.rows || []) {

        const userId = row.user_id;

        try {

            const payload =
                await readVoidDetail(db, matchId, userId);

            if (payload) {
                emitToUser(userId, payload);
                sent += 1;
            }

        } catch (error) {

            if (typeof onError === "function") {
                onError(userId, error);
            }

        }

    }

    return sent;

}
