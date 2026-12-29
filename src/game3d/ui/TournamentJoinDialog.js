import { formatUsdt } from "../../shared/money.js";

import { ensureOverlayStyles } from "./overlayPrimitive.js";
import { paintGlyphIcon } from "./resourceArt.js";

// ============================================================
// TOURNAMENT JOIN CONFIRMATION
// ============================================================
//
// Entering a paid tournament used to be one click on a list. The
// entry fee is real money and is escrowed on registration, so a
// mis-tap on a phone cost the player a stake they had not agreed
// to spend. This is the step that says what it costs before it
// costs it.
//
// ---- IT CONFIRMS, IT DOES NOT DECIDE ----
// Nothing here authorises anything. The dialog shows figures the
// SERVER supplied - fee, pool, balance - and, if the player says
// yes, calls the SAME register endpoint the list already called.
// The server then re-checks authentication, tournament state,
// eligibility, capacity, duplicate registration, the fee and the
// balance, exactly as it did before this file existed.
//
// ---- THE BALANCE IS DISPLAYED, NEVER SPENT ----
// "After entry" is arithmetic on two numbers the server gave us,
// shown so the player can see the consequence. It is not a
// deduction: no balance is written anywhere on the client, and
// the figure is discarded the moment the dialog closes. The
// authoritative balance change happens inside the registration
// transaction, server-side, where the escrow is taken.
//
// The insufficient-balance check below is the same kind of thing
// - a courtesy, so the player is not sent into a refusal they
// could have been told about. A client that skipped it would
// simply be refused by the server instead.

const STYLE_ID = "pool3d-tournament-join-style";

