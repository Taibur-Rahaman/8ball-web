import {
    BALL_RADIUS,
    BALL_MASS,
    CLOTH_FRICTION,
    CLOTH_NORMAL_GRAVITY,
    CLOTH_ROLLING_DECEL,
    REST_SPEED
} from "../physics/PhysicsConstants.js";

import {
    contactSlip,
    frictionImpulse,
    applyPlanarImpulse
} from "../physics/ClothContact.js";

// ============================================================
// ROLLING MODEL
// ============================================================
//
// The cloth, as far as a ball is concerned.
//
// ---- why anything lives here at all ----
// The simulation runs with gravity (0,0,0) and each ball's Y
// translation locked, which keeps play strictly in the cloth
// plane and is very stable. The cost is that there is no normal
// force pressing a ball onto the cloth, so Rapier can never
// generate the tangential torque that turns sliding into rolling,
// and the floor collider has to be a sensor because solving a
// contact along a locked axis diverges - measured 3.85e9 against
// 0.03-8.5 for a real ball-to-ball hit.
//
// So the cloth has to be modelled explicitly. This class is where
// that happens.
//
// ---- WAS: omega ASSIGNED FROM v ----
// The previous model computed omega = (n x v)/R and wrote it,
// easing in over a 0.32s time constant. It made balls look like
// they were rolling, and for a game with no cue spin that was
// enough.
//
// It was not physics, and it had a hard ceiling. Angular velocity
// was a FUNCTION of linear velocity, so it could never be an
// input: an imposed spin of -200 rad/s was overwritten to +73.2
// within a single frame, and draw, follow and stun were the same
// shot. Measured on a full-ball hit at 14 u/s, the cue ball came
// to rest within 0.02u of the same spot whether it arrived
// sliding (slip 13.7) or nearly rolling (slip 6.5).
//
// ---- NOW: friction, from the slip ----
// Angular velocity is integrated, not assigned. Each substep the
// contact-point slip is measured, a Coulomb impulse opposing it is
// computed, and that impulse changes BOTH linear and angular
// velocity - the arithmetic lives in ClothContact and is not
// duplicated here.
//
// Rolling is no longer a target to be eased toward; it is the
// state where slip is zero, which friction reaches on its own and
// then stops acting on. A pure slide arrives there at 5/7 of its
// starting speed, which is the closed-form answer and is asserted
// in ClothContactTest.
//
// ---- what this buys ----
// omega is now causal. A ball struck with backspin keeps it,
// slides against it, and the friction that kills the spin also
// pushes the ball backwards. Nothing in this file knows what
// "draw" is - it falls out of the slip.
//
// ---- what is deliberately NOT modelled ----
// Spin about the VERTICAL axis produces no slip at this contact:
// omega x r has no component to oppose it, so cloth friction
// cannot touch omegaY. Real cloth drill-damps it. That model is
// not invented here; omegaY is carried through untouched and its
// decay, if it needs one, is a separate question with its own
// evidence.
//
// Deliberately NOT changed: gravity, timestep, ball radius, mass,
// restitution, CCD, colliders, sensors, the Y lock.

/**
 * The load pressing a ball onto the cloth. Gravity is zero here,
 * so it is supplied rather than measured - see
 * CLOTH_NORMAL_GRAVITY.
 */
const CLOTH_NORMAL_FORCE = BALL_MASS * CLOTH_NORMAL_GRAVITY;

// Below this speed the ball is effectively stopped; spinning it
// would just look like jitter.
const MIN_SPEED = 0.03;

/**
 * Below this angular speed the model stops writing and lets the
 * body sleep. A deadband for THIS model only - it changes no
 * physics constant and no material property.
 */
export const IDLE_SPIN = 0.05;

