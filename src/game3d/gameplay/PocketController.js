import * as THREE from "three";

import { TABLE, visualPocketCircles, pocketMouths } from "../table/PoolTable.js";

// ============================================================
// POCKET CONTROLLER
// ============================================================
//
// Detects balls entering the six pocket sensors and plays the
// drop animation (see DROP below for how a ball goes in).
//
// Detection uses Rapier's own sensor intersection query rather
// than a hand-rolled distance check, so what counts as pocketed
// is decided by the same collider geometry the physics uses.
//
// Physics and animation are kept strictly apart:
//
//   object ball -> rigid body removed from the world, then the
//                  MESH is animated independently. The body is
//                  never touched again (its WASM memory is
//                  freed, and reading it would be a use-after-
//                  free).
//
//   cue ball    -> body kept alive but parked far outside the
//                  cushions, where nothing can collide with it,
//                  and respotted when the shot completes. This
//                  avoids destroying and rebuilding the body,
//                  which would lose its collider settings.
//
// Balls being animated must not be synced from physics. The
// scene asks isAnimating(ball) before calling sync().

const PARK_POSITION = Object.freeze({ x: 1000, z: 1000 });

// ---- HOW A BALL GOES IN (reworked 2026-12-07) ----
//
// The drop used to slide every caught ball onto its sensor's point
// at one fixed pace and sink it there. Measured frame by frame on
// the real client, that had three faults a player could see:
//
//   - a fast ball braked hard the instant the sensor took it (one
//     at 6.8 u/s went from 0.11 to 0.036 units a frame) and a slow
//     one was yanked forward (1.1 u/s became 2.5);
//   - a corner ball sank on its sensor point, which is on the INNER
//     edge of the hole the table draws, so it went down half on the
//     rim;
//   - seen from the overhead camera a sinking ball does not change
//     until its middle passes the black opening, so it sat full size
//     for about 100ms and then vanished in two frames.
//
// Now the ball keeps rolling: it starts where it was last drawn,
// at the speed and on the line it was rolling, and follows one
// smooth curve to a resting spot inside the drawn hole - near the
// lip for a slow ball, toward the back for a fast one, and turned
// in by the pocket's wall when its line would miss. It rolls over
// the lip on the way (its centre keeps one radius from the edge,
// so it never cuts into the cloth), and once the whole ball is
// inside the opening it sinks into the black over about a
// seventh of a second, shrinking smoothly, while still rolling.
//
// Display only. The body, the collider, the potted set, which
// pocket caught it and DURATION - which decides when the shot
// ends, on the server too - are exactly as before.
const DROP = Object.freeze({
    // Total animation, seconds. Not a free display choice: a shot
    // is not over until every drop has finished
    // (hasPendingAnimation), on the server as well, so this is
    // part of when a shot ends. Unchanged by the rework.
    DURATION: 0.30,

    // The roll into the hole takes between these, seconds -
    // whatever lets the ball enter at the speed it was rolling.
    //
    // ROLL_MAX was 0.24 until the balls grew to x1.32825
    // (2026-12-07). A bigger ball in the same hole is wholly inside
    // it later in its roll, and DURATION does not stretch, so the
    // slowest case (a ball running down the rail into a corner)
    // was left 0.09 s to sink and vanished in 3 frames: the pop
    // PocketDropTest D2 exists to catch. 0.22 gives it 0.11 s back.
    // ROLL_MIN was 0.09 until Batch F (22 Dec) made the side
    // hole round and moved its centre toward the cushion line:
    // the roll into a side pocket is shorter now, and at 12 u/s
    // the 0.09 floor braked the first drop frame to 0.65x of
    // rolling pace (PocketDropTest B1). 0.07 lets the curve
    // leave at the ball's own speed again; DURATION, the sink
    // band and every physics number are unchanged.
    ROLL_MIN: 0.07,
    ROLL_MAX: 0.22,

    // Where the ball stops along its line through the room a
    // whole ball has inside the hole, from the near side (0) to
    // the back of the pocket (1): CARRY_SLOW for a ball that just
    // tips in, CARRY_FAST at CARRY_SPEED (u/s) and above.
    CARRY_SLOW: 0.35,
    CARRY_FAST: 0.8,
    CARRY_SPEED: 6,

    // The sink into the black, seconds, from the moment the whole
    // ball is inside the opening - shortened when the drop is
    // nearly over, so that the ball is gone by GONE_BY of
    // DURATION.
    SINK_MIN: 0.06,
    SINK_MAX: 0.14,
    GONE_BY: 0.94
});

