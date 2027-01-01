// ============================================================
// CLUB CHAT NOTIFIER - live message + auto-hide announce
// (Steps 191, 195)
// ============================================================
//
// Same pattern as chatNotifier / notificationNotifier: the
// REST club-chat routes (POST /api/clubs/:id/chat and
// POST /api/clubs/:id/chat/:messageId/report) have no `io`
// of their own, and importing server.js to get one would be
// circular. server.js pushes `io` in here once at startup;
// the routes ask this module to announce.
//
// ---- WHO HEARS IT ----
// One room per club - clubChatRoom() - which a socket joins
// only through server/socket/clubChatSocket.js, where the
// membership gate runs server-side against the verified
// handshake identity. A non-member never enters the room and
// hears nothing: no message id, no club activity, no hint
// the message existed.
//
// Join-time membership is not the whole story: a member who
// leaves or is kicked after joining would still sit in the
// room until disconnect. So server.js also registers a
// membership check here, and the announce re-verifies every
// socket in the room at emit time, skipping anyone who is
// no longer a member. Hides are rare (three distinct
// reporters), so the per-socket check costs nothing that
// matters. Single-node assumption, like chatNotifier: with
// no adapter, fetchSockets() sees every socket in the room.
// Both announces FAIL CLOSED, unlike Global Chat's
// broadcast fallback: club speech is members-only, so a
// check that cannot run emits nothing to that socket
// rather than risk telling a non-member (or a viewer who
// blocked the author) - the history fetch on next entry
// is member-gated and block-filtered anyway, which was
// the pre-live delivery path. The new-message announce
// (Step 195) is stricter still: without BOTH checks
// registered it emits nothing at all, because a plain
// room broadcast could reach a departed member still
// seated in the room or a viewer who blocked the author.
//
// ---- SILENT WHEN UNBOUND ----
// Unbound, announceClubMessageHidden is a no-op that returns
// false. A test importing the routes gets no emits and no
// crash, and a missed announcement can never fail a report:
// the store is the source of truth and every client
// refetches history on entry.
//
// ---- WHAT LEAVES HERE ----
// A hide is { clubId, id } only. A new message is
// { clubId, message }, where message is rebuilt here field
// by field as exactly the public shape history already
// exposes (ChatService publicMessage: id, username, body,
// kind, createdAt, featuredBadge) - even if a caller handed
// in more, nothing else can ride along. The club id is one
// the recipient already belongs to. No user id, no
// reporter, no hidden point, no balance, nothing from the
// wallet - the same allowlist discipline as chat:message /
// chat:messageHidden, scoped to the club. The author's
// user id is an internal argument only (the block check
// needs it; the public shape carries none for a client to
// filter on) and never enters the payload.

import { displayUid } from "../../shared/identity/publicUid.js";
let io = null;

// Optional membership check, set once by server.js:
// (clubId, userId) => Promise<boolean>. Without it the
// announce is a plain room broadcast (room entry was still
// membership-gated at join); with it, a socket whose player
// has left or been kicked since joining is skipped.
let membershipCheck = null;

// Optional per-viewer block check, set once by server.js:
// (viewerUserId, authorUserId) => Promise<boolean> - the
// same chatService.isBlocked predicate Global Chat's
// chatNotifier uses, over the one chat_blocks list for the
// whole game (Step 186), so a player blocked in Global
// Chat is filtered live in club chat too, exactly as
// club history already filters them (listChat). Without
// it, announceClubMessage emits nothing (fail closed).
let viewerBlockCheck = null;

/** The per-club room: members' sockets only, gated at join. */
export function clubChatRoom(clubId) {
    return `club-chat:${clubId}`;
}

/** Called once by server.js. */
export function bind(server) {
    io = server || null;
    return Boolean(io);
}

/** Called once by server.js: the membership predicate. */
export function setMembershipCheck(check) {
    membershipCheck = typeof check === "function" ? check : null;
}

/** Called once by server.js: the block predicate. */
export function setViewerBlockCheck(check) {
    viewerBlockCheck = typeof check === "function" ? check : null;
}

/** Test seam: forget the bound server and the checks. */
export function reset() {
    io = null;
    membershipCheck = null;
    viewerBlockCheck = null;
}

export function isBound() {
    return Boolean(io);
}

/**
 * A club message was auto-hidden by reports. Every socket
 * in the club's room whose player is still a member hears
 * it, so a client that already rendered the message removes
 * it live; a client that never saw it ignores the id.
 *
 * The per-socket fan-out is fire-and-forget: the return
 * stays a plain boolean (true when an emit was attempted),
 * so a missed announcement can never fail a report.
 *
 * @param {string} clubId
 * @param {string} messageId - the public message id
 * @returns {boolean} whether anything was emitted
 */
