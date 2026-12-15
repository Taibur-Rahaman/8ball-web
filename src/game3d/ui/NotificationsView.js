import { ensureOverlayStyles } from "./overlayPrimitive.js";

// ============================================================
// NOTIFICATIONS VIEW (2026-12-13, plan P5)
// ============================================================
//
// In-app notifications, display-only: the list, the unread
// badge, mark-read on open and per item. A page like
// GlobalChatView: opaque, from the top, full-screen on a phone.
//
// ---- THE SERVER DECIDES ----
// The list comes from GET /api/notifications (newest first,
// plus the unread count). Live arrivals come on the socket
// (notification:new) - they only nudge the list; the list
// itself is always refetched on entry, so a missed emit costs
// a badge, not a notification. Marking read goes through
// POST /api/notifications/:id/read (one) or /read-all (all).
//
// ---- WHAT IS RENDERED ----
// Only the fields the server sends: kind, title, body, the
// challenge / match it is about, readAt, createdAt. A payload
// carrying anything else (a hidden point, a balance, a fee)
// is rendered as nothing - the row is built from the known
// keys only, with textContent throughout, never innerHTML.
//
// ---- DEEP LINKS (Wave 13) ----
// Every row carries the server's deepLink {view, id}: tapping
// a row marks it read and hands the link to onNavigate,
// which main3d routes to the screen that already exists for
// it (friends, clubs, seasons, invite, challenges, lobby).
// The view is allowlisted here as well as on the server, so
// a payload naming some other screen navigates nowhere. A
// row from before deep links existed derives its link from
// its kind and subject ids, exactly as the server does.

const STYLE_ID = "pool3d-notifications-style";

const CSS = `
.p3d-notifications {
    --nt-lime: var(--arena-lime, #C6FF5A);
    --nt-gold: var(--arena-gold, #F7D250);
    --nt-text: var(--arena-text, #EDEFE8);
    --nt-dim: rgba(237, 239, 232, 0.52);
    --nt-line: rgba(237, 239, 232, 0.08);
    --nt-display: var(--arena-font-display, system-ui, sans-serif);
    --nt-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-notifications__card {
    width: min(640px, 96vw);
    max-width: calc(100vw - 24px);
    height: min(680px, 92vh);
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 24px);
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
    color: var(--nt-text);
}
.p3d-notifications__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
}
.p3d-notifications__eyebrow {
    font-family: var(--nt-body);
    font-size: 11px;
    letter-spacing: 0.18em;
    color: var(--nt-dim);
}
.p3d-notifications__title {
    font-family: var(--nt-display);
    font-size: 32px;
    line-height: 1;
    letter-spacing: 0.02em;
}
.p3d-notifications__badge {
    font-family: var(--nt-body);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: var(--nt-lime);
}
.p3d-notifications__list {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-right: 4px;
    min-height: 0;
}
.p3d-notifications__item {
    border: 1px solid var(--nt-line);
    border-radius: 10px;
    padding: 10px 12px;
    font-family: var(--nt-body);
    font-size: 14px;
    line-height: 1.45;
    text-align: left;
    background: transparent;
    color: var(--nt-text);
    cursor: pointer;
}
.p3d-notifications__item--unread {
    border-color: rgba(198, 255, 90, 0.4);
}
.p3d-notifications__kind {
    font-size: 11px;
    letter-spacing: 0.18em;
    color: var(--nt-dim);
}
.p3d-notifications__item--unread .p3d-notifications__kind {
    color: var(--nt-lime);
}
.p3d-notifications__body {
    margin-top: 4px;
    overflow-wrap: anywhere;
}
.p3d-notifications__time {
    color: var(--nt-dim);
    font-size: 11px;
    margin-top: 4px;
}
.p3d-notifications__empty {
    font-family: var(--nt-body);
    font-size: 14px;
    color: var(--nt-dim);
    padding: 24px 4px;
}
.p3d-notifications__status {
    min-height: 18px;
    font-family: var(--nt-body);
    font-size: 13px;
    color: var(--nt-dim);
    margin: 8px 0;
}
.p3d-notifications__status--bad { color: #FF8A7A; }
@media (max-width: 560px) {
    .p3d-notifications__card {
        height: 100vh;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-notifications__card { height: 100dvh; max-height: 100vh; }
    }
    .p3d-notifications__title { font-size: 28px; }
    .p3d-notifications .p3d-btn { min-height: 44px; }
}
`;

