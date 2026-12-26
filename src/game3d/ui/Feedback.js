import { formatUsdt } from "../../shared/money.js";

import { ensureStyle, ensureTokens } from "./designTokens.js";

// ============================================================
// FEEDBACK - ONE VOCABULARY FOR EVERY THING THAT GOES WRONG
// ============================================================
//
// Today a player who loses their connection sees three different
// products depending on where they were standing:
//
//   GameplayHUD.setConnectionState()   a red bar, styled by
//                                      inline cssText
//   LobbyView.setStatus()              one line of text under
//                                      the room grid
//   LoginView._setMessage()            a message under the form
//   TournamentJoinDialog               its own private
//                                      JOIN_ERROR_TEXT map
//
// Four channels, four visual languages, four sets of copy, and no
// shared idea of what "busy" looks like versus "broken". Anything
// without a home - opponent disconnected, maintenance, a generic
// API failure - currently has nowhere to go at all.
//
// This is the missing fifth thing that should have been the first.
//
// ---- WHY A CATALOGUE AND NOT A STRING PARAMETER ----
//
// Callers pass a KEY, not a sentence. Three reasons, and the
// third is the one that matters for a real-money product:
//
//   1. The same situation reads identically everywhere, which is
//      what makes it learnable.
//   2. Copy changes in one place instead of nine.
//   3. A raw server message can never reach the screen. Server
//      text can carry a stack frame, a column name, a constraint
//      name, an internal id - PaymentEventIngestion and
//      WithdrawalService both go to real trouble to return stable
//      CODES precisely so the client is never tempted to render
//      the detail. Accepting a free string here would undo that
//      at the last step.
//
// `showMessage()` exists for text the product genuinely owns -
// an opponent's name, a room name - and is deliberately the
// longer path to type.
//
// ---- WHAT THIS LAYER MUST NEVER DO ----
//
// Never invent an outcome. There is no generic success state in
// the catalogue, because a success must be driven by something
// the server actually said. WAITING_RESULT is the honest shape of
// "we have sent the shot and do not yet know" - it must not be
// dressed up as progress, and it must not time out into
// reassurance.
//
// Never state a figure it cannot support. INSUFFICIENT_BALANCE
// takes a shortfall and omits it when the wallet is unknown,
// following canAfford()'s existing three-valued answer: yes, no,
// and cannot say. A wallet request that failed must not render as
// a balance of zero.

/** Tone drives colour and whether the message is dismissible. */
export const TONE = Object.freeze({
    BUSY: "busy",
    INFO: "info",
    WARN: "warn",
    ERROR: "error",
    OK: "ok"
});

/**
 * Every state the product can be in that is not "playing".
 *
 * `persist: true` means it stays until something replaces or
 * clears it. Anything describing money, a lost connection or an
 * unresolved outcome persists - a message about money that fades
 * after four seconds is a message the player can miss.
 */
export const FEEDBACK = Object.freeze({

    // ---- connection ----
    CONNECTING: {
        tone: TONE.BUSY,
        text: "Connecting…",
        persist: true
    },
    RECONNECTING: {
        tone: TONE.WARN,
        text: "Connection lost. Reconnecting…",
        persist: true
    },
    OFFLINE: {
        tone: TONE.ERROR,
        text: "Cannot reach the server. Retrying…",
        persist: true
    },

    // ---- the match ----
    //
    // "Waiting for the server" is the truth and is phrased as
    // such. The server is authoritative for every shot, so a
    // client that rendered its own optimistic result would be
    // lying to the player about a match they have money on.
    WAITING_RESULT: {
        tone: TONE.BUSY,
        text: "Waiting for the server…",
        persist: true
    },
    OPPONENT_DISCONNECTED: {
        tone: TONE.WARN,
        text: "Your opponent has disconnected. Waiting for them "
            + "to return…",
        persist: true
    },
    // Deliberately silent about the stake. Where the money went
    // is the wallet's statement to make, from the server's
    // record - not a guess made by a screen that is being torn
    // down.
    MATCH_ABANDONED: {
        tone: TONE.WARN,
        text: "This match was abandoned.",
        persist: true
    },

    // ---- money ----
    INSUFFICIENT_BALANCE: {
        tone: TONE.WARN,
        text: "Not enough balance for this table.",
        persist: true
    },
    BALANCE_UNAVAILABLE: {
        tone: TONE.WARN,
        text: "Balance unavailable.",
        persist: true
    },
    // Shown only after the server committed the refund. INFO, not OK:
    // the catalogue never claims a success on its own (F4).
    LEFT_KNOCKOUT: {
        tone: TONE.INFO,
        text: "You left the knockout. Your entry is back in your balance.",
        persist: true
    },

    // ---- rooms and tournaments ----
    ROOM_UNAVAILABLE: {
        tone: TONE.WARN,
        text: "That table is not available right now.",
        persist: true
    },
    TOURNAMENT_FULL: {
        tone: TONE.WARN,
        text: "This tournament is full.",
        persist: true
    },
    TOURNAMENT_CLOSED: {
        tone: TONE.WARN,
        text: "Registration for this tournament has closed.",
        persist: true
    },
    // Matchmaking join refusals (stable server codes, mapped
    // in AppShell.searchFailureKey). Each names the action
    // that changes the outcome; none is a server fault.
    AUTO_MATCH_OFF: {
        tone: TONE.WARN,
        text: "Auto-matching is off. Turn it on in profile " +
            "settings, or play via a challenge or a friend.",
        persist: true
    },
    BOT_FILL_ONLY: {
        tone: TONE.WARN,
        text: "This account cannot enter paid matches " +
            "against other players.",
        persist: true
    },
    // Step424B: the compliance/money gate refusing a paid entry
    // (COMPLIANCE_NOT_AVAILABLE) is NOT maintenance - nothing is
    // broken and retrying shortly changes nothing. Paid play is
    // simply not open in this demo beta; the free routes are.
    // Naming them is the action that changes the outcome.
    MONEY_NOT_OPEN: {
        tone: TONE.WARN,
        text: "Paid tables are not open yet in this demo " +
            "beta - deposits and payouts are off. Practice " +
            "and free challenges are open.",
        persist: true
    },

    // ---- the server ----
    //
    // Two states, not one, because they call for different
    // behaviour from the player. MAINTENANCE means come back;
    // SERVER_ERROR means try again. Collapsing them into "" +
    // "something went wrong" throws away the only useful part.
    MAINTENANCE: {
        tone: TONE.WARN,
        text: "The game is under maintenance. Please try again "
            + "shortly.",
        persist: true
    },
    SERVER_ERROR: {
        tone: TONE.ERROR,
        text: "Something went wrong. Please try again.",
        persist: true
    }

});


