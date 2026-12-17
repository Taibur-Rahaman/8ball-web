// ============================================================
// SHOP (Wave 24-B, 2026-12-17)
// ============================================================
//
// Sir's decision: the SHOP icon stays on home even while
// deposits are OFF - but honestly. While the server says the
// deposit rail is closed this screen says DEPOSIT SOON in
// plain words and sells no USDT; what it does is gather the
// money-adjacent destinations that were scattered (wallet,
// cues, free rewards) into one place, Miniclip-style.
//
// Display only: balances are the server's, fed by main3d;
// taps only navigate by id. Nothing here can take a payment.

const STYLE_ID = "pool3d-shop-style";

const CSS = `
.p3d-shop__card { width: min(560px, 96vw); max-height: 92vh; padding: clamp(14px,2vw,26px); border-radius: 14px; background: rgba(20,15,12,0.96); text-align: left; }
.p3d-shop__eyebrow { font: 700 10px/1 system-ui, sans-serif; letter-spacing: 0.2em; opacity: 0.65; }
.p3d-shop__title { font: 800 clamp(22px,5vw,32px)/1.1 system-ui, sans-serif; letter-spacing: 0.06em; color: var(--p3d-gold, #e9c877); }
.p3d-shop__soon { margin: 14px 0; padding: 14px; border-radius: 12px; border: 1px dashed rgba(243,198,73,0.55); background: rgba(243,198,73,0.07); }
.p3d-shop__soon-title { font: 800 16px/1.2 system-ui, sans-serif; letter-spacing: 0.08em; }
.p3d-shop__line { margin-top: 6px; font-size: 13px; line-height: 1.45; opacity: 0.85; }
.p3d-shop__balances { display: flex; gap: 10px; flex-wrap: wrap; margin: 12px 0; }
.p3d-shop__balance { flex: 1 1 140px; padding: 12px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.04); }
.p3d-shop__balance-label { font: 700 10px/1 system-ui, sans-serif; letter-spacing: 0.16em; opacity: 0.65; }
.p3d-shop__balance-value { margin-top: 5px; font: 800 18px/1.1 system-ui, sans-serif; }
.p3d-shop__rows { display: grid; gap: 10px; margin-top: 14px; }
.p3d-shop__row { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 56px; padding: 12px 14px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.05); color: inherit; cursor: pointer; text-align: left; }
.p3d-shop__row-title { font: 800 14px/1.2 system-ui, sans-serif; letter-spacing: 0.06em; }
.p3d-shop__row-sub { margin-top: 3px; font-size: 12px; opacity: 0.75; }
.p3d-shop__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
`;

function ensureStyle(doc) {
    if (!doc.head || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

export default class ShopView {

    constructor(options = {}) {
        const {
            onNavigate = null,
            onBack = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        this.onNavigate = onNavigate;
        this.onBack = onBack;
        this.doc = doc;
        this.moneyRails = null;
        this.element = null;
        if (doc) this._build();
    }

    _el(tag, className, text) {
        const n = this.doc.createElement(tag);
        if (className) n.className = className;
        if (text !== undefined) n.textContent = text;
        return n;
    }

    _build() {
        ensureStyle(this.doc);
        const el = (t, c, x) => this._el(t, c, x);
        this.element = el("div", "p3d-scrim p3d-scrim--show p3d-shop");
        this.card = el("div", "p3d-panel p3d-shop__card");
        const head = el("div", "p3d-shop__head");
        const titles = el("div");
        titles.append(el("div", "p3d-shop__eyebrow", "CUES · COINS · USDT"),
            el("div", "p3d-shop__title", "SHOP"));
        this.backButton = el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") this.onBack();
        });
        head.append(titles, this.backButton);
        this.card.appendChild(head);

        this.soonEl = el("div", "p3d-shop__soon");
        this.soonTitleEl = el("div", "p3d-shop__soon-title",
            "DEPOSIT SOON");
        this.soonEl.append(this.soonTitleEl,
            el("div", "p3d-shop__line",
                "USDT deposits are not open yet, so there is " +
                "nothing to buy with real money here. Coins are " +
                "free - earn them by playing and from daily " +
                "rewards - and cues can be browsed and equipped."));
        this.card.appendChild(this.soonEl);

        const balances = el("div", "p3d-shop__balances");
        const usdt = el("div", "p3d-shop__balance");
        usdt.append(el("div", "p3d-shop__balance-label", "USDT"),
            this.usdtEl = el("div", "p3d-shop__balance-value", "—"));
        const coins = el("div", "p3d-shop__balance");
        coins.append(el("div", "p3d-shop__balance-label", "COINS"),
            this.coinsEl = el("div", "p3d-shop__balance-value", "—"));
        balances.append(usdt, coins);
        this.card.appendChild(balances);

        const rows = el("div", "p3d-shop__rows");
        this.rows = {};
        for (const [id, title, sub] of [
            ["cues", "CUES", "Your collection, stats and equip"],
            ["rewards", "FREE REWARDS", "Daily rewards, Coins and skins"],
            ["wallet", "WALLET", "Balance, history and limits"]
        ]) {
            const row = el("button", "p3d-shop__row");
            row.type = "button";
            const text = el("span");
            text.append(el("div", "p3d-shop__row-title", title),
                el("div", "p3d-shop__row-sub", sub));
            row.append(text, el("span", null, "›"));
            row.addEventListener("click", () => {
                if (typeof this.onNavigate === "function") {
                    this.onNavigate(id);
                }
            });
            this.rows[id] = row;
            rows.appendChild(row);
        }
        this.card.appendChild(rows);
        this.element.appendChild(this.card);
    }

    mount(parent) {
        if (parent && this.element) parent.appendChild(this.element);
        return this.element;
    }

    /** Server's word on the rails; only literal true opens deposit copy. */
    setMoneyRails(rails) {
        this.moneyRails = rails && typeof rails === "object"
            ? { depositsEnabled: rails.depositsEnabled === true }
            : null;
        if (this.soonTitleEl) {
            const open = this.moneyRails &&
                this.moneyRails.depositsEnabled;
            this.soonTitleEl.textContent = open
                ? "DEPOSITS OPEN IN WALLET" : "DEPOSIT SOON";
        }
    }

    setBalances({ usdtText = null, coins = null } = {}) {
        if (this.usdtEl && typeof usdtText === "string") {
            this.usdtEl.textContent = usdtText;
        }
        if (this.coinsEl && Number.isSafeInteger(coins)) {
            this.coinsEl.textContent =
                `${coins.toLocaleString("en-US")} Coins`;
        }
    }
}
