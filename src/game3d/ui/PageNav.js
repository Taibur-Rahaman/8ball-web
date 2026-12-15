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
export const PAGE_NAV_HEIGHT = 54;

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
.p3d-pagenav__item--current::before { background: #C6FF5A; }
.p3d-pagenav__item--current .p3d-pagenav__icon { filter: drop-shadow(0 0 6px rgba(198, 255, 90, 0.45)); }
.p3d-pagenav__item:focus-visible { outline: 2px solid #C6FF5A; outline-offset: -2px; border-radius: 8px; }
@media (min-width: 900px) {
    .p3d-pagenav { justify-content: center; gap: 18px; }
    .p3d-pagenav__item { font-size: 11px; }
}
`;

/** The menu's entries, in the lobby's order. */
export const PAGE_NAV_ITEMS = Object.freeze([
    Object.freeze({ id: "play", label: "PLAY" }),
    Object.freeze({ id: "leaderboard", label: "LEADERBOARD" }),
    Object.freeze({ id: "profile", label: "PROFILE" }),
    Object.freeze({ id: "wallet", label: "WALLET" }),
    Object.freeze({ id: "tournament", label: "TOURNAMENT" }),
    Object.freeze({ id: "friends", label: "FRIENDS" }),
    // 2026-12-12: challenges board (WS1). (Note: "chat" is not
    // in this list either - that belongs to the Global Chat
    // workstream, not this edit.)
    Object.freeze({ id: "challenges", label: "CHALLENGES" }),
    // 2026-12-13: WS5 views (SeasonsView / ClubsView /
    // ReplaysView). Ten entries now: the labels already
    // ellipsised on a narrow phone at seven, so the menu does
    // not grow wider - each entry simply takes a smaller share.
    Object.freeze({ id: "seasons", label: "SEASONS" }),
    Object.freeze({ id: "clubs", label: "CLUBS" }),
    Object.freeze({ id: "replays", label: "REPLAYS" }),
    // 2026-12-15: COACH is a real screen now (CoachDrillsView,
    // backed by /api/drills + /api/coach). Thirteen entries.
    Object.freeze({ id: "coach", label: "COACH" }),
    // 2026-12-13: NOTIFICATIONS is a real screen now
    // (NotificationsView, backed by /api/notifications +
    // the socket), so it is in the menu like the others.
    // Eleven entries now.
    Object.freeze({ id: "notifications", label: "NOTIFICATIONS" }),
    // 2026-12-15: INVITE is a real screen now (AffiliateView,
    // backed by /api/affiliate). Twelve entries now.
    Object.freeze({ id: "affiliate", label: "INVITE" })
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
            icons = {},
            document: doc = (typeof document !== "undefined" ? document : null)
        } = options;

        this.onNavigate = onNavigate;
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
            button.className = "p3d-pagenav__item";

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
                if (item.id !== this.current &&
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
                (on ? " p3d-pagenav__item--current" : "");

            if (on) {
                button.setAttribute?.("aria-current", "page");
            } else {
                button.removeAttribute?.("aria-current");
            }

        }

    }

}
