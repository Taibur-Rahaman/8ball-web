// ============================================================
// SETTINGS VIEW (client changes 14 Dec §2 + §9,
// 2026-12-15, Wave 3)
// ============================================================
//
// The Settings screen the orientation choice needed, made a
// real place rather than a one-row page:
//
//   Orientation   Portrait | Landscape - the presentation the
//                 table is rendered in, forced whatever way
//                 the device is held. Applies in the lobby
//                 and the match, live between shots.
//   Sound         the table sounds (moved in from the table
//                 screen toggle; that button stays as the
//                 in-match shortcut and both read the same
//                 engine state).
//   Haptics       the vibration buzzes (previously a stored
//                 choice with no switch anywhere).
//   Quality       Auto | High | Low - render quality on
//                 THIS device (Wave 9 adaptive ladder).
//                 Auto steps picture quality down/up with
//                 the frame rate; High/Low pin it. Device-
//                 local by design: it never rides the
//                 account copy to a weaker phone.
//   Allow friends to watch
//                 the §9 spectate opt-out, default ON. Off
//                 means friends cannot watch your live
//                 matches; public high-stake listing is a
//                 separate rule and is not changed by this.
//
//   Safety and fair play (Wave 27 Group C, prototype settings):
//                 Fair play / Limits and time check / Muted and
//                 blocked rows, reported through onNavigateTrust
//                 and rendered only when wired - never dead rows.
//   Help and app  (Step 213): Help / Add to Home Screen rows,
//                 same onNavigateTrust door ("help" /
//                 "add-to-home"), same never-dead rule.
//
// The view is display and intent only: it renders the
// effective preferences it is handed and reports each change
// as a one-field patch through onChange. Persistence
// (localStorage + account sync), applying the presentation,
// and the sound/haptics engines are main3d wiring - the same
// separation every other view keeps.

import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";

const STYLE_ID = "pool3d-settings-style";

