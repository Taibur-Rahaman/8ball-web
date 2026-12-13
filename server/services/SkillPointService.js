// ============================================================
// SKILL POINT SERVICE - hidden MMR + auto-matching (plan §8, §8b, §10)
// ============================================================
//
// The hidden skill point is the REAL matchmaking number. The
// visible rating / trophies stay the public face; this number
// NEVER reaches a client - not in a profile, not in a lobby,
// not in any API response. The only shape that leaves this
// module towards a client is publicMatchmakingStatus(), which
// is a whitelist (see the leak guard at the bottom).
//
// ---- DESIGN (defaults are open decisions - see the summary) ----
// * One hidden point per (player, stake band). Bands follow the
//   plan §3 tiers: practice (0), bronze (1-5 USDT), silver
//   (6-20), gold (21-100), diamond (101+).
// * Baseline 1000, floor 100, cap 3000 - the same scale as the
//   visible rating, so ±100 ranges mean the same thing.
// * Five sub-scores (0-1000 each, baseline 500), updated by an
//   EMA towards what the match actually showed: pot, position /
//   control, safety, break, clutch. Combined (weighted) they
//   pull the hidden point 10% of the way towards the skill
//   evidence each match; the match RESULT moves it Elo-style.
// * K-factor: 64 for matches 1-5, 48 for 6-10, 32 after that
//   (calibration: fast movement early). A smurf - a new account
//   beating a much stronger opponent with a high pot rate -
//   doubles K once more. A losing streak moves DOWN at half
//   speed (a bad night must not erase a season).
// * Confidence = matches / (matches + 10): 0 for a new account,
//   ~0.5 after 10 matches, ~0.9 after 90. Low confidence widens
//   the matchmaking range.
// * Decay: no decay for the first 7 idle days, then 10 points
//   per full idle week towards 1000, capped at 100 total.
// * Tilt: 3+ consecutive losses flags the player; the matcher
//   offers a break / practice drill and does NOT force a match.
//
// ---- SERVER AUTHORITY ----
// The pure maths here takes numbers, never a request body. The
// DB methods take a pg client supplied by the caller (the
// settlement transaction's client, or the pool) - this module
// imports no pool and opens no connection of its own, so the
// pure functions run in a test with nothing else, exactly like
// EloSystem. Nothing in this module is reachable from a route
// except the auto-match toggle (profile.routes.js) and the
// settlement hook (RankingService.applyMatchResult).
//
// ---- THE HIDDEN POINT MUST NEVER BLOCK A PAYOUT ----
// recordMatchResults() is called inside the settlement
// transaction, after the money and the visible rating are
// written. If the skill table does not exist yet (migration
// 050 not applied) it skips with a warning and the settlement
// still commits. If it throws for any other reason,
// RankingService catches, logs and continues - a secondary
// statistics system must never void a payout. The skip is
// loud (console.warn / console.error), never silent.

import { UNITS_PER_USDT } from "../config/stakes.js";

// The ONE shot-stats feed (cross-workstream issue 7): a drill
// result normalises to the same 0-1000 sub-score observation a
// match produces, and the same EMA below applies it.
import { drillRecordToFeed } from "./ShotStatsFeed.js";

/** Rating-scale baseline: a new player starts here, per band. */
export const SKILL_BASELINE = 1000;

/** Nobody is driven below this, same floor as Elo. */
export const SKILL_FLOOR = 100;

/** Hard ceiling - a point above this is a data error, not skill. */
export const SKILL_CAP = 3000;

/** Sub-scores live on 0-1000; 500 is an average player. */
export const SUBSCORE_BASELINE = 500;

/** Matches 1-5 move this fast (calibration). */
export const K_CALIBRATION_EARLY = 64;

/** Matches 6-10. */
export const K_CALIBRATION_LATE = 48;

/** Settled accounts. */
export const K_SETTLED = 32;

/** A smurf win multiplies K by this (on top of calibration K). */
export const SMURF_K_MULTIPLIER = 2;

/** A loss on a 2+ losing streak moves down at this fraction. */
export const LOSING_STREAK_DOWN_FACTOR = 0.5;

/** How far the combined sub-scores pull the point each match. */
export const SUBSCORE_PULL = 0.10;

/** EMA step for a sub-score: new accounts learn fast. */
export const SUBSCORE_ALPHA_NEW = 0.35;
export const SUBSCORE_ALPHA_SETTLED = 0.15;

/** First N matches count as calibration (fast K, wide range). */
export const CALIBRATION_MATCHES = 10;

/** Decay: idle days before any decay, points per idle week, cap. */
export const DECAY_GRACE_DAYS = 7;
export const DECAY_POINTS_PER_WEEK = 10;
export const DECAY_MAX_POINTS = 100;

/** Matchmaking: starting half-width, widening step / interval, cap. */
export const SEARCH_BASE_HALF_WIDTH = 100;
export const SEARCH_WIDEN_STEP = 50;
export const SEARCH_WIDEN_EVERY_SECONDS = 30;
export const SEARCH_MAX_HALF_WIDTH = 400;

/** Low confidence widens the starting range by up to this much. */
export const LOW_CONFIDENCE_EXTRA_WIDTH = 100;

