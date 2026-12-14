// ============================================================
// BADGES + AVATARS CONFIG (2026-12-15, client changes §3/§4)
// ============================================================
//
// The catalogue itself (ids, names, rarity, art descriptors)
// is shared with the client: shared/badges/badgeCatalogue.js
// and shared/avatars/avatarCatalogue.js. This file is the
// server-only tuning: box odds, prize pools, milestone list,
// seasonal grant rules and the good-shot threshold.
//
// ---- COSMETIC ONLY ----
// Nothing in server/game reads this file. A badge or avatar
// never changes aim, power, spin, stake, fee, matching or a
// win target. Grants move Coins at most (duplicate box
// prizes), never USDT.
//
// ---- OPEN DEFAULTS (Sir has not set these; flagged) ----
// Every number below is a starting default from the 7-day
// program, in this one file so changing one is one line:
//   * level milestones every 10 levels (10..100)
//   * featured shelf holds 3 badges
//   * seasonal badge per finishing tier band, per season
//   * seasonal avatars tier-gated (Silver+ / Gold+), 2/season
//   * box odds conservative: badge 10%, avatar 5% (published
//     to the player in the rewards UI - mystery is not hidden
//     odds)
//   * duplicate badge/avatar -> Coins (500 / 750)
//   * good-shot threshold 70 (measured, see below)

import {
    BADGES, BADGE_IDS, levelBadgesForLevel
} from "../../shared/badges/badgeCatalogue.js";
import {
    AVATAR_CATALOGUE
} from "../../shared/avatars/avatarCatalogue.js";
import { MYSTERY_BOX } from "./rewards.js";

export { BADGES, BADGE_IDS, levelBadgesForLevel };

/** Milestone levels that grant a badge. OPEN DEFAULT: every 10. */
export const LEVEL_MILESTONES = Object.freeze(
    BADGE_IDS
        .map((id) => BADGES[id])
        .filter((b) => b.earnType === "level")
        .map((b) => b.milestone)
        .sort((a, b) => a - b));

/** How many badges the profile shelf features. OPEN DEFAULT: 3. */
export const FEATURED_BADGE_LIMIT = 3;

// ------------------------------------------------------------
// Mystery / weekly box odds (plan §3: odds in config, shown
// to the player before opening).
//
// The box used to be 50% Coins / 50% temporary skin. The
// badge/avatar slices are taken mostly from the skin half so
// the Coins floor a streak player relies on barely moves:
//   COINS 45% - SKIN 40% - BADGE 10% - AVATAR 5%
// OPEN DEFAULT split, conservative badge/avatar share.
// Percents must sum to 100; mysteryBoxOdds() publishes them.
// ------------------------------------------------------------

export const MYSTERY_BOX_ODDS = Object.freeze([
    Object.freeze({ kind: "COINS", percent: 45 }),
    Object.freeze({ kind: "SKIN", percent: 40 }),
    Object.freeze({ kind: "BADGE", percent: 10 }),
    Object.freeze({ kind: "AVATAR", percent: 5 })
]);

/** The published odds table, as the UI shows it. Pure. */
export function mysteryBoxOdds() {
    return MYSTERY_BOX_ODDS.map((row) => ({ ...row }));
}

/**
 * Which badge a BADGE prize rolls. Weighted by rarity so the
 * legendary is a genuine chase: of the 10% badge slice,
 * common 5%, rare 3%, epic 1.5%, legendary 0.5% of all boxes.
 * OPEN DEFAULT weights.
 */
export const BOX_BADGE_POOL = Object.freeze([
    Object.freeze({ badgeId: "box-rack", weight: 50 }),
    Object.freeze({ badgeId: "box-cue", weight: 30 }),
    Object.freeze({ badgeId: "box-crown", weight: 15 }),
    Object.freeze({ badgeId: "box-eight", weight: 5 })
]);

/** Which avatar an AVATAR prize rolls. Equal weights. */
export const BOX_AVATAR_POOL = Object.freeze([
    Object.freeze({ avatarId: "box-phoenix", weight: 1 }),
    Object.freeze({ avatarId: "box-onyx", weight: 1 })
]);

/**
 * A duplicate badge/avatar roll is never a dead prize: it
 * converts to Coins (plan §3). OPEN DEFAULT amounts, in line
 * with the box's own Coin options (250/500/1000).
 */
export const BOX_DUPLICATE_COINS = Object.freeze({
    BADGE: 500,
    AVATAR: 750
});

/** Weighted pick from a pool by a roll in [0, 1). Pure. */
export function pickWeighted(pool, roll) {

    const total = pool.reduce((sum, row) => sum + row.weight, 0);
    let cursor = Math.min(0.999999, Math.max(0, Number(roll) || 0)) * total;

    for (const row of pool) {
        if (cursor < row.weight) {
            return row;
        }
        cursor -= row.weight;
    }

    return pool[pool.length - 1];

}

// ------------------------------------------------------------
// Seasonal grants (plan §3/§4), paid by the rollover job
// beside the existing Coins/cue-skin/frame rewards.
//
// Badge: one per finishing tier band, stamped with the
// season (season-gold-2026-12). Every finisher gets their
// band's badge - Bronze included; it records that they
// played the season, and the band says how they finished.
//
// Avatars: 1-2 per season, TIER-GATED (OPEN DEFAULT). The
// list is per-season config drawn in advance: the entry for
// a season names the avatar ids and the minimum finishing
// tier each needs. A season with no entry grants no avatar
// (the badge still grants). Adding next season's pair is a
// deploy: draw them in avatars.js, catalogue them, list them
// here. The first configured season is the one running when
// this shipped; earlier seasons grant no avatar.
// ------------------------------------------------------------