/**
 * How fast spin about the VERTICAL axis dies away on the cloth,
 * in rad/s per second (2026-12-07).
 *
 * The friction impulse in update() acts on contact-point slip, and
 * spin about the vertical axis makes no slip at the contact point,
 * so nothing in this model ever slowed it. Measured before this
 * constant existed: after a break all sixteen balls stopped moving
 * and kept turning on the spot at 3 to 15 rad/s, indefinitely (a
 * cue ball with side spin at 191 rad/s). Players saw every ball
 * rotating in place while the next shot was aimed.
 *
 * Real cloth stops it by friction over the contact patch at a
 * roughly constant rate; the figure usually quoted for ball and
 * cloth is about 11 rad/s^2. At that rate an object ball's few
 * rad/s are gone in well under a second, and heavy side spin on a
 * stopped cue ball turns visibly for a few seconds, as on a real
 * table. Spin in the cloth plane (rolling, draw, follow) is not
 * touched: the slip friction already handles it.
 */
export const VERTICAL_SPIN_DECEL = 11;

export default class RollingModel {

    /**
     * @param {PoolRack} rack
     * @param {PocketController} pockets
     */
    constructor(rack, pockets) {

        this.rack = rack;
        this.pockets = pockets;

        this.enabled = true;

    }

    /**
     * @param {number} delta - seconds
     */
    update(delta) {

        if (!this.enabled || delta <= 0) {
            return;
        }

        for (const ball of this.rack.balls) {

            // A pocketed ball has no rigid body left.
            if (
                this.pockets.isPocketed(ball) ||
                this.pockets.isAnimating(ball)
            ) {
                continue;
            }

            const velocity = ball.getVelocity();
            const angular = ball.getAngularVelocity();

            const speed = Math.hypot(velocity.x, velocity.z);

            const spinSq =
                angular.x * angular.x +
                angular.y * angular.y +
                angular.z * angular.z;

            // ---- LET IT SLEEP ----
            //
            // Every write below goes through PoolBall, and a write
            // can WAKE the body. A ball that is finished being
            // written to on every substep is re-woken on every
            // substep and can never settle. Once it is both slow
            // and barely turning there is nothing left worth
            // taking away, so stop writing and let Rapier rest it.
            //
            // These are deadbands for THIS model. They change no
            // physics constant and no material property, and
            // nothing below them is visible at ball scale.
            if (
                speed < MIN_SPEED &&
                spinSq < IDLE_SPIN * IDLE_SPIN
            ) {
                continue;
            }

            // ---- THE CLOTH CONTACT ----
            //
            // Measure the slip, oppose it, let the impulse land on
            // both linear and angular velocity. The arithmetic is
            // in ClothContact so it can be checked against the
            // closed form without a world; nothing is re-derived
            // here.
            //
            // At zero slip - a ball rolling truly, or standing
            // still - frictionImpulse returns exactly zero and
            // nothing is written at all. Rolling is where friction
            // stops, not somewhere it is pushed toward.
            const slip = contactSlip(velocity, angular, BALL_RADIUS);

            const impulse = frictionImpulse({
                slip,
                mass: BALL_MASS,
                radius: BALL_RADIUS,
                friction: CLOTH_FRICTION,
                normalForce: CLOTH_NORMAL_FORCE,
                dt: delta
            });

            if (impulse.x !== 0 || impulse.z !== 0) {

                const next = applyPlanarImpulse({
                    velocity,
                    angularVelocity: angular,
                    impulse,
                    mass: BALL_MASS,
                    radius: BALL_RADIUS
                });

                ball.setVelocity(
                    next.velocity.x, next.velocity.z, 0
                );

                // omegaY is carried through by applyPlanarImpulse.
                // A vertical-axis spin has no lever against a
                // vertical contact normal, so this contact has
                // nothing to say about it.
                ball.setAngularVelocity(
                    next.angularVelocity.x,
                    next.angularVelocity.y,
                    next.angularVelocity.z,
                    false
                );

            }

        }

        // Linear resistance runs as a SECOND pass, deliberately.
        //
        // The spin target above is omega = (n x v)/R, read from the
        // linear velocity. Decelerating first would feed the
        // angular model a velocity the physics step never produced,
        // and would also let a ball cross the MIN_SPEED branch
        // boundary a frame early. Running it after leaves every
        // angular decision reading exactly what it reads today.
        this._applyRollingResistance(delta);

        this._applyVerticalSpinFriction(delta);

    }

