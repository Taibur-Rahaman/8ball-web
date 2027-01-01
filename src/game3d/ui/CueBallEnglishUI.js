// ============================================================
// CUE BALL ENGLISH UI
// ============================================================
//
// The tip-offset control: a small cue ball the player drags a
// contact point around. Its whole output is a point in the unit
// disc, which ShotController3D turns into spin through CueStrike.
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

/* WS6: tappable spin presets - a tap chooses a tip offset
   without dragging the dot. They sit above the ball, in a row,
   so they never cover the table the player is aiming at.

   ---- ANCHORED INWARD, NOT CENTRED (2026-12-15) ----
   The row is ~240px wide and was centred on a 56-96px disc
   that stands at a screen edge, so half the row - DRAW and
   FOLLOW included - hung off the glass and was clipped (live
   sweep). The row now anchors to the disc edge nearest the
   screen edge and extends inward: left-aligned where the disc
   is bottom-left (desktop, landscape phone), right-aligned in
   portrait where arenaTheme moves the disc to the right
   column. Wrapping is the backstop on a very narrow screen. */
.p3d-english__presets {
    position: absolute;
    left: auto;
    right: 0;
    bottom: calc(100% + 8px);
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px;
    width: max-content;
    max-width: calc(100vw - 16px);
    pointer-events: auto;
}
@media (orientation: portrait) and (max-width: 700px) {
    .p3d-english__presets {
        left: auto;
        right: 0;
        justify-content: flex-end;
        bottom: calc(100% + 56px);
    }
    /* Step 319 (2026-12-22): dead portrait .p3d-english__preset min-width:40px rule removed whole (the unconditional rule below redeclares it). */
}
.p3d-english__preset {
    min-width: 40px;
    height: 28px;
    padding: 0 6px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.22);
    background: rgba(12, 14, 18, 0.82);
    color: rgba(255, 255, 255, 0.88);
    font: 700 11px/1 system-ui, sans-serif;
    letter-spacing: 0.04em;
    cursor: pointer;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
}
.p3d-english__preset:active {
    background: rgba(210, 74, 46, 0.55);
}
.p3d-english--disabled .p3d-english__presets {
    opacity: 0.34;
    pointer-events: none;
}

/* Wave 26 B4: prototype .spin ball and cut preset chips. */
.p3d-english.px {
    background: radial-gradient(circle at 35% 30%, #ffffff,
        #d9d6c8 60%, #9d9a8c);
    box-shadow: 0 6px 14px rgba(0,0,0,0.6),
        inset 0 -6px 12px rgba(0,0,0,0.22);
}
.p3d-english.px .p3d-english__tip {
    background: #d6362b; border: 2px solid #ffffff;
}
.p3d-english.px .p3d-english__preset {
    border: 0; border-radius: 0;
    clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px),
        calc(100% - 6px) 100%, 0 100%, 0 6px);
    background: rgba(198,255,90,0.09); color: #C6FF5A;
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42);
    font-family: "Barlow Condensed", sans-serif; font-weight: 800;
    letter-spacing: 0.05em; text-transform: uppercase;
}
.p3d-english.px .p3d-english__preset:active {
    background: rgba(198,255,90,0.28); color: #eef1e8;
}
@media (orientation: landscape) and (max-height: 520px) {
    .p3d-english__presets { left: 0; right: auto; justify-content: flex-start; }
}
@media (max-width: 900px) {
    .p3d-english {
        width: 78px;
        height: 78px;
        right: max(10px, env(safe-area-inset-right)); left: auto;
        bottom: max(64px, env(safe-area-inset-bottom));
    }
    .p3d-english__preset { min-width: 44px; height: 40px; }
    .p3d-english__tip {
        width: 17px;
        height: 17px;
        margin: -8.5px 0 0 -8.5px;
    }
}

