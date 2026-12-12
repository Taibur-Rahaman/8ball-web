import { TABLE } from "../table/PoolTable.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

// ============================================================
// OFF TABLE CONTROLLER
// ============================================================
//
// Notices when a ball has left the playing area, and remembers it
// for the rest of the shot.
//
// ---- WHY BOUNDS AND NOT A SENSOR ----
//
// A containment sensor would have to be a hollow shape with six
// mouth-shaped holes in it - a second copy of the cushion
// geometry, free to drift from the real one. The playing area is
// already fully described by two numbers, so the test is two
// comparisons against those numbers and cannot disagree with
// anything.
//
// The predicate itself is not new. Exactly this form - including
// the one-radius tolerance and the reason for it - served as a
// diagnostic in the physics test harness from the beginning; this
// promoted it to a rule and changed nothing about it. That harness
// was retired in CP103, and this is now the only implementation.
//
// ---- WHY A BALL IS EVER OUT HERE ----
//
// Gravity is zero and the Y translation is locked, so a ball
// cannot fall off; the cushions are six segments with real gaps at
// the mouths, so the only way out is through a mouth or through a
// cushion. CCD at 1/480 makes the second very unlikely - the
// physics constants say CCD "earns its place by preventing
// tunneling through the thin cushion colliders" - but unlikely is
// not never, and until now the result was a ball sitting outside
// the rails, still counted as in play, that no shot could ever
// reach again.
//
// ---- THIS FILE DECIDES NOTHING ----
//
// No foul, no turn, no ball-in-hand, no spotting. It reports that
// a ball is outside the bounds. GameRules decides what that means
// and GameplayScene puts the ball back, exactly as PocketController
// reports a pot and decides nothing about it.

// The playing surface, half-extents. Read once at module load:
// the table does not change size at runtime, and this is compared
// on every ball on every physics substep.
const HALF_WIDTH = TABLE.PLAY_WIDTH / 2;
const HALF_LENGTH = TABLE.PLAY_LENGTH / 2;

// ---- THE ONE-RADIUS TOLERANCE ----
//
// A ball resting against a cushion has its CENTRE exactly on the
// boundary, so the boundary itself must not count as out. One
// radius past it is the first position a ball's centre can reach
// that no legal resting place shares.
//
// Precomputed rather than added per check, so the hot path below
// is two comparisons and no arithmetic.
export const LIMIT_X = HALF_WIDTH + BALL_RADIUS;
export const LIMIT_Z = HALF_LENGTH + BALL_RADIUS;

/**
 * The whole rule, as a pure function of a position.
 *
 * Exported so a test can assert the boundary directly without
 * building a physics world, and so there is exactly one definition
 * of "outside the table" in the codebase.
 *
 * @param {number} x
 * @param {number} z
 * @returns {boolean}
 */
export function isOutOfBounds(x, z) {

    return (
        Math.abs(x) > LIMIT_X ||
        Math.abs(z) > LIMIT_Z
    );

}

export default class OffTableController {

    /**
     * @param {PoolRack} rack
     * @param {PocketController} pockets - consulted ONLY to know
     *   which balls are not eligible; no pocket logic lives here.
     */
    constructor(rack, pockets) {

        this.rack = rack;
        this.pockets = pockets;

        /**
         * The latch. PoolBall references, not numbers, so the
         * membership test in the hot path is one Set lookup on an
         * object identity.
         *
         * Created ONCE and cleared per shot - never reallocated,
         * because this is touched 480 times a second.
         */
        this.offTable = new Set();

        /**
         * The cue ball kept separately, mirroring how
         * PocketController keeps cueBallScratched apart from
         * pottedThisShot. The cue ball is not an object ball and
         * the rules ask a different question about it.
         */
        this.cueBallOffTable = false;

        this.onOffTable = null;

    }

    // --------------------------------------------------------
    // Detection
    // --------------------------------------------------------

