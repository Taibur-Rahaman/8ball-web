import GlobalChatView from "./GlobalChatView.js";
import { formatUsdt } from "../../shared/money.js";

// ============================================================
// CHAT DRAWER + LOBBY CHAT BAR (Wave24-A, 2026-12-17)
// ============================================================
//
// Sir's decisions: World chat stays, Clash-of-Clans style
// (level gate + slow mode + moderation, all server-side in
// ChatService); the GLOBAL CHAT full page is REMOVED. In its
// place, PUBG style: a lobby chat bar showing the last World
// message, tap opens this drawer over the lobby (lobby stays
// behind, never navigated away), four tabs:
//
//   World      embedded GlobalChatView (same /api/chat +
//              socket; report/block/slow-mode unchanged)
//   Club       my club's chat (Ws5Client club chat API)
//   Friends    friend list (FriendsClient). NOTE: there is
//              no private-DM backend yet, so this tab lists
//              friends with CHALLENGE/WATCH and says so
//              honestly instead of faking a message box.
//   Challenges open duel cards (ChallengeClient.list),
//              tap JOIN = ChallengeClient.join (server
//              decides money/seat; nothing here charges).
//
// Tapping a player name (World/Club/Friends) opens a profile
// card: CHALLENGE / ADD / WATCH / BLOCK. ADD defaults to
// FriendsClient.request(username), BLOCK to
// ChatClient.blockUser(username) - username only, no ids.
// CHALLENGE/WATCH are callbacks: main3d resolves the name to
// the existing private-challenge compose / watch flows.
//
// INTEGRATION POINT (agent B re-homes nav/home in parallel):
// mount drawer.element + drawer.barElement once, call
// drawer.setLobbyVisible(view === LOBBY) on view change, and
// drawer.open(tab?) from any chat entry point. No PageNav or
// LobbyView layout is owned here; the bar is fixed-position
// and can be re-homed by CSS alone (.p3d-chatbar).

const STYLE_ID = "pool3d-chatdrawer-style";

export const CHAT_TABS = Object.freeze([
    Object.freeze({ id: "world", label: "World" }),
    Object.freeze({ id: "club", label: "Club" }),
    Object.freeze({ id: "friends", label: "Friends" }),
    Object.freeze({ id: "challenges", label: "Challenges" })
]);

export function normalizeTab(id) {
    return CHAT_TABS.some((t) => t.id === id) ? id : "world";
}

/** One-line lobby-bar preview of the latest World message. */
export function previewLine(messages) {
    const list = Array.isArray(messages) ? messages : [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
        const m = list[i];
        if (m && typeof m.body === "string" && m.body.trim()) {
            const who = m.kind === "message" && m.username
                ? `${m.username}: ` : "";
            const line = `World: ${who}${m.body.trim()}`;
            return line.length > 90 ? `${line.slice(0, 87)}…` : line;
        }
    }
    return "World: say hello — tap to chat";
}

/** Open duel cards for the Challenges tab. Server flags win:
 *  canJoin === false hides the card's join (and the card, if
 *  it is not open); private challenges never appear. */
export function openDuelCards(challenges) {
    return (Array.isArray(challenges) ? challenges : []).filter((c) =>
        c && c.id && c.status === "OPEN" && !c.isPrivate &&
        (c.category === "DUEL" || c.category === "PRACTICE") &&
        c.canJoin !== false);
}

export function profileCardActions(player) {
    if (!player || !player.username) {
        return [];
    }
    return ["challenge", "add", "watch", "block"];
}

