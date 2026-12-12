import { TABLE } from "../table/PoolTable.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

// ============================================================
// CUE BALL CONTROLLER
// ============================================================
//
// Placement and scratch recovery for the cue ball.
//
// Full ball-in-hand rules are out of scope for this stage. What
// this does provide is a *valid* respot: a position inside the
// cushions that does not overlap another ball, searched outward
// from the head spot. Respotting into another ball would leave
// two bodies interpenetrating, and Rapier would resolve that by
// flinging them apart.

const HEAD_SPOT_Z = TABLE.PLAY_LENGTH / 4;

// Candidate offsets tried in order, in ball diameters, spiralling
// out from the head spot.
const SEARCH_STEPS = 12;
const SEARCH_RINGS = 6;

export default class CueBallController {

    /**
     * @param {PoolRack} rack
     * @param {PocketController} pockets
     */
    constructor(rack, pockets) {

        this.rack = rack;
        this.pockets = pockets;

        this.headSpot = { x: 0, z: HEAD_SPOT_Z };

    }

    getCueBall() {
        return this.rack.cueBall;
    }

    getPosition() {
        return this.rack.cueBall.getPosition();
    }

    isResting() {
        return this.rack.cueBall.isResting();
    }

    /**
     * True if a ball of our radius could sit at (x, z) without
     * overlapping any ball still in play or leaving the cloth.
     *
     * ---- WHY IT NOW TAKES `exclude` (CP34B) ----
     *
     * This used to scan rack.objectBalls, which excluded the cue
     * ball by omission - correct while the only thing ever placed
     * was the cue ball itself. An object ball knocked off the
     * table has to be spotted too, and for that the cue ball is
     * very much an obstacle.
     *
     * So the scan is now every ball, minus the one being placed.
     * respot() passes the cue ball and gets byte-for-byte the old
     * behaviour; the object-ball caller passes the ball it is
     * spotting. One search, one definition of "somewhere this ball
     * will fit", rather than a second spotting system alongside it.
     *
     * @param {number} x
     * @param {number} z
     * @param {PoolBall} [exclude] - the ball being placed, which
     *   must not be treated as blocking its own position.
     */
    isValidPlacement(x, z, exclude = null) {

        const halfWidth =
            TABLE.PLAY_WIDTH / 2 - BALL_RADIUS;

        const halfLength =
            TABLE.PLAY_LENGTH / 2 - BALL_RADIUS;

        if (
            Math.abs(x) > halfWidth ||
            Math.abs(z) > halfLength
        ) {
            return false;
        }

        // A hair over one diameter, so the balls are clear
        // rather than exactly touching.
        const minimum = BALL_RADIUS * 2 * 1.02;

        for (const ball of this.rack.balls) {

            if (
                ball === exclude ||
                this.pockets.isPocketed(ball) ||
                this.pockets.isAnimating(ball) ||
                !ball.body
            ) {
                continue;
            }

            const p = ball.getPosition();

            const dx = p.x - x;
            const dz = p.z - z;

            if (dx * dx + dz * dz < minimum * minimum) {
                return false;
            }

        }

        return true;

    }

    /**
     * Nearest valid placement to `spot`, searched in expanding
     * rings. Falls back to `spot` itself if nothing is free, which
     * cannot normally happen on a table with 16 balls.
     *
     * ---- WHY IT NOW TAKES A SPOT (CP34B) ----
     *
     * The search was always general; only its origin was hard
     * wired to the head spot. An object ball that left the table
     * is spotted on the FOOT spot, so the origin became an
     * argument. Nothing about the search itself changed, and a
     * caller passing nothing still starts at the head spot.
     *
     * The ring order is fixed and the angle steps are evenly
     * spaced, so this is DETERMINISTIC: the same table state
     * always yields the same position. That is what lets two balls
     * spotted in a row land somewhere sensible rather than on top
     * of each other - the first takes the spot, and the second
     * finds it occupied and takes the first free ring position.
     *
     * @param {{x:number,z:number}} [spot] - where to search from.
     * @param {PoolBall} [exclude] - the ball being placed.
     */
    findRespotPosition(spot = this.headSpot, exclude = null) {

        if (this.isValidPlacement(spot.x, spot.z, exclude)) {
            return { x: spot.x, z: spot.z };
        }

        const step = BALL_RADIUS * 2.2;

        for (let ring = 1; ring <= SEARCH_RINGS; ring++) {

            const radius = ring * step;

            for (let i = 0; i < SEARCH_STEPS; i++) {

                const angle =
                    (i / SEARCH_STEPS) * Math.PI * 2;

                const x = spot.x + Math.cos(angle) * radius;
                const z = spot.z + Math.sin(angle) * radius;

                if (this.isValidPlacement(x, z, exclude)) {
                    return { x, z };
                }

            }

        }

        return { x: spot.x, z: spot.z };

    }

    /**
     * Places the cue ball at rest. Used for respotting after a
     * scratch and for resetting the table.
     */
    place(x, z) {

        const cueBall = this.rack.cueBall;

        cueBall.stop();

        cueBall.body.setTranslation(
            { x, y: BALL_RADIUS, z },
            true
        );

        cueBall.mesh.visible = true;

        cueBall.sync();

        return { x, z };

    }

    /**
     * Respots after a scratch, choosing a valid position.
     */
    respot() {

        // Excluding the cue ball reproduces exactly what the old
        // objectBalls-only scan did by omission.
        const position = this.findRespotPosition(
            this.headSpot,
            this.rack.cueBall
        );

        return this.place(position.x, position.z);

    }

}

export { HEAD_SPOT_Z };
