// ============================================================
// CUE BALL ENGLISH UI
// ============================================================
//
// The tip-offset control: a small cue ball the player taps, or
// drags a contact point around. Its whole output is a point in the
// unit disc, which ShotController3D turns into spin through CueStrike.
//
// DOM overlay, for the reasons AimPowerUI already sets out - a
// HUD element rendered in the 3D scene has to be re-oriented
// every time the camera moves and is affected by the table
// lighting and tone mapping. This one has a second reason:
//
// ---- WHY SCREEN SPACE, NOT A MARKER ON THE REAL BALL ----
// englishX is measured along `s = up x d` (see CueStrike), so the
// lateral axis TURNS WITH THE SHOT. A widget drawn as the ball
// seen from behind the cue is already in that frame; a marker on
// the table ball would have to be re-projected on every orbit and
// would be ambiguous the moment the camera swung in front of it.
//
// ---- NO GAMEPLAY LOGIC LIVES HERE ----
// It reports a normalised offset and nothing else. It does not
// know what draw is, does not touch the cue ball, and computes no
// angular velocity. The one piece of maths it does borrow is the
// disc clamp, imported rather than rewritten - a second
// implementation of the miscue limit is exactly how the widget
// and the physics would start disagreeing about the boundary.

import { normaliseTipOffset } from "../physics/CueStrike.js";
import { ensureProtoTheme } from "./protoTheme.js";
import { localDeltaFor } from "../camera/presentationOrientation.js";

/**
 * A press this close to the middle is centre-ball exactly. On a phone the
 * ball is 46px wide: no fingertip hits 0,0 there.
 */
const MIDDLE = 0.3;

/** A press that moves less than this, in px, is a tap. */
const TAP_SLOP = 6;

// Headless DOM stubs may lack dataset; the theme is decoration.
const ensureProto = (doc) => {
    try {
        const d = doc || (typeof document !== "undefined"
            ? document : null);
        if (d && d.createElement("style").dataset) {
            ensureProtoTheme();
        }
    } catch { /* theme only */ }
};

const STYLE_ID = "pool3d-english-style";

