// ============================================================
// GAME STATE
// ============================================================
//
// Enums and the player model for standard 8-ball.
//
// Pure data and constants - no physics, no rendering, no DOM.
// That is deliberate: the eventual server has to reach the same
// verdict as the client from the same shot inputs, so nothing in
// the rules layer may depend on anything that only exists in a
// browser.

export const GAME_STATE = Object.freeze({
    BREAK: "BREAK",
    OPEN_TABLE: "OPEN_TABLE",
    GROUP_ASSIGNED: "GROUP_ASSIGNED",
    PLAYER_TURN: "PLAYER_TURN",
    SHOT_IN_PROGRESS: "SHOT_IN_PROGRESS",
    SHOT_RESULT: "SHOT_RESULT",
    NEXT_TURN: "NEXT_TURN",
    BALL_IN_HAND: "BALL_IN_HAND",
    GAME_OVER: "GAME_OVER"
});

export const GROUP = Object.freeze({
    NONE: "NONE",
    SOLIDS: "SOLIDS",
    STRIPES: "STRIPES"
});

export const BALL_IN_HAND_ZONE = Object.freeze({
    ANYWHERE: "ANYWHERE",
    // WPA 8-ball: after a foul on the break (scratch or an illegal
    // break) the incoming player places the cue ball behind the
    // head string only.
    BEHIND_HEAD_STRING: "BEHIND_HEAD_STRING"
});

export const FOUL_REASON = Object.freeze({
    SCRATCH: "SCRATCH",
    // WPA 8-ball legal break: pocket a ball or drive at least four
    // object balls to a cushion. Neither happened.
    ILLEGAL_BREAK: "ILLEGAL_BREAK",
    NO_CONTACT: "NO_CONTACT",
    WRONG_BALL: "WRONG_BALL",
    EIGHT_BALL_EARLY: "EIGHT_BALL_EARLY",

    // The group was cleared and the 8 went down, but not in the
    // pocket that was called - or none was called at all. A
    // distinct reason because it is a distinct mistake: the
    // player was entitled to shoot the 8 and lost on where it
    // landed, which EIGHT_BALL_EARLY would misreport.
    EIGHT_BALL_WRONG_POCKET: "EIGHT_BALL_WRONG_POCKET",

    // Call-shot (2026-12-08): the shooter's own ball went down, but
    // not in the pocket they named (or they named none).
    WRONG_POCKET: "WRONG_POCKET",

    // The cue ball left the playing area without entering a
    // pocket. Distinct from SCRATCH because it is a distinct
    // event - the ball is not in a pocket, it is off the table -
    // even though the consequence is identical: a foul, and
    // ball-in-hand to the opponent. Kept apart so a player who
    // sees it knows what actually happened, and so the two can
    // ever be given different consequences without unpicking one
    // reason into two.
    CUE_BALL_OFF_TABLE: "CUE_BALL_OFF_TABLE",

    // An object ball left the playing area. Ranked BELOW
    // WRONG_BALL: hitting the wrong group first is a fault in the
    // shot itself, while a ball leaving the table is a fault in
    // its outcome, and the more specific fault is the more useful
    // thing to report.
    OBJECT_BALL_OFF_TABLE: "OBJECT_BALL_OFF_TABLE",

    OTHER: "OTHER"
});

export const EIGHT_BALL = 8;

export const SOLID_BALLS = Object.freeze([1, 2, 3, 4, 5, 6, 7]);
export const STRIPE_BALLS = Object.freeze([9, 10, 11, 12, 13, 14, 15]);

/**
 * @param {number} number
 * @returns {string} GROUP.SOLIDS, GROUP.STRIPES, or GROUP.NONE
 *   for the 8 ball and the cue ball.
 */
export function groupOf(number) {

    if (number >= 1 && number <= 7) {
        return GROUP.SOLIDS;
    }

    if (number >= 9 && number <= 15) {
        return GROUP.STRIPES;
    }

    // 0 (cue) and 8 belong to neither, by design. The 8 ball is
    // never assigned to a player.
    return GROUP.NONE;

}

export function opposingGroup(group) {

    if (group === GROUP.SOLIDS) {
        return GROUP.STRIPES;
    }

    if (group === GROUP.STRIPES) {
        return GROUP.SOLIDS;
    }

    return GROUP.NONE;

}

export function ballsInGroup(group) {

    if (group === GROUP.SOLIDS) {
        return [...SOLID_BALLS];
    }

    if (group === GROUP.STRIPES) {
        return [...STRIPE_BALLS];
    }

    return [];

}

export class Player {

    constructor(id, name = null) {

        this.id = id;
        this.name = name || `Player ${id}`;

        // ---- WHAT A PLAYER DELIBERATELY DOES NOT HOLD ----
        //
        // There is no per-player list of potted balls. Which balls
        // are down is ONE fact, held once, in GameRules.pottedBalls,
        // and a player's share of it is a filter over that list -
        // exactly what HudModel.remainingBallNumbersFor computes
        // from `group` and the cumulative list.
        //
        // A second copy here was maintained by evaluate() and read
        // by nothing. It was also never reconciled, so on a network
        // client - where evaluate() never runs - it stayed empty for
        // the whole match while the authoritative list filled up.
        // Two representations of one fact, one of them permanently
        // wrong on the machine the player is looking at.
        this.group = GROUP.NONE;

    }

    hasGroup() {
        return this.group !== GROUP.NONE;
    }

    /**
     * True once every ball in this player's group has been
     * potted - the condition for legally shooting at the 8.
     */
    hasClearedGroup(pottedNumbers) {

        if (!this.hasGroup()) {
            return false;
        }

        return ballsInGroup(this.group).every(
            (n) => pottedNumbers.includes(n)
        );

    }

    reset() {

        this.group = GROUP.NONE;

    }

}
