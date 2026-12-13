// ============================================================
// HIDDEN SKILL POINT -> AI ASSIGNMENT (WS3, 2026-12-12)
// ============================================================
//
// Plan §8 / §8b / §10: the hidden skill point (MMR) is the real
// matchmaking number and it also assigns the AI: the higher the
// player's point, the stronger the model / smaller the error /
// deeper the search that plays them.
//
// STATUS — INTERFACE, NOW CONNECTED (2026-12-12):
// the hidden-point workstream HAS landed its module —
// server/services/SkillPointService.js (player_skill_points,
// one point per stake band, baseline 1000, floor 100, cap 3000,
// updated at settlement). server/bots/botAssignment.js is the
// connection: it hands this file the row's hidden_point for the
// requested band (or null when there is none) and this file
// assigns the AI level from it. The rating/tier fallback below
// still applies when no row exists (new account, or migration
// 050 not applied yet) — the fallback is the calibration path,
// not a second source of truth.
//
//   hiddenPoint  number, rating scale, base 1000 (like the visible
//                rating). null/undefined = not computed yet.
//   rating       visible rating, base 1000. Used only as fallback.
//   tier         "BRONZE" | "SILVER" | "GOLD" | "DIAMOND". Used
//                only when neither point nor rating is given.
//   stakeUsdt    entry stake in USDT. 0 / absent = practice / free.
//
// The return always names its source, so the audit log (§10) can
// tell a real hidden-point assignment from a fallback one.
//
// BROWSER RULE (enforced by BotPersonasTest §K): a real player's
// hidden point is NEVER sent to the browser. The point is
// consumed server-side only, by server/bots/botAssignment.js.
// Browser code may call aiLevelForHiddenPoint() only with the
// rating/tier fallback (visible data); the client bot itself
// (adaptiveBot.js) takes an already-assigned LEVEL, never a point.
//
// Stake scaling (§6): difficulty rises with stake — the level is
// bumped up (at most +1 step at 21+ USDT, one more step above 100
// USDT) and the target player win rate falls (30-40% normal,
// ~20% at higher stakes, ~10-20% at extreme stakes, AI win capped
// at 90% — that cap is MY choice, the plan leaves the exact curve
// and cap open for Sir). This is a design target over many
// matches, never a per-match rig, and it MUST be disclosed before
// any paid use (see ws3-bots-summary.md).

import { PRACTICE_LEVEL } from "../practice/practiceLevels.js";

export const HIDDEN_POINT_BASE = 1000;

/** AI levels weakest -> strongest. PRO is Phase 0 (Monte Carlo + Expectimax). */
export const LEVEL_ORDER = Object.freeze([
    PRACTICE_LEVEL.EASY,
    PRACTICE_LEVEL.MEDIUM,
    PRACTICE_LEVEL.HARD,
    PRACTICE_LEVEL.PRO
]);

/** Normal (no / low stake) target: player 30-40%, board/AI 60-70% (§6, §8b). */
export const TARGET_PLAYER_WIN_NORMAL = Object.freeze({ min: 0.30, max: 0.40 });

/**
 * The default stake -> target player win bands (co-founder
 * decision #8, 2026-12-13: AI win-target cap 90% — the player
 * still wins ~10% even at extreme stakes — and the percentage
 * is changeable from the backend without a code deploy).
 *
 * These defaults are exactly the bands this module always
 * used. The backend may override them at runtime through
 * PlatformConfigService (admin-only, audited); the override is
 * passed in as `bands` by server code only. A configured value
 * NEVER reaches a client: this file ships in the browser
 * bundle, so only the defaults live here, and the server-side
 * consumers (botAssignment / botMatchmaking) hand the
 * configured bands in. Decision #9: no win target is ever
 * shown to a player.
 */
export const DEFAULT_AI_WIN_TARGET_BANDS = Object.freeze({
    PRACTICE: TARGET_PLAYER_WIN_NORMAL,
    BRONZE: Object.freeze({ min: 0.30, max: 0.40 }),
    SILVER: Object.freeze({ min: 0.25, max: 0.35 }),
    GOLD: Object.freeze({ min: 0.15, max: 0.25 }),
    // Extreme stakes: player 10-20% (AI 80-90%). The DIAMOND
    // min IS the AI cap: AI win max = 1 - 0.10 = 90%.
    DIAMOND: Object.freeze({ min: 0.10, max: 0.20 })
});

/** Stake band id for a stake in USDT (0 = practice / free). */
export function stakeBandForUsdt(stakeUsdt = 0) {
    const stake = Number(stakeUsdt) || 0;
    if (stake <= 0) return "PRACTICE";
    if (stake <= 5) return "BRONZE";
    if (stake <= 20) return "SILVER";
    if (stake <= 100) return "GOLD";
    return "DIAMOND";
}

function saneBand(band, fallback) {
    const min = Number(band?.min);
    const max = Number(band?.max);
    if (Number.isFinite(min) && Number.isFinite(max) &&
        min > 0 && min < max && max < 1) {
        return { min, max };
    }
    return { ...fallback };
}

