// ============================================================
// MISSING PAGES (Step 223D) - boards that were only partial
// shells in the step214 pixel map (partial 96 / missing 0):
//
//   DailySpinView        5/6   was a Home popup ("collect").
//     Full page now: wheel art, Hourly Bonus + Win Box INSIDE
//     Daily Spin (ChatGPT note, Sir decision), honest SOON -
//     no server spin/hourly/win-box, no odds or prize figures
//     invented; prizes/odds print here before it ever opens.
//     Season XP and cosmetics only, never USDT, never a
//     purchase. Coins stay hidden (daily coin claim dormant).
//   FirstGameView       13/14  had no dedicated screen, only
//     the practice flow. Teach page before the first free
//     practice: MODEL EASY labelled (never "human"/paid),
//     no USDT in or out, Skip for players who know pool.
//   IncomingChallengeView 66/67 was a board card state only.
//     Dedicated page: real challenge, real expiry countdown,
//     entry/pot/fee/winner-gets from the display-fee maths,
//     ACCEPT/DECLINE through the board's own join/decline.
//   PracticeView        7/8   was only a ProtoPopups sheet
//     over Home (Step 247, backlog A7; 223a #3 named Spin +
//     Practice, but Daily Spin already became a full page
//     above, so practice was the remaining popup). Full
//     page now with the same content: MODEL levels labelled
//     (never human/paid), free/unranked, 30 s clock, fixed
//     shot-clock/aim-guide switches, practice-online queue
//     and coach doors. The popup stays only as LobbyView's
//     unwired fallback, like "collect" for Daily Spin.
//   SplashOverlay       34/35  boot had no splash component.
//     Branding-slot art (portrait/landscape), logo slot or
//     text wordmark, "Connecting to the table server", 18+
//     line. Hides when the first real view shows; no fake
//     delay is added.
//
// Standing kept: deposits/payouts OFF (nothing here sells),
// MODEL labelled, coins hidden, reconnect 120s untouched,
// no fake counters/rewards/prices, images via slotUrl().
// ============================================================


// Step 263 (backlog A11 phase 6): DailySpinView and
// PracticeView (with their models) moved verbatim to
// MissingPages223Lazy.js and load through ui/lazyView.js
// on first open; only the teach/instant/boot surfaces
// (FirstGameView, IncomingChallengeView, SplashOverlay)
// stay eager here. The mp-* sheet and BasePage live in
// missingPages223Shared.js.

import { formatUsdt } from "../../shared/money.js";
import {
    modePrizeUnits, platformFeePercentText
} from "../../match/StakeConfig.js";
import { slotUrl } from "./branding.js";
import { countdownText, tierForEntry } from "./MissingScreens.js";
import { BasePage, ensureStyle }
    from "./missingPages223Shared.js";

/* ------------------------------------------------------------
   Pure logic (tested without a DOM)
   ------------------------------------------------------------ */

export const FIRST_GAME_SEEN_KEY = "arena.firstGameGuideSeen";

export function firstGameSeen(storage) {
    try {
        return Boolean(storage &&
            storage.getItem(FIRST_GAME_SEEN_KEY));
    } catch {
        return false;
    }
}

export function markFirstGameSeen(storage) {
    try {
        if (storage) {
            storage.setItem(FIRST_GAME_SEEN_KEY, "1");
        }
    } catch {
        // Private mode: the guide may show again; never fatal.
    }
}

/**
 * The guide is for a genuinely new player: unseen on this
 * device AND no server matches played yet. Unknown match
 * count (null) still shows it once - Skip is one tap - but a
 * known veteran never sees it.
 */
export function shouldShowFirstGame({ seen, matchesPlayed } = {}) {
    if (seen === true) return false;
    if (Number.isInteger(matchesPlayed) && matchesPlayed > 0) {
        return false;
    }
    return true;
}

/**
 * Incoming-challenge model from one real challenge row.
 * Money is the board's own display maths (pot = entries,
 * winner gets pot less the platform fee); a free challenge
 * says so and invents no prize. Challenger name only when
 * the payload carries one (same rule as the board card).
 */
