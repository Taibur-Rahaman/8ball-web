import * as THREE from "three";

import { TABLE, pocketPositions } from "../table/PoolTable.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";
import { GUIDE_LEVELS } from "../../../shared/venue/venueRules.js";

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

// ============================================================
// AIM PREVIEW (WS6, 2026-12-12)
// ============================================================
//
// The guide used to stop at the first contact: a travel line,
// a ghost ball, and a short stub for the object ball. The
// player could not see what the CUE ball does after the hit,
// and could not see which pocket the object ball is heading
// for. predict() now also returns both.
//
// ---- POCKET PREVIEW, AND THE 2026-12-07 CALL IT REVERSES ----
// An earlier owner call (see AimGuideSkin.js) removed the line
// into the pocket because it made every pot a confirmation
// before the cue moved. This workstream's brief (§11) orders
// the pocket highlight back, as an aim preview. It is therefore
// implemented, default ON, behind ONE named flag -
// POCKET_PREVIEW_DEFAULT - so the owner can switch it off with
// a single change if the 7 Dec call stands. The highlight is a
// ring on the pocket, not a line drawn into it, and the object
// line itself is still the short stub: the preview says which
// pocket, it does not draw the ball's whole path there.
//
// ---- THE CUE BALL AFTER CONTACT ----
// For equal-mass elastic balls the cue ball leaves along the
// tangent: v - (v.n)n, where n is the line of centres. That is
// cueAfterContact() below, a pure function of the aim, the
// object direction and the english: follow (englishY > 0)
// bends the departure toward the object ball's line, draw
// bends it back the other way. The guide is an aid, not a
// simulation - ClothContact decides the real outcome - but it
// is a DETERMINISTIC aid: the same aim + english always draws
// the same preview.

/** Step420C (Sir issue 7): pocket preview OFF - no target-pocket
 * ring while aiming/moving the cue. The called pocket itself is
 * unchanged (shot controller + server); only this aim ring goes.
 * One flag still switches it back on if Sir ever wants it. */
export const POCKET_PREVIEW_DEFAULT = false;

/** How far off the pocket's centre line a shot may be and still count as aimed at that pocket. */
export const POCKET_AIM_TOLERANCE = 0.30;

/** How far follow/draw bends the cue ball's departure from the pure tangent, as a fraction of the line of centres. */
export const ENGLISH_AFTER_BEND = 0.5;

// ============================================================
// VENUE STRICTNESS GUIDE LADDER (§5, config-disabled)
// ============================================================
//
// venueRules() (shared/venue/venueRules.js) decides the
// level from the entry fee; this controller only renders
// it. The default is "full" and, while the platform config
// is null (the shipped state), every venue is "full" - the
// rendering below is then exactly what it always was.
//
//   full     cue line to contact + ghost + contact ring +
//            object line + cue-after line + pocket ring
//   short    cue line capped at SHORT_GUIDE_MAX_LENGTH +
//            ghost + contact ring; no object / after /
//            pocket preview
//   cue-only the cue line alone, full length to contact;
//            no ghost, ring, object, after or pocket
//   none     no guide meshes at all (aim direction still
//            tracked; prediction still computed for the
//            shot itself, it is just not drawn)

/** Cap on the cue line at the "short" guide level, table units. */
export const SHORT_GUIDE_MAX_LENGTH = 1.2;

/** Step488: object-ball stub, and how far it may stretch
 * toward a pocket it is actually heading for. The fixed
 * 1.1 stub stopped short of a near pocket (the pot read as
 * unconfirmed) and ran through the cushion when the object
 * ball sat close to a rail. Now: extend to the pocket
 * centre when the pocket is within OBJECT_STUB_MAX_LENGTH,
 * otherwise clamp at the cushion face. */
export const OBJECT_STUB_LENGTH = 1.1;
export const OBJECT_STUB_MAX_LENGTH = 2.4;

/** Step488: aim targets inside the cue ball are a dead
 * zone - a fingertip resting on/near the ball must not
 * flip the aim to whatever side of the centre it lands. */
export const AIM_DEAD_ZONE = BALL_RADIUS;

