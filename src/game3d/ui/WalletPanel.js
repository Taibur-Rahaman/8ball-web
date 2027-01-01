import { toBalanceModel, toHistoryModel } from "../../wallet/WalletModel.js";
import DepositView from "./DepositView.js";
import WithdrawView from "./WithdrawView.js";
import LimitsView from "./LimitsView.js";
import {
    setVar, protoPage, protoIcon, svgIcon, demoTag,
    protoSec, protoRow, protoEmpty, clearNode, fmtNum
} from "./protoPage.js";
import { swapIn } from "./motion.js";
import {
    normalizeMoneyRails, sandboxDepositOpen, moneyLive
} from "./moneyCopy.js";

// ============================================================
// WALLET PANEL - HONEST ABOUT WHAT DOES NOT WORK YET
// ============================================================
//
// CP215. The player-facing wallet surface.
//
// ---- WHAT THIS SCREEN MUST NEVER DO ----
//
// Deposit and withdrawal are NOT operational while the server
// says the rails are off. Wave 27 Group C: the SOON buttons now
// open the merged prototype's DESIGN-ONLY screens (DepositView /
// WithdrawView designOnly) - locked under a DEPOSIT SOON /
// WITHDRAW SOON banner, every payment control disabled, no real
// address, no QR code, no client call. This file still contains:
//
//   no deposit address        no QR code
//   no checkout URL           no fee calculation
//   no address input          no payment submit handler
//
// A wallet screen that shows a real address before a rail exists
// invites someone to send real money into a void. The locked
// design IS the feature until the server opens a rail; only the
// server's word (setMoneyRails) arms the real flow.
//
// ---- THE BALANCE IS THE SERVER'S ----
//
// This class holds no balance of its own. It renders what it was
// handed and nothing else: there is no setter, no arithmetic on
// `available` or `locked`, and no path by which a caller can put a
// number on this screen that the server did not send. `total` is
// available + locked, computed in WalletModel and marked
// display-only there.
//
// ---- MOBILE FIRST ----
//
// Every interactive target is var(--p3d-touch-min) (44px). The
// panel uses dvh with a vh fallback, respects safe-area insets,
// caps its own height and scrolls its body rather than the page.

/** What the panel can be showing. */
export const WALLET_STATE = Object.freeze({
    LOADING: "LOADING",
    READY: "READY",
    UNAVAILABLE: "UNAVAILABLE"
});

/**
 * Surfaces that exist structurally but cannot work yet.
 *
 * Each names WHY, because "SOON" with no reason is how a
 * disabled control quietly becomes permanent.
 */
export const PENDING_SURFACE = Object.freeze({
    DEPOSIT: {
        id: "deposit",
        label: "DEPOSIT",
        badge: "SOON",
        reason: "Deposits are not open yet."
    },
    WITHDRAW: {
        id: "withdraw",
        label: "WITHDRAW",
        badge: "SOON",
        reason: "Withdrawals are not open yet."
    }
    // Which of these is pending is the SERVER's word, not this
    // file's: main3d feeds setMoneyRails() from
    // GET /api/lobby/money-rails, derived from the enforced
    // allowlists. Until the server says a rail is open - and
    // while it says off - the action is this pending surface:
    // SOON-styled, opening only the locked design screen
    // (Wave 27; supersedes the 2026-12-14 listener-free pin,
    // whose point - never bright, never a live flow while off -
    // the designOnly views now pin directly).
});

export const STYLE_ID = "p3d-wallet";

/* Step328 BatchE: design balance format "12.40 USDT" - at
   least two decimals, extra precision kept, integer maths
   only (display only; the units are the server's). */
export function twoDecimalUsdt(units) {
    if (!Number.isSafeInteger(units)) return "\u2014";
    const abs = Math.abs(units);
    const whole = Math.floor(abs / 1_000_000);
    let fraction = String(abs % 1_000_000)
        .padStart(6, "0").replace(/0+$/, "");
    if (fraction.length < 2) fraction = fraction.padEnd(2, "0");
    return `${units < 0 ? "-" : ""}${whole}.${fraction} USDT`;
}

