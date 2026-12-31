// ============================================================
// FORCED PRESENTATION ORIENTATION (client changes 14 Dec §2,
// 2026-12-15, Wave 3)
// ============================================================
//
// A browser page cannot rotate the phone. What it can do, in
// order of honesty about the limits:
//
//   1. Render the table in the chosen presentation whatever
//      way the device is held. That is the mechanism: the
//      GameplayCamera branch is forced (isPortrait follows the
//      setting, not the aspect), the fit letterboxes or
//      pillarboxes the table into the viewport, and the HUD
//      safe area follows the same case (hudSafeArea.js).
//      Input needs no transform - the ray is built from the
//      camera, which already carries the forced yaw.
//   2. Attempt screen.orientation.lock() opportunistically,
//      so on Android Chrome in fullscreen / installed, the
//      device itself turns and the letterbox disappears.
//      iOS Safari has no lock; a refusal is swallowed and the
//      render branch still honours the choice. Fullscreen is
//      never forced on the player for this.
//
// This module owns the DOM half: the classes on #app that the
// forced-combination CSS keys off, and the lock attempt. The
// pure decisions (defaults, read order, layout case) live in
// shared/preferences/preferences.js.
//
// ---- THE FORCED COMBINATIONS, CHECKED (§2) ----
//
// Letterbox (landscape table, tall viewport): the portrait
// HUD media block still applies, which is mostly right -
// cards/clock/EXIT/sound in the top bar, spin/shoot/fine-aim
// in the bottom bar. What was wrong: the power bar ran the
// full height of the right edge, across the table band, and
// the prize card hung over the band. Both are pulled into
// the bars below. Pocket-call is a centred prompt card at
// this width (max-width 900px) and sits over the band, which
// is where the pockets are - correct. Quick-chat (emote)
// sits top-left under EXIT - in the top bar, correct. The
// aim guide is 3D and follows the camera. The result card is
// a centred overlay - correct in either case.
//
// Pillarbox (portrait table, wide viewport): the desktop HUD
// applies - cards top-centre over the table column, clock
// top-right, EXIT top-left, sound under it, power/spin at
// the table ends. What was wrong: nothing overlapped, but the
// strip (status line) and banner could run wider than the
// table column; both are capped below. Pocket-call pockets
// are positioned from the projected table, so they follow
// the column. Chat/emote top-right sits in the side room,
// clear of the table. Result card centred - correct.

import {
    isOrientation,
    presentationLayout
} from "../../../shared/preferences/preferences.js";
import { requestAppFullscreen } from "../ui/fullscreenApp.js";
import {
    boardLayoutClass, BOARD_LAYOUT_CLASSES, readDeviceInsets
} from "./hudSafeArea.js";
import { applyTableFit } from "./phoneFit.js";

const STYLE_ID = "pool3d-presentation-style";

export const PRESENTATION_CLASSES = Object.freeze([
    "p3d-present-portrait",
    "p3d-present-landscape",
    "p3d-present-native",
    "p3d-present-letterbox",
    "p3d-present-pillarbox"
]);

export const APP_ROTATED_CLASSES = Object.freeze([
    "p3d-app-rotated",
    "p3d-app-rotated-to-landscape",
    "p3d-app-rotated-to-portrait",
    "p3d-app-short",
    "p3d-app-tiny"
]);

