// ============================================================
// LIVE MATCH CARD - "your match is still on, 1:47 to rejoin"
// ============================================================
//
// Co-founder decision 2026-12-13 #4: a player who leaves a live
// match - cut off, phone restart, net drop, crash - gets 120
// seconds to come back, and the lobby shows the existing match
// with a live countdown and a REJOIN button.
//
// ---- THE SERVER OWNS THE CLOCK; THIS ONLY DRAWS IT ----
// The deadline arrives from the server (match:liveMatch, emitted
// direct to the returning player's socket by
// rehydratePlayingMatch in server/server.js, read off the grace
// timer itself via PlayerDisconnectGrace.deadlineFor). This card
// never invents a window, never extends one, and reaching zero
// here decides nothing: the server's timer and the existing
// forfeit rules do that. Zero only hides the card.
//
// Payload (server -> returning player only):
//   { matchId, opponentUsername, reconnectDeadline (ISO|null),
//     reconnectWindowMs, serverNow (epoch ms) }
// reconnectDeadline is null when no grace timer is armed against
// this player (a second tab that never dropped): the match is
// live, no clock is running, the card shows no countdown and
// does not expire on its own.
//
// serverNow lets the card correct for a phone clock that is off:
// the offset is measured once when the payload lands and applied
// to every later reading, so the countdown tracks the server's
// deadline rather than the device's idea of the time.
//
// ---- WIRING (parent integrates; LobbyView/main3d untouched) ----
//   const card = new LiveMatchCard({
//       doc, host: lobbyElement,
//       onRejoin: (matchId) => { ...existing rejoin path... },
//       onExpire: (matchId) => { ...optional... }
//   });
//   socket.on("match:liveMatch", (payload) => card.show(payload));
// REJOIN should run the existing chain (the held
// paidGame:started -> startNetworkMatch -> pool:syncState, which
// cancels the grace timer server-side). Hide the card once the
// table is up: card.hide().
//
// Words and a button only. Nothing here can queue a match, read
// a balance or reach the wallet. Text is written with
// textContent, never as markup - the opponent name is another
// player's string.

import { uiTicker } from "./uiTicker.js";
import { ensureProtoTheme } from "./protoTheme.js";
// Headless DOM stubs may lack dataset; the theme is decoration.
const ensureProto = (doc) => {
    try {
        const d = doc || (typeof document !== "undefined"
            ? document : null);
        if (d && d.createElement("style").dataset) {
            ensureProtoTheme();
        }
    } catch { /* theme only */ }
};

export const STYLE_ID = "p3d-live-match";

/**
 * The player-facing rejoin window, client mirror. The server's
 * PLAYING_DISCONNECT_GRACE_MS (server/net/PlayerDisconnectGrace.js)
 * and the challenge NO_SHOW_MS (src/challenges/ChallengeRules.js)
 * are the authority; LiveMatchCardTest pins all three to the
 * same 120 seconds so the card can never promise a window the
 * server does not give.
 */
export const RECONNECT_WINDOW_MS = 120_000;

/** How often the countdown repaints. Display only. */
export const LIVE_MATCH_TICK_MS = 250;

