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
// chat:messageHidden carries a message id only - the id is
// already public (it is in the message shape), so removing a
// hidden message leaks nothing new.

export const CHAT_ROOM = "global-chat";

let io = null;

// Optional per-viewer block check, set once by server.js:
// (viewerUserId, authorUserId) => Promise<boolean>. Without
// it, an announcement is a plain room broadcast (the
// pre-2026-12-13 behaviour); with it, a viewer who blocked
// the author never hears that author's message live. The
// check lives here and not in the route because the route has
// no `io` - and the filter has to happen at emit time, per
// socket, since the public message shape carries no user id
// for a client to filter on. Single-node assumption: with no
// adapter, fetchSockets() sees every socket in the room; if
// the fetch fails, the announce falls back to a room
// broadcast rather than dropping the message.
let viewerBlockCheck = null;

// Step413: batch form - (authorUserId) => Promise<Set<viewerId>>
// of everyone who blocked the author, fetched in ONE query.
// Preferred over the per-socket check when registered.
let blockersOfCheck = null;

/** Called once by server.js. */
export function bind(server) {
    io = server || null;
    return Boolean(io);
}

/** Called once by server.js: the block predicate. */
export function setViewerBlockCheck(check) {
    viewerBlockCheck = typeof check === "function" ? check : null;
}

export function setBlockersOfCheck(check) {
    blockersOfCheck = typeof check === "function" ? check : null;
}

/** Test seam: forget the bound server. */
export function reset() {
    io = null;
    viewerBlockCheck = null;
    blockersOfCheck = null;
}

export function isBound() {
    return Boolean(io);
}

/**
 * A chat message was accepted. Every socket in the global
 * room hears it, including the sender (the sender's own
 * client does not render optimistically - what it shows is
 * what the server accepted) - EXCEPT a viewer who blocked
 * the author, when a block check is registered and the author
 * is known. System lines and challenge cards carry no author
 * (authorUserId null), so they always reach the whole room:
 * a challenge card is server speech about a public board, not
 * the blocked player's speech.
 *
 * The per-socket fan-out is fire-and-forget: the return stays
 * a plain boolean (true when an emit was attempted), so a
 * missed announcement can never fail a post - the database
 * is the source of truth and every client refetches on entry.
 *
 * @param {object} message - the public message shape
 * @param {object} [options]
 * @param {string} [options.authorUserId] - internal only,
 *   never part of the payload
 * @returns {boolean} whether anything was emitted
 */
export function announceChatMessage(message, { authorUserId } = {}) {
    if (!io) {
        return false;
    }
    if (!authorUserId || (!viewerBlockCheck && !blockersOfCheck)) {
        io.to(CHAT_ROOM).emit("chat:message", message);
        return true;
    }
    // Per-socket emit, skipping viewers who blocked the
    // author. Any failure falls back to a room broadcast:
    // showing a message to one extra viewer is better than
    // dropping it for the whole room.
    (async () => {
        try {
            const sockets = await io.in(CHAT_ROOM).fetchSockets();
            if (blockersOfCheck) {
                const blockers = await blockersOfCheck(authorUserId);
                for (const socket of sockets) {
                    const viewerId = socket.data && socket.data.userId;
                    if (viewerId && blockers.has(String(viewerId))) {
                        continue;
                    }
                    socket.emit("chat:message", message);
                }
                return;
            }
            for (const socket of sockets) {
                const viewerId = socket.data && socket.data.userId;
                if (viewerId &&
                    await viewerBlockCheck(viewerId, authorUserId)) {
                    continue;
                }
                socket.emit("chat:message", message);
            }
        } catch (error) {
            console.error(
                "[chat] per-viewer announce failed, broadcasting: " +
                (error && error.message));
            io.to(CHAT_ROOM).emit("chat:message", message);
        }
    })();
    return true;
}

/**
 * A message was auto-hidden by reports. Every socket in the
 * room hears it so a client that already rendered the message
 * removes it; a client that never saw it ignores the id.
 *
 * @param {string} messageId
 * @returns {boolean} whether anything was emitted
 */
export function announceMessageHidden(messageId) {
    if (!io) {
        return false;
    }
    io.to(CHAT_ROOM).emit("chat:messageHidden", { id: messageId });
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