const CSS = `
/* ---- CP173: THE SHARED HALF COMES FROM .p3d-scrim ----
 *
 * Layout and visibility mechanics - position, inset, grid,
 * place-items, opacity, pointer-events, and the --show pair -
 * are identical across all four overlays and now live in
 * overlayPrimitive.js. The element carries both classes, so
 * every selector that matched .p3d-tjoin before still matches.
 *
 * What stays is what is genuinely this dialog's. The z-index of
 * 60 in particular: it puts the join confirmation above the
 * results board at 45 and the tournament board at 40, and that
 * ladder is three independent decisions, not one shared value.
 *
 * The backdrop is also the DARKEST of the four at 0.78, because
 * this is the dialog that spends money and the table behind it
 * should recede furthest. That is a deliberate difference, not
 * drift, and it stays here. */
.p3d-tjoin {
    background: rgba(6, 8, 10, 0.78);
    transition: opacity 180ms ease;
    z-index: 60;
}

/* ---- CP173: THE CARD KEEPS ITS OWN FRAME ----
 *
 * overflow-y, overflow-x and the border are shared and now come
 * from .p3d-panel.
 *
 * box-shadow does NOT: this card uses 0.65 where the primitive
 * uses 0.6. Keeping the declaration here is what preserves it -
 * the consumer sheet is injected after the primitive, so on a
 * property both declare, this one wins. Removing it because it
 * "looked shared" would have silently lightened the shadow on
 * the one dialog that most needs to sit forward.
 *
 * border-radius stays for the same reason it did in
 * TournamentOverlay: the mobile block resets it to 0, and a
 * shared 14px would be an equal-specificity rule racing that
 * override on injection order. */
.p3d-tjoin__card {
    width: min(420px, 94vw);
    max-height: 90vh;
    padding: clamp(18px, 2.4vw, 28px);
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.97);
    box-shadow: 0 18px 50px rgba(0, 0, 0, 0.65);
    --p3d-gold: #e9c877;
}

.p3d-tjoin__eyebrow {
    font: 700 9px/1.4 system-ui, sans-serif;
    letter-spacing: 0.16em;
    color: rgba(255, 255, 255, 0.45);
    text-align: center;
}
.p3d-tjoin__name {
    margin-top: 5px;
    font: 800 clamp(17px, 2.1vw, 24px)/1.2 system-ui, sans-serif;
    letter-spacing: 0.05em;
    color: #f0d79a;
    text-align: center;
    overflow-wrap: anywhere;
}

.p3d-tjoin__rows { margin-top: 16px; }
.p3d-tjoin__row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding: 9px 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07);
    font: 600 clamp(11px, 1vw, 13px)/1.4 system-ui, sans-serif;
}
.p3d-tjoin__row:last-child { border-bottom: none; }
.p3d-tjoin__key {
    color: rgba(255, 255, 255, 0.55);
    letter-spacing: 0.06em;
    min-width: 0;
}
.p3d-tjoin__val {
    font-weight: 800;
    color: rgba(255, 255, 255, 0.92);
    text-align: right;
    overflow-wrap: anywhere;
}
.p3d-tjoin__val--fee { color: var(--p3d-gold); }
.p3d-tjoin__val--after { color: rgba(255, 255, 255, 0.7); }
.p3d-tjoin__row--total {
    margin-top: 4px;
    border-top: 1px solid rgba(255, 255, 255, 0.14);
    border-bottom: none;
}

.p3d-tjoin__warn {
    margin-top: 14px;
    padding: 12px;
    border-radius: 10px;
    background: rgba(255, 138, 114, 0.1);
    border: 1px solid rgba(255, 138, 114, 0.4);
}
.p3d-tjoin__warn-title {
    font: 800 clamp(11px, 1.1vw, 13px)/1.3 system-ui, sans-serif;
    letter-spacing: 0.1em;
    color: #ff7a7a;
}
.p3d-tjoin__warn-line {
    margin-top: 4px;
    font: 600 clamp(10px, 0.95vw, 12px)/1.5 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.78);
}

.p3d-tjoin__ok {
    margin-top: 8px;
    text-align: center;
}
.p3d-tjoin__ok-title {
    font: 800 clamp(15px, 1.8vw, 20px)/1.2 system-ui, sans-serif;
    letter-spacing: 0.06em;
    color: #7ee0a0;
}

.p3d-tjoin__error {
    margin-top: 12px;
    font: 600 clamp(10px, 0.95vw, 12px)/1.5 system-ui, sans-serif;
    color: #ff9c9c;
    text-align: center;
    overflow-wrap: anywhere;
}

.p3d-tjoin__buttons {
    margin-top: 18px;
    display: flex;
    gap: 10px;
    justify-content: center;
}
.p3d-tjoin__btn {
    pointer-events: auto;
    cursor: pointer;
    flex: 1 1 0;
    min-height: 44px;
    padding: 8px 16px;
    border-radius: 8px;
    font: 700 clamp(10px, 0.85vw, 12.5px)/1 system-ui, sans-serif;
    letter-spacing: 0.09em;
    color: #f2ece0;
    background: rgba(92, 64, 38, 0.85);
    border: 1px solid rgba(224, 186, 106, 0.45);
}
.p3d-tjoin__btn:hover { background: rgba(126, 88, 50, 0.95); }
.p3d-tjoin__btn--confirm {
    background: rgba(126, 224, 160, 0.18);
    border-color: rgba(126, 224, 160, 0.55);
    color: #d6ffe6;
}
.p3d-tjoin__btn--confirm:hover {
    background: rgba(126, 224, 160, 0.3);
}
.p3d-tjoin__btn--disabled {
    opacity: 0.45;
    cursor: not-allowed;
}

@media (max-width: 720px) {
    .p3d-tjoin__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 18px 14px calc(18px + env(safe-area-inset-bottom));
    }
    /* Stacked: two side-by-side targets on a narrow phone are
       easy to mis-hit, and one of them spends money. */
    .p3d-tjoin__buttons { flex-direction: column; }
    .p3d-tjoin__btn { width: 100%; min-height: 44px; }

    /* ---- CP170, placed LAST on purpose ----
     *
     * 100vh above is the iOS layout viewport, and on a
     * confirmation dialog the element it can hide is the CONFIRM
     * button. Fallback first, @supports second, per
     * style.css:19-39.
     *
     * It sits at the END of this block rather than beside the
     * card rule it overrides: G2 asserts the stacking rule
     * appears within 500 characters of the breakpoint, and an
     * eight-line insertion above it pushed it out of that
     * window. The test was right to notice - the rules a reader
     * looks for first should be near the top of the block. */
    @supports (max-height: 100dvh) {
        .p3d-tjoin__card { max-height: 100dvh; }
    }
}
/* Step 328 Batch C: rounded green-black sheet, lime confirm;
   capped width at every size (never full-bleed/stretched). */
.p3d-tjoin__card { width:min(440px, 94vw); border-radius:18px;
    background:linear-gradient(180deg,#161f16,#0d120d);
    border:1px solid rgba(198,255,90,.28);
    padding:18px; max-height:calc(100dvh - 32px); }
.p3d-tjoin__name { color:#eef1e8; }
.p3d-tjoin__rows { margin-top:12px; }
.p3d-tjoin__row { padding:8px 0; font-size:13px; }
.p3d-tjoin__val--fee { color:#f7d250; }
.p3d-tjoin__buttons { margin-top:14px; }
.p3d-tjoin__btn { min-height:48px; border-radius:12px;
    font-size:13px; background:#20291a; color:#eef1e8;
    border:1px solid rgba(237,239,232,.18); }
.p3d-tjoin__btn:hover { background:#28351f; }
.p3d-tjoin__btn--confirm { background:#c6ff5a; color:#0b0f05;
    border-color:#c6ff5a; }
.p3d-tjoin__btn--confirm:hover { background:#d4ff85; }
@media (max-width:720px) {
    .p3d-tjoin__card { width:min(440px, 94vw); border-radius:18px;
        padding:16px 14px calc(16px + env(safe-area-inset-bottom)); }
}

/* Step 340 Join sheet (FinalKnockoutJoinP/L): centred sheet
   r20 capped 358px P / two-col feel L, kv rows in inset card,
   JOIN 50px lime + NOT NOW/CANCEL 46px stacked, both above
   fold; figures stay server fee/pool/seats. */
.p3d-tjoin__card{width:min(358px,calc(100vw - 32px));
  border-radius:20px;padding:19px;
  max-height:calc(100dvh - 32px);overflow-y:auto;
  animation:s340rise .3s ease both}
.p3d-tjoin__rows{border-radius:14px;background:rgba(0,0,0,.35);
  border:1px solid rgba(237,239,232,.09);padding:4px 13px}
.p3d-tjoin__buttons{display:flex;flex-direction:column;gap:12px}
.p3d-tjoin__btn{min-height:46px;border-radius:14px;width:100%}
.p3d-tjoin__btn--confirm{min-height:50px}
.p3d-tjoin__btn:active{transform:scale(.97)}
@keyframes s340rise{from{opacity:0;transform:translateY(10px)}
  to{opacity:1;transform:none}}
@media (min-width:700px){
  .p3d-tjoin__card{width:min(620px,calc(100vw - 48px))}
}
@media (prefers-reduced-motion:reduce){
  .p3d-tjoin__card{animation:none!important}
  .p3d-tjoin__btn{transition:none!important}}

/* Step355C (FinalKnockoutJoinP/L): left-aligned design
   sheet - JOIN THIS KNOCKOUT? 28px italic, venue sub,
   13.5px kv rows in the inset card, check/flag notes,
   JOIN.HOLD 50px lime first, NOT NOW 46px ghost. L is
   the same sheet centred (design L two-col notes sit
   right of the rows; kept stacked under 700px, side by
   side above it via the notes grid). */
.p3d-tjoin__title{font:italic 800 28px/1.05
  "Barlow Condensed",sans-serif;letter-spacing:.02em;
  text-transform:uppercase;color:#eef1e8}
.p3d-tjoin__sub{margin-top:4px;font-size:13.5px;
  color:#d8dcd2}
.p3d-tjoin__rows{margin-top:12px}
.p3d-tjoin__row{min-height:40px;padding:4px 0;
  font-size:13.5px;align-items:center}
.p3d-tjoin__key{letter-spacing:0;color:#a9b2a2;
  font-weight:600}
.p3d-tjoin__val{font-weight:700}
.p3d-tjoin__notes{display:flex;flex-direction:column;
  gap:8px;margin-top:12px}
.p3d-tjoin__note{display:flex;gap:8px;font-size:13px;
  line-height:1.4;color:#d8dcd2}
.p3d-tjoin__note i{font-style:normal;font-weight:800;
  flex:none;color:#c6ff5a}
.p3d-tjoin__note--flag i{color:#f7d250}
.p3d-tjoin__buttons{margin-top:14px}
.p3d-tjoin__btn{font:800 16px/1 "Barlow Condensed",
  sans-serif;letter-spacing:.04em;text-transform:uppercase}
.p3d-tjoin__btn--confirm{font-size:18px}
@media (min-width:700px){
  .p3d-tjoin__card{width:min(620px,calc(100vw - 48px))}
  .p3d-tjoin__title{font-size:25px}
}
/* Step421F1: wide two-column landscape sheet (design):
   title/sub/rows left, notes + buttons right. */
@media (orientation:landscape) and (max-height:560px){
 .p3d-tjoin__card{width:min(860px,calc(100vw - 48px))!important;
  padding:16px 20px}
 .p3d-tjoin__body{display:grid;
  grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);
  column-gap:24px;align-items:start}
 .p3d-tjoin__title{grid-column:1}
 .p3d-tjoin__sub{grid-column:1}
 .p3d-tjoin__rows{grid-column:1}
 .p3d-tjoin__notes{grid-column:2;grid-row:1/span 2;margin-top:2px}
 .p3d-tjoin__warn,.p3d-tjoin__error{grid-column:2}
 .p3d-tjoin__buttons{grid-column:2;margin-top:12px}
}
/* Step434D: SOON note joins the right column in landscape
   and the sheet compacts so JOIN + NOT NOW both sit above
   the fold at 912x420 (NOT NOW was clipped). */
.p3d-tjoin__soon{margin-top:10px}
@media (orientation:landscape) and (max-height:560px){
 .p3d-tjoin__soon{grid-column:2;margin-top:8px}
 .p3d-tjoin__notes{gap:6px}
 .p3d-tjoin__buttons{gap:8px;margin-top:10px}
 .p3d-tjoin__btn{min-height:42px}
 .p3d-tjoin__btn--confirm{min-height:46px}
}
`;

