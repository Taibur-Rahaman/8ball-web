import { shouldAutoScroll } from "./GlobalChatView.js";
import { paintAvatar } from "./avatars.js";
import { emptyArtEl, paintClubEmblem } from "./resourceArt.js";
import { formatUsdt } from "../../shared/money.js";
import {
    holdClubRoom,
    releaseClubRoom
} from "./clubRoomMembership.js";
import {
    openDuelCards,
    profileCardActions
} from "./ChatDrawer.js";
import { mutedPlayers } from "./mutedPlayers.js";
import { displayUid }
    from "../../../shared/identity/publicUid.js";

// ============================================================
// CHAT DRAWER TAB BODIES (Step 277, 2026-12-22)
// ============================================================
//
// The Club / Friends+DM / Challenges tab bodies and the
// profile-card actions, moved verbatim out of ChatDrawer.js
// behind its eager shell. None of these run at first paint:
// every tab refetches on entry (refreshClub /
// refreshFriends / refreshChallenges), the club and DM
// socket handlers bind only on that entry, and DM unread
// state is refetched by refreshFriends on entry - so
// loading this chunk on first tab entry (or lobby idle)
// loses no event and no unread count. The World tab
// (GlobalChatView), lobby chat bar, preview warming and
// unread badge stay eager in ChatDrawer.js: setLobbyVisible
// warms the world socket/preview without opening, and
// challenge-posted calls worldView.refresh() - that live
// surface is not split here.
//
// Installed onto the drawer instance by the shell
// (Object.assign), exactly like ProtoPopupScreens
// (Step 275); `this` is the ChatDrawer.