const CSS = `
/* Step 293 (2026-12-22): dead settings back removed (quality kept: segment key); provably selector-only in production, no dynamic construction. */
.p3d-settings__note {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.7;
    margin: -4px 0 14px;
}
.p3d-settings__row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 14px;
    padding: 12px 2px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07);
}
.p3d-settings__words { min-width: 0; }
.p3d-settings__label {
    font-size: clamp(13px, 1.05vw, 15px);
    font-weight: 700;
}
.p3d-settings__hint {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.7;
    margin-top: 2px;
}
.p3d-settings__segment {
    display: flex;
    flex: none;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 999px;
    overflow: hidden;
}
.p3d-settings__segment button {
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: clamp(12px, 1vw, 14px);
    font-weight: 700;
    padding: 9px 16px;
    min-height: 44px;
    cursor: pointer;
    opacity: 0.65;
}
.p3d-settings__segment button[aria-checked="true"] {
    background: rgba(198, 255, 90, 0.18);
    color: #C6FF5A;
    opacity: 1;
}
.p3d-settings__switch {
    flex: none;
    width: 56px;
    height: 32px;
    min-height: 44px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.2);
    background: rgba(255, 255, 255, 0.08);
    position: relative;
    cursor: pointer;
    padding: 0;
}
.p3d-settings__switch::after {
    content: "";
    position: absolute;
    top: 50%;
    left: 4px;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: rgba(237, 239, 232, 0.75);
    transform: translateY(-50%);
    transition: left 140ms ease, background 140ms ease;
}
.p3d-settings__switch[aria-checked="true"] {
    background: rgba(198, 255, 90, 0.25);
    border-color: rgba(198, 255, 90, 0.55);
}
.p3d-settings__switch[aria-checked="true"]::after {
    left: 26px;
    background: #C6FF5A;
}
.p3d-settings__quality button { padding: 9px 12px; }
.p3d-settings__status {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.8;
    margin-top: 12px;
    min-height: 1.2em;
}

/* Wave 26 B17: prototype page chrome (layer pg) over the real
   preference controls. Only preferences that exist render. */
.px.p3d-settings { display:flex; flex-direction:column; height:100%; min-height:0; overflow:hidden; }
.px:not(.P) .pst { display:none; }
.px .p3d-settings__row { padding:.75em 0; border-bottom:1px solid var(--ln); gap:1em; }
.px .p3d-settings__label { font:700 1.4em/1.15 var(--fb); }
.px .p3d-settings__hint { font:600 max(11px,1.15em)/1.35 var(--fb); color:var(--mu); opacity:1; }
.px .p3d-settings__note { font:600 1.3em/1.35 var(--fb); color:var(--mu); opacity:1; margin:0; }
.px .p3d-settings__status { font:600 max(11px,1.2em)/1.4 var(--fb); color:var(--mu); opacity:1; }
.px .p3d-settings__segment { border:0; border-radius:0; overflow:visible; gap:.5em; }
.px .p3d-settings__segment button { --c:.5em; --k:var(--ln); --f:linear-gradient(180deg,#161f16,#070a07); position:relative; isolation:isolate; clip-path:polygon(var(--c) 0,100% 0,100% calc(100% - var(--c)),calc(100% - var(--c)) 100%,0 100%,0 var(--c)); background:var(--k); min-height:3.6em; padding:0 1.2em; font:800 1.45em/1 var(--fc); letter-spacing:.05em; text-transform:uppercase; color:var(--mu); opacity:1; }
.px .p3d-settings__segment button::before { content:""; position:absolute; inset:1px; z-index:-1; clip-path:inherit; background:var(--f); }
.px .p3d-settings__segment button[aria-checked="true"] { --k:var(--li); --f:linear-gradient(180deg,#263a18,#10160c); color:var(--li); background:var(--k); }
.px .p3d-settings__switch { width:max(48px,4.8em); height:max(41px,2.6em); min-height:max(41px,2.6em); border-radius:1.3em; background:#1a2017; border:1px solid var(--ln); }
.px .p3d-settings__switch::after { left:.3em; top:50%; width:1.8em; height:1.8em; transform:translateY(-50%); background:var(--mu); }
.px .p3d-settings__switch[aria-checked="true"] { background:var(--l4); border-color:var(--li); }
.px .p3d-settings__switch[aria-checked="true"]::after { left:2.5em; background:var(--li); }

/* Step 213 portrait scrolling: the page wrapper card had an
   auto height, so on a tall portrait screen the card grew
   past the viewport, the grid centred it, and the .pbd body
   never scrolled - the last rows were unreachable. The card
   is now exactly the page height and the body is the one
   scroller; every row stays reachable by scrolling. */
.p3d-settings-page .p3d-over__card {
    /* Step 353 batch 1 wide shell. */
    width: min(1400px, 100vw);
    height: 100%;
    max-height: 100%;
    padding: 0;
    overflow: hidden;
    display: flex;
}
.px.p3d-settings { flex: 1 1 auto; width: 100%; }
.px.p3d-settings .pbd {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
}
.px .p3d-settings__trust { min-height: 44px; }
.px .p3d-settings__label { white-space: normal; }

/* Step328 BatchE: design toggle/segment lime #c6ff5a (was
   dark #4f7d18 track), rounded green cards, capped
   two-column body at landscape/wide. No new controls:
   Big ball numbers / Shot celebrations / Clock tick have
   no backing preference (reported, not faked). */
.px .p3d-settings__switch { width:52px; height:32px;
  min-height:44px; border-radius:16px; background:#2a352a;
  border:1px solid #283528; }
.px .p3d-settings__switch::after { left:4px; width:22px;
  height:22px; background:#a9b2a2; }
.px .p3d-settings__switch[aria-checked="true"] {
  background:#c6ff5a; border-color:#c6ff5a; }
.px .p3d-settings__switch[aria-checked="true"]::after {
  left:24px; background:#070a07; }
.px .p3d-settings__segment button { clip-path:none;
  border-radius:12px; min-height:44px; padding:0 14px;
  background:#0d120d; border:1px solid #283528; }
.px .p3d-settings__segment button::before { display:none; }
.px .p3d-settings__segment button[aria-checked="true"] {
  background:#c6ff5a; border-color:#c6ff5a; color:#070a07; }
.px.p3d-settings .cut { border-radius:16px;
  background:linear-gradient(180deg,#161f16,#0d120d); }
.px.p3d-settings .pbd { width:100%; max-width:none;
  margin:0 auto; }
.px .p3d-settings__trust { border-radius:14px; min-height:52px; }
@media (min-width:700px) {
  .px.p3d-settings .pbd { display:grid; align-items:start;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    column-gap:18px; row-gap:12px; }
  .px.p3d-settings .pbd > .p3d-settings__note,
  .px.p3d-settings .pbd > .gd2,
  .px.p3d-settings .pbd > .p3d-settings__status {
    grid-column:1 / -1; }
  .px.p3d-settings .pbd > .gd2 {
    grid-template-columns:minmax(0,1fr) minmax(0,1fr); }
}

/* Step341 Settings: r16 grouped cards, 56px rows, entrance. */
@keyframes p3d341-set-in { from { opacity:0; transform:translateY(8px); } }
.p3d-settings__row { min-height:56px; animation:p3d341-set-in .22s ease both; }
.p3d-settings__segment { border-radius:14px; }
.p3d-settings__segment button[aria-checked="true"] { background:#c6ff5a; color:#0b0f05; opacity:1; }
@media (prefers-reduced-motion: reduce) { .p3d-settings__row { animation:none !important; } }

/* Step353 batch6 (FinalSettingsP/L): design order, white
   knob, single-track segments, dock clearance so the
   floating tab bar never covers the last hint. */
.px.p3d-settings .p3d-settings__head{display:flex;flex-direction:column;
 gap:8px;padding:12px 16px 6px}
.p3d-settings__top{display:flex;align-items:center;gap:10px;
 min-height:46px}
.p3d-settings__brand{font:800 24px/1 "Barlow Condensed",sans-serif;
 font-style:italic;color:#eef1e8}
.p3d-settings__brand-x{color:#c6ff5a}
.p3d-settings__bell{width:46px;height:46px;border-radius:14px;
 border:1px solid #283528;background:#0d120d;color:#eef1e8;
 display:grid;place-items:center;
 cursor:pointer;flex:none}
/* Step421: title can never slide under the back button —
   fixed-size button, 16px gap, title shrinks in its own
   flex slot (portrait flag from second verification). */
.p3d-settings__titlerow{display:flex;align-items:center;gap:16px}
.px.p3d-settings .p3d-settings__titlerow .p3d-settings__backbtn{flex:0 0 auto;position:relative}
.px.p3d-settings .p3d-settings__titlerow .p3d-settings__title{flex:1 1 auto;min-width:0}
.px.p3d-settings .p3d-settings__backbtn{width:46px;height:46px;
 min-height:46px;flex:none}
.px.p3d-settings .p3d-settings__title{font:800 30px/1.1
 "Barlow Condensed",sans-serif;font-style:italic;margin:0;
 text-transform:uppercase}
.p3d-settings__new{font:800 11px "Barlow Condensed",sans-serif;
 letter-spacing:.1em;color:#0b0f05;background:#c6ff5a;
 border-radius:999px;padding:2px 8px;margin-left:8px;
 vertical-align:2px}
.p3d-settings__wallet-plus{display:grid;place-items:center;
 width:30px;height:30px;border-radius:50%;flex:none;
 border:1.5px solid #8a7428;color:#f7d250;font-size:18px;
 line-height:1}
.p3d-settings__bell{position:relative}
.p3d-settings__bell-dot{position:absolute;top:7px;right:8px;
 width:9px;height:9px;border-radius:50%;background:#f7d250}
.px.p3d-settings .pbd{display:flex;flex-direction:column;gap:14px;
 padding:10px 16px 118px;scroll-padding-bottom:118px;
 width:min(560px,100%);margin:0 auto;box-sizing:border-box}
.p3d-settings__seclabel{margin:0 0 8px}
.px.p3d-settings .p3d-settings__seclabel .h{font:800 11px/1
 "Barlow Condensed",sans-serif;letter-spacing:.14em;
 text-transform:uppercase;color:#a9b2a2}
.px.p3d-settings .cut{padding:4px 14px;border-radius:16px}
.px.p3d-settings .p3d-settings__row{padding:12px 0;min-height:0;
 gap:12px}
.px.p3d-settings .p3d-settings__row:last-child{border-bottom:0}
.px .p3d-settings__label{font:700 14.5px/1.25 "Barlow",sans-serif}
/* Step430E cycle4 (FinalSettingsP/L): row labels and
   segment choices are sentence case on the board
   (Vibration, Auto/Full); the Step428 __label caps rule
   and segment uppercase made them shout. Section
   labels stay small caps but straight, not italic. */
#app .px.p3d-settings .p3d-settings__label{
 text-transform:none;letter-spacing:normal}
#app .px.p3d-settings .p3d-settings__segment button{
 text-transform:none;letter-spacing:.01em}
#app .px.p3d-settings .p3d-settings__seclabel .h{
 font-style:normal!important}
.px .p3d-settings__hint{font:400 11.5px/1.35 "Barlow",sans-serif;
 color:#a9b2a2;margin-top:2px}
.p3d-settings__labelrow{display:flex;align-items:center;gap:8px}
.px .p3d-settings__switch{width:52px;height:32px;min-height:44px;
 background:#2a352a;border:1px solid #283528;flex:none}
.px .p3d-settings__switch::after{left:5px;width:22px;height:22px;
 background:#ffffff}
.px .p3d-settings__switch[aria-checked="true"]{background:#c6ff5a;
 border-color:#c6ff5a}
.px .p3d-settings__switch[aria-checked="true"]::after{left:23px;
 background:#ffffff}
.px .p3d-settings__switch[disabled]{opacity:.55;cursor:not-allowed}
/* Step444E: 32px-tall switch, 44px+ hit area, same look */
.px .p3d-settings__switch::before{content:"";position:absolute;inset:-8px 0}
.p3d-settings__row--stack{flex-direction:column;align-items:stretch}
.px .p3d-settings__segment{display:flex;gap:4px;background:#0a0e0a;
 border:1px solid #283528;border-radius:14px;padding:4px}
.px .p3d-settings__segment button{flex:1;min-height:38px;
 padding:0 10px;border:0;border-radius:10px;background:transparent;
 font:700 12.5px "Barlow",sans-serif;text-transform:none;
 letter-spacing:0;color:#d8dcd2}
.px .p3d-settings__segment button[aria-checked="true"],
.px .p3d-settings__segment button.on{
 background:#c6ff5a;color:#070a07}
.p3d-settings__value{color:#a9b2a2;font-size:13px;flex:none;
 white-space:nowrap}
.px .p3d-settings__alerts-note{font-size:12.5px;color:#a9b2a2;
 line-height:1.4}
.px .p3d-settings__segment button[disabled]{opacity:.5;
 cursor:not-allowed}
.px.p3d-settings .p3d-settings__trust{display:flex;align-items:center;
 width:100%;text-align:left;background:transparent;border:0;
 border-bottom:1px solid var(--ln);border-radius:0;min-height:52px;
 padding:10px 0;color:#eef1e8;cursor:pointer}
.px.p3d-settings .p3d-settings__trust:last-child{border-bottom:0}
.p3d-settings__chev{color:#a9b2a2;font-size:20px;flex:none}
.p3d-settings__alerts-note{padding:10px 0 12px;margin:0}
.px .p3d-settings__note{font-size:12.5px}
@media (min-width:700px){
 .px.p3d-settings .pbd{display:grid;width:min(880px,100%);
  grid-template-columns:436px minmax(0,1fr);gap:14px;
  padding-bottom:92px;scroll-padding-bottom:92px;
  align-items:start}
 .p3d-settings__sec-table{grid-column:1;grid-row:1/span 3}
 .p3d-settings__sec-sound{grid-column:2;grid-row:1}
 .p3d-settings__sec-alerts{grid-column:2;grid-row:2}
 .p3d-settings__sec-play{grid-column:2;grid-row:3}
 .p3d-settings__sec-account{grid-column:2;grid-row:4}
 .p3d-settings__sec-more{grid-column:1;grid-row:4}
 .p3d-settings__sec-device{grid-column:1;grid-row:5}
 .p3d-settings__sec-privacy{grid-column:2;grid-row:5}
 .px.p3d-settings .p3d-settings__note,
 .px.p3d-settings .p3d-settings__status{grid-column:1/-1}
 .px.p3d-settings .p3d-settings__backbtn{width:38px;height:38px;
  min-height:38px}
 .px.p3d-settings .p3d-settings__title{font-size:24px}
 .p3d-settings__top{min-height:38px}
 .p3d-settings__bell{width:38px;height:38px}
}

.px.p3d-settings .p3d-settings__head{align-items:stretch;
 width:min(560px,100%);margin:0 auto;box-sizing:border-box;
 background:transparent;border-bottom:0}
.p3d-settings__top,.p3d-settings__titlerow{width:100%}
.px.p3d-settings .wm{display:flex!important;align-items:center;
 gap:6px;border:1px solid rgba(247,210,80,.55);border-radius:999px;
 padding:8px 14px;background:rgba(247,210,80,.08);cursor:pointer}
.px.p3d-settings .p3d-settings__backbtn{display:grid;
 place-items:center;background:#0d120d;border:1px solid #283528;
 border-radius:14px;clip-path:none;color:#eef1e8;padding:0}
.px.p3d-settings .p3d-settings__backbtn::before{content:"";
 width:11px;height:11px;flex:none;
 border-left:3px solid #eef1e8;border-bottom:3px solid #eef1e8;
 border-radius:1px;transform:rotate(45deg) translate(1px,-1px)}
.px.p3d-settings .p3d-settings__backbtn::after{display:none}
.px.p3d-settings .cut{clip-path:none;
 background:linear-gradient(180deg,#161f16,#0d120d);
 border:1px solid #283528;gap:0}
.px.p3d-settings .cut::before{display:none}
.px.p3d-settings .p3d-settings__words{gap:2px}
.px.p3d-settings .p3d-settings__seclabel::after{display:none}
.px .p3d-settings__switch{min-height:32px;position:relative}
/* Step435E cycle9: switch visual stays design 52x32P /
   52x28L, but the tap target was only that box (row
   text is not a button). Transparent hit pad to 44px
   tall, no layout or visual change. */
.px .p3d-settings__switch::before{content:"";
 position:absolute;left:0;right:0;top:-8px;bottom:-8px}
.p3d-settings__row--stack .p3d-settings__segment{width:100%}
.px .p3d-settings__segment button{clip-path:none}
.px .p3d-settings__segment button::before{display:none}
@media (min-width:700px){
 .px.p3d-settings .p3d-settings__head{width:min(880px,100%)}
}

/* Step382 wide (Sir video 24Dec): phone layout scaled,
   centred 560 column, sections in design order - no
   two-column scatter / empty left / clipped right. */
/* Step425E cycle2 (FinalSettingsL): Table orientation
   sat below the dock at 912x420 (Auto bottom 436);
   design shows it in the left column. Compact the
   landscape head/rows so orientation clears the dock. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-settings .p3d-settings__head{padding:8px 16px 2px;gap:4px}
 .p3d-settings__top{min-height:32px}
 .px.p3d-settings .p3d-settings__backbtn{width:34px;height:34px;min-height:34px}
 .px.p3d-settings .p3d-settings__title{font-size:22px}
 .p3d-settings__bell{width:34px;height:34px}
 .px.p3d-settings .pbd{gap:10px;padding-top:6px}
 .p3d-settings__seclabel{margin:0 0 4px}
 .px.p3d-settings .p3d-settings__row{padding:6px 0}
 .px .p3d-settings__label{font-size:13px}
 .px .p3d-settings__hint{font-size:11px;line-height:1.25;margin-top:1px}
 .px .p3d-settings__switch{height:28px;min-height:28px}
 .px .p3d-settings__segment button{min-height:34px}
 .px.p3d-settings .p3d-settings__trust{min-height:44px;padding:7px 0}
 /* Design L puts the segment beside its label, not
    stacked under it - stacked pushed Auto under dock. */
 .px.p3d-settings .p3d-settings__row--stack{flex-direction:row;align-items:center;gap:10px}
 .px.p3d-settings .p3d-settings__row--stack .p3d-settings__words{flex:1 1 auto;min-width:0}
 .px.p3d-settings .p3d-settings__row--stack .p3d-settings__segment{width:auto;flex:none}
 .px.p3d-settings .p3d-settings__segment button{padding:0 10px}
 /* Step430E cycle4 (FinalSettingsL): orientation
    segment sat half under the dock at 912x420 - hint
    wrapped to two lines and pushed the row down.
    Narrower segment + smaller hint keeps it one line
    and the segment clear of the dock. */
 .px.p3d-settings .p3d-settings__row--stack
  .p3d-settings__segment button{padding:0 8px;
  font-size:12px;min-height:32px}
 .px.p3d-settings .p3d-settings__row--stack
  .p3d-settings__hint{font-size:11px}
 .px.p3d-settings .p3d-settings__row{padding:5px 0}
 /* Step435E cycle9: orientation hint line 2 was cut by
    the scroll fold at 912x420 - reclaim 10px in the
    landscape head/gaps so both lines read. */
 .px.p3d-settings .pbd{gap:8px}
 .px.p3d-settings .p3d-settings__head{padding-top:4px}
 .p3d-settings__seclabel{margin-bottom:2px}
}
@media (min-width:1000px){
 .px.p3d-settings{font-size:11px!important}
 .p3d-settings-page .p3d-over__card{width:min(560px,100vw)}
 .px.p3d-settings .p3d-settings__head,
 .px.p3d-settings .pbd{width:min(560px,100%);
  margin-left:auto;margin-right:auto;box-sizing:border-box}
 .px.p3d-settings .pbd{display:flex;flex-direction:column;
  gap:14px;padding:10px 16px 118px}
 .px.p3d-settings .pbd>*{grid-column:auto;grid-row:auto;
  min-width:0;width:100%}
 .px.p3d-settings .p3d-settings__row{min-width:0}
 .px.p3d-settings .p3d-settings__words{min-width:0}
 .px.p3d-settings .p3d-settings__label{
  white-space:normal;overflow-wrap:anywhere}
 .px.p3d-settings .p3d-settings__segment{min-width:0}
 .px.p3d-settings .p3d-settings__segment button{
  min-width:0;padding:0 6px}
 /* Step396: one left/right edge for head, sections and
    rows in the centred wide column (rows sat left of the
    centred section cards). */
 .px.p3d-settings .pbd>*,
 .px.p3d-settings .p3d-settings__section,
 .px.p3d-settings .p3d-settings__section .cut,
 .px.p3d-settings .p3d-settings__row{
  width:100%;box-sizing:border-box;margin-left:0;
  margin-right:0}
 .px.p3d-settings .p3d-settings__seclabel{
  text-align:left}
 /* Step397: stack rows (orientation/quality) centred
    their words (f1 shrink-to-content in column flex)
    while toggle rows sat left. One left edge for every
    row kind in the wide column. */
 .px.p3d-settings .p3d-settings__row,
 .px.p3d-settings .p3d-settings__row--stack{
  text-align:left;align-items:center}
 .px.p3d-settings .p3d-settings__row--stack{
  align-items:stretch}
 .px.p3d-settings .p3d-settings__words{
  width:100%;max-width:100%;margin-left:0;margin-right:0;
  align-self:stretch;text-align:left;box-sizing:border-box}
 .px.p3d-settings .p3d-settings__label,
 .px.p3d-settings .p3d-settings__hint,
 .px.p3d-settings .p3d-settings__seclabel .h{
  text-align:left}
 .px.p3d-settings .p3d-settings__trust{
  text-align:left}
}


/* Step460G FINAL ratio rule: PC/desktop-site Settings is
   landscape ratio full-width two-column (Step382 centred
   560 column superseded, ~70% void at 1600/1920).
   Phone follows device orientation (portrait pages in
   portrait, landscape pages when auto-rotated, desktop
   site landscape); PC is always landscape, so the
   Portrait segment is hidden there. Stored preference/
   board lane untouched. */
@media (min-width:900px){
 .px.p3d-settings{font-size:13px!important}
 .px.p3d-settings .p3d-settings__head{width:100%;
  margin:0;padding-left:clamp(18px,3vw,48px);
  padding-right:clamp(18px,3vw,48px)}
 .px.p3d-settings .pbd{display:grid!important;width:100%;
  margin:0;grid-template-columns:minmax(0,1fr) minmax(0,1fr);
  column-gap:18px;row-gap:14px;align-items:start;
  padding:14px clamp(18px,3vw,48px) 118px}
 .px.p3d-settings .pbd>*{min-width:0;width:100%}
 .p3d-settings__sec-table{grid-column:1;grid-row:1/span 3}
 .p3d-settings__sec-sound{grid-column:2;grid-row:1}
 .p3d-settings__sec-alerts{grid-column:2;grid-row:2}
 .p3d-settings__sec-play{grid-column:2;grid-row:3}
 .p3d-settings__sec-account{grid-column:2;grid-row:4}
 .p3d-settings__sec-more{grid-column:1;grid-row:4}
 .p3d-settings__sec-device{grid-column:1;grid-row:5}
 .p3d-settings__sec-privacy{grid-column:2;grid-row:5}
 .px.p3d-settings .p3d-settings__note,
 .px.p3d-settings .p3d-settings__status{grid-column:1/-1}
}
@media (min-width:900px) and (min-height:561px){
 /* Step495: PC-only hide. Width alone also caught
    landscape phones (912x420), removing Portrait there. */
 .px.p3d-settings .p3d-settings__orientation-portrait{
  display:none!important}
}

/* Step461 cycle29 live defect: PC Settings stretched
   edge-to-edge at 1915px and toggles read clipped at
   the right edge (knob flush with the track end, Shot
   celebrations segment squeezed). Two columns stay,
   capped and centred; switch track widened with a
   clear knob inset both ways; segments keep a real
   minimum so Full/Small/Off never squeeze. */
.px.p3d-settings .p3d-settings__switch{width:58px;height:32px;
 min-height:32px;flex:none}
.px.p3d-settings .p3d-settings__switch::after{left:6px;top:50%;
 width:22px;height:22px;transform:translateY(-50%)}
.px.p3d-settings .p3d-settings__switch[aria-checked="true"]::after{
 left:28px;transform:translateY(-50%)}
.px.p3d-settings .p3d-settings__row{padding-right:2px}
.px.p3d-settings .p3d-settings__segment{flex:none;min-width:min(216px,100%)}
.px.p3d-settings .p3d-settings__segment button{
 min-width:64px;padding:0 14px;white-space:nowrap}
.px.p3d-settings .p3d-settings__row--stack .p3d-settings__segment{
 width:100%}
@media (min-width:900px){
 .px.p3d-settings .p3d-settings__head,
 .px.p3d-settings .pbd{width:min(1280px,100%);
  margin-left:auto;margin-right:auto;box-sizing:border-box}
 .px.p3d-settings .pbd{padding-left:32px;padding-right:32px}
 .px.p3d-settings .p3d-settings__head{
  padding-left:32px;padding-right:32px}
}

/* Step495 minor-defect fixes (verified 390x844 / 912x420 /
   1600x900): selected segment text was lime on lime
   (proto .sg button.on tied/won on order); back label
   overflowed its icon button onto the title; row labels
   truncated ("Shot cele..."); landscape-phone orientation
   row squeezed its hint to zero width under the dock. */
#app .px.p3d-settings .p3d-settings__segment button[aria-checked="true"],
#app .px.p3d-settings .p3d-settings__segment button.on{
 color:#070a07}
.px.p3d-settings .p3d-settings__backbtn .bk-label{display:none}
.px.p3d-settings .p3d-settings__label{
 white-space:normal;overflow:visible;text-overflow:clip}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-settings .p3d-settings__row--stack{
  flex-direction:column;align-items:stretch;gap:6px}
 .px.p3d-settings .p3d-settings__row--stack
  .p3d-settings__segment{width:100%}
 .px.p3d-settings .p3d-settings__row--stack
  .p3d-settings__segment button{flex:1 1 0;min-width:0;
  padding:0 6px}
}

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

const TOGGLES = Object.freeze([
    Object.freeze({
        key: "sound",
        label: "Sound effects",
        hint: "Cue, balls, cushions and pockets."
    }),
    Object.freeze({
        key: "haptics",
        label: "Vibration",
        hint: "Cue strike, cushions, pockets, last 5 seconds"
    }),
    Object.freeze({
        key: "leftHanded",
        label: "Left-handed controls",
        hint: "Mirrors the table controls, so the power bar " +
            "swaps sides"
    }),
    Object.freeze({
        key: "bigBallNumbers",
        label: "Big ball numbers",
        hint: "Readable in any light, without relying on colour"
    }),
    Object.freeze({
        key: "clockTick",
        label: "Clock tick in the last 5 seconds",
        hint: ""
    }),
    Object.freeze({
        key: "alertChallenges",
        label: "Challenges and friend requests",
        hint: ""
    }),
    Object.freeze({
        key: "alertKnockout",
        label: "Your knockout match is ready",
        hint: ""
    }),
    Object.freeze({
        key: "allowWatch",
        label: "Allow friends to watch",
        hint: "Friends can watch your live matches. " +
            "Turn this off and they cannot."
    })
]);

/** Step427B S2: j\u2022\u2022\u2022\u2022\u2022@gmail.com -
    first char + bullets + domain; null when unknown. */
export function maskAccountEmail(email) {
    if (typeof email !== "string") return null;
    const at = email.indexOf("@");
    if (at < 1 || at === email.length - 1) return null;
    return `${email[0]}${"\u2022".repeat(5)}${email.slice(at)}`;
}

export default class SettingsView {

    /**
     * @param {object} [options]
     * @param {(patch: object) => void} [options.onChange] -
     *   one-field patch per change
     * @param {() => void} [options.onBack]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            onChange = null,
            onBack = null,
            wallet = null,
            onWallet = null,
            onNotifications = null,
            onNavigateTrust = null,
            accountEmailMasked = null,
            mutedCount = null,
            document: doc = (typeof document !== "undefined"
                ? document : null)
        } = options;

        this.onChange = onChange;
        this.onBack = onBack;
        this.wallet = wallet;
        this.onWallet = onWallet;
        this.onNotifications = onNotifications;
        this.onNavigateTrust = onNavigateTrust;
        // Step427B S2: design ACCOUNT right-side values.
        // Unknown stays null and renders no value - never
        // the design's example email/count.
        this.accountEmailMasked =
            typeof accountEmailMasked === "string" &&
            accountEmailMasked ? accountEmailMasked : null;
        this.mutedCount =
            Number.isInteger(mutedCount) && mutedCount >= 0
                ? mutedCount : null;
        this.doc = doc;

        // Effective preferences as last handed in. Defaults
        // mirror shared/preferences so a first render before
        // wiring answers is still honest.
        this.preferences = {
            orientation: "auto",
            quality: "auto",
            sound: true,
            haptics: true,
            allowWatch: true,
            leftHanded: false,
            bigBallNumbers: true,
            shotCelebrations: "full",
            clockTick: true,
            alertChallenges: true,
            alertKnockout: true
        };
        this.unread = 0;

        this.status = "";
        this.element = null;
        this.backButton = null;
        this._controls = {};

        if (this.doc) {
            ensureStyle(this.doc);
            ensureProtoTheme();
            this.element = this._el(
                "div", "px ly pg bgx p3d-section p3d-settings");
            if (typeof window !== "undefined") {
                this._unwatchProtoFit =
                    watchProtoFit(this.element);
            }
            // Step434E: Escape is Back on this overlay page
            // (FairPlay/RealityCheck already close on it),
            // only while the page is actually on screen and
            // never while typing in a field.
            if (typeof this.doc.addEventListener === "function") {
                this._onEscape = (event) => {
                    if (!event || event.key !== "Escape" ||
                        typeof this.onBack !== "function") return;
                    const t = event.target;
                    if (t && (/^(INPUT|TEXTAREA|SELECT)$/
                        .test(t.tagName || "") ||
                        t.isContentEditable)) return;
                    const el = this.element;
                    if (!el || (typeof el.getClientRects ===
                        "function" &&
                        el.getClientRects().length === 0)) return;
                    this.onBack();
                };
                this.doc.addEventListener("keydown",
                    this._onEscape);
            }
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

    /** Renders the effective preferences main3d resolved. */
    setPreferences(preferences) {

        if (preferences && typeof preferences === "object") {

            if (preferences.orientation === "auto" ||
                preferences.orientation === "portrait" ||
                preferences.orientation === "landscape") {
                this.preferences.orientation =
                    preferences.orientation;
            }

            if (preferences.quality === "auto" ||
                preferences.quality === "high" ||
                preferences.quality === "low") {
                this.preferences.quality = preferences.quality;
            }

            for (const { key } of TOGGLES) {
                if (typeof preferences[key] === "boolean") {
                    this.preferences[key] = preferences[key];
                }
            }

            if (preferences.shotCelebrations === "full" ||
                preferences.shotCelebrations === "small" ||
                preferences.shotCelebrations === "off") {
                this.preferences.shotCelebrations =
                    preferences.shotCelebrations;
            }

        }

        this._render();
        return { ...this.preferences };

    }

    setStatus(text) {
        this.status = typeof text === "string" ? text : "";
        this._render();
    }

    _change(patch) {

        // Optimistic: the switch the player just touched
        // shows its new state at once; main3d re-renders with
        // the resolved truth after persistence.
        const before = { ...this.preferences };
        // Step443E: a slow rejection of an earlier change
        // reverted the WHOLE snapshot, wiping a later
        // change that had already saved. Track the latest
        // change per key; a rejection only reverts keys
        // nobody has touched since.
        this._changeSeq = this._changeSeq || {};
        const seqs = {};
        for (const key of Object.keys(patch)) {
            seqs[key] = (this._changeSeq[key] =
                (this._changeSeq[key] || 0) + 1);
        }
        this.setPreferences({ ...this.preferences, ...patch });

        if (typeof this.onChange === "function") {
            // Step442E: a throwing/rejecting persistence
            // handler escaped the click and left the switch
            // showing a value that was never saved.
            const revert = () => {
                const restore = {};
                for (const key of Object.keys(patch)) {
                    if (this._changeSeq[key] === seqs[key]) {
                        restore[key] = before[key];
                    }
                }
                if (!Object.keys(restore).length) return;
                this.setPreferences(
                    { ...this.preferences, ...restore });
                this.setStatus(
                    "Could not save that just now. " +
                    "It is back to how it was.");
            };
            try {
                const result = this.onChange(patch);
                if (result && typeof result.catch === "function") {
                    result.catch(revert);
                }
            } catch {
                revert();
            }
        }

    }

    /** One labelled segmented choice row (Orientation, Quality). */
    _segmentRow({ key, label, hint, values, stack = false }) {

        const row = this._el("div", "kv p3d-settings__row" +
            (stack ? " p3d-settings__row--stack" : ""));
        const words = this._el("div", "c f1 p3d-settings__words");
        words.appendChild(this._el(
            "div", "nm p3d-settings__label", label));
        words.appendChild(this._el(
            "div", "t sm m p3d-settings__hint", hint));
        row.appendChild(words);

        const segment = this._el(
            "div",
            `sg p3d-settings__segment p3d-settings__${key}`);
        // Step427B S3: design radiogroup/radio, roving
        // tabindex, arrow/Home/End move + select.
        segment.setAttribute("role", "radiogroup");
        segment.setAttribute("aria-label", label);

        const buttons = [];
        for (const [value, text, disabled] of values) {

            const button = this._el(
                "button",
                `p3d-settings__${key}-${value}` +
                    (this.preferences[key] === value ? " on" : ""),
                text);

            button.type = "button";
            // Step436E cycle10: "Auto" existed twice
            // (orientation + quality) with identical
            // accessible names. Name the group too.
            button.setAttribute("aria-label",
                `${label}: ${text}` +
                (disabled ? " (soon)" : ""));
            if (disabled) {
                button.disabled = true;
                button.setAttribute("title",
                    `${text} is coming soon`);
            }
            const selected = this.preferences[key] === value;
            button.setAttribute("role", "radio");
            button.setAttribute("aria-checked",
                selected ? "true" : "false");
            button.tabIndex = selected && !disabled ? 0 : -1;
            button.setAttribute("tabindex",
                button.tabIndex === 0 ? "0" : "-1");
            button.addEventListener("click", () => {
                if (this.preferences[key] !== value) {
                    this._change({ [key]: value });
                }
            });

            this._controls[`${key}-${value}`] = button;
            buttons.push({ button, value, disabled });
            segment.appendChild(button);

        }
        buttons.forEach(({ button }, index) => {
            button.addEventListener("keydown", (event) => {
                const k = event && event.key;
                if (k !== "ArrowRight" && k !== "ArrowLeft" &&
                        k !== "ArrowDown" && k !== "ArrowUp" &&
                        k !== "Home" && k !== "End") return;
                const stops = buttons
                    .map((b, i) => (b.disabled ? -1 : i))
                    .filter((i) => i !== -1);
                if (!stops.length) return;
                let target;
                if (k === "Home") target = stops[0];
                else if (k === "End") {
                    target = stops[stops.length - 1];
                } else {
                    const step = k === "ArrowRight" ||
                        k === "ArrowDown" ? 1 : -1;
                    const at = stops.indexOf(index);
                    target = stops[(at + step + stops.length) %
                        stops.length];
                }
                if (event &&
                        typeof event.preventDefault ===
                            "function") {
                    event.preventDefault();
                }
                const next = buttons[target];
                if (this.preferences[key] !== next.value) {
                    this._change({ [key]: next.value });
                }
                // _change re-rendered; focus the new radio.
                const fresh =
                    this._controls[`${key}-${next.value}`];
                if (fresh &&
                        typeof fresh.focus === "function") {
                    fresh.focus();
                }
            });
        });

        row.appendChild(segment);
        return row;

    }

    _walletPill() {
        const w = this.wallet;
        const pill = this._el(
            typeof this.onWallet === "function" ? "button" : "span",
            "r wm");
        pill.setAttribute?.("aria-label", "Wallet");
        if (pill.tagName === "BUTTON" || pill.type !== undefined) {
            pill.type = "button";
        }
        if (w && w.usdt !== undefined && w.usdt !== null) {
            const text = String(w.usdt);
            pill.appendChild(this._el("span", "am u",
                /USDT/i.test(text) ? text : `${text} USDT`));
            pill.appendChild(this._el("span",
                "p3d-settings__wallet-plus", "+"));
        } else {
            pill.appendChild(this._el("span", "am", "Wallet"));
        }
        if (typeof this.onWallet === "function") {
            pill.addEventListener("click", () => this.onWallet());
        }
        this.walletPill = pill;
        return pill;
    }

    /** Header wallet pill feed (refreshHud setBalances). */
    setBalances(balances = {}) {
        if (balances && balances.usdt !== undefined) {
            this.wallet = { ...(this.wallet || {}),
                usdt: balances.usdt };
            this._render();
        }
    }

    setNotificationUnread(count) {
        this.unread = Number.isInteger(count) && count > 0
            ? count : 0;
        this._render();
    }

    /** Step427B S2: real masked email + muted/blocked count. */
    setAccountInfo({ accountEmailMasked, mutedCount } = {}) {
        let changed = false;
        if (accountEmailMasked !== undefined) {
            const next =
                typeof accountEmailMasked === "string" &&
                accountEmailMasked ? accountEmailMasked : null;
            changed = changed || next !== this.accountEmailMasked;
            this.accountEmailMasked = next;
        }
        if (mutedCount !== undefined) {
            const next =
                Number.isInteger(mutedCount) && mutedCount >= 0
                    ? mutedCount : null;
            changed = changed || next !== this.mutedCount;
            this.mutedCount = next;
        }
        if (changed) this._render();
    }

    _card(title, rows, cls = "", badge = null) {
        const section = this._el("div",
            `p3d-settings__section ${cls}`.trim());
        const sec = this._el("div",
            "sec p3d-settings__seclabel");
        const secTitle = this._el("span", "h", title);
        if (badge) {
            secTitle.appendChild(this._el("span",
                "p3d-settings__new", badge));
        }
        sec.appendChild(secTitle);
        section.appendChild(sec);
        const card = this._el("div", "cut pad c");
        for (const row of rows) card.appendChild(row);
        section.appendChild(card);
        return section;
    }

    _toggleRow(toggle) {
        const row = this._el("div", "kv p3d-settings__row");
        const words = this._el("div", "c f1 p3d-settings__words");
        words.appendChild(this._el(
            "div", "nm p3d-settings__label", toggle.label));
        words.appendChild(this._el(
            "div", "t sm m p3d-settings__hint", toggle.hint));
        row.appendChild(words);
        const button = this._el(
            "button",
            "sw p3d-settings__switch " +
            `p3d-settings__toggle-${toggle.key}` +
            (this.preferences[toggle.key] ? " on" : ""));
        button.type = "button";
        button.setAttribute("role", "switch");
        button.setAttribute("aria-label", toggle.label);
        button.setAttribute("aria-checked",
            this.preferences[toggle.key] ? "true" : "false");
        button.addEventListener("click", () => {
            this._change({
                [toggle.key]: !this.preferences[toggle.key]
            });
        });
        // Step444E: only the 52x32 switch was tappable;
        // tapping the row words (the big target a thumb
        // aims at) did nothing. Words toggle too - the
        // switch stays the one keyboard/AT control.
        if (words.style) words.style.cursor = "pointer";
        words.addEventListener("click", () => {
            this._change({
                [toggle.key]: !this.preferences[toggle.key]
            });
        });
        this._controls[toggle.key] = button;
        row.appendChild(button);
        return row;
    }

    _render() {

        if (!this.element) {
            return;
        }

        // Step436E cycle10: every toggle/segment click
        // re-renders and focus fell to BODY (keyboard
        // users lost their place). Remember which
        // control held focus and give it back to the
        // fresh control with the same key.
        const activeKey = Object.entries(
            this._controls || {})
            .find(([, c]) => c ===
                (this.doc && this.doc.activeElement))?.[0];
        this.element.replaceChildren();
        this._controls = {};

        // Step353 batch6 (FinalSettingsP/L): brand row over
        // back+title row, design section order.
        const head = this._el("header", "pt p3d-settings__head");
        const top = this._el("div", "p3d-settings__top");
        const brand = this._el("span", "p3d-settings__brand",
            "8BALL");
        brand.appendChild(
            this._el("span", "p3d-settings__brand-x", "X"));
        top.append(brand, this._el("span", "f1"),
            this._walletPill());
        if (typeof this.onNotifications === "function") {
            const bell = this._el("button",
                "p3d-settings__bell");
            bell.innerHTML =
                '<svg aria-hidden="true" viewBox="0 0 24 24" ' +
                'width="20" height="20" fill="none" ' +
                'stroke="currentColor" stroke-width="1.8" ' +
                'stroke-linecap="round" ' +
                'stroke-linejoin="round"><path d="M18 8.5a6 6 ' +
                '0 1 0-12 0c0 6.5-2.5 7.5-2.5 7.5h17S18 15 ' +
                '18 8.5"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/>' +
                "</svg>";
            if (this.unread > 0) {
                bell.appendChild(this._el("span",
                    "p3d-settings__bell-dot"));
            }
            bell.type = "button";
            bell.setAttribute("aria-label", this.unread > 0
                ? `Notifications, ${this.unread} new`
                : "Notifications");
            bell.addEventListener("click",
                () => this.onNotifications());
            top.appendChild(bell);
        }
        head.appendChild(top);

        const titleRow = this._el("div",
            "p3d-settings__titlerow");
        const back = this._el(
            "button", "bk p3d-settings__backbtn");
        back.setAttribute("aria-label", "Back");
        back.appendChild(
            this._el("span", "bk-label", "Back"));
        back.type = "button";
        back.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        this.backButton = back;
        titleRow.append(back,
            this._el("h1", "h p3d-settings__title", "Settings"));
        head.appendChild(titleRow);
        this.element.appendChild(head);

        const body = this._el("div", "pbd");
        const byKey = {};
        for (const toggle of TOGGLES) byKey[toggle.key] = toggle;

        // AT THE TABLE (design order; Step420B every
        // control is backed by a real preference).
        body.appendChild(this._card("At the table", [
            this._toggleRow(byKey.haptics),
            this._toggleRow(byKey.leftHanded),
            this._toggleRow(byKey.bigBallNumbers),
            this._segmentRow({
                key: "orientation",
                label: "Table orientation",
                hint: "Auto follows your phone. On iPhone, " +
                    "Landscape asks you to turn it.",
                stack: true,
                values: [
                    ["auto", "Auto"],
                    ["landscape", "Landscape"],
                    ["portrait", "Portrait"]
                ]
            }),
            this._segmentRow({
                key: "shotCelebrations",
                label: "Shot celebrations",
                hint: "",
                values: [
                    ["full", "Full"],
                    ["small", "Small"],
                    ["off", "Off"]
                ]
            })
        ], "p3d-settings__sec-table", "NEW"));

        body.appendChild(this._card("Sound", [
            this._toggleRow(byKey.sound),
            this._toggleRow(byKey.clockTick)
        ], "p3d-settings__sec-sound"));

        body.appendChild(this._card("Phone alerts", [
            this._toggleRow(byKey.alertChallenges),
            this._toggleRow(byKey.alertKnockout),
            // Step427B S1: design note under the toggles.
            this._el("p",
                "t sm m p3d-settings__alerts-note",
                "On iPhone, add 8BallX to your Home " +
                "Screen first.")
        ], "p3d-settings__sec-alerts"));

        // Link sections render only when wired - never
        // dead rows. PLAY / ACCOUNT follow the design;
        // the remaining real doors sit under MORE.
        if (typeof this.onNavigateTrust === "function") {
            const trustCard = (title, entries, cls) => {
                const rows = [];
                for (const [id, label, hint, value]
                        of entries) {
                    const row = this._el("button",
                        "li p3d-settings__trust " +
                        `p3d-settings__trust-${id}`);
                    row.type = "button";
                    row.setAttribute("data-trust", id);
                    const words = this._el("span",
                        "c f1 p3d-settings__words");
                    words.appendChild(this._el(
                        "span", "nm p3d-settings__label", label));
                    if (hint) {
                        words.appendChild(this._el(
                            "span", "t sm m p3d-settings__hint",
                            hint));
                    }
                    row.appendChild(words);
                    if (value !== null && value !== undefined &&
                            value !== "") {
                        row.appendChild(this._el("span",
                            "p3d-settings__value",
                            String(value)));
                    }
                    row.appendChild(this._el("span",
                        "p3d-settings__chev", "›"));
                    row.addEventListener("click",
                        () => this.onNavigateTrust(id));
                    this._controls[`trust-${id}`] = row;
                    rows.push(row);
                }
                return this._card(title, rows, cls);
            };
            body.appendChild(trustCard("Play", [
                ["limits", "Limits and time check", ""],
                ["fair-play", "Fair play", ""],
                ["help", "Help and support", ""],
                ["add-to-home", "Add to Home Screen", ""],
                ["terms", "Terms and privacy", ""]
            ], "p3d-settings__sec-play"));
            body.appendChild(trustCard("Account", [
                ["account", "Account",
                    this.accountEmailMasked
                        ? "" : "Email, password and sign out",
                    this.accountEmailMasked],
                ["muted", "Muted and blocked",
                    this.mutedCount === null
                        ? "People you muted or blocked" : "",
                    this.mutedCount]
            ], "p3d-settings__sec-account"));
            body.appendChild(trustCard("More", [
                ["blocked", "Paid play paused",
                    "Why paid play is paused"],
                ["streak-goals", "Streak and goals",
                    "Day streak and this week's goals"],
                ["first-game", "First game guide",
                    "Free practice, how a shot works"],
                ["support", "Message support",
                    "Account, shop or other"]
            ], "p3d-settings__sec-more"));
        }

        // Real controls with no design slot, after the
        // design sections so the top geometry holds.
        body.appendChild(this._card("Device", [
            this._segmentRow({
                key: "quality",
                label: "Quality",
                hint: "Graphics quality on this device. Auto " +
                    "lowers it if the game runs slowly.",
                stack: true,
                values: [
                    ["low", "Low"],
                    ["high", "High"],
                    ["auto", "Auto"]
                ]
            })
        ], "p3d-settings__sec-device"));
        body.appendChild(this._card("Privacy", [
            this._toggleRow(byKey.allowWatch)
        ], "p3d-settings__sec-privacy"));

        body.appendChild(this._el(
            "p", "t m p3d-settings__note",
            "Quality is saved on this device. " +
            "Other settings save to your account too."));
        // Step453E: save outcome was visual only.
        const statusEl = this._el(
            "p", "t sm m p3d-settings__status", this.status);
        statusEl.setAttribute?.("role", "status");
        statusEl.setAttribute?.("aria-live", "polite");
        body.appendChild(statusEl);
        this.element.appendChild(body);
        if (activeKey && this._controls[activeKey] &&
                typeof this._controls[activeKey].focus ===
                    "function") {
            this._controls[activeKey].focus();
        }

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

}
