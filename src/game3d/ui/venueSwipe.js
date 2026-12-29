// ============================================================
// VENUE SWIPE (Step 223c, Sir: "venue change option not
// understandable - highlight it")
// ============================================================
// The play-setup venue step used to be one full-width card
// with two small grey chevrons and a progress bar: nothing
// said the venue could change at all. This module carries
// the swipe affordance that replaces it:
//
//   * prev/next venue cards peek in at both edges (name +
//     entry visible, so the doubling stakes read at a
//     glance and the next venue is literally in view),
//   * big lime Prev/Next arrows over the peeks,
//   * 16 dots (active = lime pill) under the track,
//   * a lime "Swipe to change venue" pill, with a one-time
//     nudge animation of the track the first time the step
//     is ever shown (localStorage), never under
//     prefers-reduced-motion,
//   * drag/touch swipe, wheel and keyboard arrows, all
//     wired in ProtoPopups._scr_play_setup.
//
// Tokens are the Final design's (FinalVenuesP/L): lime
// #C6FF5A on #070A07, text #EEF1E8 / #D7DDD0, border
// #2A362A, track #283528, gold #F7D250 for entry, Barlow
// Condensed headings / Barlow body (protoTheme --fc/--fb).
// Sizes are em so the proto fit scaling carries them.

export const VENUE_SWIPE_HINT_KEY =
    "8ballx.venueSwipeHintSeen.v1";

/** Drag distance (px) that commits a venue change. */
export const VENUE_SWIPE_THRESHOLD_PX = 42;

/** Accumulated wheel delta that commits a venue change. */
export const VENUE_WHEEL_THRESHOLD = 48;

/**
 * Track transform at rest. Five cards render (far-prev,
 * prev, current, next, far-next) so a slide never shows
 * an empty edge: cards are 72% wide with a .8em gap, the
 * current card starts at 144%+1.6em, so shifting by
 * -130%-1.6em centres it at 14%-86% and leaves a ~11%
 * peek of each neighbour at the edges.
 */
export const VENUE_TRACK_TRANSFORM =
    "translateX(calc(-130% - 1.6em))";

/** Track transform while dragging / sliding by dx px. */
export function venueTrackTransform(dxPx = 0) {
    const dx = Number.isFinite(dxPx) ? Math.round(dxPx) : 0;
    return dx === 0
        ? VENUE_TRACK_TRANSFORM
        : `translateX(calc(-130% - 1.6em + ${dx}px))`;
}

/** Wrap an index into [0, count). Count 0/1 pins to 0. */
export function wrapVenueIndex(index, count) {
    if (!Number.isInteger(count) || count <= 1) return 0;
    const i = Number.isInteger(index) ? index : 0;
    return ((i % count) + count) % count;
}

/**
 * Step committed by a finished drag: swipe left (dx
 * negative) goes to the NEXT venue, swipe right to the
 * previous, a short drag snaps back (0).
 */
export function venueDragStep(dxPx,
    threshold = VENUE_SWIPE_THRESHOLD_PX) {
    if (!Number.isFinite(dxPx)) return 0;
    if (dxPx <= -threshold) return 1;
    if (dxPx >= threshold) return -1;
    return 0;
}

/**
 * Fold one wheel event into the accumulator. Wheel
 * down/right (positive) is the next venue. Returns the
 * step to take (0 until the threshold is crossed, then
 * the accumulator resets so one flick = one venue).
 */
export function venueWheelStep(accumulated, delta,
    threshold = VENUE_WHEEL_THRESHOLD) {
    if (!Number.isFinite(delta) || delta === 0) {
        return { step: 0, accumulated: accumulated || 0 };
    }
    const acc = (Number.isFinite(accumulated)
        ? accumulated : 0) + delta;
    if (acc >= threshold) return { step: 1, accumulated: 0 };
    if (acc <= -threshold) return { step: -1, accumulated: 0 };
    return { step: 0, accumulated: acc };
}

/** True when the one-time hint was already shown. */
export function venueHintSeen(storage) {
    try {
        return Boolean(storage &&
            storage.getItem(VENUE_SWIPE_HINT_KEY));
    } catch {
        return false;
    }
}

/** Remember the hint was shown; storage may refuse. */
export function markVenueHintSeen(storage) {
    try {
        if (storage) {
            storage.setItem(VENUE_SWIPE_HINT_KEY, "1");
        }
    } catch { /* private mode: hint may repeat, harmless */ }
}

/** localStorage if reachable, else null (never throws). */
export function venueHintStorage() {
    try {
        return globalThis.localStorage || null;
    } catch {
        return null;
    }
}

/** prefers-reduced-motion, guarded for Node/fake DOMs. */
export function venueReducedMotion(win = globalThis) {
    try {
        return Boolean(win &&
            typeof win.matchMedia === "function" &&
            win.matchMedia(
                "(prefers-reduced-motion: reduce)").matches);
    } catch {
        return false;
    }
}

