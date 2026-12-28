import RAPIER, { initRapier } from "./rapier.js";

import {
    TABLE,
    pocketPositions,
    cushionSegments,
    cushionFacings,
    pocketMouths
} from "../table/PoolTable.js";

import {
    GRAVITY,
    FIXED_TIMESTEP,
    MAX_STEPS_PER_FRAME,
    BALL_RADIUS,
    CUSHION_RESTITUTION,
    CUSHION_FRICTION,
    CLOTH_RESTITUTION,
    CLOTH_FRICTION
} from "./PhysicsConstants.js";

import CushionCornerFilter from "./CushionCornerFilter.js";

// ============================================================
// PHYSICS WORLD 3D
// ============================================================
//
// Owns the Rapier world and the table's static geometry.
//
// Deliberately imports no Three.js: this module has no idea
// anything is being rendered. Meshes are bound to bodies in
// PoolBall, which is the only place the two layers meet. That
// keeps the simulation headless-testable - which is how the
// verification for this step was actually run.
//
// All geometry is derived from the TABLE constants exported by
// PoolTable.js. No dimension is redefined here.

/**
 * Fillet radius on the mitred jaw edges, in world units.
 *
 * Deliberately local to the physics world rather than promoted to
 * PhysicsConstants: it is not a property of the table or of the
 * balls, it is a numerical conditioning parameter for one
 * collider shape. Nothing outside this file has any use for it,
 * and CP18 is an experiment - a named physics constant would
 * imply more settledness than the measurement currently supports.
 *
 * 0.01 is where CP17's diagnostic run measured the rail-hugger
 * spread falling to about 3.81 deg over 6-30 u/s. It is also
 * comfortably under CUSHION_BEVEL (0.012), the overhang the
 * rendered cushion already carries, so the fillet is smaller than
 * a difference the renderer is already tolerating.
 */
const JAW_EDGE_RADIUS = 0.01;

/**
 * The length Rapier should treat as "one unit" of scale, 0.216 -
 * the ball diameter, and the smallest length this simulation
 * cares about.
 *
 * Rapier's tolerances are expressed as normalized fractions of
 * this: prediction distance, allowed linear error and contact
 * skin are all multiplied by it. The default of 1 tells the
 * engine the typical object is 1 unit across, which here would be
 * a 4.6-ball-wide object, so every tolerance is scaled for a
 * world roughly five times coarser than the real one.
 *
 * Only the unit changes. The normalized parameters keep their
 * engine defaults.
 */
const ENGINE_LENGTH_UNIT = BALL_RADIUS * 2;

/**
 * How Rapier should combine the cushion's restitution with the
 * ball's.
 *
 * ---- WHY THIS IS NOT THE DEFAULT ----
 *
 * Rapier's default is Average, and nothing here ever overrode it,
 * so a ball-to-cushion contact was resolving at
 *
 *     (BALL_RESTITUTION + CUSHION_RESTITUTION) / 2
 *     = (0.94 + 0.72) / 2 = 0.83
 *
 * not the 0.72 the constant states. Measured directly: a ball
 * driven straight into the long rail returned exactly 0.8300 of
 * its normal speed at 4, 6, 12, 20, 28 and 42 u/s. Rails were
 * about 15% livelier than configured, and it compounded - a
 * 20 u/s ball still carried 11.4 u/s after three rails, where
 * 0.72 gives 7.5.
 *
 * Restitution is a property of the CUSHION, not an average of the
 * cushion and whatever happens to strike it. Under Average the
 * two are coupled for no physical reason: changing
 * BALL_RESTITUTION would silently move rail behaviour, and
 * reaching an effective 0.72 would need the constant set to 0.50,
 * a number that means nothing on its own and that would need
 * re-deriving every time the ball changed.
 *
 * Min gives the cushion its own coefficient - min(0.94, 0.72) is
 * 0.72 - so the constant means what it says. Ball-to-ball is
 * untouched: min(0.94, 0.94) is still 0.94, and the balls keep
 * the engine default rule anyway.
 *
 * Only the RULE changes here. No restitution or friction value is
 * retuned, and friction keeps the default Average.
 */