    /**
     * One pass over the rack. Called from the physics substep,
     * AFTER PocketController.detect().
     *
     * ---- THE ORDERING IS THE RULE ----
     *
     * A pocket sits OUTSIDE the playing area: its sensor is pushed
     * beyond the jaws by jawOffset + BALL_RADIUS + POCKET_DEPTH/2.
     * So a ball on its way into a pocket is legitimately out of
     * bounds by this predicate, and the only thing separating a pot
     * from an escape is that the sensor claimed it first.
     *
     * Running after detect() in the same substep is what makes that
     * true. Running before it, or once per frame, would report
     * every potted ball as having left the table.
     */
    detect() {

        for (const ball of this.rack.balls) {

            // Cheapest test first: an already-latched ball needs
            // no position read at all. Most substeps of a shot
            // with an escape take this branch.
            if (this.offTable.has(ball)) {
                continue;
            }

            if (!this._eligible(ball)) {
                continue;
            }

            const p = ball.body.translation();

            if (!isOutOfBounds(p.x, p.z)) {
                continue;
            }

            this._record(ball);

        }

    }

    /**
     * Whether this ball can meaningfully be outside the table.
     *
     * ---- THE FOURTH EXCLUSION IS NOT OPTIONAL ----
     *
     * Three of these are obvious: a pocketed object ball has no
     * body to read, a ball mid-drop is between the jaws by design,
     * and a null body cannot be queried at all.
     *
     * The fourth is the one that bites. PocketController parks a
     * SCRATCHED cue ball at (1000, 1000) rather than destroying its
     * body, and when the drop animation ends it is removed from
     * `animating` and - because it is the cue ball - never added to
     * `pocketed`. From that moment until completeShot() respots it,
     * the cue ball is parked a thousand units off the table with a
     * live body and none of the first three exclusions covering it.
     *
     * That window is not rare. The drop finishes on a render frame;
     * the shot only settles once every OTHER ball has stopped, and
     * substeps keep running in between. Without this test every
     * scratch in the game would be reported as the cue ball leaving
     * the table.
     *
     * cueBallScratched is cleared by PocketController.beginShot(),
     * so it covers exactly the remainder of the shot in which the
     * scratch happened.
     */
    _eligible(ball) {

        if (
            this.pockets.isPocketed(ball) ||
            this.pockets.isAnimating(ball) ||
            !ball.body
        ) {
            return false;
        }

        if (ball.isCueBall && this.pockets.cueBallScratched) {
            return false;
        }

        return true;

    }

    _record(ball) {

        this.offTable.add(ball);

        if (ball.isCueBall) {
            this.cueBallOffTable = true;
        }

        if (this.onOffTable) {

            this.onOffTable({
                number: ball.number,
                isCueBall: ball.isCueBall
            });

        }

    }

    // --------------------------------------------------------
    // Queries
    // --------------------------------------------------------

    isOffTable(ball) {
        return this.offTable.has(ball);
    }

    hasAny() {
        return this.offTable.size > 0;
    }

    /**
     * Every latched ball, cue ball included. Callers that need to
     * PUT THEM BACK want this; callers that want the rules answer
     * want objectBallNumbers() instead.
     */
    balls() {
        return [...this.offTable];
    }

    /**
     * Object ball numbers only, ascending.
     *
     * Sorted so restoration order - and therefore which ball gets
     * the foot spot when two are out at once - is deterministic
     * rather than dependent on the order the sensors happened to
     * fire in.
     */
    objectBallNumbers() {

        const numbers = [];

        for (const ball of this.offTable) {

            if (!ball.isCueBall) {
                numbers.push(ball.number);
            }

        }

        return numbers.sort((a, b) => a - b);

    }

    // --------------------------------------------------------
    // Shot boundaries
    // --------------------------------------------------------

    /**
     * Clears the latch for a new shot.
     *
     * ---- WHY LATCHING AT ALL ----
     * A ball that leaves the table and is knocked back inside by
     * another ball has still left the table, and the foul is
     * already committed. Sampling the final position instead would
     * make the rule depend on where everything came to rest, which
     * is not what the rule says.
     */
    beginShot() {

        this.offTable.clear();
        this.cueBallOffTable = false;

    }

    /** Same clearing, for a new game. */
    reset() {
        this.beginShot();
    }

}
