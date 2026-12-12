import RAPIER from "@dimforge/rapier3d-compat";

// ============================================================
// CUSHION CORNER FILTER (2026-12-07)
// ============================================================
//
// Stops Rapier pushing a ball off a cushion corner that the ball
// only slides past.
//
// ---- THE BUG ----
//
// A ball rolling along a long rail crosses the side pocket and
// meets the far cushion exactly where that cushion starts. On a
// real table nothing happens: the far point sits on the same line
// as the near cushion, so a ball frozen to the rail touches it
// edge-on, with no speed toward it, and rolls on.
//
// Here it was kicked off the rail. Measured, a ball in contact
// with the rail, sent past the side pocket as it was before the
// side jaws were corrected the same day:
//
//      6 u/s  -7.6 deg    12 u/s  -23.9 deg    20 u/s  -6.4 deg
//     30 u/s   0.0 deg    42 u/s  -27.5 deg
//
// and past the corrected pocket, up to -21.9 deg: squaring the jaw
// up to 76 degrees brought its rounded tip within 0.0021 of a
// rail-hugger, so the near jaw now joined in.
//
// The pattern is a lottery, not a curve - 30 u/s happened to
// pass untouched - which is the signature of a numerical
// artefact rather than of anything a cushion does.
//
// ---- WHY ----
//
// Rapier solves a contact before it happens: anything within the
// prediction distance (about 0.0055 here) gets a constraint that
// stops the ball closing the gap faster than gap/dt. Against a
// FLAT face that is exact. Against a CORNER it is not, because the
// constraint uses today's normal - the line from the corner to the
// ball's centre - and for a ball sliding past, that line leans
// back against the ball's direction of travel. The solver reads
// the slide as an approach and brakes it, and the braking impulse
// points off the rail. The ball's real path never reaches the
// corner at all.
//
// It is not the pocket's shape. Rounding the corner, recessing
// it, or ramping it back to the rail all leave a convex point
// somewhere on the line the ball rolls along, and the solver
// misreads that point the same way. The fix has to be in what the
// solver is allowed to act on.
//
// ---- THE FIX ----
//
// Rapier lets a hook veto the impulses of a contact pair for one
// step. Each step, for every ball near a cushion, this asks one
// question with exact geometry: is the ball's centre beside a
// corner of the cushion (not beside a face), heading toward it,
// on a line that misses the corner, or clips it by no more than
// CORNER_GRAZE? If so the solver is told not to act on that pair
// this step. In every other case - every face contact, every ball
// moving away, every genuine corner hit - Rapier behaves exactly
// as before.
//
// Two further guards keep the veto narrow:
//
//   - a ball that may touch another ball during the step is never
//     filtered. The decision uses the ball's velocity at the start
//     of the step, and a ball-ball impulse inside the step could
//     change it. A frozen ball driven into a cushion keeps its
//     cushion contact.
//   - the veto removes impulses only. The contact pair itself is
//     still computed, so anything reading Rapier's contact graph
//     (ContactTracker's rail detection) sees what it always saw.
//
// Measured after the fix, same shots: 0.000 deg at every speed
// from 6 to 42 u/s, for a ball on the rail, 0.002 or 0.005 off
// it, or pressed up to 0.0015 into it. And it touches nothing else:
// over 120 ordinary shots and 40 breaks, every ball finished in
// exactly the same place with and without it. The contacts it
// vetoes there would not have produced an impulse anyway.
//
// Deliberately free of anything about the table: it reads each
// cushion's outline from the collider Rapier was given, so it
// cannot disagree with the colliders it is filtering.

/**
 * How deeply a ball's straight-line path may clip a cushion corner
 * and still count as sliding past it.
 *
 * A ball resting against a cushion is not exactly on the rail
 * line: Rapier deliberately leaves up to its allowed linear error
 * of penetration uncorrected, normalizedAllowedLinearError (0.005)
 * times lengthUnit (the ball diameter, 0.27324) = 0.00137. Such a
 * ball, rolled along the rail, clips the far point by that much
 * while being, for every purpose a player can see, a rail-hugger.
 * 0.002 covers it with margin.
 *
 * In ball terms it is 1.5% of the radius - under half a
 * millimetre on a real ball, less than the cushion rubber gives
 * when it is touched. Anything deeper is a real corner hit and is
 * solved exactly as before.
 */