const CSS = `
/* Forced presentation (§2): the letterbox/pillarbox room is
   the app background, so the bars read as part of the room,
   not as a broken page. */
#app.p3d-present-letterbox,
#app.p3d-present-pillarbox { background: #070906; }

/* ---- LETTERBOX: landscape table in a tall viewport ---- */
/* The power bar leaves the table band: it stands in the
   bottom bar, beside the spin control, at a height a thumb
   can still work. The label follows it. */
#app.p3d-present-letterbox .p3d-power {
    top: auto;
    bottom: calc(max(26px, env(safe-area-inset-bottom)) + 8px);
    height: 150px;
    max-height: 150px;
}
#app.p3d-present-letterbox .p3d-power__label {
    top: auto;
    bottom: calc(max(26px, env(safe-area-inset-bottom)) + 164px);
}
/* The prize card hung from the match line over the band; in
   the letterbox it stays in the top bar, right of the line. */
#app.p3d-present-letterbox .p3d-hud__prize { top: 0; }
/* The banner sits over the table band, not at 34% of a tall
   screen (which is inside the top bar). */
#app.p3d-present-letterbox .p3d-banner { top: 50%; transform: translate(-50%, -50%); }

/* ---- PILLARBOX: portrait table in a wide viewport ---- */
/* Status strip and banner never run wider than the table
   column they describe. */
#app.p3d-present-pillarbox .p3d-strip,
#app.p3d-present-pillarbox .p3d-banner {
    max-width: min(92vw, 560px);
}

/* ---- Step450B WHOLE-SCREEN ROTATE (Sir add, cycle18): rotate
   click turns the WHOLE app P<->L, not just the board. Real
   path first (fullscreen + screen.orientation.lock in
   rotateWholeScreen); where the lock is unavailable/refused
   (iOS Safari, desktop, non-fullscreen) the whole #app
   container is rotated with swapped layout dims, so header,
   player cards, sidebars, panel, chat and board all turn
   together. Media queries still describe the physical
   viewport, so the board-screen rules below mirror the
   Step450B native values keyed off the rotated classes,
   using --p3d-app-w/h (swapped dims set inline by JS)
   instead of dvw/dvh. When the player physically turns the
   phone to match, resize removes the fallback and the
   native layout takes over. */
#app.p3d-app-rotated{position:fixed!important;left:50%!important;top:50%!important;width:var(--p3d-app-w)!important;height:var(--p3d-app-h)!important;transform-origin:center center;overflow:hidden!important;transition:transform .35s ease}
#app.p3d-app-rotated-to-landscape{transform:translate(-50%,-50%) rotate(90deg)}
#app.p3d-app-rotated-to-portrait{transform:translate(-50%,-50%) rotate(-90deg)}
@media (prefers-reduced-motion:reduce){#app.p3d-app-rotated{transition:none}}
#app.p3d-app-rotated .px .app{width:var(--p3d-app-w)!important;height:var(--p3d-app-h)!important}
#app.p3d-app-rotated .p3d-over__card{max-height:calc(var(--p3d-app-h) - 24px)!important}
/* rotated TO LANDSCAPE (physical portrait, app landscape) */
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-hud__players{top:4px!important;left:6px!important;right:6px!important;justify-content:space-between!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-player{flex:0 1 248px!important;max-width:248px!important;height:40px!important;padding:4px 10px!important;grid-template-rows:17px 15px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-player__avatar{width:30px!important;height:30px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-chip{width:14px!important;height:14px!important;flex-basis:14px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-hud__match-line{display:flex!important;top:4px!important;left:262px!important;right:262px!important;height:40px!important;font-size:16px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:46px!important;left:var(--s448-colx)!important;width:48px!important;min-width:48px!important;height:36px!important;min-height:36px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-hud__rotate{top:86px!important;left:calc(var(--s448-colx) + 2px)!important;right:auto!important;width:44px!important;height:36px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-hud__phrases{top:auto!important;bottom:4px!important;left:calc(var(--s448-colx) + 2px)!important;right:auto!important;width:44px!important;height:36px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-hud__prize{top:46px!important;right:var(--s448-colx)!important;width:48px!important;height:44px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud::before,#app.p3d-app-rotated-to-landscape .px.px.p3d-hud::after{content:"";position:absolute;top:46px!important;bottom:0;width:calc((var(--p3d-app-w) - var(--s448-tablew))/2)!important;background:linear-gradient(180deg,rgba(22,31,22,.72),rgba(13,18,13,.72));pointer-events:none;z-index:0}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud::before{left:0;border-right:1px solid #283528}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud::after{right:0;border-left:1px solid #283528}
#app.p3d-app-rotated-to-landscape .px.px.p3d-english{top:128px!important;bottom:auto!important;left:calc(var(--s448-colx) + 2px)!important;right:auto!important;width:44px!important;height:44px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-english .p3d-english__presets{top:128px!important;left:calc(var(--s448-colx) + 54px)!important;right:auto!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-power{top:110px!important;bottom:auto!important;left:auto!important;right:calc(var(--s448-colx) + 10px)!important;width:28px!important;min-width:28px!important;height:calc(var(--p3d-app-h) - 160px)!important;min-height:80px!important;max-height:none!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-power__label{top:94px!important;bottom:auto!important;left:auto!important;right:var(--s448-colx)!important;width:48px!important}
#app.p3d-app-rotated-to-landscape .p3d-fineaim.p3d-fineaim{display:flex!important;flex-direction:column!important;top:auto!important;bottom:44px!important;left:calc(var(--s448-colx) + 2px)!important;right:auto!important;width:44px!important;height:112px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-shoot{top:auto!important;bottom:4px!important;left:auto!important;right:var(--s448-colx)!important;width:48px!important;min-width:48px!important;height:40px!important;min-height:40px!important;transform:none!important}
#app.p3d-app-rotated-to-landscape .p3d-emote.p3d-emote{top:auto!important;bottom:4px!important;left:calc(var(--s448-colx) + 2px)!important;right:auto!important;width:44px!important;height:36px!important}
#app.p3d-app-rotated-to-landscape .p3d-emote__bubble.p3d-emote__bubble{top:9px!important;left:50%!important;right:auto!important;transform:translateX(-50%)!important;width:150px!important;max-width:150px!important;height:30px!important}
#app.p3d-app-rotated-to-landscape .p3d-emote.p3d-emote .p3d-emote__list{top:auto!important;bottom:0!important;left:52px!important;right:auto!important;width:min(340px,calc(var(--p3d-app-w) - 130px))!important;max-height:calc(var(--p3d-app-h) - 16px)!important;overflow-y:auto!important}
#app.p3d-app-rotated-to-landscape .p3d-emote__typerow{position:sticky;bottom:0;background:#141b11;padding-top:6px}
#app.p3d-app-rotated-to-landscape.p3d-app-tiny .p3d-fineaim.p3d-fineaim{bottom:40px!important;height:92px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-strip{display:none!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-strip--show{display:flex!important;top:4px!important;bottom:auto!important;left:262px!important;right:274px!important;transform:none!important;width:auto!important;height:38px!important}
/* rotated TO PORTRAIT (physical landscape, app portrait) */
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-hud__match-line{display:flex!important;top:2px!important;left:6px!important;right:6px!important;height:20px!important;font-size:15px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-hud__players{top:26px!important;left:4px!important;right:4px!important;gap:6px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-player{flex:1 1 0!important;max-width:none!important;height:64px!important;padding:5px 8px!important;grid-template-rows:15px 12px 12px 17px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-player__avatar{width:30px!important;height:30px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-chip{width:16px!important;height:16px!important;flex-basis:16px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:94px!important;left:4px!important;width:66px!important;min-width:66px!important;height:36px!important;min-height:36px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-hud__rotate{top:94px!important;left:auto!important;right:52px!important;width:44px!important;height:36px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-hud__phrases{top:94px!important;bottom:auto!important;left:auto!important;right:4px!important;width:44px!important;height:36px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-hud__prize{top:132px!important;right:2px!important;width:48px!important;height:44px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud::before{content:none!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud::after{content:"";position:absolute;top:128px!important;bottom:0;right:0;left:auto;width:52px!important;background:linear-gradient(180deg,rgba(22,31,22,.72),rgba(13,18,13,.72));border-left:1px solid #283528;pointer-events:none;z-index:0}
#app.p3d-app-rotated-to-portrait .px.px.p3d-english{top:178px!important;bottom:auto!important;left:auto!important;right:4px!important;width:44px!important;height:44px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-english .p3d-english__presets{top:178px!important;left:auto!important;right:56px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-power{top:272px!important;bottom:auto!important;left:auto!important;right:12px!important;width:28px!important;min-width:28px!important;height:calc((var(--p3d-app-h) - 176px - var(--s449-bh))/2 + var(--s449-bh) - 288px)!important;min-height:120px;max-height:none!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-power__label{top:254px!important;bottom:auto!important;left:auto!important;right:2px!important;width:48px!important}
#app.p3d-app-rotated-to-portrait .p3d-fineaim.p3d-fineaim{display:flex!important;flex-direction:column!important;top:calc(128px + (var(--p3d-app-h) - 176px - var(--s449-bh))/2 + var(--s449-bh) - 124px)!important;bottom:auto!important;left:auto!important;right:4px!important;width:44px!important;height:118px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-strip{display:flex!important;left:4px!important;right:58px!important;height:42px!important;top:calc(128px + (var(--p3d-app-h) - 176px - var(--s449-bh))/2 + var(--s449-bh) + 6px)!important;bottom:auto!important;transform:none!important;width:auto!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-shoot{top:calc(128px + (var(--p3d-app-h) - 176px - var(--s449-bh))/2 + var(--s449-bh) + 6px)!important;bottom:auto!important;left:auto!important;right:6px!important;width:46px!important;min-width:46px!important;height:42px!important;min-height:42px!important;transform:none!important}
#app.p3d-app-rotated-to-portrait .p3d-emote.p3d-emote{top:94px!important;bottom:auto!important;left:auto!important;right:4px!important;width:44px!important;height:36px!important}
#app.p3d-app-rotated-to-portrait .p3d-emote__bubble.p3d-emote__bubble{top:94px!important;left:76px!important;right:86px!important;transform:none!important;width:auto!important;max-width:none!important;height:36px!important}
#app.p3d-app-rotated-to-portrait .p3d-emote.p3d-emote .p3d-emote__list{top:44px!important;bottom:auto!important;left:auto!important;right:0!important;width:min(320px,calc(var(--p3d-app-w) - 16px))!important;max-height:calc(var(--p3d-app-h) - 150px)!important;overflow-y:auto!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-hud__match-line{height:18px!important;font-size:13px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-hud__players{top:22px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-player{height:58px!important;grid-template-rows:14px 11px 11px 15px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:84px!important;width:60px!important;min-width:60px!important;height:32px!important;min-height:32px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-hud__rotate,#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-hud__phrases{top:84px!important;width:32px!important;height:32px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-hud__rotate{right:40px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-hud__prize{top:116px!important;height:40px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud::after{top:116px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-english{top:162px!important;right:6px!important;width:40px!important;height:40px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-power{top:246px!important;height:calc((var(--p3d-app-h) - 164px - var(--s449-bh))/2 + var(--s449-bh) - 268px)!important;min-height:110px}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-power__label{top:228px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .p3d-fineaim.p3d-fineaim{top:calc(116px + (var(--p3d-app-h) - 164px - var(--s449-bh))/2 + var(--s449-bh) - 118px)!important;height:112px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-strip{top:calc(116px + (var(--p3d-app-h) - 164px - var(--s449-bh))/2 + var(--s449-bh) + 6px)!important;height:38px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-shoot{top:calc(116px + (var(--p3d-app-h) - 164px - var(--s449-bh))/2 + var(--s449-bh) + 6px)!important;height:38px!important;min-height:38px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .p3d-emote.p3d-emote{top:84px!important;width:32px!important;height:32px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .p3d-emote__bubble.p3d-emote__bubble{top:84px!important;left:68px!important;right:78px!important;height:32px!important}
/* ---- Step455A rotated mirrors of the bigger-table board ----
   Same slots as native, in swapped dims (--p3d-app-w/h).
   Rotated-to-landscape: cards 234/246x44, EXIT/rotate/spin/
   fine/phrases left column, WINNER/called/power/SHOOT right.
   Rotated-to-portrait: heading, 182x97 cards, EXIT row,
   54px sidebar (prize/spin/power/fine/SHOOT), called bar. */
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-hud__players{top:7px!important;left:10px!important;right:10px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-player{height:44px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-player:first-child{flex:0 0 234px!important;max-width:234px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-player:last-child{flex:0 0 246px!important;max-width:246px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-player__avatar{width:36px!important;height:36px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-chip{width:15px!important;height:15px!important;flex-basis:15px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-hud__match-line{top:7px!important;left:252px!important;right:264px!important;height:44px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:56px!important;left:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2705 - 34px)!important;width:68px!important;min-width:68px!important;height:38px!important;min-height:38px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-hud__rotate{top:100px!important;left:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2705 - 22px)!important;width:44px!important;height:38px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-hud__phrases{bottom:8px!important;left:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2705 - 22px)!important;width:44px!important;height:42px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-hud__prize{top:56px!important;right:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2295 - 32px)!important;width:64px!important;height:51.8px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud::before,#app.p3d-app-rotated-to-landscape .px.px.p3d-hud::after{top:52px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud::before{width:calc((var(--p3d-app-w) - var(--s448-tablew))*0.541)!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud::after{width:calc((var(--p3d-app-w) - var(--s448-tablew))*0.459)!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-english{top:158px!important;left:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2705 - 23px)!important;width:46px!important;height:46px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-english .p3d-english__presets{top:158px!important;left:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2705 + 31px)!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-power{top:186px!important;right:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2295 - 14px)!important;height:calc(var(--p3d-app-h) - 258px)!important;min-height:70px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-power__label{top:168px!important;right:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2295 - 24px)!important}
#app.p3d-app-rotated-to-landscape .p3d-fineaim.p3d-fineaim{bottom:64px!important;left:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2705 - 22px)!important;height:104px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-shoot{bottom:8px!important;right:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2295 - 32px)!important;width:64px!important;min-width:64px!important;height:44px!important;min-height:44px!important}
#app.p3d-app-rotated-to-landscape .p3d-emote.p3d-emote{bottom:8px!important;left:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2705 - 22px)!important;width:44px!important;height:42px!important}
#app.p3d-app-rotated-to-landscape .p3d-emote__bubble.p3d-emote__bubble{top:14px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-call__called{right:calc((var(--p3d-app-w) - var(--s448-tablew))*0.2295 - 51px)!important;top:114px!important;width:102px!important;height:48px!important}
#app.p3d-app-rotated-to-landscape .px.px.p3d-hud .p3d-sound{top:11px!important;right:272px!important;left:auto!important;width:30px!important;height:30px!important}
#app.p3d-app-rotated-to-landscape .px.p3d-hud .p3d-banner{top:53%!important;left:calc(50% + 10px)!important}

#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-hud__match-line{left:6px!important;right:42px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-hud__players{top:26px!important;left:10px!important;right:10px!important;gap:6px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-player{height:97px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-player__avatar{width:40px!important;height:40px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-chip{width:19px!important;height:19px!important;flex-basis:19px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:129px!important;left:10px!important;width:70px!important;min-width:70px!important;height:42px!important;min-height:42px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-hud__rotate{top:130px!important;right:58px!important;width:40px!important;height:40px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-hud__phrases{top:130px!important;right:10px!important;width:40px!important;height:40px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-hud__prize{top:187px!important;right:0!important;width:58px!important;height:51.8px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud::after{top:181px!important;width:54px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-english{top:246px!important;right:4px!important;width:46px!important;height:46px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-english .p3d-english__presets{top:246px!important;right:58px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-power{top:337px!important;right:13px!important;height:min(262px,calc(var(--p3d-app-h) - 582px))!important;min-height:110px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-power__label{top:318px!important;right:3px!important}
#app.p3d-app-rotated-to-portrait .p3d-fineaim.p3d-fineaim{top:auto!important;bottom:97px!important;right:5px!important;height:118px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-strip{display:none!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-shoot{top:auto!important;bottom:49px!important;right:4px!important}
#app.p3d-app-rotated-to-portrait .p3d-emote.p3d-emote{top:130px!important;right:10px!important;width:40px!important;height:40px!important}
#app.p3d-app-rotated-to-portrait .p3d-emote__bubble.p3d-emote__bubble{top:133px!important;left:88px!important;right:106px!important;height:34px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-call__called{left:10px!important;right:62px!important;top:auto!important;bottom:12px!important;width:auto!important;height:51px!important}
#app.p3d-app-rotated-to-portrait .px.px.p3d-hud .p3d-sound{top:0!important;right:6px!important;left:auto!important;width:30px!important;height:30px!important}
#app.p3d-app-rotated-to-portrait .px.p3d-hud .p3d-banner{top:46%!important;left:calc((var(--p3d-app-w) - 54px)/2)!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-player{height:72px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-player__avatar{width:34px!important;height:34px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:102px!important;height:36px!important;min-height:36px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-hud__rotate,#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-hud__phrases{top:102px!important;width:36px!important;height:36px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-hud .p3d-hud__prize{top:144px!important;width:54px!important;height:48px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-english{top:198px!important;width:42px!important;height:42px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-power{top:268px!important;height:min(200px,calc(var(--p3d-app-h) - 468px))!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-power__label{top:250px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .p3d-fineaim.p3d-fineaim{bottom:88px!important;height:112px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-shoot{bottom:44px!important;height:38px!important;min-height:38px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .p3d-emote.p3d-emote{top:102px!important;width:36px!important;height:36px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .p3d-emote__bubble.p3d-emote__bubble{top:103px!important;left:80px!important;right:94px!important}
#app.p3d-app-rotated-to-portrait.p3d-app-short .px.px.p3d-call__called{left:8px!important;right:58px!important;bottom:8px!important;height:44px!important}

`;