// PoolTable draws each pocket's black opening (the PocketHole
// disc) this far below the cloth. A ball whose top is below it is
// hidden by it from any camera above the table.
const HOLE_DEPTH = 0.012;

// ---- NO ROLL ROUND THE POCKET (2026-12-07, later that day) ----
//
// For a few hours a potted ball stayed in sight after its drop: it
// sank only half way, rolled round the inside of the pocket for
// 1.7 s and then sank away slowly (LINGER), because a player said
// pots went too quickly. The owner watched it and said it looked
// like a ball falling slowly into a black hole. The opening is a
// flat black disc with no depth to it, so a ball floating in it and
// then shrinking away reads as being swallowed, not as dropping.
// So that is gone, on every table: the ball rolls over the lip and
// is out of sight by GONE_BY of DURATION, as before. What a real
// table gives you after the drop - the ball running away under the
// table - is heard, not shown (SoundEngine's roll-away).

// Where each pocket's hole is DRAWN, in the same order as the
// sensors' `pocket.index` - both come from pocketPositions().
const HOLES = visualPocketCircles();

// The pocket mouths, in the same order: outward normal and
// half-width per pocket, for the rattle gate below.
const MOUTHS = pocketMouths();

// ============================================================
// POCKET RATTLE (WS6, 2026-12-12)
// ============================================================
//
// A ball that arrives at a pocket fast AND off-centre - on the
// jaw, not down the middle - can rattle out on a real table:
// it clips the jaw, loses pace, and comes back onto the cloth
// instead of dropping. Until now the sensor swallowed every
// ball that overlapped it, at any speed and any angle, so a
// hard shot at the jaw was a guaranteed pot.
//
// The gate is deliberately narrow, so ordinary pots never
// change: dead-centre at any speed drops, and a slow ball
// drops even off-centre (a slow ball has no pace to climb back
// out with). Only a fast ball arriving near the jaw rattles.
// The numbers are the gate, not a simulation of the jaw: the
// reflection below is a single bounce off the mouth plane,
// damped as a jaw would damp it.
//
//     RATTLE_MIN_SPEED      8 u/s - a firm pot, not a roll-in
//     RATTLE_LATERAL_FRACTION  0.62 of the mouth half-width -
//         on the jaw side of the opening, not down the middle
//     RATTLE_REBOUND        0.55 - the jaw keeps 45% of the pace
//     RATTLE_COOLDOWN_SUBSTEPS  48 substeps (100ms at 480Hz) -
//         the ball is still inside the sensor while it leaves,
//         and must not be re-caught on the way out
export const RATTLE_MIN_SPEED = 8;
export const RATTLE_LATERAL_FRACTION = 0.62;
export const RATTLE_REBOUND = 0.55;
export const RATTLE_COOLDOWN_SUBSTEPS = 48;

/**
 * Pure rattle decision: does a ball arriving at this speed,
 * this far off the pocket's centre line, rattle out?
 *
 * @param {object} args
 * @param {number} args.speed - u/s
 * @param {number} args.lateralOffset - distance from the centre
 *   line, same units as halfWidth
 * @param {number} args.halfWidth - mouth half-width
 * @returns {boolean}
 */
export function shouldRattleOut({ speed, lateralOffset, halfWidth }) {

    if (!Number.isFinite(speed) || !Number.isFinite(lateralOffset) ||
        !Number.isFinite(halfWidth) || halfWidth <= 0) {
        return false;
    }

    return speed > RATTLE_MIN_SPEED &&
        lateralOffset > RATTLE_LATERAL_FRACTION * halfWidth;

}

// The drop starts from the mesh, which is where the player last
// saw the ball. If the mesh is further than this from where the
// sensor caught the body, it was never drawn there (a test, a
// teleport), and the drop starts from the catch instead.
const ANCHOR_REACH = 0.6;

// Clearance kept between the resting spot and the hole's edge.
const SETTLE_MARGIN = 0.004;