const CSS = `
/* Step 291 (2026-12-22): dead head/brand/sub/body/title/split/cell-family/badge/row-label/row-when removed (row--credit/debit kept: dynamic); provably selector-only in production, no dynamic construction. */
/* ---- THE OVERLAY SHELL ---- */

/* The head stays put; only the money scrolls. */

.p3d-wallet {
    display: flex;
    flex-direction: column;
    gap: 14px;

    /* The panel owns its own bound and scrolls INSIDE it. A
     * wallet that grows the page pushes the lobby's own
     * scroll position around underneath it. dvh first, vh
     * second: older mobile Safari ignores dvh, and a 100vh
     * panel there sits partly under the browser chrome. */
    max-height: 80vh;
    max-height: 80dvh;
    overflow: hidden;

    box-sizing: border-box;
    padding: 16px;
    padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px));
    color: var(--p3d-text, #e8e6e3);
}

.p3d-wallet__total {
    font-size: 30px;
    font-weight: 600;
    line-height: 1.1;
    /* Long amounts wrap rather than widening the panel; a
     * horizontal scrollbar on a balance looks like a fault. */
    overflow-wrap: anywhere;
}

.p3d-wallet__actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
}

/* An unconfirmed email: one amber line with the way to fix it. */
.p3d-wallet__email {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 12px 14px;
    border-radius: 12px;
    border: 1px solid rgba(255, 177, 61, 0.35);
    background: rgba(255, 177, 61, 0.06);
}
.p3d-wallet__email-text {
    font-size: 13px;
    line-height: 1.4;
    color: #FFD69A;
}
.p3d-wallet__email-go {
    width: 100%;
    min-height: var(--p3d-touch-min, 44px);
    padding: 0 12px;
    border-radius: 10px;
    border: 1px solid rgba(198, 255, 90, 0.55);
    background: transparent;
    color: #C6FF5A;
    font: inherit;
    font-weight: 800;
    letter-spacing: 0.06em;
    cursor: pointer;
}

/* The player's own deposit limit and the time check: one quiet,
 * full-width entry under the money actions. */
.p3d-wallet__limits {
    width: 100%;
    min-height: var(--p3d-touch-min, 44px);
    border-radius: 10px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: transparent;
    color: inherit;
    font: inherit;
    font-weight: 700;
    letter-spacing: 0.08em;
    cursor: pointer;
}

.p3d-wallet__action {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;

    /* 44px floor, from the shared token. */
    min-height: var(--p3d-touch-min, 44px);
    padding: 8px 10px;

    border-radius: 10px;
    border: 1px solid rgba(255, 255, 255, 0.10);
    background: rgba(255, 255, 255, 0.05);
    color: inherit;
    font: inherit;
}

/* Unavailable is styled as unavailable - not as a button that
 * happens not to respond. */
.p3d-wallet__action[aria-disabled="true"],
.p3d-wallet__action:disabled {
    opacity: 0.45;
    cursor: not-allowed;
}

.p3d-wallet__reason {
    font-size: 11px;
    line-height: 1.35;
    opacity: 0.55;
}

.p3d-wallet__history {
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.p3d-wallet__row {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 8px;
    align-items: baseline;
    padding: 8px 10px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.03);
    min-width: 0;
}

.p3d-wallet__row-amount {
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
}
.p3d-wallet__row--credit .p3d-wallet__row-amount { color: #7fd48a; }
.p3d-wallet__row--debit  .p3d-wallet__row-amount { opacity: 0.85; }

.p3d-wallet__empty {
    font-size: 12px;
    opacity: 0.5;
    padding: 10px;
}

@media (max-width: 480px) {
    .p3d-wallet__actions { grid-template-columns: 1fr; }
    .p3d-wallet__total { font-size: 26px; }
}

/* Step345 item9: unavailable balance/activity is an error. */
.px .p3d-wallet__error, .p3d-wallet__error {
    color: #ff8a85;
    opacity: 1;
}

/* Wave 26 round 2 Group A: "BUY COINS SOON" clipped in
   its grid cell (nowrap .b type at 1.6em, measured
   scrollWidth 197 > clientWidth 179 at 1280x720).
   Smaller type, tighter padding, wrap as the fallback
   so the full label always fits. */
.px .b.p3d-wallet__buy-coins {
    font-size: 1.25em;
    min-width: 0;
    white-space: normal;
    line-height: 1.05;
    padding: 0 .6em;
}
.p3d-wallet__buy-coins-label {
    min-width: 0;
    overflow-wrap: break-word;
    text-align: center;
}

/* Step328 BatchE: desktop/landscape like the FinalWalletL
   artboard - capped width, balance left / activity right,
   no stretched rows; portrait compact so SET A LIMIT sits
   above the fold. Coins card stays hidden (deliberate). */
/* Step 353 batch 1: wallet cap raised to shell width. */
.px .p3d-wallet { width:100%; max-width:none; margin:0 auto;
  gap:10px; padding:4px 2px 12px; }
.px .p3d-wallet__top { grid-template-columns:1fr; }
.px .p3d-wallet__balance-card { border-radius:18px;
  background:linear-gradient(180deg,#1a1608,#0d120d 72%); }
.px .p3d-wallet__balance-card .kv { padding:.42em 0; }
.px .p3d-wallet__actions { grid-template-columns:1fr 1fr !important;
  gap:8px; }
.px .p3d-wallet__actions .b { min-height:48px; border-radius:14px;
  white-space:normal; text-align:center; }
.px .p3d-wallet__filter .sg { width:100%; }
.px .p3d-wallet__filter .sg button { min-height:40px;
  border-radius:10px; }
.px .p3d-wallet__history { gap:6px; }
.px .p3d-wallet__history .li { min-height:52px; padding:.45em .8em;
  border-radius:14px; background:linear-gradient(180deg,#161f16,#0d120d); }
.px .p3d-wallet__limitrow { border-radius:16px; padding:.7em 1em;
  background:linear-gradient(180deg,#161f16,#0d120d); }
.px .p3d-wallet__limits { width:auto; min-height:44px;
  border-radius:12px; padding:0 18px; flex:none; }
/* Step340 batch5A (claude-139 FinalWalletP/L): Available /
   Held in matches on ONE row under the balance (design
   y245 P), DEPOSIT SOON / WITHDRAW SOON equal 48px
   uppercase actions, activity rows ~51px, limits row
   title at design 14.5px. Task page: no tab bar in
   design (chrome.json) - PAGE_OF_VIEW escalation to
   parent; nothing here can hide the shared bar. */
.px .p3d-wallet__balance-card { display:grid;
  grid-template-columns:minmax(0,1fr) minmax(0,1fr);
  column-gap:14px; row-gap:10px; align-items:start; }
.px .p3d-wallet__balance-card > .r.sb,
.px .p3d-wallet__balance-card > .p3d-wallet__actions,
.px .p3d-wallet__balance-card > .p3d-wallet__reason,
.px .p3d-wallet__balance-card > .p3d-wallet__empty {
  grid-column:1 / -1; }
.px .p3d-wallet__balance-card .kv { min-width:0;
  display:flex; align-items:baseline; gap:8px;
  justify-content:flex-start; }
.px .p3d-wallet__balance-card .kv .t { font-size:13px;
  white-space:nowrap; }
.px .p3d-wallet__balance-card .kv .h { font-size:13px; }
.px .p3d-wallet__actions { display:flex; gap:10px; }
.px .p3d-wallet__actions .b { min-height:48px; flex:1 1 0;
  min-width:0; padding:0 8px;
  text-transform:uppercase; letter-spacing:.02em; }
.px .p3d-wallet__action-label { font-size:clamp(13px,4.2vw,17px);
  font-weight:800; white-space:nowrap; }
/* Lane4: THREE actions (demo top-up + deposit/withdraw SOON)
   at 390px each ~102px; 16px nowrap labels overflowed into
   each other (sw114-149 > cw100). Shrink label, not target. */
@media (max-width:700px){
  .px .p3d-wallet__actions{gap:6px}
  .px .p3d-wallet__actions .b{padding:0 2px;gap:4px;overflow:hidden}
  .px .p3d-wallet__action-label{font-size:11.5px!important;letter-spacing:0;white-space:normal;line-height:1.05;text-align:center}
  .px .p3d-wallet__actions .b svg{width:14px;height:14px;flex:none}
}
.px .p3d-wallet__history .li { min-height:51px; }
.px .p3d-wallet__filter .sg button { min-height:36px; }
.px .p3d-wallet__limitrow .lb { font-size:14.5px;
  font-weight:700; letter-spacing:0; text-transform:none; }
.px .p3d-wallet { animation:p3d-wallet-in .28s ease-out; }
@keyframes p3d-wallet-in { from { opacity:0;
  transform:translateY(8px); } }
.px .p3d-wallet__actions .b:active,
.px .p3d-wallet__limits:active { transform:scale(.97); }
.px .p3d-wallet__actions .b, .px .p3d-wallet__limits {
  transition:transform .14s ease-out; }
/* Sub-view open: page title already says Deposit /
   Withdraw / Limits (design back-row), so the sub-view's
   own duplicate heading is hidden, not removed. */
.p3d-wallet--sub .p3d-deposit > .p3d-deposit__title,
.p3d-wallet--sub .p3d-withdraw > .p3d-withdraw__title:first-child,
.p3d-wallet--sub .p3d-limits > .p3d-limits__title {
  display:none; }
@media (prefers-reduced-motion: reduce) {
  .px .p3d-wallet { animation:none; }
  .px .p3d-wallet__actions .b,
  .px .p3d-wallet__limits { transition:none; } }
@media (min-width:700px) {
  .px .p3d-wallet { display:grid; align-items:start;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    grid-template-areas:"top sec" "top filter" "top history"
      "limit history" "email history";
    grid-template-rows:auto auto auto auto auto;
    column-gap:18px; row-gap:10px; }
  .px .p3d-wallet__top { grid-area:top; }
  .px .p3d-wallet__activity-sec { grid-area:sec; }
  .px .p3d-wallet__filter { grid-area:filter; }
  .px .p3d-wallet__history { grid-area:history;
    max-height:calc(100dvh - 210px); overflow-y:auto; }
  .px .p3d-wallet__limitrow { grid-area:limit; }
  .px .p3d-wallet__email { grid-area:email; }
}

/* Step353 batch5 (FinalWalletP/L): ACTIVITY 11px,
   grouped activity card (51px rows, dividers, no icon
   discs), balance figure 56px, limits chevron row. */
.px .p3d-wallet__activity-sec .h { font-size:11px;
  letter-spacing:.12em; }
.px .p3d-wallet__history { gap:0; padding:4px 14px;
  border-radius:16px; background:linear-gradient(180deg,
  #161f16,#0d120d); border:1px solid
  rgba(237,239,232,.08); }
.px .p3d-wallet__history .li { min-height:51px;
  padding:7px 0; border-radius:0; background:transparent;
  border-bottom:1px solid rgba(237,239,232,.07);
  align-items:center; }
.px .p3d-wallet__history .li:last-child {
  border-bottom:0; }
.px .p3d-wallet__history .nm { font-size:14.5px;
  font-weight:700; }
.px .p3d-wallet__history .t.sm { font-size:12px; }
.px .p3d-wallet__row-amount { font-size:14px;
  font-weight:800; }
.px .p3d-wallet__filter .sg button { min-height:44px;
  font-size:11px; letter-spacing:.08em; }
.px .p3d-wallet__total { font-size:56px; line-height:1;
  font-weight:800; }
.px .p3d-wallet__total-unit { font-size:26px;
  font-weight:800; margin-left:8px; }
.px .p3d-wallet__limits { min-width:44px; min-height:44px;
  padding:0; font-size:28px; line-height:1; border:0;
  background:transparent; color:#c6ff5a; }
.px .p3d-wallet__limitrow { align-items:center; }

/* Step421D1 (Batch D Wallet P2): compact balance card
   (Cash/Bonus/Held one stat row, one-line notes) and no
   filter tabs, so Activity + Limits row sit in the fold
   P and L (dock hidden on Wallet). Bonus stays separate
   and non-withdrawable, in words. */
.px .p3d-wallet__stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;grid-column:1/-1}
.px .p3d-wallet__stat{display:flex;flex-direction:column;gap:2px;min-width:0}
.px .p3d-wallet__stat .t{font-size:11.5px;line-height:1.25}
.px .p3d-wallet__stat .h{font-size:15px}
.px .p3d-wallet__balance-card{row-gap:8px;padding:14px}
.px .p3d-wallet__total{font-size:48px}
.px .p3d-wallet__reason,.px .p3d-wallet__bonus-note{grid-column:1/-1;font-size:12px;line-height:1.4}
.px .p3d-wallet__history{max-height:none}
@media (min-width:700px){
.px .p3d-wallet{grid-template-areas:"top sec" "top history" "limit history" "email history"}
.px .p3d-wallet__history{max-height:calc(100dvh - 170px)}
}
@media (orientation:landscape) and (max-height:560px){
.px .p3d-wallet__total{font-size:40px}
.px .p3d-wallet__actions .b{min-height:44px}
.px .p3d-wallet__history .li{min-height:46px}
/* Step425D: design FinalWalletL puts Limits under
   Activity (right); under the tall balance card it was
   clipped below the fold. History caps shorter so the
   Limits row is visible without scrolling. */
.px .p3d-wallet{grid-template-areas:"top sec" "top history" "top limit" "email limit"}
.px .p3d-wallet__history{max-height:calc(100dvh - 252px)}
.px .p3d-wallet__limitrow{min-height:44px}
}
/* Step426D cycle3 (FinalWalletP/L): limits row stacked
   title-over-note with pause icon box (design), chevron
   centred in a real 44px target (was side-by-side text
   + comma-clipped chevron at the card edge); balance
   figure back toward design 56px in portrait. */
.px .p3d-wallet__limitrow{display:grid;grid-template-columns:44px minmax(0,1fr) 44px;column-gap:12px;row-gap:2px;align-items:center;padding:10px 12px;clip-path:none}
.px .p3d-wallet__limitrow::before{content:"";background-image:linear-gradient(90deg,transparent 14px,#8fd8ff 14px,#8fd8ff 19px,transparent 19px,transparent 25px,#8fd8ff 25px,#8fd8ff 30px,transparent 30px);background-repeat:no-repeat;background-position:center;background-size:44px 18px;grid-row:1/span 2;width:44px;height:44px;display:grid;place-items:center;border:1px solid #283528;border-radius:12px;background:#0d120d;color:#8fd8ff;font-size:13px;letter-spacing:2px}
.px .p3d-wallet__limitrow>.c{grid-column:2;min-width:0}
.px .p3d-wallet__limitrow .p3d-wallet__limits{grid-column:3;grid-row:1/span 2;width:44px;height:44px;min-width:44px;min-height:44px;padding:0;display:grid;place-items:center;clip-path:none;border:0;background:transparent;font-size:30px;line-height:1;color:#a9b2a2}
.px .p3d-wallet__limitrow .p3d-wallet__limits{font-size:0}
.px .p3d-wallet__limitrow .p3d-wallet__limits::before{display:none}
.px .p3d-wallet__limitrow .p3d-wallet__limits::after{content:"";width:10px;height:10px;border-top:2.5px solid #a9b2a2;border-right:2.5px solid #a9b2a2;transform:rotate(45deg)}
.px .p3d-wallet__limitrow .t.sm{grid-column:2;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (orientation:portrait){.px .p3d-wallet__total{font-size:54px}}

`;

