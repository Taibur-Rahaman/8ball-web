// ============================================================
// BADGE CATALOGUE (2026-12-15, client changes 14 Dec §3)
// ============================================================
//
// One catalogue, shared by the server (which grants) and the
// client (which draws), so the two can never disagree about
// what a badge id means. Pure data + pure lookups: no I/O, no
// money, no game rule reads this file. Badges are COSMETIC
// ONLY - never a stake, fee, matching or win-target input.
//
// ---- ART ----
// `art` is a descriptor, not markup: a shield ground (two
// colours) and a glyph name the client renderer
// (src/game3d/ui/badges.js) draws from its own table of plain
// shapes. The emblems are original - simple geometric marks
// (rack triangle, cue, crown, laurel, star, eight ball) drawn
// for this game, not copied from any other game's assets.
// Nothing a server sends becomes markup: the client looks the
// glyph up in its own table or draws nothing.
//
// ---- RARITY WORDS ----
// common / rare / epic / legendary - the same words the skin
// rarity tiers already use (server/config/rewards.js
// RARITY_TIERS), so a player learns one vocabulary.
//
// ---- SEASONAL BADGES ARE PER-SEASON COLLECTIBLES ----
// The catalogue entry is a TEMPLATE per finishing tier band
// (season-bronze .. season-diamond). The granted badge id
// carries the season: "season-gold-2026-12". UNIQUE(user_id,
// badge_id) in migration 061 therefore means once per season
// per band, and a player who finishes Gold three seasons
// running owns three stamped badges. resolveBadge() maps a
// granted id back to its template + season stamp for display.
// The season stamp is ALSO stored in user_badges.season_id.
//
// ---- LEVEL BADGES ----
// One per milestone level (every 10, config in
// server/config/badges.js LEVEL_MILESTONES mirrors the ids
// here). Granted in the settlement transaction when a
// player's level reaches the milestone, and backfilled for
// milestones already passed (BadgeService).

/** Rarity words, lowest to highest. Same words as skin tiers. */
export const BADGE_RARITIES = Object.freeze([
    "common", "rare", "epic", "legendary"
]);

const badge = (id, name, rarity, earnType, howToEarn, art, extra = {}) =>
    Object.freeze({
        id, name, rarity, earnType, howToEarn,
        art: Object.freeze(art),
        ...extra
    });

/**
 * Every badge template, by id. `earnType` is one of
 * "level" | "season" | "box" - the three earn paths of §3.
 * Seasonal entries are templates: see the header.
 */
