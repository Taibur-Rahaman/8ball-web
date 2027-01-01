// ============================================================
// REMAINING SCREENS (Step 345, design FinalAccount /
// FinalSupport / FinalBlocked / FinalTerms, claude-139)
// ============================================================
//
// The four dedicated pages the Step341 escalation left:
// Account (unified), Message support (categories), Blocked
// (paid-play refused + real block list) and Terms and
// privacy in-app. Lazy chunk, loaded by main3d on first
// open like TrustViews; chrome is protoPage (back + title,
// no tab bar - chrome.json tabBar:false for all four).
//
// ---- HONESTY RULES ----
// Delete-account is a REQUEST flow (Step 409): the button
// files a staff-visible request through SupportClient
// (POST /api/support/delete-account-request) and says so -
// nothing is deleted by the tap, and the email route stays
// named as a fallback. Terms has no
// acceptance backend: the page is read-only, no ACCEPT
// button is faked. Support writes only through the existing
// problem-report backend (migration 079, POST
// /api/support/report-problem); the shop row maps to the
// backend's "other" because no shop category exists.
// Blocked states the real reason paid play is refused in
// staging (deposits and payouts OFF) - it does not claim
// the player failed a terms/verify/region check. The block
// list is the real chat block list (GET /api/chat/blocks);
// blocking hides chat, it does not stop matchmaking, and
// the page says so. User text reaches the page only via
// textContent. Reconnect stays 120 seconds (Sir locked,
// design 90 rejected); opponent masking first3+###.

import {
    pel, protoPage, protoSec, protoEmpty, protoButton,
    clearNode
} from "./protoPage.js";
import { ensureTrustStyle } from "./trustShared.js";

const STYLE_ID = "p3d-remaining345-style";

