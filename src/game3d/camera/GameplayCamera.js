import * as THREE from "three";

import { TABLE } from "../table/PoolTable.js";

import {
    CameraModes,
    CAMERA_SETTINGS,
    CAMERA_TRANSITION
} from "./CameraModes.js";

// ============================================================
// GAMEPLAY CAMERA
// ============================================================
//
// Drives one PerspectiveCamera between the two gameplay modes.
// Nothing here teleports: mode changes ease over
// CAMERA_TRANSITION seconds, and the follow target is smoothed
// with a frame-rate independent filter so it never snaps.
//
// All working vectors are allocated once. This runs every frame,
// and per-frame Vector3 allocation is the classic way to hand
// the garbage collector a stutter.

// Room around the table when nothing on screen is reserved for the
// HUD (small landscape screens), where the HUD floats over the
// table's edges and needs this air to sit in.
const VIEW_MARGIN = 1.4;

// With a HUD safe area the HUD no longer overlaps the table, so on
// a phone held upright the table fills its column edge to edge, as
// on the design boards. The timber top now runs 0.6 past the cushion
// nose (ARENA), 0.1 a side more than TABLE.RAIL_WIDTH, so 0.2 of
// this is the table itself.
// Step412: extents = play + 2*rail + margin; the timber outer
// edge is play + 2*(rail+0.1), so margin 0.2 makes the fitted
// extent exactly the outer table - it fills the safe-area slot
// edge to edge (was 0.26, a further ~1% shrink).
const SAFE_AREA_MARGIN = 0.2;

// On a wide screen the power bar and the spin control stand at the
// table's ends rather than in a reserved strip, so the table keeps
// enough room around it to clear them.
// Step412: was 1.1, which shrank the wide table ~13% inside
// its insets (1920: dy-35 dw-57 vs the stage-scaled design).
// The wide HUD columns live inside the 116px side insets, so
// the table may fill its slot exactly like portrait/landscape.
const SAFE_AREA_MARGIN_WIDE = 0.2;

// How much of the scene the depth range keeps either side of the
// table: nothing sits more than this far above the cloth, and the
// room is well inside three times it below. Keeping the range tight
// matters once the long top-down lens stands the camera 64 units
// off: with near left at 1 a 16-bit depth buffer could not separate
// the cloth from the overlays lying on it.
const DEPTH_REACH = 20;

const _target = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _tmp = new THREE.Vector3();

function easeInOutCubic(t) {

    return t < 0.5
        ? 4 * t * t * t
        : 1 - Math.pow(-2 * t + 2, 3) / 2;

}

export default class GameplayCamera {

    /**
     * @param {THREE.PerspectiveCamera} camera
     */
    constructor(camera) {

        this.camera = camera;

        // ---- ALWAYS TOP-DOWN ----
        //
        // This defaulted to THREE_D, whose settings carry
        // tiltDegrees: 14 and enable orbit - so gameplay opened on
        // a tilted, swingable view. Device orientation was never
        // involved; the camera simply started angled.
        //
        // TOP_DOWN is tiltDegrees: 0 and followStrength: 0, and
        // both _positionFor() and addOrbit() already ignore orbit
        // outside THREE_D, so defaulting here makes the view
        // straight-down and the orbit input inert without touching
        // the framing, aspect or resize paths.
        this.mode = CameraModes.TOP_DOWN;
        this.previousMode = CameraModes.TOP_DOWN;

        // 0..1 through a mode transition; 1 means settled.
        this.transition = 1;

        this.aspect = 1;

        // Point the camera orbits and looks at.
        this.lookTarget = new THREE.Vector3(0, 0, 0);
        this.smoothedTarget = new THREE.Vector3(0, 0, 0);

        // Rotation around the table's vertical axis, radians.
        // Lets the player swing the 3D view around the cue ball.
        this.orbit = 0;

        this.enabled = true;

        // Table LENGTH must read horizontally on screen.
        //
        // Screen-right is cross(up, viewDir). With up = (0,0,-1)
        // that came out as +X - the table's 4.8 width - so the
        // 9.6 length ran vertically and the table appeared as a
        // tall narrow strip on a landscape monitor, with black
        // bars either side.
        //
        // up = (1,0,0) makes screen-right +Z, so the long axis
        // lies across the screen the way a pool table is always
        // presented.
        this.camera.up.set(1, 0, 0);

        // The HUD's reserved edges, as fractions of the viewport.
        // Zero means the table is framed in the whole canvas.
        this.safe = { top: 0, right: 0, bottom: 0, left: 0 };

        // Where the table sits in that space when one side of it has
        // room to spare: 0 against the left (top) edge, 1 against the
        // right (bottom), 0.5 centred. See setSafeArea.
        this.align = { x: 0.5, y: 0.5 };

        // Forced presentation orientation (§2, 2026-12-15):
        // "portrait" | "landscape" | null. Null derives the
        // branch from the measured aspect, as before; a value
        // forces that branch whatever shape the viewport is,
        // and the fit letterboxes (landscape table in a tall
        // viewport) or pillarboxes (portrait table in a wide
        // one) around it. Set through
        // setPresentationOrientation, never mid-shot - the
        // caller (main3d) holds a switch until between shots.
        this.presentationOrientation = null;

        // Step480: portrait ball-return apron width (world
        // units) fitted beside the table when Safari leaves
        // an empty side strip; 0 when the table fills width.
        this.returnApron = 0;

    }

