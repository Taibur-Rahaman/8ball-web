// ============================================================
// MISSING SCREENS LAZY PAGES (Step 263, backlog A11 phase 6)
// ============================================================
//
// StreakGoalsView (29/30), PrivateLoungeView (36/37) and
// BuyAvatarView (86/87), moved verbatim out of
// MissingScreens.js with their pure models. All three are
// door pages (Settings / challenge board / Shop), opened
// only through openStep213Page or the board's lounge door,
// and each refetches or re-renders on entry - so main3d
// loads them through ui/lazyView.js on first open instead
// of riding in the entry chunk. Not idle-prefetched, like
// the Trust pages (Step 261). BallInHandOverlay and
// LossCareView stay eager in MissingScreens.js (instant on
// the live table / a settled result); the shared ms-*
// sheet and BaseView live in missingScreensShared.js.
// Standing rules unchanged: deposits OFF (nothing here
// sells), no coins in UI, practice labelled MODEL, no
// fake data anywhere.

import { formatUsdt } from "../../shared/money.js";
import { venueOfChallenge, venueTitle }
    from "../../challenges/ChallengeVenue.js";
import { AVATARS, isAvatar } from "./avatars.js";
import { protoAvatar } from "./protoPage.js";
import { maskUsername } from
    "../../../shared/identity/maskUsername.js";
import { countdownText, isVoidRow }
    from "./MissingScreens.js";
import { BaseView } from "./missingScreensShared.js";
import { slotUrl, guardBrandImage } from "./branding.js";

/* ------------------------------------------------------------
   Pure logic (tested without a DOM)
   ------------------------------------------------------------ */

const DAY_MS = 86_400_000;

/** Monday 00:00 local of the week containing `nowMs`. Pure. */
export function weekStartMs(nowMs) {

    const d = new Date(nowMs);
    d.setHours(0, 0, 0, 0);
    const sinceMonday = (d.getDay() + 6) % 7;
    return d.getTime() - sinceMonday * DAY_MS;

}

/**
 * Streak + goals model from real answers only.
 *
 * @param {object} input
 * @param {object|null} input.streak - LeagueClient answer
 *   { ok, streak, best, next:{name,daysLeft}|null }
 * @param {object|null} input.yourGame - getYourGame().yourGame
 * @param {Array} input.history - newest-first history rows
 * @param {number} input.nowMs
 */
export function goalsModel({ streak, yourGame, history,
    nowMs = Date.now() } = {}) {

    const rows = Array.isArray(history) ? history : [];
    const start = weekStartMs(nowMs);
    const todayIndex = Math.min(6,
        Math.max(0, Math.floor((nowMs - start) / DAY_MS)));

    const days = ["M", "T", "W", "T", "F", "S", "S"].map(
        (letter, i) => ({
            letter,
            today: i === todayIndex,
            played: false
        }));

    let weekMatches = 0;
    let weekWins = 0;

    for (const row of rows) {

        if (!row || isVoidRow(row)) {
            continue;
        }

        const at = Date.parse(row.playedAt || row.createdAt ||
            row.completedAt || "");

        if (!Number.isFinite(at) || at < start ||
            at >= start + 7 * DAY_MS) {
            continue;
        }

        weekMatches += 1;
        if (row.won === true) {
            weekWins += 1;
        }

        const idx = Math.floor((at - start) / DAY_MS);
        if (days[idx]) {
            days[idx].played = true;
        }

    }

    const dayStreak = streak && streak.ok === true &&
        Number.isInteger(streak.streak) && streak.streak >= 0
        ? streak.streak : null;
    const next = streak && streak.next &&
        typeof streak.next.name === "string" &&
        Number.isInteger(streak.next.daysLeft)
        ? streak.next : null;

    const g = yourGame && typeof yourGame === "object"
        ? yourGame : null;

    return {
        dayStreak,
        bestStreak: streak && Number.isInteger(streak.best)
            ? streak.best : null,
        nextCue: next,
        days,
        todayPlayed: days[todayIndex].played,
        // Personal targets counted from real history. No
        // reward is attached: no server goal-reward exists,
        // and the view says so in plain words.
        goals: [
            {
                label: "Play 3 matches this week",
                done: Math.min(weekMatches, 3),
                target: 3
            },
            {
                label: "Win 2 matches this week",
                done: Math.min(weekWins, 2),
                target: 2
            },
            {
                label: "Play on 4 different days",
                done: Math.min(
                    days.filter((d) => d.played).length, 4),
                target: 4
            }
        ],
        weekMatches,
        weekWins,
        longestRun: g && Number.isFinite(g.longestRun)
            ? g.longestRun : null,
        potRate: g && Number.isFinite(g.potRate)
            ? g.potRate : null
    };

}