// Points sampled along the roll to find when the ball is inside.
const SETTLE_SAMPLES = 48;

// A cubic curve bows out from its chord by at most 4/27 of its
// sideways tangent.
const BOW = 4 / 27;

const _axis = new THREE.Vector3();
const _spin = new THREE.Quaternion();

function clamp(value, low, high) {
    return Math.min(high, Math.max(low, value));
}

/**
 * The drawn hole a drop goes into. A record from before drops
 * carried their pocket's index gets the hole nearest its pocket
 * point.
 */
function holeFor(record) {

    if (Number.isInteger(record.index) && HOLES[record.index]) {
        return HOLES[record.index];
    }

    const x = Number.isFinite(record.toX) ? record.toX : record.fromX;
    const z = Number.isFinite(record.toZ) ? record.toZ : record.fromZ;

    let best = HOLES[0];
    let bestDistance = Infinity;

    for (const hole of HOLES) {

        const distance = (hole.x - x) ** 2 + (hole.z - z) ** 2;

        if (distance < bestDistance) {
            best = hole;
            bestDistance = distance;
        }

    }

    return best;

}

/**
 * How far inside the drawn hole's edge the point (x, z) is,
 * measured along the line from the hole's centre: negative
 * outside the hole, and at least one ball radius once a whole
 * ball centred there fits through the opening. A side pocket's
 * hole is an ellipse, so its edge distance depends on direction.
 */
function edgeClearance(hole, x, z) {

    const dx = x - hole.x;
    const dz = z - hole.z;
    const rho = Math.sqrt(dx * dx + dz * dz);

    if (rho < 1e-9) {
        return Math.min(hole.rx, hole.rz);
    }

    const a = dx / rho / hole.rx;
    const b = dz / rho / hole.rz;

    return 1 / Math.sqrt(a * a + b * b) - rho;

}

/**
 * The roll's curve: a cubic from `a` leaving with tangent `m` to
 * `e` arriving at rest, at s in [0, 1]. One axis at a time.
 */
function curve(a, m, e, s) {

    const s2 = s * s;
    const s3 = s2 * s;

    return a * (2 * s3 - 3 * s2 + 1) +
        m * (s3 - 2 * s2 + s) +
        e * (3 * s2 - 2 * s3);

}

/**
 * Works out one drop, once, before its first frame: where it
 * starts, where it stops, how it leaves the start and when the
 * whole ball is inside the opening.
 */