export const SEASON_TIER_ORDER = Object.freeze([
    "BRONZE", "SILVER", "GOLD", "DIAMOND"
]);

/** seasonId -> [{ avatarId, minTier }] (1-2 entries). */
export const SEASONAL_AVATARS = Object.freeze({
    "2026-12": Object.freeze([
        Object.freeze({ avatarId: "season-comet", minTier: "SILVER" }),
        Object.freeze({ avatarId: "season-laurel", minTier: "GOLD" })
    ])
});

/** Seasonal avatars a finishing tier earns in a season. Pure. */
export function seasonalAvatarsFor(seasonId, tier) {

    const entries = SEASONAL_AVATARS[seasonId] || [];
    const rank = SEASON_TIER_ORDER.indexOf(tier);

    if (rank < 0) {
        return [];
    }

    return entries
        .filter((entry) =>
            AVATAR_CATALOGUE[entry.avatarId] &&
            rank >= SEASON_TIER_ORDER.indexOf(entry.minTier))
        .map((entry) => entry.avatarId);

}

// ------------------------------------------------------------
// Good-shot avatar (plan §4): crossing a difficulty threshold
// in a settled match grants the shot avatar once, ever
// (UNIQUE(user_id, avatar_id) is the once-ever guard).
//
// ---- THRESHOLD MEASURED, NOT GUESSED ----
// BestShotService.rateShot scores 0-100: distance up to 35,
// cut up to 35, one pot +5 (so a single pot caps at 75, and
// only at maximum distance AND maximum cut), two balls +15
// (cap 85), three +25 (cap 95), turned-table safety +25.
// Measured 2026-12-15 over 200,000 simulated potted shots
// (distance mean 1.0 table lengths, cut biased straight,
// 97% single / 2.5% double / 0.5% triple pots):
//   p50 35 - p90 54 - p95 58 - p99 66 - p99.5 69 - p99.9 72
//   >= 65: 1.36% of potted shots
//   >= 70: 0.44%  (~1 in 230 potted shots; a player potting
//                  ~8 balls a match crosses it in roughly
//                  1 match in 30)
//   >= 75: 0.02%  (multi-ball only in practice - a single
//                  pot needs both maxima at once)
// 70 sits at about the 99.6th percentile: rare enough to
// mean something, reachable enough that an active player
// earns it in weeks, not years. OPEN DEFAULT - one line to
// retune once real shot records give a live distribution.
// Any settled match counts, win or lose, any stake (the
// best-shot consolation prize keeps its own loss/stake
// gates; this claim has none beyond "settled").
// ------------------------------------------------------------

export const GOOD_SHOT_AVATAR = Object.freeze({
    avatarId: "shot-sniper",
    minScore: 70
});

/** Sources a user_badges / user_avatars row may carry. */
export const BADGE_SOURCES = Object.freeze([
    "LEVEL", "SEASON", "MYSTERY_BOX", "WEEKLY_BOX", "BACKFILL"
]);

export const AVATAR_SOURCES = Object.freeze([
    "SEASON", "MYSTERY_BOX", "WEEKLY_BOX", "GOOD_SHOT"
]);

/**
 * One box roll, pure: which prize kind, and which prize.
 * `roll` in [0, 1) picks the kind by MYSTERY_BOX_ODDS;
 * `subRoll` in [0, 1) picks within the kind (which Coin
 * amount, which skin, which badge/avatar). Server-rolled
 * only - a client never sends either number. The 7-day
 * streak box and the weekly-mission box share this roller
 * (plan §3); the caller records the source.
 *
 * Returns one of:
 *   { kind: "COINS", coins }
 *   { kind: "SKIN", skinId, days }
 *   { kind: "BADGE", badgeId }
 *   { kind: "AVATAR", avatarId }
 */
export function rollMysteryBox(roll, subRoll = null) {

    const r = Math.min(0.999999, Math.max(0, Number(roll) || 0));

    let cursor = r * 100;
    let kind = MYSTERY_BOX_ODDS[MYSTERY_BOX_ODDS.length - 1].kind;
    let slicePercent = MYSTERY_BOX_ODDS[
        MYSTERY_BOX_ODDS.length - 1].percent;

    for (const row of MYSTERY_BOX_ODDS) {
        if (cursor < row.percent) {
            kind = row.kind;
            slicePercent = row.percent;
            break;
        }
        cursor -= row.percent;
    }

    // No second roll supplied: derive it from the position
    // within the slice, so a one-argument roll keeps the
    // pre-061 deterministic mapping (roll 0.25 was the
    // middle Coin option and still is).
    const sub = subRoll === null || subRoll === undefined
        ? Math.min(0.999999, Math.max(0, cursor / slicePercent))
        : Math.min(0.999999, Math.max(0, Number(subRoll) || 0));

    if (kind === "COINS") {
        const index = Math.floor(sub * MYSTERY_BOX.COIN_OPTIONS.length);
        return {
            kind,
            coins: MYSTERY_BOX.COIN_OPTIONS[
                Math.min(index, MYSTERY_BOX.COIN_OPTIONS.length - 1)]
        };
    }

    if (kind === "SKIN") {
        const index = Math.floor(sub * MYSTERY_BOX.SKIN_OPTIONS.length);
        const skin = MYSTERY_BOX.SKIN_OPTIONS[
            Math.min(index, MYSTERY_BOX.SKIN_OPTIONS.length - 1)];
        return { kind, skinId: skin.skinId, days: skin.days };
    }

    if (kind === "BADGE") {
        return { kind, badgeId: pickWeighted(BOX_BADGE_POOL, sub).badgeId };
    }

    return {
        kind: "AVATAR",
        avatarId: pickWeighted(BOX_AVATAR_POOL, sub).avatarId
    };

}