const CSS = `
.p3d-english {
    /* Step455C: above the HUD side panel. GameplayHUD mounts
       AFTER this widget and its ::before/::after rail panel
       (rgba .72, z-index 0 inside the HUD) painted OVER the
       spin disc, dimming it grey. FineAim/SHOOT already carry
       z-index 5/6; spin/power had none. */
    z-index: 5;
    position: absolute;
    right: 44px; left: auto;
    bottom: 64px;
    width: 96px;
    height: 96px;
    border-radius: 50%;
    pointer-events: none;
    touch-action: none;
    opacity: 0.97;
    transition: opacity 180ms ease;
    background:
        radial-gradient(
            circle at 34% 28%,
            #ffffff 0%,
            #f2f0ea 34%,
            #cfcabc 72%,
            #a8a294 100%
        );
    box-shadow:
        0 6px 18px rgba(0, 0, 0, 0.45),
        inset 0 -6px 12px rgba(0, 0, 0, 0.22);
    border: 1px solid rgba(255, 255, 255, 0.22);
}

/* The outer ring reads as the edge of the ball and, while
   dragging, as the boundary the tip cannot cross. */
.p3d-english__ring {
    position: absolute;
    inset: 5px;
    border-radius: 50%;
    border: 1px solid rgba(38, 42, 48, 0.28);
    transition: border-color 140ms ease;
}

/* Faint crosshair: centre-ball has to be findable without
   looking away from the table. */
.p3d-english__cross-h,
.p3d-english__cross-v {
    position: absolute;
    background: rgba(38, 42, 48, 0.20);
}
.p3d-english__cross-h {
    left: 26%;
    right: 26%;
    top: 50%;
    height: 1px;
}
.p3d-english__cross-v {
    top: 26%;
    bottom: 26%;
    left: 50%;
    width: 1px;
}

.p3d-english__tip {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 15px;
    height: 15px;
    margin: -7.5px 0 0 -7.5px;
    border-radius: 50%;
    background: #d24a2e;
    border: 1px solid rgba(255, 255, 255, 0.85);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.55);
    will-change: transform;
}

.p3d-english--interactive {
    pointer-events: auto;
}

/* Widening the HIT AREA without changing the drawn ball, the
   same trick the power meter uses for a fingertip. */
.p3d-english--interactive::after {
    content: "";
    position: absolute;
    inset: -14px;
    border-radius: 50%;
}

.p3d-english--active {
    opacity: 1;
}
.p3d-english--active .p3d-english__ring {
    border-color: rgba(210, 74, 46, 0.65);
}

/* Ball in hand: the shot is not the thing being chosen yet. */
.p3d-english--disabled {
    opacity: 0.34;
    pointer-events: none;
}

/* ---- CP309-B: HIDDEN MEANS UNREACHABLE, NOT JUST INVISIBLE ----
 *
 * This used to set opacity alone. interactive is latched true at
 * construction, so .p3d-english--interactive (pointer-events:
 * auto) stayed in force while the widget was hidden, and an
 * invisible 78x78 disc - plus its -14px ::after hit area - kept
 * swallowing taps at the bottom-left of the login and lobby
 * screens.
 *
 * Written as a COMPOUND selector (0,2,0) so it outranks
 * .p3d-english--interactive (0,1,0) on specificity rather than
 * on source order. The single-class form happened to win here
 * because it is declared later in this string; that is not a
 * property worth depending on, and the same defect in AimPowerUI
 * was ordered the other way round and did NOT win.
 *
 * Visibility and interactivity are still owned by setVisible and
 * setInteractive: this only stops a control the player cannot
 * see from receiving a pointer. */
.p3d-english.p3d-hidden {
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
}

/* Wave 26 B4: prototype .spin ball. */
.p3d-english.px {
    background: radial-gradient(circle at 35% 30%, #ffffff,
        #d9d6c8 60%, #9d9a8c);
    box-shadow: 0 6px 14px rgba(0,0,0,0.6),
        inset 0 -6px 12px rgba(0,0,0,0.22);
}
.p3d-english.px .p3d-english__tip {
    background: #d6362b; border: 2px solid #ffffff;
}
@media (max-width: 900px) {
    .p3d-english {
        width: 78px;
        height: 78px;
        right: max(10px, env(safe-area-inset-right)); left: auto;
        bottom: max(64px, env(safe-area-inset-bottom));
    }
    .p3d-english__tip {
        width: 17px;
        height: 17px;
        margin: -8.5px 0 0 -8.5px;
    }
}

/* ---- FINAL MATCH RAILS (Batch F, Sir 22 Dec) ----
   Portrait: SPIN stands in the right rail under the winner pill,
   POWER under it, FINE AIM at the foot - the FinalMatch order.
   Landscape/wide: SPIN on the left rail. */
@media (orientation:portrait) and (max-width:700px){
 .px.p3d-english{right:max(8px,env(safe-area-inset-right));left:auto;top:238px;bottom:auto;width:56px;height:56px}
}
@media (orientation:landscape) and (max-height:520px){
 .px.p3d-english{left:max(14px,env(safe-area-inset-left));right:auto;top:196px;bottom:auto;width:62px;height:62px}
}
@media (min-width:901px){
 .px.p3d-english{left:28px;right:auto;bottom:76px;width:84px;height:84px}
}


/* ---- Step446D items 13-15: SPIN in the portrait rail under the
   prize; landscape it stands in the horizontal bottom panel,
   label above inside the panel strip. */
@media (orientation:portrait){
 #app .px.px.p3d-english{top:272px;bottom:auto;left:auto;right:calc((var(--s446-rail,clamp(54px,15dvw,64px)) - 40px)/2);width:46px;height:46px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-english{top:242px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-english{top:auto;bottom:4px;left:222px;right:auto;width:42px;height:42px}
 #app .px.px.p3d-english::before{top:-16px;bottom:auto}
}


/* Step448: spin in slim rail/column beside table (design). */
@media (orientation:portrait){
 #app .px.px.p3d-english{top:214px;bottom:auto;left:auto;right:9px;width:46px;height:46px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-english{top:192px;width:42px;height:42px;right:11px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-english{top:146px;bottom:auto;left:calc(var(--s448-colx,6px) + 5px);right:auto;width:46px;height:46px}
 #app .px.px.p3d-english::before{top:auto;bottom:-16px}
}

/* Step449B spin centred in slim rail/column. */
@media (orientation:portrait){
 #app .px.px.p3d-english{top:190px;right:5px;width:46px;height:46px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-english{top:172px;right:7px;width:42px;height:42px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-english{top:136px;left:calc(var(--s448-colx,6px) + 5px)}
}

/* Step450B cycle18 spin centred in 52px rail/column. */
@media (orientation:portrait){
 #app .px.px.p3d-english{top:178px!important;right:4px!important;width:44px!important;height:44px!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-english{top:162px!important;right:6px!important;width:40px!important;height:40px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-english{top:128px!important;left:calc(var(--s448-colx,2px) + 2px)!important;width:44px!important;height:44px!important}
}
/* Step453B: rail-inside rule moved into the stylesheet - in
   Step452B it sat inside the spin pct template, polluting the
   aria-label ("right 60% /* Step452B...") and never applying. */
@media (orientation:portrait){#app .px.px.p3d-english{right:6px!important}}

/* Step455A spin design slot, above sidebar surface. */
#app .px.px.p3d-english{z-index:6!important}
@media (orientation:portrait){
 #app .px.px.p3d-english{top:246px!important;right:4px!important;width:46px!important;height:46px!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-english{top:198px!important;width:42px!important;height:42px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-english{top:158px!important;left:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2705 - 23px)!important;width:46px!important;height:46px!important}
}
@media (orientation:landscape) and (max-height:340px){
 #app .px.px.p3d-english{top:128px!important;left:4px!important;width:44px!important;height:44px!important}
}

@media (orientation:portrait) and (max-height:800px){
 #app .px.px.p3d-english{top:198px!important;width:42px!important;height:42px!important}
}

/* Step484 Claude landscape: spin in left column */
@media (orientation:landscape){
 #app .p3d-english.p3d-english{left:28px!important;right:auto!important;top:min(38dvh,330px)!important;bottom:auto!important;width:56px!important;height:56px!important}
}
@media (orientation:landscape) and (max-height:520px){
 #app .p3d-english.p3d-english{left:22px!important;top:150px!important;width:48px!important;height:48px!important}
}
/* Step488 spin/fine label overlap (landscape): SPIN label
   hung BELOW the disc (arenaTheme top:calc(100% + 5px))
   into the FINE AIM label above its stack (spin top+61..
   +72 vs fine label spin top+70..+81). Landscape the SPIN
   label goes ABOVE the disc instead - clear of EXIT
   (ends 96px; label at 134px on short landscape). */
@media (orientation:landscape){
 #app .px.px.p3d-english::before{top:-16px!important;bottom:auto!important}
}
`;

