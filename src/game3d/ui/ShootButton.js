// ============================================================
// SHOOT BUTTON (WS6, 2026-12-12)
// ============================================================
//
// The P0 backup to drag-to-shoot: a big, always-visible SHOOT
// button while aiming. DOM overlay, for the reasons AimPowerUI
// already sets out.
//
// ---- WHY A BUTTON, NOT A BETTER DRAG ----
// The drag path has three silent failure modes (see
// ShotInput.js): a hidden power meter, a touch canvas that only
// aims, and the break grab that eats the first press. A button
// has none of them: it is visible before any gesture, it fires
// on one tap, and it never goes through the canvas pointer
// handlers at all. It does not replace the drag - a charged drag
// still fires on release, at the charged power - it is the path
// a player can find without being told.
//
// ---- NO GAMEPLAY LOGIC LIVES HERE ----
// It reports a tap and nothing else. GameplayScene owns the
// power it fires with (ShotInput.resolveShootPower), the gates
// (canShootInput) and the shot itself (_fireShot, shared with
// the drag release). A tap while disabled is ignored here and
// never reaches the scene.
//
// Only classList.toggle is used (never add/remove): the
// headless DOM stub in the tests implements toggle/contains
// only, and this file must stay constructible under it.

import { ensureProtoTheme } from "./protoTheme.js";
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

const STYLE_ID = "pool3d-shoot-style";

