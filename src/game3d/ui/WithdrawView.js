// ============================================================
// WITHDRAW VIEW - USDT on TRON, the manual payout rail
// ============================================================
//
// Presentation and input only. What this view sends:
//   - a payout address (validated by the server's TRON validator)
//   - an amount in integer units and the chosen destination id
//   - an idempotency key, so a double tap cannot reserve twice
//
// Wave 27 Group C (merged prototype W3): DESIGN-ONLY mode.
// While the server says payouts are off, WalletPanel opens this
// view with designOnly:true - the withdraw screen under a
// WITHDRAW SOON banner, every control disabled, the address box
// empty and locked. In this mode refresh/submit/addAddress/
// cancel refuse before touching the client: no destination is
// saved and no withdrawal is requested. The balance shown is
// still the server's real figure (or a dash), never invented;
// the network fee is not invented either.
//
// What it never does: compute a balance, decide a request is
// paid, or show "sent" before the server says PAID. A request is
// RESERVED (funds locked) until an operator sends it and records
// the transaction hash; this view shows that state honestly and
// lets the player cancel while it is still RESERVED.

import { formatUsdt, UNITS_PER_USDT } from "../../shared/money.js";
import { ensureStyle } from "./designTokens.js";
import { formatDesignUnits } from "./trustShared.js";

export const WITHDRAW_MIN_USDT = 10;
export const STYLE_ID = "p3d-withdraw";