// Step455C (Claude claim, iPhone WebKit load order): read the
// enum LAZILY, never at module import. On WebKit the binary
// Rapier namespace can still be settling when this module is
// evaluated (WASM instantiation is async there), so a top-level
// RAPIER.CoefficientCombineRule.Min could read undefined.Min
// and kill the whole engine chunk before initRapier() runs.
// By the time cushions are built, create() has awaited
// initRapier(). Fallback 1 is Min's documented value in both
// pinned packages, so physics is identical either way.
function cushionRestitutionRule() {
    const rule = RAPIER.CoefficientCombineRule;
    return rule && rule.Min !== undefined ? rule.Min : 1;
}

export default class PhysicsWorld3D {

    constructor() {

        this.world = null;
        this.initialized = false;

        // Accumulator for the fixed-timestep loop.
        this._accumulator = 0;

        // Vetoes the solver's push off a cushion corner that a
        // ball only slides past. See CushionCornerFilter.js.
        this.cornerFilter = null;

        this.colliders = {
            floor: null,
            // Everything a ball can rebound off. ContactTracker
            // builds its rail set from this, so a jaw hit counts
            // as a rail contact exactly as a cushion hit does -
            // which is what GameRules' no-rail-after-contact foul
            // requires. Segments and jaws are also listed
            // separately below for geometry inspection; the same
            // collider objects appear in both.
            cushions: [],
            cushionSegments: [],
            jaws: [],
            pockets: []
        };

    }

    /**
     * Rapier's WASM module must be initialised before any of its
     * classes can be constructed, and that is asynchronous - so
     * this cannot happen in the constructor. initRapier() is
     * the Wave 10 shim: compat (server/tests) awaits its init,
     * the binary client package is ready at import. See
     * ./rapier.js.
     */
    static async create() {

        await initRapier();

        const instance = new PhysicsWorld3D();

        instance._build();

        return instance;

    }

    _build() {

        this.world = new RAPIER.World(GRAVITY);

        this.world.timestep = FIXED_TIMESTEP;

        // See ENGINE_LENGTH_UNIT. Set before any collider is
        // created so the whole world is built under one scale.
        this.world.integrationParameters.lengthUnit =
            ENGINE_LENGTH_UNIT;

        this._createFloor();
        this._createCushions();
        this._createPockets();

        // Built last, from what now exists: every body so far is
        // the table (balls are added later, by PoolBall), and the
        // filter reads each cushion's outline from its collider.
        this.cornerFilter = new CushionCornerFilter(this.world, {
            ballRadius: BALL_RADIUS,
            timestep: FIXED_TIMESTEP
        });

        this.world.bodies.forEach(
            (body) => this.cornerFilter.addFixedBody(body)
        );

        for (const cushion of this.colliders.cushions) {
            this.cornerFilter.addCushion(cushion);
        }

        this.initialized = true;

    }

    // --------------------------------------------------------
    // Cloth / floor
    // --------------------------------------------------------
    //
    // A thick slab whose TOP face sits at exactly y = 0, matching
    // the visual cloth. Thickness is generous so a fast ball
    // cannot pass through it.
    //
    // ---- WHY THIS IS A SENSOR ----
    //
    // Balls deliberately have Y translation locked
    // (PoolBall._createBody: enabledTranslations(true, false,
    // true)) so play stays in the cloth plane, and gravity is
    // zero. The cloth contact normal is therefore exactly
    // (0, 1, 0) - the one axis the ball cannot move along.
    //
    // Solving that contact means inverting an effective mass of
    // zero: J M^-1 J^T along a locked axis is 0, so the impulse
    // diverges. Measured cloth impulses of 1e10 to 2.5e11 against
    // 0.03-8.5 for a real ball-to-ball hit. The garbage impulse
    // cannot move the ball vertically, so it lands in ROTATION -
    // up to 60,581 rad/s - which RollingModel masks while the
    // ball is quick but only decays ~5% per frame once it is
    // slow. It survives, then converts back into translation: a
    // ball that had already stopped launched again at 2.5 m/s.
    //
    // As a sensor the cloth is still present and still detected,
    // but it is never solved, so the degenerate constraint cannot
    // be formed. Nothing is lost: with Y locked and no gravity
    // there is no vertical support to provide. Verified across
    // soft/medium/hard/break/cushion shots - cloth impulse 0,
    // zero post-rest relaunches, ball-to-ball and cushion
    // impulses identical to the digit, pocketing identical,
    // Y drift at machine precision, results still deterministic.
    //
    // If vertical motion is ever added, gravity and the Y lock
    // change together (see PhysicsConstants GRAVITY) and this
    // goes back to a solid collider.