export function incomingModel(challenge, nowMs = Date.now()) {

    if (!challenge || typeof challenge !== "object") {
        return { state: "unknown" };
    }

    const entry = Number.isSafeInteger(challenge.entryFeeUnits)
        ? challenge.entryFeeUnits : 0;
    const size = Number.isInteger(challenge.size) &&
        challenge.size > 1 ? challenge.size : 2;
    const tier = tierForEntry(entry);
    const countdown = countdownText(challenge.expiresAt, nowMs);
    const expired = countdown === "0:00";

    return {
        state: expired ? "expired" : "incoming",
        who: challenge.creatorUsername ||
            challenge.creator?.username || null,
        creatorRating: Number.isInteger(challenge.creatorRating)
            ? challenge.creatorRating : null,
        venueName: tier ? tier.name
            : (typeof challenge.tier === "string" &&
                challenge.tier ? challenge.tier : null),
        entryUnits: entry,
        size,
        potUnits: entry * size,
        feeUnits: entry > 0
            ? entry * size - modePrizeUnits(entry, size) : 0,
        winnerUnits: entry > 0 ? modePrizeUnits(entry, size) : 0,
        feePercentText: platformFeePercentText(),
        countdown,
        canAccept: challenge.canJoin !== false && !expired,
        canDecline: challenge.canDecline === true && !expired,
        acceptLabel: entry > 0
            ? `ACCEPT · ${formatUsdt(entry)}`
            : "ACCEPT · FREE PRACTICE"
    };

}


/* ------------------------------------------------------------
   13/14 First game free practice (teach page)
   ------------------------------------------------------------ */

export class FirstGameView extends BasePage {

    /**
     * Options: onBack, onStart (real practice flow),
     * onSkip. show({ username }) names the player seat with
     * the real username when known, else "You".
     */
    constructor(options = {}) {
        super(options);
        this.username = null;
        if (this.doc) this._render();
    }

    show(model = {}) {
        this._pendingFocusKey = null;
        this.username = model && model.username
            ? String(model.username) : null;
        this._render();
    }

    _render() {
        if (!this.doc) return;
        this._clear();

        this._head("Free practice", "Your first game",
            "Your first game is free practice against the " +
            "computer. Tips show up only when they help.");

        const hero = this._img(
            "table-first-shot-portrait",
            "mp-hero mp-first-hero");
        if (hero) this.wrap.appendChild(hero);

        const card = this._card(
            "mp-card--lime mp-first-seats");
        card.appendChild(
            this._el("span", "mp-tag", "FREE PRACTICE"));
        const seats = this._el("div", "mp-seats");
        const you = this._el("div", "mp-seat");
        you.append(
            this._el("span", "mp-seat-ava",
                (this.username || "You").slice(0, 1)
                    .toUpperCase()),
            this._el("span", null, this.username || "You"),
            this._el("span", "mp-seat-sub", "YOUR BREAK"));
        const cpu = this._el("div", "mp-seat");
        cpu.append(
            this._el("span", "mp-seat-ava", "8"),
            this._el("span", null, "MODEL"),
            this._el("span", "mp-seat-sub", "EASY · COMPUTER"));
        seats.append(you, this._el("span", "mp-vs", "VS"), cpu);
        card.append(
            seats,
            this._el("p", "mp-note",
                "No USDT in or out. The MODEL computer is " +
                "labelled, never a human, and practice is " +
                "never a paid match."));
        this.wrap.appendChild(card);

        const tips = this._card("mp-first-tips");
        const tipList = this._el("div", "mp-tips");
        for (const [word, text] of [
            ["AIM", "Drag on the table to aim."],
            ["POWER", "Pull the power bar down, then let go."],
            ["SPIN", "Tap the cue ball to add spin."],
            ["FINE AIM", "Use fine aim for the last small turn."]
        ]) {
            const tip = this._el("div", "mp-tip");
            tip.append(this._el("b", null, word),
                this._el("span", null, text));
            tipList.appendChild(tip);
        }
        tips.append(
            this._el("span", "mp-kicker", "How a shot works"),
            tipList);
        this.wrap.appendChild(tips);

        const actions = this._el("div",
            "mp-actions mp-first-actions");
        actions.append(
            this._button("Start free practice", "mp-btn--lime",
                () => this.options.onStart?.(),
                "Against the MODEL computer · EASY first"),
            this._button("Skip, I know pool", "",
                () => this.options.onSkip?.()));
        this.wrap.appendChild(actions);
        this._restoreFocus();
    }

}


/* ------------------------------------------------------------
   66/67 Incoming challenge (dedicated page)
   ------------------------------------------------------------ */

export class IncomingChallengeView extends BasePage {

    /**
     * Options: onBack, onAccept(challenge), onDecline(challenge)
     * - the board's own join/decline in production, so no new
     * money path exists here. show(challenge, { balanceUnits,
     * myRating }) with real figures or dashes.
     */
    constructor(options = {}) {
        super(options);
        this.challenge = null;
        this.balanceUnits = null;
        this.myRating = null;
        this._timer = null;
        this._acting = false;
        if (this.doc) this._render();
    }