const CSS = `
.p3d-chatbar {
    position: fixed; left: 12px; bottom: calc(12px + env(safe-area-inset-bottom));
    z-index: 45; max-width: min(430px, calc(100vw - 24px));
    display: none; align-items: center; gap: 8px;
    padding: 10px 14px; border-radius: 999px; cursor: pointer;
    border: 1px solid rgba(198,255,90,.35);
    background: rgba(7,9,6,.88); color: #EDEFE8;
    font: 600 13px/1.2 var(--arena-font-body, system-ui, sans-serif);
    text-align: left;
}
.p3d-chatbar--show { display: flex; }
.p3d-chatbar__preview { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p3d-chatbar__badge {
    flex: none; min-width: 20px; height: 20px; border-radius: 999px;
    display: none; place-items: center; padding: 0 5px;
    background: #C6FF5A; color: #10140a; font-weight: 800; font-size: 11px;
}
.p3d-chatbar__badge--show { display: grid; }
.p3d-drawer {
    position: fixed; left: 12px; bottom: calc(12px + env(safe-area-inset-bottom));
    z-index: 46; width: min(430px, calc(100vw - 24px));
    height: min(72vh, 640px); display: none; flex-direction: column;
    border-radius: 16px; overflow: hidden;
    border: 1px solid rgba(237,239,232,.16);
    background: rgba(14,12,10,.96); color: #EDEFE8;
    box-shadow: 0 18px 50px rgba(0,0,0,.55);
    font-family: var(--arena-font-body, system-ui, sans-serif);
}
.p3d-drawer--open { display: flex; }
.p3d-drawer__head { display: flex; align-items: center; gap: 6px; padding: 10px 10px 0; }
.p3d-drawer__tabs { display: flex; gap: 4px; flex: 1; min-width: 0; }
.p3d-drawer__tab {
    flex: 1; min-height: 40px; border-radius: 10px 10px 0 0; cursor: pointer;
    border: 1px solid rgba(237,239,232,.12); border-bottom: 0;
    background: rgba(237,239,232,.05); color: rgba(237,239,232,.65);
    font: 700 13px/1 var(--arena-font-body, system-ui, sans-serif);
}
.p3d-drawer__tab--on { background: rgba(198,255,90,.14); color: #C6FF5A; }
.p3d-drawer__close {
    flex: none; width: 40px; height: 40px; border-radius: 10px; cursor: pointer;
    border: 1px solid rgba(237,239,232,.16); background: none; color: #EDEFE8;
}
.p3d-drawer__pane { flex: 1; min-height: 0; display: none; flex-direction: column; }
.p3d-drawer__pane--on { display: flex; }
.p3d-drawer__scroll { flex: 1; overflow-y: auto; padding: 12px; min-height: 0; }
.p3d-drawer__empty { color: rgba(237,239,232,.55); font-size: 14px; line-height: 1.5; text-align: center; padding: 24px 12px; }
.p3d-drawer__msg { font-size: 14px; line-height: 1.45; margin-bottom: 8px; overflow-wrap: anywhere; }
.p3d-drawer__name { background: none; border: 0; padding: 0; font: inherit; font-weight: 700; color: #C6FF5A; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.p3d-drawer__compose { display: flex; gap: 8px; padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); }
.p3d-drawer__input { flex: 1; min-width: 0; min-height: 44px; border-radius: 10px; border: 1px solid rgba(237,239,232,.16); background: rgba(237,239,232,.06); color: #EDEFE8; font-size: 15px; padding: 0 12px; }
.p3d-drawer__status { min-height: 18px; padding: 0 12px; font-size: 13px; color: rgba(237,239,232,.6); }
.p3d-drawer__card { border: 1px solid rgba(247,210,80,.4); border-left: 3px solid #F7D250; border-radius: 12px; padding: 12px; margin-bottom: 10px; }
.p3d-drawer__card-title { font-weight: 800; margin-bottom: 4px; }
.p3d-drawer__card-meta { color: rgba(237,239,232,.65); font-size: 13px; margin-bottom: 10px; }
.p3d-drawer__row { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-bottom: 1px solid rgba(237,239,232,.07); }
.p3d-drawer__row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p3d-drawer__dot { width: 9px; height: 9px; border-radius: 50%; background: rgba(237,239,232,.25); flex: none; }
.p3d-drawer__dot--on { background: #C6FF5A; }
.p3d-profilecard {
    position: absolute; inset: auto 12px 12px 12px; z-index: 2;
    border-radius: 14px; padding: 16px; display: none;
    border: 1px solid rgba(198,255,90,.4); background: rgba(20,17,13,.98);
    box-shadow: 0 14px 40px rgba(0,0,0,.6);
}
.p3d-profilecard--open { display: block; }
.p3d-profilecard__name { font-size: 20px; font-weight: 800; margin-bottom: 12px; overflow-wrap: anywhere; }
.p3d-profilecard__actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
@media (max-width: 560px) {
    .p3d-drawer { left: 0; right: 0; bottom: 0; width: 100vw; height: min(78dvh, 640px); border-radius: 16px 16px 0 0; }
    .p3d-chatbar { left: 8px; right: 8px; max-width: none; }
}
`;