const CSS = `
/* Raised above the bottom-centre hint strip and shifted off
   centre (2026-12-15): bottom-centre is exactly where the strip
   sits AND where the bottom side pocket is in landscape, so the
   button covered both (live sweep). The strip keeps the bottom
   edge; SHOOT stands a strip-height above it and a pocket-width
   to the right of centre, clear of the power meter and the
   english disc. Large enough for a thumb: 44px is the floor,
   this is bigger on purpose. */
.p3d-shoot {
    position: absolute;
    left: 50%;
    bottom: calc(72px + env(safe-area-inset-bottom));
    transform: translateX(calc(-50% + 96px));
    z-index: 6;
    min-width: 120px;
    min-height: 56px;
    padding: 0 28px;
    border-radius: 999px;
    border: 1px solid rgba(198, 255, 90, 0.65);
    background: rgba(20, 28, 14, 0.92);
    color: #C6FF5A;
    font: 800 20px/1 "Barlow Condensed", system-ui, sans-serif;
    letter-spacing: 0.14em;
    cursor: pointer;
    pointer-events: auto;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
}
.p3d-shoot:active {
    background: rgba(198, 255, 90, 0.25);
}
/* Charged power shows on the button itself, so the tap that
   fires a dragged charge says what it is about to do. */
.p3d-shoot--charged {
    background: rgba(64, 84, 24, 0.95);
}
/* Hidden means unreachable, not just invisible (CP309-B): the
   compound selector outranks the base pointer-events rule. */
.p3d-shoot.p3d-hidden {
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
}
.p3d-shoot--disabled {
    opacity: 0.45;
}
/* Held by a named precondition (venue strictness: "Select
   pocket first"): the reason replaces the label, smaller so
   it fits the pill. Never shown while strictness is off. */
.p3d-shoot--blocked {
    font-size: 15px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    min-width: 168px;
    max-width: calc(100vw - 150px);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
/* Wave 26 B4: prototype lime cut-corner button (.b.l). */
.p3d-shoot.px {
    border: 0; border-radius: 0;
    clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px),
        calc(100% - 10px) 100%, 0 100%, 0 10px);
    background: linear-gradient(180deg, #E2FF93, #C6FF5A 34%,
        #9BE22D 84%, #78B81C 84%, #3B5F0C);
    color: #0B0F05; padding-bottom: 6px;
    font-family: "Barlow Condensed", "Arial Narrow", sans-serif;
    font-weight:800; letter-spacing: 0.05em; text-transform: uppercase;
}
.p3d-shoot.px:active { filter: brightness(0.9); background: linear-gradient(180deg, #E2FF93, #C6FF5A 34%, #9BE22D 84%, #78B81C 84%, #3B5F0C); }
.p3d-shoot.px.p3d-shoot--charged { filter: brightness(1.12) drop-shadow(0 0 12px rgba(198,255,90,0.55)); }
.p3d-shoot.px.p3d-shoot--blocked {
    background: rgba(247,210,80,0.10); color: #F7D250;
    box-shadow: inset 0 0 0 1px rgba(247,210,80,0.5);
}
@media (max-width: 900px) {
    .p3d-shoot {
        min-width: 104px;
        min-height: 52px;
        font-size: 18px;
        /* Above the strip, off the side pocket, and short of the
           spin/power column at the right edge. */
        bottom: calc(62px + env(safe-area-inset-bottom));
        transform: translateX(calc(-50% + 58px));
    }
    .p3d-shoot--blocked {
        min-width: 148px;
        max-width: calc(100vw - 132px);
    }
}

/* ---- FINAL MATCH (Batch F, Sir 22 Dec): rounded lime pill,
   no cut corner. Position unchanged. ---- */
.p3d-shoot.px{clip-path:none;border-radius:999px;background:linear-gradient(180deg,#d8ff8a,#C6FF5A 55%,#9BE22D);box-shadow:0 10px 24px rgba(198,255,90,.28),0 8px 18px rgba(0,0,0,.45)}
.p3d-shoot.px:active{background:linear-gradient(180deg,#d8ff8a,#C6FF5A 55%,#9BE22D)}


/* ---- Step446D items 13-15: SHOOT at the foot of the portrait
   rail (shrinks with the rail on small screens); landscape it
   ends the horizontal bottom panel. Never over the board. */
@media (orientation:portrait){
 #app .px.px.p3d-shoot{top:auto;bottom:48px;left:auto;right:3px;transform:none;width:calc(var(--s446-rail,clamp(54px,15dvw,64px)) - 2px);min-width:0;height:44px;min-height:44px;font-size:14px;padding:0 2px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-shoot{top:auto;bottom:4px;left:auto;right:8px;transform:none;width:84px;min-width:84px;height:42px;min-height:42px;font-size:15px}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:800px){
 #app .px.px.p3d-shoot{width:76px;min-width:76px}
}


/* Step448: SHOOT bottom strip end portrait / right column foot
   landscape, never over board. */
@media (orientation:portrait){
 #app .px.px.p3d-shoot{top:auto;bottom:8px;left:auto;right:8px;transform:none;width:52px;min-width:52px;height:48px;min-height:48px;font-size:14px;padding:0 2px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-shoot{bottom:6px;height:44px;min-height:44px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-shoot{top:auto;bottom:6px;left:auto;right:var(--s448-colx,6px);transform:none;width:56px;min-width:56px;height:42px;min-height:42px;font-size:14px;padding:0 2px}
}

/* Step449B SHOOT strip-end P / column foot L. */
@media (orientation:portrait){
 #app .px.px.p3d-shoot{bottom:6px;right:6px;width:50px;min-width:50px;height:44px;min-height:44px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-shoot{height:40px;min-height:40px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-shoot{bottom:4px;right:calc(var(--s448-colx,6px) + 3px);width:50px;min-width:50px;height:40px;min-height:40px}
}


@media (orientation:portrait){
 #app .px.px.p3d-shoot{top:calc(138px + (100dvh - 190px - var(--s449-bh,600px))/2 + var(--s449-bh,600px) + 6px);bottom:auto}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-shoot{top:calc(124px + (100dvh - 172px - var(--s449-bh,400px))/2 + var(--s449-bh,400px) + 6px)}
}

/* Step450B cycle18 SHOOT strip-end P / column foot L, 48px. */
@media (orientation:portrait){
 #app .px.px.p3d-shoot{top:calc(128px + (100dvh - 176px - var(--s449-bh,600px))/2 + var(--s449-bh,600px) + 6px)!important;bottom:auto!important;right:4px!important;width:48px!important;min-width:48px!important;height:42px!important;min-height:42px!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-shoot{top:calc(116px + (100dvh - 164px - var(--s449-bh,400px))/2 + var(--s449-bh,400px) + 6px)!important;height:38px!important;min-height:38px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-shoot{bottom:4px!important;right:var(--s448-colx,2px)!important;width:48px!important;min-width:48px!important;height:40px!important;min-height:40px!important}
}


/* Step452B rail inside */
@media (orientation:portrait){#app .px.px.p3d-shoot{right:4px!important;width:46px!important;min-width:46px!important}}

/* Step455A SHOOT kept (Sir) at sidebar/column foot. */
@media (orientation:portrait){
 #app .px.px.p3d-shoot{top:auto!important;bottom:49px!important;right:4px!important;width:46px!important;min-width:46px!important;height:42px!important;min-height:42px!important;z-index:6!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-shoot{bottom:44px!important;height:38px!important;min-height:38px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-shoot{top:auto!important;bottom:8px!important;right:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2295 - 32px)!important;width:64px!important;min-width:64px!important;height:44px!important;min-height:44px!important;z-index:6!important}
}
@media (orientation:landscape) and (max-height:340px){
 #app .px.px.p3d-shoot{right:2px!important;width:48px!important;min-width:48px!important;height:40px!important;min-height:40px!important}
}

@media (orientation:portrait) and (max-height:800px){
 #app .px.px.p3d-shoot{bottom:44px!important;height:38px!important;min-height:38px!important}
}

/* Step487 Claude: no SHOOT pill; power release shoots */
#app .px.px.p3d-shoot{display:none!important}
`;

