// ============================================================
// CLOTH CONTACT
// ============================================================
//
// The planar contact between a ball and the cloth, as pure
// arithmetic. No Rapier, no world, no gameplay, no constants -
// every quantity is passed in, so each function can be checked
// against the closed form on its own.
//
// ---- why this exists ----
// Balls have Y translation locked and gravity is zero, so the
// cloth contact normal (0, 1, 0) lies along the one axis a ball
// cannot move on. Asking the solver to resolve that contact
// inverts an effective mass of zero and the impulse diverges -
// measured 3.85e9 against 0.03-8.5 for a real ball-to-ball hit,
// with angular velocity tripling as the garbage lands in
// rotation. The cloth is therefore a sensor: present, detected,
// never solved.
//
// That leaves nothing to convert spin into motion. This module is
// the arithmetic for doing it explicitly, in the XZ plane only,
// so the vertical axis is never touched and the simulation stays
// exactly as planar and as deterministic as it is today.
//
// ---- the geometry ----
// Cloth top at y = 0, ball centre at y = R, so the contact normal
// is n = (0, 1, 0) and the vector from centre to contact is
//
//     r = -R * n = (0, -R, 0)
//
// The velocity of the material point at the contact is
//
//     v_contact = v + omega x r
//
// and with this r,
//
//     omega x r = (omegaZ * R, 0, -omegaX * R)
//
// so the planar slip is
//
//     slipX = vx + omegaZ * R
//     slipZ = vz - omegaX * R
//
// The Y component of v_contact is vy, which is always zero while
// Y translation is locked. A planar impulse J = (Jx, 0, Jz)
// therefore cannot excite the vertical axis at all - that is the
// property which makes this safe where a solid floor is not.
//
// ---- the impulse ----
// Friction opposes slip. For a sphere, an impulse J at the
// contact changes both linear and angular velocity:
//
//     dv     = J / m
//     domega = (r x J) / I        with I = 2/5 m R^2
//
// Both feed back into the slip, so the slip responds to J through
// an effective inverse mass
//
//     K = 1/m + R^2/I = 3.5/m     (solid sphere)
//
// and the impulse that would bring the slip exactly to zero is
//
//     J_kill = |slip| / K
//
// Coulomb caps the impulse actually available in one step at
// mu * N * dt. Taking the smaller of the two is what makes a
// sliding ball settle into rolling on its own instead of being
// snapped there, and is also what stops friction reversing the
// slip it is supposed to remove - see NO OVERSHOOT below.
//
// ---- NO OVERSHOOT ----
// Without the J_kill cap, a large mu, a large dt or a nearly
// stopped ball would apply more impulse than the slip contains
// and drive it out the far side - friction pushing a ball
// backwards. Capping at J_kill makes the zero-slip state an
// attractor rather than something the integrator steps over, and
// it is why this model needs no epsilon deadband to settle.
//
// ---- what this module does NOT do ----
// It does not know about rolling resistance, about the engine, or
// about where the normal force comes from. Gravity is zero here,
// so N has to be supplied by the caller rather than measured -
// that choice belongs to the wiring, not to the arithmetic.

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
 * Effective inverse mass seen by a tangential impulse at the
 * contact point: the slip changes by K * J.
 *
 * Reduces to 3.5 / m for a solid sphere, which is where the
 * classic "a sliding ball rolls at 5/7 of its speed" comes from.
 *
 * @param {number} mass
 * @param {number} radius
 * @returns {number} 1/m + R^2/I
 */
export function planarInverseMass(mass, radius) {

    const inertia = momentOfInertia(mass, radius);

    return 1 / mass + (radius * radius) / inertia;

}

/**
 * Velocity of the ball's material point touching the cloth,
 * in the XZ plane.
 *
 * The Y component is deliberately not returned: it is vy, which
 * is zero while Y translation is locked, and returning it would
 * invite a caller to act on the vertical axis.
 *
 * @param {{x:number,z:number}} velocity
 * @param {{x:number,y:number,z:number}} angularVelocity
 * @param {number} radius
 * @returns {{x:number,z:number}}
 */
