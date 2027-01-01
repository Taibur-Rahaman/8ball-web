import * as THREE from "three";
import { localPointFor, localDeltaFor } from "../camera/presentationOrientation.js";

// ============================================================
// INPUT CONTROLLER
// ============================================================
//
// Abstracts pointer input into gameplay intents, so the
// gameplay layer never reads a mouse event directly.
//
// Written against PointerEvent rather than MouseEvent, which
// means touch already routes through the same path when a mobile
// UI is added - there is no separate mouse code path to port.
//
// Emits:
//   onAim(worldPoint, gesture, mouse) - pointer moved over the
//                         cloth; gesture is TOUCH_START /
//                         TOUCH_MOVE for a finger, undefined for a
//                         mouse, which says where on the screen and
//                         when instead: { x, y, at, from }
//   onAimAway(mouse)    - the mouse is on a control beside the
//                         table; it isn't aiming there
//   onClick(worldPoint, mouse) - the mouse clicked the table
//                         without pulling; mouse.hovered is false
//                         when it came down out of nowhere, as a
//                         pen does
//   onPowerStart()      - press began
//   onPower(value01)    - drag distance mapped to power
//   onRelease(value01)  - released, take the shot
//   onCancel()          - released below threshold
//   onOrbit(deltaRad)   - right-drag, swing the 3D camera

const _pointer = new THREE.Vector2();
const _plane = new THREE.Plane(
    new THREE.Vector3(0, 1, 0),
    0
);
const _hit = new THREE.Vector3();

// Drag distance in pixels that equals full power.
const FULL_POWER_PIXELS = 220;

const ORBIT_SENSITIVITY = 0.008;

/**
 * Below this a release is a cancel, not a shot.
 *
 * Exported because the touch power control needs the SAME
 * threshold - two independent "is this a real shot" numbers is
 * exactly how the two input paths would drift apart.
 */
export const MIN_SHOT_POWER = 0.02;

/**
 * What an aim from a finger was (2026-12-07): the first point of
 * the gesture, or a later one. The gameplay layer needs the start
 * to tell a finger that took hold of the cue from one that points
 * where to shoot. Frozen and shared, so a drag allocates nothing.
 */
export const TOUCH_START = Object.freeze({ touch: true, start: true });
export const TOUCH_MOVE = Object.freeze({ touch: true, start: false });

/**
 * A finger cannot hover.
 *
 * The mouse model is hover-to-aim, press-drag-to-charge. That has
 * no touch equivalent: the first thing a finger ever does is
 * press, so treating a press as "begin charging" made every touch
 * drag a power drag and left aim frozen - the reported bug.
 *
 * Touch therefore aims on press and on drag, and never charges
 * here. Power is a separate, deliberate gesture on the power
 * meter (AimPowerUI), which is why a touch release takes no shot.
 */
function isTouch(event) {
    return event.pointerType === "touch";
}

/** A press that moved less than this is a click, in px. */
const CLICK_PIXELS = 6;

/**
 * Everything beside the table that is pressed, pulled or turned: the
 * power bar and the spin ball say so with a role, the rest are
 * buttons. What lies over the table and may be aimed through, the
 * pocket rings, is marked with data-aim-through.
 */
const CONTROLS = "button, a, input, select, textarea, " +
    "[role='button'], [role='slider'], [role='dialog']";

/**
 * Is the mouse on a control (2027-01-01)?
 *
 * The moves are heard on the window, so the cue followed a mouse to
 * the power bar as well, and the shot went towards the bar.
 */
function onControl(event, table) {

    const under = event.target;

    if (!under || under === table ||
        typeof under.closest !== "function") {
        return false;
    }

    const control = under.closest(CONTROLS);

    return Boolean(control) &&
        !control.hasAttribute?.("data-aim-through");

}

/**
 * Where the mouse is on the screen, when it got there, and when it
 * set off: a slow screen gathers several moves into one event, and
 * without the first of them a movement would look like a pause.
 */
function mouseOf(event) {

    const at = Number.isFinite(event.timeStamp)
        ? event.timeStamp : Date.now();
    const first = typeof event.getCoalescedEvents === "function"
        ? event.getCoalescedEvents()[0] : null;

    return {
        x: event.clientX,
        y: event.clientY,
        at,
        from: first && Number.isFinite(first.timeStamp)
            ? first.timeStamp : at
    };

}

export default class InputController3D {