const CSS = `
.px .p3d345-card { border-radius:16px; padding:14px 16px;
  background:linear-gradient(180deg,#161f16,#0d120d);
  border:1px solid #283528; display:flex;
  flex-direction:column; gap:10px; }
.px .p3d345-card--danger { border-color:rgba(255,120,110,.4);
  background:linear-gradient(180deg,#1d1210,#0d0a09); }
.px .p3d345-row { display:flex; align-items:center; gap:12px;
  min-height:56px; width:100%; text-align:left; }
.px button.p3d345-row { cursor:pointer; background:none;
  border:0; color:inherit; font:inherit; padding:0; }
.px .p3d345-row + .p3d345-row { border-top:1px solid #222e22; }
.px .p3d345-grow { flex:1; min-width:0; display:flex;
  flex-direction:column; gap:2px; }
.px .p3d345-chip { flex:none; font-size:11px; font-weight:800;
  letter-spacing:.08em; padding:4px 8px; border-radius:8px;
  border:1px solid #3a4a3a; color:#a9b2a2; }
.px .p3d345-chip--ok { color:#c6ff5a; border-color:#4a6a2a; }
.px .p3d345-chip--paused { color:#f7d250;
  border-color:rgba(247,210,80,.5); }
.px .p3d345-actions { display:flex; gap:10px; flex-wrap:wrap; }
.px .p3d345-actions > * { flex:1; min-height:52px;
  border-radius:14px; }
.px .p3d345-send { position:sticky; bottom:14px; z-index:3;
  min-height:52px; border-radius:14px; z-index:3; width:100%; }
.px .p3d345-radio { flex:none; width:22px; height:22px;
  border-radius:50%; border:2px solid #4a5a4a;
  display:grid; place-items:center; }
.px .p3d345-radio.on { border-color:#c6ff5a; }
.px .p3d345-radio.on::after { content:""; width:10px;
  height:10px; border-radius:50%; background:#c6ff5a; }
.px .p3d345-textarea { min-height:110px; border-radius:14px;
  width:100%; box-sizing:border-box; }
/* Step353 batch7 (FinalSupport/FormErrors): the textarea
   carried no .in class, so it rendered UA-white with the
   placeholder clipped at the edge. Dark field, real
   padding, muted placeholder; invalid = red outline +
   3px ring + one plain sentence (design pattern). */
.px textarea.p3d345-textarea { background:#0D120D;
  border:1px solid #283528; color:#EEF1E8;
  padding:12px 14px; font:600 14px/1.45 "Barlow",system-ui,sans-serif;
  resize:vertical; }
.px textarea.p3d345-textarea::placeholder { color:#7f887a; }
.px textarea.p3d345-textarea:focus { outline:0;
  border-color:#C6FF5A; }
.px textarea.p3d345-textarea[aria-invalid="true"] {
  border-color:#D8412F;
  box-shadow:0 0 0 3px rgba(216,65,47,.35); }
.px .p3d345-error { margin:0; }
.px .p3d345-error { color:#ffb3ab; font-size:13px; }
.px .p3d345-status { font-size:13px; color:#a9b2a2; }
.px .p3d345-status--bad { color:#ffb3ab; }
.px .p3d345-status--ok { color:#c6ff5a; }
.px .p3d345-tabs { display:flex; gap:6px; padding:6px;
  border-radius:16px; background:#0d120d;
  border:1px solid #283528; }
.px .p3d345-tab { flex:1; min-height:48px; border-radius:12px;
  border:0; background:transparent; color:#eef1e8;
  font:inherit; font-weight:700; cursor:pointer; }
.px .p3d345-tab.on { background:#c6ff5a; color:#10160c; }
.px .p3d345-legal h2 { margin:0; font-size:15px;
  /* Step447E font rule: section subheadings straight
     Barlow, not italic display (was .px .h italic). */
  font-family:Barlow,system-ui,sans-serif; font-style:normal;
  font-weight:700; text-transform:none; letter-spacing:0; }
/* Step435E: scrollable legal panel took Tab focus with
   only the UA 1px auto outline. */
.px .p3d345-legal:focus-visible{outline:2px solid #c6ff5a;
 outline-offset:2px}
.px .p3d345-legal p { margin:4px 0 0; color:#a9b2a2;
  font-size:14px; line-height:1.5; }
.px .p3d345-legal section + section { border-top:1px solid
  #222e22; padding-top:12px; margin-top:12px; }
.px .p3d345-verdict { text-align:center; display:flex;
  flex-direction:column; gap:8px; align-items:center;
  padding:18px 8px 4px; }
.px .p3d345-verdict .h { font-size:26px; line-height:1.15; }
/* Step421F1 Account/Blocked landscape: design two-column
   with every button above the bottom nav. */
.px .p3d345-terms-link{align-self:flex-start;background:none;
 border:0;color:#a9b2a2;text-decoration:underline;cursor:pointer;
 min-height:44px;padding:0 4px;font:700 13px/1 Barlow,sans-serif;
 letter-spacing:.04em}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d345-account>.pbd{row-gap:10px}
 .px.p3d345-account>.pbd>.p3d345-card{padding:10px 14px;gap:6px}
 .px.p3d345-account>.pbd>.p3d345-card:nth-child(1){
  grid-column:1;grid-row:1/span 2}
 .px.p3d345-account>.pbd>.p3d345-card:nth-child(2){
  grid-column:2;grid-row:1}
 .px.p3d345-account>.pbd>.p3d345-card--danger{
  grid-column:2;grid-row:2}
 .px.p3d345-account .p3d345-row{min-height:44px}
 .px.p3d345-account .p3d345-actions>*{min-height:46px}
 .px.p3d345-blocked>.pbd{row-gap:6px}
 .px.p3d345-blocked .p3d345-verdict{grid-column:1;grid-row:1;
  padding:6px 8px 0}
 .px.p3d345-blocked .p3d345-disc{width:56px;height:56px;
  font-size:26px}
 .px.p3d345-blocked .p3d345-blocked-card{grid-column:2;
  grid-row:1;padding:8px 14px;gap:2px}
 .px.p3d345-blocked .p3d345-blocked-card .p3d345-row{
  min-height:38px}
 .px.p3d345-blocked .p3d345-actions{grid-column:2;grid-row:2}
 .px.p3d345-blocked .p3d345-actions>*{min-height:46px}
 .px.p3d345-blocked>.pbd>.t.sm.m{grid-column:1;grid-row:2;
  align-self:start;margin:0}
 .px.p3d345-blocked>.pbd>.p3d345-card:last-child{
  grid-column:1/-1;grid-row:3}
 /* tighter so terms link + blocked buttons clear nav */
 .px.p3d345-account .p3d345-terms-link{min-height:36px}
 .px.p3d345-account>.pbd>.p3d345-card{gap:4px;padding:8px 14px}
 .px.p3d345-blocked .p3d345-verdict{grid-row:1}
 .px.p3d345-blocked .p3d345-disc{width:44px;height:44px;
  font-size:20px}
 .px.p3d345-blocked .p3d345-verdict .h{font-size:22px}
 .px.p3d345-blocked .p3d345-blocked-card .p3d345-row{
  min-height:32px}
 .px.p3d345-blocked .p3d345-actions{grid-column:1;grid-row:2;
  flex-wrap:wrap}
 .px.p3d345-blocked .p3d345-actions>*{min-height:44px;
  flex:1 1 40%}
 .px.p3d345-blocked .p3d345-actions>.p3d345-practice{
  flex:1 1 100%}
 .px.p3d345-blocked>.pbd>.t.sm.m{grid-column:2;grid-row:2}
 .px.p3d345-account .p3d345-actions>*{min-height:42px}
 .px.p3d345-account .p3d345-terms-link{min-height:40px} /* Step435E: 32px target; bottom 377+8 still clears */
 .px.p3d345-account .p3d345-row{min-height:38px}
 .px.p3d345-blocked .p3d345-disc{width:36px!important;height:36px!important;font-size:18px!important}
 .px.p3d345-blocked .p3d345-verdict{gap:4px;padding-top:2px}
 .px.p3d345-blocked .p3d345-verdict .h{font-size:20px!important}
 .px.p3d345-blocked .p3d345-actions{gap:6px;
  flex-direction:column;flex-wrap:nowrap}
 /* Step426C: design buttons stack full-width; the
    3-across row wrapped READ TERMS AND PRIVACY. */
 .px.p3d345-blocked .p3d345-actions>*{min-height:40px;
  flex:none;width:100%}
}
@keyframes p3d345-in { from { opacity:0;
  transform:translateY(8px); } }
.px.ly.pg.p3d345-page > .pbd > * {
  animation:p3d345-in .22s ease both; }
.px .p3d345-page button { transition:transform .12s ease,
  filter .12s ease; }
.px .p3d345-page button:active { transform:scale(.985); }
.px .p3d345-page button[disabled] { opacity:.45;
  cursor:not-allowed; }
@media (prefers-reduced-motion: reduce) {
  .px.ly.pg.p3d345-page > .pbd > * { animation:none !important; }
  .px .p3d345-page button { transition:none !important; } }
/* Step355C (FinalTerms/FinalBlocked P/L): tab labels
   centred in their halves (were flush-left: button
   text-align inherits left), DONE/PLAY primary is the
   filled lime design CTA (proto "p" was translucent
   over scrolling legal text), Blocked rows compact
   40px design pitch with plain state text, actions
   stacked full-width, verdict icon disc. */
.px .p3d345-tabs { padding:5px; border-radius:14px; }
.px .p3d345-tab { min-height:40px; border-radius:10px;
  display:grid; place-items:center; text-align:center;
  font-size:14px; }
.px .p3d345-send { background:linear-gradient(180deg,
  #d8ff8a,#c6ff5a 45%,#9be22d); color:#0b0f05;
  border:1px solid #c6ff5a; box-shadow:0 -8px 24px
  rgba(0,0,0,.55); }
.px .p3d345-verdict .p3d345-disc { width:56px; height:56px;
  border-radius:50%; display:grid; place-items:center;
  background:#1e2e12; border:1px solid #283528;
  color:#c6ff5a; font-size:24px; }
.px .p3d345-blocked-card { padding:6px 16px; gap:0; }
.px .p3d345-blocked-card .p3d345-row { min-height:40px; }
.px .p3d345-blocked-card .nm { font-size:13.5px;
  font-weight:600; color:#a9b2a2; }
.px .p3d345-state { flex:none; font-size:13.5px;
  font-weight:700; color:#eef1e8; }
.px .p3d345-state--ok { color:#c6ff5a; }
.px .p3d345-actions--stack { flex-direction:column;
  flex-wrap:nowrap; }
.px .p3d345-actions--stack > * { width:100%;
  min-height:50px; }
.px .p3d345-actions--stack .p3d345-practice {
  background:linear-gradient(180deg,#d8ff8a,#c6ff5a 45%,
  #9be22d); color:#0b0f05; border:1px solid #c6ff5a; }
.px .p3d345-legal h2 { font-size:14.5px; }
.px .p3d345-legal p { font-size:13.5px; line-height:1.45; }
/* Step382 wide (Sir video 24Dec): Account phone layout
   scaled, centred 560 column - no two-column scatter,
   no giant em type, no empty right half. */
@media (min-width:1000px){
 .px.ly.pg.p3d345-account{font-size:11px!important;
  align-items:center}
 .px.ly.pg.p3d345-account>.pt,
 .px.ly.pg.p3d345-account>.pbd{
  width:min(560px,100%);margin-left:auto;margin-right:auto;
  box-sizing:border-box}
 .px.ly.pg.p3d345-account .ptop,
 .px.ly.pg.p3d345-account .ptitle{
  padding-left:16px;padding-right:16px}
 .px.ly.pg.p3d345-account>.pbd{display:flex;
  flex-direction:column;gap:14px;padding:10px 16px 96px;
  max-width:560px}
 .px.ly.pg.p3d345-account>.pbd>*{min-width:0;width:100%}
 .px.p3d345-account .nm{white-space:normal;
  overflow-wrap:anywhere}
}
/* Step385D wide: Support/Terms keep phone order in one
   centred column (generic trust grid scattered cards,
   clipped category text, detached footer at 1366). */
@media (min-width:700px){
 .px.ly.pg.p3d345-support>.pbd,
 .px.ly.pg.p3d345-terms>.pbd{display:flex;
  flex-direction:column;gap:14px;width:min(720px,100%);
  margin-left:auto;margin-right:auto;padding-bottom:96px}
 .px.ly.pg.p3d345-support>.pbd>*,
 .px.ly.pg.p3d345-terms>.pbd>*{min-width:0;width:100%}
 .px.p3d345-support .nm,.px.p3d345-terms .nm{
  white-space:normal;overflow-wrap:anywhere}
 .px.ly.pg.p3d345-support .p3d345-send,
 .px.ly.pg.p3d345-terms .p3d345-send{position:static}
}
/* Step421E1 (Batch E P1): Support + Terms landscape
   two-column (design), DONE in a sticky footer bar with
   a scrim (never floating over legal text), SEND lime
   only when the form is valid. */
.p3d421-cols{display:flex;flex-direction:column;gap:14px;width:100%}
.p3d421-main,.p3d421-side{display:contents}
.px.p3d345-terms .p3d421-cols{display:grid;gap:14px;
 grid-template-areas:"tabs" "legal" "facts" "note" "done"}
.px.p3d345-terms .p3d421-tabs{grid-area:tabs}
.px.p3d345-terms .p3d421-main>*{grid-area:legal}
.px.p3d345-terms .p3d421-facts{grid-area:facts}
.px.p3d345-terms .p3d421-note{grid-area:note}
.p3d421-donebar{grid-area:done;position:sticky;bottom:0;z-index:3;
 padding:12px 0 calc(10px + env(safe-area-inset-bottom,0px));
 background:linear-gradient(180deg,rgba(5,6,5,0),#070a07 38%)}
.px .p3d345-send:not([disabled]){background:linear-gradient(
 180deg,#d8ff8a,#c6ff5a 45%,#9be22d);color:#0b0f05;opacity:1}
.px .p3d345-send[disabled]{background:#1a211a;color:#7f887a;
 border:1px solid #283528;opacity:1;box-shadow:none}
@media (min-width:700px){
 .px.ly.pg.p3d345-support>.pbd,
 .px.ly.pg.p3d345-terms>.pbd{width:min(880px,100%);
  padding-bottom:20px}
 .p3d421-cols{display:grid;grid-template-columns:
  minmax(0,1fr) minmax(0,1fr);gap:14px;align-items:start}
 .px.p3d345-terms .p3d421-cols{grid-template-areas:none}
 .p3d421-main,.p3d421-side{display:flex;flex-direction:column;
  gap:12px;min-width:0}
 .px.p3d345-terms .p3d421-main>*,
 .px.p3d345-terms .p3d421-tabs,
 .px.p3d345-terms .p3d421-facts,
 .px.p3d345-terms .p3d421-note{order:0}
 .p3d421-donebar{position:sticky;bottom:0;z-index:3;
  padding:10px 0 6px;background:linear-gradient(180deg,
  rgba(5,6,5,0),#070a07 38%)}
 .px.p3d345-support .p3d345-textarea{min-height:84px}
 .px.p3d345-support .p3d345-row{min-height:44px}
}
/* Step421Loop recheck fixes.
   Terms portrait: the sticky DONE bar floated over
   section 4 (scrim is transparent at its top edge).
   Design has the CTA below the card, so portrait now
   gives the legal card its own scroll region and DONE
   sits in flow under facts/note, always visible.
   Blocked landscape: READ TERMS / BACK sat below the
   dock under the verdict; actions move to the right
   column under the rows card (design L), three across,
   note under the verdict. */
@media (max-width:699px){
 .px.ly.pg.p3d345-terms>.pbd{overflow:hidden;
  padding-bottom:12px}
 .px.p3d345-terms .p3d421-cols{flex:1;min-height:0;
  grid-template-rows:auto minmax(0,1fr) auto auto auto;
  gap:10px}
 .px.p3d345-terms .p3d421-main>*{min-height:0;
  overflow-y:auto}
 .px.p3d345-terms .p3d421-facts{padding:10px 14px;gap:4px}
 .px.p3d345-terms .p3d421-facts .p3d345-row{
  min-height:40px}
 .px.p3d345-terms .p3d421-note{margin:0}
 .px.p3d345-terms .p3d421-donebar{position:static;
  padding:0;background:none}
}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d345-blocked .p3d345-blocked-card .p3d345-row{
  min-height:28px}
 /* Step426C: PRACTICE full-width row, terms+lobby
    second row (design stacked buttons); 3-across
    wrapped READ TERMS AND PRIVACY onto two lines. */
 .px.p3d345-blocked .p3d345-actions{grid-column:2;
  grid-row:2;flex-direction:row;flex-wrap:wrap;gap:8px}
 .px.p3d345-blocked .p3d345-actions>*{flex:1 1 0;
  min-width:0;min-height:46px;padding:4px 6px;
  white-space:normal;text-align:center;font-size:13px;
  line-height:1.15}
 .px.p3d345-blocked .p3d345-actions>.p3d345-practice{
  flex:1 1 100%}
 .px.p3d345-blocked>.pbd>.t.sm.m{grid-column:1;grid-row:2}
}
/* Terms landscape: same float, DONE sticky over the
   note/facts foot. Static DONE in the side column,
   compact facts so tabs+facts+note+DONE fit 420px. */
/* Step454E: landscape legal text scrolled the whole
   page while portrait scrolled the card, so rotating
   mid-read threw the reader back to the top (probe:
   card 350 -> page 0). Same card scroller both ways:
   the element keeps its scrollTop across rotation,
   and tabs/facts/DONE stay in view. */
@media (min-width:700px){
 .px.ly.pg.p3d345-terms>.pbd{overflow:hidden}
 .px.p3d345-terms .p3d421-cols{flex:1;min-height:0;
  grid-template-rows:minmax(0,1fr);align-items:stretch}
 .px.p3d345-terms .p3d421-main{min-height:0}
 .px.p3d345-terms .p3d421-main>*{flex:1;min-height:0;
  overflow-y:auto}
}
@media (min-width:700px) and (max-height:560px){
 .px.p3d345-terms .p3d421-side{gap:8px}
 .px.p3d345-terms .p3d421-facts{padding:10px 14px;gap:2px}
 .px.p3d345-terms .p3d421-facts .p3d345-row{
  min-height:38px}
 .px.p3d345-terms .p3d421-note{margin:0;font-size:11.5px;
  line-height:1.35}
 .px.p3d345-terms .p3d421-donebar{position:static;
  padding:0;background:none}
 .px.p3d345-terms .p3d421-donebar .p3d345-send{
  min-height:44px}
}
/* Step426E cycle3 (FinalSupportP/L, FinalTermsP/L):
   design titles upright (not the italic .h), section
   heads small grey caps, support category pitch 48px
   (was 56+10 gap = 66, card 76px taller than design),
   SEND pinned to the foot in portrait (design lime
   y785-829/844; live sat 761-808/912 with blank below). */
.px.p3d345-support .ptitle>.h,
.px.p3d345-terms .ptitle>.h{font-style:normal}
.px.p3d345-support .sec .h{font:700 11px/1 "Barlow",
 sans-serif;letter-spacing:.14em;text-transform:uppercase;
 color:#a9b2a2;font-style:normal}
/* Step430E cycle4: Step428 italic .h sheet made every
   RemainingScreens section head (Account Email/This
   device/Delete, Blocked, Terms facts) a large italic
   display line; Claude boards draw small straight grey
   caps labels. Page titles stay italic 28P/24L. */
#app .px.p3d345-page .sec .h{font:700 11px/1 "Barlow",sans-serif;
 letter-spacing:.14em;text-transform:uppercase;
 color:#a9b2a2;font-style:normal!important}
#app .px.p3d345-page .p3d345-card--danger .sec .h{color:#ff7a7a}
#app .px.p3d345-page .sec::after{display:none}
.px.p3d345-support .sec::after{display:none}
.px.p3d345-support .p3d345-card{gap:2px;padding:12px 16px}
.px.p3d345-support .p3d345-row{min-height:48px}
.px.p3d345-support .p3d345-note{display:flex;gap:8px;
 align-items:flex-start;font-size:12.5px}
.px.p3d345-support .p3d345-note-icon{flex:none;width:15px;
 height:17px;margin-top:1px;position:relative;
 background:#c6ff5a;clip-path:polygon(50% 0,100% 16%,
 100% 55%,50% 100%,0 55%,0 16%)}
.px.p3d345-support .p3d345-note-icon i{position:absolute;
 inset:2px;background:#070a07;clip-path:polygon(50% 0,
 100% 16%,100% 55%,50% 100%,0 55%,0 16%)}
@media (max-width:699px){
 .px.p3d345-support .p3d421-cols{flex:1;min-height:0}
 .px.p3d345-support .p3d345-send{margin-top:auto}
}
@media (min-width:700px){
 .px.p3d345-support .p3d345-row{min-height:44px}
}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d345-support .p3d345-card{padding:10px 14px}
 .px.p3d345-support .p3d345-row{min-height:40px}
}
/* Step496 other-pages audit (FinalTermsP): back-row-only
   page, design back 46x46 at (16,14) and the title one
   line at (72,24) 26 tall. The shared 28px title wrapped
   TERMS AND / PRIVACY over two lines (68 tall), pushing
   the back button down to y25. */
.px.p3d345-terms .ptitle > .h{font-size:23px;
 line-height:1.15;white-space:nowrap;min-width:0;
 overflow:hidden;text-overflow:ellipsis}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d345-terms .ptitle > .h{font-size:21px}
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

/** Shared page plumbing, same shape as TrustViews.TrustPage. */
class RemainingPage {

    constructor({ doc, title, onBack, onWallet,
        onNotifications = null, topBar = true,
        escapeBack = true }) {
        this.doc = doc;
        this.onBack = onBack;
        this.element = null;
        this.bodyEl = null;
        this.backButton = null;
        if (!doc) return;
        ensureTrustStyle(doc);
        ensureStyle(doc);
        this._page = protoPage(doc, {
            title,
            onBack: () => {
                if (typeof this.onBack === "function") {
                    this.onBack();
                }
            },
            onWallet: typeof onWallet === "function"
                ? onWallet : null,
            onNotifications:
                typeof onNotifications === "function"
                    ? onNotifications : null,
            topBar
        });
        this.element = this._page.root;
        this.element.className += " p3d-trust-page p3d345-page";
        this.backButton = this._page.backButton;
        this.bodyEl = this._page.body;

        // Step444E cycle15: Escape was Back on Settings/
        // FairPlay/install sheet but dead on Help/Report/
        // Account/Support/Terms - same key, same job, on
        // every task page. Never while typing (a draft
        // must not vanish), only while on screen, and a
        // subclass hook may consume it first (Account
        // disarms its delete confirm instead of leaving).
        if (escapeBack && doc &&
                typeof doc.addEventListener === "function") {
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
                if (typeof this._escapeConsumed === "function" &&
                    this._escapeConsumed()) return;
                this.onBack();
            };
            doc.addEventListener("keydown", this._onEscape);
        }
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    setBalances(balances = {}) {
        if (this._page) this._page.setBalances(balances);
    }

    _el(tag, className, text) {
        return pel(this.doc, tag, className, text);
    }

    _clear() {
        clearNode(this.bodyEl);
    }

    _status(text, tone = "") {
        const node = this._el("p",
            "p3d345-status" + (tone ? ` p3d345-status--${tone}` : ""),
            text);
        node.setAttribute("role",
            tone === "bad" ? "alert" : "status");
        node.setAttribute("aria-live", "polite");
        return node;
    }

    _row(title, sub, right = null, onClick = null) {
        const row = this._el(onClick ? "button" : "div",
            "p3d345-row");
        if (onClick) {
            row.type = "button";
            row.addEventListener("click", onClick);
        }
        const words = this._el("span", "p3d345-grow");
        words.appendChild(this._el("span", "nm", title));
        if (sub) {
            words.appendChild(this._el("span", "t sm m", sub));
        }
        row.appendChild(words);
        if (right) row.appendChild(right);
        else if (onClick) {
            row.appendChild(this._el("span", null, "›"));
        }
        return row;
    }

    _chip(text, tone = "") {
        return this._el("span",
            "p3d345-chip" + (tone ? ` p3d345-chip--${tone}` : ""),
            text);
    }

}

// ============================================================
// ACCOUNT (FinalAccountP/L)
// ============================================================

export class AccountView extends RemainingPage {

    /**
     * @param {object} options
     * @param {Function} [options.getAccount] - () =>
     *   { username, email, emailVerified } server/session
     *   values; any field may be null and is then not shown
     *   as a fact.
     * @param {Function} [options.onChangeEmail] - existing
     *   verify/change-email flow.
     * @param {Function} [options.onChangePassword] - existing
     *   forgot/reset flow (emailed link).
     * @param {Function} [options.onSignOut]
     * @param {Function} [options.onTerms]
     * @param {Function} [options.onDeleteAccountRequest] -
     *   async () => { ok } filing the Step 409 request;
     *   without it the button stays disabled and honest
     */
    constructor(options = {}) {
        super({ doc: options.doc, title: "Account",
            onBack: options.onBack, onWallet: options.onWallet,
            onNotifications: options.onNotifications });
        if (this.element) this.element.className += " p3d345-account";
        this.getAccount = options.getAccount || null;
        this.onChangeEmail = options.onChangeEmail || null;
        this.onChangePassword = options.onChangePassword || null;
        this.onSignOut = options.onSignOut || null;
        this.onTerms = options.onTerms || null;
        this.onDeleteAccountRequest =
            options.onDeleteAccountRequest || null;
        // "idle" | "confirm" | "sending" | "sent" | "error"
        this.deleteState = "idle";
        if (this.doc) this.refresh();
    }

    refresh() {
        if (!this.bodyEl) return;
        this._clear();
        let account = {};
        try {
            account = (typeof this.getAccount === "function"
                ? this.getAccount() : null) || {};
        } catch { account = {}; }
        const username = typeof account.username === "string" &&
            account.username.trim()
            ? account.username.trim() : null;
        const email = typeof account.email === "string" &&
            account.email.includes("@") ? account.email : null;

        const emailCard = this._el("div", "p3d345-card p3d345-email-card");
        emailCard.appendChild(protoSec(this.doc, "Email"));
        if (email) {
            const row = this._el("div", "p3d345-row");
            const words = this._el("span", "p3d345-grow");
            words.appendChild(this._el("span", "nm",
                maskEmailLine(email)));
            words.appendChild(this._el("span", "t sm m",
                // Step455E: withdrawals are off in beta.
                "A confirmed email protects your account. " +
                "Withdrawals are off in this beta."));
            row.appendChild(words);
            if (account.emailVerified === true) {
                row.appendChild(this._chip("CONFIRMED", "ok"));
            } else if (account.emailVerified === false) {
                row.appendChild(this._chip("NOT CONFIRMED",
                    "paused"));
            }
            emailCard.appendChild(row);
        } else {
            emailCard.appendChild(this._el("p", "t sm m",
                "Your email is not shown on this device. " +
                "Sign in again to see it here."));
        }
        if (typeof this.onChangeEmail === "function") {
            emailCard.appendChild(this._row("Change email",
                "We send a code to the new address",
                null, () => this.onChangeEmail()));
        }
        if (typeof this.onChangePassword === "function") {
            emailCard.appendChild(this._row("Change password",
                "We email you a link that works once",
                null, () => this.onChangePassword()));
        }
        this.bodyEl.appendChild(emailCard);

        const device = this._el("div", "p3d345-card p3d345-device-card");
        device.appendChild(protoSec(this.doc, "This device"));
        const signOut = protoButton(this.doc, "SIGN OUT",
            "s q p3d345-signout", () => {
                if (typeof this.onSignOut === "function") {
                    this.onSignOut();
                }
            });
        signOut.disabled =
            typeof this.onSignOut !== "function";
        device.appendChild(this._row(
            username ? `Signed in as ${username}` : "Signed in",
            "Your balance and matches stay on the server",
            signOut));
        this.bodyEl.appendChild(device);

        const danger = this._el("div",
            "p3d345-card p3d345-card--danger");
        danger.appendChild(protoSec(this.doc, "Delete account"));
        danger.appendChild(this._el("p", "t sm m",
            "Sending the request does not delete anything " +
            "by itself: staff check for a balance or an " +
            "open match and confirm with you first. Or " +
            "ask through Message support in the app."));
        if (this.deleteState === "sent") {
            danger.appendChild(this._status(
                "Delete request sent. Your account is not " +
                "deleted yet - watch for our confirmation.",
                "ok"));
        } else if (this.deleteState === "error") {
            danger.appendChild(this._status(
                "Couldn't send the request. Check your " +
                "connection and try again.", "bad"));
        } else if (this.deleteState === "confirm") {
            danger.appendChild(this._status(
                "Send a delete request for this account? " +
                "This does not delete it straight away."));
        }
        const actions = this._el("div", "p3d345-actions");
        const wired = typeof this.onDeleteAccountRequest ===
            "function";
        const label = !wired ? "DELETE ACCOUNT · SOON"
            : this.deleteState === "confirm"
                ? "YES, SEND DELETE REQUEST"
                : this.deleteState === "sending"
                    ? "SENDING\u2026"
                    : this.deleteState === "sent"
                        ? "DELETE REQUEST SENT"
                        : "REQUEST ACCOUNT DELETION";
        const del = protoButton(this.doc, label,
            "s d p3d345-delete", wired ? () => this._deleteTap()
                : null);
        del.disabled = !wired ||
            this.deleteState === "sending" ||
            this.deleteState === "sent";
        if (del.disabled) {
            del.setAttribute("aria-disabled", "true");
        }
        actions.appendChild(del);
        if (this.deleteState === "confirm") {
            actions.appendChild(protoButton(this.doc,
                "KEEP MY ACCOUNT", "s p3d345-delete-cancel",
                () => {
                    this.deleteState = "idle";
                    this.refresh();
                }));
        }
        danger.appendChild(actions);
        if (typeof this.onTerms === "function") {
            danger.appendChild(protoButton(this.doc,
                "TERMS AND PRIVACY",
                "p3d345-terms p3d345-terms-link",
                () => this.onTerms()));
        }
        this.bodyEl.appendChild(danger);
    }

    /** Step444E: Escape disarms the delete confirm
     *  first; only a second Escape leaves the page. */
    _escapeConsumed() {
        if (this.deleteState !== "confirm") return false;
        this.deleteState = "idle";
        this.refresh();
        return true;
    }

    /** Two taps: arm, then file the request. Never deletes. */
    async _deleteTap() {
        if (this.deleteState === "idle" ||
            this.deleteState === "error") {
            this.deleteState = "confirm";
            this.refresh();
            return;
        }
        if (this.deleteState !== "confirm") return;
        this.deleteState = "sending";
        // Step443E: account switched while the request was
        // in flight - the new account was told ITS delete
        // request was sent. Only report the result to the
        // account that asked.
        const identity = () => {
            try {
                const a = typeof this.getAccount === "function"
                    ? this.getAccount() : null;
                return a ? `${a.username || ""}|${a.email || ""}`
                    : null;
            } catch { return null; }
        };
        const askedBy = identity();
        this.refresh();
        let result = null;
        try {
            result = await this.onDeleteAccountRequest();
        } catch { result = null; }
        if (askedBy !== null && identity() !== askedBy) {
            this.deleteState = "idle";
            this.refresh();
            return;
        }
        this.deleteState = result && result.ok === true
            ? "sent" : "error";
        this.refresh();
    }

}

/** "j••••@gmail.com" - first letter only, never the address. */
export function maskEmailLine(email) {
    const at = String(email || "").indexOf("@");
    if (at < 1) return "••••";
    return `${String(email)[0]}•••••${String(email).slice(at)}`;
}

// ============================================================
// MESSAGE SUPPORT (FinalSupportP/L)
// ============================================================

/**
 * Design rows mapped to the problem-report backend's five
 * categories (079). There is no shop category, so a shop
 * purchase files as "other" - the words still reach staff.
 * A match problem belongs on Report (match attached), so
 * that row is a door, not a category.
 */
export const SUPPORT_CATEGORIES = Object.freeze([
    Object.freeze({ id: "payment",
        label: "Deposits or withdrawals \u00b7 SOON" }),
    Object.freeze({ id: "account",
        label: "My account or signing in" }),
    Object.freeze({ id: "other",
        label: "A purchase from the shop" }),
    Object.freeze({ id: "other",
        label: "Something else" })
]);

export const SUPPORT_MESSAGE_MAX = 1000;

export function validateSupport({ category, message } = {}) {
    if (!SUPPORT_CATEGORIES.some((c) => c.id === category)) {
        return "Choose what it is about.";
    }
    const text = typeof message === "string" ? message.trim() : "";
    if (!text) return "Tell us what happened.";
    if (text.length > SUPPORT_MESSAGE_MAX) {
        return `Keep it under ${SUPPORT_MESSAGE_MAX} characters.`;
    }
    return null;
}

export class SupportView extends RemainingPage {

    constructor(options = {}) {
        super({ doc: options.doc, title: "Message support",
            onBack: options.onBack, onWallet: options.onWallet,
            onNotifications: options.onNotifications });
        if (this.element) this.element.className += " p3d345-support";
        this.supportClient = options.supportClient || null;
        this.onReportMatch = options.onReportMatch || null;
        this.category = null;
        // Step441E: two rows share backend id "other" (shop /
        // something else) - the chosen ROW is tracked too, or
        // staff cannot tell them apart and a refresh checked
        // both rows at once.
        this._categoryEntry = null;
        this._draft = "";
        this._busy = false;
        if (this.doc) this.refresh();
    }

    refresh() {
        if (!this.bodyEl) return;
        this._clear();
        this._sent = false;

        // Step421E1: categories left, form right in
        // landscape; one column portrait (display:contents).
        const cols = this._el("div", "p3d421-cols");
        const main = this._el("div", "p3d421-main");
        const side = this._el("div", "p3d421-side");
        cols.append(main, side);
        this.bodyEl.appendChild(cols);

        const card = this._el("div", "p3d345-card");
        card.appendChild(protoSec(this.doc, "What is it about"));
        // Step436E: radios had no radiogroup, all were
        // Tab stops and arrows did nothing.
        card.setAttribute("role", "radiogroup");
        card.setAttribute("aria-label", "What is it about");
        this._categoryRows = SUPPORT_CATEGORIES.map((entry) => {
            const radio = this._el("span", "p3d345-radio");
            radio.setAttribute("aria-hidden", "true");
            const row = this._el("button", "p3d345-row");
            row.type = "button";
            row.setAttribute("role", "radio");
            const chosenEntry = this._categoryEntry ||
                SUPPORT_CATEGORIES.find(
                    (c) => c.id === this.category);
            row.setAttribute("aria-checked",
                String(entry === chosenEntry));
            row.tabIndex = entry === chosenEntry ||
                (!this.category &&
                    entry === SUPPORT_CATEGORIES[0]) ? 0 : -1;
            if (entry === chosenEntry) {
                radio.className = "p3d345-radio on";
            }
            row.setAttribute("data-category", entry.id);
            row.append(radio, this._el("span", "nm", entry.label));
            row.addEventListener("click", () => {
                this.category = entry.id;
                this._categoryEntry = entry;
                this._paintCategories(entry);
                this._paintSend();
            });
            row.addEventListener("keydown", (event) => {
                const k = event && event.key;
                if (k !== "ArrowDown" && k !== "ArrowUp" &&
                        k !== "ArrowRight" && k !== "ArrowLeft" &&
                        k !== "Home" && k !== "End") return;
                event.preventDefault?.();
                const rows = this._categoryRows || [];
                const at = rows.findIndex(
                    (r) => r.entry === entry);
                const next = k === "Home" ? rows[0]
                    : k === "End" ? rows[rows.length - 1]
                    : rows[(at + (k === "ArrowDown" ||
                        k === "ArrowRight" ? 1 : -1) +
                        rows.length) % rows.length];
                if (!next) return;
                this.category = next.entry.id;
                this._categoryEntry = next.entry;
                this._paintCategories(next.entry);
                this._paintSend();
                next.row.focus?.();
            });
            card.appendChild(row);
            return { entry, row, radio };
        });
        main.appendChild(card);

        if (typeof this.onReportMatch === "function") {
            const matchCard = this._el("div", "p3d345-card");
            matchCard.appendChild(this._row("About a match?",
                "Report it from Match history, so the match " +
                "is attached", null,
                () => this.onReportMatch()));
            side.appendChild(matchCard);
        }

        this._message = this._el("textarea",
            "in p3d345-textarea p3d-trust__textarea");
        this._message.setAttribute("placeholder",
            "Tell us what happened");
        this._message.setAttribute("aria-label",
            "Tell us what happened");
        this._message.setAttribute("maxlength",
            String(SUPPORT_MESSAGE_MAX));
        // Step441E: a refresh (leaving and returning) wiped
        // the typed draft; keep it until sent.
        this._message.value = this._draft || "";
        this._message.addEventListener("input", () => {
            this._draft = String(this._message.value || "");
            this._paintSend();
        });
        side.appendChild(this._message);

        this._errorEl = this._el("p", "p3d345-error", "");
        this._errorEl.setAttribute("role", "alert");
        this._errorEl.setAttribute("aria-live", "polite");
        side.appendChild(this._errorEl);

        // Step426E: design shield beside the never-send
        // note (FinalSupportP/L), CSS clip-path shield -
        // no emoji glyph (pinned no-markup rule).
        const note = this._el("p", "t sm m p3d345-note");
        const shield = this._el("span", "p3d345-note-icon");
        shield.setAttribute("aria-hidden", "true");
        shield.appendChild(this._el("i"));
        note.appendChild(shield);
        note.appendChild(this._el("span", null,
            "Never send a password or a wallet key. " +
            "We won't ask for one."));
        side.appendChild(note);

        this._statusEl = this._status("");
        side.appendChild(this._statusEl);

        this._send = protoButton(this.doc, "SEND MESSAGE",
            "p p3d345-send", () => this.submit());
        side.appendChild(this._send);
        this._paintSend();
    }

    _paintCategories(chosen) {
        for (const { entry, row, radio } of this._categoryRows) {
            const on = entry === chosen;
            radio.className = "p3d345-radio" + (on ? " on" : "");
            row.setAttribute("aria-checked", String(on));
            row.tabIndex = on ? 0 : -1;
        }
    }

    _composed(message) {
        const entry = this._categoryEntry;
        return entry &&
                SUPPORT_CATEGORIES.filter(
                    (c) => c.id === entry.id).length > 1
            ? `${entry.label}\n${message}` : message;
    }

    _paintSend() {
        if (!this._send) return;
        const raw = this._message ? this._message.value : "";
        const problem = validateSupport({
            category: this.category,
            message: raw
        });
        // Step443E: SEND lit up for a 990-char shop message
        // whose label prefix pushes it over the server
        // bound - the refusal only appeared after tapping.
        // Name the overage while typing, keep SEND off.
        const composed = this._composed(
            String(raw || "").trim());
        const over = composed.length - SUPPORT_MESSAGE_MAX;
        if (!problem && over > 0 && this._errorEl) {
            this._errorEl.textContent =
                `That is ${over} character${over === 1 ? "" : "s"} ` +
                "too long for this topic - shorten it a little.";
        } else if (over <= 0 && this._errorEl &&
                /too long for this topic/.test(
                    this._errorEl.textContent || "")) {
            this._errorEl.textContent = "";
        }
        this._send.disabled = this._busy || Boolean(problem) ||
            over > 0;
        this._send.setAttribute?.("aria-disabled",
            String(this._send.disabled));
        this._send.className = "b p p3d345-send" +
            (this._send.disabled ? "" : " p3d421-send--valid");
    }

    async submit() {
        if (this._busy) return false;
        const message = this._message
            ? String(this._message.value || "").trim() : "";
        const problem = validateSupport(
            { category: this.category, message });
        if (problem) {
            this._errorEl.textContent = problem;
            if (this._message) {
                this._message.setAttribute("aria-invalid",
                    "true");
            }
            return false;
        }
        this._errorEl.textContent = "";
        if (this._message) {
            this._message.removeAttribute?.("aria-invalid");
        }
        if (!this.supportClient ||
            typeof this.supportClient.reportProblem !==
                "function") {
            this._setStatus(
                "Support is not available just now. " +
                "Try again in a moment.", "bad");
            return false;
        }
        // Step441E: rows sharing a backend id carry their
        // label in the message, like Report's reason line,
        // so staff see "shop" vs "something else".
        const composed = this._composed(message);
        // Step442E: the label prefix rides inside the
        // server's 1000-char bound, so a 990-char shop
        // message composed to 1015 and was rejected with a
        // generic failure. Name the real limit here, send
        // nothing, keep the draft.
        if (composed.length > SUPPORT_MESSAGE_MAX) {
            const over = composed.length - SUPPORT_MESSAGE_MAX;
            this._errorEl.textContent =
                `That is ${over} character${over === 1 ? "" : "s"} ` +
                `too long for this topic - shorten it a little.`;
            if (this._message) {
                this._message.setAttribute("aria-invalid",
                    "true");
            }
            return false;
        }
        this._busy = true;
        this._paintSend();
        try {
            const result = await this.supportClient
                .reportProblem({ category: this.category,
                    message: composed });
            if (result && result.ok) {
                this._sent = true;
                this._setStatus(
                    "Message sent. Staff can see it under " +
                    "your reports.", "ok");
                // Step443E: leaving + returning during the
                // send and typing a NEW draft - the success
                // of the old message wiped the new draft.
                // Only clear what was actually sent.
                if ((this._draft || "").trim() === message) {
                    if (this._message) this._message.value = "";
                    this._draft = "";
                }
                return true;
            }
            this._setStatus(result && result.reason ===
                "RATE_LIMITED"
                ? "Too many messages just now. Wait a bit " +
                    "and try again."
                : "Your message could not be sent just now. " +
                    "Please try again in a moment.", "bad");
            return false;
        } catch {
            this._setStatus(
                "Couldn't reach the server. Check your " +
                "connection and try again.", "bad");
            return false;
        } finally {
            this._busy = false;
            this._paintSend();
            // Step453E: disabling the focused SEND during
            // the send dropped focus to BODY, and success
            // clears the draft so SEND stays disabled.
            // Only reclaim focus that was actually lost.
            const active = this.doc &&
                this.doc.activeElement;
            if (!active || active === this.doc.body ||
                    (active === this._send &&
                        this._send.disabled)) {
                const target = this._send &&
                        !this._send.disabled
                    ? this._send : this._message;
                if (target && typeof target.focus ===
                        "function") target.focus();
            }
        }
    }

    _setStatus(text, tone) {
        if (!this._statusEl) return;
        this._statusEl.textContent = text;
        this._statusEl.className = "p3d345-status" +
            (tone ? ` p3d345-status--${tone}` : "");
        this._statusEl.setAttribute("role",
            tone === "bad" ? "alert" : "status");
    }

}

// ============================================================
// BLOCKED - PAID PLAY REFUSED (FinalBlockedP/L)
// ============================================================

/** The honest staging state, row for row. */
export const BLOCKED_ROWS = Object.freeze([
    Object.freeze({ label: "Paid matches and knockouts",
        state: "Paused", tone: "paused" }),
    Object.freeze({ label: "Deposits · SOON",
        state: "Paused", tone: "paused" }),
    Object.freeze({ label: "Withdrawals · SOON",
        state: "Paused", tone: "paused" }),
    Object.freeze({ label: "Free practice",
        state: "Open", tone: "ok" }),
    Object.freeze({ label: "Friendly games and watching",
        state: "Open", tone: "ok" })
]);

export class BlockedView extends RemainingPage {

    constructor(options = {}) {
        // Step449E cycle17: title said "Play for USDT" while
        // money is OFF and the page itself says paid play is
        // paused - honest-beta heading now matches the body.
        super({ doc: options.doc, title: "Paid play paused",
            onBack: options.onBack, onWallet: options.onWallet,
            onNotifications: options.onNotifications });
        if (this.element) this.element.className += " p3d345-blocked";
        this.chatClient = options.chatClient || null;
        this.onPractice = options.onPractice || null;
        this.onTerms = options.onTerms || null;
        this.onLobby = options.onLobby || null;
        if (this.doc) this.refresh();
    }

    async refresh() {
        if (!this.bodyEl) return;
        this._clear();

        const verdict = this._el("div", "p3d345-verdict");
        const disc = this._el("div", "p3d345-disc", "▤");
        disc.setAttribute("aria-hidden", "true");
        verdict.appendChild(disc);
        verdict.appendChild(this._el("div", "h",
            "PAID PLAY IS PAUSED"));
        verdict.appendChild(this._el("p", "t m",
            "This is the staging game: deposits and payouts " +
            "are off, so paid matches wait. Nothing about " +
            "your account is blocked."));
        this.bodyEl.appendChild(verdict);

        const card = this._el("div",
            "p3d345-card p3d345-blocked-card");
        for (const entry of BLOCKED_ROWS) {
            card.appendChild(this._row(entry.label, null,
                this._el("span", "p3d345-state" +
                    (entry.tone === "ok"
                        ? " p3d345-state--ok" : ""),
                    entry.state)));
        }
        this.bodyEl.appendChild(card);

        const actions = this._el("div",
            "p3d345-actions p3d345-actions--stack");
        if (typeof this.onPractice === "function") {
            actions.appendChild(protoButton(this.doc,
                "PLAY FREE PRACTICE", "l p3d345-practice",
                () => this.onPractice()));
        }
        if (typeof this.onTerms === "function") {
            actions.appendChild(protoButton(this.doc,
                "READ TERMS AND PRIVACY", "s p3d345-terms",
                () => this.onTerms()));
        }
        if (typeof this.onLobby === "function") {
            actions.appendChild(protoButton(this.doc,
                "BACK TO THE LOBBY", "s p3d345-lobby",
                () => this.onLobby()));
        }
        if (actions.children.length) {
            this.bodyEl.appendChild(actions);
        }
        this.bodyEl.appendChild(this._el("p",
            "t sm m p3d345-blocked-note",
            "The server decides this. It covers deposits, " +
            "withdrawals, match entries and knockout " +
            "entries alike."));

        // The real block list (chat blocks). Blocking hides
        // chat; it does not stop matchmaking or challenges.
        const blocksCard = this._el("div", "p3d345-card");
        blocksCard.appendChild(protoSec(this.doc,
            "People you blocked"));
        blocksCard.appendChild(this._el("p", "t sm m",
            "Blocking hides a player's chat. It does not " +
            "stop matchmaking or challenges."));
        this._blocksEl = this._el("div", "p3d345-blocks");
        blocksCard.appendChild(this._blocksEl);
        this.bodyEl.appendChild(blocksCard);
        await this._loadBlocks();
    }

    // Step453E: unblock re-render destroyed the focused
    // UNBLOCK and dropped focus to BODY. Land on the next
    // UNBLOCK, else TRY AGAIN, else the page Back.
    _restoreBlockFocus() {
        try {
            const q = (sel) => this.element &&
                typeof this.element.querySelector ===
                    "function"
                ? this.element.querySelector(sel) : null;
            const back = this.element &&
                typeof this.element.querySelectorAll ===
                    "function"
                ? [...this.element.querySelectorAll("button")]
                    .find((b) => /^BACK$/.test(
                        (b.textContent || "").trim()))
                : null;
            const target = q(".p3d345-unblock:not([disabled])") ||
                q(".p3d345-retry") || back;
            if (target && typeof target.focus ===
                    "function") target.focus();
        } catch { /* best-effort */ }
    }

    async _loadBlocks(restoreFocus = false) {
        if (!this._blocksEl) return;
        // Step443E: overlapping refreshes (leave/return,
        // two unblocks) both appended to the newest list
        // element - every blocked player listed twice.
        const gen = (this._blocksGen =
            (this._blocksGen || 0) + 1);
        const host = this._blocksEl;
        clearNode(host);
        if (!this.chatClient ||
            typeof this.chatClient.listBlocks !== "function") {
            host.appendChild(this._status(
                "Your block list is not available just now.",
                "bad"));
            if (restoreFocus) this._restoreBlockFocus();
            return;
        }
        let result = null;
        try {
            result = await this.chatClient.listBlocks();
        } catch { result = null; }
        if (gen !== this._blocksGen) return; // newer load won
        const blocks = result && result.ok &&
            Array.isArray(result.blocks)
            ? result.blocks.filter((b) => b &&
                typeof b.username === "string" && b.username)
            : null;
        if (!blocks) {
            host.appendChild(this._status(
                "Couldn't load your block list. " +
                "Check your connection and try again.", "bad"));
            host.appendChild(protoButton(this.doc,
                "TRY AGAIN", "s p3d345-retry",
                () => this._loadBlocks()));
            if (restoreFocus) this._restoreBlockFocus();
            return;
        }
        if (!blocks.length) {
            host.appendChild(protoEmpty(this.doc,
                "crest", "Nobody blocked",
                "Players you block in chat are listed here."));
            if (restoreFocus) this._restoreBlockFocus();
            return;
        }
        for (const block of blocks) {
            const unblock = protoButton(this.doc, "UNBLOCK",
                "s p3d345-unblock", async () => {
                    unblock.disabled = true;
                    try {
                        await this.chatClient
                            .unblockUser(block.username);
                    } catch { /* reload shows the truth */ }
                    await this._loadBlocks(true);
                });
            host.appendChild(this._row(
                block.username, "Chat hidden", unblock));
        }
        if (restoreFocus) this._restoreBlockFocus();
    }

}

// ============================================================
// TERMS AND PRIVACY (FinalTermsP/L)
// ============================================================

/** Beta terms (Step445C), mirrored in public/terms.html.
 * Honest beta wording only: demo, money OFF, no cash
 * value, 18+, contact via in-app Message support. No
 * entity, address, mailbox or jurisdiction is invented;
 * remaining Sir/legal fills live in
 * docs/LEGAL_BETA_FILLS_STEP445C.md, not user-facing. */
export const TERMS_SECTIONS = Object.freeze([
    ["1. Beta status: sandbox test only",
        "This is a beta/staging service. Sandbox test deposits are open. Deposits are OFF and payouts are OFF for real money: no real-money play is offered, and any sandbox test funds, demo balance, coin, credit or prize has no cash value and cannot be withdrawn, exchanged or transferred for money. Do not send real crypto to a sandbox address. Real-money play, if it ever opens, will need updated terms published in the app and accepted by you before any real deposit; nothing in this beta text promises that it will open."],
    ["2. Who may play: age and place",
        "You must be at least 18 years old to use this beta, or older where the law where you live requires a higher age. Because real money is off, this beta does not offer real-money play in any country or region. Do not use a VPN or false details to get around an age or place restriction that applies to you. Ticking the 18+ box when you create an account is your declaration that you meet the age requirement."],
    ["3. Your account",
        "One account per person. Keep your sign-in details safe; activity under your account is your responsibility. Tell us through Message support in the app at once if you think someone else is using your account. We may suspend or close an account that breaks these beta terms, and we will say why unless the law stops us. You can ask us to review a suspension or closure through Message support."],
    ["4. Matches, entries and test balances",
        "In beta matches, any entry, pot, prize or fee shown is in sandbox test funds or demo balance only and moves no real money. The exact test entry and test prize are shown before you enter. The server runs every shot and decides the result. If a match is cancelled or void under the game rules (for example both players disconnect and do not return within 120 seconds), test entries are returned and no test fee is taken. Practice against a labelled computer opponent is free and moves no money; computer opponents are never placed undisclosed in paid matches, and there are no real-money paid matches while real money is off."],
    ["5. Fair play",
        "Play fairly. You must not cheat, use exploits or bugs for advantage, use automated tools or bots to play for you except where the game itself provides and labels them, collude with another player, play against yourself on a second account, interfere with another player's game, or try to disrupt or gain unauthorised access to the service. We keep server records of matches and may void a match, remove a demo prize, or suspend or close accounts where these rules are broken. You can ask for a review through Message support."],
    ["6. Responsible play",
        "Real money is off in this beta, so you cannot deposit or lose real money here. Sandbox test deposits use test funds with no cash value; do not send real crypto to a sandbox address. Limits and time check still help you manage play: lowering a deposit limit applies at once, and raising or removing one waits 24 hours. A time check reminds you how long you have been playing. You can ask to be excluded from play for a set period through Message support (self-exclusion request); staff action the request and confirm it, and an exclusion cannot be ended early. If play stops feeling like a game, take a break and consider contacting a responsible-play help organisation in your country."],
    ["7. Deposits, withdrawals and refunds",
        "Sandbox test deposits are open in this beta. Deposits are OFF and payouts are OFF for real money: there is nothing real to withdraw or refund, and sandbox test funds and demo balances have no cash value. Do not send real crypto to a sandbox address, and do not send money to anyone claiming they can unlock real deposits, withdrawals or prizes for this beta. If real-money play ever opens, the payment provider, fees, limits, withdrawal checks and refunds rules will be stated in updated terms before any real deposit is accepted."],
    ["8. Identity, KYC and anti-money-laundering checks",
        "While real money is off, we do not ask for payment or identity documents for sandbox test or demo play, and you should not send identity documents through chat or support. We may still ask you to confirm account details to protect your account or investigate abuse, and we may refuse or close an account where information is false. Any KYC and anti-money-laundering checks needed for real-money play would be explained in updated terms and privacy information before real deposits open."],
    ["9. Chat and conduct",
        "Be respectful. Do not harass, threaten or abuse other players, and do not post spam, scams, personal data of others, or unlawful content. We may remove content and suspend or close accounts for conduct that breaks this section. Blocking a player hides their chat; it does not stop matchmaking."],
    ["10. Closing or deleting your account",
        "You can request account deletion in Account settings or through Message support in the app. Sending a request does not delete the account by itself: staff check for open matches or legal holds, then confirm with you. Some records may be kept after deletion where the law or accounting requires it (see Privacy)."],
    ["11. Availability, content and liability",
        "The beta service may change, be interrupted or be unavailable; features may be added, changed or removed, and demo progress or balances may be reset during testing. The game, its name, artwork and sounds belong to their respective owners; using the service gives you no ownership or licence to copy or redistribute them. To the extent the law allows, the beta is provided as-is and we are not liable for loss of demo balance, progress or access during beta testing. Nothing in these beta terms limits rights the law does not allow to be limited."],
    ["12. Changes and contact",
        "We may update these beta terms when the game changes; material changes will be announced in the app before they apply, and the current version will be published at /terms.html. Questions about these beta terms: use Message support in the app. There is no published support mailbox or postal address for this beta, so do not send account or payment details to an address someone else gives you. Full text at /terms.html."]
].map(([title, body]) => Object.freeze({ title, body })));


/** Beta privacy (Step445C), mirrored in
 * public/privacy.html. Same honesty rule as terms. */
export const PRIVACY_SECTIONS = Object.freeze([
    ["1. Who is responsible for your data",
        "This beta is run as a staging service. Sandbox test deposits are open, payouts are off and real money is off; test funds have no cash value and you must not send real crypto to a sandbox address. We have not published a separate privacy mailbox for the beta: questions about this policy or your data go through Message support in the app, from the account concerned where possible. If real-money play ever opens, updated privacy information naming the responsible operator and privacy contact will be published before real deposits are accepted."],
    ["2. Information we collect",
        "Account: username, email address, password hash, age declaration (18+ tick and when), and sign-in provider identifiers if you use Google or Facebook sign-in (basic profile only; we never receive that password). Gameplay: matches, results, ratings, leaderboard entries, friends, chat and reports, and sandbox test/demo wallet balances and ledger entries. Technical: IP address, device/browser information and server logs. Support: messages you send us. While payouts and real money are off, we do not collect payment card numbers, bank details or identity documents for sandbox test or demo play, and you should not send them through chat or support."],
    ["3. How we use it",
        "To create and run your account and matches; to operate demo balances, entries and prizes; to enforce fair play, age restrictions and responsible-play limits; to answer support requests; to keep the service secure and fix faults; and to meet legal duties that apply to us. We use your information only for those purposes: running the service you asked to use, keeping it secure and fair, answering you, and meeting those legal duties. We do not sell your personal information and do not use it for third-party advertising."],
    ["4. Who we share it with",
        "Only as needed to run the service: the hosting and infrastructure providers that run the app and its database; sign-in providers you choose (Google/Facebook, under their own policies); and authorities where the law requires it. While real money is off, no real-money payment or identity-check provider receives your data for sandbox test or demo play; the sandbox deposit provider processes test-deposit requests only. Other players see your username (masked as first 3 characters plus ### in match contexts), avatar, ratings and match results."],
    ["5. How long we keep it",
        "Account and gameplay data while your account is active. After a deletion request is completed, data is deleted or anonymised except records we must keep for security, legal or accounting reasons. Support, chat, match and server-log records are kept only as long as needed for safety, dispute handling, security and fixing faults, then deleted or anonymised. Sandbox test funds and demo balances have no cash value and are not money owed to you after deletion."],
    ["6. Your rights and deleting your account",
        "You may ask to access, correct or delete your personal data, or object to or restrict some uses, through Message support in the app or the delete request in Account settings. Sending a request does not delete anything by itself; staff check identity, open matches and legal holds, then confirm once deletion is done. We will answer as promptly as we reasonably can and tell you if we need more information to verify the account."],
    ["7. Children",
        "This service is for adults only (18+, or higher where local law requires). We do not knowingly collect personal information from anyone under that age; if you believe a minor has an account, tell us through Message support in the app and we will close it and delete its data."],
    ["8. Security and storage on your device",
        "We use HTTPS, hashed passwords and access controls, but no internet service can guarantee complete security; keep your password and sign-in accounts safe. The app stores sign-in, preference and gameplay-display data on your device (local storage / session storage) so you stay signed in and your settings are remembered; we do not use that storage for third-party advertising. The app contains first-party launch-event hooks that send nothing unless an analytics endpoint is configured; no third-party analytics or advertising tracker is used in this beta, and this policy will be updated before any analytics collector is switched on."],
    ["9. Transfers, changes and contact",
        "Because this is an online beta, your data is processed on the servers that host the app and its database, which may be in a different country from you. We share data only as described in section 4. We may update this policy when the game changes; material changes will be announced in the app and the current version published at /privacy.html. Questions about this policy or your data: use Message support in the app. There is no published privacy mailbox for this beta."]
].map(([title, body]) => Object.freeze({ title, body })));

export class TermsPrivacyView extends RemainingPage {

    constructor(options = {}) {
        super({ doc: options.doc, title: "Terms and privacy",
            onBack: options.onBack, onWallet: options.onWallet,
            topBar: false });
        if (this.element) this.element.className += " p3d345-terms";
        this._tab = "terms";
        if (this.doc) this.refresh();
    }

    refresh(tab) {
        if (tab === "terms" || tab === "privacy") {
            this._tab = tab;
        }
        if (!this.bodyEl) return;
        // Step444E: switching Terms<->Privacy threw away
        // the reader's place (scroll 400 -> 0). Keep one
        // scroll position per tab and restore it.
        if (this._legalEl && this._renderedTab) {
            (this._legalScroll ||= {})[this._renderedTab] =
                this._legalEl.scrollTop || 0;
        }
        this._clear();

        // Step421E1: sections left, tabs/facts/DONE right
        // in landscape; portrait order tabs, sections,
        // facts, DONE bar (CSS order + display:contents).
        const cols = this._el("div", "p3d421-cols");
        const main = this._el("div", "p3d421-main");
        const side = this._el("div", "p3d421-side");
        cols.append(main, side);
        this.bodyEl.appendChild(cols);

        const tabs = this._el("div",
            "p3d345-tabs p3d421-tabs");
        tabs.setAttribute("role", "tablist");
        this._tabButtons = {};
        for (const [id, label] of [["terms", "Terms"],
            ["privacy", "Privacy"]]) {
            const tab = this._el("button",
                "p3d345-tab" + (this._tab === id ? " on" : ""),
                label);
            tab.type = "button";
            tab.setAttribute("role", "tab");
            tab.setAttribute("aria-selected",
                String(this._tab === id));
            // Step435E cycle9: tablist pattern was half
            // built - both tabs in Tab order, no arrow
            // keys, no panel link. Roving tabindex +
            // Left/Right/Home/End, focus follows.
            tab.setAttribute("id", `p3d345-tab-${id}`);
            tab.setAttribute("aria-controls",
                "p3d345-legal-panel");
            tab.tabIndex = this._tab === id ? 0 : -1;
            tab.addEventListener("click", () => {
                // Step436E: Enter/click re-render dropped
                // focus to BODY (arrows already refocus).
                const hadFocus = this.doc &&
                    this.doc.activeElement === tab;
                this._tab = id;
                this.refresh();
                if (hadFocus) {
                    this._tabButtons?.[id]?.focus?.();
                }
            });
            tab.addEventListener("keydown", (event) => {
                const ids = ["terms", "privacy"];
                const at = ids.indexOf(id);
                let next = null;
                if (event.key === "ArrowRight") {
                    next = ids[(at + 1) % ids.length];
                } else if (event.key === "ArrowLeft") {
                    next = ids[(at + ids.length - 1) %
                        ids.length];
                } else if (event.key === "Home") {
                    next = ids[0];
                } else if (event.key === "End") {
                    next = ids[ids.length - 1];
                }
                if (!next) return;
                event.preventDefault?.();
                this._tab = next;
                this.refresh();
                this._tabButtons?.[next]?.focus?.();
            });
            this._tabButtons[id] = tab;
            tabs.appendChild(tab);
        }
        side.appendChild(tabs);

        const facts = this._el("div",
            "p3d345-card p3d421-facts");
        facts.appendChild(protoSec(this.doc, "At the table"));
        facts.appendChild(this._row("Lost connection",
            "The table is held for 120 seconds while you " +
            "come back", this._chip("120s", "ok")));
        facts.appendChild(this._row("Opponent names",
            "Shown masked in match contexts: first 3 " +
            "characters plus ###", this._chip("abc###")));
        facts.appendChild(this._row("Money in staging",
            "Sandbox test deposits are open; payouts " +
            "and real money are off; test funds have " +
            "no cash value. Do not send real crypto " +
            "to a sandbox address.",
            this._chip("SANDBOX", "paused")));
        side.appendChild(facts);

        const legal = this._el("div",
            "p3d345-card p3d345-legal");
        legal.setAttribute("role", "tabpanel");
        legal.setAttribute("id", "p3d345-legal-panel");
        legal.setAttribute("aria-labelledby",
            `p3d345-tab-${this._tab}`);
        legal.tabIndex = 0;
        const sections = this._tab === "terms"
            ? TERMS_SECTIONS : PRIVACY_SECTIONS;
        for (const section of sections) {
            const node = this._el("section");
            node.appendChild(this._el("h2", null, section.title));
            node.appendChild(this._el("p", null, section.body));
            legal.appendChild(node);
        }
        main.appendChild(legal);
        this._legalEl = legal;
        this._renderedTab = this._tab;
        legal.scrollTop =
            (this._legalScroll || {})[this._tab] || 0;

        side.appendChild(this._el("p", "t sm m p3d421-note",
            this._tab === "terms"
                ? "Terms of Use \u2014 beta terms. " +
                    "Sandbox test deposits are open; " +
                    "payouts and real money are off and " +
                    "test funds have no cash value. " +
                    "Full text at /terms.html."
                : "Privacy Policy \u2014 beta demo. " +
                    "Questions go through Message " +
                    "support in the app. " +
                    "Full text at /privacy.html."));
        const done = protoButton(this.doc, "DONE",
            "l p3d345-send", () => {
                if (typeof this.onBack === "function") {
                    this.onBack();
                }
            });
        const doneBar = this._el("div", "p3d421-donebar");
        doneBar.appendChild(done);
        side.appendChild(doneBar);
    }

}

export default {
    AccountView, SupportView, BlockedView, TermsPrivacyView
};
