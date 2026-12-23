// ============================================================
// MUTED AND BLOCKED (Wave 27 Group C, merged prototype T4)
// ============================================================
//
// Two tabs, as the prototype draws them, with only the data
// that really exists behind them:
//
//   Blocked - REAL. ChatClient.listBlocks() is the server's
//   list (username + when), and Unblock calls
//   ChatClient.unblockUser(). Blocking hides that player's
//   chat messages from you (global and club chat). It does
//   NOT stop matchmaking or challenges - no such rule exists
//   in MatchmakingService/ChallengeService, so this page does
//   not claim it (the prototype's wording is not copied).
//
//   Muted - DEVICE-LOCAL list (Step353 batch4). There is
//   still no per-player mute list on the server; the
//   PlayerCard Mute hides that player's chat on this
//   device only (mutedPlayers store), and this tab lists
//   exactly those names with UNMUTE. Empty stays honest.
//
// A failed block-list load shows an error and a retry, never
// an empty list: "nobody blocked" must mean the server said so.

import {
    tabUid, paintTab, wireTabKeys, wireTabPanel, labelTabPanel
} from "./tablist.js";
import { mutedPlayers } from "./mutedPlayers.js";

export const STYLE_ID = "p3d-muted-blocked";

const CSS = `
.p3d-mb { position:fixed; inset:0; z-index:9000; display:none; place-items:center;
  padding:max(12px, env(safe-area-inset-top,0px)) 12px max(12px, env(safe-area-inset-bottom,0px));
  background:rgba(3,4,3,.82); backdrop-filter:blur(4px); }
.p3d-mb--open { display:grid; }
.p3d-mb__card { width:min(560px,100%); max-height:100%; box-sizing:border-box; display:flex; flex-direction:column;
  color:var(--arena-text,#EDEFE8); background:linear-gradient(180deg,#0F130E,#050605 75%);
  border:1px solid #2a3a26; box-shadow:0 18px 40px rgba(0,0,0,.6); overflow:hidden;
  clip-path:polygon(14px 0,100% 0,100% calc(100% - 14px),calc(100% - 14px) 100%,0 100%,0 14px); }
.p3d-mb__head { display:flex; align-items:center; gap:12px; padding:16px 18px 12px;
  border-bottom:1px solid rgba(255,255,255,.08); }
.p3d-mb__title { margin:0; flex:1; font:900 26px/1 var(--arena-font-display,system-ui,sans-serif);
  letter-spacing:.02em; text-transform:uppercase; }
.p3d-mb__close { flex:0 0 auto; width:44px; height:44px; border:1px solid rgba(237,239,232,.18);
  background:transparent; color:inherit; font:700 20px/1 system-ui,sans-serif; cursor:pointer;
  clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px); }
.p3d-mb__tabs { display:flex; gap:8px; padding:12px 18px 0; }
.p3d-mb__tab { min-height:44px; padding:0 18px; border:1px solid rgba(198,255,90,.25);
  background:#0B0E0A; color:rgba(237,239,232,.72); cursor:pointer;
  font:800 14px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.06em; text-transform:uppercase;
  clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px); }
.p3d-mb__tab[aria-selected="true"] { background:rgba(198,255,90,.14);
  border-color:var(--arena-lime,#C6FF5A); color:var(--arena-lime,#C6FF5A); }
.p3d-mb__body { overflow-y:auto; -webkit-overflow-scrolling:touch; padding:14px 18px 18px;
  display:flex; flex-direction:column; gap:12px; }
.p3d-mb__note { padding:10px 12px; border-left:2px solid var(--arena-lime,#C6FF5A);
  background:rgba(198,255,90,.07); font-size:13px; line-height:1.45; color:#dcefb9; }
.p3d-mb__note--gold { border-color:var(--arena-gold,#F7D250);
  background:rgba(247,210,80,.07); color:#e9dfb8; }
.p3d-mb__count { font:700 11px/1 var(--arena-font-body,system-ui,sans-serif);
  letter-spacing:.18em; text-transform:uppercase; color:rgba(237,239,232,.55); }
.p3d-mb__row { display:flex; align-items:center; gap:12px; padding:12px;
  border:1px solid rgba(255,255,255,.09); background:linear-gradient(180deg,#11160F,#0B0E0A);
  clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px); }
.p3d-mb__avatar { flex:0 0 auto; width:44px; height:44px; display:grid; place-items:center;
  border:1px solid rgba(198,255,90,.35); color:var(--arena-lime,#C6FF5A);
  font:900 18px/1 var(--arena-font-display,system-ui,sans-serif); text-transform:uppercase;
  clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px); }
.p3d-mb__words { flex:1; min-width:0; display:flex; flex-direction:column; gap:3px; }
.p3d-mb__name { font-weight:700; overflow-wrap:anywhere; }
.p3d-mb__sub { font-size:12.5px; color:rgba(237,239,232,.62); line-height:1.4; }
.p3d-mb__action { flex:0 0 auto; min-height:44px; padding:0 14px; cursor:pointer;
  border:1px solid rgba(237,239,232,.22); background:transparent; color:inherit;
  font:800 13px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.05em; text-transform:uppercase;
  clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px); }
.p3d-mb__action[disabled] { opacity:.5; cursor:default; }
.p3d-mb__empty { display:flex; flex-direction:column; align-items:center; gap:8px;
  text-align:center; padding:28px 16px; border:1px dashed rgba(255,255,255,.14); }
.p3d-mb__empty-h { font:900 20px/1.1 var(--arena-font-display,system-ui,sans-serif);
  letter-spacing:.02em; text-transform:uppercase; }
.p3d-mb__empty-p { margin:0; max-width:36ch; font-size:13px; line-height:1.5;
  color:rgba(237,239,232,.66); }
.p3d-mb__message { margin:0; font-size:13px; line-height:1.45; }
.p3d-mb__message--ok { color:var(--arena-lime,#C6FF5A); }
.p3d-mb__message--bad { color:#FF8A85; }

/* Step328 BatchE: rounded green, wider card, full-width
   segmented tabs (BLOCKED reachable above the fold at
   every viewport), rows two-column at wide. Honest
   muted empty state unchanged. */
.p3d-mb__card { width:min(760px,100%); border-radius:20px;
  clip-path:none; background:linear-gradient(180deg,#161f16,#0d120d);
  border:1px solid #283528; }
.p3d-mb__head, .p3d-mb__tabs { flex:none; }
.p3d-mb__close { clip-path:none; border-radius:12px; }
.p3d-mb__tabs { gap:8px; }
.p3d-mb__tab { flex:1 1 0; clip-path:none; border-radius:12px;
  min-height:44px; }
.p3d-mb__tab[aria-selected="true"] { background:#c6ff5a;
  border-color:#c6ff5a; color:#0a1205; }
.p3d-mb__row { clip-path:none; border-radius:14px;
  background:linear-gradient(180deg,#161f16,#0d120d); }
.p3d-mb__avatar { clip-path:none; border-radius:50%; }
.p3d-mb__action { clip-path:none; border-radius:12px; }
.p3d-mb__empty { border-radius:16px; padding:22px 16px; }
.p3d-mb__note { border-radius:12px; }
/* Step353 batch4 (FinalMutedPlayersP/L): 34px disc,
   row pitch ~65, UNMUTE/UNBLOCK 44px. */
.p3d-mb__row{padding:10px 12px;min-height:60px}
.p3d-mb__avatar{width:34px;height:34px;font-size:15px}
.p3d-mb__name{font-size:15px}
.p3d-mb__sub{font-size:12.5px}
@media (min-width:700px) {
  .p3d-mb__body { display:grid; align-items:start;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    column-gap:14px; }
  .p3d-mb__body > .p3d-mb__note,
  .p3d-mb__body > .p3d-mb__count,
  .p3d-mb__body > .p3d-mb__empty,
  .p3d-mb__body > .p3d-mb__message { grid-column:1 / -1; }
}

`;

