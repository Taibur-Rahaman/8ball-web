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
// The one thing it does work out is the button's wording before the
// tap - "applies now" or "applies in 24 hours" - with the same rule
// the server uses (ResponsiblePlayService.isTighter). The answer
// that comes back is what the screen then says happened.

import { formatUsdt, UNITS_PER_USDT } from "../../shared/money.js";

export const STYLE_ID = "p3d-limits";

export const PERIOD_WORDS = Object.freeze({
    DAY: Object.freeze({ tab: "Daily", per: "a day", used: "today",
        resets: "Resets at 00:00 UTC" }),
    WEEK: Object.freeze({ tab: "Weekly", per: "a week", used: "this week",
        resets: "Resets Monday 00:00 UTC" }),
    MONTH: Object.freeze({ tab: "Monthly", per: "a month", used: "this month",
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
.p3d-limits { display:flex; flex-direction:column; gap:14px; padding:16px;
  padding-bottom:calc(16px + env(safe-area-inset-bottom,0px)); color:var(--arena-text,#EDEFE8); }
.p3d-limits__title { margin:0; font:900 24px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.02em; }
.p3d-limits__intro { margin:0; font-size:13px; line-height:1.45; color:rgba(237,239,232,.66); }
.p3d-limits__card { display:flex; flex-direction:column; gap:12px; padding:14px 16px; border-radius:18px;
  border:1px solid #2a3a26; background:linear-gradient(180deg,#141b12 0%,#0a0d09 100%); }
.p3d-limits__head { display:flex; justify-content:space-between; align-items:baseline; gap:10px; }
.p3d-limits__label { font:700 14px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.08em; color:#A3AA9E; }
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
.p3d-limits__unit { font-weight:700; color:rgba(237,239,232,.6); }
.p3d-limits__used { font-size:13px; color:rgba(237,239,232,.8); }
.p3d-limits__bar { height:6px; border-radius:3px; background:rgba(255,255,255,.08); overflow:hidden; }
.p3d-limits__fill { height:100%; background:var(--arena-lime,#C6FF5A); border-radius:3px; }
.p3d-limits__fill--full { background:#FF8A85; }
.p3d-limits__pending { display:flex; flex-direction:column; gap:8px; padding:10px 12px; border-radius:12px;
  background:rgba(90,176,255,.08); border:1px solid rgba(90,176,255,.35); font-size:13px; line-height:1.45; }
.p3d-limits__primary { min-height:52px; border-radius:12px; border:1px solid rgba(198,255,90,.55);
  background:linear-gradient(180deg,var(--arena-lime,#C6FF5A) 0%,var(--arena-lime-2,#9BE22D) 100%); color:#0B0F05;
  font:800 15px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.08em; cursor:pointer; }
.p3d-limits__primary[disabled] { opacity:.5; cursor:default; }
.p3d-limits__ghost { min-height:44px; border-radius:12px; border:1px solid rgba(237,239,232,.18); background:transparent;
  color:inherit; font:700 14px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.08em; cursor:pointer; }
.p3d-limits__link { align-self:flex-start; background:none; border:0; padding:4px 0; color:rgba(237,239,232,.6);
  font-size:13px; text-decoration:underline; cursor:pointer; }
.p3d-limits__message { margin:0; font-size:13px; line-height:1.45; }
.p3d-limits__message--ok { color:var(--arena-lime,#C6FF5A); }
.p3d-limits__message--bad { color:#FF8A85; }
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
        this.element = this._el("section", "p3d-limits");
        this.element.setAttribute("aria-label", "Limits");
        if (parent) parent.appendChild(this.element);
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
            this._el("h2", "p3d-limits__title", "LIMITS"),
            this._el("p", "p3d-limits__intro", "Loading your limits…"));
    }

    renderUnavailable() {
        const retry = this._el("button", "p3d-limits__ghost", "TRY AGAIN");
        retry.type = "button";
        retry.addEventListener("click", () => { this.renderLoading(); this.load(); });
        this.element.replaceChildren(
            this._el("h2", "p3d-limits__title", "LIMITS"),
            this._el("p", "p3d-limits__message p3d-limits__message--bad",
                "Your limits couldn't be loaded just now."),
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
        root.replaceChildren();

        root.appendChild(this._el("h2", "p3d-limits__title", "LIMITS"));
        root.appendChild(this._el("p", "p3d-limits__intro",
            "Lowering a limit works straight away. Raising or removing one " +
            "takes 24 hours, so a bad session can't change it on the spot."));

        const card = this._el("section", "p3d-limits__card");
        card.setAttribute("aria-label", "Deposit limit");

        const head = this._el("div", "p3d-limits__head");
        head.append(
            this._el("span", "p3d-limits__label", "DEPOSIT LIMIT"),
            this._el("span", "p3d-limits__resets",
                limit ? PERIOD_WORDS[limit.period].resets : "None set"));
        card.appendChild(head);

        const save = this._el("button", "p3d-limits__primary", "");
        save.type = "button";
        const refresh = () => {
            save.textContent = this.saveLabel();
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
        card.appendChild(box);
        this.inputEl = input;

        if (usage) {
            const words = PERIOD_WORDS[usage.period];
            card.appendChild(this._el("div", "p3d-limits__used",
                `Deposited ${words.used}: ${formatUsdt(usage.usedUnits)} of ` +
                `${formatUsdt(usage.limitUnits)} · ${formatUsdt(usage.remainingUnits)} left`));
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
        card.appendChild(save);
        this.saveButton = save;

        if (limit && !(pending && pending.remove)) {
            const remove = this._el("button", "p3d-limits__link",
                "Remove my limit (takes 24 hours)");
            remove.type = "button";
            remove.addEventListener("click", () => this.submit(null));
            card.appendChild(remove);
            this.removeButton = remove;
        }

        if (this.message) {
            card.appendChild(this._el("p",
                `p3d-limits__message p3d-limits__message--${this.message.tone}`,
                this.message.text));
        }

        root.appendChild(card);

        const check = this._el("section", "p3d-limits__card");
        check.setAttribute("aria-label", "Time check");
        check.appendChild(this._el("span", "p3d-limits__label", "TIME CHECK"));
        check.appendChild(this._el("p", "p3d-limits__intro",
            "Every 30 minutes, the lobby shows how long you've been playing " +
            "and your result for the session."));
        root.appendChild(check);

        root.appendChild(this._backButton());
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

    destroy() {
        if (this.element && this.element.parentNode) {
            this.element.parentNode.removeChild(this.element);
        }
        this.element = null;
    }
}
