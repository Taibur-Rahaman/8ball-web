import { maskUsername } from "../../../shared/identity/maskUsername.js";
import {
    partnerBadgeLabel
} from "../../../shared/identity/partnerBadge.js";
import { ensureOverlayStyles } from "./overlayPrimitive.js";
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

// ============================================================
// SPECTATOR RESULT CARD (§9 finish, 2026-12-15)
// ============================================================
//
// The end of a watched match, said properly: who won, the two
// seats, and one way back. Before this a watcher was dropped
// on the friends list with a single status line.
//
// ---- WHAT IT NEVER SHOWS ----
// Money. A watcher has no result, no stake and no payout, and
// neither seat's money is theirs to read - so no pot, no prize,
// no balance, ever. Names are masked (decision #12: to a
// watcher both seats are opponents); the server already masks
// them, and masking again here is idempotent, so a future
// caller handing over a full name still cannot print one.
//
// Display only: showing, hiding and the back tap. The caller
// (main3d) owns leaving the room and where "back" goes - the
// friends list or the lobby, whichever the watcher came from,
// so rejoining a still-live match is one more tap there.

const STYLE_ID = "pool3d-watchresult-style";

const CSS = `
.p3d-watchresult {
    --wr-lime: var(--arena-lime, #C6FF5A);
    --wr-text: var(--arena-text, #eef1e8);
    --wr-dim: rgba(237, 239, 232, 0.55);
    --wr-display: var(--arena-font-display, system-ui, sans-serif);
    --wr-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.62);
    display: none;
}
.p3d-watchresult--show { display: grid; }
.p3d-watchresult__card {
    width: min(420px, 94vw);
    padding: clamp(18px, 3vw, 28px);
    border-radius: 16px;
    background: rgba(20, 15, 12, 0.96);
    color: var(--wr-text);
    text-align: center;
}
.p3d-watchresult__eyebrow {
    font: 700 11px/1 var(--wr-body);
    letter-spacing: 0.22em;
    color: #ff7a7a;
    margin-bottom: 8px;
}
.p3d-watchresult__title {
    font: italic 800 clamp(28px, 6vw, 40px)/1 var(--wr-display);
    color: #fff;
    overflow-wrap: anywhere;
}
.p3d-watchresult__seats {
    margin: 14px 0 4px;
    font: 700 15px/1.4 var(--wr-body);
    color: var(--wr-text);
    overflow-wrap: anywhere;
}
.p3d-watchresult__partner-badge {
    display: inline-block;
    margin-left: 6px;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(255, 176, 66, 0.65);
    color: #ffb042;
    font: 800 11px/1.4 var(--wr-body);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    vertical-align: 2px;
}
.p3d-watchresult__note {
    margin-top: 6px;
    font: 600 12px/1.5 var(--wr-body);
    color: var(--wr-dim);
}
.p3d-watchresult__back {
    margin-top: 18px;
    min-height: 46px;
    padding: 0 22px;
    font-size: 12px;
}
/* Wave 26 B21: prototype dialog. */
.px.p3d-watchresult { background: rgba(2,3,2,0.74);
    font-family: "Barlow", system-ui, sans-serif; }
.px.p3d-watchresult .p3d-watchresult__card {
    border: 0; border-radius: 0;
    clip-path: polygon(16px 0, 100% 0, 100% calc(100% - 16px),
        calc(100% - 16px) 100%, 0 100%, 0 16px);
    background: radial-gradient(70% 90% at 50% -30%,
        rgba(198,255,90,0.15), rgba(5,6,5,0) 62%), #070a07;
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42);
}
.px.p3d-watchresult .p3d-watchresult__eyebrow {
    font: 700 12px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.08em; color: #a9b2a2;
}
.px.p3d-watchresult .p3d-watchresult__title {
    font: 800 clamp(36px, 6vw, 56px)/0.95
        "Barlow Condensed", sans-serif;
    font-style: normal; text-transform: uppercase;
    text-shadow: 0 1px 0 #9BE22D, 0 2px 0 #78B81C, 0 3px 0 #4F7D12;
}
.px.p3d-watchresult .p3d-watchresult__note { color: #a9b2a2; }
.px.p3d-watchresult .p3d-watchresult__back {
    border: 0; border-radius: 0; min-height: 52px;
    clip-path: polygon(9px 0, 100% 0, 100% calc(100% - 9px),
        calc(100% - 9px) 100%, 0 100%, 0 9px);
    background: linear-gradient(180deg, #E2FF93, #C6FF5A 34%,
        #9BE22D 84%, #78B81C 84%, #3B5F0C);
    color: #0B0F05; padding: 0 28px 6px; min-width: 148px;
    font: 800 19px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer;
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

export default class SpectatorResultView {

    /**
     * @param {object} [options]
     * @param {Function} [options.onClose] - the back tap
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            onClose = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.onClose = onClose;
        this.doc = doc;
        this.visible = false;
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

        ensureProto(this.doc);
        ensureStyle(this.doc);

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div", "px p3d-scrim p3d-watchresult");
        this.element.setAttribute?.("role", "dialog");
        this.element.setAttribute?.("aria-modal", "true");
        this.element.setAttribute?.(
            "aria-label", "Result of the match you were watching");

        const card = el("div", "p3d-panel p3d-watchresult__card");

        this.eyebrowEl = el(
            "div", "p3d-watchresult__eyebrow", "MATCH OVER");
        this.titleEl = el("div", "p3d-watchresult__title", "");
        this.seatsEl = el("div", "p3d-watchresult__seats", "");
        this.noteEl = el("div", "p3d-watchresult__note",
            "You were only watching - nothing was won or lost by you.");

        this.backButton = el(
            "button", "p3d-btn p3d-watchresult__back", "BACK");
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            if (typeof this.onClose === "function") {
                this.onClose();
            }
        });

        // Step440B: modal trap - BACK is the only control, so
        // Tab/Shift+Tab stay on it instead of walking the HUD
        // (LEAVE/power/spin/SHOOT) behind the scrim.
        this.element.addEventListener?.("keydown", (event) => {
            if (!this.visible || !event || event.key !== "Tab") {
                return;
            }
            event.preventDefault?.();
            this.backButton.focus?.();
        });

        // Step443B: Escape was never handled here, so it fell
        // through to the HUD document listener and stacked
        // the Leave sheet ("KEEP WATCHING") over this
        // aria-modal card - with focus on BACK and after a
        // backdrop click dropped focus to BODY (probe P+L).
        // Capture-phase document guard, same pattern as
        // EmoteBar Step433B / spin Step442B: while visible,
        // Escape means BACK (onClose, the owner hides) and
        // Tab stays on BACK wherever focus sits.
        this._onModalKey = (event) => {
            if (!this.visible || !event) return;
            if (event.key === "Escape" || event.key === "Esc") {
                event.preventDefault?.();
                event.stopPropagation?.();
                if (typeof this.onClose === "function") {
                    this.onClose();
                }
            } else if (event.key === "Tab") {
                event.preventDefault?.();
                event.stopPropagation?.();
                this.backButton.focus?.();
            }
        };
        this.doc.addEventListener?.(
            "keydown", this._onModalKey, true);

        card.append(this.eyebrowEl, this.titleEl, this.seatsEl,
            this.noteEl, this.backButton);
        this.element.appendChild(card);

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /**
     * @param {object} result
     * @param {string|null} [result.winnerName] - masked or not;
     *        masked here either way
     * @param {Array<{username?: string|null}>} [result.players]
     * @param {boolean} [result.cancelled]
     * @param {string} [result.backLabel]
     */
    show({ winnerName = null, players = [], cancelled = false,
        backLabel = "BACK" } = {}) {

        if (!this.element) {
            return false;
        }

        const el = (t, c, x) => this._el(t, c, x);
        const seatList = Array.isArray(players) ? players : [];
        const seats = seatList
            .map((p) => maskUsername(p && p.username) || "Player");

        this.eyebrowEl.textContent = cancelled
            ? "MATCH CANCELLED"
            : "MATCH OVER";

        const winner = maskUsername(winnerName);

        this.titleEl.textContent = cancelled
            ? "No result"
            : winner
                ? `${winner} wins`
                : "Match ended";

        // Partner mark (§8, Wave 4) beside a masked seat
        // name; built with textContent spans, masking as
        // before. Inert while nobody is marked.
        if (typeof this.seatsEl.replaceChildren === "function") {
            this.seatsEl.replaceChildren();
        } else {
            this.seatsEl.children = [];
            this.seatsEl.textContent = "";
        }
        if (seats.length === 2 &&
            !seatList.some((p) => partnerBadgeLabel(p))) {
            // Unmarked seats: one text node, as before.
            this.seatsEl.textContent =
                `${seats[0]} vs ${seats[1]}`;
        } else if (seats.length === 2) {
            seatList.forEach((p, i) => {
                if (i > 0) {
                    this.seatsEl.appendChild(
                        el("span", null, " vs "));
                }
                this.seatsEl.appendChild(
                    el("span", null, seats[i]));
                const label = partnerBadgeLabel(p);
                if (label) {
                    this.seatsEl.appendChild(el(
                        "span",
                        "p3d-watchresult__partner-badge", label));
                }
            });
        }

        this.backButton.textContent =
            typeof backLabel === "string" && backLabel
                ? backLabel
                : "BACK";

        this.visible = true;
        // Step440B: p3d-scrim--show is what restores opacity +
        // pointer-events (overlayPrimitive); without it the
        // card rendered invisible and unclickable.
        this.element.className =
            "px p3d-scrim p3d-scrim--show p3d-watchresult " +
            "p3d-watchresult--show";
        try { this.backButton.focus?.(); } catch { /* stub */ }

        return true;

    }

    hide() {

        this.visible = false;

        if (this.element) {
            this.element.className = "px p3d-scrim p3d-watchresult";
        }

        // Step443B: never leave focus on the hidden BACK.
        try {
            const active = this.doc?.activeElement;
            if (active && this.element?.contains?.(active)) {
                active.blur?.();
            }
        } catch { /* stub */ }

    }

}