function ensureStyle(doc) {
    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(style);
}

/** "3 d ago" / "Yesterday" / a date, from the server's stamp. */
export function blockedWhen(iso, nowMs = Date.now()) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return "";
    const days = Math.floor((nowMs - t) / 86_400_000);
    if (days <= 0) return "today";
    if (days === 1) return "yesterday";
    if (days < 7) return `${days} d ago`;
    if (days < 30) return `${Math.floor(days / 7)} w ago`;
    return new Date(t).toLocaleDateString([], {
        day: "numeric", month: "short", year: "numeric"
    });
}

export default class MutedBlockedView {

    /**
     * @param {object} [options]
     * @param {Document} [options.doc]
     * @param {HTMLElement} [options.host]
     * @param {object} [options.client] - ChatClient-shaped:
     *   listBlocks(), unblockUser(username)
     * @param {Function} [options.now]
     */
    constructor({ doc = typeof document !== "undefined" ? document : null,
        host = null, client = null, now = null,
        muteStore = null } = {}) {
        this.doc = doc;
        this.host = host;
        this.client = client;
        this.muteStore = muteStore || mutedPlayers;
        this.now = typeof now === "function" ? now : () => Date.now();
        this.element = null;
        this.isOpen = false;
        this.tab = "muted";
        // null = not loaded yet; [] = the server said nobody.
        this.blocks = null;
        this.blocksError = false;
        this.busy = false;
        this.message = null;
        this._returnFocus = null;
        this._onKey = (event) => {
            if (event && event.key === "Escape") this.close();
        };
    }

