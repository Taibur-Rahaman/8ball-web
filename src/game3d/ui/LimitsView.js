// ============================================================
// LIMITS VIEW - the player's own deposit limit
// ============================================================
//
// Presentation over ResponsibleClient. The SERVER owns every rule
// shown here: whether a change applies now or in 24 hours, how much
// of the window is used, when it resets. This view sends the
// player's choice and draws the server's answer; it never decides
// that a limit has changed and never works out what is left.
//
// Wave 27 Group C (merged prototype T2): the page is "Limits
// and time check". The last-24-hours card is the server's
// session summary (ResponsibleClient.getSession(1440): entries,
// payouts, net - no match count or played time exists, so none
// is shown). Loss limit / highest table / take a break /
// self-exclusion: Step 409 adds a REQUEST hook (staff action
// it, receipt only - see SupportClient.selfExclusionRequest);
// without that handler wired the break card stays disabled
// SOON. Loss limit / highest table still have NO backing API
// and render as disabled SOON cards. The time
// check interval is the real fixed 30 minutes (RealityCheck);
// the prototype's 30/60/90/Off choice has no config behind it.
//
// The one thing it does work out is the button's wording before the
// tap - "applies now" or "applies in 24 hours" - with the same rule
// the server uses (ResponsiblePlayService.isTighter). The answer
// that comes back is what the screen then says happened.

import { formatUsdt, UNITS_PER_USDT } from "../../shared/money.js";

export const STYLE_ID = "p3d-limits";

export const PERIOD_WORDS = Object.freeze({
    DAY: Object.freeze({ tab: "Per day", per: "a day", used: "today",
        resets: "Resets at 00:00 UTC" }),
    WEEK: Object.freeze({ tab: "Per week", per: "a week", used: "this week",
        resets: "Resets Monday 00:00 UTC" }),
    MONTH: Object.freeze({ tab: "Per month", per: "a month", used: "this month",
        resets: "Resets on the 1st, 00:00 UTC" })
});

const PERIODS = ["DAY", "WEEK", "MONTH"];
const RANK = { DAY: 1, WEEK: 2, MONTH: 3 };

/** Smallest and largest limit the form accepts, in whole USDT. */
export const MIN_LIMIT_USDT = 1;
export const MAX_LIMIT_USDT = 1_000_000;

/** The server's rule (ResponsiblePlayService.isTighter), for the label only. */
export function appliesNow(current, next) {
    if (!current) return true;
    if (!next) return false;
    return RANK[next.period] >= RANK[current.period] &&
        next.amountUnits <= current.amountUnits;
}

