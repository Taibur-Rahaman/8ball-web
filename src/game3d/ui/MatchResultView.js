import { formatUsdt } from "../../shared/money.js";
import { findStakeByEntryFee } from "../../match/StakeConfig.js";
import { maskUsername } from "../../../shared/identity/maskUsername.js";
import { challengeResult } from "./challengeResult.js";
import { playCoinFlow } from "./CoinFlow.js";
import { paintGlyphIcon } from "./resourceArt.js";
// winningCard.js is NOT imported statically (Step 271 bundle
// audit): every use sits inside an async share/download tap
// handler below, so the card renderer loads on first tap via
// _winningCard() instead of riding the entry chunk. The result
// card itself - accepts(), report, coins - stays eager.
import { ensureProtoTheme } from "./protoTheme.js";
import { tabUid, paintTab, wireTabKeys, wireTabPanel } from "./tablist.js";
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

// ============================================================
// MATCH RESULT VIEW
// ============================================================
//
// The card shown after a match the server has declared over.
//
// ---- WHEN IT APPEARS ----
// On a pool:gameOver that is TERMINAL, in one of exactly two
// shapes, and it renders a different card for each.
//
//   settled:true                       the settlement transaction
//                                      committed. The money card:
//                                      stake, prize, rating, XP.
//                                      This is the only state in
//                                      which a figure is a fact
//                                      rather than a prediction.
//
//   settled:false +                    the server decided the
//   settlementPending:true             winner but the settlement
//                                      transaction FAILED. See
//                                      server.js, the catch around
//                                      settlePaidMatch: the escrows
//                                      stay locked and the live
//                                      state is kept for recovery.
//                                      This is terminal - the match
//                                      is over and will not resume -
//                                      so hiding it left the player
//                                      staring at a dead table.
//                                      The PENDING card names the
//                                      winner and states plainly
//                                      that settlement has not been
//                                      confirmed. It shows NO
//                                      figure of any kind, because
//                                      that payload carries none
//                                      and because a number here
//                                      would read as a payout.
//
// It deliberately does NOT appear for:
//
//   the bare {matchId, winnerId}       the first, pre-settlement
//   announce                           announce. Carries neither
//                                      flag, so it is refused: the
//                                      outcome is not yet terminal
//                                      from the server's side.
//   pool:matchVoided                   no winner exists
//   a disconnect or a reconnect        not terminal
//   a cancelled search                 no match happened
//
// accepts() is the single gate and is exported so the test suite
// can assert every one of those cases directly.
//
// ---- THE PENDING CARD IS NOT A SETTLEMENT SURFACE ----
// It reports the absence of a confirmed settlement. It never
// states an amount, never states when settlement will happen,
// and never uses the words paid, credited or withdrawn. If a
// settled pool:gameOver arrives later for the same match, show()
// is called again and the card is replaced in place by the money
// card - the pending state is a waypoint, not a destination.
//
// ---- NOTHING IS CALCULATED HERE ----
// Rating before, rating after, the delta, XP, level and the
// stake all arrive in the payload. This file does no arithmetic
// on any of them beyond choosing a sign to display. If the
// server did not send a figure, the row is omitted rather than
// derived - a result screen that invented a rating change would
// be indistinguishable from one that reported a real one.

const STYLE_ID = "pool3d-result-style";

