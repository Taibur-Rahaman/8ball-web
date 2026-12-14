import { formatUsdt } from "../../shared/money.js";
import { maskUsername } from "../../../shared/identity/maskUsername.js";
import { playCoinFlow } from "./CoinFlow.js";
import {
    buildWinningCardModel, winningCardPngBlob, shareWinningCard,
    downloadWinningCard, whatsAppShareUrl, facebookShareUrl
} from "./winningCard.js";

// ============================================================
// MATCH RESULT VIEW
// ============================================================
//
// The card shown after a match the server has declared over.
//
// ---- WHEN IT APPEARS ----
// On a pool:gameOver that is TERMINAL, in one of exactly two
// shapes, and it renders a different card for each.
//
//   settled:true                       the settlement transaction
//                                      committed. The money card:
//                                      stake, prize, rating, XP.
//                                      This is the only state in
//                                      which a figure is a fact
//                                      rather than a prediction.
//
//   settled:false +                    the server decided the
//   settlementPending:true             winner but the settlement
//                                      transaction FAILED. See
//                                      server.js, the catch around
//                                      settlePaidMatch: the escrows
//                                      stay locked and the live
//                                      state is kept for recovery.
//                                      This is terminal - the match
//                                      is over and will not resume -
//                                      so hiding it left the player
//                                      staring at a dead table.
//                                      The PENDING card names the
//                                      winner and states plainly
//                                      that settlement has not been
//                                      confirmed. It shows NO
//                                      figure of any kind, because
//                                      that payload carries none
//                                      and because a number here
//                                      would read as a payout.
//
// It deliberately does NOT appear for:
//
//   the bare {matchId, winnerId}       the first, pre-settlement
//   announce                           announce. Carries neither
//                                      flag, so it is refused: the
//                                      outcome is not yet terminal
//                                      from the server's side.
//   pool:matchVoided                   no winner exists
//   a disconnect or a reconnect        not terminal
//   a cancelled search                 no match happened
//
// accepts() is the single gate and is exported so the test suite
// can assert every one of those cases directly.
//
// ---- THE PENDING CARD IS NOT A SETTLEMENT SURFACE ----
// It reports the absence of a confirmed settlement. It never
// states an amount, never states when settlement will happen,
// and never uses the words paid, credited or withdrawn. If a
// settled pool:gameOver arrives later for the same match, show()
// is called again and the card is replaced in place by the money
// card - the pending state is a waypoint, not a destination.
//
// ---- NOTHING IS CALCULATED HERE ----
// Rating before, rating after, the delta, XP, level and the
// stake all arrive in the payload. This file does no arithmetic
// on any of them beyond choosing a sign to display. If the
// server did not send a figure, the row is omitted rather than
// derived - a result screen that invented a rating change would
// be indistinguishable from one that reported a real one.

const STYLE_ID = "pool3d-result-style";

