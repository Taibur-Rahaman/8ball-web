import * as THREE from "three";

import { TABLE } from "../table/PoolTable.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

// ============================================================
// AIM CONTROLLER
// ============================================================
//
// Owns the aim direction and the aiming guides: the cue-ball
// travel line, the ghost-ball indicator at the predicted contact
// point, and the object ball's resulting direction.
//
// Prediction is analytic, not a Three.js raycast. A raycast
// against ball meshes returns where a zero-width ray meets the
// *surface*, which is not where a ball of finite radius makes
// contact - aiming off that is wrong by up to a ball radius and
// feels subtly broken. Instead this solves the swept-sphere
// problem directly using the real BALL_RADIUS from the physics
// constants, so the guide agrees with what Rapier will do.
//
// No allocation in the update path: every vector is reused.

const _dir = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _m = new THREE.Vector3();
const _ghost = new THREE.Vector3();
const _objectDir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();

// Guides are drawn just above the cloth so they are not
// z-fighting with it.
const GUIDE_Y = BALL_RADIUS;

export default class AimController3D {

    constructor(scene) {

        this.scene = scene;

        // Unit vector in the XZ plane.
        this.direction = new THREE.Vector3(0, 0, -1);

        // Populated by predict(); null when nothing is hit.
        this.prediction = {
            ball: null,
            distance: Infinity,
            ghost: new THREE.Vector3(),
            objectDirection: new THREE.Vector3()
        };

        this._geometries = [];
        this._materials = [];

        this._buildGuides();

        this.visible = true;

    }

    _track(geometry, material) {
        this._geometries.push(geometry);
        this._materials.push(material);
    }

