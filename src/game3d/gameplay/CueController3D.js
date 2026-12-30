import * as THREE from "three";

import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

// ============================================================
// CUE CONTROLLER
// ============================================================
//
// A real 3D cue - butt, shaft, ferrule, leather tip and metal
// collars - built procedurally with LatheGeometry, plus the
// pullback/strike/follow-through animation.
//
// Entirely visual. This class never touches a rigid body: the
// impulse is applied by ShotController3D at the moment the
// strike animation reports contact. If the cue applied force
// itself, a dropped frame during the animation would change the
// shot, which is exactly the kind of non-determinism that makes
// a pool game feel unfair.
//
// Real cue: ~1.47m. At 0.2646 m per world unit that is ~5.56
// units, so the proportions below are life-size for the table.

export const CUE = Object.freeze({
    // A regulation cue is ~1.45m, which at 0.2646 m/unit is 5.48
    // units - over half the table's length. Rendered at that size
    // in a near-top-down view it dominates the frame and reads as
    // a beam laid across the table. Scaled to ~1.1m equivalent:
    // still unmistakably a cue, no longer the main object on
    // screen. Physical length has no effect on the shot, which is
    // driven entirely by ShotController.
    // Step420C (Sir issue 10): 4.2 -> 3.5 and pullback 0.95 ->
    // 0.65, so the butt stays on screen instead of running ~40px
    // past the edge; the butt also fades (CueSkin alpha ramp).
    LENGTH: 3.5,

    BUTT_RADIUS: 0.055,
    GRIP_RADIUS: 0.050,
    SHAFT_RADIUS: 0.030,
    FERRULE_RADIUS: 0.026,
    TIP_RADIUS: 0.025,

    // Gap between the leather tip and the ball SURFACE at the
    // moment of contact. Positive by construction, which is what
    // guarantees the tip can never penetrate the ball: every
    // offset in the stroke is measured outward from
    // BALL_RADIUS + offset, and the strike eases offset down to
    // this value rather than to zero.
    CUE_TIP_GAP: 0.025,

    // Where the tip sits while the player is aiming.
    CUE_STRIKE_DISTANCE: 0.035,

    // Where the cue parks between shots.
    CUE_REST_DISTANCE: 0.12,

    // How far back the cue draws before striking, at full power.
    CUE_PULLBACK_DISTANCE: 0.65,

    // How far past the ball the cue continues after contact.
    CUE_FOLLOW_THROUGH: 0.12,

    // Animation timings, seconds.
    PULLBACK_TIME: 0.28,
    // Beat at the top of the backswing. Without it the stroke
    // reads as one continuous sweep; the pause is what makes it
    // look like a deliberate shot.
    PAUSE_TIME: 0.09,
    STRIKE_TIME: 0.065,
    RECOVER_TIME: 0.34,

    // Butt raised, as a player holds it. Also functional: at
    // this angle the shaft clears the rail top (y 0.34) roughly
    // one unit back from the ball, so the cue rides over the
    // rail instead of through it.
    ELEVATION_DEGREES: 7,

    // Step424C (Sir: cue tail past rail/screen edge): the butt
    // CENTRE may not pass these world limits while aiming or
    // stroking. They are the outer rail edge (play/2 + rail
    // 0.5 + frame 0.1 = x 3.0, z 5.4) less a 0.1 inset, so the
    // butt cap (skin radius ~0.072) also stays on the rail and
    // therefore on screen in both presentations - the fitted
    // table never leaves the safe area. Step427A: the drawn cue
    // is CLIPPED at that limit (see _applyTransform), never
    // axis-scaled - sections keep their true lengths/radii and
    // the tail simply ends at the rail with a cap disc. The
    // tip, aim and power never move.
    BUTT_LIMIT_X: 2.9,
    BUTT_LIMIT_Z: 5.3,

    // Shortest drawn cue, when the ball hugs a cushion and the
    // player aims straight in: still a readable stub behind
    // the tip rather than a vanishing stick.
    MIN_VISIBLE_LENGTH: 0.62, // Step452B readable stub at rail

    // Step488: the floor above is a WISH, the rail cap is
    // hard. At a cushion the rail only leaves ~0.48 behind
    // the tip, so flooring at 0.62 pushed the butt centre to
    // x 3.04 - past the outer rail (3.0) and off the fitted
    // table on screen (Step424C 2e/2k, Step427A 8a). The cap
    // wins whenever it leaves at least this much stub; only
    // a full pullback with the tip already at/past the rail
    // (rail length < stub) draws this minimum so the cue
    // never vanishes mid-charge, with bounded overshoot.
    MIN_STUB_LENGTH: 0.30
});

