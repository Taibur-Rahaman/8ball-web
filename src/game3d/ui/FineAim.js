// ============================================================
// FINE AIM (2026-12-08)
// ============================================================
//
// On a phone the aim follows a fingertip, and a fingertip covers
// about a ball's width of the table: lining up a thin cut by
// dragging alone is luck. These two buttons turn the aim a hair at
// a time - a tap is a sixth of a degree, holding one sweeps slowly
// and then faster - so a shot can be dragged roughly into place
// and then trimmed.
//
// Input only, exactly like a drag on the cloth: it changes the
// direction the cue points, the shot is whatever direction the aim
// ends with, and that is sent and judged as before. The control
// does not know the rules; it reports a turn and main3d decides
// whether the player may aim at that moment.
//
// Kept out of gameplay/ (the physics digest's scope), like cueHold.

const STYLE_ID = "pool3d-fineaim-style";

/** One tap: a sixth of a degree, in radians. */
export const FINE_STEP = (Math.PI / 180) / 6;

/** Holding: wait this long, then repeat this often. */
export const HOLD_DELAY_MS = 320;
export const HOLD_EVERY_MS = 45;

/** After this many repeats a held button turns three times as fast. */
export const FAST_AFTER = 22;
export const FAST_FACTOR = 3;

/**
 * Step488 hold speed: ramp 1x -> FAST_FACTOR linearly over
 * the first FAST_AFTER repeats instead of jumping 1x -> 3x
 * in one 45ms tick (the aim lurched past thin cuts). First
 * repeat is exactly 1x; by repeat FAST_AFTER + 1 it is the
 * full FAST_FACTOR, so a long hold sweeps as fast as before.
 */
export function holdFactor(repeats) {
    const t = Math.max(0, Math.min(1,
        (repeats - 1) / FAST_AFTER));
    return 1 + (FAST_FACTOR - 1) * t;
}

