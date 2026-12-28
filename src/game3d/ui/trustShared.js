// ============================================================
// TRUST SHARED STYLE + FORMAT (Step 261, backlog A11 phase 5)
// ============================================================
//
// The style sheet and design formatters shared by the five
// lazy Trust pages (TrustViews.js) and the eager
// ReconnectOverlay (ReconnectOverlay.js). This module stays
// in the entry chunk: the overlay must paint the instant a
// connection drops, so its CSS and prize formatter cannot
// wait behind the pages' lazy chunk. The page-only CSS
// rules ride along in the same sheet (one style element,
// exactly as the single-module build injected it) - they
// are a few hundred bytes and splitting the sheet would
// risk cascade/order drift for no real saving.

const STYLE_ID = "p3d-trust-style";

// Supplements over the .px sheet: 44px touch targets for this
// file's own controls (the prototype buttons shrink below
// that at landscape fit sizes), form chips, recent-form
// squares and the reconnect card. Colours are the theme's.
const CSS = `
/* Step 293 (2026-12-22): dead trust chips/chip/counter removed (form-chip tones kept: dynamic); provably selector-only in production, no dynamic construction. */
.px .p3d-trust__btn { min-height: 44px; }
#app .px.p3d-trust-page .sec > .h { font-family: var(--fb) !important;
  font-style: normal !important; font-weight: 700; font-size: 11px;
  letter-spacing: .14em; text-transform: uppercase;
  color: var(--mu); }
.px .p3d-trust__row { min-height: 44px; width: 100%;
  text-align: left; }
.px button.p3d-trust__row { cursor: pointer; }
.px .p3d-trust__textarea { min-height: 44px; height: 8em;
  width: 100%; }
.px .p3d-trust__form { display: flex; gap: .4em;
  flex-wrap: wrap; }
.px .p3d-trust__form-chip { width: 2.6em; height: 2.6em;
  display: grid; place-items: center;
  font: 800 1.5em/1 var(--fc);
  clip-path: polygon(.5em 0,100% 0,100% calc(100% - .5em),
    calc(100% - .5em) 100%,0 100%,0 .5em); }
.px .p3d-trust__form-chip--w { background: var(--li);
  color: var(--ink); }
.px .p3d-trust__form-chip--l {
  background: rgba(237,239,232,.12); color: var(--mu); }
.px .p3d-trust__report-msg { overflow-wrap: anywhere;
  white-space: pre-wrap; }
.px .p3d-trust__match-id { overflow-wrap: anywhere; }
/* Page roots carry .px themselves, so the theme's
   descendant .ly rules do not reach them; each proto page
   positions its own root (Clubs/Friends pattern). */
.px.ly.pg.p3d-trust-page { position: absolute; inset: 0;
  display: flex; flex-direction: column; }
.px.ly.pg.p3d-trust-page > .pbd { flex: 1; min-height: 0;
  overflow-y: auto; padding-bottom: 2.4em;
  scroll-padding-bottom: 2.4em; }
.px .p3d-trust__send, .px .p3d-trust__textarea {
  scroll-margin-bottom: 2.4em; }
.px.ly.ov.p3d-trust-reconnect { position: absolute;
  inset: 0; display: flex; align-items: center;
  justify-content: center; background: rgba(2,3,2,.74);
  z-index: 9600; }
.px.P.ly.ov.p3d-trust-reconnect { align-items: flex-end; }
.px.p3d-trust-reconnect .dlg { text-align: center;
  align-items: center; }
.px .p3d-trust__countdown { font: 800 4.6em/1 var(--fc);
  color: var(--li); letter-spacing: .04em; }
.px .p3d-trust__hero { align-items: center;
  text-align: center; }
.px .p3d-trust__hero .i { --s: 7em; }
.px .p3d-trust__steps { display: flex;
  flex-direction: column; gap: .9em; }
.px .p3d-trust__day { margin-top: .6em; }
.px .p3d-trust__detail { border: 1px solid var(--li); }
.px .p3d-trust__delta { font-size: 1.15em; }
.px .p3d-trust__faq-a { padding: .2em .2em .8em; }
.px .p3d-trust__subline { font-size: 1.1em; }
.px .p3d-trust__reason-row { display: flex; align-items: center;
  gap: .8em; width: 100%; min-height: 44px; text-align: left;
  padding: .4em .2em; border-top: 1px solid var(--ln);
  font: 600 1.35em/1.3 var(--fb); color: var(--tx); }
.px .p3d-trust__radio { flex: none; width: 1.4em; height: 1.4em;
  border-radius: 50%; border: 2px solid #3A4A3A;
  display: grid; place-items: center; }
.px .p3d-trust__radio.on { border-color: var(--li); }
.px .p3d-trust__radio.on::after { content: ""; width: .65em;
  height: .65em; border-radius: 50%; background: var(--li); }
.px .p3d-trust__benefit { display: flex; gap: .7em;
  align-items: flex-start; }
.px .p3d-trust__check { color: var(--li); flex: none; }
.px .p3d-trust__reconnect-lines { text-align: left;
  align-self: stretch; }
.px .p3d-trust__countdown-sub { color: var(--mu); }
.px.P.p3d-trust-add-home .pbd { justify-content: flex-end; }
.px.P.p3d-trust-add-home .p3d-trust__hero {
  border-bottom: 3px solid var(--li); }
/* Opponent reconnecting: gold banner over the table,
   table stays visible (no dim). Self: full overlay. */
.px.P.ly.ov.p3d-trust-reconnect--opponent,
.px.ly.ov.p3d-trust-reconnect--opponent {
  background: transparent; align-items: flex-start;
  justify-content: center; pointer-events: none;
  padding-top: max(10px, env(safe-area-inset-top)); }
.px.p3d-trust-reconnect--opponent .dlg {
  background: linear-gradient(180deg,#3a2f10,#171204);
  border: 1px solid #F3C649; color: #F3C649;
  width: min(92%, 44em); padding: 1em 1.4em; }
.px.p3d-trust-reconnect--opponent .p3d-trust__countdown {
  color: #F3C649; font-size: 2.6em; }
@media (prefers-reduced-motion: reduce) {
  .px.p3d-trust-page *, .px.p3d-trust-reconnect * {
    transition: none !important;
    animation: none !important; } }

/* Step328 BatchE: trust pages capped + two-column at
   landscape/wide (no ~1300px rows), rounded green,
   Install empty-top fixed, Reconnect centred card +
   spinner, OppAway bottom pill. 120s copy unchanged. */
.px.ly.pg.p3d-trust-page > .pbd { width:100%;
  max-width:1060px; margin:0 auto; }
.px .p3d-trust__form-chip { width:34px; height:30px;
  clip-path:none; border-radius:9px; font-size:15px; }
.px .p3d-trust__stat, .px .p3d-trust-page .st {
  border-radius:14px;
  background:linear-gradient(180deg,#161f16,#0d120d);
  border:1px solid #283528; }
.px .p3d-trust__shot-stats { grid-template-columns:1fr 1fr; }
.px .p3d-trust-page .li { border-radius:14px; }
.px .p3d-trust__all-matches { border-radius:14px;
  background:#0d120d; border:1px solid #283528;
  color:#eef1e8; box-shadow:none; }
@media (min-width:700px) {
  .px.ly.pg.p3d-trust-page > .pbd { display:grid;
    align-items:start;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    column-gap:18px; row-gap:12px; }
  .px.ly.pg.p3d-trust-page > .pbd > .sec,
  .px.ly.pg.p3d-trust-page > .pbd > .lst,
  .px.ly.pg.p3d-trust-page > .pbd > .emp,
  .px.ly.pg.p3d-trust-page > .pbd > .note,
  .px .p3d-trust__all-matches,
  .px .p3d-trust__window-note { grid-column:1 / -1; }
  .px .p3d-trust__faq, .px .p3d-trust__reports {
    display:grid;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    gap:8px; align-items:start; }
  .px .p3d-trust__list { display:flex;
    flex-direction:column; gap:6px; }
  .px .p3d-trust__list .li { min-height:52px;
    padding:.45em .8em; }
}
/* Install: card at the top, not pushed to the bottom. */
.px.P.p3d-trust-add-home .pbd { justify-content:flex-start; }
.px .p3d-trust__install, .px .p3d-trust__install-btn,
.px .p3d-trust__not-now, .px .p3d-trust__ask-note {
  width:100%; max-width:640px; margin-left:auto;
  margin-right:auto; }
.px .p3d-trust__install { border-radius:18px;
  background:linear-gradient(180deg,#161f16,#0d120d); }
.px .p3d-trust__install-btn { border-radius:14px; }
.px .p3d-trust__not-now.b { --f:transparent;
  --k:transparent; background:transparent;
  clip-path:none; border:0; box-shadow:none; color:#a9b2a2;
  text-decoration:underline; min-height:44px; }
.px .p3d-trust__not-now.b::before { display:none; }
.px .p3d-trust__ask-note { text-align:center; }
.px .p3d-trust__install .p3d-trust__benefit {
  align-self:stretch; text-align:left; }
.px .p3d-trust__form-card, .px .p3d-trust__worth {
  border-radius:16px;
  background:linear-gradient(180deg,#161f16,#0d120d); }
/* Step425C (FinalStatsP/L): PRACTICE sits right of the
   worth-practising words, not full-width under them. */
/* Step426C deeper: design PRACTICE is a dark quiet
   90x44 button right of the words (FinalStatsP x271),
   not a lime 150px block under them. */
.px .p3d-trust__worth{display:grid;column-gap:14px;
 grid-template-columns:minmax(0,1fr) auto;
 align-items:center}
.px .p3d-trust__worth>*{grid-column:1}
.px .p3d-trust__worth .p3d-trust__practice{
 grid-column:2;grid-row:1/span 3;align-self:center;
 width:auto;min-width:96px;min-height:44px;
 padding:0 16px;margin-top:0}
@media (min-width:700px) {
  .px.ly.pg.p3d-trust-add-home > .pbd {
    grid-template-areas:"hero install" "hero notnow"
      "hero note"; }
  .px .p3d-trust__install { grid-area:hero; }
  .px .p3d-trust__install-btn { grid-area:install; }
  .px .p3d-trust__not-now { grid-area:notnow; }
  .px .p3d-trust__ask-note { grid-area:note; }
}
/* Reconnect (self): centred card + spinner, dark outline
   TRY AGAIN (design), lime only on spinner/countdown. */
.px.ly.ov.p3d-trust-reconnect,
.px.P.ly.ov.p3d-trust-reconnect { align-items:center;
  justify-content:center; padding:16px; }
.px.p3d-trust-reconnect .dlg { width:min(440px,100%);
  border-radius:20px; clip-path:none;
  background:linear-gradient(180deg,#161f16,#0d120d);
  border:1px solid #283528; padding:22px; gap:14px; }
.px .p3d-trust__spinner { display:none; width:44px;
  height:44px; border-radius:50%; margin:0 auto;
  border:4px solid rgba(198,255,90,.22);
  border-top-color:#c6ff5a;
  animation:p3d-trust-spin 1s linear infinite; }
.px.p3d-trust-reconnect:not(.p3d-trust-reconnect--opponent)
  .p3d-trust__spinner { display:block; }
@keyframes p3d-trust-spin { to { transform:rotate(360deg); } }
.px .p3d-trust__reconnect-line::before { content:"\u2713  ";
  color:#c6ff5a; font-weight:800; }
.px.p3d-trust-reconnect .p3d-trust__retry.b {
  --f:#0d120d; --k:#3a4a3a; background:#0d120d;
  clip-path:none; border:1px solid #3a4a3a; color:#eef1e8;
  box-shadow:none; border-radius:14px; min-height:52px;
  font-size:16px; padding-bottom:0; }
.px.p3d-trust-reconnect .p3d-trust__retry.b::before {
  display:none; }
.px .p3d-trust__wifi, .px .p3d-trust__progress {
  display:none; }
/* OppAway: bottom pill, white sentence case, wifi icon,
   gold countdown right, gold progress along the bottom. */
.px.ly.ov.p3d-trust-reconnect--opponent,
.px.P.ly.ov.p3d-trust-reconnect--opponent {
  align-items:flex-end; justify-content:center;
  padding:0 12px max(18px, env(safe-area-inset-bottom)); }
.px.p3d-trust-reconnect--opponent .dlg {
  width:min(560px,100%); padding:12px 16px 14px;
  border-radius:16px; text-align:left; align-items:stretch;
  background:linear-gradient(180deg,#20291a,#0d120d);
  border:1px solid rgba(247,210,80,.55); color:#eef1e8;
  display:grid; column-gap:12px; row-gap:2px;
  grid-template-columns:auto minmax(0,1fr) auto;
  grid-template-areas:"wifi status count"
    "wifi status count" "bar bar bar"; }
.px.p3d-trust-reconnect--opponent .p3d-trust__wifi {
  display:grid; place-items:center; grid-area:wifi;
  color:#f7d250; }
.px.p3d-trust-reconnect--opponent .p3d-trust__status {
  grid-area:status; align-items:flex-start;
  text-align:left; gap:2px; }
.px.p3d-trust-reconnect--opponent
  .p3d-trust__reconnect-title {
  font:700 16px/1.25 var(--fb); text-transform:none;
  letter-spacing:0; color:#eef1e8; }
.px.p3d-trust-reconnect--opponent
  .p3d-trust__reconnect-body { font-size:13px;
  color:#a9b2a2; margin:0; }
.px.p3d-trust-reconnect--opponent .p3d-trust__count-row {
  grid-area:count; align-self:center; }
.px.p3d-trust-reconnect--opponent .p3d-trust__countdown {
  color:#f7d250; font-size:26px; line-height:1; }
.px.p3d-trust-reconnect--opponent .p3d-trust__progress {
  display:block; grid-area:bar; height:4px;
  border-radius:2px; background:rgba(247,210,80,.22);
  overflow:hidden; margin-top:8px; }
/* Step421F1: shorter self-reconnect card (design). */
.px.p3d-trust-reconnect:not(.p3d-trust-reconnect--opponent)
  .dlg{padding:16px 18px;gap:9px}
.px.p3d-trust-reconnect:not(.p3d-trust-reconnect--opponent)
  .p3d-trust__spinner{width:36px;height:36px}
.px.p3d-trust-reconnect:not(.p3d-trust-reconnect--opponent)
  .p3d-trust__countdown{font-size:3.1em}
.px.p3d-trust-reconnect:not(.p3d-trust-reconnect--opponent)
  .p3d-trust__reconnect-lines{gap:.35em!important;
  font-size:13.5px;line-height:1.4}
.px.p3d-trust-reconnect:not(.p3d-trust-reconnect--opponent)
  .p3d-trust__retry.b{min-height:48px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-trust-reconnect:not(.p3d-trust-reconnect--opponent)
   .dlg{width:min(620px,100%)}
}
.px .p3d-trust__progress-fill { display:block; height:100%;
  width:100%; background:#f7d250; border-radius:2px; }

/* Step341 trust/results batch: chrome.json task pages (no tab
   bar, main3d), design geometry r16 cards, 56px rows, 11px
   section labels, entrance + press motion. 120s kept. */
@keyframes p3d341-in { from { opacity:0; transform:translateY(8px); } }
.px.ly.pg.p3d-trust-page > .pbd > * { animation:p3d341-in .22s ease both; }
.px.ly.pg.p3d-trust-page > .pbd > *:nth-child(2) { animation-delay:.03s; }
.px.ly.pg.p3d-trust-page > .pbd > *:nth-child(3) { animation-delay:.06s; }
.px.ly.pg.p3d-trust-page > .pbd > *:nth-child(n+4) { animation-delay:.09s; }
.px .p3d-trust-page .li, .px .p3d-trust__stat,
.px .p3d-trust-page .st { border-radius:16px; }
.px .p3d-trust__row, .px .p3d-trust-page .li { min-height:56px; }
.px .p3d-trust-page .lb { font-size:11px; letter-spacing:.14em; }
.px .p3d-trust-page button { transition:transform .12s ease, filter .12s ease; }
.px .p3d-trust-page button:active { transform:scale(.985); }
.px .p3d-trust__send { position:sticky; bottom:14px; min-height:52px;
  border-radius:14px; z-index:3; }
.px .p3d-trust__textarea { border-radius:14px; }
.px .p3d-trust__detail { border-radius:16px; }
@media (prefers-reduced-motion: reduce) {
  .px.ly.pg.p3d-trust-page > .pbd > * { animation:none !important; }
  .px .p3d-trust-page button { transition:none !important; } }

/* Step341 GroupA: OppAway landscape pill top-centre (design),
   Reconnect landscape wider card. */
@media (min-width:700px) and (orientation:landscape) {
  .px.ly.ov.p3d-trust-reconnect--opponent {
    align-items:flex-start; padding-top:max(10px, env(safe-area-inset-top));
    padding-bottom:0; }
  .px.p3d-trust-reconnect:not(.p3d-trust-reconnect--opponent) .dlg {
    width:min(680px,100%); } }

/* Step353 batch6 (audit E): History split, Report 2-col
   (SEND unstick in L), Help grouped card + split, Stats
   polish, Install sheet. 120s/masking/honest-absent kept. */
.px .p3d-trust-page .lb{font-size:10.5px;letter-spacing:.14em;
 color:#a9b2a2;font-style:normal}
/* History */
.p3d-trust__history-split{display:flex;flex-direction:column;gap:14px;
 width:100%}
.p3d-trust__history-left{display:flex;flex-direction:column;gap:10px;
 min-width:0}
.px .p3d-trust-history .p3d-trust__list{display:flex;
 flex-direction:column;gap:0;border:1px solid #283528;
 border-radius:16px;padding:10px 14px;
 background:linear-gradient(180deg,#161f16,#0d120d)}
.px .p3d-trust-history .p3d-trust__day{margin:8px 0 4px}
.px .p3d-trust-history .p3d-trust__history-row{min-height:52px;
 padding:6px 8px;border-radius:12px;background:transparent;
 border:1px solid transparent}
.px .p3d-trust-history .p3d-trust__row--selected{
 border-color:#c6ff5a;background:rgba(198,255,90,.06)}
.px .p3d-trust__detail{border:1px solid #283528;border-radius:16px;
 padding:14px 13px;display:flex;flex-direction:column;gap:8px;
 background:linear-gradient(180deg,#161f16,#0d120d)}
.px .p3d-trust__kv{font-size:13px;color:#a9b2a2}
.px .p3d-trust__detail .p3d-trust__btn{flex:1;min-height:44px}
@media (min-width:700px){
 .px.ly.pg.p3d-trust-history>.pbd{display:block}
 .p3d-trust__history-split{display:grid;gap:14px;align-items:start;
  grid-template-columns:minmax(0,436fr) minmax(0,368fr)}
}
/* Report */
.p3d-trust__report-form{display:flex;flex-direction:column;gap:12px;
 width:100%}
.px .p3d-trust__match-card,.px .p3d-trust__reasons-card,
.px .p3d-trust__report-intro{border:1px solid #283528;
 border-radius:16px;padding:13px 14px;display:flex;
 flex-direction:column;gap:6px;
 background:linear-gradient(180deg,#161f16,#0d120d)}
.px .p3d-trust__reason-row{min-height:44px;padding:6px 2px;
 font-size:14px;border-top:0}
.px .p3d-trust__reason-row+.p3d-trust__reason-row{
 border-top:1px solid #1c261c}
.px .p3d-trust__radio{width:20px;height:20px}
.px .p3d-trust__textarea{height:79px;border-radius:14px;
 padding:12px 14px;font-size:14px;box-sizing:border-box}
.p3d-trust__report-note{display:flex;gap:10px;align-items:flex-start;
 font-size:12.5px;line-height:1.4;padding:0 4px;margin:0}
.p3d-trust__note-icon{color:#c6ff5a;flex:none}
.px .p3d-trust__send{position:sticky;bottom:14px;min-height:50px;
 z-index:3}
@media (min-width:700px){
 .px.ly.pg.p3d-trust-report>.pbd{display:block}
 .p3d-trust__report-form{display:grid;gap:10px 14px;
  align-items:start;grid-template-columns:minmax(0,421fr)
  minmax(0,383fr);grid-template-areas:"reasons about"
  "reasons area" "reasons note" "reasons send"
  "reasons status"}
 .p3d-trust__reasons-card{grid-area:reasons}
 .p3d-trust__match-card,.p3d-trust__report-intro{grid-area:about}
 .p3d-trust__textarea{grid-area:area}
 .p3d-trust__report-note{grid-area:note}
 .px .p3d-trust__send{grid-area:send;position:static;
  min-height:46px}
 .p3d-trust__status{grid-area:status}
 .px .p3d-trust__reason-row{min-height:38px}
}
/* Step425E cycle2 (FinalReportL): YOUR REPORTS toggle
   half-clipped at the 912x420 fold (bottom 434). Compact
   landscape rows/textarea/send so SEND + toggle both
   sit in the fold, design order kept. */
@media (orientation:landscape) and (max-height:560px){
 .px .p3d-trust__reason-row{min-height:31px;padding:3px 2px}
 .px .p3d-trust__match-card,.px .p3d-trust__reasons-card,
 .px .p3d-trust__report-intro{padding:10px 14px}
 .px .p3d-trust__textarea{height:56px}
 .px .p3d-trust__send{min-height:44px}
 .p3d-trust__report-form{gap:8px 14px}
 .px .p3d-trust__reports-toggle{min-height:38px;margin-top:0}
 .px.ly.pg.p3d-trust-report>.pbd{padding-top:6px;gap:8px}
}
/* Help */
.px .p3d-trust__faq,.px .p3d-trust__help-links{display:flex;
 flex-direction:column;gap:0;border:1px solid #283528;
 border-radius:16px;padding:6px 14px;
 background:linear-gradient(180deg,#161f16,#0d120d)}
.px .p3d-trust__faq .p3d-trust__row,
.px .p3d-trust__help-links .p3d-trust__row{min-height:49px;
 padding:10px 2px;background:transparent;border-radius:0;
 display:flex;align-items:center;gap:12px}
.px .p3d-trust__faq .p3d-trust__row+.p3d-trust__row,
.px .p3d-trust__faq .p3d-trust__faq-a+.p3d-trust__row,
.px .p3d-trust__help-links .p3d-trust__row+.p3d-trust__row{
 border-top:1px solid #1c261c}
.px .p3d-trust__faq-a{padding:2px 2px 14px;font-size:13.5px;
 line-height:1.5;margin:0}
.p3d-trust__chev{color:#a9b2a2;font-size:18px;flex:none}
.p3d-trust__help-icon{color:#c6ff5a;font-size:17px;flex:none;
 width:24px;text-align:center}
@media (min-width:700px){
 .px.ly.pg.p3d-trust-help>.pbd{display:grid;gap:10px 14px;
  align-items:start;grid-template-columns:minmax(0,458fr)
  minmax(0,346fr);grid-template-areas:"qlabel stucklabel"
  "faq links"}
 .p3d-trust__help-q-label{grid-area:qlabel}
 .p3d-trust__faq{grid-area:faq}
 .p3d-trust__help-stuck-label{grid-area:stucklabel}
 .p3d-trust__help-links{grid-area:links}
 .px .p3d-trust__faq{grid-template-columns:none}
 /* Step385D: generic .lst full-width rule made FAQ and
    links overlap in the same grid row at L/W. */
 .px.ly.pg.p3d-trust-help>.pbd>.lst{grid-column:auto}
}
/* Stats */
.px .p3d-trust__stat{padding:12px 13px;border-radius:16px}
.px .p3d-trust__stat-value{font:800 28px/1.05
 "Barlow Condensed",sans-serif;font-style:italic;color:#eef1e8}
.px .p3d-trust__delta{font-size:12.5px;color:#c6ff5a}
.px .p3d-trust__subline{font-size:11.5px}
.p3d-trust__form-head{display:flex;align-items:baseline;gap:10px;
 flex-wrap:wrap}
.px .p3d-trust__form{flex-wrap:nowrap;gap:4px}
.px .p3d-trust__form-chip{flex:1 1 0;width:auto;max-width:31px;
 height:26px;border-radius:7px;font-size:14px}
.px .p3d-trust__all-matches{text-align:left;min-height:52px;
 padding:0 16px;font-size:15px}
@media (min-width:700px){
 .px.ly.pg.p3d-trust-your-game>.pbd{display:grid;gap:12px 14px;
  align-items:start;grid-template-columns:minmax(0,1fr)
  minmax(0,1fr)}
 .px.ly.pg.p3d-trust-your-game>.pbd>.sec{grid-column:1/-1}
 .p3d-trust__shot-stats{grid-column:1;grid-row:2/span 3}
 .p3d-trust__form-card{grid-column:2;grid-row:2}
 .p3d-trust__worth{grid-column:2;grid-row:3}
 .px.ly.pg.p3d-trust-your-game>.pbd>.p3d-trust__all-matches{grid-column:2;grid-row:4}
 .px.ly.pg.p3d-trust-your-game>.pbd>.p3d-trust__window-note{grid-column:2;grid-row:5}
 .px .p3d-trust__worth .p3d-trust__practice{
  align-self:center;min-height:44px;padding:0 16px}
}
/* Install sheet over dimmed backdrop */
.px.ly.pg.p3d-trust-add-home{background:
 radial-gradient(90% 34% at 50% -4%,rgba(255,214,140,.10),
  rgba(255,214,140,0) 70%),rgba(3,4,3,.88)}
.px.ly.pg.p3d-trust-add-home>.pbd{display:flex;flex-direction:column;
 justify-content:flex-end;padding:0;max-width:none;width:100%}
.p3d-trust__sheet{background:linear-gradient(180deg,#161f16,#0d120d);
 border-top:1px solid #283528;border-radius:24px 24px 0 0;
 padding:22px 16px 20px;display:flex;flex-direction:column;gap:16px;
 box-shadow:0 -18px 50px rgba(0,0,0,.6)}
.p3d-trust__sheet-head{display:flex;gap:14px;align-items:flex-start}
.p3d-trust__sheet-icon{flex:none;width:54px;height:54px;
 border-radius:16px;background:#0a2e16;border:1px solid #283528;
 display:grid;place-items:center;overflow:hidden}
.p3d-trust__sheet-icon .i{--s:40px}
.px .p3d-trust__sheet-title{font:800 23px/1.05
 "Barlow Condensed",sans-serif;font-style:italic;
 text-transform:uppercase;color:#eef1e8}
.p3d-trust__sheet-words{display:flex;flex-direction:column;gap:12px}
.p3d-trust__sheet-actions{display:flex;flex-direction:column;gap:8px}
.px .p3d-trust__install-btn{min-height:50px;width:100%}
.px .p3d-trust__not-now.b{text-decoration:none;color:#eef1e8;
 min-height:44px;font-size:13.5px}
.px .p3d-trust__ask-note{text-align:center;font-size:11.5px;margin:0}
@media (min-width:700px){
 .px.ly.pg.p3d-trust-add-home>.pbd{justify-content:center;
  align-items:center;padding:16px}
 .p3d-trust__sheet{width:min(720px,100%);border-radius:24px;
  border:1px solid #283528;flex-direction:row;gap:24px;
  padding:24px}
 .p3d-trust__sheet-words{flex:1.2}
 .p3d-trust__sheet-actions{flex:1;justify-content:center}
}

.px .p3d-trust-history .li,.px .p3d-trust__faq .li,
.px .p3d-trust__help-links .li{background:transparent;
 border-color:transparent;box-shadow:none}
.px .p3d-trust-history .p3d-trust__row--selected{
 border-color:#c6ff5a;background:rgba(198,255,90,.06)}
.px .p3d-trust-page .sec::after{display:none}
.px .p3d-trust-your-game .sec .h,
.px .p3d-trust__form-head .sec .h{font:800 10.5px/1
 "Barlow Condensed",sans-serif;letter-spacing:.14em;
 text-transform:uppercase;color:#a9b2a2;font-style:normal}
.px .p3d-trust__all-matches{justify-content:flex-start}
/* Step431C FinalStatsP/L: 'Match history' sentence case, straight, ink */
#app .px .p3d-trust__all-matches{text-transform:none!important;font-style:normal!important;color:#eef1e8!important;letter-spacing:.01em}
.px.ly.pg.p3d-trust-add-home .pt{background:transparent;
 border-bottom:0}
.px.ly.pg.p3d-trust-add-home .ptitle .h{display:none}
/* Step421E1 (Batch E P1+P2): history detail buttons in
   view, reports toggle, install sheet over dimmed scene. */
.px .p3d-trust-history .p3d-trust__history-row{min-height:44px;
 padding:3px 8px}
.px .p3d-trust-history .p3d-trust__day{margin:5px 0 2px}
.px .p3d-trust__kv{line-height:1.35}
.px .p3d-trust__detail-meta{font-size:12px}
.px .p3d-trust-history .p3d-trust__list{padding:6px 12px}
.px .p3d-trust__detail{gap:4px;padding:10px 13px}
.px .p3d-trust__detail .p3d-trust__btn{min-height:40px}
.px .p3d-trust__detail-actions{position:sticky;bottom:0;
 padding-top:6px;background:linear-gradient(180deg,
 rgba(13,18,13,0),#0d120d 72%)}
.px .p3d-trust__reports-toggle{min-height:44px;width:100%;
 color:#a9b2a2}
.px.ly.pg.p3d-trust-add-home>.pbd{position:relative;overflow:hidden}
.p3d-trust__install-backdrop{position:absolute;inset:0;
 display:flex;flex-direction:column;align-items:center;
 justify-content:flex-start;gap:10px;padding:12% 20px 0;
 opacity:.38;filter:saturate(.7);pointer-events:none;
 background:radial-gradient(90% 40% at 50% 0%,
 rgba(255,214,140,.14),rgba(255,214,140,0) 70%)}
.p3d-trust__behind-verdict{font:italic 800 54px/1
 "Barlow Condensed",sans-serif;color:#f7d250;text-align:center}
.p3d-trust__behind-sub{font-size:14px;color:#d8dcd2}
.p3d-trust__behind-brand{font:italic 800 30px/1
 "Barlow Condensed",sans-serif;color:#eef1e8}
.p3d-trust__behind-felt{width:min(520px,86%);aspect-ratio:2/1;
 border-radius:18px;border:10px solid #3a2a18;
 background:radial-gradient(80% 90% at 50% 50%,#177a4c,#0a4d2e);
 display:flex;align-items:center;justify-content:center;gap:12px}
.p3d-trust__behind-felt i{width:22px;height:22px;border-radius:50%;
 background:#eef1e8;box-shadow:inset -4px -5px 8px rgba(0,0,0,.35)}
.p3d-trust__behind-felt i:nth-child(2){background:#f7d250}
.p3d-trust__behind-felt i:nth-child(3){background:#111}
.p3d-trust__behind-felt i:nth-child(4){background:#d8412f}
.p3d-trust__behind-felt i:nth-child(5){background:#7ac7ff}
.p3d-trust__behind-felt i:nth-child(6){background:#ff9d5c}
.p3d-trust__sheet{position:relative;z-index:1}
.p3d-trust__sheet-grab{align-self:center;width:44px;height:5px;
 border-radius:99px;background:#3a4a3a;margin:-8px 0 -6px}
@media (min-width:700px){
 .p3d-trust__install-backdrop{padding-top:4%}
 .p3d-trust__behind-verdict{font-size:44px}
 .p3d-trust__behind-felt{width:min(620px,70%)}
 .p3d-trust__sheet-grab{display:none}
}
.px .p3d-trust__match-card,.px .p3d-trust__reasons-card{
 clip-path:none}
.px .p3d-trust__match-card::before,
.px .p3d-trust__reasons-card::before{display:none}
.px .p3d-trust__detail{clip-path:none}
.px .p3d-trust__detail::before{display:none}
/* Step426E cycle3 (FinalHelpL/History/Report/Install):
   Help landscape withdrawal row clipped at the fold
   (bottom 438 at 912x420; design shows it fully) -
   compact FAQ rows/answer in short landscape only.
   History/Report titles upright like their boards
   (Help board title stays italic), Report section
   heads small grey caps, Install sheet title upright
   one line in landscape, Not now sentence case. */
.px.p3d-trust-history .ptitle>.h,
.px.p3d-trust-report .ptitle>.h{font-style:normal}
.px.p3d-trust-report .sec .h{font:700 11px/1 "Barlow",
 sans-serif;letter-spacing:.14em;text-transform:uppercase;
 color:#a9b2a2;font-style:normal}
/* Step430E cycle4: section heads are straight small
   caps labels on every trust board; Step428 italic .h
   sheet must not italicise them (titles stay italic). */
#app .px.p3d-trust-page .sec .h{font:700 11px/1 "Barlow",
 sans-serif;letter-spacing:.14em;text-transform:uppercase;
 color:#a9b2a2;font-style:normal!important}
.px.p3d-trust-report .sec::after{display:none}
.px .h.p3d-trust__sheet-title{font-style:normal}
.px .p3d-trust__not-now.b{text-transform:none;
 font:600 14px/1 "Barlow",sans-serif;font-style:normal}
@media (min-width:700px){
 .px .h.p3d-trust__sheet-title{font-size:20px;white-space:nowrap}
}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-trust-help .p3d-trust__faq .p3d-trust__row,
 .px.p3d-trust-help .p3d-trust__help-links .p3d-trust__row{
  min-height:42px;padding:6px 2px}
 .px.p3d-trust-help .p3d-trust__faq-a{
  padding:0 2px 8px;font-size:13px;line-height:1.42}
 .px.ly.pg.p3d-trust-help>.pbd{padding-top:6px;gap:6px 14px}
}

/* Step426B OppAway landscape: Claude pill is small and
   top-centre (cards stay visible); ours was 560 wide and
   covered both player cards. */
@media (min-width:700px) and (orientation:landscape){
 .px.p3d-trust-reconnect--opponent .dlg{width:min(320px,40vw);padding:8px 14px 10px}
 .px.p3d-trust-reconnect--opponent .p3d-trust__countdown{font-size:20px}
 .px.p3d-trust-reconnect--opponent .p3d-trust__progress{margin-top:5px}
}

/* Step441C cycle12 (FinalStatsP/L): AVERAGE SHOT TIME
   wrapped to 2 lines vs design 1, stretching its card
   row. Stat labels one line, tighter tracking. */
.px .p3d-trust__stat .lb{white-space:nowrap;
 letter-spacing:.07em;font-size:11px}

/* Step442C cycle13 (FinalStatsL): window-note second
   line clipped at the fold. Compact L stat pitch so
   the footnote shows whole. */
@media (orientation:landscape) and (max-height:560px){
 .px.ly.pg.p3d-trust-your-game>.pbd{gap:8px 14px}
 .px .p3d-trust__stat{padding:9px 12px}
 .px .p3d-trust__all-matches{min-height:44px}
}

/* Step460J (Sir, phone): the install sheet could outgrow
   a short phone - at 320x640 the iOS sheet was 623px in
   a 640px viewport and its icon/title clipped off the
   top (the body is overflow:hidden, flex-end), and at
   844x390 the snooze note clipped at the bottom. The
   sheet now caps to its body and scrolls inside itself,
   and compacts on short screens. Tall phone portrait
   and PC geometry are unchanged. */
.p3d-trust__sheet{max-height:100%;overflow-y:auto;
 overscroll-behavior:contain;scrollbar-width:none}
.p3d-trust__sheet::-webkit-scrollbar{display:none}
.p3d-trust__sheet-head{min-width:0}
.p3d-trust__sheet-titles{min-width:0}
@media (max-height:700px){
 .p3d-trust__sheet{padding:16px 16px
  max(16px,env(safe-area-inset-bottom));gap:10px}
 .p3d-trust__sheet-words{gap:8px}
 .p3d-trust__sheet-icon{width:46px;height:46px;
  border-radius:14px}
 .p3d-trust__sheet-icon .i{--s:34px}
 .px .p3d-trust__sheet-title{font-size:20px}
 .px .p3d-trust__install-btn{min-height:48px}
}
`;

