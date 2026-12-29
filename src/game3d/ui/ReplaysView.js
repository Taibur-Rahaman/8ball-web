import { ensureOverlayStyles } from "./overlayPrimitive.js";
import { maskUsername } from "../../../shared/identity/maskUsername.js";
import { parseShareToken, shareLinkFor } from "./shareLink.js";
import {
    buildCoachDiagram, coachLineText, tablePositionPercent
} from "./coachDiagram.js";
import { ensureProtoTheme } from "./protoTheme.js";
import { emptyArtEl } from "./resourceArt.js";
// Headless DOM stubs may lack dataset; the theme is decoration.
const ensureProto = (doc) => {
    try {
        const d = doc || (typeof document !== "undefined"
            ? document : null);
        if (d && d.createElement("style").dataset) {
            ensureProtoTheme();
        }
    } catch { /* theme only */ }
};

// The coach line + its ghost-ball diagram live in
// coachDiagram.js (shared with CoachDrillsView);
// re-exported here for the existing importers/tests.
export { coachLineText };

// ============================================================
// REPLAYS VIEW (2026-12-13, WS5 UI)
// ============================================================
//
// The replay screen (plan §9 + §11, WS5 ReplayService /
// ShotCoachService): your own recorded matches are listed on
// entry (GET /api/replays/mine - no match id to type; the id
// entry stays as a fallback), fetch a finished match's
// replay, step through it shot by shot, slow-mo the last
// shot, play your best-shot clip (GET
// /api/replays/:matchId/best-clip, the existing clip frames),
// share it with a token link, and read the shot-coach lines
// for that match.
//
// ---- DISPLAY ONLY ----
// Everything shown comes from GET /api/replays/:matchId,
// GET /api/replays/:matchId/slowmo, POST
// /api/replays/:matchId/share and GET /api/coach/:matchId,
// drawn as sent. A tap sends only the match id (or nothing
// at all): the server decides who may see a replay - only a
// player seated in the match - and what a coach line says.
//
// ---- 3D RE-RENDER, NO RE-SIMULATION ----
// A replay restores what the server recorded: the ordered
// shot list, each shot's direction, power, spin, potted balls
// and foul. PLAY FULL MATCH IN 3D / PLAY IN 3D re-render that
// record on a real 3D table (Replay3DPlayer, dynamically
// imported on first tap): each shot plays its server clip
// frames - recorded pre/post-shot tables, eased between - in
// order, skipping shots with no recorded table. It does not
// re-run physics and never claims to; the 2D clip player
// stays as the no-WebGL fallback. Slow-mo animates the last
// shot's clip frames (the same best-shot clip player) at the
// factor the server returns (0.25), naming the phase each
// frame is in, with play/pause/step; 3D speed includes that
// 0.25x.
//
// ---- SHARED REPLAYS (the recipient) ----
// A share link (<origin>/#replay-share=<token>, shareLink.js)
// opens this view in recipient mode: loadShared() consumes
// the token through getSharedReplay and the recipient watches
// the same shot list + clip player + slow-mo + 3D re-render
// (full-match clip reads go through the token too), with both
// players' names masked (first three + ###) and no share /
// coach / best-shot actions - those stay seated-only. The
// token-scoped clip/slow-mo reads are the recipient's; the
// seated reads would refuse someone who never sat there.
// Unknown, expired and revoked tokens answer identically on
// the server (no oracle), so the message here is honest
// about all three instead of pretending to know which.
//
// ---- NO MONEY ON THIS SCREEN ----
// A replay shows names, shots and the result - never a stake,
// a balance or a payout. The view renders only named fields
// from the replay / coach answers, never a dump of a payload.
// The test pins that with adversarial payloads.

const STYLE_ID = "pool3d-replays-style";

