import { slotUrl } from "./branding.js";
import {
    formatUsdt, purchaseDisplayUnits
} from "../../shared/money.js";
import { humanIdLabel } from "./resourceArt.js";
import { paintCuePreview } from "./cuePainting.js";
import { cuePalette } from "./cuePalettes.js";
import {
    setVar, protoSec, protoTag, protoIcon, protoEmpty
} from "./protoPage.js";

// ============================================================
// THE CUE SHOP, IN THE PROFILE (2026-12-08)
// ============================================================
//
// The owner asked that a player can choose and buy cue skins from
// their profile. This is that section: every skin with a picture,
// its price, and one button - BUY, USE, or the words IN USE.
//
// ---- DISPLAY AND INPUT ONLY ----
// The list, the prices, what is owned and what is in use all come
// from GET /api/cues and are drawn as sent. A tap sends a skin id.
// Nothing here knows the balance, takes a price off anything or
// marks a skin as owned on its own: after a purchase or a choice
// the list is fetched again and drawn from the server's answer.
//
// ---- BUYING TAKES TWO TAPS ----
// It spends real money, so the first tap turns BUY into CONFIRM
// and the second one buys. The confirm lapses after a few seconds
// or when another card is tapped.
//
// A skin is a look. It never changes how the cue plays, and the
// section says so.

const STYLE_ID = "pool3d-cueshop-style";

/**
 * A cue at this price or more wears the PREMIUM tag. A label on the
 * card and nothing else; the price itself is the server's.
 */
const PREMIUM_FROM_UNITS = 3_000_000;

/** How long a CONFIRM waits for its second tap. */
export const CONFIRM_MS = 5000;