export function contactSlip(velocity, angularVelocity, radius) {

    return {
        x: velocity.x + angularVelocity.z * radius,
        z: velocity.z - angularVelocity.x * radius
    };

}

/**
 * Coulomb friction impulse opposing a slip, capped so it can
 * never carry the slip through zero.
 *
 * @param {object} args
 * @param {{x:number,z:number}} args.slip
 * @param {number} args.mass
 * @param {number} args.radius
 * @param {number} args.friction - coefficient, mu
 * @param {number} args.normalForce - N; gravity is zero here, so
 *   the caller supplies this rather than the engine measuring it
 * @param {number} args.dt - seconds
 * @returns {{x:number,z:number}} impulse, anti-parallel to slip
 */
export function frictionImpulse({
    slip,
    mass,
    radius,
    friction,
    normalForce,
    dt
}) {

    const magnitude = Math.hypot(slip.x, slip.z);

    // Nothing to oppose. Returning zero rather than a tiny
    // impulse is what lets a rolling ball stay rolling and a
    // stopped ball stay stopped.
    if (magnitude === 0) {
        return { x: 0, z: 0 };
    }

    const available = friction * normalForce * dt;

    const toKill = magnitude / planarInverseMass(mass, radius);

    const size = Math.min(available, toKill);

    // Anti-parallel to the slip, by construction - so friction
    // can only ever remove energy.
    return {
        x: -size * (slip.x / magnitude),
        z: -size * (slip.z / magnitude)
    };

}

/**
 * Applies a planar impulse to a ball's linear and angular
 * velocity.
 *
 *     dv     = J / m
 *     domega = (r x J) / I,  r = (0, -R, 0), J = (Jx, 0, Jz)
 *             = (-R Jz, 0, R Jx) / I
 *
 * omegaY is carried through untouched: a vertical-axis spin has
 * no lever arm against a vertical contact normal, so this contact
 * cannot change it.
 *
 * @param {object} args
 * @param {{x:number,z:number}} args.velocity
 * @param {{x:number,y:number,z:number}} args.angularVelocity
 * @param {{x:number,z:number}} args.impulse
 * @param {number} args.mass
 * @param {number} args.radius
 * @returns {{velocity:{x,z}, angularVelocity:{x,y,z}}}
 */
export function applyPlanarImpulse({
    velocity,
    angularVelocity,
    impulse,
    mass,
    radius
}) {

    const inertia = momentOfInertia(mass, radius);

    return {
        velocity: {
            x: velocity.x + impulse.x / mass,
            z: velocity.z + impulse.z / mass
        },
        angularVelocity: {
            x: angularVelocity.x + (-radius * impulse.z) / inertia,
            y: angularVelocity.y,
            z: angularVelocity.z + (radius * impulse.x) / inertia
        }
    };

}

/**
 * Kinetic energy of a ball in planar motion plus rotation.
 *
 * Not needed by the model itself - friction is anti-parallel to
 * slip and capped, so it cannot add energy by construction. It is
 * here so that property can be asserted rather than assumed.
 *
 * @param {{x:number,z:number}} velocity
 * @param {{x:number,y:number,z:number}} angularVelocity
 * @param {number} mass
 * @param {number} radius
 * @returns {number}
 */
export function kineticEnergy(
    velocity,
    angularVelocity,
    mass,
    radius
) {

    const linear = velocity.x * velocity.x + velocity.z * velocity.z;

    const spin =
        angularVelocity.x * angularVelocity.x +
        angularVelocity.y * angularVelocity.y +
        angularVelocity.z * angularVelocity.z;

    return 0.5 * mass * linear +
        0.5 * momentOfInertia(mass, radius) * spin;

}