const CSS = `
/* Step 293 (2026-12-22): dead replays gold/speedrow removed (status tones kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-replays {
    --rp-lime: var(--arena-lime, #C6FF5A);
    --rp-gold: var(--arena-gold, #F7D250);
    --rp-text: var(--arena-text, #eef1e8);
    --rp-dim: rgba(237, 239, 232, 0.52);
    --rp-line: rgba(237, 239, 232, 0.08);
    --rp-display: var(--arena-font-display, system-ui, sans-serif);
    --rp-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-replays__card {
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
    color: var(--rp-text);
}
.p3d-replays__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
}
.p3d-replays__eyebrow {
    font-family: var(--rp-body);
    font-size: 11px;
    letter-spacing: 0.18em;
    color: var(--rp-dim);
}
.p3d-replays__title {
    font-family: var(--rp-display);
    font-size: 32px;
    line-height: 1;
    letter-spacing: 0.02em;
}
.p3d-replays__body {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    min-height: 0;
    padding-right: 4px;
}
.p3d-replays__section {
    font-family: var(--rp-body);
    font-weight: 700;
    font-size: 13px;
    letter-spacing: 0.08em;
    margin: 16px 0 8px;
}
.p3d-replays__section:first-child { margin-top: 0; }
.p3d-replays__line {
    font-family: var(--rp-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-replays__dim { color: var(--rp-dim); }
.p3d-replays__row {
    display: flex;
    gap: 8px;
    margin-top: 10px;
    flex-wrap: wrap;
    align-items: center;
}
.p3d-replays__input {
    flex: 1;
    min-width: 0;
    min-height: 44px;
    border-radius: 10px;
    border: 1px solid var(--rp-line);
    background: rgba(237, 239, 232, 0.06);
    color: var(--rp-text);
    font-family: var(--rp-body);
    font-size: 15px;
    padding: 0 12px;
}
.p3d-replays__shot {
    border: 1px solid var(--rp-line);
    border-radius: 10px;
    padding: 10px 12px;
    margin-top: 8px;
    font-family: var(--rp-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-replays__shot--current {
    border-color: rgba(198, 255, 90, 0.4);
}
.p3d-replays__coach {
    border: 1px solid rgba(247, 210, 80, 0.4);
    border-radius: 10px;
    padding: 10px 12px;
    margin-top: 8px;
    font-family: var(--rp-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-replays__table {
    position: relative;
    width: 100%;
    aspect-ratio: 1 / 2;
    max-height: 420px;
    margin: 8px auto;
    border: 1px solid var(--rp-line);
    border-radius: 10px;
    background: rgba(46, 90, 52, 0.55);
    overflow: hidden;
}
.p3d-replays__ball {
    position: absolute;
    width: 14px;
    height: 14px;
    margin: -7px 0 0 -7px;
    border-radius: 50%;
    background: var(--rp-gold);
    color: #141414;
    font-family: var(--rp-body);
    font-size: 11px;
    font-weight: 700;
    line-height: 14px;
    text-align: center;
}
.p3d-replays__ball--cue { background: #F5F2EA; }
.p3d-replays__stage {
    width: 100%;
    height: min(440px, 58vh);
    min-height: 240px;
    margin: 8px auto;
    border: 1px solid var(--rp-line);
    border-radius: 10px;
    background: #0b0d11;
    overflow: hidden;
}
.p3d-replays__stage canvas {
    display: block;
    width: 100%;
    height: 100%;
}
.p3d-replays__status {
    min-height: 18px;
    font-family: var(--rp-body);
    font-size: 13px;
    color: var(--rp-dim);
    margin: 8px 0;
}
.p3d-replays__status--bad { color: #ff7a7a; }
.p3d-replays__status--good { color: var(--rp-lime); }
/* ===== Wave 26 B19: prototype Replays page. ===== */
.px.p3d-replays { background: rgba(2,3,2,0.74); color: #eef1e8;
    font-family: "Barlow", system-ui, sans-serif; }
.px.p3d-replays .p3d-replays__card {
    width: min(980px, 97vw); border: 0; border-radius: 0;
    clip-path: polygon(16px 0, 100% 0, 100% calc(100% - 16px),
        calc(100% - 16px) 100%, 0 100%, 0 16px);
    background: radial-gradient(70% 90% at 50% -30%,
        rgba(198,255,90,0.15), rgba(5,6,5,0) 62%), #070a07;
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42);
}
.px.p3d-replays .p3d-replays__title {
    font: 800 38px/1 "Barlow Condensed", sans-serif;
    text-transform: uppercase; letter-spacing: 0.03em;
}
.px.p3d-replays .p3d-btn {
    border: 0; border-radius: 0; min-height: 44px; padding: 0 18px;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: rgba(198,255,90,0.09); color: #C6FF5A;
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42);
    font: 800 17px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer;
}
.px.p3d-replays .p3d-btn:hover { filter: brightness(1.12); }
.px.p3d-replays .p3d-btn[disabled] {
    background: #0d100c; color: #8b9486; box-shadow: none;
    cursor: not-allowed;
}
.px.p3d-replays .p3d-replays__section {
    display: flex; align-items: center; gap: 12px;
    font: 800 22px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.03em; text-transform: uppercase;
}
.px.p3d-replays .p3d-replays__section::after {
    content: ""; flex: 1; height: 1px;
    background: rgba(237,239,232,0.16);
}
.px.p3d-replays .p3d-replays__shot {
    border: 0; border-radius: 0;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: rgba(237,239,232,0.05);
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
    padding: 10px 14px;
}
.px.p3d-replays .p3d-replays__shot--current {
    background: rgba(198,255,90,0.09);
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42);
    color: #C6FF5A;
}
.px.p3d-replays .p3d-replays__input {
    border-radius: 2px; background: #070a07;
    border-color: rgba(237,239,232,0.16); color: #eef1e8;
}
.p3d-replays__timeline { margin: 12px 0; }
.p3d-replays__timeline .tl2 { width: 100%; }
@media (max-width: 560px) {
    .p3d-replays__card {
        height: 100vh;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-replays__card { height: 100dvh; max-height: 100dvh; }
    }
    .p3d-replays__title { font-size: 28px; }
    .p3d-replays .p3d-btn { min-height: 44px; }
}
/* Step345 FinalReplay: rounded cards/stage/controls (design
   player chrome), entrance + press, reduced motion off.
   The table itself is the recorded match - never restyled
   into a fake. */
@keyframes p3d345-replay-in { from { opacity:0;
  transform:translateY(8px); } }
.px.p3d-replays .p3d-replays__card { border-radius:20px;
  clip-path:none; animation:p3d345-replay-in .22s ease both; }
.px.p3d-replays .p3d-replays__shot,
.px.p3d-replays .p3d-replays__coach { border-radius:16px;
  clip-path:none; min-height:56px; }
.px.p3d-replays .p3d-replays__stage,
.px.p3d-replays .p3d-replays__table { border-radius:18px; }
.px.p3d-replays .p3d-btn { border-radius:14px; clip-path:none;
  min-height:48px; transition:transform .12s ease,
  filter .12s ease; }
.px.p3d-replays .p3d-btn:active { transform:scale(.985); }
.px.p3d-replays .p3d-replays__input { border-radius:14px;
  min-height:48px; }
.px.p3d-replays .p3d-replays__section { font-size:11px;
  letter-spacing:.14em; }
@media (prefers-reduced-motion: reduce) {
  .px.p3d-replays .p3d-replays__card { animation:none; }
  .px.p3d-replays .p3d-btn { transition:none; } }
/* Step 353 batch 1: icon-only back (46x46), wide card. */
.px.p3d-replays .p3d-replays__backbtn { width:46px;
  height:46px; min-height:46px; padding:0; flex:none;
  display:grid; place-items:center; position:relative;
  border:1px solid #283528; border-radius:12px;
  background:rgba(237,239,232,.04); color:#EEF1E8; }
.px.p3d-replays .p3d-replays__backbtn::before {
  content:"‹"; font:800 28px/1 "Barlow Condensed",
  sans-serif; }
@media (min-width:1100px) {
  .px.p3d-replays .p3d-replays__card {
    width:min(1400px,97vw); } }
/* Step353 batch7 (FinalReplayP/L): player chrome - close,
   shot counter, called chip, scrubber, rebuilt note. */
.px.p3d-replays .p3d-replays__playerbar{display:flex;align-items:center;gap:10px;min-height:46px}
.px.p3d-replays .p3d-replays__close{min-height:40px;padding:0 14px;border-radius:12px;border:1px solid #283528;background:#161f16;color:#EEF1E8;font:800 13px/1 Barlow,sans-serif;letter-spacing:.06em;cursor:pointer}
.px.p3d-replays .p3d-replays__shotcount{font:italic 800 20px/1 "Barlow Condensed",sans-serif;letter-spacing:.04em}
.px.p3d-replays .p3d-replays__called{margin-left:auto;padding:6px 10px;border-radius:999px;border:1px solid rgba(247,210,80,.5);color:#F7D250;font:800 11px/1 Barlow,sans-serif;letter-spacing:.08em}
.px.p3d-replays .p3d-replays__scrub{height:6px;border-radius:3px;background:#222e22;overflow:hidden;margin:10px 0 4px}
.px.p3d-replays .p3d-replays__scrub i{display:block;height:100%;background:#C6FF5A;border-radius:3px}
.px.p3d-replays .p3d-replays__rebuilt{font-size:12.5px;color:#A9B2A2;margin-top:8px}
.px.p3d-replays .p3d-replays__empty{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;padding:28px 18px;border:1px solid #283528;border-radius:16px;background:#0d120d}
.px.p3d-replays .p3d-replays__empty-disc{width:52px;height:52px;border-radius:50%;display:grid;place-items:center;background:#161f16;border:1px solid #283528;color:#C6FF5A;font:italic 800 22px/1 "Barlow Condensed",sans-serif}
/* Step355C (FinalReplayP/L + list): back left, eyebrow
   one line, arena generic __row paint overridden (it
   drew a wide dark bar around WATCH/PREV/NEXT), list
   summary + WATCH on one row, player shot rows 44px,
   transport buttons equal width. No fake player cards/
   clock/speed/sound: payload does not carry them. */
.px.p3d-replays .p3d-replays__head{justify-content:flex-start}
.px.p3d-replays .p3d-replays__eyebrow{white-space:nowrap;
 font-size:11px;letter-spacing:.12em}
.px.p3d-replays .p3d-replays__title{font-size:30px}
.px.p3d-replays .p3d-replays__row{background:none;
 background-image:none;border:0;border-radius:0;
 box-shadow:none}
.px.p3d-replays .p3d-replays__match{display:flex;
 align-items:center;gap:10px;min-height:56px}
.px.p3d-replays .p3d-replays__match
 .p3d-replays__line{flex:1;min-width:0}
.px.p3d-replays .p3d-replays__match .p3d-replays__row{
 margin-top:0;flex:none;flex-wrap:nowrap}
.px.p3d-replays .p3d-replays__match .p3d-btn{
 min-height:44px;padding:0 14px}
.px.p3d-replays .p3d-replays__shotline{min-height:44px;
 display:flex;align-items:center;padding:6px 14px;
 margin-top:6px}
.px.p3d-replays .p3d-replays__transport{flex-wrap:nowrap}
.px.p3d-replays .p3d-replays__transport .p3d-btn{
 flex:1;min-height:50px}
.px.p3d-replays .p3d-replays__row .p3d-replays__input{
 min-height:48px}
/* Step421F1 board-first player: board, then transport
   (prev / play-pause / next / scrubber), shot list below.
   Landscape: board left, list+actions right column. */
.px.p3d-replays .p3d-replays__board{position:relative;border-radius:18px;
 overflow:hidden;border:1px solid #283528;background:#0b0d11}
.px.p3d-replays .p3d-replays__board .p3d-replays__stage{margin:0;border:0;
 border-radius:0;height:min(520px,62dvh);min-height:300px}
.px.p3d-replays .p3d-replays__board .p3d-replays__table{margin:0;border:0;
 border-radius:0;max-height:none;height:min(520px,62dvh)}
.px.p3d-replays .p3d-replays__board-fallback{height:min(520px,62dvh);
 min-height:300px;display:grid;place-items:center;text-align:center;
 padding:24px;box-sizing:border-box;color:#d8dcd2;font-size:14px;line-height:1.5;
 background:radial-gradient(70% 90% at 50% 40%,#14532d 0%,#0b3d20 58%,#07130b 100%);
 box-shadow:inset 0 0 0 14px #3a2417,inset 0 0 0 16px #54341f}
.px.p3d-replays .p3d-replays__transport2{display:flex;align-items:center;
 gap:10px;margin-top:10px;padding:10px 12px;border:1px solid #283528;
 border-radius:16px;background:#0d120d}
.px.p3d-replays .p3d-replays__tbtn{flex:none;width:48px;height:48px;
 border-radius:12px;border:1px solid #283528;background:#161f16;
 color:#EEF1E8;font:800 15px/1 Barlow,sans-serif;cursor:pointer}
.px.p3d-replays .p3d-replays__tbtn--play{width:56px;height:56px;
 border-radius:50%;background:#C6FF5A;color:#0B0F05;border:0;font-size:17px}
.px.p3d-replays .p3d-replays__tbtn[disabled]{opacity:.4;cursor:not-allowed}
.px.p3d-replays .p3d-replays__scrubber{flex:1;min-width:64px;
 accent-color:#C6FF5A;height:44px;cursor:pointer}
.px.p3d-replays .p3d-replays__ttime{flex:none;font:700 11.5px/1.3 Barlow,sans-serif;
 color:#A9B2A2;text-align:right;font-variant-numeric:tabular-nums}
/* Step425E cycle2 (FinalReplayP): the \n in ttime never
   broke (no pre-line), so "Shot 1 of 19 0:00 / 0:04" ran
   one wide line and clipped at the card edge; the
   \u25b6/\u23ee glyphs rendered as a cut-out wedge/tiny
   marks in Barlow. Two-line time, narrower scrubber
   floor, inline SVG transport icons (design). */
.px.p3d-replays .p3d-replays__ttime{white-space:pre-line}
.px.p3d-replays .p3d-replays__scrubber{min-width:40px}
.px.p3d-replays .p3d-replays__transport2{box-sizing:border-box;max-width:100%}
.px.p3d-replays .p3d-replays__tbtn{display:grid;place-items:center;padding:0}
.px.p3d-replays .p3d-replays__tbtn svg{display:block}
.px.p3d-replays .p3d-replays__empty-cta{margin-top:6px;min-height:48px;
 padding:0 22px;border-radius:14px;border:0;cursor:pointer;
 background:linear-gradient(180deg,#d8ff8a,#c6ff5a 45%,#9be22d);
 color:#0b0f05;font:800 16px/1 "Barlow Condensed",sans-serif;
 letter-spacing:.05em;text-transform:uppercase}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-replays .p3d-replays__card{height:100dvh;max-height:100dvh}
 .px.p3d-replays .p3d-replays__board .p3d-replays__stage,
 .px.p3d-replays .p3d-replays__board .p3d-replays__table,
 .px.p3d-replays .p3d-replays__board-fallback{
  /* Step430B: 110px stage pushed transport half below the
     390px fold (play button clipped); 84 keeps it in frame. */
  height:calc(100dvh - 326px);min-height:84px}
 .px.p3d-replays .p3d-replays__playerbar{min-height:40px}
 .px.p3d-replays .p3d-replays__head{margin-bottom:6px}
 .px.p3d-replays .p3d-replays__transport2{padding:6px 10px}
 .px.p3d-replays .p3d-replays__tbtn{width:44px;height:44px}
 .px.p3d-replays .p3d-replays__tbtn--play{width:50px;height:50px}
 .px.p3d-replays .p3d-replays__line--dim{display:none}
 .px.p3d-replays .p3d-replays__section{margin:4px 0}
 /* Step425E: empty card filled the fold, LOAD REPLAY
    below it at 912x420. Compact so watch-by-id shows. */
 .px.p3d-replays .p3d-replays__empty{padding:10px 18px;gap:4px}
 .px.p3d-replays .p3d-replays__empty-disc{width:34px;height:34px}
 .px.p3d-replays .p3d-replays__empty-cta{min-height:42px}
 .px.p3d-replays .p3d-replays__head{gap:10px}
 .px.p3d-replays .p3d-replays__title{font-size:24px}
 .px.p3d-replays .p3d-replays__backbtn{width:38px;height:38px;min-height:38px}
}
@media (max-width:560px){
 .px.p3d-replays .p3d-replays__match{flex-wrap:nowrap}
 .px.p3d-replays .p3d-replays__match
  .p3d-replays__line{font-size:13px;line-height:1.35}
}
`;

/* Step425E: design transport icons as inline SVG
   (currentColor) - font glyphs for play/prev/next
   rendered broken in Barlow. */
function transportIcon(kind) {
    const paths = {
        prev: '<path d="M6 5h2v14H6zM20 5v14L9.5 12z"/>',
        next: '<path d="M16 5h2v14h-2zM4 5v14l10.5-7z"/>',
        play: '<path d="M8 5v14l11-7z"/>',
        pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/>'
    };
    return '<svg width="20" height="20" viewBox="0 0 24 24" ' +
        'fill="currentColor" aria-hidden="true">' +
        (paths[kind] || paths.play) + "</svg>";
}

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

/** 0.62 -> "62%". Pure. */
export function formatChance(chance) {
    if (!Number.isFinite(chance)) {
        return "—";
    }
    return `${Math.round(chance * 100)}%`;
}

/**
 * One line for a recorded shot. Pure.
 *
 * "Shot 3 · PlayerOne · potted 2, 5" / "Shot 3 · PlayerOne ·
 * no pot" / " · foul" when the shot fouled.
 *
 * @param {object} shot - a recorded shot
 * @param {Function} nameOf - (userId) => the player's name
 */
export function shotLine(shot, nameOf) {
    const who = nameOf(shot.userId);
    const potted = Array.isArray(shot.potted) ? shot.potted : [];
    const pot = potted.length > 0
        ? `potted ${potted.join(", ")}`
        : "no pot";
    const foul = shot.foul ? " · foul" : "";
    const over = shot.over ? " · match over" : "";
    return `Shot ${shot.n ?? "—"} · ${who} · ${pot}${foul}${over}`;
}

/** One line naming an own recorded match summary. Pure.
 *  Step353 batch7: human label only - opponent/result/date/
 *  shots. A raw match id (or a user-id slice) is never shown
 *  as the name of a match. */
