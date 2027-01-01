// ============================================================
// DEPOSIT VIEW (NOWPayments rail, USDT TRC-20)
// ============================================================
//
// Presentation only. The flow:
//
//   amount -> POST /api/payments/intents -> address + QR
//          -> poll GET /api/payments/intents/:id every 5 s
//          -> stage AWAITING_PAYMENT / SEEN / CONFIRMED / EXPIRED
//
// "Confirmed" is shown only when the server says the intent was
// CONSUMED, which happens after a verified provider event credited
// the ledger. The view never adds to a balance itself.
//
// Wave 27 Group C (merged prototype W1/W2): DESIGN-ONLY mode.
// While the server says deposits are off, WalletPanel opens this
// view with designOnly:true - the coin/network and send-and-track
// screens under a DEPOSIT SOON banner, every payment control
// disabled, a masked demo address that is not an address, and a
// DEMO-labelled box instead of a QR code. In this mode open()
// and poll() refuse before touching the client: no intent is
// created, no address or QR is fetched or drawn, nothing can be
// sent. The only live button is the demo top-up, wired by the
// caller to the existing demo gateway, and the design-preview
// step between the two screens.

// qrcode is NOT imported statically (Step 273 bundle audit):
// its only use is drawing the QR for an opened deposit
// address in renderAddress(), so it loads on first address
// render via _qrCode() instead of riding the entry chunk.
// The address text and copy button never wait on it.
import { formatUsdt, UNITS_PER_USDT } from "../../shared/money.js";

export const DEPOSIT_MIN_USDT = 10;
export const POLL_MS = 5000;
export const STYLE_ID = "p3d-deposit";

/**
 * Step214 reconcile: the SOON screen names NO coin/network
 * rail. FinalDeposit lists Tron/BNB/Polygon/Solana and the
 * old prototype listed TRC-20/BEP-20/ERC-20 - neither is a
 * promise this screen may make while deposits are OFF and
 * no rail is live-verified. Kept as an empty export so no
 * caller can render a promised rail from here.
 */
export const DESIGN_NETWORKS = Object.freeze([]);

/** Not an address. Masked on purpose; nothing can be sent to it. */
export const DESIGN_ADDRESS = "TDEMO\u2022\u2022\u2022NOT\u2022A\u2022REAL\u2022ADDRESS\u2022\u2022\u20228BX";

