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
//     practice: Easy vs the computer (never "human"/paid),
//     no USDT in or out, Skip for players who know pool.
//   IncomingChallengeView 66/67 was a board card state only.
//     Dedicated page: real challenge, real expiry countdown,
//     entry/pot/fee/winner-gets from the display-fee maths,
//     ACCEPT/DECLINE through the board's own join/decline.
//   PracticeView        7/8   was only a ProtoPopups sheet
//     over Home (Step 247, backlog A7; 223a #3 named Spin +
//     Practice, but Daily Spin already became a full page
//     above, so practice was the remaining popup). Full
//     page now with the same content: Easy/Medium/Hard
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
// computer disclosed, coins hidden, reconnect 120s,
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
import { protoAvatar } from "./protoPage.js";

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
    const expired = countdown === "00:00";

    return {
        state: expired ? "expired" : "incoming",
        who: challenge.creatorUsername ||
            challenge.creator?.username || null,
        creatorRating: Number.isInteger(challenge.creatorRating)
            ? challenge.creatorRating : null,
        creatorAvatar: typeof challenge.creatorAvatar === "string"
            ? challenge.creatorAvatar
            : (typeof challenge.creator?.avatar === "string"
                ? challenge.creator.avatar : null),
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
        if (this.element) {
            this.element.className += " mp-screen-first";
        }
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

        // Step353 batch7 (FinalFirstShotP/L): on-table
        // overlay teach surface - top bar, VS row, table
        // stage with callouts + rail labels, bottom note.
        // Computer disclosure stays explicit (deliberate).
        const top = this._el("div", "mp-first-top");
        const skipTop = this._button("Skip, I know pool",
            "mp-first-skip", () => this.options.onSkip?.());
        top.append(
            this._el("span", "mp-first-pill", "FREE PRACTICE"),
            this._el("span", "mp-first-nousdt",
                "No USDT in or out"),
            skipTop);
        this.wrap.appendChild(top);
        this.wrap.appendChild(this._el("h1",
            "mp-first-sr", "Your first game"));

        const vs = this._el("div", "mp-first-vs");
        const you = this._el("div", "mp-first-seat");
        you.append(
            this._el("span", "mp-seat-ava",
                (this.username || "You").slice(0, 1)
                    .toUpperCase()),
            this._el("span", "mp-first-seat-words", ""));
        you.children[1].append(
            this._el("b", null, this.username || "You"),
            this._el("span", "mp-seat-sub", "YOUR BREAK"));
        const cpu = this._el("div",
            "mp-first-seat mp-first-seat--cpu");
        const cpuWords = this._el("span",
            "mp-first-seat-words", "");
        cpuWords.append(
            this._el("b", null, "Computer"),
            this._el("span", "mp-seat-sub",
                "Easy"));
        cpu.append(cpuWords,
            this._el("span", "mp-seat-ava", "8"));
        vs.append(you, this._el("span", "mp-vs", "VS"), cpu);
        this.wrap.appendChild(vs);

        // Step421A1: controls OUTSIDE the table like the
        // design - left rail (EXIT + spin/fine, landscape),
        // table centre keeping its rails + aspect, right
        // rail (free pill + spin portrait / power).
        const board = this._el("div", "mp-first-board");
        const leftRail = this._el("div",
            "mp-first-rail mp-first-rail--left");
        const exitBtn = this._el("button",
            "mp-first-exit", "EXIT");
        exitBtn.type = "button";
        exitBtn.setAttribute?.("aria-label",
            "Exit first game");
        exitBtn.addEventListener("click",
            () => this.options.onBack?.());
        const leftDecor = this._el("div",
            "mp-first-rail mp-first-rail--decor");
        leftDecor.setAttribute?.("aria-hidden", "true");
        leftDecor.append(
            this._el("span", "mp-first-spinball", ""),
            this._el("span", "mp-first-rail-lab", "SPIN"),
            this._el("span", "mp-first-fine", ""),
            this._el("span", "mp-first-rail-lab",
                "FINE AIM"));
        leftRail.append(exitBtn, leftDecor);
        const stage = this._el("div", "mp-first-stage");
        const hero = this._img(
            "table-first-shot-portrait",
            "mp-hero mp-first-hero mp-first-hero--p");
        if (hero) stage.appendChild(hero);
        const heroL = this._img(
            "table-first-shot-landscape",
            "mp-hero mp-first-hero mp-first-hero--l");
        if (heroL) stage.appendChild(heroL);
        stage.append(
            this._el("span", "mp-first-callout " +
                "mp-first-callout--power",
                "Pull the power bar down, then let go"),
            this._el("span", "mp-first-callout " +
                "mp-first-callout--aim",
                "Drag on the table to aim"));
        const rail = this._el("div",
            "mp-first-rail mp-first-rail--right");
        rail.setAttribute?.("aria-hidden", "true");
        rail.append(
            this._el("span", "mp-first-rail-pill",
                "PRACTICE FREE"),
            this._el("span", "mp-first-spinball", ""),
            this._el("span",
                "mp-first-rail-lab mp-first-spin-lab",
                "SPIN"),
            this._el("span",
                "mp-first-rail-lab mp-first-rail-lab--lime",
                "POWER"),
            this._el("span", "mp-first-power", ""),
            this._el("span", "mp-first-rail-lab",
                "FINE AIM"));
        board.append(leftRail, stage, rail);
        this.wrap.appendChild(board);

        this.wrap.appendChild(this._el("p",
            "mp-first-note",
            "Your first game is free practice against " +
            "the computer. Tips show up only when they " +
            "help. Your opponent is the computer, " +
            "never a human, and practice is never a " +
            "paid match."));

        const actions = this._el("div",
            "mp-actions mp-first-actions");
        // Step421A1: one SKIP (top row, design) - the
        // duplicate bottom SKIP button is gone; START is
        // the single primary action under the table.
        actions.append(
            this._button("Start free practice", "mp-btn--lime",
                () => this.options.onStart?.(),
                "Practice vs the computer \u00b7 Easy first"));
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
        this.myAvatar = typeof extra.myAvatar === "string"
            ? extra.myAvatar : null;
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
                    ? model.countdown : "";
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

        // Step353 batch3 (FinalIncomingP/L): kicker + seats
        // carry the who; the old title+sub stack pushed the
        // money/CTA down (L CTA was below the fold).
        this._topbar(Number.isSafeInteger(this.balanceUnits)
            ? formatUsdt(this.balanceUnits, { fixed2: true })
            : null);
        // Step421B1: no back chip in the design while
        // DECLINE is offered; keep it when decline is not
        // available so the page is never a trap.
        this._head(`Challenge · ${venue}`, "Incoming challenge",
            null, { back: !model.canDecline });

        const seatsCard = this._card(
            "mp-card--lime mp-incoming-seats");
        const seats = this._el("div", "mp-seats");
        const you = this._el("div", "mp-seat");
        you.append(
            protoAvatar(this.doc, this.myAvatar || null,
                "You", 6.4, null,
                { slot: "avatar-player-you" }),
            this._el("span", null, "You"),
            this._el("span", "mp-seat-sub",
                this.myRating !== null
                    ? `Rating ${this.myRating.toLocaleString("en-US")}`
                    : "Rating —"));
        const them = this._el("div", "mp-seat");
        them.append(
            protoAvatar(this.doc, model.creatorAvatar,
                model.who || "Challenger", 6.4, null,
                { emblem: "crown" }),
            this._el("span", null, model.who || "Challenger"),
            this._el("span", "mp-seat-sub",
                Number.isInteger(model.creatorRating)
                    ? `Rating ${model.creatorRating.toLocaleString("en-US")}`
                    : "Rating —"));
        seats.append(you, this._el("span", "mp-vs", "VS"), them);
        seatsCard.appendChild(seats);
        this.countEl = this._el("div", "mp-count",
            model.state === "expired"
                ? "Expired" : model.countdown || "");
        seatsCard.append(this.countEl,
            this._el("div", "mp-count-sub",
                model.state === "expired" ? "" : "left to answer"));
        this.wrap.appendChild(seatsCard);

        const money = this._card("mp-incoming-money");
        if (model.entryUnits > 0) {
            // Step421B1: design two-decimal money (1.80).
            const f2 = (u) => formatUsdt(u, { fixed2: true });
            money.append(
                this._row("Entry, held when you accept",
                    f2(model.entryUnits)),
                this._row(model.size === 2
                        ? "Pot, two entries"
                        : `Pot (${model.size} players)`,
                    f2(model.potUnits)),
                this._row(`Fee, ${model.feePercentText}`,
                    f2(model.feeUnits)),
                this._row("Winner gets",
                    f2(model.winnerUnits),
                    "mp-value--gold"));
        } else {
            money.append(
                this._row("Entry", "Free practice"),
                this._row("Prize", "None — practice"));
        }
        // Step353 batch3: design trust check-lines (real
        // figures only; balance line only when known).
        const trust = this._el("div", "mp-trust");
        const lines = model.entryUnits > 0
            ? [`${model.who || "Their"}'s entry is already held.`,
               ...(Number.isSafeInteger(this.balanceUnits)
                   ? [`Your balance is ${formatUsdt(
                       this.balanceUnits, { fixed2: true })}.`]
                   : []),
               "The server plays every shot and pays the winner."]
            : ["Free practice — nothing is held and no prize is paid.",
               "The server plays every shot."];
        for (const line of lines) {
            const row = this._el("p", "mp-trust-line");
            row.append(this._el("span", "mp-check", "✓"),
                this._el("span", null, line));
            trust.appendChild(row);
        }
        this.wrap.appendChild(money);
        this.wrap.appendChild(trust);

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
            const decline = this._button("DECLINE",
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
   Step353 batch3: Challenge sent / Waiting (FinalWaitingP/L)
   Dedicated page - before this the sent state was only a
   ChallengesBoard card (audit B: 8%/8%, page missing).
   Real data only: invitee name only when the payload (or
   the board's own invite name) carries it, held figure from
   the challenge entry, notified line only for a private
   invite (the server notifies that friend - board contract).
   Step421P0: TURN ON card requests the browser's real
   Notification permission (injectable for tests) and
   shows the real state; copy stays honest that push
   delivery is not open yet - no fake hear-back promise.
   Cancel goes through the board's existing cancel path
   (onCancel handler) / ChallengeClient.cancel in main.
   ------------------------------------------------------------ */

export function waitingModel(challenge, inviteeName = null,
    nowMs = Date.now()) {
    if (!challenge || typeof challenge !== "object") {
        return { state: "unknown" };
    }
    const entry = Number.isSafeInteger(challenge.entryFeeUnits)
        ? challenge.entryFeeUnits : 0;
    const size = Number.isInteger(challenge.size) &&
        challenge.size > 1 ? challenge.size : 2;
    const tier = tierForEntry(entry);
    const countdown = countdownText(challenge.expiresAt, nowMs);
    const who = inviteeName || challenge.invitedUsername ||
        challenge.inviteeUsername || null;
    return {
        state: countdown === "00:00" ? "expired" : "waiting",
        who,
        isPrivate: challenge.isPrivate === true,
        venueName: tier ? tier.name
            : (typeof challenge.tier === "string" &&
                challenge.tier ? challenge.tier : null),
        entryUnits: entry,
        size,
        winnerUnits: entry > 0 ? modePrizeUnits(entry, size) : 0,
        countdown,
        canCancel: challenge.canCancel !== false &&
            countdown !== "00:00",
        cancelLabel: entry > 0
            ? `CANCEL AND GET ${formatUsdt(entry)} BACK`
            : "CANCEL INVITE"
    };
}

/**
 * Real browser-notification permission state for the
 * TURN ON card: unsupported | granted | denied | default.
 * Never invents a state the browser did not report.
 */
export function notificationState(api) {
    if (!api || typeof api.requestPermission !== "function" ||
            typeof api.permission !== "string") {
        return "unsupported";
    }
    return ["granted", "denied", "default"].includes(
        api.permission) ? api.permission : "unsupported";
}

export class ChallengeSentView extends BasePage {

    /**
     * Options: onBack, onCancel(challenge) - the board's own
     * cancel in production. show(challenge, inviteeName).
     */
    constructor(options = {}) {
        super(options);
        this.challenge = null;
        this.inviteeName = null;
        this._timer = null;
        this._acting = false;
        this._notifyBusy = false;
        if (this.doc) this._render();
    }

    _notificationApi() {
        if (this.options.notificationApi !== undefined) {
            return this.options.notificationApi;
        }
        return typeof globalThis !== "undefined"
            ? globalThis.Notification : null;
    }

    async _turnOnNotifications() {
        const api = this._notificationApi();
        if (this._notifyBusy ||
                notificationState(api) !== "default") return;
        this._notifyBusy = true;
        // Step451A: paint in place - a full _render
        // rebuilt the whole waiting page (cancel node
        // included) on TURN ON (probe P+L).
        this._paintNotify();
        try {
            await api.requestPermission();
        } catch {
            // Permission API refused/threw: state re-read
            // below stays whatever the browser reports.
        }
        this._notifyBusy = false;
        if (!this._paintNotify()) this._render();
    }

    /** Notify card state on the existing nodes. */
    _paintNotify() {
        const btn = this._turnOnBtn;
        if (!btn) return false;
        const state = notificationState(
            this._notificationApi());
        // Step452A: never disable the focused TURN ON
        // while the permission prompt is in flight -
        // disabling drops focus to <body> (venues rule);
        // _turnOnNotifications already guards re-entry.
        btn.disabled = false;
        btn.setAttribute?.("aria-busy",
            String(this._notifyBusy));
        btn.textContent = state === "granted"
            ? "ON" : "TURN ON";
        btn.setAttribute?.("aria-pressed",
            String(state === "granted"));
        if (state === "granted") {
            btn.setAttribute?.("aria-disabled", "true");
            if (btn.style) {
                btn.style.opacity = ".65";
                btn.style.cursor = "default";
            }
        }
        const note = this._notifyNoteEl;
        if (note) {
            note.textContent = state === "granted"
                ? "Allowed on this phone. Push is not " +
                  "open yet, so also check Challenges " +
                  "for the answer."
                : state === "denied"
                ? "Blocked in your browser settings. " +
                  "Check Challenges for the answer."
                : state === "unsupported"
                ? "Notifications are not available " +
                  "on this phone/browser yet \u2014 check " +
                  "Challenges for the answer."
                : "Allow notifications on this phone. " +
                  "Push is not open yet, so also check " +
                  "Challenges for the answer.";
        }
        return true;
    }

    show(challenge, inviteeName = null, extra = {}) {
        this._pendingFocusKey = null;
        this._statusText = "";
        this.challenge = challenge || null;
        this.inviteeName = inviteeName || null;
        this.balanceUnits = Number.isSafeInteger(
            extra.balanceUnits) ? extra.balanceUnits : null;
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
            typeof setInterval !== "function") return;
        this._timer = setInterval(() => {
            const model = waitingModel(
                this.challenge, this.inviteeName);
            if (this.countEl) {
                this.countEl.textContent = model.countdown || "";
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

    async _cancel() {
        if (this._acting ||
            typeof this.options.onCancel !== "function" ||
            !this.challenge) return;
        this._acting = true;
        // Step451A: busy/failure paint in place, no
        // whole-page rebuild (probe: cancel node lost).
        // Step452A: disabling the focused cancel dropped
        // focus to <body> and failure never handed it back
        // (probe P+L); remember and restore it.
        const hadFocus = this.doc && this._cancelBtn &&
            this.doc.activeElement === this._cancelBtn;
        if (this._cancelBtn) this._cancelBtn.disabled = true;
        let result = null;
        try {
            result = await this.options.onCancel(this.challenge);
        } catch {
            result = null;
        }
        this._acting = false;
        if (result && result.ok === false) {
            this._statusText =
                "Could not cancel. Try again from Challenges.";
            if (this._cancelBtn) {
                this._cancelBtn.disabled = false;
            }
            if (this.statusEl) {
                this.statusEl.textContent = this._statusText;
            } else {
                this._render();
            }
            if (hadFocus && this._cancelBtn &&
                    !this._cancelBtn.disabled &&
                    typeof this._cancelBtn.focus ===
                        "function") {
                try {
                    this._cancelBtn.focus(
                        { preventScroll: true });
                } catch { this._cancelBtn.focus(); }
            }
            return;
        }
        this.stop();
        if (typeof this.onBack === "function") this.onBack();
    }

    _render() {
        if (!this.doc) return;
        this._clear();
        const model = waitingModel(
            this.challenge, this.inviteeName);
        this._topbar(Number.isSafeInteger(this.balanceUnits)
            ? formatUsdt(this.balanceUnits, { fixed2: true })
            : null);
        this._head(null, "Challenge sent", null);

        const hero = this._card("mp-card--lime mp-waiting-hero");
        hero.appendChild(this._el("span", "mp-waiting-ava",
            (model.who || "?").slice(0, 1).toUpperCase()));
        hero.appendChild(this._el("div", "mp-waiting-for",
            "Waiting for"));
        hero.appendChild(this._el("div", "mp-waiting-who",
            model.who || (model.isPrivate
                ? "your friend" : "a player")));
        this.countEl = this._el("div", "mp-count mp-waiting-count",
            model.state === "expired"
                ? "Expired" : model.countdown || "");
        hero.appendChild(this.countEl);
        const venueWords = model.venueName
            ? model.venueName.toLowerCase()
                .replace(/\b\w/g, (c) => c.toUpperCase())
            : model.venueName;
        const sub = [venueWords,
            model.entryUnits > 0
                ? `win ${formatUsdt(model.winnerUnits, { fixed2: true })}`
                : "free practice"].filter(Boolean).join(" · ");
        if (sub) {
            hero.appendChild(
                this._el("div", "mp-waiting-sub", sub));
        }
        this.wrap.appendChild(hero);

        const card = this._card("mp-waiting-card");
        const check = (title, note, icon = "✓") => {
            const row = this._el("div", "mp-waiting-row");
            row.append(this._el("span",
                icon === "✓" ? "mp-check"
                    : "mp-check mp-check--clock", icon));
            const words = this._el("span", "mp-waiting-words");
            words.append(this._el("b", null, title),
                this._el("span", null, note));
            row.appendChild(words);
            card.appendChild(row);
        };
        if (model.entryUnits > 0) {
            check(`Your ${formatUsdt(model.entryUnits)} is held`,
                "Comes back in full if no match starts.");
        } else {
            check("Free practice",
                "Nothing is held, so nothing is owed.");
        }
        if (model.isPrivate && model.who) {
            check(`${model.who} has been notified`,
                "In the app. They can answer from Challenges.");
        } else if (!model.isPrivate) {
            check("Open on the board",
                "Anyone can accept it from Challenges.");
        }
        check("Waiting for the answer",
            "The table opens from Challenges when they accept.",
            "◷");
        this.wrap.appendChild(card);

        const note = this._card(
            "mp-waiting-note mp-waiting-notify");
        const notifyState = notificationState(
            this._notificationApi());
        const notifyWords = this._el("span",
            "mp-waiting-notify-words");
        this._notifyNoteEl = this._el("span", "mp-note",
                notifyState === "granted"
                    ? "Allowed on this phone. Push is not " +
                      "open yet, so also check Challenges " +
                      "for the answer."
                    : notifyState === "denied"
                    ? "Blocked in your browser settings. " +
                      "Check Challenges for the answer."
                    : notifyState === "unsupported"
                    ? "Notifications are not available " +
                      "on this phone/browser yet — check " +
                      "Challenges for the answer."
                    : "Allow notifications on this phone. " +
                      "Push is not open yet, so also check " +
                      "Challenges for the answer.");
        notifyWords.append(
            this._el("b", null,
                "Notifications on this phone"),
            this._notifyNoteEl);
        const bellIcon = this._el("span",
            "mp-waiting-bell");
        bellIcon.setAttribute?.("aria-hidden", "true");
        try {
            bellIcon.innerHTML = "<svg width=\"20\" " +
                "height=\"20\" viewBox=\"0 0 24 24\" " +
                "fill=\"none\" stroke=\"currentColor\" " +
                "stroke-width=\"1.8\">" +
                "<path d=\"M6 9a6 6 0 1 1 12 0c0 5 2 6 " +
                "2 6H4s2-1 2-6\"/>" +
                "<path d=\"M10 20a2 2 0 0 0 4 0\"/></svg>";
        } catch { /* fake DOMs */ }
        note.append(bellIcon, notifyWords);
        this._turnOnBtn = null;
        if (notifyState === "default" ||
                notifyState === "granted") {
            const turnOn = this._button(
                notifyState === "granted" ? "ON" : "TURN ON",
                "mp-waiting-turnon",
                () => this._turnOnNotifications());
            // Step444B: label flips TURN ON -> ON, so the
            // label-keyed focus restore missed its twin
            // and parked focus on Back (probe P+L, ring
            // visible top-left). Stable focus key, and
            // granted ON stays focusable (aria-disabled;
            // the handler already no-ops unless default)
            // so focus lands back on ON. Busy still
            // disables + parks, then restores here.
            turnOn.disabled = this._notifyBusy;
            turnOn.setAttribute?.("data-focus-key",
                "waiting-turn-on");
            if (notifyState === "granted") {
                turnOn.setAttribute?.("aria-disabled",
                    "true");
                // Same muted look the [disabled] rule gave.
                if (turnOn.style) {
                    turnOn.style.opacity = ".65";
                    turnOn.style.cursor = "default";
                }
            }
            turnOn.setAttribute?.("aria-pressed",
                String(notifyState === "granted"));
            turnOn.setAttribute?.("data-surface",
                "waiting-turn-on");
            this._turnOnBtn = turnOn;
            note.appendChild(turnOn);
        }
        this.wrap.appendChild(note);

        this.statusEl = this._el("p",
            "mp-status mp-waiting-status",
            this._statusText ||
            (model.state === "expired"
                ? "This challenge has expired. Any held " +
                  "entry comes back in full." : ""));
        this.statusEl.setAttribute?.("role", "status");
        this.statusEl.setAttribute?.("aria-live", "polite");
        this.wrap.appendChild(this.statusEl);

        const actions = this._el("div",
            "mp-actions mp-waiting-actions");
        this._cancelBtn = null;
        if (model.canCancel) {
            const cancel = this._button(model.cancelLabel,
                "mp-btn--danger", () => this._cancel());
            cancel.disabled = this._acting;
            this._cancelBtn = cancel;
            actions.appendChild(cancel);
        }
        this.wrap.appendChild(actions);
        this.wrap.appendChild(this._el("p", "mp-note mp-waiting-leave",
            "You can leave this screen. " +
            "The challenge stays open."));
        this._restoreFocus();
    }

}

export { ChallengeSentView as WaitingView };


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
                    ? this.doc.createTextNode("8BALL")
                    : el("span", null, "8BALL"),
                el("span", null, "X"));
            this.element.appendChild(word);
        }
        const connect = el("div", "mp-splash__connect",
            "Connecting to the table server");
        connect.setAttribute?.("role", "status");
        // Step 353 batch 2: design progress bar (220x6,
        // fill ~62%) instead of the spinner. Indeterminate
        // boot progress - no percentage is claimed.
        const bar = el("div", "mp-splash__bar");
        bar.setAttribute?.("aria-hidden", "true");
        bar.appendChild(el("i", "mp-splash__bar-fill"));
        this.connectEl = connect;
        this.barEl = bar;
        // Step412 FinalOffline: dedicated offline state on the
        // splash - "Can't reach the table server" + TRY AGAIN
        // 180x46 lime, 18+ footer stays. Hidden until offline.
        this.offlineEl = el("div", "mp-splash__offline",
            "Can't reach the table server");
        this.offlineEl.setAttribute?.("role", "alert");
        this.offlineEl.style.display = "none";
        // Step421F1 design explainer under the heading.
        this.offlineNoteEl = el("div",
            "mp-splash__offline-note",
            "Check your connection. Your balance and " +
            "any match in play are safe on the server.");
        this.offlineNoteEl.style.display = "none";
        this.retryEl = el("button", "mp-splash__retry",
            "TRY AGAIN");
        this.retryEl.setAttribute?.("type", "button");
        this.retryEl.style.display = "none";
        this.onRetry = typeof options.onRetry === "function"
            ? options.onRetry : null;
        this.retryEl.addEventListener?.("click", () => {
            if (this.onRetry) this.onRetry();
            else if (typeof location !== "undefined" &&
                location.reload) location.reload();
        });
        this.element.append(
            el("div", "mp-splash__tag", "COMPETITIVE POOL"),
            bar,
            connect,
            this.offlineEl,
            this.offlineNoteEl,
            this.retryEl,
            el("div", "mp-splash__legal",
                "18+ only. Demo beta - no real-money play; " +
                "deposits and payouts are off."));
        // Follow the browser's own online/offline signal while
        // the splash is up; listeners removed on hide().
        this.win = options.window ||
            (typeof window !== "undefined" ? window : null);
        this._onOffline = () => this.showOffline();
        this._onOnline = () => this.hideOffline();
        if (this.win && this.win.addEventListener) {
            this.win.addEventListener("offline", this._onOffline);
            this.win.addEventListener("online", this._onOnline);
            if (this.win.navigator &&
                this.win.navigator.onLine === false) {
                this.showOffline();
            }
        }
    }

    /** FinalOffline state: swap progress for the retry. */
    showOffline() {
        if (!this.element) return false;
        this.offline = true;
        this.element.classList?.add("mp-splash--offline");
        if (this.barEl) this.barEl.style.display = "none";
        if (this.connectEl) this.connectEl.style.display = "none";
        if (this.offlineEl) this.offlineEl.style.display = "";
        if (this.offlineNoteEl) {
            this.offlineNoteEl.style.display = "";
        }
        if (this.retryEl) this.retryEl.style.display = "";
        return true;
    }

    hideOffline() {
        if (!this.element || !this.offline) return false;
        this.offline = false;
        this.element.classList?.remove("mp-splash--offline");
        if (this.barEl) this.barEl.style.display = "";
        if (this.connectEl) this.connectEl.style.display = "";
        if (this.offlineEl) this.offlineEl.style.display = "none";
        if (this.offlineNoteEl) {
            this.offlineNoteEl.style.display = "none";
        }
        if (this.retryEl) this.retryEl.style.display = "none";
        return true;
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
        if (this.win && this.win.removeEventListener) {
            this.win.removeEventListener("offline", this._onOffline);
            this.win.removeEventListener("online", this._onOnline);
        }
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