function planDrop(record, ball) {

    const r = ball.radius;
    const hole = holeFor(record);

    // ---- FROM WHERE THE PLAYER LAST SAW IT ----
    //
    // The sensor fires mid-frame, a few substeps after the mesh
    // was last drawn. Starting from the mesh, at the ball's own
    // velocity, puts it on the next frame exactly where rolling on
    // would have - there is no frame in which it jumps or stalls.
    let ax = record.fromX;
    let az = record.fromZ;

    const position = ball.mesh && ball.mesh.position;

    if (position) {

        const dx = position.x - record.fromX;
        const dz = position.z - record.fromZ;

        if (dx * dx + dz * dz <= ANCHOR_REACH * ANCHOR_REACH) {
            ax = position.x;
            az = position.z;
        }

    }

    const vx = Number.isFinite(record.vx) ? record.vx : 0;
    const vz = Number.isFinite(record.vz) ? record.vz : 0;
    const speed = Math.sqrt(vx * vx + vz * vz);

    const toX = hole.x - ax;
    const toZ = hole.z - az;
    const toHole = Math.sqrt(toX * toX + toZ * toZ);

    // Its line of travel. A ball with no speed to speak of heads
    // for the hole's middle.
    let ux = 1;
    let uz = 0;

    if (speed > 1e-6) {
        ux = vx / speed;
        uz = vz / speed;
    } else if (toHole > 1e-9) {
        ux = toX / toHole;
        uz = toZ / toHole;
    }

    // ---- WHERE IT STOPS ----
    //
    // The room a whole ball has inside the opening is the drawn
    // hole less one ball radius all round. The ball stops on its
    // own line where that line crosses the room, further across
    // it the faster it was rolling.
    const roomX = Math.max(1e-3, hole.rx - r - SETTLE_MARGIN);
    const roomZ = Math.max(1e-3, hole.rz - r - SETTLE_MARGIN);

    const carry = DROP.CARRY_SLOW +
        (DROP.CARRY_FAST - DROP.CARRY_SLOW) *
        Math.min(1, speed / DROP.CARRY_SPEED);

    // Solve |(start + line * t - centre) / room| = 1 for t.
    const px = (ax - hole.x) / roomX;
    const pz = (az - hole.z) / roomZ;
    const qx = ux / roomX;
    const qz = uz / roomZ;
    const qa = qx * qx + qz * qz;
    const qb = 2 * (px * qx + pz * qz);
    const qc = px * px + pz * pz - 1;
    const discriminant = qb * qb - 4 * qa * qc;

    let ex = NaN;
    let ez = NaN;

    if (discriminant >= 0 && qa > 0) {

        const root = Math.sqrt(discriminant);
        const exit = (-qb + root) / (2 * qa);

        if (exit > 0) {

            const entry = Math.max(0, (-qb - root) / (2 * qa));
            const t = entry + (exit - entry) * carry;

            ex = ax + ux * t;
            ez = az + uz * t;

        }

    }

    if (!Number.isFinite(ex) || !Number.isFinite(ez)) {

        // Its line misses the room - a ball running down the rail,
        // or one a jaw has turned - so the pocket's wall turns it
        // in: it stops where its line would have taken it, brought
        // back inside the room.
        let ox = ax + ux * toHole - hole.x;
        let oz = az + uz * toHole - hole.z;

        const outside = Math.sqrt((ox / roomX) ** 2 + (oz / roomZ) ** 2);

        if (outside > 1) {
            ox /= outside;
            oz /= outside;
        }

        ex = hole.x + ox;
        ez = hole.z + oz;

    }

    // ---- HOW IT LEAVES THE START ----
    //
    // The curve leaves with the ball's own velocity: the roll
    // lasts as long as entering at that speed needs, inside the
    // ROLL band. Three times the distance is the longest a start
    // tangent can be before the curve overruns its end; a ball
    // too fast for even ROLL_MIN enters as fast as that allows.
    // Rolling back out is not on the menu - the sensor took it -
    // and a sideways start is capped so the curve bows out by no
    // more than half a ball.
    const dx = ex - ax;
    const dz = ez - az;
    const distance = Math.sqrt(dx * dx + dz * dz);

    let roll = DROP.ROLL_MAX;
    let mx = 0;
    let mz = 0;

    if (distance > 1e-6) {

        const nx = dx / distance;
        const nz = dz / distance;

        const ahead = vx * nx + vz * nz;
        const forward = Math.max(0, ahead);

        const crossX = vx - ahead * nx;
        const crossZ = vz - ahead * nz;

        roll = forward > 1e-6
            ? clamp(3 * distance / forward, DROP.ROLL_MIN, DROP.ROLL_MAX)
            : DROP.ROLL_MAX;

        const along = Math.min(forward * roll, 3 * distance);

        const cross = Math.sqrt(crossX * crossX + crossZ * crossZ) * roll;
        const crossCap = 0.5 * r / BOW;
        const crossScale = cross > crossCap ? crossCap / cross : 1;

        mx = nx * along + crossX * roll * crossScale;
        mz = nz * along + crossZ * roll * crossScale;

    }

    // ---- WHEN IT CAN SINK ----
    //
    // From the last moment any part of the ball is still over the
    // cloth. Until then the lip holds it up.
    let settleAt = 0;

    for (let i = 0; i <= SETTLE_SAMPLES; i += 1) {

        const s = i / SETTLE_SAMPLES;
        const x = curve(ax, mx, ex, s);
        const z = curve(az, mz, ez, s);

        if (edgeClearance(hole, x, z) < r) {
            settleAt = Math.min(1, (i + 1) / SETTLE_SAMPLES) * roll;
        }

    }

    const sink = clamp(
        DROP.GONE_BY * DROP.DURATION - settleAt,
        DROP.SINK_MIN,
        DROP.SINK_MAX
    );

    return { r, hole, ax, az, ex, ez, mx, mz, roll, settleAt, sink };

}