function ensureStyle(doc) {

    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.body).appendChild(style);

}

/**
 * Marks #app with the presentation case and returns it.
 * Classes only - the camera and safe area are applied by the
 * caller, so this stays testable without WebGL.
 *
 * @returns {{orientation: string, viewport: string, mode: string}}
 */
export function applyPresentationClasses(app, orientation,
    width, height, doc = null) {

    const layout = presentationLayout(orientation, width, height);

    if (doc) {
        ensureStyle(doc);
    }

    if (app && app.classList) {
        for (const name of PRESENTATION_CLASSES) {
            app.classList.remove(name);
        }
        app.classList.add(`p3d-present-${layout.orientation}`);
        app.classList.add(`p3d-present-${layout.mode}`);
        applyWholeAppRotation(app, layout, width, height);
        // Step458A: one of four board designs, from the EFFECTIVE
        // app dims (swapped when rotated), so native and rotated
        // phone-landscape share one design and PC never inherits
        // phone slots.
        const effW = app.clientWidth || width;
        const effH = app.clientHeight || height;
        for (const name of BOARD_LAYOUT_CLASSES) app.classList.remove(name);
        if (effW > 0 && effH > 0) {
            app.classList.add(boardLayoutClass(effW, effH, layout.orientation));
            // The sizes ui/phone-fixes.css sets the buttons by.
            applyTableFit(app, effW, effH,
                readDeviceInsets(app.ownerDocument));
        }
    }

    return layout;

}