const CSS = `
.p3d-limits { display:flex; flex-direction:column; align-items:stretch; gap:14px; padding:16px; width:100%; box-sizing:border-box;
  padding-bottom:calc(16px + env(safe-area-inset-bottom,0px)); color:var(--arena-text,#eef1e8); }
.p3d-limits__title { margin:0; font:800 24px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.02em; }
.p3d-limits__intro { margin:0; font-size:13px; line-height:1.45; color:rgba(237,239,232,.66); }
.p3d-limits__card { display:flex; flex-direction:column; gap:12px; padding:14px 16px; width:100%; box-sizing:border-box;
  clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px);
  border:1px solid #2a3a26; background:linear-gradient(180deg,#141b12 0%,#0a0d09 100%); }
.p3d-limits__head { display:flex; justify-content:space-between; align-items:baseline; gap:10px; }
.p3d-limits__label { font:700 14px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.08em; color:#a9b2a2; }
.p3d-limits__resets { font-size:11px; color:rgba(237,239,232,.5); }
.p3d-limits__periods { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; }
.p3d-limits__period { min-height:40px; border-radius:999px; border:1px solid rgba(198,255,90,.25);
  background:var(--arena-card-2,#0F130E); color:inherit; font:700 13px/1 var(--arena-font-body,system-ui,sans-serif); cursor:pointer; }
.p3d-limits__period[aria-pressed="true"] { background:rgba(198,255,90,.14); border-color:var(--arena-lime,#C6FF5A);
  color:var(--arena-lime,#C6FF5A); }
.p3d-limits__amount { display:flex; align-items:center; gap:10px; border:1px solid rgba(255,255,255,.12);
  border-radius:12px; padding:0 12px; background:rgba(0,0,0,.35); }
.p3d-limits__amount input { flex:1; min-width:0; background:transparent; border:0; color:var(--arena-gold,#F7D250);
  font:800 26px/1 var(--arena-font-display,system-ui,sans-serif); padding:12px 0; outline:none; }
/* Step442D: landscape proto scale shrank unit/remove/
   break text to 9.8px; floors keep them readable. */
.p3d-limits__unit { font-weight:700; font-size:15px; color:rgba(237,239,232,.6); }
.p3d-limits__used { font-size:13px; color:rgba(237,239,232,.8); }
.p3d-limits__bar { height:6px; border-radius:3px; background:rgba(255,255,255,.08); overflow:hidden; }
.p3d-limits__fill { height:100%; background:var(--arena-lime,#C6FF5A); border-radius:3px; }
.p3d-limits__fill--full { background:#FF8A85; }
.p3d-limits__pending { display:flex; flex-direction:column; gap:8px; padding:10px 12px; border-radius:12px;
  background:rgba(90,176,255,.08); border:1px solid rgba(90,176,255,.35); font-size:13px; line-height:1.45; }
.px .p3d-limits__primary { min-height:52px; border-radius:12px; border:1px solid rgba(198,255,90,.55);
  background:linear-gradient(180deg,var(--arena-lime,#C6FF5A) 0%,var(--arena-lime-2,#9BE22D) 100%); color:#0B0F05;
  font:800 16px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.08em; cursor:pointer; }
.p3d-limits__primary[disabled] { opacity:.5; cursor:default; }
/* Step385D disabled SOON: token muted, radius-bar. */
.px .p3d-limits__primary[disabled] { opacity:.55; filter:saturate(.35); border-radius:14px; }
.p3d-limits__ghost { min-height:44px; border-radius:12px; border:1px solid rgba(237,239,232,.18); background:transparent;
  color:inherit; font:700 14px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.08em; cursor:pointer; }
/* Step441D: remove-limit link was a 14px-tall tap target */
.px .p3d-limits__link { align-self:flex-start; background:none; border:0; padding:10px 0; min-height:44px; display:inline-flex; align-items:center; color:rgba(237,239,232,.6);
  font-size:15px; text-decoration:underline; cursor:pointer; }
.p3d-limits__message { margin:0; font-size:13px; line-height:1.45; }
.p3d-limits__message--ok { color:var(--arena-lime,#C6FF5A); }
.p3d-limits__message--bad { color:#FF8A85; }
.p3d-limits__stats { display:flex; flex-wrap:wrap; gap:18px; }
.p3d-limits__stat { display:flex; flex-direction:column; gap:3px; }
.p3d-limits__stat-value { font:800 22px/1 var(--arena-font-display,system-ui,sans-serif); }
.p3d-limits__stat-value--neg { color:#FF8A85; }
.p3d-limits__soon { opacity:.62; }
.p3d-limits__tag { font:800 10px/1 var(--arena-font-body,system-ui,sans-serif); letter-spacing:.14em;
  text-transform:uppercase; color:var(--arena-gold,#F7D250); border:1px solid rgba(247,210,80,.45);
  padding:4px 7px; }

/* Step328 BatchE: capped, two-column landscape/wide like
   FinalLimitsL (limit left, time/break right); rounded
   green cards, lime SAVE. */
.px .p3d-limits, .px.p3d-limits { width:100%; max-width:1060px; margin:0 auto;
  gap:12px; }
.px .p3d-limits__card { clip-path:none; border-radius:16px;
  background:linear-gradient(180deg,#161f16,#0d120d);
  padding:14px 16px; }
.px .p3d-limits__amount, .px .p3d-limits__pending {
  border-radius:14px; background:#0d120d; }
.px .p3d-limits__period { border-radius:12px; min-height:44px;
  display:grid; place-items:center; padding:10px 6px; }
.px .p3d-limits__period[aria-pressed="true"] {
  background:#c6ff5a; color:#070a07; border-color:#c6ff5a; }
.px .p3d-limits__primary { border-radius:14px; }
.px .p3d-limits__tag { border-radius:8px; }
/* Step340 batch5A (FinalLimitsP/L): period buttons
   44px equal thirds (design 104x44 P), card labels 11px,
   amount box ~56px, entrance/press motion. */
.px .p3d-limits__label { font-size:11px; letter-spacing:.12em; }
.px .p3d-limits__period { min-height:44px; }
.px .p3d-limits__amount { min-height:56px; }
.px .p3d-limits, .px.p3d-limits { animation:p3d-limits-in .28s ease-out; }
@keyframes p3d-limits-in { from { opacity:0;
  transform:translateY(8px); } }
.px .p3d-limits__period:active,
.px .p3d-limits__primary:active,
.px .p3d-limits__ghost:active { transform:scale(.97); }
.px .p3d-limits__period, .px .p3d-limits__primary,
.px .p3d-limits__ghost { transition:transform .14s ease-out; }
@media (prefers-reduced-motion: reduce) {
  .px .p3d-limits, .px.p3d-limits { animation:none; }
  .px .p3d-limits__period, .px .p3d-limits__primary,
  .px .p3d-limits__ghost { transition:none; } }
@media (min-width:700px) {
  .px .p3d-limits, .px.p3d-limits { display:grid; align-items:start;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    column-gap:18px; row-gap:12px; }
  .px .p3d-limits > .p3d-limits__title, .px.p3d-limits > .p3d-limits__title,
  .px .p3d-limits > .p3d-limits__intro, .px.p3d-limits > .p3d-limits__intro,
  .px .p3d-limits > .p3d-limits__message, .px.p3d-limits > .p3d-limits__message { grid-column:1 / -1; }
}

/* Step353 batch5 (FinalLimitsP/L): inset 16, thirds
   104x44 font14, SAVE 53x44 beside amount (timing line
   under), time-check + break thirds, L columns
   deposit/time left, break right. */
.px .p3d-limits, .px.p3d-limits { max-width:none; padding:2px 2px 12px;
  display:block; }
.px .p3d-limits__cols { display:flex;
  flex-direction:column; gap:12px; }
.px .p3d-limits__col { display:flex;
  flex-direction:column; gap:12px; min-width:0; }
.px .p3d-limits__card { padding:14px 13px; gap:10px; }
.px .p3d-limits__period { min-height:44px; height:44px;
  font-size:14px; padding:0 4px; }
.px .p3d-limits__amount-row { display:flex; gap:8px;
  align-items:stretch; }
.px .p3d-limits__amount-row .p3d-limits__amount {
  flex:1; min-width:0; }
.px .p3d-limits__save { flex:none; width:53px;
  min-height:44px; height:44px; padding:0;
  font-size:14px; }
.px .p3d-limits__save-note { font-size:12.5px;
  color:rgba(237,239,232,.75); margin:0; }
.px .p3d-limits__break-start { min-height:48px;
  height:48px; width:100%; background:#3a1712;
  color:#ff9a8a; border-color:rgba(255,138,133,.4); }
.px .p3d-limits__save[disabled] { opacity:.65; }
@media (min-width:700px) {
  .px .p3d-limits, .px.p3d-limits { display:block; }
  .px .p3d-limits__cols { display:grid;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    column-gap:18px; align-items:start; }
}

/* Step353 batch7 confirm sheet (FinalWithdrawConfirm /
   FinalBreakConfirm): bottom sheet P, centred L. */
.p3d-sheet{position:fixed;inset:0;z-index:220;display:flex;align-items:flex-end;justify-content:center;background:rgba(2,3,2,.72);padding-bottom:calc(76px + env(safe-area-inset-bottom,0px));box-sizing:border-box}
.p3d-sheet__card{width:min(430px,100%);max-height:calc(100dvh - 96px);overflow:auto;display:flex;flex-direction:column;gap:10px;padding:20px 18px calc(16px + env(safe-area-inset-bottom,0px));border-radius:20px 20px 0 0;border:1px solid #283528;background:linear-gradient(180deg,#161f16,#0d120d);color:#EEF1E8;box-sizing:border-box}
.p3d-sheet__title{margin:0;font:italic 800 24px/1.1 "Barlow Condensed",sans-serif;letter-spacing:.02em;text-transform:uppercase}
.p3d-sheet__sub{margin:0;font-size:13px;color:#A9B2A2}
.p3d-sheet__row{display:flex;justify-content:space-between;gap:14px;min-height:32px;align-items:center;font-size:14px;border-bottom:1px solid #222e22}
.p3d-sheet__row b{text-align:right;overflow-wrap:anywhere}
.p3d-sheet__note{margin:0;padding:10px 12px;border-left:2px solid #F7D250;background:rgba(247,210,80,.07);font-size:13px;line-height:1.45;color:#e9dfb8}
.p3d-sheet__confirm{min-height:50px;border-radius:14px;border:0;background:#C6FF5A;color:#0B0F05;font:800 16px/1 "Barlow",sans-serif;letter-spacing:.04em;text-transform:uppercase;cursor:pointer}
.p3d-sheet__confirm[disabled]{opacity:.45;cursor:not-allowed}
.p3d-sheet__back{min-height:46px;border-radius:14px;border:1px solid #283528;background:transparent;color:#EEF1E8;font:700 14px/1 "Barlow",sans-serif;letter-spacing:.04em;text-transform:uppercase;cursor:pointer}
@media (orientation:landscape) and (max-height:560px){.p3d-sheet{align-items:center;padding:12px}.p3d-sheet__card{border-radius:20px;max-height:94dvh;width:min(760px,100%);display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);column-gap:22px;align-items:start;padding:16px 20px}
.p3d-sheet__title{grid-column:1}.p3d-sheet__sub{grid-column:1}.p3d-sheet__rows{grid-column:1}
.p3d-sheet__note{grid-column:2;grid-row:1/span 2}
.p3d-sheet__confirm{grid-column:2}.p3d-sheet__back{grid-column:2}}

/* Step421D1 (Batch D Limits P2): button rules scoped
   under .px .p3d-limits - single-class rules lost to
   the proto .px button reset, so SAVE rendered grey
   text and unselected periods had no outline. SAVE is
   design lime (muted only while unchanged/disabled);
   L grouping deposit+time left, break right, compact
   so Time check is in the fold (dock hidden). */
.px .p3d-limits .p3d-limits__period{border:1px solid #283528;background:#0d120d;color:#EEF1E8;border-radius:12px}
.px .p3d-limits .p3d-limits__period[aria-pressed="true"]{background:rgba(198,255,90,.14);border-color:#C6FF5A;color:#C6FF5A}
.px .p3d-limits .p3d-limits__period[disabled]{opacity:.5;cursor:not-allowed}
.px .p3d-limits__amount{min-width:0}
.px .p3d-limits__save{width:64px}
.px .p3d-limits .p3d-limits__primary{background:linear-gradient(180deg,#D8FF8A,#C6FF5A 45%,#9BE22D);color:#0B0F05;border:0;border-radius:12px;font:800 15px/1 "Barlow Condensed",sans-serif;letter-spacing:.06em;cursor:pointer;box-shadow:0 3px 0 #5E8A1C}
.px .p3d-limits .p3d-limits__primary[disabled]{opacity:.62;filter:saturate(.55);cursor:not-allowed}
.px .p3d-limits .p3d-limits__ghost{border:1px solid #283528;background:#161f16;color:#EEF1E8;border-radius:12px}
.px .p3d-limits .p3d-limits__break-start{background:#3a1712;color:#ff9a8a;border:1px solid rgba(255,138,133,.4);box-shadow:none}
.px .p3d-limits .p3d-limits__break-start[disabled]{opacity:.62;filter:saturate(.55)}
.px .p3d-limits__sheet .p3d-sheet__confirm{min-height:56px;width:100%;border-radius:14px;border:0;background:linear-gradient(180deg,#D8FF8A,#C6FF5A 45%,#9BE22D);color:#0B0F05;font:800 19px/1 "Barlow Condensed",sans-serif;letter-spacing:.05em;text-transform:uppercase;text-align:center}
.px .p3d-limits__sheet .p3d-sheet__confirm[disabled]{opacity:.62;filter:saturate(.55);cursor:not-allowed}
.px .p3d-limits__sheet .p3d-sheet__back{min-height:52px;width:100%;border-radius:14px;border:1px solid #3a4a3a;background:#161f16;color:#EEF1E8;font:800 17px/1 "Barlow Condensed",sans-serif;letter-spacing:.05em;text-transform:uppercase;text-align:center;cursor:pointer}
@media (orientation:landscape) and (max-height:560px){
.px .p3d-limits, .px.p3d-limits{gap:8px}
.px .p3d-limits__col{gap:8px}
.px .p3d-limits__card{padding:10px 12px;gap:7px}
.px .p3d-limits__period{min-height:38px;height:38px}
.px .p3d-limits__amount{min-height:46px}
.px .p3d-limits__amount input{font-size:22px;padding:8px 0}
.px .p3d-limits__save{min-height:46px;height:46px}
.px .p3d-limits__intro{font-size:12px;line-height:1.35}
.px .p3d-limits__used{font-size:12px}
}
/* Step425D (cycle2 D recheck): SAVE clipped at card edge
   P+L - proto button padding/min-width pushed the 64px
   button past the amount row. Pin its box. */
.px .p3d-limits__amount-row{min-width:0}
.px .p3d-limits .p3d-limits__save{flex:0 0 64px;width:64px;max-width:64px;min-width:64px;box-sizing:border-box;padding:0;text-align:center}
.px .p3d-limits__amount input{color:#EEF1E8}
/* Step426D cycle3 (FinalLimitsP/L): section labels in
   design colours (deposit lime / time blue / break red),
   USDT gold, usage bar design thickness, SAVE readable
   lime even while unchanged-disabled. */
.px .p3d-limits__card .p3d-limits__label,.px .p3d-limits__card>h3,.px .p3d-limits__card .lb{color:#C6FF5A}
.px .p3d-limits__unit{color:#F7D250;opacity:1;font-weight:800}
.px .p3d-limits__bar,.px .p3d-limits__usage-bar{height:7px;border-radius:4px}
.px .p3d-limits .p3d-limits__save[disabled]{opacity:.85;filter:saturate(.8)}
.px .p3d-limits__label--time{color:#8fd8ff!important}
.px .p3d-limits__label--break{color:#ff9a8a!important}
/* Step451E: root carries px itself (like Affiliate/Admin/
   MutedBlocked) so SAVE/Remove stay styled on any mount,
   not only inside a .px ancestor; root rules twinned
   .px.p3d-limits above. */

`;