/**
 * The ball's height at `elapsed` seconds, at (x, z) on its curve.
 *
 * Over the cloth it rests on it. Over the lip it pivots on the
 * hole's edge, its centre one radius from it - the cloth is never
 * cut into. Once wholly inside the opening it sinks until its top
 * passes the black disc, on a quarter sine: from overhead what a
 * player sees is the slice of ball above the disc, and that slice
 * then shrinks as a cosine - smoothly from full size to nothing,
 * with no hold and no pop.
 */
function dropHeight(plan, elapsed, x, z) {

    const r = plan.r;

    if (elapsed < plan.settleAt) {

        const inside = clamp(edgeClearance(plan.hole, x, z), 0, r);

        return Math.sqrt(r * r - inside * inside);

    }

    const u = (elapsed - plan.settleAt) / plan.sink;

    if (u >= 1) {
        // Gone: below the disc, with room to spare.
        return -(r + HOLE_DEPTH) - 0.02;
    }

    return -(r + HOLE_DEPTH) * Math.sin(u * Math.PI / 2);

}

/**
 * Turns the mesh as a ball rolling (dx, dz) across the cloth
 * turns: about the horizontal axis square to its travel, by the
 * distance over the radius.
 */
function rollMesh(mesh, dx, dz, r) {

    const distance = Math.sqrt(dx * dx + dz * dz);

    if (!(distance > 1e-9) || !(r > 0)) {
        return;
    }

    _axis.set(dz / distance, 0, -dx / distance);
    _spin.setFromAxisAngle(_axis, distance / r);

    mesh.quaternion.premultiply(_spin);

}

export default class PocketController {

    /**
     * @param {PhysicsWorld3D} physicsWorld
     * @param {PoolRack} rack
     */
    constructor(physicsWorld, rack) {

        this.physicsWorld = physicsWorld;
        this.rack = rack;

        // collider handle -> PoolBall, so a sensor hit can be
        // resolved back to a ball without a linear search.
        this.ballsByCollider = new Map();

        for (const ball of rack.balls) {

            this.ballsByCollider.set(
                ball.collider.handle,
                ball
            );

        }

        /** Balls fully pocketed and out of play. */
        this.pocketed = new Set();

        /** Balls mid-animation; must not be synced. */
        this.animating = new Map();

        this.cueBallScratched = false;

        /** Object ball numbers potted during the current shot. */
        this.pottedThisShot = [];

        /** Balls that rattled out of a pocket this shot. */
        this.rattledThisShot = [];

        /** ball -> substeps left before it may be captured again
         *  after rattling out (see detect()). */
        this._rattleCooldown = new Map();

        this.onPocket = null;

    }

    isAnimating(ball) {
        return this.animating.has(ball);
    }

    isPocketed(ball) {
        return this.pocketed.has(ball);
    }

    /** Balls still in play, for aim prediction. */
    activeObjectBalls() {

        return this.rack.objectBalls.filter(
            (ball) =>
                !this.pocketed.has(ball) &&
                !this.animating.has(ball)
        );

    }

    // --------------------------------------------------------
    // Detection
    // --------------------------------------------------------

    /**
     * Queries every pocket sensor for overlapping balls.
     */
    detect() {

        const world = this.physicsWorld.world;

        if (!world) {
            return;
        }

        // Balls seen inside a pocket sensor on this call, tracked
        // only while a rattle cooldown is running: a cooling ball
        // that is no longer inside any sensor has left, and is
        // re-armed below. With no cooldown running - almost every
        // substep - this costs nothing.
        const overlapping = this._rattleCooldown.size > 0
            ? new Set()
            : null;

        for (const pocket of this.physicsWorld.colliders.pockets) {

            world.intersectionPairsWith(
                pocket.collider,
                (other) => {

                    const ball =
                        this.ballsByCollider.get(other.handle);

                    if (!ball) {
                        return;
                    }

                    if (overlapping) {
                        overlapping.add(ball);
                    }

                    if (
                        this.pocketed.has(ball) ||
                        this.animating.has(ball)
                    ) {
                        return;
                    }

                    // A ball still leaving after a rattle is inside
                    // the sensor for a few substeps more: the
                    // cooldown is what stops it being re-caught on
                    // the way out. It ticks down once per detect()
                    // call, and detect() runs once per substep.
                    // It is NOT left to tick down on its own: it
                    // only ever ticked while the ball overlapped a
                    // sensor, so a rattled ball kept its remaining
                    // immunity indefinitely - across shots and
                    // games - and its next pocket entry, however
                    // legitimate, was suppressed. Leaving every
                    // sensor re-arms it (below), and beginShot()
                    // and reset() clear it outright.
                    const cooldown =
                        this._rattleCooldown.get(ball) ?? 0;

                    if (cooldown > 0) {
                        this._rattleCooldown.set(ball, cooldown - 1);
                        return;
                    }

                    if (this._rattleOut(ball, pocket)) {
                        return;
                    }

                    this._beginDrop(ball, pocket);

                }
            );

        }

        // Re-arm: a cooling ball observed outside every pocket
        // sensor has finished leaving. Whatever cooldown it had
        // left is spent - its next entry is judged fresh, in
        // this shot or any later one.
        if (overlapping) {

            for (const ball of this._rattleCooldown.keys()) {

                if (!overlapping.has(ball)) {
                    this._rattleCooldown.delete(ball);
                }

            }

        }

    }