export function matchSummaryLine(summary) {
    const players = (summary && Array.isArray(summary.players)
        ? summary.players : [])
        .map((p) => p && p.username ? String(p.username) : null)
        .filter(Boolean);
    const opponent = summary && typeof summary.opponent === "string" &&
            summary.opponent.trim()
        ? summary.opponent.trim() : null;
    const result = summary && summary.won === true ? "Won"
        : summary && summary.won === false ? "Lost" : null;
    const head = players.length > 0
        ? players.join(" vs ")
        : opponent ? `vs ${opponent}` : "Recorded match";
    const shots = summary && Number.isInteger(summary.shotCount)
        ? `${summary.shotCount} shot` +
            (summary.shotCount === 1 ? "" : "s")
        : null;
    const stamp = summary && (summary.recordedAt || summary.playedAt);
    const when = stamp
        ? new Date(stamp).toLocaleString([], {
            day: "numeric", month: "short",
            hour: "2-digit", minute: "2-digit"
        }) : null;
    const best = summary && summary.bestShot &&
        Number.isInteger(summary.bestShot.shotNumber)
        ? `best shot ${summary.bestShot.shotNumber}` +
            (Number.isFinite(summary.bestShot.score)
                ? ` (${summary.bestShot.score}/100)` : "")
        : null;
    return [head, result, when, shots, best]
        .filter(Boolean).join(" \u00b7 ");
}

/**
 * Table position -> percent offsets on the clip table.
 * The geometry lives in coachDiagram.js, shared with the
 * coach diagram so the two 2D tables cannot drift.
 */
export const ballPositionPercent = tablePositionPercent;

/** One caption line for a clip frame. Pure. */
export function clipFrameText(clip, frameIndex) {
    const frames = clip && Array.isArray(clip.frames) ? clip.frames : [];
    const frame = frames[frameIndex];
    if (!frame) {
        return "No clip frame.";
    }
    return `Shot ${clip.shotNumber ?? "—"} clip · frame ` +
        `${frameIndex + 1} of ${frames.length} · ${frame.phase} · ` +
        `${(frame.tMs / 1000).toFixed(2)}s of ` +
        `${(clip.durationMs / 1000).toFixed(2)}s`;
}

/**
 * The honest recipient-facing line for a failed shared-replay
 * read. Pure. The server deliberately answers unknown,
 * expired and revoked tokens identically (REPLAY_NOT_FOUND,
 * no oracle), so that line names all three rather than
 * guessing; 503 UNAVAILABLE is the pre-migration server (the
 * share-token table is not there yet) and says so.
 */
export function sharedReplayProblem(result) {
    const reason = result && result.reason;
    const status = result && result.status;
    if (reason === "UNAUTHENTICATED" || status === 401) {
        return "Sign in first, then tap TRY AGAIN — a shared " +
            "replay opens for a signed-in player with the link.";
    }
    if (reason === "UNAVAILABLE" || status === 503) {
        return "Sharing is not available on the server yet " +
            "(it answers 503). The link itself may be fine — " +
            "try again after the next update.";
    }
    if (reason === "RATE_LIMITED" || status === 429) {
        return "Too many share-link tries just now. Wait a " +
            "little, then tap TRY AGAIN.";
    }
    if (reason === "REPLAY_NOT_FOUND" ||
            reason === "SHARE_NOT_FOUND") {
        return "This share link is no longer available. It may " +
            "have expired, been revoked by a player in the " +
            "match, or never existed — ask the sender for a " +
            "fresh link.";
    }
    return "That shared replay could not be loaded. Check " +
        "the link, then tap TRY AGAIN.";
}

/** One caption line for the 3D player. Pure. */
export function replay3DCaption(session, shotCount) {
    if (!session) {
        return "";
    }
    const shot = session.shotNumber ?? "—";
    const of = session.mode === "match" && shotCount
        ? ` of ${shotCount}` : "";
    const secs = (Math.max(0, session.tMs || 0) / 1000).toFixed(1);
    const total = session.clip &&
        Number.isFinite(session.clip.durationMs)
        ? ` / ${(session.clip.durationMs / 1000).toFixed(1)}s` : "";
    return `3D replay · shot ${shot}${of} · ${secs}s${total}` +
        (session.phase ? ` · ${session.phase}` : "") +
        (session.speed && session.speed !== 1
            ? ` · ${session.speed}×` : "");
}

export default class ReplaysView {

    /**
     * @param {object} options
     * @param {object} options.ws5Client - getReplay()/getSlowMoLastShot()/shareReplay()/revokeReplayShares()/getCoach()/getSharedReplay()/getSharedShotClip()/getSharedSlowMo()
     * @param {Function} [options.onBack]
     * @param {Document} [options.document]
     * @param {Function} [options.setIntervalFn] - clip timer
     *   seam (tests); the global setInterval otherwise.
     * @param {Function} [options.clearIntervalFn] - ditto.
     * @param {Function} [options.createReplay3DPlayer] - test seam;
     *   default dynamically imports Replay3DPlayer
     * @param {Function} [options.now] - test seam (ms clock)
     * @param {Function} [options.requestFrame] - test seam
     * @param {Function} [options.cancelFrame] - test seam
     */
    constructor(options = {}) {
        const {
            ws5Client = null,
            onBack = null,
            onPractice = null,
            setIntervalFn = (fn, ms) => setInterval(fn, ms),
            clearIntervalFn = (id) => clearInterval(id),
            createReplay3DPlayer = null,
            now = null,
            requestFrame = null,
            cancelFrame = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this._setInterval = setIntervalFn;
        this._clearInterval = clearIntervalFn;
        this._createReplay3DPlayer = createReplay3DPlayer;
        this._now = typeof now === "function"
            ? now : () => Date.now();
        this._requestFrame = typeof requestFrame === "function"
            ? requestFrame
            : (fn) => (typeof requestAnimationFrame === "function"
                ? requestAnimationFrame(fn)
                : setTimeout(() => fn(this._now()), 16));
        this._cancelFrame = typeof cancelFrame === "function"
            ? cancelFrame
            : (id) => {
                if (typeof cancelAnimationFrame === "function") {
                    cancelAnimationFrame(id);
                }
                clearTimeout(id);
            };

        this.ws5Client = ws5Client;
        this.onBack = onBack;
        this.onPractice = onPractice;
        this._boardFallback = false;
        this.doc = doc;

        this.matchId = "";
        this.matches = null;
        // Durable-list paging: nextOffset is the server's
        // cursor for LOAD MORE (null = no more pages / an
        // older client that only ever returns page one).
        this.matchesTotal = null;
        this.matchesNextOffset = null;
        this._loadingMoreMatches = false;
        this.replay = null;
        this.coach = null;
        this.slowMo = null;
        this.clip = null;
        this.clipFrame = 0;
        this._clipTimer = null;
        // Clip playback speed: 1 for a shot/best clip, the
        // server's slow-mo factor (0.25) while slow-mo plays.
        this.clipSpeed = 1;
        this.clipMode = "clip";
        // Recipient mode: a share token opened this replay.
        // Names mask, seated-only actions hide, clip/slow-mo
        // reads go through the token.
        this.sharedMode = false;
        this.sharedToken = null;
        this.sharedError = null;
        this.share = null;
        // 3D re-render session (Replay3DPlayer): null when the
        // stage is closed. _clipCache memoises per-shot clip
        // specs for the loaded match (null = no recorded
        // table, skipped honestly in full-match playback).
        this.play3d = null;
        this._player3d = null;
        this._showStage3d = false;
        this._stage3dEl = null;
        this._caption3dEl = null;
        this._clipCache = new Map();
        this._play3dToken = 0;
        this._finished3d = false;
        this.currentShot = 0;
        this.state = "idle";
        this.error = null;
        this._pending = null;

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
        ensureProto(this.doc);
        ensureStyle(this.doc);

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div", "px p3d-scrim p3d-scrim--show p3d-replays");
        this.card = el("div", "p3d-panel p3d-replays__card");

        const head = el("div", "p3d-replays__head");
        const titles = el("div");
        const replaysTitle = el("div",
            "p3d-replays__title", "REPLAYS");
        // Step436E: page had no heading at all.
        replaysTitle.setAttribute?.("role", "heading");
        replaysTitle.setAttribute?.("aria-level", "1");
        titles.append(
            el("div", "p3d-replays__eyebrow",
                "SHOT BY SHOT · PROOF A MATCH WAS REAL"),
            replaysTitle
        );

        this.backButton = el("button",
            "p3d-btn p3d-replays__backbtn");
        this.backButton.setAttribute("aria-label",
            "Back to lobby");
        this.backButton.appendChild(
            el("span", "bk-label", "BACK TO LOBBY"));
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () =>
            this._goBack());
        // Step352: Escape returns too, only while this page
        // is the shown view (ViewState sets display:none on
        // hidden views) and not from a text field.
        this.doc.addEventListener?.("keydown", (event) => {
            if (!event || event.key !== "Escape") return;
            if (!this.element ||
                this.element.style.display === "none") return;
            const tag = event.target?.tagName;
            if (tag === "INPUT" || tag === "TEXTAREA" ||
                tag === "SELECT") return;
            this._goBack();
        });

        head.append(this.backButton, titles);

        this.bodyEl = el("div", "p3d-replays__body");
        this.statusEl = el("div", "p3d-replays__status");
        this.statusEl.setAttribute?.("aria-live", "polite");

        // Persistent 3D stage host: created once and re-appended
        // by _render, so re-renders never destroy the WebGL
        // canvas the player owns inside it.
        this._stage3dEl = el("div", "p3d-replays__stage");
        this._stage3dEl.setAttribute?.(
            "aria-label", "3D replay table");

        this.card.append(head, this.bodyEl, this.statusEl);
        this.element.appendChild(this.card);

        this._render();
    }

    _goBack() {
        // Step452E: the 2D clip timer kept re-rendering
        // the hidden page every frame until clip end;
        // leaving pauses it (play resumes on return).
        this._stopClip();
        this.stop3D();
        if (typeof this.onBack === "function") {
            this.onBack();
        }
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
        this.statusEl.className = "p3d-replays__status" +
            (tone ? ` p3d-replays__status--${tone}` : "");
        this.statusEl.setAttribute?.("role",
            tone === "bad" ? "alert" : "status");
    }

    _nameOf(userId) {
        if (!this.replay || !Array.isArray(this.replay.players)) {
            return this.sharedMode
                ? "Player"
                : (typeof userId === "string"
                    ? userId.slice(0, 8) : "Player");
        }
        const found = this.replay.players.find(
            (p) => p.userId === userId);
        if (found && found.username) {
            // A recipient is a stranger to both players: both
            // names mask, exactly as an opponent's does
            // in-match. The seated player's own screen keeps
            // full names.
            return this.sharedMode
                ? (maskUsername(found.username) || "Player")
                : found.username;
        }
        return this.sharedMode
            ? "Player"
            : (typeof userId === "string"
                ? userId.slice(0, 8) : "Player");
    }

    /** The share link for a minted token: the page link the
     *  recipient opens (token in the fragment, shareLink.js),
     *  with the site origin in front when the page has one.
     *  It used to be the raw API path, which showed the
     *  recipient JSON instead of the replay. */
    shareLink(token) {
        const origin = (typeof location !== "undefined" &&
            location && location.origin) ? location.origin : "";
        return shareLinkFor(token, origin);
    }

    /**
     * Load-on-entry: the player's own recorded matches, so
     * the screen opens on a list to tap instead of a match id
     * to type. A loaded match is refetched too. Never throws;
     * a failed list leaves the id entry working.
     */
    async refresh() {
        if (this.sharedMode && this.sharedToken) {
            return this.loadShared(this.sharedToken);
        }
        await this.loadList();
        if (this.matchId) {
            return this.load(this.matchId);
        }
        return { ok: Array.isArray(this.matches) };
    }