function ensureStyle() {

    if (
        typeof document === "undefined" ||
        document.getElementById(STYLE_ID)
    ) {
        return;
    }

    const style = document.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    document.head.appendChild(style);

}

export default class CueBallEnglishUI {

    /**
     * @param {HTMLElement} container
     */
    constructor(container) {

        // Guarded so the gameplay layer can be constructed in
        // headless tests without a DOM.
        this.available = typeof document !== "undefined";

        // The selected offset, mirrored here so the gameplay layer
        // can assert that the widget and ShotController3D agree.
        // Always the NORMALISED value, never the raw pointer.
        this.x = 0;
        this.y = 0;

        this.onEnglish = null;

        if (!this.available) {
            return;
        }

        ensureProto();
        ensureStyle();

        this.container = container;

        this.root = document.createElement("div");
        this.root.className = "px p3d-english";
        // Step432B cycle6 (Claude At-the-table a11y): spin is in
        // the focus order with label "Cue ball spin".
        this.root.setAttribute?.("role", "button");
        this.root.setAttribute?.("aria-label", "Cue ball spin");
        this.root.tabIndex = 0;

        this.ring = document.createElement("div");
        this.ring.className = "p3d-english__ring";

        this.crossH = document.createElement("div");
        this.crossH.className = "p3d-english__cross-h";

        this.crossV = document.createElement("div");
        this.crossV.className = "p3d-english__cross-v";

        this.tip = document.createElement("div");
        this.tip.className = "p3d-english__tip";

        this.root.appendChild(this.ring);
        this.root.appendChild(this.crossH);
        this.root.appendChild(this.crossV);
        this.root.appendChild(this.tip);

        container.appendChild(this.root);

        // ---- INTERACTIVE BY DEFAULT, UNLIKE THE POWER METER ----
        //
        // AimPowerUI stays passive until a touch is seen, because
        // on desktop power already has a canvas gesture. English
        // has NO canvas gesture on either device - this widget is
        // the only way to choose a tip offset - so latching it
        // behind touch would leave desktop players unable to put
        // any english on the ball at all.
        this.interactive = true;

        // A separate gate, owned by the gameplay layer: during
        // ball-in-hand there is no shot to put english on. Kept
        // apart from `interactive` so restoring one cannot
        // silently clear the other.
        this.enabled = true;

        this.dragging = false;
        this.pointerId = null;

        this._onDown = this._onDown.bind(this);
        this._onKey = this._onKey.bind(this);
        this.root.addEventListener("keydown", this._onKey);
        this._onMove = this._onMove.bind(this);
        this._onUp = this._onUp.bind(this);

        this.root.addEventListener("pointerdown", this._onDown);

        // Move and release on the window, so a drag that leaves
        // the small circle still tracks - the same reason the
        // power meter listens there rather than on itself.
        if (typeof window !== "undefined") {
            window.addEventListener("pointermove", this._onMove);
            window.addEventListener("pointerup", this._onUp);
            window.addEventListener("pointercancel", this._onUp);
        }

        this._applyInteractive();
        this._render();

    }