/**
 * Step450B whole-app rotation fallback. `width`/`height` are
 * the PHYSICAL viewport. When the chosen orientation disagrees
 * with it, #app gets swapped layout dims and a 90deg turn so
 * the whole screen (header, cards, sidebars, panel, chat,
 * board) rotates together; when it agrees, the fallback is
 * removed and native layout rules. Returns true when rotated.
 */
export function applyWholeAppRotation(app, layout, width, height) {

    if (!app || !app.classList) {
        return false;
    }

    for (const name of APP_ROTATED_CLASSES) {
        app.classList.remove(name);
    }

    // Whole-screen rotation is phone-only. On PC/laptop it
    // made angled sideways text, a black half screen and a
    // clipped vertical dock (Sir verdict); the PC toggle
    // switches the upright board branch instead (Step460A).
    const rotated = layout &&
        (layout.mode === "letterbox" ||
         layout.mode === "pillarbox") &&
        width > 0 && height > 0 &&
        Math.min(width, height) <= 520;

    if (!rotated) {
        if (app.dataset) {
            delete app.dataset.p3dRotatedTo;
        }
        if (app.style && app.style.removeProperty) {
            for (const prop of ["--p3d-app-w", "--p3d-app-h",
                "--s448-tablew", "--s448-colx", "--s449-bh"]) {
                app.style.removeProperty(prop);
            }
        }
        return false;
    }

    const appW = height;
    const appH = width;
    app.classList.add("p3d-app-rotated");
    app.classList.add(
        `p3d-app-rotated-to-${layout.orientation}`);
    if (appH <= 700) {
        app.classList.add("p3d-app-short");
    }
    if (appH <= 340) {
        app.classList.add("p3d-app-tiny");
    }
    if (app.dataset) {
        app.dataset.p3dRotatedTo = layout.orientation;
    }
    if (app.style && app.style.setProperty) {
        app.style.setProperty("--p3d-app-w", `${appW}px`);
        app.style.setProperty("--p3d-app-h", `${appH}px`);
        // Mirror the native Step450B gutter/board vars in
        // swapped dims (dvw/dvh still describe the phone).
        const tableW = Math.min(appW - 180, (appH - 55) * 1.8);
        app.style.setProperty(
            "--s448-tablew", `${Math.max(0, tableW)}px`);
        app.style.setProperty("--s448-colx",
            `${Math.max(2, (appW - tableW) / 4 - 24)}px`);
        const short = appH <= 700;
        const bh = Math.min((appW - 56) * 1.8,
            appH - (short ? 184 : 243));
        app.style.setProperty(
            "--s449-bh", `${Math.max(0, bh)}px`);
    }
    return true;

}