    /** Fetches the own-matches list (GET /api/replays/mine). */
    async loadList() {
        const result = await this._call(
            () => this.ws5Client.getMyReplays());
        this.matches = result && result.ok &&
            Array.isArray(result.replays)
            ? result.replays
            : [];
        this.matchesTotal = result && result.ok &&
            Number.isInteger(result.total)
            ? result.total
            : null;
        this.matchesNextOffset = result && result.ok &&
            Number.isInteger(result.nextOffset)
            ? result.nextOffset
            : null;
        this._render();
        return result;
    }

    /**
     * Appends the next page of the durable own-matches list.
     * Rows already shown are not repeated (a match finishing
     * between pages shifts every offset by one). Never
     * throws; a failed page leaves the list as it was.
     */
    async loadMoreList() {
        if (this._loadingMoreMatches ||
            !Number.isInteger(this.matchesNextOffset) ||
            !this.ws5Client ||
            typeof this.ws5Client.getMyReplaysPage !== "function") {
            return { ok: false, reason: "NO_MORE_PAGES" };
        }
        this._loadingMoreMatches = true;
        try {
            const result = await this._call(
                () => this.ws5Client.getMyReplaysPage(
                    20, this.matchesNextOffset));
            if (!result || !result.ok ||
                !Array.isArray(result.replays)) {
                this._status(
                    "More matches could not be loaded.", "bad");
                return { ok: false,
                    reason: (result && result.reason) ||
                        "REQUEST_FAILED" };
            }
            const seen = new Set(
                (this.matches || []).map((m) => m.matchId));
            this.matches = [
                ...(this.matches || []),
                ...result.replays.filter(
                    (m) => m && !seen.has(m.matchId))
            ];
            if (Number.isInteger(result.total)) {
                this.matchesTotal = result.total;
            }
            this.matchesNextOffset =
                Number.isInteger(result.nextOffset)
                    ? result.nextOffset
                    : null;
            this._render();
            return { ok: true };
        } finally {
            this._loadingMoreMatches = false;
        }
    }

    /**
     * Plays the player's best-shot clip in a match: the
     * server picks their highest-rated shot (the prize's own
     * maths) and returns the existing clip frames for it.
     * With a matchId from the list, that match loads first.
     */
    async loadBestClip(matchId) {
        const id = typeof matchId === "string" && matchId.trim() !== ""
            ? matchId.trim()
            : this.matchId;
        if (!id) {
            this._status("Pick a match first.", "bad");
            return { ok: false, reason: "NO_MATCH" };
        }
        if (id !== this.matchId || !this.replay) {
            const loaded = await this.load(id);
            if (!loaded.ok) {
                return loaded;
            }
        }
        this.stop3D();
        const result = await this._call(
            () => this.ws5Client.getBestShotClip(id));
        if (!result || !result.ok || !result.clip) {
            this._status(
                result && result.reason === "NO_BEST_SHOT"
                    ? "No rated best shot in this match yet."
                    : `Best-shot clip could not be loaded: ` +
                        `${result && result.reason}`,
                "bad");
            return { ok: false, reason: result && result.reason };
        }
        this._stopClip();
        this.clip = result.clip;
        this._clipCache.set(result.clip.shotNumber, result.clip);
        this.clipFrame = 0;
        this.clipSpeed = 1;
        this.clipMode = "best";
        const shots = Array.isArray(this.replay.shots)
            ? this.replay.shots : [];
        const at = shots.findIndex(
            (shot) => shot.n === result.clip.shotNumber);
        if (at !== -1) {
            this.currentShot = at;
        }
        this._status(
            `Your best shot: shot ${result.clip.shotNumber}` +
            (Number.isFinite(result.score)
                ? ` (${result.score}/100)` : ""), "good");
        this._render();
        return { ok: true };
    }

    /**
     * Loads one finished match's replay. Never throws: a failed
     * call leaves an error line, not a crash.
     */
    load(matchId) {
        const id = typeof matchId === "string" ? matchId.trim() : "";
        if (id.length === 0) {
            this._status("Type a match id first.", "bad");
            return Promise.resolve({ ok: false, reason: "EMPTY_MATCH_ID" });
        }
        if (!this.ws5Client ||
            typeof this.ws5Client.getReplay !== "function") {
            this.state = "error";
            this.error = "NO_CLIENT";
            this._render();
            return Promise.resolve({ ok: false, reason: "NO_CLIENT" });
        }
        if (this._pending) {
            return this._pending;
        }
        this.stop3D();
        this._clipCache.clear();
        this.state = "loading";
        this._render();
        this._pending = (async () => {
            let result = null;
            try {
                result = await this.ws5Client.getReplay(id);
            } catch {
                result = null;
            }
            if (!result || !result.ok || !result.replay) {
                this.state = "error";
                this.error = (result && result.reason) || "REQUEST_FAILED";
                this._status(
                    "Could not load that replay. Check the match id, " +
                        "or that you played in that match.", "bad");
                this._render();
                return { ok: false, reason: this.error };
            }
            this.matchId = id;
            this.sharedMode = false;
            this.sharedToken = null;
            this.sharedError = null;
            this.replay = result.replay;
            this.coach = null;
            this.slowMo = null;
            this._stopClip();
            this.clip = null;
            this.clipFrame = 0;
            this.clipSpeed = 1;
            this.clipMode = "clip";
            this.share = null;
            this.currentShot = 0;
            this.state = "idle";
            this.error = null;
            this._status("", "");
            this._render();
            await this._prepareBoard();
            return { ok: true };
        })().finally(() => {
            this._pending = null;
        });
        return this._pending;
    }

    /**
     * Recipient entry: consume a share token (or a pasted
     * share link) and watch that replay. Never throws; every
     * failure lands in sharedError with the honest line for
     * its state (signed-out / expired-or-revoked-or-unknown /
     * 503 pre-migration / rate-limited), and the token is
     * kept so TRY AGAIN works after signing in - the boot
     * deep link wipes it from the address bar.
     */
    async loadShared(input) {
        // A different match is coming in through the token:
        // stop any 3D playback and drop the per-shot clip
        // cache (keyed by shot number only), exactly as
        // load() does for a seated match change.
        this.stop3D();
        this._clipCache.clear();
        const token = parseShareToken(
            typeof input === "string" ? input : "");
        this.sharedMode = true;
        if (!token) {
            this.sharedToken = null;
            this.sharedError =
                "That is not a share link. Paste the whole " +
                "link the sender gave you.";
            this.state = "error";
            this.error = "SHARE_LINK_INVALID";
            this._render();
            return { ok: false, reason: "SHARE_LINK_INVALID" };
        }
        this.sharedToken = token;
        if (!this.ws5Client ||
                typeof this.ws5Client.getSharedReplay !==
                    "function") {
            this.sharedError = sharedReplayProblem(
                { reason: "UNAVAILABLE", status: 503 });
            this.state = "error";
            this.error = "NO_CLIENT";
            this._render();
            return { ok: false, reason: "NO_CLIENT" };
        }
        this.state = "loading";
        this.sharedError = null;
        this._render();
        const result = await this._call(
            () => this.ws5Client.getSharedReplay(token));
        if (!result || !result.ok || !result.replay) {
            this.state = "error";
            this.error = (result && result.reason) ||
                "REQUEST_FAILED";
            this.sharedError = sharedReplayProblem(result);
            this._status(this.sharedError, "bad");
            this._render();
            return { ok: false, reason: this.error,
                status: result && result.status };
        }
        this.replay = result.replay;
        this.matchId = result.replay.matchId || "";
        this.coach = null;
        this.slowMo = null;
        this.share = null;
        this._stopClip();
        this.clip = null;
        this.clipFrame = 0;
        this.clipSpeed = 1;
        this.clipMode = "clip";
        this.currentShot = 0;
        this.state = "idle";
        this.error = null;
        this.sharedError = null;
        this._status(
            "Shared replay — names are masked, and it shows " +
            "shots only, never a stake or a payout.", "good");
        this._render();
        await this._prepareBoard();
        return { ok: true };
    }

    /** Leaves recipient mode for the player's own replays. */
    async exitShared() {
        this.stop3D();
        this._clipCache.clear();
        this.sharedMode = false;
        this.sharedToken = null;
        this.sharedError = null;
        this.replay = null;
        this.matchId = "";
        this.slowMo = null;
        this._stopClip();
        this.clip = null;
        this.state = "idle";
        this.error = null;
        this._status("", "");
        return this.refresh();
    }

    /**
     * Slow-mo of the last shot, actually played: the answer
     * carries the last shot's clip spec, and the clip player
     * animates its frames at slowMoFactor speed (play/pause/
     * step on the same controls), naming each frame's phase.
     * An older server without the clip in the answer is
     * covered by fetching the shot clip directly; a last
     * shot with no recorded table says so instead of
     * animating a fabricated one. Recipients read through
     * the token; seated players through their match.
     */
    async slowMoLastShot() {
        if (!this.replay) {
            return { ok: false, reason: "NO_REPLAY" };
        }
        const result = await this._call(() =>
            this.sharedMode && this.sharedToken &&
                    typeof this.ws5Client.getSharedSlowMo ===
                        "function"
                ? this.ws5Client.getSharedSlowMo(this.sharedToken)
                : this.ws5Client.getSlowMoLastShot(this.matchId));
        if (!result || !result.ok) {
            this._status(
                "Slow-mo could not be loaded. Try again in a moment.", "bad");
            return { ok: false, reason: result && result.reason };
        }
        this.slowMo = result;
        let clip = result.clip || null;
        if (!clip && result.shot &&
                Number.isInteger(result.shot.n) &&
                !result.clipError) {
            const fetched = await this._call(() =>
                this.sharedMode && this.sharedToken &&
                        typeof this.ws5Client.getSharedShotClip ===
                            "function"
                    ? this.ws5Client.getSharedShotClip(
                        this.sharedToken, result.shot.n)
                    : (typeof this.ws5Client.getShotClip ===
                            "function"
                        ? this.ws5Client.getShotClip(
                            this.matchId, result.shot.n)
                        : { ok: false, reason: "NO_CLIENT" }));
            if (fetched && fetched.ok && fetched.clip) {
                clip = fetched.clip;
            }
        }
        if (clip && Array.isArray(clip.frames) &&
                clip.frames.length > 0) {
            this._stopClip();
            this.clip = clip;
            if (Number.isInteger(clip.shotNumber)) {
                this._clipCache.set(clip.shotNumber, clip);
            }
            this.clipFrame = 0;
            this.clipMode = "slowmo";
            this.clipSpeed =
                Number.isFinite(result.slowMoFactor) &&
                    result.slowMoFactor > 0
                    ? result.slowMoFactor
                    : 0.25;
            const shots = Array.isArray(this.replay.shots)
                ? this.replay.shots : [];
            const at = shots.findIndex(
                (shot) => shot.n === clip.shotNumber);
            if (at !== -1) {
                this.currentShot = at;
            }
            this._render();
            // Play it: tapping SLOW-MO means watch it move.
            // PAUSE / frame-step are on the player below.
            this.toggleClipPlay();
        } else {
            this._status(
                "Slow-mo has no recorded table for the last " +
                "shot, so there is nothing honest to animate.",
                "bad");
            this._render();
        }
        return { ok: true, playing: Boolean(clip) };
    }

