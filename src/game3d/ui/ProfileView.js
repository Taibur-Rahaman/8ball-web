import { buildSkeleton } from "./skeleton.js";
import { formatUsdt } from "../../shared/money.js";
import RankManager
    from "../../ranking/RankManager.js";
import XpSystem from "../../ranking/XpSystem.js";
import CueShop from "./CueShop.js";
import RewardsView from "./RewardsView.js";
import { AVATARS, AVATAR_IDS, isAvatar, paintAvatar } from "./avatars.js";
import { paintBadge } from "./badges.js";
import { paintFrame, isFrame } from "./frames.js";
import { BADGE_IDS } from "../../../shared/badges/badgeCatalogue.js";
import { slotUrl, guardBrandImage } from "./branding.js";
import { settingsGearEl } from "./glossyIcons.js";
import {
    partnerBadgeLabel
} from "../../../shared/identity/partnerBadge.js";
import { displayUid }
    from "../../../shared/identity/publicUid.js";
import {
    setVar, protoPage, protoSec, protoTag, protoEmpty,
    svgIcon, protoIcon
} from "./protoPage.js";
// Step466: Season Pass card uses the SEASON tier truth
// (seasonTierState, same as Season page/modal), never the
// 8-rank ladder - rating 1000 is Rank SILVER but Season
// BRONZE, and mixing them read as a contradiction.
import { seasonTierState, TIER_ORDER }
    from "./seasonAssets.js";
import {
    normalizeMoneyRails, sandboxDepositOpen
} from "./moneyCopy.js";

// ============================================================
// PROFILE VIEW
// ============================================================
//
// The player's competitive record.
//
// ---- DISPLAY ONLY ----
// Every number here came from GET /api/profile/me. Nothing is
// calculated, adjusted or cached-and-patched: no win rate is
// derived, no rating is predicted, no XP is added after a match.
// The server computed all of it inside the settlement
// transaction and this renders what it said.
//
// RankManager and XpSystem are imported to LAY OUT the bars -
// where a band starts and ends - not to decide a rating or a
// level. Duplicating the thresholds in CSS or in this file is
// exactly the drift the shared modules exist to prevent.
//
// ---- WHITELIST RENDERING ----
// _render() names every field it draws. A response that gained
// an unexpected `email` or `password_hash` would not appear on
// screen, because nothing here iterates the payload. That is a
// deliberate structural choice, not a filter that could be
// forgotten - see ProfileViewTest section F.

const STYLE_ID = "pool3d-profile-style";