    /**
     * @param {HTMLElement} element - the renderer canvas
     * @param {THREE.Camera} camera
     */
    constructor(element, camera) {

        this.element = element;
        this.camera = camera;

        this.enabled = true;

        this.raycaster = new THREE.Raycaster();

        this.isPowering = false;
        this.isOrbiting = false;

        // Step488: a mouse press the scene refused as a charge
        // (ball in hand, a call still owed, not this turn)
        // becomes an aim drag instead: moves steer the aim /
        // placement preview and the release ends it through
        // onAimEnd. Before this, the press entered the power
        // path, moves never reached onAim, and a mouse drag
        // placed the cue ball where the preview had been left.
        this.mouseAimDrag = false;
        this.mouseAimPointerId = null;
        this._aimDragOrigin = { x: 0, y: 0 };
        this._aimDragMovedPx = 0;

        // Where the mouse last aimed from without a button down, and
        // whether the press under way came down there.
        this._hover = null;
        this._pressHovered = false;
        this._touchOrigin = { x: 0, y: 0 };
        this._touchMovedPx = 0;

        // A finger is down and is steering the aim line.
        this.touchAiming = false;
        this.touchPointerId = null;

        // Latches the first time a touch is seen, so the gameplay
        // layer can reveal the touch power control. Never unset:
        // a device that has produced one touch will produce more.
        this.touchMode = false;

        this.powerOrigin = { x: 0, y: 0 };
        this.orbitOrigin = { x: 0, y: 0 };

        this.power = 0;

        this.onAim = null;
        this.onAimAway = null;
        this.onClick = null;
        this.onPowerStart = null;
        this.onPower = null;
        this.onRelease = null;
        this.onCancel = null;
        this.onOrbit = null;

        // Fired once, when the first touch arrives.
        this.onTouchMode = null;

        // A finger that was aiming has lifted (2026-12-07): with ball
        // in hand that is how a phone player puts the ball down -
        // drag it into place, let go. A cancelled pointer does not
        // count: the browser took the gesture, the player did not
        // finish it.
        this.onAimEnd = null;

        this._onPointerDown = this._onPointerDown.bind(this);
        this._onPointerMove = this._onPointerMove.bind(this);
        this._onPointerUp = this._onPointerUp.bind(this);
        this._onContextMenu = this._onContextMenu.bind(this);

        element.addEventListener(
            "pointerdown", this._onPointerDown
        );

        window.addEventListener(
            "pointermove", this._onPointerMove
        );

        window.addEventListener(
            "pointerup", this._onPointerUp
        );

        // ---- CP312: A CANCELLED POINTER NEVER FIRES pointerup --
        //
        // _onPointerUp's own comment says touchAiming is "cleared
        // unconditionally so the flag can never stick". That is
        // true of the handler and false of the lifecycle: the
        // Pointer Events spec is explicit that once a pointer is
        // cancelled, pointerup is NOT dispatched for it. With no
        // pointercancel listener there was no path left to clear
        // the flag, and CP311 measured exactly that - touchAiming
        // stuck true after a real touch release at 375x667,
        // 390x844 and 430x932.
        //
        // Routed to the SAME handler rather than a second cleanup
        // path, so the gesture lifecycle keeps one authority.
        // _onPointerUp takes no shot on the touchAiming branch, so
        // a cancelled aim ends silently, which is the correct
        // outcome: the browser took the gesture away, the player
        // did not complete one.
        //
        // CueBallEnglishUI.js:266 already binds pointercancel to
        // its own _onUp for the same reason. This makes the canvas
        // follow the convention the codebase had already set.
        window.addEventListener(
            "pointercancel", this._onPointerUp
        );

        element.addEventListener(
            "contextmenu", this._onContextMenu
        );

    }

    _onContextMenu(event) {
        // Right-drag orbits, so suppress the browser menu.
        event.preventDefault();
    }

    /**
     * Projects a screen position onto the cloth plane (y = 0).
     *
     * A plane intersection rather than a mesh raycast: the cloth
     * has holes cut for the pockets, so a mesh raycast would
     * return nothing when the pointer is over a pocket and the
     * aim would jump.
     */
    _worldPoint(clientX, clientY) {

        // Step450B: un-rotate pointer when whole app is turned.
        const local = localPointFor(this.element, clientX, clientY);

        _pointer.x = (local.x / local.width) * 2 - 1;

        _pointer.y = -(local.y / local.height) * 2 + 1;

        this.raycaster.setFromCamera(_pointer, this.camera);

        const hit = this.raycaster.ray.intersectPlane(
            _plane,
            _hit
        );

        return hit ? _hit : null;

    }

    /**
     * Projects a screen position and reports it as an aim intent.
     * One implementation, shared by the mouse hover path and the
     * touch drag path, so the two cannot diverge.
     */
    _emitAim(clientX, clientY, gesture, mouse) {

        const point = this._worldPoint(clientX, clientY);

        if (point && this.onAim) {
            this.onAim(point, gesture, mouse);
        }

    }

    /** The mouse clicked the table: pressed and let go, no pull. */
    _emitClick(event) {

        if (!event || event.type === "pointercancel" || !this.onClick) {
            return;
        }

        const point = this._worldPoint(event.clientX, event.clientY);

        if (point) {
            this.onClick(point, {
                ...mouseOf(event), hovered: this._pressHovered
            });
        }

    }

