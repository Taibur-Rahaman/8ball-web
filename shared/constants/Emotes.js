// ============================================================
// QUICK CHAT - the only things one player can say to another
// ============================================================
//
// Fixed phrases + emoji (Wave24-A). A player picks one; the SERVER relays its id
// (never its words) to the two players at the table, and each
// client prints its own copy of the phrase for that id. There is no
// free text anywhere on the path, so there is nothing abusive to
// type, nothing to filter and nothing to moderate.
//
// Sir, 22 Dec 2026 (Batch G): during a game, opponent chat is
// these preset templates + emoji ONLY - no custom/free-text
// message, whoever the opponent is. That supersedes the 17 Dec
// friend/clubmate in-match typing exception. Friend DMs, club
// chat and World chat outside a match are separate and unchanged.
//
// Shared by the server (which accepts only these ids) and the
// client (which shows only these phrases). Adding a phrase here is
// the only way to add one.

export const EMOTES = Object.freeze([
    // Step446 Sir presets, his order.
    Object.freeze({ id: "niceplay", text: "Nice play" }),
    Object.freeze({ id: "excellent", text: "Excellent shot" }),
    Object.freeze({ id: "gl", text: "Good luck" }),
    Object.freeze({ id: "nice", text: "Nice shot" }),
    Object.freeze({ id: "unlucky", text: "Unlucky" }),
    Object.freeze({ id: "oops", text: "Oops" }),
    Object.freeze({ id: "thanks", text: "Thanks" }),
    Object.freeze({ id: "gg", text: "Good game" }),
    // Wave24-A emoji quick chat: same id-only relay, the
    // glyph is this file's copy, never a payload string.
    Object.freeze({ id: "clap", text: "👏" }),
    Object.freeze({ id: "fire", text: "🔥" }),
    Object.freeze({ id: "laugh", text: "😅" }),
    Object.freeze({ id: "ball", text: "🎱" })
]);

/**
 * In-match free-typing rule (Sir, 22 Dec 2026): NEVER. Preset
 * phrases + emoji only during a game - seated or watching,
 * friend, clubmate or stranger. The argument shape is kept so
 * existing callers keep working; no combination grants typing.
 * Pure and shared: the client hides the input with it, the
 * server refuses with it - the server's copy is the authority.
 * (Friend/club/World free typing OUTSIDE a match does not use
 * this function and is unchanged.)
 */
export function matchFreeTextAllowed(_relation) {
    // { seated, watcher, isFriend, isClubmate } - none of it
    // grants typing during a game any more.
    return false;
}

/** Clean refusal for any typed in-match message. */
export const MATCH_CHAT_REJECTED_REASON = "PRESET_ONLY";
export const MATCH_CHAT_REJECTED_MESSAGE =
    "In-match chat is preset phrases and emoji only.";

/**
 * Legacy export: the pre-22-Dec typed-message cap. The server
 * no longer accepts typed match messages at any length; this
 * stays only until the client input row that imports it is
 * removed (Batch F, EmoteBar.js).
 */
export const MATCH_CHAT_MAX_BODY = 120;

/** One phrase per player per this long. The server enforces it. */
export const EMOTE_COOLDOWN_MS = 3000;

/** @returns {{id: string, text: string}|null} */
export function findEmote(id) {

    if (typeof id !== "string") {
        return null;
    }

    return EMOTES.find((emote) => emote.id === id) || null;

}

/**
 * May this player say something now? Pure: the caller keeps
 * `lastAt` (the server on the socket, the client on the bar).
 */
export function emoteAllowed(lastAt, now) {
    return !Number.isFinite(lastAt) || now - lastAt >= EMOTE_COOLDOWN_MS;
}
