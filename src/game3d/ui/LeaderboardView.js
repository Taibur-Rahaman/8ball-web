import { paintBadge } from "./badges.js";
import { displayUid } from "../../../shared/identity/publicUid.js";
import {
    partnerBadgeLabel
} from "../../../shared/identity/partnerBadge.js";
import RankManager from "../../ranking/RankManager.js";
import { formatUsdt, UNITS_PER_USDT } from "../../shared/money.js";

import { ensureOverlayStyles } from "./overlayPrimitive.js";

import { initialsFor } from "./initials.js";
import {
    setVar, protoPage, protoIcon, protoAvatar, protoEmpty,
    fmtNum
} from "./protoPage.js";
import { wireTabPanel, labelTabPanel } from "./tablist.js";

// ============================================================
// LEADERBOARD VIEW
// ============================================================
//
// The global ladder: a podium for the top three, a compact list
// for everyone else, and the signed-in player pinned to the
// bottom of the screen (2026-12-07 redesign).
//
// ---- THE ORDER IS THE SERVER'S ----
// Rows are rendered in the order they arrive and every position
// number comes from the payload. There is no sort() anywhere in
// this file. A client that reordered the ladder would show a
// different table from the one the server ranks players by, and
// on a competitive ladder that is a correctness bug, not a
// display preference.
//
// The podium does not change that. Its three steps are the first
// three entries of page 1, in the DOM in the order they arrived;
// CSS `order` is what stands #2 to the left of #1 and #3 to the
// right. Every entry is still exactly one .p3d-board__row, podium
// or list, so "one row per entry, in received order" holds for
// the whole ladder.
//
// ---- "YOU" ----
// The pinned bar shows the position the SERVER counted for the
// signed-in player (`me` on the payload, same filter and order as
// the pages). If an older server sends no `me`, the bar appears
// only when the player is on the page being shown, with that
// row's own position. A position is never worked out here.
//
// ---- TABS ----
// Every tab is a server ordering: RATING (the ladder), THIS
// WEEK (the league) and TOP WINNERS (lifetime gross winnings,
// plan §1 2026-12-15). A tab that re-sorted the current page
// client-side would be a lie - it would sort twenty rows out
// of thousands and present it as a global ranking - so there
// is no such tab. (The old WINS / WIN RATE SOON placeholders
// retired when TOP WINNERS landed; three real tabs fit a
// phone, five did not.)
//
// ---- TOTAL WON ----
// Every rating/winnings row, the podium and the pinned "you"
// bar show TOTAL WON: gross lifetime payout, rounded to whole
// USDT by the server, labelled "Total won" and never "profit"
// (it includes the player's own returned stakes). Names
// arrive already starred for strangers ("Rah***s42"); this
// view never stars or un-stars anything itself.
//
// ---- STYLE ORDER ----
// The shared overlay primitive (.p3d-scrim / .p3d-panel) is
// injected before this sheet, so on any property both declare
// this sheet wins the tie without !important. The arena theme
// sheet, kept last in <head>, makes the screen an opaque page
// (no table behind it) and full-bleed on phones.

const STYLE_ID = "pool3d-leaderboard-style";

