import * as THREE from "three";
import RAPIER from "../physics/rapier.js";

import {
    getBallTexture,
    getBallHexColor
} from "./BallTextures.js";

import { qualityClearcoat } from "../core/qualityLadder.js";
import {
    BALL_RADIUS,
    BALL_MASS,
    BALL_LINEAR_DAMPING,
    BALL_ANGULAR_DAMPING,
    BALL_RESTITUTION,
    BALL_FRICTION,
    BALL_CCD,
    REST_SPEED
} from "../physics/PhysicsConstants.js";

// ============================================================
// POOL BALL
// ============================================================
//
// The one place the render and physics layers meet: owns a
// Three.js mesh and a Rapier rigid body, and copies the body's
// transform onto the mesh each frame.
//
// Rapier is authoritative. The mesh is a read-only view of the
// simulation - never move the mesh directly, or the two will
// disagree and the next sync will silently undo it. Use
// setPosition() / setVelocity(), which drive the body.
//
// No cue, no shot logic, no spin behaviour here. Angular
// velocity is exposed because the body genuinely has it and
// rolling already works; deliberate spin (top/back/side) is a
// later step.

const SPHERE_SEGMENTS = 64;
const SPHERE_RINGS = 48;

// One geometry shared by every ball - 16 identical spheres do not
// need 16 buffers. Built lazily so importing this module in Node
// costs nothing.
let sharedGeometry = null;

function getSphereGeometry(radius) {

    if (!sharedGeometry) {

        sharedGeometry = new THREE.SphereGeometry(
            radius,
            SPHERE_SEGMENTS,
            SPHERE_RINGS
        );

    }

    return sharedGeometry;

}

export default class PoolBall {

    /**
     * @param {PhysicsWorld3D} physicsWorld
     * @param {object} options
     * @param {number} [options.number] - 0 for the cue ball.
     * @param {number} [options.color]
     * @param {boolean} [options.striped] - visual only; a striped
     *   ball is physically identical to a solid one.
     * @param {number} [options.x]
     * @param {number} [options.z]
     */
    constructor(physicsWorld, options = {}) {

        const {
            number = 0,
            color = 0xffffff,
            striped = false,
            x = 0,
            z = 0
        } = options;

        this.number = number;
        this.isCueBall = number === 0;
        this.striped = striped;
        this.radius = BALL_RADIUS;

        this.world = physicsWorld.world;

        this._createMesh(color, striped);
        this._createBody(x, z);

        this.sync();

    }

    // --------------------------------------------------------
    // Rendering
    // --------------------------------------------------------

    /** Step420B: re-skin after Big ball numbers toggles. */
    refreshTexture() {
        if (!this.material) return;
        const map = getBallTexture(this.number,
            this.striped);
        this.material.map = map;
        // Step506 defect12: a ball first drawn without a
        // texture kept its flat hex colour, tinting the
        // refreshed number texture into the ball colour.
        if (map && this.material.color &&
                typeof this.material.color.setHex === "function") {
            this.material.color.setHex(0xffffff);
        }
        this.material.needsUpdate = true;
    }

    _createMesh(color, striped) {

        // Shared - never disposed per ball.
        this.geometry = getSphereGeometry(BALL_RADIUS);

        const map = getBallTexture(this.number, striped);

        // MeshPhysicalMaterial, not Standard: a polished
        // billiard ball has a clear lacquer over pigment, and
        // that is a clearcoat layer - a bright tight highlight
        // sitting on top of the diffuse colour. Standard can
        // only give one combined specular lobe, which is what
        // made the old balls read as flat plastic.
        this.material = new THREE.MeshPhysicalMaterial({
            color: map
                ? 0xffffff
                : getBallHexColor(this.number, striped),
            map,
            // Low roughness + tight clearcoat = the small,
            // bright, elongated gloss highlight of the owner
            // reference video, sitting on saturated colour.
            roughness: 0.045,
            metalness: 0.0,
            // Born at the current quality rung's clearcoat
            // (1 normally, 0 on the low rungs - Wave 9).
            clearcoat: qualityClearcoat(),
            clearcoatRoughness: 0.03,
            specularIntensity: 1.15,
            envMapIntensity: 1.6
        });

        this.mesh = new THREE.Mesh(
            this.geometry,
            this.material
        );

        this.mesh.name = this.isCueBall
            ? "CueBall"
            : `Ball_${this.number}`;

        this.mesh.castShadow = true;
        this.mesh.receiveShadow = true;

    }

    // --------------------------------------------------------
    // Physics
    // --------------------------------------------------------