/**
 * Private-lounge model from one real challenge row.
 * state: waiting | accepted | expired | unknown
 */
export function loungeModel(challenge, nowMs = Date.now()) {

    if (!challenge || typeof challenge !== "object") {
        return { state: "unknown" };
    }

    const expiresAt = challenge.expiresAt || null;
    const left = countdownText(expiresAt, nowMs);
    const expired = left === "00:00" &&
        Date.parse(expiresAt || "") <= nowMs;
    const filled = Number.isFinite(challenge.slotsFilled) &&
        Number.isFinite(challenge.size) &&
        challenge.slotsFilled >= challenge.size;

    const state = expired && !filled
        ? "expired"
        : (filled || challenge.status === "IN_PROGRESS" ||
            challenge.status === "PLAYING")
            ? "accepted"
            : "waiting";

    const entry = Number.isFinite(challenge.entryFeeUnits)
        ? challenge.entryFeeUnits : null;

    return {
        state,
        id: challenge.id || null,
        isPrivate: challenge.isPrivate === true,
        free: entry === 0,
        entryFeeUnits: entry,
        entryText: entry === null ? null
            : entry === 0 ? "Free · no USDT in or out"
                : `${formatUsdt(entry)} entry · held while ` +
                    "you wait, back in full if you cancel",
        countdown: left,
        canCancel: challenge.canCancel !== false &&
            state === "waiting",
        opponentName: challenge.invitedUsername ||
            challenge.inviteeUsername || null,
        opponentAvatar: typeof challenge.invitedAvatar ===
                "string" ? challenge.invitedAvatar
            : (typeof challenge.inviteeAvatar === "string"
                ? challenge.inviteeAvatar : null),
        format: [
            challenge.category || null,
            venueTitle(venueOfChallenge(challenge)),
            Number.isFinite(challenge.slotsFilled) &&
            Number.isFinite(challenge.size)
                ? `${challenge.slotsFilled}/${challenge.size} players`
                : null
        ].filter(Boolean).join(" · ") || null
    };

}

/**
 * Buy-avatar model. Buying is SOON by construction: there is
 * no price/currency/server purchase, so `canBuy` is always
 * false and no price field exists to render by accident.
 */
export function avatarBuyModel({ avatarId, owned, inUse,
    balanceUnits } = {}) {

    const entry = isAvatar(avatarId) ? AVATARS[avatarId] : null;

    if (!entry) {
        return null;
    }

    return {
        id: avatarId,
        name: entry.name,
        tier: entry.tier,
        howToEarn: entry.howToEarn ||
            "Earn this avatar by playing.",
        owned: owned === true || entry.tier === "default",
        inUse: inUse === true,
        canBuy: false,
        buyLabel: "BUY · SOON",
        balanceText: Number.isFinite(balanceUnits)
            ? formatUsdt(balanceUnits, { fixed2: true })
            : null
    };

}


/* ------------------------------------------------------------
   29/30 Streak and goals
   ------------------------------------------------------------ */

export class StreakGoalsView extends BaseView {

