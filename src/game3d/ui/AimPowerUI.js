// ============================================================
// AIM / POWER UI
// ============================================================
//
// DOM overlay showing the current shot power. Deliberately DOM
// rather than geometry in the scene: a HUD element rendered in
// 3D has to be re-oriented every time the camera moves, and it
// would be affected by the table lighting and tone mapping.
//
// All elements are created once; update() only writes style
// properties, so nothing is allocated per frame.
//
// ---- ALSO THE TOUCH POWER CONTROL ----
//
// On a touch device the canvas gesture aims and never charges,
// so power needs a control of its own. This meter is that
// control rather than a second widget beside it: it already
// exists, is already positioned, and already has a mobile
// layout in GameplayHUD's stylesheet.
//
// Step488: it is interactive from construction, for mouse AND
// for a first touch that lands on the meter itself. It used to
// wait for setInteractive(true) on the first canvas touch, so a
// mouse could never drag it and a first finger on the meter
// fell through its pointer-events:none to the canvas. The
// gameplay gate is setEnabled()/setVisible(), not interactivity.
//
// It emits the SAME four callbacks InputController3D emits, and
// the gameplay layer binds both sources to one set of handlers.
// No shot logic lives here.
//
// ---- A PULL, NOT A JUMP (2026-12-07) ----
//
// Power used to be the finger's height on the meter, from the
// first touch: a tap near the top was a 90% shot the moment the
// finger lifted. Now the thumb can land anywhere on the meter and
// power starts at zero there; sliding up adds power, sliding back
// down takes it away, and letting go below the threshold is a
// cancel. A tap never shoots.
//
// The meter shows the fill and nothing else - no percentage and
// no speed (the owner's call, 2026-12-07).
//
// ---- A CONTROL THAT LOOKS LIKE ONE (2026-12-07, later) ----
//
// On a phone the owner saw an empty dark strip with a faint arrow,
// and asked for the power bar's design to be fixed. It now has a
// groove that the fill rises in (__track), and a grip (__grip) that
// rides on top of the fill - something for the thumb to push up.
// update() hands the power to the stylesheet as --p, which places
// the grip, and marks the meter live while there is any. The look
// itself is the Arena theme's (ui/arenaTheme.js).

import { MIN_SHOT_POWER } from "../gameplay/InputController3D.js";
import { ensureProtoTheme } from "./protoTheme.js";
import { localDeltaFor, appRotationDegrees } from "../camera/presentationOrientation.js";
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

const STYLE_ID = "pool3d-aimpower-style";

/**
 * Thumb travel, in CSS pixels, that makes full power: the meter's
 * own height, kept between these so a short meter is not twitchy
 * and a tall one does not need a stretch.
 */
const FULL_TRAVEL_MIN = 160;
const FULL_TRAVEL_MAX = 300;

/** Pull-down: glass kept free at the foot of the screen, and the shortest full-power pull, in px. */
const PULL_BOTTOM_MARGIN = 28;
const PULL_TRAVEL_FLOOR = 90;