    /**
     * Rattle gate: a fast, off-centre arrival bounces off the
     * jaw instead of dropping. Returns true when the ball
     * rattled (and was reflected, not captured).
     *
     * The reflection is about the mouth plane: the component of
     * velocity along the outward normal reverses, damped by
     * RATTLE_REBOUND, so the ball comes back onto the cloth
     * instead of into the hole.
     */
    _rattleOut(ball, pocket) {

        const mouth = MOUTHS[pocket.index];

        if (!mouth) {
            return false;
        }

        const p = ball.getPosition();
        const v = ball.getVelocity();

        const speed = Math.hypot(v.x, v.z);

        // Off the centre line by how much: the component of the
        // ball-to-mouth offset perpendicular to the outward
        // normal.
        const dx = p.x - mouth.x;
        const dz = p.z - mouth.z;

        const along = dx * mouth.normal.x + dz * mouth.normal.z;

        const lateral = Math.hypot(
            dx - along * mouth.normal.x,
            dz - along * mouth.normal.z
        );

        if (!shouldRattleOut({
            speed,
            lateralOffset: lateral,
            halfWidth: mouth.halfWidth
        })) {
            return false;
        }

        // Only a ball travelling INTO the pocket can rattle:
        // one already on its way out (v.n < 0) is leaving, not
        // arriving, and reflecting it would send it back in.
        const into = v.x * mouth.normal.x + v.z * mouth.normal.z;

        if (into <= 0) {
            return false;
        }

        const rx = v.x - 2 * into * mouth.normal.x;
        const rz = v.z - 2 * into * mouth.normal.z;

        ball.setVelocity(
            rx * RATTLE_REBOUND,
            rz * RATTLE_REBOUND,
            0
        );

        this._rattleCooldown.set(
            ball, RATTLE_COOLDOWN_SUBSTEPS);

        this.rattledThisShot.push(ball.number);

        return true;

    }

