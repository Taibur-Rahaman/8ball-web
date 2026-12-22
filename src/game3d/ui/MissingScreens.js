// ============================================================
// MISSING SCREENS (Step 214, artboards 21-22, 25-26, 29-30,
// 36-37, 86-87) - the ten boards with no live equivalent.
// ============================================================
//
// One module, five surfaces, all honest-state:
//
//   BallInHandOverlay  21/22  left-handed ball-in-hand: the
//     FIRST FOUL tip sheet + a real PLACE CUE BALL button over
//     the live table. Placement itself stays GameplayScene's
//     placeCueBall() - this only asks. The left-handed flip is
//     applyHandedness(): a class on the HUD root whose CSS
//     mirrors power / spin / fine-aim / shoot to the other
//     thumb. The setting is the real `leftHanded` preference
//     (shared/preferences), toggled in Settings.
//   LossCareView       25/26  third loss in a row. Shown ONLY
//     when the server's own history says the last three
//     decided matches were losses (lossStreakForResult).
//     Every figure is the settled payload's or YourGame's
//     today line; a missing figure is a dash, never invented.
//     No best-shot card: no per-shot record reaches the
//     client, so that design card is omitted, not faked.
//   StreakGoalsView    29/30  day streak (LeagueClient, the
//     server counts), this week's played days and goals from
//     real match history, next streak cue from the server.
//     The streak shield and goal rewards have no server
//     behind them yet: shown SOON / no-reward-promised, never
//     as something already earned or buyable.
//   PrivateLoungeView  36/37  the challenge-waiting screen:
//     a real OPEN challenge the player created, its real
//     expiry countdown, cancel through ChallengeClient.
//     "Send again" has no server resend behind it, so it is
//     NOT rendered as a working button; the copy says the
//     invitee was notified (the server does notify private
//     invitees) and the invite stays open until expiry.
//     Free/unranked wording only when entry is really 0.
//   BuyAvatarView      86/87  honest SOON: avatar buying has
//     no price, currency or server purchase behind it (Sir
//     decision pending), so the BUY button is disabled and
//     labelled SOON, no price is invented, and the real
//     how-to-earn + real balance are shown instead. Owned /
//     in-use avatars say so and offer USE IT NOW for real.
//
// Standing rules kept: deposits OFF (nothing here sells),
// no coins in UI, practice labelled MODEL, reconnect copy
// untouched (120s lives elsewhere), Season Pass stays in
// Profile, no fake data anywhere.


// Step 263 (backlog A11 phase 6): StreakGoalsView,
// PrivateLoungeView and BuyAvatarView (with their models)
// moved verbatim to MissingScreensLazy.js and load through
// ui/lazyView.js on first open; only the instant surfaces
// (BallInHandOverlay, LossCareView) and the pure helpers
// the shell/incoming page need stay eager here. The ms-*
// sheet and BaseView live in missingScreensShared.js.

import { formatUsdt } from "../../shared/money.js";
import { STAKE_TIERS } from "../../match/StakeConfig.js";
import { maskUsername } from
    "../../../shared/identity/maskUsername.js";
import { BaseView, ensureStyle }
    from "./missingScreensShared.js";

/* ------------------------------------------------------------
   Pure logic (tested without a DOM)
   ------------------------------------------------------------ */

export const isVoidRow = (row) => Boolean(row) &&
    (row.void === true || row.status === "VOID" ||
        row.result === "VOID");

/**
 * Leading consecutive losses in newest-first history rows.
 * Void rows are skipped (they decided nothing); a win stops
 * the count. Rows without a boolean `won` stop it too - an
 * unreadable row must never extend a streak claim.
 */
export function consecutiveLosses(history) {

    if (!Array.isArray(history)) {
        return 0;
    }

    let count = 0;

    for (const row of history) {

        if (!row || isVoidRow(row)) {
            continue;
        }

        if (row.won === false) {
            count += 1;
            continue;
        }

        break;

    }

    return count;

}

/**
 * The loss streak INCLUDING the match that just ended.
 * History is read after settlement, so the current match is
 * usually already its first row; when it is not there yet
 * (read raced the write), the current loss counts once on
 * top of the rows before it. Never double-counts.
 */
export function lossStreakForResult({ history, matchId } = {}) {

    const rows = Array.isArray(history) ? history : [];
    const first = rows.find((row) => row && !isVoidRow(row));

    if (first && matchId && first.matchId === matchId) {
        return consecutiveLosses(rows);
    }

    return 1 + consecutiveLosses(rows);

}

/** Loss care shows on a real third (or later) loss in a row. */
export function shouldShowLossCare({ won, settled, streak } = {}) {
    return won === false && settled === true &&
        Number.isInteger(streak) && streak >= 3;
}

