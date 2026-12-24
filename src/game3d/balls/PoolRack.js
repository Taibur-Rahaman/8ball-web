import PoolBall from "./PoolBall.js";
import BallShadows from "./BallShadows.js";
import { TABLE } from "../table/PoolTable.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

// ============================================================
// POOL RACK
// ============================================================
//
// Standard 16-ball 8-ball setup: 15 object balls in a triangle
// plus the cue ball.
//
// All geometry derives from TABLE and BALL_RADIUS. No second
// coordinate system is defined here.
//
// Axis convention, inherited from PoolTable:
//   X = width  (-2.4 .. +2.4)
//   Z = length (-4.8 .. +4.8)
//   +Z is the head (baulk) end, -Z is the foot end.

// Balls in a real rack touch. A small gap avoids spawning them
// interpenetrating, which Rapier would resolve by shoving them
// apart - the rack would visibly "explode" on the first step.
//
// ---- WAS 1.02, WHICH PUT THE RACK EXACTLY ON A CLIFF ----
//
// The gap this produces is BALL_RADIUS*2*(factor-1), and after
// CP23 set Rapier's lengthUnit to the ball diameter, the contact
// prediction distance is BALL_RADIUS*2*normalizedPredictionDistance.
// Both are the same fraction of the same length, so at factor
// 1.02 against a normalized prediction distance of 0.02 the rack
// gap did not merely resemble the prediction distance - it
// EQUALLED it, exactly, to every digit.
//
// A gap at or below that distance puts every neighbour in the
// narrow phase simultaneously, and the solver resolves the rack
// as one rigid block instead of a sequence of pairwise impacts.
// Measured on a 3-ball line at 20 u/s, against the analytic
// equal-mass chain (cue +0.600, b1 +0.582, b2 +0.565, b3 +18.253):
//
//   gap/pred   cue      b1     b2     b3      regime
//   1.00      -3.555   7.846  7.854  7.854   block   (was here)
//   1.04       0.600   0.582  0.565 18.253   correct
//   1.50       0.600   0.582  0.565 18.253   correct
//   3.00       0.600   0.582  0.565 18.253   correct
//
// It is a step, not a gradient: everything at or below 1.00 is
// wrong and everything above it is exact, at 8, 20, 30 and 42 u/s.
//
// On a real break the cost was severe. Energy delivered into the
// rack, measured 25 substeps after first contact, before any ball
// reaches a rail:
//
//   factor 1.02   cue rebounds 7.808 u/s   17% of cue KE into the rack
//   factor 1.04   cue rebounds 2.719 u/s   80% of cue KE into the rack
//
// ---- why 1.04: twice the prediction distance ----
// The boundary is a cliff, not a slope, so what matters is
// margin above it. The physics is already identical at 1.25x, 2x
// and 3x - rack KE fraction 0.795, 0.798, 0.779, and the 3-ball
// chain is exact at every one - so a smaller gap buys no extra
// physical fidelity, and a larger one buys none either. With
// nothing physical to separate them, the choice is margin
// against numerical noise and future parameter drift, and 2x is
// the conventional answer.
//
// The cost of that margin is small enough to ignore: the gap is
// 4% of a ball diameter (2.29mm at the real scale this table
// models), and the back row of the rack widens by 4.57mm in
// total. A real rack has the balls touching, so tighter would be
// more faithful - but not at the price of sitting near a cliff
// that silently destroys the break.
//
// The relationship to the prediction distance is asserted in
// RackSpacingTest, so this cannot silently drift back onto the
// cliff if a physics parameter moves.
export const RACK_GAP_FACTOR = 1.04;

export const BALL_SPACING =
    BALL_RADIUS * 2 * RACK_GAP_FACTOR;

// Perpendicular distance between rows of a triangular rack.
export const ROW_SPACING =
    BALL_SPACING * Math.sqrt(3) / 2;

// Foot spot: quarter of the table length from the foot rail.
// The apex ball sits here.
export const FOOT_SPOT_Z = -TABLE.PLAY_LENGTH / 4;

// Head spot: mirrored, where the cue ball breaks from.
export const HEAD_SPOT_Z = TABLE.PLAY_LENGTH / 4;

// Standard ball colours. 1-7 solid, 8 black, 9-15 striped and
// repeating the 1-7 colours.
export const BALL_COLORS = Object.freeze({
    1: 0xf6b81c, // yellow
    2: 0x1648c9, // blue
    3: 0xdf1b2d, // red
    4: 0x7b2ae0, // purple
    5: 0xf26a0a, // orange
    6: 0x12b45e, // green
    7: 0x862233, // maroon
    8: 0x111111, // black
    9: 0xf6b81c,
    10: 0x1648c9,
    11: 0xdf1b2d,
    12: 0x7b2ae0,
    13: 0xf26a0a,
    14: 0x12b45e,
    15: 0x862233
});

export const CUE_BALL_COLOR = 0xfaf8f0;

// Deterministic and legal 8-ball rack, apex first:
//   - 1 ball on the foot spot
//   - 8 ball in the centre of the third row
//   - back-row corners are one solid (6) and one stripe (15)
// Fixed ordering so a rack can be reproduced exactly, which
// matters once the server simulates breaks authoritatively.
export const RACK_ROWS = Object.freeze([
    [1],
    [9, 2],
    [3, 8, 10],
    [11, 4, 5, 12],
    [6, 13, 14, 7, 15]
]);

export function isStriped(number) {
    return number >= 9 && number <= 15;
}