const CSS = `
.p3d-live-match { box-sizing:border-box; display:none; align-items:center; gap:14px;
  width:100%; padding:14px 16px; border-radius:16px;
  border:1px solid rgba(198,255,90,.45); color:var(--arena-text,#EDEFE8);
  background:linear-gradient(180deg,#18230f 0%,#0d1209 100%);
  box-shadow:0 10px 28px rgba(0,0,0,.45); }
.p3d-live-match--show { display:flex; }
.p3d-live-match__body { flex:1 1 auto; min-width:0; }
.p3d-live-match__kicker { font:700 11px/1 var(--arena-font-body,system-ui,sans-serif);
  letter-spacing:.2em; color:var(--arena-lime,#C6FF5A); }
.p3d-live-match__title { margin:5px 0 0; font:800 19px/1.15 var(--arena-font-display,system-ui,sans-serif);
  letter-spacing:.02em; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.p3d-live-match__sub { margin:4px 0 0; font:400 13px/1.4 var(--arena-font-body,system-ui,sans-serif);
  color:rgba(237,239,232,.74); }
.p3d-live-match__clock { flex:0 0 auto; font:800 30px/1 var(--arena-font-display,system-ui,sans-serif);
  letter-spacing:.03em; color:var(--arena-lime,#C6FF5A); font-variant-numeric:tabular-nums; }
.p3d-live-match__clock--urgent { color:var(--arena-gold,#F7D250); }
.p3d-live-match__rejoin { flex:0 0 auto; min-height:48px; padding:0 22px; border:0;
  border-radius:12px; background:var(--arena-lime,#C6FF5A); color:#10160a;
  font:800 16px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.06em;
  cursor:pointer; }
.p3d-live-match__rejoin:disabled { opacity:.55; cursor:default; }
/* Wave 26 match-reconnect: prototype cut card + clock ring. */
.px.p3d-live-match { border:0; border-radius:0;
  clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),
    calc(100% - 12px) 100%,0 100%,0 12px);
  background:radial-gradient(70% 120% at 50% -40%,
    rgba(198,255,90,.18),rgba(5,6,5,0) 62%),#050605;
  box-shadow:inset 0 0 0 1px rgba(198,255,90,.42);
  font-family:"Barlow",system-ui,sans-serif; }
.px.p3d-live-match .p3d-live-match__kicker {
  font:700 12px/1 "Barlow Condensed",sans-serif;
  letter-spacing:.08em; color:#A3AC9C; }
.px.p3d-live-match .p3d-live-match__title {
  font:800 28px/1.05 "Barlow Condensed",sans-serif;
  text-transform:uppercase; }
.px.p3d-live-match .p3d-live-match__sub { color:#A3AC9C; }
.px.p3d-live-match .p3d-live-match__clock {
  width:76px; height:76px; border-radius:50%;
  display:grid; place-items:center;
  font:800 24px/1 "Barlow Condensed",sans-serif; color:#EDEFE8;
  background:radial-gradient(closest-side,#050605 78%,
      transparent 79%),
    conic-gradient(#C6FF5A calc(var(--left,1) * 1turn),
      rgba(237,239,232,.16) 0); }
.px.p3d-live-match .p3d-live-match__clock--urgent {
  color:#FF7A7A;
  background:radial-gradient(closest-side,#050605 78%,
      transparent 79%),
    conic-gradient(#FF7A7A calc(var(--left,1) * 1turn),
      rgba(237,239,232,.16) 0); }
.px.p3d-live-match .p3d-live-match__rejoin {
  border-radius:0; min-height:52px;
  clip-path:polygon(9px 0,100% 0,100% calc(100% - 9px),
    calc(100% - 9px) 100%,0 100%,0 9px);
  background:linear-gradient(180deg,#E2FF93,#C6FF5A 34%,
    #9BE22D 84%,#78B81C 84%,#3B5F0C);
  color:#0B0F05; padding-bottom:6px;
  font:800 19px/1 "Barlow Condensed",sans-serif;
  letter-spacing:.05em; text-transform:uppercase; cursor:pointer; }
`;

function ensureStyle(doc) {
    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(style);
}