const CSS = `
/* Step 293 (2026-12-22): dead deposit nets/net-on removed (step states kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-deposit { display:flex; flex-direction:column; gap:14px; padding:16px;
  padding-bottom:calc(16px + env(safe-area-inset-bottom,0px)); color:var(--p3d-text,#e8e6e3); }
.p3d-deposit__title { font-size:13px; letter-spacing:.14em; text-transform:uppercase; opacity:.66; margin:0; }
.p3d-deposit__amount { display:flex; align-items:center; gap:10px; border:1px solid rgba(255,255,255,.12);
  border-radius:12px; padding:0 12px; background:rgba(0,0,0,.35); }
.p3d-deposit__amount input { flex:1; min-width:0; background:transparent; border:0; color:inherit;
  font-size:28px; font-weight:700; padding:12px 0; outline:none; }
.p3d-deposit__unit { font-weight:700; opacity:.7; }
.p3d-deposit__chips { display:flex; gap:8px; flex-wrap:wrap; }
.p3d-deposit__chip { min-height:40px; padding:0 14px; border-radius:999px; border:1px solid rgba(255,255,255,.14);
  background:transparent; color:inherit; font:inherit; cursor:pointer; }
.p3d-deposit__chip[aria-pressed="true"] { background:var(--p3d-gold,#e9c877); color:#111; border-color:transparent; }
.p3d-deposit__note { font-size:12px; opacity:.7; line-height:1.45; margin:0; }
.p3d-deposit__error { font-size:13px; color:#ff8a85; margin:0; }
.p3d-deposit__primary { min-height:52px; border-radius:12px; border:0; font:inherit; font-weight:800;
  letter-spacing:.06em; background:var(--p3d-gold,#e9c877); color:#111; cursor:pointer; }
.p3d-deposit__primary[disabled] { opacity:.5; cursor:default; }
/* Step385D disabled SOON: token muted, radius-bar. */
.px .p3d-deposit__primary[disabled] { opacity:.55; filter:saturate(.35); border-radius:14px; }
.p3d-deposit__qr { display:flex; justify-content:center; padding:12px; background:#fff; border-radius:14px; }
.p3d-deposit__qr canvas { display:block; width:200px; height:200px; }
.p3d-deposit__addr { font-family:ui-monospace,Menlo,Consolas,monospace; font-size:13px; overflow-wrap:anywhere;
  padding:10px 12px; border-radius:10px; background:rgba(0,0,0,.4); border:1px solid rgba(255,255,255,.1); }
.p3d-deposit__row { display:flex; justify-content:space-between; gap:10px; font-size:14px; padding:8px 0;
  border-bottom:1px solid rgba(255,255,255,.08); }
.p3d-deposit__stage { display:flex; align-items:center; gap:10px; padding:10px 12px; border-radius:10px;
  border:1px solid rgba(255,255,255,.1); background:rgba(255,255,255,.04); font-size:13px; }
.p3d-deposit__dot { width:10px; height:10px; border-radius:50%; background:#5ab0ff; flex:none; }
.p3d-deposit__stage--ok .p3d-deposit__dot { background:#9be22d; }
.p3d-deposit__stage--bad .p3d-deposit__dot { background:#ff5a55; }
.p3d-deposit__actions { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
.p3d-deposit__status { display:flex; flex-direction:column; gap:12px; padding:14px 16px; border-radius:16px;
  border:1px solid rgba(255,255,255,.1); background:rgba(255,255,255,.03); }
.p3d-deposit__status-title { font-size:12px; font-weight:700; letter-spacing:.14em; opacity:.66; }
.p3d-deposit__steps { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:10px; }
.p3d-deposit__step { display:flex; align-items:center; gap:10px; font-size:14px; font-weight:600; }
.p3d-deposit__mark { flex:none; box-sizing:border-box; width:22px; height:22px; border-radius:50%;
  border:2px solid #2f382b; display:grid; place-items:center; }
.p3d-deposit__step--todo { color:#6d7568; }
.p3d-deposit__step--done .p3d-deposit__mark { background:#9be22d; border-color:#9be22d; }
.p3d-deposit__step--done .p3d-deposit__mark::after { content:""; width:9px; height:5px;
  border-left:2.5px solid #0a0d06; border-bottom:2.5px solid #0a0d06; transform:translateY(-1px) rotate(-45deg); }
.p3d-deposit__step--current .p3d-deposit__mark { border-color:#5ab0ff; border-right-color:transparent;
  animation:p3d-deposit-spin 1s linear infinite; }
.p3d-deposit__step--stopped { color:#ff8a85; }
.p3d-deposit__step--stopped .p3d-deposit__mark { border-color:#ff5a55; background:rgba(255,90,85,.12); }
.p3d-deposit__step--stopped .p3d-deposit__mark::after { content:"×"; color:#ff5a55; font-size:15px; font-weight:800; line-height:1; }
@keyframes p3d-deposit-spin { to { transform:rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .p3d-deposit__step--current .p3d-deposit__mark { animation:none; border-right-color:#5ab0ff; }
}
.p3d-deposit__soon { position:sticky; top:0; z-index:6; display:flex; align-items:center; gap:12px;
  padding:12px 14px; border:1px solid rgba(247,210,80,.55);
  background:linear-gradient(90deg,rgba(247,210,80,.18),rgba(247,210,80,.06));
  clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px); }
.p3d-deposit__soon-words { flex:1; min-width:0; display:flex; flex-direction:column; gap:3px; }
.p3d-deposit__soon-h { font:800 20px/1 var(--arena-font-display,system-ui,sans-serif);
  letter-spacing:.03em; text-transform:uppercase; }
.p3d-deposit__locked { display:flex; flex-direction:column; gap:14px;
  opacity:.55; filter:saturate(.6); pointer-events:none; }
.p3d-deposit__sec { font:800 13px/1 var(--arena-font-display,system-ui,sans-serif);
  letter-spacing:.14em; text-transform:uppercase; color:rgba(237,239,232,.66); margin:0; }
.p3d-deposit .p3d-deposit__net { display:flex; flex-direction:column; gap:4px; align-items:flex-start; text-align:left;
  padding:12px 14px; box-sizing:border-box; width:100%; min-width:0; overflow:visible; border:1px solid rgba(255,255,255,.14); background:linear-gradient(180deg,#161f16,#070a07);
  color:inherit; font:inherit; clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px); }
/* Step442D: landscape scale shrank this to 9.8px. */
.p3d-deposit__net-name { font-weight:800; font-size:15px; padding-left:2px; }
.p3d-deposit .p3d-deposit__chip { padding:0 14px; }
.p3d-deposit__row > span { min-width:0; overflow-wrap:anywhere; }
.p3d-deposit__row > span:first-child { padding-left:2px; }
.p3d-deposit__net-sub { font-size:12px; opacity:.7; line-height:1.4; }
.p3d-deposit__demoqr { width:176px; height:176px; flex:none; display:grid; place-items:center; text-align:center;
  padding:14px; box-sizing:border-box; background:#eef1e8; color:#B3261E;
  font:800 19px/1.15 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.04em; }
.p3d-deposit__demo { min-height:48px; padding:0 16px; border:0; cursor:pointer;
  background:linear-gradient(180deg,var(--arena-lime,#C6FF5A),var(--arena-lime-2,#9BE22D)); color:#0B0F05;
  font:800 14px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.05em; text-transform:uppercase;
  clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px); }
.p3d-deposit__demo[disabled] { opacity:.5; cursor:default; }
.p3d-deposit__ghost { min-height:44px; border-radius:12px; border:1px solid rgba(255,255,255,.18);
  background:transparent; color:inherit; font:inherit; font-weight:700; cursor:pointer; }

/* Step328 BatchE: capped, two-column landscape/wide like
   FinalDepositL; rounded green, no chamfer. SOON lock and
   disabled controls unchanged (deliberate). */
.px .p3d-deposit { width:100%; max-width:1060px; margin:0 auto;
  gap:12px; border-radius:18px;
  background:linear-gradient(180deg,#161f16,#0d120d); }
.px .p3d-deposit__soon, .px .p3d-deposit .p3d-deposit__net,
.px .p3d-deposit__demo, .px .p3d-deposit__demoqr {
  clip-path:none; border-radius:14px; }
.px .p3d-deposit__amount, .px .p3d-deposit__addr,
.px .p3d-deposit__status { border-radius:14px;
  background:#0d120d; }
.px .p3d-deposit__chip { border-radius:12px; min-height:44px; }
.px .p3d-deposit__chip[aria-pressed="true"] {
  background:#c6ff5a; color:#070a07; }
.px .p3d-deposit__title { font-size:22px; opacity:1; }
@media (max-height:560px) {
  .px .p3d-deposit { gap:8px; padding:12px 16px; }
  .px .p3d-deposit__soon { padding:8px 12px; }
  .px .p3d-deposit__title { font-size:18px; }
}
/* Step340 batch5A (FinalDepositP/L): AMOUNT label 11px,
   amount box ~64px, preset chips one equal row of four
   44px (design 83.5x44 P), PAY WITH row 58px, main
   button pinned 14px above the bottom (chrome rule:
   task page, no tab bar, content scrolls under it). */
.px .p3d-deposit__sec { font-size:11px; letter-spacing:.12em; }
.px .p3d-deposit__amount { min-height:64px; border-radius:14px; }
.px .p3d-deposit__chips { display:grid; gap:8px;
  grid-template-columns:repeat(4,minmax(0,1fr)); }
.px .p3d-deposit__chip { min-height:44px; padding:0 4px;
  text-align:center; }
.px .p3d-deposit .p3d-deposit__net { min-height:58px;
  justify-content:center; border-radius:14px; }
.px .p3d-deposit__pinned { position:sticky; z-index:5;
  bottom:calc(14px + env(safe-area-inset-bottom,0px));
  min-height:52px; width:100%; border-radius:14px;
  font-size:18px; text-transform:uppercase;
  box-shadow:0 -12px 24px rgba(0,0,0,.45); }
.px .p3d-deposit { animation:p3d-deposit-in .28s ease-out; }
@keyframes p3d-deposit-in { from { opacity:0;
  transform:translateY(8px); } }
.px .p3d-deposit__demo:active,
.px .p3d-deposit__ghost:active { transform:scale(.97); }
.px .p3d-deposit__demo, .px .p3d-deposit__ghost {
  transition:transform .14s ease-out; }
@media (prefers-reduced-motion: reduce) {
  .px .p3d-deposit { animation:none; }
  .px .p3d-deposit__demo, .px .p3d-deposit__ghost {
    transition:none; } }
@media (min-width:700px) {
  .px .p3d-deposit__locked { display:grid; align-items:start;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    column-gap:18px; row-gap:12px; }
  .px .p3d-deposit__locked > .p3d-deposit__sec,
  .px .p3d-deposit__locked > .p3d-deposit__note { grid-column:1 / -1; }
  .px .p3d-deposit__demoqr { width:200px; height:200px; }
}

/* Step353 batch5 (FinalDeposit/DepositPay P/L): content
   inset 16 (no outer card), explicit 401+401 columns in
   L/W (amount+pay-with left, coin card+summary right,
   CONTINUE pinned in right column), DEMO box 132x132
   beside the honest exact-amount block, numbered steps. */
.px .p3d-deposit { max-width:none; padding:2px 2px 12px;
  background:transparent; border-radius:0; }
.px .p3d-deposit__locked { opacity:.72; }
.px .p3d-deposit__cols { display:flex;
  flex-direction:column; gap:12px; }
.px .p3d-deposit__col { display:flex;
  flex-direction:column; gap:12px; min-width:0; }
.px .p3d-deposit__demoqr { width:132px; height:132px;
  font-size:16px; border-radius:14px; }
.px .p3d-deposit__exact { display:flex; gap:16px;
  align-items:center; }
.px .p3d-deposit__exact-text { display:flex;
  flex-direction:column; gap:5px; flex:1; min-width:0; }
.px .p3d-deposit__exact-label { font-size:11px;
  letter-spacing:.12em; font-weight:800; opacity:.7; }
.px .p3d-deposit__exact-amount { font-size:34px;
  font-weight:800; line-height:1.05; }
.px .p3d-deposit__exact-note { font-size:12.5px;
  line-height:1.4; opacity:.85; }
.px .p3d-deposit__mark { width:28px; height:28px;
  font-size:13px; font-weight:800; }
.px .p3d-deposit__step { min-height:39px; }
@media (min-width:700px) {
  .px .p3d-deposit__locked { display:block; }
  .px .p3d-deposit__cols { display:grid;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    column-gap:18px; align-items:start; }
  .px .p3d-deposit__pinned.b.l.w { width:calc(50% - 9px);
    align-self:flex-end; box-sizing:border-box; }
  .px .p3d-deposit__demoqr { width:132px; height:132px; }
}

/* Step421D1 (Batch D Deposit/DepositPay P1+P2): compact
   SOON banner (was pushing content down), design-size
   amount box, CONTINUE in flow at the foot of the
   summary column (sticky pinned overlapped the summary
   rows in landscape), quiet preview link instead of a
   second big NEXT SCREEN button, DepositPay fits L. */
.px .p3d-deposit__soon{padding:8px 12px;gap:10px}
.px .p3d-deposit__soon-h{font-size:16px}
.px .p3d-deposit__soon-words{flex-direction:row;align-items:baseline;gap:10px;flex-wrap:wrap}
.px .p3d-deposit__soon-words .t{font-size:12px}
.px .p3d-deposit__amount{min-height:72px}
.px .p3d-deposit__amount input{font-size:34px;font-weight:800;height:auto;background:transparent;border:0;padding:0}
.px .p3d-deposit__pinned{position:static;width:100%;min-height:56px;box-shadow:none}
.px .p3d-deposit__preview-link{align-self:flex-start;min-height:40px;padding:0 2px;background:none;border:0;color:#c6ff5a;font:700 13px/1 "Barlow",sans-serif;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.px .p3d-deposit__col .p3d-deposit__ghost{min-height:44px}
.px .p3d-deposit__foot{display:flex;flex-direction:column;gap:8px}
@media (min-width:700px){.px .p3d-deposit__foot{width:calc(50% - 9px);margin-left:auto}}
@media (orientation:landscape) and (max-height:560px){
.px .p3d-deposit{gap:8px}
.px .p3d-deposit__col{gap:8px}
.px .p3d-deposit__amount{min-height:56px}
.px .p3d-deposit__amount input{font-size:28px}
.px .p3d-deposit__chip{min-height:40px}
.px .p3d-deposit .p3d-deposit__net{min-height:48px}
.px .p3d-deposit__pinned{min-height:50px}
.px .p3d-deposit__demoqr{width:104px;height:104px;font-size:13px}
.px .p3d-deposit__exact{gap:12px}
.px .p3d-deposit__exact-amount{font-size:28px}
.px .p3d-deposit__step{min-height:32px}
.px .p3d-deposit__mark{width:24px;height:24px}
.px .p3d-deposit__addr{padding:10px 12px}
.px .p3d-deposit__soon{padding:8px 12px}
.px .p3d-deposit__row{min-height:30px;padding:4px 2px}
.px .p3d-deposit__note{font-size:12px;line-height:1.35}
.px .p3d-deposit__preview-link{min-height:32px}
.px .p3d-deposit__col .p3d-deposit__ghost{min-height:40px}
.px .p3d-deposit__net-sub{font-size:12px}
}
/* Step421Loop recheck fix (DepositPay landscape): the
   foot (back-to-amount link + BACK TO WALLET) sat below
   the fold and, in the lane rendering, over the balance
   note / step 4. Compact the columns and put the foot
   on one row so step 4, the note and both back actions
   are all in the first fold with no overlap. Money OFF
   copy untouched. */
@media (orientation:landscape) and (max-height:560px){
.px .p3d-deposit{gap:6px}
.px .p3d-deposit__col{gap:6px}
.px .p3d-deposit__soon{padding:6px 10px}
.px .p3d-deposit__demoqr{width:84px;height:84px;
 font-size:12px;padding:8px}
.px .p3d-deposit__exact-amount{font-size:24px}
.px .p3d-deposit__steps{gap:5px}
.px .p3d-deposit__step{min-height:27px;font-size:13px}
.px .p3d-deposit__mark{width:22px;height:22px;
 font-size:11px}
.px .p3d-deposit__addr{padding:8px 10px}
.px .p3d-deposit__col .p3d-deposit__ghost{min-height:36px}
.px .p3d-deposit__note{font-size:11.5px;line-height:1.3;
 margin:0}
.px .p3d-deposit__foot:has(> .p3d-deposit__ghost){flex-direction:row;
 align-items:center;gap:10px;width:100%;margin-left:0}
.px .p3d-deposit__foot:has(> .p3d-deposit__ghost) .p3d-deposit__preview-link{
 flex:1 1 auto;min-height:36px;text-align:left}
.px .p3d-deposit__foot:has(> .p3d-deposit__ghost) .p3d-deposit__ghost{
 flex:1 1 auto;min-height:38px}
}
/* Step426D cycle3 (FinalDepositP/L): amount figure white
   + USDT gold (design), selected preset = lime outline
   on dark (design) not pale filled chip; locked block
   readable (SOON banner carries the honesty, not grey). */
.px .p3d-deposit__locked{opacity:.88}
.px .p3d-deposit__amount input{color:#EEF1E8;-webkit-text-fill-color:#EEF1E8;opacity:1}
.px .p3d-deposit__unit{color:#F7D250;opacity:1;font-size:16px;letter-spacing:.04em}
.px .p3d-deposit__chip{color:#EEF1E8;font-weight:700}
.px .p3d-deposit__chips .p3d-deposit__chip.on,.px .p3d-deposit__chip[aria-pressed="true"]{--k:#C6FF5A;--f:rgba(198,255,90,.10);background:rgba(198,255,90,.10);border:1.5px solid #C6FF5A;color:#EEF1E8;clip-path:none;border-radius:12px}

`;

