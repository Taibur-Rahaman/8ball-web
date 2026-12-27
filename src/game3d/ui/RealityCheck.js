// ============================================================
// REALITY CHECK - every 30 minutes, how long and how it went
// ============================================================
//
// After every REALITY_CHECK_MS of a signed-in session, the next
// time the lobby is on screen this shows a short check-in: how long
// the player has been here, and - from the SERVER's ledger, via
// ResponsibleClient.getSession - what went into entries, what was
// paid out and the net result over that time. It never interrupts
// a match: it waits for the lobby.
//
// ---- THE NUMBERS ARE THE SERVER'S ----
// The client measures only time. Every money figure on the card is
// what /api/responsible/session returned; if that call fails the
// card says so and shows no figures at all, rather than old ones or
// a guess. Nothing here adds up wins or losses.
//
// ---- THE SESSION IS PER PLAYER ----
// The clock starts when a player is first seen signed in, and
// starts again for a different player or after a sign-out. It is
// kept for the tab in sessionStorage (wrapped - storage can be
// missing or throw) so a reload does not reset the check-in.

import { formatUsdt } from "../../shared/money.js";
import { uiTicker } from "./uiTicker.js";

export const REALITY_CHECK_MS = 30 * 60_000;
export const STYLE_ID = "p3d-reality";
const STORAGE_KEY = "p3d.session.started";

const CSS = `
.p3d-reality { position:fixed; inset:0; z-index:9000; display:grid; place-items:center; padding:16px;
  background:rgba(3,4,3,.78); backdrop-filter:blur(4px); }
.p3d-reality__card { width:min(380px,100%); box-sizing:border-box; display:flex; flex-direction:column; gap:14px;
  padding:20px 18px; border-radius:20px; border:1px solid #2a3a26; color:var(--arena-text,#EDEFE8);
  background:linear-gradient(180deg,#141b12 0%,#0a0d09 100%); box-shadow:0 18px 40px rgba(0,0,0,.6); }
.p3d-reality__kicker { font:700 12px/1 var(--arena-font-body,system-ui,sans-serif); letter-spacing:.2em;
  color:var(--arena-lime,#C6FF5A); }
/* Step434E: card mounts on <body>, outside #app, so the
   Step428 typography sheet never reaches it - carry the
   system here: italic display title 28P/24L. */
.p3d-reality__title { margin:0; font:italic 800 28px/1.05 var(--arena-font-display,"Barlow Condensed",system-ui,sans-serif); letter-spacing:.01em; }
@media (orientation:landscape) and (max-height:500px){ .p3d-reality__title{font-size:24px} }
.p3d-reality__rows { margin:0; display:flex; flex-direction:column; gap:8px; }
.p3d-reality__row { display:flex; justify-content:space-between; gap:12px; padding:8px 0;
  border-bottom:1px solid rgba(255,255,255,.08); font-size:14px; }
.p3d-reality__row dt { color:rgba(237,239,232,.66); }
.p3d-reality__row dd { margin:0; font-weight:700; }
.p3d-reality__net dd { color:var(--arena-gold,#F7D250); font-size:16px; }
.p3d-reality__note { margin:0; font-size:12px; line-height:1.45; color:rgba(237,239,232,.55); }
.p3d-reality__actions { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
.p3d-reality__keep { min-height:48px; border-radius:12px; border:1px solid rgba(198,255,90,.55);
  background:linear-gradient(180deg,var(--arena-lime,#C6FF5A) 0%,var(--arena-lime-2,#9BE22D) 100%); color:#0B0F05;
  font:italic 800 15px/1 var(--arena-font-display,"Barlow Condensed",system-ui,sans-serif); letter-spacing:.01em; cursor:pointer; }
.p3d-reality__leave { min-height:48px; border-radius:12px; border:1px solid rgba(237,239,232,.18); background:transparent;
  color:inherit; font:800 15px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.06em; cursor:pointer; }
.p3d-reality__limits { align-self:center; background:none; border:0; color:rgba(237,239,232,.66);
  font-size:13px; text-decoration:underline; cursor:pointer;
  min-height:44px; padding:0 12px; }
`;

