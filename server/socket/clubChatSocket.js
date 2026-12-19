import { clubChatRoom } from "../net/clubChatNotifier.js";

// ============================================================
// CLUB CHAT SOCKET (Steps 191, 195, 2026-12-19)
// ============================================================
//
// The minimal club room join the live announces need.
// Club chat itself is still REST (history on open, post
// then refetch - ClubService); the live events are
// clubChat:message (Step 195, announced by the post route)
// and clubChat:messageHidden (Step 191, announced by the
// report route), both through clubChatNotifier, which
// re-verifies membership - and, for a message, the
// viewer's block list - per socket at emit time. This
// handler exists so a socket can be in the room those
// announcements target.
//
// Bound per connection inside server.js, next to
// registerChatSocket. Identity comes from the verified
// handshake (socket.data.userId) - exactly like the Global
// Chat handlers - never from the event payload. The client
// names a club; the SERVER decides whether this player may
// hear that club's chat, through the same membership gate
// history/post/report use (ClubService.canUseClubChat over
// _chatGate, club_members when Postgres-backed).
//
//   client -> server
//     clubChat:join  {clubId}   ask to hear this club
//     clubChat:leave {clubId}   stop hearing it
//   server -> client
//     clubChat:joined {clubId, joined}
//     clubChat:message {clubId, message}   (notifier)
//     clubChat:messageHidden {clubId, id}  (notifier)
//
// A refused join answers joined:false and nothing else -
// the same answer for a club that does not exist and a club
// the player is not in, so the socket cannot be used to
// probe which clubs exist. A refused socket never enters
// the room and receives no club event of any kind.

export function registerClubChatSocket(socket, { clubService }) {
    if (!clubService ||
        typeof clubService.canUseClubChat !== "function") {
        throw new Error(
            "registerClubChatSocket needs a clubService.");
    }

    socket.on("clubChat:join", async (data) => {
        const clubId = data && data.clubId;
        if (typeof clubId !== "string" || clubId === "") {
            socket.emit("clubChat:joined",
                { clubId: null, joined: false });
            return;
        }
        let allowed = false;
        try {
            allowed = await clubService.canUseClubChat(
                clubId, socket.data.userId);
        } catch (error) {
            console.error(
                "[club-chat] join gate failed for user=" +
                `${socket.data.userId}: ${error.message}`);
            allowed = false;
        }
        if (allowed) {
            socket.join(clubChatRoom(clubId));
        }
        socket.emit("clubChat:joined",
            { clubId, joined: Boolean(allowed) });
    });

    socket.on("clubChat:leave", (data) => {
        const clubId = data && data.clubId;
        if (typeof clubId === "string" && clubId !== "") {
            socket.leave(clubChatRoom(clubId));
        }
    });
}

export default registerClubChatSocket;