/**
 * Step488: drawn length of a direction stub from `from`
 * along unit `direction`: `want`, extended to
 * `pocketDistance` when a pocket lies within the extension
 * cap, and never past the cushion face (play boundary)
 * unless the extension target is the pocket itself, whose
 * centre sits on that boundary.
 */
export function stubLength(from, direction, want,
    pocketDistance = Infinity) {

    const extend = Number.isFinite(pocketDistance) &&
        pocketDistance > want &&
        pocketDistance <= OBJECT_STUB_MAX_LENGTH;

    let length = extend ? pocketDistance : want;

    if (!extend) {
        // Clamp at the cushion face so the stub never draws
        // through a rail it is not potting into.
        const halfW = TABLE.PLAY_WIDTH / 2;
        const halfL = TABLE.PLAY_LENGTH / 2;
        let toCushion = Infinity;
        if (Math.abs(direction.x) > 1e-9) {
            toCushion = Math.min(toCushion,
                ((direction.x > 0 ? halfW : -halfW) - from.x) /
                direction.x);
        }
        if (Math.abs(direction.z) > 1e-9) {
            toCushion = Math.min(toCushion,
                ((direction.z > 0 ? halfL : -halfL) - from.z) /
                direction.z);
        }
        length = Math.min(length, Math.max(0, toCushion));
    }

    return Math.max(0, length);

}

/**
 * Cue-ball departure after contact, as a pure function.
 *
 * @param {{x:number, z:number}} direction - aim, unit
 * @param {{x:number, z:number}} objectDirection - line of centres, unit
 * @param {number} [englishY] - vertical tip offset, -1..1
 * @returns {{x:number, z:number, speed:number}} unit departure
 *   (or 0,0 when the cue ball stops dead), and the fraction of
 *   the incoming speed it keeps
 */
export function cueAfterContact(direction, objectDirection, englishY = 0) {

    const along = direction.x * objectDirection.x +
        direction.z * objectDirection.z;

    // Tangent part of the incoming velocity.
    let x = direction.x - along * objectDirection.x;
    let z = direction.z - along * objectDirection.z;

    // Follow carries the cue ball forward along the object
    // ball's line, draw pulls it back: a bend, not a teleport.
    const bend = (Number.isFinite(englishY) ? englishY : 0) *
        ENGLISH_AFTER_BEND;

    x += bend * objectDirection.x;
    z += bend * objectDirection.z;

    const length = Math.hypot(x, z);

    if (length < 1e-6) {
        return { x: 0, z: 0, speed: 0 };
    }

    // Speed kept is the tangent share, sin of the cut angle;
    // the bend trades a little of it for the follow/draw.
    const speed = Math.max(
        0,
        Math.min(1, Math.sqrt(Math.max(0, 1 - along * along)))
    );

    return { x: x / length, z: z / length, speed };

}

/**
 * Which pocket, if any, the object ball is heading for.
 *
 * Pure geometry: from the object ball along its direction, the
 * first pocket whose centre lies within POCKET_AIM_TOLERANCE of
 * the line. A shot aimed between two pockets names neither.
 *
 * @param {{x:number, z:number}} from - object ball centre
 * @param {{x:number, z:number}} direction - object direction, unit
 * @returns {{index:number, distance:number}|null}
 */