/**
 * Step488: lathe profile radius at fraction v of the cue
 * (0 = butt, 1 = tip), interpolated between the _build()
 * profile points. The clip cap disc must match the shaft
 * cross-section at the cut: the old bucket radii understated
 * the taper (v 0.31 drew a 0.037 cap over a 0.049 shaft),
 * leaving a visible hole ring around the cap.
 */
export function cueProfileRadius(v) {

    const profile = [
        [0, CUE.BUTT_RADIUS],
        [0.02, CUE.BUTT_RADIUS],
        [0.06, CUE.GRIP_RADIUS],
        [0.30, CUE.GRIP_RADIUS],
        [0.46, CUE.SHAFT_RADIUS * 1.22],
        [0.74, CUE.SHAFT_RADIUS],
        [0.96, CUE.FERRULE_RADIUS],
        [1, CUE.TIP_RADIUS]
    ];

    const t = Math.max(0, Math.min(1, v));

    for (let i = 1; i < profile.length; i += 1) {
        if (t <= profile[i][0]) {
            const [v0, r0] = profile[i - 1];
            const [v1, r1] = profile[i];
            return r0 + (r1 - r0) * (t - v0) / (v1 - v0);
        }
    }

    return CUE.TIP_RADIUS;

}

/**
 * Step424C: the longest cue that can be DRAWN from `tip` back
 * along -aimDir without the butt centre leaving the rail
 * rectangle (|x| <= BUTT_LIMIT_X, |z| <= BUTT_LIMIT_Z), capped
 * at the full LENGTH. Pure: tip {x,z}, aimDir unit {x,z} in
 * the cloth plane. The elevation foreshortens the cloth-plane
 * reach by cos(ELEVATION), which is accounted for here, so
 * the returned length is along the cue axis itself.
 *
 * Why clipping, not moving or scaling: the tip must stay
 * exactly BALL_RADIUS + offset behind the ball or aim/power
 * read wrong, and a fixed shorter cue (Step420C 4.2 -> 3.5)
 * still ran 0.65 past the rail at the break and ~2.9 past it
 * with the ball on a cushion aiming in. Step424C axis-scaled
 * the group, which squashed butt/shaft/ferrule/tip to 9-13%
 * of their lengths at a cushion - a peg, not a cue (Step427A
 * audit). Clipping at the rail limit keeps the visible
 * section true-scale; only the tail past the rail is cut,
 * continuously as the aim swings, so there is no pop.
 */
export function cueRailLength(tip, aimDir) {

    const reach = Math.cos(
        THREE.MathUtils.degToRad(CUE.ELEVATION_DEGREES));

    let length = CUE.LENGTH;

    const axes = [
        [tip.x, aimDir.x, CUE.BUTT_LIMIT_X],
        [tip.z, aimDir.z, CUE.BUTT_LIMIT_Z]
    ];

    for (const [tipAt, dirAt, limit] of axes) {

        // Butt coordinate: tipAt - length * reach * dirAt.
        // |butt| <= limit bounds length from above on the side
        // the butt travels toward; the other side is already
        // satisfied because the tip itself is inside the rail
        // (ball centre within the play area, tip one ball
        // radius + offset behind it).
        if (dirAt > 1e-9) {
            length = Math.min(length,
                (tipAt + limit) / (reach * dirAt));
        } else if (dirAt < -1e-9) {
            length = Math.min(length,
                (limit - tipAt) / (reach * -dirAt));
        }

    }

    // Step488 floor/cap: the rail cap is hard - the visible
    // butt (centre at the limit, plus its cap radius, inside
    // the 0.1 inset) never leaves the rail rectangle. The
    // 0.62 floor only applies where the rail leaves room
    // for it; below MIN_STUB_LENGTH (tip drawn back to the
    // rail on a full charge) the stub floor keeps a short
    // cue drawn instead of none.
    return length >= CUE.MIN_STUB_LENGTH
        ? Math.min(CUE.LENGTH, length)
        : CUE.MIN_STUB_LENGTH;

}