    /**
     * Loads the rendered clip spec for the currently selected
     * shot (the best-shot prize clip is the same call with the
     * prize's shot number) and shows its first frame.
     */
    async loadClip() {
        if (!this.replay) {
            return;
        }
        const shots = Array.isArray(this.replay.shots)
            ? this.replay.shots : [];
        const shot = shots[this.currentShot];
        if (!shot || !Number.isInteger(shot.n)) {
            this._status("No recorded shot to clip.", "bad");
            return;
        }
        this.stop3D();
        const result = await this._call(() =>
            this.sharedMode && this.sharedToken &&
                    typeof this.ws5Client.getSharedShotClip ===
                        "function"
                ? this.ws5Client.getSharedShotClip(
                    this.sharedToken, shot.n)
                : this.ws5Client.getShotClip(this.matchId, shot.n));
        if (!result || !result.ok || !result.clip) {
            this._status(
                "That clip could not be loaded. Try again in a moment.", "bad");
            return;
        }
        this._stopClip();
        this.clip = result.clip;
        this._clipCache.set(result.clip.shotNumber, result.clip);
        this.clipFrame = 0;
        this.clipSpeed = 1;
        this.clipMode = "clip";
        this._render();
    }

    _stopClip() {
        if (this._clipTimer !== null) {
            this._clearInterval(this._clipTimer);
            this._clipTimer = null;
        }
    }

    /** Plays/pauses the loaded clip frame sequence. */
    toggleClipPlay() {
        if (!this.clip || !Array.isArray(this.clip.frames) ||
            this.clip.frames.length === 0) {
            return;
        }
        if (this.play3d && this.play3d.playing) {
            this.pause3D();
        }
        if (this._clipTimer !== null) {
            this._stopClip();
            this._render();
            return;
        }
        if (this.clipFrame >= this.clip.frames.length - 1) {
            this.clipFrame = 0;
        }
        const fps = Number.isFinite(this.clip.fps) && this.clip.fps > 0
            ? this.clip.fps : 12;
        // Slow-mo is the same player at a stretched frame
        // interval: factor 0.25 shows each frame four times
        // as long, phases and all.
        const speed = Number.isFinite(this.clipSpeed) &&
            this.clipSpeed > 0 ? this.clipSpeed : 1;
        this._clipTimer = this._setInterval(() => {
            if (this.clipFrame >= this.clip.frames.length - 1) {
                this._stopClip();
                this._render();
                return;
            }
            this.clipFrame += 1;
            this._render();
        }, Math.round(1000 / (fps * speed)));
        this._render();
    }

    /** Steps the clip player one frame. */
    stepClipFrame(delta) {
        if (!this.clip || !Array.isArray(this.clip.frames)) {
            return;
        }
        this._stopClip();
        this.clipFrame = Math.max(0, Math.min(
            this.clip.frames.length - 1, this.clipFrame + delta));
        if (this.play3d && this.play3d.clip === this.clip) {
            const frame = this.clip.frames[this.clipFrame];
            this.play3d.tMs = frame ? frame.tMs : 0;
        }
        this._render();
    }

    // --------------------------------------------------------
    // 3D re-render playback (defect B)
    // --------------------------------------------------------

    /** Lazily builds the 3D player; null when WebGL/the chunk
     *  is unavailable (the 2D clip player remains). */
    async _ensurePlayer3D() {
        if (this._player3d) {
            return this._player3d;
        }
        this._showStage3d = true;
        this._render();
        try {
            const create = this._createReplay3DPlayer ||
                (async (host) => {
                    const { default: Replay3DPlayer } =
                        await import("./Replay3DPlayer.js");
                    return new Replay3DPlayer(host);
                });
            this._player3d = await create(this._stage3dEl);
        } catch {
            this._player3d = null;
            this._showStage3d = false;
            this._status(
                "3D replay isn't available on this device — " +
                "the 2D clip below still works.", "bad");
            this._render();
            return null;
        }
        if (this._player3d &&
            typeof this._player3d.resize === "function") {
            this._player3d.resize();
        }
        return this._player3d;
    }

    /** One shot's clip spec, memoised; null = cannot render
     *  (no recorded table / fetch failed). Never throws. */
    async _clipForShot3D(shot) {
        if (!shot || !Number.isInteger(shot.n)) {
            return null;
        }
        if (this._clipCache.has(shot.n)) {
            return this._clipCache.get(shot.n);
        }
        const result = await this._call(() =>
            this.sharedMode && this.sharedToken &&
                    typeof this.ws5Client.getSharedShotClip ===
                        "function"
                ? this.ws5Client.getSharedShotClip(
                    this.sharedToken, shot.n)
                : this.ws5Client.getShotClip(this.matchId, shot.n));
        const clip = result && result.ok && result.clip &&
            Array.isArray(result.clip.frames)
            ? result.clip : null;
        this._clipCache.set(shot.n, clip);
        return clip;
    }

    _draw3D() {
        const session = this.play3d;
        if (!session || !this._player3d || !session.clip) {
            return;
        }
        const shots = Array.isArray(this.replay?.shots)
            ? this.replay.shots : [];
        const frame = this._player3d.draw(
            session.clip, session.tMs, shots[session.shotIndex]);
        if (frame && frame.phase) {
            session.phase = frame.phase;
        }
        if (this._caption3dEl) {
            this._caption3dEl.textContent =
                replay3DCaption(session, shots.length);
        }
    }

    _schedule3D(token) {
        const session = this.play3d;
        if (!session || !session.playing ||
            token !== this._play3dToken) {
            return;
        }
        session.frameId = this._requestFrame(() => {
            if (token !== this._play3dToken || !this.play3d ||
                !this.play3d.playing) {
                return;
            }
            this._tick3D(token);
        });
    }

    _tick3D(token) {
        const session = this.play3d;
        if (!session || !session.clip) {
            return;
        }
        if (this.doc && this.doc.hidden) {
            this.pause3D();
            return;
        }
        const nowMs = this._now();
        const dt = Math.max(0, nowMs - session.lastNow);
        session.lastNow = nowMs;
        session.tMs += dt * session.speed;
        const duration = Number.isFinite(session.clip.durationMs)
            ? session.clip.durationMs : 0;
        if (session.tMs < duration) {
            this._draw3D();
            this._schedule3D(token);
            return;
        }
        session.tMs = duration;
        this._draw3D();
        if (session.mode === "match") {
            // Advance (fetching the next clip) without letting
            // fetch time eat into the next shot's timeline.
            session.playing = false;
            this._advanceMatch3D(session.shotIndex + 1, token);
        } else {
            session.playing = false;
            this._render();
        }
    }

    /** Moves full-match playback to the next renderable shot
     *  at/after `fromIndex`; finishes honestly at the end. */
    async _advanceMatch3D(fromIndex, token) {
        const shots = Array.isArray(this.replay?.shots)
            ? this.replay.shots : [];
        for (let i = fromIndex; i < shots.length; i += 1) {
            if (token !== this._play3dToken || !this.play3d) {
                return { ok: false, reason: "STOPPED" };
            }
            const clip = await this._clipForShot3D(shots[i]);
            if (token !== this._play3dToken || !this.play3d) {
                return { ok: false, reason: "STOPPED" };
            }
            if (!clip) {
                this.play3d.skipped.push(shots[i].n);
                continue;
            }
            this.currentShot = i;
            Object.assign(this.play3d, {
                shotIndex: i,
                shotNumber: shots[i].n,
                clip,
                tMs: 0,
                phase: "aim",
                playing: true,
                lastNow: this._now()
            });
            this.clip = clip;
            this.clipFrame = 0;
            this._render();
            this._draw3D();
            this._schedule3D(token);
            return { ok: true, shotNumber: shots[i].n };
        }
        const skipped = this.play3d ? this.play3d.skipped : [];
        this.play3d = null;
        this._finished3d = true;
        this._showStage3d = Boolean(this._player3d);
        this._status(
            "3D replay finished." +
            (skipped.length > 0
                ? ` Shot${skipped.length === 1 ? "" : "s"} ` +
                  `${skipped.join(", ")} had no recorded table ` +
                  "and could not be re-rendered."
                : ""), "good");
        this._render();
        return { ok: true, finished: true, skipped };
    }

    /**
     * Step421F1 board-first default: opening a replay puts
     * the board player first, paused on the first renderable
     * shot. Play/pause + scrubber are the transport under
     * it. No recorded table / no WebGL = honest fallback
     * board, shot list still below.
     */
    async _prepareBoard() {
        const shots = Array.isArray(this.replay?.shots)
            ? this.replay.shots : [];
        if (!shots.length || this.play3d) return { ok: false };
        const player = await this._ensurePlayer3D();
        if (!player) {
            this._boardFallback = true;
            this._render();
            return { ok: false, reason: "NO_3D" };
        }
        for (let i = 0; i < shots.length; i += 1) {
            const clip = await this._clipForShot3D(shots[i]);
            if (!clip) continue;
            this.currentShot = i;
            this.clip = clip;
            this.clipFrame = 0;
            this._boardFallback = false;
            this.play3d = {
                mode: "match", shotIndex: i,
                shotNumber: shots[i].n, clip, tMs: 0,
                phase: "aim", speed: 1, playing: false,
                lastNow: this._now(), skipped: [],
                frameId: null
            };
            this._showStage3d = true;
            this._render();
            this._draw3D();
            return { ok: true, shotNumber: shots[i].n };
        }
        this._boardFallback = true;
        this._showStage3d = false;
        this._status(
            "No recorded table in this replay, so there " +
            "is no board to re-render — the shot list " +
            "below is the record.", "bad");
        this._render();
        return { ok: false, reason: "NO_TABLE" };
    }

    /** Scrubber seek: pause on the chosen shot's board. */
    async _seekBoard(index) {
        const shots = Array.isArray(this.replay?.shots)
            ? this.replay.shots : [];
        const at = Math.max(0, Math.min(
            shots.length - 1, index));
        this.currentShot = at;
        if (this.play3d) this.pause3D();
        const clip = await this._clipForShot3D(shots[at]);
        if (clip && this._player3d) {
            this.clip = clip;
            this.clipFrame = 0;
            this._boardFallback = false;
            this.play3d = {
                mode: "match", shotIndex: at,
                shotNumber: shots[at].n, clip, tMs: 0,
                phase: "aim",
                speed: this.play3d ? this.play3d.speed : 1,
                playing: false, lastNow: this._now(),
                skipped: [], frameId: null
            };
            this._showStage3d = true;
            this._render();
            this._draw3D();
        } else {
            this._boardFallback = true;
            this._showStage3d = false;
            this._render();
        }
        return { ok: Boolean(clip) };
    }

    /**
     * Plays the whole recorded match on the 3D table, shot by
     * shot from shot 1. Resumes a paused full-match session.
     */
    async playFullMatch3D() {
        if (!this.replay) {
            return { ok: false, reason: "NO_REPLAY" };
        }
        if (this.play3d && this.play3d.mode === "match" &&
            !this.play3d.playing && this.play3d.clip) {
            return this.resume3D();
        }
        const player = await this._ensurePlayer3D();
        if (!player) {
            return { ok: false, reason: "NO_3D" };
        }
        this._stopClip();
        this._finished3d = false;
        const token = ++this._play3dToken;
        this.play3d = {
            mode: "match", shotIndex: 0, shotNumber: null,
            clip: null, tMs: 0, phase: "aim", speed: 1,
            playing: false, lastNow: this._now(),
            skipped: [], frameId: null
        };
        this._showStage3d = true;
        this._status("Playing the full match in 3D…", "good");
        return this._advanceMatch3D(0, token);
    }

