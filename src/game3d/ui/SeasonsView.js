import { ensureOverlayStyles } from "./overlayPrimitive.js";
import {
    setVar, protoPage, protoIcon, protoSec, protoTag,
    protoEmpty, clearNode
} from "./protoPage.js";
import {
    XP_PER_MATCH, XP_WIN_BONUS
} from "../../ranking/XpSystem.js";
import { paintFrame, frameRank } from "./frames.js";
import {
    SEASON_ICONS, SEASON_COLLECTION, SEASON_TOKEN_SRC,
    tierBadgeSrc, seasonTierState, seasonLabel
} from "./seasonAssets.js";

// ============================================================
// SEASONS VIEW (2026-12-13, WS5 UI)
// ============================================================
//
// The season screen (plan §9, WS5 services): the current
// monthly season, when it ends, the tier rewards for every
// band, and the player's own visible rating + tier + the
// reward that tier earns at season end.
//
// ---- DISPLAY ONLY ----
// Everything shown comes from GET /api/seasons and
// GET /api/seasons/me, drawn as sent. Nothing here knows a
// tier band, a reward amount or a reset rule: the server
// decides those, and the season id / end date / reward on
// screen are the server's answers.
//
// ---- THE HIDDEN POINT IS NEVER HERE ----
// The season moves the VISIBLE rating only. This view fetches
// only the two season endpoints, which never carry the hidden
// point, and it renders only named fields from those answers
// - never a dump of a payload - so no hidden-point, wallet or
// USDT figure can ever appear on this screen, whatever the
// server sends. The test pins that with adversarial payloads.

const STYLE_ID = "pool3d-seasons-style";

