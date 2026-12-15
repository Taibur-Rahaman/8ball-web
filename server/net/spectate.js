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
//
// §9 FINISH (2026-12-15): the lobby's public Watch strip lists
// live high-stake matches from here (listPublicWatchMatches), a
// watcher may join by matchId as well as by a friend's userId,
// both seats are masked for a watcher (decision #12: to a watcher
// BOTH seats are opponents, so the full name never crosses the
// wire).
//
// Wave 5 (2026-12-15): the broadcast delay is real. Watchers
// join a separate watcher room and every match broadcast is
// re-emitted to them - sanitized, and queued behind the
// configured delay - by net/spectateBroadcast.js, which owns
// the delay config (platform_config, shipped OFF). This file
// stays the pure admission/seat half; it only re-exports the
// delay default/resolution so existing readers keep one
// import site.

import { maskUsername } from "../../shared/identity/maskUsername.js";
import {
    partnerBadgeLabel
} from "../../shared/identity/partnerBadge.js";
import {
    delaySecondsForSession
} from "./spectateBroadcast.js";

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

/**
 * Broadcast delay for watched matches (anti-ghosting),
 * Wave 5: the buffer lives in net/spectateBroadcast.js
 * (separate watcher room, queued sanitized re-emit, delayed
 * join snapshot). The config is platform_config
 * `spectate_broadcast_delay` -
 * { seconds, practiceSeconds, friendlySeconds } - and the
 * shipped default is OFF (all zero): watchers are live,
 * exactly as before, until Sir decides a delay and an admin
 * stores it. spectate:joined states the delay the watcher
 * is actually under for THAT match.
 */
export {
    DEFAULT_SPECTATE_BROADCAST_DELAY as SPECTATE_BROADCAST_DELAY,
    delaySecondsForSession
} from "./spectateBroadcast.js";

/**
 * The delay a watcher of this session is under right now,
 * in seconds. No config / no session reads as OFF - the
 * shipped state - never a guessed delay.
 */
export function broadcastDelaySeconds(config, session) {
    return delaySecondsForSession(config, session);
}

/** Most matches the lobby's public Watch strip lists at once. */
export const MAX_PUBLIC_WATCH_MATCHES = 12;