export const BADGES = Object.freeze({

    // ---- level milestones (every 10 levels) ----
    "level-10": badge("level-10", "Level 10", "common", "level",
        "Reach level 10",
        { glyph: "rack", from: "#3d5a45", to: "#16241a", ink: "#e8e3d3" },
        { milestone: 10 }),
    "level-20": badge("level-20", "Level 20", "common", "level",
        "Reach level 20",
        { glyph: "cue", from: "#4a5a3d", to: "#1c2416", ink: "#f0e6c8" },
        { milestone: 20 }),
    "level-30": badge("level-30", "Level 30", "rare", "level",
        "Reach level 30",
        { glyph: "chalk", from: "#2c4a6e", to: "#101e30", ink: "#cfe4ff" },
        { milestone: 30 }),
    "level-40": badge("level-40", "Level 40", "rare", "level",
        "Reach level 40",
        { glyph: "bolt", from: "#2e4a3a", to: "#0f2018", ink: "#c6ff5a" },
        { milestone: 40 }),
    "level-50": badge("level-50", "Level 50", "epic", "level",
        "Reach level 50",
        { glyph: "flame", from: "#5a2c4e", to: "#24101e", ink: "#ffb37a" },
        { milestone: 50 }),
    "level-60": badge("level-60", "Level 60", "epic", "level",
        "Reach level 60",
        { glyph: "star", from: "#4e2c6e", to: "#1c1030", ink: "#e6d4ff" },
        { milestone: 60 }),
    "level-70": badge("level-70", "Level 70", "legendary", "level",
        "Reach level 70",
        { glyph: "crown", from: "#6e4a14", to: "#2c1c06", ink: "#f0cf6a" },
        { milestone: 70 }),
    "level-80": badge("level-80", "Level 80", "legendary", "level",
        "Reach level 80",
        { glyph: "diamond", from: "#14506e", to: "#06202c", ink: "#bfeaff" },
        { milestone: 80 }),
    "level-90": badge("level-90", "Level 90", "legendary", "level",
        "Reach level 90",
        { glyph: "laurel", from: "#5a4a14", to: "#241c06", ink: "#ffe9a8" },
        { milestone: 90 }),
    "level-100": badge("level-100", "Level 100", "legendary", "level",
        "Reach level 100",
        { glyph: "eight", from: "#2b2b33", to: "#0a0a0e", ink: "#f6f2e6" },
        { milestone: 100 }),

    // ---- seasonal, one template per finishing tier band ----
    "season-bronze": badge("season-bronze", "Season Bronze", "common",
        "season", "Finish a season in the Bronze tier",
        { glyph: "laurel", from: "#6e4526", to: "#2c1a0e", ink: "#f0c8a0" },
        { tierBand: "BRONZE" }),
    "season-silver": badge("season-silver", "Season Silver", "rare",
        "season", "Finish a season in the Silver tier",
        { glyph: "laurel", from: "#5a6470", to: "#22282e", ink: "#eef4fa" },
        { tierBand: "SILVER" }),
    "season-gold": badge("season-gold", "Season Gold", "epic",
        "season", "Finish a season in the Gold tier",
        { glyph: "laurel", from: "#8a6414", to: "#362606", ink: "#ffe9a8" },
        { tierBand: "GOLD" }),
    "season-diamond": badge("season-diamond", "Season Diamond",
        "legendary", "season", "Finish a season in the Diamond tier",
        { glyph: "diamond", from: "#14506e", to: "#06202c", ink: "#bfeaff" },
        { tierBand: "DIAMOND" }),

    // ---- mystery / weekly box ----
    "box-rack": badge("box-rack", "Lucky Rack", "common", "box",
        "Mystery or weekly box",
        { glyph: "rack", from: "#17603a", to: "#0a2a1a", ink: "#d9b24a" }),
    "box-cue": badge("box-cue", "Silver Cue", "rare", "box",
        "Mystery or weekly box",
        { glyph: "cue", from: "#3d4a5a", to: "#141c24", ink: "#dfeaf6" }),
    "box-crown": badge("box-crown", "Box Crown", "epic", "box",
        "Mystery or weekly box",
        { glyph: "crown", from: "#4a1730", to: "#1a0711", ink: "#f0cf6a" }),
    "box-eight": badge("box-eight", "Golden Eight", "legendary", "box",
        "Mystery or weekly box",
        { glyph: "eight", from: "#6e5414", to: "#2c2006", ink: "#ffe9a8" })

});

/** Template ids, catalogue order. */
export const BADGE_IDS = Object.freeze(Object.keys(BADGES));

const SEASONAL_ID = /^(season-(?:bronze|silver|gold|diamond))-(\d{4}-(?:0[1-9]|1[0-2]))$/;

/** The granted id for a seasonal template in a season. Pure. */
export function seasonalBadgeId(tierBand, seasonId) {

    const template = BADGE_IDS
        .map((id) => BADGES[id])
        .find((b) => b.earnType === "season" &&
            b.tierBand === tierBand);

    if (!template || typeof seasonId !== "string" ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(seasonId)) {
        return null;
    }

    return `${template.id}-${seasonId}`;

}

/**
 * Resolves a GRANTED badge id to its display shape:
 * { id, templateId, name, rarity, earnType, howToEarn, art,
 *   seasonId|null, milestone? , tierBand? }
 * or null for an id the catalogue does not know. Pure.
 */
export function resolveBadge(id) {

    if (typeof id !== "string") {
        return null;
    }

    const direct = Object.prototype.hasOwnProperty.call(BADGES, id)
        ? BADGES[id]
        : null;

    if (direct && direct.earnType !== "season") {
        return { ...direct, templateId: direct.id, seasonId: null };
    }

    const seasonal = SEASONAL_ID.exec(id);

    if (seasonal) {

        const template = BADGES[seasonal[1]];
        const seasonId = seasonal[2];

        return {
            ...template,
            id,
            templateId: template.id,
            seasonId,
            name: `${template.name} ${seasonId}`,
            howToEarn: `${template.howToEarn} (${seasonId})`
        };

    }

    // A bare seasonal template id is not a granted badge.
    return null;

}

/** Is this a grantable badge id (exact, or seasonal-stamped)? */
export function isBadgeId(id) {
    return resolveBadge(id) !== null;
}

/** Level-milestone badge ids at or below a level. Pure. */
export function levelBadgesForLevel(level) {

    const n = Math.trunc(Number(level)) || 0;

    return BADGE_IDS
        .map((id) => BADGES[id])
        .filter((b) => b.earnType === "level" && b.milestone <= n)
        .map((b) => b.id);

}