function ensureStyle(doc) {
    ensureOverlayStyles(doc);
    if (doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

/** The short label for a kind. Pure, so it is tested without a browser. */
export function kindLabel(kind) {
    switch (kind) {
        case "CHALLENGE_JOINED": return "CHALLENGE JOINED";
        case "CHALLENGE_STARTING": return "CHALLENGE STARTING";
        case "CHALLENGE_INVITED": return "PRIVATE CHALLENGE";
        case "YOUR_TURN": return "YOUR TURN";
        case "FRIEND_REQUEST": return "FRIEND REQUEST";
        case "FRIEND_ACCEPTED": return "FRIEND ACCEPTED";
        case "CLUB_CHALLENGE": return "CLUB CHALLENGE";
        case "SEASON_REWARD": return "SEASON REWARD";
        case "AFFILIATE_FIRST_MATCH": return "INVITE MILESTONE";
        default: return "NOTIFICATION";
    }
}

/** The screens a notification may open. Mirrors the server. */
export const DEEP_LINK_VIEWS = Object.freeze([
    "challenges", "friends", "clubs", "seasons", "affiliate",
    "lobby"
]);

/**
 * The deep-link target for one notification, or null. The
 * server's deepLink wins when its view is allowlisted; a
 * pre-deep-link payload derives the same link from its kind
 * and subject ids. Pure, so it is tested without a browser.
 */
export function deepLinkForNotification(notification) {

    if (!notification) {
        return null;
    }

    const link = notification.deepLink;

    if (link && DEEP_LINK_VIEWS.includes(link.view)) {
        return {
            view: link.view,
            id: typeof link.id === "string" ? link.id : null
        };
    }

    switch (notification.kind) {
        case "CHALLENGE_JOINED":
        case "CHALLENGE_STARTING":
        case "CHALLENGE_INVITED":
            return { view: "challenges",
                id: notification.challengeId || null };
        case "YOUR_TURN":
            return { view: "lobby",
                id: notification.matchId || null };
        case "FRIEND_REQUEST":
        case "FRIEND_ACCEPTED":
            return { view: "friends", id: null };
        case "CLUB_CHALLENGE":
            return { view: "clubs", id: null };
        case "SEASON_REWARD":
            return { view: "seasons", id: null };
        case "AFFILIATE_FIRST_MATCH":
            return { view: "affiliate", id: null };
        default:
            return null;
    }

}

/**
 * How long ago a notification arrived, in words. Pure, so it
 * is tested without a browser.
 *
 * @param {string} iso - createdAt
 * @param {number} [nowMs=Date.now()]
 */
export function timeAgo(iso, nowMs = Date.now()) {
    const then = new Date(iso).getTime();
    if (Number.isNaN(then)) {
        return "";
    }
    const seconds = Math.max(0, Math.floor((nowMs - then) / 1000));
    if (seconds < 60) {
        return "just now";
    }
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) {
        return `${minutes}m ago`;
    }
    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
        return `${hours}h ago`;
    }
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
}

/** True for a notification the player has not read yet. */
export function isUnread(notification) {
    return Boolean(notification) && !notification.readAt;
}

export default class NotificationsView {

    /**
     * @param {object} options
     * @param {object} options.notificationClient - NotificationClient
     * @param {Function} [options.getSocket] - () => the live
     *        socket, or null when there is none
     * @param {Function} [options.onBack]
     * @param {Function} [options.onNavigate] - (deepLink,
     *        notification) when a row is tapped; main3d
     *        routes the link to its screen
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            notificationClient = null,
            getSocket = null,
            onBack = null,
            onNavigate = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.client = notificationClient;
        this.getSocket = getSocket;
        this.onBack = onBack;
        this.onNavigate = onNavigate;
        this.doc = doc;

        this.notifications = [];
        this.unreadCount = 0;
        // Wave 13: called with the server's unread count
        // whenever the list (re)loads or clears, so the lobby
        // badge and this list can never disagree for long.
        this.onUnreadCount = null;
        this._pending = null;
        this._boundSocket = null;

        this.element = null;

        if (this.doc) {
            this._build();
        }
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

    _build() {
        ensureStyle(this.doc);

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div",
            "p3d-scrim p3d-scrim--show p3d-notifications");
        this.card = el("div", "p3d-panel p3d-notifications__card");

        const head = el("div", "p3d-notifications__head");
        const titles = el("div");
        titles.append(
            el("div", "p3d-notifications__eyebrow", "WHAT HAPPENED"),
            el("div", "p3d-notifications__title", "NOTIFICATIONS")
        );

        this.backButton = el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });

        head.append(titles, this.backButton);

        const actions = el("div", "p3d-notifications__head");
        this.badgeEl = el("span", "p3d-notifications__badge", "");
        this.markAllButton = el("button", "p3d-btn", "MARK ALL READ");
        this.markAllButton.type = "button";
        this.markAllButton.addEventListener("click", () => {
            this.markAllRead();
        });
        actions.append(this.badgeEl, this.markAllButton);

        this.listEl = el("div", "p3d-notifications__list");
        this.listEl.setAttribute?.("aria-live", "off");

        this.statusEl = el("div", "p3d-notifications__status");
        this.statusEl.setAttribute?.("aria-live", "polite");

        this.card.append(head, actions, this.listEl, this.statusEl);
        this.element.appendChild(this.card);
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    _status(text, tone = "") {
        this.statusEl.textContent = text || "";
        this.statusEl.className = "p3d-notifications__status" +
            (tone ? ` p3d-notifications__status--${tone}` : "");
    }

    _setBadge() {
        const count = this.notifications.filter(isUnread).length;
        this.unreadCount = count;
        this.badgeEl.textContent = count > 0
            ? `${count} UNREAD`
            : "ALL READ";
        if (typeof this.onUnreadCount === "function") {
            this.onUnreadCount(count);
        }
    }

    /** Open the view: fetch the list, join the live feed, mark read. */
    open() {
        this.refresh().then((result) => {
            if (result && result.ok) {
                // Mark-read on open: opening the list is reading
                // it. Best-effort - a failure here leaves the
                // badge, not an error screen.
                this.markAllRead();
            }
        });
        this._bindSocket();
    }

