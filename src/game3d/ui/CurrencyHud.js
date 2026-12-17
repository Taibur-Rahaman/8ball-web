// ============================================================
// CURRENCY HUD (Wave 24-B, 2026-12-17)
// ============================================================
//
// Miniclip's top bar, on every screen that is not the table:
// avatar + level (tap = profile), USDT and Coins chips (tap =
// wallet / shop), mail with its unread badge (notifications
// are a badge now, not a nav page), and the gear (settings).
// The lobby carries the same furniture in its own header, so
// main3d hides this bar there and on LOGIN/MATCH; every other
// screen gets it.
//
// Display only. Figures are whatever the server last reported
// (fed by main3d); unknown renders as "—", never a guessed 0.
// Taps only ask to navigate, by id.

import { formatUsdt } from "../../shared/money.js";

const STYLE_ID = "pool3d-hud-style";

const CSS = `
.p3d-hud {
    position: fixed; top: 0; left: 0; right: 0; z-index: 45;
    display: none; align-items: center; gap: 8px;
    padding: calc(6px + env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) 6px max(10px, env(safe-area-inset-left));
    background: linear-gradient(180deg, rgba(7,9,6,0.96), rgba(7,9,6,0.82));
    border-bottom: 1px solid rgba(243,198,73,0.28);
}
.p3d-hud--show { display: flex; }
.p3d-hud__spacer { flex: 1 1 auto; }
.p3d-hud__chip, .p3d-hud__icon-btn, .p3d-hud__identity {
    display: inline-flex; align-items: center; gap: 6px;
    min-height: 40px; padding: 4px 10px; border-radius: 999px;
    border: 1px solid rgba(255,255,255,0.18);
    background: rgba(255,255,255,0.06); color: rgba(255,255,255,0.92);
    font: 700 12px/1 system-ui, sans-serif; letter-spacing: 0.04em;
    cursor: pointer; -webkit-tap-highlight-color: transparent;
}
.p3d-hud__chip--usdt { border-color: #28a745; background: linear-gradient(180deg,#153e1b,#0a220e); color: #3ddc6b; }
.p3d-hud__chip--coins { border-color: rgba(243,198,73,0.6); color: var(--p3d-gold, #e9c877); }
.p3d-hud__plus { font-weight: 800; opacity: 0.85; }
.p3d-hud__avatar {
    width: 28px; height: 28px; border-radius: 50%; flex: 0 0 auto;
    display: inline-flex; align-items: center; justify-content: center;
    background: radial-gradient(circle at 35% 30%, #3a3a3a, #101010);
    border: 2px solid rgba(243,198,73,0.65); color: #fff; font-size: 12px;
}
.p3d-hud__level { opacity: 0.85; font-size: 11px; }
.p3d-hud__icon-btn { position: relative; padding: 4px 9px; }
.p3d-hud__icon { width: 20px; height: 20px; display: inline-flex; }
.p3d-hud__icon svg { width: 100%; height: 100%; display: block; }
.p3d-hud__badge {
    position: absolute; top: -4px; right: -4px; min-width: 18px;
    padding: 1px 5px; border-radius: 999px; background: #d93b3b;
    color: #fff; font-size: 10px; font-weight: 800; text-align: center;
}
.p3d-hud__badge--hidden { display: none; }
@media (max-width: 520px) { .p3d-hud__level { display: none; } }
`;

