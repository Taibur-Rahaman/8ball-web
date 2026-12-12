// ============================================================
// TURN CONTROLLER
// ============================================================
//
// The shot state machine.
//
//   WAITING -> AIMING -> POWERING -> SHOOTING
//           -> BALLS_MOVING -> SHOT_COMPLETE -> AIMING
//
// Rest detection reuses the existing physics threshold
// (REST_SPEED via PoolBall.isResting) rather than inventing a
// second, contradictory one. A shot is only complete once every
// ball has been below that threshold for a stable period - a
// single frame is not enough, because balls momentarily read as
// stationary at the top of a cushion rebound and the turn would
// end mid-shot.
//
// No game rules here: no fouls, no groups, no win condition.
// Those come later, on top of this.

export const SHOT_STATE = Object.freeze({
    WAITING: "WAITING",
    AIMING: "AIMING",
    POWERING: "POWERING",
    SHOOTING: "SHOOTING",
    BALLS_MOVING: "BALLS_MOVING",
    SHOT_COMPLETE: "SHOT_COMPLETE"
});

// Balls must stay below the rest threshold for this long before
// the shot counts as settled.
export const REST_STABLE_TIME = 0.28;

// Safety net: no shot runs forever. Generous - a full-power
// break settles in well under this.
export const MAX_SHOT_TIME = 30;

export default class TurnController3D {

    /**
     * @param {PoolRack} rack
     * @param {PocketController} pockets
     * @param {OffTableController} [offTable] - optional, so every
     *   existing caller and test that builds a turn controller
     *   from a rack and pockets alone keeps working unchanged.
     */
    constructor(rack, pockets, offTable = null) {

        this.rack = rack;
        this.pockets = pockets;
        this.offTable = offTable;

        this.state = SHOT_STATE.WAITING;

        this.restTimer = 0;
        this.shotTimer = 0;

        this.shotCount = 0;
        this.lastSummary = null;

        this.onStateChange = null;
        this.onShotComplete = null;

    }

    // --------------------------------------------------------
    // State
    // --------------------------------------------------------

    _setState(next) {

        if (next === this.state) {
            return;
        }

        const previous = this.state;

        this.state = next;

        if (this.onStateChange) {
            this.onStateChange(next, previous);
        }

    }

    getState() {
        return this.state;
    }

    /** True only when the player may start a new stroke. */
    canAim() {

        return (
            this.state === SHOT_STATE.AIMING ||
            this.state === SHOT_STATE.POWERING
        );

    }

    isBallsMoving() {
        return this.state === SHOT_STATE.BALLS_MOVING;
    }

    // --------------------------------------------------------
    // Transitions
    // --------------------------------------------------------

    ready() {

        if (
            this.state === SHOT_STATE.WAITING ||
            this.state === SHOT_STATE.SHOT_COMPLETE
        ) {
            this._setState(SHOT_STATE.AIMING);
        }

    }

    beginPowering() {

        if (this.state === SHOT_STATE.AIMING) {
            this._setState(SHOT_STATE.POWERING);
        }

    }

    cancelPowering() {

        if (this.state === SHOT_STATE.POWERING) {
            this._setState(SHOT_STATE.AIMING);
        }

    }

    /**
     * Enters SHOOTING - the cue stroke is playing but no impulse
     * has been applied yet.
     */
    beginShot() {

        if (this.state !== SHOT_STATE.POWERING) {
            return false;
        }

        this.pockets.beginShot();

        // Beside pockets.beginShot() for the same reason: both are
        // per-shot observations, and both must be cleared at the
        // same instant or one of them reports the previous shot.
        if (this.offTable) {
            this.offTable.beginShot();
        }

        this._setState(SHOT_STATE.SHOOTING);

        this.shotTimer = 0;
        this.restTimer = 0;

        return true;

    }

    /**
     * Called the moment the impulse lands.
     */
    ballsStruck() {

        if (this.state !== SHOT_STATE.SHOOTING) {
            return;
        }

        this.shotCount += 1;

        this._setState(SHOT_STATE.BALLS_MOVING);

    }

    // --------------------------------------------------------
    // Rest detection
    // --------------------------------------------------------

    /**
     * Every ball still in play is below the physics rest
     * threshold. Pocketed and animating balls are excluded -
     * a pocketed ball has no rigid body to query.
     */
    _allBallsResting() {

        for (const ball of this.rack.balls) {

            if (
                this.pockets.isPocketed(ball) ||
                this.pockets.isAnimating(ball)
            ) {
                continue;
            }

            if (!ball.isResting()) {
                return false;
            }

        }

        return true;

    }

    /**
     * @param {number} delta - seconds
     */
    update(delta) {

        if (this.state !== SHOT_STATE.BALLS_MOVING) {
            return;
        }

        this.shotTimer += delta;

        if (
            this._allBallsResting() &&
            !this.pockets.hasPendingAnimation()
        ) {

            this.restTimer += delta;

        } else {

            // Any motion resets the stability window.
            this.restTimer = 0;

        }

        const settled = this.restTimer >= REST_STABLE_TIME;
        const timedOut = this.shotTimer >= MAX_SHOT_TIME;

        if (!settled && !timedOut) {
            return;
        }

        if (timedOut && !settled) {

            console.warn(
                "TurnController: shot exceeded " +
                `${MAX_SHOT_TIME}s and was force-completed.`
            );

        }

        this._completeShot();

    }

    _completeShot() {

        this._setState(SHOT_STATE.SHOT_COMPLETE);

        const summary = this.pockets.completeShot();

        this.lastSummary = summary;

        if (this.onShotComplete) {
            this.onShotComplete(summary);
        }

        // Straight back to aiming. A turn/foul system will sit
        // between these two later.
        this._setState(SHOT_STATE.AIMING);

    }

    reset() {

        this.state = SHOT_STATE.WAITING;
        this.restTimer = 0;
        this.shotTimer = 0;

    }

}