    /**
     * Forces the presentation branch, or clears the force
     * with null. Re-applies the yaw and the view offset at
     * once; the next update() reframes at the new fit.
     *
     * @param {"portrait"|"landscape"|null} orientation
     * @returns {boolean} whether the branch changed
     */
    setPresentationOrientation(orientation) {

        const next = orientation === "portrait" ||
            orientation === "landscape" ? orientation : null;

        if (next === this.presentationOrientation) {
            return false;
        }

        this.presentationOrientation = next;

        this._applyViewYaw();
        this._applyViewOffset();

        return true;

    }

    // --------------------------------------------------------
    // Mode switching
    // --------------------------------------------------------

    setMode(mode) {

        if (
            mode !== CameraModes.THREE_D &&
            mode !== CameraModes.TOP_DOWN
        ) {

            throw new Error(`Unknown camera mode: ${mode}`);

        }

        if (mode === this.mode) {
            return;
        }

        this.previousMode = this.mode;
        this.mode = mode;

        // Start a fresh transition from wherever the last one
        // got to, so rapid toggling does not jump.
        this.transition = 0;

    }

    toggleMode() {

        this.setMode(
            this.mode === CameraModes.THREE_D
                ? CameraModes.TOP_DOWN
                : CameraModes.THREE_D
        );

    }

    isTransitioning() {
        return this.transition < 1;
    }

    // --------------------------------------------------------
    // Framing
    // --------------------------------------------------------

    setAspect(aspect) {

        this.aspect = aspect;

        this.camera.aspect = aspect;
        this.camera.updateProjectionMatrix();

        this._applyViewYaw();
        this._applyViewOffset();

    }