    _buildGuides() {

        this.group = new THREE.Group();
        this.group.name = "AimGuides";

        // ---- travel line ----
        // A thin cylinder rather than THREE.Line: line width
        // above 1px is not supported on most WebGL drivers, so a
        // Line would render hairline-thin and nearly invisible.
        const lineGeometry = new THREE.CylinderGeometry(
            0.012, 0.012, 1, 6, 1, true
        );

        // Cylinder is built along Y; stand it along Z so it can
        // be oriented with a single quaternion.
        lineGeometry.rotateX(Math.PI / 2);
        lineGeometry.translate(0, 0, 0.5);

        const lineMaterial = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.45,
            depthWrite: false
        });

        this.line = new THREE.Mesh(lineGeometry, lineMaterial);
        this.line.renderOrder = 2;

        this.group.add(this.line);
        this._track(lineGeometry, lineMaterial);

        // ---- ghost ball ----
        // Where the cue ball's centre will be at contact.
        const ghostGeometry = new THREE.SphereGeometry(
            BALL_RADIUS, 20, 14
        );

        const ghostMaterial = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.22,
            depthWrite: false
        });

        this.ghost = new THREE.Mesh(
            ghostGeometry,
            ghostMaterial
        );

        this.ghost.renderOrder = 2;

        this.group.add(this.ghost);
        this._track(ghostGeometry, ghostMaterial);

        // ---- contact ring ----
        const ringGeometry = new THREE.RingGeometry(
            BALL_RADIUS * 0.92,
            BALL_RADIUS * 1.06,
            24
        );

        ringGeometry.rotateX(-Math.PI / 2);

        const ringMaterial = new THREE.MeshBasicMaterial({
            color: 0xffe9a8,
            transparent: true,
            opacity: 0.85,
            depthWrite: false,
            side: THREE.DoubleSide
        });

        this.contactRing = new THREE.Mesh(
            ringGeometry,
            ringMaterial
        );

        this.contactRing.renderOrder = 3;

        this.group.add(this.contactRing);
        this._track(ringGeometry, ringMaterial);

        // ---- object ball direction ----
        const objectGeometry = new THREE.CylinderGeometry(
            0.009, 0.009, 1, 6, 1, true
        );

        objectGeometry.rotateX(Math.PI / 2);
        objectGeometry.translate(0, 0, 0.5);

        const objectMaterial = new THREE.MeshBasicMaterial({
            color: 0xffd070,
            transparent: true,
            opacity: 0.5,
            depthWrite: false
        });

        this.objectLine = new THREE.Mesh(
            objectGeometry,
            objectMaterial
        );

        this.objectLine.renderOrder = 2;

        this.group.add(this.objectLine);
        this._track(objectGeometry, objectMaterial);

        this.scene.add(this.group);

    }

    // --------------------------------------------------------
    // Aim
    // --------------------------------------------------------

    /**
     * Sets aim from a world-space point on the cloth.
     */
    aimAtPoint(cueBallPosition, targetPoint) {

        _dir.set(
            targetPoint.x - cueBallPosition.x,
            0,
            targetPoint.z - cueBallPosition.z
        );

        if (_dir.lengthSq() < 1e-8) {
            return this.direction;
        }

        this.direction.copy(_dir).normalize();

        return this.direction;

    }

    setAngle(radians) {

        this.direction.set(
            Math.sin(radians),
            0,
            Math.cos(radians)
        ).normalize();

        return this.direction;

    }

    getAngle() {

        return Math.atan2(
            this.direction.x,
            this.direction.z
        );

    }

    // --------------------------------------------------------
    // Prediction
    // --------------------------------------------------------

    /**
     * Earliest ball the cue ball would touch travelling along
     * the aim direction.
     *
     * Swept-sphere against sphere: with the cue ball centre at
     * `o` moving along unit `d`, and a target centre `c`, they
     * touch when |o + t*d - c| = 2r. Substituting and solving
     * the quadratic gives the first contact distance directly.
     *
     * @param {{x,y,z}} cueBallPosition
     * @param {PoolBall[]} balls - excluding the cue ball
     */
    predict(cueBallPosition, balls) {

        _origin.set(
            cueBallPosition.x,
            GUIDE_Y,
            cueBallPosition.z
        );

        _dir.copy(this.direction);

        const contactRadius = BALL_RADIUS * 2;

        let best = null;
        let bestDistance = Infinity;

        for (const ball of balls) {

            const p = ball.getPosition();

            _m.set(
                p.x - _origin.x,
                0,
                p.z - _origin.z
            );

            // Projection of the target onto the aim ray.
            const b = _m.dot(_dir);

            // Behind the cue ball: cannot be hit going forward.
            if (b <= 0) {
                continue;
            }

            const c =
                _m.lengthSq() -
                contactRadius * contactRadius;

            const disc = b * b - c;

            if (disc < 0) {
                // Ray passes wide of this ball.
                continue;
            }

            const t = b - Math.sqrt(disc);

            if (t < 0 || t >= bestDistance) {
                continue;
            }

            bestDistance = t;
            best = ball;

        }

        if (!best) {

            this.prediction.ball = null;
            this.prediction.distance = this._distanceToCushion(
                _origin
            );

            return this.prediction;

        }

        // Cue ball centre at the moment of contact.
        _ghost.copy(_origin).addScaledVector(_dir, bestDistance);

        const p = best.getPosition();

        // The struck ball leaves along the line of centres -
        // this is the cut angle, and the reason the ghost ball
        // is the correct thing to aim with.
        _objectDir.set(
            p.x - _ghost.x,
            0,
            p.z - _ghost.z
        ).normalize();

        this.prediction.ball = best;
        this.prediction.distance = bestDistance;
        this.prediction.ghost.copy(_ghost);
        this.prediction.objectDirection.copy(_objectDir);

        return this.prediction;

    }

    /**
     * Distance from a point to the cushion it is aimed at, so
     * the guide stops at the rail rather than running off the
     * table. Bank prediction is deliberately not implemented
     * yet.
     */
    _distanceToCushion(origin) {

        const halfWidth = TABLE.PLAY_WIDTH / 2 - BALL_RADIUS;
        const halfLength = TABLE.PLAY_LENGTH / 2 - BALL_RADIUS;

        let distance = Infinity;

        if (Math.abs(_dir.x) > 1e-6) {

            const limit = _dir.x > 0 ? halfWidth : -halfWidth;

            distance = Math.min(
                distance,
                (limit - origin.x) / _dir.x
            );

        }

        if (Math.abs(_dir.z) > 1e-6) {

            const limit = _dir.z > 0 ? halfLength : -halfLength;

            distance = Math.min(
                distance,
                (limit - origin.z) / _dir.z
            );

        }

        return Math.max(0, distance);

    }

    // --------------------------------------------------------
    // Guides
    // --------------------------------------------------------

    setVisible(visible) {

        this.visible = visible;
        this.group.visible = visible;

    }

    /**
     * Positions the guides. Call after predict().
     */
    updateGuides(cueBallPosition) {

        if (!this.visible) {
            return;
        }

        _origin.set(
            cueBallPosition.x,
            GUIDE_Y,
            cueBallPosition.z
        );

        const distance = Math.max(
            0.001,
            Math.min(this.prediction.distance, 40)
        );

        // Orient the travel line along the aim direction.
        _quat.setFromUnitVectors(
            new THREE.Vector3(0, 0, 1),
            _dir.copy(this.direction)
        );

        this.line.position.copy(_origin);
        this.line.quaternion.copy(_quat);
        this.line.scale.set(1, 1, distance);

        const hasBall = this.prediction.ball !== null;

        this.ghost.visible = hasBall;
        this.contactRing.visible = hasBall;
        this.objectLine.visible = hasBall;

        if (!hasBall) {
            return;
        }

        _ghost.copy(this.prediction.ghost);

        this.ghost.position.copy(_ghost);

        this.contactRing.position.set(
            _ghost.x,
            0.004,
            _ghost.z
        );

        _quat.setFromUnitVectors(
            new THREE.Vector3(0, 0, 1),
            _objectDir.copy(this.prediction.objectDirection)
        );

        const p = this.prediction.ball.getPosition();

        _mid.set(p.x, GUIDE_Y, p.z);

        this.objectLine.position.copy(_mid);
        this.objectLine.quaternion.copy(_quat);
        this.objectLine.scale.set(1, 1, 1.1);

    }

    dispose() {

        this.scene.remove(this.group);

        for (const geometry of this._geometries) {
            geometry.dispose();
        }

        for (const material of this._materials) {
            material.dispose();
        }

        this._geometries.length = 0;
        this._materials.length = 0;

    }

}

export { _up };