export function ensureStyle(doc) {
    if (!doc || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(style);
}

const when = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleString([], {
        weekday: "short", day: "numeric", month: "short",
        hour: "2-digit", minute: "2-digit"
    });
};

const describeLimit = (l) => `${formatUsdt(l.amountUnits)} ${PERIOD_WORDS[l.period].per}`;

export default class LimitsView {

    constructor(options = {}) {
        this.doc = options.doc || (typeof document !== "undefined" ? document : null);
        this.client = options.client || null;
        this.onBack = options.onBack || null;
        // The server's word on deposits (WalletPanel passes it):
        // false draws the "applies when deposits open" note.
        this.depositsEnabled = typeof options.depositsEnabled === "boolean"
            ? options.depositsEnabled : null;
        this.onPreviewTimeCheck = options.onPreviewTimeCheck || null;
        this.onSelfExclusionRequest =
            options.onSelfExclusionRequest || null;
        // "" | "sending" | "sent" | "error"
        this.breakState = "";
        this.session = null;
        this.element = null;
        // The server's last answer: { limit, pending, usage } or null.
        this.limits = null;
        this.period = "DAY";
        this.amountText = "";
        this.busy = false;
        this.message = null;
    }

    _el(tag, className, text) {
        const n = this.doc.createElement(tag);
        if (className) n.className = className;
        if (text !== undefined) n.textContent = text;
        return n;
    }

