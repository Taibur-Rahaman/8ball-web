import { formatUsdt } from "../../shared/money.js";

import TournamentBracket, { roundLabel }
    from "./TournamentBracket.js";

// The SAME status map the tournament list uses. Shared rather
// than re-stated so the two screens cannot disagree about what a
// server status means - and so a new status added to one is not
// silently missing from the other. Step 267 (backlog A11
// phase 8): the map moved to tournamentStatus.js so this
// eager screen no longer imports the (now lazy) list page.
import { describeStatus } from "./tournamentStatus.js";
import { uiTicker } from "./uiTicker.js";
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";

// The SAME next-opponent derivation the session uses. Imported
// rather than re-implemented: two copies of a rule about who a
// player faces next would drift, and the screen must be able to
// answer the question without waiting for a session push.
import { deriveNextNode } from "../../tournament/TournamentSession.js";

// roundLabel used to be defined here and is still imported from
// this module by name. Re-exported rather than moved silently, so
// the split is invisible to callers.
export { roundLabel };

// ============================================================
// TOURNAMENT DETAIL / BRACKET VIEW
// ============================================================
//
// One tournament: its figures, its bracket, and where the player
// stands in it.
//
// ---- THE BRACKET IS THE SERVER'S ----
// `bracket` is the exact JSON persisted in tournaments.bracket -
// the same object every match was played against and the same
// one finalisation derived its standings from. This file walks
// it and draws it. It does not build one, seed one, decide who
// advances, or work out who is eliminated.
//
// That distinction is the whole point. A client that computed
// advancement would show a bracket that could disagree with the
// one the money was paid against, and there would be no way to
// tell which was right. So the only bracket that exists here is
// the one that arrived.
//
// ---- STANDINGS AND PAYOUTS ARE NEVER COMPUTED HERE ----
// The champion comes from `bracket.championId`, set by the
// server. Payouts come from the tournament:finished payload,
// which carries what finalize() actually paid. There is no
// prize split in this file - no percentages, no shares, no
// remainder handling. If the server has not said what somebody
// won, this screen does not guess.
//
// ---- THE PLAYER'S OWN POSITION ----
// `you` is derived server-side by GET /api/tournaments/:id and
// re-checked by /my-match through canPlayMatch. This file
// renders it. It never infers "it must be my turn" from the
// shape of the bracket, because that inference is exactly the
// thing the server has to own.

const STYLE_ID = "pool3d-tournament-detail-style";

/**
 * Does this look like one of the server's stable error codes?
 *
 * See the twin in TournamentLobbyView for the full reasoning. In
 * short: SCREAMING_SNAKE only, so a code still reaches support
 * while SQL, a stack frame, a path or a uuid cannot render.
 *
 * @param {*} value
 * @returns {boolean}
 */
export function isCodeShaped(value) {
    return typeof value === "string" &&
        /^[A-Z][A-Z0-9_]{0,39}$/.test(value);
}

