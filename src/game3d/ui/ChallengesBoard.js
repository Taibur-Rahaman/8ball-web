import { formatUsdt, UNITS_PER_USDT } from "../../shared/money.js";
import {
    modePrizeUnits, platformFeePercentText, STAKE_TIERS
} from "../../match/StakeConfig.js";

// Step426A (issue 5): design subheadings carry the full
// venue name ("Downtown London", "Tokyo Lantern Hall"),
// not the server's short tier word. Entry fee is the key;
// an unmatched fee keeps the server tier word.
export function challengeVenueName(challenge) {
    const tier = STAKE_TIERS.find((t) =>
        t.entryFeeUnits === challenge?.entryFeeUnits);
    if (!tier) return challenge?.tier || "";
    return tier.name.toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase());
}
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";
import { tabUid, paintTab, wireTabKeys, wireTabPanel, addTabIndicator } from "./tablist.js";

// =====================================================// CHALLENGES BOARD
// =====================================================//
// The lobby's challenge board (plan §3): open challenges with
// creator, tier, entry, slots filled, time left and a Join
// button; a throw-a-challenge form; and MY CHALLENGES, where a
// finished challenge shows its result and a REMATCH button,
// under the player's server-computed challenge record
// (played / won / lost / win rate / streaks, plan P4 -
// GET /api/challenges/mine `stats` + per-row `result`).
//
// Same contract as TournamentLobbyView: .element, .mount(),
// .refresh() (always from the server, never a cache - a
// challenge that filled two seconds ago must not still offer
// a Join button), .backButton.
//
// ---- GLOBAL CHAT HOOK (parallel workstream - DO NOT BUILD
// CHAT HERE) ----
// Challenge cards also belong in Global Chat (plan §2/§3).
// That is a separate agent's work and this file must not
// touch any chat file. The hook is onChallengePosted, wired
// by main3d when chat lands: it receives the SERVER's
// challenge object after a successful create or join, and
// the chat side posts it as a card. Until it is wired it is
// null and this board is the only place challenges appear.
// Search for CHAT-HOOK to find both call sites.

const STYLE_ID = "p3d-challenges-style";