/** Step454B: true while a text field holds focus (chat
 * keyboard up). A keyboard shrink must not re-resolve the
 * presentation: on a short portrait phone the shrunk height
 * drops below the width and Auto flipped the whole screen
 * to landscape mid-typing; in forced-rotated mode the
 * fallback dims were recomputed from the keyboard height
 * and the rotated app shrank with it. */
export function editableFocused(doc) {

    try {
        const el = doc && doc.activeElement;
        if (!el) return false;
        const tag = String(el.tagName || "").toUpperCase();
        return tag === "INPUT" || tag === "TEXTAREA" ||
            tag === "SELECT" || el.isContentEditable === true;
    } catch {
        return false;
    }

}

/** Rotation degrees of the whole-app fallback, 0 when native. */
export function appRotationDegrees(el) {

    try {
        const app = el && typeof el.closest === "function"
            ? el.closest("#app") : el;
        const to = app && app.dataset
            ? app.dataset.p3dRotatedTo : null;
        if (to === "landscape") return 90;
        if (to === "portrait") return -90;
    } catch { /* native */ }

    return 0;

}

/**
 * Pointer delta in the app's local (unrotated) axes, so aim,
 * power pull and spin read the direction the player sees on
 * the rotated screen, not the physical phone axes.
 */
export function localDeltaFor(el, dx, dy) {

    const deg = appRotationDegrees(el);
    if (deg === 90) return { x: dy, y: -dx };
    if (deg === -90) return { x: -dy, y: dx };
    return { x: dx, y: dy };

}