    _beginDrop(ball, pocket) {

        // Capture position and velocity BEFORE the body is removed
        // (or, for the cue ball, stopped) - after removal the
        // body's memory is gone. The velocity is what lets the
        // drop carry on at the ball's own pace.
        const p = ball.getPosition();
        const v = ball.getVelocity();

        const record = {
            ball,
            elapsed: 0,
            fromX: p.x,
            fromZ: p.z,
            vx: v.x,
            vz: v.z,
            // The sensor's pocket point. The drop no longer aims
            // here - it goes into the hole the table draws - but
            // the field keeps its meaning for anything reading it.
            toX: pocket.x,
            toZ: pocket.z,

            // Worked out on the drop's first frame (planDrop).
            plan: null,

            // Which of the six pockets caught it. The detector is
            // the only place this is known for certain - it is the
            // sensor that fired - so it is carried from here
            // rather than re-derived from coordinates later.
            index: pocket.index,

            isCueBall: ball.isCueBall
        };

        if (ball.isCueBall) {

            this.cueBallScratched = true;

            // Park rather than remove: the cue ball comes back
            // after the shot, and rebuilding its body would mean
            // re-deriving every collider setting.
            ball.stop();

            ball.body.setTranslation(
                {
                    x: PARK_POSITION.x,
                    y: ball.radius,
                    z: PARK_POSITION.z
                },
                true
            );

        } else {

            this.pottedThisShot.push(ball.number);

            // Remove from the simulation entirely.
            this.physicsWorld.world.removeRigidBody(ball.body);

            this.ballsByCollider.delete(ball.collider.handle);

            // Poisoned on purpose: any later access is a bug and
            // should throw loudly rather than read freed WASM
            // memory, which would fail silently or corrupt.
            //
            // ---- THE CONTRACT THIS CREATES ----
            //
            // A potted object ball KEEPS its slot in rack.balls and
            // its mesh; what it loses is its body and collider. So
            // rack.balls is not a list of balls you may query - any
            // code iterating it must skip
            //
            //     pockets.isPocketed(ball) || pockets.isAnimating(ball)
            //
            // BEFORE touching ball.body or ball.collider. Both sets
            // are maintained here: animating.set() happens in this
            // same synchronous call (below), and pocketed.add()
            // replaces it when the drop finishes, so there is no
            // tick in which a body-less ball is in neither.
            //
            // Production settlement follows this contract in
            // TurnController3D._allBallsResting(), and the cloth
            // model does the same in RollingModel.update(). Two
            // unfiltered readers in PoolRack did not, and were
            // removed in CP103 along with the retired test harness
            // that was their only caller.
            //
            // The cue ball is deliberately NOT on this path: a
            // scratch parks it (above) and leaves its body intact,
            // so it stays queryable and is filtered by neither set.
            ball.body = null;
            ball.collider = null;

        }

        this.animating.set(ball, record);

        if (this.onPocket) {

            this.onPocket({
                number: ball.number,
                isCueBall: ball.isCueBall,

                // ---- ADDITIVE ----
                //
                // `pocket` keeps its existing {x, z} shape so no
                // consumer breaks; the canonical index is a new
                // sibling field. This is the authoritative answer
                // to "which pocket did it go in", and it exists
                // only because the sensor that fired knows.
                pocketIndex: pocket.index,

                pocket: { x: pocket.x, z: pocket.z }
            });

        }

    }

    // --------------------------------------------------------
    // Animation
    // --------------------------------------------------------

    /**
     * Advances the drop animation only. Render time, render
     * delta - a drop should take the same 300ms whether the
     * client is running at 30fps or 144fps.
     *
     * ---- WHY THIS NO LONGER CALLS detect() ----
     *
     * It used to open with this.detect(), which tied pocket
     * detection to the render frame rate. Detection is a
     * SIMULATION question and now runs once per physics substep,
     * driven from PhysicsWorld3D.step()'s onSubstep hook - see
     * GameplayScene.step().
     *
     * Renamed from update() rather than quietly emptied: a method
     * called "update" that had silently stopped detecting would
     * be a trap for the next caller. There is exactly one caller
     * and it was changed with this.
     *
     * ---- THE FIRST FRAME PLANS THE DROP ----
     *
     * planDrop() runs here, once per drop, rather than in
     * _beginDrop(): the mesh has not been synced since the frame
     * began, so it is still where the player last saw the ball,
     * which is where the drop has to start. It also means a
     * record built by hand (two recovery tests do) is planned
     * the same way as a real one.
     *
     * @param {number} delta - RENDER seconds
     */
    updateAnimation(delta) {

        for (const [ball, record] of this.animating) {

            if (!record.plan) {
                record.plan = planDrop(record, ball);
            }

            const plan = record.plan;

            record.elapsed += delta;

            const t = Math.min(
                1,
                record.elapsed / DROP.DURATION
            );

            // Along the curve into the hole, then at rest in it.
            const s = Math.min(1, record.elapsed / plan.roll);
            const x = curve(plan.ax, plan.mx, plan.ex, s);
            const z = curve(plan.az, plan.mz, plan.ez, s);

            const y = dropHeight(plan, record.elapsed, x, z);

            const mesh = ball.mesh;

            // Rolling all the way in, so it never reads as a
            // sphere being lowered on a string.
            rollMesh(mesh, x - mesh.position.x, z - mesh.position.z, plan.r);

            mesh.position.set(x, y, z);

            if (t >= 1) {

                ball.mesh.visible = false;

                this.animating.delete(ball);

                if (!record.isCueBall) {
                    this.pocketed.add(ball);
                }

            }

        }

    }