    mount(parent) {
        ensureStyle(this.doc);
        this.element = this._el("section", "px p3d-limits");
        this.element.setAttribute("aria-label", "Limits");
        if (parent) parent.appendChild(this.element);
        // Step453E: Escape is Back here too (dead before,
        // unlike Settings/Help/Admin/Coach/Affiliate -
        // only the remove/break sheets heard it). Never
        // while typing the amount, never while a sheet is
        // open (the sheet's own Escape closes it first),
        // only while on screen.
        if (this.doc && !this._onEscape &&
                typeof this.doc.addEventListener ===
                    "function") {
            this._onEscape = (event) => {
                if (!event || event.key !== "Escape" ||
                        this._sheetEl ||
                        typeof this.onBack !==
                            "function") return;
                const tag = event.target?.tagName;
                if (tag === "INPUT" ||
                        tag === "TEXTAREA" ||
                        tag === "SELECT" ||
                        event.target?.isContentEditable) {
                    return;
                }
                const elx = this.element;
                if (!elx ||
                        (typeof elx.getClientRects ===
                            "function" &&
                        elx.getClientRects().length ===
                            0)) return;
                this.onBack();
            };
            this.doc.addEventListener("keydown",
                this._onEscape);
        }
        this.renderLoading();
        return this.element;
    }

    async load() {
        const result = this.client && typeof this.client.getLimits === "function"
            ? await this.client.getLimits()
            : { ok: false };
        if (!this.element) return null;
        if (!result.ok) {
            this.limits = null;
            this.renderUnavailable();
            return null;
        }
        this._accept(result);
        // Last 24 hours, from the ledger. A failure shows no
        // figures rather than stale or invented ones.
        this.session = null;
        if (this.client && typeof this.client.getSession === "function") {
            const session = await this.client.getSession(1440)
                .catch(() => null);
            if (session && session.ok === true &&
                Number.isSafeInteger(session.netUnits)) {
                this.session = session;
            }
        }
        if (!this.element) return this.limits;
        this.render();
        return this.limits;
    }

    _accept(result) {
        this.limits = { limit: result.limit, pending: result.pending, usage: result.usage };
        if (result.limit) {
            this.period = result.limit.period;
            // Through formatUsdt, never a float division: 12500000
            // reads "12.5", exactly as everywhere else.
            this.amountText = formatUsdt(result.limit.amountUnits).replace(/ USDT$/, "");
        }
    }

    /** What the form holds, as a limit, or null when it holds none. */
    formLimit() {
        // Step444D: plain decimal only. Number() alone
        // accepted "1e5" (=100000) and "0x10" (=16), so a
        // pasted/typed exponent could silently set a far
        // larger cap than the player read on screen; more
        // than 6 fraction digits also rounded sub-unit
        // precision away without saying so.
        if (!/^\d+(\.\d{1,6})?$/.test(
                String(this.amountText || "").trim())) {
            return null;
        }
        const usdt = Number(this.amountText);
        if (!PERIODS.includes(this.period) || !Number.isFinite(usdt) ||
            usdt < MIN_LIMIT_USDT || usdt > MAX_LIMIT_USDT) {
            return null;
        }
        return { period: this.period, amountUnits: Math.round(usdt * UNITS_PER_USDT) };
    }

    saveLabel() {
        const next = this.formLimit();
        const current = this.limits ? this.limits.limit : null;
        if (!next) return "ENTER AN AMOUNT";
        if (current && current.period === next.period &&
            current.amountUnits === next.amountUnits) {
            return "THIS IS YOUR LIMIT";
        }
        if (!current) return "SET LIMIT";
        return appliesNow(current, next)
            ? "SAVE · APPLIES NOW"
            : "SAVE · APPLIES IN 24 HOURS";
    }

    renderLoading() {
        this.element.replaceChildren(
            this._el("h2", "p3d-limits__title", "LIMITS AND TIME CHECK"),
            this._el("p", "p3d-limits__intro", "Loading your limits…"));
    }

    renderUnavailable() {
        const retry = this._el("button", "p3d-limits__ghost", "TRY AGAIN");
        retry.type = "button";
        retry.addEventListener("click", () => { this.renderLoading(); this.load(); });
        // Step345 item9: a failed load is an alert, not a note.
        const unavailable = this._el("p",
            "p3d-limits__message p3d-limits__message--bad",
            "Your limits couldn't be loaded just now.");
        unavailable.setAttribute?.("role", "alert");
        this.element.replaceChildren(
            this._el("h2", "p3d-limits__title", "LIMITS AND TIME CHECK"),
            unavailable,
            retry,
            this._backButton());
    }