/**
 * Copy for LEFT_KNOCKOUT, naming the amount the SERVER says it
 * returned, and only when that figure is a real integer.
 *
 * @param {number|null} [refundedUnits]
 * @returns {string}
 */
export function leftKnockoutText(refundedUnits) {

    if (!Number.isSafeInteger(refundedUnits) || refundedUnits <= 0) {
        return FEEDBACK.LEFT_KNOCKOUT.text;
    }

    return `You left the knockout. ${formatUsdt(refundedUnits, { group: true })} is `
        + "back in your balance.";

}

/**
 * Copy for INSUFFICIENT_BALANCE, with the shortfall when - and
 * only when - it is actually known.
 *
 * StakeConfig.canAfford() answers yes, no, or CANNOT SAY, and
 * StakeConfigTest C8 pins that third answer for null, undefined,
 * NaN, a numeric string and a fraction. A wallet whose balance
 * failed to load is "cannot say", not zero, so this refuses to
 * name a figure it would be inventing.
 *
 * @param {number|null} [shortfallUnits] - minor units still
 *   needed, or null/undefined when the balance is unknown.
 * @returns {string}
 */
export function insufficientBalanceText(shortfallUnits) {

    if (!Number.isSafeInteger(shortfallUnits) ||
        shortfallUnits <= 0) {

        return FEEDBACK.INSUFFICIENT_BALANCE.text;

    }

    return `Not enough balance for this table. You need `
        + `${formatUsdt(shortfallUnits, { group: true })} more.`;

}


const STYLE_ID = "p3d-feedback";

const CSS = `
.p3d-feedback {
    display: none;
    align-items: center;
    gap: var(--p3d-gap-2);
    padding: clamp(9px, 1.1vw, 13px) clamp(12px, 1.4vw, 18px);
    border-radius: var(--p3d-radius);
    border: 1px solid var(--p3d-hairline);
    background: var(--p3d-surface-2);
    font: var(--p3d-type-body);
    color: var(--p3d-text);
    text-align: left;
}
.p3d-feedback--on { display: flex; }

/* The dot is the fastest read on a phone - colour and motion
 * before any word is parsed. */
.p3d-feedback__dot {
    flex: 0 0 auto;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--p3d-text-faint);
}
.p3d-feedback__text { flex: 1 1 auto; min-width: 0; }

.p3d-feedback--busy { border-color: rgba(207, 214, 226, 0.35); }
.p3d-feedback--busy .p3d-feedback__dot {
    background: var(--p3d-busy);
    animation: p3d-feedback-pulse 1.1s ease-in-out infinite;
}
.p3d-feedback--info { border-color: var(--p3d-hairline); }
.p3d-feedback--info .p3d-feedback__dot {
    background: var(--p3d-busy);
}
.p3d-feedback--warn { border-color: var(--p3d-gold-edge); }
.p3d-feedback--warn .p3d-feedback__dot {
    background: var(--p3d-warn);
}
.p3d-feedback--error { border-color: rgba(255, 128, 128, 0.5); }
.p3d-feedback--error .p3d-feedback__dot {
    background: var(--p3d-error);
}
.p3d-feedback--ok { border-color: rgba(143, 227, 168, 0.45); }
.p3d-feedback--ok .p3d-feedback__dot { background: var(--p3d-ok); }

@keyframes p3d-feedback-pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.35; }
}

/* A player who has told the OS they do not want motion is told
 * the same thing by colour alone. */
@media (prefers-reduced-motion: reduce) {
    .p3d-feedback--busy .p3d-feedback__dot { animation: none; }
}
`;