export const WATCH_REFUSED = Object.freeze({
    INVALID_PLAYER: "INVALID_PLAYER",
    NOT_FRIENDS: "NOT_FRIENDS",
    // Section 9 opt-out (2026-12-15): a seated player turned
    // "Allow friends to watch" off in Settings. Friend
    // admission only; public high-stake listing unchanged.
    WATCH_DISABLED: "WATCH_DISABLED",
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
        // Masked here, server-side (decision #12): to a watcher
        // both seats are opponents, so neither full name is sent.
        // A friend watching a friend sees the same masked seat;
        // the friends list itself keeps full names, as before.
        username: maskUsername(player.username) || null,
        avatar: typeof player.avatar === "string" ? player.avatar : null,
        cueSkin: typeof player.cueSkin === "string" ? player.cueSkin : null,
        rating: Number.isInteger(player.rating) ? player.rating : null,
        // Partner mark (plan §8, Wave 4): partial disclosure
        // beside the masked seat name. Inert while nobody is
        // marked - ordinary seats read player / null, no chip.
        accountType: player.accountType === "influencer"
            ? "influencer"
            : "player",
        partnerBadge: partnerBadgeLabel(player),
        // Featured badge (plan §3, Wave 7): the seat's slot-1
        // badge id, chipped beside the masked name on the
        // lobby Watch strip. Cosmetic, public everywhere else
        // (leaderboard, friends, chat); the masked name above
        // is unchanged. Anything not badge-id-shaped is none;
        // the client paints only catalogue ids regardless.
        featuredBadge: typeof player.featuredBadge === "string" &&
            /^[a-z0-9-]{1,64}$/.test(player.featuredBadge)
            ? player.featuredBadge
            : null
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

/**
 * The live session with this match id, or null. Same "live"
 * rule as findLiveMatchOf: the board is held and not over.
 */
export function findLiveSessionById(matchId, { paidGameSessions, poolGames } = {}) {

    if (typeof matchId !== "string" || matchId === "" ||
        !(paidGameSessions instanceof Map) || !(poolGames instanceof Map)) {
        return null;
    }

    const session = paidGameSessions.get(matchId);

    if (!session || !Array.isArray(session.players) ||
        session.players.length !== 2) {
        return null;
    }

    const game = poolGames.get(session.matchId);

    if (!game || (game.rules && game.rules.gameOver === true)) {
        return null;
    }

    return session;

}

/**
 * Watching by match id - the lobby Watch strip's way in. The
 * friendship question is still the database's (server.js asks
 * it of either seat below the high-stake floor); everything
 * decidable from memory is decided here, exactly as
 * watchVerdict decides it for a friend's userId.
 */
export function watchMatchVerdict(watcherId, matchId, live) {

    if (typeof watcherId !== "string" || typeof matchId !== "string" ||
        matchId === "") {
        return { ok: false, reason: WATCH_REFUSED.INVALID_PLAYER };
    }

    if (findLiveMatchOf(watcherId, live)) {
        return { ok: false, reason: WATCH_REFUSED.IN_A_MATCH };
    }

    const session = findLiveSessionById(matchId, live);

    if (!session) {
        return { ok: false, reason: WATCH_REFUSED.NOT_PLAYING };
    }

    if (session.players.some((p) => p && p.userId === watcherId)) {
        return { ok: false, reason: WATCH_REFUSED.YOUR_OWN_MATCH };
    }

    return { ok: true, session };

}

/**
 * How many of these sockets are watching this match. Pure over
 * the socket-shaped objects server.js fetches from the room;
 * a seated player's socket carries no `watching`, so players
 * never count themselves.
 */
export function countWatchers(sockets, matchId) {

    if (!Array.isArray(sockets) || typeof matchId !== "string") {
        return 0;
    }

    return sockets.filter((s) =>
        s && s.data && s.data.watching === matchId).length;

}

/**
 * One match as the lobby's public Watch strip is told it:
 * the masked seats, the venue's entry fee (the public figure
 * printed on every venue card - it is what makes the match
 * listable at all, and it is neither a balance nor a payout),
 * and how many are already watching. Nothing else.
 */
export function publicWatchMatch(session, watcherCount = 0) {

    return {
        matchId: session.matchId,
        mode: typeof session.mode === "string" ? session.mode : null,
        entryFeeUnits: Number.isFinite(session.entryFee)
            ? session.entryFee
            : null,
        players: session.players.map(publicSeat),
        watcherCount: Number.isInteger(watcherCount) && watcherCount > 0
            ? watcherCount
            : 0,
        full: watcherCount >= MAX_WATCHERS
    };

}

/**
 * The lobby strip's list: live matches at or above the
 * high-stake floor, biggest table first, capped. Below the
 * floor a match is friends-only and is NEVER listed - listing
 * it would advertise a table a stranger may not watch, and
 * name its seats to people with no right to them.
 *
 * @param {{paidGameSessions: Map, poolGames: Map}} live
 * @param {Map<string, number>} [watcherCounts] - matchId -> watchers
 */
export function listPublicWatchMatches(live, watcherCounts = new Map()) {

    if (!live || !(live.paidGameSessions instanceof Map)) {
        return [];
    }

    const counts = watcherCounts instanceof Map
        ? watcherCounts
        : new Map();

    return [...live.paidGameSessions.values()]
        .filter((session) => session &&
            isHighStakeSession(session) &&
            findLiveSessionById(session.matchId, live) === session)
        .sort((a, b) => b.entryFee - a.entryFee)
        .slice(0, MAX_PUBLIC_WATCH_MATCHES)
        .map((session) => publicWatchMatch(
            session, counts.get(session.matchId) || 0));

}