/**
 * Pointer position in an element's local (unrotated) box:
 * {x, y, width, height}. Native: plain rect math.
 */
export function localPointFor(el, clientX, clientY) {

    const rect = el.getBoundingClientRect();
    const deg = appRotationDegrees(el);

    if (!deg) {
        return {
            x: clientX - rect.left,
            y: clientY - rect.top,
            width: rect.width,
            height: rect.height
        };
    }

    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const local = localDeltaFor(
        el, clientX - cx, clientY - cy);

    return {
        x: local.x + rect.height / 2,
        y: local.y + rect.width / 2,
        width: rect.height,
        height: rect.width
    };

}

/**
 * Step450B rotate click: whole screen, in order - fullscreen
 * (user gesture), then screen.orientation.lock(target). The
 * whole-app container fallback is applied by
 * applyPresentationClasses immediately either way, so the UI
 * turns at once; if the lock takes and the phone physically
 * turns, resize removes the fallback. Never throws.
 * Resolves {fullscreen, locked, fallback:true}.
 */
export async function rotateWholeScreen(orientation, options = {}) {

    const win = options.win ||
        (typeof window !== "undefined" ? window : null);
    const doc = options.doc ||
        (typeof document !== "undefined" ? document : null);
    const nav = options.nav ||
        (typeof navigator !== "undefined" ? navigator : null);

    // No fullscreen/orientation-lock rotation on PC/laptop:
    // the toggle switches the upright board branch through
    // the preference path, text always readable (Step460A).
    if (win && Math.min(win.innerWidth || 0,
        win.innerHeight || 0) > 520) {
        return { fullscreen: false, locked: false, fallback: false };
    }

    let fullscreen = false;
    try {
        fullscreen = await requestAppFullscreen(win, doc, nav);
    } catch {
        fullscreen = false;
    }

    const locked = await attemptOrientationLock(orientation, nav);

    return { fullscreen, locked, fallback: true };

}