const CSS = `
/* Step 293 (2026-12-22): dead seasons head/eyebrow/title/section removed (status-bad kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-seasons {
    --se-lime: var(--arena-lime, #C6FF5A);
    --se-gold: var(--arena-gold, #F7D250);
    --se-text: var(--arena-text, #eef1e8);
    --se-dim: rgba(237, 239, 232, 0.52);
    --se-line: rgba(237, 239, 232, 0.08);
    --se-display: var(--arena-font-display, system-ui, sans-serif);
    --se-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-seasons__card {
    width: min(640px, 96vw);
    max-width: calc(100vw - 24px);
    height: min(680px, 92vh);
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 24px);
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
    color: var(--se-text);
}
.p3d-seasons__body {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    min-height: 0;
    padding-right: 4px;
}
.p3d-seasons__line {
    font-family: var(--se-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-seasons__line--big {
    font-family: var(--se-display);
    font-size: 24px;
    line-height: 1.2;
}
.p3d-seasons__dim { color: var(--se-dim); }
.p3d-seasons__gold { color: var(--se-gold); }
.p3d-seasons__reward {
    border: 1px solid var(--se-line);
    border-radius: 10px;
    padding: 10px 12px;
    margin-top: 8px;
    font-family: var(--se-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-seasons__reward--mine {
    border-color: rgba(198, 255, 90, 0.4);
}
.p3d-seasons__status {
    min-height: 18px;
    font-family: var(--se-body);
    font-size: 13px;
    color: var(--se-dim);
    margin: 8px 0;
}
.p3d-seasons__status--bad { color: #ff7a7a; }
@media (max-width: 560px) {
    .p3d-seasons__card {
        height: 100vh;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-seasons__card { height: 100dvh; max-height: 100dvh; }
    }
    .p3d-seasons .p3d-btn { min-height: 44px; }
}

/* Step328 BatchE: capped centred body (was a 640px left
   column at wide), tier track + two-column earn/your
   season at landscape/wide, rounded green. */
.px .p3d-seasons__card { width:100%; max-width:1060px;
  margin:0 auto; height:auto; max-height:none;
  background:transparent; }
/* Step452C: status sticks to the card viewport bottom
   (in flow after the body, background so scrolled
   content never shows through); empty = no bar. */
.px .p3d-seasons__status { position:sticky; bottom:0;
  z-index:2; background:#070a07; padding:8px 2px;
  margin:0; }
.px .p3d-seasons__status:empty { display:none; }
/* Step452C: body flex:1 constrained it to the card
   viewport while overflow:visible spilled the content
   over the status line below it (equip screenshot).
   The card (.pbd) is the scroller: body sizes to its
   content and the status follows in flow. */
.px .p3d-seasons__body { overflow:visible; flex:none; }
.px .p3d-seasons__reward { border-radius:14px; }
.px .p3d-seasons .cut { border-radius:16px;
  background:linear-gradient(180deg,#161f16,#0d120d); }
.px .p3d-seasons .trk2 { display:grid; overflow:visible;
  grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
.px .p3d-seasons .tier { width:auto; height:auto; }
.px .p3d-seasons .rw { height:auto; min-height:118px; }
@media (min-width:700px) {
  .px .p3d-seasons .trk2 {
    grid-template-columns:repeat(4,minmax(0,1fr)); }
}


/* Step 340 Seasons: NO Final artboard in claude-139 (checked
   ZIP+geometry; nearest FinalGoals/FinalRanks) - matched
   tokens/chrome: back+title row, r16 cards, tier track
   2-col P / 4-col L-W, capped 1060, dock clearance.
   Season Pass honest SOON (see pass row), rewards free. */
.px .p3d-seasons .cut{border-radius:16px;clip-path:none}
.px .p3d-seasons .rw{border-radius:16px;clip-path:none}
.px .p3d-seasons .tier .no{border-radius:10px 10px 0 0}
.px .p3d-seasons__body{padding-bottom:
  calc(84px + env(safe-area-inset-bottom,0px))}
.px .p3d-seasons .cut,.px .p3d-seasons .rw{
  animation:s340rise .35s ease both}
.px .p3d-seasons button:active{transform:scale(.97)}
@keyframes s340rise{from{opacity:0;transform:translateY(6px)}
  to{opacity:1;transform:none}}
@media (max-width:620px){
  .px .p3d-seasons .trk2{grid-template-columns:
    repeat(2,minmax(0,1fr))}}
@media (min-width:700px) and (max-height:560px){
  .px .p3d-seasons__body{padding-bottom:
    calc(62px + env(safe-area-inset-bottom,0px))}}
@media (prefers-reduced-motion:reduce){
  .px .p3d-seasons *{animation:none!important;
    transition:none!important}}

/* Step353 batch5: NO Final artboard for Seasons
   (escalated) - proto chrome kept, inset 16, full
   shell width (1060 cap removed), r16 cards. */
.px .p3d-seasons__card{max-width:none;
 padding:14px 16px}
.px .p3d-seasons__body{gap:12px}
.px .p3d-seasons__body > *{flex:none}
.px .p3d-seasons .rw{flex:none;min-height:132px}
@media (min-width:700px){
 .px .p3d-seasons__card{padding-left:18px;
  padding-right:18px}
}
/* Step385D: tier track overflowed P (+55px, Diamond
   clipped) and PAUSED pill sat at x<0 in L. Force the
   grid, allow shrink, wrap tier text, pill in-flow. */
.px.p3d-seasons .trk2{display:grid!important;
 grid-template-columns:repeat(2,minmax(0,1fr))!important;
 overflow:visible}
.px.p3d-seasons .tier{min-width:0;width:auto}
.px.p3d-seasons .rw{min-width:0;height:auto;
 overflow-wrap:anywhere}
.px.p3d-seasons .rw .tg{position:static}
@media (min-width:700px){
 .px.p3d-seasons .trk2{
  grid-template-columns:repeat(4,minmax(0,1fr))!important}
}
/* Step421F1: tier names on the track bars; landscape
   compact so tier cards clear the bottom nav. */
.px.p3d-seasons .tier .no{font-size:12px;letter-spacing:.14em;
 font-weight:800;text-align:center}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-seasons .p3d-seasons__body{gap:8px;
  padding-bottom:calc(var(--p3d-pagenav-clear,96px) + 10px)}
 .px.p3d-seasons .rw{min-height:78px;padding:6px 8px}
 .px.p3d-seasons .p3d-seasons__tier-frame{
  width:2em!important;height:2em!important}
 .px.p3d-seasons .tier .no{padding:5px 4px}
}

/* Step426D cycle3 (no artboard): tier name bar attached
   to its card (was detached floating bar), landscape
   compact so tier cards clear the dock in first fold. */
.px.p3d-seasons .tier{gap:0}
.px.p3d-seasons .tier .no{border-radius:12px 12px 0 0}
.px.p3d-seasons .tier .rw{border-radius:0 0 16px 16px}
@media (orientation:landscape) and (max-height:560px){
.px.p3d-seasons .p3d-seasons__card{padding:8px 14px}
.px.p3d-seasons .rw{min-height:62px}
.px.p3d-seasons .p3d-seasons__body{gap:6px}
}

/* Step433C cycle7 (no artboard): portrait tier
   cards compact so EARN XP heading + first line
   clear the fold (was heading only at the dock). */
@media (orientation:portrait){
 .px .p3d-seasons__body{gap:10px}
 .px .p3d-seasons .rw{min-height:118px}
 .px .p3d-seasons__card{padding:12px 16px}
 .px .p3d-seasons .rw{padding:8px}
 .px .p3d-seasons__tier-frame{width:2.2em!important;height:2.2em!important}
}
/* Step441D cycle12: season id/end date/XP/reward numbers
   were italic .h (font rule: numbers straight); L tier
   pills scaled to 8.3px, floor at 11px. */
.p3d-seasons .p3d-seasons__straight{font:800 var(--z,1.8em)/1 var(--fc,'Barlow Condensed',sans-serif);font-style:normal;text-transform:uppercase;letter-spacing:.03em}
.p3d-seasons .tg{font-size:max(11px,1.05em);height:auto;min-height:20px}
/* Step442D: pass line scaled to 9.1px in landscape;
   done-tier bar white-on-#4F7D12 was 4.30:1 at 12px. */
.p3d-seasons .p3d-seasons__pass{font-size:max(11px,1.15em)}
.px.p3d-seasons .tier.done .no{background:#3d6310}

/* Step442C cycle13 (no artboard): portrait EARN XP
   first row sat half under the PLAY dock. Compact P
   tier-card pitch so the row shows whole above it. */
@media (orientation:portrait){
 .px .p3d-seasons .rw{min-height:104px}
 .px .p3d-seasons__body{gap:8px}
}

/* Step443C cycle14 (no artboard): L tier cards sat
   half under the dock, EARN XP heading under it
   (top 404); P 2nd earn row sat under it (bottom
   867). Compact tier/earn pitch: L tier cards whole
   above the dock (EARN scrolls), P 2nd row whole. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-seasons .p3d-seasons__body{gap:4px}
 .px.p3d-seasons .ptitle{min-height:30px}
 .px.p3d-seasons .p3d-seasons__card{padding:6px 14px}
 .px.p3d-seasons .rw{min-height:46px;padding:4px 8px}
 .px.p3d-seasons .p3d-seasons__tier-frame{width:1.2em!important;height:1.2em!important}
 .px.p3d-seasons .rw .h{font-size:15px}
 .px.p3d-seasons .rw .p3d-seasons__line{font-size:12px!important;line-height:1.15!important}
 .px.p3d-seasons .tier .no{padding:3px 4px}
}
@media (orientation:portrait){
 .px .p3d-seasons .rw{min-height:80px}
 .px .p3d-seasons__tier-frame{width:1.5em!important;height:1.5em!important}
 .px .p3d-seasons .rw .h{font-size:16px}
 .px .p3d-seasons__body{gap:6px}
 .px .p3d-seasons__card{padding:10px 16px}
}
/* Step445B (no artboard, token polish): tier cards in a
   row share one height (Gold 2-line reward made its card
   98px vs Diamond 78px in portrait); landscape pitch
   tightened so the Gold card clears the dock (bottom
   359 vs dock top 356, reward 2nd line under it).
   Landscape back stays design chrome 38px (protoPage). */
.px.p3d-seasons .trk2{align-items:stretch}
.px.p3d-seasons .tier{display:flex;flex-direction:column}
.px.p3d-seasons .tier .rw{flex:1}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-seasons__card{padding:4px 14px}
 .px.p3d-seasons .tier .no{padding:2px 4px}
 .px.p3d-seasons .rw .h{font-size:14px}
 .px.p3d-seasons .rw .p3d-seasons__line{font-size:11px!important}
 .px.p3d-seasons .p3d-seasons__tier-frame{width:.9em!important;height:.9em!important}
 .px.p3d-seasons .rw{padding:2px 8px}
 .px.p3d-seasons .tier .no{padding:1px 4px}
}

/* ======================================================
   Step460F cycle28 batch F: Season Pass native redesign.
   Sir: demo looked bad. Claude-139 tokens (ground
   #070A07, card #161F16->#0D120D, line #283528, lime
   #C6FF5A, gold #F7D250, r18, italic Barlow Condensed
   display / straight body+numbers, press .96 spring).
   Native app feel: gold pass hero, smooth tier track
   with nodes, state reward cards, inset grouped lists,
   fixed px type (no proto em shrink), centred capped
   column on PC wide upright, dock clearance kept.
   Honest copy only: pass SOON, rewards free, money off.
   Overrides only - markup hooks above stay for pins.
   ====================================================== */
.px.p3d-seasons .p3d-seasons__card{max-width:1060px;
 margin:0 auto;width:100%;padding:16px}
.px.p3d-seasons .p3d-seasons__body{gap:14px;
 padding-bottom:calc(96px + env(safe-area-inset-bottom,0px))}
/* hero pass card */
.px.p3d-seasons .sp-hero{display:flex;flex-direction:column;
 gap:14px;padding:18px;border-radius:20px;
 border:1px solid #5A4C16;
 background:radial-gradient(120% 140% at 0% 0%,
  rgba(247,210,80,.16),rgba(247,210,80,0) 55%),
  linear-gradient(180deg,#1A1608,#0D120D);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.07),
  0 14px 28px rgba(0,0,0,.45)}
.px.p3d-seasons .sp-hero-top{display:flex;gap:14px;
 align-items:center;min-width:0}
.px.p3d-seasons .sp-medallion{flex:none;width:64px;height:64px;
 border-radius:50%;display:grid;place-items:center;
 border:1px solid #5A4C16;
 background:radial-gradient(circle at 35% 30%,#2A2210,#141007);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.12),
  0 6px 14px rgba(0,0,0,.4)}
.px.p3d-seasons .sp-medallion .i{width:40px;height:40px}
.px.p3d-seasons .sp-hero-mid{display:flex;flex-direction:column;
 gap:4px;min-width:0;flex:1}
.px.p3d-seasons .sp-eyebrow{font:800 11px/1.2 var(--fb,Barlow,sans-serif);
 letter-spacing:.18em;color:#F7D250}
.px.p3d-seasons .sp-title-row{display:flex;align-items:center;
 gap:10px;flex-wrap:wrap}
.px.p3d-seasons .sp-title{font-size:32px;line-height:1.05;
 color:#EEF1E8}
.px.p3d-seasons .sp-hero-note{font:400 13.5px/1.45
 var(--fb,Barlow,sans-serif);color:#A9B2A2;max-width:52ch}
/* smooth tier track + nodes (was striped segments) */
.px.p3d-seasons .sp-track-row{display:flex;flex-direction:column;
 gap:8px}
.px.p3d-seasons .sp-bar{height:10px;border-radius:999px;
 background:#283528;overflow:hidden;display:block}
.px.p3d-seasons .sp-bar i{display:block;height:100%;
 width:var(--v,0%);border-radius:999px;
 background:linear-gradient(90deg,#A6E23A,#C6FF5A 70%,#F7D250);
 transition:width .5s cubic-bezier(.2,.8,.2,1)}
.px.p3d-seasons .sp-nodes{display:flex;justify-content:space-between;
 padding:0 2px}
.px.p3d-seasons .sp-node{width:26px;height:26px;border-radius:50%;
 display:grid;place-items:center;
 font:800 12px/1 var(--fb,Barlow,sans-serif);
 color:#A9B2A2;background:#141C14;border:1px solid #283528}
.px.p3d-seasons .sp-node.is-done{color:#070a07;background:#C6FF5A;
 border-color:#C6FF5A}
.px.p3d-seasons .sp-node.is-current{color:#1A1404;background:#F7D250;
 border-color:#FBE69F;width:30px;height:30px;font-size:13px;
 box-shadow:0 0 0 4px rgba(247,210,80,.18)}
.px.p3d-seasons .sp-chip-row{display:flex;gap:8px;flex-wrap:wrap}
.px.p3d-seasons .sp-chip{display:inline-flex;align-items:center;
 min-height:34px;padding:6px 12px;border-radius:999px;
 font:700 13.5px/1.2 var(--fb,Barlow,sans-serif);
 color:#EEF1E8;background:rgba(237,239,232,.06);
 border:1px solid #283528}
.px.p3d-seasons .sp-chip--ends{color:#F7D250;
 border-color:#5A4C16;background:#1A1608;font-size:14px}
/* honest pass banner */
.px.p3d-seasons .sp-pass-banner{display:flex;align-items:center;
 gap:10px;flex-wrap:wrap;padding:12px 14px;border-radius:16px;
 border:1px dashed #5A4C16;background:rgba(26,22,8,.55)}
.px.p3d-seasons .sp-pass-pill{flex:none;padding:5px 10px;
 border-radius:999px;background:#F7D250;color:#1A1404;
 font:800 11px/1 var(--fb,Barlow,sans-serif);letter-spacing:.14em}
.px.p3d-seasons .sp-pass-text{flex:1;min-width:200px;
 font:600 13.5px/1.45 var(--fb,Barlow,sans-serif);
 letter-spacing:0;text-transform:none;color:#D9DED2}
/* tier reward cards: state first, art bigger */
.px.p3d-seasons .trk2{gap:12px}
.px.p3d-seasons .tier .no.sp-state{padding:7px 4px;
 font:800 11px/1 var(--fb,Barlow,sans-serif);
 letter-spacing:.16em;text-align:center;
 background:#141C14;color:#A9B2A2;
 border:1px solid #283528;border-bottom:none;
 border-radius:14px 14px 0 0}
.px.p3d-seasons .tier.done .no.sp-state{background:#3d6310;
 color:#EEF1E8;border-color:#3d6310}
.px.p3d-seasons .tier.cur .no.sp-state{background:#C6FF5A;
 color:#070a07;border-color:#C6FF5A}
.px.p3d-seasons .tier .rw{min-height:0;padding:14px 12px;
 gap:6px;border-radius:0 0 18px 18px;
 background:linear-gradient(180deg,#161F16,#0D120D);
 border:1px solid #283528;text-align:center}
.px.p3d-seasons .tier.cur .rw{border-color:#C6FF5A;
 box-shadow:0 0 0 1px #C6FF5A,0 12px 24px rgba(198,255,90,.12)}
.px.p3d-seasons .tier:not(.cur):not(.done) .rw{opacity:.82}
.px.p3d-seasons .p3d-seasons__tier-frame{
 width:56px!important;height:56px!important}
.px.p3d-seasons .sp-tier-name{font-size:20px;line-height:1.1}
.px.p3d-seasons .rw .p3d-seasons__line{font-size:13px!important;
 line-height:1.4!important;color:#A9B2A2}
/* native grouped lists (earn / frames) */
.px.p3d-seasons .two{gap:16px}
.px.p3d-seasons .lst{border:1px solid #283528;border-radius:18px;
 overflow:hidden;background:linear-gradient(180deg,#161F16,#0D120D)}
.px.p3d-seasons .lst .li{min-height:56px;padding:10px 14px;
 display:flex;align-items:center;gap:12px;
 border:none;border-bottom:1px solid #1E2A1E;border-radius:0;
 background:transparent;margin:0}
.px.p3d-seasons .lst .li:last-child{border-bottom:none}
.px.p3d-seasons .lst .li .nm{font:600 15px/1.3
 var(--fb,Barlow,sans-serif);color:#EEF1E8}
.px.p3d-seasons .p3d-seasons__frame-wrap{
 width:44px!important;height:44px!important}
.px.p3d-seasons .p3d-seasons__frame-btn{min-height:44px;
 padding:0 18px;border-radius:999px;
 font:italic 800 15px/1 var(--fc,'Barlow Condensed',sans-serif);
 transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.px.p3d-seasons .p3d-seasons__frame-btn:active{
 transform:scale(.96)}
.px.p3d-seasons .p3d-seasons__frame-equip{
 background:linear-gradient(180deg,#D9FF8C,#C6FF5A 45%,#A6E23A);
 color:#070a07;border:1px solid #C6FF5A;
 box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 3px 0 #5E8A1C}
.px.p3d-seasons .p3d-seasons__frame-remove{
 background:transparent;color:#EEF1E8;border:1px solid #3A4A3A}
.px.p3d-seasons .p3d-seasons__retry{min-height:48px;
 border-radius:999px;padding:0 28px}
/* phone portrait: one column, thumb-first */
@media (orientation:portrait){
 .px.p3d-seasons .p3d-seasons__card{padding:14px 16px}
 .px.p3d-seasons .sp-hero{padding:16px}
 .px.p3d-seasons .sp-medallion{width:56px;height:56px}
 .px.p3d-seasons .sp-title{font-size:29px}
 .px.p3d-seasons .two{display:flex;flex-direction:column}
}
/* phone landscape: compact hero, track whole above dock */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-seasons .p3d-seasons__card{padding:10px 16px}
 .px.p3d-seasons .p3d-seasons__body{gap:10px;
  padding-bottom:calc(76px + env(safe-area-inset-bottom,0px))}
 .px.p3d-seasons .sp-hero{gap:10px;padding:12px 16px}
 .px.p3d-seasons .sp-medallion{width:48px;height:48px}
 .px.p3d-seasons .sp-medallion .i{width:32px;height:32px}
 .px.p3d-seasons .sp-title{font-size:25px}
 .px.p3d-seasons .sp-hero-note{font-size:12.5px}
 .px.p3d-seasons .sp-node{width:22px;height:22px;font-size:11px}
 .px.p3d-seasons .sp-node.is-current{width:26px;height:26px}
 .px.p3d-seasons .tier .rw{padding:10px 8px}
 .px.p3d-seasons .p3d-seasons__tier-frame{
  width:40px!important;height:40px!important}
 .px.p3d-seasons .sp-tier-name{font-size:17px}
}
/* PC wide upright: capped centred, two columns */
@media (min-width:1000px){
 .px.p3d-seasons .p3d-seasons__card{padding:20px 24px}
 .px.p3d-seasons .sp-title{font-size:36px}
 .px.p3d-seasons .two{display:grid;
  grid-template-columns:1fr 1fr;align-items:start}
}
@media (prefers-reduced-motion:reduce){
 .px.p3d-seasons .sp-bar i{transition:none}
}

/* Step460F fix pass (eyeballed after shots): bar was
   flex-collapsed + masked/skewed by proto .br; banner
   text kept proto .lb shout; portrait fold too tall. */
.px.p3d-seasons .p3d-seasons__card{border:none;
 background:transparent;box-shadow:none}
.px.p3d-seasons .sp-hero-top{align-items:flex-start}
.px.p3d-seasons .sp-medallion{margin-top:2px}
.px.p3d-seasons .sp-bar{flex:none;width:100%;height:10px;
 transform:none;background:#283528}
.px.p3d-seasons .sp-bar i{-webkit-mask:none;mask:none}
.px.p3d-seasons .sp-nodes{display:grid;
 grid-template-columns:repeat(4,1fr);justify-items:center;
 padding:0}
.px.p3d-seasons .sp-pass-banner .sp-pass-text{
 font-family:Barlow,system-ui,sans-serif!important;
 font-size:13.5px!important;font-weight:600!important;
 line-height:1.45!important;letter-spacing:0!important;
 text-transform:none!important;color:#D9DED2!important}
@media (orientation:portrait){
 .px.p3d-seasons .sp-hero{gap:10px;padding:14px}
 .px.p3d-seasons .sp-hero-note{font-size:12.5px}
 .px.p3d-seasons .sp-chip-row{flex-wrap:nowrap}
 .px.p3d-seasons .sp-chip{min-height:32px;padding:5px 10px;
  font-size:12.5px;white-space:nowrap}
 .px.p3d-seasons .sp-chip--ends{font-size:12.5px}
 .px.p3d-seasons .sp-pass-banner{padding:10px 12px;gap:8px}
 .px.p3d-seasons .p3d-seasons__body{gap:12px}
}
@media (max-width:380px){
 .px.p3d-seasons .sp-chip-row{flex-wrap:wrap}
}

/* Sir ratio rule (29 Dec): PC pages landscape ratio,
   phone pages portrait ratio - no landscape option on
   phone. Season Pass: PC wide (>=1000px, above) keeps
   the landscape layout (1060 cap, 4-col track, two
   columns, upright). A phone turned sideways does NOT
   get a landscape layout: the page stays a centred
   portrait-ratio column (460px cap, 2-col track,
   stacked sections) and scrolls, dock untouched. */
.px.p3d-seasons .lst .li .nm{flex:1 1 auto;min-width:0;
 white-space:normal;overflow:visible;text-overflow:clip}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-seasons .pt{max-width:460px;margin:0 auto;
  width:100%}
 .px.p3d-seasons .p3d-seasons__card{max-width:460px;
  padding:12px 16px}
 .px.p3d-seasons .trk2{
  grid-template-columns:repeat(2,minmax(0,1fr))!important}
 .px.p3d-seasons .two{display:flex;flex-direction:column}
 .px.p3d-seasons .sp-hero{gap:10px;padding:14px}
 .px.p3d-seasons .sp-medallion{width:56px;height:56px}
 .px.p3d-seasons .sp-medallion .i{width:36px;height:36px}
 .px.p3d-seasons .sp-title{font-size:29px}
 .px.p3d-seasons .p3d-seasons__tier-frame{
  width:48px!important;height:48px!important}
 .px.p3d-seasons .tier .rw{padding:12px 10px}
}
/* Step460K: ChatGPT season art - hero token, earn icons,
   SOON collection preview (display only, not rewards). */
.px.p3d-seasons .sp-medallion img{width:68px;height:68px;
 object-fit:contain;display:block}
.px.p3d-seasons .sp-earn-icon{width:40px;height:40px;
 object-fit:contain;flex:none;display:block}
.px.p3d-seasons .sp-collection{border:1px solid #283528;
 border-radius:18px;padding:14px;
 background:linear-gradient(180deg,#161F16,#0D120D)}
.px.p3d-seasons .sp-collection-note{font:600 13.5px/1.45
 Barlow,system-ui,sans-serif;color:#D9DED2;margin:0 0 12px}
.px.p3d-seasons .sp-themes{display:grid;gap:12px;
 grid-template-columns:repeat(3,minmax(0,1fr))}
.px.p3d-seasons .sp-theme{display:flex;flex-direction:column;
 align-items:center;gap:6px;text-align:center;min-width:0}
.px.p3d-seasons .sp-theme-art{position:relative;
 width:76px;height:76px;flex:none}
.px.p3d-seasons .sp-theme-avatar{width:76px;height:76px;
 object-fit:contain;display:block}
.px.p3d-seasons .sp-theme-badge{position:absolute;
 right:-10px;bottom:-8px;width:44px;height:44px;
 object-fit:contain;display:block;
 filter:drop-shadow(0 3px 6px rgba(0,0,0,.55))}
.px.p3d-seasons .sp-theme-name{font:700 12px/1.25
 Barlow,system-ui,sans-serif;color:#EEF1E8}
.px.p3d-seasons .sp-icon-strip{display:flex;flex-wrap:wrap;
 gap:10px;justify-content:center;margin-top:14px;
 padding-top:14px;border-top:1px solid #1E2A1E}
.px.p3d-seasons .sp-icon-cell{display:flex;
 flex-direction:column;align-items:center;gap:4px;
 width:64px;text-align:center}
.px.p3d-seasons .sp-icon-cell img{width:52px;height:52px;
 object-fit:contain;display:block}
.px.p3d-seasons .sp-tier-badge{position:absolute;inset:6%;
 width:88%;height:88%;object-fit:contain;display:block;
 filter:drop-shadow(0 4px 8px rgba(0,0,0,.55))}
.px.p3d-seasons .sp-icon-name{font:600 11px/1.2
 Barlow,system-ui,sans-serif;color:#A9B2A2}
@media (min-width:1000px){
 .px.p3d-seasons .sp-themes{
  grid-template-columns:repeat(6,minmax(0,1fr))}
 .px.p3d-seasons .sp-medallion img{width:72px;height:72px}
}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-seasons .sp-themes{
  grid-template-columns:repeat(3,minmax(0,1fr))!important}
 .px.p3d-seasons .sp-medallion img{width:60px;height:60px}
}

`;

