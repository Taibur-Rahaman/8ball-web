import { GROUP } from "./GameState.js";

// ============================================================
// SHOT RESULT
// ============================================================
//
// The complete verdict on one shot. Deliberately a plain data
// object with no methods and no references to meshes or bodies -
// it is the thing a server would send over the wire, and the
// thing a replay would be reconstructed from.
//
// Built in two stages:
//   - createShotResult() at the start of a shot, holding what is
//     known up front
//   - the observers fill in contacts and pots as the shot runs
//   - GameRules.evaluate() completes the verdict once the balls
//     have stopped
//
// Nothing decides the outcome mid-shot. A ball dropping early
// tells you nothing until you know what else happened.

export function createShotResult(options = {}) {

    const {
        player = 1,
        playerGroup = GROUP.NONE,
        openTable = true,
        isBreak = false,
        calledPocket = null
    } = options;

    return {
        // ---- who shot ----
        player,
        playerGroup,
        openTable,
        isBreak,

        /**
         * The pocket the shooter nominated for the 8, as a
         * canonical index 0-5, or null for no call.
         *
         * Read by the 8-ball resolution and by nothing else: a
         * call on any other shot is carried and ignored, which is
         * the product rule.
         *
         * Stored EXACTLY as supplied. It is deliberately not
         * coerced, clamped or rounded here - a bad value must not
         * be quietly turned into a good one, and rejecting it is
         * the server's job. The comparison downstream requires a
         * strict integer, so anything else simply never matches.
         */
        calledPocket,

        // ---- observed during the shot ----
        /** Number of the first object ball the cue ball touched. */
        firstContactBall: null,
        /** Every object ball potted this shot. */
        pocketedBalls: [],

        /**
         * WHICH pocket each of those balls went into, keyed by
         * ball number: { 3: 0, 8: 5 }. Index 0-5 into
         * PoolTable.pocketPositions().
         *
         * ---- WHY PER BALL, NOT ONE FIELD ----
         * Several balls can drop on one shot, into different
         * pockets. A single "last pocket" would be ambiguous
         * exactly when it matters - the shot that pots the 8
         * alongside an object ball - so each ball keeps its own
         * answer.
         *
         * Alongside pocketedBalls, never instead of it: that array
         * is what every existing caller and test reads, and its
         * meaning and ordering are unchanged.
         *
         * ---- WHO READS IT ----
         * GameRules._resolveEightBall, and nothing else. It takes
         * pocketedIn[8] - the pocket whose SENSOR fired - and
         * compares it against calledPocket above, which is the
         * pocket the shooter NAMED. Two canonical integers, matched
         * exactly: no coordinates, no nearest-pocket, no tolerance.
         *
         * A ball with no entry here has no known pocket, and that
         * is not the same as pocket 0. recordPocketed() writes only
         * when it is given an integer, so the distinction survives.
         * An unknown pocket for the 8 therefore fails the match and
         * cannot win a game - the safe direction.
         */
        pocketedIn: {},

        /** Cue ball entered a pocket. */
        cueBallScratch: false,

        /**
         * The cue ball left the playing area without entering a
         * pocket.
         *
         * Kept apart from cueBallScratch, and from the array
         * below, for the same reason cueBallScratch is kept apart
         * from pocketedBalls: the cue ball is not an object ball
         * and the rules ask a different question about it. A
         * scratch and an escape are also genuinely different
         * events that happen to share a consequence, and folding
         * them together would make the reported reason a guess.
         */
        cueBallOffTable: false,

        /**
         * OBJECT ball numbers that left the playing area, in
         * ascending order. The cue ball is never in here - see
         * above.
         *
         * Per shot and fresh, like pocketedBalls: a ball that went
         * off the table is put back before the next shot, so
         * carrying the number forward would foul a player for
         * something that happened to someone else.
         */
        offTableBalls: [],
        /** Any ball touched a cushion after first contact. */
        railContact: false,
        /** Distinct object balls that touched a cushion this shot. */
        railBalls: [],

        // ---- verdict ----
        foul: false,
        foulReason: null,
        legal: false,
        continuesTurn: false,

        // ---- group assignment, if this shot caused one ----
        assignedGroup: null,

        // ---- terminal ----
        winner: null,
        gameOver: false,

        /**
         * The 8 went down on the BREAK, so the rack is played
         * again. Set by GameRules._resolveEightBall.
         *
         * ---- NOT A TERMINAL FIELD, DESPITE LIVING HERE ----
         * It sits beside winner and gameOver because it is the
         * third answer to "how did this shot end", and the point
         * of the field is that it is the answer where BOTH of the
         * other two stay at their defaults. A re-rack has no
         * winner, is not over, and must never reach settlement.
         *
         * cueBallScratch and pocketedBalls above still describe
         * what physically happened on that shot - the 8 really did
         * go down, and a scratch really did occur if it did. The
         * re-rack absorbs them as a VERDICT; it does not rewrite
         * the record.
         */
        rerack: false
    };

}

/**
 * Compact form for logging and, later, for network transmission.
 */
export function summariseShotResult(result) {

    return {
        player: result.player,
        first: result.firstContactBall,
        potted: result.pocketedBalls.join(",") || "-",
        scratch: result.cueBallScratch,
        rail: result.railContact,
        foul: result.foul
            ? result.foulReason
            : false,
        legal: result.legal,
        continues: result.continuesTurn,
        winner: result.winner,
        over: result.gameOver,
        rerack: result.rerack
    };

}
