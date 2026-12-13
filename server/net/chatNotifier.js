import { CHAT_CHANNEL_GLOBAL } from "../services/ChatService.js";

// ============================================================
// CHAT NOTIFIER - one seam for route-originated chat events
// ============================================================
//
// Same pattern as tournamentNotifier: a REST route (POST
// /api/chat/global) has no `io` of its own, and importing
// server.js to get one would be circular - server.js imports
// the routes - and would make the routes unimportable by a
// test, since server.js binds a port at module scope.
//
// So server.js pushes `io` in here once at startup, and
// anything that needs to announce a chat message asks this
// module.
//
// ---- SILENT WHEN UNBOUND ----
// Unbound, announceChatMessage is a no-op that returns false.
// A test importing the routes gets no emits and no crash, and
// a missed announcement can never fail a post: the database
// is the source of truth and every client refetches on entry.
//
// ---- WHAT LEAVES HERE ----
// The public message shape only: id, username, body, kind,
// createdAt. No user id, no balance, nothing from the wallet.

export const CHAT_ROOM = "global-chat";

let io = null;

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
 * A chat message was accepted. Every socket in the global
 * room hears it, including the sender (the sender's own
 * client does not render optimistically - what it shows is
 * what the server accepted).
 *
 * @param {object} message - the public message shape
 * @returns {boolean} whether anything was emitted
 */
export function announceChatMessage(message) {
    if (!io) {
        return false;
    }
    io.to(CHAT_ROOM).emit("chat:message", message);
    return true;
}

/**
 * Slow mode was toggled by an admin. Clients show the new
 * limit on their next send; the server enforces it from the
 * moment the toggle lands, so a client that missed this is
 * still rate-limited correctly.
 *
 * @param {boolean} enabled
 * @returns {boolean} whether anything was emitted
 */
export function announceSlowMode(enabled) {
    if (!io) {
        return false;
    }
    io.to(CHAT_ROOM).emit("chat:slowMode", { slowMode: Boolean(enabled) });
    return true;
}
