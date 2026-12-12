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
    HARD: "HARD"
});

/** In the order the lobby shows them. */
export const PRACTICE_LEVELS = Object.freeze([
    Object.freeze({ id: PRACTICE_LEVEL.EASY, label: "EASY" }),
    Object.freeze({ id: PRACTICE_LEVEL.MEDIUM, label: "MEDIUM" }),
    Object.freeze({ id: PRACTICE_LEVEL.HARD, label: "HARD" })
]);

/** A known level, or null. */
export function practiceLevel(id) {
    return PRACTICE_LEVELS.find((level) => level.id === id) || null;
}

/**
 * What the table calls the computer. Just COMPUTER: the player card
 * on a phone has room for about a dozen letters, and the level is
 * on the line above the table (practiceTag).
 */
export function computerName() {
    return "COMPUTER";
}

/** The line above the table: "PRACTICE · HARD". */
export function practiceTag(levelId) {
    const level = practiceLevel(levelId);
    return level ? `PRACTICE · ${level.label}` : "PRACTICE";
}
