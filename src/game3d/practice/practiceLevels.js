// ============================================================
// PRACTICE LEVELS (2026-12-07)
// ============================================================
//
// The three levels of the computer opponent, by name only. Kept in
// a file of its own with no imports so the lobby can draw its three
// buttons without pulling the table, the physics or three.js into
// the first download; PracticeAI.js holds what each level means.

export const PRACTICE_LEVEL = Object.freeze({
    EASY: "EASY",
    MEDIUM: "MEDIUM",
    HARD: "HARD",
    // PRO (2026-12-12, Phase 0): Monte Carlo + depth-2 Expectimax,
    // no intentional execution error. See PracticeAI.js.
    PRO: "PRO",
    // MODEL tiers (2026-12-18, Sir): practice-only training
    // opponents, clearly labelled MODEL. Zero stake, never
    // wired into paid or human-vs-human matchmaking.
    MODEL_EASY: "MODEL_EASY",
    MODEL_MEDIUM: "MODEL_MEDIUM",
    MODEL_HARD: "MODEL_HARD"
});

/** In the order the lobby shows them. */
export const PRACTICE_LEVELS = Object.freeze([
    Object.freeze({ id: PRACTICE_LEVEL.MODEL_EASY, label: "MODEL EASY",
        description: "Training model. Human-like mistakes, " +
            "but finishes its chances. Free practice only." }),
    Object.freeze({ id: PRACTICE_LEVEL.MODEL_MEDIUM, label: "MODEL MEDIUM",
        description: "Training model. Strong shot choice, " +
            "rare mistakes. Free practice only." }),
    Object.freeze({ id: PRACTICE_LEVEL.MODEL_HARD, label: "MODEL HARD",
        description: "Training model. Near-perfect: best shot, " +
            "minimal error, clears the table when it can. " +
            "Free practice only." }),
    Object.freeze({ id: PRACTICE_LEVEL.PRO, label: "PRO",
        description: "Monte Carlo + Expectimax, exact hand. " +
            "Free practice only." })
]);

/** The three MODEL training tiers, in lobby order. */
export const MODEL_LEVELS = Object.freeze(
    PRACTICE_LEVELS.filter((l) => l.id.startsWith("MODEL_")));

export function isModelLevel(id) {
    return typeof id === "string" && id.startsWith("MODEL_");
}

/** A known level, or null. */
export function practiceLevel(id) {
    const listed = PRACTICE_LEVELS.find((level) => level.id === id);
    if (listed) return listed;
    // Legacy computer levels still resolve (saved games, bots).
    if (id === PRACTICE_LEVEL.EASY || id === PRACTICE_LEVEL.MEDIUM ||
        id === PRACTICE_LEVEL.HARD) {
        return Object.freeze({ id, label: id });
    }
    return null;
}

/**
 * What the table calls the computer. Just COMPUTER: the player card
 * on a phone has room for about a dozen letters, and the level is
 * on the line above the table (practiceTag).
 */
export function computerName(levelId = null) {
    return isModelLevel(levelId) ? practiceLevel(levelId).label : "COMPUTER";
}

/** The line above the table: "PRACTICE · HARD". */
export function practiceTag(levelId) {
    const level = practiceLevel(levelId);
    return level ? `PRACTICE · ${level.label}` : "PRACTICE";
}