const CSS = `
.p3d-cues__note {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.7;
    margin: -4px 0 10px;
}
.p3d-cues__grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: clamp(8px, 1vw, 12px);
}
.p3d-cue {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: clamp(10px, 1vw, 14px);
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(255, 255, 255, 0.09);
    min-width: 0;
}
.p3d-cue--equipped {
    border-color: rgba(198, 255, 90, 0.6);
    background: rgba(198, 255, 90, 0.06);
}
.p3d-cue__picture {
    position: relative;
    border-radius: 10px;
    background:
        radial-gradient(90% 140% at 30% 0%, rgba(255, 255, 255, 0.10) 0%, rgba(255, 255, 255, 0) 60%),
        linear-gradient(180deg, #14181d 0%, #07090b 100%);
    border: 1px solid rgba(255, 255, 255, 0.07);
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 9px;
    padding: 12px 12px 11px;
    overflow: hidden;
}
.p3d-cue__picture canvas {
    width: 100%;
    display: block;
    filter: drop-shadow(0 6px 10px rgba(0,0,0,.55)) saturate(1.08); /* Step463 cue render */
}
.p3d-cue__detail { height: 30px; }
.p3d-cue__whole { height: 9px; opacity: 0.95; }
.p3d-cue__swatch { width: 100%; height: 8px; border-radius: 999px; }
.p3d-cue__tier {
    position: absolute;
    top: 6px;
    right: 8px;
    padding: 2px 7px;
    border-radius: 999px;
    font: 800 11px/1.5 system-ui, sans-serif;
    letter-spacing: 0.12em;
    color: #1a1305;
    background: linear-gradient(180deg, #ffe9a6 0%, #d9b24a 100%);
}
.p3d-cue__picture--tier { padding-top: 28px; }
.p3d-cue--premium { border-color: rgba(217, 178, 74, 0.38); }
.p3d-cue__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
}
.p3d-cue__name {
    font: 800 clamp(13px, 1.2vw, 16px)/1.15 system-ui, sans-serif;
    overflow-wrap: anywhere;
}
.p3d-cue__price {
    margin-top: 3px;
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.72;
}
.p3d-cue__action.p3d-btn { min-height: 44px; min-width: 96px; padding: 10px 14px; flex: 0 0 auto; }
.p3d-cue__inuse {
    flex: 0 0 auto;
    min-width: 96px;
    text-align: center;
    padding: 6px 10px;
    border-radius: 999px;
    font: 800 11px/1.6 system-ui, sans-serif;
    letter-spacing: 0.1em;
    color: #C6FF5A;
    border: 1px solid rgba(198, 255, 90, 0.55);
}
.p3d-cues__message {
    min-height: 20px;
    margin-top: 10px;
    font-size: clamp(12px, 1vw, 14px);
}
.p3d-cues__message--good { color: #C6FF5A; }
.p3d-cues__message--bad { color: #FF9A9A; }
@media (max-width: 620px) {
    .p3d-cues__grid { grid-template-columns: minmax(0, 1fr); }
}

/* Step 328 Batch C: design compact cue rows (~52px, ~7 visible)
   instead of ~150px cards (2/fold); rounded green-black, lime
   #c6ff5a. Same DOM/buttons/prices - layout only. The hero keeps
   its branding art but stops eating the fold. */
.px .p3d-cues { display:flex; flex-direction:column; gap:8px; }
.px .p3d-cues .sec .h { font-size:14px; letter-spacing:.1em; }
.px .p3d-cues .p3d-cues__note { margin:0; font-size:12.5px; }
.px .p3d-cues > .cut.on { display:flex; align-items:center; gap:14px;
    padding:10px 14px; border-radius:16px; clip-path:none;
    background-color:#161f16; border:1px solid rgba(198,255,90,.4);
    min-height:72px; }
.px .p3d-cues > .cut.on::before { display:none; }
.px .p3d-cues > .cut.on .f1 { min-width:0 !important; }
.px .p3d-cues > .cut.on .cq { aspect-ratio:auto; height:34px; }
.px .p3d-cues > .cut.on .h { font-size:19px; }
.px .p3d-cues > .cut.on .lb { font-size:11px; }
.px .p3d-cues > .cut.on .t { font-size:12.5px; line-height:1.35; }
.px .p3d-cues .p3d-cues__grid { display:flex; flex-direction:column; gap:6px; }
.px .p3d-cues .p3d-cue { display:grid; align-items:center; column-gap:12px;
    grid-template-columns:118px minmax(0,1fr) auto;
    min-height:52px; padding:6px 10px; border-radius:12px;
    clip-path:none; background:#161f16;
    border:1px solid rgba(237,239,232,.08); }
.px .p3d-cues .p3d-cue::before { display:none; }
.px .p3d-cues .p3d-cue--equipped { border-color:rgba(198,255,90,.55);
    background:#161f16; }
.px .p3d-cues .p3d-cue__picture { padding:5px 8px; gap:0; border-radius:9px;
    background:linear-gradient(180deg,#20291a,#0d120d); }
.px .p3d-cues .p3d-cue__picture--tier { padding-top:5px; }
.px .p3d-cues .p3d-cue__detail { height:26px; }
.px .p3d-cues .p3d-cue__whole { display:none; }
.px .p3d-cues .p3d-cue__tier { top:2px; right:4px; font-size:11px; padding:1px 5px; }
.px .p3d-cues .p3d-cue .r.sb { min-width:0; }
.px .p3d-cues .p3d-cue__name { font-size:15px; white-space:nowrap;
    overflow:hidden; text-overflow:ellipsis; }
.px .p3d-cues .p3d-cue > .r.sb .tg { display:none; }
.px .p3d-cues .p3d-cue .tg { height:20px; padding:0 7px; border-radius:999px;
    font-size:11px; }
.px .p3d-cues .p3d-cue__row { gap:10px; flex-wrap:nowrap; }
.px .p3d-cues .p3d-cue__price { margin:0; font-size:13px; white-space:nowrap; }
.px .p3d-cues .p3d-cue__price .am { font-size:15px; color:#f7d250; }
.px .p3d-cues .p3d-cue__action.p3d-btn { min-height:44px; min-width:72px;
    padding:0 14px; font-size:13px; border-radius:10px;
    clip-path:none; }
.px .p3d-cues .p3d-cue__inuse { min-width:72px; padding:9px 10px; font-size:11px;
    color:#0b0f05; background:#c6ff5a; border-color:#c6ff5a; }
.px .p3d-cues .p3d-cues__message { min-height:0; margin:0; font-size:12.5px; }
@media (max-width:560px) {
    .px .p3d-cues .p3d-cue { grid-template-columns:88px minmax(0,1fr) auto;
        column-gap:9px; padding:6px 8px; }
    .px .p3d-cues > .cut.on .t { display:none; }
    .px .p3d-cues .p3d-cue__action.p3d-btn, .p3d-cue__inuse { min-width:60px; }
}
@media (min-width:700px) and (max-height:560px) {
    .px .p3d-cues { display:grid; column-gap:14px; row-gap:7px;
        grid-template-columns:minmax(0,1fr) minmax(0,1.25fr); align-items:start; }
    .px .p3d-cues > .sec:first-child,
    .px .p3d-cues__note { grid-column:1; }
    .px .p3d-cues > .cut.on { grid-column:1; grid-row:3 / span 6;
        min-height:150px; align-items:flex-start;
        flex-direction:column; justify-content:center; }
    .px .p3d-cues > .sec:not(:first-child),
    .px .p3d-cues .p3d-cues__grid,
    .px .p3d-cues__message { grid-column:2; }
    .px .p3d-cues .p3d-cues__grid { display:flex; }
}
/* Step340 batch5A (FinalCuesP/L): price/USE button 44px
   (design 62x44), name 14.5px, preview hero taller
   (design preview card ~140px P), entrance/press. */
.px .p3d-cues .p3d-cue__name { font-size:14.5px; }
.px .p3d-cues > .cut.on { min-height:112px; }
.px .p3d-cues > .cut.on .cq { height:52px; }
.px .p3d-cues { animation:p3d-cues-in .28s ease-out; }
@keyframes p3d-cues-in { from { opacity:0;
    transform:translateY(8px); } }
.px .p3d-cues .p3d-cue__action.p3d-btn:active {
    transform:scale(.96); }
.px .p3d-cues .p3d-cue__action.p3d-btn {
    transition:transform .14s ease-out; }
/* Step459B narrow landscape (740px): right cue column
   clipped (Cl.../Midn.../USE cut) - 1fr tracks had auto
   minimums and the 118px picture + 72px action starved
   the name. Compact picture/action in this band. */
@media (orientation:landscape) and (max-width:860px) {
    .px .p3d-cues .p3d-cue {
        grid-template-columns:84px minmax(0,1fr) auto;
        column-gap:8px; padding:6px 8px; }
    .px .p3d-cues .p3d-cue__action.p3d-btn,
    .px .p3d-cues .p3d-cue__inuse { min-width:58px;
        padding:0 8px; }
    .px .p3d-cues .p3d-cue__price { font-size:12px; }
}
@media (prefers-reduced-motion: reduce) {
    .px .p3d-cues { animation:none; }
    .px .p3d-cues .p3d-cue__action.p3d-btn {
        transition:none; } }
@media (min-width:900px) {
    /* Desktop = phone-landscape design, two row columns. */
    .px .p3d-cues .p3d-cues__grid { display:grid;
        grid-template-columns:1fr 1fr; gap:8px; }
}
@media (min-width:1600px) {
    /* Step 353 batch 1 wide: third stretched column. */
    .px .p3d-cues .p3d-cues__grid {
        grid-template-columns:1fr 1fr 1fr; }
}
/* Step353 batch5 (FinalCuesP/L): Doomsday edition hero
   + edition/matching-avatar rows (design art; BUY SOON
   unless the server catalogue itself sends the cue, then
   its server price), price pill 62.5x44 (design), USE
   56x44, IN USE 52x22, row pitch 61, L/W two columns. */
.px .p3d-cues .b353-cue-cols { display:flex;
    flex-direction:column; gap:8px; }
.px .p3d-cues .b353-cue-col { display:flex;
    flex-direction:column; gap:8px; min-width:0; }
.px .p3d-cues .b353-cue-hero { display:flex;
    flex-direction:column; gap:4px; padding:14px 15px;
    border-radius:16px; clip-path:none;
    background:linear-gradient(180deg,#241407,#120b06);
    border:1px solid rgba(242,112,42,.4); }
.px .p3d-cues .b353-cue-hero::before { display:none; }
.px .p3d-cues .b353-cue-hero-top { display:flex;
    justify-content:space-between; align-items:flex-start;
    gap:10px; }
.px .p3d-cues .b353-cue-preview { font-size:11px;
    letter-spacing:.14em; font-weight:800; opacity:.75; }
.px .p3d-cues .b353-cue-hero-name { font-size:26px;
    font-weight:800; font-style:italic; line-height:1.05;
    text-transform:uppercase; }
.px .p3d-cues .b353-cue-hero-sub { font-size:12.5px;
    opacity:.85; }
.px .p3d-cues .b353-cue-soon-pill { flex:none;
    min-width:60px; height:26px; display:grid;
    place-items:center; padding:0 10px;
    border-radius:8px; font-size:11.5px; font-weight:800;
    color:#ffb37a; border:1px solid rgba(242,112,42,.55);
    background:rgba(242,112,42,.12); }
.px .p3d-cues .b353-cue-art { height:48px; margin:4px 0;
    background-repeat:no-repeat;
    background-size:100% 1000%;
    background-position:0 100%; }
.px .p3d-cues .b353-cue-looks { font-size:12px;
    line-height:1.4; opacity:.88; }
.px .p3d-cues .b353-cue-edition,
.px .p3d-cues .b353-cue-matching { display:flex;
    align-items:center; gap:12px; padding:8px 12px;
    border-radius:14px; clip-path:none;
    background:#171008; border:1px solid
    rgba(242,112,42,.35); min-height:61px;
    box-sizing:border-box; }
.px .p3d-cues .b353-cue-edition::before,
.px .p3d-cues .b353-cue-matching::before { display:none; }
.px .p3d-cues .b353-cue-edition-art { width:118px;
    height:30px; flex:none; background-repeat:no-repeat;
    background-size:100% 1000%;
    background-position:0 100%; }
.px .p3d-cues .b353-cue-matching-art { width:42px;
    height:42px; border-radius:50%; object-fit:cover;
    flex:none; }
.px .p3d-cues .b353-cue-edition-text { display:flex;
    flex-direction:column; gap:2px; flex:1; min-width:0; }
.px .p3d-cues .b353-cue-edition-name { font-size:14.5px;
    font-weight:800; }
.px .p3d-cues .b353-cue-edition-sub { font-size:12px;
    opacity:.8; }
.px .p3d-cues .b353-cue-see { flex:none; min-height:44px;
    padding:0 4px; background:none; border:0;
    color:#ff9a4d; font-size:13px; font-weight:800;
    cursor:pointer; }
.px .p3d-cues .p3d-cue { min-height:55px;
    grid-template-columns:118px minmax(0,1fr) auto; }
.px .p3d-cues .p3d-cue__mid { display:flex;
    flex-direction:column; gap:2px; min-width:0; }
.px .p3d-cues .p3d-cue__sub { font-size:12px;
    opacity:.75; white-space:nowrap; overflow:hidden;
    text-overflow:ellipsis; }
.px .p3d-cues .p3d-cue__action.p3d-btn {
    min-height:44px; min-width:62.5px; width:62.5px;
    padding:0 4px; font-size:14px; border-radius:11px; }
.px .p3d-cues .p3d-cue__action--confirm { width:auto;
    min-width:86px; }
.px .p3d-cues .p3d-cue__action--use.p3d-btn { width:56px;
    min-width:56px; font-size:13px; }
.px .p3d-cues .p3d-cue__inuse { min-width:52px;
    width:52px; height:22px; padding:0; display:grid;
    place-items:center; font-size:11.5px; }
.px .p3d-cues .p3d-cue__tier { display:none; }
@media (max-width:560px) {
    .px .p3d-cues .p3d-cue {
        grid-template-columns:104px minmax(0,1fr) auto; }
    .px .p3d-cues .b353-cue-edition-art { width:96px; }
}
@media (min-width:700px) {
    .px .p3d-cues { display:block; }
    .px .p3d-cues .b353-cue-cols { display:grid;
        grid-template-columns:minmax(0,401px) minmax(0,1fr);
        column-gap:16px; align-items:start; }
    .px .p3d-cues .p3d-cues__grid { display:flex;
        flex-direction:column; }
}
@media (min-width:1400px) {
    .px .p3d-cues .b353-cue-cols {
        grid-template-columns:minmax(0,480px) minmax(0,1fr); }
    .px .p3d-cues .p3d-cues__grid { display:grid;
        grid-template-columns:1fr 1fr; gap:8px; }
}
/* Step355C (live BUY.SOON clip, root-caused): the edition
   BUY.SOON / CONFIRM pill carried --confirm (width:auto,
   min-width:86px) but the plainer action rule above has
   HIGHER specificity (.p3d-cue__action.p3d-btn) and pinned
   width AND min-width to the 62.5px price pill, so the
   63.3px italic label spilled over both pill edges (range
   leftGap -0.4px at P/L/W). Step354 padded the Avatars
   hero button instead - that one was never clipped. This
   rule out-specifies the price pill; 92px + 12px padding
   leaves the italic overhang room inside the pill. */
.px .p3d-cues .p3d-cue__action.p3d-btn.p3d-cue__action--confirm {
    width:auto; min-width:92px; padding:0 12px;
    white-space:nowrap; overflow:visible; }
/* Step355C (FinalCueBuyP/L): first tap opens the design
   BUY THIS CUE? sheet over the shop; its BUY button is
   the second tap (same press()), CANCEL lapses the
   confirm. Balance/after rows render only when a balance
   was supplied - this view never invents one. */
.px .p3d-cues .b355c-cuebuy-scrim { position:fixed;
    inset:0; z-index:70; display:grid; place-items:center;
    padding:16px; background:rgba(2,3,2,.72); }
.px .p3d-cues .b355c-cuebuy { width:min(358px,100%);
    border-radius:20px; padding:19px;
    background:linear-gradient(180deg,#161f16,#0d120d);
    border:1px solid #283528; display:flex;
    flex-direction:column; gap:10px;
    box-shadow:0 18px 50px rgba(0,0,0,.65); }
.px .p3d-cues .b355c-cuebuy-title { font:italic 800 28px/1.05
    "Barlow Condensed",sans-serif; letter-spacing:.02em;
    text-transform:uppercase; }
.px .p3d-cues .b355c-cuebuy-sub { font-size:13.5px;
    color:#d8dcd2; }
.px .p3d-cues .b355c-cuebuy-rows { border:1px solid #283528;
    border-radius:14px; padding:4px 13px;
    background:rgba(0,0,0,.35); }
.px .p3d-cues .b355c-cuebuy-row { display:flex;
    justify-content:space-between; align-items:center;
    gap:12px; min-height:40px; font-size:13.5px;
    color:#a9b2a2; }
.px .p3d-cues .b355c-cuebuy-row + .b355c-cuebuy-row {
    border-top:1px solid #222e22; }
.px .p3d-cues .b355c-cuebuy-row b { color:#eef1e8;
    font-weight:700; }
.px .p3d-cues .b355c-cuebuy-row b.gold { color:#f7d250; }
.px .p3d-cues .b355c-cuebuy-note { display:flex; gap:8px;
    font-size:13px; line-height:1.4; color:#d8dcd2; }
.px .p3d-cues .b355c-cuebuy-note i { color:#c6ff5a;
    font-style:normal; font-weight:800; flex:none; }
.px .p3d-cues .b355c-cuebuy-buy { min-height:50px;
    border-radius:14px; border:1px solid #f7d250;
    background:linear-gradient(180deg,#ffe27a,#f7d250);
    color:#141005; font:800 18px/1 "Barlow Condensed",
    sans-serif; letter-spacing:.04em; cursor:pointer;
    display:grid; place-items:center; text-align:center;
    padding:0 16px; }
.px .p3d-cues .b355c-cuebuy-cancel { min-height:46px;
    border-radius:14px; border:1px solid #283528;
    background:#161f16; color:#eef1e8;
    font:800 16px/1 "Barlow Condensed",sans-serif;
    letter-spacing:.04em; cursor:pointer; padding:0 16px;
    display:grid; place-items:center; text-align:center; }
@media (min-width:700px) {
    .px .p3d-cues .b355c-cuebuy { width:min(620px,100%); }
}
@media (prefers-reduced-motion:reduce) {
    .px .p3d-cues .b355c-cuebuy { animation:none; } }
/* Step396: BUY\u00b7SOON readable + consistent with Avatars
   hero (gold, dark ink). The p3d-btn:disabled rule made it
   dark-on-dark; still disabled, money OFF, no door. */
.px .p3d-cues .p3d-cue__action--soon.p3d-btn:disabled{
 background:linear-gradient(180deg,#ffe27a,#f7d250);
 color:#141005;border-color:#f7d250;opacity:.92;
 box-shadow:none;cursor:default}

/* Step420D issue13 (FinalCuesP/L): big cue art, catalogue
   price pill visible while money OFF (disabled, SOON),
   title-case names, clear IN USE. No price is invented:
   pills print only the server catalogue priceUnits. */
.px .p3d-cues .b353-cue-art{height:76px}
.px .p3d-cues .b353-cue-edition-art{width:150px;height:42px}
.px .p3d-cues .p3d-cue{min-height:66px;grid-template-columns:150px minmax(0,1fr) auto;padding:8px 12px}
.px .p3d-cues .p3d-cue__detail{height:44px}
.px .p3d-cues .p3d-cue__picture{min-height:52px;justify-content:center}
.px .p3d-cues .p3d-cue__name{text-transform:none;font-size:15.5px}
.px .p3d-cues .p3d-cue > .r.sb .tg.p3d-cue__inuse{display:grid}
.px .p3d-cues .p3d-cue__inuse{min-width:68px;width:auto;height:30px;padding:0 12px;font-size:12px;color:#c6ff5a;background:rgba(198,255,90,.12);border:1px solid rgba(198,255,90,.65);border-radius:999px}
.px .p3d-cues .p3d-cue__action--soon.p3d-btn{min-width:104px;width:auto;padding:0 12px;white-space:nowrap}
@media (max-width:560px){.px .p3d-cues .p3d-cue{grid-template-columns:118px minmax(0,1fr) auto}.px .p3d-cues .b353-cue-edition-art{width:112px}.px .p3d-cues .b353-cue-art{height:62px}}
@media (orientation:landscape) and (max-height:560px){.px .p3d-cues .b353-cue-art{height:54px}.px .p3d-cues .p3d-cue{min-height:58px}}
/* Step421D1 (Batch D CueBuy P1): while buying is OFF the
   BUY\u00b7SOON pill and the cue row are a preview door to
   the BUY THIS CUE? sheet (confirm inside disabled
   SOON, no price invented). Sheet two-column in L. */
.px .p3d-cues .b355c-cuebuy-scrim{padding:14px;z-index:220}
.px .p3d-cues .b355c-cuebuy{width:min(430px,100%);max-height:calc(100dvh - 28px);overflow:auto;box-sizing:border-box}
.px .p3d-cues .b355c-cuebuy-main,.px .p3d-cues .b355c-cuebuy-side{display:flex;flex-direction:column;gap:10px;min-width:0}
.px .p3d-cues .b355c-cuebuy-buy[disabled]{opacity:.62;filter:saturate(.55);cursor:not-allowed}
.px .p3d-cues .p3d-cue--preview{cursor:pointer}
@media (orientation:landscape) and (max-height:560px){
.px .p3d-cues .b355c-cuebuy{width:min(860px,100%);display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);column-gap:20px;align-items:start;padding:16px 20px}
.px .p3d-cues .b355c-cuebuy-side{padding-top:36px}
.px .p3d-cues .b355c-cuebuy-row{min-height:34px}
}
/* Step426D cycle3 (FinalCues): catalogue price pill
   while money OFF = muted gold SOON (was bright lime,
   read as buyable); IN USE stays lime. Price still
   only the server catalogue priceUnits. */
.px .p3d-cues .p3d-cue__action--soon.p3d-btn{background:linear-gradient(180deg,#ffe27a,#f7d250);color:#141005;border:1px solid #f7d250;opacity:.68;filter:saturate(.55);box-shadow:none}
.px .p3d-cues .p3d-cue--preview{cursor:pointer}
.px .p3d-cues .p3d-cue--previewing{outline:1.5px solid #C6FF5A;outline-offset:-1.5px}
.px .p3d-cues .b353-cue-art--skin{display:flex;align-items:center;background:none}
.px .p3d-cues .b353-cue-hero-canvas{width:100%;height:auto;display:block}

/* Step427B C1/C2: hero is a real preview door (tap =
   buy sheet / equip / earned-how, never dead); each row's
   picture+name is a Preview button feeding the hero. */
.px .p3d-cues .b353-cue-hero{cursor:pointer}
.px .p3d-cues .b353-cue-hero:focus-visible,
.px .p3d-cues .p3d-cue__preview-btn:focus-visible{
 outline:2px solid #c6ff5a;outline-offset:2px}
.px .p3d-cues .b353-cue-artwrap{min-height:52px;
 display:flex;flex-direction:column;justify-content:center}
.px .p3d-cues .p3d-cue__preview-btn{grid-column:1/span 2;
 display:grid;grid-template-columns:150px minmax(0,1fr);
 column-gap:12px;align-items:center;background:none;
 border:0;padding:0;margin:0;color:inherit;font:inherit;
 text-align:left;cursor:pointer;min-width:0;min-height:44px}
.px .p3d-cues .p3d-cue--previewing{
 border-color:rgba(198,255,90,.65)}
@media (max-width:560px){
.px .p3d-cues .p3d-cue__preview-btn{
 grid-template-columns:118px minmax(0,1fr);column-gap:9px}}
/* Step459B narrow landscape (740px, final override): left
   col fixed 401px + 150px cue picture starved the right
   column (names Cl.../Midn..., action cut). Narrower
   left col + compact picture/action in this band only. */
@media (orientation:landscape) and (max-width:860px){
.px .p3d-cues .b353-cue-cols{
 grid-template-columns:minmax(0,318px) minmax(0,1fr);
 column-gap:12px}
.px .p3d-cues .p3d-cue{
 grid-template-columns:84px minmax(0,1fr) auto;
 column-gap:8px;padding:6px 8px}
.px .p3d-cues .p3d-cue__preview-btn{
 grid-template-columns:84px minmax(0,1fr);column-gap:8px}
.px .p3d-cues .b353-cue-edition-art{width:96px}
.px .p3d-cues .p3d-cue__action--soon.p3d-btn{min-width:88px}
}
/* Step460H (Sir 29 Dec): in the Shop only, a cue now and
   then shifts a touch and throws a brief red electric /
   fire spark, then rests. One 11s cycle, awake under a
   second; cards are staggered so the list never pulses
   together. Transform + opacity only (no layout shift,
   no reflow, no JS timer), spark clipped inside the
   cue picture, pointer-events none. Profile cues (no
   .b328-shop ancestor) stay still; dock untouched. */
.px.b328-shop .p3d-cues .p3d-cue__picture,
.px.b328-shop .p3d-cues .b353-cue-art,
.px.b328-shop .p3d-cues .b353-cue-edition-art{
 position:relative}
.px.b328-shop .p3d-cues .p3d-cue__picture{
 --spark-delay:0s}
.px.b328-shop .p3d-cues .p3d-cue:nth-child(4n+2)
 .p3d-cue__picture{--spark-delay:-2.9s}
.px.b328-shop .p3d-cues .p3d-cue:nth-child(4n+3)
 .p3d-cue__picture{--spark-delay:-5.8s}
.px.b328-shop .p3d-cues .p3d-cue:nth-child(4n)
 .p3d-cue__picture{--spark-delay:-8.4s}
.px.b328-shop .p3d-cues .b353-cue-art{
 --spark-delay:-1.6s;overflow:hidden;border-radius:9px}
.px.b328-shop .p3d-cues .b353-cue-edition-art{
 --spark-delay:-6.7s;overflow:hidden;border-radius:8px}
.px.b328-shop .p3d-cues .p3d-cue__picture canvas,
.px.b328-shop .p3d-cues .p3d-cue__picture
 .p3d-cue__swatch{
 animation:p3d-cue-shift 11s ease-in-out infinite;
 animation-delay:var(--spark-delay,0s)}
.px.b328-shop .p3d-cues .b353-cue-art,
.px.b328-shop .p3d-cues .b353-cue-edition-art{
 animation:p3d-cue-shift 11s ease-in-out infinite;
 animation-delay:var(--spark-delay,0s)}
@keyframes p3d-cue-shift{
 0%,72%,82%,100%{transform:translate3d(0,0,0)
  rotate(0deg)}
 74%{transform:translate3d(-2px,-1px,0) rotate(-.45deg)}
 76%{transform:translate3d(3px,0,0) rotate(.5deg)}
 78%{transform:translate3d(-1px,1px,0) rotate(-.25deg)}
 80%{transform:translate3d(1px,0,0) rotate(.15deg)}}
/* The spark: a jagged red bolt (::before) over a soft
   fire glow with embers (::after), both fading in only
   for the shift beat. Sizes are %/clamp so portrait
   phone and landscape PC keep the same proportion. */
.px.b328-shop .p3d-cues .p3d-cue__picture::before,
.px.b328-shop .p3d-cues .b353-cue-art::before,
.px.b328-shop .p3d-cues .b353-cue-edition-art::before,
.px.b328-shop .p3d-cues .p3d-cue__picture::after,
.px.b328-shop .p3d-cues .b353-cue-art::after,
.px.b328-shop .p3d-cues .b353-cue-edition-art::after{
 content:"";position:absolute;pointer-events:none;
 opacity:0;z-index:2;
 animation:p3d-cue-spark 11s linear infinite;
 animation-delay:var(--spark-delay,0s)}
.px.b328-shop .p3d-cues .p3d-cue__picture::before,
.px.b328-shop .p3d-cues .b353-cue-art::before,
.px.b328-shop .p3d-cues .b353-cue-edition-art::before{
 left:34%;top:6%;width:clamp(14px,18%,30px);height:88%;
 background:linear-gradient(180deg,#fff3d6 0%,
  #ffb03a 28%,#ff3b1f 62%,#c40000 100%);
 clip-path:polygon(58% 0,100% 0,66% 34%,96% 34%,
  30% 100%,44% 56%,12% 56%);
 filter:drop-shadow(0 0 5px rgba(255,64,24,.95))
  drop-shadow(0 0 12px rgba(255,24,0,.65))}
.px.b328-shop .p3d-cues .p3d-cue__picture::after,
.px.b328-shop .p3d-cues .b353-cue-art::after,
.px.b328-shop .p3d-cues .b353-cue-edition-art::after{
 inset:0;
 background:
  radial-gradient(circle at 22% 68%,#ffd76a 0 1.5px,
   transparent 2.5px),
  radial-gradient(circle at 52% 30%,#ff8a2a 0 1.5px,
   transparent 2.5px),
  radial-gradient(circle at 74% 62%,#ff4a1f 0 1.5px,
   transparent 2.5px),
  radial-gradient(55% 90% at 46% 50%,
   rgba(255,52,16,.34) 0%,rgba(255,52,16,0) 70%)}
@keyframes p3d-cue-spark{
 0%,72%,83%,100%{opacity:0}
 74%{opacity:1}
 75.5%{opacity:.25}
 77%{opacity:.95}
 78.5%{opacity:.35}
 80%{opacity:.8}}
@media (prefers-reduced-motion:reduce){
 .px.b328-shop .p3d-cues .p3d-cue__picture canvas,
 .px.b328-shop .p3d-cues .p3d-cue__picture
  .p3d-cue__swatch,
 .px.b328-shop .p3d-cues .b353-cue-hero-canvas,
 .px.b328-shop .p3d-cues .b353-cue-art,
 .px.b328-shop .p3d-cues .p3d-cue__picture::before,
 .px.b328-shop .p3d-cues .p3d-cue__picture::after,
 .px.b328-shop .p3d-cues .b353-cue-art::before,
 .px.b328-shop .p3d-cues .b353-cue-art::after,
 .px.b328-shop .p3d-cues .b353-cue-edition-art::before,
 .px.b328-shop .p3d-cues .b353-cue-edition-art::after{
  animation:none!important}
 .px.b328-shop .p3d-cues .p3d-cue__picture::before,
 .px.b328-shop .p3d-cues .p3d-cue__picture::after,
 .px.b328-shop .p3d-cues .b353-cue-art::before,
 .px.b328-shop .p3d-cues .b353-cue-art::after,
 .px.b328-shop .p3d-cues .b353-cue-edition-art::before,
 .px.b328-shop .p3d-cues .b353-cue-edition-art::after{
  opacity:0}
 .px.b328-shop .p3d-cues .p3d-cue__picture canvas,
 .px.b328-shop .p3d-cues .p3d-cue__picture
  .p3d-cue__swatch,
 .px.b328-shop .p3d-cues .b353-cue-hero-canvas,
 .px.b328-shop .p3d-cues .b353-cue-art{
  transform:none;opacity:1}}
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

/** What the player reads when a purchase or a choice is refused. */
export function cueMessage(reason, { shortfallUnits = null } = {}) {

    switch (reason) {
        case "INSUFFICIENT_BALANCE":
            return Number.isSafeInteger(shortfallUnits) && shortfallUnits > 0
                ? `Not enough balance. You need ${formatUsdt(shortfallUnits)} more - add funds in your wallet.`
                : "Not enough balance. Add funds in your wallet.";
        case "ALREADY_OWNED":
            return "You already own this cue.";
        case "NOT_OWNED":
            return "You don't own this cue yet.";
        case "UNKNOWN_SKIN":
            return "That cue is no longer in the shop.";
        case "UNAUTHENTICATED":
            return "Please sign in again.";
        case "TIMEOUT":
        case "NETWORK":
            return "Couldn't reach the server. Check below whether the cue is yours - a cue is never charged twice.";
        default:
            return "That didn't work. Nothing was charged.";
    }

}

/** { by: "STREAK"|"LEAGUE", needs } from the server, or null. */
export function earnedOf(value) {

    if (!value || typeof value !== "object") {
        return null;
    }

    const by = value.by === "STREAK" || value.by === "LEAGUE" ? value.by : null;
    const needs = Number.isInteger(value.needs) && value.needs > 0 ? value.needs : null;

    return by && needs ? { by, needs } : null;

}

/** The short line under an earned cue's name. */
export function earnedLabel(earned) {
    return earned.by === "STREAK"
        ? `${earned.needs}-day streak`
        : `League top ${earned.needs}`;
}

/** The sentence a tap on HOW says. */
export function earnedHow(earned) {
    return earned.by === "STREAK"
        ? `Come in ${earned.needs} days in a row to earn this cue. It can't be bought.`
        : `Finish a week in the league's top ${earned.needs} to earn this cue. It can't be bought.`;
}

