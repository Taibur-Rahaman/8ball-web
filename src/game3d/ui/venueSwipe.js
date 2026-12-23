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
  color:#0A1205;font:800 1.3em/1 var(--fc);letter-spacing:.09em;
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
  background:radial-gradient(90% 120% at 50% 0%,#141b11,#070A07 70%)}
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
  font:700 1.15em/1 var(--fc);letter-spacing:.08em;text-transform:uppercase;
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
  background:#C6FF5A;color:#0A1205;outline:none}
.px .vs-arrow--prev{left:.45em}
.px .vs-arrow--next{right:.45em}
.px .vs-arrow-chev{font-size:2.6em;line-height:.75;color:#C6FF5A}
.px .vs-arrow:hover .vs-arrow-chev,
.px .vs-arrow:focus-visible .vs-arrow-chev{color:#0A1205}
.px .vs-arrow-word{font:800 1em/1 var(--fc);letter-spacing:.14em;
  text-transform:uppercase}
.px .vs-dots{display:flex;align-items:center;justify-content:center;
  min-width:0;padding:0 .4em}
/* Step 230 M2: 40px tap height in both orientations
   (width is flex across 16 dots and cannot reach 40px
   on a phone; height is the reachable floor). */
.px .vs-dot{flex:1 1 0;min-width:0;height:40px;padding:0;display:flex;
  align-items:center;justify-content:center;cursor:pointer;background:none}
.px .vs-dot-mark{display:block;width:.6em;height:.6em;border-radius:999px;
  background:#283528;border:1px solid #2A362A;
  transition:width .2s,background .2s,border-color .2s}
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
  .px .vs-hint{padding:.35em .9em;font-size:1.15em}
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
  .px .dlg:has(.vs-wrap){width:min(1400px,calc(100% - 24px));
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
  .px .dlg:has(.vs-wrap) .vs-viewport{border-radius:18px}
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
.px .vs-arrow:active,.px .vs-dot:active{transform:scale(.94);transition-duration:.06s}
@media (orientation:landscape) and (max-height:560px){
 .px .vs-card{min-height:11em}}
@media (prefers-reduced-motion:reduce){
 .px .vs-arrow,.px .vs-dot{transition:none}
  .px .vs-track{transition:none}
  .px .vs-track.vs-nudge{animation:none}
  .px .vs-hint--anim .vs-hint-chev{animation:none}
  .px .vs-card--peek,.px .vs-dot-mark,.px .vs-arrow{transition:none}
}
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