    // --------------------------------------------------------
    // State the gameplay layer drives
    // --------------------------------------------------------

    /**
     * @param {boolean} enabled
     */
    setInteractive(enabled) {

        if (!this.available) {
            return;
        }

        this.interactive = Boolean(enabled);

        this._applyInteractive();

    }

    /**
     * The gameplay gate - currently ball-in-hand. A disabled
     * widget also abandons any drag in progress, so releasing
     * outside it cannot post a stale offset.
     *
     * @param {boolean} enabled
     */
    setEnabled(enabled) {

        if (!this.available) {
            return;
        }

        this.enabled = Boolean(enabled);

        if (!this.enabled) {
            this.dragging = false;
            this.pointerId = null;
        }

        this._applyInteractive();

    }

    setVisible(visible) {

        if (!this.available) {
            return;
        }

        this._visible = Boolean(visible);
        this.root.classList.toggle("p3d-hidden", !visible);
        this._applyInteractive();

    }

    /**
     * Returns the indicator to centre-ball.
     *
     * Deliberately does NOT emit. This is called from the shot
     * lifecycle, where ShotController3D has already reset itself
     * to (0, 0); emitting would write a value back into a
     * controller that is mid-reset, and the widget's job here is
     * to stop disagreeing with it, not to drive it.
     */
    reset() {

        this.x = 0;
        this.y = 0;

        this.dragging = false;
        this.pointerId = null;

        if (!this.available) {
            return;
        }

        this.root.classList.remove("p3d-english--active");

        this._render();

    }

    // Keyboard path (Step432B): arrows nudge the tip a quarter-disc,
    // Home, 0, Enter and Space go back to centre-ball.
    _onKey(event) {
        if (!this._usable || !event) return;
        const step = 0.25;
        const moves = {
            ArrowUp: [0, step], ArrowDown: [0, -step],
            ArrowLeft: [-step, 0], ArrowRight: [step, 0]
        };
        const move = moves[event.key];
        if (move) {
            event.preventDefault?.();
            this.setTip(this.x + move[0], this.y + move[1]);
        } else if (["Home", "0", "Enter", " "].includes(event.key)) {
            event.preventDefault?.();
            this.setTip(0, 0);
        }
    }

    /**
     * Puts the tip somewhere and tells the shot. A tap, a drag and the
     * keys all end here: one clamp, one emit.
     *
     * While the widget is unusable it does nothing.
     *
     * @param {number} x - lateral tip offset, -1..1
     * @param {number} y - vertical tip offset, -1..1
     * @returns {{x:number, y:number}} the offset now in force
     */
    setTip(x, y) {

        if (!this._usable) {
            return { x: this.x, y: this.y };
        }

        const tip = normaliseTipOffset(x, y);

        this.x = tip.x;
        this.y = tip.y;

        this._render();

        if (this.onEnglish) {
            this.onEnglish(this.x, this.y);
        }

        return { x: this.x, y: this.y };

    }