function ensureStyle(doc) {

    // ---- CP173: THE PRIMITIVE GOES IN FIRST ----
    //
    // .p3d-scrim and .p3d-tjoin have identical specificity, so on
    // any property both declare the LATER sheet wins. Injecting
    // the shared one first is what lets this dialog keep its own
    // box-shadow at 0.65 over the primitive's 0.6, and its own
    // border-radius over the mobile reset. No !important anywhere.
    //
    // Outside the early return on purpose: the two sheets have
    // separate ids, and the shared one must be present even on a
    // second construction where this dialog's own sheet already
    // is.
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

/** Server refusal codes, said in words. Display only. */
export const JOIN_ERROR_TEXT = Object.freeze({
    INSUFFICIENT_BALANCE:
        "You do not have enough balance for this entry fee.",
    ALREADY_REGISTERED: "You are already entered in this knockout.",
    TOURNAMENT_FULL: "This knockout filled up.",
    REGISTRATION_CLOSED: "Registration has closed.",
    TOURNAMENT_NOT_FOUND: "This knockout is no longer available.",
    INVALID_TOURNAMENT_ID: "This knockout could not be opened.",
    UNAUTHENTICATED: "Your session expired. Sign in again.",
    REGISTRATION_FAILED: "Registration could not be completed."
});

export default class TournamentJoinDialog {

    /**
     * @param {object} options
     * @param {object} options.tournamentClient - the EXISTING one
     * @param {object} [options.walletClient] - for display only
     * @param {Function} [options.onJoined] - (tournamentId, result)
     * @param {Function} [options.onDeposit] - existing deposit path
     * @param {Function} [options.onViewTournament] - (tournamentId)
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const doc = options.document ||
            (typeof document !== "undefined" ? document : null);

        this.doc = doc;
        this.tournamentClient = options.tournamentClient || null;
        this.walletClient = options.walletClient || null;

        this.onJoined = options.onJoined || null;
        this.onDeposit = options.onDeposit || null;
        this.onViewTournament = options.onViewTournament || null;

        this.open = false;

        // The tournament being joined, exactly as the server
        // listed it. Never edited here.
        this.tournament = null;

        // The server's balance, or null when it could not be
        // read. null is NOT zero - a wallet that failed to load
        // must not look like an empty one.
        this.availableUnits = null;
        // Step453D: bonus (playing-only) beside cash, separate.
        this.bonusUnits = null;

        this.submitting = false;
        this.error = null;
        this.joined = null;
        // Step434D: server money-rails word, fed by main3d
        // like the lobby's. Null = not read yet.
        this.moneyRails = null;
        // Step436D: modal focus state (opener + action).
        this._returnFocus = null;
        this._pendingFocusAction = null;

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

        // Shared class first, view class second - the same order
        // _applyVisibility rebuilds them in.
        //
        // The click-outside guard below compares event.target by
        // IDENTITY against this.element, not by class, so adding
        // a class cannot change which clicks dismiss a money
        // dialog.
        this.element = this._el("div", "p3d-scrim p3d-tjoin");

        this.card = this._el("div", "p3d-panel p3d-tjoin__card");
        // Step436D: this scrim sheet IS a modal money
        // dialog - say so, and behave so (below).
        this.card.setAttribute("role", "dialog");
        this.card.setAttribute("aria-modal", "true");
        this.card.setAttribute("aria-label",
            "Join this knockout?");

        this.bodyEl = this._el("div", "p3d-tjoin__body");

        this.card.appendChild(this.bodyEl);

        // Click-outside cancels. Bound to the backdrop only, so a
        // click on the card itself never dismisses a money dialog.
        this.element.addEventListener("click", (event) => {

            if (event && event.target === this.element &&
                !this.submitting) {
                this.close();
            }

        });

        // Step436D: Escape = NOT NOW (never JOIN), Tab
        // trapped inside the card. main3d also routes
        // Escape here; close() is idempotent, and
        // stopPropagation keeps one press = one close.
        this.element.addEventListener("keydown", (event) => {
            if (!event || !this.open) return;
            if (event.key === "Escape" ||
                    event.key === "Esc") {
                if (typeof event.preventDefault ===
                        "function") {
                    event.preventDefault();
                }
                if (typeof event.stopPropagation ===
                        "function") {
                    event.stopPropagation();
                }
                this.handleKeydown(event);
                return;
            }
            if (event.key !== "Tab") return;
            const items = [this.confirmButton,
                this.depositButton, this.cancelButton]
                .filter((n) => n && !n.disabled);
            if (!items.length) return;
            const idx = items.indexOf(
                this.doc && this.doc.activeElement);
            const next = event.shiftKey
                ? items[(idx <= 0 ? items.length : idx) - 1]
                : items[(idx + 1) % items.length];
            if (typeof event.preventDefault ===
                    "function") {
                event.preventDefault();
            }
            if (next && typeof next.focus ===
                    "function") {
                next.focus();
            }
        });

        this.element.appendChild(this.card);

    }

    /** Step436D: focus the safe/preserved dialog action. */
    _focusDialogAction() {
        if (!this.open) return;
        const byAction = {
            cancel: this.cancelButton,
            confirm: this.confirmButton,
            deposit: this.depositButton
        };
        let target = byAction[this._pendingFocusAction];
        if (!target || target.disabled) {
            target = this.cancelButton &&
                !this.cancelButton.disabled
                ? this.cancelButton
                : [this.confirmButton,
                    this.depositButton]
                    .find((n) => n && !n.disabled);
        }
        this._pendingFocusAction = null;
        if (target && typeof target.focus ===
                "function") {
            target.focus();
        }
    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /** Server rails word: only literal true arms deposits. */
    setMoneyRails(rails) {
        this.moneyRails = rails && typeof rails === "object"
            ? rails : null;
        if (this.open) this._render();
    }

    /**
     * Step434D money-OFF gate: a PAID entry cannot be taken
     * while deposits are off (the lobby already reads
     * JOIN \u00b7 SOON and the empty state says no entry can
     * be taken yet, but this confirm stayed bright and
     * enabled - JOIN \u00b7 HOLD - so the escrow could
     * still be committed). Free brackets stay joinable;
     * unknown rails (not read yet) mirror the lobby.
     */
    get entrySoon() {
        // Step449D cycle17: fail closed - unknown rails
        // (null, boot read pending/failed) are deposits
        // OFF, like the lobby (Step444A). Was: null rails
        // rendered bright JOIN \u00b7 HOLD enabled and
        // confirm() registered the paid entry.
        return this.feeUnits > 0 &&
            !(this.moneyRails &&
            this.moneyRails.depositsEnabled === true);
    }

    /** The entry fee in smallest units, as the server stated it. */
    get feeUnits() {

        const fee = this.tournament
            ? Number(this.tournament.entryFeeUnits)
            : 0;

        return Number.isFinite(fee) && fee > 0 ? fee : 0;

    }

    /**
     * Whether the SERVER's balance covers the SERVER's fee.
     *
     * A courtesy check so the player is not walked into a refusal.
     * It grants nothing: a client that forced its way past this
     * would be refused by the registration transaction, which
     * checks the real balance under a lock.
     *
     * Unknown balance is NOT treated as insufficient - refusing on
     * a failed wallet read would lock a funded player out of a
     * tournament over a network blip. The server decides.
     */
    get insufficient() {

        if (this.availableUnits === null || this.feeUnits === 0) {
            return false;
        }

        // Step453D cycle21: the server locks a knockout entry
        // bonus-first from cash+bonus (TournamentService
        // splitStake), so affordability is cash+bonus, not
        // cash alone. Cash-only here told a bonus-funded
        // player INSUFFICIENT and offered DEPOSIT while the
        // entry was already covered. Bonus stays labelled
        // playing-only; it is never withdrawable.
        return this.entryUnits < this.feeUnits;

    }

    /** Cash + bonus the entry can be held from (bonus-first). */
    get entryUnits() {

        return (this.availableUnits || 0) +
            (this.bonusUnits || 0);

    }

    /**
     * Opens the confirmation for one tournament.
     *
     * @param {object} tournament - a row from the server's list
     * @returns {Promise<boolean>} whether it opened
     */
    async show(tournament) {

        if (!this.element || !tournament || !tournament.id) {
            return false;
        }

        // Step436D: remember the opener for focus return.
        this._returnFocus = this.doc &&
            this.doc.activeElement &&
            this.doc.activeElement !== this.doc.body
            ? this.doc.activeElement : null;
        this._pendingFocusAction = "cancel";
        this.tournament = tournament;
        this.open = true;
        this.error = null;
        this.joined = null;
        this.submitting = false;
        this.availableUnits = null;
        this.bonusUnits = null;

        this._applyVisibility();
        this._render();

        // The balance is read from the wallet API every time the
        // dialog opens rather than cached, because a stale figure
        // on a money screen is worse than a slow one.
        await this._loadBalance();

        return true;

    }

    async _loadBalance() {

        if (!this.walletClient ||
            typeof this.walletClient.getMyWallet !== "function") {
            return false;
        }

        const result = await this.walletClient.getMyWallet();

        // A failed read leaves it null, which renders as "—".
        if (result && result.ok && result.wallet &&
            Number.isFinite(Number(result.wallet.availableBalance))) {

            this.availableUnits =
                Number(result.wallet.availableBalance);
            // Absent bonus (older payload) is 0, never guessed;
            // bonus_locked is already held and cannot pay entry.
            this.bonusUnits = Number.isFinite(
                Number(result.wallet.bonusBalance))
                ? Number(result.wallet.bonusBalance) : 0;

        }

        this._render();

        return this.availableUnits !== null;

    }

    /**
     * Sends the join through the EXISTING register endpoint.
     *
     * No second join route, no client-side eligibility decision.
     * Success is taken from the server's own `ok`, never from the
     * mere absence of a thrown error.
     *
     * @returns {Promise<object>} the server's result
     */
    async confirm() {

        if (!this.tournamentClient || !this.tournament ||
            this.submitting || this.joined || this.entrySoon) {
            return { ok: false, reason: "NOT_READY" };
        }

        this.submitting = true;
        this.error = null;
        this._render();

        try {

            const result = await this.tournamentClient.register(
                this.tournament.id);

            // The server's answer, not the transport's. A 200 with
            // ok:false is a refusal and is shown as one.
            if (!result || result.ok !== true) {

                this.error = (result && result.reason) ||
                    "REGISTRATION_FAILED";

                return result || { ok: false, reason: this.error };

            }

            this.joined = result;

            if (typeof this.onJoined === "function") {
                this.onJoined(this.tournament.id, result);
            }

            return result;

        } finally {

            this.submitting = false;
            this._render();

        }

    }

    close() {

        if (!this.element || !this.open) {
            return false;
        }

        this.open = false;
        this._applyVisibility();
        // Step436D: focus returns to the opener.
        const back = this._returnFocus;
        this._returnFocus = null;
        this._pendingFocusAction = null;
        if (back && typeof back.focus === "function") {
            back.focus();
        } else if (this.doc && this.doc.activeElement &&
                typeof this.doc.activeElement.blur ===
                    "function" &&
                this.element &&
                typeof this.element.contains ===
                    "function" &&
                this.element.contains(
                    this.doc.activeElement)) {
            // No opener to return to: do not leave focus
            // on a hidden dialog button.
            this.doc.activeElement.blur();
        }

        return true;

    }

    isOpen() {
        return this.open === true;
    }

    handleKeydown(event) {

        if (!this.open || !event || this.submitting) {
            return false;
        }

        if (event.key !== "Escape" && event.key !== "Esc") {
            return false;
        }

        return this.close();

    }

    _applyVisibility() {

        // ---- CP173: THE SHARED CLASSES ARE REBUILT TOO ----
        //
        // This is a className REWRITE, not a classList toggle, so
        // every class the element should carry must appear in
        // BOTH branches. Anything omitted here is silently
        // dropped the first time the dialog opens or closes.
        //
        // .p3d-scrim carries pointer-events: none. Losing it
        // would leave an invisible money dialog able to intercept
        // a click meant for the table underneath.
        this.element.className = this.open
            ? "p3d-scrim p3d-scrim--show p3d-tjoin p3d-tjoin--show"
            : "p3d-scrim p3d-tjoin";

    }

    _row(key, value, tone) {

        const row = this._el("div", "p3d-tjoin__row" +
            (tone === "total" ? " p3d-tjoin__row--total" : ""));

        row.appendChild(this._el("div", "p3d-tjoin__key", key));

        row.appendChild(this._el(
            "div",
            "p3d-tjoin__val" +
                (tone && tone !== "total"
                    ? ` p3d-tjoin__val--${tone}` : ""),
            value
        ));

        return row;

    }

    _render() {

        if (!this.element) {
            return false;
        }

        const el = (t, c, x) => this._el(t, c, x);

        // Step436D: a re-render (balance read landing)
        // detaches the focused button and focus falls to
        // body, outside the modal. Preserve the action.
        if (this.open && this.doc &&
                this.doc.activeElement &&
                typeof this.doc.activeElement
                    .getAttribute === "function") {
            const action = this.doc.activeElement
                .getAttribute("data-action");
            if (action) {
                this._pendingFocusAction = action;
            }
        }
        this.bodyEl.replaceChildren();

        const t = this.tournament;

        if (!t) {
            return false;
        }

        // ---- SUCCESS ----
        if (this.joined) {
            return this._renderJoined();
        }

        // Step355C FinalKnockoutJoin: design title + sub.
        // Rounds are derived from the bracket size only
        // when it is a power of two (4 -> win 2 rounds);
        // anything else omits the claim.
        this.bodyEl.appendChild(
            el("div", "p3d-tjoin__title",
                "JOIN THIS KNOCKOUT?"));

        const maxPlayers = Number(t.maxPlayers);
        const rounds = Number.isInteger(maxPlayers) &&
                maxPlayers >= 2 &&
                (maxPlayers & (maxPlayers - 1)) === 0
            ? Math.log2(maxPlayers) : null;
        const subParts = [
            String(t.name || "Knockout"),
            Number.isFinite(maxPlayers)
                ? `${maxPlayers} players` : null,
            rounds !== null
                ? `win ${rounds} round${rounds === 1 ? "" : "s"}`
                : null
        ].filter(Boolean);
        this.bodyEl.appendChild(el(
            "div", "p3d-tjoin__sub",
            subParts.join(" · ") + "."));

        const rows = el("div", "p3d-tjoin__rows");

        rows.appendChild(this._row(
            "Entry, held now",
            formatUsdt(this.feeUnits, { fixed2: true }),
            "fee"));

        // Step434D: winner-gets is the SERVER's
        // winnerGetsUnits (full bracket, net of fee) - the
        // same figure the lobby and detail pages show.
        // prizePoolUnits is only the gross pool seated so
        // far; labelling it "winner gets" understated the
        // prize (3.00 vs 3.60 on a 4-player 1 USDT bracket)
        // and disagreed with the card the player tapped.
        // Fall back to the pool only when the server did
        // not state winnerGetsUnits. Never computed here.
        const winnerUnits =
            Number.isFinite(Number(t.winnerGetsUnits)) &&
            Number(t.winnerGetsUnits) > 0
                ? Number(t.winnerGetsUnits)
                : Number.isFinite(Number(t.prizePoolUnits))
                    ? Number(t.prizePoolUnits) : null;
        if (winnerUnits !== null) {

            rows.appendChild(this._row(
                "Winner of the knockout gets",
                formatUsdt(winnerUnits, { fixed2: true })));

        }

        if (Number.isFinite(Number(t.registeredPlayers)) &&
            Number.isFinite(Number(t.maxPlayers))) {

            rows.appendChild(this._row(
                "Seats",
                `${t.registeredPlayers} of ${t.maxPlayers} taken`));

        }

        const joinState = typeof t.state === "string"
            ? t.state
            : typeof t.status === "string" ? t.status : "";
        if (["OPEN", "REGISTRATION"].includes(
                joinState.toUpperCase())) {
            rows.appendChild(this._row(
                "Starts", "When the last seat fills"));
        }

        // Step421F1: design rows only (entry / winner /
        // seats / starts). Balance figures appear in the
        // insufficient-balance warning when they matter.
        this.bodyEl.appendChild(rows);

        const notes = el("div", "p3d-tjoin__notes");
        for (const [mark, text, flag] of [
            ["check", "Leave before it starts and your whole " +
                "entry comes back.", false],
            ["flag", "Once it starts the entry stays in the " +
                "pot. Lose a round and you're out.", true]]) {
            const note = el("div", "p3d-tjoin__note" +
                (flag ? " p3d-tjoin__note--flag" : ""));
            const markEl = el("i");
            paintGlyphIcon(markEl, mark, 16);
            note.append(markEl,
                el("span", null, text));
            notes.appendChild(note);
        }
        this.bodyEl.appendChild(notes);

        if (this.insufficient) {
            this._renderInsufficient();
        } else if (this.feeUnits > 0 &&
                (this.bonusUnits || 0) > 0 &&
                this.availableUnits !== null) {
            // Step453D: say which pocket the hold comes from
            // (server splits bonus-first), cash/bonus separate.
            const bonusPart = Math.min(
                this.bonusUnits, this.feeUnits);
            const cashPart = this.feeUnits - bonusPart;
            this.bodyEl.appendChild(el(
                "div", "p3d-tjoin__note",
                `Entry held bonus first: Bonus ` +
                `${formatUsdt(bonusPart)}` +
                (cashPart > 0
                    ? ` + Cash ${formatUsdt(cashPart)}` : "") +
                `. Bonus is playing-only.`));
        }

        if (this.error) {

            // Own properties only. Object.freeze does not detach
            // Object.prototype, so JOIN_ERROR_TEXT.toString and
            // .constructor are truthy and the fallback could not
            // fire for them - a reason of "toString" rendered a
            // native function's source instead of safe copy.
            this.errorEl = el(
                "div", "p3d-tjoin__error",
                Object.prototype.hasOwnProperty.call(
                    JOIN_ERROR_TEXT, this.error)
                    ? JOIN_ERROR_TEXT[this.error]
                    : JOIN_ERROR_TEXT.REGISTRATION_FAILED);

            this.bodyEl.appendChild(this.errorEl);

        }

        if (this.entrySoon) {
            this.bodyEl.appendChild(el(
                "div", "p3d-tjoin__note p3d-tjoin__soon",
                "Deposits are off right now, so no entry " +
                "can be taken yet."));
        }

        this.bodyEl.appendChild(this._buildButtons());
        this._focusDialogAction();

        return true;

    }

    _renderInsufficient() {

        const el = (t, c, x) => this._el(t, c, x);

        const warn = el("div", "p3d-tjoin__warn");

        warn.appendChild(el(
            "div", "p3d-tjoin__warn-title", "INSUFFICIENT BALANCE"));

        warn.appendChild(el(
            "div", "p3d-tjoin__warn-line",
            `Required: ${formatUsdt(this.feeUnits)}`));

        // Step453D: cash and bonus separate, entry total last.
        warn.appendChild(el(
            "div", "p3d-tjoin__warn-line",
            `Cash: ${formatUsdt(this.availableUnits)}`));
        if ((this.bonusUnits || 0) > 0) {
            warn.appendChild(el(
                "div", "p3d-tjoin__warn-line",
                `Bonus (playing only): ` +
                `${formatUsdt(this.bonusUnits)}`));
        }
        warn.appendChild(el(
            "div", "p3d-tjoin__warn-line",
            `Available for entry: ${formatUsdt(this.entryUnits)}`));

        this.bodyEl.appendChild(warn);

        return warn;

    }

    _renderJoined() {

        const el = (t, c, x) => this._el(t, c, x);

        const t = this.tournament;

        const ok = el("div", "p3d-tjoin__ok");

        ok.appendChild(el(
            "div", "p3d-tjoin__ok-title", "✓ YOU'RE IN!"));

        this.bodyEl.appendChild(ok);

        this.bodyEl.appendChild(el(
            "div", "p3d-tjoin__name",
            String(t.name || "KNOCKOUT").toUpperCase()));

        const rows = el("div", "p3d-tjoin__rows");

        rows.appendChild(this._row(
            "ENTRY", formatUsdt(this.feeUnits), "fee"));

        // The count AFTER the join, taken from the server's own
        // response where it sent one. Never incremented locally -
        // a client that added one to its old number would be
        // guessing at a figure the server already knows.
        const joinedTournament = this.joined &&
            this.joined.tournament
            ? this.joined.tournament
            : null;

        const registered = joinedTournament &&
            Number.isFinite(Number(joinedTournament.registeredPlayers))
            ? Number(joinedTournament.registeredPlayers)
            : null;

        const max = joinedTournament &&
            Number.isFinite(Number(joinedTournament.maxPlayers))
            ? Number(joinedTournament.maxPlayers)
            : (Number.isFinite(Number(t.maxPlayers))
                ? Number(t.maxPlayers) : null);

        if (registered !== null && max !== null) {

            rows.appendChild(this._row(
                "PLAYERS", `${registered} / ${max}`));

        }

        rows.appendChild(this._row("STATUS", "REGISTERED"));

        this.bodyEl.appendChild(rows);

        const buttons = el("div", "p3d-tjoin__buttons");

        const view = el(
            "button", "p3d-tjoin__btn p3d-tjoin__btn--confirm",
            "VIEW BRACKET");

        view.type = "button";
        view.setAttribute("data-action", "view");
        this.viewButton = view;

        view.addEventListener("click", () => {

            const id = this.tournament ? this.tournament.id : null;

            this.close();

            if (id && typeof this.onViewTournament === "function") {
                this.onViewTournament(id);
            }

        });

        buttons.appendChild(view);

        this.bodyEl.appendChild(buttons);
        // Step436D: success state - focus its only door.
        if (this.open && typeof view.focus ===
                "function") {
            view.focus();
        }

        return true;

    }

    _buildButtons() {

        const el = (t, c, x) => this._el(t, c, x);

        const row = el("div", "p3d-tjoin__buttons");

        this.cancelButton = el(
            "button", "p3d-tjoin__btn", "NOT NOW");

        this.cancelButton.type = "button";
        this.cancelButton.setAttribute("data-action",
            "cancel");
        this.cancelButton.disabled = this.submitting;

        this.cancelButton.addEventListener("click", () => {

            if (!this.submitting) {
                this.close();
            }

        });

        // A player who cannot afford the fee is offered the
        // EXISTING deposit path rather than a confirm button that
        // would only be refused.
        if (this.insufficient) {

            this.depositButton = el(
                "button", "p3d-tjoin__btn p3d-tjoin__btn--confirm" +
                    (this.entrySoon
                        ? " p3d-tjoin__btn--disabled" : ""),
                this.entrySoon ? "DEPOSIT \u00b7 SOON" : "DEPOSIT");
            this.depositButton.disabled = this.entrySoon;

            this.depositButton.type = "button";
            this.depositButton.setAttribute("data-action",
                "deposit");

            this.depositButton.addEventListener("click", () => {

                this.close();

                if (typeof this.onDeposit === "function") {
                    this.onDeposit();
                }

            });

            row.appendChild(this.depositButton);
            row.appendChild(this.cancelButton);

            this.confirmButton = null;

            return row;

        }

        this.confirmButton = el(
            "button",
            "p3d-tjoin__btn p3d-tjoin__btn--confirm" +
                (this.submitting || this.entrySoon
                    ? " p3d-tjoin__btn--disabled" : ""),
            this.submitting ? "JOINING…"
                : this.entrySoon ? "JOIN · SOON"
                : this.feeUnits > 0
                    ? `JOIN · HOLD ${formatUsdt(this.feeUnits)}`
                    // Step449D: free bracket holds nothing -
                    // lobby reads JOIN \u00b7 FREE, not HOLD 0.
                    : "JOIN · FREE"
        );

        this.confirmButton.type = "button";
        this.confirmButton.setAttribute("data-action",
            "confirm");
        this.confirmButton.disabled =
            this.submitting || this.entrySoon;

        this.confirmButton.addEventListener("click", () => {

            if (!this.submitting) {
                this.confirm();
            }

        });

        row.appendChild(this.confirmButton);
        row.appendChild(this.cancelButton);

        return row;

    }

}