    /** Plays the currently loaded clip on the 3D table. */
    async playClip3D() {
        if (!this.replay) {
            return { ok: false, reason: "NO_REPLAY" };
        }
        if (!this.clip) {
            await this.loadClip();
            if (!this.clip) {
                return { ok: false, reason: "NO_CLIP" };
            }
        }
        const player = await this._ensurePlayer3D();
        if (!player) {
            return { ok: false, reason: "NO_3D" };
        }
        this._stopClip();
        const shots = Array.isArray(this.replay.shots)
            ? this.replay.shots : [];
        const at = shots.findIndex(
            (shot) => shot.n === this.clip.shotNumber);
        const duration = Number.isFinite(this.clip.durationMs)
            ? this.clip.durationMs : 0;
        const resumeAt = this.play3d &&
            this.play3d.mode === "clip" &&
            this.play3d.clip === this.clip &&
            this.play3d.tMs < duration
            ? this.play3d.tMs : 0;
        const token = ++this._play3dToken;
        this.play3d = {
            mode: "clip",
            shotIndex: at === -1 ? this.currentShot : at,
            shotNumber: this.clip.shotNumber,
            clip: this.clip, tMs: resumeAt, phase: "aim",
            // A slow-mo clip re-rendered in 3D keeps its
            // factor speed unless a 3D session already chose
            // a speed for this clip.
            speed: this.play3d
                ? this.play3d.speed
                : (this.clipMode === "slowmo" &&
                        Number.isFinite(this.clipSpeed) &&
                        this.clipSpeed > 0
                    ? this.clipSpeed : 1),
            playing: true, lastNow: this._now(),
            skipped: [], frameId: null
        };
        this._showStage3d = true;
        this._render();
        this._draw3D();
        this._schedule3D(token);
        return { ok: true };
    }

    pause3D() {
        if (!this.play3d) {
            return { ok: false, reason: "NO_SESSION" };
        }
        this.play3d.playing = false;
        if (this.play3d.frameId !== null) {
            this._cancelFrame(this.play3d.frameId);
            this.play3d.frameId = null;
        }
        this._render();
        return { ok: true };
    }

    resume3D() {
        if (!this.play3d || !this.play3d.clip) {
            return { ok: false, reason: "NO_SESSION" };
        }
        const duration = Number.isFinite(
            this.play3d.clip.durationMs)
            ? this.play3d.clip.durationMs : 0;
        if (this.play3d.tMs >= duration) {
            this.play3d.tMs = 0;
        }
        this.play3d.playing = true;
        this.play3d.lastNow = this._now();
        const token = ++this._play3dToken;
        this._render();
        this._draw3D();
        this._schedule3D(token);
        return { ok: true };
    }

    /** Skips to the next shot in full-match 3D playback. */
    async nextShot3D() {
        if (!this.play3d || this.play3d.mode !== "match") {
            return { ok: false, reason: "NO_SESSION" };
        }
        if (this.play3d.frameId !== null) {
            this._cancelFrame(this.play3d.frameId);
        }
        const token = ++this._play3dToken;
        this.play3d.playing = false;
        return this._advanceMatch3D(
            this.play3d.shotIndex + 1, token);
    }

    /** Cycles 1x -> 0.5x -> 0.25x (slow-mo) -> 2x. */
    /** Prototype speed segmented: set the 3D speed directly. */
    setSpeed3D(speed) {
        if (!this.play3d ||
            ![0.25, 0.5, 1, 2].includes(speed)) {
            return { ok: false, reason: "NO_SESSION" };
        }
        this.play3d.speed = speed;
        this.play3d.lastNow = this._now();
        this._render();
        this._draw3D();
        return { ok: true, speed };
    }

    cycleSpeed3D() {
        if (!this.play3d) {
            return { ok: false, reason: "NO_SESSION" };
        }
        const speeds = [1, 0.5, 0.25, 2];
        const at = speeds.indexOf(this.play3d.speed);
        this.play3d.speed = speeds[(at + 1) % speeds.length];
        this.play3d.lastNow = this._now();
        this._render();
        this._draw3D();
        return { ok: true, speed: this.play3d.speed };
    }

    /** Stops 3D playback and closes the stage. The player (and
     *  its WebGL context) is kept for the next tap. */
    stop3D() {
        this._play3dToken += 1;
        if (this.play3d && this.play3d.frameId !== null) {
            this._cancelFrame(this.play3d.frameId);
        }
        const wasActive = Boolean(this.play3d || this._showStage3d);
        this.play3d = null;
        this._finished3d = false;
        this._showStage3d = false;
        if (wasActive && this.bodyEl) {
            this._render();
        }
        return { ok: true };
    }

    /** Mints a share token for the loaded replay. */
    async shareReplay() {
        if (!this.replay) {
            return;
        }
        const result = await this._call(
            () => this.ws5Client.shareReplay(this.matchId));
        if (!result || !result.ok) {
            this._status(
                "Sharing failed. Try again in a moment.", "bad");
            return;
        }
        this.share = result;
        this._status("Share link ready — a signed-in player with it can " +
            "watch the replay.", "good");
        this._render();
    }

    /** Revokes every live share link for the loaded replay. */
    async stopSharing() {
        if (!this.replay ||
                typeof this.ws5Client.revokeReplayShares !==
                    "function") {
            return;
        }
        const result = await this._call(
            () => this.ws5Client.revokeReplayShares(this.matchId));
        if (!result || !result.ok) {
            this._status(
                "Could not stop sharing. Try again in a moment.",
                "bad");
            return;
        }
        this.share = null;
        this._status(
            "Sharing stopped — every share link for this match " +
            "has been revoked.", "good");
        this._render();
    }

    /** The shot-coach lines for the loaded replay. */
    async loadCoach() {
        if (!this.replay) {
            return;
        }
        const result = await this._call(
            () => this.ws5Client.getCoach(this.matchId));
        if (!result || !result.ok) {
            this._status(
                "Coach lines could not be loaded. Try again in a moment.", "bad");
            return;
        }
        this.coach = result;
        this._render();
    }

    /** One guarded client call: a throwing client becomes a failed result. */
    async _call(fn) {
        if (!this.ws5Client || typeof fn !== "function") {
            return { ok: false, reason: "NO_CLIENT" };
        }
        try {
            return await fn();
        } catch {
            return { ok: false, reason: "REQUEST_FAILED" };
        }
    }

    _step(delta) {
        if (!this.replay || !Array.isArray(this.replay.shots) ||
            this.replay.shots.length === 0) {
            return;
        }
        const next = this.currentShot + delta;
        this.currentShot = Math.max(0, Math.min(
            this.replay.shots.length - 1, next));
        this._render();
    }