export const CORNER_GRAZE = 0.002;

/**
 * A cushion collider's footprint on the cloth plane: an oriented
 * rectangle, rounded by the collider's border radius.
 *
 * Read from the collider itself - translation, rotation about Y,
 * half-extents and border radius - so it is the shape Rapier
 * solves against, not a second description of it. Balls are held
 * in the cloth plane and every cushion spans their height, so the
 * horizontal section at the ball's centre is the whole story.
 *
 * For a round cuboid, halfExtents() are those of the INNER box;
 * the surface lies one border radius further out.
 */
export function cushionOutline(collider) {

    const t = collider.translation();
    const q = collider.rotation();
    const he = collider.halfExtents();

    const yaw = 2 * Math.atan2(q.y, q.w);

    return Object.freeze({
        x: t.x,
        z: t.z,
        // The collider's local +x and +z, in world x/z. A turn of
        // `yaw` about +Y sends (1,0,0) to (cos, 0, -sin) and
        // (0,0,1) to (sin, 0, cos).
        ux: Math.cos(yaw),
        uz: -Math.sin(yaw),
        wx: Math.sin(yaw),
        wz: Math.cos(yaw),
        halfX: he.x,
        halfZ: he.z,
        radius: collider.shape.borderRadius || 0
    });

}

/**
 * True when a contact between this ball and this cushion is a
 * graze the solver must not act on.
 *
 * @param {object} outline   from cushionOutline()
 * @param {{x:number, z:number, vx:number, vz:number}} ball
 *        centre and velocity at the start of the step
 * @param {number} ballRadius
 * @param {number} [graze]
 */
export function isCornerGraze(
    outline,
    ball,
    ballRadius,
    graze = CORNER_GRAZE
) {

    const dx = ball.x - outline.x;
    const dz = ball.z - outline.z;

    // Ball centre in the cushion's own frame.
    const lx = dx * outline.ux + dz * outline.uz;
    const lz = dx * outline.wx + dz * outline.wz;

    const beyondX = Math.abs(lx) - outline.halfX;
    const beyondZ = Math.abs(lz) - outline.halfZ;

    // Beside a face, or inside: the contact normal is the face's
    // and Rapier's prediction is exact. Never filtered.
    if (beyondX <= 0 || beyondZ <= 0) {
        return false;
    }

    // Beside a corner. From the corner to the ball's centre:
    const cx = Math.sign(lx) * beyondX;
    const cz = Math.sign(lz) * beyondZ;

    const vx = ball.vx * outline.ux + ball.vz * outline.uz;
    const vz = ball.vx * outline.wx + ball.vz * outline.wz;

    const speedSq = vx * vx + vz * vz;

    // At rest: nothing to mispredict.
    if (!(speedSq > 1e-18)) {
        return false;
    }

    // Moving away from the corner: no closing speed, so the
    // solver has nothing to act on anyway. Left alone.
    if (cx * vx + cz * vz >= 0) {
        return false;
    }

    // How far the ball's line of travel passes from the corner.
    const miss = Math.abs(cx * vz - cz * vx) / Math.sqrt(speedSq);

    return miss >= ballRadius + outline.radius - graze;

}

export default class CushionCornerFilter {