const PHASE = Object.freeze({
    IDLE: "IDLE",
    PULLING: "PULLING",
    PAUSED: "PAUSED",
    STRIKING: "STRIKING",
    FOLLOWING: "FOLLOWING",
    RECOVERING: "RECOVERING"
});

const _dir = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _tip = new THREE.Vector3();
const _toTip = new THREE.Vector3();
const _axis = new THREE.Vector3(0, 1, 0);

function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
}

function easeInQuart(t) {
    return t * t * t * t;
}

export default class CueController3D {

    constructor(scene) {

        this.scene = scene;

        this.group = new THREE.Group();
        this.group.name = "Cue";

        this._geometries = [];
        this._materials = [];

        this._build();

        this.scene.add(this.group);
        // Cap is a scene sibling, not a group child: CueSkin
        // hides/restores group children, and the cap must
        // survive skinning (Step427A).
        if (this._cap) this.scene.add(this._cap);
        // Step450B (Sir: cue sometimes UNDER board/rail during
        // shot): at 7deg elevation the shaft centre is below
        // rail top (y~0.34) for ~1.9 units behind the tip, so
        // near a cushion the rail/board depth-occluded the cue
        // mid-shot. The cue is the player's hand: it always
        // renders ABOVE board/rail/balls (renderOrder 950,
        // depthTest/Write off; butt clip plane still applies).
        // Enforced again in _applyTransform so a later CueSkin
        // mesh inherits it.
        this._enforceAboveBoard();

        this.visible = true;

        this.phase = PHASE.IDLE;
        this.phaseTime = 0;

        // Normalised power the current stroke was started with.
        this.strokePower = 0;

        // Set true for exactly one frame, on the frame contact
        // happens. ShotController polls this.
        this.contactFrame = false;

        // Current offset of the tip behind the ball surface.
        this.offset = CUE.CUE_REST_DISTANCE;

        // Step469 feathering: practice strokes while the
        // disclosed computer settles (presentation only).
        this._feather = null;

        // Step424C: drawn length after the rail clamp; the
        // full LENGTH until the first _applyTransform().
        this.visibleLength = CUE.LENGTH;

        // Step427A: world-space clip plane at the visible butt
        // (normal = butt->tip axis). Every cue material carries
        // it; Pool3D enables renderer.localClippingEnabled.
        this.clipPlane = new THREE.Plane(
            new THREE.Vector3(0, 0, 1), 1e6);
        this._clipApplied = false;

        this.aimDirection = new THREE.Vector3(0, 0, -1);
        this.ballPosition = new THREE.Vector3();

        // Anchor captured at startStroke(). While a stroke is
        // running these - not the live cue-ball position - drive
        // the cue transform.
        this.strokeAnchor = new THREE.Vector3();
        this.strokeAim = new THREE.Vector3(0, 0, -1);

    }

    // --------------------------------------------------------
    // Geometry
    // --------------------------------------------------------

    _track(geometry, material) {

        this._geometries.push(geometry);
        this._materials.push(material);

    }