/** Adjacent stake bands open up only after this long waiting. */
export const NEARBY_TIER_AFTER_SECONDS = 60;

/** Consecutive losses that trigger the tilt offer. */
export const TILT_LOSS_STREAK = 3;

/** A new account beating an opponent this far above it smells. */
export const SMURF_OPPONENT_GAP = 100;
export const SMURF_MIN_POT_RATE = 0.5;

/** Win streak before a sudden collapse is flagged for review (§10). */
export const BOOSTER_FLAG_WIN_STREAK = 5;
export const BOOSTER_FLAG_MAX_POT_RATE = 0.25;

/** Sub-score weights: they must sum to 1. */
export const SUBSCORE_WEIGHTS = Object.freeze({
    pot: 0.30,
    position: 0.20,
    safety: 0.15,
    break: 0.10,
    clutch: 0.15,
    winRate: 0.10
});

/** Stake bands, in order (adjacent = neighbours in this list). */
export const STAKE_BANDS = Object.freeze([
    "practice",
    "bronze",
    "silver",
    "gold",
    "diamond"
]);

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const finiteOr = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
};

/**
 * Which stake band an entry fee (smallest units) belongs to.
 * 0 (free / practice) is its own band: a practice point must
 * never leak into a paid band, or a free-game warm-up would
 * move a 100 USDT point.
 */
export function stakeBandFor(entryFeeUnits) {

    const fee = finiteOr(entryFeeUnits, 0);

    if (fee <= 0) {
        return "practice";
    }

    const usdt = fee / UNITS_PER_USDT;

    if (usdt <= 5) {
        return "bronze";
    }

    if (usdt <= 20) {
        return "silver";
    }

    if (usdt <= 100) {
        return "gold";
    }

    return "diamond";

}

/** Confidence: 0 for a new account, -> 1 after many matches. */
export function confidenceFor(matchesPlayed) {

    const n = Math.max(0, Math.trunc(finiteOr(matchesPlayed, 0)));

    return n / (n + 10);

}

/** K-factor for a player with this many matches already played. */
export function kFactorFor(matchesPlayed) {

    const n = Math.max(0, Math.trunc(finiteOr(matchesPlayed, 0)));

    if (n < 5) {
        return K_CALIBRATION_EARLY;
    }

    if (n < CALIBRATION_MATCHES) {
        return K_CALIBRATION_LATE;
    }

    return K_SETTLED;

}

/**
 * Elo-style expected score for `point` against `opponentPoint`.
 * Same 400-point logistic scale as EloSystem.expected.
 */
export function expectedScore(point, opponentPoint) {

    const p = finiteOr(point, SKILL_BASELINE);
    const o = finiteOr(opponentPoint, SKILL_BASELINE);

    return 1 / (1 + Math.pow(10, (o - p) / 400));

}

/**
 * What one match showed about each sub-skill, on 0-1000.
 * A field is null when the match gave no evidence for it - the
 * caller leaves that sub-score unchanged rather than inventing
 * a value (e.g. a match with no safety attempts says nothing
 * about safety skill).
 *
 * stats: { shots, pots, ballsPerTurn, fouls, safetiesAttempted,
 *   safetiesWon, breakBalls, eightBallWon, won, opponentPoint,
 *   point } - every field optional.
 */
export function observedSubScores(stats = {}) {

    const shots = finiteOr(stats.shots, 0);
    const pots = finiteOr(stats.pots, 0);

    const out = {
        pot: null,
        position: null,
        safety: null,
        break: null,
        clutch: null
    };

    if (shots > 0) {
        out.pot = clamp(Math.round((pots / shots) * 1000), 0, 1000);
    }

    if (stats.ballsPerTurn !== undefined && stats.ballsPerTurn !== null) {
        out.position = clamp(
            Math.round((finiteOr(stats.ballsPerTurn, 0) / 3) * 1000),
            0, 1000);
    }

    const safeties = finiteOr(stats.safetiesAttempted, 0);

    if (safeties > 0) {
        out.safety = clamp(Math.round(
            (finiteOr(stats.safetiesWon, 0) / safeties) * 1000), 0, 1000);
    }

    if (stats.breakBalls !== undefined && stats.breakBalls !== null) {
        out.break = clamp(
            Math.round((finiteOr(stats.breakBalls, 0) / 3) * 1000),
            0, 1000);
    }

    // Clutch is a coarse proxy until shot-level 8-ball data is
    // plumbed through: winning the 8-ball is the strongest
    // evidence, beating a stronger opponent next, a plain win
    // after that; a loss against a weaker opponent is the worst.
    // Recorded as open - see the workstream summary.
    const won = stats.won === true;
    const point = finiteOr(stats.point, SKILL_BASELINE);
    const opp = finiteOr(stats.opponentPoint, SKILL_BASELINE);

    if (stats.eightBallWon === true) {
        out.clutch = 850;
    } else if (won && opp >= point + SMURF_OPPONENT_GAP) {
        out.clutch = 900;
    } else if (won) {
        out.clutch = 700;
    } else if (opp <= point - SMURF_OPPONENT_GAP) {
        out.clutch = 300;
    } else {
        out.clutch = 450;
    }

    return out;

}

