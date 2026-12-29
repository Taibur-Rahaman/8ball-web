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
// next match; less -> computer easier. One bounded step per
// match, never a pre-decided result: the skill only widens or
// narrows the computer's hand error / planning for the whole
// next match (PracticeAI tuningFor interpolation), shots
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

export function freshAdaptiveState(id) {
    const model = ADAPTIVE_MODELS[id];
    return {
        matches: 0,
        humanWins: 0,
        skill: model ? model.startSkill : 0.5
    };
}

/** Total human win ratio so far, or null before any match. */
export function totalHumanRatio(state) {
    return state && state.matches > 0
        ? state.humanWins / state.matches : null;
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
    // Total ratio, shrunk toward target for small samples.
    const measured = (humanWins + model.humanTarget * ADAPTIVE_PRIOR) /
        (matches + ADAPTIVE_PRIOR);
    const error = measured - model.humanTarget;
    // Absolute re-evaluation from the TOTAL ratio (not a
    // cumulative integral, which drifts even at target):
    // skill sits at startSkill when total = target, stronger
    // above it, easier below. Move toward it one bounded
    // step per match.
    const desired = clamp(model.startSkill + ADAPTIVE_GAIN * error, 0, 1.3);
    const step = clamp(desired - prev.skill,
        -ADAPTIVE_MAX_STEP, ADAPTIVE_MAX_STEP);
    const skill = clamp(prev.skill + step, 0, 1.3);
    return {
        state: { matches, humanWins, skill },
        totalRatio: humanWins / matches,
        target: model.humanTarget,
        skillBefore: prev.skill,
        skillAfter: skill,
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
