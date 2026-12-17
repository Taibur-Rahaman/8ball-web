import { buildSkeleton } from "./skeleton.js";
import RankManager from "../../ranking/RankManager.js";

import { ensureOverlayStyles } from "./overlayPrimitive.js";

import { initialsFor } from "./initials.js";

// ============================================================
// FRIENDS VIEW (2026-12-07)
// ============================================================
//
// Find players by name, send and answer friend requests, and see
// which friends are online. A page like the leaderboard: opaque,
// from the top, full-screen on a phone.
//
// ---- WHAT IT DOES NOT DO ----
// Nothing here starts a match or touches money. The CHALLENGE
// button on a friend (2026-12-14, live-check defect: no entry
// point existed) only opens the Challenges board's compose
// with that friend named; posting is still the player's own
// tap there. Since Wave 6 the thrown challenge is a true
// private duel: only that friend can take the seat, it is
// hidden from everyone else's board, and the friend is
// notified (server-enforced; this view only passes the id).
//
// ---- THE SERVER DECIDES ----
// Who is a friend, who asked whom and who is online all come from
// GET /api/friends. After any write the lists are fetched again
// rather than patched locally, so the screen never shows a state
// the server did not confirm. Refusals are shown in plain words,
// never as the server's code.

const STYLE_ID = "pool3d-friends-style";

