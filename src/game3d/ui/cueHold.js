// ============================================================
// HOLDING THE CUE (2026-12-07)
// ============================================================
//
// On a phone a finger aims by pointing: it lands on the cloth and
// the shot points at it (InputController3D, "aim at the point
// touched"). The owner found the other half missing: putting a
// finger on the cue itself, to hold it and swing it as you would a
// real one, turned the aim to point at the finger instead - so the
// cue jumped to the far side of the ball, the reverse of what the
// hand was doing.
//
// So a finger that lands on the cue (the stick behind the cue ball,
// or the ball itself) now takes hold of it: the stick turns with the
// finger round the ball and stays under it, keeping the angle it had
// when the finger landed, so nothing jumps. A finger anywhere else
// still points the shot at itself, as before.
//
// World units on the cloth (x, z). Input only: the shot is whatever
// direction the aim ends with, sent and checked exactly as before.
// Kept out of gameplay/ on purpose, so it stays outside the physics
// digest's scope (scripts/physics-digest.mjs).

/**
 * How far behind the ball's centre the cue reaches as drawn: its
 * 4.2 length past the resting gap, and a little more for a thumb
 * on the butt.
 */
export const CUE_REACH = 4.8;

/**
 * Half the width of the strip along the cue that counts as on it.
 * About a fingertip either side of the stick at phone size, where a
 * world unit is some 40 CSS px.
 */
export const CUE_HALF_WIDTH = 0.6;

/** A finger this close to the cue ball's centre is on the ball: holding too. */
export const BALL_HOLD = 0.35;

/**
 * Closer than this to the ball's centre the direction through it is
 * noise: the cue waits for the finger to move out.
 */
export const DEAD_ZONE = 0.2;

/**
 * Is a finger at `point` on the cue?
 *
 * @param {{x: number, z: number}} ball - the cue ball's centre
 * @param {{x: number, z: number}} point - the finger, on the cloth
 * @param {{x: number, z: number}} aim - unit shot direction
 */
export function onCue(ball, point, aim) {

    const dx = point.x - ball.x;
    const dz = point.z - ball.z;

    if (dx * dx + dz * dz <= BALL_HOLD * BALL_HOLD) {
        return true;
    }

    // The stick lies along -aim, behind the ball.
    const behind = -(dx * aim.x + dz * aim.z);
    const across = Math.abs(dx * aim.z - dz * aim.x);

    return behind > 0 && behind <= CUE_REACH && across <= CUE_HALF_WIDTH;

}

/**
 * The shot's angle if the stick lay under the finger: from the
 * finger through the ball. atan2(x, z), as AimController3D.getAngle.
 */
export function angleThroughBall(ball, point) {
    return Math.atan2(ball.x - point.x, ball.z - point.z);
}

/** An angle wrapped into (-PI, PI]. */
export function wrapAngle(angle) {

    let a = angle % (Math.PI * 2);

    if (a <= -Math.PI) {
        a += Math.PI * 2;
    } else if (a > Math.PI) {
        a -= Math.PI * 2;
    }

    return a;

}

/**
 * One finger holding the cue. Starts with no angle; the first point
 * outside the dead zone fixes the angle between the finger and the
 * shot, and every point after turns the shot to keep it.
 */
export class CueHold {

    constructor() {
        this.offset = null;
    }

    /**
     * The shot angle for the finger at `point`, or null when the
     * aim should not change (still in the dead zone, or this is the
     * point that fixes the hold).
     *
     * @param {{x: number, z: number}} ball
     * @param {{x: number, z: number}} point
     * @param {number} aimAngle - the shot's angle now
     */
    angleFor(ball, point, aimAngle) {

        const dx = point.x - ball.x;
        const dz = point.z - ball.z;

        if (dx * dx + dz * dz <= DEAD_ZONE * DEAD_ZONE) {
            return null;
        }

        const through = angleThroughBall(ball, point);

        if (this.offset === null) {
            this.offset = wrapAngle(aimAngle - through);
            return null;
        }

        return wrapAngle(through + this.offset);

    }

}