    _backButton() {
        const back = this._el("button", "p3d-limits__ghost", "BACK TO WALLET");
        back.type = "button";
        back.addEventListener("click", () => {
            if (typeof this.onBack === "function") this.onBack();
        });
        return back;
    }

    render() {
        const root = this.element;
        const { limit, pending, usage } = this.limits || {};
        // Step444D: a re-render (SAVE landing, time-check
        // tap) detached the focused control and dropped
        // focus to <body>. Capture it, restore the rebuilt
        // equivalent (or the status message) below.
        const focusKey = this._captureFocus();
        root.replaceChildren();

        root.appendChild(this._el("h2", "p3d-limits__title", "LIMITS AND TIME CHECK"));
        // Step353 batch5 (FinalLimitsP/L): design order is
        // deposit limit, time check, take a break. Intro +
        // last-24-hours move below them (kept, not dropped).
        const introEl = this._el("p", "p3d-limits__intro",
            "Lowering a limit works straight away. Raising or removing one " +
            "takes 24 hours, so a bad session can't change it on the spot.");
        const cols = this._el("div", "p3d-limits__cols");
        const leftCol = this._el("div", "p3d-limits__col");
        const rightCol = this._el("div", "p3d-limits__col");
        cols.append(leftCol, rightCol);
        root.appendChild(cols);

        // Prototype T2 "Today", as the server can answer it: the
        // last 24 hours of entries, payouts and net, together.
        const today = this._el("section", "p3d-limits__card");
        today.setAttribute("aria-label", "Last 24 hours");
        const todayHead = this._el("div", "p3d-limits__head");
        todayHead.append(this._el("span", "p3d-limits__label", "LAST 24 HOURS"));
        today.appendChild(todayHead);
        if (this.session) {
            const stats = this._el("div", "p3d-limits__stats");
            for (const [label, value, neg] of [
                // Step455E: demo labels while deposits off.
                [this.depositsEnabled === false
                    ? "Demo entries" : "Entries paid",
                    formatUsdt(this.session.stakedUnits), false],
                [this.depositsEnabled === false
                    ? "Demo prizes" : "Paid out to you",
                    formatUsdt(this.session.paidOutUnits), false],
                ["Net", formatUsdt(this.session.netUnits, { sign: true }),
                    this.session.netUnits < 0]
            ]) {
                const stat = this._el("span", "p3d-limits__stat");
                stat.append(
                    this._el("span", "p3d-limits__resets", label),
                    this._el("span", "p3d-limits__stat-value" +
                        (neg ? " p3d-limits__stat-value--neg" : ""), value));
                stats.appendChild(stat);
            }
            today.appendChild(stats);
            today.appendChild(this._el("p", "p3d-limits__intro",
                "Shown as it is, wins and losses together."));
        } else {
            today.appendChild(this._el("p", "p3d-limits__intro",
                "Your last 24 hours couldn't be loaded just now."));
        }
        // today appended below the design cards.

        const card = this._el("section", "p3d-limits__card");
        card.setAttribute("aria-label", "Deposit limit");

        const head = this._el("div", "p3d-limits__head");
        head.append(
            this._el("span", "p3d-limits__label", "DEPOSIT LIMIT"),
            this._el("span", "p3d-limits__resets",
                limit ? PERIOD_WORDS[limit.period].resets : "None set"));
        card.appendChild(head);
        if (this.depositsEnabled === false) {
            card.appendChild(this._el("p", "p3d-limits__intro",
                "Deposits are off now. This cap is saved and will apply " +
                "when they open."));
        }

        const save = this._el("button",
            "p3d-limits__primary p3d-limits__save", "SAVE");
        save.type = "button";
        const saveNote = this._el("p",
            "p3d-limits__save-note", "");
        this.saveNoteEl = saveNote;
        const refresh = () => {
            // Design SAVE is 53x44; the applies-timing the
            // old full-width label carried stays visible
            // in the note under the amount row.
            save.textContent = "SAVE";
            save.setAttribute("aria-label", this.saveLabel());
            saveNote.textContent = this.saveLabel()
                .replace(/^SAVE · /, "");
            const next = this.formLimit();
            save.disabled = Boolean(this.busy || !next || (limit &&
                limit.period === next.period && limit.amountUnits === next.amountUnits));
        };

        const periods = this._el("div", "p3d-limits__periods");
        periods.setAttribute("role", "group");
        periods.setAttribute("aria-label", "Limit period");
        for (const p of PERIODS) {
            const b = this._el("button", "p3d-limits__period", PERIOD_WORDS[p].tab);
            b.type = "button";
            b.setAttribute("data-period", p);
            b.setAttribute("aria-pressed", String(p === this.period));
            b.addEventListener("click", () => {
                this.period = p;
                for (const other of periods.children) {
                    other.setAttribute("aria-pressed",
                        String(other.getAttribute("data-period") === p));
                }
                refresh();
            });
            periods.appendChild(b);
        }
        card.appendChild(periods);

        const box = this._el("div", "p3d-limits__amount");
        const input = this._el("input");
        input.type = "text";
        input.inputMode = "decimal";
        input.value = this.amountText;
        input.setAttribute("aria-label", "Limit in USDT");
        input.setAttribute("placeholder", "50");
        input.addEventListener("input", () => {
            this.amountText = input.value.trim();
            refresh();
        });
        box.append(input, this._el("span", "p3d-limits__unit", "USDT"));
        const amountRow = this._el("div",
            "p3d-limits__amount-row");
        amountRow.append(box, save);
        card.appendChild(amountRow);
        card.appendChild(saveNote);
        this.inputEl = input;

        if (usage) {
            const words = PERIOD_WORDS[usage.period];
            const bar = this._el("div", "p3d-limits__bar");
            const share = usage.limitUnits > 0
                ? Math.min(1, usage.usedUnits / usage.limitUnits) : 1;
            const fill = this._el("div", share >= 1
                ? "p3d-limits__fill p3d-limits__fill--full" : "p3d-limits__fill");
            fill.style.width = `${Math.round(share * 100)}%`;
            bar.appendChild(fill);
            bar.setAttribute("role", "img");
            bar.setAttribute("aria-label",
                `${Math.round(share * 100)} percent of your limit used`);
            card.appendChild(bar);
            card.appendChild(this._el("div", "p3d-limits__used",
                // Step455E: while deposits are off nothing
                // was "deposited today" - the cap is saved.
                this.depositsEnabled === false
                    ? `${formatUsdt(usage.limitUnits)} cap saved. ` +
                        "Deposits are off in this beta, so " +
                        "nothing can be deposited; this cap " +
                        "applies if they open."
                    : `${formatUsdt(usage.usedUnits).replace(/ USDT$/, "")} of ` +
                        `${formatUsdt(usage.limitUnits)} deposited ${words.used}. ` +
                        "A deposit that would pass the limit is refused."));
        }

        if (pending) {
            const box2 = this._el("div", "p3d-limits__pending");
            box2.setAttribute("role", "status");
            box2.appendChild(this._el("span", "", pending.remove
                ? `Your limit will be removed on ${when(pending.effectiveAt)}.`
                : `Your limit changes to ${describeLimit(pending)} on ${when(pending.effectiveAt)}.`));
            if (limit) {
                const keep = this._el("button", "p3d-limits__ghost",
                    `KEEP ${describeLimit(limit).toUpperCase()}`);
                keep.type = "button";
                keep.addEventListener("click", () => this.submit(limit));
                box2.appendChild(keep);
                this.keepButton = keep;
            }
            card.appendChild(box2);
        }

        save.addEventListener("click", () => {
            const next = this.formLimit();
            if (next) this.submit(next);
        });
        refresh();
        this.saveButton = save;

        if (limit && !(pending && pending.remove)) {
            const remove = this._el("button", "p3d-limits__link",
                "Remove my limit (takes 24 hours)");
            remove.type = "button";
            // Step440D: removing a deposit limit was a
            // single tap straight to the server - an
            // accidental tap weakens a protection.
            // Confirm sheet first, safe button focused.
            remove.addEventListener("click",
                () => this._openRemoveSheet(limit));
            card.appendChild(remove);
            this.removeButton = remove;
        }

        if (this.message) {
            // Step345 item9: ok = status, bad = alert.
            const messageEl = this._el("p",
                `p3d-limits__message p3d-limits__message--${this.message.tone}`,
                this.message.text);
            const isBad = this.message.tone === "bad";
            messageEl.setAttribute?.("role",
                isBad ? "alert" : "status");
            messageEl.setAttribute?.("aria-live",
                isBad ? "assertive" : "polite");
            this.messageEl = messageEl;
            card.appendChild(messageEl);
        }

        leftCol.appendChild(card);

        const check = this._el("section", "p3d-limits__card");
        check.setAttribute("aria-label", "Time check");
        check.appendChild(this._el("span", "p3d-limits__label p3d-limits__label--time", "TIME CHECK"));
        check.appendChild(this._el("p", "p3d-limits__intro",
            "A reminder of how long you've been playing, " +
            "between matches."));
        // Design thirds; only Every 30 min is real today
        // (fixed RealityCheck interval) - Off/60 are
        // disabled SOON, never fake-saved.
        const checkThirds = this._el("div",
            "p3d-limits__periods");
        checkThirds.setAttribute("role", "group");
        checkThirds.setAttribute("aria-label", "Time check");
        for (const [label, real] of [
            ["Off", false], ["Every 30 min", true],
            ["Every 60 min", false]
        ]) {
            const b = this._el("button",
                "p3d-limits__period", label);
            b.type = "button";
            b.setAttribute("aria-pressed", String(real));
            if (!real) {
                b.disabled = true;
                b.setAttribute("aria-disabled", "true");
                b.setAttribute("title",
                    "Not available yet");
                b.setAttribute("data-soon",
                    "TIME CHECK " + label);
            } else {
                // Step440D: the one real option was an
                // enabled button with no handler - a tap
                // did nothing at all. Say what is set.
                b.addEventListener("click", () => {
                    this.message = { tone: "ok",
                        text: "Time check is on: a " +
                            "reminder every 30 minutes " +
                            "between matches." };
                    this.render();
                });
            }
            checkThirds.appendChild(b);
        }
        check.appendChild(checkThirds);
        if (typeof this.onPreviewTimeCheck === "function") {
            const preview = this._el("button", "p3d-limits__ghost",
                "PREVIEW THE TIME CHECK");
            preview.type = "button";
            preview.setAttribute("data-surface", "preview-time-check");
            preview.addEventListener("click", () => this.onPreviewTimeCheck());
            check.appendChild(preview);
            this.previewButton = preview;
        }
        leftCol.appendChild(check);

        // TAKE A BREAK design card; no backing API yet.
        // Step353 batch7: the duration picker is selectable
        // (local state only) and Start opens the confirm
        // sheet as an honest SOON preview - the confirm
        // inside stays disabled and no API is called.
        const breakWiredEarly =
            typeof this.onSelfExclusionRequest === "function";
        const breakCard = this._el("section",
            "p3d-limits__card" +
            (breakWiredEarly ? "" : " p3d-limits__soon"));
        breakCard.setAttribute("aria-label", "Take a break");
        const breakHead = this._el("div", "p3d-limits__head");
        breakHead.appendChild(this._el("span",
            "p3d-limits__label p3d-limits__label--break", "TAKE A BREAK"));
        // Step421F1: no SOON tag contradicting a live button.
        if (!breakWiredEarly) {
            breakHead.appendChild(this._el("span",
                "p3d-limits__tag", "Soon"));
        }
        breakCard.appendChild(breakHead);
        breakCard.appendChild(this._el("p",
            "p3d-limits__intro",
            // Step455E: no paid matches/deposits in beta.
            "Ask to be excluded from demo matches. " +
            "Deposits and payouts are off in this beta. " +
            "Staff action the request and confirm it; " +
            "it does not start instantly."));
        const breakThirds = this._el("div",
            "p3d-limits__periods");
        breakThirds.setAttribute("role", "group");
        breakThirds.setAttribute("aria-label",
            "Break length");
        this._breakHours = this._breakHours || 24;
        const breakStart = this._el("button",
            "p3d-limits__ghost p3d-limits__break-start", "");
        breakStart.type = "button";
        if (!breakWiredEarly) {
            breakStart.setAttribute("data-soon",
                "TAKE A BREAK");
        }
        const paintBreak = () => {
            const label = this._breakHours === 24
                ? "24-HOUR" : `${this._breakHours / 24}-DAY`;
            breakStart.textContent =
                typeof this.onSelfExclusionRequest ===
                    "function"
                    ? (this.breakState === "sent"
                        ? "BREAK REQUEST SENT"
                        : this.breakState === "sending"
                            ? "SENDING\u2026"
                            : `REQUEST A ${label} BREAK`)
                    : `START A ${label} BREAK \u00b7 SOON`;
            for (const b of breakThirds.children || []) {
                b.setAttribute("aria-pressed", String(
                    Number(b.dataset?.hours) ===
                        this._breakHours));
            }
        };
        for (const [label, hours] of [
            ["24 hours", 24], ["7 days", 168],
            ["30 days", 720]
        ]) {
            const b = this._el("button",
                "p3d-limits__period", label);
            b.type = "button";
            if (b.dataset) b.dataset.hours = String(hours);
            b.setAttribute("aria-pressed",
                String(hours === this._breakHours));
            b.addEventListener("click", () => {
                this._breakHours = hours;
                paintBreak();
            });
            breakThirds.appendChild(b);
        }
        breakCard.appendChild(breakThirds);
        const breakWired =
            typeof this.onSelfExclusionRequest === "function";
        breakStart.disabled = !breakWired ||
            this.breakState === "sending" ||
            this.breakState === "sent";
        if (breakStart.disabled) {
            breakStart.setAttribute("aria-disabled", "true");
        }
        if (breakWired) {
            // Step421F1: confirm sheet first - the request
            // is sent only from START THE BREAK inside it.
            breakStart.addEventListener("click", () => {
                this._openBreakSheet();
            });
        }
        paintBreak();
        breakCard.appendChild(breakStart);
        breakCard.appendChild(this._el("p",
            "p3d-limits__intro",
            this.breakState === "sent"
                ? "Request sent. You are not excluded yet " +
                    "- staff will confirm when it starts. " +
                    "A break can't be ended early."
                : this.breakState === "error"
                    ? "Couldn't send the request. Check " +
                        "your connection and try again."
                    : breakWired
                        ? "A break can't be ended early."
                        : "A break can't be ended early. " +
                            "Not available yet."));
        rightCol.appendChild(breakCard);
        rightCol.appendChild(introEl);
        rightCol.appendChild(today);

        // Prototype T2 sections with no backing API yet: shown,
        // labelled SOON, and disabled - never fake-saved.
        for (const [label, text] of [
            ["LOSS LIMIT",
                "The most demo balance you can lose in " +
                "demo matches each day. " +
                "Not available yet - nothing here can be set."],
            ["HIGHEST TABLE",
                "Hide venues with an entry above a cap you pick. " +
                "Not available yet."],
            ["SELF-EXCLUSION",
                "Close money play for 6 months or more. " +
                "Not available yet - contact support to close your account."]
        ]) {
            const soon = this._el("section", "p3d-limits__card p3d-limits__soon");
            soon.setAttribute("aria-label", label);
            const soonHead = this._el("div", "p3d-limits__head");
            soonHead.append(
                this._el("span", "p3d-limits__label", label),
                this._el("span", "p3d-limits__tag", "Soon"));
            soon.appendChild(soonHead);
            soon.appendChild(this._el("p", "p3d-limits__intro", text));
            const off = this._el("button", "p3d-limits__ghost", "SOON");
            off.type = "button";
            off.disabled = true;
            off.setAttribute("aria-disabled", "true");
            off.setAttribute("data-soon", label);
            soon.appendChild(off);
            rightCol.appendChild(soon);
        }

        rightCol.appendChild(this._el("p", "p3d-limits__intro",
            "If playing stops being fun, stopping is the " +
            "right move. These tools are here so you decide " +
            "the rules before you play."));
        root.appendChild(this._backButton());
        this._restoreFocus(focusKey);
    }

