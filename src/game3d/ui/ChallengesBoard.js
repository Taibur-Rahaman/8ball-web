import { formatUsdt, UNITS_PER_USDT } from "../../shared/money.js";
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";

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

/* Wave 26 B14: prototype challenges page. */
.px.p3d-tour { display:flex; flex-direction:column; }
.px:not(.P) .pst { display:none; }
.px .p3d-over__card { width:100%; max-width:none; height:100%; max-height:none; padding:0; border:0; border-radius:0; background:transparent; box-shadow:none; display:flex; flex-direction:column; overflow:hidden; }
.px .p3d-chal__grid { display:grid; gap:1em; margin:0; grid-template-columns:repeat(auto-fill,minmax(25em,1fr)); }
.px .p3d-chal__card { border:0; border-radius:0; padding:1.2em; }
.px .p3d-chal__title { font:800 1.6em/1 var(--fc); text-transform:uppercase; letter-spacing:.03em; }
.px .p3d-chal__meta { font:600 1.15em/1.35 var(--fb); color:var(--mu); opacity:1; margin:0; }
.px .p3d-chal__row { display:flex; gap:.8em; margin:0; flex-wrap:wrap; align-items:center; justify-content:space-between; }
.px .p3d-chal__form { display:flex; gap:.6em; margin:0; flex-wrap:wrap; align-items:center; }
.px .p3d-chal__form select, .px .p3d-chal__form input { height:4em; padding:0 1.1em; background:#070907; border:1px solid var(--ln); border-radius:2px; font:600 1.4em var(--fb); color:var(--tx); }
.px .p3d-chal__section { font:700 1.15em/1 var(--fc); letter-spacing:.08em; text-transform:uppercase; color:var(--mu); margin:0; }
.px .p3d-tour__status { font:600 1.2em/1.4 var(--fb); color:var(--mu); margin:0; min-height:0; }
.px .p3d-btn { min-height:3.2em; padding:0 1em; font:800 1.35em/1 var(--fc); letter-spacing:.05em; text-transform:uppercase; border-radius:0; clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em); }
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
            wallet = null,
            onWallet = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.challengeClient = challengeClient;
        this.onBack = onBack;
        this.onChallengePosted = onChallengePosted;
        this.onMatchReady = onMatchReady;
        this.onEnterMatch = onEnterMatch;
        this.wallet = wallet;
        this.onWallet = onWallet;
        this.tab = "open";
        this.typeFilter = "All";
        this.tierFilter = "All tiers";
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

    _walletPill() {
        const el = (t, c, x) => this._el(t, c, x);
        const pill = el(typeof this.onWallet === "function"
            ? "button" : "span", "r wm");
        pill.setAttribute?.("aria-label", "Wallet");
        pill.type = "button";
        const w = this.wallet;
        if (w && (w.usdt !== undefined || w.coins !== undefined)) {
            if (w.usdt !== undefined) {
                pill.appendChild(el("span", "am u", String(w.usdt)));
            }
            if (w.coins !== undefined) {
                pill.appendChild(el("span", "am", String(w.coins)));
            }
        } else {
            pill.appendChild(el("span", "am", "Wallet"));
        }
        if (typeof this.onWallet === "function") {
            pill.addEventListener("click", () => this.onWallet());
        }
        this.walletPill = pill;
        return pill;
    }

    _tabs() {
        const el = (t, c, x) => this._el(t, c, x);
        const tabs = el("div", "tb");
        tabs.setAttribute?.("role", "tablist");
        for (const [id, label] of [["open", "Open"],
                ["mine", "Mine"]]) {
            const b = el("button",
                "p3d-chal__tab" + (this.tab === id ? " on" : ""),
                label);
            b.type = "button";
            b.setAttribute?.("role", "tab");
            b.addEventListener("click", () => {
                this.tab = id;
                this._paintTabs();
            });
            (this._tabButtonSets ||= {})[id] ||= [];
            this._tabButtonSets[id].push(b);
            (this.tabButtons ||= {})[id] =
                this.tabButtons[id] || b;
            tabs.appendChild(b);
        }
        return tabs;
    }

    _paintTabs() {
        for (const id of ["open", "mine"]) {
            for (const b of this._tabButtonSets?.[id] || []) {
                b.className = "p3d-chal__tab" +
                    (this.tab === id ? " on" : "");
            }
            if (this.panes?.[id]) {
                this.panes[id].className = "pn" +
                    (this.tab === id ? " on" : "");
            }
        }
    }

    _build() {

        ensureStyle(this.doc);
        ensureProtoTheme();

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div",
            "px ly pg bgx p3d-over p3d-over--show p3d-tour");
        if (typeof window !== "undefined") {
            this._unwatchProtoFit = watchProtoFit(this.element);
        }
        this.card = el("div", "p3d-over__card");

        const head = el("header", "pt");
        this.backButton = el("button", "bk cut", "\u2039 Back");
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        this.tabButtons = {};
        this._tabButtonSets = {};
        head.append(this.backButton,
            el("h1", "h p3d-tour__title", "Challenges"),
            this._tabs(), el("span", "f1"), this._walletPill());
        const pst = el("div", "pst");
        pst.appendChild(this._tabs());

        this.status = el("div", "p3d-tour__status", "");
        this.status.setAttribute?.("aria-live", "polite");

        // ---- throw a challenge (real compose, kept inline) ----
        const form = el("div", "cut pad p3d-chal__form");
        this.categorySelect = el("select", "in");
        for (const [value, label] of Object.entries(CATEGORY_LABELS)) {
            const option = el("option", null, label);
            option.value = value;
            this.categorySelect.appendChild(option);
        }
        this.categorySelect.addEventListener?.("change",
            () => this._render());
        this.feeInput = el("input", "in");
        this.feeInput.type = "number";
        this.feeInput.min = "0";
        this.feeInput.max = "32768";
        this.feeInput.step = "1";
        this.feeInput.value = "2";
        this.feeInput.placeholder = "Entry USDT";
        this.feeInput.setAttribute("aria-label", "Entry fee in USDT");
        this.sizeSelect = el("select", "in");
        for (const size of [4, 8]) {
            const option = el("option", null, `${size} players`);
            option.value = String(size);
            this.sizeSelect.appendChild(option);
        }
        this.sizeSelect.setAttribute("aria-label", "Bracket size");
        this.createButton = el("button",
            "b y p3d-btn", "+ Throw a challenge");
        this.createButton.type = "button";
        this.createButton.addEventListener("click", () => {
            this._create();
        });
        form.append(
            this.categorySelect, this.feeInput, this.sizeSelect,
            this.createButton);
        this.throwForm = form;

        this.friendNote = el("div", "note k p3d-chal__meta", "");
        this.friendNote.style.display = "none";

        this.kingEl = el("div", "cut gd pad r wr");
        this.tiersEl = el("div", "gd2");
        this.tiersEl.style = this.tiersEl.style || {};
        this.tiersEl.style["--m"] = "12em";
        this.tiersEl.style["--g"] = ".5em";
        this.filtersEl = el("div", "r sb wr");

        this.openSection = el("div",
            "lb p3d-chal__section", "OPEN CHALLENGES");
        this.openGrid = el("div", "gd2 p3d-chal__grid");
        this.mineSection = el("div",
            "lb p3d-chal__section", "MY CHALLENGES");
        this.mineGrid = el("div", "lst p3d-chal__grid");

        this.panes = {
            open: el("div", "pn on"),
            mine: el("div", "pn")
        };
        this.panes.open.append(this.kingEl, this.tiersEl,
            this.filtersEl, form, this.friendNote,
            this.openSection, this.openGrid);
        this.panes.mine.append(this.mineSection, this.mineGrid);

        const body = el("div", "pbd");
        body.append(this.status, this.panes.open, this.panes.mine);
        this.card.append(head, pst, body);
        this.element.appendChild(this.card);
        this._paintTabs();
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

        const card = el("div", "cut pad c p3d-chal__card");

        const title = el("div", "h p3d-chal__title",
            `${CATEGORY_LABELS[challenge.category] || challenge.category}` +
            ` · ${challenge.tier}`);

        const meta = el("div", "t sm m p3d-chal__meta",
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
        const stakeRow = el("div", "r sb");
        const stake = el("span", "c");
        stake.append(el("span", "lb", "Stake"),
            el("span", "am u",
                formatUsdt(challenge.entryFeeUnits)));
        const players = el("span", "c");
        players.append(el("span", "lb", "Players"),
            el("span", "h",
                `${challenge.slotsFilled}/${challenge.size}`));
        stakeRow.append(stake, players);
        card.appendChild(stakeRow);

        const row = el("div", "r sb p3d-chal__row");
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
            const join = el("button", "b s l p3d-btn", "JOIN");
            join.type = "button";
            join.disabled = this._joining.has(challenge.id);
            join.addEventListener("click", () => this._join(challenge));
            row.appendChild(join);
            hasButtons = true;
        }

        if (canDecline) {
            const decline = el("button", "b s q p3d-btn", "DECLINE");
            decline.type = "button";
            decline.disabled = this._acting.has(challenge.id);
            decline.addEventListener("click",
                () => this._decline(challenge));
            row.appendChild(decline);
            hasButtons = true;
        }

        if (canCancel) {
            const cancel = el("button", "b s d p3d-btn", "CANCEL");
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
            const enter = el("button", "b s l p3d-btn", "ENTER TABLE");
            enter.type = "button";
            enter.disabled = this._acting.has(challenge.id);
            enter.addEventListener("click", () => this._enter(challenge));
            row.appendChild(enter);
            hasButtons = true;
        }

        if (mine && challenge.status === "COMPLETED") {
            const rematch = el("button", "b s l p3d-btn", "REMATCH");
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


    _renderKing() {
        if (!this.kingEl) return;
        const el = (t, c, x) => this._el(t, c, x);
        this.kingEl.replaceChildren();
        const king = this.challenges.find(
            (c) => c.category === "KING" && c.status === "OPEN");
        const words = el("div", "c f1");
        const titleRow = el("span", "r wr");
        titleRow.append(el("span", "h", "King of the Table"));
        if (king) titleRow.appendChild(el("span", "tg v", "Live"));
        words.append(titleRow, el("span", "t m",
            king
                ? `Champion streak ${king.championStreak || 0}. ` +
                  "Beat the holder to take the crown."
                : "No King of the Table is open right now. " +
                  "Throw one and hold the table."));
        this.kingEl.append(el("span", "h go", "\u265b"), words);
        if (king) {
            const stake = el("div", "c");
            stake.append(el("span", "lb", "Challenger stake"),
                el("span", "am u", formatUsdt(king.entryFeeUnits)));
            this.kingEl.appendChild(stake);
            const canJoin = typeof king.canJoin === "boolean"
                ? king.canJoin : true;
            if (canJoin) {
                const join = el("button", "b l p3d-btn",
                    "Take the table");
                join.type = "button";
                join.disabled = this._joining.has(king.id);
                join.addEventListener("click",
                    () => this._join(king));
                this.kingEl.appendChild(join);
            }
        } else {
            const throwKing = el("button", "b l p3d-btn",
                "Throw a King challenge");
            throwKing.type = "button";
            throwKing.addEventListener("click", () => {
                if (this.categorySelect) {
                    this.categorySelect.value = "KING";
                }
                this._render();
            });
            this.kingEl.appendChild(throwKing);
        }
    }

    _renderTiers() {
        if (!this.tiersEl) return;
        const el = (t, c, x) => this._el(t, c, x);
        this.tiersEl.replaceChildren();
        const byTier = new Map();
        for (const c of this.challenges) {
            if (!c.tier) continue;
            const cur = byTier.get(c.tier);
            if (cur === undefined ||
                    c.entryFeeUnits < cur) {
                byTier.set(c.tier, c.entryFeeUnits);
            }
        }
        for (const [tier, fee] of byTier) {
            const cell = el("div", "st r");
            const words = el("span", "c");
            words.append(el("span", "lb", `${tier} tier`),
                el("span", "am u", formatUsdt(fee)));
            cell.append(el("span", "h go", "\u25c6"), words);
            this.tiersEl.appendChild(cell);
        }
    }

    _renderFilters() {
        if (!this.filtersEl) return;
        const el = (t, c, x) => this._el(t, c, x);
        this.filtersEl.replaceChildren();
        const seg = (values, current, pick) => {
            const wrap = el("div", "sg");
            for (const value of values) {
                const b = el("button",
                    value === current ? "on" : "", value);
                b.type = "button";
                b.addEventListener("click", () => {
                    pick(value);
                    this._render();
                });
                wrap.appendChild(b);
            }
            return wrap;
        };
        const tiers = ["All tiers",
            ...new Set(this.challenges
                .map((c) => c.tier).filter(Boolean))];
        const left = el("div", "r wr");
        left.append(
            seg(["All", "Duel", "Bracket", "King"],
                this.typeFilter,
                (v) => { this.typeFilter = v; }),
            seg(tiers, this.tierFilter,
                (v) => { this.tierFilter = v; }));
        this.filtersEl.appendChild(left);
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

        this._renderKing();
        this._renderTiers();
        this._renderFilters();
        const filtered = this.challenges.filter((c) =>
            (this.typeFilter === "All" ||
                (CATEGORY_LABELS[c.category] || "")
                    .startsWith(this.typeFilter) ||
                c.category === this.typeFilter.toUpperCase()) &&
            (this.tierFilter === "All tiers" ||
                c.tier === this.tierFilter));
        if (this.openSection) {
            this.openSection.textContent =
                `${filtered.length} open`;
        }
        const renderList = (grid, list, mine, emptyText) => {
            grid.replaceChildren();
            if (list.length === 0) {
                const emp = this._el("div", "emp");
                emp.append(
                    this._el("div", "h",
                        mine ? "No challenges yet"
                            : "No open challenges"),
                    this._el("div", "t m p3d-chal__meta",
                        emptyText));
                grid.appendChild(emp);
                return;
            }
            for (const challenge of list) {
                grid.appendChild(this._card(challenge, mine));
            }
        };

        renderList(this.openGrid, filtered, false,
            this.challenges.length
                ? "No open challenges match those filters."
                : "No open challenges \u2014 throw the first one.");
        renderList(this.mineGrid, this.mine, true,
            "You have no challenges yet.");

    }

}