    /**
     * Spin about the vertical axis loses VERTICAL_SPIN_DECEL rad/s
     * every second until it is gone. Never reverses it, never
     * touches the in-plane components.
     *
     * @param {number} delta - SIMULATED seconds
     */
    _applyVerticalSpinFriction(delta) {

        const drop = VERTICAL_SPIN_DECEL * delta;

        for (const ball of this.rack.balls) {

            if (
                this.pockets.isPocketed(ball) ||
                this.pockets.isAnimating(ball)
            ) {
                continue;
            }

            const angular = ball.getAngularVelocity();
            const spin = Math.abs(angular.y);

            if (spin === 0) {
                continue;
            }

            const next = spin <= drop || spin < IDLE_SPIN
                ? 0
                : (spin - drop) * Math.sign(angular.y);

            ball.setAngularVelocity(angular.x, next, angular.z, false);

        }

    }

    /**
     * Constant-deceleration cloth resistance on LINEAR velocity.
     *
     * This is now the WHOLE cloth model: BALL_LINEAR_DAMPING was
     * a placeholder for exactly this force and is zero, so
     * nothing else slows a rolling ball. See the notes on both
     * constants for the measurements behind that.
     *
     * @param {number} delta - SIMULATED seconds, not render time.
     */
    _applyRollingResistance(delta) {

        const drop = CLOTH_ROLLING_DECEL * delta;

        for (const ball of this.rack.balls) {

            // A pocketed ball has no rigid body left.
            if (
                this.pockets.isPocketed(ball) ||
                this.pockets.isAnimating(ball)
            ) {
                continue;
            }

            const velocity = ball.getVelocity();

            // Y translation is locked, so the horizontal pair IS
            // the whole velocity. Taken explicitly because these
            // are the two components being scaled.
            const speed = Math.hypot(velocity.x, velocity.z);

            // ---- WAS: `if (speed <= REST_SPEED) continue;` ----
            //
            // That deadband existed to let a body sleep: writing
            // velocity wakes it, so a ball written every substep
            // could never settle, and below REST_SPEED there was
            // "nothing left worth taking away".
            //
            // That was true only while omega was ASSIGNED from v.
            // Now it is integrated from friction, and a ball that
            // is truly rolling has zero slip - so ClothContact
            // produces exactly zero impulse and has nothing to say
            // about it. Rolling resistance became the only force
            // that can stop a slow roller, and this line was
            // switching it off precisely when it was needed.
            //
            // Measured with the early return in place: a ball
            // rolling at ANY starting speed converges to just
            // under REST_SPEED and stays there - 0.019 u/s for as
            // long as you watch, 1.14 u of travel in 60 seconds,
            // never asleep, from v0 = 0.019, 0.030, 0.050, 0.100,
            // 0.500 and 1.000 alike. The deadband was an
            // attractor, not a floor.
            //
            // Removing it costs nothing it was protecting: the
            // clamp below drives the speed to EXACTLY zero, and at
            // exactly zero `next >= speed` short-circuits, so the
            // writes stop on their own and the body sleeps. The
            // ball is stopped because it has been decelerated, not
            // because it was declared stopped.
            //
            // ---- CLAMP AT ZERO: NEVER REVERSE ----
            //
            // Not decorative, and now load-bearing. drop is
            // CLOTH_ROLLING_DECEL * delta, and once the speed is
            // below that the subtraction would otherwise carry it
            // through zero and out the far side travelling
            // BACKWARDS. Clamping makes zero an absorbing state
            // rather than something the integrator steps over -
            // the same argument as ClothContact's no-overshoot
            // cap, for the same reason.
            const next = Math.max(0, speed - drop);

            if (next >= speed) {
                continue;
            }

            const scale = next / speed;

            ball.setVelocity(
                velocity.x * scale,
                velocity.z * scale,
                0
            );

        }

    }

}
