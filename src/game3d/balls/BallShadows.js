import * as THREE from "three";

import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

// ============================================================
// BALL SHADOWS - a soft contact shadow under every ball
// ============================================================
//
// ---- WHY THE REAL SHADOWS WERE NOT ENOUGH ----
//
// The table is lit by one shadow-casting lamp hung 22 units
// straight above the centre of the cloth, and the game is played
// through a camera that is also straight above it. A lamp that
// high throws each ball's shadow almost exactly underneath the
// ball: a ball at the very end of the table moves its shadow by a
// quarter of its own radius, a ball in the middle by nothing. From
// overhead the ball covers its own shadow, so a player saw balls
// with no shadow at all (reported 2026-12-07), and the balls read
// as flat discs pasted on the cloth.
//
// ---- WHAT THIS DOES INSTEAD ----
//
// One soft dark disc per ball, lying on the cloth, nudged a little
// down and to the right ON SCREEN, which is where a shadow falls
// in every top-down pool game: the eye reads it as light from the
// upper left. "On screen" is worked out from the camera every
// frame, because the presentation rotates the board 90 degrees on
// a portrait screen - a fixed world offset would point down-right
// on a phone and up-right on a monitor.
//
// The real shadow map is untouched. The lamp still shadows the
// cue, the rails and the pockets exactly as before; this only adds
// the part of a ball's shadow a camera directly overhead can see.
//
// ---- COST ----
//
// One InstancedMesh: sixteen quads, one draw call, one 64x64
// texture built from bytes (no canvas, so it also builds in Node).
// No light, no shadow pass, nothing in the physics.
//
// ---- VISUAL ONLY ----
//
// It reads each ball's MESH - the thing on screen - and never its
// rigid body. A potted ball's body is destroyed while its mesh is
// still animating into the hole, and a networked replay moves
// meshes that have no body of their own; following the mesh is
// what keeps the shadow under the ball in both.

export const BALL_SHADOW = Object.freeze({
    // How far the shadow reaches from its centre, in ball radii.
    REACH: 1.6,
    // Fully dark out to here, in ball radii; fades from here to
    // REACH. Most of the core sits under the ball itself.
    CORE: 0.78,
    // Darkness of the core. The cloth must still read through the
    // edge of it, so the shadow is a dimming, never a black hole.
    OPACITY: 0.7,
    // Offset on screen, in ball radii: right, and down.
    RIGHT: 0.24,
    DOWN: 0.34,
    // Above the cloth (y = 0), under everything that lies on it.
    LIFT: 0.003,
    TEXTURE_SIZE: 64
});

let sharedTexture = null;

/** smoothstep, as GLSL defines it. */
function smoothstep(edge0, edge1, x) {

    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));

    return t * t * (3 - 2 * t);

}

/**
 * Shadow darkness (0..1) at `d` ball radii from the shadow's
 * centre. Exported for the test, which checks the profile itself
 * rather than a picture of it.
 */
export function shadowAlphaAt(d) {

    if (!Number.isFinite(d) || d < 0) {
        return 0;
    }

    const fade = 1 - smoothstep(BALL_SHADOW.CORE, BALL_SHADOW.REACH, d);

    return BALL_SHADOW.OPACITY * fade * fade;

}

/**
 * The 64x64 disc: black RGB, darkness in alpha. Built once and
 * shared - every ball's shadow is the same picture.
 */
export function getShadowTexture() {

    if (sharedTexture) {
        return sharedTexture;
    }

    const size = BALL_SHADOW.TEXTURE_SIZE;
    const data = new Uint8Array(size * size * 4);
    const centre = (size - 1) / 2;

    for (let y = 0; y < size; y += 1) {

        for (let x = 0; x < size; x += 1) {

            // Texel distance from the centre, in ball radii: the
            // texture's edge is REACH radii away.
            const d = Math.hypot(x - centre, y - centre) /
                (size / 2) * BALL_SHADOW.REACH;

            const i = (y * size + x) * 4;

            data[i] = 0;
            data[i + 1] = 0;
            data[i + 2] = 0;
            data[i + 3] = Math.round(shadowAlphaAt(d) * 255);

        }

    }

    const texture = new THREE.DataTexture(
        data, size, size, THREE.RGBAFormat);

    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;

    sharedTexture = texture;

    return sharedTexture;

}