export function pocketForShot(from, direction) {

    let best = null;
    let bestAlong = Infinity;

    for (const [index, pocket] of pocketPositions().entries()) {

        const wx = pocket.x - from.x;
        const wz = pocket.z - from.z;

        const along = wx * direction.x + wz * direction.z;

        if (along <= 0 || along >= bestAlong) {
            continue;
        }

        const lateral = Math.hypot(
            wx - direction.x * along,
            wz - direction.z * along
        );

        if (lateral > POCKET_AIM_TOLERANCE) {
            continue;
        }

        bestAlong = along;
        best = { index, distance: along };

    }

    return best;

}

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
            objectDirection: new THREE.Vector3(),
            // WS6: cue ball after contact, and the pocket the
            // object ball is heading for (null when none).
            cueAfterDirection: new THREE.Vector3(),
            cueAfterSpeed: 0,
            objectPocket: null,
            objectPocketDistance: Infinity
        };

        // WS6: english for this aim, so the after-contact guide
        // bends with the spin the player has chosen. Set by the
        // gameplay layer alongside the shot controller; centre
        // ball until then.
        this.englishY = 0;

        // WS6: pocket highlight on/off (see POCKET_PREVIEW_DEFAULT).
        this.pocketPreview = POCKET_PREVIEW_DEFAULT;

        // §5 venue strictness: full until a strict profile is
        // handed in via setGuideLevel(). Practice and every
        // venue while the config is disabled stay full.
        this.guideLevel = "full";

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

        // ---- cue ball after contact (WS6) ----
        // Where the cue ball heads once it has struck: a second
        // line starting at the ghost ball, in its own colour so
        // it cannot be read as the object ball's path.
        const afterGeometry = new THREE.CylinderGeometry(
            0.009, 0.009, 1, 6, 1, true
        );

        afterGeometry.rotateX(Math.PI / 2);
        afterGeometry.translate(0, 0, 0.5);

        const afterMaterial = new THREE.MeshBasicMaterial({
            color: 0x9fd8ff,
            transparent: true,
            opacity: 0.7,
            depthWrite: false
        });

        this.cueAfterLine = new THREE.Mesh(
            afterGeometry,
            afterMaterial
        );

        this.cueAfterLine.renderOrder = 2;

        this.group.add(this.cueAfterLine);
        this._track(afterGeometry, afterMaterial);

        // ---- pocket highlight (WS6) ----
        // A ring on the pocket the object ball is heading for.
        // No line is drawn into the pocket: the ring says which
        // one, the stub still says how the ball leaves.
        const pocketGeometry = new THREE.RingGeometry(
            BALL_RADIUS * 1.35,
            BALL_RADIUS * 1.75,
            32
        );

        pocketGeometry.rotateX(-Math.PI / 2);

        const pocketMaterial = new THREE.MeshBasicMaterial({
            color: 0xc6ff5a,
            transparent: true,
            opacity: 0.9,
            depthWrite: false,
            side: THREE.DoubleSide
        });

        this.pocketRing = new THREE.Mesh(
            pocketGeometry,
            pocketMaterial
        );

        this.pocketRing.renderOrder = 3;

        this.group.add(this.pocketRing);
        this._track(pocketGeometry, pocketMaterial);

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

        // Step488 dead zone: inside the cue ball the target
        // direction is fingertip noise, not intent.
        if (_dir.lengthSq() < AIM_DEAD_ZONE * AIM_DEAD_ZONE) {
            return this.direction;
        }

        this.direction.copy(_dir).normalize();

        return this.direction;

    }

    /**
     * Points the break aim at the rack apex (the foot spot).
     *
     * The constructor's (0, 0, -1) only covers a freshly built
     * scene. The scene is reused across practice games, rematches
     * and re-racks, and nothing reset the aim on those paths, so
     * the next break inherited the previous shot's angle and did
     * not point at the rack (live sweep, 15 Dec 2026). Reset and
     * re-rack call this with the cue ball's restored position, so
     * a cue ball placed off-centre behind the head string still
     * aims at the apex, not straight down the table.
     */
    aimAtRack(cueBallPosition) {

        return this.aimAtPoint(cueBallPosition, {
            x: 0,
            z: -TABLE.PLAY_LENGTH / 4
        });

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

            const c =
                _m.lengthSq() -
                contactRadius * contactRadius;

            // Step488 touching ball: balls resting in contact
            // settle a hair INSIDE 2r (c < 0), which made
            // t negative and the ball invisible to predict -
            // no ghost, guide ran through it to the cushion.
            // A touching/overlapping ball in the forward
            // hemisphere is contact at t = 0. Behind the cue
            // ball (b <= 0) it still cannot be hit going
            // forward, touching or not.
            if (b <= 0) {
                continue;
            }

            const disc = b * b - c;

            if (disc < 0) {
                // Ray passes wide of this ball.
                continue;
            }

            const t = c <= 0 ? 0 : b - Math.sqrt(disc);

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
            this.prediction.cueAfterDirection.set(0, 0, 0);
            this.prediction.cueAfterSpeed = 0;
            this.prediction.objectPocket = null;
            this.prediction.objectPocketDistance = Infinity;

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

        // WS6: cue ball after contact, bent by the english the
        // player has chosen; and the pocket the object ball is
        // heading for, if the line is on one.
        const after = cueAfterContact(
            { x: _dir.x, z: _dir.z },
            { x: _objectDir.x, z: _objectDir.z },
            this.englishY
        );

        this.prediction.cueAfterDirection.set(after.x, 0, after.z);
        this.prediction.cueAfterSpeed = after.speed;

        const pocket = pocketForShot(
            { x: p.x, z: p.z },
            { x: _objectDir.x, z: _objectDir.z }
        );

        this.prediction.objectPocket =
            pocket ? pocket.index : null;
        this.prediction.objectPocketDistance =
            pocket ? pocket.distance : Infinity;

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
     * Adopt a venueRules() guide level. An unknown level is
     * refused and the current level kept - a malformed
     * profile must never strip (or restore) assistance by
     * accident.
     *
     * @param {string} level one of GUIDE_LEVELS
     * @returns {boolean} whether the level was adopted
     */
    setGuideLevel(level) {

        if (!GUIDE_LEVELS.includes(level)) {
            return false;
        }

        this.guideLevel = level;
        return true;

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

        const level = this.guideLevel;

        const distance = Math.max(
            0.001,
            Math.min(
                level === "short"
                    ? Math.min(this.prediction.distance,
                        SHORT_GUIDE_MAX_LENGTH)
                    : this.prediction.distance,
                40)
        );

        // "none" draws nothing; the other levels all draw
        // the cue line itself.
        this.line.visible = level !== "none";

        // Orient the travel line along the aim direction.
        _quat.setFromUnitVectors(
            new THREE.Vector3(0, 0, 1),
            _dir.copy(this.direction)
        );

        this.line.position.copy(_origin);
        this.line.quaternion.copy(_quat);
        this.line.scale.set(1, 1, distance);

        const hasBall = this.prediction.ball !== null;

        // Ghost + contact ring survive at full and short;
        // the object line is full-only.
        const showGhost = hasBall &&
            (level === "full" || level === "short");

        this.ghost.visible = showGhost;
        this.contactRing.visible = showGhost;
        this.objectLine.visible = hasBall && level === "full";

        // WS6 guides: the cue ball's departure and the pocket
        // ring. Both follow the same hasBall gate as the ghost:
        // with no ball hit there is no contact to depart from
        // and no pocket to name.
        const after = this.prediction.cueAfterDirection;
        const hasAfter = hasBall && level === "full" &&
            (after.x !== 0 || after.z !== 0);

        this.cueAfterLine.visible = hasAfter;

        const pocketIndex = this.pocketPreview && level === "full"
            ? this.prediction.objectPocket
            : null;

        this.pocketRing.visible =
            hasBall && pocketIndex !== null && pocketIndex !== undefined;

        if (!hasBall || level === "cue-only" || level === "none") {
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
        // Step488: extend to a near pocket, clamp at cushion.
        this.objectLine.scale.set(1, 1, stubLength(
            { x: p.x, z: p.z },
            this.prediction.objectDirection,
            OBJECT_STUB_LENGTH,
            this.prediction.objectPocket !== null
                ? this.prediction.objectPocketDistance
                : Infinity));

        if (hasAfter) {

            _quat.setFromUnitVectors(
                new THREE.Vector3(0, 0, 1),
                _dir.copy(after)
            );

            this.cueAfterLine.position.copy(_ghost);
            this.cueAfterLine.quaternion.copy(_quat);

            // Longer when the cue ball keeps more of its speed:
            // a stun stop is a dot, a thin cut runs on.
            // Step488: clamped at the cushion like the object
            // stub - it drew through the rail near a cushion.
            const afterLength = stubLength(
                { x: _ghost.x, z: _ghost.z },
                after,
                0.25 + 0.75 * this.prediction.cueAfterSpeed);

            this.cueAfterLine.scale.set(1, 1, afterLength);

        }

        if (this.pocketRing.visible) {

            const pockets = pocketPositions();

            const pocket = pockets[pocketIndex];

            this.pocketRing.position.set(
                pocket.x,
                0.004,
                pocket.z
            );

        }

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
