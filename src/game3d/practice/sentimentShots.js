// ============================================================
// SENTIMENT-DRIVEN SHOT STYLE (2026-12-20, Sir's order)
// ============================================================
//
// "Sometime cue ball spinning, sometime shot fast, sometime
// shot slow like human, all base on sentiment analysis."
//
// Practice MODEL tiers only (MODEL_EASY / MODEL_MEDIUM /
// MODEL_HARD, labelled MODEL on the table, free practice).
// Nothing here is imported by the server, matchmaking or any
// money path; paid bot matches stay OFF and no hidden AI is
// added to paid play. This module only varies HOW a planned
// practice shot is struck - power scale, tip offset (english:
// side spin via the existing CushionEnglish physics, top /
// back spin via CueStrike), execution-error width and how
// long the model appears to think / aim. It never decides
// the outcome: the same physics and rules decide whether the
// ball drops. A fast, spinning shot while trailing is more
// likely to rattle out, exactly as it would for a person.
//
// Sentiment is read from match context a person at the table
// could see: who is ahead (balls potted / remaining), the
// model's recent pot/miss streak, balls remaining, how hard
// the chosen shot is, and the comeback pressure that falls
// out of those. Confidence and arousal are derived, bounded
// scores, not a claim about a mind.
//
// Deterministic under a seed: every draw comes from the
// caller's `random`, and seededRng() below gives tests (and
// replays) a reproducible stream. Same seed + same context
// = same style, same power, same english, same think time.

import { isModelLevel } from "./practiceLevels.js";

export const SHOT_STYLE = Object.freeze({
    NORMAL: "NORMAL",
    SPIN: "SPIN",
    FAST: "FAST",
    SLOW: "SLOW"
});

export const SHOT_STYLES = Object.freeze(Object.values(SHOT_STYLE));

/** Spin flavour for a SPIN shot: side english, follow, draw. */
export const SPIN_KIND = Object.freeze({
    SIDE: "SIDE",
    TOP: "TOP",
    BACK: "BACK"
});

/**
 * Deterministic seedable RNG (mulberry32). Returns a function
 * producing [0, 1), drop-in for Math.random.
 */
export function seededRng(seed = 1) {
    let a = (Number.isFinite(seed) ? Math.floor(seed) : 1) >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, fallback = 0) =>
    (Number.isFinite(v) ? v : fallback);

/**
 * Sentiment state from match context.
 *
 * Accepted context (all optional, aliases tolerated):
 *   scoreDiff          own potted minus opponent potted
 *   ownPotted / oppPotted, ballsRemaining (own) /
 *   oppBallsRemaining  - scoreDiff is derived when absent
 *   streak             signed: +n pots in a row, -n misses
 *   winStreak / lossStreak
 *   difficulty         0 (sitter) .. 1 (very hard), or
 *   chance             the planner's pot chance (difficulty
 *                      = 1 - chance)
 *   eightOn            shooting the 8 (pressure up)
 *
 * @returns frozen {
 *   scoreDiff, trailing, leading, streak, ballsRemaining,
 *   oppBallsRemaining, difficulty, comebackPressure (0..1),
 *   confidence (-1..1), arousal (0..1), label }
 * label: DESPERATE | PRESSURED | NEUTRAL | CONFIDENT | CALM
 * (CALM = leading comfortably, CONFIDENT = hot streak).
 */