const CSS = `
/* Step 293 (2026-12-22): dead tdet head removed; provably selector-only in production, no dynamic construction. */
.p3d-tdet { --p3d-gold: #e9c877; }
.p3d-tdet .p3d-over__card {
    width: min(1100px, 96vw);
    max-width: 96vw;
    max-height: 92vh;
    overflow-y: auto;
    overflow-x: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 26px);
}
.p3d-tdet__title {
    font: 800 clamp(15px, 1.9vw, 22px)/1.25 system-ui, sans-serif;
    letter-spacing: 0.05em;
    color: var(--p3d-gold);
    overflow-wrap: anywhere;
    min-width: 0;
}
.p3d-tdet__badge {
    display: inline-block;
    margin-top: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    font: 800 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.1em;
    background: rgba(255, 255, 255, 0.09);
    color: rgba(255, 255, 255, 0.75);
}
.p3d-tdet__stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    gap: clamp(8px, 1.2vw, 14px);
    margin: clamp(12px, 1.6vw, 18px) 0;
}
.p3d-tdet__stat {
    padding: 10px 12px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    min-width: 0;
}
.p3d-tdet__label {
    display: block;
    font: 700 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.12em;
    color: rgba(255, 255, 255, 0.42);
}
.p3d-tdet__value {
    display: block;
    font: 800 clamp(12px, 1.15vw, 15px)/1.4 system-ui, sans-serif;
    color: #fff;
    overflow-wrap: anywhere;
}
.p3d-tdet__value--gold { color: var(--p3d-gold); }
.p3d-tdet__you {
    padding: clamp(10px, 1.3vw, 14px);
    border-radius: 10px;
    border: 1px solid rgba(233, 200, 119, 0.4);
    background: rgba(233, 200, 119, 0.08);
    font: 700 clamp(11px,1vw,12px)/1.6 system-ui, sans-serif;
    color: var(--p3d-gold);
    margin-bottom: clamp(12px, 1.6vw, 18px);
}
.p3d-tdet__you--out {
    border-color: rgba(255, 255, 255, 0.16);
    background: rgba(255, 255, 255, 0.04);
    color: rgba(255, 255, 255, 0.6);
}
.p3d-tdet__you .p3d-btn { margin-top: 10px; min-height: 44px; }
.p3d-tdet__champion {
    padding: clamp(12px, 1.6vw, 18px);
    border-radius: 12px;
    border: 1px solid rgba(233, 200, 119, 0.5);
    background: rgba(233, 200, 119, 0.12);
    margin-bottom: clamp(12px, 1.6vw, 18px);
}
.p3d-tdet__champion-name {
    font: 800 clamp(13px, 1.4vw, 17px)/1.4 system-ui, sans-serif;
    color: var(--p3d-gold);
    overflow-wrap: anywhere;
}
.p3d-tdet__payout {
    font: 600 clamp(11px,0.95vw,12px)/1.7 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.78);
}
/* The board's own rules - .p3d-tdet__rounds and everything
   inside it - now live in TournamentBracket.js, which is shared
   with the in-match overlay. The class names did not change, so
   the two stylesheets compose into exactly the screen that
   existed before the split. */
.p3d-tdet__status,
.p3d-tdet__empty {
    padding: clamp(18px, 3vw, 34px) 8px;
    text-align: center;
    font: 600 clamp(11px,1vw,12px)/1.6 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.55);
}
.p3d-tdet__error { color: #ff9c9c; }

/* ---- pre-match lobby ---- */
.p3d-tdet__prematch {
    margin-top: 12px;
    padding: 12px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.1);
    overflow-wrap: anywhere;
}
.p3d-tdet__prematch-title {
    font: 800 clamp(11px, 1.1vw, 14px)/1.3 system-ui, sans-serif;
    letter-spacing: 0.1em;
    color: var(--p3d-gold);
}
.p3d-tdet__prematch-round {
    margin-top: 4px;
    font: 700 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.14em;
    color: rgba(255, 255, 255, 0.5);
}
.p3d-tdet__prematch-line {
    margin-top: 4px;
    font: 600 clamp(11px, 1vw, 13px)/1.5 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.85);
    overflow-wrap: anywhere;
}
.p3d-tdet__prematch-wait {
    margin-top: 6px;
    font: 600 clamp(11px,0.95vw,12px)/1.5 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.6);
}

/* The one control that enters a real-money match. Given its own
   colour and its own line so it cannot be mistaken for the
   secondary actions around it. */
.p3d-tdet__play {
    display: block;
    width: 100%;
    margin-top: 12px;
    min-height: 44px;
    background: rgba(126, 224, 160, 0.18);
    border-color: rgba(126, 224, 160, 0.55);
    color: #d6ffe6;
}
.p3d-tdet__play:hover { background: rgba(126, 224, 160, 0.3); }

@media (max-width: 720px) {
    .p3d-tdet .p3d-over__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 14px 12px calc(14px + env(safe-area-inset-bottom));
    }
    /* CP170: 100vh above is the iOS layout viewport and hides
     * the card's lower edge under the toolbar. Fallback first,
     * @supports second, per style.css:19-39. */
    @supports (max-height: 100dvh) {
        .p3d-tdet .p3d-over__card { max-height: 100dvh; }
    }

    /* Full-width, stacked, 44px. The PLAY control enters a paid
       match, so it must be hard to mis-tap on a phone. */
    .p3d-tdet__you .p3d-btn {
        display: block;
        width: 100%;
        min-height: 44px;
        margin-top: 8px;
    }
    .p3d-tdet__prematch { padding: 12px 10px; }
}

/* ---- the knockout waiting room ---- */
.p3d-tdet__room {
    margin-top: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
}
.p3d-tdet__seats {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}
.p3d-tdet__seat {
    width: 18px;
    height: 18px;
    border-radius: 999px;
    border: 2px solid rgba(255, 255, 255, 0.22);
    background: transparent;
}
.p3d-tdet__seat--in {
    border-color: #c6ff5a;
    background: #c6ff5a;
    box-shadow: 0 0 10px rgba(198, 255, 90, 0.35);
}
.p3d-tdet__seats-label {
    font: 700 13px/1.35 system-ui, sans-serif;
    color: #fff;
}
.p3d-tdet__who {
    font: 500 12px/1.4 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.62);
    overflow-wrap: anywhere;
}
.p3d-tdet__clock {
    font: 500 12px/1.45 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.78);
}
.p3d-tdet__clock b {
    font-variant-numeric: tabular-nums;
    color: var(--p3d-gold);
}
.p3d-tdet__leave { align-self: flex-start; min-height: 44px; }
.p3d-tdet__leave--armed {
    border-color: #ff8a6b;
    color: #ff8a6b;
}
.p3d-tdet__leave-error {
    font: 600 12px/1.4 system-ui, sans-serif;
    color: #ff9c86;
}

/* Wave 26 B15: prototype tournament page (detail half). */
.px.p3d-tdet { display:flex; flex-direction:column; }
.px:not(.P) .pst { display:none; }
.px.p3d-tdet .p3d-over__card { width:100%; max-width:none; height:100%; max-height:none; padding:0; border:0; border-radius:0; background:transparent; box-shadow:none; display:flex; flex-direction:column; overflow:hidden; }
.px .p3d-tdet__title { font:800 2.4em/1 var(--fc); text-transform:uppercase; color:var(--tx); }
.px .p3d-tdet__badge { border-radius:2px; font:700 max(11px,1.05em)/1 var(--fb); letter-spacing:.06em; text-transform:uppercase; }
.px .p3d-tdet__stats { display:flex; gap:1.4em; flex-wrap:wrap; }
.px .p3d-tdet__label { font:700 max(11px,1.15em)/1 var(--fc); letter-spacing:.08em; text-transform:uppercase; color:var(--mu); }
.px .p3d-tdet__value { font:800 1.8em/1 var(--fc); color:var(--tx); }
.px .p3d-tdet__value--gold { color:var(--go); }
.px .p3d-tdet__you { border:0; border-radius:0; background:transparent; padding:0; font:600 1.3em/1.35 var(--fb); }
.px .p3d-tdet__champion { border:0; border-radius:0; }
.px .p3d-tdet__champion-name { font:800 2.2em/1 var(--fc); text-transform:uppercase; color:var(--go); }
.px .p3d-tdet__status, .px .p3d-tdet__empty { font:600 max(11px,1.2em)/1.4 var(--fb); color:var(--mu); padding:0; text-align:left; }
.px .p3d-tdet__error { color:var(--rd); }
.px .p3d-tdet__prematch { border:0; border-radius:0; background:transparent; padding:0; }
.px .p3d-tdet__prematch-title { font:700 max(11px,1.15em)/1 var(--fc); letter-spacing:.08em; text-transform:uppercase; color:var(--li); }
.px .p3d-tdet__prematch-round { font:800 1.8em/1 var(--fc); text-transform:uppercase; }
.px .p3d-tdet__prematch-line { font:700 1.4em/1.15 var(--fb); }
.px .p3d-tdet__prematch-wait { font:600 max(11px,1.15em)/1.35 var(--fb); color:var(--mu); }
.px .p3d-btn { min-height:max(41px,3.2em); padding:0 1em; font:800 1.35em/1 var(--fc); letter-spacing:.05em; text-transform:uppercase; border-radius:0; clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em); }

/* Step 328 Batch C: bracket screen density - compact hero/next
   match so semi+final sit above the fold, rounded green-black,
   lime #c6ff5a, capped width on desktop. Figures untouched. */
.px.p3d-tdet .pbd { gap:10px; padding:12px 14px 30px; }
.px.p3d-tdet .pbd > .cut.gd { display:grid; gap:8px 10px;
    grid-template-columns:auto minmax(0,1fr);
    grid-template-areas:"i w" "s s"; align-items:center;
    padding:11px 13px; border-radius:16px; clip-path:none;
    background:#161f16; border:1px solid rgba(247,210,80,.35); }
.px.p3d-tdet .pbd > .cut.gd::before { display:none; }
.px.p3d-tdet .pbd > .cut.gd > .h.go { grid-area:i; font-size:22px; }
.px.p3d-tdet .pbd > .cut.gd > .c.f1 { grid-area:w; gap:2px;
    min-width:0; }
.px.p3d-tdet .p3d-tdet__title { font-size:21px; }
.px.p3d-tdet .p3d-tdet__badge { border-radius:999px; font-size:11px;
    padding:3px 8px; margin:0; color:#c6ff5a;
    border:1px solid rgba(198,255,90,.45); }
.px.p3d-tdet .pbd > .cut.gd .t { font-size:12.5px; line-height:1.35; }
.px.p3d-tdet .p3d-tdet__stats { grid-area:s; display:grid;
    grid-template-columns:repeat(4, minmax(0,1fr)); gap:8px; }
.px.p3d-tdet .p3d-tdet__stat { padding:0; background:none;
    border:0; gap:2px; }
.px.p3d-tdet .p3d-tdet__label { font-size:11px; }
.px.p3d-tdet .p3d-tdet__value { font-size:16px; white-space:nowrap; }
.px.p3d-tdet .p3d-tdet__you { padding:11px 13px; border-radius:14px;
    background:#161f16; border:1px solid rgba(198,255,90,.45);
    font-size:13.5px; line-height:1.4; gap:5px; }
.px.p3d-tdet .p3d-tdet__you--out { background:#161f16;
    border-color:rgba(237,239,232,.14); }
.px.p3d-tdet .p3d-tdet__prematch-title { font-size:11px; }
.px.p3d-tdet .p3d-tdet__prematch-round { font-size:18px; }
.px.p3d-tdet .p3d-tdet__prematch-line { font-size:14px; }
.px.p3d-tdet .p3d-tdet__prematch-wait { font-size:12.5px;
    line-height:1.35; }
.px.p3d-tdet .p3d-tdet__you .b { min-height:46px; padding:0 16px;
    font-size:14px; border-radius:11px; clip-path:none;
    background:#c6ff5a; color:#0b0f05; margin-top:4px; }
.px.p3d-tdet .p3d-tdet__you .b::before { display:none; }
.px.p3d-tdet .p3d-tdet__champion { padding:11px 13px;
    border-radius:14px; clip-path:none; background:#161f16;
    border:1px solid rgba(247,210,80,.45); gap:3px; }
.px.p3d-tdet .p3d-tdet__champion::before { display:none; }
.px.p3d-tdet .p3d-tdet__champion-name { font-size:19px; }
.px.p3d-tdet .sec .h { font-size:14px; letter-spacing:.09em; }
.px.p3d-tdet .pbd > .cut.pad.c { padding:8px 13px;
    border-radius:14px; clip-path:none; background:#161f16;
    border:1px solid rgba(237,239,232,.1); gap:0; }
.px.p3d-tdet .pbd > .cut.pad.c::before { display:none; }
.px.p3d-tdet .kv { padding:7px 0; }
.px.p3d-tdet .kv .t { font-size:13px; }
.px.p3d-tdet .kv .am { font-size:15px; }
.px.p3d-tdet .p3d-tdet__status { font-size:13px; }
.px.p3d-tdet .p3d-tdet__room { gap:8px; margin-top:6px; }
/* Grouped bracket list (the visible board): compact rows. */
.px.p3d-tdet .p3d-tdet__list { gap:12px; }
.px.p3d-tdet .p3d-tdet__list-round { gap:6px; }
.px.p3d-tdet .p3d-tdet__list .sec .h { font-size:13px; }
.px.p3d-tdet .p3d-tdet__list .lst { gap:5px; }
.px.p3d-tdet .p3d-tdet__list-row { min-height:42px;
    padding:7px 12px; border-radius:12px; background:#161f16;
    border:1px solid rgba(237,239,232,.09); gap:10px; }
.px.p3d-tdet .p3d-tdet__list-row.me { background:#161f16;
    border-color:rgba(198,255,90,.55); box-shadow:none; }
.px.p3d-tdet .p3d-tdet__list-row .nm { font-size:14px; }
.px.p3d-tdet .p3d-tdet__list-row .tg { height:22px; padding:0 8px;
    border-radius:999px; font-size:11px; }
/* Next-match block: lines share rows instead of stacking tall. */
.px.p3d-tdet .p3d-tdet__prematch { display:flex; flex-wrap:wrap;
    align-items:baseline; gap:2px 10px; }
@media (max-width:620px) {
    .px.p3d-tdet .pbd > .cut.gd .t { display:-webkit-box;
        -webkit-line-clamp:1; -webkit-box-orient:vertical;
        overflow:hidden; }
}
@media (min-width:700px) {
    .px.p3d-tdet .pbd { width:100%; max-width:980px;
        margin-inline:auto; padding:14px 18px 30px; }
    .px.p3d-tdet .pbd > .cut.gd {
        grid-template-columns:auto minmax(0,1fr) auto;
        grid-template-areas:"i w s"; }
    .px.p3d-tdet .p3d-tdet__stats { gap:20px; }
    /* Phone-landscape design: hero/next-match left, bracket right. */
    .px.p3d-tdet .pbd { display:grid; align-items:start;
        grid-template-columns:5fr 7fr;
        grid-template-areas:"hero bsec" "you list"
            "psec list" "prize list"; }
    .px.p3d-tdet .pbd > .cut.gd { grid-area:hero; }
    .px.p3d-tdet .p3d-tdet__you { grid-area:you; }
    .px.p3d-tdet .b328-bracket-sec { grid-area:bsec; }
    .px.p3d-tdet .p3d-tdet__list { grid-area:list;
        display:grid; grid-template-columns:1fr 1fr;
        grid-template-areas:"q s" "q f";
        align-items:start; }
    .px.p3d-tdet .p3d-tdet__list-round:nth-child(1) {
        grid-area:q; }
    .px.p3d-tdet .p3d-tdet__list-round:nth-child(2) {
        grid-area:s; }
    .px.p3d-tdet .p3d-tdet__list-round:nth-child(3) {
        grid-area:f; }
    .px.p3d-tdet .b328-prize-sec { grid-area:psec; }
    .px.p3d-tdet .pbd > .cut.pad.c { grid-area:prize; }
    .px.p3d-tdet .p3d-tdet__status,
    .px.p3d-tdet .p3d-tdet__champion { grid-column:1 / -1; }
    .px.p3d-tdet .pbd > .cut.gd {
        grid-template-columns:auto minmax(0,1fr);
        grid-template-areas:"i w" "s s"; }
    .px.p3d-tdet .p3d-tdet__stats { gap:12px; }
}
@media (min-width:700px) and (max-height:560px) {
    .px.p3d-tdet .pbd { gap:7px; padding-top:8px; }
    .px.p3d-tdet .pbd > .cut.gd { padding:8px 11px; }
    .px.p3d-tdet .p3d-tdet__you { padding:8px 11px; }
    .px.p3d-tdet .p3d-tdet__list { gap:8px; }
    .px.p3d-tdet .p3d-tdet__list-round { gap:4px; }
    .px.p3d-tdet .p3d-tdet__list .lst { gap:4px; }
    .px.p3d-tdet .p3d-tdet__list-row { min-height:38px;
        padding:5px 10px; }
}

/* Step 340 Bracket (FinalBracketP/L): task page, no tab bar
   in design (chrome escalation); ready card r16 with PLAY
   right, round labels quiet/lime, grouped match rows 47px
   with DONE/READY/PLAYING/WAITING pills, footer note clear
   of fold; L two columns (hero+quarters | semis+final). */
.px.p3d-tdet .p3d-tdet__you{border-radius:16px}
.px.p3d-tdet .p3d-tdet__you .b{min-height:44px;
  border-radius:14px}
.px.p3d-tdet .p3d-tdet__list-row{min-height:47px;
  border-radius:0;border:0;
  border-bottom:1px solid rgba(237,239,232,.07);
  background:transparent;padding:8px 13px}
.px.p3d-tdet .p3d-tdet__list .lst{border-radius:16px;
  background:#161f16;border:1px solid rgba(237,239,232,.1);
  overflow:hidden;gap:0}
.px.p3d-tdet .p3d-tdet__list-row:last-child{border-bottom:0}
.px.p3d-tdet .p3d-tdet__list-row .tg{height:22px;
  border-radius:8px}
.px.p3d-tdet .pbd{padding-bottom:
  calc(24px + env(safe-area-inset-bottom,0px))}
.px.p3d-tdet .p3d-tdet__you,.px.p3d-tdet .p3d-tdet__list-row{
  animation:s340rise .35s ease both}
.px.p3d-tdet button:active{transform:scale(.97)}
@keyframes s340rise{from{opacity:0;transform:translateY(6px)}
  to{opacity:1;transform:none}}
@media (min-width:700px) and (max-height:560px){
  .px.p3d-tdet .p3d-tdet__list-row{min-height:42px}
  .px.p3d-tdet .pbd{padding-bottom:12px}
}
@media (prefers-reduced-motion:reduce){
  .px.p3d-tdet *{animation:none!important;
    transition:none!important}}

/* Step353 batch3 (FinalBracketP/L): subtitle line, semi-
   ready card with PLAY right, footer prize note, labels
   10-11px. */
.px.p3d-tdet .p3d-tdet__subtitle{font-size:13px;color:#a9b2a2}
.px.p3d-tdet .p3d-tdet__prematch{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.px.p3d-tdet .p3d-tdet__play{margin-left:auto;min-width:58px;min-height:44px}
.px.p3d-tdet .p3d-tdet__label{font-size:11px;letter-spacing:.08em}
.px.p3d-tdet .sec .h{font-size:11px;letter-spacing:.1em}

/* Step355A playflow round2 (FinalBracketP/L): reserve
   live CurrencyHud slot, back/title y85, subtitle line
   only (hero card/title/badge duplicate removed from
   paint), ready card compact with PLAY right, round
   rows 47px pitch, prize footer compact. Server prize
   pool kept - no invented winner-gets. */
.px.p3d-tdet .pt{padding:85px 16px 0;align-items:flex-start;gap:12px}
.px.p3d-tdet .pt .h{font-size:28px;line-height:1.21}
.px.p3d-tdet .pt .wm{display:none}
.px.p3d-tdet .pbd{padding:10px 16px 24px;gap:10px}
.px.p3d-tdet .pbd>.cut.gd{background:none;border:0;padding:0;
 display:block}
.px.p3d-tdet .pbd>.cut.gd>.h.go{display:none}
.px.p3d-tdet .p3d-tdet__title{display:none}
.px.p3d-tdet .p3d-tdet__badge{display:none}
.px.p3d-tdet .p3d-tdet__stats{display:none}
/* Step431A: subtitle winner amount ellipsised at 420px. */
.px.p3d-tdet .p3d-tdet__subtitle{display:block;font-size:13px;
 line-height:1.4;white-space:normal;overflow:visible;
 text-overflow:clip;min-width:0;overflow-wrap:anywhere}
.px.p3d-tdet .cut.gd.pad.r.wr>.c.f1{min-width:0}
.px.p3d-tdet .pbd>.cut.gd .p3d-tdet__subtitle{display:block!important;
 -webkit-line-clamp:unset!important;overflow:visible!important}
.px.p3d-tdet .b328-bracket-sec{display:none}
.px.p3d-tdet .p3d-tdet__you{padding:12px 14px;gap:4px}
/* Step435D: paid JOIN muted SOON while deposits off
   (lobby/dialog pattern), never bright enabled. */
.px.p3d-tdet .p3d-tdet__join--soon{background:linear-gradient(180deg,#8fae6b,#6f8f4e)!important;box-shadow:none!important;filter:saturate(.55);cursor:not-allowed;align-self:center;min-height:48px}
.px.p3d-tdet .p3d-tdet__join-note{font:600 12.5px/1.35 var(--fb);color:var(--mu)}
.px.p3d-tdet .p3d-tdet__list{gap:14px}
.px.p3d-tdet .p3d-tdet__list-round{gap:6px}
.px.p3d-tdet .p3d-tdet__list-row{min-height:47px;padding:8px 13px}
.px.p3d-tdet .b328-prize-sec .h{font-size:11px}
/* Step355A round2b: ready card PLAY right (FinalBracketP). */
.px.p3d-tdet .p3d-tdet__payout{display:none}
.px.p3d-tdet .p3d-tdet__prematch-title{display:none}
.px.p3d-tdet .p3d-tdet__you{display:grid!important;
 grid-template-columns:minmax(0,1fr) auto;align-items:center;
 column-gap:12px}
.px.p3d-tdet .p3d-tdet__you .b{grid-column:2;grid-row:1/4;
 min-width:58px;margin:0}

@media (orientation:landscape) and (max-height:560px){
 .px.p3d-tdet .pt{padding:54px 14px 0}
 .px.p3d-tdet .pt .h{font-size:24px;line-height:1}
 .px.p3d-tdet .bk{width:38px;height:38px;min-height:38px}
 .px.p3d-tdet .pbd{padding:8px 14px 12px;max-width:none}
 .px.p3d-tdet .p3d-tdet__list-row{min-height:42px}
}
@media (min-width:1100px){
 .px.p3d-tdet .pbd{max-width:none;padding-inline:clamp(16px,3vw,48px)}
 .px.p3d-tdet .pt{padding-inline:clamp(16px,3vw,48px)}
}

/* Step357 pixel round3 (FinalBracketP/L): ready card =
   opponent disc + "Your <round> is ready" + You v opp,
   PLAY right; status text sr-only in that state. Final
   rows name the feeding semis; lose-a-round footer. */
.px.p3d-tdet .p3d-tdet__you-status--sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.px.p3d-tdet .p3d-tdet__prematch--ready{display:flex;align-items:center;gap:12px;flex-wrap:nowrap;width:100%}
.px.p3d-tdet .p3d-tdet__ready-disc{width:46px;height:46px;flex:none;border-radius:50%;display:grid;place-items:center;background:#9fd8f2;color:#0b0f05;font:800 20px var(--fc);border:2px solid rgba(255,255,255,.65)}
.px.p3d-tdet .p3d-tdet__ready-words{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.px.p3d-tdet .p3d-tdet__ready-title{font:700 16px/1.2 var(--fb);color:var(--tx);text-transform:none}
.px.p3d-tdet .p3d-tdet__ready-line{font:600 13px/1.3 var(--fb);color:var(--mu);text-transform:none}
.px.p3d-tdet .p3d-tdet__prematch--ready .p3d-tdet__play{width:auto;margin:0 0 0 auto;min-width:72px;min-height:48px;border-radius:12px}
.px.p3d-tdet .p3d-tdet__you:has(.p3d-tdet__prematch--ready){display:block!important}
.px.p3d-tdet .p3d-tdet__prematch--ready .p3d-tdet__play{grid-column:auto;grid-row:auto;flex:none}
.px.p3d-tdet .p3d-tdet__foot{font:600 13px/1.45 var(--fb);color:var(--mu);padding:2px 2px 0}
.px.p3d-tdet .p3d-tdet__list-row .tg{border-radius:999px}
.px.p3d-tdet .p3d-tdet__list-row .nm{white-space:normal;font-size:13.5px}


/* Step358 pixel round4 (FinalBracketP/L): prize block one
   compact row (figures already in subtitle; server pool
   kept), footer in P fold; L design two columns
   (ready+quarters | semis+final+footer) instead of three
   cramped columns, ready title one line. */
.px.p3d-tdet .b328-prize-sec{display:none}
/* Step430A: 2x2 grid — one row clipped/overlapped Seats at 420px. */
.px.p3d-tdet .pbd>.cut.pad.c{display:grid;grid-template-columns:1fr 1fr;gap:2px 18px;padding:8px 13px}
.px.p3d-tdet .pbd>.cut.pad.c .kv{min-width:0;padding:2px 0;border:0;gap:8px;align-items:baseline}
.px.p3d-tdet .pbd>.cut.pad.c .kv .t{font-size:12px;color:#a9b2a2}
.px.p3d-tdet .pbd>.cut.pad.c .kv .am{font-size:13.5px}
.px.p3d-tdet .p3d-tdet__ready-title{white-space:nowrap}
/* Step421B1 (FinalBracketP/L): own header, title clear. */
.px.p3d-tdet .p3d-tdet__topbar{display:flex;align-items:center;gap:10px;min-height:71px;padding:14px 16px 11px;box-sizing:border-box;flex:none}
.px.p3d-tdet .p3d-tdet__brand{font:italic 800 24px/1.2 var(--fc);color:var(--tx)}
.px.p3d-tdet .p3d-tdet__brand-x{color:#c6ff5a}
.px.p3d-tdet .p3d-tdet__bal{display:flex;align-items:center;min-height:46px;padding:0 8px 0 15px;border:1px solid #5a4c16;border-radius:22px;background:#1a1608;color:#f7d250;font:700 15px/1 var(--fb);cursor:pointer}
.px.p3d-tdet .p3d-tdet__bal::after{content:"+";width:30px;height:30px;margin-left:8px;border:1.5px solid #8a7428;border-radius:50%;display:grid;place-items:center;font-size:18px}
.px.p3d-tdet .p3d-tdet__bell{width:46px;height:46px;flex:none;display:grid;place-items:center;border:1px solid #283528;border-radius:12px;background:rgba(237,239,232,.04);color:#eef1e8;font-size:20px;cursor:pointer}
.px.p3d-tdet .pt{padding-top:6px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-tdet .p3d-tdet__topbar{min-height:54px;padding:4px 14px}
 .px.p3d-tdet .p3d-tdet__bal{min-height:44px}
 .px.p3d-tdet .p3d-tdet__bell{width:44px;height:44px}
 .px.p3d-tdet .pt{padding-top:2px}
}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-tdet .pbd{grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-areas:"hero hero" "you you" "list list" "prize foot";gap:6px 14px}
 .px.p3d-tdet .p3d-tdet__you{max-width:401px}
 .px.p3d-tdet .p3d-tdet__list{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-areas:"q s" "q f";gap:8px 14px;align-items:start}
 .px.p3d-tdet .p3d-tdet__foot{grid-area:foot;align-self:center}
 .px.p3d-tdet .p3d-tdet__list-row{min-height:40px;padding:6px 12px}
 .px.p3d-tdet .pbd>.cut.pad.c{flex-wrap:wrap;gap:4px 14px}
}


@media (orientation:landscape) and (max-height:560px){
 .px.p3d-tdet .p3d-tdet__list{margin-top:-88px}
 .px.p3d-tdet .p3d-tdet__list-round:nth-child(1){margin-top:88px}
 .px.p3d-tdet .p3d-tdet__list-row{min-height:38px;padding:5px 12px}
}

/* Step385A play-flow (FinalBracket vs tokens):
   status pills r8 11.5/700 ls.46 ink-on-card, READY
   lime-on-green, PLAYING sky-on-navy (all were lime
   r999), PLAY 14/800 ls.84 r14 lime token (was r12
   flat), ready title 15/700. Prize row kept. */
.px.p3d-tdet .tg.k{border-radius:8px;font-size:11.5px;letter-spacing:.46px;color:#EEF1E8;background:#161F16}
.px.p3d-tdet .p3d-tdet__play{font-size:14px;letter-spacing:.84px;border-radius:14px;background:linear-gradient(180deg,#D9FF8C 0%,#C6FF5A 45%,#A6E23A 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 4px 0 #5E8A1C,0 12px 20px rgba(198,255,90,.14);color:#070a07;transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.px.p3d-tdet .p3d-tdet__play:active{transform:scale(.96);transition-duration:.06s}
.px.p3d-tdet .p3d-tdet__ready-title{font-size:15px}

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

/**
 * A display name for a round.
 *
 * Cosmetic labelling of a round NUMBER that came from the
 * server's own bracket. It decides nothing.
 */
/** How a player's own state in the tournament reads. */
export const PLAYER_STATUS_TEXT = Object.freeze({
    REGISTERED: "You are entered. Waiting for the bracket.",
    PLAYING: "You are still in.",
    ELIMINATED: "You were knocked out.",
    WITHDRAWN: "You withdrew; your entry fee was returned.",
    CHAMPION: "You won this knockout."
});

/** Why a leave was refused, in words. Keyed on the server's reason. */
export const LEAVE_ERROR_TEXT = Object.freeze({
    TOURNAMENT_STARTED:
        "Too late to leave: the last seat just filled and it's starting.",
    TOURNAMENT_CANCELLED:
        "This knockout was cancelled and every entry has been returned.",
    NOT_REGISTERED: "You're not in this knockout any more.",
    NETWORK: "Can't reach the server. Check your connection and try again.",
    TIMEOUT: "The server didn't answer. Try again."
});

/**
 * The session state, in words.
 *
 * These are the ten states from TournamentSession, every one of
 * them DERIVED from server data. This map only decides how to
 * say them - it never decides which one is true.
 */
export const SESSION_STATE_TEXT = Object.freeze({
    REGISTER: "Not entered",
    ENTERED: "Entered — waiting for players",
    FULL: "Field complete — drawing the bracket",
    WAITING: "In the draw — waiting for your next match",
    MATCH_READY: "Your match is ready",
    PLAYING: "Your match is under way",
    FINAL: "You are in the final",
    ELIMINATED: "Knocked out",
    CHAMPION: "Champion",
    FINISHED: "Knockout finished"
});

export default class TournamentDetailView {

    /**
     * @param {object} options
     * @param {object} options.tournamentClient
     * @param {object} [options.authClient] - to mark "you"
     * @param {Function} [options.onBack]
     * @param {Function} [options.onPlayMatch] - (matchId, tId)
     * @param {Function} [options.onSubscribe] - (tournamentId)
     * @param {Function} [options.onUnsubscribe] - (tournamentId)
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            tournamentClient = null,
            authClient = null,
            onBack = null,
            onPlayMatch = null,

            // Asked when an unregistered player wants in. Receives
            // the SERVER's tournament row. This screen never calls
            // register() itself - see _renderJoin().
            onJoin = null,

            // Asked when an entered player wants out before the
            // start. Receives the SERVER's row; this screen never
            // calls leave() on the API itself.
            onLeave = null,
            now = () => Date.now(),

            // Display clocks only (the waiting room's countdown and
            // the leave button's re-arm). Injected for tests.
            ticker = uiTicker,
            onSubscribe = null,
            onUnsubscribe = null,
            wallet = null,
            onWallet = null,
            onNotifications = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.tournamentClient = tournamentClient;
        this.authClient = authClient;
        this.onBack = onBack;
        this.onPlayMatch = onPlayMatch;
        this.onJoin = onJoin;
        this.onLeave = onLeave;
        this.now = now;
        this.ticker = ticker;

        // The waiting room's own state: the 1s countdown, the
        // two-tap leave and what the server said if it refused.
        // Each "stop" is the function the ticker handed back.
        this._stopClock = null;
        this._leaveArmed = false;
        this._stopDisarm = null;
        this.leaving = false;
        this.leaveError = null;
        this.clockEl = null;
        this.leaveButton = null;

        this.onSubscribe = onSubscribe;
        this.onUnsubscribe = onUnsubscribe;
        this.wallet = wallet;
        this.onWallet = onWallet;
        this.onNotifications = onNotifications;
        this.doc = doc;

        this.tournamentId = null;
        this.tournament = null;
        this.players = [];
        this.bracket = null;
        this.you = null;
        this.myMatch = null;

        // Set by TournamentSession. Never derived in this file.
        this.playerState = null;

        // Why the last bracket ready was refused, in words. Set
        // by setRefusalNotice(); display only.
        this.refusal = null;

        // Why live updates are not arriving, in words. Set by
        // setSubscriptionNotice(); display only.
        this.subscriptionNotice = null;

        // What finalize() actually paid, as broadcast. Never
        // computed here - see the header.
        this.payouts = [];

        // Which tournament the next-match display data was derived
        // for. Compared against tournamentId before that data is
        // ever shown, so a bracket belonging to one tournament can
        // never name an opponent on another's screen.
        this.derivedFor = null;
        this.nextRound = null;
        this.nextOpponentName = null;

        this.state = "idle";
        this.error = null;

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

    _walletPill() {
        const el = (t, c, x) => this._el(t, c, x);
        const pill = el(typeof this.onWallet === "function"
            ? "button" : "span", "r wm");
        pill.setAttribute?.("aria-label", "Wallet");
        pill.type = "button";
        const w = this.wallet;
        if (w && (w.usdt !== undefined)) {
            if (w.usdt !== undefined) {
                pill.appendChild(el("span", "am u", String(w.usdt)));
            }
        } else {
            pill.appendChild(el("span", "am", "Wallet"));
        }
        if (typeof this.onWallet === "function") {
            pill.addEventListener("click", () => this.onWallet());
        }
        this.walletPill = pill;
        return pill;
    }

    // Step421B1: own design header (8BALLX + balance),
    // same contract as ChallengesBoard; main3d hides the
    // fixed CurrencyHud on this view.
    _topbar() {
        const el = (t, c, x) => this._el(t, c, x);
        const bar = el("div", "p3d-tdet__topbar");
        const brand = el("span", "p3d-tdet__brand");
        brand.setAttribute?.("aria-hidden", "true");
        brand.append(el("span", null, "8BALL"),
            el("span", "p3d-tdet__brand-x", "X"));
        const bal = el(typeof this.onWallet === "function"
            ? "button" : "span", "p3d-tdet__bal");
        bal.type = "button";
        bal.setAttribute?.("aria-label", "Wallet");
        if (typeof this.onWallet === "function") {
            bal.addEventListener("click",
                () => this.onWallet());
        }
        this.balancePill = bal;
        this._paintBalance();
        bar.append(brand, el("span", "f1"), bal);
        if (typeof this.onNotifications === "function") {
            const bell = el("button", "p3d-tdet__bell",
                "\u{1F514}");
            bell.type = "button";
            bell.setAttribute?.("aria-label", "Notifications");
            bell.addEventListener("click",
                () => this.onNotifications());
            bar.appendChild(bell);
        }
        return bar;
    }

    // Step426A: demo balance until BOTH rails open.
    setMoneyRails(rails) {
        const next = rails && typeof rails === "object"
            ? { depositsEnabled: rails.depositsEnabled === true,
                payoutsEnabled: rails.payoutsEnabled === true }
            : null;
        // Step452A: a same-value rails re-read rebuilt the
        // whole bracket (PLAY node+focus lost, scroll
        // jumped, probe P+L). Lobby already guards this.
        const same = JSON.stringify(next) ===
            JSON.stringify(this.moneyRails || null);
        this.moneyRails = next;
        this._paintBalance();
        if (same) return;
        // Step435D: rails word also gates the JOIN button;
        // repaint so a late rails read cannot leave a
        // bright paid JOIN on screen.
        if (this.tournament && this.element) {
            this._renderPreserving();
        }
    }

    /**
     * Step435D money-OFF gate: paid entry cannot be taken
     * while deposits are off. Lobby reads JOIN \u00b7 SOON
     * and the confirm dialog refuses (Step434D), but this
     * detail button stayed bright JOIN KNOCKOUT enabled.
     * Free brackets stay joinable; unknown rails mirror
     * the lobby/dialog.
     */
    get entrySoon() {
        // Step449D cycle17: fail closed - unknown rails
        // (null, boot read pending/failed) are deposits
        // OFF, like the lobby (Step444A). Was: null rails
        // rendered bright JOIN KNOCKOUT enabled, opening
        // the equally ungated join dialog.
        return Boolean(this.tournament &&
            this.tournament.entryFeeUnits) &&
            !(this.moneyRails &&
            this.moneyRails.depositsEnabled === true);
    }

    _paintBalance() {
        if (!this.balancePill) return;
        const raw = this.wallet && this.wallet.usdt !== undefined
            ? String(this.wallet.usdt) : null;
        const live = this.moneyRails &&
            this.moneyRails.depositsEnabled &&
            this.moneyRails.payoutsEnabled;
        const text = raw
            ? (/USDT$/i.test(raw) ? raw : `${raw} USDT`)
            : "USDT";
        this.balancePill.textContent = live || !raw ||
                /^demo\b/i.test(text)
            ? text : `Demo ${text}`;
    }

    setBalances(balances = {}) {
        if (balances && balances.usdt !== undefined) {
            this.wallet = { ...(this.wallet || {}),
                usdt: balances.usdt };
            this._paintBalance();
        }
    }

    _build() {

        ensureStyle(this.doc);
        ensureProtoTheme();

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div",
            "px ly pg bgx p3d-over p3d-over--show p3d-tdet");
        if (typeof window !== "undefined") {
            this._unwatchProtoFit = watchProtoFit(this.element);
        }
        this.card = el("div", "p3d-over__card");

        const head = el("header", "pt");
        this.backButton = el("button", "bk cut");
        this.backButton.setAttribute("aria-label", "Back");
        this.backButton.appendChild(
            el("span", "bk-label", "Back"));
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            this.leave();
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        head.append(this.backButton,
            el("h1", "h", "Bracket"),
            el("span", "f1"));

        // Hero (prototype cut gd): trophy, name + status tag,
        // prize pool / entry / seats from the server row.
        this.heroEl = el("div", "cut gd pad r wr");
        this.titleEl = el("div", "h p3d-tdet__title", "KNOCKOUT");
        this.badgeEl = el("span", "tg k p3d-tdet__badge", "");
        const heroWords = el("div", "c f1");
        const titleRow = el("span", "r wr");
        titleRow.append(this.titleEl, this.badgeEl);
        // Step353 batch3 header diet (FinalBracketP/L):
        // one subtitle line replaces the stat card stack;
        // prize figures stay server-only in the footer.
        this.subtitleEl = el("span", "t m p3d-tdet__subtitle",
            "Lose a round and you're out.");
        heroWords.append(titleRow, this.subtitleEl);
        this.statsEl = el("div", "r wr p3d-tdet__stats");
        this.heroEl.append(el("span", "h go", "\u265b"),
            heroWords, this.statsEl);

        this.youEl = el("div", "on pad r wr p3d-tdet__you");
        this.youEl.style.flexDirection = "column";
        this.youEl.style.alignItems = "stretch";
        this.youEl.style.minWidth = "0";
        this.youEl.style.boxSizing = "border-box";
        this.championEl = el("div",
            "cut gd pad c p3d-tdet__champion");
        this.bracketView = new TournamentBracket({
            document: this.doc
        });
        this.roundsEl = this.bracketView.element;
        this.statusEl = el("div", "p3d-tdet__status", "");
        this.statusEl.setAttribute?.("aria-live", "polite");

        const bracketSec = el("div", "sec b328-bracket-sec");
        bracketSec.appendChild(el("span", "h", "Knockout bracket"));
        const prizeSec = el("div", "sec b328-prize-sec");
        prizeSec.appendChild(el("span", "h", "Prize"));
        this.prizeEl = el("div", "cut pad c");

        const body = el("div", "pbd");
        body.append(this.heroEl, this.statusEl, this.championEl,
            this.youEl, bracketSec, this.roundsEl,
            prizeSec, this.prizeEl,
            el("div", "p3d-tdet__foot",
                "Lose a round and you're out. The winner of " +
                "the final is paid the pot after the fee."));
        this.card.append(this._topbar(), head, body);
        this.element.appendChild(this.card);
        this._render();

    }

    /** Same contract as every other overlay in this folder. */
    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /**
     * Opens a tournament: fetch it, then subscribe to its room.
     *
     * Subscribing is a request, not a grant. The server checks
     * tournament_players before it joins the socket to anything,
     * so a client calling this with somebody else's tournament id
     * is refused and simply hears nothing.
     */
    async open(tournamentId) {

        if (this.tournamentId &&
            this.tournamentId !== tournamentId) {
            this.leave();
        }

        // ---- NOTHING SURVIVES A TOURNAMENT CHANGE ----
        //
        // Opening a different tournament used to leave the
        // previous one's bracket, roster, standing, match and
        // opponent in place until the fetch came back. The fetch
        // is guarded, so the wrong data was never PAINTED - but it
        // sat in the fields, and one applySession or applyChanged
        // arriving in that window would have rendered tournament
        // A's opponent on tournament B's screen.
        //
        // Cleared rather than trusted-to-be-overwritten: an
        // absence is honest, and stale is not.
        if (this.tournamentId !== tournamentId) {
            this._clearTournamentState();
        }

        this.tournamentId = tournamentId;
        this.payouts = [];

        const result = await this.refresh();

        if (typeof this.onSubscribe === "function") {
            this.onSubscribe(tournamentId);
        }

        return result;

    }

    /**
     * Forgets everything that belonged to one tournament.
     *
     * Every field here is per-tournament. None of it is a default
     * worth keeping across a switch, and all of it would be a lie
     * if shown against a different bracket.
     */
    _clearTournamentState() {

        this.tournament = null;
        this.players = [];
        this.bracket = null;
        this.you = null;
        this.myMatch = null;
        this.payouts = [];

        this.nextRound = null;
        this.nextOpponentName = null;

        // Which tournament the derived display data belongs to.
        // Null means "derived from nothing yet".
        this.derivedFor = null;

        this.playerState = null;
        this.refusal = null;
        this.subscriptionNotice = null;

        this.playButton = null;
        this.joinButton = null;

        this._resetWaitingRoom();

    }

    /** Stops the countdown and forgets the leave in progress. */
    _resetWaitingRoom() {

        if (this._stopClock) {
            this._stopClock();
            this._stopClock = null;
        }

        if (this._stopDisarm) {
            this._stopDisarm();
            this._stopDisarm = null;
        }

        this._leaveArmed = false;
        this.leaving = false;
        this.leaveError = null;
        this.clockEl = null;
        this.leaveButton = null;

    }

    /** Closes the screen's subscription. Safe to call twice. */
    leave() {

        this._resetWaitingRoom();

        const id = this.tournamentId;

        if (id && typeof this.onUnsubscribe === "function") {
            this.onUnsubscribe(id);
        }

        this.tournamentId = null;

    }

    /**
     * Refetches everything from the server.
     *
     * Called on entry, on every socket event, and after a match.
     * Nothing is patched in place from an event payload: an
     * event says "something changed", and the server says what
     * it changed to.
     */
    async refresh() {

        if (!this.tournamentClient || !this.tournamentId) {
            return { ok: false, reason: "NO_TOURNAMENT" };
        }

        // Step450A: refresh over ready bracket is quiet.
        const hadData = this.state === "ready" &&
            Boolean(this.tournament);
        if (!hadData) {
            this.state = "loading";
            this.error = null;
            this._render();
        }

        const id = this.tournamentId;
        // Step454A: sequence guard - socket refreshes race;
        // a slow older answer for the SAME tournament
        // overwrote the newer bracket (probe P+L
        // name="Old Hall").
        const seq = (this._refreshSeq =
            (this._refreshSeq || 0) + 1);

        const result = await this.tournamentClient.get(id);

        // A slower response for a tournament we have since left
        // must not repaint the screen.
        if (this.tournamentId !== id ||
                seq !== this._refreshSeq) {
            return result;
        }

        if (!result || !result.ok) {

            if (hadData) return result;
            this.state = "error";
            this.error = (result && result.reason) || "REQUEST_FAILED";
            this._render();

            return result;

        }

        this.tournament = result.tournament || null;
        this.players = Array.isArray(result.players)
            ? result.players
            : [];
        this.bracket = result.bracket || null;
        this.you = result.you || { registered: false };

        // "Is it my turn?" is a server answer, re-checked through
        // canPlayMatch. Never inferred from the bracket picture.
        const mine = await this.tournamentClient.myMatch(id);

        if (this.tournamentId !== id ||
                seq !== this._refreshSeq) {
            return result;
        }

        this.myMatch = mine && mine.ok ? mine.match : null;

        // ---- DERIVED HERE, NOT WAITED FOR ----
        //
        // These used to be set ONLY by applySession(), which meant
        // a screen opened before the session pushed a snapshot
        // showed the opponent left over from the PREVIOUS
        // tournament - a fabricated opponent, from a different
        // bracket. Deriving them from the response we just
        // received makes the screen self-sufficient: it is correct
        // the first time it renders, whether or not a session ever
        // pushes anything.
        //
        // Same shared helper the session uses, so the two cannot
        // disagree, and it is stamped with the tournament it came
        // from so it can never outlive its own tournament.
        const next = deriveNextNode(this.bracket, this._myUserId());

        this.nextRound = next ? next.round : null;

        this.nextOpponentName = next
            ? this._nameFor(next.opponentId)
            : null;

        this.derivedFor = id;

        this.state = "ready";
        let signature = null;
        try {
            signature = JSON.stringify([this.tournament,
                this.players, this.bracket, this.you,
                this.myMatch, this.payouts]);
        } catch { signature = null; }
        if (!(hadData && signature !== null &&
                signature === this._detailSignature)) {
            this._detailSignature = signature;
            this._renderPreserving();
        }

        return result;

    }

    /**
     * A tournament:finished payload arrived.
     *
     * The payouts are stored EXACTLY as broadcast - these are
     * the amounts finalize() paid out of escrow - and the rest
     * of the screen is refetched rather than patched.
     */
    applyFinished(payload = {}) {

        if (!payload || payload.tournamentId !== this.tournamentId) {
            return false;
        }

        this.payouts = Array.isArray(payload.payouts)
            ? payload.payouts
            : [];

        this.refresh();

        return true;

    }

    /**
     * Server codes for a refused bracket ready, in words.
     *
     * DISPLAY ONLY. Nothing branches on these - the recovery is a
     * refetch in every case. An unrecognised code falls back to a
     * generic sentence rather than being shown raw, so a code the
     * client has never heard of cannot put server jargon in front
     * of a player.
     */
    static REFUSAL_TEXT = Object.freeze({
        NOT_YOUR_MATCH:
            "That match is not yours to play.",
        ELIMINATED:
            "You are out of this knockout.",
        NODE_ALREADY_RESOLVED:
            "That match has already been decided.",
        MATCH_FINISHED:
            "That match has already finished.",
        TOURNAMENT_NOT_RUNNING:
            "This knockout is not running.",
        NOT_A_PARTICIPANT:
            "You are not entered in this knockout.",
        MATCH_NOT_FOUND:
            "That match no longer exists."
    });

    /**
     * Why live updates are not arriving, in words.
     *
     * DISPLAY ONLY, and deliberately separate from REFUSAL_TEXT:
     * a refused ready is about one match, whereas this is about
     * the whole screen having gone from live to snapshot. They
     * can be true at the same time and must not overwrite each
     * other.
     *
     * Every message says what it means for the PLAYER rather
     * than what the server said. NOT_A_PARTICIPANT is worded to
     * match REFUSAL_TEXT's equivalent so the product does not
     * describe the same fact two different ways.
     */
    static SUBSCRIPTION_TEXT = Object.freeze({
        NOT_A_PARTICIPANT:
            "You are not entered in this knockout, so it " +
            "will not update by itself.",
        UNAUTHENTICATED:
            "Your session expired. Sign in again for live " +
            "updates.",
        INVALID_TOURNAMENT_ID:
            "This knockout could not be followed.",
        SUBSCRIPTION_FAILED:
            "Live updates are unavailable right now. Reopen " +
            "the knockout to refresh."
    });

    /**
     * Shows that this screen is no longer updating by itself.
     *
     * The bracket shown is still the SERVER's - it was fetched
     * over REST, which does not depend on the socket room - so
     * the screen degrades from live to snapshot rather than
     * becoming wrong. Nothing is fabricated and nothing is lost.
     *
     * @param {string|null} reason - a server code, or null to clear
     */
    setSubscriptionNotice(reason) {

        const next = reason
            ? (TournamentDetailView.SUBSCRIPTION_TEXT[reason] ||
                "Live updates are unavailable right now.")
            : null;
        // Step453A: socket notices repainted the whole
        // bracket (PLAY node+focus to <body>, probe P+L);
        // same value keeps every node, a change renders
        // preserving scroll + focus successor.
        if (next === this.subscriptionNotice) {
            return this.subscriptionNotice;
        }
        this.subscriptionNotice = next;
        this._renderPreserving();

        return this.subscriptionNotice;

    }

    /**
     * Shows why a bracket ready was refused.
     *
     * Purely a message. The bracket itself is repainted by the
     * refresh the session performs alongside this, so the notice
     * and the board cannot disagree for long.
     *
     * @param {string|null} reason - a server code, or null to clear
     */
    setRefusalNotice(reason) {

        // Own properties only. Object.freeze does not detach
        // Object.prototype, so REFUSAL_TEXT.constructor and
        // .toString are truthy and the fallback could not fire.
        const next = reason
            ? (Object.prototype.hasOwnProperty.call(
                TournamentDetailView.REFUSAL_TEXT, reason)
                ? TournamentDetailView.REFUSAL_TEXT[reason]
                : "That match could not be started.")
            : null;
        if (next === this.refusal) return this.refusal;
        this.refusal = next;
        this._renderPreserving();

        return this.refusal;

    }

    /**
     * The session's current state, for display.
     *
     * Set by TournamentSession, which derived it from server
     * payloads. This view never computes one - it is told.
     */
    setPlayerState(state) {

        const next = state || null;
        if (JSON.stringify(next) ===
                JSON.stringify(this.playerState || null)) {
            return this.playerState;
        }
        this.playerState = next;
        this._renderPreserving();

        return this.playerState;

    }

    /**
     * Adopts a session's snapshot without refetching.
     *
     * The session has just read from the server; asking again
     * would be a second round trip for the same answer. Only
     * fields the SERVER produced are copied - there is no branch
     * here that could invent one.
     */
    applySession(session) {

        if (!session || !session.tournamentId ||
            session.tournamentId !== this.tournamentId) {
            return false;
        }

        this.tournament = session.tournament;
        this.players = Array.isArray(session.players)
            ? session.players
            : this.players;
        this.bracket = session.bracket;
        this.you = session.you;
        this.myMatch = session.myMatch;
        this.playerState = session.state;

        // Display-only next-match detail, derived by the session
        // from the SERVER's persisted bracket using the same
        // shared helper this screen uses.
        //
        // The id guard at the top of this method already proved
        // the snapshot is for THIS tournament, so stamping it is
        // what lets the pre-match block distinguish "derived, and
        // there is genuinely no opponent yet" from "never derived
        // for this tournament at all".
        this.nextRound = session.nextRound ?? null;
        this.nextOpponentName = session.nextOpponentName ?? null;
        this.derivedFor = session.tournamentId;

        if (Array.isArray(session.payouts) &&
            session.payouts.length > 0) {
            this.payouts = session.payouts;
        }

        this.state = "ready";

        // Step453A: a session snapshot with the same data
        // keeps every node (socket re-push rebuilt PLAY
        // under the player, focus to <body> P+L); changed
        // data renders preserving scroll/focus.
        let signature = null;
        try {
            signature = JSON.stringify([this.tournament,
                this.players, this.bracket, this.you,
                this.myMatch, this.payouts,
                this.playerState]);
        } catch { signature = null; }
        if (!(signature !== null &&
                signature === this._detailSignature)) {
            this._detailSignature = signature;
            this._renderPreserving();
        }

        return true;

    }

    /** Any other tournament event: just refetch. */
    applyChanged(payload = {}) {

        if (!payload || payload.tournamentId !== this.tournamentId) {
            return false;
        }

        this.refresh();

        return true;

    }

    _myUserId() {

        if (!this.authClient) {
            return null;
        }

        const user = this.authClient.user ||
            this.authClient.currentUser;

        return user ? user.id : null;

    }

    _nameFor(userId) {

        if (!userId) {
            return null;
        }

        const player = this.players.find((p) => p.userId === userId);

        return player ? player.username : "Player";

    }

    _seedFor(userId) {

        const player = this.players.find((p) => p.userId === userId);

        return player ? player.seed : null;

    }

    /** Step452A: changed-data render keeping scroll and
     * focus on the same-label successor (socket refresh /
     * rails change rebuilt PLAY/LEAVE under the player). */
    _renderPreserving() {
        const scroller = this.element &&
            typeof this.element.querySelector === "function"
            ? this.element.querySelector(".pbd") : null;
        const top = scroller ? scroller.scrollTop : null;
        const active = this.doc && this.doc.activeElement;
        const label = active && this.element &&
            typeof this.element.contains === "function" &&
            this.element.contains(active)
            ? (active.getAttribute?.("aria-label") ||
                (active.textContent || "").trim()) : null;
        const want = label || this._pendingFocusLabel || null;
        this._render();
        if (scroller && top !== null) scroller.scrollTop = top;
        if (want && this.doc && this.element &&
                !(typeof this.element.contains === "function" &&
                    this.element.contains(
                        this.doc.activeElement)) &&
                typeof this.element.querySelectorAll ===
                    "function") {
            const next = [...this.element.querySelectorAll(
                "button,a,input,select")]
                .find((b) => !b.disabled &&
                    (b.getAttribute?.("aria-label") ||
                        (b.textContent || "").trim()) === want);
            if (next) {
                this._pendingFocusLabel = null;
                try { next.focus({ preventScroll: true }); }
                catch { next.focus(); }
            } else {
                this._pendingFocusLabel = want;
            }
        } else if (label) {
            this._pendingFocusLabel = null;
        }
    }

    _render() {

        if (!this.element) {
            return;
        }

        const el = (t, c, x) => this._el(t, c, x);

        this.statsEl.replaceChildren();
        this.roundsEl.replaceChildren();
        if (this.listEl && this.listEl.parentNode) {
            this.listEl.parentNode.removeChild(this.listEl);
            this.listEl = null;
        }
        if (this.roundsEl) this.roundsEl.style.display = "";
        this.youEl.replaceChildren();
        this.championEl.replaceChildren();

        this.youEl.style.display = "none";
        this.championEl.style.display = "none";

        if (this.state === "loading") {
            this.statusEl.className = "p3d-tdet__status";
            this.statusEl.textContent = "Loading knockout…";
            return;
        }

        if (this.state === "error") {
            this.statusEl.className =
                "p3d-tdet__status p3d-tdet__error";
            this.statusEl.textContent = isCodeShaped(this.error)
                ? `Knockout unavailable (${this.error}).`
                : "This knockout is unavailable right now.";
            return;
        }

        // Notices are shown ABOVE the board rather than replacing
        // it: the player needs to see the reason AND the bracket
        // that explains it.
        //
        // Both can be true at once - a ready can be refused on a
        // screen that has also lost live updates - so they are
        // joined rather than one winning. The match refusal comes
        // first because it is about something the player just
        // tried to do.
        const notices = [this.refusal, this.subscriptionNotice]
            .filter(Boolean);

        if (notices.length > 0) {
            this.statusEl.className =
                "p3d-tdet__status p3d-tdet__error";
            this.statusEl.textContent = notices.join(" ");
        } else {
            this.statusEl.textContent = "";
        }

        if (!this.tournament) {
            return;
        }

        this.titleEl.textContent =
            this.tournament.name || "Knockout";

        // The lobby's words for a status ("IN PROGRESS"), not the
        // server's code ("IN_PROGRESS") - 2026-12-08.
        this.badgeEl.textContent = this.tournament.status
            ? describeStatus(this.tournament.status).label : "";

        // ---- figures, all server-supplied ----
        const stat = (label, value, gold) => {

            const wrap = el("div", "c p3d-tdet__stat");

            wrap.appendChild(el("span", "lb p3d-tdet__label", label));

            wrap.appendChild(el(
                "span",
                "h p3d-tdet__value" +
                (gold ? " p3d-tdet__value--gold" : ""),
                value
            ));

            return wrap;

        };

        this.statsEl.appendChild(stat(
            "ENTRY",
            this.tournament.entryFeeUnits
                ? formatUsdt(this.tournament.entryFeeUnits)
                : "FREE"
        ));

        this.statsEl.appendChild(stat(
            "PRIZE POOL",
            formatUsdt(this.tournament.prizePoolUnits || 0),
            true
        ));

        this.statsEl.appendChild(stat(
            "SEATED",
            `${this.tournament.registeredPlayers ?? 0} / ` +
            `${this.tournament.maxPlayers ?? 0}`
        ));

        if (this.subtitleEl) {
            const t = this.tournament;
            // Step421B1: design "winner gets" label from the
            // SERVER's winnerGetsUnits (full bracket, net of
            // fee); pool wording only when the server did
            // not send it - never derived here.
            const winner = Number.isSafeInteger(
                t.winnerGetsUnits) && t.winnerGetsUnits > 0
                ? `winner gets ${formatUsdt(
                    t.winnerGetsUnits, { fixed2: true })}`
                : `prize pool ${formatUsdt(
                    t.prizePoolUnits || 0)}`;
            this.subtitleEl.textContent =
                `${t.name || "Knockout"} · ${t.maxPlayers ?? 0} players · ` +
                (t.entryFeeUnits
                    ? `entry ${formatUsdt(t.entryFeeUnits)} · `
                    : "free · ") + winner;
        }
        this.statsEl.style.display = "none";

        if (this.prizeEl) {
            this.prizeEl.replaceChildren();
            const kv = (label, value) => {
                const row = el("div", "kv");
                row.append(el("span", "t", label),
                    el("span", "am u", value));
                return row;
            };
            // Server figures only; no fee split is computed.
            const winnerUnits = this.tournament.winnerGetsUnits;
            this.prizeEl.append(
                ...(Number.isSafeInteger(winnerUnits) &&
                        winnerUnits > 0
                    ? [kv("Winner gets",
                        formatUsdt(winnerUnits,
                            { fixed2: true }))]
                    : []),
                kv("Prize pool",
                    formatUsdt(this.tournament.prizePoolUnits || 0)),
                kv("Entry",
                    this.tournament.entryFeeUnits
                        ? formatUsdt(this.tournament.entryFeeUnits)
                        : "FREE"),
                kv("Seats",
                    `${this.tournament.registeredPlayers ?? 0} / ` +
                    `${this.tournament.maxPlayers ?? 0}`));
        }
        this._renderChampion();
        this._renderYou();
        this._renderBracket();

    }

    _renderChampion() {

        const el = (t, c, x) => this._el(t, c, x);

        const championId = this.bracket
            ? this.bracket.championId
            : null;

        if (!championId) {
            return;
        }

        this.championEl.style.display = "";

        this.championEl.appendChild(
            el("span", "p3d-tdet__label", "CHAMPION"));

        this.championEl.appendChild(el(
            "div",
            "p3d-tdet__champion-name",
            this._nameFor(championId) || "Champion"
        ));

        // Straight from the tournament:finished payload - what
        // the server actually paid. Nothing is split, shared or
        // rounded here.
        for (const payout of this.payouts) {

            this.championEl.appendChild(el(
                "div",
                "p3d-tdet__payout",
                `${this._nameFor(payout.playerId) || "Player"}: ` +
                `${formatUsdt(payout.amount || 0)}`
            ));

        }

    }

    /**
     * Whether the SERVER's tournament row is still taking entries.
     *
     * Display only. STATUS_DISPLAY is the same map the list uses,
     * so the two screens cannot disagree about what a status
     * means, and neither of them decides anything: the server
     * re-checks state, capacity and eligibility on POST whatever
     * this returns.
     */
    get joinable() {

        if (!this.tournament) {
            return false;
        }

        const display = describeStatus(this.tournament.status);

        return Boolean(display && display.joinable);

    }

    /** True once the server says this player is entered. */
    get registered() {
        return Boolean(this.you && this.you.registered);
    }

    /**
     * The entry action for a player who is NOT yet in.
     *
     * ---- ONE CONFIRMATION, EVERYWHERE ----
     * Before this, the detail screen had no entry action at all:
     * a player who opened a tournament from the list had to go
     * BACK to the list to enter it. Adding a second register()
     * call here would have been the obvious fix and the wrong
     * one - it would have meant two join paths, only one of which
     * warned the player what the entry fee costs.
     *
     * So this asks for the SAME dialog the list asks for, and the
     * dialog owns the single register() call.
     */
    _renderJoin() {

        const el = (t, c, x) => this._el(t, c, x);

        this.joinButton = null;

        if (!this.tournament) {
            return false;
        }

        this.youEl.style.display = "";
        this.youEl.className = "on pad r wr p3d-tdet__you";

        if (!this.joinable) {

            // FULL, IN_PROGRESS, FINISHED, CANCELLED - the server
            // said so, and the label comes from the shared map
            // rather than from a sentence invented here.
            const display = describeStatus(this.tournament.status);

            this.youEl.appendChild(el(
                "div", null,
                display.label === "FULL"
                    ? "This knockout is full."
                    : "Registration is closed."));

            return false;

        }

        this.youEl.appendChild(el(
            "div", null, "You are not entered in this knockout."));

        if (this.entrySoon) {
            this.youEl.appendChild(el(
                "div", "p3d-tdet__join-note",
                "Paid entry is not open yet \u2014 " +
                "no entry can be taken."));
        }

        const join = el("button",
            "b l p3d-btn" +
            (this.entrySoon ? " p3d-tdet__join--soon" : ""),
            this.entrySoon
                ? "JOIN KNOCKOUT \u00b7 SOON" : "JOIN KNOCKOUT");

        join.type = "button";
        join.disabled = this.entrySoon;
        if (this.entrySoon) {
            join.setAttribute("aria-disabled", "true");
        }

        join.addEventListener("click", () => {

            if (this.entrySoon) return;

            // The SERVER's row is handed over, so the dialog shows
            // the server's fee, pool and count rather than
            // anything this screen might have reshaped.
            if (typeof this.onJoin === "function") {
                this.onJoin(this.tournament);
            }

        });

        this.joinButton = join;

        this.youEl.appendChild(join);

        return true;

    }

    _renderYou() {

        const el = (t, c, x) => this._el(t, c, x);

        // Not in it yet: offer the way in, if the server is still
        // taking entries.
        if (!this.registered) {
            return this._renderJoin();
        }

        this.joinButton = null;

        this.youEl.style.display = "";

        const out = this.you.status === "ELIMINATED" ||
            this.you.status === "WITHDRAWN";

        this.youEl.className =
            "on pad r wr p3d-tdet__you" +
            (out ? " p3d-tdet__you--out" : "");

        // The session's state when there is one - it is the finer
        // reading, and it is derived from the same server data
        // plus my-match. Falls back to the player row's own
        // status, which is what the server wrote.
        const text = SESSION_STATE_TEXT[this.playerState] ||
            PLAYER_STATUS_TEXT[this.you.status] ||
            "You are entered.";

        this.youStatusEl = el("div", "p3d-tdet__you-status", text);
        this.youEl.appendChild(this.youStatusEl);

        if (this.you.seed) {

            this.youEl.appendChild(el(
                "div", "p3d-tdet__payout", `Seed ${this.you.seed}`));

        }

        const shown = this._renderPreMatch();

        // Still filling: the room (seats, clock, leave) goes under
        // the usual "you're in" block.
        if (this.isWaitingRoom()) {
            this._renderWaitingRoom();
        }

        return shown;

    }

    /**
     * True while this player holds a seat in an event that is
     * still filling: the server says REGISTRATION (or UPCOMING)
     * and their row says REGISTERED. FULL is not a waiting room -
     * the field is complete and nobody can leave any more.
     */
    isWaitingRoom() {

        // "Still filling" is the list's own reading of the server
        // status (describeStatus), not a rule restated here.
        return Boolean(
            this.registered &&
            this.you.status === "REGISTERED" &&
            this.tournament &&
            describeStatus(this.tournament.status).joinable
        );

    }

    /**
     * The knockout waiting room: seats filling, who is in, the
     * time left before an unfilled event is cancelled and refunded,
     * and a way out. Every figure is the server's row.
     */
    _renderWaitingRoom() {

        const el = (t, c, x) => this._el(t, c, x);
        const t = this.tournament;
        const size = Math.max(0, Math.trunc(Number(t.maxPlayers) || 0));
        const seated = Math.min(size,
            Math.max(0, Math.trunc(Number(t.registeredPlayers) || 0)));

        const room = el("div", "p3d-tdet__room");

        const seats = el("div", "p3d-tdet__seats");
        seats.setAttribute?.("role", "img");
        seats.setAttribute?.("aria-label", `${seated} of ${size} players in`);

        for (let i = 0; i < size; i++) {
            seats.appendChild(el("span",
                "p3d-tdet__seat" + (i < seated ? " p3d-tdet__seat--in" : ""),
                ""));
        }

        room.appendChild(seats);

        room.appendChild(el("div", "p3d-tdet__seats-label",
            `${seated} of ${size} in. It starts the moment the last seat fills.`));

        const names = this.players
            .map((p) => (p && p.username) || "Player");

        if (names.length > 0) {
            room.appendChild(el("div", "p3d-tdet__who", names.join(" · ")));
        }

        this.clockEl = el("div", "p3d-tdet__clock", "");
        room.appendChild(this.clockEl);
        this._paintClock();
        this._startClock();

        const fee = t.entryFeeUnits ? formatUsdt(t.entryFeeUnits) : null;
        this._leaveFeeText = fee;

        const leave = el("button", "b s d p3d-btn p3d-tdet__leave",
            fee ? `LEAVE · GET ${fee} BACK` : "LEAVE");
        leave.type = "button";

        if (this.leaving) {
            leave.disabled = true;
            leave.textContent = "LEAVING…";
        } else if (this._leaveArmed) {
            leave.className = "b s d p3d-btn p3d-tdet__leave p3d-tdet__leave--armed";
            leave.textContent = "TAP AGAIN TO LEAVE";
        }

        leave.addEventListener("click", () => this._onLeaveClicked());

        this.leaveButton = leave;
        room.appendChild(leave);

        this._leaveErrorEl = null;
        if (this.leaveError) {
            this._leaveErrorEl = el("div",
                "p3d-tdet__leave-error", this.leaveError);
            room.appendChild(this._leaveErrorEl);
        }

        this.youEl.appendChild(room);

        return true;

    }

    /** mm:ss until registration closes, from the server's timestamp. */
    _paintClock() {

        if (!this.clockEl || !this.tournament) {
            return;
        }

        const closes = this.tournament.registrationClosesAt
            ? Date.parse(this.tournament.registrationClosesAt)
            : NaN;

        // Step451A: the 1s tick paints the time text only.
        // replaceChildren rebuilt all three nodes every
        // second (same glitch class as the verify tick).
        const plain = (text) => {
            this._clockTimeEl = null;
            if (this.clockEl.textContent !== text ||
                    this.clockEl.children.length) {
                this.clockEl.replaceChildren();
                this.clockEl.textContent = text;
            }
        };

        if (!Number.isFinite(closes)) {
            plain("Open until the last seat fills.");
            return;
        }

        const left = Math.max(0, Math.trunc((closes - this.now()) / 1000));

        if (left === 0) {
            plain(
                "Time's up. If it didn't fill, it's cancelled and every " +
                "entry comes back within a few minutes.");
            return;
        }

        const mm = Math.trunc(left / 60);
        const ss = String(left % 60).padStart(2, "0");

        if (this._clockTimeEl &&
                this.clockEl.children[1] ===
                    this._clockTimeEl) {
            this._clockTimeEl.textContent = `${mm}:${ss}`;
            return;
        }

        // Three elements rather than a template string, so the time
        // can be styled without ever going through innerHTML.
        this._clockTimeEl = this._el("b", null, `${mm}:${ss}`);
        this.clockEl.replaceChildren();
        this.clockEl.textContent = "";
        this.clockEl.append(
            this._el("span", null, "Closes in "),
            this._clockTimeEl,
            this._el("span", null,
                ". If it isn't full by then, it's cancelled and every " +
                "entry comes back.")
        );

    }

    _startClock() {

        if (this._stopClock) {
            return;
        }

        this._stopClock = this.ticker.every(1000, () => {

            if (!this.isWaitingRoom() || !this.clockEl) {
                if (this._stopClock) {
                    this._stopClock();
                    this._stopClock = null;
                }
                return;
            }

            this._paintClock();

        });

    }

    /**
     * Two taps, so a stray touch cannot give up a seat. The first
     * arms the button for four seconds; the second hands the
     * server's row to onLeave and waits for main3d's answer.
     */
    _onLeaveClicked() {

        if (!this.leaveButton || this.leaveButton.disabled || this.leaving) {
            return false;
        }

        if (!this._leaveArmed) {

            this._leaveArmed = true;
            this.leaveError = null;
            this.leaveButton.className =
                "b s d p3d-btn p3d-tdet__leave p3d-tdet__leave--armed";
            this.leaveButton.textContent = "TAP AGAIN TO LEAVE";

            this._stopDisarm = this.ticker.after(4000, () => {
                this._stopDisarm = null;
                this._leaveArmed = false;
                // Step451A: disarm paints the button back
                // in place - a full _render rebuilt the
                // bracket and dropped focus 4s after tap.
                this._paintLeaveButton();
            });

            return false;

        }

        if (this._stopDisarm) {
            this._stopDisarm();
            this._stopDisarm = null;
        }

        this._leaveArmed = false;
        this.leaving = true;
        this.leaveButton.disabled = true;
        this.leaveButton.textContent = "LEAVING…";

        if (typeof this.onLeave === "function") {
            this.onLeave(this.tournament);
        }

        return true;

    }

    /** Step451A: leave button state, painted in place. */
    _paintLeaveButton() {

        const leave = this.leaveButton;
        if (!leave) return false;
        if (this.leaving) {
            leave.disabled = true;
            leave.textContent = "LEAVING\u2026";
            leave.className =
                "b s d p3d-btn p3d-tdet__leave";
        } else if (this._leaveArmed) {
            leave.disabled = false;
            leave.className = "b s d p3d-btn " +
                "p3d-tdet__leave p3d-tdet__leave--armed";
            leave.textContent = "TAP AGAIN TO LEAVE";
        } else {
            leave.disabled = false;
            leave.className =
                "b s d p3d-btn p3d-tdet__leave";
            leave.textContent = this._leaveFeeText
                ? `LEAVE \u00b7 GET ${this._leaveFeeText} BACK`
                : "LEAVE";
        }
        return true;

    }

    /** main3d reports a refused leave: say why, give the button back. */
    setLeaveError(reason) {

        this.leaving = false;
        this.leaveError = LEAVE_ERROR_TEXT[reason] ||
            "Couldn't leave right now. Try again.";
        // Step451A: paint in place when the waiting room
        // is up; full render only as the fallback.
        if (this.leaveButton && this._paintLeaveButton()) {
            if (this._leaveErrorEl) {
                this._leaveErrorEl.textContent =
                    this.leaveError;
            } else if (this.leaveButton.parentNode) {
                this._leaveErrorEl = this._el("div",
                    "p3d-tdet__leave-error",
                    this.leaveError);
                this.leaveButton.parentNode.appendChild(
                    this._leaveErrorEl);
            }
            if (typeof this.leaveButton.focus ===
                    "function") {
                try {
                    this.leaveButton.focus(
                        { preventScroll: true });
                } catch { this.leaveButton.focus(); }
            }
        } else {
            this._render();
        }

        return this.leaveError;

    }

    /**
     * The pre-match lobby: what happens next, and whether it can
     * be played yet.
     *
     * ---- READINESS HAS EXACTLY ONE SOURCE ----
     * `myMatch` comes from GET /:id/my-match, which returns a
     * match ONLY when TournamentService.canPlayMatch() allows it -
     * the route literally sends `permission.allowed ? {...} :
     * null`. So a non-null myMatch IS the server saying "you may
     * play this now", and its absence is the server saying you may
     * not.
     *
     * That is why the states below are split on myMatch rather
     * than on anything in the bracket. The bracket is used only to
     * name the round and the opponent - never to decide that a
     * match can be entered, which is precisely the inference the
     * shared bracket module warns clients not to make.
     *
     * No new state machine: every value read here is already on
     * the session snapshot.
     */
    _renderPreMatch() {

        const el = (t, c, x) => this._el(t, c, x);

        this.playButton = null;

        // Only trust next-match detail that was derived for THIS
        // tournament. Anything else is either absent or belongs to
        // a bracket the player is no longer looking at.
        const derived = this.derivedFor === this.tournamentId;

        const opponent = derived ? this.nextOpponentName : null;
        const nextRound = derived ? this.nextRound : null;

        // ---- STATE C: the server says it is playable ----
        if (this.myMatch && this.myMatch.matchId) {

            const round = this._roundNameFor(this.myMatch.round);

            // Step357: design ready card. Round/opponent are
            // server-bracket facts; no rating is invented
            // (payload carries none here).
            if (this.youStatusEl) {
                this.youStatusEl.className =
                    "p3d-tdet__you-status p3d-tdet__you-status--sr";
            }
            const block = el("div",
                "p3d-tdet__prematch p3d-tdet__prematch--ready");
            this.youEl.style.display = "block";
            block.style.width = "100%";
            const disc = el("span", "p3d-tdet__ready-disc",
                opponent ? opponent.slice(0, 1).toUpperCase() : "?");
            disc.setAttribute?.("aria-hidden", "true");
            const words = el("div", "p3d-tdet__ready-words");
            const roundWords = round
                ? round.toLowerCase().replace(/s$/, "") : "match";
            words.appendChild(el(
                "div", "p3d-tdet__ready-title",
                `Your ${roundWords} is ready`));
            if (opponent) {
                words.appendChild(el(
                    "div", "p3d-tdet__ready-line",
                    `You v ${opponent}`));
            }
            block.append(disc, words);

            const play = el(
                "button", "b s l p3d-btn p3d-tdet__play",
                "PLAY");
            play.setAttribute?.("aria-label", "Play your match");

            play.type = "button";

            play.addEventListener("click", () => {

                // The SERVER's match id, forwarded. main3d routes
                // this into TournamentSession.enterMatch(), which
                // re-reads and re-validates before readying.
                if (typeof this.onPlayMatch === "function") {

                    this.onPlayMatch(
                        this.myMatch.matchId, this.tournamentId);

                }

            });

            this.playButton = play;

            block.appendChild(play);

            this.youEl.appendChild(block);

            return true;

        }

        // Terminal players say their piece above and are given no
        // pre-match block they will never leave.
        if (this.you.status === "ELIMINATED" ||
            this.you.status === "WITHDRAWN" ||
            this.you.status === "CHAMPION") {
            return false;
        }

        const block = el("div", "p3d-tdet__prematch");

        // ---- STATE B: opponent known, not yet playable ----
        //
        // The bracket has both seats filled but the server has not
        // authorised entry. A real and common state - the match
        // row may not exist yet - and it is said plainly rather
        // than being dressed up as readiness.
        if (opponent) {

            block.appendChild(el(
                "div", "p3d-tdet__prematch-title", "NEXT MATCH"));

            const round = this._roundNameFor(nextRound);

            if (round) {
                block.appendChild(el(
                    "div", "p3d-tdet__prematch-round", round));
            }

            block.appendChild(el(
                "div", "p3d-tdet__prematch-line",
                `vs ${opponent}`));

            block.appendChild(el(
                "div", "p3d-tdet__prematch-wait",
                "Waiting for match readiness…"));

            this.youEl.appendChild(block);

            return true;

        }

        // ---- STATE A: in, with nothing drawn yet ----
        block.appendChild(el(
            "div", "p3d-tdet__prematch-title", "YOU'RE IN"));

        const round = this._roundNameFor(nextRound);

        if (round) {
            block.appendChild(el(
                "div", "p3d-tdet__prematch-round", round));
        }

        // No countdown: the server states no start time, and
        // inventing one for a real-money event would be a lie.
        block.appendChild(el(
            "div", "p3d-tdet__prematch-wait",
            "Waiting for your next match…"));

        this.youEl.appendChild(block);

        return true;

    }

    /** A round number, named against the server's bracket. */
    _roundNameFor(round) {

        const total = this.bracket && this.bracket.rounds
            ? Number(this.bracket.rounds)
            : null;

        if (!total || !Number.isFinite(Number(round))) {
            return null;
        }

        return roundLabel(Number(round), total);

    }

    /**
     * Draws the board through the shared renderer.
     *
     * The renderer owns its own root element, so this hands it the
     * server's data and re-parents the result. Nothing about which
     * bracket is authoritative changed in the split - it is still
     * the one that arrived from the server and it is still only
     * being read.
     */
    _renderBracket() {

        this.bracketView.render({
            bracket: this.bracket,
            players: this.players,
            userId: this._myUserId()
        });
        this._renderBracketList();

    }

    /** FinalBracket stacked rounds, from the same server
     *  bracket the tree reads. Status words are read off the
     *  node (resolved / live) and myMatch (READY) - nothing
     *  about who may play is inferred here. */
    _renderBracketList() {
        const el = (t, c, x) => this._el(t, c, x);
        if (this.listEl && this.listEl.parentNode) {
            this.listEl.parentNode.removeChild(this.listEl);
        }
        this.listEl = null;
        const bracket = this.bracket;
        if (!bracket || !Array.isArray(bracket.matches) ||
                !bracket.matches.length || !this.roundsEl ||
                !this.roundsEl.parentNode) {
            return;
        }
        const total = Number(bracket.rounds) ||
            Math.max(...bracket.matches.map((m) => m.round || 1));
        const me = this._myUserId();
        const name = (id, round, slot) => !id
            ? (round > 1
                ? `Winner of ${roundLabel(round - 1, total)
                    .toLowerCase().replace(/s$/, "")} ${slot}`
                : "Winner to come")
            : id === me ? "You"
            : (this.players.find((pl) => pl.userId === id) || {})
                .username || "Player";
        const list = el("div", "c p3d-tdet__list");
        list.style.minWidth = "0";
        for (let round = 1; round <= total; round += 1) {
            const nodes = bracket.matches
                .filter((m) => m.round === round);
            if (!nodes.length) continue;
            const sec = el("div", "sec");
            sec.appendChild(el("span", "h",
                roundLabel(round, total)));
            const roundWrap = el(
                "div", "c p3d-tdet__list-round");
            roundWrap.appendChild(sec);
            const box = el("div", "lst");
            for (const node of nodes) {
                const mine = me &&
                    (node.playerA === me || node.playerB === me);
                const status = node.resolved ? "DONE"
                    : node.live === true ||
                        node.status === "PLAYING" ||
                        node.status === "IN_PROGRESS" ? "PLAYING"
                    : mine && this.myMatch &&
                        this.myMatch.tournamentMatchId === node.id
                        ? "READY" : "WAITING";
                const row = el("div",
                    "li p3d-tdet__list-row" +
                    (mine ? " me" : ""));
                row.style.minWidth = "0";
                const who = el("span", "f1 nm",
                    `${name(node.playerA, round, 1)} v ${name(node.playerB, round, 2)}`);
                who.style.overflowWrap = "anywhere";
                row.append(who,
                    el("span", "tg k", status));
                box.appendChild(row);
            }
            roundWrap.appendChild(box);
            list.appendChild(roundWrap);
        }
        this.listEl = list;
        if (typeof this.roundsEl.parentNode.insertBefore ===
                "function") {
            this.roundsEl.parentNode.insertBefore(
                list, this.roundsEl.nextSibling);
        } else {
            this.roundsEl.parentNode.appendChild(list);
        }
        this.roundsEl.style.display = "none";
    }

}