function ensureStyle(doc) {
    if (!doc.head || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

/** Badge text for a count; "" hides. Pure. */
export function hudBadgeText(count) {
    const n = Number.isInteger(count) && count > 0 ? count : 0;
    return n === 0 ? "" : (n > 99 ? "99+" : String(n));
}

export default class CurrencyHud {

    /**
     * @param {object} options
     * @param {(id: string) => void} options.onNavigate
     * @param {Record<string,string>} [options.icons] - mail/settings svgs
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            onNavigate = null,
            icons = {},
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        this.onNavigate = onNavigate;
        this.doc = doc;
        this.visible = false;
        this.element = null;
        if (!doc) return;
        ensureStyle(doc);
        const el = (t, c, x) => {
            const n = doc.createElement(t);
            if (c) n.className = c;
            if (x !== undefined) n.textContent = x;
            return n;
        };
        const go = (id) => () => {
            if (typeof this.onNavigate === "function") {
                this.onNavigate(id);
            }
        };
        this.element = el("div", "p3d-hud");
        this.element.setAttribute?.("aria-label", "Balance and mail");

        this.identityButton = el("button", "p3d-hud__identity");
        this.identityButton.type = "button";
        this.identityButton.setAttribute?.("aria-label", "Your profile");
        this.avatarEl = el("span", "p3d-hud__avatar", "8");
        this.levelEl = el("span", "p3d-hud__level", "");
        this.identityButton.append(this.avatarEl, this.levelEl);
        this.identityButton.addEventListener("click", go("profile"));

        this.usdtButton = el("button", "p3d-hud__chip p3d-hud__chip--usdt");
        this.usdtButton.type = "button";
        this.usdtButton.setAttribute?.("aria-label", "USDT balance, open wallet");
        this.usdtEl = el("span", "p3d-hud__amount", "— USDT");
        this.usdtButton.append(this.usdtEl,
            el("span", "p3d-hud__plus", "+"));
        this.usdtButton.addEventListener("click", go("wallet"));

        this.coinsButton = el("button", "p3d-hud__chip p3d-hud__chip--coins");
        this.coinsButton.type = "button";
        this.coinsButton.setAttribute?.("aria-label", "Coins balance, open shop");
        this.coinsEl = el("span", "p3d-hud__amount", "— Coins");
        this.coinsButton.append(this.coinsEl,
            el("span", "p3d-hud__plus", "+"));
        this.coinsButton.addEventListener("click", go("shop"));

        this.mailButton = el("button", "p3d-hud__icon-btn");
        this.mailButton.type = "button";
        this.mailButton.setAttribute?.("aria-label", "Mail and notifications");
        const mailIcon = el("span", "p3d-hud__icon");
        mailIcon.setAttribute?.("aria-hidden", "true");
        if (icons.mail) mailIcon.innerHTML = icons.mail;
        this.badgeEl = el("span", "p3d-hud__badge p3d-hud__badge--hidden", "");
        this.mailButton.append(mailIcon, this.badgeEl);
        this.mailButton.addEventListener("click", go("notifications"));

        this.settingsButton = el("button", "p3d-hud__icon-btn");
        this.settingsButton.type = "button";
        this.settingsButton.setAttribute?.("aria-label", "Settings");
        const gearIcon = el("span", "p3d-hud__icon");
        gearIcon.setAttribute?.("aria-hidden", "true");
        if (icons.settings) gearIcon.innerHTML = icons.settings;
        this.settingsButton.appendChild(gearIcon);
        this.settingsButton.addEventListener("click", go("settings"));

        this.element.append(this.identityButton,
            el("span", "p3d-hud__spacer"),
            this.usdtButton, this.coinsButton,
            this.mailButton, this.settingsButton);
    }

    show(visible) {
        this.visible = visible === true;
        if (this.element) {
            this.element.className = "p3d-hud" +
                (this.visible ? " p3d-hud--show" : "");
        }
    }

    /** Server-reported USDT balance in smallest units, or null. */
    setUsdtUnits(units) {
        if (!this.usdtEl) return;
        this.usdtEl.textContent = Number.isSafeInteger(units)
            ? formatUsdt(units, { group: true })
            : "— USDT";
    }

    setCoins(coins) {
        if (!this.coinsEl) return;
        this.coinsEl.textContent =
            Number.isSafeInteger(coins) && coins >= 0
                ? `${coins.toLocaleString("en-US")} Coins`
                : "— Coins";
    }

    setIdentity({ username = null, level = null } = {}) {
        if (this.avatarEl && typeof username === "string" &&
            username.trim()) {
            this.avatarEl.textContent =
                username.trim().slice(0, 1).toUpperCase();
        }
        if (this.levelEl) {
            this.levelEl.textContent =
                Number.isInteger(level) && level > 0
                    ? `Lv.${level}` : "";
        }
    }

    setNotificationUnread(count) {
        if (!this.badgeEl) return;
        const text = hudBadgeText(count);
        this.badgeEl.textContent = text;
        this.badgeEl.className = "p3d-hud__badge" +
            (text ? "" : " p3d-hud__badge--hidden");
        this.mailButton?.setAttribute?.("aria-label", text
            ? `Mail and notifications, ${count} unread`
            : "Mail and notifications");
    }
}