function ensureStyle(doc) {

    if (!doc || !doc.head || doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

export default class ShootButton {

    /**
     * @param {HTMLElement} container
     */
    constructor(container) {

        // Guarded so the gameplay layer can be constructed in
        // headless tests without a DOM.
        this.available = typeof document !== "undefined";

        this.enabled = true;
        this.visible = false;
        this.onShoot = null;
        this.blockedReason = null;

        if (!this.available) {
            return;
        }

        ensureProto();
        ensureStyle(document);

        this.container = container;

        this.root = document.createElement("button");
        this.root.type = "button";
        this.root.className = "px b l p3d-shoot";
        this.root.textContent = "SHOOT";

        if (typeof this.root.setAttribute === "function") {
            this.root.setAttribute("aria-label", "Shoot with the current power");
        }

        this._onClick = (event) => {

            if (event && typeof event.preventDefault === "function") {
                event.preventDefault();
            }

            if (event && typeof event.stopPropagation === "function") {
                event.stopPropagation();
            }

            if (!this.enabled || !this.visible) {
                return;
            }

            if (typeof this.onShoot === "function") {
                this.onShoot();
            }

        };

        this.root.addEventListener("click", this._onClick);

        container.appendChild(this.root);

        this.setVisible(false);

    }

    setVisible(visible) {

        this.visible = Boolean(visible);
        this._applyState();

    }

    setEnabled(enabled) {

        this.enabled = Boolean(enabled);
        this._applyState();

    }

    /**
     * Hidden means gone from interaction, not just transparent
     * (2026-12-15): a hidden SHOOT stayed focusable and
     * keyboard-activatable in the DOM after leaving practice.
     * The native disabled attribute, aria-hidden and tabIndex
     * now follow visibility/enabled together; the class keeps
     * the visual half. Guarded for the headless DOM stub.
     */
    _applyState() {

        if (!this.available || !this.root) {
            return;
        }

        this.root.classList.toggle("p3d-hidden", !this.visible);
        this.root.classList.toggle(
            "p3d-shoot--disabled", !this.enabled);

        const inert = !this.visible || !this.enabled;

        this.root.disabled = inert;
        this.root.tabIndex = inert ? -1 : 0;

        if (typeof this.root.setAttribute === "function") {
            this.root.setAttribute(
                "aria-hidden", this.visible ? "false" : "true");
        }

    }

    /**
     * Name why SHOOT is held, on the button itself (§5 venue
     * strictness: "Select pocket first"), or clear it back
     * to the plain SHOOT label with null. A held button that
     * only looks dimmed is the silent-refusal defect again;
     * the reason is the point. Display only - the gate is
     * canShootInput's strictPocketReady term.
     */
    setBlockedReason(reason) {

        const next = typeof reason === "string" && reason
            ? reason : null;

        if (this.blockedReason === next) {
            return;
        }

        this.blockedReason = next;

        if (!this.available) {
            return;
        }

        this.root.textContent = next || "SHOOT";
        this.root.classList.toggle(
            "p3d-shoot--blocked", next !== null);

        if (typeof this.root.setAttribute === "function") {
            this.root.setAttribute("aria-label", next
                ? `${next} before shooting`
                : "Shoot with the current power");
            // Step435B: blocked SHOOT stays focusable so
            // the reason can be read, but nothing said it
            // was disabled.
            this.root.setAttribute("aria-disabled",
                next ? "true" : "false");
        }

    }

    /** Shows whether a dragged charge is behind this tap. */
    setCharged(charged) {

        if (!this.available) {
            return;
        }

        this.root.classList.toggle(
            "p3d-shoot--charged", Boolean(charged));

    }

    dispose() {

        if (!this.available) {
            return;
        }

        if (typeof this.root.removeEventListener === "function") {
            this.root.removeEventListener("click", this._onClick);
        }

        if (typeof this.root.remove === "function") {
            this.root.remove();
        }

    }

}
