// ============================================================
// MATCH CHAT POLICY (Batch G, Sir 2026-12-22)
// ============================================================
//
// Server authority for in-match chat: preset phrase + emoji
// ids ONLY (shared/constants/Emotes.js), whoever the opponent
// is - friend, clubmate or stranger, seated or watching. No
// custom/free-text message during a game. This supersedes the
// Wave24-A (17 Dec) friend/clubmate typing exception, so the
// relation query that fed it is gone: relation no longer
// grants anything at the table.
//
// Friend DMs, club chat and World chat OUTSIDE a match are
// separate services (DirectMessageService, ClubService,
// ChatService) and keep free typing unchanged.
//
// The socket handlers in server.js own seating/watching and
// the cooldown; this module owns the preset-only verdict so
// it can be unit-tested without binding a port.

import {
    matchFreeTextAllowed,
    MATCH_CHAT_REJECTED_REASON,
    MATCH_CHAT_REJECTED_MESSAGE
} from "../../shared/constants/Emotes.js";

export { matchFreeTextAllowed };

/** The clean error a typed in-match message gets back. */
export const MATCH_CHAT_REJECTION = Object.freeze({
    reason: MATCH_CHAT_REJECTED_REASON,
    message: MATCH_CHAT_REJECTED_MESSAGE
});

// Step460E: a seated/watching sender whose preset is not
// relayed is told why, sender only. These used to be silent
// drops, so the tap looked dead and nothing said the
// message had not gone. A stranger naming a match still
// gets silence (match ids cannot be probed) - that gate is
// in server.js, before either of these can be reached.
export const MATCH_CHAT_COOLDOWN_REJECTION = Object.freeze({
    reason: "COOLDOWN",
    message: "Wait a moment\u2026"
});
export const MATCH_CHAT_UNKNOWN_REJECTION = Object.freeze({
    reason: "UNKNOWN_PRESET",
    message: "Not a preset message."
});

// Fields a client might smuggle typed words in under. A preset
// payload is { matchId, id } and nothing else; any of these
// carrying a value makes the whole payload a typed message,
// even alongside a valid preset id.
const FREE_TEXT_FIELDS = Object.freeze(["text", "message", "body"]);

/** Does this payload carry typed words, under any field name? */
export function matchChatHasFreeText(data) {
    if (!data || typeof data !== "object") {
        return false;
    }
    return FREE_TEXT_FIELDS.some((field) => {
        const value = data[field];
        return value !== undefined && value !== null && value !== "";
    });
}
