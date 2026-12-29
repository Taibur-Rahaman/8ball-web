import TournamentBracket from "./TournamentBracket.js";

import { ensureOverlayStyles } from "./overlayPrimitive.js";

// ============================================================
// TOURNAMENT OVERLAY - the board, without leaving the table
// ============================================================
//
// A player in a bracket match cannot see the bracket. They can
// see a pool table and an opponent, and nothing that tells them
// whether this is the semi-final or the final, who is waiting in
// the other half, or what they are playing for. Leaving to look
// meant abandoning a live real-money game.
//
// This is that board, drawn on top of the running table.
//
// ---- IT IS A LAYER, NOT A SCREEN ----
// Deliberately NOT a ViewState entry. ViewState is a one-of-N
// switch: showing anything hides everything else, so registering
// this would hide VIEW.MATCH - the exact thing it exists to avoid.
// The gameplay scene keeps rendering, the socket stays open, the
// match stays live, and closing puts the player back in the same
// game rather than navigating to it.
//
// ---- READ-ONLY, STRUCTURALLY ----
// It is given a snapshot and draws it. It holds no client, no
// socket and no session, so it could not subscribe, unsubscribe,
// refresh, ready a match or enter one even if asked to. The only
// thing it can do to the outside world is call onClose.
//
// That matters more here than on the detail screen. This overlay
// is reachable DURING a paid game, and a stray readyPaidMatch
// from a player who only wanted to look at the bracket would be
// an error against a live match.

const STYLE_ID = "pool3d-tournament-overlay-style";

const CSS = `
/* Step 293 (2026-12-22): dead tover empty removed; provably selector-only in production, no dynamic construction. */
/* ---- CP171: THE SHARED HALF MOVED OUT ----
 *
 * The layout and visibility mechanics - position, inset, grid,
 * place-items, opacity, pointer-events - are byte-identical in
 * all four overlays and now live in overlayPrimitive.js as
 * .p3d-scrim. The element carries both classes, so every
 * selector that matched .p3d-tover before still matches.
 *
 * What stays here is what is genuinely this view's: the backdrop
 * alpha, the transition duration, and the z-index. That 40 is a
 * position in a ladder - the results board sits at 45 above it
 * and the join dialog at 60 above that - and moving it into a
 * shared file would turn three independent decisions into one
 * shared constant nobody could safely change.
 *
 * The pointer-events rule is gone from here because the primitive
 * owns it. It is the one property a copy could get wrong: a
 * hidden board that kept pointer-events would swallow a shot
 * aimed at the table underneath. */
.p3d-tover {
    background: rgba(6, 8, 10, 0.72);
    transition: opacity 200ms ease;
    z-index: 40;
}

/* ---- CP171: THE CARD KEEPS ITS OWN SIZE ----
 *
 * overflow-y, overflow-x, the border and the shadow are shared
 * and now come from .p3d-panel. Width, max-height, padding,
 * text-align and the background alpha differ across the four and
 * stay here.
 *
 * border-radius deliberately stays too: the mobile block below
 * resets it to 0, and a shared 14px would be a rule of equal
 * specificity racing that override on injection order. */
.p3d-tover__card {
    width: min(920px, 94vw);
    max-height: 88vh;
    padding: clamp(14px, 2vw, 24px);
    border-radius: 14px;
    text-align: left;
    background: rgba(20, 15, 12, 0.96);
    --p3d-gold: #e9c877;
}

.p3d-tover__head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
}
.p3d-tover__title {
    font: 800 clamp(13px, 1.4vw, 18px)/1.2 system-ui, sans-serif;
    letter-spacing: 0.08em;
    color: #f0d79a;
    overflow-wrap: anywhere;
}
.p3d-tover__state {
    margin-top: 4px;
    font: 600 clamp(10px, 0.95vw, 12px)/1.5 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.72);
    overflow-wrap: anywhere;
}

/* The close control. 44px is the floor on every platform, not
   just mobile - this sits over a live game and a mis-tap costs a
   shot. */
.p3d-tover__close {
    pointer-events: auto;
    cursor: pointer;
    flex: 0 0 auto;
    min-height: 44px;
    min-width: 44px;
    padding: 8px 18px;
    border-radius: 8px;
    font: 700 clamp(10px, 0.85vw, 12.5px)/1 system-ui, sans-serif;
    letter-spacing: 0.09em;
    color: #f2ece0;
    background: rgba(92, 64, 38, 0.85);
    border: 1px solid rgba(224, 186, 106, 0.45);
}
.p3d-tover__close:hover { background: rgba(126, 88, 50, 0.95); }

@media (max-width: 720px) {
    .p3d-tover__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 14px 12px calc(14px + env(safe-area-inset-bottom));
    }
    /* CP170: see style.css:19-39. 100vh is the iOS layout
     * viewport; this overlay sits over a live match, so a card
     * running under the toolbar hides its own close button. */
    @supports (max-height: 100dvh) {
        .p3d-tover__card { max-height: 100dvh; }
    }
    .p3d-tover__close { min-height: 44px; }
}
/* Step 328 Batch C: rounded green-black, capped width. */
.p3d-tover__card { width:min(920px, 94vw); border-radius:18px;
    background:linear-gradient(180deg,#161f16,#0d120d);
    border:1px solid rgba(198,255,90,.25); padding:16px;
    max-height:calc(100dvh - 32px); }
.p3d-tover__close { border-radius:11px; background:#20291a;
    color:#eef1e8; border:1px solid rgba(237,239,232,.18); }
.p3d-tover__close:hover { background:#28351f; }
@media (max-width:720px) {
    .p3d-tover__card { width:94vw; border-radius:18px;
        padding:14px 12px calc(14px + env(safe-area-inset-bottom)); }
}
`;

