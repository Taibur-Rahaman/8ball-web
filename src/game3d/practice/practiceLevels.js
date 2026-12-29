// ============================================================
// PRACTICE LEVELS (2026-12-07; Step446C, Sir 27 Dec 2026)
// ============================================================
//
// The levels of the computer opponent, by name only. Kept in
// a file of its own with no imports so the lobby can draw its
// buttons without pulling the table, the physics or three.js
// into the first download; PracticeAI.js holds what each
// level means.
//
// Sir's Step446 ruling: the caption is exactly
// "Practice vs the computer" everywhere. Step455G (Sir,
// 28 Dec 2026) made the strongest computer a visible
// Practice level; Step456A renames it exactly "Human Model"
// (internal id PRO kept for saved games). The name is a
// level name only: the caption and seat still disclose the
// computer - never a human opponent, never paid.
// The internal ids keep their historical MODEL_* spelling so
// saved games, sentiment styling and the next-tier ladder
// keep resolving; ids are never printed. Practice is free,
// unranked, and the opponent is always disclosed as the
// computer - never a human, never in a money match.

/** The one caption, verbatim (Sir, Step446). */
export const PRACTICE_CAPTION = "Practice vs the computer";

export const PRACTICE_LEVEL = Object.freeze({
    EASY: "EASY",
    MEDIUM: "MEDIUM",
    HARD: "HARD",
    // PRO (2026-12-12; Step455G/456A): strongest computer,
    // shown exactly as "Human Model" in Practice. No intentional
    // execution error; run-out search in PracticeAI
    // (planShotStrongest, disclosed practice only).
    PRO: "PRO",
    // Internal ids of the three visible computer levels.
    MODEL_EASY: "MODEL_EASY",
    MODEL_MEDIUM: "MODEL_MEDIUM",
    MODEL_HARD: "MODEL_HARD",
    // Step468 adaptive models (Sir 29 Dec): total You:Computer
    // ratio targets 40:60 / 30:70 / 10:90, re-evaluated after
    // every match (adaptivePractice.js). Disclosed computer.
    ADAPTIVE_40: "ADAPTIVE_40",
    ADAPTIVE_30: "ADAPTIVE_30",
    ADAPTIVE_10: "ADAPTIVE_10"
});

/**
 * AI win-rate targets against an average player (Sir,
 * Step446): Easy 30%, Medium 50%, Hard 70%. PracticeAI
 * LEVEL_TUNING is calibrated to these; the simulation
 * evidence and its limits are in the Step446C summary.
 */
export const PRACTICE_WIN_TARGET = Object.freeze({
    [PRACTICE_LEVEL.MODEL_EASY]: 0.30,
    [PRACTICE_LEVEL.MODEL_MEDIUM]: 0.50,
    [PRACTICE_LEVEL.MODEL_HARD]: 0.70
});

/** Every defined level, Human Model included. */
export const ALL_PRACTICE_LEVELS = Object.freeze([
    Object.freeze({ id: PRACTICE_LEVEL.MODEL_EASY, label: "Easy",
        hidden: false, winTarget: PRACTICE_WIN_TARGET.MODEL_EASY,
        description: "The computer plays loose: obvious balls, " +
            "human-like misses, leaves you chances. " +
            "Free practice only." }),
    Object.freeze({ id: PRACTICE_LEVEL.MODEL_MEDIUM, label: "Medium",
        hidden: false, winTarget: PRACTICE_WIN_TARGET.MODEL_MEDIUM,
        description: "The computer plays the obvious ball well " +
            "and avoids giving the table away. " +
            "Free practice only." }),
    Object.freeze({ id: PRACTICE_LEVEL.MODEL_HARD, label: "Hard",
        hidden: false, winTarget: PRACTICE_WIN_TARGET.MODEL_HARD,
        description: "The computer plans ahead, plays position " +
            "and rarely misses. Free practice only." }),
    // Step455G: visible strongest level. No win-rate claim
    // is printed (winTarget null); measured rates live in
    // the Step455G summary, not in the picker.
    Object.freeze({ id: PRACTICE_LEVEL.ADAPTIVE_40, label: "One USDT 40/60",
        hidden: false, winTarget: 0.60, adaptive: true, humanTarget: 0.40,
        description: "Adaptive computer: total target You 40 : Computer 60. " +
            "First match is a warm-up, then after every match the " +
            "total ratio is re-checked and the computer gets " +
            "stronger or easier. Free practice only." }),
    Object.freeze({ id: PRACTICE_LEVEL.ADAPTIVE_30, label: "Two USDT 30/70",
        hidden: false, winTarget: 0.70, adaptive: true, humanTarget: 0.30,
        description: "Adaptive computer: total target You 30 : Computer 70. " +
            "After every match the total ratio is re-checked: win " +
            "twice in a row and it gets stronger, fall behind and " +
            "it eases. Free practice only." }),
    Object.freeze({ id: PRACTICE_LEVEL.ADAPTIVE_10, label: "Higher USDT 10/90",
        hidden: false, winTarget: 0.90, adaptive: true, humanTarget: 0.10,
        description: "Adaptive computer: total target You 10 : Computer 90, " +
            "near its strongest. After every match the total ratio is " +
            "re-checked and the computer adjusts for the next match. " +
            "Free practice only." }),
    Object.freeze({ id: PRACTICE_LEVEL.PRO, label: "Human Model",
        hidden: false, winTarget: null,
        description: "Practice vs the computer at its " +
            "strongest: human-like cue movement and " +
            "timing, run-out planning, exact hand, " +
            "safety when no pot is on. It is the " +
            "computer, never a human opponent. " +
            "Free practice only, never paid." })
]);

/** In picker order: Easy, Medium, Hard, Human Model. */
export const PRACTICE_LEVELS = Object.freeze(
    ALL_PRACTICE_LEVELS.filter((level) => !level.hidden));

/** The three MODEL tiers (Easy/Medium/Hard) only. */
export const MODEL_LEVELS = Object.freeze(
    PRACTICE_LEVELS.filter((level) => isModelLevel(level.id)));

/** Internal-id check (never a user-facing word). */
export function isModelLevel(id) {
    return typeof id === "string" && id.startsWith("MODEL_");
}

/** A known level (Human Model included), or null. */
export function practiceLevel(id) {
    const listed = ALL_PRACTICE_LEVELS.find(
        (level) => level.id === id);
    if (listed) return listed;
    // Legacy computer levels still resolve (saved games, bots).
    if (id === PRACTICE_LEVEL.EASY || id === PRACTICE_LEVEL.MEDIUM ||
        id === PRACTICE_LEVEL.HARD) {
        const label = id.charAt(0) + id.slice(1).toLowerCase();
        return Object.freeze({ id, label, hidden: true });
    }
    return null;
}

/**
 * What the table calls the opponent: COMPUTER, always. The
 * practice opponent is disclosed as the computer for the
 * whole game; the level rides on the line above the table
 * (practiceTag), never in the seat name.
 */
export function computerName() {
    return "COMPUTER";
}

/** The line above the table: "PRACTICE · Easy". */
export function practiceTag(levelId) {
    const level = practiceLevel(levelId);
    return level ? `PRACTICE · ${level.label}` : "PRACTICE";
}
