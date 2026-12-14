import * as THREE from "three";

import {
    BALL_RADIUS,
    BALL_MASS,
    METRES_PER_UNIT
} from "../physics/PhysicsConstants.js";

import {
    strikeAngularVelocity,
    normaliseTipOffset
} from "../physics/CueStrike.js";

// ============================================================
// SHOT CONTROLLER
// ============================================================
//
// Turns a normalised power (0..1) and an aim direction into
// exactly one impulse on the cue ball.
//
// Velocity is set rather than an impulse accumulated, because
// the cue ball is always at rest when a shot is legal - setting
// velocity from rest is equivalent to an impulse of mass *
// velocity, and it is far easier to reason about and to
// reproduce on a server later.
//
// Contract: executeShot() applies force at most once per stroke.
// A second call before reset() is ignored and reported, rather
// than silently double-striking - a double impulse would be a
// gameplay-breaking bug that is very hard to spot by eye.

// Speed range in world units per second.
//
// A soft tap is around 0.5 m/s and a hard break around 11 m/s.
// At 0.2646 m per unit that is roughly 1.9 to 41 u/s, so the
// range below spans a realistic stroke without letting the
// player exceed a physical break.
//
// MIN_SPEED 2.0 (lowered from 3.5 on 2026-12-14, P1
// recalibration). At 3.5 the softest shot the game could play
// was 0.93 m/s - there was no truly soft shot, and position
// play at the soft end was coarse (physics investigation,
// issue 8). 2.0 u/s is 0.53 m/s, a real soft tap. It was
// checked against the cloth recalibration in the same batch
// (CLOTH_ROLLING_DECEL halved to 0.1 m/s^2): the minimum shot
// still coasts past the 4.8u from cue-ball start to the rack,
// so a soft break still arrives.
export const SHOT = Object.freeze({
    MIN_SPEED: 2.0,
    MAX_SPEED: 42.0,

    // Power below this is treated as no shot at all, so a stray
    // click cannot dribble the cue ball.
    MIN_POWER: 0.02
});

const _velocity = new THREE.Vector3();

export default class ShotController3D {

    /**
     * @param {PoolRack} rack
     * @param {AimController3D} aim
     */
    constructor(rack, aim) {

        this.rack = rack;
        this.aim = aim;

        this.power = 0;

        // Side/vertical spin, normalised -1..1. Both fixed at 0
        // for now - the fields exist so a spin system can be
        // added without changing the shot record's shape, and so
        // nothing downstream has to guess whether spin was
        // applied. Deliberately NOT faked anywhere.
        this.englishX = 0;
        this.englishY = 0;

        /**
         * The pocket nominated for the 8, 0-5, or null for none.
         *
         * Carried alongside english for the same reason and with
         * the same lifetime: it belongs to ONE stroke, and this
         * object outlives the stroke. Nothing here interprets it -
         * GameRules decides what a call means, and only when the 8
         * is actually potted.
         */
        this.calledPocket = null;

        // Guards against a second impulse in the same stroke.
        this.hasFired = false;

        // Diagnostics, used by the tests.
        this.impulseCount = 0;
        this.lastShot = null;

    }

    /**
     * @param {number} value - normalised 0..1, clamped.
     */
    setPower(value) {

        this.power = THREE.MathUtils.clamp(value, 0, 1);

        return this.power;

    }

    getPower() {
        return this.power;
    }

    /**
     * Sets the cue-tip offset, normalised into the unit disc.
     *
     * The counterpart of setPower: one place that owns the bound,
     * so no caller has to remember it and no caller can store a
     * half-updated pair. The clamp is CueStrike's own rather than
     * a copy - the miscue limit is a property of the strike model,
     * and two implementations of it would drift.
     *
     * Non-finite input becomes centre-ball. A NaN reaching a rigid
     * body poisons the whole simulation unrecoverably, so it fails
     * closed here as well as inside the strike.
     *
     * This is PRESENTATION clamping, not validation. The server
     * remains the authority and REJECTS an out-of-disc offset
     * rather than clamping it, so a client that somehow sent one
     * would still be refused.
     *
     * @param {number} x - lateral tip offset, -1..1
     * @param {number} y - vertical tip offset, -1..1
     */
    setEnglish(x, y) {

        const tip = normaliseTipOffset(x, y);

        this.englishX = tip.x;
        this.englishY = tip.y;

        return tip;

    }

    /**
     * Nominates a pocket for the 8, or clears the nomination.
     *
     * Deliberately NOT validating: a bad value is refused by the
     * server, and a controller that repaired one would make that
     * refusal cosmetic. Anything that is not an integer 0-5 is
     * stored as given and simply never matches the pocket the 8
     * actually went into, so it cannot win a game.
     *
     * Null is a real answer - "no pocket named" - and is how the
     * field starts and how reset() leaves it.
     *
     * @param {number|null} index - 0-5, or null for no call
     */
    setCalledPocket(index) {

        this.calledPocket = index ?? null;

        return this.calledPocket;

    }

    /**
     * Maps normalised power onto a speed. p^1.5 rather than
     * linear: it gives finer control at the soft end, where
     * position play needs it, and the top end still reaches a
     * full-blooded break.
     *
     * Was p^2 until 2026-12-14 (P1 recalibration). Squared
     * made the table feel heavy: half power was already
     * 3.5 m/s at the old MIN_SPEED, yet the bottom of the
     * range could not play a soft shot at all, and mid-power
     * shots started slow and died on the old cloth decel
     * (physics investigation, issue 8). p^1.5 with the lowered
     * MIN_SPEED spreads the usable range over the whole
     * control: p=0.25 -> 7.0 u/s, p=0.5 -> 16.1 u/s,
     * p=1 -> 42 u/s.
     *
     * PracticeAI carries the same curve and its inverse
     * (speedForPower / powerForSpeed) - change both together.
     */
    powerToSpeed(power = this.power) {

        const p = THREE.MathUtils.clamp(power, 0, 1);

        return (
            SHOT.MIN_SPEED +
            (SHOT.MAX_SPEED - SHOT.MIN_SPEED) * Math.pow(p, 1.5)
        );

    }