const CSS = `
.p3d-friends {
    --fr-lime: var(--arena-lime, #C6FF5A);
    --fr-gold: var(--arena-gold, #F7D250);
    --fr-text: var(--arena-text, #EDEFE8);
    --fr-dim: rgba(237, 239, 232, 0.52);
    --fr-line: rgba(237, 239, 232, 0.08);
    --fr-display: var(--arena-font-display, system-ui, sans-serif);
    --fr-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-friends__card {
    width: min(640px, 96vw);
    max-width: calc(100vw - 24px);
    max-height: 92vh;
    overflow-y: auto;
    overflow-x: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 24px);
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
    color: var(--fr-text);
}
.p3d-friends__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
}
.p3d-friends__eyebrow {
    font: 700 11px/1 var(--fr-body);
    letter-spacing: 0.22em;
    color: var(--fr-lime);
    margin-bottom: 6px;
}
.p3d-friends__title {
    font: italic 800 clamp(30px, 5vw, 44px)/0.95 var(--fr-display);
    color: #fff;
}
.p3d-friends__search {
    display: flex;
    gap: 8px;
    padding: 6px;
    border-radius: 14px;
    border: 1px solid var(--fr-line);
    background: rgba(255, 255, 255, 0.03);
}
.p3d-friends__input {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 44px;
    padding: 0 12px;
    border: 0;
    outline: none;
    border-radius: 10px;
    background: transparent;
    color: #fff;
    font: 600 15px/1 var(--fr-body);
}
.p3d-friends__input::placeholder { color: var(--fr-dim); }
.p3d-friends__status {
    min-height: 18px;
    margin: 8px 2px 4px;
    font: 600 12px/1.4 var(--fr-body);
    color: var(--fr-dim);
}
.p3d-friends__status--good { color: var(--fr-lime); }
.p3d-friends__status--bad { color: #ff8a7a; }
.p3d-friends__section {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 18px 2px 8px;
    font: 800 12px/1 var(--fr-body);
    letter-spacing: 0.18em;
    color: var(--fr-dim);
}
.p3d-friends__section::after {
    content: "";
    flex: 1 1 auto;
    height: 1px;
    background: var(--fr-line);
}
.p3d-friends__count {
    padding: 3px 7px;
    border-radius: 999px;
    background: rgba(198, 255, 90, 0.12);
    color: var(--fr-lime);
    letter-spacing: 0.06em;
}
.p3d-friends__row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 60px;
    padding: 8px 10px 8px 12px;
    margin-bottom: 6px;
    border-radius: 12px;
    border: 1px solid var(--fr-line);
    background: rgba(255, 255, 255, 0.025);
}
.p3d-friends__ava {
    position: relative;
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font: 800 14px/1 var(--fr-display);
    color: #fff;
    background: radial-gradient(circle at 35% 30%, #2b3227, #0b0e0a 72%);
    border: 2px solid rgba(237, 239, 232, 0.25);
}
.p3d-friends__dot {
    position: absolute;
    right: -2px;
    bottom: -2px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 2px solid #050605;
    background: #59605a;
}
.p3d-friends__dot--on {
    background: var(--fr-lime);
    box-shadow: 0 0 10px rgba(198, 255, 90, 0.8);
}
.p3d-friends__who { flex: 1 1 auto; min-width: 0; }
.p3d-friends__name {
    font: 700 15px/1.2 var(--fr-body);
    color: #fff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-friends__sub {
    margin-top: 3px;
    font: 700 10px/1 var(--fr-body);
    letter-spacing: 0.08em;
    color: var(--fr-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-friends__sub--on { color: var(--fr-lime); }
.p3d-friends__actions { display: flex; gap: 6px; flex: none; }
.p3d-friends__act {
    min-height: 36px;
    padding: 0 12px;
    font-size: 11px;
}
.p3d-friends__live {
    border: 1px solid rgba(255, 77, 77, 0.55);
    background: rgba(255, 77, 77, 0.14);
    color: #fff;
    box-shadow: none;
}
.p3d-friends__sub--live { color: #ff8a7a; }
.p3d-friends__ghost {
    background: transparent;
    border: 1px solid rgba(237, 239, 232, 0.18);
    color: var(--fr-text);
    box-shadow: none;
}
.p3d-friends__empty {
    padding: 18px 14px;
    border-radius: 12px;
    border: 1px dashed rgba(237, 239, 232, 0.14);
    font: 600 13px/1.5 var(--fr-body);
    color: var(--fr-dim);
    text-align: center;
}
.p3d-friends__fb {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 14px;
    padding: 12px 12px 12px 14px;
    border-radius: 14px;
    border: 1px solid rgba(24, 119, 242, 0.45);
    background: linear-gradient(90deg, rgba(24, 119, 242, 0.16), rgba(24, 119, 242, 0.04));
}
.p3d-friends__fb-text { flex: 1 1 auto; min-width: 0; }
.p3d-friends__fb-title {
    font: 800 14px/1.2 var(--fr-body);
    color: #fff;
}
.p3d-friends__fb-sub {
    margin-top: 3px;
    font: 600 12px/1.4 var(--fr-body);
    color: var(--fr-dim);
}
.p3d-friends__fb-btn {
    flex: none;
    min-height: 40px;
    padding: 0 14px;
    border: 0;
    border-radius: 10px;
    background: #1877F2;
    color: #fff;
    font: 800 11px/1 var(--fr-body);
    letter-spacing: 0.1em;
    cursor: pointer;
}
.p3d-friends__fbline {
    margin-top: 12px;
    font: 700 11px/1.4 var(--fr-body);
    letter-spacing: 0.06em;
    color: #7fb2ff;
}
@media (max-width: 900px) {
    .p3d-friends__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-friends__card { max-height: 100dvh; }
    }
    .p3d-friends__title { font-size: 32px; }
    .p3d-friends .p3d-btn { min-height: 44px; }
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

/** The server's refusal codes, in words a player understands. */
export const MESSAGES = Object.freeze({
    PLAYER_NOT_FOUND: "No player has that name.",
    CANNOT_ADD_SELF: "That's you.",
    INVALID_USERNAME: "Names are 3–30 letters, numbers or _.",
    INVALID_QUERY: "Type at least 2 letters of a name.",
    FRIEND_LIMIT: "Your friends list is full.",
    TOO_MANY_PENDING: "Too many requests waiting. Wait for some answers first.",
    REQUEST_NOT_FOUND: "That request isn't there any more.",
    INVALID_PLAYER: "That player isn't there any more.",
    NOT_FOUND: "Already gone.",
    TRY_AGAIN: "Something changed at the same moment. Try again."
});

const say = (reason) => MESSAGES[reason] || "Couldn't reach the server. Try again.";

const QUERY_PATTERN = /^[A-Za-z0-9_]{2,30}$/;

const tierOf = (p) => (p.rank && p.rank.rank)
    ? p.rank.rank
    : RankManager.rankFor(p.rating);

export default class FriendsView {

    /**
     * @param {object} options
     * @param {object} options.friendsClient - FriendsClient
     * @param {Function} [options.onBack]
     * @param {Function} [options.onChange] - after any write, so
     *        the lobby's friends strip can refresh
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            friendsClient = null,
            onBack = null,
            onChange = null,
            onWatch = null,
            onChallenge = null,
            // How the browser is sent to connect Facebook. A test
            // passes a recorder; the page uses a real navigation.
            navigate = (url) => {
                if (typeof window !== "undefined") {
                    window.location.assign(url);
                }
            },
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.client = friendsClient;
        this.onBack = onBack;
        this.onChange = onChange;

        // WATCH (2026-12-08): (friend) => void. Offered on a friend
        // the SERVER says is seated at a live match; the server
        // decides again, at the tap, whether this player may watch.
        this.onWatch = onWatch;

        // CHALLENGE (2026-12-14): (friend) => void. Opens the
        // Challenges board compose naming this friend; sends
        // nothing by itself.
        this.onChallenge = onChallenge;
        this.navigate = navigate;
        this.doc = doc;

        // Facebook: whether sign-in is on (the server's /status) and
        // whether this player has connected it (GET /api/friends).
        this.facebookEnabled = false;
        this._facebookAsked = false;

        this.state = "idle";
        this.data = { friends: [], incoming: [], outgoing: [] };
        this.results = null;
        this.busy = false;

        this._pending = null;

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

    _clear(node) {

        if (typeof node.replaceChildren === "function") {
            node.replaceChildren();
        } else {
            node.children = [];
        }

    }

    _build() {

        ensureStyle(this.doc);

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div", "p3d-scrim p3d-scrim--show p3d-friends");
        this.card = el("div", "p3d-panel p3d-friends__card");

        const head = el("div", "p3d-friends__head");
        const titles = el("div");

        titles.append(
            el("div", "p3d-friends__eyebrow", "PLAY WITH PEOPLE YOU KNOW"),
            el("div", "p3d-friends__title", "FRIENDS")
        );

        this.backButton = el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });

        head.append(titles, this.backButton);

        // ---- search ----
        const search = el("div", "p3d-friends__search");

        this.input = el("input", "p3d-friends__input");
        this.input.type = "search";
        this.input.placeholder = "Add a friend by username";
        this.input.setAttribute?.("aria-label", "Find a player by username");
        this.input.setAttribute?.("autocomplete", "off");
        this.input.setAttribute?.("maxlength", "30");
        this.input.addEventListener("keydown", (event) => {
            if (event && event.key === "Enter") {
                this.search(this.input.value);
            }
        });

        this.searchButton = el("button", "p3d-btn", "FIND");
        this.searchButton.type = "button";
        this.searchButton.addEventListener(
            "click", () => this.search(this.input.value));

        search.append(this.input, this.searchButton);

        this.statusEl = el("div", "p3d-friends__status");
        this.statusEl.setAttribute?.("aria-live", "polite");

        this.resultsEl = el("div", "p3d-friends__results");
        this.bodyEl = el("div", "p3d-friends__body");

        this.card.append(head, search, this.statusEl, this.resultsEl, this.bodyEl);
        this.element.appendChild(this.card);

        this._renderBody();

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /**
     * Arrive from the result screen's CHALLENGE A FRIEND
     * (Wave13-C): say what the next tap does, honestly - the
     * challenge composed for the picked friend is private,
     * only they can join it. Posts nothing by itself.
     */
    showChallengeHint() {

        this._status(
            "Pick a friend and tap CHALLENGE - only they can " +
            "join your private challenge.");

    }

    _status(text, tone = "") {

        this.statusEl.textContent = text || "";
        this.statusEl.className = "p3d-friends__status" +
            (tone ? ` p3d-friends__status--${tone}` : "");

    }

    // --------------------------------------------------------
    // Reading
    // --------------------------------------------------------

    /** Fetches the lists again. One request at a time. */
    refresh() {

        if (this._pending) {
            return this._pending;
        }

        if (!this.client || typeof this.client.getFriends !== "function") {
            this.state = "error";
            this._renderBody();
            return Promise.resolve(null);
        }

        if (this.state !== "ready") {
            this.state = "loading";
            this._renderBody();
        }

        this._pending = (async () => {

            try {

                const result = await this.client.getFriends();

                if (!result || !result.ok) {
                    this.state = "error";
                    return null;
                }

                this.data = {
                    friends: Array.isArray(result.friends) ? result.friends : [],
                    incoming: Array.isArray(result.incoming) ? result.incoming : [],
                    outgoing: Array.isArray(result.outgoing) ? result.outgoing : [],
                    facebookLinked: result.facebookLinked === true
                };

                if (!this._facebookAsked &&
                    typeof this.client.facebookStatus === "function") {
                    this._facebookAsked = true;
                    const status = await this.client.facebookStatus()
                        .catch(() => null);
                    this.facebookEnabled = Boolean(
                        status && status.ok && status.enabled === true);
                }

                this.state = "ready";

                return result;

            } catch {

                this.state = "error";
                return null;

            } finally {

                this._pending = null;
                this._renderBody();

            }

        })();

        return this._pending;

    }

    /** Looks players up by name prefix. */
    async search(raw) {

        const query = String(raw || "").trim();

        if (!QUERY_PATTERN.test(query)) {
            this.results = null;
            this._renderResults();
            this._status(MESSAGES.INVALID_QUERY, "bad");
            return null;
        }

        if (!this.client || typeof this.client.search !== "function") {
            return null;
        }

        this._lastQuery = query;
        this._status("Searching…");

        const result = await this.client.search(query).catch(() => null);

        if (!result || !result.ok) {
            this.results = null;
            this._renderResults();
            this._status(say(result && result.reason), "bad");
            return null;
        }

        this.results = Array.isArray(result.players) ? result.players : [];
        this._renderResults();
        this._status(this.results.length
            ? ""
            : `No player names start with "${query}".`);

        return this.results;

    }

    // --------------------------------------------------------
    // Writing - always followed by a fresh read
    // --------------------------------------------------------

    async _write(run, success) {

        if (this.busy) {
            return null;
        }

        this.busy = true;
        this._renderBody();
        this._renderResults();

        let result = null;

        try {
            result = await run();
        } catch {
            result = null;
        }

        this.busy = false;

        if (result && result.ok) {
            this._status(success(result), "good");
        } else {
            this._status(say(result && result.reason), "bad");
        }

        await this.refresh();

        if (this.results && this._lastQuery) {
            const again = await this.client.search(this._lastQuery).catch(() => null);
            this.results = again && again.ok && Array.isArray(again.players)
                ? again.players
                : this.results;
        }

        this._renderResults();

        if (result && result.ok && typeof this.onChange === "function") {
            this.onChange();
        }

        return result;

    }

    add(player) {

        return this._write(
            () => this.client.request(player.username),
            (r) => r.status === "FRIENDS"
                ? `You and ${player.username} are friends now.`
                : `Request sent to ${player.username}.`
        );

    }

    accept(player) {

        return this._write(
            () => this.client.accept(player.id),
            () => `You and ${player.username} are friends now.`
        );

    }

    async _gift(friend) {
        if (!this.client ||
            typeof this.client.gift !== "function") {
            this._status("Gifting is unavailable right now.", "bad");
            return;
        }
        const result = await this.client.gift(friend.id)
            .catch(() => null);
        this._status(result && result.ok
            ? `Gifted ${result.coins} Coins to ${friend.username}.`
            : "Gift refused - one a day per friend, " +
              "and you need 50 Coins.",
            result && result.ok ? "good" : "bad");
    }

    remove(player, what) {

        return this._write(
            () => this.client.remove(player.id),
            () => what === "decline"
                ? `Request from ${player.username} declined.`
                : what === "cancel"
                    ? `Request to ${player.username} cancelled.`
                    : `${player.username} removed from your friends.`
        );

    }

    // --------------------------------------------------------
    // Rendering
    // --------------------------------------------------------

    _button(label, onClick, ghost = false, extraClass = "") {

        const b = this._el("button",
            "p3d-btn p3d-friends__act" + (ghost ? " p3d-friends__ghost" : "") +
                (extraClass ? ` ${extraClass}` : ""),
            label);

        b.type = "button";
        b.disabled = this.busy;
        b.addEventListener("click", onClick);

        return b;

    }

    _row(player, { online = null, sub = null, actions = [], live = false } = {}) {

        const el = (t, c, x) => this._el(t, c, x);

        const row = el("div", "p3d-friends__row");

        const tier = tierOf(player);

        const ava = el("div", "p3d-friends__ava", initialsFor(player.username));

        ava.style.borderColor = tier.tone;

        if (online !== null) {
            ava.appendChild(el("span",
                "p3d-friends__dot" + (online ? " p3d-friends__dot--on" : "")));
        }

        const who = el("div", "p3d-friends__who");

        who.appendChild(el("div", "p3d-friends__name", player.username || "—"));

        who.appendChild(el("div",
            "p3d-friends__sub" + (live
                ? " p3d-friends__sub--live"
                : online ? " p3d-friends__sub--on" : ""),
            sub || `LV ${player.level ?? 1} · ${tier.name} · ` +
                `${Number(player.rating || 0).toLocaleString("en-US")}`));

        const acts = el("div", "p3d-friends__actions");

        for (const a of actions) {
            acts.appendChild(a);
        }

        row.append(ava, who, acts);

        return row;

    }

    _section(label, count) {

        const head = this._el("div", "p3d-friends__section", label);

        if (count !== undefined) {
            head.appendChild(this._el("span", "p3d-friends__count", String(count)));
        }

        return head;

    }

    _renderResults() {

        this._clear(this.resultsEl);

        if (!this.results || !this.results.length) {
            return;
        }

        this.resultsEl.appendChild(this._section("PLAYERS"));

        for (const p of this.results) {

            const actions = [];

            if (p.relation === "NONE") {
                actions.push(this._button("ADD", () => this.add(p)));
            } else if (p.relation === "INCOMING") {
                actions.push(this._button("ACCEPT", () => this.accept(p)));
            } else {
                const tag = this._button(
                    p.relation === "FRIEND" ? "FRIENDS" : "SENT", () => {}, true);
                tag.disabled = true;
                actions.push(tag);
            }

            this.resultsEl.appendChild(this._row(p, { actions }));

        }

    }

    _renderBody() {

        if (!this.bodyEl) {
            return;
        }

        this._clear(this.bodyEl);

        const el = (t, c, x) => this._el(t, c, x);

        if (this.state === "loading" || this.state === "idle") {
            this.bodyEl.appendChild(buildSkeleton(this.doc, { rows: 4 }));
            return;
        }

        if (this.state === "error") {
            const box = el("div", "p3d-friends__empty",
                "Couldn't load your friends. ");
            this.retryButton = this._button("RETRY", () => this.refresh(), true);
            box.appendChild(this.retryButton);
            this.bodyEl.appendChild(box);
            return;
        }

        const { friends, incoming, outgoing } = this.data;

        this._renderFacebook();

        if (incoming.length) {

            this.bodyEl.appendChild(this._section("REQUESTS", incoming.length));

            for (const p of incoming) {
                this.bodyEl.appendChild(this._row(p, {
                    sub: "WANTS TO BE FRIENDS",
                    actions: [
                        this._button("ACCEPT", () => this.accept(p)),
                        this._button("DECLINE", () => this.remove(p, "decline"), true)
                    ]
                }));
            }

        }

        const online = friends.filter((f) => f.online).length;

        this.bodyEl.appendChild(this._section(
            online ? `FRIENDS · ${online} ONLINE` : "FRIENDS", friends.length));

        if (!friends.length) {

            this.bodyEl.appendChild(el("div", "p3d-friends__empty",
                "No friends yet. Find a player by name above and send a request."));

        }

        // Playing friends first (§9: the LIVE entry point is the
        // point of this list while a match is on), then the
        // server's order - online first, then by name. Stable:
        // nobody else moves relative to anyone else.
        const ordered = [...friends].sort((a, b) =>
            (b.playing === true) - (a.playing === true));

        for (const f of ordered) {
            const tier = tierOf(f);
            const rating = Number(f.rating || 0).toLocaleString("en-US");
            const playing = f.playing === true;

            this.bodyEl.appendChild(this._row(f, {
                online: f.online === true,
                live: playing,
                sub: (playing
                    ? `LIVE NOW · ${rating}`
                    : f.online
                    ? `ONLINE · ${rating}`
                    : `LV ${f.level ?? 1} · ${tier.name} · ${rating}`) +
                    (f.fromFacebook ? " · FACEBOOK" : ""),
                actions: [
                    ...(typeof this.onChallenge === "function"
                        ? [this._button("CHALLENGE",
                            () => this.onChallenge(f))]
                        : []),
                    this._button("GIFT 50 COINS",
                        () => this._gift(f)),
                    ...(playing && typeof this.onWatch === "function"
                        ? [this._button("LIVE · WATCH",
                            () => this.onWatch(f), false,
                            "p3d-friends__live")]
                        : []),
                    this._button("REMOVE", () => this._confirmRemove(f), true)
                ]
            }));
        }

        if (outgoing.length) {

            this.bodyEl.appendChild(this._section("SENT", outgoing.length));

            for (const p of outgoing) {
                this.bodyEl.appendChild(this._row(p, {
                    sub: "WAITING FOR AN ANSWER",
                    actions: [this._button("CANCEL", () => this.remove(p, "cancel"), true)]
                }));
            }

        }

    }

    /**
     * The Facebook line above the lists: a way to connect it, or a
     * note that it is connected. Nothing when sign-in is off.
     */
    _renderFacebook() {

        const el = (t, c, x) => this._el(t, c, x);

        this.facebookButton = null;

        if (this.data.facebookLinked) {
            this.bodyEl.appendChild(el("div", "p3d-friends__fbline",
                "Facebook connected · friends of yours who play are added here automatically"));
            return;
        }

        if (!this.facebookEnabled) {
            return;
        }

        const card = el("div", "p3d-friends__fb");
        const text = el("div", "p3d-friends__fb-text");

        text.append(
            el("div", "p3d-friends__fb-title", "Find your Facebook friends"),
            el("div", "p3d-friends__fb-sub",
                "Connect Facebook and anyone you know there who plays is added here automatically.")
        );

        this.facebookButton = el("button", "p3d-friends__fb-btn", "CONNECT FACEBOOK");
        this.facebookButton.type = "button";
        this.facebookButton.addEventListener("click", () => {
            if (typeof this.client.facebookConnectUrl === "function") {
                this.navigate(this.client.facebookConnectUrl());
            }
        });

        card.append(text, this.facebookButton);
        this.bodyEl.appendChild(card);

    }

    /** Unfriending takes a second tap, on the same button. */
    _confirmRemove(friend) {

        if (this._armed === friend.id) {
            this._armed = null;
            return this.remove(friend, "unfriend");
        }

        this._armed = friend.id;
        this._status(`Tap REMOVE again to remove ${friend.username}.`);

        return null;

    }

}