export function sentimentFromContext(context = {}) {
    const ctx = context && typeof context === "object" ? context : {};

    const ownRemaining = clamp(
        Math.round(num(ctx.ballsRemaining ?? ctx.ownBallsRemaining, 7)), 0, 7);
    const oppRemaining = clamp(
        Math.round(num(ctx.oppBallsRemaining, 7)), 0, 7);

    let scoreDiff;
    if (Number.isFinite(ctx.scoreDiff)) {
        scoreDiff = Math.round(ctx.scoreDiff);
    } else if (Number.isFinite(ctx.ownPotted) ||
        Number.isFinite(ctx.oppPotted)) {
        scoreDiff = Math.round(num(ctx.ownPotted) - num(ctx.oppPotted));
    } else {
        // Fewer of mine left than theirs = ahead.
        scoreDiff = oppRemaining - ownRemaining;
    }
    scoreDiff = clamp(scoreDiff, -7, 7);

    let streak;
    if (Number.isFinite(ctx.streak)) {
        streak = Math.round(ctx.streak);
    } else {
        streak = Math.round(num(ctx.winStreak) - num(ctx.lossStreak));
    }
    streak = clamp(streak, -8, 8);

    const difficulty = Number.isFinite(ctx.difficulty)
        ? clamp(ctx.difficulty, 0, 1)
        : Number.isFinite(ctx.chance)
            ? clamp(1 - ctx.chance, 0, 1)
            : 0.4;

    const trailing = Math.max(0, -scoreDiff);
    const leading = Math.max(0, scoreDiff);
    // Late game: few balls left either side raises the stakes.
    const late = clamp(1 - Math.min(ownRemaining, oppRemaining) / 7, 0, 1);

    // Comeback pressure: behind, cold, opponent nearly out,
    // on the 8. Bounded 0..1.
    const comebackPressure = clamp(
        trailing * 0.16 +
        Math.max(0, -streak) * 0.11 +
        (oppRemaining <= 2 ? 0.22 : oppRemaining <= 4 ? 0.08 : 0) +
        late * 0.10 +
        (ctx.eightOn ? 0.18 : 0),
        0, 1);

    // Confidence: ahead and/or hot, dented by a cold streak.
    const confidence = clamp(
        leading * 0.14 - trailing * 0.13 + streak * 0.13, -1, 1);

    // Arousal: how "amped" the stroke gets - pressure and a
    // hot hand both raise it; a comfortable lead lowers it.
    const arousal = clamp(
        0.35 + comebackPressure * 0.55 +
        Math.max(0, streak) * 0.05 - leading * 0.05,
        0, 1);

    const label = comebackPressure >= 0.62 ? "DESPERATE"
        : comebackPressure >= 0.34 ? "PRESSURED"
        : streak >= 2 && confidence > 0.15 ? "CONFIDENT"
        : leading >= 2 ? "CALM"
        : "NEUTRAL";

    return Object.freeze({
        scoreDiff,
        trailing,
        leading,
        streak,
        ballsRemaining: ownRemaining,
        oppBallsRemaining: oppRemaining,
        difficulty,
        comebackPressure,
        confidence,
        arousal,
        label
    });
}

// Base style mix per tier, before sentiment. HARD plays the
// most controlled spin and the least wild pace; EASY is the
// wildest hand (most fast shots) but its aim error stays the
// tier's own - style never makes EASY accurate.
const BASE_PROBABILITIES = Object.freeze({
    MODEL_EASY: Object.freeze(
        { NORMAL: 0.42, SPIN: 0.16, FAST: 0.24, SLOW: 0.18 }),
    MODEL_MEDIUM: Object.freeze(
        { NORMAL: 0.52, SPIN: 0.20, FAST: 0.13, SLOW: 0.15 }),
    MODEL_HARD: Object.freeze(
        { NORMAL: 0.50, SPIN: 0.30, FAST: 0.08, SLOW: 0.12 })
});

const MIN_STYLE_PROBABILITY = 0.03;

/**
 * Style probabilities for a tier under a sentiment state.
 * Trailing / cold / comeback pressure pushes FAST + SPIN
 * (risk to get back in it); leading pushes calm SLOW; a hard
 * shot pushes deliberate SLOW and away from FAST; an easy
 * shot with confidence invites FAST / SPIN flair. Every style
 * keeps a floor so variation never fully switches off.
 * Non-MODEL levels get NORMAL with probability 1 - this
 * feature is practice-MODEL scoped.
 */
