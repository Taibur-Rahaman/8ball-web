import { ensureOverlayStyles } from "./overlayPrimitive.js";

// ============================================================
// CLUBS VIEW (2026-12-13, WS5 UI)
// ============================================================
//
// The club screen (plan §9, WS5 ClubService): create or join
// a club, leave it, the club leaderboard, club chat under the
// Global Chat rules, and club vs club challenges
// (create / accept / result).
//
// ---- DISPLAY ONLY ----
// Everything shown comes from GET/POST /api/clubs/*, drawn as
// sent. A tap sends an id or a name and nothing else: create
// sends only the name, join/leave only the club id, a chat
// message only its text, a challenge only the two club ids
// and the format. Nothing here knows a fee, a payout or a
// leaderboard rule: club challenges carry NO entry fee in v1
// (paid club challenges need the plan §3 escrow first), and
// the leaderboard order is the server's.
//
// ---- CLUB CHAT REUSES THE GLOBAL CHAT RULES ----
// Text only, max 200 characters, no links, no wallet
// addresses, rate-limited server-side. A message is rendered
// only after the server accepts it: the client never renders
// optimistically, so a refused message can never appear on
// the sender's own screen.
//
// ---- OPEN CHALLENGES LIST (Wave 11) ----
// GET /api/clubs/challenges lists the open club-vs-club
// challenges for my club (thrown by it or at it), and
// refresh() loads it, so "challenges thrown at my club" show
// without anyone sharing an id. The accept-by-id field stays
// as a fallback. An accepted challenge is no longer "open",
// so the list drops it; this session keeps it (merge in
// _refreshChallenges) so its result can still be recorded
// here. Private friend challenges are never in this list:
// the server only ever returns club-vs-club rows.
//
// ---- NO MONEY ON THIS SCREEN ----
// No wallet, no USDT, no stake is ever rendered: the view
// renders only named fields from the club answers, never a
// dump of a payload. The test pins that with adversarial
// payloads.

const STYLE_ID = "pool3d-clubs-style";