const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _scale = new THREE.Vector3();

export default class BallShadows {

    /**
     * @param {Array<{mesh: THREE.Object3D}>} balls - the rack's
     *   balls, read live every frame (so reset and re-rack need
     *   nothing from here).
     * @param {object} [options]
     * @param {number} [options.radius] - the game ball's radius.
     */
    constructor(balls, { radius = BALL_RADIUS } = {}) {

        this.balls = balls;
        this.radius = radius;

        const span = 2 * BALL_SHADOW.REACH * radius;

        this.geometry = new THREE.PlaneGeometry(span, span);

        // Lying flat on the cloth, facing up.
        this.geometry.rotateX(-Math.PI / 2);

        this.material = new THREE.MeshBasicMaterial({
            map: getShadowTexture(),
            transparent: true,
            depthWrite: false,
            // Drawn a hair toward the camera so it never fights the
            // cloth for the same depth, at any camera distance.
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -4,
            toneMapped: false
        });

        this.mesh = new THREE.InstancedMesh(
            this.geometry, this.material, Math.max(1, balls.length));

        this.mesh.name = "BallShadows";
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

        // The instances move every frame; a bounding sphere computed
        // once would cull shadows that had rolled out of it.
        this.mesh.frustumCulled = false;
        this.mesh.castShadow = false;
        this.mesh.receiveShadow = false;

        // First among the see-through things, so aim lines and
        // overlays lying on the cloth are drawn over the shadows.
        this.mesh.renderOrder = -1;

        // Screen-right and screen-down on the cloth, in world x/z.
        // Until a camera is seen, portrait: right is +x, down +z.
        this.offset = {
            x: BALL_SHADOW.RIGHT * radius,
            z: BALL_SHADOW.DOWN * radius
        };

        this.update(null);

    }

    /**
     * Points the offset down-right on THIS camera's screen.
     *
     * The camera's own x axis is screen-right and its y axis is
     * screen-up, both in world space. Their x/z parts, flattened
     * onto the cloth, give the two directions to step along.
     */
    _aim(camera) {

        const e = camera && camera.matrixWorld &&
            camera.matrixWorld.elements;

        if (!e) {
            return;
        }

        const flat = (x, z) => {
            const length = Math.hypot(x, z);
            return length > 1e-6 ? { x: x / length, z: z / length } : null;
        };

        const right = flat(e[0], e[2]);
        const up = flat(e[4], e[6]);

        if (!right || !up) {
            return;
        }

        const r = this.radius;

        this.offset.x = (right.x * BALL_SHADOW.RIGHT - up.x * BALL_SHADOW.DOWN) * r;
        this.offset.z = (right.z * BALL_SHADOW.RIGHT - up.z * BALL_SHADOW.DOWN) * r;

    }

    /**
     * Moves every shadow under its ball. Call once per rendered
     * frame, after the balls have moved and before drawing.
     *
     * @param {THREE.Camera|null} camera
     */
    update(camera) {

        this._aim(camera);

        const r = this.radius;
        const count = this.mesh.count;

        for (let i = 0; i < count; i += 1) {

            const mesh = this.balls[i] && this.balls[i].mesh;
            const p = mesh && mesh.position;

            // A ball resting on the cloth has its centre one radius
            // up. Sinking into a pocket it goes lower, and its
            // shadow shrinks away with it; a hidden ball has none.
            const resting = p && mesh.visible
                ? Math.min(1, Math.max(0, p.y / r))
                : 0;

            if (resting <= 0 ||
                !Number.isFinite(p.x) || !Number.isFinite(p.z)) {

                _scale.set(0, 0, 0);
                _position.set(0, BALL_SHADOW.LIFT, 0);

            } else {

                _scale.set(resting, 1, resting);
                _position.set(
                    p.x + this.offset.x * resting,
                    BALL_SHADOW.LIFT,
                    p.z + this.offset.z * resting
                );

            }

            _matrix.compose(_position, _quaternion, _scale);
            this.mesh.setMatrixAt(i, _matrix);

        }

        this.mesh.instanceMatrix.needsUpdate = true;

    }

    dispose() {

        if (this.mesh.parent) {
            this.mesh.parent.remove(this.mesh);
        }

        // The texture is shared and lives for the page.
        this.geometry.dispose();
        this.material.dispose();
        this.mesh.dispose?.();

    }

}
