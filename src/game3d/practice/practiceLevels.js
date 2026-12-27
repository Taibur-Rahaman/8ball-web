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
// "Practice vs the computer", the level names are Easy /
// Medium / Hard only (no MODEL word anywhere user-facing),
// and Pro is hidden from the UI but its code is NOT deleted.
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
    // PRO (2026-12-12, Phase 0): Monte Carlo + depth-2
    // Expectimax, no intentional execution error. Hidden
    // from every picker since Step446C; definition and
    // planning code stay (PracticeAI planShotPro).
    PRO: "PRO",
    // Internal ids of the three visible computer levels.
    MODEL_EASY: "MODEL_EASY",
    MODEL_MEDIUM: "MODEL_MEDIUM",
    MODEL_HARD: "MODEL_HARD"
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

/** Every defined level, Pro included (hidden). */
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
    // Hidden, not deleted (Sir, Step446): no picker shows
    // Pro, but practiceLevel("PRO") still resolves and
    // PracticeAI still plans/executes it exactly.
    Object.freeze({ id: PRACTICE_LEVEL.PRO, label: "Pro",
        hidden: true, winTarget: null,
        description: "Monte Carlo + Expectimax, exact hand. " +
            "Free practice only." })
]);

/** In the order pickers show them: Easy, Medium, Hard. */
export const PRACTICE_LEVELS = Object.freeze(
    ALL_PRACTICE_LEVELS.filter((level) => !level.hidden));

/** The three visible computer tiers, in picker order. */
export const MODEL_LEVELS = PRACTICE_LEVELS;

/** Internal-id check (never a user-facing word). */
export function isModelLevel(id) {
    return typeof id === "string" && id.startsWith("MODEL_");
}

/** A known level (hidden Pro included), or null. */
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