    _build() {

        const L = CUE.LENGTH;

        // Lathe profile from butt (y=0) to tip (y=L). A single
        // revolved profile gives the continuous taper a stack of
        // cylinders cannot.
        const points = [
            new THREE.Vector2(0, 0),
            new THREE.Vector2(CUE.BUTT_RADIUS, 0),
            new THREE.Vector2(CUE.BUTT_RADIUS, L * 0.02),
            new THREE.Vector2(CUE.GRIP_RADIUS, L * 0.06),
            new THREE.Vector2(CUE.GRIP_RADIUS, L * 0.30),
            new THREE.Vector2(CUE.SHAFT_RADIUS * 1.22, L * 0.46),
            new THREE.Vector2(CUE.SHAFT_RADIUS, L * 0.74),
            new THREE.Vector2(CUE.FERRULE_RADIUS, L * 0.96)
        ];

        const bodyGeometry = new THREE.LatheGeometry(
            points,
            20
        );

        // Butt is dark stained hardwood, shaft pale maple. Two
        // materials on one lathe would need group splitting, so
        // the butt wrap is a separate short sleeve instead.
        const shaftMaterial = new THREE.MeshStandardMaterial({
            color: 0xd9b787,
            roughness: 0.34,
            metalness: 0.04
        });

        const body = new THREE.Mesh(bodyGeometry, shaftMaterial);

        body.castShadow = true;

        this.group.add(body);
        this._track(bodyGeometry, shaftMaterial);

        // ---- butt wrap ----
        const wrapGeometry = new THREE.CylinderGeometry(
            CUE.BUTT_RADIUS * 1.02,
            CUE.GRIP_RADIUS * 1.02,
            L * 0.28,
            20
        );

        const wrapMaterial = new THREE.MeshStandardMaterial({
            color: 0x2e140c,
            roughness: 0.5,
            metalness: 0.06,
            // Butt fade (issue 10) for the unskinned stick; the
            // skin carries its own alpha ramp.
            transparent: true,
            opacity: 0.55
        });

        const wrap = new THREE.Mesh(wrapGeometry, wrapMaterial);

        wrap.position.y = L * 0.16;
        wrap.castShadow = true;

        this.group.add(wrap);
        this._track(wrapGeometry, wrapMaterial);

        // ---- metal collars ----
        const ringMaterial = new THREE.MeshStandardMaterial({
            color: 0xc8c2b2,
            roughness: 0.25,
            metalness: 0.92
        });

        const ringGeometry = new THREE.CylinderGeometry(
            1, 1, 1, 20
        );

        this._track(ringGeometry, ringMaterial);

        // [radius, height, y]
        const rings = [
            [CUE.GRIP_RADIUS * 1.06, 0.035, L * 0.30],
            [CUE.SHAFT_RADIUS * 1.30, 0.028, L * 0.455],
            [CUE.FERRULE_RADIUS * 1.10, 0.018, L * 0.955]
        ];

        for (const [r, h, y] of rings) {

            const ring = new THREE.Mesh(
                ringGeometry,
                ringMaterial
            );

            ring.scale.set(r, h, r);
            ring.position.y = y;

            ring.castShadow = true;

            this.group.add(ring);

        }

        // ---- ferrule ----
        const ferruleGeometry = new THREE.CylinderGeometry(
            CUE.FERRULE_RADIUS,
            CUE.FERRULE_RADIUS,
            L * 0.028,
            20
        );

        const ferruleMaterial = new THREE.MeshStandardMaterial({
            color: 0xf4f1e6,
            roughness: 0.22,
            metalness: 0.02
        });

        const ferrule = new THREE.Mesh(
            ferruleGeometry,
            ferruleMaterial
        );

        ferrule.position.y = L * 0.978;
        ferrule.castShadow = true;

        this.group.add(ferrule);
        this._track(ferruleGeometry, ferruleMaterial);

        // ---- leather tip ----
        const tipGeometry = new THREE.CylinderGeometry(
            CUE.TIP_RADIUS * 0.92,
            CUE.TIP_RADIUS,
            L * 0.012,
            20
        );

        const tipMaterial = new THREE.MeshStandardMaterial({
            color: 0x2f4a7a,
            roughness: 0.85,
            metalness: 0.0
        });

        const tip = new THREE.Mesh(tipGeometry, tipMaterial);

        tip.position.y = L * 0.998;

        this.group.add(tip);
        this._track(tipGeometry, tipMaterial);

        // Step427A: cap disc closing the clipped tail. It sits
        // at the group origin (the visible butt) and is scaled
        // to the profile radius at the cut; hidden at full
        // length, where the real butt cap shows.
        const capGeometry = new THREE.CircleGeometry(1, 20);
        const capMaterial = new THREE.MeshStandardMaterial({
            color: 0x2e140c, roughness: 0.5, metalness: 0.06,
            side: THREE.DoubleSide,
            // Step455C: the cap closes a FADED cut (below), so
            // it fades with it instead of a hard dark disc.
            transparent: true, opacity: 0.4
        });
        this._cap = new THREE.Mesh(capGeometry, capMaterial);
        this._cap.name = "cue-clip-cap";
        this._cap.visible = false;
        this._capWanted = false;
        this._track(capGeometry, capMaterial);

        // The lathe is built along +Y with the tip at the top.
        // Rotate so the cue lies along -Z, then aiming is a
        // single Y rotation.
        this.group.rotation.order = "YXZ";

    }