    /**
     * @param {object} options
     * @param {object} options.leagueClient - { getStreak() }
     * @param {object} options.profileClient -
     *   { getYourGame(), getHistory(limit) }
     * @param {Function} [options.onPractice]
     * @param {Function} [options.onWallet] - Step391
     *   topbar pill destination (absent = plain span)
     * @param {Function} [options.onNotifications] -
     *   Step391 topbar bell destination (absent = span)
     */
    constructor(options = {}) {

        super(options);
        this.options = options;
        this.model = null;
        this.balanceText = null;
        if (this.element) {
            this.element.className += " ms-screen-goals";
        }
        this.state = "idle";

        if (this.doc) {
            this._render();
        }

    }

    /** Step391: shell balance feed (refreshHud), like the
        social topbars; server figure text only. */
    setBalances(balances = {}) {

        const usdt = balances && balances.usdt;
        if (typeof usdt === "string" && usdt) {
            const clean = usdt.replace(/^—\s*/, "");
            this.balanceText = !clean || clean === "USDT"
                ? null
                : /USDT\s*$/i.test(clean)
                    ? clean : `${clean} USDT`;
            this._render();
        }

    }

    async refresh() {

        this.state = "loading";
        this._render();

        const settle = async (fn) => {

            try {
                return fn ? await fn() : null;
            } catch {
                return null;
            }

        };

        const [streak, yourGame, history] = await Promise.all([
            settle(() => this.options.leagueClient?.getStreak()),
            settle(() => this.options.profileClient?.getYourGame()),
            settle(() => this.options.profileClient?.getHistory(50))
        ]);

        this.model = goalsModel({
            streak,
            yourGame: yourGame && yourGame.ok
                ? yourGame.yourGame : null,
            history: history && history.ok &&
                Array.isArray(history.history)
                ? history.history : []
        });
        this.state = "ready";
        this._render();
        return this.model;

    }