const CSS = `
.p3d-withdraw { display:flex; flex-direction:column; gap:14px; padding:16px;
  padding-bottom:calc(16px + env(safe-area-inset-bottom,0px)); color:var(--arena-text,#e8e6e3); }
.p3d-withdraw__title { font-size:13px; letter-spacing:.14em; text-transform:uppercase; opacity:.66; margin:0; }
.p3d-withdraw__field { display:flex; align-items:center; gap:10px; border:1px solid rgba(255,255,255,.12);
  border-radius:12px; padding:0 12px; background:rgba(0,0,0,.35); }
.p3d-withdraw__field input { flex:1; min-width:0; background:transparent; border:0; color:inherit;
  font-size:16px; padding:13px 0; outline:none; }
.p3d-withdraw__field--amount input { font-size:28px; font-weight:700; }
.p3d-withdraw__unit { font-weight:700; opacity:.7; }
.p3d-withdraw__addr { font-family:var(--arena-font-mono,ui-monospace,monospace); font-size:13px; overflow-wrap:anywhere; }
.p3d-withdraw__dest { display:flex; align-items:center; gap:10px; padding:10px 12px; border-radius:12px;
  border:1px solid rgba(255,255,255,.12); background:rgba(0,0,0,.3); cursor:pointer; text-align:left; color:inherit; font:inherit; width:100%; }
.p3d-withdraw__dest[aria-pressed="true"] { border-color:var(--arena-lime,#C6FF5A); background:rgba(198,255,90,.08); }
.p3d-withdraw__note { font-size:12px; opacity:.7; line-height:1.45; margin:0; }
.p3d-withdraw__error { font-size:13px; color:#ff8a85; margin:0; }
.p3d-withdraw__ok { font-size:13px; color:var(--arena-lime,#C6FF5A); margin:0; }
.p3d-withdraw__gate { display:flex; flex-direction:column; gap:10px; padding:12px 14px; border-radius:12px;
  border:1px solid rgba(255,177,61,.35); background:rgba(255,177,61,.06); }
.p3d-withdraw__gate-text { font-size:13px; line-height:1.45; color:#FFD69A; margin:0; }
.p3d-withdraw__primary { min-height:52px; border-radius:12px; border:0; font:inherit; font-weight:800;
  letter-spacing:.06em; text-transform:uppercase; cursor:pointer;
  background:linear-gradient(180deg,var(--arena-lime,#C6FF5A),var(--arena-lime-2,#9BE22D)); color:#0B0F05; }
.p3d-withdraw__primary[disabled] { opacity:.5; cursor:default; }
/* Step385D disabled SOON: token muted, radius-bar. */
.px .p3d-withdraw__primary[disabled] { opacity:.55; filter:saturate(.35); border-radius:14px; }
.p3d-withdraw__secondary { min-height:44px; border-radius:12px; border:1px solid rgba(255,255,255,.16);
  background:transparent; color:inherit; font:inherit; font-weight:700; cursor:pointer; }
.p3d-withdraw__list { display:flex; flex-direction:column; gap:8px; }
.p3d-withdraw__item { display:flex; justify-content:space-between; align-items:center; gap:10px; padding:10px 12px;
  border-radius:12px; border:1px solid rgba(255,255,255,.08); background:rgba(0,0,0,.3); font-size:13px; }
.p3d-withdraw__status { font:700 10px/1 var(--arena-font-body,system-ui); letter-spacing:.12em; padding:4px 8px; border-radius:999px;
  border:1px solid rgba(255,255,255,.2); }
.p3d-withdraw__status--PAID { color:var(--arena-lime,#C6FF5A); border-color:rgba(198,255,90,.4); }
.p3d-withdraw__status--FAILED, .p3d-withdraw__status--CANCELLED { color:#ff8a85; border-color:rgba(255,138,133,.4); }
.p3d-withdraw__soon { position:sticky; top:0; z-index:6; display:flex; align-items:center; gap:12px;
  padding:12px 14px; border:1px solid rgba(247,210,80,.55);
  background:linear-gradient(90deg,rgba(247,210,80,.18),rgba(247,210,80,.06));
  clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px); }
.p3d-withdraw__soon-words { flex:1; min-width:0; display:flex; flex-direction:column; gap:3px; }
.p3d-withdraw__soon-h { font:800 20px/1 var(--arena-font-display,system-ui,sans-serif);
  letter-spacing:.03em; text-transform:uppercase; }
.p3d-withdraw__locked { display:flex; flex-direction:column; gap:14px;
  opacity:.55; filter:saturate(.6); pointer-events:none; }
.p3d-withdraw__chips { display:flex; gap:8px; flex-wrap:wrap; }
.p3d-withdraw .p3d-withdraw__chip { min-height:44px; padding:0 16px; }
.p3d-withdraw__row > span { min-width:0; overflow-wrap:anywhere; }
.p3d-withdraw__row > span:first-child { padding-left:2px; }
/* Step 287 (2026-12-22): the chip base rule below lost its
   selector, so the sheet did not parse and browsers dropped
   these declarations (and the --on rule after them) by error
   recovery. Selector restored in the same double-class form
   as the min-height rule above, so it beats the proto
   theme's .px button reset; --on takes the same form so the
   selected chip's lime border/text still win over the base. */
.p3d-withdraw .p3d-withdraw__chip { border:1px solid rgba(255,255,255,.16);
  background:transparent; color:inherit; font:800 14px/1 var(--arena-font-display,system-ui,sans-serif);
  clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px); }
.p3d-withdraw .p3d-withdraw__chip--on { border-color:var(--arena-lime,#C6FF5A); color:var(--arena-lime,#C6FF5A); }
.p3d-withdraw__row { display:flex; justify-content:space-between; gap:10px; font-size:14px;
  padding:8px 0; border-bottom:1px solid rgba(255,255,255,.08); }
.p3d-withdraw__steps { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:10px; }
.p3d-withdraw__step { display:flex; gap:10px; align-items:flex-start; font-size:14px; }
.p3d-withdraw__step-n { flex:none; width:26px; height:26px; display:grid; place-items:center;
  border:1px solid rgba(255,255,255,.2); font:800 13px/1 var(--arena-font-display,system-ui,sans-serif);
  color:rgba(237,239,232,.66);
  clip-path:polygon(6px 0,100% 0,100% calc(100% - 6px),calc(100% - 6px) 100%,0 100%,0 6px); }
.p3d-withdraw__step-words { display:flex; flex-direction:column; gap:2px; }
.p3d-withdraw__status--RESERVED, .p3d-withdraw__status--REVIEW_REQUIRED,
.p3d-withdraw__status--SUBMITTING, .p3d-withdraw__status--SUBMITTED { color:var(--arena-gold,#F7D250); border-color:rgba(247,210,80,.4); }

/* Step328 BatchE: capped, two-column landscape/wide like
   FinalWithdrawL; rounded green, no chamfer. SOON lock and
   disabled controls unchanged (deliberate). */
.px .p3d-withdraw { width:100%; max-width:1060px; margin:0 auto;
  gap:12px; border-radius:18px;
  background:linear-gradient(180deg,#161f16,#0d120d); }
.px .p3d-withdraw__soon { clip-path:none; border-radius:14px; }
.px .p3d-withdraw .p3d-withdraw__chip { clip-path:none;
  border-radius:12px; }
.px .p3d-withdraw__field, .px .p3d-withdraw__item,
.px .p3d-withdraw__dest, .px .p3d-withdraw__gate {
  border-radius:14px; background:#0d120d; }
.px .p3d-withdraw__title { font-size:20px; opacity:1; }
.px .p3d-withdraw__step-n { clip-path:none; border-radius:9px; }
/* Step340 batch5A (FinalWithdrawP/L): section labels
   11px, amount box ~64px, preset chips one equal row,
   main button pinned 14px above the bottom (design
   REVIEW WITHDRAWAL y778-830 P / y328-380 L). */
.px .p3d-withdraw__locked .p3d-withdraw__title {
  font-size:11px; letter-spacing:.12em; opacity:.66; }
.px .p3d-withdraw__field--amount { min-height:64px; }
.px .p3d-withdraw__chips { display:grid; gap:8px;
  grid-template-columns:repeat(4,minmax(0,1fr)); }
.px .p3d-withdraw .p3d-withdraw__chip { min-height:44px;
  padding:0 4px; text-align:center; }
.px .p3d-withdraw__pinned { position:sticky; z-index:5;
  bottom:calc(14px + env(safe-area-inset-bottom,0px));
  min-height:52px; width:100%; border-radius:14px;
  font-size:18px; text-transform:uppercase;
  box-shadow:0 -12px 24px rgba(0,0,0,.45); }
.px .p3d-withdraw { animation:p3d-withdraw-in .28s ease-out; }
@keyframes p3d-withdraw-in { from { opacity:0;
  transform:translateY(8px); } }
.px .p3d-withdraw__secondary:active { transform:scale(.97); }
.px .p3d-withdraw__secondary {
  transition:transform .14s ease-out; }
@media (prefers-reduced-motion: reduce) {
  .px .p3d-withdraw { animation:none; }
  .px .p3d-withdraw__secondary { transition:none; } }
@media (min-width:700px) {
  .px .p3d-withdraw__locked { display:grid; align-items:start;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    column-gap:18px; row-gap:12px; }
  .px .p3d-withdraw__locked > .p3d-withdraw__title {
    grid-column:1 / -1; }
}

/* Step353 batch5 (FinalWithdrawP/L): inset 16, explicit
   401+401 columns (amount/send-to left, summary/status
   right, REVIEW pinned right), MAX 50x44 in amount row,
   summary rows design pitch. */
.px .p3d-withdraw { max-width:none; padding:2px 2px 12px;
  background:transparent; border-radius:0; }
.px .p3d-withdraw__cols { display:flex;
  flex-direction:column; gap:12px; }
.px .p3d-withdraw__col { display:flex;
  flex-direction:column; gap:12px; min-width:0; }
.px .p3d-withdraw__max { flex:none; width:50px;
  min-height:44px; border-radius:11px; }
.px .p3d-withdraw__chips {
  grid-template-columns:repeat(3,minmax(0,1fr)); }
.px .p3d-withdraw__row { min-height:31px; padding:6px 0;
  align-items:center; box-sizing:border-box; }
@media (min-width:700px) {
  .px .p3d-withdraw__locked { display:block; }
  .px .p3d-withdraw__cols { display:grid;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    column-gap:18px; align-items:start; }
  .px .p3d-withdraw__pinned.b.l.w { width:calc(50% - 9px);
    align-self:flex-end; box-sizing:border-box; }
}

/* Step353 batch7 confirm sheet (FinalWithdrawConfirm /
   FinalBreakConfirm): bottom sheet P, centred L.
   Step421D1 (Batch D P1): rules scoped under
   .p3d-withdraw__sheet - the plain .p3d-sheet__confirm
   single-class rule lost to the proto theme's
   .px button reset, so CONFIRM/GO BACK rendered as
   plain text. Sheet is centred on the task page (dock hidden on
   Wallet, design card not a low strip), wide two-column
   in landscape; CONFIRM is the big lime button and
   GO BACK the outlined one. SOON stays disabled. */
.p3d-sheet{position:fixed;inset:0;z-index:220;display:flex;align-items:center;justify-content:center;background:rgba(2,3,2,.72);padding:14px 12px calc(14px + env(safe-area-inset-bottom,0px));box-sizing:border-box}
.p3d-sheet__card{width:min(430px,100%);max-height:100%;overflow:auto;display:flex;flex-direction:column;gap:10px;padding:20px 18px calc(16px + env(safe-area-inset-bottom,0px));border-radius:20px;border:1px solid #283528;background:linear-gradient(180deg,#141b11,#0d120d);color:#EEF1E8;box-sizing:border-box}
.p3d-sheet__title{margin:0;font:italic 800 24px/1.1 "Barlow Condensed",sans-serif;letter-spacing:.02em;text-transform:uppercase}
.p3d-sheet__sub{margin:0;font-size:13px;color:#A9B2A2}
.p3d-sheet__row{display:flex;justify-content:space-between;gap:14px;min-height:32px;align-items:center;font-size:14px;border-bottom:1px solid #222e22}
.p3d-sheet__row b{text-align:right;overflow-wrap:anywhere}
.p3d-sheet__note{margin:0;padding:10px 12px;border-left:2px solid #F7D250;background:rgba(247,210,80,.07);font-size:13px;line-height:1.45;color:#e9dfb8}
.p3d-sheet__confirm{min-height:50px;border-radius:14px;border:0;background:#C6FF5A;color:#0B0F05;font:800 16px/1 "Barlow",sans-serif;letter-spacing:.04em;text-transform:uppercase;cursor:pointer}
.p3d-sheet__confirm[disabled]{opacity:.45;cursor:not-allowed}
.p3d-sheet__back{min-height:46px;border-radius:14px;border:1px solid #283528;background:transparent;color:#EEF1E8;font:700 14px/1 "Barlow",sans-serif;letter-spacing:.04em;text-transform:uppercase;cursor:pointer}
.p3d-withdraw__sheet .p3d-sheet__card{width:min(560px,100%);gap:12px;padding:22px 20px 18px;border-radius:22px;box-shadow:0 24px 60px rgba(0,0,0,.6)}
.p3d-withdraw__sheet .p3d-sheet__main,.p3d-withdraw__sheet .p3d-sheet__side{display:flex;flex-direction:column;gap:10px;min-width:0}
.p3d-withdraw__sheet .p3d-sheet__title{font-size:30px}
.p3d-withdraw__sheet .p3d-sheet__rows{border:1px solid #283528;border-radius:14px;padding:4px 14px;background:rgba(0,0,0,.35)}
.p3d-withdraw__sheet .p3d-sheet__row{min-height:42px}
.p3d-withdraw__sheet .p3d-sheet__row:last-child{border-bottom:0}
.px .p3d-withdraw__sheet .p3d-sheet__confirm,.p3d-withdraw__sheet .p3d-sheet__confirm{min-height:56px;width:100%;border-radius:14px;border:0;background:linear-gradient(180deg,#D8FF8A,#C6FF5A 45%,#9BE22D);color:#0B0F05;font:800 19px/1 "Barlow Condensed",sans-serif;letter-spacing:.05em;text-transform:uppercase;text-align:center;box-shadow:0 4px 0 #5E8A1C}
.px .p3d-withdraw__sheet .p3d-sheet__confirm[disabled],.p3d-withdraw__sheet .p3d-sheet__confirm[disabled]{opacity:.62;filter:saturate(.55);cursor:not-allowed}
.px .p3d-withdraw__sheet .p3d-sheet__back,.p3d-withdraw__sheet .p3d-sheet__back{min-height:52px;width:100%;border-radius:14px;border:1px solid #3a4a3a;background:#141b11;color:#EEF1E8;font:800 17px/1 "Barlow Condensed",sans-serif;letter-spacing:.05em;text-transform:uppercase;text-align:center;cursor:pointer}
@media (orientation:landscape) and (max-height:560px){
.p3d-withdraw__sheet{padding:10px 14px calc(10px + env(safe-area-inset-bottom,0px))}
.p3d-withdraw__sheet .p3d-sheet__card{width:min(860px,100%);display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);column-gap:20px;align-items:start;padding:16px 20px}
.p3d-withdraw__sheet .p3d-sheet__title{font-size:26px}
.p3d-withdraw__sheet .p3d-sheet__row{min-height:34px}
.p3d-withdraw__sheet .p3d-sheet__side{padding-top:34px}
.px .p3d-withdraw__sheet .p3d-sheet__confirm,.p3d-withdraw__sheet .p3d-sheet__confirm{min-height:50px}
.px .p3d-withdraw__sheet .p3d-sheet__back,.p3d-withdraw__sheet .p3d-sheet__back{min-height:46px}
}

/* Step421P0 (Batch D P0/P1): REVIEW was a translucent
   sticky button floating over the summary rows and
   under the dock. Now an opaque sticky FOOTER masks
   content scrolling beneath it in both orientations:
   solid ground + top rule, REVIEW solid (disabled SOON
   muted by colour, never opacity), Back beside it.
   Footer bottom keeps the design 14px inset; the
   ::after skirt masks the 14px slit below it so no
   summary text peeks between footer and dock. The
   page box already ends above the dock
   (applyPageNavInset), so the footer is tappable. */
.px .p3d-withdraw__footer { position:sticky; z-index:7;
  bottom:calc(14px + env(safe-area-inset-bottom,0px));
  display:flex; gap:10px; align-items:stretch;
  margin-top:auto; padding:10px 0 0;
  background:#0d120d;
  border-top:1px solid rgba(237,239,232,.14);
  box-shadow:0 -14px 24px rgba(0,0,0,.55); }
.px .p3d-withdraw__footer::after { content:"";
  position:absolute; left:0; right:0; top:100%;
  height:calc(var(--p3d-pagenav-clear,90px) + 20px);
  background:#0d120d; }
.px .p3d-withdraw__footer .p3d-withdraw__pinned {
  position:static; flex:1 1 auto; min-width:0;
  width:auto; min-height:52px; box-shadow:none; }
.px .p3d-withdraw__footer .p3d-withdraw__pinned[disabled] {
  opacity:1; filter:none; color:#0B0F05;
  background:linear-gradient(180deg,#8fae6b,#6f8f4e); }
.px .p3d-withdraw__footer .p3d-withdraw__back {
  flex:0 1 auto; min-height:52px; padding:0 14px;
  white-space:nowrap; }
@media (min-width:700px) {
  /* Landscape: REVIEW keeps the right column width
     (design), Back sits left of it, footer full width
     so summary rows never show through/around it. */
  .px .p3d-withdraw__footer { justify-content:flex-end; }
  .px .p3d-withdraw__footer .p3d-withdraw__pinned.b.l.w {
    flex:none; width:calc(50% - 9px);
    align-self:flex-end; box-sizing:border-box; }
}
.px .p3d-withdraw__footer .p3d-withdraw__pinned {
  font-size:16px; letter-spacing:.02em; line-height:1.05;
  white-space:normal; text-align:center; padding:0 8px; }
.px .p3d-withdraw__footer .p3d-withdraw__back {
  font-size:14px; padding:0 10px; }
@media (orientation:landscape) and (max-height:560px) {
  /* Compact the deliberate SOON banner + amount so
     summary rows sit above the footer, not under it. */
  .px .p3d-withdraw { gap:8px; }
  .px .p3d-withdraw__soon { padding:8px 12px; }
  .px .p3d-withdraw__soon-h { font-size:16px; }
  .px .p3d-withdraw__field--amount { min-height:52px; }
  .px .p3d-withdraw__cols { gap:8px; }
  .px .p3d-withdraw__col { gap:8px; }
}
@media (prefers-reduced-motion: reduce) {
  .px .p3d-withdraw__footer { transition:none; } }
/* Step425D: amount/address inputs rendered as a small
   grey inner box (proto .in) vs design big white figure
   in one box (FinalWithdrawP/L, Deposit pattern). */
.px .p3d-withdraw__field--amount{min-height:72px}
.px .p3d-withdraw__field--amount input.in{font-size:34px!important;font-weight:800;height:auto;background:transparent;border:0;padding:0;color:#EEF1E8;-webkit-text-fill-color:#EEF1E8;opacity:1}
.px .p3d-withdraw__field input.in{background:transparent;border:0;padding:0;color:#EEF1E8}
@media (orientation:landscape) and (max-height:560px){
.px .p3d-withdraw__field--amount{min-height:56px}
.px .p3d-withdraw__field--amount input.in{font-size:28px!important}
}
/* Step426D cycle3 (FinalWithdrawP/L): USDT gold, MAX
   outlined pill, selected preset lime outline; landscape
   compact amount/chips so "Available" is not clipped
   under the chips (was half-hidden in L fold). */
.px .p3d-withdraw__unit{color:#F7D250;opacity:1;font-weight:800}
.px .p3d-withdraw .p3d-withdraw__chip--on{background:rgba(198,255,90,.10);border:1.5px solid #C6FF5A;color:#EEF1E8}
.px .p3d-withdraw__chip[aria-pressed="true"],.px .p3d-withdraw__chips button[aria-pressed="true"]{background:rgba(198,255,90,.10)!important;border:1.5px solid #C6FF5A!important;color:#EEF1E8!important}
@media (orientation:landscape) and (max-height:560px){
.px .p3d-withdraw__field--amount{min-height:50px}
.px .p3d-withdraw__chips button,.px .p3d-withdraw__chip{min-height:38px}
.px .p3d-withdraw__col{gap:7px}
}

`;

