import { formatUsdt } from "../../shared/money.js";
import { maskUsername } from "../../../shared/identity/maskUsername.js";

import { roundLabel } from "./TournamentBracket.js";

import { ensureOverlayStyles } from "./overlayPrimitive.js";

// ============================================================
// TOURNAMENT MATCH RESULT - the moment a bracket match ends
// ============================================================
//
// Before this, finishing a bracket match swapped the screen to a
// bracket and said nothing. Winning a quarter-final and being
// knocked out of one looked almost identical: a board appeared,
// and one line of small text differed. The rating and XP the
// player had just earned - computed, committed and broadcast by
// the server - were thrown away unread.
//
// This is the card that says what happened.
//
// ---- WHY NOT MatchResultView ----
// That card is about MONEY: stake, pot, prize. A bracket match is
// zero-fee - the entry fee was escrowed at registration, and the
// match itself moves nothing - so showing its grid would report a
// 0 USDT pot and a stake of nothing. True, and useless, and
// easily read as "you were paid nothing" when the truth is "this
// match was never about a pot".
//
// So this card never renders a pot or a stake. The only money it
// will ever show is a prize the SERVER says this player was
// actually paid, and only once the tournament has finished.
//
// ---- A LAYER, NOT A VIEW ----
// Same reasoning as the in-match bracket overlay: ViewState is a
// one-of-N switch and there is no free VIEW to take. This sits
// over the tournament detail screen, so dismissing it reveals the
// bracket underneath rather than navigating to it.
//
// ---- IT DECIDES NOTHING ----
// The winner is the server's `winnerId`. The player's standing is
// the server's `you.status`. The prize is the server's payout
// row. The round is read from the persisted bracket. Nothing here
// is computed, and there is no prize split in this file.

const STYLE_ID = "pool3d-tournament-result-style";