const CSS = `
/* Step 293 (2026-12-22): dead fineaim btn-down selector pruned, active kept; provably selector-only in production, no dynamic construction. */
.p3d-fineaim {
    position: absolute;
    z-index: 5;
    display: none;
    gap: 4px;
    pointer-events: auto;
    touch-action: none;
    -webkit-user-select: none; user-select: none;
}
.p3d-fineaim__btn {
    width: 30px; height: 42px;
    padding: 0;
    display: grid; place-items: center;
    text-align: center; box-sizing: border-box;
    border-radius: 10px;
    border: 1px solid rgba(198, 255, 90, 0.45);
    background: rgba(7, 9, 6, 0.9);
    color: #C6FF5A;
    font: 800 20px/1 system-ui, sans-serif;
    cursor: pointer;
    position: relative;
    -webkit-tap-highlight-color: transparent;
    touch-action: none;
}
/* an invisible margin round each, so a thumb need not be exact.
   Step488: vertical reach is 1px, not 5px - the stack gap is
   2px, so -5px made neighbouring buttons' hit areas overlap
   by 8px and the later button stole taps meant for the one
   above it (left/right/zoom misfires at the seam). */
.p3d-fineaim__btn::after { content: ""; position: absolute; inset: -1px -2px; }
.p3d-fineaim__btn:active { background: rgba(198, 255, 90, 0.22); }
/* WS6: the zoom button is a word, not a chevron - wider, and
   small enough to read at this size. */
.p3d-fineaim__btn--zoom {
    width: 52px;
    font-size: 11px;
    letter-spacing: 0.08em;
}
.p3d-fineaim__btn--zoom.p3d-fineaim__btn--on {
    background: rgba(198, 255, 90, 0.28);
}
.p3d-fineaim::before {
    content: "AIM"; position: absolute; left: 0; right: 0; top: -15px; text-align: center;
    font: italic 800 12px/1 "Barlow Condensed", system-ui, sans-serif; letter-spacing: 0.04em;
    color: #C6FF5A; pointer-events: none;
}
/* Only on a phone's two layouts, where the aim is a finger. A mouse
   already points exactly. */
@media (orientation: portrait) and (max-width: 700px) {
    .p3d-fineaim {
        display: flex;
        right: max(4px, env(safe-area-inset-right));
        bottom: calc(max(26px, env(safe-area-inset-bottom)) + 84px);
    }
}
@media (orientation: landscape) and (max-height: 520px) {
    .p3d-fineaim {
        display: flex;
        left: calc(max(6px, env(safe-area-inset-left)) + 10px);
        bottom: calc(max(10px, env(safe-area-inset-bottom)) + 76px);
    }
}
.p3d-hud--inactive .p3d-fineaim { display: none; }

/* ---- FINAL MATCH RAILS (Batch F, Sir 22 Dec) ----
   FINE AIM at the foot of the portrait right rail, under POWER;
   on the landscape left rail under SPIN. Label as drawn. */
.p3d-fineaim::before{content:"FINE AIM";color:#A9B2A2;left:50%;right:auto;transform:translateX(-50%);white-space:nowrap;font-size:11px;letter-spacing:0}/* Lane4: label sw64>cw42 clipped at portrait right rail */
.p3d-fineaim__btn{border-radius:12px;background:linear-gradient(180deg,#20291a,#0d120d);border:1px solid rgba(237,239,232,.16);color:#EEF1E8}
@media (orientation:portrait) and (max-width:700px){
 .p3d-fineaim{right:max(6px,env(safe-area-inset-right));bottom:calc(max(26px,env(safe-area-inset-bottom)) + 34px);flex-direction:column}
 .p3d-fineaim__btn{width:44px;height:38px}
 .p3d-fineaim__btn--zoom{width:44px;font-size:11px}
}
@media (orientation:landscape) and (max-height:520px){
 .p3d-fineaim{left:max(14px,env(safe-area-inset-left));bottom:calc(max(10px,env(safe-area-inset-bottom)) + 56px)}
}


/* ---- Step446D items 13-15: FINE AIM at the foot of the portrait
   rail; landscape it lies flat in the horizontal panel (three
   buttons in a row, label above inside the panel strip). */
@media (orientation:portrait) and (max-width:700px){
 #app .p3d-fineaim.p3d-fineaim{display:flex;flex-direction:column;top:auto;bottom:94px;left:auto;right:calc((var(--s446-rail,clamp(54px,15dvw,64px)) - 38px)/2);width:44px;height:92px}
 #app .p3d-fineaim.p3d-fineaim::before{top:-16px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{display:flex;flex-direction:row;top:auto;bottom:4px;left:268px;right:auto;width:120px;height:42px}
 #app .p3d-fineaim.p3d-fineaim .p3d-fineaim__btn{width:auto;flex:1 1 0;min-height:42px}
 #app .p3d-fineaim.p3d-fineaim::before{top:-16px;left:50%;transform:translateX(-50%)}
}


/* Step448: fine aim foot of slim rail / left column (design). */
@media (orientation:portrait) and (max-width:700px){
 #app .p3d-fineaim.p3d-fineaim{display:flex;flex-direction:column;top:auto;bottom:64px;left:auto;right:10px;width:44px;height:92px}
 #app .p3d-fineaim.p3d-fineaim::before{top:-16px;bottom:auto}
}
@media (orientation:portrait) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{bottom:58px;height:84px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{display:flex;flex-direction:column;top:auto;bottom:64px;left:calc(var(--s448-colx,6px) + 6px);right:auto;width:44px;height:84px}
 #app .p3d-fineaim.p3d-fineaim .p3d-fineaim__btn{width:44px;flex:1 1 0;min-height:0}
 #app .p3d-fineaim.p3d-fineaim::before{top:auto;bottom:-16px;left:50%;transform:translateX(-50%)}
}

/* Step449B fine aim foot of rail/column, clear of strip/chat. */
@media (orientation:portrait) and (max-width:700px){
 #app .p3d-fineaim.p3d-fineaim{bottom:58px;right:6px;width:44px;height:88px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{bottom:52px;height:80px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{bottom:46px;left:calc(var(--s448-colx,6px) + 6px);height:80px}
}


@media (orientation:landscape) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{bottom:52px}
 #app .p3d-fineaim.p3d-fineaim::before{top:-16px;bottom:auto}
}

/* Step450B cycle18 fine aim foot of 52px rail/column. */
@media (orientation:portrait) and (max-width:700px){
 #app .p3d-fineaim.p3d-fineaim{top:calc(128px + (100dvh - 176px - var(--s449-bh,600px))/2 + var(--s449-bh,600px) - 92px)!important;bottom:auto!important;right:4px!important;width:44px!important;height:86px!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{top:calc(116px + (100dvh - 164px - var(--s449-bh,400px))/2 + var(--s449-bh,400px) - 86px)!important;height:80px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{bottom:44px!important;left:calc(var(--s448-colx,2px) + 2px)!important;height:80px!important}
}


/* Step452B FINE AIM label inside 44px rail */
.p3d-fineaim::before{width:48px!important;left:50%!important;transform:translateX(-50%)!important;font-size:11px!important;letter-spacing:0!important;text-align:center!important;overflow:visible!important;white-space:normal!important;line-height:1.05!important}
@media (orientation:portrait){#app .p3d-fineaim.p3d-fineaim{right:6px!important}}
/* Step454B: three buttons in an 86/80px column shrank to
   ~26px tall tap targets (Sir phone rail). Stack is now
   118/112px, buttons flex to ~38/36px, top shifted up by
   the same amount; power track shortened to end above it
   (AimPowerUI Step454B). Short landscape keeps 96px so the
   stack clears SPIN. */
#app .p3d-fineaim.p3d-fineaim{gap:2px}
#app .p3d-fineaim.p3d-fineaim .p3d-fineaim__btn{flex:1 1 0;min-height:0}
@media (orientation:portrait) and (max-width:700px){
 #app .p3d-fineaim.p3d-fineaim{top:calc(128px + (100dvh - 176px - var(--s449-bh,600px))/2 + var(--s449-bh,600px) - 124px)!important;height:118px!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{top:calc(116px + (100dvh - 164px - var(--s449-bh,400px))/2 + var(--s449-bh,400px) - 118px)!important;height:112px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{bottom:44px!important;height:112px!important}
}
@media (orientation:landscape) and (max-height:340px){
 #app .p3d-fineaim.p3d-fineaim{bottom:40px!important;height:92px!important}
}


/* Step455A fine-aim design slot (118px tap stack kept P). */
#app .p3d-fineaim.p3d-fineaim{z-index:6!important}
@media (orientation:portrait) and (max-width:700px){
 #app .p3d-fineaim.p3d-fineaim{top:auto!important;bottom:97px!important;right:5px!important;width:44px!important;height:118px!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{bottom:88px!important;height:112px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-fineaim.p3d-fineaim{top:auto!important;bottom:64px!important;left:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2705 - 22px)!important;width:44px!important;height:104px!important}
}
@media (orientation:landscape) and (max-height:340px){
 #app .p3d-fineaim.p3d-fineaim{bottom:44px!important;left:4px!important;height:92px!important}
}

@media (orientation:portrait) and (max-height:800px){
 #app .p3d-fineaim.p3d-fineaim{bottom:88px!important;height:112px!important}
}

/* Step484 Claude landscape: fine aim left column under spin */
@media (orientation:landscape){
 #app .p3d-fineaim.p3d-fineaim{left:34px!important;right:auto!important;top:calc(min(38dvh,330px) + 86px)!important;bottom:auto!important;width:44px!important;height:110px!important}
}
@media (orientation:landscape) and (max-height:520px){
 #app .p3d-fineaim.p3d-fineaim{left:24px!important;top:224px!important;height:92px!important}
}
`;