    /**
     * Abandons an in-flight drop for a ball that is NOT going into
     * a pocket after all.
     *
     * ---- WHY THIS EXISTS (CP35 A3) ----
     *
     * A drop is per-frame state with no timer and no callback, so
     * "cancel" really is just forgetting the record - but forgetting
     * it is not optional. Left in place, updateAnimation() runs the
     * animation to completion and then does two things to a ball the
     * server says is IN PLAY: hides its mesh, and adds it to
     * `pocketed`. Until then `isAnimating` also reads true, and eight
     * production modules use that to mean "skip this ball" - the
     * rolling model, rest detection, off-table detection, mesh
     * syncing, ball-in-hand placement. So a stale entry does not just
     * mislead the renderer; it takes the ball out of the simulation.
     *
     * This became reachable immediately with CP37: authoritative
     * recovery applies server state during a live replay, where drops
     * can be in flight. Before that it needed the 30-second stall.
     *
     * ---- WHAT IT DELIBERATELY DOES NOT DO ----
     *
     * It does not add the ball to `pocketed` - the opposite is the
     * point. It does not emit onPocket: no pot happened, and a
     * synthesised event would reach GameRules. It does not touch the
     * body, the collider or `pottedThisShot`; the caller owns those,
     * and applyAuthoritativeState has already decided them.
     *
     * Idempotent and allocation-free: a ball with no drop in flight
     * is a no-op, and the return value says which happened.
     *
     * @param {PoolBall} ball
     * @returns {boolean} whether a drop was actually cancelled
     */
    cancelAnimation(ball) {

        if (!this.animating.has(ball)) {
            return false;
        }

        this.animating.delete(ball);

        // The drop moves the mesh and, at the very end, hides it.
        // Cancelling mid-flight leaves it displaced, so make it
        // visible and let the normal per-frame sync in
        // GameplayScene.step() put it back on its body - which it
        // resumes doing the moment isAnimating() stops being true.
        ball.mesh.visible = true;

        return true;

    }

    /**
     * Clears all pocket state for a new game.
     *
     * Called AFTER the rack has rebuilt its bodies, because the
     * collider index has to be built from the new colliders - the
     * old handles died with the old bodies.
     */
    reset() {

        this.pocketed.clear();
        this.animating.clear();

        this.cueBallScratched = false;
        this.pottedThisShot = [];

        // No rattle immunity survives into a new game.
        this._rattleCooldown.clear();

        this.ballsByCollider.clear();

        for (const ball of this.rack.balls) {

            if (!ball.collider) {
                continue;
            }

            this.ballsByCollider.set(
                ball.collider.handle,
                ball
            );

            ball.mesh.visible = true;

        }

    }

    // --------------------------------------------------------
    // Shot boundaries
    // --------------------------------------------------------

    beginShot() {

        this.pottedThisShot = [];
        this.cueBallScratched = false;
        this.rattledThisShot = [];

        // A rattle on an earlier shot must not suppress capture
        // on this one: the cooldown only ever ticked down while
        // the ball overlapped a sensor, so without this it could
        // outlive the shot that earned it indefinitely.
        this._rattleCooldown.clear();

    }

    /**
     * Called once the balls have settled. Returns a summary of
     * what happened, and respots the cue ball if it scratched.
     */
    completeShot(respotX = 0, respotZ = TABLE.PLAY_LENGTH / 4) {

        const summary = {
            potted: [...this.pottedThisShot],
            scratched: this.cueBallScratched
        };

        if (this.cueBallScratched) {

            const cueBall = this.rack.cueBall;

            cueBall.stop();

            cueBall.body.setTranslation(
                { x: respotX, y: cueBall.radius, z: respotZ },
                true
            );

            cueBall.mesh.visible = true;

            cueBall.sync();

        }

        return summary;

    }

    /**
     * True while any ball is still dropping - the shot is not
     * over until the animation finishes.
     */
    hasPendingAnimation() {
        return this.animating.size > 0;
    }

}

export { DROP as POCKET_DROP };