    _render() {

        if (!this.doc) {
            return;
        }

        this._clear();
        this._topbar(this.balanceText,
            { onWallet: this.options.onWallet,
                onNotifications:
                    this.options.onNotifications });
        this._head(null, "STREAK AND GOALS",
            "Counted by the server from your real matches.");

        if (this.state === "loading" || !this.model) {

            const card = this._card();
            card.appendChild(this._el("p", "ms-sub",
                this.state === "loading"
                    ? "Loading your streak…"
                    : "Open this page to load your streak."));
            this.wrap.appendChild(card);
            return;

        }

        const m = this.model;
        const grid = this._el("div", "ms-grid");

        const streakCard = this._card(
            "ms-card--lime ms-goals-streak");
        const top = this._el("div", "ms-row");
        top.append(
            this._el("span", "ms-big",
                m.dayStreak === null ? "—" : String(m.dayStreak)),
            this._el("span", "ms-tag", "DAY STREAK"));
        streakCard.appendChild(top);
        streakCard.appendChild(this._el("p", "ms-sub",
            m.dayStreak === null
                ? "Your streak could not be loaded."
                : m.todayPlayed
                    ? "Today already counts. Free practice " +
                        "counts too."
                    : `Play any game today to make it ` +
                        `${m.dayStreak + 1}. Free practice counts.`));

        // Step421A1: design day circles - played days are
        // lime ticks, today is a dashed ring, weekday
        // letter (TODAY for today) under each circle.
        const days = this._el("div", "ms-days");
        for (const day of m.days) {
            const cell = this._el("span", "ms-day-cell");
            cell.append(
                this._el("span",
                    "ms-day" +
                    (day.played ? " ms-day--played" : "") +
                    (day.today ? " ms-day--today" : ""),
                    day.played ? "\u2713" : ""),
                this._el("span",
                    "ms-day-lab" +
                    (day.today ? " ms-day-lab--today" : ""),
                    day.today ? "TODAY" : day.letter));
            days.appendChild(cell);
        }
        streakCard.appendChild(days);
        streakCard.appendChild(this._el("p", "ms-note",
            m.nextCue
                ? `${m.nextCue.daysLeft} more ` +
                    `${m.nextCue.daysLeft === 1 ? "day" : "days"} ` +
                    `in a row for the ${m.nextCue.name} cue.` +
                    (m.bestStreak !== null
                        ? ` Best streak: ${m.bestStreak}.` : "")
                : "Every streak cue earned."));
        // Step421A1: shield as a design card, still honest
        // SOON (not live, can't be bought, no fake count).
        const shield = this._el("div", "ms-shield");
        const shieldIcon = this._el("span", "ms-shield-ic");
        shieldIcon.setAttribute?.("aria-hidden", "true");
        try {
            shieldIcon.innerHTML =
                '<svg width="26" height="26" viewBox="0 0 24 24" ' +
                'fill="none" stroke="currentColor" ' +
                'stroke-width="1.8" stroke-linejoin="round">' +
                '<path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z"/>' +
                "</svg>";
        } catch { /* fake DOM */ }
        const shieldWords = this._el("span",
            "ms-shield-words");
        shieldWords.append(
            this._el("b", null, "Streak shield · SOON"),
            this._el("span", "ms-note",
                "A shield that covers one missed day is " +
                "not live yet, and it can't be bought."));
        shield.append(shieldIcon, shieldWords);
        streakCard.appendChild(shield);
        grid.appendChild(streakCard);

        const goalsCard = this._card("ms-goals-list");
        goalsCard.append(
            this._el("span", "ms-kicker", "This week's goals"),
            this._el("p", "ms-note", "New goals on Monday."));

        // Step421A1: design icon cards per goal. Icons are
        // plain line glyphs; no reward label is invented
        // (goals carry no promised reward, note below).
        const GOAL_ICONS = [
            '<circle cx="12" cy="12" r="8"/><path d="M12 8v.01M8.5 15.5c1-1.6 6-1.6 7 0"/>',
            '<path d="M5 20h14M6 20v-6l4 3V9l2-3 2 3v8l4-3v6"/>',
            '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M4 10h16M8 4v4M16 4v4"/>'
        ];
        m.goals.forEach((goal, gi) => {

            const box = this._el("div", "ms-goal");
            const icon = this._el("span", "ms-goal-ic");
            icon.setAttribute?.("aria-hidden", "true");
            try {
                icon.innerHTML =
                    '<svg width="24" height="24" ' +
                    'viewBox="0 0 24 24" fill="none" ' +
                    'stroke="currentColor" stroke-width="1.8" ' +
                    'stroke-linecap="round" ' +
                    'stroke-linejoin="round">' +
                    (GOAL_ICONS[gi] || GOAL_ICONS[0]) +
                    "</svg>";
            } catch { /* fake DOM */ }
            const mid = this._el("span", "ms-goal-mid");
            const row = this._el("div", "ms-row");
            row.append(
                this._el("span", "ms-label", goal.label),
                this._el("span", "ms-value",
                    `${goal.done} / ${goal.target}`));
            const bar = this._el("div", "ms-bar");
            const fill = this._el("i");
            fill.style.width =
                `${Math.round(goal.done / goal.target * 100)}%`;
            bar.appendChild(fill);
            mid.append(row, bar);
            box.append(icon, mid);
            goalsCard.appendChild(box);

        });

        goalsCard.appendChild(this._el("p", "ms-note",
            "Counted from your real matches this week. Goals " +
            "carry no promised reward — season XP comes from " +
            "the matches you play, never USDT."));
        if (m.longestRun !== null || m.potRate !== null) {
            goalsCard.append(
                this._row("Longest run (30 days)",
                    m.longestRun === null ? "—"
                        : `${m.longestRun} ` +
                            `${m.longestRun === 1 ? "ball" : "balls"}`),
                this._row("Pot rate (30 days)",
                    m.potRate === null ? "—"
                        : `${Math.round(m.potRate * 100)}%`));
        }
        grid.appendChild(goalsCard);
        this.wrap.appendChild(grid);

        const actions = this._el("div", "ms-actions");
        actions.appendChild(this._button(
            "Practice now", "ms-btn--lime",
            () => this.options.onPractice?.(),
            "Practice vs the computer, free."));
        this.wrap.appendChild(actions);

    }

}

/* ------------------------------------------------------------
   36/37 Private lounge
   ------------------------------------------------------------ */

export class PrivateLoungeView extends BaseView {