/**
 * Stake -> target player win band. Higher stake = harder AI.
 * stakeBand is the plan's tier wording (§3): Bronze 1-5, Silver
 * 6-20, Gold 21-100, Diamond 101+ USDT; 0 = practice / free.
 *
 * `bands` is the optional backend-configured override (same
 * shape as DEFAULT_AI_WIN_TARGET_BANDS). A missing or malformed
 * entry falls back to the default for that band, so a bad
 * config value can never produce a nonsensical target.
 */
export function targetPlayerWinForStake(stakeUsdt = 0, bands = null) {
    const stakeBand = stakeBandForUsdt(stakeUsdt);
    const band = saneBand(
        bands?.[stakeBand], DEFAULT_AI_WIN_TARGET_BANDS[stakeBand]);
    return { ...band, stakeBand };
}

/** The base AI level for a hidden point, before any stake bump. */
export function baseLevelForHiddenPoint(point) {
    const p = Number(point);
    if (!Number.isFinite(p)) return PRACTICE_LEVEL.MEDIUM;
    if (p < 1000) return PRACTICE_LEVEL.EASY;
    if (p < 1200) return PRACTICE_LEVEL.MEDIUM;
    if (p < 1500) return PRACTICE_LEVEL.HARD;
    return PRACTICE_LEVEL.PRO;
}

/** Tier -> the hidden point a fresh account in that tier starts from. */
export const TIER_BASE_POINT = Object.freeze({
    BRONZE: 1000,
    SILVER: 1200,
    GOLD: 1400,
    DIAMOND: 1600
});

/**
 * Hidden-point band: the band the point sits in, with the floor /
 * ceiling AI level the controller may use inside that band. The
 * floor is the base level at the band's bottom, the ceiling the
 * base level at its top — so the win-ratio controller (§8b) can
 * nudge without ever jumping a beginner to PRO.
 */
export function hiddenPointBand(point) {
    const p = Number(point);
    if (!Number.isFinite(p)) return null;
    if (p < 1100) {
        return { id: "BRONZE", label: "Bronze", floorLevel: PRACTICE_LEVEL.EASY, ceilingLevel: PRACTICE_LEVEL.MEDIUM };
    }
    if (p < 1300) {
        return { id: "SILVER", label: "Silver", floorLevel: PRACTICE_LEVEL.MEDIUM, ceilingLevel: PRACTICE_LEVEL.HARD };
    }
    if (p < 1600) {
        return { id: "GOLD", label: "Gold", floorLevel: PRACTICE_LEVEL.MEDIUM, ceilingLevel: PRACTICE_LEVEL.PRO };
    }
    return { id: "DIAMOND", label: "Diamond", floorLevel: PRACTICE_LEVEL.HARD, ceilingLevel: PRACTICE_LEVEL.PRO };
}

/**
 * The assignment. Returns:
 *   { level, hiddenPoint, band, stakeUsdt, stakeBand,
 *     targetPlayerWin {min,max}, targetAiWin {min,max},
 *     source: "hidden-point" | "rating-fallback" | "tier-fallback",
 *     stakeBump } — stakeBump is how many level steps the stake
 *   added on top of the skill-based level (0, 1 or 2).
 *
 * The hidden-point workstream replaces the fallback by computing a
 * real point; callers pass it in `hiddenPoint` and need no change.
 */
export function aiLevelForHiddenPoint({ hiddenPoint = null, rating = null, tier = null, stakeUsdt = 0, winTargetBands = null } = {}) {
    let point = hiddenPoint;
    let source = "hidden-point";
    if (point === null || point === undefined || !Number.isFinite(Number(point))) {
        if (rating !== null && rating !== undefined && Number.isFinite(Number(rating))) {
            point = Number(rating);
            source = "rating-fallback";
        } else if (typeof tier === "string" && TIER_BASE_POINT[tier.toUpperCase()]) {
            point = TIER_BASE_POINT[tier.toUpperCase()];
            source = "tier-fallback";
        } else {
            point = HIDDEN_POINT_BASE;
            source = "rating-fallback";
        }
    }
    point = Number(point);

    const stake = Number(stakeUsdt) || 0;
    let index = LEVEL_ORDER.indexOf(baseLevelForHiddenPoint(point));
    let stakeBump = 0;
    // §6 stake-scaled difficulty: +1 step at 21+ USDT, +1 more
    // above 100 USDT, never past PRO.
    if (stake >= 21 && index < LEVEL_ORDER.length - 1) { index += 1; stakeBump += 1; }
    if (stake > 100 && index < LEVEL_ORDER.length - 1) { index += 1; stakeBump += 1; }

    const target = targetPlayerWinForStake(stake, winTargetBands);
    return {
        level: LEVEL_ORDER[index],
        hiddenPoint: point,
        band: hiddenPointBand(point),
        stakeUsdt: stake,
        stakeBand: target.stakeBand,
        targetPlayerWin: { min: target.min, max: target.max },
        // AI win is the complement of the player band.
        targetAiWin: { min: 1 - target.max, max: 1 - target.min },
        source,
        stakeBump
    };
}