export function announceClubMessageHidden(clubId, messageId) {
    if (!io ||
        typeof clubId !== "string" || clubId === "" ||
        typeof messageId !== "string" || messageId === "") {
        return false;
    }
    const payload = { clubId, id: messageId };
    if (!membershipCheck) {
        io.to(clubChatRoom(clubId))
            .emit("clubChat:messageHidden", payload);
        return true;
    }
    // Per-socket emit, skipping anyone no longer a member.
    // Fail closed: a check that cannot run emits nothing -
    // telling a non-member is the one outcome to avoid, and
    // the next history fetch excludes the message anyway.
    (async () => {
        try {
            const sockets = await io.in(clubChatRoom(clubId))
                .fetchSockets();
            for (const socket of sockets) {
                const userId = socket.data && socket.data.userId;
                if (!userId ||
                    !await membershipCheck(clubId, userId)) {
                    continue;
                }
                socket.emit("clubChat:messageHidden", payload);
            }
        } catch (error) {
            console.error(
                "[club-chat] hide announce failed, emitting " +
                "nothing (history fetch still excludes it): " +
                (error && error.message));
        }
    })();
    return true;
}

/**
 * A club message was accepted (Step 195). Every socket in
 * the club's room whose player is STILL a member hears it
 * live - including the author, mirroring Global Chat: the
 * author's other surface/device hears it too, and the
 * posting client dedupes by message id against its
 * post-response refetch, so no line ever doubles. A viewer
 * who blocked the author never hears it (the history read
 * filters the same way, in listChat). System lines carry
 * no author, so no block check applies to them - the
 * server-speech rule, as in Global Chat.
 *
 * Fail closed throughout: no membership check, or an
 * author with no block check, emits nothing; a check that
 * throws skips that socket only. There is deliberately no
 * room-broadcast fallback (Global Chat has one; club
 * speech is members-only, so the fallback could tell a
 * departed member or a blocking viewer). The fan-out is
 * fire-and-forget: the return stays a plain boolean (true
 * when an emit was attempted), so a missed announcement
 * can never fail a post - history is the source of truth.
 *
 * @param {string} clubId
 * @param {object} message - the public message shape
 * @param {object} [options]
 * @param {string} [options.authorUserId] - internal only,
 *   never part of the payload
 * @returns {boolean} whether anything was emitted
 */
export function announceClubMessage(clubId, message,
    { authorUserId } = {}) {
    if (!io ||
        typeof clubId !== "string" || clubId === "" ||
        !message || typeof message !== "object" ||
        typeof message.id !== "string" || message.id === "" ||
        typeof message.body !== "string" ||
        !membershipCheck ||
        (authorUserId && !viewerBlockCheck)) {
        return false;
    }
    // Rebuilt field by field: exactly the history shape,
    // whatever the caller handed in.
    const payload = {
        clubId,
        message: {
            id: message.id,
            username: typeof message.username === "string"
                ? message.username : null,
            // Step455D/502: author public UID, display
            // form XXXX-XXXX only (canonical also accepted
            // and re-formatted). Field order matches
            // ChatService publicMessage (announced message
            // equals the history row).
            publicUid: displayUid(message.publicUid),
            body: message.body,
            kind: typeof message.kind === "string" &&
                    message.kind !== ""
                ? message.kind : "message",
            createdAt: message.createdAt ?? null,
            featuredBadge:
                typeof message.featuredBadge === "string"
                    ? message.featuredBadge : null,
            // Step464: same avatar/rating history carries.
            avatar: typeof message.avatar === "string" &&
                    /^[a-z0-9-]{1,32}$/.test(message.avatar)
                ? message.avatar : null,
            rating: Number.isFinite(message.rating)
                ? message.rating : null
        }
    };
    (async () => {
        let sockets;
        try {
            sockets = await io.in(clubChatRoom(clubId))
                .fetchSockets();
        } catch (error) {
            console.error(
                "[club-chat] message announce failed, " +
                "emitting nothing (history fetch still " +
                "delivers it): " + (error && error.message));
            return;
        }
        for (const socket of sockets) {
            try {
                const viewerId =
                    socket.data && socket.data.userId;
                if (!viewerId ||
                    !await membershipCheck(clubId, viewerId)) {
                    continue;
                }
                if (authorUserId && viewerId !== authorUserId &&
                    await viewerBlockCheck(
                        viewerId, authorUserId)) {
                    continue;
                }
                socket.emit("clubChat:message", payload);
            } catch (error) {
                // Fail closed for this socket only; the
                // rest of the room still hears it.
                console.error(
                    "[club-chat] message announce skipped " +
                    "one socket: " + (error && error.message));
            }
        }
    })();
    return true;
}
