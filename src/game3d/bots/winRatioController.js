// ============================================================
// WIN-RATIO CONTROLLER (WS3, 2026-12-12) — plan §8b / §6
// ============================================================
//
// Rolling target, NOT a per-match rig: the player should win
// 30-40% of matches over the last 10-20 (AI 60-70% normally;
// stake-scaled per §6: ~20% player at higher stakes, ~10-20% at
// extreme stakes). The controller only nudges the NEXT match's AI
// strength up/down a little based on the recent ratio:
//
//   player won too often lately  -> next AI one step stronger
//   player lost too often lately -> next AI one step easier
//   inside the band              -> no change
//
// Guardrails (§8b): one step at a time, never below the tier
// floor, never a sudden PRO jump on a beginner, no nudge at all
// until at least 5 matches are recorded, and a losing streak is
// NEVER "fixed" by gifting a win — the AI eases, the player still
// has to pot the balls. No single match is pre-decided: this
// module never sees, and never influences, shots inside a match.

import { PRACTICE_LEVEL } from "../practice/practiceLevels.js";
import { LEVEL_ORDER, targetPlayerWinForStake } from "./hiddenPoint.js";

export const WIN_RATIO_WINDOW_DEFAULT = 15;
export const WIN_RATIO_MIN_MATCHES = 5;

/**
 * Rolling controller. `recordResult(playerWon, { stakeUsdt })`
 * appends one match; `nextMatchNudge()` reads the window.
 * Stake may change per match, so the target is re-read from the
 * latest stake each time.
 */
export function createWinRatioController({ window = WIN_RATIO_WINDOW_DEFAULT, stakeUsdt = 0, winTargetBands = null } = {}) {
    const history = []; // booleans: did the PLAYER win?
    let stake = Number(stakeUsdt) || 0;

    function target() {
        // winTargetBands is the backend-configured override
        // (co-founder decision #8), handed in by server code
        // only; null = the defaults in hiddenPoint.js.
        return targetPlayerWinForStake(stake, winTargetBands);
    }

    return {
        recordResult(playerWon, { stakeUsdt: s = null } = {}) {
            if (s !== null && s !== undefined) stake = Number(s) || 0;
            history.push(playerWon === true);
            while (history.length > window) history.shift();
            return history.length;
        },

        /** Player win rate over the window, or null if no matches yet. */
        rollingPlayerWinRate() {
            if (history.length === 0) return null;
            return history.filter(Boolean).length / history.length;
        },

        matchesRecorded() { return history.length; },
        currentTarget() { return target(); },
        currentStake() { return stake; },

        /**
         * -1 = ease the next AI one step, 0 = hold, +1 = strengthen
         * one step. 0 until WIN_RATIO_MIN_MATCHES matches exist,
         * so a fresh account is never judged on two lucky wins.
         */
        nextMatchNudge() {
            if (history.length < WIN_RATIO_MIN_MATCHES) return 0;
            const rate = this.rollingPlayerWinRate();
            const t = target();
            if (rate > t.max) return 1;
            if (rate < t.min) return -1;
            return 0;
        },

        /**
         * Apply a nudge to a level, clamped to [floor, ceiling]
         * (the tier band's floor/ceiling from hiddenPointBand, or
         * EASY..PRO when none is given).
         */
        applyNudge(level, { floor = PRACTICE_LEVEL.EASY, ceiling = PRACTICE_LEVEL.PRO } = {}) {
            const nudge = this.nextMatchNudge();
            const order = LEVEL_ORDER;
            let index = order.indexOf(level);
            if (index < 0) index = order.indexOf(PRACTICE_LEVEL.MEDIUM);
            index = Math.min(Math.max(index + nudge, order.indexOf(floor)), order.indexOf(ceiling));
            return { level: order[index], nudge, rate: this.rollingPlayerWinRate() };
        }
    };
}
