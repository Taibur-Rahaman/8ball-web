// ============================================================
// CUSHION ENGLISH (WS6, 2026-12-12)
// ============================================================
//
// Side spin off a cushion, made real and predictable.
//
// ---- WHAT RAPIER ALREADY DOES, AND WHAT IT DOES NOT ----
// Top/back spin already changes the cue ball after contact:
// ClothContact turns the slip into motion, and a headless
// straight shot measures centre z=-1.95, follow z=-2.40, draw
// z=+3.41 (Ws6 diag, 12 Dec). Side spin is different. A ball
// spinning about the VERTICAL axis makes no slip at the cloth
// contact (omega x r has no horizontal component to oppose),
// so the cloth cannot touch it, and at a cushion Rapier's
// friction acts on the ball's TRANSLATION, not on the spin:
// measured on a 60-degree rail shot, englishX=+1 moved the
// rebound 4.4 degrees while englishX=-1 moved it ~0. The
// effect is real in one direction and absent in the other -
// not something a player can learn or a solver can predict.
//
// ---- THE MODEL ----
// A spinning ball drags its surface along the cushion. With
// the cushion's inward normal m (unit, horizontal) and the
// tangent t = (-m.z, m.x), the contact point's surface speed
// along the cushion is omegaY * R (see the derivation in
// ClothContact: omega x r with r = -R*m gives exactly that).
// Rubber grips it, so the cushion takes a bite out of the spin
// and hands the ball a tangential kick in the opposite
// direction:
//
//     dv_t = -TRANSFER * omegaY * R
//
// TRANSFER is a modelled grip, not a first-principles number:
// 0.30 puts a full-spin rail shot ~3-4 u/s sideways, a visible
// several-degree change in the rebound, without ever reversing
// the ball's tangential travel (the kick is capped at the slip
// speed itself, the same no-overshoot rule as ClothContact).
// The spin is spent in the same touch: omegaY is kept at
// SPIN_KEPT (0.5), so one cushion does not pay out twice and a
// second rail still has spin left to spend.
//
// ---- WHERE IT RUNS ----
// Once per cushion TOUCH, not once per substep: a contact lasts
// many substeps, and applying the kick on each would multiply
// it. The applier tracks which cushion each ball is touching
// and fires only on the transition from not-touching to
// touching, exactly like ContactTracker's frozen/leave logic.
// It runs in GameplayScene._afterSubstep, after
// contacts.update(), only while balls are moving. It reads
// Rapier's narrow phase (a real push, TOUCH_IMPULSE, the same
// bar ContactTracker uses) rather than deriving contacts from
// positions.
//
// ---- WHAT IT DOES NOT DO ----
// Jaw contacts (within POCKET_ZONE of a pocket mouth) get no
// modelled kick: the jaw face is diagonal, the axis normal
// below would be wrong there, and Rapier's own friction still
// acts. A ball resting against a cushion with residual spin
// gets nothing either: the applier only fires above MIN_SPIN
// and above MIN_SPEED, so a settling ball is never nudged.
//
// Deterministic by construction: pure function of ball state,
// no randomness, no wall clock, no frame-rate input. The same
// shot replays to the same rebound, which is what the PRO
// solver needs.

import { TABLE } from "../table/PoolTable.js";
import { BALL_RADIUS } from "./PhysicsConstants.js";

/** Least normal impulse that counts as a touch. Mirrors ContactTracker.TOUCH_IMPULSE (1e-5); Ws6PhysicsUiTest pins the two together. */
export const CUSHION_TOUCH_IMPULSE = 1e-5;

/** Fraction of the spin's surface speed handed back as a tangential kick. */
export const CUSHION_ENGLISH_TRANSFER = 0.30;

/** Below this spin the cushion grip is noise, not a shot. */
export const CUSHION_ENGLISH_MIN_SPIN = 5;

/** Below this speed a ball is settling, not rebounding. */
export const CUSHION_ENGLISH_MIN_SPEED = 1;

/** Spin left after one cushion grip. */
export const CUSHION_ENGLISH_SPIN_KEPT = 0.5;

/** Near a pocket mouth the cushion face is a jaw, not a straight rail: no modelled kick there. */
export const CUSHION_ENGLISH_POCKET_ZONE = 0.6;

/**
 * Tangential velocity change (along the cushion tangent t)
 * for a ball spinning about the vertical axis.
 *
 * Pure: the same omegaY always gives the same kick, with the
 * sign flipped for the opposite spin.
 *
 * @param {number} omegaY - vertical spin, rad/s
 * @param {number} [radius] - ball radius, defaults to BALL_RADIUS
 * @returns {number} dv along t, u/s
 */
