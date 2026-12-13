// ============================================================
// WATCHING A FRIEND'S MATCH - who may, and what they are sent
// ============================================================
//
// A signed-in player may watch a live match one of their ACCEPTED
// friends is seated in. Watching is receiving: the watcher's socket
// joins the match's room and hears what the two players hear - the
// shots the server resolved, the turns, the result. It can send
// nothing that counts: every table handler in server.js already
// answers only a SEATED player (game.isPlayer / validateShot /
// validatePlacement / canRematch all take the verified user id), so
// a watcher's shot, placement, forfeit or chat is refused or dropped
// exactly as a stranger's would be.
//
// Nothing a watcher can see is hidden from either player: a pool
// table has no private hand. Money is not shown - the seats sent to
// a watcher carry a name, an avatar, a cue skin and a rating, and
// no stake, balance or payout.
//
// This file is the pure part: finding the match and shaping the
// seats. It has no sockets and no database, so it runs in a test
// with two Maps. server.js does the friendship check (the database)
// and the room join (the socket).

/** Most watchers one match may have. */
export const MAX_WATCHERS = 20;

/**
 * The entry fee, in smallest units, from which a match counts
 * as high-stake and may be watched by anyone (WS5, 2026-12-12).
 * 1 USDT = 1,000,000 smallest units, so this is 100 USDT -
 * the Diamond tier floor (plan §3: Diamond 101+ USDT).
 * Below it, watching stays friends-only.
 */
export const HIGH_STAKE_MIN_ENTRY = 100_000_000;

export const WATCH_REFUSED = Object.freeze({
    INVALID_PLAYER: "INVALID_PLAYER",
    NOT_FRIENDS: "NOT_FRIENDS",
    NOT_PLAYING: "NOT_PLAYING",
    NOT_HIGH_STAKE: "NOT_HIGH_STAKE",
    YOUR_OWN_MATCH: "YOUR_OWN_MATCH",
    IN_A_MATCH: "IN_A_MATCH",
    FULL: "FULL",
    UNAVAILABLE: "UNAVAILABLE"
});

/**
 * The live match a player is seated in, or null. "Live" means the
 * server still holds its board and the game is not over.
 *
 * @param {string} userId
 * @param {{paidGameSessions: Map, poolGames: Map}} live
 * @returns {object|null} the session
 */
export function findLiveMatchOf(userId, { paidGameSessions, poolGames }) {

    if (typeof userId !== "string" || userId === "" ||
        !(paidGameSessions instanceof Map) || !(poolGames instanceof Map)) {
        return null;
    }

    for (const session of paidGameSessions.values()) {

        if (!session || !Array.isArray(session.players) ||
            !session.players.some((p) => p && p.userId === userId)) {
            continue;
        }

        const game = poolGames.get(session.matchId);

        if (!game || (game.rules && game.rules.gameOver === true)) {
            continue;
        }

        return session;

    }

    return null;

}

/** True while a player is seated at a live match. */
export function isPlayingLive(userId, live) {
    return findLiveMatchOf(userId, live) !== null;
}

/**
 * One seat as a watcher is told it: who, which seat, and how they
 * look. Named fields only - never the session's socket id, and
 * nothing about money.
 */
export function publicSeat(player) {

    return {
        userId: player.userId,
        seatNumber: player.seatNumber,
        username: typeof player.username === "string" ? player.username : null,
        avatar: typeof player.avatar === "string" ? player.avatar : null,
        cueSkin: typeof player.cueSkin === "string" ? player.cueSkin : null,
        rating: Number.isInteger(player.rating) ? player.rating : null
    };

}

/**
 * Everything except the friendship, decided from memory.
 *
 * @param {string} watcherId - the verified socket's user
 * @param {*} targetId - from the request
 * @param {{paidGameSessions: Map, poolGames: Map}} live
 * @returns {{ok: true, session: object}|{ok: false, reason: string}}
 */
export function watchVerdict(watcherId, targetId, live) {

    if (typeof watcherId !== "string" || typeof targetId !== "string" ||
        targetId === "" || targetId === watcherId) {
        return { ok: false, reason: WATCH_REFUSED.INVALID_PLAYER };
    }

    // Someone with a live match of their own has a table to be at.
    if (findLiveMatchOf(watcherId, live)) {
        return { ok: false, reason: WATCH_REFUSED.IN_A_MATCH };
    }

    const session = findLiveMatchOf(targetId, live);

    if (!session) {
        return { ok: false, reason: WATCH_REFUSED.NOT_PLAYING };
    }

    if (session.players.some((p) => p && p.userId === watcherId)) {
        return { ok: false, reason: WATCH_REFUSED.YOUR_OWN_MATCH };
    }

    return { ok: true, session };

}

/** True when a session's entry fee reaches the high-stake floor. */
export function isHighStakeSession(session) {

    return Boolean(session) &&
        Number.isFinite(session.entryFee) &&
        session.entryFee >= HIGH_STAKE_MIN_ENTRY;

}

/**
 * Watching a HIGH-STAKE match (WS5, plan §9): a live match
 * anyone may watch, no friendship needed - the point is
 * public proof that the match is real. The watcher still
 * cannot be seated anywhere, still cannot be a player in
 * the match, and still sees only what publicSeat shows: no
 * stake and no payout. A match below the floor is
 * refused NOT_HIGH_STAKE here; the friends-only verdict
 * above is the one that admits it.
 *
 * @param {string} watcherId - the verified socket's user
 * @param {*} targetId - from the request
 * @param {{paidGameSessions: Map, poolGames: Map}} live
 * @returns {{ok: true, session: object}|{ok: false, reason: string}}
 */
export function highStakeWatchVerdict(watcherId, targetId, live) {

    if (typeof watcherId !== "string" || typeof targetId !== "string" ||
        targetId === "" || targetId === watcherId) {
        return { ok: false, reason: WATCH_REFUSED.INVALID_PLAYER };
    }

    // Someone with a live match of their own has a table to be at.
    if (findLiveMatchOf(watcherId, live)) {
        return { ok: false, reason: WATCH_REFUSED.IN_A_MATCH };
    }

    const session = findLiveMatchOf(targetId, live);

    if (!session) {
        return { ok: false, reason: WATCH_REFUSED.NOT_PLAYING };
    }

    if (session.players.some((p) => p && p.userId === watcherId)) {
        return { ok: false, reason: WATCH_REFUSED.YOUR_OWN_MATCH };
    }

    if (!isHighStakeSession(session)) {
        return { ok: false, reason: WATCH_REFUSED.NOT_HIGH_STAKE };
    }

    return { ok: true, session };

}