    _createFloor() {

        const halfThickness = 0.5;

        const body = this.world.createRigidBody(
            RAPIER.RigidBodyDesc.fixed()
                .setTranslation(0, -halfThickness, 0)
        );

        const desc = RAPIER.ColliderDesc.cuboid(
            TABLE.PLAY_WIDTH / 2,
            halfThickness,
            TABLE.PLAY_LENGTH / 2
        )
            .setRestitution(CLOTH_RESTITUTION)
            .setFriction(CLOTH_FRICTION)
            .setSensor(true);

        this.colliders.floor =
            this.world.createCollider(desc, body);

    }

    // --------------------------------------------------------
    // Cushions
    // --------------------------------------------------------
    //
    // SIX static cuboids - four along the long rails, one along
    // each short rail - with real gaps at the six pocket mouths.
    // Inner faces sit exactly on the playing-area edge.
    //
    // ---- WAS FOUR UNBROKEN WALLS ----
    //
    // The playing area used to be a sealed rectangle: the long
    // walls ran the entire z = -4.8 .. 4.8 and the short walls
    // the full outer width, straight through all six mouths. The
    // rendered table has always shown openings, so the table you
    // could see and the table you played on disagreed.
    //
    // That was not cosmetic. A wall stops every ball at exactly
    // one ball-radius from the face, so a ball merely rolling
    // along a long rail sat at dx = 0.108 from the side-pocket
    // point - inside the sensor's 0.22047 reach - and was
    // swallowed. Measured: captured at every gap from 0.00 to
    // 0.09 off the rail, over a 101.7mm window, at every speed.
    //
    // It could not be fixed by resizing the sensor. A deliberate
    // pot and a rail-hugger END UP IN THE SAME PLACE, both held
    // at dx = 0.108 by the wall; only their velocity differed.
    // Rejecting one needed a reach below 0.108, potting the other
    // needed 0.108 or more. The wall was the fault, not the
    // sensor.
    //
    // Segments come from cushionSegments(), the same function the
    // renderer's _railSegments() now returns, so the mouths the
    // player sees are the mouths the ball can enter.
    //
    // The segments themselves end square; the mitred facing at
    // each end (45 degrees at a corner, 76 at a side pocket) is a
    // separate rotated cuboid, added by _createJaws() below.
    //
    // A square end puts a corner on the very line a ball rolls
    // along when it hugs the rail, and Rapier's contact prediction
    // misreads a ball sliding past a corner as a ball hitting it.
    // CushionCornerFilter, installed in _build(), is what stops
    // that pushing rail-huggers off the rail at the side pockets.

    _createCushions() {

        const halfHeight = TABLE.RAIL_HEIGHT / 2;

        for (const segment of cushionSegments()) {

            const body = this.world.createRigidBody(
                RAPIER.RigidBodyDesc.fixed()
                    .setTranslation(
                        segment.x,
                        halfHeight,
                        segment.z
                    )
            );

            // sizeX/sizeZ are FULL extents; Rapier wants halves.
            const desc = RAPIER.ColliderDesc.cuboid(
                segment.sizeX / 2,
                halfHeight,
                segment.sizeZ / 2
            )
                .setRestitution(CUSHION_RESTITUTION)
                .setRestitutionCombineRule(cushionRestitutionRule())
                .setFriction(CUSHION_FRICTION);

            const collider = this.world.createCollider(desc, body);

            this.colliders.cushions.push(collider);
            this.colliders.cushionSegments.push(collider);

        }

        this._createJaws();

    }