export function ensureStyle(doc) {
    if (!doc || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(style);
}

export const STAGE_TEXT = Object.freeze({
    OPENING: "Opening your deposit…",
    AWAITING_PAYMENT: "Waiting for your transfer. Send the exact amount on TRC-20.",
    SEEN: "Transfer seen. Waiting for network confirmations…",
    CONFIRMED: "Confirmed. Your balance has been updated.",
    EXPIRED: "This deposit address expired. Open a new one.",
    CANCELLED: "This deposit was cancelled."
});

/** What the status sentence says when the server names no known stage. */
export const STAGE_UNKNOWN_TEXT = "Checking your deposit…";

/**
 * The deposit's progress as steps, from the SERVER's stage and
 * nothing else: the address is ready, the transfer has been seen on
 * the network, the balance has been credited. A step is "done" only
 * once the server's stage is past it - "Credited" is done only at
 * CONFIRMED, which the server reports after a verified provider
 * event credited the ledger. This view never moves a step itself,
 * and shows no time, confirmation count or transaction link it was
 * not given. An expired or cancelled deposit stops the list.
 *
 * @param {string} stage - the server's stage.
 * @returns {Array<{id: string, state: string, text: string}>}
 *   state is "done", "current", "todo" or "stopped".
 */
export function depositSteps(stage) {
    const step = (id, state, text) => ({ id, state, text });
    switch (stage) {
        case "OPENING": return [
            step("ADDRESS", "current", "Opening your deposit address"),
            step("SEEN", "todo", "Transfer seen on the network"),
            step("CREDITED", "todo", "Credited to your balance")
        ];
        case "AWAITING_PAYMENT": return [
            step("ADDRESS", "done", "Address ready"),
            step("SEEN", "current", "Waiting for your transfer"),
            step("CREDITED", "todo", "Credited to your balance")
        ];
        case "SEEN": return [
            step("ADDRESS", "done", "Address ready"),
            step("SEEN", "done", "Transfer seen on the network"),
            step("CREDITED", "current", "Waiting for network confirmations")
        ];
        case "CONFIRMED": return [
            step("ADDRESS", "done", "Address ready"),
            step("SEEN", "done", "Transfer seen on the network"),
            step("CREDITED", "done", "Credited to your balance")
        ];
        case "EXPIRED": return [
            step("ADDRESS", "done", "Address opened"),
            step("END", "stopped", "Address expired")
        ];
        case "CANCELLED": return [
            step("ADDRESS", "done", "Address opened"),
            step("END", "stopped", "Deposit cancelled")
        ];
        default: return [];
    }
}

const LIMIT_WORDS = Object.freeze({
    DAY: { used: "today", resets: "at 00:00 UTC" },
    WEEK: { used: "this week", resets: "on Monday at 00:00 UTC" },
    MONTH: { used: "this month", resets: "on the 1st at 00:00 UTC" }
});

/**
 * The player's own deposit limit stopped this one. Says it in the
 * server's figures - what is left in the window and when it resets -
 * or, if they did not come back in the documented shape, says only
 * that the limit was reached. Never works out a figure itself.
 */
export function limitText(limit) {
    const ok = (v) => Number.isSafeInteger(v) && v >= 0;
    const words = limit && LIMIT_WORDS[limit.period];
    if (!words || !ok(limit.limitUnits) || !ok(limit.usedUnits) ||
        !ok(limit.remainingUnits)) {
        return "That would go over your deposit limit.";
    }
    return limit.remainingUnits > 0
        ? `That would go over your deposit limit: you can deposit up to ` +
          `${formatUsdt(limit.remainingUnits)} more ${words.used}. ` +
          `It resets ${words.resets}.`
        : `You've reached your deposit limit ${words.used} ` +
          `(${formatUsdt(limit.limitUnits)}). It resets ${words.resets}.`;
}

export default class DepositView {

    constructor(options = {}) {
        this.doc = options.doc || (typeof document !== "undefined" ? document : null);
        this.client = options.client || null;
        this.onBack = options.onBack || null;
        this.onCredited = options.onCredited || null;
        this.minUsdt = options.minUsdt ?? DEPOSIT_MIN_USDT;
        this.pollMs = options.pollMs ?? POLL_MS;
        this.setTimer = options.setTimer || ((fn, ms) => setTimeout(fn, ms));
        this.clearTimer = options.clearTimer || ((id) => clearTimeout(id));
        this.element = null;
        this.deposit = null;
        this.stage = null;
        this._timer = null;
        // A caller that knows how much is missing (the lobby, when a
        // venue costs more than the balance) can open the form with
        // that amount, never below the minimum. Whole USDT, rounded up.
        this._amountUsdt = Number.isSafeInteger(options.suggestedUnits) &&
            options.suggestedUnits > 0
            ? Math.max(this.minUsdt, Math.ceil(options.suggestedUnits / 1_000_000))
            // Step496 (FinalDepositP): design amount is 20
            // with presets 10/20/50/100, not 25/10/25/50/100.
            : 20;
        this.note = typeof options.note === "string" ? options.note : null;
        // DESIGN ONLY (deposits off): see the header. The demo
        // top-up is the caller's existing demo gateway, or absent.
        this.designOnly = options.designOnly === true;
        // Step506: sandbox test deposit - labelled SANDBOX
        // on the form and address screens; test funds only.
        this.sandbox = options.sandbox === true &&
            !this.designOnly;
        this.onDemoTopup = options.onDemoTopup || null;
        // Step353 batch5: page title follows design step
        // (Deposit / Send USDT SOON) in the wallet shell.
        this.onDesignStep = options.onDesignStep || null;
        // Test seam for the QR chunk loader (Step 273); the
        // default is the dynamic import in _qrCode().
        this.qrLoader = options.qrLoader || null;
        this._qrPromise = null;
        this._qrPaint = null;
        this._designStep = 1;
        this._designAmt = 20;
    }

    _el(tag, className, text) {
        const n = this.doc.createElement(tag);
        if (className) n.className = className;
        if (text !== undefined) n.textContent = text;
        return n;
    }

    mount(parent) {
        ensureStyle(this.doc);
        this.element = this._el("section", "cut pad c p3d-deposit");
        this.element.setAttribute("aria-label",
            this.sandbox ? "Sandbox test deposit USDT"
                : "Deposit USDT");
        if (parent) parent.appendChild(this.element);
        if (this.designOnly) this.renderDesign();
        else this.renderForm();
        return this.element;
    }

    _sandboxBanner() {
        const banner = this._el("div",
            "p3d-deposit__soon");
        banner.setAttribute("role", "note");
        banner.setAttribute("data-surface",
            "deposit-sandbox");
        const words = this._el("span",
            "p3d-deposit__soon-words");
        words.append(
            this._el("span", "p3d-deposit__soon-h",
                "SANDBOX"),
            this._el("span", "t sm",
                "Sandbox test deposit only. Test funds " +
                "have no cash value, payouts and real " +
                "money are off. Do not send real crypto " +
                "to a sandbox address."));
        banner.appendChild(words);
        return banner;
    }

    // ---- step 1: amount ----
    renderForm(error = null) {
        const root = this.element;
        root.replaceChildren();
        root.appendChild(this._el("h2", "h p3d-deposit__title",
            this.sandbox
                ? "Sandbox test deposit USDT · TRC-20"
                : "Deposit USDT · TRC-20"));
        if (this.sandbox) {
            root.appendChild(this._sandboxBanner());
        }
        if (this.note) {
            root.appendChild(this._el("p", "t sm m p3d-deposit__note", this.note));
        }

        // Built first so the amount controls can keep its label in
        // step with what they hold; appended after the note below.
        const go = this._el("button", "b l w p3d-deposit__primary", this.ctaText());
        go.type = "button";
        go.addEventListener("click", () => this.open(go));

        const box = this._el("div", "r p3d-deposit__amount");
        const input = this._el("input", "in");
        input.type = "text";
        input.inputMode = "decimal";
        input.value = Number.isFinite(this._amountUsdt) ? String(this._amountUsdt) : "";
        input.setAttribute("aria-label", "Amount in USDT");
        // Step345 item9: tie the amount box to the form error.
        input.setAttribute("aria-invalid",
            error ? "true" : "false");
        if (error) {
            input.setAttribute("aria-describedby",
                "p3d-deposit-error");
        }
        input.addEventListener("input", () => {
            const v = Number(input.value);
            // Something that is not a number clears the amount
            // rather than leaving the last good one in force: the
            // button would otherwise offer an address for a figure
            // the box no longer shows.
            this._amountUsdt = Number.isFinite(v) ? v : NaN;
            for (const chip of chips.children) {
                chip.setAttribute("aria-pressed", String(Number(chip.dataset.v) === v));
                chip.className = "p3d-deposit__chip" + (Number(chip.dataset.v) === v ? " on" : "");
            }
            go.textContent = this.ctaText();
        });
        box.append(input, this._el("span", "lb p3d-deposit__unit", "USDT"));
        root.appendChild(box);

        const chips = this._el("div", "sg p3d-deposit__chips");
        for (const v of [10, 20, 50, 100]) {
            const chip = this._el("button", "p3d-deposit__chip", `${v}`);
            chip.type = "button";
            chip.dataset.v = String(v);
            chip.setAttribute("aria-pressed", String(v === this._amountUsdt));
            if (v === this._amountUsdt) chip.className += " on";
            chip.addEventListener("click", () => {
                this._amountUsdt = v;
                input.value = String(v);
                for (const c of chips.children) { c.setAttribute("aria-pressed", String(c === chip)); c.className = "p3d-deposit__chip" + (c === chip ? " on" : ""); }
                go.textContent = this.ctaText();
            });
            chips.appendChild(chip);
        }
        root.appendChild(chips);

        root.appendChild(this._el("p", "t sm m p3d-deposit__note",
            `Minimum ${this.minUsdt} USDT. Send USDT on the Tron network (TRC-20) only; `
            + "coins sent on another network cannot be recovered. "
            + "Your balance updates after the network confirms the transfer."));

        if (error) {
            const errorEl = this._el("p",
                "t sm p3d-deposit__error", error);
            errorEl.setAttribute("id", "p3d-deposit-error");
            errorEl.setAttribute("role", "alert");
            root.appendChild(errorEl);
        }

        root.appendChild(go);

        const back = this._el("button", "b q p3d-deposit__ghost", "Back");
        back.type = "button";
        back.addEventListener("click", () => this._back());
        root.appendChild(back);
    }

    /**
     * The amount the form would ask for, in smallest units, or null
     * when it holds nothing that can be asked for (not a number, or
     * under the minimum). The one place both the button's label and
     * the request read it from, so they cannot disagree.
     */
    _requestUnits() {
        const usdt = Number(this._amountUsdt);
        if (!Number.isFinite(usdt) || usdt < this.minUsdt) return null;
        return Math.round(usdt * UNITS_PER_USDT);
    }

    /**
     * The primary button names the amount it opens an address for:
     * "GET ADDRESS FOR 20 USDT". Without a valid amount it says what
     * it does and the tap explains the minimum.
     */
    ctaText() {
        const units = this._requestUnits();
        return units === null
            ? "GET DEPOSIT ADDRESS"
            : `GET ADDRESS FOR ${formatUsdt(units)}`;
    }

    async open(button) {
        // Design only: refuse before the client is ever touched.
        if (this.designOnly) return null;
        const units = this._requestUnits();
        if (units === null) {
            return this.renderForm(`Enter at least ${this.minUsdt} USDT.`);
        }
        if (button) { button.disabled = true; button.textContent = "OPENING…"; }

        const result = this.client && typeof this.client.createDeposit === "function"
            ? await this.client.createDeposit(units)
            : { ok: false, reason: "NO_CLIENT" };

        if (!result.ok) {
            return this.renderForm(this._explain(result.reason, result));
        }
        this.deposit = result.deposit;
        this.stage = "AWAITING_PAYMENT";
        await this.renderAddress();
        this._schedulePoll();
    }

    _explain(reason, result = null) {
        switch (reason) {
            case "DEPOSIT_LIMIT_REACHED": return limitText(result && result.body && result.body.limit);
            case "DEPOSITS_UNAVAILABLE": return "Deposits are not available right now.";
            // The server has no deposit network configured (staging
            // before its payment keys are in). Refused before any
            // deposit record is made, so there is nothing to undo.
            case "NETWORK_UNSUPPORTED": return "Deposits aren't turned on for this server yet.";
            case "COMPLIANCE_NOT_AVAILABLE": return "Deposits are not available for your account yet.";
            case "RATE_LIMITED": return "Too many deposit requests. Try again in a few minutes.";
            case "TOO_MANY_ACTIVE_INTENTS": return "You already have open deposit addresses. Use one of those first.";
            case "PROVIDER_REFUSED": return "The payment provider refused to open a deposit. Try again shortly.";
            case "PROVIDER_INDETERMINATE": return "We couldn't confirm the deposit was opened. Please try again.";
            case "NETWORK": return "Can't reach the server. Check your connection.";
            // Step345 FormErrors: no raw reason code in copy.
            default: return "Couldn't open a deposit. " +
                "Try again in a moment.";
        }
    }

    // Step 273: the QR renderer, loaded on first address
    // render (see the import note at the top). A failed chunk
    // load is not cached, so the next address render retries.
    _qrCode() {
        if (!this._qrPromise) {
            const load = this.qrLoader
                ? this.qrLoader()
                : import("qrcode").then((m) => m.default || m);
            this._qrPromise = Promise.resolve(load)
                .catch((error) => {
                    this._qrPromise = null;
                    throw error;
                });
        }
        return this._qrPromise;
    }

    // Paints the QR into its box, or says honestly that it is
    // unavailable. Never throws and never gates the address:
    // renderAddress() has already shown the address text and
    // the copy button before this starts.
    async _paintQr(qrBox, canvas, address) {
        try {
            const QRCode = await this._qrCode();
            await QRCode.toCanvas(canvas, address, { width: 200, margin: 1 });
        } catch {
            qrBox.replaceChildren(this._el("span", "", "QR unavailable"));
        }
    }

    // ---- step 2: address + status ----
    async renderAddress() {
        const root = this.element;
        const d = this.deposit;
        root.replaceChildren();
        root.appendChild(this._el("h2", "h p3d-deposit__title",
            this.sandbox
                ? "SANDBOX - send test funds exactly"
                : "Send exactly"));
        if (this.sandbox) {
            root.appendChild(this._sandboxBanner());
        }
        // payAmount is the provider's figure as a string ("25.0");
        // without it, the intent's own amount (formatUsdt already
        // says "USDT" - this used to print "25 USDT USDT").
        root.appendChild(this._el("div", "h go p3d-wallet__total",
            d.payAmount ? `${d.payAmount} USDT` : formatUsdt(d.amount)));

        const qrBox = this._el("div", "p3d-deposit__qr");
        const canvas = this._el("canvas");
        qrBox.appendChild(canvas);
        root.appendChild(qrBox);

        const addr = this._el("div", "cut pad t sm p3d-deposit__addr", d.payAddress);
        addr.setAttribute("aria-label", "Deposit address");
        root.appendChild(addr);

        const actions = this._el("div", "gd2 p3d-deposit__actions");
        const copy = this._el("button", "b q w p3d-deposit__ghost", "Copy address");
        copy.type = "button";
        copy.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(d.payAddress);
                copy.textContent = "Copied";
                this.setTimer(() => { copy.textContent = "Copy address"; }, 1500);
            } catch { copy.textContent = "SELECT & COPY"; }
        });
        const fresh = this._el("button", "b q w p3d-deposit__ghost", "New amount");
        fresh.type = "button";
        fresh.addEventListener("click", () => { this._stopPoll(); this.renderForm(); });
        actions.append(copy, fresh);
        root.appendChild(actions);

        for (const [k, v] of [
            ["Network", "USDT · Tron (TRC-20)"],
            ["Reference", d.reference],
            ["Expires", d.expiresAt ? new Date(d.expiresAt).toLocaleTimeString() : "—"]
        ]) {
            const row = this._el("div", "kv p3d-deposit__row");
            row.append(this._el("span", "", k), this._el("span", "", v));
            root.appendChild(row);
        }

        // Where the deposit is, as the server reports it: the steps,
        // then one sentence in a live region for screen readers.
        const status = this._el("section", "cut pad c p3d-deposit__status");
        status.setAttribute("aria-label", "Deposit status");
        status.appendChild(this._el("div", "lb p3d-deposit__status-title", "Status"));
        this._stepsEl = this._el("ol", "p3d-deposit__steps");
        status.appendChild(this._stepsEl);
        this._stageEl = this._el("div", "p3d-deposit__stage");
        this._stageEl.setAttribute("role", "status");
        this._stageEl.append(this._el("span", "p3d-deposit__dot"), this._el("span", "", ""));
        status.appendChild(this._stageEl);
        root.appendChild(status);
        this._paintStage();

        const back = this._el("button", "b q p3d-deposit__ghost", "Back to wallet");
        back.type = "button";
        back.addEventListener("click", () => this._back());
        root.appendChild(back);

        // Step 273: the QR chunk loads last and detached - the
        // address, copy button, status and polling are already
        // live above, so a slow or failed QR load can never
        // block or hide the address itself.
        this._qrPaint = this._paintQr(qrBox, canvas, d.payAddress);
    }

    _paintStage() {
        if (!this._stageEl) return;
        // A stage this view does not know is never printed as it
        // came: the sentence says only that it is checking.
        const text = Object.prototype.hasOwnProperty.call(STAGE_TEXT, this.stage)
            ? STAGE_TEXT[this.stage]
            : STAGE_UNKNOWN_TEXT;
        this._stageEl.lastChild.textContent = text;
        if (this._stepsEl) {
            this._stepsEl.replaceChildren(...depositSteps(this.stage).map((s) => {
                const item = this._el("li", `p3d-deposit__step p3d-deposit__step--${s.state}`);
                item.setAttribute("data-step", s.id);
                if (s.state === "current") item.setAttribute("aria-current", "step");
                item.append(
                    this._el("span", "p3d-deposit__mark"),
                    this._el("span", "p3d-deposit__step-text", s.text));
                return item;
            }));
        }
        this._stageEl.classList.toggle("p3d-deposit__stage--ok", this.stage === "CONFIRMED");
        this._stageEl.classList.toggle("p3d-deposit__stage--bad",
            this.stage === "EXPIRED" || this.stage === "CANCELLED");
    }

    _schedulePoll() {
        this._stopPoll();
        this._timer = this.setTimer(() => this.poll(), this.pollMs);
    }

    _stopPoll() {
        if (this._timer !== null) { this.clearTimer(this._timer); this._timer = null; }
    }

    async poll() {
        if (this.designOnly) return;
        if (!this.deposit || !this.client || typeof this.client.getDeposit !== "function") return;
        const result = await this.client.getDeposit(this.deposit.intentId);
        if (result.ok && result.deposit && result.deposit.stage) {
            const previous = this.stage;
            this.stage = result.deposit.stage;
            this._paintStage();
            if (this.stage === "CONFIRMED") {
                this._stopPoll();
                if (previous !== "CONFIRMED" && typeof this.onCredited === "function") this.onCredited();
                return;
            }
            if (this.stage === "EXPIRED" || this.stage === "CANCELLED") { this._stopPoll(); return; }
        }
        this._schedulePoll();
    }

    // ---- design-only screens (prototype W1/W2, locked) ----
    _soonBanner() {
        const banner = this._el("div", "p3d-deposit__soon");
        banner.setAttribute("role", "note");
        banner.setAttribute("data-surface", "deposit-soon");
        const words = this._el("span", "p3d-deposit__soon-words");
        words.append(
            this._el("span", "p3d-deposit__soon-h", "Deposit soon"),
            this._el("span", "t sm",
                "Design only. Real deposits are off, so nothing on " +
                "this screen can be used yet."));
        banner.appendChild(words);
        if (typeof this.onDemoTopup === "function") {
            const demo = this._el("button", "p3d-deposit__demo",
                "Demo top-up \u00b7 DEMO");
            demo.type = "button";
            demo.setAttribute("data-surface", "demo-topup");
            demo.setAttribute("aria-label",
                "Demo top-up, no real money");
            demo.addEventListener("click", async () => {
                if (demo.disabled) return;
                demo.disabled = true;
                try { await this.onDemoTopup(); }
                finally { demo.disabled = false; }
            });
            banner.appendChild(demo);
            this.demoButton = demo;
        }
        return banner;
    }

    _locked(children) {
        const box = this._el("div", "p3d-deposit__locked");
        box.setAttribute("aria-disabled", "true");
        for (const child of children) box.appendChild(child);
        return box;
    }

    _designButton(className, text) {
        const b = this._el("button", className, text);
        b.type = "button";
        b.disabled = true;
        b.setAttribute("aria-disabled", "true");
        return b;
    }

    renderDesign() {
        if (this._designStep === 2) return this._renderDesignSend();
        const root = this.element;
        root.replaceChildren();
        root.appendChild(this._el("h2", "h p3d-deposit__title",
            "Deposit"));
        if (this.note) {
            root.appendChild(this._el("p", "t sm m p3d-deposit__note", this.note));
        }
        root.appendChild(this._soonBanner());
        if (typeof this.onDesignStep === "function") {
            this.onDesignStep(1);
        }

        // FinalDeposit order: AMOUNT first, then PAY WITH.
        // Every control stays disabled and PAY WITH names
        // no rail (see DESIGN_NETWORKS note above).
        const locked = [];
        locked.push(this._el("h3", "p3d-deposit__sec", "Amount"));
        const amountBox = this._el("div",
            "r p3d-deposit__amount");
        const amountInput = this._el("input", "in");
        amountInput.type = "text";
        amountInput.value = String(this._designAmt);
        amountInput.inputMode = "decimal";
        amountInput.disabled = true;
        amountInput.setAttribute("aria-label",
            "Amount in USDT");
        amountInput.setAttribute("aria-disabled", "true");
        amountBox.append(amountInput,
            this._el("span", "lb p3d-deposit__unit", "USDT"));
        locked.push(amountBox);
        const chips = this._el("div", "sg p3d-deposit__chips");
        for (const v of [10, 20, 50, 100]) {
            const chip = this._designButton("p3d-deposit__chip" +
                (v === this._designAmt ? " on" : ""), `${v}`);
            chip.setAttribute("aria-pressed", String(v === this._designAmt));
            chips.appendChild(chip);
        }
        locked.push(chips);

        locked.push(this._el("h3", "p3d-deposit__sec", "Pay with"));
        const payWith = this._designButton(
            "p3d-deposit__net", "");
        payWith.append(
            this._el("span", "p3d-deposit__net-name",
                "Coins and networks are not decided yet"),
            this._el("span", "p3d-deposit__net-sub",
                "When deposits open, the coins and " +
                "networks we support will be listed here. " +
                "Nothing can be sent yet."));
        locked.push(payWith);
        // Step353 batch5: no fee rows while deposits are
        // OFF - a fee claim with no rail is invented.
        for (const [k, v] of [
            ["You send", `${this._designAmt} USDT`],
            ["Minimum", `${this.minUsdt} USDT`]
        ]) {
            const row = this._el("div", "kv p3d-deposit__row");
            row.append(this._el("span", "", k), this._el("span", "", v));
            locked.push(row);
        }
        locked.push(this._el("p", "t sm m p3d-deposit__note",
            "Credited only after our server sees the confirmations " +
            "on chain. Never sooner."));
        // Step353 batch5: explicit columns - amount +
        // pay-with label left, coin card + summary right
        // (401+401 in L, stacked in P in design order).
        const cols = this._el("div", "p3d-deposit__cols");
        const leftCol = this._el("div", "p3d-deposit__col");
        const rightCol = this._el("div", "p3d-deposit__col");
        locked.forEach((node, i) => {
            (i <= 3 ? leftCol : rightCol).appendChild(node);
        });
        cols.append(leftCol, rightCol);
        root.appendChild(this._locked([cols]));
        // Step421D1: CONTINUE sits in flow at the foot of
        // the summary column (design L right column, P
        // under the summary) - the sticky pin overlapped
        // the summary rows in landscape. While deposits
        // are OFF it reads SOON and stays disabled.
        const pinned = this._designButton(
            "b l w p3d-deposit__primary p3d-deposit__pinned",
            "Continue \u00b7 SOON");
        pinned.setAttribute("data-surface", "deposit-continue-soon");
        const foot = this._el("div", "p3d-deposit__foot");
        foot.appendChild(pinned);
        root.appendChild(foot);

        // Design preview only: stepping between the two locked
        // screens is not a payment action. Quiet link, not
        // a second big button (design has none).
        const next = this._el("button",
            "p3d-deposit__preview-link",
            "Preview: send and track \u203a");
        next.type = "button";
        next.setAttribute("data-surface", "design-next");
        next.addEventListener("click", () => {
            this._designStep = 2;
            this.renderDesign();
        });
        foot.appendChild(next);
        foot.appendChild(this._designBack());
    }

    _renderDesignSend() {
        const root = this.element;
        root.replaceChildren();
        // Step353 batch5 (FinalDepositPay): design title
        // is "Send USDT"; while OFF it reads SOON and the
        // exact-amount block is honest - no amount, coin,
        // network, QR or real address is promised.
        root.appendChild(this._el("h2", "h p3d-deposit__title",
            "Send USDT \u00b7 SOON"));
        if (typeof this.onDesignStep === "function") {
            this.onDesignStep(2);
        }
        root.appendChild(this._soonBanner());

        const cols = this._el("div", "p3d-deposit__cols");
        const leftCol = this._el("div", "p3d-deposit__col");
        const rightCol = this._el("div", "p3d-deposit__col");
        cols.append(leftCol, rightCol);

        const exact = this._el("div", "p3d-deposit__exact");
        const qr = this._el("div", "p3d-deposit__demoqr",
            "DEMO - DO NOT SEND");
        qr.setAttribute("aria-label",
            "Demo placeholder, not a QR code and not a real address");
        const exactText = this._el("div",
            "p3d-deposit__exact-text");
        exactText.append(
            this._el("span", "p3d-deposit__exact-label",
                "SEND EXACTLY"),
            this._el("span", "p3d-deposit__exact-amount",
                "Not yet"),
            this._el("span", "p3d-deposit__exact-note",
                "Deposits are off. No coin, network or " +
                "amount has been decided \u2014 do not " +
                "send anything."));
        exact.append(qr, exactText);
        leftCol.appendChild(exact);
        leftCol.appendChild(this._el("h3",
            "p3d-deposit__sec", "To this address"));
        const addr = this._el("div", "cut pad t sm p3d-deposit__addr",
            DESIGN_ADDRESS);
        addr.setAttribute("aria-label", "Demo address, not a real address");
        leftCol.appendChild(addr);
        leftCol.appendChild(this._designButton(
            "b q w p3d-deposit__ghost", "Copy address"));
        leftCol.appendChild(this._el("p", "t sm m p3d-deposit__note",
            "Demo address. There is no real address yet, and " +
            "nothing should be sent anywhere."));

        rightCol.appendChild(this._el("h3",
            "p3d-deposit__sec", "Track it"));
        const steps = this._el("ol", "p3d-deposit__steps");
        const stepRows = [
            ["current", "Waiting for your payment",
                "No address is live yet"],
            ["todo", "Seen on the network", ""],
            ["todo", "Confirmed", ""],
            ["todo", "Added to your balance", ""]
        ];
        stepRows.forEach(([state, text, sub], i) => {
            const item = this._el("li",
                `p3d-deposit__step p3d-deposit__step--${state}`);
            const words = this._el("span",
                "p3d-deposit__exact-text");
            words.appendChild(this._el("span",
                "p3d-deposit__step-text", text));
            if (sub) {
                words.appendChild(this._el("span",
                    "p3d-deposit__exact-note", sub));
            }
            item.append(
                this._el("span", "p3d-deposit__mark",
                    `${i + 1}`),
                words);
            steps.appendChild(item);
        });
        rightCol.appendChild(steps);
        rightCol.appendChild(this._el("p", "t sm m p3d-deposit__note",
            "Your balance changes only at step 4, when the " +
            "server has confirmed the payment. This screen " +
            "never marks money as arrived on its own."));
        root.appendChild(this._locked([cols]));

        const prev = this._el("button",
            "p3d-deposit__preview-link",
            "\u2039 Back to amount and pay with");
        prev.type = "button";
        prev.setAttribute("data-surface", "design-prev");
        prev.addEventListener("click", () => {
            this._designStep = 1;
            this.renderDesign();
        });
        const foot = this._el("div", "p3d-deposit__foot");
        foot.append(prev, this._designBack());
        root.appendChild(foot);
    }

    _designBack() {
        const back = this._el("button", "b q p3d-deposit__ghost",
            "Back to wallet");
        back.type = "button";
        back.addEventListener("click", () => this._back());
        return back;
    }

    _back() {
        this._stopPoll();
        if (typeof this.onBack === "function") this.onBack();
    }

    destroy() {
        this._stopPoll();
        if (this.element && this.element.parentNode) this.element.parentNode.removeChild(this.element);
        this.element = null;
    }
}