const CSS = `
/* Step 291 (2026-12-22): dead head/tabs/podium/headrow rules removed (step--1/2/3 kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-board {
    --p3d-gold: #e9c877;
    --lb-lime: var(--arena-lime, #C6FF5A);
    --lb-gold: var(--arena-gold, #F7D250);
    --lb-silver: #cfd6dd;
    --lb-bronze: #d58f58;
    --lb-text: var(--arena-text, #EDEFE8);
    --lb-dim: rgba(237, 239, 232, 0.52);
    --lb-line: rgba(237, 239, 232, 0.08);
    --lb-display: var(--arena-font-display, system-ui, sans-serif);
    --lb-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
    transition: opacity 280ms ease;
}
.p3d-board__card {
    min-width: clamp(240px, 26vw, 380px);
    width: min(720px, 96vw);
    max-width: calc(100vw - 24px);
    max-height: 92vh;
    overflow-y: auto;
    overflow-x: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 24px);
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
    color: var(--lb-text);
}

/* ---- head ---- */

/* ---- tabs: one segmented control ---- */

.p3d-board__tab {
    flex: 1 1 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 40px;
    padding: 0 8px;
    border-radius: 10px;
    font: 800 12px/1 var(--lb-body);
    letter-spacing: 0.12em;
    color: var(--lb-dim);
    white-space: nowrap;
}
.p3d-board__tab--on {
    background: linear-gradient(180deg, #d9ff83, #9be22d);
    color: #0b1205;
    box-shadow: 0 6px 18px rgba(155, 226, 45, 0.25);
}

.p3d-board__tab--current { cursor: default; }

/* ---- avatars: initials in a ring ---- */
.p3d-board__ava {
    flex: none;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font: 800 13px/1 var(--lb-display);
    letter-spacing: 0.02em;
    color: #fff;
    background: radial-gradient(circle at 35% 30%, #2b3227, #0b0e0a 72%);
    border: 2px solid rgba(237, 239, 232, 0.25);
}

/* ---- podium ---- */

.p3d-board__step {
    flex: 1 1 0;
    min-width: 0;
    max-width: 200px;
    display: flex;
    flex-direction: column;
    align-items: center;
}
.p3d-board__step--1 { order: 2; }
.p3d-board__step--2 { order: 1; }
.p3d-board__step--3 { order: 3; }
.p3d-board__crown {
    width: 28px;
    height: 17px;
    margin-bottom: 6px;
    background: var(--lb-gold);
    clip-path: polygon(0 100%, 0 22%, 26% 58%, 50% 0, 74% 58%, 100% 22%, 100% 100%);
    filter: drop-shadow(0 0 8px rgba(247, 210, 80, 0.7));
}
.p3d-board__step .p3d-board__ava {
    width: 62px;
    height: 62px;
    font-size: 21px;
    border-width: 3px;
}
.p3d-board__step--1 .p3d-board__ava {
    width: 80px;
    height: 80px;
    font-size: 26px;
    box-shadow: 0 0 0 5px rgba(247, 210, 80, 0.1),
        0 0 28px rgba(247, 210, 80, 0.45);
}
.p3d-board__step-name {
    max-width: 100%;
    margin-top: 9px;
    font: 800 14px/1.1 var(--lb-display);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: #fff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-board__step-sub {
    margin-top: 4px;
    font: 700 10px/1 var(--lb-body);
    letter-spacing: 0.12em;
    color: var(--lb-dim);
    white-space: nowrap;
}
.p3d-board__block {
    width: 100%;
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    border-radius: 12px 12px 4px 4px;
    border: 1px solid rgba(207, 214, 221, 0.22);
    background: linear-gradient(180deg, rgba(207, 214, 221, 0.16), rgba(207, 214, 221, 0.02));
}
.p3d-board__step--1 .p3d-board__block {
    height: 108px;
    border-color: rgba(247, 210, 80, 0.5);
    background: linear-gradient(180deg, rgba(247, 210, 80, 0.3), rgba(247, 210, 80, 0.03));
    box-shadow: 0 -6px 30px rgba(247, 210, 80, 0.12);
}
.p3d-board__step--2 .p3d-board__block { height: 80px; }
.p3d-board__step--3 .p3d-board__block {
    height: 66px;
    border-color: rgba(213, 143, 88, 0.4);
    background: linear-gradient(180deg, rgba(213, 143, 88, 0.24), rgba(213, 143, 88, 0.02));
}
.p3d-board__place {
    font: italic 800 30px/1 var(--lb-display);
    color: var(--lb-silver);
}
.p3d-board__step--1 .p3d-board__place {
    font-size: 38px;
    color: var(--lb-gold);
}
.p3d-board__step--3 .p3d-board__place { color: var(--lb-bronze); }
.p3d-board__pts {
    margin-top: 5px;
    font: 700 11px/1 var(--lb-body);
    letter-spacing: 0.06em;
    color: rgba(237, 239, 232, 0.75);
}
.p3d-board__step.p3d-board__row--me .p3d-board__ava {
    border-color: var(--lb-lime);
    box-shadow: 0 0 0 4px rgba(198, 255, 90, 0.14),
        0 0 24px rgba(198, 255, 90, 0.4);
}
.p3d-board__step.p3d-board__row--me .p3d-board__step-name {
    color: var(--lb-lime);
}

/* ---- list ---- */
.p3d-board__list .p3d-board__row,
.p3d-board__you {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) 58px 104px 74px;
    align-items: center;
    gap: 10px;
}
/* THIS WEEK carries no winnings figure, so its rows keep the
   four-column shape instead of a column of dashes. */
.p3d-board__body--week .p3d-board__list .p3d-board__row,
.p3d-board__youslot--week .p3d-board__you {
    grid-template-columns: 44px minmax(0, 1fr) 66px 74px;
}

.p3d-board__list .p3d-board__row {
    min-height: 58px;
    padding: 8px 14px;
    margin-bottom: 6px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.025);
    border: 1px solid var(--lb-line);
}
.p3d-board__list .p3d-board__row--me {
    border-color: rgba(198, 255, 90, 0.55);
    background: rgba(198, 255, 90, 0.07);
    box-shadow: 0 0 22px rgba(198, 255, 90, 0.1);
}
.p3d-board__pos {
    font: italic 800 17px/1 var(--lb-display);
    color: var(--lb-dim);
}
.p3d-board__who {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
}
.p3d-board__names { min-width: 0; }

.p3d-board__featured-badge { width: 20px; height: 20px; flex: 0 0 auto; }
.p3d-board__partner-badge {
    flex: 0 0 auto;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(255, 176, 66, 0.65);
    color: #ffb042;
    font: 800 9px/1.4 var(--lb-body);
    letter-spacing: 0.08em;
    text-transform: uppercase;
}
.p3d-board__player {
    font: 700 14px/1.2 var(--lb-body);
    color: #fff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-board__sub {
    margin-top: 3px;
    font: 700 10px/1 var(--lb-body);
    letter-spacing: 0.08em;
    color: var(--lb-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-board__tier { font-weight: 800; }
.p3d-board__wl {
    text-align: right;
    font: 700 13px/1 var(--lb-body);
    color: rgba(237, 239, 232, 0.72);
    white-space: nowrap;
}
.p3d-board__rating {
    text-align: right;
    font: 800 17px/1 var(--lb-display);
    color: #fff;
    white-space: nowrap;
}
.p3d-board__won {
    text-align: right;
    font: 700 13px/1 var(--lb-body);
    color: var(--lb-gold);
    white-space: nowrap;
}
.p3d-board__step-won {
    margin-top: 3px;
    font: 700 10px/1 var(--lb-body);
    letter-spacing: 0.06em;
    color: var(--lb-gold);
    white-space: nowrap;
}

/* ---- you, pinned ----
 * The SLOT sticks, not the bar: a sticky box cannot leave its
 * parent, and the slot is a direct child of the scrolling card.
 * It also carries the card's bottom room (the arena theme gives
 * the card none), because a sticky box stops at the scroller's
 * padding and rows would show through underneath it. */
.p3d-board__youslot {
    position: sticky;
    bottom: 0;
    z-index: 2;
    padding-bottom: calc(14px + env(safe-area-inset-bottom, 0px));
    background: var(--arena-bg, #050605);
}
.p3d-board__you {
    min-height: 62px;
    margin-top: 12px;
    padding: 10px 14px;
    border-radius: 14px;
    border: 1px solid rgba(198, 255, 90, 0.6);
    background: linear-gradient(180deg, rgba(22, 30, 13, 0.97), rgba(9, 12, 7, 0.98));
    box-shadow: 0 -12px 30px rgba(0, 0, 0, 0.6),
        0 0 24px rgba(198, 255, 90, 0.16);
}
.p3d-board__you .p3d-board__pos { color: var(--lb-lime); }
.p3d-board__you .p3d-board__ava { border-color: var(--lb-lime); }

/* ---- loading / pager ---- */
.p3d-board__skel {
    height: 58px;
    margin-bottom: 6px;
    border-radius: 12px;
    background: linear-gradient(90deg, rgba(255,255,255,0.02), rgba(255,255,255,0.06), rgba(255,255,255,0.02));
    background-size: 200% 100%;
    animation: p3d-board-shimmer 1.2s linear infinite;
}
@keyframes p3d-board-shimmer {
    from { background-position: 100% 0; }
    to { background-position: -100% 0; }
}
.p3d-board__pager {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 12px;
}
.p3d-board__page {
    font: 700 11px/1 var(--lb-body);
    letter-spacing: 0.18em;
    color: var(--lb-dim);
}

/* ---- phones ---- */
@media (max-width: 900px) {
    .p3d-board__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(12px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-board__card { max-height: 100dvh; }
    }
    
    .p3d-board__list .p3d-board__row,
    .p3d-board__you {
        grid-template-columns: 34px minmax(0, 1fr) 40px 78px 50px;
        gap: 8px;
    }
    .p3d-board__body--week .p3d-board__list .p3d-board__row,
    .p3d-board__youslot--week .p3d-board__you {
        grid-template-columns: 34px minmax(0, 1fr) 46px 56px;
    }
    .p3d-board__won { font-size: 11px; }
    .p3d-board__tab { font-size: 11px; letter-spacing: 0.06em; }
    
    .p3d-board__list .p3d-board__row,
    .p3d-board__you { padding: 8px 10px; }
    .p3d-board__ava { width: 32px; height: 32px; font-size: 12px; }
    .p3d-board__step .p3d-board__ava { width: 54px; height: 54px; font-size: 18px; }
    .p3d-board__step--1 .p3d-board__ava { width: 68px; height: 68px; font-size: 22px; }
    .p3d-board__step--1 .p3d-board__block { height: 96px; }
    .p3d-board__step--2 .p3d-board__block { height: 72px; }
    .p3d-board__step--3 .p3d-board__block { height: 60px; }
    .p3d-board__rating { font-size: 15px; }
    .p3d-board .p3d-btn {
        min-height: 44px;
        padding-left: 14px;
        padding-right: 14px;
    }
}
@media (prefers-reduced-motion: reduce) {
    .p3d-board__skel { animation: none; }
}

/* Step328 BatchE: Ranks wide density - capped width,
   week rail left + compact list right at landscape/wide
   (FinalRanksL), rows ~52px so ~6 fit the L fold. */
/* Step 353 batch 1: full shell width (was 1060 cap +
   arena 720 cap cropping rows). */
.px .p3d-board__card { width:100%; max-width:none;
  margin:0 auto; }
.px .p3d-board__list .p3d-board__row { min-height:52px;
  padding:6px 12px; margin-bottom:6px; border-radius:14px;
  background:linear-gradient(180deg,#161f16,#0d120d);
  border:1px solid #283528; }
.px .p3d-board__you { min-height:54px; padding:7px 12px;
  border-radius:14px; margin-top:8px; }
.px .p3d-board__who { justify-content:flex-start;
  text-align:left; align-items:flex-start; }
.px .p3d-board__names, .px .p3d-board__player,
.px .p3d-board__sub { text-align:left;
  justify-content:flex-start; }
.px .p3d-board__list .p3d-board__row,
.px .p3d-board__you { overflow:visible; }
.px .p3d-board__whowrap { align-items:center; }
.px .p3d-board__ava { width:38px; height:38px; }
.px .p3d-board__body > .cut { border-radius:16px;
  background:linear-gradient(180deg,#161f16,#0d120d); }
@media (min-width:1000px) {
  .px .p3d-board__body { display:grid; align-items:start;
    grid-template-columns:minmax(300px,380px) minmax(0,1fr);
    column-gap:18px; row-gap:10px; }
  .px .p3d-board__body > .emp,
  .px .p3d-board__pager { grid-column:1 / -1; }
  .px .p3d-board__list { min-width:0; }
}


/* Step 340 Ranks (FinalRanksP/L): root page - no back row
   (chrome.json back:false, tabBar:true); segmented tabs with
   sky selected pill (#8ccbff), week note card, ONE grouped
   list card (49px rows, dividers, 30px round discs, gold
   1-3, lime points), pinned You clear of the 70/50px dock.
   Third tab stays Total won (real server order; design
   Friends has no endpoint - escalated, not faked). */
.px.p3d-board .pt .bk{display:none}
.px.p3d-board .tb{display:flex;gap:5px;padding:5px;
  background:#10160f;border:1px solid rgba(237,239,232,.1);
  border-radius:14px;overflow:visible}
.px.p3d-board .tb button{flex:1 1 0;min-height:44px;
  border-radius:10px;border-bottom:0;color:#a9b2a2;
  font:700 14px/1 var(--fb);text-transform:none;
  letter-spacing:0}
.px.p3d-board .tb button.on{background:#8ccbff;color:#06131c}
.px.p3d-board .p3d-board__body{gap:12px}
.px.p3d-board .p3d-board__league{border-radius:16px;
  clip-path:none;background:linear-gradient(180deg,#161f16,#0d120d);
  border:1px solid #283528;padding:14px 16px}
.px.p3d-board .p3d-board__list{border-radius:16px;
  background:linear-gradient(180deg,#141c13,#0d120d);
  border:1px solid #283528;overflow:hidden}
.px.p3d-board .p3d-board__list .p3d-board__row{
  min-height:49px;margin:0;padding:7px 14px;border:0;
  border-radius:0;background:transparent;
  border-bottom:1px solid rgba(237,239,232,.07)}
.px.p3d-board .p3d-board__list .p3d-board__row:last-child{
  border-bottom:0}
.px.p3d-board .p3d-board__ava{width:30px;height:30px;
  border-radius:50%;clip-path:none;font-size:12px}
.px.p3d-board .p3d-board__pos{font-size:15px;text-align:left}
.px.p3d-board .p3d-board__rating{color:#c6ff5a;font-size:15px}
.px.p3d-board .p3d-board__body--week .p3d-board__sub,
.px.p3d-board .p3d-board__body--week .p3d-board__wl,
.px.p3d-board .p3d-board__youslot--week .p3d-board__sub,
.px.p3d-board .p3d-board__youslot--week .p3d-board__wl{
  display:none}
.px.p3d-board .p3d-board__youslot{padding:8px 0
  calc(82px + env(safe-area-inset-bottom,0px))}
.px.p3d-board .p3d-board__you{min-height:52px;margin:0;
  border-radius:16px}
.px.p3d-board .p3d-board__row{animation:s340rise .35s ease both}
.px.p3d-board .b:active,.px.p3d-board .tb button:active{
  transform:scale(.97)}
@keyframes s340rise{from{opacity:0;transform:translateY(6px)}
  to{opacity:1;transform:none}}
@media (min-width:700px) and (max-height:560px){
  .px.p3d-board .p3d-board__youslot{padding-bottom:
    calc(60px + env(safe-area-inset-bottom,0px))}
  .px.p3d-board .p3d-board__body{
    grid-template-columns:minmax(300px,410px) minmax(0,1fr)}
}
@media (prefers-reduced-motion:reduce){
  .px.p3d-board *{animation:none;transition:none}}

/* Step353 batch3 (FinalRanksP/L): level badge removed from
   rows (it overlapped disc+name, clipping "Shuvo_7" to
   "huvo_7" P+L); single-letter 30px disc; week grid is
   THREE columns (hidden W/L cell was stealing the points
   column, points right edge 295 vs design 361); row pitch
   49; name 14.5px / labels 10-11px at every orientation. */
.px.p3d-board .p3d-board__ava{width:30px;height:30px;flex:none;overflow:visible}
.px.p3d-board .p3d-board__ava .avw{width:30px;height:30px}
.px.p3d-board .p3d-board__ava .lv{display:none}
.px.p3d-board .p3d-board__body--week .p3d-board__list .p3d-board__row,
.px.p3d-board .p3d-board__youslot--week .p3d-board__you{
  grid-template-columns:30px minmax(0,1fr) 54px;gap:10px}
.px.p3d-board .p3d-board__list .p3d-board__row{min-height:49px;padding:6px 14px}
.px.p3d-board .p3d-board__player{font-size:14.5px}
.px.p3d-board .p3d-board__week-rating{font-size:12.5px}
.px.p3d-board .p3d-board__sub{font-size:10.5px;letter-spacing:.06em}
.px.p3d-board .p3d-board__rating{text-align:right;font-size:15px}
.px.p3d-board .p3d-board__league{padding:12px 16px}
.px.p3d-board .p3d-board__league .lb{font-size:10.5px}

/* Step355A playflow round2 (FinalRanksP/L): tabs at
   design y134, week card design height (title 14.5px,
   one note block), rows exactly 49px pitch, pinned You
   sticky clear of the list + dock. Total won tab kept
   (no Friends endpoint). */
.px.p3d-board .ptitle{padding-bottom:2px;min-height:60px}
.px.p3d-board .pbd{gap:10px;padding-top:4px}
.px.p3d-board .p3d-board__league{padding:12px 16px;gap:4px}
.px.p3d-board .p3d-board__league .h.go{font-size:14.5px;
 text-transform:none;font-family:var(--fb);font-weight:700;
 color:var(--tx)}
.px.p3d-board .p3d-board__league .t{font-size:12.5px;line-height:1.3}
.px.p3d-board .p3d-board__list .p3d-board__row{height:49px;
 min-height:49px;box-sizing:border-box;padding:6px 14px}
.px.p3d-board .p3d-board__youslot{position:sticky;bottom:0;
 padding:8px 0 calc(82px + env(safe-area-inset-bottom,0px));
 background:linear-gradient(180deg,transparent,#070a07 30%)}
.px.p3d-board .p3d-board__you{height:52px;box-sizing:border-box}
/* Step355A round2b */
.px.p3d-board .pbd{gap:8px}
.px.p3d-board .p3d-board__league{padding:10px 16px}
.px.p3d-board .p3d-board__league-line{margin-top:2px}

@media (orientation:landscape) and (max-height:560px){
 .px.p3d-board .ptitle{min-height:40px;padding-bottom:0}
 .px.p3d-board .p3d-board__body{display:grid;
  grid-template-columns:minmax(300px,410px) minmax(0,1fr);
  column-gap:14px;align-items:start}
 .px.p3d-board .p3d-board__youslot{padding-bottom:
  calc(58px + env(safe-area-inset-bottom,0px))}
}

/* Step357 pixel round3 (FinalRanksP/L): blue active tab,
   upright title, plain rank numbers, filled discs,
   pinned You not duplicated in list. */
.px.p3d-board .ptitle .h{font-style:normal}
.px.p3d-board .pbd .sg button.on,.px.p3d-board .sg button.on{background:#9fd8f2;color:#0b0f05;border-color:#9fd8f2}
.px.p3d-board .p3d-board__pos{color:#f7d250;font-size:16px}
.px.p3d-board .p3d-board__ava .px-av{background:radial-gradient(circle at 35% 30%,#d9c8f2,#b79ae0 72%);color:#0b0f05}


/* Step358 pixel round4 (FinalRanksP/L): back really
   hidden (tab page, .ptitle not .pt), blue active tab
   really paints (.tb not .sg), row pitch 49 (list gap
   was adding 4), discs 30, points to right edge, pinned
   You below list clear of last row (was overlapping it),
   L tabs under title in left column. Total won kept. */
.px.p3d-board .pt button.bk.cut{display:none}
.px.p3d-board .pst{--li:#8ccbff}
.px.p3d-board .pst .sg button.on{--k:#8ccbff;--f:#8ccbff;background:#8ccbff;color:#06131c;border-color:#8ccbff}
.px.p3d-board .ptitle{padding-left:16px}
.px.p3d-board .ptitle .tb button.on.p3d-board__tab--current{background:#8ccbff;color:#06131c;border-color:#8ccbff}
.px.p3d-board .p3d-board__list{gap:0}
.px.p3d-board .p3d-board__ava,.px.p3d-board .p3d-board__ava .avw{width:30px;height:30px}
.px.p3d-board .p3d-board__rating{text-align:right}
.px.p3d-board .p3d-board__youslot{margin-top:10px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-board .ptitle{flex-wrap:wrap;padding-left:14px}
 .px.p3d-board .ptitle .tb{order:3;flex-basis:min(410px,100%);margin:6px 0 0}
 .px.p3d-board .p3d-board__list .p3d-board__row{height:49px;min-height:49px}
 .px.p3d-board .p3d-board__youslot{margin-left:calc(min(410px,48%) + 14px)}
}


@media (orientation:landscape) and (max-height:560px){
 .px.p3d-board .p3d-board__list .p3d-board__row{height:44px;min-height:44px}
 .px.p3d-board .p3d-board__youslot{position:static}
}

/* Step359 round5: L last row clipped by bottom nav. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-board .pbd{padding-bottom:96px}
}

/* Step385A play-flow (FinalRanks vs tokens): row name
   ink (was pure white), points Barlow 14/700 lime
   (was condensed 15/800), week title ls normal,
   active tab sky r10 h44. Total-won tab kept. */
.px.p3d-board .p3d-board__player{color:#EEF1E8}
.px.p3d-board .p3d-board__rating{font:700 14px Barlow,sans-serif;letter-spacing:normal;color:#C6FF5A}
.px.p3d-board .h.go{letter-spacing:normal}

/* Step420D issue14: Friends tab (real server order),
   YOUR POSITION pinned bar clear of pager + dock. */
.px.p3d-board .p3d-board__body--friends .p3d-board__list .p3d-board__row,
.px.p3d-board .p3d-board__youslot--friends .p3d-board__you{grid-template-columns:30px minmax(0,1fr) 54px;gap:10px}
.px.p3d-board .p3d-board__body--friends .p3d-board__sub,
.px.p3d-board .p3d-board__body--friends .p3d-board__wl,
.px.p3d-board .p3d-board__youslot--friends .p3d-board__sub,
.px.p3d-board .p3d-board__youslot--friends .p3d-board__wl{display:none}
.px.p3d-board .p3d-board__youslot{position:sticky;bottom:0;z-index:5;margin-top:10px;padding:8px 0 calc(84px + env(safe-area-inset-bottom,0px));background:linear-gradient(180deg,transparent,#070a07 28%)}
.px.p3d-board .p3d-board__you{display:grid;align-items:center;min-height:58px;height:auto;border:1.5px solid rgba(198,255,90,.75);box-shadow:0 10px 28px rgba(0,0,0,.55),0 0 0 1px rgba(198,255,90,.15)}
.px.p3d-board .p3d-board__you .p3d-board__rating{justify-self:end}
.px.p3d-board .p3d-board__youlabel{font:800 10px/1 Barlow,sans-serif;letter-spacing:.14em;color:#c6ff5a;margin:0 2px 6px;padding:4px 2px;background:#070a07}
@media (orientation:landscape) and (max-height:560px){.px.p3d-board .p3d-board__youslot{padding-bottom:calc(58px + env(safe-area-inset-bottom,0px))}.px.p3d-board .p3d-board__you{min-height:50px}}

/* Step424A: own-position bar is a page footer OUTSIDE
   the scrolling list (was sticky inside it with 84px
   dock padding on an already dock-inset page, so it
   floated over rows/pager). Rows scroll above it; it
   never overlaps, All-time and This-week alike. */
.px.p3d-board .p3d-board__youslot{position:static;flex:none;
 margin:0;padding:8px 16px calc(12px + env(safe-area-inset-bottom,0px));
 background:#070a07;border-top:1px solid rgba(198,255,90,.18)}
.px.p3d-board .p3d-board__youslot:empty{display:none}
.px.p3d-board .pbd{padding-bottom:16px}
/* Step425D: landscape tabs wrapped under RANKS, leaving
   only 3 rows vs design FinalRanksL (tabs inline, 5
   rows). Keep title+tabs one row, compact league card. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-board .ptitle{flex-wrap:nowrap}
 .px.p3d-board .ptitle .tb{order:0;flex-basis:auto;margin:0}
 .px.p3d-board .p3d-board__league{padding:10px 14px}
 .px.p3d-board .pbd{padding-top:8px}
}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-board .p3d-board__youslot{margin-left:0;
  padding:6px 14px calc(10px + env(safe-area-inset-bottom,0px))}
 .px.p3d-board .pbd{padding-bottom:12px}}

/* Step426D cycle3 (FinalRanksP/L): week-card title
   upright (design), rows design pitch in portrait,
   own-position label quieter than the bar itself. */
.px.p3d-board .p3d-board__league .h{font-style:normal}
@media (orientation:portrait){.px.p3d-board .p3d-board__list .p3d-board__row{min-height:50px}}
/* Step431C FinalRanksP/L: tabs sentence case as design (labels already are) */
#app .px.p3d-board .tb button,#app .px.p3d-board .sg button{text-transform:none;letter-spacing:.01em}
.px.p3d-board .p3d-board__youlabel{color:#a9b2a2}
/* Step432C cycle6 (FinalRanksL): YOUR POSITION footer
   compact in landscape (label inline left of the bar)
   so more list rows show above it (was 3). */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-board .p3d-board__youslot{display:flex;align-items:center;gap:12px;padding-top:4px;padding-bottom:6px}
 .px.p3d-board .p3d-board__youlabel{margin:0;padding:0;flex:none}
 .px.p3d-board .p3d-board__you{flex:1 1 auto;min-height:44px}
 .px.p3d-board .p3d-board__league{padding:8px 14px}
}
/* Step433C cycle7 (FinalRanksL): row pitch compact
   in landscape toward design 5 rows (was 4). */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-board .pbd{gap:6px}
 .px.p3d-board .p3d-board__list .p3d-board__row{height:44px;min-height:44px;padding:4px 14px}
 .px.p3d-board .p3d-board__league{padding:7px 14px}
 .px.p3d-board .p3d-board__you{min-height:40px}
 .px.p3d-board .ptitle{min-height:34px}
 .px.p3d-board .p3d-board__list .p3d-board__row{height:42px;min-height:42px}
}

/* Step442C cycle13 (FinalRanksL): 4 rows vs design 5.
   Compact L row/tab/footer pitch so the 5th row shows
   whole above YOUR POSITION (footer kept pinned). */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-board .pbd{gap:4px;padding-top:4px}
 .px.p3d-board .ptitle{min-height:30px}
 .px.p3d-board .tb button{min-height:36px}
 .px.p3d-board .p3d-board__list .p3d-board__row{
  height:38px;min-height:38px;padding:3px 14px}
 .px.p3d-board .p3d-board__you{min-height:36px}
 .px.p3d-board .p3d-board__youslot{padding-top:4px;
  padding-bottom:4px}
}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-board .p3d-board__list .p3d-board__row{
  height:36px;min-height:36px}
 .px.p3d-board .tb button{min-height:34px}
 .px.p3d-board .p3d-board__you{min-height:34px}
 .px.p3d-board .pbd{gap:2px}
}
/* Step458C native depth: rank rows + pinned You lift
   (inset highlight + drop shadow), avatar discs
   ringed, press spring where rows are tappable. */
.px.p3d-board .p3d-board__row,
.px.p3d-board .p3d-board__you{
 box-shadow:inset 0 1px 0 rgba(255,255,255,.06),
  0 8px 20px rgba(0,0,0,.42)}
.px.p3d-board .p3d-board__ava{
 box-shadow:0 0 0 2px rgba(198,255,90,.4),
  0 5px 14px rgba(0,0,0,.5)}
.px.p3d-board button.p3d-board__row{
 transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.px.p3d-board button.p3d-board__row:active{
 transform:scale(.985);transition-duration:.06s}
@media (prefers-reduced-motion:reduce){
 .px.p3d-board button.p3d-board__row{
  transition:none}}
`;

