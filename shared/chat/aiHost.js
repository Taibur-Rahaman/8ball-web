// ============================================================
// AI HOST IDENTITY (Step456B, cycle24 batch B)
// ============================================================
//
// Global/World chat has exactly ONE automated host. This
// module is the single source of its identity, shared by the
// server (which posts as it) and the client (which badges
// it), so the two can never drift into two names.
//
// ---- WHY THIS CANNOT BE IMPERSONATED ----
// A host row is server speech: kind 'system', user_id null,
// username AI_HOST_NAME. Players can never post kind
// 'system' (ChatService.postMessage refuses it), and the
// name carries a space, which the username pattern
// (/^[A-Za-z0-9_]{3,30}$/) refuses at registration - so no
// player account can ever hold this name either. The public
// shape also carries aiHost:true, derived server-side from
// exactly that kind+name pair (ChatService.publicMessage);
// isAiHostMessage below is the client mirror and still
// requires the system kind, so a player message that merely
// copies the name in text never earns the badge.
//
// The host is NOT a player: it has no account, no UID, no
// rating, no wallet, and it is never counted in any online
// count. It never uses a human name.

export const AI_HOST_NAME = "8Ball Host";
export const AI_HOST_BADGE = "AI HOST";

/** Whether a public chat message is the AI Host speaking.
 *  Pure; shared by client rendering and tests. */
export function isAiHostMessage(message) {
    return Boolean(message) &&
        message.kind === "system" &&
        message.username === AI_HOST_NAME;
}
