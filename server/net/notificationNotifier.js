import { NOTIFICATION_KINDS } from "../services/NotificationService.js";

// ============================================================
// NOTIFICATION NOTIFIER - one seam for live delivery
// ============================================================
//
// Same pattern as chatNotifier / tournamentNotifier: a REST
// route or a service hook has no `io` of its own, and
// importing server.js to get one would be circular - server.js
// imports the routes - and would make the routes unimportable
// by a test, since server.js binds a port at module scope.
//
// So server.js pushes `io` in here once at startup, and
// anything that needs to tell one player something asks this
// module. Each player has a room of their own - userRoom() -
// which server.js joins every authenticated socket to on
// connect, so a notification reaches every tab that player
// has open and nobody else's.
//
// ---- SILENT WHEN UNBOUND ----
// Unbound, announceNotification is a no-op that returns false.
// A test importing the routes gets no emits and no crash, and
// a missed announcement can never fail a join, a start or a
// turn: the database is the source of truth and every client
// refetches on entry.
//
// ---- WHAT LEAVES HERE ----
// The public notification shape only: id, kind, title, body,
// challengeId, matchId, readAt, createdAt. No user id, no
// hidden point, no balance, nothing from the wallet.

let io = null;

/** The per-player room: one socket per tab, all of them hear it. */
export function userRoom(userId) {
    return `user:${userId}`;
}

/** Called once by server.js. */
export function bind(server) {
    io = server || null;
    return Boolean(io);
}

/** Test seam: forget the bound server. */
export function reset() {
    io = null;
}

export function isBound() {
    return Boolean(io);
}

/**
 * A notification was stored for one player. They hear it live
 * on every open tab; a player who missed it refetches the list
 * on entry.
 *
 * @param {string} userId - the recipient
 * @param {object} notification - the public notification shape
 * @returns {boolean} whether anything was emitted
 */
export function announceNotification(userId, notification) {
    if (!io || !userId || !notification) {
        return false;
    }
    if (!Object.values(NOTIFICATION_KINDS).includes(notification.kind)) {
        return false;
    }
    io.to(userRoom(userId)).emit("notification:new", notification);
    return true;
}
