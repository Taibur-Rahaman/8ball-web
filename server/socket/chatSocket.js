import { CHAT_ROOM, announceChatMessage } from "../net/chatNotifier.js";

// ============================================================
// GLOBAL CHAT SOCKET (2026-12-12, Phase 1)
// ============================================================
//
// Bound per connection inside server.js, next to the
// tournament subscribe handlers. Identity comes from the
// verified handshake (socket.data.userId) - exactly like the
// money-path handlers - never from the event payload.
//
//   client -> server
//     chat:join            join the global room, get history
//     chat:send {text}     post one message
//   server -> client
//     chat:history {messages, slowMode}
//     chat:message {id, username, body, kind, createdAt}
//     chat:messageHidden {id}   a message was auto-hidden
//     chat:error {error, retryAfterMs?}
//     chat:slowMode {slowMode}
//
// A message is rendered only after the server accepts it:
// the sender hears its own message back through the room
// announcement, like everyone else. A refused message is
// never broadcast - a muted player's text dies here, on the
// server, and costs nobody a render. History is fetched for
// the joining viewer, so a blocked author's messages never
// reach them; a live message is filtered per socket by the
// notifier, for the same reason.

export function registerChatSocket(socket, { chatService, getOnlineCount = null }) {
    if (!chatService) {
        throw new Error("registerChatSocket needs a chatService.");
    }

    socket.join(CHAT_ROOM);

    socket.on("chat:join", async () => {
        try {
            const history = await chatService.listRecent({
                viewerId: socket.data.userId
            });
            const onlineCount =
                typeof getOnlineCount === "function"
                    ? getOnlineCount() : null;
            socket.emit("chat:history", {
                messages: history.messages,
                slowMode: history.slowMode,
                canPost: history.canPost,
                minLevel: history.minLevel,
                level: history.level,
                onlineCount: Number.isInteger(onlineCount) &&
                        onlineCount >= 0 ? onlineCount : null
            });
        } catch (error) {
            console.error(
                "[chat] history failed for user=" +
                `${socket.data.userId}: ${error.message}`);
            socket.emit("chat:history", { messages: [], slowMode: false });
        }
    });

    socket.on("chat:send", async (data) => {
        try {
            const result = await chatService.postMessage({
                userId: socket.data.userId,
                text: data && data.text,
                kind: data && data.kind
            });
            if (!result.ok) {
                socket.emit("chat:error", {
                    error: result.error,
                    retryAfterMs: result.retryAfterMs
                });
                return;
            }
            // Announced to the whole room, sender included -
            // except a viewer who blocked this author (the
            // notifier filters per socket; the author id is
            // internal and never part of the payload).
            announceChatMessage(result.message, {
                authorUserId: socket.data.userId
            });
        } catch (error) {
            console.error(
                "[chat] send failed for user=" +
                `${socket.data.userId}: ${error.message}`);
            socket.emit("chat:error", { error: "UNAVAILABLE" });
        }
    });
}

export default registerChatSocket;
