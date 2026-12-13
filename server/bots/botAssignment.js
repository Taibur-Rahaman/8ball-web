// ============================================================
// BOT ASSIGNMENT (WS3, 2026-12-12) — plan §8 / §8b / §6
// ============================================================
//
// The connection between the hidden-point workstream and the bot
// workstream. The hidden point itself lives in
// server/services/SkillPointService.js (player_skill_points,
// one point per stake band, baseline 1000, floor 100, cap 3000)
// and is updated at settlement by recordMatchResults(). This
// module reads NOTHING from the database: the caller hands it
// the player's skill row for the requested band (or null when
// there is none — new account, or migration 050 not applied),
// and it returns the AI assignment for the bot that will play
// them, via src/game3d/bots/hiddenPoint.js.
//
// Rules, all inherited from the two source modules:
//   * The point is used ONLY when the row's stake band matches
//     the requested band — a practice point must never leak into
//     a paid band, or a free-game warm-up would move a 100 USDT
//     point (SkillPointService's own rule).
//   * A point outside 100-3000 is ignored, not clamped into
//     silence: a corrupt row falls back to rating/tier and the
//     assignment says so.
//   * No row -> rating fallback, then tier fallback (the new
//     account path: first matches are calibration).
//   * The assignment always names its source, so the audit log
//     can tell a real hidden-point assignment from a fallback.
//
// Nothing here reaches a client: the returned assignment is for
// the server / matchmaker only. The hidden point itself is never
// included in any client-facing shape — the disclosure below is
// the only player-facing text this file owns, and it is a
// constant for the matchmaking notice to use, not a route.

import { stakeBandFor, SKILL_FLOOR, SKILL_CAP } from "../services/SkillPointService.js";
import { UNITS_PER_USDT } from "../config/stakes.js";
import { aiLevelForHiddenPoint } from "../../src/game3d/bots/hiddenPoint.js";

/**
 * Player-facing disclosure (§6/§7 — REQUIRED before any paid
 * bot match). Bots must be disclosed in Terms / the matchmaking
 * notice; a bot or stake-scaled match must never be presented
 * as a fair 50/50 match against a real player.
 */
export const BOT_MATCH_DISCLOSURE = "You may be matched with an AI player. " +
    "AI difficulty adapts to your skill and to the stake tier, and the house " +
    "targets winning most matches — roughly 60-70% at normal stakes and more " +
    "at higher stakes. This is not a fair 50/50 match. The AI level for this " +
    "match is shown before you join.";

/**
 * Assign the bot AI for one player at one stake.
 *
 *   skillRow       { hidden_point, stake_band } for the requested
 *                  band, or null. `stake_band` is lowercase
 *                  ("practice" | "bronze" | "silver" | "gold" |
 *                  "diamond", SkillPointService.STAKE_BANDS).
 *   rating         visible rating (fallback only)
 *   tier           "BRONZE" | "SILVER" | "GOLD" | "DIAMOND" (fallback only)
 *   stakeUsdt      entry stake in USDT (0 = practice / free)
 *   entryFeeUnits  entry fee in smallest units, when the caller
 *                  has it — the band is derived from this first,
 *                  exactly as SkillPointService derives it.
 *
 * Returns aiLevelForHiddenPoint()'s assignment plus
 * { skillBand, pointUsed }.
 */
export function assignBotForPlayer({ skillRow = null, rating = null, tier = null, stakeUsdt = 0, entryFeeUnits = null } = {}) {
    // The fee in smallest units is authoritative when given: the
    // band AND the USDT stake both derive from it, so they can
    // never disagree with each other.
    const stake = entryFeeUnits !== null && entryFeeUnits !== undefined
        ? (Number(entryFeeUnits) || 0) / UNITS_PER_USDT
        : (Number(stakeUsdt) || 0);
    const band = entryFeeUnits !== null && entryFeeUnits !== undefined
        ? stakeBandFor(entryFeeUnits)
        : stake <= 0 ? "practice" : stake <= 5 ? "bronze" : stake <= 20 ? "silver" : stake <= 100 ? "gold" : "diamond";

    let hiddenPoint = null;
    if (skillRow && skillRow.stake_band === band) {
        const p = Number(skillRow.hidden_point);
        if (Number.isFinite(p) && p >= SKILL_FLOOR && p <= SKILL_CAP) {
            hiddenPoint = p;
        }
    }

    const assignment = aiLevelForHiddenPoint({ hiddenPoint, rating, tier, stakeUsdt: stake });
    return {
        ...assignment,
        skillBand: band,
        pointUsed: hiddenPoint
    };
}