    /**
     * Reserves the HUD's edges so the table is framed in the space
     * between them (the Arena design: cards and clock above, power
     * on the right, spin below). Pixels in, fractions kept, so it
     * survives a resize until it is set again.
     *
     * The shift is a projection view offset, which Raycaster's
     * setFromCamera already includes - a drag still lands on the
     * world point under the finger.
     *
     * ---- alignX / alignY (2026-12-07) ----
     *
     * The table keeps its shape, so it fills that space one way and
     * has room over the other. It used to sit in the middle of that
     * room, which on a phone held upright left a strip of empty
     * screen at its left edge. alignX/alignY (0..1, default 0.5)
     * say where the room goes instead: alignX 0 puts the table
     * against the left inset and leaves the room beside the controls
     * on the right; alignY 1 sets it on the bottom inset.
     */
    setSafeArea(insets = {}, viewportWidth = 1, viewportHeight = 1) {

        const w = Math.max(1, Number(viewportWidth) || 1);
        const h = Math.max(1, Number(viewportHeight) || 1);
        const f = (px, total) =>
            Math.max(0, Math.min(0.45, (Number(px) || 0) / total));
        const share = (value) => {
            const n = Number(value);
            return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.5;
        };

        this.safe = {
            top: f(insets.top, h),
            right: f(insets.right, w),
            bottom: f(insets.bottom, h),
            left: f(insets.left, w)
        };

        this.align = {
            x: share(insets.alignX),
            y: share(insets.alignY)
        };

        // A landscape layout whose HUD keeps wholly off the table
        // (a phone held sideways, 2026-12-08) asks for the table to
        // fill its space edge to edge, as portrait does.
        this.tight = insets.tight === true;

        // Step480: expand the fitted across-extent into the
        // empty side strip (integrated return trough apron)
        // instead of shrinking the table. Only as far as the
        // strip needs, capped; tall pages keep apron 0.
        this.returnApron = 0;
        if (this.isPortrait && this.hasSafeArea) {
            const freeV = Math.max(0.1, 1 - this.safe.top - this.safe.bottom);
            const freeH = Math.max(0.1, 1 - this.safe.left - this.safe.right);
            const along = TABLE.PLAY_LENGTH + TABLE.RAIL_WIDTH * 2 + SAFE_AREA_MARGIN;
            const across = TABLE.PLAY_WIDTH + TABLE.RAIL_WIDTH * 2 + SAFE_AREA_MARGIN;
            const needed = along * (freeH / freeV) * this.aspect;
            this.returnApron = Math.max(0, Math.min(1.4, needed - across));
        }

        this._applyViewOffset();

    }

    get hasSafeArea() {
        const s = this.safe;
        return s.top + s.right + s.bottom + s.left > 0;
    }

    _applyViewOffset() {

        if (!this.safe) {
            return;
        }

        if (!this.hasSafeArea) {
            if (this.camera.view && this.camera.view.enabled &&
                typeof this.camera.clearViewOffset === "function") {
                this.camera.clearViewOffset();
            }
            return;
        }

        if (typeof this.camera.setViewOffset !== "function") {
            return;
        }

        const aspect = this.aspect || 1;
        const fullH = 1000;
        const fullW = fullH * aspect;
        const s = this.safe;
        const align = this.align || { x: 0.5, y: 0.5 };

        // How much of the screen the table takes at the fitted
        // distance (see _fitDistance): the side that decided the
        // distance fills its free space, less the lens's spare 2%,
        // and the other side has room over.
        const freeV = Math.max(0.1, 1 - s.top - s.bottom);
        const freeH = Math.max(0.1, 1 - s.left - s.right);
        const { vertical, horizontal } = this._extents();
        const settings = CAMERA_SETTINGS[this.mode] || {};
        const seen = Math.max(vertical / freeV, horizontal / (freeH * aspect)) *
            (settings.distanceScale || 1);
        const tableV = vertical / seen;
        const tableH = horizontal / (seen * aspect);

        // The table's centre on screen, as fractions from the top
        // left. With align 0.5 this is the middle of the free space,
        // exactly as before.
        // Fitted extent centre sits apron/2 to +X of table
        // centre (portrait screen-right); shift projection so
        // the table itself stays against the left inset.
        const apronShift = this.isPortrait
            ? (this.returnApron || 0) / 2 / (seen * aspect) : 0;
        const cx = s.left + tableH / 2 + align.x * Math.max(0, freeH - tableH) - apronShift;
        const cy = s.top + tableV / 2 + align.y * Math.max(0, freeV - tableV);

        this.camera.setViewOffset(
            fullW, fullH,
            -(cx - 0.5) * fullW,
            -(cy - 0.5) * fullH,
            fullW, fullH);

    }

    /**
     * True when the table presents portrait: the length runs
     * down the screen.
     *
     * Normally derived from the measured aspect, never from a
     * device list - no resolution appears anywhere in this
     * file. A forced presentationOrientation (§2) overrides
     * the derivation: the branch is the player choice, and
     * the fit maths below letterboxes the table into whatever
     * viewport shape it finds. Every consumer of isPortrait
     * (yaw, extents, ball return, shadows) follows the forced
     * branch together, which is what keeps them agreeing.
     */
    get isPortrait() {

        if (this.presentationOrientation === "portrait") {
            return true;
        }

        if (this.presentationOrientation === "landscape") {
            return false;
        }

        return this.aspect < 1;

    }