    /**
     * @param {object} options
     * @param {object} options.challengeClient -
     *   { list(), cancel(id) }
     * @param {string} [options.myName]
     * @param {Function} [options.onAccepted] - challenge filled
     * @param {Function} [options.now]
     */
    constructor(options = {}) {

        super(options);
        this.options = options;
        this.challenge = null;
        if (this.element) {
            this.element.className += " ms-screen-lounge";
        }
        this.status = "";
        this._timer = null;

        if (this.doc) {
            this._render();
        }

    }

    /** Show one real challenge (from the board's waiting card). */
    showChallenge(challenge, inviteeName) {

        this.challenge = challenge || null;
        this.inviteeName = inviteeName || null;
        this.status = "";
        this._render();
        this._tick();
        return loungeModel(this.challenge, this._now());

    }

    /** Or find my waiting challenge from the server list. */
    async refresh() {

        let result = null;

        try {
            result = await this.options.challengeClient?.list();
        } catch {
            result = null;
        }

        const rows = result && Array.isArray(result.challenges)
            ? result.challenges
            : result && Array.isArray(result.mine)
                ? result.mine : [];
        const mine = rows.find((row) => row &&
            row.viewerRole === "CREATOR" &&
            loungeModel(row, this._now()).state === "waiting") ||
            rows.find((row) => row &&
                loungeModel(row, this._now()).state === "waiting");

        if (mine) {
            this.showChallenge(mine, this.inviteeName);
        } else {
            this.challenge = null;
            this._render();
        }

        return mine || null;

    }

    _now() {
        return typeof this.options.now === "function"
            ? this.options.now() : Date.now();
    }

    _tick() {

        if (this._timer) {
            clearInterval(this._timer);
            this._timer = null;
        }

        if (!this.challenge ||
            typeof setInterval !== "function") {
            return;
        }

        this._timer = setInterval(() => {

            const model = loungeModel(this.challenge, this._now());

            if (this.countEl) {
                this.countEl.textContent =
                    model.countdown || "—";
            }

            if (model.state !== "waiting") {
                clearInterval(this._timer);
                this._timer = null;
                this._render();
                if (model.state === "accepted" &&
                    typeof this.options.onAccepted === "function") {
                    this.options.onAccepted(this.challenge);
                }
            }

        }, 1000);

        if (this._timer && typeof this._timer.unref === "function") {
            this._timer.unref();
        }

    }

    stop() {

        if (this._timer) {
            clearInterval(this._timer);
            this._timer = null;
        }

    }

    async _cancel() {

        const model = loungeModel(this.challenge, this._now());

        if (!model.id || !model.canCancel) {
            return false;
        }

        let result = null;

        try {
            result = await this.options.challengeClient
                ?.cancel(model.id);
        } catch {
            result = null;
        }

        if (result && result.ok !== false) {
            this.status = model.free
                ? "Invite cancelled."
                : "Cancelled — entry fees refunded.";
            this.challenge = null;
            this.stop();
            this._render();
            return true;
        }

        this.status = "Could not cancel. Try again.";
        this._render();
        return false;

    }