const CSS = `
/* ---- CP172: THE SHARED HALF COMES FROM .p3d-scrim ----
 *
 * Layout and visibility mechanics - position, inset, grid,
 * place-items, opacity, pointer-events, and the --show pair -
 * are identical across all four overlays and now live in
 * overlayPrimitive.js. The element carries both classes, so
 * every selector that matched .p3d-tres before still matches.
 *
 * What stays is this view's own. The z-index of 45 sits between
 * the tournament board at 40 and the join dialog at 60: a result
 * must cover the board, and a join confirmation must cover a
 * result. Three independent decisions, not one shared value. */
.p3d-tres {
    background: rgba(6, 8, 10, 0.72);
    transition: opacity 200ms ease;
    z-index: 45;
}

/* ---- CP172: THE CARD ----
 *
 * overflow-y, overflow-x, the border AND the box-shadow are all
 * shared and now come from .p3d-panel.
 *
 * The shadow is the one worth noting. TournamentJoinDialog kept
 * its own because it uses 0.65 where the primitive uses 0.6;
 * this card already used exactly 0.6, so moving it changes
 * nothing. The test asserts the rendered value is unchanged
 * rather than trusting that reading.
 *
 * border-radius stays, for the same reason as the other two: the
 * mobile block resets it to 0, and a shared 14px would be an
 * equal-specificity rule racing that override on injection
 * order. */
.p3d-tres__card {
    width: min(460px, 94vw);
    max-height: 90vh;
    padding: clamp(18px, 2.4vw, 30px);
    border-radius: 14px;
    text-align: center;
    background: rgba(20, 15, 12, 0.96);
}

.p3d-tres__eyebrow {
    font: 700 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.16em;
    color: rgba(255, 255, 255, 0.45);
}
.p3d-tres__verdict {
    margin-top: 6px;
    font: 800 clamp(22px, 3vw, 34px)/1.1 system-ui, sans-serif;
    letter-spacing: 0.08em;
}
.p3d-tres__verdict--win { color: #f0d79a;
    text-shadow: 0 2px 18px rgba(240,215,154,.35); }
.p3d-tres__verdict--loss { color: #ff7a7a; }
.p3d-tres__verdict--champion { color: #f0d79a; }

.p3d-tres__vs {
    margin-top: 8px;
    font: 600 clamp(11px, 1vw, 13px)/1.5 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.72);
    overflow-wrap: anywhere;
}
.p3d-tres__next {
    margin-top: 12px;
    padding: 12px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.09);
    overflow-wrap: anywhere;
}
.p3d-tres__next-title {
    font: 800 clamp(11px, 1.1vw, 14px)/1.3 system-ui, sans-serif;
    letter-spacing: 0.1em;
    color: #f0d79a;
}
.p3d-tres__next-round {
    margin-top: 4px;
    font: 700 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.14em;
    color: rgba(255, 255, 255, 0.5);
}
.p3d-tres__next-line {
    margin-top: 4px;
    font: 600 clamp(11px, 1vw, 13px)/1.5 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.82);
    overflow-wrap: anywhere;
}

/* The states read differently at a glance, without relying on
   colour alone - each also carries its own words. */
.p3d-tres__next--ready {
    background: rgba(126, 224, 160, 0.1);
    border-color: rgba(126, 224, 160, 0.4);
}
.p3d-tres__next--ready .p3d-tres__next-title { color: #7ee0a0; }
.p3d-tres__next--eliminated {
    background: rgba(255, 138, 114, 0.08);
    border-color: rgba(255, 138, 114, 0.3);
}
.p3d-tres__next--eliminated .p3d-tres__next-title {
    color: #ff7a7a;
}
.p3d-tres__next--champion {
    background: rgba(233, 200, 119, 0.12);
    border-color: rgba(233, 200, 119, 0.45);
}

.p3d-tres__prize {
    margin-top: 12px;
    padding: 12px;
    border-radius: 10px;
    background: rgba(233, 200, 119, 0.1);
    border: 1px solid rgba(233, 200, 119, 0.35);
}
.p3d-tres__prize-label {
    font: 700 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.14em;
    color: rgba(255, 255, 255, 0.55);
}
.p3d-tres__prize-value {
    margin-top: 3px;
    font: 800 clamp(16px, 2vw, 22px)/1.2 system-ui, sans-serif;
    color: #f0d79a;
}

.p3d-tres__grid {
    margin-top: 14px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
}
.p3d-tres__cell {
    padding: 9px 10px;
    border-radius: 9px;
    background: rgba(255, 255, 255, 0.04);
    min-width: 0;
}
.p3d-tres__label {
    font: 700 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.12em;
    color: rgba(255, 255, 255, 0.45);
}
.p3d-tres__value {
    margin-top: 2px;
    font: 700 clamp(12px, 1.2vw, 15px)/1.2 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.9);
    overflow-wrap: anywhere;
}
.p3d-tres__value--up { color: #7ee0a0; }
.p3d-tres__value--down { color: #ff7a7a; }

.p3d-tres__rating {
    margin-top: 12px;
    font: 700 clamp(11px, 1vw, 13px)/1.6 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.85);
}
.p3d-tres__delta { font-size: 11px; }

.p3d-tres__bar {
    margin-top: 10px;
    height: 6px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.1);
    overflow: hidden;
}
.p3d-tres__bar-fill {
    height: 100%;
    background: linear-gradient(90deg, #c4a05c, #f0d79a);
}
.p3d-tres__xpline {
    margin-top: 5px;
    display: flex;
    justify-content: space-between;
    font: 600 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.08em;
    color: rgba(255, 255, 255, 0.5);
}

.p3d-tres__buttons {
    margin-top: 18px;
    display: flex;
    gap: 10px;
    justify-content: center;
    flex-wrap: wrap;
}
.p3d-tres__btn {
    pointer-events: auto;
    cursor: pointer;
    min-height: 44px;
    padding: 8px 18px;
    border-radius: 8px;
    font: 700 clamp(11px,0.85vw,12.5px)/1 system-ui, sans-serif;
    letter-spacing: 0.09em;
    color: #f2ece0;
    background: rgba(92, 64, 38, 0.85);
    border: 1px solid rgba(224, 186, 106, 0.45);
}
.p3d-tres__btn:hover { background: rgba(126, 88, 50, 0.95); }

/* The call to action, when the server says there is one. */
.p3d-tres__btn--primary {
    background: rgba(126, 224, 160, 0.18);
    border-color: rgba(126, 224, 160, 0.55);
    color: #d6ffe6;
}
.p3d-tres__btn--primary:hover {
    background: rgba(126, 224, 160, 0.3);
}

@media (max-width: 720px) {
    .p3d-tres__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 18px 14px calc(18px + env(safe-area-inset-bottom));
    }
    /* Full-width stacked buttons: three side by side on a narrow
       phone would each be too small to hit reliably, and this one
       enters a real-money match. */
    .p3d-tres__buttons { flex-direction: column; }
    .p3d-tres__btn { min-height: 44px; width: 100%; }

    /* ---- CP170, placed LAST on purpose ----
     *
     * See style.css:19-39. 100vh is the iOS layout viewport, and
     * this card carries the progression and the continue action -
     * the two things a player most needs to reach after a
     * tournament match.
     *
     * At the END of the block for the same reason as the join
     * dialog: L2/L3 assert the stacking and 44px rules appear
     * close to the breakpoint, and inserting eight lines above
     * them pushed both out of range. */
    @supports (max-height: 100dvh) {
        .p3d-tres__card { max-height: 100dvh; }
    }
}
/* Step 328 Batch C: rounded green-black sheet, lime primary;
   capped width at every size. */
.p3d-tres__card { width:min(460px, 94vw); border-radius:18px;
    background:linear-gradient(180deg,#161f16,#0d120d);
    border:1px solid rgba(198,255,90,.28); padding:18px;
    max-height:calc(100dvh - 32px); }
.p3d-tres__btn { min-height:48px; border-radius:12px;
    font-size:13px; background:#20291a; color:#eef1e8;
    border:1px solid rgba(237,239,232,.18); }
.p3d-tres__btn:hover { background:#28351f; }
.p3d-tres__btn--primary { background:#c6ff5a; color:#0b0f05;
    border-color:#c6ff5a; }
.p3d-tres__btn--primary:hover { background:#d4ff85; }
@media (max-width:720px) {
    .p3d-tres__card { width:min(460px, 94vw); border-radius:18px;
        padding:16px 14px calc(16px + env(safe-area-inset-bottom)); }
}

/* Step 340 KoResult (FinalKoResultP/L): no chrome in design;
   centred sheet r20, kv card, primary 50px + secondary 44px
   stacked pinned in sheet foot, clear of fold/dock. Labels
   kept (VIEW BRACKET / RETURN TO LOBBY product). */
.p3d-tres__card{width:min(358px,calc(100vw - 32px));
  border-radius:20px;padding:19px;
  max-height:calc(100dvh - 32px);overflow-y:auto;
  animation:s340rise .3s ease both}
.p3d-tres__buttons{display:flex;flex-direction:column;gap:12px;
  position:sticky;bottom:0;padding-top:10px;
  background:linear-gradient(180deg,transparent,#0d120d 35%)}
.p3d-tres__btn{min-height:44px;border-radius:14px;width:100%}
.p3d-tres__btn--primary{min-height:50px}
.p3d-tres__btn:active{transform:scale(.97)}
@keyframes s340rise{from{opacity:0;transform:translateY(10px)}
  to{opacity:1;transform:none}}
@media (min-width:700px){
  .p3d-tres__card{width:min(620px,calc(100vw - 48px))}
}
@media (orientation:landscape) and (max-height:560px){
 .p3d-tres__card{padding:12px 18px}
 .p3d-tres__verdict{font-size:32px!important}
 .p3d-tres__buttons{gap:8px;padding-top:6px}
 .p3d-tres__btn{min-height:42px}
 .p3d-tres__btn--primary{min-height:46px}
}
@media (prefers-reduced-motion:reduce){
  .p3d-tres__card{animation:none!important}
  .p3d-tres__btn{transition:none!important}}
/* Step353 batch7 (FinalKoResultP/L): eyebrow, verdict,
   beat/next line, paid/pot/rating rows card. */
.p3d-tres__eyebrow{font:700 11px/1.3 "Barlow",sans-serif;letter-spacing:.1em;color:#A9B2A2;text-transform:uppercase;text-align:center}
.p3d-tres__verdict{font:italic 800 40px/1.05 "Barlow Condensed",sans-serif;text-align:center;text-transform:uppercase}
.p3d-tres__rows{display:flex;flex-direction:column;border:1px solid #283528;border-radius:16px;padding:6px 14px;background:#0d120d}
.p3d-tres__row{display:flex;justify-content:space-between;gap:14px;align-items:center;min-height:32px;font-size:14px}
.p3d-tres__row+.p3d-tres__row{border-top:1px solid #222e22}
.p3d-tres__row>span{flex:0 0 36%}.p3d-tres__row b{text-align:right;flex:1;min-width:0}
.p3d-tres__notify{font-size:13px;color:#A9B2A2;text-align:center}

`;