export function ensureTrustStyle(doc) {
    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.body).appendChild(style);
}

/** "24 Aug 2026" - short, local, never a raw timestamp. */
export function formatPlayedDate(value) {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, {
        day: "numeric", month: "short", year: "numeric"
    });
}

/** "18:04" - design row time, 24-hour. */
export function formatPlayedTime(value) {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString(undefined, {
        hour: "2-digit", minute: "2-digit", hour12: false
    });
}

/**
 * Design money format: "+0.80", "\u22122.00", "0.00" - two
 * decimals, a real minus sign, USDT only when asked. Extra
 * precision is kept (never rounded away) when the units
 * carry it: 1.234567 stays 1.234567.
 */
export function formatDesignUnits(units, options = {}) {
    if (!Number.isFinite(units)) return "\u2014";
    const abs = Math.abs(Math.trunc(units));
    const whole = Math.floor(abs / 1_000_000);
    let fraction = String(abs % 1_000_000)
        .padStart(6, "0").replace(/0+$/, "");
    if (fraction.length < 2) fraction = fraction.padEnd(2, "0");
    const prefix = units < 0 ? "\u2212"
        : (options.sign && units > 0 ? "+" : "");
    return `${prefix}${whole}.${fraction}` +
        (options.usdt ? " USDT" : "");
}

/** Short match reference for design meta lines. */
export function shortMatchId(matchId) {
    if (matchId === null || matchId === undefined) return "";
    const text = String(matchId);
    return text.length > 8 ? text.slice(0, 8) : text;
}

/** "6 min 40 s" between two stamps, or "" when unknown. */
export function formatMatchDuration(startedAt, playedAt) {
    const start = startedAt
        ? new Date(startedAt).getTime() : NaN;
    const end = playedAt ? new Date(playedAt).getTime() : NaN;
    const ms = end - start;
    if (!Number.isFinite(ms) || ms < 0 ||
        ms > 3 * 60 * 60 * 1000) {
        return "";
    }
    const total = Math.round(ms / 1000);
    return `${Math.floor(total / 60)} min ` +
        `${String(total % 60).padStart(2, "0")} s`;
}
