import * as THREE from "three";

import {
    TABLE,
    pocketPositions
} from "../table/PoolTable.js";

import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

// ============================================================
// BALL IN HAND CONTROLLER
// ============================================================
//
// Placement of the cue ball after a foul.
//
// Responsibilities are split deliberately:
//   GameRules   decides THAT ball-in-hand is active
//   this class  decides WHERE the ball may go, and puts it there
//   Input       only reports a table position
//
// GameRules stays free of Three.js and the DOM so it remains
// server-reproducible; this class is allowed both because it
// owns a preview mesh.
//
// The real rigid body is never dragged around. A separate
// translucent preview follows the pointer, and the body moves
// exactly once, on a legal click. Dragging the body would push
// it through other balls and let the solver fling them apart.

export const PLACEMENT = Object.freeze({
    VALID: "VALID",
    OUTSIDE_TABLE: "OUTSIDE_TABLE",
    IN_POCKET: "IN_POCKET",
    BALL_OVERLAP: "BALL_OVERLAP",
    CUSHION_OVERLAP: "CUSHION_OVERLAP",
    INVALID_HEIGHT: "INVALID_HEIGHT",
    // WPA: after a break foul the cue ball goes behind the head
    // string (the "kitchen"). The head string is at +PLAY_LENGTH/4
    // and the head rail is at +PLAY_LENGTH/2.
    OUTSIDE_KITCHEN: "OUTSIDE_KITCHEN"
});

export const HEAD_STRING_Z = TABLE.PLAY_LENGTH / 4;

export const ZONE = Object.freeze({
    ANYWHERE: "ANYWHERE",
    BEHIND_HEAD_STRING: "BEHIND_HEAD_STRING"
});

// Clearance beyond a touching pair, so a placed ball is visibly
// free rather than exactly kissing.
const SAFETY_MARGIN = BALL_RADIUS * 0.06;

// Cloth surface is y = 0, so a resting centre is one radius up.
export const CLOTH_Y = 0;

const _v = new THREE.Vector3();

export default class BallInHandController {

    /**
     * @param {PoolRack} rack
     * @param {PocketController} pockets
     * @param {THREE.Scene} [scene]
     */
    constructor(rack, pockets, scene = null) {

        this.rack = rack;
        this.pockets = pockets;
        this.scene = scene;

        this.active = false;

        /**
         * Where the cue ball may go: ZONE.ANYWHERE (normal foul) or
         * ZONE.BEHIND_HEAD_STRING (break foul). Set by begin().
         */
        this.zone = ZONE.ANYWHERE;

        /** Last hovered position, whether legal or not. */
        this.previewPosition = { x: 0, z: 0 };

        this.lastCheck = {
            valid: false,
            reason: PLACEMENT.OUTSIDE_TABLE
        };

        /** Fired with {x, z} once the ball is placed. */
        this.onCueBallPlaced = null;

        this._buildPreview();

    }

    // --------------------------------------------------------
    // Preview
    // --------------------------------------------------------