const CSS = `
/* Step 319 (2026-12-22): dead right/bottom pruned here and
   right/bottom/text-align on .p3d-power__label below (later
   identical-selector rules re-anchor both to the left). */
.p3d-power {
    /* Step455C: above the HUD side panel (see CueBallEnglishUI). */
    z-index: 5;
    position: absolute;
    width: 26px;
    height: 210px;
    border-radius: 13px;
    background: rgba(12, 14, 18, 0.72);
    border: 1px solid rgba(255, 255, 255, 0.14);
    overflow: hidden;
    pointer-events: none;
    transition: opacity 180ms ease;
}
.p3d-power__fill {
    position: absolute;
    left: 0;
    bottom: 0;
    width: 100%;
    height: 0%;
    background: linear-gradient(
        to top,
        #2e8b4f 0%,
        #d8c24a 55%,
        #d24a2e 100%
    );
}
/* With no numbers on the meter, a chevron says which way to slide.
   It sits under the fill, so charging covers it. */
.p3d-power--interactive::before {
    content: "";
    position: absolute;
    left: 50%;
    bottom: 16px;
    width: 8px;
    height: 8px;
    border-left: 2px solid rgba(237, 239, 232, 0.55);
    border-top: 2px solid rgba(237, 239, 232, 0.55);
    transform: translateX(-50%) rotate(45deg);
    pointer-events: none;
}
.p3d-power__label {
    z-index: 5;
    position: absolute;
    min-width: 74px;
    font: 600 13px/1.35 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.86);
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8);
    pointer-events: none;
}
/* ---- CP309-B: HIDDEN MEANS UNREACHABLE, NOT JUST INVISIBLE ----
 *
 * This set opacity alone, and it is declared BEFORE
 * .p3d-power--interactive (pointer-events: auto). At equal
 * specificity (0,1,0) the later rule won, so once a touch had
 * latched the meter interactive it kept its pointer target - and
 * its generous -12px/-22px ::after hit area - while hidden.
 *
 * The compound selector (0,2,0) outranks the interactive rule on
 * specificity, so the outcome no longer depends on which line
 * comes first. Same wording as the fix in CueBallEnglishUI, on
 * purpose: the two controls should not diverge here.
 *
 * Visual/input-state only. setVisible() still decides visibility,
 * setInteractive() still decides interactivity, and no handler,
 * power value or shot logic is touched.
 *
 * BOTH elements are listed because setVisible toggles
 * .p3d-hidden onto the meter AND the label, which are separate
 * siblings in the container. Scoping to .p3d-power alone would
 * have left the label visible while the meter faded - the label
 * already carries pointer-events: none, so it needs the opacity
 * half of this rule, not the pointer half. */
.p3d-power.p3d-hidden,
.p3d-power__label.p3d-hidden {
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
}

/* Only ever applied on a touch device. touch-action: none stops
   the browser claiming the drag as a scroll or a pinch, which
   would swallow the pointermove stream mid-gesture. */
.p3d-power--interactive {
    pointer-events: auto;
    touch-action: none;
}
/* Held during the turn transition (2026-12-15): the bar stays
   visible showing the effective power, but dimmed and inert -
   a drag on it must not charge a shot that cannot fire. */
.p3d-power--disabled {
    opacity: 0.45;
    pointer-events: none;
}
.p3d-power--interactive::after {
    /* A 26px-wide bar is a hard target for a fingertip. This
       widens the HIT AREA without changing the visible meter. */
    content: "";
    position: absolute;
    top: -12px;
    bottom: -12px;
    left: -22px;
    right: -22px;
}

/* ---- CP170: THE ONE CONTROL ANCHORED TO A SCREEN EDGE ----
 *
 * The meter is the only interactive element in the UI with no
 * media query and no safe-area handling, and it is pinned to the
 * bottom-right corner - the corner that a home indicator and a
 * landscape notch both occupy. On a notched phone held in
 * landscape the 22px hit-area extension can end up under the
 * inset entirely, so the drag that sets shot power is partly
 * unreachable.
 *
 * Offsets become inset-aware rather than fixed. env() resolves
 * to 0 everywhere it does not apply, so a desktop browser and a
 * flat-edged phone are byte-identical to before.
 *
 * ---- ONLY THE BASE RULE, DELIBERATELY ----
 *
 * GameplayHUD already owns this element below 900px - it
 * repositions, narrows and shortens the meter there, with its
 * own safe-area handling. A mobile block here would be a second
 * rule of identical specificity on the same selector at the same
 * breakpoint, decided by whichever stylesheet happened to inject
 * last. That is not a fix, it is a coin toss.
 *
 * So this file corrects only the values it actually owns - the
 * desktop/base position - and the mobile half is corrected in
 * GameplayHUD where it already lives.
 *
 * Visual position only. No aiming, power or input logic is
 * touched; InputController3D reads the pointer, not these
 * numbers.
 *
 * ---- RE-ANCHORED LEFT (B4 board, 2026-12-18) ----
 * The note above describes the original bottom-right anchor.
 * The B4 board moved POWER to the left panel, clear of the
 * bottom strip, so the effective base rule below anchors
 * left + bottom (both inset-aware) with right:auto. The
 * first .p3d-power rule's right/bottom values are overridden
 * by this rule; MobileSafetyTest D1 pins the effective
 * anchor. Comment-only correction, Step 171. */
.p3d-power {
    left: calc(44px + env(safe-area-inset-left)); right: auto;
    bottom: calc(64px + env(safe-area-inset-bottom));
}
.p3d-power__label {
    left: calc(78px + env(safe-area-inset-left)); right: auto; text-align: left;
    bottom: calc(64px + env(safe-area-inset-bottom));
}
/* Wave 26 B4: prototype .pow column - cut panel, lime-to-red
   track, POWER caption and percent readout. Anchors and the
   pull gesture are unchanged (right edge: english owns left). */
.p3d-power.px {
    border: 0; border-radius: 0;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: linear-gradient(180deg, #161f16, #070a07);
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
}
.p3d-power.px .p3d-power__fill {
    background: linear-gradient(to top, #78B81C, #C6FF5A 55%,
        #F7D250 80%, #FF7A7A);
}
.p3d-power__label.px {
    display: flex; flex-direction: column; align-items: flex-end;
    gap: 2px; text-shadow: 0 1px 3px rgba(0,0,0,0.8);
}
.p3d-power__label.px .p3d-power__cap {
    font: 700 11px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.08em; text-transform: uppercase;
    color: #a9b2a2;
}
.p3d-power__label.px .p3d-power__pct {
    font: 800 24px/1 "Barlow Condensed", sans-serif; color: #eef1e8;
}

/* ---- FINAL MATCH RAILS (Batch F, Sir 22 Dec) ----
   POWER track in the right rail (portrait under SPIN, landscape
   and wide on the right as drawn), rounded capsule, lime fill.
   Anchors only; the pull gesture reads pointer travel, not
   these numbers. */
.p3d-power.px{clip-path:none;border-radius:19px;background:linear-gradient(180deg,#161f16,#0d120d);border:1px solid rgba(237,239,232,.12);box-shadow:0 10px 22px rgba(0,0,0,.55)}
@media (orientation:portrait) and (max-width:700px){
 .px.p3d-power{right:calc(max(8px,env(safe-area-inset-right)) + 9px);left:auto;top:356px;bottom:auto;width:38px;height:calc(100dvh - 560px);min-height:150px}
 .px.p3d-power__label{right:max(8px,env(safe-area-inset-right));left:auto;top:322px;bottom:auto;width:56px;min-width:0;align-items:center;text-align:center}
}
@media (orientation:landscape) and (max-height:520px){
 .px.p3d-power{right:calc(max(8px,env(safe-area-inset-right)) + 9px);left:auto;top:168px;bottom:auto;width:38px;height:calc(100dvh - 196px);min-height:120px}
 .px.p3d-power__label{display:flex;right:max(8px,env(safe-area-inset-right));left:auto;top:132px;bottom:auto;width:56px;min-width:0;align-items:center;text-align:center}
}
@media (min-width:901px){
 .px.p3d-power{right:36px;left:auto;bottom:96px;width:38px;height:300px}
 .px.p3d-power__label{right:24px;left:auto;bottom:64px;width:64px;min-width:0;align-items:center;text-align:center}
}


/* Batch F: one POWER caption (the label cap), not the arena
   theme's ::before as well. */
.px.p3d-power__label::before{content:none}


/* ---- Step446D items 13-15: POWER in the portrait rail; in
   landscape the panel is horizontal, so the meter lies flat in
   the bottom panel and fills left-to-right (drag right, see
   _powerAt). Label above the bar, inside the panel strip. */
@media (orientation:portrait){
 #app .px.px.p3d-power{top:352px;bottom:auto;left:auto;right:calc((var(--s446-rail,clamp(54px,15dvw,64px)) - 22px)/2);width:28px;height:min(300px,calc(100dvh - 550px));min-height:110px}
 #app .px.px.p3d-power__label{top:332px;bottom:auto;left:auto;right:calc((var(--s446-rail,clamp(54px,15dvw,64px)) - 46px)/2);width:52px;min-width:0}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-power{top:310px;height:calc(100dvh - 502px);min-height:56px}
 #app .px.px.p3d-power__label{top:292px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-power{top:auto;bottom:12px;left:396px;right:auto;width:calc(100dvw - 496px);min-width:90px;height:26px;min-height:26px;border-radius:13px}
 #app .px.px.p3d-power .p3d-power__track{inset:3px;border-radius:10px;background:repeating-linear-gradient(90deg,rgba(238,241,232,.10) 0,rgba(238,241,232,.10) 1px,transparent 1px,transparent 20%)}
 #app .px.px.p3d-power .p3d-power__fill{height:100%!important;width:calc(var(--p,0)*100%);background:linear-gradient(to right,#78B81C,#C6FF5A 55%,#F7D250 85%,#FF7A7A)}
 #app .px.px.p3d-power .p3d-power__grip{left:calc(var(--p,0)*(100% - 12px) + 1px);right:auto;top:50%;width:10px;height:34px;margin:-17px 0 0 0;border-radius:5px}
 #app .px.px.p3d-power__label{top:auto;bottom:44px;left:396px;right:auto;width:calc(100dvw - 496px);min-width:90px;text-align:left}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:640px){
 /* Step447B: meter shrinks clear of SHOOT (was power~shoot at 568) */
 #app .px.px.p3d-power{left:392px;width:calc(100dvw - 484px);min-width:64px}
 #app .px.px.p3d-power__label{left:392px;width:calc(100dvw - 484px);min-width:64px}
}


/* Step448: power vertical in slim rail/column (design), stretches. */
@media (orientation:portrait){
 #app .px.px.p3d-power{top:296px;bottom:auto;left:auto;right:18px;width:28px;height:calc(100dvh - 476px);min-height:90px;border-radius:14px}
 #app .px.px.p3d-power__label{top:278px;bottom:auto;left:auto;right:6px;width:52px;min-width:0;text-align:center;align-items:center}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-power{top:258px;height:calc(100dvh - 418px);min-height:56px}
 #app .px.px.p3d-power__label{top:240px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-power{top:130px;bottom:auto;left:auto;right:calc(var(--s448-colx,6px) + 14px);width:28px;min-width:28px;height:calc(100dvh - 186px);min-height:80px;border-radius:15px}
 #app .px.px.p3d-power .p3d-power__track{inset:3px;border-radius:12px;background:repeating-linear-gradient(180deg,rgba(238,241,232,.10) 0,rgba(238,241,232,.10) 1px,transparent 1px,transparent 20%)}
 #app .px.px.p3d-power .p3d-power__fill{width:100%!important;height:calc(var(--p,0)*100%);background:linear-gradient(to top,#78B81C,#C6FF5A 55%,#F7D250 85%,#FF7A7A)}
 #app .px.px.p3d-power .p3d-power__grip{left:50%;right:auto;top:auto;bottom:calc(var(--p,0)*(100% - 12px) + 1px);width:38px;height:10px;margin:0 0 0 -19px;border-radius:5px}
 #app .px.px.p3d-power__label{top:112px;bottom:auto;left:auto;right:var(--s448-colx,6px);width:56px;min-width:0;text-align:center;align-items:center}
}

/* Step449B: power in 50px rail/column, stretches to fine/shoot. */
@media (orientation:portrait){
 #app .px.px.p3d-power{top:254px;right:14px;width:28px;height:calc(100dvh - 416px)}
 #app .px.px.p3d-power__label{top:238px;right:3px;width:50px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-power{top:228px;height:calc(100dvh - 384px)}
 #app .px.px.p3d-power__label{top:212px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-power{top:120px;right:calc(var(--s448-colx,6px) + 14px);height:calc(100dvh - 172px)}
 #app .px.px.p3d-power__label{top:104px;right:calc(var(--s448-colx,6px) + 3px);width:50px}
}


/* Step450B cycle18: power in 52px rail/column under slim header. */
@media (orientation:portrait){
 #app .px.px.p3d-power{top:254px!important;right:12px!important;width:28px!important;height:calc(100dvh - 452px)!important}
 #app .px.px.p3d-power__label{top:238px!important;right:2px!important;width:48px!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-power{top:234px!important;height:calc(100dvh - 410px)!important}
 #app .px.px.p3d-power__label{top:218px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-power{top:110px!important;right:calc(var(--s448-colx,2px) + 10px)!important;height:calc(100dvh - 160px)!important}
 #app .px.px.p3d-power__label{top:94px!important;right:var(--s448-colx,2px)!important;width:48px!important}
}
/* Step449B power label clear of SPIN label. */
@media (orientation:portrait){
 #app .px.px.p3d-power{top:272px;height:calc(100dvh - 434px)}
 #app .px.px.p3d-power__label{top:254px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-power{top:246px;height:calc(100dvh - 402px)}
 #app .px.px.p3d-power__label{top:228px}
}

/* Step453B: rail-inside rule moved into the stylesheet - in
   Step452B it was appended inside the pct template string, so
   the POWER label read "55% /* Step452B..." and the grip/label
   fix never applied. */
/* Step454B: power track ends above the taller fine-aim
   stack (118px) so its foot/grip is never behind the
   FINE AIM buttons on tall portrait phones. */
@media (orientation:portrait) and (max-width:700px){#app .px.px.p3d-power{height:calc((100dvh - 176px - var(--s449-bh,600px))/2 + var(--s449-bh,600px) - 288px)!important;min-height:120px}}
@media (orientation:portrait) and (max-height:700px){#app .px.px.p3d-power{height:calc((100dvh - 164px - var(--s449-bh,400px))/2 + var(--s449-bh,400px) - 268px)!important;min-height:110px}}
@media (orientation:portrait){#app .px.px.p3d-power{right:14px!important}#app .px.px.p3d-power__label{right:4px!important;width:44px!important}#app .px.px.p3d-power .p3d-power__grip{width:32px!important;margin-left:-16px!important}}

/* Step455A power design slot; handle rests at TOP (0) in both
   orientations and travels down as power grows (pull-down).
   Fill grows from the top with it. Above sidebar surface. */
#app .px.px.p3d-power{z-index:6!important}
#app .px.px.p3d-power .p3d-power__grip{top:calc(var(--p,0)*(100% - 14px) + 2px)!important;bottom:auto!important}
#app .px.px.p3d-power .p3d-power__fill{position:absolute!important;top:0!important;bottom:auto!important;left:0!important;right:0!important;width:100%!important;height:calc(var(--p,0)*100%)!important;background:linear-gradient(to bottom,#78B81C,#C6FF5A 55%,#F7D250 85%,#FF7A7A)!important}
@media (orientation:portrait){
 #app .px.px.p3d-power__label{top:318px!important;right:3px!important;width:48px!important}
 #app .px.px.p3d-power{top:337px!important;right:13px!important;width:28px!important;height:min(262px,calc(100dvh - 582px))!important;min-height:110px!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-power__label{top:250px!important}
 #app .px.px.p3d-power{top:268px!important;height:min(200px,calc(100dvh - 468px))!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-power__label{top:168px!important;right:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2295 - 24px)!important;width:48px!important}
 #app .px.px.p3d-power{top:186px!important;right:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2295 - 14px)!important;width:28px!important;height:calc(100dvh - 258px)!important;min-height:70px!important}
}
@media (orientation:landscape) and (max-height:340px){
 #app .px.px.p3d-power__label{top:94px!important;right:2px!important}
 #app .px.px.p3d-power{top:110px!important;right:12px!important;height:calc(100dvh - 160px)!important}
}

@media (orientation:portrait) and (max-height:800px){
 #app .px.px.p3d-power__label{top:250px!important}
 #app .px.px.p3d-power{top:268px!important;height:min(200px,calc(100dvh - 468px))!important}
}

/* Step484 Claude landscape/PC: power right column */
@media (orientation:landscape) and (min-height:521px){
 #app .px.px.p3d-power{right:34px!important;left:auto!important;top:190px!important;bottom:auto!important;width:30px!important;height:calc(100dvh - 330px)!important;min-height:180px!important}
 #app .px.px.p3d-power__label{right:22px!important;left:auto!important;top:168px!important;bottom:auto!important;width:54px!important}
}

/* Step488 spin/power/fine label overlap: the POWER label
   is a 37px two-line stack (11 cap + 2 gap + 24 pct) but
   the track started 18-22px below its top, so the percent
   painted over the track head in every orientation; on
   portrait <=800px the label top (250) also sat on the
   SPIN label (245..256). Reserve the full label band:
   label, then track below it, track foot clear of the
   FINE AIM label. Portrait tall: SPIN label ends 308,
   POWER label 312..349, track 353. Portrait <=800: SPIN
   label ends 256, POWER label 260..297, track 301. */
@media (orientation:portrait){
 #app .px.px.p3d-power__label{top:312px!important}
 #app .px.px.p3d-power{top:353px!important;height:min(240px,calc(100dvh - 604px))!important}
}
@media (orientation:portrait) and (max-height:800px){
 #app .px.px.p3d-power__label{top:260px!important}
 #app .px.px.p3d-power{top:301px!important;height:min(200px,calc(100dvh - 521px))!important;min-height:100px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-power{top:210px!important;height:calc(100dvh - 282px)!important}
}
@media (orientation:landscape) and (max-height:340px){
 #app .px.px.p3d-power{top:135px!important;height:calc(100dvh - 205px)!important}
}
@media (orientation:landscape) and (min-height:521px){
 #app .px.px.p3d-power{top:210px!important;height:calc(100dvh - 350px)!important}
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

export default class AimPowerUI {

    /**
     * @param {HTMLElement} container
     */
    constructor(container) {

        // Guarded so the gameplay layer can be constructed in
        // headless tests without a DOM.
        this.available = typeof document !== "undefined";

        if (!this.available) {
            return;
        }

        ensureProto();
        ensureStyle();

        this.container = container;

        this.root = document.createElement("div");
        this.root.className = "px p3d-power";
        // Step431B cycle5 (Claude At-the-table a11y): the meter
        // is a slider - role, label and value for assistive
        // tech, focusable for the keyboard path below. It had
        // none of these; aria-valuenow was null in QA.
        this.root.setAttribute?.("role", "slider");
        this.root.setAttribute?.("aria-label",
            "Power. Pull down, then let go to shoot");
        this.root.setAttribute?.("aria-valuemin", "0");
        this.root.setAttribute?.("aria-valuemax", "100");
        this.root.setAttribute?.("aria-valuenow", "0");
        this.root.setAttribute?.("aria-orientation", "vertical");
        this.root.tabIndex = 0;

        // The groove the fill rises in, and the grip on top of it.
        this.track = document.createElement("div");
        this.track.className = "p3d-power__track";

        this.fill = document.createElement("div");
        this.fill.className = "p3d-power__fill";

        this.grip = document.createElement("div");
        this.grip.className = "p3d-power__grip";

        this.track.appendChild(this.fill);
        this.root.appendChild(this.track);
        this.root.appendChild(this.grip);

        this.label = document.createElement("div");
        this.label.className = "px p3d-power__label";
        // Prototype B4 readout: POWER caption over the percent.
        this.labelCap = document.createElement("span");
        this.labelCap.className = "p3d-power__cap";
        this.labelCap.textContent = "Power";
        this.labelPct = document.createElement("span");
        this.labelPct.className = "p3d-power__pct";
        this.labelPct.textContent = "0%";
        this.label.appendChild(this.labelCap);
        this.label.appendChild(this.labelPct);

        container.appendChild(this.root);
        container.appendChild(this.label);

        // ---- touch power control ----

        // Step488: interactive by default (mouse + first touch).
        this.interactive = true;
        this.enabled = true;
        this.isCharging = false;
        this.power = 0;

        // The finger doing the charging, where it landed, and how
        // far it must travel for full power. Set on press.
        this._pointerId = null;
        this._startY = 0;
        this._startX = 0;
        this._horizontal = false;
        this._travel = FULL_TRAVEL_MAX;

        this.onPowerStart = null;
        this.onPower = null;
        this.onRelease = null;
        this.onCancel = null;

        this._onDown = this._onDown.bind(this);
        this._onMove = this._onMove.bind(this);
        this._onUp = this._onUp.bind(this);
        this._onKey = this._onKey.bind(this);

        this.root.addEventListener("pointerdown", this._onDown);
        this.root.addEventListener?.("keydown", this._onKey);

        if (typeof window !== "undefined") {
            window.addEventListener("pointermove", this._onMove);
            window.addEventListener("pointerup", this._onUp);

            // A cancelled pointer never fires pointerup. Without this
            // the charge stayed latched, and the next finger to lift
            // anywhere on the screen fired the shot. Routed to the
            // same handler, which treats a cancel as a cancel.
            window.addEventListener("pointercancel", this._onUp);
        }

        this.root.classList.toggle(
            "p3d-power--interactive", true);

        this.setVisible(false);

    }

    // --------------------------------------------------------
    // Touch power control
    // --------------------------------------------------------

    /**
     * Turns the meter from a readout into a slider.
     *
     * @param {boolean} enabled
     */
    setInteractive(enabled) {

        if (!this.available) {
            return;
        }

        this.interactive = enabled;

        this.root.classList.toggle(
            "p3d-power--interactive", enabled);
        this._applyTabbable();

    }

    /**
     * Power from a pointer position: how far the finger has slid
     * up from where it landed, over the travel for full power.
     * Relative, so the press itself is always zero (see the note
     * at the top of the file).
     */
    _powerAt(clientY, clientX) {

        const travel = this._travel > 0 ? this._travel : FULL_TRAVEL_MAX;

        // Step446D: in the landscape horizontal panel the meter
        // lies flat, so the pull is to the RIGHT along it. The
        // portrait rail keeps the pull-down (2026-12-08: the
        // thumb draws back toward the player, as a hand draws a
        // cue back). Relative either way: the press is zero.
        // Step450B: pull axis in rotated-app local axes.
        const delta = localDeltaFor(this.root,
            (Number(clientX) || 0) - this._startX,
            (Number(clientY) || 0) - this._startY);
        const slid = this._horizontal
            ? delta.x / travel
            : delta.y / travel;

        return Math.max(0, Math.min(1, slid));

    }

    /** Full-power travel for this press: the meter's height, bounded. */
    _fullTravel() {

        const rect = this.root.getBoundingClientRect();

        // Step446D: flat meter, travel is its width.
        if (this._horizontal) {
            const width = rect && rect.width > 0 ? rect.width : 200;
            return Math.max(90, Math.min(320, width));
        }

        const height = this.root.clientHeight > 0 ? this.root.clientHeight : (rect && rect.height > 0 ? rect.height : FULL_TRAVEL_MAX);

        let travel = Math.max(FULL_TRAVEL_MIN, Math.min(FULL_TRAVEL_MAX, height));

        // The pull is downward, so it must fit between where the
        // thumb landed and the bottom of the screen: a thumb that
        // lands low on the meter still reaches full power before it
        // runs out of glass. Never shorter than a usable stroke.
        // Step454B: room is measured along the pull direction
        // in app-local axes. Rotated to landscape the local
        // pull-down is physical left; rotated to portrait it
        // is physical right. Measuring to the physical bottom
        // shrank full-power travel to the 90px floor (twitchy
        // meter) whenever the thumb landed low on the glass.
        const deg = appRotationDegrees(this.root);
        const win = typeof window !== "undefined" ? window : null;
        let room = null;
        if (win && deg === 90 && Number.isFinite(this._startX)) {
            room = this._startX - PULL_BOTTOM_MARGIN;
        } else if (win && deg === -90 &&
            Number.isFinite(this._startX)) {
            room = (win.innerWidth || 0) - PULL_BOTTOM_MARGIN -
                this._startX;
        } else if (win && win.innerHeight > 0 &&
            Number.isFinite(this._startY)) {
            room = win.innerHeight - PULL_BOTTOM_MARGIN -
                this._startY;
        }
        if (room !== null) {
            travel = Math.max(PULL_TRAVEL_FLOOR,
                Math.min(travel, room));
        }

        return travel;

    }

    /** Is this event from the finger that is charging? */
    _isChargingPointer(event) {

        return (
            !event ||
            this._pointerId === null ||
            event.pointerId === undefined ||
            event.pointerId === this._pointerId
        );

    }

    /**
     * The gameplay gate: false while the turn transition holds
     * the shot (balls moving, opponent to act). Abandons any
     * charge in progress, like the english widget's gate.
     */
    setEnabled(enabled) {

        this.enabled = Boolean(enabled);

        if (!this.enabled) {
            this.isCharging = false;
            this._pointerId = null;
            this.power = 0;
        }

        if (this.available && this.root) {
            this.root.classList.toggle(
                "p3d-power--disabled", !this.enabled);
        }
        this._applyTabbable();

    }

    // Step435B: non-interactive / disabled / hidden power
    // stayed tabIndex 0 - an invisible, inert slider stop
    // in the board tab order (probe). Tabbable only while
    // visible + interactive + enabled, like SHOOT.
    _applyTabbable() {
        if (!this.available || !this.root) return;
        const live = this._visible !== false &&
            this.interactive && this.enabled;
        this.root.tabIndex = live ? 0 : -1;
        this.root.setAttribute?.("aria-disabled",
            live ? "false" : "true");
        this.root.setAttribute?.("aria-hidden",
            this._visible === false ? "true" : "false");
    }

    _onDown(event) {

        if (!this.interactive || !this.enabled) {
            return;
        }

        // Stops the canvas beneath treating the same press as an
        // aim gesture, which would swing the cue while charging.
        event.stopPropagation();

        if (event.preventDefault) {
            event.preventDefault();
        }

        // Step500: a second finger landing on the meter while the
        // first is charging must not restart the charge at zero
        // (the aiming finger brushing the rail killed the shot).
        // Only the charging finger owns the gesture; a press after
        // it lifts starts fresh, so a lost lift cannot stick it.
        if (this.isCharging && this._pointerId !== null &&
            event.pointerId !== undefined &&
            event.pointerId !== this._pointerId) {
            return;
        }

        this.isCharging = true;
        this._pointerId = event.pointerId ?? null;
        this._startY = event.clientY;
        this._startX = event.clientX;
        // Step446D: the panel orientation decides the pull axis;
        // measured from the meter's own shape, not a device list.
        // Step450B: layout size, not rotated bounding rect.
        this._horizontal = Boolean(this.root.clientWidth >
            this.root.clientHeight);
        this.root.setAttribute?.("aria-orientation",
            this._horizontal ? "horizontal" : "vertical");
        this._travel = this._fullTravel();
        this.power = 0;

        // Step488: the scene may refuse the charge BEFORE it
        // builds (a pocket call is still owed, ball in hand,
        // not this player's turn). Returning false aborts the
        // gesture here: no power builds and the release is a
        // no-op, instead of a full drag refused at the end.
        if (this.onPowerStart && this.onPowerStart() === false) {
            this.isCharging = false;
            this._pointerId = null;
            this.power = 0;
            this.update(0);
            return;
        }

        if (this.onPower) {
            this.onPower(this.power);
        }

    }

    _onMove(event) {

        if (!this.isCharging || !this._isChargingPointer(event)) {
            return;
        }

        this.power = this._powerAt(event.clientY, event.clientX);

        if (this.onPower) {
            this.onPower(this.power);
        }

    }

    _onUp(event) {

        // Only the charging finger ends the charge: the aiming
        // finger lifting off the table is not a release.
        if (!this.isCharging || !this._isChargingPointer(event)) {
            return;
        }

        this.isCharging = false;
        this._pointerId = null;

        const power = this.power;

        this.power = 0;

        // Same threshold as the mouse path, imported rather than
        // restated. A cancelled pointer is the browser taking the
        // gesture away, never a release: it does not shoot.
        if (
            power < MIN_SHOT_POWER ||
            (event && event.type === "pointercancel")
        ) {

            if (this.onCancel) {
                this.onCancel();
            }

            return;

        }

        if (this.onRelease) {
            this.onRelease(power);
        }

    }

    /**
     * Keyboard path (Step431B, Claude spec): arrows change
     * power by 5, Enter shoots, Escape cancels. Same callbacks
     * and same minimum-power threshold as the pointer path -
     * Enter below the threshold cancels, never shoots.
     */
    _onKey(event) {

        if (!this.interactive || !this.enabled || !event) {
            return;
        }

        const key = event.key;
        // Step434B: slider pattern keys - PageUp/PageDown
        // jump 25, Home/End go to the ends.
        const step = key === "ArrowUp" || key === "ArrowRight"
            ? 0.05
            : key === "ArrowDown" || key === "ArrowLeft"
                ? -0.05
                : key === "PageUp" ? 0.25
                    : key === "PageDown" ? -0.25 : 0;
        if (key === "Home" || key === "End") {
            event.preventDefault?.();
            if (!this.isCharging) {
                if (this.onPowerStart &&
                    this.onPowerStart() === false) return;
                this.isCharging = true;
                this.power = 0;
            }
            this.power = key === "End" ? 1 : 0;
            if (this.onPower) this.onPower(this.power);
            this.update(this.power);
            return;
        }

        if (step !== 0) {
            event.preventDefault?.();
            if (!this.isCharging) {
                if (this.onPowerStart &&
                    this.onPowerStart() === false) return;
                this.isCharging = true;
                this.power = 0;
            }
            this.power = Math.max(0,
                Math.min(1, this.power + step));
            if (this.onPower) this.onPower(this.power);
            this.update(this.power);
            return;
        }

        if (key === "Enter" && this.isCharging) {
            event.preventDefault?.();
            this.isCharging = false;
            const power = this.power;
            this.power = 0;
            this.update(0);
            if (power < MIN_SHOT_POWER) {
                if (this.onCancel) this.onCancel();
            } else if (this.onRelease) {
                this.onRelease(power);
            }
            return;
        }

        if (key === "Escape" && this.isCharging) {
            event.preventDefault?.();
            // Step433B: cancelling power must not also reach
            // the HUD document Escape listener, which opened
            // the Leave sheet on the same keypress.
            event.stopPropagation?.();
            this.isCharging = false;
            this.power = 0;
            this.update(0);
            if (this.onCancel) this.onCancel();
        }

    }

    /**
     * @param {number} power - 0..1
     *
     * Callers still pass the speed in m/s as a second argument; it
     * is not shown. Wave 26 B4: the prototype percent readout
     * beside the track (display only; power itself is unchanged).
     */
    update(power) {

        if (!this.available) {
            return;
        }

        this.fill.style.height = `${Math.round(power * 100)}%`;

        // The grip rides on the fill; the theme reads --p.
        const p = Math.max(0, Math.min(1, Number(power) || 0));

        if (typeof this.root.style.setProperty === "function") {
            this.root.style.setProperty("--p", String(Math.round(p * 1000) / 1000));
        }

        this.root.classList.toggle("p3d-power--live", p > 0.001);

        const pct = `${Math.round(p * 100)}%`;
        if (this.labelPct && this.labelPct.textContent !== pct) {
            this.labelPct.textContent = pct;
        }
        // Step431B: slider value follows the same percent.
        this.root.setAttribute?.("aria-valuenow",
            String(Math.round(p * 100)));

    }

    setVisible(visible) {

        if (!this.available) {
            return;
        }

        this._visible = Boolean(visible);
        this.root.classList.toggle("p3d-hidden", !visible);
        this.label.classList.toggle("p3d-hidden", !visible);
        this._applyTabbable();

    }

    dispose() {

        if (!this.available) {
            return;
        }

        this.root.removeEventListener("pointerdown", this._onDown);
        this.root.removeEventListener?.("keydown", this._onKey);

        if (typeof window !== "undefined") {
            window.removeEventListener("pointermove", this._onMove);
            window.removeEventListener("pointerup", this._onUp);
            window.removeEventListener("pointercancel", this._onUp);
        }

        this.root.remove();
        this.label.remove();

    }

}