    _el(tag, className, text) {
        const n = this.doc.createElement(tag);
        if (className) n.className = className;
        if (text !== undefined) n.textContent = text;
        return n;
    }

    _build() {
        const doc = this.doc;
        ensureStyle(doc);

        const root = this._el("div", "p3d-mb");
        root.setAttribute("role", "dialog");
        root.setAttribute("aria-modal", "true");
        root.setAttribute("aria-label", "Muted and blocked");

        const card = this._el("div", "p3d-mb__card");
        const head = this._el("div", "p3d-mb__head");
        head.appendChild(this._el("h2", "p3d-mb__title", "Muted and blocked"));
        const close = this._el("button", "p3d-mb__close", "×");
        close.type = "button";
        close.setAttribute("aria-label", "Close");
        close.addEventListener("click", () => this.close());
        this.closeButton = close;
        head.appendChild(close);
        card.appendChild(head);

        const tabs = this._el("div", "p3d-mb__tabs");
        tabs.setAttribute("role", "tablist");
        // Step 241 (A9): roving tabindex + arrow keys; one
        // shared panel (the body, re-rendered per tab).
        const uid = tabUid("p3d-mb");
        this.tabButtons = {};
        const ids = ["muted", "blocked"];
        const buttons = [];
        for (const [id, label] of [["muted", "Muted"], ["blocked", "Blocked"]]) {
            const b = this._el("button", "p3d-mb__tab", label);
            b.type = "button";
            b.id = `${uid}-tab-${id}`;
            b.setAttribute("role", "tab");
            b.setAttribute("aria-controls", `${uid}-panel`);
            paintTab(b, id === this.tab);
            b.setAttribute("data-tab", id);
            b.addEventListener("click", () => this.setTab(id));
            this.tabButtons[id] = b;
            buttons.push(b);
            tabs.appendChild(b);
        }
        wireTabKeys(buttons, (i) => this.setTab(ids[i]));
        card.appendChild(tabs);

        this.body = this._el("div", "p3d-mb__body");
        wireTabPanel(this.body, this.tabButtons[this.tab],
            `${uid}-panel`);
        card.appendChild(this.body);
        root.appendChild(card);
        root.addEventListener("click", (event) => {
            if (event && event.target === root) this.close();
        });

        this.element = root;
        (this.host || doc.body).appendChild(root);
    }