    show(challenge, extra = {}) {
        this._pendingFocusKey = null;
        this._statusText = "";
        this.challenge = challenge || null;
        this.balanceUnits = Number.isSafeInteger(
            extra.balanceUnits) ? extra.balanceUnits : null;
        this.myRating = Number.isInteger(extra.myRating)
            ? extra.myRating : null;
        this._acting = false;
        this._render();
        this._syncTimer();
    }

    stop() {
        if (this._timer) {
            clearInterval(this._timer);
            this._timer = null;
        }
    }

    _syncTimer() {
        this.stop();
        if (!this.challenge || !this.challenge.expiresAt ||
            typeof setInterval !== "function") {
            return;
        }
        this._timer = setInterval(() => {
            const model = incomingModel(this.challenge);
            if (this.countEl) {
                this.countEl.textContent = model.countdown
                    ? `${model.countdown} left to answer` : "";
            }
            if (model.state === "expired") {
                this.stop();
                this._render();
            }
        }, 1000);
        if (this._timer && typeof this._timer.unref === "function") {
            this._timer.unref();
        }
    }

    async _act(handler) {
        if (this._acting || typeof handler !== "function" ||
            !this.challenge) {
            return;
        }
        this._acting = true;
        this._render();
        let result = null;
        try {
            result = await handler(this.challenge);
        } catch {
            result = null;
        }
        this._acting = false;
        if (result && result.ok === false) {
            this._statusText = result.reason
                ? `Could not do that: ${result.reason}`
                : "Could not do that. Try again from the board.";
            this._render();
            return;
        }
        this.stop();
        if (typeof this.onBack === "function") this.onBack();
    }

    _render() {
        if (!this.doc) return;
        this._clear();
        const model = incomingModel(this.challenge);
        const venue = model.venueName || "Challenge";

        this._head(`Challenge · ${venue}`, "Incoming challenge",
            model.who
                ? `${model.who} challenges you.`
                : "A friend challenges you.");

        const seatsCard = this._card(
            "mp-card--lime mp-incoming-seats");
        const seats = this._el("div", "mp-seats");
        const you = this._el("div", "mp-seat");
        you.append(
            this._el("span", "mp-seat-ava", "Y"),
            this._el("span", null, "You"),
            this._el("span", "mp-seat-sub",
                this.myRating !== null
                    ? `RATING ${this.myRating}` : "RATING —"));
        const them = this._el("div", "mp-seat");
        them.append(
            this._el("span", "mp-seat-ava",
                (model.who || "C").slice(0, 1).toUpperCase()),
            this._el("span", null, model.who || "Challenger"),
            this._el("span", "mp-seat-sub",
                model.creatorRating !== null
                    ? `RATING ${model.creatorRating}`
                    : "RATING —"));
        seats.append(you, this._el("span", "mp-vs", "VS"), them);
        seatsCard.appendChild(seats);
        this.countEl = this._el("div", "mp-count",
            model.state === "expired"
                ? "Expired"
                : model.countdown
                    ? `${model.countdown} left to answer` : "");
        seatsCard.appendChild(this.countEl);
        this.wrap.appendChild(seatsCard);

        const money = this._card("mp-incoming-money");
        if (model.entryUnits > 0) {
            money.append(
                this._row("Entry, held when you accept",
                    formatUsdt(model.entryUnits)),
                this._row(model.size === 2
                        ? "Pot, two entries"
                        : `Pot (${model.size} players)`,
                    formatUsdt(model.potUnits)),
                this._row(`Fee, ${model.feePercentText}`,
                    formatUsdt(model.feeUnits)),
                this._row("Winner gets",
                    formatUsdt(model.winnerUnits),
                    "mp-value--lime"),
                this._row("Your balance",
                    Number.isSafeInteger(this.balanceUnits)
                        ? formatUsdt(this.balanceUnits) : "—"));
        } else {
            money.append(
                this._row("Entry", "Free practice"),
                this._row("Prize", "None — practice"));
        }
        money.appendChild(this._el("p", "mp-note",
            model.entryUnits > 0
                ? "Their entry is already held. Accepting " +
                  "holds yours and starts the table; " +
                  "declining costs nothing and their stake " +
                  "is refunded. The server plays every shot " +
                  "and pays the winner."
                : "Free practice — nothing is held and no " +
                  "prize is paid."));
        this.wrap.appendChild(money);

        // Step 230 L2: accept/decline failure and the
        // transition to Expired are announced once via a
        // polite live region (the 1s countdown itself is
        // correctly not live).
        this.statusEl = this._el("p",
            "mp-status mp-incoming-status",
            this._statusText ||
            (model.state === "expired"
                ? "This challenge has expired." : ""));
        this.statusEl.setAttribute?.("role", "status");
        this.statusEl.setAttribute?.("aria-live", "polite");
        this.wrap.appendChild(this.statusEl);

        const actions = this._el("div",
            "mp-actions mp-incoming-actions");
        const accept = this._button(model.acceptLabel,
            "mp-btn--lime",
            () => this._act(this.options.onAccept));
        accept.disabled = this._acting || !model.canAccept;
        actions.appendChild(accept);
        if (model.canDecline) {
            const decline = this._button("Decline",
                "mp-btn--danger",
                () => this._act(this.options.onDecline));
            decline.disabled = this._acting;
            actions.appendChild(decline);
        }
        this.wrap.appendChild(actions);
        this._restoreFocus();
    }

}