export default class Feedback {

    /**
     * @param {object} [options]
     * @param {Document} [options.document]
     * @param {Function} [options.now] - injectable clock, so a
     *   test can assert auto-dismiss without waiting for it.
     */
    constructor(options = {}) {

        this.doc = options.document || document;
        this.now = options.now || (() => Date.now());

        ensureTokens(this.doc);
        ensureStyle(this.doc, STYLE_ID, CSS);

        this.el = this.doc.createElement("div");
        this.el.className = "p3d-feedback";

        // Announced, not just shown. A status that only exists
        // visually is invisible to a screen reader, and "polite"
        // rather than "assertive" so it waits for a gap instead
        // of interrupting mid-sentence.
        this.el.setAttribute("role", "status");
        this.el.setAttribute("aria-live", "polite");

        this.dot = this.doc.createElement("span");
        this.dot.className = "p3d-feedback__dot";
        this.dot.setAttribute("aria-hidden", "true");

        this.textEl = this.doc.createElement("span");
        this.textEl.className = "p3d-feedback__text";

        this.el.appendChild(this.dot);
        this.el.appendChild(this.textEl);

        this.key = null;
        this.tone = null;
        this.timer = null;

    }

    /** @returns {HTMLElement} the element for a host to mount. */
    get element() {
        return this.el;
    }

    /**
     * Shows a catalogued state.
     *
     * An unknown key is NOT silently ignored and NOT rendered as
     * itself: it falls back to SERVER_ERROR, because a caller
     * reaching for a state that does not exist is a bug, and the
     * safe reading of a bug on a money screen is "something went
     * wrong", never blank.
     *
     * @param {string} key - a FEEDBACK key.
     * @param {object} [options]
     * @param {string} [options.text] - overrides the catalogue
     *   copy. For the parameterised cases only, e.g.
     *   insufficientBalanceText().
     * @param {number} [options.dismissAfterMs] - ignored when the
     *   entry persists.
     * @returns {string} the key actually shown.
     */
    show(key, options = {}) {

        // ---- CP167: OWN PROPERTIES ONLY ----
        //
        // This read `FEEDBACK[key] || FEEDBACK.SERVER_ERROR`, and
        // the fallback could not fire for an inherited name.
        // Object.freeze does not detach Object.prototype, so
        // FEEDBACK.toString, .constructor, .valueOf, .__proto__
        // and .hasOwnProperty all resolve to something TRUTHY.
        //
        // show("toString") therefore took the first branch with
        // entry = Object.prototype.toString, whose .text and
        // .tone are undefined - rendering the string "undefined"
        // under the class p3d-feedback--undefined, and reporting
        // currentKey() === "toString". The docstring above
        // promises the opposite.
        //
        // hasOwnProperty.call rather than a Map or
        // Object.create(null): it is the idiom already used by
        // AppShell.searchFailureKey, it leaves the exported
        // catalogue shape untouched, and every caller of
        // FEEDBACK elsewhere keeps working unchanged.
        const known =
            Object.prototype.hasOwnProperty.call(FEEDBACK, key);

        const entry = known ? FEEDBACK[key] : FEEDBACK.SERVER_ERROR;
        const shown = known ? key : "SERVER_ERROR";

        const text = typeof options.text === "string" &&
            options.text.trim() !== ""
            ? options.text
            : entry.text;

        this._render(text, entry.tone);

        this.key = shown;

        this._clearTimer();

        if (!entry.persist &&
            Number.isFinite(options.dismissAfterMs) &&
            options.dismissAfterMs > 0) {

            this.timer = setTimeout(
                () => this.clear(), options.dismissAfterMs);

        }

        return shown;

    }

    /**
     * Shows text the product owns - a room name, an opponent's
     * name. Never a server message: see the header.
     *
     * @param {string} text
     * @param {string} [tone] - a TONE value.
     */
    showMessage(text, tone = TONE.INFO) {

        if (typeof text !== "string" || text.trim() === "") {
            this.clear();
            return;
        }

        this._clearTimer();
        this._render(text, tone);
        this.key = null;

    }

    /** Hides it. Leaves the element mounted. */
    clear() {

        this._clearTimer();

        this.el.classList.remove("p3d-feedback--on");
        this.textEl.textContent = "";
        this.key = null;
        this.tone = null;

    }

    /** @returns {boolean} */
    isVisible() {
        return this.el.classList.contains("p3d-feedback--on");
    }

    /** @returns {string|null} the catalogue key on screen. */
    currentKey() {
        return this.key;
    }

    /** Detaches and stops any pending dismiss. */
    destroy() {

        this._clearTimer();

        if (this.el.parentNode) {
            this.el.parentNode.removeChild(this.el);
        }

    }

    _render(text, tone) {

        for (const value of Object.values(TONE)) {
            this.el.classList.remove(`p3d-feedback--${value}`);
        }

        this.el.classList.add(`p3d-feedback--${tone}`);
        this.el.classList.add("p3d-feedback--on");

        this.textEl.textContent = text;
        this.tone = tone;

    }

    _clearTimer() {

        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }

    }

}