/** What each server state means to a player. Never "sent" before PAID. */
export const STATUS_TEXT = Object.freeze({
    RESERVED: "Requested — funds held, waiting for review",
    SUBMITTING: "Being processed",
    SUBMITTED: "Being processed",
    REVIEW_REQUIRED: "Being processed",
    PAID: "Sent",
    FAILED: "Rejected — funds returned",
    CANCELLED: "Cancelled — funds returned"
});

const REASON_TEXT = Object.freeze({
    INVALID_ADDRESS: "That is not a valid TRON (TRC-20) address.",
    INVALID_NETWORK: "Only USDT on TRON (TRC-20) is supported.",
    NETWORK_NOT_SUPPORTED: "Withdrawals are not available right now.",
    NO_ADDRESS_VALIDATOR: "Withdrawals are not available right now.",
    INSUFFICIENT_FUNDS: "Not enough available balance.",
    TOO_MANY_ACTIVE_WITHDRAWALS: "You already have the maximum number of pending withdrawals.",
    WITHDRAWALS_UNAVAILABLE: "Withdrawals are not available right now.",
    COMPLIANCE_NOT_AVAILABLE: "Withdrawals are not available for your account yet.",
    INVALID_AMOUNT: "Enter a valid amount.",
    NETWORK: "Could not reach the server. Try again.",
    NO_TOKEN: "Please sign in again.",
    UNAUTHENTICATED: "Please sign in again.",
    // The server guard in front of POST /api/payments/withdrawals:
    // a confirmed email first, and no password reset in 24 hours.
    EMAIL_NOT_CONFIRMED: "Confirm your email before withdrawing. " +
        "Use CONFIRM EMAIL to get a 6-digit code.",
    WITHDRAWALS_PAUSED: "Withdrawals are paused for 24 hours after a " +
        "password reset. Your balance is safe, and you can still play.",
    WITHDRAWAL_CHECK_FAILED: "Withdrawals are not available right now. " +
        "Try again in a minute."
});