const CSS = `
.p3d-clubs {
    --cl-lime: var(--arena-lime, #C6FF5A);
    --cl-gold: var(--arena-gold, #F7D250);
    --cl-text: var(--arena-text, #EDEFE8);
    --cl-dim: rgba(237, 239, 232, 0.52);
    --cl-line: rgba(237, 239, 232, 0.08);
    --cl-display: var(--arena-font-display, system-ui, sans-serif);
    --cl-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-clubs__card {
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
    color: var(--cl-text);
}
.p3d-clubs__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
}
.p3d-clubs__eyebrow {
    font-family: var(--cl-body);
    font-size: 11px;
    letter-spacing: 0.18em;
    color: var(--cl-dim);
}
.p3d-clubs__title {
    font-family: var(--cl-display);
    font-size: 32px;
    line-height: 1;
    letter-spacing: 0.02em;
}
.p3d-clubs__body {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    min-height: 0;
    padding-right: 4px;
}
.p3d-clubs__section {
    font-family: var(--cl-body);
    font-weight: 700;
    font-size: 13px;
    letter-spacing: 0.08em;
    margin: 16px 0 8px;
}
.p3d-clubs__section:first-child { margin-top: 0; }
.p3d-clubs__line {
    font-family: var(--cl-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-clubs__dim { color: var(--cl-dim); }
.p3d-clubs__gold { color: var(--cl-gold); }
.p3d-clubs__row {
    display: flex;
    gap: 8px;
    margin-top: 10px;
    flex-wrap: wrap;
    align-items: center;
}
.p3d-clubs__input, .p3d-clubs__select {
    min-height: 44px;
    border-radius: 10px;
    border: 1px solid var(--cl-line);
    background: rgba(237, 239, 232, 0.06);
    color: var(--cl-text);
    font-family: var(--cl-body);
    font-size: 15px;
    padding: 0 12px;
}
.p3d-clubs__input { flex: 1; min-width: 0; }
.p3d-clubs__item {
    border: 1px solid var(--cl-line);
    border-radius: 10px;
    padding: 10px 12px;
    margin-top: 8px;
    font-family: var(--cl-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-clubs__item--mine { border-color: rgba(198, 255, 90, 0.4); }
.p3d-clubs__msg {
    font-family: var(--cl-body);
    font-size: 14px;
    line-height: 1.45;
    overflow-wrap: anywhere;
}
.p3d-clubs__msg--system { color: var(--cl-dim); font-style: italic; }
.p3d-clubs__name { color: var(--cl-lime); font-weight: 700; }
.p3d-clubs__status {
    min-height: 18px;
    font-family: var(--cl-body);
    font-size: 13px;
    color: var(--cl-dim);
    margin: 8px 0;
}
.p3d-clubs__status--bad { color: #FF8A7A; }
.p3d-clubs__status--good { color: var(--cl-lime); }
@media (max-width: 560px) {
    .p3d-clubs__card {
        height: 100vh;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-clubs__card { height: 100dvh; max-height: 100dvh; }
    }
    .p3d-clubs__title { font-size: 28px; }
    .p3d-clubs .p3d-btn { min-height: 44px; }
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

/** The server's club-challenge refusal codes, in plain words. */
export const CLUB_MESSAGES = Object.freeze({
    INVALID_NAME: "Give the club a name first.",
    ALREADY_IN_CLUB: "You are already in a club — leave it first.",
    CLUB_FULL: "That club is full.",
    CLUB_NOT_FOUND: "That club could not be found.",
    NOT_A_MEMBER: "You are not a member of that club.",
    OWNER_CANNOT_LEAVE: "The owner cannot leave — hand the club over first.",
    SAME_CLUB: "A club cannot challenge itself.",
    INVALID_FORMAT: "Pick a challenge format first.",
    CHALLENGE_ALREADY_OPEN: "There is already an open challenge between these clubs.",
    CHALLENGE_NOT_FOUND: "That challenge could not be found.",
    CHALLENGE_NOT_OPEN: "That challenge is no longer open.",
    CHALLENGE_NOT_ACCEPTED: "That challenge has not been accepted yet.",
    INVALID_WINNER: "Pick one of the two clubs as the winner.",
    EMPTY_MESSAGE: "Type a message first.",
    MESSAGE_TOO_LONG: "Keep it to 200 characters.",
    LINKS_NOT_ALLOWED: "Links aren't allowed in club chat.",
    WALLET_ADDRESS_NOT_ALLOWED: "Wallet addresses aren't allowed in chat.",
    PAYMENT_OFFER_NOT_ALLOWED: "Payment offers aren't allowed in chat.",
    PROFANITY: "That message isn't allowed.",
    DUPLICATE: "You already sent that.",
    RATE_LIMITED: "Slow down — wait a few seconds.",
    MUTED: "You're muted for a while. Wait before sending again.",
    NEW_ACCOUNT: "Play a few matches first.",
    INVALID_MESSAGE: "That message isn't allowed."
});

const say = (reason) =>
    CLUB_MESSAGES[reason] || "Couldn't reach the server. Try again.";

/** "open" -> "Open — waiting for the other club". Pure. */
export function challengeStatusLabel(status) {
    switch (status) {
        case "open":
            return "Open — waiting for the other club";
        case "accepted":
            return "Accepted — play it, then record the result";
        case "played":
            return "Played";
        default:
            return typeof status === "string" && status
                ? status
                : "Unknown";
    }
}

/**
 * One line for a club challenge. Pure.
 *
 * @param {object} challenge - { fromClubId, toClubId, format, status, winnerClubId }
 * @param {Function} nameOf - (clubId) => the club's name
 */
export function challengeText(challenge, nameOf) {
    const from = nameOf(challenge.fromClubId);
    const to = nameOf(challenge.toClubId);
    const winner = challenge.winnerClubId
        ? ` · winner ${nameOf(challenge.winnerClubId)}`
        : "";
    return `${from} vs ${to} · ${challenge.format || "duel"} · ` +
        `${challengeStatusLabel(challenge.status)}${winner}`;
}

/** Club challenge formats the server accepts. */
export const CLUB_CHALLENGE_FORMATS = Object.freeze(["duel", "bracket"]);

export default class ClubsView {

    /**
     * @param {object} options
     * @param {object} options.ws5Client - the /api/clubs calls
     * @param {Function} [options.onBack]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            ws5Client = null,
            onBack = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.ws5Client = ws5Client;
        this.onBack = onBack;
        this.doc = doc;

        this.myClub = null;
        this.leaderboard = [];
        this.chatMessages = [];
        /** Open challenges from the server list, plus any
         *  accepted in this session (see the header). */
        this.challenges = [];
        this.state = "idle";
        this.error = null;
        this._pending = null;
        this._acting = new Set();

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

        this.element = el("div", "p3d-scrim p3d-scrim--show p3d-clubs");
        this.card = el("div", "p3d-panel p3d-clubs__card");

        const head = el("div", "p3d-clubs__head");
        const titles = el("div");
        titles.append(
            el("div", "p3d-clubs__eyebrow",
                "YOUR CREW · CLUB VS CLUB"),
            el("div", "p3d-clubs__title", "CLUBS")
        );

        this.backButton = el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });

        head.append(titles, this.backButton);

        this.bodyEl = el("div", "p3d-clubs__body");
        this.statusEl = el("div", "p3d-clubs__status");
        this.statusEl.setAttribute?.("aria-live", "polite");

        this.card.append(head, this.bodyEl, this.statusEl);
        this.element.appendChild(this.card);

        this._render();
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    _status(text, tone = "") {
        if (!this.statusEl) {
            return;
        }
        this.statusEl.textContent = text || "";
        this.statusEl.className = "p3d-clubs__status" +
            (tone ? ` p3d-clubs__status--${tone}` : "");
    }

    _nameOf(clubId) {
        if (this.myClub && this.myClub.id === clubId) {
            return this.myClub.name;
        }
        const found = this.leaderboard.find(
            (c) => c.clubId === clubId || c.id === clubId);
        if (found) {
            return found.name;
        }
        return typeof clubId === "string" ? clubId.slice(0, 8) : "A club";
    }

    /**
     * Refetches my club, the leaderboard and (when in a club)
     * its chat. Never throws.
     */
    refresh() {
        if (this._pending) {
            return this._pending;
        }
        if (!this.ws5Client ||
            typeof this.ws5Client.getMyClub !== "function" ||
            typeof this.ws5Client.getClubLeaderboard !== "function") {
            this.state = "error";
            this.error = "NO_CLIENT";
            this._render();
            return Promise.resolve({ ok: false, reason: "NO_CLIENT" });
        }
        this.state = "loading";
        this._render();
        this._pending = (async () => {
            let mine = null;
            let board = null;
            try {
                mine = await this.ws5Client.getMyClub();
            } catch {
                mine = null;
            }
            try {
                board = await this.ws5Client.getClubLeaderboard();
            } catch {
                board = null;
            }
            if (!mine || !mine.ok) {
                this.state = "error";
                this.error = (mine && mine.reason) || "REQUEST_FAILED";
                this._status(
                    `Could not load clubs: ${this.error}`, "bad");
                this._render();
                return { ok: false, reason: this.error };
            }
            this.myClub = mine.club || null;
            this.leaderboard = board && board.ok
                ? (board.leaderboard || [])
                : [];
            this.state = "idle";
            this.error = null;
            await this._refreshChat();
            await this._refreshChallenges();
            this._render();
            return { ok: true };
        })().finally(() => {
            this._pending = null;
        });
        return this._pending;
    }

    async _refreshChat() {
        this.chatMessages = [];
        if (!this.myClub ||
            typeof this.ws5Client.getClubChat !== "function") {
            return;
        }
        let result = null;
        try {
            result = await this.ws5Client.getClubChat(this.myClub.id);
        } catch {
            result = null;
        }
        if (result && result.ok) {
            this.chatMessages = Array.isArray(result.messages)
                ? result.messages.slice(-50)
                : [];
        }
    }

    /**
     * Loads the open club challenges for my club from the
     * server list. Never throws: a missing client method
     * (older fake) or a failed call keeps what this session
     * already knows instead of blanking the section.
     */
    async _refreshChallenges() {
        if (!this.myClub ||
            typeof this.ws5Client.getClubChallenges !== "function") {
            if (!this.myClub) {
                this.challenges = [];
            }
            return;
        }
        let result = null;
        try {
            result = await this.ws5Client.getClubChallenges();
        } catch {
            result = null;
        }
        if (!result || !result.ok ||
            !Array.isArray(result.challenges)) {
            return;
        }
        const listed = result.challenges.filter(
            (c) => c && c.id && c.status === "open");
        const listedIds = new Set(listed.map((c) => c.id));
        // Accepted here but no longer open on the server:
        // keep it so the result can still be recorded.
        const kept = this.challenges.filter((c) =>
            c.status === "accepted" && !listedIds.has(c.id));
        this.challenges = [...listed, ...kept];
    }

    async _createClub() {
        const name = (this.createInput.value || "").trim();
        if (name.length === 0) {
            this._status(say("INVALID_NAME"), "bad");
            return;
        }
        const result = await this._call(
            () => this.ws5Client.createClub(name));
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this._status(`Club ${result.club.name} created — welcome in.`, "good");
        await this.refresh();
    }

    async _joinClub(clubId) {
        if (this._acting.has(`join:${clubId}`)) {
            return;
        }
        this._acting.add(`join:${clubId}`);
        const result = await this._call(
            () => this.ws5Client.joinClub(clubId));
        this._acting.delete(`join:${clubId}`);
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this._status(`Joined ${result.club.name}.`, "good");
        await this.refresh();
    }

    async _leaveClub() {
        if (!this.myClub || this._acting.has("leave")) {
            return;
        }
        this._acting.add("leave");
        const result = await this._call(
            () => this.ws5Client.leaveClub(this.myClub.id));
        this._acting.delete("leave");
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this._status("You left the club.", "good");
        await this.refresh();
    }

    async _sendChat() {
        if (!this.myClub) {
            return;
        }
        const value = this.chatInput.value || "";
        if (value.trim().length === 0) {
            this._status(say("EMPTY_MESSAGE"), "bad");
            return;
        }
        const result = await this._call(
            () => this.ws5Client.postClubChat(this.myClub.id, value));
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this.chatInput.value = "";
        await this._refreshChat();
        this._render();
    }

    async _throwChallenge() {
        if (!this.myClub) {
            return;
        }
        const toClubId = this.targetSelect.value;
        const format = this.formatSelect.value;
        if (!toClubId) {
            this._status(say("CLUB_NOT_FOUND"), "bad");
            return;
        }
        const result = await this._call(
            () => this.ws5Client.throwClubChallenge(
                this.myClub.id, toClubId, format));
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this.challenges.push(result.challenge);
        this._status(
            `Challenge thrown at ${this._nameOf(toClubId)} — ` +
            `it now shows in their club challenges.`, "good");
        await this.refresh();
    }

    async _acceptChallenge(challengeId) {
        const id = (challengeId || "").trim();
        if (id.length === 0) {
            this._status(say("CHALLENGE_NOT_FOUND"), "bad");
            return;
        }
        const result = await this._call(
            () => this.ws5Client.acceptClubChallenge(id));
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this._rememberChallenge(result.challenge);
        this._status("Challenge accepted — play it, then record the result.", "good");
        this._render();
    }

    async _recordResult(challenge, winnerClubId) {
        if (this._acting.has(`result:${challenge.id}`)) {
            return;
        }
        this._acting.add(`result:${challenge.id}`);
        const result = await this._call(
            () => this.ws5Client.recordClubChallengeResult(
                challenge.id, winnerClubId));
        this._acting.delete(`result:${challenge.id}`);
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this._rememberChallenge(result.challenge);
        this._status(
            `${this._nameOf(winnerClubId)} won the club challenge.`, "good");
        await this.refresh();
    }

    _rememberChallenge(challenge) {
        if (!challenge || !challenge.id) {
            return;
        }
        const at = this.challenges.findIndex((c) => c.id === challenge.id);
        if (at >= 0) {
            this.challenges[at] = challenge;
        } else {
            this.challenges.push(challenge);
        }
    }

    /** One guarded client call: a throwing client becomes a failed result. */
    async _call(fn) {
        if (!this.ws5Client || typeof fn !== "function") {
            return { ok: false, reason: "NO_CLIENT" };
        }
        try {
            return await fn();
        } catch {
            return { ok: false, reason: "REQUEST_FAILED" };
        }
    }

    _render() {
        if (!this.bodyEl) {
            return;
        }
        const el = (t, c, x) => this._el(t, c, x);
        this.bodyEl.replaceChildren();

        if (this.state === "loading") {
            this.bodyEl.appendChild(
                el("div", "p3d-clubs__line p3d-clubs__dim", "Loading clubs…"));
            return;
        }

        if (this.state === "error" || !this.ws5Client) {
            this.bodyEl.appendChild(
                el("div", "p3d-clubs__line",
                    "Clubs could not be loaded. Try again from the lobby."));
            return;
        }

        // ---- my club ----
        this.bodyEl.appendChild(
            el("div", "p3d-clubs__section", "MY CLUB"));
        if (!this.myClub) {
            this.bodyEl.appendChild(
                el("div", "p3d-clubs__line p3d-clubs__dim",
                    "You are not in a club yet — create one, or join " +
                    "one from the leaderboard below. One club per player."));
            const form = el("div", "p3d-clubs__row");
            this.createInput = el("input", "p3d-clubs__input");
            this.createInput.type = "text";
            this.createInput.placeholder = "Club name";
            this.createInput.setAttribute?.("aria-label", "New club name");
            this.createInput.setAttribute?.("maxlength", "50");
            const create = el("button", "p3d-btn", "CREATE CLUB");
            create.type = "button";
            create.addEventListener("click", () => this._createClub());
            form.append(this.createInput, create);
            this.bodyEl.appendChild(form);
        } else {
            const club = this.myClub;
            const card = el("div", "p3d-clubs__item p3d-clubs__item--mine");
            card.appendChild(
                el("div", "p3d-clubs__line", club.name));
            card.appendChild(
                el("div", "p3d-clubs__line p3d-clubs__dim",
                    `${club.memberCount ?? "?"} members · ` +
                    `${club.wins ?? 0} wins · ${club.matches ?? 0} matches`));
            if (Array.isArray(club.members) && club.members.length > 0) {
                const members = club.members.map((m) =>
                    `${m.role || "member"} · ${String(m.userId || "").slice(0, 8)}…`);
                card.appendChild(
                    el("div", "p3d-clubs__line p3d-clubs__dim",
                        `Members: ${members.join(", ")}`));
            }
            const leave = el("button", "p3d-btn", "LEAVE CLUB");
            leave.type = "button";
            leave.addEventListener("click", () => this._leaveClub());
            const row = el("div", "p3d-clubs__row");
            row.appendChild(leave);
            card.appendChild(row);
            this.bodyEl.appendChild(card);
        }

        // ---- leaderboard ----
        this.bodyEl.appendChild(
            el("div", "p3d-clubs__section", "CLUB LEADERBOARD"));
        if (this.leaderboard.length === 0) {
            this.bodyEl.appendChild(
                el("div", "p3d-clubs__line p3d-clubs__dim",
                    "No clubs yet — create the first one above."));
        } else {
            for (const entry of this.leaderboard) {
                const id = entry.clubId || entry.id;
                const mine = this.myClub && this.myClub.id === id;
                const card = el("div", "p3d-clubs__item" +
                    (mine ? " p3d-clubs__item--mine" : ""));
                card.appendChild(
                    el("div", "p3d-clubs__line",
                        `${entry.name}${mine ? " · your club" : ""}`));
                card.appendChild(
                    el("div", "p3d-clubs__line p3d-clubs__dim",
                        `${entry.wins ?? 0} wins · ${entry.matches ?? 0} matches · ` +
                        `${entry.members ?? "?"} members`));
                if (!this.myClub) {
                    const row = el("div", "p3d-clubs__row");
                    const join = el("button", "p3d-btn", "JOIN");
                    join.type = "button";
                    join.disabled = this._acting.has(`join:${id}`);
                    join.addEventListener("click", () => this._joinClub(id));
                    row.appendChild(join);
                    card.appendChild(row);
                }
                this.bodyEl.appendChild(card);
            }
        }

        if (!this.myClub) {
            return;
        }

        // ---- club chat ----
        this.bodyEl.appendChild(
            el("div", "p3d-clubs__section", "CLUB CHAT"));
        this.bodyEl.appendChild(
            el("div", "p3d-clubs__line p3d-clubs__dim",
                "Same rules as Global Chat: text only, max 200 " +
                "characters, no links, no wallet addresses."));
        if (this.chatMessages.length === 0) {
            this.bodyEl.appendChild(
                el("div", "p3d-clubs__line p3d-clubs__dim",
                    "No messages yet — say hello to your club."));
        } else {
            for (const message of this.chatMessages) {
                const node = el("div", "p3d-clubs__msg" +
                    (message.kind === "system"
                        ? " p3d-clubs__msg--system" : ""));
                if (message.kind === "system") {
                    node.textContent = message.body;
                } else {
                    node.append(
                        el("span", "p3d-clubs__name",
                            `${message.username || "Player"}: `),
                        el("span", null, message.body));
                }
                this.bodyEl.appendChild(node);
            }
        }
        const compose = el("div", "p3d-clubs__row");
        this.chatInput = el("input", "p3d-clubs__input");
        this.chatInput.type = "text";
        this.chatInput.placeholder = "Message your club… (max 200 characters)";
        this.chatInput.setAttribute?.("aria-label", "Message club chat");
        this.chatInput.setAttribute?.("maxlength", "200");
        this.chatInput.addEventListener("keydown", (event) => {
            if (event && event.key === "Enter") {
                this._sendChat();
            }
        });
        const send = el("button", "p3d-btn", "SEND");
        send.type = "button";
        send.addEventListener("click", () => this._sendChat());
        compose.append(this.chatInput, send);
        this.bodyEl.appendChild(compose);

        // ---- club vs club challenges ----
        this.bodyEl.appendChild(
            el("div", "p3d-clubs__section", "CLUB VS CLUB CHALLENGES"));
        this.bodyEl.appendChild(
            el("div", "p3d-clubs__line p3d-clubs__dim",
                "Friendly club matches — no entry fee. The matches " +
                "themselves are played elsewhere; this records the " +
                "club-level challenge and its result."));
        const form = el("div", "p3d-clubs__row");
        this.targetSelect = el("select", "p3d-clubs__select");
        const others = this.leaderboard.filter(
            (c) => (c.clubId || c.id) !== this.myClub.id);
        if (others.length === 0) {
            const option = el("option", null, "No other club yet");
            option.value = "";
            this.targetSelect.appendChild(option);
        }
        for (const other of others) {
            const option = el("option", null, other.name);
            option.value = other.clubId || other.id;
            this.targetSelect.appendChild(option);
        }
        this.formatSelect = el("select", "p3d-clubs__select");
        for (const format of CLUB_CHALLENGE_FORMATS) {
            const option = el("option", null, format);
            option.value = format;
            this.formatSelect.appendChild(option);
        }
        const throwButton = el("button", "p3d-btn", "THROW CHALLENGE");
        throwButton.type = "button";
        throwButton.addEventListener("click", () => this._throwChallenge());
        form.append(this.targetSelect, this.formatSelect, throwButton);
        this.bodyEl.appendChild(form);

        const acceptRow = el("div", "p3d-clubs__row");
        this.acceptInput = el("input", "p3d-clubs__input");
        this.acceptInput.type = "text";
        this.acceptInput.placeholder = "Challenge id to accept";
        this.acceptInput.setAttribute?.("aria-label", "Challenge id to accept");
        const accept = el("button", "p3d-btn", "ACCEPT");
        accept.type = "button";
        accept.addEventListener("click", () =>
            this._acceptChallenge(this.acceptInput.value));
        acceptRow.append(this.acceptInput, accept);
        this.bodyEl.appendChild(acceptRow);

        if (this.challenges.length === 0) {
            this.bodyEl.appendChild(
                el("div", "p3d-clubs__line p3d-clubs__dim",
                    "No open club challenges for your club yet."));
        } else {
            for (const challenge of this.challenges) {
                const card = el("div", "p3d-clubs__item");
                const nameOf = (id) => {
                    if (id === challenge.fromClubId &&
                        challenge.fromClubName) {
                        return challenge.fromClubName;
                    }
                    if (id === challenge.toClubId &&
                        challenge.toClubName) {
                        return challenge.toClubName;
                    }
                    return this._nameOf(id);
                };
                if (challenge.status === "open") {
                    card.appendChild(
                        el("div", "p3d-clubs__line p3d-clubs__dim",
                            challenge.toClubId === this.myClub.id
                                ? "Incoming challenge"
                                : "Outgoing challenge"));
                }
                card.appendChild(
                    el("div", "p3d-clubs__line",
                        challengeText(challenge, nameOf)));
                if (challenge.status === "open" &&
                    challenge.toClubId === this.myClub.id) {
                    const row = el("div", "p3d-clubs__row");
                    const acceptBtn = el("button", "p3d-btn", "ACCEPT");
                    acceptBtn.type = "button";
                    acceptBtn.addEventListener("click", () =>
                        this._acceptChallenge(challenge.id));
                    row.appendChild(acceptBtn);
                    card.appendChild(row);
                }
                if (challenge.status === "accepted") {
                    const row = el("div", "p3d-clubs__row");
                    for (const winnerId of [
                        challenge.fromClubId, challenge.toClubId
                    ]) {
                        const won = el("button", "p3d-btn",
                            `${this._nameOf(winnerId)} WON`);
                        won.type = "button";
                        won.disabled = this._acting.has(
                            `result:${challenge.id}`);
                        won.addEventListener("click", () =>
                            this._recordResult(challenge, winnerId));
                        row.appendChild(won);
                    }
                    card.appendChild(row);
                }
                this.bodyEl.appendChild(card);
            }
        }
    }

}
