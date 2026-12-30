// ============================================================
// ADAPTIVE PRACTICE MODELS (Step468, Sir 29 Dec 2026)
// ============================================================
//
// Three new practice models. Each holds a TOTAL win-ratio
// target over every match played in that model, You:Computer:
//
//   One USDT 40/60  you ~40 of 100, computer ~60 (Sir 29 Dec)
//   Two USDT 30/70  you ~30, computer ~70
//   Higher USDT 10/90  you ~10, computer ~90 (near-strongest)
//
// After EVERY finished match the total ratio is re-evaluated
// and the computer's skill for the NEXT match is adjusted:
// you are winning more than the target -> computer stronger
// next match; less -> computer easier (Step469, Sir 29 Dec:
// continuously, every match, total ratio maintained - e.g.
// Two USDT over 10 matches aims You 3 : Computer 7, spread
// out, never the first 3 handed over then nothing).
// Streak guard: 2+ human wins in a row -> computer jumps
// materially stronger next match so the streak is cut;
// a computer streak longer than the ratio implies eases it
// back. ONE USDT ONLY opens with a warm-up: the computer
// plays very loose until your first win in that model, then
// ratio control takes over from the next match. Two/Higher
// are ratio-only from match one (no Higher first-win).
// Skill only widens/narrows hand error + planning for the
// whole next match; shots inside a match are never rigged.
// Practice only, free, disclosed computer, never paid /
// ranked / money.
//
// Step488 calibration (audit 30 Dec): at the old Higher
// anchor skill 1.15 the human still won ~23%, and only at
// the old 1.30 ceiling ~9.5% - so the anchor sat far too
// low and the ceiling saturated with no headroom left for
// the streak guard. Anchors are now One ~0.78, Two ~1.00,
// Higher ~1.27, with ceiling/headroom to 1.45 (PracticeAI
// tuningFor extrapolates past 1.30 toward, never to, an
// exact hand). The controller is cumulative and indefinite:
// skill is an integral of every result ever recorded in
// the model (no window, decay or reset; it persists
// on-device), each match moving it by
//   STEP * ((humanWon ? 1 : 0) - humanTarget)
// so a human win strengthens the computer by
// STEP*(1-target) and a computer win eases it by
// STEP*target - the ratio of the two steps is exactly the
// target ratio, expected drift is zero only at target, and
// the step size never shrinks as the total grows (the old
// shrunk-ratio desired value did, and clamped at 1.30).
// Computer-streak easing is smooth, not a cliff: the old
// rule dropped desired skill by 0.15 in one match the
// moment the streak passed its allowance; now every
// computer win eases by the integral step and the extra
// streak ease grows continuously from ~0.006 past the
// allowance toward a 0.05 cap. Human-streak boost and
// computer-streak ease are temporary overlays on the
// cumulative base (removed when the streak ends), so they
// spread wins without biasing the long-run ratio. The
// stored skill is clamped to [0, 1.45] (anti-windup: excess
// past the ceiling is not banked, so one computer win
// always starts easing again).
//
// State per model persists on-device (localStorage), so the
// total ratio survives sessions. Storage is injectable for
// tests; any storage failure falls back to memory.

// Step488 anchors: skill the cumulative controller starts
// from (and returns to at exactly the target ratio).
export const ADAPTIVE_MODELS = Object.freeze({
    ADAPTIVE_40: Object.freeze({
        id: "ADAPTIVE_40", humanTarget: 0.40, startSkill: 0.78
    }),
    ADAPTIVE_30: Object.freeze({
        id: "ADAPTIVE_30", humanTarget: 0.30, startSkill: 1.00
    }),
    // Skill >1 extrapolates past Hard toward (never to) the
    // exact hand; see PracticeAI tuningFor. Audit: 1.15 ->
    // human ~23%, 1.30 -> ~9.5%, so 1.27 anchors Higher
    // near 10% with headroom to the 1.45 ceiling.
    ADAPTIVE_10: Object.freeze({
        id: "ADAPTIVE_10", humanTarget: 0.10, startSkill: 1.27
    })
});