export const chatDrawerTabs = {
    _muteStore() {
        return this.muteStore || mutedPlayers;
    },

    isPlayerMuted(username) {
        return Boolean(
            this._muteStore().isMuted?.(username));
    },

    async profileAction(action, reason) {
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
            // Step455D: ask by exact UID when known (a
            // hex-shaped username resolves to its UID owner
            // server-side), and never double-send on a
            // double-tap - same guard as the popup card.
            const key = player.publicUid || player.username;
            if (this._addSentFor === key ||
                    this._addBusyFor === key) {
                return { ok: false, reason: "ALREADY_SENT" };
            }
            const fn = typeof this.onAddFriend === "function"
                ? this.onAddFriend
                : (this.friendsClient?.request
                    ? (u) => this.friendsClient.request(u) : null);
            if (!fn) return { ok: false, reason: "UNAVAILABLE" };
            this._addBusyFor = key;
            let result;
            try {
                result = await fn(
                    displayUid(player.publicUid, player.id) ||
                    player.username);
            } catch { result = null; }
            this._addBusyFor = null;
            if (result?.ok) {
                this._addSentFor = key;
                if (this.profileButtons?.add) {
                    this.profileButtons.add.disabled = true;
                }
                if (this.profileActionLabels?.add) {
                    this.profileActionLabels.add.textContent =
                        "Request sent";
                }
            }
            say(result?.ok
                ? `Friend request sent to ${player.username}.`
                : "Could not send that request.");
            return result || { ok: false };
        }
        if (action === "mute") {
            const store = this._muteStore();
            if (store.isMuted(player.username)) {
                if (!store.unmute(player.username)) {
                    say("Could not unmute on this device.");
                    return { ok: false, reason: "STORAGE" };
                }
                say(`Unmuted ${player.username}.`);
            } else {
                if (!store.mute(player.username)) {
                    say("Could not mute on this device.");
                    return { ok: false, reason: "STORAGE" };
                }
                say(`Muted ${player.username} on this device. ` +
                    "They are not told.");
            }
            this._paintMuteLabel?.();
            this.worldView?.refreshMuted?.();
            if (this.tab === "club") this._renderClub();
            return { ok: true, action };
        }
        if (action === "report") {
            if (!player.messageId ||
                    !this.chatClient?.reportMessage) {
                say("That message cannot be reported here.");
                return { ok: false, reason: "UNAVAILABLE" };
            }
            const result = await (this.tab === "club" &&
                    this.club?.id &&
                    this.chatClient.reportClubMessage
                ? this.chatClient.reportClubMessage(
                    this.club.id, player.messageId, reason)
                : this.chatClient.reportMessage(
                    player.messageId, reason))
                .catch(() => null);
            if (result?.ok) {
                say(result.hidden
                    ? "Reported \u2014 that message is now hidden."
                    : "Reported. A person reviews every report.");
                this.refreshWorld?.();
            } else {
                say(result?.reason === "ALREADY_REPORTED"
                    ? "You already reported that message."
                    : "That report was not sent.");
            }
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
            this.refreshWorld?.();
        } else {
            say("Could not block that player.");
        }
        return result || { ok: false };
    },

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
            this._syncClubRoom();
            return { ok: true, club: null };
        }
        const chat = this.clubClient.getClubChat
            ? await this.clubClient.getClubChat(this.club.id).catch(() => null)
            : null;
        this.clubMessages = chat?.ok && Array.isArray(chat.messages)
            ? chat.messages.slice(-50) : [];
        this._renderClub();
        this._syncClubRoom();
        return { ok: true, club: this.club };
    },

    _renderClub(emptyText) {
        if (!this.clubScroll) return;
        if (this.clubHead) {
            while (this.clubHead.firstChild) {
                this.clubHead.removeChild(
                    this.clubHead.firstChild);
            }
            if (this.club) {
                const words = this._el("span", "c f1");
                words.append(
                    this._el("span", "h", this.club.name),
                    this._el("span", "t sm m",
                        this.club.memberCount !== undefined
                            ? `${this.club.memberCount} members`
                            : "Club chat"));
                const emblem = this._el("span", "p3d-club-emblem");
                emblem.style.width = "40px"; emblem.style.height = "40px";
                emblem.style.display = "inline-flex"; emblem.style.flex = "none";
                paintClubEmblem(emblem, this.club.id || this.club.name);
                this.clubHead.append(emblem, words);
            }
        }
        this.clubScroll.replaceChildren?.();
        while (this.clubScroll.firstChild) {
            this.clubScroll.removeChild(this.clubScroll.firstChild);
        }
        this._clubNodes.clear();
        const composeOn = Boolean(this.club);
        if (this.clubInput) this.clubInput.disabled = !composeOn;
        if (this.clubSend) this.clubSend.disabled = !composeOn;
        if (!this.clubMessages.length) {
            const emp = this._el("div", "emp p3d-drawer__empty");
            emp.append(emptyArtEl(this.doc, "messages", 56),
                this._el("span", null, emptyText || "No messages yet \u2014 say hello to your club."));
            this.clubScroll.appendChild(emp);
            return;
        }
        for (const m of this.clubMessages) {
            if (m.username &&
                    this.isPlayerMuted(m.username) &&
                    m.username !== this.getCurrentUsername?.()) {
                continue;
            }
            const row = this._clubRow(m);
            if (m.id) this._clubNodes.set(m.id, row);
            this.clubScroll.appendChild(row);
        }
    },

    /**
     * One club-chat row, shared by the history render and
     * the live append (Step 195) so both draw identically.
     * Text only, never markup.
     */
    _clubRow(m) {
        if (!m.username) {
            return this._el(
                "div", "sys p3d-drawer__msg", m.body || "");
        }
        const row = this._el("div", "msg p3d-drawer__msg");
        const av = this._el("span", "cut avw",
            m.username.slice(0, 1).toUpperCase());
        paintAvatar(av, m.avatar,
            m.username.slice(0, 1).toUpperCase());
        av.style = av.style || {};
        av.style.setProperty?.("--s", "32px");
        av.style.textAlign = "center";
        const col = this._el("div", "c");
        const name = this._el("button",
            "who p3d-drawer__name", m.username);
        name.type = "button";
        name.addEventListener("click",
            () => this.openProfileCard({
                username: m.username,
                ...(m.publicUid
                    ? { publicUid: m.publicUid } : {}),
                ...(Number.isFinite(m.rating)
                    ? { rating: m.rating } : {}),
                ...(typeof m.body === "string" && m.body.trim()
                    ? { message: m.body } : {}),
                ...(m.id ? { messageId: m.id } : {})
            }));
        col.append(name,
            this._el("span", "bub", m.body || ""));
        row.append(av, col);
        return row;
    },

    /**
     * Live message + auto-hide announces (Steps 193, 195,
     * mirroring ClubsView Steps 191/195). Binds the
     * clubChat:message and clubChat:messageHidden
     * handlers once per socket and
     * holds exactly my club's room (Step 199 refcount,
     * shared with ClubsView on this socket): acquire on
     * entry / club change, release the old room first,
     * release outright when no longer in a club - the
     * socket leaves a room only when its last holder
     * releases, so closing either surface never strands
     * the other outside the room. The join is only a
     * request - the server membership-gates it on the
     * verified handshake, so naming a club here grants
     * nothing. A same-club sync re-emits the idempotent
     * join (reconnect recovery) and changes no count.
     * No socket (or a throwing getter)
     * simply keeps the pre-live behaviour: the next
     * history fetch delivers new lines and excludes
     * hidden ones. A sync
     * landing after close() (refresh still in flight) binds
     * nothing - re-entry binds afresh.
     */
    _syncClubRoom() {
        if (!this.isOpen) {
            return;
        }
        let socket = null;
        try {
            socket = typeof this.getSocket === "function"
                ? this.getSocket()
                : null;
        } catch {
            socket = null;
        }
        if (!socket || typeof socket.on !== "function" ||
            typeof socket.emit !== "function") {
            return;
        }
        if (socket !== this._clubSocket) {
            // A new socket (reconnect): drop the old
            // binding so handlers never stack, then bind
            // fresh and re-join below.
            this._unbindClubSocket();
            this._clubSocket = socket;
            this._clubHideHandler = (payload = {}) => {
                this._onClubMessageHidden(payload);
            };
            socket.on("clubChat:messageHidden",
                this._clubHideHandler);
            this._clubMessageHandler = (payload = {}) => {
                this._onClubMessage(payload);
            };
            socket.on("clubChat:message",
                this._clubMessageHandler);
        }
        const clubId = this.club && this.club.id
            ? this.club.id
            : null;
        // Step 199: move this tab's hold to my club's room
        // through the shared refcount (see ClubsView): a
        // same-club sync only re-emits the idempotent join,
        // a club change releases the old room first, and
        // that release leaves the socket's room only if no
        // other surface still holds it.
        this._joinedClubId = holdClubRoom(socket,
            this._joinedClubId, clubId);
    },

    /**
     * Remove the live handlers and release this tab's hold
     * on the room (Step 199: the socket leaves only when
     * the last holding surface releases).
     */
    _unbindClubSocket() {
        const socket = this._clubSocket;
        if (socket && this._clubHideHandler &&
            typeof socket.off === "function") {
            socket.off("clubChat:messageHidden",
                this._clubHideHandler);
        }
        if (socket && this._clubMessageHandler &&
            typeof socket.off === "function") {
            socket.off("clubChat:message",
                this._clubMessageHandler);
        }
        if (socket && this._joinedClubId) {
            releaseClubRoom(socket, this._joinedClubId);
        }
        this._clubSocket = null;
        this._clubHideHandler = null;
        this._clubMessageHandler = null;
        this._joinedClubId = null;
    },

    /**
     * A club message was auto-hidden (Step 193): remove it
     * live, no refetch. Only my club's events count - the
     * payload is {clubId, id} and nothing else is read.
     */
    _onClubMessageHidden(payload = {}) {
        const { clubId, id } = payload || {};
        if (!id || !this.club || clubId !== this.club.id) {
            return;
        }
        this._removeClubMessage(id);
    },

    /**
     * A new club message arrived live (Step 195): append
     * it node-level, no refetch, no re-render - the scroll
     * position (unless already at the bottom, the Global
     * Chat rule) and anything typed in the compose box
     * survive. Only my club's events count, and only the
     * public history fields are read - anything else in
     * the payload is dropped, never rendered or stored.
     * Deduped by public id: the author's own line also
     * lands via the post-response refetch, and a line a
     * history fetch already delivered must not double,
     * whichever arrives second.
     */
    _onClubMessage(payload = {}) {
        const { clubId, message } = payload || {};
        if (!this.club || clubId !== this.club.id ||
            !message || typeof message !== "object" ||
            typeof message.id !== "string" ||
            message.id === "" ||
            typeof message.body !== "string") {
            return;
        }
        if (this.clubMessages.some(
                (m) => m.id === message.id)) {
            return;
        }
        const clean = {
            id: message.id,
            username: typeof message.username === "string"
                ? message.username : null,
            body: message.body,
            kind: typeof message.kind === "string" &&
                    message.kind !== ""
                ? message.kind : "message",
            createdAt: message.createdAt ?? null,
            featuredBadge:
                typeof message.featuredBadge === "string"
                    ? message.featuredBadge : null,
            // Step455D: author UID rides the live shape.
            publicUid: displayUid(message.publicUid)
        };
        const wasEmpty = this.clubMessages.length === 0;
        this.clubMessages.push(clean);
        // History shows the last 50; the live list keeps
        // the same bound, evicting the oldest row.
        while (this.clubMessages.length > 50) {
            const evicted = this.clubMessages.shift();
            const stale = this._clubNodes.get(evicted.id);
            if (stale) {
                this._clubNodes.delete(evicted.id);
                if (stale.parentNode &&
                    typeof stale.parentNode.removeChild ===
                        "function") {
                    stale.parentNode.removeChild(stale);
                } else if (typeof stale.remove === "function") {
                    stale.remove();
                }
            }
        }
        if (!this.clubScroll || !this.doc) {
            return;
        }
        const nearBottom = shouldAutoScroll({
            scrollTop: this.clubScroll.scrollTop,
            clientHeight: this.clubScroll.clientHeight,
            scrollHeight: this.clubScroll.scrollHeight
        });
        if (wasEmpty) {
            // Drop the "No messages yet" placeholder.
            while (this.clubScroll.firstChild) {
                this.clubScroll.removeChild(
                    this.clubScroll.firstChild);
            }
        }
        const row = this._clubRow(clean);
        this._clubNodes.set(clean.id, row);
        this.clubScroll.appendChild(row);
        if (nearBottom) {
            this.clubScroll.scrollTop =
                this.clubScroll.scrollHeight;
        }
    },

    /**
     * Drop one club line by public id: out of the list and
     * out of the rendered rows, without re-rendering - the
     * scroll position and anything typed in the compose
     * box survive. Returns whether anything was removed.
     */
    _removeClubMessage(messageId) {
        const before = this.clubMessages.length;
        this.clubMessages = this.clubMessages.filter(
            (m) => m.id !== messageId);
        const node = this._clubNodes.get(messageId);
        if (node) {
            this._clubNodes.delete(messageId);
            if (node.parentNode &&
                typeof node.parentNode.removeChild ===
                    "function") {
                node.parentNode.removeChild(node);
            } else if (typeof node.remove === "function") {
                node.remove();
            }
        }
        const removed = this.clubMessages.length !== before;
        if (removed && this.clubMessages.length === 0 &&
            this.clubScroll) {
            const emp = this._el("div", "emp p3d-drawer__empty");
            emp.append(emptyArtEl(this.doc, "messages", 56),
                this._el("span", null, "No messages yet \u2014 say hello to your club."));
            this.clubScroll.appendChild(emp);
        }
        return removed;
    },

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
    },

    // ---- friends + private DMs (migration 078) ----
    async refreshFriends() {
        this._bindDmSocket();
        if (!this.friendsClient?.getFriends) {
            this._renderFriends("Friends are unavailable right now.");
            return { ok: false };
        }
        const [result, dm] = await Promise.all([
            this.friendsClient.getFriends().catch(() => null),
            this.dmClient?.listConversations
                ? this.dmClient.listConversations().catch(() => null)
                : null
        ]);
        this.friends = result?.ok && Array.isArray(result.friends)
            ? result.friends : [];
        this.onlineIds = new Set(
            result?.ok && Array.isArray(result.online) ? result.online : []);
        if (dm?.ok && Array.isArray(dm.conversations)) {
            this.conversations = dm.conversations;
            this.dmUnread = Number(dm.unreadCount || 0);
        }
        this._renderFriends();
        return result || { ok: false };
    },

    _conversationFor(username) {
        const wanted = String(username || "").toLowerCase();
        return this.conversations.find((c) =>
            String(c.username || "").toLowerCase() === wanted) || null;
    },

    _renderFriends(emptyText) {
        if (!this.friendsScroll) return;
        if (this.activeDm) {
            this._renderDmThread();
            return;
        }
        while (this.friendsScroll.firstChild) {
            this.friendsScroll.removeChild(this.friendsScroll.firstChild);
        }
        if (this.dmInput) this.dmInput.disabled = true;
        if (this.dmSend) this.dmSend.disabled = true;
        // No disabled composer under the conversation list:
        // it only exists inside a thread (design Friends
        // segment is the list itself).
        if (this.dmCompose) {
            this.dmCompose.style.display = "none";
        }
        if (!this.friends.length) {
            const emp = this._el("div", "emp p3d-drawer__empty");
            emp.append(emptyArtEl(this.doc, "friends", 56),
                this._el("span", null, emptyText || "No friends yet \u2014 add players from World chat."));
            this.friendsScroll.appendChild(emp);
            return;
        }
        const isOnline = (f) => f.online === true ||
            this.onlineIds.has(f.id);
        // Unread conversations first, then online, then the
        // server's order - the thread you owe a reply floats up.
        const sorted = [...this.friends].sort((a, b) => {
            const unread = (f) =>
                this._conversationFor(f.username)?.unreadCount || 0;
            return (unread(b) > 0) - (unread(a) > 0) ||
                Number(isOnline(b)) - Number(isOnline(a));
        });
        this.friendsScroll.appendChild(this._el(
            "div", "p3d-drawer__dm-section", "Conversations"));
        for (const friend of sorted) {
            const convo = this._conversationFor(friend.username);
            const row = this._el("div", "li p3d-drawer__row");
            const av = this._el("span", "cut avw",
                (friend.username || "P").slice(0, 1)
                    .toUpperCase());
            paintAvatar(av, friend.avatar,
                (friend.username || "P").slice(0, 1)
                    .toUpperCase());
            av.style = av.style || {};
            av.style.setProperty?.("--s", "40px");
            av.style.textAlign = "center";
            const dot = this._el("span",
                "dot p3d-drawer__dot" +
                (isOnline(friend)
                    ? " on p3d-drawer__dot--on" : ""));
            const nameBox = this._el("div",
                "f1 c p3d-drawer__row-name");
            const name = this._el("button",
                "nm p3d-drawer__name",
                friend.username || "Player");
            name.type = "button";
            name.addEventListener("click", () => this.openProfileCard({
                username: friend.username, id: friend.id,
                ...(friend.publicUid
                    ? { publicUid: friend.publicUid } : {}),
                ...(Number.isFinite(friend.rating)
                    ? { rating: friend.rating } : {}),
                ...(convo?.lastMessage?.body
                    ? { message: convo.lastMessage.body } : {})
            }));
            nameBox.appendChild(name);
            nameBox.appendChild(this._el(
                "div", "t sm m p3d-drawer__preview",
                convo?.lastMessage?.body
                    ? `${convo.lastMessage.mine ? "You: " : ""}` +
                        convo.lastMessage.body
                    : (isOnline(friend)
                        ? "In the app now"
                        : "Tap to message")));
            row.append(av, dot, nameBox);
            const lastAt = convo?.lastAt ||
                convo?.lastMessage?.createdAt;
            if (lastAt) {
                const when = new Date(lastAt);
                if (!Number.isNaN(when.getTime())) {
                    row.appendChild(this._el("span",
                        "p3d-drawer__dm-time",
                        when.toLocaleTimeString("en-GB", {
                            hour: "2-digit", minute: "2-digit",
                            hour12: false })));
                }
            }
            if (convo?.unreadCount > 0) {
                row.appendChild(this._el("span",
                    "bdg p3d-drawer__unread",
                    convo.unreadCount > 99
                        ? "99+" : String(convo.unreadCount)));
            }
            const message = this._el("button",
                "b s l p3d-btn p3d-drawer__dm-act", "MESSAGE");
            message.type = "button";
            message.disabled = !this.dmClient?.getThread;
            message.addEventListener("click",
                () => this.openDm(friend.username));
            row.appendChild(message);
            row.addEventListener("click", (event) => {
                if (event?.target === name) return;
                this.openDm(friend.username);
            });
            this.friendsScroll.appendChild(row);
        }
    },

    /** Open one friend's thread: fetch, render, mark read. */
    async openDm(username) {
        if (!username || !this.dmClient?.getThread) {
            return { ok: false, reason: "UNAVAILABLE" };
        }
        this._bindDmSocket();
        const result = await this.dmClient.getThread(username)
            .catch(() => null);
        if (!result?.ok) {
            if (this.friendsStatus) {
                this.friendsStatus.textContent =
                    result?.reason === "NOT_FRIENDS"
                        ? "You can only message accepted friends."
                        : "That conversation could not be opened.";
            }
            return result || { ok: false };
        }
        this.activeDm = result.username || username;
        this.dmMessages = Array.isArray(result.messages)
            ? result.messages : [];
        if (this.friendsStatus) this.friendsStatus.textContent = "";
        this._renderDmThread();
        // Mark read after the thread is on screen; the badge
        // clears locally, the server row is the truth on entry.
        const marked = this.dmClient.markRead
            ? await this.dmClient.markRead(this.activeDm)
                .catch(() => null)
            : null;
        if (marked?.ok) {
            const convo = this._conversationFor(this.activeDm);
            if (convo) {
                this.dmUnread = Math.max(
                    0, this.dmUnread - (convo.unreadCount || 0));
                convo.unreadCount = 0;
            }
        }
        return result;
    },

    closeDm() {
        this.activeDm = null;
        this.dmMessages = [];
        this._renderFriends();
        this.refreshFriends();
    },

    _renderDmThread() {
        if (!this.friendsScroll || !this.activeDm) return;
        while (this.friendsScroll.firstChild) {
            this.friendsScroll.removeChild(this.friendsScroll.firstChild);
        }
        const head = this._el("div",
            "r wr p3d-drawer__dm-head");
        const back = this._el("button", "b q s p3d-btn",
            "\u2190 FRIENDS");
        back.type = "button";
        back.addEventListener("click", () => this.closeDm());
        head.append(back, this._el(
            "div", "h p3d-drawer__dm-title", this.activeDm));
        this.friendsScroll.appendChild(head);
        if (!this.dmMessages.length) {
            const emp = this._el("div", "p3d-drawer__empty");
            emp.append(emptyArtEl(this.doc, "messages", 56),
                this._el("span", null, "No messages yet — say hello."));
            this.friendsScroll.appendChild(emp);
        }
        for (const m of this.dmMessages) {
            const row = this._el("div", "msg p3d-drawer__msg" +
                (m.mine ? " me p3d-drawer__dm-mine" : ""));
            const who = m.mine ? "You" : (m.from || this.activeDm);
            const col = this._el("div", "c");
            col.append(this._el("span", "who", `${who}: `),
                this._el("span", "bub", m.body || ""));
            row.appendChild(col);
            if (!m.mine && m.id && this.dmClient?.reportMessage) {
                const report = this._el(
                    "button", "b q s p3d-drawer__report",
                    "report");
                report.type = "button";
                report.addEventListener("click",
                    () => this.reportDm(m.id));
                row.appendChild(report);
            }
            this.friendsScroll.appendChild(row);
        }
        if (this.dmCompose) {
            this.dmCompose.style.display = "";
        }
        if (this.dmInput) {
            this.dmInput.disabled = false;
            this.dmInput.placeholder =
                `Message ${this.activeDm}… (max 200)`;
        }
        if (this.dmSend) this.dmSend.disabled = false;
        this.friendsScroll.scrollTop =
            this.friendsScroll.scrollHeight || 0;
    },

    async sendDm(text) {
        const value = typeof text === "string" ? text.trim() : "";
        if (!value || !this.activeDm || !this.dmClient?.send) {
            return { ok: false, reason: "EMPTY_MESSAGE" };
        }
        const result = await this.dmClient
            .send(this.activeDm, value).catch(() => null);
        if (!result?.ok) {
            if (this.friendsStatus) {
                this.friendsStatus.textContent =
                    result?.reason === "MUTED"
                        ? "You are muted right now."
                        : result?.reason === "CANNOT_MESSAGE"
                            ? "This message cannot be delivered."
                            : result?.reason === "NOT_FRIENDS"
                                ? "You can only message accepted friends."
                                : "That message was not sent.";
            }
            return result || { ok: false };
        }
        if (this.dmInput) this.dmInput.value = "";
        if (this.friendsStatus) this.friendsStatus.textContent = "";
        if (result.message) {
            this.dmMessages.push(result.message);
            this._upsertConversation(this.activeDm, result.message,
                { unread: 0 });
            this._renderDmThread();
        }
        return result;
    },

    async reportDm(messageId) {
        if (!messageId || !this.dmClient?.reportMessage) {
            return { ok: false, reason: "UNAVAILABLE" };
        }
        const result = await this.dmClient
            .reportMessage(messageId).catch(() => null);
        if (this.friendsStatus) {
            this.friendsStatus.textContent = result?.ok
                ? "Reported — staff will review it."
                : result?.reason === "ALREADY_REPORTED"
                    ? "You already reported that message."
                    : "That report was not sent.";
        }
        return result || { ok: false };
    },

    /** Move a conversation to the top with its latest message
     *  (live arrival or my own send) and adjust its unread. */
    _upsertConversation(username, message, { unread = null } = {}) {
        let convo = this._conversationFor(username);
        if (!convo) {
            convo = { username, unreadCount: 0 };
            this.conversations.unshift(convo);
        } else {
            this.conversations = [convo, ...this.conversations
                .filter((c) => c !== convo)];
        }
        convo.lastMessage = {
            from: message.from || null,
            mine: Boolean(message.mine),
            body: message.body || "",
            createdAt: message.createdAt || null
        };
        convo.lastAt = message.createdAt || convo.lastAt || null;
        if (unread !== null) convo.unreadCount = unread;
        return convo;
    },

    /** Live DMs arrive on my user room (dm:message). Bound
     *  once per socket, the GlobalChatView pattern. */
    _bindDmSocket() {
        const socket = typeof this.getSocket === "function"
            ? this.getSocket()
            : null;
        if (!socket || typeof socket.on !== "function" ||
            socket === this._dmSocket) {
            return;
        }
        this._dmSocket = socket;
        socket.on("dm:message", (payload = {}) => {
            const { username, message } = payload;
            if (!username || !message) return;
            const inThread = this.activeDm &&
                String(this.activeDm).toLowerCase() ===
                    String(username).toLowerCase();
            if (inThread) {
                if (!this.dmMessages.some((m) => m.id === message.id)) {
                    this.dmMessages.push(message);
                    this._renderDmThread();
                }
                this._upsertConversation(username, message,
                    { unread: 0 });
                this.dmClient?.markRead?.(username).catch(() => null);
                return;
            }
            const convo = this._upsertConversation(username, message);
            convo.unreadCount = (convo.unreadCount || 0) + 1;
            this.dmUnread += 1;
            if (!this.isOpen) {
                this.unread += 1;
                this._paintBadge();
            }
            if (this.tab === "friends" && !this.activeDm) {
                this._renderFriends();
            }
        });
    },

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
    },

    _renderChallenges(emptyText) {
        if (!this.challengesScroll) return;
        while (this.challengesScroll.firstChild) {
            this.challengesScroll.removeChild(
                this.challengesScroll.firstChild);
        }
        if (!this.challenges.length) {
            const emp = this._el("div", "emp p3d-drawer__empty");
            emp.append(emptyArtEl(this.doc, "matches", 56),
                this._el("span", null, emptyText ||
                "No open duels right now \u2014 throw one from the CHALLENGES board."));
            this.challengesScroll.appendChild(emp);
            return;
        }
        for (const c of this.challenges) {
            const card = this._el("div",
                "cut pad r sb p3d-drawer__card");
            const label = c.category === "PRACTICE"
                ? "Practice duel" : "1v1 Duel";
            const words = this._el("span", "c f1");
            words.appendChild(this._el("div",
                "h p3d-drawer__card-title",
                `${label} · ${c.tier || ""}`.trim()));
            words.appendChild(this._el("div",
                "t sm m p3d-drawer__card-meta",
                `Entry ${formatUsdt(c.entryFeeUnits)} \u00b7 ` +
                `${c.slotsFilled ?? 1}/${c.size ?? 2} players`));
            card.appendChild(words);
            const join = this._el("button",
                "b s l p3d-btn", "ACCEPT");
            join.setAttribute?.("aria-label",
                "Accept this challenge");
            join.type = "button";
            join.disabled = this._joining.has(c.id);
            join.addEventListener("click", () => this.joinChallenge(c));
            card.appendChild(join);
            this.challengesScroll.appendChild(card);
        }
        if (typeof this.onComposeChallenge === "function") {
            const throwButton = this._el("button",
                "b y w p3d-btn", "THROW A CHALLENGE");
            throwButton.type = "button";
            throwButton.addEventListener("click",
                () => this.onComposeChallenge());
            this.challengesScroll.appendChild(throwButton);
        }
    },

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
};
