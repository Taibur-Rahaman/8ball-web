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
// Shared by the server (which accepts only these ids) and the
// client (which shows only these phrases). Adding a phrase here is
// the only way to add one.

export const EMOTES = Object.freeze([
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
 * Wave24-A in-match free-typing rule (Sir, 17 Dec): phrase +
 * emoji for everyone; free typing ONLY against a friend or
 * clubmate. Watchers never free-type (coaching channel).
 * Pure and shared: the client hides the input with it, the
 * server refuses with it - the server's copy is the authority.
 */
export function matchFreeTextAllowed({
    seated = false, watcher = false,
    isFriend = false, isClubmate = false
} = {}) {
    return seated === true && watcher !== true &&
        (isFriend === true || isClubmate === true);
}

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