    /** Speed in m/s, for HUD display. */
    speedInMetres(power = this.power) {
        return this.powerToSpeed(power) * METRES_PER_UNIT;
    }

    canShoot() {

        if (this.hasFired) {
            return false;
        }

        if (this.power < SHOT.MIN_POWER) {
            return false;
        }

        const cueBall = this.rack.cueBall;

        if (!cueBall) {
            return false;
        }

        // Never strike a moving ball.
        return cueBall.isResting();

    }

    /**
     * Applies the shot. Returns the shot record, or null if the
     * shot was rejected.
     */
    executeShot() {

        if (this.hasFired) {

            console.warn(
                "ShotController: executeShot() called twice " +
                "for one stroke - ignored."
            );

            return null;

        }

        if (this.power < SHOT.MIN_POWER) {
            return null;
        }

        const cueBall = this.rack.cueBall;

        if (!cueBall) {
            return null;
        }

        // ---- WAKE THE WHOLE RACK BEFORE THE STRIKE ----
        //
        // Rapier puts a still ball to sleep after a fixed number
        // of still substeps, and a sleeping body resolves a
        // contact differently from an awake one (wake-on-contact
        // path, frozen warm-start impulse). The client world and
        // the server world step different numbers of substeps
        // between shots - the client steps every rendered frame,
        // the server only inside executeShot - so the same ball
        // is asleep on one side and awake on the other, or falls
        // asleep at a different substep mid-shot. Measured in
        // ReconnectTest V3: balls 1 and 15 asleep on the server
        // but awake on the client at shot start, ball 12 asleep
        // on the client at substep 24 but not on the server; the
        // first velocity divergence is the 12-15 contact at
        // substep 1092, ~1e-5, integrating to the 6.08e-6 final
        // position error V3 reports. Waking every ball here -
        // the single funnel for the strike on both sides, with
        // no world step between the wake and the impulse -
        // resets every sleep timer to the same phase on both
        // sides, and the identical substep sequences that
        // follow keep them in phase for the rest of the shot.
        // Sleep still works between shots: this only resets the
        // timers at the strike, it does not disable sleeping.
        for (const ball of this.rack.balls) {

            if (ball.body) {
                ball.body.wakeUp();
            }

        }

        const speed = this.powerToSpeed();

        _velocity
            .copy(this.aim.direction)
            .normalize()
            .multiplyScalar(speed);

        // Y stays zero: the ball is constrained to the cloth
        // plane, and a vertical component would just be
        // discarded by the translation lock.
        cueBall.setVelocity(_velocity.x, _velocity.z, 0);

        // ---- THE SAME IMPULSE, OFF CENTRE ----
        //
        // The velocity above is what the cue's impulse does to the
        // ball's centre; this is what the same impulse does to its
        // rotation, given where the tip actually landed. Both come
        // from J = m * speed, so the spin cannot drift out of
        // proportion with the pace - see CueStrike for the
        // derivation and for which tangent maps to which axis.
        //
        // With englishX/englishY at 0 this returns exactly zero on
        // all three axes, so a centre-ball shot is bit-for-bit the
        // shot it was before spin existed.
        const spin = strikeAngularVelocity({
            direction: {
                x: _velocity.x / speed,
                z: _velocity.z / speed
            },
            speed,
            englishX: this.englishX,
            englishY: this.englishY,
            mass: BALL_MASS,
            radius: BALL_RADIUS
        });

        cueBall.setAngularVelocity(spin.x, spin.y, spin.z, true);

        this.hasFired = true;
        this.impulseCount += 1;

        this.lastShot = {
            power: this.power,
            speed,
            englishX: this.englishX,
            englishY: this.englishY,

            // Carried on the record so the rules are seeded from
            // exactly what the STRIKE held, not from a second
            // read of the controller a few lines later.
            calledPocket: this.calledPocket,
            direction: {
                x: this.aim.direction.x,
                z: this.aim.direction.z
            },
            from: {
                x: cueBall.getPosition().x,
                z: cueBall.getPosition().z
            }
        };

        return this.lastShot;

    }

    /**
     * Re-arms for the next stroke. Called when the turn
     * controller returns to AIMING.
     */
    reset() {

        this.hasFired = false;
        this.power = 0;

        // ---- ENGLISH IS NOT STICKY ----
        //
        // Power is cleared here, and english has to be for the
        // same reason: this object outlives the stroke. One
        // controller serves a whole match on the client and a
        // whole match on the server, so a tip offset left in place
        // is a tip offset the NEXT shot inherits - a player who
        // drew once would keep drawing until they aimed
        // elsewhere, and the server would simulate it.
        //
        // Centre-ball is the resting state of a cue, so that is
        // what re-arming returns to. It also means the stored
        // offset can never be older than the shot being set up,
        // which is what makes a shot a function of its own input.
        this.englishX = 0;
        this.englishY = 0;

        // Same argument, and it matters more: a stale english
        // costs a trajectory, a stale CALL costs a game. A player
        // who nominated the top-left corner once must not be
        // holding that nomination on their next shot.
        this.calledPocket = null;

    }

}

export { BALL_RADIUS };
