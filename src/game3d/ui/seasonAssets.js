import { withBase } from "../../basePath.js";
// ============================================================
// SEASON ASSETS (Step460K cycle28 batch K, 2026-12-29)
// ============================================================
//
// ChatGPT asset packs QA'd + optimised for the Season Pass:
//   Season-Pass-Icons.zip  16 icons 314x314 RGBA PNG
//   Season-Collection.zip  12 badges + 12 avatars 512x512
//                          RGBA PNG (+ 2 opaque 2048x1536
//                          contact sheets, rejected as
//                          duplicates of the individuals)
// All 40 individuals decoded clean, transparent ground, no
// duplicates, no text/watermark. Shipped here as WebP
// (icons 192px, badges/avatars 256px, q80) via the repo's
// design-b64 route: public/assets/design-b64/season-*.webp.b64
// decodes at build/dev to /assets/design/season-*.webp.
//
// REJECTED, not in the repo:
//   - 11-weapon-skin-crate (rifle art - off-theme for pool;
//     Sir can override, the source zip keeps it)
//   - Season-Avatars.png / Season-Badges.png contact sheets
//     (13.5MB opaque duplicates of the 24 individuals)
//
// HONESTY: none of this art is a reward, currency or product
// yet. The Season Pass shows it as a SOON preview only -
// not earnable, not buyable, money off. The avatar/badge
// shop surface is batch H (ShopView/CueShop); this module is
// the staged mapping H can consume after merge - it does not
// add catalogue ids, ownership or prices anywhere.

const DESIGN = withBase("/assets/design");

const MONTHS = ["January","February","March","April","May",
    "June","July","August","September","October","November",
    "December"];