export function styleProbabilities(level, sentiment) {
    if (!isModelLevel(level)) {
        return Object.freeze(
            { NORMAL: 1, SPIN: 0, FAST: 0, SLOW: 0 });
    }
    const s = sentiment && typeof sentiment === "object"
        ? sentiment : sentimentFromContext({});
    const p = { ...BASE_PROBABILITIES[level] };

    const pressure = clamp(num(s.comebackPressure), 0, 1);
    const lead = clamp(num(s.leading) / 4, 0, 1);
    const hot = clamp(Math.max(0, num(s.streak)) / 4, 0, 1);
    const difficulty = clamp(num(s.difficulty, 0.4), 0, 1);
    const easyShot = clamp(1 - difficulty, 0, 1);

    // Chasing the game: hit it harder, spin it more, rarely
    // nurse it.
    p.FAST += 0.22 * pressure;
    p.SPIN += 0.10 * pressure;
    p.SLOW -= 0.13 * pressure;
    p.NORMAL -= 0.19 * pressure;

    // Ahead: calm, soft, controlled; less need for pace.
    p.SLOW += 0.18 * lead;
    p.SPIN += 0.04 * lead;
    p.FAST -= 0.09 * lead;
    p.NORMAL -= 0.13 * lead;

    // Hot hand: a little flair.
    p.SPIN += 0.06 * hot;
    p.FAST += 0.05 * hot;
    p.NORMAL -= 0.11 * hot;

    // Shot difficulty: hard shots get time and a soft touch;
    // sitters invite pace and spin.
    p.SLOW += 0.14 * difficulty;
    p.FAST -= 0.10 * difficulty;
    p.SPIN -= 0.03 * difficulty;
    p.NORMAL -= 0.01 * difficulty;
    p.FAST += 0.05 * easyShot * clamp(num(s.confidence) + 0.5, 0, 1);
    p.SPIN += 0.04 * easyShot;

    for (const style of SHOT_STYLES) {
        p[style] = Math.max(MIN_STYLE_PROBABILITY, p[style]);
    }
    const total = SHOT_STYLES.reduce((sum, style) => sum + p[style], 0);
    for (const style of SHOT_STYLES) {
        p[style] /= total;
    }
    return Object.freeze(p);
}

/** Draw one style for (level, context) from `random`. */
export function chooseShotStyle(level, context = {}, random = Math.random) {
    const sentiment = sentimentFromContext(context);
    const probabilities = styleProbabilities(level, sentiment);
    let roll = clamp(num(random(), 0.5), 0, 0.999999);
    let style = SHOT_STYLE.NORMAL;
    for (const candidate of SHOT_STYLES) {
        roll -= probabilities[candidate];
        if (roll < 0) {
            style = candidate;
            break;
        }
        style = candidate;
    }
    return Object.freeze({ style, sentiment, probabilities });
}

// Per-tier execution ranges. EASY is wilder (bigger pace and
// spin swings, wider error multiplier); HARD is controlled
// (smaller swings). Aim/power sigma multipliers scale the
// tier's OWN sigma in PracticeAI.execute(), so tier ordering
// is preserved: EASY stays missable, HARD's base sigma is 0
// and spin/power - not aim wander - is its variation.
const STYLE_RANGES = Object.freeze({
    MODEL_EASY: Object.freeze({
        fastPower: [1.22, 1.50], slowPower: [0.76, 0.90],
        spinPower: [0.94, 1.12], spinMagnitude: [0.45, 0.85],
        aimSigma: { NORMAL: 1, SPIN: 1.30, FAST: 1.60, SLOW: 0.80 },
        powerSigma: { NORMAL: 1, SPIN: 1.25, FAST: 1.45, SLOW: 0.85 }
    }),
    MODEL_MEDIUM: Object.freeze({
        fastPower: [1.18, 1.40], slowPower: [0.78, 0.90],
        spinPower: [0.95, 1.10], spinMagnitude: [0.38, 0.70],
        aimSigma: { NORMAL: 1, SPIN: 1.20, FAST: 1.40, SLOW: 0.78 },
        powerSigma: { NORMAL: 1, SPIN: 1.15, FAST: 1.30, SLOW: 0.85 }
    }),
    MODEL_HARD: Object.freeze({
        fastPower: [1.14, 1.30], slowPower: [0.80, 0.91],
        spinPower: [0.96, 1.08], spinMagnitude: [0.30, 0.58],
        aimSigma: { NORMAL: 1, SPIN: 1.10, FAST: 1.20, SLOW: 0.85 },
        powerSigma: { NORMAL: 1, SPIN: 1.10, FAST: 1.20, SLOW: 0.90 }
    })
});

// Thinking time by style, ms [low, high] before difficulty /
// pressure scaling: FAST snaps, SLOW deliberates.
const THINK_MS = Object.freeze({
    NORMAL: [900, 1500],
    SPIN: [1100, 1900],
    FAST: [350, 700],
    SLOW: [1600, 2600]
});

const between = (random, [lo, hi]) => lo + (hi - lo) * clamp(random(), 0, 1);

/**
 * Apply a chosen style to a planned shot. Returns a NEW plan;
 * the input is untouched. Direction and called pocket never
 * change - style is execution, not a different decision, and
 * physics still decides the outcome.
 *
 * Power bounds: FAST is capped at 0.95, SLOW never drops
 * below 72% of planned power (it still has to reach), every
 * style stays inside [0.02, 0.98]. English stays inside the
 * unit tip disc (magnitude <= 0.9); an existing draw the
 * planner chose to avoid a scratch is kept, not overwritten.
 *
 * The returned plan gains: style, spinKind (SPIN only),
 * sentiment, styleProbabilities, powerMultiplier, thinkMs,
 * aimSigmaMultiplier, powerSigmaMultiplier.
 */