/** One hidden point from five sub-scores + a win-rate sub-score. */
export function combineSubScores(subScores = {}, winRate = 0.5) {

    const w = SUBSCORE_WEIGHTS;

    const sub = (key) => clamp(
        finiteOr(subScores[key], SUBSCORE_BASELINE), 0, 1000);

    const winSub = clamp(finiteOr(winRate, 0.5), 0, 1) * 1000;

    const combined = sub("pot") * w.pot
        + sub("position") * w.position
        + sub("safety") * w.safety
        + sub("break") * w.break
        + sub("clutch") * w.clutch
        + winSub * w.winRate;

    // Sub-scores are 0-1000 around a 500 baseline; the point is
    // 0-2000 around a 1000 baseline, so the combination is
    // doubled. Baseline subs (500) -> 1000, perfect subs -> 2000.
    return Math.round(combined * 2);

}

/**
 * The hidden-point update for one player after one match.
 *
 * Pure: takes the stored state + the match evidence, returns
 * the new state. No I/O, no request data.
 *
 * @param {object} state - stored row (or a baseline for a new
 *   player): { point, subScores, matches, winStreak, lossStreak,
 *   wins, losses }
 * @param {object} match - { won, opponentPoint, stats }
 * @returns {object} new state + diagnostics { delta, smurf,
 *   tilted, flagForReview, confidence }
 */
export function updateAfterMatch(state = {}, match = {}) {

    const point = clamp(
        finiteOr(state.point, SKILL_BASELINE),
        SKILL_FLOOR, SKILL_CAP);

    const matches = Math.max(0, Math.trunc(finiteOr(state.matches, 0)));
    const wins = Math.max(0, Math.trunc(finiteOr(state.wins, 0)));
    const losses = Math.max(0, Math.trunc(finiteOr(state.losses, 0)));
    const winStreak = Math.max(0, Math.trunc(finiteOr(state.winStreak, 0)));
    const lossStreak = Math.max(0, Math.trunc(finiteOr(state.lossStreak, 0)));

    const won = match.won === true;
    const opp = finiteOr(match.opponentPoint, SKILL_BASELINE);
    const stats = { ...(match.stats || {}), won, opponentPoint: opp, point };

    // ---- sub-scores: EMA towards what the match showed ----
    const alpha = matches < CALIBRATION_MATCHES
        ? SUBSCORE_ALPHA_NEW
        : SUBSCORE_ALPHA_SETTLED;

    const observed = observedSubScores(stats);
    const oldSubs = state.subScores || {};

    const subScores = {};

    for (const key of ["pot", "position", "safety", "break", "clutch"]) {
        const old = clamp(
            finiteOr(oldSubs[key], SUBSCORE_BASELINE), 0, 1000);
        subScores[key] = observed[key] === null
            ? old
            : Math.round(clamp(old + alpha * (observed[key] - old), 0, 1000));
    }

    // ---- result movement: Elo-style, calibration + smurf K ----
    const potRate = stats.shots > 0
        ? finiteOr(stats.pots, 0) / finiteOr(stats.shots, 1)
        : 0;

    const smurf = matches < CALIBRATION_MATCHES
        && won
        && opp >= point + SMURF_OPPONENT_GAP
        && potRate >= SMURF_MIN_POT_RATE;

    let k = kFactorFor(matches);

    if (smurf) {
        k *= SMURF_K_MULTIPLIER;
    }

    const expected = expectedScore(point, opp);
    let delta = k * ((won ? 1 : 0) - expected);

    // Losing streaks move DOWN slowly: halve a negative delta
    // once the player has already lost 2+ in a row.
    if (!won && lossStreak >= 2 && delta < 0) {
        delta *= LOSING_STREAK_DOWN_FACTOR;
    }

    // ---- pull towards the skill evidence ----
    const newWins = wins + (won ? 1 : 0);
    const newLosses = losses + (won ? 0 : 1);
    const decided = newWins + newLosses;
    const winRate = decided > 0 ? newWins / decided : 0.5;

    const combined = combineSubScores(subScores, winRate);
    const drift = (combined - point) * SUBSCORE_PULL;

    const newPoint = clamp(
        Math.round(point + delta + drift),
        SKILL_FLOOR, SKILL_CAP);

    const newMatches = matches + 1;

    // ---- streaks, tilt, booster flag ----
    const newWinStreak = won ? winStreak + 1 : 0;
    const newLossStreak = won ? 0 : lossStreak + 1;

    const tilted = newLossStreak >= TILT_LOSS_STREAK;

    // §10: a long win streak followed by a sudden collapse
    // (lost, barely potting) is flagged for human review - NOT
    // auto-punished. A smurf who stops trying looks the same as
    // a booster handing a match away; only a person can tell.
    const flagForReview = !won
        && winStreak >= BOOSTER_FLAG_WIN_STREAK
        && stats.shots > 0
        && potRate < BOOSTER_FLAG_MAX_POT_RATE;

    return {
        point: newPoint,
        subScores,
        matches: newMatches,
        wins: newWins,
        losses: newLosses,
        winStreak: newWinStreak,
        lossStreak: newLossStreak,
        confidence: confidenceFor(newMatches),
        delta: Math.round(delta),
        drift: Math.round(drift),
        combined,
        smurf,
        tilted,
        flagForReview
    };

}

