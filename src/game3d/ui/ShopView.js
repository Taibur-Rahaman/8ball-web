// ============================================================
// SHOP (Wave 26 B7; Wave 24-B origin, 2026-12-17)
// ============================================================
//
// The prototype's shop page: Cues / Skins / Badges / Avatars
// tabs over the real inventory - cues from GET /api/cues
// (CueShop), board designs + temporary skins from
// /api/rewards/me, badges + avatars from the profile cosmetics
// payload. Nothing here invents a price or an owned flag: a
// pane whose client was not wired says so and offers the way
// to the screen that has it.
//
// Sir's Wave 24-B decision stands: while the server says the
// deposit rail is closed this screen says DEPOSIT SOON in
// plain words and sells no USDT. Coins are earned, never sold.

import { formatUsdt } from "../../shared/money.js";
import CueShop from "./CueShop.js";
import { slotUrl } from "./branding.js";
import {
    pel, setVar, protoPage, protoIcon, protoTag, protoEmpty,
    protoAvatar, clearNode
} from "./protoPage.js";
import { wireTabPanel } from "./tablist.js";
import { swapIn } from "./motion.js";
import { AVATARS, AVATAR_IDS, isAvatar } from "./avatars.js";
import { paintBadgeTemplate } from "./badges.js";
import { humanIdLabel } from "./resourceArt.js";
import {
    BADGES, BADGE_IDS
} from "../../../shared/badges/badgeCatalogue.js";

import { shopArt, SHOP_TABS, SHOP_FEATURED, SHOP_BALLS,
    SHOP_CUES } from "./shopAssets.js";
const TABS = SHOP_TABS;

const STYLE_ID = "pool3d-shop-style";

/* Step 328 Batch C: design density for Shop/Avatars - 4-column
   84x106 avatar tiles (was 2-col ~172x150), compact DEPOSIT SOON
   banner and BUY-SOON strip with scroll room so it never sits
   behind the tab bar, rounded green-black, lime #c6ff5a, capped
   width on desktop (phone-landscape design, no stretched rows).
   Screen-scoped (.b328-shop); prices/ownership untouched. */
