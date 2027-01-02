// ============================================================
// PROTO PAGE CHROME (Wave 26, Group 2)
// ============================================================
//
// Shared building blocks for the full-page screens ported from
// the Claude prototype (hidden_files/
// 8BallX-prototype-claude-2026-12-17.html): the layer('pg')
// chrome - back button, title, Demo tag, tabs, wallet pill
// top-right, .pbd body - plus the small helpers the prototype
// builds screens from (B, T, SV, AV, ROW, SEC, EMP, SG).
//
// Markup and classes are the prototype's, scoped under .px by
// protoTheme.js. Two honest substitutions, because the
// foundation sheet carries no sprite images:
//   * I('coin') / I('chip') and friends are drawn as inline SVG
//     in the same .i slot instead of the prototype's sprite.
//   * AV() paints the player's real emblem (avatars.js) inside
//     the prototype's .avx/.cut.avw frame instead of a sprite
//     face. Unknown avatar = initials, as everywhere else.
//
// Everything here is presentation. Balances are text handed in
// by the caller (the server's figures); nothing is computed.

import {
    ensureProtoTheme, watchProtoFit
} from "./protoTheme.js";
import { paintAvatar, isAvatar } from "./avatars.js";
import { slotUrl, guardBrandImage } from "./branding.js";
import { initialsFor } from "./initials.js";
import { followMoneyRails, moneyLive as railsLive, sandboxDepositOpen }
    from "./moneyCopy.js";
import { tabUid, paintTab, wireTabKeys } from "./tablist.js";
import { tabIconName, paintGlyphIcon, emptyArtEl }
    from "./resourceArt.js";
import { canAnimate, slideIndicator, watchIndicator }
    from "./motion.js";