    open(tab = null) {
        if (!this.doc) return false;
        if (!this.element) this._build();
        if (tab === "muted" || tab === "blocked") this.tab = tab;
        this._returnFocus = this.doc.activeElement || null;
        this.element.className = "p3d-mb p3d-mb--open";
        this.isOpen = true;
        if (typeof this.doc.addEventListener === "function") {
            this.doc.addEventListener("keydown", this._onKey);
        }
        this.render();
        this.loadBlocks();
        if (this.closeButton && typeof this.closeButton.focus === "function") {
            this.closeButton.focus();
        }
        return true;
    }

    close() {
        if (!this.element || !this.isOpen) return false;
        this.element.className = "p3d-mb";
        this.isOpen = false;
        if (typeof this.doc.removeEventListener === "function") {
            this.doc.removeEventListener("keydown", this._onKey);
        }
        if (this._returnFocus && typeof this._returnFocus.focus === "function") {
            this._returnFocus.focus();
        }
        this._returnFocus = null;
        return true;
    }

    setTab(tab) {
        if (tab !== "muted" && tab !== "blocked") return;
        this.tab = tab;
        this.message = null;
        this.render();
        if (tab === "blocked" && this.blocks === null) this.loadBlocks();
    }

    async loadBlocks() {
        if (!this.client || typeof this.client.listBlocks !== "function") {
            this.blocks = null;
            this.blocksError = true;
            if (this.isOpen) this.render();
            return null;
        }
        const result = await this.client.listBlocks().catch(() => null);
        if (!result || result.ok !== true || !Array.isArray(result.blocks)) {
            // Never dress a failure up as "nobody blocked".
            this.blocks = null;
            this.blocksError = true;
        } else {
            this.blocks = result.blocks.filter(
                (b) => b && typeof b.username === "string" && b.username);
            this.blocksError = false;
        }
        if (this.isOpen) this.render();
        return this.blocks;
    }

    async unblock(username) {
        if (this.busy || !this.client ||
            typeof this.client.unblockUser !== "function") return null;
        this.busy = true;
        this.render();
        const result = await this.client.unblockUser(username)
            .catch(() => null);
        this.busy = false;
        if (!result || result.ok !== true) {
            this.message = { tone: "bad",
                text: `Couldn't unblock ${username}. Nothing has changed - try again.` };
            this.render();
            return result;
        }
        this.message = { tone: "ok", text: `Unblocked ${username}.` };
        await this.loadBlocks();
        return result;
    }

    render() {
        if (!this.body) return;
        for (const [id, b] of Object.entries(this.tabButtons || {})) {
            paintTab(b, id === this.tab);
        }
        labelTabPanel(this.body, this.tabButtons?.[this.tab]);
        const body = this.body;
        body.replaceChildren();
        if (this.tab === "muted") this._renderMuted(body);
        else this._renderBlocked(body);
        if (this.message) {
            body.appendChild(this._el("p",
                `p3d-mb__message p3d-mb__message--${this.message.tone}`,
                this.message.text));
        }
    }