/**
 * The hidden-point update for one DRILL result. Pure.
 *
 * A drill is solo practice: no opponent, no stake, no
 * win/loss. What it may move is the SUB-SCORES - the same
 * EMA updateAfterMatch applies to match evidence, towards the
 * drill's normalised observation (ShotStatsFeed
 * drillRecordToFeed: pot / position / safety / break on
 * 0-1000, null when the drill does not measure that skill).
 *
 * What it deliberately does NOT move:
 *   * the point itself - drill evidence is absorbed into the
 *     point at the next SETTLED match, through the same
 *     SUBSCORE_PULL the match path uses. A client-reported
 *     drill (the client counts its own pots) must never move
 *     a matchmaking number by itself; the EMA below is the
 *     only thing it touches, and the point follows only once
 *     a real match confirms the sub-scores.
 *   * matches, wins, losses, streaks, confidence - a drill
 *     is not a match and must not calibrate, tilt or flag
 *     anything. last_match_at is likewise untouched (the DB
 *     writer below leaves it alone).
 *
 * @param {object} state - stored row (or a baseline for a new
 *   player): { point, subScores, matches, wins, losses,
 *   winStreak, lossStreak, confidence }
 * @param {object} feedSubScores - { pot, position, safety,
 *   break, clutch } on 0-1000, null for no evidence.
 * @returns {object} the next state, in the shape writeSkillRow
 *   (and recordDrillResult) expect.
 */
export function applyDrillUpdate(state = {}, feedSubScores = {}) {

    const point = clamp(
        finiteOr(state.point, SKILL_BASELINE),
        SKILL_FLOOR, SKILL_CAP);

    const matches = Math.max(0, Math.trunc(finiteOr(state.matches, 0)));

    const alpha = matches < CALIBRATION_MATCHES
        ? SUBSCORE_ALPHA_NEW
        : SUBSCORE_ALPHA_SETTLED;

    const oldSubs = state.subScores || {};
    const subScores = {};

    for (const key of ["pot", "position", "safety", "break", "clutch"]) {
        const old = clamp(
            finiteOr(oldSubs[key], SUBSCORE_BASELINE), 0, 1000);
        const observed = feedSubScores[key];
        subScores[key] = observed === null || observed === undefined
            ? old
            : Math.round(clamp(old + alpha * (observed - old), 0, 1000));
    }

    return {
        point,
        subScores,
        matches,
        wins: Math.max(0, Math.trunc(finiteOr(state.wins, 0))),
        losses: Math.max(0, Math.trunc(finiteOr(state.losses, 0))),
        winStreak: Math.max(0, Math.trunc(finiteOr(state.winStreak, 0))),
        lossStreak: Math.max(0, Math.trunc(finiteOr(state.lossStreak, 0))),
        confidence: confidenceFor(matches)
    };

}

/**
 * Slow decay after inactivity. Pure.
 * No decay inside the grace period; after that 10 points per
 * full idle week, capped at 100, always TOWARDS 1000 - decay
 * never pushes a strong player below baseline or a weak player
 * further down.
 */
export function applyDecay(point, daysInactive) {

    const p = clamp(finiteOr(point, SKILL_BASELINE), SKILL_FLOOR, SKILL_CAP);
    const days = Math.max(0, Math.floor(finiteOr(daysInactive, 0)));

    if (days <= DECAY_GRACE_DAYS) {
        return p;
    }

    const weeks = Math.floor((days - DECAY_GRACE_DAYS) / 7);
    const decay = Math.min(DECAY_MAX_POINTS, weeks * DECAY_POINTS_PER_WEEK);

    if (decay <= 0 || p === SKILL_BASELINE) {
        return p;
    }

    return p > SKILL_BASELINE
        ? Math.max(SKILL_BASELINE, p - decay)
        : Math.min(SKILL_BASELINE, p + decay);

}

/**
 * Matchmaking half-width around the seeker's point after
 * `waitedSeconds` in the queue. Low confidence starts wider.
 * +50 every 30s, capped at ±400.
 */
export function searchRange(waitedSeconds, confidence) {

    const waited = Math.max(0, finiteOr(waitedSeconds, 0));
    const conf = clamp(finiteOr(confidence, 0), 0, 1);

    const base = SEARCH_BASE_HALF_WIDTH
        + Math.round((1 - conf) * LOW_CONFIDENCE_EXTRA_WIDTH);

    const halfWidth = Math.min(
        SEARCH_MAX_HALF_WIDTH,
        base + SEARCH_WIDEN_STEP * Math.floor(waited / SEARCH_WIDEN_EVERY_SECONDS)
    );

    return { halfWidth, base, waitedSeconds: waited };

}

/** Seconds until the range first hits its cap (bot-fill time). */
export function secondsToCap(confidence) {

    const conf = clamp(finiteOr(confidence, 0), 0, 1);
    const base = SEARCH_BASE_HALF_WIDTH
        + Math.round((1 - conf) * LOW_CONFIDENCE_EXTRA_WIDTH);

    if (base >= SEARCH_MAX_HALF_WIDTH) {
        return 0;
    }

    return Math.ceil((SEARCH_MAX_HALF_WIDTH - base) / SEARCH_WIDEN_STEP)
        * SEARCH_WIDEN_EVERY_SECONDS;

}