function ensureStyle(doc) {

    // ---- CP171: THE PRIMITIVE GOES IN FIRST ----
    //
    // .p3d-scrim and .p3d-tover have identical specificity, so on
    // any property both declare the LATER sheet wins. Injecting
    // the shared one first means this view can always override
    // it - which is what makes adopting the primitive safe rather
    // than a behaviour change.
    //
    // Outside the early-return below on purpose: the two sheets
    // have separate ids, and this one must be present even on a
    // second construction where this view's own sheet already is.
    ensureOverlayStyles(doc);

    if (!doc || doc.getElementById(STYLE_ID)) {
        return false;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

    return true;

}

/**
 * How the player's tournament state reads on the overlay.
 *
 * Display only. Every one of these is DERIVED SERVER-SIDE and
 * arrives on the session snapshot; this map decides how to say
 * them, never which one is true.
 */
export const OVERLAY_STATE_TEXT = Object.freeze({
    REGISTER: "Not entered",
    ENTERED: "Entered — waiting for players",
    FULL: "Field complete — drawing the bracket",
    WAITING: "In the draw — waiting for your next match",
    MATCH_READY: "Your match is ready",
    PLAYING: "Your match is under way",
    FINAL: "You are in the final",
    ELIMINATED: "Knocked out",
    CHAMPION: "Champion",
    FINISHED: "Knockout finished"
});

export default class TournamentOverlay {

    /**
     * @param {object} [options]
     * @param {Function} [options.onClose] - told when it closes
     * @param {object} [options.authClient] - to highlight "me"
     * @param {Document} [options.document] - injected for tests
     */
    constructor(options = {}) {

        const doc = options.document ||
            (typeof document !== "undefined" ? document : null);

        this.doc = doc;
        this.onClose = options.onClose || null;

        // Only ever read to decide which bracket node to outline.
        // Never used to decide what the player may do - this
        // overlay lets them do nothing.
        this.authClient = options.authClient || null;

        this.open = false;

        // The last snapshot drawn. A copy of what the session
        // said, kept so the board can be redrawn on a live update
        // without asking anybody for anything.
        this.snapshot = null;

        if (!doc) {
            this.element = null;
            return;
        }

        ensureStyle(doc);

        this._build();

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

        const el = (t, c, x) => this._el(t, c, x);

        // Shared class FIRST, view class second - the same order
        // _applyVisibility rebuilds them in, so the two can never
        // disagree about which is which.
        this.element = el("div", "p3d-scrim p3d-tover");

        this.card = el("div", "p3d-panel p3d-tover__card");

        const head = el("div", "p3d-tover__head");

        const titleWrap = el("div");

        this.titleEl = el("div", "p3d-tover__title", "KNOCKOUT");
        this.stateEl = el("div", "p3d-tover__state", "");

        titleWrap.append(this.titleEl, this.stateEl);

        this.closeButton = el("button", "p3d-tover__close", "CLOSE");
        this.closeButton.type = "button";

        this.closeButton.addEventListener("click", () => this.close());

        head.append(titleWrap, this.closeButton);

        this.bracketView = new TournamentBracket({
            document: this.doc
        });

        this.card.append(head, this.bracketView.element);

        // Click-outside. Bound to the backdrop rather than the
        // document so it cannot fire for a click on the table -
        // the backdrop only receives events while the overlay is
        // open, because a closed overlay is pointer-events: none.
        this.element.addEventListener("click", (event) => {

            if (event && event.target === this.element) {
                this.close();
            }

        });

        this.element.appendChild(this.card);

    }

    /** Same contract as every other overlay in this folder. */
    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /**
     * Shows the board for a session snapshot.
     *
     * Takes the snapshot as an ARGUMENT rather than holding a
     * session, which is what makes it structurally impossible for
     * this file to refresh, subscribe or enter a match. The caller
     * reads the one session that already exists; no second source
     * of tournament state is created here.
     *
     * Idempotent. Opening an already-open overlay redraws it
     * rather than stacking a second one.
     *
     * @param {object} [snapshot] - from TournamentSession.snapshot()
     * @returns {boolean} whether it is now open
     */
    show(snapshot = null) {

        if (!this.element) {
            return false;
        }

        this.open = true;

        this._applyVisibility();

        this.update(snapshot);

        return true;

    }

    /**
     * Redraws from a newer snapshot.
     *
     * Called when the bracket moves while the board is open. It
     * asks nothing of the network: the session has already
     * refetched - that is what produced the new snapshot - so this
     * only re-reads what is in hand. There is no polling here and
     * no subscription of its own.
     *
     * @param {object} [snapshot]
     * @returns {boolean} whether anything was drawn
     */
    update(snapshot = null) {

        if (!this.element) {
            return false;
        }

        if (snapshot) {
            this.snapshot = snapshot;
        }

        const snap = this.snapshot;

        if (!snap) {

            this.titleEl.textContent = "KNOCKOUT";
            this.stateEl.textContent = "";

            this.bracketView.render({
                emptyText: "No knockout is being played."
            });

            return true;

        }

        const name = snap.tournament && snap.tournament.name
            ? snap.tournament.name
            : "KNOCKOUT";

        this.titleEl.textContent = String(name).toUpperCase();

        // The session's state, said in words. Unknown states fall
        // back to nothing rather than to the raw code - a state
        // machine value is not something to show a player.
        this.stateEl.textContent =
            OVERLAY_STATE_TEXT[snap.state] || "";

        this.bracketView.render({
            bracket: snap.bracket,
            players: snap.players,
            userId: this._myUserId()
        });

        return true;

    }

    _myUserId() {

        if (!this.authClient) {
            return null;
        }

        const user = this.authClient.user ||
            this.authClient.currentUser;

        return user ? user.id : (this.authClient.userId || null);

    }

    /**
     * Hides the board and returns the player to their game.
     *
     * Hiding only. Nothing is torn down, nothing is unsubscribed
     * and no navigation happens - the match underneath was never
     * left, so there is nothing to go back to.
     *
     * Idempotent, so a CLOSE click, an Escape and a click-outside
     * arriving together still close it once.
     *
     * @returns {boolean} whether this call did the closing
     */
    close() {

        if (!this.element || !this.open) {
            return false;
        }

        this.open = false;

        this._applyVisibility();

        if (typeof this.onClose === "function") {
            this.onClose();
        }

        return true;

    }

    /**
     * Visibility is a className rewrite rather than a classList
     * toggle, matching every other overlay in this folder - and
     * meaning the modifier can never appear twice however many
     * times it is applied.
     */
    _applyVisibility() {

        // ---- CP171: THE SHARED CLASSES ARE REBUILT TOO ----
        //
        // This is a className REWRITE, not a classList toggle -
        // deliberately, per the note above. That means every
        // class the element should carry has to appear in both
        // branches: anything omitted here is silently dropped the
        // first time the board opens or closes.
        //
        // .p3d-scrim carries pointer-events: none, so losing it
        // would leave an invisible board able to swallow a shot.
        // .p3d-scrim--show is what restores pointer-events when
        // the board is actually on screen.
        this.element.className = this.open
            ? "p3d-scrim p3d-scrim--show p3d-tover p3d-tover--show"
            : "p3d-scrim p3d-tover";

    }

    /** True while the board is on screen. */
    isOpen() {
        return this.open === true;
    }

    /**
     * Escape, from a keydown the caller owns.
     *
     * The overlay does not bind a document listener itself: it is
     * built once and lives for the whole session, and a listener
     * that outlives every match is how a key handler ends up
     * firing during a game it knows nothing about. The caller
     * binds one and forwards.
     *
     * @param {object} event
     * @returns {boolean} whether the key closed it
     */
    handleKeydown(event) {

        if (!this.open || !event) {
            return false;
        }

        if (event.key !== "Escape" && event.key !== "Esc") {
            return false;
        }

        return this.close();

    }

}