    _onPointerDown(event) {

        if (!this.enabled) {
            return;
        }

        // Right button (or ctrl+click) orbits.
        if (event.button === 2 || event.ctrlKey) {

            this.isOrbiting = true;

            this.orbitOrigin.x = event.clientX;
            this.orbitOrigin.y = event.clientY;

            return;

        }

        if (event.button !== 0) {
            return;
        }

        // ---- TOUCH AIMS, IT DOES NOT CHARGE ----
        //
        // This branch returns BEFORE isPowering is set. That is
        // the fix: previously every primary press - finger
        // included - entered the power path, and _onPointerMove
        // then returned early on isPowering without ever reaching
        // the aim branch.
        if (isTouch(event)) {

            this.touchAiming = true;
            this.touchPointerId = event.pointerId;
            this._touchOrigin.x = event.clientX;
            this._touchOrigin.y = event.clientY;
            this._touchMovedPx = 0;

            if (!this.touchMode) {

                this.touchMode = true;

                if (this.onTouchMode) {
                    this.onTouchMode();
                }

            }

            // Aim at the point touched, so the line snaps to the
            // finger immediately rather than on the first move -
            // unless the finger landed on the cue, which the
            // gameplay layer reads from TOUCH_START (2026-12-07).
            this._emitAim(event.clientX, event.clientY, TOUCH_START);

            return;

        }

        this.powerOrigin.x = event.clientX;
        this.powerOrigin.y = event.clientY;

        this._pressHovered = this._hover !== null && Math.hypot(
            event.clientX - this._hover.x,
            event.clientY - this._hover.y) <= CLICK_PIXELS;

        // Step488: the scene answers the press. It gets the
        // cloth point (a placement click lands where it was
        // clicked, hover or no hover) and may return false to
        // refuse the charge before it builds - then this drag
        // aims / places instead of charging.
        const point = this._worldPoint(
            event.clientX, event.clientY);
        const accepted = this.onPowerStart
            ? this.onPowerStart(point
                ? { x: point.x, z: point.z } : null)
            : undefined;

        if (accepted === false) {

            this.mouseAimDrag = true;
            this.mouseAimPointerId = event.pointerId ?? null;
            this._aimDragOrigin.x = event.clientX;
            this._aimDragOrigin.y = event.clientY;
            this._aimDragMovedPx = 0;
            this.power = 0;

            this._emitAim(event.clientX, event.clientY,
                undefined, mouseOf(event));

            return;

        }

        this.isPowering = true;
        this.power = 0;

    }

    /** Step488: how far the aiming finger has travelled. */
    _trackTouch(event) {
        this._touchMovedPx = Math.max(this._touchMovedPx,
            Math.hypot(event.clientX - this._touchOrigin.x,
                event.clientY - this._touchOrigin.y));
    }

    _onPointerMove(event) {

        if (!this.enabled) {
            return;
        }

        // Checked first, and deliberately so: a dragging finger
        // steers the aim line and nothing else.
        //
        // ---- ONLY THE AIMING FINGER STEERS (2026-12-07) ----
        //
        // Every pointer's moves arrive here, through the window. A
        // second finger is on another control - the power meter,
        // the spin disc - and steering with it swung the cue to
        // wherever that control sits on the screen.
        if (this.touchAiming) {
            if (event.pointerId === this.touchPointerId) {
                this._trackTouch(event);
                this._emitAim(event.clientX, event.clientY, TOUCH_MOVE);
            }
            return;
        }

        // Step488: the refused-charge mouse drag steers the
        // aim / placement preview, following the pointer.
        if (this.mouseAimDrag) {

            if (this.mouseAimPointerId === null ||
                event.pointerId === undefined ||
                event.pointerId === this.mouseAimPointerId) {

                this._aimDragMovedPx = Math.max(
                    this._aimDragMovedPx,
                    Math.hypot(
                        event.clientX - this._aimDragOrigin.x,
                        event.clientY - this._aimDragOrigin.y));

                if (!isTouch(event)) {
                    this._emitAim(event.clientX, event.clientY,
                        undefined, mouseOf(event));
                }

            }

            return;

        }

        if (this.isOrbiting) {

            // Step454B: orbit reads the drag in app-local axes;
            // physical dx is the wrong axis when the whole app
            // is rotated (screen-horizontal = physical vertical).
            const local = localDeltaFor(this.element,
                event.clientX - this.orbitOrigin.x,
                event.clientY - this.orbitOrigin.y);

            this.orbitOrigin.x = event.clientX;
            this.orbitOrigin.y = event.clientY;

            if (this.onOrbit) {
                this.onOrbit(local.x * ORBIT_SENSITIVITY);
            }

            return;

        }

        if (this.isPowering) {

            // Power comes from drag distance in any direction,
            // so the player can pull back naturally rather than
            // being forced onto one axis.
            const dx = event.clientX - this.powerOrigin.x;
            const dy = event.clientY - this.powerOrigin.y;

            const distance = Math.sqrt(dx * dx + dy * dy);

            this.power = Math.min(
                1,
                distance / FULL_POWER_PIXELS
            );

            if (this.onPower) {
                this.onPower(this.power);
            }

            return;

        }

        // ---- A FINGER HAS NO HOVER (2026-12-07) ----
        //
        // Free pointer movement aims - a mouse hovering. A finger
        // that moves without an aim gesture of its own belongs to
        // another control, and dragging the power meter sent every
        // one of its moves down this line: the cue swung round to
        // point at the meter, and the shot went into the right-hand
        // rail instead of where the player had aimed. Only a
        // pointer that can hover aims by moving.
        if (isTouch(event)) {
            return;
        }

        // ---- NOR DOES A MOUSE AIM FROM A CONTROL (2027-01-01) ----
        //
        // The same fault, left over for the mouse. On the power bar,
        // the spin ball or a button the mouse is using that control.
        // And a button held down that was never pressed on the table
        // belongs to the control it was pressed on, wherever the
        // pull has taken it since.
        if (event.buttons || onControl(event, this.element)) {

            this._hover = null;

            if (this.onAimAway) {
                this.onAimAway(mouseOf(event));
            }

            return;

        }

        this._hover = { x: event.clientX, y: event.clientY };

        this._emitAim(event.clientX, event.clientY,
            undefined, mouseOf(event));

    }

