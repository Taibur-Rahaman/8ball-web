import { formatUsdt } from "../../shared/money.js";
import { slotUrl, guardBrandImage } from "./branding.js";
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";
// Step 267 (backlog A11 phase 8): the status map lives in
// tournamentStatus.js (eager, shared with the detail view);
// re-exported here so this module's public shape is
// unchanged for existing importers.
import { STATUS_DISPLAY, describeStatus }
    from "./tournamentStatus.js";
import {
    paintTab, wireTabKeys, wireTabPanel, labelTabPanel
} from "./tablist.js";
import {
    modeWinnerMultiple, platformFeePercentText
} from "../../match/StakeConfig.js";

export { STATUS_DISPLAY, describeStatus };

// ============================================================
// TOURNAMENT LOBBY VIEW
// ============================================================
//
// The list of tournaments a player can look at and enter.
//
// ---- EVERY NUMBER ON THIS SCREEN IS THE SERVER'S ----
// Entry fee, prize pool, player count, capacity, status and
// registration deadline all arrive from GET /api/tournaments and
// are rendered as they came. This file computes no pool, derives
// no prize and infers no status. The one thing it works out for
// itself is whether to grey out a button, and greying out a
// button is not authorization - POST /register re-decides every
// condition server-side, so a player who edits the DOM to enable
// a Join button gets the same refusal they would have got by not
// bothering.
//
// ---- NO SECOND UI FRAMEWORK ----
// Same overlay shell (p3d-over / p3d-over__card), same button
// class (p3d-btn), same style-injection pattern and the same
// {ok, ...} client contract as LobbyView, ProfileView and
// LeaderboardView. A tournament card is a card in the same
// design system, not a new one.
//
// ---- MOBILE ----
// The grid collapses to one column under 720px and every
// interactive control keeps a 44px minimum height, matching the
// touch target size the rest of the UI already uses. Nothing on
// the card can overflow horizontally: the name wraps, the meta
// row wraps, and the fee/pool figures are short by construction.

const STYLE_ID = "pool3d-tournament-style";

/**
 * Does this look like one of the server's stable error codes?
 *
 * SCREAMING_SNAKE, 1-40 characters, nothing else. Every code the
 * API actually returns matches - TOURNAMENT_FULL,
 * REGISTRATION_CLOSED, REQUEST_FAILED, TIMEOUT, NETWORK - and
 * nothing that carries internal detail can: SQL has spaces and
 * punctuation, a stack frame has dots and colons, a path has
 * slashes, a uuid has lowercase hex and dashes.
 *
 * An allowlist rather than a blocklist of dangerous characters,
 * because a blocklist has to anticipate the next leak and this
 * does not.
 *
 * Duplicated in TournamentDetailView rather than shared: the two
 * files already own their own copies of every other helper, and a
 * four-line predicate is a smaller cost than a new module in the
 * dependency graph of a screen that renders during a match.
 *
 * @param {*} value
 * @returns {boolean}
 */
export function isCodeShaped(value) {
    return typeof value === "string" &&
        /^[A-Z][A-Z0-9_]{0,39}$/.test(value);
}