    /**
     * Rotates the PRESENTATION 90 degrees for a portrait viewport.
     *
     * ---- WHY THE UP VECTOR ----
     * In TOP_DOWN the camera sits directly above the table looking
     * straight down, so tilt is 0 and stays 0. What decides which
     * way the table reads on screen is camera.up.
     *
     *   up = (1, 0, 0)  screen-up is +X  -> table LENGTH (Z) runs
     *                                       horizontally. Landscape.
     *   up = (0, 0, 1)  screen-up is +Z  -> table LENGTH runs
     *                                       vertically. Portrait.
     *
     * Rotating up is a 90 degree yaw about the vertical axis. The
     * camera does not move, does not tilt, and does not orbit.
     *
     * ---- WHY INPUT NEEDS NO TRANSFORM ----
     * InputController3D._worldPoint() builds its ray with
     * raycaster.setFromCamera(ndc, camera) and intersects the
     * cloth plane. That ray is derived from the camera's own
     * projection and world matrix, both of which already include
     * up. So a drag maps to the world point actually under the
     * finger in either orientation, and aim direction - cue ball
     * to world point - is correct without a single coordinate
     * being rewritten.
     *
     * Power is drag DISTANCE (a magnitude, rotation invariant) and
     * orbit is inert outside THREE_D, so neither is affected.
     *
     * Nothing in the physics world moves. Ball coordinates, pocket
     * coordinates, collisions, table boundaries and the direction
     * sent in pool:shot are all world-space and untouched - this
     * changes only how that world is photographed.
     */
    _applyViewYaw() {

        // ---- ARENA (2026-12): THE RACK AT THE TOP ----
        //
        // The design boards (GameplayPortrait) put the rack at the
        // top of a portrait screen and the shooter at the bottom,
        // with the cue running off the bottom edge. The rack sits
        // at -Z, so screen-up is -Z. Still a pure yaw: no tilt, no
        // orbit, and input needs no transform (see above).

        if (this.isPortrait) {
            this.camera.up.set(0, 0, -1);
        } else {
            this.camera.up.set(1, 0, 0);
        }

    }

    /** Presentation yaw in radians: 0 landscape, -PI/2 portrait. */
    get viewYaw() {
        return this.isPortrait ? -Math.PI / 2 : 0;
    }

    /**
     * Distance at which the whole table fits the viewport for a
     * given field of view.
     */
    /**
     * The table's size on screen, in world units with the margin
     * round it: { vertical, horizontal }. Portrait swaps the two
     * (see the note in _fitDistance).
     */
    _extents() {

        const margin = !this.hasSafeArea
            ? VIEW_MARGIN
            : (this.isPortrait || this.tight)
                ? SAFE_AREA_MARGIN : SAFE_AREA_MARGIN_WIDE;

        const acrossTable =
            TABLE.PLAY_WIDTH +
            TABLE.RAIL_WIDTH * 2 +
            margin;

        const alongTable =
            TABLE.PLAY_LENGTH +
            TABLE.RAIL_WIDTH * 2 +
            margin;

        return this.isPortrait
            ? { vertical: alongTable, horizontal: acrossTable + (this.returnApron || 0) }
            : { vertical: acrossTable, horizontal: alongTable };

    }

    _fitDistance(fov) {

        // Screen vertical shows the table's WIDTH, screen
        // horizontal shows its LENGTH - see the up-vector note
        // in the constructor. Getting these the wrong way round
        // frames a 9.6-long table as if it were 4.8 and crops
        // both ends off.

        // The HUD's reserved edges shrink the space the table is
        // fitted into; with no safe area these are both 1.
        const freeV = Math.max(0.1, 1 - this.safe.top - this.safe.bottom);
        const freeH = Math.max(0.1, 1 - this.safe.left - this.safe.right);

        const extents = this._extents();

        // ---- WHICH EXTENT LANDS ON WHICH SCREEN AXIS ----
        //
        // Landscape: screen vertical shows the table's WIDTH,
        // screen horizontal shows its LENGTH.
        //
        // Portrait: _applyViewYaw() has rotated up by 90 degrees,
        // so those swap - the length now runs down the screen.
        // Without this swap the fit would still be solved for the
        // landscape layout and the camera would pull back to the
        // old distance, leaving the table a small strip. That is
        // the whole point of the rotation, so the framing has to
        // follow it.
        const verticalExtent = extents.vertical / freeV;

        const horizontalExtent = extents.horizontal / freeH;

        const vFov = THREE.MathUtils.degToRad(fov);

        const forVertical =
            (verticalExtent / 2) / Math.tan(vFov / 2);

        const hFov =
            2 * Math.atan(
                Math.tan(vFov / 2) * this.aspect
            );

        const forHorizontal =
            (horizontalExtent / 2) / Math.tan(hFov / 2);

        return Math.max(forVertical, forHorizontal);

    }