function ensureStyle(doc) {
    if (!doc.head || doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

export default class ChatDrawer {

    constructor(options = {}) {
        const {
            chatClient = null,
            getSocket = null,
            clubClient = null,
            friendsClient = null,
            challengeClient = null,
            onChallengePlayer = null,
            onWatchPlayer = null,
            onAddFriend = null,
            onBlockPlayer = null,
            onJoinChallenge = null,
            onComposeChallenge = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        Object.assign(this, {
            chatClient, getSocket, clubClient, friendsClient,
            challengeClient, onChallengePlayer, onWatchPlayer,
            onAddFriend, onBlockPlayer, onJoinChallenge,
            onComposeChallenge, doc
        });
        this.tab = "world";
        this.isOpen = false;
        this.lobbyVisible = false;
        this.unread = 0;
        this.profilePlayer = null;
        this.club = null;
        this.clubMessages = [];
        this.friends = [];
        this.onlineIds = new Set();
        this.challenges = [];
        this._joining = new Set();
        this._loaded = {};
        this.element = null;
        this.barElement = null;
        this.worldView = null;
        if (this.doc) {
            this._build();
        }
    }

    _el(tag, className, text) {
        const node = this.doc.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    _build() {
        ensureStyle(this.doc);
        const el = (t, c, x) => this._el(t, c, x);

        // Lobby chat bar (PUBG): preview + unread, tap = drawer.
        this.barElement = el("button", "p3d-chatbar");
        this.barElement.type = "button";
        this.barElement.setAttribute?.("aria-label", "Open chat");
        this.barElement.setAttribute?.("data-action", "chat.open");
        this.previewEl = el("span", "p3d-chatbar__preview",
            previewLine([]));
        this.badgeEl = el("span", "p3d-chatbar__badge", "");
        this.barElement.append(this.previewEl, this.badgeEl);
        this.barElement.addEventListener("click", () => this.open());

        this.element = el("section", "p3d-drawer");
        this.element.setAttribute?.("aria-label", "Chat");
        const head = el("div", "p3d-drawer__head");
        const tabs = el("div", "p3d-drawer__tabs");
        this.tabButtons = {};
        for (const tab of CHAT_TABS) {
            const b = el("button", "p3d-drawer__tab", tab.label);
            b.type = "button";
            b.addEventListener("click", () => this.selectTab(tab.id));
            this.tabButtons[tab.id] = b;
            tabs.appendChild(b);
        }
        this.closeButton = el("button", "p3d-drawer__close", "✕");
        this.closeButton.type = "button";
        this.closeButton.setAttribute?.("aria-label", "Close chat");
        this.closeButton.addEventListener("click", () => this.close());
        head.append(tabs, this.closeButton);

        this.panes = {};
        for (const tab of CHAT_TABS) {
            this.panes[tab.id] = el("div", "p3d-drawer__pane");
        }

        // World: the existing view, embedded (moderation kept).
        this.worldView = new GlobalChatView({
            chatClient: this.chatClient,
            getSocket: this.getSocket,
            embedded: true,
            onComposeChallenge: this.onComposeChallenge,
            onNameTap: (player) => this.openProfileCard(player),
            onActivity: (message, messages) => {
                this.previewEl.textContent = previewLine(messages);
                if (message && !this.isOpen) {
                    this.unread += 1;
                    this._paintBadge();
                }
            },
            document: this.doc
        });
        if (this.worldView.element) {
            this.panes.world.appendChild(this.worldView.element);
        }

        this.clubScroll = el("div", "p3d-drawer__scroll");
        this.clubStatus = el("div", "p3d-drawer__status");
        const clubCompose = el("div", "p3d-drawer__compose");
        this.clubInput = el("input", "p3d-drawer__input");
        this.clubInput.type = "text";
        this.clubInput.placeholder = "Message your club… (max 200)";
        this.clubInput.setAttribute?.("maxlength", "200");
        this.clubInput.addEventListener("keydown", (e) => {
            if (e && e.key === "Enter") this.sendClub(this.clubInput.value);
        });
        this.clubSend = el("button", "p3d-btn", "SEND");
        this.clubSend.type = "button";
        this.clubSend.addEventListener("click",
            () => this.sendClub(this.clubInput.value));
        clubCompose.append(this.clubInput, this.clubSend);
        this.panes.club.append(this.clubScroll, this.clubStatus, clubCompose);

        this.friendsScroll = el("div", "p3d-drawer__scroll");
        this.panes.friends.appendChild(this.friendsScroll);

        this.challengesScroll = el("div", "p3d-drawer__scroll");
        this.challengeStatus = el("div", "p3d-drawer__status");
        this.panes.challenges.append(
            this.challengesScroll, this.challengeStatus);

        // Profile card (name tap).
        this.profileCard = el("div", "p3d-profilecard");
        this.profileName = el("div", "p3d-profilecard__name", "");
        const actions = el("div", "p3d-profilecard__actions");
        this.profileButtons = {};
        for (const [id, label] of [
            ["challenge", "CHALLENGE"], ["add", "ADD"],
            ["watch", "WATCH"], ["block", "BLOCK"]
        ]) {
            const b = el("button", "p3d-btn", label);
            b.type = "button";
            b.addEventListener("click", () => this.profileAction(id));
            this.profileButtons[id] = b;
            actions.appendChild(b);
        }
        const dismiss = el("button", "p3d-btn", "CLOSE");
        dismiss.type = "button";
        dismiss.addEventListener("click", () => this.closeProfileCard());
        this.profileStatus = el("div", "p3d-drawer__status");
        this.profileCard.append(
            this.profileName, actions, this.profileStatus, dismiss);

        this.element.append(head,
            this.panes.world, this.panes.club,
            this.panes.friends, this.panes.challenges,
            this.profileCard);
        this._paintTabs();
    }

    mount(parent) {
        if (parent && this.element) parent.appendChild(this.element);
        if (parent && this.barElement) parent.appendChild(this.barElement);
        return this.element;
    }

    _paintBadge() {
        if (!this.badgeEl) return;
        this.badgeEl.textContent =
            this.unread > 99 ? "99+" : String(this.unread);
        this.badgeEl.className = "p3d-chatbar__badge" +
            (this.unread > 0 ? " p3d-chatbar__badge--show" : "");
    }

    _paintTabs() {
        for (const tab of CHAT_TABS) {
            const on = tab.id === this.tab;
            if (this.tabButtons?.[tab.id]) {
                this.tabButtons[tab.id].className =
                    "p3d-drawer__tab" + (on ? " p3d-drawer__tab--on" : "");
            }
            if (this.panes?.[tab.id]) {
                this.panes[tab.id].className =
                    "p3d-drawer__pane" + (on ? " p3d-drawer__pane--on" : "");
            }
        }
    }

    /** Bar only on the lobby; drawer closes when leaving it. */
    setLobbyVisible(visible) {
        this.lobbyVisible = visible === true;
        if (!this.lobbyVisible) this.close();
        if (this.barElement) {
            this.barElement.className = "p3d-chatbar" +
                (this.lobbyVisible && !this.isOpen
                    ? " p3d-chatbar--show" : "");
        }
        if (this.lobbyVisible && this.worldView) {
            // Keep preview/socket warm without opening a page.
            this.worldView.open();
        }
    }

    open(tab) {
        if (tab) this.tab = normalizeTab(tab);
        this.isOpen = true;
        this.unread = 0;
        this._paintBadge();
        this._paintTabs();
        if (this.element) {
            this.element.className = "p3d-drawer p3d-drawer--open";
        }
        if (this.barElement) this.barElement.className = "p3d-chatbar";
        this._loadTab(this.tab);
        return this.tab;
    }

    close() {
        this.isOpen = false;
        this.closeProfileCard();
        if (this.element) this.element.className = "p3d-drawer";
        if (this.barElement) {
            this.barElement.className = "p3d-chatbar" +
                (this.lobbyVisible ? " p3d-chatbar--show" : "");
        }
    }

    selectTab(id) {
        this.tab = normalizeTab(id);
        this._paintTabs();
        if (this.isOpen) this._loadTab(this.tab);
        return this.tab;
    }

    _loadTab(tab) {
        if (tab === "world" && this.worldView) this.worldView.open();
        if (tab === "club") this.refreshClub();
        if (tab === "friends") this.refreshFriends();
        if (tab === "challenges") this.refreshChallenges();
    }

    // ---- profile card ----
    openProfileCard(player) {
        if (!player?.username) return false;
        this.profilePlayer = { username: player.username, id: player.id || null };
        if (this.profileName) {
            this.profileName.textContent = player.username;
        }
        if (this.profileStatus) this.profileStatus.textContent = "";
        if (this.profileCard) {
            this.profileCard.className =
                "p3d-profilecard p3d-profilecard--open";
        }
        return true;
    }

    closeProfileCard() {
        this.profilePlayer = null;
        if (this.profileCard) {
            this.profileCard.className = "p3d-profilecard";
        }
    }

    async profileAction(action) {
        const player = this.profilePlayer;
        if (!player || !profileCardActions(player).includes(action)) {
            return { ok: false, reason: "NO_PLAYER" };
        }
        const say = (t) => {
            if (this.profileStatus) this.profileStatus.textContent = t;
        };
        if (action === "challenge") {
            if (typeof this.onChallengePlayer === "function") {
                this.onChallengePlayer(player);
                this.close();
                return { ok: true, action };
            }
            say("Challenge is not available right now.");
            return { ok: false, reason: "UNAVAILABLE" };
        }
        if (action === "watch") {
            if (typeof this.onWatchPlayer === "function") {
                this.onWatchPlayer(player);
                return { ok: true, action };
            }
            say("Watch is not available right now.");
            return { ok: false, reason: "UNAVAILABLE" };
        }
        if (action === "add") {
            const fn = typeof this.onAddFriend === "function"
                ? this.onAddFriend
                : (this.friendsClient?.request
                    ? (u) => this.friendsClient.request(u) : null);
            if (!fn) return { ok: false, reason: "UNAVAILABLE" };
            const result = await fn(player.username);
            say(result?.ok
                ? `Friend request sent to ${player.username}.`
                : "Could not send that request.");
            return result || { ok: false };
        }
        // block
        const fn = typeof this.onBlockPlayer === "function"
            ? this.onBlockPlayer
            : (this.chatClient?.blockUser
                ? (u) => this.chatClient.blockUser(u) : null);
        if (!fn) return { ok: false, reason: "UNAVAILABLE" };
        const result = await fn(player.username);
        if (result?.ok) {
            say(`Blocked ${player.username}.`);
            this.worldView?.refresh();
        } else {
            say("Could not block that player.");
        }
        return result || { ok: false };
    }

    // ---- club ----
    async refreshClub() {
        if (!this.clubClient?.getMyClub) {
            this._renderClub("Club chat is unavailable right now.");
            return { ok: false };
        }
        const mine = await this.clubClient.getMyClub().catch(() => null);
        this.club = mine?.ok ? (mine.club || null) : null;
        if (!this.club) {
            this.clubMessages = [];
            this._renderClub(
                "You are not in a club yet — join one from CLUBS, then chat here.");
            return { ok: true, club: null };
        }
        const chat = this.clubClient.getClubChat
            ? await this.clubClient.getClubChat(this.club.id).catch(() => null)
            : null;
        this.clubMessages = chat?.ok && Array.isArray(chat.messages)
            ? chat.messages.slice(-50) : [];
        this._renderClub();
        return { ok: true, club: this.club };
    }

    _renderClub(emptyText) {
        if (!this.clubScroll) return;
        this.clubScroll.replaceChildren?.();
        while (this.clubScroll.firstChild) {
            this.clubScroll.removeChild(this.clubScroll.firstChild);
        }
        const composeOn = Boolean(this.club);
        if (this.clubInput) this.clubInput.disabled = !composeOn;
        if (this.clubSend) this.clubSend.disabled = !composeOn;
        if (!this.clubMessages.length) {
            this.clubScroll.appendChild(this._el(
                "div", "p3d-drawer__empty",
                emptyText || "No messages yet — say hello to your club."));
            return;
        }
        for (const m of this.clubMessages) {
            const row = this._el("div", "p3d-drawer__msg");
            if (m.username) {
                const name = this._el("button", "p3d-drawer__name",
                    `${m.username}: `);
                name.type = "button";
                name.addEventListener("click",
                    () => this.openProfileCard({ username: m.username }));
                row.append(name, this._el("span", null, m.body || ""));
            } else {
                row.textContent = m.body || "";
            }
            this.clubScroll.appendChild(row);
        }
    }

    async sendClub(text) {
        const value = typeof text === "string" ? text.trim() : "";
        if (!value || !this.club || !this.clubClient?.postClubChat) {
            return { ok: false, reason: "EMPTY_MESSAGE" };
        }
        const result = await this.clubClient
            .postClubChat(this.club.id, value).catch(() => null);
        if (!result?.ok) {
            if (this.clubStatus) {
                this.clubStatus.textContent =
                    "That message was not sent.";
            }
            return result || { ok: false };
        }
        if (this.clubInput) this.clubInput.value = "";
        await this.refreshClub();
        return result;
    }

    // ---- friends ----
    async refreshFriends() {
        if (!this.friendsClient?.getFriends) {
            this._renderFriends("Friends are unavailable right now.");
            return { ok: false };
        }
        const result = await this.friendsClient.getFriends()
            .catch(() => null);
        this.friends = result?.ok && Array.isArray(result.friends)
            ? result.friends : [];
        this.onlineIds = new Set(
            result?.ok && Array.isArray(result.online) ? result.online : []);
        this._renderFriends();
        return result || { ok: false };
    }

    _renderFriends(emptyText) {
        if (!this.friendsScroll) return;
        while (this.friendsScroll.firstChild) {
            this.friendsScroll.removeChild(this.friendsScroll.firstChild);
        }
        const note = this._el("div", "p3d-drawer__empty",
            "Private messages are not available yet. " +
            "Tap a friend to challenge or watch them.");
        this.friendsScroll.appendChild(note);
        if (!this.friends.length) {
            this.friendsScroll.appendChild(this._el(
                "div", "p3d-drawer__empty",
                emptyText || "No friends yet — add players from World chat."));
            return;
        }
        const sorted = [...this.friends].sort((a, b) =>
            Number(this.onlineIds.has(b.id)) -
            Number(this.onlineIds.has(a.id)));
        for (const friend of sorted) {
            const row = this._el("div", "p3d-drawer__row");
            const dot = this._el("span", "p3d-drawer__dot" +
                (this.onlineIds.has(friend.id)
                    ? " p3d-drawer__dot--on" : ""));
            const name = this._el("button",
                "p3d-drawer__name p3d-drawer__row-name",
                friend.username || "Player");
            name.type = "button";
            name.addEventListener("click", () => this.openProfileCard(
                { username: friend.username, id: friend.id }));
            row.append(dot, name);
            this.friendsScroll.appendChild(row);
        }
    }

    // ---- challenges ----
    async refreshChallenges() {
        if (!this.challengeClient?.list) {
            this._renderChallenges("Challenges are unavailable right now.");
            return { ok: false };
        }
        const result = await this.challengeClient.list().catch(() => null);
        this.challenges = openDuelCards(result?.challenges);
        this._renderChallenges();
        return result || { ok: false };
    }

    _renderChallenges(emptyText) {
        if (!this.challengesScroll) return;
        while (this.challengesScroll.firstChild) {
            this.challengesScroll.removeChild(
                this.challengesScroll.firstChild);
        }
        if (!this.challenges.length) {
            this.challengesScroll.appendChild(this._el(
                "div", "p3d-drawer__empty",
                emptyText ||
                "No open duels right now — throw one from the CHALLENGES board."));
            return;
        }
        for (const c of this.challenges) {
            const card = this._el("div", "p3d-drawer__card");
            const label = c.category === "PRACTICE"
                ? "Practice duel" : "1v1 Duel";
            card.appendChild(this._el("div", "p3d-drawer__card-title",
                `${label} · ${c.tier || ""}`.trim()));
            card.appendChild(this._el("div", "p3d-drawer__card-meta",
                `Entry ${formatUsdt(c.entryFeeUnits)} · ` +
                `${c.slotsFilled ?? 1}/${c.size ?? 2} players`));
            const join = this._el("button", "p3d-btn", "JOIN");
            join.type = "button";
            join.disabled = this._joining.has(c.id);
            join.addEventListener("click", () => this.joinChallenge(c));
            card.appendChild(join);
            this.challengesScroll.appendChild(card);
        }
    }

    /** Tap-to-join: server charges/seats; drawer only reports. */
    async joinChallenge(challenge) {
        if (!challenge?.id || this._joining.has(challenge.id) ||
            !this.challengeClient?.join) {
            return { ok: false, reason: "UNAVAILABLE" };
        }
        this._joining.add(challenge.id);
        this._renderChallenges();
        const result = await this.challengeClient.join(challenge.id)
            .catch(() => null);
        this._joining.delete(challenge.id);
        if (!result?.ok) {
            if (this.challengeStatus) {
                this.challengeStatus.textContent =
                    `Could not join: ${result?.reason || "try again"}`;
            }
            await this.refreshChallenges();
            return result || { ok: false };
        }
        if (this.challengeStatus) {
            this.challengeStatus.textContent = result.started
                ? "Joined — your table is ready in MY CHALLENGES."
                : "Joined — waiting for the table to fill.";
        }
        if (typeof this.onJoinChallenge === "function") {
            this.onJoinChallenge(challenge, result);
        }
        await this.refreshChallenges();
        return result;
    }
}