export function cushionEnglishKick(omegaY, radius = BALL_RADIUS) {

    if (!Number.isFinite(omegaY)) {
        return 0;
    }

    const slip = omegaY * radius;

    // Capped at the slip speed itself: friction can kill the
    // surface motion, never drive it out the far side.
    const kick = -CUSHION_ENGLISH_TRANSFER * slip;

    return Math.max(-Math.abs(slip), Math.min(Math.abs(slip), kick));

}

/**
 * Inward normal of the straight cushion a ball is touching,
 * or null when it is not against a straight cushion.
 *
 * Derived from position, not from the collider: the applier
 * already knows from Rapier that the ball IS touching a
 * cushion, this only says WHICH face. Near a pocket mouth the
 * face is a jaw and this returns null on purpose.
 *
 * @param {{x:number, z:number}} position
 * @returns {{x:number, z:number}|null} inward normal (into play)
 */
export function cushionInwardNormal(position) {

    const halfWidth = TABLE.PLAY_WIDTH / 2;
    const halfLength = TABLE.PLAY_LENGTH / 2;
    const reach = BALL_RADIUS * 1.5;
    const zone = halfLength - CUSHION_ENGLISH_POCKET_ZONE;
    const sideZone = halfWidth - CUSHION_ENGLISH_POCKET_ZONE;

    if (Math.abs(position.x) > halfWidth - reach &&
        Math.abs(position.z) < zone) {
        return { x: position.x > 0 ? -1 : 1, z: 0 };
    }

    if (Math.abs(position.z) > halfLength - reach &&
        Math.abs(position.x) < sideZone) {
        return { x: 0, z: position.z > 0 ? -1 : 1 };
    }

    return null;

}

function largestPush(world, a, b) {

    let largest = 0;

    world.contactPair(a, b, (manifold) => {

        const n = manifold.numContacts();

        for (let i = 0; i < n; i += 1) {
            const impulse = manifold.contactImpulse(i);
            if (impulse > largest) {
                largest = impulse;
            }
        }

    });

    return largest;

}

export default class CushionEnglishApplier {

    /**
     * @param {PhysicsWorld3D} physicsWorld
     */
    constructor(physicsWorld) {

        this.physicsWorld = physicsWorld;

        this.cushionHandles = new Set();

        for (const cushion of physicsWorld.colliders.cushions) {
            this.cushionHandles.add(cushion.handle);
        }

        /** ball -> cushion handle it is touching now. */
        this._touching = new Map();

    }

    reset() {
        this._touching.clear();
    }

    /**
     * Applies at most one kick per ball per cushion touch.
     * Call once per physics substep while balls are moving.
     *
     * @param {PoolBall[]} balls
     */
    apply(balls) {

        const world = this.physicsWorld.world;

        if (!world) {
            return;
        }

        for (const ball of balls) {

            if (!ball.collider) {
                this._touching.delete(ball);
                continue;
            }

            // Which cushion, if any, is really pushing this ball
            // on this substep. contactPairsWith lists candidates;
            // only a push above the threshold counts, the same
            // bar ContactTracker uses.
            let touching = null;

            world.contactPairsWith(ball.collider, (other) => {

                if (touching !== null) {
                    return;
                }

                if (!this.cushionHandles.has(other.handle)) {
                    return;
                }

                if (largestPush(world, ball.collider, other) <=
                    CUSHION_TOUCH_IMPULSE) {
                    return;
                }

                touching = other.handle;

            });

            const wasTouching = this._touching.get(ball) ?? null;

            if (touching === null) {
                this._touching.delete(ball);
                continue;
            }

            // Still on the same cushion: the kick for this touch
            // was already paid.
            if (touching === wasTouching) {
                continue;
            }

            this._touching.set(ball, touching);

            const angular = ball.getAngularVelocity();
            const omegaY = angular.y;

            if (Math.abs(omegaY) < CUSHION_ENGLISH_MIN_SPIN) {
                continue;
            }

            const velocity = ball.getVelocity();
            const speed = Math.hypot(velocity.x, velocity.z);

            if (speed < CUSHION_ENGLISH_MIN_SPEED) {
                continue;
            }

            const normal = cushionInwardNormal(ball.getPosition());

            if (!normal) {
                continue;
            }

            // Tangent along the cushion face.
            const tx = -normal.z;
            const tz = normal.x;

            const kick = cushionEnglishKick(omegaY);

            ball.setVelocity(
                velocity.x + kick * tx,
                velocity.z + kick * tz,
                0
            );

            // The grip spends the spin it used.
            ball.setAngularVelocity(
                angular.x,
                omegaY * CUSHION_ENGLISH_SPIN_KEPT,
                angular.z,
                false
            );

        }

    }

}