function isAdjacentBand(a, b) {

    const ia = STAKE_BANDS.indexOf(a);
    const ib = STAKE_BANDS.indexOf(b);

    return ia >= 0 && ib >= 0 && Math.abs(ia - ib) === 1;

}

/**
 * Auto-matching decision for one seeker against the waiting pool.
 *
 * Pure: no I/O. The caller supplies the seeker and the
 * candidates it loaded (each: { userId, hiddenPoint,
 * stakeBand, autoMatchEnabled, online }); this function only
 * decides. It NEVER returns a hidden point - the MATCH result
 * carries only the opponent's user id and the range used.
 *
 * @param {object} seeker - { userId, hiddenPoint, stakeBand,
 *   confidence, lossStreak, autoMatchEnabled }
 * @param {object[]} candidates
 * @param {number} waitedSeconds
 * @param {object} [options] - { tiltAcknowledged }
 * @returns {object} one of:
 *   { action: "AUTO_MATCH_OFF" }
 *   { action: "TILT_OFFER", lossStreak, suggestion }
 *   { action: "MATCH", opponentUserId, range, waitedSeconds }
 *   { action: "WAITING", range, waitedSeconds }
 *   { action: "BOT_FILL", stakeBand, range, waitedSeconds }
 *     (bot-fill: no bot is built here - the bot workstream
 *     consumes this signal and supplies a bot from the same
 *     hidden-point band.)
 */
export function findAutoMatch(seeker = {}, candidates = [], waitedSeconds = 0, options = {}) {

    if (seeker.autoMatchEnabled === false) {
        return { action: "AUTO_MATCH_OFF" };
    }

    const lossStreak = Math.max(0, Math.trunc(finiteOr(seeker.lossStreak, 0)));

    // Tilt: offer a break / practice drill. Never force a match
    // onto a tilted player; the caller shows the offer and only
    // re-runs this with tiltAcknowledged: true if the player
    // explicitly chooses to keep playing.
    if (lossStreak >= TILT_LOSS_STREAK && options.tiltAcknowledged !== true) {
        return {
            action: "TILT_OFFER",
            lossStreak,
            suggestion: "break",
            practiceDrill: "safety",
            message: "Three losses in a row. Take a short break " +
                "or run a practice drill before the next match."
        };
    }

    const point = finiteOr(seeker.hiddenPoint, SKILL_BASELINE);
    const range = searchRange(waitedSeconds, seeker.confidence);
    const waited = Math.max(0, finiteOr(waitedSeconds, 0));

    const inRange = (c) => {
        const cp = finiteOr(c.hiddenPoint, SKILL_BASELINE);
        return Math.abs(cp - point) <= range.halfWidth;
    };

    const eligible = (c) => c
        && c.userId
        && c.userId !== seeker.userId
        && c.autoMatchEnabled !== false
        && c.online !== false
        && inRange(c);

    // Same stake band first - closest point wins.
    const sameBand = candidates
        .filter((c) => eligible(c) && c.stakeBand === seeker.stakeBand)
        .sort((a, b) => Math.abs(finiteOr(a.hiddenPoint, SKILL_BASELINE) - point)
            - Math.abs(finiteOr(b.hiddenPoint, SKILL_BASELINE) - point));

    if (sameBand.length > 0) {
        return {
            action: "MATCH",
            opponentUserId: sameBand[0].userId,
            range: range.halfWidth,
            waitedSeconds: waited
        };
    }

    // Nearby stake bands only after waiting - never immediately,
    // so a 1 USDT player is not thrown into a 100 USDT game
    // because the queue was briefly empty.
    if (waited >= NEARBY_TIER_AFTER_SECONDS) {
        const nearby = candidates
            .filter((c) => eligible(c) && isAdjacentBand(c.stakeBand, seeker.stakeBand))
            .sort((a, b) => Math.abs(finiteOr(a.hiddenPoint, SKILL_BASELINE) - point)
                - Math.abs(finiteOr(b.hiddenPoint, SKILL_BASELINE) - point));

        if (nearby.length > 0) {
            return {
                action: "MATCH",
                opponentUserId: nearby[0].userId,
                range: range.halfWidth,
                waitedSeconds: waited
            };
        }
    }

    // Range at its cap and still nobody: hand the bot workstream
    // a fill signal for this band. No bot is built here.
    if (range.halfWidth >= SEARCH_MAX_HALF_WIDTH
        && waited >= secondsToCap(seeker.confidence)) {
        return {
            action: "BOT_FILL",
            stakeBand: seeker.stakeBand,
            pointBand: {
                min: Math.max(SKILL_FLOOR, point - range.halfWidth),
                max: Math.min(SKILL_CAP, point + range.halfWidth)
            },
            range: range.halfWidth,
            waitedSeconds: waited
        };
    }

    return { action: "WAITING", range: range.halfWidth, waitedSeconds: waited };

}