const CSS = `
/* Step 293 (2026-12-22): dead tour note removed (badge tones kept: dynamic); provably selector-only in production, no dynamic construction. */
/* Step 291 (2026-12-22): dead tour head removed; provably selector-only in production, no dynamic construction. */
.p3d-tour { --p3d-gold: #e9c877; }
.p3d-tour .p3d-over__card {
    width: min(1100px, 96vw);
    max-width: 96vw;
    max-height: 92vh;
    overflow-y: auto;
    overflow-x: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 26px);
}

.p3d-tour__title {
    font: 800 clamp(15px, 1.9vw, 22px)/1 system-ui, sans-serif;
    letter-spacing: 0.06em;
    color: var(--p3d-gold);
}
/* ---- CP170 / Phase 5: 300px is SAFE, and here is why ----
 *
 * A 300px track minimum looks like it would overflow a 320px
 * screen once the card's 12px side padding is counted. It does
 * not, and the reason is auto-fill plus the single-column
 * override in the 720px block below: every viewport narrow
 * enough to be at risk is already below that breakpoint, so the
 * 300px minimum never applies there.
 *
 * Left exactly as it is. The override is the fix and it was
 * already present; changing the minimum here would be a second,
 * redundant guard that future readers would have to reconcile
 * with this one. Both halves are now commented so neither gets
 * "tidied away" as dead. */
.p3d-tour__grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    gap: clamp(10px, 1.4vw, 16px);
    margin-top: clamp(12px, 1.6vw, 18px);
}
.p3d-tour__card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: clamp(12px, 1.4vw, 16px);
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.1);
    min-width: 0;
}
.p3d-tour__card--mine {
    border-color: rgba(233, 200, 119, 0.45);
    background: rgba(233, 200, 119, 0.07);
}
.p3d-tour__name {
    font: 800 clamp(12px, 1.2vw, 15px)/1.3 system-ui, sans-serif;
    letter-spacing: 0.04em;
    color: #fff;
    overflow-wrap: anywhere;
}
.p3d-tour__badge {
    align-self: flex-start;
    padding: 4px 10px;
    border-radius: 999px;
    font: 800 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.1em;
    background: rgba(255, 255, 255, 0.09);
    color: rgba(255, 255, 255, 0.75);
}
.p3d-tour__badge--open {
    background: rgba(120, 220, 150, 0.16);
    color: #8fe3ac;
}
.p3d-tour__badge--live {
    background: rgba(233, 200, 119, 0.18);
    color: var(--p3d-gold);
}
.p3d-tour__badge--closed { opacity: 0.7; }
.p3d-tour__meta {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
}
.p3d-tour__cell { min-width: 0; }
.p3d-tour__label {
    display: block;
    font: 700 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.12em;
    color: rgba(255, 255, 255, 0.42);
}
.p3d-tour__value {
    display: block;
    font: 800 clamp(11px, 1.05vw, 13px)/1.4 system-ui, sans-serif;
    color: #fff;
    overflow-wrap: anywhere;
}
.p3d-tour__value--gold { color: var(--p3d-gold); }
.p3d-tour__actions { display: flex; gap: 8px; flex-wrap: wrap; }
.p3d-tour__actions .p3d-btn { flex: 1 1 auto; min-height: 40px; }
.p3d-btn--disabled {
    opacity: 0.4;
    cursor: not-allowed;
}
.p3d-tour__empty,
.p3d-tour__status {
    padding: clamp(18px, 3vw, 34px) 8px;
    text-align: center;
    font: 600 clamp(11px,1vw,12px)/1.6 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.55);
}
.p3d-tour__error { color: #ff9c9c; }

@media (max-width: 720px) {
    .p3d-tour .p3d-over__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 14px 12px calc(14px + env(safe-area-inset-bottom));
    }
    /* CP170: see style.css:19-39. 100vh is the iOS layout
     * viewport and clips the bottom of the tournament list. */
    @supports (max-height: 100dvh) {
        .p3d-tour .p3d-over__card { max-height: 100dvh; }
    }
    /* CP170 / Phase 5: this single-column override is what keeps
     * the 300px minmax above from overflowing a 320px screen.
     * It is load-bearing, not cosmetic - see the note at the
     * grid declaration. */
    .p3d-tour__grid { grid-template-columns: minmax(0, 1fr); }
    .p3d-tour__actions .p3d-btn { min-height: 44px; }
    
}

/* Wave 26 B15: prototype tournament page (lobby half). */
.px.p3d-tour { display:flex; flex-direction:column; }
.px:not(.P) .pst { display:none; }
.px.p3d-tour .p3d-over__card { width:100%; max-width:none; height:100%; max-height:none; padding:0; border:0; border-radius:0; background:transparent; box-shadow:none; display:flex; flex-direction:column; overflow:hidden; }
.px .p3d-tour__grid { display:flex; flex-direction:column; gap:.4em; margin:0; }
.px .p3d-tour__card { border:0; border-radius:0; padding:.7em 1em; background:rgba(237,239,232,.05); }
.px .p3d-tour__card--featured { padding:1.2em; }
.px .p3d-tour__name { font:800 2.4em/1 var(--fc); text-transform:uppercase; color:var(--tx); }
.px .p3d-tour__badge { border-radius:2px; font:700 max(11px,1.05em)/1 var(--fb); letter-spacing:.06em; text-transform:uppercase; padding:.35em .5em; }
.px .p3d-tour__meta { display:flex; gap:1.4em; flex-wrap:wrap; }
.px .p3d-tour__label { font:700 max(11px,1.15em)/1 var(--fc); letter-spacing:.08em; text-transform:uppercase; color:var(--mu); }
.px .p3d-tour__value { font:800 1.8em/1 var(--fc); color:var(--tx); }
.px .p3d-tour__value--gold { color:var(--go); }
.px .p3d-tour__status, .px .p3d-tour__empty { font:600 1.3em/1.35 var(--fb); color:var(--mu); padding:0; text-align:left; }
.px .p3d-tour__error { color:var(--rd); }
.px .p3d-btn { min-height:max(41px,3.2em); padding:0 1em; font:800 1.35em/1 var(--fc); letter-spacing:.05em; text-transform:uppercase; border-radius:0; clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em); }

/* Step 328 Batch C: Knockouts toward the design concept - size
   tabs (4/8/16) + venue-art carousel + ENTRY/PRIZE/SEATED card +
   full-width JOIN, rounded green-black, lime #c6ff5a, capped
   two-column desktop. Honest states unchanged: prize is the
   server pool (no invented winner-gets), JOIN still confirms. */
.px.b328-ko .pbd { gap:10px; padding:12px 14px 30px; }
.px.b328-ko .pbd > .t { font-size:12.5px; line-height:1.4; margin:0; }
.px.b328-ko .p3d-tour__status { font-size:13px; }
.px.b328-ko .b328-ko__tabs { display:flex; gap:7px; align-items:center; }
.px.b328-ko .b328-ko__tab { flex:1 1 0; min-height:40px;
    border-radius:10px; background:#161f16; color:#a9b2a2;
    border:1px solid rgba(237,239,232,.14);
    font:800 14px/1 var(--fc); letter-spacing:.06em; }
.px.b328-ko .b328-ko__tab.on { background:#c6ff5a; color:#0b0f05;
    border-color:#c6ff5a; }
.px.b328-ko .b328-ko__mine { flex:none; min-height:38px;
    padding:0 14px; border-radius:10px; background:#20291a;
    color:#f7d250; border:1px solid rgba(247,210,80,.5);
    font:800 13px/1 var(--fc); letter-spacing:.06em; }
.px.b328-ko .b328-ko__carousel { display:flex; flex-direction:column;
    gap:8px; }
.px.b328-ko .p3d-tour__card--featured { display:flex;
    flex-direction:column; gap:9px; padding:0 0 12px;
    border-radius:18px; clip-path:none; overflow:hidden;
    background:#161f16; border:1px solid rgba(237,239,232,.12);
    align-items:stretch; }
.px.b328-ko .p3d-tour__card--featured::before { display:none; }
.px.b328-ko .b328-ko__art { position:relative; height:168px;
    flex:none; background:#0d120d; }
.px.b328-ko .b328-ko__art img { width:100%; height:100%;
    display:block; object-fit:cover; }
.px.b328-ko .b328-ko__art .p3d-tour__badge { position:absolute;
    left:12px; bottom:10px; }
.px.b328-ko .p3d-tour__card--featured .p3d-tour__name {
    font-size:24px; padding:2px 14px 0; }
.px.b328-ko .p3d-tour__badge { border-radius:999px; font-size:11px;
    padding:4px 9px; background:rgba(13,18,13,.82); color:#c6ff5a;
    border:1px solid rgba(198,255,90,.45); align-self:flex-start;
    margin:0 14px; }
.px.b328-ko .b328-ko__art .p3d-tour__badge { margin:0; }
.px.b328-ko .p3d-tour__meta { display:grid; gap:8px;
    grid-template-columns:repeat(4, minmax(0,1fr));
    padding:0 14px; }
.px.b328-ko .p3d-tour__cell { gap:2px; }
.px.b328-ko .p3d-tour__label { font-size:11px; }
.px.b328-ko .p3d-tour__value { font-size:16px; white-space:nowrap; }
.px.b328-ko .b328-ko__seated { margin:0 14px; height:7px;
    border-radius:999px; background:rgba(237,239,232,.14);
    overflow:hidden; }
.px.b328-ko .b328-ko__seated > i { display:block; height:100%;
    background:#c6ff5a; border-radius:999px; }
.px.b328-ko .p3d-tour__actions { display:flex; gap:8px;
    padding:0 14px; flex-wrap:nowrap; }
.px.b328-ko .p3d-tour__actions .b { min-height:50px; padding:0 14px;
    font-size:15px; border-radius:13px; clip-path:none; }
.px.b328-ko .p3d-tour__actions .b::before { display:none; }
.px.b328-ko .p3d-tour__join { flex:1 1 auto; background:#c6ff5a;
    color:#0b0f05; }
.px.b328-ko .p3d-tour__actions .b.q { flex:none; background:#20291a;
    color:#eef1e8; }
.px.b328-ko .b328-ko__nav { display:flex; align-items:center;
    gap:10px; }
.px.b328-ko .b328-ko__arrow { width:44px; height:44px; flex:none;
    border-radius:12px; background:#161f16; color:#c6ff5a;
    border:1px solid rgba(198,255,90,.4); font-size:20px; }
.px.b328-ko .b328-ko__arrow[disabled] { opacity:.35; }
.px.b328-ko .b328-ko__dots { flex:1; display:flex; gap:6px;
    justify-content:center; }
.px.b328-ko .b328-ko__dots > i { width:22px; height:5px;
    border-radius:999px; background:rgba(237,239,232,.2); }
.px.b328-ko .b328-ko__dots > i.on { background:#c6ff5a; }
.px.b328-ko .sec .h { font-size:14px; letter-spacing:.09em; }
.px.b328-ko .p3d-tour__grid { display:flex; flex-direction:column;
    gap:7px; }
.px.b328-ko .p3d-tour__grid .p3d-tour__card { display:grid;
    grid-template-columns:minmax(0,1fr) auto; column-gap:12px;
    row-gap:3px; align-items:center; padding:10px 12px;
    border-radius:14px; background:#161f16;
    border:1px solid rgba(237,239,232,.09); }
.px.b328-ko .p3d-tour__grid .p3d-tour__name { font-size:16px; }
.px.b328-ko .p3d-tour__grid .p3d-tour__badge { margin:0;
    justify-self:start; }
.px.b328-ko .p3d-tour__grid .p3d-tour__meta { padding:0;
    grid-template-columns:repeat(2, minmax(0,1fr));
    grid-column:1; }
.px.b328-ko .p3d-tour__grid .p3d-tour__value { font-size:14px; }
.px.b328-ko .p3d-tour__grid .p3d-tour__actions { padding:0;
    grid-row:1 / span 3; grid-column:2; flex-direction:column; }
.px.b328-ko .p3d-tour__grid .p3d-tour__actions .b {
    min-height:40px; font-size:13px; border-radius:11px; }
.px.b328-ko .p3d-tour__empty { font-size:13px; padding:14px 4px; }
@media (min-width:700px) {
    /* Phone-landscape design: carousel left, join/list right. */
    .px.b328-ko .pbd { width:100%; max-width:980px;
        margin-inline:auto; padding:14px 18px 30px; }
    .px.b328-ko .b328-ko__art { height:210px; }
    .px.b328-ko .b328-ko__layout { display:grid; gap:14px;
        grid-template-columns:1.15fr 1fr; align-items:start; }
}
@media (min-width:700px) and (max-height:560px) {
    /* Phone landscape: art left, entry/join right, JOIN in frame. */
    .px.b328-ko .pbd > .t { white-space:nowrap; overflow:hidden;
        text-overflow:ellipsis; }
    .px.b328-ko .p3d-tour__card--featured { display:grid;
        grid-template-columns:1fr 1.1fr; column-gap:12px;
        padding:0 12px 12px 0; align-items:center; }
    .px.b328-ko .b328-ko__art { grid-row:1 / span 5; height:100%;
        min-height:178px; }
    .px.b328-ko .p3d-tour__card--featured .p3d-tour__name {
        padding:10px 0 0; font-size:21px; }
    .px.b328-ko .p3d-tour__meta { padding:0; }
    .px.b328-ko .b328-ko__seated { margin:0; }
    .px.b328-ko .p3d-tour__actions { padding:0; }
    .px.b328-ko .p3d-tour__actions .b { min-height:46px; }
}

/* Step 340 Knockouts (FinalKnockoutsP/L): task page, no tab
   bar in design (chrome escalation to parent); P carousel
   card 274px/r24 centred with peek, arrows+progress row,
   ENTRY/PRIZE POOL/SEATED card r20, JOIN 52px pinned above
   fold; L art left, entry/join right, JOIN in 390 frame.
   Prize stays server pool - no invented winner-gets/3.6x. */
.px.b328-ko .b328-ko__art{height:274px;border-radius:24px;
  overflow:hidden}
.px.b328-ko .p3d-tour__card--featured{border-radius:24px}
.px.b328-ko .b328-ko__tab{min-height:40px;border-radius:10px}
.px.b328-ko .b328-ko__mine{border-radius:10px;min-height:38px}
.px.b328-ko .p3d-tour__actions{position:sticky;bottom:0;
  padding:10px 14px calc(10px + env(safe-area-inset-bottom,0px));
  background:linear-gradient(180deg,transparent,#0d120d 35%)}
.px.b328-ko .p3d-tour__actions .b{min-height:52px;
  border-radius:14px}
.px.b328-ko .p3d-tour__grid .p3d-tour__card{border-radius:16px}
.px.b328-ko .b328-ko__carousel,.px.b328-ko .p3d-tour__card{
  animation:s340rise .35s ease both}
.px.b328-ko button:active{transform:scale(.97)}
@keyframes s340rise{from{opacity:0;transform:translateY(6px)}
  to{opacity:1;transform:none}}
@media (max-width:620px){
  .px.b328-ko .pbd{padding:10px 16px 18px;gap:9px}
  .px.b328-ko .b328-ko__art{height:min(274px,70vw)}
}
@media (min-width:700px) and (max-height:560px){
  .px.b328-ko .b328-ko__art{height:100%;min-height:252px;
    border-radius:24px}
  .px.b328-ko .p3d-tour__actions .b{min-height:46px}
  .px.b328-ko .pbd{padding-bottom:10px}
}
@media (prefers-reduced-motion:reduce){
  .px.b328-ko *{animation:none!important;
    transition:none!important}}

/* Step353 batch3 (FinalKnockoutsP/L): carousel peek +
   progress, seated panel, JOIN sticky, labels 10-11px. */
.px.b328-ko .b328-ko__intro{font-size:13px}
.px.b328-ko .b328-ko__carrow{display:flex;gap:10px;align-items:stretch}
.px.b328-ko .b328-ko__carrow>.p3d-tour__card--featured{flex:1 1 auto;min-width:0}
.px.b328-ko .b328-ko__peek{flex:0 0 44px;border-radius:18px;border:1px solid #283528;background:linear-gradient(180deg,#1a2417,#0d120d);color:#a9b2a2;font:800 11px var(--fc);writing-mode:vertical-rl;cursor:pointer;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.px.b328-ko .b328-ko__nav{display:flex;align-items:center;gap:12px;justify-content:center;padding:8px 0}
.px.b328-ko .b328-ko__arrow{width:44px;height:44px;border-radius:50%;border:1px solid #283528;background:#161f16;color:#eef1e8;font-size:22px;cursor:pointer}
.px.b328-ko .b328-ko__dots{display:flex;gap:6px}
.px.b328-ko .b328-ko__dots i{width:22px;height:4px;border-radius:2px;background:rgba(237,239,232,.18)}
.px.b328-ko .b328-ko__dots i.on{background:#c6ff5a}
.px.b328-ko .p3d-tour__label{font-size:11px;letter-spacing:.08em}
.px.b328-ko .p3d-tour__actions{position:sticky;bottom:12px}
.px.b328-ko .p3d-tour__join{min-height:52px;flex:1 1 auto}

/* Step355A playflow round2 (FinalKnockoutsP/L): reserve
   live CurrencyHud slot, back/title y85, tabs y141,
   intro line under tabs, carousel art 274 with name over
   art, ENTRY/PRIZE POOL/SEATED panel, JOIN sticky.
   Server prize pool kept, no invented winner-gets. */
.px.b328-ko .pt{padding:85px 16px 0;align-items:flex-start;gap:12px}
.px.b328-ko .pt .h{font-size:28px;line-height:1.21}
.px.b328-ko .pt .wm{display:none}
.px.b328-ko .pbd{padding:10px 16px 24px;gap:10px}
.px.b328-ko .b328-ko__tabs{order:1}
.px.b328-ko .b328-ko__intro{order:2;font-size:12px}
.px.b328-ko .p3d-tour__status{order:3}
.px.b328-ko .b328-ko__layout{order:4}
.px.b328-ko .b328-ko__tab{text-transform:none;font-size:13.5px}
.px.b328-ko .p3d-tour__card--featured{position:relative}
.px.b328-ko .b328-ko__art{height:274px}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__name{
 position:absolute;top:238px;left:14px;z-index:2;padding:0;
 font-size:30px;text-shadow:0 2px 12px rgba(0,0,0,.8)}
.px.b328-ko .p3d-tour__meta{grid-template-columns:1fr 1fr 1fr;
 padding:12px 14px 0}
.px.b328-ko .p3d-tour__value{font-size:20px}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .pt{padding:54px 14px 0}
 .px.b328-ko .pt .h{font-size:24px;line-height:1}
 .px.b328-ko .bk{width:38px;height:38px;min-height:38px}
 .px.b328-ko .pbd{padding:8px 14px 12px;max-width:none}
 .px.b328-ko .b328-ko__art{height:210px;min-height:210px}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__name{top:172px;font-size:24px}
}
@media (min-width:1100px){
 .px.b328-ko .pbd{max-width:none;padding-inline:clamp(16px,3vw,48px)}
 .px.b328-ko .pt{padding-inline:clamp(16px,3vw,48px)}
}

/* Step357 pixel round3 (FinalKnockoutsP/L): art card and
   entry panel separate (was one tall card), title centred
   on back row (y91), tabs sentence case, MY BRACKET in
   head row when entered, seated line, L meta no overlap. */
.px.b328-ko .pt{align-items:center}
.px.b328-ko .b328-ko__mine{margin-left:auto}
.px.b328-ko .p3d-tour__card--featured{background:none;border:0;padding:0;box-shadow:none;clip-path:none}
.px.b328-ko .p3d-tour__card--featured::before{display:none}
.px.b328-ko .b328-ko__art{border:1px solid #3a4a33}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__meta{margin-top:14px;background:linear-gradient(180deg,#161f16,#0d120d);border:1px solid #283528;border-bottom:0;border-radius:20px 20px 0 0;padding:14px 15px 4px;grid-template-columns:1fr 1fr;row-gap:8px}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__meta .p3d-tour__cell:nth-child(4){display:none}
.px.b328-ko .b328-ko__seated{height:6px;border-radius:3px;background:rgba(237,239,232,.14);overflow:hidden;margin:0 15px;background:#0d120d;border:1px solid #283528;border-top:0;border-bottom:0;padding:8px 15px 0}
.px.b328-ko .b328-ko__seatedline{background:#0d120d;border:1px solid #283528;border-top:0;border-radius:0 0 20px 20px;padding:6px 15px 13px;font:600 12.5px var(--fb);color:var(--mu)}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__actions{padding:12px 0 0;background:none}
.px.b328-ko .p3d-tour__join{flex:1 1 auto}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__meta{grid-template-columns:1fr 1fr}
 .px.b328-ko .p3d-tour__value{font-size:17px;white-space:nowrap}
 .px.b328-ko .b328-ko__layout{gap:14px}
}


/* Step358 pixel round4 (FinalKnockoutsP/L): segmented tab
   tray, centred 274 art (was full-width), one-line intro,
   ENTRY/PRIZE panel with SEATED label+count row, JOIN in
   panel; L head/tabs/intro in right column, art left at
   design slot, panel right, JOIN in frame. Server prize
   pool kept, no winner-gets invented. */
.px.b328-ko .b328-ko__tabs{background:#161f16;border:1px solid rgba(237,239,232,.1);border-radius:14px;padding:5px}
.px.b328-ko .b328-ko__tab{border:0;background:transparent}
.px.b328-ko .b328-ko__tab.on{background:#c6ff5a}
.px.b328-ko .b328-ko__intro{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.px.b328-ko .b328-ko__art{width:min(274px,100%);margin-inline:auto}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__name{left:max(17px,calc(50% - 120px))}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__value{font-size:24px}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__meta .p3d-tour__cell:nth-child(3){grid-column:1/-1;display:flex;justify-content:space-between;align-items:baseline;margin-top:6px}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__meta .p3d-tour__cell:nth-child(3) .p3d-tour__value{font-size:15px;color:#a9b2a2}
.px.b328-ko .b328-ko__seatedline{border-radius:0;border-bottom:0;padding-bottom:4px}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__actions{background:#0d120d;border:1px solid #283528;border-top:0;border-radius:0 0 20px 20px;padding:10px 15px 15px}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .pt{padding-left:61%}
 .px.b328-ko .b328-ko__tabs,.px.b328-ko .b328-ko__intro{width:min(318px,100%);margin-left:auto}
 .px.b328-ko .b328-ko__intro{white-space:normal}
 .px.b328-ko .b328-ko__layout{display:block;margin-top:-108px}
 .px.b328-ko .p3d-tour__card--featured{display:grid;grid-template-columns:252px 318px;justify-content:space-between;align-items:start}
 .px.b328-ko .b328-ko__art{width:252px;height:252px;min-height:252px;margin:0}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__name{left:17px;top:196px;font-size:26px}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__meta{margin-top:108px}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__value{font-size:20px}
 .px.b328-ko .b328-ko__seated,.px.b328-ko .b328-ko__seatedline,.px.b328-ko .p3d-tour__card--featured .p3d-tour__actions{grid-column:2}
 .px.b328-ko .p3d-tour__actions .b{min-height:46px}
}


@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .b328-ko__tabs,.px.b328-ko .b328-ko__intro{align-self:flex-end}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__meta{margin-top:92px;padding-top:10px}
 .px.b328-ko .b328-ko__seatedline{padding:4px 15px 2px}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__actions{padding:8px 15px 12px}
 .px.b328-ko .p3d-tour__actions .b{min-height:44px}
}

/* Step359 round5: wide heading clear of fixed topbar
   (was clipped under it), tab labels centred (left edge
   clipped), featured name fits art width. */
.px.b328-ko .b328-ko__tab{text-align:center}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__name{max-width:246px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (min-width:1100px){
 .px.b328-ko .pt{padding-top:108px}
 .px.b328-ko .b328-ko__tabs{max-width:980px}
}

/* Step385A play-flow (FinalKnockouts vs tokens):
   JOIN 18/800 ls1.08 lime token (was 15/800 flat),
   tabs Barlow 13.5/700 ls normal (was condensed
   800 ls.81), entry/prize values 28/800 (was 24).
   Server prize pool / coming-up list kept. */
.px.b328-ko .p3d-tour__join{font-size:18px;font-weight:800;letter-spacing:1.08px;background:linear-gradient(180deg,#D9FF8C 0%,#C6FF5A 45%,#A6E23A 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 4px 0 #5E8A1C,0 12px 20px rgba(198,255,90,.14);border-radius:14px;color:#070a07;transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.px.b328-ko .p3d-tour__join:active{transform:scale(.96);transition-duration:.06s}
/* Step425D: JOIN SOON muted while deposits off. */
.px.b328-ko .p3d-tour__join--soon{background:linear-gradient(180deg,#8fae6b,#6f8f4e);box-shadow:none;filter:saturate(.55)}
/* Step442D cycle13: landscape layout pulls the featured
   card up (-108px) over the 4/8/16 tabs; its transparent
   box ate tab clicks (hit-test centre = card). Tabs and
   intro sit above the card. */
.px.b328-ko .b328-ko__tabs,.px.b328-ko .b328-ko__intro{position:relative;z-index:3}
.px.b328-ko .b328-ko__tab{font:700 13.5px Barlow,sans-serif;letter-spacing:normal}
.px.b328-ko .p3d-tour__value{font-size:28px;font-weight:800;letter-spacing:normal}

/* Step420D issue15: venue art full-bleed with name over it,
   ENTRY/WINNER GETS/SEATED panel, big full-width JOIN,
   MY BRACKET pill in head. Winner figure is the server's
   winnerGetsUnits (net of fee, when full). */
.px.b328-ko .b328-ko__art{width:100%;height:262px;margin:0}
.px.b328-ko .b328-ko__art img{width:100%;height:100%;object-fit:cover;display:block}
.px.b328-ko .b328-ko__art .p3d-tour__badge{left:12px;top:12px;bottom:auto}
.px.b328-ko .b328-ko__artname{position:absolute;left:16px;right:16px;bottom:14px;z-index:2;display:flex;flex-direction:column;gap:2px;text-shadow:0 2px 14px rgba(0,0,0,.85)}
.px.b328-ko .b328-ko__artname .p3d-tour__name{position:static;max-width:100%;font-size:32px}
.px.b328-ko .b328-ko__artsub{font:600 13px var(--fb);color:#e8ecdf}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__actions .p3d-tour__join{flex:1 1 100%;min-height:56px;font-size:19px}
.px.b328-ko .b328-ko__mine{min-height:40px;padding:0 16px;border-radius:999px;font-size:13px}
.px.b328-ko .b328-ko__mine[disabled]{opacity:.45}
.px.b328-ko .b328-ko__winnersub{font:600 11.5px var(--fb);color:var(--mu)}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .b328-ko__art{width:252px;height:252px;min-height:252px}
 .px.b328-ko .b328-ko__artname .p3d-tour__name{font-size:26px}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__actions .p3d-tour__join{min-height:48px}
}

/* Step424A: right close always visible; 4/8/16 tabs and
   a full empty/how card even with no open knockout (the
   page was sparse: empty list returned before tabs). */
.px.b328-ko .b328-ko__close{width:46px;height:46px;min-width:46px;
 min-height:46px;flex:none;margin-left:auto;display:grid;
 place-items:center;border:1px solid #283528;border-radius:12px;
 background:rgba(237,239,232,.04);color:#eef1e8;
 font-size:20px;line-height:1;cursor:pointer}
.px.b328-ko .pt .bk{display:grid!important;place-items:center}
.px.b328-ko .pt .bk::before{content:"‹";font:800 34px/.8 var(--fc);color:#eef1e8}
.px.b328-ko .b328-ko__intro{white-space:normal}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .b328-ko__layout:has(.b328-ko__emptycard){margin-top:0}
 .px.b328-ko .pbd:has(.b328-ko__emptycard) .b328-ko__tabs,
 .px.b328-ko .pbd:has(.b328-ko__emptycard) .b328-ko__intro{width:100%;margin-left:0;align-self:stretch}}
.px.b328-ko .b328-ko__layout{order:3}
.px.b328-ko .b328-ko__how{order:4}
.b328-ko__emptycard{border:1px solid #283528;border-radius:20px;
 background:linear-gradient(180deg,#161f16,#0d120d);
 padding:20px 18px;display:flex;flex-direction:column;gap:8px}
.b328-ko__emptycard .h{font-size:26px}
.b328-ko__emptycard p{margin:0;font-size:13.5px;line-height:1.5;color:#c9d1c0}
.b328-ko__rounds{display:flex;gap:8px;flex-wrap:wrap;margin-top:4px}
.b328-ko__round{border:1px solid rgba(198,255,90,.4);border-radius:999px;
 padding:6px 12px;font:700 12px Barlow,sans-serif;color:#c6ff5a}
.b328-ko__how{border:1px solid #283528;border-radius:20px;
 background:linear-gradient(180deg,#131b12,#0b100b);
 padding:16px 18px;display:flex;flex-direction:column;gap:10px}
.b328-ko__how .h{font-size:16px;letter-spacing:.06em}
.b328-ko__steps{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.b328-ko__step{display:flex;flex-direction:column;gap:4px;
 font-size:12.5px;line-height:1.45;color:#c9d1c0}
.b328-ko__step b{color:#eef1e8;font-size:13px}
.b328-ko__step i{width:26px;height:26px;border-radius:50%;
 background:#c6ff5a;color:#0b0f05;display:grid;place-items:center;
 font:800 14px Barlow,sans-serif;font-style:normal}
@media (orientation:portrait){
 .b328-ko__steps{grid-template-columns:1fr}
 .b328-ko__step{flex-direction:row;align-items:flex-start;gap:10px}
 .b328-ko__step i{flex:none}}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .b328-ko__close{width:42px;height:42px;min-width:42px;min-height:42px}}

/* Step426D cycle3 (FinalKnockoutsP/L): back chevron was
   doubled (::before + svg) and clipped at the button
   edge; seated bar visible design thickness with the
   count right-aligned white; JOIN SOON muted kept. */
.px.b328-ko .pt .bk{padding:0;place-items:center;clip-path:none}
.px.b328-ko .pt button.bk.cut::before{content:"";position:static;inset:auto;z-index:auto;background:none;clip-path:none;display:block;justify-self:center;align-self:center;width:11px;height:11px;flex:none;border-top:2.5px solid #EEF1E8;border-left:2.5px solid #EEF1E8;transform:rotate(-45deg);margin-left:4px}
.px.b328-ko .b328-ko__seated{height:7px;padding:0;margin:4px 15px 0;background:rgba(237,239,232,.16);border:0;border-radius:4px;overflow:hidden}
.px.b328-ko .b328-ko__seated>i{background:#C6FF5A;border-radius:4px}
.px.b328-ko .p3d-tour__card--featured .p3d-tour__meta .p3d-tour__cell:nth-child(3) .p3d-tour__value{font-size:18px;color:#EEF1E8;font-weight:800}
/* Step426D item15: 4/8/16 tabs exact Claude geometry -
   tray r14 pad5, equal thirds, pill h42 r12 lime, inactive
   centred muted, 14px/700 Barlow (FinalKnockoutsP/L). */
.px.b328-ko .b328-ko__tabs{display:flex;gap:0;background:#161f16;border:1px solid rgba(237,239,232,.12);border-radius:14px;padding:5px;box-sizing:border-box}
.px.b328-ko .b328-ko__tab{flex:1 1 0;min-width:0;height:42px;min-height:42px;padding:0;border:0;border-radius:12px;background:transparent;color:#A9B2A2;font:700 14px/1 Barlow,sans-serif;letter-spacing:normal;text-align:center;cursor:pointer}
.px.b328-ko .b328-ko__tab.on{background:#C6FF5A;color:#0B0F05}
@media (orientation:landscape) and (max-height:560px){.px.b328-ko .b328-ko__tabs,.px.b328-ko .b328-ko__intro{width:min(390px,100%)}}
/* Step430A: landscape peek spine overlapped the 16-players
   tab + intro (x854 over tabs ending x892). Next knockout
   stays reachable via arrows + Coming up; hide spine in L. */
@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .b328-ko__peek{display:none}}
/* Step431A: intro fee line ellipsised in L ("after the
   10...") - wrap to full height, never clip. */
.px.b328-ko .pbd>.b328-ko__intro{white-space:normal!important;overflow:visible!important;
 text-overflow:clip!important;height:auto;flex:none;line-height:1.35}

/* Step440A cycle11 batch A (FinalKnockoutsP/L): carousel
   arrows+progress sit between art and ENTRY panel (was
   after JOIN, under the tab bar P / offscreen L); peek
   shows next venue art, not a bare text spine; L JOIN
   ends above the tab bar; P art trimmed so nav+JOIN fit. */
.px.b328-ko .b328-ko__peek{position:relative;padding:0}
/* Step441A cycle12: peek was 578px tall (whole featured
   card+panel) with vertical spine text; design peek is
   art-height only, name horizontal at its foot. */
.px.b328-ko .b328-ko__carrow{align-items:flex-start}
.px.b328-ko .b328-ko__peek{align-self:flex-start;
 height:262px;writing-mode:horizontal-tb;
 display:flex;align-items:flex-end}
@media (orientation:portrait){
 .px.b328-ko .b328-ko__peek{height:220px}}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .b328-ko__peek{display:none}}
.px.b328-ko .b328-ko__peek img{position:absolute;inset:0;
 width:100%;height:100%;object-fit:cover;display:block}
.px.b328-ko .b328-ko__peek span{position:relative;z-index:1;
 display:block;width:100%;padding:18px 4px 8px;
 font:800 11px/1.15 var(--fc);color:#eef1e8;
 white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
 background:linear-gradient(180deg,transparent,rgba(7,10,7,.82));
 text-shadow:0 1px 6px rgba(0,0,0,.9)}
.px.b328-ko .b328-ko__nav{padding:2px 0}
.px.b328-ko .b328-ko__arrow{width:40px;height:40px}
@media (orientation:portrait){
 .px.b328-ko .b328-ko__art{height:220px}
 .px.b328-ko .b328-ko__intro{font-size:11.5px;line-height:1.35}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__actions .p3d-tour__join{min-height:52px}}
 .px.b328-ko .b328-ko__arrow{display:grid;place-items:center;padding:0}
 .px.b328-ko .b328-ko__dots{flex:1}
 .px.b328-ko .b328-ko__dots i{flex:1}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__actions{flex-wrap:wrap}
 .px.b328-ko .b328-ko__refund{flex:1 1 100%;text-align:center;
  font:600 11.5px var(--fb);color:var(--mu);padding-top:2px}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .b328-ko__tabs,.px.b328-ko .b328-ko__intro{width:min(430px,100%)}
 .px.b328-ko .pbd>.b328-ko__intro{font-size:11px;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}
 .px.b328-ko .p3d-tour__card--featured{display:block}
 .px.b328-ko .b328-ko__art{float:left;width:252px;height:190px;min-height:190px}
 .px.b328-ko .b328-ko__nav{float:left;clear:left;width:252px;padding:4px 0 0;box-sizing:border-box}
 .px.b328-ko .b328-ko__arrow{width:36px;height:36px}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__meta,
 .px.b328-ko .b328-ko__seated,.px.b328-ko .b328-ko__seatedline,
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__actions{width:min(430px,calc(100% - 266px));margin-left:auto;box-sizing:border-box}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__meta{margin-top:88px;padding-top:6px;row-gap:0}
 .px.b328-ko .b328-ko__seated{width:min(400px,calc(100% - 296px));margin-right:15px}
 .px.b328-ko .b328-ko__seatedline{padding:2px 15px;font-size:11px}
 .px.b328-ko .b328-ko__refund{font-size:11px}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__value{font-size:18px}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__actions{position:static;padding:2px 15px 5px}
 .px.b328-ko .b328-ko__artsub{font-size:11.5px;white-space:nowrap}
 .px.b328-ko .b328-ko__winnersub{font-size:11px}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__meta .p3d-tour__cell:nth-child(3){flex-direction:row;align-items:center;margin-top:2px}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__meta .p3d-tour__cell:nth-child(3) .p3d-tour__value{font-size:15px;line-height:1}
 .px.b328-ko .b328-ko__seated{margin-top:2px}
 .px.b328-ko .b328-ko__seatedline{padding-top:1px;padding-bottom:1px}
 .px.b328-ko .p3d-tour__card--featured .p3d-tour__actions .p3d-tour__join{min-height:40px}}
/* Step442A cycle13: featured venue name is display type
   (design LONDON italic) but computed straight; Coming up /
   How knockouts work are subheadings and computed italic.
   Swap both. L back/mine/close/arrows 38-42 -> 44 tap. */
#app .px.b328-ko .b328-ko__artname .p3d-tour__name{font-style:italic!important}
/* Step447A font rule: peek venue name is a label/name -
   straight, not display italic (supersedes Step442A). */
.px.b328-ko .b328-ko__peek span{font-style:normal}
#app .px.b328-ko .sec>.h,#app .px.b328-ko .b328-ko__how .h{font-style:normal!important}
.px.b328-ko .b328-ko__mine{min-height:44px}
.px.b328-ko .b328-ko__arrow{width:44px;height:44px}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .pt .bk{width:44px;height:44px;min-width:44px;min-height:44px}
 .px.b328-ko .b328-ko__mine{min-height:44px}
 .px.b328-ko .b328-ko__close{width:44px;height:44px;min-width:44px;min-height:44px}
 .px.b328-ko .b328-ko__arrow{width:44px;height:44px}}
/* Step444D cycle15: narrow portrait (344) and short
   landscape (780x360) pushed the close button past the
   right edge (302-348 / 742-786) and wrapped MY BRACKET
   to two lines. Shrink gaps/title/pill, keep close 44. */
@media (max-width:380px){
 .px.b328-ko .pt{gap:8px;padding-inline:12px}
 .px.b328-ko .pt .h{font-size:24px;min-width:0}
 .px.b328-ko .b328-ko__mine{padding:0 10px;font-size:12px;white-space:nowrap}
 .px.b328-ko .b328-ko__close{width:44px;height:44px;min-width:44px;min-height:44px}}
@media (orientation:landscape) and (max-height:560px) and (max-width:840px){
 .px.b328-ko .pt{gap:8px;padding-right:12px}
 .px.b328-ko .pt .h{font-size:22px;min-width:0}
 .px.b328-ko .b328-ko__mine{padding:0 10px;font-size:12px;white-space:nowrap}}

/* Step446B items 5-6: Knockout flow is its own page -
   4/8/16 player tabs only (never 1v1), tab select
   animates in place, JOIN stays SOON+disabled while
   deposits are off (Step444A fail-closed, kept). */
.px.b328-ko .b328-ko__tab{transition:background .18s ease,
 color .18s ease,transform .16s cubic-bezier(.3,1.6,.5,1)}
.px.b328-ko .b328-ko__tab.on{
 animation:b328-ko-tab-pop .22s cubic-bezier(.3,1.6,.5,1)}
@keyframes b328-ko-tab-pop{0%{transform:scale(.94)}100%{transform:scale(1)}}
.px.b328-ko .b328-ko__carousel{animation:b328-ko-in .22s ease-out}
@keyframes b328-ko-in{from{opacity:.35;transform:translateY(4px)}}
@media (prefers-reduced-motion:reduce){
 .px.b328-ko .b328-ko__tab,.px.b328-ko .b328-ko__carousel{
  animation:none!important;transition:none!important}}
/* Step496 other-pages audit (FinalKnockoutsP/L): the head
   row (back + title + MY BRACKET + close) measured wider
   than the screen - close at x392-438 on 390 portrait,
   x859-903 on 844 landscape, i.e. off-screen and
   untappable, and back was a 49x38 labelled pill vs the
   design 46x46 icon back at (16,85). Fit the row: icon
   back, title may shrink, compact MY BRACKET, close
   stays 44+ and inside the right edge. */
.px.b328-ko .pt{gap:8px;box-sizing:border-box;width:100%}
.px.b328-ko .pt .bk{width:46px;height:46px;min-width:46px;
 min-height:46px;flex:none;padding:0}
.px.b328-ko .pt .bk-label{position:absolute;width:1px;
 height:1px;overflow:hidden;clip:rect(0 0 0 0);
 white-space:nowrap}
.px.b328-ko .pt .h{min-width:0;overflow:hidden;
 text-overflow:ellipsis;white-space:nowrap}
.px.b328-ko .b328-ko__mineslot{flex:none;min-width:0}
.px.b328-ko .b328-ko__mine{padding:0 10px;font-size:12px;
 white-space:nowrap}
.px.b328-ko .b328-ko__close{margin-left:0;flex:none}
@media (orientation:portrait){
 /* 25px ellipsised to KNOCK... beside MY BRACKET+close;
    design has no close, so the title gives the room. */
 .px.b328-ko .pt{gap:6px}
 .px.b328-ko .pt .h{font-size:22px}
 .px.b328-ko .b328-ko__mine{padding:0 8px;font-size:11.5px}
}
@media (orientation:landscape) and (max-height:560px){
 .px.b328-ko .pt{padding-left:14px}
 .px.b328-ko .pt .bk{width:44px;height:44px;min-width:44px;
  min-height:44px}
}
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
 * "Closes in 12m", or a plain absence.
 *
 * Purely cosmetic. Nothing is gated on this string: the server
 * refuses a late registration by comparing timestamps inside the
 * registration transaction, which is the only comparison that
 * can be trusted on a clock the client does not own.
 */
export function describeDeadline(closesAt, now = Date.now()) {

    if (!closesAt) {
        return "No deadline";
    }

    const at = new Date(closesAt).getTime();

    if (!Number.isFinite(at)) {
        return "No deadline";
    }

    const remaining = at - now;

    if (remaining <= 0) {
        return "Closed";
    }

    const minutes = Math.floor(remaining / 60000);

    if (minutes < 60) {
        return `Closes in ${Math.max(1, minutes)}m`;
    }

    const hours = Math.floor(minutes / 60);

    if (hours < 24) {
        return `Closes in ${hours}h`;
    }

    return `Closes in ${Math.floor(hours / 24)}d`;

}

/** Branding slot for a tournament's venue art, by city word in
 *  its server name; the shipped hero art otherwise. Art only -
 *  the name/figures stay the server's. Pure. */
export function venueSlotForName(name) {
    const n = String(name || "").toLowerCase();
    const slots = [
        ["tokyo", "venue-tokyo-lantern-hall"],
        ["london", "venue-london-downtown"],
        ["sydney", "venue-sydney-harbour-lounge"],
        ["lisbon", "venue-lisbon-summer-club"],
        ["vegas", "venue-las-vegas-neon-room"],
        ["jakarta", "venue-jakarta-ring-of-fire"],
        ["toronto", "venue-toronto-lakeshore-suite"],
        ["cairo", "venue-cairo-nile-lounge"],
        ["dubai", "venue-dubai-sky-lounge"],
        ["shanghai", "venue-shanghai-bund-club"],
        ["paris", "venue-paris-rooftop-club"],
        ["rio", "venue-rio-carnival-club"],
        ["istanbul", "venue-istanbul-bosphorus-hall"],
        ["venice", "venue-venice-masquerade-hall"],
        ["monaco", "venue-monaco-riviera-club"],
        ["manhattan", "venue-manhattan-penthouse"]
    ];
    const hit = slots.find(([word]) => n.includes(word));
    return hit ? hit[1] : "hero-london-table";
}

/** Design venue sub-line by city word; "" when unknown. Pure. */
export function venueSubForName(name) {
    const n = String(name || "").toLowerCase();
    const subs = [
        ["london", "Downtown \u00b7 Where every legend starts"],
        ["sydney", "Harbour lights, fast cloth"],
        ["tokyo", "Paper lanterns, quiet focus"],
        ["vegas", "The Strip never sleeps"],
        ["dubai", "A table above the clouds"],
        ["paris", "Rooftops and the iron tower"],
        ["manhattan", "Riverfront neon, old money"]
    ];
    const hit = subs.find(([word]) => n.includes(word));
    return hit ? hit[1] : "";
}

export default class TournamentLobbyView {

    /**
     * @param {object} options
     * @param {object} options.tournamentClient - list()/register()
     * @param {Function} [options.onBack]
     * @param {Function} [options.onOpen] - (tournamentId)
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            tournamentClient = null,
            onBack = null,
            onOpen = null,
            onRegistered = null,
            wallet = null,
            onWallet = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.tournamentClient = tournamentClient;
        this.onBack = onBack;
        this.onOpen = onOpen;

        // Fired after the SERVER accepted a registration. See
        // register() for why this is separate from onOpen.
        this.onRegistered = onRegistered;

        // Asked before a paid join, when wired. Receives the
        // SERVER's tournament row so the confirmation shows the
        // server's fee and pool rather than anything local.
        // Unwired, the card falls back to the direct register()
        // it has always used.
        this.onConfirmJoin = options.onConfirmJoin || null;
        this.wallet = wallet;
        this.onWallet = onWallet;

        this.doc = doc;

        this.tournaments = [];
        this.moneyRails = null;
        // Step 328 Batch C carousel state (display only).
        // Step427B K3: design default tab is 4 players,
        // whatever size the server lists first; the
        // player's own pick then sticks across refreshes.
        this._koSize = 4;
        this._koIndex = 0;
        this.state = "idle";
        this.error = null;

        // Registrations in flight, by tournament id. A second
        // click on the same card while the first is unanswered
        // would be a second real entry attempt against a real
        // wallet, so the button is disabled and the id is held
        // here until the server has replied.
        this._registering = new Set();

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

    _build() {

        ensureStyle(this.doc);
        ensureProtoTheme();

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div",
            "px ly pg bgx p3d-over p3d-over--show p3d-tour " +
            "b328-ko");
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
        this.koMineEl = el("span", "b328-ko__mineslot");
        // Step424A: visible right-hand close, same exit
        // as Back (onBack), always tappable.
        this.closeButton = el("button", "b328-ko__close",
            "\u2715");
        this.closeButton.type = "button";
        this.closeButton.setAttribute("aria-label",
            "Close knockouts");
        this.closeButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        head.append(this.backButton,
            el("h1", "h p3d-tour__title", "Knockouts"),
            this.koMineEl, this._walletPill(),
            this.closeButton);

        this.status = el("div", "p3d-tour__status", "");
        this.status.setAttribute?.("aria-live", "polite");
        // Step427B K1: real tablist (design geometry),
        // not three toggle buttons.
        this.koTabsEl = el("div", "b328-ko__tabs");
        this.koTabsEl.setAttribute?.("role", "tablist");
        this.koTabsEl.setAttribute?.("aria-label",
            "Bracket size");
        this.featuredEl = el("div", "b328-ko__carousel");
        this.comingSection = el("div", "sec");
        this.comingSection.appendChild(
            el("span", "h", "Coming up"));
        this.grid = el("div", "lst p3d-tour__grid");
        const koSide = el("div", "c");
        koSide.append(this.comingSection, this.grid);
        this.koLayoutEl = el("div", "b328-ko__layout");
        this.koLayoutEl.append(this.featuredEl, koSide);

        const body = el("div", "pbd");
        this.koIntroEl = el("div", "t sm m b328-ko__intro");
        body.append(
            this.koIntroEl,
            this.status, this.koTabsEl, this.koLayoutEl,
            this._buildHow());
        this.card.append(head, body);
        this.element.appendChild(this.card);
        this._render();

    }

    /** Server rails word: only literal true arms deposits. */
    setMoneyRails(rails) {
        const next = rails && typeof rails === "object"
            ? rails : null;
        const same = JSON.stringify(next) ===
            JSON.stringify(this.moneyRails || null);
        this.moneyRails = next;
        if (!same) this._renderPreserving();
    }

    /** Same contract as every other overlay in this folder. */
    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /**
     * Refetches the list.
     *
     * Always from the server, never from a cache: a tournament
     * that filled up two seconds ago must not still offer a Join
     * button, and a prize pool grows with every registration.
     */
    async refresh() {

        if (!this.tournamentClient) {
            return { ok: false, reason: "NO_CLIENT" };
        }

        // Step450A: refresh over ready data is quiet -
        // cards stay, no Loading flash/clear, same
        // payload keeps every node.
        const hadData = this.state === "ready";
        if (!hadData) {
            this.state = "loading";
            this.error = null;
            this._render();
        }
        // Step454A: sequence guard (see ChallengesBoard)
        // - slow older list must not overwrite newer.
        const seq = (this._refreshSeq =
            (this._refreshSeq || 0) + 1);

        const result = await this.tournamentClient.list();
        if (seq !== this._refreshSeq) {
            return { ok: true, superseded: true };
        }

        if (!result || !result.ok) {

            if (hadData) return result;
            this.state = "error";
            this.error = (result && result.reason) || "REQUEST_FAILED";
            this._render();

            return result;

        }

        const next = Array.isArray(result.tournaments)
            ? result.tournaments
            : [];
        let signature = null;
        try { signature = JSON.stringify(next); }
        catch { signature = null; }
        if (hadData && signature !== null &&
                signature === this._listSignature) {
            return result;
        }
        this._listSignature = signature;
        this.tournaments = next;

        this.state = "ready";
        this._renderPreserving();

        return result;

    }

    /**
     * Enters a tournament.
     *
     * Posts no body - see TournamentClient. On success the list
     * is refetched rather than patched locally, because the
     * registration may also have STARTED the tournament and the
     * card must show what actually happened.
     */
    /**
     * Submits a registration. INTERNAL - see the guard below.
     *
     * ---- WHY THIS IS NO LONGER PUBLIC ----
     * It used to be called straight from the JOIN button, which
     * meant a click could spend the entry fee with no
     * confirmation. TournamentJoinDialog now owns the
     * user-facing path: it shows the server's fee, pool and the
     * player's balance first, and it makes the one
     * TournamentClient.register() call.
     *
     * The method survives that change because it owns bookkeeping
     * the dialog does not duplicate: the in-flight de-dupe set,
     * the error mapping, the follow-and-subscribe callback that
     * puts a joiner into the tournament's socket room, and the
     * list refresh. Deleting it would have scattered those four
     * things into the caller.
     *
     * It is underscored so that a future JOIN button cannot reach
     * it by accident, and the regression test asserts that the
     * button goes through the dialog instead.
     */
    async _submitRegistration(tournamentId) {

        if (!this.tournamentClient || !tournamentId) {
            return { ok: false, reason: "NO_CLIENT" };
        }

        if (this._registering.has(tournamentId)) {
            return { ok: false, reason: "ALREADY_SUBMITTING" };
        }

        this._registering.add(tournamentId);
        this._renderPreserving();

        try {

            const result =
                await this.tournamentClient.register(tournamentId);

            if (!result || !result.ok) {

                this.error = (result && result.reason) ||
                    "REGISTRATION_FAILED";

                this._renderPreserving();

                return result;

            }

            this.error = null;

            // ---- START LISTENING IMMEDIATELY ----
            //
            // A player who joins from THIS screen is not in the
            // tournament's socket room - only the detail screen
            // subscribes. Without this they would sit on the list
            // while their tournament filled, started and called
            // their name, and hear none of it.
            //
            // The callback only ASKS. The server re-checks
            // tournament_players before joining the socket to
            // anything, so this cannot be used to listen to a
            // tournament one did not actually enter.
            if (typeof this.onRegistered === "function") {
                this.onRegistered(tournamentId, result);
            }

            await this.refresh();

            return result;

        } finally {

            this._registering.delete(tournamentId);
            this._renderPreserving();

        }

    }

    _buildHow() {
        const el = (t, c, x) => this._el(t, c, x);
        const how = el("div", "b328-ko__how");
        how.appendChild(el("div", "h", "How knockouts work"));
        const steps = el("div", "b328-ko__steps");
        const rows = [
            ["1", "Pick your size",
                "4, 8 or 16 players. Every seat pays the " +
                "same entry."],
            ["2", "Win to advance",
                "Win your match and you move to the next " +
                "round. Lose and you are out."],
            ["3", "Last player takes it",
                "The winner gets the pot minus the fee. " +
                "Leave before it starts and your whole " +
                "entry comes back."]];
        for (const [n, title, text] of rows) {
            const step = el("div", "b328-ko__step");
            const words = el("span");
            words.append(el("b", null, title),
                el("span", null, ` \u2014 ${text}`));
            step.append(el("i", null, n), words);
            steps.appendChild(step);
        }
        how.appendChild(steps);
        return how;
    }

    _emptyCard() {
        const el = (t, c, x) => this._el(t, c, x);
        const size = this._koSize || 4;
        const rounds = { 4: ["Semi-final", "Final"],
            8: ["Quarter-final", "Semi-final", "Final"],
            16: ["Round of 16", "Quarter-final",
                "Semi-final", "Final"] }[size] || [];
        const card = el("div", "b328-ko__emptycard");
        card.appendChild(el("div", "h",
            "No knockouts open yet"));
        card.appendChild(el("p", null,
            `${size}-player bracket: ${rounds.length} ` +
            "wins to " +
            "take the pot. When a bracket opens, its " +
            "entry, winner-gets and seats appear here " +
            "and joining asks you to confirm first."));
        const chips = el("div", "b328-ko__rounds");
        for (const round of rounds) {
            chips.appendChild(el("span",
                "b328-ko__round", round));
        }
        card.appendChild(chips);
        const depositsOn = this.moneyRails &&
            this.moneyRails.depositsEnabled === true;
        card.appendChild(el("p", null, depositsOn
            ? "Pick another size above, or check back " +
              "soon \u2014 new brackets open here."
            : "Deposits are off right now, so no entry " +
              "can be taken yet. Pick another size " +
              "above to see how each bracket runs."));
        return card;
    }

    /** Step450A: render keeping scroll + focused tab. */
    _renderPreserving() {
        const scroller = this.element &&
            typeof this.element.querySelector === "function"
            ? this.element.querySelector(".pbd") : null;
        const top = scroller ? scroller.scrollTop : null;
        const active = this.doc && this.doc.activeElement;
        const activeId = active ? active.id : null;
        const label = active && this.element &&
            typeof this.element.contains === "function" &&
            this.element.contains(active)
            ? (active.getAttribute?.("aria-label") ||
                (active.textContent || "").trim()) : null;
        // Step452A: retain the label across a busy render
        // (registering disables JOIN) like ChallengesBoard.
        const want = label || this._pendingFocusLabel || null;
        this._render();
        if (scroller && top !== null) scroller.scrollTop = top;
        if (this.doc && this.element &&
                !(typeof this.element.contains === "function" &&
                    this.element.contains(
                        this.doc.activeElement))) {
            let again = activeId &&
                typeof this.doc.getElementById === "function"
                ? this.doc.getElementById(activeId) : null;
            if ((!again || again.disabled) && want &&
                    typeof this.element.querySelectorAll ===
                        "function") {
                again = [...this.element.querySelectorAll(
                    "button,a,input,select")]
                    .find((b) => !b.disabled &&
                        (b.getAttribute?.("aria-label") ||
                            (b.textContent || "").trim()) ===
                            want) || null;
            }
            if (again && !again.disabled &&
                    typeof again.focus === "function") {
                this._pendingFocusLabel = null;
                try { again.focus({ preventScroll: true }); }
                catch { again.focus(); }
            } else if (want) {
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

        this.grid.replaceChildren();
        if (this.featuredEl) this.featuredEl.replaceChildren();
        if (this.comingSection) {
            this.comingSection.style.display =
                this.tournaments.length > 1 ? "" : "none";
        }

        // Step424A: 4/8/16 tabs live on this page in
        // every state (loading/error/empty included).
        if (![4, 8, 16].includes(this._koSize)) {
            this._koSize = 4;
        }
        // Step446B item 6: knockout state is explicit and
        // survives refresh/back (instance state, no reload).
        if (this.element.dataset) {
            this.element.dataset.flow = "knockout";
            this.element.dataset.koSize = String(this._koSize);
        }
        this.element.setAttribute?.("data-flow", "knockout");
        this.element.setAttribute?.("data-ko-size",
            String(this._koSize));
        this._renderKoTabs();
        // Step427B K3: size-aware intro (design line):
        // rounds + winner multiple from the shared fee
        // maths, never hardcoded per size.
        if (this.koIntroEl) {
            const rounds = Math.log2(this._koSize);
            const multiple = modeWinnerMultiple(this._koSize)
                .replace("\u00d7", "");
            // Step440A: design intro is the pot line only;
            // the refund line sits under JOIN (featured card).
            this.koIntroEl.textContent =
                `Win ${rounds} rounds and take the pot: ` +
                `${multiple} times the entry, after the ` +
                `${platformFeePercentText()} fee.`;
        }

        if (this.state === "loading") {
            this.status.className = "p3d-tour__status";
            this.status.textContent = "Loading knockouts…";
            return;
        }

        if (this.state === "error") {
            this.status.className = "p3d-tour__status p3d-tour__error";
            this.status.textContent = isCodeShaped(this.error)
                ? `Knockouts unavailable (${this.error}).`
                : "Knockouts are unavailable right now.";
            return;
        }

        if (this.error) {
            this.status.className = "p3d-tour__status p3d-tour__error";
            this.status.textContent = this._explain(this.error);
        } else {
            this.status.className = "p3d-tour__status";
            this.status.textContent = "";
        }

        if (this.tournaments.length === 0) {
            // Step424A: full empty card for the chosen
            // size instead of one sparse line.
            this.featuredEl.appendChild(this._emptyCard());
            return;
        }

        // Step 328 Batch C: size tabs + venue carousel over the
        // server list. Step427B K2: the tab filters the WHOLE
        // panel - Coming up lists only this size (minus the
        // featured card), so 16 never shows 4/8 cards below.
        const inSize = this.tournaments.filter(
            (t) => t.maxPlayers === this._koSize);
        if (this._koIndex >= inSize.length) this._koIndex = 0;
        const featured = inSize[this._koIndex] || null;
        if (featured) {
            // Step353 batch3 carousel: featured card + peek
            // of the next real knockout in this size, arrows
            // and progress (design carousel + MY BRACKET in
            // tabs). Prize pool stays the server figure -
            // no winner-gets is invented.
            const row = el("div", "b328-ko__carrow");
            // Step440A: nav inside the featured card,
            // between art and ENTRY panel (design order).
            row.appendChild(this._buildCard(featured, true,
                inSize.length > 1
                    ? this._koNav(inSize.length) : null));
            if (inSize.length > 1) {
                const next = inSize[
                    (this._koIndex + 1) % inSize.length];
                const peek = el("button", "b328-ko__peek");
                const peekSlot = venueSlotForName(next.name);
                const peekUrl = slotUrl(peekSlot);
                if (peekUrl) {
                    const peekImg = el("img", "b328-ko__peekimg");
                    peekImg.alt = "";
                    peekImg.setAttribute?.("aria-hidden", "true");
                    peekImg.setAttribute?.(
                        "data-brand-slot", peekSlot);
                    peekImg.src = peekUrl;
                    guardBrandImage(peekImg, peekSlot, this.doc);
                    peek.appendChild(peekImg);
                }
                peek.appendChild(el("span", null,
                    next.name || "Knockout"));
                peek.type = "button";
                peek.setAttribute?.("aria-label",
                    `Next: ${next.name || "knockout"}`);
                peek.addEventListener("click", () => {
                    this._koIndex =
                        (this._koIndex + 1) % inSize.length;
                    this._renderPreserving();
                    // Step443D: keep focus on the rebuilt
                    // peek button, not <body>.
                    const again = this.element &&
                        typeof this.element.querySelector ===
                            "function"
                        ? this.element.querySelector(
                            ".b328-ko__peek") : null;
                    if (again && typeof again.focus ===
                            "function") {
                        try {
                            again.focus(
                                { preventScroll: true });
                        } catch { again.focus(); }
                    }
                });
                row.appendChild(peek);
            }
            this.featuredEl.appendChild(row);
        } else {
            this.featuredEl.appendChild(this._emptyCard());
        }
        for (const tournament of inSize) {
            if (featured && tournament.id === featured.id) {
                continue;
            }
            this.grid.appendChild(
                this._buildCard(tournament, false));
        }
        if (this.comingSection) {
            this.comingSection.style.display =
                this.grid.children && this.grid.children.length
                    ? "" : "none";
        }

    }

    _renderKoTabs() {
        if (!this.koTabsEl) return;
        const el = (t, c, x) => this._el(t, c, x);
        // Step450A: tab nodes survive - paint in place.
        const existing = this._koTabEls;
        if (existing && existing.length === 3 &&
                existing.every((t) => t &&
                    t.parentNode === this.koTabsEl)) {
            existing.forEach((tab, i) => {
                const size = [4, 8, 16][i];
                tab.className = "b328-ko__tab" +
                    (this._koSize === size ? " on" : "");
                paintTab(tab, this._koSize === size);
            });
            if (this.koLayoutEl) {
                const selected = existing[
                    [4, 8, 16].indexOf(this._koSize)] ||
                    existing[0];
                wireTabPanel(this.koLayoutEl, selected,
                    "b328-ko-panel");
                labelTabPanel(this.koLayoutEl, selected);
            }
            this._paintKoMine();
            return;
        }
        this.koTabsEl.replaceChildren();
        const sizes = [4, 8, 16];
        const tabs = [];
        const select = (size, focus = false) => {
            // Step446B item 5: re-tapping the current size
            // is a no-op, not a refresh/flash.
            if (size === this._koSize) {
                return;
            }
            this._koSize = size;
            this._koIndex = 0;
            // Step452A: tab switch kept the tab node but
            // reset .pbd scroll 200 -> 0 (probe P+L).
            this._renderPreserving();
            if (focus) {
                // _render rebuilt the tabs; focus the new
                // selected one so keyboard users are not
                // stranded on a detached node.
                const next = this.koTabsEl.children[
                    sizes.indexOf(size)];
                if (next && typeof next.focus === "function") {
                    // Step452A: plain focus() scrolled .pbd
                    // back to the tab (200 -> 0, probe P+L).
                    try {
                        next.focus({ preventScroll: true });
                    } catch { next.focus(); }
                }
            }
        };
        for (const size of sizes) {
            const tab = el("button",
                "b328-ko__tab" +
                (this._koSize === size ? " on" : ""),
                `${size} players`);
            tab.type = "button";
            tab.id = `b328-ko-tab-${size}`;
            tab.setAttribute?.("role", "tab");
            tab.setAttribute?.("aria-controls",
                "b328-ko-panel");
            paintTab(tab, this._koSize === size);
            // Step443D: click re-rendered the tabs and
            // dropped focus to <body>; arrow keys already
            // refocused via select(size, true) - clicks do
            // the same now.
            tab.addEventListener("click",
                () => select(size, true));
            tabs.push(tab);
            this.koTabsEl.appendChild(tab);
        }
        this._koTabEls = tabs;
        wireTabKeys(tabs, (i) => select(sizes[i], true));
        if (this.koLayoutEl) {
            const selected =
                tabs[sizes.indexOf(this._koSize)] || tabs[0];
            wireTabPanel(this.koLayoutEl, selected,
                "b328-ko-panel");
            labelTabPanel(this.koLayoutEl, selected);
        }
        this._paintKoMine();
    }

    _paintKoMine() {
        const el = (t, c, x) => this._el(t, c, x);
        const mine = this.tournaments.find(
            (t) => t.you && t.you.registered);
        // Step452A: paint the existing pill in place - it
        // was rebuilt on every render, dropping focus.
        const existingPill = this.myBracketButton;
        if (existingPill && this.koMineEl &&
                existingPill.parentNode === this.koMineEl) {
            existingPill.disabled = !mine;
            if (!mine) {
                existingPill.setAttribute?.(
                    "aria-disabled", "true");
            } else if (typeof existingPill
                    .removeAttribute === "function") {
                existingPill.removeAttribute("aria-disabled");
            }
            this._koMine = mine || null;
            return;
        }
        if (this.koMineEl) this.koMineEl.replaceChildren();
        // Step420D: MY BRACKET always in the head (design);
        // disabled until the server says you are entered.
        const pill = el("button", "b328-ko__mine",
            "\u25cf MY BRACKET");
        pill.type = "button";
        pill.disabled = !mine;
        if (!mine) pill.setAttribute?.("aria-disabled", "true");
        this._koMine = mine || null;
        pill.addEventListener("click", () => {
            if (this._koMine &&
                    typeof this.onOpen === "function") {
                this.onOpen(this._koMine.id);
            }
        });
        this.myBracketButton = pill;
        (this.koMineEl || this.koTabsEl).appendChild(pill);
    }

    _koNav(count) {
        const el = (t, c, x) => this._el(t, c, x);
        const nav = el("div", "b328-ko__nav");
        const prev = el("button", "b328-ko__arrow", "‹");
        prev.type = "button";
        prev.setAttribute?.("aria-label",
            "Previous knockout");
        prev.addEventListener("click", () => {
            this._koIndex =
                (this._koIndex - 1 + count) % count;
            this._renderPreserving();
            // Step443D: refocus the rebuilt arrow.
            const again = this.element &&
                typeof this.element.querySelector ===
                    "function"
                ? this.element.querySelector(
                    '[aria-label="Previous knockout"]') : null;
            if (again && typeof again.focus ===
                    "function") again.focus();
        });
        const dots = el("span", "b328-ko__dots");
        for (let i = 0; i < count; i++) {
            dots.appendChild(el("i",
                i === this._koIndex ? "on" : ""));
        }
        const next = el("button", "b328-ko__arrow", "›");
        next.type = "button";
        next.setAttribute?.("aria-label", "Next knockout");
        next.addEventListener("click", () => {
            this._koIndex = (this._koIndex + 1) % count;
            this._renderPreserving();
            const again = this.element &&
                typeof this.element.querySelector === "function"
                ? this.element.querySelector(
                    '[aria-label="Next knockout"]') : null;
            if (again && typeof again.focus === "function") {
                again.focus();
            }
        });
        nav.append(prev, dots, next);
        return nav;
    }

    _explain(reason) {

        if (reason === "INSUFFICIENT_FUNDS") {
            return "Not enough balance for that entry fee.";
        }

        if (reason === "ALREADY_REGISTERED") {
            return "You are already entered in that knockout.";
        }

        if (reason === "TOURNAMENT_FULL") {
            return "That knockout filled up.";
        }

        if (reason === "REGISTRATION_CLOSED") {
            return "Registration has closed for that knockout.";
        }

        // ---- CP167: THE FALLBACK STOPPED ECHOING ITS INPUT ----
        //
        // This interpolated `reason` straight into the sentence.
        // It has always been safe in practice - every route in
        // tournament.routes.js returns a SCREAMING_SNAKE code and
        // TournamentClient defaults to REQUEST_FAILED / TIMEOUT /
        // NETWORK - but "safe because the server is currently
        // disciplined" is not a property, it is a coincidence.
        // One route returning `error: err.message` would have put
        // a pg constraint name on the screen.
        //
        // The code is still shown when it LOOKS like a code,
        // because "tell me what the screen said" is how support
        // actually works and a bare sentence throws that away.
        // Anything that does not match the shape is dropped, so
        // SQL, a stack frame, a path or a uuid can never render.
        return isCodeShaped(reason)
            ? `Could not enter (${reason}).`
            : "Could not enter that knockout.";

    }

    _buildCard(tournament, featured = false, nav = null) {

        const el = (t, c, x) => this._el(t, c, x);

        const mine = Boolean(
            tournament.you && tournament.you.registered);

        const card = el(
            "div",
            (featured
                ? "cut gd pad r wr p3d-tour__card " +
                  "p3d-tour__card--featured"
                : "li p3d-tour__card") +
            (mine ? " p3d-tour__card--mine" : "")
        );
        const display = describeStatus(tournament.status);
        const badge = el(
            "div",
            `tg k p3d-tour__badge p3d-tour__badge--${display.tone}`,
            mine ? `${display.label} \u00b7 ENTERED` : display.label
        );
        if (featured) {
            // Venue art (branding slot; admin override swaps in
            // place via data-brand-slot, as on Home).
            const slot = venueSlotForName(tournament.name);
            const art = el("div", "b328-ko__art");
            const img = el("img", "b328-ko__img");
            img.alt = "";
            img.setAttribute?.("aria-hidden", "true");
            img.setAttribute?.("loading", "lazy");
            img.setAttribute?.("data-brand-slot", slot);
            const url = slotUrl(slot);
            if (url) img.src = url;
            guardBrandImage(img, slot, this.doc);
            art.append(img, badge);
            const artName = el("div", "b328-ko__artname");
            artName.appendChild(el(
                "div", "p3d-tour__name",
                tournament.name || "Knockout"));
            const sub = venueSubForName(tournament.name);
            if (sub) {
                artName.appendChild(el(
                    "div", "b328-ko__artsub", sub));
            }
            art.appendChild(artName);
            card.appendChild(art);
            if (nav) card.appendChild(nav);
        }

        if (!featured) card.appendChild(el(
            "div", "p3d-tour__name", tournament.name || "Knockout"));

        if (!featured) card.appendChild(badge);

        const meta = el("div", "r wr p3d-tour__meta");

        const cell = (label, value, gold) => {

            const wrap = el("div", "c p3d-tour__cell");

            wrap.appendChild(el("span", "lb p3d-tour__label", label));

            wrap.appendChild(el(
                "span",
                "h p3d-tour__value" +
                (gold ? " p3d-tour__value--gold" : ""),
                value
            ));

            return wrap;

        };

        // Every one of these came off the payload. None is
        // derived here.
        meta.appendChild(cell(
            "ENTRY",
            tournament.entryFeeUnits
                ? formatUsdt(tournament.entryFeeUnits)
                : "FREE"
        ));

        // Step420D: WINNER GETS is the server's net figure
        // (when full); without it, honest PRIZE POOL label.
        const winner = Number.isSafeInteger(
            tournament.winnerGetsUnits)
            ? tournament.winnerGetsUnits : null;
        const winnerCell = cell(
            winner !== null ? "WINNER GETS" : "PRIZE POOL",
            winner !== null
                ? formatUsdt(winner, { fixed2: true })
                : formatUsdt(tournament.prizePoolUnits || 0),
            true
        );
        if (winner !== null && featured) {
            winnerCell.appendChild(el(
                "span", "b328-ko__winnersub",
                "when full \u00b7 after the fee"));
        }
        meta.appendChild(winnerCell);

        meta.appendChild(cell(
            "SEATED",
            `${tournament.registeredPlayers ?? 0} of ` +
            `${tournament.maxPlayers ?? 0}`
        ));

        meta.appendChild(cell(
            "REGISTRATION",
            describeDeadline(tournament.registrationClosesAt)
        ));

        card.appendChild(meta);

        if (featured) {
            const max = Number(tournament.maxPlayers) || 0;
            const seated = Math.min(max, Math.max(0,
                Number(tournament.registeredPlayers) || 0));
            const bar = el("div", "b328-ko__seated");
            bar.setAttribute?.("role", "img");
            bar.setAttribute?.("aria-label",
                `${seated} of ${max} seated`);
            const fill = el("i");
            fill.style = fill.style || {};
            fill.style.width = max
                ? `${Math.round(seated / max * 100)}%` : "0%";
            bar.appendChild(fill);
            card.appendChild(bar);
            const left = max - seated;
            card.appendChild(el("div", "b328-ko__seatedline",
                left <= 0 ? "Full — the bracket is set."
                : left === 1
                    ? "One more player and it starts."
                    : `${left} more players and it starts.`));
        }

        const actions = el("div", "r wr p3d-tour__actions");

        const submitting = this._registering.has(tournament.id);

        // Enterable only when the server says it is open AND the
        // player is not already in it. Both are re-decided by the
        // server on POST regardless of what this button looks
        // like.
        const canJoin =
            display.joinable && !mine && !submitting;
        // Step425D: paid JOIN reads SOON while deposits are
        // off (shop pattern); still opens confirm.
        // Step434D: confirm now truly refuses - dialog
        // JOIN \u00b7 SOON disabled + confirm() gated on
        // entrySoon, fed the same rails word via main3d.
        // Step444A cycle15: fail closed - unknown rails
        // (null, not yet fed / fetch failed) are deposits
        // OFF, like every other surface. Was: null rails
        // rendered a plain enabled JOIN with no SOON.
        const joinSoon = Boolean(tournament.entryFeeUnits) &&
            !(this.moneyRails &&
            this.moneyRails.depositsEnabled === true);
        const canOpenMine = mine && !submitting;

        const joinButton = el(
            "button",
            "b s l p3d-btn p3d-tour__join" +
            (joinSoon && canJoin ? " p3d-tour__join--soon" : "") +
            (canJoin ? "" : " p3d-btn--disabled"),
            submitting
                ? "JOINING…"
                : mine
                    ? "YOU'RE IN · OPEN BRACKET"
                    : display.joinable
                        ? (tournament.entryFeeUnits
                            ? `JOIN · ${formatUsdt(
                                tournament.entryFeeUnits)}` +
                                (joinSoon ? " · SOON" : "")
                            : "JOIN · FREE")
                        : display.label
        );

        joinButton.type = "button";
        // Step444A: no JOIN enabled while deposits off
        // (detail-view pattern); VIEW/bracket stay open,
        // mine/free unaffected.
        joinButton.disabled = !(canJoin || canOpenMine) ||
            (joinSoon && !canOpenMine);

        if (canOpenMine) {
            joinButton.addEventListener("click", () => {
                if (typeof this.onOpen === "function") {
                    this.onOpen(tournament.id);
                }
            });
        } else if (canJoin) {

            joinButton.addEventListener("click", () => {

                // ---- CONFIRM BEFORE SPENDING, ALWAYS ----
                //
                // The entry fee is escrowed on registration, so a
                // mis-tap here costs real money. There is no
                // longer a fallback that registers directly: if
                // no confirmation is wired, this button does
                // nothing rather than quietly spending a stake.
                //
                // Failing closed is the whole point. A silent
                // direct registration is exactly the bypass this
                // guard exists to remove.
                if (typeof this.onConfirmJoin !== "function") {

                    console.warn(
                        "[tournament] JOIN ignored - no " +
                        "confirmation handler is wired. Entry " +
                        "fees are never spent without one."
                    );

                    return;

                }

                this.onConfirmJoin(tournament);

            });

        }

        actions.appendChild(joinButton);
        if (featured) {
            actions.appendChild(el("div", "b328-ko__refund",
                "Leave before it starts and your whole " +
                "entry comes back."));
        }

        if (!featured) {
        const viewButton = el("button", "b s q p3d-btn", "VIEW");
        viewButton.type = "button";

        viewButton.addEventListener("click", () => {

            if (typeof this.onOpen === "function") {
                this.onOpen(tournament.id);
            }

        });

        actions.appendChild(viewButton);
        }

        card.appendChild(actions);

        return card;

    }

}