const CSS = `
.px.b328-shop .pbd { gap:10px; padding:12px 14px 32px; }
.px.b328-shop .pbd > .cut.gd { padding:9px 12px; border-radius:14px;
    clip-path:none; background:#161f16;
    border:1px solid rgba(247,210,80,.4); gap:10px; }
.px.b328-shop .pbd > .cut.gd::before { display:none; }
.px.b328-shop .pbd > .cut.gd .h { font-size:16px; color:#f7d250; }
.px.b328-shop .pbd > .cut.gd .t { font-size:12.5px; line-height:1.35; }
.px.b328-shop .pn.on { gap:9px; }
.px.b328-shop .pn .t.m { font-size:12.5px; line-height:1.35; margin:0; }
.px.b328-shop .sec .h { font-size:14px; letter-spacing:.09em; }
.px.b328-shop .pn > .cut.on, .px.b328-shop .pn > .cut.pad.r {
    padding:10px 12px; border-radius:16px; clip-path:none;
    background:#161f16; border:1px solid rgba(237,239,232,.1);
    gap:12px; align-items:center; }
.px.b328-shop .pn > .cut.on { border-color:rgba(198,255,90,.45);
    background:#20291a; }
.px.b328-shop .pn > .cut::before { display:none; }
.px.b328-shop .pn > .cut .h { font-size:17px; }
.px.b328-shop .pn > .cut .lb { font-size:11px; }
.px.b328-shop .pn > .cut .t { font-size:12.5px; line-height:1.35; }
.px.b328-shop .pn > .cut .avw { width:54px; height:54px; }
.px.b328-shop .pn > .cut .b.s { min-height:44px; padding:0 16px;
    font-size:13px; border-radius:11px; clip-path:none; flex:none;
    color:#0b0f05; background:#c6ff5a; border:1px solid #c6ff5a; }
.px.b328-shop .pn > .cut .b.s::before { display:none; }
/* Avatar / badge / skin tiles: design 4-col 84x106. */
.px.b328-shop .pn > .gd2 { display:grid; gap:8px;
    grid-template-columns:repeat(4, minmax(0,1fr)); }
.px.b328-shop .pn > .gd2 > .cut { height:106px; padding:8px 4px;
    border-radius:14px; clip-path:none; background:#161f16;
    border:1px solid rgba(237,239,232,.09); gap:5px;
    justify-content:center; overflow:hidden; }
.px.b328-shop .pn > .gd2 > .cut::before { display:none; }
.px.b328-shop .pn > .gd2 > .cut.on { border-color:rgba(198,255,90,.6);
    background:#20291a; }
.px.b328-shop .pn > .gd2 .avw { width:46px; height:46px; padding:0; }
.px.b328-shop .pn > .gd2 .h { font-size:13px; }
.px.b328-shop .pn > .gd2 .t { font-size:11.5px; line-height:1.2;
    white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
    max-width:100%; }
.px.b328-shop .pn > .gd2 .tg { height:19px; padding:0 6px;
    border-radius:999px; font-size:9.5px; }
.px.b328-shop .pn > .gd2 .i { width:42px; height:42px; }
/* Step441D: skins USE was 34px tall */
.px.b328-shop .pn > .gd2 .b.s { min-height:40px; padding:0 10px;
    font-size:12px; border-radius:9px; clip-path:none; }
.px.b328-shop .lst .li { min-height:48px; padding:7px 10px;
    border-radius:12px; background:#161f16; font-size:13px; }
/* Step340 batch5A (FinalCues/FinalAvatars P/L): section
   labels 11px, avatar tile name 11.5px / state 11px
   (design), hero row taller, BUY-SOON 44px, entrance /
   press motion. Task pages in design (no tab bar) -
   PAGE_OF_VIEW escalation to parent. */
.px.b328-shop .sec .h { font-size:11px; letter-spacing:.12em; }
.px.b328-shop .pn > .gd2 .t { font-size:11.5px; font-weight:700; }
.px.b328-shop .pn > .gd2 .tg { font-size:11px; }
.px.b328-shop .pn > .cut.on { min-height:96px; }
.px.b328-shop .pn > .cut.pad.r .b.s { min-height:44px; }
.px.b328-shop .pbd { animation:p3d-shop-in .28s ease-out; }
@keyframes p3d-shop-in { from { opacity:0;
    transform:translateY(8px); } }
.px.b328-shop .pn > .gd2 > .cut:active,
.px.b328-shop .pn .b.s:active { transform:scale(.96); }
.px.b328-shop .pn > .gd2 > .cut, .px.b328-shop .pn .b.s {
    transition:transform .14s ease-out; }
@media (prefers-reduced-motion: reduce) {
    .px.b328-shop .pbd { animation:none; }
    .px.b328-shop .pn > .gd2 > .cut,
    .px.b328-shop .pn .b.s { transition:none; } }
@media (min-width:700px) {
    /* Step 353 batch 1 wide: full shell, tiles stretch
       and grow instead of 92px phone tiles top-left in a
       980px cap (Sir video). */
    .px.b328-shop .pbd { width:100%; max-width:none;
        margin-inline:auto; padding:14px 18px 32px; }
    .px.b328-shop .pn > .gd2 {
        grid-template-columns:
            repeat(auto-fill, minmax(140px, 1fr));
        justify-content:start; }
    .px.b328-shop .pn > .gd2 > .cut { height:132px; }
    .px.b328-shop .pn > .gd2 .avw { width:60px;
        height:60px; }
    .px.b328-shop .pn > .gd2 .i { width:56px;
        height:56px; }
    .px.b328-shop .pn > .cut.on, .px.b328-shop .pn > .cut.pad.r {
        max-width:none; }
}
@media (min-width:1100px) {
    .px.b328-shop .pn > .gd2 {
        grid-template-columns:
            repeat(auto-fill, minmax(170px, 1fr)); }
    .px.b328-shop .pn > .gd2 > .cut { height:150px; }
}
@media (min-width:700px) and (max-height:560px) {
    .px.b328-shop .pbd { gap:7px; padding-top:9px; }
    .px.b328-shop .pbd > .cut.gd { padding:6px 11px; }
    .px.b328-shop .pbd > .cut.gd .t { white-space:nowrap;
        overflow:hidden; text-overflow:ellipsis; }
    .px.b328-shop .pn.on { gap:7px; }
    .px.b328-shop .pn > .t.m { display:none; }
    .px.b328-shop .pn > .cut.on { padding:7px 11px; }
    .px.b328-shop .pn > .cut .avw { width:42px; height:42px; }
}
/* Step353 batch5 (FinalAvatarsP/L): Doomsday hero +
   edition card, design art, BUY SOON (no price exists),
   looks-only note card, L/W two columns (hero/edition/
   yours left, shop/earned right like design L). */
.px.b328-shop .b353-av-cols { display:flex;
    flex-direction:column; gap:9px; }
.px.b328-shop .b353-av-col { display:flex;
    flex-direction:column; gap:9px; min-width:0; }
.px.b328-shop .b353-doom-hero { display:flex; gap:14px;
    align-items:center; padding:14px 15px;
    border-radius:16px; clip-path:none;
    background:linear-gradient(180deg,#20291a,#0d120d);
    border:1px solid rgba(247,210,80,.35); }
.px.b328-shop .b353-doom-hero::before { display:none; }
.px.b328-shop .b353-doom-art { width:88px; height:88px;
    border-radius:50%; object-fit:cover; flex:none;
    border:2px solid rgba(242,112,42,.65); }
.px.b328-shop .b353-doom-text { display:flex;
    flex-direction:column; gap:5px; flex:1; min-width:0; }
.px.b328-shop .b353-doom-name { font-size:22px;
    font-weight:800; line-height:1.05; }
.px.b328-shop .b353-doom-copy { font-size:12.5px;
    line-height:1.35; opacity:.82; }
.px.b328-shop .b353-doom-buy { min-height:40px;
    padding:0 16px; text-align:center;
    margin-top:3px; border-radius:11px; clip-path:none;
    font-size:14px; font-weight:800; letter-spacing:.04em;
    color:#141005; background:linear-gradient(180deg,
    #ffe27a,#f7d250); border:1px solid #f7d250; }
.px.b328-shop .b353-doom-buy::before { display:none; }
.px.b328-shop .b353-looks { padding:11px 14px;
    border-radius:14px; clip-path:none; font-size:12.5px;
    line-height:1.4; background:#101a24;
    border:1px solid rgba(120,170,220,.28); }
.px.b328-shop .b353-looks::before { display:none; }
.px.b328-shop .b353-edition { display:flex; gap:14px;
    align-items:center; padding:12px 14px;
    border-radius:16px; clip-path:none;
    background:linear-gradient(180deg,#241407,#120b06);
    border:1px solid rgba(242,112,42,.45); }
.px.b328-shop .b353-edition::before { display:none; }
.px.b328-shop .b353-edition-tile { display:flex;
    flex-direction:column; align-items:center; gap:4px;
    width:84px; flex:none; padding:9px 4px;
    border-radius:14px; background:#171008;
    border:1px solid rgba(242,112,42,.4);
    font-size:11.5px; font-weight:700; }
.px.b328-shop .b353-edition-tile img { width:52px;
    height:52px; border-radius:50%; object-fit:cover; }
.px.b328-shop .b353-edition-soon { font-size:11px;
    color:#f7d250; letter-spacing:.06em; }
.px.b328-shop .b353-edition-text { display:flex;
    flex-direction:column; gap:4px; flex:1; min-width:0; }
.px.b328-shop .b353-edition-title { font-size:14px;
    font-weight:800; }
.px.b328-shop .b353-edition-copy { font-size:12px;
    line-height:1.4; opacity:.82; }
.px.b328-shop .b353-see-cue { align-self:flex-start;
    min-height:36px; padding:0 4px; background:none;
    border:0; color:#ff9a4d; font-size:13px;
    font-weight:800; cursor:pointer; }
.px.b328-shop .b353-av-col .gd2 { display:grid; gap:8px;
    grid-template-columns:repeat(4, minmax(0,1fr)); }
.px.b328-shop .b353-av-col .gd2 > .cut { height:106px;
    padding:8px 4px; border-radius:14px; clip-path:none;
    background:#161f16; border:1px solid
    rgba(237,239,232,.09); gap:5px;
    justify-content:center; overflow:hidden; }
.px.b328-shop .b353-av-col .gd2 > .cut::before {
    display:none; }
.px.b328-shop .b353-av-col .gd2 > .cut.on {
    border-color:rgba(198,255,90,.6); background:#20291a; }
.px.b328-shop .b353-av-col .gd2 .avw { width:46px;
    height:46px; padding:0; }
.px.b328-shop .b353-av-col .gd2 .t { font-size:11.5px;
    font-weight:700; line-height:1.2; white-space:nowrap;
    overflow:hidden; text-overflow:ellipsis;
    max-width:100%; }
.px.b328-shop .b353-av-col .gd2 .tg { height:19px;
    padding:0 6px; border-radius:999px; font-size:11px; }
.px.b328-shop .b353-av-col > .cut.pad.r { padding:10px 12px;
    border-radius:16px; clip-path:none; background:#161f16;
    border:1px solid rgba(237,239,232,.1); gap:12px;
    align-items:center; }
.px.b328-shop .b353-av-col > .cut::before { display:none; }
.px.b328-shop .b353-av-col > .cut .h { font-size:17px; }
.px.b328-shop .b353-av-col > .cut .t { font-size:12.5px;
    line-height:1.35; }
.px.b328-shop .b353-av-col > .cut .b.s { min-height:44px;
    padding:0 16px; font-size:13px; border-radius:11px;
    clip-path:none; flex:none; color:#141005;
    background:linear-gradient(180deg,#ffe27a,#f7d250);
    border:1px solid #f7d250; opacity:1;
    display:inline-flex; align-items:center;
    justify-content:center; text-align:center; }
.px.b328-shop .b353-av-col > .cut .b.s::before {
    display:none; }
@media (min-width:700px) {
    .px.b328-shop .b353-av-cols { display:grid;
        grid-template-columns:minmax(0,1fr) minmax(0,1fr);
        column-gap:16px; align-items:start;
        width:100%; max-width:100%; box-sizing:border-box; }
    .px.b328-shop .b353-av-col { min-width:0;
        max-width:100%; box-sizing:border-box; }
    .px.b328-shop .b353-av-col > * { min-width:0;
        max-width:100%; box-sizing:border-box; }
    .px.b328-shop .b353-av-col > .cut.pad.r {
        flex-wrap:wrap; }
    .px.b328-shop .b353-av-col > .cut.pad.r .f1 {
        min-width:0; }
    .px.b328-shop .b353-av-col .gd2 {
        grid-template-columns:
            repeat(auto-fill, minmax(min(120px,100%), 1fr));
        max-width:100%; box-sizing:border-box; }
    .px.b328-shop .b353-av-col .gd2 > .cut {
        min-width:0; max-width:100%;
        box-sizing:border-box; }
}
/* Step398 (live wide clip, head cb03c7af): the >=700
   auto-fill minmax(min(120px,100%),1fr) tracks are sized
   from the grid's own width, so the last card sat flush
   on the column edge and any live-only narrowing
   (scrollbar, zoom, ancestor clip) cut the 5th card and
   the EARNED heading. Explicit minmax(0,1fr) column
   counts per breakpoint cannot overflow the column by
   construction: the 5th card either fits whole or wraps
   to the next row. Headings wrap instead of clipping.
   Portrait (<700) keeps the design 4-col grid. */
.px.b328-shop .pbd, .px.b328-shop .pn.on {
    min-width:0; max-width:100%; box-sizing:border-box; }
.px.b328-shop .b353-av-col .sec {
    min-width:0; max-width:100%; }
.px.b328-shop .b353-av-col .sec .h {
    min-width:0; white-space:normal;
    overflow-wrap:anywhere; }
.px.b328-shop .b353-av-col .sec::after { min-width:12px; }
.px.b328-shop .b353-av-col .gd2 {
    width:100%; min-width:0; max-width:100%;
    box-sizing:border-box; }
.px.b328-shop .b353-av-col .gd2 > .cut {
    min-width:0; max-width:100%; box-sizing:border-box; }
.px.b328-shop .b353-av-col .gd2 .t,
.px.b328-shop .b353-av-col .gd2 .tg {
    min-width:0; max-width:100%; }
@media (min-width:700px) {
    .px.b328-shop .b353-av-cols {
        grid-template-columns:repeat(2, minmax(0,1fr));
        width:100%; }
    .px.b328-shop .b353-av-col { width:100%; }
    .px.b328-shop .b353-av-col .gd2 {
        grid-template-columns:repeat(3, minmax(0,1fr)); }
}
@media (min-width:1024px) {
    .px.b328-shop .b353-av-col .gd2 {
        grid-template-columns:repeat(4, minmax(0,1fr)); }
}
@media (min-width:1440px) {
    .px.b328-shop .b353-av-col .gd2 {
        grid-template-columns:repeat(5, minmax(0,1fr)); }
}
@media (min-width:1800px) {
    .px.b328-shop .b353-av-col .gd2 {
        grid-template-columns:repeat(6, minmax(0,1fr)); }
}
/* Step421D1 (Batch D Avatars P1+P2): design-size tiles
   in portrait; landscape compact hero/edition + slim
   coming-soon strip so the grid is not cut behind the
   dock (dock hidden on Shop; page uses full height). */
.px.b328-shop .pbd{padding-bottom:18px}
.px.b328-shop .b353-av-col .gd2 > .cut{height:118px}
.px.b328-shop .b353-av-col .gd2 .avw{width:54px;height:54px}
.px.b328-shop .b353-soon-strip{padding:8px 12px!important}
.px.b328-shop .b353-soon-strip .h{font-size:14px}
.px.b328-shop .b353-soon-strip .t{font-size:11.5px}
@media (orientation:landscape) and (max-height:560px){
.px.b328-shop .pbd{gap:6px;padding:8px 14px 12px}
.px.b328-shop .b353-av-col{gap:7px}
.px.b328-shop .b353-doom-hero{padding:9px 12px}
.px.b328-shop .b353-doom-art{width:56px;height:56px}
.px.b328-shop .b353-doom-name{font-size:18px}
.px.b328-shop .b353-doom-buy{min-height:38px}
.px.b328-shop .b353-looks{padding:7px 11px;font-size:11.5px}
.px.b328-shop .b353-edition{padding:8px 11px}
.px.b328-shop .b353-edition-tile{width:64px;padding:6px 3px}
.px.b328-shop .b353-edition-tile img{width:38px;height:38px}
.px.b328-shop .b353-av-col .gd2 > .cut{height:92px}
.px.b328-shop .b353-av-col .gd2 .avw{width:42px;height:42px}
}
/* Step426D cycle3: BUY-SOON muted gold everywhere in
   shop (bright yellow read as live while money OFF);
   skin tiles get a cloth swatch (below) and two-line
   names (Mahogany Wood was clipped italic one-line). */
.px.b328-shop .b353-doom-buy{opacity:.68;filter:saturate(.55)}
/* Step430D: ball disc overflowed the cloth and covered the
   tile name in landscape - clip cloth, cap icon to cloth. */
.px.b328-shop .p3d-shop__cloth{width:100%;height:44px;border-radius:10px;border:1px solid rgba(237,239,232,.16);display:grid;place-items:center;flex:none;overflow:hidden}
.px.b328-shop .p3d-shop__cloth .i{width:30px;height:30px;max-width:100%;max-height:100%}
.px.b328-shop .p3d-shop__cloth .i svg{width:100%;height:100%;display:block}
.px.b328-shop .pn>.gd2>.cut{height:124px;justify-content:flex-start;padding-top:10px}
.px.b328-shop .pn>.gd2 .h{font-style:normal;font-size:12.5px;line-height:1.15;text-align:center;white-space:normal}
@media (orientation:landscape) and (max-height:560px){.px.b328-shop .pn>.gd2>.cut{height:118px}.px.b328-shop .p3d-shop__cloth{height:36px}.px.b328-shop .p3d-shop__cloth .i{width:26px;height:26px}}
.px.b328-shop .p3d-shop__skin-preview{gap:6px;border-radius:16px;clip-path:none;background:#161f16;border:1px solid rgba(198,255,90,.45);padding:12px}
.px.b328-shop .p3d-shop__cloth--big{height:84px}
.px.b328-shop .p3d-shop__tile--previewing{outline:1.5px solid #C6FF5A;outline-offset:-1.5px}
/* Step458C native depth: cue/badge/avatar/skin cards
   lift off the ground (inset highlight + drop shadow),
   selected keeps its lime ring above the shadow,
   avatar discs carry a frame ring, press spring on
   every tappable card. */
.px.b328-shop .pn>.gd2>.cut,
.px.b328-shop .pn>.cut,
.px.b328-shop .b353-doom-hero,
.px.b328-shop .b353-edition,
.px.b328-shop .lst .li{
 box-shadow:inset 0 1px 0 rgba(255,255,255,.07),
  0 10px 24px rgba(0,0,0,.45)}
.px.b328-shop .pn>.gd2>.cut.on{
 box-shadow:inset 0 1px 0 rgba(255,255,255,.08),
  0 0 0 1px rgba(198,255,90,.55),
  0 10px 24px rgba(0,0,0,.45)}
.px.b328-shop .pn>.gd2 .avw{
 box-shadow:0 0 0 2px rgba(198,255,90,.55),
  0 6px 16px rgba(0,0,0,.5)}
.px.b328-shop .pn button.cut{
 transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.px.b328-shop .pn button.cut:active{
 transform:scale(.96);transition-duration:.06s}
@media (prefers-reduced-motion:reduce){
 .px.b328-shop .pn button.cut{transition:none!important}}
/* Step460H (Sir 29 Dec): real game feel + honest state.
   Every tile says its state in words AND colour: lime
   ring + check = in use / featured, plain = owned and
   usable, dim + dashed = not owned (demo preview /
   SOON, money OFF, nothing charged). Transform/opacity
   press only; dock untouched. */
.px.b328-shop .pn>.gd2>.cut{position:relative;
 background:linear-gradient(180deg,#161f16,#0d120d)}
.px.b328-shop .pn>.gd2>.cut.p3d-shop__tile--inuse,
.px.b328-shop .pn>.gd2>.cut.p3d-shop__tile--featured{
 border-color:#c6ff5a;background:linear-gradient(180deg,#1e2c12,#121c0a);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.1),
  0 0 0 1.5px rgba(198,255,90,.8),
  0 8px 22px rgba(120,200,40,.18)}
.px.b328-shop .pn>.gd2>.cut.p3d-shop__tile--inuse::after,
.px.b328-shop .pn>.gd2>.cut.p3d-shop__tile--featured::after{
 content:"\\2713";position:absolute;top:6px;right:6px;
 width:20px;height:20px;border-radius:50%;display:grid;
 place-items:center;font-size:12px;font-weight:900;
 color:#0b0f05;background:#c6ff5a;z-index:2;
 box-shadow:0 2px 8px rgba(0,0,0,.5)}
.px.b328-shop .pn>.gd2>.cut.p3d-shop__tile--locked{
 border-style:dashed;border-color:rgba(237,239,232,.22);
 background:linear-gradient(180deg,#141812,#0d100c)}
.px.b328-shop .pn>.gd2>.cut.p3d-shop__tile--locked .avw,
.px.b328-shop .pn>.gd2>.cut.p3d-shop__tile--locked>span:first-child{
 filter:grayscale(.75);opacity:.55}
.px.b328-shop .p3d-shop__state{display:inline-grid;
 place-items:center;min-height:22px;padding:0 9px;
 border-radius:999px;font-size:10.5px;font-weight:900;
 letter-spacing:.07em;white-space:nowrap}
.px.b328-shop .p3d-shop__state--inuse{color:#0b0f05;
 background:#c6ff5a}
.px.b328-shop .p3d-shop__state--owned{color:#c6ff5a;
 border:1px solid rgba(198,255,90,.65);
 background:rgba(198,255,90,.1)}
.px.b328-shop .p3d-shop__state--locked{color:#f7d250;
 border:1px solid rgba(247,210,80,.5);
 background:rgba(247,210,80,.08)}
.px.b328-shop .p3d-shop__note{margin:0;font-size:12px;
 opacity:.78;line-height:1.35;display:block;max-width:100%;
 box-sizing:border-box;overflow-wrap:anywhere}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-shop .p3d-shop__cloth--big{height:44px}
 .px.b328-shop .p3d-shop__skin-preview{gap:4px;padding:9px 12px}
 .px.b328-shop .p3d-shop__preview-action{min-height:42px}
 .px.b328-shop .p3d-shop__skins-intro{display:none}}
/* Skins: cloth reads as a real table - cushion edge,
   six pockets, centre sheen (paint only, no layout). */
.px.b328-shop .p3d-shop__cloth{position:relative;
 box-shadow:inset 0 0 0 3px rgba(0,0,0,.45),
  inset 0 0 18px rgba(0,0,0,.55)}
.px.b328-shop .p3d-shop__cloth::after{content:"";
 position:absolute;inset:0;pointer-events:none;
 background:
  radial-gradient(circle at 4% 8%,#050505 0 5px,transparent 6px),
  radial-gradient(circle at 50% 4%,#050505 0 5px,transparent 6px),
  radial-gradient(circle at 96% 8%,#050505 0 5px,transparent 6px),
  radial-gradient(circle at 4% 92%,#050505 0 5px,transparent 6px),
  radial-gradient(circle at 50% 96%,#050505 0 5px,transparent 6px),
  radial-gradient(circle at 96% 92%,#050505 0 5px,transparent 6px),
  radial-gradient(70% 90% at 50% 0%,rgba(255,255,255,.14),
   transparent 60%)}
.px.b328-shop .p3d-shop__skin-preview{
 background:linear-gradient(180deg,#161f16,#0d120d);
 border-color:rgba(198,255,90,.55)}
.px.b328-shop .p3d-shop__preview-action{min-height:48px;
 border-radius:12px;font-size:15px;font-weight:900;
 letter-spacing:.05em;display:grid;place-items:center;
 text-align:center;padding:0 14px;cursor:pointer;
 color:#0b0f05;background:linear-gradient(180deg,#dcff8f,#c6ff5a);
 border:1px solid #c6ff5a;
 transition:transform .14s ease-out}
.px.b328-shop .p3d-shop__preview-action:active{
 transform:scale(.97)}
.px.b328-shop .p3d-shop__preview-action[disabled]{
 cursor:default;transform:none}
.px.b328-shop .p3d-shop__preview-action--inuse{
 color:#c6ff5a;background:rgba(198,255,90,.12)}
.px.b328-shop .p3d-shop__preview-action--soon{
 color:#141005;opacity:.68;filter:saturate(.55);
 background:linear-gradient(180deg,#ffe27a,#f7d250);
 border-color:#f7d250}
@media (prefers-reduced-motion:reduce){
 .px.b328-shop .p3d-shop__preview-action{
  transition:none!important}}
/* Step464: avatar/badge tiles get depth - radial stage,
   glossy art, state glow (were flat discs on flat cards). */
.px.b328-shop .pn > .gd2 > .cut{
 background:radial-gradient(90% 70% at 50% 0%,
  rgba(198,255,90,.10),rgba(198,255,90,0) 60%),
  linear-gradient(180deg,#20291a,#0d120d);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.07),
  0 8px 18px rgba(0,0,0,.35)}
.px.b328-shop .pn > .gd2 .avw{width:54px;height:54px;
 border-radius:50%;overflow:hidden;
 box-shadow:0 0 0 1px rgba(247,210,80,.35),
  0 6px 14px rgba(0,0,0,.5)}
.px.b328-shop .pn > .gd2 > .cut.on .avw{
 box-shadow:0 0 0 2px #c6ff5a,0 0 18px rgba(198,255,90,.35)}
.px.b328-shop .p3d-shop__tile--locked .avw{
 filter:grayscale(.45) brightness(.82)}
/* Step474 cycle42: ChatGPT mockup same-to-same.
   Teal/gold panel, banner header, image tabs, rarity
   frame cards. Money OFF demo labels baked in art. */
.px.b328-shop.shop474 .pt,.px.b328-shop.shop474 .pst{display:none!important}
.px.b328-shop.shop474 .pbd{gap:8px;padding:10px 14px 18px;max-width:1920px;margin-inline:auto;width:100%;box-sizing:border-box}
.px.b328-shop.shop474 .pbd>.cut.gd{display:none}
.s474-head{position:relative;display:flex;align-items:center;gap:10px;padding:8px 14px;border-radius:22px;background:linear-gradient(180deg,#161f16,#0d120d);border:2px solid #c9a44a;box-shadow:inset 0 1px 0 rgba(255,255,255,.25),0 8px 20px rgba(0,0,0,.45);min-height:64px}
.s474-head img{display:block}
.s474-brand{height:52px;width:auto}
.s474-demo{height:26px;width:auto}
.s474-title{height:58px;width:auto;margin-inline:auto}
.s474-cur{position:relative;width:132px;height:38px;flex:none}
.s474-cur .bar{width:100%;height:100%}
.s474-cur .ic{position:absolute;left:-8px;top:50%;transform:translateY(-50%);width:40px;height:40px;object-fit:contain}
.s474-cur .amt{position:absolute;right:10px;top:50%;transform:translateY(-50%);height:24px;width:auto}
.s474-close{flex:none;width:52px;height:52px;padding:0;border:0;background:none;cursor:pointer}
.s474-close img{width:100%;height:100%}
.s474-close:active{transform:scale(.94)}
.s474-tabs{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}
.s474-tab{padding:0;border:0;background:none;cursor:pointer;min-height:44px}
.s474-tab img{width:100%;height:auto;display:block}
.s474-tab:active{transform:scale(.97)}
.s474-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.s474-card{position:relative;aspect-ratio:420/364}
.s474-card .frame{position:absolute;inset:0;width:100%;height:100%}
.s474-card .nm{position:absolute;top:3.5%;left:12%;right:12%;height:11%;object-fit:contain}
.s474-card .rar{position:absolute;top:14.5%;left:32%;right:32%;height:7%;object-fit:contain}
.s474-card .art-ball{position:absolute;top:23%;left:50%;transform:translateX(-50%);width:42%;aspect-ratio:1;object-fit:contain}
.s474-card .art-cue{position:absolute;top:27%;left:4%;width:92%;object-fit:contain}
.s474-card .badge{position:absolute;top:24%;left:-2%;width:30%;object-fit:contain;z-index:2}
.s474-card .foot{position:absolute;left:6%;right:6%;bottom:4.5%;display:flex;align-items:center;gap:6px}
.s474-card .foot .ic{width:11%;aspect-ratio:1;object-fit:contain}
.s474-card .foot .amt{height:26px;width:auto;max-width:34%;object-fit:contain}
.s474-card .act{margin-left:auto;width:52%;padding:0;border:0;background:none;cursor:not-allowed}
.s474-card .act img{width:100%;display:block}
.s474-card .act.wide{margin-inline:auto;width:62%}
.s474-note{color:#9fb08c;font-size:12.5px;font-weight:500;margin:0;text-align:center}
.px.b328-shop.shop474 .pn.on{gap:10px}
.px.b328-shop.shop474 .pn>.cut,.px.b328-shop.shop474 .pn .gd2>.cut{background:linear-gradient(180deg,#161f16,#0d120d);border-color:rgba(198,255,90,.35)}
@media (max-width:700px){
 .s474-head{flex-wrap:wrap;justify-content:center;padding:8px 10px;border-radius:16px}
 .s474-brand{height:34px}.s474-title{height:38px;order:-1;flex-basis:100%;object-fit:contain}
 .s474-demo{height:18px}.s474-cur{width:96px;height:30px}.s474-cur .ic{width:32px;height:32px}.s474-cur .amt{height:19px}
 .s474-close{width:42px;height:42px;position:absolute;right:8px;top:8px}
 .s474-tabs{display:flex;overflow-x:auto;gap:6px;padding-bottom:2px}.s474-tab{flex:0 0 118px;min-height:44px}
 .s474-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
 .s474-card .foot .amt{height:18px}
 .px.b328-shop.shop474 .pbd{padding:8px 8px 14px}
}
@media (orientation:landscape) and (max-height:560px){
 .s474-head{min-height:48px;padding:4px 12px}.s474-brand{height:36px}.s474-title{height:40px}.s474-demo{height:20px}
 .s474-cur{width:110px;height:32px}.s474-close{width:40px;height:40px}
 .s474-grid{gap:8px}
}
@media (prefers-reduced-motion:reduce){.s474-tab,.s474-close{transition:none!important}}
/* Step475: Sir verdict - teal mockup theme off-guideline,
   table previews bad, background bad, coins/gems wrong
   (USDT direct), cue backgrounds, PUBG-style Inventory,
   native not hybrid-fake. Guideline: near-black green
   #0d120d/#161f16, lime #c6ff5a, gold #f7d250. Native
   DOM/CSS chrome + cards; only item art is imagery. */
.px.b328-shop.shop474{background:radial-gradient(90% 55% at 50% -5%,rgba(198,255,90,.14),transparent 60%),linear-gradient(180deg,#161f16,#070a07 55%)}
.s475-head{display:flex;align-items:center;gap:12px;padding:10px 16px;border-radius:18px;background:linear-gradient(180deg,#20291a,#0d120d);border:1px solid #283528;box-shadow:inset 0 1px 0 rgba(255,255,255,.08),0 10px 24px rgba(0,0,0,.45)}
.s475-brand{font:italic 800 26px "Barlow Condensed",sans-serif;color:#eef1e8;letter-spacing:.04em}.s475-brand b{color:#c6ff5a}
.s475-title{font:italic 800 34px "Barlow Condensed",sans-serif;color:#f7d250;letter-spacing:.14em;margin-inline:auto;text-shadow:0 2px 0 rgba(0,0,0,.5)}
.s475-demo{font-size:11px;font-weight:800;letter-spacing:.08em;color:#0b0f05;background:#f7d250;border-radius:999px;padding:4px 9px}
.s475-usdt{font-weight:800;font-size:15px;color:#c6ff5a;background:rgba(198,255,90,.1);border:1px solid rgba(198,255,90,.45);border-radius:999px;padding:8px 14px;white-space:nowrap}
.s475-close{width:44px;height:44px;border-radius:12px;border:1px solid #283528;background:#161f16;color:#eef1e8;font-size:20px;font-weight:800;cursor:pointer}
.s475-tabs{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.s475-tab{min-height:48px;border-radius:14px;border:1px solid rgba(237,239,232,.14);background:linear-gradient(180deg,#161f16,#0d120d);color:#a9b2a2;font:italic 800 19px "Barlow Condensed",sans-serif;letter-spacing:.08em;cursor:pointer;text-transform:uppercase}
.s475-tab.on{color:#0b0f05;background:linear-gradient(180deg,#dcff8f,#c6ff5a);border-color:#c6ff5a;box-shadow:0 6px 16px rgba(198,255,90,.25)}
.s475-card{position:relative;border-radius:18px;padding:12px 12px 10px;display:flex;flex-direction:column;gap:6px;background:linear-gradient(180deg,#161f16,#0d120d);border:1px solid rgba(237,239,232,.14);box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 10px 20px rgba(0,0,0,.4);overflow:hidden}
.s475-card.r-rare{border-color:rgba(155,226,45,.55)}.s475-card.r-epic{border-color:rgba(198,255,90,.7)}.s475-card.r-legendary{border-color:rgba(247,210,80,.75);box-shadow:0 0 18px rgba(247,210,80,.18),0 10px 20px rgba(0,0,0,.4)}
.s475-name{font:italic 800 24px "Barlow Condensed",sans-serif;color:#eef1e8;text-align:center;line-height:1}
.s475-rar{text-align:center;font-size:11px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;color:#a9b2a2}.r-rare .s475-rar{color:#9be22d}.r-epic .s475-rar{color:#c6ff5a}.r-legendary .s475-rar{color:#f7d250}
.s475-stage{position:relative;border-radius:14px;min-height:118px;display:grid;place-items:center;overflow:hidden;background:radial-gradient(75% 90% at 50% 0%,rgba(238,241,232,.16),transparent 55%),radial-gradient(60% 60% at 50% 85%,var(--stage-glow,rgba(198,255,90,.22)),transparent 70%),linear-gradient(160deg,#20291a,#0d120d 65%);box-shadow:inset 0 0 0 1px rgba(255,255,255,.12),inset 0 -18px 28px rgba(0,0,0,.45)}
.s475-stage.cue{background:radial-gradient(80% 90% at 50% 0%,var(--stage-glow,rgba(198,255,90,.25)),transparent 55%),linear-gradient(115deg,transparent 42%,rgba(238,241,232,.12) 50%,transparent 58%),linear-gradient(160deg,var(--stage1,#161f16),#070a07 70%)}
.s475-stage img{max-width:88%;max-height:104px;object-fit:contain;filter:drop-shadow(0 12px 14px rgba(0,0,0,.55))}
.s475-stage .art-ball{width:96px;height:96px}
.s475-badge{position:absolute;top:10px;left:-4px;z-index:2;background:#f7d250;color:#141005;font-size:11px;font-weight:800;letter-spacing:.06em;padding:4px 10px;border-radius:0 999px 999px 0}
.s475-foot{display:flex;align-items:center;gap:8px;margin-top:auto}
.s475-price{font-weight:800;font-size:16px;color:#f7d250;white-space:nowrap}
.s475-act{margin-left:auto;min-height:44px;padding:0 16px;border-radius:12px;border:1px solid #c6ff5a;background:linear-gradient(180deg,#dcff8f,#c6ff5a);color:#0b0f05;font-weight:800;cursor:not-allowed}
.s475-act.wide{margin-inline:auto}.s475-act[disabled]{opacity:.75}
/* Tables: real mini table preview */
.s475-table{position:relative;width:100%;aspect-ratio:2/1;border-radius:16px;padding:7%;box-sizing:border-box;background:linear-gradient(145deg,var(--rail1),var(--rail2));box-shadow:inset 0 2px 2px rgba(255,255,255,.25),inset 0 -8px 16px rgba(0,0,0,.55),0 12px 22px rgba(0,0,0,.45)}
.s475-cloth{position:relative;width:100%;height:100%;border-radius:8px;background:radial-gradient(70% 90% at 50% 0%,rgba(255,255,255,.18),transparent 55%),linear-gradient(160deg,var(--cloth1),var(--cloth2));box-shadow:inset 0 0 0 3px rgba(0,0,0,.35),inset 0 0 24px rgba(0,0,0,.5)}
.s475-pocket{position:absolute;width:9%;aspect-ratio:1;border-radius:50%;background:radial-gradient(circle at 40% 35%,#333,#000 70%);box-shadow:inset 0 2px 4px #000,0 0 0 2px rgba(247,210,80,.35)}
.s475-sight{position:absolute;width:1.6%;aspect-ratio:1;border-radius:50%;background:#eef1e8;opacity:.85;transform:translate(-50%,-50%)}.s475-cloth::before{content:"";position:absolute;inset:4% 3%;border:1px solid rgba(238,241,232,.14);border-radius:6px}.s475-ball{position:absolute;width:7.5%;aspect-ratio:1;border-radius:50%;box-shadow:inset -3px -4px 6px rgba(0,0,0,.45),0 3px 5px rgba(0,0,0,.5)}
/* PUBG-style Inventory: category rail + slot grid + detail */
.s475-inv{display:grid;grid-template-columns:150px minmax(0,1fr) 240px;gap:12px;align-items:start}
.s475-rail{display:flex;flex-direction:column;gap:6px}
.s475-rail button{min-height:48px;text-align:left;padding:0 14px;border-radius:12px;border:1px solid rgba(237,239,232,.14);background:#0d120d;color:#a9b2a2;font-weight:700;cursor:pointer}
.s475-rail button.on{color:#0b0f05;background:#c6ff5a;border-color:#c6ff5a}
.s475-slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(128px,1fr));gap:10px}
.s475-slot{position:relative;border-radius:14px;padding:10px;background:linear-gradient(180deg,#161f16,#0d120d);border:1px solid rgba(237,239,232,.16);color:#eef1e8;cursor:pointer;text-align:center;min-height:132px}
.s475-slot.on{border-color:#c6ff5a;box-shadow:0 0 0 1px #c6ff5a,0 8px 18px rgba(0,0,0,.4)}
.s475-slot .eq{position:absolute;top:8px;right:8px;background:#c6ff5a;color:#0b0f05;font-size:10px;font-weight:800;border-radius:999px;padding:2px 7px}
.s475-slot .nm{display:block;margin-top:8px;font-weight:700;font-size:14px}
.s475-detail{border-radius:16px;padding:14px;background:linear-gradient(180deg,#20291a,#0d120d);border:1px solid rgba(198,255,90,.35);color:#eef1e8}
.s475-detail h3{margin:8px 0 4px;font:italic 800 26px "Barlow Condensed",sans-serif}
.s475-detail .use{width:100%;min-height:48px;border-radius:12px;border:1px solid #c6ff5a;background:#c6ff5a;color:#0b0f05;font-weight:800;cursor:pointer}
.s475-detail .use[disabled]{opacity:.6;cursor:default}
@media (max-width:900px){.s475-inv{grid-template-columns:110px minmax(0,1fr)}.s475-detail{grid-column:1/-1}}

.px.b328-shop .s475-tab{text-align:center}
.px.b328-shop .s475-tab.on{background:linear-gradient(180deg,#dcff8f,#c6ff5a);color:#0b0f05}
.px.b328-shop .s475-act{background:linear-gradient(180deg,#dcff8f,#c6ff5a);color:#0b0f05}
.px.b328-shop .s475-slot{background:linear-gradient(180deg,#161f16,#0d120d)}
.px.b328-shop .s475-rail button.on{background:#c6ff5a;color:#0b0f05}
.px.b328-shop .s475-detail .use{background:#c6ff5a;color:#0b0f05;text-align:center}
.px.b328-shop .s475-close{background:#161f16;color:#eef1e8}
@media (max-width:700px){.s475-tabs{display:flex;overflow-x:auto}.s475-tab{flex:0 0 118px}.s475-head{flex-wrap:wrap;justify-content:center}.s475-title{order:-1;flex-basis:100%;text-align:center}.s475-stage{min-height:96px}}

`;

