import GlobalChatView, {
    shouldAutoScroll
} from "./GlobalChatView.js";
import { formatUsdt } from "../../shared/money.js";
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";
import {
    holdClubRoom,
    releaseClubRoom
} from "./clubRoomMembership.js";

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
//   Club       my club's chat (Ws5Client club chat API);
//              Step 193: listens for clubChat:messageHidden
//              on my club's socket room and removes an
//              auto-hidden line live, like ClubsView;
//              Step 195: clubChat:message appends a new
//              line live the same way, deduped by id;
//              Step 199: the club room is reference-
//              counted across this tab and ClubsView (one
//              shared socket), so closing either surface
//              leaves the room only when it was the last
//              holder and the other keeps receiving live
//   Friends    friend list (FriendsClient) + private DMs
//              (DirectMessageClient, /api/dm, migration
//              078): conversation list with unread counts,
//              tap MESSAGE to open the thread, send, live
//              dm:message delivery to my user room, report
//              a received message. Accepted friends only -
//              the server decides, this tab only renders.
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
    Object.freeze({ id: "world", label: "Global" }),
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
        // Step214: challenge lines belong to the Challenges
        // tab; the World bar preview must not leak them.
        if (m && m.kind !== "challenge" &&
                typeof m.body === "string" && m.body.trim()) {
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
    z-index: 900; width: min(430px, calc(100vw - 24px));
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
.p3d-drawer__unread { flex: none; min-width: 20px; height: 20px; border-radius: 999px; display: grid; place-items: center; padding: 0 5px; background: #C6FF5A; color: #10140a; font-weight: 800; font-size: 11px; }
.p3d-drawer__preview { color: rgba(237,239,232,.55); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p3d-drawer__dm-head { display: flex; align-items: center; gap: 8px; padding-bottom: 8px; border-bottom: 1px solid rgba(237,239,232,.12); margin-bottom: 10px; }
.p3d-drawer__dm-title { flex: 1; min-width: 0; font-weight: 800; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p3d-drawer__dm-mine { text-align: right; }
.p3d-drawer__report { background: none; border: 0; padding: 2px 4px; font: inherit; font-size: 11px; color: rgba(237,239,232,.45); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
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

/* Wave 26 A20/B13: prototype chat drawer + full page. */
.px.p3d-drawer { top:0; left:auto; right:0; bottom:0;
    /* Step214: legacy height:min(72vh,640px) + top/bottom
       over-constrained the drawer at PC (640px tall, pane
       squeezed, Friends row clipped); 42em at PC proto
       font is ~985px wide. Full-height, capped width. */
    height:auto; max-height:none;
    width:min(42em,560px,94vw); max-width:none; background:linear-gradient(180deg,#1a2416,#0a0d08 70%); border-left:.25em solid var(--lm); border-radius:0; box-shadow:-2em 0 5em #000a; padding:0; font-family:var(--fb); color:var(--tx); }
.px.p3d-drawer--full { left:0; width:100%; }
.px.p3d-drawer .dh { flex:none; }
.px.p3d-drawer .tb { flex:none; padding:0 1.2em; }
.px.p3d-drawer .p3d-drawer__pane { flex:1; min-height:0; overflow:auto; padding:1.2em; }
.px.p3d-drawer .p3d-drawer__pane--world { padding:.6em 1.2em; overflow:hidden; }
.px.p3d-drawer .df { flex:none; }
.px.p3d-chatbar { left:1.2em; right:auto; bottom:1.2em; width:min(34em,calc(100% - 2.4em)); height:auto; min-height:5.2em; border-radius:0; background:linear-gradient(90deg,#10130eF2,#10130e88); border:1px solid var(--ln); border-left:.3em solid var(--lm); color:var(--tx); font-family:var(--fb); }
.px.p3d-chatbar .p3d-chatbar__preview { font:600 1.25em/1.3 var(--fb); color:var(--mu); }
.px .p3d-drawer__line { font:600 1.3em/1.4 var(--fb); color:var(--tx); }
.px .p3d-drawer__dim { color:var(--mu); }
.px .p3d-drawer__section { font:800 1.5em/1 var(--fc); letter-spacing:.06em; text-transform:uppercase; color:var(--mu); margin:.6em 0 .2em; }
.px .p3d-drawer__msg { font:600 1.3em/1.35 var(--fb); }
.px .p3d-drawer__input { height:4em; min-height:4em; border-radius:2px; border:1px solid var(--ln); background:#070907; font:600 1.4em var(--fb); padding:0 1.1em; }
.px .p3d-btn { min-height:3.2em; padding:0 1em; font:800 1.35em/1 var(--fc); letter-spacing:.05em; text-transform:uppercase; border-radius:0; clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em); }
.px .p3d-drawer__profile { border:0; border-radius:0; background:linear-gradient(180deg,#1a2416,#0d110b); font-family:var(--fb); color:var(--tx); }
.px .p3d-drawer__profile-name { font:800 2em/1 var(--fc); letter-spacing:.04em; text-transform:uppercase; }
.px .p3d-drawer__status { font:600 1.25em/1.4 var(--fb); color:var(--mu); }
.px .p3d-drawer__badge { position:static; margin-left:auto; }
.px.p3d-drawer--full .p3d-drawer__pane--friends.p3d-drawer__pane--on { display:flex; flex-direction:column; }
/* Visibility must outrank protoTheme: the drawer/bar mount
   inside a .px ancestor, so .px .drw / .px .chatbar
   (0,2,0, display:flex) beat the plain .p3d-drawer /
   .p3d-chatbar display:none (0,1,0) above and the drawer
   was open on first load and could never close. These
   compound state rules (0,3,0) decide display instead. */
.px.p3d-drawer:not(.p3d-drawer--open) { display:none; }
.px.p3d-drawer.p3d-drawer--open { display:flex; flex-direction:column; }
.px.p3d-chatbar:not(.p3d-chatbar--show) { display:none; }
.px.p3d-chatbar.p3d-chatbar--show { display:flex; }
.px.p3d-drawer .p3d-drawer__pane:not(.p3d-drawer__pane--on) { display:none; }
.px.p3d-drawer .p3d-drawer__pane--on { display:flex; flex-direction:column; }
.px.p3d-drawer .p3d-profilecard:not(.p3d-profilecard--open) { display:none; }
.px.p3d-drawer .p3d-profilecard--open { display:block; }
/* protoTheme .px .msgs{min-height:14em} must not force the
   scroll area taller than the pane (footer overlap). */
.px.p3d-drawer .p3d-drawer__scroll { min-height:0;
    flex:1 1 auto; }
.px.p3d-drawer .p3d-drawer__compose,
.px.p3d-drawer .p3d-drawer__status { flex:none; }
.px.p3d-drawer .p3d-drawer__row { flex:none; }
/* Step214: cap drawer type at PC (fitProto inline font
   is 23px at 1920 wide; tabs/name clipped). Portrait
   keeps proto portrait scale. */
.px.p3d-drawer { font-size:min(16px,1.25vw,2.33dvh) !important; }
@media (orientation:portrait) {
  .px.p3d-drawer { font-size:min(16px,2.9vw) !important; }
}
.px.p3d-drawer .tb button { flex:1 1 0; min-width:0;
    padding:0 .3em; justify-content:center;
    overflow:hidden; text-overflow:ellipsis; }
.px.p3d-drawer .p3d-drawer__pane--world > .p3d-chat { flex:1 1 auto; min-height:0; }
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
            getCurrentUsername = null,
            clubClient = null,
            friendsClient = null,
            dmClient = null,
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
            chatClient, getSocket, getCurrentUsername,
            clubClient, friendsClient, dmClient,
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
        // Steps 193/195 live hide + message: handlers on
        // one socket, joined to at most one club room - the
        // ClubsView pattern. _clubNodes maps public message
        // id -> row.
        this._clubSocket = null;
        this._clubHideHandler = null;
        this._clubMessageHandler = null;
        this._joinedClubId = null;
        this._clubNodes = new Map();
        this.friends = [];
        this.onlineIds = new Set();
        this.conversations = [];
        this.dmUnread = 0;
        this.activeDm = null;
        this.dmMessages = [];
        this._dmSocket = null;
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

    _walletPill() {
        const pill = this._el(
            typeof this.onWallet === "function"
                ? "button" : "span", "r wm");
        pill.type = "button";
        pill.setAttribute?.("aria-label", "Wallet");
        const w = this.wallet;
        if (w && (w.usdt !== undefined)) {
            if (w.usdt !== undefined) {
                pill.appendChild(this._el(
                    "span", "am u", String(w.usdt)));
            }
        } else {
            pill.appendChild(this._el("span", "am", "Wallet"));
        }
        if (typeof this.onWallet === "function") {
            pill.addEventListener("click",
                () => this.onWallet());
        }
        pill.style.display = "none";
        return pill;
    }

    /** B13: the same four tabs as a full page (prototype
     *  chat-page). Back returns to the A20 drawer. */
    setFullMode(on) {
        this.fullMode = Boolean(on);
        if (this.backButton) {
            this.backButton.style.display =
                this.fullMode ? "" : "none";
        }
        if (this.walletPill) {
            this.walletPill.style.display =
                this.fullMode ? "" : "none";
        }
        if (this.fullChatButton) {
            this.fullChatButton.textContent = this.fullMode
                ? "Back to drawer" : "Open full chat";
        }
        this._paintOpen();
    }

    _build() {
        ensureStyle(this.doc);
        const el = (t, c, x) => this._el(t, c, x);

        // Lobby chat bar (PUBG): preview + unread, tap = drawer.
        ensureProtoTheme();
        this.barElement = el("button", "px cut chatbar p3d-chatbar");
        this.barElement.type = "button";
        this.barElement.setAttribute?.("aria-label", "Open chat");
        this.barElement.setAttribute?.("data-action", "chat.open");
        const barWords = el("span", "c f1");
        barWords.appendChild(el("span", "h", "World chat"));
        this.previewEl = el("span", "p3d-chatbar__preview",
            previewLine([]));
        barWords.appendChild(this.previewEl);
        this.badgeEl = el("span",
            "bdg p3d-chatbar__badge", "");
        this.barElement.append(el("span", "h lm", "\u25cf"),
            barWords, this.badgeEl);
        this.barElement.addEventListener("click", () => this.open());

        this.element = el("section", "px drw p3d-drawer");
        if (typeof window !== "undefined") {
            this._unwatchProtoFit = watchProtoFit(this.element);
        }
        this.element.setAttribute?.("aria-label", "Chat");
        const head = el("header", "dh p3d-drawer__head");
        this.backButton = el("button", "bk cut", "\u2039 Back");
        this.backButton.type = "button";
        this.backButton.style.display = "none";
        this.backButton.addEventListener("click",
            () => this.setFullMode(false));
        this.titleEl = el("span", "h p3d-drawer__title", "Chat");
        this.walletPill = this._walletPill();
        head.append(this.backButton, this.titleEl,
            el("span", "f1"), this.walletPill);
        const tabs = el("nav", "tb p3d-drawer__tabs");
        this.tabButtons = {};
        for (const tab of CHAT_TABS) {
            const b = el("button", "p3d-drawer__tab", tab.label);
            b.type = "button";
            b.addEventListener("click", () => this.selectTab(tab.id));
            this.tabButtons[tab.id] = b;
            tabs.appendChild(b);
        }
        this.closeButton = el("button",
            "x p3d-drawer__close", "\u2715");
        this.closeButton.type = "button";
        this.closeButton.setAttribute?.("aria-label", "Close chat");
        this.closeButton.addEventListener("click", () => this.close());
        head.appendChild(this.closeButton);

        this.panes = {};
        for (const tab of CHAT_TABS) {
            this.panes[tab.id] = el("div",
                `pn p3d-drawer__pane p3d-drawer__pane--${tab.id}`);
        }

        // World: the existing view, embedded (moderation kept).
        this.worldView = new GlobalChatView({
            chatClient: this.chatClient,
            getSocket: this.getSocket,
            // Step 184: a getter, read at render time - the
            // drawer is built before sign-in, so a snapshot
            // here would be null (or a previous player) for
            // the whole session. Own World messages then
            // carry no Report/Block.
            getCurrentUsername: this.getCurrentUsername,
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

        this.clubHead = el("div", "r wr");
        this.clubScroll = el("div", "msgs p3d-drawer__scroll");
        this.clubStatus = el("div", "p3d-drawer__status");
        const clubCompose = el("div", "cin p3d-drawer__compose");
        this.clubInput = el("input", "in p3d-drawer__input");
        this.clubInput.type = "text";
        this.clubInput.placeholder = "Message your club… (max 200)";
        this.clubInput.setAttribute?.("maxlength", "200");
        this.clubInput.addEventListener("keydown", (e) => {
            if (e && e.key === "Enter") this.sendClub(this.clubInput.value);
        });
        this.clubSend = el("button", "b l p3d-btn", "SEND");
        this.clubSend.type = "button";
        this.clubSend.addEventListener("click",
            () => this.sendClub(this.clubInput.value));
        clubCompose.append(this.clubInput, this.clubSend);
        this.panes.club.append(this.clubHead, this.clubScroll,
            this.clubStatus, clubCompose);

        this.friendsScroll = el("div", "c p3d-drawer__scroll");
        this.friendsStatus = el("div", "p3d-drawer__status");
        const dmCompose = el("div", "cin p3d-drawer__compose");
        this.dmInput = el("input", "in p3d-drawer__input");
        this.dmInput.type = "text";
        this.dmInput.placeholder = "Open a friend to message…";
        this.dmInput.setAttribute?.("maxlength", "200");
        this.dmInput.disabled = true;
        this.dmInput.addEventListener("keydown", (e) => {
            if (e && e.key === "Enter") this.sendDm(this.dmInput.value);
        });
        this.dmSend = el("button", "b l p3d-btn", "SEND");
        this.dmSend.type = "button";
        this.dmSend.disabled = true;
        this.dmSend.addEventListener("click",
            () => this.sendDm(this.dmInput.value));
        dmCompose.append(this.dmInput, this.dmSend);
        this.panes.friends.append(
            this.friendsScroll, this.friendsStatus, dmCompose);

        this.challengesScroll = el("div", "c p3d-drawer__scroll");
        this.challengeStatus = el("div", "p3d-drawer__status");
        this.panes.challenges.append(
            this.challengesScroll, this.challengeStatus);

        // Profile card (name tap).
        this.profileCard = el("div", "cut pad p3d-profilecard");
        this.profileName = el("div", "h p3d-profilecard__name", "");
        this.profileMeta = el("div",
            "t sm m p3d-profilecard__meta", "");
        const actions = el("div", "p3d-profilecard__actions");
        this.profileButtons = {};
        for (const [id, label] of [
            ["challenge", "Challenge to a match"],
            ["add", "Add friend"],
            ["watch", "WATCH"], ["block", "BLOCK"]
        ]) {
            const b = el("button", "b q p3d-btn", label);
            b.type = "button";
            b.addEventListener("click", () => this.profileAction(id));
            this.profileButtons[id] = b;
            actions.appendChild(b);
        }
        const dismiss = el("button", "b q p3d-btn", "CLOSE");
        dismiss.type = "button";
        dismiss.addEventListener("click", () => this.closeProfileCard());
        this.profileStatus = el("div", "p3d-drawer__status");
        this.profileCard.append(
            this.profileName, this.profileMeta, actions,
            this.profileStatus, dismiss);

        const foot = el("div", "df");
        this.fullChatButton = el("button", "b q w p3d-btn",
            "Open full chat");
        this.fullChatButton.type = "button";
        this.fullChatButton.addEventListener("click", () => {
            if (typeof this.onOpenFullChat === "function") {
                this.onOpenFullChat();
            } else {
                this.setFullMode(!this.fullMode);
            }
        });
        foot.appendChild(this.fullChatButton);
        this.footEl = foot;
        this.element.append(head, tabs,
            this.panes.world, this.panes.club,
            this.panes.friends, this.panes.challenges,
            foot, this.profileCard);
        this._paintTabs();
        this._paintOpen();
        this._bindDismiss();
    }

    /** Escape closes; a click outside the drawer (and not on
     *  the bar) closes. The outside-click listener runs in
     *  the CAPTURE phase: the click that opens the drawer
     *  (bar or dock chat entry) reaches it while the drawer
     *  is still closed, so it can never immediately re-close
     *  what that same click is about to open. Clicks inside
     *  the drawer - tabs, profile card, DM thread - are
     *  contained and never dismiss it. */
    _bindDismiss() {
        if (this._dismissBound ||
                typeof this.doc?.addEventListener !== "function") {
            return;
        }
        this._dismissBound = true;
        this.doc.addEventListener("keydown", (event) => {
            if (this.isOpen &&
                    (event?.key === "Escape" ||
                        event?.key === "Esc")) {
                this.close();
            }
        });
        this.doc.addEventListener("click", (event) => {
            if (!this.isOpen || !event?.target) {
                return;
            }
            if (this._contains(this.element, event.target) ||
                    this._contains(this.barElement, event.target)) {
                return;
            }
            this.close();
        }, true);
    }

    _contains(root, node) {
        for (let n = node; n; n = n.parentNode) {
            if (n === root) {
                return true;
            }
        }
        return false;
    }

    mount(parent) {
        // Step214 live-fail: the bar lives in the Home chat
        // slot, which is display:none in landscape/PC - a
        // drawer mounted there could never show (Friends/
        // Challenges "covered by dock"). Drawer is fixed
        // and body-level, above tab bar/dock (z 900);
        // setLobbyVisible still closes it off-lobby.
        const body = this.doc && this.doc.body;
        const drawerParent = body || parent;
        if (drawerParent && this.element) {
            drawerParent.appendChild(this.element);
        }
        if (parent && this.barElement) parent.appendChild(this.barElement);
        return this.element;
    }

    _paintBadge() {
        if (!this.badgeEl) return;
        this.badgeEl.textContent =
            this.unread > 99 ? "99+" : String(this.unread);
        this.badgeEl.className = "bdg p3d-chatbar__badge" +
            (this.unread > 0 ? " p3d-chatbar__badge--show" : "");
    }

    _paintTabs() {
        for (const tab of CHAT_TABS) {
            const on = tab.id === this.tab;
            if (this.tabButtons?.[tab.id]) {
                this.tabButtons[tab.id].className =
                    "p3d-drawer__tab" +
                    (on ? " on p3d-drawer__tab--on" : "");
            }
            if (this.panes?.[tab.id]) {
                this.panes[tab.id].className =
                    `pn p3d-drawer__pane p3d-drawer__pane--${tab.id}` +
                    (on ? " on p3d-drawer__pane--on" : "");
            }
        }
    }

    /** Bar only on the lobby; drawer closes when leaving it. */
    setLobbyVisible(visible) {
        this.lobbyVisible = visible === true;
        if (!this.lobbyVisible) this.close();
        this._paintOpen();
        if (this.lobbyVisible && this.worldView) {
            // Keep preview/socket warm without opening a page.
            this.worldView.open();
        }
    }

    _paintOpen() {
        if (this.element) {
            this.element.className = "px drw p3d-drawer" +
                (this.fullMode
                    ? " p3d-drawer--full ly pg bgx" : "") +
                (this.isOpen ? " p3d-drawer--open" : "");
            this.element.setAttribute?.(
                "aria-hidden", this.isOpen ? "false" : "true");
            try {
                this.element.inert = !this.isOpen;
            } catch { /* older webviews: display:none still hides it */ }
        }
        if (this.barElement) {
            const barShown = !this.isOpen && this.lobbyVisible;
            this.barElement.className =
                "px cut chatbar p3d-chatbar" +
                (barShown ? " p3d-chatbar--show" : "");
            this.barElement.setAttribute?.(
                "aria-hidden", barShown ? "false" : "true");
            this.barElement.setAttribute?.(
                "aria-expanded", this.isOpen ? "true" : "false");
            try {
                this.barElement.inert = !barShown;
            } catch { /* as above */ }
        }
    }

    open(tab) {
        if (tab) this.tab = normalizeTab(tab);
        this.isOpen = true;
        this.unread = 0;
        this._paintBadge();
        this._paintTabs();
        this._paintOpen();
        this._loadTab(this.tab);
        return this.tab;
    }

    close() {
        this.isOpen = false;
        this.closeProfileCard();
        // Steps 193/195: drop the club live listeners and
        // release this tab's hold on the room (Step 199:
        // the socket leaves only if ClubsView is not still
        // holding it); re-entry (open/selectTab ->
        // refreshClub) binds and joins again, exactly once.
        this._unbindClubSocket();
        this._paintOpen();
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
        if (this.profileMeta) {
            // FinalPlayerCardP/L meta, only from real fields
            // the tap carried - never invented stats.
            const parts = [];
            if (Number.isFinite(player.rating)) {
                parts.push(`Rating ${player.rating.toLocaleString()}`);
            }
            if (typeof player.message === "string" &&
                    player.message.trim()) {
                parts.push(`\u201c${player.message.trim()}\u201d`);
            }
            this.profileMeta.textContent = parts.join(" \u00b7 ");
        }
        if (this.profileStatus) this.profileStatus.textContent = "";
        if (this.profileCard) {
            this.profileCard.className =
                "cut pad p3d-profilecard " +
                "p3d-profilecard--open";
        }
        return true;
    }

    closeProfileCard() {
        this.profilePlayer = null;
        if (this.profileCard) {
            this.profileCard.className =
                "cut pad p3d-profilecard";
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
    }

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
                this.clubHead.append(
                    this._el("span", "h go", "\u265f"), words);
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
            this.clubScroll.appendChild(this._el(
                "div", "emp p3d-drawer__empty",
                emptyText || "No messages yet \u2014 say hello to your club."));
            return;
        }
        for (const m of this.clubMessages) {
            const row = this._clubRow(m);
            if (m.id) this._clubNodes.set(m.id, row);
            this.clubScroll.appendChild(row);
        }
    }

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
        av.style = av.style || {};
        av.style["--s"] = "3.2em";
        av.style.textAlign = "center";
        const col = this._el("div", "c");
        const name = this._el("button",
            "who p3d-drawer__name", `${m.username}: `);
        name.type = "button";
        name.addEventListener("click",
            () => this.openProfileCard({
                username: m.username,
                ...(Number.isFinite(m.rating)
                    ? { rating: m.rating } : {}),
                ...(typeof m.body === "string" && m.body.trim()
                    ? { message: m.body } : {})
            }));
        col.append(name,
            this._el("span", "bub", m.body || ""));
        row.append(av, col);
        return row;
    }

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
    }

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
    }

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
    }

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
                    ? message.featuredBadge : null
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
    }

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
            this.clubScroll.appendChild(this._el(
                "div", "emp p3d-drawer__empty",
                "No messages yet \u2014 say hello to your club."));
        }
        return removed;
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
    }

    _conversationFor(username) {
        const wanted = String(username || "").toLowerCase();
        return this.conversations.find((c) =>
            String(c.username || "").toLowerCase() === wanted) || null;
    }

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
        if (!this.friends.length) {
            this.friendsScroll.appendChild(this._el(
                "div", "emp p3d-drawer__empty",
                emptyText || "No friends yet \u2014 add players from World chat."));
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
        for (const friend of sorted) {
            const convo = this._conversationFor(friend.username);
            const row = this._el("div", "li p3d-drawer__row");
            const av = this._el("span", "cut avw",
                (friend.username || "P").slice(0, 1)
                    .toUpperCase());
            av.style = av.style || {};
            av.style["--s"] = "3.6em";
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
                ...(Number.isFinite(friend.rating)
                    ? { rating: friend.rating } : {}),
                ...(convo?.lastMessage?.body
                    ? { message: convo.lastMessage.body } : {})
            }));
            nameBox.appendChild(name);
            if (convo?.lastMessage?.body) {
                nameBox.appendChild(this._el(
                    "div", "t sm m p3d-drawer__preview",
                    `${convo.lastMessage.mine ? "You: " : ""}` +
                    convo.lastMessage.body));
            }
            row.append(av, dot, nameBox);
            if (convo?.unreadCount > 0) {
                row.appendChild(this._el("span",
                    "bdg p3d-drawer__unread",
                    convo.unreadCount > 99
                        ? "99+" : String(convo.unreadCount)));
            }
            const message = this._el("button",
                "b s l p3d-btn", "MESSAGE");
            message.type = "button";
            message.disabled = !this.dmClient?.getThread;
            message.addEventListener("click",
                () => this.openDm(friend.username));
            row.appendChild(message);
            this.friendsScroll.appendChild(row);
        }
    }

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
    }

    closeDm() {
        this.activeDm = null;
        this.dmMessages = [];
        this._renderFriends();
        this.refreshFriends();
    }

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
            this.friendsScroll.appendChild(this._el(
                "div", "p3d-drawer__empty",
                "No messages yet — say hello."));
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
        if (this.dmInput) {
            this.dmInput.disabled = false;
            this.dmInput.placeholder =
                `Message ${this.activeDm}… (max 200)`;
        }
        if (this.dmSend) this.dmSend.disabled = false;
        this.friendsScroll.scrollTop =
            this.friendsScroll.scrollHeight || 0;
    }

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
    }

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
    }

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
    }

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
                "div", "emp p3d-drawer__empty",
                emptyText ||
                "No open duels right now \u2014 throw one from the CHALLENGES board."));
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
                "b s l p3d-btn", "JOIN");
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
