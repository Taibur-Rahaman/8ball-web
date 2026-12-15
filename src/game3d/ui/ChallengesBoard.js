import { formatUsdt, UNITS_PER_USDT } from "../../shared/money.js";

// ============================================================
// CHALLENGES BOARD
// ============================================================
//
// The lobby's challenge board (plan §3): open challenges with
// creator, tier, entry, slots filled, time left and a Join
// button; a throw-a-challenge form; and MY CHALLENGES, where a
// finished challenge shows its result and a REMATCH button.
//
// Same contract as TournamentLobbyView: .element, .mount(),
// .refresh() (always from the server, never a cache - a
// challenge that filled two seconds ago must not still offer
// a Join button), .backButton.
//
// ---- GLOBAL CHAT HOOK (parallel workstream - DO NOT BUILD
// CHAT HERE) ----
// Challenge cards also belong in Global Chat (plan §2/§3).
// That is a separate agent's work and this file must not
// touch any chat file. The hook is onChallengePosted, wired
// by main3d when chat lands: it receives the SERVER's
// challenge object after a successful create or join, and
// the chat side posts it as a card. Until it is wired it is
// null and this board is the only place challenges appear.
// Search for CHAT-HOOK to find both call sites.

const STYLE_ID = "p3d-challenges-style";

const CSS = `
.p3d-chal__grid { display: grid; gap: 10px; margin-top: 12px; }
.p3d-chal__card { border: 1px solid var(--arena-line, #2a2a2a);
    border-radius: 10px; padding: 12px; }
.p3d-chal__title { font-weight: 700; letter-spacing: .04em; }
.p3d-chal__meta { opacity: .85; font-size: 13px; margin-top: 4px; }
.p3d-chal__row { display: flex; gap: 8px; margin-top: 10px;
    flex-wrap: wrap; align-items: center; }
.p3d-chal__form { display: flex; gap: 8px; margin-top: 12px;
    flex-wrap: wrap; align-items: center; }
.p3d-chal__form select, .p3d-chal__form input {
    padding: 8px; border-radius: 8px; }
.p3d-chal__section { font-weight: 700; margin-top: 18px;
    letter-spacing: .04em; }
.p3d-chal__status { margin-top: 8px; min-height: 1.2em; }
`;