/** The venue one step below this entry fee, or null. Pure. */
export function lowerTier(entryFeeUnits, tiers = STAKE_TIERS) {

    if (!Number.isFinite(entryFeeUnits) || entryFeeUnits <= 0) {
        return null;
    }

    let best = null;

    for (const tier of tiers || []) {

        if (tier && Number.isFinite(tier.entryFeeUnits) &&
            tier.entryFeeUnits < entryFeeUnits &&
            (!best || tier.entryFeeUnits > best.entryFeeUnits)) {
            best = tier;
        }

    }

    return best;

}

/** The venue whose entry fee this is, or null (never guessed). */
export function tierForEntry(entryFeeUnits, tiers = STAKE_TIERS) {

    if (!Number.isFinite(entryFeeUnits)) {
        return null;
    }

    return (tiers || []).find(
        (tier) => tier && tier.entryFeeUnits === entryFeeUnits) ||
        null;

}


/** m:ss until an expiry, never negative; null if unknown. */
export function countdownText(expiresAt, nowMs = Date.now()) {

    const at = Date.parse(expiresAt || "");

    if (!Number.isFinite(at)) {
        return null;
    }

    const seconds = Math.max(0, Math.ceil((at - nowMs) / 1000));
    const m = Math.floor(seconds / 60);
    const s = String(seconds % 60).padStart(2, "0");
    return `${m}:${s}`;

}


/**
 * Flip the in-match controls for a left-handed player.
 * Pure DOM class toggle; the CSS below does the mirroring.
 * Returns the state applied.
 */
export function applyHandedness(root, leftHanded) {

    const on = leftHanded === true;

    if (root && root.classList &&
        typeof root.classList.toggle === "function") {
        root.classList.toggle("p3d-left-handed", on);
    }

    return on;

}

/** First-foul tip: shown once per device, then never again. */
export const BALL_IN_HAND_TIP_KEY = "arena.ballInHandTipSeen";

export function tipSeen(storage) {

    try {
        return Boolean(storage &&
            storage.getItem(BALL_IN_HAND_TIP_KEY));
    } catch {
        return false;
    }

}

export function markTipSeen(storage) {

    try {
        if (storage) {
            storage.setItem(BALL_IN_HAND_TIP_KEY, "1");
        }
    } catch {
        // Private mode: the tip may show again; never fatal.
    }

}


/* ------------------------------------------------------------
   21/22 Ball in hand, left-handed
   ------------------------------------------------------------ */

export class BallInHandOverlay {

    /**
     * @param {object} options
     * @param {Function} options.onPlace - asks the scene to
     *   place the cue ball (GameplayScene.placeCueBall)
     * @param {object} [options.storage] - localStorage-like
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        this.doc = options.document ||
            (typeof document !== "undefined" ? document : null);
        this.onPlace = options.onPlace || null;
        this.storage = options.storage ||
            (typeof localStorage !== "undefined"
                ? localStorage : null);
        this.element = null;
        this.visible = false;

        if (this.doc) {

            ensureStyle(this.doc);
            this.element = this.doc.createElement("div");
            this.element.className = "ms-bih";

            this.tipEl = this.doc.createElement("div");
            this.tipEl.className = "ms-bih__tip";
            const kicker = this.doc.createElement("div");
            kicker.className = "ms-kicker";
            kicker.textContent = "First foul · quick tip";
            const words = this.doc.createElement("p");
            words.textContent =
                "Your opponent fouled, so the cue ball is in " +
                "your hand. Drag it anywhere legal on the " +
                "table, then tap Place cue ball.";
            const got = this.doc.createElement("button");
            got.type = "button";
            got.className = "ms-bih__got";
            got.textContent = "GOT IT";
            got.addEventListener("click", () => {
                markTipSeen(this.storage);
                this.tipEl.style.display = "none";
            });
            this.gotButton = got;
            this.tipEl.append(kicker, words, got);

            this.placeButton = this.doc.createElement("button");
            this.placeButton.type = "button";
            this.placeButton.className = "ms-bih__place";
            this.placeButton.textContent = "PLACE CUE BALL";
            this.placeButton.addEventListener("click", () => {
                if (typeof this.onPlace === "function") {
                    this.onPlace();
                }
            });

            this.element.append(this.tipEl, this.placeButton);

        }

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /** Show while ball-in-hand is really active; hide after. */
    setActive(active) {

        this.visible = active === true;

        if (this.element && this.element.classList) {
            this.element.classList.toggle(
                "ms-bih--show", this.visible);
        }

        if (this.visible && this.tipEl) {
            this.tipEl.style.display =
                tipSeen(this.storage) ? "none" : "";
        }

        return this.visible;

    }

}