/* ---- FINAL MATCH RAILS (Batch F, Sir 22 Dec) ----
   Portrait: SPIN stands in the right rail under the winner pill,
   POWER under it, FINE AIM at the foot - the FinalMatch order.
   The preset row is fixed above SHOOT instead of riding the disc
   (it would cover the header from up there). Landscape/wide:
   SPIN on the left rail. Rounded chips, no cut corners. */
.p3d-english.px .p3d-english__preset{clip-path:none;border-radius:10px;background:linear-gradient(180deg,#20291a,#0d120d);border:1px solid rgba(198,255,90,.35);box-shadow:none}
@media (orientation:portrait) and (max-width:700px){
 .px.p3d-english{right:max(8px,env(safe-area-inset-right));left:auto;top:238px;bottom:auto;width:56px;height:56px}
 .px.p3d-english .p3d-english__presets{position:fixed;right:72px;left:auto;bottom:calc(128px + env(safe-area-inset-bottom));justify-content:flex-end}
}
@media (orientation:landscape) and (max-height:520px){
 .px.p3d-english{left:max(14px,env(safe-area-inset-left));right:auto;top:196px;bottom:auto;width:62px;height:62px}
 .px.p3d-english .p3d-english__presets{position:fixed;left:96px;right:auto;bottom:calc(14px + env(safe-area-inset-bottom));justify-content:flex-start}
}
@media (min-width:901px){
 .px.p3d-english{left:28px;right:auto;bottom:76px;width:84px;height:84px}
}


/* Batch F wide: preset row extends right from the left-rail disc
   (right-anchoring it hung FOLLOW/DRAW off the glass). */
@media (min-width:901px){
 .px.p3d-english .p3d-english__presets{left:0;right:auto;justify-content:flex-start}
}


/* ---- Step446D items 13-15: SPIN in the portrait rail under the
   prize; landscape it stands in the horizontal bottom panel,
   label above inside the panel strip. Preset popup anchors to
   the rail/panel (transient menu). */
@media (orientation:portrait){
 #app .px.px.p3d-english{top:272px;bottom:auto;left:auto;right:calc((var(--s446-rail,clamp(54px,15dvw,64px)) - 40px)/2);width:46px;height:46px}
 #app .px.px.p3d-english .p3d-english__presets{top:272px;bottom:auto;left:auto;right:calc(var(--s446-rail,clamp(54px,15dvw,64px)) + 12px)}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-english{top:242px}
 #app .px.px.p3d-english .p3d-english__presets{top:242px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-english{top:auto;bottom:4px;left:222px;right:auto;width:42px;height:42px}
 #app .px.px.p3d-english::before{top:-16px;bottom:auto}
 #app .px.px.p3d-english .p3d-english__presets{top:auto;bottom:66px;left:222px;right:auto}
}


/* Step448: spin in slim rail/column beside table (design). */
@media (orientation:portrait){
 #app .px.px.p3d-english{top:214px;bottom:auto;left:auto;right:9px;width:46px;height:46px}
 #app .px.px.p3d-english .p3d-english__presets{top:214px;bottom:auto;left:auto;right:66px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-english{top:192px;width:42px;height:42px;right:11px}
 #app .px.px.p3d-english .p3d-english__presets{top:192px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-english{top:146px;bottom:auto;left:calc(var(--s448-colx,6px) + 5px);right:auto;width:46px;height:46px}
 #app .px.px.p3d-english::before{top:auto;bottom:-16px}
 #app .px.px.p3d-english .p3d-english__presets{top:146px;bottom:auto;left:calc(var(--s448-colx,6px) + 62px);right:auto}
}

/* Step449B spin centred in slim rail/column. */
@media (orientation:portrait){
 #app .px.px.p3d-english{top:190px;right:5px;width:46px;height:46px}
 #app .px.px.p3d-english .p3d-english__presets{top:190px;right:62px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-english{top:172px;right:7px;width:42px;height:42px}
 #app .px.px.p3d-english .p3d-english__presets{top:172px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-english{top:136px;left:calc(var(--s448-colx,6px) + 5px)}
 #app .px.px.p3d-english .p3d-english__presets{top:136px;left:calc(var(--s448-colx,6px) + 62px)}
}

/* Step450B cycle18 spin centred in 52px rail/column. */
@media (orientation:portrait){
 #app .px.px.p3d-english{top:178px!important;right:4px!important;width:44px!important;height:44px!important}
 #app .px.px.p3d-english .p3d-english__presets{top:178px!important;right:56px!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-english{top:162px!important;right:6px!important;width:40px!important;height:40px!important}
 #app .px.px.p3d-english .p3d-english__presets{top:162px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-english{top:128px!important;left:calc(var(--s448-colx,2px) + 2px)!important;width:44px!important;height:44px!important}
 #app .px.px.p3d-english .p3d-english__presets{top:128px!important;left:calc(var(--s448-colx,2px) + 54px)!important}
}
/* Step453B: rail-inside rule moved into the stylesheet - in
   Step452B it sat inside the spin pct template, polluting the
   aria-label ("right 60% /* Step452B...") and never applying. */
@media (orientation:portrait){#app .px.px.p3d-english{right:6px!important}}

/* Step455A spin design slot, above sidebar surface. */
#app .px.px.p3d-english{z-index:6!important}
@media (orientation:portrait){
 #app .px.px.p3d-english{top:246px!important;right:4px!important;width:46px!important;height:46px!important}
 #app .px.px.p3d-english .p3d-english__presets{top:246px!important;right:58px!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-english{top:198px!important;width:42px!important;height:42px!important}
 #app .px.px.p3d-english .p3d-english__presets{top:198px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-english{top:158px!important;left:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2705 - 23px)!important;width:46px!important;height:46px!important}
 #app .px.px.p3d-english .p3d-english__presets{top:158px!important;left:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2705 + 31px)!important}
}
@media (orientation:landscape) and (max-height:340px){
 #app .px.px.p3d-english{top:128px!important;left:4px!important;width:44px!important;height:44px!important}
 #app .px.px.p3d-english .p3d-english__presets{top:128px!important;left:56px!important}
}

@media (orientation:portrait) and (max-height:800px){
 #app .px.px.p3d-english{top:198px!important;width:42px!important;height:42px!important}
 #app .px.px.p3d-english .p3d-english__presets{top:198px!important}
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
        // the focus order with label "Cue ball spin". The disc
        // had no role/label/tabindex, so keyboard focus fell
        // through to the invisible preset buttons and Enter
        // fired FOLLOW unseen. Button semantics + expanded
        // state for the preset popup it toggles.
        this.root.setAttribute?.("role", "button");
        this.root.setAttribute?.("aria-label", "Cue ball spin");
        this.root.setAttribute?.("aria-expanded", "false");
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

        // WS6: tappable spin presets (FOLLOW / DRAW / LEFT /
        // RIGHT / CENTRE - "TOP" renamed 2026-12-15: follow is
        // what the player is choosing). The drag is precise; a
        // tap is fast. Both
        // report the same normalised offset through onEnglish,
        // so the shot controller cannot tell them apart - which
        // is the point.
        this.presets = document.createElement("div");
        this.presets.className = "p3d-english__presets";

        this.presetButtons = {};

        for (const [key, x, y, label] of [
            ["top", 0, 1, "FOLLOW"],
            ["draw", 0, -1, "DRAW"],
            ["left", -1, 0, "LEFT"],
            ["right", 1, 0, "RIGHT"],
            ["centre", 0, 0, "CENTRE"]
        ]) {

            const button = document.createElement("button");

            button.type = "button";
            button.tabIndex = -1;
            button.className = "p3d-english__preset";
            button.textContent = label;

            if (typeof button.setAttribute === "function") {
                button.setAttribute(
                    "aria-label", `Spin: ${label.toLowerCase()}`);
            }

            button.addEventListener("click", (event) => {

                if (event && typeof event.stopPropagation === "function") {
                    event.stopPropagation();
                }

                this.setPreset(x, y);
                this._setPresetsOpen(false);
                // Step434B: picking hid the focused preset and
                // dropped focus to BODY; hand it back to spin.
                try {
                    if (typeof document !== "undefined" &&
                        this.presets.contains?.(
                            document.activeElement)) {
                        this.root.focus?.();
                    }
                } catch { /* stub */ }

            });

            this.presetButtons[key] = button;
            this.presets.appendChild(button);

        }

        this.root.appendChild(this.presets);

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
        // Step442B: Escape only closed the preset popup when
        // focus sat inside this root (probe-measured P+L:
        // focus on the power slider + presets open + Escape
        // stacked the Leave sheet with the popup still open
        // behind it). Same capture-phase document guard the
        // quick-chat bar got in Step433B: Escape closes the
        // popup wherever focus sits, and never reaches the
        // HUD Escape -> Leave listener. Focus is only handed
        // back to the spin ball when it was inside the popup.
        this._onEscape = (event) => {
            if (!event || event.key !== "Escape" ||
                !this._usable ||
                !this.root.classList.contains(
                    "p3d-english--presets-open")) {
                return;
            }
            // Step444B: Leave modal sits above the preset
            // popup (EXIT tapped with presets open);
            // Escape closes Leave first, not the popup
            // beneath it (probe P+L).
            try {
                if (document.querySelector?.(
                        ".p3d-exit.p3d-over--show")) {
                    return;
                }
            } catch { /* stub */ }
            event.preventDefault?.();
            event.stopPropagation?.();
            const focusInside = typeof document !==
                "undefined" && this.root.contains?.(
                    document.activeElement);
            this._setPresetsOpen(false);
            if (focusInside) {
                this.root.focus?.();
            }
        };
        if (typeof document !== "undefined" &&
            typeof document.addEventListener === "function") {
            document.addEventListener(
                "keydown", this._onEscape, true);
        }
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
        this._setPresetsOpen(false);

        this._render();

    }

    _setPresetsOpen(open) {
        this.root.classList.toggle(
            "p3d-english--presets-open", Boolean(open));
        this.root.setAttribute?.(
            "aria-expanded", open ? "true" : "false");
        // Step436B: closing fades over .18s (visibility
        // transition), during which the presets were still
        // tabbable - Tab-close landed back on the vanishing
        // FOLLOW (probe-measured). Take them out of the tab
        // order the moment the popup closes.
        for (const btn of Object.values(
                this.presetButtons || {})) {
            btn.tabIndex = open ? 0 : -1;
        }
    }

    // Keyboard path (Step432B): Enter/Space toggles presets,
    // arrows nudge the tip a quarter-disc (same clamp/emit as
    // drag via setPreset), Escape closes presets without
    // reaching the HUD Escape -> exit-sheet listener.
    _onKey(event) {
        if (!this._usable || !event) return;
        const key = event.key;
        // Step434B: keys pressed ON a preset button belong to
        // that button. They used to bubble here: ArrowUp on
        // FOLLOW nudged spin unseen, Enter toggled the popup
        // as well as picking. Arrows now walk the presets,
        // Enter/Space keep the native pick, Escape closes
        // and returns focus to the spin ball.
        const presetBtn = event.target &&
            event.target.classList?.contains?.(
                "p3d-english__preset") ? event.target : null;
        if (presetBtn) {
            const btns = Object.values(this.presetButtons || {});
            const i = btns.indexOf(presetBtn);
            if (key === "ArrowRight" || key === "ArrowDown") {
                event.preventDefault?.();
                btns[(i + 1) % btns.length]?.focus?.();
            } else if (key === "ArrowLeft" ||
                key === "ArrowUp") {
                event.preventDefault?.();
                btns[(i - 1 + btns.length) %
                    btns.length]?.focus?.();
            } else if (key === "Escape") {
                event.preventDefault?.();
                event.stopPropagation?.();
                this._setPresetsOpen(false);
                this.root.focus?.();
            } else if (key === "Tab") {
                // Step436B: Tab past the last preset walked
                // the board (fine aim, SHOOT) with the popup
                // still open + aria-expanded=true - the
                // EmoteBar defect of Step435B. Close it and
                // hand focus to the spin ball first, so the
                // browser's own Tab then moves on from there.
                this._setPresetsOpen(false);
                this.root.focus?.();
            }
            return;
        }
        const step = 0.25;
        const moves = {
            ArrowUp: [0, step], ArrowDown: [0, -step],
            ArrowLeft: [-step, 0], ArrowRight: [step, 0]
        };
        if (key === "Enter" || key === " ") {
            event.preventDefault?.();
            this._setPresetsOpen(!this.root.classList.contains(
                "p3d-english--presets-open"));
        } else if (moves[key]) {
            event.preventDefault?.();
            const [dx, dy] = moves[key];
            this.setPreset(this.x + dx, this.y + dy);
        } else if (key === "Home" || key === "0") {
            // Step435B: no keyboard way back to centre-ball
            // short of arrowing home; Home/0 centre it.
            event.preventDefault?.();
            this.setPreset(0, 0);
        } else if (key === "Escape" && this.root.classList.contains(
            "p3d-english--presets-open")) {
            event.preventDefault?.();
            event.stopPropagation?.();
            this._setPresetsOpen(false);
        }
    }

    /**
     * Chooses a tip offset by tapping a preset, rather than by
     * dragging the dot. Same clamp, same emit, same values the
     * drag produces - the preset is a shortcut to a position,
     * not a second input.
     *
     * A tap while the widget is unusable does nothing, like a
     * drag there would.
     *
     * @param {number} x - lateral tip offset, -1..1
     * @param {number} y - vertical tip offset, -1..1
     * @returns {{x:number, y:number}} the offset now in force
     */
    setPreset(x, y) {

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

        // Step436B: preset buttons never said which one is
        // in force (colour/dot only). aria-pressed tracks
        // the exact preset offset; a dragged/arrows offset
        // between presets presses none.
        const presetAt = {
            top: [0, 1], draw: [0, -1], left: [-1, 0],
            right: [1, 0], centre: [0, 0]
        };
        for (const [key, btn] of Object.entries(
                this.presetButtons || {})) {
            const at = presetAt[key];
            btn.setAttribute?.("aria-pressed",
                at && this.x === at[0] && this.y === at[1]
                    ? "true" : "false");
        }

    }

    _emit(clientX, clientY) {

        const next = this._offsetAt(clientX, clientY);

        this.x = next.x;
        this.y = next.y;

        this._render();

        if (this.onEnglish) {
            this.onEnglish(this.x, this.y);
        }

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

        // Step500: no emit on press. A tap on the disc toggles
        // the preset popup (see _onUp) - it used to ALSO set the
        // spin to wherever the tap landed, so opening the presets
        // silently changed the shot. The offset moves only once
        // the finger actually drags (past the tap slop in _onMove).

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

        // Inside tap slop: still a tap, spin untouched.
        if (Math.hypot(event.clientX - (this._downX ?? event.clientX),
                event.clientY - (this._downY ?? event.clientY)) < 6) {
            return;
        }

        this._emit(event.clientX, event.clientY);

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

        // A tap (not a drag) on the disc toggles the preset popup:
        // presets live off-table in the FinalMatch layout.
        if (event && typeof event.clientX === "number" &&
            Math.hypot(event.clientX - (this._downX ?? event.clientX),
                event.clientY - (this._downY ?? event.clientY)) < 6) {
            this._setPresetsOpen(!this.root.classList.contains(
                "p3d-english--presets-open"));
        }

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
        if (typeof document !== "undefined" &&
            typeof document.removeEventListener === "function" &&
            this._onEscape) {
            document.removeEventListener(
                "keydown", this._onEscape, true);
        }

        if (typeof window !== "undefined") {
            window.removeEventListener("pointermove", this._onMove);
            window.removeEventListener("pointerup", this._onUp);
            window.removeEventListener("pointercancel", this._onUp);
        }

        this.root.remove();

        this.onEnglish = null;

    }

}