/** Element helper matching the views' own _el shape. */
export function pel(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

/** Sets a CSS custom property on real and fake DOM alike. */
export function setVar(node, name, value) {
    if (!node || !node.style) return;
    if (typeof node.style.setProperty === "function") {
        node.style.setProperty(name, value);
    } else {
        node.style[name] = value;
    }
}

/**
 * Marks a root as a prototype surface: .px scope, theme sheet,
 * and the prototype's fit() scaling while it is on screen.
 * Returns a stop function for the resize watcher.
 */
// Supplements for the inline-drawn substitutions above: the
// foundation sheet sizes .i/.av/.vn/.cq for sprite images, so
// the SVG/canvas drawn inside them needs to fill the box, and
// initials inside .av need type. Appended after the theme.
const SUPPLEMENT_ID = "p3d-proto-page";
const SUPPLEMENT_CSS = `
/* Step 293 (2026-12-22): dead hero cta and vcw rules removed; provably selector-only in production, no dynamic construction. */
.px .i svg { width: 100%; height: 100%; display: block; }
.px .av { display: grid; place-items: center; overflow: hidden;
    font: 800 1.5em/1 var(--fc); color: var(--li);
    text-transform: uppercase; }
.px .av svg { width: 100%; height: 100%; display: block; }
.px .vn svg { width: 100%; height: 100%; display: block; }
.px .cq canvas { width: 100%; height: 100%; display: block; }
.px .hero-bg svg { width: 100%; height: 100%; display: block; }
/* Wave 26 integration: legacy page cards cap height and
   clip (wallet 80dvh/overflow hidden) - inside a proto
   page the .pbd scroll owns height instead. */
.px .p3d-wallet { max-height: none; overflow: visible; }
.px .pbd .two { flex-shrink: 0; }
/* Wave 26 integration: the theme port turned rem into em,
   so a component that sets its own font-size also scaled
   its box (a .b is 1.6em type with a 4em min-height =
   6.4 root-em tall, where the prototype's is 4rem).
   These restore the prototype's root-relative sizes. */
/* Step 317 (2026-12-22): dead min-height/padding/min-width
   declarations pruned - the Step 223E tap-floor rules (and
   the .sg button restyle) below redeclare each for the
   identical selector unconditionally. */
.px .b { padding: 0 .94em; gap: .38em; }
.px .b.s { padding: 0 .74em; }
.px .b.xl { min-height: 2.27em; }
.px .bk { height: 2.43em; padding: 0 .71em 0 .36em;
    gap: .21em; }
.px .tb button { height: 2.4em; padding: 0 .73em; }
.px .bdg { min-width: 1.46em; height: 1.46em; }
/* Step 297 (2026-12-22): dead .tile>* and .tile .h
   rules removed - no production markup assigns bare
   tile (Final fh-tile/p3d-home-tile instead), no
   dynamic construction can produce it. */
/* Step 214 live-fail: proto page roots carry .px
   themselves, so theme descendant rules (.px .ly,
   .px .pbd) never position the root or guarantee the
   body scroll. Profile had no root rule at all (body
   grew past the viewport, scroll dead wide PC).
   Root is a full-viewport flex column; header fixed,
   body is the one scroller. */
.px.ly.pg { position: absolute; inset: 0; display: flex;
    flex-direction: column; min-height: 0; }
.px.ly.pg > .pt { flex: none; }
.px.ly.pg > .pbd { flex: 1; min-height: 0;
    overflow-y: auto; overflow-x: hidden;
    -webkit-overflow-scrolling: touch; }
/* Step 223a pixel audit A: Final design tokens + shape.
   Final*.dc.html ground #070A07, card #0D120D/#161F16,
   text #EEF1E8, muted #A9B2A2, hairline #283528, radius
   14-18px rounded (not the prototype chamfer), italic
   Barlow Condensed headings/buttons, lime primary with
   inset highlight + 4px #5E8A1C base. Overrides only;
   markup, copy and honesty states unchanged. */
.px { --bg:#070A07; --c1:#0D120D; --c2:#161F16;
    --tx:#EEF1E8; --mu:#A9B2A2; --ln:#283528;
    --ll:rgba(198,255,90,.42); }
.px .cut, .px .b, .px .sg button, .px .dlg {
    clip-path:none; border:1px solid var(--k,var(--ln));
    border-radius:1.4em; background:var(--f); }
.px .cut::before, .px .b::before,
.px .sg button::before, .px .dlg::before { display:none; }
.px .cut.on { border-color:var(--li); }
.px .b { border-radius:1.2em; font-style:italic; }
.px .b.l { --f:linear-gradient(180deg,#D8FF8A,#C6FF5A 45%,#9BE22D);
    border-color:#C6FF5A; color:#070a07; padding-bottom:0;
    box-shadow:inset 0 1px 0 rgba(255,255,255,.6),
        0 .35em 0 #5E8A1C, 0 1em 1.8em rgba(198,255,90,.14); }
.px .b.off { box-shadow:none; }
.px .sg { flex-wrap:nowrap; }
.px.P .sg { width:100%; }
.px .sg button { border-radius:1em; font-style:italic;
    flex:1 1 0; padding:0 .5em; }
.px .sg button.on { background:#C6FF5A; border-color:#C6FF5A;
    color:#070a07; }
.px .h { font-style:italic; }
.px .x { border-radius:1.2em; }
.px .bk { border-radius:1.2em; }
.px .avw { border-radius:50%; }
.px .av { border-radius:50%; }
.px .pt { padding:.5em 1.4em; }
.px .pbd { padding:1.4em; gap:1.1em; }
.px .dlg { border-radius:1.8em; }
.px.P .dlg { border-radius:1.8em 1.8em 0 0; }
/* Step 223E tap floors + wallet pill. The em scale shrinks
   phone controls under 40px (measured: back 31-36px, tabs
   32-38px, close 31-36px, switch 23-27px at 360x740 and
   844x390); max() keeps the design size on PC where the
   em size already exceeds 40px. The header wallet pill
   (.wm) had NO base rule at all - only a portrait hide -
   so it collapsed to 30x17px in landscape; it now has the
   pill box its markup always assumed. */
.px .bk { min-height: 41px; }
.px .tb button { min-height: 41px; min-width: 41px; }
.px .sg button { min-height: max(41px, 2.48em); min-width: 41px; }
.px .b { min-height: max(41px, 2.5em); }
.px .b.s { min-height: max(41px, 2.37em); }
.px .x { min-width: 41px; min-height: 41px; }
.px .sw { min-width: 48px; min-height: 41px; }
.px .pt .wm { min-height: 41px; padding: 0 .9em;
    border: 1px solid var(--ln); border-radius: 999px;
    background: rgba(237,239,232,.05); flex: none; }
.px .in { min-height: 41px; }
/* Step 353 batch 1 (systemic chrome): claude-139
   chrome.json/geometry draw the SAME two-row chrome in
   every orientation - top bar (8BALLX + gold balance
   pill + bell; P 390x71, L 844x54) then icon-only back
   (P 46x46 @16,85, L 38x38 @14,54) + title (P 28px
   @74,91, L 24px @62,61). Portrait previously had no
   top bar at all (title dy -51..-78 on most pages) and
   a labelled BACK pill pushing the title right. Sizes
   are px, not em: the proto fit scale shrinks/grows
   em chrome away from the artboard rects. Pages whose
   artboard has no top bar (Terms, Install) pass
   topBar:false and keep the title row only. */
.px .pt { display: flex; flex-direction: column;
    align-items: stretch; gap: 0; padding: 0;
    min-height: 0; }
.px .ptop { display: flex; align-items: center;
    gap: 10px; padding: 14px 16px 11px; min-height: 71px;
    box-sizing: border-box; }
.px .pbrand { display: flex; flex: none;
    font: italic 800 24px/1.2 var(--fc);
    letter-spacing: .02em; color: var(--tx); }
.px .pbrand-x { color: var(--li); }
.px .ptop .f1 { flex: 1 1 auto; min-width: 0; }
.px.P .pt .wm { display: flex; }
.px .pt .wm { display: flex; align-items: center;
    min-height: 46px; height: 46px; padding: 0 15px;
    border: 1px solid #5A4C16; border-radius: 22px;
    background: #1A1608; flex: none; }
.px .pt .wm .am { font: 700 15px/1 var(--fb);
    color: var(--go); }
.px .pt .wm .am .i { --s: 20px; width: 20px;
    height: 20px; }
.px .pbell { width: 46px; height: 46px; flex: none;
    display: grid; place-items: center;
    border: 1px solid var(--ln); border-radius: 12px;
    background: rgba(237,239,232,.04); color: var(--tx);
    cursor: pointer; }
.px .pbell svg { width: 22px; height: 22px; }
.px .ptitle { display: flex; align-items: center;
    gap: 12px; padding: 14px 16px 10px; min-height: 70px;
    box-sizing: border-box; }
.px .ptitle > .h { font-size: 28px; line-height: 1.21;
    min-width: 0; }
.px .ptitle .tb { margin-left: auto; }
.px .ptitle .tg { margin-left: auto; }
/* Step355B social topbar unification: hand-built pages
   (Friends/Clubs/Notifications) build the same two rows
   via protoTopBar() + .ptitle inside header.pt.pt--social.
   The pill carries the design circled-plus (whole pill is
   the one wallet button; the plus is decoration, never a
   second dead control). Portrait tabs sit in .pst as the
   design segmented bar; landscape tabs ride the title row. */
.px .pt .wm { padding: 0 8px 0 12px; gap: 6px; }
.px .pt .wm .am { display: flex; align-items: center;
    gap: 6px; white-space: nowrap; }
.px .pt .wm .am .i { width: 20px; height: 20px; flex: none; }
.px .pt .wm .pplus { flex: none; width: 28px; height: 28px;
    margin-left: 4px; border-radius: 50%;
    border: 1.5px solid #8A7428; color: var(--go);
    display: grid; place-items: center;
    font: 700 18px/1 var(--fb); }
.px .pt--social { flex: none; }
.px .pt--social .ptitle > .h { text-transform: uppercase;
    font-style: italic; white-space: nowrap;
    overflow: hidden; text-overflow: ellipsis; }
.px .pst { padding: 0 16px 8px; box-sizing: border-box; }
.px .pst .tb { display: flex; gap: 4px; padding: 4px;
    border: 1px solid var(--ln); border-radius: 14px;
    background: rgba(237,239,232,.04); }
.px .pst .tb button { flex: 1 1 0; min-width: 0;
    min-height: 40px; height: 40px; padding: 0 6px;
    border: 0; border-radius: 10px; background: none;
    color: var(--mu); font: 700 13.5px/1 var(--fb);
    letter-spacing: .01em; text-transform: none;
    white-space: nowrap; overflow: hidden;
    text-overflow: ellipsis; cursor: pointer; }
.px .pst .tb button.on { background: var(--li);
    color: #070a07; }
@media (orientation: landscape) and (max-height: 560px) {
    .px .pst { display: none; }
    .px .ptitle .tb { display: flex; gap: 4px; padding: 4px;
        border: 1px solid var(--ln); border-radius: 14px;
        background: rgba(237,239,232,.04); }
    .px .ptitle .tb button { min-height: 36px; height: 36px;
        padding: 0 12px; border: 0; border-radius: 10px;
        background: none; color: var(--mu);
        font: 700 13px/1 var(--fb); text-transform: none;
        white-space: nowrap; cursor: pointer; }
    .px .ptitle .tb button.on { background: var(--li);
        color: #070a07; }
}
@media (orientation: portrait) {
    .px .pt--social .ptitle .tb { display: none; }
}
/* Hand-built back buttons carry only the sr label; draw
   the chevron the arena sheet draws for .pt .bk. */
.px .ptitle .bk:not(:has(svg))::before { content: "‹";
    font: 800 28px/1 var(--fc); color: var(--tx); }
/* Icon-only back: label stays for assistive tech and
   textContent pins, never painted. */
.px .bk { width: 46px; height: 46px; min-height: 46px;
    padding: 0; display: grid; place-items: center;
    border: 1px solid var(--ln); border-radius: 12px;
    background: rgba(237,239,232,.04); color: var(--tx);
    flex: none; }
.px .bk svg { width: 22px; height: 22px; }
.px .bk-label, .px .bk-sr { position: absolute;
    width: 1px; height: 1px; overflow: hidden;
    clip: rect(0 0 0 0); white-space: nowrap; }
/* Landscape phone: design top bar 54, back 38, title 24. */
@media (orientation: landscape) and (max-height: 560px) {
    .px .ptop { min-height: 54px; padding: 4px 14px; }
    .px .pbrand { font-size: 23px; }
    .px .pt .wm { min-height: 44px; height: 44px; }
    .px .pbell { width: 44px; height: 44px; }
    .px .ptitle { min-height: 48px; padding: 0 14px 8px; }
    .px .ptitle > .h { font-size: 24px; line-height: 1; }
    .px .bk { width: 38px; height: 38px;
        min-height: 38px; }
}
/* Rounded green surfaces where the port stayed square
   grey (rows/stat boxes/notes/inputs; audit #2). */
.px .note { border-radius: 1.2em; }
.px .emp { border-radius: 1.6em; }
.px .kv { padding-left: .4em; padding-right: .4em; }
.px .msg .bub { clip-path: none; border-radius: 1.2em;
    background: #161F16; }
.px .msg.me .bub { background: rgba(198,255,90,.16); }
.px .avx .lv { clip-path: none; border-radius: .5em; }
.px .step > b { clip-path: none; border-radius: .35em; }
.px .tier .no { border-radius: .8em .8em 0 0; }
.px .sw { background: #20291A; }
.px .sw.on { background: #4F7D12; }
/* Step 353 batch 1 wide: the old 1100px centred shell
   was the single biggest cause of the narrow desktop
   look in Sir's video (57-80% content width at
   1366/1920). Chrome and body now span the viewport
   with a viewport-scaled inset; grids inside stretch
   (per-view wide rules). Landscape phone untouched. */
@media (min-width: 1100px) {
    .px:not(.P) .ptop, .px:not(.P) .ptitle,
    .px:not(.P) .pbd {
        padding-left: clamp(16px, 3vw, 48px);
        padding-right: clamp(16px, 3vw, 48px); }
    .px:not(.P) .pbd .two { gap: 1.6em; }
}
/* Step385C social: .cut::before{display:none} above also
   killed the hand-built back chevron (empty square on
   Friends/Clubs/Notifications); restore it. Token press
   feedback (motion.css: .16s spring, :active scale .96
   .06s) scoped to social surfaces; wide title-row tabs
   segmented like P/L instead of 24px underline text. */
.px .ptitle .bk.cut::before { display: block; }
.px.p3d-friends button, .px.p3d-clubs button,
.px.p3d-notifications button, .px.p3d-drawer button,
.px .p3d-mb button {
    transition: transform .16s cubic-bezier(.3,1.6,.5,1); }
.px.p3d-friends button:active, .px.p3d-clubs button:active,
.px.p3d-notifications button:active,
.px.p3d-drawer button:active, .px .p3d-mb button:active {
    transform: scale(.96); transition-duration: .06s; }
@media (prefers-reduced-motion: reduce) {
    .px.p3d-friends button, .px.p3d-clubs button,
    .px.p3d-notifications button, .px.p3d-drawer button,
    .px .p3d-mb button { transition: none; } }
.px .pst { padding-bottom: 2px; }
@media (min-width: 1000px) {
    .px:not(.P) .ptitle .tb { display: flex; gap: 4px;
        padding: 4px; border: 1px solid var(--ln);
        border-radius: 14px;
        background: rgba(237,239,232,.04); }
    .px:not(.P) .ptitle .tb button { min-height: 40px;
        height: 40px; padding: 0 16px; border: 0;
        border-radius: 10px; background: none;
        color: var(--mu); font: 700 13.5px/1 var(--fb);
        letter-spacing: .01em; text-transform: none; }
    .px:not(.P) .ptitle .tb button.on { background: var(--li);
        color: #070a07; }
}
/* Step455F native tabs/sheets: sliding tab indicator
   (transform only), tab pane swap, sheet scale-fade.
   Reduced motion is already killed for all .px animation
   by protoTheme. */
.px .tb { position: relative; }
.px .tb__indicator { position: absolute; left: 0; bottom: 2px;
    width: 1px; height: calc(100% - 4px); border-radius: 10px;
    background: linear-gradient(to top, var(--li) 2px,
        rgba(198,255,90,0.14) 2px);
    transform-origin: left center; opacity: 0;
    pointer-events: none; }
.px .tb button { position: relative; z-index: 1; }
/* Step465 native tabs: drawn icon + label, never text-only */
.px .tb button{display:inline-flex;align-items:center;
 justify-content:center;gap:6px;min-width:0}
.px .tb__icon{display:inline-flex;flex:none;width:16px;height:16px}
.px .tb__icon svg{width:16px;height:16px;display:block}
.px .tb__label{min-width:0;overflow:hidden;text-overflow:ellipsis;
 white-space:nowrap}
@media (max-width:380px){.px .tb__icon{display:none}}
@keyframes p3d-pane-in {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: translateY(0); }
}
.px.ly.pg .pn.on { animation: p3d-pane-in 220ms cubic-bezier(0.2,0.8,0.2,1); }
@keyframes p3d-sheet-in {
    from { opacity: 0; transform: translateY(14px) scale(0.97); }
    to { opacity: 1; transform: translateY(0) scale(1); }
}
.px .ly.ov .dlg { animation: p3d-sheet-in 240ms cubic-bezier(0.2,0.8,0.2,1); }
.px .ly.dr .drw { animation-duration: 240ms; }
/* Segmented + tab selection eases instead of snapping;
   press feedback is transform-only. */
.px .sg button { transition: background-color 180ms ease,
    color 180ms ease, transform 120ms ease; }
.px .tb button { transition: color 180ms ease,
    background-color 180ms ease, border-color 180ms ease,
    transform 120ms ease; }
.px .sg button:active, .px .tb button:active {
    transform: scale(0.97); }
.px .sw::after { transition: transform 180ms cubic-bezier(0.32,0.72,0,1),
    background-color 180ms ease; }
.px .sw.on::after { left: .3em; transform: translateX(2.2em); }
/* CTA clearance: the scrolling body keeps room below
   its last row and scroll-padding so a focused/anchored
   CTA never lands under the tab dock. The dock inset
   itself is applyPageNavInset (PageNav.js). */
.px.ly.pg > .pbd { scroll-padding-bottom: 1.6em;
    padding-bottom: calc(max(20px, 1.4em) + env(safe-area-inset-bottom, 0px)); }
/* Step496 other-pages audit (claude-139 chrome.json):
   browse pages (Friends/Clubs, tab bar shown) draw the
   back row higher than task pages - back 46x46 at
   (16,74), title at (74,79) portrait, not the task
   (16,85)/(74,91) the shared .ptitle padding gave
   them. Notifications is a task page and keeps 85/91. */
@media (orientation: portrait) {
    .px.p3d-friends .ptitle, .px.p3d-clubs .ptitle {
        padding-top: 3px; min-height: 59px; }
    /* Clubs carries five tabs (Club Chat/Members/
       Leaderboard/Find clubs...); equal-flex ellipsised
       Leaderboard to ".eaderboard". Content-size them
       and let the tray scroll sideways instead. */
    .px.p3d-clubs .pst .tb { overflow-x: auto;
        scrollbar-width: none; }
    .px.p3d-clubs .pst .tb::-webkit-scrollbar {
        display: none; }
    .px.p3d-clubs .pst .tb button { flex: 1 0 auto;
        padding: 0 12px; }
}
`;

export function ensureProtoSupplement(doc) {
    if (!doc || !doc.head ||
        typeof doc.getElementById !== "function" ||
        doc.getElementById(SUPPLEMENT_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = SUPPLEMENT_ID;
    style.textContent = SUPPLEMENT_CSS;
    doc.head.appendChild(style);
}

export function protoRoot(doc, node) {
    ensureProtoTheme();
    ensureProtoSupplement(doc);
    if (node && node.classList &&
        typeof node.classList.add === "function") {
        node.classList.add("px");
    } else if (node && !/(^|\s)px(\s|$)/.test(node.className || "")) {
        node.className = `px ${node.className || ""}`.trim();
    }
    if (node && node.classList && typeof window !== "undefined") {
        return watchProtoFit(node);
    }
    return () => {};
}

// The prototype's SV() stroke paths (subset the B screens use).
const PTH = Object.freeze({
    back: '<path d="M15 5l-7 7 7 7"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="1"/>' +
        '<path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="1"/>' +
        '<path d="M5 15V5a1 1 0 0 1 1-1h10"/>',
    play: '<path d="M8 5l11 7-11 7z"/>',
    ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/>' +
        '<path d="M12 7.5V12l3 2"/>'
});

/**
 * Step 239 (backlog A10): numeric size/width params for the
 * icon/glyph helpers below are interpolated into markup or
 * style strings. Every current caller passes a literal, so
 * this is hardening only: coerce with Number(), fall back to
 * the helper's existing default when the value is not a
 * finite positive number, and clamp to a sane maximum above
 * every current call site. Literal callers render
 * byte-identically.
 */
function safeIconSize(value, fallback, max) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0
        ? Math.min(n, max) : fallback;
}

/** SV(name, size, width): the prototype's inline stroke icon. */
export function svgIcon(doc, name, size = 16, width = 2) {
    const dim = safeIconSize(size, 16, 128);
    const stroke = safeIconSize(width, 2, 10);
    const span = pel(doc, "span");
    span.setAttribute("aria-hidden", "true");
    span.innerHTML =
        `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" ` +
        `stroke="currentColor" stroke-width="${stroke}" ` +
        `stroke-linecap="round" stroke-linejoin="round" ` +
        `style="width:${dim / 10}em;height:${dim / 10}em;` +
        `flex:none;display:block">${PTH[name] || ""}</svg>`;
    return span;
}

// I('coin') / I('chip') / I('ball8') without the sprite sheet:
// a gold USDT coin, a lime coin-chip and an 8-ball, drawn in
// the same .i box the prototype CSS sizes.
const ICON_SVG = Object.freeze({
    coin: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="10" fill="#F7D250"/>' +
        '<circle cx="12" cy="12" r="7.6" fill="none" ' +
        'stroke="#0B0F05" stroke-width="1.4" opacity=".45"/>' +
        '<path d="M8 8.2h8M12 8.2v7.6" stroke="#0B0F05" ' +
        'stroke-width="2" stroke-linecap="round"/></svg>',
    chip: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="10" fill="#C6FF5A"/>' +
        '<circle cx="12" cy="12" r="10" fill="none" ' +
        'stroke="#0B0F05" stroke-width="2.6" ' +
        'stroke-dasharray="3.4 2.9" opacity=".55"/>' +
        '<circle cx="12" cy="12" r="5.4" fill="none" ' +
        'stroke="#0B0F05" stroke-width="1.4" opacity=".45"/></svg>',
    ball8: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="10" fill="#101410"/>' +
        '<circle cx="12" cy="10.6" r="5" fill="#eef1e8"/>' +
        '<text x="12" y="13.4" text-anchor="middle" ' +
        'font-family="\'Barlow Condensed\',sans-serif" font-style="normal" font-size="7.5" font-weight="800" fill="#0B0F05">8</text>' +
        '</svg>',
    cueball: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="10" fill="#eef1e8"/>' +
        '<circle cx="9" cy="8.6" r="2.6" fill="#fff"/></svg>',
    trophy: '<svg viewBox="0 0 24 24" aria-hidden="true" ' +
        'fill="none" stroke="#F7D250" stroke-width="1.8" ' +
        'stroke-linecap="round"><path d="M7 4h10v5a5 5 0 0 1-10 0z"/>' +
        '<path d="M7 5H4a3 3 0 0 0 3 4M17 5h3a3 3 0 0 1-3 4"/>' +
        '<path d="M12 14v3M8.5 20h7M12 17v3"/></svg>',
    crown: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M4 18h16M4 16L3 7l6 4 3-6 3 6 6-4-1 9z" ' +
        'fill="#F7D250"/></svg>',
    star: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3' +
        ' 1.1-6L3.2 9.4l6.1-.8z" fill="#F7D250"/></svg>',
    crest: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M12 3l7 2.5V12c0 4.6-3 7.4-7 9-4-1.6-7-4.4-7-9' +
        'V5.5z" fill="#F7D250"/><path d="M12 6.2l3.8 1.3v4.4c0 3' +
        '-1.8 4.9-3.8 6-2-1.1-3.8-3-3.8-6V7.5z" fill="#0B0F05" ' +
        'opacity=".28"/></svg>'
});

/** I(name, sizeEm): prototype icon slot, inline-drawn. */
export function protoIcon(doc, name, sizeEm = null) {
    const i = pel(doc, "i", "i");
    // No size (or an unusable one) keeps the CSS default:
    // --s is simply not set, as before for null/undefined/0.
    const size = safeIconSize(sizeEm, null, 16);
    if (size) setVar(i, "--s", `${size}em`);
    i.setAttribute("aria-hidden", "true");
    i.innerHTML = ICON_SVG[name] || ICON_SVG.ball8;
    return i;
}

/** T(text, cls): the prototype tag. */
export function protoTag(doc, text, cls = "") {
    return pel(doc, "span", `tg ${cls}`.trim(), text);
}

/** DEMO tag: only where the server says demo money is on. */
export function demoTag(doc) {
    return protoTag(doc, "Demo");
}

/** SOON: lock + word, as the prototype draws it. */
export function soonTag(doc) {
    const tag = pel(doc, "span", "tg");
    tag.append(svgIcon(doc, "lock", 10, 2.4),
        pel(doc, "span", null, "Soon"));
    return tag;
}

/** B(text, cls, onClick): the prototype cut-corner button. */
export function protoButton(doc, text, cls = "", onClick = null) {
    const b = pel(doc, "button", `b ${cls}`.trim());
    b.type = "button";
    if (typeof text === "string") b.textContent = text;
    else if (text) b.append(text);
    if (onClick) b.addEventListener("click", onClick);
    return b;
}

/** SEC(title, extra): section heading row. */
export function protoSec(doc, title, extra = null) {
    const sec = pel(doc, "div", "sec");
    sec.appendChild(pel(doc, "h3", "h", title));
    if (extra) sec.appendChild(extra);
    return sec;
}

/** ROW(lead, title, sub, right): the prototype list row. */
export function protoRow(doc, lead, title, sub, right, cls = "") {
    const row = pel(doc, "div", `li ${cls}`.trim());
    if (lead) row.appendChild(lead);
    const mid = pel(doc, "span", "f1 c");
    setVar(mid, "--g", ".3em");
    mid.appendChild(pel(doc, "span", "nm", title));
    if (sub) mid.appendChild(pel(doc, "span", "t sm m", sub));
    row.appendChild(mid);
    if (right) row.appendChild(right);
    return row;
}

/** EMP(icon, title, sub, button): the prototype empty state. */
const EMPTY_KIND = Object.freeze({
    mail: "notifications", bell: "notifications",
    friends: "friends", chat: "messages", crest: "club",
    trophy: "matches", crown: "matches", star: "matches",
    coin: "matches", chip: "matches", ball8: "matches",
    cueball: "matches", lock: "matches"
});
export function protoEmpty(doc, icon, title, sub, button = null) {
    const emp = pel(doc, "div", "emp");
    emp.appendChild(emptyArtEl(doc,
        EMPTY_KIND[icon] || "matches", 76) ||
        protoIcon(doc, icon));
    const h = pel(doc, "div", "h", title);
    setVar(h, "--z", "2em");
    emp.appendChild(h);
    const t = pel(doc, "div", "t m", sub);
    t.style.maxWidth = "34em";
    emp.appendChild(t);
    if (button) emp.appendChild(button);
    return emp;
}

/**
 * AV(avatarId, sizeEm, level): prototype avatar frame holding
 * the player's real emblem (or initials).
 */
export function protoAvatar(doc, avatarId, username, sizeEm = 4,
    level = null, fallback = null) {
    const wrap = pel(doc, "span", "avx");
    const frame = pel(doc, "span", "cut avw");
    setVar(frame, "--s",
        `${safeIconSize(sizeEm, 4, 16)}em`);
    const face = pel(doc, "i", "av");
    // Step421B1: avatar ART, not bare initials - the player's
    // real emblem when they picked one; else the caller's
    // design fallback (branding slot for "you", a generic
    // emblem for a seat with no chosen avatar); initials
    // only when no art exists at all. An explicitly chosen
    // "initials" avatar stays initials.
    const slot = fallback && fallback.slot;
    const url = !isAvatar(avatarId) && avatarId !== "initials" &&
        slot ? slotUrl(slot) : null;
    if (url) {
        const img = pel(doc, "img", "p3d-ava-img");
        img.setAttribute?.("src", url);
        img.setAttribute?.("alt", "");
        img.setAttribute?.("loading", "lazy");
        img.setAttribute?.("decoding", "async");
        img.setAttribute?.("data-brand-slot", slot);
        guardBrandImage(img, slot, doc);
        img.style.width = "100%";
        img.style.height = "100%";
        img.style.objectFit = "cover";
        img.style.borderRadius = "50%";
        img.style.display = "block";
        face.textContent = "";
        face.appendChild(img);
        face.classList?.add?.("p3d-ava-art");
    } else if (!isAvatar(avatarId) &&
            avatarId !== "initials" &&
            fallback && fallback.emblem) {
        paintAvatar(face, fallback.emblem,
            initialsFor(username));
    } else {
        paintAvatar(face, avatarId, initialsFor(username));
    }
    frame.appendChild(face);
    wrap.appendChild(frame);
    if (level !== null && level !== undefined) {
        wrap.appendChild(pel(doc, "span", "lv", String(level)));
    }
    return wrap;
}

/** "1,234" grouping, the prototype's fm() for whole numbers. */
export function fmtNum(value) {
    const n = Number(value);
    return Number.isFinite(n)
        ? n.toLocaleString("en-US") : "—";
}

/**
 * The layer('pg') chrome.
 *
 * @param {Document} doc
 * @param {object} options
 * @param {string} options.title - page title (h1)
 * @param {string[]} [options.tabs] - tab labels, prototype order
 * @param {number} [options.activeTab]
 * @param {Function} [options.onTab] - (index)
 * @param {boolean} [options.singlePanel] - one re-rendered
 *   panel shared by every tab (aria-controls points at the
 *   one panel id) instead of one panel per tab
 * @param {Function} [options.onBack]
 * @param {string} [options.backLabel] - back accessible
 *   name (the control is icon-only, Step 353)
 * @param {Function} [options.onWallet] - wallet pill tap
 * @param {Function} [options.onNotifications] - bell tap;
 *   no handler, no bell (never a dead control)
 * @param {boolean} [options.topBar] - false only where
 *   chrome.json draws none (Terms, Install)
 * @returns {{root, body, titleRow, backButton, tabEls, setTab,
 *   setBalances, walletButton}}
 */

/**
 * Step355B: the design top bar (8BALLX + gold balance pill
 * + bell) as a standalone row for hand-built pages that do
 * not use protoPage (Friends/Clubs/Notifications, chat full
 * mode). No dead controls: the pill is a button only with
 * onWallet, the bell exists only with onNotifications, the
 * brand is plain text. Balance text is the server's figure
 * handed in via setBalances; unknown stays "USDT" (never "— USDT", which reads negative).
 */
export function protoTopBar(doc, options = {}) {
    const { onWallet = null, onNotifications = null } = options;
    ensureProtoTheme();
    ensureProtoSupplement(doc);
    const element = pel(doc, "div", "ptop");
    const brand = pel(doc, "span", "pbrand");
    brand.setAttribute("aria-hidden", "true");
    brand.append(pel(doc, "span", null, "8BALL"),
        pel(doc, "span", "pbrand-x", "X"));
    element.append(brand, pel(doc, "span", "f1"));

    const walletButton = pel(doc,
        onWallet ? "button" : "span", "r wm");
    if (onWallet) walletButton.type = "button";
    setVar(walletButton, "--g", "1em");
    if (onWallet) {
        walletButton.setAttribute("aria-label", "Wallet");
    }
    const usdtAmount = pel(doc, "span", "am u");
    // Step396: unknown balance reads "USDT \u00b7 SOON" with
    // no plus - bare "USDT +" looked like an open deposit
    // door while money is OFF (Home says DEPOSIT SOON).
    const usdtText = pel(doc, "span", null, "USDT \u00b7 SOON");
    usdtAmount.append(protoIcon(doc, "coin"), usdtText);
    const coinsAmount = pel(doc, "span", "am");
    const coinsText = pel(doc, "span", null, "\u2014");
    coinsAmount.append(protoIcon(doc, "chip"), coinsText);
    coinsAmount.style.display = "none";
    coinsAmount.setAttribute?.("aria-hidden", "true");
    const plus = pel(doc, "span", "pplus", "+");
    plus.setAttribute("aria-hidden", "true");
    plus.style.display = "none";
    walletButton.append(usdtAmount, coinsAmount, plus);
    if (onWallet) {
        walletButton.addEventListener("click", onWallet);
    }
    element.appendChild(walletButton);

    let bellButton = null;
    if (typeof onNotifications === "function") {
        bellButton = pel(doc, "button", "pbell");
        bellButton.type = "button";
        bellButton.setAttribute("aria-label", "Notifications");
        bellButton.innerHTML =
            '<svg aria-hidden="true" viewBox="0 0 24 24" ' +
            'fill="none" stroke="currentColor" ' +
            'stroke-width="1.8" stroke-linecap="round" ' +
            'stroke-linejoin="round"><path d="M18 8.5a6 6 ' +
            '0 1 0-12 0c0 6.5-2.5 7.5-2.5 7.5h17S18 15 ' +
            '18 8.5"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/>' +
            "</svg>";
        bellButton.addEventListener("click", onNotifications);
        element.appendChild(bellButton);
    }

    // Step425A: pill reads "Demo 42 USDT" until BOTH money
    // rails open (Login/Home contract); default demo.
    // Step506: sandbox test deposits open reads "Sandbox
    // 42 USDT" / "USDT · SANDBOX", never SOON/demo-stale.
    let moneyLive = false;
    let sandboxOpen = false;
    let lastUsdt = null;
    // How much room the words ask for. On a narrow phone a long
    // balance pushed the bell off the screen; phone-fixes.css
    // makes room by this mark.
    const markRoom = () => {
        const signs = usdtText.textContent.length;
        element.setAttribute?.("data-room",
            signs > 16 ? "long" : signs > 12 ? "mid" : "short");
    };
    const paintUsdt = () => {
        if (!lastUsdt) {
            usdtText.textContent = sandboxOpen
                ? "USDT \u00b7 SANDBOX" : "USDT \u00b7 SOON";
            markRoom();
            return;
        }
        const bare = lastUsdt.replace(
            /^(demo|sandbox)\s+/i, "");
        usdtText.textContent = moneyLive
            ? bare
            : sandboxOpen ? `Sandbox ${bare}`
            : /^demo\b/i.test(lastUsdt)
            ? lastUsdt : `Demo ${lastUsdt}`;
        markRoom();
    };
    const bar = {
        element, brand, walletButton, bellButton,
        usdtText, coinsText,
        setMoneyRails(rails) {
            sandboxOpen = Boolean(rails) &&
                rails.sandbox === true &&
                rails.depositsEnabled === true;
            moneyLive = Boolean(rails) &&
                rails.sandbox !== true &&
                rails.depositsEnabled === true &&
                rails.payoutsEnabled === true;
            paintUsdt();
            return moneyLive;
        },
        setBalances({ usdt = null, coins = null } = {}) {
            if (typeof usdt === "string" && usdt) {
                const clean = usdt.replace(/^\u2014\s*/, "");
                const known = clean && clean !== "USDT";
                lastUsdt = known
                    ? (/USDT\s*$/i.test(clean)
                        ? clean : `${clean} USDT`)
                    : null;
                if (known) paintUsdt();
                else {
                    lastUsdt = null;
                    paintUsdt();
                }
                plus.style.display = known ? "" : "none";
            }
            if (typeof coins === "string" && coins) {
                coinsText.textContent = coins;
            } else if (Number.isSafeInteger(coins)) {
                coinsText.textContent = fmtNum(coins);
            }
        }
    };
    followMoneyRails((rails) => bar.setMoneyRails(rails));
    return bar;
}

export function protoPage(doc, options = {}) {
    const {
        title = "",
        tabs = null,
        activeTab = 0,
        onTab = null,
        onBack = null,
        backLabel = "Back",
        onWallet = null,
        onNotifications = null,
        onHome = null,
        topBar = true,
        demo = false,
        singlePanel = false
    } = options;

    const root = pel(doc, "div", "ly pg bgx");
    protoRoot(doc, root);

    const head = pel(doc, "header", "pt");

    // Step 353 batch 1: design top bar row (brand +
    // balance pill + bell) over the back+title row, in
    // portrait too. Brand is plain text, not a button:
    // no home destination is wired into protoPage, and a
    // dead tappable logo would be a lie.
    const topBarParts = protoTopBar(doc,
        { onWallet, onNotifications });
    const topRow = topBarParts.element;
    const brand = topBarParts.brand;

    const titleRow = pel(doc, "div", "ptitle");
    const backButton = pel(doc, "button", "bk cut");
    backButton.type = "button";
    backButton.append(svgIcon(doc, "back"),
        pel(doc, "span", "bk-label", backLabel));
    backButton.setAttribute("aria-label", backLabel);
    if (onBack) backButton.addEventListener("click", onBack);
    else backButton.disabled = true;
    titleRow.appendChild(backButton);

    titleRow.appendChild(pel(doc, "h1", "h", title));
    // Step 223b: no unconditional Demo text. The tag shows
    // only when the caller passes the server's demo rail.
    const demoEl = demoTag(doc);
    if (demo === true) titleRow.appendChild(demoEl);
    // A tag that is there says the same word as the balance.
    followMoneyRails((rails) => {
        if (!demoEl.parentNode) return;
        if (railsLive(rails)) demoEl.parentNode.removeChild(demoEl);
        else {
            demoEl.textContent = sandboxDepositOpen(rails)
                ? "Sandbox" : "Demo";
        }
    });

    // Tabs live in the header on wide screens and in the .pst
    // strip on portrait - the prototype renders both copies.
    // Step 241 (A9): WAI-ARIA tabs - roving tabindex, arrow
    // keys, and ids/aria-controls for the caller's panels
    // (tabPanelId(i); the caller stamps role=tabpanel +
    // aria-labelledby on its pane, or on its one shared
    // panel when singlePanel is set).
    const tabEls = [];
    const tabCopies = []; // Step455F: {buttons, indicator}
    const uid = tabUid("p3d-pg");
    const tabPanelId = (i) => singlePanel
        ? `${uid}-panel` : `${uid}-panel-${i}`;
    let tabCopy = 0;
    const makeTabs = () => {
        if (!tabs || !tabs.length) return null;
        const copy = tabCopy;
        tabCopy += 1;
        const tb = pel(doc, "div", "tb");
        tb.setAttribute("role", "tablist");
        const buttons = [];
        tabs.forEach((label, i) => {
            const b = pel(doc, "button", i === activeTab ? "on" : "");
            const iconName = tabIconName(label);
            if (iconName) {
                const ic = pel(doc, "span", "tb__icon");
                paintGlyphIcon(ic, iconName, 16);
                b.appendChild(ic);
            }
            b.appendChild(pel(doc, "span", "tb__label", label));
            b.type = "button";
            b.id = `${uid}-tab-${copy}-${i}`;
            b.setAttribute("role", "tab");
            b.setAttribute("aria-controls", tabPanelId(i));
            paintTab(b, i === activeTab);
            if (b.dataset) b.dataset.tab = `pg:${i}`;
            if (onTab) {
                b.addEventListener("click", () => onTab(i));
            } else {
                b.disabled = true;
            }
            buttons.push(b);
            tabEls.push(b);
            tb.appendChild(b);
        });
        if (onTab) wireTabKeys(buttons, (i) => onTab(i));
        // Step455F sliding indicator (decorative; aria-
        // selected stays the truth). First placement instant.
        const indicator = pel(doc, "span", "tb__indicator");
        indicator.setAttribute?.("aria-hidden", "true");
        tb.appendChild(indicator);
        const copyState = { buttons, indicator,
            placed: false, index: activeTab };
        tabCopies.push(copyState);
        // Step456C: rotate/resize re-glues each copy's
        // indicator; the copy that was display:none at
        // selection time places when it becomes visible.
        watchIndicator(indicator, () => {
            const button = buttons[copyState.index];
            if (!button ||
                    typeof button.offsetLeft !== "number" ||
                    !button.offsetWidth) {
                return null;
            }
            return { x: button.offsetLeft,
                width: button.offsetWidth };
        });
        return tb;
    };

    const headTabs = makeTabs();
    if (headTabs) titleRow.appendChild(headTabs);

    // Step396: logo navigates Home where the caller wires
    // it (Wallet trap fix); unwired pages keep plain brand.
    if (typeof onHome === "function" && brand) {
        brand.setAttribute("role", "button");
        brand.setAttribute("tabindex", "0");
        brand.setAttribute("aria-label", "Home");
        brand.removeAttribute?.("aria-hidden");
        if (brand.style) brand.style.cursor = "pointer";
        brand.addEventListener("click", onHome);
        brand.addEventListener("keydown", (event) => {
            if (event && (event.key === "Enter" ||
                    event.key === " ")) {
                event.preventDefault?.();
                onHome();
            }
        });
    }
    const walletButton = topBarParts.walletButton;
    const usdtText = topBarParts.usdtText;
    const coinsText = topBarParts.coinsText;
    const bellButton = topBarParts.bellButton;

    if (topBar !== false) head.appendChild(topRow);
    head.appendChild(titleRow);
    root.appendChild(head);

    const stripTabs = makeTabs();
    if (stripTabs) {
        const pst = pel(doc, "div", "pst");
        pst.appendChild(stripTabs);
        root.appendChild(pst);
    }

    const body = pel(doc, "div", "pbd");
    root.appendChild(body);

    return {
        root,
        body,
        head,
        titleRow,
        brand,
        bellButton,
        backButton,
        walletButton,
        usdtText,
        coinsText,
        tabEls,
        tabPanelId,
        demoEl,
        setDemo(on) {
            if (on === true && !demoEl.parentNode) {
                titleRow.appendChild(demoEl);
            } else if (on !== true && demoEl.parentNode) {
                demoEl.parentNode.removeChild(demoEl);
            }
        },
        setTab(index) {
            tabEls.forEach((b, i) => {
                const on = (i % (tabs ? tabs.length : 1)) === index;
                const tokens = String(b.className || "")
                    .split(/\s+/).filter((t) => t && t !== "on");
                if (on) tokens.push("on");
                b.className = tokens.join(" ");
                paintTab(b, on);
            });
            // Step455F: slide each copy's indicator to the
            // newly selected tab (transform only).
            for (const copy of tabCopies) {
                copy.index = index;
                const button = copy.buttons[index];
                if (!button ||
                        typeof button.offsetLeft !== "number" ||
                        !button.offsetWidth) {
                    slideIndicator(copy.indicator, null, false);
                    continue;
                }
                const animate = copy.placed;
                copy.placed = true;
                const place = () => slideIndicator(
                    copy.indicator,
                    { x: button.offsetLeft,
                        width: button.offsetWidth },
                    animate);
                if (typeof requestAnimationFrame ===
                        "function" &&
                        canAnimate(copy.indicator)) {
                    requestAnimationFrame(place);
                } else {
                    place();
                }
            }
        },
        setBalances(balances = {}) {
            topBarParts.setBalances(balances);
        },
        setMoneyRails(rails) {
            const live = topBarParts.setMoneyRails(rails);
            demoEl.textContent = rails &&
                    rails.sandbox === true &&
                    rails.depositsEnabled === true
                ? "Sandbox" : "Demo";
            if (live) {
                if (demoEl.parentNode) {
                    demoEl.parentNode.removeChild(demoEl);
                }
            } else if (!demoEl.parentNode) {
                titleRow.appendChild(demoEl);
            }
            return live;
        }
    };
}

/** Clears a node on real and fake DOM alike. */
export function clearNode(node) {
    if (!node) return;
    if (typeof node.replaceChildren === "function") {
        node.replaceChildren();
    } else {
        node.children = [];
    }
}