    _buildPreview() {

        if (!this.scene) {
            this.preview = null;
            return;
        }

        this.previewGeometry = new THREE.SphereGeometry(
            BALL_RADIUS,
            24,
            18
        );

        // Its own material: tinting the real cue ball's material
        // would leave it stained after placement, since the
        // material is shared with nothing but is reused for the
        // rest of the game.
        this.previewMaterial = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.55,
            depthWrite: false
        });

        this.preview = new THREE.Mesh(
            this.previewGeometry,
            this.previewMaterial
        );

        this.preview.name = "CueBallPreview";
        this.preview.renderOrder = 4;
        this.preview.visible = false;

        this.scene.add(this.preview);

    }

    // --------------------------------------------------------
    // Validation
    // --------------------------------------------------------

    /**
     * @param {{x:number, z:number, y?:number}} position
     * @returns {{valid:boolean, reason:string}}
     */
    canPlaceCueBall(position, zone = this.zone) {

        const { x, z } = position;

        const y = position.y === undefined
            ? CLOTH_Y + BALL_RADIUS
            : position.y;

        // ---- height ----
        if (Math.abs(y - (CLOTH_Y + BALL_RADIUS)) > 1e-4) {

            return {
                valid: false,
                reason: PLACEMENT.INVALID_HEIGHT
            };

        }

        const halfWidth = TABLE.PLAY_WIDTH / 2;
        const halfLength = TABLE.PLAY_LENGTH / 2;

        // ---- outside the table entirely ----
        if (
            Math.abs(x) > halfWidth ||
            Math.abs(z) > halfLength
        ) {

            return {
                valid: false,
                reason: PLACEMENT.OUTSIDE_TABLE
            };

        }


        if (
            zone === ZONE.BEHIND_HEAD_STRING &&
            z < HEAD_STRING_Z
        ) {
            return {
                valid: false,
                reason: PLACEMENT.OUTSIDE_KITCHEN
            };
        }
        // ---- pockets ----
        // Checked before the cushion test: a pocket mouth sits ON
        // the cushion line, so a position in the jaws would
        // otherwise be reported as a cushion overlap and the
        // player would get a misleading reason.
        for (const pocket of pocketPositions()) {

            const dx = x - pocket.x;
            const dz = z - pocket.z;

            const limit = TABLE.POCKET_RADIUS + BALL_RADIUS;

            if (dx * dx + dz * dz < limit * limit) {

                return {
                    valid: false,
                    reason: PLACEMENT.IN_POCKET
                };

            }

        }

        // ---- cushions ----
        // Inside the playing rectangle but too close to an edge
        // for the ball to actually fit.
        if (
            Math.abs(x) > halfWidth - BALL_RADIUS ||
            Math.abs(z) > halfLength - BALL_RADIUS
        ) {

            return {
                valid: false,
                reason: PLACEMENT.CUSHION_OVERLAP
            };

        }

        // ---- other balls ----
        const minimum = BALL_RADIUS * 2 + SAFETY_MARGIN;

        for (const ball of this.rack.objectBalls) {

            if (
                this.pockets.isPocketed(ball) ||
                this.pockets.isAnimating(ball)
            ) {
                continue;
            }

            const p = ball.getPosition();

            const dx = p.x - x;
            const dz = p.z - z;

            if (dx * dx + dz * dz < minimum * minimum) {

                return {
                    valid: false,
                    reason: PLACEMENT.BALL_OVERLAP
                };

            }

        }

        return { valid: true, reason: PLACEMENT.VALID };

    }

    // --------------------------------------------------------
    // Session
    // --------------------------------------------------------

    /**
     * Step488: the nearest LEGAL seed to `preferred`.
     *
     * begin() used to seed the preview at the cue ball's own
     * position - after a scratch that is inside a pocket or
     * the return trough, after a break foul it can be outside
     * the kitchen, and it can sit on another ball. The preview
     * opened red/invalid and a relative touch drag (or a tap)
     * started from a spot that could never be placed. The
     * seed is now the closest spot canPlaceCueBall() accepts:
     * the preferred spot itself when it is legal (a break
     * grab is unchanged), else the nearest legal grid point
     * in the zone. Deterministic: candidates are ordered by
     * distance, then z, then x. Only a table with no legal
     * spot at all falls back to the clamped preferred spot.
     */
    findValidSeed(preferred) {

        const halfWidth = TABLE.PLAY_WIDTH / 2;
        const halfLength = TABLE.PLAY_LENGTH / 2;
        const minX = -halfWidth + BALL_RADIUS;
        const maxX = halfWidth - BALL_RADIUS;
        const minZ = this.zone === ZONE.BEHIND_HEAD_STRING
            ? HEAD_STRING_Z : -halfLength + BALL_RADIUS;
        const maxZ = halfLength - BALL_RADIUS;
        const clamp = (v, lo, hi) =>
            Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : 0));
        const near = {
            x: clamp(preferred && preferred.x, minX, maxX),
            z: clamp(preferred && preferred.z, minZ, maxZ)
        };

        if (this.canPlaceCueBall(near).valid &&
            preferred &&
            Math.abs(preferred.x - near.x) < 1e-9 &&
            Math.abs(preferred.z - near.z) < 1e-9) {
            return { x: preferred.x, z: preferred.z };
        }

        const step = BALL_RADIUS * 0.75;
        const candidates = [near];
        for (let z = minZ; z <= maxZ + 1e-9; z += step) {
            for (let x = minX; x <= maxX + 1e-9; x += step) {
                candidates.push({ x, z });
            }
        }
        candidates.sort((a, b) =>
            (Math.hypot(a.x - near.x, a.z - near.z) -
                Math.hypot(b.x - near.x, b.z - near.z)) ||
            (a.z - b.z) || (a.x - b.x));

        for (const candidate of candidates) {
            if (this.canPlaceCueBall(candidate).valid) {
                return candidate;
            }
        }

        return near;

    }

    begin(zone = ZONE.ANYWHERE) {

        this.active = true;
        this.zone = zone === ZONE.BEHIND_HEAD_STRING
            ? ZONE.BEHIND_HEAD_STRING
            : ZONE.ANYWHERE;

        // Start the preview at the nearest legal spot to where
        // the ball already is (Step488 valid seed, above), so
        // it neither flashes at the origin nor opens invalid.
        const p = this.rack.cueBall.getPosition();

        this.updatePreview(this.findValidSeed({ x: p.x, z: p.z }));

        if (this.preview) {
            this.preview.visible = true;
        }

    }

    end() {

        this.active = false;

        if (this.preview) {
            this.preview.visible = false;
        }

    }

    /**
     * Moves the translucent preview. Never touches the body.
     */
    updatePreview(position) {

        this.previewPosition.x = position.x;
        this.previewPosition.z = position.z;

        this.lastCheck = this.canPlaceCueBall({
            x: position.x,
            z: position.z
        });

        if (!this.preview) {
            return this.lastCheck;
        }

        this.preview.position.set(
            position.x,
            CLOTH_Y + BALL_RADIUS,
            position.z
        );

        // Red and more transparent when the spot is illegal.
        this.previewMaterial.color.setHex(
            this.lastCheck.valid ? 0xffffff : 0xff4436
        );

        this.previewMaterial.opacity =
            this.lastCheck.valid ? 0.6 : 0.35;

        return this.lastCheck;

    }

    /**
     * Places the real cue ball, if the spot is legal.
     *
     * @returns {{placed:boolean, reason:string, position?:object}}
     */
    place(position = this.previewPosition) {

        const check = this.canPlaceCueBall({
            x: position.x,
            z: position.z
        });

        if (!check.valid) {

            return { placed: false, reason: check.reason };

        }

        const cueBall = this.rack.cueBall;

        // Zero both velocities BEFORE moving, so no residual
        // motion survives the teleport.
        cueBall.stop();

        cueBall.body.setTranslation(
            {
                x: position.x,
                y: CLOTH_Y + BALL_RADIUS,
                z: position.z
            },
            true
        );

        // Belt and braces: setTranslation with wake=true can
        // leave a sleeping body with stale velocity.
        cueBall.stop();

        cueBall.mesh.visible = true;

        cueBall.sync();

        this.end();

        const placed = {
            x: position.x,
            z: position.z
        };

        if (this.onCueBallPlaced) {
            this.onCueBallPlaced(placed);
        }

        return {
            placed: true,
            reason: PLACEMENT.VALID,
            position: placed
        };

    }

    // --------------------------------------------------------
    // Diagnostics
    // --------------------------------------------------------

    describe() {

        const position = this.active
            ? this.previewPosition
            : this.rack.cueBall.getPosition();

        const check = this.canPlaceCueBall({
            x: position.x,
            z: position.z
        });

        let nearestBall = null;
        let nearestBallDistance = Infinity;

        for (const ball of this.rack.objectBalls) {

            if (
                this.pockets.isPocketed(ball) ||
                this.pockets.isAnimating(ball)
            ) {
                continue;
            }

            const p = ball.getPosition();

            const d = Math.hypot(
                p.x - position.x,
                p.z - position.z
            );

            if (d < nearestBallDistance) {
                nearestBallDistance = d;
                nearestBall = ball.number;
            }

        }

        const pocketDistances = pocketPositions().map(
            (p) => Number(
                Math.hypot(
                    p.x - position.x,
                    p.z - position.z
                ).toFixed(4)
            )
        );

        return {
            state: this.active ? "BALL_IN_HAND" : "INACTIVE",
            position: {
                x: Number(position.x.toFixed(4)),
                z: Number(position.z.toFixed(4))
            },
            valid: check.valid,
            reason: check.reason,
            nearestBall,
            nearestBallDistance: Number.isFinite(
                nearestBallDistance
            )
                ? Number(nearestBallDistance.toFixed(4))
                : null,
            pocketDistances
        };

    }

    dispose() {

        if (!this.preview) {
            return;
        }

        this.scene.remove(this.preview);

        this.previewGeometry.dispose();
        this.previewMaterial.dispose();

        this.preview = null;

    }

}

export { _v };