    // --------------------------------------------------------
    // Placement
    // --------------------------------------------------------

    /** Step450B: cue always above board/rail (see constructor). */
    _enforceAboveBoard() {

        const apply = (node) => {
            if (node.isMesh) {
                node.renderOrder = 950;
                const mats = Array.isArray(node.material)
                    ? node.material : [node.material];
                for (const m of mats) {
                    if (m) {
                        m.depthTest = false;
                        m.depthWrite = false;
                    }
                }
            }
        };

        this.group.renderOrder = 950;
        this.group.traverse(apply);
        if (this._cap) {
            apply(this._cap);
        }

    }

    setVisible(visible) {

        this.visible = visible;
        this.group.visible = visible;
        if (this._cap) {
            this._cap.visible = visible && this._capWanted;
        }

    }

    toggleVisible() {
        this.setVisible(!this.visible);
    }

    /**
     * Aims the cue at a ball. Position and rotation only - the
     * cue ball's rigid body is never touched here, which is what
     * guarantees aiming cannot nudge the ball.
     *
     * @param {THREE.Vector3|{x,y,z}} ballPosition
     * @param {THREE.Vector3} aimDirection - unit, in XZ
     */
    aimAt(ballPosition, aimDirection) {

        // ---- A STROKE IS ANCHORED, NOT LIVE ----
        //
        // GameplayScene calls this every frame with the CURRENT
        // cue-ball position. That is right while aiming and wrong
        // the instant the ball starts moving: _applyTransform()
        // rebuilds the cue from ballPosition, so a moving ball
        // dragged the cue along with it and the cue appeared
        // welded to the ball for the whole shot.
        //
        // Once a stroke begins, the anchor captured in
        // startStroke() is the only thing that positions the cue.
        // Nothing is parented, and the cue ball's rigid body is
        // never touched.
        if (this.isStroking()) {
            return;
        }

        this.ballPosition.set(
            ballPosition.x,
            ballPosition.y,
            ballPosition.z
        );

        this.aimDirection.copy(aimDirection);

    }