const CSS = `
/* Step 293 (2026-12-22): dead chal status removed; provably selector-only in production, no dynamic construction. */
.p3d-chal__grid { display: grid; gap: 10px; margin-top: 12px; }
.p3d-chal__card { border: 1px solid var(--arena-line, #2a2a2a);
    border-radius: 10px; padding: 12px; }
.p3d-chal__title { font-weight: 700; letter-spacing: .04em; }
.p3d-chal__meta { opacity: .85; font-size: 13px; margin-top: 4px; }
.p3d-chal__row { display: flex; gap: 8px; margin-top: 10px;
    flex-wrap: wrap; align-items: center; }
.p3d-chal__form { display: flex; gap: 8px; margin-top: 12px;
    flex-wrap: wrap; align-items: center; }
.p3d-chal__form select, .p3d-chal__form input {
    padding: 8px; border-radius: 8px; }
.p3d-chal__section { font-weight: 700; margin-top: 18px;
    letter-spacing: .04em; }

/* Wave 26 B14: prototype challenges page. */
.px.p3d-tour { display:flex; flex-direction:column; }
.px:not(.P) .pst { display:none; }
.px.p3d-tour .p3d-over__card { width:100%; max-width:none; height:100%; max-height:none; padding:0; border:0; border-radius:0; background:transparent; box-shadow:none; display:flex; flex-direction:column; overflow:hidden; }
.px .p3d-chal__grid { display:grid; gap:1em; margin:0; grid-template-columns:repeat(auto-fill,minmax(25em,1fr)); }
.px .p3d-chal__card { border:0; border-radius:0; padding:1.2em; }
.px .p3d-chal__title { font:800 1.6em/1 var(--fc); text-transform:uppercase; letter-spacing:.03em; }
.px .p3d-chal__meta { font:600 max(11px,1.15em)/1.35 var(--fb); color:var(--mu); opacity:1; margin:0; }
.px .p3d-chal__row { display:flex; gap:.8em; margin:0; flex-wrap:wrap; align-items:center; justify-content:space-between; }
.px .p3d-chal__form { display:flex; gap:.6em; margin:0; flex-wrap:wrap; align-items:center; }
.px .p3d-chal__form select, .px .p3d-chal__form input { height:4em; padding:0 1.1em; background:#070a07; border:1px solid var(--ln); border-radius:2px; font:600 1.4em var(--fb); color:var(--tx); }
.px .p3d-chal__section { font:700 max(11px,1.15em)/1 var(--fc); letter-spacing:.08em; text-transform:uppercase; color:var(--mu); margin:0; }
.px .p3d-tour__status { font:600 max(11px,1.2em)/1.4 var(--fb); color:var(--mu); margin:0; min-height:0; }
.px .p3d-btn { min-height:max(41px,3.2em); padding:0 1em; font:800 1.35em/1 var(--fc); letter-spacing:.05em; text-transform:uppercase; border-radius:0; clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em); }

/* Wave 27 B: challenge flow states (new / sent-waiting /
   incoming / accepted), merged prototype §5. */
.px .p3d-chal__flow { display:flex; flex-direction:column; gap:1em; }
.px .p3d-chal__flow:empty { display:none; }
.px .p3d-chal__flowcard { display:flex; flex-direction:column;
    gap:.8em; padding:1.2em; }
.px .p3d-chal__steps { display:flex; gap:.6em; flex-wrap:wrap; }
.px .p3d-chal__step { display:flex; align-items:center; gap:.5em;
    font:700 max(11px,1.2em)/1 var(--fc); letter-spacing:.05em;
    text-transform:uppercase; color:var(--mu); }
.px .p3d-chal__step .n { width:1.9em; height:1.9em; display:grid;
    place-items:center; border:1px solid var(--ln);
    clip-path:polygon(.35em 0,100% 0,100% calc(100% - .35em),
        calc(100% - .35em) 100%,0 100%,0 .35em); }
.px .p3d-chal__step.done { color:var(--li); }
.px .p3d-chal__step.done .n { background:var(--li); color:var(--ink);
    border-color:var(--li); }
.px .p3d-chal__step.cur { color:var(--tx); }
.px .p3d-chal__step.cur .n { border-color:var(--li); color:var(--li); }
.px .p3d-chal__countdown { font:800 1.7em/1 var(--fc);
    color:var(--li); font-variant-numeric:tabular-nums; }
.px .p3d-chal__summary { flex-basis:100%; }
.px .p3d-chal__stats { font:600 max(11px,1.15em)/1.35 var(--fb);
    color:var(--mu); }
.px .p3d-chal__stats:empty { display:none; }
.px .p3d-chal__result { font:800 max(11px,1.2em)/1 var(--fc);
    letter-spacing:.05em; }
.px .p3d-chal__result.won { color:var(--li); }
.px .p3d-chal__result.lost { color:var(--mu); }

/* Step 328 Batch C: design density - FOR YOU card compact, SENT
   as a row, OPEN BOARD + throw-a-challenge above the fold (was:
   two full money cards pushing both below it), rounded
   green-black, lime #c6ff5a, capped two-column desktop.
   Screen-scoped (.b328-chal); every figure/button unchanged. */
.px.b328-chal .pbd { gap:10px; padding:12px 14px 30px; }
.px.b328-chal .p3d-chal__flow { gap:8px; }
.px.b328-chal .p3d-chal__flowcard { gap:8px; padding:12px;
    border-radius:16px; clip-path:none; background:#161f16;
    border:1px solid rgba(198,255,90,.45); }
.px.b328-chal .p3d-chal__flowcard::before { display:none; }
.px.b328-chal .p3d-chal__flowcard .c.f1 { gap:2px; }
.px.b328-chal .p3d-chal__flowcard .lb { font-size:11px; }
.px.b328-chal .p3d-chal__flowcard .h { font-size:19px; }
.px.b328-chal .p3d-chal__flowcard .t { font-size:12.5px;
    line-height:1.35; margin:0; }
.px.b328-chal .p3d-chal__countdown { font-size:22px; color:#f7d250; }
.px.b328-chal .p3d-chal__flowcard > .cut.pad.c { display:grid;
    grid-template-columns:repeat(4, minmax(0,1fr)); gap:6px;
    padding:8px 10px; border-radius:12px; clip-path:none;
    background:#0d120d; border:1px solid rgba(237,239,232,.09); }
.px.b328-chal .p3d-chal__flowcard > .cut.pad.c::before {
    display:none; }
.px.b328-chal .p3d-chal__flowcard .kv { flex-direction:column;
    align-items:flex-start; gap:2px; padding:0; border:0; }
.px.b328-chal .p3d-chal__flowcard .kv .t { font-size:11px;
    line-height:1.2; }
.px.b328-chal .p3d-chal__flowcard .kv .h { font-size:15px;
    color:#f7d250; white-space:nowrap; }
.px.b328-chal .p3d-chal__steps { gap:12px; }
.px.b328-chal .p3d-chal__step { font-size:11px; gap:5px; }
.px.b328-chal .p3d-chal__step .n { width:20px; height:20px;
    border-radius:50%; clip-path:none; font-size:11px; }
.px.b328-chal .p3d-chal__flowcard > .r.wr { gap:8px;
    flex-wrap:nowrap; }
.px.b328-chal .p3d-chal__flowcard > .r.wr .b { flex:1 1 0;
    min-height:44px; padding:0 10px; font-size:13px;
    border-radius:11px; clip-path:none; white-space:normal; }
.px.b328-chal .p3d-chal__flowcard > .r.wr .b::before {
    display:none; }
.px.b328-chal .p3d-chal__flowcard > .r.wr .b.l {
    background:#c6ff5a; color:#0b0f05; }
.px.b328-chal .p3d-chal__flowcard > .r.wr .b.q {
    background:#20291a; color:#eef1e8; }
/* SENT is a row in the design, not a second money card: its
   stake figures stay in the DOM (and in the throw summary). */
.px.b328-chal [data-flow-state="waiting"] > .cut.pad.c,
.px.b328-chal [data-flow-state="waiting"] > p { display:none; }
.px.b328-chal [data-flow-state="waiting"] { display:grid;
    grid-template-columns:minmax(0,1fr) auto; column-gap:12px;
    align-items:center; }
.px.b328-chal [data-flow-state="waiting"] > .r.sb {
    grid-column:1; grid-row:1; min-width:0; }
/* Design SENT row: state is in the title + countdown; the
   step tracker returns where there is room (below). */
.px.b328-chal [data-flow-state="waiting"] .p3d-chal__steps {
    display:none; }
.px.b328-chal [data-flow-state="waiting"] > .r.wr {
    grid-column:2; grid-row:1; }
@media (min-width:700px) {
    .px.b328-chal [data-flow-state="waiting"] .p3d-chal__steps {
        display:flex; grid-column:1; grid-row:2; }
    .px.b328-chal [data-flow-state="waiting"] > .r.wr {
        grid-row:1 / span 2; }
}
/* Step341 Waiting (FinalWaiting): title/countdown never overlap
   at 390px; entrance motion, reduced-motion off below. */
.px.b328-chal [data-flow-state="waiting"] > .r.sb { flex-wrap:wrap;
    row-gap:2px; }
.px.b328-chal [data-flow-state="waiting"] .h { min-width:0;
    white-space:normal; overflow-wrap:anywhere; }
.px.b328-chal [data-flow-state="waiting"] .c.f1 { min-width:0; flex:1 1 auto; }
.px.b328-chal [data-flow-state="waiting"] > .r.sb { gap:10px; }
.px.b328-chal [data-flow-state="waiting"] { grid-template-columns:minmax(0,1fr); }
.px.b328-chal [data-flow-state="waiting"] > .r.wr { grid-column:1; grid-row:2; margin-top:8px; }
.px.b328-chal [data-flow-state="waiting"] > .r.sb { grid-row:1; min-height:56px; align-items:flex-start; }
.px.b328-chal .p3d-chal__flowcard { animation:p3d341-chal-in .22s ease both; }
@keyframes p3d341-chal-in { from { opacity:0; transform:translateY(8px); } }
@media (prefers-reduced-motion: reduce) {
  .px.b328-chal .p3d-chal__flowcard { animation:none !important; } }
.px.b328-chal [data-flow-state="waiting"] > .r.wr .b {
    flex:none; padding:0 16px; }
.px.b328-chal .pn.on { gap:9px; }
.px.b328-chal .p3d-chal__section { font-size:13px;
    letter-spacing:.09em; color:#eef1e8; }
.px.b328-chal .p3d-chal__grid { display:flex; flex-direction:column;
    gap:7px; }
.px.b328-chal .p3d-chal__card { display:grid; column-gap:12px;
    row-gap:2px; align-items:center;
    grid-template-columns:minmax(0,1fr) auto;
    grid-template-areas:"t b" "m b";
    padding:10px 12px; border-radius:14px; clip-path:none;
    background:#161f16; border:1px solid rgba(237,239,232,.09);
    min-height:62px; }
.px.b328-chal .p3d-chal__card::before { display:none; }
.px.b328-chal .p3d-chal__title { grid-area:t; font-size:16px; }
.px.b328-chal .p3d-chal__meta { grid-area:m; font-size:12.5px;
    line-height:1.3; }
.px.b328-chal .p3d-chal__card > .r.sb:not(.p3d-chal__row) {
    display:none; }
.px.b328-chal .p3d-chal__row { grid-area:b; gap:7px;
    flex-wrap:nowrap; }
.px.b328-chal .p3d-chal__row .b { min-height:42px; padding:0 16px;
    font-size:13px; border-radius:11px; clip-path:none; }
.px.b328-chal .p3d-chal__row .b::before { display:none; }
.px.b328-chal .p3d-chal__row .b.l { background:#c6ff5a;
    color:#0b0f05; }
.px.b328-chal .p3d-chal__form { gap:7px; padding:10px;
    border-radius:14px; clip-path:none; background:#0d120d;
    border:1px solid rgba(237,239,232,.1); }
.px.b328-chal .p3d-chal__form::before { display:none; }
.px.b328-chal .p3d-chal__form select,
.px.b328-chal .p3d-chal__form input { height:42px; flex:1 1 104px;
    min-width:0; padding:0 10px; border-radius:10px;
    font-size:13px; background:#161f16; }
/* Step436A: keyboard focus was invisible on the new-
   challenge select/input (outline none, no shadow). */
.px.b328-chal .p3d-chal__form select:focus-visible,
.px.b328-chal .p3d-chal__form input:focus-visible {
    outline:2px solid #c6ff5a; outline-offset:1px;
    border-color:#c6ff5a; }
.px.b328-chal .p3d-chal__form .b { flex:1 1 150px;
    min-height:44px; padding:0 14px; font-size:14px;
    border-radius:11px; clip-path:none; background:#c6ff5a;
    color:#0b0f05; }
.px.b328-chal .p3d-chal__form .b::before { display:none; }
.px.b328-chal .p3d-chal__summary { font-size:12px; line-height:1.35; }
.px.b328-chal .pn > .cut.gd { padding:10px 12px; border-radius:14px;
    clip-path:none; background:#161f16;
    border:1px solid rgba(247,210,80,.35); gap:10px;
    align-items:center; }
.px.b328-chal .pn > .cut.gd::before { display:none; }
.px.b328-chal .pn > .cut.gd .h { font-size:16px; }
.px.b328-chal .pn > .cut.gd .t { font-size:12.5px; line-height:1.35; }
.px.b328-chal .pn > .cut.gd .b { min-height:40px; padding:0 14px;
    font-size:13px; border-radius:11px; clip-path:none;
    background:#c6ff5a; color:#0b0f05; }
.px.b328-chal .pn > .cut.gd .b::before { display:none; }
.px.b328-chal .gd2 { gap:7px; }
.px.b328-chal .gd2 .st { padding:8px 10px; border-radius:12px;
    background:#161f16; gap:8px; align-items:center; }
.px.b328-chal .gd2 .st .lb { font-size:11px; }
.px.b328-chal .gd2 .st .am { font-size:15px; }
.px.b328-chal .sg { gap:5px; }
.px.b328-chal .sg button { min-height:38px; padding:0 11px;
    font-size:12.5px; border-radius:999px; clip-path:none;
    background:#161f16; border:1px solid rgba(237,239,232,.14);
    color:#a9b2a2; }
.px.b328-chal .sg button::before { display:none; }
.px.b328-chal .sg button.on { background:#c6ff5a; color:#0b0f05;
    border-color:#c6ff5a; }
@media (min-width:700px) {
    /* Phone-landscape design: FOR YOU/SENT left, OPEN BOARD +
       NEW CHALLENGE right, capped width. */
    .px.b328-chal .pbd { display:grid; width:100%;
        max-width:980px; margin-inline:auto;
        grid-template-columns:1fr 1fr; align-items:start;
        padding:14px 18px 30px; }
    .px.b328-chal .pbd > .p3d-tour__status { grid-column:1 / -1; }
    .px.b328-chal .p3d-chal__grid {
        grid-template-columns:none; }
}

/* Step 339 Social (FinalChallengesP/L): open-board rows
   carry the creator name when the payload has one (design
   row = name+rating, venue/entry/win, time, PLAY); JOIN
   label kept (board contract/tests). Entrance rise. */
.px.b328-chal .p3d-chal__card{animation:s339rise3 .35s ease both}
@keyframes s339rise3{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.px.b328-chal *{animation:none!important;transition:none!important}}

/* Step353 batch3 (FinalChallengesP/L): FOR YOU/SENT section
   labels, disc+rating+win open rows, PLAY, NEW CHALLENGE
   pinned above the tab bar, labels 10-11px. */
.px.b328-chal .p3d-chal__section{font-size:11px;letter-spacing:.1em;color:#a9b2a2}
.px.b328-chal .p3d-chal__flowlabel{font:800 11px/1 var(--fc);letter-spacing:.1em;color:#a9b2a2;text-transform:uppercase}
.px.b328-chal .p3d-chal__disc{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;font:800 14px var(--fc);background:radial-gradient(circle at 35% 30%,#2b3a22,#0d120d 72%);border:1px solid rgba(198,255,90,.4);flex:none}
.px.b328-chal .p3d-chal__card{grid-template-columns:32px minmax(0,1fr) auto;grid-template-areas:"d t b" "d m b"}
.px.b328-chal .p3d-chal__disc{grid-area:d}
.px.b328-chal .p3d-chal__title{font-size:14.5px;text-transform:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.px.b328-chal .p3d-chal__new{position:sticky;bottom:82px;z-index:4;width:100%;min-height:52px;border-radius:14px;clip-path:none;background:#c6ff5a;color:#0b0f05;font:800 18px var(--fc);letter-spacing:.06em}
.px.b328-chal .p3d-chal__new::before{display:none}
@media (min-width:700px) and (max-height:560px){.px.b328-chal .p3d-chal__new{bottom:58px}}

.px.b328-chal .p3d-chal__flowcard>p{display:none}
.px.b328-chal .p3d-chal__flowcard .h{font-size:16px}
.px.b328-chal .p3d-chal__new{box-shadow:0 -8px 24px rgba(0,0,0,.55)}
/* Step355A round2b: NEW CHALLENGE fixed above tab bar -
   sticky in-flow painted it over the first open row. */
.px.b328-chal .p3d-chal__new{position:fixed;left:16px;right:16px;
/* Step355A round2c: L/W grid placement flow left, open right. */
@media (min-width:700px){
 .px.b328-chal .pbd>.p3d-tour__status{grid-column:1/-1;grid-row:1}
 .px.b328-chal .p3d-chal__flow{grid-column:1;grid-row:2}
 .px.b328-chal .pn.on{grid-column:2;grid-row:2}
}

 bottom:82px;width:auto;z-index:6}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__new{bottom:58px;left:auto;width:min(401px,46vw)}
}
@media (min-width:1100px){
 .px.b328-chal .p3d-chal__new{left:clamp(16px,3vw,48px);
  right:clamp(16px,3vw,48px);bottom:82px;width:auto}
}


/* Step355A playflow round2 (FinalChallengesP/L): reserve
   the live CurrencyHud top-bar slot (71 P / 54 L - it was
   painting over back/title), title at design y85, tabs
   compact in the title row, FOR YOU card without the
   money grid (entry/win ride the meta line, full figures
   on the Incoming page), SENT row, open rows 60px pitch,
   NEW CHALLENGE clear of the rows it used to cover. */
.px.b328-chal .pt{padding:85px 16px 0;align-items:flex-start;gap:12px}
.px.b328-chal .pt .h{font-size:28px;line-height:1.21}
.px.b328-chal .pt .wm{display:none}
.px.b328-chal .pst{display:none}
.px.b328-chal .pt .tb{margin-left:auto;display:flex;gap:6px}
.px.b328-chal .p3d-chal__tab{min-height:36px;padding:0 14px;
 border-radius:999px;font-size:13px}
.px.b328-chal .pbd{padding:2px 16px 170px;gap:8px}
.px.b328-chal .p3d-chal__flowcard{padding:14px;gap:10px}
.px.b328-chal .p3d-chal__flowcard .lb.lm{display:none}
.px.b328-chal .p3d-chal__flowcard>.cut.pad.c{display:none}
.px.b328-chal .p3d-chal__flowcard .h{font-size:15px;
 text-transform:none;font-family:var(--fb);font-weight:700}
.px.b328-chal .p3d-chal__countdown{font-size:14px}
.px.b328-chal .p3d-chal__flowcard .r .lb{font-size:11px}
.px.b328-chal [data-flow-state="waiting"]>.r.sb{min-height:0}
.px.b328-chal [data-flow-state="waiting"]> .r.wr{margin-top:0}
.px.b328-chal .p3d-chal__card{min-height:60px;padding:8px 12px}
/* Step431A: design meta wraps (venue/entry/win + expiry
   were ellipsised away at 420px). */
.px.b328-chal .p3d-chal__meta{white-space:normal;overflow:visible;
 text-overflow:clip;line-height:1.3;overflow-wrap:anywhere}
.px.b328-chal .p3d-chal__flowcard .t.sm{white-space:normal!important;
 overflow:visible!important;text-overflow:clip!important;
 overflow-wrap:anywhere;min-width:0}
.px.b328-chal .p3d-chal__grid{gap:8px}
.px.b328-chal .pn.on{gap:8px}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .pt{padding:54px 14px 0}
 .px.b328-chal .pt .h{font-size:24px;line-height:1}
 .px.b328-chal .bk{width:38px;height:38px;min-height:38px}
 .px.b328-chal .pbd{grid-template-columns:1fr 1fr;gap:8px 14px;
  padding:8px 14px 90px;max-width:none}
 .px.b328-chal .p3d-chal__flow{grid-column:1}
 .px.b328-chal .pn.on{grid-column:2;grid-row:2}
 .px.b328-chal .p3d-chal__new{grid-column:2}
}
@media (min-width:1100px){
 .px.b328-chal .pbd{max-width:none;padding-inline:clamp(16px,3vw,48px)}
 .px.b328-chal .pt{padding-inline:clamp(16px,3vw,48px)}
}

/* Step357 pixel round3 (FinalChallengesP/L): no back
   (tab page), filled discs, flow cards disc+name/meta+
   timer, open rows entry/win right + dark PLAY, slim
   compose form. */
.px.b328-chal .pt button.bk{display:none!important}
.px.b328-chal .pt{padding-left:16px}
.px.b328-chal .p3d-chal__disc{background:radial-gradient(circle at 35% 30%,#ffe98a,#f7d250 72%);color:#0b0f05;border:1px solid rgba(255,255,255,.6);width:40px;height:40px;font-size:17px}
.px.b328-chal .p3d-chal__flowcard .r.sb{flex-wrap:nowrap;align-items:flex-start}
.px.b328-chal .p3d-chal__flowcard .p3d-chal__disc{margin-right:12px}
.px.b328-chal .p3d-chal__countdown{color:#f7d250;font-weight:800;white-space:nowrap}
.px.b328-chal .p3d-chal__countdown::before{content:"⏱ "}
.px.b328-chal .p3d-chal__flowcard .r .lb{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.px.b328-chal .p3d-chal__flowcard .r.wr .b{flex:1 1 0;min-height:44px;border-radius:12px;clip-path:none}
.px.b328-chal .p3d-chal__flowcard .r.wr .b.d{flex:0 1 auto;background:none;border:1px solid rgba(255,122,122,.5);color:#ff9a9a}
.px.b328-chal .p3d-chal__card{grid-template-columns:40px minmax(0,1fr) auto auto;grid-template-areas:"d t money b" "d m money b";align-items:center;column-gap:10px}
.px.b328-chal .p3d-chal__money{grid-area:money;display:flex;flex-direction:column;align-items:flex-end;gap:1px}
.px.b328-chal .p3d-chal__money b{font:800 14px var(--fb);color:#f7d250;white-space:nowrap}
.px.b328-chal .p3d-chal__money span{font:600 11.5px var(--fb);color:#a9b2a2;white-space:nowrap}
.px.b328-chal .p3d-chal__card .p3d-chal__row{grid-area:b}
.px.b328-chal .p3d-chal__card .p3d-chal__row .b.l{background:#161f16;border:1px solid #3a4a33;color:#eef1e8;clip-path:none;border-radius:12px;min-width:58px;min-height:44px}
.px.b328-chal .p3d-chal__card .p3d-chal__row .b.l::before{display:none}
.px.b328-chal .p3d-chal__form{padding:10px 12px}
.px.b328-chal .p3d-chal__card>.r.sb:not(.p3d-chal__row){display:none}


/* Step358 pixel round4 (FinalChallengesP/L): L grid
   columns minmax(0,1fr) + children min-width:0 - open
   board overflowed to x1083, PLAY off-screen, flow
   column crushed to 202px. P flow meta one line. */
.px.b328-chal .p3d-chal__flowcard .t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (min-width:700px){
 .px.b328-chal .pbd{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
 .px.b328-chal .pbd>*{min-width:0}
 .px.b328-chal .pn.on,.px.b328-chal .p3d-chal__flow{min-width:0}
 .px.b328-chal .p3d-chal__card{min-width:0}
}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .pbd{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
 .px.b328-chal .p3d-chal__flowcard{padding:11px 13px;gap:8px}
 .px.b328-chal .p3d-chal__card{min-height:56px;padding:7px 11px}
}

/* Step359 round5: L NEW CHALLENGE fixed button overlapped
   open-board row + nav; reserve foot space in scroll. */
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .pbd{padding-bottom:128px}
}

/* Step385A play-flow (FinalChallenges vs tokens):
   section label lime 11/700 ls1.76 Barlow (was muted
   condensed ls1.1), DECLINE/ACCEPT/PLAY 18/15/800
   ls1.08/.9 r14 token gradients+shadows (were 13/800
   r12 flat shadow), NEW CHALLENGE 800 + lime shadow.
   OPEN/MINE tabs, ACCEPT amount, expiry kept. */
.px.b328-chal .p3d-chal__flowlabel{font:700 11px Barlow,sans-serif;letter-spacing:1.76px;color:#C6FF5A}
.px.b328-chal .p3d-btn{font-size:18px;font-weight:800;letter-spacing:1.08px;border-radius:14px;transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.px.b328-chal .p3d-btn:active{transform:scale(.96);transition-duration:.06s}
.px.b328-chal .p3d-btn.l{background:linear-gradient(180deg,#D9FF8C 0%,#C6FF5A 45%,#A6E23A 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 4px 0 #5E8A1C,0 12px 20px rgba(198,255,90,.14);color:#070a07}
.px.b328-chal .p3d-btn.q,.px.b328-chal .p3d-btn.s.l{background:linear-gradient(180deg,#182118 0%,#0E140E 100%);border:1px solid #2F3F2F;box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 3px 0 #040604;color:#EEF1E8}
.px.b328-chal .p3d-btn.s{font-size:15px;letter-spacing:.9px}
.px.b328-chal .p3d-chal__new{font-weight:800;background:linear-gradient(180deg,#D9FF8C 0%,#C6FF5A 45%,#A6E23A 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 4px 0 #5E8A1C,0 12px 20px rgba(198,255,90,.14);border-radius:14px}
/* Step421B1 (FinalChallengesP/L): own 8BALLX/balance
   header; title no longer reserves the HUD slot; L CTA
   sits clear above the dock; form submit dark. */
.px.b328-chal .p3d-chal__topbar{display:flex;align-items:center;gap:10px;min-height:71px;padding:14px 16px 11px;box-sizing:border-box;flex:none}
.px.b328-chal .p3d-chal__brand{font:italic 800 24px/1.2 var(--fc);color:var(--tx)}
.px.b328-chal .p3d-chal__brand-x{color:#c6ff5a}
.px.b328-chal .p3d-chal__bal{display:flex;align-items:center;min-height:46px;padding:0 8px 0 15px;border:1px solid #5a4c16;border-radius:22px;background:#1a1608;color:#f7d250;font:700 15px/1 var(--fb);cursor:pointer}
.px.b328-chal .p3d-chal__bal::after{content:"+";width:30px;height:30px;margin-left:8px;border:1.5px solid #8a7428;border-radius:50%;display:grid;place-items:center;font-size:18px}
.px.b328-chal .p3d-chal__bell{width:46px;height:46px;flex:none;display:grid;place-items:center;border:1px solid #283528;border-radius:12px;background:rgba(237,239,232,.04);color:#eef1e8;font-size:20px;cursor:pointer}
.px.b328-chal .pt{padding-top:6px}
.px.b328-chal .p3d-chal__form .b.p3d-chal__post{background:linear-gradient(180deg,#182118,#0e140e);color:#eef1e8;border:1px solid #2f3f2f}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__topbar{min-height:54px;padding:4px 14px}
 .px.b328-chal .p3d-chal__bal{min-height:44px}
 .px.b328-chal .p3d-chal__bell{width:44px;height:44px}
 .px.b328-chal .pt{padding-top:2px}
 .px.b328-chal .p3d-chal__new{bottom:84px;right:16px}
 .px.b328-chal .pbd{padding-bottom:156px}
 .px.b328-chal .p3d-chal__new{width:min(320px,38vw);min-height:48px}
}
/* Step421B1 loop: portrait CTA clears dock + form. */
.px.b328-chal .pbd{padding-bottom:150px}
/* Step434C cycle8: L fixed NEW CHALLENGE covered the 3rd
   open-board row at first paint (912x420 harness). Compact
   L pitch + CTA 44/bottom76 so 3 rows sit whole above it;
   scroll-end reserve kept. */
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__topbar{min-height:50px;padding:2px 14px}
 .px.b328-chal .pt{padding-top:0}
 .px.b328-chal .pbd{padding-top:4px;gap:6px}
 .px.b328-chal .pn.on{gap:6px}
 .px.b328-chal .p3d-chal__grid{gap:6px}
 .px.b328-chal .p3d-chal__card{min-height:52px;padding:5px 11px}
 .px.b328-chal .p3d-chal__new{bottom:76px;min-height:44px}
 .px.b328-chal .p3d-chal__disc{width:34px;height:34px;font-size:15px}
 .px.b328-chal .p3d-chal__title{font-size:13.5px;line-height:1.15}
 .px.b328-chal .p3d-chal__meta{font-size:12px;line-height:1.15}
 .px.b328-chal .p3d-chal__card .p3d-chal__row .b.l{min-height:40px}
 .px.b328-chal .p3d-chal__flowcard{padding:9px 12px;gap:7px}
 .px.b328-chal .p3d-chal__topbar{min-height:46px}
 .px.b328-chal .p3d-chal__tab{min-height:30px}
 .px.b328-chal .pbd{padding-top:2px}
 .px.b328-chal .p3d-chal__grid{gap:5px}
 .px.b328-chal .p3d-chal__card{min-height:48px;padding:4px 10px}
 .px.b328-chal .p3d-chal__new{bottom:66px;min-height:40px}
 .px.b328-chal .pn.on{gap:4px}
}
/* Step435A cycle9: at >=700px the step tracker and the
   CANCEL row both landed in grid row 2 of the single-column
   SENT card, painting Sent/Waiting/Accepted over CANCEL.
   Tracker goes below the button row; L tabs back to 36px
   tap height (was 31.2px). */
@media (min-width:700px){
 .px.b328-chal [data-flow-state="waiting"]>.r.wr:not(.sb){
  grid-column:1;grid-row:2}
 .px.b328-chal [data-flow-state="waiting"] .p3d-chal__steps{
  grid-column:1;grid-row:3;margin-top:8px}
}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__tab{min-height:36px}
}
/* Step441A cycle12: L meta wrapped to 2 lines, pushing the
   3rd open-board row under fixed NEW CHALLENGE and CANCEL
   under the tab bar. Design meta is one line; ellipsise. */
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__meta{white-space:nowrap;
  overflow:hidden;text-overflow:ellipsis}
 .px.b328-chal .p3d-chal__card{min-height:44px}
}

/* Step441C cycle12: L fixed NEW CHALLENGE still painted
   over the 3rd open-board row and SENT CANCEL sat under
   the tab bar at first paint (912x420). Compact L pitch
   further: 3 board rows whole above the CTA, CANCEL
   whole above the tab bar; scroll reserve kept. */
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__topbar{min-height:42px}
 .px.b328-chal .p3d-chal__section{font-size:11px}
 .px.b328-chal .p3d-chal__card{min-height:44px;
  padding:3px 10px}
 .px.b328-chal .p3d-chal__disc{width:30px;height:30px;
  font-size:13px}
 .px.b328-chal .p3d-chal__title{font-size:12.5px}
 .px.b328-chal .p3d-chal__meta{font-size:11px}
 .px.b328-chal .p3d-chal__card .p3d-chal__row .b.l{
  min-height:36px}
 .px.b328-chal .p3d-chal__flowcard{padding:7px 11px;
  gap:5px}
 .px.b328-chal .p3d-chal__new{bottom:62px;min-height:38px}
 .px.b328-chal .pbd{gap:4px}
 .px.b328-chal .pn.on{gap:3px}
}
/* Step442A cycle13: L stake summary peeked out from under
   fixed NEW CHALLENGE ("New challenge. S" + rest covered).
   Summary stays in portrait; L form + CTA carry the stake. */
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__summary{display:none}}

/* Step442C cycle13: L board meta ellipsised the time
   left (\"4:11...\") and fixed NEW CHALLENGE painted over
   the practice note (full) / King card (empty) at first
   paint. Narrow disc/money/PLAY columns so meta fits
   whole; compact L form/King pitch so note + King clear
   the CTA. Money gates unchanged. */
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__card{
  grid-template-columns:32px minmax(0,1fr) auto auto;
  column-gap:6px}
 .px.b328-chal .p3d-chal__meta{font-size:11px}
 .px.b328-chal .p3d-chal__card .p3d-chal__row .b.l{
  min-width:50px;padding:0 8px}
 .px.b328-chal .p3d-chal__form{padding:6px 10px;gap:6px}
 .px.b328-chal .p3d-chal__form select,
 .px.b328-chal .p3d-chal__form input{height:36px}
 .px.b328-chal .p3d-chal__form .b{min-height:36px}
 .px.b328-chal .p3d-chal__summary{font-size:11px}
}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__meta{font-size:11px}
 .px.b328-chal .p3d-chal__card{padding:3px 8px}
 .px.b328-chal .p3d-chal__money b{font-size:13px}
 .px.b328-chal .p3d-chal__money span{font-size:11px}
 .px.b328-chal .p3d-chal__summary{white-space:normal;
  overflow:visible;text-overflow:clip;line-height:1.25}
 .px.b328-chal .p3d-chal__form select,
 .px.b328-chal .p3d-chal__form input{height:32px}
 .px.b328-chal .p3d-chal__form .b{min-height:32px}
 .px.b328-chal .p3d-chal__king{padding:7px 11px;gap:8px}
 .px.b328-chal .p3d-chal__king .b{min-height:34px}
 .px.b328-chal .p3d-chal__new{bottom:58px;min-height:34px}
}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__meta{letter-spacing:-.02em}
 .px.b328-chal .p3d-chal__card{min-height:42px}
 .px.b328-chal .p3d-chal__grid{gap:4px}
 .px.b328-chal .pn.on{gap:2px}
 .px.b328-chal .emp{padding:6px 10px;gap:2px}
 .px.b328-chal .p3d-chal__form{padding:5px 10px}
 .px.b328-chal .p3d-chal__summary{line-height:1.15}
 .px.b328-chal .p3d-chal__king{padding:5px 11px}
 .px.b328-chal .p3d-chal__king .t{font-size:11px;
  line-height:1.25}
}
/* Step443A cycle14: merged A+C left King title peeking
   left of fixed NEW CHALLENGE (button covered) at L first
   paint, CTA shrunk to 34px. King starts below the fold
   (scroll reveals, reserve kept); CTA back to 44 tap. */
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__king{margin-top:64px}
 .px.b328-chal .p3d-chal__new{min-height:44px}
}
/* Step444A cycle15: L post-challenge row (select/fee/
   POST) was 32px - smallest tap row on the page. 40px;
   summary hidden L + King below fold, NEW fixed, so
   nothing below is pushed into the CTA/dock. */
@media (orientation:landscape) and (max-height:560px){
 .px.b328-chal .p3d-chal__form select,
 .px.b328-chal .p3d-chal__form input{height:40px}
 .px.b328-chal .p3d-chal__form .b{min-height:40px}
}
/* Step446A (Sir 21:21 items 1-5): selection animates in
   place (no full-board rebuild flash), wallet + is a real
   centred deposit button (was a ::after text glyph, ink
   ~2px left of its circle), bell/deposit always respond. */
.px.b328-chal .p3d-chal__bal::after{content:none}
.px.b328-chal .p3d-chal__bal{gap:8px;padding:0 8px 0 15px}
.px.b328-chal .p3d-chal__bal-main{display:flex;align-items:center;
 min-height:44px;padding:0;color:inherit;font:inherit;cursor:pointer}
/* Step449A: deposit tap 30 -> 36px (plus stays grid-centred). */
.px.b328-chal .p3d-chal__deposit{width:36px;height:36px;flex:none;
 display:grid;place-items:center;border:1.5px solid #8a7428;
 border-radius:50%;background:none;color:#f7d250;cursor:pointer;
 padding:0;transition:transform .15s ease,background .15s ease}
.px.b328-chal .p3d-chal__deposit svg{display:block}
.px.b328-chal .p3d-chal__deposit:active,
.px.b328-chal .p3d-chal__bell:active{transform:scale(.93)}
.px.b328-chal .p3d-chal__bell{transition:transform .15s ease,
 background .15s ease}
.px.b328-chal .p3d-chal__bell svg{display:block;pointer-events:none}
.px.b328-chal .pn.on{animation:p446-pane-in .28s
 cubic-bezier(.22,1,.36,1) both}
@keyframes p446-pane-in{from{opacity:0;transform:translateY(8px)}
 to{opacity:1;transform:none}}
.px.b328-chal .p3d-chal__tab{transition:color .18s ease,
 background .18s ease,transform .15s ease}
.px.b328-chal .p3d-chal__tab:active{transform:scale(.96)}
.px.b328-chal .sg button{transition:background .18s ease,
 color .18s ease,border-color .18s ease,transform .15s ease}
.px.b328-chal .sg button:active{transform:scale(.96)}
.px.b328-chal .p3d-chal__grid.is-filtering{animation:p446-grid-in
 .25s cubic-bezier(.22,1,.36,1) both}
@keyframes p446-grid-in{from{opacity:.35;transform:translateY(6px)}
 to{opacity:1;transform:none}}
.px.b328-chal .p3d-chal__new{transition:transform .16s ease,
 filter .16s ease}
.px.b328-chal .p3d-chal__new.is-pressed{transform:scale(.97);
 filter:brightness(1.08)}
@media (prefers-reduced-motion:reduce){
 .px.b328-chal .pn.on,.px.b328-chal .p3d-chal__grid.is-filtering{
  animation:none!important}
 .px.b328-chal .p3d-chal__deposit,.px.b328-chal .p3d-chal__bell,
 .px.b328-chal .p3d-chal__tab,.px.b328-chal .sg button,
 .px.b328-chal .p3d-chal__new{transition:none!important}}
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

const CATEGORY_LABELS = Object.freeze({
    DUEL: "1v1 Duel",
    BRACKET: "Bracket Cup",
    KING: "King of the Table",
    PRACTICE: "Practice Challenge"
});

/** Whole minutes/seconds left, never a negative. */
export function timeLeftText(expiresAt, nowMs = Date.now()) {

    const ms = new Date(expiresAt).getTime() - nowMs;

    if (ms <= 0) {
        return "expiring…";
    }

    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    // Step421B1: mm:ss under an hour, h:mm:ss over it -
    // never "251:56".
    if (minutes >= 60) {
        return `${Math.floor(minutes / 60)}:` +
            `${String(minutes % 60).padStart(2, "0")}:` +
            `${String(seconds).padStart(2, "0")} left`;
    }
    return `${String(minutes).padStart(2, "0")}:` +
        `${String(seconds).padStart(2, "0")} left`;

}

/** m:ss until expiry (prototype countdown), never negative. */
export function countdownText(expiresAt, nowMs = Date.now()) {

    const ms = new Date(expiresAt).getTime() - nowMs;

    if (!Number.isFinite(ms) || ms <= 0) {
        return "00:00";
    }

    const totalSeconds = Math.ceil(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    if (minutes >= 60) {
        return `${Math.floor(minutes / 60)}:` +
            `${String(minutes % 60).padStart(2, "0")}:` +
            String(totalSeconds % 60).padStart(2, "0");
    }
    return `${String(minutes).padStart(2, "0")}:` +
        String(totalSeconds % 60).padStart(2, "0");

}

/**
 * Which flow state a server challenge is in FOR THIS VIEWER
 * (Wave 27 B). Derived only from server fields: status +
 * viewerRole/canEnter (ChallengeService.publicChallenge).
 * The payload carries no creator username/rating and no
 * "seen" flag, so the cards name nobody they cannot name
 * and the waiting steps are Sent -> Waiting -> Accepted,
 * never a faked "Seen".
 */
export function challengeFlowState(challenge) {

    if (!challenge) {
        return null;
    }

    if (challenge.status === "OPEN" &&
            challenge.viewerRole === "INVITEE") {
        return "incoming";
    }

    if (challenge.status === "OPEN" &&
            challenge.viewerRole === "CREATOR") {
        return "waiting";
    }

    if ((challenge.status === "IN_PROGRESS" ||
            challenge.status === "PLAYING") &&
            (challenge.canEnter === true ||
                challenge.viewerRole === "CREATOR" ||
                challenge.viewerRole === "INVITEE" ||
                challenge.viewerRole === "PLAYER")) {
        return "accepted";
    }

    return null;

}

/**
 * The player's challenge record line (plan P4), from the
 * server's GET /api/challenges/mine `stats` object
 * (ChallengeService.getChallengeStats: played, wins,
 * losses, winRate, currentStreak, bestStreak).
 *
 * Allowlist only: those six fields are read, each must be a
 * finite non-negative number, anything else (a hidden skill
 * point, a wallet figure, a string) is never rendered.
 * Missing stats -> "" (older payloads render as before);
 * zero played -> a plain no-record line, never NaN% or a
 * misleading 0%. A missing/invalid winRate is omitted, not
 * recomputed client-side - the figure is the server's.
 */
export function challengeStatsText(stats) {

    if (!stats || typeof stats !== "object") {
        return "";
    }

    const count = (value) => Number.isFinite(value) && value >= 0
        ? Math.floor(value) : null;
    const played = count(stats.played);

    if (played === null) {
        return "";
    }
    if (played === 0) {
        return "Your challenge record: " +
            "no completed challenges yet.";
    }

    const parts = [`Played ${played}`];
    const wins = count(stats.wins);
    const losses = count(stats.losses);
    const currentStreak = count(stats.currentStreak);
    const bestStreak = count(stats.bestStreak);

    if (wins !== null) parts.push(`Won ${wins}`);
    if (losses !== null) parts.push(`Lost ${losses}`);
    if (Number.isFinite(stats.winRate)) {
        const rate = Math.min(100,
            Math.max(0, Math.round(stats.winRate)));
        parts.push(`Win rate ${rate}%`);
    }
    if (currentStreak !== null) {
        parts.push(`Current streak ${currentStreak}`);
    }
    if (bestStreak !== null) {
        parts.push(`Best streak ${bestStreak}`);
    }

    return `Your challenge record: ${parts.join(" \u00b7 ")}`;

}

// Step345 item9 (2026-12-23): server reason codes never reach
// the status line. Known codes map to one plain sentence with
// the next step; anything else falls back to the action's own
// plain sentence - the code itself is not shown either way.
const CHALLENGE_REASON_TEXT = Object.freeze({
    FULL: "That challenge is full. Pick another open challenge.",
    ALREADY_JOINED: "You have already joined that challenge.",
    INSUFFICIENT_FUNDS: "Your balance does not cover the " +
        "entry fee. Pick a lower entry.",
    TOO_MANY_OPEN: "You already have too many open " +
        "challenges. Finish or cancel one first.",
    NOT_FOUND: "That challenge is no longer there. " +
        "Refresh the board.",
    NOT_OPEN: "That challenge is no longer open. " +
        "Pick another one.",
    ALREADY_STARTED: "That challenge has already started.",
    NOT_READY: "Your table is not ready yet. " +
        "Refresh in a moment.",
    NOT_STARTED: "Your table is not ready yet. " +
        "Refresh in a moment.",
    NOT_ENOUGH_PLAYERS: "Your table is not ready yet - " +
        "it still needs another player.",
    TIER_LOCK: "That challenge is outside your tier.",
    TIER_BLOCKED: "That challenge is outside your tier.",
    LEVEL_WINDOW: "That challenge is outside your tier.",
    NOT_INVITED: "That challenge is private and you are " +
        "not invited.",
    NOT_FRIENDS: "You can only challenge a friend that " +
        "way. Add them first.",
    BAD_INVITEE: "That player could not be invited.",
    BAD_FEE: "That entry fee is not allowed. " +
        "Pick a whole-USDT amount.",
    BAD_CATEGORY: "Those challenge settings are not " +
        "allowed. Change them and try again.",
    BAD_SIZE: "Those challenge settings are not " +
        "allowed. Change them and try again.",
    PRIVATE_CATEGORY: "Those challenge settings are not " +
        "allowed. Change them and try again.",
    NOT_CREATOR: "Only the player who threw that " +
        "challenge can do that.",
    NOT_PARTICIPANT: "Only a player in that challenge " +
        "can do that.",
    SAME_DEVICE: "This account cannot enter that challenge.",
    PARTNER_ACCOUNT: "This account cannot enter that challenge.",
    UNAUTHENTICATED: "Sign in again, then try again.",
    NETWORK: "Could not reach the server. Check your " +
        "connection and try again.",
    TIMEOUT: "Could not reach the server. Check your " +
        "connection and try again.",
    REQUEST_FAILED: "Could not reach the server. Check " +
        "your connection and try again.",
    NO_CLIENT: "Challenges are not available right now. " +
        "Try again in a moment.",
    // Step424B: paid challenge refused by the money/compliance
    // gate while money is OFF - not maintenance, not a fault.
    // The free Practice challenge is the route that works.
    COMPLIANCE_NOT_AVAILABLE: "Paid challenges are not open " +
        "yet in this demo beta. Send a free Practice " +
        "challenge instead."
});

const CHALLENGE_ACTION_TEXT = Object.freeze({
    throw: "Could not throw that challenge. " +
        "Check the entry and try again.",
    join: "Could not join that challenge. " +
        "Refresh the board and try again.",
    enter: "Could not enter your table. " +
        "Refresh in a moment and try again.",
    rematch: "Could not start a rematch. " +
        "Refresh the board and try again.",
    cancel: "Could not cancel that challenge. " +
        "Refresh the board and try again.",
    decline: "Could not decline that challenge. " +
        "Refresh the board and try again.",
    load: "Could not load challenges. " +
        "Refresh the board and try again."
});

function challengeFailureText(action, reason) {
    return CHALLENGE_REASON_TEXT[reason] ||
        CHALLENGE_ACTION_TEXT[action] ||
        CHALLENGE_ACTION_TEXT.load;
}

export default class ChallengesBoard {

    /**
     * @param {object} options
     * @param {object} options.challengeClient - list()/mine()/etc.
     * @param {Function} [options.onBack]
     * @param {Function} [options.onChallengePosted] - CHAT-HOOK:
     *   (challenge) => void, wired by main3d when Global Chat
     *   lands. Receives the SERVER's challenge after create/join.
     * @param {Function} [options.onMatchReady] - (challenge) => void,
     *   fired when a join/create auto-starts a table.
     * @param {Function} [options.onEnterMatch] - (challenge,
     *   matchId, matchStatus) => void, fired by the ENTER
     *   TABLE button after the server marked the player
     *   entered and returned THEIR match id (P0-1). main3d
     *   readies it through the existing paidMatch:ready path.
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            challengeClient = null,
            onBack = null,
            onChallengePosted = null,
            onMatchReady = null,
            onOpenLounge = null,
            onOpenIncoming = null,
            onConfirmJoin = null,
            onOpenWaiting = null,
            onEnterMatch = null,
            wallet = null,
            onWallet = null,
            onDeposit = null,
            onNotifications = null,
            onNewChallenge = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.challengeClient = challengeClient;
        this.onBack = onBack;
        this.onChallengePosted = onChallengePosted;
        this.onMatchReady = onMatchReady;
        // Step 214 (36/37): open the private-lounge waiting
        // screen for this challenge. Optional; without it
        // the waiting card is exactly as before.
        this.onOpenLounge = onOpenLounge;
        // Step 223D (66/67): open the dedicated incoming-
        // challenge page. Optional; without it the card is
        // exactly as before. Handlers it receives are this
        // board's own join/decline - no new money path.
        this.onOpenIncoming = onOpenIncoming;
        this.onConfirmJoin = onConfirmJoin;
        this.onOpenWaiting = onOpenWaiting;
        this.onEnterMatch = onEnterMatch;
        this.wallet = wallet;
        this.onWallet = onWallet;
        this.onDeposit = onDeposit;
        this.onNotifications = onNotifications;
        this.onNewChallenge = onNewChallenge;
        this.tab = "open";
        this.typeFilter = "All";
        this.tierFilter = "All tiers";
        this.doc = doc;

        this.challenges = [];
        this.mine = [];
        // Server challenge record (plan P4 stats), or null
        // until a mine() payload carries one.
        this.mineStats = null;
        this.state = "idle";
        this.error = null;
        // True while the status line is showing the loading
        // placeholder (2026-12-15 fix): _render used to write
        // "Loading challenges…" and never clear it, so it sat
        // above the loaded lists forever. The flag lets the
        // next render replace exactly that placeholder - and
        // only that placeholder, never an action message
        // (a plain failure sentence) set through _setStatus.
        this._loadingStatus = false;

        // Joins in flight, by challenge id. A second click on
        // the same card while the first is unanswered would be
        // a second real entry attempt against a real wallet, so
        // the button is disabled and the id is held here until
        // the server has replied.
        this._joining = new Set();
        this._acting = new Set();
        // Wave 27 B flow clock: 1s countdown ticks while a
        // waiting/incoming card is up, a quiet re-read every
        // pollMs so sent -> accepted (and expiry) lands
        // without a manual refresh. Injectable for tests.
        const timers = options.timers || {};
        this._setTimer = timers.setInterval ||
            (typeof setInterval === "function"
                ? (fn, ms) => setInterval(fn, ms) : null);
        this._clearTimer = timers.clearInterval ||
            (typeof clearInterval === "function"
                ? (id) => clearInterval(id) : null);
        this._now = typeof options.now === "function"
            ? options.now : () => Date.now();
        this._pollMs = Number.isInteger(options.pollMs) &&
            options.pollMs >= 1000 ? options.pollMs : 5000;
        this._flowTimer = null;
        this._flowTicks = 0;
        this._countdowns = [];
        this._refreshing = false;
        this._lastInviteName = null;
        // Private invite being composed (Wave 6): the friend
        // whose CHALLENGE button brought the player here, or
        // null for an open board challenge. Cleared on a
        // successful throw; the server re-verifies friendship.
        this.pendingInvite = null;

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

    // Step421B1: the board paints its own design header
    // (8BALLX + balance pill + bell) instead of relying on
    // the fixed CurrencyHud overlay - main3d hides that HUD
    // here so the header never doubles or goes missing.
    _topbar() {
        const el = (t, c, x) => this._el(t, c, x);
        const bar = el("div", "p3d-chal__topbar");
        const brand = el("span", "p3d-chal__brand");
        brand.setAttribute?.("aria-hidden", "true");
        brand.append(el("span", null, "8BALL"),
            el("span", "p3d-chal__brand-x", "X"));
        // Step446A: balance and deposit are separate real
        // buttons. The + was a ::after text glyph inside the
        // wallet button: not tappable as deposit, and its ink
        // sat off-centre. SVG + in a grid-centred circle.
        const bal = el("div", "p3d-chal__bal");
        const balMain = el("button", "p3d-chal__bal-main");
        balMain.type = "button";
        balMain.setAttribute?.("aria-label", "Wallet");
        balMain.addEventListener("click", () => {
            if (typeof this.onWallet === "function") {
                this.onWallet();
            } else if (this.status) {
                this._setStatus("Wallet is not available " +
                    "here yet.");
            }
        });
        this.balanceAmount = el("span", "p3d-chal__bal-amount");
        balMain.appendChild(this.balanceAmount);
        const deposit = el("button", "p3d-chal__deposit");
        deposit.type = "button";
        try {
            deposit.innerHTML = "<svg width=\"16\" " +
                "height=\"16\" viewBox=\"0 0 24 24\" " +
                "fill=\"none\" stroke=\"currentColor\" " +
                "stroke-width=\"2.6\" stroke-linecap=\"round\" " +
                "aria-hidden=\"true\">" +
                "<path d=\"M12 5v14M5 12h14\"/></svg>";
        } catch { /* fake DOMs */ }
        deposit.addEventListener("click", () => {
            if (typeof this.onDeposit === "function") {
                this.onDeposit();
            } else if (typeof this.onWallet === "function") {
                // No deposit route wired: wallet page carries
                // the honest Deposit SOON surface (money OFF).
                this.onWallet();
            } else if (this.status) {
                this._setStatus("Deposits are coming soon " +
                    "\u2014 money is off in this demo beta.");
            }
        });
        this.depositButton = deposit;
        bal.append(balMain, deposit);
        this.balancePill = bal;
        this.balanceButton = balMain;
        this._paintBalance();
        bar.append(brand, el("span", "f1"), bal);
        {
            const bell = el("button", "p3d-chal__bell");
            try {
                bell.innerHTML = "<svg width=\"22\" " +
                    "height=\"22\" viewBox=\"0 0 24 24\" " +
                    "fill=\"none\" stroke=\"currentColor\" " +
                    "stroke-width=\"1.8\" aria-hidden=\"true\">" +
                    "<path d=\"M6 9a6 6 0 1 1 12 0c0 5 2 6 " +
                    "2 6H4s2-1 2-6\"/>" +
                    "<path d=\"M10 20a2 2 0 0 0 4 0\"/></svg>";
            } catch { /* fake DOMs */ }
            bell.type = "button";
            bell.setAttribute?.("aria-label", "Notifications");
            bell.addEventListener("click", () => {
                if (typeof this.onNotifications ===
                        "function") {
                    this.onNotifications();
                } else if (this.status) {
                    this._setStatus("Notifications are not " +
                        "available here yet.");
                }
            });
            this.notificationsButton = bell;
            bar.appendChild(bell);
        }
        return bar;
    }

    // Step426A: demo balance until BOTH rails open
    // (same contract as the batch-A pages, Step425A).
    setMoneyRails(rails) {
        this.moneyRails = rails && typeof rails === "object"
            ? { depositsEnabled: rails.depositsEnabled === true,
                payoutsEnabled: rails.payoutsEnabled === true }
            : null;
        this._paintBalance();
        // Step434C cycle8: money OFF the inline compose form
        // defaults to free Practice, like the New Challenge
        // page's FREE chip (Step424B) - a 2 USDT stake the
        // gate will refuse is not the honest default. Only
        // while untouched; a player's own pick stays.
        if (!this._formTouched && this.categorySelect &&
                this.feeInput) {
            const live = this.moneyRails &&
                this.moneyRails.depositsEnabled &&
                this.moneyRails.payoutsEnabled;
            this.categorySelect.value =
                live ? "DUEL" : "PRACTICE";
            this.feeInput.value = live ? "2" : "0";
            this._renderCreateSummary();
        }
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
        const shown = live || !raw || /^demo\b/i.test(text)
            ? text : `Demo ${text}`;
        if (this.balanceAmount) {
            this.balanceAmount.textContent = shown;
        } else {
            this.balancePill.textContent = shown;
        }
        if (this.depositButton) {
            const depositsOpen = Boolean(this.moneyRails) &&
                this.moneyRails.depositsEnabled === true;
            this.depositButton.setAttribute?.("aria-label",
                depositsOpen ? "Deposit"
                    : "Deposit, coming soon");
            if (this.depositButton.dataset) {
                this.depositButton.dataset.soon =
                    depositsOpen ? "false" : "true";
            }
        }
    }

    /** Real balance from main3d's wallet feed. */
    setBalances(balances = {}) {
        if (balances && balances.usdt !== undefined) {
            this.wallet = { ...(this.wallet || {}),
                usdt: balances.usdt };
            this._paintBalance();
        }
    }

    _tabs() {
        const el = (t, c, x) => this._el(t, c, x);
        const tabs = el("div", "tb");
        tabs.setAttribute?.("role", "tablist");
        // Step 241 (A9): roving tabindex + arrow keys +
        // tabpanel wiring (panes wired in _build).
        this._tabUid ||= tabUid("p3d-chal");
        const ids = ["open", "mine"];
        const buttons = [];
        for (const [id, label] of [["open", "Open"],
                ["mine", "Mine"]]) {
            const b = el("button",
                "p3d-chal__tab" + (this.tab === id ? " on" : ""),
                label);
            b.type = "button";
            b.id = `${this._tabUid}-tab-` +
                `${(this._tabButtonSets?.[id] || []).length}-${id}`;
            b.setAttribute?.("role", "tab");
            b.setAttribute?.("aria-controls",
                `${this._tabUid}-panel-${id}`);
            paintTab(b, this.tab === id);
            b.addEventListener("click", () => {
                this.tab = id;
                this._paintTabs();
            });
            (this._tabButtonSets ||= {})[id] ||= [];
            this._tabButtonSets[id].push(b);
            (this.tabButtons ||= {})[id] =
                this.tabButtons[id] || b;
            buttons.push(b);
            tabs.appendChild(b);
        }
        wireTabKeys(buttons, (i) => {
            this.tab = ids[i];
            this._paintTabs();
        });
        const byId = {};
        ids.forEach((id, i) => { byId[id] = buttons[i]; });
        (this._tabIndicators ||= []).push(
            addTabIndicator(this.doc, tabs, byId));
        return tabs;
    }

    _paintTabs() {
        for (const ind of this._tabIndicators || []) {
            ind?.slide(this.tab);
        }
        // Step446A: in-place tab select. Nodes are never
        // rebuilt; only the .on class moves (pane entrance
        // animation in CSS), and unchanged classes are not
        // rewritten, so no flicker/restart on re-paint.
        for (const id of ["open", "mine"]) {
            for (const b of this._tabButtonSets?.[id] || []) {
                const cls = "p3d-chal__tab" +
                    (this.tab === id ? " on" : "");
                if (b.className !== cls) b.className = cls;
                paintTab(b, this.tab === id);
            }
            if (this.panes?.[id]) {
                const cls = "pn" +
                    (this.tab === id ? " on" : "");
                if (this.panes[id].className !== cls) {
                    this.panes[id].className = cls;
                }
            }
        }
    }

    _reducedMotion() {
        try {
            return typeof window !== "undefined" &&
                typeof window.matchMedia === "function" &&
                window.matchMedia(
                    "(prefers-reduced-motion: reduce)").matches;
        } catch { return false; }
    }

    // Step446A: category (1v1 Duel/Bracket/King/Practice)
    // select updates only what it changes - summary + bracket
    // size visibility. It used to call _render(), rebuilding
    // flow/king/tiers/filters/both grids (the refresh flash).
    _syncCategory() {
        if (this.sizeSelect && this.categorySelect) {
            this.sizeSelect.style.display =
                this.categorySelect.value === "BRACKET"
                    ? "" : "none";
        }
        this._renderCreateSummary();
    }

    _build() {

        ensureStyle(this.doc);
        ensureProtoTheme();

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div",
            "px ly pg bgx p3d-over p3d-over--show p3d-tour " +
            "b328-chal");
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
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        this.tabButtons = {};
        this._tabButtonSets = {};
        head.append(this.backButton,
            el("h1", "h p3d-tour__title", "Challenges"),
            this._tabs(), el("span", "f1"));
        const pst = el("div", "pst");
        pst.appendChild(this._tabs());

        this.status = el("div", "p3d-tour__status", "");
        this.status.setAttribute?.("aria-live", "polite");

        // ---- throw a challenge (real compose, kept inline) ----
        const form = el("div", "cut pad p3d-chal__form");
        this.categorySelect = el("select", "in");
        for (const [value, label] of Object.entries(CATEGORY_LABELS)) {
            const option = el("option", null, label);
            option.value = value;
            this.categorySelect.appendChild(option);
        }
        this.categorySelect.addEventListener?.("change",
            () => { this._formTouched = true;
                this._syncCategory(); });
        this.feeInput = el("input", "in");
        this.feeInput.type = "number";
        this.feeInput.min = "0";
        this.feeInput.max = "32768";
        this.feeInput.step = "1";
        // Step445B: default to the lowest preset entry tier
        // (1/5/25/100, docs/ENTRY_TIERS_DECISION.md), not
        // the design ladder's 2. Custom whole-USDT entries
        // stay allowed (server rule); presets are offered
        // as datalist suggestions only.
        this.feeInput.value = "1";
        this.feeInput.placeholder = "Entry USDT";
        this.feeInput.setAttribute("aria-label", "Entry fee in USDT");
        this.feeInput.setAttribute("list",
            "p3d-chal-entry-tiers");
        const feeTiers = el("datalist");
        feeTiers.id = "p3d-chal-entry-tiers";
        for (const preset of [1, 5, 25, 100]) {
            const opt = el("option");
            opt.value = String(preset);
            opt.label = `${preset} USDT entry tier`;
            feeTiers.appendChild(opt);
        }
        this.feeTierList = feeTiers;
        this.sizeSelect = el("select", "in");
        for (const size of [4, 8]) {
            const option = el("option", null, `${size} players`);
            option.value = String(size);
            this.sizeSelect.appendChild(option);
        }
        this.sizeSelect.setAttribute("aria-label", "Bracket size");
        // Step421B1: one lime CTA on the board (NEW
        // CHALLENGE); the compose form's submit is the dark
        // secondary, not a second green promise.
        this.createButton = el("button",
            "b q p3d-btn p3d-chal__post", "Post this challenge");
        this.createButton.type = "button";
        this.createButton.addEventListener("click", () => {
            this._create();
        });
        this.createSummary = el("div",
            "t sm m p3d-chal__meta p3d-chal__summary", "");
        this.createSummary.setAttribute?.("aria-live", "polite");
        this.feeInput.addEventListener?.("input",
            () => { this._formTouched = true;
                this._renderCreateSummary(); });
        this.sizeSelect.addEventListener?.("change",
            () => this._renderCreateSummary());
        form.append(
            this.categorySelect, this.feeInput, this.feeTierList,
            this.sizeSelect,
            this.createButton, this.createSummary);
        this.throwForm = form;

        this.friendNote = el("div", "note k p3d-chal__meta", "");
        this.friendNote.style.display = "none";

        this.kingEl = el("div", "cut gd pad r wr p3d-chal__king"); /* Step442C */
        this.tiersEl = el("div", "gd2");
        this.tiersEl.style = this.tiersEl.style || {};
        this.tiersEl.style["--m"] = "12em";
        this.tiersEl.style["--g"] = ".5em";
        this.filtersEl = el("div", "r sb wr");

        this.openSection = el("div",
            "lb p3d-chal__section",
            "OPEN BOARD \u00b7 ANYONE CAN ACCEPT");
        this.openGrid = el("div", "gd2 p3d-chal__grid");
        this.mineSection = el("div",
            "lb p3d-chal__section", "SENT");
        this.mineStatsEl = el("div",
            "t sm m p3d-chal__meta p3d-chal__stats", "");
        this.mineStatsEl.setAttribute?.("aria-live", "polite");
        this.mineGrid = el("div", "lst p3d-chal__grid");

        this.panes = {
            open: el("div", "pn on"),
            mine: el("div", "pn")
        };
        for (const id of ["open", "mine"]) {
            wireTabPanel(this.panes[id], this.tabButtons?.[id],
                `${this._tabUid}-panel-${id}`);
        }
        // Step 328 Batch C: design order - OPEN BOARD and the
        // throw-a-challenge form above the fold; King/tiers/
        // filters (not in the design board) below them.
        this.panes.open.append(this.openSection, this.openGrid,
            form, this.friendNote, this.kingEl, this.tiersEl,
            this.filtersEl);
        this.panes.mine.append(this.mineSection,
            this.mineStatsEl, this.mineGrid);

        // Flow states sit above both panes: an incoming
        // challenge must be answerable from whichever tab
        // the player is on.
        this.flowEl = el("div", "p3d-chal__flow");

        const body = el("div", "pbd");
        // Step353 batch3: NEW CHALLENGE above the fold /
        // tab bar (design 16,710 358x52); it opens the real
        // compose form below - no new money path.
        this.newChallengeButton = el("button",
            "b l p3d-chal__new", "NEW CHALLENGE");
        this.newChallengeButton.type = "button";
        this.newChallengeButton.addEventListener("click", () => {
            // Step446A: animate in place first, then route -
            // the tap used to swap the whole page instantly,
            // reading as a refresh. Reduced motion: no wait.
            if (this._newChallengePending) return;
            const go = () => {
                this._newChallengePending = false;
                this.newChallengeButton.classList?.remove(
                    "is-pressed");
                // Step421B1: opens the New Challenge page
                // when main3d wired it; inline form fallback.
                if (typeof this.onNewChallenge ===
                        "function" &&
                        this.onNewChallenge() !== false) {
                    return;
                }
                this.tab = "open"; this._paintTabs();
                this.throwForm?.scrollIntoView?.({
                    behavior: this._reducedMotion()
                        ? "auto" : "smooth",
                    block: "center" });
                this.categorySelect?.focus?.();
            };
            this.newChallengeButton.classList?.add(
                "is-pressed");
            if (this._reducedMotion() ||
                    typeof setTimeout !== "function") {
                go();
            } else {
                this._newChallengePending = true;
                setTimeout(go, 140);
            }
        });
        body.append(this.status, this.flowEl,
            this.panes.open, this.panes.mine,
            this.newChallengeButton);
        this.card.append(this._topbar(), head, pst, body);
        this.element.appendChild(this.card);
        this._paintTabs();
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
     * Refetches both lists.
     *
     * Always from the server, never from a cache: a challenge
     * that filled two seconds ago must not still offer a Join
     * button, and a pot grows with every join.
     */
    async refresh(options = {}) {

        if (!this.challengeClient) {
            return { ok: false, reason: "NO_CLIENT" };
        }

        // Quiet = the flow poll: same server read, but no
        // "Loading…" flash over a waiting card every 5s.
        // Step450A: refresh over idle data is quiet too
        // (entry re-tap / post-action): no Loading flash,
        // same payload keeps every node (below).
        // Step454A: sequence guard - a slow older refresh
        // (5s poll) landing after a newer one overwrote
        // the board with stale challenges (probe P+L
        // race ids=["old"]). Only the latest may land.
        const seq = (this._refreshSeq =
            (this._refreshSeq || 0) + 1);
        const quiet = options.quiet === true ||
            (this.state === "idle" &&
                this._payloadSignature != null);
        this._refreshing = true;
        if (!quiet) {
            this.state = "loading";
            this._render();
        }

        // ChallengeClient's contract is never-throw, but the
        // loading state must clear on EVERY exit - success,
        // empty, refused, or a client that throws anyway -
        // so a throw lands in the same error state as a
        // refused request instead of leaving "Loading…" up.
        let open;
        let mine;
        try {
            [open, mine] = await Promise.all([
                this.challengeClient.list(),
                this.challengeClient.mine()
            ]);
        } catch {
            open = { ok: false, reason: "REQUEST_FAILED" };
            mine = { ok: false, challenges: [] };
        }

        if (seq !== this._refreshSeq) {
            return { ok: true, superseded: true };
        }
        this._refreshing = false;

        if (!open || !open.ok) {
            // A failed quiet poll keeps the last good lists
            // (and the countdown) instead of erroring the
            // whole board over one dropped read.
            if (quiet) {
                return { ok: false,
                    reason: (open && open.reason) ||
                        "REQUEST_FAILED" };
            }
            this.state = "error";
            this.error = (open && open.reason) || "REQUEST_FAILED";
            this._render();
            return { ok: false, reason: this.error };
        }

        const nextChallenges = open.challenges || [];
        // Step457D: a failed mine() read on a poll used to
        // wipe MY challenges + record while the open board
        // refreshed fine. Keep the last good mine side
        // (first load still starts empty); a successful
        // read with no stats still clears the record.
        const mineOk = Boolean(mine && mine.ok);
        const hadPayload = this._payloadSignature != null;
        const nextMine = mineOk
            ? (mine.challenges || [])
            : hadPayload ? this.mine : [];
        const nextStats = mineOk
            ? (mine.stats && typeof mine.stats === "object"
                ? mine.stats : null)
            : hadPayload ? this.mineStats : null;
        // Step446A: the 5s flow poll re-rendered the whole
        // board even when the server payload was identical -
        // every card re-mounted and its entrance animation
        // replayed, reading as a page refresh. Quiet poll +
        // unchanged payload = keep every node (countdowns
        // keep ticking in place). Any change re-renders.
        let signature = null;
        try {
            signature = JSON.stringify(
                [nextChallenges, nextMine, nextStats]);
        } catch { signature = null; }
        if (signature !== null &&
                signature === this._payloadSignature &&
                this.state === "idle") {
            return { ok: true, unchanged: true };
        }
        this._payloadSignature = signature;
        this.challenges = nextChallenges;
        this.mine = nextMine;
        this.mineStats = nextStats;
        this.state = "idle";
        this.error = null;
        this._renderPreserving();

        return { ok: true };

    }

    /**
     * Arrive from a friend's CHALLENGE button: compose a
     * private DUEL for them (Wave 6). Nothing is posted by
     * arriving. Only that friend can take the seat - the
     * challenge is hidden from everyone else's board and they
     * get a notification. PRACTICE (free) may be chosen
     * instead; BRACKET/KING cannot be private.
     */
    openForFriend(username, friendId = null, category = "DUEL") {

        const name = typeof username === "string" && username !== ""
            ? username : null;

        this.pendingInvite = friendId
            ? { id: friendId, username: name } : null;

        if (this.categorySelect) {
            // Step353 batch4: FRIENDLY arrives as private
            // PRACTICE (free); FOR USDT as DUEL. Anything
            // else private-illegal falls back to DUEL.
            this.categorySelect.value =
                category === "PRACTICE" ? "PRACTICE" : "DUEL";
        }

        if (this.friendNote) {
            this.friendNote.textContent = name
                ? (category === "PRACTICE"
                    ? `Friendly with ${name}: free and unranked. ` +
                      `THROW CHALLENGE - only ${name} can join ` +
                      `it, and they will be notified.`
                    : `Challenging ${name}: set the entry and THROW ` +
                      `CHALLENGE. This is private - only ${name} can ` +
                      `join it, and they will be notified.`)
                : "";
            this.friendNote.style.display = name ? "" : "none";
        }

        // Step454A: paint in place - _render() rebuilt
        // every card/filter under the player (probe P+L
        // cardSame false, focus lost) for a note + a
        // category value that are already painted above.
        this._syncCategory();

    }

    async _create() {

        // Step453A: every other board action guards its
        // in-flight id; _create did not, so a double/triple
        // tap on Post posted 2-3 challenges (probe P+L
        // creates=3, each holding its stake). Guard +
        // aria-busy paint; never disable the focused
        // button (disabling drops focus to <body>).
        if (!this.challengeClient || this._creating) {
            return;
        }
        this._creating = true;
        if (this.createButton) {
            this.createButton.setAttribute?.(
                "aria-busy", "true");
            this.createButton.setAttribute?.(
                "aria-disabled", "true");
        }
        try {
            return await this._createOnce();
        } finally {
            this._creating = false;
            if (this.createButton) {
                this.createButton.removeAttribute?.(
                    "aria-busy");
                this.createButton.removeAttribute?.(
                    "aria-disabled");
            }
        }
    }

    async _createOnce() {

        const category = this.categorySelect.value;
        const invitedUserId = this.pendingInvite
            ? this.pendingInvite.id : null;
        if (invitedUserId && category !== "DUEL" &&
                category !== "PRACTICE") {
            this._setStatus(
                "A private challenge is a Duel or Practice - " +
                "pick one of those for your friend.");
            return;
        }
        // Whole USDT only: the server refuses fractional fees,
        // so a fractional input is corrected here, not sent.
        const feeUsdt = Math.max(0,
            Math.floor(Number(this.feeInput.value) || 0));
        const size = category === "BRACKET"
            ? Number(this.sizeSelect.value) : null;

        this._setStatus("Throwing your challenge…");

        const result = await this.challengeClient.create({
            category,
            entryFeeUnits: category === "PRACTICE"
                ? 0 : feeUsdt * UNITS_PER_USDT,
            size,
            invitedUserId
        });

        if (!result.ok) {
            this._setStatus(challengeFailureText("throw", result.reason));
            return;
        }

        // CHAT-HOOK: the challenge card goes to Global Chat
        // from here, once chat wires onChallengePosted.
        if (typeof this.onChallengePosted === "function") {
            this.onChallengePosted(result.challenge);
        }

        if (result.started && typeof this.onMatchReady === "function") {
            this.onMatchReady(result.challenge);
        }

        this._lastInviteName = this.pendingInvite
            ? this.pendingInvite.username : null;
        const held = result.challenge &&
            result.challenge.entryFeeUnits > 0
            ? " Your stake is held meanwhile and comes back " +
              "if you cancel or it expires."
            : "";
        this._setStatus((result.challenge &&
                result.challenge.isPrivate
            ? "Challenge sent — waiting for your friend."
            : "Challenge thrown — waiting for a player to " +
              "join.") + held);
        const inviteeName = this._lastInviteName;
        this.pendingInvite = null;
        if (this.friendNote) {
            this.friendNote.textContent = "";
            this.friendNote.style.display = "none";
        }
        await this.refresh();
        // Step421P0: sent state IS the dedicated Waiting
        // (CHALLENGE SENT) page, not the board card. A
        // started/filled challenge stays on the board
        // (ENTER TABLE path); no handler = board fallback.
        if (!result.started && result.challenge &&
                typeof this.onOpenWaiting === "function") {
            this.onOpenWaiting(result.challenge, inviteeName, {
                cancel: (x) => this._cancel(x)
            });
        }

    }

    async _join(challenge) {

        if (!this.challengeClient || this._joining.has(challenge.id)) {
            return;
        }

        this._joining.add(challenge.id);
        this._renderPreserving();

        const result = await this.challengeClient.join(challenge.id);

        this._joining.delete(challenge.id);

        if (!result.ok) {
            this._setStatus(challengeFailureText("join", result.reason));
            this._renderPreserving();
            return result;
        }

        // CHAT-HOOK: a filled challenge posts its start to chat.
        if (typeof this.onChallengePosted === "function") {
            this.onChallengePosted(result.challenge);
        }

        if (result.started) {
            this._setStatus(
                "Challenge accepted — your table is ready. " +
                "Tap Enter your table when you are set.");
            if (typeof this.onMatchReady === "function") {
                this.onMatchReady(result.challenge);
            }
        } else {
            this._setStatus("Joined — your entry fee is held in escrow.");
        }

        await this.refresh();
        return result;

    }

    async _enter(challenge) {

        if (!this.challengeClient || this._acting.has(challenge.id) ||
                typeof this.challengeClient.enter !== "function") {
            return;
        }

        this._acting.add(challenge.id);
        this._renderPreserving();

        const result = await this.challengeClient.enter(challenge.id);

        this._acting.delete(challenge.id);

        if (!result.ok) {
            this._setStatus(challengeFailureText("enter", result.reason));
            await this.refresh();
            return;
        }

        const matchId = result.matchId ||
            (result.challenge && result.challenge.viewerMatchId) ||
            challenge.viewerMatchId ||
            (challenge.category !== "BRACKET"
                ? challenge.currentMatchId : null);

        if (!matchId) {
            this._setStatus(
                "Your table is not ready yet - refresh in a moment.");
            await this.refresh();
            return;
        }

        this._setStatus("Entering your table…");
        if (typeof this.onEnterMatch === "function") {
            this.onEnterMatch(result.challenge || challenge, matchId,
                result.matchStatus ||
                (result.challenge &&
                    result.challenge.viewerMatchStatus) ||
                challenge.viewerMatchStatus || null);
        }

    }

    async _rematch(challenge) {

        if (!this.challengeClient || this._acting.has(challenge.id)) {
            return;
        }

        this._acting.add(challenge.id);
        this._renderPreserving();

        const result = await this.challengeClient.rematch(challenge.id);

        this._acting.delete(challenge.id);

        if (!result.ok) {
            this._setStatus(challengeFailureText("rematch", result.reason));
            this._renderPreserving();
            return;
        }

        // CHAT-HOOK: the rematch is a new challenge card.
        if (typeof this.onChallengePosted === "function") {
            this.onChallengePosted(result.challenge);
        }

        this._setStatus("Rematch thrown — same terms, new challenge.");
        await this.refresh();
        // Step421P0: rematch sent -> Waiting page too.
        if (!result.started && result.challenge &&
                typeof this.onOpenWaiting === "function") {
            this.onOpenWaiting(result.challenge, null, {
                cancel: (x) => this._cancel(x)
            });
        }

    }

    async _cancel(challenge) {

        if (!this.challengeClient || this._acting.has(challenge.id)) {
            return;
        }

        this._acting.add(challenge.id);
        this._renderPreserving();

        const result = await this.challengeClient.cancel(challenge.id);

        this._acting.delete(challenge.id);

        if (!result.ok) {
            this._setStatus(challengeFailureText("cancel", result.reason));
            this._renderPreserving();
            return result;
        }

        this._setStatus("Cancelled — entry fees refunded.");
        await this.refresh();
        return result;

    }

    async _decline(challenge) {

        if (!this.challengeClient || this._acting.has(challenge.id) ||
                typeof this.challengeClient.decline !== "function") {
            return;
        }

        this._acting.add(challenge.id);
        this._renderPreserving();

        const result = await this.challengeClient.decline(challenge.id);

        this._acting.delete(challenge.id);

        if (!result.ok) {
            this._setStatus(challengeFailureText("decline", result.reason));
            this._renderPreserving();
            return result;
        }

        this._setStatus("Declined — the challenge is cancelled.");
        await this.refresh();
        return result;

    }

    _setStatus(text) {
        this._loadingStatus = false;
        this.status.textContent = text;
    }

    /** Public status line (used by main3d's onMatchReady). */
    setStatus(text) {
        this._setStatus(text);
    }

    // ---- Wave 27 B: flow states ----
    //
    // new (throw form + summary) -> sent/waiting (creator,
    // OPEN) -> incoming (invitee, OPEN) -> accepted (filled,
    // IN_PROGRESS/PLAYING) -> Enter your table (the existing
    // P0-1 enter path; never auto-seated at a paid table).
    // Every figure is the server challenge's own; winner-gets
    // is the display-fee pot maths the board already uses.

    _flowMoney(challenge) {
        const el = (t, c, x) => this._el(t, c, x);
        const box = el("div", "cut pad c");
        const kv = (label, value) => {
            const row = el("div", "kv");
            row.append(el("span", "t m", label),
                el("span", "h", value));
            box.appendChild(row);
        };
        const entry = challenge.entryFeeUnits || 0;
        const size = challenge.size || 2;
        if (entry <= 0) {
            kv("Entry", "Free practice");
            kv("Prize", "None — practice");
            return box;
        }
        kv("Entry, held when you accept", formatUsdt(entry, { fixed2: true }));
        kv(size === 2 ? "Pot, two entries"
                : `Pot (${size} players)`,
            formatUsdt(entry * size, { fixed2: true }));
        kv(`Fee, ${platformFeePercentText()}`,
            formatUsdt(entry * size -
                modePrizeUnits(entry, size), { fixed2: true }));
        kv("Winner gets",
            formatUsdt(modePrizeUnits(entry, size), { fixed2: true }));
        return box;
    }

    _flowSteps(labels, current) {
        const el = (t, c, x) => this._el(t, c, x);
        const wrap = el("div", "p3d-chal__steps");
        labels.forEach((label, i) => {
            const step = el("span", "p3d-chal__step" +
                (i < current ? " done" : i === current ? " cur" : ""));
            step.append(
                el("span", "n", i < current ? "✓" : String(i + 1)),
                el("span", null, label));
            wrap.appendChild(step);
        });
        return wrap;
    }

    _flowCountdown(challenge, label) {
        const el = (t, c, x) => this._el(t, c, x);
        const wrap = el("span", "r");
        const value = el("span", "p3d-chal__countdown",
            countdownText(challenge.expiresAt, this._now()));
        value.setAttribute?.("aria-label",
            `${label} ${value.textContent}`);
        this._countdowns.push(
            { el: value, expiresAt: challenge.expiresAt });
        wrap.append(el("span", "lb", label), value);
        return wrap;
    }

    _flowButton(label, cls, challenge, action) {
        const button = this._el("button",
            `b ${cls} p3d-btn`, label);
        button.type = "button";
        button.disabled = this._joining.has(challenge.id) ||
            this._acting.has(challenge.id);
        button.addEventListener("click", () => action(challenge));
        return button;
    }

    _flowCard(challenge, state) {
        const el = (t, c, x) => this._el(t, c, x);
        const card = el("div",
            "cut on pad p3d-chal__flowcard");
        card.setAttribute?.("data-flow-state", state);
        card.setAttribute?.("data-challenge-id", challenge.id);
        const format = `${CATEGORY_LABELS[challenge.category] ||
            challenge.category} · ${challenge.tier} · ` +
            `${challenge.slotsFilled}/${challenge.size} players`;
        const head = el("div", "r sb wr");
        const titles = el("div", "c f1");

        if (state === "incoming") {
            // No creator username in the payload: name them
            // only if a future payload carries one.
            const who = challenge.creatorUsername ||
                challenge.creator?.username || null;
            titles.append(
                el("span", "lb lm", "Incoming challenge"),
                el("span", "h p3d-chal__title", who
                    ? who + (Number.isInteger(
                        challenge.creatorRating)
                        ? ` ${challenge.creatorRating
                            .toLocaleString("en-US")}` : "")
                    : "A friend challenges you"),
                el("span", "t sm m",
                    `${challengeVenueName(challenge)} · ` +
                    (challenge.entryFeeUnits > 0
                        ? `${formatUsdt(challenge.entryFeeUnits)}` +
                          ` entry · win ${formatUsdt(
                              modePrizeUnits(
                                  challenge.entryFeeUnits,
                                  challenge.size || 2),
                              { fixed2: true })
                              .replace(/ USDT$/, "")}`
                        : "free practice")));
            head.append(el("span", "p3d-chal__disc",
                (who || "?").slice(0, 1).toUpperCase()), titles,
                this._flowCountdown(challenge, "Answer in"));
            card.append(head, this._flowMoney(challenge),
                el("p", "t sm m",
                    "Accepting holds your stake and starts " +
                    "the table. Declining costs nothing — " +
                    "their stake is refunded."));
            const row = el("div", "r wr");
            if (typeof this.onOpenIncoming === "function") {
                row.appendChild(this._flowButton(
                    "View challenge", "s", challenge,
                    (c) => this.onOpenIncoming(c, {
                        accept: (x) => this._join(x),
                        decline: (x) => this._decline(x)
                    })));
            }
            if (challenge.canDecline) {
                row.appendChild(this._flowButton(
                    "DECLINE", "q", challenge,
                    (c) => this._decline(c)));
            }
            if (challenge.canJoin !== false) {
                row.appendChild(this._flowButton(
                    challenge.entryFeeUnits > 0
                        ? `ACCEPT · ` +
                          formatUsdt(challenge.entryFeeUnits)
                        : "ACCEPT",
                    "l", challenge, (c) => this._join(c)));
            }
            card.appendChild(row);
            return card;
        }

        if (state === "waiting") {
            const who = challenge.isPrivate
                ? (challenge.invitedUsername ||
                    challenge.inviteeUsername ||
                    this._lastInviteName || "your friend")
                : null;
            titles.append(
                el("span", "lb lm", "Challenge sent"),
                el("span", "h p3d-chal__title", who
                    ? `Waiting for ${who}`
                    : "Waiting for a player"),
                el("span", "t sm m",
                    `${challengeVenueName(challenge)}` +
                    (challenge.entryFeeUnits > 0
                        ? ` · your ${formatUsdt(
                            challenge.entryFeeUnits)} is held`
                        : " · free practice")));
            head.append(el("span", "p3d-chal__disc",
                (who || "?").slice(0, 1).toUpperCase()), titles,
                this._flowCountdown(challenge, "Expires in"));
            card.append(head,
                this._flowSteps(
                    ["Sent", "Waiting", "Accepted"], 1),
                this._flowMoney(challenge),
                el("p", "t sm m",
                    (challenge.entryFeeUnits > 0
                        ? "Your stake is held while you wait. " +
                          "Cancel, or let it expire, and it " +
                          "comes back in full. "
                        : "Free practice — nothing is held. ") +
                    "This page checks itself — when they " +
                    "accept, your table appears here."));
            const row = el("div", "r wr");
            if (typeof this.onOpenWaiting === "function") {
                row.appendChild(this._flowButton(
                    "Open", "l", challenge,
                    (c) => this.onOpenWaiting(c, who, {
                        cancel: (x) => this._cancel(x)
                    })));
            }
            if (typeof this.onOpenLounge === "function") {
                row.appendChild(this._flowButton(
                    "Private lounge", "l", challenge,
                    (c) => this.onOpenLounge(
                        c, this._lastInviteName)));
            }
            if (challenge.canCancel !== false) {
                row.appendChild(this._flowButton(
                    "Cancel", "d", challenge,
                    (c) => this._cancel(c)));
            }
            card.appendChild(row);
            return card;
        }

        // accepted
        titles.append(
            el("span", "lb lm", "Challenge accepted"),
            el("span", "h", challenge.canEnter
                ? "Your table is ready"
                : "Setting up your table"),
            el("span", "t sm m", format));
        head.appendChild(titles);
        card.append(head,
            this._flowSteps(["Sent", "Waiting", "Accepted"], 3),
            this._flowMoney(challenge),
            el("p", "t sm m", challenge.canEnter
                ? "Both stakes are in the pot. Enter when " +
                  "you are ready — the frame starts when " +
                  "both players are at the table."
                : "The challenge filled. Your table is " +
                  "being set up — this page checks itself."));
        if (challenge.canEnter) {
            const row = el("div", "r wr");
            row.appendChild(this._flowButton(
                "Enter your table", "l", challenge,
                (c) => this._enter(c)));
            card.appendChild(row);
        }
        return card;
    }

    _renderFlow() {
        if (!this.flowEl) return;
        this._countdowns = [];
        const seen = new Set();
        const cards = [];
        const counts = { incoming: 0, waiting: 0 };
        for (const challenge of [...this.mine, ...this.challenges]) {
            const st = challenge && challengeFlowState(challenge);
            if (st === "incoming" || st === "waiting") counts[st] += 1;
        }
        // Incoming first: it is the one with a deadline.
        const all = [...this.mine, ...this.challenges];
        for (const state of ["incoming", "accepted", "waiting"]) {
            if ((state === "incoming" || state === "waiting") &&
                    counts[state] > 0) {
                cards.push(this._el("div",
                    "p3d-chal__flowlabel",
                    state === "incoming"
                        ? `FOR YOU · ${counts[state]}`
                        : `SENT · ${counts[state]}`));
            }
            for (const challenge of all) {
                if (!challenge || seen.has(challenge.id)) continue;
                if (challengeFlowState(challenge) !== state) {
                    continue;
                }
                seen.add(challenge.id);
                cards.push(this._flowCard(challenge, state));
            }
        }
        this.flowEl.replaceChildren(...cards);
        this._syncFlowTimer(cards.length > 0);
    }

    _syncFlowTimer(active) {
        if (active && !this._flowTimer && this._setTimer) {
            this._flowTicks = 0;
            this._flowTimer = this._setTimer(
                () => this._flowTick(), 1000);
            this._flowTimer?.unref?.();
        } else if (!active && this._flowTimer) {
            if (this._clearTimer) this._clearTimer(this._flowTimer);
            this._flowTimer = null;
        }
    }

    _flowTick() {
        const now = this._now();
        let expired = false;
        for (const { el, expiresAt } of this._countdowns) {
            el.textContent = countdownText(expiresAt, now);
            if (new Date(expiresAt).getTime() <= now) {
                expired = true;
            }
        }
        this._flowTicks += 1;
        const pollDue = this._flowTicks * 1000 >= this._pollMs;
        if ((expired || pollDue) && !this._refreshing &&
                this._acting.size === 0 &&
                this._joining.size === 0) {
            this._flowTicks = 0;
            this.refresh({ quiet: true });
        }
    }

    _renderCreateSummary() {
        if (!this.createSummary || !this.categorySelect) return;
        const category = this.categorySelect.value;
        const feeUsdt = Math.max(0,
            Math.floor(Number(this.feeInput?.value) || 0));
        const size = category === "BRACKET"
            ? Number(this.sizeSelect?.value) || 4 : 2;
        const who = this.pendingInvite?.username
            ? `Private duel for ${this.pendingInvite.username}. `
            : "New challenge. ";
        this.createSummary.textContent = category === "PRACTICE"
            ? `${who}Free practice — no stake, no prize. ` +
              "Expires in 10 minutes if unanswered."
            : `${who}Stake ${formatUsdt(feeUsdt * UNITS_PER_USDT)}` +
              ` · winner gets ${formatUsdt(modePrizeUnits(
                  feeUsdt * UNITS_PER_USDT, size))} after the ` +
              `${platformFeePercentText()} fee. Your stake is ` +
              "held when you throw it and refunded if you " +
              "cancel or it expires unanswered in 10 minutes.";
    }

    destroy() {
        this._syncFlowTimer(false);
        if (typeof this._unwatchProtoFit === "function") {
            this._unwatchProtoFit();
        }
    }

    _card(challenge, mine) {

        const el = (t, c, x) => this._el(t, c, x);

        const card = el("div", "cut pad c p3d-chal__card");

        // Step339: design row leads with the creator; the
        // server payload carries no creatorUsername yet
        // (escalated - masking call), so name only if present.
        const creator = challenge.creatorUsername ||
            challenge.creator?.username || null;
        const title = el("div", "h p3d-chal__title",
            (creator || CATEGORY_LABELS[challenge.category] ||
                challenge.category) +
            (Number.isInteger(challenge.creatorRating)
                ? ` · ${challenge.creatorRating.toLocaleString("en-US")}`
                : ""));

        const meta = el("div", "t sm m p3d-chal__meta",
            `${challengeVenueName(challenge)}` +
            ` · ${challenge.slotsFilled}/${challenge.size} players` +
            (challenge.status === "OPEN"
                ? ` · ${timeLeftText(challenge.expiresAt)}`
                : ` · ${challenge.status}`) +
            (challenge.championStreak > 0
                ? ` · Champion streak ${challenge.championStreak}` : "") +
            (challenge.isPrivate ? " · PRIVATE" : "") +
            (challenge.viewerRole === "INVITEE" &&
                challenge.status === "OPEN"
                ? " · you are invited" : "") +
            (challenge.winnerId
                ? ` · Winner ${challenge.winnerId.slice(0, 8)}…` : ""));

        const moneyCol = el("span", "p3d-chal__money");
        moneyCol.append(
            el("b", null, challenge.entryFeeUnits > 0
                ? formatUsdt(challenge.entryFeeUnits) : "Free"),
            el("span", null, challenge.entryFeeUnits > 0
                ? `win ${formatUsdt(modePrizeUnits(
                    challenge.entryFeeUnits,
                    challenge.size || 2), { fixed2: true })
                    .replace(/ USDT$/, "")}` : "practice"));
        card.append(el("span", "p3d-chal__disc",
            (creator || "?").slice(0, 1).toUpperCase()),
            title, meta, moneyCol);
        // Plan P4 per-row result: the server marks MY rows
        // WON / LOST once completed (null otherwise). Only
        // those two literals render - any other value, and
        // open-board rows, show nothing.
        if (mine && (challenge.result === "WON" ||
                challenge.result === "LOST")) {
            card.appendChild(el("div",
                "p3d-chal__result " +
                    (challenge.result === "WON" ? "won" : "lost"),
                challenge.result));
        }
        const stakeRow = el("div", "r sb");
        const stake = el("span", "c");
        stake.append(el("span", "lb", "Stake"),
            el("span", "am u",
                formatUsdt(challenge.entryFeeUnits)));
        const players = el("span", "c");
        players.append(el("span", "lb", "Players"),
            el("span", "h",
                `${challenge.slotsFilled}/${challenge.size}`));
        stakeRow.append(stake, players);
        card.appendChild(stakeRow);

        const row = el("div", "r sb p3d-chal__row");
        let hasButtons = false;

        // Server viewer flags decide; a flagless fixture keeps
        // the old board behaviour (JOIN on open, CANCEL in mine).
        const canJoin = typeof challenge.canJoin === "boolean"
            ? challenge.canJoin : challenge.status === "OPEN";
        const canCancel = typeof challenge.canCancel === "boolean"
            ? challenge.canCancel
            : (mine && challenge.status === "OPEN");
        const canDecline = challenge.canDecline === true;

        if (canJoin) {
            const join = el("button", "b s l p3d-btn", "PLAY");
            join.setAttribute?.("aria-label", "Join challenge");
            join.type = "button";
            join.disabled = this._joining.has(challenge.id);
            join.addEventListener("click", () => typeof this.onConfirmJoin === "function" ? this.onConfirmJoin(challenge) : this._join(challenge));
            row.appendChild(join);
            hasButtons = true;
        }

        if (canDecline) {
            const decline = el("button", "b s q p3d-btn", "DECLINE");
            decline.type = "button";
            decline.disabled = this._acting.has(challenge.id);
            decline.addEventListener("click",
                () => this._decline(challenge));
            row.appendChild(decline);
            hasButtons = true;
        }

        if (canCancel) {
            const cancel = el("button", "b s d p3d-btn", "CANCEL");
            cancel.type = "button";
            cancel.disabled = this._acting.has(challenge.id);
            cancel.addEventListener("click", () => this._cancel(challenge));
            row.appendChild(cancel);
            hasButtons = true;
        }

        // P0-1 ENTER: a filled challenge the viewer is seated
        // in. Server canEnter/viewerMatchId decides (bracket:
        // their node's match); a flagless fixture falls back
        // to currentMatchId for non-bracket tables only.
        const canEnter = typeof challenge.canEnter === "boolean"
            ? challenge.canEnter
            : (mine && challenge.category !== "BRACKET" &&
                Boolean(challenge.currentMatchId) &&
                (challenge.status === "IN_PROGRESS" ||
                    challenge.status === "PLAYING"));
        if (canEnter) {
            const enter = el("button", "b s l p3d-btn", "ENTER TABLE");
            enter.type = "button";
            enter.disabled = this._acting.has(challenge.id);
            enter.addEventListener("click", () => this._enter(challenge));
            row.appendChild(enter);
            hasButtons = true;
        }

        if (mine && challenge.status === "COMPLETED") {
            const rematch = el("button", "b s l p3d-btn", "REMATCH");
            rematch.type = "button";
            rematch.disabled = this._acting.has(challenge.id);
            rematch.addEventListener("click", () => this._rematch(challenge));
            row.appendChild(rematch);
            hasButtons = true;
        }

        if (hasButtons) {
            card.appendChild(row);
        }

        return card;

    }


    _renderKing() {
        if (!this.kingEl) return;
        const el = (t, c, x) => this._el(t, c, x);
        this.kingEl.replaceChildren();
        const king = this.challenges.find(
            (c) => c.category === "KING" && c.status === "OPEN");
        const words = el("div", "c f1");
        const titleRow = el("span", "r wr");
        titleRow.append(el("span", "h p3d-chal__king-title", "King of the Table"));
        if (king) titleRow.appendChild(el("span", "tg v", "Live"));
        words.append(titleRow, el("span", "t m",
            king
                ? `Champion streak ${king.championStreak || 0}. ` +
                  "Beat the holder to take the crown."
                : "No King of the Table is open right now. " +
                  "Throw one and hold the table."));
        this.kingEl.append(el("span", "h go", "\u265b"), words);
        if (king) {
            const stake = el("div", "c");
            stake.append(el("span", "lb", "Challenger stake"),
                el("span", "am u", formatUsdt(king.entryFeeUnits)));
            this.kingEl.appendChild(stake);
            const canJoin = typeof king.canJoin === "boolean"
                ? king.canJoin : true;
            if (canJoin) {
                const join = el("button", "b l p3d-btn",
                    "Take the table");
                join.type = "button";
                join.disabled = this._joining.has(king.id);
                join.addEventListener("click",
                    () => typeof this.onConfirmJoin === "function" ? this.onConfirmJoin(king) : this._join(king));
                this.kingEl.appendChild(join);
            }
        } else {
            const throwKing = el("button", "b l p3d-btn",
                "Throw a King challenge");
            throwKing.type = "button";
            throwKing.addEventListener("click", () => {
                if (this.categorySelect) {
                    this.categorySelect.value = "KING";
                }
                this._formTouched = true;
                this._syncCategory();
                this.throwForm?.scrollIntoView?.({
                    behavior: this._reducedMotion()
                        ? "auto" : "smooth",
                    block: "center" });
            });
            this.kingEl.appendChild(throwKing);
        }
    }

    _renderTiers() {
        if (!this.tiersEl) return;
        const el = (t, c, x) => this._el(t, c, x);
        this.tiersEl.replaceChildren();
        const byTier = new Map();
        for (const c of this.challenges) {
            if (!c.tier) continue;
            const cur = byTier.get(c.tier);
            if (cur === undefined ||
                    c.entryFeeUnits < cur) {
                byTier.set(c.tier, c.entryFeeUnits);
            }
        }
        for (const [tier, fee] of byTier) {
            const cell = el("div", "st r");
            const words = el("span", "c");
            words.append(el("span", "lb", `${tier} tier`),
                el("span", "am u", formatUsdt(fee)));
            cell.append(el("span", "h go", "\u25c6"), words);
            this.tiersEl.appendChild(cell);
        }
    }

    _renderFilters() {
        if (!this.filtersEl) return;
        const el = (t, c, x) => this._el(t, c, x);
        // Step450A: existing chips paint in place when
        // the tier set is unchanged (focus/scroll stay).
        const tiersNow = ["All tiers",
            ...new Set(this.challenges
                .map((c) => c.tier).filter(Boolean))];
        const tierKey = tiersNow.join("|");
        if (this._filterTierKey === tierKey &&
                this.filtersEl.children &&
                this.filtersEl.children.length) {
            for (const b of this.filtersEl
                    .querySelectorAll?.("button") || []) {
                const on = b.textContent === this.typeFilter ||
                    b.textContent === this.tierFilter;
                b.classList?.toggle?.("on", on);
                b.setAttribute?.("aria-pressed",
                    on ? "true" : "false");
            }
            return;
        }
        this._filterTierKey = tierKey;
        this.filtersEl.replaceChildren();
        const seg = (values, current, pick) => {
            const wrap = el("div", "sg");
            for (const value of values) {
                const b = el("button",
                    value === current ? "on" : "", value);
                b.type = "button";
                b.addEventListener("click", () => {
                    // Step446A: paint the chip in place and
                    // re-filter only the open grid (surviving
                    // cards keep their nodes). Full _render()
                    // rebuilt flow/king/tiers/filters/grids
                    // on every select - the refresh flash.
                    pick(value);
                    for (const sib of wrap.children || []) {
                        const on = sib === b;
                        if (sib.classList) {
                            sib.classList.toggle("on", on);
                        } else {
                            sib.className = on ? "on" : "";
                        }
                        sib.setAttribute?.("aria-pressed",
                            on ? "true" : "false");
                    }
                    this._renderOpenGrid({ animate: true,
                        reuseCards: true });
                });
                wrap.appendChild(b);
            }
            return wrap;
        };
        const tiers = ["All tiers",
            ...new Set(this.challenges
                .map((c) => c.tier).filter(Boolean))];
        const left = el("div", "r wr");
        left.append(
            seg(["All", "Duel", "Bracket", "King"],
                this.typeFilter,
                (v) => { this.typeFilter = v; }),
            seg(tiers, this.tierFilter,
                (v) => { this.tierFilter = v; }));
        this.filtersEl.appendChild(left);
    }

    /** Step450A: changed-data render keeping the page
     * scroll position and, when the focused control is
     * rebuilt, focus on its same-label successor. */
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
        // Step452A: an action render disables the focused
        // button (joining/acting); its successor cannot take
        // focus yet, and by the failure render focus is on
        // <body>, so the label must be retained across both
        // renders (probe P+L: ACCEPT node+focus lost).
        const want = label || this._pendingFocusLabel || null;
        this._render();
        if (scroller && top !== null) scroller.scrollTop = top;
        if (want && this.doc &&
                !this.element.contains(this.doc.activeElement)) {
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

        // Bracket size only applies to Bracket Cup; the select
        // stays visible but the server ignores it otherwise.
        if (this.sizeSelect) {
            this.sizeSelect.style.display =
                this.categorySelect.value === "BRACKET" ? "" : "none";
        }

        if (this.state === "loading") {
            this._loadingStatus = true;
            this.status.textContent = "Loading challenges…";
        } else if (this.state === "error") {
            this._loadingStatus = false;
            this.status.textContent =
                challengeFailureText("load", this.error);
        } else if (this._loadingStatus) {
            // Loaded (empty lists included): the placeholder
            // has done its job. An action message set since
            // cleared the flag in _setStatus and survives.
            this._loadingStatus = false;
            this.status.textContent = "";
        }

        this._renderFlow();
        if (this.mineStatsEl) {
            this.mineStatsEl.textContent =
                challengeStatsText(this.mineStats);
        }
        this._renderCreateSummary();
        this._renderKing();
        this._renderTiers();
        this._renderFilters();
        this._renderOpenGrid();
        this._renderList(this.mineGrid, this.mine, true,
            "Challenges you throw or join will show " +
            "here. Throw one from the open board to " +
            "get started.");

    }

    _renderList(grid, list, mine, emptyText, reuseCards) {
        if (!grid) return;
        const nodes = [];
        if (list.length === 0) {
            const emp = this._el("div", "emp");
            emp.append(
                this._el("div", "h",
                    mine ? "No challenges yet"
                        : "No open challenges"),
                this._el("div", "t m p3d-chal__meta",
                    emptyText));
            nodes.push(emp);
        } else {
            // Step446A: filter-only updates reuse surviving
            // card nodes (no re-mount, no entrance replay on
            // cards that never left). Full renders rebuild
            // fresh so figures/buttons are never stale.
            if (!mine && (!reuseCards ||
                    !this._openCardNodes)) {
                this._openCardNodes = new Map();
            }
            for (const challenge of list) {
                const key = `${mine ? "m" : "o"}:` +
                    `${challenge.id}`;
                let node = reuseCards
                    ? this._openCardNodes.get(key) : null;
                if (!node) {
                    node = this._card(challenge, mine);
                    if (!mine) {
                        this._openCardNodes.set(key, node);
                    }
                }
                nodes.push(node);
            }
        }
        grid.replaceChildren(...nodes);
    }

    _renderOpenGrid(options = {}) {
        const filtered = this.challenges.filter((c) =>
            (this.typeFilter === "All" ||
                (CATEGORY_LABELS[c.category] || "")
                    .startsWith(this.typeFilter) ||
                c.category === this.typeFilter.toUpperCase()) &&
            (this.tierFilter === "All tiers" ||
                c.tier === this.tierFilter));
        if (this.openSection) {
            this.openSection.textContent =
                "OPEN BOARD \u00b7 ANYONE CAN ACCEPT" +
                (filtered.length
                    ? ` \u00b7 ${filtered.length}` : "");
        }
        this._renderList(this.openGrid, filtered, false,
            this.challenges.length
                ? "Try different filters, or throw a " +
                    "challenge of your own below."
                : "Throw the first one below and wait " +
                    "for a player to join.",
            options.reuseCards === true);
        if (options.animate && this.openGrid?.classList) {
            this.openGrid.classList.remove("is-filtering");
            // Restart the entrance on the grid only.
            void this.openGrid.offsetWidth;
            this.openGrid.classList.add("is-filtering");
        }
    }

}
