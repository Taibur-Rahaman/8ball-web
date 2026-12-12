import pool from "../config/database.js";

// ============================================================
// TOURNAMENT SOCKET ROOMS - membership, decided by the server
// ============================================================
//
// `tournament:<id>` was already being BROADCAST INTO by
// advanceTournament(), but nothing ever joined it, so
// tournament:matchReady and tournament:finished were emitted
// into an empty room. This is the missing half.
//
// ---- WHY THIS IS NOT IN server.js ----
// server.js listens on a port and starts the reaper at module
// scope, so no test can import it. Membership is an
// authorization decision guarding a private room, and an
// authorization decision that cannot be tested is a decision
// nobody has checked. It lives here so it can be.
//
// ---- THE RULE ----
// A socket may join `tournament:<id>` if and only if the
// AUTHENTICATED user behind it has a tournament_players row for
// that tournament. Not "claims to" - has one, checked against
// the database on every subscribe.
//
// The user id comes from socket.data.userId, which the io.use()
// handshake set from a verified token. It is never read from the
// event payload, so a client cannot subscribe as somebody else
// by naming them.
//
// ---- WHAT MEMBERSHIP DOES NOT GRANT ----
// Joining the room grants exactly one thing: receiving the two
// identity-only events. It confers no ability to play a match
// (canPlayMatch decides that, from the bracket), no ability to
// settle one, and no access to money. A hypothetical bug that
// let the wrong socket in would leak "match r2m0 is ready for
// these two user ids" and nothing else.

/** The room name for a tournament. One place, so it cannot drift. */
export function tournamentRoom(tournamentId) {
    return `tournament:${tournamentId}`;
}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** True for a well-formed tournament id. */
export function isTournamentId(value) {
    return typeof value === "string" && UUID_PATTERN.test(value);
}

/**
 * Is this user a registered player in this tournament?
 *
 * Every status counts - ELIMINATED and WITHDRAWN included. A
 * knocked-out player still has a stake in the result and should
 * keep receiving the bracket's events until it finishes; cutting
 * them off the moment they lose would also stop them seeing the
 * champion announcement for a tournament they paid to enter.
 *
 * @param {string} tournamentId
 * @param {string} userId
 * @param {object} [deps]
 * @returns {Promise<boolean>}
 */
export async function isParticipant(
    tournamentId, userId, { db = pool } = {}
) {

    if (!isTournamentId(tournamentId) || !userId) {
        return false;
    }

    const result = await db.query(
        `
        SELECT 1
        FROM tournament_players
        WHERE tournament_id = $1
        AND user_id = $2
        LIMIT 1
        `,
        [tournamentId, userId]
    );

    return result.rows.length > 0;

}

/**
 * Every tournament this user should be listening to right now.
 *
 * Used on connect, so a reconnecting player is resubscribed
 * without the client having to remember what it was in. Finished
 * and cancelled tournaments are excluded: there is nothing more
 * to hear from them.
 *
 * @param {string} userId
 * @returns {Promise<string[]>} tournament ids
 */
export async function activeTournamentsFor(
    userId, { db = pool } = {}
) {

    if (!userId) {
        return [];
    }

    const result = await db.query(
        `
        SELECT t.id
        FROM tournament_players tp
        JOIN tournaments t ON t.id = tp.tournament_id
        WHERE tp.user_id = $1
        AND t.status NOT IN ('FINISHED', 'CANCELLED')
        ORDER BY t.created_at ASC
        LIMIT 20
        `,
        [userId]
    );

    return result.rows.map((row) => row.id);

}

/**
 * Subscribes a socket to a tournament room, if it may.
 *
 * Returns a result rather than throwing so the caller can answer
 * the client either way - a refusal is a normal outcome, not an
 * error condition.
 *
 * @param {object} socket - must carry socket.data.userId
 * @param {string} tournamentId
 * @returns {Promise<{ok: boolean, reason?: string, room?: string}>}
 */
export async function subscribe(
    socket, tournamentId, { db = pool } = {}
) {

    const userId = socket && socket.data
        ? socket.data.userId
        : null;

    if (!userId) {
        return { ok: false, reason: "UNAUTHENTICATED" };
    }

    if (!isTournamentId(tournamentId)) {
        return { ok: false, reason: "INVALID_TOURNAMENT_ID" };
    }

    const allowed = await isParticipant(
        tournamentId, userId, { db });

    if (!allowed) {
        return { ok: false, reason: "NOT_A_PARTICIPANT" };
    }

    const room = tournamentRoom(tournamentId);

    socket.join(room);

    return { ok: true, room, tournamentId };

}

/**
 * Unsubscribes a socket.
 *
 * No membership check: leaving a room you are not in is a no-op,
 * and refusing to let somebody stop listening would be a strange
 * kind of security.
 *
 * @param {object} socket
 * @param {string} tournamentId
 * @returns {{ok: boolean, reason?: string, room?: string}}
 */
export function unsubscribe(socket, tournamentId) {

    if (!isTournamentId(tournamentId)) {
        return { ok: false, reason: "INVALID_TOURNAMENT_ID" };
    }

    const room = tournamentRoom(tournamentId);

    socket.leave(room);

    return { ok: true, room, tournamentId };

}

/**
 * Rejoins every room this socket's user belongs in.
 *
 * Called on connect. A player who reloads mid-tournament is
 * listening again before they have finished rendering, without
 * the client asking for anything.
 *
 * @param {object} socket
 * @returns {Promise<string[]>} the tournament ids joined
 */
export async function restoreSubscriptions(
    socket, { db = pool } = {}
) {

    const userId = socket && socket.data
        ? socket.data.userId
        : null;

    if (!userId) {
        return [];
    }

    const ids = await activeTournamentsFor(userId, { db });

    for (const id of ids) {
        socket.join(tournamentRoom(id));
    }

    return ids;

}