    // --------------------------------------------------------
    // Pocket jaws
    // --------------------------------------------------------
    //
    // Twelve rotated cuboids, one per mitred cushion end, giving
    // the facing the renderer draws an actual surface to bounce
    // off - at the 45 degree corner mitre, or the side pockets'
    // regulation 76 (SIDE_FACING_MITRE).
    //
    // ---- WHY ----
    //
    // The segments above stop square. A square edge is a corner,
    // not a plane, and a ball that clips it penetrates by an
    // amount that depends on how fast it arrives, so the solver
    // ejects it along a different normal each time. Measured on
    // the one trajectory that reaches a jaw - a ball travelling in
    // contact with the rail, crossing a side mouth and meeting the
    // far jaw on re-entry:
    //
    //     6 u/s -> 21.64 deg    12 u/s -> 37.69 deg
    //    20 u/s -> 63.02 deg
    //
    // Speed-dependent reflection off a static surface is not
    // something a cushion can do. A planar face removes it,
    // because the contact normal is then a property of the
    // geometry rather than of the penetration depth.
    //
    // ---- SHAPE CHOICE ----
    //
    // Cuboids, not a trimesh. The facing is planar and convex, so
    // a box reproduces it exactly; a trimesh would buy nothing and
    // cost the two things this simulation cannot spend - Rapier's
    // trimesh has no inside, so a 42 u/s ball can pass through it,
    // and it is the slowest pair in the narrow phase.
    //
    // Every number comes from PoolTable.cushionFacings(), the same
    // definition the renderer builds its meshes from. Nothing here
    // restates a coordinate or an angle.

    _createJaws() {

        const halfHeight = TABLE.RAIL_HEIGHT / 2;

        // Back the jaw into the rail by the rail's own width, so
        // it always overlaps the straight segment it continues -
        // no seam for a ball to catch on - and matches the depth
        // the segments already use.
        const depth = TABLE.RAIL_WIDTH;

        for (const facing of cushionFacings()) {

            // The contact plane: through the nose edge, normal
            // facing into the mouth - noseDir turned a quarter
            // toward the cloth. `toward` and `outward` are unit and
            // perpendicular, so this is unit too. At the corners'
            // 45-degree mitre it is (toward - outward)/sqrt(2), as
            // it always was; a side jaw (2026-12-07) is cut at its
            // own angle, facing.mitre.
            const mitre = Number.isFinite(facing.mitre)
                ? facing.mitre
                : Math.PI / 4;

            const normal = {
                x: facing.toward.x * Math.sin(mitre) -
                    facing.outward.x * Math.cos(mitre),
                z: facing.toward.z * Math.sin(mitre) -
                    facing.outward.z * Math.cos(mitre)
            };

            // Local +z along the nose edge, which puts local +x on
            // -normal automatically: for a yaw of `a`, local +z is
            // (sin a, cos a) and local +x is (cos a, -sin a), and
            // those two are exactly noseDir and -normal here.
            const yaw = Math.atan2(
                facing.noseDir.x,
                facing.noseDir.z
            );

            // Centre: half a length along the edge, half a depth
            // back from the plane.
            const x =
                facing.anchor.x +
                facing.noseDir.x * facing.length / 2 -
                normal.x * depth / 2;

            const z =
                facing.anchor.z +
                facing.noseDir.z * facing.length / 2 -
                normal.z * depth / 2;

            const body = this.world.createRigidBody(
                RAPIER.RigidBodyDesc.fixed()
                    .setTranslation(x, halfHeight, z)
                    .setRotation({
                        x: 0,
                        y: Math.sin(yaw / 2),
                        z: 0,
                        w: Math.cos(yaw / 2)
                    })
            );

            // ---- WHY THIS IS ROUNDED (CP18, EXPERIMENTAL) ----
            //
            // A plain cuboid put a mathematically sharp convex
            // edge where the 45 degree face meets the rail plane,
            // and a ball running along the rail can only ever
            // reach THAT EDGE - the face itself recedes away from
            // it. CP17 measured what that does:
            //
            //   - contact point sits at the box's local corner
            //     (-hx, ., -hz), never on the face
            //   - contactDist POSITIVE everywhere, 0.00012 to
            //     0.01742: the ball never penetrates, so this is
            //     not a solver or ejection problem
            //   - exactly ONE impulse-bearing contact throughout
            //   - refining the timestep 16x (1/120 to 1/1920)
            //     converged the contact POSITION 8x but left the
            //     outcome spread at 25-30 deg
            //   - a fine spatial sweep at fixed speed and timestep
            //     was smooth over gap 0-0.0040 and then jumped
            //     DISCONTINUOUSLY at 0.0042: normal -153 -> -170,
            //     contact point +0.037u, turn halved
            //
            // The normal at a convex edge is the direction from
            // the edge to the ball centre, so near tangency it
            // rotates enormously for a tiny change in position -
            // up to 43 deg WITHIN a single 2-substep contact. That
            // is an ill-conditioned contact, and no amount of time
            // resolution fixes an ill-conditioned spatial
            // derivative.
            //
            // Rounding bounds it: the fillet's normal varies
            // smoothly and its rate is limited by the radius. It
            // is also closer to the rendered cushion, whose nose
            // profile is drawn with quadratic curves rather than a
            // corner.
            //
            // The FACE PLANES DO NOT MOVE. A roundCuboid is the
            // inner box swept by a ball of borderRadius, so
            // half-extents are reduced by exactly that radius and
            // the outer surface lands back on depth/2, halfHeight
            // and length/2 - the same planes the sharp box had.
            // Only the edges change.
            //
            // Still a convex primitive, so none of the trimesh
            // objections apply: no inside/outside ambiguity and no
            // tunnelling at 42 u/s.
            const collider = this.world.createCollider(
                RAPIER.ColliderDesc.roundCuboid(
                    depth / 2 - JAW_EDGE_RADIUS,
                    halfHeight - JAW_EDGE_RADIUS,
                    facing.length / 2 - JAW_EDGE_RADIUS,
                    JAW_EDGE_RADIUS
                )
                    .setRestitution(CUSHION_RESTITUTION)
                    .setRestitutionCombineRule(
                        cushionRestitutionRule()
                    )
                    .setFriction(CUSHION_FRICTION),
                body
            );

            this.colliders.cushions.push(collider);
            this.colliders.jaws.push({
                collider,
                facing,
                normal,
                yaw,
                depth,
                borderRadius: JAW_EDGE_RADIUS
            });

        }

    }