    // --------------------------------------------------------
    // Pointer
    // --------------------------------------------------------

    get _usable() {
        return this.interactive && this.enabled;
    }

    _applyInteractive() {

        this.root.classList.toggle(
            "p3d-english--interactive", this._usable);

        this.root.classList.toggle(
            "p3d-english--disabled", !this.enabled);

        // Step435B: hidden/disabled spin stayed tabbable
        // (same inert-stop defect as power).
        const live = this._visible !== false && this._usable;
        this.root.tabIndex = live ? 0 : -1;
        this.root.setAttribute?.("aria-disabled",
            live ? "false" : "true");
        this.root.setAttribute?.("aria-hidden",
            this._visible === false ? "true" : "false");

    }

    /**
     * Pointer position to a normalised tip offset.
     *
     * ---- THE Y AXIS IS INVERTED, AND MUST BE ----
     * Screen y grows DOWNWARD; englishY grows UPWARD, toward
     * follow. Without the negation the top of the widget would
     * send englishY = -1 and the player would get draw where they
     * aimed for follow - and because the server is authoritative,
     * both browsers would faithfully render the wrong shot. The
     * same negation appears in InputController3D._worldPoint for
     * the same reason.
     *
     * The clamp is CueStrike's own, so an out-of-disc drag lands
     * on the boundary in the direction it was aimed. Clamping the
     * axes separately would quietly rotate the offset.
     */
    _offsetAt(clientX, clientY) {

        const rect = this.root.getBoundingClientRect();

        const radius = Math.min(rect.width, rect.height) / 2;

        if (!radius) {
            return { x: 0, y: 0 };
        }

        // Step450B: spin offset in rotated-app local axes.
        const local = localDeltaFor(this.root,
            clientX - (rect.left + rect.width / 2),
            clientY - (rect.top + rect.height / 2));
        const dx = local.x;
        const dy = local.y;

        const tip = normaliseTipOffset(dx / radius, -(dy / radius));

        // Non-finite input fails to centre-ball rather than
        // poisoning the controller; see normaliseTipOffset.
        return { x: tip.x, y: tip.y };

    }

    /**
     * The widget's own radius, in CSS pixels.
     *
     * Read from layout rather than from a constant because the
     * widget is 96px on desktop and 78px at the <=900px
     * breakpoint, and this file must not know which one is in
     * force. Returns null when there is no layout to read - jsdom
     * and any headless construction report 0 - so the caller can
     * fall back rather than collapse the tip onto the centre.
     */
    _widgetRadius() {

        const rect = this.root.getBoundingClientRect();

        const radius = Math.min(rect.width, rect.height) / 2;

        return radius > 0 ? radius : null;

    }

    _render() {

        if (!this.available) {
            return;
        }

        // ---- CP309-B: THE TIP IS PLACED BY THE SAME RADIUS THE
        //      POINTER WAS MEASURED AGAINST ----
        //
        // _offsetAt divides the pointer delta by this exact
        // radius; placing the dot back at `offset * radius` makes
        // rendering the precise inverse of input, so the dot lands
        // under the finger at every breakpoint and a full-magnitude
        // offset lands ON the ball's edge - never outside it.
        //
        // What this replaces: a hard-coded `* 50`. The comment
        // above it claimed the number was a percentage of the
        // widget's half-width, but it was written into a `px`
        // translate, so it was 50 CSS pixels at every breakpoint.
        // On desktop (96px wide, radius 48) that overshot the edge
        // by 2px. At the mobile breakpoint (78px wide, radius 39)
        // it put the dot 11px OUTSIDE the drawn ball, and the
        // widget has no overflow clip to hide it.
        //
        // WHY THIS IS SAFE: presentation only. this.x / this.y are
        // untouched, normaliseTipOffset still owns the clamp, the
        // emitted englishX / englishY and the server payload are
        // unchanged, and nothing here is read by the shot path.
        // The desktop change is 50px -> 48px at full deflection,
        // which removes an existing 2px overhang rather than
        // restyling the control.
        //
        // FALLBACK: 48 is the desktop radius (96px / 2, the
        // `.p3d-english` width in this file's own CSS). It applies
        // only where there is no layout to measure, which is the
        // behaviour that was in force before this change.
        const radius = this._widgetRadius() ?? 48;

        // y is negated on the way back out for the same reason it
        // was negated on the way in; see _offsetAt.
        const px = this.x * radius;
        const py = -this.y * radius;

        this.tip.style.transform =
            `translate(${px}px, ${py}px)`;

        // Step435B: arrows changed spin silently - the
        // label never named the offset. Name it in words
        // so the focused control announces its value.
        const pct = (v) => `${Math.round(Math.abs(v) * 100)}%`;
        const parts = [];
        if (this.y > 0.01) parts.push(`follow ${pct(this.y)}`);
        if (this.y < -0.01) parts.push(`draw ${pct(this.y)}`);
        if (this.x < -0.01) parts.push(`left ${pct(this.x)}`);
        if (this.x > 0.01) parts.push(`right ${pct(this.x)}`);
        this.root.setAttribute?.("aria-label",
            "Cue ball spin: " +
            (parts.length ? parts.join(", ") : "centre"));

    }