const CSS = `
.p3d-result { --p3d-gold: #e9c877; }
.p3d-result .p3d-over__card {
    width: min(520px, 94vw);
    max-height: 92vh;
    overflow-y: auto;
    text-align: center;
    padding: clamp(16px, 2.2vw, 30px);
}
.p3d-result__eyebrow {
    font-size: clamp(9px, 0.85vw, 11px);
    letter-spacing: 0.16em;
    opacity: 0.6;
}
.p3d-result__verdict {
    margin-top: 6px;
    font: 800 clamp(26px, 4vw, 44px)/1 system-ui, sans-serif;
    letter-spacing: 0.08em;
}
.p3d-result__verdict--win { color: #8fe3a8; }
.p3d-result__verdict--loss { color: #ff8a72; }
.p3d-result__vs {
    margin-top: 8px;
    font-size: clamp(11px, 1vw, 14px);
    opacity: 0.75;
}
.p3d-result__grid {
    margin-top: clamp(14px, 1.8vw, 22px);
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: clamp(8px, 1vw, 12px);
}
.p3d-result__cell {
    padding: clamp(9px, 1vw, 13px);
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(255, 255, 255, 0.09);
}
.p3d-result__label {
    font-size: clamp(8px, 0.78vw, 10px);
    letter-spacing: 0.1em;
    opacity: 0.6;
}
.p3d-result__value {
    margin-top: 3px;
    font: 800 clamp(15px, 1.7vw, 21px)/1.1 system-ui, sans-serif;
    color: #f0d79a;
}
.p3d-result__value--up { color: #8fe3a8; }
.p3d-result__value--down { color: #ff8a72; }
.p3d-result__rating {
    margin-top: clamp(12px, 1.6vw, 18px);
    font-size: clamp(12px, 1.15vw, 15px);
}
.p3d-result__delta {
    font: 800 clamp(17px, 2vw, 24px)/1.1 system-ui, sans-serif;
    margin-top: 2px;
}
.p3d-bar {
    margin-top: 8px;
    height: 8px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.1);
    overflow: hidden;
}
.p3d-bar__fill {
    height: 100%;
    background: linear-gradient(90deg, #bf9a4e, var(--p3d-gold));
}
.p3d-result__xpline {
    display: flex;
    justify-content: space-between;
    font-size: clamp(9px, 0.82vw, 11px);
    opacity: 0.7;
    margin-top: 5px;
}
.p3d-result__pending {
    margin-top: clamp(12px, 1.6vw, 18px);
    font: 800 clamp(11px, 1.15vw, 14px)/1.2 system-ui, sans-serif;
    letter-spacing: 0.14em;
    color: #f0c674;
}
.p3d-result__pendingnote {
    margin-top: 10px;
    font-size: clamp(11px, 1vw, 13px);
    line-height: 1.55;
    opacity: 0.8;
    text-align: left;
    max-width: 44ch;
    margin-left: auto;
    margin-right: auto;
}
.p3d-result__buttons {
    margin-top: clamp(16px, 2vw, 24px);
    display: flex;
    gap: 10px;
    justify-content: center;
    flex-wrap: wrap;
}
/* The table PLAY AGAIN replays, named above the buttons. */
.p3d-result__table {
    margin-top: clamp(14px, 1.8vw, 20px);
    font-size: clamp(10px, 0.9vw, 12px);
    letter-spacing: 0.14em;
    opacity: 0.62;
}
.p3d-result__table + .p3d-result__buttons { margin-top: 8px; }
/* What CHALLENGE A FRIEND just did: thrown, or the real reason
   it could not be thrown. Empty until the button is tapped. */
.p3d-result__challenge-status {
    margin-top: 10px;
    min-height: 18px;
    font-size: 13px;
    opacity: 0.75;
}
.p3d-result__challenge-status--bad { color: #FF8A7A; opacity: 1; }
.p3d-result__challenge-status--good { color: #C6FF5A; opacity: 1; }
/* §6 winning card share: winner-only, settled-only. */
.p3d-result__share { margin-top: 14px; }
.p3d-result__share-toggle {
    display: flex; gap: 8px; align-items: center;
    justify-content: center; font-size: 13px; opacity: 0.85;
    margin-top: 10px; cursor: pointer;
}
.p3d-result__share-row {
    display: flex; gap: 8px; justify-content: center;
    flex-wrap: wrap; margin-top: 10px;
}
.p3d-result__share-row .p3d-btn { min-height: 44px; }
.p3d-result__share-status {
    margin-top: 8px; min-height: 18px; font-size: 13px; opacity: 0.75;
}
@media (max-width: 900px) {
    .p3d-result .p3d-over__card {
        width: 100vw;
        max-width: 100vw;
        border-radius: 0;
        padding: 16px 12px;
    }
    .p3d-result__buttons .p3d-btn {
        min-height: 44px;
        flex: 1 1 auto;
    }
    /* PLAY AGAIN takes the full width on a phone, the lobby below. */
    .p3d-result__buttons .p3d-result__again {
        flex: 1 1 100%;
        min-height: 52px;
    }
}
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

/**
 * The single gate.
 *
 * Admits a terminal result in either of its two server shapes.
 * The identity requirements are unchanged and apply to both: a
 * card with no match and no winner has nothing to say.
 *
 * @param {object} payload - a pool:gameOver payload
 * @returns {boolean} true for a committed settlement, and for a
 *   terminal result whose settlement the server reported as
 *   pending
 */
export function accepts(payload) {

    // ---- identity, required by BOTH shapes ----
    // Preserved exactly as it was. Nothing below relaxes it.
    if (!payload || !payload.matchId || !payload.winnerId) {
        return false;
    }

    // ---- shape 1: the committed settlement ----
    // Strict === true, so the string "true" and any truthy
    // stand-in are still refused.
    if (payload.settled === true) {
        return true;
    }

    // ---- shape 2: terminal, settlement not confirmed ----
    //
    // settled !== true is written rather than settled === false
    // so this branch can never overlap shape 1, whatever a
    // future emitter sends. settlementPending must be the
    // boolean true: the bare pre-settlement announce carries no
    // such field and stays refused, which is the behaviour the
    // original gate had and which must not change.
    return payload.settled !== true &&
        payload.settlementPending === true;

}

/**
 * True when an ACCEPTED payload is the unsettled shape.
 *
 * Exported so the gate and the renderer cannot drift apart, and
 * so the suite can assert the classification directly rather
 * than inferring it from rendered text.
 *
 * @param {object} payload - an accepted pool:gameOver payload
 * @returns {boolean}
 */
export function isSettlementPending(payload) {

    return accepts(payload) && payload.settled !== true;

}

const signed = (n) =>
    Number.isFinite(n) ? (n > 0 ? `+${n}` : String(n)) : null;

export default class MatchResultView {

    /**
     * @param {object} options
     * @param {object} [options.authClient] - to identify "me"
     * @param {Function} [options.onPlayAgain]
     * @param {Function} [options.playAgainInfo] - () => {table, fee}
     *   or null: what PLAY AGAIN replays, asked each time a card shows
     * @param {Function} [options.onReturnToLobby]
     * @param {Function} [options.onChallengeFriend] - WS6: one-tap
     *   challenge-a-friend from the result screen; called with
     *   the match payload. The app decides where it goes.
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            authClient = null,
            onPlayAgain = null,
            playAgainInfo = null,
            onReturnToLobby = null,
            onChallengeFriend = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.authClient = authClient;
        this.onPlayAgain = onPlayAgain;
        this.playAgainInfoSource = playAgainInfo;
        this.onReturnToLobby = onReturnToLobby;
        this.onChallengeFriend = onChallengeFriend;
        this.onChallengeFriend = onChallengeFriend;
        this.doc = doc;

        // REPORT THIS MATCH (2026-12-08). { reportMatch(matchId,
        // reason), reasons: [{id, label}], canReport(matchId) }, or
        // null for no link at all. The view sends a match id and a
        // reason and shows what came back; the server decides who
        // was seated and who is reported.
        this.reportClient = options.reportClient || null;
        this._reportBusy = false;

        // §6 WINNING CARD. { getInviteLink(), postToChat(matchId,
        // hideAmount), openUrl(url), copyText(text) } or null to
        // use the default network clients (loaded lazily so this
        // view stays DOM/network-free in tests). Injectable so
        // the suite drives every share path without a browser.
        this.winningCardClient = options.winningCardClient || null;
        this._shareBusy = false;
        this._inviteLink = null;

        this.payload = null;
        this.won = false;

        /** Called when the coin shower starts; the app plays its sound. */
        this.onCoins = typeof options.onCoins === "function"
            ? options.onCoins : null;
        this.pending = false;

        // What PLAY AGAIN replays - { table, fee } from the lobby -
        // or null when there is nothing to name.
        this.playAgainInfo = null;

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

        this.element = this._el(
            "div", "p3d-over p3d-over--show p3d-result");

        this.card = this._el("div", "p3d-over__card");

        this.bodyEl = this._el("div", "p3d-result__body");

        this.card.appendChild(this.bodyEl);

        this.element.appendChild(this.card);

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /** Starts the coin shower once the card has been laid out. */
    _startCoins(target) {

        this._stopCoins();

        const win = typeof window !== "undefined" ? window : null;

        if (!win || typeof win.requestAnimationFrame !== "function") {
            return;
        }

        const token = {};
        this._coinToken = token;

        // two frames: the card is added and shown in the first
        win.requestAnimationFrame(() => win.requestAnimationFrame(() => {

            if (this._coinToken !== token || this.prizeEl !== target) {
                return;
            }

            try {
                this._coins = playCoinFlow({
                    doc: this.doc, win, host: this.element, target
                });

                // Heard only when coins are really on screen (so
                // never with reduced motion, never off screen).
                if (this._coins && this._coins.coins > 0 &&
                    typeof this.onCoins === "function") {
                    this.onCoins(this._coins.coins);
                }
            } catch {
                // decoration never breaks the result card
                this._coins = null;
            }

        }));

    }

    _stopCoins() {

        this._coinToken = null;

        if (this._coins) {
            this._coins.cancel();
            this._coins = null;
        }

    }

    _clearBody() {

        this._stopCoins();

        // The two renderers own different element handles. A
        // stale handle from the card that was just replaced
        // would let a caller read text that is no longer on
        // screen, so both sets are dropped here.
        this.pendingEl = null;
        this.pendingNoteEl = null;
        this.prizeEl = null;
        this.ratingEl = null;
        this.deltaEl = null;
        this.xpFillEl = null;
        this.opponentEl = null;
        this.challengeStatusEl = null;

        if (typeof this.bodyEl.replaceChildren === "function") {
            this.bodyEl.replaceChildren();
        } else {
            this.bodyEl.children = [];
        }

    }

    /**
     * Renders a terminal result.
     *
     * @param {object} payload - the pool:gameOver payload
     * @returns {boolean} false when the payload is not a terminal
     *   result, in which case nothing is drawn and the caller
     *   should not show this view.
     */
    show(payload) {

        if (!accepts(payload)) {
            return false;
        }

        this.payload = payload;

        // What PLAY AGAIN replays, asked fresh for every card.
        if (typeof this.playAgainInfoSource === "function") {
            try {
                this.setPlayAgain(this.playAgainInfoSource());
            } catch {
                this.setPlayAgain(null);
            }
        }

        const myId = this.authClient ? this.authClient.userId : null;

        this.won = Boolean(myId) && payload.winnerId === myId;

        // The branch is taken from the SAME predicate the gate
        // used, so an accepted payload can never reach the money
        // renderer without settled === true.
        this.pending = isSettlementPending(payload);

        if (this.pending) {
            this._renderPending();
        } else {
            this._render();
        }

        return true;

    }

    // ============================================================
    // THE PENDING CARD
    // ============================================================
    //
    // Deliberately separate from _render(). The money renderer is
    // not made conditional, so there is no path through it that
    // could print a figure for an unsettled match: the two cards
    // share only the verdict line and the buttons.
    //
    // Every field the server sends on this shape is rendered.
    // That is the whole payload - matchId and winnerId - and it
    // is why this card has no grid, no rating block and no XP
    // bar. Nothing is inferred from the absence.
    _renderPending() {

        this._clearBody();

        const el = (t, c, x) => this._el(t, c, x);

        this.bodyEl.appendChild(
            el("div", "p3d-result__eyebrow", "MATCH ENDED"));

        // The winner IS authoritative here. The server's own
        // simulation decided it; what failed afterwards was the
        // money transaction, not the game. Showing VICTORY or
        // DEFEAT is therefore a statement the server made.
        this.verdictEl = el(
            "div",
            "p3d-result__verdict p3d-result__verdict--" +
                (this.won ? "win" : "loss"),
            this.won ? "VICTORY" : "DEFEAT"
        );

        this.bodyEl.appendChild(this.verdictEl);

        this.pendingEl = el(
            "div", "p3d-result__pending", "SETTLEMENT PENDING");

        this.bodyEl.appendChild(this.pendingEl);

        // ---- the wording is the deliverable ----
        //
        // Two statements, and both are carried by THIS payload:
        //
        //   the match is over,       it is a pool:gameOver and it
        //   the result stands        names a winnerId
        //   settlement unconfirmed   settled:false with
        //                            settlementPending:true
        //
        // There is no amount, no timeframe, and no claim that
        // anything has been paid, credited or withdrawn. A
        // reassuring sentence invented here would be the exact
        // failure this checkpoint exists to prevent.
        //
        // ---- WHAT WAS DELIBERATELY LEFT OUT ----
        // A sentence saying the stake is still held in escrow
        // was drafted and removed. server.js does log "Escrows
        // remain LOCKED" on this path, so it is true of a PAID
        // match - but this payload carries no stake, no pot and
        // no status, so the card cannot tell a paid match from a
        // zero-fee bracket match, where there is no per-match
        // escrow and the sentence would simply be false. It is
        // left unsaid rather than said on a guess.
        this.pendingNoteEl = el(
            "div",
            "p3d-result__pendingnote",
            "This match is over and the result stands. " +
            "Settlement has NOT been confirmed by the server, " +
            "and no balance change has been reported for this " +
            "match."
        );

        this.bodyEl.appendChild(this.pendingNoteEl);

        this.bodyEl.appendChild(this._buildButtons());

    }

    _render() {

        this._clearBody();

        const el = (t, c, x) => this._el(t, c, x);
        const p = this.payload;

        this.bodyEl.appendChild(
            el("div", "p3d-result__eyebrow", "MATCH COMPLETE"));

        this.verdictEl = el(
            "div",
            "p3d-result__verdict p3d-result__verdict--" +
                (this.won ? "win" : "loss"),
            this.won ? "VICTORY" : "DEFEAT"
        );

        this.bodyEl.appendChild(this.verdictEl);

        // ---- my side of the progression, picked by id ----
        //
        // One event serves the whole room and carries both
        // players. Nothing is recomputed - the correct half is
        // selected by matching the authenticated user id.
        const progression = p.progression || null;

        const mine = progression
            ? (this.won ? progression.winner : progression.loser)
            : null;

        const theirs = progression
            ? (this.won ? progression.loser : progression.winner)
            : null;

        if (theirs && theirs.username) {

            // Decision 12: the result card is still the match's
            // own surface, so the opponent stays masked here -
            // the full name belongs to profile/history, not to
            // the table the player just left.
            this.opponentEl = el(
                "div", "p3d-result__vs",
                `vs ${maskUsername(theirs.username)}`);

            this.bodyEl.appendChild(this.opponentEl);

        }

        // ---- stake and prize ----
        const grid = el("div", "p3d-result__grid");

        const stakeUnits = Number.isFinite(p.winnerStake)
            ? p.winnerStake
            : null;

        if (stakeUnits !== null) {
            grid.appendChild(this._cell(
                "STAKE", formatUsdt(stakeUnits, { group: true })));
        }

        // The prize is what the server reports the winner was
        // credited: the pot less the platform fee (2026-12-07). The
        // card used to print the pot itself, so a 1 USDT table's
        // winner read "PRIZE 2 USDT" and was credited 1.8 - the
        // lobby's own "WINNER GETS" says 1.8. Without that figure
        // there is no prize cell at all; the pot is never shown in
        // its place.
        //
        // Shown to the loser as a dash rather than a zero that
        // could read as "you were paid nothing" when the real
        // statement is "this was not yours".
        if (Number.isFinite(p.winnerPayout)) {

            this.prizeEl = this._cell(
                "PRIZE",
                // Grouped like every other amount on screen (the
                // HUD, the lobby): 1,843.2 USDT, not 1843.2 USDT.
                this.won ? formatUsdt(p.winnerPayout, { group: true }) : "—",
                this.won ? "up" : null
            );

            grid.appendChild(this.prizeEl);

            // The winner's prize counts up to the credited figure
            // (2026-12-07) - see _countUp. This card only renders a
            // settled payload, so the number it lands on is one the
            // server already paid.
            if (this.won) {
                this._countUp(this.prizeEl.valueEl, p.winnerPayout);
            }

            // Coins rain into the prize (2026-12-08, the owner's
            // request). Only here: the settled card, the winner, a
            // payout above zero. Looks only - see CoinFlow.js.
            if (this.won && p.winnerPayout > 0) {
                this._startCoins(this.prizeEl);
            }

        }

        // The platform fee the SERVER took from this pot, as it
        // reported it (2026-12-08), under the winner's prize: the
        // prize is already the pot less this, and the line says
        // where the difference went. No figure from the server, no
        // line - it is never worked out here. The loser's card has
        // a dash for a prize, so it has no fee line either.
        if (this.won && this.prizeEl &&
            Number.isFinite(p.platformFee) && p.platformFee > 0) {
            this.prizeEl.appendChild(this._el(
                "div", "p3d-result__cell-note",
                `after ${formatUsdt(p.platformFee, { group: true })} fee`));
        }

        if (mine) {

            if (Number.isFinite(mine.xpAwarded)) {
                grid.appendChild(this._cell(
                    "XP EARNED", `+${mine.xpAwarded}`, "up"));
            }

            if (Number.isFinite(mine.level)) {
                grid.appendChild(this._cell(
                    "LEVEL", String(mine.level)));
            }

            if (Number.isFinite(mine.wins)) {
                grid.appendChild(this._cell(
                    "WINS", String(mine.wins)));
            }

            if (Number.isFinite(mine.currentStreak)) {
                grid.appendChild(this._cell(
                    "STREAK", String(mine.currentStreak)));
            }

        }

        this.bodyEl.appendChild(grid);

        // ---- rating movement ----
        if (mine && Number.isFinite(mine.ratingBefore) &&
            Number.isFinite(mine.rating)) {

            const wrap = el("div", "p3d-result__rating");

            wrap.appendChild(el(
                "div",
                "p3d-result__label",
                "RATING"
            ));

            this.ratingEl = el(
                "div",
                null,
                `${mine.ratingBefore} → ${mine.rating}`
            );

            wrap.appendChild(this.ratingEl);

            const delta = Number.isFinite(mine.ratingDelta)
                ? mine.ratingDelta
                : null;

            if (delta !== null) {

                this.deltaEl = el(
                    "div",
                    "p3d-result__delta p3d-result__value--" +
                        (delta < 0 ? "down" : "up"),
                    `${signed(delta)} RATING`
                );

                wrap.appendChild(this.deltaEl);

            }

            this.bodyEl.appendChild(wrap);

        }

        // ---- XP bar ----
        if (mine && mine.progression) {

            const bar = el("div", "p3d-bar");

            this.xpFillEl = el("div", "p3d-bar__fill");

            this.xpFillEl.style.width =
                `${Math.round(
                    (mine.progression.progress || 0) * 100)}%`;

            bar.appendChild(this.xpFillEl);

            this.bodyEl.appendChild(bar);

            const line = el("div", "p3d-result__xpline");

            line.appendChild(el(
                "span", null, `LEVEL ${mine.progression.level}`));

            line.appendChild(el(
                "span",
                null,
                mine.progression.levelSpan
                    ? `${mine.progression.intoLevel} / ` +
                      `${mine.progression.levelSpan} XP`
                    : `${mine.progression.xp} XP`
            ));

            this.bodyEl.appendChild(line);

        }

        this.bodyEl.appendChild(this._buildButtons());

    }

    _cell(label, value, tone) {

        const el = (t, c, x) => this._el(t, c, x);

        const cell = el("div", "p3d-result__cell");

        cell.appendChild(el("div", "p3d-result__label", label));

        const valueEl = el(
            "div",
            "p3d-result__value" +
                (tone ? ` p3d-result__value--${tone}` : ""),
            String(value)
        );

        cell.appendChild(valueEl);

        // Kept for _countUp; nothing else reads it.
        cell.valueEl = valueEl;

        return cell;

    }

    /**
     * Counts a USDT figure up from 0 to `units` in about 0.7 s
     * (2026-12-07), on whole units, easing out. The last frame
     * writes formatUsdt(units) itself, so what stays on the card is
     * exactly the server's figure; every frame before it is
     * decoration. With no requestAnimationFrame (the DOM-free tests)
     * or on a device that asks for reduced motion, the figure is
     * shown at once. A newer card stops an older count.
     */
    _countUp(valueEl, units) {

        if (!valueEl) {
            return;
        }

        const final = formatUsdt(units, { group: true });

        const raf = typeof requestAnimationFrame === "function"
            ? requestAnimationFrame
            : null;

        let reduce = false;

        try {
            reduce = typeof matchMedia === "function" &&
                matchMedia("(prefers-reduced-motion: reduce)").matches;
        } catch {
            reduce = false;
        }

        const token = {};
        this._countToken = token;

        if (!raf || reduce || !Number.isSafeInteger(units) || units <= 0) {
            valueEl.textContent = final;
            return;
        }

        const DURATION_MS = 700;
        // 0.01 USDT steps, so the last digits do not flicker.
        const STEP_UNITS = 10_000;
        let start = null;

        valueEl.className += " p3d-result__value--counting";
        valueEl.textContent = formatUsdt(0, { group: true });

        const frame = (now) => {

            if (this._countToken !== token) {
                return;
            }

            if (start === null) {
                start = now;
            }

            const t = Math.min(1, (now - start) / DURATION_MS);

            if (t >= 1) {
                valueEl.textContent = final;
                return;
            }

            const eased = 1 - Math.pow(1 - t, 3);
            const shown = Math.floor(units * eased / STEP_UNITS) *
                STEP_UNITS;

            valueEl.textContent = formatUsdt(shown, { group: true });

            raf(frame);

        };

        raf(frame);

    }

    /**
     * Names what PLAY AGAIN will replay (2026-12-07): the table and
     * its entry, as the lobby's own PLAY AGAIN row names them.
     * Display only - the amount is the lobby's label for that
     * venue, not a figure worked out here, and pressing the button
     * still goes through the lobby's guarded path.
     *
     * @param {{table: string, fee: string}|null} info
     */
    setPlayAgain(info) {

        const table = info && typeof info.table === "string" ? info.table : "";
        const fee = info && typeof info.fee === "string" ? info.fee : "";

        this.playAgainInfo = table || fee ? { table, fee } : null;

        this._labelPlayAgain();

    }

    /** What CHALLENGE A FRIEND just did, on the card itself.
     *  The app calls this after the create returns: a success
     *  line, or the real refusal reason - never silence. A
     *  no-op when the card has not been built (or was just
     *  replaced), so a late create response cannot throw. */
    setChallengeStatus(text, tone = "") {
        if (!this.challengeStatusEl) {
            return;
        }
        this.challengeStatusEl.textContent = text || "";
        this.challengeStatusEl.className =
            "p3d-result__challenge-status" +
            (tone ? ` p3d-result__challenge-status--${tone}` : "");
    }

    _labelPlayAgain() {

        if (this.playAgainButton) {
            this.playAgainButton.textContent =
                this.playAgainInfo && this.playAgainInfo.fee
                    ? `PLAY AGAIN \u00b7 ${this.playAgainInfo.fee}`
                    : "PLAY AGAIN";
        }

        if (this.tableEl) {
            this.tableEl.textContent =
                this.playAgainInfo ? this.playAgainInfo.table : "";
            this.tableEl.style.display =
                this.playAgainInfo && this.playAgainInfo.table ? "" : "none";
        }

    }

    // ---------------------------------------------------------
    // REPORT THIS MATCH
    // ---------------------------------------------------------
    //
    // A quiet link under the buttons, only on a match the server
    // can find again (a paid match's id; never a practice game).
    // Tapping it offers four reasons - no free text, so there is
    // nothing abusive to type - and sends the chosen one. The card
    // then says the report arrived. It never says what will happen
    // to anyone, because that is not this screen's to promise.

    _canReport() {

        const client = this.reportClient;
        const matchId = this.payload && this.payload.matchId;

        return Boolean(client) &&
            typeof client.reportMatch === "function" &&
            typeof matchId === "string" &&
            (typeof client.canReport !== "function" ||
                client.canReport(matchId) === true);

    }

    _buildReport() {

        this.reportEl = null;
        this._reportBusy = false;

        if (!this._canReport()) {
            return null;
        }

        this.reportEl = this._el("div", "p3d-result__report");
        this._reportLink();

        return this.reportEl;

    }

    _reportSet(...nodes) {

        if (!this.reportEl) {
            return;
        }

        if (typeof this.reportEl.replaceChildren === "function") {
            this.reportEl.replaceChildren(...nodes);
        } else {
            this.reportEl.children = nodes;
        }

    }

    _reportLink(note) {

        const link = this._el(
            "button", "p3d-result__report-link", "Report this match");
        link.type = "button";
        link.addEventListener("click", () => this._reportChoices());

        this.reportLinkEl = link;

        if (note) {
            this._reportSet(
                this._el("div", "p3d-result__report-note", note), link);
        } else {
            this._reportSet(link);
        }

    }

    _reportChoices() {

        const reasons = Array.isArray(this.reportClient.reasons)
            ? this.reportClient.reasons
            : [];

        const title = this._el(
            "div", "p3d-result__report-title", "WHAT HAPPENED?");

        const list = this._el("div", "p3d-result__report-list");

        this.reportReasonButtons = [];

        for (const reason of reasons) {

            const b = this._el(
                "button", "p3d-result__report-reason", reason.label);
            b.type = "button";
            b.addEventListener("click", () => this._sendReport(reason.id));
            this.reportReasonButtons.push(b);
            list.appendChild(b);

        }

        const cancel = this._el(
            "button", "p3d-result__report-link", "Cancel");
        cancel.type = "button";
        cancel.addEventListener("click", () => this._reportLink());

        this._reportSet(title, list, cancel);

    }

    async _sendReport(reasonId) {

        if (this._reportBusy || !this._canReport()) {
            return false;
        }

        // The match this card is showing NOW. If another result
        // replaces the card while the request is in flight, the
        // answer belongs to a card that is gone and is dropped.
        const matchId = this.payload.matchId;

        this._reportBusy = true;
        this._reportSet(this._el(
            "div", "p3d-result__report-note", "Sending…"));

        let result = null;

        try {
            result = await this.reportClient.reportMatch(matchId, reasonId);
        } catch {
            result = null;
        }

        this._reportBusy = false;

        if (!this.payload || this.payload.matchId !== matchId) {
            return false;
        }

        if (result && result.ok) {

            this._reportSet(this._el(
                "div", "p3d-result__report-note p3d-result__report-note--ok",
                result.already
                    ? "You've already reported this match. A person will review it."
                    : "Report sent. A person will review it against the server's record of every shot."));

            return true;

        }

        this._reportLink(
            result && result.reason === "TOO_MANY"
                ? "You've sent a lot of reports. Try again later."
                : "The report didn't send. Try again.");

        return false;

    }

    // ---------------------------------------------------------
    // §6 WINNING CARD + SHARE (2026-12-15)
    // ---------------------------------------------------------
    //
    // Winner-only and settled-only: the pending card and the
    // loser's card never offer it (a card claiming a win the
    // server has not settled, or someone else's win, is exactly
    // what this must not produce). Amount shown by default with
    // a per-share hide toggle (flagged default). The PNG is
    // rendered on tap from winningCard.js; the invite link is
    // the sharer's affiliate link, fetched once per card.

    _canShareWinningCard() {
        return this.won && !this.pending && Boolean(this.payload);
    }

    _buildShare() {

        this.shareEl = null;
        this.shareStatusEl = null;
        this.hideAmountInput = null;
        this._inviteLink = null;
        this._shareBusy = false;

        if (!this._canShareWinningCard()) {
            return null;
        }

        const el = (t, c, x) => this._el(t, c, x);
        const wrap = el("div", "p3d-result__share");

        this.shareButton = el(
            "button", "p3d-btn p3d-result__share-main",
            "SHARE WINNING CARD");
        this.shareButton.type = "button";
        this.shareButton.addEventListener("click", () => this._shareCard());
        wrap.appendChild(this.shareButton);

        // Hide-amount toggle: unchecked = amount shown (default).
        const toggle = el("label", "p3d-result__share-toggle");
        this.hideAmountInput = el("input", "p3d-result__hide-amount");
        this.hideAmountInput.type = "checkbox";
        this.hideAmountInput.checked = false;
        toggle.append(
            this.hideAmountInput,
            el("span", null, "Hide amount on card"));
        wrap.appendChild(toggle);

        const row = el("div", "p3d-result__share-row");
        const mk = (cls, label, fn) => {
            const b = el("button", `p3d-btn p3d-btn--ghost ${cls}`, label);
            b.type = "button";
            b.addEventListener("click", fn);
            row.appendChild(b);
            return b;
        };
        this.downloadCardButton = mk(
            "p3d-result__share-download", "DOWNLOAD PNG",
            () => this._downloadCard());
        this.copyLinkButton = mk(
            "p3d-result__share-copy", "COPY INVITE LINK",
            () => this._copyInviteLink());
        this.whatsAppButton = mk(
            "p3d-result__share-whatsapp", "WHATSAPP",
            () => this._openSharer("whatsapp"));
        this.facebookButton = mk(
            "p3d-result__share-facebook", "FACEBOOK",
            () => this._openSharer("facebook"));
        this.chatCardButton = mk(
            "p3d-result__share-chat", "POST TO GLOBAL CHAT",
            () => this._postCardToChat());
        wrap.appendChild(row);

        this.shareStatusEl = el("div", "p3d-result__share-status", "");
        wrap.appendChild(this.shareStatusEl);

        this.shareEl = wrap;
        return wrap;

    }

    _setShareStatus(text) {
        if (this.shareStatusEl) {
            this.shareStatusEl.textContent = text || "";
        }
    }

    async _winningClient() {
        if (this.winningCardClient) {
            return this.winningCardClient;
        }
        if (!this._defaultWinningClient) {
            const [{ default: AffiliateClient },
                { default: ChatClient }] = await Promise.all([
                import("../../network/AffiliateClient.js"),
                import("../../network/ChatClient.js")
            ]);
            const origin = typeof location !== "undefined"
                ? location.origin : "";
            this._defaultWinningClient = {
                async getInviteLink() {
                    const stats = await AffiliateClient.getStats();
                    return stats && stats.ok && stats.invitePath
                        ? `${origin}${stats.invitePath}` : null;
                },
                postToChat: (matchId, hideAmount) =>
                    ChatClient.postWinningCard(matchId, hideAmount),
                openUrl: (url) => {
                    if (typeof window !== "undefined") {
                        window.open(url, "_blank", "noopener");
                    }
                },
                copyText: (text) =>
                    navigator.clipboard.writeText(text)
            };
        }
        return this._defaultWinningClient;
    }

    async _cardModel() {
        if (!this._inviteLink) {
            try {
                const client = await this._winningClient();
                this._inviteLink = await client.getInviteLink();
            } catch {
                this._inviteLink = null;
            }
        }
        return buildWinningCardModel(this.payload, {
            hideAmount: Boolean(
                this.hideAmountInput && this.hideAmountInput.checked),
            inviteLink: this._inviteLink,
            venue: this.playAgainInfo ? this.playAgainInfo.table : null
        });
    }

    async _shareCard() {
        if (this._shareBusy || !this._canShareWinningCard()) {
            return false;
        }
        this._shareBusy = true;
        try {
            const model = await this._cardModel();
            const blob = await winningCardPngBlob(model, { doc: this.doc });
            const result = await shareWinningCard(model, blob);
            if (result.ok) {
                this._setShareStatus("Winning card shared.");
            } else if (result.reason === "CANCELLED") {
                this._setShareStatus("");
            } else {
                // No Web Share here: the fallback row below is
                // the share path, say so instead of failing mute.
                this._setShareStatus(
                    "Sharing is not available here — download the " +
                    "card or use WhatsApp / Facebook below.");
            }
            return result.ok;
        } catch {
            this._setShareStatus("The card could not be made. Try again.");
            return false;
        } finally {
            this._shareBusy = false;
        }
    }

    async _downloadCard() {
        if (this._shareBusy || !this._canShareWinningCard()) {
            return false;
        }
        this._shareBusy = true;
        try {
            const model = await this._cardModel();
            const blob = await winningCardPngBlob(model, { doc: this.doc });
            const ok = downloadWinningCard(blob, { doc: this.doc });
            this._setShareStatus(ok
                ? "Winning card downloaded."
                : "The card could not be downloaded here.");
            return ok;
        } catch {
            this._setShareStatus("The card could not be made. Try again.");
            return false;
        } finally {
            this._shareBusy = false;
        }
    }

    async _copyInviteLink() {
        try {
            const client = await this._winningClient();
            if (!this._inviteLink) {
                this._inviteLink = await client.getInviteLink();
            }
            if (!this._inviteLink) {
                this._setShareStatus("Invite link is not available yet.");
                return false;
            }
            await client.copyText(this._inviteLink);
            this._setShareStatus("Invite link copied.");
            return true;
        } catch {
            this._setShareStatus("The link could not be copied.");
            return false;
        }
    }

    async _openSharer(which) {
        try {
            const model = await this._cardModel();
            const client = await this._winningClient();
            client.openUrl(which === "whatsapp"
                ? whatsAppShareUrl(model) : facebookShareUrl(model));
            return true;
        } catch {
            this._setShareStatus("That share could not be opened.");
            return false;
        }
    }

    async _postCardToChat() {
        if (this._shareBusy || !this._canShareWinningCard()) {
            return false;
        }
        this._shareBusy = true;
        const matchId = this.payload.matchId;
        try {
            const client = await this._winningClient();
            const result = await client.postToChat(matchId, Boolean(
                this.hideAmountInput && this.hideAmountInput.checked));
            if (!this.payload || this.payload.matchId !== matchId) {
                return false;
            }
            if (result && result.ok) {
                this._setShareStatus("Posted to Global Chat.");
                return true;
            }
            this._setShareStatus(
                result && result.reason === "ALREADY_POSTED"
                    ? "This win is already in Global Chat."
                    : "The card could not be posted to Global Chat.");
            return false;
        } catch {
            this._setShareStatus(
                "The card could not be posted to Global Chat.");
            return false;
        } finally {
            this._shareBusy = false;
        }
    }

    _buildButtons() {

        const el = (t, c, x) => this._el(t, c, x);

        const wrap = el("div", "p3d-result__actions");

        // The table PLAY AGAIN replays, when the lobby named one.
        this.tableEl = el("div", "p3d-result__table", "");

        const row = el("div", "p3d-result__buttons");

        // The main action, so it is the one that stands out.
        this.playAgainButton = el(
            "button", "p3d-btn p3d-result__again", "PLAY AGAIN");
        this.playAgainButton.type = "button";

        this.playAgainButton.addEventListener("click", () => {

            // Hands back to the lobby, whose own PLAY AGAIN path
            // queues the same table again - with its balance check,
            // its Deposit hand-off and its one-join guard. No join is
            // emitted from here.
            if (typeof this.onPlayAgain === "function") {
                this.onPlayAgain(this.payload);
            }

        });

        this.lobbyButton = el(
            "button", "p3d-btn p3d-btn--ghost p3d-result__lobby",
            "RETURN TO LOBBY");
        this.lobbyButton.type = "button";

        this.lobbyButton.addEventListener("click", () => {
            if (typeof this.onReturnToLobby === "function") {
                this.onReturnToLobby();
            }
        });

        // WS6: one-tap challenge-a-friend from the result
        // screen. It hands the match back to the app, which
        // throws a free Practice duel through the challenge
        // create flow (Worker D, 2026-12-12) and shows the
        // board on success, or the real refusal reason on this
        // card's status line on failure. A paid challenge needs
        // an amount, and neither the result payload nor this
        // screen carries one - the board's throw form is where
        // a paid challenge is thrown.
        this.challengeButton = el(
            "button",
            "p3d-btn p3d-btn--ghost p3d-result__challenge",
            "CHALLENGE A FRIEND");
        this.challengeButton.type = "button";

        this.challengeButton.addEventListener("click", () => {
            if (typeof this.onChallengeFriend === "function") {
                this.onChallengeFriend(this.payload);
            }
        });

        row.append(
            this.playAgainButton, this.challengeButton, this.lobbyButton);

        // The line setChallengeStatus() writes: what the
        // challenge tap just did, or why it could not be done.
        this.challengeStatusEl =
            el("div", "p3d-result__challenge-status", "");

        wrap.append(this.tableEl, row, this.challengeStatusEl);

        const share = this._buildShare();

        if (share) {
            wrap.append(share);
        }

        const report = this._buildReport();

        if (report) {
            wrap.append(report);
        }

        this._labelPlayAgain();

        return wrap;

    }

}
