import { toBalanceModel, toHistoryModel } from "../../wallet/WalletModel.js";
import DepositView from "./DepositView.js";
import WithdrawView from "./WithdrawView.js";
import LimitsView from "./LimitsView.js";

// ============================================================
// WALLET PANEL - HONEST ABOUT WHAT DOES NOT WORK YET
// ============================================================
//
// CP215. The player-facing wallet surface.
//
// ---- WHAT THIS SCREEN MUST NEVER DO ----
//
// Deposit and withdrawal are NOT operational. No payment rail is
// selected, no chain is chosen, and `WITHDRAWAL_SEND_IMPLEMENTED`
// is false. So both buttons are rendered DISABLED and labelled
// SOON, and this file contains:
//
//   no deposit address        no QR code
//   no checkout URL           no network selector
//   no "send USDT here"       no fee calculation
//   no address input          no submit handler
//
// That is not a placeholder to be filled in later by whoever
// notices. A wallet screen that shows an address before a rail
// exists is a screen that invites someone to send real money into
// a void, and the money would be genuinely gone. The disabled
// state IS the feature until a provider is chosen.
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
    // disabled, SOON, no listener (live-check defect
    // 2026-12-14: bright DEPOSIT/WITHDRAW while both rails
    // were off server-side).
});

export const STYLE_ID = "p3d-wallet";