function pausedUntilText(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    try {
        return d.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
    } catch {
        return null;
    }
}

/**
 * Words for a refusal. `body` is the server's answer, used only for
 * the time a password-reset pause lifts.
 */
export function explainReason(reason, body = null) {
    if (reason === "WITHDRAWALS_PAUSED" && body && typeof body.until === "string") {
        const when = pausedUntilText(body.until);
        if (when) {
            return `Withdrawals are paused until ${when}, 24 hours after your ` +
                "password reset. Your balance is safe, and you can still play.";
        }
    }
    return REASON_TEXT[reason] || "Something went wrong. Try again.";
}

/** "12.5" -> 12_500_000, or null. Two decimals at most. */
export function parseAmountUnits(text) {
    const t = String(text ?? "").trim();
    if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
    const [whole, frac = ""] = t.split(".");
    const units = Number(whole) * UNITS_PER_USDT + Number((frac + "00").slice(0, 2)) * 10_000;
    return Number.isSafeInteger(units) && units > 0 ? units : null;
}

function newKey() {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === "function") return `wd-${c.randomUUID()}`;
    return `wd-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default class WithdrawView {

    constructor(options = {}) {
        this.doc = options.doc || (typeof document !== "undefined" ? document : null);
        this.client = options.client || null;
        this.onBack = options.onBack || null;
        this.onChanged = options.onChanged || null;
        this.availableUnits = Number.isSafeInteger(options.availableUnits) ? options.availableUnits : null;
        // Whether the account's email is confirmed, as the server last
        // said (null: not known). false shows the CONFIRM EMAIL notice;
        // the form stays, because the server is the one that decides.
        this.emailConfirmed = typeof options.emailConfirmed === "boolean"
            ? options.emailConfirmed : null;
        this.onVerifyEmail = options.onVerifyEmail || null;
        this.designOnly = options.designOnly === true;
        this.element = null;
        this.destinations = [];
        this.withdrawals = [];
        this.selectedId = null;
        this.busy = false;
        this._key = newKey();
    }

    _el(tag, className, text) {
        const node = this.doc.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    mount(parent) {
        ensureStyle(this.doc, STYLE_ID, CSS);
        this.element = this._el("section", "cut pad c p3d-withdraw");
        this.element.setAttribute("aria-label", "Withdraw USDT");
        parent.appendChild(this.element);
        if (this.designOnly) this.renderDesign();
        else this.refresh();
        return this.element;
    }

    async refresh() {
        if (this.designOnly) { this.renderDesign(); return; }
        if (!this.client) return;
        const [dest, list] = await Promise.all([
            typeof this.client.listDestinations === "function"
                ? this.client.listDestinations() : { ok: false },
            typeof this.client.listWithdrawals === "function"
                ? this.client.listWithdrawals() : { ok: false }
        ]);
        this.destinations = dest.ok ? dest.destinations : [];
        this.withdrawals = list.ok ? list.withdrawals : [];
        if (!this.destinations.some((d) => d.id === this.selectedId)) {
            this.selectedId = this.destinations[0]?.id || null;
        }
        this.render();
    }

    render(message = null) {
        if (this.designOnly) return this.renderDesign();
        if (!this.element) return;
        const el = (t, c, x) => this._el(t, c, x);
        const root = this.element;
        root.replaceChildren();

        root.appendChild(el("h3", "h p3d-withdraw__title", "Withdraw USDT · TRC-20"));
        if (this.availableUnits !== null) {
            root.appendChild(el("p", "t sm m p3d-withdraw__note",
                `Available: ${Number.isFinite(this.availableUnits)
                    ? `${formatDesignUnits(this.availableUnits)} USDT`
                    : "\u2014"}`));
        }

        if (this.emailConfirmed === false && typeof this.onVerifyEmail === "function") {
            const gate = el("div", "cut gd pad c p3d-withdraw__gate");
            gate.setAttribute("role", "note");
            gate.appendChild(el("p", "p3d-withdraw__gate-text",
                "Withdrawals need a confirmed email. It takes a minute: " +
                "we send a 6-digit code to your address."));
            const go = el("button", "b l w p3d-withdraw__secondary", "CONFIRM EMAIL");
            go.type = "button";
            go.addEventListener("click", () => this.onVerifyEmail());
            gate.appendChild(go);
            root.appendChild(gate);
        }

        // ---- destination ----
        root.appendChild(el("h3", "h p3d-withdraw__title", "Send to"));
        for (const d of this.destinations) {
            const b = el("button", "cut pad p3d-withdraw__dest");
            b.type = "button";
            b.setAttribute("aria-pressed", String(d.id === this.selectedId));
            b.appendChild(el("span", "p3d-withdraw__addr", d.address));
            b.addEventListener("click", () => { this.selectedId = d.id; this.render(); });
            root.appendChild(b);
        }
        const addrField = el("label", "p3d-withdraw__field");
        const addr = el("input", "in");
        addr.type = "text";
        addr.placeholder = this.destinations.length ? "Add another TRON address (T…)" : "Your TRON address (T…)";
        addr.autocomplete = "off";
        addr.spellcheck = false;
        addrField.appendChild(addr);
        root.appendChild(addrField);
        const addBtn = el("button", "b q p3d-withdraw__secondary", "Save address");
        addBtn.type = "button";
        addBtn.addEventListener("click", () => this.addAddress(addr.value));
        root.appendChild(addBtn);

        // ---- amount ----
        root.appendChild(el("h3", "h p3d-withdraw__title", "Amount"));
        const amtField = el("label", "p3d-withdraw__field p3d-withdraw__field--amount");
        const amt = el("input", "in");
        amt.type = "text";
        amt.inputMode = "decimal";
        amt.placeholder = String(WITHDRAW_MIN_USDT);
        amtField.appendChild(amt);
        amtField.appendChild(el("span", "lb p3d-withdraw__unit", "USDT"));
        root.appendChild(amtField);

        root.appendChild(el("p", "t sm m p3d-withdraw__note",
            `Minimum ${WITHDRAW_MIN_USDT} USDT. Send only to a TRON (TRC-20) address — ` +
            "funds sent to another network cannot be recovered. Your request is " +
            "reviewed and sent by our team; the amount is held from your balance " +
            "until then, and returned if the request is rejected or you cancel it."));

        if (message) {
            // Step345 item9: ok = status, refused = alert.
            const messageEl = el("p",
                message.ok ? "p3d-withdraw__ok"
                    : "p3d-withdraw__error", message.text);
            messageEl.setAttribute?.("role",
                message.ok ? "status" : "alert");
            messageEl.setAttribute?.("aria-live",
                message.ok ? "polite" : "assertive");
            root.appendChild(messageEl);
        }

        const submit = el("button", "b l w p3d-withdraw__primary", "Request withdrawal");
        submit.type = "button";
        submit.disabled = this.busy || !this.selectedId;
        submit.addEventListener("click", () => this._openConfirmSheet(amt.value));
        root.appendChild(submit);

        // ---- requests ----
        if (this.withdrawals.length) {
            root.appendChild(el("h3", "h p3d-withdraw__title", "Your requests"));
            const list = el("div", "lst p3d-withdraw__list");
            for (const w of this.withdrawals) {
                const item = el("div", "li p3d-withdraw__item");
                const left = el("div");
                left.appendChild(el("div", null, `${formatUsdt(Number(w.amount))}`));
                left.appendChild(el("div", "p3d-withdraw__note", STATUS_TEXT[w.status] || w.status));
                if (w.status === "PAID" && w.providerTxId) {
                    left.appendChild(el("div", "p3d-withdraw__addr", `Tx ${w.providerTxId}`));
                }
                item.appendChild(left);
                const right = el("div");
                right.appendChild(el("span", `p3d-withdraw__status p3d-withdraw__status--${w.status}`, w.status.replace("_", " ")));
                if (w.status === "RESERVED") {
                    const cancel = el("button", "b s d p3d-withdraw__secondary", "Cancel");
                    cancel.type = "button";
                    cancel.style.marginLeft = "8px";
                    cancel.addEventListener("click", () => this.cancel(w.id));
                    right.appendChild(cancel);
                }
                item.appendChild(right);
                list.appendChild(item);
            }
            root.appendChild(list);
        }

        const back = el("button", "b q p3d-withdraw__secondary", "Back");
        back.type = "button";
        back.addEventListener("click", () => { if (this.onBack) this.onBack(); });
        root.appendChild(back);
    }

    async addAddress(text) {
        if (this.designOnly) return null;
        const address = String(text || "").trim();
        if (!address) return;
        this.busy = true;
        const r = await this.client.addDestination(address, "USDT_TRON");
        this.busy = false;
        if (!r.ok) {
            this.render({ ok: false, text: explainReason(r.reason) });
            return;
        }
        this.selectedId = r.destination.id;
        await this.refresh();
        this.render({ ok: true, text: "Address saved." });
    }

    async submit(text) {
        if (this.designOnly) return null;
        const units = parseAmountUnits(text);
        if (units === null || units < WITHDRAW_MIN_USDT * UNITS_PER_USDT) {
            this.render({ ok: false, text: `Enter at least ${WITHDRAW_MIN_USDT} USDT.` });
            return;
        }
        if (this.busy || !this.selectedId) return;
        this.busy = true;
        this.render();
        const r = await this.client.requestWithdrawal(units, this.selectedId, this._key);
        this.busy = false;
        if (!r.ok) {
            this.render({ ok: false, text: explainReason(r.reason, r.body) });
            return;
        }
        this._key = newKey();
        if (this.onChanged) this.onChanged();
        await this.refresh();
        this.render({ ok: true, text: "Request received. The amount is held until it is sent." });
    }

    async cancel(id) {
        if (this.designOnly) return null;
        const r = await this.client.cancelWithdrawal(id);
        if (this.onChanged) this.onChanged();
        await this.refresh();
        this.render(r.ok ? { ok: true, text: "Cancelled. Funds returned." }
            : { ok: false, text: explainReason(r.reason) });
    }

    // ---- design-only screen (prototype W3, locked) ----
    renderDesign() {
        if (!this.element) return;
        const el = (t, c, x) => this._el(t, c, x);
        const root = this.element;
        root.replaceChildren();
        root.appendChild(el("h3", "h p3d-withdraw__title", "Withdraw"));

        const banner = el("div", "p3d-withdraw__soon");
        banner.setAttribute("role", "note");
        banner.setAttribute("data-surface", "withdraw-soon");
        const words = el("span", "p3d-withdraw__soon-words");
        words.append(
            el("span", "p3d-withdraw__soon-h", "Withdraw soon"),
            el("span", "t sm",
                "Design only. Real payouts are off, so nothing on " +
                "this screen can be used yet."));
        banner.appendChild(words);
        root.appendChild(banner);

        const locked = el("div", "p3d-withdraw__locked");
        locked.setAttribute("aria-disabled", "true");
        const add = (node) => locked.appendChild(node);
        const off = (node) => {
            node.disabled = true;
            node.setAttribute("aria-disabled", "true");
            return node;
        };

        // FinalWithdraw order: AMOUNT (+MAX, Available),
        // then SEND TO. No network is named while payouts
        // are OFF - the SOON screen promises no rail.
        add(el("h3", "h p3d-withdraw__title", "Amount"));
        const amtField = el("label", "p3d-withdraw__field " +
            "p3d-withdraw__field--amount");
        const amtInput = el("input", "in");
        amtInput.type = "text";
        amtInput.value = "10";
        amtInput.inputMode = "decimal";
        amtInput.setAttribute("aria-label",
            "Amount in USDT");
        off(amtInput);
        const maxChip = off(el("button",
            "p3d-withdraw__chip p3d-withdraw__max", "MAX"));
        maxChip.type = "button";
        amtField.append(amtInput,
            el("span", "lb p3d-withdraw__unit", "USDT"),
            maxChip);
        add(amtField);
        const chips = el("div", "p3d-withdraw__chips");
        for (const v of [5, 10, 20]) {
            const chip = off(el("button", "p3d-withdraw__chip" +
                (v === 10 ? " p3d-withdraw__chip--on" : ""), `${v}`));
            chip.type = "button";
            chip.setAttribute("aria-pressed", String(v === 10));
            chips.appendChild(chip);
        }
        add(chips);

        add(el("p", "t sm m p3d-withdraw__note",
            this.availableUnits !== null
                ? `Available: ${Number.isFinite(this.availableUnits)
                    ? `${formatDesignUnits(this.availableUnits)} USDT`
                    : "\u2014"}`
                : "Available: \u2014"));
        add(el("h3", "h p3d-withdraw__title", "Send to"));
        add(el("p", "t sm m p3d-withdraw__note",
            "Coin and network are not open yet, so no " +
            "address can be saved on this screen."));
        const addrField = el("label", "p3d-withdraw__field");
        const addr = el("input", "in");
        addr.type = "text";
        addr.placeholder = "Your wallet address";
        // Step444D: placeholder was the only name.
        addr.setAttribute("aria-label",
            "Your wallet address");
        addr.autocomplete = "off";
        addr.spellcheck = false;
        off(addr);
        addrField.appendChild(addr);
        add(addrField);
        add(el("p", "t sm m p3d-withdraw__note",
            "Check every character. Money sent to a wrong " +
            "network or address can't be recovered."));

        for (const [k, v] of [
            ["You withdraw", "10 USDT"],
            ["Network fee", "Shown before you confirm"],
            ["You receive", "Shown before you confirm"],
            ["Review", "A person may check it before it is sent"]
        ]) {
            const row = el("div", "kv p3d-withdraw__row");
            row.append(el("span", "", k), el("span", "", v));
            add(row);
        }

        add(el("h3", "h p3d-withdraw__title", "Status"));
        const steps = el("ol", "p3d-withdraw__steps");
        const stepWords = [
            ["Requested", "Locked from your balance while it is reviewed"],
            ["Under review", "A person checks the account and match history"],
            ["Sent on chain", "Transaction link appears here"],
            ["Done", "In your wallet"]
        ];
        stepWords.forEach(([title, sub], i) => {
            const item = el("li", "p3d-withdraw__step");
            const w = el("span", "p3d-withdraw__step-words");
            w.append(el("span", "", title),
                el("span", "p3d-withdraw__note", sub));
            item.append(el("span", "p3d-withdraw__step-n", `${i + 1}`), w);
            steps.appendChild(item);
        });
        add(steps);
        add(el("p", "t sm m p3d-withdraw__note",
            "You can cancel while it is under review. The money " +
            "goes straight back."));
        // Step353 batch5: explicit columns (see CSS).
        const cols = el("div", "p3d-withdraw__cols");
        const leftCol = el("div", "p3d-withdraw__col");
        const rightCol = el("div", "p3d-withdraw__col");
        [...locked.children].forEach((node, i) => {
            (i <= 7 ? leftCol : rightCol).appendChild(node);
        });
        cols.append(leftCol, rightCol);
        locked.appendChild(cols);
        root.appendChild(locked);

        // Step340: design REVIEW WITHDRAWAL pinned 14px
        // above the bottom; while payouts are OFF it reads
        // SOON and stays disabled.
        const submit = el("button",
            "b l w p3d-withdraw__primary p3d-withdraw__pinned",
            "Review withdrawal \u00b7 SOON");
        submit.type = "button";
        submit.setAttribute("data-surface",
            "withdraw-review-soon");
        // Step385D: SOON means disabled - no preview door.
        submit.disabled = true;
        submit.setAttribute("aria-disabled", "true");

        const back = el("button",
            "b q p3d-withdraw__secondary p3d-withdraw__back",
            "Back to wallet");
        back.type = "button";
        back.addEventListener("click", () => { if (this.onBack) this.onBack(); });
        // Step421P0: opaque sticky footer (see CSS).
        const footer = el("div", "p3d-withdraw__footer");
        footer.setAttribute("data-surface",
            "withdraw-footer");
        footer.append(back, submit);
        root.appendChild(footer);
    }

    _openConfirmSheet(amountText) {
        // Step422+421D1: real-mode confirm with real
        // values; designOnly preview stays SOON/disabled.
        const units = parseAmountUnits(amountText);
        if (!this.designOnly &&
            (units === null ||
            units < WITHDRAW_MIN_USDT * UNITS_PER_USDT)) {
            this.render({ ok: false, text: `Enter at least ${WITHDRAW_MIN_USDT} USDT.` }); return;
        }
        if (!this.designOnly && (this.busy || !this.selectedId)) return;
        const dest = (this.destinations||[]).find(d=>d.id===this.selectedId);
        this._pendingWithdrawText = amountText;
        if (!this.element || this._sheetEl) return;
        const el = (t, c, x) => this._el(t, c, x);
        const sheet = el("div", "p3d-sheet p3d-withdraw__sheet");
        sheet.setAttribute("role", "dialog");
        sheet.setAttribute("aria-modal", "true");
        sheet.setAttribute("aria-label",
            "Send this withdrawal?");
        const card = el("div", "p3d-sheet__card");
        // Step421D1: design two-column card in landscape
        // (rows left, note + buttons right); stacked in P.
        const main = el("div", "p3d-sheet__main");
        const side = el("div", "p3d-sheet__side");
        card.append(main, side);
        main.append(
            el("h3", "p3d-sheet__title",
                "Send this withdrawal?"),
            el("p", "p3d-sheet__sub",
                "Nothing is sent until you confirm here."));
        const rowsBox = el("div", "p3d-sheet__rows");
        main.appendChild(rowsBox);
        for (const [k, v] of [
            ["You withdraw", this.designOnly
                ? "Not open yet" : formatUsdt(units)],
            this.designOnly
                ? ["Network", "Not open yet"]
                : ["Network", "TRON (TRC-20)"],
            ["To", this.designOnly ? "No address saved"
                : dest ? (dest.address || dest.label || "Saved address") : "Saved address"],
            ["Network fee", "Shown before you confirm"],
            ["You receive", "Shown before you confirm"]
        ]) {
            const row = el("div", "p3d-sheet__row");
            row.append(el("span", null, k),
                el("b", null, v));
            rowsBox.appendChild(row);
        }
        side.appendChild(el("p", "p3d-sheet__note",
            (this.designOnly
                ? "Payouts are off, so this cannot be confirmed " +
                    "yet. Read the address once more when it opens: "
                : "Read the address once more: ") +
            "a withdrawal sent to a wrong address or " +
            "network can\u2019t be recovered. A person may " +
            "check it before it\u2019s sent."));
        const confirm = el("button", "p3d-sheet__confirm",
            this.designOnly
                ? "Confirm withdrawal \u00b7 SOON"
                : "Confirm withdrawal");
        confirm.type = "button";
        if (this.designOnly) {
            confirm.disabled = true;
            confirm.setAttribute("aria-disabled", "true");
            confirm.setAttribute("data-surface",
                "withdraw-confirm-soon");
        } else {
            confirm.setAttribute("data-surface",
                "withdraw-confirm");
            confirm.addEventListener("click", () => {
                sheet.remove?.(); this._sheetEl = null;
                this.submit(this._pendingWithdrawText);
            });
        }
        const back = el("button", "p3d-sheet__back",
            "Go back and edit");
        back.type = "button";
        // Step436D: aria-modal must behave modal - focus
        // the safe button, trap Tab, Escape = Go back
        // (never Confirm), return focus to the opener.
        const returnFocus = this.doc &&
            this.doc.activeElement &&
            this.doc.activeElement !== this.doc.body
            ? this.doc.activeElement : null;
        const closeSheet = () => {
            sheet.remove?.();
            this._sheetEl = null;
            if (returnFocus &&
                    typeof returnFocus.focus ===
                        "function") {
                returnFocus.focus();
            }
        };
        back.addEventListener("click", closeSheet);
        sheet.addEventListener("keydown", (event) => {
            if (!event) return;
            if (event.key === "Escape" ||
                    event.key === "Esc") {
                if (typeof event.preventDefault ===
                        "function") {
                    event.preventDefault();
                }
                if (typeof event.stopPropagation ===
                        "function") {
                    event.stopPropagation();
                }
                closeSheet();
                return;
            }
            if (event.key !== "Tab") return;
            const items = [confirm, back]
                .filter((n) => n && !n.disabled);
            if (!items.length) return;
            const idx = items.indexOf(
                this.doc && this.doc.activeElement);
            const next = event.shiftKey
                ? items[(idx <= 0 ? items.length : idx) - 1]
                : items[(idx + 1) % items.length];
            if (typeof event.preventDefault ===
                    "function") {
                event.preventDefault();
            }
            if (next && typeof next.focus ===
                    "function") {
                next.focus();
            }
        });
        side.append(confirm, back);
        sheet.appendChild(card);
        this.element.appendChild(sheet);
        this._sheetEl = sheet;
        if (typeof back.focus === "function") {
            back.focus();
        }
    }

    destroy() {
        if (this.element && this.element.parentNode) {
            this.element.parentNode.removeChild(this.element);
        }
        this.element = null;
        this._sheetEl = null;
    }
}
