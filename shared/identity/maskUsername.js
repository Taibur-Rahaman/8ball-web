// ============================================================
// USERNAME MASKING - co-founder decision 12 (2026-12-13)
// ============================================================
//
// During play the opponent is shown as the first three
// characters of their username plus "###" ("RahimRocks42" ->
// "Rah###"). The player's own name is never masked, and neither
// is any name outside a match: global chat, the leaderboard,
// friends and profiles keep full usernames. This module only
// knows HOW to mask; each display surface decides WHETHER the
// name in front of it is an in-match opponent.
//
// Display only. Server identity data (user ids, seat maps,
// settlement payloads) is untouched - masking happens where a
// name is drawn, never where it is stored or sent.
//
// ---- THE EDGE CASES, DECIDED ONCE ----
//
//   short names    A name of three characters or fewer would be
//                  revealed whole by "first three + ###", which
//                  is no mask at all, so only its first
//                  character shows: "Rah" -> "R###", "Al" ->
//                  "A###". (Real usernames are 3-30 characters,
//                  so the 3-character case is the one that
//                  matters.)
//   empty / null   "" - the caller keeps its own fallback
//                  ("OPPONENT", "Player 2", ...). Non-strings
//                  are "" too: a number is not a username and
//                  stringifying one could print an id.
//   whitespace     Trimmed first, so padding never eats one of
//                  the three shown characters.
//   unicode        Counted in grapheme clusters, not UTF-16
//                  code units: an emoji, a flag or a letter
//                  with combining marks is ONE character and is
//                  never sliced in half. Intl.Segmenter where
//                  available, code points as the fallback.
//   already masked Returned unchanged, so a surface may mask
//                  defensively even when an earlier layer
//                  already did ("Rah###" -> "Rah###", never
//                  "Rah######"). A real username cannot contain
//                  "#", so this cannot swallow a real name.

const MASK_SUFFIX = "###";
const SHOWN_CHARACTERS = 3;

let segmenter = null;
try {
    if (typeof Intl !== "undefined" &&
        typeof Intl.Segmenter === "function") {
        segmenter = new Intl.Segmenter(undefined, {
            granularity: "grapheme"
        });
    }
} catch {
    segmenter = null;
}

/** The string as grapheme clusters (user-perceived characters). */
function graphemes(text) {
    if (segmenter) {
        return Array.from(segmenter.segment(text),
            (part) => part.segment);
    }
    return Array.from(text);
}

/**
 * The in-match display form of an opponent's username.
 *
 * @param {unknown} name
 * @returns {string} e.g. "Rah###"; "" when there is no name
 */
export function maskUsername(name) {

    if (typeof name !== "string") {
        return "";
    }

    const clean = name.trim();

    if (clean === "") {
        return "";
    }

    const chars = graphemes(clean);

    // Already masked by an earlier display layer: a prefix of
    // one to three characters (none of them "#") plus the
    // suffix, and nothing else.
    if (clean.endsWith(MASK_SUFFIX) &&
        chars.length >= 2 &&
        chars.length <= SHOWN_CHARACTERS + MASK_SUFFIX.length &&
        !chars.slice(0, -MASK_SUFFIX.length).includes("#")) {
        return clean;
    }

    if (chars.length <= SHOWN_CHARACTERS) {
        return chars[0] + MASK_SUFFIX;
    }

    return chars.slice(0, SHOWN_CHARACTERS).join("") + MASK_SUFFIX;

}

export default maskUsername;