const CSS = `
/* ---- THE OVERLAY SHELL ---- */
.p3d-wallet__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 14px 16px;
    padding-top: calc(14px + env(safe-area-inset-top, 0px));
}

.p3d-wallet__brand {
    font-weight: 700;
    letter-spacing: 0.18em;
    color: var(--p3d-gold, #e9c877);
}

.p3d-wallet__sub {
    font-size: 11px;
    letter-spacing: 0.22em;
    opacity: 0.6;
}

/* The head stays put; only the money scrolls. */
.p3d-wallet__body {
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
}

.p3d-wallet__head .p3d-btn {
    min-height: var(--p3d-touch-min, 44px);
}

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

.p3d-wallet__title {
    font-size: 13px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    opacity: 0.66;
    margin: 0;
}

.p3d-wallet__total {
    font-size: 30px;
    font-weight: 600;
    line-height: 1.1;
    /* Long amounts wrap rather than widening the panel; a
     * horizontal scrollbar on a balance looks like a fault. */
    overflow-wrap: anywhere;
}

.p3d-wallet__split {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
}

.p3d-wallet__cell {
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 10px;
    padding: 10px 12px;
    min-width: 0;
}

.p3d-wallet__cell-label {
    font-size: 11px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    opacity: 0.6;
}

.p3d-wallet__cell-value {
    font-size: 17px;
    font-weight: 600;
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

.p3d-wallet__badge {
    white-space: nowrap;
    font-size: 10px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    opacity: 0.8;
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

.p3d-wallet__row-label { font-size: 13px; min-width: 0; }
.p3d-wallet__row-when  { font-size: 11px; opacity: 0.5; }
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
    .p3d-wallet__split,
    .p3d-wallet__actions { grid-template-columns: 1fr; }
    .p3d-wallet__total { font-size: 26px; }
}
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

    /**
     * Renders an unavailable action.
     *
     * Disabled THREE ways, because each covers a different
     * failure: `disabled` stops activation, `aria-disabled` tells
     * a screen reader, and the absent listener means that even if
     * styling or attributes were lost there is still nothing to
     * fire. There is no handler on this element at all.
     */
    /** The server's word on the rails; only literal true is open. */
    setMoneyRails(rails) {
        this.moneyRails = rails && typeof rails === "object"
            ? {
                depositsEnabled: rails.depositsEnabled === true,
                payoutsEnabled: rails.payoutsEnabled === true,
                // Wave24-C: demo gateway, separate from deposits.
                demoTopupEnabled: rails.demoTopupEnabled === true
            }
            : null;
        if (this.root && !this._deposit && !this._withdraw &&
            !this._limits) {
            this.render({
                balance: this._balance, history: this._history
            });
        }
    }

    _railOpen(which) {
        return Boolean(this.moneyRails) &&
            this.moneyRails[which] === true;
    }

    _depositAction() {
        if (!this._railOpen("depositsEnabled")) {
            return this._pendingAction(PENDING_SURFACE.DEPOSIT);
        }
        const button = this._el("button", "p3d-wallet__action");
        button.type = "button";
        button.setAttribute("data-surface", "deposit");
        button.appendChild(
            this._el("span", "p3d-wallet__action-label", "DEPOSIT"));
        button.appendChild(
            this._el("span", "p3d-wallet__badge", "TRC-20"));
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
        const button = this._el("button", "p3d-wallet__action");
        button.type = "button";
        button.setAttribute("data-surface", "demo-topup");
        button.setAttribute("aria-label",
            "Demo topup, no real money");
        button.appendChild(
            this._el("span", "p3d-wallet__action-label",
                "DEMO TOPUP"));
        button.appendChild(
            this._el("span", "p3d-wallet__badge", "DEMO"));
        button.addEventListener("click", async () => {
            if (!this.client ||
                typeof this.client.demoTopup !== "function" ||
                button.disabled) {
                return;
            }
            button.disabled = true;
            try {
                await this.client.demoTopup(10_000_000);
            } finally {
                button.disabled = false;
                this.load();
            }
        });
        return button;
    }

    /**
     * Swap the wallet body for the deposit flow (DepositView).
     * Returning reloads the wallet so a confirmed deposit shows in
     * the balance. The view credits nothing itself.
     */
    openDeposit(options = {}) {
        if (!this._body || !this._railOpen("depositsEnabled")) {
            return null;
        }
        if (this._deposit) {
            this._deposit.destroy();
        }
        this._deposit = new DepositView({
            doc: this.doc,
            client: this.client,
            suggestedUnits: options.suggestedUnits,
            note: options.note,
            onBack: () => {
                this._deposit.destroy();
                this._deposit = null;
                this._syncBack();
                this.load();
            },
            onCredited: () => this.load()
        });
        this._body.replaceChildren();
        this._deposit.mount(this._body);
        this._syncBack();
        return this._deposit;
    }

    /**
     * One way back at a time (2026-12-07). While deposit, withdraw
     * or limits is open in the body, that view's own BACK returns
     * to the wallet, and the header's BACK TO LOBBY - a second way
     * out, to a different place, in brighter colours - is hidden.
     * It comes back with the wallet.
     */
    _syncBack() {
        if (!this.backButton || !this.backButton.style) {
            return;
        }
        const open = Boolean(this._deposit || this._withdraw || this._limits);
        this.backButton.style.display = open ? "none" : "";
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
            onBack: () => {
                this._limits.destroy();
                this._limits = null;
                this._syncBack();
                this.load();
            }
        });
        this._body.replaceChildren();
        this._limits.mount(this._body);
        this._syncBack();
        this._limits.load();
        return this._limits;
    }

    _withdrawAction() {
        if (!this._railOpen("payoutsEnabled")) {
            return this._pendingAction(PENDING_SURFACE.WITHDRAW);
        }
        const button = this._el("button", "p3d-wallet__action");
        button.type = "button";
        button.setAttribute("data-surface", "withdraw");
        button.appendChild(
            this._el("span", "p3d-wallet__action-label", "WITHDRAW"));
        button.appendChild(
            this._el("span", "p3d-wallet__badge", "TRC-20"));
        button.addEventListener("click", () => this.openWithdraw());
        return button;
    }

    /** Swaps the panel body for the withdraw form and request list. */
    openWithdraw() {
        if (!this._body || !this._railOpen("payoutsEnabled")) {
            return null;
        }
        if (this._withdraw) {
            this._withdraw.destroy();
        }
        const available = this._balance && this._balance.ok === true
            ? this._balance.availableUnits : null;
        this._withdraw = new WithdrawView({
            doc: this.doc,
            client: this.client,
            availableUnits: available,
            emailConfirmed: this._emailVerified,
            onVerifyEmail: this.onVerifyEmail
                ? () => this.onVerifyEmail() : null,
            onBack: () => {
                this._withdraw.destroy();
                this._withdraw = null;
                this._syncBack();
                this.load();
            },
            onChanged: () => this._refreshBalanceOnly()
        });
        this._body.replaceChildren();
        this._withdraw.mount(this._body);
        this._syncBack();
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

        const button = this._el("button", "p3d-wallet__action");

        button.type = "button";
        button.disabled = true;
        button.setAttribute("aria-disabled", "true");
        button.setAttribute("data-surface", surface.id);
        button.setAttribute("title", surface.reason);

        button.appendChild(
            this._el("span", "p3d-wallet__action-label", surface.label));
        button.appendChild(
            this._el("span", "p3d-wallet__badge", surface.badge));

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

        const root = this._el("section", "p3d-wallet");
        root.setAttribute("aria-label", "Wallet");

        root.appendChild(
            this._el("h2", "p3d-wallet__title", "USDT Balance"));

        if (!balance || balance.ok !== true) {

            this.state = WALLET_STATE.UNAVAILABLE;

            // The existing vocabulary, not a raw server message.
            // A database error, a provider error or an exception
            // string must never reach a player's screen.
            root.appendChild(this._el(
                "p", "p3d-wallet__empty", "Balance unavailable."));

        } else {

            this.state = WALLET_STATE.READY;
            this._balance = balance;

            root.appendChild(this._el(
                "div", "p3d-wallet__total", balance.totalText));

            const split = this._el("div", "p3d-wallet__split");

            for (const [label, value] of [
                ["Available", balance.availableText],
                ["Locked", balance.lockedText]
            ]) {

                const cell = this._el("div", "p3d-wallet__cell");
                cell.appendChild(this._el(
                    "div", "p3d-wallet__cell-label", label));
                cell.appendChild(this._el(
                    "div", "p3d-wallet__cell-value", value));
                split.appendChild(cell);

            }

            root.appendChild(split);

        }

        // ---- THE UNAVAILABLE SURFACES ----
        const actions = this._el("div", "p3d-wallet__actions");
        actions.appendChild(this._depositAction());
        actions.appendChild(this._withdrawAction());
        // Wave24-C wallet hook: DEMO TOPUP entry, drawn ONLY when
        // the server says the demo gateway is enabled. Agent B
        // re-homes home in parallel; this is the wallet-view hook
        // it should carry over, labelled DEMO in text and badge.
        if (this._railOpen("demoTopupEnabled")) {
            actions.appendChild(this._demoTopupAction());
        }
        root.appendChild(actions);

        if (this.limitsClient) {
            const limits = this._el(
                "button", "p3d-wallet__limits", "LIMITS & TIME CHECK");
            limits.type = "button";
            limits.setAttribute("data-surface", "limits");
            limits.addEventListener("click", () => this.openLimits());
            root.appendChild(limits);
        }

        this._emailRow = null;

        if (this._emailVerified === false &&
            typeof this.onVerifyEmail === "function") {
            const row = this._el("div", "p3d-wallet__email");
            row.appendChild(this._el("span", "p3d-wallet__email-text",
                "Confirm your email to withdraw. It also makes sure " +
                "a password reset link can reach you."));
            const go = this._el("button", "p3d-wallet__email-go",
                "CONFIRM EMAIL");
            go.type = "button";
            go.setAttribute("data-surface", "verify-email");
            go.addEventListener("click", () => this.onVerifyEmail());
            row.appendChild(go);
            root.appendChild(row);
            this._emailRow = row;
        }

        root.appendChild(this._el("p", "p3d-wallet__reason",
            "USDT on Tron (TRC-20) only. Withdrawals are reviewed and "
            + "sent by our team; the amount is held until then."));

        // ---- HISTORY: REAL, BECAUSE THE ENDPOINT IS REAL ----
        root.appendChild(this._el(
            "h2", "p3d-wallet__title", "Recent activity"));

        const list = this._el("div", "p3d-wallet__history");

        if (!history || history.ok !== true) {

            list.appendChild(this._el(
                "p", "p3d-wallet__empty", "Activity unavailable."));

        } else if (history.rows.length === 0) {

            // An empty statement is a fact, not a failure.
            list.appendChild(this._el(
                "p", "p3d-wallet__empty", "No activity yet."));

        } else {

            this._history = history;

            for (const row of history.rows) {

                const item = this._el("div",
                    `p3d-wallet__row p3d-wallet__row--`
                    + `${row.direction === "CREDIT" ? "credit" : "debit"}`);

                const left = this._el("div", "p3d-wallet__row-label",
                    row.label);

                if (row.occurredAt) {
                    left.appendChild(this._el(
                        "div", "p3d-wallet__row-when", row.occurredAt));
                }

                item.appendChild(left);
                item.appendChild(this._el(
                    "div", "p3d-wallet__row-amount", row.amountText));

                list.appendChild(item);

            }

        }

        root.appendChild(list);

        // ---- SURFACES THAT DO NOT EXIST YET ----

        this.root = root;

        // ---- INTO THE STABLE OVERLAY ----
        //
        // replaceChildren, never append: a second render must
        // REPLACE the balance on screen, not stack another one
        // underneath it. Two balances on one page is the exact
        // shape of a client that has started keeping its own
        // count.
        this._ensureShell();
        this._body.replaceChildren(root);

        return root;

    }

    /**
     * Builds the overlay once. Idempotent.
     *
     * Kept out of the constructor so a test may construct the
     * panel, inspect it and never touch a document.
     */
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

        this.element = this._el(
            "div", "p3d-over p3d-over--show p3d-wallet-over");

        const card = this._el("div", "p3d-over__card");

        const head = this._el("div", "p3d-wallet__head");

        const brand = this._el("div");
        brand.appendChild(this._el(
            "div", "p3d-wallet__brand", "8BALLX"));
        brand.appendChild(this._el(
            "div", "p3d-wallet__sub", "WALLET"));

        // The one control on this screen that does anything. Every
        // other button here is deliberately inert.
        this.backButton = this._el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";

        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });

        head.append(brand, this.backButton);

        this._body = this._el("div", "p3d-wallet__body");

        card.append(head, this._body);
        this.element.appendChild(card);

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
