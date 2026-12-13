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

// Safety net for the stroke itself. SHOOTING is meant to last
// only until cue contact (~0.435s), when ballsStruck() moves
// the machine on. If contact never lands - executeShot()
// returned null because power was overwritten mid-stroke, a
// rejection reset the shot, hasFired was already true -
// nothing else ever leaves SHOOTING: update() watched only
// BALLS_MOVING and ready() promotes only from WAITING /
// SHOT_COMPLETE, so canAim() stayed false forever and the
// game deadlocked short of leaving. Generous against the
// stroke, and measured in the same simulated time update()
// is fed, so a slow device gets more wall clock, not less.
export const MAX_SHOOTING_TIME = 2;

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
        this.shootingTimer = 0;

        this.shotCount = 0;
        this.lastSummary = null;

        this.onStateChange = null;
        this.onShotComplete = null;

        // Optional scene hook for the SHOOTING watchdog (see
        // update()): the machine recovers to AIMING on its own,
        // but only the scene can reset the shot controller
        // (power / hasFired) that stranded the stroke. Null -
        // the default - still recovers the state machine.
        this.onShootingTimeout = null;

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
        this.shootingTimer = 0;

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

        this.shootingTimer = 0;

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

        if (this.state === SHOT_STATE.SHOOTING) {

            this.shootingTimer += delta;

            if (this.shootingTimer < MAX_SHOOTING_TIME) {
                return;
            }

            // The stroke never landed. No impulse was applied,
            // so there is no shot to complete and no summary to
            // evaluate - recover straight to AIMING, the same
            // playable state cancelPowering() returns to. State
            // first, callback second: if the scene hook throws,
            // the machine is already unstuck.
            console.warn(
                "TurnController: SHOOTING exceeded " +
                `${MAX_SHOOTING_TIME}s without cue contact; ` +
                "recovered to AIMING."
            );

            this.shootingTimer = 0;

            this._setState(SHOT_STATE.AIMING);

            if (this.onShootingTimeout) {
                this.onShootingTimeout();
            }

            return;

        }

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
        this.shootingTimer = 0;

    }

}