/* ------------------------------------------------------------
   34/35 Splash (boot overlay, never a registered view)
   ------------------------------------------------------------ */

export class SplashOverlay {

    constructor(options = {}) {
        this.doc = options.document ||
            (typeof document !== "undefined" ? document : null);
        this.element = null;
        this.visible = false;
        if (!this.doc) return;
        ensureStyle(this.doc);
        const el = (tag, cls, text) => {
            const node = this.doc.createElement(tag);
            if (cls) node.className = cls;
            if (text !== undefined) node.textContent = text;
            return node;
        };
        this.element = el("div", "mp-splash");
        // Step 230 L3: no role=status/aria-label on the
        // whole splash - the label overrode the 18+ legal
        // line and logo for AT. Status lives on the
        // connecting line only; legal text stays plain.
        // Step 235 (F2): <picture> with a landscape <source>
        // so only the matching orientation is fetched (the
        // old pair of <img>s downloaded both, ~362 KB cold,
        // with CSS hiding one). Rotating mid-splash still
        // swaps art, exactly as the CSS switch did. The
        // source carries data-brand-slot so a branding
        // payload landing later re-points its srcset
        // (branding.js refreshBrandingImages).
        const portraitUrl = slotUrl("splash-portrait");
        const landscapeUrl = slotUrl("splash-landscape");
        if (portraitUrl || landscapeUrl) {
            const picture = el("picture", "mp-splash__bg");
            if (portraitUrl && landscapeUrl) {
                const source = el("source");
                source.setAttribute?.("media",
                    "(orientation: landscape)");
                source.setAttribute?.("srcset", landscapeUrl);
                source.setAttribute?.("data-brand-slot",
                    "splash-landscape");
                picture.appendChild(source);
            }
            const img = el("img");
            img.setAttribute?.("src",
                portraitUrl || landscapeUrl);
            img.setAttribute?.("alt", "");
            img.setAttribute?.("decoding", "async");
            img.setAttribute?.("data-brand-slot",
                portraitUrl
                    ? "splash-portrait" : "splash-landscape");
            img.onerror = () => { img.style.display = "none"; };
            picture.appendChild(img);
            this.element.appendChild(picture);
        }
        const logoUrl = slotUrl("logo");
        if (logoUrl) {
            const logo = el("img", "mp-splash__logo");
            logo.setAttribute?.("src", logoUrl);
            logo.setAttribute?.("alt", "8BallX");
            logo.setAttribute?.("decoding", "async");
            logo.setAttribute?.("data-brand-slot", "logo");
            logo.onerror = () => { logo.style.display = "none"; };
            this.element.appendChild(logo);
        } else {
            const word = el("div", "mp-splash__word");
            word.append(
                this.doc.createTextNode
                    ? this.doc.createTextNode("8BALL ")
                    : el("span", null, "8BALL "),
                el("span", null, "X"));
            this.element.appendChild(word);
        }
        const connect = el("div", "mp-splash__connect",
            "Connecting to the table server");
        connect.setAttribute?.("role", "status");
        const spin = el("div", "mp-splash__spin");
        spin.setAttribute?.("aria-hidden", "true");
        this.element.append(
            el("div", "mp-splash__tag", "COMPETITIVE POOL"),
            spin,
            connect,
            el("div", "mp-splash__legal",
                "18+ only. Real-money play. Set limits " +
                "any time in Settings."));
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
            this.visible = true;
        }
        return this.element;
    }

    /** Fade out and detach; safe to call more than once. */
    hide() {
        if (!this.element || !this.visible) return false;
        this.visible = false;
        if (this.element.classList) {
            this.element.classList.add("mp-splash--hide");
        }
        const node = this.element;
        const detach = () => {
            if (node.parentNode &&
                typeof node.parentNode.removeChild === "function") {
                node.parentNode.removeChild(node);
            } else if (typeof node.remove === "function") {
                node.remove();
            }
        };
        if (typeof setTimeout === "function") {
            const t = setTimeout(detach, 300);
            if (t && typeof t.unref === "function") t.unref();
        } else {
            detach();
        }
        return true;
    }

}