function ensureStyle(doc) {
    if (!doc || !doc.head || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

export default class ShopView {

    /**
     * @param {object} options
     * @param {Function} [options.onNavigate] - (id) destinations
     * @param {Function} [options.onBack]
     * @param {object} [options.cuesClient] - CueShop's client
     * @param {object} [options.rewardsClient] - me/purchaseBoard
     * @param {object} [options.profileClient] - getMyProfile/
     *   updateProfile (badges + avatars)
     * @param {Function} [options.onCueEquipped]
     * @param {Function} [options.onBoardEquipped] - (designId)
     * @param {Function} [options.onCuePurchased]
     * @param {Function} [options.onAvatarChanged]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            onNavigate = null,
            onBack = null,
            cuesClient = null,
            rewardsClient = null,
            profileClient = null,
            onCueEquipped = null,
            onBoardEquipped = null,
            onCuePurchased = null,
            onAvatarChanged = null,
            onBuyAvatar = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        this.onNavigate = onNavigate;
        this.onBack = onBack;
        this.rewardsClient = rewardsClient;
        this.profileClient = profileClient;
        this.onAvatarChanged = onAvatarChanged;
        this.onBoardEquipped = onBoardEquipped;
        // Step 214 (86/87): a locked avatar opens the honest
        // SOON buy page instead of only a status line.
        this.onBuyAvatar = onBuyAvatar;
        this.doc = doc;
        this.moneyRails = null;
        this.element = null;
        this.tab = 0;
        this.rewards = null;
        this.cosmetics = null;
        this.profile = null;
        this.message = "";
        this._confirmBoard = null;
        // Step426D item13/18: tapped skin previews at top.
        this._skinPreviewId = null;
        this.busy = false;
        this.cueShop = cuesClient && doc
            ? new CueShop({
                cuesClient,
                onEquipped: onCueEquipped,
                onPurchased: onCuePurchased,
                // Step353 batch5: matching-avatar row jumps
                // to this shop's Avatars tab (real nav).
                onSeeAvatar: () => this.setTab(4),
                purchasesEnabled: false,
                document: doc
            })
            : null;
        if (doc) this._build();
    }

    _el(tag, className, text) {
        return pel(this.doc, tag, className, text);
    }

    _build() {
        ensureStyle(this.doc);
        const el = (t, c, x) => this._el(t, c, x);
        this._page = protoPage(this.doc, {
            title: "Shop",
            tabs: [...TABS],
            activeTab: 0,
            onTab: (i) => this.setTab(i),
            onBack: () => {
                if (typeof this.onBack === "function") this.onBack();
            },
            onWallet: typeof this.onNavigate === "function"
                ? () => this.onNavigate("wallet") : null,
            onNotifications:
                typeof this.onNavigate === "function"
                    ? () => this.onNavigate("notifications")
                    : null
        });
        this.element = this._page.root;
        if (this.element.classList &&
                typeof this.element.classList.add === "function") {
            this.element.classList.add("b328-shop");
            this.element.classList.add("shop474");
        } else {
            this.element.className += " b328-shop shop474";
        }
        this.backButton = this._page.backButton;
        this.usdtEl = this._page.usdtText;
        this.coinsEl = this._page.coinsText;
        const body = this._page.body;
        this._buildMockupChrome(body);

        // DEPOSIT SOON banner (Wave 24-B): honest while rails off.
        const soon = el("div", "cut gd pad r wr");
        setVar(soon, "--g", "1em");
        this.soonTitleEl = el("span", "h", "DEPOSIT SOON");
        setVar(this.soonTitleEl, "--z", "1.9em");
        const soonLine = el("span", "t sm m f1",
            // Step455E: buying is off too - the old line
            // implied purchases settle from balance now.
            "USDT deposits and buying are not open yet " +
            "in this beta. Owned items stay usable; " +
            "prices are preview only.");
        soon.append(this.soonTitleEl, soonLine);
        body.appendChild(soon);

        this.panes = TABS.map((label, i) => {
            const pane = el("div",
                `pn c${i === 0 ? " on" : ""}`);
            // Step 241 (A9): real tabpanel per tab.
            wireTabPanel(pane, this._page.tabEls[i],
                this._page.tabPanelId(i));
            if (pane.dataset) pane.dataset.pane = `pg:${i}`;
            body.appendChild(pane);
            return pane;
        });

        this.rows = {};
        this.setTab(0);
        this._renderDemoGrid(0, SHOP_FEATURED,
            "Demo preview only - money is off and " +
            "nothing can be charged.");
        this._renderDemoGrid(2, SHOP_BALLS,
            "Ball skins are a demo preview - money off.");
        this._renderCues();
        this._renderSkins();
        this._renderBadges();
        this._renderAvatars();
        this._renderInventory();

        this.messageEl = el("div", "t sm", "");
        this.messageEl.setAttribute("role", "status");
        body.appendChild(this.messageEl);
    }

    setTab(index) {
        if (index < 0 || index >= TABS.length) return;
        const fromTab = this.tab;
        this.tab = index;
        this._page.setTab(index);
        this._syncMockTabs(index);
        // Step340: design titles are Cues / Avatars (task
        // pages), not a generic Shop; Skins/Badges have no
        // design screen and keep Shop. Guarded query -
        // protoPage returns no title handle.
        try {
            const head = this._page && this._page.head;
            const h = head &&
                typeof head.querySelector === "function"
                ? head.querySelector("h1") : null;
            if (h) {
h.textContent = "Shop";
            }
        } catch { /* cosmetic only */ }
        this.panes.forEach((pane, i) => {
            pane.className = `pn c${i === index ? " on" : ""}`;
        });
        // Step455F: pane arrives from the direction of tab
        // travel (indicator slides in protoPage).
        if (fromTab !== index && this.panes[index]) {
            swapIn(this.panes[index],
                index > fromTab ? "forward" : "back");
        }
    }

    mount(parent) {
        if (parent && this.element) parent.appendChild(this.element);
        return this.element;
    }

    /** Refetches every pane's real inventory. Never throws. */
    async refresh() {
        const jobs = [];
        if (this.cueShop) jobs.push(this.cueShop.refresh());
        if (this.rewardsClient &&
            typeof this.rewardsClient.me === "function") {
            jobs.push((async () => {
                try {
                    const me = await this.rewardsClient.me();
                    this.rewards = me && me.ok !== false ? me : null;
                } catch { this.rewards = null; }
                this._renderSkins();
                this._renderInventory();
            })());
        }
        if (this.profileClient &&
            typeof this.profileClient.getMyProfile === "function") {
            jobs.push((async () => {
                try {
                    const r = await this.profileClient.getMyProfile();
                    if (r && r.ok) {
                        this.profile = r.profile || null;
                        this.cosmetics = r.cosmetics || null;
                    }
                } catch { /* panes keep their honest empty */ }
                this._renderBadges();
                this._renderAvatars();
                this._renderInventory();
            })());
        }
        await Promise.all(jobs);
    }

    _say(text) {
        this.message = text;
        if (this.messageEl) this.messageEl.textContent = text;
    }

    // Step443D: pane re-renders (skin preview/USE, badge
    // feature, avatar choose) detached the focused control
    // and dropped focus to <body>. Capture the focused
    // control's aria-label inside the pane before clearing
    // it, then restore the rebuilt equivalent afterwards.
    _capturePaneFocus(pane) {
        const doc = this.doc;
        if (!pane || !doc || !doc.activeElement ||
                doc.activeElement === doc.body ||
                typeof pane.contains !== "function" ||
                !pane.contains(doc.activeElement)) {
            return null;
        }
        const a = doc.activeElement;
        return (typeof a.getAttribute === "function" &&
            a.getAttribute("aria-label")) || null;
    }

    _restorePaneFocus(pane, label) {
        if (!pane || !label || !this.doc ||
                (this.doc.activeElement &&
                    this.doc.activeElement !== this.doc.body) ||
                typeof pane.querySelectorAll !== "function") {
            return;
        }
        const candidates = [...pane.querySelectorAll(
            "button, [tabindex]")].filter(
                (b) => !b.disabled && b.tabIndex >= 0);
        const labelOf = (b) => (typeof b.getAttribute ===
            "function" &&
            b.getAttribute("aria-label")) || "";
        let target = candidates.find(
            (b) => labelOf(b) === label) || null;
        if (!target) {
            // State changed under the same control:
            // "Use X board skin" -> tile "Preview X";
            // "Name (rarity)" -> "Name (rarity) — featured".
            const use = label.match(/^Use (.+) board skin$/);
            const base = label.split(" (")[0];
            target = candidates.find((b) =>
                (use && labelOf(b) ===
                    `Preview ${use[1]}`) ||
                labelOf(b).startsWith(`${base} (`)) || null;
        }
        if (!target && this.messageEl &&
                typeof this.messageEl.focus === "function") {
            // The control became disabled IN USE (avatar):
            // land on the status message ("Avatar changed.")
            // instead of silently dropping to <body>.
            if (typeof this.messageEl.setAttribute ===
                    "function") {
                this.messageEl.setAttribute(
                    "tabindex", "-1");
            }
            target = this.messageEl;
        }
        if (target && typeof target.focus === "function") {
            target.focus();
        }
    }

    _fallback(pane, icon, title, sub, navId, navLabel) {
        const btn = this._el("button", "b s l", navLabel);
        btn.type = "button";
        if (typeof this.onNavigate === "function") {
            btn.addEventListener("click",
                () => this.onNavigate(navId));
        } else {
            btn.disabled = true;
        }
        this.rows[navId] = btn;
        pane.appendChild(protoEmpty(this.doc, icon, title, sub, btn));
    }


    // Step474: mockup header + image tabs + demo card grid.
    _img(name, cls, alt = "") {
        const im = this._el("img", cls);
        im.setAttribute("src", shopArt(name));
        im.setAttribute("alt", alt);
        im.setAttribute("loading", "lazy");
        return im;
    }

    _buildMockupChrome(body) {
        const el = (t, c, x) => this._el(t, c, x);
        const head = el("div", "s475-head");
        const brand = el("span", "s475-brand");
        brand.append(el("span", null, "8BALL"), el("b", null, "X"));
        head.append(brand, el("span", "s475-demo", "DEMO · MONEY OFF"),
            el("span", "s475-title", "SHOP"));
        this._usdtPill = el("span", "s475-usdt", "USDT");
        this._usdtPill.setAttribute("aria-label", "USDT balance");
        head.appendChild(this._usdtPill);
        const close = el("button", "s475-close", "\u2715");
        close.type = "button";
        close.setAttribute("aria-label", "Close shop");
        close.addEventListener("click", () => {
            if (typeof this.onBack === "function") this.onBack();
        });
        head.appendChild(close);
        body.appendChild(head);
        const tabs = el("div", "s475-tabs");
        tabs.setAttribute("role", "tablist");
        tabs.setAttribute("aria-label", "Shop sections");
        this._mockTabs = TABS.map((label, i) => {
            const b = el("button", "s475-tab" + (i === 0 ? " on" : ""), label);
            b.type = "button";
            b.setAttribute("role", "tab");
            b.setAttribute("aria-label", label);
            b.addEventListener("click", () => this.setTab(i));
            tabs.appendChild(b);
            return b;
        });
        body.appendChild(tabs);
    }

    _syncMockTabs(index) {
        if (!this._mockTabs) return;
        this._mockTabs.forEach((b, i) => {
            b.setAttribute("aria-selected", i === index ? "true" : "false");
            b.className = "s475-tab" + (i === index ? " on" : "");
        });
    }

    _demoCard(item) {
        const el = (t, c, x) => this._el(t, c, x);
        const card = el("div", `s475-card r-${item.rarity}`);
        card.setAttribute("role", "group");
        card.setAttribute("aria-label",
            `${item.name} (${item.rarity}) demo preview`);
        if (item.badge) {
            const labels = { badge_new: "NEW", badge_hot: "HOT",
                badge_off_demo: "-50% OFF · DEMO",
                badge_limited_demo: "LIMITED · DEMO" };
            card.appendChild(el("span", "s475-badge",
                labels[item.badge] || "DEMO"));
        }
        card.append(el("span", "s475-name", item.name),
            el("span", "s475-rar", item.rarity));
        const stage = el("div",
            "s475-stage" + (item.kind === "cue" ? " cue" : ""));
        // Step476: cue stage tinted from the real cue palettes
        // (cuePalettes.js sleeve/diamond), not one gold wash.
        const stageTints = { onyx: ["#0f131b", "rgba(143,211,255,.25)"],
            high_tide: ["#0b3442", "rgba(95,224,208,.25)"],
            stardust: ["#241640", "rgba(181,140,255,.25)"],
            imperial: ["#17120f", "rgba(247,210,80,.28)"],
            maple: ["#1a1310", "rgba(198,255,90,.25)"],
            polar_lance: ["#0f131b", "rgba(238,241,232,.25)"],
            nightfall: ["#07080b", "rgba(143,211,255,.22)"],
            jade_viper: ["#0f3a22", "rgba(198,255,90,.28)"],
            tidal_fang: ["#0b3442", "rgba(95,224,208,.25)"],
            firebrand: ["#6e101b", "rgba(224,86,106,.25)"],
            glacier: ["#0f131b", "rgba(143,211,255,.25)"],
            verdant: ["#0f3a22", "rgba(198,255,90,.25)"] };
        const tint = stageTints[item.slug];
        if (tint) {
            stage.style.setProperty("--stage1", tint[0]);
            stage.style.setProperty("--stage-glow", tint[1]);
        }
        stage.appendChild(this._img(item.art,
            item.kind === "cue" ? "art-cue" : "art-ball", item.name));
        card.appendChild(stage);
        const foot = el("div", "s475-foot");
        const priced = item.usdt && item.action !== "equipped" &&
            item.action !== "locked";
        if (priced) {
            foot.appendChild(el("span", "s475-price",
                `${item.usdt} USDT`));
        }
        const actText = item.action === "buy" ? "BUY · DEMO"
            : item.action === "claim" ? "CLAIM · DEMO"
            : item.action === "locked" ? "LOCKED" : "EQUIPPED";
        const act = el("button",
            "s475-act" + (priced ? "" : " wide"), actText);
        act.type = "button";
        act.disabled = true;
        act.setAttribute("aria-disabled", "true");
        act.setAttribute("aria-label",
            item.action === "equipped"
                ? `${item.name} equipped (demo)`
                : item.action === "locked"
                ? `${item.name} locked`
                : `${item.name}: buying is not open yet, ` +
                    "demo only, nothing charged");
        foot.appendChild(act);
        card.appendChild(foot);
        return card;
    }

    _renderDemoGrid(paneIndex, items, note) {
        const pane = this.panes[paneIndex];
        if (!pane) return;
        clearNode(pane);
        const grid = this._el("div", "s474-grid");
        for (const item of items) {
            grid.appendChild(this._demoCard(item));
        }
        pane.appendChild(grid);
        pane.appendChild(this._el("p", "s474-note", note));
    }

    _renderCues() {
        const pane = this.panes[1];
        clearNode(pane);
        const grid = this._el("div", "s474-grid");
        for (const item of SHOP_CUES) {
            grid.appendChild(this._demoCard(item));
        }
        pane.appendChild(grid);
        if (this.cueShop && this.cueShop.element) {
            pane.appendChild(this.cueShop.element);
            this.rows.cues = this._page.tabEls[1];
            return;
        }
        this._fallback(pane, "cueball", "Cues live in your profile",
            "Your collection, stats and equip are on the profile " +
            "until the shop is wired to the cue list.",
            "cues", "Open cues");
    }

    _tablePreview(design, big = false) {
        const el = (t, c, x) => this._el(t, c, x);
        const key = String(design.id || design.name || "").toLowerCase();
        // Step476: exact catalog (server BOARD_DESIGNS) +
        // BOARD_DESIGN_TINTS rail/cabinet/cloth from Pool3D.js.
        // No invented black/red/purple tables.
        const palettes = {
            "classic-green": ["#3a2a18", "#171008", "#1e7a3c", "#0d4d24"],
            walnut: ["#8a6844", "#66482a", "#1e7a3c", "#0d4d24"],
            mahogany: ["#7a3428", "#55231b", "#1e7a3c", "#0d4d24"],
            "midnight-blue": ["#3a2a18", "#171008", "#1d4e79", "#163d61"],
            "royal-gold-board": ["#8a6d2f", "#664f22", "#14532d", "#0f4023"] };
        const pal = palettes[key] || palettes["classic-green"];
        const table = el("div", "s475-table p3d-shop__cloth" +
            (big ? " p3d-shop__cloth--big" : ""));
        table.style.setProperty("--rail1", pal[0]);
        table.style.setProperty("--rail2", pal[1]);
        table.style.setProperty("--cloth1", pal[2]);
        table.style.setProperty("--cloth2", pal[3]);
        table.dataset.theme = palettes[key] ? key : "classic-green";
        table.setAttribute("role", "img");
        table.setAttribute("aria-label",
            `${design.name || "Table"} preview`);
        const cloth = el("div", "s475-cloth");
        for (const [x, y] of [[1,2],[47,0],[93,2],[1,88],[47,92],[93,88]]) {
            const pk = el("span", "s475-pocket");
            pk.style.left = x + "%"; pk.style.top = y + "%";
            cloth.appendChild(pk);
        }
        for (const [x, y, c] of [[22,44,"#ffffff"],[62,38,"#111111"],
                [70,52,"#e11d48"],[78,40,"#f7d250"]]) {
            const b = el("span", "s475-ball");
            b.style.left = x + "%"; b.style.top = y + "%";
            b.style.background =
                `radial-gradient(circle at 35% 30%,#fff8,transparent 40%),${c}`;
            cloth.appendChild(b);
        }
        for (const [x, y] of [[25,3.5],[50,3.5],[75,3.5],
                [25,96.5],[50,96.5],[75,96.5],[3.5,25],[3.5,50],
                [3.5,75],[96.5,25],[96.5,50],[96.5,75]]) {
            const sight = el("span", "s475-sight");
            sight.style.left = x + "%"; sight.style.top = y + "%";
            table.appendChild(sight);
        }
        table.appendChild(cloth);
        return table;
    }

    _renderInventory() {
        const pane = this.panes && this.panes[5];
        if (!pane) return;
        clearNode(pane);
        const el = (t, c, x) => this._el(t, c, x);
        const boards = (this.rewards && Array.isArray(this.rewards.boards)
            ? this.rewards.boards : []).filter((b) => b.owned);
        const skins = this.rewards &&
            Array.isArray(this.rewards.temporarySkins)
            ? this.rewards.temporarySkins : [];
        const badgeIds = [...this._ownedBadgeIds()];
        const avatarOwnership = new Map((this.cosmetics &&
            Array.isArray(this.cosmetics.avatars)
            ? this.cosmetics.avatars : []).map((a) => [a.id, a]));
        const avatars = AVATAR_IDS
            .filter((id) => { const st = avatarOwnership.get(id);
                return st ? st.owned
                    : AVATARS[id].tier === "default"; })
            .map((id) => ({ id }));
        const cats = [
            ["Tables", boards.map((b) => ({ kind: "table", id: b.id,
                name: b.name || humanIdLabel(b.id, "Table"),
                equipped: b.equipped === true ||
                    (this.rewards && this.rewards.equippedBoard === b.id),
                board: b }))],
            ["Skins", skins.map((sk) => ({ kind: "skin", id: sk.skinId,
                name: humanIdLabel(sk.skinId, "Cue skin"),
                equipped: false }))],
            ["Badges", badgeIds.map((id) => ({ kind: "badge", id,
                name: (BADGES[id] && BADGES[id].name) || id,
                equipped: Boolean(this.cosmetics &&
                    Array.isArray(this.cosmetics.featuredBadges) &&
                    this.cosmetics.featuredBadges.includes(id)) }))],
            ["Avatars", avatars.map((a) => ({ kind: "avatar", id: a.id,
                name: (AVATARS[a.id] && AVATARS[a.id].name) || a.id,
                equipped: Boolean(this.profile &&
                    this.profile.avatar === a.id) }))]
        ];
        if (!this._invCat || !cats.some(([n]) => n === this._invCat)) {
            this._invCat = (cats.find(([, items]) => items.length) ||
                cats[0])[0];
        }
        const wrap = el("div", "s475-inv");
        const rail = el("div", "s475-rail");
        rail.setAttribute("role", "tablist");
        rail.setAttribute("aria-label", "Inventory categories");
        for (const [name, items] of cats) {
            const b = el("button", name === this._invCat ? "on" : "",
                `${name} (${items.length})`);
            b.type = "button";
            b.addEventListener("click", () => {
                this._invCat = name; this._invSel = null;
                this._renderInventory();
            });
            rail.appendChild(b);
        }
        wrap.appendChild(rail);
        const items = (cats.find(([n]) => n === this._invCat) ||
            cats[0])[1];
        const grid = el("div", "s475-slots");
        if (!items.length) {
            grid.appendChild(el("p", "t m",
                "Nothing owned here yet. Owned items only - " +
                "win or earn them in play."));
        }
        if (!this._invSel || !items.some((i) => i.id === this._invSel)) {
            this._invSel = items.length ? items[0].id : null;
        }
        for (const item of items) {
            const slot = el("button",
                "s475-slot" + (item.id === this._invSel ? " on" : ""));
            slot.type = "button";
            slot.setAttribute("aria-label",
                `${item.name}${item.equipped ? ", equipped" : ""}`);
            if (item.kind === "table") {
                slot.appendChild(this._tablePreview(item.board));
            } else if (item.kind === "badge") {
                const art = el("span");
                art.style.width = "4em"; art.style.height = "4em";
                art.style.display = "inline-block";
                paintBadgeTemplate(art, item.id);
                slot.appendChild(art);
            } else if (item.kind === "avatar") {
                slot.appendChild(protoAvatar(this.doc, item.id,
                    item.name, 4));
            } else {
                slot.appendChild(protoIcon(this.doc, "cue", 4));
            }
            if (item.equipped) {
                slot.appendChild(el("span", "eq", "EQUIPPED"));
            }
            slot.appendChild(el("span", "nm", item.name));
            slot.addEventListener("click", () => {
                this._invSel = item.id; this._renderInventory();
            });
            grid.appendChild(slot);
        }
        wrap.appendChild(grid);
        const sel = items.find((i) => i.id === this._invSel) || null;
        const detail = el("div", "s475-detail");
        if (sel) {
            if (sel.kind === "table") {
                detail.appendChild(this._tablePreview(sel.board, true));
            }
            detail.append(el("h3", null, sel.name),
                el("p", "t m", sel.equipped
                    ? "Equipped - in use now."
                    : "Owned - yours to use."));
            const use = el("button", "use",
                sel.equipped ? "EQUIPPED" : "EQUIP");
            use.type = "button";
            use.disabled = this.busy || sel.equipped ||
                sel.kind !== "table";
            if (sel.kind === "table" && !sel.equipped) {
                use.addEventListener("click",
                    () => this._equipBoard(sel.board));
            } else if (sel.kind !== "table") {
                use.textContent = sel.equipped ? "EQUIPPED"
                    : "USE IN EFFECTS";
                use.disabled = sel.equipped;
                use.addEventListener("click", () => this.setTab(4));
            }
            detail.appendChild(use);
        } else {
            detail.append(el("h3", null, "Inventory"),
                el("p", "t m",
                    "Only items you own appear here."));
        }
        wrap.appendChild(detail);
        pane.appendChild(wrap);
    }

    _renderSkins() {
        const pane = this.panes[3];
        if (!pane) return;
        const focusLabel = this._capturePaneFocus(pane);
        clearNode(pane);
        const el = (t, c, x) => this._el(t, c, x);
        pane.appendChild(el("p", "t m p3d-shop__skins-intro",
            "Table skins change the cloth and rails on your " +
            "side of the match. Tap a skin to preview it - " +
            "owned skins can be used now; buying is not " +
            "open yet, so unowned skins are a demo preview " +
            "only and nothing is charged."));
        if (!this.rewardsClient) {
            this._fallback(pane, "ball8", "Skins live in rewards",
                "Board designs and temporary skins are in free " +
                "rewards until the shop is wired to them.",
                "rewards", "Open free rewards");
            return;
        }
        const me = this.rewards;
        if (!me) {
            pane.appendChild(el("div", "emp p3d-empty",
                "Loading skins…"));
            return;
        }
        const boards = Array.isArray(me.boards) ? me.boards : [];
        const previewBoard = boards.find(
            (b) => b.id === this._skinPreviewId) || null;
        if (previewBoard) {
            const prev = el("div", "cut pad c p3d-shop__skin-preview");
            const cloth = this._tablePreview(previewBoard, true);
            const previewInUse = previewBoard.equipped === true ||
                (me && me.equippedBoard === previewBoard.id);
            prev.appendChild(el("span", "lb",
                previewBoard.owned ? "PREVIEW"
                    : "DEMO PREVIEW \u00b7 NOT OWNED"));
            prev.appendChild(cloth);
            prev.appendChild(el("span", "h", previewBoard.name ||
                previewBoard.id));
            prev.appendChild(el("span", "t m",
                previewBoard.owned ? "Owned - permanent"
                : Number.isSafeInteger(previewBoard.priceUnits)
                    ? formatUsdt(previewBoard.priceUnits) +
                        (this.moneyRails &&
                            this.moneyRails.depositsEnabled ===
                                true ? "" : " \u00b7 SOON")
                    : "Price not set yet"));
            // Step460H: the preview carries the same
            // buy/use feel as the tile, honestly: owned =
            // real USE, in use = state, unowned = disabled
            // BUY \u00b7 SOON demo (money OFF, no charge).
            const previewAction = el("button",
                "p3d-shop__preview-action" +
                (previewInUse
                    ? " p3d-shop__preview-action--inuse"
                    : previewBoard.owned ? ""
                    : " p3d-shop__preview-action--soon"),
                previewInUse ? "\u2713 IN USE ON YOUR TABLE"
                    : previewBoard.owned ? "USE THIS SKIN"
                    : "BUY \u00b7 SOON \u2014 DEMO ONLY");
            previewAction.type = "button";
            previewAction.disabled = this.busy || previewInUse ||
                !previewBoard.owned;
            if (!previewBoard.owned) {
                previewAction.setAttribute("aria-disabled", "true");
            }
            previewAction.setAttribute("aria-label",
                previewInUse
                    ? `${previewBoard.name || humanIdLabel(previewBoard.id, "Board skin")} is in use`
                    : previewBoard.owned
                        ? `Use ${previewBoard.name || humanIdLabel(previewBoard.id, "Board skin")} board skin`
                        : "Buying is not open yet - demo preview, nothing charged");
            if (previewBoard.owned && !previewInUse) {
                previewAction.addEventListener("click",
                    () => this._equipBoard(previewBoard));
            }
            prev.appendChild(previewAction);
            if (!previewBoard.owned) {
                prev.appendChild(el("span",
                    "p3d-shop__note",
                    "Demo preview only. Buying is not open " +
                    "yet and nothing can be charged."));
            }
            pane.appendChild(prev);
        }
        const grid = el("div", "gd2");
        setVar(grid, "--m", "15em");
        for (const design of boards) {
            const skinInUse = design.owned &&
                (design.equipped === true ||
                    (me && me.equippedBoard === design.id));
            const card = el("div",
                `cut pad c ce${design.featured ? " on" : ""}` +
                (skinInUse ? " p3d-shop__tile--inuse"
                    : design.owned ? " p3d-shop__tile--owned"
                    : " p3d-shop__tile--locked") +
                (this._skinPreviewId === design.id
                    ? " p3d-shop__tile--previewing" : ""));
            // Step443D: role=group, not button - the tile
            // contains its own USE/BUY button, and nested
            // interactives inside role=button are invalid.
            // Tile stays focusable; Enter/Space previews.
            card.setAttribute("role", "group");
            card.setAttribute("tabindex", "0");
            card.setAttribute("aria-label",
                `Preview ${design.name || humanIdLabel(design.id, "Board skin")}`);
            card.addEventListener("click", (event) => {
                if (event && event.target &&
                        typeof event.target.closest === "function" &&
                        event.target.closest("button")) return;
                this._skinPreviewId = design.id;
                this._renderSkins();
            });
            // Step430D: role=button tile must answer keyboard
            // like cue cards do (Enter/Space previews).
            card.addEventListener("keydown", (event) => {
                if (event && (event.key === "Enter" ||
                        event.key === " ")) {
                    if (event.preventDefault) {
                        event.preventDefault();
                    }
                    this._skinPreviewId = design.id;
                    this._renderSkins();
                    // Re-render drops the focused tile; put
                    // focus back on its replacement.
                    const again = this.panes[3] &&
                        this.panes[3].querySelector(
                            `[aria-label="Preview ${
                                design.name || humanIdLabel(design.id, "Board skin")}"]`);
                    if (again && again.focus) again.focus();
                }
            });
            setVar(card, "--g", ".6em");
            // Step426D: cloth swatch in the board's own
            // colour (was identical 8-ball on every tile).
            const cloth = this._tablePreview(design);
            card.appendChild(cloth);
            const name = el("span", "h p3d-shop__name",
                design.name || humanIdLabel(design.id, "Board skin"));
            setVar(name, "--z", "1.5em");
            card.appendChild(name);
            if (design.featured) {
                card.appendChild(protoTag(this.doc,
                    "Contest winner", "l"));
            }
            card.appendChild(el("span",
                "p3d-shop__state p3d-shop__state--" +
                (skinInUse ? "inuse"
                    : design.owned ? "owned" : "locked"),
                skinInUse ? "\u2713 IN USE"
                    : design.owned ? "OWNED"
                    : "NOT OWNED"));
            if (design.owned) {
                // Step427 deep-QA: owned board skins get a real
                // USE / IN USE tap wired to the equip API -
                // before this the card ended at a dead "Owned"
                // tag and no equip call existed anywhere.
                const inUse = design.equipped === true ||
                    (me && me.equippedBoard === design.id);
                const use = el("button", "b s w",
                    inUse ? "IN USE" : "USE");
                use.type = "button";
                use.disabled = this.busy || inUse;
                use.setAttribute("aria-label", inUse
                    ? `${design.name || humanIdLabel(design.id, "Board skin")} is in use`
                    : `Use ${design.name || humanIdLabel(design.id, "Board skin")} board skin`);
                use.setAttribute("aria-pressed",
                    inUse ? "true" : "false");
                use.addEventListener("click",
                    () => this._equipBoard(design));
                card.appendChild(use);
            } else if (Number.isSafeInteger(design.priceUnits)) {
                const railsOpen = Boolean(this.moneyRails &&
                    this.moneyRails.depositsEnabled);
                if (railsOpen) {
                    const am = el("span", "am u");
                    am.append(el("span", null,
                        formatUsdt(design.priceUnits)));
                    card.appendChild(am);
                }
                // Step420D issue13: catalogue price pill stays
                // visible while money OFF; disabled + SOON.
                const buy = el("button", "b s w",
                    !railsOpen
                        ? `${formatUsdt(design.priceUnits)} \u00b7 SOON`
                        : this._confirmBoard === design.id
                            ? "Confirm" : "Buy");
                buy.type = "button";
                buy.disabled = this.busy || !railsOpen;
                if (!railsOpen) {
                    buy.setAttribute("aria-disabled", "true");
                }
                buy.addEventListener("click",
                    () => this._buyBoard(design));
                card.appendChild(buy);
            }
            grid.appendChild(card);
        }
        if (boards.length) pane.appendChild(grid);

        const skins = Array.isArray(me.temporarySkins)
            ? me.temporarySkins : [];
        if (skins.length) {
            pane.appendChild(el("p", "t m", "Your temporary skins"));
            const list = el("div", "lst");
            for (const skin of skins) {
                const left = Number.isFinite(skin.secondsLeft)
                    ? `${Math.max(0, Math.floor(skin.secondsLeft / 3600))}h left`
                    : "";
                const row = el("div", "li");
                row.append(protoIcon(this.doc, "star", 3.2),
                    el("span", "f1 nm", humanIdLabel(skin.skinId, "Cue skin")),
                    el("span", "t sm m", left));
                list.appendChild(row);
            }
            pane.appendChild(list);
        }
        if (!boards.length && !skins.length) {
            pane.appendChild(protoEmpty(this.doc, "ball8",
                "No skins yet",
                "Win matches or claim daily rewards to earn one."));
        }
        this._restorePaneFocus(pane, focusLabel);
    }

    async _equipBoard(design) {
        if (this.busy || !this.rewardsClient ||
                typeof this.rewardsClient.equipBoard !== "function") {
            return;
        }
        this.busy = true;
        let result = null;
        try {
            result = await this.rewardsClient.equipBoard(design.id);
        } catch { result = null; }
        this.busy = false;
        if (result && result.ok) {
            this._say(`${design.name || humanIdLabel(design.id, "Board skin")} is now ` +
                "your board skin.");
            if (typeof this.onBoardEquipped === "function") {
                this.onBoardEquipped(
                    result.equipped || design.id);
            }
        } else {
            this._say("Couldn't use that board skin. " +
                "Try again.");
        }
        await this.refresh();
    }

    async _buyBoard(design) {
        if (this.busy) return;
        // Step450D cycle18: the disabled SOON button was the
        // only guard - a Confirm armed while rails were open
        // survived rails closing and resurfaced enabled when
        // they reopened, so one tap bought with no fresh
        // confirm. Guard the spend itself, like RewardsView:
        // only literal-true rails, unowned, priced designs.
        const railsOpen = Boolean(this.moneyRails &&
            this.moneyRails.depositsEnabled === true);
        if (!railsOpen || !design || design.owned ||
                !Number.isSafeInteger(design.priceUnits) ||
                !this.rewardsClient ||
                typeof this.rewardsClient.purchaseBoard !==
                    "function") {
            this._confirmBoard = null;
            return;
        }
        if (this._confirmBoard !== design.id) {
            this._confirmBoard = design.id;
            this._say(`Buy ${design.name} for ` +
                `${formatUsdt(design.priceUnits)}? Tap Confirm.`);
            this._renderSkins();
            return;
        }
        this._confirmBoard = null;
        this.busy = true;
        let result = null;
        try {
            result = await this.rewardsClient.purchaseBoard(design.id);
        } catch { result = null; }
        this.busy = false;
        this._say(result && result.ok
            ? `${design.name} is yours.`
            : "Couldn't buy that design. Try again.");
        await this.refresh();
    }

    _ownedBadgeIds() {
        const owned = this.cosmetics &&
            Array.isArray(this.cosmetics.badges)
            ? this.cosmetics.badges : [];
        return new Set(owned.map((b) => b.id));
    }

    _renderBadges() {
        const host = this.panes[4];
        if (!host) return;
        const focusLabel = this._capturePaneFocus(host);
        if (!this._badgeSection ||
                this._badgeSection.parentNode !== host) {
            this._badgeSection = this._el("div",
                "p3d-shop474-section");
            host.appendChild(this._badgeSection);
        }
        const pane = this._badgeSection;
        clearNode(pane);
        const el = (t, c, x) => this._el(t, c, x);
        const featuredNow = this.cosmetics &&
            Array.isArray(this.cosmetics.featuredBadges)
            ? this.cosmetics.featuredBadges : [];
        pane.appendChild(el("p", "t m",
            `Badges are earned, not bought. Featured ` +
            `${Math.min(featuredNow.length, 3)}/3 - tap an ` +
            "owned badge to feature it on your profile. " +
            "Locked badges show how to earn them."));
        if (!this.profileClient) {
            this._fallback(pane, "crest", "Badges live in your profile",
                "Your badge shelf is on the profile until the " +
                "shop is wired to it.", "profile", "Open profile");
            return;
        }
        const owned = this._ownedBadgeIds();
        const featured = this.cosmetics &&
            Array.isArray(this.cosmetics.featuredBadges)
            ? this.cosmetics.featuredBadges : [];
        const grid = el("div", "gd2");
        setVar(grid, "--m", "12em");
        for (const id of BADGE_IDS) {
            const badge = BADGES[id];
            const isOwned = owned.has(id);
            const isFeatured = featured.includes(id);
            const card = el("button",
                `cut pad c ce${isFeatured ? " on" : ""}` +
                (isFeatured ? " p3d-shop__tile--featured"
                    : isOwned ? " p3d-shop__tile--owned"
                    : " p3d-shop__tile--locked"));
            card.type = "button";
            setVar(card, "--g", ".5em");
            card.style.width = "100%";
            const art = el("span");
            art.style.width = "4.6em";
            art.style.height = "4.6em";
            paintBadgeTemplate(art, id);
            const name = el("span", "h p3d-shop__name", badge.name);
            setVar(name, "--z", "1.35em");
            card.append(art, name, protoTag(this.doc,
                !isOwned ? "Locked"
                    : isFeatured ? "\u2605 Featured"
                    : badge.rarity,
                !isOwned ? "m"
                    : badge.rarity === "legendary" ? "g"
                    : badge.rarity === "common" ? "m" : "k"));
            // Step443D: locked badges stay tappable so the
            // how-to-earn line is reachable by keyboard/SR
            // (a disabled button's aria-label never is);
            // tapping one only explains, never features it.
            card.disabled = this.busy;
            card.setAttribute("aria-label", isOwned
                ? `${badge.name} (${badge.rarity})` +
                    (isFeatured ? " — featured" : "")
                : `${badge.name} — locked. ${badge.howToEarn || ""}`);
            if (isOwned) {
                // Step444D: featured is a toggle; say so
                // programmatically, not only in the label.
                card.setAttribute("aria-pressed",
                    String(isFeatured));
                card.addEventListener("click",
                    () => this._toggleBadge(id));
            } else {
                card.addEventListener("click", () =>
                    this._say(badge.howToEarn ||
                        "Earn this badge by playing."));
            }
            grid.appendChild(card);
        }
        pane.appendChild(grid);
        this._restorePaneFocus(pane, focusLabel);
    }

    async _toggleBadge(id) {
        if (this.busy || !this.profileClient ||
            typeof this.profileClient.updateProfile !== "function") {
            return;
        }
        const featured = this.cosmetics &&
            Array.isArray(this.cosmetics.featuredBadges)
            ? this.cosmetics.featuredBadges : [];
        const next = featured.includes(id)
            ? featured.filter((x) => x !== id)
            : [...featured, id];
        if (next.length > 3) {
            this._say("Your shelf holds three badges — " +
                "unfeature one first.");
            return;
        }
        this.busy = true;
        let result = null;
        try {
            result = await this.profileClient.updateProfile(
                { featuredBadges: next });
        } catch { result = null; }
        this.busy = false;
        if (result && result.ok &&
            Array.isArray(result.featuredBadges)) {
            this.cosmetics = {
                ...(this.cosmetics || {}),
                featuredBadges: result.featuredBadges
            };
            this._say("Saved.");
        } else {
            this._say((result && result.message) ||
                "Couldn't update your shelf. Try again.");
        }
        this._renderBadges();
    }

    _renderAvatars() {
        const host = this.panes[4];
        if (!host) return;
        const focusLabel = this._capturePaneFocus(host);
        if (!this._avatarSection ||
                this._avatarSection.parentNode !== host) {
            this._avatarSection = this._el("div",
                "p3d-shop474-section");
            host.appendChild(this._avatarSection);
        }
        const pane = this._avatarSection;
        clearNode(pane);
        const el = (t, c, x) => this._el(t, c, x);
        if (!this.profileClient) {
            this._fallback(pane, "ball8",
                "Avatars live in your profile",
                "Pick your emblem on the profile until the shop " +
                "is wired to it.", "profile", "Open profile");
            return;
        }
        const current = this.profile &&
            isAvatar(this.profile.avatar)
            ? this.profile.avatar : null;
        const ownership = new Map(
            (this.cosmetics && Array.isArray(this.cosmetics.avatars)
                ? this.cosmetics.avatars : [])
                .map((a) => [a.id, a]));
        // Step353 batch5 (FinalAvatarsP/L): Doomsday hero
        // + edition card with the shipped design art.
        // No Doomsday avatar/price exists in the catalogue
        // yet, so BUY stays SOON and no price is printed;
        // the button opens the honest buy page like the
        // shop strip below. L/W: hero/edition/yours left,
        // shop/earned right (design L columns).
        const cols = el("div", "b353-av-cols");
        const leftCol = el("div", "b353-av-col");
        const rightCol = el("div", "b353-av-col");
        cols.append(leftCol, rightCol);
        pane.appendChild(cols);
        const firstLocked = AVATAR_IDS.find((id) => {
            const st = ownership.get(id);
            return st ? !st.owned
                : AVATARS[id].tier !== "default";
        });
        const doomArt = slotUrl("avatar-doomsday-8ball");
        const hero = el("div", "cut b353-doom-hero");
        if (doomArt) {
            const art = el("img", "b353-doom-art");
            art.setAttribute("src", doomArt);
            art.setAttribute("alt", "Doomsday avatar");
            hero.appendChild(art);
        }
        const heroText = el("div", "b353-doom-text");
        heroText.append(
            el("span", "b353-doom-name", "Doomsday"),
            el("span", "b353-doom-copy",
                "Doomsday edition. Yours to keep when " +
                "avatar buying opens."));
        const heroBuy = el("button", "b353-doom-buy",
            "BUY \u00b7 SOON");
        heroBuy.type = "button";
        // Step421D1: BUY\u00b7SOON opens the honest
        // AvatarBuy sheet (confirm inside disabled SOON),
        // like locked tiles - not a dead pill.
        heroBuy.setAttribute("aria-label",
            "Preview buying an avatar - buying soon");
        heroBuy.addEventListener("click", () => {
            if (firstLocked &&
                    typeof this.onBuyAvatar === "function") {
                this.onBuyAvatar(firstLocked);
            }
        });
        this.doomBuyButton = heroBuy;
        heroText.appendChild(heroBuy);
        hero.appendChild(heroText);
        leftCol.appendChild(hero);
        leftCol.appendChild(el("p", "cut b353-looks",
            "Looks only. An avatar changes how you appear " +
            "to others, nothing about play."));
        const editionSec = el("div", "sec");
        editionSec.appendChild(el("span", "h",
            "DOOMSDAY EDITION"));
        leftCol.appendChild(editionSec);
        const edition = el("div", "cut b353-edition");
        const tile = el("div", "b353-edition-tile");
        if (doomArt) {
            const tileArt = el("img");
            tileArt.setAttribute("src", doomArt);
            tileArt.setAttribute("alt", "");
            tile.appendChild(tileArt);
        }
        tile.append(el("span", null, "Doomsday"),
            el("span", "b353-edition-soon", "SOON"));
        const editionText = el("div", "b353-edition-text");
        editionText.append(
            el("span", "b353-edition-title",
                "A cracked 8-ball, still burning"),
            el("span", "b353-edition-copy",
                "Molten seams and rising embers. It " +
                "matches the Doomsday cue."));
        const seeCue = el("button", "b353-see-cue",
            "See the cue \u203a");
        seeCue.type = "button";
        seeCue.addEventListener("click",
            () => this.setTab(1));
        this.seeCueButton = seeCue;
        editionText.appendChild(seeCue);
        edition.append(tile, editionText);
        leftCol.appendChild(edition);
        const appendShopSoon = () => {
        // Final design Avatars board: YOURS / SHOP ·
        // PAID FROM YOUR BALANCE / EARNED, NEVER SOLD.
        // No avatar price or purchase rail exists yet
        // (Sir decision pending), so the shop section is
        // an honest BUY·SOON strip - no invented prices,
        // nothing charged - opening the buy page.
        const shopSec = el("div", "sec");
        shopSec.appendChild(el("span", "h",
            "SHOP · PAID FROM YOUR BALANCE"));
        rightCol.appendChild(shopSec);
        const soonCard = el("div", "cut pad r wr b353-soon-strip");
        setVar(soonCard, "--g", "1em");
        const soonText = el("div", "c f1");
        setVar(soonText, "--g", ".3em");
        soonText.append(
            el("span", "h", "Avatar buying coming soon"),
            el("span", "t sm m",
                "Prices are not set yet and nothing can " +
                "be charged. Earned avatars below stay " +
                "earned, never sold."));
        const soonBtn = el("button", "b s", "BUY · SOON");
        soonBtn.type = "button";
        soonBtn.setAttribute("aria-label",
            "Preview buying an avatar - buying soon");
        soonBtn.addEventListener("click", () => {
            if (firstLocked &&
                    typeof this.onBuyAvatar === "function") {
                this.onBuyAvatar(firstLocked);
            }
        });
        this.buySoonButton = soonBtn;
        soonCard.append(soonText, soonBtn);
        rightCol.appendChild(soonCard);
        };
        const yours = AVATAR_IDS.filter((id) => {
            const st = ownership.get(id);
            return st ? st.owned : AVATARS[id].tier === "default";
        });
        const earned = AVATAR_IDS.filter((id) => !yours.includes(id));
        for (const [label, ids] of
                [["YOURS", yours],
                 ["EARNED, NEVER SOLD", earned]]) {
        if (label.startsWith("EARNED")) appendShopSoon();
        if (!ids.length) continue;
        const col = label === "YOURS" ? leftCol : rightCol;
        const sec = el("div", "sec");
        sec.appendChild(el("span", "h", label));
        col.appendChild(sec);
        col.appendChild(el("p", "p3d-shop__note",
            label === "YOURS"
                ? "Owned and usable - tap one to use it. " +
                    "The checked avatar is in use now."
                : "Not owned yet - earn these to unlock " +
                    "them. They are never sold."));
        const grid = el("div", "gd2");
        setVar(grid, "--m", "11em");
        for (const id of ids) {
            const state = ownership.get(id) || {
                owned: AVATARS[id].tier === "default",
                howToEarn: AVATARS[id].howToEarn
            };
            const inUse = current === id;
            const card = el("button",
                `cut pad c ce${inUse ? " on" : ""}` +
                (inUse ? " p3d-shop__tile--inuse"
                    : state.owned ? " p3d-shop__tile--owned"
                    : " p3d-shop__tile--locked"));
            card.type = "button";
            setVar(card, "--g", ".6em");
            card.style.width = "100%";
            card.appendChild(protoAvatar(this.doc, id,
                AVATARS[id].name, 7));
            card.appendChild(el("span", "t sm m", AVATARS[id].name));
            card.appendChild(el("span",
                "p3d-shop__state p3d-shop__state--" +
                (inUse ? "inuse"
                    : state.owned ? "owned" : "locked"),
                inUse ? "\u2713 IN USE"
                    : state.owned ? "TAP TO USE"
                    : "LOCKED"));
            card.disabled = this.busy || inUse;
            card.setAttribute("aria-label", inUse
                ? `${AVATARS[id].name} - in use`
                : state.owned
                ? `${AVATARS[id].name} - owned, tap to use`
                : `${AVATARS[id].name} — locked. ` +
                    `${state.howToEarn || ""}`);
            card.addEventListener("click", () => {
                if (!state.owned) {
                    if (typeof this.onBuyAvatar === "function") {
                        this.onBuyAvatar(id);
                        return;
                    }
                    this._say(state.howToEarn ||
                        "Earn this avatar by playing.");
                    return;
                }
                this._chooseAvatar(id);
            });
            grid.appendChild(card);
        }
        col.appendChild(grid);
        }
        this._restorePaneFocus(pane, focusLabel);
    }

    async _chooseAvatar(id) {
        if (this.busy || !this.profileClient ||
            typeof this.profileClient.updateProfile !== "function") {
            return;
        }
        this.busy = true;
        let result = null;
        try {
            result = await this.profileClient.updateProfile(
                { avatar: id });
        } catch { result = null; }
        this.busy = false;
        if (result && result.ok) {
            const saved = result.profile &&
                typeof result.profile === "object"
                ? (result.profile.avatar || null) : id;
            this.profile = { ...(this.profile || {}), avatar: saved };
            this._say("Avatar changed.");
            if (typeof this.onAvatarChanged === "function") {
                this.onAvatarChanged(saved);
            }
        } else {
            this._say((result && result.message) ||
                "Couldn't save your avatar. Try again.");
        }
        this._renderAvatars();
    }

    /** Server's word on the rails; only literal true opens deposit copy. */
    setMoneyRails(rails) {
        this.moneyRails = rails && typeof rails === "object"
            ? { depositsEnabled: rails.depositsEnabled === true }
            : null;
        if (this.soonTitleEl) {
            const open = this.moneyRails &&
                this.moneyRails.depositsEnabled;
            this.soonTitleEl.textContent = open
                ? "DEPOSITS OPEN IN WALLET" : "DEPOSIT SOON";
        }
        const open = Boolean(this.moneyRails &&
            this.moneyRails.depositsEnabled);
        // Step450D: a rails word that closes (or is unknown)
        // disarms any board Confirm, CueShop/Rewards style -
        // it must never resurrect when rails reopen.
        if (!open) this._confirmBoard = null;
        if (this.cueShop &&
                typeof this.cueShop.setPurchasesEnabled ===
                    "function") {
            this.cueShop.setPurchasesEnabled(open);
        }
        if (this.panes) this._renderSkins();
    }

    setBalances({ usdtText = null, coins = null } = {}) {
        if (this._usdtPill) {
            this._usdtPill.textContent =
                typeof usdtText === "string" && usdtText
                    ? usdtText : "USDT";
        }
        // Step421D1: the CueBuy sheet balance/after rows
        // read the same server figure the pill shows.
        if (this.cueShop &&
                typeof this.cueShop.setBalanceUnits ===
                    "function") {
            const m = typeof usdtText === "string"
                ? usdtText.match(/([0-9]+(?:\.[0-9]{1,2})?)\s*USDT/)
                : null;
            this.cueShop.setBalanceUnits(m
                ? Math.round(Number(m[1]) * 1_000_000)
                : null);
        }
        if (this._page) {
            this._page.setBalances({
                usdt: typeof usdtText === "string" ? usdtText : null,
                coins: Number.isSafeInteger(coins) ? coins : null
            });
        }
    }
}