export function isAdaptiveLevel(id) {
    return Object.prototype.hasOwnProperty.call(ADAPTIVE_MODELS, id);
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Skill bounds for ratio play (the One USDT warm-up below
// is the only skill under the floor). Ceiling 1.45 gives
// Higher ~0.18 headroom over its anchor instead of the old
// 1.30 ceiling that saturated (Step488 audit).
export const ADAPTIVE_SKILL_FLOOR = 0;
export const ADAPTIVE_SKILL_CEILING = 1.45;
// Cumulative integral step: one match moves the base skill
// by STEP*((humanWon?1:0)-target), indefinitely, however
// many matches are already in the total.
export const ADAPTIVE_INTEGRAL_STEP = 0.08;
// Back-compat aliases (Step468/469 names): GAIN is now the
// integral step, MAX_STEP its largest one-match move.
export const ADAPTIVE_GAIN = ADAPTIVE_INTEGRAL_STEP;
export const ADAPTIVE_MAX_STEP = ADAPTIVE_INTEGRAL_STEP;
// Step469: One USDT opening warm-up skill (below Easy=0;
// PracticeAI tuningFor extrapolates looser). Only until the
// first human win in One USDT; other models never use it.
export const ADAPTIVE_OPENING_SKILL = -0.5;
export const ADAPTIVE_OPENING_MODEL = "ADAPTIVE_40";
// Human-streak guard: temporary boost on top of the
// cumulative base, +BOOST per streak win past the first,
// capped. With the integral step a 2nd straight Higher win
// drives skill to the 1.45 ceiling (harder than the old
// 1.30 saturation), cutting the streak next match.
export const ADAPTIVE_STREAK_BOOST = 0.05;
export const ADAPTIVE_STREAK_BOOST_CAP = 0.14;
// Largest one-match move a streak win can make.
export const ADAPTIVE_STREAK_STEP =
    ADAPTIVE_INTEGRAL_STEP + ADAPTIVE_STREAK_BOOST;
// Computer-streak ease: temporary, smooth. Past the ratio
// allowance it grows as MAX*(1-exp(-excess/TAU)) - first
// excess match eases only ~0.006 extra, no cliff.
export const ADAPTIVE_COMPUTER_EASE_MAX = 0.05;
export const ADAPTIVE_COMPUTER_EASE_TAU = 8;

export const HIGHER_BLOCK_SIZE = 10;
export const HIGHER_BLOCK_MAX_HUMAN_WINS = 1;
export function freshAdaptiveState(id) {
    const model = ADAPTIVE_MODELS[id];
    return {
        matches: 0, humanWins: 0, humanStreak: 0, computerStreak: 0,
        blockMatches: 0, blockHumanWins: 0,
        skill: model ? model.startSkill : 0.5
    };
}
export function higherBlock(state) {
    const bm = Math.max(0, Math.min(9, state?.blockMatches|0));
    const bw = Math.max(0, Math.min(1, state?.blockHumanWins|0));
    return { blockMatches: bm, blockHumanWins: bw, capped: bw >= 1 };
}

/** Total human win ratio so far, or null before any match. */
export function totalHumanRatio(state) {
    return state && state.matches > 0
        ? state.humanWins / state.matches : null;
}

/**
 * Skill the computer plays the NEXT match at. One USDT
 * before your first win there = opening warm-up (very
 * loose, Sir: first match human wins, then the AI starts
 * working to the ratio). Everything else = stored ratio
 * skill. Two/Higher are ratio-only from match one.
 */
export function skillForNextMatch(state, id) {
    const model = ADAPTIVE_MODELS[id];
    if (!model) return null;
    const s = state && Number.isFinite(state.skill)
        ? state : freshAdaptiveState(id);
    if (id === ADAPTIVE_OPENING_MODEL && !(s.humanWins > 0)) {
        return ADAPTIVE_OPENING_SKILL;
    }
    if (id === "ADAPTIVE_10") {
        const b = higherBlock(s);
        if (b.capped) return ADAPTIVE_SKILL_CEILING;
        // Spread the single allowed win: pressure eases as block
        // progresses without a win, strongest on match 10.
        const ease = [0,0,0.02,0.05,0.09,0.14,0.21,0.30,0.42,0.60][b.blockMatches] || 0;
        return clamp(s.skill - ease, 0.55, ADAPTIVE_SKILL_CEILING);
    }
    return clamp(s.skill, ADAPTIVE_SKILL_FLOOR, ADAPTIVE_SKILL_CEILING);
}

/** Computer streak the ratio itself implies (10/90 -> 9). */
export function computerStreakAllowance(id) {
    const model = ADAPTIVE_MODELS[id];
    if (!model) return 0;
    return Math.max(1,
        Math.round((1 - model.humanTarget) / model.humanTarget + 1e-9));
}

/**
 * Temporary anti-streak boost included in stored skill
 * while a human streak of `humanStreak` is live. Zero for
 * a single win; removed when the streak ends, so it never
 * becomes part of the cumulative base.
 */
export function humanStreakBoost(humanStreak) {
    if (!(humanStreak >= 2)) return 0;
    return Math.min(ADAPTIVE_STREAK_BOOST_CAP,
        ADAPTIVE_STREAK_BOOST * (humanStreak - 1));
}

/**
 * Temporary ease subtracted from stored skill while a
 * computer streak past the ratio allowance is live.
 * Smooth in the streak: 0 at the allowance, ~0.006 one
 * past it, approaching the cap - never a one-match cliff.
 */
export function computerStreakEase(id, computerStreak) {
    const excess = (computerStreak || 0) - computerStreakAllowance(id);
    if (!(excess > 0)) return 0;
    return ADAPTIVE_COMPUTER_EASE_MAX *
        (1 - Math.exp(-excess / ADAPTIVE_COMPUTER_EASE_TAU));
}

/**
 * Re-evaluate after one finished match and adjust the skill
 * for the next match. Pure: returns the new state plus what
 * changed, for the picker / result line.
 */
export function recordAdaptiveMatch(state, id, humanWon) {
    const model = ADAPTIVE_MODELS[id];
    if (!model) return null;
    const prev = state && Number.isFinite(state.skill)
        ? state : freshAdaptiveState(id);
    const matches = (prev.matches || 0) + 1;
    const humanWins = (prev.humanWins || 0) + (humanWon ? 1 : 0);
    const humanStreak = humanWon ? (prev.humanStreak || 0) + 1 : 0;
    const computerStreak = humanWon ? 0 : (prev.computerStreak || 0) + 1;
    let blockMatches = prev.blockMatches|0;
    let blockHumanWins = prev.blockHumanWins|0;
    if (id === "ADAPTIVE_10") {
        blockMatches += 1;
        if (humanWon) blockHumanWins += 1;
        if (blockMatches >= HIGHER_BLOCK_SIZE) { blockMatches = 0; blockHumanWins = 0; }
    }
    // Cumulative integral (Step488): recover the base skill
    // by removing the temporary streak overlay included in
    // the stored skill, then add this match's integral
    // step. At exactly the target ratio over any total the
    // steps sum to zero and the base sits at the anchor;
    // above target it keeps strengthening, below it keeps
    // easing, indefinitely - the step never shrinks with
    // the size of the total. One USDT warm-up matches count
    // too: losses before the first win ease the base, the
    // first win strengthens it, ratio control from there.
    const baseBefore = prev.skill -
        humanStreakBoost(prev.humanStreak || 0) +
        computerStreakEase(id, prev.computerStreak || 0);
    const delta = ADAPTIVE_INTEGRAL_STEP *
        ((humanWon ? 1 : 0) - model.humanTarget);
    const baseSkill = baseBefore + delta;
    // Temporary streak overlays on the cumulative base:
    // human streak 2+ plays materially stronger next match
    // (Higher: to the 1.45 ceiling); computer streak past
    // its allowance eases smoothly, a little more each
    // match, never the old 0.15 one-match cliff. Both are
    // removed when the streak ends.
    const streakBoost = humanStreakBoost(humanStreak);
    const streakEase = computerStreakEase(id, computerStreak);
    const streakGuard = humanStreak >= 2 ? "human-streak"
        : computerStreak > computerStreakAllowance(id)
            ? "computer-streak" : null;
    // One USDT opening transition: the match you first win
    // was played at warm-up skill; ratio control starts
    // NOW at the cumulative skill instead of crawling up
    // from loose over several matches.
    const openingTransition = id === ADAPTIVE_OPENING_MODEL &&
        humanWon && !(prev.humanWins > 0);
    const skillBefore = skillForNextMatch(prev, id);
    // Anti-windup clamp: excess past ceiling/floor is not
    // banked, so the next opposite result eases/strengthens
    // immediately instead of unwinding a saturated integral.
    const skill = clamp(baseSkill + streakBoost - streakEase,
        ADAPTIVE_SKILL_FLOOR, ADAPTIVE_SKILL_CEILING);
    return {
        state: { matches, humanWins, humanStreak, computerStreak, blockMatches, blockHumanWins, skill },
        totalRatio: humanWins / matches,
        target: model.humanTarget,
        humanStreak, computerStreak, streakGuard, openingTransition,
        delta, baseSkill, streakBoost, streakEase,
        skillBefore,
        skillAfter: skillForNextMatch(
            { matches, humanWins, blockMatches, blockHumanWins, skill }, id),
        blockMatches, blockHumanWins,
        blockCapped: id === "ADAPTIVE_10" && blockHumanWins >= 1,
        direction: skill > prev.skill + 1e-9 ? "stronger"
            : skill < prev.skill - 1e-9 ? "easier" : "same"
    };
}

const STORAGE_KEY = "8ballx.adaptivePractice.v1";

function defaultStorage() {
    try {
        return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
        return null;
    }
}

/** On-device store: { load(id), save(id, state), summary(id) } */
export function createAdaptiveStore(storage = defaultStorage()) {
    let memory = {};
    const readAll = () => {
        try {
            const raw = storage && storage.getItem(STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : null;
            if (parsed && typeof parsed === "object") memory = parsed;
        } catch { /* memory fallback */ }
        return memory;
    };
    return {
        load(id) {
            const all = readAll();
            const s = all[id];
            if (s && Number.isFinite(s.skill) &&
                Number.isFinite(s.matches)) {
                return {
                    matches: Math.max(0, s.matches | 0),
                    humanWins: clamp(s.humanWins | 0, 0, s.matches | 0),
                    humanStreak: Math.max(0, s.humanStreak | 0),
                    computerStreak: Math.max(0, s.computerStreak | 0),
                    blockMatches: Math.max(0, Math.min(9, s.blockMatches | 0)),
                    blockHumanWins: Math.max(0, Math.min(1, s.blockHumanWins | 0)),
                    skill: clamp(s.skill,
                        ADAPTIVE_SKILL_FLOOR, ADAPTIVE_SKILL_CEILING)
                };
            }
            return freshAdaptiveState(id);
        },
        save(id, state) {
            memory = { ...readAll(), [id]: state };
            try {
                if (storage) {
                    storage.setItem(STORAGE_KEY, JSON.stringify(memory));
                }
            } catch { /* memory only */ }
            return state;
        },
        /** Record a finished match, persist, return the re-evaluation. */
        record(id, humanWon) {
            const result = recordAdaptiveMatch(this.load(id), id, humanWon);
            if (result) this.save(id, result.state);
            return result;
        },
        /** Picker line: target, total so far, next-match direction. */
        summary(id) {
            const model = ADAPTIVE_MODELS[id];
            if (!model) return "";
            const s = this.load(id);
            const you = Math.round(model.humanTarget * 100);
            const head = `Target You ${you} : Computer ${100 - you}`;
            if (id === ADAPTIVE_OPENING_MODEL && !s.humanWins) {
                return `${head} · first match warm-up, then ratio control`;
            }
            if (!s.matches) return `${head} · adjusts after every match`;
            return `${head} · so far You ${s.humanWins}-${s.matches - s.humanWins} Computer`;
        }
    };
}

let sharedStore = null;
export function adaptiveStore() {
    if (!sharedStore) sharedStore = createAdaptiveStore();
    return sharedStore;
}
