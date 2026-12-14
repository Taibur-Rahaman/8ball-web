// ============================================================
// USERNAME STARRING - leaderboard total-won board (2026-12-15)
// ============================================================
//
// The public leaderboard shows lifetime winnings, so a stranger
// must not be able to link a total to a searchable full name.
// Leaderboard rows for strangers are starred server-side:
//
//     "RahimRocks42" -> "Rah***s42"  (first 3 + stars + last 3)
//     "Rahim"        -> "R***m"     (short: first 1 + stars
//                                    + last 1)
//
// The player's own row and accepted friends stay full; that
// decision is the caller's (RankingService), this module only
// knows HOW to star. Sibling of maskUsername.js (the in-match
// "Rah###" form) with the same grapheme care, but a different
// format for a different surface: recognisable to the player
// themselves, not searchable by strangers.
//
// ---- THE EDGE CASES, DECIDED ONCE ----
//
//   long names     More than six graphemes: first three and
//                  last three show, "***" between, however
//                  long the hidden middle is. A fixed three
//                  stars, so the star count never leaks the
//                  name's length.
//   short names    Six graphemes or fewer would be revealed
//                  whole (or nearly) by first-3/last-3, so
//                  only first 1 + "***" + last 1 shows:
//                  "Rahim" -> "R***m", "Rah" -> "R***h".
//   1-2 chars      First 1 + "***" and no last character:
//                  "Al" -> "A***", "Z" -> "Z***". Showing
//                  both characters of a two-character name
//                  would star nothing. (Real usernames are
//                  3-20 characters; this is defence only.)
//   empty / null   "" - the caller keeps its own fallback.
//                  Non-strings are "" too: a number is not a
//                  username and stringifying one could print
//                  an id.
//   whitespace     Trimmed first, so padding never eats one of
//                  the shown characters.
//   unicode        Counted in grapheme clusters, not UTF-16
//                  code units: an emoji, a flag or a letter
//                  with combining marks is ONE character and
//                  is never sliced in half. Intl.Segmenter
//                  where available, code points as fallback.
//   already starred Returned unchanged, so a surface may star
//                  defensively even when an earlier layer
//                  already did ("Rah***s42" -> "Rah***s42").
//                  A real username cannot contain "*", so
//                  this cannot swallow a real name.

const STARS = "***";
const LONG_EDGE = 3;
const SHORT_EDGE = 1;
const SHORT_MAX = 6;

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

/** True when `clean` already has the starred shape. */
function alreadyStarred(chars) {

    const starAt = chars.indexOf("*");

    if (starAt === -1) {
        return false;
    }

    const head = chars.slice(0, starAt);
    const tail = chars.slice(starAt + STARS.length);

    return chars.slice(starAt, starAt + STARS.length).join("")
            === STARS &&
        (head.length === SHORT_EDGE || head.length === LONG_EDGE) &&
        (tail.length === 0 || tail.length === SHORT_EDGE ||
            tail.length === LONG_EDGE) &&
        !head.includes("*") &&
        !tail.includes("*");

}

/**
 * The leaderboard display form of a stranger's username.
 *
 * @param {unknown} name
 * @returns {string} e.g. "Rah***s42"; "" when there is no name
 */
export function starUsername(name) {

    if (typeof name !== "string") {
        return "";
    }

    const clean = name.trim();

    if (clean === "") {
        return "";
    }

    const chars = graphemes(clean);

    if (alreadyStarred(chars)) {
        return clean;
    }

    if (chars.length <= 2) {
        return chars[0] + STARS;
    }

    if (chars.length <= SHORT_MAX) {
        return chars[0] + STARS + chars[chars.length - 1];
    }

    return chars.slice(0, LONG_EDGE).join("") + STARS +
        chars.slice(-LONG_EDGE).join("");

}

export default starUsername;