/** Deadline as epoch ms from an ISO string / number, else null. Pure. */
export function deadlineMsOf(value) {
    if (typeof value === "number" && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === "string" && value) {
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

/** Ms left until the deadline, never below zero. Pure. */
export function remainingMs(deadlineMs, nowMs) {
    if (!Number.isFinite(deadlineMs) || !Number.isFinite(nowMs)) {
        return null;
    }
    return Math.max(0, deadlineMs - nowMs);
}

/**
 * "2:00", "1:05", "0:07", "0:00". Rounds UP, so the card never
 * shows 0:00 while time remains, and never shows more than the
 * window the server gave. Pure.
 */
export function formatCountdown(ms) {
    if (!Number.isFinite(ms) || ms <= 0) {
        return "0:00";
    }
    const totalSeconds = Math.ceil(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * What the card shows for one server payload at one instant.
 * Pure: the DOM class below is a thin shell over this.
 *
 * @param {object} payload - match:liveMatch payload (see header)
 * @param {number} nowMs - client epoch ms
 * @param {number} [offsetMs] - serverNow - clientNow, measured
 *   when the payload landed; applied so a skewed phone clock
 *   cannot move the deadline.
 * @returns {null|{matchId: string, opponentUsername: string|null,
 *   deadlineMs: number|null, remainingMs: number|null,
 *   countdownText: string|null, expired: boolean,
 *   canRejoin: boolean, urgent: boolean}}
 *   null when the payload does not name a match at all.
 */
export function liveMatchModel(payload, nowMs, offsetMs = 0) {

    if (!payload || typeof payload.matchId !== "string" ||
        !payload.matchId) {
        return null;
    }

    const deadlineMs = deadlineMsOf(payload.reconnectDeadline);
    const serverNowMs = nowMs + (Number.isFinite(offsetMs) ? offsetMs : 0);
    const left = deadlineMs === null
        ? null
        : remainingMs(deadlineMs, serverNowMs);
    const expired = left !== null && left <= 0;

    return {
        matchId: payload.matchId,
        opponentUsername:
            typeof payload.opponentUsername === "string" &&
            payload.opponentUsername
                ? payload.opponentUsername
                : null,
        deadlineMs,
        remainingMs: left,
        countdownText: left === null ? null : formatCountdown(left),
        expired,
        canRejoin: !expired,
        urgent: left !== null && left > 0 && left <= 30_000
    };

}

export default class LiveMatchCard {

    /**
     * @param {object} [options]
     * @param {Document} [options.doc]
     * @param {HTMLElement} [options.host] - where the card is added
     * @param {(matchId: string) => void} [options.onRejoin]
     * @param {(matchId: string) => void} [options.onExpire]
     * @param {() => number} [options.now]
     * @param {object} [options.ticker] - { every(ms, fn) -> stop }
     */
    constructor({
        doc = typeof document !== "undefined" ? document : null,
        host = null,
        onRejoin = null,
        onExpire = null,
        now = () => Date.now(),
        ticker = uiTicker
    } = {}) {

        this.doc = doc;
        this.host = host;
        this.onRejoin = onRejoin;
        this.onExpire = onExpire;
        this.now = now;
        this.ticker = ticker;

        this.element = null;
        this.isOpen = false;
        this._payload = null;
        this._offsetMs = 0;
        this._stop = null;
        this._rejoinSent = false;
        this._expireSent = false;

    }

    _build() {

        const doc = this.doc;
        ensureProto(doc);
        ensureStyle(doc);

        const el = (tag, className, text) => {
            const node = doc.createElement(tag);
            node.className = className;
            if (text !== undefined) node.textContent = text;
            return node;
        };

        const root = el("section", "px p3d-live-match");
        root.setAttribute("role", "alert");
        root.setAttribute("aria-label", "Your live match");

        const body = el("div", "p3d-live-match__body");
        body.appendChild(el(
            "div", "p3d-live-match__kicker", "MATCH IN PROGRESS"));
        this.titleEl = el("div", "p3d-live-match__title", "");
        this.subEl = el("p", "p3d-live-match__sub", "");
        body.append(this.titleEl, this.subEl);

        this.clockEl = el("div", "p3d-live-match__clock", "");
        this.clockEl.setAttribute("aria-live", "off");

        this.rejoinButton = el(
            "button", "p3d-live-match__rejoin", "REJOIN");
        this.rejoinButton.type = "button";
        this.rejoinButton.addEventListener("click", () => {
            this._rejoin();
        });

        root.append(body, this.clockEl, this.rejoinButton);
        this.element = root;

        if (this.host) {
            this.host.appendChild(root);
        }

    }

    /**
     * Show (or refresh) the card for a match:liveMatch payload.
     * An already-expired payload shows nothing and reports the
     * expiry once. Returns the model, or null for a payload that
     * names no match.
     */
    show(payload) {

        const landedAt = this.now();
        this._offsetMs =
            payload && Number.isFinite(payload.serverNow)
                ? payload.serverNow - landedAt
                : 0;
        this._payload = payload;
        this._rejoinSent = false;
        this._expireSent = false;

        const model = liveMatchModel(payload, landedAt, this._offsetMs);

        if (!model) {
            this.hide();
            return null;
        }

        if (model.expired) {
            this.hide();
            this._expire(model.matchId);
            return model;
        }

        if (!this.element && this.doc) {
            this._build();
        }

        this.isOpen = true;
        this._paint(model);
        this._startTicking();
        return model;

    }

    /** Hide the card and stop the display clock. Idempotent. */
    hide() {

        this.isOpen = false;
        this._stopTicking();

        if (this.element) {
            this.element.className = "px p3d-live-match";
        }

    }

    /** Hide and detach. The card can be shown again after. */
    destroy() {

        this.hide();
        this._payload = null;

        if (this.element &&
            typeof this.element.remove === "function") {
            this.element.remove();
        }
        this.element = null;

    }

    /** The model at this instant, or null when nothing is shown. */
    model() {
        if (!this._payload) return null;
        return liveMatchModel(this._payload, this.now(), this._offsetMs);
    }

    _startTicking() {

        this._stopTicking();

        // No deadline, no clock to repaint.
        if (!this._payload ||
            deadlineMsOf(this._payload.reconnectDeadline) === null) {
            return;
        }

        this._stop = this.ticker.every(LIVE_MATCH_TICK_MS, () => {
            this._tick();
        });

    }

    _stopTicking() {
        if (this._stop) {
            this._stop();
            this._stop = null;
        }
    }

    _tick() {

        if (!this.isOpen) return;

        const model = this.model();
        if (!model) {
            this.hide();
            return;
        }

        if (model.expired) {
            this.hide();
            this._expire(model.matchId);
            return;
        }

        this._paint(model);

    }

    _paint(model) {

        if (!this.element) return;

        this.element.className = "px p3d-live-match p3d-live-match--show";
        this.titleEl.textContent = model.opponentUsername
            ? `Your match vs ${model.opponentUsername}`
            : "Your match is still on";
        this.subEl.textContent = model.countdownText
            ? "Rejoin before the clock runs out or the match " +
              "goes to your opponent."
            : "Tap REJOIN to go back to your table.";
        this.clockEl.textContent = model.countdownText || "";
        if (this.clockEl.style &&
            typeof this.clockEl.style.setProperty === "function") {
            this.clockEl.style.setProperty("--left",
                model.remainingMs === null ||
                model.remainingMs === undefined
                    ? "1"
                    : String(Math.max(0, Math.min(1,
                        model.remainingMs /
                        RECONNECT_WINDOW_MS))));
        }
        this.clockEl.className = model.urgent
            ? "p3d-live-match__clock p3d-live-match__clock--urgent"
            : "p3d-live-match__clock";
        this.rejoinButton.disabled = !model.canRejoin || this._rejoinSent;

    }

    _rejoin() {

        // One tap, one rejoin: a double-tap must not run the
        // rejoin chain twice, and an expired card rejoins nobody.
        if (!this.isOpen || this._rejoinSent) return;

        const model = this.model();
        if (!model || !model.canRejoin) return;

        this._rejoinSent = true;
        this.rejoinButton.disabled = true;

        if (typeof this.onRejoin === "function") {
            this.onRejoin(model.matchId);
        }

    }

    _expire(matchId) {

        if (this._expireSent) return;
        this._expireSent = true;

        if (typeof this.onExpire === "function") {
            this.onExpire(matchId);
        }

    }

}