export function applyShotStyle(plan, decision, {
    level, random = Math.random
} = {}) {
    if (!plan || !isModelLevel(level) || plan.kind === "BREAK") {
        return plan;
    }
    const style = decision && SHOT_STYLES.includes(decision.style)
        ? decision.style : SHOT_STYLE.NORMAL;
    const sentiment = decision?.sentiment || sentimentFromContext({});
    const ranges = STYLE_RANGES[level];

    let powerMultiplier = 1;
    let englishX = num(plan.englishX);
    let englishY = num(plan.englishY);
    let spinKind = null;

    if (style === SHOT_STYLE.FAST) {
        powerMultiplier = between(random, ranges.fastPower);
    } else if (style === SHOT_STYLE.SLOW) {
        powerMultiplier = between(random, ranges.slowPower);
    } else if (style === SHOT_STYLE.SPIN) {
        powerMultiplier = between(random, ranges.spinPower);
        const magnitude = between(random, ranges.spinMagnitude);
        const sign = random() < 0.5 ? -1 : 1;
        const roll = random();
        // Existing planner draw (scratch avoidance) wins: keep
        // its sign and add side english beside it.
        if (englishY <= -0.3) {
            spinKind = SPIN_KIND.BACK;
            englishX = sign * magnitude * 0.7;
        } else if (roll < 0.5) {
            spinKind = SPIN_KIND.SIDE;
            englishX = sign * magnitude;
            englishY = englishY || (random() - 0.5) * 0.3;
        } else if (roll < 0.78) {
            spinKind = SPIN_KIND.TOP;
            englishY = magnitude;
            englishX = (random() - 0.5) * 0.4;
        } else {
            spinKind = SPIN_KIND.BACK;
            englishY = -magnitude;
            englishX = (random() - 0.5) * 0.4;
        }
        // Stay inside the tip disc with margin (miscue limit
        // is enforced again by ShotController.setEnglish).
        const disc = Math.hypot(englishX, englishY);
        if (disc > 0.9) {
            englishX *= 0.9 / disc;
            englishY *= 0.9 / disc;
        }
    } else {
        powerMultiplier = between(random, [0.97, 1.03]);
    }

    const planned = clamp(num(plan.power, 0.3), 0.02, 1);
    let power = planned * powerMultiplier;
    if (style === SHOT_STYLE.FAST) {
        power = Math.min(power, 0.95);
    }
    if (style === SHOT_STYLE.SLOW) {
        power = Math.max(power, planned * 0.72);
    }
    power = clamp(power, 0.02, 0.98);

    // Harder shot = longer look; pressure shortens a FAST
    // snap further and barely dents a SLOW deliberation.
    let thinkMs = between(random, THINK_MS[style]);
    thinkMs *= 1 + 0.4 * sentiment.difficulty;
    if (style === SHOT_STYLE.FAST) {
        thinkMs *= 1 - 0.25 * sentiment.comebackPressure;
    }
    thinkMs = Math.round(clamp(thinkMs, 250, 3600));

    return {
        ...plan,
        power,
        englishX,
        englishY,
        style,
        spinKind,
        sentiment,
        styleProbabilities: decision?.probabilities ||
            styleProbabilities(level, sentiment),
        powerMultiplier: power / planned,
        thinkMs,
        aimSigmaMultiplier: ranges.aimSigma[style],
        powerSigmaMultiplier: ranges.powerSigma[style]
    };
}

/**
 * One call: sentiment -> style -> styled plan. Context may
 * carry `chance` (planner pot chance) for difficulty; when
 * absent the plan's own chance is used.
 */
export function stylePlannedShot(plan, {
    level, context = {}, random = Math.random
} = {}) {
    if (!plan || !isModelLevel(level) || plan.kind === "BREAK") {
        return plan;
    }
    const ctx = { ...context };
    if (!Number.isFinite(ctx.chance) && Number.isFinite(plan.chance)) {
        ctx.chance = plan.chance;
    }
    const decision = chooseShotStyle(level, ctx, random);
    return applyShotStyle(plan, decision, { level, random });
}