function ensureStyle(doc) {

    // The primitive first, so this sheet wins every tie with it
    // (both are one class) without !important.
    ensureOverlayStyles(doc);

    if (doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

/**
 * Every tab is a real server ordering. A tab with no endpoint
 * behind it would be a client-side re-sort of one page dressed
 * as a global ranking, so none is offered.
 */
export const TABS = Object.freeze([
    // Wave 24-B: weekly league first (Sir's direction) - the
    // league is the competition, the ladder is the archive.
    // THE LEAGUE (2026-12-08): this week's table, by rating gained
    // since Monday 00:00 UTC. Real - the server reads it from the
    // week's settled matches (LeagueService).
    Object.freeze({ id: "week", label: "This week", enabled: true }),
    Object.freeze({ id: "rating", label: "All time", enabled: true }),
    // Step420D issue14: design third tab is Friends - viewer
    // + accepted friends by rating, ordered by the server
    // (sort=friends). Total-won ordering stays server-side.
    Object.freeze({ id: "friends", label: "Friends", enabled: true })
]);

/**
 * "12,345 USDT": a row's Total won, whole USDT only. The
 * server already rounds; rounding again here is defence so an
 * older payload can never print a fractional lifetime total.
 * Gross winnings - never labelled profit. Pure.
 */
export function formatTotalWon(units) {

    if (units === null || units === undefined || units === "") {
        return "—";
    }

    const n = Number(units);

    if (!Number.isFinite(n) || n < 0) {
        return "—";
    }

    return formatUsdt(
        Math.round(n / UNITS_PER_USDT) * UNITS_PER_USDT,
        { group: true });

}

/** Podium ring colours, by place. */
const PODIUM_TONES = Object.freeze(["#F7D250", "#cfd6dd", "#d58f58"]);

// initialsFor lives in initials.js, shared with the friends
// screens; re-exported here for anything that imported it from
// this file.
export { initialsFor };

/** "+48", "-16", "0": a week's rating change. */
export const signedPoints = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return "0";
    return n > 0 ? `+${n}` : String(n);
};

/** "4d 6h", "5h", "under an hour": until a moment, from now. Pure. */
export function timeLeft(endMs, nowMs) {
    const ms = endMs - nowMs;
    if (!Number.isFinite(ms) || ms <= 0) return "ended";
    const hours = Math.floor(ms / 3_600_000);
    if (hours < 1) return "under an hour";
    const days = Math.floor(hours / 24);
    return days > 0 ? `${days}d ${hours % 24}h` : `${hours}h`;
}

/** A league row in the shape the list's cells read. Pure. */
export function leagueEntry(e) {

    if (!e || typeof e !== "object") {
        return null;
    }

    const played = Number(e.played) || 0;
    const wins = Number(e.wins) || 0;

    return {
        id: e.id,
        position: Number.isInteger(e.position) ? e.position : null,
        username: typeof e.username === "string" ? e.username : null,
        // Step454C: keep the UID the server sent - the
        // player card a row tap opens adds by UID (the
        // league name may be masked).
        publicUid: displayUid(e.publicUid, e.id),
        avatar: typeof e.avatar === "string" ? e.avatar : null,
        level: e.level,
        rating: e.rating,
        wins,
        losses: Math.max(0, played - wins),
        winRate: played > 0 ? Math.round((wins / played) * 100) : 0,
        points: Number(e.points) || 0,
        played
    };

}

/** One row per player id, first occurrence wins, order kept.
 * Duplicate masked names are NOT duplicates: starring is lossy
 * (player_1234 and player_9234 both read "pla***234"), so only
 * the id decides. Rows without an id are kept as sent. Pure. */
export function dedupeEntries(entries) {
    const seen = new Set();
    return (Array.isArray(entries) ? entries : []).filter((e) => {
        if (!e || e.id === undefined || e.id === null) {
            return Boolean(e);
        }
        if (seen.has(e.id)) {
            return false;
        }
        seen.add(e.id);
        return true;
    });
}

const formatNumber = (value) => {

    const n = Number(value);

    return Number.isFinite(n) ? n.toLocaleString("en-US") : "—";

};

/** The tier from the server's own rank object, else the shared ladder. */
const tierOf = (entry) => (entry.rank && entry.rank.rank)
    ? entry.rank.rank
    : RankManager.rankFor(entry.rating);

export default class LeaderboardView {

    /**
     * @param {object} options
     * @param {object} options.profileClient - getLeaderboard()
     * @param {object} [options.authClient] - to highlight "you"
     * @param {Function} [options.onBack]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            profileClient = null,
            leagueClient = null,
            authClient = null,
            onBack = null,
            onNavigate = null,
            onPlayer = null,
            now = () => Date.now(),
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.profileClient = profileClient;

        // THE LEAGUE: { getLeague() }. Without it the THIS WEEK tab
        // says it cannot load, like any failed request.
        this.leagueClient = leagueClient;
        this.now = now;

        /** "rating", "week" (the league) or "winnings". */
        this.mode = "week"; // Step420D: This week default
        this.league = null;

        this.authClient = authClient;
        this.onBack = onBack;
        this.onNavigate = onNavigate;
        this.onPlayer = onPlayer;
        this.doc = doc;

        this.entries = [];
        this.me = null;
        this.page = 1;
        this.pageSize = 20;
        this.hasMore = false;

        this.state = "idle";

        this._pending = null;

        this.element = null;
        this.youEl = null;

        if (this.doc) {
            this._build();
        }

    }

    _el(tag, className, text) {

        const node = this.doc.createElement(tag);

        if (className) {
            node.className = className;
        }

        if (text !== undefined) {
            node.textContent = text;
        }

        return node;

    }

    _build() {

        ensureStyle(this.doc);

        const el = (t, c, x) => this._el(t, c, x);

        // Wave 26 B9 page chrome with prototype tabs.
        const active = Math.max(0,
            TABS.findIndex((t) => t.id === this.mode));
        this._page = protoPage(this.doc, {
            title: "Ranks",
            tabs: TABS.map((t) => t.label),
            activeTab: active,
            singlePanel: true,
            onTab: (i) => this.setMode(TABS[i].id),
            onBack: () => {
                if (typeof this.onBack === "function") {
                    this.onBack();
                }
            },
            onWallet: typeof this.onNavigate === "function"
                ? () => this.onNavigate("wallet") : null,
            onNotifications:
                typeof this.onNavigate === "function"
                    ? () => this.onNavigate("notifications")
                    : null
        });
        this.element = this._page.root;
        this.element.className += " p3d-board";
        this.backButton = this._page.backButton;
        this.card = this._page.body;
        this.card.className += " p3d-panel p3d-board__card";
        this.bodyEl = el("div", "c p3d-board__body");
        // Step 241 (A9): one re-rendered panel for every tab;
        // _markTabs re-points its label at the selected tab.
        wireTabPanel(this.bodyEl, this._page.tabEls[active],
            this._page.tabPanelId(active));
        this.youSlot = el("div", "p3d-board__youslot");
        this.card.appendChild(this.bodyEl);
        // Step424A: footer of the page root, after the
        // scrolling body - never over the rows.
        this.element.appendChild(this.youSlot);

        this.tabEls = {};
        TABS.forEach((tab, i) => {
            this.tabEls[tab.id] = this._page.tabEls[i];
        });

        this._markTabs();
        this._renderLoading();

    }

    /** Wallet pill figures from the shell (server text). */
    setBalances(balances = {}) {
        if (this._page) this._page.setBalances(balances);
    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    _clear(node) {

        if (typeof node.replaceChildren === "function") {
            node.replaceChildren();
        } else {
            node.children = [];
        }

    }

    _clearBody() {

        this._clear(this.bodyEl);
        this._clear(this.youSlot);

        this.youEl = null;

    }

    // --------------------------------------------------------
    // Loading
    // --------------------------------------------------------

    /** Marks which real tab is showing. */
    _markTabs() {

        const active = TABS.findIndex((t) => t.id === this.mode);
        if (this._page) this._page.setTab(active);
        if (this.bodyEl && this._page && active >= 0) {
            labelTabPanel(this.bodyEl,
                this._page.tabEls[active]);
        }

        for (const tab of TABS) {
            const node = this.tabEls && this.tabEls[tab.id];
            if (!node) continue;
            const current = tab.id === this.mode;
            const tokens = String(node.className || "")
                .split(/\s+/)
                .filter((t) => t && !t.startsWith("p3d-board__tab"));
            tokens.push("p3d-board__tab", "p3d-board__tab--on");
            if (current) tokens.push("p3d-board__tab--current");
            node.className = tokens.join(" ");
            if (current) {
                node.setAttribute?.("aria-current", "page");
            } else {
                node.removeAttribute?.("aria-current");
            }
        }

    }

    /** Switches between the ladder, the league and Top winners. */
    setMode(mode) {

        if (mode !== "rating" && mode !== "week" &&
            mode !== "winnings" && mode !== "friends") {
            return null;
        }

        if (mode === this.mode) {
            return this._pending;
        }

        this.mode = mode;
        this.page = 1;
        this._markTabs();

        // A request for the other tab may still be in flight. Its
        // answer is dropped (see the mode checks in refresh); this
        // waits for it to finish and then asks for the right one.
        const wait = this._pending || Promise.resolve();

        return wait.then(() => this.refresh(1), () => this.refresh(1));

    }

    /** The league's own request: this week, me, last week. */
    _refreshWeek(stale = false) {

        if (!this.leagueClient ||
            typeof this.leagueClient.getLeague !== "function") {

            this.state = "error";
            this._renderError();

            return Promise.resolve(null);

        }

        this._pending = (async () => {

            try {

                const result = await this.leagueClient.getLeague();

                if (this.mode !== "week") {
                    return null;
                }

                if (!result || !result.ok ||
                    !Array.isArray(result.entries)) {

                    if (!stale) {
                        this.state = "error";
                        this._renderError();
                    }

                    return null;

                }

                this.entries = dedupeEntries(result.entries
                    .map(leagueEntry)
                    .filter((e) => e && e.position !== null));
                this.me = leagueEntry(result.me);
                this.league = {
                    weekEnd: typeof result.weekEnd === "string" ? result.weekEnd : null,
                    reward: result.reward && typeof result.reward === "object"
                        ? result.reward : null,
                    lastWeek: result.lastWeek && Array.isArray(result.lastWeek.top)
                        ? result.lastWeek.top : []
                };
                this.page = 1;
                this.hasMore = false;

                this.state = "ready";
                this._entriesMode = this.mode;

                this._render();

                return result;

            } catch {

                if (this.mode === "week" && !stale) {
                    this.state = "error";
                    this._renderError();
                }

                return null;

            } finally {

                this._pending = null;

            }

        })();

        return this._pending;

    }

    refresh(page = this.page) {

        if (this._pending) {
            return this._pending;
        }

        // Step453C: re-entry / pager refresh with rows
        // already shown keeps them (nodes/scroll/focus)
        // during the fresh read - no loading flash. A
        // tab switch to a mode with no rows yet, or the
        // first load, still shows loading. Mode change
        // clears entries in setMode via page reset only
        // when the mode actually differs; the stale rows
        // belong to the old mode, so setMode marks them.
        const stale = this.state === "ready" &&
            this.entries && this.entries.length &&
            this._entriesMode === this.mode;
        if (this.mode === "week") {

            if (!stale) {
                this.state = "loading";
                this._renderLoading();
            }

            return this._refreshWeek(stale);

        }

        if (!stale) {
            this.state = "loading";
            this._renderLoading();
        }

        if (!this.profileClient ||
            typeof this.profileClient.getLeaderboard !== "function") {

            this.state = "error";
            this._renderError();

            return Promise.resolve(null);

        }

        const requestedMode = this.mode;

        this._pending = (async () => {

            try {

                const result = await this.profileClient
                    .getLeaderboard(page, this.pageSize, requestedMode);

                // The player moved to another tab while this was
                // in flight: the answer belongs to a tab that is
                // gone.
                if (this.mode !== requestedMode) {
                    return null;
                }

                if (!result || !result.ok ||
                    !Array.isArray(result.entries)) {

                    if (!stale) {
                        this.state = "error";
                        this._renderError();
                    }

                    return null;

                }

                // Rendered in the order received. No sort().
                // One row per id (see dedupeEntries).
                this.entries = dedupeEntries(result.entries);
                this.me = (result.me && typeof result.me === "object")
                    ? result.me
                    : null;
                this.page = result.page || page;
                this.hasMore = result.hasMore === true;

                this.state = "ready";
                this._entriesMode = this.mode;

                this._render();

                return result;

            } catch {

                if (this.mode === requestedMode && !stale) {
                    this.state = "error";
                    this._renderError();
                }

                return null;

            } finally {

                this._pending = null;

            }

        })();

        return this._pending;

    }

    _renderLoading() {

        this._clearBody();

        this.bodyEl.appendChild(
            this._el("div", "emp p3d-empty", "Loading…"));

        for (let k = 0; k < 6; k += 1) {
            this.bodyEl.appendChild(this._el("div", "p3d-board__skel"));
        }

    }

    _renderError() {

        this._clearBody();

        const box = protoEmpty(this.doc, "trophy",
            "Unable to load the ranks.",
            "Check your connection and try again.");

        this.retryButton = this._el("button", "b s l p3d-btn", "Retry");
        this.retryButton.type = "button";

        // Step450C cycle18: RETRY focus restored on
        // re-fail (loading render drops it to BODY),
        // like Clubs Step449C.
        this.retryButton.addEventListener(
            "click", () => {
                this._retryFocus = true;
                this.refresh(this.page);
            });

        box.appendChild(this.retryButton);

        this.bodyEl.appendChild(box);

        if (this._retryFocus) {
            this._retryFocus = false;
            this.retryButton.focus?.();
        }

    }

    /** The signed-in player's id: the server's `me`, else auth. */
    _myId() {

        if (this.me && this.me.id) {
            return this.me.id;
        }

        return this.authClient ? this.authClient.userId : null;

    }

    _render() {

        // Step453C: keep scroll place across rebuilds.
        const scrollTop = this.bodyEl?.scrollTop || 0;
        const cardScroll = this.card?.scrollTop || 0;
        this._clearBody();

        const el = (t, c, x) => this._el(t, c, x);
        const week = this.mode === "week";

        this.bodyEl.className = "c p3d-board__body" +
            (week ? " p3d-board__body--week" : "") +
            (this.mode === "friends"
                ? " p3d-board__body--friends" : "");
        this.youSlot.className = "p3d-board__youslot" +
            (week ? " p3d-board__youslot--week" : "") +
            (this.mode === "friends"
                ? " p3d-board__youslot--friends" : "");

        if (!this.entries.length) {
            if (week) this.bodyEl.appendChild(this._buildLeagueNote());
            this.bodyEl.appendChild(protoEmpty(this.doc, "trophy",
                week ? "NO MATCHES FINISHED THIS WEEK YET"
                    : this.mode === "friends"
                        ? "NO FRIENDS ON THE LADDER YET"
                        : "NO RANKED PLAYERS YET",
                week ? "Finish a ranked match to open the week."
                    : this.mode === "friends"
                        ? "Add friends and play ranked matches."
                        : "Play a ranked match to join the ladder."));
            this._renderYou(this.me || null);
            return;
        }

        const myId = this._myId();
        this.rowEls = [];
        this.myRow = null;

        // FinalRanks: one column - the week note, then every
        // row in order, with your row pinned under the list.
        this.bodyEl.appendChild(week
            ? this._buildLeagueNote()
            : this._buildExplainer());
        const list = el("div", "lst p3d-board__list");
        for (const entry of this.entries) {
            // Step357: pinned You bar carries my row; the
            // design list skips it instead of duplicating.
            if (myId && entry.id === myId &&
                    (this.me || entry)) continue;
            list.appendChild(this._buildRow(entry, myId));
        }
        this.bodyEl.appendChild(list);

        if (!week) {
            this.bodyEl.appendChild(this._buildPager());
            if (this._pagerFocus) {
                const label = this._pagerFocus;
                this._pagerFocus = null;
                const target = label === "Next"
                    ? (this.nextButton &&
                        !this.nextButton.disabled
                        ? this.nextButton
                        : this.prevButton)
                    : (this.prevButton &&
                        !this.prevButton.disabled
                        ? this.prevButton
                        : this.nextButton);
                if (target && !target.disabled &&
                        typeof target.focus === "function") {
                    try {
                        target.focus(
                            { preventScroll: true });
                    } catch { target.focus(); }
                }
            }
        }

        if (scrollTop > 0 &&
                this.bodyEl.scrollTop !== scrollTop) {
            this.bodyEl.scrollTop = scrollTop;
        }
        if (cardScroll > 0 && this.card &&
                this.card.scrollTop !== cardScroll) {
            this.card.scrollTop = cardScroll;
        }
        const onPage = myId
            ? this.entries.find((e) => e.id === myId) : null;
        this._renderYou(this.me || onPage || null);

    }

    _buildExplainer() {
        const el = (t, c, x) => this._el(t, c, x);
        const card = el("div", "cut pad c");
        setVar(card, "--g", ".5em");
        card.appendChild(el("span", "lb",
            this.mode === "winnings" ? "Total won"
                : this.mode === "friends" ? "Friends"
                : "Global rating"));
        card.appendChild(el("span", "t m",
            this.mode === "winnings"
                ? "Lifetime prize money from matches and " +
                  "tournaments, after the fee."
                : this.mode === "friends"
                    ? "You and your accepted friends, " +
                      "by rating."
                    : "Rating from ranked matches. Practice and " +
                      "friendly challenges don't count."));
        return card;
    }

    _track(node, entry, myId) {

        const mine = Boolean(myId) && entry.id === myId;

        if (mine) {
            node.className += " me p3d-board__row--me";
            this.myRow = node;
        }

        this.rowEls.push(node);
        if (!mine && typeof this.onPlayer === "function") {
            node.style.cursor = "pointer";
            node.setAttribute?.("role", "button");
            node.addEventListener?.("click", () => this.onPlayer(entry));
        }
        return node;

    }

    _avatar(entry, tone, sizeEm = 3.4) {
        // Step353 batch3: no level badge on rank rows - it
        // overlapped the disc and clipped the name (audit B
        // #1). Level stays in the sub line; disc is the
        // design single letter when no avatar art exists.
        const wrap = protoAvatar(this.doc, entry.avatar,
            String(entry.username || "?").slice(0, 1),
            sizeEm, null);
        wrap.className += " p3d-board__ava";
        if (tone) wrap.style.borderColor = tone;
        return wrap;
    }

    /** One podium step. `place` is 0, 1 or 2 down the page. */
    _buildStep(entry, place, myId) {

        const el = (t, c, x) => this._el(t, c, x);

        const step = el("div",
            "cut pad c ce p3d-board__row p3d-board__step " +
            `p3d-board__step--${place + 1}` +
            (place === 0 ? " gd" : ""));
        setVar(step, "--g", ".5em");
        step.style.width = "100%";
        // Prototype podium stands #2, #1, #3; DOM keeps order.
        step.style.order = String([2, 1, 3][place]);

        if (place === 0) {
            const crown = protoIcon(this.doc, "crown", 3.8);
            crown.className += " p3d-board__crown";
            step.appendChild(crown);
        } else {
            const rk = el("span", "rk", `#${place + 1}`);
            rk.style.width = "auto";
            step.appendChild(rk);
        }

        step.appendChild(this._avatar(entry,
            PODIUM_TONES[place], place === 0 ? 6.2 : 5));

        const stepName = el("span",
            "h p3d-board__step-name", entry.username || "—");
        setVar(stepName, "--z", place === 0 ? "1.8em" : "1.5em");
        stepName.style.whiteSpace = "nowrap";
        stepName.style.overflow = "hidden";
        stepName.style.textOverflow = "ellipsis";
        stepName.style.maxWidth = "100%";
        step.appendChild(stepName);

        // Step456D: UID in place on the row (8 hex capital),
        // not only inside the tap-opened player card.
        const stepUid = displayUid(entry.publicUid, entry.id);
        if (stepUid) {
            step.appendChild(el("span",
                "t sm m p3d-board__uid", `UID ${stepUid}`));
        }
        if (entry.featuredBadge) {
            const chip = el("div", "p3d-board__featured-badge");
            chip.style.width = "2.4em";
            chip.style.height = "2.4em";
            if (paintBadge(chip, entry.featuredBadge)) {
                step.appendChild(chip);
            }
        }

        const partnerLabel = partnerBadgeLabel(entry);
        if (partnerLabel) {
            step.appendChild(el("span",
                "tg p3d-board__partner-badge", partnerLabel));
        }

        const tier = tierOf(entry);
        const sub = el("span", "t sm m p3d-board__step-sub",
            `LV ${entry.level ?? 1} · `);
        const tierEl = el("span", "p3d-board__tier", tier.name);
        tierEl.style.color = tier.tone;
        sub.appendChild(tierEl);
        step.appendChild(sub);

        const value = this.mode === "week"
            ? signedPoints(entry.points)
            : this.mode === "winnings"
                ? formatTotalWon(entry.totalWinningsUnits)
                : fmtNum(entry.rating);
        const valueEl = el("span", "h lm p3d-board__pts", value);
        setVar(valueEl, "--z", place === 0 ? "2em" : "1.6em");
        step.appendChild(valueEl);

        const block = el("div", "c ce p3d-board__block");
        block.appendChild(el("span", "rk p3d-board__place",
            `${entry.position}`));
        if (this.mode === "rating") {
            block.appendChild(el("span",
                "t sm m p3d-board__step-won",
                `Total won ${formatTotalWon(entry.totalWinningsUnits)}`));
        }
        step.appendChild(block);

        return this._track(step, entry, myId);

    }

    /** The cells shared by a list row and the pinned bar. */
    _fillCells(node, entry, label) {

        const el = (t, c, x) => this._el(t, c, x);
        const tier = tierOf(entry);

        const rk = el("span",
            `rk p3d-board__pos${entry.position === 1 ? " t1" : ""}`,
            `${entry.position}`);
        node.appendChild(rk);
        const whoWrap = el("span", "r p3d-board__whowrap");
        setVar(whoWrap, "--g", ".7em");
        whoWrap.style.minWidth = "0";
        whoWrap.appendChild(this._avatar(entry, tier.tone));

        const mid = el("span", "f1 c p3d-board__who");
        setVar(mid, "--g", ".25em");
        const nameRow = el("span", "r p3d-board__names");
        setVar(nameRow, "--g", ".4em");
        nameRow.appendChild(el("span",
            "nm p3d-board__player", label));
        if (this.mode === "week" &&
                Number.isFinite(Number(entry.rating))) {
            nameRow.appendChild(el("span",
                "t sm m p3d-board__week-rating",
                fmtNum(entry.rating)));
        }
        // Step456D: UID in place on the row (8 hex capital).
        const rowUid = displayUid(entry.publicUid, entry.id);
        if (rowUid) {
            nameRow.appendChild(el("span",
                "t sm m p3d-board__uid", `\u00b7 UID ${rowUid}`));
        }
        if (entry.featuredBadge) {
            const chip = el("div", "p3d-board__featured-badge");
            chip.style.width = "2em";
            chip.style.height = "2em";
            if (paintBadge(chip, entry.featuredBadge)) {
                nameRow.appendChild(chip);
            }
        }
        const partnerLabel = partnerBadgeLabel(entry);
        if (partnerLabel) {
            nameRow.appendChild(el("span",
                "tg p3d-board__partner-badge", partnerLabel));
        }
        mid.appendChild(nameRow);

        const sub = el("span", "t sm m p3d-board__sub",
            `LV ${entry.level ?? 1} · `);
        const tierEl = el("span", "p3d-board__tier", tier.name);
        tierEl.style.color = tier.tone;
        sub.append(tierEl,
            el("span", null, ` · ${entry.winRate ?? 0}%`));
        mid.appendChild(sub);
        whoWrap.appendChild(mid);
        node.appendChild(whoWrap);

        node.appendChild(el("span", "t sm m p3d-board__wl",
            `${entry.wins ?? 0}–${entry.losses ?? 0}`));

        if (this.mode === "rating") {
            node.appendChild(el("span",
                "t sm go p3d-board__won",
                formatTotalWon(entry.totalWinningsUnits)));
        }

        const value = this.mode === "week"
            ? signedPoints(entry.points)
            : this.mode === "winnings"
                ? formatTotalWon(entry.totalWinningsUnits)
                : fmtNum(entry.rating);
        const valueEl = el("span",
            "h lm p3d-board__rating" +
            (this.mode === "winnings" ? " go p3d-board__won" : ""),
            value);
        setVar(valueEl, "--z", "1.7em");
        node.appendChild(valueEl);

        return node;

    }

    _buildRow(entry, myId) {

        const row = this._el("div", "li p3d-board__row");
        this._fillCells(row, entry, entry.username || "—");
        return this._track(row, entry, myId);

    }

    _renderYou(me) {

        this._clear(this.youSlot);
        this.youEl = null;

        if (!me || me.position === undefined || me.position === null) {
            return;
        }

        const label = this._el("div",
            "p3d-board__youlabel", "YOUR POSITION");
        this.youSlot.appendChild(label);
        const bar = this._el("div", "li me p3d-board__you");
        bar.style.background =
            "linear-gradient(90deg,#2b3d1a,#111a0d)";
        this._fillCells(bar, me, "You");

        this.youEl = bar;
        this.youSlot.appendChild(bar);

    }

    /**
     * The weekly league card: reset countdown, reward and last
     * week - every figure the server's.
     */
    _buildLeagueNote() {

        const el = (t, c, x) => this._el(t, c, x);
        const league = this.league || {};
        const card = el("div", "cut gd pad c p3d-board__league");
        setVar(card, "--g", ".7em");

        const end = league.weekEnd
            ? Date.parse(/T/.test(league.weekEnd)
                ? league.weekEnd
                : `${league.weekEnd}T00:00:00Z`) : NaN;

        const head = el("div", "r sb");
        const left = el("span", "r");
        setVar(left, "--g", ".7em");
        const titles = el("span", "c");
        setVar(titles, "--g", ".3em");
        const title = el("span", "h go",
            Number.isFinite(end)
                ? `Week ends in ${timeLeft(end, this.now())}`
                : "Week ends Monday 00:00 UTC");
        setVar(title, "--z", "1.9em");
        titles.append(title,
            el("span", "t sm m",
                "Points are the rating you gained this week."));
        // Step440C cycle11: 3.4em trophy dwarfed the design
        // (~22px) and stretched the week card.
        left.append(protoIcon(this.doc, "trophy", 1.7), titles);
        // Step353 batch3: week card compaction - the reset
        // moment was printed three times (title / RESETS IN /
        // Monday line) at ~2x design height, pushing every
        // row down. One title + note (+ reward) now.
        head.append(left);
        card.appendChild(head);

        const reward = league.reward;
        if (reward && typeof reward.name === "string" &&
            Number.isInteger(reward.top) &&
            Number.isInteger(reward.minMatches)) {
            card.appendChild(el("div",
                "t sm p3d-board__league-line",
                `The top ${reward.top} with ${reward.minMatches} or more matches ` +
                `earn the ${reward.name} cue.`));
        }

        const last = Array.isArray(league.lastWeek)
            ? league.lastWeek : [];
        if (last.length) {
            card.appendChild(el("div",
                "t sm m p3d-board__league-line p3d-board__league-last",
                "Last week: " + last
                    .filter((r) => r && typeof r.username === "string")
                    .map((r) => `${r.position}. ${r.username} ${signedPoints(r.points)}`)
                    .join(" · ")));
        }

        return card;

    }

    _buildPager() {

        const el = (t, c, x) => this._el(t, c, x);
        const pager = el("div", "r sb p3d-board__pager");

        this.prevButton = el("button", "b s q p3d-btn", "Previous");
        this.prevButton.type = "button";
        this.prevButton.disabled = this.page <= 1;
        if (this.page <= 1) {
            this.prevButton.className += " p3d-btn--disabled";
        }
        this.prevButton.addEventListener("click", () => {
            if (this.page > 1) {
                // Step452C: loading+render rebuild the pager;
                // focus fell to BODY (Next probe P+L).
                this._pagerFocus = "Previous";
                this.refresh(this.page - 1);
            }
        });

        this.pageEl = el("div", "lb p3d-board__page",
            `PAGE ${this.page}`);

        this.nextButton = el("button", "b s q p3d-btn", "Next");
        this.nextButton.type = "button";
        this.nextButton.disabled = !this.hasMore;
        if (!this.hasMore) {
            this.nextButton.className += " p3d-btn--disabled";
        }
        this.nextButton.addEventListener("click", () => {
            if (this.hasMore) {
                this._pagerFocus = "Next";
                this.refresh(this.page + 1);
            }
        });

        pager.append(this.prevButton, this.pageEl, this.nextButton);
        return pager;

    }


}