export function ensureStyle(doc) {

    if (!doc || typeof doc.getElementById !== "function") {
        return;
    }

    // Idempotent by id: one lookup per render, no duplicate sheet.
    if (doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;

    (doc.head || doc.documentElement).appendChild(style);

}

export default class WalletPanel {

    constructor(options = {}) {

        this.doc = options.doc || (typeof document !== "undefined"
            ? document
            : null);

        // Injected so tests drive the real render path with a
        // fake client rather than a fake panel.
        this.client = options.client || null;

        // The player's own deposit limit (ResponsibleClient). Absent,
        // the LIMITS entry is not drawn at all.
        this.limitsClient = options.limitsClient || null;
        this.onSelfExclusionRequest =
            options.onSelfExclusionRequest || null;
        this._limits = null;

        // Whether the account's email is confirmed, as the server
        // last said (null: not known). false draws a CONFIRM EMAIL
        // line that calls onVerifyEmail; the page that does the
        // confirming is not the wallet's.
        this.onVerifyEmail = options.onVerifyEmail || null;
        this._emailVerified = null;
        this._emailRow = null;

        // Called when the player leaves the wallet. Injected the
        // same way ProfileView and LeaderboardView take it, so the
        // panel names no destination of its own.
        this.onBack = options.onBack || null;
        // Wave 26 B6: Open shop tap, and the Coins balance
        // (RewardsClient.me) for the second card + wallet pill.
        this.onNavigate = options.onNavigate || null;
        this.rewardsClient = options.rewardsClient || null;
        this._coins = null;
        this._txFilter = "All";

        // The server's word on the money rails (setMoneyRails).
        // Null = not known yet; unknown renders SOON, never live.
        this.moneyRails = null;

        // ---- TWO NODES, ON PURPOSE ----
        //
        // `element` is the stable overlay ViewState registers once
        // and shows or hides forever after. `root` is the wallet
        // section INSIDE it, rebuilt from scratch on every render.
        //
        // Separated because a balance is refetched on every entry
        // to the screen - a cached one would show money the server
        // has already moved - and re-registering a fresh node with
        // ViewState on each refresh would leave the old one on the
        // page.
        this.element = null;
        this.root = null;
        this.state = WALLET_STATE.LOADING;

        // Read-only mirrors of the last server answer. Nothing
        // outside render() ever writes them, and no method
        // adjusts them arithmetically.
        this._balance = null;
        this._history = null;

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

    /** The server's word on the rails; only literal true is open. */
    setMoneyRails(rails) {
        const previousSandbox =
            sandboxDepositOpen(this.moneyRails);
        this.moneyRails = normalizeMoneyRails(rails);
        // Step506 defect8: title tag + balance pill follow
        // the same rails word as the card tag below (was:
        // demo-topup only, so sandbox showed no tag here
        // while the pill said Sandbox/Demo).
        if (this._page && typeof this._page.setMoneyRails ===
                "function") {
            this._page.setMoneyRails(this.moneyRails);
        } else if (this._page &&
                typeof this._page.setDemo === "function") {
            this._page.setDemo(Boolean(this._moneyTag()));
        }
        if (this.root && !this._deposit && !this._withdraw &&
            !this._limits) {
            this.render({
                balance: this._balance, history: this._history
            });
            return;
        }
        // Step451D cycle19: an OPEN deposit/withdraw form was
        // built from the rails word at open time and kept its
        // client, so rails closing (or going unknown) left a
        // live GET ADDRESS / withdraw form enabled under a
        // closed rail - measured createDeposit firing after
        // the flip. Rebuild the open sub-view whenever its
        // designOnly state no longer matches the server word:
        // closing swaps in the locked SOON screen with no
        // client, opening swaps in the live form. A matching
        // word leaves the form untouched (no refresh/glitch).
        if (this._deposit && this._body &&
                (Boolean(this._deposit.designOnly) ===
                    this._railOpen("depositsEnabled") ||
                // Step452D cycle20: the design deposit screen
                // also carries the demo top-up door, wired
                // from the demo word at open time. A demo
                // flip alone (deposits still off) left that
                // button bright and enabled under a closed
                // demo rail - click dead, no feedback (the
                // _runDemoTopup guard held, calls 0) - and a
                // demo opening never appeared. Rebuild when
                // the door no longer matches the demo word.
                (this._deposit.designOnly &&
                    Boolean(this._deposit.onDemoTopup) !==
                        this._railOpen("demoTopupEnabled")) ||
                Boolean(this._deposit.sandbox) !==
                    sandboxDepositOpen(this.moneyRails) ||
                previousSandbox !==
                    sandboxDepositOpen(this.moneyRails))) {
            this.openDeposit();
        } else if (this._withdraw && this._body &&
                Boolean(this._withdraw.designOnly) ===
                    this._railOpen("payoutsEnabled")) {
            this.openWithdraw();
        } else if (this._limits && this._body &&
                this._limits.depositsEnabled !==
                    (this.moneyRails
                        ? this.moneyRails.depositsEnabled
                        : null)) {
            // Limits copy ("Deposits are off now...") is
            // painted from the word at open time too.
            this.openLimits();
        }
    }

    _railOpen(which) {
        return Boolean(this.moneyRails) &&
            this.moneyRails[which] === true;
    }

    /** Step506 defect8: one Demo/Sandbox label, or null live. */
    _moneyTag() {
        if (moneyLive(this.moneyRails)) return null;
        return sandboxDepositOpen(this.moneyRails)
            ? "Sandbox" : "Demo";
    }

    _depositAction() {
        if (!this._railOpen("depositsEnabled")) {
            return this._pendingAction(PENDING_SURFACE.DEPOSIT);
        }
        const button = this._el("button", "b w p3d-wallet__action");
        button.type = "button";
        button.setAttribute("data-surface", "deposit");
        const sandboxOpen =
            sandboxDepositOpen(this.moneyRails);
        button.setAttribute("aria-label", sandboxOpen
            ? "Sandbox test deposit" : "Deposit");
        button.appendChild(this._el(
            "span", "p3d-wallet__action-label",
            sandboxOpen ? "Sandbox deposit" : "Deposit"));
        button.appendChild(this._el("span", "tg",
            sandboxOpen ? "SANDBOX" : "TRC-20"));
        button.addEventListener("click", () => this.openDeposit());
        return button;
    }

    /**
     * DEMO TOPUP (Wave24-C). Fixed 10 USDT demo credit through
     * the demo gateway; clearly labelled, never a deposit. The
     * server gates it (404 unless demo is explicitly enabled)
     * and credits via its webhook path; on return the wallet
     * reloads so the DEMO_TOPUP ledger row shows in history.
     */
    _demoTopupAction() {
        const button = this._el("button", "b l w p3d-wallet__action");
        button.type = "button";
        button.setAttribute("data-surface", "demo-topup");
        button.setAttribute("aria-label",
            "Demo topup, no real money");
        button.appendChild(
            this._el("span", "p3d-wallet__action-label",
                "Demo top-up"));
        button.addEventListener("click", async () => {
            if (button.disabled) return;
            button.disabled = true;
            try {
                await this._runDemoTopup();
            } finally {
                button.disabled = false;
            }
        });
        return button;
    }

    /** The one demo-topup path: existing demo gateway only. */
    async _runDemoTopup() {
        if (!this._railOpen("demoTopupEnabled") || !this.client ||
            typeof this.client.demoTopup !== "function") {
            return null;
        }
        const result = await this.client.demoTopup(10_000_000);
        this.load();
        return result;
    }

    /**
     * Swap the wallet body for the deposit flow (DepositView).
     * Returning reloads the wallet so a confirmed deposit shows in
     * the balance. The view credits nothing itself.
     */
    openDeposit(options = {}) {
        if (!this._body) {
            return null;
        }
        if (this._deposit) {
            this._deposit.destroy();
        }
        const designOnly = !this._railOpen("depositsEnabled");
        this._deposit = new DepositView({
            doc: this.doc,
            // Design only gets NO client at all: there is no
            // path from the locked screen to a payment call.
            client: designOnly ? null : this.client,
            designOnly,
            sandbox: sandboxDepositOpen(this.moneyRails),
            onDemoTopup: designOnly &&
                this._railOpen("demoTopupEnabled")
                ? () => this._runDemoTopup() : null,
            suggestedUnits: options.suggestedUnits,
            note: options.note,
            // Step353 batch5: DepositPay title in shell.
            onDesignStep: (step) => this._setPageTitle(
                step === 2 ? "Send USDT \u00b7 SOON"
                    : sandboxDepositOpen(this.moneyRails)
                        ? "Sandbox deposit" : "Deposit"),
            onBack: () => {
                this._deposit.destroy();
                this._deposit = null;
                this._syncBack();
                this._swapDirection = "back"; // Step455F
                this.load();
            },
            onCredited: () => this.load()
        });
        this._body.replaceChildren();
        this._deposit.mount(this._body);
        swapIn(this._body, "forward"); // Step455F
        this._setPageTitle(
            sandboxDepositOpen(this.moneyRails)
                ? "Sandbox deposit" : "Deposit");
        this._syncBack();
        this._focusSubViewBack();
        return this._deposit;
    }

    /**
     * One way back at a time (2026-12-07). While deposit, withdraw
     * or limits is open in the body, that view's own BACK returns
     * to the wallet, and the header's BACK TO LOBBY - a second way
     * out, to a different place, in brighter colours - is hidden.
     * It comes back with the wallet.
     */
    /** Step340: design back-row title follows the task
     *  page (Wallet / Deposit / Withdraw / Limits).
     *  protoPage returns no title handle, so query the
     *  head's h1 guarded - fake DOMs without querySelector
     *  simply keep the sub-view heading. */
    _setPageTitle(text) {
        try {
            const head = this._page && this._page.head;
            const h = head && typeof head.querySelector === "function"
                ? head.querySelector("h1") : null;
            if (h) h.textContent = text;
            if (this.element && this.element.classList &&
                    typeof this.element.classList.toggle === "function") {
                this.element.classList.toggle(
                    "p3d-wallet--sub", text !== "Wallet");
            }
        } catch { /* title is cosmetic; never break money UI */ }
    }

    // Step455E: opening a sub-view replaces the body
    // under the focused SOON button, dropping focus to
    // BODY. Land on the header Back instead.
    _focusSubViewBack() {
        try {
            const active = this.doc && this.doc.activeElement;
            if ((!active || active === this.doc.body) &&
                    this.backButton &&
                    typeof this.backButton.focus === "function") {
                this.backButton.focus();
            }
        } catch { /* focus is best-effort */ }
    }

    _syncBack() {
        // Step385D: design back-row stays on task pages.
        // Hiding it trapped Deposit/Withdraw/Limits (own
        // back below the fold); header back now closes the
        // open sub-view first (see _ensureShell onBack).
        if (this.backButton && this.backButton.style) {
            this.backButton.style.display = "";
        }
    }

    _closeSubView() {
        const open = this._deposit || this._withdraw ||
            this._limits;
        if (!open) return false;
        if (typeof open.destroy === "function") open.destroy();
        this._deposit = null;
        this._withdraw = null;
        this._limits = null;
        this._syncBack();
        this._swapDirection = "back"; // Step455F
        this.load();
        return true;
    }

    /**
     * Swap the wallet body for the player's limits (LimitsView).
     * Returning reloads the wallet. The view changes no money; the
     * server decides when a change to the limit takes effect.
     */
    openLimits() {
        if (!this._body || !this.limitsClient) {
            return null;
        }
        if (this._limits) {
            this._limits.destroy();
        }
        this._limits = new LimitsView({
            doc: this.doc,
            client: this.limitsClient,
            depositsEnabled: this.moneyRails
                ? this.moneyRails.depositsEnabled === true : null,
            onPreviewTimeCheck: this.onPreviewTimeCheck || null,
            onSelfExclusionRequest:
                this.onSelfExclusionRequest,
            onBack: () => {
                this._limits.destroy();
                this._limits = null;
                this._syncBack();
                this._swapDirection = "back"; // Step455F
                this.load();
            }
        });
        this._body.replaceChildren();
        this._limits.mount(this._body);
        swapIn(this._body, "forward"); // Step455F
        this._setPageTitle("Limits");
        this._syncBack();
        this._focusSubViewBack();
        this._limits.load();
        return this._limits;
    }

    _withdrawAction() {
        if (!this._railOpen("payoutsEnabled")) {
            return this._pendingAction(PENDING_SURFACE.WITHDRAW);
        }
        const button = this._el("button", "b w p3d-wallet__action");
        button.type = "button";
        button.setAttribute("data-surface", "withdraw");
        button.appendChild(
            this._el("span", "p3d-wallet__action-label", "Withdraw"));
        button.appendChild(
            this._el("span", "tg", "TRC-20"));
        button.addEventListener("click", () => this.openWithdraw());
        return button;
    }

    /** Swaps the panel body for the withdraw form and request list. */
    openWithdraw() {
        if (!this._body) {
            return null;
        }
        if (this._withdraw) {
            this._withdraw.destroy();
        }
        const available = this._balance && this._balance.ok === true
            ? this._balance.availableUnits : null;
        const designOnly = !this._railOpen("payoutsEnabled");
        this._withdraw = new WithdrawView({
            doc: this.doc,
            client: designOnly ? null : this.client,
            designOnly,
            availableUnits: available,
            emailConfirmed: this._emailVerified,
            onVerifyEmail: !designOnly && this.onVerifyEmail
                ? () => this.onVerifyEmail() : null,
            onBack: () => {
                this._withdraw.destroy();
                this._withdraw = null;
                this._syncBack();
                this._swapDirection = "back"; // Step455F
                this.load();
            },
            onChanged: () => this._refreshBalanceOnly()
        });
        this._body.replaceChildren();
        this._withdraw.mount(this._body);
        swapIn(this._body, "forward"); // Step455F
        this._setPageTitle("Withdraw");
        this._syncBack();
        this._focusSubViewBack();
        return this._withdraw;
    }

    async _refreshBalanceOnly() {
        if (!this.client || typeof this.client.getMyWallet !== "function") return;
        const result = await this.client.getMyWallet();
        if (result && result.ok === true) {
            this._balance = toBalanceModel(result.wallet);
            if (this._withdraw && this._balance.ok) {
                this._withdraw.availableUnits = this._balance.availableUnits;
            }
        }
    }

    _pendingAction(surface) {

        // SOON-styled, and it opens ONLY the locked design
        // screen for that rail (prototype W1/W3). It can never
        // start a payment: openDeposit/openWithdraw hand the
        // design view no client while the rail is off.
        const button = this._el("button",
            "b w off p3d-wallet__action");

        button.type = "button";
        button.setAttribute("data-surface", surface.id);
        button.setAttribute("data-design-only", "true");
        button.setAttribute("title", surface.reason);
        button.setAttribute("aria-label",
            (surface.id === "deposit"
                ? "Deposit soon - see the design, " +
                    "deposits are off"
                : "Withdraw soon - see the design, " +
                    "withdrawals are off"));

        button.appendChild(svgIcon(this.doc, "lock", 14, 2.4));
        button.appendChild(
            this._el("span", "p3d-wallet__action-label",
                surface.id === "deposit"
                    ? "Deposit soon" : "Withdraw soon"));
        button.addEventListener("click", () => {
            if (surface.id === "deposit") this.openDeposit();
            else this.openWithdraw();
        });

        return button;

    }

    /**
     * Builds the panel from a balance model and history model.
     *
     * Takes MODELS, not raw payloads: narrowing happens in
     * WalletModel, so there is exactly one place where a ledger
     * column can become visible.
     */
    render({ balance = null, history = null } = {}) {

        ensureStyle(this.doc);

        const el = (t, c, x) => this._el(t, c, x);
        const root = el("section", "c p3d-wallet");
        setVar(root, "--g", "1.2em");
        root.setAttribute("aria-label", "Wallet");

        const ready = Boolean(balance && balance.ok === true);
        this.state = ready
            ? WALLET_STATE.READY : WALLET_STATE.UNAVAILABLE;
        if (ready) this._balance = balance;
        if (history && history.ok === true) this._history = history;

        // ---- B6: the two balance cards ----
        const two = el("div", "two p3d-wallet__top");

        const usdtCard = el("div", "cut gd pad c p3d-wallet__balance-card");
        const usdtHead = el("div", "r sb");
        const usdtLeft = el("div", "r");
        setVar(usdtLeft, "--g", "1em");
        const usdtText = el("div", "c");
        setVar(usdtText, "--g", ".4em");
        // Step455E: headline is CASH only. totalUnits
        // mixes bonus+held in, so the big number read
        // as withdrawable; bonus stays its own stat.
        const usdtValue = el("span", "h go p3d-wallet__total",
            ready ? twoDecimalUsdt(balance.availableUnits)
                .replace(/ USDT$/, "") : "—");
        if (ready) {
            usdtValue.appendChild(el("span",
                "p3d-wallet__total-unit", "USDT"));
        }
        usdtText.append(el("span", "lb", "CASH BALANCE"), usdtValue);
        usdtLeft.appendChild(usdtText);
        const moneyTag = this._moneyTag();
        if (moneyTag) {
            const tag = demoTag(this.doc);
            tag.textContent = moneyTag;
            usdtHead.append(usdtLeft, tag);
        } else {
            usdtHead.appendChild(usdtLeft);
        }
        usdtCard.appendChild(usdtHead);

        if (!ready) {
            // Step345 item9: unavailable is an error, not an
            // empty state (__empty kept for its layout rules).
            const balanceError = el(
                "p",
                "t sm m p3d-wallet__empty p3d-wallet__error",
                "Balance unavailable.");
            balanceError.setAttribute?.("role", "alert");
            usdtCard.appendChild(balanceError);
        } else {
            const stats = el("div", "p3d-wallet__stats");
            for (const [label, value] of [
                // Step456D: "withdrawable" only when payouts
                // are actually open; demo/soon cash must not
                // read as money that can leave today.
                [this._railOpen("payoutsEnabled")
                    ? "Cash \u00b7 withdrawable"
                    : "Cash \u00b7 withdrawals soon",
                    twoDecimalUsdt(balance.availableUnits)
                        .replace(/ USDT$/, "")],
                ["Bonus \u00b7 cannot withdraw",
                    twoDecimalUsdt(balance.bonusUnits || 0)
                        .replace(/ USDT$/, "")],
                ["Held in matches",
                    twoDecimalUsdt(balance.lockedUnits)
                        .replace(/ USDT$/, "")]
            ]) {
                const kv = el("div", "p3d-wallet__stat");
                kv.append(el("span", "t m", label),
                    el("span", "h p3d-wallet__amount", value));
                stats.appendChild(kv);
            }
            usdtCard.appendChild(stats);
        }

        const actions = el("div", "gd2 p3d-wallet__actions");
        setVar(actions, "--m", "13em");
        setVar(actions, "--g", ".6em");
        if (this._railOpen("demoTopupEnabled")) {
            actions.appendChild(this._demoTopupAction());
        }
        actions.appendChild(this._depositAction());
        actions.appendChild(this._withdrawAction());
        usdtCard.appendChild(actions);
        usdtCard.appendChild(el("span", "t sm m p3d-wallet__reason",
            (this._railOpen("demoTopupEnabled")
                ? "Demo USDT is play money. " : "") +
            (sandboxDepositOpen(this.moneyRails)
                ? "Sandbox test deposits are open in " +
                    "the wallet; test funds have no cash " +
                    "value and real crypto must not be " +
                    "sent to a sandbox address. "
                : this._railOpen("depositsEnabled")
                ? "Deposits are open in the wallet. "
                : "Real deposits are not open yet. ") +
            (this._railOpen("payoutsEnabled") &&
                    !(this.moneyRails &&
                        this.moneyRails.sandbox)
                ? "Withdrawals are reviewed and sent by " +
                    "our team; the amount is held until then."
                : this.moneyRails && this.moneyRails.sandbox &&
                    this._railOpen("payoutsEnabled")
                ? "Sandbox payouts are test-only; real " +
                    "withdrawals are not open."
                : "Withdrawals are not open yet.")));
        usdtCard.appendChild(el("span", "t sm m p3d-wallet__bonus-note",
            "Bonus is for playing only \u2014 it can never be " +
            "withdrawn." + (this._railOpen("payoutsEnabled")
                ? " Winnings from bonus stakes go to cash."
                : " Demo winnings stay demo in this beta.")));
        two.appendChild(usdtCard);

        const coinsCard = el("div", "cut pad c");
        const coinsHead = el("div", "r sb");
        const coinsLeft = el("div", "r");
        setVar(coinsLeft, "--g", "1em");
        const coinsText = el("div", "c");
        setVar(coinsText, "--g", ".4em");
        const coinsValue = el("span", "h p3d-wallet__amount",
            this._coins === null ? "—" : fmtNum(this._coins));
        setVar(coinsValue, "--z", "3.6em");
        coinsText.append(el("span", "lb", "Coins"), coinsValue);
        coinsLeft.append(protoIcon(this.doc, "chip", 5.4), coinsText);
        coinsHead.appendChild(coinsLeft);
        coinsCard.appendChild(coinsHead);

        const coinActions = el("div", "gd2");
        setVar(coinActions, "--m", "11em");
        setVar(coinActions, "--g", ".6em");
        // Coins are earned, never sold: Buy coins stays SOON.
        const buyCoins = el("button",
            "b w off p3d-wallet__buy-coins");
        buyCoins.type = "button";
        buyCoins.disabled = true;
        buyCoins.setAttribute("aria-disabled", "true");
        buyCoins.setAttribute("data-surface", "buy-coins");
        buyCoins.setAttribute("title",
            "Coins are earned by playing, not bought.");
        buyCoins.append(svgIcon(this.doc, "lock", 14, 2.4),
            el("span", "p3d-wallet__buy-coins-label",
                "Buy coins soon"));
        const openShop = el("button", "b q w", "Open shop");
        openShop.type = "button";
        openShop.setAttribute("data-surface", "open-shop");
        if (typeof this.onNavigate === "function") {
            openShop.addEventListener("click",
                () => this.onNavigate("shop"));
        } else {
            openShop.disabled = true;
            openShop.setAttribute("aria-disabled", "true");
        }
        coinActions.append(buyCoins, openShop);
        coinsCard.appendChild(coinActions);
        coinsCard.appendChild(el("span", "t sm m",
            "Coins buy cues, skins and gifts. They can't be " +
            "turned back into USDT."));
        // Step 213: coins card + buy-coins hidden (dormant).
        coinsCard.style.display = "none";
        coinsCard.setAttribute?.("aria-hidden", "true");
        two.appendChild(coinsCard);
        root.appendChild(two);

        // ---- deposit limit row ----
        const limitRow = el("div", "cut pad r sb wr p3d-wallet__limitrow");
        const limitText = el("div", "c");
        setVar(limitText, "--g", ".3em");
        limitText.appendChild(
            el("span", "lb", "Limits and time check"));
        const limitNote = el("span", "t sm m f1",
            "Deposit limit, reminders, take a break");
        const limitButton = el("button",
            "b s q p3d-wallet__limits", "\u203a");
        limitButton.type = "button";
        limitButton.setAttribute("aria-label", "Set a limit");
        limitButton.setAttribute("title", "Set a limit");
        limitButton.setAttribute("data-surface", "limits");
        if (this.limitsClient) {
            limitButton.addEventListener("click",
                () => this.openLimits());
        } else {
            limitButton.disabled = true;
            limitButton.setAttribute("aria-disabled", "true");
        }
        limitRow.append(limitText, limitNote, limitButton);

        this._emailRow = null;

        if (this._emailVerified === false &&
            typeof this.onVerifyEmail === "function") {
            const row = el("div", "cut pad c p3d-wallet__email");
            row.appendChild(el("span", "t sm p3d-wallet__email-text",
                (this._railOpen("payoutsEnabled")
                    ? "Confirm your email to withdraw. It also " +
                        "makes sure a password reset link can " +
                        "reach you."
                    : "Confirm your email to protect your " +
                        "account and make sure a password " +
                        "reset link can reach you. Withdrawals " +
                        "are off in this beta.")));
            const go = el("button", "b l w p3d-wallet__email-go",
                "CONFIRM EMAIL");
            go.type = "button";
            go.setAttribute("data-surface", "verify-email");
            go.addEventListener("click", () => this.onVerifyEmail());
            row.appendChild(go);
            root.appendChild(row);
            this._emailRow = row;
        }

        // ---- history: filter + rows, the server's ledger ----
        const activitySec = protoSec(this.doc, "ACTIVITY");
        activitySec.className += " p3d-wallet__activity-sec";
        root.appendChild(activitySec);

        // Step421D1: no filter tabs (design Activity is a
        // plain list; tabs ate the fold). All rows show.
        this._txFilter = "All";
        this._txButtons = {};
        this._historyList = el("div", "lst p3d-wallet__history");
        this._historyModel = history;
        root.appendChild(this._historyList);
        this._paintHistory();
        // FinalWalletP/L order: balance, activity, limits row.
        root.appendChild(limitRow);

        this.root = root;

        this._ensureShell();
        this._setPageTitle("Wallet");
        this._body.replaceChildren(root);
        // Step455F: returning from a sub-view swaps back in
        // reverse; first load is covered by the page move.
        if (this._swapDirection) {
            swapIn(root, this._swapDirection);
            this._swapDirection = null;
        }
        if (this._page) {
            this._page.setBalances({
                usdt: ready
                    ? twoDecimalUsdt(balance.availableUnits) : null,
                coins: this._coins
            });
        }

        return root;

    }

    /** History rows for the active filter; real ledger only. */
    _paintHistory() {

        const list = this._historyList;
        if (!list) return;
        clearNode(list);
        const el = (t, c, x) => this._el(t, c, x);
        const history = this._historyModel;

        if (!history || history.ok !== true) {
            // Step345 item9: unavailable is an error, not an
            // empty state (__empty kept for its layout rules).
            const activityError = el(
                "p",
                "t sm m p3d-wallet__empty p3d-wallet__error",
                "Activity unavailable.");
            activityError.setAttribute?.("role", "alert");
            list.appendChild(activityError);
            return;
        }

        const inFilter = (row) => {
            switch (this._txFilter) {
                case "Matches":
                    return row.type.startsWith("MATCH_");
                case "Deposit":
                    return row.type === "DEPOSIT" ||
                        row.type === "DEPOSIT_INTENT" ||
                        row.type === "DEMO_TOPUP";
                case "Withdraw":
                    return row.type === "WITHDRAW";
                case "Bonus":
                    return row.type === "BONUS" ||
                        row.accountType === "BONUS";
                default:
                    return true;
            }
        };

        const rows = history.rows.filter(inFilter);
        if (!rows.length) {
            list.appendChild(protoEmpty(this.doc, "coin",
                "No transactions yet",
                "Top-ups, match entries, prizes and shop buys " +
                "will be listed here.",
                this._railOpen("demoTopupEnabled")
                    ? this._demoTopupAction() : null));
            return;
        }

        for (const row of rows) {
            const amount = el("span",
                "am u p3d-wallet__row-amount",
                row.amountText.replace(/ USDT$/, ""));
            if (row.direction !== "CREDIT") {
                amount.style.color = "var(--tx)";
            }
            const when = row.occurredAt
                ? new Date(row.occurredAt) : null;
            const whenText = when &&
                    !Number.isNaN(when.getTime())
                ? when.toLocaleDateString(undefined, {
                    day: "numeric", month: "short" }) +
                    " \u00b7 " + when.toLocaleTimeString(
                        undefined, { hour: "2-digit",
                            minute: "2-digit", hour12: false })
                : "";
            const subText = [
                row.description &&
                    row.description !== row.label
                    ? row.description : null,
                whenText || null
            ].filter(Boolean).join(" \u00b7 ");
            const item = protoRow(this.doc,
                null,
                row.label,
                subText,
                amount,
                `p3d-wallet__row p3d-wallet__row--` +
                `${row.direction === "CREDIT" ? "credit" : "debit"}`);
            list.appendChild(item);
        }

    }

    /** Coins balance from the shell, when it already has it. */
    setCoins(coins) {
        this._coins = Number.isSafeInteger(coins) ? coins : null;
        if (this._page) {
            this._page.setBalances({ coins: this._coins });
        }
    }

    /**
     * Records whether the email is confirmed. Becoming confirmed
     * takes the CONFIRM EMAIL line off the screen at once; becoming
     * unconfirmed shows it at the next render.
     */
    setEmailVerified(value) {
        this._emailVerified = typeof value === "boolean" ? value : null;
        if (this._withdraw && this._withdraw.emailConfirmed !== this._emailVerified) {
            this._withdraw.emailConfirmed = this._emailVerified;
            if (typeof this._withdraw.render === "function") {
                this._withdraw.render();
            }
        }
        const row = this._emailRow;
        if (this._emailVerified !== false && row && row.parentNode &&
            typeof row.parentNode.removeChild === "function") {
            row.parentNode.removeChild(row);
            this._emailRow = null;
        }
    }

    _ensureShell() {

        if (this.element) {
            return this.element;
        }

        // Wave 26 B6 page chrome: Back, Wallet, Demo, wallet pill.
        this._page = protoPage(this.doc, {
            title: "Wallet",
            onBack: () => {
                if (this._closeSubView()) return;
                if (typeof this.onBack === "function") {
                    this.onBack();
                }
            },
            onNotifications:
                typeof this.onNavigate === "function"
                    ? () => this.onNavigate("notifications")
                    : null,
            // Step396: logo = Home (same door as Back).
            onHome: () => {
                this._closeSubView();
                if (typeof this.onBack === "function") {
                    this.onBack();
                }
            }
        });
        this.element = this._page.root;
        this.backButton = this._page.backButton;
        this._body = this._page.body;

        return this.element;

    }

    /**
     * Loads from the server and renders the result.
     *
     * Both reads are independent: a statement that fails must not
     * hide a balance that succeeded, so they are settled
     * separately rather than with Promise.all.
     */
    async load() {

        this.state = WALLET_STATE.LOADING;

        let balance = null;
        let history = null;

        if (this.client &&
            typeof this.client.getMyWallet === "function") {

            const result = await this.client.getMyWallet();

            if (result && result.ok === true) {
                balance = toBalanceModel(result.wallet);
            }

        }

        if (this.client &&
            typeof this.client.getMyTransactions === "function") {

            const result = await this.client.getMyTransactions();

            if (result && result.ok === true) {
                history = toHistoryModel(result.transactions);
            }

        }

        // Step506 defect8: deposit intents join history -
        // an expired sandbox deposit has no ledger row and
        // was invisible. Confirmed deposits already have a
        // ledger row, so only uncredited stages merge in
        // (no double count, amount never shown as credit).
        if (history && history.ok === true && this.client &&
                typeof this.client.listDeposits === "function") {
            const listed = await this.client.listDeposits()
                .catch(() => null);
            if (listed && listed.ok === true &&
                    Array.isArray(listed.deposits)) {
                const stageLabel = {
                    EXPIRED: "Deposit · Expired",
                    CANCELLED: "Deposit · Cancelled",
                    AWAITING_PAYMENT:
                        "Deposit · Awaiting payment",
                    SEEN: "Deposit · Payment seen",
                    OPENING: "Deposit · Opening"
                };
                const extra = listed.deposits
                    .filter((d) => d && stageLabel[d.stage] &&
                        Number.isSafeInteger(Number(d.amount)))
                    .map((d) => Object.freeze({
                        id: `deposit:${d.intentId}`,
                        type: "DEPOSIT_INTENT",
                        label: stageLabel[d.stage],
                        direction: "DEBIT",
                        amountUnits: Number(d.amount),
                        amountText: twoDecimalUsdt(
                            Number(d.amount)),
                        occurredAt: d.createdAt || null,
                        accountType: "CASH",
                        description: d.stage === "EXPIRED"
                            ? "Expired, not credited"
                            : d.stage === "CANCELLED"
                                ? "Cancelled, not credited"
                                : "Not credited yet"
                    }));
                if (extra.length) {
                    const rows = [...history.rows, ...extra]
                        .sort((a, b) =>
                            String(b.occurredAt || "")
                                .localeCompare(
                                    String(a.occurredAt || "")));
                    history = Object.freeze({
                        ok: true,
                        rows: Object.freeze(rows),
                        droppedCount: history.droppedCount || 0
                    });
                }
            }
        }

        if (this.rewardsClient &&
            typeof this.rewardsClient.me === "function") {
            try {
                const me = await this.rewardsClient.me();
                if (me && me.ok !== false &&
                    Number.isSafeInteger(me.coins)) {
                    this._coins = me.coins;
                }
            } catch { /* coins card keeps its dash */ }
        }

        if (this._deposit && this._deposit.element) {
            // Deposit flow open: keep it on screen, refresh figures.
            this._balance = balance;
            this._history = history;
            return this._deposit.element;
        }

        if (this._withdraw && this._withdraw.element) {
            this._balance = balance;
            this._history = history;
            return this._withdraw.element;
        }

        if (this._limits && this._limits.element) {
            this._balance = balance;
            this._history = history;
            return this._limits.element;
        }
        return this.render({ balance, history });

    }

    mount(parent) {

        this._ensureShell();

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    destroy() {

        if (this.element && this.element.parentNode) {
            this.element.parentNode.removeChild(this.element);
        }

        this.element = null;
        this._body = null;
        this.root = null;
        this._balance = null;
        this._history = null;

    }

}