function ensureStyle(doc) {

    // ---- CP172: THE PRIMITIVE GOES IN FIRST ----
    //
    // .p3d-scrim and .p3d-tres have identical specificity, so on
    // any property both declare the LATER sheet wins. Injecting
    // the shared one first is what lets this view keep its own
    // border-radius over the mobile reset. No !important needed.
    //
    // Outside the early return on purpose: the two sheets have
    // separate ids, and the shared one must be present even on a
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
 * The gate: is this a settled TOURNAMENT match result?
 *
 * Deliberately narrower than MatchResultView.accepts(). A payload
 * without the server's TOURNAMENT_ADVANCE status belongs to the
 * 1v1 card, and this one refuses it rather than drawing a
 * bracket card over an ordinary paid match.
 *
 * @param {object} payload - a pool:gameOver payload
 * @returns {boolean}
 */
export function acceptsTournamentResult(payload) {

    return Boolean(
        payload &&
        payload.settled === true &&
        payload.status === "TOURNAMENT_ADVANCE" &&
        payload.matchId &&
        payload.winnerId
    );

}

const signed = (n) =>
    Number.isFinite(n) ? (n > 0 ? `+${n}` : String(n)) : null;

/** Ordinals for the placings a bracket can actually pay. */
const PLACING_TEXT = Object.freeze({
    1: "1st place",
    2: "2nd place",
    3: "3rd place",
    4: "4th place"
});

/** What happens next, once the server has said what happened. */
export const NEXT_TEXT = Object.freeze({
    MATCH_READY: "Your next match is ready.",
    FINAL: "You are through to the final.",
    WAITING: "You are through. Waiting for your next opponent.",
    ELIMINATED: "You are out of this knockout.",
    CHAMPION: "You won the knockout.",
    FINISHED: "The knockout has finished."
});

/**
 * The four things a player can be, after a bracket match.
 *
 * READY      - the SERVER has a playable match for them
 * ADVANCED   - through, next opponent not yet decided
 * ELIMINATED - knocked out
 * CHAMPION   - won the whole thing
 *
 * Not a second state machine. Every one of these is read off the
 * session's existing TOURNAMENT_STATE plus the server's myMatch;
 * this enum only names which HEADLINE to draw.
 */
export const PROGRESSION = Object.freeze({
    READY: "READY",
    ADVANCED: "ADVANCED",
    ELIMINATED: "ELIMINATED",
    CHAMPION: "CHAMPION",
    NONE: "NONE"
});

export const PROGRESSION_TITLE = Object.freeze({
    READY: "NEXT MATCH READY",
    ADVANCED: "YOU'RE THROUGH!",
    ELIMINATED: "KNOCKOUT OVER",
    CHAMPION: "\u{1F3C6} TOURNAMENT CHAMPION"
});

export default class TournamentResultView {

    /**
     * @param {object} [options]
     * @param {object} [options.authClient] - to identify "me"
     * @param {Function} [options.onViewBracket] - dismiss handler
     * @param {Function} [options.onReturnToLobby]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const doc = options.document ||
            (typeof document !== "undefined" ? document : null);

        this.doc = doc;
        this.authClient = options.authClient || null;
        this.onViewBracket = options.onViewBracket || null;
        this.onReturnToLobby = options.onReturnToLobby || null;

        // Handed the SERVER's match id. Wired by main3d to the
        // existing tournament entry path; this file starts nothing.
        this.onPlayNextMatch = options.onPlayNextMatch || null;

        this.open = false;

        // The settled gameOver payload, and the tournament
        // snapshot that explains it. Both are the server's.
        this.payload = null;
        this.snapshot = null;

        this.won = false;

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

        // Shared class first, view class second - the same order
        // _applyVisibility rebuilds them in.
        this.element = el("div", "p3d-scrim p3d-tres");
        this.element.setAttribute?.("role", "dialog");
        this.element.setAttribute?.("aria-modal", "true");
        this.element.setAttribute?.(
            "aria-label", "Knockout match result");

        // Step441B: modal trap. show() left focus on BODY and
        // Tab walked EXIT/rotate/phrases/power/spin/fine/ZOOM
        // behind the scrim (same class as Step440B spectator).
        // Tab cycles the card's own buttons; Escape closes
        // here so the HUD leave sheet cannot open behind it.
        this.element.addEventListener?.("keydown", (event) => {
            if (!this.open || !event) return;
            if (event.key === "Escape" || event.key === "Esc") {
                event.preventDefault?.();
                event.stopPropagation?.();
                this.close();
                return;
            }
            if (event.key !== "Tab") return;
            const btns = this._cardButtons();
            if (!btns.length) return;
            event.preventDefault?.();
            const i = btns.indexOf(this.doc?.activeElement);
            const next = event.shiftKey
                ? btns[(i <= 0 ? btns.length : i) - 1]
                : btns[(i + 1) % btns.length];
            next.focus?.();
        });

        // Step443B: that trap is element-scoped - a backdrop
        // click drops focus to BODY, and Escape then fell
        // through to the HUD document listener and stacked
        // the Leave sheet over this aria-modal card (probe
        // P+L). Capture-phase document guard, same pattern
        // as EmoteBar Step433B / spin Step442B: while open,
        // Escape closes and Tab cycles the card wherever
        // focus sits.
        this._onModalKey = (event) => {
            if (!this.open || !event) return;
            if (event.key === "Escape" || event.key === "Esc") {
                event.preventDefault?.();
                event.stopPropagation?.();
                this.close();
                return;
            }
            if (event.key !== "Tab") return;
            const btns = this._cardButtons();
            if (!btns.length) return;
            event.preventDefault?.();
            event.stopPropagation?.();
            const i = btns.indexOf(this.doc?.activeElement);
            const next = event.shiftKey
                ? btns[(i <= 0 ? btns.length : i) - 1]
                : btns[(i + 1) % btns.length];
            next.focus?.();
        };
        this.doc.addEventListener?.(
            "keydown", this._onModalKey, true);

        this.card = el("div", "p3d-panel p3d-tres__card");

        this.bodyEl = el("div", "p3d-tres__body");

        this.card.appendChild(this.bodyEl);

        this.element.appendChild(this.card);

    }

    _cardButtons() {
        return [this.playButton, this.bracketButton,
            this.lobbyButton].filter((b) => b && !b.disabled);
    }

    _focusPrimary() {
        const btns = this._cardButtons();
        (btns[0] || this.bracketButton)?.focus?.();
    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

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
     * Shows the result of a bracket match.
     *
     * @param {object} payload - the settled pool:gameOver payload
     * @param {object} [snapshot] - TournamentSession.snapshot()
     * @returns {boolean} false when the payload is not a settled
     *   tournament result, in which case nothing is drawn.
     */
    show(payload, snapshot = null) {

        if (!this.element || !acceptsTournamentResult(payload)) {
            return false;
        }

        this.payload = payload;

        if (snapshot) {
            this.snapshot = snapshot;
        }

        const myId = this._myUserId();

        // The SERVER's winner. Never read from the bracket, which
        // may not have been refetched yet when this arrives.
        this.won = Boolean(myId) && payload.winnerId === myId;

        this.open = true;

        this._applyVisibility();

        this._render();

        this._focusPrimary();

        return true;

    }

    /**
     * A newer tournament snapshot arrived while the card was up.
     *
     * This is what makes the two orderings work. Winning the final
     * produces a TOURNAMENT_ADVANCE and a tournament:finished with
     * no guaranteed order:
     *
     *   advance then finished - the card is already up saying
     *     VICTORY, and this upgrades it to CHAMPION in place.
     *   finished then advance - the snapshot already says
     *     CHAMPION, and show() renders it that way first time.
     *
     * Either way there is one card, and it ends up saying the same
     * thing. Nothing is queued and no second card is created.
     *
     * @param {object} snapshot
     * @returns {boolean} whether the card was redrawn
     */
    applySnapshot(snapshot) {

        if (!snapshot) {
            return false;
        }

        this.snapshot = snapshot;

        if (!this.open || !this.payload) {
            return false;
        }

        this._render();

        // Re-render replaced the buttons; restore focus into
        // the card instead of dropping it to BODY.
        this._focusPrimary();

        return true;

    }

    /** True when the server says this player won the whole thing. */
    get isChampion() {

        const snap = this.snapshot;

        if (!snap) {
            return false;
        }

        // you.status is written by finalisation, in the same
        // transaction that paid. It is the authoritative answer to
        // "did I win it" - the bracket's championId only says who
        // won, which is the same question asked less directly.
        if (snap.you && snap.you.status === "CHAMPION") {
            return true;
        }

        return Boolean(
            snap.championId &&
            snap.championId === this._myUserId());

    }

    /**
     * The round this match was played in.
     *
     * Read from the persisted bracket by matching the id the
     * SERVER settled. Returns null rather than guessing when the
     * bracket has not arrived or does not contain the match.
     */
    _roundName() {

        const snap = this.snapshot;

        if (!snap || !snap.bracket ||
            !Array.isArray(snap.bracket.matches)) {
            return null;
        }

        const me = this._myUserId();

        // The bracket node is matched by the players the server
        // put in it, because a bracket node id and a match id are
        // different things and only some payloads carry both.
        const node = snap.bracket.matches.find(
            (m) => m.matchId === this.payload.matchId) ||
            snap.bracket.matches.find(
                (m) => !m.resolved &&
                    (m.playerA === me || m.playerB === me)) ||
            null;

        if (!node || !Number.isFinite(Number(node.round))) {
            return null;
        }

        const total = snap.bracket.rounds
            ? Number(snap.bracket.rounds)
            : null;

        if (!total) {
            return null;
        }

        return roundLabel(Number(node.round), total);

    }

    /**
     * The opponent's name, from the server's roster, masked
     * (decision 12): this card is the match's own surface, so
     * the opponent the player just faced stays first-three-
     * plus-"###" here. The bracket roster itself is a public
     * list and keeps full names.
     */
    _opponentName() {

        const snap = this.snapshot;
        const me = this._myUserId();

        if (!snap || !Array.isArray(snap.players) || !me) {
            return null;
        }

        // The progression payload names both players and is the
        // most direct source when it is present.
        const prog = this.payload.progression;

        if (prog) {

            const theirs = this.won ? prog.loser : prog.winner;

            if (theirs && theirs.username) {
                return maskUsername(theirs.username) || null;
            }

        }

        if (!snap.bracket ||
            !Array.isArray(snap.bracket.matches)) {
            return null;
        }

        const node = snap.bracket.matches.find(
            (m) => m.playerA === me || m.playerB === me);

        if (!node) {
            return null;
        }

        const otherId = node.playerA === me
            ? node.playerB
            : node.playerA;

        const player = snap.players.find(
            (p) => p.userId === otherId);

        return player
            ? (maskUsername(player.username) || null)
            : null;

    }

    /** This player's own payout row, if the server paid them. */
    _myPrize() {

        const snap = this.snapshot;
        const me = this._myUserId();

        if (!snap || !Array.isArray(snap.payouts) || !me) {
            return null;
        }

        return snap.payouts.find((p) => p.playerId === me) || null;

    }

    _render() {

        const el = (t, c, x) => this._el(t, c, x);

        this.bodyEl.replaceChildren();

        const p = this.payload;
        const snap0 = this.snapshot;

        const champion = this.isChampion;

        const tourney = snap0 && snap0.tournament
            ? snap0.tournament : null;
        const venueName = tourney &&
            (tourney.venue || tourney.name)
            ? String(tourney.venue || tourney.name) : null;
        this.bodyEl.appendChild(el(
            "div", "p3d-tres__eyebrow",
            [venueName, "KNOCKOUT", this._roundName()]
                .filter(Boolean).join(" \u00b7 ") ||
            "KNOCKOUT MATCH"));

        // ---- the verdict ----
        //
        // CHAMPION outranks VICTORY: a player who has just won the
        // final should be told they won the tournament, not that
        // they won a match.
        const phase0 = this.progression;
        const verdict = champion
            ? "CHAMPION"
            : (this.won &&
                (phase0 === PROGRESSION.ADVANCED ||
                    phase0 === PROGRESSION.READY)
                ? "YOU\u2019RE THROUGH"
                : this.won ? "VICTORY"
                : phase0 === PROGRESSION.ELIMINATED
                    ? "KNOCKED OUT" : "DEFEAT");

        const tone = champion
            ? "champion"
            : (this.won ? "win" : "loss");

        this.verdictEl = el(
            "div",
            `p3d-tres__verdict p3d-tres__verdict--${tone}`,
            verdict
        );

        this.bodyEl.appendChild(this.verdictEl);

        const opponent = this._opponentName();

        if (opponent) {

            this.opponentEl = el(
                "div", "p3d-tres__vs", `vs ${opponent}`);

            this.bodyEl.appendChild(this.opponentEl);

        }

        // ---- what happens next ----
        this._renderProgressionState();

        // ---- the player's OWN prize ----
        //
        // Only ever their own row, and only what the server paid.
        // No pot, no stake, and no share of anybody else's - a
        // bracket match moves no money, so a money grid here would
        // be a zero dressed up as a result.
        const prize = this._myPrize();

        if (prize && Number.isFinite(prize.amount) &&
            prize.amount > 0) {

            const wrap = el("div", "p3d-tres__prize");

            // The placing when the server sent one. Absent on a
            // replayed finalisation, where the ledger has the
            // money but not the placing - so the amount is shown
            // without one rather than with a guessed one.
            const placing = Number.isFinite(prize.placement)
                ? (PLACING_TEXT[prize.placement] ||
                    `Place ${prize.placement}`)
                : null;

            wrap.appendChild(el(
                "div", "p3d-tres__prize-label",
                placing ? `PRIZE — ${placing.toUpperCase()}`
                    : "PRIZE"));

            this.prizeEl = el(
                "div", "p3d-tres__prize-value",
                formatUsdt(prize.amount));

            wrap.appendChild(this.prizeEl);

            this.bodyEl.appendChild(wrap);

        }

        this._renderKoRows(prize);
        this._renderProgression();

        this.bodyEl.appendChild(this._buildButtons());

    }

    /** Design rows: paid this round / winner gets / rating.
     *  Every figure is the server's; absent figures omit
     *  their row rather than printing a guess. */
    _renderKoRows(prize) {
        const el = (t, c, x) => this._el(t, c, x);
        const snap = this.snapshot;
        const phase = this.progression;
        const rows = [];
        if (prize && Number.isFinite(prize.amount) &&
                prize.amount > 0) {
            rows.push(["Paid this round",
                formatUsdt(prize.amount, { fixed2: true })]);
        } else if (phase === PROGRESSION.ADVANCED ||
                phase === PROGRESSION.READY) {
            rows.push(["Paid this round",
                "0.00, the pot is paid after the final"]);
        }
        const pool = snap && snap.tournament
            ? snap.tournament.prizePoolUnits : null;
        if (Number.isFinite(pool) && pool > 0 &&
                !this.isChampion) {
            rows.push(["Winner of the knockout gets",
                formatUsdt(pool, { fixed2: true })]);
        }
        const prog = this.payload.progression;
        const mine = prog
            ? (this.won ? prog.winner : prog.loser) : null;
        if (mine && Number.isFinite(mine.ratingBefore) &&
                Number.isFinite(mine.rating)) {
            const delta = Number.isFinite(mine.ratingDelta)
                ? mine.ratingDelta
                : mine.rating - mine.ratingBefore;
            this.ratingEl = el("b", null,
                `${mine.ratingBefore.toLocaleString("en-US")} ` +
                `\u2192 ${mine.rating.toLocaleString("en-US")} ` +
                `(${signed(delta)})`);
            rows.push(["Rating", this.ratingEl]);
        }
        if (!rows.length) return;
        const card = el("div", "p3d-tres__rows");
        for (const [label, value] of rows) {
            const row = el("div", "p3d-tres__row");
            row.append(el("span", null, label),
                typeof value === "string"
                    ? el("b", null, value) : value);
            card.appendChild(row);
        }
        this.bodyEl.appendChild(card);
        if (phase === PROGRESSION.ADVANCED) {
            const roundName = this._nextRoundName();
            this.bodyEl.appendChild(el("div",
                "p3d-tres__notify",
                `Your ${roundName ? roundName.toLowerCase() : "next match"} ` +
                "opens when both players arrive."));
        }
    }

    /**
     * Where the player now stands in the tournament.
     *
     * ---- READINESS IS THE SERVER'S, ALWAYS ----
     * READY is returned only when the session holds a `myMatch`,
     * which came from GET /my-match and was re-checked there by
     * canPlayMatch against the persisted bracket. The bracket
     * picture is NEVER used to decide this: the shared bracket
     * module says in so many words that a client must not infer
     * "is there a match for me" from how the board looks, and a
     * PLAY button drawn on that inference would be asking to play
     * a match the server has not authorised.
     *
     * The bracket is used only for the weaker question of who the
     * next opponent is, and only to choose between two sentences.
     *
     * @returns {string} a PROGRESSION value
     */
    get progression() {

        if (this.isChampion) {
            return PROGRESSION.CHAMPION;
        }

        const snap = this.snapshot;

        if (!snap) {
            return PROGRESSION.NONE;
        }

        if (snap.state === "ELIMINATED") {
            return PROGRESSION.ELIMINATED;
        }

        // A finished tournament this player did not win. They were
        // knocked out at some point; the bracket says where.
        if (snap.state === "FINISHED") {
            return PROGRESSION.ELIMINATED;
        }

        // The server has a match for them, re-checked. Only this
        // may show a PLAY button.
        if ((snap.state === "MATCH_READY" || snap.state === "FINAL") &&
            snap.myMatch && snap.myMatch.matchId) {
            return PROGRESSION.READY;
        }

        if (snap.state === "WAITING" || snap.state === "FULL") {
            return PROGRESSION.ADVANCED;
        }

        return PROGRESSION.NONE;

    }

    /** The round the player's NEXT match is in, named. */
    _nextRoundName() {

        const snap = this.snapshot;

        if (!snap || !snap.bracket || !snap.bracket.rounds) {
            return null;
        }

        // myMatch.round is the server's own answer and is
        // preferred. nextRound is the bracket-derived fallback,
        // used only when there is no authorised match yet.
        const round = snap.myMatch &&
            Number.isFinite(Number(snap.myMatch.round))
            ? Number(snap.myMatch.round)
            : snap.nextRound;

        if (!Number.isFinite(Number(round))) {
            return null;
        }

        return roundLabel(Number(round), Number(snap.bracket.rounds));

    }

    /**
     * The headline block: advanced, ready, out, or champion.
     *
     * Every branch renders only what the server has actually said.
     * An unknown opponent stays unknown - there is no placeholder
     * name, and nothing counts down, because the backend provides
     * no deadline to count down to.
     */
    _renderProgressionState() {

        const el = (t, c, x) => this._el(t, c, x);

        const phase = this.progression;

        if (phase === PROGRESSION.NONE) {
            return false;
        }

        const wrap = el("div", `p3d-tres__next p3d-tres__next--${
            phase.toLowerCase()}`);

        wrap.appendChild(el(
            "div", "p3d-tres__next-title",
            PROGRESSION_TITLE[phase]));

        const snap = this.snapshot;

        const roundName = this._nextRoundName();

        if (phase === PROGRESSION.CHAMPION) {

            const name = snap
                ? (this._nameFor(this._myUserId()) || "You")
                : "You";

            wrap.appendChild(el(
                "div", "p3d-tres__next-line", name));

        } else if (phase === PROGRESSION.ELIMINATED) {

            // Where they went out, from the bracket the server
            // persisted. No placement is claimed - the server only
            // computes placings for the placings it PAYS, and a
            // guessed finish position would be worse than none.
            const out = this._eliminatedRoundName();

            wrap.appendChild(el(
                "div", "p3d-tres__next-line",
                out ? `Eliminated in ${out}` : "You are out."));

        } else if (phase === PROGRESSION.READY) {

            if (roundName) {
                wrap.appendChild(el(
                    "div", "p3d-tres__next-round", roundName));
            }

            // The next opponent, masked like the one just faced
            // (decision 12) - this card is match flow, not the
            // public bracket roster.
            const opponent = snap
                ? (maskUsername(snap.nextOpponentName) || null)
                : null;

            if (opponent) {
                wrap.appendChild(el(
                    "div", "p3d-tres__next-line", `vs ${opponent}`));
            }

        } else if (phase === PROGRESSION.ADVANCED) {

            if (roundName) {
                wrap.appendChild(el(
                    "div", "p3d-tres__next-round", roundName));
            }

            const opponent = snap
                ? (maskUsername(snap.nextOpponentName) || null)
                : null;

            const beaten = this._opponentName();
            const nextRound = roundName
                ? `the ${roundName.toLowerCase()}` : "the next round";
            wrap.appendChild(el(
                "div", "p3d-tres__next-line",
                (beaten ? `You beat ${beaten}. ` : "") +
                (opponent
                    ? `Next: ${nextRound} against ${opponent}.`
                    : `Next: ${nextRound} - opponent ` +
                        "not decided yet.")));

        }

        this.nextEl = wrap;

        this.bodyEl.appendChild(wrap);

        return true;

    }

    /** The round a knocked-out player lost in, if the board says. */
    _eliminatedRoundName() {

        const snap = this.snapshot;
        const me = this._myUserId();

        if (!snap || !snap.bracket || !snap.bracket.rounds ||
            !Array.isArray(snap.bracket.matches) || !me) {
            return null;
        }

        // The highest round they appear in and did not win. Read,
        // not inferred: `resolved` and the winner are the server's.
        //
        // The persisted bracket stores `winner`; `winnerId` is
        // accepted as a fallback. See TournamentBracket.js for the
        // full reasoning - reading winnerId alone meant this never
        // matched real server data and every knocked-out player
        // got the generic message instead of their round.
        const winnerOf = (n) =>
            (n && n.winner !== undefined && n.winner !== null)
                ? n.winner
                : (n ? n.winnerId : null);

        let lost = null;

        for (const m of snap.bracket.matches) {

            if (!m.resolved ||
                (m.playerA !== me && m.playerB !== me) ||
                winnerOf(m) === me) {
                continue;
            }

            if (!lost || Number(m.round) > Number(lost.round)) {
                lost = m;
            }

        }

        if (!lost) {
            return null;
        }

        return roundLabel(
            Number(lost.round), Number(snap.bracket.rounds));

    }

    _nameFor(userId) {

        const snap = this.snapshot;

        if (!userId || !snap || !Array.isArray(snap.players)) {
            return null;
        }

        const player = snap.players.find(
            (p) => p.userId === userId);

        return player ? player.username : null;

    }

    /**
     * Rating and XP, exactly as the server committed them.
     *
     * A bracket match awards no money but DOES move rating and XP
     * - RankingService runs for it with a zero stake - and until
     * now the client received those numbers and discarded them.
     *
     * One event serves the whole room and carries both players;
     * the correct half is selected by matching the authenticated
     * user id. Nothing is recalculated here.
     */
    _renderProgression() {

        const el = (t, c, x) => this._el(t, c, x);

        const progression = this.payload.progression || null;

        const mine = progression
            ? (this.won ? progression.winner : progression.loser)
            : null;

        if (!mine) {
            return false;
        }

        const grid = el("div", "p3d-tres__grid");

        const cell = (label, value, cellTone) => {

            const box = el("div", "p3d-tres__cell");

            box.appendChild(el("div", "p3d-tres__label", label));

            box.appendChild(el(
                "div",
                "p3d-tres__value" +
                    (cellTone ? ` p3d-tres__value--${cellTone}` : ""),
                String(value)
            ));

            return box;

        };

        // Step421F1: no XP/LEVEL boxes on the knockout
        // result (design rows carry rating/prize).
        if (Number.isFinite(mine.wins)) {
            grid.appendChild(cell("WINS", String(mine.wins)));
        }

        if (Number.isFinite(mine.currentStreak)) {
            grid.appendChild(cell(
                "STREAK", String(mine.currentStreak)));
        }

        if (grid.children.length > 0) {
            this.bodyEl.appendChild(grid);
        }

        // Rating lives in the design rows card
        // (_renderKoRows); not repeated here.

        return true;

    }

    _buildButtons() {

        const el = (t, c, x) => this._el(t, c, x);

        const row = el("div", "p3d-tres__buttons");

        // ---- PLAY NEXT MATCH ----
        //
        // Shown ONLY when progression is READY, which requires the
        // server's own myMatch. It does not start anything itself:
        // it hands the match id to onPlayNextMatch, which main3d
        // wires to TournamentSession.enterMatch() - the SAME path
        // the bracket's PLAY button uses, which re-reads from the
        // server before readying and is re-authorised there.
        //
        // No second matchmaking route, no client-chosen opponent,
        // and no auto-start: the player presses this.
        this.playButton = null;

        const snap = this.snapshot;

        if (this.progression === PROGRESSION.READY &&
            snap && snap.myMatch && snap.myMatch.matchId) {

            this.playButton = el(
                "button", "p3d-tres__btn p3d-tres__btn--primary",
                "PLAY NEXT MATCH");

            this.playButton.type = "button";

            this.playButton.addEventListener("click", () => {

                const matchId = this.snapshot &&
                    this.snapshot.myMatch
                    ? this.snapshot.myMatch.matchId
                    : null;

                if (!matchId) {
                    return;
                }

                this.close();

                if (typeof this.onPlayNextMatch === "function") {
                    this.onPlayNextMatch(matchId);
                }

            });

            row.appendChild(this.playButton);

        }

        // Dismiss, revealing the bracket underneath.
        this.bracketButton = el(
            "button", "p3d-tres__btn" +
            (this.playButton ? "" : " p3d-tres__btn--primary"),
            "OPEN THE BRACKET");

        this.bracketButton.type = "button";

        this.bracketButton.addEventListener("click", () => {
            this.close();
        });

        this.lobbyButton = el(
            "button", "p3d-tres__btn", "HOME");

        this.lobbyButton.type = "button";

        this.lobbyButton.addEventListener("click", () => {

            this.close();

            if (typeof this.onReturnToLobby === "function") {
                this.onReturnToLobby();
            }

        });

        row.append(this.bracketButton, this.lobbyButton);

        return row;

    }

    /**
     * Dismisses the card.
     *
     * Hiding only. It readies nothing, enters nothing and
     * unsubscribes from nothing - the bracket is underneath and
     * was never left.
     *
     * @returns {boolean} whether this call did the closing
     */
    close() {

        if (!this.element || !this.open) {
            return false;
        }

        this.open = false;

        this._applyVisibility();

        // Step443B: Escape-close left focus on the now-hidden
        // OPEN THE BRACKET (probe). Never park focus inside
        // a hidden card.
        try {
            const active = this.doc?.activeElement;
            if (active && this.element?.contains?.(active)) {
                active.blur?.();
            }
        } catch { /* stub */ }

        if (typeof this.onViewBracket === "function") {
            this.onViewBracket();
        }

        return true;

    }

    isOpen() {
        return this.open === true;
    }

    /** Escape, forwarded by whoever owns the key listener. */
    handleKeydown(event) {

        if (!this.open || !event) {
            return false;
        }

        if (event.key !== "Escape" && event.key !== "Esc") {
            return false;
        }

        return this.close();

    }

    _applyVisibility() {

        // ---- CP172: THE SHARED CLASSES ARE REBUILT TOO ----
        //
        // This is a className REWRITE, not a classList toggle, so
        // every class the element should carry must appear in
        // BOTH branches. Anything omitted here is silently
        // dropped the first time the view opens or closes.
        //
        // .p3d-scrim carries pointer-events: none. Losing it
        // would leave an invisible result card intercepting
        // clicks meant for the table underneath it.
        this.element.className = this.open
            ? "p3d-scrim p3d-scrim--show p3d-tres p3d-tres--show"
            : "p3d-scrim p3d-tres";

    }

}