    _renderMuted(body) {
        body.appendChild(this._el("div", "p3d-mb__note",
            "Muted players can still play you. You just don't " +
            "see their chat messages on this device. They " +
            "are not told. Muting is kept on this device " +
            "only - blocking hides chat everywhere."));
        const mutes = this.muteStore.list();
        body.appendChild(this._el("div", "p3d-mb__count",
            `${mutes.length} muted on this device`));
        if (!mutes.length) {
            const empty = this._el("div", "p3d-mb__empty");
            empty.appendChild(this._el("div",
                "p3d-mb__empty-h", "Nobody muted"));
            empty.appendChild(this._el("p",
                "p3d-mb__empty-p",
                "Tap a name in chat and choose Mute to hide " +
                "their messages here. In a match, the " +
                "quick-chat mute hides your opponent's " +
                "phrases on this device only."));
            body.appendChild(empty);
            return;
        }
        for (const entry of mutes) {
            const row = this._el("div", "p3d-mb__row");
            row.setAttribute("data-muted", entry.username);
            row.appendChild(this._el("span",
                "p3d-mb__avatar",
                entry.username.trim().slice(0, 1) || "?"));
            const words = this._el("span", "p3d-mb__words");
            words.appendChild(this._el("span",
                "p3d-mb__name", entry.username));
            const when = blockedWhen(
                entry.mutedAt, this.now());
            words.appendChild(this._el("span",
                "p3d-mb__sub",
                "Muted on this device" +
                (when ? ` \u00b7 ${when}` : "")));
            row.appendChild(words);
            const unmute = this._el("button",
                "p3d-mb__action", "Unmute");
            unmute.type = "button";
            unmute.addEventListener("click", () => {
                if (this.muteStore.unmute(entry.username)) {
                    this.message = { tone: "ok",
                        text: `Unmuted ${entry.username}.` };
                } else {
                    this.message = { tone: "bad",
                        text: "Could not unmute on this device." };
                }
                this.render();
            });
            row.appendChild(unmute);
            body.appendChild(row);
        }
    }

    _renderBlocked(body) {
        body.appendChild(this._el("div", "p3d-mb__note p3d-mb__note--gold",
            "Blocked players' chat messages are hidden from you, in global " +
            "and club chat. Blocking does not stop matchmaking or challenges."));

        if (this.blocksError) {
            const empty = this._el("div", "p3d-mb__empty");
            empty.appendChild(this._el("div", "p3d-mb__empty-h",
                "Couldn't load your block list"));
            empty.appendChild(this._el("p", "p3d-mb__empty-p",
                "This is not an empty list - the server didn't answer. " +
                "Your blocks are unchanged."));
            const retry = this._el("button", "p3d-mb__action", "Try again");
            retry.type = "button";
            retry.addEventListener("click", () => {
                this.blocksError = false;
                this.render();
                this.loadBlocks();
            });
            empty.appendChild(retry);
            body.appendChild(empty);
            return;
        }

        if (this.blocks === null) {
            body.appendChild(this._el("p", "p3d-mb__message",
                "Loading your block list…"));
            return;
        }

        body.appendChild(this._el("div", "p3d-mb__count",
            `${this.blocks.length} blocked`));

        if (!this.blocks.length) {
            const empty = this._el("div", "p3d-mb__empty");
            empty.appendChild(this._el("div", "p3d-mb__empty-h", "Nobody blocked"));
            empty.appendChild(this._el("p", "p3d-mb__empty-p",
                "Block a player from their chat message. Reports go to a " +
                "person who checks the chat log."));
            body.appendChild(empty);
            return;
        }

        for (const entry of this.blocks) {
            const row = this._el("div", "p3d-mb__row");
            row.setAttribute("data-blocked", entry.username);
            row.appendChild(this._el("span", "p3d-mb__avatar",
                entry.username.trim().slice(0, 1) || "?"));
            const words = this._el("span", "p3d-mb__words");
            words.appendChild(this._el("span", "p3d-mb__name", entry.username));
            const when = blockedWhen(entry.blockedAt, this.now());
            words.appendChild(this._el("span", "p3d-mb__sub",
                `Chat hidden${when ? `, since ${when}` : ""}`));
            row.appendChild(words);
            const unblock = this._el("button", "p3d-mb__action", "Unblock");
            unblock.type = "button";
            unblock.disabled = this.busy;
            unblock.addEventListener("click", () => this.unblock(entry.username));
            row.appendChild(unblock);
            body.appendChild(row);
        }
    }
}