    _render() {

        if (!this.doc) {
            return;
        }

        this._clear();
        const model = loungeModel(this.challenge, this._now());
        const who = this.inviteeName || model.opponentName;
        const whoText = who ? maskUsername(who) : "your friend";

        // Step421B1: hall art band (branding slot) behind
        // the hero, design FinalLoungeP/L.
        const hallUrl = slotUrl("background-lounge-hall");
        if (hallUrl) {
            const hall = this._el("div", "ms-lounge-hall");
            hall.setAttribute?.("aria-hidden", "true");
            const img = this._el("img", null);
            img.setAttribute?.("src", hallUrl);
            img.setAttribute?.("alt", "");
            img.setAttribute?.("data-brand-slot",
                "background-lounge-hall");
            guardBrandImage(img, "background-lounge-hall",
                this.doc);
            hall.appendChild(img);
            this.wrap.appendChild(hall);
        }
        // Step353 batch3 (FinalLoungeP/L): hero title +
        // ribbon; masking (RAF###) deliberate and kept.
        this._head(null, "PRIVATE LOUNGE", null);
        const ribbon = this._el("div", "ms-lounge-ribbon",
            model.state === "accepted"
                ? "YOUR TABLE IS READY"
                : model.state === "expired"
                    ? "INVITE EXPIRED"
                    : model.free
                        ? "FRIENDLY · FREE · UNRANKED"
                        : "PRIVATE CHALLENGE · STAKE HELD");
        this.wrap.appendChild(ribbon);
        const waitingCard = this._el("div",
            "ms-lounge-waiting");
        if (model.state === "waiting") {
            waitingCard.appendChild(this._el("b", null,
                `Waiting for ${whoText}`));
        }
        this.wrap.appendChild(waitingCard);
        this._waitingCard = waitingCard;

        if (!this.challenge) {

            const card = this._card();
            card.appendChild(this._el("p", "ms-sub",
                this.status ||
                "No invite is waiting right now. Challenge a " +
                "friend and this lounge holds your seat."));
            this.wrap.appendChild(card);
            return;

        }

        const grid = this._el("div", "ms-grid");
        const seats = this._card("ms-card--lime");
        const seatRow = this._el("div", "ms-seats");
        const seat = (name, state, ready, isMe) => {
            const box = this._el("div", "ms-seat");
            try {
                box.appendChild(protoAvatar(
                    this.doc,
                    isMe ? (this.options.myAvatar || null)
                        : (model.opponentAvatar || null),
                    name, 3.2, null,
                    isMe ? { slot: "avatar-player-you" }
                        : { emblem: "crown" }));
            } catch { /* initials circle is decoration */ }
            box.append(
                this._el("span", null, name),
                this._el("span",
                    `ms-state${ready ? " ms-state--ready" : ""}`,
                    state));
            return box;
        };
        const cuesUrl = slotUrl(
            "icon-challenge-crossed-cues");
        const centre = this._el("span", "ms-vs", cuesUrl
            ? "" : "8");
        if (cuesUrl) {
            const img = this._el("img", "ms-lounge-cues");
            img.setAttribute?.("src", cuesUrl);
            img.setAttribute?.("alt", "");
            img.setAttribute?.("data-brand-slot",
                "icon-challenge-crossed-cues");
            guardBrandImage(img,
                "icon-challenge-crossed-cues", this.doc);
            centre.appendChild(img);
        }
        seatRow.append(
            seat("You", "READY", true, true),
            centre,
            seat(whoText,
                model.state === "accepted" ? "JOINED"
                    : "INVITE SENT",
                model.state === "accepted", false));
        seats.appendChild(seatRow);

        if (model.state === "waiting") {
            const row = this._el("div", "ms-row");
            this.countEl = this._el("span", "ms-count",
                model.countdown || "—");
            row.append(
                this._el("span", "ms-label", "Invite open"),
                this.countEl);
            this._waitingCard.appendChild(row);
            this._waitingCard.appendChild(this._el("p", "ms-note",
                "They got a notification. The game starts as " +
                "soon as they join."));
        } else if (model.state === "expired") {
            seats.appendChild(this._el("p", "ms-note",
                model.free
                    ? "Nothing was held, so nothing is owed."
                    : "Your entry comes back in full."));
        }
        grid.appendChild(seats);

        const rules = this._card();
        rules.appendChild(this._el("span", "ms-kicker",
            model.free ? "Friendly rules" : "Challenge rules"));
        if (model.format) {
            rules.appendChild(this._row("Format", model.format));
        }
        if (model.entryText) {
            rules.appendChild(this._row("Entry", model.entryText));
        }
        const ruleLines = model.free
            ? ["Same table and shot clock as ranked games.",
               "No USDT in or out, and your rating stays put."]
            : ["Cancel, or let it expire, and your entry " +
               "comes back in full.",
               "The server plays every shot and pays the winner."];
        for (const line of ruleLines) {
            const row = this._el("p", "ms-lounge-rule");
            row.append(this._el("span", "ms-check", "✓"),
                this._el("span", null, line));
            rules.appendChild(row);
        }
        grid.appendChild(rules);
        this.wrap.appendChild(grid);

        // Preset chips only (preset chat rule): selecting
        // one readies it for the match chat - nothing is
        // sent from here, and no SEND AGAIN is invented.
        if (model.state === "waiting") {
            const hello = this._el("div", "ms-lounge-hello");
            hello.appendChild(this._el("span", "ms-kicker",
                "Say hello · preset messages only"));
            const chips = this._el("div", "ms-lounge-chips");
            for (const text of
                    ["Ready when you are", "Good luck"]) {
                const chip = this._el("button",
                    "ms-lounge-chip" +
                    (this._presetHello === text ? " on" : ""),
                    text);
                chip.type = "button";
                chip.setAttribute?.("aria-pressed",
                    this._presetHello === text
                        ? "true" : "false");
                chip.addEventListener("click", () => {
                    this._presetHello = text;
                    // Step460E: actually queue it (main3d
                    // maps the chip to its preset id).
                    if (typeof this.options.onPresetHello ===
                            "function") {
                        this.options.onPresetHello(text);
                    }
                    this._render();
                });
                chips.appendChild(chip);
            }
            hello.appendChild(chips);
            if (this._presetHello) {
                hello.appendChild(this._el("span", "ms-note",
                    `"${this._presetHello}" is ready to send ` +
                    "in the match chat."));
            }
            this.wrap.appendChild(hello);
        }

        const actions = this._el("div", "ms-actions");
        if (model.canCancel) {
            this.cancelButton = this._button(
                "Cancel invite", "ms-btn--danger",
                () => this._cancel());
            actions.appendChild(this.cancelButton);
        }
        actions.appendChild(this._button(
            "Back to challenges", "ms-btn--lime",
            () => this.onBack?.()));
        this.wrap.appendChild(actions);

        if (this.status) {
            this.wrap.appendChild(
                this._el("p", "ms-status", this.status));
        }

    }

}