/* ------------------------------------------------------------
   25/26 Loss, third in a row
   ------------------------------------------------------------ */

export class LossCareView extends BaseView {

    /**
     * Callbacks: onPractice, onLowerVenue(tier), onLimits,
     * onRematch, onHome. Data arrives via show(model) where
     * model = { streak, opponentName, entryFeeUnits,
     * ratingBefore, rating, ratingDelta, balanceUnits,
     * today: {matches, minutes, netUnits} | null }
     */
    constructor(options = {}) {

        super(options);
        this.options = options;
        this.model = null;
        if (this.element) {
            this.element.className += " ms-screen-loss";
        }

        if (this.doc) {
            this._render();
        }

    }

    show(model) {

        this.model = model || null;
        this._render();
        return Boolean(this.model);

    }

    _render() {

        if (!this.doc) {
            return;
        }

        this._clear();
        const m = this.model || {};
        const tier = tierForEntry(m.entryFeeUnits);
        const lower = lowerTier(m.entryFeeUnits);
        const who = m.opponentName
            ? maskUsername(m.opponentName) : null;

        this._head(
            tier ? `${tier.name} · 1 on 1` : "1 on 1",
            who ? `${who} won this one` : "That one got away",
            "Good game. Here's how it went.");

        const grid = this._el("div", "ms-grid");
        const facts = this._card();
        facts.append(
            this._row("Your entry",
                Number.isFinite(m.entryFeeUnits)
                    ? `${formatUsdt(m.entryFeeUnits)}, ` +
                        "not returned"
                    : "—", "ms-value--red"),
            this._row("Rating",
                Number.isFinite(m.ratingBefore) &&
                Number.isFinite(m.rating)
                    ? `${m.ratingBefore} → ${m.rating}` +
                        (Number.isFinite(m.ratingDelta)
                            ? ` (${m.ratingDelta > 0 ? "+" : ""}` +
                                `${m.ratingDelta})`
                            : "")
                    : "—"),
            this._row("Balance",
                Number.isFinite(m.balanceUnits)
                    ? formatUsdt(m.balanceUnits) : "—"));
        grid.appendChild(facts);

        const care = this._card("ms-card--lime");
        const streak = Number.isInteger(m.streak) ? m.streak : 3;
        care.append(
            this._el("span", "ms-tag",
                streak === 3
                    ? "Three losses in a row"
                    : `${streak} losses in a row`),
            this._el("p", "ms-sub",
                "That happens to everyone. If you'd like " +
                "something lighter for the next game:"));
        grid.appendChild(care);
        this.wrap.appendChild(grid);

        const actions = this._el("div",
            "ms-actions ms-actions--care");
        actions.appendChild(this._button(
            "Free practice", "ms-btn--lime",
            () => this.options.onPractice?.(),
            "Against the MODEL computer. No USDT in or out."));

        if (lower) {
            actions.appendChild(this._button(
                lower.name, "",
                () => this.options.onLowerVenue?.(lower),
                `${formatUsdt(lower.entryFeeUnits)} entry, ` +
                    "a lighter table."));
        }

        actions.appendChild(this._button(
            "Take a break", "",
            () => this.options.onLimits?.(),
            "Set a limit or pause paid matches. " +
                "Practice stays open."));
        this.wrap.appendChild(actions);

        const next = this._el("div",
            "ms-actions ms-actions--next");
        const rematch = this._button(
            Number.isFinite(m.entryFeeUnits) &&
            m.entryFeeUnits > 0
                ? `Rematch · ${formatUsdt(m.entryFeeUnits)}`
                : "Rematch",
            "", () => this.options.onRematch?.());
        this.rematchButton = rematch;
        next.append(rematch, this._button(
            "Home", "ms-btn--lime",
            () => this.options.onHome?.()));
        this.wrap.appendChild(next);

        const today = m.today;
        const todayText = today &&
            Number.isFinite(today.matches)
            ? `Today: ${today.matches} ` +
                `${today.matches === 1 ? "match" : "matches"}` +
                (Number.isFinite(today.minutes)
                    ? ` · ${today.minutes} min` : "") +
                (Number.isFinite(today.netUnits)
                    ? ` · net ${formatUsdt(today.netUnits,
                        { sign: true })}`
                    : "")
            : "Today's totals are not available yet.";
        const foot = this._el("div", "ms-row ms-loss-foot");
        foot.append(
            this._el("span", "ms-label", todayText),
            this._button("Set a limit", "",
                () => this.options.onLimits?.()));
        this.wrap.appendChild(foot);

    }

}