    /**
     * @param {RAPIER.World} world  must already have its final
     *        lengthUnit: the prediction distance is read from it
     * @param {{ballRadius:number, timestep:number}} options
     */
    constructor(world, { ballRadius, timestep }) {

        this.world = world;
        this.ballRadius = ballRadius;
        this.timestep = timestep;

        const params = world.integrationParameters;

        // How close two balls must be for Rapier to start solving
        // their contact - part of the "may touch this step" test.
        this.predictionDistance =
            params.normalizedPredictionDistance * params.lengthUnit;

        // cushion collider handle -> outline
        this.outlines = new Map();

        // Bodies that are table, not balls.
        this.fixedBodies = new Set();

        // Per step: ball body handle -> {x, z, vx, vz}, and the
        // balls that may meet another ball during the step.
        this.balls = new Map();
        this.busy = new Set();
        this._list = [];

        // Rapier only consults hooks when it is also given an event
        // queue. Nothing here enables any events, so it stays empty.
        this.events = new RAPIER.EventQueue(true);

        this.hooks = {
            filterContactPair: (c1, c2, b1, b2) =>
                this._filterContactPair(c1, c2, b1, b2),
            filterIntersectionPair: () => true
        };

        // Counts for tests and diagnostics; never read by the
        // simulation.
        this.stats = { considered: 0, filtered: 0 };

        // For tests and diagnostics only: false makes every pair
        // solve as Rapier would unhooked - measured bit-identical
        // to a bare world.step() - so a test can show what the
        // filter changes against the very same world.
        this.enabled = true;

    }

    /** A body that belongs to the table rather than to a ball. */
    addFixedBody(body) {
        this.fixedBodies.add(body.handle);
    }

    /** A cushion collider whose contacts this filter may veto. */
    addCushion(collider) {

        this.outlines.set(collider.handle, cushionOutline(collider));

        collider.setActiveHooks(
            RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS
        );

    }

    /** One physics step, with the filter in place. */
    step() {

        this._snapshot();

        this.world.step(this.events, this.hooks);

    }

    dispose() {

        if (this.events) {
            this.events.free();
            this.events = null;
        }

        this.outlines.clear();
        this.fixedBodies.clear();
        this.balls.clear();
        this.busy.clear();

    }

    // --------------------------------------------------------

    /**
     * Every ball's state at the start of the step.
     *
     * Taken here because the hook cannot ask: it runs inside
     * Rapier's step, while the body set is borrowed, and reading
     * a body from there corrupts the world (measured: "attempted
     * to take ownership of Rust value while it was borrowed").
     */
    _snapshot() {

        const balls = this.balls;
        const list = this._list;

        balls.clear();
        this.busy.clear();
        list.length = 0;

        this.world.bodies.forEach((body) => {

            if (this.fixedBodies.has(body.handle)) {
                return;
            }

            const p = body.translation();
            const v = body.linvel();

            const state = {
                handle: body.handle,
                x: p.x,
                z: p.z,
                vx: v.x,
                vz: v.z,
                speed: Math.hypot(v.x, v.z)
            };

            balls.set(body.handle, state);
            list.push(state);

        });

        // Any two balls that could close to touching within this
        // step. Generous on purpose: being marked busy only means
        // Rapier is left to do what it always did.
        const touch = 2 * this.ballRadius + this.predictionDistance;

        for (let i = 0; i < list.length; i += 1) {

            const a = list[i];

            for (let j = i + 1; j < list.length; j += 1) {

                const b = list[j];

                const reach =
                    touch + (a.speed + b.speed) * this.timestep;

                const ddx = a.x - b.x;
                const ddz = a.z - b.z;

                if (ddx * ddx + ddz * ddz < reach * reach) {
                    this.busy.add(a.handle);
                    this.busy.add(b.handle);
                }

            }

        }

    }

    _filterContactPair(collider1, collider2, body1, body2) {

        let outline = this.outlines.get(collider1);
        let ballBody = body2;

        if (!outline) {
            outline = this.outlines.get(collider2);
            ballBody = body1;
        }

        const solve = RAPIER.SolverFlags.COMPUTE_IMPULSE;

        if (!this.enabled || !outline || this.busy.has(ballBody)) {
            return solve;
        }

        const ball = this.balls.get(ballBody);

        if (!ball) {
            return solve;
        }

        this.stats.considered += 1;

        if (isCornerGraze(outline, ball, this.ballRadius)) {
            this.stats.filtered += 1;
            return RAPIER.SolverFlags.EMPTY;
        }

        return solve;

    }

}