/* ------------------------------------------------------------
   86/87 Buy an avatar (honest SOON)
   ------------------------------------------------------------ */

export class BuyAvatarView extends BaseView {

    /**
     * @param {object} options
     * @param {object} [options.profileClient] -
     *   { getMyProfile(), updateProfile({avatar}) }
     * @param {object} [options.walletClient] -
     *   { getMyWallet() } (static or instance shape)
     * @param {Function} [options.onAvatarChanged]
     */
    constructor(options = {}) {

        super(options);
        this.options = options;
        this.avatarId = null;
        if (this.element) {
            this.element.className += " ms-screen-avatarbuy";
        }
        this.owned = false;
        this.inUse = false;
        this.balanceUnits = null;
        this.status = "";

        if (this.doc) {
            this._render();
        }

    }

    async showAvatar(avatarId) {

        this.avatarId = avatarId;
        this.status = "";
        this._render();
        await this.refresh();
        return avatarBuyModel({
            avatarId: this.avatarId,
            owned: this.owned,
            inUse: this.inUse,
            balanceUnits: this.balanceUnits
        });

    }

    async refresh() {

        const settle = async (fn) => {

            try {
                return fn ? await fn() : null;
            } catch {
                return null;
            }

        };

        const [profile, wallet] = await Promise.all([
            settle(() =>
                this.options.profileClient?.getMyProfile()),
            settle(() =>
                this.options.walletClient?.getMyWallet())
        ]);

        if (profile && profile.ok) {

            const current = profile.profile?.avatar || null;
            this.inUse = current === this.avatarId;
            const rows = profile.cosmetics?.avatars;
            const row = Array.isArray(rows)
                ? rows.find((a) => a && a.id === this.avatarId)
                : null;
            this.owned = row ? row.owned === true : this.owned;

        }

        const balance = wallet && (wallet.wallet?.availableBalance ??
            wallet.availableBalance);
        this.balanceUnits = Number.isFinite(Number(balance)) &&
            balance !== null && balance !== undefined
            ? Number(balance) : null;

        this._render();

    }

