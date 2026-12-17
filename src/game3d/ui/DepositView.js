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

import QRCode from "qrcode";
import { formatUsdt, UNITS_PER_USDT } from "../../shared/money.js";

export const DEPOSIT_MIN_USDT = 10;
export const POLL_MS = 5000;
export const STYLE_ID = "p3d-deposit";

const CSS = `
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
.p3d-deposit__ghost { min-height:44px; border-radius:12px; border:1px solid rgba(255,255,255,.18);
  background:transparent; color:inherit; font:inherit; font-weight:700; cursor:pointer; }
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
            : 25;
        this.note = typeof options.note === "string" ? options.note : null;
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
        this.element.setAttribute("aria-label", "Deposit USDT");
        if (parent) parent.appendChild(this.element);
        this.renderForm();
        return this.element;
    }

    // ---- step 1: amount ----
    renderForm(error = null) {
        const root = this.element;
        root.replaceChildren();
        root.appendChild(this._el("h2", "h p3d-deposit__title", "Deposit USDT · TRC-20"));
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
        for (const v of [10, 25, 50, 100]) {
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

        if (error) root.appendChild(this._el("p", "t sm p3d-deposit__error", error));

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
     * "GET ADDRESS FOR 25 USDT". Without a valid amount it says what
     * it does and the tap explains the minimum.
     */
    ctaText() {
        const units = this._requestUnits();
        return units === null
            ? "GET DEPOSIT ADDRESS"
            : `GET ADDRESS FOR ${formatUsdt(units)}`;
    }

    async open(button) {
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
            default: return "Couldn't open a deposit (" + String(reason) + ").";
        }
    }

    // ---- step 2: address + status ----
    async renderAddress() {
        const root = this.element;
        const d = this.deposit;
        root.replaceChildren();
        root.appendChild(this._el("h2", "h p3d-deposit__title", "Send exactly"));
        // payAmount is the provider's figure as a string ("25.0");
        // without it, the intent's own amount (formatUsdt already
        // says "USDT" - this used to print "25 USDT USDT").
        root.appendChild(this._el("div", "h go p3d-wallet__total",
            d.payAmount ? `${d.payAmount} USDT` : formatUsdt(d.amount)));

        const qrBox = this._el("div", "p3d-deposit__qr");
        const canvas = this._el("canvas");
        qrBox.appendChild(canvas);
        root.appendChild(qrBox);
        try {
            await QRCode.toCanvas(canvas, d.payAddress, { width: 200, margin: 1 });
        } catch {
            qrBox.replaceChildren(this._el("span", "", "QR unavailable"));
        }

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