// ============================================================
// LEAK GUARD - the hidden point must never reach the client
// ============================================================

/** Keys that must never appear in anything sent to a client. */
export const FORBIDDEN_CLIENT_KEYS = Object.freeze([
    "hiddenPoint",
    "hidden_point",
    "skillPoint",
    "skill_point",
    "subScores",
    "sub_scores",
    "subPot",
    "sub_pot",
    "subPosition",
    "sub_position",
    "subSafety",
    "sub_safety",
    "subBreak",
    "sub_break",
    "subClutch",
    "sub_clutch",
    "confidence"
]);

/**
 * Throws if `value` (object / array / primitive) contains any
 * forbidden key at any depth. Routes and services call this on
 * a payload before it crosses the wire in tests; the public
 * shapers below are what production code uses.
 */
export function assertNoHiddenFields(value, path = "$") {

    if (Array.isArray(value)) {
        value.forEach((v, i) => assertNoHiddenFields(v, `${path}[${i}]`));
        return;
    }

    if (value && typeof value === "object") {
        for (const [key, v] of Object.entries(value)) {
            if (FORBIDDEN_CLIENT_KEYS.includes(key)) {
                throw new Error(
                    `Hidden skill field leaked at ${path}.${key} - ` +
                    "this must never reach a client."
                );
            }
            assertNoHiddenFields(v, `${path}.${key}`);
        }
    }

}

/**
 * The ONLY matchmaking shape a client may receive. Whitelist,
 * like RankingService.toPublicProfile: a field is present
 * because it is named here, never because it survived a delete.
 * autoMatchEnabled is a preference the player set themselves;
 * the point, sub-scores and confidence are absent by
 * construction.
 */
export function publicMatchmakingStatus(input = {}) {

    return {
        autoMatchEnabled: input.autoMatchEnabled !== false,
        queued: input.queued === true,
        ...(Number.isFinite(Number(input.waitedSeconds))
            ? { waitedSeconds: Math.max(0, Math.trunc(Number(input.waitedSeconds))) }
            : {}),
        ...(typeof input.action === "string"
            ? { action: input.action }
            : {})
    };

}

// ============================================================
// DATABASE - persistence for the pure maths above
// ============================================================
//
// Every method takes the db handle (pool or an open transaction
// client) as its first argument. This module never imports the
// pool, so importing it binds no connection and the pure tests
// need no database.
//
// Rows: player_skill_points (user_id, stake_band) - one per
// band - plus users.auto_match_enabled (migration 050).

const SKILL_COLUMNS = `
    hidden_point,
    sub_pot, sub_position, sub_safety, sub_break, sub_clutch,
    confidence, matches_played, skill_wins, skill_losses,
    win_streak, loss_streak,
    last_match_at, last_active_at
`;

function rowToState(row) {

    if (!row) {
        return null;
    }

    return {
        point: Number(row.hidden_point),
        subScores: {
            pot: Number(row.sub_pot),
            position: Number(row.sub_position),
            safety: Number(row.sub_safety),
            break: Number(row.sub_break),
            clutch: Number(row.sub_clutch)
        },
        confidence: Number(row.confidence),
        matches: Number(row.matches_played),
        wins: Number(row.skill_wins),
        losses: Number(row.skill_losses),
        winStreak: Number(row.win_streak),
        lossStreak: Number(row.loss_streak),
        lastMatchAt: row.last_match_at,
        lastActiveAt: row.last_active_at
    };

}

/**
 * True unless the table exists and the row is missing. A
 * missing table / column (migration 050 not applied yet) means
 * "no preference recorded", which defaults to ON - auto-match
 * must not break on a database that predates this feature.
 * Any other read error also defaults to ON and warns, for the
 * same reason: the toggle is a preference, not a gate that
 * may lock every player out of matchmaking.
 */
export async function isAutoMatchEnabled(db, userId) {

    if (!db || typeof userId !== "string" || !userId) {
        return true;
    }

    try {

        const result = await db.query(
            `SELECT auto_match_enabled FROM users WHERE id = $1`,
            [userId]
        );

        if (result.rows.length === 0) {
            return true;
        }

        return result.rows[0].auto_match_enabled !== false;

    } catch (error) {

        console.warn(
            "[skill-point] auto-match preference unreadable " +
            `(${error.message}) - defaulting to ON`
        );

        return true;

    }

}

/**
 * Sets the player's auto-match toggle. Only the verified
 * user id (never a body value) and a strict boolean reach
 * the statement. Returns { ok, autoMatchEnabled } or
 * { ok: false, reason: "NOT_SUPPORTED" } when migration 050
 * has not been applied.
 */
export async function setAutoMatchEnabled(db, userId, enabled) {

    if (!db || typeof userId !== "string" || !userId
        || typeof enabled !== "boolean") {
        throw new Error(
            "setAutoMatchEnabled requires a db, a userId and a boolean."
        );
    }

    try {

        const result = await db.query(
            `
            UPDATE users
            SET auto_match_enabled = $2, updated_at = NOW()
            WHERE id = $1
            RETURNING auto_match_enabled
            `,
            [userId, enabled]
        );

        if (result.rows.length === 0) {
            return { ok: false, reason: "NOT_FOUND" };
        }

        return {
            ok: true,
            autoMatchEnabled: result.rows[0].auto_match_enabled !== false
        };

    } catch (error) {

        // 42703 = undefined_column: migration 050 not applied.
        if (error.code === "42703") {
            return { ok: false, reason: "NOT_SUPPORTED" };
        }

        throw error;

    }

}