function ensureStyle(doc) {

    if (!doc.head || doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

export default class FineAim {

    /**
     * @param {object} options
     * @param {(turn: number) => void} options.onTurn - asked to turn
     *   the aim by this many radians; positive is clockwise as the
     *   player sees the table
     * @param {() => void} [options.onZoom] - WS6: asked to toggle
     *   the zoomed pocket view; the scene decides whether there
     *   is a pocket to zoom to
     * @param {Document} [options.document]
     * @param {Function} [options.setTimeout]
     * @param {Function} [options.clearTimeout]
     */
    constructor(options = {}) {

        const {
            onTurn = null,
            onZoom = null,
            document: doc = (typeof document !== "undefined" ? document : null),
            setTimeout: setTimer = (typeof setTimeout === "function"
                ? (fn, ms) => setTimeout(fn, ms) : null),
            clearTimeout: clearTimer = (typeof clearTimeout === "function"
                ? (id) => clearTimeout(id) : null)
        } = options;

        this.onTurn = onTurn;
        this.onZoom = onZoom;
        this.doc = doc;
        this._setTimer = setTimer;
        this._clearTimer = clearTimer;

        this._timer = null;
        this._held = 0;
        this._repeats = 0;
        // Step488: the pointer that owns the hold, so a
        // second finger lifting cannot cancel the first
        // finger's hold (and vice versa).
        this._pointerId = null;

        this.element = null;
        this.buttons = {};

        if (!doc) {
            return;
        }

        ensureStyle(doc);

        this.element = doc.createElement("div");
        this.element.className = "p3d-fineaim";

        for (const [key, sign, glyph, label] of [
            ["left", -1, "‹", "Turn the aim a little left"],
            ["right", 1, "›", "Turn the aim a little right"]
        ]) {

            const button = doc.createElement("button");

            button.type = "button";
            button.className = "p3d-fineaim__btn";
            button.textContent = glyph;
            button.setAttribute?.("aria-label", label);

            button.addEventListener("pointerdown", (event) => {
                event?.preventDefault?.();
                event?.stopPropagation?.();
                // Step488 pointer capture: without it a finger
                // sliding a few px off the 44px button fired
                // pointerleave and killed the hold mid-sweep,
                // and the matching pointerup landed elsewhere.
                // Capture keeps up/cancel routed here; the
                // pointerId guard keeps other fingers out.
                try {
                    button.setPointerCapture?.(event?.pointerId);
                } catch { /* capture is best-effort */ }
                this.press(sign, event?.pointerId ?? null);
            });

            for (const name of ["pointerup", "pointercancel"]) {
                button.addEventListener(name, (event) =>
                    this.release(event?.pointerId ?? null));
            }
            // Capture owns the gesture until up/cancel; a
            // leave only ends the hold when capture did not
            // take (old engines), never mid-captured-sweep.
            button.addEventListener("pointerleave", (event) => {
                let captured = false;
                try {
                    captured = button.hasPointerCapture?.(
                        event?.pointerId) === true;
                } catch { captured = false; }
                if (!captured) {
                    this.release(event?.pointerId ?? null);
                }
            });

            // A keyboard or switch user gets one step per activation.
            button.addEventListener("click", (event) => {
                if (event && event.detail === 0) {
                    this._emit(sign, 1);
                }
            });

            // Step434B: keyboard parity with the pointer hold
            // and Claude spec "arrow keys on fine aim nudge".
            // Holding Enter/Space repeats (keydown auto-repeat;
            // preventDefault stops the native click, so no
            // double step), arrows nudge either way from any
            // fine-aim button.
            button.addEventListener("keydown", (event) => {
                if (!event) return;
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault?.();
                    this._emit(sign, 1);
                } else if (event.key === "ArrowLeft" ||
                    event.key === "ArrowUp") {
                    event.preventDefault?.();
                    this._emit(-1, 1);
                } else if (event.key === "ArrowRight" ||
                    event.key === "ArrowDown") {
                    event.preventDefault?.();
                    this._emit(1, 1);
                }
            });

            this.buttons[key] = button;
            this.element.appendChild(button);

        }

        // WS6: ZOOM - a tap looks down at the pocket the object
        // ball is heading for; a second tap comes back. It is a
        // toggle, not a hold: no press/repeat machinery, and its
        // on-state is painted by the scene's answer.
        const zoom = doc.createElement("button");

        zoom.type = "button";
        zoom.className = "p3d-fineaim__btn p3d-fineaim__btn--zoom";
        zoom.textContent = "ZOOM";
        zoom.setAttribute?.("aria-label", "Zoom to the pocket");
        // Step434B: a toggle must say so; the --on class alone
        // was invisible to assistive tech.
        zoom.setAttribute?.("aria-pressed", "false");

        zoom.addEventListener("pointerdown", (event) => {
            event?.preventDefault?.();
            event?.stopPropagation?.();
            this.zoom();
        });

        // A keyboard or switch user gets the same toggle.
        zoom.addEventListener("keydown", (event) => {
            if (!event) return;
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault?.();
                if (!event.repeat) this.zoom();
            } else if (event.key === "ArrowLeft" ||
                event.key === "ArrowUp") {
                event.preventDefault?.();
                this._emit(-1, 1);
            } else if (event.key === "ArrowRight" ||
                event.key === "ArrowDown") {
                event.preventDefault?.();
                this._emit(1, 1);
            }
        });
        zoom.addEventListener("click", (event) => {
            if (event && event.detail === 0) {
                this.zoom();
            }
        });

        this.buttons.zoom = zoom;
        this.element.appendChild(zoom);

    }

    /** Toggle the zoomed pocket view; the scene says if it took. */
    zoom() {

        if (typeof this.onZoom !== "function") {
            return false;
        }

        const on = this.onZoom() === true;

        if (this.buttons.zoom && this.buttons.zoom.classList) {
            this.buttons.zoom.classList.toggle(
                "p3d-fineaim__btn--on", on);
            this.buttons.zoom.setAttribute?.(
                "aria-pressed", on ? "true" : "false");
        }

        return on;

    }

    _emit(sign, factor) {

        if (typeof this.onTurn === "function") {
            this.onTurn(sign * FINE_STEP * factor);
        }

    }

    /** A finger went down on a button: one step now, more if it stays. */
    press(sign, pointerId = null) {

        this.release();

        this._held = sign;
        this._pointerId = pointerId;
        this._repeats = 0;

        this._emit(sign, 1);

        if (!this._setTimer) {
            return;
        }

        const again = () => {

            if (this._held !== sign) {
                return;
            }

            this._repeats += 1;
            this._emit(sign, holdFactor(this._repeats));
            this._timer = this._setTimer(again, HOLD_EVERY_MS);

        };

        this._timer = this._setTimer(again, HOLD_DELAY_MS);

    }

    /** The finger lifted, slid off, or the browser took the touch.
     * Step488: a release naming a different pointer than the
     * one holding is ignored - a second finger's lift must
     * not cancel the hold. release() with no id (dispose,
     * press-switch, keyboard paths) always ends it. */
    release(pointerId = null) {

        if (pointerId !== null && this._pointerId !== null &&
            pointerId !== this._pointerId) {
            return;
        }

        this._held = 0;
        this._pointerId = null;

        if (this._timer !== null && this._clearTimer) {
            this._clearTimer(this._timer);
        }

        this._timer = null;

    }

    dispose() {

        this.release();

        if (this.element && this.element.parentNode) {
            this.element.parentNode.removeChild(this.element);
        }

    }

}
