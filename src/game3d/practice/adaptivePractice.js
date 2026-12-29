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
// are ratio-only from match one. Skill only widens/narrows
// hand error + planning for the whole next match; shots
// inside a match are never rigged. Practice only, free,
// disclosed computer, never paid / ranked / money.
//
// State per model persists on-device (localStorage), so the
// total ratio survives sessions. Storage is injectable for
// tests; any storage failure falls back to memory.

export const ADAPTIVE_MODELS = Object.freeze({
    ADAPTIVE_40: Object.freeze({
        id: "ADAPTIVE_40", humanTarget: 0.40, startSkill: 0.68
    }),
    ADAPTIVE_30: Object.freeze({
        id: "ADAPTIVE_30", humanTarget: 0.30, startSkill: 0.85
    }),
    // Skill >1 extrapolates past Hard toward (never to) the
    // exact Human Model hand; see PracticeAI tuningFor.
    ADAPTIVE_10: Object.freeze({
        id: "ADAPTIVE_10", humanTarget: 0.10, startSkill: 1.15
    })
});

export function isAdaptiveLevel(id) {
    return Object.prototype.hasOwnProperty.call(ADAPTIVE_MODELS, id);
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// One match may move skill at most this much: the ratio is
// chased over several matches, never flipped in one.
export const ADAPTIVE_MAX_STEP = 0.18;
export const ADAPTIVE_GAIN = 1.2;
// Shrinkage: early totals are noisy, so the measured ratio is
// pulled toward the target as if PRIOR matches at target had
// already been played. 1-0 does not read as "100%".
export const ADAPTIVE_PRIOR = 4;
// Step469: One USDT opening warm-up skill (below Easy=0;
// PracticeAI tuningFor extrapolates looser). Only until the
// first human win in One USDT; other models never use it.
export const ADAPTIVE_OPENING_SKILL = -0.5;
export const ADAPTIVE_OPENING_MODEL = "ADAPTIVE_40";
// Streak guard step: bigger than the normal bounded step so
// a 2+ human streak is actually cut next match.
export const ADAPTIVE_STREAK_STEP = 0.30;
export const ADAPTIVE_STREAK_BOOST = 0.22;

export function freshAdaptiveState(id) {
    const model = ADAPTIVE_MODELS[id];
    return {
        matches: 0,
        humanWins: 0,
        humanStreak: 0,
        computerStreak: 0,
        skill: model ? model.startSkill : 0.5
    };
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
    return clamp(s.skill, 0, 1.3);
}

/** Computer streak the ratio itself implies (10/90 -> 9). */
export function computerStreakAllowance(id) {
    const model = ADAPTIVE_MODELS[id];
    if (!model) return 0;
    return Math.max(1,
        Math.round((1 - model.humanTarget) / model.humanTarget + 1e-9));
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
    // Total ratio, shrunk toward target for small samples.
    const measured = (humanWins + model.humanTarget * ADAPTIVE_PRIOR) /
        (matches + ADAPTIVE_PRIOR);
    const error = measured - model.humanTarget;
    // Absolute re-evaluation from the TOTAL ratio (not a
    // cumulative integral, which drifts even at target):
    // skill sits at startSkill when total = target, stronger
    // above it, easier below. Move toward it one bounded
    // step per match.
    let desired = model.startSkill + ADAPTIVE_GAIN * error;
    // Streak guard (Step469): human streak 2+ must not run
    // on - boost desired and allow a bigger step so the
    // next match is materially stronger. Computer streak
    // beyond what the ratio implies (and human below
    // target) eases back, so wins stay spread, not bunched.
    let maxStep = ADAPTIVE_MAX_STEP;
    let streakGuard = null;
    if (humanStreak >= 2) {
        desired += Math.min(0.44,
            ADAPTIVE_STREAK_BOOST * (humanStreak - 1));
        maxStep = ADAPTIVE_STREAK_STEP;
        streakGuard = "human-streak";
    } else if (computerStreak > computerStreakAllowance(id) &&
            error < -0.01) {
        desired -= Math.min(0.30, 0.15 *
            (computerStreak - computerStreakAllowance(id)));
        maxStep = ADAPTIVE_STREAK_STEP;
        streakGuard = "computer-streak";
    }
    desired = clamp(desired, 0, 1.3);
    // One USDT opening transition: the match you first win
    // was played at warm-up skill; ratio control starts
    // NOW, so skill jumps straight to desired instead of
    // crawling up from loose over several matches.
    const openingTransition = id === ADAPTIVE_OPENING_MODEL &&
        humanWon && !(prev.humanWins > 0);
    const skillBefore = skillForNextMatch(prev, id);
    const skill = openingTransition ? desired
        : clamp(prev.skill + clamp(desired - prev.skill,
            -maxStep, maxStep), 0, 1.3);
    return {
        state: { matches, humanWins, humanStreak, computerStreak, skill },
        totalRatio: humanWins / matches,
        target: model.humanTarget,
        humanStreak, computerStreak, streakGuard, openingTransition,
        skillBefore,
        skillAfter: skillForNextMatch(
            { matches, humanWins, skill }, id),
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
                    skill: clamp(s.skill, 0, 1.3)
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