    /**
     * Camera position for one mode, written into `out`.
     */
    _positionFor(mode, out) {

        const settings = CAMERA_SETTINGS[mode];

        const distance =
            this._fitDistance(settings.fov) *
            settings.distanceScale;

        const tilt = THREE.MathUtils.degToRad(
            settings.tiltDegrees
        );

        const horizontal = Math.sin(tilt) * distance;
        const vertical = Math.cos(tilt) * distance;

        // Orbit only applies to the angled view; swinging a
        // top-down camera just rotates the board confusingly.
        const orbit =
            mode === CameraModes.THREE_D ? this.orbit : 0;

        // At orbit 0 the camera leans back along +X, i.e. over
        // the side rail. That keeps the tilt axis parallel to
        // the table's length, so the long axis stays level
        // across the screen instead of rolling.
        out.set(
            Math.cos(orbit) * horizontal,
            vertical,
            Math.sin(orbit) * horizontal
        );

        return out;

    }

    // --------------------------------------------------------
    // Per-frame update
    // --------------------------------------------------------

    /**
     * @param {number} delta - seconds
     * @param {THREE.Vector3|null} focus - point of interest,
     *   usually the cue ball. Null keeps the table centre.
     */
    update(delta, focus = null) {

        if (!this.enabled) {
            return;
        }

        const settings = CAMERA_SETTINGS[this.mode];

        // ---- follow target ----
        if (focus && settings.followStrength > 0) {

            // Partial follow: drift toward the focus without
            // ever letting it dominate, so the player keeps
            // spatial awareness of the whole table.
            _target.copy(focus).multiplyScalar(
                settings.followStrength
            );

        } else {

            _target.set(0, 0, 0);

        }

        // Frame-rate independent smoothing. A flat per-frame
        // lerp factor would move faster at high frame rates.
        const follow = 1 - Math.exp(-4.0 * delta);

        this.smoothedTarget.lerp(_target, follow);

        // ---- mode transition ----
        if (this.transition < 1) {

            this.transition = Math.min(
                1,
                this.transition + delta / CAMERA_TRANSITION
            );

        }

        const t = easeInOutCubic(this.transition);

        const fromSettings =
            CAMERA_SETTINGS[this.previousMode];

        // Interpolate field of view as well as position -
        // switching fov instantly is a visible pop even if the
        // position eases.
        this.camera.fov = THREE.MathUtils.lerp(
            fromSettings.fov,
            settings.fov,
            t
        );

        this._positionFor(this.previousMode, _desired);
        this._positionFor(this.mode, _tmp);

        _desired.lerp(_tmp, t);

        // The depth range follows the camera out (see DEPTH_REACH).
        const distance = _desired.length();

        this.camera.near = Math.max(1, distance - DEPTH_REACH);
        this.camera.far = distance + DEPTH_REACH * 3;

        this.camera.updateProjectionMatrix();

        _desired.add(this.smoothedTarget);

        this.camera.position.copy(_desired);

        this.lookTarget.copy(this.smoothedTarget);

        this.camera.lookAt(this.lookTarget);

    }

    /**
     * Swings the angled view around the table.
     */
    addOrbit(radians) {

        if (this.mode !== CameraModes.THREE_D) {
            return;
        }

        this.orbit += radians;

    }

    resetOrbit() {
        this.orbit = 0;
    }

}
