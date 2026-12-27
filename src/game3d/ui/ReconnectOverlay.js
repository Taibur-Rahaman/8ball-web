// ============================================================
// RECONNECT OVERLAY (Step 213; extracted Step 261)
// ============================================================
//
// Self / opponent reconnecting card. EAGER by design: it
// must show the instant a connection drops, mid-match, so
// it is statically imported by main3d.js and never rides
// behind a lazy chunk. Extracted verbatim from
// TrustViews.js in Step 261 (backlog A11 phase 5) so the
// five Trust pages in that module could go lazy; the
// shared style sheet and design formatter live in
// trustShared.js. TrustViews.js re-exports this class so
// its test-pinned surface is unchanged.

import {
    pel, setVar, protoButton, clearNode
} from "./protoPage.js";
import { ensureProtoTheme, watchProtoFit }
    from "./protoTheme.js";
import {
    ensureTrustStyle, formatDesignUnits
} from "./trustShared.js";

// ============================================================
// RECONNECT OVERLAY
// ============================================================

/** Milliseconds left as "m:ss", clamped at zero. */
export function formatCountdown(ms) {
    const total = Math.max(0, Math.ceil(Number(ms) / 1000));
    if (!Number.isFinite(total)) return "0:00";
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** The real reconnect window, in seconds (design: 90). */
export const RECONNECT_WINDOW_SECONDS = 120;

export class ReconnectOverlay {

    /**
     * @param {object} [options]
     * @param {Document} [options.document]
     * @param {Function} [options.now]
     * @param {Function} [options.setIntervalFn]
     * @param {Function} [options.clearIntervalFn]
     * @param {Function} [options.onRetry] - TRY AGAIN NOW;
     *   the button renders only when wired (the caller owns
     *   the socket; an unwired button would be a fake)
     */
    constructor(options = {}) {
        const {
            document: doc =
                (typeof document !== "undefined" ? document : null),
            now = () => Date.now(),
            setIntervalFn = (fn, ms) => setInterval(fn, ms),
            clearIntervalFn = (id) => clearInterval(id),
            onRetry = null
        } = options;
        this.doc = doc;
        this.now = now;
        this._setInterval = setIntervalFn;
        this._clearInterval = clearIntervalFn;
        this.onRetry = onRetry;
        this.element = null;
        this.variant = null;
        this.deadline = null;
        this._timer = null;
        if (doc) this._build();
    }

    _build() {
        const doc = this.doc;
        ensureTrustStyle(doc);
        ensureProtoTheme();
        const root = pel(doc, "div",
            "px ly ov p3d-trust-reconnect");
        root.style.display = "none";
        root.setAttribute("role", "alertdialog");
        root.setAttribute("aria-modal", "true");
        root.setAttribute("aria-label", "Reconnecting");
        // Step434B: Escape while this alertdialog is up used
        // to open the Leave sheet BEHIND it and steal focus
        // to KEEP PLAYING under the card (probe-measured).
        // Capture and swallow: the hold is the top layer;
        // leaving is still on the EXIT button after it lifts.
        this._onEscape = (event) => {
            if (!event || !this.visible) return;
            // Step435B: opponent-away is a bottom banner
            // ("Play on"), not a modal - it must not swallow
            // Escape or trap Tab. Self reconnect is the
            // modal: Escape swallowed (above) and Tab trapped
            // on TRY AGAIN NOW / the card, instead of walking
            // to SHOOT behind the alertdialog (probe).
            if (this.variant !== "self") return;
            if (event.key === "Escape" && this.visible) {
                event.preventDefault?.();
                event.stopPropagation?.();
            } else if (event.key === "Tab") {
                event.preventDefault?.();
                event.stopPropagation?.();
                const target =
                    this.retryButton?.style?.display !== "none"
                        ? this.retryButton : this.element;
                target?.focus?.();
            }
        };
        if (typeof doc.addEventListener === "function") {
            doc.addEventListener("keydown", this._onEscape, true);
        }
        if (typeof window !== "undefined") {
            this._unwatchProtoFit = watchProtoFit(root);
        }

        const card = pel(doc, "div", "cut dlg pad c");
        // Step328 BatchE: design spinner (self) + wifi icon
        // and progress bar (opponent). Decorative only.
        this.spinnerEl = pel(doc, "div",
            "p3d-trust__spinner");
        this.spinnerEl.setAttribute("aria-hidden", "true");
        card.appendChild(this.spinnerEl);
        this.wifiEl = pel(doc, "span", "p3d-trust__wifi");
        this.wifiEl.setAttribute("aria-hidden", "true");
        this.wifiEl.innerHTML =
            '<svg width="26" height="26" viewBox="0 0 24 24" ' +
            'fill="none" stroke="currentColor" ' +
            'stroke-width="2" stroke-linecap="round">' +
            '<path d="M5 12.5a10 10 0 0 1 14 0"/>' +
            '<path d="M8.5 16a5 5 0 0 1 7 0"/>' +
            '<circle cx="12" cy="19.5" r="1" ' +
            'fill="currentColor" stroke="none"/>' +
            '<path d="M3 3l18 18"/></svg>';
        card.appendChild(this.wifiEl);
        const status = pel(doc, "div",
            "c ce p3d-trust__status");
        status.setAttribute("aria-live", "polite");
        this.titleEl = pel(doc, "div",
            "h p3d-trust__reconnect-title", "RECONNECTING");
        setVar(this.titleEl, "--z", "2.6em");
        this.bodyEl = pel(doc, "p",
            "t m p3d-trust__reconnect-body", "");
        status.append(this.titleEl, this.bodyEl);
        card.appendChild(status);

        // Only rendered when a real deadline was handed in.
        const countdownRow = pel(doc, "div",
            "r ce p3d-trust__count-row");
        this.countdownEl = pel(doc, "div",
            "p3d-trust__countdown", "");
        this.countdownEl.setAttribute("aria-hidden", "true");
        this.countdownLabelEl = pel(doc, "div",
            "t sm p3d-trust__countdown-label " +
            "p3d-trust__countdown-sub", "");
        countdownRow.append(this.countdownEl,
            this.countdownLabelEl);
        countdownRow.style.display = "none";
        this.countdownRowEl = countdownRow;
        card.appendChild(countdownRow);
        this.progressEl = pel(doc, "div",
            "p3d-trust__progress");
        this.progressEl.setAttribute("aria-hidden", "true");
        this.progressFillEl = pel(doc, "i",
            "p3d-trust__progress-fill");
        this.progressEl.appendChild(this.progressFillEl);
        card.appendChild(this.progressEl);

        this.linesEl = pel(doc, "div",
            "c p3d-trust__reconnect-lines");
        setVar(this.linesEl, "--g", ".5em");
        card.appendChild(this.linesEl);

        this.retryButton = protoButton(doc, "TRY AGAIN NOW",
            "l w p3d-trust__btn p3d-trust__retry",
            () => {
                // Step443E: every tap fired onRetry - five
                // taps, five socket.connect() calls while
                // one attempt was already running.
                const nowMs = this.now();
                if (nowMs - (this._lastRetryAt || 0) < 1500) {
                    return;
                }
                this._lastRetryAt = nowMs;
                this.retryButton.disabled = true;
                setTimeout(() => {
                    if (this.retryButton) {
                        this.retryButton.disabled = false;
                    }
                }, 1500);
                if (typeof this.onRetry === "function") {
                    this.onRetry();
                }
            });
        this.retryButton.style.display = "none";
        card.appendChild(this.retryButton);

        root.appendChild(card);
        this.element = root;
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    get visible() {
        return Boolean(this.element) &&
            this.element.style.display !== "none";
    }

    /**
     * Your own connection dropped (FinalReconnectP/L, with
     * the design's 90 corrected to the real 120).
     * @param {object} [options]
     * @param {number|string|null} [options.deadline] - epoch
     *   ms or ISO; the countdown shows only when given.
     * @param {string} [options.opponentName] - masked, as
     *   received; named in the not-back line when known
     * @param {Function} [options.onRetry] - TRY AGAIN NOW
     */
    showSelf({ deadline = null, opponentName = null,
            onRetry = null } = {}) {
        const who = typeof opponentName === "string" &&
                opponentName.trim()
            ? opponentName : "your opponent";
        return this._show("self", {
            title: "RECONNECTING",
            body: "Your connection dropped. Trying again.",
            lines: [
                "The server is holding the table \u2014 " +
                    "balls, turn and pot stay exactly " +
                    "as they were.",
                "Your 30-second shot clock keeps running. " +
                    "A shot that times out is a foul, " +
                    "not a loss.",
                `Not back within ${RECONNECT_WINDOW_SECONDS} ` +
                    `seconds: the match goes to ${who}.`,
                "If both players drop, the match is " +
                    "cancelled and both entries are returned."
            ],
            deadline,
            countdownLabel:
                `left to get back, out of ` +
                `${RECONNECT_WINDOW_SECONDS}`,
            onRetry
        });
    }

    /**
     * The opponent's connection dropped (FinalOppAwayP/L).
     * `name` is shown exactly as received - callers pass it
     * masked. The "you win X USDT" line shows only when the
     * prize is actually known.
     */
    showOpponent({ name = null, deadline = null,
            prizeUnits = null } = {}) {
        const who = typeof name === "string" && name.trim()
            ? name : "Your opponent";
        const prizeKnown = Number.isFinite(prizeUnits) &&
            prizeUnits > 0;
        return this._show("opponent", {
            title: `${who} lost connection`,
            body: prizeKnown
                ? "Play on. Not back in time: you win " +
                    `${formatDesignUnits(prizeUnits)} USDT`
                : "Play on. Not back in time: the match " +
                    "goes to you.",
            lines: [],
            deadline,
            countdownLabel: "",
            onRetry: null
        });
    }

    _show(variant, { title, body, lines, deadline,
            countdownLabel, onRetry }) {
        if (!this.element) return false;
        this.variant = variant;
        this.element.className = "px ly ov " +
            "p3d-trust-reconnect" +
            (variant === "opponent"
                ? " p3d-trust-reconnect--opponent" : "");
        this.titleEl.textContent = title;
        this.bodyEl.textContent = body;
        this.element.setAttribute("aria-label", title);
        clearNode(this.linesEl);
        for (const line of lines || []) {
            this.linesEl.appendChild(pel(this.doc, "p",
                "t sm p3d-trust__reconnect-line", line));
        }
        this.linesEl.style.display =
            lines && lines.length ? "" : "none";
        if (typeof onRetry === "function") {
            this.onRetry = onRetry;
        }
        this.retryButton.style.display =
            variant === "self" &&
                typeof this.onRetry === "function"
                ? "" : "none";
        this._countdownLabel = countdownLabel || "";
        const ms = deadline === null || deadline === undefined
            ? NaN
            : (typeof deadline === "number"
                ? deadline : Date.parse(deadline));
        this.deadline = Number.isFinite(ms) ? ms : null;
        this.element.style.display = "";
        // Step435B: only self reconnect is modal. The
        // opponent banner announced aria-modal=true and
        // stole focus to a non-interactive div while
        // telling the player to play on.
        const modal = variant === "self";
        this.element.setAttribute("role",
            modal ? "alertdialog" : "status");
        this.element.setAttribute("aria-modal",
            modal ? "true" : "false");
        if (!modal) {
            this._tick();
            this._stopTimer();
            if (this.deadline !== null) {
                this._timer = this._setInterval(
                    () => this._tick(), 500);
            }
            return true;
        }
        // Step434B: alertdialog takes focus (retry when it
        // is offered, else the card) and hide() gives it back.
        try {
            if (!this._focusHeld) {
                this._focusHeld = true;
                this._returnFocusTo =
                    this.doc?.activeElement || null;
            }
            const target = this.retryButton.style.display !== "none"
                ? this.retryButton : this.element;
            if (target === this.element &&
                typeof target.setAttribute === "function") {
                target.setAttribute("tabindex", "-1");
            }
            target.focus?.();
        } catch { /* stub */ }
        this._tick();
        this._stopTimer();
        if (this.deadline !== null) {
            this._timer = this._setInterval(
                () => this._tick(), 500);
        }
        return true;
    }

    _tick() {
        if (!this.countdownEl) return;
        if (this.deadline === null) {
            this.countdownRowEl.style.display = "none";
            this.countdownEl.style.display = "none";
            this.countdownLabelEl.style.display = "none";
            this.countdownEl.textContent = "";
            this.countdownLabelEl.textContent = "";
            return;
        }
        this.countdownRowEl.style.display = "";
        this.countdownEl.style.display = "";
        this.countdownLabelEl.style.display =
            this._countdownLabel ? "" : "none";
        this.countdownLabelEl.textContent =
            this._countdownLabel || "";
        const seconds = Math.max(0,
            Math.ceil((this.deadline - this.now()) / 1000));
        this.countdownEl.textContent = `${seconds} s`;
        // Step442E: at 0 the 500ms timer kept ticking
        // forever until hide() - nothing left to count.
        if (seconds === 0) this._stopTimer();
        if (this.progressFillEl) {
            const share = Math.max(0, Math.min(1,
                seconds / RECONNECT_WINDOW_SECONDS));
            this.progressFillEl.style.width =
                `${Math.round(share * 100)}%`;
        }
    }

    _stopTimer() {
        if (this._timer !== null) {
            this._clearInterval(this._timer);
            this._timer = null;
        }
    }

    hide() {
        this._stopTimer();
        this.variant = null;
        this.deadline = null;
        if (this.element) {
            this.element.style.display = "none";
        }
        // Step434B: focus was inside the card; return it
        // instead of dropping to BODY when the table lifts.
        try {
            if (this._focusHeld) {
                this._focusHeld = false;
                const back = this._returnFocusTo;
                this._returnFocusTo = null;
                if (back && typeof back.focus === "function" &&
                    back.isConnected !== false &&
                    !(this.element?.contains?.(
                        this.doc?.activeElement) === false &&
                        this.doc?.activeElement &&
                        this.doc.activeElement !==
                            this.doc.body)) {
                    back.focus();
                }
            }
        } catch { /* stub */ }
        return true;
    }

}

export default ReconnectOverlay;