    _bindSocket() {
        const socket = typeof this.getSocket === "function"
            ? this.getSocket()
            : null;
        if (!socket || typeof socket.on !== "function" ||
            socket === this._boundSocket) {
            return;
        }
        this._boundSocket = socket;
        socket.on("notification:new", (notification) => {
            if (notification) {
                this._prepend(notification);
            }
        });
    }

    /** Fetches the list again. One request at a time. */
    refresh() {
        if (this._pending) {
            return this._pending;
        }
        if (!this.client || typeof this.client.list !== "function") {
            this._status("Couldn't reach the server. Try again.", "bad");
            return Promise.resolve({ ok: false });
        }
        this._pending = (async () => {
            const result = await this.client.list();
            if (!result || !result.ok) {
                this._status("Couldn't reach the server. Try again.", "bad");
                return result;
            }
            this._renderNotifications(result.notifications || []);
            return result;
        })().finally(() => {
            this._pending = null;
        });
        return this._pending;
    }

    /** Mark one notification read. Tapping an unread row does this. */
    async markRead(id) {
        if (!this.client || typeof this.client.markRead !== "function") {
            return { ok: false };
        }
        const result = await this.client.markRead(id);
        if (result && result.ok) {
            const row = this.notifications.find((n) => n.id === id);
            if (row) {
                row.readAt = result.notification
                    ? result.notification.readAt
                    : new Date().toISOString();
                this._renderNotifications(this.notifications);
            }
        }
        return result;
    }

    /** Mark all read. The badge clears with the list. */
    async markAllRead() {
        if (!this.client || typeof this.client.markAllRead !== "function") {
            return { ok: false };
        }
        const result = await this.client.markAllRead();
        if (result && result.ok) {
            const stamp = new Date().toISOString();
            for (const row of this.notifications) {
                row.readAt = row.readAt || stamp;
            }
            this._renderNotifications(this.notifications);
        }
        return result;
    }

    _prepend(notification) {
        // Newest first, capped at 50 like the server's list.
        this.notifications.unshift(notification);
        if (this.notifications.length > 50) {
            this.notifications.length = 50;
        }
        this._renderNotifications(this.notifications);
    }

    _renderNotifications(notifications) {
        this.notifications = Array.isArray(notifications)
            ? notifications.slice(0, 50)
            : [];
        this._setBadge();
        if (!this.listEl) {
            return;
        }
        // Replace children without innerHTML: notification text
        // is never parsed as HTML. replaceChildren (the WS5
        // convention) rather than the firstChild loop: the test
        // double models replaceChildren, and a firstChild loop
        // would silently leave stale rows behind in it.
        this.listEl.replaceChildren();
        if (this.notifications.length === 0) {
            this.listEl.appendChild(this._el("div",
                "p3d-notifications__empty",
                "Nothing yet — friend requests, club challenges, " +
                "season rewards and your turn at the table " +
                "show up here."));
            return;
        }
        for (const notification of this.notifications) {
            this.listEl.appendChild(this._notificationNode(notification));
        }
    }

    _notificationNode(notification) {
        const unread = isUnread(notification);
        const node = this._el("button",
            "p3d-notifications__item" +
            (unread ? " p3d-notifications__item--unread" : ""));
        node.type = "button";
        // Only the known keys are rendered: title, body, kind,
        // createdAt. A payload carrying a hidden point, a
        // balance or any other field renders none of it.
        node.append(
            this._el("div", "p3d-notifications__kind",
                kindLabel(notification.kind)),
            this._el("div", "p3d-notifications__body",
                notification.title || ""),
            this._el("div", "p3d-notifications__body",
                notification.body || ""),
            this._el("div", "p3d-notifications__time",
                timeAgo(notification.createdAt))
        );
        // Tapping a row reads it and follows its deep link
        // (Wave 13). A read row still navigates - the link
        // is the point of the row, not only the unread dot.
        node.addEventListener("click", () => {
            if (isUnread(notification)) {
                this.markRead(notification.id);
            }
            const link = deepLinkForNotification(notification);
            if (link && typeof this.onNavigate === "function") {
                this.onNavigate(link, notification);
            }
        });
        return node;
    }

}