async function skillTableExists(client) {

    const result = await client.query(
        `SELECT to_regclass('public.player_skill_points') AS t`
    );

    return result.rows.length > 0 && result.rows[0].t !== null;

}

async function loadSkillRow(client, userId, band) {

    const result = await client.query(
        `
        SELECT ${SKILL_COLUMNS}
        FROM player_skill_points
        WHERE user_id = $1 AND stake_band = $2
        FOR UPDATE
        `,
        [userId, band]
    );

    return result.rows.length > 0 ? result.rows[0] : null;

}

async function writeSkillRow(client, userId, band, next, now) {

    await client.query(
        `
        INSERT INTO player_skill_points (
            user_id, stake_band,
            hidden_point,
            sub_pot, sub_position, sub_safety, sub_break, sub_clutch,
            confidence, matches_played, skill_wins, skill_losses,
            win_streak, loss_streak,
            last_match_at, last_active_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                $11, $12, $13, $14, $15, $15, NOW())
        ON CONFLICT (user_id, stake_band)
        DO UPDATE SET
            hidden_point = EXCLUDED.hidden_point,
            sub_pot = EXCLUDED.sub_pot,
            sub_position = EXCLUDED.sub_position,
            sub_safety = EXCLUDED.sub_safety,
            sub_break = EXCLUDED.sub_break,
            sub_clutch = EXCLUDED.sub_clutch,
            confidence = EXCLUDED.confidence,
            matches_played = EXCLUDED.matches_played,
            skill_wins = EXCLUDED.skill_wins,
            skill_losses = EXCLUDED.skill_losses,
            win_streak = EXCLUDED.win_streak,
            loss_streak = EXCLUDED.loss_streak,
            last_match_at = EXCLUDED.last_match_at,
            last_active_at = EXCLUDED.last_active_at,
            updated_at = NOW()
        `,
        [
            userId, band,
            next.point,
            next.subScores.pot, next.subScores.position,
            next.subScores.safety, next.subScores.break,
            next.subScores.clutch,
            next.confidence, next.matches,
            next.wins, next.losses,
            next.winStreak, next.lossStreak,
            now
        ]
    );

}

/**
 * Applies one settled match to BOTH players' hidden points in
 * the match's stake band. Must run inside the caller's
 * transaction (the settlement transaction) - the client is
 * passed in, never taken from a pool.
 *
 * If migration 050 has not been applied, returns
 * { applied: false, reason: "TABLE_MISSING" } and writes
 * nothing - the settlement still commits. Shot stats are
 * optional: with none, only the win/loss moves the point and
 * the sub-scores stay where they were.
 *
 * The return value is for server logs / internal dashboards
 * ONLY. It carries hidden points and must never be put into
 * an API response, a socket emit or a match-history row -
 * RankingService deliberately drops it.
 */
export async function recordMatchResults(client, {
    matchId,
    winnerUserId,
    loserUserId,
    entryFeeUnits = 0,
    winnerStats = null,
    loserStats = null,
    now = new Date()
} = {}) {

    if (!client || !matchId || !winnerUserId || !loserUserId) {
        throw new Error(
            "recordMatchResults requires a client, a matchId " +
            "and both player ids."
        );
    }

    if (winnerUserId === loserUserId) {
        throw new Error(
            "A match cannot be won and lost by the same player."
        );
    }

    if (!(await skillTableExists(client))) {

        console.warn(
            "[skill-point] player_skill_points table missing " +
            "(migration 050 not applied) - hidden point NOT " +
            `updated for match ${matchId}`
        );

        return { applied: false, reason: "TABLE_MISSING", matchId };

    }

    const band = stakeBandFor(entryFeeUnits);
    const nowDate = now instanceof Date ? now : new Date(now);

    // Both rows, locked, deterministic order - same deadlock
    // rule as RankingService: order by id, never by role.
    const ids = [winnerUserId, loserUserId].sort();

    const rows = new Map();

    for (const id of ids) {
        rows.set(id, await loadSkillRow(client, id, band));
    }

    const before = (id) => {
        const row = rows.get(id);
        return row ? rowToState(row) : {
            point: SKILL_BASELINE,
            subScores: {},
            matches: 0, wins: 0, losses: 0,
            winStreak: 0, lossStreak: 0,
            lastMatchAt: null, lastActiveAt: null
        };
    };

    const winnerBefore = before(winnerUserId);
    const loserBefore = before(loserUserId);

    // Decay first, on the point each player brings in: a
    // player returning after a month does not keep a stale
    // point, and the decay is applied once here, not on read.
    const daysSince = (state) => {
        const last = state.lastActiveAt || state.lastMatchAt;
        if (!last) {
            return 0;
        }
        const ms = nowDate.getTime() - new Date(last).getTime();
        return Math.floor(ms / 86_400_000);
    };

    const winnerDecayed = {
        ...winnerBefore,
        point: applyDecay(winnerBefore.point, daysSince(winnerBefore))
    };

    const loserDecayed = {
        ...loserBefore,
        point: applyDecay(loserBefore.point, daysSince(loserBefore))
    };

    const winnerNext = updateAfterMatch(winnerDecayed, {
        won: true,
        opponentPoint: loserDecayed.point,
        stats: winnerStats || {}
    });

    const loserNext = updateAfterMatch(loserDecayed, {
        won: false,
        opponentPoint: winnerDecayed.point,
        stats: loserStats || {}
    });

    await writeSkillRow(client, winnerUserId, band, winnerNext, nowDate);
    await writeSkillRow(client, loserUserId, band, loserNext, nowDate);

    return {
        applied: true,
        matchId,
        stakeBand: band,
        winner: {
            userId: winnerUserId,
            before: winnerBefore.point,
            after: winnerNext.point,
            delta: winnerNext.delta,
            confidence: winnerNext.confidence,
            matches: winnerNext.matches,
            smurf: winnerNext.smurf,
            tilted: winnerNext.tilted,
            flagForReview: winnerNext.flagForReview
        },
        loser: {
            userId: loserUserId,
            before: loserBefore.point,
            after: loserNext.point,
            delta: loserNext.delta,
            confidence: loserNext.confidence,
            matches: loserNext.matches,
            smurf: loserNext.smurf,
            tilted: loserNext.tilted,
            flagForReview: loserNext.flagForReview
        }
    };

}