    _createBody(x, z) {

        // Resting on the cloth: cloth top is y = 0, so the
        // centre sits exactly one radius above it.
        const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(x, BALL_RADIUS, z)
            .setLinearDamping(BALL_LINEAR_DAMPING)
            .setAngularDamping(BALL_ANGULAR_DAMPING)
            .setCcdEnabled(BALL_CCD);

        // Y translation is locked, so balls stay on the cloth
        // plane. With zero gravity this keeps the simulation
        // strictly 2D in behaviour while remaining 3D in
        // representation. Rotation is left free so the ball
        // visibly rolls.
        bodyDesc.enabledTranslations(true, false, true);

        // Step455A: number discs face UP when racked (design).
        // The disc sits on the equator facing +Z in texture
        // space; a -90deg turn about X brings it to the top.
        // The body carries it, so rolling turns it naturally
        // and a re-rack (rebuildBody) faces it up again. The
        // cue ball keeps its dot on top, unturned.
        if (this.number > 0 &&
            typeof bodyDesc.setRotation === "function") {
            bodyDesc.setRotation({
                x: -Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2
            });
        }

        this.body = this.world.createRigidBody(bodyDesc);

        const colliderDesc = RAPIER.ColliderDesc
            .ball(BALL_RADIUS)
            .setRestitution(BALL_RESTITUTION)
            .setFriction(BALL_FRICTION)
            .setMass(BALL_MASS);

        this.collider = this.world.createCollider(
            colliderDesc,
            this.body
        );

    }

    /**
     * Recreates this ball's rigid body at a given spot.
     *
     * Needed because PocketController REMOVES the body when a
     * ball is potted (and nulls the reference, so a use-after-
     * free throws loudly instead of reading freed WASM memory).
     * Without this there is no way back onto the table, which is
     * why reset previously could not restore potted balls.
     *
     * Always removes first, so a ball can never end up owning two
     * bodies - repeated resets would otherwise grow the world
     * indefinitely.
     *
     * Reuses _createBody, so radius, mass, damping, restitution,
     * friction and CCD are by construction identical to a ball
     * created at startup. No physics constant is duplicated here.
     */
    rebuildBody(x, z) {

        if (this.body) {

            this.world.removeRigidBody(this.body);

            this.body = null;
            this.collider = null;

        }

        this._createBody(x, z);

        // Back to a clean visual state: visible, unrotated.
        this.mesh.visible = true;
        this.mesh.quaternion.identity();

        this.sync();

        return this;

    }

    // --------------------------------------------------------
    // Synchronisation
    // --------------------------------------------------------

    /**
     * Copies the rigid body's transform onto the mesh. Call once
     * per rendered frame, after stepping the world.
     */
    sync() {

        const t = this.body.translation();
        const r = this.body.rotation();

        this.mesh.position.set(t.x, t.y, t.z);
        this.mesh.quaternion.set(r.x, r.y, r.z, r.w);

    }

    // --------------------------------------------------------
    // Accessors
    // --------------------------------------------------------

    getPosition() {
        return this.body.translation();
    }

    setPosition(x, z, y = BALL_RADIUS) {

        this.body.setTranslation(
            { x, y, z },
            true
        );

        this.sync();

    }

    getVelocity() {
        return this.body.linvel();
    }

    setVelocity(x, z, y = 0) {

        this.body.setLinvel({ x, y, z }, true);

    }

    getAngularVelocity() {
        return this.body.angvel();
    }

    /**
     * @param {number} x
     * @param {number} y
     * @param {number} z
     * @param {boolean} [wake=true] - whether to wake the body.
     *
     * RollingModel passes false. It writes every render frame, and
     * waking on each write meant a settling ball was continuously
     * pulled back out of sleep - it could never come to rest, and
     * the residual spin stayed visible. Callers that genuinely
     * start motion (a shot, a reset) keep the default.
     */
    setAngularVelocity(x, y, z, wake = true) {

        this.body.setAngvel({ x, y, z }, wake);

    }

    getSpeed() {

        const v = this.body.linvel();

        return Math.sqrt(
            v.x * v.x + v.y * v.y + v.z * v.z
        );

    }

    isResting() {
        return this.getSpeed() < REST_SPEED;
    }

    stop() {

        this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);

    }

    // --------------------------------------------------------
    // Cleanup
    // --------------------------------------------------------

    dispose() {

        if (this.mesh.parent) {
            this.mesh.parent.remove(this.mesh);
        }

        // Geometry is shared across all balls - do NOT dispose
        // it here or the next ball loses its buffer. Textures are
        // shared too and released by disposeBallTextures().
        this.material.dispose();

        // Removing the body removes its colliders too.
        if (this.body && this.world) {
            this.world.removeRigidBody(this.body);
        }

        this.body = null;
        this.collider = null;

    }

}

export { BALL_RADIUS };