    _onPointerUp(event) {

        // Lifting an aiming finger ends the aim gesture and
        // takes NO shot - power is a separate gesture on the
        // power meter.
        //
        // Only the aiming finger ends the aim (2026-12-07). Another
        // finger lifting - the power meter's, as its shot fires -
        // leaves it alone. The aiming finger's own up or cancel, or
        // any non-touch pointer, clears it, and a stale id is
        // replaced by the next press on the table, so the flag
        // still cannot stick and block later aiming.
        if (this.touchAiming) {
            if (!event || !isTouch(event) ||
                event.pointerId === this.touchPointerId) {
                this.touchAiming = false;
                this.touchPointerId = null;
                if (event && event.type !== "pointercancel" &&
                    isTouch(event) && this.onAimEnd) {
                    this.onAimEnd({ movedPx: this._touchMovedPx,
                        pointerType: "touch" });
                }
            }
            return;
        }

        // Step488: releasing the refused-charge mouse drag
        // ends the aim gesture; the scene places the cue ball
        // there if ball in hand is active. A cancelled pointer
        // places nothing.
        if (this.mouseAimDrag) {

            if (event && !isTouch(event) &&
                (this.mouseAimPointerId === null ||
                    event.pointerId === undefined ||
                    event.pointerId === this.mouseAimPointerId)) {

                const movedPx = this._aimDragMovedPx;

                this.mouseAimDrag = false;
                this.mouseAimPointerId = null;
                this._aimDragMovedPx = 0;

                if (event.type !== "pointercancel" &&
                    this.onAimEnd) {
                    this.onAimEnd({
                        movedPx,
                        pointerType: event.pointerType || "mouse"
                    });
                }

                if (movedPx <= CLICK_PIXELS) {
                    this._emitClick(event);
                }

            }

            return;

        }

        if (this.isOrbiting) {

            this.isOrbiting = false;

            return;

        }

        if (!this.isPowering) {
            return;
        }

        this.isPowering = false;

        const power = this.power;

        this.power = 0;

        // A cancelled pointer is the browser taking the gesture
        // away, not the player letting go: it never shoots
        // (2026-12-07).
        if (
            power < MIN_SHOT_POWER ||
            (event && event.type === "pointercancel")
        ) {

            if (this.onCancel) {
                this.onCancel();
            }

            this._emitClick(event);

            return;

        }

        if (this.onRelease) {
            this.onRelease(power);
        }

    }

    setEnabled(enabled) {

        this.enabled = enabled;

        if (!enabled) {
            this.isPowering = false;
            this.isOrbiting = false;
            this.mouseAimDrag = false;
            this.mouseAimPointerId = null;
            this.touchAiming = false;
            this.touchPointerId = null;
            this.power = 0;
        }

    }

    dispose() {

        this.element.removeEventListener(
            "pointerdown", this._onPointerDown
        );

        window.removeEventListener(
            "pointermove", this._onPointerMove
        );

        window.removeEventListener(
            "pointerup", this._onPointerUp
        );

        // CP312: paired with the listener added in the ctor.
        window.removeEventListener(
            "pointercancel", this._onPointerUp
        );

        this.element.removeEventListener(
            "contextmenu", this._onContextMenu
        );

    }

}