    /**
     * Rebuilds the cue transform from the current aim direction
     * and stroke offset.
     */
    _applyTransform() {

        // While a stroke runs, the cue is built around the FROZEN
        // anchor. Outside a stroke it tracks the live cue ball.
        const stroking = this.isStroking();

        const anchor = stroking
            ? this.strokeAnchor
            : this.ballPosition;

        _dir.copy(stroking ? this.strokeAim : this.aimDirection)
            .normalize();

        // ---- 1. where the TIP must be ----
        // Directly behind the ball along the aim line, at ball
        // height. `offset` is the stroke position, so this single
        // point drives the whole animation.
        const distance = BALL_RADIUS + this.offset;

        _tip.copy(anchor)
            .addScaledVector(_dir, -distance);

        _tip.y = anchor.y;

        // ---- 2. cue axis ----
        // Butt raised, tip down at the ball, as a player holds
        // it. Previously the sign was inverted and the tip sat
        // ABOVE the butt.
        const elevation = THREE.MathUtils.degToRad(
            CUE.ELEVATION_DEGREES
        );

        // Unit vector pointing butt -> tip.
        _toTip.copy(_dir)
            .multiplyScalar(Math.cos(elevation));

        _toTip.y = -Math.sin(elevation);

        _toTip.normalize();

        // ---- 3. butt position ----
        // The lathe runs butt(y=0) -> tip(y=LENGTH), so the group
        // origin IS the butt and must sit a full cue length back
        // along the axis.
        //
        // This was the bug behind "a huge line across the table":
        // the origin was placed just behind the ball, so the cue
        // extended LENGTH units FORWARD, straight through the
        // ball and out the far side. Measured tip overshoot was
        // 5.17 units.
        //
        // Step427A clip, not squash: group scale stays 1.
        // Children are shifted down-axis by the cut amount so
        // the tip lands exactly where it always did (origin +
        // visibleLength along the axis = _tip) with every
        // section true-scale, and the clip plane at the origin
        // removes the tail that would pass the rail. The skin
        // is a child of this group, so it shifts/clips with the
        // stick it dresses. Charging and the stroke only move
        // _tip via offset, so power telegraphing is unchanged;
        // at the rail limit the butt stays pinned while the
        // tip draws back.
        this.visibleLength = cueRailLength(_tip, _dir);
        const cut = CUE.LENGTH - this.visibleLength;

        this.group.scale.set(1, 1, 1);
        for (const child of this.group.children) {
            if (child.userData.cueBaseY === undefined) {
                child.userData.cueBaseY = child.position.y;
            }
            child.position.y = child.userData.cueBaseY - cut;
            // Clipped tail must not cast a phantom shadow.
            if (child.isMesh) child.castShadow = cut <= 1e-9;
        }
        if (this._cap) {
            this._capWanted = cut > 1e-9;
            this._cap.visible = this.visible && this._capWanted;
            const v = cut / CUE.LENGTH;
            // Step488: true profile radius at the cut (see
            // cueProfileRadius), a hair over so no hole ring
            // shows between cap edge and shaft.
            const r = cueProfileRadius(v) * 1.02;
            this._cap.scale.set(r, r, 1);
        }

        _pos.copy(_tip).addScaledVector(_toTip, -this.visibleLength);

        this.group.position.copy(_pos);

        // Clip plane through the visible butt, keeping the
        // tip side. Attached to every cue material once
        // (skin material included when it appears).
        this.clipPlane.normal.copy(_toTip);
        this.clipPlane.constant = -_toTip.dot(_pos);
        this._enforceAboveBoard();
        this.group.traverse((node) => {
            const m = node.material;
            // Step455C (cue chopped at table edge): the skin's
            // butt-fade alpha ramp is anchored to the ORIGINAL
            // butt (v=0), so a cue clipped at the rail ended at
            // full opacity - a hard chop. Re-anchor the ramp at
            // the cut: alphaMap offset shifts sampled v so the
            // visible butt starts at the ramp's 0.35 and reaches
            // full a quarter-length along, exactly as an
            // unclipped butt reads. Only the skin carries an
            // alphaMap; the plain wrap is already translucent.
            if (m && m.alphaMap) {
                m.alphaMap.offset.y = -cut / CUE.LENGTH;
            }
            if (m && m.clippingPlanes !== undefined &&
                    (!m.clippingPlanes ||
                        !m.clippingPlanes.includes(
                            this.clipPlane))) {
                m.clippingPlanes = [this.clipPlane];
                m.clipShadows = true;
            }
        });

        // ---- 4. orientation ----
        // Map the lathe's local +Y onto the butt->tip axis.
        // Simpler and safer than composing yaw and pitch by hand,
        // which is where the inverted elevation crept in.
        this.group.quaternion.setFromUnitVectors(
            _axis,
            _toTip
        );

        // Cap disc at the visible butt, facing along the axis.
        if (this._cap) {
            this._cap.position.copy(_pos);
            this._cap.quaternion.setFromUnitVectors(
                new THREE.Vector3(0, 0, 1), _toTip);
        }

    }