    // --------------------------------------------------------
    // Pockets
    // --------------------------------------------------------
    //
    // Sensors, not solid colliders: they detect overlap and
    // report it without deflecting the ball. Pocketing logic
    // reads these later; this step only creates them.

    _createPockets() {

        // How far a sensor reaches back into the pocket. Any ball
        // that crosses the jaws is caught on the substep it
        // crosses, so this only has to outlast the fastest
        // possible crossing: 42 u/s covers 0.0875u per 1/480
        // substep, and POCKET_DEPTH is four times that. Reusing
        // the existing table constant rather than inventing a
        // number.
        const depth = TABLE.POCKET_DEPTH;

        // ---- THE INDEX IS THE POCKET'S IDENTITY ----
        //
        // pocketMouths() is pocketPositions().map(...), so this
        // loop runs in the canonical order and `index` IS the
        // index into pocketPositions(). Capturing it here rather
        // than matching coordinates later means there is exactly
        // one definition of "which pocket", shared by the sensors,
        // the renderer and both processes.
        //
        // Nothing about the geometry, the ordering or the collider
        // setup changes; one field is recorded alongside them.
        for (const [index, mouth] of pocketMouths().entries()) {

            // ---- WHERE THE INNER FACE GOES ----
            //
            // A ball is pocketed when its CENTRE crosses the jaw
            // line - that is what "in the pocket" means on a real
            // table. Rapier reports overlap when the ball's
            // SURFACE touches the box, so the face is pushed one
            // ball-radius beyond the jaws and the two definitions
            // coincide exactly.
            //
            // Derived from the mouth geometry and BALL_RADIUS,
            // not tuned: the previous sphere sat centred ON the
            // cushion face at y = 0, which gave an effective
            // horizontal reach of 0.22047 - two ball radii INTO
            // the playing area, and dependent on the ball's ride
            // height through a chord it was never meant to have.
            const faceOffset =
                mouth.jawOffset + BALL_RADIUS;

            const centreOffset = faceOffset + depth / 2;

            const x =
                mouth.x + mouth.normal.x * centreOffset;

            const z =
                mouth.z + mouth.normal.z * centreOffset;

            // Local +x points along the outward normal, local z
            // runs along the jaw line. A rotation about Y by
            // `angle` sends (1,0,0) to (cos, 0, -sin).
            const angle = Math.atan2(
                -mouth.normal.z,
                mouth.normal.x
            );

            const body = this.world.createRigidBody(
                RAPIER.RigidBodyDesc.fixed()
                    .setTranslation(x, BALL_RADIUS, z)
                    .setRotation({
                        x: 0,
                        y: Math.sin(angle / 2),
                        z: 0,
                        w: Math.cos(angle / 2)
                    })
            );

            // Half-height is BALL_RADIUS so the box spans exactly
            // the band a ball occupies, y = 0 .. 2R.
            const desc = RAPIER.ColliderDesc
                .cuboid(
                    depth / 2,
                    BALL_RADIUS,
                    mouth.halfWidth
                )
                .setSensor(true);

            const collider =
                this.world.createCollider(desc, body);

            // x/z stay the POCKET POINT, not the sensor centre:
            // PocketController animates the drop toward them and
            // the ball must appear to fall into the visible hole.
            this.colliders.pockets.push({
                collider,
                index,
                x: mouth.x,
                z: mouth.z
            });

        }

    }

