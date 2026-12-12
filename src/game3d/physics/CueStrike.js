// ============================================================
// CUE STRIKE
// ============================================================
//
// Turns a normalised cue-tip offset into the angular velocity an
// off-centre impulse would give the cue ball. Pure arithmetic: no
// Rapier, no world, no gameplay, no constants - every quantity is
// passed in, so each function can be checked against the closed
// form on its own.
//
// ---- the model ----
// The cue delivers ONE impulse J along the shot direction. Where
// it lands on the ball decides how much of that impulse becomes
// rotation:
//
//     J = m * v            (the ball starts at rest)
//     omega = (r x J) / I  with I = 2/5 m R^2
//
// Both come from the same J, so the spin cannot drift out of
// proportion with the speed - which is the whole reason for
// deriving omega from an impulse rather than inventing a
// multiplier for it.
//
// ---- WHERE THE TIP ACTUALLY TOUCHES ----
//
// The contact point is on the face of the ball nearest the cue,
// displaced within the tangent plane there. With the shot
// direction d = (dx, 0, dz) and world up u = (0, 1, 0), the two
// tangent directions are u itself and
//
//     s = u x d = (dz, 0, -dx)
//
// which is horizontal and perpendicular to the shot. So
//
//     r = -R*d + bY*u + bX*s
//
// Only the part of r perpendicular to J contributes, and the
// -R*d term is parallel to it, so it drops out:
//
//     r x J = bY*J*(u x d) + bX*J*(s x d)
//           = bY*J*s       + bX*J*(0, -1, 0)
//
// giving
//
//     omega = (bY * J / I) * s  -  (bX * J / I) * yhat
//
// Read that back in words, for d = +z (so s = +x):
//
//   bY > 0 - tip ABOVE centre - omega about +x. For a ball
//            travelling +z, rolling is omega = +v/R about x, so
//            this is FOLLOW (topspin), and bY < 0 is DRAW.
//   bX > 0 - tip RIGHT of centre - omega about -y. That is side
//            english; the cloth cannot touch it (a vertical spin
//            produces no slip at a vertical contact normal) and
//            it survives until a ball or a cushion is hit.
//
// The vertical tangent bY therefore produces a HORIZONTAL spin
// axis, and the lateral tangent bX produces a VERTICAL one. They
// are not "world Y" and "world X" and must not be treated as
// such. Nothing here ever writes a vertical VELOCITY - the ball
// has Y translation locked, so a vertical impulse component would
// be silently discarded and is not generated in the first place.
//
// ---- the miscue disc ----
// A cue tip cannot grip beyond roughly half a radius from centre;
// past that it slides off. So the normalised offset is a point in
// the unit disc, scaled to
//
//     b = MISCUE_LIMIT * R * |(x, y)|
//
// Direction is preserved when an over-long input is brought back
// to the boundary, because clamping the components separately
// would silently rotate the shot.

/**
 * How far from the ball's centre a cue tip can bite, as a
 * fraction of the radius. Beyond about half a radius the tip
 * slides off the ball instead of gripping it - the classic
 * miscue limit.
 *
 * At this limit the impulse model gives
 *
 *     |omega| / |v| = b / (0.4 R^2) = 1.25 / R
 *
 * i.e. 1.25x the rolling rate v/R, which is the right order for
 * the strongest draw or follow a player can actually produce.
 */
export const MISCUE_LIMIT = 0.5;

/**
 * Brings a normalised cue-tip offset into the unit disc.
 *
 * Returns a zero offset for any non-finite input. A NaN tip
 * offset must not become NaN angular velocity - a single NaN in a
 * rigid body poisons the whole simulation and there is no
 * recovering from it, so this fails to "no spin" rather than
 * passing the problem downstream. Rejecting the shot outright is
 * the SERVER's job (CP30 Phase 2); this is the client-side floor.
 *
 * @param {number} x - lateral, -1..1
 * @param {number} y - vertical, -1..1
 * @returns {{x:number, y:number, clamped:boolean, valid:boolean}}
 *   x and y are the offset brought into the unit disc; clamped is
 *   true only when it had to be scaled in; valid is false for
 *   non-finite input.
 */
export function normaliseTipOffset(x, y) {

    if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return { x: 0, y: 0, clamped: false, valid: false };
    }

    const magnitude = Math.hypot(x, y);

    if (magnitude === 0) {
        return { x: 0, y: 0, clamped: false, valid: true };
    }

    if (magnitude <= 1) {
        return { x, y, clamped: false, valid: true };
    }

    // Scale both components by the same factor, so an over-long
    // input lands on the boundary in the direction it was aimed.
    return {
        x: x / magnitude,
        y: y / magnitude,
        clamped: true,
        valid: true
    };

}

/**
 * Moment of inertia of a solid sphere about its centre.
 *
 * @param {number} mass
 * @param {number} radius
 * @returns {number} 2/5 m R^2
 */
export function momentOfInertia(mass, radius) {
    return 0.4 * mass * radius * radius;
}

/**
 * Angular velocity imparted by a cue strike.
 *
 * The ball is assumed to start at rest, so the impulse is
 * J = m * speed along the shot direction, and
 *
 *     omega = (bY * J / I) * s - (bX * J / I) * yhat
 *
 * with s = (dz, 0, -dx). See the header for the derivation.
 *
 * @param {object} args
 * @param {{x:number, z:number}} args.direction - shot heading,
 *   normalised by the caller
 * @param {number} args.speed - the speed the same impulse gives
 * @param {number} args.englishX - lateral tip offset, -1..1
 * @param {number} args.englishY - vertical tip offset, -1..1
 * @param {number} args.mass
 * @param {number} args.radius
 * @returns {{x:number, y:number, z:number}} angular velocity
 */
export function strikeAngularVelocity({
    direction,
    speed,
    englishX,
    englishY,
    mass,
    radius
}) {

    const tip = normaliseTipOffset(englishX, englishY);

    if (!tip.valid || (tip.x === 0 && tip.y === 0)) {
        return { x: 0, y: 0, z: 0 };
    }

    // Tip offsets as real distances on the ball's surface.
    const bX = MISCUE_LIMIT * radius * tip.x;
    const bY = MISCUE_LIMIT * radius * tip.y;

    // J = m * speed, and omega scales as J / I throughout.
    const perImpulse =
        (mass * speed) / momentOfInertia(mass, radius);

    // s = u x d, with u = (0, 1, 0).
    const sx = direction.z;
    const sz = -direction.x;

    return {
        x: bY * perImpulse * sx,
        y: -bX * perImpulse,
        z: bY * perImpulse * sz
    };

}
