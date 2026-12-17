// ============================================================
// NAV DRAWER (Wave 24-B, 2026-12-17)
// ============================================================
//
// The drawer that replaced the 15-item nav rail. Home shows
// ~6 icons and big mode buttons; this carries EVERY
// destination (HomeShell.DRAWER_ITEMS) grouped Play / Social /
// You / Money, so nothing the rail reached is lost.
//
// It only asks to go somewhere: an id goes to onNavigate, the
// same handler the rail used. No stake or match can pass
// through it.

import { DRAWER_ITEMS, DRAWER_GROUPS } from "./HomeShell.js";

const STYLE_ID = "pool3d-drawer-style";

const CSS = `
.p3d-drawer { position: fixed; inset: 0; z-index: 60; display: none; }
.p3d-drawer--show { display: block; }
.p3d-drawer__scrim { position: absolute; inset: 0; background: rgba(4,6,4,0.62); }
.p3d-drawer__panel {
    position: absolute; top: 0; bottom: 0; left: 0;
    width: min(320px, 86vw); overflow-y: auto;
    padding: calc(14px + env(safe-area-inset-top)) 14px calc(18px + env(safe-area-inset-bottom));
    background: rgba(14,11,8,0.98);
    border-right: 1px solid rgba(243,198,73,0.35);
    box-shadow: 12px 0 32px rgba(0,0,0,0.55);
}
.p3d-drawer__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.p3d-drawer__title { font: 800 18px/1 system-ui, sans-serif; letter-spacing: 0.08em; color: var(--p3d-gold, #e9c877); }
.p3d-drawer__close { min-width: 44px; min-height: 44px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.2); background: rgba(255,255,255,0.06); color: inherit; cursor: pointer; font-size: 16px; }
.p3d-drawer__group { margin: 14px 2px 6px; font: 700 10px/1 system-ui, sans-serif; letter-spacing: 0.18em; opacity: 0.6; }
.p3d-drawer__item {
    display: flex; align-items: center; gap: 12px; width: 100%;
    min-height: 48px; padding: 8px 10px; margin: 2px 0;
    border: 1px solid transparent; border-radius: 10px;
    background: rgba(255,255,255,0.04); color: rgba(255,255,255,0.9);
    font: 700 13px/1.15 system-ui, sans-serif; letter-spacing: 0.05em;
    text-align: left; cursor: pointer; -webkit-tap-highlight-color: transparent;
}
.p3d-drawer__item:hover, .p3d-drawer__item:focus-visible { border-color: rgba(243,198,73,0.5); outline: none; }
.p3d-drawer__icon { flex: 0 0 auto; width: 22px; height: 22px; display: inline-flex; color: var(--p3d-gold, #e9c877); }
.p3d-drawer__icon svg { width: 100%; height: 100%; display: block; }
.p3d-drawer__badge { margin-left: auto; padding: 2px 7px; border-radius: 999px; background: #d93b3b; color: #fff; font-size: 10px; font-weight: 800; }
.p3d-drawer__badge--hidden { display: none; }
`;

function ensureStyle(doc) {
    if (!doc.head || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

export default class NavDrawer {

    /**
     * @param {object} options
     * @param {(id: string) => void} options.onNavigate
     * @param {Record<string,string>} [options.icons]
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
        this.open = false;
        this.items = {};
        this.element = null;
        this._badge = null;
        if (!doc) return;
        ensureStyle(doc);
        const el = (t, c, x) => {
            const n = doc.createElement(t);
            if (c) n.className = c;
            if (x !== undefined) n.textContent = x;
            return n;
        };
        this.element = el("div", "p3d-drawer");
        this.element.setAttribute?.("role", "dialog");
        this.element.setAttribute?.("aria-label", "All options");
        const scrim = el("div", "p3d-drawer__scrim");
        scrim.addEventListener("click", () => this.close());
        const panel = el("div", "p3d-drawer__panel");
        const head = el("div", "p3d-drawer__head");
        head.appendChild(el("div", "p3d-drawer__title", "8BALLX"));
        this.closeButton = el("button", "p3d-drawer__close", "✕");
        this.closeButton.type = "button";
        this.closeButton.setAttribute?.("aria-label", "Close menu");
        this.closeButton.addEventListener("click", () => this.close());
        head.appendChild(this.closeButton);
        panel.appendChild(head);
        for (const group of DRAWER_GROUPS) {
            panel.appendChild(el("div", "p3d-drawer__group",
                group.toUpperCase()));
            for (const item of DRAWER_ITEMS.filter(
                (i) => i.group === group)) {
                const button = el("button", "p3d-drawer__item");
                button.type = "button";
                if (icons[item.id]) {
                    const icon = el("span", "p3d-drawer__icon");
                    icon.setAttribute?.("aria-hidden", "true");
                    icon.innerHTML = icons[item.id];
                    button.appendChild(icon);
                }
                button.appendChild(
                    el("span", "p3d-drawer__label", item.label));
                if (item.id === "notifications") {
                    this._badge = el("span",
                        "p3d-drawer__badge p3d-drawer__badge--hidden", "");
                    button.appendChild(this._badge);
                }
                button.addEventListener("click", () => {
                    this.close();
                    if (typeof this.onNavigate === "function") {
                        this.onNavigate(item.id);
                    }
                });
                this.items[item.id] = button;
                panel.appendChild(button);
            }
        }
        this.element.append(scrim, panel);
    }

    show() {
        this.open = true;
        if (this.element) {
            this.element.className = "p3d-drawer p3d-drawer--show";
        }
    }

    close() {
        this.open = false;
        if (this.element) this.element.className = "p3d-drawer";
    }

    /** Unread mail count on the MAIL row; unknown/zero hides. */
    setNotificationUnread(count) {
        if (!this._badge) return;
        const n = Number.isInteger(count) && count > 0 ? count : 0;
        this._badge.textContent = n > 99 ? "99+" : String(n || "");
        this._badge.className = "p3d-drawer__badge" +
            (n ? "" : " p3d-drawer__badge--hidden");
    }
}