    // --------------------------------------------------------
    // Stepping
    // --------------------------------------------------------

    /**
     * Advances the simulation by real elapsed time using a fixed
     * internal timestep, so behaviour does not change with frame
     * rate. Returns how many steps ran.
     *
     * ---- onSubstep ----
     *
     * Anything that must observe the simulation at simulation
     * resolution - as opposed to render resolution - runs here.
     * Pocket detection is the case this exists for: a capture
     * region is about 0.44u across, and at 26 u/s a ball covers
     * more than that in one 60Hz frame, so a once-per-frame
     * overlap query silently missed balls that had physically
     * entered a pocket. Measured before this hook existed: a
     * dead-centre perpendicular shot was detected in only 6 of 12
     * sub-frame phases at 40 u/s, and one break in six lost two
     * potted balls outright.
     *
     * Contract, in order:
     *   - called ONLY after a substep that actually executed, so
     *     a frame that advances no simulation time fires nothing
     *   - called exactly once per such substep
     *   - called BETWEEN world.step() calls, never during one, so
     *     a listener may safely remove a rigid body
     *
     * Deliberately a plain callback rather than a listener list or
     * a reference to any gameplay class: the physics world stays
     * ignorant of what is watching it, and callers that want
     * nothing pass nothing.
     *
     * @param {number} deltaSeconds
     * @param {(step: number) => void} [onSubstep]
     */
    step(deltaSeconds, onSubstep = null) {

        if (!this.initialized) {
            return 0;
        }

        // Ignore absurd deltas (tab was backgrounded).
        const delta = Math.min(deltaSeconds, 0.25);

        this._accumulator += delta;

        let steps = 0;

        while (
            this._accumulator >= FIXED_TIMESTEP &&
            steps < MAX_STEPS_PER_FRAME
        ) {

            // world.step(), with the corner filter's hook in
            // place - the only difference from a bare step.
            this.cornerFilter.step();

            this._accumulator -= FIXED_TIMESTEP;

            steps += 1;

            if (onSubstep) {
                onSubstep(steps);
            }

        }

        // Dropped the backlog rather than stepping forever.
        if (steps >= MAX_STEPS_PER_FRAME) {
            this._accumulator = 0;
        }

        return steps;

    }

    /**
     * Seconds handed to step() that have not been simulated yet -
     * always less than one FIXED_TIMESTEP between frames.
     *
     * Read-only, and read only by presentation: GameplayScene's
     * render interpolation draws each ball this far between its
     * last two substeps, so that what is drawn moves with the
     * screen rather than with the substep count. Nothing in the
     * simulation reads it, and reading it changes nothing.
     */
    get pendingTime() {
        return this._accumulator;
    }

    // --------------------------------------------------------
    // Cleanup
    // --------------------------------------------------------

    dispose() {

        if (this.cornerFilter) {
            this.cornerFilter.dispose();
            this.cornerFilter = null;
        }

        if (this.world) {
            this.world.free();
            this.world = null;
        }

        this.colliders.floor = null;
        this.colliders.cushions.length = 0;
        this.colliders.cushionSegments.length = 0;
        this.colliders.jaws.length = 0;
        this.colliders.pockets.length = 0;

        this.initialized = false;

    }

}

export { RAPIER };
