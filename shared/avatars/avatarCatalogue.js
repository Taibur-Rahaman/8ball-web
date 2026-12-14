// ============================================================
// AVATAR CATALOGUE - tiers + ownership metadata
// (2026-12-15, client changes 14 Dec §4)
// ============================================================
//
// The DRAWINGS live in src/game3d/ui/avatars.js (client-only
// SVG). This file is the shared metadata both sides need:
// which ids exist, what tier each is, and how a locked one is
// earned. The server validates ownership against THIS list;
// the picker renders locked states from it. A test pins that
// every id here has a drawing there and vice versa, so the
// two lists cannot drift.
//
// ---- TIERS ----
//   default   the original twelve. GRANDFATHERED FREE FOREVER,
//             including for new accounts: introducing
//             ownership must not take away a face a player
//             already uses. No user_avatars row is needed and
//             none is written for these.
//   seasonal  granted at season rollover, tier-gated (config
//             in server/config/badges.js SEASONAL_AVATARS:
//             1-2 per season, drawn in advance, added here by
//             deploy). The grant row keeps its season stamp.
//   box       mystery / weekly box prize kind AVATAR;
//             duplicates convert to Coins.
//   shot      the good-shot claim: one genuinely great shot
//             (BestShot score at/above the config threshold)
//             in any settled match, once ever.
//
// Avatars stay drawn emblem ids. No uploads - an upload is a
// moderation/storage/abuse project of its own (§4).

const avatar = (id, name, tier, howToEarn) =>
    Object.freeze({ id, name, tier, howToEarn });

export const AVATAR_TIERS = Object.freeze([
    "default", "seasonal", "box", "shot"
]);

/** Every avatar id that exists, with its tier. */
export const AVATAR_CATALOGUE = Object.freeze({

    // ---- the original twelve: default-free, grandfathered ----
    eight: avatar("eight", "Eight Ball", "default", "Free for everyone"),
    nine: avatar("nine", "Nine Ball", "default", "Free for everyone"),
    "cue-ball": avatar("cue-ball", "Cue Ball", "default",
        "Free for everyone"),
    rack: avatar("rack", "Rack", "default", "Free for everyone"),
    cues: avatar("cues", "Crossed Cues", "default",
        "Free for everyone"),
    chalk: avatar("chalk", "Chalk", "default", "Free for everyone"),
    crown: avatar("crown", "Crown", "default", "Free for everyone"),
    bolt: avatar("bolt", "Bolt", "default", "Free for everyone"),
    flame: avatar("flame", "Flame", "default", "Free for everyone"),
    star: avatar("star", "Star", "default", "Free for everyone"),
    shark: avatar("shark", "Shark", "default", "Free for everyone"),
    diamond: avatar("diamond", "Diamond", "default",
        "Free for everyone"),

    // ---- seasonal (tier-gated at rollover; see config) ----
    "season-comet": avatar("season-comet", "Season Comet", "seasonal",
        "Finish a season in Silver or above"),
    "season-laurel": avatar("season-laurel", "Season Laurel",
        "seasonal", "Finish a season in Gold or above"),

    // ---- mystery / weekly box ----
    "box-phoenix": avatar("box-phoenix", "Phoenix", "box",
        "Mystery or weekly box"),
    "box-onyx": avatar("box-onyx", "Onyx Eight", "box",
        "Mystery or weekly box"),

    // ---- good shot ----
    "shot-sniper": avatar("shot-sniper", "Sniper", "shot",
        "Play a great shot in a settled match")

});

/** Catalogue ids, picker order (defaults first). */
export const AVATAR_CATALOGUE_IDS =
    Object.freeze(Object.keys(AVATAR_CATALOGUE));

/** The grandfathered default-free ids (the original twelve). */
export const DEFAULT_AVATAR_IDS = Object.freeze(
    AVATAR_CATALOGUE_IDS.filter(
        (id) => AVATAR_CATALOGUE[id].tier === "default"));

/** Catalogue entry for an id, or null. Pure. */
export function avatarEntry(id) {

    return typeof id === "string" &&
        Object.prototype.hasOwnProperty.call(AVATAR_CATALOGUE, id)
        ? AVATAR_CATALOGUE[id]
        : null;

}

/** Is this a catalogue avatar id at all? Pure. */
export function isCatalogueAvatar(id) {
    return avatarEntry(id) !== null;
}

/** Is this id free for everyone (no ownership row needed)? */
export function isDefaultAvatar(id) {

    const entry = avatarEntry(id);
    return Boolean(entry) && entry.tier === "default";

}