    _captureFocus() {
        const doc = this.doc;
        const a = doc && doc.activeElement;
        if (!a || a === doc.body || !this.element ||
                typeof this.element.contains !== "function" ||
                !this.element.contains(a)) {
            return null;
        }
        return {
            label: typeof a.getAttribute === "function"
                ? a.getAttribute("aria-label") : null,
            text: (a.textContent || "").trim(),
            period: a.dataset ? a.dataset.period : null,
            isInput: a.tagName === "INPUT"
        };
    }

    _restoreFocus(key) {
        if (!key || !this.element ||
                typeof this.element.querySelectorAll !==
                    "function") {
            return;
        }
        const doc = this.doc;
        if (doc && doc.activeElement &&
                doc.activeElement !== doc.body) {
            return;
        }
        const items = [...this.element.querySelectorAll(
            "button, input")].filter((n) => !n.disabled);
        let target = key.isInput
            ? items.find((n) => n.tagName === "INPUT")
            : items.find((n) =>
                (key.period && n.dataset &&
                    n.dataset.period === key.period) ||
                (key.label && typeof n.getAttribute ===
                    "function" &&
                    n.getAttribute("aria-label") ===
                        key.label) ||
                (key.text &&
                    (n.textContent || "").trim() ===
                        key.text));
        if (!target) {
            // The control is gone/disabled now (SAVE after
            // saving the current limit): land on the
            // status message instead of <body>.
            target = this.messageEl || this.inputEl || null;
            if (target && typeof target.setAttribute ===
                    "function" &&
                    target.tagName !== "INPUT") {
                target.setAttribute("tabindex", "-1");
            }
        }
        if (target && typeof target.focus === "function") {
            target.focus();
        }
    }