function ensureStyle(doc) {

    if (doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

const CATEGORY_LABELS = Object.freeze({
    DUEL: "1v1 Duel",
    BRACKET: "Bracket Cup",
    KING: "King of the Table",
    PRACTICE: "Practice Challenge"
});

/** Whole minutes/seconds left, never a negative. */
export function timeLeftText(expiresAt, nowMs = Date.now()) {

    const ms = new Date(expiresAt).getTime() - nowMs;

    if (ms <= 0) {
        return "expiring…";
    }

    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    if (minutes <= 0) {
        return `${seconds}s left`;
    }

    return `${minutes}m ${seconds}s left`;

}

export default class ChallengesBoard {

    /**
     * @param {object} options
     * @param {object} options.challengeClient - list()/mine()/etc.
     * @param {Function} [options.onBack]
     * @param {Function} [options.onChallengePosted] - CHAT-HOOK:
     *   (challenge) => void, wired by main3d when Global Chat
     *   lands. Receives the SERVER's challenge after create/join.
     * @param {Function} [options.onMatchReady] - (challenge) => void,
     *   fired when a join/create auto-starts a table.
     * @param {Function} [options.onEnterMatch] - (challenge,
     *   matchId, matchStatus) => void, fired by the ENTER
     *   TABLE button after the server marked the player
     *   entered and returned THEIR match id (P0-1). main3d
     *   readies it through the existing paidMatch:ready path.
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            challengeClient = null,
            onBack = null,
            onChallengePosted = null,
            onMatchReady = null,
            onEnterMatch = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.challengeClient = challengeClient;
        this.onBack = onBack;
        this.onChallengePosted = onChallengePosted;
        this.onMatchReady = onMatchReady;
        this.onEnterMatch = onEnterMatch;
        this.doc = doc;

        this.challenges = [];
        this.mine = [];
        this.state = "idle";
        this.error = null;
        // True while the status line is showing the loading
        // placeholder (2026-12-15 fix): _render used to write
        // "Loading challenges…" and never clear it, so it sat
        // above the loaded lists forever. The flag lets the
        // next render replace exactly that placeholder - and
        // only that placeholder, never an action message
        // ("Could not join: …") set through _setStatus.
        this._loadingStatus = false;

        // Joins in flight, by challenge id. A second click on
        // the same card while the first is unanswered would be
        // a second real entry attempt against a real wallet, so
        // the button is disabled and the id is held here until
        // the server has replied.
        this._joining = new Set();
        this._acting = new Set();
        // Private invite being composed (Wave 6): the friend
        // whose CHALLENGE button brought the player here, or
        // null for an open board challenge. Cleared on a
        // successful throw; the server re-verifies friendship.
        this.pendingInvite = null;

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

        this.element = el("div", "p3d-over p3d-over--show p3d-tour");

        this.card = el("div", "p3d-over__card");

        const head = el("div", "p3d-tour__head");

        const titles = el("div");

        titles.append(
            el("div", "p3d-tour__eyebrow", "THROW DOWN · WIN THE POT"),
            el("div", "p3d-tour__title", "CHALLENGES"));

        head.appendChild(titles);

        this.backButton = el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";

        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });

        head.appendChild(this.backButton);

        this.status = el("div", "p3d-tour__status", "");

        // ---- throw a challenge ----
        const form = el("div", "p3d-chal__form");

        this.categorySelect = el("select");
        for (const [value, label] of Object.entries(CATEGORY_LABELS)) {
            const option = el("option", null, label);
            option.value = value;
            this.categorySelect.appendChild(option);
        }

        this.feeInput = el("input");
        this.feeInput.type = "number";
        this.feeInput.min = "0";
        this.feeInput.max = "32768";
        this.feeInput.step = "1";
        this.feeInput.value = "2";
        this.feeInput.placeholder = "Entry USDT";
        this.feeInput.setAttribute("aria-label", "Entry fee in USDT");

        this.sizeSelect = el("select");
        for (const size of [4, 8]) {
            const option = el("option", null, `${size} players`);
            option.value = String(size);
            this.sizeSelect.appendChild(option);
        }
        this.sizeSelect.setAttribute("aria-label", "Bracket size");

        this.createButton = el("button", "p3d-btn", "THROW CHALLENGE");
        this.createButton.type = "button";

        this.createButton.addEventListener("click", () => {
            this._create();
        });

        form.append(
            this.categorySelect, this.feeInput, this.sizeSelect,
            this.createButton);

        // Named-friend note (2026-12-14): set by openForFriend,
        // cleared after a successful throw. It lives outside
        // the status line so a refresh cannot erase it.
        this.friendNote = el("div", "p3d-chal__meta", "");
        this.friendNote.style.display = "none";

        this.card.append(head, this.status, this.friendNote, form);

        this.openSection = el("div", "p3d-chal__section", "OPEN CHALLENGES");
        this.openGrid = el("div", "p3d-chal__grid");
        this.mineSection = el("div", "p3d-chal__section", "MY CHALLENGES");
        this.mineGrid = el("div", "p3d-chal__grid");

        this.card.append(
            this.openSection, this.openGrid,
            this.mineSection, this.mineGrid);

        this.element.appendChild(this.card);

        this._render();

    }

    /** Same contract as every other overlay in this folder. */
    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /**
     * Refetches both lists.
     *
     * Always from the server, never from a cache: a challenge
     * that filled two seconds ago must not still offer a Join
     * button, and a pot grows with every join.
     */
    async refresh() {

        if (!this.challengeClient) {
            return { ok: false, reason: "NO_CLIENT" };
        }

        this.state = "loading";
        this._render();

        // ChallengeClient's contract is never-throw, but the
        // loading state must clear on EVERY exit - success,
        // empty, refused, or a client that throws anyway -
        // so a throw lands in the same error state as a
        // refused request instead of leaving "Loading…" up.
        let open;
        let mine;
        try {
            [open, mine] = await Promise.all([
                this.challengeClient.list(),
                this.challengeClient.mine()
            ]);
        } catch {
            open = { ok: false, reason: "REQUEST_FAILED" };
            mine = { ok: false, challenges: [] };
        }

        if (!open || !open.ok) {
            this.state = "error";
            this.error = (open && open.reason) || "REQUEST_FAILED";
            this._render();
            return { ok: false, reason: this.error };
        }

        this.challenges = open.challenges || [];
        this.mine = mine && mine.ok ? (mine.challenges || []) : [];
        this.state = "idle";
        this.error = null;
        this._render();

        return { ok: true };

    }

    /**
     * Arrive from a friend's CHALLENGE button: compose a
     * private DUEL for them (Wave 6). Nothing is posted by
     * arriving. Only that friend can take the seat - the
     * challenge is hidden from everyone else's board and they
     * get a notification. PRACTICE (free) may be chosen
     * instead; BRACKET/KING cannot be private.
     */
    openForFriend(username, friendId = null) {

        const name = typeof username === "string" && username !== ""
            ? username : null;

        this.pendingInvite = friendId
            ? { id: friendId, username: name } : null;

        if (this.categorySelect) {
            this.categorySelect.value = "DUEL";
        }

        if (this.friendNote) {
            this.friendNote.textContent = name
                ? `Challenging ${name}: set the entry and THROW ` +
                  `CHALLENGE. This is private - only ${name} can ` +
                  `join it, and they will be notified.`
                : "";
            this.friendNote.style.display = name ? "" : "none";
        }

        this._render();

    }

    async _create() {

        if (!this.challengeClient) {
            return;
        }

        const category = this.categorySelect.value;
        const invitedUserId = this.pendingInvite
            ? this.pendingInvite.id : null;
        if (invitedUserId && category !== "DUEL" &&
                category !== "PRACTICE") {
            this._setStatus(
                "A private challenge is a Duel or Practice - " +
                "pick one of those for your friend.");
            return;
        }
        // Whole USDT only: the server refuses fractional fees,
        // so a fractional input is corrected here, not sent.
        const feeUsdt = Math.max(0,
            Math.floor(Number(this.feeInput.value) || 0));
        const size = category === "BRACKET"
            ? Number(this.sizeSelect.value) : null;

        this._setStatus("Throwing your challenge…");

        const result = await this.challengeClient.create({
            category,
            entryFeeUnits: category === "PRACTICE"
                ? 0 : feeUsdt * UNITS_PER_USDT,
            size,
            invitedUserId
        });

        if (!result.ok) {
            this._setStatus(`Could not throw that challenge: ${result.reason}`);
            return;
        }

        // CHAT-HOOK: the challenge card goes to Global Chat
        // from here, once chat wires onChallengePosted.
        if (typeof this.onChallengePosted === "function") {
            this.onChallengePosted(result.challenge);
        }

        if (result.started && typeof this.onMatchReady === "function") {
            this.onMatchReady(result.challenge);
        }

        this._setStatus(result.challenge &&
                result.challenge.isPrivate
            ? "Private challenge sent — only your friend can join."
            : "Challenge thrown — it is on the board.");
        this.pendingInvite = null;
        if (this.friendNote) {
            this.friendNote.textContent = "";
            this.friendNote.style.display = "none";
        }
        await this.refresh();

    }

    async _join(challenge) {

        if (!this.challengeClient || this._joining.has(challenge.id)) {
            return;
        }

        this._joining.add(challenge.id);
        this._render();

        const result = await this.challengeClient.join(challenge.id);

        this._joining.delete(challenge.id);

        if (!result.ok) {
            this._setStatus(`Could not join: ${result.reason}`);
            this._render();
            return;
        }

        // CHAT-HOOK: a filled challenge posts its start to chat.
        if (typeof this.onChallengePosted === "function") {
            this.onChallengePosted(result.challenge);
        }

        if (result.started && typeof this.onMatchReady === "function") {
            this.onMatchReady(result.challenge);
        } else {
            this._setStatus("Joined — your entry fee is held in escrow.");
        }

        await this.refresh();

    }

    async _enter(challenge) {

        if (!this.challengeClient || this._acting.has(challenge.id) ||
                typeof this.challengeClient.enter !== "function") {
            return;
        }

        this._acting.add(challenge.id);
        this._render();

        const result = await this.challengeClient.enter(challenge.id);

        this._acting.delete(challenge.id);

        if (!result.ok) {
            this._setStatus(`Could not enter your table: ${result.reason}`);
            await this.refresh();
            return;
        }

        const matchId = result.matchId ||
            (result.challenge && result.challenge.viewerMatchId) ||
            challenge.viewerMatchId ||
            (challenge.category !== "BRACKET"
                ? challenge.currentMatchId : null);

        if (!matchId) {
            this._setStatus(
                "Your table is not ready yet - refresh in a moment.");
            await this.refresh();
            return;
        }

        this._setStatus("Entering your table…");
        if (typeof this.onEnterMatch === "function") {
            this.onEnterMatch(result.challenge || challenge, matchId,
                result.matchStatus ||
                (result.challenge &&
                    result.challenge.viewerMatchStatus) ||
                challenge.viewerMatchStatus || null);
        }

    }

    async _rematch(challenge) {

        if (!this.challengeClient || this._acting.has(challenge.id)) {
            return;
        }

        this._acting.add(challenge.id);
        this._render();

        const result = await this.challengeClient.rematch(challenge.id);

        this._acting.delete(challenge.id);

        if (!result.ok) {
            this._setStatus(`Could not start a rematch: ${result.reason}`);
            this._render();
            return;
        }

        // CHAT-HOOK: the rematch is a new challenge card.
        if (typeof this.onChallengePosted === "function") {
            this.onChallengePosted(result.challenge);
        }

        this._setStatus("Rematch thrown — same terms, new challenge.");
        await this.refresh();

    }

    async _cancel(challenge) {

        if (!this.challengeClient || this._acting.has(challenge.id)) {
            return;
        }

        this._acting.add(challenge.id);
        this._render();

        const result = await this.challengeClient.cancel(challenge.id);

        this._acting.delete(challenge.id);

        if (!result.ok) {
            this._setStatus(`Could not cancel: ${result.reason}`);
            this._render();
            return;
        }

        this._setStatus("Cancelled — entry fees refunded.");
        await this.refresh();

    }

    async _decline(challenge) {

        if (!this.challengeClient || this._acting.has(challenge.id) ||
                typeof this.challengeClient.decline !== "function") {
            return;
        }

        this._acting.add(challenge.id);
        this._render();

        const result = await this.challengeClient.decline(challenge.id);

        this._acting.delete(challenge.id);

        if (!result.ok) {
            this._setStatus(`Could not decline: ${result.reason}`);
            this._render();
            return;
        }

        this._setStatus("Declined — the challenge is cancelled.");
        await this.refresh();

    }

    _setStatus(text) {
        this._loadingStatus = false;
        this.status.textContent = text;
    }

    /** Public status line (used by main3d's onMatchReady). */
    setStatus(text) {
        this._setStatus(text);
    }

    _card(challenge, mine) {

        const el = (t, c, x) => this._el(t, c, x);

        const card = el("div", "p3d-chal__card");

        const title = el("div", "p3d-chal__title",
            `${CATEGORY_LABELS[challenge.category] || challenge.category}` +
            ` · ${challenge.tier}`);

        const meta = el("div", "p3d-chal__meta",
            `Entry ${formatUsdt(challenge.entryFeeUnits)}` +
            ` · ${challenge.slotsFilled}/${challenge.size} players` +
            (challenge.status === "OPEN"
                ? ` · ${timeLeftText(challenge.expiresAt)}`
                : ` · ${challenge.status}`) +
            (challenge.championStreak > 0
                ? ` · Champion streak ${challenge.championStreak}` : "") +
            (challenge.isPrivate ? " · PRIVATE" : "") +
            (challenge.viewerRole === "INVITEE" &&
                challenge.status === "OPEN"
                ? " · you are invited" : "") +
            (challenge.winnerId
                ? ` · Winner ${challenge.winnerId.slice(0, 8)}…` : ""));

        card.append(title, meta);

        const row = el("div", "p3d-chal__row");
        let hasButtons = false;

        // Server viewer flags decide; a flagless fixture keeps
        // the old board behaviour (JOIN on open, CANCEL in mine).
        const canJoin = typeof challenge.canJoin === "boolean"
            ? challenge.canJoin : challenge.status === "OPEN";
        const canCancel = typeof challenge.canCancel === "boolean"
            ? challenge.canCancel
            : (mine && challenge.status === "OPEN");
        const canDecline = challenge.canDecline === true;

        if (canJoin) {
            const join = el("button", "p3d-btn", "JOIN");
            join.type = "button";
            join.disabled = this._joining.has(challenge.id);
            join.addEventListener("click", () => this._join(challenge));
            row.appendChild(join);
            hasButtons = true;
        }

        if (canDecline) {
            const decline = el("button", "p3d-btn", "DECLINE");
            decline.type = "button";
            decline.disabled = this._acting.has(challenge.id);
            decline.addEventListener("click",
                () => this._decline(challenge));
            row.appendChild(decline);
            hasButtons = true;
        }

        if (canCancel) {
            const cancel = el("button", "p3d-btn", "CANCEL");
            cancel.type = "button";
            cancel.disabled = this._acting.has(challenge.id);
            cancel.addEventListener("click", () => this._cancel(challenge));
            row.appendChild(cancel);
            hasButtons = true;
        }

        // P0-1 ENTER: a filled challenge the viewer is seated
        // in. Server canEnter/viewerMatchId decides (bracket:
        // their node's match); a flagless fixture falls back
        // to currentMatchId for non-bracket tables only.
        const canEnter = typeof challenge.canEnter === "boolean"
            ? challenge.canEnter
            : (mine && challenge.category !== "BRACKET" &&
                Boolean(challenge.currentMatchId) &&
                (challenge.status === "IN_PROGRESS" ||
                    challenge.status === "PLAYING"));
        if (canEnter) {
            const enter = el("button", "p3d-btn", "ENTER TABLE");
            enter.type = "button";
            enter.disabled = this._acting.has(challenge.id);
            enter.addEventListener("click", () => this._enter(challenge));
            row.appendChild(enter);
            hasButtons = true;
        }

        if (mine && challenge.status === "COMPLETED") {
            const rematch = el("button", "p3d-btn", "REMATCH");
            rematch.type = "button";
            rematch.disabled = this._acting.has(challenge.id);
            rematch.addEventListener("click", () => this._rematch(challenge));
            row.appendChild(rematch);
            hasButtons = true;
        }

        if (hasButtons) {
            card.appendChild(row);
        }

        return card;

    }

    _render() {

        if (!this.element) {
            return;
        }

        // Bracket size only applies to Bracket Cup; the select
        // stays visible but the server ignores it otherwise.
        if (this.sizeSelect) {
            this.sizeSelect.style.display =
                this.categorySelect.value === "BRACKET" ? "" : "none";
        }

        if (this.state === "loading") {
            this._loadingStatus = true;
            this.status.textContent = "Loading challenges…";
        } else if (this.state === "error") {
            this._loadingStatus = false;
            this.status.textContent =
                `Could not load challenges: ${this.error}`;
        } else if (this._loadingStatus) {
            // Loaded (empty lists included): the placeholder
            // has done its job. An action message set since
            // cleared the flag in _setStatus and survives.
            this._loadingStatus = false;
            this.status.textContent = "";
        }

        const renderList = (grid, list, mine, emptyText) => {
            grid.replaceChildren();
            if (list.length === 0) {
                grid.appendChild(
                    this._el("div", "p3d-chal__meta", emptyText));
                return;
            }
            for (const challenge of list) {
                grid.appendChild(this._card(challenge, mine));
            }
        };

        renderList(this.openGrid, this.challenges, false,
            "No open challenges — throw the first one.");
        renderList(this.mineGrid, this.mine, true,
            "You have no challenges yet.");

    }

}