const CSS = `
.p3d-result { --p3d-gold: #e9c877; }
.p3d-result .p3d-over__card {
    width: min(520px, 94vw);
    max-height: 92vh;
    overflow-y: auto;
    text-align: center;
    padding: clamp(16px, 2.2vw, 30px);
}
.p3d-result__eyebrow {
    font-size: clamp(11px,0.85vw,11px);
    letter-spacing: 0.16em;
    opacity: 0.6;
}
.p3d-result__verdict {
    margin-top: 6px;
    font: 800 clamp(26px, 4vw, 44px)/1 system-ui, sans-serif;
    letter-spacing: 0.08em;
}
.p3d-result__verdict--win { color: #8fe3a8; }
.p3d-result__verdict--loss { color: #ff7a7a; }
.p3d-result__vs {
    margin-top: 8px;
    font-size: clamp(11px, 1vw, 14px);
    opacity: 0.75;
}
.p3d-result__grid {
    margin-top: clamp(14px, 1.8vw, 22px);
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: clamp(8px, 1vw, 12px);
}
.p3d-result__cell {
    padding: clamp(9px, 1vw, 13px);
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(255, 255, 255, 0.09);
}
.p3d-result__label {
    font-size: clamp(11px,0.78vw,11px);
    letter-spacing: 0.1em;
    opacity: 0.6;
}
.p3d-result__value {
    margin-top: 3px;
    font: 800 clamp(15px, 1.7vw, 21px)/1.1 system-ui, sans-serif;
    color: #f0d79a;
}
.p3d-result__value--up { color: #8fe3a8; }
.p3d-result__value--down { color: #ff7a7a; }
.p3d-result__rating {
    margin-top: clamp(12px, 1.6vw, 18px);
    font-size: clamp(12px, 1.15vw, 15px);
}
.p3d-result__delta {
    font: 800 clamp(17px, 2vw, 24px)/1.1 system-ui, sans-serif;
    margin-top: 2px;
}
.p3d-bar {
    margin-top: 8px;
    height: 8px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.1);
    overflow: hidden;
}
.p3d-bar__fill {
    height: 100%;
    background: linear-gradient(90deg, #bf9a4e, var(--p3d-gold));
}
.p3d-result__xpline {
    display: flex;
    justify-content: space-between;
    font-size: clamp(11px,0.82vw,11px);
    opacity: 0.7;
    margin-top: 5px;
}
.p3d-result__pending {
    margin-top: clamp(12px, 1.6vw, 18px);
    font: 800 clamp(11px, 1.15vw, 14px)/1.2 system-ui, sans-serif;
    letter-spacing: 0.14em;
    color: #f0c674;
}
.p3d-result__pendingnote {
    margin-top: 10px;
    font-size: clamp(11px, 1vw, 13px);
    line-height: 1.55;
    opacity: 0.8;
    text-align: left;
    max-width: 44ch;
    margin-left: auto;
    margin-right: auto;
}
.p3d-result__buttons {
    margin-top: clamp(16px, 2vw, 24px);
    display: flex;
    gap: 10px;
    justify-content: center;
    flex-wrap: wrap;
}
/* The table PLAY AGAIN replays, named above the buttons. */
.p3d-result__table {
    margin-top: clamp(14px, 1.8vw, 20px);
    font-size: clamp(11px,0.9vw,12px);
    letter-spacing: 0.14em;
    opacity: 0.62;
}
.p3d-result__table + .p3d-result__buttons { margin-top: 8px; }
/* What CHALLENGE A FRIEND just did: thrown, or the real reason
   it could not be thrown. Empty until the button is tapped. */
.p3d-result__challenge-status {
    margin-top: 10px;
    min-height: 18px;
    font-size: 13px;
    opacity: 0.75;
}
.p3d-result__challenge-status--bad { color: #ff7a7a; opacity: 1; }
.p3d-result__challenge-status--good { color: #C6FF5A; opacity: 1; }
/* §6 winning card share: winner-only, settled-only. */
.p3d-result__share { margin-top: 14px; }
.p3d-result__share-toggle {
    display: flex; gap: 8px; align-items: center;
    justify-content: center; font-size: 13px; opacity: 0.85;
    margin-top: 10px; cursor: pointer;
}
.p3d-result__share-row {
    display: flex; gap: 8px; justify-content: center;
    flex-wrap: wrap; margin-top: 10px;
}
.p3d-result__share-row .p3d-btn { min-height: 44px; }
.p3d-result__share-status {
    margin-top: 8px; min-height: 18px; font-size: 13px; opacity: 0.75;
}
@media (max-width: 900px) {
    .p3d-result .p3d-over__card {
        width: 100vw;
        max-width: 100vw;
        border-radius: 0;
        padding: 16px 12px;
    }
    .p3d-result__buttons .p3d-btn {
        min-height: 44px;
        flex: 1 1 auto;
    }
    /* PLAY AGAIN takes the full width on a phone, the lobby below. */
    .p3d-result__buttons .p3d-result__again {
        flex: 1 1 100%;
        min-height: 52px;
    }
}
/* ===== Wave 26 B5: prototype result page - Win/Lose/Share
   tabs, cut verdict card, settlement rows, share card. ===== */
.px.p3d-result { color: #eef1e8; font-family: "Barlow", system-ui, sans-serif; }
.px.p3d-result .p3d-over__card {
    width: min(860px, 96vw); text-align: left; border: 0;
    border-radius: 0;
    clip-path: polygon(16px 0, 100% 0, 100% calc(100% - 16px),
        calc(100% - 16px) 100%, 0 100%, 0 16px);
    background: radial-gradient(70% 90% at 50% -30%,
        rgba(198,255,90,0.15), rgba(5,6,5,0) 62%), #070a07;
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42),
        0 18px 50px rgba(0,0,0,0.6);
}
.px.p3d-result .tb { border-bottom: 1px solid rgba(237,239,232,0.16);
    margin-bottom: 16px; }
.px.p3d-result .tb button[disabled] { color: #6f786a; cursor: not-allowed; }
.px.p3d-result .p3d-result__eyebrow {
    font: 700 12px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.08em; text-transform: uppercase; color: #a9b2a2;
    opacity: 1; text-align: center;
}
.px.p3d-result .p3d-result__verdict {
    text-align: center;
    font: 800 clamp(48px, 7vw, 84px)/0.9 "Barlow Condensed", sans-serif;
    letter-spacing: 0.02em; text-transform: uppercase;
}
.px.p3d-result .p3d-result__verdict--win {
    color: #eef1e8;
    text-shadow: 0 1px 0 #9BE22D, 0 2px 0 #78B81C, 0 3px 0 #4F7D12,
        0 18px 30px rgba(0,0,0,0.7);
}
.px.p3d-result .p3d-result__verdict--loss {
    color: #a9b2a2; text-shadow: none;
}
.px.p3d-result .p3d-result__vs { text-align: center; color: #a9b2a2; }
.p3d-result__amount {
    text-align: center; margin-top: 10px;
    font: 800 clamp(30px, 4.5vw, 48px)/1 "Barlow Condensed", sans-serif;
    color: #F7D250;
}
.p3d-result__amount--loss { color: #FF7A7A; }
.px.p3d-result .p3d-result__grid {
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
}
.px.p3d-result .p3d-result__cell {
    border: 0; border-radius: 0;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: rgba(237,239,232,0.05);
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
}
.px.p3d-result .p3d-result__label {
    font: 700 11px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.08em; text-transform: uppercase;
    color: #a9b2a2; opacity: 1;
}
.px.p3d-result .p3d-result__value {
    font: 800 26px/1.1 "Barlow Condensed", sans-serif; color: #eef1e8;
}
.px.p3d-result .p3d-result__value--up { color: #C6FF5A; }
.px.p3d-result .p3d-result__value--down { color: #FF7A7A; }
.px.p3d-result .p3d-bar {
    height: 10px; border-radius: 0; transform: skewX(-18deg);
    background: rgba(237,239,232,0.13);
}
.px.p3d-result .p3d-bar__fill {
    background: linear-gradient(90deg, #78B81C, #C6FF5A);
    -webkit-mask: repeating-linear-gradient(90deg, #000 0 calc(10% - 2px),
        transparent 0 10%);
    mask: repeating-linear-gradient(90deg, #000 0 calc(10% - 2px),
        transparent 0 10%);
}
.px.p3d-result .p3d-btn {
    border: 0; border-radius: 0; min-height: 52px; padding: 0 22px;
    clip-path: polygon(9px 0, 100% 0, 100% calc(100% - 9px),
        calc(100% - 9px) 100%, 0 100%, 0 9px);
    background: rgba(198,255,90,0.09); color: #C6FF5A;
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42);
    font: 800 19px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer;
}
.px.p3d-result .p3d-btn:hover { filter: brightness(1.12); }
.px.p3d-result .p3d-result__again,
.px.p3d-result .p3d-result__share-main {
    background: linear-gradient(180deg, #E2FF93, #C6FF5A 34%,
        #9BE22D 84%, #78B81C 84%, #3B5F0C);
    color: #0B0F05; box-shadow: none; padding-bottom: 6px;
}
.px.p3d-result .p3d-btn--ghost {
    background: rgba(237,239,232,0.05); color: #eef1e8;
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
}
.px.p3d-result .p3d-result__share-row .p3d-btn {
    min-height: 44px; font-size: 16px; padding: 0 16px;
}
.px.p3d-result .p3d-result__pending { color: #F7D250; text-align: center; }
.px.p3d-result .p3d-result__pendingnote { color: #a9b2a2; }
/* Share pane: prototype .share card + switch rows. */
.p3d-result__sharecard {
    position: relative; width: min(100%, 640px); aspect-ratio: 1.91;
    margin: 0 auto; display: flex; flex-direction: column;
    justify-content: space-between; padding: 24px;
    clip-path: polygon(18px 0, 100% 0, 100% calc(100% - 18px),
        calc(100% - 18px) 100%, 0 100%, 0 18px);
    background: linear-gradient(100deg, rgba(5,6,5,0.94),
        rgba(5,6,5,0.55) 55%, rgba(5,6,5,0.15)),
        radial-gradient(80% 120% at 85% 20%,
            rgba(198,255,90,0.35), rgba(5,6,5,0) 60%), #070a07;
    box-shadow: inset 0 0 0 1px #C6FF5A;
}
.p3d-result__sharecard-top {
    display: flex; justify-content: space-between; align-items: center;
}
.p3d-result__sharecard-brand {
    font: 800 28px/1 "Barlow Condensed", sans-serif; color: #eef1e8;
}
.p3d-result__sharecard-name {
    font: 800 30px/1.1 "Barlow Condensed", sans-serif; color: #eef1e8;
}
.p3d-result__sharecard-venue { color: #a9b2a2; font-size: 13px; }
.p3d-result__sharecard-amount {
    font: 800 clamp(36px, 6vw, 64px)/0.9 "Barlow Condensed", sans-serif;
    text-transform: uppercase; color: #eef1e8;
    text-shadow: 0 1px 0 #9BE22D, 0 2px 0 #78B81C, 0 3px 0 #4F7D12;
}
.p3d-result__switchrow {
    display: flex; justify-content: space-between; align-items: center;
    gap: 14px; padding: 12px 0;
    border-bottom: 1px solid rgba(237,239,232,0.16);
}
.p3d-result__switchrow:last-of-type { border-bottom: 0; }
.p3d-result__swlabel { display: flex; flex-direction: column; gap: 2px; }
.p3d-result__swname { font-weight: 700; color: #eef1e8; }
.p3d-result__swsub { font-size: 12px; color: #a9b2a2; }
.px.p3d-result .p3d-result__share { margin-top: 0; }
.px.p3d-result .p3d-result__share-toggle { justify-content: flex-start; }
@media (max-width: 900px) {
    .px.p3d-result .p3d-over__card { width: 100vw; }
    .p3d-result__sharecard { aspect-ratio: auto; min-height: 240px; }
}
/* Wave 27 B: victory sequence stages - verdict + prize
   count-up -> coins to balance -> next step. All DOM is
   present from the first frame (buttons stay clickable);
   stages only settle opacity/transform. */
.p3d-result__seqbar { display:flex; gap:6px; justify-content:center;
    margin-top:14px; }
.p3d-result__seqbar span { width:44px; height:6px;
    background:rgba(237,239,232,0.16);
    clip-path:polygon(3px 0,100% 0,calc(100% - 3px) 100%,0 100%); }
.p3d-result__seqbar span.on { background:#C6FF5A; }
.p3d-result__balance { display:flex; justify-content:space-between;
    align-items:center; gap:12px; margin-top:14px; padding:12px 16px;
    background:rgba(247,210,80,0.08);
    box-shadow:inset 0 0 0 1px rgba(247,210,80,0.42);
    clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),
        calc(100% - 8px) 100%,0 100%,0 8px);
    transition:opacity .35s, transform .35s; }
.p3d-result__balance-amt { font:800 24px/1 "Barlow Condensed",sans-serif;
    color:#F7D250; }
.p3d-result__balance--loss { background:rgba(237,239,232,0.04);
    box-shadow:inset 0 0 0 1px rgba(237,239,232,0.16); }
.p3d-result__balance--loss .p3d-result__balance-amt { color:#FF7A7A; }
.p3d-result__next { margin-top:16px; transition:opacity .35s,
    transform .35s; }
.p3d-result__next-cards { display:grid; gap:10px; margin-top:10px;
    grid-template-columns:repeat(auto-fit,minmax(130px,1fr)); }
.p3d-result[data-sequence-stage="0"] .p3d-result__balance,
.p3d-result[data-sequence-stage="0"] .p3d-result__next,
.p3d-result[data-sequence-stage="1"] .p3d-result__next {
    opacity:.25; transform:translateY(8px); }
.p3d-result__skip { margin-top:10px; }
@media (prefers-reduced-motion:reduce) {
    .p3d-result__balance, .p3d-result__next { transition:none; }
    .p3d-result[data-sequence-stage] .p3d-result__balance,
    .p3d-result[data-sequence-stage] .p3d-result__next {
        opacity:1; transform:none; }
}

/* Step328 BatchE: Win gold amount ~58px design style,
   actions above the fold; landscape/wide two-column like
   FinalWinL (verdict+amount+actions left, ledger right);
   rounded green, no chamfer. Masking unchanged. */
.px.p3d-result .p3d-over__card { width:min(1060px,96vw);
  max-height:calc(100dvh - 20px); border-radius:20px;
  clip-path:none; border:1px solid #283528;
  background:radial-gradient(70% 90% at 50% -30%,
    rgba(198,255,90,.14), rgba(5,6,5,0) 62%),
    linear-gradient(180deg,#161f16,#0d120d);
  padding:16px 20px; }
.px.p3d-result .p3d-result__verdict {
  font-size:clamp(44px,6vw,56px); font-style:italic; }
.px.p3d-result .p3d-result__verdict--win { color:#f7d250;
  text-shadow:0 2px 0 rgba(0,0,0,.45),
    0 14px 28px rgba(247,210,80,.22); }
.px.p3d-result .p3d-result__amount {
  font-size:clamp(46px,7vw,58px); font-style:italic;
  color:#f7d250; margin-top:6px; }
.px.p3d-result .p3d-result__amount--loss { color:#ff7a7a; }
.px.p3d-result .p3d-result__cell { clip-path:none;
  border-radius:14px; border:1px solid #283528;
  background:linear-gradient(180deg,#161f16,#0d120d);
  padding:10px 12px; }
.px.p3d-result .p3d-result__balance { clip-path:none;
  border-radius:14px; }
.px.p3d-result .p3d-btn { clip-path:none; border-radius:14px;
  min-height:48px; }
.px.p3d-result .p3d-result__again,
.px.p3d-result .p3d-result__share-main {
  background:linear-gradient(180deg,#d8ff8a,#c6ff5a 45%,#9be22d);
  padding-bottom:0; }
.p3d-result__sharecard { clip-path:none; border-radius:18px; }
.px.p3d-result .p3d-result__buttons { display:grid;
  grid-template-columns:1fr 1fr; gap:10px; }
.px.p3d-result .p3d-result__buttons .p3d-result__again {
  grid-column:1 / -1; }
.px.p3d-result .tb { margin-bottom:10px; }
@media (min-width:700px) {
  /* Independent columns: grid rows let the tall right
     ledger push the amount/actions below the L fold. */
  .px.p3d-result .pn.on { display:block; }
  .px.p3d-result .pn.on > * { margin-bottom:8px; }
  .px.p3d-result .p3d-result__eyebrow,
  .px.p3d-result .p3d-result__verdict,
  .px.p3d-result .p3d-result__vs,
  .px.p3d-result .p3d-result__amount,
  .px.p3d-result .p3d-result__balance,
  .px.p3d-result .p3d-result__actions {
    width:44%; clear:left; }
  .px.p3d-result .p3d-result__seqbar,
  .px.p3d-result .p3d-result__next,
  .px.p3d-result .p3d-result__grid,
  .px.p3d-result .p3d-result__settle,
  .px.p3d-result .p3d-result__rating,
  .px.p3d-result .p3d-bar,
  .px.p3d-result .p3d-result__xpline {
    float:right; clear:right; width:52%; }
  .px.p3d-result .p3d-result__pending,
  .px.p3d-result .p3d-result__pendingnote {
    clear:both; }
  .px.p3d-result .pn.on::after { content:"";
    display:block; clear:both; }
}
.px.p3d-result .p3d-result__grid {
  grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }
.px.p3d-result .p3d-result__value { font-size:21px; }
.px.p3d-result .p3d-result__next-cards { gap:8px; }
@media (max-height:560px) {
  .px.p3d-result .p3d-over__card { padding:10px 16px; }
  .px.p3d-result .tb { margin-bottom:4px; }
  .px.p3d-result .tb button { min-height:36px; }
  .px.p3d-result .p3d-result__verdict { font-size:42px; }
  .px.p3d-result .p3d-result__amount { font-size:52px; }
  .px.p3d-result .p3d-result__pendingnote { display:none; }
  .px.p3d-result .p3d-result__next { margin-top:0; }
  .px.p3d-result .p3d-result__grid { margin-top:0; }
  .px.p3d-result .p3d-result__cell { padding:7px 10px; }
  .px.p3d-result .p3d-result__value { font-size:19px; }
  .px.p3d-result .p3d-result__balance { padding:8px 12px; }
  .px.p3d-result .p3d-btn { min-height:44px; }
  .px.p3d-result .p3d-result__settle .kv { padding:.3em 0; }
  .px.p3d-result .p3d-result__rating { font-size:13px; }
}

/* Step353 batch6 (FinalWinP/L): design structure - venue
   pill, YOU GET breakdown card, rating/XP tiles, share row,
   REMATCH + BACK/HOME + today footer above the fold. No
   confetti, no best-shot (no data), masking kept. */
.px.p3d-result { background:
  radial-gradient(90% 34% at 50% -4%, rgba(255,214,140,.11),
    rgba(255,214,140,0) 70%),
  radial-gradient(140% 60% at 50% 112%, rgba(18,70,46,.38),
    rgba(18,70,46,0) 70%), #070a07; }
.px.p3d-result .p3d-over__card { width:min(560px,100vw);
  max-height:100dvh; height:100dvh; border:0; border-radius:0;
  background:transparent; box-shadow:none; padding:14px 16px 20px;
  overflow-y:auto; }
.px.p3d-result .p3d-result__body { display:flex;
  flex-direction:column; }
.px.p3d-result .tb { order:99; margin-top:18px; }
.px.p3d-result .pn { order:1; }
.px.p3d-result .pn.on { display:flex; flex-direction:column;
  gap:10px; }
.p3d-result__sr { position:absolute; width:1px; height:1px;
  overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
.px.p3d-result .p3d-result__venue { align-self:center;
  background:#c6ff5a; color:#070a07; transform:skewX(-12deg);
  padding:3px 12px; font:800 13px/1.25 "Barlow Condensed",sans-serif;
  letter-spacing:.03em; text-transform:uppercase; }
/* Step427B V1: Sir's mode token is 1v1 (small v); the
   pill/eyebrow uppercase must never render it 1V1. */
.px.p3d-result .p3d-result__mode { text-transform:none; }
.px.p3d-result .p3d-result__venue--loss { background:#283528;
  color:#d7ddd0; }
.px.p3d-result .p3d-result__verdict { font-size:58px;
  line-height:.95; margin-top:18px; }
.px.p3d-result .p3d-result__vs { margin-top:0; font-size:14px; }
.px.p3d-result .p3d-result__youget { border:1px solid #283528;
  border-radius:16px; padding:14px 15px 12px;
  background:linear-gradient(180deg,#161f16,#0d120d);
  display:flex; flex-direction:column; gap:7px; margin-top:8px; }
.p3d-result__youget-head { display:flex; align-items:center;
  justify-content:space-between; gap:12px; }
.px.p3d-result .p3d-result__amount { margin:0; text-align:right;
  font-size:36px; }
.p3d-result__kv { display:flex; justify-content:space-between;
  gap:14px; font-size:13px; color:#a9b2a2; }
.p3d-result__kv b { color:#eef1e8; font-weight:700;
  font-variant-numeric:tabular-nums; }
.px.p3d-result .p3d-result__balance { margin:4px 0 0;
  padding:10px 0 0; border-top:1px solid #283528;
  background:transparent; box-shadow:none; border-radius:0;
  display:flex; flex-direction:column; align-items:stretch;
  gap:3px; }
.p3d-result__up { display:flex; justify-content:space-between;
  align-items:center; gap:12px; font-size:13.5px; font-weight:700; }
.px.p3d-result .p3d-result__balance-amt { font-size:22px;
  color:#c6ff5a; }
.px.p3d-result .p3d-result__balance--loss
  .p3d-result__balance-amt { color:#ff7a7a; }
.p3d-result__balancenow { font-size:11.5px; color:#a9b2a2; }
.px.p3d-result .p3d-result__next { margin:0; }
.px.p3d-result .p3d-result__next-cards {
  grid-template-columns:repeat(3,minmax(0,1fr)); margin:0; }
.px.p3d-result .p3d-result__cell { padding:9px 10px; }
.px.p3d-result .p3d-result__value { font-size:22px; }
.p3d-result__cell-sub { font-size:11px; color:#c6ff5a;
  font-weight:700; }
.p3d-result__cell-sub--muted { color:#a9b2a2; }
.px.p3d-result .p3d-result__actions { display:flex;
  flex-direction:column; gap:10px; }
.p3d-result__share-row2 { display:grid;
  grid-template-columns:1fr 1fr; gap:10px; }
.px.p3d-result .p3d-result__share-row2 .p3d-btn {
  min-height:44px; font-size:15px; }
.px.p3d-result .p3d-result__buttons { display:grid;
  grid-template-columns:1fr; gap:10px; margin:0; }
.px.p3d-result .p3d-result__again { min-height:50px;
  font-size:20px; width:100%; }
.p3d-result__consent { text-align:center; font-size:11.5px;
  color:#a9b2a2; margin:-4px 0 0; }
/* Where a bracket or a King run goes on: on every screen. */
.px.p3d-result .p3d-result__consent.p3d-result__consent--next {
  display:block; }
.p3d-result__backhome { display:grid;
  grid-template-columns:1.4fr 1fr; gap:10px; }
.px.p3d-result .p3d-result__backhome .p3d-btn {
  min-height:44px; font-size:15px; }
.p3d-result__today { display:flex; align-items:center;
  gap:10px; border:1px solid #283528; border-radius:14px;
  padding:8px 12px; background:linear-gradient(180deg,#161f16,#0d120d);
  font-size:12.5px; color:#d8dcd2; }
.p3d-result__today .p3d-result__limits { margin-left:auto;
  background:none; border:0; color:#c6ff5a; cursor:pointer;
  font:800 12.5px "Barlow Condensed",sans-serif;
  letter-spacing:.06em; min-height:36px; padding:0 4px; }
.px.p3d-result .p3d-result__table { display:none; }
.px.p3d-result .p3d-result__seqbar { display:none; }
.p3d-result[data-sequence-stage] .p3d-result__balance,
.p3d-result[data-sequence-stage] .p3d-result__next {
  opacity:1; transform:none; }
.px.p3d-result .p3d-result__grid { margin-top:6px; }
.px.p3d-result .p3d-result__skip { align-self:center;
  min-height:36px; font-size:13px; }
@media (min-width:700px) {
  .px.p3d-result .p3d-over__card { width:min(880px,100vw);
    padding:10px 14px 16px; }
  .px.p3d-result .pn.on { display:grid; gap:8px 14px;
    grid-template-columns:330px minmax(0,1fr);
    grid-template-areas:"venue youget" "verdict youget"
      "vs youget" "tiles share" "actions actions"
      "detail detail"; align-items:start; }
  .px.p3d-result .p3d-result__venue { grid-area:venue;
    justify-self:center; }
  .px.p3d-result .p3d-result__verdict { grid-area:verdict;
    font-size:48px; margin-top:8px; }
  .px.p3d-result .p3d-result__vs { grid-area:vs; }
  .px.p3d-result .p3d-result__youget { grid-area:youget;
    margin:0; }
  .px.p3d-result .p3d-result__next { grid-area:tiles; }
  .px.p3d-result .p3d-result__actions { grid-area:actions;
    display:grid; grid-template-columns:358px minmax(0,1fr);
    gap:8px 14px; align-items:start; }
  .p3d-result__share-row2 { grid-column:2; grid-row:1; }
  .px.p3d-result .p3d-result__buttons { grid-column:1;
    grid-row:1; }
  .p3d-result__consent { grid-column:1; grid-row:2; }
  .p3d-result__backhome { grid-column:2; grid-row:2; }
  .p3d-result__today { grid-column:1 / -1; grid-row:3; }
  .px.p3d-result .p3d-result__challenge-status,
  .px.p3d-result .p3d-result__report { grid-column:1 / -1; }
  .px.p3d-result .p3d-result__grid,
  .px.p3d-result .p3d-result__rating,
  .px.p3d-result .p3d-bar,
  .px.p3d-result .p3d-result__xpline { grid-column:1 / -1;
    float:none; width:auto; }
  .px.p3d-result .p3d-result__amount { font-size:30px; }
  .px.p3d-result .pn.on.p3d-result__pane--pending {
    display:flex; flex-direction:column; }
  .px.p3d-result .p3d-result__again { min-height:46px; }
  .px.p3d-result .pn.on > * { width:auto; float:none;
    clear:none; margin-bottom:0; }
  .px.p3d-result .p3d-result__eyebrow,
  .px.p3d-result .p3d-result__verdict,
  .px.p3d-result .p3d-result__vs,
  .px.p3d-result .p3d-result__amount,
  .px.p3d-result .p3d-result__balance,
  .px.p3d-result .p3d-result__actions { width:auto; }
  .px.p3d-result .p3d-result__next,
  .px.p3d-result .p3d-result__grid { float:none; width:auto; }
}

@media (min-width:700px) and (max-height:560px){
 .px.p3d-result .p3d-over__card{padding:8px 14px 12px}
 .px.p3d-result .pn.on{gap:4px 14px}
 .px.p3d-result .p3d-result__verdict{font-size:38px;margin-top:2px}
 .px.p3d-result .p3d-result__youget{padding:8px 14px;gap:2px}
 .px.p3d-result .p3d-result__amount{font-size:24px}
 .p3d-result__kv{font-size:12px}
 .px.p3d-result .p3d-result__balance{padding-top:7px}
 .px.p3d-result .p3d-result__cell{padding:7px 10px}
 .px.p3d-result .p3d-result__value{font-size:17px}
 .px.p3d-result .p3d-result__actions{gap:6px 14px}
 .px.p3d-result .p3d-result__share-row2 .p3d-btn{min-height:32px}
 .px.p3d-result .p3d-result__again{min-height:38px;font-size:18px}
 .px.p3d-result .p3d-result__backhome .p3d-btn{min-height:32px}
 .p3d-result__today{padding:5px 12px}
 .p3d-result__consent{font-size:11px}
}
/* Step421E1 (Batch E P1): confetti (win only, decorative),
   BEST SHOT card from real replay data, loss heading size,
   today footer pinned in view, compact portrait fit. */
.p3d-result__confetti{position:relative;height:0;overflow:visible;
 pointer-events:none}
.p3d-result__confetti i{position:absolute;top:-6px;width:7px;height:11px;
 border-radius:2px;opacity:.9;transform:rotate(24deg)}
.px.p3d-result .p3d-result__verdict--loss{font-size:40px;
 color:#eef1e8;line-height:1.02}
.p3d-result__bestshot{display:flex;align-items:center;gap:12px;
 border:1px solid #283528;border-radius:16px;padding:10px 12px;
 background:linear-gradient(180deg,#161f16,#0d120d);text-align:left}
.p3d-result__bestshot-ball{flex:none;width:44px;height:44px;
 border-radius:12px;display:grid;place-items:center;
 background:#0a2e16;border:1px solid #283528;
 font:800 18px "Barlow Condensed",sans-serif;color:#eef1e8}
.p3d-result__bestshot-words{flex:1;min-width:0;display:flex;
 flex-direction:column;gap:1px}
.p3d-result__bestshot-label{font:800 11px "Barlow Condensed",sans-serif;
 letter-spacing:.14em;color:#a9b2a2}
.p3d-result__bestshot-title{font:800 17px/1.15 "Barlow Condensed",sans-serif;
 font-style:italic;color:#eef1e8;text-transform:uppercase}
.p3d-result__bestshot .p3d-btn{min-height:40px;padding:0 14px;
 font-size:14px;flex:none}
.px.p3d-result--loss .p3d-result__again{
 background:#161f16;color:#eef1e8;border:1px solid #283528;
 box-shadow:none}
.p3d-result__today{position:sticky;bottom:0;z-index:3;
 box-shadow:0 -10px 24px rgba(0,0,0,.55)}
@media (max-width:699px){
 .px.p3d-result .p3d-over__card{padding:10px 14px 14px}
 .px.p3d-result .pn.on{gap:8px}
 .px.p3d-result .p3d-result__verdict{font-size:48px;margin-top:10px}
 .px.p3d-result .p3d-result__verdict--loss{font-size:34px}
 .px.p3d-result .p3d-result__youget{padding:11px 13px 10px;gap:5px}
 .px.p3d-result .p3d-result__amount{font-size:30px}
 .px.p3d-result .p3d-result__cell{padding:7px 9px}
 .px.p3d-result .p3d-result__value{font-size:19px}
 .px.p3d-result .p3d-result__actions{gap:8px}
 .px.p3d-result .p3d-result__again{min-height:46px}
 .px.p3d-result .p3d-result__share-row2 .p3d-btn,
 .px.p3d-result .p3d-result__backhome .p3d-btn{min-height:40px}
}
@media (min-width:700px){
 .px.p3d-result .pn.on{grid-template-areas:"venue youget"
  "verdict youget" "vs youget" "tiles bestshot"
  "actions actions" "detail detail"}
 .p3d-result__bestshot{grid-area:bestshot;align-self:start}
 .px.p3d-result .p3d-result__verdict--loss{font-size:34px}
}
@media (prefers-reduced-motion:reduce){
 .p3d-result__confetti{display:none}}
/* Step355C (FinalVoidP/L): void-only design geometry -
   venue pill, 34px one-line verdict, inset kv card
   13.5px rows, shield note, centred stacked actions
   pinned after the card. Win/Loss untouched (scoped
   under .p3d-result__body--void). 120s kept. */
/* Step421F1 Void landscape: verdict left, settlement +
   all three buttons right, visible above the nav. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-result .p3d-result__body--void{display:grid;
  grid-template-columns:minmax(0,1fr) minmax(0,1fr);
  column-gap:24px;align-items:start;text-align:left}
 .p3d-result__body--void .p3d-result__eyebrow{grid-column:1}
 .p3d-result__body--void .p3d-result__verdict{grid-column:1}
 .p3d-result__body--void .p3d-result__vs{grid-column:1}
 .p3d-result__body--void .p3d-result__pendingnote{grid-column:1;grid-row:4}
 .p3d-result__body--void .p3d-result__settle{grid-column:2;
  grid-row:1/span 2;margin:0}
 .p3d-result__body--void .p3d-result__actions{grid-column:2;
  grid-row:3/span 2}
 .p3d-result__body--void .p3d-result__buttons{
  flex-direction:column;gap:8px}
 .p3d-result__body--void .p3d-result__buttons .p3d-btn{
  min-height:46px;width:100%}
}
.px.p3d-result .p3d-result__body--void{display:flex;
 flex-direction:column;gap:10px;max-width:560px;
 margin:0 auto;width:100%}
.px.p3d-result .p3d-result__body--void
 .p3d-result__eyebrow{align-self:center;background:#283528;
 color:#d7ddd0;transform:skewX(-12deg);padding:3px 12px;
 font:800 13px/1.25 "Barlow Condensed",sans-serif;
 letter-spacing:.03em;margin-top:18px}
.px.p3d-result .p3d-result__body--void
 .p3d-result__verdict{font-size:34px;line-height:1.05;
 margin-top:6px;color:#eef1e8}
.px.p3d-result .p3d-result__body--void .p3d-result__vs{
 font-size:13.5px;margin-top:0}
.px.p3d-result .p3d-result__body--void
 .p3d-result__settle{border:1px solid #283528;
 border-radius:14px;padding:4px 14px;
 background:linear-gradient(180deg,#161f16,#0d120d)}
.px.p3d-result .p3d-result__body--void .kv{
 min-height:40px;padding:4px 0;font-size:13.5px}
.px.p3d-result .p3d-result__body--void .kv .t{
 font-size:13.5px}
.px.p3d-result .p3d-result__body--void .kv .h{
 font:700 13.5px "Barlow",sans-serif;letter-spacing:0;
 text-transform:none;color:#eef1e8}
.px.p3d-result .p3d-result__body--void .kv .h.lime{
 color:#c6ff5a}
.px.p3d-result .p3d-result__body--void
 .p3d-result__pendingnote{display:flex;gap:8px;
 font-size:13px;line-height:1.4;color:#d8dcd2}
.px.p3d-result .p3d-result__body--void
 .p3d-result__pendingnote i{color:#c6ff5a;
 font-style:normal;flex:none}
.px.p3d-result .p3d-result__body--void
 .p3d-result__buttons{display:flex;flex-direction:column;
 gap:10px}
.px.p3d-result .p3d-result__body--void .p3d-btn{
 width:100%;min-height:50px;display:grid;
 place-items:center;text-align:center;font-size:18px}
.px.p3d-result .p3d-result__body--void
 .p3d-btn--ghost{min-height:46px;font-size:16px}
@media (min-width:700px){
 .px.p3d-result .p3d-result__body--void{max-width:620px}
}
/* Step421F1 Void landscape (after the flex rules so it
   wins): verdict left, settlement + buttons right. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-result .p3d-result__body--void{display:grid;
  grid-template-columns:minmax(0,1fr) minmax(0,1fr);
  column-gap:24px;align-items:start;text-align:left;
  max-width:860px;width:100%}
 .px.p3d-result .p3d-result__body--void
  .p3d-result__eyebrow{grid-column:1;grid-row:1;justify-self:start}
 .px.p3d-result .p3d-result__body--void
  .p3d-result__verdict{grid-column:1;grid-row:2;text-align:left}
 .px.p3d-result .p3d-result__body--void
  .p3d-result__vs{grid-column:1;grid-row:3;text-align:left}
 .px.p3d-result .p3d-result__body--void
  .p3d-result__pendingnote{grid-column:1}
 .px.p3d-result .p3d-result__body--void
  .p3d-result__settle{grid-column:2;grid-row:1/span 2;margin:0}
 .px.p3d-result .p3d-result__body--void
  .p3d-result__actions{grid-column:2;grid-row:3/span 2}
 .px.p3d-result .p3d-result__body--void
  .p3d-result__buttons{flex-direction:column;gap:8px}
 .px.p3d-result .p3d-result__body--void .p3d-btn{
  min-height:44px;width:100%}
 .p3d-result__body--void .kv .t{white-space:nowrap}
 .px.p3d-result .p3d-result__today{position:static}
}
@media (orientation:portrait) and (max-width:699px){
 .px.p3d-result .p3d-result__body--void{min-height:calc(100dvh - 36px)}
 .px.p3d-result .p3d-result__body--void .p3d-result__actions{margin-top:auto}
}
/* Step426B loss/win fold: the duplicate detail grid +
   rating + XP bar sat below the fold in both orientations
   (Claude Loss has no stats grid; figures already in the
   Result card + tiles). They now live in a collapsed
   MATCH DETAILS fold whose summary sits inside the fold
   P+L; opening it is the player's choice. Compact
   landscape result so summary + today fit 390 high. */
.p3d-result__detail-fold{border:1px solid #283528;border-radius:14px;background:linear-gradient(180deg,#161f16,#0d120d);padding:0 14px}
.p3d-result__detail-fold>summary{cursor:pointer;list-style:none;min-height:38px;display:flex;align-items:center;justify-content:space-between;font:800 12px/1 "Barlow Condensed",sans-serif;letter-spacing:.12em;color:#a9b2a2}
.p3d-result__detail-fold>summary::-webkit-details-marker{display:none}
.p3d-result__detail-fold>summary::after{content:"▾";color:#c6ff5a;font-size:14px}
.p3d-result__detail-fold[open]>summary::after{content:"▴"}
.p3d-result__detail-fold[open]{padding-bottom:14px}
.p3d-result__detail-fold .p3d-result__grid{margin-top:2px}
@media (min-width:700px){
 .px.p3d-result .p3d-result__detail-fold{grid-column:1/-1}
}
@media (min-width:700px) and (max-height:560px){
 .px.p3d-result .pn.on{gap:3px 14px}
 .px.p3d-result .p3d-result__verdict{font-size:32px}
 .px.p3d-result .p3d-result__youget{padding:6px 14px;gap:1px}
 .px.p3d-result .p3d-result__amount{font-size:21px}
 .p3d-result__kv{font-size:11.5px}
 .px.p3d-result .p3d-result__balance{padding-top:5px}
 .px.p3d-result .p3d-result__cell{padding:5px 10px}
 .px.p3d-result .p3d-result__value{font-size:15px}
 .p3d-result__bestshot{padding:6px 12px}
 .p3d-result__bestshot-ball{width:36px;height:36px}
 .px.p3d-result .p3d-result__actions{gap:5px 14px}
 .px.p3d-result .p3d-result__share-row2 .p3d-btn{min-height:30px}
 .px.p3d-result .p3d-result__again{min-height:34px}
 .px.p3d-result .p3d-result__backhome .p3d-btn{min-height:30px}
 .p3d-result__today{padding:4px 12px}
 .p3d-result__detail-fold>summary{min-height:32px}
 .px.p3d-result .p3d-result__body--void{grid-template-columns:minmax(0,.92fr) minmax(0,1.08fr)}
 .px.p3d-result .p3d-result__body--void .kv .h{white-space:nowrap}
}

/* Step426B fold fit: empty challenge/report rows and the
   win SKIP row pushed the fold summary below 844/390.
   Empty rows collapse; SKIP floats top-right of the card. */
.px.p3d-result .p3d-result__challenge-status:empty,
.px.p3d-result .p3d-result__report:empty{display:none}
.px.p3d-result .p3d-over__card{position:relative}
.px.p3d-result .p3d-result__skip{position:absolute;top:8px;right:12px;z-index:4;margin:0;min-height:32px;padding:0 12px}
/* Step440B: SKIP floats over the youget head in landscape
   (amount at top-right) - reserve its width so the payout
   figure is never covered. Portrait head sits lower, but
   the reserve is harmless there. */
.px.p3d-result .p3d-result__youget-head{padding-right:64px}

/* Step426B win landscape fold fit: consent line + best-shot
   sub-line are the rows Claude WinL does not carry. */
@media (min-width:700px) and (max-height:560px){
 .px.p3d-result .p3d-result__consent{display:none}
 .p3d-result__bestshot .p3d-result__cell-sub{display:none}
 .px.p3d-result .p3d-result__today{padding:2px 12px}
 .p3d-result__today .p3d-result__limits{min-height:28px}
}

@media (min-width:700px) and (max-height:560px){
 .px.p3d-result .p3d-over__card{padding-top:5px}
 .px.p3d-result .pn.on{gap:2px 14px}
 .px.p3d-result .p3d-result__verdict{font-size:29px;margin-top:0}
 .px.p3d-result .p3d-result__vs{font-size:12px}
 .px.p3d-result .p3d-result__youget{gap:0}
 .p3d-result__kv{line-height:1.35}
 .px.p3d-result .p3d-result__balance-amt{font-size:18px}
 .p3d-result__detail-fold>summary{min-height:29px}
}

/* ---- CLEAR OF THE TOP BAR (2027-01-01) ----
   The bar with the balance and the bell (CurrencyHud, 71px) lies
   over the top of this page. It hid the venue and the upper half
   of YOU WON, so the page now starts below it. The rows of the
   prize card give back most of that height, and the buttons stay
   about where the thumb knows them. */
.px.p3d-result .p3d-over__card{padding-top:81px}
.px.p3d-result .p3d-result__youget .p3d-result__kv{padding:4px 0}
@media (max-width:699px){
 .px.p3d-result .p3d-result__verdict{margin-top:0}
}
/* A low phone: everything up to HOME without scrolling. The line
   about today no longer sticks to the edge there: it lay on the
   buttons. */
@media (max-width:699px) and (max-height:720px){
 .px.p3d-result .p3d-over__card{padding-top:77px}
 .px.p3d-result .pn.on{gap:6px}
 .px.p3d-result .p3d-result__venue{display:none}
 .px.p3d-result .p3d-result__verdict{font-size:42px}
 .px.p3d-result .p3d-result__youget{padding:7px 13px;margin-top:2px}
 .px.p3d-result .p3d-result__youget .p3d-result__kv{padding:0}
 .px.p3d-result .p3d-result__cell{padding:5px 9px}
 .px.p3d-result .p3d-result__bestshot{padding:6px 12px}
 .px.p3d-result .p3d-result__actions{gap:6px}
 .px.p3d-result .p3d-result__consent{display:none}
 .px.p3d-result .p3d-result__today{position:static}
}
@media (orientation:portrait) and (max-width:699px){
 .px.p3d-result .p3d-result__body--void{min-height:calc(100dvh - 107px)}
}
/* Two columns: the confetti had no place of its own in the grid and
   fell on MATCH DETAILS. It belongs to YOU WON. */
@media (min-width:700px){
 .px.p3d-result .p3d-result__confetti{grid-area:venue;width:100%}
}
/* A phone held sideways has no such room. There the bar stays away
   from this page: what it covered was the prize. The balance is on
   the card. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-result .p3d-over__card{padding-top:8px}
 .px.p3d-result .p3d-result__youget .p3d-result__kv{padding:0}
 body[data-view="result"] .p3d-chud{display:none!important}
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
 * The single gate.
 *
 * Admits a terminal result in either of its two server shapes.
 * The identity requirements are unchanged and apply to both: a
 * card with no match and no winner has nothing to say.
 *
 * @param {object} payload - a pool:gameOver payload
 * @returns {boolean} true for a committed settlement, and for a
 *   terminal result whose settlement the server reported as
 *   pending
 */
export function accepts(payload) {

    // ---- identity, required by BOTH shapes ----
    // Preserved exactly as it was. Nothing below relaxes it.
    if (!payload || !payload.matchId || !payload.winnerId) {
        return false;
    }

    // ---- shape 1: the committed settlement ----
    // Strict === true, so the string "true" and any truthy
    // stand-in are still refused.
    if (payload.settled === true) {
        return true;
    }

    // ---- shape 2: terminal, settlement not confirmed ----
    //
    // settled !== true is written rather than settled === false
    // so this branch can never overlap shape 1, whatever a
    // future emitter sends. settlementPending must be the
    // boolean true: the bare pre-settlement announce carries no
    // such field and stays refused, which is the behaviour the
    // original gate had and which must not change.
    return payload.settled !== true &&
        payload.settlementPending === true;

}

/**
 * True when an ACCEPTED payload is the unsettled shape.
 *
 * Exported so the gate and the renderer cannot drift apart, and
 * so the suite can assert the classification directly rather
 * than inferring it from rendered text.
 *
 * @param {object} payload - an accepted pool:gameOver payload
 * @returns {boolean}
 */
export function isSettlementPending(payload) {

    return accepts(payload) && payload.settled !== true;

}

const signed = (n) =>
    Number.isFinite(n) ? (n > 0 ? `+${n}` : String(n)) : null;

export default class MatchResultView {

    /**
     * @param {object} options
     * @param {object} [options.authClient] - to identify "me"
     * @param {Function} [options.onPlayAgain]
     * @param {Function} [options.playAgainInfo] - () => {table, fee}
     *   or null: what PLAY AGAIN replays, asked each time a card shows
     * @param {Function} [options.onReturnToLobby]
     * @param {Function} [options.onChallengeFriend] - challenge-
     *   a-friend from the result screen; called with the match
     *   payload. The app opens the friend picker, whose
     *   CHALLENGE buttons compose a private invitee-only
     *   challenge (Wave13-C) - this view creates nothing.
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            authClient = null,
            onPlayAgain = null,
            playAgainInfo = null,
            onReturnToLobby = null,
            onChallengeFriend = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.authClient = authClient;
        this.onPlayAgain = onPlayAgain;
        this.playAgainInfoSource = playAgainInfo;
        this.onReturnToLobby = onReturnToLobby;
        this.onChallengeFriend = onChallengeFriend;
        this.onHistory = options.onHistory || null;
        this.onReplay = options.onReplay || null;
        this.onLimits = options.onLimits || null;
        this._resultDetail = null;
        this.doc = doc;

        // REPORT THIS MATCH (2026-12-08). { reportMatch(matchId,
        // reason), reasons: [{id, label}], canReport(matchId) }, or
        // null for no link at all. The view sends a match id and a
        // reason and shows what came back; the server decides who
        // was seated and who is reported.
        this.reportClient = options.reportClient || null;
        this._reportBusy = false;

        // §6 WINNING CARD. { getInviteLink(), postToChat(matchId,
        // hideAmount), openUrl(url), copyText(text) } or null to
        // use the default network clients (loaded lazily so this
        // view stays DOM/network-free in tests). Injectable so
        // the suite drives every share path without a browser.
        this.winningCardClient = options.winningCardClient || null;
        this._shareBusy = false;
        this._inviteLink = null;

        this.payload = null;
        this.won = false;

        // Step 349: the private void detail
        // (pool:matchVoidedDetail - own figures only) may
        // arrive before or after the room void event.
        // _voidMatchId names the void card currently shown;
        // _pendingVoidDetail holds a detail that arrived
        // first, merged by showVoid() for the same match.
        this._voidMatchId = null;
        this._pendingVoidDetail = null;

        /** Called when the coin shower starts; the app plays its sound. */
        this.onCoins = typeof options.onCoins === "function"
            ? options.onCoins : null;
        this.pending = false;

        // Wave 27 B victory sequence timers (injectable).
        this._setDelay = typeof options.setTimeout === "function"
            ? options.setTimeout
            : (typeof setTimeout === "function"
                ? (fn, ms) => setTimeout(fn, ms) : null);
        this._clearDelay = typeof options.clearTimeout === "function"
            ? options.clearTimeout
            : (typeof clearTimeout === "function"
                ? (id) => clearTimeout(id) : null);
        this._reducedMotionOption =
            typeof options.reducedMotion === "boolean"
                ? options.reducedMotion : null;
        this.sequenceStage = null;
        this._sequenceTimers = [];

        // What PLAY AGAIN replays - { table, fee } from the lobby -
        // or null when there is nothing to name.
        this.playAgainInfo = null;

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

    /**
     * Step427B V1: a venue/mode pill whose trailing mode
     * token (1v1, 1v3...) sits in its own span exempt from
     * the container's uppercase, normalised to small-v
     * even if a caller handed in 1V1.
     */
    _modePill(tag, className, text) {
        const el = (t, c, x) => this._el(t, c, x);
        const pill = el(tag, className);
        const match = /^(.*?)(\s*\u00b7\s*)?(1v\d+)$/i
            .exec(String(text).trim());
        if (!match) {
            pill.textContent = text;
            return pill;
        }
        const [, head, sep, mode] = match;
        if (head) pill.appendChild(el("span", null, head));
        if (sep) pill.appendChild(el("span", null, sep));
        pill.appendChild(el("span", "p3d-result__mode",
            mode.replace(/v/i, "v")));
        return pill;
    }

    _build() {

        ensureProto(this.doc);
        ensureStyle(this.doc);

        this.element = this._el(
            "div", "px p3d-over p3d-over--show p3d-result");

        this.card = this._el("div", "p3d-over__card");

        this.bodyEl = this._el("div", "p3d-result__body");

        this.card.appendChild(this.bodyEl);

        this.element.appendChild(this.card);

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /** Starts the coin shower once the card has been laid out. */
    _startCoins(target) {

        this._stopCoins();

        const win = typeof window !== "undefined" ? window : null;

        if (!win || typeof win.requestAnimationFrame !== "function") {
            return;
        }

        const token = {};
        this._coinToken = token;

        // two frames: the card is added and shown in the first
        win.requestAnimationFrame(() => win.requestAnimationFrame(() => {

            // Still the card they were meant for? The coins fly to the
            // balance line since Wave 27, but only the prize cell was
            // looked for here, so for two weeks no coin fell and none
            // was heard (2027-01-01).
            if (this._coinToken !== token || !target ||
                (target !== this.balanceEl && target !== this.prizeEl)) {
                return;
            }

            try {
                this._coins = playCoinFlow({
                    doc: this.doc, win, host: this.element, target
                });

                // Heard only when coins are really on screen (so
                // never with reduced motion, never off screen).
                if (this._coins && this._coins.coins > 0 &&
                    typeof this.onCoins === "function") {
                    this.onCoins(this._coins.coins);
                }
            } catch {
                // decoration never breaks the result card
                this._coins = null;
            }

        }));

    }

    _stopCoins() {

        this._coinToken = null;

        if (this._coins) {
            this._coins.cancel();
            this._coins = null;
        }

    }

    _clearBody() {

        // Step442B: the async detail reads (applyResultDetail /
        // applyVoidDetail) re-render the whole card after it is
        // already on screen, so a player who had Tabbed to
        // REMATCH / MATCH HISTORY lost focus to BODY when the
        // detail landed (probe-measured win + void). Remember
        // the focused control and restore focus to its rebuilt
        // twin once the synchronous render finishes - only when
        // focus was actually lost, never steal it from elsewhere
        // (same pattern as ReplaysView Step436B).
        try {
            const doc = this.doc ||
                (typeof document !== "undefined"
                    ? document : null);
            const active = doc?.activeElement;
            if (active && this.bodyEl?.contains?.(active) &&
                (active.tagName === "BUTTON" ||
                    active.tagName === "INPUT" ||
                    active.getAttribute?.("role") === "tab")) {
                const key = {
                    cls: String(active.className || ""),
                    label: active.getAttribute?.("aria-label"),
                    text: (active.textContent || "")
                        .replace(/\s+/g, " ").trim()
                };
                const restore = () => {
                    try {
                        const now = doc.activeElement;
                        if (now && now !== doc.body) return;
                        const cands = [...this.bodyEl
                            .querySelectorAll(
                                "button,input,[role='tab']")];
                        const twin = cands.find((c) =>
                            String(c.className || "") ===
                                key.cls &&
                            (key.label
                                ? c.getAttribute?.(
                                    "aria-label") === key.label
                                : (c.textContent || "")
                                    .replace(/\s+/g, " ")
                                    .trim() === key.text));
                        if (twin && !twin.disabled) {
                            twin.focus?.();
                        }
                    } catch { /* stub */ }
                };
                if (typeof queueMicrotask === "function") {
                    queueMicrotask(restore);
                } else if (typeof setTimeout === "function") {
                    setTimeout(restore, 0);
                }
            }
        } catch { /* stub */ }

        this._stopCoins();
        for (const id of this._sequenceTimers) {
            if (this._clearDelay) this._clearDelay(id);
        }
        this._sequenceTimers = [];
        this.sequenceStage = null;
        this.balanceEl = null;
        this.nextEl = null;
        this.seqBarEl = null;
        this.skipButton = null;
        if (this.element?.removeAttribute) {
            this.element.removeAttribute("data-sequence-stage");
        }
        if (this.bodyEl?.classList?.remove) {
            this.bodyEl.classList.remove(
                "p3d-result__body--void");
        }

        // The two renderers own different element handles. A
        // stale handle from the card that was just replaced
        // would let a caller read text that is no longer on
        // screen, so both sets are dropped here.
        this.pendingEl = null;
        this.pendingNoteEl = null;
        this.prizeEl = null;
        this.ratingEl = null;
        this.deltaEl = null;
        this.xpFillEl = null;
        this.opponentEl = null;
        this.challengeStatusEl = null;
        this.resultPaneEl = null;
        this.sharePaneEl = null;
        this.venueEl = null;
        this.amountEl = null;
        this.homeButton = null;
        this.limitsButton = null;
        this.tabButtons = null;
        this._tab = 0;

        if (typeof this.bodyEl.replaceChildren === "function") {
            this.bodyEl.replaceChildren();
        } else {
            this.bodyEl.children = [];
        }

    }

    /**
     * Renders a terminal result.
     *
     * @param {object} payload - the pool:gameOver payload
     * @returns {boolean} false when the payload is not a terminal
     *   result, in which case nothing is drawn and the caller
     *   should not show this view.
     */
    show(payload) {

        if (!accepts(payload)) {
            return false;
        }

        this.payload = payload;
        this._voidMatchId = null;

        const myId = this.authClient ? this.authClient.userId : null;

        this.won = Boolean(myId) && payload.winnerId === myId;

        // What PLAY AGAIN replays, asked fresh for every card: the
        // challenge this was, else the lobby's last table.
        this.challengeEnd = challengeResult(payload, this.won);

        if (this.challengeEnd) {
            this.setPlayAgain(this.challengeEnd);
        } else if (typeof this.playAgainInfoSource === "function") {
            try {
                this.setPlayAgain(this.playAgainInfoSource());
            } catch {
                this.setPlayAgain(null);
            }
        }

        // The branch is taken from the SAME predicate the gate
        // used, so an accepted payload can never reach the money
        // renderer without settled === true.
        this.pending = isSettlementPending(payload);

        if (this.pending) {
            this._renderPending();
        } else {
            this._render();
        }

        return true;

    }

    /**
     * Step345 FinalVoid: MATCH CANCELLED card for a seated
     * player. Separate from show()/accepts() - a void has
     * no winner and no settlement, and the money gate must
     * keep refusing it. Server values only: the room void
     * emit carries { matchId, reason } and never figures
     * (watchers hear it); entry/balance rows render only
     * from the private pool:matchVoidedDetail (Step 349,
     * own figures only), merged here when it arrived first
     * or by applyVoidDetail() when it arrives after.
     */
    showVoid(payload) {
        if (!payload || !payload.matchId) return false;
        if (this._pendingVoidDetail &&
            this._pendingVoidDetail.matchId ===
                payload.matchId) {
            payload = { ...payload,
                ...this._pendingVoidDetail };
            this._pendingVoidDetail = null;
        }
        this.payload = payload;
        this._voidMatchId = payload.matchId;
        this.won = false;
        this.pending = false;
        this._clearBody();
        if (this.bodyEl && this.bodyEl.classList) {
            this.bodyEl.classList.add(
                "p3d-result__body--void");
        }
        const el = (t, c, x) => this._el(t, c, x);
        // Step421F1: design chip "DOWNTOWN LONDON \u00b7
        // 1v1". The room void carries no venue, but the
        // private detail's returned entry maps exactly to
        // one venue tier - exact match only, never guessed.
        const tier = Number.isInteger(
                payload.entryReturnedUnits)
            ? findStakeByEntryFee(payload.entryReturnedUnits)
            : null;
        const venue = tier ? tier.name
            : typeof payload.venue === "string" &&
                payload.venue.trim()
            ? payload.venue.trim()
            : typeof payload.venueName === "string" &&
                payload.venueName.trim()
                ? payload.venueName.trim() : null;
        this.bodyEl.appendChild(venue
            ? this._modePill("div", "p3d-result__eyebrow",
                `${venue} \u00b7 1v1`)
            : el("div", "p3d-result__eyebrow",
                "NO RESULT"));
        this.verdictEl = el("div",
            "p3d-result__verdict p3d-result__verdict--loss",
            "MATCH CANCELLED");
        this.bodyEl.appendChild(this.verdictEl);
        const reason = payload.reason ===
            "BOTH_PLAYERS_ABANDONED"
            ? "Both players lost connection for " +
                "120 seconds."
            : "The server cancelled this match. " +
                "Nobody won it.";
        this.bodyEl.appendChild(
            el("div", "p3d-result__vs", reason));
        const settle = el("div", "p3d-result__settle");
        let rows = 0;
        const kv = (label, value, lime = false) => {
            const row = el("div", "kv");
            row.append(el("span", "t m", label),
                el("span", "h" + (lime ? " lime" : ""),
                    value));
            settle.appendChild(row);
            rows += 1;
        };
        if (Number.isFinite(payload.entryReturnedUnits)) {
            kv("Your entry", "Returned, " +
                formatUsdt(payload.entryReturnedUnits,
                    { group: true, fixed2: true }), true);
        }
        if (Number.isFinite(payload.platformFee)) {
            kv("Fee", payload.platformFee > 0
                ? formatUsdt(payload.platformFee,
                    { group: true }) : "None");
        } else if (Number.isFinite(
                payload.entryReturnedUnits)) {
            // Entry returned in full: no fee was taken.
            kv("Fee", "None");
        }
        kv("Rating", "No change");
        if (Number.isFinite(payload.balanceUnits)) {
            kv("Balance", formatUsdt(payload.balanceUnits,
                { group: true, fixed2: true }));
        }
        if (rows) this.bodyEl.appendChild(settle);
        const voidNote = el("div",
            "p3d-result__pendingnote");
        const voidIcon = el("i");
        paintGlyphIcon(voidIcon, "shield", 16);
        voidNote.append(voidIcon,
            el("span", null,
                "Nobody won, so nobody was paid. It shows " +
                "as Void in Match history."));
        this.bodyEl.appendChild(voidNote);
        const wrap = el("div", "p3d-result__actions");
        const row = el("div", "p3d-result__buttons");
        const find = el("button",
            "p3d-btn p3d-result__again", "FIND ANOTHER TABLE");
        find.type = "button";
        find.addEventListener("click", () => {
            if (typeof this.onPlayAgain === "function") {
                this.onPlayAgain(this.payload);
            } else if (typeof this.onReturnToLobby ===
                "function") {
                this.onReturnToLobby();
            }
        });
        row.appendChild(find);
        if (typeof this.onHistory === "function") {
            const history = el("button",
                "p3d-btn p3d-btn--ghost p3d-result__history",
                "MATCH HISTORY");
            history.type = "button";
            history.addEventListener("click",
                () => this.onHistory());
            row.appendChild(history);
        }
        const home = el("button",
            "p3d-btn p3d-btn--ghost p3d-result__lobby", "HOME");
        home.type = "button";
        home.addEventListener("click", () => {
            if (typeof this.onReturnToLobby === "function") {
                this.onReturnToLobby();
            }
        });
        row.appendChild(home);
        wrap.appendChild(row);
        this.bodyEl.appendChild(wrap);
        return true;
    }

    /**
     * Step 349: the private void detail - this player's own
     * entryReturnedUnits / balanceUnits, sent only to them.
     * Only those two figures are read; anything else in the
     * payload is ignored. If the void card for this match
     * is showing, it re-renders with the rows; if the room
     * event has not arrived yet, the detail is held for
     * showVoid() to merge. It never shows the card by
     * itself and never touches a settled result.
     *
     * @returns {boolean} true when the showing card was
     *   updated; false when held for showVoid() or refused.
     */
    applyVoidDetail(detail) {
        if (!detail || !detail.matchId) return false;
        const clean = { matchId: detail.matchId };
        if (Number.isSafeInteger(detail.entryReturnedUnits) &&
            detail.entryReturnedUnits > 0) {
            clean.entryReturnedUnits =
                detail.entryReturnedUnits;
        }
        if (Number.isSafeInteger(detail.balanceUnits) &&
            detail.balanceUnits >= 0) {
            clean.balanceUnits = detail.balanceUnits;
        }
        if (!("entryReturnedUnits" in clean) &&
            !("balanceUnits" in clean)) {
            return false;
        }
        if (this._voidMatchId === detail.matchId &&
            this.payload &&
            this.payload.matchId === detail.matchId) {
            return this.showVoid(
                { ...this.payload, ...clean });
        }
        this._pendingVoidDetail = clean;
        return false;
    }

    /** Where result content lands (the Win/Lose pane). */
    _pane() {
        return this.resultPaneEl || this.bodyEl;
    }

    /**
     * Prototype B5 tabs: Win card / Lose card (whichever this
     * result is - the other outcome is never faked) and Share
     * card (winner + settled only; otherwise disabled).
     */
    _buildTabs() {

        const el = (t, c, x) => this._el(t, c, x);
        const canShare = this._canShareWinningCard();

        const tabs = el("div", "tb");
        tabs.setAttribute?.("role", "tablist");
        this.tabButtons = [
            el("button", "on", this.won ? "Win card" : "Lose card"),
            el("button", null, "Share card")
        ];
        // Step 241 (A9): roving tabindex + arrow keys
        // (disabled Share tab is skipped) + tabpanels.
        const uid = tabUid("p3d-result");
        this.tabButtons.forEach((button, index) => {
            button.type = "button";
            button.id = `${uid}-tab-${index}`;
            button.setAttribute?.("role", "tab");
            button.setAttribute?.("aria-controls",
                `${uid}-panel-${index}`);
            paintTab(button, index === 0);
            if (index === 1 && !canShare) {
                button.disabled = true;
                button.setAttribute?.("title", this.pending
                    ? "Share opens once settlement is confirmed"
                    : "Only the winner gets a share card");
            }
            button.addEventListener("click", () =>
                this._selectTab(index));
            tabs.appendChild(button);
        });

        this.resultPaneEl = el("div", "pn on");
        this.sharePaneEl = el("div", "pn");
        wireTabPanel(this.resultPaneEl, this.tabButtons[0],
            `${uid}-panel-0`);
        wireTabPanel(this.sharePaneEl, this.tabButtons[1],
            `${uid}-panel-1`);
        wireTabKeys(this.tabButtons,
            (index) => this._selectTab(index));
        this._tab = 0;

        this.bodyEl.append(tabs, this.resultPaneEl,
            this.sharePaneEl);

    }

    _selectTab(index) {

        if (index === 1 && !this._canShareWinningCard()) {
            return false;
        }
        this._tab = index;
        const toggleOn = (node, on) => {
            if (!node) {
                return;
            }
            const base = String(node.className || "")
                .split(/\s+/).filter((c) => c && c !== "on");
            node.className = base.join(" ") + (on ? " on" : "");
        };
        if (this.tabButtons) {
            this.tabButtons.forEach((button, i) => {
                toggleOn(button, i === index);
                paintTab(button, i === index);
            });
        }
        // Step443B: the SHARE door lives inside the result
        // pane it hides, so activating it dropped focus to
        // BODY (probe; the Share card tab itself kept
        // focus). Capture before hiding (the hide itself
        // blurs), then hand focus to the selected tab.
        let focusWasInHiddenPane = false;
        try {
            const doc = this.doc ||
                (typeof document !== "undefined"
                    ? document : null);
            const active = doc?.activeElement;
            const hiddenPane = index === 1
                ? this.resultPaneEl : this.sharePaneEl;
            focusWasInHiddenPane = Boolean(
                active && hiddenPane?.contains?.(active));
        } catch { /* stub */ }
        toggleOn(this.resultPaneEl, index === 0);
        toggleOn(this.sharePaneEl, index === 1);
        if (focusWasInHiddenPane) {
            try {
                this.tabButtons?.[index]?.focus?.();
            } catch { /* stub */ }
        }
        return true;

    }

    // ============================================================
    // THE PENDING CARD
    // ============================================================
    //
    // Deliberately separate from _render(). The money renderer is
    // not made conditional, so there is no path through it that
    // could print a figure for an unsettled match: the two cards
    // share only the verdict line and the buttons.
    //
    // Every field the server sends on this shape is rendered.
    // That is the whole payload - matchId and winnerId - and it
    // is why this card has no grid, no rating block and no XP
    // bar. Nothing is inferred from the absence.
    _renderPending() {

        this._clearBody();
        this._buildTabs();
        if (this.resultPaneEl) {
            this.resultPaneEl.className +=
                " p3d-result__pane--pending";
        }

        const el = (t, c, x) => this._el(t, c, x);

        this._pane().appendChild(
            el("div", "p3d-result__eyebrow", "MATCH ENDED"));

        // The winner IS authoritative here. The server's own
        // simulation decided it; what failed afterwards was the
        // money transaction, not the game. Showing VICTORY or
        // DEFEAT is therefore a statement the server made.
        this.verdictEl = el(
            "div",
            "p3d-result__verdict p3d-result__verdict--" +
                (this.won ? "win" : "loss"),
            this.won ? "YOU WON" : "LOSS"
        );

        this._pane().appendChild(this.verdictEl);

        this.pendingEl = el(
            "div", "p3d-result__pending", "SETTLEMENT PENDING");

        this._pane().appendChild(this.pendingEl);

        // ---- the wording is the deliverable ----
        //
        // Two statements, and both are carried by THIS payload:
        //
        //   the match is over,       it is a pool:gameOver and it
        //   the result stands        names a winnerId
        //   settlement unconfirmed   settled:false with
        //                            settlementPending:true
        //
        // There is no amount, no timeframe, and no claim that
        // anything has been paid, credited or withdrawn. A
        // reassuring sentence invented here would be the exact
        // failure this checkpoint exists to prevent.
        //
        // ---- WHAT WAS DELIBERATELY LEFT OUT ----
        // A sentence saying the stake is still held in escrow
        // was drafted and removed. server.js does log "Escrows
        // remain LOCKED" on this path, so it is true of a PAID
        // match - but this payload carries no stake, no pot and
        // no status, so the card cannot tell a paid match from a
        // zero-fee bracket match, where there is no per-match
        // escrow and the sentence would simply be false. It is
        // left unsaid rather than said on a guess.
        this.pendingNoteEl = el(
            "div",
            "p3d-result__pendingnote",
            "This match is over and the result stands. " +
            "Settlement has NOT been confirmed by the server, " +
            "and no balance change has been reported for this " +
            "match."
        );

        this._pane().appendChild(this.pendingNoteEl);

        this._pane().appendChild(this._buildButtons());

    }

    _render() {

        if (this.element) {
            this.element.className = this.element.className
                .replace(/\s*p3d-result--loss/g, "") +
                (this.won ? "" : " p3d-result--loss");
        }
        this._clearBody();
        this._buildTabs();

        const el = (t, c, x) => this._el(t, c, x);
        const p = this.payload;
        const pane = this._pane();
        const detail = this._resultDetail &&
            this._resultDetail.matchId === p.matchId
            ? this._resultDetail : null;
        const fixed2 = (units, sign) => formatUsdt(units,
            { group: true, fixed2: true, sign: Boolean(sign) });

        // Step353 batch6 (FinalWinP/L): venue pill first.
        // playAgainInfo.table is "mode · venue" from the
        // lobby; the design pill reads venue · mode. No
        // table named, no pill - never a guessed room.
        this.venueEl = null;
        const tableName = (this.playAgainInfo &&
                this.playAgainInfo.table) ||
            (typeof p.venue === "string" && p.venue.trim()
                ? p.venue.trim() : "") ||
            (typeof p.venueName === "string" &&
                p.venueName.trim() ? p.venueName.trim() : "");
        if (tableName) {
            const parts = tableName
                .split("·").map((x) => x.trim())
                .filter(Boolean);
            const pillText = parts.length === 2 &&
                    /^(1v\d+|1 on 1|knockout)/i.test(parts[0])
                ? `${parts[1]} · ${parts[0]}`
                : parts.length === 1 &&
                    !/(1v\d+|1 on 1|knockout)/i.test(parts[0])
                    ? `${parts[0]} · 1v1`
                    : tableName;
            this.venueEl = this._modePill("div",
                "p3d-result__venue" +
                (this.won ? "" : " p3d-result__venue--loss"),
                pillText);
            pane.appendChild(this.venueEl);
        }

        pane.appendChild(el("div",
            "p3d-result__eyebrow p3d-result__sr",
            "MATCH COMPLETE"));

        const progression = p.progression || null;
        const mine = progression
            ? (this.won ? progression.winner : progression.loser)
            : null;
        const theirs = progression
            ? (this.won ? progression.loser : progression.winner)
            : null;
        const maskedOpp = theirs && theirs.username
            ? maskUsername(theirs.username) : null;

        // Step421E1: confetti on a win (decorative only,
        // reduced-motion hides it); loss heading names the
        // masked opponent who won, design words.
        if (this.won && !this._reducedMotion()) {
            const confetti = el("div",
                "p3d-result__confetti");
            confetti.setAttribute?.("aria-hidden", "true");
            const colours = ["#c6ff5a", "#f7d250", "#7ac7ff",
                "#ff9d5c", "#eef1e8"];
            for (let i = 0; i < 18; i += 1) {
                const piece = el("i", null);
                piece.style.left = `${(i * 53) % 96}%`;
                piece.style.top = `${(i * 29) % 44 - 8}px`;
                piece.style.background =
                    colours[i % colours.length];
                piece.style.transform =
                    `rotate(${(i * 47) % 160 - 80}deg)`;
                confetti.appendChild(piece);
            }
            this.confettiEl = confetti;
            pane.appendChild(confetti);
        } else {
            this.confettiEl = null;
        }

        this.verdictEl = el(
            "div",
            "p3d-result__verdict p3d-result__verdict--" +
                (this.won ? "win" : "loss"),
            this.won ? "YOU WON"
                : (maskedOpp
                    ? `${maskedOpp.toUpperCase()} WON THIS ONE`
                    : "LOSS")
        );
        pane.appendChild(this.verdictEl);

        if (maskedOpp) {
            this.opponentEl = el(
                "div", "p3d-result__vs",
                this.won
                    ? `You beat ${maskedOpp}`
                    : "Good game. Here's how it went.");
            pane.appendChild(this.opponentEl);
        }

        const stakeUnits = Number.isFinite(p.winnerStake)
            ? p.winnerStake : null;

        // No money changed hands: a title and a line, not
        // four rows of 0.00.
        const end = this.challengeEnd;
        const quiet = end ? end.quiet : null;

        // ---- detail grid (below the fold): stake/prize/xp/
        // level/wins/streak cells, server figures only ----
        const grid = el("div", "p3d-result__grid");
        if (stakeUnits !== null && !quiet) {
            grid.appendChild(this._cell(
                "STAKE", formatUsdt(stakeUnits, { group: true })));
        }
        if (Number.isFinite(p.winnerPayout) && !quiet) {
            this.prizeEl = this._cell(
                "PRIZE",
                this.won
                    ? formatUsdt(p.winnerPayout, { group: true })
                    : "—",
                this.won ? "up" : null);
            grid.appendChild(this.prizeEl);
            if (this.won) {
                this._countUp(this.prizeEl.valueEl,
                    p.winnerPayout);
            }
        }
        if (this.won && this.prizeEl &&
            Number.isFinite(p.platformFee) && p.platformFee > 0) {
            this.prizeEl.appendChild(this._el(
                "div", "p3d-result__cell-note",
                `after ${formatUsdt(p.platformFee,
                    { group: true })} fee`));
        }
        if (mine) {
            if (Number.isFinite(mine.xpAwarded)) {
                grid.appendChild(this._cell(
                    "XP EARNED", `+${mine.xpAwarded}`, "up"));
            }
            if (Number.isFinite(mine.level)) {
                grid.appendChild(this._cell(
                    "LEVEL", String(mine.level)));
            }
            if (Number.isFinite(mine.wins)) {
                grid.appendChild(this._cell(
                    "WINS", String(mine.wins)));
            }
            if (Number.isFinite(mine.currentStreak)) {
                grid.appendChild(this._cell(
                    "STREAK", String(mine.currentStreak)));
            }
        }

        // ---- YOU GET breakdown card (design) ----
        // Every figure is the server's: payout, fee, stake.
        // Pot = payout + fee and Up = payout - stake are
        // exact identities of those server figures (the
        // prize IS the pot less the fee), shown only when
        // both inputs arrived. Balance-now / today render
        // only from applyResultDetail's server reads.
        const youGet = el("div",
            "p3d-result__youget p3d-result__settle");
        const head = el("div", "p3d-result__youget-head");
        head.appendChild(el("span", "p3d-result__label",
            quiet ? quiet[0] : this.won ? "YOU GET" : "YOUR ENTRY"));
        if (quiet) {
            this.amountEl = null;
        } else if (this.won && Number.isFinite(p.winnerPayout)) {
            this.amountEl = el("div", "p3d-result__amount",
                fixed2(p.winnerPayout));
            head.appendChild(this.amountEl);
            this._countUp(this.amountEl, p.winnerPayout, "",
                { fixed2: true });
        } else if (!this.won && stakeUnits !== null) {
            this.amountEl = el("div",
                "p3d-result__amount p3d-result__amount--loss",
                `-${fixed2(stakeUnits)}`);
            head.appendChild(this.amountEl);
        }
        youGet.appendChild(head);

        const kv = (label, value) => {
            const row = el("div", "kv p3d-result__kv");
            row.append(el("span", "t m", label),
                el("b", "h", value));
            youGet.appendChild(row);
        };
        if (this.won && Number.isFinite(p.winnerPayout) &&
            Number.isFinite(p.platformFee) && !quiet) {
            // Two entries, or as many as a bracket had.
            const pot = p.winnerPayout + p.platformFee;
            const seats = stakeUnits > 0
                ? Math.round(pot / stakeUnits) : 2;
            kv(stakeUnits !== null
                ? `Pot, ${{ 2: "two", 4: "four", 8: "eight" }[
                    seats] || seats} entries of ${fixed2(stakeUnits)
                    .replace(/ USDT$/, "")}`
                : "Pot",
                fixed2(pot).replace(/ USDT$/, ""));
        }
        if (this.won && Number.isFinite(p.platformFee) &&
            p.platformFee > 0) {
            kv("Fee, 10%",
                `-${fixed2(p.platformFee)
                    .replace(/ USDT$/, "")}`);
        }
        if (this.won && stakeUnits !== null && !quiet) {
            kv("Your entry",
                `-${fixed2(stakeUnits).replace(/ USDT$/, "")}`);
        }
        if (!this.won) {
            // Design loss card, each figure once: entry in
            // the head, then rating + balance rows. No fee
            // row (the fee comes from the winner's side)
            // and no repeated entry amount.
            if (mine && Number.isFinite(mine.ratingBefore) &&
                    Number.isFinite(mine.rating)) {
                kv("Rating",
                    `${mine.ratingBefore.toLocaleString("en-US")}` +
                    ` \u2192 ${mine.rating.toLocaleString("en-US")}` +
                    (Number.isFinite(mine.ratingDelta)
                        ? ` (${signed(mine.ratingDelta)})` : ""));
            } else if (mine &&
                    Number.isFinite(mine.ratingDelta)) {
                kv("Rating", signed(mine.ratingDelta));
            }
            const balRow = detail &&
                    Number.isFinite(detail.balanceUnits)
                ? detail.balanceUnits
                : (Number.isFinite(p.balanceUnits)
                    ? p.balanceUnits
                    : (Number.isFinite(p.balanceAfterUnits)
                        ? p.balanceAfterUnits : null));
            if (balRow !== null && !quiet) {
                kv("Balance", fixed2(balRow));
            }
        }

        // Balance footer: coins fly here at sequence stage 1.
        this.balanceEl = el("div",
            "p3d-result__balance" +
            (this.won ? "" : " p3d-result__balance--loss"));
        const up = el("div", "p3d-result__up");
        if (quiet) {
            up.append(el("span", null, quiet[1]));
        } else if (this.won && Number.isFinite(p.winnerPayout) &&
            stakeUnits !== null) {
            up.append(
                el("span", null, "Up on this match"),
                el("span", "p3d-result__balance-amt",
                    fixed2(p.winnerPayout - stakeUnits, true)));
        } else if (this.won &&
            Number.isFinite(p.winnerPayout)) {
            up.append(
                el("span", null, p.winnerPayout > 0
                    ? "Prize credited to your balance"
                    : "No prize on this match"),
                el("span", "p3d-result__balance-amt",
                    fixed2(p.winnerPayout, true)));
        } else if (!this.won && stakeUnits !== null) {
            up.append(el("span", null,
                (end && end.lossLine) ||
                "Your entry went to the winner, " +
                "not returned. No prize on this match."));
        }
        this.balanceEl.appendChild(up);
        const balanceUnits = detail &&
            Number.isFinite(detail.balanceUnits)
            ? detail.balanceUnits
            : (Number.isFinite(p.balanceUnits)
                ? p.balanceUnits
                : (Number.isFinite(p.balanceAfterUnits)
                    ? p.balanceAfterUnits : null));
        if (quiet) {
            // Nothing moved, so no balance to report.
        } else if (balanceUnits !== null && this.won) {
            // Loss already carries Balance in its rows.
            this.balanceEl.appendChild(el("div",
                "p3d-result__balancenow",
                `Balance now ${fixed2(balanceUnits)}`));
        } else if (this.won &&
            Number.isFinite(p.winnerPayout) &&
            stakeUnits !== null && p.winnerPayout > 0) {
            this.balanceEl.appendChild(el("div",
                "p3d-result__balancenow",
                "Prize credited to your balance"));
        }
        youGet.appendChild(this.balanceEl);
        pane.appendChild(youGet);

        // ---- rating / season XP / league-or-streak tiles ----
        this.seqBarEl = el("div", "p3d-result__seqbar");
        this.seqBarEl.setAttribute?.("aria-hidden", "true");
        for (let i = 0; i < 3; i += 1) {
            this.seqBarEl.appendChild(el("span", null));
        }
        pane.appendChild(this.seqBarEl);

        this.nextEl = el("div", "p3d-result__next");
        this.nextEl.appendChild(el("div",
            "p3d-result__label p3d-result__sr", "NEXT STEP"));
        const nextCards = el("div", "p3d-result__next-cards");
        const tile = (label, value, sub, tone) => {
            const cell = this._cell(label, value, tone);
            if (sub) {
                cell.appendChild(el("div",
                    "p3d-result__cell-sub" +
                    (tone ? "" : " p3d-result__cell-sub--muted"),
                    sub));
            }
            nextCards.appendChild(cell);
        };
        if (mine && Number.isFinite(mine.rating)) {
            tile("RATING",
                mine.rating.toLocaleString("en-US"),
                Number.isFinite(mine.ratingDelta)
                    ? signed(mine.ratingDelta) : "",
                mine.ratingDelta < 0 ? null : "up");
        } else if (mine &&
            Number.isFinite(mine.ratingDelta)) {
            tile("RATING", signed(mine.ratingDelta), "",
                mine.ratingDelta < 0 ? "down" : "up");
        }
        if (mine && Number.isFinite(mine.xpAwarded)) {
            tile("SEASON XP", `+${mine.xpAwarded}`,
                Number.isFinite(mine.level)
                    ? `Level ${mine.level}` : "", "up");
        }
        const league = p.league && typeof p.league === "object"
            ? p.league : null;
        if (league && (Number.isFinite(league.rank) ||
                Number.isFinite(league.pointsDelta))) {
            // League only when the payload carries it.
            tile("LEAGUE",
                Number.isFinite(league.rank)
                    ? `#${league.rank}` : "—",
                Number.isFinite(league.pointsDelta)
                    ? `${signed(league.pointsDelta)} pts`
                    : "this week", null);
        } else if (mine &&
            Number.isFinite(mine.currentStreak)) {
            tile("STREAK", String(mine.currentStreak),
                mine.currentStreak === 1
                    ? "win in a row" : "wins in a row", null);
        } else if (mine && Number.isFinite(mine.wins)) {
            tile("WINS", String(mine.wins), "in all", null);
        }
        if (nextCards.children.length > 0) {
            this.nextEl.appendChild(nextCards);
            pane.appendChild(this.nextEl);
        }
        this.nextEl.appendChild(el("div",
            "p3d-result__pendingnote p3d-result__sr",
            this.won
                ? "Rematch the same table, challenge a " +
                  "friend, or head back to the lobby."
                : "Rematch, challenge a friend, or take a " +
                  "break in the lobby."));

        // ---- BEST SHOT card: real replay data only ----
        // From applyResultDetail (server replay summary:
        // {shotNumber, score, potted}) or the payload.
        // No data, no card - never an invented shot.
        const best = (detail && detail.bestShot) ||
            p.bestShot || null;
        this.bestShotEl = null;
        if (best && Number.isInteger(best.shotNumber)) {
            const card = el("div", "p3d-result__bestshot");
            const potted = Array.isArray(best.potted)
                ? best.potted.filter((n) =>
                    Number.isInteger(n)) : [];
            const ball = el("span",
                "p3d-result__bestshot-ball",
                potted.length ? String(potted[0]) : "\u25b8");
            ball.setAttribute?.("aria-hidden", "true");
            const words = el("span",
                "p3d-result__bestshot-words");
            words.appendChild(el("span",
                "p3d-result__bestshot-label",
                this.won ? "BEST SHOT" : "YOUR BEST SHOT"));
            words.appendChild(el("span",
                "p3d-result__bestshot-title",
                potted.length
                    ? `Potted the ${potted.join(" and ")}`
                    : `Shot ${best.shotNumber}`));
            if (Number.isFinite(best.score)) {
                words.appendChild(el("span",
                    "p3d-result__cell-sub " +
                    "p3d-result__cell-sub--muted",
                    `Shot ${best.shotNumber} \u00b7 ` +
                    `${best.score}/100`));
            }
            card.append(ball, words);
            if (typeof this.onReplay === "function") {
                const replay = el("button",
                    "p3d-btn p3d-btn--ghost " +
                    "p3d-result__bestshot-replay",
                    "\u25b8 REPLAY");
                replay.type = "button";
                replay.addEventListener("click", () =>
                    this.onReplay(p.matchId, best));
                this.bestShotReplayButton = replay;
                card.appendChild(replay);
            }
            this.bestShotEl = card;
            pane.appendChild(card);
        }

        // ---- actions: share/challenge, rematch, back/home,
        // today footer - all above the fold (design) ----
        pane.appendChild(this._buildButtons(detail));

        if (this.won && !this._reducedMotion()) {
            this.skipButton = el("button",
                "p3d-btn p3d-btn--ghost p3d-result__skip",
                "SKIP");
            this.skipButton.type = "button";
            this.skipButton.addEventListener("click",
                () => this.skipSequence());
            pane.appendChild(this.skipButton);
        }

        // ---- Step426B: detail grid, rating, XP bar in a
        // collapsed fold (summary inside the fold P+L) ----
        const fold = el("details", "p3d-result__detail-fold");
        fold.appendChild(el("summary", null, "MATCH DETAILS"));
        fold.appendChild(grid);
        pane.appendChild(fold);

        if (mine && Number.isFinite(mine.ratingBefore) &&
            Number.isFinite(mine.rating)) {
            const wrap = el("div", "p3d-result__rating");
            wrap.appendChild(el("div",
                "p3d-result__label", "RATING"));
            this.ratingEl = el("div", null,
                `${mine.ratingBefore} → ${mine.rating}`);
            wrap.appendChild(this.ratingEl);
            const delta = Number.isFinite(mine.ratingDelta)
                ? mine.ratingDelta : null;
            if (delta !== null) {
                this.deltaEl = el("div",
                    "p3d-result__delta p3d-result__value--" +
                        (delta < 0 ? "down" : "up"),
                    `${signed(delta)} RATING`);
                wrap.appendChild(this.deltaEl);
            }
            fold.appendChild(wrap);
        }

        if (mine && mine.progression) {
            const bar = el("div", "p3d-bar");
            this.xpFillEl = el("div", "p3d-bar__fill");
            this.xpFillEl.style.width =
                `${Math.round(
                    (mine.progression.progress || 0) * 100)}%`;
            bar.appendChild(this.xpFillEl);
            fold.appendChild(bar);
            const line = el("div", "p3d-result__xpline");
            line.appendChild(el("span", null,
                `LEVEL ${mine.progression.level}`));
            line.appendChild(el("span", null,
                mine.progression.levelSpan
                    ? `${mine.progression.intoLevel} / ` +
                      `${mine.progression.levelSpan} XP`
                    : `${mine.progression.xp} XP`));
            fold.appendChild(line);
        }

        this._startSequence();

    }

    /**
     * Step353 batch6: own balance/today figures for the
     * Win footer, read by the app from the server after
     * the settled card shows (the gameOver payload carries
     * neither). Only those fields are read; a detail for
     * another match is held, never shown on this card.
     */
    applyResultDetail(detail) {
        if (!detail || !detail.matchId) return false;
        const clean = { matchId: detail.matchId };
        if (Number.isSafeInteger(detail.balanceUnits) &&
            detail.balanceUnits >= 0) {
            clean.balanceUnits = detail.balanceUnits;
        }
        const t = detail.today;
        if (t && Number.isFinite(t.matches)) {
            clean.today = {
                matches: t.matches,
                minutes: Number.isFinite(t.minutes)
                    ? t.minutes : null,
                netUnits: Number.isFinite(t.netUnits)
                    ? t.netUnits : null
            };
        }
        const bs = detail.bestShot;
        if (bs && Number.isInteger(bs.shotNumber)) {
            clean.bestShot = {
                shotNumber: bs.shotNumber,
                score: Number.isFinite(bs.score)
                    ? bs.score : null,
                potted: Array.isArray(bs.potted)
                    ? bs.potted.filter((n) =>
                        Number.isInteger(n)) : []
            };
        }
        if (!("balanceUnits" in clean) && !clean.today &&
                !clean.bestShot) {
            return false;
        }
        this._resultDetail = clean;
        if (this.payload && !this.pending &&
            this.payload.matchId === detail.matchId &&
            this._voidMatchId !== detail.matchId) {
            this._render();
            return true;
        }
        return false;
    }

    _cell(label, value, tone) {

        const el = (t, c, x) => this._el(t, c, x);

        const cell = el("div", "p3d-result__cell");

        cell.appendChild(el("div", "p3d-result__label", label));

        const valueEl = el(
            "div",
            "p3d-result__value" +
                (tone ? ` p3d-result__value--${tone}` : ""),
            String(value)
        );

        cell.appendChild(valueEl);

        // Kept for _countUp; nothing else reads it.
        cell.valueEl = valueEl;

        return cell;

    }

    /**
     * Counts a USDT figure up from 0 to `units` in about 0.7 s
     * (2026-12-07), on whole units, easing out. The last frame
     * writes formatUsdt(units) itself, so what stays on the card is
     * exactly the server's figure; every frame before it is
     * decoration. With no requestAnimationFrame (the DOM-free tests)
     * or on a device that asks for reduced motion, the figure is
     * shown at once. A newer card stops an older count.
     */
    _countUp(valueEl, units, prefix = "", fmt = {}) {

        if (!valueEl) {
            return;
        }

        const final = prefix + formatUsdt(units,
            { group: true, ...fmt });

        const raf = typeof requestAnimationFrame === "function"
            ? requestAnimationFrame
            : null;

        const reduce = this._reducedMotion();

        // Per-element token: the prize cell and the big
        // amount line count up together (Wave 27 B); a newer
        // card replaces both elements, orphaning old frames.
        const token = {};
        valueEl._countToken = token;
        this._countToken = token;

        if (!raf || reduce || !Number.isSafeInteger(units) || units <= 0) {
            valueEl.textContent = final;
            return;
        }

        const DURATION_MS = 900;
        // 0.01 USDT steps, so the last digits do not flicker.
        const STEP_UNITS = 10_000;
        let start = null;

        valueEl.className += " p3d-result__value--counting";
        valueEl.textContent =
            prefix + formatUsdt(0, { group: true, ...fmt });

        const frame = (now) => {

            if (valueEl._countToken !== token) {
                return;
            }

            if (start === null) {
                start = now;
            }

            const t = Math.min(1, (now - start) / DURATION_MS);

            if (t >= 1) {
                valueEl.textContent = final;
                return;
            }

            const eased = 1 - Math.pow(1 - t, 3);
            const shown = Math.floor(units * eased / STEP_UNITS) *
                STEP_UNITS;

            valueEl.textContent =
                prefix + formatUsdt(shown,
                { group: true, ...fmt });

            raf(frame);

        };

        raf(frame);

    }

    _reducedMotion() {

        if (typeof this._reducedMotionOption === "boolean") {
            return this._reducedMotionOption;
        }

        try {
            return typeof matchMedia === "function" &&
                matchMedia("(prefers-reduced-motion: reduce)").matches;
        } catch {
            return false;
        }

    }

    /**
     * Wave 27 B sequence driver. Stage 0 verdict + prize
     * count-up (already running), 1 coins fly to the balance
     * pill, 2 next step settles. Reduced motion, a loss, or
     * no timers: straight to the final stage - a defeat is
     * calm and honest, with no coin theatre. Skip does the
     * same on tap. The pending card never sequences.
     */
    _startSequence() {

        const settle = (stage) => {
            this.sequenceStage = stage;
            if (this.element?.setAttribute) {
                this.element.setAttribute(
                    "data-sequence-stage", String(stage));
            }
            if (this.seqBarEl) {
                [...this.seqBarEl.children].forEach((seg, i) => {
                    seg.className = i <= stage ? "on" : "";
                });
            }
            if (this.skipButton) {
                // Step444B: SKIP hides itself on tap (and
                // on the auto-settle timer); focus fell to
                // BODY (probe P+L). Hand it to REMATCH,
                // the primary next step, when SKIP held it.
                const skipHeldFocus = stage >= 2 &&
                    typeof document !== "undefined" &&
                    document.activeElement === this.skipButton;
                this.skipButton.style.display =
                    stage >= 2 ? "none" : "";
                if (skipHeldFocus) {
                    (this.playAgainButton ||
                        this.lobbyButton)?.focus?.();
                }
            }
            if (stage >= 1 && !this._sequenceCoinsStarted &&
                    this.won && this.balanceEl &&
                    Number.isFinite(this.payload?.winnerPayout) &&
                    this.payload.winnerPayout > 0) {
                this._sequenceCoinsStarted = true;
                this._startCoins(this.balanceEl);
            }
        };
        this._sequenceCoinsStarted = false;
        this._settleSequence = settle;

        if (!this.won || this._reducedMotion() || !this._setDelay) {
            // CoinFlow itself refuses reduced motion; the
            // sound hook only fires for coins really shown.
            settle(2);
            return;
        }

        settle(0);
        this._sequenceTimers.push(
            this._setDelay(() => settle(1), 1000),
            this._setDelay(() => settle(2), 2100));

    }

    /** Skip the victory sequence to its final stage. */
    skipSequence() {

        for (const id of this._sequenceTimers) {
            if (this._clearDelay) this._clearDelay(id);
        }
        this._sequenceTimers = [];
        if (typeof this._settleSequence === "function") {
            this._settleSequence(2);
        }

    }

    /**
     * Names what PLAY AGAIN will replay (2026-12-07): the table and
     * its entry, as the lobby's own PLAY AGAIN row names them.
     * Display only - the amount is the lobby's label for that
     * venue, not a figure worked out here, and pressing the button
     * still goes through the lobby's guarded path.
     *
     * @param {{table: string, fee: string}|null} info
     */
    setPlayAgain(info) {

        // Lobby shape {table, fee}; also accept the
        // {label/venue, entryText/entryUnits} shape other
        // callers use, so the venue pill + REMATCH entry
        // never vanish on a naming difference.
        const table = info && typeof info.table === "string"
            ? info.table
            : info && typeof info.label === "string"
                ? info.label
                : info && typeof info.venue === "string"
                    ? info.venue : "";
        const fee = info && typeof info.fee === "string"
            ? info.fee
            : info && typeof info.entryText === "string"
                ? info.entryText
                : info && Number.isFinite(info.entryUnits)
                    ? formatUsdt(info.entryUnits,
                        { group: true }) : "";

        this.playAgainInfo = table || fee ? { table, fee } : null;

        this._labelPlayAgain();

    }

    /** Status line under the buttons, on the card itself.
     *  Kept for app messages; CHALLENGE A FRIEND now leaves
     *  for the friend picker (Wave13-C), so nothing is thrown
     *  or refused from this card. A no-op when the card has
     *  not been built (or was just replaced). */
    setChallengeStatus(text, tone = "") {
        if (!this.challengeStatusEl) {
            return;
        }
        this.challengeStatusEl.textContent = text || "";
        this.challengeStatusEl.className =
            "p3d-result__challenge-status" +
            (tone ? ` p3d-result__challenge-status--${tone}` : "");
    }

    _labelPlayAgain() {

        if (this.playAgainButton && this.challengeEnd &&
                this.challengeEnd.next.label !== "REMATCH") {
            // A bracket or a King run goes on.
            this.playAgainButton.textContent =
                this.challengeEnd.next.label;
        } else if (this.playAgainButton) {
            // Entry amount: lobby fee, else this match's
            // own stake (the rematch queues the same
            // table at the same entry).
            const stake = !this.pending && this.payload &&
                    this.payload.settled === true &&
                    Number.isFinite(this.payload.winnerStake) &&
                    this.payload.winnerStake > 0
                ? formatUsdt(this.payload.winnerStake,
                    { group: true }) : "";
            const fee = (this.playAgainInfo &&
                this.playAgainInfo.fee) || stake;
            this.playAgainButton.textContent = fee
                ? `REMATCH \u00b7 ${fee}` : "REMATCH";
        }

        if (this.tableEl) {
            this.tableEl.textContent =
                this.playAgainInfo ? this.playAgainInfo.table : "";
            this.tableEl.style.display =
                this.playAgainInfo && this.playAgainInfo.table ? "" : "none";
        }

    }

    // ---------------------------------------------------------
    // REPORT THIS MATCH
    // ---------------------------------------------------------
    //
    // A quiet link under the buttons, only on a match the server
    // can find again (a paid match's id; never a practice game).
    // Tapping it offers four reasons - no free text, so there is
    // nothing abusive to type - and sends the chosen one. The card
    // then says the report arrived. It never says what will happen
    // to anyone, because that is not this screen's to promise.

    _canReport() {

        const client = this.reportClient;
        const matchId = this.payload && this.payload.matchId;

        return Boolean(client) &&
            typeof client.reportMatch === "function" &&
            typeof matchId === "string" &&
            (typeof client.canReport !== "function" ||
                client.canReport(matchId) === true);

    }

    _buildReport() {

        this.reportEl = null;
        this._reportBusy = false;

        if (!this._canReport()) {
            return null;
        }

        this.reportEl = this._el("div", "p3d-result__report");
        this._reportLink();

        return this.reportEl;

    }

    _reportSet(...nodes) {

        if (!this.reportEl) {
            return;
        }

        if (typeof this.reportEl.replaceChildren === "function") {
            this.reportEl.replaceChildren(...nodes);
        } else {
            this.reportEl.children = nodes;
        }

    }

    _reportLink(note) {

        const link = this._el(
            "button", "p3d-result__report-link", "Report this match");
        link.type = "button";
        link.addEventListener("click", () => this._reportChoices());

        this.reportLinkEl = link;

        if (note) {
            this._reportSet(
                this._el("div", "p3d-result__report-note", note), link);
        } else {
            this._reportSet(link);
        }

    }

    _reportChoices() {

        const reasons = Array.isArray(this.reportClient.reasons)
            ? this.reportClient.reasons
            : [];

        const title = this._el(
            "div", "p3d-result__report-title", "WHAT HAPPENED?");

        const list = this._el("div", "p3d-result__report-list");

        this.reportReasonButtons = [];

        for (const reason of reasons) {

            const b = this._el(
                "button", "p3d-result__report-reason", reason.label);
            b.type = "button";
            b.addEventListener("click", () => this._sendReport(reason.id));
            this.reportReasonButtons.push(b);
            list.appendChild(b);

        }

        const cancel = this._el(
            "button", "p3d-result__report-link", "Cancel");
        cancel.type = "button";
        cancel.addEventListener("click", () => this._reportLink());

        this._reportSet(title, list, cancel);

    }

    async _sendReport(reasonId) {

        if (this._reportBusy || !this._canReport()) {
            return false;
        }

        // The match this card is showing NOW. If another result
        // replaces the card while the request is in flight, the
        // answer belongs to a card that is gone and is dropped.
        const matchId = this.payload.matchId;

        this._reportBusy = true;
        this._reportSet(this._el(
            "div", "p3d-result__report-note", "Sending…"));

        let result = null;

        try {
            result = await this.reportClient.reportMatch(matchId, reasonId);
        } catch {
            result = null;
        }

        this._reportBusy = false;

        if (!this.payload || this.payload.matchId !== matchId) {
            return false;
        }

        if (result && result.ok) {

            this._reportSet(this._el(
                "div", "p3d-result__report-note p3d-result__report-note--ok",
                result.already
                    ? "You've already reported this match. A person will review it."
                    : "Report sent. A person will review it against the server's record of every shot."));

            return true;

        }

        this._reportLink(
            result && result.reason === "TOO_MANY"
                ? "You've sent a lot of reports. Try again later."
                : "The report didn't send. Try again.");

        return false;

    }

    // ---------------------------------------------------------
    // §6 WINNING CARD + SHARE (2026-12-15)
    // ---------------------------------------------------------
    //
    // Winner-only and settled-only: the pending card and the
    // loser's card never offer it (a card claiming a win the
    // server has not settled, or someone else's win, is exactly
    // what this must not produce). Amount shown by default with
    // a per-share hide toggle (flagged default). The PNG is
    // rendered on tap from winningCard.js; the invite link is
    // the sharer's affiliate link, fetched once per card.

    _canShareWinningCard() {
        return this.won && !this.pending && Boolean(this.payload);
    }

    _buildShare() {

        this.shareEl = null;
        this.shareStatusEl = null;
        this.hideAmountInput = null;
        this._inviteLink = null;
        this._shareBusy = false;

        if (!this._canShareWinningCard()) {
            return null;
        }

        const el = (t, c, x) => this._el(t, c, x);
        const wrap = el("div", "p3d-result__share");

        // Prototype share-card preview, from this payload's
        // own figures; the PNG below renders the same model.
        const p = this.payload || {};
        const mine = p.progression && p.progression.winner
            ? p.progression.winner : null;
        const card = el("div", "share p3d-result__sharecard");
        const top = el("div", "p3d-result__sharecard-top");
        top.append(
            el("span", "p3d-result__sharecard-brand", "8BallX"),
            el("span", "tg l", "Winner"));
        const mid = el("div", "c");
        this.shareNameEl = el("span",
            "p3d-result__sharecard-name",
            (mine && mine.username) || "Winner");
        mid.appendChild(this.shareNameEl);
        if (this.playAgainInfo && this.playAgainInfo.table) {
            mid.appendChild(el("span",
                "p3d-result__sharecard-venue",
                this.playAgainInfo.table));
        }
        this.shareAmountEl = el("span",
            "p3d-result__sharecard-amount", "");
        mid.appendChild(this.shareAmountEl);
        mid.appendChild(el("span",
            "p3d-result__sharecard-venue",
            "The card is an image. Nobody can see your " +
            "balance from it."));
        card.append(top, mid);
        wrap.appendChild(card);

        this.shareButton = el(
            "button", "p3d-btn p3d-result__share-main",
            "SHARE WINNING CARD");
        this.shareButton.type = "button";
        this.shareButton.addEventListener("click", () => this._shareCard());
        wrap.appendChild(this.shareButton);

        // Hide-amount toggle: unchecked = amount shown (default).
        const toggle = el("label", "p3d-result__share-toggle");
        this.hideAmountInput = el("input", "p3d-result__hide-amount");
        this.hideAmountInput.type = "checkbox";
        this.hideAmountInput.checked = false;
        toggle.append(
            this.hideAmountInput,
            el("span", null, "Hide amount on card"));
        wrap.appendChild(toggle);

        // Prototype switch rows, synced with the checkbox
        // above (which stays the state the card model reads)
        // and with the preview.
        this.hideName = false;
        const switchRow = (name, sub, initial, onChange) => {
            const row = el("div", "p3d-result__switchrow");
            const label = el("span", "p3d-result__swlabel");
            label.append(
                el("span", "p3d-result__swname", name),
                el("span", "p3d-result__swsub", sub));
            const sw = el("button",
                "sw" + (initial ? " on" : ""));
            sw.type = "button";
            sw.setAttribute?.("role", "switch");
            sw.setAttribute?.("aria-label", name);
            sw.setAttribute?.("aria-checked", String(initial));
            sw.addEventListener("click", () => {
                const next = !String(sw.className)
                    .split(/\s+/).includes("on");
                sw.className = "sw" + (next ? " on" : "");
                sw.setAttribute?.("aria-checked", String(next));
                onChange(next);
            });
            row.append(label, sw);
            wrap.appendChild(row);
            return sw;
        };
        this.showAmountSwitch = switchRow(
            "Show the amount",
            "Turn off to share the win without the number",
            true,
            (on) => {
                this.hideAmountInput.checked = !on;
                this._paintSharePreview();
            });
        this.showNameSwitch = switchRow(
            "Show my name", "", true,
            (on) => {
                this.hideName = !on;
                this._paintSharePreview();
            });
        this.hideAmountInput.addEventListener?.("change", () => {
            const on = !this.hideAmountInput.checked;
            this.showAmountSwitch.className =
                "sw" + (on ? " on" : "");
            this.showAmountSwitch.setAttribute?.(
                "aria-checked", String(on));
            this._paintSharePreview();
        });
        this._paintSharePreview();

        const row = el("div", "p3d-result__share-row");
        const mk = (cls, label, fn) => {
            const b = el("button", `p3d-btn p3d-btn--ghost ${cls}`, label);
            b.type = "button";
            b.addEventListener("click", fn);
            row.appendChild(b);
            return b;
        };
        this.downloadCardButton = mk(
            "p3d-result__share-download", "DOWNLOAD PNG",
            () => this._downloadCard());
        this.copyLinkButton = mk(
            "p3d-result__share-copy", "COPY INVITE LINK",
            () => this._copyInviteLink());
        this.whatsAppButton = mk(
            "p3d-result__share-whatsapp", "WHATSAPP",
            () => this._openSharer("whatsapp"));
        this.facebookButton = mk(
            "p3d-result__share-facebook", "FACEBOOK",
            () => this._openSharer("facebook"));
        this.chatCardButton = mk(
            "p3d-result__share-chat", "POST TO GLOBAL CHAT",
            () => this._postCardToChat());
        wrap.appendChild(row);

        this.shareStatusEl = el("div", "p3d-result__share-status", "");
        wrap.appendChild(this.shareStatusEl);

        this.shareEl = wrap;
        return wrap;

    }

    /** Preview follows the amount/name switches. */
    _paintSharePreview() {
        const p = this.payload || {};
        if (this.shareAmountEl) {
            const hide = Boolean(this.hideAmountInput &&
                this.hideAmountInput.checked);
            this.shareAmountEl.textContent = hide ||
                !Number.isFinite(p.winnerPayout)
                ? "Won the table"
                : `Won ${formatUsdt(p.winnerPayout,
                    { group: true })}`;
        }
        if (this.shareNameEl) {
            const mine = p.progression &&
                p.progression.winner
                ? p.progression.winner : null;
            this.shareNameEl.textContent = this.hideName
                ? "Winner"
                : ((mine && mine.username) || "Winner");
        }
    }

    _setShareStatus(text) {
        if (this.shareStatusEl) {
            this.shareStatusEl.textContent = text || "";
        }
    }

    async _winningClient() {
        if (this.winningCardClient) {
            return this.winningCardClient;
        }
        if (!this._defaultWinningClient) {
            const [{ default: AffiliateClient },
                { default: ChatClient }] = await Promise.all([
                import("../../network/AffiliateClient.js"),
                import("../../network/ChatClient.js")
            ]);
            const origin = typeof location !== "undefined"
                ? location.origin : "";
            this._defaultWinningClient = {
                async getInviteLink() {
                    const stats = await AffiliateClient.getStats();
                    return stats && stats.ok && stats.invitePath
                        ? `${origin}${stats.invitePath}` : null;
                },
                postToChat: (matchId, hideAmount) =>
                    ChatClient.postWinningCard(matchId, hideAmount),
                openUrl: (url) => {
                    if (typeof window !== "undefined") {
                        window.open(url, "_blank", "noopener");
                    }
                },
                copyText: (text) =>
                    navigator.clipboard.writeText(text)
            };
        }
        return this._defaultWinningClient;
    }

    // Step 271: the winning-card renderer, loaded on first
    // share/download tap (see the import note at the top).
    // A failed chunk load is not cached, so the next tap
    // retries; callers already turn a throw into a status line.
    _winningCard() {
        if (!this._winningCardPromise) {
            this._winningCardPromise = import("./winningCard.js")
                .catch((error) => {
                    this._winningCardPromise = null;
                    throw error;
                });
        }
        return this._winningCardPromise;
    }

    async _cardModel() {
        if (!this._inviteLink) {
            try {
                const client = await this._winningClient();
                this._inviteLink = await client.getInviteLink();
            } catch {
                this._inviteLink = null;
            }
        }
        const { buildWinningCardModel } = await this._winningCard();
        return buildWinningCardModel(this.payload, {
            hideName: this.hideName === true,
            hideAmount: Boolean(
                this.hideAmountInput && this.hideAmountInput.checked),
            inviteLink: this._inviteLink,
            venue: this.playAgainInfo ? this.playAgainInfo.table : null
        });
    }

    async _shareCard() {
        if (this._shareBusy || !this._canShareWinningCard()) {
            return false;
        }
        this._shareBusy = true;
        try {
            const model = await this._cardModel();
            const { winningCardPngBlob, shareWinningCard } =
                await this._winningCard();
            const blob = await winningCardPngBlob(model, { doc: this.doc });
            const result = await shareWinningCard(model, blob);
            if (result.ok) {
                this._setShareStatus("Winning card shared.");
            } else if (result.reason === "CANCELLED") {
                this._setShareStatus("");
            } else {
                // No Web Share here: the fallback row below is
                // the share path, say so instead of failing mute.
                this._setShareStatus(
                    "Sharing is not available here — download the " +
                    "card or use WhatsApp / Facebook below.");
            }
            return result.ok;
        } catch {
            this._setShareStatus("The card could not be made. Try again.");
            return false;
        } finally {
            this._shareBusy = false;
        }
    }

    async _downloadCard() {
        if (this._shareBusy || !this._canShareWinningCard()) {
            return false;
        }
        this._shareBusy = true;
        try {
            const model = await this._cardModel();
            const { winningCardPngBlob, downloadWinningCard } =
                await this._winningCard();
            const blob = await winningCardPngBlob(model, { doc: this.doc });
            const ok = downloadWinningCard(blob, { doc: this.doc });
            this._setShareStatus(ok
                ? "Winning card downloaded."
                : "The card could not be downloaded here.");
            return ok;
        } catch {
            this._setShareStatus("The card could not be made. Try again.");
            return false;
        } finally {
            this._shareBusy = false;
        }
    }

    async _copyInviteLink() {
        try {
            const client = await this._winningClient();
            if (!this._inviteLink) {
                this._inviteLink = await client.getInviteLink();
            }
            if (!this._inviteLink) {
                this._setShareStatus("Invite link is not available yet.");
                return false;
            }
            await client.copyText(this._inviteLink);
            this._setShareStatus("Invite link copied.");
            return true;
        } catch {
            this._setShareStatus("The link could not be copied.");
            return false;
        }
    }

    async _openSharer(which) {
        try {
            const model = await this._cardModel();
            const client = await this._winningClient();
            const { whatsAppShareUrl, facebookShareUrl } =
                await this._winningCard();
            client.openUrl(which === "whatsapp"
                ? whatsAppShareUrl(model) : facebookShareUrl(model));
            return true;
        } catch {
            this._setShareStatus("That share could not be opened.");
            return false;
        }
    }

    async _postCardToChat() {
        if (this._shareBusy || !this._canShareWinningCard()) {
            return false;
        }
        this._shareBusy = true;
        const matchId = this.payload.matchId;
        try {
            const client = await this._winningClient();
            const result = await client.postToChat(matchId, Boolean(
                this.hideAmountInput && this.hideAmountInput.checked));
            if (!this.payload || this.payload.matchId !== matchId) {
                return false;
            }
            if (result && result.ok) {
                this._setShareStatus("Posted to Global Chat.");
                return true;
            }
            this._setShareStatus(
                result && result.reason === "ALREADY_POSTED"
                    ? "This win is already in Global Chat."
                    : "The card could not be posted to Global Chat.");
            return false;
        } catch {
            this._setShareStatus(
                "The card could not be posted to Global Chat.");
            return false;
        } finally {
            this._shareBusy = false;
        }
    }

    _buildButtons(detail = null) {

        const el = (t, c, x) => this._el(t, c, x);
        const wrap = el("div", "p3d-result__actions");

        // The table REMATCH replays (named in the venue
        // pill; kept here for the label updater).
        this.tableEl = el("div", "p3d-result__table", "");

        // Design best-shot slot: no best-shot data exists,
        // so the real SHARE + CHALLENGE doors sit there.
        const shareRow = el("div", "p3d-result__share-row2");
        if (this._canShareWinningCard()) {
            this.shareTabButton = el(
                "button", "p3d-btn p3d-btn--ghost " +
                "p3d-result__share-tab", "SHARE");
            this.shareTabButton.type = "button";
            this.shareTabButton.addEventListener("click", () =>
                this._selectTab(1));
            shareRow.appendChild(this.shareTabButton);
        }
        this.challengeButton = el(
            "button",
            "p3d-btn p3d-btn--ghost p3d-result__challenge",
            "CHALLENGE A FRIEND");
        this.challengeButton.type = "button";
        this.challengeButton.addEventListener("click", () => {
            if (typeof this.onChallengeFriend === "function") {
                this.onChallengeFriend(this.payload);
            }
        });
        shareRow.appendChild(this.challengeButton);
        wrap.appendChild(shareRow);

        const row = el("div", "p3d-result__buttons");
        this.playAgainButton = el(
            "button", "p3d-btn p3d-result__again", "REMATCH");
        this.playAgainButton.type = "button";
        this.playAgainButton.addEventListener("click", () => {
            // Hands back to the lobby, whose own PLAY AGAIN
            // path queues the same table again - with its
            // balance check, Deposit hand-off and one-join
            // guard. No join is emitted from here.
            if (typeof this.onPlayAgain === "function") {
                this.onPlayAgain(this.payload);
            }
        });
        row.appendChild(this.playAgainButton);
        wrap.appendChild(row);

        // Honest rematch line: this queues the same table,
        // it does not promise the same opponent said yes.
        const goesOn = this.challengeEnd &&
            this.challengeEnd.next.label !== "REMATCH";
        wrap.appendChild(el("p", "p3d-result__consent" +
            (goesOn ? " p3d-result__consent--next" : ""),
            this.challengeEnd ? this.challengeEnd.next.line
                : "Rematch queues the same table again."));

        const backHome = el("div", "p3d-result__backhome");
        this.lobbyButton = el(
            "button", "p3d-btn p3d-btn--ghost p3d-result__lobby",
            this.won ? "BACK TO TABLES" : "HOME");
        this.lobbyButton.type = "button";
        this.lobbyButton.addEventListener("click", () => {
            if (typeof this.onReturnToLobby === "function") {
                this.onReturnToLobby();
            }
        });
        backHome.appendChild(this.lobbyButton);
        if (this.won) {
            this.homeButton = el(
                "button",
                "p3d-btn p3d-btn--ghost p3d-result__home",
                "HOME");
            this.homeButton.type = "button";
            this.homeButton.addEventListener("click", () => {
                if (typeof this.onReturnToLobby === "function") {
                    this.onReturnToLobby();
                }
            });
            backHome.appendChild(this.homeButton);
        }
        wrap.appendChild(backHome);

        // Today footer (design): server figures only, from
        // applyResultDetail or the payload; LIMITS only
        // when wired - never a dead button.
        const today = (detail && detail.today) ||
            (this.payload && this.payload.today) || null;
        if (today && Number.isFinite(today.matches)) {
            const foot = el("div", "p3d-result__today");
            const clock = el("span", null, "◷");
            clock.setAttribute?.("aria-hidden", "true");
            const net = Number.isFinite(today.netUnits)
                ? ` · net ${formatUsdt(today.netUnits,
                    { group: true, fixed2: true,
                        sign: today.netUnits > 0 })}`
                : "";
            foot.append(clock, el("span", null,
                `Today: ${today.matches} ` +
                `${today.matches === 1 ? "match" : "matches"}` +
                (Number.isFinite(today.minutes)
                    ? ` · ${today.minutes} min` : "") + net));
            if (typeof this.onLimits === "function") {
                const limits = el("button",
                    "p3d-result__limits",
                    this.won ? "LIMITS" : "SET A LIMIT");
                limits.type = "button";
                limits.addEventListener("click",
                    () => this.onLimits());
                this.limitsButton = limits;
                foot.appendChild(limits);
            }
            wrap.appendChild(foot);
        }

        this.challengeStatusEl =
            el("div", "p3d-result__challenge-status", "");
        wrap.append(this.tableEl, this.challengeStatusEl);

        const share = this._buildShare();
        if (share) {
            if (this.sharePaneEl) {
                this.sharePaneEl.appendChild(share);
            } else {
                wrap.append(share);
            }
        }

        const report = this._buildReport();
        if (report) {
            wrap.append(report);
        }

        this._labelPlayAgain();

        return wrap;

    }

}