/**
 * Attempts the device lock, opportunistically. Resolves true
 * only when the lock actually took; every refusal (no API,
 * not fullscreen, iOS) resolves false and the forced render
 * branch carries the choice on its own. Never throws, never
 * requests fullscreen.
 */
export async function attemptOrientationLock(orientation,
    nav = (typeof navigator !== "undefined" ? navigator : null)) {

    if (!isOrientation(orientation) || !nav || !nav.screen ||
        !nav.screen.orientation ||
        typeof nav.screen.orientation.lock !== "function") {
        return false;
    }

    try {
        await nav.screen.orientation.lock(orientation);
        return true;
    } catch {
        return false;
    }

}

/** Releases a device lock taken above. Never throws. */
export function releaseOrientationLock(
    nav = (typeof navigator !== "undefined" ? navigator : null)) {

    try {
        if (nav && nav.screen && nav.screen.orientation &&
            typeof nav.screen.orientation.unlock === "function") {
            nav.screen.orientation.unlock();
            return true;
        }
    } catch {
        return false;
    }

    return false;

}

/**
 * Whether a presentation switch must wait. Between shots and
 * between turns it applies at once; while a shot is in
 * flight (stroke, balls moving) it is held, because rotating
 * the presentation under moving balls reads as the table
 * jumping and the aim guide would swing with it. The caller
 * re-checks on a short timer and on view changes.
 *
 * @param {object} state
 * @param {string} [state.view] - current VIEW name
 * @param {string} [state.shotState] - TurnController state
 */
export function presentationSwitchDeferred(state = {}) {

    if (state.view !== "MATCH") {
        return false;
    }

    return state.shotState === "SHOOTING" ||
        state.shotState === "BALLS_MOVING" ||
        state.shotState === "POWERING";

}

/**
 * The device facts the default orientation reads: touch, and
 * the viewport size. Coarse pointer or touch points count as
 * touch; the size decides phone versus desktop downstream.
 */
export function readDeviceFacts(win = (typeof window !== "undefined"
    ? window : null)) {

    if (!win) {
        return { touch: false, width: 0, height: 0 };
    }

    let touch = false;

    try {
        touch = (win.navigator &&
            Number(win.navigator.maxTouchPoints) > 0) ||
            (typeof win.matchMedia === "function" &&
                win.matchMedia("(pointer: coarse)").matches);
    } catch {
        touch = false;
    }

    return {
        touch: Boolean(touch),
        width: Number(win.innerWidth) || 0,
        height: Number(win.innerHeight) || 0
    };

}