const CSS = `
/* Step 291 (2026-12-22): dead head/brand/sub, badges rarity, history rating/xp, empty hint removed (result--win/loss kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-profile { --p3d-gold: #e9c877; }
.p3d-profile .p3d-over__card {
    width: min(940px, 96vw);
    max-height: 92vh;
    overflow-y: auto;
    overflow-x: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 26px);
}

.p3d-profile__identity {
    display: flex;
    align-items: center;
    gap: clamp(10px, 1.4vw, 18px);
    margin: clamp(14px, 1.8vw, 22px) 0;
}
.p3d-avatars { margin: -4px 0 clamp(14px, 1.8vw, 22px); }
.p3d-avatars__toggle.p3d-btn { min-height: 44px; padding: 8px 16px; font-size: 12px; }
.p3d-avatars__grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(52px, 1fr));
    gap: 10px;
    margin-top: 12px;
    max-width: 460px;
}
.p3d-avatars__choice {
    aspect-ratio: 1;
    min-width: 48px;
    border-radius: 50%;
    padding: 0;
    cursor: pointer;
    color: #1a1208;
    font: 800 20px/1 system-ui, sans-serif;
    background: linear-gradient(160deg, #f0d79a, #bf9a4e);
    border: 2px solid rgba(255, 255, 255, 0.14);
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
}
.p3d-avatars__choice.p3d-ava-art { background: none; }
.p3d-avatars__choice--on {
    border-color: #C6FF5A;
    box-shadow: 0 0 0 3px rgba(198, 255, 90, 0.28);
}
.p3d-avatars__choice:disabled { opacity: 0.5; cursor: default; }
.p3d-avatars__message { min-height: 18px; margin-top: 8px; font-size: 13px; opacity: 0.8; }
.p3d-avatars__cell { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.p3d-avatars__choice--locked { filter: grayscale(1); opacity: 0.45; cursor: default; }
.p3d-avatars__how { font-size: 11px; line-height: 1.25; text-align: center; opacity: 0.72; }
/* Step396: featured shelf is a 3-card row at every width.
   The gd2 auto-fill min (9.5em at the proto fit font) made
   each empty slot a full row in the wide 560 column. */
.p3d-badges__shelf { margin-top: 8px; display:grid; width:100%;
    grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }
.px .p3d-badges__featured { width:100%; align-self:stretch;
    box-sizing:border-box; }
.p3d-badges__shelf .p3d-badges__slot { min-width:0; }
.px .p3d-badges__slot {
    /* Step214: legacy 34px box + proto .pad (1.2em) clipped
       "Empty slot" to "mpt slo" at proto font sizes. */
    width: auto; height: auto; min-height: 5.2em;
    padding: .8em .6em; border-radius: 10px;
    border: 1px dashed rgba(255, 255, 255, 0.22);
    display: flex; align-items: center; justify-content: center;
    text-align: center; overflow-wrap: break-word;
}
.px .p3d-profile__uid { flex-wrap: wrap; row-gap: .3em;
    max-width: 100%; text-align: left; }
.px .p3d-profile__uid .p3d-profile__uid-text {
    min-width: 0; overflow-wrap: anywhere; }
.px .p3d-profile__uid .p3d-profile__copy {
    flex: none; white-space: nowrap; }
.p3d-badges__slot--filled { border-style: solid; border-color: rgba(233, 200, 119, 0.55); }
.p3d-badges__grid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
    gap: 10px; max-width: 560px;
}
.p3d-badges__cell {
    display: flex; flex-direction: column; align-items: center; gap: 4px;
    padding: 8px 4px; border-radius: 10px; cursor: pointer; color: inherit;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid rgba(255, 255, 255, 0.09);
    font: inherit; min-height: 44px;
}
.p3d-badges__cell--featured { border-color: #C6FF5A; box-shadow: 0 0 0 2px rgba(198, 255, 90, 0.25); }
.p3d-badges__art { width: 40px; height: 40px; }
.p3d-badges__name { font-size: 11px; line-height: 1.25; text-align: center; }

.p3d-badges__message { min-height: 18px; margin-top: 8px; font-size: 13px; opacity: 0.8; }
.p3d-avatar {
    width: clamp(56px, 7vw, 84px);
    height: clamp(56px, 7vw, 84px);
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font: 800 clamp(22px, 2.8vw, 34px)/1 system-ui, sans-serif;
    color: #1a1208;
    background: linear-gradient(160deg, #f0d79a, #bf9a4e);
    border: 2px solid rgba(233, 200, 119, 0.55);
    flex: 0 0 auto;
}
/* CP170: users.username is VARCHAR(30), and thirty characters at
 * 24px bold is roughly 430px - wider than a 320px phone. Wrap
 * rather than truncate: a player's own name is the one string on
 * this screen they should always be able to read in full.
 * overflow-wrap: anywhere is the convention already used
 * seventeen times across the tournament views. */
.p3d-profile__name {
    font: 800 clamp(16px, 2vw, 24px)/1.1 system-ui, sans-serif;
    overflow-wrap: anywhere;
}
.p3d-profile__badge {
    display: inline-block;
    margin-top: 6px;
    padding: 3px 10px;
    border-radius: 999px;
    font: 700 clamp(11px,0.85vw,11px)/1.6 system-ui, sans-serif;
    letter-spacing: 0.1em;
    border: 1px solid currentColor;
}
.p3d-profile__partner-badge {
    display: inline-block;
    margin-top: 6px;
    margin-left: 6px;
    padding: 3px 10px;
    border-radius: 999px;
    font: 800 clamp(11px,0.85vw,11px)/1.6 system-ui, sans-serif;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: #ffb042;
    border: 1px solid rgba(255, 176, 66, 0.65);
}
.p3d-profile__meta {
    margin-top: 6px;
    font-size: clamp(11px,0.95vw,13px);
    opacity: 0.78;
}
/* The player's own UID, shown on their own profile (owner order
   2026-12-11). Monospace and selectable so it can be copied for
   support; wraps rather than truncates - a half-shown id is
   useless. */
.p3d-profile__uid {
    margin-top: 4px;
    font: 500 clamp(11px,0.95vw,12px)/1.4 ui-monospace, monospace;
    letter-spacing: 0.04em;
    opacity: 0.62;
    overflow-wrap: anywhere;
    user-select: all;
    -webkit-user-select: all;
}
.p3d-bar {
    margin-top: 6px;
    height: 8px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.1);
    overflow: hidden;
}
.p3d-bar__fill {
    height: 100%;
    background: linear-gradient(90deg, #bf9a4e, var(--p3d-gold));
}
.p3d-bar__label {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: clamp(11px,0.82vw,11px);
    opacity: 0.7;
    margin-top: 5px;
}
.p3d-section {
    margin-top: clamp(14px, 1.8vw, 22px);
}
.p3d-section__title {
    font: 800 clamp(11px, 1.05vw, 13px)/1 system-ui, sans-serif;
    letter-spacing: 0.12em;
    opacity: 0.72;
    margin-bottom: 10px;
}
.p3d-stats {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: clamp(8px, 1vw, 12px);
}
.p3d-stat {
    padding: clamp(9px, 1vw, 13px);
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(255, 255, 255, 0.09);
}
.p3d-stat__value {
    font: 800 clamp(15px, 1.7vw, 21px)/1.1 system-ui, sans-serif;
    color: #f0d79a;
}
.p3d-stat__label {
    margin-top: 3px;
    font-size: clamp(11px,0.78vw,11px);
    letter-spacing: 0.09em;
    opacity: 0.62;
}
.p3d-history__row {
    display: flex;
    align-items: center;
    gap: clamp(8px, 1.2vw, 16px);
    padding: clamp(9px, 1vw, 12px);
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid rgba(255, 255, 255, 0.07);
    margin-bottom: 7px;
    font-size: clamp(11px,0.95vw,13px);
}
.p3d-history__result {
    font-weight: 800;
    letter-spacing: 0.08em;
    flex: 0 0 clamp(42px, 5vw, 56px);
}
.p3d-history__result--win { color: #8fe3a8; }
.p3d-history__result--loss { color: #ff7a7a; }
.p3d-history__opponent { flex: 1 1 auto; min-width: 0; }
.p3d-history__stake { opacity: 0.75; }

.p3d-history__date { opacity: 0.5; flex: 0 0 auto; }
.p3d-empty {
    padding: clamp(16px, 2vw, 26px);
    text-align: center;
    opacity: 0.66;
    font-size: clamp(11px, 1vw, 13px);
}

/* Step 319 (2026-12-22): dead display/margin-top/padding-top/
   border-top pruned (the identical-selector rule right below
   redeclares each); gap/flex-wrap kept. */
.p3d-profile__foot {
    gap: 10px;
    flex-wrap: wrap;
}

.p3d-profile__foot {
    display: flex;
    justify-content: center;
    margin-top: clamp(18px, 2.4vw, 26px);
    padding-top: clamp(12px, 1.6vw, 16px);
    border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.p3d-profile__logout {
    min-width: 200px;
    min-height: 46px;
}

@media (max-width: 900px) {
    .p3d-profile__logout { width: 100%; }
    /* CP170: 100vh is the layout viewport on iOS and does not
     * shrink for the toolbar, so the card's footer ends up under
     * it. Fallback first, @supports second, per style.css:19-39.
     * The bottom inset is added for the same reason the
     * tournament cards already carry one: this card is
     * full-bleed, so its bottom edge is the screen edge. */
    .p3d-profile .p3d-over__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(12px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-profile .p3d-over__card { max-height: 100dvh; }
    }
    .p3d-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .p3d-history__row { flex-wrap: wrap; row-gap: 4px; }
    .p3d-history__opponent { flex: 1 0 55%; }
    .p3d-history__date { flex: 1 0 100%; }
    .p3d-profile__foot .p3d-btn { min-height: 44px; flex: 1 1 auto; }
}
/* Step 328 batch D: wide/landscape two-column profile in
   the FinalProfileL shape - centred max-width, rounded
   green cards, season tier chips, px-floored type (proto
   fit shrank profile buttons to ~7px at 844x390). */
.p3d-profile__tier-chips{display:flex;gap:8px;flex-wrap:wrap}
.p3d-profile__tier-chip{display:inline-flex;align-items:center;
 gap:6px;padding:6px 12px;border-radius:999px;
 border:1px solid rgba(237,239,232,.22);
 font:800 12px/1 "Barlow Condensed",sans-serif;
 letter-spacing:.08em;color:#A9B2A2}
.p3d-profile__tier-chip--got{color:#EEF1E8;
 border-color:rgba(198,255,90,.5);
 background:rgba(198,255,90,.12)}
.p3d-profile__tier-chip--now{color:#0B0F05;background:#C6FF5A;
 border-color:#C6FF5A}
@media (orientation:landscape) and (max-height:560px),
       (min-width:1000px){
 .px .pbd:has([data-profile-section="identity"]){
  width:100%;margin:0 auto;
  padding:16px clamp(18px,3vw,48px) 84px}
 .px:has([data-profile-section="identity"]) .pt{
  width:100%;margin:0 auto}
 .px .pbd:has([data-profile-section="identity"]) .cut{
  clip-path:none;border-radius:18px;
  background:linear-gradient(180deg,#20291a,#0d120d)}
 .px .pbd:has([data-profile-section="identity"]) .st{
  border-radius:14px;
  background:linear-gradient(180deg,#20291a,#0d120d)}
 .px .p3d-profile__season-art{width:72px!important;
  height:56px!important}
 .px .p3d-profile__action{min-height:64px!important}
 .px .p3d-profile__action img{width:36px!important;
  height:36px!important}
 .px .pbd .p3d-stats{
  grid-template-columns:repeat(3,minmax(0,1fr))}
 .px .p3d-profile__identity .avw{width:104px;height:104px}
 .px .p3d-profile__name{white-space:nowrap;
  font-size:clamp(24px,2.6vw,38px)!important}
 .px .p3d-profile__season-art{width:56px!important;
  height:44px!important}
}
@media (orientation:landscape) and (max-height:560px){
 .px .pbd:has([data-profile-section="identity"]) .t{
  font-size:max(12px,1.3em)}
 .px .pbd:has([data-profile-section="identity"]) .lb{
  font-size:max(11px,1.15em)}
 .px .pbd:has([data-profile-section="identity"]) .b{
  font-size:max(13px,1.35em);min-height:42px}
 .px .pbd:has([data-profile-section="identity"]) .h{
  font-size:max(15px,var(--z,1.8em))}
 .px .p3d-profile__name{font-size:22px}
 /* Landscape: identity + season side by side, stats
    full-width under them (was season below the fold). */
 .px .pbd:has([data-profile-section="identity"])>.two{
  display:grid;gap:12px;grid-template-columns:1fr 1fr;
  grid-template-areas:"identity season" "stats stats"}
 .px .pbd:has([data-profile-section="identity"])>.two>.c{
  display:contents}
 .px [data-profile-section="identity"]{grid-area:identity}
 .px [data-profile-section="season-pass"]{grid-area:season}
 .px [data-profile-section="stats"]{grid-area:stats}
 .px .pbd .p3d-stats{
  grid-template-columns:repeat(4,minmax(0,1fr))}
 .px .pbd .st{padding:8px 10px}
 .px .p3d-profile__season{gap:.4em!important}
 .px .p3d-profile__season-art{width:48px!important;
  height:38px!important}
 .p3d-profile__tier-chip{padding:4px 9px;font-size:11px}
}
/* Step338 Profile/Season Pass: root chrome (no back/title),
   3-stat strip, 3-col tiles, entrance/press motion. */
.px.p3d-profile .pt .bk,.px.p3d-profile .pt .h{display:none}
.px.p3d-profile .pbd>*{animation:p3d-profile-rise .45s cubic-bezier(.2,.8,.2,1) backwards}
.px.p3d-profile .pbd>*:nth-child(2){animation-delay:.05s}
.px.p3d-profile .pbd>*:nth-child(3){animation-delay:.1s}
@keyframes p3d-profile-rise{from{opacity:0;transform:translateY(10px)}}
.px .p3d-profile__action{transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.px .p3d-profile__action:active{transform:scale(.96);transition-duration:.06s}
.px [data-profile-section="stats"] .sec{display:none}
.px [data-profile-section="stats"] .p3d-stats{grid-template-columns:repeat(3,minmax(0,1fr));gap:0;
 border:1px solid var(--ln);border-radius:18px;overflow:hidden;
 background:linear-gradient(180deg,#161F16,#0D120D)}
.px [data-profile-section="stats"] .st{border:0;border-radius:0;background:none;
 align-items:center;text-align:center;flex-direction:column-reverse;padding:14px 6px}
.px [data-profile-section="stats"] .st+.st{border-left:1px solid var(--ln)}
.px [data-profile-section="stats"] .st b{color:#C6FF5A;font-size:32px}
.px .p3d-profile__actions{grid-template-columns:repeat(3,minmax(0,1fr))!important}
.px .p3d-profile__action{border-radius:18px;min-height:72px;padding:12px;gap:4px}
.px .p3d-profile__action img{width:24px!important;height:24px!important;margin:0!important}
.px .p3d-profile__season{border-radius:18px}
.px .p3d-profile__tier-chips{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
.px .p3d-profile__tier-chips .p3d-profile__tier-chip--now{background:#C6FF5A;color:#0B0F05}
.px .p3d-profile__tier-chip{border-radius:12px;justify-content:center;text-align:center;
 background:#070A07;padding:8px 4px;white-space:normal}
@media (orientation:portrait){
 .px .p3d-profile__identity{margin:0;padding:12px}
 .px .p3d-profile__identity .avw{width:84px;height:84px}
 .px .p3d-profile__season{padding:14px;gap:.35em!important}
 .px .p3d-profile__season-art{width:52px!important;height:40px!important}}
@media (orientation:landscape) and (max-height:560px){
 .px .p3d-profile__identity{margin:0;padding:12px}
 .px .p3d-profile__identity .avw{width:72px;height:72px}
 .px .p3d-profile__season{padding:12px}
 .px .p3d-profile__foot{margin-top:6px;padding-top:6px}
 .px .p3d-profile__logout{min-height:38px}}
/* Step 353 batch 1 wide: identity+season left rail,
   stats/tiles/history right column filling the shell
   (was scattered tiles + right-middle void at 1920).
   DOM/focus order unchanged; placement only. */
@media (min-width:1000px){
 .px .pbd:has([data-profile-section="identity"]){
  display:grid;align-items:start;column-gap:18px;
  grid-template-columns:minmax(380px,460px) minmax(0,1fr)}
 .px .pbd:has([data-profile-section="identity"])>.two,
 .px .pbd:has([data-profile-section="identity"])>.two>.c{
  display:contents}
 .px [data-profile-section="identity"],
 .px [data-profile-section="season-pass"]{grid-column:1}
 .px [data-profile-section="stats"]{grid-area:auto;
  grid-column:2;grid-row:1}
 .px .pbd:has([data-profile-section="identity"])>*{
  min-width:0}
 .px .pbd:has([data-profile-section="identity"])>
  :not(.two){grid-column:2}
 .px [data-profile-section="tiles"]{grid-row:1;
  align-self:end}
 .px.p3d-profile .p3d-profile__foot{
  justify-content:flex-start;
  padding:14px clamp(18px,3vw,48px) 96px;margin-top:0}
}

/* Step 353 batch 2 (FinalProfileP/L): title row space
   removed (root chrome), identity/season compressed to
   design card heights, tiles 64px icon-left, trust
   doors in the LAST MATCHES header, landscape identity
   rail + right column (season scrolls under identity;
   design L omits it above the fold). */
.px.p3d-profile .ptitle{display:none}
.px.p3d-profile .pbd{padding:2px 14px 96px;gap:9px}
.px.p3d-profile .two{gap:9px}
.px.p3d-profile .two>.c{gap:9px}
.px .p3d-profile__identity{margin:0;padding:13px 15px;
 border-radius:18px;align-items:stretch}
.px .p3d-profile__identity .avx{width:86px;flex:none}
.px .p3d-profile__identity .avw{width:86px!important;
 height:86px!important;padding:0}
.px .p3d-profile__identity>.r{gap:14px}
.px.p3d-profile .p3d-section{margin-top:0}
.px .p3d-profile__season{position:relative}
.px .p3d-profile__season-art{position:absolute;top:10px;
 right:14px}
.px .p3d-profile__name{font-size:28px;line-height:1}
.px .p3d-profile__meta{font-size:12.5px;margin-top:0}
.px .p3d-profile__uid{font-size:11px;margin-top:0}
.px .p3d-profile__xp{gap:8px;align-items:center}
.px .p3d-profile__xp .lb{font-size:11px}
.px .p3d-profile__xp .t{font-size:11px}
.px .p3d-profile__xp .br{height:7px}
.px .p3d-profile__season{padding:13px 15px;gap:6px;
 border-radius:18px}
.px .p3d-profile__season .h{font-size:28px;line-height:1}
.px .p3d-profile__season-art{width:52px!important;
 height:40px!important}
/* Step421C1: design shield art large at card right. */
.px .p3d-profile__season-art{width:104px!important;
 height:84px!important;object-fit:contain}
.px .p3d-profile__season-tier{font:800 15px/1 var(--fc);
 letter-spacing:.06em;color:var(--tx)}
@media (orientation:landscape) and (max-height:560px){
 .px .p3d-profile__season-art{width:64px!important;
  height:52px!important}
}
.px.p3d-profile .t.p3d-profile__earn{font-size:11.5px;line-height:1.25}
.px .p3d-profile__tier-chip{flex-direction:column;
 gap:1px;padding:7px 4px;min-height:43px;
 justify-content:center;box-sizing:border-box}
.px .p3d-profile__chip-state{font-size:11px;
 letter-spacing:.06em}
.px .p3d-profile__chip-name{font-size:12.5px;
 font-family:"Barlow",sans-serif;font-weight:600;
 letter-spacing:0}
.px [data-profile-section="stats"] .st{padding:8px 6px}
.px [data-profile-section="stats"] .st b{font-size:30px;
 line-height:1.05}
.px [data-profile-section="stats"] .lb{font-size:12px}
.px .p3d-profile__actions{gap:7px}
.px .p3d-profile__action{display:grid;
 grid-template-columns:24px minmax(0,1fr);
 grid-template-rows:auto auto;column-gap:10px;
 align-content:center;min-height:64px;height:64px;
 padding:10px 12px;box-sizing:border-box}
.px .p3d-profile__action img,.px .p3d-profile__action-gear{grid-row:1/3;align-self:center}
.px .p3d-profile__action-gear{width:24px;height:24px}
/* Step440C cycle11: design line-icon fallback when a tile
   brand slot has no art - empty icon column was a FAIL. */
.px .p3d-profile__action-fallback{grid-row:1/3;align-self:center;width:24px;height:24px;color:#eef1e8;display:inline-flex}
.px .p3d-profile__action-fallback svg{width:24px;height:24px}
/* Step426C: pin words to column 2 so a hidden/broken
   tile icon cannot collapse label+sub onto one row. */
.px .p3d-profile__action .h{grid-column:2;font-size:15.5px;
 line-height:1.05;align-self:end;white-space:nowrap;
 overflow:hidden;text-overflow:ellipsis;min-width:0}
.px .p3d-profile__action .t{grid-column:2;font-size:11px;
 line-height:1.2;align-self:start;white-space:nowrap;
 overflow:hidden;text-overflow:ellipsis}
.px [data-profile-section="last-matches"]{
 position:relative}
.px [data-profile-section="last-matches"] .sec .h{
 font-size:11px;letter-spacing:.08em}
.px .p3d-profile__trust{position:absolute;top:-4px;
 right:0;gap:6px}
.px .p3d-profile__trust .b{min-height:32px;height:32px;
 font-size:11.5px;padding:0 10px;flex:none!important;
 background:none;border:0;box-shadow:none;
 color:#C6FF5A}
.px .p3d-history__row{min-height:46px;padding:8px 12px;
 margin-bottom:0;border-radius:12px}
.px .p3d-history{gap:0}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-profile .pbd{display:grid;align-items:start;
  column-gap:10px;row-gap:7px;padding:0 12px 64px;
  grid-template-columns:236px minmax(0,1fr)}
 .px.p3d-profile .pbd>.two,
 .px.p3d-profile .pbd>.two>.c{display:contents}
 .px [data-profile-section="identity"]{grid-area:auto;
  grid-column:1;grid-row:1/4}
 .px [data-profile-section="season-pass"]{grid-area:auto;
  grid-column:1;grid-row:4}
 .px [data-profile-section="stats"]{grid-area:auto;
  grid-column:2;grid-row:1}
 .px [data-profile-section="tiles"]{grid-area:auto;
  grid-column:2;grid-row:2}
 .px [data-profile-section="last-matches"]{
  grid-area:auto;grid-column:2;grid-row:3}
 .px.p3d-profile .pbd>*{min-width:0}
 .px.p3d-profile .pbd>:not(.two){
  grid-column:2}
 .px .p3d-profile__identity{padding:34px 13px 14px}
 .px .p3d-profile__identity>.r{flex-direction:column;
  align-items:center;text-align:center;gap:8px}
 .px .p3d-profile__identity .avx{width:92px}
 .px .p3d-profile__identity .avw{width:92px!important;
  height:92px!important}
 .px .p3d-profile__badge{display:none}
 .px .p3d-profile__uid{width:210px;justify-content:center;
  flex-wrap:nowrap!important}
 .px .p3d-profile__xp{flex-wrap:nowrap}
 .px .p3d-profile__xp .br{min-width:36px}
 .px .p3d-profile__identity .c.f1{align-items:center;
  gap:5px;width:100%}
 .px.p3d-profile .h.p3d-profile__name{font-size:25px!important}
 .px.p3d-profile .t.p3d-profile__meta{font-size:11.5px;
  white-space:nowrap}
 .px .p3d-profile__uid{font-size:11px;flex-wrap:nowrap}
 .px .p3d-profile__uid-text{white-space:nowrap;
  overflow:hidden;text-overflow:ellipsis;max-width:150px}
 .px.p3d-profile .p3d-profile__season .h{font-size:24px;
  white-space:nowrap}
 .px .p3d-profile__xp{width:100%}
 .px [data-profile-section="stats"] .st{padding:6px}
 .px [data-profile-section="stats"] .st b{
  font-size:27px}
 .px [data-profile-section="stats"] .lb{
  font-size:11px}
 .px .p3d-profile__action{min-height:52px!important;
  height:52px}
 .px.p3d-profile .p3d-profile__action .h{font-size:14px}
 .px.p3d-profile .p3d-profile__action .t{font-size:11px}
 .px .p3d-history__row{min-height:30px;padding:4px 10px}
}
@media (min-width:1000px){
 .px.p3d-profile .pbd{padding:16px clamp(18px,3vw,48px) 96px}
 .px [data-profile-section="tiles"]{grid-row:2;
  align-self:start}
 .px [data-profile-section="last-matches"]{grid-row:3}
}
/* Step382 wide (Sir video 24Dec): phone layout scaled,
   centred 560 column - no full-bleed two-column scatter,
   no logout foot overlapping content. */
@media (min-width:1000px){
 .px.p3d-profile{font-size:11px!important;align-items:center}
 .px.p3d-profile .pt,.px.p3d-profile .pbd,
 .px.p3d-profile .p3d-profile__foot{
  width:min(560px,100%);margin-left:auto;margin-right:auto;
  box-sizing:border-box}
 .px.p3d-profile .ptop,.px.p3d-profile .ptitle{
  padding-left:16px;padding-right:16px}
 .px.p3d-profile .pbd{display:flex;flex-direction:column;
  gap:9px;padding:8px 14px 24px;overflow-y:auto}
 .px.p3d-profile .pbd>*,.px.p3d-profile .pbd>.two,
 .px.p3d-profile .pbd>.two>.c{min-width:0;max-width:100%;
  box-sizing:border-box}
 .px.p3d-profile .pbd>.two,.px.p3d-profile .pbd>.two>.c{
  display:flex;flex-direction:column;gap:9px}
 .px.p3d-profile [data-profile-section]{
  grid-column:auto;grid-row:auto;align-self:stretch;
  min-width:0}
 .px.p3d-profile .p3d-profile__name{
  white-space:normal;overflow-wrap:anywhere;font-size:28px!important}
 .px.p3d-profile .p3d-profile__foot{flex:none;
  justify-content:center;padding:10px 14px 96px;margin-top:0}
 .px.p3d-profile .p3d-profile__logout{width:100%}
}
/* Step385B: last match row clipped hard at foot edge L/W -
   scroll padding + foot room for dock, step382 centred
   560 column untouched. */
.px.p3d-profile .pbd{scroll-padding-bottom:24px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-profile .pbd{padding-bottom:72px}
 .px.p3d-profile .p3d-profile__foot{padding:6px 14px 72px}
}
@media (min-width:1000px){
 .px.p3d-profile .pbd{padding-bottom:32px}
 .px.p3d-profile .p3d-profile__foot{padding-bottom:84px}
}
/* Step396: LOG OUT lives at the end of the scroll body,
   not as a sticky bar under it - the bar covered the
   AVATAR section while scrolling on wide. It is
   re-appended after every render (loading/error/profile)
   so sign-out stays reachable in every state. */
.px.p3d-profile .p3d-profile__foot{position:static;
 flex:none;width:100%;box-sizing:border-box;
 padding:14px 0 8px;margin-top:6px}
.px.p3d-profile .p3d-profile__logout{width:100%}
@media (prefers-reduced-motion:reduce){
 .px.p3d-profile .pbd>*,.px .p3d-profile__action{animation:none!important;transition:none!important}}
/* Step398 (live wide clip, head cb03c7af): badge/avatar
   grids inside the centred 560 wide column carried fixed
   max-widths (560/460) and auto-fill mins, so a live-only
   narrowing could push the last card past the column
   edge. Bound every grid/cell to the column with
   minmax(0,1fr)-style tracks; design order, featured
   3-card shelf, in-flow logout and topbar unchanged. */
.px.p3d-profile .p3d-badges__shelf{
 width:100%;max-width:100%;min-width:0;box-sizing:border-box}
.px.p3d-profile .p3d-badges__grid{
 width:100%;max-width:min(560px,100%);min-width:0;
 box-sizing:border-box}
.px.p3d-profile .p3d-avatars__grid{
 width:100%;max-width:min(460px,100%);min-width:0;
 box-sizing:border-box}
.px.p3d-profile .p3d-badges__grid{
 grid-template-columns:repeat(auto-fill,minmax(min(76px,100%),1fr))}
.px.p3d-profile .p3d-avatars__grid{
 grid-template-columns:repeat(auto-fill,minmax(min(52px,100%),1fr))}
.px.p3d-profile .p3d-badges__cell,
.px.p3d-profile .p3d-avatars__cell,
.px.p3d-profile .p3d-badges__slot{
 min-width:0;max-width:100%;box-sizing:border-box}
.px.p3d-profile .p3d-badges__name{
 min-width:0;max-width:100%;overflow-wrap:anywhere}
.px.p3d-profile [data-profile-section]>*{
 min-width:0;max-width:100%;box-sizing:border-box}
.px.p3d-profile .sec{min-width:0;max-width:100%}
.px.p3d-profile .sec .h{min-width:0;white-space:normal;
 overflow-wrap:anywhere}
/* Step399 (live wide FAIL, head 031bdb2c): the embedded
   CueShop carries its standalone >=700 two-column layout
   (401px hero + 1fr groups, 480px at >=1400) into the
   Profile's centred 560 column, so YOURS/SHOP/EARNED
   were squeezed into the leftover strip (115px at
   1024, 61px at 1366, 0px at >=1440 - headings wrapped
   vertically, cards clipped to slivers). The section
   also shrink-wrapped: Step353's align-items:start
   survives Step382's flex column, and unlike the other
   sections .p3d-cues had no width/stretch rule.
   Scoped to the Profile embed only: section takes the
   full column width and the cue columns stack (hero,
   then YOURS/SHOP/EARNED full-width rows) at >=700,
   which also un-squeezes landscape. Portrait <700,
   design order, featured shelf, in-flow logout,
   topbar and standalone Shop are untouched. */
.px.p3d-profile .p3d-cues{
 width:100%;max-width:100%;min-width:0;
 align-self:stretch;box-sizing:border-box}
@media (min-width:700px){
 .px.p3d-profile .p3d-cues .b353-cue-cols{
  display:flex;flex-direction:column;gap:8px;
  width:100%;min-width:0;box-sizing:border-box}
 .px.p3d-profile .p3d-cues .b353-cue-col{
  width:100%;max-width:100%;min-width:0;
  box-sizing:border-box}
 .px.p3d-profile .p3d-cues .p3d-cues__grid{
  display:flex;flex-direction:column;gap:6px;
  width:100%;min-width:0;box-sizing:border-box}
 .px.p3d-profile .p3d-cues .p3d-cue{
  width:100%;max-width:100%;min-width:0;
  box-sizing:border-box}
}
/* Step433C cycle7 (FinalProfileP): portrait pitch
   compact so the 3rd LAST MATCHES row clears the
   dock (was half-clipped); design shows rows whole. */
@media (orientation:portrait){
 .px.p3d-profile .pbd{gap:7px}
 .px.p3d-profile .two,.px.p3d-profile .two>.c{gap:7px}
 .px .p3d-profile__identity{padding:11px 15px}
 .px .p3d-profile__season{padding:11px 15px;gap:5px}
 .px .p3d-profile__tier-chip{min-height:40px;padding:6px 4px}
 .px [data-profile-section="stats"] .st{padding:6px}
 .px .p3d-profile__action{min-height:60px;height:60px}
 .px .p3d-history__row{min-height:44px;padding:7px 12px}
}

/* Step442C cycle13 (FinalProfileP/L): UID copy row was
   the only sub-28px target in batch C (h20 P+L). Pad the
   hit area to 32px, negative margin keeps identity pitch. */
.px .p3d-profile__uid{min-height:44px;padding:6px 4px;
 margin:-6px -4px;box-sizing:border-box;align-items:center}
@media (orientation:landscape) and (max-height:560px){
 .px .p3d-profile__uid{width:100%}
 .px .p3d-profile__uid-text{max-width:none}
}
@media (orientation:landscape) and (max-height:560px){
 #app .px .p3d-profile__uid{width:100%!important;
  justify-content:center}
 #app .px .p3d-profile__uid-text{flex:none;
  max-width:none!important}
}

/* Step455D: portrait marketing tiles clipped ("OWN YOU...",
   "Your sta..."). Wider text column + smaller founding
   label in portrait only; landscape already fits whole. */
@media (orientation:portrait){
 .px .p3d-profile__action{grid-template-columns:20px minmax(0,1fr);
  column-gap:6px;padding:10px 8px}
 .px .p3d-profile__action-fallback,
 .px .p3d-profile__action-fallback svg{width:20px;height:20px}
 .px .p3d-profile__action[data-nav="founding-table"] .h{
  font-size:12.5px;letter-spacing:0}
 .px .p3d-profile__action .t{font-size:11px}
}
/* Step443C cycle14 (FinalProfileL): 2nd LAST MATCHES
   row sat half under the PLAY dock (design: both rows
   whole). Compact L right-column pitch only. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-profile .pbd{row-gap:5px}
 .px.p3d-profile [data-profile-section="stats"] .st{padding:4px 6px}
 .px.p3d-profile .p3d-profile__action{min-height:46px;height:46px}
 .px.p3d-profile .p3d-history__row{min-height:40px;padding:5px 12px}
}
/* Step458C native depth + tile labels: the tile also
   carries .c (flex column, same specificity as the
   action grid rule), so cascade order made it a flex
   column and title/sub flex-shrank to height 0 -
   icon-only tiles, labels in DOM but invisible. The
   higher-specificity grid below always wins; fallback
   icon and brand img share cell 1, explicit rows keep
   labels whole in every load state. Cards get inset
   highlight + drop shadow; avatar ring; press spring. */
.px.p3d-profile .p3d-profile__action{display:grid}
.px .p3d-profile__action>img,
.px .p3d-profile__action-fallback,
.px .p3d-profile__action-gear{
 grid-column:1;grid-row:1/3;align-self:center}
.px .p3d-profile__action .h{grid-row:1}
.px .p3d-profile__action .t{grid-row:2}
.px.p3d-profile .p3d-profile__identity,
.px.p3d-profile .p3d-profile__season,
.px .p3d-profile__action,
.px [data-profile-section="stats"] .p3d-stats,
.px .p3d-history__row,
.px .p3d-badges__cell,.px .p3d-badges__slot,
.px .p3d-avatars__cell{
 box-shadow:inset 0 1px 0 rgba(255,255,255,.07),
  0 10px 24px rgba(0,0,0,.45)}
.px .p3d-profile__identity .avw{
 box-shadow:0 0 0 2px rgba(198,255,90,.75),
  0 8px 20px rgba(0,0,0,.55)}
.px .p3d-badges__cell,.px .p3d-avatars__cell{
 transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.px .p3d-badges__cell:active,.px .p3d-avatars__cell:active{
 transform:scale(.96);transition-duration:.06s}
@media (prefers-reduced-motion:reduce){
 .px .p3d-badges__cell,.px .p3d-avatars__cell{
  transition:none!important}}
/* Step458C portrait tiles: labels whole, no ellipsis
   subs (Share li.../Your st... at 390px). Slimmer icon
   column/padding, smaller title, sub may wrap. */
@media (orientation:portrait){
 .px.p3d-profile .p3d-profile__action{
  grid-template-columns:18px minmax(0,1fr);
  column-gap:5px;padding:8px 6px}
 .px.p3d-profile .p3d-profile__action .h{font-size:13px}
 .px.p3d-profile .p3d-profile__action[data-nav="founding-table"] .h{
  font-size:11.5px}
 .px.p3d-profile .p3d-profile__action .t{
  font-size:11px;white-space:normal;line-height:1.1}
}
/* Step459B small portrait (360px): OWN YOUR TA... ellipsised
   and WALLET sub broke mid-phrase. Slimmer icon/padding +
   smaller title/sub so every tile label reads whole. */
@media (orientation:portrait) and (max-width:400px){
 .px.p3d-profile .p3d-profile__action{
  grid-template-columns:16px minmax(0,1fr);
  column-gap:4px;padding:7px 5px}
 .px.p3d-profile .p3d-profile__action .h{font-size:12px}
 .px.p3d-profile .p3d-profile__action[data-nav="founding-table"] .h{
  font-size:11px;letter-spacing:0}
 .px.p3d-profile .p3d-profile__action .t{font-size:11px}
}

/* Step460G FINAL ratio rule: PC/desktop-site Profile is
   landscape ratio full-width - identity+season left rail,
   stats/tiles/matches right column filling the viewport
   (Step382 centred 560 phone column superseded; it left
   ~70% black void at 1600/1920). Phone portrait stack
   and rotated-phone portrait column are untouched. */
@media (min-width:900px){
 .px.p3d-profile{font-size:13px!important;align-items:stretch}
 .px.p3d-profile .pt{width:100%;margin:0}
 .px.p3d-profile .ptop,.px.p3d-profile .ptitle{
  padding-left:clamp(18px,3vw,48px);
  padding-right:clamp(18px,3vw,48px)}
 .px.p3d-profile .pbd{display:grid!important;width:100%;
  margin:0;align-items:start;column-gap:18px;row-gap:12px;
  grid-template-columns:minmax(360px,440px) minmax(0,1fr);
  padding:16px clamp(18px,3vw,48px) 96px;overflow-y:auto}
 .px.p3d-profile .pbd>.two,.px.p3d-profile .pbd>.two>.c{
  display:contents!important}
 .px.p3d-profile [data-profile-section="identity"]{
  grid-column:1;grid-row:1}
 .px.p3d-profile [data-profile-section="season-pass"]{
  grid-column:1;grid-row:2}
 .px.p3d-profile [data-profile-section="stats"]{
  grid-column:2;grid-row:1}
 .px.p3d-profile [data-profile-section="tiles"]{
  grid-column:2;grid-row:2}
 .px.p3d-profile [data-profile-section="last-matches"]{
  grid-column:2;grid-row:3}
 .px.p3d-profile .pbd>:not(.two){grid-column:2}
 .px.p3d-profile [data-profile-section]{
  min-width:0;max-width:100%}
 .px.p3d-profile .p3d-profile__name{font-size:30px!important;
  white-space:normal;overflow-wrap:anywhere}
 .px.p3d-profile .p3d-badges__grid,
 .px.p3d-profile .p3d-avatars__grid{max-width:100%}
 .px.p3d-profile .p3d-profile__foot{grid-column:1/-1;
  width:100%;padding:14px 0 8px}
}

/* Step460N (Sir live: Profile still narrow 560 + dock
   overflow): G widened only the top grid at >=900 and
   was never merged/deployed, so live kept Step382's
   centred 560 column. Even with G, every section below
   LAST MATCHES (more-stats/badges/avatars/cues/rewards/
   logout) was pinned to the right column by
   .pbd>:not(.two){grid-column:2} - which also outranked
   the foot's 1/-1 - leaving the left ~440px a black
   void for the whole lower page, and badge/avatar grids
   stayed capped at 560/460 inside it. N: explicit
   no-cap full width on root/header/body, lower sections
   span both columns, grids uncapped, embedded cues use
   the wide two-column layout again. Phone portrait and
   rotated-phone landscape (<900) untouched. */
@media (min-width:900px){
 .px.p3d-profile{width:100%;max-width:none}
 .px.p3d-profile .pt,.px.p3d-profile .pbd{
  width:100%;max-width:none;box-sizing:border-box}
 .px.p3d-profile .pbd>:not(.two):not([data-profile-section]),
 .px.p3d-profile .pbd>[data-profile-section="extra-stats"]{
  grid-column:1/-1;min-width:0;max-width:100%}
 .px.p3d-profile .pbd>.p3d-profile__foot{
  grid-column:1/-1;width:100%;max-width:none}
 .px.p3d-profile .p3d-badges__grid,
 .px.p3d-profile .p3d-avatars__grid{
  width:100%;max-width:none}
 .px.p3d-profile .p3d-cues .b353-cue-cols{
  display:grid;grid-template-columns:minmax(320px,420px)
   minmax(0,1fr);gap:14px;align-items:start}
 .px.p3d-profile .p3d-cues .p3d-cues__grid{
  display:grid;gap:8px;
  grid-template-columns:repeat(auto-fill,minmax(330px,1fr))}
}

`;

