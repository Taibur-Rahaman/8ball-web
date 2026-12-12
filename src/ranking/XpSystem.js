// ============================================================
// XP AND LEVEL PROGRESSION
// ============================================================
//
// The second axis. Rating says how good you are; level says how
// much you have played.
//
// ---- why this is separate from Elo ----
// Stake DOES influence XP and deliberately does NOT influence
// rating. A 50 USDT room awards more progression than a 2 USDT
// room, because turning up for a bigger game is worth
// recognising - but it must not buy ladder position, or the
// leaderboard becomes a record of who has the deepest pockets.
// EloSystem therefore never sees an entry fee, and this file
// never returns a rating.
//
// ---- one curve, one place ----
// Every threshold is derived from LEVEL_STEP below. No level
// number or XP total is hardcoded anywhere else in the codebase;
// callers ask xpForLevel() / levelForXp().
//
// ---- server authority ----
// Pure functions, no I/O. The SERVER calls these inside the
// settlement transaction. The client imports the same module to
// render a bar it has already been told the value of; no
// endpoint accepts an XP total.

/** XP for simply completing a match, win or lose. */
export const XP_PER_MATCH = 40;

/** On top of that, for winning. */
export const XP_WIN_BONUS = 60;

/**
 * Stake progression multiplier, in basis points per USDT of
 * entry fee. A 2 USDT match earns 1.0x; a 50 USDT match earns
 * 1.49x. Deliberately gentle and deliberately capped - it is a
 * nod to the bigger room, not a pay-to-level lever.
 */
export const XP_STAKE_BPS_PER_USDT = 100;

/** Hard ceiling on that multiplier. */
export const XP_STAKE_MAX_MULTIPLIER = 1.5;

/**
 * The curve.
 *
 * Level n requires LEVEL_STEP * (n-1) * n / 2 total XP, i.e. the
 * gap to each level grows by a constant 50 XP:
 *
 *   L1    0      L2  100     L3   250
 *   L4  450      L5  700     L6  1000
 *
 * Triangular rather than exponential so late levels stay
 * reachable - an exponential curve makes level 40 a wall nobody
 * climbs, which is demotivating rather than aspirational.
 */
export const LEVEL_STEP = 50;

/** Nobody is level 0. */
export const MIN_LEVEL = 1;

/** Above this the curve stops; XP still accrues and displays. */
export const MAX_LEVEL = 100;

export default class XpSystem {

    /**
     * Total XP required to BE this level.
     *
     * @param {number} level
     * @returns {number}
     */
    static xpForLevel(level) {

        const n = Math.max(MIN_LEVEL, Math.floor(Number(level) || 1));

        return LEVEL_STEP * (n - 1) * n;

    }

    /**
     * The level a total XP figure buys.
     *
     * Solved directly rather than looped, so a large XP total
     * costs the same as a small one.
     *
     * @param {number} xp
     * @returns {number}
     */
    static levelForXp(xp) {

        const total = Number(xp);

        if (!Number.isFinite(total) || total <= 0) {
            return MIN_LEVEL;
        }

        // xp = STEP * (n-1) * n  ->  n = (1 + sqrt(1 + 4xp/STEP)) / 2
        const n = Math.floor(
            (1 + Math.sqrt(1 + (4 * total) / LEVEL_STEP)) / 2
        );

        return Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, n));

    }

    /**
     * XP awarded for one completed match.
     *
     * @param {object} options
     * @param {boolean} options.won
     * @param {number} [options.entryFeeUnits] - smallest units.
     *   Absent or invalid means no stake bonus, never a crash.
     * @returns {number} a whole number, always >= XP_PER_MATCH
     */
    static awardFor({ won = false, entryFeeUnits = 0 } = {}) {

        const base = XP_PER_MATCH + (won ? XP_WIN_BONUS : 0);

        return Math.round(base * XpSystem.stakeMultiplier(entryFeeUnits));

    }

    /**
     * @param {number} entryFeeUnits - smallest units (1 USDT =
     *   1,000,000). Not a USDT figure - passing 50 here means 50
     *   millionths of a USDT and yields 1.0x, which is the safe
     *   direction for a mistake to fail in.
     * @returns {number} 1.0 .. XP_STAKE_MAX_MULTIPLIER
     */
    static stakeMultiplier(entryFeeUnits) {

        const units = Number(entryFeeUnits);

        if (!Number.isFinite(units) || units <= 0) {
            return 1;
        }

        const usdt = units / 1_000_000;

        const multiplier =
            1 + (usdt * XP_STAKE_BPS_PER_USDT) / 10_000;

        return Math.min(XP_STAKE_MAX_MULTIPLIER, multiplier);

    }

    /**
     * Everything the profile's level bar needs.
     *
     * @param {number} xp - lifetime total
     */
    static describe(xp) {

        const total = Number.isFinite(Number(xp))
            ? Math.max(0, Math.floor(Number(xp)))
            : 0;

        const level = XpSystem.levelForXp(total);

        const floor = XpSystem.xpForLevel(level);
        const ceiling = XpSystem.xpForLevel(level + 1);

        if (level >= MAX_LEVEL) {

            return {
                xp: total,
                level,
                intoLevel: total - floor,
                levelSpan: 0,
                progress: 1,
                xpToNext: 0
            };

        }

        const span = ceiling - floor;

        return {
            xp: total,
            level,
            intoLevel: total - floor,
            levelSpan: span,
            progress: span > 0
                ? Math.min(1, Math.max(0, (total - floor) / span))
                : 0,
            xpToNext: Math.max(0, ceiling - total)
        };

    }

}