export const VENUE_SWIPE_CSS = `
.px .vs-wrap{display:flex;flex-direction:column;gap:.7em;min-width:0}
.px .vs-hint{align-self:center;display:inline-flex;align-items:center;gap:.55em;
  padding:.5em 1.15em;border-radius:999px;border:1px solid #C6FF5A;
  background:linear-gradient(180deg,#E2FFA6,#C6FF5A 55%,#9BE22D);
  color:#070a07;font:800 1.3em/1 var(--fc);letter-spacing:.09em;
  text-transform:uppercase;box-shadow:0 0 1.6em rgba(198,255,90,.45);
  white-space:nowrap}
.px .vs-hint-chev{font-size:1.25em;line-height:.7;letter-spacing:-.18em}
.px .vs-hint--anim .vs-hint-chev{animation:vs-chev 1s ease-in-out 3}
@keyframes vs-chev{0%,100%{transform:translateX(0)}
  50%{transform:translateX(-.22em)}}
.px .vs-hint--anim .vs-hint-chev-r{animation-name:vs-chev-r}
@keyframes vs-chev-r{0%,100%{transform:translateX(0)}
  50%{transform:translateX(.22em)}}
.px .vs-viewport{position:relative;overflow:hidden;border-radius:1em;
  touch-action:pan-y;cursor:grab;outline:none;min-width:0;
  background:radial-gradient(90% 120% at 50% 0%,#161f16,#070A07 70%)}
.px .vs-viewport:focus-visible{outline:2px solid #C6FF5A;outline-offset:2px}
.px .vs-track{display:flex;gap:.8em;transform:${VENUE_TRACK_TRANSFORM};
  transition:transform .3s cubic-bezier(.2,.8,.2,1);will-change:transform}
.px .vs-track.vs-dragging{transition:none;cursor:grabbing}
.px .vs-track.vs-nudge{animation:vs-nudge 1.15s ease-in-out .35s 2}
@keyframes vs-nudge{
  0%,100%{transform:translateX(calc(-130% - 1.6em))}
  35%{transform:translateX(calc(-130% - 1.6em - 2.1em))}
  70%{transform:translateX(calc(-130% - 1.6em + 1.2em))}}
.px .vs-card{flex:0 0 72%;position:relative;overflow:hidden;min-width:0;
  border-radius:1em;border:1px solid #2A362A;padding:0;text-align:left;
  background:linear-gradient(180deg,#1b2812,#070A07 78%);color:#EEF1E8;
  user-select:none;-webkit-user-select:none}
.px .vs-card--solo{flex-basis:100%}
.px .vs-track--solo{transform:none}
.px .vs-card--current{border-color:rgba(198,255,90,.8);
  box-shadow:0 0 0 1px rgba(198,255,90,.45),
    0 1em 2.4em rgba(0,0,0,.55),0 0 2.2em rgba(198,255,90,.2)}
.px .vs-card--peek{opacity:.55;transform:scale(.94);filter:saturate(.65);
  cursor:pointer;transition:opacity .2s,transform .2s,border-color .2s}
.px .vs-card--far{opacity:.55;transform:scale(.94);
  filter:saturate(.65);pointer-events:none}
.px .vs-card--peek:hover{
  opacity:.9;transform:scale(.965);border-color:#C6FF5A}
/* Step 230 L5: peek is mostly clipped by the viewport, so
   focus needs an inset ring on the visible sliver, not
   outline:none (which also killed the global outline). */
.px .vs-card--peek:focus-visible{
  opacity:.95;transform:scale(.965);border-color:#C6FF5A;
  outline:2px solid #C6FF5A;outline-offset:-4px;
  box-shadow:inset 0 0 0 4px rgba(198,255,90,.55)}
.px .vs-img{width:100%;height:14.5em;object-fit:cover;display:block;
  pointer-events:none;-webkit-user-drag:none}
.px .vs-info{position:absolute;left:0;right:0;bottom:0;display:flex;
  flex-direction:column;gap:.2em;padding:2.2em 1em .85em;pointer-events:none;
  background:linear-gradient(0deg,rgba(7,10,7,.94) 30%,rgba(7,10,7,0))}
.px .vs-card--prev .vs-info{align-items:flex-end;text-align:right}
/* Peek name/entry sit at the TOP inner corner: the Prev/
   Next arrows ride the vertical centre of the peek, so
   bottom info would hide behind them (223c QA shot). */
.px .vs-card--peek .vs-info{bottom:auto;top:0;
  padding:.7em .8em 1.6em;
  background:linear-gradient(180deg,rgba(7,10,7,.94) 30%,rgba(7,10,7,0))}
.px .vs-name{font:800 italic 3em/.95 var(--fc);letter-spacing:.01em;
  text-transform:uppercase;color:#EEF1E8;
  text-shadow:0 2px 10px rgba(0,0,0,.8);white-space:nowrap}
.px .vs-card--peek .vs-name{font-size:2em}
.px .vs-sub{font:500 1.25em/1.25 var(--fb);color:#D7DDD0;white-space:nowrap;
  overflow:hidden;text-overflow:ellipsis;max-width:100%}
.px .vs-meta{display:flex;align-items:center;gap:.7em;flex-wrap:wrap;
  font:700 max(11px,1.15em)/1 var(--fc);letter-spacing:.08em;text-transform:uppercase;
  color:#A9B2A2}
.px .vs-card--prev .vs-meta{justify-content:flex-end}
.px .vs-entry{color:#F7D250}
.px .vs-arrow{position:absolute;top:50%;transform:translateY(-50%);z-index:3;
  width:4.4em;min-width:44px;height:5.2em;min-height:52px;border-radius:999px;
  border:1.5px solid #C6FF5A;background:rgba(7,10,7,.82);color:#EEF1E8;
  display:flex;flex-direction:column;align-items:center;justify-content:center;
  gap:.05em;cursor:pointer;box-shadow:0 0 1.4em rgba(198,255,90,.35);
  transition:background .15s,color .15s}
.px .vs-arrow:hover,.px .vs-arrow:focus-visible{
  background:#C6FF5A;color:#070a07;outline:none}
.px .vs-arrow--prev{left:.45em}
.px .vs-arrow--next{right:.45em}
.px .vs-arrow-chev{font-size:2.6em;line-height:.75;color:#C6FF5A}
.px .vs-arrow:hover .vs-arrow-chev,
.px .vs-arrow:focus-visible .vs-arrow-chev{color:#070a07}
.px .vs-arrow-word{font:800 max(11px,1em)/1 var(--fc);letter-spacing:.14em;
  text-transform:uppercase}
.px .vs-dots{display:flex;align-items:center;justify-content:center;
  min-width:0;padding:0 .4em}
/* Step 230 M2: 40px tap height in both orientations
   (width is flex across 16 dots and cannot reach 40px
   on a phone; height is the reachable floor). */
.px .vs-dot{flex:1 1 0;min-width:0;height:40px;padding:0;display:flex;position:relative;
  align-items:center;justify-content:center;cursor:pointer;background:none}
.px .vs-dot-mark{display:block;width:.6em;height:.6em;border-radius:999px;
  background:#283528;border:1px solid #2A362A;
  transition:width .2s,background .2s,border-color .2s}
/* Step456D: landscape dots shrink to 24-36px tall; keep
   the drawn mark, expand the hit area to >=44px. */
.px .vs-dot::after{content:"";position:absolute;inset:-10px 0}
.px .vs-dot:hover .vs-dot-mark,.px .vs-dot:focus-visible .vs-dot-mark{
  border-color:#C6FF5A}
.px .vs-dot:focus-visible{outline:2px solid #C6FF5A;outline-offset:-2px;
  border-radius:999px}
.px .vs-dot--on .vs-dot-mark{width:2em;background:#C6FF5A;
  border-color:#C6FF5A;box-shadow:0 0 .9em rgba(198,255,90,.7)}
.px .vs-sr{position:absolute;width:1px;height:1px;overflow:hidden;
  clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:600px){
  .px .vs-img{height:13em}
  .px .vs-name{font-size:2.6em}
  .px .vs-arrow{width:3.9em;height:4.8em}
}
@media (max-height:500px){
  .px .vs-wrap{gap:.45em}
  .px .vs-hint{padding:.35em .9em;font-size:max(11px,1.15em)}
  .px .vs-img{height:7.2em}
  .px .vs-info{padding:1.4em .9em .6em}
  .px .vs-name{font-size:2.1em}
  .px .vs-card--peek .vs-name{font-size:1.6em}
  .px .vs-sub{display:none}
  .px .vs-arrow{height:4.2em;min-height:44px}
}

/* Step 328 batch D: Table (play-setup) full-page feel at
   landscape/wide, matching FinalTableL (venue card left,
   details right) instead of a centred modal sheet with a
   ~110px venue strip and the stats below the fold. Scoped
   by :has(.vs-wrap) so only play-setup is touched; portrait
   keeps the sheet exactly as before. Peek/arrows/dots/pill
   (Sir order) unchanged. */
@media (orientation:landscape) and (min-width:700px){
  .px .dlg:has(.vs-wrap){width:min(1600px,calc(100% - 48px));
    height:calc(100% - 24px);max-height:calc(100% - 24px);
    clip-path:none;border-radius:20px;overflow:hidden;
    border:1px solid rgba(198,255,90,.35);
    background:linear-gradient(180deg,#20291a,#0d120d 46%,#0d120d)}
  .px .dlg:has(.vs-wrap) .dh{padding:10px 18px 4px}
  .px .dlg:has(.vs-wrap) .df{padding:8px 18px 14px}
  .px .dlg:has(.vs-wrap) .db{padding:4px 18px 10px}
  .px .dlg:has(.vs-wrap) .db>.c{display:grid;gap:12px 18px;
    grid-template-columns:minmax(0,1.1fr) minmax(460px,1fr);
    grid-template-areas:"venue players" "venue label"
      "venue stats" "venue note";align-content:start}
  .px .dlg:has(.vs-wrap) .db>.c>*:nth-child(1){grid-area:players}
  .px .dlg:has(.vs-wrap) .db>.c>*:nth-child(2){grid-area:label}
  .px .dlg:has(.vs-wrap) .db>.c>*:nth-child(3){grid-area:venue;
    min-width:0}
  .px .dlg:has(.vs-wrap) .db>.c>*:nth-child(4){grid-area:stats}
  .px .dlg:has(.vs-wrap) .db>.c>*:nth-child(n+5){grid-area:note}
  /* Step 353 batch 1: carousel gutter - peek cards sit
     fully inside the viewport instead of being sliced
     by the dialog edge; arrows ride the gutter. Card
     basis/transform unchanged (centred current card). */
  .px .dlg:has(.vs-wrap) .vs-viewport{border-radius:18px;
    padding:0 64px}
  .px .dlg:has(.vs-wrap) .vs-arrow--prev{left:8px}
  .px .dlg:has(.vs-wrap) .vs-arrow--next{right:8px}
  /* Peek art only on wide: sliced peek names
     ("...AN"/"SY...") read as crop defects. */
  .px .dlg:has(.vs-wrap) .vs-card--peek .vs-info{
    display:none}
  .px .dlg:has(.vs-wrap) .vs-card{border-radius:18px}
  .px .dlg:has(.vs-wrap) .vs-img{height:clamp(260px,46vh,400px)}
  .px .dlg:has(.vs-wrap) .vs-name{font-size:clamp(30px,4.2vw,52px)}
  .px .dlg:has(.vs-wrap) .cut{clip-path:none;border-radius:16px}
  .px .dlg:has(.vs-wrap) .sg button{min-height:46px;
    font-size:max(15px,1.45em);border-radius:14px}

  /* Step 333 live-recheck: detail column was squeezed -
     label note wraps under its row, stat boxes share the
     row equally, values never wrap ("30 S"), cue line
     clears the footer. */
  .px .dlg:has(.vs-wrap) .db{padding-bottom:18px;
    scroll-padding-bottom:18px}
  .px .dlg:has(.vs-wrap) .db>.c>*:nth-child(2){flex-wrap:wrap}
  .px .dlg:has(.vs-wrap) .db>.c>*:nth-child(2)>.f1{
    flex:1 1 100%}
  .px .dlg:has(.vs-wrap) .db>.c>*:nth-child(4)>.r:nth-child(2){
    display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
  .px .dlg:has(.vs-wrap) .db>.c>*:nth-child(4) .h{
    white-space:nowrap}
  .px .dlg:has(.vs-wrap) .db>.c>*:nth-child(4)>.t{
    padding-bottom:2px}
  .px .dlg:has(.vs-wrap) .b.xl{min-height:56px;
    font-size:max(20px,2.2em);border-radius:16px;clip-path:none}
}
@media (orientation:landscape) and (max-height:560px){
  .px .dlg:has(.vs-wrap){width:calc(100% - 16px);
    height:calc(100% - 16px);max-height:calc(100% - 16px);
    border-radius:18px}
  .px .dlg:has(.vs-wrap) .dh{padding:6px 14px 0}
  .px .dlg:has(.vs-wrap) .dh .h{font-size:22px}
  .px .dlg:has(.vs-wrap) .df{padding:6px 14px 10px}
  .px .dlg:has(.vs-wrap) .db{padding:2px 14px 6px}
  .px .dlg:has(.vs-wrap) .db>.c{gap:6px 14px;
    grid-template-columns:minmax(0,1fr) minmax(340px,1fr)}
  .px .dlg:has(.vs-wrap) .vs-wrap{gap:4px}
  .px .dlg:has(.vs-wrap) .vs-hint{padding:4px 12px;font-size:12px}
  .px .dlg:has(.vs-wrap) .vs-img{height:min(168px,44vh)}
  .px .dlg:has(.vs-wrap) .vs-name{font-size:30px}
  .px .dlg:has(.vs-wrap) .vs-sub{display:block;font-size:12px}
  .px .dlg:has(.vs-wrap) .vs-dot{height:30px}
  .px .dlg:has(.vs-wrap) .sg button{min-height:40px}
  .px .dlg:has(.vs-wrap) .b.xl{min-height:48px;font-size:20px}
  .px .dlg:has(.vs-wrap) .pad{padding:10px 12px}
}

/* Step338 Choose a table: taller venue card, quieter swipe
   pill (Sir swipe affordance kept), press motion. */
.px .vs-card{min-height:15em;border-radius:1.8em}
.px .vs-hint{background:rgba(7,10,7,.72);color:#C6FF5A;
 box-shadow:none;padding:.45em 1em}
.px .vs-arrow,.px .vs-dot{transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
/* Step353: the arrow is centred by top:50% +
   translateY(-50%); a bare scale() here replaced that
   transform, dropping the arrow half its height on
   mousedown so mouseup/click landed on .vs-viewport and
   Next never advanced by mouse. Keep the centring. */
.px .vs-arrow:active{transform:translateY(-50%) scale(.94);transition-duration:.06s}
.px .vs-dot:active{transform:scale(.94);transition-duration:.06s}
@media (orientation:landscape) and (max-height:560px){
 .px .vs-card{min-height:11em}}

/* Step 353 batch 2 (FinalTableP/L): play-setup as a full
   page under the home top bar. Sir flow kept (mode ->
   player count -> venue): the count row is one compact
   line, so the card sits ~16px under the design slot in
   portrait. Swipe pill rides over the card top instead
   of taking a row; arrows + dots share the design
   progress row under the card. */
.px .px-layer[data-go="play-setup"]{align-items:stretch;
 justify-content:stretch;background:transparent}
.px .px-layer[data-go="play-setup"] .dlg{width:100%;
 /* Step424A: host lobby is dock-inset (bottom cut), so
    100dvh pushed PLAY under the dock. Size to the layer
    (100%) instead: foot ends above the dock, both ways. */
 height:calc(100% - 71px);max-height:calc(100% - 71px);
 margin-top:71px;border:0;border-radius:0;clip-path:none;
 background:radial-gradient(90% 34% at 50% -4%,
  rgba(255,214,140,.11),rgba(255,214,140,0) 70%),
  radial-gradient(140% 60% at 50% 112%,
  rgba(18,70,46,.38),rgba(18,70,46,0) 70%),#070A07}
.px .p3d-table-head{align-items:center;gap:12px;
 padding:11px 16px 4px}
.px .p3d-table-back{width:46px;height:46px;min-width:46px;
 min-height:46px;border-radius:14px;color:#EEF1E8;
 background:rgba(237,239,232,.05)}
.px .p3d-table-head .h{font-size:28px;flex:1;min-width:0;
 text-transform:uppercase;letter-spacing:0;white-space:nowrap}
.px .p3d-table-head .tg{display:none}
.px .p3d-table-all{flex:none;height:38px;padding:0 14px;
 font:700 12.5px var(--fb);letter-spacing:.08em;
 color:#C6FF5A;white-space:nowrap;border:1px solid #283528;
 border-radius:12px;background:rgba(237,239,232,.04)}
/* Step431A: cue note half-clipped under PLAY in L;
   portrait keeps it, landscape hides the duplicate line. */
.px .p3d-table-cue-note{font-size:12px}
@media (orientation:landscape) and (max-height:560px){
 .px .p3d-table-cue-note{display:none}}
.px .px-layer[data-go="play-setup"] .db{padding:2px 16px 8px;
 overflow-x:hidden;overflow-y:auto;min-height:0;flex:1 1 auto}
.px .px-layer[data-go="play-setup"] .df{flex:none}
.px .p3d-table-body{gap:8px!important}
.px .p3d-table-players{flex-direction:row;align-items:center;
 gap:10px!important}
.px .p3d-table-players .lb{font-size:11px;white-space:nowrap}
.px .p3d-table-players .sg{flex:1;min-width:0}
.px .p3d-table-players .sg button{min-height:40px;
 font-size:15px;border-radius:12px}
.px .p3d-table-format{display:none}
.px .p3d-table-mode{gap:9px!important;min-height:26px}
.px .p3d-table-mode .tg{height:26px;font-size:15px;text-transform:none;
 font-family:var(--fc);font-weight:800;padding:0 9px}
.px .p3d-table-mode .lb{font-size:11px;white-space:nowrap}
.px .p3d-table-mode-note{font-size:11.5px;line-height:1.3;
 white-space:normal;overflow:visible;text-overflow:clip;min-width:0}
.px .px-layer[data-go="play-setup"] .vs-wrap{position:relative;
 gap:0}
.px .px-layer[data-go="play-setup"] .vs-hint{position:absolute;
 top:10px;left:50%;transform:translateX(-50%);z-index:4;
 padding:5px 12px;font-size:11.5px;pointer-events:none}
.px .px-layer[data-go="play-setup"] .vs-viewport{
 overflow:visible;background:none;border-radius:18px}
.px .px-layer[data-go="play-setup"] .vs-card{border-radius:18px}
.px .px-layer[data-go="play-setup"] .vs-img{height:100%}
/* Step420A landscape: square crop centred on the dark
   window; bias to the table/ball side. */
.px .px-layer[data-go="play-setup"] .vs-card--current .vs-img{object-position:68% 50%}
.px .px-layer[data-go="play-setup"] .vs-meta{display:none}
.px .px-layer[data-go="play-setup"] .vs-card--peek .vs-info{
 display:none}
.px .px-layer[data-go="play-setup"] .vs-arrow{top:auto;
 width:44px;min-width:44px;height:44px;min-height:44px;
 border-radius:50%;background:rgba(237,239,232,.06);
 border-color:#2A362A;box-shadow:none}
.px .px-layer[data-go="play-setup"] .vs-arrow-word{display:none}
.px .px-layer[data-go="play-setup"] .vs-arrow-chev{
 font-size:28px;color:#EEF1E8}
/* Step356: play-setup arrows are bottom-placed but still
   carry the base translateY(-50%); a bare scale() here
   dropped the arrow 22px on mousedown (P/W live FAIL,
   pointerup on vs-wrap/vs-viewport). Keep the centring,
   exactly as the base and phone-landscape rules do. */
.px .px-layer[data-go="play-setup"] .vs-arrow:active{
 transform:translateY(-50%) scale(.94)}
.px .px-layer[data-go="play-setup"] .vs-dots{width:220px;
 margin-left:auto;margin-right:auto;padding:0}
.px .p3d-table-selected{padding:12px 15px;gap:8px!important;
 border-radius:18px}
.px .p3d-table-money{display:grid;grid-template-columns:1fr 1fr}
.px .p3d-table-money .lb{font-size:11px}
.px .p3d-table-money .h{font-size:28px!important}
.px .p3d-table-money .t{font-size:11px}
.px .p3d-table-stats{gap:7px!important}
.px .p3d-table-stat{padding:8px 10px;gap:2px!important;
 border-radius:14px;min-height:52px}
.px .p3d-table-stat .lb{font-size:11px}
.px .p3d-table-stat .h{font-size:20px!important}
.px .p3d-table-cue{font-size:11.5px}
.px .px-layer[data-go="play-setup"] .df{padding:8px 16px 12px;
 border-top:0}
.px .px-layer[data-go="play-setup"] .df .b.xl{
 min-height:52px;font-size:25px;border-radius:16px}
@media (orientation:portrait){
 .px .px-layer[data-go="play-setup"] .vs-viewport{
  width:calc(100% + 64px);margin:0 -32px}
 .px .px-layer[data-go="play-setup"] .vs-card{
  height:304px;min-height:304px}
 .px .px-layer[data-go="play-setup"] .vs-info{
  padding:60px 17px 14px;gap:2px}
 .px .px-layer[data-go="play-setup"] .vs-name{font-size:36px}
 .px .px-layer[data-go="play-setup"] .vs-sub{font-size:13px}
 .px .px-layer[data-go="play-setup"] .vs-arrow{bottom:-70px}
 .px .px-layer[data-go="play-setup"] .vs-arrow--prev{left:32px}
 .px .px-layer[data-go="play-setup"] .vs-arrow--next{right:32px}
 .px .px-layer[data-go="play-setup"] .vs-dot{height:30px}
 .px .px-layer[data-go="play-setup"] .vs-dots{margin-top:28px}
 .px .px-layer[data-go="play-setup"] .df{padding:4px 16px calc(16px + env(safe-area-inset-bottom,0px))}
}
@media (orientation:landscape) and (max-height:560px){
 .px .px-layer[data-go="play-setup"] .dlg{
  height:calc(100% - 54px);
  max-height:calc(100% - 54px);margin-top:54px;
  width:100%;border-radius:0;position:relative}
 .px .px-layer[data-go="play-setup"] .p3d-table-head{
  position:absolute;left:514px;top:2px;width:318px;
  padding:0;z-index:5}
 .px .p3d-table-back{width:42px;height:42px;min-width:42px;
  min-height:42px}
 .px .px-layer[data-go="play-setup"] .p3d-table-head .h{font-size:24px}
 .px .px-layer[data-go="play-setup"] .db{padding:2px 12px 6px}
 .px .px-layer[data-go="play-setup"] .db>.c{
  grid-template-columns:492px 318px;gap:8px 10px;
  grid-template-areas:"venue players" "venue label"
   "venue stats" "venue note";
  grid-template-rows:92px 0px auto 1fr}
 .px .px-layer[data-go="play-setup"] .db>.c>*:nth-child(3){
  grid-row:1/5}
 .px .p3d-table-players{margin-top:56px}
 .px .p3d-table-players .lb{display:none}
 /* Step420A (issue 16): the mode badge row is hidden in
    landscape, so the players row itself carries 1v1. */
 .px .p3d-table-players[data-format-size="2"]::before{
  content:"1v1";flex:none;background:#C6FF5A;color:#0B0F05;
  font:800 14px var(--fc);padding:3px 8px;border-radius:6px}
 .px .p3d-table-players:not([data-format-size="2"])::before{
  content:"KNOCKOUT";flex:none;background:#C6FF5A;color:#0B0F05;
  font:800 12px var(--fc);padding:3px 8px;border-radius:6px}
 .px .p3d-table-players .sg button{min-height:36px;
  font-size:14px}
 .px .p3d-table-mode{display:none}
 .px .px-layer[data-go="play-setup"] .vs-wrap{width:350px;
  margin:30px auto 0}
 .px .px-layer[data-go="play-setup"] .vs-viewport{
  width:100%;margin:0;padding:0}
 .px .px-layer[data-go="play-setup"] .vs-card{
  height:252px;min-height:252px}
 .px .px-layer[data-go="play-setup"] .vs-info{
  padding:44px 17px 12px;gap:2px}
 .px .px-layer[data-go="play-setup"] .vs-name{font-size:31px}
 /* Step432A: 13px ellipsised "Downtown · Where every
    legend star…" in the 216px landscape card; 11px fits
    the full subtitle as drawn. */
 .px .px-layer[data-go="play-setup"] .vs-sub{
  display:block;font-size:11px}
 .px .px-layer[data-go="play-setup"] .vs-arrow{bottom:auto;
  top:50%;transform:translateY(-50%);
  width:40px;min-width:40px;height:40px;min-height:40px}
 .px .px-layer[data-go="play-setup"] .vs-arrow:active{
  transform:translateY(-50%) scale(.94)}
 .px .px-layer[data-go="play-setup"] .vs-arrow--prev{left:8px}
 .px .px-layer[data-go="play-setup"] .vs-arrow--next{right:8px}
 .px .px-layer[data-go="play-setup"] .vs-dots{margin-top:8px}
 .px .px-layer[data-go="play-setup"] .vs-dot{height:24px}
 .px .p3d-table-selected{padding:12px 13px;min-height:176px}
 .px .p3d-table-money .lb{font-size:11px}
 .px .p3d-table-money .h{font-size:24px!important}
 .px .p3d-table-stat{min-height:48px}
 .px .px-layer[data-go="play-setup"] .df{position:absolute;
  left:min(514px,calc(100% - 330px));bottom:calc(12px + env(safe-area-inset-bottom,0px));width:min(318px,calc(100% - 24px));padding:0;z-index:5}
 .px .px-layer[data-go="play-setup"] .df .b.xl{
  min-height:46px;font-size:21px}
}

/* Step354: batch2 overflow:visible (portrait peek bleed)
   let wide peek cards paint over the right-hand panels.
   Wide landscape clips the carousel to its column;
   phone-landscape keeps visible (arrows sit outside). */
@media (orientation:landscape) and (min-width:700px){
 .px .px-layer[data-go="play-setup"] .vs-viewport{
  overflow:hidden}
 .px .px-layer[data-go="play-setup"] .vs-wrap{
  min-width:0;overflow:hidden}
 /* Arrows rode below the viewport; clipping hid them.
    Wide: inside the viewport bottom corners. */
 .px .px-layer[data-go="play-setup"] .vs-arrow{
  top:auto;bottom:12px}
 .px .px-layer[data-go="play-setup"] .vs-arrow--prev{left:12px}
 .px .px-layer[data-go="play-setup"] .vs-arrow--next{right:12px}
}
/* Step385B wide: cap + centre play-setup (was 615px square
   card, ALL VENUES detached right, void bottom half, PLAY
   full-bleed). Card height capped, columns balanced. */
@media (min-width:1000px) and (min-height:600px){
 .px .px-layer[data-go="play-setup"] .dlg{
  width:min(1280px,100%);margin-left:auto;margin-right:auto}
 .px .px-layer[data-go="play-setup"] .db>.c{
  grid-template-columns:minmax(0,1.05fr) minmax(420px,.95fr);
  align-content:center}
 /* Step460D PC wide (Sir page-by-page): 440px card left
    the bottom ~40% void and JOIN stranded at the foot.
    Card grows with viewport height, block centres. */
 .px .px-layer[data-go="play-setup"] .vs-card{
  height:clamp(440px,52vh,600px);
  min-height:clamp(440px,52vh,600px)}
 .px .px-layer[data-go="play-setup"] .vs-img{height:100%}
 .px .px-layer[data-go="play-setup"] .df{
  width:min(1280px,100%);margin-left:auto;margin-right:auto}
 .px .px-layer[data-go="play-setup"] .df .b.xl{
  max-width:560px;margin-left:auto}
 .px .px-layer[data-go="play-setup"] .dlg{
  background:radial-gradient(90% 34% at 50% -4%,
   rgba(255,214,140,.11),rgba(255,214,140,0) 70%),
   radial-gradient(140% 60% at 50% 112%,
   rgba(18,70,46,.38),rgba(18,70,46,0) 70%),#070A07;
  border-left:1px solid #283528;border-right:1px solid #283528}
 .px .px-layer[data-go="play-setup"] .db{
  justify-content:center;padding-top:28px}
 .px .px-layer[data-go="play-setup"] .vs-name{font-size:44px}
 .px .px-layer[data-go="play-setup"] .vs-sub{font-size:16px}
}
@media (prefers-reduced-motion:reduce){
 .px .vs-arrow,.px .vs-dot{transition:none}
  .px .vs-track{transition:none}
  .px .vs-track.vs-nudge{animation:none}
  .px .vs-hint--anim .vs-hint-chev{animation:none}
  .px .vs-card--peek,.px .vs-dot-mark,.px .vs-arrow{transition:none}
}

/* Step446B items 5-7 (Sir 21:21): 1v1 and Knockout are
   DISTINCT flows on Choose-a-table, keyed on the existing
   data-format-size state (entry.local.size / LobbyView
   formatSize, which survives swipe, All-Venues detour and
   back/refresh). 1v1 flow: only the 1v1 option, title and
   CTA say 1v1, no 4/8/16 anywhere. Knockout flow: only
   4/8/16 player tabs, knockout title/CTA, no 1v1 option.
   Segment labels are CSS ::after (protoSeg text stays the
   AT name); coordinator entry wiring sets formatSize=2 for
   PLAY 1v1 and 4 for Knockout before opening play-setup. */
.px .px-layer[data-go="play-setup"] .p3d-table-players .sg button{
 font-size:0;transition:background .18s ease,color .18s ease,
 transform .16s cubic-bezier(.3,1.6,.5,1)}
.px .px-layer[data-go="play-setup"] .p3d-table-players .sg button::after{
 font:800 15px/1 var(--fc);letter-spacing:.04em;
 text-transform:none;white-space:nowrap}
.px .px-layer[data-go="play-setup"] .p3d-table-players .sg button.on{
 animation:vs-seg-pop .22s cubic-bezier(.3,1.6,.5,1)}
@keyframes vs-seg-pop{0%{transform:scale(.94)}100%{transform:scale(1)}}
.px .p3d-table-players[data-format-size="2"] .sg button:nth-child(n+2){
 display:none}
.px .p3d-table-players[data-format-size="2"] .sg button:first-child::after{
 content:"1v1 · 2 PLAYERS"}
.px .p3d-table-players:not([data-format-size="2"]) .sg button:first-child{
 display:none}
.px .p3d-table-players:not([data-format-size="2"]) .sg button:nth-child(2)::after{
 content:"4 PLAYERS"}
.px .p3d-table-players:not([data-format-size="2"]) .sg button:nth-child(3)::after{
 content:"8 PLAYERS"}
.px .p3d-table-players:not([data-format-size="2"]) .sg button:nth-child(4)::after{
 content:"16 PLAYERS"}
.px .px-layer[data-go="play-setup"]:has(.p3d-table-players[data-format-size="2"])
 .p3d-table-head .h,
.px .px-layer[data-go="play-setup"]:has(.p3d-table-players:not([data-format-size="2"]))
 .p3d-table-head .h{font-size:0}
.px .px-layer[data-go="play-setup"] .p3d-table-head .h::after{
 font:italic 800 28px/1 var(--fc);letter-spacing:0;
 text-transform:none;white-space:nowrap}
.px .px-layer[data-go="play-setup"]:has(.p3d-table-players[data-format-size="2"])
 .p3d-table-head .h::after{content:"1v1 · CHOOSE TABLE"}
.px .px-layer[data-go="play-setup"]:has(.p3d-table-players:not([data-format-size="2"]))
 .p3d-table-head .h::after{content:"KNOCKOUT · TABLE"}
.px .px-layer[data-go="play-setup"] .df .b.l.xl{font-size:0}
.px .px-layer[data-go="play-setup"] .df .b.l.xl::after{
 font:italic 800 25px/1 var(--fc);letter-spacing:.04em;
 text-transform:none;white-space:nowrap}
.px .px-layer[data-go="play-setup"]:has(.p3d-table-players[data-format-size="2"])
 .df .b.l.xl::after{content:"PLAY 1v1"}
.px .px-layer[data-go="play-setup"]:has(.p3d-table-players:not([data-format-size="2"]))
 .df .b.l.xl::after{content:"JOIN KNOCKOUT"}
/* Step452G: money OFF - knockout JOIN reads SOON and is
   disabled (paintFoot adds .vs-soon), same PLAY-JOIN area,
   size and font as PLAY 1v1, muted by the disabled .b
   tokens. */
.px .px-layer[data-go="play-setup"]:has(.p3d-table-players:not([data-format-size="2"]))
 .df .b.l.xl.vs-soon::after{
 content:"JOIN KNOCKOUT · SOON"}
/* Step452G (Sir: refresh OFF first): no fade/slide-in on
   the mode row or panel. A venue/size change paints the
   same nodes in place; the only motion left is the
   carousel track transition and the segment pop. */
/* Item 7: design progress track under the venue card
   (track #283528, lime active pill, Final tokens) and
   arrows vertically centred ON that track, 8px clear of
   its ends, portrait and landscape. Portrait dots row is
   margin-top 34 + height 44 (centre +56 below card);
   arrow 44 + translateY(-50%) => bottom:-100 centres it.
   Landscape dots margin-top 8 + height 24 (centre +20);
   arrow 40 => bottom:-60. Horizontal: track is 220 wide
   centred, so prev left = 50% - 110 - 8 - arrowWidth. */
.px .px-layer[data-go="play-setup"] .vs-dots{position:relative}
.px .px-layer[data-go="play-setup"] .vs-dots::before{
 content:"";position:absolute;left:6px;right:6px;top:50%;
 height:4px;transform:translateY(-50%);border-radius:999px;
 background:#283528}
.px .px-layer[data-go="play-setup"] .vs-dot{position:relative;z-index:1}
.px .px-layer[data-go="play-setup"] .vs-dot-mark{
 background:#3a4a3a;border-color:#2A362A}
.px .px-layer[data-go="play-setup"] .vs-dot--on .vs-dot-mark{
 background:#C6FF5A;border-color:#C6FF5A}
/* Design scrollbar for the Choose-a-table scroller. */
.px .px-layer[data-go="play-setup"] .db{
 scrollbar-width:thin;scrollbar-color:#5E8A1C #161f16}
.px .px-layer[data-go="play-setup"] .db::-webkit-scrollbar{
 width:6px;height:6px}
.px .px-layer[data-go="play-setup"] .db::-webkit-scrollbar-track{
 background:#161f16;border-radius:999px}
.px .px-layer[data-go="play-setup"] .db::-webkit-scrollbar-thumb{
 background:linear-gradient(180deg,#9BE22D,#5E8A1C);
 border-radius:999px}
@media (orientation:portrait){
 .px .px-layer[data-go="play-setup"] .vs-dots{margin-top:34px}
 .px .px-layer[data-go="play-setup"] .vs-dot{height:44px}
 .px .px-layer[data-go="play-setup"] .vs-arrow{bottom:-100px}
 .px .px-layer[data-go="play-setup"] .vs-arrow--prev{
  left:calc(50% - 162px)}
 .px .px-layer[data-go="play-setup"] .vs-arrow--next{
  left:calc(50% + 118px);right:auto}
}
@media (orientation:landscape) and (max-height:560px){
 .px .px-layer[data-go="play-setup"] .p3d-table-players .sg button::after{
  font-size:13.5px}
 .px .px-layer[data-go="play-setup"] .p3d-table-head .h::after{
  font-size:24px}
 .px .px-layer[data-go="play-setup"] .df .b.l.xl::after{
  font-size:21px}
 /* Arrows sit below the viewport on the track row; the
    wide-landscape overflow:hidden clipped them invisible
    (rect + click worked, paint did not). Wrap still clips
    peek bleed at the column edge. */
 .px .px-layer[data-go="play-setup"] .vs-viewport{
  overflow:visible}
 .px .px-layer[data-go="play-setup"] .vs-arrow{
  top:auto;bottom:-60px}
 .px .px-layer[data-go="play-setup"] .vs-arrow--prev{
  left:calc(50% - 158px)}
 .px .px-layer[data-go="play-setup"] .vs-arrow--next{
  left:calc(50% + 118px);right:auto}
}
/* Step449A cycle17: landscape head is a fixed 318px column;
   back42+gap12+KNOCKOUT title190+ALL VENUES97 overflowed it,
   so the title's last letter painted under ALL VENUES (1v1
   title only just fit). Compact the row, keep title 24px
   italic BC800. Dots tap height 24 -> 36, arrows re-centred
   on the track (bottom -60 -> -54). */
@media (orientation:landscape) and (max-height:560px){
 .px .px-layer[data-go="play-setup"] .p3d-table-head{gap:8px}
 .px .px-layer[data-go="play-setup"] .p3d-table-back{
  width:38px;height:38px;min-width:38px;min-height:38px}
 .px .px-layer[data-go="play-setup"] .p3d-table-head .h::after{
  letter-spacing:-.01em}
 .px .px-layer[data-go="play-setup"] .p3d-table-all{
  height:36px;padding:0 8px;font-size:11px;letter-spacing:.03em}
 .px .px-layer[data-go="play-setup"] .vs-dot{height:36px}
 .px .px-layer[data-go="play-setup"] .vs-arrow{bottom:-54px}}
@media (prefers-reduced-motion:reduce){
 .px .px-layer[data-go="play-setup"] .p3d-table-players .sg button{
  animation:none!important;transition:none!important}}
`;

let cssDone = false;

/** Inject the swipe sheet once (fake-DOM safe). */
export function ensureVenueSwipeCss(doc) {
    if (cssDone || !doc ||
        typeof doc.createElement !== "function") return;
    if (typeof doc.getElementById === "function" &&
        doc.getElementById("venue-swipe-css")) {
        cssDone = true;
        return;
    }
    const style = doc.createElement("style");
    style.id = "venue-swipe-css";
    style.textContent = VENUE_SWIPE_CSS;
    const head = doc.head ||
        (typeof document !== "undefined"
            ? document.head : null);
    if (head && typeof head.appendChild === "function") {
        head.appendChild(style);
        cssDone = true;
    }
}