export default class CueShop {

    /**
     * @param {object} options
     * @param {object} options.cuesClient - list / purchase / equip
     * @param {(skinId: string) => void} [options.onEquipped] - the cue in use changed
     * @param {() => void} [options.onPurchased] - the balance changed
     * @param {Document} [options.document]
     * @param {Function} [options.setTimeout]
     * @param {Function} [options.clearTimeout]
     */
    constructor(options = {}) {

        const {
            cuesClient = null,
            onEquipped = null,
            onPurchased = null,
            onSeeAvatar = null,
            purchasesEnabled = false,
            balanceUnits = null,
            document: doc = (typeof document !== "undefined" ? document : null),
            // wrapped: a browser's timers refuse to be called as
            // another object's methods ("Illegal invocation")
            setTimeout: setTimer = (typeof setTimeout === "function"
                ? (fn, ms) => setTimeout(fn, ms) : null),
            clearTimeout: clearTimer = (typeof clearTimeout === "function"
                ? (id) => clearTimeout(id) : null)
        } = options;

        this.cuesClient = cuesClient;
        this.onEquipped = onEquipped;
        this.onPurchased = onPurchased;
        this.onSeeAvatar = onSeeAvatar;
        // Step385D: Shop/Profile pass false while money
        // rails are OFF -> BUY\u00b7SOON disabled, like Avatars.
        this.purchasesEnabled = purchasesEnabled === true;
        // Display only, for the CueBuy sheet rows. Null =
        // unknown: the rows are omitted, never guessed.
        this.balanceUnits = Number.isSafeInteger(balanceUnits)
            ? balanceUnits : null;
        this.doc = doc;
        this._setTimer = setTimer;
        this._clearTimer = clearTimer;

        /** The server's list, as last sent. */
        this.skins = [];
        this.equipped = null;

        // "idle" | "loading" | "ready" | "error"
        this.state = "idle";

        /** The skin whose BUY was tapped once and is waiting for its confirm. */
        this.confirming = null;
        this._confirmTimer = null;
        // Step421D1: SOON preview sheet skin (or the
        // Doomsday edition stub); never a purchase arm.
        this.previewSkin = null;
        // Step426D item18: cue tapped in the list previews
        // in the top PREVIEW card (design); null = Doomsday.
        this.topPreviewId = null;
        // Step427B C2: cue shown in the top preview hero.
        // Null = design default (Doomsday edition).
        this.heroSkinId = null;
        this.heroEl = null;
        this.previewButtons = {};
        // Step436D: CueBuy sheet focus/Escape state.
        this._cueSheetWasOpen = false;
        this._cueSheetReturnLabel = null;

        /** True while a purchase or a choice is on its way. */
        this.busy = false;

        this.message = "";
        this.messageKind = "";

        this.buttons = {};
        this.element = null;

        /** skin id -> its two pictures, painted once. */
        this._pictures = new Map();

        if (this.doc) {
            ensureStyle(this.doc);
            this.element = this._el("div", "p3d-section p3d-cues");
            this._render();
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

    /** Display-only balance for the buy sheet rows. */
    setBalanceUnits(units) {
        this.balanceUnits = Number.isSafeInteger(units)
            ? units : null;
    }

    setPurchasesEnabled(enabled) {
        const next = enabled === true;
        if (next === this.purchasesEnabled) return;
        this.purchasesEnabled = next;
        this.confirming = null;
        this.previewSkin = null;
        if (this.element) this._render();
    }

    /** Fetches the list and draws it. Never throws. */
    async refresh() {

        if (!this.cuesClient) {
            this.state = "error";
            this._render();
            return null;
        }

        if (this.state !== "ready") {
            this.state = "loading";
            this._render();
        }

        let result = null;

        try {
            result = await this.cuesClient.list();
        } catch {
            result = null;
        }

        if (!result || !result.ok || !Array.isArray(result.skins)) {
            this.state = "error";
            this._render();
            return null;
        }

        // Named fields only, as everywhere in the profile.
        this.skins = result.skins
            .filter((skin) => skin && typeof skin.id === "string")
            .map((skin) => ({
                id: skin.id,
                name: typeof skin.name === "string" && skin.name.trim()
                    ? skin.name
                    : humanIdLabel(skin.id, "Cue skin"),
                priceUnits: Number.isSafeInteger(skin.priceUnits) ? skin.priceUnits : null,
                owned: skin.owned === true,
                equipped: skin.equipped === true,
                // An EARNED cue (2026-12-08): { by, needs } from the
                // server, or null for a cue that is free or for
                // sale. It has no price and no BUY button.
                earned: earnedOf(skin.earned)
            }));

        const previous = this.equipped;

        this.equipped = typeof result.equipped === "string" ? result.equipped : null;
        this.state = "ready";

        this._render();

        if (this.equipped && this.equipped !== previous &&
            typeof this.onEquipped === "function") {
            this.onEquipped(this.equipped);
        }

        return result;

    }

    _say(text, kind = "") {
        this.message = text;
        this.messageKind = kind;
    }

    _clearConfirm() {

        this.confirming = null;

        if (this._confirmTimer !== null && this._clearTimer) {
            this._clearTimer(this._confirmTimer);
        }

        this._confirmTimer = null;

    }

    /** A tap on a card's button. */
    async press(skinId) {

        if (this.busy) {
            return;
        }

        const skin = this.skins.find((s) => s.id === skinId);

        if (!skin || skin.equipped) {
            return;
        }

        if (skin.owned) {
            this._clearConfirm();
            await this._equip(skin);
            return;
        }

        // An earned cue is never bought: a tap on one the player
        // does not have yet says how it is earned, and sends
        // nothing - even while money is OFF (Step387: HOW
        // unchanged by Step385D, only buyable cues are SOON).
        if (skin.earned) {
            this._clearConfirm();
            this._say(earnedHow(skin.earned));
            this._render();
            return;
        }

        if (!this.purchasesEnabled) {
            // Step421D1: preview door - the sheet is
            // viewable, its confirm stays disabled SOON.
            this.heroSkinId = skin.id;
            this.previewSkin = skin;
            this._say("");
            this._render();
            return;
        }

        if (skin.priceUnits === null) {
            return;
        }

        // First tap: ask. Second tap on the same card: buy.
        if (this.confirming !== skin.id) {

            this._clearConfirm();
            this.confirming = skin.id;
            this._say(`Buy ${skin.name} for ${formatUsdt(skin.priceUnits)} from your balance? Tap CONFIRM.`);

            if (this._setTimer) {
                this._confirmTimer = this._setTimer(() => {
                    this._confirmTimer = null;
                    if (this.confirming === skin.id && !this.busy) {
                        this.confirming = null;
                        this._say("");
                        this._render();
                    }
                }, CONFIRM_MS);
            }

            this._render();

            return;

        }

        this._clearConfirm();
        await this._buy(skin);

    }

    async _buy(skin) {

        this.busy = true;
        this._say(`Buying ${skin.name}…`);
        this._render();

        let result = null;

        try {
            result = await this.cuesClient.purchase(skin.id);
        } catch {
            result = { ok: false, reason: "NETWORK" };
        }

        if (result && result.ok) {

            this._say(`${skin.name} is yours.`, "good");

            if (typeof this.onPurchased === "function") {
                this.onPurchased();
            }

            // Put it straight on the table: that is why it was bought.
            try {
                await this.cuesClient.equip(skin.id);
            } catch {
                // the list below shows what the server holds either way
            }

        } else {
            this._say(cueMessage(result && result.reason, result || {}), "bad");
        }

        this.busy = false;

        // Always from the server: owned or not is its answer, also
        // after a timeout, when the purchase may have gone through.
        await this.refresh();

    }

    async _equip(skin) {

        this.busy = true;
        this._say("");
        this._render();

        let result = null;

        try {
            result = await this.cuesClient.equip(skin.id);
        } catch {
            result = { ok: false, reason: "NETWORK" };
        }

        if (result && result.ok) {
            this._say(`Playing with ${skin.name}.`, "good");
        } else {
            this._say(cueMessage(result && result.reason), "bad");
        }

        this.busy = false;

        await this.refresh();

    }

    _picture(skin, hero = false) {

        const box = this._el("div", hero ? "cq" : "cq p3d-cue__picture");

        // The handle up close, where the work is, and the whole cue
        // under it.
        //
        // Painted once per skin and kept (2026-12-08): the shop is
        // redrawn on every tap, and repainting twelve pictures each
        // time froze a mid-range phone for a third of a second.
        let pictures = this._pictures.get(skin.id);

        if (!pictures) {

            pictures = { detail: null, whole: null };

            try {
                pictures.detail = paintCuePreview(this.doc, skin.id,
                    { width: 1100, height: 96, from: 0, to: 0.56 });
                pictures.whole = paintCuePreview(this.doc, skin.id,
                    { width: 1100, height: 30 });
            } catch {
                pictures = { detail: null, whole: null };
            }

            this._pictures.set(skin.id, pictures);

        }

        const { detail, whole } = pictures;

        if (skin.priceUnits !== null && skin.priceUnits >= PREMIUM_FROM_UNITS) {
            box.className += " p3d-cue__picture--tier";
            box.appendChild(this._el("div", "p3d-cue__tier", "PREMIUM"));
        }

        if (detail && whole) {
            detail.className = "p3d-cue__detail";
            whole.className = "p3d-cue__whole";
            box.appendChild(detail);
            box.appendChild(whole);
        } else {
            // no canvas here: a bar in the skin's colours
            const palette = cuePalette(skin.id);
            const swatch = this._el("div", "p3d-cue__swatch");
            swatch.style.background =
                `linear-gradient(90deg, ${palette.sleeve} 0 10%, ${palette.wrap} 10% 33%, ` +
                `${palette.forearm} 33% 52%, ${palette.shaft} 52% 96%, ${palette.tip} 96% 100%)`;
            box.appendChild(swatch);
        }

        return box;

    }


    /** Step426D item18: whole-cue art for the top preview
     * card, copied from the cached picture (the card's own
     * canvas node must stay in its row). */
    _heroArt(skin) {
        this._picture(skin);
        const pictures = this._pictures.get(skin.id);
        const box = this._el("div", "b353-cue-art b353-cue-art--skin");
        box.setAttribute("aria-hidden", "true");
        const whole = pictures && pictures.whole;
        if (whole && typeof whole.getContext === "function" &&
                this.doc && typeof this.doc.createElement === "function") {
            try {
                const copy = this.doc.createElement("canvas");
                copy.width = whole.width || 1100;
                copy.height = whole.height || 30;
                copy.className = "b353-cue-hero-canvas";
                copy.getContext("2d").drawImage(whole, 0, 0);
                box.appendChild(copy);
                return box;
            } catch { /* fall through to swatch */ }
        }
        const palette = cuePalette(skin.id);
        const swatch = this._el("div", "p3d-cue__swatch");
        swatch.style.background =
            `linear-gradient(90deg, ${palette.sleeve} 0 10%, ${palette.wrap} 10% 33%, ` +
            `${palette.forearm} 33% 52%, ${palette.shaft} 52% 96%, ${palette.tip} 96% 100%)`;
        box.appendChild(swatch);
        return box;
    }

    /** Step426D item18: tap a cue -> top PREVIEW card. */
    _previewTop(skin) {
        // Step443D: the re-render detaches the tapped card;
        // if focus was inside the shop, land it on the
        // rebuilt Preview button for the same cue instead
        // of dropping to <body>.
        const hadFocus = Boolean(this.doc &&
            this.doc.activeElement &&
            this.doc.activeElement !== this.doc.body &&
            this.element &&
            typeof this.element.contains === "function" &&
            this.element.contains(this.doc.activeElement));
        this.topPreviewId = skin ? skin.id : null;
        this.heroSkinId = this.topPreviewId;
        this._say("");
        this._render();
        if (hadFocus && skin) {
            const btn = this.previewButtons[skin.id];
            if (btn && typeof btn.focus === "function") {
                btn.focus();
            }
        }
        try {
            const hero = this.element &&
                typeof this.element.querySelector === "function"
                ? this.element.querySelector(".b353-cue-hero")
                : null;
            if (hero && typeof hero.scrollIntoView === "function") {
                hero.scrollIntoView({ block: "nearest" });
            }
        } catch { /* preview already rendered */ }
    }

    /** The Doomsday edition stub when the server sends none. */
    _doomStub() {
        return {
            id: "doomsday", name: "Doomsday",
            priceUnits: null, owned: false, earned: null,
            sub: "Obsidian with lava cracks."
        };
    }

    /** Step427B C2: the cue the top hero previews. */
    _heroSkin(doomSkin) {
        if (this.heroSkinId) {
            const picked = this.skins.find(
                (x) => x.id === this.heroSkinId);
            if (picked) return picked;
        }
        return doomSkin || this._doomStub();
    }

    /**
     * Step427B C2: row Preview - update the hero only.
     * Never equips, never buys, whatever the cue's state.
     */
    previewCue(skinId) {
        const skin = this.skins.find((x) => x.id === skinId);
        if (!skin) return;
        this.heroSkinId = skin.id;
        this.topPreviewId = skin.id;
        this._say("");
        this._render();
        const btn = this.previewButtons[skin.id];
        if (btn && typeof btn.focus === "function") {
            btn.focus();
        }
    }

    /**
     * Step427B C1: tapping the hero preview itself.
     * Unowned -> BUY THIS CUE? sheet (BUY\u00b7SOON disabled
     * while money is OFF); owned -> equip; equipped ->
     * state line; earned -> how it is earned. Never dead.
     */
    async _heroTap(heroSkin) {
        if (this.busy) return;
        if (heroSkin.equipped) {
            this._say(`Playing with ${heroSkin.name}.`, "good");
            this._render();
            return;
        }
        if (heroSkin.owned) {
            await this.press(heroSkin.id);
            if (this.heroEl &&
                    typeof this.heroEl.focus === "function") {
                this.heroEl.focus();
            }
            return;
        }
        if (heroSkin.earned) {
            this._say(earnedHow(heroSkin.earned));
            this._render();
            return;
        }
        const inCatalogue = this.skins.some(
            (x) => x.id === heroSkin.id);
        if (!this.purchasesEnabled || !inCatalogue) {
            this.previewSkin = heroSkin;
            this._say("");
            this._render();
            return;
        }
        await this.press(heroSkin.id);
    }

    _render() {

        if (!this.element) {
            return;
        }

        // Step436D: capture the opener BEFORE replaceChildren
        // detaches it (focus would fall to body). The sheet
        // is modal: focus lands on safe CANCEL, Tab is
        // trapped, Escape cancels, focus returns here.
        const sheetWillOpen = Boolean(this.confirming ||
            this.previewSkin);
        // Step443D: generic focus retention. Rebuilding the
        // shop on every tap (preview / USE / HOW / confirm)
        // detached the focused control and dropped focus to
        // <body>, stranding keyboard/SR users at the top.
        // Remember the focused control's aria-label when it
        // lives inside the shop and no modal sheet is taking
        // or returning focus; restore its rebuilt equivalent
        // at the end of _render.
        let focusLabel = null;
        if (!sheetWillOpen && !this._cueSheetWasOpen &&
                this.doc && this.doc.activeElement &&
                this.doc.activeElement !== this.doc.body &&
                typeof this.element.contains === "function" &&
                this.element.contains(
                    this.doc.activeElement)) {
            const a = this.doc.activeElement;
            focusLabel = (typeof a.getAttribute ===
                    "function" &&
                a.getAttribute("aria-label")) || null;
        }
        if (sheetWillOpen && !this._cueSheetWasOpen &&
                this.doc && this.doc.activeElement &&
                this.doc.activeElement !== this.doc.body) {
            const a = this.doc.activeElement;
            this._cueSheetReturnLabel =
                (typeof a.getAttribute === "function" &&
                    a.getAttribute("aria-label")) ||
                (a.textContent || "").trim() || null;
        }

        const el = (t, c, x) => this._el(t, c, x);

        if (typeof this.element.replaceChildren === "function") {
            this.element.replaceChildren();
        } else {
            this.element.children = [];
        }

        this.buttons = {};
        this.previewButtons = {};

        if (this.state === "loading" || this.state === "idle" ||
                this.state === "error") {
            this.element.appendChild(protoSec(this.doc, "CUES"));
            this.element.appendChild(el("p", "t m p3d-cues__note",
                "Looks only. Every cue hits with the same power, aim and spin."));
        }

        if (this.state === "loading" || this.state === "idle") {
            this.element.appendChild(el("div", "emp p3d-empty",
                "Loading cues…"));
            return;
        }

        if (this.state === "error") {

            const box = protoEmpty(this.doc, "cueball",
                "Unable to load the cues.",
                "Check your connection and try again.");

            this.retryButton = el("button", "b s l p3d-btn", "Retry");
            this.retryButton.type = "button";
            this.retryButton.addEventListener("click", () => this.refresh());

            box.appendChild(this.retryButton);
            this.element.appendChild(box);

            return;

        }

        // Step353 batch5 (FinalCuesP/L): Doomsday edition
        // hero + edition/matching rows, design art. The
        // real catalogue has no Doomsday cue today, so the
        // edition buy is BUY SOON with no price; if the
        // server ever sends that cue, its own price pill
        // and two-tap buy take over and it leaves SHOP.
        const cols = el("div", "b353-cue-cols");
        const leftCol = el("div", "b353-cue-col");
        const rightCol = el("div", "b353-cue-col");
        cols.append(leftCol, rightCol);
        if (!this.onSeeAvatar) {
            // Standalone (profile) use keeps its CUES
            // section heading; in Shop the tab strip is
            // the heading (design).
            this.element.appendChild(
                protoSec(this.doc, "CUES"));
        }
        this.element.appendChild(cols);
        const doomSkin = this.skins.find(
            (x) => x.id === "doomsday") || null;
        const cueArt = slotUrl("cue-sprite-sheet-large");
        // Step427B C1/C2: hero previews the picked cue
        // (default Doomsday) and tapping it is the same
        // preview door as the edition row / action pill.
        const heroSkin = this._heroSkin(doomSkin);
        const heroState = heroSkin.equipped ? "in-use"
            : heroSkin.owned ? "owned"
            : heroSkin.earned ? "earned" : "shop";
        const hero = el("div", "cut b353-cue-hero");
        hero.setAttribute("role", "button");
        hero.setAttribute("tabindex", "0");
        hero.tabIndex = 0;
        hero.setAttribute("aria-label",
            `Preview ${heroSkin.name}`);
        hero.setAttribute("data-hero-skin", heroSkin.id);
        hero.setAttribute("data-hero-state", heroState);
        hero.addEventListener("click",
            () => this._heroTap(heroSkin));
        hero.addEventListener("keydown", (event) => {
            if (event && (event.key === "Enter" ||
                    event.key === " " ||
                    event.key === "Spacebar")) {
                if (typeof event.preventDefault ===
                        "function") {
                    event.preventDefault();
                }
                this._heroTap(heroSkin);
            }
        });
        this.heroEl = hero;
        const heroTop = el("div", "b353-cue-hero-top");
        const heroHead = el("div", "b353-cue-edition-text");
        const heroSub = heroSkin.id === "doomsday"
            ? "Obsidian with lava cracks, carbon shaft"
            : heroSkin.equipped
                ? "In use on your table"
                : heroSkin.owned
                    ? "Owned - tap the preview to use it"
                    : heroSkin.earned
                        ? earnedLabel(heroSkin.earned)
                        : heroSkin.sub ||
                            "Looks only, like every cue";
        heroHead.append(
            el("span", "b353-cue-preview", "PREVIEW"),
            el("span", "b353-cue-hero-name", heroSkin.name),
            el("span", "b353-cue-hero-sub", heroSub));
        heroTop.appendChild(heroHead);
        heroTop.appendChild(el("span", "b353-cue-soon-pill",
            heroSkin.equipped ? "IN USE"
                : heroSkin.owned ? "YOURS"
                : heroSkin.earned ? "LOCKED"
                : heroSkin.priceUnits !== null &&
                    heroSkin.priceUnits !== undefined
                    ? (this.purchasesEnabled
                        ? formatUsdt(heroSkin.priceUnits)
                        : `${formatUsdt(heroSkin.priceUnits)} \u00b7 SOON`)
                    : "SOON"));
        hero.appendChild(heroTop);
        if (heroSkin.id !== "doomsday") {
            hero.appendChild(this._heroArt(heroSkin));
        } else if (cueArt) {
            const art = el("div", "b353-cue-art");
            art.style.backgroundImage =
                "url(\"" + cueArt + "\")";
            art.setAttribute("aria-hidden", "true");
            hero.appendChild(art);
        } else {
            const artWrap = el("div", "b353-cue-artwrap");
            artWrap.setAttribute("aria-hidden", "true");
            artWrap.appendChild(this._picture(heroSkin, true));
            hero.appendChild(artWrap);
        }
        hero.appendChild(el("span", "b353-cue-looks",
            "Looks only. Every cue hits with the same " +
            "power, aim and spin."));
        leftCol.appendChild(hero);
        leftCol.appendChild(protoSec(this.doc,
            "DOOMSDAY EDITION"));
        const edition = el("div", "cut b353-cue-edition");
        if (cueArt) {
            const eArt = el("div", "b353-cue-edition-art");
            eArt.style.backgroundImage =
                "url(\"" + cueArt + "\")";
            eArt.setAttribute("aria-hidden", "true");
            edition.appendChild(eArt);
        }
        const editionText = el("div",
            "b353-cue-edition-text");
        editionText.append(
            el("span", "b353-cue-edition-name", "Doomsday"),
            el("span", "b353-cue-edition-sub",
                "Lava-crack obsidian"));
        edition.appendChild(editionText);
        if (this.purchasesEnabled && doomSkin &&
                !doomSkin.owned &&
                doomSkin.priceUnits !== null) {
            const confirming = this.confirming === doomSkin.id;
            const buy = el("button",
                "b s p3d-btn p3d-cue__action" +
                (confirming
                    ? " p3d-cue__action--confirm" : ""),
                confirming ? "CONFIRM"
                    : formatUsdt(doomSkin.priceUnits));
            buy.type = "button";
            buy.disabled = this.busy;
            buy.setAttribute("aria-label", confirming
                ? `Confirm buying ${doomSkin.name} for ${formatUsdt(doomSkin.priceUnits)}`
                : `Buy ${doomSkin.name} for ${formatUsdt(doomSkin.priceUnits)}`);
            buy.addEventListener("click",
                () => this.press(doomSkin.id));
            this.buttons[doomSkin.id] = buy;
            edition.appendChild(buy);
        } else {
            const soon = el("button",
                "b s p3d-btn p3d-cue__action " +
                "p3d-cue__action--confirm " +
                "p3d-cue__action--soon",
                doomSkin && doomSkin.owned
                    ? "YOURS"
                    : doomSkin && doomSkin.priceUnits !== null
                        ? `${formatUsdt(doomSkin.priceUnits, { fixed2: true })} · SOON`
                        : "BUY · SOON");
            soon.type = "button";
            if (doomSkin && doomSkin.owned) {
                soon.disabled = true;
                soon.setAttribute("aria-disabled", "true");
            } else {
                // Step421D1: tap opens the BUY THIS CUE?
                // preview; confirm inside is disabled SOON
                // and no Doomsday price is invented.
                soon.setAttribute("aria-label",
                    "Preview buying Doomsday - buying soon");
                soon.addEventListener("click", () => {
                    this.heroSkinId = "doomsday";
                    this.previewSkin =
                        doomSkin || this._doomStub();
                    this._say("");
                    this._render();
                });
            }
            this.doomBuyButton = soon;
            edition.appendChild(soon);
        }
        edition.addEventListener?.("click", (event) => {
            if (event && event.target &&
                    event.target !== edition &&
                    typeof event.target.closest === "function" &&
                    event.target.closest("button")) return;
            this.topPreviewId = "doomsday";
            this.heroSkinId = "doomsday";
            if (!this.purchasesEnabled &&
                    !(doomSkin && doomSkin.owned)) {
                this.previewSkin =
                    doomSkin || this._doomStub();
            }
            this._say("");
            this._render();
        });
        leftCol.appendChild(edition);
        if (typeof this.onSeeAvatar === "function") {
            const matching = el("div",
                "cut b353-cue-matching");
            const avArt = slotUrl("avatar-doomsday-8ball");
            if (avArt) {
                const img = el("img",
                    "b353-cue-matching-art");
                img.setAttribute("src", avArt);
                img.setAttribute("alt", "");
                matching.appendChild(img);
            }
            const matchText = el("div",
                "b353-cue-edition-text");
            matchText.append(
                el("span", "b353-cue-edition-name",
                    "Matching avatar"),
                el("span", "b353-cue-edition-sub",
                    "Doomsday 8-ball · SOON"));
            matching.appendChild(matchText);
            const see = el("button", "b353-cue-see",
                "See it \u203a");
            see.type = "button";
            see.addEventListener("click",
                () => this.onSeeAvatar());
            this.seeAvatarButton = see;
            matching.appendChild(see);
            leftCol.appendChild(matching);
        }

        const groups = [
            ["YOURS", this.skins.filter((x) => x.owned)],
            ["SHOP", this.skins.filter((x) => !x.owned && !x.earned && x.id !== "doomsday")],
            ["EARNED, NEVER SOLD",
                this.skins.filter((x) => !x.owned && x.earned)]
        ];
        for (const [groupLabel, groupSkins] of groups) {
        if (!groupSkins.length) continue;
        rightCol.appendChild(protoSec(this.doc, groupLabel));
        const grid = el("div", "gd2 p3d-cues__grid");
        setVar(grid, "--m", "19em");

        for (const skin of groupSkins) {

            const premium = skin.priceUnits !== null &&
                skin.priceUnits >= PREMIUM_FROM_UNITS;
            const previewing = heroSkin.id === skin.id &&
                this.heroSkinId === skin.id;
            const card = el("div", "cut pad c p3d-cue" +
                (skin.equipped ? " on p3d-cue--equipped" : "") +
                (previewing ? " p3d-cue--previewing" : "") +
                (premium ? " gd p3d-cue--premium" : ""));
            setVar(card, "--g", ".7em");
            card.style.width = "100%";

            // Step427B C2: picture+name = Preview button
            // feeding the hero (owned included - previewing
            // never equips; the pill keeps USE/BUY/HOW).
            const previewBtn = el("button",
                "p3d-cue__preview-btn");
            previewBtn.type = "button";
            previewBtn.setAttribute("aria-label",
                `Preview ${skin.name}`);
            previewBtn.setAttribute("aria-pressed",
                previewing ? "true" : "false");
            previewBtn.setAttribute("data-preview-skin",
                skin.id);
            previewBtn.addEventListener("click",
                () => this.previewCue(skin.id));
            this.previewButtons[skin.id] = previewBtn;
            previewBtn.appendChild(this._picture(skin));
            card.appendChild(previewBtn);

            // Step353 batch5: design row = art | name+sub
            // | price pill (62.5x44). The pill IS the buy
            // button (server price, two-tap confirm); no
            // separate price+BUY pair, no PREMIUM tag.
            const mid = el("span", "p3d-cue__mid");
            const name = el("span", "h p3d-cue__name", skin.name);
            setVar(name, "--z", "1.6em");
            mid.appendChild(name);
            const subText = skin.earned && !skin.owned
                ? earnedLabel(skin.earned)
                : skin.owned && skin.id === "classic" &&
                    !skin.earned
                    ? "Everyone has this one"
                    : skin.owned ? "Owned" : "";
            if (subText) {
                mid.appendChild(el("span",
                    "p3d-cue__sub", subText));
            }
            previewBtn.appendChild(mid);

            const row = el("span", "r sb p3d-cue__row");

            if (skin.equipped) {
                row.appendChild(el("span",
                    "tg l p3d-cue__inuse", "IN USE"));
            } else {

                const confirming = this.confirming === skin.id;
                const soonBuy = !skin.owned && !skin.earned &&
                    !this.purchasesEnabled;
                const label = skin.owned
                    ? "USE"
                    : (skin.earned ? "HOW"
                        : soonBuy
                            ? (skin.priceUnits === null
                                ? "BUY \u00b7 SOON"
                                : `${formatUsdt(skin.priceUnits)} \u00b7 SOON`)
                        : (confirming ? "CONFIRM"
                            : (skin.priceUnits === null
                                ? "—"
                                : formatUsdt(skin.priceUnits))));

                const button = el("button",
                    "b s p3d-btn p3d-cue__action" +
                    (skin.owned
                        ? " q p3d-btn--secondary " +
                            "p3d-cue__action--use"
                        // Step430D: price·SOON pill is a price,
                        // straight - not primary-CTA italic (.l).
                        : soonBuy ? "" : " l") +
                    (confirming || soonBuy
                        ? " p3d-cue__action--confirm" : "") +
                    (soonBuy
                        ? " p3d-cue__action--soon" : ""),
                    label);

                button.type = "button";
                // Step421D1+422: BUY\u00b7SOON preview door
                // to the sheet; sheet confirm disabled SOON.
                button.disabled = this.busy;
                if (soonBuy) {
                    button.setAttribute("data-soon-preview", "true");
                }
                button.setAttribute("aria-label",
                    soonBuy
                        ? `Preview buying ${skin.name} - buying soon`
                        : skin.owned
                        ? `Use ${skin.name}`
                        : skin.earned
                        ? `How to earn ${skin.name}`
                        : (confirming
                            ? `Confirm buying ${skin.name} for ${formatUsdt(skin.priceUnits)}`
                            : `Buy ${skin.name} for ${formatUsdt(skin.priceUnits)}`));
                button.addEventListener("click", () => this.press(skin.id));

                this.buttons[skin.id] = button;

                row.appendChild(button);

            }

            card.appendChild(row);
            // Step426D item18: tapping any cue (yours, shop
            // or earned) previews it in the top card; the
            // row button keeps its own job (USE / BUY-SOON
            // sheet / HOW).
            card.className += " p3d-cue--preview" +
                (this.topPreviewId === skin.id
                    ? " p3d-cue--previewing" : "");
            // Step443D: no role/tabindex on the card itself.
            // It already contains two real buttons (Preview
            // and USE/BUY/HOW); making the card a third,
            // nested role=button gave keyboard users two
            // stops for the same preview and invalid nested
            // interactives. Card tap still previews (click
            // handler below); keyboard uses Preview button.
            card.setAttribute("aria-label",
                `Preview ${skin.name} in the top card`);
            card.addEventListener("click", (event) => {
                if (event && event.target &&
                        typeof event.target.closest ===
                            "function" &&
                        event.target.closest("button")) {
                    return;
                }
                this._previewTop(skin);
            });
            card.addEventListener("keydown", (event) => {
                if (event && (event.key === "Enter" ||
                        event.key === " ")) {
                    if (typeof event.preventDefault === "function") {
                        event.preventDefault();
                    }
                    this._previewTop(skin);
                }
            });
            grid.appendChild(card);

        }

        rightCol.appendChild(grid);
        }

        this.messageEl = el("div",
            "t sm p3d-cues__message" +
            (this.messageKind ? ` p3d-cues__message--${this.messageKind}` : ""),
            this.message);
        this.messageEl.setAttribute("role", "status");

        rightCol.appendChild(this.messageEl);

        // Step355C FinalCueBuy sheet: shown while a confirm
        // is armed. BUY here is the same second tap as the
        // CONFIRM pill (press() buys once); CANCEL lapses.
        const confirmingSkin = this.confirming
            ? this.skins.find((s) => s.id === this.confirming)
            : null;
        const sheetSkin = confirmingSkin || this.previewSkin;
        const previewOnly = !confirmingSkin &&
            Boolean(this.previewSkin);
        this.cueBuySheet = null;
        this.cueBuyButton = null;
        this.cueBuyCancel = null;
        if (sheetSkin &&
                (sheetSkin.priceUnits !== null || previewOnly)) {
            const confirmingSkin = sheetSkin;
            const scrim = el("div", "b355c-cuebuy-scrim");
            const sheet = el("div", "b355c-cuebuy");
            sheet.setAttribute("role", "dialog");
            sheet.setAttribute("aria-modal", "true");
            sheet.setAttribute("aria-label",
                `Buy ${confirmingSkin.name}?`);
            const sheetMain = el("div",
                "b355c-cuebuy-main");
            const sheetSide = el("div",
                "b355c-cuebuy-side");
            sheet.append(sheetMain, sheetSide);
            sheetMain.append(
                el("div", "b355c-cuebuy-title",
                    "BUY THIS CUE?"),
                el("div", "b355c-cuebuy-sub",
                    confirmingSkin.sub ||
                    `${confirmingSkin.name} · looks only.`));
            const rows = el("div", "b355c-cuebuy-rows");
            const kv = (label, value, gold = false) => {
                const row = el("div", "b355c-cuebuy-row");
                row.append(el("span", null, label),
                    el("b", gold ? "gold" : null, value));
                rows.appendChild(row);
            };
            if (confirmingSkin.priceUnits !== null) {
                kv(`${confirmingSkin.name} cue`,
                    formatUsdt(confirmingSkin.priceUnits,
                        { fixed2: true }));
            } else {
                kv(`${confirmingSkin.name} cue`,
                    "Price not set yet");
            }
            // Step506 defect7: insufficient balance is its
            // own state - shortfall shown, BUY disabled,
            // never an "After buying 0.00" clamp.
            const { shortfallUnits, afterUnits } =
                purchaseDisplayUnits(
                    confirmingSkin.priceUnits || 0,
                    this.balanceUnits);
            if (Number.isSafeInteger(this.balanceUnits)) {
                kv("Your balance now",
                    formatUsdt(this.balanceUnits,
                        { fixed2: true }));
                if (shortfallUnits > 0) {
                    kv("Still needed",
                        formatUsdt(shortfallUnits,
                            { fixed2: true }), true);
                } else {
                    kv("After buying",
                        confirmingSkin.priceUnits !== null
                            ? formatUsdt(afterUnits,
                                { fixed2: true })
                            : "Shown when buying opens", true);
                }
            }
            sheetMain.appendChild(rows);
            for (const note of [
                "Looks only. Every cue hits with the same " +
                    "power, aim and spin.",
                previewOnly
                    ? "Cue buying is not open yet - nothing " +
                        "can be charged. This is a preview."
                    : shortfallUnits > 0
                        ? cueMessage("INSUFFICIENT_BALANCE",
                            { shortfallUnits })
                        : "It's yours once the server confirms " +
                            "the purchase, and it stays yours."]) {
                const line = el("div", "b355c-cuebuy-note");
                line.append(el("i", null, "✓"),
                    el("span", null, note));
                sheetSide.appendChild(line);
            }
            const buy = el("button", "b355c-cuebuy-buy",
                previewOnly ? "BUY · SOON"
                    : shortfallUnits > 0
                        ? "NOT ENOUGH BALANCE"
                        : `BUY · ${formatUsdt(
                            confirmingSkin.priceUnits,
                            { fixed2: true })}`);
            buy.type = "button";
            buy.disabled = this.busy || previewOnly ||
                !this.purchasesEnabled || shortfallUnits > 0;
            if (shortfallUnits > 0) {
                buy.setAttribute("data-insufficient", "true");
            }
            if (previewOnly || !this.purchasesEnabled ||
                    shortfallUnits > 0) {
                buy.setAttribute("aria-disabled", "true");
                buy.setAttribute("data-surface",
                    "cue-buy-soon");
            }
            buy.setAttribute("aria-label", previewOnly
                ? `Buy ${confirmingSkin.name} soon. ` +
                    "Cue buying is not open yet."
                : shortfallUnits > 0
                    ? cueMessage("INSUFFICIENT_BALANCE",
                        { shortfallUnits })
                    : `Confirm buying ${confirmingSkin.name} for ` +
                        formatUsdt(confirmingSkin.priceUnits));
            buy.addEventListener("click", () => {
                if (!previewOnly && this.purchasesEnabled) {
                    this.press(confirmingSkin.id);
                }
            });
            const cancel = el("button",
                "b355c-cuebuy-cancel", "CANCEL");
            cancel.type = "button";
            cancel.addEventListener("click", () => {
                this._clearConfirm();
                this.previewSkin = null;
                this._say("");
                this._render();
            });
            sheetSide.append(buy, cancel);
            scrim.appendChild(sheet);
            scrim.addEventListener("click", (event) => {
                if (event && event.target === scrim) {
                    this._clearConfirm();
                    this.previewSkin = null;
                    this._say("");
                    this._render();
                }
            });
            // Step436D: Escape = CANCEL (never BUY); Tab
            // cycles inside the modal sheet only.
            scrim.addEventListener("keydown", (event) => {
                if (!event) return;
                if (event.key === "Escape" ||
                        event.key === "Esc") {
                    if (typeof event.preventDefault ===
                            "function") {
                        event.preventDefault();
                    }
                    if (typeof event.stopPropagation ===
                            "function") {
                        event.stopPropagation();
                    }
                    this._clearConfirm();
                    this.previewSkin = null;
                    this._say("");
                    this._render();
                    return;
                }
                if (event.key !== "Tab") return;
                const items = [buy, cancel]
                    .filter((n) => n && !n.disabled);
                if (!items.length) return;
                const idx = items.indexOf(
                    this.doc && this.doc.activeElement);
                const next = event.shiftKey
                    ? items[(idx <= 0 ? items.length : idx) - 1]
                    : items[(idx + 1) % items.length];
                if (typeof event.preventDefault ===
                        "function") {
                    event.preventDefault();
                }
                if (next && typeof next.focus ===
                        "function") {
                    next.focus();
                }
            });
            this.cueBuySheet = sheet;
            this.cueBuyButton = buy;
            this.cueBuyCancel = cancel;
            this.element.appendChild(scrim);
            if (!this._cueSheetWasOpen) {
                this._cueSheetWasOpen = true;
                // Safe button first: CANCEL, never BUY.
                if (typeof cancel.focus === "function") {
                    cancel.focus();
                }
            }
        } else if (this._cueSheetWasOpen) {
            // Step436D: sheet just closed - return focus
            // to the opener's rebuilt equivalent (same
            // aria-label), else the preview hero.
            this._cueSheetWasOpen = false;
            const label = this._cueSheetReturnLabel;
            this._cueSheetReturnLabel = null;
            let target = null;
            if (label && typeof this.element
                    .querySelectorAll === "function") {
                target = [...this.element
                    .querySelectorAll("button")]
                    .find((b) => !b.disabled &&
                        ((typeof b.getAttribute ===
                            "function" &&
                            b.getAttribute("aria-label")) ===
                            label ||
                        (b.textContent || "").trim() ===
                            label)) || null;
            }
            if (!target) target = this.heroEl;
            if (target && typeof target.focus ===
                    "function") {
                target.focus();
            }
        }

        // Step443D: restore focus captured above. The
        // control may have changed state (USE -> IN USE tag,
        // Buy -> Confirm): fall back to the same cue's
        // Preview button / Confirm pill so focus never
        // silently falls to <body> after a tap.
        if (focusLabel && this.doc &&
                (!this.doc.activeElement ||
                    this.doc.activeElement === this.doc.body) &&
                typeof this.element.querySelectorAll ===
                    "function") {
            const candidates = [...this.element
                .querySelectorAll("button")].filter(
                    (b) => !b.disabled);
            const labelOf = (b) => (typeof b.getAttribute ===
                "function" &&
                b.getAttribute("aria-label")) || "";
            let target = candidates.find(
                (b) => labelOf(b) === focusLabel) || null;
            if (!target) {
                const m = focusLabel.match(
                    /^(?:Use|How to earn|Buy|Confirm buying) (.+?)(?: for .*)?$/);
                const name = m ? m[1] : null;
                if (name) {
                    target = candidates.find((b) =>
                        labelOf(b) ===
                            `Confirm buying ${name}` ||
                        labelOf(b).startsWith(
                            `Confirm buying ${name} `) ||
                        labelOf(b) === `Preview ${name}`) ||
                        null;
                }
            }
            if (target && typeof target.focus ===
                    "function") {
                target.focus();
            }
        }

    }


}