function ensureStyle(doc) {
    if (!doc || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(style);
}

/** "32 min", "1 h 05 min". */
export function durationText(ms) {
    const minutes = Math.max(1, Math.floor(ms / 60_000));
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h} h ${String(m).padStart(2, "0")} min`;
}

export default class RealityCheck {

    /**
     * @param {object} options
     * @param {Document} [options.doc]
     * @param {object} options.client - getSession(minutes)
     * @param {object} options.auth - { userId }
     * @param {Function} options.isLobbyOnScreen
     * @param {Function} [options.onLogout]
     * @param {Function} [options.onLimits]
     * @param {number} [options.intervalMs]
     * @param {Function} [options.now]
     * @param {object} [options.storage] - sessionStorage-like, or null
     */
    constructor(options = {}) {
        this.doc = options.doc || (typeof document !== "undefined" ? document : null);
        this.client = options.client || null;
        this.auth = options.auth || null;
        this.isLobbyOnScreen = options.isLobbyOnScreen || (() => false);
        this.onLogout = options.onLogout || null;
        this.onLimits = options.onLimits || null;
        this.intervalMs = options.intervalMs || REALITY_CHECK_MS;
        this.now = options.now || (() => Date.now());
        this.storage = options.storage !== undefined
            ? options.storage
            : (() => { try { return globalThis.sessionStorage || null; } catch { return null; } })();
        this.user = null;
        this.startedAt = null;
        this.nextAt = null;
        this.element = null;
        this._stop = null;
    }

    _userId() {
        const id = this.auth ? this.auth.userId : null;
        return typeof id === "string" && id.trim() ? id : null;
    }

    _readStart(user) {
        try {
            const raw = this.storage && this.storage.getItem(STORAGE_KEY);
            const saved = raw ? JSON.parse(raw) : null;
            // Step441E: sessionStorage survives a restored tab
            // days later - a 3-day-old start showed "playing
            // for 72 h" at once. A start older than 12 h is a
            // restored tab, not this session: start fresh.
            if (saved && saved.user === user && Number.isFinite(saved.at) &&
                saved.at <= this.now() &&
                this.now() - saved.at <= 12 * 60 * 60_000) {
                return saved.at;
            }
        } catch { /* storage is a convenience */ }
        return null;
    }

    _writeStart(user, at) {
        try {
            if (this.storage) {
                this.storage.setItem(STORAGE_KEY, JSON.stringify({ user, at }));
            }
        } catch { /* storage is a convenience */ }
    }

    /** One look at the clock; the ticker calls it every second. */
    tick() {
        const user = this._userId();

        if (!user) {
            // Signed out: the next sign-in is a new session.
            if (this.user !== null) {
                try {
                    if (this.storage) this.storage.removeItem(STORAGE_KEY);
                } catch { /* storage is a convenience */ }
            }
            this.user = null;
            this.startedAt = null;
            this.nextAt = null;
            this.close();
            return false;
        }

        if (user !== this.user) {
            // Step442E: account switched while the card
            // was open - it kept showing the previous
            // player's time/figures (and LOG OUT) to the
            // new account. Close it; the new session's
            // own check comes at its interval.
            if (this.element) this.close();
            this.user = user;
            this.startedAt = this._readStart(user) ?? this.now();
            this._writeStart(user, this.startedAt);
            const elapsed = this.now() - this.startedAt;
            this.nextAt = this.startedAt +
                (Math.floor(elapsed / this.intervalMs) + 1) * this.intervalMs;
        }

        if (this.element || this.now() < this.nextAt || !this.isLobbyOnScreen() ||
            (this.doc && this.doc.hidden === true)) {
            return false;
        }

        this.show();
        return true;
    }

    start({ checkMs = 1_000 } = {}) {
        if (this._stop) return false;
        this.tick();
        this._stop = uiTicker.every(checkMs, () => this.tick());
        return true;
    }

    stop() {
        if (this._stop) {
            this._stop();
            this._stop = null;
        }
        this.close();
    }

    _el(tag, className, text) {
        const n = this.doc.createElement(tag);
        if (className) n.className = className;
        if (text !== undefined) n.textContent = text;
        return n;
    }

    /** Builds the card, then asks the server for the session's figures. */
    async show() {
        if (!this.doc || this.element) return null;
        // Step443E: show() before any tick (startedAt null)
        // announced "playing for 499546 h". The ticker owns
        // session start; without one there is no card.
        if (!Number.isFinite(this.startedAt)) return null;
        ensureStyle(this.doc);

        const elapsed = this.now() - this.startedAt;
        const overlay = this._el("div", "p3d-reality");
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-modal", "true");
        overlay.setAttribute("aria-label", "Time check");

        const card = this._el("div", "p3d-reality__card");
        card.appendChild(this._el("div", "p3d-reality__kicker", "TIME CHECK"));
        card.appendChild(this._el("h2", "p3d-reality__title",
            `You've been playing for ${durationText(elapsed)}`));

        const rows = this._el("dl", "p3d-reality__rows");
        rows.appendChild(this._el("p", "p3d-reality__note", "Loading your results…"));
        card.appendChild(rows);
        this.rowsEl = rows;

        card.appendChild(this._el("p", "p3d-reality__note",
            "Since you signed in on this device. A game still running " +
            "counts its entry."));

        const actions = this._el("div", "p3d-reality__actions");
        const keep = this._el("button", "p3d-reality__keep", "KEEP PLAYING");
        keep.type = "button";
        keep.addEventListener("click", () => this.dismiss());
        const leave = this._el("button", "p3d-reality__leave", "LOG OUT");
        leave.type = "button";
        leave.addEventListener("click", () => {
            this.dismiss();
            if (typeof this.onLogout === "function") this.onLogout();
        });
        actions.append(keep, leave);
        card.appendChild(actions);

        if (typeof this.onLimits === "function") {
            const limits = this._el("button", "p3d-reality__limits", "Set a deposit limit");
            limits.type = "button";
            limits.addEventListener("click", () => {
                this.dismiss();
                this.onLimits();
            });
            card.appendChild(limits);
        }

        // Step434E: aria-modal dialog - Escape is KEEP
        // PLAYING (dismiss, full interval), never LOG OUT.
        // Step435E cycle9: aria-modal must also hold Tab -
        // focus escaped to the page behind (probe3 trap:
        // KEEP -> LOG OUT -> limits -> BODY). Trap Tab
        // inside the card and return focus on close.
        this._returnFocus = this.doc.activeElement || null;
        overlay.addEventListener("keydown", (event) => {
            if (!event) return;
            if (event.key === "Escape") {
                event.preventDefault?.();
                this.dismiss();
                return;
            }
            if (event.key !== "Tab") return;
            const items = [keep, leave,
                ...card.querySelectorAll?.(
                    ".p3d-reality__limits") || []]
                .filter((n) => n && !n.disabled);
            if (!items.length) return;
            const first = items[0];
            const last = items[items.length - 1];
            const active = this.doc.activeElement;
            if (event.shiftKey && active === first) {
                event.preventDefault?.(); last.focus?.();
            } else if (!event.shiftKey && active === last) {
                event.preventDefault?.(); first.focus?.();
            } else if (!items.includes(active)) {
                event.preventDefault?.(); first.focus?.();
            }
        });
        overlay.appendChild(card);
        (this.doc.body || this.doc.documentElement).appendChild(overlay);
        this.element = overlay;
        this.keepButton = keep;
        if (typeof keep.focus === "function") keep.focus();
        this.leaveButton = leave;

        const minutes = Math.max(1, Math.ceil(elapsed / 60_000));
        let result = null;
        try {
            result = this.client && typeof this.client.getSession === "function"
                ? await this.client.getSession(minutes)
                : null;
        } catch {
            result = null;
        }

        if (this.element !== overlay) return result;
        this._paint(result);
        return result;
    }

    _paint(result) {
        const rows = this.rowsEl;
        rows.replaceChildren();
        if (!result || result.ok !== true) {
            rows.appendChild(this._el("p", "p3d-reality__note",
                "Your results couldn't be loaded just now."));
            return;
        }
        const add = (label, value, cls = "p3d-reality__row") => {
            const row = this._el("div", cls);
            row.append(this._el("dt", "", label), this._el("dd", "", value));
            rows.appendChild(row);
        };
        add("Entries paid",
            formatUsdt(result.stakedUnits, { fixed2: true }));
        add("Paid out to you",
            formatUsdt(result.paidOutUnits, { fixed2: true }));
        add("Net result",
            formatUsdt(result.netUnits, { sign: true, fixed2: true }),
            "p3d-reality__row p3d-reality__net");
    }

    /** Closes the card; the next one comes a full interval later. */
    dismiss() {
        this.nextAt = this.now() + this.intervalMs;
        this.close();
    }

    close() {
        if (this.element && this.element.parentNode) {
            this.element.parentNode.removeChild(this.element);
        }
        this.element = null;
        const back = this._returnFocus;
        this._returnFocus = null;
        if (back && typeof back.focus === "function" &&
            back !== this.doc?.body) {
            try { back.focus(); } catch { /* gone */ }
        }
    }
}