    /** World-space tip position, for tests and debugging. */
    getTipPosition(out = new THREE.Vector3()) {

        this.group.updateMatrixWorld(true);

        // Children shifted by the cut: tip is visibleLength
        // from the group origin (the visible butt), Step427A.
        return out
            .set(0, this.visibleLength, 0)
            .applyMatrix4(this.group.matrixWorld);

    }

    /** World-space butt position. */
    getButtPosition(out = new THREE.Vector3()) {

        this.group.updateMatrixWorld(true);

        return out.setFromMatrixPosition(this.group.matrixWorld);

    }

    // --------------------------------------------------------
    // Stroke
    // --------------------------------------------------------

    /**
     * Begins the pullback. Contact is reported later, via
     * contactFrame, once the strike animation reaches the ball.
     *
     * @param {number} power - normalised 0..1
     */
    startStroke(power) {
        this._feather = null;

        this.strokePower = THREE.MathUtils.clamp(power, 0, 1);

        this.phase = PHASE.PULLING;
        this.phaseTime = 0;

        this.contactFrame = false;

        // Freeze the anchor for the duration of the stroke. From
        // here until the stroke ends, aimAt() is ignored, so the
        // cue swings through the position the ball occupied when
        // the player committed - not wherever it has since gone.
        this.strokeAnchor.copy(this.ballPosition);
        this.strokeAim.copy(this.aimDirection);

    }

    isStroking() {
        return this.phase !== PHASE.IDLE;
    }

    /**
     * Abandons a stroke in flight without reporting contact.
     *
     * Needed when an authoritative sync lands mid-stroke: the
     * board has just been reset to the server's state, and a cue
     * that is still swinging would reach the ball a few frames
     * later and apply a fresh impulse to a position the server
     * already considers final.
     *
     * Deliberately does NOT fire contactFrame - that is the whole
     * point. Nothing else about the cue is duplicated.
     */
    cancelStroke() {

        this.phase = PHASE.IDLE;
        this.phaseTime = 0;
        this.strokePower = 0;
        this.contactFrame = false;

        // Release the anchor. Leaving it set would let a stale
        // position drive the next stroke if one began before
        // aimAt() ran again.
        this.strokeAnchor.set(0, 0, 0);
        this.strokeAim.set(0, 0, -1);

    }

    /**
     * Practice strokes (feathering) while aiming: the cue
     * draws back and returns 2-3 times, amplitude growing
     * slightly, settling to rest before the real stroke.
     * Presentation only - tip never reaches the ball,
     * aim/power untouched. Cancelled by startStroke().
     */
    setFeather(durationSec, amplitude = 0.18, cycles = 3) {
        const dur = Math.max(0.15, Math.min(1.6, durationSec || 0));
        this._feather = {
            t: 0, dur,
            amp: Math.max(0.04, Math.min(0.4, amplitude)),
            cycles: Math.max(1, Math.min(4, cycles | 0))
        };
    }