/** "2026-12" / "season-2026-12" -> "December 2026". */
export function seasonLabel(seasonId) {
    const m = /(\d{4})-(0[1-9]|1[0-2])/.exec(
        String(seasonId || ""));
    return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}`
        : "This season";
}

/** Season Pass icon art (15 of 16; weapon crate rejected). */
export const SEASON_ICONS = Object.freeze([
    ["gold-coins", "Gold coins"],
    ["blue-diamonds", "Blue diamonds"],
    ["season-token", "Season token"],
    ["xp-boost", "XP boost"],
    ["energy-refill", "Energy refill"],
    ["golden-key", "Golden key"],
    ["rare-chest", "Rare chest"],
    ["epic-chest", "Epic chest"],
    ["legendary-chest", "Legendary chest"],
    ["character-skin-crate", "Character crate"],
    ["avatar-frame", "Avatar frame"],
    ["nameplate", "Nameplate"],
    ["emote-stickers", "Emote stickers"],
    ["companion-egg", "Companion egg"],
    ["premium-crown", "Premium crown"]
].map(([id, label]) => Object.freeze({
    id,
    label,
    src: `${DESIGN}/season-icon-${id}.webp`
})));

/** Hero medallion art: the season token, free track. */
export const SEASON_TOKEN_SRC =
    `${DESIGN}/season-icon-season-token.webp`;

/**
 * The 12 season themes, badge + avatar paired by theme.
 * Staged mapping for the H-owned shop/avatar surface; the
 * Season Pass preview below is display-only.
 */
export const SEASON_COLLECTION = Object.freeze([
    ["neon-cyber", "Neon Cyber"],
    ["dragon-fire", "Dragon Fire"],
    ["ocean-abyss", "Ocean Abyss"],
    ["frost-kingdom", "Frost Kingdom"],
    ["desert-empire", "Desert Empire"],
    ["jungle-ruins", "Jungle Ruins"],
    ["void-dark-matter", "Void Dark Matter"],
    ["royal-gold", "Royal Gold"],
    ["sakura-blossom", "Sakura Blossom"],
    ["steampunk", "Steampunk"],
    ["galaxy-cosmic", "Galaxy Cosmic"],
    ["shadow-assassin", "Shadow Assassin"]
].map(([id, label]) => Object.freeze({
    id,
    label,
    badge: `${DESIGN}/season-badge-${id}.webp`,
    avatar: `${DESIGN}/season-avatar-${id}.webp`
})));

/** Step464: one ChatGPT badge per season tier (was one flat
 * crest/frame disc repeated on every tier card + modal). */
export const TIER_ORDER = Object.freeze(
    ["BRONZE", "SILVER", "GOLD", "DIAMOND"]);
const TIER_BADGE = Object.freeze({
    BRONZE: "desert-empire", SILVER: "frost-kingdom",
    GOLD: "royal-gold", DIAMOND: "galaxy-cosmic"
});
export function normalizeTier(tier) {
    const t = typeof tier === "string"
        ? tier.trim().toUpperCase() : "";
    return TIER_ORDER.includes(t) ? t : null;
}
export function tierBadgeSrc(tier) {
    const t = normalizeTier(tier) || "BRONZE";
    return `${DESIGN}/season-badge-${TIER_BADGE[t]}.webp`;
}
const BANDS = Object.freeze([1000, 1200, 1400, 1700]);
/** Single tier truth for page/modal/home: rating (when the
 * server sent one) derives tier+progress, so chip, bar and
 * cards can never disagree; otherwise the sent tier, bar 0
 * at band start. Fraction = progress within band to next. */
export function seasonTierState(tier, rating) {
    const hasRating = Number.isFinite(rating);
    const value = hasRating ? rating : null;
    let index = normalizeTier(tier)
        ? TIER_ORDER.indexOf(normalizeTier(tier)) : 0;
    if (hasRating) {
        index = value >= 1700 ? 3 : value >= 1400 ? 2
            : value >= 1200 ? 1 : 0;
    }
    const nextAt = index < 3 ? BANDS[index + 1] : null;
    const fraction = hasRating && nextAt
        ? Math.max(0, Math.min(1,
            (value - BANDS[index]) / (nextAt - BANDS[index])))
        : hasRating ? 1 : 0;
    return Object.freeze({
        tier: TIER_ORDER[index], index, rating: value,
        fraction, nextAt,
        nextTier: nextAt ? TIER_ORDER[index + 1] : null,
        toNext: nextAt && hasRating
            ? Math.max(0, nextAt - value) : null
    });
}
/**
 * "Stage 3 of 4": what a season tier is called on screen. The ranks carry
 * the same names, and a player read "Platinum" and "Season tier Gold" on
 * one page as a contradiction. "" for anything that is no season tier.
 */
export function seasonStage(tier) {
    const known = normalizeTier(tier);
    return known
        ? `Stage ${TIER_ORDER.indexOf(known) + 1} of ${TIER_ORDER.length}` : "";
}
/** "238 to stage 4", "238 to the last stage"; "" when it is not known. */
export function toNextStage(state, unit = "") {
    if (!state || !state.nextTier || !Number.isFinite(state.toNext)) {
        return "";
    }
    const next = TIER_ORDER.indexOf(state.nextTier) + 1;
    return `${state.toNext.toLocaleString("en-US")}${unit} to ` +
        (next === TIER_ORDER.length ? "the last stage" : `stage ${next}`);
}
const CUE_LABEL = Object.freeze({ classic: "Arena Classic",
    midnight: "Midnight", crimson: "Crimson", ocean: "Ocean",
    "royal-gold": "Royal Gold", neon: "Neon Pulse",
    "streak-7": "Seven Day", "streak-30": "Thirty Day",
    "league-medal": "League Medal" });
const human = (id) => String(id).split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
/** Real reward words for modal/page (never generic "Reward",
 * never a Coins denomination - coins stay hidden, Step353). */
export function seasonRewardText(reward) {
    if (!reward || typeof reward !== "object") {
        return "Tier reward at season end";
    }
    const parts = [];
    if (typeof reward.cueSkin === "string" && reward.cueSkin) {
        parts.push(`${CUE_LABEL[reward.cueSkin] ||
            human(reward.cueSkin)} cue skin`);
    }
    if (typeof reward.frame === "string" && reward.frame) {
        parts.push(`${human(
            reward.frame.replace(/^frame-/, ""))} profile frame`);
    }
    return parts.length ? parts.join(" · ")
        : "Tier reward at season end";
}