function ensureStyle(doc) {
    ensureOverlayStyles(doc);
    if (doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

/** "BRONZE" -> "Bronze". Pure. */
export function tierName(tier) {
    const value = typeof tier === "string" ? tier : "";
    if (value.length === 0) {
        return "Bronze";
    }
    return value.charAt(0).toUpperCase() +
        value.slice(1).toLowerCase();
}

/**
 * One line for when the season ends. Pure.
 *
 * "Ends 1 Jan 2027 · 19 days left" while it runs, "Season
 * ended 1 Dec 2026" once it has, "" when the date is not one.
 * The date is built from UTC parts with fixed month names,
 * never toLocaleDateString: the season is a UTC month, and
 * the line must read the same on every device and locale.
 */
const MONTHS = Object.freeze([
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
]);

export function formatSeasonEnd(endsAt, nowMs = Date.now()) {
    // A null is not "no date" to the Date constructor - it is
    // the epoch - so non-string, non-Date input is refused
    // here rather than rendered as a 1970 season.
    if (typeof endsAt !== "string" && !(endsAt instanceof Date)) {
        return "";
    }
    const end = new Date(endsAt).getTime();
    if (!Number.isFinite(end)) {
        return "";
    }
    const d = new Date(end);
    const date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    if (end <= nowMs) {
        return `Season ended ${date}`;
    }
    const days = Math.ceil((end - nowMs) / 86400000);
    return `Ends ${date} · ${days} day${days === 1 ? "" : "s"} left`;
}

// Human names for the cosmetic ids the server sends. The cue
// names mirror server/config/cueSkins.js (the catalog the shop
// shows); frame ids are "frame-<tier>". An unknown id is
// humanised (prefix dropped, words capitalised) so a raw id
// like "frame-bronze" or "royal-gold" never reaches the screen.
const CUE_SKIN_LABELS = Object.freeze({
    classic: "Arena Classic",
    midnight: "Midnight",
    crimson: "Crimson",
    ocean: "Ocean",
    "royal-gold": "Royal Gold",
    neon: "Neon Pulse",
    "streak-7": "Seven Day",
    "streak-30": "Thirty Day",
    "league-medal": "League Medal"
});

const FRAME_LABELS = Object.freeze({
    "frame-bronze": "Bronze",
    "frame-silver": "Silver",
    "frame-gold": "Gold",
    "frame-diamond": "Diamond"
});

function humaniseId(id) {
    return String(id)
        .replace(/^frame-/, "")
        .split(/[-_]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
}

/**
 * "Midnight cue skin · Bronze profile frame". Pure.
 * Step353 batch5 decision: the coin denomination is NOT
 * printed - coins are hidden/dormant in the UI, so
 * promising "250 Coins" would promise a currency the
 * player cannot see or spend. A coins-only tier reads
 * as a tier reward at season end (true, denomination
 * hidden) until Sir unhides coins or rules otherwise.
 */
export function rewardText(reward) {
    if (!reward) {
        return "No reward for this tier.";
    }
    const parts = [];
    const hasCoins = Number.isFinite(reward.coins) &&
        reward.coins > 0;
    if (reward.cueSkin) {
        const label = CUE_SKIN_LABELS[reward.cueSkin] ||
            humaniseId(reward.cueSkin);
        if (label) {
            parts.push(`${label} cue skin`);
        }
    }
    if (reward.frame) {
        // The frame is persisted at rollover (migration 073)
        // and owned frames are named in YOUR FRAMES below,
        // where each can be equipped (Step445A). Its human
        // name is shown so the player knows which frame the
        // tier earns - never the raw id.
        const label = FRAME_LABELS[reward.frame] ||
            humaniseId(reward.frame);
        if (label) {
            parts.push(`${label} profile frame`);
        }
    }
    if (parts.length > 0) {
        return parts.join(" · ");
    }
    return hasCoins
        ? "Tier reward at season end"
        : "No reward for this tier.";
}

/** "Gold profile frame · Season 2026-11". Pure, display only. */
export function ownedFrameText(frame) {
    if (!frame || typeof frame.frameId !== "string" ||
        typeof frame.seasonId !== "string" ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(frame.seasonId)) {
        return "";
    }
    const label = FRAME_LABELS[frame.frameId] ||
        humaniseId(frame.frameId);
    return label
        ? `${label} profile frame · ${seasonLabel(frame.seasonId)}`
        : "";
}

/** Tier bands, in the order the server lists them. */
export const TIER_ORDER = Object.freeze([
    "BRONZE", "SILVER", "GOLD", "DIAMOND"
]);

export default class SeasonsView {

    /**
     * @param {object} options
     * @param {object} options.ws5Client - getSeason()/getMySeason()
     * @param {Function} [options.onBack]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            ws5Client = null,
            onBack = null,
            onNavigate = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.ws5Client = ws5Client;
        this.onBack = onBack;
        this.onNavigate = onNavigate;
        this.doc = doc;

        this.season = null;
        this.me = null;
        this.state = "idle";
        this.error = null;
        this.meError = null;
        this._pending = null;
        this._frameBusy = false;

        this.element = null;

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
        // Wave 26 B10 page chrome.
        this._page = protoPage(this.doc, {
            title: "Season Pass",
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
        this.element.className += " p3d-seasons";
        this.backButton = this._page.backButton;
        this.card = this._page.body;
        this.card.className += " p3d-panel p3d-seasons__card";
        this.bodyEl = el("div", "c p3d-seasons__body");
        this.statusEl = el("div", "t sm m p3d-seasons__status");
        this.statusEl.setAttribute?.("aria-live", "polite");
        this.card.append(this.bodyEl, this.statusEl);
        this._render();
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

    _status(text, tone = "") {
        if (!this.statusEl) {
            return;
        }
        this.statusEl.textContent = text || "";
        // Step370: keep the proto text classes the element
        // was built with - resetting to the status class
        // alone dropped "t sm m" on the first status write.
        this.statusEl.className = "t sm m p3d-seasons__status" +
            (tone ? ` p3d-seasons__status--${tone}` : "");
    }

    /**
     * Refetches the season and the player's place in it.
     * Never throws: a failed call leaves an error line, not a
     * crash, and the other half still renders when it loaded.
     */
    refresh() {
        if (this._pending) {
            return this._pending;
        }
        if (!this.ws5Client ||
            typeof this.ws5Client.getSeason !== "function" ||
            typeof this.ws5Client.getMySeason !== "function") {
            this.state = "error";
            this.error = "NO_CLIENT";
            this._render();
            return Promise.resolve({ ok: false, reason: "NO_CLIENT" });
        }
        // Step453C: re-entry keeps the season on screen
        // during the fresh read (no loading flash/scroll
        // reset); first load still shows loading.
        const stale = this.state === "idle" && this.season;
        if (!stale) {
            this.state = "loading";
            this._render();
        }
        this._pending = (async () => {
            let season = null;
            let me = null;
            try {
                season = await this.ws5Client.getSeason();
            } catch {
                season = null;
            }
            try {
                me = await this.ws5Client.getMySeason();
            } catch {
                me = null;
            }
            if (!season || !season.ok) {
                if (stale) {
                    this._status(
                        "Couldn't refresh the season. " +
                        "Showing the last one.", "bad");
                    return { ok: false, reason:
                        (season && season.reason) ||
                        "REQUEST_FAILED" };
                }
                this.state = "error";
                this.error = (season && season.reason) || "REQUEST_FAILED";
                this._status(
                    `Could not load the season: ${this.error}`, "bad");
                this._render();
                return { ok: false, reason: this.error };
            }
            this.season = season;
            this.error = null;
            if (!me || !me.ok) {
                this.me = null;
                this.meError = (me && me.reason) || "REQUEST_FAILED";
            } else {
                this.me = me;
                this.meError = null;
            }
            this.state = "idle";
            this._status("", "");
            this._render();
            return { ok: true };
        })().finally(() => {
            this._pending = null;
        });
        return this._pending;
    }

    /**
     * Step445A: equip / clear the profile frame. The server
     * is the only judge of ownership - this sends the id and
     * renders the answer; a refusal leaves the current frame
     * exactly as it was and says so in the status line.
     */
    async _equipFrame(frameId) {
        if (this._frameBusy || !this.ws5Client ||
            typeof this.ws5Client.equipFrame !== "function") {
            return { ok: false, reason: "NO_CLIENT" };
        }
        const prevEquipped = this.me &&
            typeof this.me.equippedFrame === "string"
            ? this.me.equippedFrame : null;
        this._frameBusy = true;
        this._render();
        let result = null;
        try {
            result = await this.ws5Client.equipFrame(frameId);
        } catch {
            result = null;
        }
        this._frameBusy = false;
        if (!result || !result.ok) {
            const reason = (result && (result.reason ||
                result.error)) || "REQUEST_FAILED";
            this._status(reason === "FRAME_NOT_OWNED"
                ? "That frame is not in your collection."
                : `Could not change your frame: ${reason}`,
            "bad");
            this._render();
            const failedId = frameId || prevEquipped;
            const failed = failedId && this.bodyEl
                ? this.bodyEl.querySelector?.(
                    `[data-frame-id="${failedId}"]`)
                : null;
            if (failed && typeof failed.focus === "function") {
                // Step452C: preventScroll - refocus must not
                // yank the page scroll (probe 180->514).
                try { failed.focus({ preventScroll: true }); }
                catch { failed.focus(); }
            }
            return { ok: false, reason };
        }
        if (this.me) {
            this.me = { ...this.me,
                equippedFrame: result.equipped ?? frameId };
        }
        this._status(frameId
            ? "Frame equipped - it now rings your profile " +
              "avatar."
            : "Frame removed from your profile avatar.", "");
        this._render();
        // Step447C cycle16: _render() rebuilt the row, so
        // focus fell to BODY. Land it on the same frame's
        // new REMOVE/EQUIP control (keyboard/switch users
        // keep their place; scroll follows focus).
        const focusId = frameId || prevEquipped;
        const target = focusId && this.bodyEl
            ? this.bodyEl.querySelector?.(
                `[data-frame-id="${focusId}"]`)
            : null;
        if (target && typeof target.focus === "function") {
            try { target.focus({ preventScroll: true }); }
            catch { target.focus(); }
        }
        return { ok: true, equipped: frameId };
    }

    // Step447D cycle16: EQUIP/REMOVE (Step445A) rebuilt
    // the whole body on every render - busy, success,
    // refusal and refresh alike - so focus fell to <body>
    // and a keyboard player lost their place in YOUR
    // FRAMES. Capture the focused frame button's label,
    // restore its rebuilt equivalent (Equip X becomes
    // Remove X and back); while the busy render disables
    // it, keep the label pending for the final render.
    _captureFrameFocus() {
        const doc = this.doc;
        const a = doc && doc.activeElement;
        if (!a || a === doc.body || !this.bodyEl ||
                typeof this.bodyEl.contains !== "function" ||
                !this.bodyEl.contains(a) ||
                typeof a.getAttribute !== "function") {
            return this._pendingFocusLabel || null;
        }
        return a.getAttribute("aria-label") ||
            this._pendingFocusLabel || null;
    }

    _restoreFrameFocus(label) {
        if (!label || !this.bodyEl ||
                typeof this.bodyEl.querySelectorAll !==
                    "function") {
            return;
        }
        const doc = this.doc;
        if (doc && doc.activeElement &&
                doc.activeElement !== doc.body &&
                this.bodyEl.contains(doc.activeElement)) {
            this._pendingFocusLabel = null;
            return;
        }
        const swapped = label.startsWith("Equip ")
            ? label.replace(/^Equip (.+) on your avatar$/,
                "Remove $1 from your avatar")
            : label.replace(/^Remove (.+) from your avatar$/,
                "Equip $1 on your avatar");
        const buttons = [...this.bodyEl.querySelectorAll(
            ".p3d-seasons__frame-btn")];
        const target = buttons.find((b) =>
            b.getAttribute("aria-label") === label ||
            b.getAttribute("aria-label") === swapped) || null;
        if (target && !target.disabled &&
                typeof target.focus === "function") {
            this._pendingFocusLabel = null;
            try { target.focus({ preventScroll: true }); }
            catch { target.focus(); }
        } else if (target) {
            // Busy render: button exists but disabled.
            this._pendingFocusLabel = label;
        } else if (this.state !== "loading" &&
                this.statusEl &&
                typeof this.statusEl.focus === "function") {
            // Frame row gone (refresh dropped it): land on
            // the status line, never silently on <body>.
            this._pendingFocusLabel = null;
            this.statusEl.setAttribute?.("tabindex", "-1");
            try {
                this.statusEl.focus({ preventScroll: true });
            } catch { this.statusEl.focus(); }
        } else {
            this._pendingFocusLabel = label;
        }
    }

    _render() {
        if (!this.bodyEl) {
            return;
        }
        const focusLabel = this._captureFrameFocus();
        const el = (t, c, x) => this._el(t, c, x);
        // Step460K: season art <img> (own mapping only,
        // never a server-sent URL). Lazy below the fold.
        const art = (src, className, label, lazy = true) => {
            const img = el("img", className);
            img.src = src;
            img.alt = label;
            img.decoding = "async";
            if (lazy) img.loading = "lazy";
            return img;
        };
        // Step453C: rebuild clamped scroll 180->0 P+L.
        const scrollTop = this.bodyEl.scrollTop || 0;
        const cardScroll = this.card?.scrollTop || 0;
        const restoreScroll = () => {
            if (scrollTop > 0 &&
                    this.bodyEl.scrollTop !== scrollTop) {
                this.bodyEl.scrollTop = scrollTop;
            }
            if (cardScroll > 0 && this.card &&
                    this.card.scrollTop !== cardScroll) {
                this.card.scrollTop = cardScroll;
            }
        };
        this._restoreScroll453 = restoreScroll;
        clearNode(this.bodyEl);

        if (this.state === "loading") {
            this.bodyEl.appendChild(
                el("div", "emp p3d-seasons__line",
                    "Loading the season…"));
            this._restoreFrameFocus(focusLabel);
            this._restoreScroll453?.();
            return;
        }

        if (this.state === "error" || !this.season) {
            // Step447C cycle16: retry in place, like every
            // sibling scope page - "try again from the lobby"
            // sent the player away with no way back here.
            const emp = protoEmpty(this.doc, "crest",
                "The season could not be loaded.",
                "Check your connection and try again.");
            this.retryButton = el("button",
                "b s l p3d-btn p3d-seasons__retry", "RETRY");
            this.retryButton.type = "button";
            this.retryButton.addEventListener("click", () => {
                // Step451C cycle19: RETRY focus restored on
                // re-fail (loading render drops it to BODY),
                // like every sibling scope page.
                this._retryFocus = true;
                this.refresh();
            });
            emp.appendChild(this.retryButton);
            this.bodyEl.appendChild(emp);
            if (this._retryFocus) {
                this._retryFocus = false;
                this.retryButton.focus?.();
            }
            this._restoreFrameFocus(focusLabel);
            this._restoreScroll453?.();
            return;
        }

        const me = this.me;
        // Step464: one derived state - chip/bar/cards agree
        // even if a stale tier string rides a fresh rating.
        const meRating = me && Number.isFinite(me.rating) &&
                me.rating > 0 ? me.rating : null;
        const tierState = seasonTierState(
            me && me.tier, meRating);
        const myTier = me ? tierState.tier : null;

        // ---- seasonHead: Step460F native pass hero ----
        // Gold pass card (Claude tokens): medallion, season
        // id, smooth tier track with nodes, rating + ends
        // as native chips. Data/copy unchanged and honest:
        // no pass exists to buy, money stays off.
        const tierIndex = myTier ? tierState.index : -1;
        const head = el("div", "cut gd pad sp-hero");
        const heroTop = el("div", "sp-hero-top");
        const medallion = el("span", "sp-medallion");
        // Step460K: ChatGPT season-token art in the pass
        // medallion (was the generic crest glyph).
        medallion.appendChild(art(SEASON_TOKEN_SRC,
            "sp-medallion-art", "", false));
        const headMid = el("div", "sp-hero-mid");
        headMid.appendChild(el("span", "sp-eyebrow",
            "SEASON PASS · FREE TRACK"));
        const titleRow = el("span", "sp-title-row");
        const title = el("span",
            "p3d-seasons__line--big p3d-seasons__straight sp-title",
            seasonLabel(this.season.seasonId));
        setVar(title, "--z", "2.2em");
        titleRow.append(title, protoTag(this.doc,
            myTier ? `Season tier ${tierName(myTier)}`
                : "This season", "g"));
        headMid.appendChild(titleRow);
        headMid.appendChild(el("span", "sp-hero-note",
            "At season end your visible rating resets to 1,000. " +
            "Rewards are paid for the season tier you " +
            "finish in. Season tier is not your rank."));
        heroTop.append(medallion, headMid);
        head.appendChild(heroTop);
        const trackRow = el("div", "sp-track-row");
        const bar = el("span", "br sp-bar");
        setVar(bar, "--v", tierIndex >= 0
            ? `${Math.round(tierState.fraction * 100)}%`
            : "0%");
        bar.appendChild(el("i"));
        trackRow.appendChild(bar);
        const nodes = el("span", "sp-nodes");
        TIER_ORDER.forEach((tier, i) => {
            const node = el("span",
                "sp-node" + (i < tierIndex ? " is-done"
                    : i === tierIndex ? " is-current" : ""),
                tier.charAt(0));
            node.setAttribute?.("aria-label", tierName(tier));
            nodes.appendChild(node);
        });
        trackRow.appendChild(nodes);
        head.appendChild(trackRow);
        const chipRow = el("div", "sp-chip-row");
        chipRow.appendChild(el("span", "sp-chip sp-chip--rating",
            meRating !== null
                ? `Rating ${meRating.toLocaleString("en-US")}` +
                    (tierState.nextTier
                        ? ` · ${tierState.toNext} to ` +
                            `${tierName(tierState.nextTier)} ` +
                            "season tier"
                        : " · top season tier")
                : "Rating —"));
        const ends = formatSeasonEnd(this.season.endsAt);
        const endsValue = el("span",
            "p3d-seasons__straight sp-chip sp-chip--ends",
            ends || "—");
        setVar(endsValue, "--z", "1.6em");
        chipRow.appendChild(endsValue);
        head.appendChild(chipRow);
        this.bodyEl.appendChild(head);

        // ---- pass banner: no pass exists, say what does --
        const passRow = el("div", "sp-pass-banner");
        passRow.appendChild(el("span", "sp-pass-pill", "SOON"));
        passRow.appendChild(el("span",
            "lb p3d-seasons__pass sp-pass-text",
            "Season Pass · SOON — no pass to buy. " +
            "Tier rewards are free; finish in a tier to earn it. " +
            "Money is off — no payment is taken here."));
        // Step506 (11): no second "Your tier" tag here - the
        // hero already names the season tier once.
        this.bodyEl.appendChild(passRow);
        this.bodyEl.appendChild(
            protoSec(this.doc, "Tier rewards"));

        // ---- tier track (real tiers + rewards) ----
        const rewards = (this.season.rewards &&
            typeof this.season.rewards === "object")
            ? this.season.rewards : {};
        const track = el("div", "trk2");
        let shown = 0;
        TIER_ORDER.forEach((tier, i) => {
            if (!rewards[tier]) return;
            shown += 1;
            const mine = myTier === tier;
            const done = tierIndex > i;
            const cell = el("div",
                `tier${mine ? " cur" : done ? " done" : ""}`);
            const stateBar = el("span", "no", tier);
            stateBar.className = "no sp-state";
            stateBar.textContent = `${tier} · ` + (mine
                ? "YOUR TIER" : done ? "✓ REACHED" : "AHEAD");
            cell.appendChild(stateBar);
            const rw = el("div",
                `rw cut c ce p3d-seasons__reward` +
                (mine ? " cl p3d-seasons__reward--mine" : ""));
            setVar(rw, "--g", ".4em");
            // Step397: tier card art is the frame sequence
            // itself (Bronze->Diamond visibly different),
            // not one identical gold crest for every tier.
            const frameWrap = el("span",
                "p3d-seasons__tier-frame");
            frameWrap.style.position = "relative";
            frameWrap.style.width = "3.6em";
            frameWrap.style.height = "3.6em";
            frameWrap.style.flex = "none";
            frameWrap.style.display = "inline-flex";
            const frameDisc = art(tierBadgeSrc(tier),
                "sp-tier-badge", `${tierName(tier)} badge`);
            const frameArt = el("span",
                "p3d-seasons__frame-art");
            frameArt.style.position = "absolute";
            frameArt.style.inset = "0";
            paintFrame(frameArt,
                `frame-${String(tier).toLowerCase()}`);
            frameWrap.append(frameDisc, frameArt);
            rw.appendChild(frameWrap);
            const tierTitle = el("span", "h sp-tier-name",
                tierName(tier));
            setVar(tierTitle, "--z", "1.3em");
            rw.appendChild(tierTitle);
            rw.appendChild(el("span",
                "t sm m p3d-seasons__line p3d-seasons__dim",
                rewardText(rewards[tier])));
            cell.appendChild(rw);
            track.appendChild(cell);
        });
        if (shown === 0) {
            this.bodyEl.appendChild(el("div",
                "t sm m p3d-seasons__line p3d-seasons__dim",
                "No tier rewards listed for this season."));
        } else {
            this.bodyEl.appendChild(track);
        }

        // ---- two columns: earn XP / your season + frames ----
        const two = el("div", "two");
        const left = el("div", "c");
        left.appendChild(protoSec(this.doc, "Earn XP"));
        const xpList = el("div", "lst");
        for (const [icon, label, xp] of [
            // Step460K: season icon art for the real XP rows
            // (decorative; the XP amounts stay the server's).
            ["season-icon-xp-boost", "Play any match",
                XP_PER_MATCH],
            ["season-icon-premium-crown",
                "Win a match (bonus)", XP_WIN_BONUS]
        ]) {
            const row = el("div", "li");
            const value = el("span", "lm p3d-seasons__straight", `+${xp} XP`);
            setVar(value, "--z", "1.6em");
            row.append(art(`/assets/design/${icon}.webp`,
                "sp-earn-icon", ""),
                el("span", "f1 nm", label), value);
            xpList.appendChild(row);
        }
        left.appendChild(xpList);
        left.appendChild(el("p", "t sm m",
            "Higher stakes earn more XP. XP raises your level, " +
            "not your rating."));
        two.appendChild(left);

        const right = el("div", "c");
        right.appendChild(protoSec(this.doc, "Your season"));
        if (this.meError || !me) {
            right.appendChild(el("div",
                "t m p3d-seasons__line",
                "Your season could not be loaded. " +
                "The season above is still current."));
        } else {
            const mine = el("div",
                "cut gd pad c p3d-seasons__reward " +
                "p3d-seasons__reward--mine");
            mine.appendChild(el("span", "lb",
                "Your tier reward at season end"));
            const rewardLine = el("span",
                "go p3d-seasons__line p3d-seasons__gold p3d-seasons__straight",
                rewardText(me.reward));
            setVar(rewardLine, "--z", "1.7em");
            mine.appendChild(rewardLine);
            mine.appendChild(el("span", "t sm m",
                seasonLabel(me.seasonId || this.season.seasonId)));
            right.appendChild(mine);

            right.appendChild(protoSec(this.doc, "YOUR FRAMES"));
            // Step395: frame art in sequence Bronze -> Diamond
            // (then season), name + season text kept.
            // Step450D cycle18: the same tier frame earned in
            // two seasons is two grant rows (UNIQUE user+season)
            // but ONE frame - listing both rows showed two
            // IN USE tags and two REMOVE buttons for the single
            // equipped frame. Group by frameId, seasons kept
            // as provenance in the line.
            const ownedById = new Map();
            if (Array.isArray(me.ownedFrames)) {
                for (const frame of me.ownedFrames) {
                    if (!ownedFrameText(frame)) continue;
                    const group = ownedById.get(frame.frameId) ||
                        { frame, seasons: [] };
                    if (!group.seasons.includes(frame.seasonId)) {
                        group.seasons.push(frame.seasonId);
                    }
                    ownedById.set(frame.frameId, group);
                }
            }
            const owned = [...ownedById.values()]
                .map((group) => {
                    const seasons = group.seasons.slice().sort();
                    const base = ownedFrameText({
                        ...group.frame, seasonId: seasons[0]
                    });
                    return {
                        frame: group.frame,
                        line: seasons.length > 1
                            ? base.replace(
                                seasonLabel(seasons[0]),
                                `Seasons ${seasons.join(", ")}`)
                            : base
                    };
                })
                .sort((a, b) =>
                    frameRank(a.frame.frameId) -
                        frameRank(b.frame.frameId) ||
                    a.line.localeCompare(b.line));
            if (owned.length === 0) {
                right.appendChild(el("div",
                    "t sm m p3d-seasons__line p3d-seasons__dim",
                    "No season frames yet. Finish a season to " +
                    "earn your tier's profile frame."));
            } else {
                const list = el("div", "lst");
                for (const { frame, line } of owned) {
                    const row = el("div", "li p3d-seasons__reward");
                    const wrap = el("span",
                        "p3d-seasons__frame-wrap");
                    wrap.style.position = "relative";
                    wrap.style.width = "3.6em";
                    wrap.style.height = "3.6em";
                    wrap.style.flex = "none";
                    wrap.style.display = "inline-flex";
                    const disc = el("span",
                        "p3d-seasons__frame-disc", "8");
                    disc.style.position = "absolute";
                    disc.style.inset = "17%";
                    disc.style.borderRadius = "50%";
                    disc.style.display = "grid";
                    disc.style.placeItems = "center";
                    disc.style.background =
                        "radial-gradient(circle at 35% 30%," +
                        "#2e4a3a,#0a1a12)";
                    disc.style.color = "#eef1e8";
                    disc.style.fontWeight = "800";
                    const art = el("span",
                        "p3d-seasons__frame-art");
                    art.style.position = "absolute";
                    art.style.inset = "0";
                    paintFrame(art, frame.frameId);
                    wrap.append(disc, art);
                    row.append(wrap,
                        el("span", "f1 nm", line));
                    // Step445A: every row here is a frame the
                    // server says this player earned, so each
                    // can be equipped; the one in use says so
                    // and can be removed. No row, no button -
                    // an unearned frame is never offered.
                    const equippedId = me &&
                        typeof me.equippedFrame === "string"
                        ? me.equippedFrame : null;
                    const canEquip = this.ws5Client &&
                        typeof this.ws5Client.equipFrame ===
                            "function";
                    if (frame.frameId === equippedId) {
                        row.className +=
                            " p3d-seasons__frame--in-use";
                        row.appendChild(protoTag(
                            this.doc, "IN USE", "g"));
                        const remove = el("button",
                            "b q p3d-seasons__frame-btn " +
                            "p3d-seasons__frame-remove",
                            "REMOVE");
                        remove.type = "button";
                        remove.disabled = this._frameBusy ||
                            !canEquip;
                        remove.setAttribute?.("aria-label",
                            `Remove ${line} from your avatar`);
                        remove.setAttribute?.("data-frame-id",
                            frame.frameId);
                        remove.addEventListener("click",
                            () => this._equipFrame(null));
                        row.appendChild(remove);
                    } else {
                        const equip = el("button",
                            "b q p3d-seasons__frame-btn " +
                            "p3d-seasons__frame-equip",
                            "EQUIP");
                        equip.type = "button";
                        equip.disabled = this._frameBusy ||
                            !canEquip;
                        equip.setAttribute?.("aria-label",
                            `Equip ${line} on your avatar`);
                        equip.setAttribute?.("data-frame-id",
                            frame.frameId);
                        equip.addEventListener("click",
                            () => this._equipFrame(
                                frame.frameId));
                        row.appendChild(equip);
                    }
                    list.appendChild(row);
                }
                right.appendChild(list);
            }
        }
        two.appendChild(right);
        this.bodyEl.appendChild(two);

        // ---- Step460K season collection preview ----
        // ChatGPT badge/avatar/icon art, display only. It is
        // NOT a reward, product or currency yet: no earn, no
        // buy, no claim, money off. The avatar/badge shop
        // surface is batch H; seasonAssets.js is the staged
        // mapping it can consume after merge.
        this.bodyEl.appendChild(
            protoSec(this.doc, "Season collection"));
        const collection = el("div", "sp-collection");
        collection.appendChild(el("p", "sp-collection-note",
            "Collection preview · SOON — this art is not a " +
            "reward yet. It cannot be earned or bought, and " +
            "no payment is taken here."));
        const themes = el("div", "sp-themes");
        for (const theme of SEASON_COLLECTION) {
            const cell = el("div", "sp-theme");
            const artWrap = el("span", "sp-theme-art");
            artWrap.append(
                art(theme.avatar, "sp-theme-avatar",
                    `${theme.label} avatar`),
                art(theme.badge, "sp-theme-badge",
                    `${theme.label} badge`));
            cell.append(artWrap,
                el("span", "sp-theme-name", theme.label));
            themes.appendChild(cell);
        }
        collection.appendChild(themes);
        const strip = el("div", "sp-icon-strip");
        for (const icon of SEASON_ICONS) {
            const cell = el("div", "sp-icon-cell");
            cell.append(
                art(icon.src, "sp-icon-art", icon.label),
                el("span", "sp-icon-name", icon.label));
            strip.appendChild(cell);
        }
        collection.appendChild(strip);
        this.bodyEl.appendChild(collection);
        this._restoreFrameFocus(focusLabel);
            this._restoreScroll453?.();
    }


}