    _onDown(event) {

        if (!this._usable) {
            return;
        }

        // Stops the canvas beneath treating the same press as an
        // aim gesture, which would swing the cue while the player
        // is choosing a tip offset.
        event.stopPropagation();

        if (event.preventDefault) {
            event.preventDefault();
        }

        this.dragging = true;
        this.pointerId = event.pointerId;
        this._moved = false;
        this._downX = event.clientX;
        this._downY = event.clientY;

        this.root.classList.add("p3d-english--active");

        // Keeps the drag attached when the finger or cursor leaves
        // the circle. Guarded: the property does not exist in the
        // headless DOM the tests build.
        if (typeof this.root.setPointerCapture === "function") {
            try {
                this.root.setPointerCapture(event.pointerId);
            } catch {
                // A pointer that has already been released cannot
                // be captured. Not fatal - the window listeners
                // below still carry the drag.
            }
        }

        // The tip goes where the ball is pressed, and a drag takes it
        // from there. A tap opened a row of five buttons here, FOLLOW to
        // CENTRE, which lay over the table (out on the owner's word, 2
        // Jan 2027); the middle does what CENTRE did.
        const at = this._offsetAt(event.clientX, event.clientY);

        if (Math.hypot(at.x, at.y) < MIDDLE) {
            this.setTip(0, 0);
        } else {
            this.setTip(at.x, at.y);
        }

    }

    _onMove(event) {

        if (!this.dragging) {
            return;
        }

        // One pointer owns the drag. A second finger elsewhere on
        // the screen must not steer the tip.
        if (
            this.pointerId !== null &&
            event.pointerId !== undefined &&
            event.pointerId !== this.pointerId
        ) {
            return;
        }

        // A tap trembles; that isn't a drag yet. Once it is one, it
        // stays one, back to where it began too.
        if (!this._moved && Math.hypot(
            event.clientX - this._downX,
            event.clientY - this._downY) < TAP_SLOP) {
            return;
        }

        this._moved = true;

        const at = this._offsetAt(event.clientX, event.clientY);

        this.setTip(at.x, at.y);

    }

    _onUp(event) {

        if (!this.dragging) {
            return;
        }

        if (
            this.pointerId !== null &&
            event &&
            event.pointerId !== undefined &&
            event.pointerId !== this.pointerId
        ) {
            return;
        }

        this.dragging = false;

        if (
            typeof this.root.releasePointerCapture === "function" &&
            this.pointerId !== null
        ) {
            try {
                this.root.releasePointerCapture(this.pointerId);
            } catch {
                // Already released; nothing to undo.
            }
        }

        this.pointerId = null;

        this.root.classList.remove("p3d-english--active");

        // The offset stays where it was put. Letting go of the tip
        // is not the same as choosing centre-ball, and the shot has
        // not been taken yet.

    }

    dispose() {

        if (!this.available) {
            return;
        }

        this.root.removeEventListener("pointerdown", this._onDown);
        this.root.removeEventListener("keydown", this._onKey);

        if (typeof window !== "undefined") {
            window.removeEventListener("pointermove", this._onMove);
            window.removeEventListener("pointerup", this._onUp);
            window.removeEventListener("pointercancel", this._onUp);
        }

        this.root.remove();

        this.onEnglish = null;

    }

}