    async _useNow() {

        let result = null;

        try {
            result = await this.options.profileClient
                ?.updateProfile({ avatar: this.avatarId });
        } catch {
            result = null;
        }

        if (result && result.ok) {
            this.inUse = true;
            this.status = "Avatar changed.";
            this.options.onAvatarChanged?.(this.avatarId);
        } else {
            this.status = "Couldn't save your avatar. Try again.";
        }

        this._render();
        return this.inUse;

    }

    _render() {

        if (!this.doc) {
            return;
        }

        this._clear();
        const model = avatarBuyModel({
            avatarId: this.avatarId,
            owned: this.owned,
            inUse: this.inUse,
            balanceUnits: this.balanceUnits
        });

        // Step421D1 (Batch D AvatarBuy P1): design sheet
        // over the Avatars page - page chrome on top
        // (brand + balance pill + back/AVATARS), sheet
        // below it filling the rest, no empty void.
        this._topbar(model && model.balanceText
            ? model.balanceText : null);
        this._head("Avatars",
            "Avatars",
            "It changes nothing about how a shot plays.");

        if (!model) {

            const card = this._card();
            card.appendChild(this._el("p", "ms-sub",
                "Pick an avatar in the shop to see it here."));
            this.wrap.appendChild(card);
            return;

        }

        const grid = this._el("div", "ms-grid");
        // Step355C FinalAvatarBuy: sheet hero row - disc
        // left, name + looks-only sub + state tag right
        // (design Flame row), not a tall centred hero.
        const hero = this._card("ms-card--lime ms-avatarbuy-hero");
        const art = this._el("div", "ms-avatar-hero");
        try {
            art.appendChild(protoAvatar(
                this.doc, model.id, model.name, 7));
        } catch {
            art.appendChild(this._el("span", "ms-big", "8"));
        }
        const heroWords = this._el("div", "ms-avatarbuy-words");
        heroWords.append(
            this._el("span", "ms-avatarbuy-name", model.name),
            this._el("span", "ms-avatarbuy-sub",
                "Avatar · looks only"),
            this._el("span",
                `ms-tag${model.owned ? "" : " ms-tag--gold"}`,
                model.inUse ? "In use"
                    : model.owned ? "Owned" : "Locked"));
        hero.append(art, heroWords);
        grid.appendChild(hero);

        const facts = this._card();
        facts.append(
            this._row("Price", "Not set yet"),
            this._row("Your balance now",
                model.balanceText || "—"),
            // Step421D1: design After-buying row; with no
            // price set it cannot be a figure.
            this._row("After buying",
                "Shown when buying opens"),
            ...(model.tier && model.tier !== "default"
                ? [this._row("Availability",
                    "Earned, never sold")]
                : []),
            this._row("How to earn it", model.howToEarn));
        facts.appendChild(this._el("p", "ms-note",
            model.owned
                ? "This avatar is already yours. No purchase " +
                    "is needed."
                : "Buying avatars is not open yet — no price " +
                    "has been set and nothing can be charged. " +
                    "Earn it by playing, as above."));
        grid.appendChild(facts);
        const sheet = this._el("div", "ms-avatarbuy-sheet");
        sheet.appendChild(grid);
        this.wrap.appendChild(sheet);

        const actions = this._el("div", "ms-actions");
        actions.appendChild(this._button(
            "Cancel", "", () => this.onBack?.()));

        if (model.owned && !model.inUse) {
            this.useButton = this._button(
                "Use it now", "ms-btn--lime",
                () => this._useNow());
            actions.appendChild(this.useButton);
        } else if (!model.inUse) {
            this.buyButton = this._button(
                model.buyLabel, "ms-btn--gold", null);
            this.buyButton.setAttribute("aria-label",
                "Buy soon. Avatar buying opens later. " +
                "Nothing is charged.");
            this.buyButton.disabled = true;
            this.buyButton.setAttribute("aria-disabled", "true");
            actions.appendChild(this.buyButton);
        }

        sheet.appendChild(actions);

        if (this.status) {
            sheet.appendChild(
                this._el("p", "ms-status", this.status));
        }

    }

}