function ensureStyle(doc) {

    if (doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

/** First letter of a username. No upload, no external storage. */
export function initialFor(username) {

    if (typeof username !== "string" || !username.trim()) {
        return "?";
    }

    return username.trim().charAt(0).toUpperCase();

}

/** "24 Aug" - short, local, and never a raw timestamp. */
function shortDate(value) {

    if (!value) {
        return "";
    }

    const d = new Date(value);

    if (Number.isNaN(d.getTime())) {
        return "";
    }

    return d.toLocaleDateString(undefined, {
        day: "numeric", month: "short"
    });

}

const signed = (n) =>
    Number.isFinite(n) ? (n > 0 ? `+${n}` : String(n)) : "—";

export default class ProfileView {

    /**
     * @param {object} options
     * @param {object} options.profileClient - getMyProfile/getHistory
     * @param {Function} [options.onBack]
     * @param {Function} [options.onLogout] - the shell signs out
     * @param {object} [options.cuesClient] - the cue shop's client;
     *   without it the profile has no CUES section
     * @param {object} [options.rewardsClient] - the rewards view's
     *   client (me / claimDaily / purchaseBoard); without it the
     *   profile has no REWARDS section
     * @param {Function} [options.onCueEquipped] - (skinId) the cue in use changed
     * @param {Function} [options.onBoardEquipped] - (designId) board skin changed
     * @param {Function} [options.onCuePurchased] - the balance changed
     * @param {Function} [options.onAvatarChanged] - (avatarId|null) saved by the server
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            profileClient = null,
            onBack = null,
            onLogout = null,
            cuesClient = null,
            rewardsClient = null,
            onCueEquipped = null,
            onBoardEquipped = null,
            onCuePurchased = null,
            onAvatarChanged = null,
            onBuyAvatar = null,
            onNavigate = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.profileClient = profileClient;
        this.onBack = onBack;
        this.onLogout = onLogout;
        this.doc = doc;

        this.profile = null;
        this.play = null;
        this.history = [];

        // Badges + avatar ownership (plan §3/§4), beside the
        // profile in GET /api/profile/me. Null when the
        // server did not send it: the shelf is empty and the
        // picker shows the default-free twelve as owned.
        this.cosmetics = null;
        this.badgeMessage = "";
        this.badgeSaving = false;
        this.badgeButtons = {};

        // "idle" | "loading" | "ready" | "error"
        this.state = "idle";

        this._pending = null;

        this.element = null;

        // The avatar picker (2026-12-08): closed until asked for.
        this.onAvatarChanged = onAvatarChanged;
        this.onBuyAvatar = onBuyAvatar;
        this.onNavigate = onNavigate;
        this.avatarPickerOpen = false;
        this.avatarSaving = false;
        this.avatarMessage = "";
        this.avatarButtons = {};

        // The cue shop (2026-12-08): its own component with its own
        // requests, so the profile loads whether or not it does.
        this.cueShop = cuesClient && this.doc
            ? new CueShop({
                cuesClient,
                onEquipped: onCueEquipped,
                onPurchased: onCuePurchased,
                purchasesEnabled: false,
                document: this.doc
            })
            : null;

        // The rewards section (2026-12-12, plan §12/§13): same
        // pattern — its own component, its own requests.
        this.rewardsView = rewardsClient && this.doc
            ? new RewardsView({
                rewardsClient,
                onBoardEquipped,
                // Step421D1: Rewards header back returns to
                // the profile top (its section home).
                onBack: () => {
                    if (this.bodyEl &&
                            typeof this.bodyEl.scrollTo ===
                                "function") {
                        this.bodyEl.scrollTo({ top: 0,
                            behavior: "smooth" });
                    }
                },
                purchasesEnabled: false,
                document: this.doc
            })
            : null;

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

        // Wave 26 B8 page chrome: Back, Profile, Demo, wallet pill.
        this._page = protoPage(this.doc, {
            title: "Profile",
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
        this.element.className += " p3d-profile";
        this.backButton = this._page.backButton;
        this.bodyEl = this._page.body;
        this.bodyEl.className += " p3d-profile__body";

        // Account: LOG OUT, outside the replaced body so a player
        // can sign out while loading or failed.
        this.footEl = el("div", "r p3d-profile__foot");
        this.logoutButton = el(
            "button", "b d p3d-btn p3d-btn--danger p3d-profile__logout",
            "LOG OUT");
        this.logoutButton.type = "button";
        this.logoutButton.addEventListener("click", () => {
            if (typeof this.onLogout === "function") {
                this.onLogout();
            }
        });
        this.footEl.appendChild(this.logoutButton);
        // Step396: foot goes in the scroll body (see CSS);
        // _appendFoot() re-attaches it after each render.

        this._renderLoading();

    }

    /** Money rails from the shell; OFF = BUY\u00b7SOON. */
    setMoneyRails(rails) {
        this.moneyRails = normalizeMoneyRails(rails);
        if (this._page &&
                typeof this._page.setMoneyRails ===
                    "function") {
            this._page.setMoneyRails(this.moneyRails);
        }
        if (this.walletTileSubEl) {
            this.walletTileSubEl.textContent =
                this._walletTileSub();
        }
        const open = Boolean(rails &&
            rails.depositsEnabled === true);
        if (this.cueShop &&
                typeof this.cueShop.setPurchasesEnabled ===
                    "function") {
            this.cueShop.setPurchasesEnabled(open);
        }
        if (this.rewardsView &&
                typeof this.rewardsView
                    .setPurchasesEnabled === "function") {
            this.rewardsView.setPurchasesEnabled(open);
        }
    }

    /** Wallet pill figures from the shell (server text). */
    setBalances(balances = {}) {
        this._balances = balances || {};
        if (this._page) this._page.setBalances(balances);
        if (this.rewardsView &&
                typeof this.rewardsView.setBalanceText ===
                    "function") {
            this.rewardsView.setBalanceText(
                typeof balances.usdt === "string" &&
                    balances.usdt.includes("USDT") &&
                    !balances.usdt.startsWith("\u2014")
                    ? balances.usdt : null);
        }
        if (this.walletTileSubEl) {
            this.walletTileSubEl.textContent =
                this._walletTileSub();
        }
    }

    _walletTileSub() {
        // Step506 (11): the shell hands over a bare figure
        // ("12.40", unit stripped in main3d) - the tile must
        // put the USDT unit back, and must not say "deposit
        // soon" while the sandbox test deposit rail is open.
        const usdt = this._balances && this._balances.usdt;
        const clean = typeof usdt === "string"
            ? usdt.replace(/^\u2014\s*/, "").trim() : "";
        const known = clean && clean !== "USDT" &&
            /\d/.test(clean);
        const amount = known
            ? (/USDT\s*$/i.test(clean)
                ? clean : `${clean} USDT`)
            : "\u2014 USDT";
        if (sandboxDepositOpen(this.moneyRails)) {
            return `${amount} \u00b7 sandbox test funds`;
        }
        if (this.moneyRails &&
                this.moneyRails.depositsEnabled === true) {
            return amount;
        }
        return known
            ? `${amount} \u00b7 deposit soon`
            : "USDT \u00b7 deposit soon";
    }

    /**
     * Wave 24-B: CUES / FREE REWARDS home icons land here -
     * scroll the named section into view once rendered.
     * Unknown sections are a no-op (profile top).
     */
    openSection(name) {
        const target = name === "cues"
            ? (this.cueShop && this.cueShop.element)
            : name === "rewards"
                ? (this.rewardsView && this.rewardsView.element)
                : null;
        if (target && typeof target.scrollIntoView === "function") {
            target.scrollIntoView({ behavior: "smooth",
                block: "start" });
        }
        return Boolean(target);
    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    // Step452C: _render/_renderLoading rebuild bodyEl -
    // a focused tile/EDIT/avatar control fell to BODY on
    // refresh and on avatar toggle/choose (probe P+L),
    // and the page scroll clamped. Capture the focused
    // control's label + scroll, restore the rebuilt
    // equivalent (CHANGE AVATAR <-> DONE swap included).
    _captureBodyFocus() {
        if (this.bodyEl &&
                Number.isFinite(this.bodyEl.scrollTop) &&
                this.bodyEl.scrollTop > 0) {
            this._pendingScrollTop = this.bodyEl.scrollTop;
        }
        const a = this.doc?.activeElement;
        if (!a || a === this.doc.body || !this.bodyEl ||
                !this.bodyEl.contains?.(a)) {
            return this._pendingFocusKey || null;
        }
        return a.getAttribute?.("aria-label") ||
            (a.textContent || "").replace(/\s+/g, " ")
                .trim() || this._pendingFocusKey || null;
    }

    _restoreBodyFocus(key) {
        if (this.bodyEl &&
                Number.isFinite(this._pendingScrollTop) &&
                this._pendingScrollTop > 0 &&
                this.bodyEl.scrollTop !==
                    this._pendingScrollTop) {
            this.bodyEl.scrollTop =
                this._pendingScrollTop;
        }
        if (!key || !this.bodyEl?.querySelectorAll) return;
        const active = this.doc?.activeElement;
        if (active && active !== this.doc.body &&
                this.bodyEl.contains?.(active)) {
            this._pendingFocusKey = null;
            return;
        }
        const swapped = key === "CHANGE AVATAR" ? "DONE"
            : key === "DONE" ? "CHANGE AVATAR" : null;
        const keyOf = (n) =>
            n.getAttribute?.("aria-label") ||
            (n.textContent || "").replace(/\s+/g, " ")
                .trim();
        const target = [...this.bodyEl.querySelectorAll(
            "button")].find((n) => !n.disabled &&
            (keyOf(n) === key ||
                (swapped && keyOf(n) === swapped))) || null;
        if (target && typeof target.focus === "function") {
            this._pendingFocusKey = null;
            try { target.focus({ preventScroll: true }); }
            catch { target.focus(); }
            if (this.bodyEl &&
                    Number.isFinite(
                        this._pendingScrollTop) &&
                    this._pendingScrollTop > 0) {
                this.bodyEl.scrollTop =
                    this._pendingScrollTop;
            }
        } else {
            this._pendingFocusKey = key;
        }
    }

    _clearBody() {

        if (!this.bodyEl) {
            return;
        }

        // replaceChildren where available, manual otherwise: the
        // headless test DOM implements both.
        if (typeof this.bodyEl.replaceChildren === "function") {
            this.bodyEl.replaceChildren();
        } else {
            this.bodyEl.children = [];
        }

    }

    // --------------------------------------------------------
    // Loading
    // --------------------------------------------------------

    /**
     * Fetches the profile and the history together.
     *
     * Concurrent calls share one promise - the view is refreshed
     * on entry and again after a match, and those can overlap.
     */
    refresh() {

        if (this._pending) {
            return this._pending;
        }

        // Step453C (Sir: transition no refresh): re-entry
        // with a profile already on screen keeps those exact
        // nodes/scroll/focus while the fresh read runs -
        // no loading flash, no blank. First load (or after
        // an error) still shows loading.
        const stale = this.state === "ready" && this.profile;
        if (!stale) {
            this.state = "loading";
            this._renderLoading();
        }

        if (this.cueShop) {
            this.cueShop.refresh();
        }

        if (this.rewardsView) {
            this.rewardsView.refresh();
        }

        if (!this.profileClient) {

            this.state = "error";
            this._renderError();

            return Promise.resolve(null);

        }

        this._pending = (async () => {

            try {

                const [profileResult, historyResult] =
                    await Promise.all([
                        this.profileClient.getMyProfile(),
                        typeof this.profileClient.getHistory ===
                            "function"
                            ? this.profileClient.getHistory(10)
                            : Promise.resolve({ ok: true, history: [] })
                    ]);

                if (!profileResult || !profileResult.ok ||
                    !profileResult.profile) {

                    // Stale profile stays up on a failed
                    // re-read; only a first load errors.
                    if (!stale) {
                        this.state = "error";
                        this._renderError();
                    }

                    return null;

                }

                this.profile = profileResult.profile;

                this.cosmetics = profileResult.cosmetics &&
                    typeof profileResult.cosmetics === "object"
                    ? profileResult.cosmetics
                    : null;

                // NET RESULT (2026-12-07): the server's own sum from
                // this player's ledger, sent beside the profile by
                // GET /api/profile/me. Shown as sent; null when the
                // server did not send it, and then the cell says so.
                this.play = profileResult.play &&
                    Number.isSafeInteger(profileResult.play.netUnits)
                    ? profileResult.play
                    : null;

                // History is OPTIONAL. A profile that loaded is
                // worth showing even if the history call failed -
                // failing the whole screen over the second
                // request would be worse than an empty list.
                this.history =
                    (historyResult && historyResult.ok &&
                        Array.isArray(historyResult.history))
                        ? historyResult.history
                        : [];

                this.state = "ready";

                this._render();

                return profileResult;

            } catch {

                if (!stale) {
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

    _appendFoot() {
        if (this.footEl && this.bodyEl) {
            this.bodyEl.appendChild(this.footEl);
        }
    }

    _renderLoading() {

        this._pendingFocusKey =
            this._captureBodyFocus();
        this._clearBody();

        const el = (t, c, x) => this._el(t, c, x);

        this.bodyEl.appendChild(
            el("div", "emp p3d-empty", "Loading profile…"));
        this.bodyEl.appendChild(buildSkeleton(this.doc, { rows: 6 }));
        this._appendFoot();

    }

    _renderError() {

        this._clearBody();

        const el = (t, c, x) => this._el(t, c, x);

        const box = protoEmpty(this.doc, "cueball",
            "Unable to load profile.",
            "Check your connection and try again.");

        this.retryButton = el("button", "b s l p3d-btn", "Retry");
        this.retryButton.type = "button";

        // Step450C cycle18: RETRY focus restored on
        // re-fail (loading render drops it to BODY),
        // like Clubs Step449C.
        this.retryButton.addEventListener(
            "click", () => {
                this._retryFocus = true;
                this.refresh();
            });

        box.appendChild(this.retryButton);

        this.bodyEl.appendChild(box);
        this._appendFoot();
        this._restoreBodyFocus(
            this._captureBodyFocus());

        if (this._retryFocus) {
            this._retryFocus = false;
            this.retryButton.focus?.();
        }

    }

    // --------------------------------------------------------
    // Rendering
    // --------------------------------------------------------

    /**
     * Every field drawn is named here. Nothing iterates the
     * response, so an unexpected sensitive field cannot reach
     * the screen.
     */
    _render() {

        const focusKey = this._captureBodyFocus();
        this._clearBody();

        const p = this.profile || {};
        const el = (t, c, x) => this._el(t, c, x);

        // Step 245 (backlog A5, Step 223a pixel S1 #1): design
        // order identity -> Season Pass -> stats -> 6 tiles ->
        // last matches. The two-column top keeps identity +
        // Season Pass left and stats right on wide screens;
        // portrait collapses .two to one column, so DOM order
        // is the visual (and reading/focus) order there too.
        const two = el("div", "two");
        setVar(two, "--cols", "1fr 1.25fr");
        const left = el("div", "c");
        const right = el("div", "c");
        const identity = this._buildIdentity(p);
        identity.setAttribute?.("data-profile-section", "identity");
        left.appendChild(identity);
        // Final design (Sir, 20 Dec): Season Pass lives in
        // Profile, directly under identity.
        const seasonPass = this._buildSeasonPass(p);
        seasonPass.setAttribute?.(
            "data-profile-section", "season-pass");
        left.appendChild(seasonPass);
        const stats = this._buildStats(p, true);
        stats.setAttribute?.("data-profile-section", "stats");
        right.appendChild(stats);
        two.append(left, right);
        this.bodyEl.appendChild(two);

        if (typeof this.onNavigate === "function") {
            const tiles = this._buildActionGrid();
            tiles.setAttribute?.("data-profile-section", "tiles");
            this.bodyEl.appendChild(tiles);
            // Step 213: the dedicated Your game / All matches
            // pages (design artboards 90-103), kept directly
            // above the history they open. Rendered only when
            // navigation is wired - never dead buttons.
        }
        const history = this._buildHistory();
        if (typeof this.onNavigate === "function") {
            history.appendChild(this._buildTrustButtons());
        }
        history.setAttribute?.(
            "data-profile-section", "last-matches");
        this.bodyEl.appendChild(history);
        const extraStats = this._buildStats(p, false);
        extraStats.setAttribute?.(
            "data-profile-section", "extra-stats");
        this.bodyEl.appendChild(extraStats);

        // Everything else the profile already carried stays
        // below the design sequence: featured badges + avatar
        // picker, rank ladder, badge collection, cues, rewards.
        this.bodyEl.appendChild(this._buildFeaturedBadges(p));
        this.bodyEl.appendChild(this._buildRank(p));
        this._badgesSection = this._buildBadges(p);
        this.bodyEl.appendChild(this._badgesSection);

        if (this.cueShop && this.cueShop.element) {
            this.bodyEl.appendChild(this.cueShop.element);
        }

        if (this.rewardsView && this.rewardsView.element) {
            this.bodyEl.appendChild(this.rewardsView.element);
        }
        this._appendFoot();
        this._restoreBodyFocus(focusKey);

    }

    _buildIdentity(p) {

        const el = (t, c, x) => this._el(t, c, x);
        const block = el("div", "c");

        const card = el("div", "cut on pad c p3d-profile__identity");
        const top = el("div", "r");
        setVar(top, "--g", "1.2em");

        // Prototype AV frame; avatarEl stays the painted face.
        const avWrap = el("span", "avx");
        const avFrame = el("span", "cut avw");
        setVar(avFrame, "--s", "8.6em");
        this.avatarEl = el(
            "div", "av p3d-avatar", initialFor(p.username));
        if (p.avatar === "initials") {
            // Explicitly chosen initials (stored as "initials",
            // distinct from never-picked null = design default).
            paintAvatar(this.avatarEl, null, initialFor(p.username));
        } else if (isAvatar(p.avatar)) {
            paintAvatar(this.avatarEl, p.avatar, initialFor(p.username));
        } else {
            // Sir 20 Dec: no plain placeholder circles — the
            // design's rich player avatar (branding slot) is
            // the default face until the player picks an emblem.
            const url = slotUrl("avatar-player-you");
            if (url && this.doc) {
                const img = this.doc.createElement("img");
                img.src = url;
                img.alt = "";
                img.setAttribute?.("loading", "lazy");
                img.setAttribute?.("decoding", "async");
                img.setAttribute?.("data-brand-slot", "avatar-player-you");
                guardBrandImage(img, "avatar-player-you", this.doc);
                img.style.width = "100%";
                img.style.height = "100%";
                img.style.objectFit = "cover";
                img.style.borderRadius = "50%";
                img.style.display = "block";
                this.avatarEl.textContent = "";
                this.avatarEl.appendChild(img);
            } else {
                paintAvatar(this.avatarEl, p.avatar, initialFor(p.username));
            }
        }
        avFrame.appendChild(this.avatarEl);
        // Step445A: the equipped season frame rings the
        // avatar. p.equippedFrame is server-joined only
        // while the grant row proves ownership, and
        // paintFrame draws nothing for an unknown id - so
        // no frame here can be one the player never earned.
        // The overlay sits outside the cut frame so the
        // crown/laurel art is never clipped.
        this.avatarFrameEl = null;
        if (isFrame(p.equippedFrame)) {
            avFrame.style.position = "relative";
            const frameArt = el("span",
                "p3d-profile__avatar-frame");
            frameArt.style.position = "absolute";
            frameArt.style.inset = "-10%";
            frameArt.style.pointerEvents = "none";
            frameArt.style.zIndex = "2";
            paintFrame(frameArt, p.equippedFrame);
            this.avatarFrameEl = frameArt;
            avFrame.appendChild(frameArt);
        }
        avWrap.appendChild(avFrame);

        const level = Number.isFinite(p.level)
            ? p.level
            : XpSystem.levelForXp(p.xp);
        avWrap.appendChild(el("span", "lv", String(level)));
        top.appendChild(avWrap);

        const info = el("div", "c f1");
        setVar(info, "--g", ".6em");

        const rank = (p.rank && p.rank.rank)
            ? p.rank.rank
            : (Number.isFinite(p.rating) && p.rating > 0
                ? RankManager.rankFor(p.rating)
                : null);

        const nameRow = el("span", "r wr");
        setVar(nameRow, "--g", ".6em");
        this.nameEl = el("span", "h p3d-profile__name",
            p.username || "Player");
        setVar(this.nameEl, "--z", "3em");
        this.badgeEl = el(
            "span", "tg g p3d-profile__badge",
            rank ? `RANK ${rank.name}` : "RANK \u2014");
        // Step458C: .tg.g is a gold fill; rank.tone text
        // on it was gold-on-gold (blank pill). Dark ink
        // from the tag rule reads at every rank tone.
        nameRow.append(this.nameEl, this.badgeEl);

        this.partnerBadgeEl = null;
        const partnerLabel = partnerBadgeLabel(p);
        if (partnerLabel) {
            this.partnerBadgeEl = el(
                "span", "tg p3d-profile__partner-badge",
                partnerLabel);
            nameRow.appendChild(this.partnerBadgeEl);
        }
        info.appendChild(nameRow);

        // Step506: rating shown once here in grouped form;
        // 0/null/unknown is a dash, never "RATING 0" beside
        // a 1,000 starting rating elsewhere.
        const ratingText = Number.isFinite(p.rating) &&
                p.rating > 0
            ? Number(p.rating).toLocaleString("en-US")
            : "\u2014";
        this.metaEl = el(
            "span",
            "t sm m p3d-profile__meta",
            `LEVEL ${level}  \u00b7  RATING ${ratingText}`
        );
        info.appendChild(this.metaEl);

        // The player's own UID, visible (owner order 2026-12-11),
        // with the prototype's copy affordance.
        this.uidEl = null;
        // Step452H: 8-digit capital hex UID, same place as
        // before; stored publicUid wins, old id derives.
        const shownUid = displayUid(p.publicUid, p.id);
        if (shownUid) {
            const uid = shownUid;
            this.uidEl = el(
                "button", "r t sm m uidb p3d-profile__uid");
            this.uidEl.type = "button";
            setVar(this.uidEl, "--g", ".4em");
            this.uidEl.style.alignSelf = "flex-start";
            const uidText = el("span",
                "p3d-profile__uid-text", `UID ${uid}`);
            // Step214: setting uidEl.textContent AND appending
            // uidText rendered the UID twice. Label for
            // readers is the aria-label; visible text once.
            this.uidEl.setAttribute?.("aria-label",
                `Copy UID ${uid}`);
            const copyLabel = el("span",
                "lm p3d-profile__copy", "Copy");
            this.uidEl.append(uidText,
                svgIcon(this.doc, "copy", 13), copyLabel);
            this.uidEl.addEventListener("click", async () => {
                // Step453C: clipboard API is absent on
                // non-secure contexts - fall back to a
                // select+copy so the UID still copies, and
                // hand focus back to the UID button itself.
                let copied = false;
                try {
                    await navigator.clipboard.writeText(uid);
                    copied = true;
                } catch {
                    try {
                        const ta = this.doc.createElement(
                            "textarea");
                        ta.value = uid;
                        ta.style.position = "fixed";
                        ta.style.opacity = "0";
                        this.doc.body.appendChild(ta);
                        ta.select();
                        copied = this.doc.execCommand?.(
                            "copy") === true;
                        ta.remove();
                    } catch { copied = false; }
                }
                copyLabel.textContent = copied
                    ? "Copied" : "Copy failed";
                this.uidEl.focus?.({ preventScroll: true });
                // Tap feedback settles back to Copy.
                setTimeout(() => {
                    copyLabel.textContent = "Copy";
                }, 1600);
            });
            info.appendChild(this.uidEl);
        }

        top.appendChild(info);
        card.appendChild(top);

        // Level / XP row: lb + br flat + counts.
        const progression = p.progression ||
            XpSystem.describe(p.xp || 0);
        const xpRow = el("div", "r");
        setVar(xpRow, "--g", ".7em");
        const bar = el("span", "br flat f1 p3d-bar");
        setVar(bar, "--v",
            `${Math.round((progression.progress || 0) * 100)}%`);
        this.xpFillEl = el("i", "p3d-bar__fill");
        this.xpFillEl.style.width =
            `${Math.round((progression.progress || 0) * 100)}%`;
        bar.appendChild(this.xpFillEl);
        this.xpLabelEl = el(
            "span",
            "t sm m",
            progression.levelSpan
                ? `${progression.intoLevel} / ${progression.levelSpan}`
                : `${progression.xp ?? 0}`
        );
        xpRow.append(el("span", "lb", `Level ${level}`),
            bar, this.xpLabelEl);
        xpRow.className += " p3d-profile__xp";
        info.appendChild(xpRow);
        block.appendChild(card);

        return block;

    }

    /**
     * Featured badges shelf + avatar picker. Step 245: moved
     * out of the identity block so Season Pass follows identity
     * directly (design order); content and handlers unchanged.
     */
    _buildFeaturedBadges(p) {

        const el = (t, c, x) => this._el(t, c, x);
        const block = el("div", "c p3d-badges__featured");

        // Featured badges: sec + Edit + three-card shelf.
        const edit = el("button", "b s q", "Edit");
        edit.type = "button";
        edit.addEventListener("click", () => {
            if (typeof this.onNavigate === "function") {
                this.onNavigate("shop-badges");
            } else if (this._badgesSection &&
                typeof this._badgesSection.scrollIntoView ===
                    "function") {
                this._badgesSection.scrollIntoView(
                    { behavior: "smooth", block: "start" });
            }
        });
        block.appendChild(
            protoSec(this.doc, "Featured badges", edit));

        this.shelfEl = el("div", "p3d-badges__shelf");
        setVar(this.shelfEl, "--m", "9.5em");
        setVar(this.shelfEl, "--g", ".6em");
        const featured = this._featuredBadgeIds();
        const ownedById = new Map(
            this._ownedBadges().map((b) => [b.id, b]));
        for (let slot = 0; slot < 3; slot += 1) {
            const badgeId = featured[slot] || null;
            const cell = el("div",
                "cut pad c ce p3d-badges__slot" +
                (badgeId ? " p3d-badges__slot--filled" : ""));
            setVar(cell, "--g", ".5em");
            if (badgeId) {
                paintBadge(cell, badgeId);
                const owned = ownedById.get(badgeId);
                if (owned) {
                    const nm = el("span", "h", owned.name);
                    setVar(nm, "--z", "1.35em");
                    cell.append(nm, protoTag(this.doc,
                        owned.rarity,
                        owned.rarity === "legendary" ? "g" : "k"));
                }
            } else {
                cell.appendChild(el("span", "t sm m", "Empty slot"));
            }
            this.shelfEl.appendChild(cell);
        }
        block.appendChild(this.shelfEl);

        // Avatar picker (toggle preserved; proto row of emblems).
        if (this.profileClient &&
            typeof this.profileClient.updateProfile === "function") {
            block.appendChild(this._buildAvatarPicker(p));
        }

        return block;

    }

    /**
     * CHANGE AVATAR, and under it the emblems plus "initials".
     * The original twelve are free for everyone; earnable
     * avatars the player does not own are shown locked with
     * how to earn them (plan §4). A tap asks the server to
     * store the id (PATCH /api/profile/me, ownership-checked
     * there); the avatar on screen changes when the server
     * says it did.
     */
    _buildAvatarPicker(p) {

        const el = (t, c, x) => this._el(t, c, x);

        const box = el("div", "c p3d-avatars");
        box.setAttribute("id", "avpick");
        box.appendChild(protoSec(this.doc, "Avatar"));

        this.avatarToggle = el("button", "b s q p3d-btn p3d-btn--secondary p3d-avatars__toggle",
            this.avatarPickerOpen ? "DONE" : "CHANGE AVATAR");
        this.avatarToggle.type = "button";
        this.avatarToggle.addEventListener("click", () => {
            this.avatarPickerOpen = !this.avatarPickerOpen;
            this.avatarMessage = "";
            this._render();
        });

        box.appendChild(this.avatarToggle);

        this.avatarButtons = {};

        if (!this.avatarPickerOpen) {
            return box;
        }

        const current = isAvatar(p.avatar) ? p.avatar : null; // "initials" and null both select the initials choice
        const grid = el("div", "r wr p3d-avatars__grid");
        setVar(grid, "--g", ".6em");

        // Ownership per avatar (plan §4): the server's
        // cosmetics payload when it sent one; otherwise the
        // default-free twelve are owned and the rest locked.
        const ownership = new Map(
            (this.cosmetics && Array.isArray(this.cosmetics.avatars)
                ? this.cosmetics.avatars
                : []).map((a) => [a.id, a]));

        const add = (id, label, paint, state = null) => {

            const locked = Boolean(state && !state.owned);
            const button = el("button", "cut avw p3d-avatars__choice" +
                (current === id ? " p3d-avatars__choice--on" : "") +
                (locked ? " p3d-avatars__choice--locked" : ""));

            button.type = "button";
            setVar(button, "--s", "5.4em");
            if (current === id) {
                button.style.filter =
                    "drop-shadow(0 0 .6em var(--li))";
            } else if (locked) {
                button.style.opacity = ".5";
            }
            // Locked avatars stay tappable: the tap opens
            // the honest BUY·SOON / how-to-earn page
            // instead of a dead disabled button.
            button.disabled = this.avatarSaving;
            button.setAttribute("aria-label", locked
                ? `${label} — locked. ${state.howToEarn}`
                : label);
            button.setAttribute("aria-pressed", current === id ? "true" : "false");
            paint(button);
            button.addEventListener("click", () => {
                if (locked &&
                    typeof this.onBuyAvatar === "function") {
                    this.onBuyAvatar(id);
                    return;
                }
                this.chooseAvatar(id);
            });

            this.avatarButtons[id === null ? "initials" : id] = button;

            // Locked-and-explained, never locked-and-silent:
            // the how-to-earn line sits under the emblem, and
            // an owned seasonal avatar keeps its season stamp.
            const caption = locked
                ? state.howToEarn
                : (state && state.seasonId
                    ? `Season ${state.seasonId}`
                    : null);

            if (caption) {

                const cell = el("div", "p3d-avatars__cell");
                cell.appendChild(button);
                cell.appendChild(
                    el("div", "p3d-avatars__how", caption));
                grid.appendChild(cell);

            } else {
                grid.appendChild(button);
            }

        };

        add(null, "Use my initial", (button) => {
            button.textContent = initialFor(p.username);
        });

        for (const id of AVATAR_IDS) {

            const state = ownership.get(id) || {
                owned: AVATARS[id].tier === "default",
                howToEarn: AVATARS[id].howToEarn,
                seasonId: null
            };

            add(id, AVATARS[id].name,
                (button) => paintAvatar(button, id), state);

        }

        box.appendChild(grid);

        box.appendChild(el("span", "t sm m",
            "Faded avatars are earned, not bought. " +
            "Tap one to see how to earn it."));
        this.avatarMessageEl = el("div", "t sm p3d-avatars__message", this.avatarMessage);
        this.avatarMessageEl.setAttribute("role", "status");

        box.appendChild(this.avatarMessageEl);

        return box;

    }

    /**
     * Saves an avatar choice. `id` is one of AVATAR_IDS, or null for
     * initials. Never throws.
     */
    async chooseAvatar(id) {

        if (this.avatarSaving || !this.profile ||
            (id !== null && !isAvatar(id))) {
            return;
        }

        const current = isAvatar(this.profile.avatar) ? this.profile.avatar : null;

        // Initials already chosen explicitly: re-tapping sends
        // nothing. (Null = never picked, design default, so
        // choosing initials from there still saves.)
        if (current === id && (id !== null || this.profile.avatar === "initials")) {
            return;
        }

        // Locked here, refused there too: never send an
        // avatar the player has not earned; say how to earn it.
        if (id !== null && !this._avatarOwned(id)) {

            this.avatarMessage = AVATARS[id].howToEarn;
            this._render();
            return;

        }

        this.avatarSaving = true;
        this.avatarMessage = "Saving…";
        this._render();

        let result = null;

        try {
            result = await this.profileClient.updateProfile({ avatar: id === null ? "initials" : id });
        } catch {
            result = null;
        }

        this.avatarSaving = false;

        if (result && result.ok) {

            // What the server stored, not what was tapped.
            const saved = result.profile && typeof result.profile === "object" &&
                    result.profile.avatar !== undefined
                ? result.profile.avatar
                : (id === null ? "initials" : id);

            this.profile = { ...this.profile, avatar: saved };
            this.avatarMessage = "Saved.";

            if (typeof this.onAvatarChanged === "function") {
                this.onAvatarChanged(saved);
            }

        } else {
            // The server's reason when it sent one (an unowned
            // avatar's how-to-earn), never a bare failure.
            this.avatarMessage = (result && result.message) ||
                "Couldn't save your avatar. Try again.";
        }

        this._render();

    }

    /** Featured badge ids in shelf order, from the payload. */
    _featuredBadgeIds() {

        if (this.cosmetics &&
            Array.isArray(this.cosmetics.featuredBadges)) {
            return this.cosmetics.featuredBadges.slice(0, 3);
        }

        return [];

    }

    /**
     * Owned badges from the payload, in catalogue sequence
     * (Step395): level 10 -> 100, season Bronze -> Diamond,
     * box Rack -> Eight. Seasonal stamped ids sort by their
     * template. Unknown ids keep payload order at the end.
     */
    _ownedBadges() {

        const owned = this.cosmetics &&
            Array.isArray(this.cosmetics.badges)
            ? this.cosmetics.badges
            : [];
        const rank = (badge) => {
            const id = badge && typeof badge.id === "string"
                ? badge.id : "";
            const direct = BADGE_IDS.indexOf(id);
            if (direct >= 0) return direct;
            const template = BADGE_IDS.find((tid) =>
                id.startsWith(`${tid}-`));
            return template
                ? BADGE_IDS.indexOf(template)
                : BADGE_IDS.length;
        };
        return [...owned].sort((a, b) => rank(a) - rank(b));

    }

    /** May the player wear this avatar, per the payload? */
    _avatarOwned(id) {

        if (!isAvatar(id)) {
            return false;
        }

        if (AVATARS[id].tier === "default") {
            return true;
        }

        const entry = this.cosmetics &&
            Array.isArray(this.cosmetics.avatars)
            ? this.cosmetics.avatars.find((a) => a.id === id)
            : null;

        return Boolean(entry && entry.owned);

    }

    /**
     * The badge collection (plan §3): every owned badge with
     * its rarity, tap to feature/unfeature on the shelf
     * (up to three). The server validates ownership again on
     * PATCH; the shelf on screen changes when it answers.
     */
    _buildBadges(p) {

        const el = (t, c, x) => this._el(t, c, x);

        const section = el("div", "c p3d-section");

        section.appendChild(protoSec(this.doc, "BADGES"));

        const owned = this._ownedBadges();
        const featured = this._featuredBadgeIds();

        this.badgeButtons = {};

        if (owned.length === 0) {

            const empty = protoEmpty(this.doc, "crest",
                "NO BADGES YET",
                "Earn badges from mystery and weekly boxes, " +
                "season finishes, and level milestones " +
                "(every 10 levels).");

            section.appendChild(empty);

            return section;

        }

        const grid = el("div", "gd2 p3d-badges__grid");
        setVar(grid, "--m", "12em");

        for (const badge of owned) {

            const isFeatured = featured.includes(badge.id);

            const cell = el("button", "cut pad c ce p3d-badges__cell" +
                (isFeatured ? " on p3d-badges__cell--featured" : ""));
            setVar(cell, "--g", ".5em");
            cell.style.width = "100%";

            cell.type = "button";
            cell.disabled = this.badgeSaving;
            cell.setAttribute("aria-pressed",
                isFeatured ? "true" : "false");
            cell.setAttribute("aria-label",
                `${badge.name} (${badge.rarity})` +
                (isFeatured ? " — featured" : ""));

            const art = el("div", "p3d-badges__art");
            art.style.width = "4.6em";
            art.style.height = "4.6em";
            paintBadge(art, badge.id);
            cell.appendChild(art);

            const badgeName = el("span", "h p3d-badges__name",
                badge.name);
            setVar(badgeName, "--z", "1.35em");
            cell.appendChild(badgeName);
            cell.appendChild(protoTag(this.doc,
                badge.seasonId
                    ? `${badge.rarity} · ${badge.seasonId}`
                    : badge.rarity,
                badge.rarity === "legendary" ? "g"
                    : badge.rarity === "common" ? "m" : "k"));

            cell.addEventListener("click",
                () => this.toggleFeaturedBadge(badge.id));

            this.badgeButtons[badge.id] = cell;
            grid.appendChild(cell);

        }

        section.appendChild(grid);

        this.badgeMessageEl = el(
            "div", "t sm p3d-badges__message", this.badgeMessage);
        this.badgeMessageEl.setAttribute("role", "status");
        section.appendChild(this.badgeMessageEl);

        return section;

    }

    /**
     * Features or unfeatures one owned badge. Never throws;
     * the shelf changes only when the server confirms.
     */
    async toggleFeaturedBadge(badgeId) {

        if (this.badgeSaving || !this.profileClient ||
            typeof this.profileClient.updateProfile !== "function" ||
            !this._ownedBadges().some((b) => b.id === badgeId)) {
            return;
        }

        const featured = this._featuredBadgeIds();
        const next = featured.includes(badgeId)
            ? featured.filter((id) => id !== badgeId)
            : [...featured, badgeId];

        if (next.length > 3) {
            this.badgeMessage =
                "Your shelf holds three badges — unfeature one first.";
            this._render();
            return;
        }

        this.badgeSaving = true;
        this.badgeMessage = "Saving…";
        this._render();

        let result = null;

        try {
            result = await this.profileClient.updateProfile(
                { featuredBadges: next });
        } catch {
            result = null;
        }

        this.badgeSaving = false;

        if (result && result.ok &&
            Array.isArray(result.featuredBadges)) {

            if (!this.cosmetics) {
                this.cosmetics = { badges: [], avatars: [] };
            }

            this.cosmetics = {
                ...this.cosmetics,
                featuredBadges: result.featuredBadges,
                badges: this._ownedBadges().map((b) => ({
                    ...b,
                    featuredPosition:
                        result.featuredBadges.indexOf(b.id) >= 0
                            ? result.featuredBadges.indexOf(b.id) + 1
                            : null
                }))
            };

            this.badgeMessage = "Saved.";

        } else {
            this.badgeMessage = (result && result.message) ||
                "Couldn't update your shelf. Try again.";
        }

        this._render();

    }

    _buildRank(p) {

        const el = (t, c, x) => this._el(t, c, x);

        const section = el("div", "cut gd pad c p3d-section");

        section.appendChild(protoSec(this.doc, "CURRENT RANK"));

        // The band layout comes from RankManager - never from a
        // threshold retyped here. Step506: an unknown/0 rating
        // is a dash, never BRONZE at RATING 0 (describe(0))
        // beside the 1,000 starting rating shown elsewhere.
        const knownRating = Number.isFinite(p.rating) &&
            p.rating > 0;
        const rank = (p.rank && p.rank.rank &&
                Number.isFinite(p.rank.rating) &&
                p.rank.rating > 0)
            ? p.rank
            : knownRating
                ? RankManager.describe(p.rating) : null;

        const name = el(
            "div", "h p3d-profile__name",
            rank ? rank.rank.name : "\u2014");
        setVar(name, "--z", "2.2em");

        if (rank) name.style.color = rank.rank.tone;

        section.appendChild(name);

        const bar = el("div", "br p3d-bar");
        setVar(bar, "--v",
            `${Math.round(((rank && rank.progress) || 0) * 100)}%`);

        this.rankFillEl = el("i", "p3d-bar__fill");

        this.rankFillEl.style.width =
            `${Math.round(((rank && rank.progress) || 0) * 100)}%`;

        bar.appendChild(this.rankFillEl);

        section.appendChild(bar);

        const label = el("div", "r sb p3d-bar__label");

        label.appendChild(el("span", null, rank
            ? `RATING ${Number(rank.rating)
                .toLocaleString("en-US")}`
            : "RATING \u2014"));

        this.nextRankEl = el(
            "span",
            null,
            !rank
                ? "PLAY A RANKED MATCH"
                : rank.next
                ? `${rank.pointsToNext} TO ${rank.next.name} RANK`
                : "TOP OF THE LADDER"
        );

        label.appendChild(this.nextRankEl);

        section.appendChild(label);

        // Step466: rank ladder (8) and season tier (4) are
        // different ladders on the same rating - say so, so
        // SILVER rank beside BRONZE season tier is not read
        // as one of them being wrong.
        section.appendChild(el("div", "t sm m",
            "Rank ladder — your season tier is on " +
            "the Season Pass card."));

        return section;

    }


    /** Season Pass card (Final Profile): SEASON tier
     *  progress only - tier rewards live on Seasons.
     *  Step466: derived by seasonTierState (rating wins,
     *  same truth as Season page/modal/home). The old code
     *  painted the 8-rank ladder here, so rating 1000 read
     *  "SILVER · TIER 2 / 8 · 200 to GOLD" on Profile while
     *  Season read "BRONZE · 200 to Silver". */
    _buildSeasonPass(p) {
        const el = (t, c, x) => this._el(t, c, x);
        const seasonRating = Number.isFinite(p.rating) &&
                p.rating > 0 ? p.rating : null;
        const seasonTier = seasonTierState(
            p.season && p.season.tier, seasonRating);
        const progress = seasonRating !== null
            ? seasonTier.fraction : null;
        const card = el(
            typeof this.onNavigate === "function"
                ? "button" : "div",
            "cut on pad c p3d-profile__season");
        if (card.tagName === "BUTTON" ||
            typeof this.onNavigate === "function") {
            card.type = "button";
            card.setAttribute?.("data-nav", "seasons");
            card.setAttribute?.("aria-label",
                "Season Pass, open seasons");
            card.addEventListener("click",
                () => this.onNavigate("seasons"));
        }
        card.style.textAlign = "left";
        card.style.width = "100%";
        const head = el("span", "r sb");
        const title = el("span", "h", "SEASON PASS");
        title.style.setProperty?.("--z", "2em");
        head.appendChild(title);
        const shieldUrl = slotUrl("icon-season-pass-shield");
        if (shieldUrl) {
            const img = el("img", "p3d-profile__season-art");
            img.setAttribute?.("src", shieldUrl);
            img.setAttribute?.("alt", "");
            img.setAttribute?.("data-brand-slot",
                "icon-season-pass-shield");
            img.style.width = "7.5em";
            img.style.height = "6em";
            img.style.objectFit = "contain";
            img.setAttribute?.("loading", "lazy");
            img.setAttribute?.("decoding", "async");
            guardBrandImage(img, "icon-season-pass-shield", this.doc);
            head.appendChild(img);
        }
        card.appendChild(head);
        const tierRow = el("span", "r");
        tierRow.style.gap = ".6em";
        tierRow.append(
            el("span", "tg g", seasonTier.tier),
            el("span", "t m p3d-profile__season-tier",
                `SEASON TIER ${seasonTier.index + 1} / ` +
                `${TIER_ORDER.length}`));
        card.appendChild(tierRow);
        if (progress !== null) {
            const bar = el("span", "br flat p3d-bar");
            bar.style.display = "block";
            const fill = el("i", "p3d-bar__fill");
            fill.style.width =
                `${Math.round(progress * 100)}%`;
            bar.appendChild(fill);
            card.appendChild(bar);
        }
        card.appendChild(el("span", "t m p3d-profile__earn",
            "Earn XP from matches and the daily spin." +
            (seasonTier.nextTier &&
                Number.isFinite(seasonTier.toNext)
                ? ` ${seasonTier.toNext} rating to ` +
                    `${seasonTier.nextTier} season tier.`
                : seasonTier.nextTier ? ""
                : " Top season tier.")));
        // Step506 (11): the GOT/NOW/NEXT tier chips repeated
        // the season tier already named above (chip +
        // SEASON TIER n/4 + earn line) - removed so the card
        // states the tier and rating progress once.
        return card;
    }

    /** Final Profile action grid: real destinations only. */
    _buildActionGrid() {
        const el = (t, c, x) => this._el(t, c, x);
        const grid = el("div",
            "gd2 p3d-profile__actions");
        grid.style.setProperty?.("--m", "9.5em");
        grid.style.setProperty?.("--g", ".6em");
        this.actionButtons = {};
        const TILE_ICON_SLOTS = {
            affiliate: "icon-challenge-crossed-cues",
            shop: "avatar-doomsday-8ball",
            wallet: "icon-win-box-chest",
            "fair-play": "icon-season-pass-shield",
            limits: "icon-hourly-bonus-lightning"
            // Step427B I2: settings has no art slot - it
            // renders the shared outline gear below, not
            // the robot-practice-cpu picture.
        };
        // Step440C cycle11: Claude FinalProfile line icons,
        // shown only when the brand slot art is absent.
        // Built with createElementNS - this view never
        // writes markup strings (F4 pin).
        const TILE_FALLBACK_PATHS = {
            affiliate: [["circle", {cx:9, cy:8, r:3.2}],
                ["path", {d:"M3.5 19c.6-3 2.8-4.5 5.5-4.5" +
                    "S13.9 16 14.5 19M16 5.5a3.2 3.2 0 0 1 " +
                    "0 5.6M17.5 14.7c1.7.5 2.7 1.9 3 4.3"}]],
            shop: [["path", {d:"M4 20L17 7M14 4l6 6" +
                "M17 4l3 3M4 17l3 3"}]],
            wallet: [["rect", {x:3, y:6, width:18,
                    height:13, rx:2.5}],
                ["path", {d:"M3 10h18M16.5 15h.01"}]],
            "fair-play": [["path", {d:"M12 3l7 2.5V12c0 " +
                    "4.6-3 7.4-7 9-4-1.6-7-4.4-7-9V5.5z"}],
                ["path", {d:"M9 12l2 2 4-4.5"}]],
            limits: [["circle", {cx:12, cy:13, r:7.5}],
                ["path", {d:"M12 9.5V13l2.5 1.5" +
                    "M9.5 2.8h5"}]],
            // Step454G: passport book + founding table.
            "player-passport": [["rect", {x:5, y:3, width:14,
                    height:18, rx:2}],
                ["circle", {cx:12, cy:10, r:3}],
                ["path", {d:"M8.5 17.5c.8-1.6 2-2.4 3.5-2.4" +
                    "s2.7.8 3.5 2.4"}]],
            "founding-table": [["ellipse", {cx:12, cy:9,
                    rx:8, ry:3.5}],
                ["path", {d:"M4 9v6c0 2 3.6 3.5 8 3.5" +
                    "s8-1.5 8-3.5V9M8 18.5 6.5 21M16 18.5l1.5 2.5"}]]
        };
        const tileFallbackIcon = (id) => {
            const ns = "http://www.w3.org/2000/svg";
            if (!this.doc?.createElementNS) return null;
            const svg = this.doc.createElementNS(ns, "svg");
            svg.setAttribute("viewBox", "0 0 24 24");
            svg.setAttribute("fill", "none");
            svg.setAttribute("stroke", "currentColor");
            svg.setAttribute("stroke-width", "1.8");
            svg.setAttribute("stroke-linecap", "round");
            svg.setAttribute("stroke-linejoin", "round");
            svg.setAttribute("aria-hidden", "true");
            for (const [tag, attrs] of
                    TILE_FALLBACK_PATHS[id] || []) {
                const node =
                    this.doc.createElementNS(ns, tag);
                for (const [k, v] of Object.entries(attrs)) {
                    node.setAttribute(k, String(v));
                }
                svg.appendChild(node);
            }
            return svg;
        };
        for (const [id, label, sub] of [
            ["affiliate", "INVITE", "Share link"],
            ["player-passport", "PASSPORT", "Your stamps"],
            ["founding-table", "OWN YOUR TABLE",
                "Interest only"],
            ["shop", "CUES", "Collection"],
            ["wallet", "WALLET", null],
            ["fair-play", "FAIR PLAY", "The rules"],
            ["limits", "LIMITS", "Set limits"],
            ["settings", "SETTINGS", "Account"]
        ]) {
            const tile = el("button",
                "cut pad c p3d-profile__action");
            tile.type = "button";
            tile.setAttribute?.("data-nav", id);
            tile.style.textAlign = "left";
            tile.style.minHeight = "44px";
            const title = el("span", "h", label);
            title.style.setProperty?.("--z", "1.5em");
            const subEl = el("span", "t sm m",
                id === "wallet"
                    ? this._walletTileSub() : sub);
            if (id === "wallet") {
                this.walletTileSubEl = subEl;
            }
            const tileSlot = TILE_ICON_SLOTS[id];
            const tileUrl = tileSlot ? slotUrl(tileSlot) : null;
            if (id === "settings" && this.doc) {
                const gear = settingsGearEl(this.doc, 24);
                if (gear) {
                    gear.classList?.add(
                        "p3d-profile__action-gear");
                    gear.style.color = "#eef1e8";
                    tile.appendChild(gear);
                }
            }
            // Fallback always rendered; a loaded brand img
            // hides it, a failed/absent one leaves the design
            // line icon (guard hides broken imgs -> empty col).
            let tileFallback = null;
            if (id !== "settings" && this.doc) {
                tileFallback = this.doc.createElement("span");
                tileFallback.className =
                    "p3d-profile__action-fallback";
                tileFallback.setAttribute?.("aria-hidden",
                    "true");
                tileFallback.setAttribute?.(
                    "data-tile-fallback", id);
                const fbIcon = tileFallbackIcon(id);
                if (fbIcon) tileFallback.appendChild(fbIcon);
                tile.appendChild(tileFallback);
            }
            if (tileUrl && this.doc) {
                const img = this.doc.createElement("img");
                img.src = tileUrl;
                img.alt = "";
                img.setAttribute?.("loading", "lazy");
                img.setAttribute?.("decoding", "async");
                img.setAttribute?.("data-brand-slot", tileSlot);
                guardBrandImage(img, tileSlot, this.doc);
                img.addEventListener?.("load", () => {
                    if (tileFallback?.style) {
                        tileFallback.style.display = "none";
                    }
                });
                if (img.complete && img.naturalWidth > 0 &&
                        tileFallback?.style) {
                    tileFallback.style.display = "none";
                }
                img.addEventListener?.("error", () => {
                    if (tileFallback?.style) {
                        tileFallback.style.display = "";
                    }
                });
                img.style.width = "42px";
                img.style.height = "42px";
                img.style.objectFit = "contain";
                img.style.display = "block";
                img.style.marginBottom = "6px";
                img.style.filter =
                    "drop-shadow(0 3px 6px rgba(0,0,0,0.65))";
                tile.appendChild(img);
            }
            tile.append(title, subEl);
            tile.addEventListener("click",
                () => this.onNavigate(id));
            this.actionButtons[id] = tile;
            grid.appendChild(tile);
        }
        return grid;
    }

    _buildStats(p, primary = true) {

        const el = (t, c, x) => this._el(t, c, x);

        const section = el("div", "c p3d-section");
        section.appendChild(protoSec(this.doc,
            primary ? "STATISTICS" : "MORE STATISTICS"));

        const grid = el("div", "gd2 p3d-stats");
        setVar(grid, "--m", "10em");
        setVar(grid, "--g", ".6em");

        // Every value straight from the server; NET RESULT is
        // the server's ledger sum, never a client total.
        const cells = [
            [p.matchesPlayed ?? 0, "MATCHES", "Matches"],
            [p.wins ?? 0, "WINS", "Wins"],
            [`${p.winRate ?? 0}%`, "WIN RATE", "Win rate"],
            [p.bestStreak ?? 0, "BEST STREAK", "Best streak"],
            [this.play
                ? formatUsdt(this.play.netUnits,
                    { sign: this.play.netUnits > 0 })
                : "—", "NET RESULT", "Net result"],
            [p.losses ?? 0, "LOSSES", "Losses"],
            [p.currentStreak ?? 0, "CURRENT STREAK",
                "Current streak"],
            [formatUsdt(p.highestStakeUnits ?? 0),
                "HIGHEST STAKE", "Highest stake"]
        ];

        if (primary) this.statEls = {};
        const shown = primary ? cells.slice(0, 3)
            : cells.slice(3);
        for (const [value, label, display] of shown) {

            const cell = el("div", "st p3d-stat");
            cell.appendChild(el("span", "lb p3d-stat__label",
                display));

            const valueEl = el(
                "b", "p3d-stat__value", String(value));

            if (label === "NET RESULT" && this.play) {
                valueEl.className += this.play.netUnits > 0
                    ? " p3d-stat__value--up"
                    : (this.play.netUnits < 0
                        ? " p3d-stat__value--down"
                        : "");
            }

            cell.appendChild(valueEl);
            grid.appendChild(cell);

            this.statEls[label] = valueEl;

        }

        section.appendChild(grid);

        return section;

    }

    /** Step 213 doors to the Your game / All matches pages. */
    _buildTrustButtons() {

        const el = (t, c, x) => this._el(t, c, x);
        const row = el("div", "r p3d-profile__trust");
        this.trustButtons = {};
        for (const [id, label, cls] of [
            ["your-game", "Your game", ""],
            ["match-history", "All matches", "q"]
        ]) {
            const button = el("button",
                `b s ${cls} p3d-profile__${id}`.replace(/\s+/g, " "),
                label);
            button.type = "button";
            button.setAttribute("data-nav", id);
            button.style.minHeight = "44px";
            button.style.flex = "1 1 0";
            button.addEventListener("click",
                () => this.onNavigate(id));
            this.trustButtons[id] = button;
            row.appendChild(button);
        }
        return row;

    }

    _buildHistory() {

        const el = (t, c, x) => this._el(t, c, x);

        const section = el("div", "c p3d-section");
        section.appendChild(protoSec(this.doc, "LAST MATCHES"));

        this.historyEl = el("div", "lst p3d-history");

        if (!this.history.length) {

            this.historyEl.appendChild(protoEmpty(this.doc,
                "cueball", "NO MATCHES YET",
                "Play your first match to build your record."));
            section.appendChild(this.historyEl);
            return section;

        }

        for (const match of this.history) {
            this.historyEl.appendChild(this._buildHistoryRow(match));
        }

        section.appendChild(this.historyEl);

        return section;

    }

    _buildHistoryRow(match) {

        const el = (t, c, x) => this._el(t, c, x);

        const won = match.won === true;
        const row = el("div", "li p3d-history__row");

        const resultTag = protoTag(this.doc,
            won ? "WON" : "LOST", won ? "l" : "m");
        resultTag.className += " p3d-history__result " +
            `p3d-history__result--${won ? "win" : "loss"}`;
        row.appendChild(resultTag);
        const mid = el("span", "f1 c");
        setVar(mid, "--g", ".3em");
        mid.appendChild(el("span", "nm p3d-history__opponent",
            match.opponent ? `vs ${match.opponent}` : "vs —"));
        const sub = [
            shortDate(match.playedAt),
            Number.isFinite(match.xpAwarded)
                ? `+${match.xpAwarded} XP` : "",
            Number.isFinite(match.ratingDelta)
                ? `${signed(match.ratingDelta)} Rating` : ""
        ].filter(Boolean).join(", ");
        if (sub) {
            mid.appendChild(el("span",
                "t sm m p3d-history__date", sub));
        }
        row.appendChild(mid);

        const amount = el("span", `am ${won ? "u" : ""} ` +
            "p3d-history__stake");
        // Design figure: winner gets pot minus the 10% fee;
        // a loss shows the entry that was paid. Only from
        // server pot/entry fields, never guessed.
        const amountText = won &&
                Number.isFinite(match.potUnits)
            ? `+${formatUsdt(Math.round(
                match.potUnits * 0.9))}`
            : won
                ? formatUsdt(match.entryFeeUnits ?? 0)
                : `entry ${formatUsdt(
                    match.entryFeeUnits ?? 0)}`;
        amount.appendChild(el("span", null, amountText));
        row.appendChild(amount);

        return row;

    }


}