/**
 * Applies ONE drill result to the player's PRACTICE-band
 * hidden point. The drill-feed consumer (cross-workstream
 * issue 7): DrillService emits feed records, server.js hands
 * each one to this function with the pool.
 *
 * Sub-scores only (see applyDrillUpdate): the point, the
 * match counts, the streaks and last_match_at are left
 * exactly as they were - the writer below updates only the
 * five sub-score columns plus last_active_at, so a drill can
 * never manufacture a match, a win, or a matchmaking move
 * on its own. A drill result for a player with no row yet
 * creates the practice-band row at baseline (all other
 * columns take the migration 050 defaults).
 *
 * If migration 050 has not been applied, returns
 * { applied: false, reason: "TABLE_MISSING" } and writes
 * nothing. The caller (server.js) logs any other failure
 * and carries on - a drill's Coins and score were already
 * returned to the player and must never be undone by a
 * statistics write.
 *
 * The return value is for server logs ONLY. It carries
 * sub-scores and must never be put into an API response, a
 * socket emit or a match-history row.
 */
export async function recordDrillResult(client, {
    userId,
    record,
    now = new Date()
} = {}) {

    if (!client || typeof userId !== "string" || !userId || !record) {
        throw new Error(
            "recordDrillResult requires a client, a userId and a drill record."
        );
    }

    if (!(await skillTableExists(client))) {

        console.warn(
            "[skill-point] player_skill_points table missing " +
            "(migration 050 not applied) - drill feed NOT " +
            `applied for player ${userId}`
        );

        return { applied: false, reason: "TABLE_MISSING", userId };

    }

    // Drills have no stake: the practice band, and only it.
    const band = stakeBandFor(0);
    const nowDate = now instanceof Date ? now : new Date(now);

    const row = await loadSkillRow(client, userId, band);

    const before = row ? rowToState(row) : {
        point: SKILL_BASELINE,
        subScores: {},
        matches: 0, wins: 0, losses: 0,
        winStreak: 0, lossStreak: 0,
        lastMatchAt: null, lastActiveAt: null
    };

    const next = applyDrillUpdate(before, drillRecordToFeed(record));

    await client.query(
        `
        INSERT INTO player_skill_points (
            user_id, stake_band,
            sub_pot, sub_position, sub_safety, sub_break, sub_clutch,
            last_active_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (user_id, stake_band)
        DO UPDATE SET
            sub_pot = EXCLUDED.sub_pot,
            sub_position = EXCLUDED.sub_position,
            sub_safety = EXCLUDED.sub_safety,
            sub_break = EXCLUDED.sub_break,
            sub_clutch = EXCLUDED.sub_clutch,
            last_active_at = EXCLUDED.last_active_at,
            updated_at = NOW()
        `,
        [
            userId, band,
            next.subScores.pot, next.subScores.position,
            next.subScores.safety, next.subScores.break,
            next.subScores.clutch,
            nowDate
        ]
    );

    return {
        applied: true,
        userId,
        stakeBand: band,
        drill: typeof record.drill === "string" ? record.drill : null,
        score: Number.isFinite(Number(record.score))
            ? Number(record.score)
            : null,
        subScores: next.subScores
    };

}

export default {
    stakeBandFor,
    confidenceFor,
    kFactorFor,
    expectedScore,
    observedSubScores,
    combineSubScores,
    updateAfterMatch,
    applyDrillUpdate,
    applyDecay,
    searchRange,
    secondsToCap,
    findAutoMatch,
    assertNoHiddenFields,
    publicMatchmakingStatus,
    isAutoMatchEnabled,
    setAutoMatchEnabled,
    recordMatchResults,
    recordDrillResult
};