/**
 * Triangle positions, apex at the foot spot and rows receding
 * toward the foot rail.
 *
 * Pure function - no physics, no rendering - so the layout can
 * be asserted in tests without building a world.
 *
 * @returns {{number:number, x:number, z:number}[]}
 */
export function computeRackPositions() {

    const positions = [];

    RACK_ROWS.forEach((row, rowIndex) => {

        const z = FOOT_SPOT_Z - rowIndex * ROW_SPACING;

        // Centre each row on x = 0.
        const offset = (row.length - 1) / 2;

        row.forEach((number, columnIndex) => {

            positions.push({
                number,
                x: (columnIndex - offset) * BALL_SPACING,
                z
            });

        });

    });

    return positions;

}

export default class PoolRack {

    /**
     * @param {PhysicsWorld3D} physicsWorld
     * @param {THREE.Scene} [scene] - if given, meshes are added.
     */
    constructor(physicsWorld, scene = null) {

        this.physicsWorld = physicsWorld;
        this.scene = scene;

        /** @type {PoolBall[]} every ball including the cue */
        this.balls = [];

        /** @type {PoolBall[]} the 15 object balls */
        this.objectBalls = [];

        this.cueBall = null;

        /** @type {BallShadows|null} built on the first render */
        this.shadows = null;
        this._shadowHook = null;

        this._createCueBall();
        this._createObjectBalls();

        if (this.scene) {
            this._hookShadows(this.scene);
        }

    }

    // ---- 2026-12-07: A SHADOW UNDER EVERY BALL ----
    //
    // See BallShadows.js for why the lamp's own shadows cannot be
    // seen from overhead. The shadows are built on the scene's
    // first RENDER, not here: the server runs this same rack in a
    // headless scene that is never drawn, so it never builds them.
    //
    // three.js calls scene.onBeforeRender after the scene's
    // matrices are updated and before it decides what to draw, so
    // the shadows are moved under the balls in the same frame the
    // balls are drawn - never a frame behind a fast ball. Whatever
    // hook the scene already had is kept and called first.
    _hookShadows(scene) {

        const rack = this;
        const previous = scene.onBeforeRender;

        const hook = function (renderer, drawnScene, camera, target) {

            if (typeof previous === "function") {
                previous.call(this, renderer, drawnScene, camera, target);
            }

            if (rack._shadowHook === null) {
                return;
            }

            if (!rack.shadows) {
                rack.shadows = new BallShadows(rack.balls);
                scene.add(rack.shadows.mesh);
            }

            rack.shadows.update(camera);

        };

        scene.onBeforeRender = hook;

        this._shadowHook = { scene, previous, hook };

    }

    _unhookShadows() {

        const hooked = this._shadowHook;

        if (!hooked) {
            return;
        }

        // Only unwind our own link. If something chained after us,
        // its hook still calls ours, which now does nothing.
        if (hooked.scene.onBeforeRender === hooked.hook) {
            hooked.scene.onBeforeRender = hooked.previous;
        }

        this._shadowHook = null;

        if (this.shadows) {
            this.shadows.dispose();
            this.shadows = null;
        }

    }

    _add(ball) {

        this.balls.push(ball);

        if (this.scene) {
            this.scene.add(ball.mesh);
        }

        return ball;

    }

    _createCueBall() {

        this.cueBall = this._add(
            new PoolBall(this.physicsWorld, {
                number: 0,
                color: CUE_BALL_COLOR,
                striped: false,
                x: 0,
                z: HEAD_SPOT_Z
            })
        );

    }

    _createObjectBalls() {

        for (const spot of computeRackPositions()) {

            const ball = this._add(
                new PoolBall(this.physicsWorld, {
                    number: spot.number,
                    color: BALL_COLORS[spot.number],
                    striped: isStriped(spot.number),
                    x: spot.x,
                    z: spot.z
                })
            );

            this.objectBalls.push(ball);

        }

    }

    /**
     * Restores a full legal rack: every ball back on its spot
     * with a fresh rigid body, including balls that were potted
     * and had their bodies destroyed.
     *
     * Positions come from computeRackPositions(), the same
     * function used at construction, so spacing and the legal
     * arrangement cannot drift between a new game and a rematch.
     *
     * Ball identity is preserved - numbers, textures and
     * materials are untouched, so the rules layer keeps
     * recognising each ball.
     */
    reset() {

        this.cueBall.rebuildBody(0, HEAD_SPOT_Z);

        const spots = computeRackPositions();

        for (const ball of this.objectBalls) {

            const spot = spots.find(
                (s) => s.number === ball.number
            );

            if (!spot) {
                continue;
            }

            ball.rebuildBody(spot.x, spot.z);

        }

        return this;

    }

    // --------------------------------------------------------
    // Queries
    // --------------------------------------------------------

    getBall(number) {

        return this.balls.find(
            (ball) => ball.number === number
        ) || null;

    }

    // ---- REMOVED IN CP103: allResting() and minimumSeparation()
    //
    // Both iterated this.balls unconditionally and dereferenced
    // ball.body, which PocketController nulls on a potted object
    // ball - so both threw once anything had been potted. Their
    // only caller was PhysicsTestScene, retired in the same pass.
    //
    // Production rest detection is TurnController3D
    // ._allBallsResting(), which skips pocketed and animating
    // balls before touching a body. See the contract note in
    // PocketController._beginDrop().

    syncAll() {

        for (const ball of this.balls) {
            ball.sync();
        }

    }

    dispose() {

        this._unhookShadows();

        for (const ball of this.balls) {
            ball.dispose();
        }

        this.balls.length = 0;
        this.objectBalls.length = 0;
        this.cueBall = null;

    }

}