    _render() {
        if (!this.bodyEl) {
            return;
        }
        const el = (t, c, x) => this._el(t, c, x);
        // Step436B: _render rebuilds the whole body, so a
        // keyboard seek (scrubber arrow, Next, shot marker,
        // play/pause) destroyed the focused control and
        // dropped focus to BODY (probe-measured) - the next
        // arrow/Tab restarted from the top. Remember the
        // focused control's identity and restore focus to
        // its rebuilt twin, only when focus was actually
        // lost to BODY (never steal it from elsewhere).
        let focusKey = null;
        try {
            const active = this.doc?.activeElement;
            if (active && this.bodyEl.contains?.(active) &&
                (active.tagName === "BUTTON" ||
                    active.tagName === "INPUT")) {
                focusKey = {
                    scrubber: Boolean(active.classList
                        ?.contains("p3d-replays__scrubber")),
                    label: active.getAttribute?.("aria-label"),
                    text: (active.textContent || "")
                        .replace(/\s+/g, " ").trim()
                };
            }
        } catch { /* stub */ }
        this.bodyEl.replaceChildren();
        if (focusKey) {
            const restore = () => {
                try {
                    const active = this.doc?.activeElement;
                    if (active && active !== this.doc.body) {
                        return;
                    }
                    const cands = [...this.bodyEl
                        .querySelectorAll("button,input")];
                    const twin = cands.find((c) =>
                        (focusKey.scrubber && c.classList
                            ?.contains(
                                "p3d-replays__scrubber")) ||
                        (focusKey.label &&
                            c.getAttribute?.("aria-label") ===
                                focusKey.label) ||
                        // Play toggles its label on re-render.
                        ((focusKey.label === "Play replay" ||
                            focusKey.label ===
                                "Pause replay") &&
                            (c.getAttribute?.("aria-label") ===
                                "Play replay" ||
                                c.getAttribute?.(
                                    "aria-label") ===
                                    "Pause replay")) ||
                        // Step443B: SPEED 1x re-renders as
                        // SPEED 0.5x (and PAUSE 3D as RESUME
                        // 3D), so exact-text twin matching
                        // missed and focus fell to the
                        // scrubber (probe). Match the family.
                        (/^SPEED /.test(focusKey.text) &&
                            /^SPEED /.test((c.textContent || "")
                                .replace(/\s+/g, " ").trim())) ||
                        ((focusKey.text === "PAUSE 3D" ||
                            focusKey.text === "RESUME 3D") &&
                            ((c.textContent || "")
                                .replace(/\s+/g, " ").trim() ===
                                "PAUSE 3D" ||
                                (c.textContent || "")
                                    .replace(/\s+/g, " ")
                                    .trim() === "RESUME 3D")) ||
                        (focusKey.text &&
                            (c.textContent || "")
                                .replace(/\s+/g, " ")
                                .trim() === focusKey.text));
                    const target = twin && !twin.disabled
                        ? twin
                        : cands.find((c) => c.classList
                            ?.contains(
                                "p3d-replays__scrubber"));
                    target?.focus?.();
                } catch { /* stub */ }
            };
            if (typeof queueMicrotask === "function") {
                queueMicrotask(restore);
            } else if (typeof setTimeout === "function") {
                setTimeout(restore, 0);
            }
        }

        // ---- recipient mode head ----
        if (this.sharedMode) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section", "SHARED REPLAY"));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "Someone shared this match with you. Names " +
                    "are masked; it shows shots only — never a " +
                    "stake or a payout."));
            const sharedRow = el("div", "p3d-replays__row");
            if (this.sharedToken) {
                const again = el("button", "p3d-btn", "TRY AGAIN");
                again.type = "button";
                again.addEventListener("click", () =>
                    this.loadShared(this.sharedToken));
                sharedRow.appendChild(again);
            }
            const mine = el("button", "p3d-btn", "MY REPLAYS");
            mine.type = "button";
            mine.addEventListener("click", () => this.exitShared());
            sharedRow.appendChild(mine);
            this.bodyEl.appendChild(sharedRow);
            if (this.sharedError) {
                this.bodyEl.appendChild(
                    el("div", "p3d-replays__line", this.sharedError));
            }
        }

        if (!this.sharedMode && !this.replay) {
            // ---- your matches (the list is the entry point) ----
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section", "YOUR MATCHES"));
            if (!Array.isArray(this.matches)) {
                this.bodyEl.appendChild(
                    el("div", "p3d-replays__line p3d-replays__dim",
                        "Loading your recorded matches…"));
            } else if (this.matches.length === 0) {
                const empty = el("div",
                    "emp p3d-replays__empty");
                const disc = emptyArtEl(this.doc, "replays", 64);
                disc.className += " p3d-replays__empty-disc";
                const cta = el("button",
                    "p3d-replays__empty-cta",
                    typeof this.onPractice === "function"
                        ? "PLAY FREE PRACTICE"
                        : "BACK TO LOBBY");
                cta.type = "button";
                cta.addEventListener("click", () => {
                    if (typeof this.onPractice ===
                            "function") this.onPractice();
                    else this._goBack();
                });
                empty.append(
                    disc,
                    el("span", "h", "No replays yet"),
                    el("span", "t m",
                        "Every match you finish is saved " +
                        "here, shot by shot."),
                    cta);
                this.bodyEl.appendChild(empty);
            } else {
                for (const summary of this.matches) {
                    const node = el("div",
                        "p3d-replays__shot p3d-replays__match");
                    node.appendChild(
                        el("div", "p3d-replays__line",
                            matchSummaryLine(summary)));
                    const row = el("div", "p3d-replays__row");
                    const watch = el("button", "p3d-btn", "WATCH");
                    watch.type = "button";
                    watch.addEventListener("click", () =>
                        this.load(summary.matchId));
                    row.appendChild(watch);
                    if (summary.bestShot) {
                        const best = el("button", "p3d-btn",
                            "BEST SHOT CLIP");
                        best.type = "button";
                        best.addEventListener("click", () =>
                            this.loadBestClip(summary.matchId));
                        row.appendChild(best);
                    }
                    node.appendChild(row);
                    this.bodyEl.appendChild(node);
                }
                if (Number.isInteger(this.matchesNextOffset)) {
                    const moreRow = el("div", "p3d-replays__row");
                    const more = el("button", "p3d-btn", "LOAD MORE");
                    more.type = "button";
                    more.addEventListener("click", () =>
                        this.loadMoreList());
                    moreRow.appendChild(more);
                    if (Number.isInteger(this.matchesTotal)) {
                        moreRow.appendChild(
                            el("div",
                                "p3d-replays__line p3d-replays__dim",
                                `Showing ${this.matches.length} of ` +
                                `${this.matchesTotal}`));
                    }
                    this.bodyEl.appendChild(moreRow);
                }
            }

            // Entry forms are for finding a match; once one
            // is loaded the player chrome leads (CLOSE
            // returns), so the forms step aside.
            if (!this.replay) {
            // ---- pick a match ----
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section", "WATCH A MATCH"));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "Only a player who sat at the table can open its " +
                    "replay. Find a match id in your match history."));
            const form = el("div", "p3d-replays__row");
            this.matchInput = el("input", "p3d-replays__input");
            this.matchInput.type = "text";
            this.matchInput.placeholder = "Match id";
            this.matchInput.setAttribute?.("aria-label", "Match id");
            if (this.matchId) {
                this.matchInput.value = this.matchId;
            }
            this.matchInput.addEventListener("keydown", (event) => {
                if (event && event.key === "Enter") {
                    this.load(this.matchInput.value);
                }
            });
            const loadButton = el("button", "p3d-btn", "LOAD REPLAY");
            loadButton.type = "button";
            loadButton.addEventListener("click", () =>
                this.load(this.matchInput.value));
            form.append(this.matchInput, loadButton);
            this.bodyEl.appendChild(form);

            // ---- watch a shared replay (recipient entry) ----
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section",
                    "WATCH A SHARED REPLAY"));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "Paste a share link someone sent you. You " +
                    "do not need to have played in the match."));
            const shareForm = el("div", "p3d-replays__row");
            this.shareInput = el("input", "p3d-replays__input");
            this.shareInput.type = "text";
            this.shareInput.placeholder = "Share link";
            this.shareInput.setAttribute?.("aria-label",
                "Share link");
            this.shareInput.addEventListener("keydown", (event) => {
                if (event && event.key === "Enter") {
                    this.loadShared(this.shareInput.value);
                }
            });
            const watchShared = el("button", "p3d-btn",
                "WATCH SHARED");
            watchShared.type = "button";
            watchShared.addEventListener("click", () =>
                this.loadShared(this.shareInput.value));
            shareForm.append(this.shareInput, watchShared);
            this.bodyEl.appendChild(shareForm);
            }
        }

        if (this.state === "loading") {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "Loading the replay…"));
            return;
        }

        if (this.state === "error" || !this.replay) {
            if (this.state === "error" && !this.sharedMode) {
                this.bodyEl.appendChild(
                    el("div", "p3d-replays__line",
                        "That replay could not be loaded. Check the " +
                        "match id, or that you played in that match."));
            }
            return;
        }

        const replay = this.replay;
        const shots = Array.isArray(replay.shots) ? replay.shots : [];

        // ---- the replay, shot by shot ----
        this.bodyEl.appendChild(
            el("div", "p3d-replays__section", "THE MATCH"));
        const players = (replay.players || [])
            .map((p, i) =>
                maskUsername(p.username) || `Player ${i + 1}`);
        const oppName = typeof replay.opponent === "string" &&
                replay.opponent.trim()
            ? replay.opponent.trim() : null;
        const resultWord = replay.won === true ? "Won"
            : replay.won === false ? "Lost" : null;
        this.bodyEl.appendChild(
            el("div", "p3d-replays__line",
                players.length > 0
                    ? players.join(" vs ")
                    : this.sharedMode
                        ? "Shared match"
                        : [oppName ? `vs ${oppName}` : "Recorded match",
                            resultWord].filter(Boolean).join(" \u00b7 ")));
        this.bodyEl.appendChild(
            el("div", "p3d-replays__line p3d-replays__dim p3d-replays__line--dim",
                `${shots.length} shot${shots.length === 1 ? "" : "s"}` +
                ((replay.recordedAt || replay.playedAt)
                    ? ` · recorded ${new Date(replay.recordedAt || replay.playedAt).toLocaleString([], {
                        day: "numeric", month: "short",
                        hour: "2-digit", minute: "2-digit"
                    })}`
                    : "")));

        if (shots.length === 0) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "This match has no recorded shots."));
        } else {
            // Design player chrome: CLOSE / SHOT n OF m /
            // CALLED chip (only when the record carries a
            // called ball/pocket - never invented).
            const bar = el("div", "p3d-replays__playerbar");
            const closeBtn = el("button",
                "p3d-replays__close", "CLOSE");
            closeBtn.type = "button";
            closeBtn.addEventListener("click", () =>
                this._goBack());
            bar.append(closeBtn, el("span",
                "p3d-replays__shotcount",
                `SHOT ${this.currentShot + 1} OF ${shots.length}`));
            const cur = shots[this.currentShot] || {};
            const calledBall = Number.isInteger(cur.calledBall)
                ? cur.calledBall
                : Number.isInteger(cur.called?.ball)
                    ? cur.called.ball : null;
            const calledPocket = typeof cur.calledPocket === "string"
                ? cur.calledPocket
                : typeof cur.called?.pocket === "string"
                    ? cur.called.pocket : null;
            if (calledBall !== null || calledPocket) {
                bar.appendChild(el("span",
                    "p3d-replays__called",
                    "CALLED" +
                    (calledBall !== null ? ` ${calledBall}` : "") +
                    (calledPocket ? ` \u00b7 ${calledPocket}` : "")));
            }
            this.bodyEl.appendChild(bar);

            // Step421F1: board first. 3D stage when it
            // exists, the 2D clip table when a clip is
            // loaded, otherwise an honest fallback board.
            const board = el("div", "p3d-replays__board");
            if (this._showStage3d && this._stage3dEl) {
                board.appendChild(this._stage3dEl);
                if (this._player3d &&
                    typeof this._player3d.resize ===
                        "function") {
                    this._player3d.resize();
                }
            } else if (this.clip &&
                    Array.isArray(this.clip.frames) &&
                    this.clip.frames.length > 0) {
                const frame = this.clip.frames[Math.min(
                    this.clipFrame,
                    this.clip.frames.length - 1)];
                const table = el("div", "p3d-replays__table");
                const place = (node, x, z) => {
                    const pos = ballPositionPercent(x, z);
                    node.style.left = `${pos.left}%`;
                    node.style.top = `${pos.top}%`;
                    table.appendChild(node);
                };
                if (frame.cue && frame.cue.visible) {
                    place(el("div",
                        "p3d-replays__ball " +
                        "p3d-replays__ball--cue"),
                        frame.cue.x, frame.cue.z);
                }
                for (const ball of frame.balls || []) {
                    if (!ball.visible ||
                            !Number.isInteger(ball.number)) {
                        continue;
                    }
                    place(el("div", "p3d-replays__ball",
                        String(ball.number)), ball.x, ball.z);
                }
                board.appendChild(table);
            } else {
                board.appendChild(el("div",
                    "p3d-replays__board-fallback",
                    this._boardFallback
                        ? "No recorded table for this shot, " +
                            "so there is no board to " +
                            "re-render. The shot list below " +
                            "is the server's record."
                        : "Setting up the board\u2026"));
            }
            this.bodyEl.appendChild(board);
            if (this.play3d && this.play3d.clip &&
                    this._player3d) {
                this._draw3D();
            }

            // Transport: prev / play-pause / next /
            // scrubber (seek by shot) / time.
            const transport = el("div",
                "p3d-replays__transport2");
            const playing = Boolean(
                (this.play3d && this.play3d.playing) ||
                this._clipTimer !== null);
            const prev = el("button",
                "p3d-replays__tbtn");
            prev.innerHTML = transportIcon("prev");
            prev.type = "button";
            prev.setAttribute?.("aria-label", "Previous shot");
            prev.disabled = this.currentShot <= 0;
            prev.addEventListener("click", () =>
                this._seekBoard(this.currentShot - 1));
            const playPause = el("button",
                "p3d-replays__tbtn p3d-replays__tbtn--play");
            playPause.innerHTML = transportIcon(
                playing ? "pause" : "play");
            playPause.type = "button";
            playPause.setAttribute?.("aria-label",
                playing ? "Pause replay" : "Play replay");
            playPause.addEventListener("click", () => {
                if (this.play3d && this.play3d.playing) {
                    this.pause3D();
                } else if (this.play3d && this.play3d.clip) {
                    this.resume3D();
                } else if (this.clip) {
                    this.toggleClipPlay();
                } else {
                    this.playFullMatch3D();
                }
            });
            const next = el("button",
                "p3d-replays__tbtn");
            next.innerHTML = transportIcon("next");
            next.type = "button";
            next.setAttribute?.("aria-label", "Next shot");
            next.disabled =
                this.currentShot >= shots.length - 1;
            next.addEventListener("click", () =>
                this._seekBoard(this.currentShot + 1));
            const scrubber = el("input",
                "p3d-replays__scrubber");
            scrubber.type = "range";
            scrubber.min = "1";
            scrubber.max = String(shots.length);
            scrubber.step = "1";
            scrubber.value = String(this.currentShot + 1);
            scrubber.setAttribute?.("aria-label",
                `Shot ${this.currentShot + 1} of ` +
                `${shots.length}`);
            scrubber.addEventListener("change", () =>
                this._seekBoard(
                    Number(scrubber.value) - 1));
            const durMs = this.play3d && this.play3d.clip &&
                    Number.isFinite(this.play3d.clip.durationMs)
                ? this.play3d.clip.durationMs : null;
            const fmtT = (ms) => {
                const sec = Math.max(0,
                    Math.round(ms / 1000));
                return `${Math.floor(sec / 60)}:` +
                    String(sec % 60).padStart(2, "0");
            };
            const ttime = el("span", "p3d-replays__ttime",
                `Shot ${this.currentShot + 1} of ` +
                `${shots.length}` +
                (durMs
                    ? `\n${fmtT(this.play3d.tMs)} / ` +
                        `${fmtT(durMs)}`
                    : ""));
            transport.append(prev, playPause, next,
                scrubber, ttime);
            this.bodyEl.appendChild(transport);
            this.bodyEl.appendChild(el("div",
                "p3d-replays__rebuilt",
                "Rebuilt from the server\u2019s record of " +
                "every shot."));

            // Prototype timeline: one marker per shot,
            // tapping a marker seeks to that shot.
            const timeline = el("div",
                "p3d-replays__timeline");
            const track = el("div", "tl2");
            const fill = el("i", null);
            if (fill.style) {
                fill.style.width = shots.length > 1
                    ? Math.round((this.currentShot /
                        (shots.length - 1)) * 100) + "%"
                    : "100%";
            }
            track.appendChild(fill);
            for (let i = 0; i < shots.length; i += 1) {
                const marker = el("button",
                    "p3d-replays__marker" +
                    (i === this.currentShot ? " on" : ""));
                marker.type = "button";
                marker.setAttribute?.("aria-label",
                    `Shot ${i + 1}`);
                // Step435B: current marker was colour-only.
                if (i === this.currentShot) {
                    marker.setAttribute?.("aria-current",
                        "true");
                }
                if (marker.style) {
                    marker.style.left = shots.length > 1
                        ? (i / (shots.length - 1)) * 100 + "%"
                        : "50%";
                }
                const at = i;
                marker.addEventListener("click", () =>
                    this._seekBoard(at));
                track.appendChild(marker);
            }
            timeline.appendChild(track);
            this.bodyEl.appendChild(timeline);

            for (let i = 0; i < shots.length; i += 1) {
                const shot = shots[i];
                const node = el("div",
                    "p3d-replays__shot p3d-replays__shotline" +
                    (i === this.currentShot
                        ? " p3d-replays__shot--current" : ""),
                    shotLine(shot, (id) => this._nameOf(id)));
                this.bodyEl.appendChild(node);
            }
        }

        // ---- actions on the loaded replay ----
        const actions = el("div", "p3d-replays__row");
        const slowMoButton = el("button", "p3d-btn", "SLOW-MO LAST SHOT");
        slowMoButton.type = "button";
        slowMoButton.disabled = shots.length === 0;
        slowMoButton.addEventListener("click", () => this.slowMoLastShot());
        const shareButton = el("button", "p3d-btn", "SHARE REPLAY");
        shareButton.type = "button";
        shareButton.addEventListener("click", () => this.shareReplay());
        const clipButton = el("button", "p3d-btn", "PLAY SHOT CLIP");
        clipButton.type = "button";
        clipButton.disabled = shots.length === 0;
        clipButton.addEventListener("click", () => this.loadClip());
        actions.appendChild(clipButton);
        actions.appendChild(slowMoButton);
        // Full-match 3D is offered to recipients too: its
        // per-shot clip reads go through the share token in
        // recipient mode (_clipForShot3D), seated reads
        // otherwise - the same clip specs either way.
        // Step421F1: board opens paused; this stays the
        // full-match play/resume action under its name.
        const full3dButton = el("button", "p3d-btn",
            "PLAY FULL MATCH IN 3D");
        full3dButton.type = "button";
        full3dButton.disabled = shots.length === 0;
        full3dButton.addEventListener("click", () =>
            this.playFullMatch3D());
        actions.appendChild(full3dButton);
        if (!this.sharedMode) {
            // Best-shot, share-mint and coach are seated-only
            // reads; a recipient tapping them could only ever
            // collect NOT_A_PLAYER, so they are not offered.
            const bestClipButton = el("button", "p3d-btn",
                "BEST SHOT CLIP");
            bestClipButton.type = "button";
            bestClipButton.disabled = shots.length === 0;
            bestClipButton.addEventListener("click", () =>
                this.loadBestClip());
            actions.appendChild(bestClipButton);
            const coachButton = el("button", "p3d-btn",
                "SHOT COACH");
            coachButton.type = "button";
            coachButton.addEventListener("click", () =>
                this.loadCoach());
            actions.append(shareButton, coachButton);
        }
        this.bodyEl.appendChild(actions);

        // ---- 3D re-render controls (board is above) ----
        if (this._showStage3d && this._stage3dEl) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section", "3D REPLAY"));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "Re-rendered from the recorded tables before " +
                    "and after each shot — ball paths between " +
                    "recorded positions are interpolated, not " +
                    "re-simulated."));
            this._caption3dEl = el("div", "p3d-replays__line",
                replay3DCaption(this.play3d, shots.length) ||
                (this._finished3d
                    ? "3D replay finished — final table."
                    : "Setting up the 3D table…"));
            this.bodyEl.appendChild(this._caption3dEl);
            const row3d = el("div", "p3d-replays__row");
            const toggle3d = el("button", "p3d-btn",
                this.play3d && this.play3d.playing
                    ? "PAUSE 3D" : "RESUME 3D");
            toggle3d.type = "button";
            toggle3d.disabled = !this.play3d;
            toggle3d.addEventListener("click", () => {
                if (this.play3d && this.play3d.playing) {
                    this.pause3D();
                } else {
                    this.resume3D();
                }
            });
            row3d.appendChild(toggle3d);
            if (this.play3d && this.play3d.mode === "match") {
                const next3d = el("button", "p3d-btn",
                    "NEXT SHOT 3D");
                next3d.type = "button";
                next3d.addEventListener("click", () =>
                    this.nextShot3D());
                row3d.appendChild(next3d);
            }
            const speed3d = el("button", "p3d-btn",
                `SPEED ${this.play3d ? this.play3d.speed : 1}×`);
            speed3d.type = "button";
            speed3d.disabled = !this.play3d;
            speed3d.addEventListener("click", () =>
                this.cycleSpeed3D());
            row3d.appendChild(speed3d);
            const speedSeg = el("div", "sg");
            for (const speed of [0.25, 0.5, 1, 2]) {
                const button = el("button",
                    "p3d-replays__speed" +
                    (this.play3d && this.play3d.speed === speed
                        ? " on" : ""),
                    `${speed}x`);
                button.type = "button";
                button.disabled = !this.play3d;
                button.addEventListener("click", () =>
                    this.setSpeed3D(speed));
                speedSeg.appendChild(button);
            }
            row3d.appendChild(speedSeg);
            const stop3d = el("button", "p3d-btn", "STOP 3D");
            stop3d.type = "button";
            stop3d.addEventListener("click", () => this.stop3D());
            row3d.appendChild(stop3d);
            this.bodyEl.appendChild(row3d);
        } else {
            this._caption3dEl = null;
        }

        // ---- slow-mo ----
        if (this.slowMo) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section", "SLOW-MO · LAST SHOT"));
            const slowFrame = this.clipMode === "slowmo" &&
                    this.clip && Array.isArray(this.clip.frames)
                ? this.clip.frames[Math.min(
                    this.clipFrame, this.clip.frames.length - 1)]
                : null;
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line",
                    `${this.slowMo.slowMoFactor ?? 0.25}× speed · ` +
                    `phases: ${(this.slowMo.phases || [])
                        .map((phase) => slowFrame &&
                                slowFrame.phase === phase
                            ? `[${phase}]` : phase)
                        .join(" → ")}` +
                    (slowFrame
                        ? ` · now: ${slowFrame.phase}` : "")));
            if (this.slowMo.shot) {
                this.bodyEl.appendChild(
                    el("div", "p3d-replays__shot",
                        shotLine(this.slowMo.shot, (id) => this._nameOf(id))));
            }
        }

        // ---- rendered shot clip ----
        if (this.clip && Array.isArray(this.clip.frames) &&
            this.clip.frames.length > 0) {
            const frame = this.clip.frames[
                Math.min(this.clipFrame, this.clip.frames.length - 1)];
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section",
                    this.clipMode === "slowmo"
                        ? `SLOW-MO CLIP · ${this.clipSpeed}×`
                        : (this.clip.isBest
                            ? "BEST SHOT CLIP" +
                                (Number.isFinite(this.clip.score)
                                    ? ` · ${this.clip.score}/100`
                                    : "")
                            : "SHOT CLIP")));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line",
                    clipFrameText(this.clip, this.clipFrame)));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    this.clip.fidelity === "recorded-next-table"
                        ? "Rendered from the recorded table before " +
                          "and after the shot."
                        : "Rendered from the recorded shot; ball " +
                          "paths between recorded positions are " +
                          "interpolated, not re-simulated."));
            const clipRow = el("div", "p3d-replays__row");
            const play3d = el("button", "p3d-btn", "PLAY IN 3D");
            play3d.type = "button";
            play3d.addEventListener("click", () =>
                this.playClip3D());
            clipRow.appendChild(play3d);
            const play = el("button", "p3d-btn",
                this.clipMode === "slowmo"
                    ? (this._clipTimer !== null
                        ? "PAUSE SLOW-MO" : "PLAY SLOW-MO")
                    : (this._clipTimer !== null
                        ? "PAUSE CLIP" : "PLAY CLIP"));
            play.type = "button";
            play.addEventListener("click", () => this.toggleClipPlay());
            const prevFrame = el("button", "p3d-btn", "◀ FRAME");
            prevFrame.type = "button";
            prevFrame.disabled = this.clipFrame <= 0;
            prevFrame.addEventListener("click",
                () => this.stepClipFrame(-1));
            const nextFrame = el("button", "p3d-btn", "FRAME ▶");
            nextFrame.type = "button";
            nextFrame.disabled =
                this.clipFrame >= this.clip.frames.length - 1;
            nextFrame.addEventListener("click",
                () => this.stepClipFrame(1));
            clipRow.append(play, prevFrame, nextFrame);
            this.bodyEl.appendChild(clipRow);
        }

        // ---- share link ----
        if (this.share && this.share.token) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section", "SHARE LINK"));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "Anyone with this link can watch the replay. " +
                    "It shows shots only — never a stake or a payout."));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line",
                    this.shareLink(this.share.token)));
            if (this.share.expiresAt) {
                this.bodyEl.appendChild(
                    el("div", "p3d-replays__line p3d-replays__dim",
                        `Link expires ${new Date(
                            this.share.expiresAt).toLocaleDateString([], {
                            day: "numeric", month: "short",
                            year: "numeric"
                        })}.`));
            }
            const stopButton = el(
                "button", "p3d-btn", "STOP SHARING");
            stopButton.type = "button";
            stopButton.addEventListener(
                "click", () => this.stopSharing());
            const stopRow = el("div", "p3d-replays__row");
            stopRow.appendChild(stopButton);
            this.bodyEl.appendChild(stopRow);
        }

        // ---- shot coach ----
        if (this.coach) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section", "SHOT COACH"));
            const lines = Array.isArray(this.coach.shots)
                ? this.coach.shots
                : [];
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    `${this.coach.missed ?? lines.length} missed shot` +
                    `${(this.coach.missed ?? 0) === 1 ? "" : "s"}` +
                    (this.coach.skippedNoTable
                        ? ` · ${this.coach.skippedNoTable} without a recorded table`
                        : "")));
            if (lines.length === 0) {
                this.bodyEl.appendChild(
                    el("div", "p3d-replays__line",
                        "No missed shots with a line in this match — " +
                        "either you potted everything, or the shots " +
                        "have no recorded table."));
            } else {
                for (const line of lines) {
                    const card = el("div", "p3d-replays__coach");
                    card.appendChild(el("div", "",
                        coachLineText(line)));
                    const diagram =
                        buildCoachDiagram(this.doc, line);
                    if (diagram) {
                        card.appendChild(diagram);
                    }
                    this.bodyEl.appendChild(card);
                }
            }
        }
    }

}
