// ============================================================
// THE BOTTOM MENU, ON EVERY PAGE (2026-12-08)
// ============================================================
//
// The lobby has always had the menu: PLAY, LEADERBOARD, PROFILE,
// WALLET, TOURNAMENT, FRIENDS. Every other page dropped it and
// offered a single BACK TO LOBBY button, so getting from the wallet
// to the profile took two steps through the lobby and each page
// felt like a dead end.
//
// This is the same menu, shown on those pages. It only asks to go
// somewhere: the id goes to the same handler the lobby's menu
// uses, and nothing about a stake or a match can pass through it.
//
// The lobby keeps its own copy (it is part of that screen's layout
// on a wide display); this one is hidden there, and on the sign-in,
// searching, table and result screens.

const STYLE_ID = "pool3d-pagenav-style";

/** The space a page keeps free at its bottom for the menu. */
export const PAGE_NAV_HEIGHT = 60;

const CSS = `
.p3d-pagenav {
    position: fixed;
    left: 0; right: 0; bottom: 0;
    z-index: 40;
    display: none;
    justify-content: space-around;
    align-items: stretch;
    gap: 2px;
    padding: 6px max(4px, env(safe-area-inset-right)) max(6px, env(safe-area-inset-bottom)) max(4px, env(safe-area-inset-left));
    background: rgba(7, 9, 6, 0.97);
    border-top: 1px solid rgba(198, 255, 90, 0.22);
}
.p3d-pagenav--show { display: flex; }
.p3d-pagenav__item {
    flex: 1 1 0;
    min-width: 0;
    max-width: 120px;
    min-height: 48px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
    color: rgba(237, 239, 232, 0.6);
    font: 700 9.5px/1 "Barlow Condensed", "Barlow", system-ui, sans-serif;
    letter-spacing: 0.06em;
    -webkit-tap-highlight-color: transparent;
}
.p3d-pagenav__item::before {
    content: ""; width: 18px; height: 3px; border-radius: 2px; background: transparent;
}
.p3d-pagenav__icon { width: 23px; height: 23px; display: block; }
.p3d-pagenav__icon svg { width: 100%; height: 100%; display: block; }
.p3d-pagenav__label { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p3d-pagenav__item--current { color: #C6FF5A; cursor: default; }
.p3d-pagenav__item--play { color: #0B0F05; }
.p3d-pagenav__item--play .p3d-pagenav__icon {
    width: 44px; height: 44px; margin-top: -22px;
    padding: 9px; box-sizing: border-box;
    background: #C6FF5A; color: #0B0F05;
    clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px),
        calc(100% - 10px) 100%, 0 100%, 0 10px);
    filter: drop-shadow(0 4px 10px rgba(198,255,90,.35)); }
.p3d-pagenav__item--play .p3d-pagenav__label {
    color: #C6FF5A; font-size: 11px; }
.p3d-pagenav__item--play::before { display: none; }
@media (prefers-reduced-motion: reduce) {
    .p3d-pagenav * { transition: none !important;
        animation: none !important; } }
.p3d-pagenav__item--current::before { background: #C6FF5A; }
.p3d-pagenav__item--current .p3d-pagenav__icon { filter: drop-shadow(0 0 6px rgba(198, 255, 90, 0.45)); }
.p3d-pagenav__item:focus-visible { outline: 2px solid #C6FF5A; outline-offset: -2px; border-radius: 8px; }
@media (min-width: 900px) {
    .p3d-pagenav { justify-content: center; gap: 18px; }
    .p3d-pagenav__item { font-size: 11px; }
}
`;

/**
 * Step 213 (Final design tab bar): Leaderboard / Shop /
 * raised PLAY / Clubs / Profile. PLAY is one tap from
 * every tab and from every sub-page (show("none") marks
 * no tab current but keeps the bar). The drawer (NavDrawer)
 * still carries the long tail via the home menu button.
 */
export const PAGE_NAV_ITEMS = Object.freeze([
    Object.freeze({ id: "leaderboard", label: "LEADERBOARD" }),
    Object.freeze({ id: "shop", label: "SHOP" }),
    Object.freeze({ id: "play", label: "PLAY" }),
    Object.freeze({ id: "clubs", label: "CLUBS" }),
    Object.freeze({ id: "profile", label: "PROFILE" })
]);

function ensureStyle(doc) {

    if (!doc.head || doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

export default class PageNav {

    /**
     * @param {object} options
     * @param {(id: string) => void} options.onNavigate
     * @param {Record<string, string>} [options.icons] - id -> the lobby's own SVG string
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            onNavigate = null,
            onMore = null,
            icons = {},
            document: doc = (typeof document !== "undefined" ? document : null)
        } = options;

        this.onNavigate = onNavigate;
        this.onMore = onMore;
        this.doc = doc;
        this.current = null;
        this.visible = false;
        this.items = {};
        this.element = null;

        if (!doc) {
            return;
        }

        ensureStyle(doc);

        this.element = doc.createElement("nav");
        this.element.className = "p3d-pagenav";
        this.element.setAttribute?.("aria-label", "Main menu");

        for (const item of PAGE_NAV_ITEMS) {

            const button = doc.createElement("button");

            button.type = "button";
            button.className = "p3d-pagenav__item" +
                (item.id === "play"
                    ? " p3d-pagenav__item--play" : "");

            if (icons[item.id]) {
                const icon = doc.createElement("span");
                icon.className = "p3d-pagenav__icon";
                icon.setAttribute?.("aria-hidden", "true");
                // the lobby's own constant drawing, never anything typed
                icon.innerHTML = icons[item.id];
                button.appendChild(icon);
            }

            const label = doc.createElement("span");

            label.className = "p3d-pagenav__label";
            label.textContent = item.label;

            button.appendChild(label);

            button.addEventListener("click", () => {
                if (item.id === "more") {
                    if (typeof this.onMore === "function") {
                        this.onMore();
                    }
                    return;
                }
                if ((item.id === "play" ||
                        item.id !== this.current) &&
                    typeof this.onNavigate === "function") {
                    this.onNavigate(item.id);
                }
            });

            this.items[item.id] = button;
            this.element.appendChild(button);

        }

    }

    /**
     * Shows the menu with one entry marked as the page being viewed,
     * or hides it (null).
     *
     * @param {string|null} currentId
     */
    show(currentId) {

        this.current = typeof currentId === "string" ? currentId : null;
        this.visible = this.current !== null;

        if (!this.element) {
            return;
        }

        this.element.className = "p3d-pagenav" +
            (this.visible ? " p3d-pagenav--show" : "");

        for (const [id, button] of Object.entries(this.items)) {

            const on = id === this.current;

            button.className = "p3d-pagenav__item" +
                (id === "play"
                    ? " p3d-pagenav__item--play" : "") +
                (on ? " p3d-pagenav__item--current" : "");

            if (on) {
                button.setAttribute?.("aria-current", "page");
            } else {
                button.removeAttribute?.("aria-current");
            }

        }

    }

}
