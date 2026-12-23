import { formatUsdt } from "../../shared/money.js";
import { maskUsername } from "../../../shared/identity/maskUsername.js";
import { playCoinFlow } from "./CoinFlow.js";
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
    font-size: clamp(9px, 0.85vw, 11px);
    letter-spacing: 0.16em;
    opacity: 0.6;
}
.p3d-result__verdict {
    margin-top: 6px;
    font: 800 clamp(26px, 4vw, 44px)/1 system-ui, sans-serif;
    letter-spacing: 0.08em;
}
.p3d-result__verdict--win { color: #8fe3a8; }
.p3d-result__verdict--loss { color: #ff8a72; }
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
    font-size: clamp(8px, 0.78vw, 10px);
    letter-spacing: 0.1em;
    opacity: 0.6;
}
.p3d-result__value {
    margin-top: 3px;
    font: 800 clamp(15px, 1.7vw, 21px)/1.1 system-ui, sans-serif;
    color: #f0d79a;
}
.p3d-result__value--up { color: #8fe3a8; }
.p3d-result__value--down { color: #ff8a72; }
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
    font-size: clamp(9px, 0.82vw, 11px);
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
    font-size: clamp(10px, 0.9vw, 12px);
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
.p3d-result__challenge-status--bad { color: #FF8A7A; opacity: 1; }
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
.px.p3d-result { color: #EDEFE8; font-family: "Barlow", system-ui, sans-serif; }
.px.p3d-result .p3d-over__card {
    width: min(860px, 96vw); text-align: left; border: 0;
    border-radius: 0;
    clip-path: polygon(16px 0, 100% 0, 100% calc(100% - 16px),
        calc(100% - 16px) 100%, 0 100%, 0 16px);
    background: radial-gradient(70% 90% at 50% -30%,
        rgba(198,255,90,0.15), rgba(5,6,5,0) 62%), #050605;
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42),
        0 18px 50px rgba(0,0,0,0.6);
}
.px.p3d-result .tb { border-bottom: 1px solid rgba(237,239,232,0.16);
    margin-bottom: 16px; }
.px.p3d-result .tb button[disabled] { color: #6f786a; cursor: not-allowed; }
.px.p3d-result .p3d-result__eyebrow {
    font: 700 12px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.08em; text-transform: uppercase; color: #A3AC9C;
    opacity: 1; text-align: center;
}
.px.p3d-result .p3d-result__verdict {
    text-align: center;
    font: 900 clamp(48px, 7vw, 84px)/0.9 "Barlow Condensed", sans-serif;
    letter-spacing: 0.02em; text-transform: uppercase;
}
.px.p3d-result .p3d-result__verdict--win {
    color: #EDEFE8;
    text-shadow: 0 1px 0 #9BE22D, 0 2px 0 #78B81C, 0 3px 0 #4F7D12,
        0 18px 30px rgba(0,0,0,0.7);
}
.px.p3d-result .p3d-result__verdict--loss {
    color: #A3AC9C; text-shadow: none;
}
.px.p3d-result .p3d-result__vs { text-align: center; color: #A3AC9C; }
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
    color: #A3AC9C; opacity: 1;
}
.px.p3d-result .p3d-result__value {
    font: 800 26px/1.1 "Barlow Condensed", sans-serif; color: #EDEFE8;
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
    background: rgba(237,239,232,0.05); color: #EDEFE8;
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
}
.px.p3d-result .p3d-result__share-row .p3d-btn {
    min-height: 44px; font-size: 16px; padding: 0 16px;
}
.px.p3d-result .p3d-result__pending { color: #F7D250; text-align: center; }
.px.p3d-result .p3d-result__pendingnote { color: #A3AC9C; }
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
            rgba(198,255,90,0.35), rgba(5,6,5,0) 60%), #0B0E0A;
    box-shadow: inset 0 0 0 1px #C6FF5A;
}
.p3d-result__sharecard-top {
    display: flex; justify-content: space-between; align-items: center;
}
.p3d-result__sharecard-brand {
    font: 800 28px/1 "Barlow Condensed", sans-serif; color: #EDEFE8;
}
.p3d-result__sharecard-name {
    font: 800 30px/1.1 "Barlow Condensed", sans-serif; color: #EDEFE8;
}
.p3d-result__sharecard-venue { color: #A3AC9C; font-size: 13px; }
.p3d-result__sharecard-amount {
    font: 900 clamp(36px, 6vw, 64px)/0.9 "Barlow Condensed", sans-serif;
    text-transform: uppercase; color: #EDEFE8;
    text-shadow: 0 1px 0 #9BE22D, 0 2px 0 #78B81C, 0 3px 0 #4F7D12;
}
.p3d-result__switchrow {
    display: flex; justify-content: space-between; align-items: center;
    gap: 14px; padding: 12px 0;
    border-bottom: 1px solid rgba(237,239,232,0.16);
}
.p3d-result__switchrow:last-of-type { border-bottom: 0; }
.p3d-result__swlabel { display: flex; flex-direction: column; gap: 2px; }
.p3d-result__swname { font-weight: 700; color: #EDEFE8; }
.p3d-result__swsub { font-size: 12px; color: #A3AC9C; }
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

            if (this._coinToken !== token || this.prizeEl !== target) {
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

        // What PLAY AGAIN replays, asked fresh for every card.
        if (typeof this.playAgainInfoSource === "function") {
            try {
                this.setPlayAgain(this.playAgainInfoSource());
            } catch {
                this.setPlayAgain(null);
            }
        }

        const myId = this.authClient ? this.authClient.userId : null;

        this.won = Boolean(myId) && payload.winnerId === myId;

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
        const el = (t, c, x) => this._el(t, c, x);
        this.bodyEl.appendChild(
            el("div", "p3d-result__eyebrow", "NO RESULT"));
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
        const kv = (label, value) => {
            const row = el("div", "kv");
            row.append(el("span", "t m", label),
                el("span", "h", value));
            settle.appendChild(row);
            rows += 1;
        };
        if (Number.isFinite(payload.entryReturnedUnits)) {
            kv("Your entry", "Returned, " +
                formatUsdt(payload.entryReturnedUnits,
                    { group: true }));
        }
        if (Number.isFinite(payload.platformFee)) {
            kv("Fee", payload.platformFee > 0
                ? formatUsdt(payload.platformFee,
                    { group: true }) : "None");
        }
        kv("Rating", "No change");
        if (Number.isFinite(payload.balanceUnits)) {
            kv("Balance", formatUsdt(payload.balanceUnits,
                { group: true }));
        }
        if (rows) this.bodyEl.appendChild(settle);
        this.bodyEl.appendChild(el("div",
            "p3d-result__pendingnote",
            "Nobody won, so nobody was paid. It shows as " +
            "Void in Match history."));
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
        toggleOn(this.resultPaneEl, index === 0);
        toggleOn(this.sharePaneEl, index === 1);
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

        this._clearBody();
        this._buildTabs();

        const el = (t, c, x) => this._el(t, c, x);
        const p = this.payload;

        this._pane().appendChild(
            el("div", "p3d-result__eyebrow", "MATCH COMPLETE"));

        this.verdictEl = el(
            "div",
            "p3d-result__verdict p3d-result__verdict--" +
                (this.won ? "win" : "loss"),
            this.won ? "YOU WON" : "LOSS"
        );

        this._pane().appendChild(this.verdictEl);

        // ---- my side of the progression, picked by id ----
        //
        // One event serves the whole room and carries both
        // players. Nothing is recomputed - the correct half is
        // selected by matching the authenticated user id.
        const progression = p.progression || null;

        const mine = progression
            ? (this.won ? progression.winner : progression.loser)
            : null;

        const theirs = progression
            ? (this.won ? progression.loser : progression.winner)
            : null;

        if (theirs && theirs.username) {

            // Decision 12: the result card is still the match's
            // own surface, so the opponent stays masked here -
            // the full name belongs to profile/history, not to
            // the table the player just left.
            this.opponentEl = el(
                "div", "p3d-result__vs",
                this.won
                    ? `You beat ${maskUsername(theirs.username)}`
                    : `${maskUsername(theirs.username)} won this one. ` +
                      "Good game. Here's how it went.");

            this._pane().appendChild(this.opponentEl);

        }

        // ---- stake and prize ----
        const grid = el("div", "p3d-result__grid");

        const stakeUnits = Number.isFinite(p.winnerStake)
            ? p.winnerStake
            : null;

        if (stakeUnits !== null) {
            grid.appendChild(this._cell(
                "STAKE", formatUsdt(stakeUnits, { group: true })));
        }

        // The prize is what the server reports the winner was
        // credited: the pot less the platform fee (2026-12-07). The
        // card used to print the pot itself, so a 1 USDT table's
        // winner read "PRIZE 2 USDT" and was credited 1.8 - the
        // lobby's own "WINNER GETS" says 1.8. Without that figure
        // there is no prize cell at all; the pot is never shown in
        // its place.
        //
        // Shown to the loser as a dash rather than a zero that
        // could read as "you were paid nothing" when the real
        // statement is "this was not yours".
        if (Number.isFinite(p.winnerPayout)) {

            this.prizeEl = this._cell(
                "PRIZE",
                // Grouped like every other amount on screen (the
                // HUD, the lobby): 1,843.2 USDT, not 1843.2 USDT.
                this.won ? formatUsdt(p.winnerPayout, { group: true }) : "—",
                this.won ? "up" : null
            );

            grid.appendChild(this.prizeEl);

            // The winner's prize counts up to the credited figure
            // (2026-12-07) - see _countUp. This card only renders a
            // settled payload, so the number it lands on is one the
            // server already paid.
            if (this.won) {
                this._countUp(this.prizeEl.valueEl, p.winnerPayout);
            }

            // Coins fly to the balance pill at sequence
            // stage 1 (Wave 27 B; CoinFlow, looks only).
            // Only the settled card, the winner, a payout
            // above zero - never a loss, never pending.

        }

        // The platform fee the SERVER took from this pot, as it
        // reported it (2026-12-08), under the winner's prize: the
        // prize is already the pot less this, and the line says
        // where the difference went. No figure from the server, no
        // line - it is never worked out here. The loser's card has
        // a dash for a prize, so it has no fee line either.
        if (this.won && this.prizeEl &&
            Number.isFinite(p.platformFee) && p.platformFee > 0) {
            this.prizeEl.appendChild(this._el(
                "div", "p3d-result__cell-note",
                `after ${formatUsdt(p.platformFee, { group: true })} fee`));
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

        // Prototype amount line: the server's credited prize
        // for the winner, the server's stake (signed) for the
        // loser. Sign display only - no figure is worked out.
        if (this.won && Number.isFinite(p.winnerPayout)) {
            this.amountEl = el("div", "p3d-result__amount",
                `+${formatUsdt(p.winnerPayout, { group: true })}`);
            this._pane().appendChild(this.amountEl);
            // The big figure counts up with the prize cell
            // (stage 0); reduced motion lands it at once.
            this._countUp(this.amountEl, p.winnerPayout, "+");
        } else if (!this.won && stakeUnits !== null) {
            this.amountEl = el("div",
                "p3d-result__amount p3d-result__amount--loss",
                `-${formatUsdt(stakeUnits, { group: true })}`);
            this._pane().appendChild(this.amountEl);
        }

        this._pane().appendChild(grid);

        // Settlement rows (prototype Entry / Fee): every
        // figure is the server's own; a missing one omits
        // its row rather than being derived.
        const settle = el("div", "p3d-result__settle");
        let settleRows = 0;
        const kv = (label, value) => {
            const row = el("div", "kv");
            row.append(
                el("span", "t m", label),
                el("span", "h", value));
            row.children[1].style?.setProperty?.(
                "--z", "1.6em");
            settle.appendChild(row);
            settleRows += 1;
        };
        if (stakeUnits !== null) {
            kv("Your entry", formatUsdt(stakeUnits, { group: true }));
        }
        if (Number.isFinite(p.platformFee) &&
            p.platformFee > 0) {
            kv("Fee, 10%", `-${formatUsdt(p.platformFee, { group: true })}`);
        }
        if (this.won && Number.isFinite(p.winnerPayout)) {
            kv("You get",
                formatUsdt(p.winnerPayout, { group: true }));
        }
        if (settleRows > 0) {
            this._pane().appendChild(settle);
        }

        // ---- rating movement ----
        if (mine && Number.isFinite(mine.ratingBefore) &&
            Number.isFinite(mine.rating)) {

            const wrap = el("div", "p3d-result__rating");

            wrap.appendChild(el(
                "div",
                "p3d-result__label",
                "RATING"
            ));

            this.ratingEl = el(
                "div",
                null,
                `${mine.ratingBefore} → ${mine.rating}`
            );

            wrap.appendChild(this.ratingEl);

            const delta = Number.isFinite(mine.ratingDelta)
                ? mine.ratingDelta
                : null;

            if (delta !== null) {

                this.deltaEl = el(
                    "div",
                    "p3d-result__delta p3d-result__value--" +
                        (delta < 0 ? "down" : "up"),
                    `${signed(delta)} RATING`
                );

                wrap.appendChild(this.deltaEl);

            }

            this._pane().appendChild(wrap);

        }

        // ---- XP bar ----
        if (mine && mine.progression) {

            const bar = el("div", "p3d-bar");

            this.xpFillEl = el("div", "p3d-bar__fill");

            this.xpFillEl.style.width =
                `${Math.round(
                    (mine.progression.progress || 0) * 100)}%`;

            bar.appendChild(this.xpFillEl);

            this._pane().appendChild(bar);

            const line = el("div", "p3d-result__xpline");

            line.appendChild(el(
                "span", null, `LEVEL ${mine.progression.level}`));

            line.appendChild(el(
                "span",
                null,
                mine.progression.levelSpan
                    ? `${mine.progression.intoLevel} / ` +
                      `${mine.progression.levelSpan} XP`
                    : `${mine.progression.xp} XP`
            ));

            this._pane().appendChild(line);

        }

        // ---- Wave 27 B sequence: balance + next step ----
        //
        // The settled payload carries winnerPayout/platformFee
        // and progression, but NO balance-after and NO league
        // movement (server.js pool:gameOver). So the balance
        // pill states the credited amount - a server fact on
        // a settled card - and never a balance total, and
        // the next-step cards are the real progression
        // figures. A league card renders only if a future
        // payload actually carries league fields.
        this.seqBarEl = el("div", "p3d-result__seqbar");
        this.seqBarEl.setAttribute?.("aria-hidden", "true");
        for (let i = 0; i < 3; i += 1) {
            this.seqBarEl.appendChild(el("span", null));
        }
        // Sequence block sits above the stats grid so the
        // balance pill the coins fly to is on screen, not
        // below the fold of the scrolling card.
        const seqNodes = [this.seqBarEl];

        if (this.won && Number.isFinite(p.winnerPayout)) {
            this.balanceEl = el("div", "p3d-result__balance");
            const words = el("div", null);
            words.append(
                el("div", "p3d-result__label", "BALANCE"),
                el("div", null, p.winnerPayout > 0
                    ? "Prize credited to your balance"
                    : "No prize on this match"));
            this.balanceEl.append(words,
                el("span", "p3d-result__balance-amt",
                    `+${formatUsdt(p.winnerPayout,
                        { group: true })}`));
            seqNodes.push(this.balanceEl);
        } else if (!this.won && stakeUnits !== null) {
            this.balanceEl = el("div",
                "p3d-result__balance p3d-result__balance--loss");
            const words = el("div", null);
            words.append(
                el("div", "p3d-result__label", "BALANCE"),
                el("div", null,
                    "Your entry went to the winner. " +
                    "No prize on this match."));
            this.balanceEl.append(words,
                el("span", "p3d-result__balance-amt",
                    `-${formatUsdt(stakeUnits, { group: true })}`));
            seqNodes.push(this.balanceEl);
        }

        this.nextEl = el("div", "p3d-result__next");
        this.nextEl.appendChild(
            el("div", "p3d-result__label", "NEXT STEP"));
        const nextCards = el("div", "p3d-result__next-cards");
        const league = p.league && typeof p.league === "object"
            ? p.league : null;
        if (league && (Number.isFinite(league.rank) ||
                Number.isFinite(league.pointsDelta))) {
            nextCards.appendChild(this._cell("WEEKLY LEAGUE",
                (Number.isFinite(league.rank)
                    ? `#${league.rank}` : "") +
                (Number.isFinite(league.pointsDelta)
                    ? ` ${signed(league.pointsDelta)} pts` : "")));
        }
        if (mine && Number.isFinite(mine.ratingDelta)) {
            nextCards.appendChild(this._cell("RATING",
                `${signed(mine.ratingDelta)}` +
                (Number.isFinite(mine.rating)
                    ? ` → ${mine.rating}` : ""),
                mine.ratingDelta < 0 ? "down" : "up"));
        }
        if (mine && Number.isFinite(mine.xpAwarded)) {
            nextCards.appendChild(this._cell("XP",
                `+${mine.xpAwarded}` +
                (Number.isFinite(mine.level)
                    ? ` · Level ${mine.level}` : ""), "up"));
        }
        if (nextCards.children.length > 0) {
            this.nextEl.appendChild(nextCards);
        }
        this.nextEl.appendChild(el("div",
            "p3d-result__pendingnote",
            this.won
                ? "Rematch the same table, challenge a " +
                  "friend, or head back to the lobby."
                : "Rematch, challenge a friend, or take a " +
                  "break in the lobby."));
        seqNodes.push(this.nextEl);

        if (this.won && !this._reducedMotion()) {
            this.skipButton = el("button",
                "p3d-btn p3d-btn--ghost p3d-result__skip",
                "SKIP");
            this.skipButton.type = "button";
            this.skipButton.addEventListener("click",
                () => this.skipSequence());
            seqNodes.push(this.skipButton);
        }

        const pane = this._pane();
        for (const node of seqNodes) {
            if (typeof pane.insertBefore === "function" &&
                    grid.parentNode === pane) {
                pane.insertBefore(node, grid);
            } else {
                pane.appendChild(node);
            }
        }

        this._pane().appendChild(this._buildButtons());
        this._startSequence();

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
    _countUp(valueEl, units, prefix = "") {

        if (!valueEl) {
            return;
        }

        const final = prefix + formatUsdt(units, { group: true });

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
            prefix + formatUsdt(0, { group: true });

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
                prefix + formatUsdt(shown, { group: true });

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
                this.skipButton.style.display =
                    stage >= 2 ? "none" : "";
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

        const table = info && typeof info.table === "string" ? info.table : "";
        const fee = info && typeof info.fee === "string" ? info.fee : "";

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

        if (this.playAgainButton) {
            this.playAgainButton.textContent =
                this.playAgainInfo && this.playAgainInfo.fee
                    ? `REMATCH \u00b7 ${this.playAgainInfo.fee}`
                    : "REMATCH";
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

    _buildButtons() {

        const el = (t, c, x) => this._el(t, c, x);

        const wrap = el("div", "p3d-result__actions");

        // The table PLAY AGAIN replays, when the lobby named one.
        this.tableEl = el("div", "p3d-result__table", "");

        const row = el("div", "p3d-result__buttons");

        // The main action, so it is the one that stands out.
        this.playAgainButton = el(
            "button", "p3d-btn p3d-result__again", "REMATCH");
        this.playAgainButton.type = "button";

        this.playAgainButton.addEventListener("click", () => {

            // Hands back to the lobby, whose own PLAY AGAIN path
            // queues the same table again - with its balance check,
            // its Deposit hand-off and its one-join guard. No join is
            // emitted from here.
            if (typeof this.onPlayAgain === "function") {
                this.onPlayAgain(this.payload);
            }

        });

        this.lobbyButton = el(
            "button", "p3d-btn p3d-btn--ghost p3d-result__lobby",
            this.won ? "BACK TO TABLES" : "HOME");
        this.lobbyButton.type = "button";

        this.lobbyButton.addEventListener("click", () => {
            if (typeof this.onReturnToLobby === "function") {
                this.onReturnToLobby();
            }
        });

        // CHALLENGE A FRIEND (Wave13-C): hands the match back
        // to the app, which opens the friend picker. Picking a
        // friend composes a private invitee-only challenge for
        // them (mig 067); this tap itself posts nothing - an
        // open board post anyone could take would make the
        // label a lie.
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

        row.append(
            this.playAgainButton, this.challengeButton, this.lobbyButton);

        if (this._canShareWinningCard()) {
            this.shareTabButton = el(
                "button", "p3d-btn p3d-result__share-tab",
                "SHARE");
            this.shareTabButton.type = "button";
            this.shareTabButton.addEventListener("click", () =>
                this._selectTab(1));
            row.appendChild(this.shareTabButton);
        }

        // The line setChallengeStatus() writes: what the
        // challenge tap just did, or why it could not be done.
        this.challengeStatusEl =
            el("div", "p3d-result__challenge-status", "");

        wrap.append(this.tableEl, row, this.challengeStatusEl);

        const share = this._buildShare();

        if (share) {
            // Share controls live on the Share tab (B5).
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