    /** Sends a limit (or null: remove) and draws the server's answer. */
    async submit(next) {
        if (this.busy || !this.client) return null;
        this.busy = true;
        if (this.saveButton) this.saveButton.disabled = true;

        const result = next === null
            ? await this.client.removeLimit()
            : await this.client.setLimit(next.period, next.amountUnits);

        this.busy = false;
        if (!this.element) return result;

        if (!result.ok) {
            this.message = { tone: "bad",
                text: "Your limit couldn't be saved. Nothing has changed - try again." };
            this.render();
            return result;
        }

        this._accept(result);
        const { limit, pending } = result;
        this.message = result.applied === "LATER" && pending
            ? { tone: "ok", text: pending.remove
                ? `Saved. Your limit will be removed on ${when(pending.effectiveAt)}; until then ${limit ? describeLimit(limit) : "it"} still applies.`
                : `Saved. ${describeLimit(pending)} starts on ${when(pending.effectiveAt)}; until then ${describeLimit(limit)} still applies.` }
            : result.applied === "NOW" && limit
                ? { tone: "ok", text: `Saved. Your limit is ${describeLimit(limit)}, from now.` }
                : { tone: "ok", text: "No change - that is already your limit." };
        this.render();
        return result;
    }

    _openRemoveSheet(limit) {
        if (!this.element || this._sheetEl) return;
        const el = (t, c, x) => this._el(t, c, x);
        const sheet = el("div", "p3d-sheet p3d-limits__sheet");
        sheet.setAttribute("role", "dialog");
        sheet.setAttribute("aria-modal", "true");
        sheet.setAttribute("aria-label",
            "Remove your deposit limit?");
        const card = el("div", "p3d-sheet__card");
        card.append(
            el("h3", "p3d-sheet__title",
                "Remove your deposit limit?"),
            el("p", "p3d-sheet__sub",
                "Nothing changes for 24 hours. After " +
                "that, deposits have no cap until you " +
                "set a new limit."));
        const rows = el("div", "p3d-sheet__rows");
        for (const [k, v] of [
            ["Your limit now", describeLimit(limit)],
            ["Removal takes effect", "In 24 hours"],
            ["Until then", "Your limit still applies"]
        ]) {
            const row = el("div", "p3d-sheet__row");
            row.append(el("span", null, k),
                el("b", null, v));
            rows.appendChild(row);
        }
        card.appendChild(rows);
        card.appendChild(el("p", "p3d-sheet__note",
            "Keeping a limit is the safer choice. " +
            "You can set a new one here any time."));
        const confirm = el("button", "p3d-sheet__confirm",
            "Remove my limit");
        confirm.type = "button";
        confirm.setAttribute("data-surface",
            "limit-remove-confirm");
        const back = el("button", "p3d-sheet__back",
            "Keep my limit");
        back.type = "button";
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
        confirm.addEventListener("click", () => {
            confirm.disabled = true;
            sheet.remove?.();
            this._sheetEl = null;
            this.submit(null);
        });
        back.addEventListener("click", closeSheet);
        sheet.addEventListener("keydown", (event) => {
            if (!event) return;
            if (event.key === "Escape" ||
                    event.key === "Esc") {
                event.preventDefault?.();
                event.stopPropagation?.();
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
            event.preventDefault?.();
            next?.focus?.();
        });
        card.append(confirm, back);
        sheet.appendChild(card);
        this.element.appendChild(sheet);
        this._sheetEl = sheet;
        if (typeof back.focus === "function") {
            back.focus();
        }
    }

    _openBreakSheet() {
        if (!this.element || this._sheetEl) return;
        const el = (t, c, x) => this._el(t, c, x);
        const hours = this._breakHours || 24;
        const label = hours === 24
            ? "24-hour" : `${hours / 24}-day`;
        const wired =
            typeof this.onSelfExclusionRequest === "function";
        const sheet = el("div", "p3d-sheet p3d-limits__sheet");
        sheet.setAttribute("role", "dialog");
        sheet.setAttribute("aria-modal", "true");
        sheet.setAttribute("aria-label",
            `Start a ${label} break?`);
        const card = el("div", "p3d-sheet__card");
        card.append(
            el("h3", "p3d-sheet__title",
                `Start a ${label} break?`),
            el("p", "p3d-sheet__sub", wired
                ? "Staff action the request and confirm " +
                    "when it starts; it does not start " +
                    "instantly."
                : "Paid play stops now and comes back " +
                    "by itself."));
        const rows = el("div", "p3d-sheet__rows");
        for (const [k, v] of [
            // Step455E: beta truth - demo only, rails off.
            ["Demo matches and knockouts",
                wired ? "Paused once confirmed" : "Paused"],
            ["Deposits (off in beta)", "Stay off"],
            ["Practice and friendly games", "Stay open"],
            ["Withdrawals (off in beta)", "Stay off"],
            ["Length", label.replace("-", " ")]
        ]) {
            const row = el("div", "p3d-sheet__row");
            row.append(el("span", null, k),
                el("b", null, v));
            rows.appendChild(row);
        }
        card.appendChild(rows);
        card.appendChild(el("p", "p3d-sheet__note",
            "A break can't be ended early. Your demo " +
            "balance has no cash value, and deposits " +
            "and withdrawals stay off in this beta." +
            (wired
                ? " Staff confirm the request; " +
                    "nothing pauses until they do."
                : " Not available yet - nothing " +
                    "is paused by this preview.")));
        const confirm = el("button", "p3d-sheet__confirm",
            wired ? "Start the break"
                : "Start the break \u00b7 SOON");
        confirm.setAttribute("aria-label", wired
            ? "Request the break" : "Start the break soon");
        confirm.type = "button";
        confirm.setAttribute("data-surface",
            wired ? "break-confirm" : "break-confirm-soon");
        if (!wired) {
            confirm.disabled = true;
            confirm.setAttribute("aria-disabled", "true");
        } else {
            confirm.addEventListener("click", async () => {
                confirm.disabled = true;
                this.breakState = "sending";
                let result = null;
                try {
                    result = await this.onSelfExclusionRequest(
                        this._breakHours / 24);
                } catch { result = null; }
                this.breakState = result &&
                    result.ok === true ? "sent" : "error";
                sheet.remove?.();
                this._sheetEl = null;
                this.render();
            });
        }
        const back = el("button", "p3d-sheet__back",
            "Not now");
        back.type = "button";
        // Step436D: aria-modal must behave modal - focus
        // the safe button, trap Tab, Escape = Not now
        // (never Start the break), return focus.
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
        card.append(confirm, back);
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
    }
}