    /**
     * @param {number} delta - seconds
     */
    update(delta) {

        this.contactFrame = false;

        if (this.phase !== PHASE.IDLE) {

            this.phaseTime += delta;

        }

        switch (this.phase) {

            case PHASE.IDLE: {

                if (this._feather) {
                    // Feathering practice strokes: smooth
                    // back-and-return, last return settles
                    // exactly to the strike distance.
                    const f = this._feather;
                    f.t += delta;
                    const k = Math.min(1, f.t / f.dur);
                    const wave = 0.5 - 0.5 * Math.cos(
                        2 * Math.PI * f.cycles * k);
                    this.offset = CUE.CUE_STRIKE_DISTANCE +
                        f.amp * wave * (0.55 + 0.45 * k) *
                        (1 - k * k * 0.85);
                    if (k >= 1) {
                        this._feather = null;
                        this.offset = CUE.CUE_STRIKE_DISTANCE;
                    }
                } else {
                    // Rest just off the ball while aiming.
                    this.offset = THREE.MathUtils.lerp(
                        this.offset,
                        CUE.CUE_STRIKE_DISTANCE,
                        1 - Math.exp(-12 * delta)
                    );
                }

                break;

            }

            case PHASE.PULLING: {

                const t = Math.min(
                    1,
                    this.phaseTime / CUE.PULLBACK_TIME
                );

                // Draw further back for a harder shot - the
                // stroke length telegraphs the power.
                const back =
                    CUE.CUE_STRIKE_DISTANCE +
                    CUE.CUE_PULLBACK_DISTANCE *
                    (0.25 + 0.75 * this.strokePower);

                this.offset = THREE.MathUtils.lerp(
                    CUE.CUE_STRIKE_DISTANCE,
                    back,
                    easeOutCubic(t)
                );

                if (t >= 1) {

                    this.phase = PHASE.PAUSED;
                    this.phaseTime = 0;
                    this.strikeFrom = this.offset;

                }

                break;

            }

            case PHASE.PAUSED: {

                // Held at the top of the backswing. Offset is
                // left untouched so the cue is perfectly still.
                if (this.phaseTime >= CUE.PAUSE_TIME) {

                    this.phase = PHASE.STRIKING;
                    this.phaseTime = 0;

                }

                break;

            }

            case PHASE.STRIKING: {

                const t = Math.min(
                    1,
                    this.phaseTime / CUE.STRIKE_TIME
                );

                // Accelerating into the ball, not linear.
                // Eases to CUE_TIP_GAP, never to 0: at 0 the
                // leather would be exactly tangent to the ball
                // and any float error puts it inside.
                this.offset = THREE.MathUtils.lerp(
                    this.strikeFrom,
                    CUE.CUE_TIP_GAP,
                    easeInQuart(t)
                );

                if (t >= 1) {

                    this.offset = CUE.CUE_TIP_GAP;

                    // Exactly one frame of contact. The impulse
                    // is applied by ShotController when it sees
                    // this flag, so it can never double-fire.
                    this.contactFrame = true;

                    this.phase = PHASE.FOLLOWING;
                    this.phaseTime = 0;

                }

                break;

            }

            case PHASE.FOLLOWING: {

                const t = Math.min(
                    1,
                    this.phaseTime / (CUE.STRIKE_TIME * 1.6)
                );

                // Continues past the contact point. Visual
                // only - no second impulse is applied.
                // Swings forward from the contact gap, but is
                // floored at a small positive value so the tip
                // still never reaches the ball surface.
                const swing =
                    CUE.CUE_FOLLOW_THROUGH *
                    Math.sin(t * Math.PI) *
                    (0.4 + 0.6 * this.strokePower);

                this.offset = Math.max(
                    CUE.CUE_TIP_GAP * 0.35,
                    CUE.CUE_TIP_GAP - swing
                );

                if (t >= 1) {

                    this.phase = PHASE.RECOVERING;
                    this.phaseTime = 0;
                    this.recoverFrom = this.offset;

                }

                break;

            }

            case PHASE.RECOVERING: {

                const t = Math.min(
                    1,
                    this.phaseTime / CUE.RECOVER_TIME
                );

                this.offset = THREE.MathUtils.lerp(
                    this.recoverFrom,
                    CUE.CUE_REST_DISTANCE,
                    easeOutCubic(t)
                );

                if (t >= 1) {

                    this.phase = PHASE.IDLE;
                    this.phaseTime = 0;

                }

                break;

            }

            default:
                break;

        }

        this._applyTransform();

    }

    dispose() {

        this.scene.remove(this.group);
        if (this._cap) this.scene.remove(this._cap);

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

export { PHASE as CUE_PHASE };
